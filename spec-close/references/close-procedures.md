# Deterministic Close

`aispec plan close <REF> [--date YYYY-MM-DD] [--agent A] [--model M] [--tokens N] [--cost C]`
is the only supported close operation. It verifies the recorded PASS and complete implementation
checklist, applies the configured version bump (including the stack's lockfile when it embeds the
project version), updates configured changelog/backlog records, writes a `## Closure` section, sets
the plan status to `done`, and archives it. It does not rerun project tests or edit architecture or
decision documents.

## Closure record

Before archiving, the helper appends a `## Closure` section to the plan:

```markdown
## Closure

- **Closed**: 2026-11-18
- **Version**: 1.2.3 → 1.2.4
- **Executed by**: <agent> (`<model>`)
- **Tokens**: <tokens>
- **Cost**: <cost>
```

`--agent`, `--model`, `--tokens`, and `--cost` fill the execution fields; the environment
variables `AISPEC_AGENT`, `AISPEC_MODEL`, `AISPEC_TOKENS`, and `AISPEC_COST` fill whichever
flag is absent (a flag wins), and a detected provider in `spec-workflow/providers/` fills what
both leave open. Every value no source supplies is written as `unknown`, so the section is
always complete; a provider that cannot read its data is skipped and the close still
succeeds. `--date` sets `Closed`. The
version line shows the applied transition, or `unchanged` when the bump is `none`. If the plan
already carries a `## Closure` section, it is replaced rather than duplicated. The section is
written to the same file that is archived, so the archived record keeps the metadata.

## Version configuration

Set the canonical version location in `.spec-workflow.yml`:

```yaml
version:
  file: package.json
  field: version
  bump: plan
```

With `bump: plan`, `version_bump` in the plan controls the increment. A profile value of
`patch`, `minor`, `major`, or `none` overrides the plan. A bump requires exactly one
configured version value and a plain `MAJOR.MINOR.PATCH` version.

Supported forms:

| File | `version.field` example |
|---|---|
| JSON | `version` or a dotted path such as `metadata.version` |
| TOML / INI / CFG | `project.version` (section and key) or `version` (root key) |
| YAML | `version` (root key) |
| Plain `.txt` / `.version` / `VERSION` | Empty |

Section/key text files must use `key = value` or `key: value`; the selected field must
match exactly once in its section. XML and unsupported formats, pre-release versions,
missing fields, ambiguous matches, and archive-name conflicts fail with an error.

## Lockfile synchronization

Some stacks store the project version in their lockfile. When the configured `version.file` is
one of these, `close` must update the lockfile together with the manifest:

| `version.file` | Lockfile | Command run by `close` |
|---|---|---|
| `package.json` | `package-lock.json` | `npm install --package-lock-only --ignore-scripts --no-audit --no-fund --offline` |
| `Cargo.toml` | `Cargo.lock` (nearest ancestor, for workspaces) | `cargo update --workspace --offline` |
| `pyproject.toml` | `uv.lock` (nearest ancestor) | `uv lock --offline` |

After running the command, `close` verifies the result — npm lock entries by reading
`version` and `packages[""].version` (or the workspace entry), Cargo with
`cargo metadata --locked --offline --no-deps`, uv with `uv lock --check --offline`. Only then
does it archive the plan.

If the command or the verification fails, the write is rolled back: every file already written
(manifest, changelog, backlog, plan, lockfile) is restored and the close exits non-zero without
archiving. A lockfile that does not exist is left absent: a project without a lockfile is not
given one.

Override the detection or the command when the layout is non-standard:

```yaml
version:
  file: Cargo.toml
  field: package.version
  bump: plan
  lockfile: crates/app/Cargo.lock    # optional, must resolve inside the repository
  lock_command: "cargo update --workspace"  # optional, trusted profile command
```

The two keys are supported only for the three stacks above; stacks that do not embed the
project version in a lockfile (Go, Maven, Gradle, pnpm, yarn, Composer, NuGet, …) need no
lockfile step and report `lockfile: n/a`.

## Changelog and backlog

When `docs.changelog` names an existing file, the helper adds a release section with the
close date (UTC today by default; override with `--date`) and a plan-linked entry. Categories
are selected from the plan type: feature → `Added`, fix → `Fixed`, security → `Security`,
and other types → `Changed`. A `version_bump: none` entry goes under `[Unreleased]`.

When `docs.backlog` names an existing file, exactly one line must contain the plan filename
stem (for example, `001-example`). The helper checks an unchecked Markdown box and adds a
delivered marker with the version and archived plan link. Missing or ambiguous matches fail
before any files are written; absent or unconfigured documentation paths are skipped.

The helper changes only the configured version field, the matching lockfile when the stack
embeds the project version, configured changelog/backlog entries, the plan's `status` and
`## Closure` section, and the plan's location. It does not write Git history.
