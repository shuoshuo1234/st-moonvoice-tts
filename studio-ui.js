// Copyright (c) 2026 Thirteen-Moons / shuoshuo1234
// Licensed under AGPL-3.0; see LICENSE for full terms
//
// 月声独立工作台 UI：魔法棒入口、跟手下拉关闭浮层、声卡海报墙、可视化波形裁切、自由拖帧头像裁切。

import { mvIcon } from './icons.js';
import { routeMediaElement, createAudioForUrl } from './audio-router.js';
import {
    VOICE_TAGS,
    getSidecarOrigin,
    resolveVoiceAvatarUrl,
    resolveVoiceAudioUrl,
    decodeMediaToMonoPcm,
    sliceAndNormalizePcm,
    encodeWavMono16,
    renderAvatarSquareBlob,
    uploadVoicePackage,
    updateVoiceMeta,
    moveVoiceTag,
    uploadVoiceAvatar,
    deleteVoiceAvatar,
    deleteVoiceItem,
} from './voice-studio.js';
import {
    COMFY_SIZE_PRESETS,
    CHASSIS_CORPUS_GROUPS,
    getChassisGroups,
    saveChassisGroups,
    BUILTIN_CHASSIS_GROUP_IDS,
    renderSelectedChassisBarHtml,
    bindSelectedChassisBarEvents,
    getCharChassisTags,
    setCharChassisTags,
    getSliderLoraDefs,
    getCharSliderLoraValues,
    setCharSliderLoraValues,
    alignDim16,
    buildComfyWorkflow,
    fetchComfyStatus,
    fetchComfyLoras,
    generateComfyImage,
    resumeTtsBackend,
    fetchCardPortraits,
    saveCardPortrait,
    matteCardPortrait,
    deleteCardPortrait,
    fetchPortraitHistory,
    activatePortraitHistory,
    deletePortraitHistory,
    fetchStyleCatalog,
    addCustomStyleItem,
    bgmInspect,
    bgmImport,
    bgmImportStart,
    bgmImportStatus,
    bgmImportCancel,
    fetchFolderScattered,
    consolidateScatteredItems,
    dismissFolderScattered,
    fetchLibraryFolders,
    createLibraryFolder,
    deleteLibraryFolder,
    fetchLibraryItems,
    saveLibraryItem,
    renameLibraryItem,
    activateLibraryStand,
    setLibraryItemFromAlbum,
    deleteLibraryItem,
    bindLibraryItemToCard,
} from './comfyui-studio.js';

const MENU_ITEM_ID = 'mv-magic-menu-item';
const OVERLAY_ID = 'mv-studio-overlay';

let _ctx = null;
let _voicesCache = [];
let _activeMainTab = 'cast';
let _studioFilterTag = 'ALL';
let _studioSearch = '';
let _previewAudio = null;
let _previewRevoke = null;
let _previewVoiceId = '';

// 新建/编辑向导状态
let _wizardOpen = false;
let _wizardReturnTab = 'studio'; // 'studio' | 'cast'
let _wizardStep = 1;
let _wizardMode = 'create'; // 'create' | 'edit'
let _editTargetVoice = null;
let _mediaFile = null;
let _mediaUrl = '';
let _mediaIsVideo = false;
let _mediaDuration = 0;
let _decodedPcm = null;
let _decodedRate = 24000;
let _waveformPeaks = [];
let _trimStart = 0;
let _trimEnd = 8;
let _manualGainDb = 0;
let _normResult = null;
let _normWavBlob = null;
let _normPreviewUrl = '';
let _loopPlay = true;
let _slowPlay = false;

// 视频自由选帧 & 头像裁切状态
let _avatarBlob = null;
let _avatarPreviewUrl = '';
let _avatarCleared = false;
let _framePickerOpen = false;
let _frameTimeSec = 0;
let _cropperOpen = false;
let _cropSourceEl = null;
let _cropZoom = 1;
let _cropPanX = 0;
let _cropPanY = 0;

let _wizardBindChar = '';
let _wizardName = '';
let _wizardTag = '';
let _wizardRefText = '';

// ComfyUI 角色立绘 & 透明抠图缓存（第二/三类图，按角色卡独立）
let _portraitsCardId = '';
let _portraitsByChar = new Map();
let _portraitViewChar = '';
let _aiPortraitPrompt = '';
let _aiPortraitBusy = false;
let _aiAvatarPrompt = '';
let _aiAvatarBusy = false;

// 图坊工作区状态
let _lorasCache = [];
let _lorasLoaded = false;
let _imgLabPrompt = '';
let _imgLabResultUrl = '';
let _imgLabResultSeed = 0;
let _imgLabBusy = false;
let _imgLabRefDataUrl = '';
let _imgLabBindChar = '';

const _fallbackComfyCfg = {
    enabled: true,
    origin: 'http://127.0.0.1:8188',
    workflowMode: 'moss2step',
    customWorkflowJson: '',
    sizePreset: '768x1024',
    width: 768,
    height: 1024,
    seedMode: 'random',
    fixedSeed: 4242,
    lastSeed: 4242,
    strength: 1.0,
    fidelity: 1.0,
    loraEnabled: false,
    extraLora: '',
    loraStrength: 0.85,
    extraLora2: '',
    loraStrength2: 0.85,
    styleId: 'c3bead11ff0f5a71aff50391744dc0d4',
    styleName: 'Anime Style（日系二次元）',
    styleTag: 'Anime Style',
    styleCleared: false,
    portraitTemplate: 'solo，全身立绘，正脸站姿，双手自然下垂，纯色干净背景，五官清晰，平视镜头',
};

const IMGLAB_MEM_KEY = 'mv_imglab_mem_v1';
const IMGLAB_MEM_KEYS = [
    'sizePreset', 'width', 'height', 'seedMode', 'fixedSeed', 'lastSeed',
    'strength', 'fidelity', 'loraEnabled', 'extraLora', 'loraStrength', 'extraLora2', 'loraStrength2',
    'styleId', 'styleName', 'styleTag', 'styleCleared', 'imgLabSliderValues',
];

let _stylesCatalogCache = [];
let _stylesCategoriesCache = [];
let _stylesCatalogLoaded = false;
let _imgLabMemLoaded = false;

const IMGLAB_PERSIST_OBJ_KEYS = ['charChassisMap', 'customChassisTags', 'chassisGroups', 'charSliderLoraMap', 'sliderLoraDefs'];

function _getComfyCfg() {
    const liveCfg = (_ctx && typeof _ctx.getComfyConfig === 'function') ? _ctx.getComfyConfig() : null;
    const target = (liveCfg && typeof liveCfg === 'object') ? liveCfg : _fallbackComfyCfg;
    if (!_imgLabMemLoaded) {
        _imgLabMemLoaded = true;
        try {
            const raw = localStorage.getItem(IMGLAB_MEM_KEY);
            if (raw) {
                const saved = JSON.parse(raw);
                if (saved && typeof saved === 'object') {
                    const _overrideKeys = new Set(['sizePreset', 'width', 'height', 'strength', 'fidelity', 'imgLabSliderValues']);
                    IMGLAB_MEM_KEYS.forEach(k => {
                        if (saved[k] !== undefined && (target[k] === undefined || _overrideKeys.has(k))) target[k] = saved[k];
                    });
                    IMGLAB_PERSIST_OBJ_KEYS.forEach(k => {
                        if (saved[k] && typeof saved[k] === 'object') {
                            if (Array.isArray(saved[k])) {
                                if (!Array.isArray(target[k]) || !target[k].length) target[k] = saved[k];
                            } else if (k === 'charSliderLoraMap') {
                                if (!target[k] || typeof target[k] !== 'object') target[k] = {};
                                Object.entries(saved[k]).forEach(([ck, cv]) => {
                                    if (target[k][ck] === undefined && cv !== undefined) target[k][ck] = cv;
                                });
                            } else {
                                if (!target[k] || typeof target[k] !== 'object' || !Object.keys(target[k]).length) {
                                    target[k] = saved[k];
                                }
                            }
                        }
                    });
                    if (!target.styleTag && !target.styleCleared && !saved.styleCleared && !saved.styleTag) {
                        target.styleId = 'c3bead11ff0f5a71aff50391744dc0d4';
                        target.styleName = 'Anime Style（日系二次元）';
                        target.styleTag = 'Anime Style';
                    }
                }
                if (typeof saved?.prompt === 'string' && !_imgLabPrompt) _imgLabPrompt = saved.prompt;
                if (typeof saved?.bindChar === 'string' && !_imgLabBindChar) _imgLabBindChar = saved.bindChar;
            }
        } catch {}
    }
    return target;
}

function _saveComfySettings() {
    const cfg = _getComfyCfg();
    try {
        const snap = { prompt: _imgLabPrompt, bindChar: _imgLabBindChar };
        IMGLAB_MEM_KEYS.forEach(k => { snap[k] = cfg[k]; });
        IMGLAB_PERSIST_OBJ_KEYS.forEach(k => { if (cfg[k] !== undefined) snap[k] = cfg[k]; });
        localStorage.setItem(IMGLAB_MEM_KEY, JSON.stringify(snap));
    } catch {}
    if (_ctx && typeof _ctx.saveSettings === 'function') _ctx.saveSettings();
}

function _esc(v) {
    return _ctx?.escapeHtmlAttrText
        ? _ctx.escapeHtmlAttrText(v)
        : String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function _toast(type, msg) {
    if (window.toastr && typeof window.toastr[type] === 'function') {
        window.toastr[type](msg);
    }
}

function _fmtTime(sec) {
    const s = Math.max(0, Number(sec) || 0);
    const m = Math.floor(s / 60);
    const r = (s % 60).toFixed(1).padStart(4, '0');
    return m > 0 ? `${m}:${r}` : `${r}s`;
}

function _fmtClock(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function _renderMiniAudioPlayerHtml({ audioId = '', src = '', loop = false } = {}) {
    const corsAttr = /^https?:/i.test(String(src || '')) ? ' crossorigin="anonymous"' : '';
    return `
        <div class="mv-mini-player" data-mv-player>
            <audio${audioId ? ` id="${audioId}"` : ''}${loop ? ' loop' : ''}${corsAttr} preload="metadata" src="${_esc(src || '')}"></audio>
            <button type="button" class="mv-rect-btn mv-mini-play-btn" title="播放 / 暂停" aria-label="播放 / 暂停">
                ${mvIcon('play')}
            </button>
            <input type="range" class="mv-mini-seek" min="0" max="1000" step="1" value="0" aria-label="播放进度">
            <span class="mv-mini-time">00:00 / 00:00</span>
        </div>
    `;
}

function _syncMiniPlayerUi(box) {
    if (!box) return;
    const audio = box.querySelector('audio');
    const playBtn = box.querySelector('.mv-mini-play-btn');
    const seek = box.querySelector('.mv-mini-seek');
    const timeEl = box.querySelector('.mv-mini-time');
    if (!audio) return;
    const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
    const cur = Number.isFinite(audio.currentTime) && audio.currentTime > 0 ? audio.currentTime : 0;
    const playing = !audio.paused && !audio.ended;
    if (playBtn) {
        playBtn.classList.toggle('is-playing', playing);
        playBtn.innerHTML = mvIcon(playing ? 'stop' : 'play');
    }
    if (seek && dur > 0) {
        seek.value = String(Math.min(1000, Math.max(0, Math.round((cur / dur) * 1000))));
        syncRangeFill(seek);
    } else if (seek) {
        seek.value = '0';
        syncRangeFill(seek);
    }
    if (timeEl) {
        timeEl.textContent = `${_fmtClock(cur)} / ${_fmtClock(dur)}`;
    }
}

function _pauseOtherStudioAudio(exceptEl = null) {
    const scope = document.getElementById('mv-studio-tab-studio');
    if (!scope) return;
    scope.querySelectorAll('audio, video#mv-wiz-player').forEach(a => {
        if (a !== exceptEl && !a.paused) {
            try { a.pause(); } catch {}
        }
    });
}

function _bindMiniPlayers(root) {
    if (!root) return;
    root.querySelectorAll('.mv-mini-player').forEach(box => {
        const audio = box.querySelector('audio');
        const playBtn = box.querySelector('.mv-mini-play-btn');
        const seek = box.querySelector('.mv-mini-seek');
        if (!audio) return;

        let seeking = false;
        playBtn?.addEventListener('click', () => {
            if (!audio.src) return;
            if (!audio.paused && !audio.ended) {
                audio.pause();
            } else {
                _pauseOtherStudioAudio(audio);
                if (audio.ended || (Number.isFinite(audio.duration) && audio.currentTime >= audio.duration)) {
                    audio.currentTime = 0;
                }
                routeMediaElement(audio);
                audio.play().catch(() => {});
            }
        });

        seek?.addEventListener('pointerdown', () => { seeking = true; });
        seek?.addEventListener('pointerup', () => { seeking = false; });
        seek?.addEventListener('input', () => {
            syncRangeFill(seek);
            const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
            if (dur > 0) {
                const target = (Number(seek.value) / 1000) * dur;
                audio.currentTime = target;
                const timeEl = box.querySelector('.mv-mini-time');
                if (timeEl) timeEl.textContent = `${_fmtClock(target)} / ${_fmtClock(dur)}`;
            }
        });
        seek?.addEventListener('change', () => { seeking = false; });

        const sync = () => { if (!seeking) _syncMiniPlayerUi(box); };
        audio.addEventListener('loadedmetadata', sync);
        audio.addEventListener('durationchange', sync);
        audio.addEventListener('timeupdate', sync);
        audio.addEventListener('play', sync);
        audio.addEventListener('pause', sync);
        audio.addEventListener('ended', () => {
            seeking = false;
            _syncMiniPlayerUi(box);
        });
        _syncMiniPlayerUi(box);
    });
}

function _bindStudioInfoTooltips(container) {
    if (!container || container.dataset.mvInfoBound) return;
    container.dataset.mvInfoBound = '1';
    const positionTip = (tip) => {
        const body = tip?.querySelector?.('.breezetts2-info-body');
        if (!body) return;
        body.style.left = '';
        body.style.right = '';
        body.style.top = '';
        body.style.bottom = '';
        body.style.transform = '';
        const rect = body.getBoundingClientRect();
        const vw = window.innerWidth || document.documentElement.clientWidth || 375;
        const vh = window.innerHeight || document.documentElement.clientHeight || 667;
        let dx = 0;
        if (rect.right > vw - 10) dx -= (rect.right - (vw - 10));
        if (rect.left + dx < 10) dx += (10 - (rect.left + dx));
        if (dx !== 0) body.style.transform = `translateX(${Math.round(dx)}px)`;
        if (rect.bottom > vh - 10) {
            body.style.top = 'auto';
            body.style.bottom = 'calc(100% + 6px)';
        }
    };
    container.addEventListener('pointerenter', (e) => {
        const tip = e.target?.closest?.('.breezetts2-info');
        if (tip && container.contains(tip)) positionTip(tip);
    }, true);
    container.addEventListener('click', (e) => {
        const tip = e.target?.closest?.('.breezetts2-info');
        if (!tip || !container.contains(tip)) return;
        e.preventDefault();
        e.stopPropagation();
        const clickedBody = e.target.closest?.('.breezetts2-info-body');
        document.querySelectorAll('.breezetts2-info.is-open').forEach(el => {
            if (el !== tip) el.classList.remove('is-open');
        });
        if (clickedBody) {
            tip.classList.add('is-open');
            positionTip(tip);
            return;
        }
        const willOpen = !tip.classList.contains('is-open');
        tip.classList.toggle('is-open', willOpen);
        if (willOpen) positionTip(tip);
        else if (typeof tip.blur === 'function') tip.blur();
    });
}

function _computeWaveformPeaks(samples, numBars = 110) {
    if (!samples || !samples.length) return [];
    const blockSize = Math.max(1, Math.floor(samples.length / numBars));
    const peaks = new Array(numBars);
    let maxPeak = 0.001;
    for (let i = 0; i < numBars; i++) {
        const start = i * blockSize;
        const end = Math.min(samples.length, start + blockSize);
        let peak = 0;
        for (let j = start; j < end; j++) {
            const v = Math.abs(samples[j]);
            if (v > peak) peak = v;
        }
        peaks[i] = peak;
        if (peak > maxPeak) maxPeak = peak;
    }
    return peaks.map(p => Math.max(0.08, p / maxPeak));
}

function _stopPreview() {
    if (_previewAudio) {
        _previewAudio.onended = null;
        _previewAudio.onerror = null;
        try { _previewAudio.pause(); } catch {}
        _previewAudio = null;
    }
    if (typeof _previewRevoke === 'function') {
        try { _previewRevoke(); } catch {}
        _previewRevoke = null;
    }
    _previewVoiceId = '';
    document.querySelectorAll('.mv-preview-btn.is-playing').forEach(btn => {
        btn.classList.remove('is-playing');
        btn.innerHTML = mvIcon('play');
    });
    document.querySelectorAll('.mv-cast-banner.is-playing, .mv-voice-row.is-playing').forEach(el => {
        el.classList.remove('is-playing');
    });
}

async function _togglePreviewVoice(voiceId, btnEl) {
    if (!voiceId) return;
    if (_previewVoiceId === voiceId && _previewAudio) {
        _stopPreview();
        return;
    }
    _stopPreview();
    _previewVoiceId = voiceId;
    const settings = _ctx?.getSettings?.() || {};
    const url = resolveVoiceAudioUrl(settings, voiceId);
    if (btnEl) {
        btnEl.classList.add('is-playing');
        btnEl.innerHTML = mvIcon('stop');
        btnEl.closest('.mv-cast-banner, .mv-voice-row')?.classList.add('is-playing');
    }
    let audio = null;
    try {
        const res = await createAudioForUrl(url, { volume: settings.volume ?? 1.0 });
        if (_previewVoiceId !== voiceId) {
            res.revoke();
            return;
        }
        audio = res.audio;
        _previewAudio = audio;
        _previewRevoke = res.revoke;
    } catch (e) {
        if (_previewVoiceId !== voiceId) return;
        console.warn('[MoonVoice Studio] 试听准备失败:', e);
        _stopPreview();
        _toast('error', `试听失败: ${e.message}`);
        return;
    }
    audio.onended = () => {
        if (_previewAudio !== audio) return;
        _stopPreview();
    };
    audio.onerror = () => {
        if (_previewAudio !== audio) return;
        console.warn('[MoonVoice Studio] 试听加载失败:', url, audio.error);
        _stopPreview();
        _toast('error', '音色试听失败，请检查侧车连接');
    };
    try {
        await audio.play();
    } catch (e) {
        if (_previewAudio !== audio) return;
        console.warn('[MoonVoice Studio] 试听播放失败:', e);
        _stopPreview();
        _toast('error', `试听失败: ${e.message}`);
    }
}

let _sidecarConnected = null; // null=未探测, true=已连接, false=未连接

function _isPluginMasterEnabled() {
    return _ctx?.getSettings?.()?.pluginEnabled !== false;
}

function _syncConnectionHeaderAndNav() {
    const overlay = document.getElementById(OVERLAY_ID);
    if (!overlay) return;
    const pluginOn = _isPluginMasterEnabled();
    const disconnected = pluginOn && _sidecarConnected === false;
    overlay.classList.toggle('is-plugin-disabled', !pluginOn);
    overlay.classList.toggle('is-sidecar-disconnected', disconnected);
    const connBtn = overlay.querySelector('#mv-header-connect-btn');
    if (connBtn) {
        connBtn.style.display = disconnected ? 'inline-flex' : 'none';
    }
}

export function setSidecarConnected(connected) {
    _sidecarConnected = Boolean(connected);
    _syncConnectionHeaderAndNav();
    if (_sidecarConnected) {
        const guide = document.getElementById('mv-connect-guide-banner');
        if (guide) guide.style.display = 'none';
    }
}

export async function probeSidecarConnection() {
    if (!_ctx || !_isPluginMasterEnabled()) {
        _syncConnectionHeaderAndNav();
        return false;
    }
    const settings = _ctx.getSettings();
    const url = `${getSidecarOrigin(settings)}/health`;
    try {
        const resp = await fetch(url, { mode: 'cors', signal: AbortSignal.timeout(3000) });
        const ok = Boolean(resp && resp.ok);
        setSidecarConnected(ok);
        return ok;
    } catch {
        setSidecarConnected(false);
        return false;
    }
}

function _openSettingsSubTab(subTab, opts = {}) {
    switchStudioMainTab('settings');
    if (typeof _ctx?.openSettingsSubTab === 'function') {
        _ctx.openSettingsSubTab(subTab, opts);
        return;
    }
    const overlay = document.getElementById(OVERLAY_ID);
    const btn = overlay?.querySelector(`.breezetts2-tab-btn[data-tab="${subTab}"]`);
    if (btn) btn.click();
}

function _renderPluginDisabledState(root) {
    if (!root) return;
    root.innerHTML = `
        <div class="mv-empty-stage mv-plugin-disabled-stage">
            <div class="mv-empty-orb mv-disabled-orb">${mvIcon('bolt')}</div>
            <h3 class="mv-empty-title">插件已关闭</h3>
            <p class="mv-empty-desc">插件已关闭，请到 设置-总控中打开。</p>
            <div class="mv-empty-actions">
                <button type="button" class="mv-pill-btn mv-pill-primary" id="mv-goto-master-toggle">${mvIcon('gear')} 前往 设置 - 总控</button>
            </div>
        </div>
    `;
    root.querySelector('#mv-goto-master-toggle')?.addEventListener('click', () => {
        _openSettingsSubTab('play', { highlightMaster: true });
    });
}

export function refreshStudioPowerState() {
    _syncConnectionHeaderAndNav();
    _syncFloatWorkbenchBtn();
    const overlay = document.getElementById(OVERLAY_ID);
    if (!overlay) return;
    if (_activeMainTab === 'cast') renderCastTab();
    else if (_activeMainTab === 'studio') renderStudioTab();
    else if (_activeMainTab === 'image') renderImageTab();
}

export async function refreshStudioVoices(force = true) {
    if (!_ctx) return [];
    if (!_isPluginMasterEnabled()) return _voicesCache;
    const settings = _ctx.getSettings();
    const url = `${getSidecarOrigin(settings)}/voices`;
    try {
        const resp = await _ctx.fetchWithTimeout(url, { mode: 'cors' });
        if (!resp || !resp.ok) throw new Error(`HTTP ${resp?.status || 0}`);
        const data = await resp.json();
        const list = Array.isArray(data) ? data : (data.voices || []);
        _voicesCache = list.filter(v => v && typeof v === 'object');
        setSidecarConnected(true);
        if (force && typeof _ctx.onVoiceListChanged === 'function') {
            _ctx.onVoiceListChanged(_voicesCache);
        }
    } catch (e) {
        setSidecarConnected(false);
        console.warn('[MoonVoice Studio] 获取音色列表失败:', e);
    }
    return _voicesCache;
}

function _renderBannerAvatarBg(voice) {
    const url = voice ? resolveVoiceAvatarUrl(_ctx.getSettings(), voice) : '';
    if (!url) return '';
    const bust = `${url}${url.includes('?') ? '&' : '?'}v=${Math.floor(Date.now() / 5000)}`;
    return `<div class="mv-banner-bg" aria-hidden="true"><img src="${_esc(bust)}" alt="" loading="lazy" onerror="this.parentElement.remove()"></div>`;
}

function _renderThumbHtml(voice) {
    const url = voice ? resolveVoiceAvatarUrl(_ctx.getSettings(), voice) : '';
    if (url) {
        const bust = `${url}${url.includes('?') ? '&' : '?'}v=${Math.floor(Date.now() / 5000)}`;
        return `<span class="mv-thumb-sq"><img src="${_esc(bust)}" alt="" loading="lazy" onerror="this.style.display='none';this.nextElementSibling.style.display='flex';"><span class="mv-thumb-sq-empty" style="display:none;">${mvIcon('mic')}</span></span>`;
    }
    return `<span class="mv-thumb-sq"><span class="mv-thumb-sq-empty">${mvIcon('mic')}</span></span>`;
}

let _portraitsVersion = Date.now();

async function _refreshPortraitsCache(force = false) {
    if (!_ctx || typeof _ctx.getCardId !== 'function') return;
    const cardId = _ctx.getCardId() || 'default';
    const cardChanged = _portraitsCardId !== cardId;
    if (!force && !cardChanged && _portraitsByChar.size > 0) return;
    _portraitsCardId = cardId;
    if (cardChanged) {
        _portraitsByChar = new Map();
    }
    if (force || cardChanged) _portraitsVersion = Date.now();
    try {
        const sidecarOrigin = getSidecarOrigin(_ctx.getSettings());
        const res = await fetchCardPortraits(sidecarOrigin, cardId);
        if (_portraitsCardId !== cardId) return;
        const next = new Map();
        (res?.items || []).forEach(it => {
            if (it?.char_name) next.set(it.char_name, it);
        });
        _portraitsByChar = next;
    } catch {
        // 侧车未升级立绘接口时保持静默
    }
}

function _renderPortraitEditorView(root, charName) {
    const sidecarOrigin = getSidecarOrigin(_ctx.getSettings());
    const cardId = typeof _ctx.getCardId === 'function' ? _ctx.getCardId() : 'default';
    const cfg = typeof _ctx.getComfyConfig === 'function' ? _ctx.getComfyConfig() : {};
    const pInfo = _portraitsByChar.get(charName);
    const ts = Date.now();
    const origSrc = pInfo?.original_url ? `${sidecarOrigin}${pInfo.original_url}&t=${ts}` : '';
    const cutSrc = pInfo?.cutout_url ? `${sidecarOrigin}${pInfo.cutout_url}&t=${ts}` : '';
    const defaultPrompt = _aiPortraitPrompt || (cfg.portraitTemplate || 'solo，全身立绘，正脸站姿，双手自然下垂，纯色干净背景，五官清晰，平视镜头');

    root.innerHTML = `
        <div class="mv-wiz-card">
            <div class="mv-wiz-header">
                <button type="button" class="mv-pill-btn mv-pill-ghost mv-wiz-back-btn" id="mv-pt-back">${mvIcon('back')}<span>返回声线</span></button>
                <div class="mv-wiz-title">角色立绘（参考母图）· ${_esc(charName)}</div>
                <span style="width:34px;"></span>
            </div>
            <p class="mv-pt-hint">此立绘专用于当前角色卡内该角色的 <b>SnapRef 一致性生图参考</b>，不会覆盖工坊通用音色头像；抠图副本仅用于声线卡无边框展示。</p>
            <div class="mv-pt-grid">
                <div class="mv-pt-preview-col">
                    <div class="mv-pt-preview-box">
                        ${origSrc
                            ? `<img src="${_esc(origSrc)}" alt="角色立绘母图">`
                            : `<div class="mv-wiz-avatar-empty">${mvIcon('camera')}<span>暂未设置角色立绘</span></div>`}
                    </div>
                    ${cutSrc ? `
                        <div class="mv-pt-cutout-mini">
                            <span>声线卡透明抠图预览：</span>
                            <img src="${_esc(cutSrc)}" alt="透明抠图">
                        </div>
                    ` : ''}
                    <div class="mv-pt-btn-row">
                        <input type="file" id="mv-pt-file" accept="image/*" style="display:none;">
                        <button type="button" class="mv-pill-btn mv-pill-ghost" id="mv-pt-upload">${mvIcon('upload')} 上传立绘</button>
                        ${origSrc ? `<button type="button" class="mv-pill-btn mv-pill-ghost" id="mv-pt-matte">${mvIcon('sparkle')} 重新抠图</button>` : ''}
                        ${origSrc ? `<button type="button" class="mv-pill-btn mv-pill-ghost mv-btn-danger" id="mv-pt-delete">${mvIcon('trash')} 清除</button>` : ''}
                    </div>
                </div>
                <div class="mv-pt-gen-col">
                    <div class="mv-field">
                        <label>立绘生成提示词（手动触发，默认 768×1024 竖版全身站姿）</label>
                        <textarea id="mv-pt-prompt" class="mv-studio-textarea" rows="4" placeholder="描述角色外貌、发型、招牌服装、站姿...">${_esc(defaultPrompt)}</textarea>
                    </div>
                    <div class="mv-wiz-footer">
                        <button type="button" class="mv-pill-btn mv-pill-primary" id="mv-pt-gen"${_aiPortraitBusy ? ' disabled' : ''}>
                            ${mvIcon('sparkle')} ${_aiPortraitBusy ? '显存切换并生成中...' : 'ComfyUI 生成立绘'}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    `;

    root.querySelector('#mv-pt-back')?.addEventListener('click', () => {
        _portraitViewChar = '';
        _aiPortraitPrompt = '';
        renderCastTab();
    });

    const pFile = root.querySelector('#mv-pt-file');
    root.querySelector('#mv-pt-upload')?.addEventListener('click', () => pFile?.click());
    pFile?.addEventListener('change', async () => {
        const file = pFile.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = async () => {
            try {
                const res = await saveCardPortrait(sidecarOrigin, {
                    cardId,
                    charName,
                    imageB64: String(reader.result || ''),
                    autoMatting: true,
                });
                if (res?.matting_note) _toast('warning', `立绘已保存，自动抠图提示: ${res.matting_note}`);
                else _toast('success', '立绘已保存并完成无边框抠图');
                await _refreshPortraitsCache(true);
                renderCastTab();
            } catch (err) {
                _toast('error', `上传立绘失败: ${err.message}`);
            }
        };
        reader.readAsDataURL(file);
    });

    root.querySelector('#mv-pt-matte')?.addEventListener('click', async () => {
        try {
            await matteCardPortrait(sidecarOrigin, { cardId, charName });
            _toast('success', '透明抠图已更新');
            await _refreshPortraitsCache(true);
            renderCastTab();
        } catch (err) {
            _toast('error', `抠图失败: ${err.message}`);
        }
    });

    root.querySelector('#mv-pt-delete')?.addEventListener('click', async () => {
        if (!confirm(`确定清除「${charName}」的角色立绘与展示抠图吗？`)) return;
        try {
            await deleteCardPortrait(sidecarOrigin, cardId, charName);
            _toast('success', '已清除角色立绘');
            await _refreshPortraitsCache(true);
            renderCastTab();
        } catch (err) {
            _toast('error', `清除失败: ${err.message}`);
        }
    });

    const pTa = root.querySelector('#mv-pt-prompt');
    pTa?.addEventListener('input', () => { _aiPortraitPrompt = pTa.value; });

    root.querySelector('#mv-pt-gen')?.addEventListener('click', async () => {
        const promptVal = (pTa?.value || '').trim();
        if (!promptVal) {
            _toast('warning', '请先填写立绘提示词');
            return;
        }
        _aiPortraitPrompt = promptVal;
        _aiPortraitBusy = true;
        renderCastTab();
        try {
            const built = buildComfyWorkflow(cfg, {
                prompt: promptVal,
                width: 768,
                height: 1024,
                disableReference: true,
            });
            cfg.lastSeed = built.seed;
            _ctx.saveSettings();
            const genRes = await generateComfyImage(sidecarOrigin, {
                comfyui_origin: cfg.origin || 'http://127.0.0.1:8188',
                workflow: built.workflow,
                free_after: true,
            });
            const saveRes = await saveCardPortrait(sidecarOrigin, {
                cardId,
                charName,
                imageB64: genRes.image_b64,
                autoMatting: true,
            });
            if (saveRes?.matting_note) _toast('warning', `立绘已生成，抠图提示: ${saveRes.matting_note}`);
            else _toast('success', '立绘生成并抠图完成');
            await _refreshPortraitsCache(true);
        } catch (err) {
            _toast('error', `生成立绘失败: ${err.message}`);
        } finally {
            _aiPortraitBusy = false;
            renderCastTab();
        }
    });
}

// ==================== 首页：单列半透明融合角色卡 ====================
function _rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let h = 0, s = 0;
    const l = (max + min) / 2;
    if (max !== min) {
        const d = max - min;
        s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
        if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
        else if (max === g) h = ((b - r) / d + 2) / 6;
        else h = ((r - g) / d + 4) / 6;
    }
    return [h * 360, s, l];
}

function _hslToHex(h, s, l) {
    h = ((h % 360) + 360) % 360 / 360;
    const hue2rgb = (p, q, t) => {
        if (t < 0) t += 1;
        if (t > 1) t -= 1;
        if (t < 1 / 6) return p + (q - p) * 6 * t;
        if (t < 1 / 2) return q;
        if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
        return p;
    };
    let r, g, b;
    if (s === 0) { r = g = b = l; }
    else {
        const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
        const p = 2 * l - q;
        r = hue2rgb(p, q, h + 1 / 3);
        g = hue2rgb(p, q, h);
        b = hue2rgb(p, q, h - 1 / 3);
    }
    const toHex = x => Math.round(Math.max(0, Math.min(255, x * 255))).toString(16).padStart(2, '0');
    return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

async function _extractDominantPortraitColor(imgUrl, isCutout = false) {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = () => reject(new Error('图片加载失败'));
        img.src = imgUrl;
    });
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, size, size);
    const data = ctx.getImageData(0, 0, size, size).data;

    const buckets = Array.from({ length: 24 }, () => ({ count: 0, hSum: 0, sSum: 0, lSum: 0 }));
    const fallback = { count: 0, hSum: 0, sSum: 0, lSum: 0 };
    const xMin = isCutout ? 0 : Math.floor(size * 0.2);
    const xMax = isCutout ? size : Math.ceil(size * 0.8);
    const yMin = isCutout ? 0 : Math.floor(size * 0.15);
    const yMax = isCutout ? size : Math.ceil(size * 0.85);

    for (let y = yMin; y < yMax; y++) {
        for (let x = xMin; x < xMax; x++) {
            const idx = (y * size + x) * 4;
            const a = data[idx + 3];
            if (isCutout && a < 128) continue;
            const [h, s, l] = _rgbToHsl(data[idx], data[idx + 1], data[idx + 2]);
            if (l > 0.90 || l < 0.14) continue;
            if (s < 0.18) {
                fallback.count++;
                fallback.hSum += h;
                fallback.sSum += s;
                fallback.lSum += l;
                continue;
            }
            const bIdx = Math.min(23, Math.floor(h / 15));
            const b = buckets[bIdx];
            b.count++;
            b.hSum += h;
            b.sSum += s;
            b.lSum += l;
        }
    }

    let best = null;
    let bestScore = -1;
    for (const b of buckets) {
        if (b.count < 6) continue;
        const avgS = b.sSum / b.count;
        const avgL = b.lSum / b.count;
        const lBonus = Math.max(0.25, 1 - Math.abs(avgL - 0.54) * 1.4);
        const score = b.count * (0.35 + 0.65 * avgS) * lBonus;
        if (score > bestScore) {
            bestScore = score;
            best = { h: b.hSum / b.count, s: Math.max(0.45, Math.min(0.82, avgS)), l: Math.max(0.48, Math.min(0.70, avgL)) };
        }
    }
    if (!best && fallback.count > 0) {
        best = { h: fallback.hSum / fallback.count, s: Math.min(0.28, fallback.sSum / fallback.count), l: 0.58 };
    }
    return best ? _hslToHex(best.h, best.s, best.l) : null;
}

