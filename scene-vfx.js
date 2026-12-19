// Copyright (c) 2026 Thirteen-Moons & MoonVoice Contributors
// Licensed under AGPL-3.0; see LICENSE for full terms
// 独立原生场景视觉效果库（无第三方依赖，支持中心留白、停播 1 秒后平滑淡出、分类管理、-N档解析、分轨声画实时踩点、WebGL 流动光影与自定义视效包导入）
import { WebGLVfx } from './vfx-webgl.js';
import { getSharedAudioContext, resumeSharedAudioContext, connectAnalyserToMedia } from './audio-router.js';

const HOLD_BEFORE_FADE_MS = 1000;
const FADE_OUT_MS = 1200;

export const BASE_VFX_CATEGORIES = [
    { id: 'weather', label: '🌦 自然气象', protected: true },
    { id: 'light', label: '🕯 光影室内', protected: true },
    { id: 'mood', label: '💓 情绪张力', protected: true },
    { id: 'fantasy', label: '⚡ 奇幻瞬时', protected: true },
    { id: 'custom', label: '🧩 自定义', protected: true }
];

const AI_VFX_PROMPT = `请帮我为 SillyTavern 的「么有：月声 TTS」插件编写一个原生网页视觉特效，严格遵守以下格式和性能规范：

1. 只输出一段可直接粘贴导入的 JavaScript 对象字面量（不要 import/export，不要解释文字，不要引用任何第三方库）：
\`\`\`js
({
    id: "unique_effect_id", // 英文小写+下划线，全局唯一
    label: "特效中文名称",
    category: "custom",
    mode: "ambient", // "ambient" = 持续氛围（播完后保持1秒再淡出）；"impulse" = 瞬时闪光/冲击
    css: \`
        /* 可选：自定义 CSS，所有类名请以 .mv-custom-特效id 开头避免冲突 */
    \`,
    // 当 mode 为 "ambient" 时必须提供 mount(el, ctx)：
    mount(el, ctx) {
        // el 是已挂载到 #breezetts2-vfx-layer 的全屏容器（pointer-events: none）
        // ctx.tier 为 1~4 档位强度，ctx.intensityScale 为浓度倍率
        // 重要：屏幕中心约 40% 阅读区尽量保持通透/无遮挡（可用 radial-gradient 遮罩留白），保护文字清晰可读
        // 如使用 Canvas，请限制 window.devicePixelRatio <= 1.5，控制粒子上限，并在 cleanup 中取消 requestAnimationFrame
        return () => {
            // 必须返回清理函数：取消 rAF、移除事件、清空 el.innerHTML
        };
    }
    // 当 mode 为 "impulse" 时改为提供 trigger(layer, ctx)：
    // trigger(layer, ctx) { /* 向 layer 添加瞬时元素并在约 1 秒内自行移除 */ }
})
\`\`\`
2. 性能与安全要求：
   - 严禁发起网络请求、读写 cookie/localStorage 或操作聊天记录。
   - 动画优先使用 CSS transform / opacity 或轻量 Canvas 2D，保证手机端流畅低内存。`;

function canShake(ctx) {
    if (!ctx || !ctx.shakeEnabled) return false;
    try {
        if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            return false;
        }
    } catch (e) { /* 忽略 */ }
    return true;
}

function triggerMicroShake(intensity = 'light') {
    const target = document.getElementById('sheld') || document.getElementById('chat') || document.body;
    if (!target) return;
    const cls = intensity === 'strong'
        ? 'mv-vfx-shake-strong'
        : intensity === 'thump-strong'
            ? 'mv-vfx-thump-strong'
            : intensity === 'thump'
                ? 'mv-vfx-thump-light'
                : 'mv-vfx-shake-light';
    target.classList.remove('mv-vfx-shake-light', 'mv-vfx-shake-strong', 'mv-vfx-thump-light', 'mv-vfx-thump-strong');
    void target.offsetWidth;
    target.classList.add(cls);
    setTimeout(() => {
        target.classList.remove(cls);
    }, 520);
}

function triggerZoomPunch(layer, strong = false) {
    if (!layer) return;
    const cls = strong ? 'mv-vfx-zoom-punch-strong' : 'mv-vfx-zoom-punch';
    layer.classList.remove('mv-vfx-zoom-punch', 'mv-vfx-zoom-punch-strong');
    void layer.offsetWidth;
    layer.classList.add(cls);
    setTimeout(() => {
        layer.classList.remove(cls);
    }, 320);
}

function triggerChromaEdge(layer) {
    if (!layer) return;
    const el = document.createElement('div');
    el.className = 'mv-vfx-chroma-edge';
    layer.appendChild(el);
    setTimeout(() => {
        if (el.parentNode) el.parentNode.removeChild(el);
    }, 340);
}

let cachedMistUrl = null;
function getMistTextureDataUrl() {
    if (cachedMistUrl) return cachedMistUrl;
    if (typeof document === 'undefined') return '';
    try {
        const size = 256;
        const c = document.createElement('canvas');
        c.width = size;
        c.height = size;
        const g = c.getContext('2d');
        if (!g) return '';
        g.clearRect(0, 0, size, size);
        for (let i = 0; i < 42; i++) {
            const x = Math.random() * size;
            const y = Math.random() * size;
            const r = 24 + Math.random() * 54;
            const a = 0.032 + Math.random() * 0.058;
            for (const ox of [-size, 0, size]) {
                for (const oy of [-size, 0, size]) {
                    const cx = x + ox;
                    const cy = y + oy;
                    if (cx + r < 0 || cx - r > size || cy + r < 0 || cy - r > size) continue;
                    const grad = g.createRadialGradient(cx, cy, 0, cx, cy, r);
                    grad.addColorStop(0, `rgba(235, 242, 250, ${a})`);
                    grad.addColorStop(0.38, `rgba(230, 238, 248, ${a * 0.65})`);
                    grad.addColorStop(0.72, `rgba(225, 235, 245, ${a * 0.25})`);
                    grad.addColorStop(1, 'rgba(225, 235, 245, 0)');
                    g.fillStyle = grad;
                    g.beginPath();
                    g.arc(cx, cy, r, 0, Math.PI * 2);
                    g.fill();
                }
            }
        }
        cachedMistUrl = c.toDataURL('image/png');
        c.width = 0;
        c.height = 0;
        return cachedMistUrl;
    } catch (e) {
        return '';
    }
}

function createCanvasParticleEffect({ maxParticlesDesktop, maxParticlesMobile, createParticle, updateAndDraw }) {
    return {
        mount(el, ctx) {
            const canvas = document.createElement('canvas');
            canvas.className = 'mv-vfx-canvas';
            el.appendChild(canvas);

            const ctx2d = canvas.getContext('2d');
            if (!ctx2d) return () => {};

            let rafId = 0;
            let stopped = false;
            let width = 0;
            let height = 0;
            let particles = [];

            const resize = () => {
                const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
                width = window.innerWidth || document.documentElement.clientWidth || 800;
                height = window.innerHeight || document.documentElement.clientHeight || 600;
                canvas.width = Math.floor(width * dpr);
                canvas.height = Math.floor(height * dpr);
                canvas.style.width = `${width}px`;
                canvas.style.height = `${height}px`;
                ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);

                const targetCount = width <= 640 ? maxParticlesMobile : maxParticlesDesktop;
                while (particles.length < targetCount) {
                    particles.push(createParticle(width, height, true, ctx));
                }
                if (particles.length > targetCount) {
                    particles.length = targetCount;
                }
            };

            resize();
            window.addEventListener('resize', resize, { passive: true });

            let lastTime = performance.now();
            const tick = (now) => {
                if (stopped) return;
                const dt = Math.min((now - lastTime) / 1000, 0.05);
                lastTime = now;

                ctx2d.clearRect(0, 0, width, height);
                updateAndDraw(ctx2d, particles, width, height, dt, now, ctx);
                rafId = requestAnimationFrame(tick);
            };
            rafId = requestAnimationFrame(tick);

            return () => {
                stopped = true;
                if (rafId) cancelAnimationFrame(rafId);
                window.removeEventListener('resize', resize);
                ctx2d.clearRect(0, 0, width, height);
                canvas.width = 0;
                canvas.height = 0;
            };
        }
    };
}

function parseKeywords(str) {
    if (!str || typeof str !== 'string') return [];
    return str
        .split(/[、,，;；\n|]+/)
        .map(s => s.trim())
        .filter(Boolean);
}

function matchKeywordList(text, keywords, { minLen = 1 } = {}) {
    if (!text || !Array.isArray(keywords) || !keywords.length) return false;
    const lower = text.toLowerCase();
    return keywords.some(kw => {
        if (kw instanceof RegExp) return kw.test(text);
        const s = String(kw).trim().toLowerCase();
        if (!s || s.length < minLen) return false;
        return lower.includes(s);
    });
}

function parseSceneTier(text) {
    if (!text || typeof text !== 'string') return { cleanText: '', tier: 1 };
    let maxTier = 1;
    const cleanText = text.replace(/[-－_\s]*([1-9])\s*档/g, (_, num) => {
        const n = Math.min(4, Math.max(1, parseInt(num, 10) || 1));
        if (n > maxTier) maxTier = n;
        return '';
    }).trim();
    return { cleanText, tier: maxTier };
}

function edgeBiasedX(w) {
    return Math.random() < 0.72
        ? (Math.random() < 0.5 ? Math.random() * w * 0.26 : w * (0.74 + Math.random() * 0.26))
        : Math.random() * w;
}

/**
 * 通用不规则有机飞溅画布工具（可供自定义特效或素材包调用）
 */
