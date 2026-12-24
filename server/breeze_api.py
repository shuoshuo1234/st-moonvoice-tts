"""Breeze TTS 2 sidecar for the SillyTavern plugin ST-MoonVoice.

Responsibilities
  * voice library on disk        voices/<id>.wav + voices/<id>.json
  * transcript CRUD              (manual entry, per design decision)
  * loudness check on upload     (shouty references ruin every output)
  * serialised forwarding        to the audio.cpp Breeze server (single-concurrency)
  * manage page                  GET /

Backend: audio.cpp Breeze on 127.0.0.1:7870. Omitting `stream_format` makes it
return a ready WAV, which is what the plugin expects as a binary blob.

Run:  <breeze-venv>\\Scripts\\python.exe breeze_api.py [--data-dir <voices 与 pjy 的父目录>]
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import io
import json
import mimetypes
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import ipaddress
import urllib.error
import urllib.request
import uuid
import zipfile
from urllib.parse import quote, urlsplit
from dataclasses import dataclass, asdict, field
from pathlib import Path

import numpy as np
import soundfile as sf
import uvicorn
from fastapi import FastAPI, File, Form, HTTPException, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

def _is_frozen() -> bool:
    """是否运行在 PyInstaller 打出来的 exe 里。"""
    return bool(getattr(sys, "frozen", False))


def _asset_dir() -> Path:
    """资源目录：webui.html / manage.html 这类随代码分发的文件在这里找。

    PyInstaller 单文件模式下 __file__ 指向临时解包目录（sys._MEIPASS），
    所以必须走 _MEIPASS，不能靠 __file__ 的父目录。
    """
    if _is_frozen():
        return Path(getattr(sys, "_MEIPASS", Path(sys.executable).parent))
    return Path(__file__).resolve().parent


def _exe_dir() -> Path:
    """程序自身所在目录：数据目录的默认值。

    冻结后必须用 sys.executable 的父目录 —— 那是用户解压出来的真实位置。
    若沿用 _MEIPASS，voices/ 与 pjy/ 会被写进临时目录，程序一退出就没了。
    """
    if _is_frozen():
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent


HERE = _asset_dir()
DATA_DEFAULT = _exe_dir()


def _resolve_data_dir() -> Path:
    """数据目录（voices/ 与 pjy/ 的父目录）。

    优先级：--data-dir 参数 > 环境变量 BREEZE_DATA_DIR > 程序所在目录。
    不传参数时就是程序所在目录，与旧行为一致。

    必须在模块加载期就解析出来：VOICES_DIR / SCENE_AUDIO_DIR 是模块级常量，
    下面有几十处引用它们，等到 main() 里再解析就太晚了。
    """
    argv = sys.argv[1:]
    for i, arg in enumerate(argv):
        if arg == "--data-dir" and i + 1 < len(argv):
            return Path(argv[i + 1]).expanduser().resolve()
        if arg.startswith("--data-dir="):
            return Path(arg.split("=", 1)[1]).expanduser().resolve()
    env = os.environ.get("BREEZE_DATA_DIR")
    if env:
        return Path(env).expanduser().resolve()
    return DATA_DEFAULT


DATA_DIR = _resolve_data_dir()
VOICES_DIR = DATA_DIR / "voices"
# 临时参考音频：工作台「合成」页拖进来那一段，只给本次合成用。
# 刻意放在 voices/ 之外 —— 它是「试一下」，不是音色库成员，不该出现在 /voices
# 列表里、也不该被 NPC 自动分配挑中。按内容哈希命名：ASCII 安全、同内容天然去重。
# 整个目录随时可以删，不影响音色库与场景音效。
REFS_DIR = DATA_DIR / "refs"
# 角色立绘母图与透明展示抠图目录（按 card_id 分组，不混入 voices/ 音色库）
PORTRAITS_DIR = DATA_DIR / "portraits"
# 离线风格图鉴目录（styles.json + thumbs/*.webp）
STYLES_DIR = DATA_DIR / "styles"
# 正文插画磁盘缓存目录（按 key 哈希分目录，存 webp 图片与轻量 meta.json）
ILLUS_CACHE_DIR = DATA_DIR / "illus_cache"
# 场景音效目录。插件按「场景标签名」找 <名字>.<后缀>，所以文件名必须与提示词里的
# 场景标签完全一致（含大小写）。原版 IndexTTS 的 api.py 也是放在脚本旁边的 pjy/。
SCENE_AUDIO_DIR = DATA_DIR / "pjy"
PACKS_DIR = DATA_DIR / "packs"
PACKS_STATE_FILE = PACKS_DIR / ".moondock_packs.json"
COMFY_MODEL_OVERRIDES_FILE = DATA_DIR / "comfy_model_overrides.json"
EXT_STATE_FILE = DATA_DIR.parent / ".moondock_ext.json"
_PACK_ARCHIVE_LOCK = threading.Lock()
_PACK_ARCHIVE_INDEX: dict[str, tuple[float, dict[str, str]]] = {}
_R_LEVEL_AUDIO_KEYWORDS = (
    "抽插", "打桩", "口交", "吮吸", "手淫", "指交", "震动棒",
    "舔舐", "深喉", "体内", "粘液", "射精", "口爆", "高潮", "潮吹",
    "插入", "拔出", "亲吻", "解皮带", "撕裂", "吞咽", "干呕",
    "衣物拉链", "衣物首饰", "呼吸嗅闻", "心跳-",
)


def _is_ext_audio_enabled() -> bool:
    for cand in (EXT_STATE_FILE, DATA_DIR / ".moondock_ext.json"):
        if cand.is_file():
            try:
                raw = json.loads(cand.read_text(encoding="utf-8"))
                return bool(raw.get("ext_audio_enabled", False))
            except Exception:
                return False
    return False


def _is_r_level_scene_audio(fname: str, rel: str = "") -> bool:
    rel_norm = str(rel or "").replace("\\", "/").lower()
    if any(seg in ("亲密", "intimate", "nsfw", "r18", "r-18") for seg in rel_norm.split("/")):
        return True
    if fname in DEFAULT_SCENE_AUDIO_FILES:
        return False
    return any(kw in fname for kw in _R_LEVEL_AUDIO_KEYWORDS)


def _collect_disabled_pack_assets() -> tuple[set[str], set[str], set[str]]:
    """收集所有已停用资源包的 (音色相对路径, 立绘 folder/char_key, 自定义/R级音效基名)。"""
    disabled_voices: set[str] = set()
    disabled_portraits: set[str] = set()
    disabled_audio_stems: set[str] = set()
    if not PACKS_DIR.is_dir():
        return disabled_voices, disabled_portraits, disabled_audio_stems

    enabled_map, _ = _load_packs_state()
    enabled_voices: set[str] = set()
    enabled_portraits: set[str] = set()
    enabled_audio_stems: set[str] = set()
    audio_exts = (".wav", ".mp3", ".flac", ".m4a", ".ogg", ".aac")

    for entry in sorted(PACKS_DIR.iterdir(), key=lambda p: p.name):
        name = entry.name
        if name.startswith("."):
            continue
        if entry.is_dir():
            pid = name
            is_on = enabled_map.get(pid, True)
            for sub in ("assets/voices", "voices"):
                vdir = entry / sub
                if not vdir.is_dir():
                    continue
                wavs = list(vdir.glob("*.wav"))
                for s in vdir.iterdir():
                    if s.is_dir():
                        wavs.extend(s.glob("*.wav"))
                for w in wavs:
                    rel = w.relative_to(vdir).as_posix()
                    (enabled_voices if is_on else disabled_voices).add(rel)
            for sub in ("assets/portrait_library", "portrait_library"):
                pdir = entry / sub
                if not pdir.is_dir():
                    continue
                for fdir in pdir.iterdir():
                    if not fdir.is_dir():
                        continue
                    for cdir in fdir.iterdir():
                        if cdir.is_dir() and (cdir / "meta.json").is_file():
                            key = f"{fdir.name}/{cdir.name}"
                            (enabled_portraits if is_on else disabled_portraits).add(key)
            for sub in ("assets/pjy", "pjy", "assets/ambient", "ambient"):
                adir = entry / sub
                if not adir.is_dir():
                    continue
                for f in adir.rglob("*"):
                    if f.is_file() and f.suffix.lower() in audio_exts:
                        if f.name not in DEFAULT_SCENE_AUDIO_FILES:
                            (enabled_audio_stems if is_on else disabled_audio_stems).add(f.stem)
        elif entry.is_file() and name.lower().endswith(".mvpack"):
            pid = entry.stem
            is_on = enabled_map.get(pid, False)
            idx = _get_archive_pjy_index(entry)
            for inner_rel in idx.keys():
                fname = Path(inner_rel).name
                if fname not in DEFAULT_SCENE_AUDIO_FILES:
                    (enabled_audio_stems if is_on else disabled_audio_stems).add(Path(fname).stem)

    return (
        disabled_voices - enabled_voices,
        disabled_portraits - enabled_portraits,
        disabled_audio_stems - enabled_audio_stems,
    )
# 四个子文件夹决定播放行为（提示词无需为此改动，模型照常写标签）：
#   环境音效    -> 循环、顶替上一段、带淡入淡出（旧行为，永不被事件打断）
#   环境音效01  -> 第二条循环轨：与环境音效**并存**，可被事件音效01 打断
#   事件音效    -> 只播一次、叠在循环轨之上（旧行为，每次出现都响）
#   事件音效01  -> 场景名变化时响一次，且**有打断能力**（停掉 环境音效01；同名不打断）
#
# 这两组"01"文件夹是给同一场景叠加多层音效用的：把 房间底噪 / BGM / 开门声
# 分别命名成同一个名字（如 室内_房间）放进不同文件夹，模型写 [室内_房间] 时
# 三处会一起播。轨道 id 与插件的 scene-mixer.js 里 TRACK_RULES 的 id 必须一致。
AMBIENT_SUBDIR = "环境音效"
AMBIENT1_SUBDIR = "环境音效01"
EVENT_SUBDIR = "事件音效"
EVENT1_SUBDIR = "事件音效01"
# 轨道 id -> 文件夹名。根目录的文件也算 ambient（兼容旧布局）。
SCENE_TRACKS = {
    "ambient": AMBIENT_SUBDIR,
    "ambient1": AMBIENT1_SUBDIR,
    "event": EVENT_SUBDIR,
    "event1": EVENT1_SUBDIR,
}
DEFAULT_BACKEND = "http://127.0.0.1:7870"
DEFAULT_COMFYUI = "http://127.0.0.1:8188"
DEFAULT_MODEL = "breeze-tts-2"

# --------------------------------------------------------------------------- 署名
# 这套东西是谁做的、基于什么。放在 /health 与两个页面里，让「这个包从哪来的」一眼可查。
#
# 刻意**只写声明性信息**（名称、作者、仓库、上游），不写任何用户或机器相关的标识：
# 那会变成追踪个人，既不合规也没必要。想在输出音频里嵌元数据这类「水印」也是同理 ——
# 拦不住决心要去掉的人，真正管用的是 AGPL 本身的署名义务。
#
# 版本号与仓库根目录 manifest.json 保持一致，改版本时两处一起改。
SOFTWARE_NAME = "月声 MoonVoice"
SOFTWARE_VERSION = "1.2.7-moonvoice.6"
SIDECAR_API_LEVEL = 2
SOFTWARE_AUTHOR = "古木兆月"
SOFTWARE_REPO = "https://github.com/yukarysat/st-moonvoice-tts"
SOFTWARE_UPSTREAM = "Breeze TTS 2（breezeblue-ai/breeze-tts）· audio.cpp 运行时"
SOFTWARE_LICENSE = "AGPL-3.0（侧车与插件）· Apache-2.0（audio.cpp 运行时）"

# References louder than this are almost certainly shouting; Breeze inherits that energy.
LOUD_RMS_DBFS = -14.0
# Below this the reference is too quiet to clone reliably.
QUIET_RMS_DBFS = -30.0

# 能当参考音频的格式（按 libsndfile 1.2 的能力；m4a/aac 读不了，会明确报错）
REF_EXTS = {".wav", ".mp3", ".flac", ".ogg", ".oga", ".opus", ".aiff", ".aif", ".au", ".w64"}
# 参考音频通常几秒到几十秒，给足余量，同时挡住误传的大文件
MAX_REF_BYTES = 40 * 1024 * 1024

_BACKEND = DEFAULT_BACKEND
_COMFYUI = DEFAULT_COMFYUI
_BACKEND_DIR: Path | None = None
_BACKEND_PROC: subprocess.Popen | None = None
_MODEL = DEFAULT_MODEL
_LOCK = threading.Lock()  # Breeze & ComfyUI share GPU; serialise every heavy task

# NPC 音色标签。子文件夹用这些名字命名，音色即被归入该标签。
VOICE_TAGS = [
    "男-儿童", "男-少年", "男-青年", "男-中年", "男-老年",
    "女-儿童", "女-少年", "女-青年", "女-中年", "女-老年",
    "中性-未定",
]


# --------------------------------------------------------------------------- models

@dataclass
class Voice:
    id: str                      # relative POSIX path, e.g. "xingmi02.wav" or "男-中年/车夫.wav"
    name: str = ""
    ref_text: str = ""           # must match the audio exactly
    language: str = "zh"
    default_instruction: str = ""  # used when a line carries no emotion description
    guidance_scale: float = 4.0
    rms_dbfs: float = 0.0
    duration_s: float = 0.0
    sample_rate: int = 0
    tag: str = ""                # NPC 标签，由文件夹名推导（根目录音色可手填）
    created: float = field(default_factory=time.time)
    pack_id: str = ""            # 来源资源包 ID（空字符串表示基础音色目录）
    _source_wav: Path | None = field(default=None, repr=False, compare=False)

    @property
    def wav_path(self) -> Path:
        if self._source_wav is not None:
            return self._source_wav
        return VOICES_DIR / self.id

    @property
    def json_path(self) -> Path:
        # 必须保留子目录：voices/男-中年/车夫.wav -> voices/男-中年/车夫.json
        return self.wav_path.with_suffix(".json")

    @property
    def txt_path(self) -> Path:
        return self.wav_path.with_suffix(".txt")

    @property
    def avatar_path(self) -> Path | None:
        stem = self.wav_path.stem
        for ext in (".avatar.webp", ".avatar.png", ".avatar.jpg", ".avatar.jpeg"):
            cand = self.wav_path.with_name(f"{stem}{ext}")
            if cand.is_file():
                return cand
        return None

    @property
    def has_avatar(self) -> bool:
        return self.avatar_path is not None

    @property
    def ready(self) -> bool:
        return bool(self.ref_text.strip())


MAX_AVATAR_BYTES = 5 * 1024 * 1024


def _avatar_ext_for(filename: str = "", content_type: str = "") -> str:
    ct = (content_type or "").lower()
    fn = (filename or "").lower()
    if "png" in ct or fn.endswith(".png"):
        return ".avatar.png"
    if "jpeg" in ct or "jpg" in ct or fn.endswith((".jpg", ".jpeg")):
        return ".avatar.jpg"
    return ".avatar.webp"


def _remove_voice_avatars(wav_path: Path) -> None:
    stem = wav_path.stem
    for ext in (".avatar.webp", ".avatar.png", ".avatar.jpg", ".avatar.jpeg"):
        wav_path.with_name(f"{stem}{ext}").unlink(missing_ok=True)


def _save_voice_avatar(wav_path: Path, data: bytes, filename: str = "", content_type: str = "") -> Path:
    if not data:
        raise HTTPException(status_code=400, detail="头像文件为空")
    if len(data) > MAX_AVATAR_BYTES:
        raise HTTPException(status_code=400, detail="头像文件过大（上限 5 MB）")
    _remove_voice_avatars(wav_path)
    out = wav_path.with_name(f"{wav_path.stem}{_avatar_ext_for(filename, content_type)}")
    out.write_bytes(data)
    return out


def ensure_tag_folders() -> None:
    """建好 11 个标签文件夹，方便用户直接往里丢音频。"""
    VOICES_DIR.mkdir(parents=True, exist_ok=True)
    for tag in VOICE_TAGS:
        (VOICES_DIR / tag).mkdir(exist_ok=True)


def _rel_id(wav: Path) -> str:
    return wav.relative_to(VOICES_DIR).as_posix()


def _load_meta(wav: Path, base_dir: Path | None = None, pack_id: str = "") -> Voice:
    root = base_dir or VOICES_DIR
    rel = wav.relative_to(root).as_posix()
    vid = f"pack:{pack_id}/{rel}" if pack_id else rel
    meta = Voice(id=vid, name=wav.stem, pack_id=pack_id, _source_wav=wav)
    side = wav.with_suffix(".json")
    data: dict = {}
    if side.is_file():
        try:
            data = json.loads(side.read_text(encoding="utf-8"))
            for key, value in data.items():
                if hasattr(meta, key) and key not in ("id", "tag", "pack_id", "_source_wav"):
                    setattr(meta, key, value)
        except Exception:
            pass

    # 逐字稿：同名 .txt 优先于 JSON（方便批量放文件时直接写 txt）
    txt = wav.with_suffix(".txt")
    if txt.is_file():
        try:
            text = txt.read_text(encoding="utf-8").lstrip("\ufeff").strip()
            if text:
                meta.ref_text = text
        except Exception:
            pass

    # 标签：文件夹名优先，其次 JSON 里的 tag 字段
    folder = wav.parent.name
    if wav.parent != root and folder in VOICE_TAGS:
        meta.tag = folder
    else:
        raw_tag = str(data.get("tag", "") or "").strip()
        meta.tag = raw_tag if raw_tag in VOICE_TAGS else ""

    meta.id = vid
    return meta


def _save_meta(voice: Voice) -> None:
    payload = asdict(voice)
    payload.pop("id", None)
    payload.pop("pack_id", None)
    payload.pop("_source_wav", None)
    voice.json_path.parent.mkdir(parents=True, exist_ok=True)
    voice.json_path.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8"
    )


def _sync_transcript(voice: Voice) -> None:
    """让 .txt 与 JSON 里的 ref_text 保持一致。

    读取时 .txt **优先于** JSON（见 _load_meta），所以只写 JSON 是不够的：库里若留着
    一个旧的 .txt，用户改的逐字稿会被它盖回去，界面上看就是「改了没生效」「清空无效」。
    文本为空时删掉 .txt，否则「清空逐字稿」同样无效。

    这个 .txt 是给批量放文件用的另一种写法（放进同名 txt 即可，不必手写 JSON），
    所以只有**真的动了 ref_text** 的路径才调用它 —— 别的路径调用会凭空生成一堆 txt。
    """
    text = (voice.ref_text or "").strip()
    if text:
        voice.txt_path.write_text(text, encoding="utf-8", newline="")
    else:
        voice.txt_path.unlink(missing_ok=True)


def _load_packs_state() -> tuple[dict[str, bool], list[str]]:
    if not PACKS_STATE_FILE.is_file():
        return {}, []
    try:
        raw = json.loads(PACKS_STATE_FILE.read_text(encoding="utf-8"))
        enabled = raw.get("enabled") if isinstance(raw.get("enabled"), dict) else {}
        order = raw.get("order") if isinstance(raw.get("order"), list) else []
        return {str(k): bool(v) for k, v in enabled.items()}, [str(x) for x in order]
    except Exception:
        return {}, []


def _iter_enabled_packs() -> list[tuple[str, str, Path, str]]:
    """按优先级返回所有已启用资源包: [(pack_id, pack_name, path, storage_mode)]."""
    if not PACKS_DIR.is_dir():
        return []
    enabled_map, order_list = _load_packs_state()
    order_idx = {pid: i for i, pid in enumerate(order_list)}
    found: list[tuple[int, str, str, Path, str]] = []

    for entry in PACKS_DIR.iterdir():
        name = entry.name
        if name.startswith("."):
            continue
        if entry.is_dir():
            pid = name
            if not enabled_map.get(pid, True):
                continue
            pname = pid
            mf = entry / "manifest.json"
            if mf.is_file():
                try:
                    m = json.loads(mf.read_text(encoding="utf-8"))
                    if isinstance(m.get("name"), str) and m["name"].strip():
                        pname = m["name"].strip()
                except Exception:
                    pass
            found.append((order_idx.get(pid, 10**9), pid, pname, entry, "folder"))
        elif entry.is_file() and name.lower().endswith(".mvpack"):
            pid = entry.stem
            if not enabled_map.get(pid, False):
                continue
            found.append((order_idx.get(pid, 10**9), pid, pid, entry, "archive"))

    found.sort(key=lambda t: (t[0], t[1]))
    return [(pid, pname, path, mode) for _, pid, pname, path, mode in found]


def _get_archive_pjy_index(archive_path: Path) -> dict[str, str]:
    """返回单文件 .mvpack 内 pjy 相对路径 -> zip 内部成员名的内存索引（不解包落地）。"""
    key = str(archive_path.resolve())
    try:
        mtime = archive_path.stat().st_mtime
    except OSError:
        return {}
    with _PACK_ARCHIVE_LOCK:
        cached = _PACK_ARCHIVE_INDEX.get(key)
        if cached is not None and cached[0] == mtime:
            return cached[1]
    index: dict[str, str] = {}
    audio_exts = (".wav", ".mp3", ".flac", ".m4a", ".ogg", ".aac")
    try:
        with zipfile.ZipFile(archive_path, "r") as zf:
            for info in zf.infolist():
                if info.is_dir():
                    continue
                norm = info.filename.replace("\\", "/").lstrip("/")
                if not norm.lower().endswith(audio_exts):
                    continue
                lower = norm.lower()
                rel: str | None = None
                for prefix in ("assets/pjy/", "pjy/", "assets/ambient/", "ambient/"):
                    if lower.startswith(prefix):
                        rel = norm[len(prefix):]
                        break
                if rel:
                    index[rel] = info.filename
    except Exception:
        index = {}
    with _PACK_ARCHIVE_LOCK:
        _PACK_ARCHIVE_INDEX[key] = (mtime, index)
    return index


def list_voices() -> list[Voice]:
    """基础 voices/ 目录 + 所有已启用资源包里的 wav（支持热插拔停用隐藏与重名消歧）。"""
    voices: list[Voice] = []
    seen_base_rel: set[str] = set()
    seen_names: set[str] = set()
    disabled_voices, _, _ = _collect_disabled_pack_assets()

    if VOICES_DIR.is_dir():
        found: list[Path] = list(VOICES_DIR.glob("*.wav"))
        for sub in sorted(x for x in VOICES_DIR.iterdir() if x.is_dir()):
            found.extend(sub.glob("*.wav"))
        for w in sorted(found, key=_rel_id):
            rel = _rel_id(w)
            if rel in disabled_voices:
                continue
            v = _load_meta(w)
            voices.append(v)
            seen_base_rel.add(v.id)
            seen_names.add(v.name or Path(v.id).stem)

    for pid, pname, pack_path, mode in _iter_enabled_packs():
        if mode != "folder":
            continue
        for sub_name in ("assets/voices", "voices"):
            vdir = pack_path / sub_name
            if not vdir.is_dir():
                continue
            p_found: list[Path] = list(vdir.glob("*.wav"))
            for sub in sorted(x for x in vdir.iterdir() if x.is_dir()):
                p_found.extend(sub.glob("*.wav"))
            for w in sorted(p_found, key=lambda p: p.relative_to(vdir).as_posix()):
                rel = w.relative_to(vdir).as_posix()
                if rel in seen_base_rel:
                    continue
                v = _load_meta(w, base_dir=vdir, pack_id=pid)
                display = v.name or w.stem
                if display in seen_names:
                    v.name = f"{display} ({pname})"
                seen_names.add(v.name)
                voices.append(v)
    return voices


def find_voice(voice_id: str) -> Voice:
    """接受 'xingmi02'、'男-中年/车夫.wav' 或 'pack:<pack_id>/男-儿童/小黑.wav'。"""
    raw = str(voice_id).strip().replace("\\", "/").lstrip("/")
    if not raw:
        raise HTTPException(status_code=400, detail="音色名为空")
    if raw.startswith("pack:"):
        rest = raw[len("pack:"):]
        if "/" in rest:
            pid, rel = rest.split("/", 1)
            stem_rel = rel[:-4] if rel.lower().endswith(".wav") else rel
            for sub_name in ("assets/voices", "voices"):
                vdir = (PACKS_DIR / pid / sub_name).resolve()
                if not vdir.is_dir():
                    continue
                cand = (vdir / f"{stem_rel}.wav").resolve()
                try:
                    cand.relative_to(vdir)
                except ValueError:
                    continue
                if cand.is_file():
                    return _load_meta(cand, base_dir=vdir, pack_id=pid)
        raise HTTPException(status_code=404, detail=f"未知资源包音色: {voice_id}")

    stem = raw[:-4] if raw.lower().endswith(".wav") else raw
    path = (VOICES_DIR / f"{stem}.wav").resolve()
    try:
        path.relative_to(VOICES_DIR.resolve())     # 防目录穿越
    except ValueError:
        path = None
    if path is not None and path.is_file():
        return _load_meta(path)
    base = Path(raw).name
    for w in list_voices():
        if Path(w.id).name == base or Path(w.id).stem == base:
            return w
    raise HTTPException(status_code=404, detail=f"未知音色: {voice_id}")


# --------------------------------------------------------------------------- helpers

def probe_audio(path: Path) -> tuple[float, float, int]:
    """Return (rms_dbfs, duration_s, sample_rate)."""
    audio, rate = sf.read(path, always_2d=True, dtype="float32")
    mono = audio.mean(axis=1)
    rms = float(np.sqrt(np.mean(mono**2))) if mono.size else 0.0
    dbfs = 20.0 * float(np.log10(rms)) if rms > 1e-9 else -120.0
    return round(dbfs, 2), round(len(mono) / rate, 3), int(rate)


def normalize_reference(payload: bytes, filename: str) -> bytes:
    """把上传的参考音频统一转成 16bit PCM WAV 字节。

    为什么非转不可：音色库与后端之间只传**文件路径**，后端按路径自己解码。
    旧行为是把上传内容原样写进 `<名字>.wav` —— 传 mp3 时会得到一个名字像 WAV、
    内容却是 mp3 的文件，克隆当场失败，而报错完全看不出原因。这里用 libsndfile
    现场解码再写成真正的 WAV，顺带把位深统一成 16bit。

    参考音频都很短，不存在大文件下 soundfile 栈溢出那个已知问题。
    """
    ext = Path(filename or "").suffix.lower()
    if ext and ext not in REF_EXTS:
        raise HTTPException(
            status_code=400,
            detail=f"不支持的音频格式 {ext}（支持：{'、'.join(sorted(REF_EXTS))}）",
        )
    try:
        audio, rate = sf.read(io.BytesIO(payload), dtype="int16", always_2d=True)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail=f"无法解析音频: {exc}") from exc
    if not audio.size:
        raise HTTPException(status_code=400, detail="音频内容为空")
    buf = io.BytesIO()
    sf.write(buf, audio, int(rate), format="WAV", subtype="PCM_16")
    return buf.getvalue()


def loudness_warning(dbfs: float) -> str | None:
    if dbfs > LOUD_RMS_DBFS:
        return (
            f"参考音频偏响（{dbfs} dBFS > {LOUD_RMS_DBFS}）：输出会继承这种能量，"
            "可能显得像在喊。建议换一段平静的参考。"
        )
    if dbfs < QUIET_RMS_DBFS:
        return f"参考音频偏轻（{dbfs} dBFS）：克隆效果可能不稳定。"
    return None


def backend_health() -> dict:
    try:
        with urllib.request.urlopen(_BACKEND + "/health", timeout=0.6) as response:
            return json.loads(response.read().decode("utf-8"))
    except Exception as exc:  # noqa: BLE001
        return {"status": "unreachable", "error": f"{type(exc).__name__}: {exc}"}


_ASCII_REF_DIR = Path(tempfile.gettempdir()) / "breeze_refs"


def ascii_safe_path(src: Path) -> Path:
    """Return a path the Breeze runtime can actually open.

    audio.cpp 是 C++ 实现，在 Windows 上按 ANSI 代码页打开文件，路径里含中文等
    非 ASCII 字符时会失败，报 “could not open WAV input”（注意是 open 不是 parse，
    音频本身完全合法——实测同一文件改成 ASCII 名就能正常合成）。
    这里对这类文件准备一份 ASCII 路径的副本，用户仍可用中文音色名。

    音色库里的音色与工作台临时拖进来的参考音频都走这里 —— 两者都可能是
    「中文标签文件夹 + 中文文件名」，也都可能整个数据目录就在中文路径下。
    """
    # 必须检查**整个路径**：标签文件夹名（男-中年）本身就是中文，
    # 只看 src.name 会漏掉这一层，导致所有文件夹音色都打不开。
    try:
        str(src).encode("ascii")
        return src
    except UnicodeEncodeError:
        pass

    _ASCII_REF_DIR.mkdir(parents=True, exist_ok=True)
    key = hashlib.sha1(str(src).encode("utf-8")).hexdigest()[:12]
    dst = _ASCII_REF_DIR / f"{key}{src.suffix.lower() or '.wav'}"
    # 源文件更新（重新上传同一音色）后需要重新拷贝
    if not dst.exists() or dst.stat().st_mtime < src.stat().st_mtime:
        shutil.copy2(src, dst)
    return dst


def resolve_ref_path(voice: Voice) -> Path:
    """音色库里某个音色的参考音频路径（必要时转成 ASCII 安全的副本）。"""
    return ascii_safe_path(voice.wav_path)


def synth_wav(voice: Voice | None, text: str, instruction: str, guidance_scale: float,
              seed: int, model: str | None = None) -> bytes:
    """voice=None 时走「声音设计」：只给描述，不给参考音频。"""
    if voice is None:
        return synth_wav_ref(None, "", text, instruction, guidance_scale, seed, model)
    return synth_wav_ref(voice.wav_path, voice.ref_text, text, instruction,
                         guidance_scale, seed, model)


def synth_wav_ref(ref_path: Path | None, ref_text: str, text: str, instruction: str,
                  guidance_scale: float, seed: int, model: str | None = None) -> bytes:
    """用一段参考音频克隆。ref_path=None 则退化成纯「声音设计」。"""
    payload = {
        "model": (model or _MODEL),
        "input": text,
        "options": {"guidance_scale": guidance_scale, "seed": seed},
    }
    if ref_path is not None:
        payload["voice_ref"] = str(ascii_safe_path(ref_path))
        payload["reference_text"] = ref_text
    if instruction.strip():
        payload["options"]["instruction"] = instruction.strip()

    request = urllib.request.Request(
        _BACKEND + "/v1/audio/speech",
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=3600) as response:
        return response.read()


# --------------------------------------------------------------------------- app

app = FastAPI(title=f"{SOFTWARE_NAME} sidecar", version=SOFTWARE_VERSION)

# SillyTavern 与 sidecar 不同源，插件的 /tts 请求带 Content-Type: application/json，
# 属于非简单请求 -> 浏览器必发预检 OPTIONS。没有这个中间件时预检返回 405，
# 合成请求会在浏览器层直接失败（curl 不校验 CORS，所以本地测试发现不了）。
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-Breeze-Voice", "X-Breeze-Guidance", "X-Breeze-Seed",
                    "X-Breeze-Wall-Ms", "X-Breeze-Ref-Warning"],
)


# --------------------------------------------------------------------------- 来源校验
# 侧车**没有任何鉴权**（本机工具，刻意如此）。但"无鉴权 + allow_origins=*"叠在一起，
# 意味着用户浏览器里访问的**任意网页**都能跨站调用改写类接口：实测带
# `Origin: https://evil.example` 发 DELETE /voices/{id} 能真的删掉音色库里的文件，
# POST /api/v1/upload 的预检也放行。所以这里给浏览器发起的改写请求加一道闸：
#
#   · 没有 Origin 头的请求一律放行 —— curl、脚本、服务端调用，以及 <audio src> 这类
#     非 CORS 请求都不带 Origin，挡了会把正常用法一起挡掉
#   · Origin 是本机（localhost / 127.0.0.1 / ::1）或私有网段（10./172.16-31./192.168./
#     169.254./100.64-127. 等，含 Tailscale）放行 —— 插件跑在酒馆页面上，来源就是这些
#   · 其余一律 403（含 `Origin: null`，即 file:// 页面与沙箱 iframe）
#
# 它**不改变**"服务本身没有鉴权"这件事：同网段的人直接用 curl 依然能调（他们本来就能，
# 因为你把服务开给了整个网段）；这道闸专门针对"浏览器里的第三方页面"。
# 默认只挡改写类（mutating）；`--origin-guard all` 连读取也挡，`off` 关闭本机制。
ORIGIN_GUARD_CHOICES = ("off", "mutating", "all")
_MUTATING_METHODS = {"POST", "PUT", "PATCH", "DELETE"}
_origin_guard = "mutating"
_extra_origins: set[str] = set()

# 100.64.0.0/10 是运营商级 NAT 的保留网段，Tailscale 等组网工具用的就是它。
# 注意 ipaddress 的 is_private 并**不**包含它（实测 py3.12 返回 False），所以必须自己列，
# 否则走 Tailscale 地址打开酒馆的用户会被自己的防护挡住上传。
_SHARED_ADDRESS_SPACE = ipaddress.ip_network("100.64.0.0/10")


def _origin_allowed(origin: str) -> bool:
    if not origin:
        return True                     # 没有 Origin 头 = 非浏览器 / 非 CORS 请求
    if origin in _extra_origins:
        return True
    try:
        parts = urlsplit(origin)
    except ValueError:
        return False
    if parts.scheme not in ("http", "https"):
        return False                    # 挡掉 "null" 与各种自定义 scheme
    host = (parts.hostname or "").lower()
    if host in ("localhost", "127.0.0.1", "::1"):
        return True
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        return False                    # 域名默认不放行；确实需要时用 --allow-origin 显式加
    if ip.version == 4 and ip in _SHARED_ADDRESS_SPACE:
        return True                     # Tailscale / CGNAT
    return ip.is_private or ip.is_loopback or ip.is_link_local


@app.middleware("http")
async def _origin_guard_middleware(request: Request, call_next):
    if _origin_guard != "off":
        guarded = request.method in _MUTATING_METHODS or _origin_guard == "all"
        if guarded:
            origin = request.headers.get("origin", "")
            if not _origin_allowed(origin):
                # 先把请求体读掉再拒绝。直接在客户端还在发 body 时关连接，Windows 会回
                # RST，客户端拿到的是 ConnectionAborted（WinError 10053）而不是 403 ——
                # 时好时坏，取决于响应和剩余 body 谁先到。体积过大的不读：拒绝一次
                # 跨站上传没必要把几十 MB 收进内存。
                try:
                    if int(request.headers.get("content-length") or 0) <= 1_048_576:
                        await request.body()
                except (ValueError, RuntimeError):
                    pass
                print(f"[origin] 已拒绝 {request.method} {request.url.path} —— "
                      f"Origin={origin!r} 不是本机或局域网地址", flush=True)
                return JSONResponse(
                    status_code=403,
                    content={"detail":
                             "跨站改写请求已被拒绝：本服务只接受来自本机或局域网地址的 "
                             "POST/PUT/DELETE。用脚本调用请不带 Origin 头；"
                             "若你确实是从别的地址打开酒馆（例如域名），"
                             "用 --allow-origin 显式放行该来源。"},
                )
    return await call_next(request)

# 场景音效的静态托管。插件会用 <baseUrl>/pjy/<文件名> 直接作为 <audio> 的 src，
# 所以这里必须挂载成静态目录，不能只在 /api/v1/scene_audios 里列名字。
SCENE_AUDIO_DIR.mkdir(parents=True, exist_ok=True)
# 四个子目录都建出来。README 一直写着"侧车会自动创建"，但代码里从来没做过 ——
# 用户拿到手只看到一个空的 pjy/，不知道该往哪放、也不知道有几种播放方式。
for _sub in SCENE_TRACKS.values():
    (SCENE_AUDIO_DIR / _sub).mkdir(exist_ok=True)


@app.get("/pjy/{rel_path:path}")
def serve_scene_audio(rel_path: str):
    """统一提供基础 pjy/ 目录、已启用文件夹资源包与单文件 .mvpack 内存直读音频。"""
    clean = str(rel_path or "").replace("\\", "/").lstrip("/")
    if not clean or ".." in clean.split("/"):
        raise HTTPException(status_code=400, detail="非法音效路径")

    if clean.startswith("_pack/"):
        rest = clean[len("_pack/"):]
        if "/" not in rest:
            raise HTTPException(status_code=404, detail="音效不存在")
        pid, inner_rel = rest.split("/", 1)
        if not pid or "/" in pid or ".." in inner_rel.split("/"):
            raise HTTPException(status_code=400, detail="非法资源包路径")

        pack_folder = (PACKS_DIR / pid).resolve()
        if pack_folder.is_dir():
            for prefix in ("assets/pjy", "pjy", "assets/ambient", "ambient"):
                base = (pack_folder / prefix).resolve()
                if not base.is_dir():
                    continue
                target = (base / inner_rel).resolve()
                try:
                    target.relative_to(base)
                except ValueError:
                    continue
                if target.is_file():
                    mt = mimetypes.guess_type(str(target))[0] or "application/octet-stream"
                    return FileResponse(target, media_type=mt)

        archive_path = (PACKS_DIR / f"{pid}.mvpack").resolve()
        if archive_path.is_file():
            idx = _get_archive_pjy_index(archive_path)
            member = idx.get(inner_rel)
            if member:
                try:
                    with zipfile.ZipFile(archive_path, "r") as zf:
                        data = zf.read(member)
                    mt = mimetypes.guess_type(inner_rel)[0] or "application/octet-stream"
                    return Response(content=data, media_type=mt)
                except Exception as exc:
                    raise HTTPException(status_code=500, detail=f"读取容器音效失败: {exc}") from exc

        raise HTTPException(status_code=404, detail="资源包音效不存在")

    base = SCENE_AUDIO_DIR.resolve()
    target = (base / clean).resolve()
    try:
        target.relative_to(base)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="非法音效路径") from exc
    if not target.is_file():
        raise HTTPException(status_code=404, detail="音效不存在")
    mt = mimetypes.guess_type(str(target))[0] or "application/octet-stream"
    return FileResponse(target, media_type=mt)


@app.post("/api/v1/packs/reload")
def reload_resource_packs() -> dict:
    """MoonDock 开关/导入/移除资源包后调用，清理单文件容器缓存并热刷新。"""
    with _PACK_ARCHIVE_LOCK:
        _PACK_ARCHIVE_INDEX.clear()
    v_count = len(list_voices())
    s_info = get_scene_audios()
    return {
        "ok": True,
        "voices_count": v_count,
        "scene_audios_count": s_info.get("count", 0),
    }


@app.get("/api/v1/scene_audios")
def get_scene_audios() -> dict:
    """场景音效清单。插件靠它判断某个场景标签有没有文件、以及该按哪种方式播放。"""
    audio_extensions = (".wav", ".mp3", ".flac", ".m4a", ".ogg", ".aac")

    def scan_dir(base_dir: Path, subdir: str, rel_prefix: str = "") -> list[tuple[str, str]]:
        d = base_dir / subdir if subdir else base_dir
        if not d.is_dir():
            return []
        out = []
        iterator = d.rglob("*") if subdir else d.iterdir()
        for f in sorted(iterator, key=lambda p: p.name):
            if f.is_file() and f.suffix.lower() in audio_extensions:
                rel_sub = f.relative_to(d).as_posix()
                rel = f"{subdir}/{rel_sub}" if subdir else rel_sub
                out.append((f.name, f"{rel_prefix}{rel}"))
        return out

    ext_enabled = _is_ext_audio_enabled()
    _, _, disabled_audio_stems = _collect_disabled_pack_assets()
    disabled_names: set[str] = set(disabled_audio_stems)

    root = scan_dir(SCENE_AUDIO_DIR, "")
    tracks: dict[str, dict[str, str]] = {}
    for track_id, subdir in SCENE_TRACKS.items():
        found = scan_dir(SCENE_AUDIO_DIR, subdir) + list(root) if track_id == "ambient" else scan_dir(SCENE_AUDIO_DIR, subdir)
        per_track: dict[str, str] = {}
        for name, rel in found:
            if not ext_enabled and _is_r_level_scene_audio(name, rel):
                disabled_names.add(Path(name).stem)
                continue
            per_track.setdefault(name, rel)
        tracks[track_id] = per_track

    for pid, _pname, pack_path, mode in _iter_enabled_packs():
        prefix = f"_pack/{pid}/"
        if mode == "folder":
            for sub_root_name in ("assets/pjy", "pjy", "assets/ambient", "ambient"):
                pjy_root = pack_path / sub_root_name
                if not pjy_root.is_dir():
                    continue
                pack_root_files = scan_dir(pjy_root, "", prefix)
                for track_id, subdir in SCENE_TRACKS.items():
                    p_found = (
                        scan_dir(pjy_root, subdir, prefix) + list(pack_root_files)
                        if track_id == "ambient"
                        else scan_dir(pjy_root, subdir, prefix)
                    )
                    for name, rel in p_found:
                        tracks[track_id].setdefault(name, rel)
        elif mode == "archive":
            idx = _get_archive_pjy_index(pack_path)
            for inner_rel in sorted(idx.keys()):
                fname = Path(inner_rel).name
                matched_track: str | None = None
                for track_id, subdir in SCENE_TRACKS.items():
                    if inner_rel.startswith(f"{subdir}/"):
                        matched_track = track_id
                        break
                if matched_track is None and "/" not in inner_rel:
                    matched_track = "ambient"
                if matched_track is not None:
                    tracks[matched_track].setdefault(fname, f"{prefix}{inner_rel}")

    priority = ["event1", "event", "ambient1", "ambient"]
    paths: dict[str, str] = {}
    for track_id in priority:
        for name, rel in tracks[track_id].items():
            paths[name] = rel

    active_stems = {Path(n).stem for tid in tracks for n in tracks[tid]}
    disabled_names = {s for s in disabled_names if s and s not in active_stems}

    return {
        "tracks": tracks,
        "track_counts": {k: len(v) for k, v in tracks.items()},
        "defaults": sorted(DEFAULT_SCENE_AUDIO_FILES),
        "disabled_names": sorted(disabled_names),
        "ext_audio_enabled": ext_enabled,
        "scenes": sorted({n for tid in ("ambient", "ambient1") for n in tracks[tid]}),
        "events": sorted({n for tid in ("event", "event1") for n in tracks[tid]}),
        "paths": paths,
        "ambient_dir": AMBIENT_SUBDIR,
        "event_dir": EVENT_SUBDIR,
        "count": len(paths),
    }


DEFAULT_SCENE_AUDIO_FILES = frozenset({
    # 默认环境音效
    "乡村_傍晚.ogg", "人群.mp3", "公园.mp3", "办公室.mp3", "医院.mp3",
    "咖啡厅.mp3", "商场.mp3", "图书馆.mp3", "夜晚.mp3", "小雨.mp3",
    "市场.mp3", "微风.mp3", "房间.mp3", "暴雪.mp3", "校园.mp3",
    "森林.ogg", "森林_清晨.ogg", "森林_起风.ogg", "沙滩_海浪.ogg",
    "海浪.mp3", "溪流.mp3", "瀑布.ogg", "狂风.mp3", "篝火.mp3",
    "虫鸣.mp3", "蛙鸣.mp3", "街道.mp3", "酒吧.mp3", "雨声.ogg",
    "雨声_室内.ogg", "雷雨.mp3", "餐厅.mp3", "鸟鸣.mp3",
    # 默认常规事件音效
    "倒水.mp3", "刀剑.mp3", "喝水.mp3", "喝水日常.ogg", "开瓶.mp3",
    "微信.mp3", "房间_开门.ogg", "打火机.mp3", "拍照.mp3", "敲门.mp3",
    "枪声.mp3", "爆炸.mp3", "短信.mp3", "碎裂.mp3", "碰杯.mp3",
    "笑声.mp3", "翻书.mp3", "脚步.mp3", "门铃.mp3", "雷声.mp3",
})


@app.delete("/api/v1/scene_audios")
def delete_scene_audio(rel: str = "") -> JSONResponse:
    """删除用户自行添加的非默认音效文件（默认内置音效禁止删除）。"""
    clean_rel = str(rel or "").strip().lstrip("/\\")
    if not clean_rel:
        raise HTTPException(status_code=400, detail="缺少 rel 相对路径")
    base = SCENE_AUDIO_DIR.resolve()
    target = (SCENE_AUDIO_DIR / clean_rel).resolve()
    try:
        target.relative_to(base)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="非法音效路径") from exc
    if target.name in DEFAULT_SCENE_AUDIO_FILES:
        raise HTTPException(status_code=403, detail=f"默认音效「{target.name}」不允许删除")
    if not target.is_file():
        raise HTTPException(status_code=404, detail="未找到该音效文件")
    target.unlink()
    return JSONResponse({"ok": True, "deleted": clean_rel})


@app.get("/health")
def health() -> JSONResponse:
    b = backend_health()
    return JSONResponse({
        "status": "ok",
        "backend": _BACKEND,
        "backend_ok": b.get("status") == "ok",
        "backend_detail": b,
        "voices": len(list_voices()),
        "loud_rms_dbfs": LOUD_RMS_DBFS,
        "api_level": SIDECAR_API_LEVEL,
        "external_script": bool(_is_frozen() and (_exe_dir() / "breeze_api.py").is_file()),
        "isnetis_ready": _find_isnetis_onnx() is not None,
        "data_dir": str(DATA_DIR),
        # 署名：谁做的、基于什么、源码在哪。给人和别的程序一个「这包从哪来」的答案。
        "about": {
            "name": SOFTWARE_NAME,
            "version": SOFTWARE_VERSION,
            "author": SOFTWARE_AUTHOR,
            "repo": SOFTWARE_REPO,
            "upstream": SOFTWARE_UPSTREAM,
            "license": SOFTWARE_LICENSE,
        },
    })


DEFAULT_SCRIPT_UPDATE_URL = "https://raw.githubusercontent.com/shuoshuo1234/st-moonvoice-tts/main/server/breeze_api.py"


def _fetch_remote_script_text(url: str) -> str:
    target = (url or "").strip() or DEFAULT_SCRIPT_UPDATE_URL
    parsed = urlsplit(target)
    if parsed.scheme not in ("http", "https"):
        raise ValueError("仅支持 http/https 更新地址")
    req = urllib.request.Request(target, headers={"User-Agent": f"MoonVoice/{SOFTWARE_VERSION}"})
    with urllib.request.urlopen(req, timeout=15) as resp:
        raw = resp.read(2 * 1024 * 1024 + 1)
    if len(raw) > 2 * 1024 * 1024:
        raise ValueError("脚本体积异常（超过 2 MB）")
    return raw.decode("utf-8")


@app.get("/sidecar/check_update")
def sidecar_check_update(url: str = "") -> JSONResponse:
    """检查远程 breeze_api.py 是否有新版本，只读比对不落盘。"""
    target = (url or "").strip() or DEFAULT_SCRIPT_UPDATE_URL
    try:
        text = _fetch_remote_script_text(target)
        m_ver = re.search(r'^\s*SOFTWARE_VERSION\s*=\s*["\']([^"\']+)["\']', text, re.MULTILINE)
        m_lvl = re.search(r'^\s*SIDECAR_API_LEVEL\s*=\s*(\d+)', text, re.MULTILINE)
        remote_ver = m_ver.group(1) if m_ver else ""
        remote_lvl = int(m_lvl.group(1)) if m_lvl else 0
        has_update = bool(
            (remote_ver and remote_ver != SOFTWARE_VERSION)
            or (remote_lvl > SIDECAR_API_LEVEL)
        )
        return JSONResponse({
            "ok": True,
            "local_version": SOFTWARE_VERSION,
            "local_api_level": SIDECAR_API_LEVEL,
            "remote_version": remote_ver or "unknown",
            "remote_api_level": remote_lvl,
            "has_update": has_update,
            "url": target,
        })
    except Exception as exc:
        return JSONResponse({
            "ok": False,
            "local_version": SOFTWARE_VERSION,
            "local_api_level": SIDECAR_API_LEVEL,
            "has_update": False,
            "error": str(exc),
        })


@app.post("/sidecar/update_script")
async def sidecar_update_script(req: Request) -> JSONResponse:
    """下载并校验远程 breeze_api.py，写入 exe 同级目录实现热更新（需重启侧车生效）。"""
    try:
        body = await req.json()
    except Exception:
        body = {}
    target = str((body or {}).get("url") or "").strip() or DEFAULT_SCRIPT_UPDATE_URL
    try:
        text = _fetch_remote_script_text(target)
        if "FastAPI(" not in text or "def main(" not in text:
            raise HTTPException(status_code=400, detail="下载内容不是有效的 breeze_api.py 脚本")
        compile(text, "breeze_api.py", "exec")
        dest = _exe_dir() / "breeze_api.py"
        tmp = dest.with_suffix(".py.tmp")
        tmp.write_text(text, encoding="utf-8")
        tmp.replace(dest)
        m_ver = re.search(r'^\s*SOFTWARE_VERSION\s*=\s*["\']([^"\']+)["\']', text, re.MULTILINE)
        return JSONResponse({
            "ok": True,
            "version": m_ver.group(1) if m_ver else "updated",
            "path": str(dest),
            "needs_restart": True,
        })
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"脚本更新失败: {exc}") from exc


@app.post("/sidecar/open_dir")
async def sidecar_open_dir(req: Request) -> JSONResponse:
    """在系统文件管理器中打开数据目录或侧车目录，方便放置模型文件。"""
    try:
        body = await req.json()
    except Exception:
        body = {}
    target = str((body or {}).get("target") or "data").strip().lower()
    folder = _exe_dir() if target == "sidecar" else DATA_DIR
    folder.mkdir(parents=True, exist_ok=True)
    try:
        if os.name == "nt":
            os.startfile(str(folder))  # type: ignore[attr-defined]
        elif sys.platform == "darwin":
            subprocess.Popen(["open", str(folder)])
        else:
            subprocess.Popen(["xdg-open", str(folder)])
        return JSONResponse({"ok": True, "path": str(folder)})
    except Exception as exc:
        return JSONResponse({"ok": False, "path": str(folder), "error": str(exc)})


@app.get("/voices")
def get_voices() -> dict:
    """Shape matches what the plugin parses: {voices:[{filename,name,...}]}."""
    out = []
    for v in list_voices():
        out.append({
            "filename": v.id,
            "name": v.name or Path(v.id).stem,
            "ref_text": v.ref_text,
            "default_instruction": v.default_instruction,
            "guidance_scale": v.guidance_scale,
            "rms_dbfs": v.rms_dbfs,
            "duration_s": v.duration_s,
            "tag": v.tag,                     # NPC 标签（来自文件夹名）
            "folder": str(Path(v.id).parent) if "/" in v.id else "",
            "ready": v.ready,
            "has_avatar": v.has_avatar,
            "avatar_url": f"/voices/{quote(v.id, safe='/')}/avatar" if v.has_avatar else "",
        })
    return {"voices": out, "count": len(out), "directory": str(VOICES_DIR)}


@app.post("/api/v1/upload")
async def upload(file: UploadFile = File(...),
                 tag: str = Form(""),
                 name: str = Form(""),
                 ref_text: str = Form(""),
                 avatar: UploadFile | None = File(None)) -> dict:
    """上传参考音频。可选：归入某个标签文件夹、重命名、同时写入逐字稿。"""
    tag = (tag or "").strip()
    if tag and tag not in VOICE_TAGS:
        raise HTTPException(status_code=400, detail=f"非法标签: {tag}")

    raw_name = (name or "").strip() or Path(file.filename or "voice.wav").name
    stem = Path(raw_name).stem
    stem = "".join(ch for ch in stem if ch not in '\\/:*?"<>|').strip() or "voice"
    filename = stem + ".wav"

    dst_dir = (VOICES_DIR / tag) if tag else VOICES_DIR
    dst_dir.mkdir(parents=True, exist_ok=True)
    target = dst_dir / filename
    if target.exists():
        target = dst_dir / f"{stem}_{uuid.uuid4().hex[:6]}.wav"

    payload = await file.read()
    if not payload:
        raise HTTPException(status_code=400, detail="上传内容为空")
    if len(payload) > MAX_REF_BYTES:
        raise HTTPException(status_code=400,
                            detail=f"音频过大（{len(payload) / 1048576:.1f} MB，"
                                   f"上限 {MAX_REF_BYTES // 1048576} MB）")
    # 统一转成真 WAV：见 normalize_reference 的说明（旧行为会把 mp3 原样存成 .wav）
    target.write_bytes(normalize_reference(payload, file.filename or ""))

    try:
        dbfs, duration, rate = probe_audio(target)
    except Exception as exc:  # noqa: BLE001
        target.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail=f"无法解析音频: {exc}") from exc

    voice = Voice(
        id=(f"{tag}/" if tag else "") + target.name,
        name=target.stem, tag=tag,
        rms_dbfs=dbfs, duration_s=duration, sample_rate=rate,
        ref_text=(ref_text or "").strip(),
    )
    _save_meta(voice)
    # 同步而不是直接写 .txt：同名重新上传且**不填**逐字稿时，这一步会清掉可能残留的
    # 旧 .txt。否则 delete 遗留的孤儿 txt 会被新音色静默继承，克隆时用错逐字稿。
    _sync_transcript(voice)
    if avatar is not None:
        av_bytes = await avatar.read()
        if av_bytes:
            _save_voice_avatar(target, av_bytes, avatar.filename or "", avatar.content_type or "")
    text = voice.ref_text

    return {
        "filename": voice.id,
        "tag": tag,
        "rms_dbfs": dbfs,
        "duration_s": duration,
        "sample_rate": rate,
        "warning": loudness_warning(dbfs),
        "has_transcript": bool(text),
        "has_avatar": voice.has_avatar,
        "avatar_url": f"/voices/{quote(voice.id, safe='/')}/avatar" if voice.has_avatar else "",
        "note": "" if text else "尚未填写逐字稿，无法用于克隆。",
    }


@app.post("/design")
def design(payload: dict) -> Response:
    """声音设计：只给描述生成音色，不需要参考音频。"""
    text = (payload.get("text") or "").strip()
    instruction = (payload.get("instruction") or "").strip()
    if not text:
        raise HTTPException(status_code=400, detail="text 不能为空")
    if not instruction:
        raise HTTPException(status_code=400, detail="请填写声音描述（instruction）")
    try:
        gs = float(payload.get("guidance_scale", 4.0))
    except (TypeError, ValueError):
        gs = 4.0
    seed = int(payload.get("seed", 42))
    started = time.perf_counter()
    with _LOCK:
        try:
            wav = synth_wav(None, text, instruction, gs, seed)
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", "replace")[:400]
            raise HTTPException(status_code=502, detail=f"Breeze 后端错误 {exc.code}: {detail}") from exc
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(status_code=502, detail=f"无法连接 Breeze 后端: {exc}") from exc
    elapsed = time.perf_counter() - started
    return Response(content=wav, media_type="audio/wav",
                    headers={"X-Breeze-Wall-Ms": f"{elapsed * 1000:.0f}"})


@app.get("/api/v1/tags")
def get_tags() -> dict:
    """标签列表与每个标签下的音色数量。"""
    ensure_tag_folders()
    counts = {t: len(list((VOICES_DIR / t).glob("*.wav"))) for t in VOICE_TAGS}
    root_count = len(list(VOICES_DIR.glob("*.wav")))
    return {"tags": VOICE_TAGS, "counts": counts, "root": root_count}


@app.post("/voices/{voice_id:path}/move")
def move_voice(voice_id: str, payload: dict) -> dict:
    """把音色移到另一个标签文件夹（空标签 = 根目录）。

    注意：文件夹名优先于 JSON 的 tag 字段，所以改 JSON 不会真的搬家，
    必须物理移动 wav / txt / json 三个文件。
    """
    voice = find_voice(voice_id)
    tag = str(payload.get("tag", "") or "").strip()
    if tag and tag not in VOICE_TAGS:
        raise HTTPException(status_code=400, detail=f"非法标签: {tag}")

    dst_dir = (VOICES_DIR / tag) if tag else VOICES_DIR
    dst_dir.mkdir(parents=True, exist_ok=True)
    if dst_dir == voice.wav_path.parent:
        return {"ok": True, "id": voice.id, "tag": tag, "moved": False}

    new_wav = dst_dir / voice.wav_path.name
    if new_wav.exists():
        raise HTTPException(status_code=409, detail=f"目标位置已有同名文件: {new_wav.name}")

    for src in (voice.wav_path, voice.txt_path, voice.json_path, voice.avatar_path):
        if src is not None and src.is_file():
            shutil.move(str(src), str(dst_dir / src.name))
    new_id = (f"{tag}/" if tag else "") + voice.wav_path.name
    return {"ok": True, "id": new_id, "tag": tag, "moved": True}


@app.get("/voices/{voice_id:path}/audio")
def voice_audio(voice_id: str) -> FileResponse:
    voice = find_voice(voice_id)
    return FileResponse(voice.wav_path, media_type="audio/wav")


@app.get("/voices/{voice_id:path}/avatar")
def voice_avatar(voice_id: str) -> FileResponse:
    voice = find_voice(voice_id)
    av = voice.avatar_path
    if av is None:
        raise HTTPException(status_code=404, detail="该音色暂无头像")
    ext = av.suffix.lower()
    media_type = "image/png" if ext == ".png" else ("image/jpeg" if ext in (".jpg", ".jpeg") else "image/webp")
    return FileResponse(av, media_type=media_type, headers={"Cache-Control": "no-cache"})


@app.post("/voices/{voice_id:path}/avatar")
async def upload_voice_avatar(voice_id: str, file: UploadFile = File(...)) -> dict:
    voice = find_voice(voice_id)
    data = await file.read()
    _save_voice_avatar(voice.wav_path, data, file.filename or "", file.content_type or "")
    return {"ok": True, "id": voice.id, "avatar_url": f"/voices/{quote(voice.id, safe='/')}/avatar"}


@app.delete("/voices/{voice_id:path}/avatar")
def delete_voice_avatar(voice_id: str) -> dict:
    voice = find_voice(voice_id)
    _remove_voice_avatars(voice.wav_path)
    return {"ok": True, "id": voice.id}


@app.put("/voices/{voice_id:path}")
async def update_voice(voice_id: str, payload: dict) -> dict:
    voice = find_voice(voice_id)
    for key in ("name", "ref_text", "language", "default_instruction", "guidance_scale", "tag"):
        if key in payload:
            setattr(voice, key, payload[key])
    try:
        voice.guidance_scale = float(voice.guidance_scale)
    except (TypeError, ValueError):
        voice.guidance_scale = 4.0
    _save_meta(voice)
    if "ref_text" in payload:
        # 改了逐字稿就要连 .txt 一起改：读取时 .txt 优先，留着旧 txt 会让这次修改
        # 「保存成功但没生效」，而报错信息一个都不会有。
        _sync_transcript(voice)
    return {"ok": True, "voice": asdict(voice) | {"filename": voice.id, "ready": voice.ready}}


@app.delete("/voices/{voice_id:path}")
def delete_voice(voice_id: str) -> dict:
    voice = find_voice(voice_id)
    voice.wav_path.unlink(missing_ok=True)
    voice.json_path.unlink(missing_ok=True)
    # 逐字稿也要删。留着的话，之后同名重新上传（且不填逐字稿）会**静默继承**这份旧稿，
    # 克隆出来的声音和文本对不上，且看不出原因。
    voice.txt_path.unlink(missing_ok=True)
    _remove_voice_avatars(voice.wav_path)
    return {"ok": True, "deleted": voice.id}


@app.post("/tts")
def tts(payload: dict) -> Response:
    """Plugin entrypoint. Returns a WAV body (same as the IndexTTS sidecar did).

    刻意用同步 def：合成走阻塞式 urlopen，若写成 async def 会把事件循环卡住
    （实测合成期间 /health 延迟 7 秒，管理页如同卡死）。同步端点由 FastAPI
    丢进线程池执行，再由 _LOCK 串行化，事件循环保持畅通。
    """
    text = (payload.get("text") or "").strip()
    if not text:
        raise HTTPException(status_code=400, detail="text 不能为空")

    voice_id = payload.get("prompt_audio") or payload.get("voice") or ""
    if not voice_id:
        voices = list_voices()
        if not voices:
            raise HTTPException(status_code=400, detail="音色库为空")
        voice = voices[0]
    else:
        voice = find_voice(voice_id)

    if not voice.ready:
        raise HTTPException(
            status_code=400,
            detail=f"音色 {voice.id} 还没有逐字稿，克隆会失效。请在管理页填写。",
        )

    instruction = (payload.get("instruction") or "").strip()
    if not instruction:
        instruction = voice.default_instruction or ""
    try:
        guidance_scale = float(payload.get("guidance_scale", voice.guidance_scale))
    except (TypeError, ValueError):
        guidance_scale = voice.guidance_scale
    seed = int(payload.get("seed", 42))
    # 面板里的「模型」设置（settings.model）会随请求带过来；不传则用 sidecar 默认。
    model = (payload.get("model") or "").strip() or None

    started = time.perf_counter()
    # Serialise: Breeze handles one request at a time.
    with _LOCK:
        ensure_tts_backend_ready()
        try:
            wav = synth_wav(voice, text, instruction, guidance_scale, seed, model)
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", "replace")[:400]
            raise HTTPException(status_code=502, detail=f"Breeze 后端错误 {exc.code}: {detail}") from exc
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(status_code=502, detail=f"无法连接 Breeze 后端: {exc}") from exc

    elapsed = time.perf_counter() - started
    return _wav_response(wav, elapsed, voice.id, guidance_scale, seed)


@app.post("/tts_ref")
async def tts_ref(file: UploadFile = File(...),
                  text: str = Form(""),
                  ref_text: str = Form(""),
                  instruction: str = Form(""),
                  guidance_scale: float = Form(4.0),
                  seed: int = Form(42)) -> Response:
    """工作台「合成」页里临时拖进来的参考音频：只给本次合成用，不进音色库。

    与 /tts 分成两个端点，而不是给 /tts 加文件参数：/tts 是插件用的 JSON 接口，
    这里要收 multipart 文件，混在一个端点里会让插件的调用方也得跟着改。

    逐字稿同样是硬性要求 —— Breeze 靠「参考音频 + 逐字稿」对齐音素，
    缺了它克隆会失效，与其让它悄悄变差，不如当场拒绝。
    """
    text = (text or "").strip()
    ref_text = (ref_text or "").strip()
    if not text:
        raise HTTPException(status_code=400, detail="text 不能为空")
    if not ref_text:
        raise HTTPException(
            status_code=400,
            detail="缺少逐字稿。Breeze 靠「参考音频 + 逐字稿」对齐音素，"
                   "没有逐字稿的参考音频克隆会失效。",
        )

    payload = await file.read()
    if not payload:
        raise HTTPException(status_code=400, detail="上传内容为空")
    if len(payload) > MAX_REF_BYTES:
        raise HTTPException(status_code=400,
                            detail=f"音频过大（{len(payload) / 1048576:.1f} MB，"
                                   f"上限 {MAX_REF_BYTES // 1048576} MB）")
    wav_bytes = normalize_reference(payload, file.filename or "")

    REFS_DIR.mkdir(parents=True, exist_ok=True)
    # 按内容哈希命名：同一段音频反复拖进来只占一份，路径也天然是 ASCII
    target = REFS_DIR / (hashlib.sha1(wav_bytes).hexdigest()[:16] + ".wav")
    if not target.is_file():
        target.write_bytes(wav_bytes)

    try:
        dbfs, _duration, _rate = probe_audio(target)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail=f"无法解析音频: {exc}") from exc

    started = time.perf_counter()
    with _LOCK:
        ensure_tts_backend_ready()
        try:
            wav = synth_wav_ref(target, ref_text, text, instruction, guidance_scale, seed)
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", "replace")[:400]
            raise HTTPException(status_code=502, detail=f"Breeze 后端错误 {exc.code}: {detail}") from exc
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(status_code=502, detail=f"无法连接 Breeze 后端: {exc}") from exc

    elapsed = time.perf_counter() - started
    return _wav_response(wav, elapsed, "临时参考：" + (file.filename or target.name),
                         guidance_scale, seed, loudness_warning(dbfs))


def _wav_response(wav: bytes, elapsed: float, label: str,
                  guidance_scale: float, seed: int,
                  ref_warning: str | None = None) -> Response:
    # CORS 头由 CORSMiddleware 统一注入，这里不再重复设置以免出现重复头。
    # 注意：HTTP 头必须能按 latin-1 编码，中文音色名（如「旁白.wav」）直接塞进去会抛
    # UnicodeEncodeError -> 500。这里做 URL 编码。
    headers = {
        "X-Breeze-Voice": quote(label, safe=""),
        "X-Breeze-Guidance": str(guidance_scale),
        "X-Breeze-Seed": str(seed),
        "X-Breeze-Wall-Ms": f"{elapsed * 1000:.0f}",
    }
    # 只有临时参考那条路会带这个：音色库里的音色在管理页已经标过响度了
    if ref_warning:
        headers["X-Breeze-Ref-Warning"] = quote(ref_warning, safe="")
    return Response(content=wav, media_type="audio/wav", headers=headers)


# ==================== GPU 显存总控 · ComfyUI 调度 · 立绘与 CPU 抠图 ====================

def _resolve_backend_dir() -> Path | None:
    if _BACKEND_DIR and (_BACKEND_DIR / "runtime" / "audiocpp_server.exe").is_file():
        return _BACKEND_DIR
    env = os.environ.get("BREEZE_BACKEND_DIR")
    if env:
        p = Path(env).expanduser().resolve()
        if (p / "runtime" / "audiocpp_server.exe").is_file():
            return p
    for base in (_exe_dir().parent, DATA_DIR.parent, Path(__file__).resolve().parent.parent):
        cand = base / "backend"
        if (cand / "runtime" / "audiocpp_server.exe").is_file():
            return cand
    return None


def _is_tts_backend_alive() -> bool:
    try:
        req = urllib.request.Request(f"{_BACKEND}/health", method="GET")
        with urllib.request.urlopen(req, timeout=1.5) as resp:
            return 200 <= resp.status < 500
    except Exception:
        pass
    try:
        req = urllib.request.Request(f"{_BACKEND}/v1/models", method="GET")
        with urllib.request.urlopen(req, timeout=1.5) as resp:
            return 200 <= resp.status < 500
    except Exception:
        return False


def stop_tts_backend_for_gpu(wait_s: float = 6.0) -> bool:
    """Stop audiocpp_server.exe to free ~5-8GB VRAM for ComfyUI."""
    global _BACKEND_PROC
    if _BACKEND_PROC is not None:
        try:
            if _BACKEND_PROC.poll() is None:
                _BACKEND_PROC.terminate()
                _BACKEND_PROC.wait(timeout=3.0)
        except Exception:
            try:
                _BACKEND_PROC.kill()
            except Exception:
                pass
        _BACKEND_PROC = None

    if os.name == "nt" and _is_tts_backend_alive():
        try:
            subprocess.run(
                ["taskkill", "/IM", "audiocpp_server.exe", "/T", "/F"],
                capture_output=True,
                timeout=4.0,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
        except Exception:
            pass

    deadline = time.monotonic() + wait_s
    while time.monotonic() < deadline:
        if not _is_tts_backend_alive():
            return True
        time.sleep(0.25)
    return not _is_tts_backend_alive()


def ensure_tts_backend_ready(timeout_s: float = 45.0) -> bool:
    """Start audiocpp_server.exe on demand if managed backend exists and is stopped."""
    global _BACKEND_PROC
    if _is_tts_backend_alive():
        return True
    bdir = _resolve_backend_dir()
    if not bdir:
        return False
    exe = bdir / "runtime" / "audiocpp_server.exe"
    cfg = bdir / "server.json"
    if not exe.is_file() or not cfg.is_file():
        return False

    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    _BACKEND_PROC = subprocess.Popen(
        [str(exe), "--config", "server.json"],
        cwd=str(bdir),
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        creationflags=creationflags,
    )
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        if _is_tts_backend_alive():
            return True
        if _BACKEND_PROC and _BACKEND_PROC.poll() is not None:
            break
        time.sleep(0.4)
    return _is_tts_backend_alive()


def _comfy_request(origin: str, path: str, method: str = "GET", json_body: dict | None = None, timeout: float = 15.0) -> bytes:
    url = f"{origin.rstrip('/')}{path}"
    data = None
    headers: dict[str, str] = {}
    if json_body is not None:
        data = json.dumps(json_body, ensure_ascii=False).encode("utf-8")
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def _comfy_upload_image(origin: str, img_bytes: bytes, filename: str = "mv_ref.png") -> str:
    boundary = f"----MoonVoice{uuid.uuid4().hex}"
    part_head = (
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="image"; filename="{filename}"\r\n'
        f"Content-Type: image/png\r\n\r\n"
    ).encode("utf-8")
    part_tail = (
        f"\r\n--{boundary}\r\n"
        f'Content-Disposition: form-data; name="overwrite"\r\n\r\ntrue\r\n'
        f"--{boundary}--\r\n"
    ).encode("utf-8")
    body = part_head + img_bytes + part_tail
    url = f"{origin.rstrip('/')}/upload/image"
    req = urllib.request.Request(
        url,
        data=body,
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=20.0) as resp:
        info = json.loads(resp.read().decode("utf-8"))
    sub = info.get("subfolder") or ""
    name = info.get("name") or filename
    return f"{sub}/{name}" if sub else name


def _inject_snapref_reference(workflow: dict, ref_name: str) -> None:
    if not isinstance(workflow, dict):
        return
    for node in workflow.values():
        if not isinstance(node, dict):
            continue
        if node.get("class_type") == "SnapRefMoss":
            inputs = node.setdefault("inputs", {})
            inputs["reference_1"] = ref_name or "none"


_COMFY_OVERRIDES_CACHE: tuple[float, dict[str, str]] = (0.0, {})
_COMFY_MODEL_LISTS_CACHE: dict[str, dict[str, list[str]]] = {}

_COMFY_DEFAULT_MODEL_RULES: tuple[tuple[str, str, str, str], ...] = (
    ("UNETLoader", "unet_name", "moss-unet-int8", "moss_image_sft_int8_convrot.safetensors"),
    ("CLIPLoader", "clip_name", "moss-clip-qwen", "qwen3.5_9b_w4a8_gptq.safetensors"),
    ("VAELoader", "vae_name", "moss-vae-flux2", "flux2-vae.safetensors"),
    ("SnapRefMoss", "adapter", "moss-snapref-pre1", "snapref_moss_v1_pre1.safetensors"),
    ("LoraLoaderModelOnly", "lora_name", "moss-lora-2step", "moss_sft_2step_rank_64_lora_comfyui.safetensors"),
    ("LoraLoaderModelOnly", "lora_name", "moss-lora-4step", "moss_sft_4step_rank_64_lora_comfyui.safetensors"),
)

_COMFY_RECONCILE_NODES: tuple[tuple[str, str], ...] = (
    ("UNETLoader", "unet_name"),
    ("CLIPLoader", "clip_name"),
    ("VAELoader", "vae_name"),
    ("LoraLoaderModelOnly", "lora_name"),
    ("SnapRefMoss", "adapter"),
)


def _load_comfy_model_overrides() -> dict[str, str]:
    """Read MoonDock-synced model path overrides with mtime caching (<0.1ms)."""
    global _COMFY_OVERRIDES_CACHE
    try:
        if not COMFY_MODEL_OVERRIDES_FILE.is_file():
            _COMFY_OVERRIDES_CACHE = (0.0, {})
            return {}
        mtime = COMFY_MODEL_OVERRIDES_FILE.stat().st_mtime
        if _COMFY_OVERRIDES_CACHE[0] == mtime:
            return _COMFY_OVERRIDES_CACHE[1]
        raw = json.loads(COMFY_MODEL_OVERRIDES_FILE.read_text(encoding="utf-8"))
        out: dict[str, str] = {}
        if isinstance(raw, dict):
            for k, v in raw.items():
                if isinstance(k, str) and isinstance(v, str) and v.strip():
                    out[k.strip()] = v.strip()
        _COMFY_OVERRIDES_CACHE = (mtime, out)
        return out
    except Exception:
        return {}


def _extract_comfy_choices(entry: object) -> list[str]:
    if not isinstance(entry, list) or not entry:
        return []
    if isinstance(entry[0], list):
        return [str(x) for x in entry[0] if isinstance(x, str) and x]
    if len(entry) >= 2 and isinstance(entry[1], dict) and isinstance(entry[1].get("options"), list):
        return [str(x) for x in entry[1]["options"] if isinstance(x, str) and x]
    return []


def _get_comfy_model_lists(origin: str, force_refresh: bool = False) -> dict[str, list[str]]:
    """Fetch and cache ComfyUI /object_info model lists per origin."""
    key = origin.rstrip("/")
    if not force_refresh and key in _COMFY_MODEL_LISTS_CACHE:
        return _COMFY_MODEL_LISTS_CACHE[key]
    lists: dict[str, list[str]] = {}
    for node_name, field in _COMFY_RECONCILE_NODES:
        try:
            raw = _comfy_request(key, f"/object_info/{node_name}", timeout=3.0)
            data = json.loads(raw.decode("utf-8"))
            req = ((data.get(node_name) or {}).get("input") or {}).get("required") or {}
            choices = _extract_comfy_choices(req.get(field))
            if choices:
                lists[f"{node_name}.{field}"] = choices
        except Exception:
            continue
    if lists:
        _COMFY_MODEL_LISTS_CACHE[key] = lists
    return lists


def _match_comfy_choice(current: str, choices: list[str]) -> str | None:
    if not current or not choices:
        return None
    if current in choices:
        return current
    norm_cur = current.replace("\\", "/").lower()
    for c in choices:
        if c.replace("\\", "/").lower() == norm_cur:
            return c
    base = norm_cur.rsplit("/", 1)[-1]
    for c in choices:
        if c.replace("\\", "/").lower().rsplit("/", 1)[-1] == base:
            return c
    return None


def _reconcile_comfy_workflow_models(
    origin: str,
    workflow: dict,
    force_refresh: bool = False,
) -> int:
    """Apply MoonDock overrides and reconcile model paths against ComfyUI's cached lists."""
    if not isinstance(workflow, dict):
        return 0
    overrides = _load_comfy_model_overrides()
    adjusted = 0

    # 1. Replace default placeholder model paths with MoonDock-saved overrides
    if overrides:
        for node in workflow.values():
            if not isinstance(node, dict):
                continue
            ct = node.get("class_type")
            inputs = node.get("inputs")
            if not isinstance(inputs, dict):
                continue
            for rule_ct, field, model_id, default_base in _COMFY_DEFAULT_MODEL_RULES:
                if ct != rule_ct or model_id not in overrides:
                    continue
                cur = inputs.get(field)
                if not isinstance(cur, str):
                    continue
                cur_base = cur.replace("\\", "/").lower().rsplit("/", 1)[-1]
                if cur_base == default_base.lower():
                    ov = overrides[model_id]
                    if ov and ov != cur:
                        inputs[field] = ov
                        adjusted += 1

    # 2. Align paths against ComfyUI's actual /object_info choices (cached)
    lists = _get_comfy_model_lists(origin, force_refresh=force_refresh)
    if not lists:
        return adjusted
    for node in workflow.values():
        if not isinstance(node, dict):
            continue
        ct = node.get("class_type")
        inputs = node.get("inputs")
        if not isinstance(inputs, dict):
            continue
        for rule_ct, field in _COMFY_RECONCILE_NODES:
            if ct != rule_ct:
                continue
            cur = inputs.get(field)
            if not isinstance(cur, str) or not cur.strip():
                continue
            choices = lists.get(f"{rule_ct}.{field}")
            if not choices:
                continue
            matched = _match_comfy_choice(cur, choices)
            if matched and matched != cur:
                inputs[field] = matched
                adjusted += 1
    return adjusted


