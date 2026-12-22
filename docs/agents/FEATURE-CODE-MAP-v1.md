# Feature-to-code map v1

Use this as a starting index when opening a new session or locating a feature. Paths and symbol names are more stable than line numbers; confirm each symbol in the current checkout before editing. Update this map when a feature moves or its main entry point changes.

## Main boundaries

- `index.js` is the extension runtime and coordinates settings, chat parsing, playback, inline illustrations, and message lifecycle.
- `studio-ui.js` renders the studio, cast, voice, and image workbench interfaces.
- `comfyui-studio.js` holds image prompt/workflow helpers and HTTP client functions used by the studio and extension.
- `server/breeze_api.py` is the FastAPI sidecar. It serves voice, image-generation proxy, portrait, library, style, scene-audio, and illustration-cache endpoints.
- `voice-studio.js`, `scene-mixer.js`, `scene-vfx.js`, `vfx-text.js`, `vfx-webgl.js`, `chat-filter.js`, and `pack-manager.js` hold focused feature modules.
- `style.css` contains plugin, studio, chat, and responsive layout styles.

## Feature entry points

| Feature | Main files and entry points |
| --- | --- |
| Extension startup, settings, and migrations | `manifest.json`; `index.js`: `onInstall()`, `onUpdate()`, `getSettings()`, `saveSettings()`, `getComfyConfig()`, `injectSettingsPanel()` |
| Dialogue parsing and character resolution | `index.js`: `parseVNLine()`, `parseRP()`, `getMergedCharacterList()`, `resolveNpcVoice()` |
| TTS generation and message playback | `index.js`: `ensureAudioRecord()`, `playSingleLine()`, `streamInferAndPlay()`, `inferMessageAudios()`, `playMessageQueue()`, `autoPlayMessage()`; `server/breeze_api.py`: `/tts`, `/tts_ref` |
| Voice configuration and voice library | `index.js`: `showConfigPopup()`, `cloneVoice()`, `handleUpload()`; `studio-ui.js`: `renderStudioTab()`, `openVoiceWizard()`; `voice-studio.js`: upload, metadata, and media helpers; `server/breeze_api.py`: `/voices`, `/api/v1/upload`, voice metadata and synthesis helpers |
| Scene audio playback and mixing | `index.js`: `AmbientPlayer`, `syncSceneVfxFromSettings()`; `scene-mixer.js`: `createMixState()`, `planScene()`; `scene-vfx.js`: `SceneVfx` |
| Inline illustration directives and paragraph cards | `index.js`: `processInlineImageDirectives()`, `_injectParagraphIllusButtons()`, `injectInlineButtons()`, `_openInlineCardEditor()`, `_openParaPrepCard()`, `runInlineCardGeneration()` |
| Illustration cache and history | `index.js`: `_normalizeIllusRecord()`, `saveIllusEditState()`, `appendIllusHistory()`, `selectIllusHistoryIndex()`; `comfyui-studio.js`: `batchFetchIllusCache()`, `saveIllusToSidecar()`, `deleteIllusOnSidecar()`; sidecar routes `/illus/batch-get`, `/illus/save`, `/illus/file/{khash}/{filename}`, `/illus/delete` |
| ComfyUI prompt assembly and generation | `comfyui-studio.js`: `buildImageAssistPrompt()`, `extractImageDirectives()`, `buildComfyWorkflow()`, `fetchComfyStatus()`, `generateComfyImage()`; `server/breeze_api.py`: `/comfyui/status`, `/comfyui/generate`, `/comfyui/loras`, `/comfyui/resume_tts` |
| Studio and image workbench UI | `studio-ui.js`: `openStudioModal()`, `mountStudioModal()`, `switchStudioMainTab()`, `renderCastTab()`, `renderStudioTab()`, `renderImageTab()` |
| Portraits, history, and style catalog | `studio-ui.js`: `_renderPortraitLibraryView()`, `_openPortraitHistoryModal()`, `_openStyleCatalogModal()`; `comfyui-studio.js`: portrait, history, and style client functions; `server/breeze_api.py`: `/portraits/*`, `/styles*` |
| Character library and Bangumi import | `comfyui-studio.js`: `bgmInspect()`, `bgmImport()`, `fetchLibraryFolders()`, `fetchLibraryItems()`, `saveLibraryItem()`; `server/breeze_api.py`: `/library/bangumi/*`, `/library/*` |
| Preset and rule-pack import/export | `pack-manager.js`: `encodeMvPack()`, `decodeMvPack()`, `exportPackAssetsFromSidecar()`, `checkPackConflictsOnSidecar()`, `importPackAssetsToSidecar()`; sidecar routes `/pack/*` |
| Chat tag filtering | `chat-filter.js`: `normalizeTagHidingSettings()`, `buildSceneHideScript()`, `upsertScript()`, `removeScript()`, `applyPromptTagStripInPlace()`; integration and settings UI in `index.js` |
| Text, scene, and WebGL visual effects | `vfx-text.js`: `TextVfx`; `scene-vfx.js`: `SceneVfx`; `vfx-webgl.js`: `WebGLVfx`; `style.css` for presentation |

## Common change paths

- For a studio UI change, start in `studio-ui.js`; follow its `_ctx` calls into `index.js` or its imports into `comfyui-studio.js` and `voice-studio.js`.
- For a ComfyUI or sidecar issue, trace the client function in `comfyui-studio.js` to the matching route in `server/breeze_api.py`, then to the external service call.
- For a chat or playback issue, start at the matching `index.js` event/entry function and follow the call into parsing, voice resolution, cache, and playback helpers.
- For a visual issue, identify the owning UI module first, then find the related selectors in `style.css`.

## Validation references

For JavaScript syntax validation, use the compatible Node executable available in the current environment with `node --check index.js`; confirm the executable is available before running it. For module-load checks, use the project's browser/runtime environment because these modules may depend on SillyTavern or browser globals. Check `docs/IMPLEMENTATION.md` for package-building and compatibility notes; verify referenced scripts exist before relying on them.
