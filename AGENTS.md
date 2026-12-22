## Session start

At the start of a task, read `docs/agents/SESSION-START.md` for the short context path and task-specific references. Then follow the existing rules below; do not load long implementation notes unless the task needs them.

## Agent skills

### Feature code map

When locating or changing a feature, consult `docs/agents/FEATURE-CODE-MAP-v1.md` for its files and stable entry points, then verify those symbols in the current checkout. The map avoids line numbers because they shift as code changes.

### Project workflow

Before changing source, follow `docs/agents/project-maintenance-v1.md` for the backup, approval, validation, and branch rules. For hard-to-reproduce bugs, use a tight repro loop before forming a fix hypothesis.

### Issue tracker

Track project work in GitHub Issues for `shuoshuo1234/st-moonvoice-tts`. Pass `--repo shuoshuo1234/st-moonvoice-tts` to `gh` commands because this clone also has an upstream remote. See `docs/agents/issue-tracker.md`.

### Domain docs

Use a single project glossary at `GLOSSARY.md` and decisions under `docs/adr/`. Add terms and decisions as they become useful. See `docs/agents/domain.md`.