function _autoFrameCastCutout(img) {
    if (!img || img.dataset.mvFramed === '1') return;
    img.dataset.mvFramed = '1';
    try {
        const cw = 64;
        const ch = 80;
        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, cw, ch);
        const data = ctx.getImageData(0, 0, cw, ch).data;
        let minX = cw, maxX = -1, minY = ch, maxY = -1;
        // 重点统计上半身（前 55% 高度）的实际不透明宽度，区分 Q 版大头与七头身细长立绘
        const scanH = Math.floor(ch * 0.55);
        for (let y = 0; y < scanH; y++) {
            for (let x = 0; x < cw; x++) {
                if (data[(y * cw + x) * 4 + 3] > 28) {
                    if (x < minX) minX = x;
                    if (x > maxX) maxX = x;
                    if (y < minY) minY = y;
                    if (y > maxY) maxY = y;
                }
            }
        }
        if (maxX <= minX) return;
        const widthRatio = (maxX - minX + 1) / cw;
        const topPadRatio = minY / ch;
        // 目标让头肩实体宽度占容器 ~72%：宽头 Q 版保持 1.0，细长七头身自动放大到 ~1.65
        const targetScale = Math.max(1.0, Math.min(1.68, 0.72 / widthRatio));
        const liftPct = topPadRatio > 0.08 ? -Math.round((topPadRatio - 0.04) * 55) : 0;
        const fadeEnd = Math.max(42, Math.min(94, Math.round(92 / targetScale)));
        const fadeStart = Math.max(24, Math.round(fadeEnd * 0.66));
        const maskGrad = `linear-gradient(to bottom, #000 0%, #000 ${fadeStart}%, transparent ${fadeEnd}%)`;
        img.style.webkitMaskImage = maskGrad;
        img.style.maskImage = maskGrad;
        img.style.transformOrigin = 'center top';
        img.style.transform = `translateY(${liftPct}%) scale(${targetScale.toFixed(2)})`;
    } catch {
        // 跨域或 canvas 不可用时保持默认 1.0 比例
    }
}

export function renderCastTab() {
    const root = document.getElementById('mv-studio-tab-cast');
    if (!root || !_ctx) return;

    if (!_isPluginMasterEnabled()) {
        _renderPluginDisabledState(root);
        return;
    }

    if (_portraitViewChar) {
        _renderPortraitEditorView(root, _portraitViewChar);
        return;
    }

    const curPortraitCardId = typeof _ctx.getCardId === 'function' ? (_ctx.getCardId() || 'default') : 'default';
    if (_portraitsCardId !== curPortraitCardId) {
        _refreshPortraitsCache(false).then(() => {
            if (_activeMainTab === 'cast' && !_portraitViewChar) renderCastTab();
        });
    }

    const voiceMap = _ctx.getVoiceMap();
    const characters = _ctx.getMergedCharacterList() || [];

    if (characters.length === 0) {
        root.innerHTML = `
            <div class="mv-empty-stage">
                <div class="mv-empty-orb">${mvIcon('mic')}</div>
                <h3 class="mv-empty-title">开始对话后，才会选择配音</h3>
                <p class="mv-empty-desc">当前对话尚未检测到出场角色。发送或生成一条带台词的消息后，这里会自动展示角色声线卡。</p>
                <div class="mv-empty-actions">
                    <button type="button" class="mv-pill-btn mv-pill-primary" id="mv-empty-goto-studio">${mvIcon('plus')} 先去声坊准备音色</button>
                </div>
            </div>
        `;
        root.querySelector('#mv-empty-goto-studio')?.addEventListener('click', () => switchStudioMainTab('studio'));
        return;
    }

    const voiceById = new Map();
    _voicesCache.forEach(v => {
        const id = v.filename || v.name;
        if (id) voiceById.set(id, v);
    });

    const profiles = typeof _ctx.collectChatCharacterProfiles === 'function'
        ? (_ctx.collectChatCharacterProfiles() || {})
        : {};
    if (_ctx.getSettings?.()?.npcAutoVoice !== false && typeof _ctx.resolveNpcVoice === 'function' && _voicesCache.length) {
        characters.forEach(entry => {
            if (entry?.name && !voiceMap[entry.name]) {
                _ctx.resolveNpcVoice(entry.name, entry.tag, { commit: true, profiles });
            }
        });
    }
    const firstMap = typeof _ctx.getCharacterFirstAppearanceMap === 'function'
        ? (_ctx.getCharacterFirstAppearanceMap() || {})
        : {};

    const cardsHtml = characters.map(entry => {
        const charName = entry.name;
        const vid = voiceMap[charName] || '';
        const voiceObj = vid ? voiceById.get(vid) : null;
        const charColor = _ctx.resolveCharColor(charName) || '#6c8cff';
        const kaomojiOn = _ctx.isCharKaomojiEnabled(charName);
        const isPlaying = _previewVoiceId && _previewVoiceId === vid;

        const prof = profiles[charName] || {};
        const fallbackRawTag = [prof.gender, prof.age].filter(Boolean).join('-') || entry.tag || voiceObj?.tag || '';
        const normTag = typeof _ctx.normalizeVoiceTag === 'function'
            ? (_ctx.normalizeVoiceTag(fallbackRawTag) || fallbackRawTag)
            : fallbackRawTag;
        const idTokens = normTag ? String(normTag).split(/[-/·\s]+/).filter(Boolean).slice(0, 2) : [];
        const idBadgesHtml = idTokens.map(t => `<span class="mv-id-pill">${_esc(t)}</span>`).join('');
        const firstText = firstMap[charName] || '未在正文出场';

        const optionsHtml = `<option value="">未选声线</option>` + _voicesCache.map(v => {
            const id = v.filename || v.name;
            const label = v.tag ? `[${v.tag}] ${v.name || id}` : (v.name || id);
            return `<option value="${_esc(id)}"${id === vid ? ' selected' : ''}>${_esc(label)}</option>`;
        }).join('');

        const charChars = Array.from(String(charName || ''));
        const displayCharName = charChars.length > 4 ? `${charChars.slice(0, 4).join('')}...` : charName;
        const pInfo = _portraitsByChar.get(charName);
        const sidecarOrigin = getSidecarOrigin(_ctx.getSettings());
        const cutoutBgUrl = pInfo?.cutout_url ? `${sidecarOrigin}${pInfo.cutout_url}&v=${_portraitsVersion}` : '';
        const origBgUrl = pInfo?.original_url ? `${sidecarOrigin}${pInfo.original_url}&v=${_portraitsVersion}` : '';
        const comfyCfg = _getComfyCfg();
        const comfyEnabled = comfyCfg.enabled !== false;
        const cardIdForCast = typeof _ctx.getCardId === 'function' ? _ctx.getCardId() : 'default';
        const chassisTags = comfyEnabled ? getCharChassisTags(comfyCfg, cardIdForCast, charName) : [];
        const hasFlatPortrait = comfyEnabled && !cutoutBgUrl && Boolean(origBgUrl);
        const cardBgHtml = !comfyEnabled
            ? _renderBannerAvatarBg(voiceObj)
            : (cutoutBgUrl
                ? `<img class="mv-cast-cutout-img" crossorigin="anonymous" src="${_esc(cutoutBgUrl)}" alt="" aria-hidden="true">`
                : (origBgUrl ? `<img class="mv-cast-flat-img" src="${_esc(origBgUrl)}" alt="" aria-hidden="true">` : _renderBannerAvatarBg(voiceObj)));
        const portraitHitboxHtml = (comfyEnabled && pInfo)
            ? `<button type="button" class="mv-cast-portrait-hitbox" data-char="${_esc(charName)}" title="点击查看/切换/删除「${_esc(charName)}」的历史立绘"></button>`
            : '';

        return `
            <div class="mv-cast-banner${vid ? '' : ' is-unbound'}${isPlaying ? ' is-playing' : ''}${(comfyEnabled && cutoutBgUrl) ? ' has-cutout' : ''}${hasFlatPortrait ? ' has-portrait-flat' : ''}" data-char="${_esc(charName)}">
                ${cardBgHtml}
                ${portraitHitboxHtml}
                <div class="mv-banner-content">
                    <div class="mv-banner-rows">
                        <div class="mv-banner-row1">
                            <div class="mv-banner-left">
                                <input type="color" class="mv-color-circle" data-char="${_esc(charName)}" value="${_esc(charColor)}" title="点击更换角色颜色">
                                <span class="mv-banner-name" title="${_esc(charName)}">${_esc(displayCharName)}</span>
                                ${idBadgesHtml ? `<div class="mv-id-badges">${idBadgesHtml}</div>` : ''}
                                ${chassisTags.length ? `<span class="mv-cast-chassis-sep" aria-hidden="true"></span><span class="mv-cast-chassis-tags" title="${_esc(chassisTags.join(' · '))}">${_esc(chassisTags.join(' · '))}</span>` : ''}
                            </div>
                            <button type="button" class="mv-bare-btn mv-cast-del-btn" data-char="${_esc(charName)}" title="删除该角色卡片">${mvIcon('trash')}</button>
                        </div>
                        <div class="mv-banner-row2">
                            <div class="mv-select-box">
                                <select class="mv-banner-select" data-char="${_esc(charName)}" title="直接选择声线">${optionsHtml}</select>
                                <button type="button" class="mv-select-play-btn mv-preview-btn${isPlaying ? ' is-playing' : ''}" data-voice-id="${_esc(vid)}" title="试听当前声线" ${vid ? '' : 'disabled'}>
                                    ${mvIcon(isPlaying ? 'stop' : 'play')}
                                </button>
                            </div>
                            <div class="mv-banner-actions">
                                <button type="button" class="mv-bare-btn mv-cast-kaomoji-btn${kaomojiOn ? ' is-active' : ''}" data-char="${_esc(charName)}" title="${kaomojiOn ? '颜文字已开启' : '颜文字已关闭'}">颜字</button>
                                ${comfyEnabled ? `<button type="button" class="mv-bare-btn mv-cast-portrait-btn${pInfo ? ' is-active' : ''}" data-char="${_esc(charName)}" title="${pInfo ? '去图坊更换角色立绘' : '去图坊生成/绑定角色立绘'}">${mvIcon('camera')}</button>` : ''}
                                <button type="button" class="mv-bare-btn mv-cast-edit-btn" data-char="${_esc(charName)}" data-voice-id="${_esc(vid)}" title="${vid ? '编辑该音色（逐字稿/头像）' : '为此角色新建音色'}">${mvIcon('edit')}</button>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        `;
    }).join('');

    const castComfyCfg = _getComfyCfg();
    const castComfyOn = castComfyCfg.enabled !== false;
    const castCurPreset = castComfyCfg.sizePreset || '768x1024';
    const castSizeOptsHtml = COMFY_SIZE_PRESETS.filter(p => p.id !== 'custom').map(p => {
        const shortLbl = p.label.split(' ')[0] + ' ' + (p.label.split(' ')[1] || '');
        return `<option value="${_esc(p.id)}"${p.id === castCurPreset ? ' selected' : ''}>${_esc(shortLbl.trim())}</option>`;
    }).join('') + (castCurPreset === 'custom' ? `<option value="custom" selected>${castComfyCfg.width || 768}×${castComfyCfg.height || 1024}</option>` : '');

    root.innerHTML = `
        <div class="mv-atelier-bar">
            <div class="mv-atelier-heading">
                <span>角色绑定</span>
                <span class="mv-count-badge">${characters.length}</span>
            </div>
            <div class="mv-atelier-actions">
                ${castComfyOn ? `<select id="mv-cast-next-size" class="mv-cast-size-sel" title="控制下一张生图的尺寸与比例">${castSizeOptsHtml}</select>` : ''}
                ${castComfyOn ? `<button type="button" class="mv-bare-text-btn mv-cast-quiet-btn" id="mv-cast-auto-color" title="从已绑定角色立绘中自动提取视觉主色">${mvIcon('palette')}<span>取色</span></button>` : ''}
                <button type="button" class="mv-bare-text-btn mv-cast-quiet-btn" id="mv-cast-refresh" title="同步角色列表">${mvIcon('refresh')}<span>同步</span></button>
            </div>
        </div>
        <div class="mv-cast-list-1col">${cardsHtml}</div>
    `;

    root.querySelector('#mv-cast-next-size')?.addEventListener('change', (e) => {
        const val = e.target.value;
        const cfg = _getComfyCfg();
        const preset = COMFY_SIZE_PRESETS.find(p => p.id === val);
        if (preset && preset.id !== 'custom') {
            cfg.sizePreset = preset.id;
            cfg.width = preset.width;
            cfg.height = preset.height;
            _saveComfySettings();
            _toast('info', `下一张生图尺寸已设为 ${preset.width}×${preset.height}`);
        }
    });

    root.querySelector('#mv-cast-auto-color')?.addEventListener('click', async () => {
        const btn = root.querySelector('#mv-cast-auto-color');
        if (btn) btn.disabled = true;
        const sidecarOrigin = getSidecarOrigin(_ctx.getSettings());
        let updated = 0;
        for (const chItem of characters) {
            const charName = typeof chItem === 'string' ? chItem : (chItem?.name || '');
            if (!charName) continue;
            const pInfo = _portraitsByChar.get(charName);
            if (!pInfo) continue;
            const isCutout = Boolean(pInfo.cutout_url);
            const url = isCutout
                ? `${sidecarOrigin}${pInfo.cutout_url}&v=${_portraitsVersion}`
                : (pInfo.original_url ? `${sidecarOrigin}${pInfo.original_url}&v=${_portraitsVersion}` : '');
            if (!url) continue;
            try {
                const hex = await _extractDominantPortraitColor(url, isCutout);
                if (hex && typeof _ctx.setCharColor === 'function') {
                    _ctx.setCharColor(charName, hex);
                    updated++;
                }
            } catch {}
        }
        if (btn) btn.disabled = false;
        if (updated > 0) {
            renderCastTab();
            if (typeof _ctx.refreshAllMessages === 'function') _ctx.refreshAllMessages();
            _toast('success', `已为 ${updated} 位已绑定立绘的角色匹配主色`);
        } else {
            _toast('info', '当前角色卡暂未绑定角色立绘，请先在「图坊」或「编辑」中绑定立绘');
        }
    });

    root.querySelector('#mv-cast-refresh')?.addEventListener('click', async () => {
        if (typeof _ctx.syncCastCharacters === 'function') _ctx.syncCastCharacters();
        await Promise.all([refreshStudioVoices(true), _refreshPortraitsCache(true)]);
        renderCastTab();
    });
    root.querySelector('#mv-cast-new-voice-btn')?.addEventListener('click', () => {
        switchStudioMainTab('studio');
        openVoiceWizard('create');
    });
    root.querySelectorAll('.mv-preview-btn').forEach(btn => {
        btn.addEventListener('click', e => {
            e.stopPropagation();
            _togglePreviewVoice(btn.dataset.voiceId, btn);
        });
    });
    root.querySelectorAll('.mv-color-circle').forEach(inp => {
        inp.addEventListener('change', () => {
            if (typeof _ctx.setCharColor === 'function') {
                _ctx.setCharColor(inp.dataset.char, inp.value);
            }
        });
    });
    root.querySelectorAll('.mv-first-snippet').forEach(el => {
        let down = false;
        let startX = 0;
        let startLeft = 0;
        el.addEventListener('pointerdown', e => {
            if (e.pointerType === 'touch') return; // 触屏走原生顺滑横向滚动
            down = true;
            startX = e.clientX;
            startLeft = el.scrollLeft;
            el.classList.add('is-dragging');
            el.setPointerCapture(e.pointerId);
        });
        el.addEventListener('pointermove', e => {
            if (!down) return;
            el.scrollLeft = startLeft - (e.clientX - startX);
        });
        const stopDrag = () => {
            if (!down) return;
            down = false;
            el.classList.remove('is-dragging');
        };
        el.addEventListener('pointerup', stopDrag);
        el.addEventListener('pointercancel', stopDrag);
    });
    root.querySelectorAll('.mv-banner-select').forEach(sel => {
        sel.addEventListener('change', () => {
            const ch = sel.dataset.char;
            const val = sel.value;
            const map = _ctx.getVoiceMap();
            const srcMap = _ctx.getVoiceSourceMap();
            if (val) {
                map[ch] = val;
                srcMap[ch] = 'manual';
            } else {
                delete map[ch];
                delete srcMap[ch];
            }
            _ctx.saveSettings();
            if (typeof _ctx.onCharacterVoiceChanged === 'function') {
                _ctx.onCharacterVoiceChanged(ch, val);
            }
            renderCastTab();
        });
    });
    root.querySelectorAll('.mv-cast-cutout-img').forEach(img => {
        if (img.complete && img.naturalWidth > 0) _autoFrameCastCutout(img);
        else img.addEventListener('load', () => _autoFrameCastCutout(img), { once: true });
    });
    root.querySelectorAll('.mv-cast-del-btn').forEach(btn => {
        btn.addEventListener('click', async (e) => {
            e.stopPropagation();
            const ch = btn.dataset.char || '';
            if (!ch) return;
            const ok = await _openGlassConfirmModal({
                title: '删除角色卡片',
                message: `确定要删除角色「${ch}」的绑定卡片吗？`,
                detail: '将清除该角色在当前角色卡中的声线绑定与卡片显示，图坊内已保存的历史立绘原图不受影响。',
                confirmText: '确认删除',
                cancelText: '取消',
                danger: true,
            });
            if (!ok) return;
            if (typeof _ctx.deleteCastCharacter === 'function') {
                _ctx.deleteCastCharacter(ch);
            }
            renderCastTab();
        });
    });
    root.querySelectorAll('.mv-cast-portrait-hitbox').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const ch = btn.dataset.char || '';
            if (ch) _openPortraitHistoryModal(ch);
        });
    });
    root.querySelectorAll('.mv-cast-portrait-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const ch = btn.dataset.char || '';
            _quickBindTargetChar = ch;
            _imgLabBindChar = ch;
            _imgLabViewMode = 'library';
            _saveComfySettings();
            switchStudioMainTab('image');
        });
    });
    root.querySelectorAll('.mv-cast-kaomoji-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const ch = btn.dataset.char;
            const next = !_ctx.isCharKaomojiEnabled(ch);
            _ctx.setCharKaomojiEnabled(ch, next);
            renderCastTab();
        });
    });
    root.querySelectorAll('.mv-cast-edit-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const ch = btn.dataset.char || '';
            const vid = btn.dataset.voiceId || '';
            const voiceObj = vid ? voiceById.get(vid) : null;
            switchStudioMainTab('studio');
            openVoiceWizard('edit', voiceObj || null, ch, 'cast');
        });
    });
}

// ==================== 工坊：音色库与可视化向导 ====================
function _resetWizardMedia() {
    if (_mediaUrl) { try { URL.revokeObjectURL(_mediaUrl); } catch {} }
    if (_normPreviewUrl) { try { URL.revokeObjectURL(_normPreviewUrl); } catch {} }
    if (_avatarPreviewUrl && _avatarPreviewUrl.startsWith('blob:')) {
        try { URL.revokeObjectURL(_avatarPreviewUrl); } catch {}
    }
    _mediaFile = null;
    _mediaUrl = '';
    _mediaIsVideo = false;
    _mediaDuration = 0;
    _decodedPcm = null;
    _waveformPeaks = [];
    _normResult = null;
    _normWavBlob = null;
    _normPreviewUrl = '';
    _avatarBlob = null;
    _avatarPreviewUrl = '';
    _avatarCleared = false;
    _framePickerOpen = false;
    _frameTimeSec = 0;
    _cropperOpen = false;
    _cropSourceEl = null;
}

export function openVoiceWizard(mode = 'create', voiceObj = null, bindChar = '', returnTab = 'studio') {
    _resetWizardMedia();
    _wizardOpen = true;
    _wizardReturnTab = returnTab === 'cast' ? 'cast' : 'studio';
    _wizardMode = mode;
    _editTargetVoice = voiceObj;
    _wizardBindChar = bindChar || '';
    if (mode === 'edit') {
        _wizardStep = 3;
        if (voiceObj) {
            _wizardName = voiceObj.name || '';
            _wizardTag = voiceObj.tag || '';
            _wizardRefText = voiceObj.ref_text || '';
            _avatarPreviewUrl = resolveVoiceAvatarUrl(_ctx.getSettings(), voiceObj);
        } else {
            _wizardName = bindChar || '';
            _wizardTag = '';
            _wizardRefText = '';
        }
    } else {
        _wizardStep = 1;
        _wizardName = bindChar || '';
        _wizardTag = '';
        _wizardRefText = '';
    }
    renderStudioTab();
}

function _closeWizard() {
    const returnTab = _wizardReturnTab;
    _resetWizardMedia();
    _wizardOpen = false;
    _wizardReturnTab = 'studio';
    _editTargetVoice = null;
    _wizardBindChar = '';
    if (returnTab === 'cast') {
        switchStudioMainTab('cast');
    } else {
        renderStudioTab();
    }
}

function _recomputeNormalizedAudio() {
    if (!_decodedPcm) return;
    _normResult = sliceAndNormalizePcm(_decodedPcm, _decodedRate, _trimStart, _trimEnd, {
        targetDbfs: -18,
        manualGainDb: _manualGainDb,
    });
    _normWavBlob = encodeWavMono16(_normResult.samples, _normResult.sampleRate);
    if (_normPreviewUrl) { try { URL.revokeObjectURL(_normPreviewUrl); } catch {} }
    _normPreviewUrl = URL.createObjectURL(_normWavBlob);

    const statEl = document.getElementById('mv-wiz-loudness-stats');
    const audioEl = document.getElementById('mv-wiz-norm-audio');
    if (statEl && _normResult) {
        statEl.innerHTML = `
            <div class="mv-metric-box">
                <span class="mv-metric-lbl">原始</span>
                <strong class="mv-metric-val">${_normResult.rawRmsDbfs} <small>dBFS</small></strong>
            </div>
            <div class="mv-metric-box is-good">
                <span class="mv-metric-lbl">均衡后</span>
                <strong class="mv-metric-val">${_normResult.outRmsDbfs} <small>dBFS</small></strong>
            </div>
            <div class="mv-metric-box">
                <span class="mv-metric-lbl">峰值</span>
                <strong class="mv-metric-val">${_normResult.outPeakDbfs} <small>dBFS</small></strong>
            </div>
        `;
    }
    if (audioEl && _normPreviewUrl) {
        try { audioEl.pause(); } catch {}
        audioEl.src = _normPreviewUrl;
        audioEl.currentTime = 0;
        _syncMiniPlayerUi(audioEl.closest('.mv-mini-player'));
    }
}

