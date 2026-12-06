// Copyright (c) 2026 Thirteen-Moons & MoonVoice Contributors
// Licensed under AGPL-3.0; see LICENSE for full terms
// 独立原生悬浮拟声文字引擎（6种漫画/水墨/像素动效 + AI 自定义风格导入 + 情感/边界防误触 + 音频进度踩点）

const AI_TEXT_VFX_PROMPT = `请帮我为 SillyTavern 的「么有：月声 TTS」插件编写一个自定义「悬浮拟声文字」动效风格，严格遵守以下格式：

1. 只输出一段可直接粘贴导入的 JavaScript 对象字面量（不要 import/export，不要解释文字，不要第三方库）：
\`\`\`js
({
    id: "custom_text_style_id", // 英文小写+下划线，全局唯一
    label: "风格中文名称",
    css: \`
        /* 可选：自定义 CSS，所有类名请以 .mv-tvfx-你的id 开头 */
    \`,
    // render(box, text, ctx) 负责往 box（已绝对定位在安全边缘坐标的容器）里渲染文字并播放动画
    // ctx 包含 { color, scale, layer }；动画结束后请自行移除或返回总时长 durationMs
    render(box, text, ctx) {
        const span = document.createElement('div');
        span.className = 'mv-tvfx-你的id-word';
        span.textContent = text;
        span.style.color = ctx.color || '#1c1e26';
        box.appendChild(span);
        return { durationMs: 1350 };
    }
})
\`\`\`
2. 性能与排版要求：
   - 动画只使用 transform / opacity，配合流畅 cubic-bezier 曲线。
   - box 已自动避开屏幕中心 40% 阅读区并处于 pointer-events: none 图层内。`;

export const DEFAULT_TEXT_RULES = [
    {
        id: 'rule_doubt',
        enabled: true,
        keywords: '疑惑、困惑、愣住、迷茫、不可置信、？？',
        displayText: '？',
        styleId: 'scatter_symbols',
        scope: 'emotion_only',
        scrollCount: 1,
        clickCount: 3,
        audioBeatSync: false,
        color: '#202430'
    },
    {
        id: 'rule_surprise',
        enabled: true,
        keywords: '惊讶、震惊、惊愕、吓了一跳、慌张、！！',
        displayText: '！！！',
        styleId: 'comic_burst',
        scope: 'emotion_only',
        scrollCount: 3,
        clickCount: 1,
        audioBeatSync: false,
        color: '#1b1d24'
    },
    {
        id: 'rule_rub',
        enabled: true,
        keywords: '蹭',
        displayText: '蹭~',
        styleId: 'comic_bold',
        scope: 'both',
        scrollCount: 1,
        clickCount: 1,
        audioBeatSync: false,
        color: '#231f20'
    },
    {
        id: 'rule_bark',
        enabled: true,
        keywords: '汪、汪汪',
        displayText: '汪!',
        styleId: 'comic_burst',
        scope: 'both',
        scrollCount: 3,
        clickCount: 1,
        audioBeatSync: false,
        color: '#181a20'
    },
    {
        id: 'rule_pause_ink',
        enabled: true,
        keywords: '顿——、顿住、一顿',
        displayText: '顿——',
        styleId: 'ink_brush',
        scope: 'both',
        scrollCount: 1,
        clickCount: 3,
        audioBeatSync: false,
        color: '#1a1b20'
    }
];

function createBurstSvg(text, color) {
    const wrap = document.createElement('div');
    wrap.className = 'mv-tvfx-burst-wrap';
    // 加宽内部白色核心区，防止较长文字被尖刺边框遮挡
    wrap.innerHTML = `
        <svg class="mv-tvfx-burst-svg" viewBox="0 0 280 170" preserveAspectRatio="none" aria-hidden="true">
            <polygon points="18,28 56,36 74,8 108,30 144,6 172,30 218,12 206,46 262,48 228,84 268,116 218,124 236,158 176,142 140,164 106,142 54,158 64,122 14,114 42,80 10,50"
                fill="#ffffff" stroke="#181a20" stroke-width="5.5" stroke-linejoin="round" />
        </svg>
    `;
    const span = document.createElement('div');
    span.className = 'mv-tvfx-burst-text';
    span.textContent = text;
    if (color) span.style.color = color;
    wrap.appendChild(span);
    return wrap;
}