function spawnOrganicLiquidSplatter(layer, { milky = false, tier = 2, intensityScale = 1 } = {}) {
    if (!layer || typeof document === 'undefined') return;
    const canvas = document.createElement('canvas');
    canvas.className = 'mv-vfx-canvas mv-vfx-splatter-canvas';
    layer.appendChild(canvas);
    const ctx2d = canvas.getContext('2d');
    if (!ctx2d) { canvas.remove(); return; }

    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = window.innerWidth || 800;
    const h = window.innerHeight || 600;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);

    const makeBlob = (tx, ty, baseR, isMist) => {
        const lobes = isMist ? 4 : (5 + Math.floor(Math.random() * 4));
        const pts = [];
        for (let i = 0; i < lobes * 2; i++) {
            const ang = (i / (lobes * 2)) * Math.PI * 2 + (Math.random() - 0.5) * 0.18;
            const r = baseR * (i % 2 === 0 ? (0.85 + Math.random() * 0.65) : (0.55 + Math.random() * 0.25));
            pts.push({ ang, r });
        }
        return {
            sx: w * (0.45 + Math.random() * 0.1),
            sy: h * 0.96,
            tx,
            ty,
            x: tx,
            y: ty,
            r: baseR,
            pts,
            dripLen: 0,
            dripSpeed: isMist ? 0 : (14 + Math.random() * 26),
            maxDrip: isMist ? 0 : (24 + Math.random() * 68),
            isMist,
            alpha: (isMist ? 0.45 : 0.78) * Math.min(1.2, intensityScale)
        };
    };

    const blobs = [];
    const mainCount = Math.min(10, Math.round((3 + tier * 2) * Math.max(0.7, intensityScale)));
    for (let i = 0; i < mainCount; i++) {
        const onLeft = Math.random() < 0.5;
        const tx = onLeft ? (18 + Math.random() * (w * 0.21)) : (w * 0.79 + Math.random() * (w * 0.21 - 18));
        const ty = h * (0.12 + Math.random() * 0.72);
        blobs.push(makeBlob(tx, ty, 12 + Math.random() * 18, false));
    }
    const mistCount = Math.min(28, mainCount * 3);
    for (let i = 0; i < mistCount; i++) {
        const onLeft = Math.random() < 0.5;
        const tx = onLeft ? (8 + Math.random() * (w * 0.26)) : (w * 0.74 + Math.random() * (w * 0.26 - 8));
        const ty = h * (0.06 + Math.random() * 0.84);
        blobs.push(makeBlob(tx, ty, 2.5 + Math.random() * 5.5, true));
    }

    const start = performance.now();
    const totalMs = 1950;

    const drawBlob = (b, stretch, globalAlpha) => {
        ctx2d.save();
        ctx2d.translate(b.x, b.y);
        if (stretch > 1.01) {
            const ang = Math.atan2(b.ty - b.sy, b.tx - b.sx);
            ctx2d.rotate(ang);
            ctx2d.scale(stretch, 1 / Math.sqrt(stretch));
            ctx2d.rotate(-ang);
        }
        ctx2d.beginPath();
        const pts = b.pts;
        for (let i = 0; i < pts.length; i++) {
            const cur = pts[i];
            const nxt = pts[(i + 1) % pts.length];
            const x1 = Math.cos(cur.ang) * cur.r;
            const y1 = Math.sin(cur.ang) * cur.r;
            const x2 = Math.cos(nxt.ang) * nxt.r;
            const y2 = Math.sin(nxt.ang) * nxt.r;
            const mx = (x1 + x2) * 0.5;
            const my = (y1 + y2) * 0.5;
            if (i === 0) ctx2d.moveTo(mx, my);
            ctx2d.quadraticCurveTo(x1, y1, mx, my);
        }
        ctx2d.closePath();

        const grad = ctx2d.createRadialGradient(-b.r * 0.25, -b.r * 0.25, b.r * 0.1, 0, 0, b.r * 1.45);
        if (milky) {
            grad.addColorStop(0, `rgba(255, 254, 252, ${b.alpha * globalAlpha})`);
            grad.addColorStop(0.65, `rgba(246, 242, 248, ${b.alpha * 0.82 * globalAlpha})`);
            grad.addColorStop(1, `rgba(225, 220, 232, ${b.alpha * 0.35 * globalAlpha})`);
        } else {
            grad.addColorStop(0, `rgba(255, 255, 255, ${b.alpha * 0.85 * globalAlpha})`);
            grad.addColorStop(0.7, `rgba(210, 235, 255, ${b.alpha * 0.45 * globalAlpha})`);
            grad.addColorStop(1, `rgba(180, 215, 245, ${b.alpha * 0.15 * globalAlpha})`);
        }
        ctx2d.fillStyle = grad;
        ctx2d.fill();

        if (!b.isMist) {
            ctx2d.strokeStyle = milky
                ? `rgba(185, 178, 196, ${0.24 * globalAlpha})`
                : `rgba(140, 185, 220, ${0.22 * globalAlpha})`;
            ctx2d.lineWidth = 0.9;
            ctx2d.stroke();
            ctx2d.fillStyle = `rgba(255, 255, 255, ${0.85 * globalAlpha})`;
            ctx2d.beginPath();
            ctx2d.arc(-b.r * 0.28, -b.r * 0.28, Math.max(1.4, b.r * 0.18), 0, Math.PI * 2);
            ctx2d.fill();
        }
        ctx2d.restore();

        if (b.dripLen > 2) {
            ctx2d.save();
            const dGrad = ctx2d.createLinearGradient(b.x, b.y, b.x, b.y + b.dripLen);
            const col = milky ? '252, 248, 252' : '220, 240, 255';
            dGrad.addColorStop(0, `rgba(${col}, ${b.alpha * 0.65 * globalAlpha})`);
            dGrad.addColorStop(1, `rgba(${col}, 0)`);
            ctx2d.strokeStyle = dGrad;
            ctx2d.lineWidth = Math.max(1.8, b.r * 0.26);
            ctx2d.lineCap = 'round';
            ctx2d.beginPath();
            ctx2d.moveTo(b.x, b.y + b.r * 0.4);
            ctx2d.quadraticCurveTo(b.x + 2, b.y + b.dripLen * 0.5, b.x, b.y + b.dripLen);
            ctx2d.stroke();
            ctx2d.restore();
        }
    };

    let last = start;
    const tick = (now) => {
        const elapsed = now - start;
        const dt = Math.min((now - last) / 1000, 0.05);
        last = now;
        if (elapsed >= totalMs) {
            canvas.width = 0;
            canvas.height = 0;
            canvas.remove();
            return;
        }
        ctx2d.clearRect(0, 0, w, h);
        const sprayT = Math.min(1, elapsed / 170);
        const easeOut = 1 - Math.pow(1 - sprayT, 3);
        const fadeOut = elapsed > 1050 ? Math.max(0, 1 - (elapsed - 1050) / (totalMs - 1050)) : 1;

        for (let i = 0; i < blobs.length; i++) {
            const b = blobs[i];
            if (sprayT < 1) {
                b.x = b.sx + (b.tx - b.sx) * easeOut;
                b.y = b.sy + (b.ty - b.sy) * easeOut;
                drawBlob(b, 1 + (1 - sprayT) * 1.4, fadeOut);
            } else {
                b.x = b.tx;
                b.y = b.ty;
                if (b.dripLen < b.maxDrip) {
                    b.dripLen += b.dripSpeed * dt;
                    b.y += b.dripSpeed * 0.14 * dt;
                    b.tx = b.x;
                    b.ty = b.y;
                }
                drawBlob(b, 1, fadeOut);
            }
        }
        requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
}

function createBokehLayer(colorRgb, countDesktop = 14) {
    return createCanvasParticleEffect({
        maxParticlesDesktop: countDesktop,
        maxParticlesMobile: Math.max(8, Math.floor(countDesktop * 0.65)),
        createParticle(w, h) {
            return {
                x: edgeBiasedX(w),
                y: Math.random() * h,
                r: 18 + Math.random() * 38,
                vx: (Math.random() - 0.5) * 10,
                vy: -(4 + Math.random() * 10),
                phase: Math.random() * Math.PI * 2,
                freq: 0.45 + Math.random() * 0.65,
                maxAlpha: 0.08 + Math.random() * 0.12
            };
        },
        updateAndDraw(ctx2d, particles, w, h, dt, now) {
            const t = now / 1000;
            for (let i = 0; i < particles.length; i++) {
                const p = particles[i];
                p.x += p.vx * dt;
                p.y += p.vy * dt;
                if (p.y < -p.r * 2) { p.y = h + p.r; p.x = edgeBiasedX(w); }
                const a = p.maxAlpha * (0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * p.freq + p.phase)));
                const grad = ctx2d.createRadialGradient(p.x, p.y, p.r * 0.35, p.x, p.y, p.r);
                grad.addColorStop(0, `rgba(${colorRgb}, ${a * 0.65})`);
                grad.addColorStop(0.78, `rgba(${colorRgb}, ${a})`);
                grad.addColorStop(1, `rgba(${colorRgb}, 0)`);
                ctx2d.fillStyle = grad;
                ctx2d.beginPath();
                ctx2d.arc(p.x, p.y, p.r, 0, Math.PI * 2);
                ctx2d.fill();
            }
        }
    });
}