function _drawWaveformCanvas(playheadSec = null) {
    const canvas = document.getElementById('mv-wave-canvas');
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(260, Math.round(rect.width || 480));
    const h = 104;
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const dur = Math.max(0.5, _mediaDuration || 10);
    const xStart = (_trimStart / dur) * w;
    const xEnd = (_trimEnd / dur) * w;

    // 选区背景高亮
    ctx.fillStyle = 'rgba(110, 152, 255, 0.14)';
    ctx.fillRect(xStart, 6, Math.max(4, xEnd - xStart), h - 12);

    // 绘制波形柱
    const peaks = _waveformPeaks.length ? _waveformPeaks : new Array(90).fill(0.25);
    const step = w / peaks.length;
    const barW = Math.max(2, step * 0.56);
    const midY = h / 2;
    for (let i = 0; i < peaks.length; i++) {
        const bx = i * step + (step - barW) / 2;
        const barH = Math.max(6, peaks[i] * (h - 26));
        const inSel = bx + barW >= xStart && bx <= xEnd;
        ctx.fillStyle = inSel ? 'rgba(142, 180, 255, 0.95)' : 'rgba(255, 255, 255, 0.22)';
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(bx, midY - barH / 2, barW, barH, barW / 2);
        else ctx.rect(bx, midY - barH / 2, barW, barH);
        ctx.fill();
    }

    // 左右手柄竖线与把头
    const drawHandle = (x, isLeft) => {
        ctx.fillStyle = '#7aa7ff';
        ctx.fillRect(x - 1.5, 4, 3, h - 8);
        ctx.beginPath();
        ctx.arc(x, isLeft ? 14 : h - 14, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#0f131b';
        ctx.fillRect(x - 1, (isLeft ? 14 : h - 14) - 3, 2, 6);
    };
    drawHandle(Math.max(7, Math.min(w - 7, xStart)), true);
    drawHandle(Math.max(7, Math.min(w - 7, xEnd)), false);

    // 播放指针
    if (playheadSec !== null && playheadSec >= 0) {
        const px = Math.max(0, Math.min(w, (playheadSec / dur) * w));
        ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
        ctx.fillRect(px - 1, 2, 2, h - 4);
    }

    const readEl = document.getElementById('mv-wave-readout');
    if (readEl) {
        const len = Math.max(0.2, _trimEnd - _trimStart);
        const good = len >= 3 && len <= 12;
        readEl.innerHTML = `
            <span>起点 <b>${_fmtTime(_trimStart)}</b></span>
            <span class="mv-wave-dur${good ? ' is-good' : ''}">已选 <b>${len.toFixed(1)}s</b>${good ? ' · 最佳' : ' · 建议 3~12s'}</span>
            <span>终点 <b>${_fmtTime(_trimEnd)}</b></span>
        `;
    }
}

function _drawCropperPreview() {
    const canvas = document.getElementById('mv-crop-canvas');
    if (!canvas || !_cropSourceEl) return;
    const size = 240;
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    const sw = _cropSourceEl.videoWidth || _cropSourceEl.naturalWidth || _cropSourceEl.width;
    const sh = _cropSourceEl.videoHeight || _cropSourceEl.naturalHeight || _cropSourceEl.height;
    if (!sw || !sh) return;

    ctx.clearRect(0, 0, size, size);
    const baseScale = Math.max(size / sw, size / sh);
    const scale = baseScale * Math.max(1, _cropZoom);
    const dw = sw * scale;
    const dh = sh * scale;
    const dx = (size - dw) / 2 + _cropPanX;
    const dy = (size - dh) / 2 + _cropPanY;
    ctx.drawImage(_cropSourceEl, dx, dy, dw, dh);
}

function _renderChassisBoxHtml(cfg, activeSet, prefix, extraFooterHtml = '') {
    const groups = getChassisGroups(cfg);
    const knownTags = new Set(groups.flatMap(g => g.tags || []));
    const orphanTags = Array.from(activeSet).filter(t => t && !knownTags.has(t));
    const orphanHtml = orphanTags.length ? `
        <details class="mv-chassis-group mv-chassis-group-fold" data-grp-id="__orphan__" open>
            <summary class="mv-chassis-ghead"><span class="mv-chassis-glabel">已选（未在词库，点一下可移除）</span></summary>
            <div class="mv-chassis-pills">${orphanTags.map(t => `<button type="button" class="mv-chassis-pill is-on" data-tag="${_esc(t)}">${_esc(t)}</button>`).join('')}</div>
        </details>` : '';
    const groupsHtml = groups.map(g => `
        <details class="mv-chassis-group mv-chassis-group-fold" data-grp-id="${_esc(g.id)}">
            <summary class="mv-chassis-ghead"><span class="mv-chassis-glabel">${_esc(g.label)}</span></summary>
            <div class="mv-chassis-pills">${g.tags.map(t => `<button type="button" class="mv-chassis-pill${activeSet.has(t) ? ' is-on' : ''}" data-tag="${_esc(t)}">${_esc(t)}</button>`).join('')}</div>
        </details>`).join('') + orphanHtml;
    return `
        <div class="mv-chassis-wrap">
            <details class="mv-chassis-box" id="${prefix}-chassis-box">
                <summary>角色底盘语料库</summary>
                <div class="mv-chassis-body">
                    <div id="${prefix}-chassis-groups">${groupsHtml}</div>
                    <div class="mv-chassis-add-row">
                        <input type="text" id="${prefix}-chassis-new" class="mv-studio-input" placeholder="添加底盘词（如：九尾狐、二头身、透明幽灵）">
                        <button type="button" class="mv-pill-btn mv-pill-ghost" id="${prefix}-chassis-add">+ 添加</button>
                        <button type="button" class="mv-pill-btn mv-pill-ghost" id="${prefix}-chassis-manage" title="编辑/新增分类与词条">✎ 管理</button>
                    </div>
                    ${extraFooterHtml}
                </div>
            </details>
            <div class="mv-chassis-selected-bar" id="${prefix}-chassis-selected">${renderSelectedChassisBarHtml(activeSet)}</div>
        </div>
    `;
}

function _bindChassisBoxEvents(root, { cfg, activeSet, prefix, onChange }) {
    const groupsEl = root.querySelector(`#${prefix}-chassis-groups`);
    const summaryEl = root.querySelector(`#${prefix}-chassis-summary`);
    const selectedEl = root.querySelector(`#${prefix}-chassis-selected`);
    const manageBtn = root.querySelector(`#${prefix}-chassis-manage`);
    let manageMode = false;
    const openIds = new Set();
    const saveOpen = () => groupsEl?.querySelectorAll('details.mv-chassis-group-fold').forEach(d => {
        const gid = d.dataset.grpId || '';
        if (gid && gid !== '__orphan__') { if (d.open) openIds.add(gid); else openIds.delete(gid); }
    });
    const syncPills = () => groupsEl?.querySelectorAll('.mv-chassis-pill').forEach(b => b.classList.toggle('is-on', activeSet.has(b.dataset.tag || '')));
    const updateSummary = () => {
        if (summaryEl) summaryEl.textContent = '';
        if (selectedEl) {
            selectedEl.innerHTML = renderSelectedChassisBarHtml(activeSet);
            bindSelectedChassisBarEvents(selectedEl, activeSet, () => { syncPills(); updateSummary(); onChange?.(); });
        }
    };
    const commitGroups = (groups, openId = '') => {
        saveOpen(); if (openId) openIds.add(openId);
        saveChassisGroups(cfg, groups); _saveComfySettings(); reRenderGroups(); onChange?.();
    };
    const reRenderGroups = () => {
        if (!groupsEl) return;
        saveOpen();
        const groups = getChassisGroups(cfg);
        const groupsHtml = groups.map((g, gi) => {
            const builtin = BUILTIN_CHASSIS_GROUP_IDS.has(g.id);
            const acts = manageMode ? `<span class="mv-chassis-gacts"><button type="button" class="mv-bare-btn mv-chassis-gedit" data-gidx="${gi}" title="重命名分类">✎</button><button type="button" class="mv-bare-btn mv-chassis-gaddtag" data-gidx="${gi}" title="在此分类下新增词条">+词</button>${!builtin ? `<button type="button" class="mv-bare-btn mv-chassis-gdel" data-gidx="${gi}" title="删除此自定义分类">×</button>` : ''}</span>` : '';
            const pills = g.tags.map((t, ti) => manageMode
                ? `<span class="mv-chassis-custom-wrap"><button type="button" class="mv-chassis-pill${activeSet.has(t) ? ' is-on' : ''}" data-tag="${_esc(t)}">${_esc(t)}</button><button type="button" class="mv-chassis-del" data-gidx="${gi}" data-tidx="${ti}" title="删除词条">×</button></span>`
                : `<button type="button" class="mv-chassis-pill${activeSet.has(t) ? ' is-on' : ''}" data-tag="${_esc(t)}">${_esc(t)}</button>`
            ).join('');
            return `<details class="mv-chassis-group mv-chassis-group-fold" data-grp-idx="${gi}" data-grp-id="${_esc(g.id)}"${openIds.has(g.id) ? ' open' : ''}><summary class="mv-chassis-ghead"><span class="mv-chassis-glabel">${_esc(g.label)}</span>${acts}</summary><div class="mv-chassis-pills">${pills}</div></details>`;
        }).join('');
        const known = new Set(groups.flatMap(g => g.tags || []));
        const orphans = Array.from(activeSet).filter(t => t && !known.has(t));
        const orphanHtml = orphans.length ? `<details class="mv-chassis-group mv-chassis-group-fold" data-grp-id="__orphan__" open><summary class="mv-chassis-ghead"><span class="mv-chassis-glabel">已选（未在词库，点一下可移除）</span></summary><div class="mv-chassis-pills">${orphans.map(t => `<button type="button" class="mv-chassis-pill is-on" data-tag="${_esc(t)}">${_esc(t)}</button>`).join('')}</div></details>` : '';
        const footHtml = manageMode ? `<div class="mv-chassis-manage-bar"><input type="text" id="${prefix}-chassis-newcat" class="mv-studio-input" placeholder="输入新分类名（如：武器/瞳色）"><button type="button" class="mv-pill-btn mv-pill-ghost" id="${prefix}-chassis-addcat">+ 新建分类</button><button type="button" class="mv-pill-btn mv-pill-ghost" id="${prefix}-chassis-reset">恢复默认</button></div>` : '';
        groupsEl.innerHTML = groupsHtml + orphanHtml + footHtml;
        bindPills(); updateSummary();
    };
    const bindPills = () => {
        if (!groupsEl) return;
        groupsEl.querySelectorAll('details.mv-chassis-group-fold').forEach(d => {
            d.addEventListener('toggle', () => {
                const gid = d.dataset.grpId || '';
                if (gid && gid !== '__orphan__') { if (d.open) openIds.add(gid); else openIds.delete(gid); }
            });
        });
        groupsEl.querySelectorAll('.mv-chassis-pill').forEach(btn => {
            btn.onclick = () => {
                const t = btn.dataset.tag || '';
                if (!t) return;
                if (activeSet.has(t)) activeSet.delete(t); else activeSet.add(t);
                btn.classList.toggle('is-on', activeSet.has(t));
                updateSummary(); onChange?.();
            };
        });
        groupsEl.querySelectorAll('.mv-chassis-del').forEach(btn => {
            btn.onclick = (e) => {
                e.stopPropagation();
                const gi = Number(btn.dataset.gidx), ti = Number(btn.dataset.tidx);
                const groups = getChassisGroups(cfg);
                if (!groups[gi]) return;
                const removed = groups[gi].tags.splice(ti, 1)[0];
                if (removed) activeSet.delete(removed);
                commitGroups(groups, groups[gi].id);
            };
        });
        groupsEl.querySelectorAll('.mv-chassis-gedit').forEach(btn => {
            btn.onclick = (e) => {
                e.preventDefault(); e.stopPropagation();
                const gi = Number(btn.dataset.gidx), groups = getChassisGroups(cfg);
                if (!groups[gi]) return;
                const next = (window.prompt('修改分类名称：', groups[gi].label) || '').trim();
                if (!next) return;
                groups[gi].label = next; commitGroups(groups, groups[gi].id);
            };
        });
        groupsEl.querySelectorAll('.mv-chassis-gaddtag').forEach(btn => {
            btn.onclick = (e) => {
                e.preventDefault(); e.stopPropagation();
                const gi = Number(btn.dataset.gidx), groups = getChassisGroups(cfg);
                if (!groups[gi]) return;
                const next = (window.prompt(`在「${groups[gi].label}」下添加词条：`, '') || '').trim();
                if (!next) return;
                if (!groups[gi].tags.includes(next)) groups[gi].tags.push(next);
                activeSet.add(next); commitGroups(groups, groups[gi].id);
            };
        });
        groupsEl.querySelectorAll('.mv-chassis-gdel').forEach(btn => {
            btn.onclick = (e) => {
                e.preventDefault(); e.stopPropagation();
                const gi = Number(btn.dataset.gidx), groups = getChassisGroups(cfg);
                if (!groups[gi] || BUILTIN_CHASSIS_GROUP_IDS.has(groups[gi].id)) return;
                if (!window.confirm(`确定删除自定义分类「${groups[gi].label}」？`)) return;
                (groups[gi].tags || []).forEach(t => activeSet.delete(t));
                groups.splice(gi, 1); commitGroups(groups);
            };
        });
        groupsEl.querySelector(`#${prefix}-chassis-addcat`)?.addEventListener('click', () => {
            const label = (groupsEl.querySelector(`#${prefix}-chassis-newcat`)?.value || '').trim();
            if (!label) return;
            const groups = getChassisGroups(cfg), newId = `cat_${Date.now().toString(36)}`;
            groups.push({ id: newId, label, tags: [] }); commitGroups(groups, newId);
        });
        groupsEl.querySelector(`#${prefix}-chassis-reset`)?.addEventListener('click', () => {
            if (!window.confirm('恢复为默认语料库分类与词条？（已选中的词条会保留）')) return;
            delete cfg.chassisGroups; cfg.customChassisTags = [];
            _saveComfySettings(); reRenderGroups(); onChange?.();
        });
    };
    if (manageBtn) {
        manageBtn.onclick = () => {
            manageMode = !manageMode;
            manageBtn.classList.toggle('is-active', manageMode);
            manageBtn.textContent = manageMode ? '✓ 完成' : '✎ 管理';
            reRenderGroups();
        };
    }
    if (groupsEl && !groupsEl.children.length) reRenderGroups();
    else { bindPills(); updateSummary(); }
    const addBtn = root.querySelector(`#${prefix}-chassis-add`);
    if (addBtn) {
        addBtn.onclick = () => {
            const inp = root.querySelector(`#${prefix}-chassis-new`);
            const val = (inp?.value || '').trim();
            if (!val) return;
            const groups = getChassisGroups(cfg);
            let customGrp = groups.find(g => g.id === 'custom' || g.label === '自定义词条');
            if (!customGrp) { customGrp = { id: 'custom', label: '自定义词条', tags: [] }; groups.push(customGrp); }
            if (!customGrp.tags.includes(val)) customGrp.tags.push(val);
            activeSet.add(val); if (inp) inp.value = '';
            commitGroups(groups, customGrp.id);
        };
    }
    return { reRenderGroups, updateSummary };
}

function _renderSliderLoraBoxHtml(cfg, valuesObj, prefix, extraFooterHtml = '') {
    const defs = getSliderLoraDefs(cfg);
    const activeCount = defs.filter(d => d.loraName && Math.abs(Number(valuesObj?.[d.id] ?? 0)) > 0.001).length;
    const rowsHtml = defs.map(d => {
        const val = Number(valuesObj?.[d.id] ?? 0);
        const loraOpts = `<option value="">未绑定 LoRA（拖拽前请先选模型）</option>` + _lorasCache.map(name =>
            `<option value="${_esc(name)}"${name === d.loraName ? ' selected' : ''}>${_esc(name)}</option>`
        ).join('');
        return `
            <div class="mv-slora-row" data-slider-id="${_esc(d.id)}">
                <div class="mv-slora-top">
                    <span class="mv-slora-name">${_esc(d.label)}</span>
                    <div class="mv-slora-num-wrap">
                        <input type="number" class="mv-studio-input mv-slora-num" data-slider-id="${_esc(d.id)}" min="${d.min}" max="${d.max}" step="${d.step}" value="${val}">
                        <button type="button" class="mv-bare-btn mv-slora-zero" data-slider-id="${_esc(d.id)}" title="归零">0</button>
                        ${d.isDefault ? '' : `<button type="button" class="mv-bare-btn mv-slora-del" data-slider-id="${_esc(d.id)}" title="删除此滑块项">×</button>`}
                    </div>
                </div>
                <input type="range" class="mv-slora-range" data-slider-id="${_esc(d.id)}" min="${d.min}" max="${d.max}" step="${d.step}" value="${val}">
                <select class="mv-studio-select mv-slora-lora-sel" data-slider-id="${_esc(d.id)}" title="绑定 ComfyUI 滑块 LoRA">${loraOpts}</select>
            </div>
        `;
    }).join('');
    return `
        <details class="mv-chassis-box mv-slora-box" id="${prefix}-slora-box">
            <summary>特殊体型滑块 LoRA（-10 ~ +10，可叠加）<span id="${prefix}-slora-summary">${activeCount ? ` · 生效 ${activeCount} 项` : ''}</span></summary>
            <div class="mv-chassis-body">
                <div class="mv-slora-list" id="${prefix}-slora-list">${rowsHtml}</div>
                <div class="mv-chassis-add-row">
                    <input type="text" id="${prefix}-slora-new-name" class="mv-studio-input" placeholder="新增滑块名称（如：臀围、尾巴粗细）">
                    <button type="button" class="mv-pill-btn mv-pill-ghost" id="${prefix}-slora-add">+ 添加滑块</button>
                    <button type="button" class="mv-pill-btn mv-pill-ghost" id="${prefix}-slora-refresh" title="从 ComfyUI 刷新 LoRA 列表">刷新LoRA</button>
                </div>
                ${extraFooterHtml}
            </div>
        </details>
    `;
}

function _bindSliderLoraBoxEvents(root, { cfg, valuesObj, prefix, onChange, onReRender }) {
    const listEl = root.querySelector(`#${prefix}-slora-list`);
    const summaryEl = root.querySelector(`#${prefix}-slora-summary`);
    const updateSummary = () => {
        const defs = getSliderLoraDefs(cfg);
        const cnt = defs.filter(d => d.loraName && Math.abs(Number(valuesObj?.[d.id] ?? 0)) > 0.001).length;
        if (summaryEl) summaryEl.textContent = cnt ? ` · 生效 ${cnt} 项` : '';
    };
    const setVal = (id, rawVal) => {
        const num = Math.max(-10, Math.min(10, Math.round((Number(rawVal) || 0) * 100) / 100));
        if (Math.abs(num) <= 0.001) delete valuesObj[id];
        else valuesObj[id] = num;
        const r = listEl?.querySelector(`.mv-slora-range[data-slider-id="${id}"]`);
        const n = listEl?.querySelector(`.mv-slora-num[data-slider-id="${id}"]`);
        if (r && Number(r.value) !== num) r.value = String(num);
        if (n && Number(n.value) !== num) n.value = String(num);
        if (r) syncAllRangeFills(r.parentElement);
        updateSummary();
        onChange?.();
    };
    listEl?.querySelectorAll('.mv-slora-range').forEach(r => {
        r.oninput = () => setVal(r.dataset.sliderId, r.value);
    });
    listEl?.querySelectorAll('.mv-slora-num').forEach(n => {
        n.onchange = () => setVal(n.dataset.sliderId, n.value);
    });
    listEl?.querySelectorAll('.mv-slora-zero').forEach(b => {
        b.onclick = () => setVal(b.dataset.sliderId, 0);
    });
    listEl?.querySelectorAll('.mv-slora-lora-sel').forEach(sel => {
        sel.onchange = () => {
            const id = sel.dataset.sliderId;
            if (!Array.isArray(cfg.sliderLoraDefs)) cfg.sliderLoraDefs = getSliderLoraDefs(cfg);
            const hit = cfg.sliderLoraDefs.find(d => d.id === id);
            if (hit) hit.loraName = sel.value || '';
            _saveComfySettings();
            updateSummary();
            onChange?.();
        };
    });
    listEl?.querySelectorAll('.mv-slora-del').forEach(b => {
        b.onclick = () => {
            const id = b.dataset.sliderId;
            if (!Array.isArray(cfg.sliderLoraDefs)) cfg.sliderLoraDefs = getSliderLoraDefs(cfg);
            cfg.sliderLoraDefs = cfg.sliderLoraDefs.filter(d => d.id !== id);
            delete valuesObj[id];
            _saveComfySettings();
            onReRender?.();
        };
    });
    root.querySelector(`#${prefix}-slora-add`)?.addEventListener('click', () => {
        const inp = root.querySelector(`#${prefix}-slora-new-name`);
        const label = (inp?.value || '').trim();
        if (!label) return;
        if (!Array.isArray(cfg.sliderLoraDefs)) cfg.sliderLoraDefs = getSliderLoraDefs(cfg);
        cfg.sliderLoraDefs.push({
            id: `custom_${Date.now().toString(36)}`,
            label,
            loraName: '',
            min: -10,
            max: 10,
            step: 0.1,
            isDefault: false,
        });
        _saveComfySettings();
        if (inp) inp.value = '';
        onReRender?.();
    });
    root.querySelector(`#${prefix}-slora-refresh`)?.addEventListener('click', async () => {
        await _refreshLorasCache(true);
        _toast('success', `已同步 ${_lorasCache.length} 个 LoRA`);
        onReRender?.();
    });
    return { updateSummary };
}

function _renderWizardHtml() {
    const isEdit = _wizardMode === 'edit';
    const stepsHtml = isEdit ? '' : `
        <div class="mv-wiz-steps">
            <span class="mv-wiz-step${_wizardStep === 1 ? ' active' : (_wizardStep > 1 ? ' done' : '')}">1. 选择媒体</span>
            <span class="mv-wiz-step${_wizardStep === 2 ? ' active' : (_wizardStep > 2 ? ' done' : '')}">2. 波形裁切与均衡</span>
            <span class="mv-wiz-step${_wizardStep === 3 ? ' active' : ''}">3. 选帧头像与逐字稿</span>
        </div>
    `;

    let bodyHtml = '';
    if (_wizardStep === 1 && !isEdit) {
        bodyHtml = `
            <div class="mv-wiz-dropzone">
                <div class="mv-wiz-drop-ico">${mvIcon('film')}</div>
                <div class="mv-wiz-drop-title">导入手机录屏视频或本地音频</div>
                <div class="mv-wiz-drop-sub">支持 MP4 / MOV / WebM 视频与 MP3 / WAV / M4A 音频；视频可自由拖帧截头像并自动提取人声</div>
                <input type="file" id="mv-wiz-file-input" accept="audio/*,video/*" style="display:none;">
                <button type="button" class="mv-pill-btn mv-pill-primary" id="mv-wiz-pick-btn">${mvIcon('upload')} 选择本地文件</button>
            </div>
        `;
    } else if (_wizardStep === 2 && !isEdit) {
        bodyHtml = `
            <div class="mv-wiz-media-box">
                ${_mediaIsVideo
                    ? `<video id="mv-wiz-player" class="mv-wiz-video" src="${_esc(_mediaUrl)}" playsinline controls></video>`
                    : `<audio id="mv-wiz-player" class="mv-wiz-audio" src="${_esc(_mediaUrl)}" controls></audio>`}
            </div>
            <div class="mv-wave-card">
                <div class="mv-wiz-row-head">
                    <span>拖动波形左右把手裁切台词片段</span>
                    <div class="mv-wiz-inline-toggles">
                        <label class="mv-pill-toggle"><input type="checkbox" id="mv-wiz-loop"${_loopPlay ? ' checked' : ''}><span>循环选区</span></label>
                        <label class="mv-pill-toggle"><input type="checkbox" id="mv-wiz-slow"${_slowPlay ? ' checked' : ''}><span>0.8x 慢速</span></label>
                    </div>
                </div>
                <div class="mv-wave-stage">
                    <canvas id="mv-wave-canvas"></canvas>
                </div>
                <div class="mv-wave-readout" id="mv-wave-readout"></div>
                <div class="mv-wave-nudge-row">
                    <div class="mv-nudge-stepper is-left">
                        <span class="mv-nudge-lbl">起点</span>
                        <div class="mv-stepper-pair">
                            <button type="button" class="mv-step-btn" data-nudge="start:-0.2" title="起点减 0.2 秒" aria-label="起点减 0.2 秒">−</button>
                            <button type="button" class="mv-step-btn" data-nudge="start:0.2" title="起点加 0.2 秒" aria-label="起点加 0.2 秒">+</button>
                        </div>
                    </div>
                    <button type="button" class="mv-pill-btn mv-pill-primary mv-wave-play-btn" id="mv-play-selection">${mvIcon('play')}<span>试听</span></button>
                    <div class="mv-nudge-stepper is-right">
                        <div class="mv-stepper-pair">
                            <button type="button" class="mv-step-btn" data-nudge="end:-0.2" title="终点减 0.2 秒" aria-label="终点减 0.2 秒">−</button>
                            <button type="button" class="mv-step-btn" data-nudge="end:0.2" title="终点加 0.2 秒" aria-label="终点加 0.2 秒">+</button>
                        </div>
                        <span class="mv-nudge-lbl">终点</span>
                    </div>
                </div>
            </div>
            <div class="mv-wave-card">
                <div class="mv-wiz-row-head">
                    <span class="mv-wiz-title-with-info">
                        自动响度均衡
                        <span class="breezetts2-info" tabindex="0">!<span class="breezetts2-info-body">目标响度 -18 dBFS，自动施加软限幅防止峰值破音。</span></span>
                    </span>
                    <span class="mv-tag-pill">${_decodedPcm ? '已就绪' : '解码中...'}</span>
                </div>
                <div class="mv-wiz-loudness-stats" id="mv-wiz-loudness-stats">
                    <div class="mv-metric-box"><span class="mv-metric-lbl">原始</span><strong class="mv-metric-val">--</strong></div>
                    <div class="mv-metric-box is-good"><span class="mv-metric-lbl">均衡后</span><strong class="mv-metric-val">--</strong></div>
                    <div class="mv-metric-box"><span class="mv-metric-lbl">峰值</span><strong class="mv-metric-val">--</strong></div>
                </div>
                <div class="mv-wiz-slider-pair">
                    <label>增益微调 <b id="mv-wiz-gain-lbl">${_manualGainDb > 0 ? '+' : ''}${_manualGainDb} dB</b></label>
                    <input type="range" id="mv-wiz-gain" min="-12" max="12" step="1" value="${_manualGainDb}">
                </div>
                <div class="mv-wiz-norm-block">
                    <div class="mv-mini-head">成品试听</div>
                    ${_renderMiniAudioPlayerHtml({ audioId: 'mv-wiz-norm-audio', src: _normPreviewUrl })}
                </div>
            </div>
            <div class="mv-wiz-footer">
                <button type="button" class="mv-pill-btn mv-pill-ghost" id="mv-wiz-back-1">重选文件</button>
                <button type="button" class="mv-pill-btn mv-pill-primary" id="mv-wiz-next-3" ${_decodedPcm ? '' : 'disabled'}>下一步：选帧头像与逐字稿</button>
            </div>
        `;
    } else {
        const characters = _ctx.getMergedCharacterList() || [];
        const tagOpts = `<option value="">未分类（根目录）</option>` + VOICE_TAGS.map(t => `<option value="${_esc(t)}"${t === _wizardTag ? ' selected' : ''}>${_esc(t)}</option>`).join('');
        const charOpts = `<option value="">不立即绑定</option>` + characters.map(c => `<option value="${_esc(c.name)}"${c.name === _wizardBindChar ? ' selected' : ''}>${_esc(c.name)}</option>`).join('');
        const maxDur = Math.max(0.5, _mediaDuration || 10);

        let avatarSubHtml = '';
        if (_framePickerOpen && _mediaIsVideo) {
            avatarSubHtml = `
                <div class="mv-frame-picker">
                    <div class="mv-cropper-hint">拖动进度条挑选满意的视频画面，再定格裁切</div>
                    <video id="mv-frame-video" class="mv-frame-video" src="${_esc(_mediaUrl)}" playsinline muted></video>
                    <div class="mv-frame-scrubber-row">
                        <button type="button" class="mv-nudge-btn" id="mv-frame-prev">-0.1s</button>
                        <input type="range" id="mv-frame-scrubber" min="0" max="${maxDur.toFixed(2)}" step="0.05" value="${_frameTimeSec.toFixed(2)}">
                        <button type="button" class="mv-nudge-btn" id="mv-frame-next">+0.1s</button>
                    </div>
                    <div class="mv-frame-time-row">
                        <span>当前帧：<b id="mv-frame-time-lbl">${_fmtTime(_frameTimeSec)}</b> / ${_fmtTime(maxDur)}</span>
                    </div>
                    <div class="mv-wiz-footer">
                        <button type="button" class="mv-pill-btn mv-pill-ghost" id="mv-frame-cancel">取消</button>
                        <button type="button" class="mv-pill-btn mv-pill-primary" id="mv-frame-capture">${mvIcon('camera')} 定格此帧去裁切</button>
                    </div>
                </div>
            `;
        } else if (_cropperOpen) {
            avatarSubHtml = `
                <div class="mv-cropper-box">
                    <div class="mv-cropper-hint">拖动画面对齐人物脸部，滑块缩放</div>
                    <div class="mv-cropper-stage">
                        <canvas id="mv-crop-canvas"></canvas>
                        <div class="mv-cropper-ring"></div>
                    </div>
                    <div class="mv-wiz-slider-pair">
                        <label>缩放 <b id="mv-crop-zoom-lbl">${_cropZoom.toFixed(1)}x</b></label>
                        <input type="range" id="mv-crop-zoom" min="1" max="3.5" step="0.05" value="${_cropZoom}">
                    </div>
                    <div class="mv-wiz-footer">
                        ${_mediaIsVideo ? `<button type="button" class="mv-pill-btn mv-pill-ghost" id="mv-crop-reframe">重选一帧</button>` : `<button type="button" class="mv-pill-btn mv-pill-ghost" id="mv-crop-cancel">取消</button>`}
                        <button type="button" class="mv-pill-btn mv-pill-primary" id="mv-crop-confirm">${mvIcon('check')} 确定头像</button>
                    </div>
                </div>
            `;
        }

        const comfyCfg = _getComfyCfg();
        const comfyEnabled = comfyCfg.enabled !== false;
        const sidecarOrigin = getSidecarOrigin(_ctx.getSettings());
        const cardId = typeof _ctx.getCardId === 'function' ? _ctx.getCardId() : 'default';
        const wizChar = _wizardBindChar || (characters.length === 1 ? (characters[0]?.name || '') : '');
        const wizPInfo = wizChar ? _portraitsByChar.get(wizChar) : null;
        const wizPortraitUrl = wizPInfo?.original_url ? `${sidecarOrigin}${wizPInfo.original_url}&v=${_portraitsVersion}` : '';
        const wizChassisSet = new Set(wizChar ? getCharChassisTags(comfyCfg, cardId, wizChar) : []);
        const wizSliderVals = wizChar ? getCharSliderLoraValues(comfyCfg, cardId, wizChar) : {};
        const wizCharPickOpts = `<option value="">选择角色（以配置立绘 / 语料 / 滑块）</option>` + characters.map(c => {
            const cname = c?.name || '';
            return `<option value="${_esc(cname)}"${cname === wizChar ? ' selected' : ''}>${_esc(cname)}</option>`;
        }).join('');
        const fromCast = _wizardReturnTab === 'cast';
        const visualPanelHtml = comfyEnabled ? `
            <div class="mv-wiz-visual-card">
                ${fromCast ? '' : `
                    <div class="mv-wiz-visual-head">
                        <span>角色视觉设定（与音色头像独立，专用于参考生图与声线卡展示）</span>
                        ${characters.length ? `<select id="mv-wiz-visual-char" class="mv-studio-select" style="width:auto;min-width:120px;">${wizCharPickOpts}</select>` : ''}
                    </div>
                `}
                ${wizChar ? `
                    <div class="mv-wiz-portrait-row">
                        <div class="mv-wiz-portrait-thumb${wizPortraitUrl ? ' is-clickable' : ''}" id="mv-wiz-portrait-zoom" title="${wizPortraitUrl ? '点击放大查看立绘原图' : ''}">
                            ${wizPortraitUrl ? `<img src="${_esc(wizPortraitUrl)}" alt="角色立绘">` : `<span>无立绘</span>`}
                        </div>
                        <div class="mv-wiz-portrait-ops">
                            <input type="file" id="mv-wiz-portrait-file" accept="image/*" style="display:none;">
                            <div class="mv-wiz-portrait-btns">
                                <button type="button" class="mv-pill-btn mv-pill-ghost" id="mv-wiz-upload-portrait">${mvIcon('upload')} 上传角色立绘</button>
                                ${wizPortraitUrl ? `<button type="button" class="mv-pill-btn mv-pill-ghost mv-btn-danger" id="mv-wiz-clear-portrait">${mvIcon('trash')} 清除立绘</button>` : ''}
                            </div>
                            <label class="mv-wiz-solid-chk"><input type="checkbox" id="mv-wiz-portrait-solid" checked> 纯色背景（开启抠图，超出声线卡展示；不勾选则不抠图，卡内渐隐）</label>
                        </div>
                    </div>
                    ${_renderChassisBoxHtml(comfyCfg, wizChassisSet, 'mv-wiz')}
                    ${fromCast ? '' : _renderSliderLoraBoxHtml(comfyCfg, wizSliderVals, 'mv-wiz')}
                ` : `<div class="mv-hint" style="font-size:0.78em;opacity:0.72;">请先在上方选择一个当前角色卡内的角色，即可配置其立绘、底盘语料与体型滑块 LoRA。</div>`}
            </div>
        ` : '';
        const avatarColHtml = fromCast ? '' : `
                <div class="mv-wiz-avatar-col">
                    <div class="mv-wiz-avatar-preview">
                        ${_avatarPreviewUrl
                            ? `<img src="${_esc(_avatarPreviewUrl)}" alt="头像预览">`
                            : `<div class="mv-wiz-avatar-empty">${mvIcon('camera')}<span>未设置头像</span></div>`}
                    </div>
                    <div class="mv-wiz-avatar-btns">
                        <input type="file" id="mv-wiz-avatar-file" accept="image/*" style="display:none;">
                        <button type="button" class="mv-pill-btn mv-pill-ghost" id="mv-wiz-upload-avatar">${mvIcon('upload')} 上传图片</button>
                        ${_avatarPreviewUrl ? `<button type="button" class="mv-pill-btn mv-pill-ghost mv-btn-danger" id="mv-wiz-clear-avatar">${mvIcon('trash')} 清除头像</button>` : ''}
                        ${_mediaIsVideo ? `<button type="button" class="mv-pill-btn mv-pill-ghost" id="mv-wiz-open-frame-picker">${mvIcon('film')} 从视频选帧截取</button>` : ''}
                    </div>
                    <div class="mv-wiz-ai-avatar-box">
                        <input type="text" id="mv-wiz-ai-avatar-prompt" class="mv-studio-input" placeholder="输入提示词生成该声线头像..." value="${_esc(_aiAvatarPrompt)}">
                        <button type="button" class="mv-pill-btn mv-pill-ghost" id="mv-wiz-ai-avatar-btn"${_aiAvatarBusy ? ' disabled' : ''}>${mvIcon('sparkle')} ${_aiAvatarBusy ? '生成中...' : 'AI 生成'}</button>
                    </div>
                    ${avatarSubHtml}
                </div>
        `;

        const voiceFormHtml = fromCast
            ? (_editTargetVoice ? `
                <details class="mv-chassis-box mv-wiz-transcript-collapse">
                    <summary>参考逐字稿（点击展开编辑）</summary>
                    <div class="mv-chassis-body">
                        <div class="mv-field">
                            <textarea id="mv-wiz-reftext" class="mv-studio-textarea" rows="3" placeholder="输入这段音频里说的话...">${_esc(_wizardRefText)}</textarea>
                        </div>
                        ${_normPreviewUrl ? `
                            <div class="mv-field">
                                <label>边听边写</label>
                                ${_renderMiniAudioPlayerHtml({ audioId: 'mv-wiz-step3-audio', src: _normPreviewUrl, loop: true })}
                            </div>
                        ` : ''}
                    </div>
                </details>
            ` : '')
            : `
            <div class="mv-wiz-step3-grid">
                ${avatarColHtml}
                <div class="mv-wiz-form-col">
                    <div class="mv-field">
                        <label>音色名称</label>
                        <input type="text" id="mv-wiz-name" class="mv-studio-input" value="${_esc(_wizardName)}" placeholder="例如：少女-元气"${isEdit ? ' disabled' : ''}>
                    </div>
                    <div class="mv-field">
                        <label>分类标签</label>
                        <select id="mv-wiz-tag" class="mv-studio-select">${tagOpts}</select>
                    </div>
                    <div class="mv-field">
                        <label>逐字稿（必须与音频台词完全一致）</label>
                        <textarea id="mv-wiz-reftext" class="mv-studio-textarea" rows="3" placeholder="输入这段音频里说的话...">${_esc(_wizardRefText)}</textarea>
                    </div>
                    ${_normPreviewUrl ? `
                        <div class="mv-field">
                            <label>边听边写</label>
                            ${_renderMiniAudioPlayerHtml({ audioId: 'mv-wiz-step3-audio', src: _normPreviewUrl, loop: true })}
                        </div>
                    ` : ''}
                    ${!isEdit && characters.length ? `
                        <div class="mv-field">
                            <label>保存后直接绑定给角色</label>
                            <select id="mv-wiz-bind-char" class="mv-studio-select">${charOpts}</select>
                        </div>
                    ` : ''}
                </div>
            </div>
        `;

        bodyHtml = `
            ${fromCast ? visualPanelHtml : ''}
            ${voiceFormHtml}
            ${fromCast ? '' : visualPanelHtml}
            <div class="mv-wiz-footer">
                ${fromCast && !_editTargetVoice
                    ? `<button type="button" class="mv-pill-btn mv-pill-primary" id="mv-wiz-save">${mvIcon('check')} 完成返回</button>`
                    : `${isEdit ? `<button type="button" class="mv-pill-btn mv-pill-ghost" id="mv-wiz-cancel">取消</button>` : `<button type="button" class="mv-pill-btn mv-pill-ghost" id="mv-wiz-back-2">上一步：调整波形</button>`}
                       <button type="button" class="mv-pill-btn mv-pill-primary" id="mv-wiz-save">${mvIcon('save')} ${isEdit ? '保存修改' : '上传并保存音色'}</button>`}
            </div>
        `;
    }

    const headerTitle = _wizardReturnTab === 'cast'
        ? `${_esc(_wizardBindChar || _editTargetVoice?.name || '角色')} 编辑中`
        : (isEdit ? `编辑音色 · ${_esc(_editTargetVoice?.name || '')}` : '音色制作台');

    return `
        <div class="mv-wiz-card">
            <div class="mv-wiz-header">
                <button type="button" class="mv-icon-plain-btn mv-wiz-back-btn" id="mv-wiz-back-list" title="${_wizardReturnTab === 'cast' ? '返回绑定' : '返回声坊'}">${mvIcon('back')}</button>
                <div class="mv-wiz-title">${headerTitle}</div>
                <button type="button" class="mv-icon-plain-btn" id="mv-wiz-close" title="关闭">${mvIcon('close')}</button>
            </div>
            ${stepsHtml}
            ${bodyHtml}
        </div>
    `;
}

function _bindWizardEvents(root) {
    root.querySelector('#mv-wiz-back-list')?.addEventListener('click', _closeWizard);
    root.querySelector('#mv-wiz-close')?.addEventListener('click', _closeWizard);
    root.querySelector('#mv-wiz-cancel')?.addEventListener('click', _closeWizard);

    if (_wizardStep === 1 && _wizardMode === 'create') {
        const input = root.querySelector('#mv-wiz-file-input');
        root.querySelector('#mv-wiz-pick-btn')?.addEventListener('click', () => input?.click());
        input?.addEventListener('change', async () => {
            const file = input.files?.[0];
            if (!file) return;
            _mediaFile = file;
            _mediaIsVideo = (file.type || '').startsWith('video/') || /\.(mp4|mov|webm|m4v|mkv)$/i.test(file.name);
            _mediaUrl = URL.createObjectURL(file);
            if (!_wizardName) _wizardName = file.name.replace(/\.[^.]+$/, '').slice(0, 24);
            _wizardStep = 2;
            renderStudioTab();

            try {
                const decoded = await decodeMediaToMonoPcm(file, 24000);
                _decodedPcm = decoded.samples;
                _decodedRate = decoded.sampleRate;
                _mediaDuration = decoded.durationSec;
                _waveformPeaks = _computeWaveformPeaks(_decodedPcm, 110);
                _trimStart = 0;
                _trimEnd = Math.min(decoded.durationSec, 10);
                _frameTimeSec = Math.min(decoded.durationSec, (_trimStart + _trimEnd) / 2);
                renderStudioTab();
                _recomputeNormalizedAudio();
            } catch (e) {
                _toast('error', `无法解码该媒体的音轨: ${e.message}`);
            }
        });
    } else if (_wizardStep === 2 && _wizardMode === 'create') {
        const player = root.querySelector('#mv-wiz-player');
        const waveCanvas = root.querySelector('#mv-wave-canvas');
        const gainEl = root.querySelector('#mv-wiz-gain');
        const loopEl = root.querySelector('#mv-wiz-loop');
        const slowEl = root.querySelector('#mv-wiz-slow');

        const playSelBtn = root.querySelector('#mv-play-selection');
        const syncPlaySelBtn = () => {
            if (!playSelBtn || !player) return;
            const playing = !player.paused && !player.ended;
            playSelBtn.classList.toggle('is-playing', playing);
            playSelBtn.innerHTML = `${mvIcon(playing ? 'stop' : 'play')}<span>${playing ? '停止' : '试听'}</span>`;
        };

        if (player) {
            player.playbackRate = _slowPlay ? 0.8 : 1.0;
            player.ontimeupdate = () => {
                if (player.currentTime >= _trimEnd) {
                    if (_loopPlay) {
                        player.currentTime = _trimStart;
                        if (!player.paused) player.play().catch(() => {});
                    } else if (!player.paused) {
                        player.pause();
                        player.currentTime = _trimStart;
                    }
                }
                _drawWaveformCanvas(player.currentTime);
            };
            player.onplay = () => {
                routeMediaElement(player);
                syncPlaySelBtn();
            };
            player.onpause = syncPlaySelBtn;
            player.onended = syncPlaySelBtn;
            syncPlaySelBtn();
        }

        _drawWaveformCanvas(player ? player.currentTime : _trimStart);

        if (waveCanvas) {
            let dragMode = ''; // 'start' | 'end' | 'window'
            let dragOriginX = 0;
            let origStart = 0;
            let origEnd = 0;
            const dur = Math.max(0.5, _mediaDuration || 10);

            waveCanvas.addEventListener('pointerdown', e => {
                const rect = waveCanvas.getBoundingClientRect();
                const x = e.clientX - rect.left;
                const xStart = (_trimStart / dur) * rect.width;
                const xEnd = (_trimEnd / dur) * rect.width;
                if (Math.abs(x - xStart) <= 18) dragMode = 'start';
                else if (Math.abs(x - xEnd) <= 18) dragMode = 'end';
                else if (x > xStart && x < xEnd) dragMode = 'window';
                else {
                    // 点击选区外：把最近的把手跳过来
                    const t = Math.max(0, Math.min(dur, (x / rect.width) * dur));
                    if (t < _trimStart) { _trimStart = t; dragMode = 'start'; }
                    else { _trimEnd = t; dragMode = 'end'; }
                }
                dragOriginX = x;
                origStart = _trimStart;
                origEnd = _trimEnd;
                waveCanvas.setPointerCapture(e.pointerId);
                _drawWaveformCanvas(player ? player.currentTime : null);
            });

            waveCanvas.addEventListener('pointermove', e => {
                if (!dragMode) return;
                const rect = waveCanvas.getBoundingClientRect();
                const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
                const t = (x / rect.width) * dur;
                const dt = ((x - dragOriginX) / rect.width) * dur;
                if (dragMode === 'start') {
                    _trimStart = Math.max(0, Math.min(_trimEnd - 0.3, t));
                } else if (dragMode === 'end') {
                    _trimEnd = Math.min(dur, Math.max(_trimStart + 0.3, t));
                } else if (dragMode === 'window') {
                    const span = origEnd - origStart;
                    let ns = Math.max(0, Math.min(dur - span, origStart + dt));
                    _trimStart = ns;
                    _trimEnd = ns + span;
                }
                _drawWaveformCanvas(player ? player.currentTime : null);
            });

            const finishDrag = () => {
                if (!dragMode) return;
                dragMode = '';
                _recomputeNormalizedAudio();
            };
            waveCanvas.addEventListener('pointerup', finishDrag);
            waveCanvas.addEventListener('pointercancel', finishDrag);
        }

        playSelBtn?.addEventListener('click', () => {
            if (!player) return;
            if (!player.paused && !player.ended) {
                player.pause();
            } else {
                _pauseOtherStudioAudio(player);
                player.currentTime = _trimStart;
                routeMediaElement(player);
                player.play().catch(() => {});
            }
        });

        root.querySelectorAll('.mv-step-btn[data-nudge]').forEach(btn => {
            btn.addEventListener('click', () => {
                const [which, deltaStr] = btn.dataset.nudge.split(':');
                const delta = parseFloat(deltaStr);
                const dur = Math.max(0.5, _mediaDuration || 10);
                if (which === 'start') _trimStart = Math.max(0, Math.min(_trimEnd - 0.3, _trimStart + delta));
                else _trimEnd = Math.min(dur, Math.max(_trimStart + 0.3, _trimEnd + delta));
                _drawWaveformCanvas(player ? player.currentTime : null);
                _recomputeNormalizedAudio();
            });
        });

        gainEl?.addEventListener('input', () => {
            _manualGainDb = parseInt(gainEl.value, 10) || 0;
            const gLbl = root.querySelector('#mv-wiz-gain-lbl');
            if (gLbl) gLbl.textContent = `${_manualGainDb > 0 ? '+' : ''}${_manualGainDb} dB`;
            _recomputeNormalizedAudio();
        });
        loopEl?.addEventListener('change', () => { _loopPlay = loopEl.checked; });
        slowEl?.addEventListener('change', () => {
            _slowPlay = slowEl.checked;
            if (player) player.playbackRate = _slowPlay ? 0.8 : 1.0;
        });

        root.querySelector('#mv-wiz-back-1')?.addEventListener('click', () => {
            _wizardStep = 1;
            renderStudioTab();
        });
        root.querySelector('#mv-wiz-next-3')?.addEventListener('click', () => {
            if (!_normWavBlob) _recomputeNormalizedAudio();
            _wizardStep = 3;
            renderStudioTab();
        });
        if (_decodedPcm) _recomputeNormalizedAudio();
    } else if (_wizardStep === 3) {
        const nameEl = root.querySelector('#mv-wiz-name');
        const tagEl = root.querySelector('#mv-wiz-tag');
        const refEl = root.querySelector('#mv-wiz-reftext');
        const bindEl = root.querySelector('#mv-wiz-bind-char');

        nameEl?.addEventListener('input', () => { _wizardName = nameEl.value; });
        tagEl?.addEventListener('change', () => { _wizardTag = tagEl.value; });
        refEl?.addEventListener('input', () => { _wizardRefText = refEl.value; });
        bindEl?.addEventListener('change', () => { _wizardBindChar = bindEl.value; });

        const avInput = root.querySelector('#mv-wiz-avatar-file');
        root.querySelector('#mv-wiz-upload-avatar')?.addEventListener('click', () => avInput?.click());
        root.querySelector('#mv-wiz-clear-avatar')?.addEventListener('click', () => {
            if (_avatarPreviewUrl && _avatarPreviewUrl.startsWith('blob:')) {
                try { URL.revokeObjectURL(_avatarPreviewUrl); } catch {}
            }
            _avatarBlob = null;
            _avatarPreviewUrl = '';
            _avatarCleared = true;
            _cropperOpen = false;
            _framePickerOpen = false;
            renderStudioTab();
        });
        const aiAvPromptEl = root.querySelector('#mv-wiz-ai-avatar-prompt');
        aiAvPromptEl?.addEventListener('input', () => { _aiAvatarPrompt = aiAvPromptEl.value; });
        root.querySelector('#mv-wiz-ai-avatar-btn')?.addEventListener('click', async () => {
            const p = (aiAvPromptEl?.value || '').trim();
            if (!p) {
                _toast('warning', '请先输入声线头像提示词');
                return;
            }
            _aiAvatarPrompt = p;
            _aiAvatarBusy = true;
            renderStudioTab();
            try {
                const cfg = typeof _ctx.getComfyConfig === 'function' ? _ctx.getComfyConfig() : {};
                const sidecarOrigin = getSidecarOrigin(_ctx.getSettings());
                const built = buildComfyWorkflow(cfg, {
                    prompt: p,
                    width: 1024,
                    height: 1024,
                    disableReference: true,
                });
                cfg.lastSeed = built.seed;
                _ctx.saveSettings();
                const res = await generateComfyImage(sidecarOrigin, {
                    comfyui_origin: cfg.origin || 'http://127.0.0.1:8188',
                    workflow: built.workflow,
                    free_after: true,
                });
                const img = new Image();
                img.onload = () => {
                    _cropSourceEl = img;
                    _cropZoom = 1;
                    _cropPanX = 0;
                    _cropPanY = 0;
                    _framePickerOpen = false;
                    _cropperOpen = true;
                    _aiAvatarBusy = false;
                    renderStudioTab();
                };
                img.onerror = () => {
                    _aiAvatarBusy = false;
                    _toast('error', '加载生成头像失败');
                    renderStudioTab();
                };
                img.src = `data:${res.mime || 'image/png'};base64,${res.image_b64}`;
            } catch (err) {
                _aiAvatarBusy = false;
                _toast('error', `生成头像失败: ${err.message}`);
                renderStudioTab();
            }
        });
        avInput?.addEventListener('change', () => {
            const file = avInput.files?.[0];
            if (!file) return;
            const img = new Image();
            const url = URL.createObjectURL(file);
            img.onload = () => {
                _cropSourceEl = img;
                _cropZoom = 1;
                _cropPanX = 0;
                _cropPanY = 0;
                _framePickerOpen = false;
                _cropperOpen = true;
                renderStudioTab();
            };
            img.src = url;
        });

        root.querySelector('#mv-wiz-open-frame-picker')?.addEventListener('click', () => {
            if (!_mediaUrl || !_mediaIsVideo) return;
            _cropperOpen = false;
            _framePickerOpen = true;
            renderStudioTab();
        });

        if (_framePickerOpen && _mediaIsVideo) {
            const fVid = root.querySelector('#mv-frame-video');
            const scrubber = root.querySelector('#mv-frame-scrubber');
            const timeLbl = root.querySelector('#mv-frame-time-lbl');
            const maxDur = Math.max(0.5, _mediaDuration || 10);

            const seekTo = (t) => {
                _frameTimeSec = Math.max(0, Math.min(maxDur, t));
                if (fVid) fVid.currentTime = _frameTimeSec;
                if (scrubber) scrubber.value = _frameTimeSec.toFixed(2);
                if (timeLbl) timeLbl.textContent = _fmtTime(_frameTimeSec);
            };
            if (fVid) {
                fVid.onloadeddata = () => { fVid.currentTime = _frameTimeSec; };
            }
            scrubber?.addEventListener('input', () => seekTo(parseFloat(scrubber.value) || 0));
            root.querySelector('#mv-frame-prev')?.addEventListener('click', () => seekTo(_frameTimeSec - 0.1));
            root.querySelector('#mv-frame-next')?.addEventListener('click', () => seekTo(_frameTimeSec + 0.1));
            root.querySelector('#mv-frame-cancel')?.addEventListener('click', () => {
                _framePickerOpen = false;
                renderStudioTab();
            });
            root.querySelector('#mv-frame-capture')?.addEventListener('click', () => {
                if (!fVid || !fVid.videoWidth) {
                    _toast('warning', '视频帧尚未加载完成，请稍候');
                    return;
                }
                const snap = document.createElement('canvas');
                snap.width = fVid.videoWidth;
                snap.height = fVid.videoHeight;
                snap.getContext('2d').drawImage(fVid, 0, 0, snap.width, snap.height);
                _cropSourceEl = snap;
                _cropZoom = 1;
                _cropPanX = 0;
                _cropPanY = 0;
                _framePickerOpen = false;
                _cropperOpen = true;
                renderStudioTab();
            });
        }

        if (_cropperOpen && _cropSourceEl) {
            _drawCropperPreview();
            const canvas = root.querySelector('#mv-crop-canvas');
            const zoomEl = root.querySelector('#mv-crop-zoom');
            let dragging = false;
            let lastX = 0;
            let lastY = 0;
            canvas?.addEventListener('pointerdown', e => {
                dragging = true;
                lastX = e.clientX;
                lastY = e.clientY;
                canvas.setPointerCapture(e.pointerId);
            });
            canvas?.addEventListener('pointermove', e => {
                if (!dragging) return;
                _cropPanX += e.clientX - lastX;
                _cropPanY += e.clientY - lastY;
                lastX = e.clientX;
                lastY = e.clientY;
                _drawCropperPreview();
            });
            canvas?.addEventListener('pointerup', () => { dragging = false; });
            zoomEl?.addEventListener('input', () => {
                _cropZoom = parseFloat(zoomEl.value) || 1;
                const zLbl = root.querySelector('#mv-crop-zoom-lbl');
                if (zLbl) zLbl.textContent = `${_cropZoom.toFixed(1)}x`;
                _drawCropperPreview();
            });
            root.querySelector('#mv-crop-reframe')?.addEventListener('click', () => {
                _cropperOpen = false;
                _framePickerOpen = true;
                renderStudioTab();
            });
            root.querySelector('#mv-crop-cancel')?.addEventListener('click', () => {
                _cropperOpen = false;
                renderStudioTab();
            });
            root.querySelector('#mv-crop-confirm')?.addEventListener('click', async () => {
                try {
                    const blob = await renderAvatarSquareBlob(_cropSourceEl, {
                        zoom: _cropZoom,
                        panX: _cropPanX,
                        panY: _cropPanY,
                        size: 256,
                    });
                    _avatarBlob = blob;
                    _avatarCleared = false;
                    if (_avatarPreviewUrl && _avatarPreviewUrl.startsWith('blob:')) {
                        try { URL.revokeObjectURL(_avatarPreviewUrl); } catch {}
                    }
                    _avatarPreviewUrl = URL.createObjectURL(blob);
                    _cropperOpen = false;
                    renderStudioTab();
                } catch (e) {
                    _toast('error', e.message);
                }
            });
        }

        root.querySelector('#mv-wiz-back-2')?.addEventListener('click', () => {
            _wizardStep = 2;
            renderStudioTab();
        });

        const cardId = typeof _ctx.getCardId === 'function' ? _ctx.getCardId() : 'default';
        const comfyCfg = _getComfyCfg();
        const wizCharSel = root.querySelector('#mv-wiz-visual-char');
        if (wizCharSel) {
            wizCharSel.onchange = () => {
                _wizardBindChar = wizCharSel.value || '';
                renderStudioTab();
            };
        }
        const activeWizChar = _wizardBindChar || '';
        if (activeWizChar && comfyCfg.enabled !== false) {
            const wizChassisSet = new Set(getCharChassisTags(comfyCfg, cardId, activeWizChar));
            _bindChassisBoxEvents(root, {
                cfg: comfyCfg,
                activeSet: wizChassisSet,
                prefix: 'mv-wiz',
                onChange: () => {
                    setCharChassisTags(comfyCfg, cardId, activeWizChar, Array.from(wizChassisSet));
                    _saveComfySettings();
                    renderCastTab();
                    window.dispatchEvent(new CustomEvent('mv-chassis-updated', { detail: { cardId, charName: activeWizChar, source: 'cast' } }));
                },
            });
            const wizSliderVals = getCharSliderLoraValues(comfyCfg, cardId, activeWizChar);
            _bindSliderLoraBoxEvents(root, {
                cfg: comfyCfg,
                valuesObj: wizSliderVals,
                prefix: 'mv-wiz',
                onChange: () => {
                    setCharSliderLoraValues(comfyCfg, cardId, activeWizChar, wizSliderVals);
                    _saveComfySettings();
                },
                onReRender: () => renderStudioTab(),
            });
            const ptFile = root.querySelector('#mv-wiz-portrait-file');
            root.querySelector('#mv-wiz-portrait-zoom')?.addEventListener('click', () => {
                const img = root.querySelector('#mv-wiz-portrait-zoom img');
                if (!img?.src) return;
                const oldZoom = document.getElementById('mv-img-zoom-backdrop');
                if (oldZoom) oldZoom.remove();
                const z = document.createElement('div');
                z.id = 'mv-img-zoom-backdrop';
                z.className = 'mv-img-zoom-backdrop';
                z.innerHTML = `<img src="${_esc(img.src)}" alt="立绘大图">`;
                z.onclick = () => z.remove();
                document.body.appendChild(z);
            });
            root.querySelector('#mv-wiz-upload-portrait')?.addEventListener('click', () => ptFile?.click());
            root.querySelector('#mv-wiz-clear-portrait')?.addEventListener('click', async () => {
                const ok = await _openGlassConfirmModal({
                    title: '清除角色立绘',
                    message: `确定清除「${activeWizChar}」当前绑定的角色立绘与展示抠图吗？`,
                    detail: '仅解除当前立绘绑定与卡片展示，保留角色卡片与声线配置。',
                    confirmText: '清除立绘',
                    cancelText: '取消',
                    danger: true,
                });
                if (!ok) return;
                try {
                    const sidecarOrigin = getSidecarOrigin(_ctx.getSettings());
                    await deleteCardPortrait(sidecarOrigin, cardId, activeWizChar);
                    await _refreshPortraitsCache(true);
                    renderCastTab();
                    renderStudioTab();
                    _toast('success', `已清除「${activeWizChar}」的角色立绘`);
                } catch (err) {
                    _toast('error', `清除立绘失败: ${err.message}`);
                }
            });
            ptFile?.addEventListener('change', () => {
                const file = ptFile.files?.[0];
                if (!file) return;
                const solidBg = Boolean(root.querySelector('#mv-wiz-portrait-solid')?.checked);
                const reader = new FileReader();
                reader.onload = async () => {
                    try {
                        const sidecarOrigin = getSidecarOrigin(_ctx.getSettings());
                        const res = await saveCardPortrait(sidecarOrigin, {
                            cardId,
                            charName: activeWizChar,
                            imageB64: String(reader.result || ''),
                            autoMatting: solidBg,
                        });
                        await _refreshPortraitsCache(true);
                        renderCastTab();
                        renderStudioTab();
                        if (solidBg && res?.matting_note) _toast('warning', `已上传立绘，抠图提示: ${res.matting_note}`);
                        else _toast('success', solidBg ? `已上传「${activeWizChar}」纯色背景立绘并完成抠图` : `已上传「${activeWizChar}」立绘（未抠图，将在卡内渐隐显示）`);
                    } catch (err) {
                        _toast('error', `上传立绘失败: ${err.message}`);
                    }
                };
                reader.readAsDataURL(file);
            });
        }

        root.querySelector('#mv-wiz-save')?.addEventListener('click', async () => {
            const btn = root.querySelector('#mv-wiz-save');
            if (btn) btn.disabled = true;
            try {
                if (_wizardMode === 'edit' && !_editTargetVoice) {
                    _closeWizard();
                    return;
                }
                const settings = _ctx.getSettings();
                if (_wizardMode === 'edit' && _editTargetVoice) {
                    let voiceId = _editTargetVoice.filename || _editTargetVoice.name;
                    if ((_editTargetVoice.tag || '') !== (_wizardTag || '')) {
                        const moved = await moveVoiceTag(settings, voiceId, _wizardTag);
                        if (moved?.id) voiceId = moved.id;
                    }
                    await updateVoiceMeta(settings, voiceId, { ref_text: _wizardRefText.trim(), tag: _wizardTag });
                    if (_avatarBlob) {
                        try {
                            await uploadVoiceAvatar(settings, voiceId, _avatarBlob);
                        } catch (avErr) {
                            const msg = String(avErr?.message || avErr);
                            if (/404|405|Not Found|Method Not Allowed/i.test(msg)) {
                                throw new Error('侧车服务尚未包含头像接口，请重启新版 breeze_api.py 或重打包 moonvoice-sidecar.exe');
                            }
                            throw avErr;
                        }
                    } else if (_avatarCleared && _editTargetVoice.has_avatar) {
                        try {
                            await deleteVoiceAvatar(settings, voiceId);
                        } catch (avErr) {
                            const msg = String(avErr?.message || avErr);
                            if (/404|405|Not Found|Method Not Allowed/i.test(msg)) {
                                throw new Error('侧车服务尚未包含清除头像接口，请重启新版 breeze_api.py 或重打包 moonvoice-sidecar.exe');
                            }
                            throw avErr;
                        }
                    }
                    _toast('success', '音色信息已更新');
                } else {
                    if (!_normWavBlob) throw new Error('请先完成音频裁剪');
                    const finalName = (_wizardName || '').trim() || `voice_${Date.now()}`;
                    const res = await uploadVoicePackage(settings, {
                        wavBlob: _normWavBlob,
                        filename: `${finalName}.wav`,
                        name: finalName,
                        tag: _wizardTag,
                        refText: _wizardRefText.trim(),
                        avatarBlob: _avatarBlob,
                    });
                    if (_wizardBindChar && res?.filename) {
                        const map = _ctx.getVoiceMap();
                        const srcMap = _ctx.getVoiceSourceMap();
                        map[_wizardBindChar] = res.filename;
                        srcMap[_wizardBindChar] = 'manual';
                        _ctx.saveSettings();
                        if (typeof _ctx.onCharacterVoiceChanged === 'function') {
                            _ctx.onCharacterVoiceChanged(_wizardBindChar, res.filename);
                        }
                    }
                    _toast('success', `已保存音色「${finalName}」`);
                }
                await refreshStudioVoices(true);
                renderCastTab();
                _closeWizard();
            } catch (e) {
                _toast('error', `保存失败: ${e.message}`);
                if (btn) btn.disabled = false;
            }
        });
    }
}

export function renderStudioTab() {
    const root = document.getElementById('mv-studio-tab-studio');
    if (!root || !_ctx) return;

    if (!_isPluginMasterEnabled()) {
        _renderPluginDisabledState(root);
        return;
    }

    if (_wizardOpen) {
        root.innerHTML = _renderWizardHtml();
        _bindStudioInfoTooltips(root);
        _bindWizardEvents(root);
        _bindMiniPlayers(root);
        syncAllRangeFills(root);
        return;
    }

    const tagPills = ['ALL', ...VOICE_TAGS].map(t => {
        const label = t === 'ALL' ? '全部' : t;
        return `<button type="button" class="mv-filter-pill${_studioFilterTag === t ? ' active' : ''}" data-tag="${_esc(t)}">${_esc(label)}</button>`;
    }).join('');

    const filtered = _voicesCache.filter(v => {
        if (_studioFilterTag !== 'ALL' && (v.tag || '') !== _studioFilterTag) return false;
        if (_studioSearch) {
            const q = _studioSearch.toLowerCase();
            const hay = `${v.name || ''} ${v.filename || ''} ${v.ref_text || ''}`.toLowerCase();
            if (!hay.includes(q)) return false;
        }
        return true;
    });

    const cardsHtml = filtered.length === 0
        ? `<div class="mv-empty-inline">暂无匹配的音色，点击「新建音色」从本地音频或录屏制作。</div>`
        : filtered.map(v => {
            const vid = v.filename || v.name;
            const dbfs = typeof v.rms_dbfs === 'number' && v.rms_dbfs < -0.1 ? `${v.rms_dbfs.toFixed(0)} dBFS` : '';
            const dur = typeof v.duration_s === 'number' && v.duration_s > 0.05 ? `${v.duration_s.toFixed(1)}s` : '';
            const refSummary = (v.ref_text || '').trim() || '未填逐字稿（无法克隆）';
            const isPlaying = _previewVoiceId === vid;
            return `
                <div class="mv-voice-row${isPlaying ? ' is-playing' : ''}" data-vid="${_esc(vid)}">
                    ${_renderThumbHtml(v)}
                    <div class="mv-voice-row-main">
                        <div class="mv-voice-row-top">
                            <span class="mv-voice-row-name">${_esc(v.name || vid)}</span>
                            ${v.tag ? `<span class="mv-tag-pill">${_esc(v.tag)}</span>` : ''}
                            ${dur ? `<span class="mv-tag-pill mv-tag-muted">${_esc(dur)}</span>` : ''}
                            ${dbfs ? `<span class="mv-tag-pill mv-tag-muted">${_esc(dbfs)}</span>` : ''}
                        </div>
                        <div class="mv-voice-row-ref${v.ref_text ? '' : ' is-missing'}">${_esc(refSummary)}</div>
                    </div>
                    <div class="mv-voice-row-actions">
                        <button type="button" class="mv-rect-btn mv-preview-btn${isPlaying ? ' is-playing' : ''}" data-voice-id="${_esc(vid)}" title="试听">
                            ${mvIcon(isPlaying ? 'stop' : 'play')}
                        </button>
                        <button type="button" class="mv-bare-btn mv-voice-edit" data-voice-id="${_esc(vid)}" title="编辑逐字稿 / 头像">${mvIcon('edit')}</button>
                        <button type="button" class="mv-bare-btn mv-btn-danger mv-voice-del" data-voice-id="${_esc(vid)}" title="删除音色">${mvIcon('trash')}</button>
                    </div>
                </div>
            `;
        }).join('');

    root.innerHTML = `
        <div class="mv-atelier-bar">
            <div class="mv-atelier-heading">
                <span>音色声坊</span>
                <span class="mv-count-badge">${_voicesCache.length}</span>
            </div>
            <div class="mv-atelier-actions">
                <input type="search" id="mv-studio-search" class="mv-studio-input mv-search-input" placeholder="搜索音色或台词..." value="${_esc(_studioSearch)}">
                <button type="button" class="mv-pill-btn mv-pill-primary" id="mv-studio-new-btn">${mvIcon('plus')}<span>新建音色</span></button>
            </div>
        </div>
        <div class="mv-filter-row">${tagPills}</div>
        <div class="mv-voice-grid">${cardsHtml}</div>
    `;

    _bindStudioInfoTooltips(root);
    _bindMiniPlayers(root);
    syncAllRangeFills(root);

    root.querySelector('#mv-studio-new-btn')?.addEventListener('click', () => openVoiceWizard('create'));
    const searchEl = root.querySelector('#mv-studio-search');
    searchEl?.addEventListener('input', () => {
        _studioSearch = searchEl.value.trim();
        renderStudioTab();
    });
    root.querySelectorAll('.mv-filter-pill').forEach(pill => {
        pill.addEventListener('click', () => {
            _studioFilterTag = pill.dataset.tag || 'ALL';
            renderStudioTab();
        });
    });
    root.querySelectorAll('.mv-preview-btn').forEach(btn => {
        btn.addEventListener('click', () => _togglePreviewVoice(btn.dataset.voiceId, btn));
    });
    root.querySelectorAll('.mv-voice-edit').forEach(btn => {
        btn.addEventListener('click', () => {
            const vid = btn.dataset.voiceId;
            const obj = _voicesCache.find(v => (v.filename || v.name) === vid);
            if (obj) openVoiceWizard('edit', obj);
        });
    });
    root.querySelectorAll('.mv-voice-del').forEach(btn => {
        btn.addEventListener('click', async () => {
            const vid = btn.dataset.voiceId;
            if (!confirm(`确定删除音色「${vid}」吗？音频、逐字稿与头像将一并移除。`)) return;
            try {
                await deleteVoiceItem(_ctx.getSettings(), vid);
                _toast('success', `已删除 ${vid}`);
                await refreshStudioVoices(true);
                renderStudioTab();
                renderCastTab();
            } catch (e) {
                _toast('error', `删除失败: ${e.message}`);
            }
        });
    });
}

// ==================== 图坊：独立生图测试与声线立绘绑定 ====================
async function _refreshLorasCache(force = false) {
    if (!_ctx) return;
    if (!force && _lorasLoaded) return;
    try {
        const cfg = typeof _ctx.getComfyConfig === 'function' ? _ctx.getComfyConfig() : {};
        const res = await fetchComfyLoras(getSidecarOrigin(_ctx.getSettings()), cfg.origin || 'http://127.0.0.1:8188');
        if (Array.isArray(res?.loras)) {
            _lorasCache = res.loras;
            _lorasLoaded = true;
        }
    } catch {
        // ComfyUI 离线时保持现有列表
    }
}

let _imgLabViewMode = 'library'; // 'library' | 'workbench'

export function renderImageTab() {
    const root = document.getElementById('mv-studio-tab-image');
    if (!root || !_ctx) return;

    if (!_isPluginMasterEnabled()) {
        _syncFloatWorkbenchBtn();
        _renderPluginDisabledState(root);
        return;
    }

    _syncFloatWorkbenchBtn();
    if (_imgLabViewMode === 'library') {
        _renderPortraitLibraryView(root);
        return;
    }

    const cfg = _getComfyCfg();
    const sidecarOrigin = getSidecarOrigin(_ctx.getSettings());
    const cardId = typeof _ctx.getCardId === 'function' ? _ctx.getCardId() : 'default';
    const characters = typeof _ctx.getMergedCharacterList === 'function' ? (_ctx.getMergedCharacterList() || []) : [];

    if (!_imgLabBindChar && characters.length) {
        _imgLabBindChar = characters[0].name;
    }
    if (_imgLabBindChar && (!cfg.imgLabSliderValues || !Object.keys(cfg.imgLabSliderValues).length)) {
        const initVals = getCharSliderLoraValues(cfg, cardId, _imgLabBindChar);
        if (initVals && Object.keys(initVals).length) cfg.imgLabSliderValues = { ...initVals };
    }

    const sizePreset = cfg.sizePreset || '768x1024';
    const curW = alignDim16(cfg.width || 768, 768);
    const curH = alignDim16(cfg.height || 1024, 1024);

    const lora1Opts = `<option value="">不使用 LoRA 1</option>` + _lorasCache.map(name =>
        `<option value="${_esc(name)}"${name === (cfg.extraLora || '') ? ' selected' : ''}>${_esc(name)}</option>`
    ).join('');
    const lora2Opts = `<option value="">不使用 LoRA 2</option>` + _lorasCache.map(name =>
        `<option value="${_esc(name)}"${name === (cfg.extraLora2 || '') ? ' selected' : ''}>${_esc(name)}</option>`
    ).join('');
    const loraOn = Boolean(cfg.loraEnabled);
    const loraSectionHtml = `
        <div class="mv-field mv-il-span-2" id="mv-il-lora-box" style="${loraOn ? '' : 'display:none;'}">
            <div class="mv-il-lora-row">
                <div class="mv-il-lora-sel-col">
                    <label>LoRA 1</label>
                    <select id="mv-il-lora" class="mv-studio-select">${lora1Opts}</select>
                </div>
                <div class="mv-il-lora-str-col">
                    <span class="mv-il-lora-str-lbl">强度 <b id="mv-il-lora-str-val">${Number(cfg.loraStrength ?? 0.85).toFixed(2)}</b></span>
                    <input type="range" id="mv-il-lora-str" class="mv-il-lora-range" min="0" max="1.5" step="0.05" value="${cfg.loraStrength ?? 0.85}">
                </div>
            </div>
            <div id="mv-il-lora2-row" style="margin-top:8px;${(loraOn && cfg.extraLora) ? '' : 'display:none;'}">
                <div class="mv-il-lora-row">
                    <div class="mv-il-lora-sel-col">
                        <label>LoRA 2</label>
                        <select id="mv-il-lora2" class="mv-studio-select">${lora2Opts}</select>
                    </div>
                    <div class="mv-il-lora-str-col">
                        <span class="mv-il-lora-str-lbl">强度 <b id="mv-il-lora2-str-val">${Number(cfg.loraStrength2 ?? 0.85).toFixed(2)}</b></span>
                        <input type="range" id="mv-il-lora2-str" class="mv-il-lora-range" min="0" max="1.5" step="0.05" value="${cfg.loraStrength2 ?? 0.85}">
                    </div>
                </div>
            </div>
        </div>
    `;

    const sizeOpts = COMFY_SIZE_PRESETS.map(p =>
        `<option value="${p.id}"${p.id === sizePreset ? ' selected' : ''}>${_esc(p.label)}</option>`
    ).join('');

    const bindOpts = characters.length === 0
        ? `<option value="">当前对话暂无角色（请先对话）</option>`
        : characters.map(c => {
            const hasPt = _portraitsByChar.has(c.name) ? ' · 已有立绘' : '';
            return `<option value="${_esc(c.name)}"${c.name === _imgLabBindChar ? ' selected' : ''}>${_esc(c.name)}${hasPt}</option>`;
        }).join('');

    const seedMode = cfg.seedMode || 'random';

    const refSlotHtml = _imgLabRefDataUrl
        ? `<div class="mv-il-ref-thumb-wrap" title="已添加参考图">
                <img src="${_esc(_imgLabRefDataUrl)}" alt="参考图">
                <button type="button" class="mv-il-ref-clear" id="mv-il-ref-clear" title="清除参考图">${mvIcon('close')}</button>
           </div>`
        : `<button type="button" class="mv-il-ref-add" id="mv-il-ref-add" title="添加参考图（支持手机相册或电脑图片）">${mvIcon('plus')}</button>`;

    const refSlidersHtml = _imgLabRefDataUrl ? `
        <div class="mv-il-ref-pair mv-il-span-2">
            <div class="mv-field">
                <label>参考强度 <b id="mv-il-str-val">${Number(cfg.strength ?? 1).toFixed(2)}</b></label>
                <input type="range" id="mv-il-str" min="0" max="2" step="0.05" value="${cfg.strength ?? 1}">
            </div>
            <div class="mv-field">
                <label>保真度 <b id="mv-il-fid-val">${Number(cfg.fidelity ?? 1).toFixed(2)}</b></label>
                <input type="range" id="mv-il-fid" min="0" max="1" step="0.05" value="${cfg.fidelity ?? 1}">
            </div>
        </div>
    ` : '';

    const isCustomSize = sizePreset === 'custom';
    root.innerHTML = `
        <div class="mv-imglab-stage">
            <div class="mv-imglab-topbar">
                <div class="mv-imglab-top-left">
                    <button type="button" class="mv-bare-text-btn" id="mv-il-back-library" title="返回立绘库列表">← 返回立绘库</button>
                    <span class="mv-imglab-top-dim" id="mv-il-top-dim">${curW}×${curH}</span>
                </div>
                <div class="mv-imglab-top-actions">
                    <div class="mv-il-top-seed">
                        <select id="mv-il-seed-mode" class="mv-il-top-seed-sel" title="随机种子模式">
                            <option value="random"${seedMode === 'random' ? ' selected' : ''}>随机种子</option>
                            <option value="lock"${seedMode === 'lock' ? ' selected' : ''}>锁定</option>
                            <option value="fixed"${seedMode === 'fixed' ? ' selected' : ''}>固定</option>
                        </select>
                        <span class="mv-il-seed-readonly mv-il-top-seed-val" id="mv-il-seed-lock-val" style="${seedMode === 'lock' ? '' : 'display:none;'}" title="当前锁定的上一个种子">${cfg.lastSeed || 4242}</span>
                        <input type="number" id="mv-il-seed-num" class="mv-il-top-seed-input" style="${seedMode === 'fixed' ? '' : 'display:none;'}" value="${cfg.fixedSeed || 4242}" placeholder="种子">
                    </div>
                    <button type="button" class="mv-bare-text-btn" id="mv-il-refresh-lora" title="从 ComfyUI 同步 LoRA 列表">刷新 LoRA</button>
                </div>
            </div>
            <div class="mv-imglab-collapsed-bar" id="mv-il-collapsed-bar" style="display:none;">
                <span>已收起预览以腾出输入空间</span>
                <button type="button" class="mv-bare-text-btn" id="mv-il-restore-stage">恢复图框</button>
            </div>
            <div class="mv-imglab-preview${_imgLabResultUrl ? ' has-image' : ''}">
                ${_imgLabResultUrl
                    ? `<img class="mv-imglab-bg-blur" src="${_esc(_imgLabResultUrl)}" alt="" aria-hidden="true">
                       <img class="mv-imglab-main-img" src="${_esc(_imgLabResultUrl)}" alt="测试生图预览">
                       <span class="mv-imglab-seed-tag">Seed ${_imgLabResultSeed}</span>`
                    : `<div class="mv-imglab-empty">${mvIcon('camera')}<span>输入提示词点击生成，即可预览并绑定为角色立绘</span></div>`}
            </div>
            <div class="mv-imglab-bind-bar${isCustomSize ? ' is-custom-size' : ''}" id="mv-il-bind-bar">
                <div class="mv-il-stage-size">
                    <select id="mv-il-size" class="mv-studio-select" title="画面尺寸">${sizeOpts}</select>
                    <div class="mv-il-wh-inputs" id="mv-il-custom-dims-box" style="${isCustomSize ? '' : 'display:none;'}">
                        <input type="number" id="mv-il-w" class="mv-studio-input" step="16" min="256" max="2048" value="${curW}" title="宽 (16倍数)">
                        <span>×</span>
                        <input type="number" id="mv-il-h" class="mv-studio-input" step="16" min="256" max="2048" value="${curH}" title="高 (16倍数)">
                    </div>
                </div>
                <div class="mv-il-stage-bind">
                    <div class="mv-il-combo-box">
                        <select id="mv-il-bind-char" class="mv-il-combo-select" title="选择要绑定的角色">${bindOpts}</select>
                        <button type="button" class="mv-il-combo-btn" id="mv-il-bind-btn"${!_imgLabResultUrl || !characters.length ? ' disabled' : ''}>绑定</button>
                    </div>
                </div>
            </div>
        </div>

        <div class="mv-imglab-prompt-card">
            <div class="mv-wiz-row-head">
                <span>测试生图提示词</span>
                <div style="display:flex;gap:6px;align-items:center;">
                    ${_imgLabResultUrl ? `<button type="button" class="mv-pill-btn mv-pill-ghost mv-il-tpl-btn" id="mv-il-save-lib" title="将当前生成结果保存到立绘库">${mvIcon('save')} ${_imgLabLibTarget ? `存回「${_esc(_imgLabLibTarget.charName)}」` : '存进立绘库'}</button>` : ''}
                    <button type="button" class="mv-pill-btn mv-pill-ghost mv-il-tpl-btn" id="mv-il-fill-tpl">${mvIcon('sparkle')} 填入立绘模板</button>
                </div>
            </div>
            <textarea id="mv-il-prompt" class="mv-studio-textarea" rows="3" placeholder="输入画面、外貌、服装、站姿描述...">${_esc(_imgLabPrompt)}</textarea>
            <div class="mv-imglab-gen-row">
                <button type="button" class="mv-il-lora-toggle${loraOn ? ' is-active' : ''}" id="mv-il-lora-toggle" title="开关额外 LoRA 选项">
                    <span class="mv-il-lora-dot"></span><span>LoRA</span>
                </button>
                <button type="button" class="mv-pill-btn mv-pill-primary mv-il-go-btn mv-glass-dark-btn" id="mv-il-gen-btn"${_imgLabBusy ? ' disabled' : ''}>
                    ${mvIcon('sparkle')}<span>${_imgLabBusy ? '显存切换并生图中...' : '开始生图'}</span>
                </button>
                <div class="mv-il-ref-slot">
                    <input type="file" id="mv-il-ref-file" accept="image/*" style="display:none;">
                    ${refSlotHtml}
                </div>
            </div>
            ${refSlidersHtml}
        </div>

        <div class="mv-imglab-controls">
            <div class="mv-field mv-il-span-2">
                <label>画风标签（自动置入提示词最前）</label>
                <div class="mv-il-style-bar">
                    <div class="mv-il-style-current" id="mv-il-style-current">
                        <div class="mv-il-style-text-wrap">
                            ${cfg.styleTag
                                ? `<span class="mv-il-style-name">${_esc(cfg.styleName || cfg.styleTag)}</span>`
                                : `<span class="mv-il-style-empty">默认（未指定画风标签）</span>`}
                        </div>
                    </div>
                    ${cfg.styleTag ? `<button type="button" class="mv-bare-btn mv-il-style-clear" id="mv-il-style-clear" title="清除画风">${mvIcon('close')}</button>` : ''}
                    <button type="button" class="mv-pill-btn mv-pill-ghost mv-il-style-pick" id="mv-il-style-pick">${mvIcon('palette')}<span>画风库</span></button>
                </div>
            </div>

            <div class="mv-field mv-il-span-2">
                <div class="mv-chassis-wrap">
                <details class="mv-chassis-box" id="mv-il-chassis-box">
                    <summary>角色底盘语料库</summary>
                    <div class="mv-chassis-body">
                        <div id="mv-il-chassis-groups"></div>
                        <div class="mv-chassis-add-row">
                            <input type="text" id="mv-il-chassis-new" class="mv-studio-input" placeholder="添加底盘词（如：九尾狐、二头身、透明幽灵）">
                            <button type="button" class="mv-pill-btn mv-pill-ghost" id="mv-il-chassis-add">+ 添加</button>
                            <button type="button" class="mv-pill-btn mv-pill-ghost" id="mv-il-chassis-manage" title="编辑/新增分类与词条">✎ 管理</button>
                        </div>
                        <div class="mv-chassis-opts-row">
                            <button type="button" class="mv-pill-btn mv-pill-ghost" id="mv-il-chassis-save-char">保存为当前绑定角色的底盘</button>
                        </div>
                    </div>
                </details>
                <div class="mv-chassis-selected-bar" id="mv-il-chassis-selected"></div>
                </div>
            </div>

            <div class="mv-field mv-il-span-2">
                ${_renderSliderLoraBoxHtml(cfg, (cfg.imgLabSliderValues && typeof cfg.imgLabSliderValues === 'object') ? cfg.imgLabSliderValues : {}, 'mv-il', '<div class="mv-chassis-opts-row"><button type="button" class="mv-pill-btn mv-pill-ghost" id="mv-il-slora-save-char">保存滑块给当前绑定角色</button></div>')}
            </div>

            ${loraSectionHtml}
        </div>
    `;

    syncAllRangeFills(root);

    root.querySelector('#mv-il-back-library')?.addEventListener('click', () => {
        _imgLabViewMode = 'library';
        renderImageTab();
    });
    root.querySelector('#mv-il-save-lib')?.addEventListener('click', async () => {
        if (!_imgLabResultUrl) return;
        const oldM = document.getElementById('mv-save-lib-modal');
        if (oldM) oldM.remove();

        let folders = Array.isArray(_libFoldersCache) ? _libFoldersCache : [];
        if (!folders.length) {
            try {
                const fr = await fetchLibraryFolders(sidecarOrigin);
                folders = Array.isArray(fr?.folders) ? fr.folders : [];
                _libFoldersCache = folders;
            } catch {}
        }
        const defFolder = _imgLabLibTarget?.folderName || _libActiveFolder || (folders[0]?.name || '默认分类');
        const defChar = _imgLabLibTarget?.charName || root.querySelector('#mv-il-bind-char')?.value || _imgLabBindChar || '';
        const folderNames = [...new Set([defFolder, ...folders.map(f => f.name)].filter(Boolean))];
        const folderOptsHtml = folderNames.map(fn =>
            `<option value="${_esc(fn)}"${fn === defFolder ? ' selected' : ''}>${_esc(fn === 'Bangumi采集' ? '番薯采集' : fn)}</option>`
        ).join('') + `<option value="__new__">+ 新建分类...</option>`;

        const sm = document.createElement('div');
        sm.id = 'mv-save-lib-modal';
        sm.className = 'mv-comfy-modal-backdrop';
        sm.innerHTML = `
            <div class="mv-comfy-modal mv-save-lib-modal">
                <div class="mv-comfy-modal-head">
                    <span>存入立绘库</span>
                    <button type="button" class="mv-circle-btn" id="mv-slm-close">${mvIcon('close')}</button>
                </div>
                <div class="mv-comfy-modal-body mv-slm-body">
                    <div class="mv-slm-preview-row">
                        <img class="mv-slm-thumb" src="${_esc(_imgLabResultUrl)}" alt="">
                        <div class="mv-slm-hint">将自动标准化为 3:4 白底参考立绘并生成透明抠图。</div>
                    </div>
                    <div class="mv-field">
                        <label>存入分类</label>
                        <select id="mv-slm-folder-sel" class="mv-studio-select">${folderOptsHtml}</select>
                        <input type="text" id="mv-slm-folder-new" class="mv-studio-input" style="display:none;margin-top:6px;" placeholder="输入新分类名称（如：我的原创）">
                    </div>
                    <div class="mv-field">
                        <label>角色名称</label>
                        <input type="text" id="mv-slm-char" class="mv-studio-input" value="${_esc(defChar)}" placeholder="输入自定义角色名称...">
                        ${characters.length ? `
                            <div class="mv-slm-char-chips">
                                ${characters.slice(0, 8).map(c => `<button type="button" class="mv-slm-chip" data-cname="${_esc(c.name)}">${_esc(c.name)}</button>`).join('')}
                            </div>
                        ` : ''}
                    </div>
                    <button type="button" class="mv-pill-btn mv-pill-primary mv-slm-submit" id="mv-slm-go">确认存入立绘库</button>
                </div>
            </div>
        `;
        document.body.appendChild(sm);
        const closeSm = () => sm.remove();
        sm.querySelector('#mv-slm-close').onclick = closeSm;
        sm.addEventListener('click', e => { if (e.target === sm) closeSm(); });

        const fSel = sm.querySelector('#mv-slm-folder-sel');
        const fNew = sm.querySelector('#mv-slm-folder-new');
        const cInp = sm.querySelector('#mv-slm-char');
        fSel.onchange = () => {
            const isNew = fSel.value === '__new__';
            fNew.style.display = isNew ? '' : 'none';
            if (isNew) fNew.focus();
        };
        sm.querySelectorAll('.mv-slm-chip').forEach(ch => {
            ch.onclick = () => { if (cInp) cInp.value = ch.dataset.cname || ''; };
        });
        sm.querySelector('#mv-slm-go').onclick = async () => {
            const folderName = (fSel.value === '__new__' ? fNew.value : fSel.value).trim() || '默认分类';
            const charName = (cInp?.value || '').trim();
            if (!charName) { _toast('warning', '请填写角色名称'); cInp?.focus(); return; }
            const goBtn = sm.querySelector('#mv-slm-go');
            goBtn.disabled = true;
            goBtn.textContent = '正在标准化并存入...';
            try {
                await saveLibraryItem(sidecarOrigin, {
                    folder_name: folderName,
                    char_name: charName,
                    image_b64: _imgLabResultUrl,
                    normalize_3_4: true,
                    auto_matting: true,
                });
                _libFoldersCache = null;
                _libItemsCache.delete(folderName);
                _imgLabLibTarget = { folderName, charName };
                _toast('success', `已将立绘保存到「${folderName} / ${charName}」`);
                closeSm();
            } catch (err) {
                _toast('error', `保存失败: ${err.message}`);
                goBtn.disabled = false;
                goBtn.textContent = '确认存入立绘库';
            }
        };
    });
    root.querySelector('#mv-il-refresh-lora')?.addEventListener('click', async () => {
        await _refreshLorasCache(true);
        _toast('success', `已同步 ${_lorasCache.length} 个 LoRA`);
        renderImageTab();
    });
    root.querySelector('#mv-il-resume-tts')?.addEventListener('click', async () => {
        try {
            const res = await resumeTtsBackend(sidecarOrigin, cfg.origin || 'http://127.0.0.1:8188');
            _toast(res.tts_alive ? 'success' : 'warning', res.tts_alive ? 'TTS 后端已恢复' : '未能拉起 TTS 后端');
        } catch (err) {
            _toast('error', `恢复失败: ${err.message}`);
        }
    });

    const promptEl = root.querySelector('#mv-il-prompt');
    const stageEl = root.querySelector('.mv-imglab-stage');
    let _typingBlurTimer = 0;
    const _setTypingCollapsed = (on) => {
        if (!stageEl) return;
        stageEl.classList.toggle('is-typing-collapsed', !!on);
    };
    root.querySelectorAll('#mv-il-prompt, #mv-il-chassis-new').forEach(inp => {
        inp.addEventListener('focus', () => {
            if (_typingBlurTimer) { clearTimeout(_typingBlurTimer); _typingBlurTimer = 0; }
            if (window.innerWidth <= 900 || 'ontouchstart' in window) {
                _setTypingCollapsed(true);
                setTimeout(() => { try { inp.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch {} }, 120);
            }
        });
        inp.addEventListener('blur', () => {
            if (_typingBlurTimer) clearTimeout(_typingBlurTimer);
            _typingBlurTimer = setTimeout(() => {
                const active = document.activeElement;
                if (!active || !active.matches || !active.matches('#mv-il-prompt, #mv-il-chassis-new')) {
                    _setTypingCollapsed(false);
                }
            }, 180);
        });
    });
    root.querySelector('#mv-il-restore-stage')?.addEventListener('click', () => {
        if (_typingBlurTimer) { clearTimeout(_typingBlurTimer); _typingBlurTimer = 0; }
        _setTypingCollapsed(false);
    });
    root.querySelector('#mv-il-gen-btn')?.addEventListener('click', () => _setTypingCollapsed(false));
    const activeCharForChassis = root.querySelector('#mv-il-bind-char')?.value || _imgLabBindChar || '';
    const chassisState = new Set(getCharChassisTags(cfg, cardId, activeCharForChassis));
    const { reRenderGroups: renderChassisUi } = _bindChassisBoxEvents(root, {
        cfg,
        activeSet: chassisState,
        prefix: 'mv-il',
        onChange: () => {
            const ch = root.querySelector('#mv-il-bind-char')?.value || _imgLabBindChar;
            if (ch) {
                setCharChassisTags(cfg, cardId, ch, Array.from(chassisState));
                _saveComfySettings();
                renderCastTab();
                window.dispatchEvent(new CustomEvent('mv-chassis-updated', { detail: { cardId, charName: ch, source: 'imglab' } }));
            }
        },
    });
    window.__mvSyncImgLabChassis = (detail = {}) => {
        if (detail.source === 'imglab') return;
        const ch = root.querySelector('#mv-il-bind-char')?.value || _imgLabBindChar || '';
        if (!detail.charName || !ch || detail.charName === ch) {
            chassisState.clear();
            if (ch) getCharChassisTags(cfg, cardId, ch).forEach(t => chassisState.add(t));
        }
        renderChassisUi();
    };

    root.querySelector('#mv-il-chassis-save-char')?.addEventListener('click', () => {
        const ch = root.querySelector('#mv-il-bind-char')?.value || _imgLabBindChar;
        if (!ch) { _toast('warning', '请先选择要绑定的角色'); return; }
        setCharChassisTags(cfg, cardId, ch, Array.from(chassisState));
        _saveComfySettings();
        renderCastTab();
        _toast('success', `已保存「${ch}」的底盘标签（已同步到声线与正文生图）`);
    });

    if (!cfg.imgLabSliderValues || typeof cfg.imgLabSliderValues !== 'object') cfg.imgLabSliderValues = {};
    const ilSliderVals = cfg.imgLabSliderValues;
    _bindSliderLoraBoxEvents(root, {
        cfg,
        valuesObj: ilSliderVals,
        prefix: 'mv-il',
        onChange: () => _saveComfySettings(),
        onReRender: () => renderImageTab(),
    });
    root.querySelector('#mv-il-slora-save-char')?.addEventListener('click', () => {
        const ch = root.querySelector('#mv-il-bind-char')?.value || _imgLabBindChar;
        if (!ch) { _toast('warning', '请先选择要绑定的角色'); return; }
        setCharSliderLoraValues(cfg, cardId, ch, ilSliderVals);
        _saveComfySettings();
        _toast('success', `已保存「${ch}」的特殊滑块 LoRA（正文生图自动生效）`);
    });

    root.querySelector('#mv-il-bind-char')?.addEventListener('change', (e) => {
        const ch = e.target.value || '';
        const prevCh = _imgLabBindChar || ''; if (prevCh) setCharSliderLoraValues(cfg, cardId, prevCh, ilSliderVals);
        _imgLabBindChar = ch;
        chassisState.clear();
        getCharChassisTags(cfg, cardId, ch).forEach(t => chassisState.add(t));
        renderChassisUi();
        const charVals = getCharSliderLoraValues(cfg, cardId, ch);
        Object.keys(ilSliderVals).forEach(k => delete ilSliderVals[k]);
        Object.assign(ilSliderVals, charVals);
        _saveComfySettings();
        renderImageTab();
    });
    promptEl?.addEventListener('input', () => {
        _imgLabPrompt = promptEl.value;
        _saveComfySettings();
    });
    root.querySelector('#mv-il-fill-tpl')?.addEventListener('click', () => {
        _imgLabPrompt = cfg.portraitTemplate || 'solo，全身立绘，正脸站姿，双手自然下垂，纯色干净背景，五官清晰，平视镜头';
        if (promptEl) promptEl.value = _imgLabPrompt;
        _saveComfySettings();
    });

    const refFileEl = root.querySelector('#mv-il-ref-file');
    root.querySelector('#mv-il-ref-add')?.addEventListener('click', () => refFileEl?.click());
    refFileEl?.addEventListener('change', () => {
        const file = refFileEl.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
            const snapDim = { sizePreset: cfg.sizePreset, width: cfg.width, height: cfg.height, strength: cfg.strength, fidelity: cfg.fidelity };
            _imgLabRefDataUrl = String(reader.result || '');
            if (snapDim.sizePreset) cfg.sizePreset = snapDim.sizePreset;
            if (Number.isFinite(Number(snapDim.width))) cfg.width = Number(snapDim.width);
            if (Number.isFinite(Number(snapDim.height))) cfg.height = Number(snapDim.height);
            if (Number.isFinite(Number(snapDim.strength))) cfg.strength = Number(snapDim.strength);
            if (Number.isFinite(Number(snapDim.fidelity))) cfg.fidelity = Number(snapDim.fidelity);
            _saveComfySettings();
            renderImageTab();
        };
        reader.readAsDataURL(file);
    });
    root.querySelector('#mv-il-ref-clear')?.addEventListener('click', () => {
        _imgLabRefDataUrl = '';
        renderImageTab();
    });

    const bindSel = root.querySelector('#mv-il-bind-char');
    bindSel?.addEventListener('change', () => {
        _imgLabBindChar = bindSel.value;
        _saveComfySettings();
    });

    root.querySelector('#mv-il-style-pick')?.addEventListener('click', () => _openStyleCatalogModal());
    root.querySelector('#mv-il-style-clear')?.addEventListener('click', () => {
        cfg.styleId = '';
        cfg.styleName = '';
        cfg.styleTag = '';
        cfg.styleCleared = true;
        _saveComfySettings();
        renderImageTab();
    });

    const loraToggleBtn = root.querySelector('#mv-il-lora-toggle');
    const loraBox = root.querySelector('#mv-il-lora-box');
    const lora2Row = root.querySelector('#mv-il-lora2-row');
    const loraSel = root.querySelector('#mv-il-lora');
    const loraStr = root.querySelector('#mv-il-lora-str');
    const lora2Sel = root.querySelector('#mv-il-lora2');
    const lora2Str = root.querySelector('#mv-il-lora2-str');

    loraToggleBtn?.addEventListener('click', () => {
        cfg.loraEnabled = !cfg.loraEnabled;
        loraToggleBtn.classList.toggle('is-active', Boolean(cfg.loraEnabled));
        if (loraBox) loraBox.style.display = cfg.loraEnabled ? '' : 'none';
        if (lora2Row) lora2Row.style.display = (cfg.loraEnabled && cfg.extraLora) ? '' : 'none';
        _saveComfySettings();
    });

    loraSel?.addEventListener('change', () => {
        cfg.extraLora = loraSel.value;
        if (!cfg.extraLora) {
            cfg.extraLora2 = '';
            if (lora2Sel) lora2Sel.value = '';
        }
        if (lora2Row) lora2Row.style.display = (cfg.loraEnabled && cfg.extraLora) ? '' : 'none';
        _saveComfySettings();
    });
    loraStr?.addEventListener('input', () => {
        cfg.loraStrength = parseFloat(loraStr.value);
        const v = root.querySelector('#mv-il-lora-str-val');
        if (v) v.textContent = cfg.loraStrength.toFixed(2);
        _saveComfySettings();
    });

    lora2Sel?.addEventListener('change', () => {
        cfg.extraLora2 = lora2Sel.value;
        _saveComfySettings();
    });
    lora2Str?.addEventListener('input', () => {
        cfg.loraStrength2 = parseFloat(lora2Str.value);
        const v = root.querySelector('#mv-il-lora2-str-val');
        if (v) v.textContent = cfg.loraStrength2.toFixed(2);
        _saveComfySettings();
    });

    const seedModeEl = root.querySelector('#mv-il-seed-mode');
    const seedLockValEl = root.querySelector('#mv-il-seed-lock-val');
    const seedNumEl = root.querySelector('#mv-il-seed-num');
    seedModeEl?.addEventListener('change', () => {
        cfg.seedMode = seedModeEl.value;
        if (seedLockValEl) {
            seedLockValEl.textContent = String(cfg.lastSeed || 4242);
            seedLockValEl.style.display = cfg.seedMode === 'lock' ? '' : 'none';
        }
        if (seedNumEl) seedNumEl.style.display = cfg.seedMode === 'fixed' ? '' : 'none';
        _saveComfySettings();
    });
    seedNumEl?.addEventListener('input', () => {
        const n = parseInt(seedNumEl.value, 10);
        if (Number.isFinite(n) && n >= 0) {
            cfg.fixedSeed = n;
            _saveComfySettings();
        }
    });
    seedNumEl?.addEventListener('change', () => {
        cfg.fixedSeed = parseInt(seedNumEl.value, 10) || 4242;
        seedNumEl.value = String(cfg.fixedSeed);
        _saveComfySettings();
    });

    const bindBarEl = root.querySelector('#mv-il-bind-bar');
    const sizeEl = root.querySelector('#mv-il-size');
    const customDimsBox = root.querySelector('#mv-il-custom-dims-box');
    const wEl = root.querySelector('#mv-il-w');
    const hEl = root.querySelector('#mv-il-h');
    const topDimEl = root.querySelector('#mv-il-top-dim');
    sizeEl?.addEventListener('change', () => {
        cfg.sizePreset = sizeEl.value;
        const isCustom = cfg.sizePreset === 'custom';
        const preset = COMFY_SIZE_PRESETS.find(p => p.id === cfg.sizePreset);
        if (preset && !isCustom) {
            cfg.width = preset.width;
            cfg.height = preset.height;
            if (wEl) wEl.value = String(preset.width);
            if (hEl) hEl.value = String(preset.height);
        }
        if (bindBarEl) bindBarEl.classList.toggle('is-custom-size', isCustom);
        if (customDimsBox) customDimsBox.style.display = isCustom ? '' : 'none';
        if (topDimEl) topDimEl.textContent = `${cfg.width || 768}×${cfg.height || 1024}`;
        _saveComfySettings();
    });
    const syncCustomDims = (alignInput) => {
        const w = alignDim16(wEl?.value, 768);
        const h = alignDim16(hEl?.value, 1024);
        cfg.sizePreset = 'custom';
        cfg.width = w;
        cfg.height = h;
        if (alignInput) {
            if (wEl) wEl.value = w;
            if (hEl) hEl.value = h;
        }
        if (topDimEl) topDimEl.textContent = `${w}×${h}`;
        _saveComfySettings();
    };
    wEl?.addEventListener('input', () => syncCustomDims(false));
    hEl?.addEventListener('input', () => syncCustomDims(false));
    wEl?.addEventListener('change', () => syncCustomDims(true));
    hEl?.addEventListener('change', () => syncCustomDims(true));

    const strEl = root.querySelector('#mv-il-str');
    const fidEl = root.querySelector('#mv-il-fid');
    strEl?.addEventListener('input', () => {
        cfg.strength = parseFloat(strEl.value);
        const v = root.querySelector('#mv-il-str-val');
        if (v) v.textContent = cfg.strength.toFixed(2);
        _saveComfySettings();
    });
    fidEl?.addEventListener('input', () => {
        cfg.fidelity = parseFloat(fidEl.value);
        const v = root.querySelector('#mv-il-fid-val');
        if (v) v.textContent = cfg.fidelity.toFixed(2);
        _saveComfySettings();
    });

    const genBtn = root.querySelector('#mv-il-gen-btn');
    genBtn?.addEventListener('click', async () => {
        const promptText = (promptEl?.value || '').trim();
        if (!promptText) {
            _toast('warning', '请先输入生图提示词');
            return;
        }
        _imgLabPrompt = promptText;
        _imgLabBusy = true;
        genBtn.disabled = true;
        genBtn.innerHTML = `${mvIcon('sparkle')}<span>显存切换并生图中...</span>`;

        try {
            const activePresetId = cfg.sizePreset || ((cfg.width || cfg.height) ? 'custom' : '768x1024'); cfg.sizePreset = activePresetId;
            const curPreset = COMFY_SIZE_PRESETS.find(p => p.id === activePresetId);
            const w = activePresetId === 'custom'
                ? alignDim16(cfg.width, 768)
                : (curPreset?.width ?? alignDim16(cfg.width, 768));
            const h = activePresetId === 'custom'
                ? alignDim16(cfg.height, 1024)
                : (curPreset?.height ?? alignDim16(cfg.height, 1024));
            cfg.width = w;
            cfg.height = h;
            const hasRef = Boolean(_imgLabRefDataUrl);
            const built = buildComfyWorkflow(cfg, {
                prompt: promptText,
                chassisTags: Array.from(chassisState),
                sliderValues: ilSliderVals,
                width: w,
                height: h,
                disableReference: !hasRef,
            });
            cfg.lastSeed = built.seed;
            _saveComfySettings();

            const res = await generateComfyImage(sidecarOrigin, {
                comfyui_origin: cfg.origin || 'http://127.0.0.1:8188',
                workflow: built.workflow,
                reference_image_b64: hasRef ? _imgLabRefDataUrl : '',
                free_after: true,
            });
            _imgLabResultUrl = `data:${res.mime || 'image/png'};base64,${res.image_b64}`;
            _imgLabResultSeed = built.seed;
            _toast('success', `生成完成（Seed ${built.seed}）`);
        } catch (err) {
            _toast('error', `生图失败: ${err.message}`);
        } finally {
            _imgLabBusy = false;
            renderImageTab();
        }
    });

    root.querySelector('#mv-il-bind-btn')?.addEventListener('click', async () => {
        const targetChar = bindSel?.value || _imgLabBindChar;
        if (!targetChar || !_imgLabResultUrl) return;
        const btn = root.querySelector('#mv-il-bind-btn');
        if (btn) btn.disabled = true;
        try {
            const res = await saveCardPortrait(sidecarOrigin, {
                cardId,
                charName: targetChar,
                imageB64: _imgLabResultUrl,
                autoMatting: true,
            });
            if (chassisState.size > 0) {
                setCharChassisTags(cfg, cardId, targetChar, Array.from(chassisState));
                _saveComfySettings();
            }
            await _refreshPortraitsCache(true);
            renderCastTab();
            renderImageTab();
            if (res?.matting_note) _toast('warning', `已绑定给「${targetChar}」，抠图提示: ${res.matting_note}`);
            else _toast('success', `已将当前图绑定为「${targetChar}」的角色立绘并完成抠图`);
        } catch (err) {
            _toast('error', `绑定失败: ${err.message}`);
            if (btn) btn.disabled = false;
        }
    });
}

let _imgLabLibTarget = null;
let _libActiveFolder = '';

let _libCols = 3;
let _libSearch = '';
let _libSourceFilter = '';
let _quickBindTargetChar = '';
let _libJobPollTimer = null;
let _libFoldersCache = null;
const _libItemsCache = new Map();

function _syncFloatWorkbenchBtn() {
    const btn = document.getElementById('mv-il-enter-workbench');
    if (!btn) return;
    btn.style.display = (_isPluginMasterEnabled() && _activeMainTab === 'image' && _imgLabViewMode === 'library') ? 'flex' : 'none';
}

async function _renderPortraitLibraryView(root) {
    if (!root) return;
    _syncFloatWorkbenchBtn();
    const cfg = _getComfyCfg();
    const sidecarOrigin = getSidecarOrigin(_ctx?.getSettings?.());
    const cardId = typeof _ctx?.getCardId === 'function' ? _ctx.getCardId() : 'default';
    const characters = _ctx?.getMergedCharacterList?.()?.map(c => c.name) || [];

    const _isBgmLink = (v) => /(?:https?:\/\/|bangumi\.tv|bgm\.tv|\/subject\/|\/character\/)/i.test(String(v || '').trim());
    const initIsLink = _isBgmLink(_libSearch);

    root.innerHTML = `
        ${_quickBindTargetChar ? `
            <div class="mv-lib-quickbind-bar" id="mv-lib-quickbind-bar">
                <span>正在为「<b>${_esc(_quickBindTargetChar)}</b>」挑选立绘，点击下方角色立即绑定</span>
                <button type="button" class="mv-bare-text-btn" id="mv-lib-qb-cancel">取消</button>
            </div>
        ` : ''}
        <div class="mv-lib-bgm-bar">
            <div class="mv-lib-bgm-input-wrap">
                <input type="text" id="mv-lib-bgm-q" class="mv-studio-input mv-lib-bgm-input" placeholder="粘贴番薯链接或者搜本地角色名" value="${_esc(_libSearch)}">
                <button type="button" class="mv-pill-btn mv-lib-bgm-inbtn ${initIsLink ? 'is-pink' : 'is-search'}" id="mv-lib-bgm-go">${initIsLink ? `${mvIcon('sparkle')}<span>采集</span>` : '<span>本地搜索</span>'}</button>
            </div>
            <button type="button" class="mv-pill-btn mv-pill-ghost mv-lib-fanshu-btn" id="mv-lib-fanshu-btn" title="打开或复制 Bangumi 番组计划地址">番薯</button>
        </div>
        <div id="mv-lib-bgm-panel" style="display:none;"></div>

        <div id="mv-lib-job-bar" class="mv-lib-job-bar" style="display:none;">
            <div class="mv-lib-job-info">
                <span id="mv-lib-job-text">采集中...</span>
                <div class="mv-lib-job-track"><div class="mv-lib-job-fill" id="mv-lib-job-fill"></div></div>
            </div>
            <button type="button" class="mv-pill-btn mv-pill-ghost mv-btn-danger" id="mv-lib-job-cancel">终止</button>
        </div>

        <div class="mv-lib-source-bar" id="mv-lib-source-bar">
            <div class="mv-lib-source-left">
                <button type="button" class="mv-lib-source-badge${_libSourceFilter === 'fanshu' ? ' is-active' : ''}" data-source="fanshu">番薯采集</button>
                <button type="button" class="mv-lib-source-badge${_libSourceFilter === 'personal' ? ' is-active' : ''}" data-source="personal">个人</button>
            </div>
            <div class="mv-lib-topbar-right">
                <div class="mv-lib-plus-wrap">
                    <button type="button" class="mv-lib-plus-btn" id="mv-lib-plus-btn" title="上传立绘或新建分类">+</button>
                    <div class="mv-lib-plus-menu" id="mv-lib-plus-menu" style="display:none;">
                        <button type="button" id="mv-lib-upload-local">${mvIcon('upload')}<span>上传立绘</span></button>
                        <button type="button" id="mv-lib-new-folder"><span>+ 新建分类</span></button>
                    </div>
                    <input type="file" id="mv-lib-local-file" accept="image/*" style="display:none;">
                </div>
                <div class="mv-lib-cols-seg" id="mv-lib-cols" title="每行显示数量">
                    <button type="button" class="mv-lib-col-btn${_libCols === 2 ? ' is-active' : ''}" data-cols="2">2列</button>
                    <button type="button" class="mv-lib-col-btn${_libCols === 3 ? ' is-active' : ''}" data-cols="3">3列</button>
                    <button type="button" class="mv-lib-col-btn${_libCols === 4 ? ' is-active' : ''}" data-cols="4">4列</button>
                </div>
            </div>
        </div>

        <div class="mv-lib-folder-bar" id="mv-lib-folder-bar" style="display:none;">
            <div style="display:flex;align-items:center;gap:6px;width:100%;">
                <div class="mv-lib-folder-pills" id="mv-lib-folders" style="flex:1;min-width:0;"></div>
                <button type="button" class="mv-pill-btn mv-pill-ghost" id="mv-lib-folder-drawer-btn" style="flex-shrink:0;padding:3px 8px;font-size:0.76em;white-space:nowrap;" title="展开全部分类并搜索">全部分类 ▾</button>
            </div>
            <div id="mv-lib-folder-drawer" style="display:none;margin-top:8px;padding:8px;border-radius:10px;background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.09);">
                <div style="display:flex;align-items:center;gap:6px;margin-bottom:8px;">
                    <input type="text" id="mv-lib-folder-search" class="mv-studio-input" placeholder="筛选分类名..." style="flex:1;padding:4px 8px;font-size:0.8em;">
                    <button type="button" class="mv-bare-text-btn" id="mv-lib-folder-drawer-close" style="font-size:0.8em;">收起</button>
                </div>
                <div id="mv-lib-folder-drawer-grid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:6px;max-height:180px;overflow-y:auto;"></div>
            </div>
        </div>

        <div id="mv-lib-scattered-bar" style="display:none;margin:6px 0 4px;padding:7px 10px;border-radius:10px;background:rgba(245,158,11,0.1);border:1px solid rgba(245,158,11,0.28);align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:0.8em;"></div>

        <div id="mv-lib-grid" class="mv-lib-grid is-empty" data-cols="${_libCols}" style="--mv-lib-cols:${_libCols};max-height:none;"><div class="mv-ph-empty">加载中...</div></div>
    `;

    root.querySelector('#mv-lib-qb-cancel')?.addEventListener('click', () => {
        _quickBindTargetChar = '';
        renderImageTab();
    });

    const modal = root;
    const folderBarEl = modal.querySelector('#mv-lib-folder-bar');
    const foldersEl = modal.querySelector('#mv-lib-folders');
    const gridEl = modal.querySelector('#mv-lib-grid');
    const bgmPanel = modal.querySelector('#mv-lib-bgm-panel');
    const jobBar = modal.querySelector('#mv-lib-job-bar');
    const jobText = modal.querySelector('#mv-lib-job-text');
    const jobFill = modal.querySelector('#mv-lib-job-fill');
    let _currentFolderItems = [];

    modal.querySelectorAll('.mv-lib-col-btn').forEach(btn => {
        btn.onclick = () => {
            _libCols = Number(btn.dataset.cols) || 3;
            gridEl.style.setProperty('--mv-lib-cols', String(_libCols));
            gridEl.dataset.cols = String(_libCols);
            modal.querySelectorAll('.mv-lib-col-btn').forEach(b => b.classList.toggle('is-active', b === btn));
            renderGridItems();
        };
    });

    const openLibraryCharModal = (initialItem) => {
        let it = initialItem;
        const oldM = document.getElementById('mv-lib-char-modal');
        if (oldM) oldM.remove();

        const cm = document.createElement('div');
        cm.id = 'mv-lib-char-modal';
        cm.className = 'mv-comfy-modal-backdrop';
        document.body.appendChild(cm);
        const closeCm = () => cm.remove();
        cm.addEventListener('click', e => { if (e.target === cm) closeCm(); });

        const renderModalContent = (keepSelectedUrl = '') => {
            const ts = Date.now();
            const stands = it.stands || [];
            const albums = it.albums || [];
            const promotedMap = it.album_stands || {};
            const activeStandIds = new Set(stands.map(s => s.stand_id));
            const allMedia = [];
            stands.forEach(st => allMedia.push({ kind: 'stand', id: st.stand_id, url: `${sidecarOrigin}${st.original_url}?v=${ts}`, active: st.stand_id === it.active_stand }));
            albums.forEach(al => {
                if (promotedMap[al.album_id] && activeStandIds.has(promotedMap[al.album_id])) return;
                allMedia.push({ kind: 'album', id: al.album_id, url: `${sidecarOrigin}${al.url}?v=${ts}`, active: false });
            });
            const initialUrl = keepSelectedUrl || (it.promo_url ? `${sidecarOrigin}${it.promo_url}?v=${ts}` : '') || (allMedia[0]?.url || '');
            let selectedMedia = allMedia.find(m => m.url.split('?')[0] === initialUrl.split('?')[0]) || allMedia[0] || { kind: 'stand', id: it.active_stand, url: initialUrl };
            const boundChar = (it.bound_cards && it.bound_cards[cardId]) || '';
            const isPersonal = !it.bangumi_id;
            const bindCharOpts = characters.map(c => `<option value="${_esc(c)}"${c === boundChar ? ' selected' : ''}>${_esc(c)}</option>`).join('');

            cm.innerHTML = `
                <div class="mv-comfy-modal mv-lib-detail-modal">
                    <div class="mv-comfy-modal-head mv-lcm-head">
                        <div class="mv-lcm-title-wrap">
                            <span class="mv-lcm-title-text" id="mv-lcm-title-text">${_esc(it.char_name)}</span>
                            ${isPersonal ? `<button type="button" class="mv-bare-btn mv-lcm-rename-btn" id="mv-lcm-rename-btn" title="修改角色名称">${mvIcon('edit')}</button>` : ''}
                            <div class="mv-lcm-rename-box" id="mv-lcm-rename-box" style="display:none;">
                                <input type="text" class="mv-studio-input mv-lcm-rename-inp" id="mv-lcm-rename-inp" value="${_esc(it.char_name)}" placeholder="角色名称">
                                <button type="button" class="mv-pill-btn mv-pill-primary mv-lcm-rename-save" id="mv-lcm-rename-save">保存</button>
                            </div>
                            ${boundChar ? `<span class="mv-lcm-bound-pill">已绑「${_esc(boundChar)}」</span>` : ''}
                        </div>
                        <button type="button" class="mv-circle-btn" id="mv-lcm-close">${mvIcon('close')}</button>
                    </div>
                    <div class="mv-comfy-modal-body mv-lcm-body">
                        <div class="mv-lcm-preview-wrap">
                            <img id="mv-lcm-main-img" crossorigin="anonymous" src="${_esc(initialUrl)}" alt="${_esc(it.char_name)}">
                        </div>
                        ${allMedia.length ? `
                            <div class="mv-lcm-strip" id="mv-lcm-strip">
                                ${allMedia.map((m, i) => `
                                    <div class="mv-lcm-thumb${m.active ? ' is-active' : ''}${m.id === selectedMedia.id && m.kind === selectedMedia.kind ? ' is-selected' : (i === 0 && !m.active ? ' is-selected' : '')}" data-kind="${m.kind}" data-id="${_esc(m.id)}" data-url="${_esc(m.url)}" title="${m.kind === 'stand' ? '3:4 白底参考立绘' : '相册原图'}">
                                        <img src="${_esc(m.url)}" alt="">
                                        ${m.kind === 'stand' ? '<span class="mv-lcm-tag">立绘</span>' : ''}
                                        ${m.kind === 'stand' && stands.length > 1 ? `<button type="button" class="mv-lib-stand-del" data-sid="${_esc(m.id)}" title="删除此立绘">×</button>` : ''}
                                    </div>
                                `).join('')}
                            </div>
                        ` : ''}
                        <div class="mv-lcm-actions-stack">
                            <div class="mv-lcm-role-btns">
                                <button type="button" class="mv-pill-btn mv-pill-ghost" id="mv-lcm-set-stand">设为白底立绘 (3:4+抠图)</button>
                                <button type="button" class="mv-pill-btn mv-pill-ghost" id="mv-lcm-set-promo">设为图库封面</button>
                            </div>
                            ${characters.length ? `
                                <div class="mv-chassis-wrap">
                                <details class="mv-chassis-box mv-lcm-chassis-box" id="mv-lcm-chassis-box">
                                    <summary>角色底盘语料库</summary>
                                    <div class="mv-chassis-body">
                                        <div id="mv-lcm-chassis-groups"></div>
                                        <div class="mv-chassis-add-row">
                                            <input type="text" id="mv-lcm-chassis-new" class="mv-studio-input" placeholder="添加自定义底盘词">
                                            <button type="button" class="mv-pill-btn mv-pill-ghost" id="mv-lcm-chassis-add">+ 添加</button>
                                            <button type="button" class="mv-pill-btn mv-pill-ghost" id="mv-lcm-chassis-manage" title="编辑/新增分类与词条">✎ 管理</button>
                                        </div>
                                    </div>
                                </details>
                                <div class="mv-chassis-selected-bar" id="mv-lcm-chassis-selected"></div>
                                </div>
                            ` : ''}
                            <div class="mv-lcm-bottom-actions">
                                ${characters.length ? `
                                    <div class="mv-lib-bind-row" style="flex:1;min-width:170px;">
                                        <select class="mv-studio-select mv-lib-bind-sel" id="mv-lcm-bind-sel">${bindCharOpts}</select>
                                        <button type="button" class="mv-pill-btn mv-pill-primary" id="mv-lcm-bind-go">绑定声线</button>
                                    </div>
                                ` : ''}
                                <button type="button" class="mv-pill-btn mv-pill-ghost" id="mv-lcm-redraw">${mvIcon('sparkle')} 生图台二改</button>
                            </div>
                        </div>
                    </div>
                </div>
            `;

            cm.querySelector('#mv-lcm-close').onclick = closeCm;
            const lcmBindSel = cm.querySelector('#mv-lcm-bind-sel');
            const getLcmTargetChar = () => (boundChar || lcmBindSel?.value || '').trim();
            const lcmChassisSet = new Set(getCharChassisTags(cfg, cardId, getLcmTargetChar()));
            const syncLcmChassisSummary = () => {
                const sEl = cm.querySelector('#mv-lcm-chassis-summary');
                const ch = getLcmTargetChar();
                if (!sEl) return;
                const tagsText = lcmChassisSet.size ? Array.from(lcmChassisSet).join('、') : '未设';
                sEl.textContent = ch ? `（${ch} · ${tagsText}）` : '';
            };
            const bindLcmChassis = () => {
                if (!cm.querySelector('#mv-lcm-chassis-groups')) return;
                _bindChassisBoxEvents(cm, {
                    cfg,
                    activeSet: lcmChassisSet,
                    prefix: 'mv-lcm',
                    onChange: () => {
                        const ch = getLcmTargetChar();
                        if (ch) {
                            setCharChassisTags(cfg, cardId, ch, Array.from(lcmChassisSet));
                            _saveComfySettings();
                            renderCastTab();
                            window.dispatchEvent(new CustomEvent('mv-chassis-updated', { detail: { cardId, charName: ch, source: 'libmodal' } }));
                        }
                        syncLcmChassisSummary();
                    },
                });
                syncLcmChassisSummary();
            };
            bindLcmChassis();
            if (lcmBindSel) {
                lcmBindSel.addEventListener('change', () => {
                    if (boundChar) return;
                    lcmChassisSet.clear();
                    getCharChassisTags(cfg, cardId, getLcmTargetChar()).forEach(t => lcmChassisSet.add(t));
                    bindLcmChassis();
                });
            }
            const mainImg = cm.querySelector('#mv-lcm-main-img');
            const refreshModalInPlace = async (nextKeepUrl = '') => {
                _libItemsCache.delete(_libActiveFolder);
                await loadFolderItems(_libActiveFolder, true);
                const fresh = _currentFolderItems.find(x => x.char_key === it.char_key);
                if (fresh) {
                    it = fresh;
                    renderModalContent(nextKeepUrl);
                } else {
                    closeCm();
                }
            };

            const renameBtn = cm.querySelector('#mv-lcm-rename-btn');
            const renameBox = cm.querySelector('#mv-lcm-rename-box');
            const titleText = cm.querySelector('#mv-lcm-title-text');
            const renameInp = cm.querySelector('#mv-lcm-rename-inp');
            const renameSave = cm.querySelector('#mv-lcm-rename-save');
            if (renameBtn && renameBox && titleText) {
                renameBtn.onclick = () => {
                    titleText.style.display = 'none';
                    renameBtn.style.display = 'none';
                    renameBox.style.display = 'flex';
                    renameInp?.focus();
                    renameInp?.select();
                };
                const doRename = async () => {
                    const nextName = (renameInp?.value || '').trim();
                    if (!nextName || nextName === it.char_name) {
                        renameBox.style.display = 'none';
                        titleText.style.display = '';
                        renameBtn.style.display = '';
                        return;
                    }
                    if (renameSave) renameSave.disabled = true;
                    try {
                        await renameLibraryItem(sidecarOrigin, {
                            folder_name: _libActiveFolder,
                            char_key: it.char_key,
                            new_name: nextName,
                        });
                        _toast('success', `已改名为「${nextName}」`);
                        await refreshModalInPlace(mainImg?.src || '');
                    } catch (err) {
                        _toast('error', `改名失败: ${err.message}`);
                        if (renameSave) renameSave.disabled = false;
                    }
                };
                if (renameSave) renameSave.onclick = doRename;
                if (renameInp) renameInp.onkeydown = (e) => { if (e.key === 'Enter') doRename(); };
            }

            cm.querySelectorAll('.mv-lcm-thumb').forEach(th => {
                th.onclick = async (e) => {
                    if (e.target.closest('.mv-lib-stand-del')) return;
                    selectedMedia = { kind: th.dataset.kind, id: th.dataset.id, url: th.dataset.url };
                    if (mainImg && th.dataset.url) mainImg.src = th.dataset.url;
                    cm.querySelectorAll('.mv-lcm-thumb').forEach(x => x.classList.toggle('is-selected', x === th));
                    if (th.dataset.kind === 'stand') {
                        await activateLibraryStand(sidecarOrigin, { folder_name: _libActiveFolder, char_key: it.char_key, stand_id: th.dataset.id });
                        it.active_stand = th.dataset.id;
                    }
                };
            });
            cm.querySelectorAll('.mv-lib-stand-del').forEach(delBtn => {
                delBtn.onclick = async (e) => {
                    e.stopPropagation();
                    if (!confirm('删除这张立绘？')) return;
                    await deleteLibraryItem(sidecarOrigin, _libActiveFolder, it.char_key, delBtn.dataset.sid);
                    _toast('success', '已删除该立绘');
                    await refreshModalInPlace();
                };
            });
            cm.querySelector('#mv-lcm-set-stand').onclick = async () => {
                const btn = cm.querySelector('#mv-lcm-set-stand');
                btn.disabled = true;
                try {
                    if (selectedMedia.kind === 'album') {
                        const res = await setLibraryItemFromAlbum(sidecarOrigin, {
                            folder_name: _libActiveFolder,
                            char_key: it.char_key,
                            album_id: selectedMedia.id,
                            role: 'stand',
                            normalize_3_4: true,
                            auto_matting: true,
                        });
                        _toast(res?.already_exists ? 'info' : 'success', res?.already_exists ? '该图已设为立绘，已为您切换为当前立绘' : '已设为 3:4 白底参考立绘并完成抠图');
                    } else {
                        await activateLibraryStand(sidecarOrigin, { folder_name: _libActiveFolder, char_key: it.char_key, stand_id: selectedMedia.id });
                        _toast('success', '已切换为当前白底参考立绘');
                    }
                    await refreshModalInPlace(mainImg?.src || '');
                } catch (err) {
                    _toast('error', `设置失败: ${err.message}`);
                    btn.disabled = false;
                }
            };
            cm.querySelector('#mv-lcm-set-promo').onclick = async () => {
                const btn = cm.querySelector('#mv-lcm-set-promo');
                btn.disabled = true;
                try {
                    if (selectedMedia.kind === 'album') {
                        await setLibraryItemFromAlbum(sidecarOrigin, {
                            folder_name: _libActiveFolder,
                            char_key: it.char_key,
                            album_id: selectedMedia.id,
                            role: 'promo',
                        });
                    } else {
                        await saveLibraryItem(sidecarOrigin, {
                            folder_name: _libActiveFolder,
                            char_name: it.char_name,
                            image_b64: await fetch(selectedMedia.url).then(r => r.blob()).then(b => new Promise(res => { const fr = new FileReader(); fr.onload = () => res(String(fr.result || '')); fr.readAsDataURL(b); })),
                            normalize_3_4: false,
                            auto_matting: false,
                            as_promo: true,
                        });
                    }
                    _toast('success', '已更新图库封面图');
                    await refreshModalInPlace();
                } catch (err) {
                    _toast('error', `设置失败: ${err.message}`);
                    btn.disabled = false;
                }
            };
            cm.querySelector('#mv-lcm-bind-go')?.addEventListener('click', async () => {
                const targetChar = cm.querySelector('#mv-lcm-bind-sel')?.value || '';
                if (!targetChar) return;
                const btn = cm.querySelector('#mv-lcm-bind-go');
                btn.disabled = true;
                try {
                    await bindLibraryItemToCard(sidecarOrigin, {
                        folder_name: _libActiveFolder,
                        char_key: it.char_key,
                        stand_id: selectedMedia.kind === 'stand' ? selectedMedia.id : it.active_stand,
                        card_id: cardId,
                        target_char_name: targetChar,
                        auto_matting: true,
                    });
                    await _refreshPortraitsCache(true);
                    renderCastTab();
                    _toast('success', `已绑定给「${targetChar}」`);
                    await refreshModalInPlace(mainImg?.src || '');
                } catch (err) {
                    _toast('error', `绑定失败: ${err.message}`);
                    btn.disabled = false;
                }
            });
            cm.querySelector('#mv-lcm-redraw').onclick = async () => {
                const imgSrc = mainImg?.src || selectedMedia.url;
                if (!imgSrc) return;
                try {
                    let dataUrl = '';
                    try {
                        const bustSep = imgSrc.includes('?') ? '&' : '?';
                        const fetchUrl = `${imgSrc}${bustSep}_cors=${Date.now()}`;
                        const resp = await fetch(fetchUrl, { mode: 'cors', cache: 'no-store' });
                        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
                        const blob = await resp.blob();
                        dataUrl = await new Promise((resolve, reject) => {
                            const r = new FileReader();
                            r.onload = () => resolve(String(r.result || ''));
                            r.onerror = () => reject(new Error('读取图片数据失败'));
                            r.readAsDataURL(blob);
                        });
                    } catch (fetchErr) {
                        if (mainImg && mainImg.complete && mainImg.naturalWidth > 0) {
                            const cv = document.createElement('canvas');
                            cv.width = mainImg.naturalWidth;
                            cv.height = mainImg.naturalHeight;
                            cv.getContext('2d').drawImage(mainImg, 0, 0);
                            dataUrl = cv.toDataURL('image/png');
                        } else {
                            throw fetchErr;
                        }
                    }
                    const cfg = _getComfyCfg();
                    _imgLabRefDataUrl = dataUrl;
                    _imgLabLibTarget = { folderName: _libActiveFolder, charName: it.char_name || '' };
                    _imgLabPrompt = cfg.portraitTemplate || 'solo，全身立绘，正脸站姿，双手自然下垂，纯色干净背景，五官清晰，平视镜头';

                    _saveComfySettings();
                    closeCm();
                    _imgLabViewMode = 'workbench';
                    renderImageTab();
                    _toast('info', `已将「${it.char_name}」挂入参考，生成后可点「存回」`);
                } catch (err) {
                    _toast('error', `载入二改失败: ${err.message}`);
                }
            };
        };

        renderModalContent();
    };

    const renderGridItems = () => {
        const q = _libSearch.trim().toLowerCase();
        const items = q
            ? _currentFolderItems.filter(it => String(it.char_name || '').toLowerCase().includes(q))
            : _currentFolderItems;
        if (!items.length) {
            gridEl.classList.add('is-empty');
            gridEl.innerHTML = `<div class="mv-ph-empty">${q ? '没有匹配的角色' : '还没有立绘，可以导入番薯计划链接或在生图台中创建立绘哦。'}</div>`;
            return;
        }
        gridEl.classList.remove('is-empty');
        const maxThumbs = _libCols === 2 ? 5 : (_libCols === 3 ? 3 : 0);
        gridEl.innerHTML = items.map((it, idx) => {
            const ver = it.mtime || 1;
            const coverUrl = it.promo_url ? `${sidecarOrigin}${it.promo_url}?w=320&v=${ver}` : '';
            const boundChar = (it.bound_cards && it.bound_cards[cardId]) || '';
            const stands = it.stands || [];
            const albums = it.albums || [];
            const promotedMap = it.album_stands || {};
            const activeStandIds = new Set(stands.map(s => s.stand_id));
            const activeStand = stands.find(s => s.stand_id === it.active_stand) || stands[0];
            const avatarUrl = activeStand?.cutout_url
                ? `${sidecarOrigin}${activeStand.cutout_url}?w=72&v=${ver}`
                : (activeStand?.original_url ? `${sidecarOrigin}${activeStand.original_url}?w=72&v=${ver}` : (it.promo_url ? `${sidecarOrigin}${it.promo_url}?w=72&v=${ver}` : ''));
            const miniThumbs = [];
            stands.forEach(st => miniThumbs.push(`${sidecarOrigin}${st.original_url}?w=72&v=${ver}`));
            albums.forEach(al => {
                if (promotedMap[al.album_id] && activeStandIds.has(promotedMap[al.album_id])) return;
                miniThumbs.push(`${sidecarOrigin}${al.url}?w=72&v=${ver}`);
            });
            const uniqueThumbs = maxThumbs > 0 ? [...new Set(miniThumbs)].slice(0, maxThumbs) : [];
            const hasFiveFade = _libCols === 2 && uniqueThumbs.length === 5;

            return `
                <div class="mv-lib-card" data-idx="${idx}" data-ck="${_esc(it.char_key)}">
                    <div class="mv-lib-media-wrap">
                        ${coverUrl ? `<img class="mv-lib-main-preview" src="${_esc(coverUrl)}" alt="${_esc(it.char_name)}" loading="lazy" decoding="async">` : '<div class="mv-lib-empty-box">暂无图片</div>'}
                        ${boundChar ? `<span class="mv-lib-bound-tag" title="已绑定给 ${_esc(boundChar)}">${_esc(boundChar)}</span>` : ''}
                        <button type="button" class="mv-ph-del-btn mv-lib-char-del" data-ck="${_esc(it.char_key)}" data-cname="${_esc(it.char_name)}" title="删除此角色">${mvIcon('trash')}</button>
                        ${uniqueThumbs.length > 1 ? `
                            <div class="mv-lib-mini-thumbs${hasFiveFade ? ' is-edge-fade' : ''}">
                                ${uniqueThumbs.map(u => `<img src="${_esc(u)}" alt="" loading="lazy" decoding="async">`).join('')}
                            </div>
                        ` : ''}
                    </div>
                    <div class="mv-lib-card-footer">
                        <div class="mv-lib-footer-left">
                            ${avatarUrl ? `<span class="mv-lib-avatar-wrap"><img class="mv-lib-avatar" src="${_esc(avatarUrl)}" alt="" loading="lazy" decoding="async"></span>` : ''}
                            <span class="mv-lib-fname" title="${_esc(it.char_name)}">${_esc(it.char_name)}</span>
                        </div>
                        <span class="mv-lib-more-dots" aria-hidden="true">•••</span>
                    </div>
                </div>
            `;
        }).join('');

        gridEl.querySelectorAll('.mv-lib-card').forEach(cardEl => {
            cardEl.onclick = async (e) => {
                if (e.target.closest('.mv-lib-char-del')) return;
                const it = items[Number(cardEl.dataset.idx)];
                if (!it) return;
                if (_quickBindTargetChar) {
                    const targetChar = _quickBindTargetChar;
                    const stands = it.stands || [];
                    if (!stands.length) {
                        _toast('warning', `「${it.char_name}」暂无白底立绘，请先设白底立绘`);
                        openLibraryCharModal(it);
                        return;
                    }
                    cardEl.style.opacity = '0.55';
                    try {
                        await bindLibraryItemToCard(sidecarOrigin, {
                            folder_name: _libActiveFolder,
                            char_key: it.char_key,
                            card_id: cardId,
                            target_char_name: targetChar,
                            stand_id: it.active_stand || stands[0].stand_id,
                            auto_matting: true,
                        });
                        _quickBindTargetChar = '';
                        _libItemsCache.delete(_libActiveFolder);
                        await _refreshPortraitsCache(true);
                        _toast('success', `已将「${it.char_name}」立绘绑定给「${targetChar}」`);
                        switchStudioMainTab('cast');
                    } catch (err) {
                        cardEl.style.opacity = '';
                        _toast('error', `绑定失败: ${err.message}`);
                    }
                    return;
                }
                openLibraryCharModal(it);
            };
        });
        gridEl.querySelectorAll('.mv-lib-char-del').forEach(btn => {
            btn.onclick = async (e) => {
                e.stopPropagation();
                if (!confirm(`确定删除角色「${btn.dataset.cname}」及其全部图片吗？`)) return;
                await deleteLibraryItem(sidecarOrigin, _libActiveFolder, btn.dataset.ck);
                await refreshLibrary();
            };
        });
    };

    const bgmInpEl = modal.querySelector('#mv-lib-bgm-q');
    const bgmGoBtn = modal.querySelector('#mv-lib-bgm-go');
    const _syncSmartInputBtn = () => {
        if (!bgmInpEl || !bgmGoBtn) return;
        const val = (bgmInpEl.value || '').trim();
        const isLink = _isBgmLink(val);
        bgmGoBtn.classList.toggle('is-pink', isLink);
        bgmGoBtn.classList.toggle('is-search', !isLink);
        bgmGoBtn.innerHTML = isLink ? `${mvIcon('sparkle')}<span>采集</span>` : '<span>本地搜索</span>';
    };
    bgmInpEl?.addEventListener('input', () => {
        _syncSmartInputBtn();
        const val = (bgmInpEl.value || '').trim();
        if (_isBgmLink(val)) {
            if (_libSearch) {
                _libSearch = '';
                renderGridItems();
            }
        } else {
            _libSearch = val;
            renderGridItems();
        }
    });

    const plusBtn = modal.querySelector('#mv-lib-plus-btn');
    const plusMenu = modal.querySelector('#mv-lib-plus-menu');
    if (plusBtn && plusMenu) {
        plusBtn.onclick = (e) => {
            e.stopPropagation();
            plusMenu.style.display = plusMenu.style.display === 'none' ? 'flex' : 'none';
        };
        modal.addEventListener('click', (e) => {
            if (!e.target.closest('.mv-lib-plus-wrap')) plusMenu.style.display = 'none';
        });
    }

    modal.querySelectorAll('.mv-lib-source-badge').forEach(badge => {
        badge.onclick = () => {
            const src = badge.dataset.source || '';
            _libSourceFilter = (_libSourceFilter === src) ? '' : src;
            modal.querySelectorAll('.mv-lib-source-badge').forEach(b => b.classList.toggle('is-active', b.dataset.source === _libSourceFilter));
            refreshLibrary();
        };
    });

    const scatteredBarEl = modal.querySelector('#mv-lib-scattered-bar');

    const loadFolderScattered = async (folder) => {
        if (!scatteredBarEl) return;
        if (!folder) {
            scatteredBarEl.style.display = 'none';
            return;
        }
        try {
            const res = await fetchFolderScattered(sidecarOrigin, folder);
            const list = Array.isArray(res?.items) ? res.items : [];
            if (!list.length || _libActiveFolder !== folder) {
                scatteredBarEl.style.display = 'none';
                return;
            }
            const fromNames = Array.from(new Set(list.map(x => x.from_folder).filter(Boolean))).slice(0, 2);
            const fromLabel = fromNames.map(n => `「${_esc(n)}」`).join('、') + (fromNames.length < new Set(list.map(x => x.from_folder)).size ? '等' : '');
            scatteredBarEl.style.display = 'flex';
            scatteredBarEl.innerHTML = `
                <span style="flex:1;min-width:160px;opacity:0.92;">发现 <b>${list.length}</b> 位本系列零散角色位于 ${fromLabel}，是否整理归拢？</span>
                <div style="display:flex;align-items:center;gap:6px;">
                    <button type="button" class="mv-pill-btn mv-pill-primary" id="mv-lib-scattered-go" style="padding:3px 10px;font-size:0.92em;">整理归拢</button>
                    <button type="button" class="mv-bare-text-btn" id="mv-lib-scattered-dismiss" title="忽略提示">×</button>
                </div>
            `;
            scatteredBarEl.querySelector('#mv-lib-scattered-go').onclick = async (ev) => {
                const btn = ev.currentTarget;
                btn.disabled = true;
                try {
                    const out = await consolidateScatteredItems(sidecarOrigin, {
                        target_folder: folder,
                        items: list.map(x => ({ from_folder: x.from_folder, char_key: x.char_key })),
                    });
                    scatteredBarEl.style.display = 'none';
                    _libFoldersCache = null;
                    _libItemsCache.clear();
                    await refreshLibrary(true);
                    _toast('success', `已将 ${out?.moved ?? list.length} 位零散角色归拢到「${folder}」`);
                } catch (err) {
                    _toast('error', `整理失败: ${err.message}`);
                    btn.disabled = false;
                }
            };
            scatteredBarEl.querySelector('#mv-lib-scattered-dismiss').onclick = async () => {
                scatteredBarEl.style.display = 'none';
                try { await dismissFolderScattered(sidecarOrigin, folder); } catch {}
            };
        } catch {
            scatteredBarEl.style.display = 'none';
        }
    };

    const loadFolderItems = async (folder, forceNetwork = false) => {
        _libActiveFolder = folder;
        const cached = _libItemsCache.get(folder);
        if (cached && !forceNetwork) {
            _currentFolderItems = cached;
            renderGridItems();
        } else {
            gridEl.classList.add('is-empty');
            gridEl.innerHTML = '<div class="mv-ph-empty">加载中...</div>';
        }
        loadFolderScattered(folder);
        try {
            const res = await fetchLibraryItems(sidecarOrigin, folder);
            const fresh = Array.isArray(res?.items) ? res.items : [];
            const changed = !cached || JSON.stringify(cached) !== JSON.stringify(fresh);
            _libItemsCache.set(folder, fresh);
            _currentFolderItems = fresh;
            if (changed || forceNetwork) renderGridItems();
        } catch (err) {
            if (!cached) {
                gridEl.classList.add('is-empty');
                gridEl.innerHTML = `<div class="mv-ph-empty">加载立绘库失败: ${_esc(err.message)}</div>`;
            }
        }
    };

    const folderDrawerBtn = modal.querySelector('#mv-lib-folder-drawer-btn');
    const folderDrawerEl = modal.querySelector('#mv-lib-folder-drawer');
    const folderDrawerSearch = modal.querySelector('#mv-lib-folder-search');
    const folderDrawerGrid = modal.querySelector('#mv-lib-folder-drawer-grid');
    const folderDrawerClose = modal.querySelector('#mv-lib-folder-drawer-close');
    const _PINNED_FOLDERS_KEY = 'mv.lib.pinnedFolders.v1';
    let _pinnedFolders = [];
    try {
        const rawPins = JSON.parse(localStorage.getItem(_PINNED_FOLDERS_KEY) || '[]');
        if (Array.isArray(rawPins)) _pinnedFolders = rawPins.filter(x => typeof x === 'string');
    } catch {}
    const _savePinnedFolders = () => {
        try { localStorage.setItem(_PINNED_FOLDERS_KEY, JSON.stringify(_pinnedFolders)); } catch {}
    };
    let _lastRenderedTabFolders = [];

    const _renderFolderDrawerGrid = () => {
        if (!folderDrawerGrid) return;
        const q = (folderDrawerSearch?.value || '').trim().toLowerCase();
        const pinSet = new Set(_pinnedFolders);
        const list = _lastRenderedTabFolders.filter(f => {
            const disp = f.name === 'Bangumi采集' ? '番薯采集' : f.name;
            return !q || disp.toLowerCase().includes(q) || f.name.toLowerCase().includes(q);
        });
        if (!list.length) {
            folderDrawerGrid.innerHTML = '<div style="grid-column:1/-1;text-align:center;opacity:0.6;font-size:0.8em;padding:12px 0;">无匹配分类</div>';
            return;
        }
        folderDrawerGrid.innerHTML = list.map(f => {
            const disp = f.name === 'Bangumi采集' ? '番薯采集' : f.name;
            const isPinned = pinSet.has(f.name);
            const isAct = f.name === _libActiveFolder;
            return `
                <div class="mv-lib-drawer-item" data-folder="${_esc(f.name)}" style="display:flex;align-items:center;justify-content:space-between;gap:4px;padding:5px 8px;border-radius:8px;cursor:pointer;font-size:0.78em;border:1px solid ${isAct ? 'rgba(255,255,255,0.32)' : 'rgba(255,255,255,0.08)'};background:${isAct ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.03)'};">
                    <span class="mv-lib-drawer-pick" style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${isPinned ? '📌 ' : ''}${_esc(disp)} <small style="opacity:0.65;">(${f.count})</small></span>
                    <button type="button" class="mv-lib-drawer-pin mv-bare-text-btn" data-pin="${_esc(f.name)}" title="${isPinned ? '取消置顶' : '置顶分类'}" style="opacity:${isPinned ? '1' : '0.45'};font-size:0.9em;padding:0 2px;">${isPinned ? '★' : '☆'}</button>
                </div>
            `;
        }).join('');
        folderDrawerGrid.querySelectorAll('.mv-lib-drawer-item').forEach(item => {
            item.onclick = (e) => {
                if (e.target.closest('.mv-lib-drawer-pin')) return;
                const fn = item.dataset.folder;
                if (!fn) return;
                _libActiveFolder = fn;
                if (folderDrawerEl) folderDrawerEl.style.display = 'none';
                if (folderDrawerBtn) folderDrawerBtn.textContent = `全部分类 (${_lastRenderedTabFolders.length}) ▾`;
                _renderFolderTabsFromList(_libFoldersCache || []);
                loadFolderItems(_libActiveFolder);
            };
        });
        folderDrawerGrid.querySelectorAll('.mv-lib-drawer-pin').forEach(btn => {
            btn.onclick = (e) => {
                e.stopPropagation();
                const fn = btn.dataset.pin;
                if (!fn) return;
                if (_pinnedFolders.includes(fn)) {
                    _pinnedFolders = _pinnedFolders.filter(x => x !== fn);
                } else {
                    _pinnedFolders = [fn, ..._pinnedFolders];
                }
                _savePinnedFolders();
                _renderFolderTabsFromList(_libFoldersCache || []);
            };
        });
    };

    if (folderDrawerBtn && folderDrawerEl) {
        folderDrawerBtn.onclick = () => {
            const open = folderDrawerEl.style.display === 'none';
            folderDrawerEl.style.display = open ? '' : 'none';
            folderDrawerBtn.textContent = open
                ? `收起分类 ▴`
                : `全部分类 (${_lastRenderedTabFolders.length}) ▾`;
            if (open) {
                _renderFolderDrawerGrid();
                folderDrawerSearch?.focus();
            }
        };
    }
    if (folderDrawerClose && folderDrawerEl) {
        folderDrawerClose.onclick = () => {
            folderDrawerEl.style.display = 'none';
            if (folderDrawerBtn) folderDrawerBtn.textContent = `全部分类 (${_lastRenderedTabFolders.length}) ▾`;
        };
    }
    if (folderDrawerSearch) {
        folderDrawerSearch.oninput = () => _renderFolderDrawerGrid();
    }
    if (foldersEl) {
        foldersEl.addEventListener('wheel', (e) => {
            if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                foldersEl.scrollLeft += e.deltaY;
                e.preventDefault();
            }
        }, { passive: false });
    }

    const _renderFolderTabsFromList = (allFolders) => {
        const isFanshuFolder = (f) => f?.source === 'bangumi' || f?.name === 'Bangumi采集' || f?.name === '番薯采集';
        const folders = _libSourceFilter === 'fanshu'
            ? allFolders.filter(isFanshuFolder)
            : (_libSourceFilter === 'personal' ? allFolders.filter(f => !isFanshuFolder(f)) : allFolders);
        const totalItems = folders.reduce((sum, f) => sum + (Number(f?.count) || 0), 0);
        if (!folders.length || totalItems === 0) {
            if (folderBarEl) folderBarEl.style.display = 'none';
            foldersEl.innerHTML = '';
            _lastRenderedTabFolders = [];
            _currentFolderItems = [];
            gridEl.classList.add('is-empty');
            gridEl.innerHTML = '<div class="mv-ph-empty">还没有立绘，可以导入番薯计划链接或在生图台中创建立绘哦。</div>';
            return false;
        }
        if (folderBarEl) folderBarEl.style.display = '';
        const visibleFolders = folders.filter(f => (Number(f?.count) || 0) > 0);
        const rawTabFolders = visibleFolders.length ? visibleFolders : folders;
        const pinIndex = (name) => {
            const idx = _pinnedFolders.indexOf(name);
            return idx === -1 ? 9999 : idx;
        };
        const tabFolders = [...rawTabFolders].sort((a, b) => {
            const pa = pinIndex(a.name);
            const pb = pinIndex(b.name);
            if (pa !== pb) return pa - pb;
            return 0;
        });
        _lastRenderedTabFolders = tabFolders;
        if (folderDrawerBtn && folderDrawerEl) {
            const isOpen = folderDrawerEl.style.display !== 'none';
            folderDrawerBtn.textContent = isOpen ? '收起分类 ▴' : `全部分类 (${tabFolders.length}) ▾`;
        }
        if (!_libActiveFolder || !tabFolders.some(f => f.name === _libActiveFolder)) {
            _libActiveFolder = tabFolders[0].name;
        }
        const pinSet = new Set(_pinnedFolders);
        foldersEl.innerHTML = tabFolders.map(f => {
            const disp = f.name === 'Bangumi采集' ? '番薯采集' : f.name;
            return `
            <span class="mv-lib-ftab${f.name === _libActiveFolder ? ' is-active' : ''}" data-folder="${_esc(f.name)}">
                <span>${pinSet.has(f.name) ? '★ ' : ''}${_esc(disp)} (${f.count})</span>
            </span>`;
        }).join('');
        foldersEl.querySelectorAll('.mv-lib-ftab').forEach(tab => {
            tab.onclick = () => {
                _libActiveFolder = tab.dataset.folder;
                foldersEl.querySelectorAll('.mv-lib-ftab').forEach(t => t.classList.toggle('is-active', t === tab));
                loadFolderItems(_libActiveFolder);
            };
        });
        if (folderDrawerEl && folderDrawerEl.style.display !== 'none') {
            _renderFolderDrawerGrid();
        }
        return true;
    };

    const refreshLibrary = async (forceNetwork = false) => {
        if (Array.isArray(_libFoldersCache) && !forceNetwork) {
            if (_renderFolderTabsFromList(_libFoldersCache)) {
                loadFolderItems(_libActiveFolder, false);
            }
        }
        try {
            const res = await fetchLibraryFolders(sidecarOrigin);
            const allFolders = Array.isArray(res?.folders) ? res.folders : [];
            const foldersChanged = JSON.stringify(_libFoldersCache) !== JSON.stringify(allFolders);
            _libFoldersCache = allFolders;
            if (foldersChanged || forceNetwork) {
                if (_renderFolderTabsFromList(allFolders)) {
                    await loadFolderItems(_libActiveFolder, forceNetwork);
                }
            }
        } catch (err) {
            if (!Array.isArray(_libFoldersCache)) {
                if (folderBarEl) folderBarEl.style.display = 'none';
                gridEl.classList.add('is-empty');
                gridEl.innerHTML = `<div class="mv-ph-empty">连接侧车立绘库失败: ${_esc(err.message)}（请先重启新版侧车）</div>`;
            }
        }
    };

    modal.querySelector('#mv-lib-new-folder').onclick = async () => {
        if (plusMenu) plusMenu.style.display = 'none';
        const fn = (prompt('输入新分类文件夹名称（如：罗小黑战记）：', '') || '').trim();
        if (!fn) return;
        await createLibraryFolder(sidecarOrigin, fn);
        _libActiveFolder = fn;
        await refreshLibrary();
    };

    const localInp = modal.querySelector('#mv-lib-local-file');
    modal.querySelector('#mv-lib-upload-local').onclick = () => {
        if (plusMenu) plusMenu.style.display = 'none';
        localInp.click();
    };
    localInp.onchange = () => {
        const file = localInp.files?.[0];
        localInp.value = '';
        if (!file) return;
        const folder = _libActiveFolder || (prompt('保存到哪个分类文件夹：', '默认分类') || '').trim();
        if (!folder) return;
        const cname = (prompt('输入角色名称：', file.name.replace(/\.[^.]+$/, '')) || '').trim();
        if (!cname) return;
        const r = new FileReader();
        r.onload = async () => {
            await saveLibraryItem(sidecarOrigin, {
                folder_name: folder,
                char_name: cname,
                image_b64: String(r.result || ''),
                normalize_3_4: true,
                auto_matting: true,
            });
            _libActiveFolder = folder;
            await refreshLibrary();
            _toast('success', `已存入「${folder} / ${cname}」并标准化为 3:4`);
        };
        r.readAsDataURL(file);
    };

    const runBgmInspect = async (qOverride = '') => {
        const qInp = modal.querySelector('#mv-lib-bgm-q');
        const q = (qOverride || qInp?.value || '').trim();
        if (!q) return;
        const goBtn = modal.querySelector('#mv-lib-bgm-go');
        goBtn.disabled = true;
        bgmPanel.style.display = '';
        bgmPanel.innerHTML = '<div class="mv-ph-empty">正在从 Bangumi 读取数据...</div>';
        try {
            const res = await bgmInspect(sidecarOrigin, q);
            if (res.mode === 'search') {
                const subs = res.subjects || [];
                if (!subs.length) {
                    bgmPanel.innerHTML = '<div class="mv-ph-empty">未找到匹配作品。</div>';
                    return;
                }
                bgmPanel.innerHTML = `
                    <div class="mv-lib-bgm-list">
                        ${subs.map(s => `
                            <button type="button" class="mv-lib-bgm-sub-btn" data-sid="${s.id}">
                                ${s.image_url ? `<img src="${_esc(s.image_url)}" referrerpolicy="no-referrer" loading="lazy" alt="">` : ''}
                                <span>${_esc(s.name_cn || s.name)}</span>
                            </button>
                        `).join('')}
                    </div>
                `;
                bgmPanel.querySelectorAll('.mv-lib-bgm-sub-btn').forEach(b => {
                    b.onclick = () => runBgmInspect(`https://bangumi.tv/subject/${b.dataset.sid}`);
                });
                return;
            }
            const items = res.items || [];
            const defFolder = res.folder_name || '番薯采集';
            const rawOpts = Array.isArray(res.subject_options) ? res.subject_options : [];
            const optMap = new Map();
            rawOpts.forEach(o => {
                if (o?.folder_name && !optMap.has(o.folder_name)) {
                    optMap.set(o.folder_name, o.label || o.folder_name);
                }
            });
            if (defFolder && !optMap.has(defFolder)) {
                optMap.set(defFolder, defFolder);
            }
            (Array.isArray(_libFoldersCache) ? _libFoldersCache : []).forEach(f => {
                if (f?.name && !optMap.has(f.name)) {
                    optMap.set(f.name, f.name === 'Bangumi采集' ? '番薯采集' : f.name);
                }
            });
            const folderOptsHtml = Array.from(optMap.entries()).map(([val, lbl]) =>
                `<option value="${_esc(val)}"${val === defFolder ? ' selected' : ''}>${_esc(lbl)}</option>`
            ).join('') + `<option value="__custom__">+ 自定义分类名...</option>`;
            const selectableCount = items.filter(it => !it.already_in_folder).length;
            bgmPanel.innerHTML = `
                <div class="mv-lib-bgm-res-head">
                    <span>共识别 ${items.length} 位（可选 ${selectableCount}）</span>
                    <div style="display:flex;gap:4px;">
                        <button type="button" class="mv-pill-btn mv-pill-ghost" id="mv-bgm-sel-all">全选</button>
                        <button type="button" class="mv-pill-btn mv-pill-ghost" id="mv-bgm-sel-none">取消全选</button>
                    </div>
                    <div style="display:flex;align-items:center;gap:6px;flex:1;min-width:170px;">
                        <span style="font-size:0.78em;opacity:0.78;white-space:nowrap;">预分类</span>
                        <select id="mv-bgm-folder-sel" class="mv-studio-select" style="flex:1;min-width:0;">${folderOptsHtml}</select>
                        <input type="text" id="mv-bgm-folder" class="mv-studio-input" style="display:none;flex:1;min-width:90px;" value="${_esc(defFolder)}" placeholder="输入新分类名">
                    </div>
                    <button type="button" class="mv-pill-btn mv-pill-primary" id="mv-bgm-import-go"${selectableCount === 0 ? ' disabled' : ''}>一键采集选中</button>
                </div>
                <div class="mv-lib-bgm-chars">
                    ${items.map((it, i) => {
                        const already = Boolean(it.already_in_folder);
                        const inSame = already && it.already_in_folder === defFolder;
                        const statusTag = inSame
                            ? ' <small style="opacity:0.65;">(已在本分类)</small>'
                            : (already ? ` <small style="opacity:0.72;">(已在「${_esc(it.already_in_folder)}」)</small>` : '');
                        return `
                        <label class="mv-lib-bgm-char${already ? ' is-downloaded' : ''}" style="${already ? 'opacity:0.52;cursor:not-allowed;' : ''}">
                            <input type="checkbox" class="mv-bgm-chk" data-idx="${i}"${already ? ' disabled' : ' checked'}>
                            ${it.image_url ? `<img src="${_esc(it.image_url)}" referrerpolicy="no-referrer" loading="lazy" alt="">` : ''}
                            <span>${_esc(it.char_name)}${statusTag}</span>
                        </label>`;
                    }).join('')}
                </div>
            `;
            const folderSelEl = bgmPanel.querySelector('#mv-bgm-folder-sel');
            const folderInpEl = bgmPanel.querySelector('#mv-bgm-folder');
            if (folderSelEl && folderInpEl) {
                folderSelEl.onchange = () => {
                    const isCustom = folderSelEl.value === '__custom__';
                    folderInpEl.style.display = isCustom ? '' : 'none';
                    if (isCustom) {
                        folderInpEl.value = '';
                        folderInpEl.focus();
                    } else {
                        folderInpEl.value = folderSelEl.value;
                    }
                };
            }
            bgmPanel.querySelector('#mv-bgm-sel-all').onclick = () => {
                bgmPanel.querySelectorAll('.mv-bgm-chk:not(:disabled)').forEach(el => { el.checked = true; });
            };
            bgmPanel.querySelector('#mv-bgm-sel-none').onclick = () => {
                bgmPanel.querySelectorAll('.mv-bgm-chk:not(:disabled)').forEach(el => { el.checked = false; });
            };
            bgmPanel.querySelector('#mv-bgm-import-go').onclick = async () => {
                const impBtn = bgmPanel.querySelector('#mv-bgm-import-go');
                const selVal = folderSelEl ? folderSelEl.value : defFolder;
                const folderName = (selVal === '__custom__' ? folderInpEl?.value : selVal)?.trim() || defFolder;
                const picked = Array.from(bgmPanel.querySelectorAll('.mv-bgm-chk:checked:not(:disabled)')).map(el => items[Number(el.dataset.idx)]).filter(Boolean);
                if (!picked.length) return;
                const scatteredForTarget = items
                    .filter(it => it.already_in_folder && it.already_in_folder !== folderName && it.already_in_scattered && it.already_char_key)
                    .map(it => ({
                        char_key: it.already_char_key,
                        char_name: it.char_name,
                        from_folder: it.already_in_folder,
                        image_url: it.image_url || '',
                    }));
                impBtn.disabled = true;
                try {
                    const startRes = await bgmImportStart(sidecarOrigin, {
                        folder_name: folderName,
                        items: picked,
                        scattered_candidates: scatteredForTarget,
                        auto_matting: true,
                        normalize_3_4: true,
                    });
                    _libActiveFolder = startRes?.job?.folder_name || folderName;
                    bgmPanel.style.display = 'none';
                    _toast('info', `已开始后台采集「${_libActiveFolder}」，切换页面也不会中断`);
                    startJobPolling();
                } catch (err) {
                    _toast('error', `启动采集失败: ${err.message}`);
                    impBtn.disabled = false;
                }
            };
        } catch (err) {
            bgmPanel.innerHTML = `<div class="mv-ph-empty">Bangumi 读取失败: ${_esc(err.message)}</div>`;
        } finally {
            goBtn.disabled = false;
        }
    };

    const syncJobBar = async () => {
        try {
            const st = await bgmImportStatus(sidecarOrigin);
            const job = st?.job;
            if (job?.running) {
                jobBar.style.display = 'flex';
                const pct = job.total > 0 ? Math.round((job.done / job.total) * 100) : 0;
                jobText.textContent = `后台采集中「${job.folder_name}」 ${job.done}/${job.total}${job.current_char ? ` · ${job.current_char}` : ''}`;
                if (jobFill) jobFill.style.width = `${pct}%`;
                return true;
            }
            if (jobBar.style.display !== 'none') {
                jobBar.style.display = 'none';
                _libFoldersCache = null;
                _libItemsCache.clear();
                await refreshLibrary(true);
            }
        } catch {}
        return false;
    };

    const startJobPolling = () => {
        if (_libJobPollTimer) clearInterval(_libJobPollTimer);
        syncJobBar();
        _libJobPollTimer = setInterval(async () => {
            if (!document.body.contains(jobBar)) {
                clearInterval(_libJobPollTimer);
                _libJobPollTimer = null;
                return;
            }
            const stillRunning = await syncJobBar();
            if (!stillRunning) {
                clearInterval(_libJobPollTimer);
                _libJobPollTimer = null;
            }
        }, 1200);
    };

    modal.querySelector('#mv-lib-job-cancel').onclick = async () => {
        await bgmImportCancel(sidecarOrigin);
        _toast('info', '正在终止采集，已完成的角色会保留');
    };
    modal.querySelector('#mv-lib-fanshu-btn')?.addEventListener('click', () => {
        const oldF = document.getElementById('mv-fanshu-modal');
        if (oldF) oldF.remove();
        const fm = document.createElement('div');
        fm.id = 'mv-fanshu-modal';
        fm.className = 'mv-comfy-modal-backdrop';
        fm.innerHTML = `
            <div class="mv-comfy-modal" style="max-width:340px;width:min(90vw,340px);">
                <div class="mv-comfy-modal-head">
                    <span>Bangumi 番组计划</span>
                    <button type="button" class="mv-circle-btn" id="mv-fs-close">${mvIcon('close')}</button>
                </div>
                <div class="mv-comfy-modal-body" style="display:flex;flex-direction:column;gap:8px;">
                    <div style="font-size:0.8em;opacity:0.78;line-height:1.45;">在番组计划网页找到作品或角色页，复制地址栏链接贴入即可采集。</div>
                    <a class="mv-pill-btn mv-pill-primary" href="https://bangumi.tv" target="_blank" rel="noopener noreferrer" style="justify-content:center;text-decoration:none;">在浏览器打开 Bangumi ↗</a>
                    <button type="button" class="mv-pill-btn mv-pill-ghost" id="mv-fs-copy" style="justify-content:center;">复制首页地址 (bangumi.tv)</button>
                </div>
            </div>
        `;
        document.body.appendChild(fm);
        fm.querySelector('#mv-fs-close').onclick = () => fm.remove();
        fm.addEventListener('click', e => { if (e.target === fm) fm.remove(); });
        fm.querySelector('#mv-fs-copy').onclick = async () => {
            try {
                await navigator.clipboard.writeText('https://bangumi.tv');
                _toast('success', '已复制 https://bangumi.tv');
            } catch {
                _toast('info', 'https://bangumi.tv');
            }
            fm.remove();
        };
    });
    modal.querySelector('#mv-lib-bgm-go').onclick = () => {
        const v = (bgmInpEl?.value || '').trim();
        if (_isBgmLink(v)) runBgmInspect(v);
        else {
            _libSearch = v;
            renderGridItems();
            bgmInpEl?.focus();
        }
    };
    modal.querySelector('#mv-lib-bgm-q').onkeydown = (e) => {
        if (e.key === 'Enter') {
            const v = (bgmInpEl?.value || '').trim();
            if (_isBgmLink(v)) runBgmInspect(v);
        }
    };

    await refreshLibrary();
    if (await syncJobBar()) startJobPolling();
}

