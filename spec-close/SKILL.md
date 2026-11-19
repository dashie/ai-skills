---
name: spec-close
description: 'Close a reviewed tech plan: run the deterministic close command to verify the PASS gate and checklist, apply the configured version bump, mark the plan done, and archive it. Use when the user asks to close, finish, archive, release, or finalize a plan, says "spec-close", "chiudi il piano", "archivia il piano", "chiudiamo questa feature". It never implements, reviews, or plans.'
argument-hint: '<plan number, number-slug, or path>'
---

# Spec-Close — Close a Reviewed Plan

Closing is bookkeeping, not a second review. The review already owns the code and quality
checks; this phase verifies the recorded PASS and checklist, applies the configured version
bump, and archives the plan.

## Position in the workflow

```
spec-review ──reviewed + PASS──► spec-close ──done──► archive/
```

## Close

Run the deterministic helper command from the repository root:

```
aispec plan close <REF> [--date YYYY-MM-DD] [--agent A] [--model M] [--tokens N] [--cost C]
```

`close` checks the plan is `reviewed`, validates its latest review verdict is PASS, and
requires every implementation checklist item to be ticked. It applies the `version.bump`
policy from `.spec-workflow.yml` (`plan` uses the plan's `version_bump`), then sets status to
`done` and moves the file to the configured archive directory. If `docs.changelog` and
`docs.backlog` are configured and exist, it adds a changelog entry and marks the unique
backlog line containing the plan filename as delivered. If the backlog reference is absent
or ambiguous, it stops before writing. It does not rerun tests or repeat the code review.
Use `--date` to set the release date; otherwise the helper uses the current UTC date.

`close` also writes a `## Closure` section into the plan itself, so the archived record keeps
the closure facts permanently: close date, version transition, agent, model, tokens, and cost.
Pass the execution metadata with `--agent`, `--model`, `--tokens`, and `--cost`, or let the
harness export `AISPEC_AGENT`, `AISPEC_MODEL`, `AISPEC_TOKENS`, and `AISPEC_COST`; a flag wins
over the variable. When a value is still missing, the helper asks the optional
[providers](../spec-workflow/providers/README.md) in the spec-workflow skill, and a known
harness fills it. Any value no source supplies is recorded as `unknown`; never invent or
estimate it. A provider that cannot read its data is skipped silently, so the close still
succeeds. Re-closing a plan replaces an existing `## Closure` section instead of appending a
second one.

The version file and field must be configured in `.spec-workflow.yml`. The helper supports
JSON fields (including dotted paths), section/key text formats such as TOML, YAML root keys,
and plain `.txt`/`.version` files. Versions must be `MAJOR.MINOR.PATCH`; unsupported formats or
pre-release versions fail safely. See [close-procedures.md](./references/close-procedures.md)
for exact field formats and record-update behavior.

When the bumped version file belongs to a stack whose lockfile embeds the project version,
`close` updates the lockfile in the same operation: `package.json` → `package-lock.json`,
`Cargo.toml` → `Cargo.lock`, `pyproject.toml` → `uv.lock`. It runs the stack's own tool
(`npm install --package-lock-only … --offline`, `cargo update --workspace --offline`, `uv lock --offline`)
and then verifies that the lockfile agrees with the new version. If the tool is missing, fails,
or the verification fails, every written file is restored and the plan is not archived.
`version.lockfile` and `version.lock_command` in the profile override the detected path and
the command. Stacks that do not embed the project version in a lockfile (Go, Maven, Gradle,
pnpm, yarn, Composer, NuGet, …) need no lockfile step.

Do not edit the plan's goals, steps, notes, or verdict while closing. Decision records and
architecture documents are not modified by `close`; they remain ordinary documentation work
and should already be addressed by review where applicable.

## Close report

Deliver, in chat:

```markdown
## Closed — <plan title> (#NNN)

- **Status**: done, archived at `<path>`
- **Version**: <old> → <new>, or unchanged
- **Changelog / backlog**: updated or n/a
- **Executed by**: <agent name> (`<model>`), <tokens> tokens, <cost>

### Commit message
`<type>(<scope>): <description>`

### Remaining manual steps
- [ ] Review and commit the changes
- [ ] Push and open the merge request / pull request
- [ ] Tag `<version>` if the project releases from tags
```

Always pass the **Executed by** data to the helper, and always include it in the chat report as
well, even when the values are unavailable. Take the agent name, model, token count, and cost
from the session's own usage/accounting data when it is accessible — a harness can export the
four `AISPEC_*` variables, or a provider in `spec-workflow/providers/` can read it — and for
every value the session does not expose, write `unknown` instead of omitting the field or
estimating it:

```markdown
aispec plan close 001 --agent "unknown" --model "unknown" --tokens unknown --cost unknown
```

```markdown
- **Executed by**: unknown (`unknown`), unknown tokens, unknown cost
```

The same rule governs the `## Closure` section the helper writes: omitted options are stored
as `unknown`, never blank. Never infer, approximate, or fabricate usage numbers, and never
copy them from another session. The values describe the run that executed the plan, not this
close run. Do not hand-edit the `## Closure` section to fix a missing value after closing;
report the gap instead.

The helper never commits, pushes, or tags. The user does.

## Guardrails

- Use only `spec-plan.mjs close` for the close operation. If the helper is unavailable,
  stop and report the blocker.
- Never close without a PASS or with unticked checklist items.
- Never alter the plan's goals, steps, notes, or verdicts while closing; the helper adds only
  the `## Closure` record, and the rest of the file is a record.
- Never run `git commit`, `git push`, `git tag`, or any history-changing command unless the
  profile sets `git.allow_writes: true`.
- Never delete the archived plan, and never renumber it.
- If the user asks to reopen after closing, propose `spec-plan` for a new plan that
  references the archived one in `depends_on`; create it only when the user explicitly asks
  for `spec-plan`, and never edit history.

## Outputs

- Version bumped (when applicable); the companion lockfile updated and verified when the stack
  embeds the project version in it; plan marked `done` with a `## Closure` section recording
  date, version transition, agent, model, tokens, and cost; plan moved to the archive directory.
- A close report with the execution metadata (agent, model, tokens, cost), the suggested
  commit message, and the manual steps left to the user.
