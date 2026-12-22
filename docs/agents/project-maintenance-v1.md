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
5. After editing JavaScript, run `node --check index.js` with a compatible Node executable available in the current environment. Verify browser-dependent module loading in the SillyTavern runtime when the change requires it; do not treat a bare ESM import as a valid check when its browser or host dependencies are absent. If `server/breeze_api.py` changes, remind the user to restart the sidecar.
6. After validation, commit and push routine development changes to `origin/dev` only when the user has requested those delivery steps; do not push routine work directly to `main`.
