// Copyright (c) 2026 Thirteen-Moons / shuoshuo1234
// Licensed under AGPL-3.0; see LICENSE for full terms
//
// 音色工坊核心引擎：浏览器端音视频解码、区间裁剪、RMS 响度均衡 + 软限幅、WAV 编码、头像裁切与侧车上传。

export const VOICE_TAGS = [
    '男-儿童', '男-少年', '男-青年', '男-中年', '男-老年',
    '女-儿童', '女-少年', '女-青年', '女-中年', '女-老年',
    '中性-未定',
];

function _isVirtualOrLoopbackHost(hostname, protocol) {
    const proto = String(protocol || '').toLowerCase();
    if (proto && proto !== 'http:' && proto !== 'https:') return true;
    const h = String(hostname || '').trim().toLowerCase();
    if (!h) return true;
    return (
        h === '127.0.0.1' ||
        h === 'localhost' ||
        h === '::1' ||
        h === '[::1]' ||
        h === '0.0.0.0' ||
        h === 'tauri.localhost' ||
        h === 'asset.localhost' ||
        h.endsWith('.localhost')
    );
}

/**
 * 从插件设置推导侧车根地址；若在手机/局域网访问酒馆且配置为本机回环地址，自动映射为当前主机名。
 * 排除 Tauri/TT酒馆 的虚拟主机（tauri.localhost / *.localhost / tauri: 协议），避免把 127.0.0.1 误改写导致 Failed to fetch。
 */
export function getSidecarOrigin(settings) {
    const raw = (settings?.voiceListUrl || settings?.apiUrl || 'http://127.0.0.1:7881').trim();
    try {
        const u = new URL(raw);
        if (
            typeof window !== 'undefined' &&
            window.location &&
            !_isVirtualOrLoopbackHost(window.location.hostname, window.location.protocol) &&
            (u.hostname === '127.0.0.1' || u.hostname === 'localhost')
        ) {
            u.hostname = window.location.hostname;
        }
        return u.origin;
    } catch {
        return 'http://127.0.0.1:7881';
    }
}

function _encodeVoicePath(voiceId) {
    return String(voiceId || '').split('/').map(encodeURIComponent).join('/');
}

export function resolveVoiceAvatarUrl(settings, voice) {
    if (!voice) return '';
    const rel = voice.avatar_url || (voice.has_avatar && voice.filename ? `/voices/${_encodeVoicePath(voice.filename)}/avatar` : '');
    if (!rel) return '';
    if (/^https?:\/\//i.test(rel)) return rel;
    return `${getSidecarOrigin(settings)}${rel.startsWith('/') ? '' : '/'}${rel}`;
}

export function resolveVoiceAudioUrl(settings, voiceId) {
    if (!voiceId) return '';
    return `${getSidecarOrigin(settings)}/voices/${_encodeVoicePath(voiceId)}/audio`;
}

/**
 * 在浏览器端解码本地音频或视频文件，混音为单声道并重采样至目标采样率（默认 24kHz）。
 */
export async function decodeMediaToMonoPcm(file, targetSampleRate = 24000) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) throw new Error('当前浏览器不支持 Web Audio 解码');
    const arrayBuffer = await file.arrayBuffer();
    const ctx = new AudioCtx();
    let decoded;
    try {
        decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
    } finally {
        ctx.close().catch(() => {});
    }

    const length = decoded.length;
    const channels = decoded.numberOfChannels || 1;
    const srcRate = decoded.sampleRate || targetSampleRate;
    const mono = new Float32Array(length);
    for (let ch = 0; ch < channels; ch++) {
        const data = decoded.getChannelData(ch);
        for (let i = 0; i < length; i++) {
            mono[i] += data[i] / channels;
        }
    }

    if (srcRate === targetSampleRate || typeof OfflineAudioContext === 'undefined') {
        return { samples: mono, sampleRate: srcRate, durationSec: mono.length / srcRate };
    }

    const outLength = Math.max(1, Math.round(decoded.duration * targetSampleRate));
    const offline = new OfflineAudioContext(1, outLength, targetSampleRate);
    const buf = offline.createBuffer(1, mono.length, srcRate);
    buf.copyToChannel(mono, 0);
    const src = offline.createBufferSource();
    src.buffer = buf;
    src.connect(offline.destination);
    src.start(0);
    const rendered = await offline.startRendering();
    const out = rendered.getChannelData(0);
    return {
        samples: new Float32Array(out),
        sampleRate: targetSampleRate,
        durationSec: out.length / targetSampleRate,
    };
}

