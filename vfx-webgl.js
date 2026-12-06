// Copyright (c) 2026 Thirteen-Moons & MoonVoice Contributors
// Licensed under AGPL-3.0; see LICENSE for full terms
// 独立原生轻量 WebGL 着色器引擎（零第三方依赖，单上下文复用，自动释放，支持中心有机留白）

const VERT_SRC = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
    v_uv = a_pos * 0.5 + 0.5;
    gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

// 紧凑多合一片元着色器（mode: 0=体积雾, 1=水波焦散, 2=丁达尔体积光, 3=烛火/夕阳热浪, 4=浪漫散景柔光, 5=亲密热浪/粘液流体）
const FRAG_SRC = `
precision mediump float;
varying vec2 v_uv;

uniform vec2 u_res;
uniform float u_time;
uniform float u_alpha;
uniform float u_mode;
uniform float u_intensity;
uniform float u_tier;
uniform float u_arousal;
uniform float u_voice;
uniform float u_pulse;
uniform vec3 u_colorA;
uniform vec3 u_colorB;

float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
        mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
        mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
        u.y
    );
}

float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 4; i++) {
        v += a * noise(p);
        p = rot * p * 2.02;
        a *= 0.5;
    }
    return v;
}

// 有机中心留白遮罩：中间 ~40% 阅读区完全通透，边界带轻微噪点波动不生硬
float centerClearMask(vec2 uv, float innerRadius, float outerRadius) {
    vec2 d = (uv - 0.5) * vec2(1.12, 1.0);
    float dist = length(d) + (noise(uv * 4.5 + u_time * 0.08) - 0.5) * 0.06;
    return smoothstep(innerRadius, outerRadius, dist);
}

void main() {
    vec2 uv = v_uv;
    float aspect = u_res.x / max(u_res.y, 1.0);
    vec2 p = (uv - 0.5) * vec2(aspect, 1.0);
    float edgeMask = centerClearMask(uv, 0.27, 0.58);
    vec4 outCol = vec4(0.0);

    if (u_mode < 0.5) {
        // 0: 流动 FBM 体积雾 / 呼吸热气
        vec2 q = vec2(fbm(uv * 2.6 + vec2(u_time * 0.05, -u_time * 0.03)),
                      fbm(uv * 2.6 + vec2(-u_time * 0.04, u_time * 0.06)));
        float n = fbm(uv * 3.1 + q * 1.4 + vec2(u_time * 0.03, 0.0));
        float breath = 0.82 + 0.18 * sin(u_time * (1.2 + u_tier * 0.35)) + u_voice * 0.28;
        float a = smoothstep(0.28, 0.86, n) * edgeMask * 0.42 * u_intensity * breath;
        vec3 col = mix(u_colorA, u_colorB, n);
        outCol = vec4(col, a);
    } else if (u_mode < 1.5) {
        // 1: 水波焦散光网
        vec2 wp = p * 3.2;
        float w1 = sin(wp.x * 2.2 + u_time * 1.1 + sin(wp.y * 1.8 - u_time * 0.7));
        float w2 = sin(wp.y * 2.5 - u_time * 0.9 + cos(wp.x * 1.9 + u_time * 0.8));
        float caus = pow(clamp(1.0 - abs(w1 + w2) * 0.5, 0.0, 1.0), 3.0);
        float a = caus * edgeMask * 0.36 * u_intensity;
        vec3 col = mix(u_colorA, u_colorB, caus);
        outCol = vec4(col, a);
    } else if (u_mode < 2.5) {
        // 2: 丁达尔体积光束
        vec2 rayUv = vec2(uv.x + uv.y * 0.42, uv.y * 0.35);
        float rays = fbm(rayUv * vec2(6.5, 1.6) + vec2(u_time * 0.04, 0.0));
        float rays2 = fbm(rayUv * vec2(11.0, 2.2) - vec2(u_time * 0.025, 0.0));
        float beam = smoothstep(0.42, 0.85, rays * 0.7 + rays2 * 0.3);
        float topFade = smoothstep(1.05, 0.15, uv.y) * smoothstep(-0.1, 0.45, uv.x);
        float a = beam * topFade * 0.34 * u_intensity;
        outCol = vec4(mix(u_colorA, u_colorB, beam), a);
    } else if (u_mode < 3.5) {
        // 3: 烛火 / 夕阳有机跳动光晕
        float flick = 0.78 + 0.22 * noise(vec2(u_time * 4.2, 1.7)) + 0.12 * sin(u_time * 7.5);
        float n = fbm(uv * 2.8 + vec2(0.0, -u_time * 0.25));
        float a = (0.35 + 0.65 * n) * edgeMask * 0.42 * u_intensity * flick;
        outCol = vec4(mix(u_colorA, u_colorB, n), a);
    } else if (u_mode < 4.5) {
        // 4: 情绪暖晕 / 余韵柔光
        float n = fbm(uv * 2.2 + vec2(u_time * 0.03, u_time * 0.02));
        float pulse = 1.0 + u_pulse * 0.35 + u_arousal * 0.28 + u_voice * 0.18;
        float a = (0.45 + 0.55 * n) * edgeMask * 0.36 * u_intensity * pulse;
        outCol = vec4(mix(u_colorA, u_colorB, n), a);
    } else {
        // 5: 亲密热浪 / 粘液流体波纹
        float speed = 0.6 + u_tier * 0.32;
        vec2 warp = vec2(fbm(uv * 3.0 + u_time * 0.14 * speed),
                         fbm(uv * 3.0 - u_time * 0.12 * speed));
        float fluid = fbm(uv * 3.8 + warp * 1.8);
        float beatBoost = 1.0 + u_pulse * 0.55 + u_arousal * 0.35 + u_voice * 0.22;
        float a = smoothstep(0.2, 0.85, fluid) * edgeMask * 0.46 * u_intensity * beatBoost;
        outCol = vec4(mix(u_colorA, u_colorB, fluid), a);
    }

    gl_FragColor = vec4(outCol.rgb, clamp(outCol.a * u_alpha, 0.0, 0.78));
}
`;