def _format_comfy_validation_error(err_body: str) -> str | None:
    """Turn ComfyUI's Value-not-in-list 400 payload into a plain Chinese diagnostic."""
    try:
        data = json.loads(err_body)
    except Exception:
        return None
    node_errors = data.get("node_errors")
    if not isinstance(node_errors, dict) or not node_errors:
        return None
    parts: list[str] = []
    for nid, nerr in node_errors.items():
        if not isinstance(nerr, dict):
            continue
        ct = nerr.get("class_type") or f"节点 {nid}"
        for e in nerr.get("errors") or []:
            if not isinstance(e, dict):
                continue
            msg = str(e.get("message") or "")
            details = str(e.get("details") or "")
            if "Value not in list" in msg or "not in [" in details:
                parts.append(f"{ct}: {details or msg}")
    if not parts:
        return None
    return (
        "ComfyUI 模型路径不匹配或缺少对应模型（"
        + "；".join(parts[:2])
        + "）。请在 MoonDock「引擎与扩展 → 生图模型」下载或指定本地已有模型后重试。"
    )


def _comfy_free_vram(origin: str) -> bool:
    try:
        _comfy_request(origin, "/free", method="POST", json_body={"unload_models": True, "free_memory": True}, timeout=10.0)
        return True
    except Exception:
        return False


