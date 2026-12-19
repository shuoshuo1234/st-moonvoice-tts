// Copyright (c) 2026 Thirteen-Moons
// Licensed under AGPL-3.0; see LICENSE for full terms
//
// ============================================================================
//  场景音效的混音规则（纯逻辑：不碰 DOM、不碰 Audio、不碰网络）
// ============================================================================
//
// 为什么单独成文件：这套规则不算少（四个文件夹、同名跨文件夹一起播、打断与解除、
// 两种触发时机），塞在 index.js 里就只能靠"真的开酒馆点一遍"来验证。抽成纯函数后，
// setup/228-test-scene-mixer.mjs 可以把每种情形在 Node 里直接跑一遍。
//
// 职责边界：
//   · **谁是哪个轨道** 由侧车决定（它是文件系统的权威），它返回 { 轨道 id: { 名字: 相对路径 } }
//   · **每个轨道怎么播** 由下面的 TRACK_RULES 决定（本文件是唯一改动点）
//   两边的轨道 id 必须一致，改一处要同时改另一处（侧车见 breeze_api.py 的 SCENE_TRACKS）。
//
// 文件名必须是 .js：侧车用 Python 的 StaticFiles 按扩展名给 MIME，.mjs 会变成
// application/octet-stream，浏览器拒绝执行模块。所以单测是把它复制成 .mjs 再 import。

/** 场景音效的轨道 id。顺序无关，但必须与侧车的 SCENE_TRACKS 一致。 */
export const TRACK_IDS = ['ambient', 'ambient1', 'event', 'event1'];

/**
 * 规则表 —— 整个功能的语义都在这张表里。
 *
 *   kind: 'ambient'  循环轨。同名保持、换名交叉淡入淡出、消息播完停。
 *   kind: 'event'    一次性音。不循环、叠在循环轨之上、自然响完。
 *
 *   volumeKey            取哪个设置的音量
 *   trigger              'every'         每次出现都响（旧行为）
 *                        'onSceneChange' 场景名变化时响一次（同一次播放内同名不重复）
 *   interruptible        该循环轨能否被事件停掉
 *   interrupts           该事件轨触发时要停掉哪些循环轨（同名不打断，见下）
 */
export const TRACK_RULES = [
    // pjy/ 根目录与 环境音效/ —— 旧世界原样不动：永远不被任何事件影响
    { id: 'ambient', kind: 'ambient', volumeKey: 'ambientSoundVolume', interruptible: false },

    // 环境音效01/ —— 第二条循环轨（BGM 这类可与环境音并存），**唯一会被事件打断的轨**
    { id: 'ambient1', kind: 'ambient', volumeKey: 'ambient1SoundVolume', interruptible: true },

    // 事件音效/ —— 旧行为：每次出现都响，不打断任何东西
    { id: 'event', kind: 'event', volumeKey: 'eventSoundVolume', trigger: 'every' },

    // 事件音效01/ —— 新行为：场景名变化时响一次；触发时打断 环境音效01
    //   为什么"变化时响一次"：GAL 格式要求每句都带场景标签，同一个场景名会在每一句
    //   重复出现。若沿用"每次出现都响"，把开门声与房间底噪同名放进来的话，
    //   每句台词都会开一次门。改成"名字变化时响一次"后，只在进入该场景时响一次。
    //   为什么"同名不打断"：同名意味着它们本就是同一场景的组成部分（房间底噪 + 开门声），
    //   不该自己人打断自己人。不同名才是"发生了别的事"（刹车 vs 车辆_行驶）→ 打断。
    { id: 'event1', kind: 'event', volumeKey: 'eventSoundVolume', trigger: 'onSceneChange', interrupts: ['ambient1'] },
];

const AMBIENT_RULES = TRACK_RULES.filter(r => r.kind === 'ambient');
const EVENT_RULES = TRACK_RULES.filter(r => r.kind === 'event');

/** 空目录：每个轨道都没有文件。 */
export function emptyCatalog() {
    const cat = {};
    for (const id of TRACK_IDS) cat[id] = {};
    return cat;
}