const BUILTIN_EFFECTS = [
    // ==================== 1. 自然气象 (weather) ====================
    {
        id: 'fog',
        label: '起雾（中心留白）',
        category: 'weather',
        mode: 'ambient',
        type: 'css',
        isBuiltin: true,
        defaultKeywords: '起雾、雾、迷雾、浓雾、晨雾、薄雾、fog、mist、haze',
        webgl: { mode: 0, colorA: [0.88, 0.92, 0.96], colorB: [0.78, 0.84, 0.91] },
        mount(el) {
            el.classList.add('mv-vfx-fog');
            const mistUrl = getMistTextureDataUrl();
            const bgImg = mistUrl ? `background-image: url(${mistUrl});` : '';
            el.innerHTML = `
                <div class="mv-vfx-fog-layer mv-vfx-fog-layer--1"></div>
                <div class="mv-vfx-fog-layer mv-vfx-fog-layer--2" style="${bgImg}"></div>
                <div class="mv-vfx-fog-layer mv-vfx-fog-layer--3" style="${bgImg}"></div>
            `;
            return () => { el.innerHTML = ''; };
        }
    },
    {
        id: 'rain',
        label: '下雨（含边缘水花）',
        category: 'weather',
        mode: 'ambient',
        type: 'canvas',
        isBuiltin: true,
        defaultKeywords: '下雨、雨声、暴雨、细雨、阵雨、大雨、小雨、rain、drizzle、storm',
        ...(() => {
            const splashes = [];
            const rainCanvas = createCanvasParticleEffect({
                maxParticlesDesktop: 88,
                maxParticlesMobile: 48,
                createParticle(w, h, randomY) {
                    const depth = 0.4 + Math.random() * 0.85;
                    return {
                        x: Math.random() * (w + 120) - 60,
                        y: randomY ? Math.random() * h : -20 - Math.random() * 80,
                        len: (10 + Math.random() * 14) * depth,
                        speed: (440 + Math.random() * 320) * (0.7 + depth * 0.4),
                        alpha: (0.1 + Math.random() * 0.2) * depth,
                        width: (0.6 + Math.random() * 0.6) * depth
                    };
                },
                updateAndDraw(ctx2d, particles, w, h, dt) {
                    ctx2d.lineCap = 'round';
                    for (let i = 0; i < particles.length; i++) {
                        const p = particles[i];
                        p.x -= p.speed * 0.16 * dt;
                        p.y += p.speed * dt;
                        if (p.y > h + 20 || p.x < -80) {
                            if (p.y > h && splashes.length < 14 && (p.x < w * 0.3 || p.x > w * 0.7)) {
                                splashes.push({ x: p.x, y: h - 4 - Math.random() * 24, r: 2, life: 1 });
                            }
                            p.x = Math.random() * (w + 140) - 40;
                            p.y = -20 - Math.random() * 60;
                        }
                        ctx2d.strokeStyle = `rgba(195, 220, 245, ${p.alpha})`;
                        ctx2d.lineWidth = p.width;
                        ctx2d.beginPath();
                        ctx2d.moveTo(p.x, p.y);
                        ctx2d.lineTo(p.x - p.len * 0.16, p.y + p.len);
                        ctx2d.stroke();
                    }
                    for (let i = splashes.length - 1; i >= 0; i--) {
                        const s = splashes[i];
                        s.r += 34 * dt;
                        s.life -= 2.4 * dt;
                        if (s.life <= 0) {
                            splashes.splice(i, 1);
                            continue;
                        }
                        ctx2d.strokeStyle = `rgba(210, 232, 255, ${s.life * 0.22})`;
                        ctx2d.lineWidth = 1;
                        ctx2d.beginPath();
                        ctx2d.ellipse(s.x, s.y, s.r, s.r * 0.35, 0, 0, Math.PI * 2);
                        ctx2d.stroke();
                    }
                }
            });
            return {
                mount(el, ctx) {
                    splashes.length = 0;
                    el.classList.add('mv-vfx-rain');
                    const vignette = document.createElement('div');
                    vignette.className = 'mv-vfx-rain-vignette';
                    el.appendChild(vignette);
                    const cleanupCanvas = rainCanvas.mount(el, ctx);
                    return () => {
                        splashes.length = 0;
                        cleanupCanvas();
                        el.innerHTML = '';
                    };
                }
            };
        })()
    },
    {
        id: 'snow',
        label: '下雪',
        category: 'weather',
        mode: 'ambient',
        type: 'canvas',
        isBuiltin: true,
        defaultKeywords: '下雪、飞雪、大雪、小雪、暴雪、飘雪、雪夜、snow、blizzard',
        ...(() => {
            const snowCanvas = createCanvasParticleEffect({
                maxParticlesDesktop: 64,
                maxParticlesMobile: 36,
                createParticle(w, h, randomY) {
                    return {
                        x: Math.random() * w,
                        y: randomY ? Math.random() * h : -10 - Math.random() * 40,
                        r: 1.4 + Math.random() * 2.8,
                        speedY: 28 + Math.random() * 42,
                        swayAmp: 10 + Math.random() * 18,
                        swayFreq: 0.6 + Math.random() * 1.1,
                        phase: Math.random() * Math.PI * 2,
                        alpha: 0.28 + Math.random() * 0.45
                    };
                },
                updateAndDraw(ctx2d, particles, w, h, dt, now) {
                    const t = now / 1000;
                    for (let i = 0; i < particles.length; i++) {
                        const p = particles[i];
                        p.y += p.speedY * dt;
                        const drawX = p.x + Math.sin(t * p.swayFreq + p.phase) * p.swayAmp;
                        if (p.y > h + 15) {
                            p.y = -12;
                            p.x = Math.random() * w;
                        }
                        ctx2d.fillStyle = `rgba(245, 250, 255, ${p.alpha})`;
                        ctx2d.beginPath();
                        ctx2d.arc(drawX, p.y, p.r, 0, Math.PI * 2);
                        ctx2d.fill();
                    }
                }
            });
            return {
                mount(el, ctx) {
                    el.classList.add('mv-vfx-snow');
                    const cleanupCanvas = snowCanvas.mount(el, ctx);
                    return () => {
                        cleanupCanvas();
                        el.innerHTML = '';
                    };
                }
            };
        })()
    },
    {
        id: 'sakura',
        label: '樱花 / 3D翻滚花瓣',
        category: 'weather',
        mode: 'ambient',
        type: 'canvas',
        isBuiltin: true,
        defaultKeywords: '樱花、落樱、花瓣、飞花、桃花、sakura、petal',
        ...createCanvasParticleEffect({
            maxParticlesDesktop: 28,
            maxParticlesMobile: 16,
            createParticle(w, h, randomY) {
                return {
                    x: Math.random() * (w + 80),
                    y: randomY ? Math.random() * h : -20,
                    size: 5 + Math.random() * 4.5,
                    speedY: 32 + Math.random() * 32,
                    speedX: -(18 + Math.random() * 24),
                    rot: Math.random() * Math.PI * 2,
                    rotSpeed: (Math.random() - 0.5) * 2.2,
                    tilt: Math.random() * Math.PI * 2,
                    tiltSpeed: 1.5 + Math.random() * 2.2,
                    phase: Math.random() * Math.PI * 2,
                    alpha: 0.46 + Math.random() * 0.34
                };
            },
            updateAndDraw(ctx2d, particles, w, h, dt, now) {
                const t = now / 1000;
                for (let i = 0; i < particles.length; i++) {
                    const p = particles[i];
                    p.x += (p.speedX + Math.sin(t * 1.4 + p.phase) * 15) * dt;
                    p.y += p.speedY * dt;
                    p.rot += p.rotSpeed * dt;
                    p.tilt += p.tiltSpeed * dt;
                    if (p.y > h + 20 || p.x < -30) {
                        p.x = Math.random() * (w + 100);
                        p.y = -18;
                    }
                    const scaleY = 0.35 + 0.65 * Math.abs(Math.cos(p.tilt));
                    const s = p.size;
                    ctx2d.save();
                    ctx2d.translate(p.x, p.y);
                    ctx2d.rotate(p.rot);
                    ctx2d.scale(1, scaleY);
                    ctx2d.fillStyle = `rgba(255, 188, 210, ${p.alpha})`;
                    ctx2d.beginPath();
                    ctx2d.moveTo(0, -s * 0.45);
                    ctx2d.bezierCurveTo(s * 0.9, -s * 1.05, s * 1.15, s * 0.35, 0, s * 0.95);
                    ctx2d.bezierCurveTo(-s * 1.15, s * 0.35, -s * 0.9, -s * 1.05, 0, -s * 0.45);
                    ctx2d.fill();
                    ctx2d.restore();
                }
            }
        })
    },
    {
        id: 'wind_leaves',
        label: '落叶 / 起风',
        category: 'weather',
        mode: 'ambient',
        type: 'canvas',
        isBuiltin: true,
        defaultKeywords: '落叶、秋风、起风、枯叶、树叶、森林_起风、wind、leaves、autumn',
        ...createCanvasParticleEffect({
            maxParticlesDesktop: 18,
            maxParticlesMobile: 11,
            createParticle(w, h, randomY) {
                const colors = ['214, 154, 72', '188, 122, 62', '150, 172, 92'];
                return {
                    x: randomY ? Math.random() * w : w + 20,
                    y: randomY ? Math.random() * h : Math.random() * h * 0.7,
                    size: 6 + Math.random() * 5,
                    speedX: -(68 + Math.random() * 65),
                    speedY: 22 + Math.random() * 28,
                    rot: Math.random() * Math.PI * 2,
                    rotSpeed: (Math.random() - 0.5) * 3,
                    tilt: Math.random() * Math.PI * 2,
                    tiltSpeed: 1.8 + Math.random() * 2.2,
                    phase: Math.random() * Math.PI * 2,
                    color: colors[Math.floor(Math.random() * colors.length)],
                    alpha: 0.48 + Math.random() * 0.3
                };
            },
            updateAndDraw(ctx2d, particles, w, h, dt, now) {
                const t = now / 1000;
                for (let i = 0; i < particles.length; i++) {
                    const p = particles[i];
                    p.x += p.speedX * dt;
                    p.y += (p.speedY + Math.sin(t * 2 + p.phase) * 16) * dt;
                    p.rot += p.rotSpeed * dt;
                    p.tilt += p.tiltSpeed * dt;
                    if (p.x < -30 || p.y > h + 30) {
                        p.x = w + 20 + Math.random() * 60;
                        p.y = Math.random() * h * 0.65;
                    }
                    const s = p.size;
                    ctx2d.save();
                    ctx2d.translate(p.x, p.y);
                    ctx2d.rotate(p.rot);
                    ctx2d.scale(1, 0.35 + 0.65 * Math.abs(Math.cos(p.tilt)));
                    ctx2d.fillStyle = `rgba(${p.color}, ${p.alpha})`;
                    ctx2d.beginPath();
                    ctx2d.moveTo(-s, 0);
                    ctx2d.quadraticCurveTo(0, -s * 0.75, s, 0);
                    ctx2d.quadraticCurveTo(0, s * 0.75, -s, 0);
                    ctx2d.fill();
                    ctx2d.restore();
                }
            }
        })
    },
    {
        id: 'fireflies',
        label: '萤火虫 / 夏夜微光',
        category: 'weather',
        mode: 'ambient',
        type: 'canvas',
        isBuiltin: true,
        defaultKeywords: '萤火虫、夏夜、乡村_傍晚、林间夜晚、firefly、fireflies',
        ...createCanvasParticleEffect({
            maxParticlesDesktop: 22,
            maxParticlesMobile: 14,
            createParticle(w, h) {
                return {
                    x: edgeBiasedX(w),
                    y: Math.random() * h,
                    r: 1.6 + Math.random() * 2.2,
                    vx: (Math.random() - 0.5) * 16,
                    vy: (Math.random() - 0.5) * 14,
                    phase: Math.random() * Math.PI * 2,
                    freq: 1.2 + Math.random() * 1.8
                };
            },
            updateAndDraw(ctx2d, particles, w, h, dt, now) {
                const t = now / 1000;
                for (let i = 0; i < particles.length; i++) {
                    const p = particles[i];
                    p.x += p.vx * dt;
                    p.y += p.vy * dt;
                    if (p.x < -10 || p.x > w + 10) p.vx *= -1;
                    if (p.y < -10 || p.y > h + 10) p.vy *= -1;
                    const glow = 0.25 + 0.65 * (0.5 + 0.5 * Math.sin(t * p.freq + p.phase));
                    const grad = ctx2d.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r * 4);
                    grad.addColorStop(0, `rgba(225, 255, 145, ${glow})`);
                    grad.addColorStop(1, 'rgba(180, 240, 100, 0)');
                    ctx2d.fillStyle = grad;
                    ctx2d.beginPath();
                    ctx2d.arc(p.x, p.y, p.r * 4, 0, Math.PI * 2);
                    ctx2d.fill();
                }
            }
        })
    },
    {
        id: 'caustics',
        label: '水波焦散光斑',
        category: 'weather',
        mode: 'ambient',
        type: 'css',
        isBuiltin: true,
        defaultKeywords: '海浪、沙滩_海浪、瀑布、水下、温泉、泳池、湖畔、ocean、water、underwater',
        webgl: { mode: 1, colorA: [0.42, 0.88, 0.98], colorB: [0.75, 0.96, 1.0] },
        mount(el) {
            el.classList.add('mv-vfx-caustics');
            el.innerHTML = `
                <div class="mv-vfx-caustics-layer mv-vfx-caustics-layer--1"></div>
                <div class="mv-vfx-caustics-layer mv-vfx-caustics-layer--2"></div>
            `;
            return () => { el.innerHTML = ''; };
        }
    },

    // ==================== 2. 光影室内 (light) ====================
    {
        id: 'tyndall',
        label: '丁达尔光 / 阳光洒射',
        category: 'light',
        mode: 'ambient',
        type: 'css',
        isBuiltin: true,
        defaultKeywords: '阳光、晨光、日光、丁达尔、光束、洒射、晴朗、清晨、sunlight、sunbeam、tyndall',
        webgl: { mode: 2, colorA: [1.0, 0.92, 0.75], colorB: [1.0, 0.85, 0.62] },
        mount(el) {
            el.classList.add('mv-vfx-tyndall');
            el.innerHTML = `
                <div class="mv-vfx-beam mv-vfx-beam--1"></div>
                <div class="mv-vfx-beam mv-vfx-beam--2"></div>
                <div class="mv-vfx-beam mv-vfx-beam--3"></div>
            `;
            return () => { el.innerHTML = ''; };
        }
    },
    {
        id: 'sunset',
        label: '夕阳余晖 / 黄昏',
        category: 'light',
        mode: 'ambient',
        type: 'css',
        isBuiltin: true,
        defaultKeywords: '夕阳、黄昏、傍晚、日落、余晖、晚霞、sunset、dusk',
        webgl: { mode: 3, colorA: [1.0, 0.58, 0.28], colorB: [0.96, 0.44, 0.54] },
        ...(() => {
            const bokeh = createBokehLayer('255, 195, 130', 12);
            return {
                mount(el, ctx) {
                    el.classList.add('mv-vfx-sunset');
                    if (!ctx?.usingWebGL) {
                        const glow = document.createElement('div');
                        glow.className = 'mv-vfx-sunset-glow';
                        el.appendChild(glow);
                    }
                    const cleanupBokeh = bokeh.mount(el, ctx);
                    return () => { cleanupBokeh(); el.innerHTML = ''; };
                }
            };
        })()
    },
    {
        id: 'dust_motes',
        label: '书房微尘 / 悬浮光粒',
        category: 'light',
        mode: 'ambient',
        type: 'canvas',
        isBuiltin: true,
        defaultKeywords: '微尘、灰尘、书房、午后、旧屋、尘埃、dust',
        ...createCanvasParticleEffect({
            maxParticlesDesktop: 32,
            maxParticlesMobile: 18,
            createParticle(w, h) {
                return {
                    x: Math.random() * w,
                    y: Math.random() * h,
                    r: 0.8 + Math.random() * 1.4,
                    vx: (Math.random() - 0.5) * 8,
                    vy: -(3 + Math.random() * 7),
                    phase: Math.random() * Math.PI * 2,
                    alpha: 0.2 + Math.random() * 0.32
                };
            },
            updateAndDraw(ctx2d, particles, w, h, dt, now) {
                const t = now / 1000;
                for (let i = 0; i < particles.length; i++) {
                    const p = particles[i];
                    p.x += (p.vx + Math.sin(t * 0.8 + p.phase) * 4) * dt;
                    p.y += p.vy * dt;
                    if (p.y < -10) p.y = h + 10;
                    if (p.x < -10) p.x = w + 10;
                    if (p.x > w + 10) p.x = -10;
                    ctx2d.fillStyle = `rgba(255, 236, 185, ${p.alpha})`;
                    ctx2d.beginPath();
                    ctx2d.arc(p.x, p.y, p.r, 0, Math.PI * 2);
                    ctx2d.fill();
                }
            }
        })
    },
    {
        id: 'candlelight',
        label: '烛火 / 壁炉摇曳',
        category: 'light',
        mode: 'ambient',
        type: 'css',
        isBuiltin: true,
        defaultKeywords: '烛火、蜡烛、壁炉、篝火、火光、暖炉、candle、fireplace',
        webgl: { mode: 3, colorA: [1.0, 0.55, 0.18], colorB: [1.0, 0.36, 0.12] },
        mount(el, ctx) {
            el.classList.add('mv-vfx-candle');
            if (!ctx?.usingWebGL) {
                el.innerHTML = '<div class="mv-vfx-candle-glow"></div>';
            }
            return () => { el.innerHTML = ''; };
        }
    },
    {
        id: 'window_rain',
        label: '窗玻璃水汽 / 拟态水痕擦雾',
        category: 'light',
        mode: 'ambient',
        type: 'canvas',
        isBuiltin: true,
        defaultKeywords: '雨声_室内、车窗、玻璃水汽、窗边、浴室、蒸汽、window、steam',
        mount(el) {
            el.classList.add('mv-vfx-window-rain');
            const mistCanvas = document.createElement('canvas');
            mistCanvas.className = 'mv-vfx-canvas';
            const dropCanvas = document.createElement('canvas');
            dropCanvas.className = 'mv-vfx-canvas';
            el.appendChild(mistCanvas);
            el.appendChild(dropCanvas);

            const mCtx = mistCanvas.getContext('2d');
            const dCtx = dropCanvas.getContext('2d');
            if (!mCtx || !dCtx) return () => {};

            let w = 0, h = 0, rafId = 0, stopped = false;
            const drops = [];
            const makeDrop = (randomY) => {
                const left = Math.random() < 0.5;
                return {
                    x: left ? (12 + Math.random() * w * 0.22) : (w * 0.78 + Math.random() * (w * 0.22 - 12)),
                    y: randomY ? Math.random() * h : -10,
                    r: 2.2 + Math.random() * 2.4,
                    speed: 14 + Math.random() * 34,
                    slipTimer: Math.random() * 2,
                    drift: (Math.random() - 0.5) * 14
                };
            };

            const paintEdgeMist = (alpha) => {
                const grad = mCtx.createRadialGradient(w * 0.5, h * 0.5, Math.min(w, h) * 0.28, w * 0.5, h * 0.5, Math.max(w, h) * 0.75);
                grad.addColorStop(0, 'rgba(215, 230, 245, 0)');
                grad.addColorStop(0.55, `rgba(215, 230, 245, ${alpha * 0.4})`);
                grad.addColorStop(1, `rgba(210, 226, 242, ${alpha})`);
                mCtx.fillStyle = grad;
                mCtx.fillRect(0, 0, w, h);
            };

            const resize = () => {
                const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
                w = window.innerWidth || 800;
                h = window.innerHeight || 600;
                for (const c of [mistCanvas, dropCanvas]) {
                    c.width = Math.floor(w * dpr);
                    c.height = Math.floor(h * dpr);
                    c.style.width = `${w}px`;
                    c.style.height = `${h}px`;
                }
                mCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
                dCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
                paintEdgeMist(0.22);
                const count = w <= 640 ? 10 : 16;
                while (drops.length < count) drops.push(makeDrop(true));
                if (drops.length > count) drops.length = count;
            };
            resize();
            window.addEventListener('resize', resize, { passive: true });

            let lastTime = performance.now();
            let refogAcc = 0;
            const tick = (now) => {
                if (stopped) return;
                const dt = Math.min((now - lastTime) / 1000, 0.05);
                lastTime = now;

                refogAcc += dt;
                if (refogAcc > 0.25) {
                    refogAcc = 0;
                    paintEdgeMist(0.014);
                }

                dCtx.clearRect(0, 0, w, h);
                for (let i = 0; i < drops.length; i++) {
                    const p = drops[i];
                    p.slipTimer += dt;
                    const slipBoost = Math.sin(p.slipTimer * 3.1) > 0.35 ? 2.2 : 0.28;
                    const dy = p.speed * slipBoost * dt;
                    const dx = Math.sin(p.slipTimer * 4.5) * p.drift * dt;
                    p.x += dx;
                    p.y += dy;
                    if (p.y > h + 20) {
                        Object.assign(p, makeDrop(false));
                    }

                    mCtx.save();
                    mCtx.globalCompositeOperation = 'destination-out';
                    mCtx.fillStyle = 'rgba(0, 0, 0, 0.85)';
                    mCtx.beginPath();
                    mCtx.arc(p.x, p.y, p.r * 1.15, 0, Math.PI * 2);
                    mCtx.fill();
                    mCtx.restore();

                    dCtx.fillStyle = 'rgba(215, 236, 252, 0.38)';
                    dCtx.strokeStyle = 'rgba(90, 130, 165, 0.25)';
                    dCtx.lineWidth = 0.8;
                    dCtx.beginPath();
                    dCtx.ellipse(p.x, p.y, p.r * 0.85, p.r * 1.15, 0, 0, Math.PI * 2);
                    dCtx.fill();
                    dCtx.stroke();

                    dCtx.fillStyle = 'rgba(255, 255, 255, 0.72)';
                    dCtx.beginPath();
                    dCtx.arc(p.x - p.r * 0.25, p.y - p.r * 0.35, p.r * 0.28, 0, Math.PI * 2);
                    dCtx.fill();
                }
                rafId = requestAnimationFrame(tick);
            };
            rafId = requestAnimationFrame(tick);

            return () => {
                stopped = true;
                if (rafId) cancelAnimationFrame(rafId);
                window.removeEventListener('resize', resize);
                mistCanvas.width = 0;
                dropCanvas.width = 0;
                el.innerHTML = '';
            };
        }
    },
    {
        id: 'night_vignette',
        label: '深夜聚光暗角',
        category: 'light',
        mode: 'ambient',
        type: 'css',
        isBuiltin: true,
        defaultKeywords: '深夜、午夜、黑夜、停电、密室、独白、midnight、darkness',
        mount(el) {
            el.classList.add('mv-vfx-night');
            el.innerHTML = '<div class="mv-vfx-night-vignette"></div>';
            return () => { el.innerHTML = ''; };
        }
    },

    // ==================== 3. 情绪张力 (mood) ====================
    {
        id: 'blush_haze',
        label: '微醺 / 暧昧粉晕',
        category: 'mood',
        mode: 'ambient',
        type: 'css',
        isBuiltin: true,
        defaultKeywords: '暧昧、微醺、心动、耳语、脸红、温柔贴近、浪漫、romance、blush',
        webgl: { mode: 4, colorA: [1.0, 0.52, 0.68], colorB: [0.95, 0.4, 0.58] },
        ...(() => {
            const bokeh = createBokehLayer('255, 165, 195', 14);
            return {
                mount(el, ctx) {
                    el.classList.add('mv-vfx-blush');
                    if (!ctx?.usingWebGL) {
                        const ring = document.createElement('div');
                        ring.className = 'mv-vfx-blush-ring';
                        el.appendChild(ring);
                    }
                    const cleanupBokeh = bokeh.mount(el, ctx);
                    return () => { cleanupBokeh(); el.innerHTML = ''; };
                }
            };
        })()
    },
    {
        id: 'intense_red',
        label: '激烈 / 危险边缘微红',
        category: 'mood',
        mode: 'ambient',
        type: 'css',
        isBuiltin: true,
        defaultKeywords: '重伤、危险、警报、激烈、流血、intense、danger',
        webgl: { mode: 5, colorA: [0.78, 0.08, 0.16], colorB: [0.55, 0.03, 0.1] },
        mount(el, ctx) {
            el.classList.add('mv-vfx-intense-red');
            if (!ctx?.usingWebGL) {
                el.innerHTML = '<div class="mv-vfx-intense-red-ring"></div>';
            }
            if (ctx && /撞击|重伤|撕裂|danger|crash/i.test(ctx.sceneName || '') && canShake(ctx)) {
                triggerMicroShake('light');
            }
            return () => { el.innerHTML = ''; };
        }
    },
    {
        id: 'heartbeat',
        label: '心跳双连拍（支持声画同步）',
        category: 'mood',
        mode: 'ambient',
        type: 'css',
        isBuiltin: true,
        defaultKeywords: '心跳、屏息、紧张、对峙、慌乱、脉搏、heartbeat、nervous',
        mount(el, ctx) {
            el.classList.add('mv-vfx-heartbeat');
            const tier = Math.min(3, Math.max(1, ctx?.tier || 1));
            const periodMs = tier >= 3 ? 950 : tier === 2 ? 1250 : 1600;
            el.innerHTML = `<div class="mv-vfx-heartbeat-ring" style="animation-duration:${periodMs}ms;"></div>`;
            let timer = null;
            if (canShake(ctx)) {
                timer = setInterval(() => {
                    if (!ctx.hasLiveAmbientAudio?.()) triggerMicroShake('thump');
                }, periodMs);
            }
            return {
                cleanup: () => {
                    if (timer) clearInterval(timer);
                    el.innerHTML = '';
                },
                onBeat: () => {
                    if (canShake(ctx)) triggerMicroShake('thump');
                }
            };
        }
    },
    {
        id: 'dream_blur',
        label: '梦境 / 醉意边缘柔焦',
        category: 'mood',
        mode: 'ambient',
        type: 'css',
        isBuiltin: true,
        defaultKeywords: '梦境、回忆、醉酒、昏沉、催眠、恍惚、dream、flashback、dizzy',
        webgl: { mode: 4, colorA: [0.75, 0.65, 0.95], colorB: [0.88, 0.78, 0.98] },
        ...(() => {
            const bokeh = createBokehLayer('215, 195, 255', 14);
            return {
                mount(el, ctx) {
                    el.classList.add('mv-vfx-dream');
                    const ring = document.createElement('div');
                    ring.className = 'mv-vfx-dream-ring';
                    el.appendChild(ring);
                    const cleanupBokeh = bokeh.mount(el, ctx);
                    return () => { cleanupBokeh(); el.innerHTML = ''; };
                }
            };
        })()
    },

    // ==================== 4. 奇幻瞬时 (fantasy) ====================
    {
        id: 'embers',
        label: '火星余烬',
        category: 'fantasy',
        mode: 'ambient',
        type: 'canvas',
        isBuiltin: true,
        defaultKeywords: '火星、余烬、火灾、战场、废墟、燃烧、火焰、embers、fire',
        ...createCanvasParticleEffect({
            maxParticlesDesktop: 28,
            maxParticlesMobile: 16,
            createParticle(w, h, randomY) {
                return {
                    x: edgeBiasedX(w),
                    y: randomY ? Math.random() * h : h + 10,
                    r: 1.2 + Math.random() * 2.2,
                    speedY: -(42 + Math.random() * 55),
                    sway: 10 + Math.random() * 16,
                    phase: Math.random() * Math.PI * 2,
                    alpha: 0.45 + Math.random() * 0.45
                };
            },
            updateAndDraw(ctx2d, particles, w, h, dt, now) {
                const t = now / 1000;
                for (let i = 0; i < particles.length; i++) {
                    const p = particles[i];
                    p.y += p.speedY * dt;
                    const drawX = p.x + Math.sin(t * 2.2 + p.phase) * p.sway;
                    const fade = Math.max(0, Math.min(1, p.y / (h * 0.85)));
                    if (p.y < -15) {
                        p.y = h + 10;
                        p.x = edgeBiasedX(w);
                    }
                    ctx2d.fillStyle = `rgba(255, 130, 50, ${p.alpha * fade})`;
                    ctx2d.beginPath();
                    ctx2d.arc(drawX, p.y, p.r, 0, Math.PI * 2);
                    ctx2d.fill();
                }
            }
        })
    },
    {
        id: 'magic_sparks',
        label: '魔法 / 灵力光粒',
        category: 'fantasy',
        mode: 'ambient',
        type: 'canvas',
        isBuiltin: true,
        defaultKeywords: '魔法、施法、灵力、法阵、召唤、治愈、魔力、magic、mana、spell',
        ...createCanvasParticleEffect({
            maxParticlesDesktop: 28,
            maxParticlesMobile: 16,
            createParticle(w, h, randomY) {
                const isCyan = Math.random() < 0.6;
                return {
                    x: edgeBiasedX(w),
                    y: randomY ? Math.random() * h : h + 10,
                    r: 1.5 + Math.random() * 2.4,
                    speedY: -(32 + Math.random() * 38),
                    phase: Math.random() * Math.PI * 2,
                    color: isCyan ? '130, 230, 255' : '198, 155, 255',
                    alpha: 0.35 + Math.random() * 0.45
                };
            },
            updateAndDraw(ctx2d, particles, w, h, dt, now) {
                const t = now / 1000;
                for (let i = 0; i < particles.length; i++) {
                    const p = particles[i];
                    p.y += p.speedY * dt;
                    const drawX = p.x + Math.sin(t * 1.6 + p.phase) * 10;
                    if (p.y < -15) {
                        p.y = h + 10;
                        p.x = edgeBiasedX(w);
                    }
                    ctx2d.fillStyle = `rgba(${p.color}, ${p.alpha})`;
                    ctx2d.beginPath();
                    ctx2d.arc(drawX, p.y, p.r, 0, Math.PI * 2);
                    ctx2d.fill();
                }
            }
        })
    },
    {
        id: 'thunder',
        label: '打雷微闪',
        category: 'fantasy',
        mode: 'impulse',
        type: 'css',
        isBuiltin: true,
        defaultKeywords: '打雷、雷鸣、闪电、惊雷、雷声、thunder、lightning',
        trigger(layer, ctx) {
            const flash = document.createElement('div');
            flash.className = 'mv-vfx-thunder-flash';
            layer.appendChild(flash);
            triggerZoomPunch(layer, false);
            if (canShake(ctx)) {
                triggerMicroShake('strong');
            }
            setTimeout(() => {
                if (flash.parentNode) flash.parentNode.removeChild(flash);
            }, 950);
        }
    },
    {
        id: 'glitch',
        label: '信号故障 / 精神冲击',
        category: 'fantasy',
        mode: 'impulse',
        type: 'css',
        isBuiltin: true,
        defaultKeywords: '故障、信号干扰、系统警告、入侵、精神冲击、赛博、glitch、error',
        trigger(layer, ctx) {
            const el = document.createElement('div');
            el.className = 'mv-vfx-glitch-flash';
            layer.appendChild(el);
            triggerChromaEdge(layer);
            if (canShake(ctx)) {
                triggerMicroShake('light');
            }
            setTimeout(() => {
                if (el.parentNode) el.parentNode.removeChild(el);
            }, 420);
        }
    },
    {
        id: 'camera_flash',
        label: '快门闪光',
        category: 'fantasy',
        mode: 'impulse',
        type: 'css',
        isBuiltin: true,
        defaultKeywords: '拍照、快门、闪光灯、抓拍、camera、flash',
        trigger(layer) {
            const el = document.createElement('div');
            el.className = 'mv-vfx-camera-flash';
            layer.appendChild(el);
            setTimeout(() => {
                if (el.parentNode) el.parentNode.removeChild(el);
            }, 480);
        }
    },
    {
        id: 'slash',
        label: '剑气 / 斩击光痕',
        category: 'fantasy',
        mode: 'impulse',
        type: 'css',
        isBuiltin: true,
        defaultKeywords: '剑气、斩击、拔刀、挥砍、刀光、sword、slash',
        trigger(layer, ctx) {
            const el = document.createElement('div');
            el.className = 'mv-vfx-slash';
            layer.appendChild(el);
            triggerZoomPunch(layer, false);
            if (canShake(ctx)) {
                triggerMicroShake('light');
            }
            setTimeout(() => {
                if (el.parentNode) el.parentNode.removeChild(el);
            }, 450);
        }
    },
    {
        id: 'shockwave',
        label: '冲击波 / 震荡',
        category: 'fantasy',
        mode: 'impulse',
        type: 'css',
        isBuiltin: true,
        defaultKeywords: '爆炸、冲击波、巨响、坠地、关门重响、爆破、explosion、shockwave',
        trigger(layer, ctx) {
            const el = document.createElement('div');
            el.className = 'mv-vfx-shockwave';
            layer.appendChild(el);
            triggerZoomPunch(layer, true);
            triggerChromaEdge(layer);
            if (canShake(ctx)) {
                triggerMicroShake('strong');
            }
            setTimeout(() => {
                if (el.parentNode) el.parentNode.removeChild(el);
            }, 700);
        }
    }
];