const BUILTIN_TEXT_STYLES = [
    {
        id: 'comic_bold',
        label: '漫画粗体白边字',
        isBuiltin: true,
        render(box, text, ctx) {
            const el = document.createElement('div');
            el.className = 'mv-tvfx-comic-bold';
            el.textContent = text;
            if (ctx?.color) el.style.color = ctx.color;
            box.appendChild(el);
            return { durationMs: 1350 };
        }
    },
    {
        id: 'comic_burst',
        label: '尖刺爆炸气泡',
        isBuiltin: true,
        render(box, text, ctx) {
            box.appendChild(createBurstSvg(text, ctx?.color));
            return { durationMs: 1280 };
        }
    },
    {
        id: 'scatter_symbols',
        label: '散落半透明符号群',
        isBuiltin: true,
        fullViewport: true,
        render(box, text, ctx) {
            const count = 5 + Math.floor(Math.random() * 3); // 5~7 个
            for (let i = 0; i < count; i++) {
                const item = document.createElement('div');
                item.className = 'mv-tvfx-scatter-item';
                item.textContent = text;
                // 避开屏幕中心 40% 阅读区，分布在外圈四周
                const zone = i % 4;
                let xPct, yPct;
                if (zone === 0) { xPct = 3 + Math.random() * 19; yPct = 10 + Math.random() * 76; }
                else if (zone === 1) { xPct = 78 + Math.random() * 19; yPct = 10 + Math.random() * 76; }
                else if (zone === 2) { xPct = 14 + Math.random() * 72; yPct = 5 + Math.random() * 16; }
                else { xPct = 14 + Math.random() * 72; yPct = 78 + Math.random() * 16; }

                const randScale = (0.85 + Math.random() * 1.75).toFixed(2); // 随机大小 0.85x ~ 2.6x
                const randRot = Math.round((Math.random() - 0.5) * 48); // -24° ~ +24°
                const delay = Math.round(Math.random() * 260);
                item.style.left = `${xPct.toFixed(1)}%`;
                item.style.top = `${yPct.toFixed(1)}%`;
                item.style.setProperty('--mv-sc-scale', randScale);
                item.style.setProperty('--mv-sc-rot', `${randRot}deg`);
                item.style.animationDelay = `${delay}ms`;
                if (ctx?.color) item.style.color = ctx.color;
                box.appendChild(item);
            }
            return { durationMs: 1700 };
        }
    },
    {
        id: 'impact_shake',
        label: '震颤残影冲击字',
        isBuiltin: true,
        render(box, text, ctx) {
            const el = document.createElement('div');
            el.className = 'mv-tvfx-impact-shake';
            el.textContent = text;
            el.dataset.text = text;
            if (ctx?.color) el.style.color = ctx.color;
            box.appendChild(el);
            return { durationMs: 1100 };
        }
    },
    {
        id: 'ink_brush',
        label: '水墨毛笔飞溅字',
        isBuiltin: true,
        render(box, text, ctx) {
            const wrap = document.createElement('div');
            wrap.className = 'mv-tvfx-ink-wrap';
            const splash = document.createElement('div');
            splash.className = 'mv-tvfx-ink-splash';
            const word = document.createElement('div');
            word.className = 'mv-tvfx-ink-text';
            word.textContent = text;
            if (ctx?.color) word.style.color = ctx.color;
            wrap.appendChild(splash);
            wrap.appendChild(word);
            box.appendChild(wrap);
            return { durationMs: 1500 };
        }
    },
    {
        id: 'pixel_barrage',
        label: '像素弹幕字',
        isBuiltin: true,
        edgeBand: true,
        render(box, text, ctx) {
            const el = document.createElement('div');
            el.className = 'mv-tvfx-pixel-barrage';
            el.textContent = text;
            if (ctx?.color) el.style.color = ctx.color;
            box.appendChild(el);
            return { durationMs: 1750 };
        }
    }
];

const TEXT_STYLES = [...BUILTIN_TEXT_STYLES];

function stripCodeFences(raw) {
    let s = String(raw || '').trim();
    const fence = s.match(/^```(?:js|javascript|json)?\s*\n([\s\S]*?)\n```$/i);
    if (fence) s = fence[1].trim();
    s = s.replace(/^(?:export\s+default|module\.exports\s*=|const\s+\w+\s*=|let\s+\w+\s*=|var\s+\w+\s*=)\s*/i, '').trim();
    if (s.endsWith(';')) s = s.slice(0, -1).trim();
    return s;
}