function _openGlassConfirmModal({
    title = '确认操作',
    message = '',
    detail = '',
    confirmText = '确认',
    cancelText = '取消',
    danger = false,
} = {}) {
    return new Promise((resolve) => {
        const existing = document.getElementById('mv-glass-confirm-modal');
        if (existing) existing.remove();
        const modal = document.createElement('div');
        modal.id = 'mv-glass-confirm-modal';
        modal.className = 'mv-comfy-modal-backdrop mv-confirm-backdrop';
        modal.innerHTML = `
            <div class="mv-comfy-modal mv-confirm-modal${danger ? ' is-danger' : ''}" role="dialog" aria-modal="true">
                <div class="mv-confirm-head">
                    <div class="mv-confirm-ico">${mvIcon(danger ? 'trash' : 'sparkle')}</div>
                    <div class="mv-confirm-title">${_esc(title)}</div>
                    <button type="button" class="mv-circle-btn mv-confirm-x" aria-label="关闭">${mvIcon('close')}</button>
                </div>
                <div class="mv-confirm-body">
                    <div class="mv-confirm-msg">${_esc(message)}</div>
                    ${detail ? `<div class="mv-confirm-detail">${_esc(detail)}</div>` : ''}
                </div>
                <div class="mv-confirm-actions">
                    <button type="button" class="mv-pill-btn mv-pill-ghost mv-confirm-cancel">${_esc(cancelText)}</button>
                    <button type="button" class="mv-pill-btn ${danger ? 'mv-confirm-danger-btn' : 'mv-pill-primary'} mv-confirm-ok">${_esc(confirmText)}</button>
                </div>
            </div>
        `;
        document.body.appendChild(modal);
        let settled = false;
        const finish = (val) => {
            if (settled) return;
            settled = true;
            document.removeEventListener('keydown', onKey);
            modal.remove();
            resolve(val);
        };
        const onKey = (ev) => {
            if (ev.key === 'Escape') finish(false);
        };
        document.addEventListener('keydown', onKey);
        modal.addEventListener('click', (ev) => { if (ev.target === modal) finish(false); });
        modal.querySelector('.mv-confirm-x')?.addEventListener('click', () => finish(false));
        modal.querySelector('.mv-confirm-cancel')?.addEventListener('click', () => finish(false));
        modal.querySelector('.mv-confirm-ok')?.addEventListener('click', () => finish(true));
    });
}