/**
 * 认识的后缀，**顺序即优先级**。
 *
 * 侧车返回的键是**完整文件名**（`雨声.ogg`），而标签里只有场景名（`雨声`），
 * 所以要把后缀去掉。同一个场景名有多个后缀时（`雨声.mp3` 与 `雨声.ogg` 并存），
 * 取这个数组里靠前的那个 —— 与旧版 _loadScene 的行为一致（它就是按这个顺序逐个试的）。
 * 大写后缀（`.MP3`）不在表里，匹配不上：插件一直是大小写敏感的，这里保持原样。
 */
export const SCENE_EXTS = ['.mp3', '.wav', '.ogg', '.m4a', '.aac', '.flac'];

/** 拆出场景名与后缀；后缀不认识就返回 null。 */
export function splitExt(fileName, exts = SCENE_EXTS) {
    const lower = String(fileName).toLowerCase();
    for (const e of exts) {
        if (lower.endsWith(e) && lower.length > e.length) {
            return { stem: String(fileName).slice(0, -e.length), ext: e };
        }
    }
    return null;
}

/**
 * 把「{ 真实文件名: 相对路径 }」规范化进 target（{ 场景名: url }），并按优先级去重。
 * 就地修改 target。
 */
function normalizeInto(target, files, toUrl, exts) {
    const picked = new Map();   // 场景名 -> { ext, url }
    for (const [fileName, rel] of Object.entries(files || {})) {
        const sp = splitExt(fileName, exts);
        if (!sp) continue;
        const cur = picked.get(sp.stem);
        if (cur && exts.indexOf(cur.ext) <= exts.indexOf(sp.ext)) continue;  // 已有更高优先级的后缀
        picked.set(sp.stem, { ext: sp.ext, url: toUrl(rel) });
    }
    for (const [stem, v] of picked) target[stem] = v.url;
}

/**
 * 从侧车的新字段构造目录。
 * @param {Object} tracks  { 轨道 id: { 真实文件名: pjy 下的相对路径 } }
 * @param {(rel: string) => string} toUrl 相对路径 -> 可播放的 URL
 * @param {string[]} exts 后缀优先级表（一般不用改，测试会用到）
 */
export function catalogFromTracks(tracks, toUrl = rel => rel, exts = SCENE_EXTS) {
    const cat = emptyCatalog();
    for (const id of TRACK_IDS) normalizeInto(cat[id], tracks && tracks[id], toUrl, exts);
    return cat;
}

/**
 * 从**旧版侧车**的字段构造目录 —— 兼容用。
 *
 * 旧侧车只有 paths（文件名 -> 相对路径）与 events（哪些是事件音，存的是**文件名**），
 * 于是「不在 events 里的都是环境音」。这样新插件配旧侧车就退化成今天的行为：
 * 只有 ambient / event 两条轨有内容，两个"01"轨为空 —— 新规则不会凭空生效。
 */
export function catalogFromLegacy(data, toUrl = rel => rel, exts = SCENE_EXTS) {
    const cat = emptyCatalog();
    const paths = (data && data.paths) || {};
    const events = new Set((data && data.events) || []);
    if (Object.keys(paths).length) {
        const ambient = {}, event = {};
        for (const [fileName, rel] of Object.entries(paths)) {
            (events.has(fileName) ? event : ambient)[fileName] = rel;
        }
        normalizeInto(cat.ambient, ambient, toUrl, exts);
        normalizeInto(cat.event, event, toUrl, exts);
        return cat;
    }
    // 更老的侧车连 paths 都没有，只有 scenes（全是环境音、且都在根目录）
    for (const name of (data && data.scenes) || []) cat.ambient[name] = toUrl(name);
    return cat;
}