export const WebGLVfx = (function () {
    let canvas = null;
    let gl = null;
    let program = null;
    let uniforms = {};
    let supported = null;
    let enabled = true;
    let rafId = 0;

    let currentConfig = null;
    let currentAlpha = 0;
    let targetAlpha = 0;
    let startTime = 0;
    let lastFrameTime = 0;
    let onFadeComplete = null;

    function compileShader(type, src) {
        const sh = gl.createShader(type);
        gl.shaderSource(sh, src);
        gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
            console.warn('[MoonVoice][WebGL] Shader compile error:', gl.getShaderInfoLog(sh));
            gl.deleteShader(sh);
            return null;
        }
        return sh;
    }

    function initContext(layerEl) {
        if (supported === false || !enabled) return false;
        if (gl && canvas && layerEl && layerEl.contains(canvas)) return true;
        if (typeof document === 'undefined') return false;

        try {
            if (!canvas) {
                canvas = document.createElement('canvas');
                canvas.className = 'mv-vfx-webgl-canvas';
            }
            if (layerEl && !layerEl.contains(canvas)) {
                layerEl.insertBefore(canvas, layerEl.firstChild);
            }
            if (!gl) {
                gl = canvas.getContext('webgl', {
                    alpha: true,
                    antialias: false,
                    depth: false,
                    stencil: false,
                    premultipliedAlpha: false,
                    powerPreference: 'low-power'
                }) || canvas.getContext('experimental-webgl', { alpha: true });

                if (!gl) {
                    supported = false;
                    return false;
                }
                const vs = compileShader(gl.VERTEX_SHADER, VERT_SRC);
                const fs = compileShader(gl.FRAGMENT_SHADER, FRAG_SRC);
                if (!vs || !fs) {
                    supported = false;
                    return false;
                }
                program = gl.createProgram();
                gl.attachShader(program, vs);
                gl.attachShader(program, fs);
                gl.linkProgram(program);
                if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
                    supported = false;
                    return false;
                }
                gl.useProgram(program);

                const buf = gl.createBuffer();
                gl.bindBuffer(gl.ARRAY_BUFFER, buf);
                gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
                const posLoc = gl.getAttribLocation(program, 'a_pos');
                gl.enableVertexAttribArray(posLoc);
                gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

                for (const name of ['u_res', 'u_time', 'u_alpha', 'u_mode', 'u_intensity', 'u_tier', 'u_arousal', 'u_voice', 'u_pulse', 'u_colorA', 'u_colorB']) {
                    uniforms[name] = gl.getUniformLocation(program, name);
                }
                gl.enable(gl.BLEND);
                gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
                supported = true;
            }
            resize();
            return true;
        } catch (e) {
            supported = false;
            return false;
        }
    }

    function resize() {
        if (!canvas || !gl) return;
        // 限制渲染倍率 <= 0.85，低显存占用且柔光更顺滑
        const dpr = Math.min(window.devicePixelRatio || 1, 0.85);
        const w = Math.max(1, Math.floor((window.innerWidth || 800) * dpr));
        const h = Math.max(1, Math.floor((window.innerHeight || 600) * dpr));
        if (canvas.width !== w || canvas.height !== h) {
            canvas.width = w;
            canvas.height = h;
            gl.viewport(0, 0, w, h);
        }
    }

    function renderLoop(now) {
        if (!gl || !currentConfig) {
            rafId = 0;
            return;
        }
        const dt = Math.min((now - lastFrameTime) / 1000, 0.05);
        lastFrameTime = now;

        const speed = targetAlpha > currentAlpha ? 1.5 : 0.88; // 约 0.7s 淡入，1.15s 淡出
        if (Math.abs(targetAlpha - currentAlpha) > 0.005) {
            currentAlpha += (targetAlpha > currentAlpha ? 1 : -1) * speed * dt;
            currentAlpha = Math.max(0, Math.min(1, currentAlpha));
        } else {
            currentAlpha = targetAlpha;
        }

        if (currentAlpha <= 0.004 && targetAlpha === 0) {
            currentConfig = null;
            rafId = 0;
            gl.clearColor(0, 0, 0, 0);
            gl.clear(gl.COLOR_BUFFER_BIT);
            if (canvas) { canvas.width = 0; canvas.height = 0; }
            if (typeof onFadeComplete === 'function') {
                const cb = onFadeComplete;
                onFadeComplete = null;
                cb();
            }
            return;
        }

        resize();
        gl.useProgram(program);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);

        const state = currentConfig.getLiveState ? currentConfig.getLiveState() : {};
        gl.uniform2f(uniforms.u_res, canvas.width, canvas.height);
        gl.uniform1f(uniforms.u_time, (now - startTime) / 1000);
        gl.uniform1f(uniforms.u_alpha, currentAlpha);
        gl.uniform1f(uniforms.u_mode, currentConfig.mode || 0);
        gl.uniform1f(uniforms.u_intensity, state.intensity ?? 1.0);
        gl.uniform1f(uniforms.u_tier, currentConfig.tier || 1.0);
        gl.uniform1f(uniforms.u_arousal, state.arousal || 0.0);
        gl.uniform1f(uniforms.u_voice, state.voice || 0.0);
        gl.uniform1f(uniforms.u_pulse, state.pulse || 0.0);
        gl.uniform3fv(uniforms.u_colorA, currentConfig.colorA || [0.9, 0.94, 0.98]);
        gl.uniform3fv(uniforms.u_colorB, currentConfig.colorB || [0.85, 0.9, 0.96]);

        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        rafId = requestAnimationFrame(renderLoop);
    }

    function start(layerEl, config) {
        if (!enabled || !initContext(layerEl)) return false;
        onFadeComplete = null;
        currentConfig = config;
        targetAlpha = 1;
        if (!startTime) startTime = performance.now();
        if (!rafId) {
            lastFrameTime = performance.now();
            rafId = requestAnimationFrame(renderLoop);
        }
        return true;
    }

    function fadeOut(cb) {
        onFadeComplete = cb || null;
        targetAlpha = 0;
    }

    function stopImmediate() {
        onFadeComplete = null;
        targetAlpha = 0;
        currentAlpha = 0;
        currentConfig = null;
        if (rafId) {
            cancelAnimationFrame(rafId);
            rafId = 0;
        }
        if (gl) {
            gl.clearColor(0, 0, 0, 0);
            gl.clear(gl.COLOR_BUFFER_BIT);
        }
        if (canvas) {
            canvas.width = 0;
            canvas.height = 0;
        }
    }

    function setEnabled(val) {
        enabled = !!val;
        if (!enabled) stopImmediate();
    }

    function isSupported() {
        return supported !== false && enabled;
    }

    return { start, fadeOut, stopImmediate, setEnabled, isSupported };
})();