export const VFX_REGISTRY = [...BUILTIN_EFFECTS];

function stripCodeFences(raw) {
    let s = String(raw || '').trim();
    const fence = s.match(/^```(?:js|javascript|json)?\s*\n([\s\S]*?)\n```$/i);
    if (fence) s = fence[1].trim();
    s = s.replace(/^(?:export\s+default|module\.exports\s*=|const\s+\w+\s*=|let\s+\w+\s*=|var\s+\w+\s*=)\s*/i, '').trim();
    if (s.endsWith(';')) s = s.slice(0, -1).trim();
    return s;
}

function upsertCustomStyle(id, cssText) {
    if (!document.head) return;
    const attr = 'data-mv-vfx-custom';
    let styleEl = document.head.querySelector(`style[${attr}="${id}"]`);
    if (!cssText || !String(cssText).trim()) {
        if (styleEl) styleEl.remove();
        return;
    }
    if (!styleEl) {
        styleEl = document.createElement('style');
        styleEl.setAttribute(attr, id);
        document.head.appendChild(styleEl);
    }
    styleEl.textContent = String(cssText);
}

function removeCustomStyle(id) {
    if (!document.head) return;
    const styleEl = document.head.querySelector(`style[data-mv-vfx-custom="${id}"]`);
    if (styleEl) styleEl.remove();
}