/**
 * 混音状态。**每次播放（一条播放队列）开始时用 createMixState() 重置** ——
 * 上一轮的事件名记忆不该跨消息留着。
 *
 *   name        该轨当前请求的名字（null = 已停）
 *   lastName    事件轨上一次见到的场景名，用于 onSceneChange 判定。
 *
 * 关于"被打断之后同名会不会重启"：**会重启**。曾经有过一版"记住被打断时的名字、
 * 同名不再起播"的设计（为的是让打断效果在模型照抄同一个环境名时活下来），但作者实测
 * 认为代价更大：模型没法表达"车子重新启动"，只能靠换名字或先写 `[]` 绕。现在的取舍是
 * **同名就重启**，作者按需把环境名起得明确一些（例如用 车辆引擎声 而不是 车辆_行驶）。
 */
export function createMixState() {
    const st = {
        lastName: {},
        rSceneActive: false,
        rLineCount: 0,
        ambientStreakName: null,
        ambientStreakCount: 0,
        ambientMutedName: null,
    };
    for (const r of AMBIENT_RULES) {
        st[r.id] = { name: null, scale: 1 };
    }
    for (const r of EVENT_RULES) {
        st[r.id] = st[r.id] || {};
        st.lastName[r.id] = null;
    }
    return st;
}

function cloneState(state) {
    const next = {
        lastName: { ...(state?.lastName || {}) },
        rSceneActive: !!state?.rSceneActive,
        rLineCount: Number.isFinite(state?.rLineCount) ? state.rLineCount : 0,
        ambientStreakName: state?.ambientStreakName ?? null,
        ambientStreakCount: Number.isFinite(state?.ambientStreakCount) ? state.ambientStreakCount : 0,
        ambientMutedName: state?.ambientMutedName ?? null,
    };
    for (const r of AMBIENT_RULES) {
        const s = (state && state[r.id]) || {};
        next[r.id] = { name: s.name ?? null, scale: Number.isFinite(s.scale) ? s.scale : 1 };
    }
    return next;
}

const CROWD_AMBIENT_RE = /人群|商场|街道|市场|集市|餐厅|咖啡厅|酒吧|校园|办公室|医院|公园|车站|地铁|闹市|广场|教室|聚会|派对/;
const EXPLICIT_CLEAR_RE = /^(?:无|无声|安静|寂静|静音|停止|清空|none|silent|quiet)$/i;
const SOFT_CLEAR_CROWD_RE = /卧室|浴室|卫生间|床上|被窝|私密|暧昧|安静|寂静|无声|静音/;
const R_SCENE_NAME_RE = /抽插|打桩|口交|吮吸|手淫|指交|震动棒|舔舐|深喉|体内|粘液|射精|口爆|高潮|潮吹|插入|拔出|亲吻|解皮带|撕裂|拉链|干呕|吞咽/;

/** 判断环境底噪类型：'crowd'（公共/人声/喧闹）或 'nature'（自然白噪音/静态环境）。 */
export function classifyAmbientKind(name) {
    const s = String(name || '').trim();
    if (!s) return 'nature';
    return CROWD_AMBIENT_RE.test(s) ? 'crowd' : 'nature';
}

/** 判断标签或音效名是否属于亲密/R级音效。 */
export function isIntimateAudioName(name) {
    return R_SCENE_NAME_RE.test(String(name || '').trim());
}

/** R 级触发后自然白噪音按单条语音 4 步衰减表（第 1~3 条递减，第 4 条起静音）。 */
const R_NATURE_DECAY_SCALES = [0.6, 0.35, 0.15, 0];

/** 公共/人声类底噪常规建立期衰减（仅前 2 条语音铺垫，第 3 条起淡出静音）。 */
const CROWD_ESTABLISH_SCALES = [1, 0.75, 0];

/** 自然白噪音常规听觉疲劳保护（连续同场景多句后柔和退居二线并在第 9 条休眠）。 */
function getNormalNatureScale(lineCount) {
    if (lineCount <= 4) return 1;
    if (lineCount <= 6) return 0.7;
    if (lineCount <= 8) return 0.45;
    return 0;
}