async function _openPortraitHistoryModal(charName) {
    const sidecarOrigin = getSidecarOrigin(_ctx?.getSettings?.());
    const cardId = typeof _ctx?.getCardId === 'function' ? _ctx.getCardId() : 'default';
    const existing = document.getElementById('mv-portrait-history-modal');
    if (existing) existing.remove();

    const modal = document.createElement('div');
    modal.id = 'mv-portrait-history-modal';
    modal.className = 'mv-comfy-modal-backdrop';
    modal.innerHTML = `
        <div class="mv-comfy-modal mv-ph-modal">
            <div class="mv-comfy-modal-head">
                <span>历史立绘池 · ${_esc(charName)}</span>
                <button type="button" class="mv-circle-btn" id="mv-ph-close">${mvIcon('close')}</button>
            </div>
            <div class="mv-comfy-modal-body">
                <div class="mv-ph-tip">横向滑动选择历史立绘（自动成对管理原立绘与透明抠图）；点击删除将从本地文件夹永久移除。</div>
                <div class="mv-ph-strip" id="mv-ph-strip"><div class="mv-ph-empty">加载中...</div></div>
            </div>
        </div>
    `;
    document.body.appendChild(modal);
    const close = () => modal.remove();
    modal.querySelector('#mv-ph-close').onclick = close;
    modal.addEventListener('click', e => { if (e.target === modal) close(); });

    const strip = modal.querySelector('#mv-ph-strip');
    const renderItems = async () => {
        try {
            const res = await fetchPortraitHistory(sidecarOrigin, cardId, charName);
            const items = Array.isArray(res?.items) ? res.items : [];
            if (!items.length) {
                strip.innerHTML = '<div class="mv-ph-empty">暂无历史立绘，可去「图坊」生成或绑定新立绘。</div>';
                return;
            }
            const ts = Date.now();
            strip.innerHTML = items.map(it => {
                const imgUrl = `${sidecarOrigin}${it.original_url}&v=${ts}`;
                return `
                    <div class="mv-ph-card${it.is_active ? ' is-active' : ''}" data-ver="${_esc(it.version_id)}">
                        <div class="mv-ph-thumb-wrap">
                            <img src="${_esc(imgUrl)}" alt="立绘" loading="lazy">
                            ${it.is_active ? '<span class="mv-ph-active-tag">使用中</span>' : ''}
                            ${it.from_library ? '<span class="mv-ph-lib-tag">图库</span>' : ''}
                            <button type="button" class="mv-ph-del-btn" data-ver="${_esc(it.version_id)}" data-from-lib="${it.from_library ? '1' : '0'}" title="${it.from_library ? '移除历史绑定显示（保留图坊原图）' : '永久删除此立绘'}">${mvIcon('trash')}</button>
                        </div>
                        <button type="button" class="mv-pill-btn ${it.is_active ? 'mv-pill-ghost' : 'mv-pill-primary'} mv-ph-use-btn" data-ver="${_esc(it.version_id)}" ${it.is_active ? 'disabled' : ''}>
                            ${it.is_active ? '当前立绘' : '设为当前'}
                        </button>
                    </div>
                `;
            }).join('');

            strip.querySelectorAll('.mv-ph-use-btn').forEach(btn => {
                btn.onclick = async () => {
                    const ver = btn.dataset.ver;
                    if (!ver) return;
                    btn.disabled = true;
                    btn.textContent = '切换中...';
                    try {
                        await activatePortraitHistory(sidecarOrigin, { cardId, charName, versionId: ver });
                        await _refreshPortraitsCache(true);
                        renderCastTab();
                        _toast('success', `已切换「${charName}」的当前立绘`);
                        await renderItems();
                    } catch (err) {
                        _toast('error', `切换失败: ${err.message}`);
                        btn.disabled = false;
                        btn.textContent = '设为当前';
                    }
                };
            });

            strip.querySelectorAll('.mv-ph-del-btn').forEach(btn => {
                btn.onclick = async (e) => {
                    e.stopPropagation();
                    const ver = btn.dataset.ver;
                    if (!ver) return;
                    const fromLib = btn.dataset.fromLib === '1';
                    const confirmMsg = fromLib
                        ? `确定从「${charName}」的历史立绘池中移除这个绑定记录吗？（图坊中的原角色立绘会保留）`
                        : `确定永久删除「${charName}」的这张历史立绘吗？本地原图与透明抠图将一并删除且无法恢复。`;
                    if (!confirm(confirmMsg)) return;
                    btn.disabled = true;
                    try {
                        const delRes = await deletePortraitHistory(sidecarOrigin, cardId, charName, ver);
                        if (delRes?.was_active) {
                            await _refreshPortraitsCache(true);
                            renderCastTab();
                        }
                        _toast('success', '已从本地文件夹永久删除');
                        await renderItems();
                    } catch (err) {
                        _toast('error', `删除失败: ${err.message}`);
                        btn.disabled = false;
                    }
                };
            });
        } catch (err) {
            strip.innerHTML = `<div class="mv-ph-empty">加载历史立绘失败: ${_esc(err.message)}（请确认侧车已更新）</div>`;
        }
    };
    await renderItems();
}