def _find_isnetis_onnx() -> Path | None:
    candidates = [
        DATA_DIR / "isnetis.onnx",
        _exe_dir() / "isnetis.onnx",
        _exe_dir().parent / "isnetis.onnx",
    ]
    for c in candidates:
        if c.is_file():
            return c
    # Also scan ComfyUI local snapref_moss folder if on same machine
    for drive in ("E:", "D:", "C:"):
        root = Path(f"{drive}/")
        if not root.exists():
            continue
        for p in root.glob("*/comfyui/models/snapref_moss/isnetis.onnx"):
            if p.is_file():
                return p
    return None


_ISNET_SESS = None


def _run_cpu_matting(img_bytes: bytes) -> bytes:
    """Run lightweight CPU matting via isnetis.onnx + onnxruntime (0 VRAM)."""
    global _ISNET_SESS
    try:
        import onnxruntime as ort  # type: ignore
        from PIL import Image  # type: ignore
    except ImportError as exc:
        raise RuntimeError(f"侧车缺少依赖（需 onnxruntime 与 Pillow）: {exc}") from exc

    model_path = _find_isnetis_onnx()
    if model_path is None:
        raise RuntimeError("未找到 isnetis.onnx（可放入 MoonVoice/data/isnetis.onnx 或 ComfyUI/models/snapref_moss/isnetis.onnx）")

    if _ISNET_SESS is None:
        _ISNET_SESS = ort.InferenceSession(str(model_path), providers=["CPUExecutionProvider"])

    src = Image.open(io.BytesIO(img_bytes)).convert("RGBA")
    w, h = src.size
    rgb = src.convert("RGB").resize((1024, 1024), Image.BILINEAR)
    arr = np.asarray(rgb, dtype=np.float32) / 255.0
    arr = (arr - 0.5) / 1.0
    inp = np.transpose(arr, (2, 0, 1))[None, ...]

    in_name = _ISNET_SESS.get_inputs()[0].name
    out = _ISNET_SESS.run(None, {in_name: inp})[0]
    mask = np.squeeze(out)
    m_min, m_max = float(mask.min()), float(mask.max())
    if m_max > m_min:
        mask = (mask - m_min) / (m_max - m_min)
    else:
        mask = np.ones_like(mask)
    mask_img = Image.fromarray((np.clip(mask, 0.0, 1.0) * 255.0).astype(np.uint8), mode="L").resize((w, h), Image.BILINEAR)

    r, g, b, _ = src.split()
    out_img = Image.merge("RGBA", (r, g, b, mask_img))
    buf = io.BytesIO()
    out_img.save(buf, format="PNG")
    return buf.getvalue()


