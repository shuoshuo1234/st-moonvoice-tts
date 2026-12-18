# Issue tracker: GitHub

Issues and specs live in GitHub Issues for `shuoshuo1234/st-moonvoice-tts`.
Always pass `--repo shuoshuo1234/st-moonvoice-tts` to `gh` commands; this clone also has an `upstream` remote, and `gh` may resolve to it by default.

- Create: `gh issue create --repo shuoshuo1234/st-moonvoice-tts --title "..." --body "..."`
- Read: `gh issue view <number> --repo shuoshuo1234/st-moonvoice-tts`
- List: `gh issue list --repo shuoshuo1234/st-moonvoice-tts --state open`
- Track dependencies with GitHub issue dependency links when available; otherwise record `Blocked by: #<number>` in the issue body.
- Keep implementation tickets linked to their parent issue. Use the project's `dev` branch for development; do not target `main` for routine changes.
- PRs are not a triage surface.
