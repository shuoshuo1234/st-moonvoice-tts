// Copyright (c) 2026 Thirteen-Moons / shuoshuo1234
// Licensed under AGPL-3.0; see LICENSE for full terms
//
// .mvpack 加密混淆打包与恢复模块（非 ZIP 格式，防浏览器/网盘解压与文件名扫描）

const MAGIC = new Uint8Array([0x4d, 0x56, 0x50, 0x4b, 0x31, 0x00]); // "MVPK1\0"
const XOR_KEY = new Uint8Array([0x4d, 0x56, 0x50, 0x4b, 0x7a, 0x93, 0x2f, 0xb1, 0x6c, 0xd8, 0x19, 0xe4]);

function _applyXor(bytes) {
    const out = new Uint8Array(bytes.length);
    for (let i = 0; i < bytes.length; i++) {
        out[i] = bytes[i] ^ XOR_KEY[(i + (i >> 4)) % XOR_KEY.length];
    }
    return out;
}

async function _streamTransform(bytes, ctor) {
    const cs = new ctor('deflate-raw');
    const writer = cs.writable.getWriter();
    writer.write(bytes);
    writer.close();
    const buf = await new Response(cs.readable).arrayBuffer();
    return new Uint8Array(buf);
}

/**
 * 将任意 JS 对象编码为防扫描 .mvpack 二进制载荷（MVPK1 头 + deflate-raw + 滚动 XOR）。
 */
export async function encodeMvPack(packObj) {
    const rawBytes = new TextEncoder().encode(JSON.stringify(packObj));
    let body = rawBytes;
    let flag = 0x00;
    if (typeof CompressionStream === 'function') {
        try {
            body = await _streamTransform(rawBytes, CompressionStream);
            flag = 0x01;
        } catch {
            body = rawBytes;
            flag = 0x00;
        }
    }
    const masked = _applyXor(body);
    const out = new Uint8Array(MAGIC.length + 1 + masked.length);
    out.set(MAGIC, 0);
    out[MAGIC.length] = flag;
    out.set(masked, MAGIC.length + 1);
    return out;
}

/**
 * 解码 .mvpack 二进制载荷并校验魔数头。
 */
export async function decodeMvPack(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    if (bytes.length <= MAGIC.length + 1) {
        throw new Error('文件损坏或不是有效的 .mvpack 资源包');
    }
    for (let i = 0; i < MAGIC.length; i++) {
        if (bytes[i] !== MAGIC[i]) {
            throw new Error('格式校验失败：请选择 .mvpack 专属备份文件');
        }
    }
    const flag = bytes[MAGIC.length];
    const unmasked = _applyXor(bytes.slice(MAGIC.length + 1));
    let plainBytes = unmasked;
    if (flag === 0x01) {
        if (typeof DecompressionStream !== 'function') {
            throw new Error('当前运行环境不支持 deflate-raw 解压');
        }
        plainBytes = await _streamTransform(unmasked, DecompressionStream);
    }
    const text = new TextDecoder().decode(plainBytes);
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || !parsed.modules) {
        throw new Error('资源包数据结构不完整');
    }
    return parsed;
}

export function encodeAssistCipher(plainText) {
    const bytes = new TextEncoder().encode(String(plainText || ''));
    let bin = '';
    for (let i = 0; i < bytes.length; i++) {
        bin += String.fromCharCode(bytes[i] ^ (0x5A + (i % 17)));
    }
    return btoa(bin);
}

export async function exportPackAssetsFromSidecar(sidecarOrigin, opts) {
    const base = String(sidecarOrigin || 'http://127.0.0.1:7881').replace(/\/+$/, '');
    const res = await fetch(`${base}/pack/export-assets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(opts),
    });
    if (!res.ok) throw new Error(`侧车导出失败 (HTTP ${res.status})`);
    return res.json();
}

export async function checkPackConflictsOnSidecar(sidecarOrigin, payload) {
    const base = String(sidecarOrigin || 'http://127.0.0.1:7881').replace(/\/+$/, '');
    const res = await fetch(`${base}/pack/check-conflicts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(`冲突预检失败 (HTTP ${res.status})`);
    return res.json();
}

export async function importPackAssetsToSidecar(sidecarOrigin, payload) {
    const base = String(sidecarOrigin || 'http://127.0.0.1:7881').replace(/\/+$/, '');
    const res = await fetch(`${base}/pack/import-assets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(`侧车导入失败 (HTTP ${res.status})`);
    return res.json();
}