def _safe_portrait_key(card_id: str, char_name: str) -> tuple[Path, str]:
    safe_card = "".join(ch if ch.isalnum() or ch in "-_" else "_" for ch in (card_id or "default"))[:64] or "default"
    char_hash = hashlib.sha1((char_name or "char").encode("utf-8")).hexdigest()[:16]
    cdir = PORTRAITS_DIR / safe_card
    cdir.mkdir(parents=True, exist_ok=True)
    return cdir, char_hash


@app.get("/comfyui/loras")
def comfyui_loras(origin: str = "") -> dict:
    target = (origin or _COMFYUI).rstrip("/")
    loras: list[str] = []
    for node_name in ("LoraLoaderModelOnly", "LoraLoader"):
        try:
            raw = _comfy_request(target, f"/object_info/{node_name}", timeout=3.0)
            data = json.loads(raw.decode("utf-8"))
            node_info = data.get(node_name) or {}
            req = (node_info.get("input") or {}).get("required") or {}
            lora_entry = req.get("lora_name")
            parsed = _extract_comfy_choices(lora_entry)
            if parsed:
                loras = parsed
                break
        except Exception:
            continue
    return {"ok": True, "loras": loras}


@app.get("/comfyui/status")
def comfyui_status(origin: str = "") -> dict:
    target = (origin or _COMFYUI).rstrip("/")
    comfy_ok = False
    try:
        _comfy_request(target, "/system_stats", timeout=2.0)
        comfy_ok = True
    except Exception:
        comfy_ok = False
    return {
        "ok": True,
        "comfyui_origin": target,
        "comfyui_reachable": comfy_ok,
        "tts_alive": _is_tts_backend_alive(),
        "can_manage_tts": _resolve_backend_dir() is not None,
        "isnetis_ready": _find_isnetis_onnx() is not None,
    }


@app.post("/comfyui/free")
def comfyui_free(payload: dict | None = None) -> dict:
    origin = ((payload or {}).get("comfyui_origin") or _COMFYUI).rstrip("/")
    return {"ok": _comfy_free_vram(origin)}


@app.post("/comfyui/resume_tts")
def comfyui_resume_tts(payload: dict | None = None) -> dict:
    origin = ((payload or {}).get("comfyui_origin") or _COMFYUI).rstrip("/")
    with _LOCK:
        _comfy_free_vram(origin)
        ok = ensure_tts_backend_ready()
    return {"ok": ok, "tts_alive": _is_tts_backend_alive()}


@app.post("/comfyui/generate")
def comfyui_generate(payload: dict) -> dict:
    origin = (payload.get("comfyui_origin") or _COMFYUI).rstrip("/")
    workflow = payload.get("workflow")
    if not isinstance(workflow, dict) or not workflow:
        raise HTTPException(status_code=400, detail="workflow 不能为空")

    ref_b64 = (payload.get("reference_image_b64") or "").strip()
    card_id = (payload.get("card_id") or "").strip()
    char_name = (payload.get("char_name") or "").strip()
    free_after = payload.get("free_after", True)

    # 先校验并解码参考图，避免参数错误时误停正在运行的 TTS 后端
    ref_bytes: bytes | None = None
    if ref_b64:
        if ref_b64.lower().startswith(("http://", "https://")):
            raise HTTPException(
                status_code=400,
                detail="reference_image_b64 收到的是网址而非图片数据，请升级 MoonDock 客户端后重试",
            )
        if "," in ref_b64:
            ref_b64 = ref_b64.split(",", 1)[1]
        try:
            ref_bytes = base64.b64decode(ref_b64)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"reference_image_b64 无效: {exc}") from exc
    elif card_id and char_name:
        cdir, chash = _safe_portrait_key(card_id, char_name)
        p_orig = cdir / f"{chash}.png"
        if p_orig.is_file():
            ref_bytes = p_orig.read_bytes()

    with _LOCK:
        # 1. Stop Breeze audiocpp_server.exe to vacate ~5-8GB VRAM
        stop_tts_backend_for_gpu()

        # 2. Upload reference portrait image if requested

        if ref_bytes:
            try:
                uploaded_name = _comfy_upload_image(origin, ref_bytes, f"mv_{uuid.uuid4().hex[:8]}.png")
                _inject_snapref_reference(workflow, uploaded_name)
            except Exception as exc:
                raise HTTPException(status_code=502, detail=f"上传参考立绘到 ComfyUI 失败: {exc}") from exc
        else:
            _inject_snapref_reference(workflow, "none")

        # 2.5 Apply MoonDock model path overrides & cached ComfyUI list reconciliation
        _reconcile_comfy_workflow_models(origin, workflow, force_refresh=False)

        # 3. Queue prompt (if validation fails with Value not in list, refresh cache & retry once)
        client_id = f"mv_{uuid.uuid4().hex[:8]}"
        q_data = None
        for attempt in range(2):
            try:
                q_raw = _comfy_request(
                    origin,
                    "/prompt",
                    method="POST",
                    json_body={"prompt": workflow, "client_id": client_id},
                    timeout=20.0,
                )
                q_data = json.loads(q_raw.decode("utf-8"))
                break
            except urllib.error.HTTPError as exc:
                err_body = ""
                try:
                    err_body = exc.read().decode("utf-8", errors="replace")
                except Exception:
                    pass
                if attempt == 0 and exc.code == 400 and ("Value not in list" in err_body or "prompt_outputs_failed_validation" in err_body):
                    changed = _reconcile_comfy_workflow_models(origin, workflow, force_refresh=True)
                    if changed > 0:
                        continue
                friendly = _format_comfy_validation_error(err_body)
                if friendly:
                    raise HTTPException(status_code=400, detail=friendly) from exc
                raise HTTPException(status_code=502, detail=f"提交 ComfyUI 生图失败: HTTP {exc.code} {err_body[:240]}") from exc
            except Exception as exc:
                raise HTTPException(status_code=502, detail=f"提交 ComfyUI 生图失败: {exc}") from exc

        prompt_id = q_data.get("prompt_id")
        if not prompt_id:
            raise HTTPException(status_code=502, detail=f"ComfyUI 未返回 prompt_id: {q_data}")

        # 4. Poll history until image output is ready
        deadline = time.monotonic() + 180.0
        output_img_meta = None
        while time.monotonic() < deadline:
            time.sleep(0.6)
            try:
                h_raw = _comfy_request(origin, f"/history/{quote(prompt_id)}", timeout=10.0)
                h_data = json.loads(h_raw.decode("utf-8"))
            except Exception:
                continue
            item = h_data.get(prompt_id)
            if not isinstance(item, dict):
                continue
            status_obj = item.get("status") or {}
            if status_obj.get("status_str") == "error":
                if free_after:
                    _comfy_free_vram(origin)
                raise HTTPException(status_code=502, detail=f"ComfyUI 执行出错: {status_obj}")
            outputs = item.get("outputs") or {}
            for node_out in outputs.values():
                imgs = node_out.get("images") or []
                if imgs:
                    output_img_meta = imgs[0]
                    break
            if output_img_meta:
                break

        if not output_img_meta:
            if free_after:
                _comfy_free_vram(origin)
            raise HTTPException(status_code=504, detail="ComfyUI 生图超时")

        # 5. Fetch generated image bytes
        fname = output_img_meta.get("filename", "")
        sub = output_img_meta.get("subfolder", "")
        itype = output_img_meta.get("type", "output")
        view_q = f"/view?filename={quote(fname)}&subfolder={quote(sub)}&type={quote(itype)}"
        try:
            img_bytes = _comfy_request(origin, view_q, timeout=20.0)
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"拉取 ComfyUI 生成图片失败: {exc}") from exc

        # 6. Immediately free ComfyUI VRAM after fetching image
        if free_after:
            _comfy_free_vram(origin)

    return {
        "ok": True,
        "prompt_id": prompt_id,
        "filename": fname,
        "mime": "image/png",
        "image_b64": base64.b64encode(img_bytes).decode("ascii"),
    }


