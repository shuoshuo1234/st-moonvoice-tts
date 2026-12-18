# Keep inference services external to this repository

The repository owns the MoonVoice extension, sidecar, and package tooling; Breeze TTS and ComfyUI remain external services connected through HTTP APIs. This keeps large model runtimes and their separate dependencies out of the plugin repository while allowing MoonVoice to coordinate voice and image workflows.