/**
 * 在单个轨道目录中解析场景名，兼容以下常见写法：
 *   1. 精确命中（如 `雨声`、`正常抽插-2档`）
 *   2. 误带后缀（如 `雨声.ogg` -> `雨声`）
 *   3. 省略档位（如 `正常抽插` -> 存在 `正常抽插-1档..4档` 时自动匹配默认档位，>=3 档优先 2 档，否则取最低档）
 *   4. 档位分隔符不规范或超上限（如 `正常抽插2档` / `正常抽插_2档` / `正常抽插-5档` -> 规范化并夹紧到最近可用档位）
 *   5. 给无档位音效加了档位（如 `雨声-2档` -> 回退匹配 `雨声`）
 * @returns {{ matchedName: string, url: string } | null}
 */
export function resolveTrackMatch(trackMap, rawName) {
    if (!trackMap || typeof trackMap !== 'object') return null;
    const trimmed = typeof rawName === 'string' ? rawName.trim() : '';
    if (!trimmed) return null;

    if (trackMap[trimmed]) {
        return { matchedName: trimmed, url: trackMap[trimmed] };
    }

    // 去掉可能误带的音频扩展名
    const sp = splitExt(trimmed);
    const clean = sp ? sp.stem.trim() : trimmed;
    if (clean && trackMap[clean]) {
        return { matchedName: clean, url: trackMap[clean] };
    }

    // 拆分基础名与可选档位（支持 `-2档` / `－2档` / `_2档` / ` 2档` / `2档`）
    const tierMatch = clean.match(/^(.+?)(?:[-－_\s]*([1-9])\s*档)$/);
    const baseName = tierMatch ? tierMatch[1].trim() : clean;
    const reqTier = tierMatch ? parseInt(tierMatch[2], 10) : null;

    if (!baseName) return null;

    // 若带了档位，先试标准 `-N档`；再看无档位基础名是否存在（例如 `雨声-2档` -> `雨声`）
    if (reqTier !== null) {
        const canonical = `${baseName}-${reqTier}档`;
        if (trackMap[canonical]) {
            return { matchedName: canonical, url: trackMap[canonical] };
        }
    }

    // 收集该基础名下的所有档位条目
    const tiered = [];
    for (const [k, url] of Object.entries(trackMap)) {
        const m = k.match(/^(.+?)[-－_\s]*([1-9])\s*档$/);
        if (m && m[1].trim() === baseName) {
            tiered.push({ key: k, tier: parseInt(m[2], 10), url });
        }
    }

    if (tiered.length > 0) {
        tiered.sort((a, b) => a.tier - b.tier);
        if (reqTier !== null) {
            // 找最接近请求档位的可用档（例如请求 5 档而最高 4 档 -> 4 档）
            let best = tiered[0];
            let bestDiff = Math.abs(best.tier - reqTier);
            for (const item of tiered) {
                const diff = Math.abs(item.tier - reqTier);
                if (diff < bestDiff) {
                    best = item;
                    bestDiff = diff;
                }
            }
            return { matchedName: best.key, url: best.url };
        }
        // 未指定档位（如 `[正常抽插]`）：>=3 档优先 2 档（适中节奏），否则取最低档
        const preferred = tiered.length >= 3
            ? (tiered.find(t => t.tier === 2) || tiered[0])
            : tiered[0];
        return { matchedName: preferred.key, url: preferred.url };
    }

    // 带了档位但目录里只有无档位基础文件（如 `[雨声-2档]` -> `雨声`）
    if (reqTier !== null && trackMap[baseName]) {
        return { matchedName: baseName, url: trackMap[baseName] };
    }

    return null;
}

function splitSceneTokens(rawName) {
    const s = typeof rawName === 'string' ? rawName.trim() : '';
    if (!s) return [];
    const parts = s.split(/[、,，|+＋/]+/).map(p => p.trim()).filter(Boolean);
    return parts.length > 1 ? parts : [s];
}

/**
 * 算出"这一句的场景标签"该做什么。**不修改传入的 state**，返回新的状态。
 *
 * @param {Object} state    createMixState() 的结果（或上一次 planScene 返回的 state）
 * @param {string|null} rawName  场景标签内容；空字符串 / null 表示空方括号 `[]`
 * @param {Object} catalog  catalogFromTracks() / catalogFromLegacy() 的结果
 * @returns {{actions: Array, state: Object}}
 *
 * actions 三种：
 *   { kind:'ambient',      track, name, url }            播放该循环轨（同名由播放器保持不变）
 *   { kind:'ambient-stop', track, reason }              reason: 'cleared'（`[]`）| 'interrupted'（被事件打断）
 *   { kind:'event',        track, name, url }            一次性音，响一声
 */