@app.get("/portraits/{card_id}")
def list_portraits(card_id: str) -> dict:
    safe_card = "".join(ch if ch.isalnum() or ch in "-_" else "_" for ch in (card_id or "default"))[:64] or "default"
    cdir = PORTRAITS_DIR / safe_card
    items: list[dict] = []
    if cdir.is_dir():
        for meta_file in sorted(cdir.glob("*.json")):
            try:
                meta = json.loads(meta_file.read_text(encoding="utf-8"))
                chash = meta_file.stem
                orig = cdir / f"{chash}.png"
                cutout = cdir / f"{chash}.cutout.png"
                if orig.is_file():
                    items.append({
                        "char_name": meta.get("char_name", ""),
                        "char_key": chash,
                        "has_original": True,
                        "has_cutout": cutout.is_file(),
                        "original_url": f"/portraits/{quote(safe_card)}/{quote(chash)}/image?kind=original",
                        "cutout_url": f"/portraits/{quote(safe_card)}/{quote(chash)}/image?kind=cutout" if cutout.is_file() else "",
                        "updated_at": meta.get("updated_at", 0),
                    })
            except Exception:
                continue
    return {"ok": True, "card_id": safe_card, "items": items}


@app.get("/portraits/{card_id}/{char_key}/image")
def get_portrait_image(card_id: str, char_key: str, kind: str = "original") -> FileResponse:
    safe_card = "".join(ch if ch.isalnum() or ch in "-_" else "_" for ch in (card_id or "default"))[:64] or "default"
    safe_key = "".join(ch if ch.isalnum() or ch in "-_" else "_" for ch in char_key)[:64]
    cdir = PORTRAITS_DIR / safe_card
    target = cdir / (f"{safe_key}.cutout.png" if kind == "cutout" else f"{safe_key}.png")
    if not target.is_file():
        raise HTTPException(status_code=404, detail="立绘不存在")
    return FileResponse(target, media_type="image/png", headers={"Cache-Control": "no-cache"})


@app.post("/portraits/save")
async def save_portrait(payload: dict) -> dict:
    card_id = (payload.get("card_id") or "default").strip()
    char_name = (payload.get("char_name") or "").strip()
    img_b64 = (payload.get("image_b64") or "").strip()
    auto_matting = bool(payload.get("auto_matting", True))
    if not char_name or not img_b64:
        raise HTTPException(status_code=400, detail="char_name 与 image_b64 不能为空")
    if "," in img_b64:
        img_b64 = img_b64.split(",", 1)[1]
    try:
        raw_bytes = base64.b64decode(img_b64)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"image_b64 无效: {exc}") from exc

    cdir, chash = _safe_portrait_key(card_id, char_name)
    hdir = cdir / f"{chash}_history"
    hdir.mkdir(parents=True, exist_ok=True)
    orig_path = cdir / f"{chash}.png"
    cutout_path = cdir / f"{chash}.cutout.png"
    meta_path = cdir / f"{chash}.json"

    # Preserve legacy active portrait into history before overwriting if it wasn't archived yet
    old_meta = {}
    if meta_path.is_file():
        try:
            old_meta = json.loads(meta_path.read_text(encoding="utf-8"))
        except Exception:
            old_meta = {}
    if orig_path.is_file() and not old_meta.get("active_version"):
        legacy_ver = f"{int(old_meta.get('updated_at') or time.time()) * 1000}_legacy"
        (hdir / f"{legacy_ver}.png").write_bytes(orig_path.read_bytes())
        if cutout_path.is_file():
            (hdir / f"{legacy_ver}.cutout.png").write_bytes(cutout_path.read_bytes())

    ver_id = f"{int(time.time() * 1000)}_{uuid.uuid4().hex[:6]}"
    h_orig = hdir / f"{ver_id}.png"
    h_cut = hdir / f"{ver_id}.cutout.png"

    orig_path.write_bytes(raw_bytes)
    h_orig.write_bytes(raw_bytes)
    matting_note = ""
    if auto_matting:
        try:
            cut_bytes = _run_cpu_matting(raw_bytes)
            cutout_path.write_bytes(cut_bytes)
            h_cut.write_bytes(cut_bytes)
        except Exception as exc:
            matting_note = str(exc)
            if cutout_path.is_file():
                cutout_path.unlink(missing_ok=True)
    elif cutout_path.is_file():
        cutout_path.unlink(missing_ok=True)

    meta_path.write_text(
        json.dumps({"char_name": char_name, "updated_at": int(time.time()), "active_version": ver_id}, ensure_ascii=False),
        encoding="utf-8",
    )
    safe_card = cdir.name
    return {
        "ok": True,
        "char_name": char_name,
        "char_key": chash,
        "version_id": ver_id,
        "has_original": True,
        "has_cutout": cutout_path.is_file(),
        "original_url": f"/portraits/{quote(safe_card)}/{quote(chash)}/image?kind=original",
        "cutout_url": f"/portraits/{quote(safe_card)}/{quote(chash)}/image?kind=cutout" if cutout_path.is_file() else "",
        "matting_note": matting_note,
    }


@app.post("/portraits/matting")
def matte_portrait(payload: dict) -> dict:
    card_id = (payload.get("card_id") or "default").strip()
    char_name = (payload.get("char_name") or "").strip()
    if not char_name:
        raise HTTPException(status_code=400, detail="char_name 不能为空")
    cdir, chash = _safe_portrait_key(card_id, char_name)
    orig_path = cdir / f"{chash}.png"
    if not orig_path.is_file():
        raise HTTPException(status_code=404, detail="请先上传或生成该角色的原立绘")
    try:
        cut_bytes = _run_cpu_matting(orig_path.read_bytes())
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    cutout_path = cdir / f"{chash}.cutout.png"
    cutout_path.write_bytes(cut_bytes)
    meta_path = cdir / f"{chash}.json"
    if meta_path.is_file():
        try:
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
            ver_id = meta.get("active_version")
            if ver_id:
                hdir = cdir / f"{chash}_history"
                if hdir.is_dir():
                    (hdir / f"{ver_id}.cutout.png").write_bytes(cut_bytes)
        except Exception:
            pass
    return {
        "ok": True,
        "has_cutout": True,
        "cutout_url": f"/portraits/{quote(cdir.name)}/{quote(chash)}/image?kind=cutout",
    }


@app.get("/portraits/{card_id}/{char_name}/history")
def list_portrait_history(card_id: str, char_name: str) -> dict:
    cdir, chash = _safe_portrait_key(card_id, char_name)
    hdir = cdir / f"{chash}_history"
    meta_path = cdir / f"{chash}.json"
    active_ver = ""
    if meta_path.is_file():
        try:
            active_ver = json.loads(meta_path.read_text(encoding="utf-8")).get("active_version", "")
        except Exception:
            active_ver = ""
    # Auto-seed history if an active portrait exists without history dir
    orig_path = cdir / f"{chash}.png"
    cutout_path = cdir / f"{chash}.cutout.png"
    if orig_path.is_file() and (not hdir.is_dir() or not any(hdir.glob("*.png"))):
        hdir.mkdir(parents=True, exist_ok=True)
        seed_ver = active_ver or f"{int(time.time() * 1000)}_init"
        (hdir / f"{seed_ver}.png").write_bytes(orig_path.read_bytes())
        if cutout_path.is_file():
            (hdir / f"{seed_ver}.cutout.png").write_bytes(cutout_path.read_bytes())
        active_ver = seed_ver
        meta_path.write_text(
            json.dumps({"char_name": char_name, "updated_at": int(time.time()), "active_version": seed_ver}, ensure_ascii=False),
            encoding="utf-8",
        )

    items: list[dict] = []
    if hdir.is_dir():
        for p in sorted(hdir.glob("*.png"), key=lambda x: x.stat().st_mtime, reverse=True):
            if p.name.endswith(".cutout.png"):
                continue
            ver_id = p.stem
            cut = hdir / f"{ver_id}.cutout.png"
            libref = hdir / f"{ver_id}.libref.json"
            items.append({
                "version_id": ver_id,
                "is_active": ver_id == active_ver,
                "from_library": libref.is_file(),
                "has_original": True,
                "has_cutout": cut.is_file(),
                "original_url": f"/portraits/{quote(cdir.name)}/{quote(chash)}/history/{quote(ver_id)}/image?kind=original",
                "cutout_url": f"/portraits/{quote(cdir.name)}/{quote(chash)}/history/{quote(ver_id)}/image?kind=cutout" if cut.is_file() else "",
                "created_at": int(p.stat().st_mtime),
            })
    return {"ok": True, "card_id": cdir.name, "char_name": char_name, "active_version": active_ver, "items": items}


@app.get("/portraits/{card_id}/{char_key}/history/{version_id}/image")
def get_portrait_history_image(card_id: str, char_key: str, version_id: str, kind: str = "original") -> FileResponse:
    safe_card = "".join(ch if ch.isalnum() or ch in "-_" else "_" for ch in (card_id or "default"))[:64] or "default"
    safe_key = "".join(ch if ch.isalnum() or ch in "-_" else "_" for ch in char_key)[:64]
    safe_ver = "".join(ch if ch.isalnum() or ch in "-_" else "_" for ch in version_id)[:80]
    hdir = PORTRAITS_DIR / safe_card / f"{safe_key}_history"
    target = hdir / (f"{safe_ver}.cutout.png" if kind == "cutout" else f"{safe_ver}.png")
    if not target.is_file():
        raise HTTPException(status_code=404, detail="历史立绘不存在")
    return FileResponse(target, media_type="image/png", headers={"Cache-Control": "no-cache"})


@app.post("/portraits/history/activate")
def activate_portrait_history(payload: dict) -> dict:
    card_id = (payload.get("card_id") or "default").strip()
    char_name = (payload.get("char_name") or "").strip()
    version_id = (payload.get("version_id") or "").strip()
    if not char_name or not version_id:
        raise HTTPException(status_code=400, detail="char_name 与 version_id 不能为空")
    safe_ver = "".join(ch if ch.isalnum() or ch in "-_" else "_" for ch in version_id)[:80]
    cdir, chash = _safe_portrait_key(card_id, char_name)
    hdir = cdir / f"{chash}_history"
    h_orig = hdir / f"{safe_ver}.png"
    if not h_orig.is_file():
        raise HTTPException(status_code=404, detail="该历史立绘文件不存在")
    orig_path = cdir / f"{chash}.png"
    cutout_path = cdir / f"{chash}.cutout.png"
    meta_path = cdir / f"{chash}.json"
    raw_bytes = h_orig.read_bytes()
    orig_path.write_bytes(raw_bytes)
    h_cut = hdir / f"{safe_ver}.cutout.png"
    if h_cut.is_file():
        cutout_path.write_bytes(h_cut.read_bytes())
    else:
        try:
            cut_bytes = _run_cpu_matting(raw_bytes)
            cutout_path.write_bytes(cut_bytes)
            h_cut.write_bytes(cut_bytes)
        except Exception:
            cutout_path.unlink(missing_ok=True)
    meta_path.write_text(
        json.dumps({"char_name": char_name, "updated_at": int(time.time()), "active_version": safe_ver}, ensure_ascii=False),
        encoding="utf-8",
    )
    return {
        "ok": True,
        "char_name": char_name,
        "version_id": safe_ver,
        "has_cutout": cutout_path.is_file(),
    }


@app.delete("/portraits/{card_id}/{char_name}/history/{version_id}")
def delete_portrait_history(card_id: str, char_name: str, version_id: str) -> dict:
    safe_ver = "".join(ch if ch.isalnum() or ch in "-_" else "_" for ch in version_id)[:80]
    cdir, chash = _safe_portrait_key(card_id, char_name)
    hdir = cdir / f"{chash}_history"
    (hdir / f"{safe_ver}.png").unlink(missing_ok=True)
    (hdir / f"{safe_ver}.cutout.png").unlink(missing_ok=True)
    libref_path = hdir / f"{safe_ver}.libref.json"
    libref_data = None
    if libref_path.is_file():
        try:
            libref_data = json.loads(libref_path.read_text(encoding="utf-8"))
        except Exception:
            libref_data = None
        libref_path.unlink(missing_ok=True)
    if libref_data and isinstance(libref_data, dict):
        # 若该版本来自图坊，检查该角色是否还有其他来自同图坊条目的历史版本；若无则清理 bound_cards 显示
        lf = str(libref_data.get("folder") or "")
        lk = str(libref_data.get("char_key") or "")
        still_linked = False
        if hdir.is_dir() and lf and lk:
            for rp in hdir.glob("*.libref.json"):
                try:
                    rd = json.loads(rp.read_text(encoding="utf-8"))
                    if rd.get("folder") == lf and rd.get("char_key") == lk:
                        still_linked = True
                        break
                except Exception:
                    continue
        if not still_linked and lf and lk:
            lib_mf = PORTRAIT_LIB_DIR / _safe_lib_folder(lf) / lk / "meta.json"
            if lib_mf.is_file():
                try:
                    lm = json.loads(lib_mf.read_text(encoding="utf-8"))
                    bc = lm.get("bound_cards")
                    if isinstance(bc, dict) and card_id in bc:
                        del bc[card_id]
                        lm["bound_cards"] = bc
                        lib_mf.write_text(json.dumps(lm, ensure_ascii=False), encoding="utf-8")
                except Exception:
                    pass
    meta_path = cdir / f"{chash}.json"
    was_active = False
    if meta_path.is_file():
        try:
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
            if meta.get("active_version") == safe_ver:
                was_active = True
                (cdir / f"{chash}.png").unlink(missing_ok=True)
                (cdir / f"{chash}.cutout.png").unlink(missing_ok=True)
                meta_path.unlink(missing_ok=True)
        except Exception:
            pass
    return {"ok": True, "was_active": was_active}


def _find_all_sfx_files() -> dict[str, list[Path]]:
    """返回 {文件名: [Path, ...]}，用于全局检测与清理重名音效。"""
    audio_extensions = (".wav", ".mp3", ".flac", ".m4a", ".ogg", ".aac")
    found: dict[str, list[Path]] = {}
    if not SCENE_AUDIO_DIR.is_dir():
        return found
    for f in SCENE_AUDIO_DIR.rglob("*"):
        if f.is_file() and f.suffix.lower() in audio_extensions:
            found.setdefault(f.name, []).append(f)
    return found


@app.post("/pack/export-assets")
def export_pack_assets(payload: dict) -> dict:
    inc_voices = bool(payload.get("include_voices", False))
    inc_portraits = bool(payload.get("include_portraits", False))
    inc_sfx = bool(payload.get("include_sfx", False))
    sfx_scope = (payload.get("sfx_scope") or "intimate").strip()  # 'intimate' | 'all'

    voices_out: list[dict] = []
    if inc_voices and VOICES_DIR.is_dir():
        for wf in sorted(VOICES_DIR.glob("*.wav")):
            stem = wf.stem
            item = {
                "filename": wf.name,
                "wav_b64": base64.b64encode(wf.read_bytes()).decode("ascii"),
                "meta_json": None,
                "avatar_b64": "",
                "avatar_ext": "",
            }
            mf = VOICES_DIR / f"{stem}.json"
            if mf.is_file():
                try:
                    item["meta_json"] = json.loads(mf.read_text(encoding="utf-8"))
                except Exception:
                    pass
            for ext in (".png", ".jpg", ".jpeg", ".webp"):
                af = VOICES_DIR / f"{stem}{ext}"
                if af.is_file():
                    item["avatar_b64"] = base64.b64encode(af.read_bytes()).decode("ascii")
                    item["avatar_ext"] = ext
                    break
            voices_out.append(item)

    portraits_out: list[dict] = []
    if inc_portraits and PORTRAITS_DIR.is_dir():
        for cdir in sorted(PORTRAITS_DIR.iterdir()):
            if not cdir.is_dir():
                continue
            for mf in sorted(cdir.glob("*.json")):
                chash = mf.stem
                orig = cdir / f"{chash}.png"
                if not orig.is_file():
                    continue
                try:
                    meta = json.loads(mf.read_text(encoding="utf-8"))
                except Exception:
                    meta = {}
                cut = cdir / f"{chash}.cutout.png"
                hist_items = []
                hdir = cdir / f"{chash}_history"
                if hdir.is_dir():
                    for hp in sorted(hdir.glob("*.png")):
                        if hp.name.endswith(".cutout.png"):
                            continue
                        ver_id = hp.stem
                        hcut = hdir / f"{ver_id}.cutout.png"
                        hist_items.append({
                            "version_id": ver_id,
                            "original_b64": base64.b64encode(hp.read_bytes()).decode("ascii"),
                            "cutout_b64": base64.b64encode(hcut.read_bytes()).decode("ascii") if hcut.is_file() else "",
                        })
                portraits_out.append({
                    "card_id": cdir.name,
                    "char_name": meta.get("char_name", ""),
                    "char_key": chash,
                    "meta_json": meta,
                    "original_b64": base64.b64encode(orig.read_bytes()).decode("ascii"),
                    "cutout_b64": base64.b64encode(cut.read_bytes()).decode("ascii") if cut.is_file() else "",
                    "history": hist_items,
                })

    sfx_out: list[dict] = []
    if inc_sfx and SCENE_AUDIO_DIR.is_dir():
        audio_extensions = (".wav", ".mp3", ".flac", ".m4a", ".ogg", ".aac")
        for f in sorted(SCENE_AUDIO_DIR.rglob("*"), key=lambda p: p.as_posix()):
            if not f.is_file() or f.suffix.lower() not in audio_extensions:
                continue
            rel = f.relative_to(SCENE_AUDIO_DIR).as_posix()
            parts = rel.split("/")
            if sfx_scope == "intimate" and "亲密" not in parts:
                continue
            sfx_out.append({
                "rel_path": rel,
                "filename": f.name,
                "audio_b64": base64.b64encode(f.read_bytes()).decode("ascii"),
            })

    return {"ok": True, "voices": voices_out, "portraits": portraits_out, "sfx": sfx_out}


@app.post("/pack/check-conflicts")
def check_pack_conflicts(payload: dict) -> dict:
    sfx_names = [str(x or "").strip() for x in (payload.get("sfx_names") or []) if str(x or "").strip()]
    voice_names = [str(x or "").strip() for x in (payload.get("voice_filenames") or []) if str(x or "").strip()]
    portrait_keys = payload.get("portrait_keys") or []

    all_sfx = _find_all_sfx_files()
    sfx_conflicts = []
    for name in sfx_names:
        if name in all_sfx:
            existing_rels = [p.relative_to(SCENE_AUDIO_DIR).as_posix() for p in all_sfx[name]]
            sfx_conflicts.append({"name": name, "existing": existing_rels})

    voice_conflicts = []
    if VOICES_DIR.is_dir():
        for vf in voice_names:
            safe_vf = Path(vf).name
            if (VOICES_DIR / safe_vf).is_file():
                voice_conflicts.append({"name": safe_vf})

    portrait_conflicts = []
    for pk in portrait_keys:
        cid = str((pk or {}).get("card_id") or "default")
        cname = str((pk or {}).get("char_name") or "")
        if not cname:
            continue
        cdir, chash = _safe_portrait_key(cid, cname)
        if (cdir / f"{chash}.png").is_file():
            portrait_conflicts.append({"card_id": cid, "char_name": cname})

    return {
        "ok": True,
        "sfx_conflicts": sfx_conflicts,
        "voice_conflicts": voice_conflicts,
        "portrait_conflicts": portrait_conflicts,
    }


@app.post("/pack/import-assets")
def import_pack_assets(payload: dict) -> dict:
    voices = payload.get("voices") or []
    portraits = payload.get("portraits") or []
    sfx = payload.get("sfx") or []
    default_mode = (payload.get("conflict_mode") or "skip").strip()  # 'overwrite' | 'skip'
    decisions = payload.get("item_decisions") or {}

    imported = {"voices": 0, "portraits": 0, "sfx": 0}
    skipped = {"voices": 0, "portraits": 0, "sfx": 0}

    # 1. Import voices
    VOICES_DIR.mkdir(parents=True, exist_ok=True)
    for v in voices:
        fname = Path(str(v.get("filename") or "")).name
        wav_b64 = v.get("wav_b64") or ""
        if not fname or not wav_b64:
            continue
        target = VOICES_DIR / fname
        dec = decisions.get(f"voice:{fname}", default_mode)
        if target.is_file() and dec == "skip":
            skipped["voices"] += 1
            continue
        target.write_bytes(base64.b64decode(wav_b64))
        stem = target.stem
        if isinstance(v.get("meta_json"), dict):
            (VOICES_DIR / f"{stem}.json").write_text(json.dumps(v["meta_json"], ensure_ascii=False, indent=2), encoding="utf-8")
        if v.get("avatar_b64"):
            ext = v.get("avatar_ext") or ".png"
            if ext not in (".png", ".jpg", ".jpeg", ".webp"):
                ext = ".png"
            (VOICES_DIR / f"{stem}{ext}").write_bytes(base64.b64decode(v["avatar_b64"]))
        imported["voices"] += 1

    # 2. Import portraits
    for p in portraits:
        cid = str(p.get("card_id") or "default")
        cname = str(p.get("char_name") or "").strip()
        orig_b64 = p.get("original_b64") or ""
        if not cname or not orig_b64:
            continue
        cdir, chash = _safe_portrait_key(cid, cname)
        orig_path = cdir / f"{chash}.png"
        dec = decisions.get(f"portrait:{cid}:{cname}", default_mode)
        if orig_path.is_file() and dec == "skip":
            skipped["portraits"] += 1
            continue
        orig_path.write_bytes(base64.b64decode(orig_b64))
        cut_path = cdir / f"{chash}.cutout.png"
        if p.get("cutout_b64"):
            cut_path.write_bytes(base64.b64decode(p["cutout_b64"]))
        elif cut_path.is_file():
            cut_path.unlink(missing_ok=True)
        meta = p.get("meta_json") if isinstance(p.get("meta_json"), dict) else {"char_name": cname, "updated_at": int(time.time())}
        (cdir / f"{chash}.json").write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
        hist = p.get("history") or []
        if hist:
            hdir = cdir / f"{chash}_history"
            hdir.mkdir(parents=True, exist_ok=True)
            for h in hist:
                ver_id = "".join(ch if ch.isalnum() or ch in "-_" else "_" for ch in str(h.get("version_id") or ""))[:80]
                if not ver_id or not h.get("original_b64"):
                    continue
                (hdir / f"{ver_id}.png").write_bytes(base64.b64decode(h["original_b64"]))
                if h.get("cutout_b64"):
                    (hdir / f"{ver_id}.cutout.png").write_bytes(base64.b64decode(h["cutout_b64"]))
        imported["portraits"] += 1

    # 3. Import SFX (enforce global unique filename across all pjy/ folders)
    all_sfx = _find_all_sfx_files()
    for s in sfx:
        fname = Path(str(s.get("filename") or "")).name
        rel_raw = str(s.get("rel_path") or "").replace("\\", "/").strip("/")
        audio_b64 = s.get("audio_b64") or ""
        if not fname or not audio_b64:
            continue
        dec = decisions.get(f"sfx:{fname}", default_mode)
        existing = all_sfx.get(fname, [])
        if existing and dec == "skip":
            skipped["sfx"] += 1
            continue
        for old_p in existing:
            old_p.unlink(missing_ok=True)
        rel_parts = [pt for pt in rel_raw.split("/") if pt and pt not in (".", "..")]
        target = (SCENE_AUDIO_DIR / "/".join(rel_parts)) if rel_parts else (SCENE_AUDIO_DIR / AMBIENT_SUBDIR / "亲密" / fname)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(base64.b64decode(audio_b64))
        all_sfx[fname] = [target]
        imported["sfx"] += 1

    return {"ok": True, "imported": imported, "skipped": skipped}


