// Copyright (c) 2026 Thirteen-Moons & MoonVoice Contributors
// Licensed under AGPL-3.0; see LICENSE for full terms
//
// 统一音频输出路由层：
// - 自动检测 TauriTavern（TT酒馆）环境，TT 模式下统一借道默认 WebAudio Context 输出，
//   彻底规避 WebView 窄带/通话音降质（覆盖正文语音、音色试听、环境/事件音效、音频工作台）。
// - 普通酒馆模式下保持原生 <audio> 直出。
// - 用户手动切换模式后永久锁定（同步写入插件设置与 localStorage），重启不再被自动检测覆盖。
// - 与 scene-vfx.js 共享同一 AudioContext 与 MediaElementAudioSourceNode，避免重复绑定报错或音量翻倍。

export const AUDIO_OUTPUT_LS_KEY = 'mv_audio_output_mode_v1';

let _currentMode = 'standard'; // 'standard' | 'tt'
let _sharedCtx = null;
let _unlockBound = false;

const _sourceMap = new WeakMap();       // HTMLMediaElement -> MediaElementAudioSourceNode
const _directConnected = new WeakSet(); // HTMLMediaElement 当前是否直连 ctx.destination

function _isValidMode(m) {
    return m === 'tt' || m === 'standard';
}

function _hasTauriGlobal(win) {
    if (!win) return false;
    try {
        if (win.__TAURI__ || win.__TAURI_INTERNALS__ || win.__TAURI_IPC__ || win.__TAURI_METADATA__) {
            return true;
        }
    } catch { /* 跨域 iframe 忽略 */ }
    return false;
}

/**
 * 检测当前是否运行在 TauriTavern（TT酒馆）环境中。
 */
export function detectTauriTavern() {
    try {
        if (typeof window === 'undefined') return false;
        if (_hasTauriGlobal(window)) return true;
        try {
            if (window.parent && window.parent !== window && _hasTauriGlobal(window.parent)) return true;
        } catch { /* 忽略跨域 */ }
        try {
            if (window.top && window.top !== window && _hasTauriGlobal(window.top)) return true;
        } catch { /* 忽略跨域 */ }

        const loc = window.location;
        if (loc) {
            const proto = String(loc.protocol || '').toLowerCase();
            const host = String(loc.hostname || '').toLowerCase();
            if (proto === 'tauri:' || host === 'tauri.localhost' || host.endsWith('.tauri.localhost')) {
                return true;
            }
        }

        const ua = String(navigator?.userAgent || '');
        if (/TauriTavern|Tauri/i.test(ua)) {
            return true;
        }
    } catch { /* 忽略检测异常 */ }
    return false;
}