export function planScene(state, rawName, catalog) {
    const name = typeof rawName === 'string' ? rawName.trim() : '';
    const next = cloneState(state);
    const actions = [];

    // ---- 空标签 `[]` 或显式清场词（如 `[安静]`/`[无]`）：停掉全部循环轨并重置 R 级与连续计数 ----
    const tokens = splitSceneTokens(name);
    const isExplicitClear = !name || (tokens.length === 1 && EXPLICIT_CLEAR_RE.test(tokens[0]));
    if (isExplicitClear) {
        for (const r of AMBIENT_RULES) {
            const st = next[r.id];
            if (st.name !== null) {
                actions.push({ kind: 'ambient-stop', track: r.id, reason: 'cleared' });
            }
            st.name = null;
            st.scale = 1;
        }
        next.rSceneActive = false;
        next.rLineCount = 0;
        next.ambientStreakName = null;
        next.ambientStreakCount = 0;
        next.ambientMutedName = null;
        return { actions, state: next };
    }

    // ---- 1) 事件轨：先决定触发哪些事件（旧的事件音每次出现都响；01 只在名字变化时响）
    const interruptTargets = new Map(); // targetTrackId -> Set(matchedNames)
    let triggeredRThisLine = false;
    for (const r of EVENT_RULES) {
        let hit = null;
        for (const tok of tokens) {
            hit = resolveTrackMatch(catalog?.[r.id], tok);
            if (hit) break;
        }
        const prev = next.lastName[r.id] ?? null;
        const trackKey = hit ? hit.matchedName : name;
        // 注意 lastName 要在**每次**都更新：这样 名字 A→B→A 时，第二次 A 会重新触发，
        // 因为它与"上一次见到的名字"不同。（只在真触发时更新会导致 A→B→A 时第二次 A 不响）
        next.lastName[r.id] = trackKey;
        if (!hit) continue;
        if (r.trigger === 'onSceneChange' && trackKey === prev) continue;
        actions.push({ kind: 'event', track: r.id, name: hit.matchedName, url: hit.url });
        if (r.id === 'event1' || isIntimateAudioName(hit.matchedName)) {
            triggeredRThisLine = true;
        }
        for (const target of r.interrupts || []) {
            if (!interruptTargets.has(target)) interruptTargets.set(target, new Set());
            interruptTargets.get(target).add(hit.matchedName);
        }
    }

    // ---- 2) 循环轨解析：先独立找出各轨本句命中 ----
    const ambientHits = {};
    for (const r of AMBIENT_RULES) {
        let hit = null;
        for (const tok of tokens) {
            hit = resolveTrackMatch(catalog?.[r.id], tok);
            if (hit) break;
        }
        if (hit) ambientHits[r.id] = hit;
    }

    // 若本句命中 ambient1（如抽插/节奏轨）或正在播 ambient1 且属于 R 级，则进入/维持 R 级态
    if (ambientHits.ambient1 && isIntimateAudioName(ambientHits.ambient1.matchedName)) {
        triggeredRThisLine = true;
    } else if (next.ambient1?.name && isIntimateAudioName(next.ambient1.name)) {
        triggeredRThisLine = true;
    }

    // 先处理 ambient1（节奏/第二循环轨），保持原样
    if (ambientHits.ambient1) {
        const hit = ambientHits.ambient1;
        next.ambient1.name = hit.matchedName;
        next.ambient1.scale = 1;
        actions.push({ kind: 'ambient', track: 'ambient1', name: hit.matchedName, url: hit.url, scale: 1 });
    }

    // 更新 R 级按条计数（以单条语音为单位）
    if (triggeredRThisLine || next.rSceneActive) {
        next.rSceneActive = true;
        next.rLineCount = (next.rLineCount || 0) + 1;
    }

    // ---- 3) 主环境底噪轨（ambient）生命周期与衰减控制 ----
    const ambHit = ambientHits.ambient || null;
    const prevAmbName = next.ambient.name;
    const hasSoftCrowdClear = tokens.some(tok => SOFT_CLEAR_CROWD_RE.test(tok));

    // 本句目标环境底噪名：若显式匹配了新环境音则切新名；否则沿用当前正在播的环境音
    const targetAmbName = ambHit ? ambHit.matchedName : prevAmbName;
    const targetAmbUrl = ambHit ? ambHit.url : (targetAmbName ? catalog?.ambient?.[targetAmbName] : null);

    if (targetAmbName) {
        const ambKind = classifyAmbientKind(targetAmbName);
        const switchedScene = ambHit && (ambHit.matchedName !== next.ambientStreakName);

        if (switchedScene) {
            next.ambientStreakName = ambHit.matchedName;
            next.ambientStreakCount = 1;
            next.ambientMutedName = null;
        } else if (targetAmbName === next.ambientStreakName) {
            next.ambientStreakCount = (next.ambientStreakCount || 0) + 1;
        } else {
            next.ambientStreakName = targetAmbName;
            next.ambientStreakCount = 1;
        }

        // 决定当前句的目标音量缩放（0 表示淡出停止）
        let targetScale = 1;
        let stopReason = null;

        if (ambKind === 'crowd') {
            if (next.rSceneActive) {
                targetScale = 0;
                stopReason = 'r_ducked';
                next.ambientMutedName = targetAmbName;
            } else if (!ambHit && hasSoftCrowdClear) {
                // 出现 卧室/浴室/暧昧 等私密词且未指定新环境音：清掉人群/商场等室外底噪
                targetScale = 0;
                stopReason = 'cleared';
                next.ambientMutedName = targetAmbName;
            } else if (next.ambientMutedName === targetAmbName) {
                targetScale = 0;
                stopReason = 'decayed';
            } else {
                const idx = Math.min(Math.max(0, next.ambientStreakCount - 1), CROWD_ESTABLISH_SCALES.length - 1);
                targetScale = CROWD_ESTABLISH_SCALES[idx];
                if (targetScale <= 0) {
                    stopReason = 'decayed';
                    next.ambientMutedName = targetAmbName;
                }
            }
        } else {
            // 自然白噪音类（雨声、风声、海浪等）
            if (next.rSceneActive) {
                // 进入 R 级后按单条语音 4 步衰减，第 4 条起彻底静音
                const rIdx = Math.min(Math.max(0, next.rLineCount - 1), R_NATURE_DECAY_SCALES.length - 1);
                targetScale = R_NATURE_DECAY_SCALES[rIdx];
                if (targetScale <= 0) {
                    stopReason = 'r_ducked';
                    next.ambientMutedName = targetAmbName;
                }
            } else if (next.ambientMutedName === targetAmbName) {
                targetScale = 0;
                stopReason = 'decayed';
            } else {
                targetScale = getNormalNatureScale(next.ambientStreakCount);
                if (targetScale <= 0) {
                    stopReason = 'decayed';
                    next.ambientMutedName = targetAmbName;
                }
            }
        }

        if (targetScale <= 0) {
            if (prevAmbName !== null) {
                actions.push({ kind: 'ambient-stop', track: 'ambient', reason: stopReason || 'decayed' });
            }
            next.ambient.name = null;
            next.ambient.scale = 1;
        } else if (targetAmbUrl) {
            const needPlayOrAdjust = (prevAmbName !== targetAmbName) || (Math.abs((next.ambient.scale ?? 1) - targetScale) > 0.001) || !!ambHit;
            next.ambient.name = targetAmbName;
            next.ambient.scale = targetScale;
            if (needPlayOrAdjust) {
                actions.push({ kind: 'ambient', track: 'ambient', name: targetAmbName, url: targetAmbUrl, scale: targetScale });
            }
        }
    }

    // ---- 4) 打断：事件轨触发时停掉它负责的循环轨（同名不打断） ----
    // 被停掉的轨**不做"记住"**：后面再请求同名就会正常重新起播（作者实测后选的取舍，
    // 见 createMixState 的注释）。所以这里只发停轨动作、清掉 name 即可。
    for (const [target, eventNames] of interruptTargets.entries()) {
        const st = next[target];
        const playing = st.name;
        if (!playing) continue;              // 本来就没在播，没什么可打断
        if (eventNames.has(playing)) continue; // 同名不打断自己人（房间底噪 + 开门声这种）
        actions.push({ kind: 'ambient-stop', track: target, reason: 'interrupted' });
        st.name = null;
        st.scale = 1;
    }

    return { actions, state: next };
}