async function _openStyleCatalogModal() {
    const existing = document.getElementById('mv-style-catalog-modal');
    if (existing) existing.remove();

    const cfg = _getComfyCfg();
    const sidecarOrigin = getSidecarOrigin(_ctx.getSettings());

    const modal = document.createElement('div');
    modal.id = 'mv-style-catalog-modal';
    modal.className = 'mv-style-modal-backdrop';
    modal.innerHTML = `
        <div class="mv-style-sheet" role="dialog" aria-modal="true" aria-label="离线画风图鉴">
            <div class="mv-style-sheet-head">
                <div class="mv-style-sheet-title">
                    <span>画风图鉴</span>
                    <span class="mv-count-badge" id="mv-sc-count">...</span>
                </div>
                <div class="mv-style-sheet-head-actions">
                    <button type="button" class="mv-bare-text-btn" id="mv-sc-toggle-add">${mvIcon('plus')}<span>自定义</span></button>
                    <button type="button" class="mv-circle-btn" id="mv-sc-close" title="关闭">${mvIcon('close')}</button>
                </div>
            </div>
            <div class="mv-style-add-box" id="mv-sc-add-box" style="display:none;">
                <input type="text" id="mv-sc-add-name" class="mv-studio-input" placeholder="画风名称（如：水彩手绘）">
                <input type="text" id="mv-sc-add-tags" class="mv-studio-input" placeholder="画风标签（将放在提示词最前面）">
                <button type="button" class="mv-pill-btn mv-pill-primary" id="mv-sc-add-save">保存</button>
            </div>
            <div class="mv-style-filter-bar">
                <div class="mv-style-search-row">
                    <input type="search" id="mv-sc-search" class="mv-studio-input" placeholder="搜索画风名称或英文标签...">
                    <div class="mv-sc-cols-group" id="mv-sc-cols-group" title="调整显示列数">
                        <button type="button" class="mv-sc-col-btn" data-cols="1">1列</button>
                        <button type="button" class="mv-sc-col-btn" data-cols="2">2列</button>
                        <button type="button" class="mv-sc-col-btn" data-cols="3">3列</button>
                        <button type="button" class="mv-sc-col-btn" data-cols="4">4列</button>
                    </div>
                </div>
                <div class="mv-style-cats" id="mv-sc-cats"></div>
            </div>
            <div class="mv-style-grid" id="mv-sc-grid">
                <div class="mv-empty-inline">正在加载本地离线画风库...</div>
            </div>
        </div>
    `;
    document.body.appendChild(modal);

    const close = () => modal.remove();
    modal.querySelector('#mv-sc-close')?.addEventListener('click', close);
    modal.addEventListener('click', e => { if (e.target === modal) close(); });

    const addBox = modal.querySelector('#mv-sc-add-box');
    modal.querySelector('#mv-sc-toggle-add')?.addEventListener('click', () => {
        if (addBox) addBox.style.display = addBox.style.display === 'none' ? 'flex' : 'none';
    });

    let activeCat = '';
    let searchQ = '';
    const colsKey = 'mv_style_cols_v1';
    let curCols = 2;
    try {
        const savedCols = parseInt(localStorage.getItem(colsKey) || '', 10);
        if (savedCols >= 1 && savedCols <= 4) curCols = savedCols;
        else if (window.innerWidth >= 640) curCols = 3;
    } catch {}

    const applyCols = (n) => {
        curCols = Math.max(1, Math.min(4, Number(n) || 2));
        try { localStorage.setItem(colsKey, String(curCols)); } catch {}
        const gridEl = modal.querySelector('#mv-sc-grid');
        if (gridEl) {
            gridEl.style.setProperty('--mv-sc-cols', String(curCols));
            gridEl.dataset.cols = String(curCols);
        }
        modal.querySelectorAll('.mv-sc-col-btn').forEach(b => {
            b.classList.toggle('active', Number(b.dataset.cols) === curCols);
        });
    };

    modal.querySelectorAll('.mv-sc-col-btn').forEach(b => {
        b.addEventListener('click', () => applyCols(b.dataset.cols));
    });
    applyCols(curCols);

    const renderList = () => {
        const catsEl = modal.querySelector('#mv-sc-cats');
        const gridEl = modal.querySelector('#mv-sc-grid');
        const countEl = modal.querySelector('#mv-sc-count');
        if (!gridEl) return;

        if (catsEl) {
            const catList = [''].concat(_stylesCategoriesCache);
            catsEl.innerHTML = catList.map(c => {
                const label = c || '全部';
                return `<button type="button" class="mv-filter-pill${activeCat === c ? ' active' : ''}" data-cat="${_esc(c)}">${_esc(label)}</button>`;
            }).join('');
            catsEl.querySelectorAll('.mv-filter-pill').forEach(p => {
                p.addEventListener('click', () => {
                    activeCat = p.dataset.cat || '';
                    renderList();
                });
            });
        }

        const ql = searchQ.trim().toLowerCase();
        const filtered = _stylesCatalogCache.filter(it => {
            if (activeCat && it.category !== activeCat) return false;
            if (ql && !`${it.name} ${it.tags} ${it.category}`.toLowerCase().includes(ql)) return false;
            return true;
        });

        if (countEl) countEl.textContent = String(filtered.length);

        if (filtered.length === 0) {
            gridEl.innerHTML = `<div class="mv-empty-inline">${_stylesCatalogCache.length === 0 ? '本地画风库为空，请确认 E:\\C\\MoonVoice\\data\\styles\\styles.json 已就绪。' : '没有匹配的画风'}</div>`;
            return;
        }

        gridEl.innerHTML = filtered.slice(0, 320).map(it => {
            const isSel = cfg.styleId && cfg.styleId === it.id;
            const thumbSrc = it.thumb_url ? `${sidecarOrigin}${it.thumb_url}` : '';
            const tagText = it.tags || it.name;
            return `
                <div class="mv-style-card${isSel ? ' is-selected' : ''}" role="button" tabindex="0" data-sid="${_esc(it.id)}" title="${_esc(tagText)}">
                    <div class="mv-style-card-media">
                        ${thumbSrc
                            ? `<img class="mv-style-card-img" src="${_esc(thumbSrc)}" alt="${_esc(it.name)}" loading="lazy">`
                            : `<div class="mv-style-card-noimg">${mvIcon('palette')}</div>`}
                        ${isSel ? `<span class="mv-style-card-badge">已选</span>` : ''}
                    </div>
                    <div class="mv-style-card-meta">
                        <div class="mv-style-card-name">${_esc(it.name)}</div>
                        <div class="mv-style-card-tag">${_esc(tagText)}</div>
                    </div>
                </div>
            `;
        }).join('');

        gridEl.querySelectorAll('.mv-style-card').forEach(card => {
            card.addEventListener('click', () => {
                const sid = String(card.dataset.sid || '');
                const picked = _stylesCatalogCache.find(x => String(x.id || '') === sid);
                if (!picked) return;
                const liveCfg = _getComfyCfg();
                liveCfg.styleId = String(picked.id || '');
                liveCfg.styleName = picked.name || picked.tags || '';
                liveCfg.styleTag = picked.tags || picked.prompt || picked.name || '';
                liveCfg.styleCleared = false;
                _saveComfySettings();
                close();
                const curWrap = document.querySelector('#mv-il-style-current .mv-il-style-text-wrap');
                if (curWrap) {
                    curWrap.innerHTML = `<span class="mv-il-style-name">${_esc(liveCfg.styleName || liveCfg.styleTag)}</span>`;
                }
                renderImageTab();
                _toast('success', `已选用画风「${picked.name}」`);
            });
        });
    };

    const searchInput = modal.querySelector('#mv-sc-search');
    searchInput?.addEventListener('input', () => {
        searchQ = searchInput.value;
        renderList();
    });

    modal.querySelector('#mv-sc-add-save')?.addEventListener('click', async () => {
        const nameIn = modal.querySelector('#mv-sc-add-name');
        const tagsIn = modal.querySelector('#mv-sc-add-tags');
        const name = (nameIn?.value || '').trim();
        const tags = (tagsIn?.value || '').trim();
        if (!name || !tags) {
            _toast('warning', '请填写画风名称和标签');
            return;
        }
        try {
            const res = await addCustomStyleItem(sidecarOrigin, { name, tags, prompt: tags });
            if (res?.item) {
                _stylesCatalogCache.unshift({ ...res.item, thumb_url: '' });
                if (!_stylesCategoriesCache.includes('自定义')) _stylesCategoriesCache.unshift('自定义');
                if (nameIn) nameIn.value = '';
                if (tagsIn) tagsIn.value = '';
                if (addBox) addBox.style.display = 'none';
                renderList();
                _toast('success', `已添加画风「${name}」`);
            }
        } catch (err) {
            _toast('error', `保存失败: ${err.message}`);
        }
    });

    if (!_stylesCatalogLoaded || (_stylesCategoriesCache.length <= 1 && _stylesCategoriesCache[0] === 'Picture styles')) {
        try {
            const res = await fetchStyleCatalog(sidecarOrigin);
            _stylesCatalogCache = Array.isArray(res?.items) ? res.items : [];
            _stylesCategoriesCache = Array.isArray(res?.categories) ? res.categories : [];
            _stylesCatalogLoaded = true;
        } catch (err) {
            const gridEl = modal.querySelector('#mv-sc-grid');
            if (gridEl) gridEl.innerHTML = `<div class="mv-empty-inline">加载画风库失败：${_esc(err.message)}</div>`;
            return;
        }
    }
    renderList();
}

