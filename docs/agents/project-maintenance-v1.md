# Project maintenance workflow v1

## Scope and priorities

- Maintain the extension, sidecar, and package/build tools in this repository. Integrate with Breeze TTS and ComfyUI as external services.
- Support desktop and mobile use with SillyTavern and TauriTavern.
- Preserve existing behavior and user data, including settings, audio and illustration caches, and history. Prioritize stability and regressions before adding features.
- Keep plugin and integration-package versioning separate. See `docs/IMPLEMENTATION.md` for the current version rules.

## Source changes

1. Work on `dev`; keep `main` as the stable branch. Confirm the repository and worktree state before editing.
2. Preserve a recoverable backup before changing source files. For a substantial change, keep a file-level copy outside the plugin root as well.
3. For code changes, first report the observed cause and proposed change, then wait for the user's approval before editing.
4. Reproduce bugs with the narrowest useful check. For difficult or intermittent bugs, build a tight feedback loop before forming a fix hypothesis and add a regression check when a suitable seam exists.
5. After editing JavaScript, run the bundled Node syntax check and ESM import check from the handoff guide. Confirm the configured Node executable exists first. If `server/breeze_api.py` changes, remind the user to restart the sidecar.
6. After validation, commit and push routine development changes to `origin/dev`; do not push routine work directly to `main`.

The handoff guide's current Node path is `E:\C\SillyTavern-Community-0.1.0-alpha.8-win-x64\resources\runtime\node.exe`. If that path is unavailable in a future environment, locate the project's compatible Node executable before running the equivalent checks.