/**
 * 将单个轨道目录中的文件名合并同基础名的档位（如 `正常抽插-1档..4档` -> `正常抽插-1档~4档`），
 * 并按是否包含亲密/NSFW音效过滤，返回适合写入提示词清单的名称数组。
 */
export function compactTrackNames(trackMap, { includeIntimate = true } = {}) {
    const rawNames = Object.keys(trackMap || {}).filter(Boolean);
    const tieredGroups = new Map(); // baseName -> Set(tier)
    const plains = [];

    for (const name of rawNames) {
        if (!includeIntimate && isIntimateAudioName(name)) continue;
        const m = name.match(/^(.+?)[-－_\s]*([1-9])\s*档$/);
        if (m) {
            const base = m[1].trim();
            const tier = parseInt(m[2], 10);
            if (!tieredGroups.has(base)) tieredGroups.set(base, new Set());
            tieredGroups.get(base).add(tier);
        } else {
            plains.push(name);
        }
    }

    const result = [];
    const seen = new Set();
    for (const [base, tierSet] of tieredGroups.entries()) {
        const tiers = [...tierSet].sort((a, b) => a - b);
        const label = tiers.length >= 2
            ? `${base}-${tiers[0]}档~${tiers[tiers.length - 1]}档`
            : `${base}-${tiers[0]}档`;
        result.push(label);
        seen.add(base);
    }
    for (const p of plains) {
        if (!seen.has(p)) result.push(p);
    }
    return result.sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'));
}