// ==================== 浮层容器与拖拽下拉关闭 ====================
function _syncSwatchStripFades(rootEl) {
    const strip = (rootEl || document).querySelector('#mv-theme-swatches');
    if (!strip) return;
    const maxScroll = Math.max(0, strip.scrollWidth - strip.clientWidth);
    const left = strip.scrollLeft;
    strip.classList.toggle('has-left-fade', left > 2);
    strip.classList.toggle('has-right-fade', maxScroll > 2 && left < maxScroll - 2);
}

export function switchStudioMainTab(tab) {
    _activeMainTab = tab || 'cast';
    const overlay = document.getElementById(OVERLAY_ID);
    if (!overlay) return;
    overlay.querySelectorAll('.mv-nav-btn').forEach(b => {
        b.classList.toggle('active', b.dataset.mainTab === _activeMainTab);
    });
    overlay.querySelectorAll('.mv-main-pane').forEach(p => {
        p.classList.toggle('active', p.dataset.mainPane === _activeMainTab);
    });
    const studioBody = overlay.querySelector('.mv-studio-body');
    if (studioBody) studioBody.classList.toggle('is-settings-mode', _activeMainTab === 'settings');
    if (_activeMainTab === 'cast') renderCastTab();
    else if (_activeMainTab === 'image') {
        renderImageTab();
        _refreshLorasCache(false).then(() => {
            if (_activeMainTab === 'image' && _imgLabViewMode === 'workbench' && !_imgLabBusy) renderImageTab();
        });
    }
    else if (_activeMainTab === 'studio') renderStudioTab();
    else if (_activeMainTab === 'settings') {
        requestAnimationFrame(() => _syncSwatchStripFades(overlay));
    }
    _syncFloatWorkbenchBtn();
    syncAllRangeFills(overlay);
}