export function compileCustomEffect(codeStr, meta = {}) {
    const cleaned = stripCodeFences(codeStr);
    if (!cleaned) {
        return { ok: false, error: '代码内容不能为空' };
    }
    let obj;
    try {
        const expr = cleaned.startsWith('(') ? cleaned : `(${cleaned})`;
        const fn = new Function(`"use strict"; return ${expr};`);
        obj = fn();
    } catch (e) {
        return { ok: false, error: `语法解析失败：${e.message}` };
    }
    if (!obj || typeof obj !== 'object') {
        return { ok: false, error: '代码必须返回一个有效的特效对象' };
    }

    const rawId = String(meta.id || obj.id || `custom_${Date.now()}`).trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    const id = BUILTIN_EFFECTS.some(b => b.id === rawId) ? `custom_${rawId}` : rawId;
    const mode = obj.mode === 'impulse' ? 'impulse' : 'ambient';
    if (mode === 'ambient' && typeof obj.mount !== 'function') {
        return { ok: false, error: '持续型特效（mode: "ambient"）必须包含 mount(el, ctx) 函数' };
    }
    if (mode === 'impulse' && typeof obj.trigger !== 'function') {
        return { ok: false, error: '瞬时型特效（mode: "impulse"）必须包含 trigger(layer, ctx) 函数' };
    }

    const label = String(meta.label || obj.label || id).trim();
    const category = String(meta.category || obj.category || 'custom').trim() || 'custom';
    const keywordsStr = String(meta.keywords || obj.defaultKeywords || obj.keywords || label).trim();

    const def = {
        id,
        label,
        category,
        mode,
        type: obj.type || 'custom',
        isBuiltin: false,
        css: typeof obj.css === 'string' ? obj.css : '',
        webgl: obj.webgl && typeof obj.webgl === 'object' ? obj.webgl : null,
        stopKeywords: Array.isArray(obj.stopKeywords) ? obj.stopKeywords : null,
        triggerStopOnActivate: !!obj.triggerStopOnActivate,
        defaultKeywords: keywordsStr,
        mount: obj.mount,
        trigger: obj.trigger
    };
    return { ok: true, def };
}