# ==================== 分类立绘库 & Bangumi 智能采集 ====================
PORTRAIT_LIB_DIR = DATA_DIR / "portrait_library"
_BGM_HEADERS = {"User-Agent": "MoonVoice/1.0 (https://github.com/shuoshuo1234/st-moonvoice-tts)"}


def _safe_lib_folder(name: str) -> str:
    cleaned = re.sub(r'[\\/:*?"<>|\x00-\x1f]+', "_", (name or "默认分类").strip()).strip(". ")
    return cleaned[:48] or "默认分类"


def _lib_char_key(char_name: str) -> str:
    return hashlib.sha1((char_name or "char").strip().encode("utf-8")).hexdigest()[:16]


def _normalize_portrait_3_4(raw_bytes: bytes) -> bytes:
    """裁掉过大空白边缘（放大主体），再在窄边直接补纯白/背景色成标准 3:4 比例。"""
    from PIL import Image  # type: ignore

    with Image.open(io.BytesIO(raw_bytes)) as im:
        if im.mode in ("RGBA", "LA") or ("transparency" in im.info):
            rgba = im.convert("RGBA")
            bg_canvas = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
            img = Image.alpha_composite(bg_canvas, rgba).convert("RGB")
        else:
            img = im.convert("RGB")

    w, h = img.size
    if w < 16 or h < 16:
        return raw_bytes

    px = img.load()
    corners = []
    for cx, cy in ((0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)):
        corners.append(px[cx, cy])
    bg_r = sum(c[0] for c in corners) // 4
    bg_g = sum(c[1] for c in corners) // 4
    bg_b = sum(c[2] for c in corners) // 4
    if bg_r >= 242 and bg_g >= 242 and bg_b >= 242:
        bg_color = (255, 255, 255)
    else:
        bg_color = (bg_r, bg_g, bg_b)

    # 扫描非背景包围盒，防止主体太小、白边过大
    step = max(1, min(w, h) // 256)
    min_x, min_y, max_x, max_y = w, h, -1, -1
    for y in range(0, h, step):
        for x in range(0, w, step):
            r, g, b = px[x, y]
            if abs(r - bg_color[0]) + abs(g - bg_color[1]) + abs(b - bg_color[2]) > 42:
                if x < min_x: min_x = x
                if y < min_y: min_y = y
                if x > max_x: max_x = x
                if y > max_y: max_y = y

    if max_x > min_x and max_y > min_y:
        bw = max_x - min_x + 1
        bh = max_y - min_y + 1
        if bw < w * 0.78 or bh < h * 0.85:
            pad_x = max(4, int(bw * 0.03))
            pad_y = max(4, int(bh * 0.03))
            img = img.crop((max(0, min_x - pad_x), max(0, min_y - pad_y), min(w, max_x + pad_x + 1), min(h, max_y + pad_y + 1)))

    cw, ch = img.size
    target_ratio = 3.0 / 4.0
    cur_ratio = cw / max(1, ch)
    if cur_ratio < target_ratio:
        new_w = int(round(ch * target_ratio))
        new_h = ch
    elif cur_ratio > target_ratio:
        new_w = cw
        new_h = int(round(cw / target_ratio))
    else:
        new_w, new_h = cw, ch

    if new_w != cw or new_h != ch:
        canvas = Image.new("RGB", (new_w, new_h), bg_color)
        canvas.paste(img, ((new_w - cw) // 2, (new_h - ch) // 2))
        img = canvas

    if img.height > 1024 or img.height < 512:
        img = img.resize((768, 1024), Image.Resampling.LANCZOS)

    out = io.BytesIO()
    img.save(out, format="PNG")
    return out.getvalue()


def _score_portrait_candidate(raw_bytes: bytes) -> tuple[float, float]:
    """返回 (white_bg_score, promo_score)，用于自动区分白底立绘与宣传展示图。"""
    from PIL import Image  # type: ignore

    with Image.open(io.BytesIO(raw_bytes)) as im:
        img = im.convert("RGB")
        w, h = img.size
        small = img.resize((64, 64), Image.Resampling.BILINEAR)
        px = small.load()

    border_white = 0
    border_total = 0
    vivid_cnt = 0
    total = 64 * 64
    for y in range(64):
        for x in range(64):
            r, g, b = px[x, y]
            is_border = x < 4 or x >= 60 or y < 4 or y >= 60
            if is_border:
                border_total += 1
                if r >= 235 and g >= 235 and b >= 235:
                    border_white += 1
            if max(r, g, b) - min(r, g, b) > 35:
                vivid_cnt += 1

    white_ratio = border_white / max(1, border_total)
    aspect_bonus = 0.18 if h >= w else -0.10
    white_score = white_ratio + aspect_bonus
    promo_score = (1.0 - white_ratio) * 0.65 + (vivid_cnt / total) * 0.35
    return white_score, promo_score


def _bgm_json(url: str, method: str = "GET", json_body: dict | None = None) -> dict | list:
    import gzip

    data = json.dumps(json_body).encode("utf-8") if json_body is not None else None
    headers = dict(_BGM_HEADERS)
    headers["Accept"] = "application/json"
    headers["Accept-Encoding"] = "gzip"
    if json_body is not None:
        headers["Content-Type"] = "application/json"

    last_exc: Exception | None = None
    for _attempt in range(2):
        try:
            req = urllib.request.Request(url, data=data, headers=headers, method=method)
            with urllib.request.urlopen(req, timeout=30.0) as resp:
                raw = resp.read()
                if (resp.headers.get("Content-Encoding") or "").lower() == "gzip" or raw[:2] == b"\x1f\x8b":
                    raw = gzip.decompress(raw)
                return json.loads(raw.decode("utf-8"))
        except Exception as exc:
            last_exc = exc
            time.sleep(0.6)
    assert last_exc is not None
    raise last_exc


def _bgm_download_bytes(url: str) -> bytes:
    req = urllib.request.Request(url, headers=_BGM_HEADERS, method="GET")
    with urllib.request.urlopen(req, timeout=25.0) as resp:
        return resp.read()


def _normalize_bgm_url(u: str) -> str:
    s = str(u or "").strip()
    if not s:
        return ""
    if s.startswith("//"):
        s = "https:" + s
    s = re.sub(r"/r/\d+/", "/", s)
    s = re.sub(r"/pic/crt/[mcs]/", "/pic/crt/l/", s)
    s = re.sub(r"/pic/photos/character/[mcs]/", "/pic/photos/character/l/", s)
    return s


def _bgm_fetch_album_urls(char_id: int | str) -> list[str]:
    try:
        cid = str(char_id).strip()
        req = urllib.request.Request(f"https://bangumi.tv/character/{cid}", headers=_BGM_HEADERS, method="GET")
        with urllib.request.urlopen(req, timeout=15.0) as resp:
            html = resp.read().decode("utf-8", errors="ignore")
        # 严格截断在「关联角色」之前，绝不把关联角色（如无限等）的图混入当前角色
        cut = html.find("关联角色")
        head = html[:cut] if cut != -1 else html
        raw_urls = re.findall(
            rf"(?:https?:)?//lain\.bgm\.tv/(?:r/\d+/)?pic/(?:crt/[lmcs]|photos/character/[lmcs])/[0-9a-f/]+/{re.escape(cid)}_[a-zA-Z0-9_.-]+\.(?:jpg|jpeg|png|webp)",
            head,
            flags=re.IGNORECASE,
        )
        seen: list[str] = []
        for u in raw_urls:
            full = _normalize_bgm_url(u)
            if full and full not in seen:
                seen.append(full)
            if len(seen) >= 12:
                break
        return seen
    except Exception:
        return []


_SCATTERED_TEMP_FOLDERS = ("Bangumi采集", "番薯采集", "默认分类")
_SCATTERED_ORPHAN_MAX = 2
_SCATTERED_HINTS_FILE = ".scattered_hints.json"


def _strip_series_suffix(name: str) -> str:
    """剥离多季/剧场版/外传等后缀，便于将续作与剧场版自动归入同一大系列。"""
    s = (name or "").strip()
    if not s:
        return ""
    s = re.sub(r"^(?:剧场版|电影版|动画电影)\s*[·：:「『\s]*", "", s)
    s = re.sub(r"[」』]\s*$", "", s)
    patterns = [
        r"\s*(?:第[一二三四五六七八九十百\d]+[季期部篇话卷]).*$",
        r"\s*(?:Season|Part|Cour|S)\s*\d+.*$",
        r"\s*(?:剧场版|电影版|总集篇|完结篇|前篇|后篇|上篇|下篇|特别篇|番外篇|外传|OVA|OAD|SP|Movie).*$",
        r"\s+(?:II|III|IV|V|VI|2|3|4|5|6)$",
    ]
    for pat in patterns:
        cleaned = re.sub(pat, "", s, flags=re.IGNORECASE).strip(" ·：:-—_~()（）【】")
        if len(cleaned) >= 2:
            s = cleaned
    return _safe_lib_folder(s) if s else ""


def _collect_existing_lib_index() -> tuple[dict[str, dict], dict[str, int]]:
    """返回 (角色索引表, 分类角色数量表)，用于精准去重、多季认亲与零散角色识别。"""
    id_map: dict[str, dict] = {}
    folder_counts: dict[str, int] = {}
    if not PORTRAIT_LIB_DIR.is_dir():
        return id_map, folder_counts

    folder_entries: list[tuple[str, list[tuple[str, dict]]]] = []
    for fdir in sorted(PORTRAIT_LIB_DIR.iterdir()):
        if not fdir.is_dir():
            continue
        chars: list[tuple[str, dict]] = []
        for cdir in fdir.iterdir():
            mf = cdir / "meta.json"
            if not cdir.is_dir() or not mf.is_file():
                continue
            try:
                m = json.loads(mf.read_text(encoding="utf-8"))
                chars.append((cdir.name, m))
            except Exception:
                continue
        folder_counts[fdir.name] = len(chars)
        folder_entries.append((fdir.name, chars))

    for fname, chars in folder_entries:
        cnt = folder_counts.get(fname, 0)
        is_scattered = (fname in _SCATTERED_TEMP_FOLDERS) or (cnt <= _SCATTERED_ORPHAN_MAX)
        for ckey, m in chars:
            bid = m.get("bangumi_id")
            rec = {
                "folder_name": fname,
                "char_key": ckey,
                "char_name": str(m.get("char_name") or ckey),
                "bangumi_id": bid,
                "folder_count": cnt,
                "is_scattered": is_scattered,
            }
            if bid is not None and f"id:{bid}" not in id_map:
                id_map[f"id:{bid}"] = rec
            if f"key:{ckey}" not in id_map:
                id_map[f"key:{ckey}"] = rec
    return id_map, folder_counts


def _is_folder_scattered(folder_name: str, folder_counts: dict[str, int]) -> bool:
    return (folder_name in _SCATTERED_TEMP_FOLDERS) or (folder_counts.get(folder_name, 0) <= _SCATTERED_ORPHAN_MAX)


def _match_existing_lib_folder(
    work_name: str,
    candidate_names: list[str] | None = None,
    overlap_folders: list[str] | None = None,
    folder_counts: dict[str, int] | None = None,
) -> str:
    counts = folder_counts if folder_counts is not None else _collect_existing_lib_index()[1]

    # 1. 优先通过重合角色反向认亲到已有主系列（排除临时盒；正式系列 >=3 人优先于孤儿夹）
    if overlap_folders:
        tally: dict[str, int] = {}
        for fn in overlap_folders:
            if not fn or fn in _SCATTERED_TEMP_FOLDERS:
                continue
            tally[fn] = tally.get(fn, 0) + 1
        if tally:
            best_folder = max(
                tally.keys(),
                key=lambda fn: (
                    1 if counts.get(fn, 0) > _SCATTERED_ORPHAN_MAX else 0,
                    tally[fn],
                    counts.get(fn, 0),
                ),
            )
            return best_folder

    clean = _safe_lib_folder(work_name) if work_name else ""
    raw_cands = [clean] + [_safe_lib_folder(x) for x in (candidate_names or []) if x]
    cands: list[str] = []
    for c in raw_cands:
        if c and c not in cands:
            cands.append(c)
        base = _strip_series_suffix(c)
        if base and base not in cands:
            cands.append(base)

    if PORTRAIT_LIB_DIR.is_dir() and cands:
        existing = [
            d.name for d in sorted(PORTRAIT_LIB_DIR.iterdir())
            if d.is_dir() and d.name not in _SCATTERED_TEMP_FOLDERS
        ]
        # 优先匹配正式系列
        existing.sort(key=lambda fn: (0 if counts.get(fn, 0) > _SCATTERED_ORPHAN_MAX else 1, -counts.get(fn, 0), fn))
        for c in cands:
            if c in existing:
                return c
        for c in cands:
            for ex in existing:
                ex_base = _strip_series_suffix(ex)
                if ex.startswith(c) or c.startswith(ex) or (ex_base and (ex_base == c or ex_base.startswith(c) or c.startswith(ex_base))):
                    return ex
    return clean or "番薯采集"


def _load_folder_scattered_hints(folder_name: str) -> list[dict]:
    fname = _safe_lib_folder(folder_name)
    fdir = PORTRAIT_LIB_DIR / fname
    hfile = fdir / _SCATTERED_HINTS_FILE
    if not hfile.is_file():
        return []
    try:
        raw = json.loads(hfile.read_text(encoding="utf-8"))
        if not isinstance(raw, list):
            return []
    except Exception:
        return []

    _, folder_counts = _collect_existing_lib_index()
    valid: list[dict] = []
    seen: set[str] = set()
    for it in raw:
        if not isinstance(it, dict):
            continue
        from_folder = _safe_lib_folder(str(it.get("from_folder") or ""))
        ckey = str(it.get("char_key") or "").strip()
        if not from_folder or not ckey or from_folder == fname:
            continue
        uniq = f"{from_folder}/{ckey}"
        if uniq in seen:
            continue
        src_dir = PORTRAIT_LIB_DIR / from_folder / ckey
        dst_dir = fdir / ckey
        if not (src_dir / "meta.json").is_file() or (dst_dir / "meta.json").is_file():
            continue
        # 严格校验来源仍属于零散分类（绝不从 3 人及以上正式系列偷人）
        if not _is_folder_scattered(from_folder, folder_counts):
            continue
        seen.add(uniq)
        cname = str(it.get("char_name") or "").strip()
        if not cname:
            try:
                m = json.loads((src_dir / "meta.json").read_text(encoding="utf-8"))
                cname = str(m.get("char_name") or ckey)
            except Exception:
                cname = ckey
        valid.append({
            "char_key": ckey,
            "char_name": cname,
            "from_folder": from_folder,
            "from_folder_count": folder_counts.get(from_folder, 0),
            "image_url": str(it.get("image_url") or ""),
        })

    if len(valid) != len(raw):
        _save_folder_scattered_hints(fname, valid)
    return valid


def _save_folder_scattered_hints(folder_name: str, hints: list[dict]) -> None:
    fname = _safe_lib_folder(folder_name)
    fdir = PORTRAIT_LIB_DIR / fname
    hfile = fdir / _SCATTERED_HINTS_FILE
    if not hints:
        hfile.unlink(missing_ok=True)
        return
    fdir.mkdir(parents=True, exist_ok=True)
    hfile.write_text(json.dumps(hints, ensure_ascii=False, indent=2), encoding="utf-8")


@app.post("/library/bangumi/inspect")
def bgm_inspect(payload: dict) -> dict:
    q = (payload.get("query_or_url") or "").strip()
    if not q:
        raise HTTPException(status_code=400, detail="请输入 Bangumi 链接或作品关键词")

    m_sub = re.search(r"(?:bangumi\.tv|bgm\.tv|chii\.in)/subject/(\d+)", q)
    if m_sub:
        sid = m_sub.group(1)
        try:
            sub = _bgm_json(f"https://api.bgm.tv/v0/subjects/{sid}")
            chars = _bgm_json(f"https://api.bgm.tv/v0/subjects/{sid}/characters")
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"获取 Bangumi 作品信息失败: {exc}") from exc
        raw_cn = (sub.get("name_cn") or "").strip() if isinstance(sub, dict) else ""
        raw_orig = (sub.get("name") or "").strip() if isinstance(sub, dict) else ""
        raw_folder = raw_cn or raw_orig or f"subject_{sid}"
        existing_map, folder_counts = _collect_existing_lib_index()
        char_list = chars if isinstance(chars, list) else []

        overlap_folders: list[str] = []
        for c in char_list:
            cname_tmp = (c.get("name") or "").strip()
            cid_tmp = c.get("id")
            ex = existing_map.get(f"id:{cid_tmp}") or existing_map.get(f"key:{_lib_char_key(cname_tmp)}")
            if ex and ex["folder_name"] not in _SCATTERED_TEMP_FOLDERS:
                overlap_folders.append(ex["folder_name"])

        folder_name = _match_existing_lib_folder(
            raw_folder,
            [raw_orig] if raw_orig else [],
            overlap_folders=overlap_folders,
            folder_counts=folder_counts,
        )

        subject_options: list[dict[str, str]] = []
        seen_opts: set[str] = set()
        def _add_opt(fn: str, label: str) -> None:
            safe_fn = _safe_lib_folder(fn)
            if safe_fn and safe_fn not in seen_opts:
                seen_opts.add(safe_fn)
                subject_options.append({"folder_name": safe_fn, "label": label})

        if folder_name:
            is_existing = folder_counts.get(folder_name, 0) > 0
            _add_opt(folder_name, f"[已有系列] {folder_name}" if is_existing else folder_name)
        base_series = _strip_series_suffix(raw_folder)
        if base_series:
            _add_opt(base_series, f"[系列名] {base_series}")
        if raw_folder:
            _add_opt(raw_folder, raw_folder)
        if raw_orig and raw_orig != raw_folder:
            _add_opt(raw_orig, f"[原名] {raw_orig}")

        items = []
        scattered_candidates = []
        for c in char_list:
            imgs = c.get("images") or {}
            img_url = imgs.get("large") or imgs.get("medium") or imgs.get("grid") or ""
            cname = (c.get("name") or "").strip()
            cid_val = c.get("id")
            ex = existing_map.get(f"id:{cid_val}") or existing_map.get(f"key:{_lib_char_key(cname)}")
            in_folder = ex["folder_name"] if ex else ""
            in_scattered = bool(ex and ex["is_scattered"] and in_folder != folder_name)
            items.append({
                "char_id": cid_val,
                "char_name": cname,
                "role_name": c.get("relation") or "",
                "image_url": img_url,
                "already_in_folder": in_folder,
                "already_char_key": ex["char_key"] if ex else "",
                "already_in_scattered": in_scattered,
                "already_folder_count": ex["folder_count"] if ex else 0,
            })
            if in_scattered and ex:
                scattered_candidates.append({
                    "char_id": cid_val,
                    "char_key": ex["char_key"],
                    "char_name": ex["char_name"] or cname,
                    "from_folder": in_folder,
                    "from_folder_count": ex["folder_count"],
                    "image_url": img_url,
                })
        return {
            "ok": True,
            "mode": "subject",
            "subject_id": sid,
            "subject_name": raw_folder,
            "folder_name": folder_name,
            "subject_options": subject_options[:10],
            "items": items,
            "scattered_candidates": scattered_candidates,
        }

    m_char = re.search(r"(?:bangumi\.tv|bgm\.tv|chii\.in)/character/(\d+)", q)
    if m_char:
        cid = m_char.group(1)
        try:
            c = _bgm_json(f"https://api.bgm.tv/v0/characters/{cid}")
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"获取 Bangumi 角色信息失败: {exc}") from exc
        subject_names: list[str] = []
        subject_options: list[dict[str, str]] = []
        seen_opt_folders: set[str] = set()
        type_labels = {1: "书籍", 2: "动画", 3: "音乐", 4: "游戏", 6: "三次元"}
        try:
            subs = _bgm_json(f"https://api.bgm.tv/v0/characters/{cid}/subjects")
            if isinstance(subs, list):
                staff_rank = {"主角": 0, "配角": 1, "客串": 2}
                subs_sorted = sorted(subs, key=lambda x: (staff_rank.get(str(x.get("staff") or ""), 3), 0 if x.get("type") == 2 else 1))
                for sb in subs_sorted:
                    wn = _safe_lib_folder((sb.get("name_cn") or sb.get("name") or "").strip())
                    raw_orig = _safe_lib_folder((sb.get("name") or "").strip())
                    tlabel = type_labels.get(sb.get("type"), "作品")
                    if wn and wn not in subject_names:
                        subject_names.append(wn)
                    if wn and wn not in seen_opt_folders:
                        seen_opt_folders.add(wn)
                        subject_options.append({"folder_name": wn, "label": f"[{tlabel}] {wn}"})
                    if raw_orig and raw_orig != wn and raw_orig not in seen_opt_folders:
                        seen_opt_folders.add(raw_orig)
                        subject_options.append({"folder_name": raw_orig, "label": f"[{tlabel}·原名] {raw_orig}"})
        except Exception:
            pass
        existing_map, folder_counts = _collect_existing_lib_index()
        folder_name = _match_existing_lib_folder(
            subject_names[0] if subject_names else "",
            subject_names,
            folder_counts=folder_counts,
        )
        if folder_name and folder_name not in seen_opt_folders:
            subject_options.insert(0, {"folder_name": folder_name, "label": f"[已有系列] {folder_name}"})
        imgs = (c.get("images") or {}) if isinstance(c, dict) else {}
        img_url = imgs.get("large") or imgs.get("medium") or ""
        album = _bgm_fetch_album_urls(cid)
        if img_url and img_url not in album:
            album.insert(0, img_url)
        cname = (c.get("name") or "").strip()
        ex = existing_map.get(f"id:{c.get('id')}") or existing_map.get(f"key:{_lib_char_key(cname)}")
        in_folder = ex["folder_name"] if ex else ""
        in_scattered = bool(ex and ex["is_scattered"] and in_folder != folder_name)
        return {
            "ok": True,
            "mode": "character",
            "folder_name": folder_name,
            "subject_names": subject_names[:6],
            "subject_options": subject_options[:10],
            "items": [{
                "char_id": c.get("id"),
                "char_name": cname,
                "role_name": "单角色",
                "image_url": img_url or (album[0] if album else ""),
                "album_urls": album,
                "already_in_folder": in_folder,
                "already_char_key": ex["char_key"] if ex else "",
                "already_in_scattered": in_scattered,
                "already_folder_count": ex["folder_count"] if ex else 0,
            }],
            "scattered_candidates": ([{
                "char_id": c.get("id"),
                "char_key": ex["char_key"],
                "char_name": ex["char_name"] or cname,
                "from_folder": in_folder,
                "from_folder_count": ex["folder_count"],
                "image_url": img_url or (album[0] if album else ""),
            }] if (in_scattered and ex) else []),
        }

    try:
        res = _bgm_json("https://api.bgm.tv/v0/search/subjects?limit=12", method="POST", json_body={"keyword": q, "filter": {"type": [2, 1, 4]}})
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"搜索 Bangumi 失败: {exc}") from exc
    subjects = []
    for s in (res.get("data") or [] if isinstance(res, dict) else []):
        imgs = s.get("images") or {}
        subjects.append({
            "id": s.get("id"),
            "name": s.get("name") or "",
            "name_cn": s.get("name_cn") or s.get("name") or "",
            "image_url": imgs.get("medium") or imgs.get("common") or "",
        })
    return {"ok": True, "mode": "search", "subjects": subjects}