const APPEARANCE_KEY = 'mv_studio_appearance_v1';
const STUDIO_THEMES = [
    { id: 'obsidian', label: '曜石黑', bg: '#12141c', rgb: '18, 20, 28', accent: '#5e8bff', swatchA: '#3e5388', swatchB: '#6d96ff' },
    { id: 'slate',    label: '青灰岩', bg: '#18202c', rgb: '24, 32, 44', accent: '#6ea8fe', swatchA: '#4b6f9c', swatchB: '#85bcff' },
    { id: 'glacier',  label: '冰川青', bg: '#111d22', rgb: '17, 29, 34', accent: '#38bdf8', swatchA: '#237591', swatchB: '#4cd0ff' },
    { id: 'forest',   label: '松烟绿', bg: '#131d19', rgb: '19, 29, 25', accent: '#52b788', swatchA: '#2e7856', swatchB: '#66d19e' },
    { id: 'sakura',   label: '樱绯粉', bg: '#20151b', rgb: '32, 21, 27', accent: '#f472b6', swatchA: '#9a436e', swatchB: '#ff89c6' },
    { id: 'plum',     label: '暮霭紫', bg: '#191624', rgb: '25, 22, 36', accent: '#a78bfa', swatchA: '#6451a3', swatchB: '#b99eff' },
    { id: 'crimson',  label: '赤绯夜', bg: '#201416', rgb: '32, 20, 22', accent: '#fb7185', swatchA: '#9e3e4f', swatchB: '#ff8799' },
    { id: 'amber',    label: '琥珀金', bg: '#1e1913', rgb: '30, 25, 19', accent: '#f59e0b', swatchA: '#996b24', swatchB: '#ffb336' },
    { id: 'sand',     label: '暖褐石', bg: '#1d1916', rgb: '29, 25, 22', accent: '#d4a373', swatchA: '#856649', swatchB: '#e3b587' },
    { id: 'indigo',   label: '星夜靛', bg: '#131626', rgb: '19, 22, 38', accent: '#818cf8', swatchA: '#434d99', swatchB: '#95a0ff' },
];

let _vfxPeekTimer = 0;

function _loadAppearance() {
    try {
        const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(APPEARANCE_KEY) : null;
        const parsed = raw ? JSON.parse(raw) : {};
        return {
            theme: STUDIO_THEMES.some(t => t.id === parsed.theme) ? parsed.theme : 'obsidian',
            glass: parsed.glass === true,
            blur: Number.isFinite(Number(parsed.blur)) ? Math.max(0, Math.min(28, Number(parsed.blur))) : 16,
            opacity: Number.isFinite(Number(parsed.opacity)) ? Math.max(15, Math.min(75, Number(parsed.opacity))) : 38,
            refract: Number.isFinite(Number(parsed.refract)) ? Math.max(0, Math.min(32, Number(parsed.refract))) : 12,
        };
    } catch {
        return { theme: 'obsidian', glass: false, blur: 16, opacity: 38, refract: 12 };
    }
}

function _saveAppearance(cfg) {
    try {
        if (typeof localStorage !== 'undefined') localStorage.setItem(APPEARANCE_KEY, JSON.stringify(cfg));
    } catch {}
}

let _rangeDelegationBound = false;

export function syncRangeFill(inp) {
    if (!inp) return;
    const min = parseFloat(inp.min || '0');
    const max = parseFloat(inp.max || '100');
    const val = parseFloat(inp.value || '0');
    const pct = max > min ? Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100)) : 0;
    inp.style.setProperty('--mv-p', `${pct.toFixed(1)}%`);
}

export function syncAllRangeFills(root) {
    const scope = root || document;
    if (!scope || typeof scope.querySelectorAll !== 'function') return;
    scope.querySelectorAll('input[type="range"]').forEach(syncRangeFill);
}

function _ensureRangeDelegation() {
    if (_rangeDelegationBound || typeof document === 'undefined') return;
    _rangeDelegationBound = true;
    const onInput = e => {
        if (e.target && e.target.matches && e.target.matches('#mv-studio-overlay input[type="range"], #breezetts2-player-window input[type="range"]')) {
            syncRangeFill(e.target);
        }
    };
    document.addEventListener('input', onInput);
    document.addEventListener('change', onInput);
}

function _applyAppearance(overlayEl) {
    const overlay = overlayEl || document.getElementById(OVERLAY_ID);
    if (!overlay) return;
    const cfg = _loadAppearance();
    const themeObj = STUDIO_THEMES.find(t => t.id === cfg.theme) || STUDIO_THEMES[0];
    overlay.dataset.mvTheme = themeObj.id;
    overlay.dataset.mvGlass = cfg.glass ? 'true' : 'false';
    overlay.style.setProperty('--mv-sheet-bg', themeObj.bg);
    overlay.style.setProperty('--mv-sheet-rgb', themeObj.rgb);
    overlay.style.setProperty('--mv-accent', themeObj.accent);
    overlay.style.setProperty('--mv-glass-blur', `${cfg.blur}px`);
    overlay.style.setProperty('--mv-glass-alpha', (cfg.opacity / 100).toFixed(2));
    const sat = (1.1 + (cfg.refract / 32) * 0.7).toFixed(2);
    overlay.style.setProperty('--mv-glass-sat', sat);
    overlay.style.setProperty('--mv-glass-rim', (0.14 + (cfg.refract / 32) * 0.24).toFixed(2));
    if (typeof document !== 'undefined' && document.documentElement) {
        document.documentElement.style.setProperty('--mv-accent', themeObj.accent);
    }

    const dispMap = overlay.querySelector('#mv-glass-disp-map');
    if (dispMap) dispMap.setAttribute('scale', String(Math.round(cfg.refract * 1.8)));

    const isChromium = typeof navigator !== 'undefined' && /Chrome|Edg|Electron|Chromium/i.test(navigator.userAgent || '');
    const useRefractUrl = cfg.glass && cfg.refract > 0 && isChromium;
    const filterStr = `blur(${cfg.blur}px) saturate(${sat})${useRefractUrl ? ' url(#mv-liquid-glass-filter)' : ''}`;
    overlay.style.setProperty('--mv-backdrop-filter', filterStr);
}

export function triggerVfxPreviewPeek(durationMs = 2200) {
    const overlay = document.getElementById(OVERLAY_ID);
    if (!overlay || !overlay.classList.contains('is-open')) return;
    if (_vfxPeekTimer) {
        clearTimeout(_vfxPeekTimer);
        _vfxPeekTimer = 0;
    }
    overlay.classList.add('is-vfx-peek');
    _vfxPeekTimer = setTimeout(() => {
        _vfxPeekTimer = 0;
        overlay.classList.remove('is-vfx-peek');
    }, Math.max(800, Number(durationMs) || 2200));
}

export async function openStudioModal(tab = 'cast') {
    const overlay = document.getElementById(OVERLAY_ID);
    if (!overlay) {
        console.warn('[MoonVoice Studio] 浮层尚未挂载');
        return;
    }
    _applyAppearance(overlay);
    _syncConnectionHeaderAndNav();
    overlay.classList.add('is-open');
    overlay.setAttribute('aria-hidden', 'false');
    switchStudioMainTab(tab);
    syncAllRangeFills(overlay);
    if (_isPluginMasterEnabled()) {
        await Promise.all([probeSidecarConnection(), refreshStudioVoices(false), _refreshPortraitsCache(false)]);
    }
    if (_activeMainTab === 'cast') renderCastTab();
    else if (_activeMainTab === 'image') {
        renderImageTab();
        _refreshLorasCache(false).then(() => {
            if (_activeMainTab === 'image' && _imgLabViewMode === 'workbench' && !_imgLabBusy) renderImageTab();
        });
    }
    else if (_activeMainTab === 'studio') renderStudioTab();
    _syncFloatWorkbenchBtn();
    syncAllRangeFills(overlay);
}

export function closeStudioModal() {
    _stopPreview();
    if (_vfxPeekTimer) {
        clearTimeout(_vfxPeekTimer);
        _vfxPeekTimer = 0;
    }
    const overlay = document.getElementById(OVERLAY_ID);
    if (!overlay) return;
    overlay.classList.remove('is-open', 'is-vfx-peek');
    overlay.setAttribute('aria-hidden', 'true');
    const sheet = overlay.querySelector('.mv-studio-sheet');
    if (sheet) {
        sheet.style.transform = '';
        sheet.style.transition = '';
    }
}

export function mountStudioModal(ctx, settingsHostHtml) {
    _ctx = ctx;
    if (!window.__mvChassisSyncListenerBound) {
        window.__mvChassisSyncListenerBound = true;
        window.addEventListener('mv-chassis-updated', (e) => {
            try { renderCastTab(); } catch {}
            try { if (typeof window.__mvSyncImgLabChassis === 'function') window.__mvSyncImgLabChassis(e?.detail || {}); } catch {}
        });
    }
    const existing = document.getElementById(OVERLAY_ID);
    if (existing) existing.remove();

    const appCfg = _loadAppearance();
    const activeThemeObj = STUDIO_THEMES.find(t => t.id === appCfg.theme) || STUDIO_THEMES[0];
    const themeSwatchesHtml = STUDIO_THEMES.map(t => `
        <button type="button" class="mv-swatch-dot${appCfg.theme === t.id ? ' active' : ''}" data-theme-id="${t.id}" title="${t.label}" aria-label="${t.label}" style="background:linear-gradient(135deg, ${t.swatchA} 0%, ${t.swatchB} 100%);--sw-accent:${t.accent};"></button>
    `).join('');

    const appearanceCardHtml = `
        <div class="breezetts2-setting-module mv-appearance-module" id="mv-studio-appearance-bar">
            <div class="breezetts2-module-header">${mvIcon('palette')} 面板外观</div>
            <div class="mv-appearance-row">
                <div class="mv-appearance-title">
                    <span>主题配色</span>
                    <span class="mv-theme-active-name" id="mv-theme-active-name">${activeThemeObj.label}</span>
                </div>
                <div class="mv-theme-swatches has-right-fade" id="mv-theme-swatches">${themeSwatchesHtml}</div>
            </div>
            <div class="mv-appearance-row">
                <div class="mv-appearance-title">
                    <span>毛玻璃质感</span>
                    <span class="mv-appearance-sub">单层低内存渲染</span>
                </div>
                <label class="mv-switch-pill">
                    <input type="checkbox" id="mv-glass-toggle"${appCfg.glass ? ' checked' : ''}>
                    <span class="mv-switch-track"></span>
                </label>
            </div>
            <div class="mv-glass-sliders${appCfg.glass ? '' : ' is-hidden'}" id="mv-glass-sliders">
                <div class="mv-glass-slider-row">
                    <span>高斯模糊 <b id="mv-blur-val">${appCfg.blur}px</b></span>
                    <input type="range" id="mv-blur-range" min="0" max="28" step="2" value="${appCfg.blur}">
                </div>
                <div class="mv-glass-slider-row">
                    <span>底色浓度 <b id="mv-opacity-val">${appCfg.opacity}%</b></span>
                    <input type="range" id="mv-opacity-range" min="15" max="75" step="5" value="${appCfg.opacity}">
                </div>
                <div class="mv-glass-slider-row">
                    <span>折射强度 <b id="mv-refract-val">${appCfg.refract}</b></span>
                    <input type="range" id="mv-refract-range" min="0" max="32" step="2" value="${appCfg.refract}">
                </div>
            </div>
        </div>
    `;

    const comfyCfg = typeof ctx.getComfyConfig === 'function' ? ctx.getComfyConfig() : {};
    const comfySizeOpts = COMFY_SIZE_PRESETS.map(p =>
        `<option value="${p.id}"${p.id === (comfyCfg.sizePreset || '768x1024') ? ' selected' : ''}>${p.label}</option>`
    ).join('');
    const comfyuiCardHtml = `
        <div class="breezetts2-setting-module" id="mv-studio-comfy-bar">
            <div class="breezetts2-module-header">${mvIcon('camera')} ComfyUI 生图与 GPU 显存总控</div>
            <div class="mv-appearance-row">
                <div class="mv-appearance-title">
                    <span>启用 ComfyUI 生图</span>
                    <span class="mv-appearance-sub">生图前自动休眠 TTS 释放显存</span>
                </div>
                <label class="mv-switch-pill">
                    <input type="checkbox" id="mv-comfy-enabled"${comfyCfg.enabled !== false ? ' checked' : ''}>
                    <span class="mv-switch-track"></span>
                </label>
            </div>
            <div class="mv-field">
                <label>ComfyUI 服务地址</label>
                <div class="mv-comfy-inline-row">
                    <input type="text" id="mv-comfy-origin" class="mv-studio-input" value="${_esc(comfyCfg.origin || 'http://127.0.0.1:8188')}" placeholder="http://127.0.0.1:8188">
                    <button type="button" class="mv-pill-btn mv-pill-ghost" id="mv-comfy-test">检测状态</button>
                    <button type="button" class="mv-pill-btn mv-pill-ghost" id="mv-comfy-resume-tts">恢复 TTS</button>
                </div>
                <div class="mv-comfy-status-line" id="mv-comfy-status-line">生图后将自动调用 /free 卸载生图显存，下次播音自动拉起 TTS。</div>
            </div>
            <div class="mv-comfy-row-2">
                <div class="mv-field">
                    <label>默认工作流</label>
                    <select id="mv-comfy-wf-mode" class="mv-studio-select">
                        <option value="moss2step"${(comfyCfg.workflowMode || 'moss2step') === 'moss2step' ? ' selected' : ''}>默认 · MOSS 2步加速 + SnapRef</option>
                        <option value="custom"${comfyCfg.workflowMode === 'custom' ? ' selected' : ''}>自定义导入 API JSON</option>
                    </select>
                </div>
                <div class="mv-field">
                    <label>导入工作流 (API 格式 JSON)</label>
                    <input type="file" id="mv-comfy-wf-file" accept=".json,application/json" style="display:none;">
                    <button type="button" class="mv-pill-btn mv-pill-ghost" id="mv-comfy-wf-import" style="width:100%;justify-content:center;">${mvIcon('upload')} 导入 API JSON</button>
                </div>
            </div>
            <div class="mv-comfy-row-2">
                <div class="mv-field">
                    <label>默认尺寸</label>
                    <select id="mv-comfy-size" class="mv-studio-select">${comfySizeOpts}</select>
                </div>
                <div class="mv-field">
                    <label>默认随机种子</label>
                    <select id="mv-comfy-seed-mode" class="mv-studio-select">
                        <option value="random"${comfyCfg.seedMode === 'random' ? ' selected' : ''}>每次随机</option>
                        <option value="lock"${comfyCfg.seedMode === 'lock' ? ' selected' : ''}>锁定上一个</option>
                        <option value="fixed"${comfyCfg.seedMode === 'fixed' ? ' selected' : ''}>固定数字</option>
                    </select>
                </div>
            </div>
            <div class="mv-comfy-row-2">
                <div class="mv-field">
                    <label>参考强度 Strength: <b id="mv-comfy-str-val">${Number(comfyCfg.strength ?? 1).toFixed(2)}</b></label>
                    <input type="range" id="mv-comfy-str" min="0" max="2" step="0.05" value="${comfyCfg.strength ?? 1}">
                </div>
                <div class="mv-field">
                    <label>保真度 Fidelity: <b id="mv-comfy-fid-val">${Number(comfyCfg.fidelity ?? 1).toFixed(2)}</b></label>
                    <input type="range" id="mv-comfy-fid" min="0" max="1" step="0.05" value="${comfyCfg.fidelity ?? 1}">
                </div>
            </div>
        </div>
    `;

    const overlay = document.createElement('div');
    overlay.id = OVERLAY_ID;
    overlay.className = 'mv-studio-overlay';
    overlay.setAttribute('aria-hidden', 'true');
    overlay.innerHTML = `
        <svg width="0" height="0" style="position:absolute;width:0;height:0;pointer-events:none;" aria-hidden="true">
            <defs>
                <filter id="mv-liquid-glass-filter" x="-10%" y="-10%" width="120%" height="120%" color-interpolation-filters="sRGB">
                    <feTurbulence type="fractalNoise" baseFrequency="0.006 0.009" numOctaves="2" seed="7" result="noise"/>
                    <feGaussianBlur in="noise" stdDeviation="3.5" result="smoothNoise"/>
                    <feDisplacementMap id="mv-glass-disp-map" in="SourceGraphic" in2="smoothNoise" scale="${Math.round(appCfg.refract * 1.8)}" xChannelSelector="R" yChannelSelector="G"/>
                </filter>
            </defs>
        </svg>
        <div class="mv-studio-sheet" role="dialog" aria-modal="true" aria-label="月声配音工作台">
            <div class="mv-studio-handle-bar" id="mv-studio-drag-handle">
                <span class="mv-studio-handle-pill"></span>
            </div>
            <div class="mv-studio-header">
                <div class="mv-studio-header-left">
                    <button type="button" class="mv-header-connect-pill" id="mv-header-connect-btn" style="display:none;" title="未连接到电脑版月坞，点击前往填写月坞 IP">
                        <span class="mv-header-connect-dot"></span>
                        <span>点击连接</span>
                    </button>
                    <nav class="mv-studio-nav mv-nav-desktop" aria-label="主导航">
                        <button type="button" class="mv-nav-btn active" data-main-tab="cast"><span>绑定</span></button>
                        <button type="button" class="mv-nav-btn" data-main-tab="studio"><span>声坊</span></button>
                        <button type="button" class="mv-nav-btn" data-main-tab="image"><span>图坊</span></button>
                        <button type="button" class="mv-nav-btn" data-main-tab="settings"><span>设置</span></button>
                    </nav>
                </div>
                <div class="mv-studio-brand">月声 by 么有</div>
                <div class="mv-studio-header-right">
                    <button type="button" class="mv-icon-plain-btn mv-studio-close" id="mv-studio-close-btn" title="收起">${mvIcon('minimize')}</button>
                </div>
            </div>
            <div class="mv-studio-body">
                <div class="mv-main-pane active" data-main-pane="cast" id="mv-studio-tab-cast"></div>
                <div class="mv-main-pane" data-main-pane="studio" id="mv-studio-tab-studio"></div>
                <div class="mv-main-pane" data-main-pane="image" id="mv-studio-tab-image"></div>
                <div class="mv-main-pane" data-main-pane="settings" id="breezetts2-settings-host">${settingsHostHtml}</div>
            </div>
            <nav class="mv-studio-nav mv-nav-mobile" aria-label="底部导航">
                <button type="button" class="mv-nav-btn active" data-main-tab="cast"><span>绑定</span></button>
                <button type="button" class="mv-nav-btn" data-main-tab="studio"><span>声坊</span></button>
                <button type="button" class="mv-nav-btn" data-main-tab="image"><span>图坊</span></button>
                <button type="button" class="mv-nav-btn" data-main-tab="settings"><span>设置</span></button>
            </nav>
            <button type="button" class="mv-lib-float-workbench" id="mv-il-enter-workbench" style="display:none;">${mvIcon('sparkle')}<span>生图台</span></button>
        </div>
    `;
    const appearanceSlot = overlay.querySelector('#mv-appearance-slot');
    if (appearanceSlot) {
        appearanceSlot.innerHTML = appearanceCardHtml;
    } else {
        const firstPane = overlay.querySelector('#breezetts2-settings-host [data-tab-pane="appearance"]');
        if (firstPane) firstPane.insertAdjacentHTML('afterbegin', appearanceCardHtml);
    }
    const connPane = overlay.querySelector('#breezetts2-settings-host [data-tab-pane="connection"]');
    if (connPane) connPane.insertAdjacentHTML('beforeend', comfyuiCardHtml);

    if (connPane) {
        const saveComfy = () => ctx.saveSettings();
        const enabledEl = overlay.querySelector('#mv-comfy-enabled');
        const originEl = overlay.querySelector('#mv-comfy-origin');
        const wfModeEl = overlay.querySelector('#mv-comfy-wf-mode');
        const wfFileEl = overlay.querySelector('#mv-comfy-wf-file');
        const sizeEl = overlay.querySelector('#mv-comfy-size');
        const seedModeEl = overlay.querySelector('#mv-comfy-seed-mode');
        const strEl = overlay.querySelector('#mv-comfy-str');
        const fidEl = overlay.querySelector('#mv-comfy-fid');
        const statusLine = overlay.querySelector('#mv-comfy-status-line');

        if (enabledEl) enabledEl.onchange = () => {
        comfyCfg.enabled = enabledEl.checked;
        _getComfyCfg().enabled = enabledEl.checked;
        saveComfy();
        overlay.querySelectorAll('.mv-nav-btn[data-main-tab="image"]').forEach(b => { b.style.display = enabledEl.checked ? '' : 'none'; });
        const mComfy = overlay.querySelector('#breezetts2-master-comfy');
        if (mComfy) mComfy.checked = enabledEl.checked;
    };
        if (originEl) originEl.onchange = () => { comfyCfg.origin = originEl.value.trim() || 'http://127.0.0.1:8188'; saveComfy(); };
        if (wfModeEl) wfModeEl.onchange = () => { comfyCfg.workflowMode = wfModeEl.value; saveComfy(); };
        if (sizeEl) sizeEl.onchange = () => {
            comfyCfg.sizePreset = sizeEl.value;
            const p = COMFY_SIZE_PRESETS.find(x => x.id === sizeEl.value);
            if (p && p.id !== 'custom') { comfyCfg.width = p.width; comfyCfg.height = p.height; }
            saveComfy();
        };
        if (seedModeEl) seedModeEl.onchange = () => { comfyCfg.seedMode = seedModeEl.value; saveComfy(); };
        if (strEl) strEl.oninput = () => {
            comfyCfg.strength = parseFloat(strEl.value);
            const v = overlay.querySelector('#mv-comfy-str-val');
            if (v) v.textContent = comfyCfg.strength.toFixed(2);
            saveComfy();
        };
        if (fidEl) fidEl.oninput = () => {
            comfyCfg.fidelity = parseFloat(fidEl.value);
            const v = overlay.querySelector('#mv-comfy-fid-val');
            if (v) v.textContent = comfyCfg.fidelity.toFixed(2);
            saveComfy();
        };
        overlay.querySelector('#mv-comfy-wf-import')?.addEventListener('click', () => wfFileEl?.click());
        wfFileEl?.addEventListener('change', () => {
            const f = wfFileEl.files?.[0];
            if (!f) return;
            const reader = new FileReader();
            reader.onload = () => {
                try {
                    const parsed = JSON.parse(String(reader.result || ''));
                    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('非有效工作流 JSON');
                    comfyCfg.customWorkflowJson = JSON.stringify(parsed);
                    comfyCfg.workflowMode = 'custom';
                    if (wfModeEl) wfModeEl.value = 'custom';
                    saveComfy();
                    _toast('success', `已导入工作流「${f.name}」`);
                } catch (err) {
                    _toast('error', `导入失败: ${err.message}`);
                }
            };
            reader.readAsText(f);
        });
        overlay.querySelector('#mv-comfy-test')?.addEventListener('click', async () => {
            if (!statusLine) return;
            statusLine.textContent = '正在探测侧车与 ComfyUI 状态...';
            try {
                const st = await fetchComfyStatus(getSidecarOrigin(ctx.getSettings()), comfyCfg.origin);
                statusLine.textContent = `ComfyUI: ${st.comfyui_reachable ? '在线' : '未连接'} · TTS后端: ${st.tts_alive ? '运行中' : '已休眠'} · 自动切换: ${st.can_manage_tts ? '支持' : '未接管'} · CPU抠图: ${st.isnetis_ready ? '就绪' : '缺isnetis.onnx'}`;
            } catch (err) {
                statusLine.textContent = `探测失败: ${err.message}`;
            }
        });
        overlay.querySelector('#mv-comfy-resume-tts')?.addEventListener('click', async () => {
            if (!statusLine) return;
            statusLine.textContent = '正在卸载 ComfyUI 显存并拉起 TTS...';
            try {
                const res = await resumeTtsBackend(getSidecarOrigin(ctx.getSettings()), comfyCfg.origin);
                statusLine.textContent = res.tts_alive ? 'TTS 后端已恢复运行' : '未能自动拉起 TTS 后端，请检查侧车路径';
            } catch (err) {
                statusLine.textContent = `恢复失败: ${err.message}`;
            }
        });
    }
    document.body.appendChild(overlay);
    _ensureRangeDelegation();
    _applyAppearance(overlay);
    syncAllRangeFills(overlay);
    setTimeout(() => syncAllRangeFills(overlay), 0);

    // 面板主题（4.5 个横向渐隐滚动）、玻璃、高斯模糊、通透度、折射饱和度交互
    const activeNameEl = overlay.querySelector('#mv-theme-active-name');
    const swatchStrip = overlay.querySelector('#mv-theme-swatches');
    if (swatchStrip) {
        swatchStrip.addEventListener('scroll', () => _syncSwatchStripFades(overlay), { passive: true });
        swatchStrip.addEventListener('wheel', (e) => {
            if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                e.preventDefault();
                swatchStrip.scrollLeft += e.deltaY;
            }
        }, { passive: false });
        setTimeout(() => {
            const activeDot = swatchStrip.querySelector('.mv-swatch-dot.active');
            if (activeDot && swatchStrip.clientWidth > 0 && activeDot.offsetLeft + activeDot.offsetWidth > swatchStrip.clientWidth) {
                activeDot.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'auto' });
            }
            _syncSwatchStripFades(overlay);
        }, 0);
    }
    overlay.querySelectorAll('.mv-swatch-dot').forEach(btn => {
        btn.addEventListener('click', () => {
            const cfg = _loadAppearance();
            cfg.theme = btn.dataset.themeId || 'obsidian';
            _saveAppearance(cfg);
            _applyAppearance(overlay);
            overlay.querySelectorAll('.mv-swatch-dot').forEach(b => b.classList.toggle('active', b === btn));
            const tObj = STUDIO_THEMES.find(t => t.id === cfg.theme);
            if (activeNameEl && tObj) activeNameEl.textContent = tObj.label;
            btn.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'smooth' });
        });
    });
    const glassChk = overlay.querySelector('#mv-glass-toggle');
    const slidersBox = overlay.querySelector('#mv-glass-sliders');
    const blurRange = overlay.querySelector('#mv-blur-range');
    const blurVal = overlay.querySelector('#mv-blur-val');
    const opacityRange = overlay.querySelector('#mv-opacity-range');
    const opacityVal = overlay.querySelector('#mv-opacity-val');
    const refractRange = overlay.querySelector('#mv-refract-range');
    const refractVal = overlay.querySelector('#mv-refract-val');

    glassChk?.addEventListener('change', () => {
        const cfg = _loadAppearance();
        cfg.glass = glassChk.checked;
        _saveAppearance(cfg);
        _applyAppearance(overlay);
        if (slidersBox) slidersBox.classList.toggle('is-hidden', !cfg.glass);
    });
    blurRange?.addEventListener('input', () => {
        const cfg = _loadAppearance();
        cfg.blur = parseInt(blurRange.value, 10) || 0;
        _saveAppearance(cfg);
        _applyAppearance(overlay);
        if (blurVal) blurVal.textContent = `${cfg.blur}px`;
    });
    opacityRange?.addEventListener('input', () => {
        const cfg = _loadAppearance();
        cfg.opacity = parseInt(opacityRange.value, 10);
        if (!Number.isFinite(cfg.opacity)) cfg.opacity = 38;
        _saveAppearance(cfg);
        _applyAppearance(overlay);
        if (opacityVal) opacityVal.textContent = `${cfg.opacity}%`;
    });
    refractRange?.addEventListener('input', () => {
        const cfg = _loadAppearance();
        cfg.refract = parseInt(refractRange.value, 10);
        if (!Number.isFinite(cfg.refract)) cfg.refract = 12;
        _saveAppearance(cfg);
        _applyAppearance(overlay);
        if (refractVal) refractVal.textContent = `${cfg.refract}`;
    });

    let pointerDownOnBackdrop = false;
    overlay.addEventListener('pointerdown', e => {
        pointerDownOnBackdrop = e.target === overlay;
    });
    overlay.addEventListener('pointerup', e => {
        if (pointerDownOnBackdrop && e.target === overlay) closeStudioModal();
        pointerDownOnBackdrop = false;
    });

    overlay.querySelector('#mv-studio-close-btn')?.addEventListener('click', closeStudioModal);
    overlay.querySelector('#mv-header-connect-btn')?.addEventListener('click', () => {
        _openSettingsSubTab('advanced', { guideConnect: true });
    });
    overlay.querySelectorAll('.mv-nav-btn').forEach(btn => {
        btn.addEventListener('click', () => switchStudioMainTab(btn.dataset.mainTab));
    });

    overlay.querySelector('#mv-il-enter-workbench')?.addEventListener('click', () => {
        _imgLabViewMode = 'workbench';
        renderImageTab();
    });

    const sheet = overlay.querySelector('.mv-studio-sheet');
    const handle = overlay.querySelector('#mv-studio-drag-handle');
    const headerBar = overlay.querySelector('.mv-studio-header');
    const mainBody = overlay.querySelector('.mv-studio-body');
    const dragTargets = [handle, headerBar].filter(Boolean);
    if (sheet && dragTargets.length) {
        let dragging = false;
        let activePtr = null;
        let startY = 0;
        let dragY = 0;
        const CLOSE_THRESHOLD = 110;
        const EXPAND_THRESHOLD = -42;
        const RETRACT_THRESHOLD = 55;

        const onDown = (tgt) => (e) => {
            if (e.button !== 0 && e.pointerType === 'mouse') return;
            if (e.target.closest('button, nav, a, input, select')) return;
            dragging = true;
            activePtr = e.pointerId;
            startY = e.clientY;
            dragY = 0;
            sheet.style.transition = 'none';
            try { tgt.setPointerCapture(e.pointerId); } catch {}
        };
        const onMove = (e) => {
            if (!dragging || e.pointerId !== activePtr) return;
            dragY = e.clientY - startY;
            if (dragY > 0) {
                sheet.style.transform = `translateY(${dragY}px)`;
            } else {
                sheet.style.transform = '';
            }
        };
        const endDrag = (e) => {
            if (!dragging || e.pointerId !== activePtr) return;
            dragging = false;
            activePtr = null;
            sheet.style.transition = '';
            sheet.style.transform = '';
            const isExpanded = sheet.classList.contains('is-expanded');
            if (dragY < EXPAND_THRESHOLD) {
                sheet.classList.add('is-expanded');
            } else if (isExpanded && dragY > RETRACT_THRESHOLD) {
                sheet.classList.remove('is-expanded');
            } else if (!isExpanded && dragY > CLOSE_THRESHOLD) {
                closeStudioModal();
            }
        };
        dragTargets.forEach(tgt => {
            tgt.addEventListener('pointerdown', onDown(tgt));
            tgt.addEventListener('pointermove', onMove);
            tgt.addEventListener('pointerup', endDrag);
            tgt.addEventListener('pointercancel', endDrag);
        });

        if (mainBody) {
            let touchStartY = 0;
            mainBody.addEventListener('touchstart', (e) => {
                touchStartY = e.touches?.[0]?.clientY || 0;
            }, { passive: true });
            mainBody.addEventListener('touchmove', (e) => {
                const curY = e.touches?.[0]?.clientY || 0;
                const dy = curY - touchStartY;
                if (dy < -36 && !sheet.classList.contains('is-expanded')) {
                    sheet.classList.add('is-expanded');
                }
            }, { passive: true });
        }
    }

    return document.getElementById('breezetts2-settings-host');
}

export function injectMagicWandMenu() {
    const menu = document.getElementById('extensionsMenu');
    if (!menu) return false;
    if (document.getElementById(MENU_ITEM_ID)) return true;

    const item = document.createElement('div');
    item.className = 'extension_container interactable';
    item.tabIndex = 0;
    item.innerHTML = `
        <a id="${MENU_ITEM_ID}" class="list-group-item mv-magic-menu-link" href="#" title="月声配音">
            ${mvIcon('speaker')}
            <span>月声配音</span>
        </a>
    `;
    item.addEventListener('click', e => {
        e.preventDefault();
        openStudioModal('cast');
        if (window.jQuery) window.jQuery('#extensionsMenu').hide();
        else menu.style.display = 'none';
    });
    menu.appendChild(item);
    return true;
}