export function measureAudioStats(samples) {
    if (!samples || samples.length === 0) return { rmsDbfs: -60, peakDbfs: -60 };
    let sumSq = 0;
    let peak = 0;
    for (let i = 0; i < samples.length; i++) {
        const s = Math.abs(samples[i]);
        sumSq += s * s;
        if (s > peak) peak = s;
    }
    const rms = Math.sqrt(sumSq / samples.length);
    const rmsDbfs = rms > 1e-6 ? 20 * Math.log10(rms) : -60;
    const peakDbfs = peak > 1e-6 ? 20 * Math.log10(peak) : -60;
    return { rmsDbfs, peakDbfs };
}

/**
 * 裁剪区间 + 18ms 首尾淡入淡出 + RMS 响度均衡 + 软限幅防削波。
 */
export function sliceAndNormalizePcm(samples, sampleRate, startSec, endSec, options = {}) {
    const targetDbfs = Number.isFinite(options.targetDbfs) ? options.targetDbfs : -18;
    const manualGainDb = Number.isFinite(options.manualGainDb) ? options.manualGainDb : 0;
    const totalSec = samples.length / sampleRate;
    const sSec = Math.max(0, Math.min(totalSec, Number(startSec) || 0));
    const eSec = Math.max(sSec + 0.2, Math.min(totalSec, Number(endSec) || totalSec));
    const startIdx = Math.floor(sSec * sampleRate);
    const endIdx = Math.min(samples.length, Math.ceil(eSec * sampleRate));
    const sliced = samples.slice(startIdx, endIdx);

    const rawStats = measureAudioStats(sliced);
    let gainDb = 0;
    if (rawStats.rmsDbfs > -55) {
        gainDb = Math.max(-24, Math.min(24, targetDbfs - rawStats.rmsDbfs));
    }
    gainDb += manualGainDb;
    const linearGain = Math.pow(10, gainDb / 20);

    const out = new Float32Array(sliced.length);
    const fadeSamples = Math.min(Math.floor(sampleRate * 0.018), Math.floor(sliced.length / 4));
    const knee = 0.85;
    const maxAmp = 0.95;

    for (let i = 0; i < sliced.length; i++) {
        let v = sliced[i] * linearGain;
        if (fadeSamples > 0) {
            if (i < fadeSamples) v *= i / fadeSamples;
            else if (i >= sliced.length - fadeSamples) v *= (sliced.length - 1 - i) / fadeSamples;
        }
        const av = Math.abs(v);
        if (av > knee) {
            const excess = (av - knee) / (maxAmp - knee);
            const compressed = knee + (maxAmp - knee) * Math.tanh(excess);
            v = v >= 0 ? compressed : -compressed;
        }
        out[i] = Math.max(-maxAmp, Math.min(maxAmp, v));
    }

    const outStats = measureAudioStats(out);
    return {
        samples: out,
        sampleRate,
        durationSec: out.length / sampleRate,
        rawRmsDbfs: Number(rawStats.rmsDbfs.toFixed(1)),
        outRmsDbfs: Number(outStats.rmsDbfs.toFixed(1)),
        outPeakDbfs: Number(outStats.peakDbfs.toFixed(1)),
    };
}

/**
 * 编码为 16-bit 单声道 RIFF WAV Blob。
 */