_BGM_JOB_LOCK = threading.Lock()
_BGM_JOB: dict = {
    "running": False,
    "cancelled": False,
    "folder_name": "",
    "total": 0,
    "done": 0,
    "saved": 0,
    "current_char": "",
    "error": "",
}


def _import_single_bgm_item(fdir: Path, it: dict, auto_matting: bool, normalize_3_4: bool) -> bool:
    cname = str(it.get("char_name") or "").strip()
    cid = it.get("char_id")
    main_url = str(it.get("image_url") or "").strip()
    if not cname:
        return False

    ckey = _lib_char_key(cname)
    cdir = fdir / ckey
    # 1. 如果目标系列文件夹中已存在该角色，直接跳过重复下载
    if (cdir / "meta.json").is_file():
        return True

    # 2. 若已在其他分类存在相同 bangumi_id 或 ckey，不再暗箱移动抢人，直接跳过重复下载（改由用户显式整理）
    if PORTRAIT_LIB_DIR.is_dir():
        for other_f in PORTRAIT_LIB_DIR.iterdir():
            if not other_f.is_dir() or other_f == fdir:
                continue
            for other_c in other_f.iterdir():
                mf = other_c / "meta.json"
                if not other_c.is_dir() or not mf.is_file():
                    continue
                try:
                    ometa = json.loads(mf.read_text(encoding="utf-8"))
                    same_id = cid is not None and ometa.get("bangumi_id") is not None and str(ometa.get("bangumi_id")) == str(cid)
                    same_key = other_c.name == ckey
                    if same_id or same_key:
                        return True
                except Exception:
                    continue

    urls: list[str] = []
    norm_main = _normalize_bgm_url(main_url)
    if norm_main:
        urls.append(norm_main)
    if cid:
        for au in _bgm_fetch_album_urls(cid):
            if au not in urls:
                urls.append(au)
            if len(urls) >= 10:
                break
    if not urls:
        return False

    downloaded: list[tuple[str, bytes, float, float]] = []
    seen_hashes: set[str] = set()
    for u in urls:
        try:
            raw = _bgm_download_bytes(u)
            digest = hashlib.sha256(raw).hexdigest()
            if digest in seen_hashes:
                continue
            seen_hashes.add(digest)
            ws, ps = _score_portrait_candidate(raw)
            downloaded.append((u, raw, ws, ps))
        except Exception:
            continue
    if not downloaded:
        return False

    best_white_idx = max(range(len(downloaded)), key=lambda i: downloaded[i][2])
    best_white = downloaded[best_white_idx]
    best_promo = max(downloaded, key=lambda x: x[3])
    cdir.mkdir(parents=True, exist_ok=True)

    # 保存全部相册候选图（用于图库切换大图展示及手动改选白底）
    album_ids: list[str] = []
    for idx, (_u, raw, _ws, _ps) in enumerate(downloaded):
        aid = f"album_{idx}"
        (cdir / f"{aid}.png").write_bytes(raw)
        album_ids.append(aid)

    # 自动保存封面宣传图与 3:4 白底立绘
    (cdir / "promo.png").write_bytes(best_promo[1])
    stand_bytes = _normalize_portrait_3_4(best_white[1]) if normalize_3_4 else best_white[1]
    stand_id = f"bgm_{int(time.time() * 1000)}_{uuid.uuid4().hex[:5]}"
    (cdir / f"{stand_id}.png").write_bytes(stand_bytes)
    if auto_matting:
        try:
            (cdir / f"{stand_id}.cutout.png").write_bytes(_run_cpu_matting(stand_bytes))
        except Exception:
            pass

    meta_path = cdir / "meta.json"
    meta = {
        "char_name": cname,
        "bangumi_id": cid,
        "active_stand": stand_id,
        "stands": [stand_id],
        "albums": album_ids,
        "album_stands": {f"album_{best_white_idx}": stand_id},
        "updated_at": int(time.time()),
    }
    if meta_path.is_file():
        try:
            old = json.loads(meta_path.read_text(encoding="utf-8"))
            old_stands = old.get("stands") if isinstance(old.get("stands"), list) else []
            meta["stands"] = [stand_id] + [s for s in old_stands if s != stand_id]
        except Exception:
            pass
    meta_path.write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
    return True


@app.post("/library/bangumi/import_start")
def bgm_import_start(payload: dict) -> dict:
    with _BGM_JOB_LOCK:
        if _BGM_JOB.get("running"):
            return {"ok": True, "already_running": True, "job": dict(_BGM_JOB)}
        folder = _safe_lib_folder(payload.get("folder_name") or "Bangumi采集")
        items = list(payload.get("items") or [])
        scattered_in = list(payload.get("scattered_candidates") or [])
        auto_matting = bool(payload.get("auto_matting", True))
        normalize_3_4 = bool(payload.get("normalize_3_4", True))
        if scattered_in:
            existing_hints = _load_folder_scattered_hints(folder)
            seen_keys = {f"{h.get('from_folder')}/{h.get('char_key')}" for h in existing_hints}
            for sc in scattered_in:
                if not isinstance(sc, dict):
                    continue
                ff = _safe_lib_folder(str(sc.get("from_folder") or ""))
                ck = str(sc.get("char_key") or "").strip()
                if not ff or not ck or ff == folder:
                    continue
                k = f"{ff}/{ck}"
                if k not in seen_keys:
                    seen_keys.add(k)
                    existing_hints.append({
                        "char_key": ck,
                        "char_name": str(sc.get("char_name") or ck),
                        "from_folder": ff,
                        "image_url": str(sc.get("image_url") or ""),
                    })
            _save_folder_scattered_hints(folder, existing_hints)
        _BGM_JOB.update({
            "running": True,
            "cancelled": False,
            "folder_name": folder,
            "total": len(items),
            "done": 0,
            "saved": 0,
            "current_char": "",
            "error": "",
        })

    def _worker() -> None:
        fdir = PORTRAIT_LIB_DIR / folder
        fdir.mkdir(parents=True, exist_ok=True)
        try:
            for it in items:
                with _BGM_JOB_LOCK:
                    if _BGM_JOB.get("cancelled"):
                        break
                    _BGM_JOB["current_char"] = str(it.get("char_name") or "")
                ok = False
                try:
                    ok = _import_single_bgm_item(fdir, it, auto_matting, normalize_3_4)
                except Exception:
                    ok = False
                with _BGM_JOB_LOCK:
                    _BGM_JOB["done"] += 1
                    if ok:
                        _BGM_JOB["saved"] += 1
        except Exception as exc:
            with _BGM_JOB_LOCK:
                _BGM_JOB["error"] = str(exc)
        finally:
            with _BGM_JOB_LOCK:
                _BGM_JOB["running"] = False
                _BGM_JOB["current_char"] = ""

    threading.Thread(target=_worker, daemon=True).start()
    with _BGM_JOB_LOCK:
        return {"ok": True, "job": dict(_BGM_JOB)}


@app.get("/library/bangumi/status")
def bgm_import_status() -> dict:
    with _BGM_JOB_LOCK:
        return {"ok": True, "job": dict(_BGM_JOB)}


@app.post("/library/bangumi/cancel")
def bgm_import_cancel() -> dict:
    with _BGM_JOB_LOCK:
        _BGM_JOB["cancelled"] = True
        return {"ok": True, "job": dict(_BGM_JOB)}


@app.get("/library/bangumi/scattered")
def bgm_list_scattered(folder: str = "") -> dict:
    fname = _safe_lib_folder(folder)
    return {"ok": True, "folder_name": fname, "items": _load_folder_scattered_hints(fname)}


@app.post("/library/bangumi/consolidate")
def bgm_consolidate_scattered(payload: dict) -> dict:
    target_folder = _safe_lib_folder(payload.get("target_folder") or "")
    req_items = payload.get("items") or []
    if not target_folder or not isinstance(req_items, list):
        raise HTTPException(status_code=400, detail="缺少目标分类或待整理角色列表")

    _, folder_counts = _collect_existing_lib_index()
    target_dir = PORTRAIT_LIB_DIR / target_folder
    target_dir.mkdir(parents=True, exist_ok=True)

    moved = 0
    touched_sources: set[str] = set()
    for it in req_items:
        if not isinstance(it, dict):
            continue
        from_folder = _safe_lib_folder(str(it.get("from_folder") or ""))
        ckey = str(it.get("char_key") or "").strip()
        if not from_folder or not ckey or from_folder == target_folder:
            continue
        if "/" in ckey or "\\" in ckey or ".." in ckey:
            continue
        # 严格限制：仅允许从零散分类（临时盒或 1~2 人孤儿夹）归拢，禁止从 3 人及以上正式系列互抢
        if not _is_folder_scattered(from_folder, folder_counts):
            continue
        src_dir = PORTRAIT_LIB_DIR / from_folder / ckey
        dst_dir = target_dir / ckey
        if not (src_dir / "meta.json").is_file() or (dst_dir / "meta.json").is_file():
            continue
        try:
            shutil.move(str(src_dir), str(dst_dir))
            moved += 1
            touched_sources.add(from_folder)
        except Exception:
            continue

    cleaned_folders: list[str] = []
    for src_name in touched_sources:
        if src_name in _SCATTERED_TEMP_FOLDERS:
            continue
        sdir = PORTRAIT_LIB_DIR / src_name
        if not sdir.is_dir():
            continue
        has_chars = any((sub / "meta.json").is_file() for sub in sdir.iterdir() if sub.is_dir())
        if not has_chars:
            shutil.rmtree(sdir, ignore_errors=True)
            cleaned_folders.append(src_name)

    remaining = _load_folder_scattered_hints(target_folder)
    return {
        "ok": True,
        "target_folder": target_folder,
        "moved": moved,
        "cleaned_folders": cleaned_folders,
        "remaining": remaining,
    }


@app.post("/library/bangumi/dismiss_scattered")
def bgm_dismiss_scattered(payload: dict) -> dict:
    folder = _safe_lib_folder(payload.get("folder_name") or "")
    _save_folder_scattered_hints(folder, [])
    return {"ok": True, "folder_name": folder}


@app.post("/library/bangumi/import")
def bgm_import(payload: dict) -> dict:
    folder = _safe_lib_folder(payload.get("folder_name") or "Bangumi采集")
    items = payload.get("items") or []
    auto_matting = bool(payload.get("auto_matting", True))
    normalize_3_4 = bool(payload.get("normalize_3_4", True))
    fdir = PORTRAIT_LIB_DIR / folder
    fdir.mkdir(parents=True, exist_ok=True)

    saved = 0
    for it in items:
        if _import_single_bgm_item(fdir, it, auto_matting, normalize_3_4):
            saved += 1

    return {"ok": True, "folder_name": folder, "saved": saved}


@app.get("/library/folders")
def list_library_folders() -> dict:
    PORTRAIT_LIB_DIR.mkdir(parents=True, exist_ok=True)
    _, disabled_portraits, _ = _collect_disabled_pack_assets()
    folders = []
    for d in sorted(PORTRAIT_LIB_DIR.iterdir()):
        if not d.is_dir():
            continue
        cnt = 0
        has_bgm = d.name in ("Bangumi采集", "番薯采集")
        for sub in d.iterdir():
            mf = sub / "meta.json"
            if sub.is_dir() and mf.is_file():
                if f"{d.name}/{sub.name}" in disabled_portraits:
                    continue
                cnt += 1
                if not has_bgm:
                    try:
                        mdata = json.loads(mf.read_text(encoding="utf-8"))
                        if mdata.get("bangumi_id") or mdata.get("bgm_id") or mdata.get("source") == "bangumi":
                            has_bgm = True
                    except Exception:
                        pass
        folders.append({
            "name": d.name,
            "count": cnt,
            "source": "bangumi" if has_bgm else "personal",
            "scattered_count": len(_load_folder_scattered_hints(d.name)),
        })
    return {"ok": True, "folders": folders}


@app.post("/library/folders")
def create_library_folder(payload: dict) -> dict:
    folder = _safe_lib_folder(payload.get("folder_name") or "")
    (PORTRAIT_LIB_DIR / folder).mkdir(parents=True, exist_ok=True)
    return {"ok": True, "folder_name": folder}


@app.delete("/library/folders/{folder_name}")
def delete_library_folder(folder_name: str) -> dict:
    folder = _safe_lib_folder(folder_name)
    target = PORTRAIT_LIB_DIR / folder
    if target.is_dir():
        shutil.rmtree(target, ignore_errors=True)
    return {"ok": True}


@app.get("/library/items")
def list_library_items(folder: str = "") -> dict:
    fname = _safe_lib_folder(folder)
    fdir = PORTRAIT_LIB_DIR / fname
    _, disabled_portraits, _ = _collect_disabled_pack_assets()
    items = []
    if fdir.is_dir():
        for cdir in sorted(fdir.iterdir()):
            mf = cdir / "meta.json"
            if not cdir.is_dir() or not mf.is_file():
                continue
            if f"{fname}/{cdir.name}" in disabled_portraits:
                continue
            try:
                meta = json.loads(mf.read_text(encoding="utf-8"))
            except Exception:
                continue
            ckey = cdir.name
            stands = []
            for sid in (meta.get("stands") or []):
                if (cdir / f"{sid}.png").is_file():
                    has_cut = (cdir / f"{sid}.cutout.png").is_file()
                    stands.append({
                        "stand_id": sid,
                        "original_url": f"/library/image/{quote(fname)}/{quote(ckey)}/{quote(sid + '.png')}",
                        "cutout_url": f"/library/image/{quote(fname)}/{quote(ckey)}/{quote(sid + '.cutout.png')}" if has_cut else "",
                    })
            active_sid = meta.get("active_stand") or (stands[0]["stand_id"] if stands else "")
            promo_file = cdir / "promo.png"
            album_ids_ordered: list[str] = []
            seen_aids: set[str] = set()
            for aid in (meta.get("albums") or []):
                aid_s = str(aid or "").strip()
                if aid_s and aid_s not in seen_aids and (cdir / f"{aid_s}.png").is_file():
                    seen_aids.add(aid_s)
                    album_ids_ordered.append(aid_s)
            # 自愈扫描：若磁盘存在 album_*.png 但 meta.json 遗漏了索引，自动补回并静默修复
            disk_album_ids: list[str] = []
            for p in cdir.iterdir():
                if p.is_file() and p.suffix.lower() == ".png" and p.stem.startswith("album_"):
                    if p.stem not in seen_aids:
                        disk_album_ids.append(p.stem)
            if disk_album_ids:
                def _alb_sort_key(s: str) -> tuple[int, str]:
                    m_num = re.search(r"(\d+)$", s)
                    return (int(m_num.group(1)) if m_num else 999999, s)
                disk_album_ids.sort(key=_alb_sort_key)
                album_ids_ordered.extend(disk_album_ids)
                try:
                    meta["albums"] = album_ids_ordered
                    mf.write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
                except Exception:
                    pass
            albums = [
                {
                    "album_id": aid,
                    "url": f"/library/image/{quote(fname)}/{quote(ckey)}/{quote(aid + '.png')}",
                }
                for aid in album_ids_ordered
            ]
            items.append({
                "char_key": ckey,
                "char_name": meta.get("char_name", ckey),
                "bangumi_id": meta.get("bangumi_id"),
                "mtime": int(mf.stat().st_mtime),
                "promo_url": f"/library/image/{quote(fname)}/{quote(ckey)}/promo.png" if promo_file.is_file() else (stands[0]["original_url"] if stands else ""),
                "active_stand": active_sid,
                "stands": stands,
                "albums": albums,
                "album_stands": meta.get("album_stands") if isinstance(meta.get("album_stands"), dict) else {},
                "bound_cards": meta.get("bound_cards") if isinstance(meta.get("bound_cards"), dict) else {},
            })
    return {"ok": True, "folder_name": fname, "items": items}


@app.get("/library/image/{folder_name}/{char_key}/{filename}")
def get_library_image(folder_name: str, char_key: str, filename: str, w: int = 0) -> FileResponse:
    fname = _safe_lib_folder(folder_name)
    safe_ck = "".join(ch if ch.isalnum() or ch in "-_" else "_" for ch in char_key)[:64]
    safe_fn = Path(filename).name
    target = PORTRAIT_LIB_DIR / fname / safe_ck / safe_fn
    if not target.is_file():
        raise HTTPException(status_code=404, detail="图片不存在")
    if w and 48 <= w <= 640:
        try:
            from PIL import Image
            thumb_dir = target.parent / "_thumbs"
            thumb_dir.mkdir(exist_ok=True)
            thumb_path = thumb_dir / f"{safe_fn}.w{w}.webp"
            if not thumb_path.is_file() or thumb_path.stat().st_mtime < target.stat().st_mtime:
                with Image.open(target) as im:
                    if im.mode not in ("RGB", "RGBA"):
                        im = im.convert("RGBA")
                    im.thumbnail((w, w * 2), Image.Resampling.LANCZOS)
                    im.save(thumb_path, format="WEBP", quality=82, method=4)
            return FileResponse(thumb_path, media_type="image/webp", headers={"Cache-Control": "public, max-age=86400"})
        except Exception:
            pass
    return FileResponse(target, media_type="image/png", headers={"Cache-Control": "public, max-age=3600"})


@app.post("/library/items/save")
def save_library_item(payload: dict) -> dict:
    folder = _safe_lib_folder(payload.get("folder_name") or "默认分类")
    cname = str(payload.get("char_name") or "").strip()
    img_b64 = str(payload.get("image_b64") or "").strip()
    if not cname or not img_b64:
        raise HTTPException(status_code=400, detail="char_name 与 image_b64 不能为空")
    if "," in img_b64:
        img_b64 = img_b64.split(",", 1)[1]
    raw_bytes = base64.b64decode(img_b64)
    normalize_3_4 = bool(payload.get("normalize_3_4", True))
    auto_matting = bool(payload.get("auto_matting", True))

    ckey = _lib_char_key(cname)
    cdir = PORTRAIT_LIB_DIR / folder / ckey
    cdir.mkdir(parents=True, exist_ok=True)
    if not (cdir / "promo.png").is_file() or bool(payload.get("as_promo", False)):
        (cdir / "promo.png").write_bytes(raw_bytes)

    stand_bytes = _normalize_portrait_3_4(raw_bytes) if normalize_3_4 else raw_bytes
    stand_id = f"lib_{int(time.time() * 1000)}_{uuid.uuid4().hex[:5]}"
    (cdir / f"{stand_id}.png").write_bytes(stand_bytes)
    if auto_matting:
        try:
            (cdir / f"{stand_id}.cutout.png").write_bytes(_run_cpu_matting(stand_bytes))
        except Exception:
            pass

    mf = cdir / "meta.json"
    meta: dict = {}
    if mf.is_file():
        try:
            old = json.loads(mf.read_text(encoding="utf-8"))
            if isinstance(old, dict):
                meta = dict(old)
        except Exception:
            meta = {}
    old_stands = meta.get("stands") if isinstance(meta.get("stands"), list) else []
    meta["char_name"] = cname
    meta["active_stand"] = stand_id
    meta["stands"] = [stand_id] + [s for s in old_stands if s != stand_id]
    meta["updated_at"] = int(time.time())
    mf.write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
    return {"ok": True, "folder_name": folder, "char_key": ckey, "stand_id": stand_id}


