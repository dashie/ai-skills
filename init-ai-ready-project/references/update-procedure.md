# Update Procedure

How an already initialized repository is brought to the current skill standard when the
skill gains, changes, or drops a rule.

## Why templates stay clean

The generated Markdown is documentation for people and input for agents. It contains
normal Markdown only, with no HTML marker metadata embedded in the files.

An update can happen months or years after initialization. The current skill describes
the new format and document contracts, and the LLM compares that description with the
repository's actual files. It does not need a marker, manifest, or baseline stored in
the generated repository.

## Ownership

- **Project content** — user-supplied values, project-specific paragraphs, local
  sections, commands, architecture facts — belongs to the repository and must survive.
- **Skill content** — the fixed English-only rule, engineering principles, test and
  design rules, Git process, and baseline wording — belongs to the templates and may
  be updated semantically.
- **Settings** — `.vscode/settings.json` is merged. Missing keys may be added, existing
  values must remain unchanged.

The distinction is inferred from the templates and document contracts, not stored as
ownership metadata in the generated files.

## Applying an update

1. Read the target repository and the current templates.
2. Build a file-by-file change list: added rules, reworded rules, removed rules,
   renamed sections, moved sections, and project-content conflicts.
3. Show the proposed change list and any uncertainty to the user before writing.
4. Apply only approved semantic changes. Never re-render placeholders or rewrite
   project prose from assumptions.
5. Never edit `.gitignore` or create/delete deliverables unless explicitly approved.
6. Run `aispec check --dest "<repo>"` and `git --no-pager diff`.
7. Read the diff and report every project-content or formatting risk that remains.

## Conflict handling

Stop and ask for a decision instead of guessing when:

- the target and template use different heading names;
- local prose appears where a fixed rule was expected;
- a template section was removed and the old rule may still be relevant;
- project facts conflict with a changed template;
- a placeholder is missing, ambiguous, or would require invented data;
- the repository has a custom document map or project-specific section.

The update is complete only after the user approves the resulting diff or the
ambiguous files are left untouched.

## Maintaining the skill

When adding, rewording, or dropping a rule:

1. Edit the template in plain Markdown.
2. Keep fixed rules self-contained and place project placeholders outside fixed prose.
3. Update [document-contracts.md](./document-contracts.md) and the `FIXED_CONTENT`
   expectations in `scripts/check-output.mjs`.
4. Verify `scaffold.mjs` on an empty directory and compare an existing baseline with
   the new template. Both must pass `check-output.mjs`.