export const SceneVfx = (function () {
    let layerEl = null;
    let enabled = true;
    let shakeEnabled = true;
    let autoSniffNarrator = true;
    let intimateEnabled = false;
    let intimateIntensity = 'standard';
    let customCategories = [];
    let overrides = {};
    let pinnedId = null;
    let previewTimer = null;
    let arousal = 0;

    let activeSlot = null;
    const fadingSlots = new Set();
    const scrollEffectEndedAt = new Map();

    // ==================== 分轨 Web Audio 实时分析器 ====================
    let audioCtx = null;
    const connectedAudios = new WeakSet();
    const voiceTrackers = new Set();
    const ambientTrackers = new Set();
    const beatListeners = new Set();
    let audioLoopId = 0;
    let smoothVoiceLevel = 0;
    let smoothAmbientPulse = 0;
    let lastBeatTime = 0;
    let lastVoicePeakTime = 0;
    let avgVoiceRms = 0.05;
    let prevVoiceEnergy = 0;
    let lastCssAudioSyncAt = 0;
    let lastWrittenVoiceCss = -1;
    let lastWrittenPulseCss = -1;

    function getOrCreateAudioContext() {
        return getSharedAudioContext();
    }

    function resumeAudio() {
        resumeSharedAudioContext();
    }

    function readBandEnergy(analyser, freqBuf, binStart, binEnd) {
        analyser.getByteFrequencyData(freqBuf);
        const hi = Math.min(freqBuf.length - 1, binEnd);
        const lo = Math.max(0, binStart);
        let sum = 0;
        let peak = 0;
        const count = Math.max(1, hi - lo + 1);
        for (let i = lo; i <= hi; i++) {
            const v = freqBuf[i] / 255;
            sum += v;
            if (v > peak) peak = v;
        }
        // 结合频段均值与峰值，兼顾鼓点冲击和持续能量
        return (sum / count) * 0.65 + peak * 0.35;
    }

    function detachTracker(set, tracker) {
        if (!tracker) return;
        set.delete(tracker);
        try { if (tracker.srcNode) tracker.srcNode.disconnect(); } catch (_) {}
        try { if (tracker.analyser) tracker.analyser.disconnect(); } catch (_) {}
        tracker.srcNode = null;
        tracker.analyser = null;
    }

    function hasLiveAmbientAudio() {
        for (const tr of ambientTrackers) {
            if (tr.audio && !tr.audio.paused && !tr.audio.ended) return true;
        }
        return false;
    }

    function hasRecentAmbientBeat(withinMs = 900) {
        return lastBeatTime > 0 && (performance.now() - lastBeatTime) <= withinMs;
    }

    function ensureAudioLoop() {
        if (audioLoopId) return;
        const step = () => {
            let activeCount = 0;

            let maxVoice = 0;
            for (const tr of [...voiceTrackers]) {
                if (!tr.audio || tr.audio.ended) {
                    detachTracker(voiceTrackers, tr);
                    continue;
                }
                if (tr.audio.paused || !tr.analyser) continue;
                activeCount++;
                // 人声共振峰频段 (~250Hz - 3600Hz)
                const energy = readBandEnergy(tr.analyser, tr.freqBuf, 3, 42);
                if (energy > maxVoice) maxVoice = energy;
            }
            const targetVoice = Math.min(1, maxVoice * 1.9);
            smoothVoiceLevel = smoothVoiceLevel * 0.52 + targetVoice * 0.48;

            let beatFiredStrength = 0;
            const now = performance.now();
            for (const tr of [...ambientTrackers]) {
                if (!tr.audio || tr.audio.ended) {
                    detachTracker(ambientTrackers, tr);
                    continue;
                }
                if (tr.audio.paused || !tr.analyser) continue;
                activeCount++;
                // 环境音低中频冲击频段 (~85Hz - 2400Hz)
                const energy = readBandEnergy(tr.analyser, tr.freqBuf, 1, 28);
                const flux = energy - (tr.prevEnergy || 0);
                tr.prevEnergy = energy;
                tr.avg = tr.avg * 0.90 + energy * 0.10;
                if (energy > Math.max(0.055, tr.avg * 1.28) && flux > 0.015 && (now - lastBeatTime > 170)) {
                    lastBeatTime = now;
                    beatFiredStrength = Math.min(1, energy * 2.2);
                }
            }

            if (beatFiredStrength > 0) {
                smoothAmbientPulse = Math.max(smoothAmbientPulse, beatFiredStrength);
                if (activeSlot && typeof activeSlot.onBeat === 'function') {
                    try { activeSlot.onBeat(beatFiredStrength); } catch (_) {}
                }
                for (const fn of beatListeners) {
                    try { fn({ source: 'ambient', strength: beatFiredStrength }); } catch (_) {}
                }
            } else {
                smoothAmbientPulse *= 0.80;
            }

            if (maxVoice > 0) {
                const vFlux = maxVoice - prevVoiceEnergy;
                prevVoiceEnergy = maxVoice;
                avgVoiceRms = avgVoiceRms * 0.90 + maxVoice * 0.10;
                if (maxVoice > Math.max(0.065, avgVoiceRms * 1.28) && vFlux > 0.018 && (now - lastVoicePeakTime > 200)) {
                    lastVoicePeakTime = now;
                    const vStr = Math.min(1, maxVoice * 2.1);
                    for (const fn of beatListeners) {
                        try { fn({ source: 'voice', strength: vStr }); } catch (_) {}
                    }
                }
            } else {
                prevVoiceEnergy = 0;
            }

            // 节流 CSS 变量更新至 ~30fps，避免 60fps 全屏样式重绘拖慢音频线程
            if (layerEl && (now - lastCssAudioSyncAt >= 32)) {
                lastCssAudioSyncAt = now;
                const vRounded = Math.round(smoothVoiceLevel * 50) / 50;
                const pRounded = Math.round(smoothAmbientPulse * 50) / 50;
                if (Math.abs(vRounded - lastWrittenVoiceCss) >= 0.02) {
                    lastWrittenVoiceCss = vRounded;
                    layerEl.style.setProperty('--mv-voice-level', vRounded.toFixed(2));
                }
                if (Math.abs(pRounded - lastWrittenPulseCss) >= 0.02) {
                    lastWrittenPulseCss = pRounded;
                    layerEl.style.setProperty('--mv-ambient-pulse', pRounded.toFixed(2));
                }
            }

            if (activeCount > 0 || smoothVoiceLevel > 0.01 || smoothAmbientPulse > 0.01) {
                audioLoopId = requestAnimationFrame(step);
            } else {
                audioLoopId = 0;
                lastWrittenVoiceCss = -1;
                lastWrittenPulseCss = -1;
                if (layerEl) {
                    layerEl.style.setProperty('--mv-voice-level', '0');
                    layerEl.style.setProperty('--mv-ambient-pulse', '0');
                }
            }
        };
        audioLoopId = requestAnimationFrame(step);
    }

    function onAudioBeat(fn) {
        if (typeof fn === 'function') beatListeners.add(fn);
    }

    function offAudioBeat(fn) {
        beatListeners.delete(fn);
    }

    function attachAudio(audioEl, role = 'voice') {
        if (!audioEl || connectedAudios.has(audioEl)) return;
        const ctx = getOrCreateAudioContext();
        if (!ctx) return;
        try {
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 512;
            analyser.smoothingTimeConstant = 0.55;
            const wired = connectAnalyserToMedia(audioEl, analyser);
            if (!wired) return;
            connectedAudios.add(audioEl);

            const tracker = {
                audio: audioEl,
                srcNode: wired.src,
                analyser,
                freqBuf: new Uint8Array(analyser.frequencyBinCount),
                avg: 0.06,
                prevEnergy: 0
            };
            const set = role === 'ambient' ? ambientTrackers : voiceTrackers;
            set.add(tracker);
            audioEl.addEventListener('play', ensureAudioLoop, { passive: true });
            audioEl.addEventListener('ended', () => detachTracker(set, tracker), { once: true });
            audioEl.addEventListener('error', () => detachTracker(set, tracker), { once: true });
            if (!audioEl.paused) ensureAudioLoop();
        } catch (e) { /* 静默回退 */ }
    }

    function getIntensityScale() {
        const base = intimateIntensity === 'soft' ? 0.65 : intimateIntensity === 'rich' ? 1.35 : 1.0;
        return base * (1 + arousal * 0.25);
    }

    function updateArousal(delta) {
        arousal = Math.max(0, Math.min(1, arousal + delta));
        if (layerEl) {
            layerEl.style.setProperty('--mv-vfx-arousal', arousal.toFixed(3));
            layerEl.style.setProperty('--mv-vfx-intensity', String(getIntensityScale().toFixed(3)));
        }
    }

    function ensureLayer() {
        if (layerEl && document.body && document.body.contains(layerEl)) {
            layerEl.style.setProperty('--mv-vfx-intensity', String(getIntensityScale().toFixed(3)));
            layerEl.style.setProperty('--mv-vfx-arousal', arousal.toFixed(3));
            return layerEl;
        }
        const existing = document.getElementById('breezetts2-vfx-layer');
        if (existing) {
            layerEl = existing;
            layerEl.style.setProperty('--mv-vfx-intensity', String(getIntensityScale().toFixed(3)));
            layerEl.style.setProperty('--mv-vfx-arousal', arousal.toFixed(3));
            return layerEl;
        }
        if (!document.body) return null;
        layerEl = document.createElement('div');
        layerEl.id = 'breezetts2-vfx-layer';
        layerEl.setAttribute('aria-hidden', 'true');
        layerEl.style.setProperty('--mv-vfx-intensity', String(getIntensityScale().toFixed(3)));
        layerEl.style.setProperty('--mv-vfx-arousal', arousal.toFixed(3));
        document.body.appendChild(layerEl);
        return layerEl;
    }

    function emitEvent(sceneName, effectId, state) {
        try {
            window.dispatchEvent(new CustomEvent('moonvoice:scene', {
                detail: { sceneName: sceneName || '', effectId: effectId || null, state }
            }));
        } catch (e) { /* 忽略 */ }
    }

    function clearSlotTimers(slot) {
        if (!slot) return;
        if (slot.holdTimer) { clearTimeout(slot.holdTimer); slot.holdTimer = null; }
        if (slot.fadeTimer) { clearTimeout(slot.fadeTimer); slot.fadeTimer = null; }
    }

    function destroySlot(slot) {
        if (!slot) return;
        clearSlotTimers(slot);
        fadingSlots.delete(slot);
        try {
            if (typeof slot.cleanup === 'function') slot.cleanup();
        } catch (e) {
            console.warn('[MoonVoice][VFX] 清理效果异常:', e);
        }
        if (slot.el && slot.el.parentNode) {
            slot.el.parentNode.removeChild(slot.el);
        }
        if (slot?.def?.id) {
            scrollEffectEndedAt.set(slot.def.id, Date.now());
        }
        emitEvent(slot.sceneName, slot.def.id, 'idle');
    }

    function beginFadeOut(slot) {
        if (!slot || slot.state === 'fading') return;
        clearSlotTimers(slot);
        slot.state = 'fading';
        if (activeSlot === slot) activeSlot = null;
        fadingSlots.add(slot);
        emitEvent(slot.sceneName, slot.def.id, 'fading');

        if (slot.el) {
            slot.el.classList.remove('is-active');
            slot.el.classList.add('is-fading');
        }
        slot.fadeTimer = setTimeout(() => {
            destroySlot(slot);
            if (!activeSlot) {
                WebGLVfx.fadeOut();
                updateArousal(-0.5);
            }
        }, FADE_OUT_MS + 60);
    }

    function hasIntimateEffects() {
        return VFX_REGISTRY.some(def => def.category === 'intimate');
    }

    function isCategoryAllowed(def) {
        if (def.category === 'intimate') {
            return hasIntimateEffects() && intimateEnabled;
        }
        return true;
    }

    function getEffectiveConfig(def) {
        const ov = overrides[def.id] || {};
        const effectEnabled = ov.enabled !== undefined ? ov.enabled !== false : true;
        const kwText = (typeof ov.keywords === 'string' && ov.keywords.trim())
            ? ov.keywords.trim()
            : (def.defaultKeywords || def.label || '');
        return {
            enabled: effectEnabled && isCategoryAllowed(def),
            rawEnabled: effectEnabled,
            keywordsText: kwText,
            keywordsList: parseKeywords(kwText)
        };
    }

    function matchTextAgainstRegistry(text, { minLen = 1 } = {}) {
        if (!text || typeof text !== 'string') return { ambient: null, impulses: [], tier: 1 };
        const rawTokens = text.split(/[、,，|+＋/]+/).map(s => s.trim()).filter(Boolean);
        const segments = rawTokens.length > 1 ? rawTokens : [text.trim()];

        const catRank = (def) => {
            if (!def) return 0;
            if (def.category === 'intimate') return 3;
            if (def.category === 'mood') return 2;
            return 1;
        };

        let ambient = null;
        let ambientTier = 1;
        let maxTier = 1;
        const impulses = [];

        for (const seg of segments) {
            if (!seg) continue;
            const { cleanText, tier: segTier } = parseSceneTier(seg);
            if (segTier > maxTier) maxTier = segTier;
            if (!cleanText) continue;

            for (const def of VFX_REGISTRY) {
                const cfg = getEffectiveConfig(def);
                if (!cfg.enabled) continue;
                if (!matchKeywordList(cleanText, cfg.keywordsList, { minLen }) && !matchKeywordList(seg, cfg.keywordsList, { minLen })) continue;
                if (def.mode === 'impulse') {
                    if (!impulses.includes(def)) impulses.push(def);
                } else {
                    if (!ambient || catRank(def) > catRank(ambient)) {
                        ambient = def;
                        ambientTier = segTier;
                    } else if (ambient === def && segTier > ambientTier) {
                        ambientTier = segTier;
                    }
                }
            }
        }
        return { ambient, impulses, tier: ambient ? ambientTier : maxTier };
    }

    function buildRuntimeHelpers(layer, tier) {
        return {
            layer,
            tier,
            hasLiveAmbientAudio,
            intensityScale: getIntensityScale(),
            canShake,
            triggerMicroShake,
            triggerZoomPunch,
            triggerChromaEdge,
            spawnOrganicLiquidSplatter,
            getMistTextureDataUrl
        };
    }

    function activateAmbient(def, sceneName, tier = 1) {
        const layer = ensureLayer();
        if (!layer || !def) return;

        let usingWebGL = false;
        if (def.webgl && WebGLVfx.isSupported()) {
            usingWebGL = WebGLVfx.start(layer, {
                mode: def.webgl.mode,
                colorA: def.webgl.colorA,
                colorB: def.webgl.colorB,
                tier,
                getLiveState: () => ({
                    intensity: getIntensityScale(),
                    arousal,
                    voice: smoothVoiceLevel,
                    pulse: smoothAmbientPulse
                })
            });
        } else {
            WebGLVfx.fadeOut();
        }

        const ctx = {
            sceneName: sceneName || '',
            shakeEnabled,
            usingWebGL,
            ...buildRuntimeHelpers(layer, tier)
        };

        if (activeSlot && activeSlot.def.id === def.id && activeSlot.tier === tier) {
            clearSlotTimers(activeSlot);
            activeSlot.state = 'active';
            activeSlot.sceneName = sceneName || '';
            if (activeSlot.el) {
                activeSlot.el.classList.remove('is-fading');
                activeSlot.el.classList.add('is-active');
            }
            emitEvent(sceneName, def.id, 'active');
            return;
        }

        if (activeSlot) {
            beginFadeOut(activeSlot);
        }

        const slotEl = document.createElement('div');
        slotEl.className = 'mv-vfx-slot';
        slotEl.dataset.vfxId = def.id;
        slotEl.dataset.vfxCategory = def.category || 'weather';
        slotEl.style.setProperty('--mv-vfx-tier', String(tier));
        layer.appendChild(slotEl);

        let mountRes = null;
        try {
            mountRes = typeof def.mount === 'function' ? def.mount(slotEl, ctx) : null;
        } catch (e) {
            console.error(`[MoonVoice][VFX] 特效 ${def.id} 挂载失败:`, e);
        }
        const cleanup = typeof mountRes === 'function' ? mountRes : mountRes?.cleanup || null;
        const onBeat = (mountRes && typeof mountRes === 'object' && typeof mountRes.onBeat === 'function')
            ? mountRes.onBeat : null;

        const newSlot = {
            def,
            el: slotEl,
            cleanup,
            onBeat,
            sceneName: sceneName || '',
            tier,
            state: 'active',
            holdTimer: null,
            fadeTimer: null
        };
        activeSlot = newSlot;

        requestAnimationFrame(() => {
            if (activeSlot === newSlot && slotEl.parentNode) {
                slotEl.classList.add('is-active');
            }
        });
        emitEvent(sceneName, def.id, 'active');
    }

    function triggerImpulse(def, sceneName, tier = 1) {
        const layer = ensureLayer();
        if (!layer || !def || typeof def.trigger !== 'function') return;
        try {
            def.trigger(layer, {
                sceneName: sceneName || '',
                shakeEnabled,
                ...buildRuntimeHelpers(layer, tier)
            });
            emitEvent(sceneName, def.id, 'impulse');
        } catch (e) {
            console.error(`[MoonVoice][VFX] 瞬时特效 ${def.id} 触发失败:`, e);
        }
    }

    function scheduleStop() {
        if (pinnedId) {
            const pinnedDef = VFX_REGISTRY.find(d => d.id === pinnedId);
            if (pinnedDef && getEffectiveConfig(pinnedDef).enabled) {
                activateAmbient(pinnedDef, pinnedDef.label, 2);
                return;
            }
        }
        if (!activeSlot) return;
        const slot = activeSlot;
        if (slot.state === 'holding' || slot.state === 'fading') return;

        clearSlotTimers(slot);
        slot.state = 'holding';
        emitEvent(slot.sceneName, slot.def.id, 'holding');

        slot.holdTimer = setTimeout(() => {
            beginFadeOut(slot);
        }, HOLD_BEFORE_FADE_MS);
    }

    function stopImmediate() {
        if (previewTimer) {
            clearTimeout(previewTimer);
            previewTimer = null;
        }
        pinnedId = null;
        WebGLVfx.stopImmediate();
        updateArousal(-1);
        if (activeSlot) {
            const s = activeSlot;
            activeSlot = null;
            destroySlot(s);
        }
        for (const s of [...fadingSlots]) {
            destroySlot(s);
        }
    }

    function playContext({ scene = null, emotion = null, text = null, isNarrator = false, stopOnNoMatch = true, strictScrollMatch = false, scrollCooldownMs = 0 } = {}) {
        if (!enabled) {
            stopImmediate();
            return false;
        }
        if (previewTimer) {
            clearTimeout(previewTimer);
            previewTimer = null;
        }

        if (scene) {
            for (const def of VFX_REGISTRY) {
                if (Array.isArray(def.stopKeywords) && def.stopKeywords.some(k => scene.includes(k))) {
                    scheduleStop();
                    return false;
                }
            }
        }

        const minLen = strictScrollMatch ? 2 : 1;
        const fromScene = matchTextAgainstRegistry(scene || '', { minLen });
        let ambient = fromScene.ambient;
        const impulses = [...fromScene.impulses];
        let tier = fromScene.tier;
        let matchedSource = scene || '';

        if (autoSniffNarrator) {
            if (emotion) {
                const fromEmo = matchTextAgainstRegistry(emotion, { minLen });
                if (!ambient && fromEmo.ambient) {
                    ambient = fromEmo.ambient;
                    tier = fromEmo.tier;
                    matchedSource = emotion;
                }
                for (const imp of fromEmo.impulses) {
                    if (!impulses.includes(imp)) impulses.push(imp);
                }
            }
            if (isNarrator && text) {
                const fromText = matchTextAgainstRegistry(text, { minLen });
                if (!ambient && fromText.ambient) {
                    ambient = fromText.ambient;
                    tier = fromText.tier;
                    matchedSource = text;
                }
                for (const imp of fromText.impulses) {
                    if (!impulses.includes(imp)) impulses.push(imp);
                }
            }
        }

        if (impulses.some(d => d.triggerStopOnActivate)) {
            updateArousal(1);
        } else if (ambient && (ambient.category === 'intimate' || ambient.category === 'mood')) {
            updateArousal(0.18 + tier * 0.04);
        } else if (impulses.some(d => d.category === 'intimate')) {
            updateArousal(0.14);
        } else if (!ambient && !impulses.length) {
            updateArousal(-0.12);
        }

        const nowMs = Date.now();
        const filteredImpulses = scrollCooldownMs > 0
            ? impulses.filter(imp => (nowMs - (scrollEffectEndedAt.get(imp.id) || 0)) >= scrollCooldownMs)
            : impulses;
        for (const imp of filteredImpulses) {
            triggerImpulse(imp, matchedSource, tier);
            if (scrollCooldownMs > 0) {
                scrollEffectEndedAt.set(imp.id, nowMs + 900);
            }
        }

        if (pinnedId) {
            const pinnedDef = VFX_REGISTRY.find(d => d.id === pinnedId);
            if (pinnedDef && getEffectiveConfig(pinnedDef).enabled) {
                activateAmbient(pinnedDef, pinnedDef.label, 2);
                return;
            }
        }

        if (ambient && scrollCooldownMs > 0) {
            const isSameActive = activeSlot && activeSlot.def.id === ambient.id && activeSlot.state === 'active';
            if (!isSameActive && (nowMs - (scrollEffectEndedAt.get(ambient.id) || 0)) < scrollCooldownMs) {
                ambient = null;
            }
        }

        if (!ambient) {
            if (stopOnNoMatch && (filteredImpulses.some(d => d.triggerStopOnActivate) || !filteredImpulses.length)) {
                scheduleStop();
            }
            return filteredImpulses.length > 0;
        }
        activateAmbient(ambient, matchedSource, tier);
        return true;
    }

    function playScene(sceneName) {
        playContext({ scene: sceneName || null });
    }

    function previewEffect(effectId, durationMs = 2000) {
        const def = VFX_REGISTRY.find(d => d.id === effectId);
        if (!def) return false;
        const wasPinned = pinnedId;
        if (previewTimer) {
            clearTimeout(previewTimer);
            previewTimer = null;
        }
        if (def.mode === 'impulse') {
            triggerImpulse(def, def.label, 2);
            return true;
        }
        if (wasPinned && wasPinned !== effectId) {
            pinnedId = null;
        }
        activateAmbient(def, def.label, 2);
        previewTimer = setTimeout(() => {
            previewTimer = null;
            if (wasPinned && wasPinned !== effectId) {
                pinnedId = wasPinned;
            }
            scheduleStop();
        }, durationMs);
        return true;
    }

    function pinEffect(effectId) {
        const def = VFX_REGISTRY.find(d => d.id === effectId && d.mode === 'ambient');
        if (!def || !isCategoryAllowed(def)) return null;
        if (pinnedId === effectId) {
            pinnedId = null;
            scheduleStop();
            return null;
        }
        pinnedId = effectId;
        if (enabled) activateAmbient(def, def.label, 2);
        return pinnedId;
    }

    function unpinEffect() {
        if (!pinnedId) return;
        pinnedId = null;
        scheduleStop();
    }

    function getPinnedId() {
        return pinnedId;
    }

    function configure(opts = {}) {
        if (typeof opts.enabled === 'boolean') {
            enabled = opts.enabled;
            if (!enabled) stopImmediate();
        }
        if (typeof opts.shakeEnabled === 'boolean') {
            shakeEnabled = opts.shakeEnabled;
        }
        if (typeof opts.autoSniffNarrator === 'boolean') {
            autoSniffNarrator = opts.autoSniffNarrator;
        }
        if (typeof opts.intimateEnabled === 'boolean') {
            intimateEnabled = opts.intimateEnabled;
            if (!intimateEnabled && activeSlot && activeSlot.def.category === 'intimate') {
                destroySlot(activeSlot);
                activeSlot = null;
                WebGLVfx.fadeOut();
            }
            if (!intimateEnabled && pinnedId) {
                const pinned = VFX_REGISTRY.find(d => d.id === pinnedId);
                if (pinned && pinned.category === 'intimate') pinnedId = null;
            }
        }
        if (typeof opts.webglEnabled === 'boolean') {
            WebGLVfx.setEnabled(opts.webglEnabled);
        }
        if (typeof opts.intimateIntensity === 'string') {
            intimateIntensity = opts.intimateIntensity;
            if (layerEl) layerEl.style.setProperty('--mv-vfx-intensity', String(getIntensityScale().toFixed(3)));
        }
        if (Array.isArray(opts.customCategories)) {
            customCategories = opts.customCategories
                .filter(c => c && c.id && c.label)
                .map(c => ({ id: String(c.id), label: String(c.label), protected: false }));
        }
        if (opts.overrides && typeof opts.overrides === 'object') {
            overrides = opts.overrides;
        }
        if (Array.isArray(opts.customEffects)) {
            for (let i = VFX_REGISTRY.length - 1; i >= 0; i--) {
                if (!VFX_REGISTRY[i].isBuiltin) {
                    removeCustomStyle(VFX_REGISTRY[i].id);
                    VFX_REGISTRY.splice(i, 1);
                }
            }
            for (const rec of opts.customEffects) {
                if (!rec || !rec.code) continue;
                const res = compileCustomEffect(rec.code, {
                    id: rec.id,
                    label: rec.label,
                    category: rec.category || 'custom',
                    keywords: rec.keywords
                });
                if (res.ok) {
                    upsertCustomStyle(res.def.id, res.def.css);
                    VFX_REGISTRY.push(res.def);
                }
            }
        }
    }

    function listEffects() {
        return VFX_REGISTRY
            .filter(def => def.category !== 'intimate' || hasIntimateEffects())
            .map(def => {
                const cfg = getEffectiveConfig(def);
                return {
                    id: def.id,
                    label: def.label,
                    category: def.category || (def.isBuiltin ? 'weather' : 'custom'),
                    mode: def.mode,
                    type: def.type,
                    isBuiltin: !!def.isBuiltin,
                    enabled: cfg.rawEnabled,
                    keywords: cfg.keywordsText,
                    defaultKeywords: def.defaultKeywords || '',
                    isPinned: pinnedId === def.id
                };
            });
    }

    function listCategories() {
        const list = [...BASE_VFX_CATEGORIES];
        if (hasIntimateEffects()) {
            list.splice(list.length - 1, 0, { id: 'intimate', label: '💋 亲密关系', protected: false });
        }
        for (const c of customCategories) {
            if (!list.some(item => item.id === c.id)) {
                list.push(c);
            }
        }
        return list;
    }

    function getPromptTagSummary() {
        const items = [];
        for (const def of VFX_REGISTRY) {
            const cfg = getEffectiveConfig(def);
            if (!cfg.enabled) continue;
            const firstKw = cfg.keywordsList[0] || def.label;
            items.push(firstKw);
        }
        return items;
    }

    function registerEffect(def) {
        if (!def || !def.id) return;
        const idx = VFX_REGISTRY.findIndex(item => item.id === def.id);
        if (def.css) upsertCustomStyle(def.id, def.css);
        if (idx >= 0) VFX_REGISTRY[idx] = def;
        else VFX_REGISTRY.push(def);
    }

    function removeCustomEffect(id) {
        const idx = VFX_REGISTRY.findIndex(item => item.id === id && !item.isBuiltin);
        if (idx < 0) return false;
        if (activeSlot && activeSlot.def.id === id) {
            destroySlot(activeSlot);
            activeSlot = null;
        }
        if (pinnedId === id) pinnedId = null;
        removeCustomStyle(id);
        VFX_REGISTRY.splice(idx, 1);
        return true;
    }

    return {
        playScene,
        playContext,
        scheduleStop,
        stopImmediate,
        previewEffect,
        pinEffect,
        unpinEffect,
        getPinnedId,
        hasIntimateEffects,
        hasLiveAmbientAudio,
        hasRecentAmbientBeat,
        resumeAudio,
        onAudioBeat,
        offAudioBeat,
        attachAudio,
        configure,
        listEffects,
        listCategories,
        getPromptTagSummary,
        registerEffect,
        removeCustomEffect,
        compileCustomEffect,
        getAiPrompt: () => AI_VFX_PROMPT
    };
})();