function upsertCustomTextStyleCss(id, cssText) {
    if (typeof document === 'undefined' || !document.head) return;
    const attr = 'data-mv-tvfx-custom';
    let el = document.head.querySelector(`style[${attr}="${id}"]`);
    if (!cssText || !String(cssText).trim()) {
        if (el) el.remove();
        return;
    }
    if (!el) {
        el = document.createElement('style');
        el.setAttribute(attr, id);
        document.head.appendChild(el);
    }
    el.textContent = String(cssText);
}

function removeCustomTextStyleCss(id) {
    if (typeof document === 'undefined' || !document.head) return;
    const el = document.head.querySelector(`style[data-mv-tvfx-custom="${id}"]`);
    if (el) el.remove();
}

export function compileCustomTextStyle(codeStr, meta = {}) {
    const cleaned = stripCodeFences(codeStr);
    if (!cleaned) return { ok: false, error: '代码内容不能为空' };
    let obj;
    try {
        const expr = cleaned.startsWith('(') ? cleaned : `(${cleaned})`;
        const fn = new Function(`"use strict"; return ${expr};`);
        obj = fn();
    } catch (e) {
        return { ok: false, error: `语法解析失败：${e.message}` };
    }
    if (!obj || typeof obj !== 'object' || typeof obj.render !== 'function') {
        return { ok: false, error: '代码必须返回一个包含 render(box, text, ctx) 函数的对象' };
    }
    const rawId = String(meta.id || obj.id || `tstyle_${Date.now()}`).trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    const id = BUILTIN_TEXT_STYLES.some(b => b.id === rawId) ? `custom_${rawId}` : rawId;
    const label = String(meta.label || obj.label || id).trim();
    return {
        ok: true,
        def: {
            id,
            label,
            isBuiltin: false,
            css: typeof obj.css === 'string' ? obj.css : '',
            fullViewport: !!obj.fullViewport,
            edgeBand: !!obj.edgeBand,
            render: obj.render
        }
    };
}

function parseKeywords(str) {
    return String(str || '')
        .split(/[、,，;；\n|]+/)
        .map(s => s.trim())
        .filter(Boolean);
}