export function encodeWavMono16(samples, sampleRate = 24000) {
    const numSamples = samples.length;
    const buffer = new ArrayBuffer(44 + numSamples * 2);
    const view = new DataView(buffer);

    const writeStr = (offset, str) => {
        for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
    };

    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + numSamples * 2, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, numSamples * 2, true);

    let offset = 44;
    for (let i = 0; i < numSamples; i++) {
        const s = Math.max(-1, Math.min(1, samples[i]));
        view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
        offset += 2;
    }
    return new Blob([buffer], { type: 'audio/wav' });
}

/**
 * 将图片或视频当前帧按缩放与平移裁切为 256×256 正方形头像 Blob。
 */
export async function renderAvatarSquareBlob(sourceEl, { zoom = 1, panX = 0, panY = 0, size = 256 } = {}) {
    const sw = sourceEl.videoWidth || sourceEl.naturalWidth || sourceEl.width;
    const sh = sourceEl.videoHeight || sourceEl.naturalHeight || sourceEl.height;
    if (!sw || !sh) throw new Error('媒体尺寸无效，无法截取头像');

    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, size, size);

    const baseScale = Math.max(size / sw, size / sh);
    const scale = baseScale * Math.max(1, Number(zoom) || 1);
    const dw = sw * scale;
    const dh = sh * scale;
    const dx = (size - dw) / 2 + (Number(panX) || 0);
    const dy = (size - dh) / 2 + (Number(panY) || 0);

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(sourceEl, dx, dy, dw, dh);

    return new Promise((resolve, reject) => {
        canvas.toBlob((blob) => {
            if (blob) return resolve(blob);
            canvas.toBlob((pngBlob) => {
                if (pngBlob) resolve(pngBlob);
                else reject(new Error('头像导出失败'));
            }, 'image/png');
        }, 'image/webp', 0.88);
    });
}

async function _parseJsonResp(resp) {
    const text = await resp.text();
    let data = {};
    try { data = text ? JSON.parse(text) : {}; } catch { data = { detail: text }; }
    if (!resp.ok) throw new Error(data.detail || data.message || `HTTP ${resp.status}`);
    return data;
}

export async function uploadVoicePackage(settings, { wavBlob, filename, name, tag, refText, avatarBlob }) {
    const origin = getSidecarOrigin(settings);
    const fd = new FormData();
    fd.append('file', wavBlob, filename || `${name || 'voice'}.wav`);
    fd.append('name', name || '');
    fd.append('tag', tag || '');
    fd.append('ref_text', refText || '');
    if (avatarBlob) {
        fd.append('avatar', avatarBlob, 'avatar.webp');
    }
    const resp = await fetch(`${origin}/api/v1/upload`, { method: 'POST', body: fd });
    return _parseJsonResp(resp);
}

export async function updateVoiceMeta(settings, voiceId, payload) {
    const origin = getSidecarOrigin(settings);
    const resp = await fetch(`${origin}/voices/${encodeURI(voiceId)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    });
    return _parseJsonResp(resp);
}

export async function moveVoiceTag(settings, voiceId, tag) {
    const origin = getSidecarOrigin(settings);
    const resp = await fetch(`${origin}/voices/${encodeURI(voiceId)}/move`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tag: tag || '' }),
    });
    return _parseJsonResp(resp);
}

export async function uploadVoiceAvatar(settings, voiceId, avatarBlob) {
    const origin = getSidecarOrigin(settings);
    const fd = new FormData();
    fd.append('file', avatarBlob, 'avatar.webp');
    const resp = await fetch(`${origin}/voices/${encodeURI(voiceId)}/avatar`, { method: 'POST', body: fd });
    return _parseJsonResp(resp);
}

export async function deleteVoiceAvatar(settings, voiceId) {
    const origin = getSidecarOrigin(settings);
    const resp = await fetch(`${origin}/voices/${encodeURI(voiceId)}/avatar`, { method: 'DELETE' });
    return _parseJsonResp(resp);
}

export async function deleteVoiceItem(settings, voiceId) {
    const origin = getSidecarOrigin(settings);
    const resp = await fetch(`${origin}/voices/${encodeURI(voiceId)}`, { method: 'DELETE' });
    return _parseJsonResp(resp);
}
