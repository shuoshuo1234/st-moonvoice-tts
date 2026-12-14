"""MoonVoice Sidecar 底座启动器。

优先加载与可执行文件同级目录下的外置 `breeze_api.py`（仅 ~100 KB，便于热更新）；
若同级目录没有外置脚本，或外置脚本加载失败，则回退使用内置打包的 `breeze_api` 模块。
"""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path


def _base_dir() -> Path:
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent


def _load_breeze_api():
    ext_script = _base_dir() / "breeze_api.py"
    if ext_script.is_file():
        try:
            spec = importlib.util.spec_from_file_location("breeze_api", str(ext_script))
            if spec and spec.loader:
                mod = importlib.util.module_from_spec(spec)
                sys.modules["breeze_api"] = mod
                spec.loader.exec_module(mod)
                print(f"[boot] loaded external breeze_api.py: {ext_script}")
                return mod
        except Exception as exc:
            print(f"[boot] warning: failed to load external breeze_api.py ({exc}), falling back to bundled")
    import breeze_api as bundled_mod  # noqa: F401
    print("[boot] loaded bundled breeze_api")
    return bundled_mod


if __name__ == "__main__":
    _load_breeze_api().main()