export function readStoredAudioOutputPref() {
    try {
        const raw = localStorage.getItem(AUDIO_OUTPUT_LS_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (parsed && _isValidMode(parsed.mode)) {
            return {
                mode: parsed.mode,
                userSet: parsed.userSet === true,
            };
        }
    } catch { /* 忽略存储损坏 */ }
    return null;
}

export function writeStoredAudioOutputPref(mode, userSet = false) {
    if (!_isValidMode(mode)) return;
    try {
        localStorage.setItem(AUDIO_OUTPUT_LS_KEY, JSON.stringify({
            mode,
            userSet: userSet === true,
            updatedAt: Date.now(),
        }));
    } catch { /* 忽略隐私模式或配额异常 */ }
}

/**
 * 启动/读取设置时解析音频输出模式：
 * 1. 若用户在设置中手动切换过（audioOutputModeUserSet === true），永久尊重用户选择；
 * 2. 否则检查 localStorage 备份中是否有用户手动锁定记录（防切预设或重载覆盖）；
 * 3. 否则执行环境自动检测（TT酒馆 -> 'tt'，普通酒馆 -> 'standard'）。
 */
export function resolveAudioOutputSettings(settings) {
    const detectedIsTt = detectTauriTavern();
    const detectedMode = detectedIsTt ? 'tt' : 'standard';

    let mode = detectedMode;
    let userSet = false;

    if (settings && settings.audioOutputModeUserSet === true && _isValidMode(settings.audioOutputMode)) {
        mode = settings.audioOutputMode;
        userSet = true;
        writeStoredAudioOutputPref(mode, true);
    } else {
        const stored = readStoredAudioOutputPref();
        if (stored && stored.userSet && _isValidMode(stored.mode)) {
            mode = stored.mode;
            userSet = true;
            if (settings) {
                settings.audioOutputMode = mode;
                settings.audioOutputModeUserSet = true;
            }
        } else {
            mode = detectedMode;
            userSet = false;
            if (settings) {
                settings.audioOutputMode = mode;
                settings.audioOutputModeUserSet = false;
            }
        }
    }

    _currentMode = mode;
    if (_currentMode === 'tt') {
        _bindUnlockListeners();
    }
    return { mode, userSet, detectedIsTt };
}

export function setAudioOutputMode(mode, { userSet = false } = {}) {
    if (!_isValidMode(mode)) return _currentMode;
    _currentMode = mode;
    if (userSet) {
        writeStoredAudioOutputPref(mode, true);
    }
    if (mode === 'tt') {
        _bindUnlockListeners();
        resumeSharedAudioContext();
    }
    return _currentMode;
}

export function getAudioOutputMode() {
    return _currentMode;
}

export function isTtAudioMode() {
    return _currentMode === 'tt';
}

function _bindUnlockListeners() {
    if (_unlockBound || typeof window === 'undefined') return;
    _unlockBound = true;
    const unlock = () => {
        if (_sharedCtx && _sharedCtx.state === 'suspended') {
            _sharedCtx.resume().catch(() => {});
        }
    };
    try {
        ['pointerdown', 'touchstart', 'click', 'keydown'].forEach(ev => {
            window.addEventListener(ev, unlock, { passive: true });
        });
    } catch { /* 忽略 */ }
}

/**
 * 获取全局共享的默认 AudioContext。
 * 关键：严禁传 { latencyHint: 'interactive' }，否则部分 Android WebView（含 TT酒馆）
 * 会将音频路由到低延迟语音/通话通道，导致音质变成窄带沙哑通话音。
 */
export function getSharedAudioContext() {
    if (_sharedCtx) {
        if (_sharedCtx.state === 'suspended') {
            _sharedCtx.resume().catch(() => {});
        }
        return _sharedCtx;
    }
    if (typeof window === 'undefined') return null;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    try {
        _sharedCtx = new Ctx();
        _bindUnlockListeners();
        if (_sharedCtx.state === 'suspended') {
            _sharedCtx.resume().catch(() => {});
        }
        return _sharedCtx;
    } catch {
        return null;
    }
}

export function resumeSharedAudioContext() {
    if (_sharedCtx && _sharedCtx.state === 'suspended') {
        _sharedCtx.resume().catch(() => {});
    }
}

function _isExternallyRouted(el) {
    if (!el || typeof window === 'undefined') return false;
    try {
        if (window.__ttWebAudioFix?.routed?.has?.(el)) return true;
        if (window.parent && window.parent !== window && window.parent.__ttWebAudioFix?.routed?.has?.(el)) {
            return true;
        }
    } catch { /* 忽略跨域 */ }
    return false;
}

/**
 * 将媒体元素（<audio> / <video>）按需借道共享 WebAudio 输出。
 * - 普通酒馆模式下直接跳过（保持原生直出）。
 * - TT酒馆模式下（或 forceMode === 'tt'）接入默认 AudioContext.destination。
 * - 幂等：同一个媒体元素重复调用安全，不会抛出 InvalidStateError。
 */
export function routeMediaElement(el, { forceMode = null } = {}) {
    if (!el) return null;
    const mode = _isValidMode(forceMode) ? forceMode : _currentMode;
    if (mode !== 'tt') return null;

    if (_isExternallyRouted(el)) {
        resumeSharedAudioContext();
        return null;
    }

    const ctx = getSharedAudioContext();
    if (!ctx) return null;

    const existing = _sourceMap.get(el);
    if (existing) {
        if (!_directConnected.has(el)) {
            try {
                existing.connect(ctx.destination);
                _directConnected.add(el);
            } catch { /* 忽略 */ }
        }
        resumeSharedAudioContext();
        return existing;
    }

    try {
        const src = ctx.createMediaElementSource(el);
        src.connect(ctx.destination);
        _sourceMap.set(el, src);
        _directConnected.add(el);
        resumeSharedAudioContext();
        return src;
    } catch (e) {
        console.warn('[MoonVoice][AudioRouter] WebAudio 路由回退原生播放:', e);
        return null;
    }
}

/**
 * 供 scene-vfx.js 使用：把 AnalyserNode 串接到同一媒体元素的共享源节点上，
 * 若该元素此前已由 routeMediaElement 直连 destination，会先断开直连再走 src -> analyser -> destination，
 * 避免重复绑定报错或双路叠加导致音量翻倍。
 */
export function connectAnalyserToMedia(el, analyser) {
    if (!el || !analyser || _isExternallyRouted(el)) return null;
    const ctx = getSharedAudioContext();
    if (!ctx) return null;

    let src = _sourceMap.get(el);
    if (!src) {
        try {
            src = ctx.createMediaElementSource(el);
            _sourceMap.set(el, src);
        } catch {
            return null;
        }
    }

    if (_directConnected.has(el)) {
        try { src.disconnect(ctx.destination); } catch { /* 忽略 */ }
        _directConnected.delete(el);
    }

    try {
        src.connect(analyser);
        analyser.connect(ctx.destination);
        resumeSharedAudioContext();
        return { ctx, src };
    } catch {
        // 回退直连，保证有声
        try {
            src.connect(ctx.destination);
            _directConnected.add(el);
        } catch { /* 忽略 */ }
        return null;
    }
}

/**
 * 创建用于播放指定 URL 的 Audio 对象，并按当前（或指定）模式完成输出路由。
 * 在 TT 模式下，对 http(s) 直链（如侧车音色试听）优先拉取为本地 blob: URL 再接入 WebAudio，
 * 彻底避免跨域音频接进 AudioContext 后被浏览器 CORS 策略静音。
 */
export async function createAudioForUrl(url, { mode = null, volume = 1.0 } = {}) {
    const effectiveMode = _isValidMode(mode) ? mode : _currentMode;
    const clampedVol = Math.max(0, Math.min(1, Number.isFinite(Number(volume)) ? Number(volume) : 1.0));
    const urlStr = String(url || '');

    if (effectiveMode !== 'tt') {
        const audio = new Audio(urlStr);
        audio.volume = clampedVol;
        return { audio, blobUrl: null, revoke: () => {}, mode: 'standard' };
    }

    let playUrl = urlStr;
    let createdBlobUrl = null;
    let canRouteWebAudio = true;

    if (/^https?:/i.test(urlStr)) {
        try {
            const resp = await fetch(urlStr, { mode: 'cors' });
            if (resp.ok) {
                const blob = await resp.blob();
                createdBlobUrl = URL.createObjectURL(blob);
                playUrl = createdBlobUrl;
            } else {
                canRouteWebAudio = false;
            }
        } catch {
            // 跨域或网络异常时，尝试保留原生播放，不强绑 WebAudio 以防静音
            canRouteWebAudio = false;
        }
    }

    const audio = new Audio(playUrl);
    audio.volume = clampedVol;
    if (canRouteWebAudio) {
        routeMediaElement(audio, { forceMode: 'tt' });
    }

    let revoked = false;
    const revoke = () => {
        if (revoked || !createdBlobUrl) return;
        revoked = true;
        try { URL.revokeObjectURL(createdBlobUrl); } catch { /* 忽略 */ }
    };

    return {
        audio,
        blobUrl: createdBlobUrl,
        revoke,
        mode: canRouteWebAudio ? 'tt' : 'standard-fallback',
    };
}