@app.post("/library/items/activate-stand")
def activate_library_stand(payload: dict) -> dict:
    folder = _safe_lib_folder(payload.get("folder_name") or "")
    ckey = "".join(ch if ch.isalnum() or ch in "-_" else "_" for ch in str(payload.get("char_key") or ""))[:64]
    sid = str(payload.get("stand_id") or "").strip()
    mf = PORTRAIT_LIB_DIR / folder / ckey / "meta.json"
    if not mf.is_file():
        raise HTTPException(status_code=404, detail="角色不存在")
    meta = json.loads(mf.read_text(encoding="utf-8"))
    if sid in (meta.get("stands") or []):
        meta["active_stand"] = sid
        mf.write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
    return {"ok": True, "active_stand": meta.get("active_stand")}


@app.post("/library/items/set-from-album")
def set_library_from_album(payload: dict) -> dict:
    folder = _safe_lib_folder(payload.get("folder_name") or "")
    ckey = "".join(ch if ch.isalnum() or ch in "-_" else "_" for ch in str(payload.get("char_key") or ""))[:64]
    aid = Path(str(payload.get("album_id") or "")).name
    role = (payload.get("role") or "stand").strip()  # 'stand' | 'promo'
    normalize_3_4 = bool(payload.get("normalize_3_4", True))
    auto_matting = bool(payload.get("auto_matting", True))

    cdir = PORTRAIT_LIB_DIR / folder / ckey
    mf = cdir / "meta.json"
    src = cdir / f"{aid}.png"
    if not mf.is_file() or not src.is_file():
        raise HTTPException(status_code=404, detail="相册图片不存在")

    raw_bytes = src.read_bytes()
    meta = json.loads(mf.read_text(encoding="utf-8"))
    if role == "promo":
        (cdir / "promo.png").write_bytes(raw_bytes)
        return {"ok": True, "role": "promo"}

    album_stands = meta.get("album_stands") if isinstance(meta.get("album_stands"), dict) else {}
    existing_sid = album_stands.get(aid)
    if existing_sid and (cdir / f"{existing_sid}.png").is_file():
        meta["active_stand"] = existing_sid
        mf.write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
        return {"ok": True, "role": "stand", "stand_id": existing_sid, "already_exists": True}

    stand_bytes = _normalize_portrait_3_4(raw_bytes) if normalize_3_4 else raw_bytes
    stand_id = f"bgm_{int(time.time() * 1000)}_{uuid.uuid4().hex[:5]}"
    (cdir / f"{stand_id}.png").write_bytes(stand_bytes)
    if auto_matting:
        try:
            (cdir / f"{stand_id}.cutout.png").write_bytes(_run_cpu_matting(stand_bytes))
        except Exception:
            pass
    stands = meta.get("stands") if isinstance(meta.get("stands"), list) else []
    meta["stands"] = [stand_id] + [s for s in stands if s != stand_id]
    meta["active_stand"] = stand_id
    album_stands[aid] = stand_id
    meta["album_stands"] = album_stands
    mf.write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
    return {"ok": True, "role": "stand", "stand_id": stand_id, "already_exists": False}


@app.delete("/library/items/{folder_name}/{char_key}")
def delete_library_item(folder_name: str, char_key: str, stand_id: str = "") -> dict:
    folder = _safe_lib_folder(folder_name)
    ckey = "".join(ch if ch.isalnum() or ch in "-_" else "_" for ch in char_key)[:64]
    cdir = PORTRAIT_LIB_DIR / folder / ckey
    if not cdir.is_dir():
        return {"ok": True}
    if stand_id:
        safe_sid = Path(stand_id).name
        (cdir / f"{safe_sid}.png").unlink(missing_ok=True)
        (cdir / f"{safe_sid}.cutout.png").unlink(missing_ok=True)
        mf = cdir / "meta.json"
        if mf.is_file():
            meta = json.loads(mf.read_text(encoding="utf-8"))
            meta["stands"] = [s for s in (meta.get("stands") or []) if s != safe_sid]
            if isinstance(meta.get("album_stands"), dict):
                meta["album_stands"] = {k: v for k, v in meta["album_stands"].items() if v != safe_sid}
            if meta.get("active_stand") == safe_sid:
                meta["active_stand"] = meta["stands"][0] if meta["stands"] else ""
            mf.write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
    else:
        shutil.rmtree(cdir, ignore_errors=True)
    return {"ok": True}


@app.post("/library/items/rename")
def rename_library_item(payload: dict) -> dict:
    folder = _safe_lib_folder(payload.get("folder_name") or "")
    ckey = "".join(ch if ch.isalnum() or ch in "-_" else "_" for ch in str(payload.get("char_key") or ""))[:64]
    new_name = str(payload.get("new_name") or "").strip()
    if not folder or not ckey or not new_name:
        raise HTTPException(status_code=400, detail="folder_name、char_key 与 new_name 不能为空")
    mf = PORTRAIT_LIB_DIR / folder / ckey / "meta.json"
    if not mf.is_file():
        raise HTTPException(status_code=404, detail="角色条目不存在")
    meta = json.loads(mf.read_text(encoding="utf-8"))
    meta["char_name"] = new_name
    meta["updated_at"] = int(time.time())
    mf.write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
    return {"ok": True, "char_name": new_name}


@app.post("/library/items/bind-to-card")
def bind_library_item_to_card(payload: dict) -> dict:
    folder = _safe_lib_folder(payload.get("folder_name") or "")
    ckey = "".join(ch if ch.isalnum() or ch in "-_" else "_" for ch in str(payload.get("char_key") or ""))[:64]
    card_id = (payload.get("card_id") or "default").strip()
    target_char = (payload.get("target_char_name") or "").strip()
    stand_id = (payload.get("stand_id") or "").strip()
    auto_matting = bool(payload.get("auto_matting", True))

    libdir = PORTRAIT_LIB_DIR / folder / ckey
    mf = libdir / "meta.json"
    if not mf.is_file() or not target_char:
        raise HTTPException(status_code=400, detail="角色库条目或目标角色名无效")
    meta = json.loads(mf.read_text(encoding="utf-8"))
    sid = stand_id or meta.get("active_stand") or ((meta.get("stands") or [""])[0])
    src_orig = libdir / f"{sid}.png"
    if not src_orig.is_file():
        raise HTTPException(status_code=404, detail="立绘文件不存在")

    raw_bytes = src_orig.read_bytes()
    src_cut = libdir / f"{sid}.cutout.png"
    cut_bytes = src_cut.read_bytes() if (auto_matting and src_cut.is_file()) else None
    if auto_matting and cut_bytes is None:
        try:
            cut_bytes = _run_cpu_matting(raw_bytes)
            src_cut.write_bytes(cut_bytes)
        except Exception:
            cut_bytes = None

    cdir, chash = _safe_portrait_key(card_id, target_char)
    hdir = cdir / f"{chash}_history"
    hdir.mkdir(parents=True, exist_ok=True)
    ver_id = f"{int(time.time() * 1000)}_{uuid.uuid4().hex[:6]}"
    (cdir / f"{chash}.png").write_bytes(raw_bytes)
    (hdir / f"{ver_id}.png").write_bytes(raw_bytes)
    cut_path = cdir / f"{chash}.cutout.png"
    if cut_bytes:
        cut_path.write_bytes(cut_bytes)
        (hdir / f"{ver_id}.cutout.png").write_bytes(cut_bytes)
    elif cut_path.is_file():
        cut_path.unlink(missing_ok=True)

    (cdir / f"{chash}.json").write_text(
        json.dumps({"char_name": target_char, "updated_at": int(time.time()), "active_version": ver_id}, ensure_ascii=False),
        encoding="utf-8",
    )
    (hdir / f"{ver_id}.libref.json").write_text(
        json.dumps({"folder": folder, "char_key": ckey, "stand_id": sid}, ensure_ascii=False),
        encoding="utf-8",
    )
    # Record bound_cards in library item meta.json for gallery badge display
    bound_cards = meta.get("bound_cards") if isinstance(meta.get("bound_cards"), dict) else {}
    bound_cards[card_id] = target_char
    meta["bound_cards"] = bound_cards
    mf.write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
    return {"ok": True, "char_name": target_char, "has_cutout": cut_path.is_file()}


@app.delete("/portraits/{card_id}/{char_name_or_key}")
def delete_portrait(card_id: str, char_name_or_key: str) -> dict:
    cdir, chash = _safe_portrait_key(card_id, char_name_or_key)
    for target in (cdir / f"{chash}.png", cdir / f"{chash}.cutout.png", cdir / f"{chash}.json"):
        target.unlink(missing_ok=True)
    # Also support direct key deletion
    safe_key = "".join(ch if ch.isalnum() or ch in "-_" else "_" for ch in char_name_or_key)[:64]
    if safe_key and safe_key != chash:
        for target in (cdir / f"{safe_key}.png", cdir / f"{safe_key}.cutout.png", cdir / f"{safe_key}.json"):
            target.unlink(missing_ok=True)
    return {"ok": True}


@app.get("/styles")
def list_styles(q: str = "", category: str = "") -> dict:
    styles_file = STYLES_DIR / "styles.json"
    if not styles_file.is_file():
        return {"ok": True, "items": [], "categories": []}
    try:
        raw = json.loads(styles_file.read_text(encoding="utf-8"))
        if not isinstance(raw, list):
            raw = []
    except Exception:
        raw = []

    thumbs_dir = STYLES_DIR / "thumbs"
    cats: dict[str, int] = {}
    items: list[dict] = []
    ql = q.strip().lower()
    cat_f = category.strip()

    for it in raw:
        if not isinstance(it, dict):
            continue
        sid = str(it.get("id") or "").strip()
        name = str(it.get("name") or "").strip()
        tags = str(it.get("tags") or "").strip()
        prompt = str(it.get("prompt") or "").strip()
        cat = str(it.get("category") or "Style").strip()
        thumb_name = str(it.get("thumb") or "").strip()
        if cat:
            cats[cat] = cats.get(cat, 0) + 1
        if cat_f and cat != cat_f:
            continue
        if ql and ql not in name.lower() and ql not in tags.lower() and ql not in cat.lower():
            continue
        has_thumb = bool(thumb_name and (thumbs_dir / thumb_name).is_file())
        items.append({
            "id": sid,
            "name": name,
            "tags": tags,
            "prompt": prompt,
            "category": cat,
            "thumb_url": f"/styles/thumb/{quote(thumb_name)}" if has_thumb else "",
        })

    sorted_cats = sorted(cats.keys(), key=lambda c: (-cats[c], c))
    return {"ok": True, "total": len(raw), "items": items, "categories": sorted_cats}


@app.get("/styles/thumb/{thumb_name}")
def get_style_thumb(thumb_name: str) -> FileResponse:
    safe_name = Path(thumb_name).name
    target = (STYLES_DIR / "thumbs" / safe_name).resolve()
    thumbs_root = (STYLES_DIR / "thumbs").resolve()
    try:
        target.relative_to(thumbs_root)
    except ValueError as exc:
        raise HTTPException(status_code=403, detail="非法路径") from exc
    if not target.is_file():
        raise HTTPException(status_code=404, detail="缩略图不存在")
    ext = target.suffix.lower()
    media = "image/webp" if ext == ".webp" else ("image/png" if ext == ".png" else "image/jpeg")
    return FileResponse(target, media_type=media, headers={"Cache-Control": "public, max-age=86400"})


# ==================== 正文插画侧车磁盘缓存 ====================

def _illus_key_hash(key: str) -> str:
    return hashlib.sha1(str(key or "").encode("utf-8")).hexdigest()[:24]


def _illus_meta_with_urls(meta: dict, khash: str) -> dict:
    if not isinstance(meta, dict):
        return {}
    out = dict(meta)
    items = out.get("items")
    if isinstance(items, list):
        norm_items = []
        for it in items:
            if not isinstance(it, dict):
                continue
            item_copy = dict(it)
            fn = item_copy.get("filename") or ""
            if fn:
                item_copy["file_url"] = f"/illus/file/{khash}/{quote(fn)}"
            norm_items.append(item_copy)
        out["items"] = norm_items
    return out


@app.post("/illus/batch-get")
def illus_batch_get(payload: dict) -> dict:
    keys = payload.get("keys")
    if not isinstance(keys, list):
        return {"ok": True, "records": {}}
    records: dict[str, dict] = {}
    for raw_k in keys[:200]:
        k = str(raw_k or "").strip()
        if not k:
            continue
        khash = _illus_key_hash(k)
        mf = ILLUS_CACHE_DIR / khash / "meta.json"
        if mf.is_file():
            try:
                meta = json.loads(mf.read_text(encoding="utf-8"))
                if isinstance(meta, dict):
                    records[k] = _illus_meta_with_urls(meta, khash)
            except Exception:
                pass
    return {"ok": True, "records": records}


@app.post("/illus/save")
def illus_save(payload: dict) -> dict:
    key = str(payload.get("key") or "").strip()
    if not key:
        raise HTTPException(status_code=400, detail="key 不能为空")
    khash = _illus_key_hash(key)
    kdir = ILLUS_CACHE_DIR / khash
    kdir.mkdir(parents=True, exist_ok=True)
    mf = kdir / "meta.json"

    existing: dict = {}
    if mf.is_file():
        try:
            loaded = json.loads(mf.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                existing = loaded
        except Exception:
            existing = {}

    rec_patch = payload.get("record")
    if isinstance(rec_patch, dict):
        for rk, rv in rec_patch.items():
            if rk not in ("items", "active") and rv is not None:
                existing[rk] = rv

    items = list(existing.get("items") or [])
    new_b64 = str(payload.get("new_image_b64") or "").strip()
    new_item_meta = payload.get("new_item_meta") if isinstance(payload.get("new_item_meta"), dict) else {}
    if new_b64:
        if "," in new_b64:
            new_b64 = new_b64.split(",", 1)[1]
        try:
            raw_bytes = base64.b64decode(new_b64)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"图片解码失败: {exc}") from exc

        fname = f"img_{uuid.uuid4().hex[:10]}.webp"
        out_path = kdir / fname
        saved_ok = False
        try:
            from PIL import Image  # type: ignore
            im = Image.open(io.BytesIO(raw_bytes))
            if im.mode not in ("RGB", "RGBA"):
                im = im.convert("RGBA")
            im.save(out_path, format="WEBP", quality=90, method=4)
            saved_ok = True
        except Exception:
            pass
        if not saved_ok:
            fname = f"img_{uuid.uuid4().hex[:10]}.png"
            out_path = kdir / fname
            out_path.write_bytes(raw_bytes)

        item_entry = {
            "filename": fname,
            "seed": new_item_meta.get("seed"),
            "prompt": new_item_meta.get("prompt", ""),
            "refUsed": new_item_meta.get("refUsed", ""),
            "refMissing": bool(new_item_meta.get("refMissing", False)),
            "targetChar": new_item_meta.get("targetChar", ""),
            "createdAt": int(time.time()),
        }
        items.append(item_entry)
        if len(items) > 10:
            dropped = items[:-10]
            items = items[-10:]
            for d in dropped:
                df = d.get("filename") if isinstance(d, dict) else ""
                if df:
                    try:
                        (kdir / Path(df).name).unlink(missing_ok=True)
                    except Exception:
                        pass
        existing["items"] = items
        existing["activeIndex"] = len(items) - 1
    elif isinstance(rec_patch, dict) and "activeIndex" in rec_patch and items:
        try:
            ai = int(rec_patch["activeIndex"])
            existing["activeIndex"] = max(0, min(len(items) - 1, ai))
        except Exception:
            pass

    existing["key"] = key
    mf.write_text(json.dumps(existing, ensure_ascii=False), encoding="utf-8")
    return {"ok": True, "record": _illus_meta_with_urls(existing, khash)}


@app.get("/illus/file/{khash}/{filename}")
def illus_get_file(khash: str, filename: str) -> FileResponse:
    safe_hash = re.sub(r"[^a-zA-Z0-9_-]", "", khash)
    safe_name = Path(filename).name
    target = (ILLUS_CACHE_DIR / safe_hash / safe_name).resolve()
    root_dir = ILLUS_CACHE_DIR.resolve()
    try:
        target.relative_to(root_dir)
    except ValueError as exc:
        raise HTTPException(status_code=403, detail="非法路径") from exc
    if not target.is_file():
        raise HTTPException(status_code=404, detail="缓存图片不存在")
    ext = target.suffix.lower()
    media = "image/webp" if ext == ".webp" else ("image/png" if ext == ".png" else "image/jpeg")
    return FileResponse(target, media_type=media, headers={"Cache-Control": "public, max-age=31536000"})


@app.post("/illus/delete")
def illus_delete(payload: dict) -> dict:
    key = str(payload.get("key") or "").strip()
    if not key:
        return {"ok": True}
    kdir = ILLUS_CACHE_DIR / _illus_key_hash(key)
    if kdir.is_dir():
        shutil.rmtree(kdir, ignore_errors=True)
    return {"ok": True}


@app.post("/styles/custom")
def add_custom_style(payload: dict) -> dict:
    name = (payload.get("name") or "").strip()
    tags = (payload.get("tags") or "").strip()
    prompt = (payload.get("prompt") or "").strip()
    if not name or not (tags or prompt):
        raise HTTPException(status_code=400, detail="风格名称与标签不能同时为空")
    STYLES_DIR.mkdir(parents=True, exist_ok=True)
    styles_file = STYLES_DIR / "styles.json"
    items: list[dict] = []
    if styles_file.is_file():
        try:
            loaded = json.loads(styles_file.read_text(encoding="utf-8"))
            if isinstance(loaded, list):
                items = loaded
        except Exception:
            pass
    new_item = {
        "id": f"custom_{uuid.uuid4().hex[:10]}",
        "name": name,
        "tags": tags or prompt,
        "prompt": prompt or tags,
        "category": "自定义",
        "thumb": "",
    }
    items.insert(0, new_item)
    styles_file.write_text(json.dumps(items, ensure_ascii=False, indent=2), encoding="utf-8")
    return {"ok": True, "item": new_item}


@app.get("/", response_class=HTMLResponse)
def webui_page() -> str:
    page = HERE / "webui.html"
    if page.is_file():
        return page.read_text(encoding="utf-8")
    return _manage_page()


@app.get("/manage", response_class=HTMLResponse)
def _manage_route() -> str:
    return _manage_page()


def _manage_page() -> str:
    page = HERE / "manage.html"
    if page.is_file():
        return page.read_text(encoding="utf-8")
    return "<h1>manage.html 缺失</h1>"


def main() -> None:
    global _BACKEND, _COMFYUI, _BACKEND_DIR, _MODEL, _origin_guard
    parser = argparse.ArgumentParser(description="Breeze TTS 2 sidecar")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=7881)
    parser.add_argument("--backend", default=os.environ.get("BREEZE_BACKEND", DEFAULT_BACKEND))
    parser.add_argument("--comfyui", default=os.environ.get("MOONVOICE_COMFYUI", DEFAULT_COMFYUI))
    parser.add_argument("--backend-dir", default=os.environ.get("BREEZE_BACKEND_DIR", ""))
    parser.add_argument("--model", default=os.environ.get("BREEZE_MODEL", DEFAULT_MODEL))
    parser.add_argument("--data-dir", default=str(DATA_DIR),
                        help="voices/ 与 pjy/ 的父目录。默认与脚本同级；"
                             "也可用环境变量 BREEZE_DATA_DIR 指定")
    parser.add_argument("--origin-guard", choices=ORIGIN_GUARD_CHOICES,
                        default=os.environ.get("BREEZE_ORIGIN_GUARD", "mutating"),
                        help="浏览器来源校验：mutating（默认）=只挡跨站的 POST/PUT/DELETE；"
                             "all=连 GET 也挡；off=关闭。没有 Origin 头的请求始终放行")
    parser.add_argument("--allow-origin", action="append", default=[],
                        metavar="ORIGIN",
                        help="额外放行的来源，可重复。给「把酒馆放在域名后面」这类少数场景用，"
                             "例如 --allow-origin https://st.example.com")
    args = parser.parse_args()

    _BACKEND = args.backend.rstrip("/")
    _COMFYUI = args.comfyui.rstrip("/")
    if args.backend_dir:
        _BACKEND_DIR = Path(args.backend_dir).expanduser().resolve()
    _MODEL = args.model
    _origin_guard = args.origin_guard
    for o in args.allow_origin:
        _extra_origins.add(o.strip().rstrip("/"))
    ensure_tag_folders()
    print(f"tag folders: {len(VOICE_TAGS)} 个（{VOICES_DIR}）")

    print(f"code dir   : {HERE}")
    print(f"data dir   : {DATA_DIR}")
    print(f"voices dir : {VOICES_DIR}")
    print(f"scene dir  : {SCENE_AUDIO_DIR}")
    print(f"backend    : {_BACKEND}  (model={_MODEL})")
    print(f"origin guard: {_origin_guard}"
          + (f"（额外放行 {sorted(_extra_origins)}）" if _extra_origins else ""))
    print(f"manage page: http://{args.host}:{args.port}/")
    print(f"health     : {backend_health()}")
    uvicorn.run(app, host=args.host, port=args.port, log_level="info")


if __name__ == "__main__":
    main()
