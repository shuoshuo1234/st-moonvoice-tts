import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline';

const MAGIC = Buffer.from([0x4d, 0x56, 0x50, 0x4b, 0x31, 0x00]); // "MVPK1\0"
const XOR_KEY = Buffer.from([0x4d, 0x56, 0x50, 0x4b, 0x7a, 0x93, 0x2f, 0xb1, 0x6c, 0xd8, 0x19, 0xe4]);

function applyXor(buf) {
    const out = Buffer.allocUnsafe(buf.length);
    for (let i = 0; i < buf.length; i++) {
        out[i] = buf[i] ^ XOR_KEY[(i + (i >> 4)) % XOR_KEY.length];
    }
    return out;
}

function encodeAssistCipher(plainText) {
    const bytes = Buffer.from(String(plainText || ''), 'utf8');
    const masked = Buffer.allocUnsafe(bytes.length);
    for (let i = 0; i < bytes.length; i++) {
        masked[i] = bytes[i] ^ (0x5A + (i % 17));
    }
    return masked.toString('latin1') ? Buffer.from(masked.toString('latin1'), 'latin1').toString('base64') : '';
}

function encodeMvPackBuffer(packObj) {
    const raw = Buffer.from(JSON.stringify(packObj), 'utf8');
    const deflated = zlib.deflateRawSync(raw);
    const masked = applyXor(deflated);
    return Buffer.concat([MAGIC, Buffer.from([0x01]), masked]);
}

async function promptFilePath() {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    return new Promise(resolve => {
        rl.question('请把 .txt 或 .md 规则文件拖入此窗口，然后按回车:\n> ', (answer) => {
            rl.close();
            resolve(answer);
        });
    });
}

function cleanInputPath(raw) {
    return String(raw || '').trim().replace(/^["']+|["']+$/g, '').trim();
}

async function main() {
    let inputPath = cleanInputPath(process.argv[2]);
    if (!inputPath) {
        inputPath = cleanInputPath(await promptFilePath());
    }
    if (!inputPath) {
        console.error('未提供文件路径，已退出。');
        process.exit(1);
    }
    const absPath = path.resolve(inputPath);
    if (!fs.existsSync(absPath)) {
        console.error(`找不到文件: ${absPath}`);
        process.exit(1);
    }

    const plainText = fs.readFileSync(absPath, 'utf8').replace(/^\uFEFF/, '').trim();
    if (!plainText) {
        console.error('文件内容为空，无法打包。');
        process.exit(1);
    }

    const packObj = {
        version: 1,
        createdAt: new Date().toISOString(),
        modules: {
            intimate: {
                sfx: [],
                intimateVfx: [],
                intimateRulesCipher: encodeAssistCipher(plainText),
            },
        },
    };

    const outBytes = encodeMvPackBuffer(packObj);
    const dir = path.dirname(absPath);
    const base = path.basename(absPath, path.extname(absPath));
    const outPath = path.join(dir, `${base}.mvpack`);
    fs.writeFileSync(outPath, outBytes);

    console.log('');
    console.log('打包成功！');
    console.log(`输入文本: ${absPath} (${plainText.length} 字)`);
    console.log(`输出资源包: ${outPath} (${outBytes.length} 字节)`);
    console.log('请在酒馆 月声设置 -> 备份与恢复 -> 导入 .mvpack 中选择该文件，勾选「亲密关系包」导入即可。');
}

main().catch(err => {
    console.error('打包出错:', err);
    process.exit(1);
});