function escapeRegExp(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 智能匹配：
 * - scope === 'emotion_only'：匹配 [情感]/[场景]，或者正文里的连续符号/独立符号短句
 * - scope === 'both'：单字中文词要求独立/叠词/贴近标点，避免“蹭饭”“哈尔滨”误触
 */
function findKeywordMatch(text, emotion, scene, kwList, scope) {
    const metaText = `${emotion || ''} ${scene || ''}`.trim();
    for (const kw of kwList) {
        if (metaText && metaText.toLowerCase().includes(kw.toLowerCase())) {
            return { matched: kw, posRatio: 0.12 };
        }
    }
    if (!text) return null;

    if (scope === 'emotion_only') {
        for (const kw of kwList) {
            const isPunct = /^[？?！!。…~～]+$/.test(kw);
            if (!isPunct) continue;
            const idx = text.indexOf(kw);
            if (idx >= 0) {
                return { matched: kw, posRatio: idx / Math.max(1, text.length) };
            }
        }
        return null;
    }

    for (const kw of kwList) {
        if (kw.length === 1 && /[\u4e00-\u9fa5]/.test(kw)) {
            const esc = escapeRegExp(kw);
            // 仅在独立成词、叠词或紧贴标点/波浪号/省略号时命中
            const re = new RegExp(`(?:^|[\\s，。！？…~～“”"「」\\(\\)（）])${esc}+(?=$|[\\s，。！？…~～“”"「」\\(\\)（）])|${esc}{2,}|${esc}[！!？?~～…]+`);
            const m = re.exec(text);
            if (m) {
                return { matched: m[0].trim() || kw, posRatio: m.index / Math.max(1, text.length) };
            }
        } else {
            const idx = text.toLowerCase().indexOf(kw.toLowerCase());
            if (idx >= 0) {
                return { matched: kw, posRatio: idx / Math.max(1, text.length) };
            }
        }
    }
    return null;
}

export const TextVfx = (function () {
    let layerEl = null;
    let enabled = false;
    let rules = [...DEFAULT_TEXT_RULES];
    const activePopups = [];
    const lastFiredAt = new Map();
    const scrollCooldownUntil = new Map();
    const audioTimers = new WeakMap();
    let beatSource = null;
    let activeBeatRules = [];
    let currentBeatAudio = null;
    let lastAudioBeatPopupAt = 0;

    const handleIncomingBeat = ({ source }) => {
        if (!enabled || !activeBeatRules.length) return;
        const recentAmbient = beatSource?.hasRecentAmbientBeat?.(900) === true;
        // 若环境音轨近期有真实鼓点/节奏，则优先跟随环境音轨；否则允许人声峰值兜底
        if (recentAmbient && source !== 'ambient') return;
        const now = Date.now();
        // 仅保留 80ms 极短防同帧双响保护，节奏间隔完全交给 SceneVfx 频段检测对齐
        if (now - lastAudioBeatPopupAt < 80) return;
        lastAudioBeatPopupAt = now;

        const picked = activeBeatRules[Math.floor(Math.random() * activeBeatRules.length)];
        if (!picked) return;
        spawnPopup({
            text: picked.text,
            styleId: picked.styleId,
            color: picked.color
        });
    };

    function setBeatSource(src) {
        if (beatSource && typeof beatSource.offAudioBeat === 'function') {
            beatSource.offAudioBeat(handleIncomingBeat);
        }
        beatSource = src || null;
        if (beatSource && typeof beatSource.onAudioBeat === 'function') {
            beatSource.onAudioBeat(handleIncomingBeat);
        }
    }

    function ensureLayer() {
        if (layerEl && document.body && document.body.contains(layerEl)) return layerEl;
        const existing = document.getElementById('breezetts2-text-vfx-layer');
        if (existing) {
            layerEl = existing;
            return layerEl;
        }
        if (typeof document === 'undefined' || !document.body) return null;
        layerEl = document.createElement('div');
        layerEl.id = 'breezetts2-text-vfx-layer';
        layerEl.setAttribute('aria-hidden', 'true');
        document.body.appendChild(layerEl);
        return layerEl;
    }

    function pickSafePosition(styleDef) {
        if (styleDef.fullViewport) {
            return { left: '0px', top: '0px', width: '100%', height: '100%', tilt: 0 };
        }
        if (styleDef.edgeBand) {
            const topBand = Math.random() < 0.5;
            return {
                left: '0px',
                top: topBand ? `${10 + Math.random() * 14}%` : `${74 + Math.random() * 14}%`,
                width: '100%',
                tilt: 0
            };
        }
        if (styleDef.id === 'comic_bold') {
            // 第二象限（左上）方向移动：优先从右侧或中下部外缘起步，留足向左上飞出空间
            const fromRight = Math.random() < 0.6;
            return {
                left: fromRight ? `${76 + Math.random() * 14}%` : `${38 + Math.random() * 44}%`,
                top: fromRight ? `${28 + Math.random() * 52}%` : `${74 + Math.random() * 12}%`,
                tilt: -8 + Math.round(Math.random() * 18)
            };
        }
        // 避开中心 40% 阅读区：落点取屏幕左右外侧或上下边角
        const zone = Math.floor(Math.random() * 4);
        let xPct, yPct;
        if (zone === 0) { // 左侧外缘
            xPct = 4 + Math.random() * 14;
            yPct = 18 + Math.random() * 62;
        } else if (zone === 1) { // 右侧外缘
            xPct = 76 + Math.random() * 14;
            yPct = 18 + Math.random() * 62;
        } else if (zone === 2) { // 上方边缘
            xPct = 15 + Math.random() * 68;
            yPct = 8 + Math.random() * 12;
        } else { // 下方边缘
            xPct = 15 + Math.random() * 68;
            yPct = 76 + Math.random() * 12;
        }
        const tilt = Math.round((Math.random() - 0.5) * 26);
        return { left: `${xPct}%`, top: `${yPct}%`, tilt };
    }

    function spawnPopup({ text, styleId, color }) {
        const layer = ensureLayer();
        if (!layer) return;
        const styleDef = TEXT_STYLES.find(s => s.id === styleId) || TEXT_STYLES[0];

        // 同屏最多保留 6 个（支持连发 3 次不被顶掉）
        while (activePopups.length >= 6) {
            const oldest = activePopups.shift();
            if (oldest?.timer) clearTimeout(oldest.timer);
            if (oldest?.el?.parentNode) oldest.el.parentNode.removeChild(oldest.el);
        }

        const box = document.createElement('div');
        box.className = `mv-tvfx-box${styleDef.fullViewport ? ' is-full' : ''}`;
        const pos = pickSafePosition(styleDef);
        box.style.left = pos.left;
        box.style.top = pos.top;
        if (pos.width) box.style.width = pos.width;
        if (pos.height) box.style.height = pos.height;
        if (pos.tilt) box.style.setProperty('--mv-tvfx-tilt', `${pos.tilt}deg`);
        layer.appendChild(box);

        let durationMs = 1400;
        try {
            const res = styleDef.render(box, text, { color, layer });
            if (res && typeof res.durationMs === 'number') durationMs = res.durationMs;
        } catch (e) {
            console.warn('[MoonVoice][TextVfx] render error:', e);
        }

        const entry = { el: box, timer: null };
        entry.timer = setTimeout(() => {
            const idx = activePopups.indexOf(entry);
            if (idx >= 0) activePopups.splice(idx, 1);
            if (box.parentNode) box.parentNode.removeChild(box);
        }, durationMs + 100);
        activePopups.push(entry);
    }

    function spawnBurst({ text, styleId, color, count = 1, intervalMs = 420 }) {
        const total = Math.max(1, Math.min(5, parseInt(count, 10) || 1));
        for (let i = 0; i < total; i++) {
            if (i === 0) {
                spawnPopup({ text, styleId, color });
            } else {
                setTimeout(() => {
                    spawnPopup({ text, styleId, color });
                }, i * intervalMs);
            }
        }
    }

    function cancelAudioTimers(audioEl) {
        const list = audioTimers.get(audioEl);
        if (list) {
            for (const t of list) clearTimeout(t);
            audioTimers.delete(audioEl);
        }
        if (!audioEl || currentBeatAudio === audioEl) {
            activeBeatRules = [];
            currentBeatAudio = null;
        }
    }

    function scheduleForPlayback(audioEl, { text = '', emotion = '', scene = '', ambientScene = '' } = {}) {
        activeBeatRules = [];
        currentBeatAudio = audioEl || null;
        if (!enabled) return;
        const now = Date.now();
        const matches = [];
        const beatMatches = [];
        const combinedScene = [scene, ambientScene].filter(Boolean).join(' ');
        for (const r of rules) {
            if (!r || r.enabled === false) continue;
            const kws = parseKeywords(r.keywords);
            if (!kws.length) continue;
            const hit = findKeywordMatch(text, emotion, combinedScene, kws, r.scope || 'both');
            if (!hit) continue;
            const dispText = ruleDisplay(r) || hit.matched;
            if (r.audioBeatSync) {
                beatMatches.push({
                    text: dispText,
                    styleId: r.styleId || 'comic_bold',
                    color: r.color || '#1c1e26'
                });
                continue;
            }
            const prev = lastFiredAt.get(r.id) || 0;
            if (now - prev < 1500) continue;
            lastFiredAt.set(r.id, now);
            matches.push({ rule: r, hit, dispText });
        }

        if (beatMatches.length) {
            activeBeatRules = beatMatches;
        }
        if (!matches.length && !beatMatches.length) return;

        const scheduleAll = (durSec) => {
            const old = audioTimers.get(audioEl);
            if (old) { for (const t of old) clearTimeout(t); }
            const durMs = Math.max(600, (durSec || Math.max(1.2, (text || '').length / 4.5)) * 1000);
            const timers = [];
            for (const { rule, hit, dispText } of matches) {
                const delayMs = Math.max(0, Math.min(durMs - 250, Math.round(hit.posRatio * durMs)));
                const t = setTimeout(() => {
                    if (audioEl && (audioEl.paused || audioEl.ended)) return;
                    const cnt = rule.clickCount ?? getDefaultClickCount(rule.styleId);
                    spawnBurst({
                        text: dispText,
                        styleId: rule.styleId || 'comic_bold',
                        color: rule.color || '#1c1e26',
                        count: cnt,
                        intervalMs: 450
                    });
                }, delayMs);
                timers.push(t);
            }
            audioTimers.set(audioEl, timers);
        };

        if (audioEl) {
            audioEl.addEventListener('pause', () => cancelAudioTimers(audioEl), { once: true });
            audioEl.addEventListener('ended', () => cancelAudioTimers(audioEl), { once: true });
            if (matches.length) {
                if (isFinite(audioEl.duration) && audioEl.duration > 0) {
                    scheduleAll(audioEl.duration);
                } else {
                    scheduleAll(0);
                    audioEl.addEventListener('loadedmetadata', () => {
                        if (!audioEl.paused && !audioEl.ended && isFinite(audioEl.duration) && audioEl.duration > 0) {
                            scheduleAll(audioEl.duration);
                        }
                    }, { once: true });
                }
            }
        } else {
            for (const { rule, dispText } of matches) {
                const cnt = rule.clickCount ?? getDefaultClickCount(rule.styleId);
                spawnBurst({
                    text: dispText,
                    styleId: rule.styleId || 'comic_bold',
                    color: rule.color || '#1c1e26',
                    count: cnt
                });
            }
        }
    }

    function getDefaultScrollCount(styleId) {
        return styleId === 'comic_burst' ? 3 : 1;
    }

    function getDefaultClickCount(styleId) {
        return (styleId === 'scatter_symbols' || styleId === 'ink_brush') ? 3 : 1;
    }

    function triggerFromScroll(quotedSegments = [], { cooldownAfterEndMs = 4000 } = {}) {
        if (!enabled || !Array.isArray(quotedSegments) || !quotedSegments.length) return;
        const now = Date.now();
        for (const seg of quotedSegments) {
            if (!seg) continue;
            for (const r of rules) {
                if (!r || r.enabled === false) continue;
                const kws = parseKeywords(r.keywords);
                if (!kws.length) continue;
                const hit = findKeywordMatch(seg, '', '', kws, r.scope || 'both');
                if (!hit) continue;
                const blockedUntil = scrollCooldownUntil.get(r.id) || 0;
                if (now < blockedUntil) continue;
                const cnt = Math.max(1, Math.min(5, parseInt(r.scrollCount ?? getDefaultScrollCount(r.styleId), 10) || 1));
                const intervalMs = 320;
                const animEndMs = now + (cnt - 1) * intervalMs + 1400;
                scrollCooldownUntil.set(r.id, animEndMs + cooldownAfterEndMs);
                lastFiredAt.set(r.id, now);
                spawnBurst({
                    text: ruleDisplay(r) || hit.matched,
                    styleId: r.styleId || 'comic_bold',
                    color: r.color || '#1c1e26',
                    count: cnt,
                    intervalMs
                });
                return;
            }
        }
    }

    function ruleDisplay(rule) {
        return (rule?.displayText && rule.displayText.trim()) ? rule.displayText.trim() : '';
    }

    function previewRule(rule) {
        if (!rule) return;
        const firstKw = parseKeywords(rule.keywords)[0] || '！';
        spawnPopup({
            text: (rule.displayText && rule.displayText.trim()) ? rule.displayText.trim() : firstKw,
            styleId: rule.styleId || 'comic_bold',
            color: rule.color || '#1c1e26'
        });
    }

    function configure(opts = {}) {
        if (typeof opts.enabled === 'boolean') enabled = opts.enabled;
        if (Array.isArray(opts.rules)) rules = opts.rules;
        if (Array.isArray(opts.customStyles)) {
            for (let i = TEXT_STYLES.length - 1; i >= 0; i--) {
                if (!TEXT_STYLES[i].isBuiltin) {
                    removeCustomTextStyleCss(TEXT_STYLES[i].id);
                    TEXT_STYLES.splice(i, 1);
                }
            }
            for (const rec of opts.customStyles) {
                if (!rec || !rec.code) continue;
                const res = compileCustomTextStyle(rec.code, { id: rec.id, label: rec.label });
                if (res.ok) {
                    if (res.def.css) upsertCustomTextStyleCss(res.def.id, res.def.css);
                    TEXT_STYLES.push(res.def);
                }
            }
        }
    }

    return {
        configure,
        setBeatSource,
        scheduleForPlayback,
        triggerFromScroll,
        previewRule,
        spawnPopup,
        spawnBurst,
        compileCustomTextStyle,
        listStyles: () => TEXT_STYLES.map(s => ({ id: s.id, label: s.label, isBuiltin: !!s.isBuiltin })),
        getAiPrompt: () => AI_TEXT_VFX_PROMPT,
        getDefaultRules: () => JSON.parse(JSON.stringify(DEFAULT_TEXT_RULES))
    };
})();
