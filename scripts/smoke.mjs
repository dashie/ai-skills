#!/usr/bin/env node
/**
 * Repository self-check: runs every skill script against a throwaway directory and
 * asserts that the rendered output verifies. No network, no Docker, no dependencies.
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const S = {
  scaffold: path.join(ROOT, "init-ai-ready-project/scripts/scaffold.mjs"),
  update: path.join(ROOT, "init-ai-ready-project/scripts/update.mjs"),
  checkOutput: path.join(ROOT, "init-ai-ready-project/scripts/check-output.mjs"),
  sandboxScaffold: path.join(ROOT, "init-devcontainer-ai-sandbox/scripts/scaffold-sandbox.mjs"),
  sandboxVerify: path.join(ROOT, "init-devcontainer-ai-sandbox/scripts/verify-sandbox.mjs"),
  sandboxUninstall: path.join(ROOT, "init-devcontainer-ai-sandbox/scripts/uninstall-sandbox.mjs"),
  specPlan: path.join(ROOT, "spec-workflow/scripts/spec-plan.mjs"),
  allow: path.join(ROOT, "scripts/allow-skills.mjs"),
  aispec: path.join(ROOT, "bin/aispec"),
};

const work = fs.mkdtempSync(path.join(os.tmpdir(), "copilot-skills-smoke-"));
// A throwaway Copilot home: no run may read or write the real permissions config.
const COPILOT_HOME = path.join(work, "copilot-home");
const ENV = { ...process.env, COPILOT_HOME };
let failures = 0;

function report(name, ok, detail) {
  if (ok) {
    process.stdout.write(`ok   ${name}\n`);
    return;
  }
  failures += 1;
  process.stdout.write(`FAIL ${name}\n${detail || ""}\n`);
}

function run(name, script, args, { cwd = ROOT, expect = 0, env = {} } = {}) {
  const result = spawnSync(process.execPath, [script, ...args], { cwd, encoding: "utf8", env: { ...ENV, ...env } });
  const ok = result.status === expect;
  report(name, ok, `exit ${result.status}, expected ${expect}\n${result.stdout || ""}${result.stderr || ""}`);
  return result.stdout || "";
}

function placeholders(output) {
  const keys = [];
  for (const line of output.trim().split("\n")) {
    const key = line.trim().split(/\s+/)[0];
    if (key) keys.push(key);
  }
  return keys;
}

function writeValues(file, values) {
  fs.writeFileSync(file, `${JSON.stringify(values, null, 2)}\n`, "utf8");
  return file;
}

try {
  // Every script must start and describe itself.
  for (const [name, script] of Object.entries(S)) {
    run(`help: ${path.basename(script)}`, script, ["--help"]);
  }

  // Host approvals for the skills: merged into a throwaway config, never the real one.
  const allowRepo = path.join(work, "allow-repo");
  fs.mkdirSync(allowRepo, { recursive: true });
  const allowConfig = path.join(work, "allow-config", "permissions-config.json");
  fs.mkdirSync(path.dirname(allowConfig), { recursive: true });
  const otherLocation = { tool_approvals: [{ kind: "commands", commandIdentifiers: ["node:*"] }] };
  const seedConfig = { locations: { "/some/other/repo": otherLocation } };
  fs.writeFileSync(allowConfig, `${JSON.stringify(seedConfig, null, 2)}\n`, "utf8");

  run("skill-allow: approve", S.allow, ["--dir", allowRepo, "--config", allowConfig]);
  run("skill-allow: approve again", S.allow, ["--dir", allowRepo, "--config", allowConfig]);
  const allowData = JSON.parse(fs.readFileSync(allowConfig, "utf8"));
  const allowKeys = Object.keys(allowData.locations || {});
  report(
    "skill-allow keeps existing locations",
    JSON.stringify(allowData.locations?.["/some/other/repo"]) === JSON.stringify(otherLocation),
    `locations: ${JSON.stringify(allowData.locations)}`,
  );
  const addedKeys = allowKeys.filter((key) => key !== "/some/other/repo");
  const added = addedKeys.length === 1 ? allowData.locations[addedKeys[0]] : null;
  report(
    "skill-allow approves node and the skills directory once",
    Boolean(added) &&
      added.tool_approvals?.length === 1 &&
      added.tool_approvals[0].commandIdentifiers?.includes("aispec:*") &&
      added.allowed_directories?.includes(fs.realpathSync(ROOT)),
    `location: ${JSON.stringify(added)}`,
  );
  run("skill-allow: remove", S.allow, ["--dir", allowRepo, "--config", allowConfig, "--remove"]);
  const afterRemove = JSON.parse(fs.readFileSync(allowConfig, "utf8"));
  report(
    "skill-allow remove restores the seed",
    JSON.stringify(afterRemove) === JSON.stringify(seedConfig),
    `got ${JSON.stringify(afterRemove)}`,
  );

  // One command in front of every script: verb routing and argument passthrough.
  const dispatch = run("aispec: dispatch a verb", S.aispec, ["plan", "--help"]);
  report(
    "aispec forwards arguments to the verb's script",
    dispatch.startsWith("usage: spec-plan.mjs"),
    `got:\n${dispatch.slice(0, 200)}`,
  );
  run("aispec: unknown verb", S.aispec, ["nope"], { expect: 2 });

  // AI-ready project scaffold: render, verify, and confirm update is a no-op.
  const readyNames = placeholders(run("list variables: scaffold", S.scaffold, ["--list-variables"]));
  const readyValues = writeValues(
    path.join(work, "ready-values.json"),
    Object.fromEntries(readyNames.map((key) => [key, `Smoke value for ${key.toLowerCase()}`])),
  );
  const readyRepo = path.join(work, "ready-repo");
  run("render: ai-ready scaffold", S.scaffold, [
    "--dest", readyRepo, "--values", readyValues, "--gitignore", "node",
  ]);
  run("verify: ai-ready scaffold", S.checkOutput, ["--dest", readyRepo]);

  const permissions = JSON.parse(fs.readFileSync(path.join(COPILOT_HOME, "permissions-config.json"), "utf8"));
  const approved = permissions.locations?.[fs.realpathSync(readyRepo)];
  report(
    "scaffold approves the skills for the new repository",
    Boolean(approved?.tool_approvals?.some((rule) => rule.commandIdentifiers?.includes("aispec:*"))) &&
      Boolean(approved?.allowed_directories?.includes(fs.realpathSync(ROOT))),
    `location: ${JSON.stringify(approved)}`,
  );

  const optedOut = path.join(work, "ready-no-approval");
  run("render: ai-ready scaffold (--no-allow-skills)", S.scaffold, [
    "--dest", optedOut, "--values", readyValues, "--no-allow-skills",
  ]);
  const afterOptOut = JSON.parse(fs.readFileSync(path.join(COPILOT_HOME, "permissions-config.json"), "utf8"));
  report(
    "--no-allow-skills writes no approval",
    afterOptOut.locations?.[fs.realpathSync(optedOut)] === undefined,
    `locations: ${Object.keys(afterOptOut.locations || {}).join(", ")}`,
  );
  const baseline = run("update: ai-ready scaffold", S.update, ["--dest", readyRepo]);
  report(
    "update is idempotent",
    baseline.includes("baseline OK"),
    `expected "baseline OK", got:\n${baseline}`,
  );

  // AI dev-container sandbox: render and verify.
  const sandboxNames = placeholders(run("list variables: sandbox", S.sandboxScaffold, ["--list-variables"]));
  const sandboxValues = {};
  for (const key of sandboxNames) {
    if (key === "MODEL_PROVIDER_EXTENSIONS") continue;
    if (key === "VSCODE_EXTENSIONS") sandboxValues[key] = '["github.copilot"]';
    else if (key === "FORWARD_PORTS") sandboxValues[key] = "[3000]";
    else sandboxValues[key] = `Smoke value for ${key.toLowerCase()}`;
  }
  sandboxValues.PROJECT_NAME = "smoke";
  sandboxValues.PROJECT_SLUG = "smoke";
  const sandboxRepo = path.join(work, "sandbox-repo");
  fs.mkdirSync(sandboxRepo, { recursive: true });
  run("render: agent sandbox", S.sandboxScaffold, [
    "--dest", sandboxRepo, "--values", writeValues(path.join(work, "sandbox-values.json"), sandboxValues),
  ]);
  run("verify: agent sandbox", S.sandboxVerify, ["--dest", sandboxRepo]);

  // The uninstaller removes exactly what the renderer wrote, and only that.
  const sandboxPaths = [
    ".devcontainer",
    ".agent",
    "docs/AGENT-SANDBOX.md",
    "docs/DEVELOPER-GUIDE.md",
    "AGENTS.md",
    ".gitignore",
  ];
  run("uninstall: agent sandbox (dry run)", S.sandboxUninstall, ["--dest", sandboxRepo, "--dry-run"]);
  report(
    "uninstall dry run is read-only",
    fs.existsSync(path.join(sandboxRepo, ".devcontainer/devcontainer.json")),
    "the dry run removed files",
  );
  run("uninstall: agent sandbox", S.sandboxUninstall, ["--dest", sandboxRepo]);
  const leftover = sandboxPaths.filter((name) => fs.existsSync(path.join(sandboxRepo, name)));
  report("uninstall removes the sandbox", leftover.length === 0, `still present: ${leftover.join(", ")}`);
  run("uninstall is idempotent", S.sandboxUninstall, ["--dest", sandboxRepo]);

  const keepRepo = path.join(work, "sandbox-keep");
  fs.mkdirSync(keepRepo, { recursive: true });
  fs.writeFileSync(path.join(keepRepo, "AGENTS.md"), "# Keep me\n\nUser notes.\n", "utf8");
  fs.writeFileSync(path.join(keepRepo, ".gitignore"), "node_modules/\n", "utf8");
  run("render: agent sandbox (existing docs)", S.sandboxScaffold, [
    "--dest", keepRepo, "--values", path.join(work, "sandbox-values.json"),
  ]);
  run("uninstall: agent sandbox (existing docs)", S.sandboxUninstall, ["--dest", keepRepo]);
  const keptAgents = fs.readFileSync(path.join(keepRepo, "AGENTS.md"), "utf8");
  const keptIgnore = fs.readFileSync(path.join(keepRepo, ".gitignore"), "utf8");
  report(
    "uninstall keeps project content",
    !keptAgents.includes("agent-sandbox") &&
      keptAgents.includes("User notes.") &&
      keptIgnore === "node_modules/\n" &&
      !fs.existsSync(path.join(keepRepo, ".devcontainer")),
    `AGENTS.md:\n${keptAgents}\n.gitignore:\n${keptIgnore}`,
  );

  // Spec workflow: a minimal repository with one plan.
  const planRepo = path.join(work, "plan-repo");
  fs.mkdirSync(path.join(planRepo, ".git"), { recursive: true });
  fs.mkdirSync(path.join(planRepo, "tech-plans"), { recursive: true });
  fs.writeFileSync(
    path.join(planRepo, "tech-plans", "001-smoke.md"),
    [
      "---",
      "title: Smoke plan",
      "date: 2026-01-01",
      "status: draft",
      "type: chore",
      "impact: low",
      "area: tests",
      "version_bump: patch",
      "---",
      "",
      "## Summary",
      "",
      "Smoke.",
      "",
      "## Why",
      "",
      "Because.",
      "",
      "## Goals",
      "",
      "- prove the helper works",
      "",
      "## Affected modules",
      "",
      "none",
      "",
      "## Proposed solution",
      "",
      "Run it.",
      "",
      "## Implementation checklist",
      "",
      "- [x] open questions resolved",
      "- [x] quality suite",
      "- [x] implementation notes",
      "",
    ].join("\n"),
    "utf8",
  );
  const number = run("spec-plan: next-number", S.specPlan, ["next-number"], { cwd: planRepo }).trim();
  report("spec-plan: next number is 002", number === "002", `got ${JSON.stringify(number)}`);
  run("spec-plan: list", S.specPlan, ["list"], { cwd: planRepo });
  run("spec-plan: show", S.specPlan, ["show", "1"], { cwd: planRepo });
  run("spec-plan: validate", S.specPlan, ["validate", "001", "--strict"], { cwd: planRepo });
  run("spec-plan: gate implement", S.specPlan, ["validate-for", "implement", "001"], { cwd: planRepo });
  run("spec-plan: config", S.specPlan, ["config"], { cwd: planRepo });

  // A retrospective record follows the existing review and close gates across iterations.
  const planFile = path.join(planRepo, "tech-plans", "001-smoke.md");
  fs.writeFileSync(path.join(planRepo, "package.json"), '{"name":"smoke","version":"1.2.3"}\n', "utf8");
  fs.writeFileSync(
    path.join(planRepo, "package-lock.json"),
    `${JSON.stringify(
      {
        name: "smoke",
        version: "1.2.3",
        lockfileVersion: 3,
        requires: true,
        packages: { "": { name: "smoke", version: "1.2.3" } },
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
  fs.writeFileSync(
    path.join(planRepo, "CHANGELOG.md"),
    "# Changelog\n\n## [Unreleased]\n\n## [1.2.3] - 2026-01-01\n\n### Added\n\n- Previous change.\n",
    "utf8",
  );
  fs.writeFileSync(path.join(planRepo, "BACKLOG.md"), "- [ ] Smoke task (plan: 001-smoke)\n", "utf8");
  fs.writeFileSync(
    path.join(planRepo, ".spec-workflow.yml"),
    "plan_dir: tech-plans\nversion:\n  file: package.json\n  field: version\n  bump: plan\ndocs:\n  changelog: CHANGELOG.md\n  backlog: BACKLOG.md\n",
    "utf8",
  );
  run("spec-fast: start retrospective record", S.specPlan, ["set-status", "001", "in-progress"], { cwd: planRepo });
  run("spec-fast: gate review", S.specPlan, ["validate-for", "review", "001"], { cwd: planRepo });
  run("spec-fast: no close before review", S.specPlan, ["validate-for", "close", "001"], { cwd: planRepo, expect: 1 });
  fs.appendFileSync(planFile, "\n## Review Notes\n\n- **Verdict**: PASS\n", "utf8");
  run("spec-fast: mark reviewed", S.specPlan, ["set-status", "001", "reviewed"], { cwd: planRepo });
  run("spec-fast: close gate after PASS", S.specPlan, ["validate-for", "close", "001"], { cwd: planRepo });
  run("spec-fast: invalidate prior review", S.specPlan, ["set-status", "001", "in-progress"], { cwd: planRepo });
  run("spec-fast: no close during iteration", S.specPlan, ["validate-for", "close", "001"], { cwd: planRepo, expect: 1 });
  fs.appendFileSync(planFile, "\n## Review Notes\n\n- **Verdict**: NEEDS WORK\n", "utf8");
  run("spec-fast: simulate stale reviewed status", S.specPlan, ["set-status", "001", "reviewed"], { cwd: planRepo });
  run("spec-fast: latest NEEDS WORK blocks close", S.specPlan, ["validate-for", "close", "001"], { cwd: planRepo, expect: 1 });
  run("spec-fast: close command rejects NEEDS WORK", S.specPlan, ["close", "001"], { cwd: planRepo, expect: 1 });
  report(
    "spec-plan close leaves version unchanged on gate failure",
    JSON.parse(fs.readFileSync(path.join(planRepo, "package.json"), "utf8")).version === "1.2.3",
    "version changed even though the latest verdict was NEEDS WORK",
  );
  run("spec-fast: resume iteration", S.specPlan, ["set-status", "001", "in-progress"], { cwd: planRepo });
  fs.appendFileSync(planFile, "\n## Review Notes\n\n- **Verdict**: PASS\n", "utf8");
  run("spec-fast: complete checklist", S.specPlan, ["checklist", "001"], { cwd: planRepo });
  run("spec-fast: validate completed record", S.specPlan, ["validate", "001", "--strict"], { cwd: planRepo });
  run("spec-fast: mark fresh review", S.specPlan, ["set-status", "001", "reviewed"], { cwd: planRepo });
  run("spec-fast: close gate after fresh PASS", S.specPlan, ["validate-for", "close", "001"], { cwd: planRepo });
  const git = (args) => spawnSync("git", args, { cwd: planRepo, encoding: "utf8" });
  fs.rmSync(path.join(planRepo, ".git"), { recursive: true, force: true });
  git(["init", "-q"]);
  const fingerprint = run("spec-plan: fingerprint", S.specPlan, ["fingerprint"], { cwd: planRepo }).trim();
  report("spec-plan: fingerprint is a sha256", /^[0-9a-f]{64}$/.test(fingerprint), fingerprint);
  fs.appendFileSync(planFile, `- **Reviewed state**: \`${fingerprint}\`\n`, "utf8");
  run("spec-plan: close gate accepts unchanged state", S.specPlan, ["validate-for", "close", "001"], { cwd: planRepo });
  fs.writeFileSync(path.join(planRepo, "late-change.txt"), "after review\n", "utf8");
  run("spec-plan: close gate rejects code changed after review", S.specPlan, ["validate-for", "close", "001"], {
    cwd: planRepo,
    expect: 1,
  });
  fs.rmSync(path.join(planRepo, "late-change.txt"));
  fs.appendFileSync(path.join(planRepo, "BACKLOG.md"), "- duplicate task (plan: 001-smoke)\n", "utf8");
  run("spec-plan: ambiguous backlog blocks close", S.specPlan, ["close", "001", "--date", "2026-11-17"], {
    cwd: planRepo,
    expect: 1,
  });
  report(
    "spec-plan close leaves all files unchanged on ambiguous backlog",
    JSON.parse(fs.readFileSync(path.join(planRepo, "package.json"), "utf8")).version === "1.2.3" &&
      fs.readFileSync(path.join(planRepo, "tech-plans/001-smoke.md"), "utf8").includes("status: reviewed") &&
      !fs.readFileSync(path.join(planRepo, "CHANGELOG.md"), "utf8").includes("## [1.2.4]"),
    "ambiguous backlog match caused partial close writes",
  );
  fs.writeFileSync(path.join(planRepo, "BACKLOG.md"), "- [ ] Smoke task (plan: 001-smoke)\n", "utf8");
  run("spec-plan: close updates records and archives", S.specPlan, [
    "close",
    "001",
    "--date",
    "2026-11-17",
    "--agent",
    "smoke-agent",
    "--model",
    "smoke-model",
    "--tokens",
    "1234",
    "--cost",
    "0.01 USD",
  ], { cwd: planRepo });
  const archivedPlan = path.join(planRepo, "tech-plans/archive/001-smoke.md");
  const changelog = fs.readFileSync(path.join(planRepo, "CHANGELOG.md"), "utf8");
  const backlog = fs.readFileSync(path.join(planRepo, "BACKLOG.md"), "utf8");
  report(
    "spec-plan close updates version, changelog, backlog, and archive",
    JSON.parse(fs.readFileSync(path.join(planRepo, "package.json"), "utf8")).version === "1.2.4" &&
      JSON.parse(fs.readFileSync(path.join(planRepo, "package-lock.json"), "utf8")).version === "1.2.4" &&
      JSON.parse(fs.readFileSync(path.join(planRepo, "package-lock.json"), "utf8")).packages[""].version === "1.2.4" &&
      fs.readFileSync(archivedPlan, "utf8").includes("status: done") &&
      changelog.includes("## [1.2.4] - 2026-11-17") &&
      changelog.includes("archive/001-smoke.md") &&
      backlog.includes("[x] Smoke task") &&
      backlog.includes("Delivered in 1.2.4"),
    `version: ${fs.readFileSync(path.join(planRepo, "package.json"), "utf8")}\nlock: ${fs.readFileSync(path.join(planRepo, "package-lock.json"), "utf8")}\nchangelog:\n${changelog}\nbacklog:\n${backlog}`,
  );
  const archivedText = fs.readFileSync(archivedPlan, "utf8");
  report(
    "spec-plan close records the execution metadata in the archived plan",
    /## Closure\n/.test(archivedText) &&
      archivedText.includes("- **Closed**: 2026-11-17") &&
      archivedText.includes("- **Version**: 1.2.3 → 1.2.4") &&
      archivedText.includes("- **Executed by**: smoke-agent (`smoke-model`)") &&
      archivedText.includes("- **Tokens**: 1234") &&
      archivedText.includes("- **Cost**: 0.01 USD"),
    archivedText,
  );

  // A second close without metadata must still record the section, with unknown values.
  const defaultsPlan = path.join(planRepo, "tech-plans", "002-defaults.md");
  const defaultsText = archivedText
    .replace("title: Smoke plan", "title: Defaults plan")
    .replace("status: done", "status: reviewed")
    .replace("version_bump: patch", "version_bump: none")
    .replace(/^- \*\*Reviewed state\*\*:.*\n/m, "")
    .replace(/\n## Closure[\s\S]*$/, "\n");
  fs.writeFileSync(defaultsPlan, defaultsText, "utf8");
  fs.appendFileSync(path.join(planRepo, "BACKLOG.md"), "- [ ] Defaults task (plan: 002-defaults)\n", "utf8");
  run("spec-plan: close without execution metadata", S.specPlan, ["close", "002", "--date", "2026-11-18"], {
    cwd: planRepo,
  });
  const defaultsArchived = fs.readFileSync(path.join(planRepo, "tech-plans/archive/002-defaults.md"), "utf8");
  report(
    "spec-plan close defaults missing execution metadata to unknown",
    defaultsArchived.includes("- **Executed by**: unknown (`unknown`)") &&
      defaultsArchived.includes("- **Tokens**: unknown") &&
      defaultsArchived.includes("- **Cost**: unknown") &&
      defaultsArchived.includes("- **Version**: unchanged"),
    defaultsArchived,
  );

  // A harness that cannot pass flags exports the four variables instead.
  const envPlan = path.join(planRepo, "tech-plans", "003-env.md");
  fs.writeFileSync(
    envPlan,
    defaultsText.replace("title: Defaults plan", "title: Env plan"),
    "utf8",
  );
  fs.appendFileSync(path.join(planRepo, "BACKLOG.md"), "- [ ] Env task (plan: 003-env)\n", "utf8");
  run("spec-plan: close with execution metadata from the environment", S.specPlan, ["close", "003", "--date", "2026-11-18"], {
    cwd: planRepo,
    env: {
      AISPEC_AGENT: "env-agent",
      AISPEC_MODEL: "env-model",
      AISPEC_TOKENS: "4321",
      AISPEC_COST: "$0.02",
    },
  });
  const envArchived = fs.readFileSync(path.join(planRepo, "tech-plans/archive/003-env.md"), "utf8");
  report(
    "spec-plan close reads AISPEC_* when a flag is absent",
    envArchived.includes("- **Executed by**: env-agent (`env-model`)") &&
      envArchived.includes("- **Tokens**: 4321") &&
      envArchived.includes("- **Cost**: $0.02"),
    envArchived,
  );

  // A provider recognizes its harness from the environment and supplies the four facts.
  const providerDb = path.join(work, "opencode.db");
  const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
  const telemetry = new DatabaseSync(providerDb);
  telemetry.exec(
    `CREATE TABLE session (
       directory TEXT, cost REAL, tokens_input INTEGER, tokens_output INTEGER,
       tokens_reasoning INTEGER, tokens_cache_read INTEGER, tokens_cache_write INTEGER,
       agent TEXT, model TEXT, time_updated INTEGER
     )`,
  );
  telemetry
    .prepare("INSERT INTO session VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(
      planRepo,
      0.125,
      1000,
      200,
      50,
      300,
      0,
      "build",
      JSON.stringify({ id: "smoke-model", providerID: "smoke" }),
      Date.now(),
    );
  telemetry.close();
  const providerPlan = path.join(planRepo, "tech-plans", "004-provider.md");
  fs.writeFileSync(
    providerPlan,
    defaultsText.replace("title: Defaults plan", "title: Provider plan"),
    "utf8",
  );
  fs.appendFileSync(path.join(planRepo, "BACKLOG.md"), "- [ ] Provider task (plan: 004-provider)\n", "utf8");
  run("spec-plan: close with a provider's metadata", S.specPlan, ["close", "004", "--date", "2026-11-18"], {
    cwd: planRepo,
    env: {
      OPENCODE: "1",
      OPENCODE_DB: providerDb,
      AISPEC_AGENT: "",
      AISPEC_MODEL: "",
      AISPEC_TOKENS: "",
      AISPEC_COST: "",
    },
  });
  const providerArchived = fs.readFileSync(path.join(planRepo, "tech-plans/archive/004-provider.md"), "utf8");
  report(
    "spec-plan close reads a detected provider",
    providerArchived.includes("- **Executed by**: build (`smoke/smoke-model`)") &&
      providerArchived.includes("- **Tokens**: 1,550 (input 1,000, output 200, reasoning 50, cache read 300)") &&
      providerArchived.includes("- **Cost**: $0.125000"),
    providerArchived,
  );

  // A provider whose data cannot be read must not fail the close.
  const brokenPlan = path.join(planRepo, "tech-plans", "005-broken.md");
  fs.writeFileSync(brokenPlan, defaultsText.replace("title: Defaults plan", "title: Broken plan"), "utf8");
  fs.appendFileSync(path.join(planRepo, "BACKLOG.md"), "- [ ] Broken task (plan: 005-broken)\n", "utf8");
  run("spec-plan: close continues when a provider cannot read its data", S.specPlan, ["close", "005", "--date", "2026-11-18"], {
    cwd: planRepo,
    env: {
      OPENCODE: "1",
      OPENCODE_DB: path.join(work, "missing.db"),
      AISPEC_AGENT: "",
      AISPEC_MODEL: "",
      AISPEC_TOKENS: "",
      AISPEC_COST: "",
    },
  });
  const brokenArchived = fs.readFileSync(path.join(planRepo, "tech-plans/archive/005-broken.md"), "utf8");
  report(
    "spec-plan close keeps unknown when the provider has no data",
    brokenArchived.includes("- **Executed by**: unknown (`unknown`)") &&
      brokenArchived.includes("- **Tokens**: unknown") &&
      brokenArchived.includes("- **Cost**: unknown"),
    brokenArchived,
  );

  // A configured lockfile that does not exist must abort the close and roll back the bump.
  const lockFailPlan = path.join(planRepo, "tech-plans", "006-lockfail.md");
  fs.writeFileSync(
    lockFailPlan,
    defaultsText
      .replace("title: Defaults plan", "title: Lock fail plan")
      .replace("version_bump: none", "version_bump: patch"),
    "utf8",
  );
  fs.appendFileSync(path.join(planRepo, "BACKLOG.md"), "- [ ] Lock fail task (plan: 006-lockfail)\n", "utf8");
  fs.writeFileSync(
    path.join(planRepo, ".spec-workflow.yml"),
    "plan_dir: tech-plans\nversion:\n  file: package.json\n  field: version\n  bump: plan\n  lockfile: missing.lock\ndocs:\n  changelog: CHANGELOG.md\n  backlog: BACKLOG.md\n",
    "utf8",
  );
  run("spec-plan: close fails when the configured lockfile is missing", S.specPlan, ["close", "006", "--date", "2026-11-18"], {
    cwd: planRepo,
    expect: 1,
  });
  report(
    "spec-plan close rolls back the version when the lockfile step fails",
    JSON.parse(fs.readFileSync(path.join(planRepo, "package.json"), "utf8")).version === "1.2.4" &&
      fs.existsSync(lockFailPlan) &&
      !fs.existsSync(path.join(planRepo, "tech-plans/archive/006-lockfail.md")),
    `version: ${fs.readFileSync(path.join(planRepo, "package.json"), "utf8")}\nplan archived: ${fs.existsSync(path.join(planRepo, "tech-plans/archive/006-lockfail.md"))}`,
  );
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}

if (failures) {
  process.stdout.write(`\n${failures} check(s) failed\n`);
  process.exit(1);
}
process.stdout.write("\nsmoke OK\n");
