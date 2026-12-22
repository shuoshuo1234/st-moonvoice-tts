# Session start guide

Use this page to load only the context needed for the current task. The repository and current Git state are the source of truth; this guide is a navigation index, not a duplicate project history.

## First pass

1. Read the root `AGENTS.md` and this guide.
2. Check the current branch, worktree status, and recent commits before proposing or making changes. Keep existing user edits intact.
3. For feature work, open `docs/agents/FEATURE-CODE-MAP-v1.md`, confirm its symbols in the checkout, and read only the relevant code path.
4. Before source changes, follow `docs/agents/project-maintenance-v1.md`. For domain terms or durable design decisions, follow `docs/agents/domain.md` and the linked glossary or ADRs.
5. Read the task-specific references below only when that branch applies.

## Task references

| Task | Read next |
| --- | --- |
| Feature or bug in extension, studio, voice, illustrations, or effects | `docs/agents/FEATURE-CODE-MAP-v1.md`; then the owning source module |
| Sidecar API, media, cache, or persistence | `docs/agents/FEATURE-CODE-MAP-v1.md`, `server/README.md`, and the matching route in `server/breeze_api.py` |
| Package build, release contents, or compatibility | Relevant section of `docs/IMPLEMENTATION.md`, then `package/build-package.py`; verify every referenced script exists in this checkout |
| Prompt behavior | `docs/prompt-versions/README.md` and only the prompt version relevant to the change |
| Remote or LAN access | `docs/REMOTE-ACCESS.md` and `server/README.md` |
| User-facing behavior or setup | Relevant section of `README.md`; use `README_EN.md` when the English copy is in scope |
| New domain term or hard-to-reverse design choice | `GLOSSARY.md`, `docs/adr/`, and `docs/agents/domain.md` |
| GitHub issue work | `docs/agents/issue-tracker.md` |

## Context hygiene

- Prefer this index and the feature map over loading whole long-form documents. Search within a document for the relevant heading, then read that section.
- Treat `CHANGELOG.md` and Git history as historical evidence; use current source, current docs, and the user's report for current behavior.
- Record durable shared terminology in `GLOSSARY.md` and durable architecture decisions in an ADR. Do not turn this guide into a per-session memory log.
- Before handing work to another session, leave a compact brief with the observed behavior, confirmed evidence, files involved, and exact remaining step. Do not repeat context already captured in a linked issue or spec.

## Validation

Use the checks listed in `docs/agents/project-maintenance-v1.md` and the feature map. Confirm the tool and any referenced script exist in the current environment before relying on it. Browser-dependent module behavior belongs in the SillyTavern runtime; syntax checks alone do not establish runtime behavior.
