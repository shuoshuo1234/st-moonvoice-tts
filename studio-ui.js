// Copyright (c) 2026 Thirteen-Moons / shuoshuo1234
// Licensed under AGPL-3.0; see LICENSE for full terms
//
// 月声独立工作台 UI：魔法棒入口、跟手下拉关闭浮层、声卡海报墙、可视化波形裁切、自由拖帧头像裁切。

import { mvIcon } from './icons.js';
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

const MENU_ITEM_ID = 'mv-magic-menu-item';
const OVERLAY_ID = 'mv-studio-overlay';

let _ctx = null;
let _voicesCache = [];
let _activeMainTab = 'cast';
let _studioFilterTag = 'ALL';
let _studioSearch = '';
let _previewAudio = null;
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
    return `
        <div class="mv-mini-player" data-mv-player>
            <audio${audioId ? ` id="${audioId}"` : ''}${loop ? ' loop' : ''} preload="metadata" src="${_esc(src || '')}"></audio>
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
    const url = resolveVoiceAudioUrl(_ctx.getSettings(), voiceId);
    const audio = new Audio(url);
    _previewAudio = audio;
    _previewVoiceId = voiceId;
    if (btnEl) {
        btnEl.classList.add('is-playing');
        btnEl.innerHTML = mvIcon('stop');
        btnEl.closest('.mv-cast-banner, .mv-voice-row')?.classList.add('is-playing');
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

export async function refreshStudioVoices(force = true) {
    if (!_ctx) return [];
    const settings = _ctx.getSettings();
    const url = `${getSidecarOrigin(settings)}/voices`;
    try {
        const resp = await _ctx.fetchWithTimeout(url, { mode: 'cors' });
        const data = await resp.json();
        const list = Array.isArray(data) ? data : (data.voices || []);
        _voicesCache = list.filter(v => v && typeof v === 'object');
        if (force && typeof _ctx.onVoiceListChanged === 'function') {
            _ctx.onVoiceListChanged(_voicesCache);
        }
    } catch (e) {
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

// ==================== 首页：单列半透明融合角色卡 ====================
export function renderCastTab() {
    const root = document.getElementById('mv-studio-tab-cast');
    if (!root || !_ctx) return;
    const voiceMap = _ctx.getVoiceMap();
    const characters = _ctx.getMergedCharacterList() || [];

    if (characters.length === 0) {
        root.innerHTML = `
            <div class="mv-empty-stage">
                <div class="mv-empty-orb">${mvIcon('mic')}</div>
                <h3 class="mv-empty-title">开始对话后，才会选择配音</h3>
                <p class="mv-empty-desc">当前对话尚未检测到出场角色。发送或生成一条带台词的消息后，这里会自动展示角色声线卡。</p>
                <div class="mv-empty-actions">
                    <button type="button" class="mv-pill-btn mv-pill-primary" id="mv-empty-goto-studio">${mvIcon('plus')} 先去音色工坊准备音色</button>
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
        const rawTag = [prof.gender, prof.age].filter(Boolean).join('-') || entry.tag || voiceObj?.tag || '';
        const idTokens = rawTag ? String(rawTag).split(/[-/·\s]+/).filter(Boolean).slice(0, 2) : [];
        const idBadgesHtml = idTokens.map(t => `<span class="mv-id-pill">${_esc(t)}</span>`).join('');
        const firstText = firstMap[charName] || '未在正文出场';

        const optionsHtml = `<option value="">未选声线</option>` + _voicesCache.map(v => {
            const id = v.filename || v.name;
            const label = v.tag ? `[${v.tag}] ${v.name || id}` : (v.name || id);
            return `<option value="${_esc(id)}"${id === vid ? ' selected' : ''}>${_esc(label)}</option>`;
        }).join('');

        const charChars = Array.from(String(charName || ''));
        const displayCharName = charChars.length > 4 ? `${charChars.slice(0, 4).join('')}...` : charName;

        return `
            <div class="mv-cast-banner${vid ? '' : ' is-unbound'}${isPlaying ? ' is-playing' : ''}" data-char="${_esc(charName)}">
                ${_renderBannerAvatarBg(voiceObj)}
                <div class="mv-banner-content">
                    <div class="mv-banner-rows">
                        <div class="mv-banner-row1">
                            <div class="mv-banner-left">
                                <input type="color" class="mv-color-circle" data-char="${_esc(charName)}" value="${_esc(charColor)}" title="点击更换角色颜色">
                                <span class="mv-banner-name" title="${_esc(charName)}">${_esc(displayCharName)}</span>
                            </div>
                            <div class="mv-banner-right">
                                <div class="mv-select-box">
                                    <select class="mv-banner-select" data-char="${_esc(charName)}" title="直接选择声线">${optionsHtml}</select>
                                    <button type="button" class="mv-select-play-btn mv-preview-btn${isPlaying ? ' is-playing' : ''}" data-voice-id="${_esc(vid)}" title="试听当前声线" ${vid ? '' : 'disabled'}>
                                        ${mvIcon(isPlaying ? 'stop' : 'play')}
                                    </button>
                                </div>
                                <div class="mv-banner-actions">
                                    <button type="button" class="mv-rect-btn mv-cast-kaomoji-btn${kaomojiOn ? ' is-active' : ''}" data-char="${_esc(charName)}" title="${kaomojiOn ? '颜文字已开启' : '颜文字已关闭'}">${mvIcon('emoji')}</button>
                                    <button type="button" class="mv-bare-btn mv-cast-edit-btn" data-char="${_esc(charName)}" data-voice-id="${_esc(vid)}" title="${vid ? '编辑该音色（逐字稿/头像）' : '为此角色新建音色'}">${mvIcon('edit')}</button>
                                </div>
                            </div>
                        </div>
                        <div class="mv-banner-row2">
                            ${idBadgesHtml ? `<div class="mv-id-badges">${idBadgesHtml}</div>` : ''}
                            <div class="mv-first-snippet" title="${_esc(firstText)}">${_esc(firstText)}</div>
                        </div>
                    </div>
                </div>
            </div>
        `;
    }).join('');

    root.innerHTML = `
        <div class="mv-atelier-bar">
            <div class="mv-atelier-heading">
                <span>角色声线</span>
                <span class="mv-count-badge">${characters.length}</span>
            </div>
            <div class="mv-atelier-actions">
                <button type="button" class="mv-pill-btn mv-pill-ghost" id="mv-cast-refresh">${mvIcon('refresh')}<span>同步</span></button>
            </div>
        </div>
        <div class="mv-cast-list-1col">${cardsHtml}</div>
    `;

    root.querySelector('#mv-cast-refresh')?.addEventListener('click', async () => {
        if (typeof _ctx.syncCastCharacters === 'function') _ctx.syncCastCharacters();
        await refreshStudioVoices(true);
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
            renderCastTab();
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
            if (voiceObj) openVoiceWizard('edit', voiceObj, '', 'cast');
            else openVoiceWizard('create', null, ch, 'cast');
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
    if (mode === 'edit' && voiceObj) {
        _wizardStep = 3;
        _wizardName = voiceObj.name || '';
        _wizardTag = voiceObj.tag || '';
        _wizardRefText = voiceObj.ref_text || '';
        _avatarPreviewUrl = resolveVoiceAvatarUrl(_ctx.getSettings(), voiceObj);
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

        bodyHtml = `
            <div class="mv-wiz-step3-grid">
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
                    ${avatarSubHtml}
                </div>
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
            <div class="mv-wiz-footer">
                ${isEdit ? `<button type="button" class="mv-pill-btn mv-pill-ghost" id="mv-wiz-cancel">取消</button>` : `<button type="button" class="mv-pill-btn mv-pill-ghost" id="mv-wiz-back-2">上一步：调整波形</button>`}
                <button type="button" class="mv-pill-btn mv-pill-primary" id="mv-wiz-save">${mvIcon('save')} ${isEdit ? '保存修改' : '上传并保存音色'}</button>
            </div>
        `;
    }

    return `
        <div class="mv-wiz-card">
            <div class="mv-wiz-header">
                <button type="button" class="mv-pill-btn mv-pill-ghost mv-wiz-back-btn" id="mv-wiz-back-list">${mvIcon('back')}<span>${_wizardReturnTab === 'cast' ? '返回声线' : '返回工坊'}</span></button>
                <div class="mv-wiz-title">${isEdit ? `编辑音色 · ${_esc(_editTargetVoice?.name || '')}` : '音色制作台'}</div>
                <button type="button" class="mv-circle-btn" id="mv-wiz-close" title="关闭">${mvIcon('close')}</button>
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
            player.onplay = syncPlaySelBtn;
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

        root.querySelector('#mv-wiz-save')?.addEventListener('click', async () => {
            const btn = root.querySelector('#mv-wiz-save');
            if (btn) btn.disabled = true;
            try {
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
                <span>音色工坊</span>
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
    else if (_activeMainTab === 'studio') renderStudioTab();
    else if (_activeMainTab === 'settings') {
        requestAnimationFrame(() => _syncSwatchStripFades(overlay));
    }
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
    overlay.classList.add('is-open');
    overlay.setAttribute('aria-hidden', 'false');
    switchStudioMainTab(tab);
    syncAllRangeFills(overlay);
    await refreshStudioVoices(false);
    if (_activeMainTab === 'cast') renderCastTab();
    else if (_activeMainTab === 'studio') renderStudioTab();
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
                    <nav class="mv-studio-nav mv-nav-desktop" aria-label="主导航">
                        <button type="button" class="mv-nav-btn active" data-main-tab="cast"><span>声线</span></button>
                        <button type="button" class="mv-nav-btn" data-main-tab="studio"><span>工坊</span></button>
                        <button type="button" class="mv-nav-btn" data-main-tab="settings"><span>设置</span></button>
                    </nav>
                </div>
                <div class="mv-studio-brand">月声 by 么有</div>
                <div class="mv-studio-header-right">
                    <button type="button" class="mv-circle-btn mv-studio-close" id="mv-studio-close-btn" title="关闭">${mvIcon('close')}</button>
                </div>
            </div>
            <div class="mv-studio-body">
                <div class="mv-main-pane active" data-main-pane="cast" id="mv-studio-tab-cast"></div>
                <div class="mv-main-pane" data-main-pane="studio" id="mv-studio-tab-studio"></div>
                <div class="mv-main-pane" data-main-pane="settings" id="breezetts2-settings-host">${settingsHostHtml}</div>
            </div>
            <nav class="mv-studio-nav mv-nav-mobile" aria-label="底部导航">
                <button type="button" class="mv-nav-btn active" data-main-tab="cast"><span>声线</span></button>
                <button type="button" class="mv-nav-btn" data-main-tab="studio"><span>工坊</span></button>
                <button type="button" class="mv-nav-btn" data-main-tab="settings"><span>设置</span></button>
            </nav>
        </div>
    `;
    const appearanceSlot = overlay.querySelector('#mv-appearance-slot');
    if (appearanceSlot) {
        appearanceSlot.innerHTML = appearanceCardHtml;
    } else {
        const firstPane = overlay.querySelector('#breezetts2-settings-host [data-tab-pane="appearance"]');
        if (firstPane) firstPane.insertAdjacentHTML('afterbegin', appearanceCardHtml);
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
    overlay.querySelectorAll('.mv-nav-btn').forEach(btn => {
        btn.addEventListener('click', () => switchStudioMainTab(btn.dataset.mainTab));
    });

    const sheet = overlay.querySelector('.mv-studio-sheet');
    const handle = overlay.querySelector('#mv-studio-drag-handle');
    if (sheet && handle) {
        let dragging = false;
        let activePtr = null;
        let startY = 0;
        let dragY = 0;
        const CLOSE_THRESHOLD = 110;

        handle.addEventListener('pointerdown', e => {
            if (e.button !== 0 && e.pointerType === 'mouse') return;
            dragging = true;
            activePtr = e.pointerId;
            startY = e.clientY;
            dragY = 0;
            sheet.style.transition = 'none';
            handle.setPointerCapture(e.pointerId);
        });
        handle.addEventListener('pointermove', e => {
            if (!dragging || e.pointerId !== activePtr) return;
            dragY = Math.max(0, e.clientY - startY);
            sheet.style.transform = `translateY(${dragY}px)`;
        });
        const endDrag = e => {
            if (!dragging || e.pointerId !== activePtr) return;
            dragging = false;
            activePtr = null;
            sheet.style.transition = '';
            if (dragY > CLOSE_THRESHOLD) closeStudioModal();
            else sheet.style.transform = '';
        };
        handle.addEventListener('pointerup', endDrag);
        handle.addEventListener('pointercancel', endDrag);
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