/**
 * 将 4 轨音效目录格式化为带轨道说明的提示词清单文本（供「从侧车一键同步 4 轨清单」使用）。
 */
export function formatSceneListByTracks(catalog, { includeIntimate = true } = {}) {
    const sections = [
        { id: 'ambient', title: '#### 环境底噪（ambient，循环背景，同场景可保持；切到安静室内可留空 `[]`）：' },
        { id: 'ambient1', title: '#### 节奏与第二循环轨（ambient1，可与环境底噪用 `、` 并存，带档位按强度选 `-1档~4档`）：' },
        { id: 'event', title: '#### 瞬时事件音（event，动作发生的那一句叠加响一次，不打断底噪）：' },
        { id: 'event1', title: '#### 转折/打断事件音（event1，变化时响一次，并自动打断节奏轨 ambient1）：' },
    ];
    const lines = [];
    for (const sec of sections) {
        const items = compactTrackNames(catalog?.[sec.id], { includeIntimate });
        if (!items.length) continue;
        lines.push(sec.title);
        lines.push(items.join('、'));
    }
    return lines.join('\n');
}

/**
 * 这个名字是不是"事件音"（属于任一事件轨）。播放列表分段时用它把事件行单独成段 ——
 * 事件音只是叠上去响一声，不该把正在播的循环轨切断重来。
 * 目录没加载时返回 false（按循环音处理，等同旧行为）。
 */
export function isEventName(catalog, name) {
    const tokens = splitSceneTokens(name);
    if (!tokens.length || !catalog) return false;
    return EVENT_RULES.some(r => tokens.some(tok => !!resolveTrackMatch(catalog[r.id], tok)));
}

/** 该名字在任一循环轨里有文件吗（调试/文档用）。 */
export function hasAmbient(catalog, name) {
    const tokens = splitSceneTokens(name);
    if (!tokens.length || !catalog) return false;
    return AMBIENT_RULES.some(r => tokens.some(tok => !!resolveTrackMatch(catalog[r.id], tok)));
}
