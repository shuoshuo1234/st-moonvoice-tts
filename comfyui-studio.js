// Copyright (c) 2026 Thirteen-Moons / shuoshuo1234
// Licensed under AGPL-3.0; see LICENSE for full terms
//
// ComfyUI MOSS + SnapRef-Moss 调度客户端、默认 2 步 API 工作流、立绘与 CPU 抠图接口。

export const IMAGE_FREQ_MODES = [
    {
        id: 'rich',
        label: '每层 1~2 张（推荐 · 剧情关键节点分镜）',
        rule: '- **出图数量（硬性）**：本层正文请输出 **1~2 张**插画（**至少 1 张**，剧情跨段或有转场/情绪变化时输出 2 张），分散插在对应段落后单独成行，避免连续两段堆叠。',
    },
    {
        id: 'every',
        label: '每层 1 张（稳定每轮核心瞬间必出 1 张）',
        rule: '- **出图数量（硬性）**：本层正文**必须恰好输出 1 张**插画，选取本轮最具画面感的核心瞬间，在对应段落后单独成行输出。',
    },
    {
        id: 'dense',
        label: '每层 2~3 张（密集分镜 · 动作/场景切换）',
        rule: '- **出图数量（硬性）**：本层正文**必须输出 2~3 张**插画（不少于 2 张、不超过 3 张），按剧情前/中/后段均匀分散插入，覆盖不同动作、神态或场景，避免堆叠在一起。',
    },
    {
        id: 'manga',
        label: '每层 3~4 张（连环画模式 · 高密度配图）',
        rule: '- **出图数量（硬性）**：本层正文**必须输出 3~4 张**插画（不少于 3 张、不超过 4 张），随场景切换、动作推进与特写均匀穿插在各段落后，避免堆叠在一起。',
    },
    {
        id: 'restrained',
        label: '每层 0~1 张（克制 · 仅转场或高潮出图）',
        rule: '- **出图数量（克制）**：本层仅在地点切换、新服装亮相、情绪剧烈转折或关键动作节点输出 **0~1 张**插画；纯闲聊或镜头无变化时可不输出。',
    },
    {
        id: 'off',
        label: '暂停 AI 出图（0 张 · 不主动输出画面标签）',
        rule: '',
    },
];

export function buildImageAssistPrompt(customRules = '', freqMode = 'rich') {
    const mode = IMAGE_FREQ_MODES.find(m => m.id === freqMode) || IMAGE_FREQ_MODES[0];
    if (mode.id === 'off') {
        return '【剧情插画控制】本轮请专注正文叙事，不要输出 `[画面|...]` 插画标签。';
    }
    const base = String(customRules || '').trim() || DEFAULT_IMAGE_ASSIST_RULES;
    // 按所选频率档位动态替换当前/旧版频率行，避免出现两条冲突的出图数量指令
    const lines = base.split('\n');
    const freqIdx = lines.findIndex(l => {
        const t = l.trim();
        return l.includes('**出图数量')
            || l.includes('**克制频率**')
            || l.includes('出图数量要求')
            || /^-\s*\*\*[^*]*频率/.test(t)
            || (/^1\.\s*/.test(t) && (t.includes('独立成行') || t.includes('出图')));
    });
    if (freqIdx >= 0) {
        lines[freqIdx] = mode.rule;
        return lines.join('\n');
    }
    return `${mode.rule}\n（若下文出现旧的出图张数或“仅在显著变化/不刷屏”描述，一律以上方「出图数量」为准。）\n\n${base}`;
}

export const DEFAULT_IMAGE_ASSIST_RULES = `## 剧情插画输出规范（MOSS-Image + SnapRef）

**篇幅与视角隔离**：完全遵守原预设的人称（如第三人称）、文风与**正文字数区间**，严禁因插画规则缩短正文；以下“机位/POV”仅指图片镜头，不得改变小说叙事人称。

### 1. 格式与数量
- 单行独立成行：\`[画面|主角名|fidelity=数值]“全中文自然语言画面描述”\`（禁与语音标签混写，禁出现在思维链/规划栏/附页）。
- **主角名**：默认填单一已设定主角（锁死人脸，含过肩/局部前景/主观 POV）；仅多人正脸同框或纯空镜填 \`无\`。
- **fidelity**：常态省略或 \`1.0\`；换装、衣着变动或亲密高张力场景填 \`0.55~0.65\`（常规 \`0.60\`，大幅姿态/裸露变化 \`0.55\`）；主角为 \`无\` 时省略。
- **出图数量（硬性）**：本层正文请输出 **1~2 张**插画（**至少 1 张**，剧情跨段或有转场/情绪变化时输出 2 张），分散插在对应段落后单独成行，避免连续两段堆叠。

### 2. 多角色与机位
- 首选**单主角 + 对方局部前景**（手/肩臂/虚化背影），**严禁画出 \`{{user}}\`/“我”的正脸**。
- 双核心非玩家角色仅在强冲突或深度亲密时用**正反打**；优先跨回合交替，仅当目标 ≥2 张时可同楼分段落切换。
- 仅全景必需多人正脸同框时主角填 \`无\`，并写清各方发色、服装与左右站位。

### 3. 描述硬约束
- 禁画风/媒介词（插件自动注入）；引号内**禁出现角色专有名**（改用他/她或代称）。
- 所见即所得，**禁镜面倒影**；主角非 \`无\` 时保正面或 3/4 侧面、中近景，避免纯背影/遮脸。
- 单图只写 **1 个清晰姿态 + 1 个表情 + 1 组简单光源**；单人常态勿重复固化发色瞳色与固有服装。
- 禁英文 Tag（\`1girl\`、\`best quality\`）、画质词（\`masterpiece\`、\`超高清\`）与 \`(词:1.2)\` 权重，用直观视觉名词。
- **亲密/高张力场景**：用 POV 或近景/半身微俯仰机位留住面部与重点互动区；细写眼神、唇瓣、泛红、汗光、呼吸与衣物状态（半褪/敞开/褶皱）及空间方位，直白具象不堆叠复杂交叉肢体；配床头暖光、侧逆光或浴室柔光。

### 4. 单段格式切片（非正文长度参考，多图请用多段正文隔开）
- 常态：\`[画面|林晚]“中近景微仰。她坐在午后窗台边轻托下巴，眼神微垂浅笑，暖光穿过树叶在肩侧落下光斑。”\`
- 换装：\`[画面|林晚|fidelity=0.60]“全身偏远景。她站在落地窗前整理深青色丝绒长裙与米色披肩，神情新奇羞怯，晨光照亮褶皱。”\`
- 双人 POV：\`[画面|林晚]“过肩近景。前景虚化出青年深色袖口与手背，焦点在她微仰的脸庞上，耳尖泛红轻攥衣领，暖灯勾勒轮廓。”\`
- 同框：\`[画面|无]“中全景。咖啡馆内两人对坐，左黑短发青年灰风衣神情冷峻，右栗短发少年米白毛衣前倾递便签，窗外雨夜街灯。”\``;

export const PRESET_CONFLICT_AUDIT_GUIDE = `我将发给你一份我从 SillyTavern 原版导出的预设 JSON（请确认是原版完整导出，避免字段缺失）。
我已经启用了「月声辅助」插件，由插件统一向你注入【对白语音格式 [角色|性别-年龄段][情感][场景]“台词”】与【剧情插画格式 [画面|主角名|fidelity=数值]“描述”】。
请你帮我检查这份预设中是否存在会与月声冲突的规则（例如：自带的台词引号规范、自带的其他生图标签如 <bbi_image>、强制禁止方括号输出等），只列出冲突条目的名称、位置和精简修改建议，不要自行省略预设原有的文风与剧情设定。准备好了请向我索要原版预设。`;

export const COMFY_SIZE_PRESETS = [
    { id: '1024x1024', label: '1:1 方图 (1024×1024)', width: 1024, height: 1024 },
    { id: '768x1024', label: '3:4 立绘 (768×1024)', width: 768, height: 1024 },
    { id: '832x1248', label: '2:3 竖图 (832×1248)', width: 832, height: 1248 },
    { id: '1024x768', label: '4:3 横图 (1024×768)', width: 1024, height: 768 },
    { id: '1280x720', label: '16:9 横幅 (1280×720)', width: 1280, height: 720 },
    { id: 'custom', label: '自定义宽高', width: 1024, height: 1024 },
];

export const CHASSIS_CORPUS_GROUPS = [
    {
        id: 'species',
        label: '种族 / 物种',
        tags: ['人类', '兽人', '熊猫兽人', '猫耳兽人', '犬狼兽人', '龙族', '精灵', '恶魔', '天使', '鬼魂幽灵', '机械人偶', '史莱姆拟人'],
    },
    {
        id: 'age',
        label: '年龄区间',
        tags: ['婴幼儿', '幼年', '少年', '青年', '成年', '中年', '老年'],
    },
    {
        id: 'build',
        label: '体型轮廓',
        tags: ['娇小', '纤瘦', '标准体型', '微胖', '圆润肉感', '壮硕肌肉', '高挑'],
    },
    {
        id: 'ratio',
        label: '头身比例',
        tags: ['二头身Q版', '三头身萌系', '四头身', '五头身', '六头身', '七头身以上', '头身比1:2', '比例1:1:1'],
    },
    {
        id: 'texture',
        label: '材质与状态',
        tags: ['毛绒质感', '蓬松兽毛', '细密鳞片', '半透明灵体', '幽光漂浮', '光滑肌理', '金属机械感', '瓷器光泽', '湿润反光'],
    },
];

export const BUILTIN_CHASSIS_GROUP_IDS = new Set(['species', 'age', 'build', 'ratio', 'texture']);
const _escCh = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function renderSelectedChassisBarHtml(activeSet) {
    const tags = Array.from(activeSet || []).filter(Boolean);
    if (!tags.length) return '<span class="mv-chassis-sel-empty">暂未选择底盘词</span>';
    return tags.map((t, i) => `<span class="mv-chassis-sel-chip" data-tag="${_escCh(t)}" data-idx="${i}" title="按住拖拽调整顺序"><span class="mv-chassis-sel-grip">⋮⋮</span><span class="mv-chassis-sel-text">${_escCh(t)}</span><button type="button" class="mv-chassis-sel-rm" data-rm-tag="${_escCh(t)}" title="移除">×</button></span>`).join('');
}

export function bindSelectedChassisBarEvents(barEl, activeSet, onMutate) {
    if (!barEl) return;
    barEl.querySelectorAll('.mv-chassis-sel-rm').forEach(btn => {
        btn.addEventListener('pointerdown', e => e.stopPropagation());
        btn.onclick = e => { e.stopPropagation(); const t = btn.dataset.rmTag || ''; if (t) { activeSet.delete(t); onMutate?.(); } };
    });
    barEl.querySelectorAll('.mv-chassis-sel-chip').forEach(chip => {
        chip.onpointerdown = e => {
            if ((e.button !== 0 && e.pointerType === 'mouse') || e.target.closest('.mv-chassis-sel-rm')) return;
            const from = Number(chip.dataset.idx);
            if (!Number.isInteger(from)) return;
            const sx = e.clientX, sy = e.clientY;
            let drag = false, over = -1;
            const clr = () => barEl.querySelectorAll('.is-drag-over').forEach(el => el.classList.remove('is-drag-over'));
            const hit = (x, y) => {
                let idx = -1, best = Infinity;
                barEl.querySelectorAll('.mv-chassis-sel-chip').forEach((el, i) => {
                    const r = el.getBoundingClientRect();
                    const d = (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) ? 0 : Math.hypot(x - (r.left + r.right) / 2, y - (r.top + r.bottom) / 2);
                    if (d < best) { best = d; idx = i; }
                });
                return idx;
            };
            const onMove = ev => {
                if (!drag && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return;
                if (!drag) { drag = true; chip.classList.add('is-dragging'); try { chip.setPointerCapture(ev.pointerId); } catch {} }
                ev.preventDefault();
                const i = hit(ev.clientX, ev.clientY);
                if (i !== over) { clr(); over = i; if (over >= 0 && over !== from) barEl.querySelectorAll('.mv-chassis-sel-chip')[over]?.classList.add('is-drag-over'); }
            };
            const onUp = ev => {
                window.removeEventListener('pointermove', onMove);
                window.removeEventListener('pointerup', onUp);
                window.removeEventListener('pointercancel', onUp);
                if (!drag) return;
                chip.classList.remove('is-dragging'); clr();
                try { chip.releasePointerCapture(ev.pointerId); } catch {}
                const to = over >= 0 ? over : hit(ev.clientX, ev.clientY);
                if (to >= 0 && to !== from) {
                    const arr = Array.from(activeSet);
                    const [mv] = arr.splice(from, 1);
                    if (mv !== undefined) { arr.splice(to, 0, mv); activeSet.clear(); arr.forEach(t => activeSet.add(t)); onMutate?.(); }
                }
            };
            window.addEventListener('pointermove', onMove, { passive: false });
            window.addEventListener('pointerup', onUp);
            window.addEventListener('pointercancel', onUp);
        };
    });
}

export function getChassisGroups(cfg = {}) {
    const raw = Array.isArray(cfg?.chassisGroups) && cfg.chassisGroups.length
        ? cfg.chassisGroups
        : CHASSIS_CORPUS_GROUPS;
    const groups = raw.map((g, idx) => ({
        id: String(g?.id || `grp_${idx}`).trim(),
        label: String(g?.label || '未命名分类').trim(),
        tags: [...new Set((Array.isArray(g?.tags) ? g.tags : []).map(t => String(t || '').trim()).filter(Boolean))],
    }));
    const legacyCustom = Array.isArray(cfg?.customChassisTags)
        ? cfg.customChassisTags.map(t => String(t || '').trim()).filter(Boolean)
        : [];
    if (legacyCustom.length) {
        let customGrp = groups.find(g => g.id === 'custom' || g.label === '自定义词条');
        if (!customGrp) {
            customGrp = { id: 'custom', label: '自定义词条', tags: [] };
            groups.push(customGrp);
        }
        for (const t of legacyCustom) {
            if (!customGrp.tags.includes(t)) customGrp.tags.push(t);
        }
    }
    return groups;
}

export function saveChassisGroups(cfg = {}, groups = []) {
    if (!cfg || typeof cfg !== 'object') return;
    cfg.chassisGroups = (Array.isArray(groups) ? groups : []).map((g, idx) => ({
        id: String(g?.id || `grp_${idx}`).trim(),
        label: String(g?.label || '未命名分类').trim(),
        tags: [...new Set((Array.isArray(g?.tags) ? g.tags : []).map(t => String(t || '').trim()).filter(Boolean))],
    }));
    const customGrp = cfg.chassisGroups.find(g => g.id === 'custom' || g.label === '自定义词条');
    cfg.customChassisTags = customGrp ? [...customGrp.tags] : [];
}

export function getCharChassisTags(cfg = {}, cardId = 'default', charName = '') {
    const cleanName = String(charName || '').trim();
    if (!cleanName) return [];
    const map = cfg?.charChassisMap?.[cardId || 'default'];
    if (!map || typeof map !== 'object') return [];
    let list = map[cleanName];
    if (!Array.isArray(list)) {
        const matchedKey = Object.keys(map).find(k => String(k || '').trim() === cleanName);
        if (matchedKey) list = map[matchedKey];
    }
    return Array.isArray(list) ? list.filter(Boolean) : [];
}

export function setCharChassisTags(cfg = {}, cardId = 'default', charName = '', tags = []) {
    const cleanName = String(charName || '').trim();
    if (!cfg || !cleanName) return;
    if (!cfg.charChassisMap || typeof cfg.charChassisMap !== 'object') cfg.charChassisMap = {};
    const cid = cardId || 'default';
    if (!cfg.charChassisMap[cid] || typeof cfg.charChassisMap[cid] !== 'object') cfg.charChassisMap[cid] = {};
    // 清理可能带有前后空格的旧键，保证读写统一
    Object.keys(cfg.charChassisMap[cid]).forEach(k => {
        if (k !== cleanName && String(k || '').trim() === cleanName) {
            delete cfg.charChassisMap[cid][k];
        }
    });
    const clean = [...new Set((tags || []).map(t => String(t || '').trim()).filter(Boolean))];
    if (clean.length) cfg.charChassisMap[cid][cleanName] = clean;
    else delete cfg.charChassisMap[cid][cleanName];
}

export function mergePromptWithChassis({ prompt = '', styleTag = '', chassisTags = [] } = {}) {
    const rawPrompt = String(prompt || '').trim();
    const stylePrefix = String(styleTag || '').trim();
    const cleanChassis = [...new Set((chassisTags || []).map(t => String(t || '').trim()).filter(Boolean))];

    // 过滤掉正文开头已经出现的重复底盘词，避免双倍堆叠
    const dedupChassis = cleanChassis.filter(tag => !rawPrompt.startsWith(tag) && !rawPrompt.includes(`${tag}，`) && !rawPrompt.includes(`${tag},`));
    const headParts = [];
    if (stylePrefix && !rawPrompt.startsWith(stylePrefix)) headParts.push(stylePrefix);
    headParts.push(...dedupChassis);

    if (!headParts.length) return rawPrompt;
    return rawPrompt ? `${headParts.join('，')}，${rawPrompt}` : headParts.join('，');
}

export function extractAgeLabelFromTag(tag = '') {
    const clean = String(tag || '').trim();
    if (!clean || clean === '中性-未定') return '';
    const parts = clean.split('-');
    const age = (parts[1] || parts[0] || '').trim();
    if (!age || age === '未定') return '';
    return age;
}

export function extractSpeciesLabel(chassisTags = [], cfg = {}) {
    const tags = Array.isArray(chassisTags) ? chassisTags.map(t => String(t || '').trim()).filter(Boolean) : [];
    if (!tags.length) return '';
    const groups = getChassisGroups(cfg);
    const speciesGrp = groups.find(g => g.id === 'species' || String(g.label || '').includes('种族'));
    const speciesSet = new Set(speciesGrp?.tags || []);
    return tags.find(t => speciesSet.has(t)) || '';
}

export function applyRoleAgeReplacement(promptText, {
    refCharName = '',
    roleTagMap = {},
    roleSpeciesMap = {},
    replaceAge = true,
    useQuantifier = true,
    quantifierFirstOnly = true,
    firstSpecies = false,
    replacePrimary = false,
} = {}) {
    let text = String(promptText || '').trim();
    if (!text) return '';
    if (replacePrimary && refCharName) {
        const refTag = String(roleTagMap?.[refCharName] || '');
        const pronoun = refTag.startsWith('女') ? '她' : '他';
        const escRef = refCharName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        text = text.replace(new RegExp(escRef, 'g'), pronoun);
    }
    if (!replaceAge || !roleTagMap || typeof roleTagMap !== 'object') return text;
    const entries = Object.entries(roleTagMap)
        .filter(([name, tag]) => name && name !== refCharName && extractAgeLabelFromTag(tag))
        .sort((a, b) => b[0].length - a[0].length);
    for (const [name, tag] of entries) {
        const ageWord = extractAgeLabelFromTag(tag);
        if (!ageWord) continue;
        const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp(esc, 'g');
        let occ = 0;
        text = text.replace(re, (match, offset, full) => {
            const isFirst = occ === 0;
            occ += 1;
            const species = (firstSpecies && isFirst) ? String(roleSpeciesMap?.[name] || '').trim() : '';
            const wantQuant = useQuantifier && (!quantifierFirstOnly || isFirst);
            const before = full.slice(Math.max(0, offset - 3), offset);
            const hasPrevQuant = /(?:[一二两三四五六七八九十几半这那某每]|[位名个只条])$/.test(before);
            const quant = (wantQuant && !hasPrevQuant) ? (species ? '一个' : '一名') : '';
            return `${quant}${species}${ageWord}`;
        });
    }
    return text;
}

export const DEFAULT_SLIDER_LORAS = [
    { id: 'weight', label: '体重', loraName: '', min: -10, max: 10, step: 0.1 },
    { id: 'muscle', label: '肌肉', loraName: '', min: -10, max: 10, step: 0.1 },
    { id: 'chest', label: '胸部', loraName: '', min: -10, max: 10, step: 0.1 },
    { id: 'body_part', label: '特殊部位尺寸', loraName: '', min: -10, max: 10, step: 0.1 },
];

export function getSliderLoraDefs(cfg = {}) {
    const custom = Array.isArray(cfg?.sliderLoraDefs) ? cfg.sliderLoraDefs : null;
    if (!custom || !custom.length) {
        return DEFAULT_SLIDER_LORAS.map(d => ({ ...d }));
    }
    return custom.map(d => ({
        id: String(d?.id || '').trim() || `slider_${Math.random().toString(36).slice(2, 7)}`,
        label: String(d?.label || '自定义滑块').trim(),
        loraName: String(d?.loraName || '').trim(),
        min: Number.isFinite(Number(d?.min)) ? Number(d.min) : -10,
        max: Number.isFinite(Number(d?.max)) ? Number(d.max) : 10,
        step: Number.isFinite(Number(d?.step)) && Number(d.step) > 0 ? Number(d.step) : 0.1,
        isDefault: Boolean(d?.isDefault),
    }));
}

export function getCharSliderLoraValues(cfg = {}, cardId = 'default', charName = '') {
    if (!charName) return {};
    const map = cfg?.charSliderLoraMap?.[cardId || 'default'];
    const obj = map?.[charName];
    return (obj && typeof obj === 'object') ? { ...obj } : {};
}

export function setCharSliderLoraValues(cfg = {}, cardId = 'default', charName = '', valuesObj = {}) {
    if (!cfg || !charName) return;
    if (!cfg.charSliderLoraMap || typeof cfg.charSliderLoraMap !== 'object') cfg.charSliderLoraMap = {};
    const cid = cardId || 'default';
    if (!cfg.charSliderLoraMap[cid] || typeof cfg.charSliderLoraMap[cid] !== 'object') cfg.charSliderLoraMap[cid] = {};
    const clean = {};
    for (const [k, v] of Object.entries(valuesObj || {})) {
        const num = Number(v);
        if (Number.isFinite(num) && Math.abs(num) > 0.001) {
            clean[k] = Math.max(-10, Math.min(10, Math.round(num * 100) / 100));
        }
    }
    if (Object.keys(clean).length) cfg.charSliderLoraMap[cid][charName] = clean;
    else delete cfg.charSliderLoraMap[cid][charName];
}

export function buildActiveSliderLoraSlots(cfg = {}, valuesObj = {}) {
    const defs = getSliderLoraDefs(cfg);
    const slots = [];
    for (const d of defs) {
        if (!d.loraName) continue;
        const val = Number(valuesObj?.[d.id] ?? 0);
        if (!Number.isFinite(val) || Math.abs(val) <= 0.001) continue;
        const clamped = Math.max(d.min, Math.min(d.max, val));
        slots.push({ name: d.loraName, strength: Math.round(clamped * 100) / 100, label: d.label });
    }
    return slots;
}

export function buildChassisCorpusPromptText(cfg = {}, cardId = 'default') {
    const groups = getChassisGroups(cfg);
    const lines = groups.filter(g => g.tags.length).map(g => `- **${g.label}**：${g.tags.join(' / ')}`);

    const boundMap = cfg?.charChassisMap?.[cardId || 'default'];
    if (boundMap && typeof boundMap === 'object') {
        const boundEntries = Object.entries(boundMap)
            .filter(([, arr]) => Array.isArray(arr) && arr.length > 0)
            .map(([ch, arr]) => `${ch}：${arr.join('，')}`);
        if (boundEntries.length) {
            lines.push(`- **当前角色卡已绑定底盘（请直接沿用）**：${boundEntries.join('；')}`);
        }
    }
    return lines.join('\n');
}

export const DEFAULT_MOSS_2STEP_WORKFLOW = {
    '1': {
        inputs: { filename_prefix: 'moonvoice_moss_2step', images: ['2', 0] },
        class_type: 'SaveImage',
        _meta: { title: 'Output' },
    },
    '2': {
        inputs: { samples: ['10', 0], vae: ['5', 0] },
        class_type: 'VAEDecode',
        _meta: { title: 'Decode (MOSS VAE)' },
    },
    '3': {
        inputs: { width: ['19', 0], height: ['15', 0], batch_size: 1 },
        class_type: 'EmptyFlux2LatentImage',
        _meta: { title: 'MOSS latent (size)' },
    },
    '4': {
        inputs: { clip_name: 'qwen3.5_9b_w4a8_gptq.safetensors', type: 'moss_image', device: 'default' },
        class_type: 'CLIPLoader',
        _meta: { title: 'Load MOSS text encoder (Qwen3.5 9B)' },
    },
    '5': {
        inputs: { vae_name: 'flux2-vae.safetensors' },
        class_type: 'VAELoader',
        _meta: { title: 'Load MOSS VAE (FLUX.2, small decoder)' },
    },
    '6': {
        inputs: { sigmas: '1.0, 0.91, 0.0' },
        class_type: 'ManualSigmas',
        _meta: { title: '2-step schedule' },
    },
    '7': {
        inputs: {
            adapter: 'snapref_moss_v1_pre1.safetensors',
            reference_1: 'none',
            strength: 1,
            fidelity: 1,
            weight_1: 1,
            reference_2: 'none',
            weight_2: 1,
            reference_3: 'none',
            weight_3: 1,
            reference_4: 'none',
            weight_4: 1,
            model: ['8', 0],
            vae: ['5', 0],
        },
        class_type: 'SnapRefMoss',
        _meta: { title: 'SnapRef Moss' },
    },
    '8': {
        inputs: {
            lora_name: 'moss\\加速\\sft\\moss_sft_2step_rank_64_lora_comfyui.safetensors',
            strength_model: 1,
            model: ['17', 0],
        },
        class_type: 'LoraLoaderModelOnly',
        _meta: { title: '2-step LoRA (strength 1.0, keep it)' },
    },
    '9': {
        inputs: { sampler_name: 'euler' },
        class_type: 'KSamplerSelect',
        _meta: { title: 'Sampler: euler' },
    },
    '10': {
        inputs: {
            noise: ['12', 0],
            guider: ['14', 0],
            sampler: ['9', 0],
            sigmas: ['6', 0],
            latent_image: ['3', 0],
        },
        class_type: 'SamplerCustomAdvanced',
        _meta: { title: 'MOSS · 2 steps' },
    },
    '11': {
        inputs: { value: '' },
        class_type: 'PrimitiveStringMultiline',
        _meta: { title: 'Prompt' },
    },
    '12': {
        inputs: { noise_seed: 4242 },
        class_type: 'RandomNoise',
        _meta: { title: 'Seed' },
    },
    '14': {
        inputs: { model: ['7', 0], conditioning: ['18', 0] },
        class_type: 'BasicGuider',
        _meta: { title: 'CFG 1: no negative pass' },
    },
    '15': {
        inputs: { value: 1024 },
        class_type: 'PrimitiveInt',
        _meta: { title: 'Height (multiple of 16)' },
    },
    '17': {
        inputs: { unet_name: 'moss\\moss_image_sft_int8_convrot.safetensors', weight_dtype: 'default' },
        class_type: 'UNETLoader',
        _meta: { title: 'Load MOSS-Image SFT' },
    },
    '18': {
        inputs: { text: ['11', 0], clip: ['4', 0] },
        class_type: 'CLIPTextEncode',
        _meta: { title: 'Prompt → MOSS conditioning' },
    },
    '19': {
        inputs: { value: 1024 },
        class_type: 'PrimitiveInt',
        _meta: { title: 'Width (multiple of 16)' },
    },
};

export function alignDim16(val, fallback = 1024) {
    const n = Math.round(Number(val) || fallback);
    const clamped = Math.max(256, Math.min(2048, n));
    return Math.round(clamped / 16) * 16;
}

export function resolveSeedValue(cfg = {}) {
    const mode = cfg.seedMode || 'random';
    if (mode === 'fixed') {
        const n = Number(cfg.fixedSeed);
        if (Number.isFinite(n) && n >= 0) return Math.floor(n);
    }
    if (mode === 'lock') {
        const n = Number(cfg.lastSeed);
        if (Number.isFinite(n) && n >= 0) return Math.floor(n);
    }
    return Math.floor(Math.random() * 900000000000000) + 100000;
}

/**
 * 解析剧情文本或画面标签里的换装参数覆盖（如 fidelity=0.65 / [换装:0.6] / 换装）。
 */
export function parseComfyPromptOverrides(rawText, defaultFidelity = 1.0) {
    const text = String(rawText || '');
    let fidelity = Number.isFinite(Number(defaultFidelity)) ? Number(defaultFidelity) : 1.0;
    const fidMatch = text.match(/(?:fidelity\s*[=:]\s*|换装\s*[:：]\s*)([01](?:\.\d+)?)/i);
    if (fidMatch) {
        const parsed = parseFloat(fidMatch[1]);
        if (Number.isFinite(parsed)) fidelity = Math.max(0, Math.min(1, parsed));
    } else if (/\[?\s*换装\s*\]?/.test(text)) {
        fidelity = Math.min(fidelity, 0.65);
    }
    const cleanPrompt = text
        .replace(/\[?\s*(?:fidelity\s*[=:]\s*[01](?:\.\d+)?|换装(?:\s*[:：]\s*[01](?:\.\d+)?)?)\s*\]?/gi, '')
        .trim();
    return { prompt: cleanPrompt, fidelity };
}

/**
 * 从正文中提取 [画面|主角名|fidelity=数值]“画面描述” 指令（兼容中英文双引号与 HTML &quot;）。
 */
export function extractImageDirectives(rawText) {
    const text = String(rawText || '');
    const re = /\[画面\|([^\]|<\n]+?)(?:\|fidelity\s*=\s*([01](?:\.\d+)?))?\]\s*(?:<q[^>]*>\s*)?(?:“([^”<\n]+)”|"([^"<\n]+)"|&quot;([^&<\n]+)&quot;)(?:\s*<\/q>)?/gi;
    const list = [];
    let m;
    let idx = 0;
    while ((m = re.exec(text)) !== null) {
        const rawChar = (m[1] || '').trim();
        const charName = (!rawChar || rawChar === '无' || rawChar === '风景') ? '' : rawChar;
        const fidRaw = m[2] !== undefined ? parseFloat(m[2]) : null;
        const fidelity = fidRaw !== null && Number.isFinite(fidRaw) ? Math.max(0, Math.min(1, fidRaw)) : null;
        const prompt = (m[3] || m[4] || m[5] || '').trim();
        if (!prompt) continue;
        list.push({
            index: idx++,
            fullMatch: m[0],
            charName,
            fidelity,
            prompt,
        });
    }
    return list;
}

/**
 * 构建提交给 ComfyUI 的 API 工作流字典，支持默认 2 步工作流与用户导入自定义工作流。
 */
export function buildComfyWorkflow(cfg = {}, overrides = {}) {
    let base = DEFAULT_MOSS_2STEP_WORKFLOW;
    if (cfg.workflowMode === 'custom' && cfg.customWorkflowJson) {
        try {
            const parsed = typeof cfg.customWorkflowJson === 'string'
                ? JSON.parse(cfg.customWorkflowJson)
                : cfg.customWorkflowJson;
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                base = parsed;
            }
        } catch {}
    }

    const wf = JSON.parse(JSON.stringify(base));
    const width = alignDim16(overrides.width ?? cfg.width ?? 1024, 1024);
    const height = alignDim16(overrides.height ?? cfg.height ?? 1024, 1024);
    const seed = overrides.seed !== undefined ? Number(overrides.seed) : resolveSeedValue(cfg);
    const strength = Math.max(0, Math.min(2, Number(overrides.strength ?? cfg.strength ?? 1.0)));
    const fidelity = Math.max(0, Math.min(1, Number(overrides.fidelity ?? cfg.fidelity ?? 1.0)));
    const rawPrompt = String(overrides.prompt ?? '').trim();
    const stylePrefix = String(overrides.styleTag ?? cfg.styleTag ?? '').trim();
    const chassisTags = Array.isArray(overrides.chassisTags) ? overrides.chassisTags : [];
    const promptText = mergePromptWithChassis({ prompt: rawPrompt, styleTag: stylePrefix, chassisTags });

    let promptInjected = false;
    for (const node of Object.values(wf)) {
        if (!node || typeof node !== 'object' || !node.inputs) continue;
        const ct = node.class_type || '';
        const title = String(node._meta?.title || '').toLowerCase();

        if (ct === 'PrimitiveStringMultiline' && (title.includes('prompt') || !promptInjected)) {
            node.inputs.value = promptText;
            promptInjected = true;
        } else if (ct === 'PrimitiveInt') {
            if (title.includes('width')) node.inputs.value = width;
            else if (title.includes('height')) node.inputs.value = height;
        } else if (ct === 'EmptyFlux2LatentImage' || ct === 'EmptyLatentImage') {
            if (typeof node.inputs.width === 'number') node.inputs.width = width;
            if (typeof node.inputs.height === 'number') node.inputs.height = height;
        } else if (ct === 'RandomNoise') {
            node.inputs.noise_seed = seed;
        } else if (ct === 'KSampler' || ct === 'KSamplerAdvanced') {
            if ('seed' in node.inputs) node.inputs.seed = seed;
            if ('noise_seed' in node.inputs) node.inputs.noise_seed = seed;
        } else if (ct === 'SnapRefMoss') {
            node.inputs.strength = overrides.disableReference ? 0 : strength;
            node.inputs.fidelity = fidelity;
            if (overrides.disableReference) node.inputs.reference_1 = 'none';
        }
    }

    if (!promptInjected) {
        for (const node of Object.values(wf)) {
            if (node?.class_type === 'CLIPTextEncode' && typeof node.inputs?.text === 'string') {
                node.inputs.text = promptText;
                break;
            }
        }
    }

    // 若用户开启了额外风格/角色 LoRA（最多 2 个），或配置了正负体型滑块 LoRA（-10~10），依次串联在 SnapRefMoss（或 BasicGuider）上游，不覆盖原有的 2 步加速 LoRA
    const loraSlots = [];
    const lora1 = String(overrides.extraLora ?? (cfg.loraEnabled ? cfg.extraLora : '') ?? '').trim();
    const lora2 = String(overrides.extraLora2 ?? (cfg.loraEnabled ? cfg.extraLora2 : '') ?? '').trim();
    if (lora1) loraSlots.push({ name: lora1, strength: Math.max(0, Math.min(2, Number(overrides.loraStrength ?? cfg.loraStrength ?? 0.85))) });
    if (lora2) loraSlots.push({ name: lora2, strength: Math.max(0, Math.min(2, Number(overrides.loraStrength2 ?? cfg.loraStrength2 ?? 0.85))) });
    const sliderSlots = Array.isArray(overrides.sliderLoraSlots)
        ? overrides.sliderLoraSlots
        : (overrides.sliderValues ? buildActiveSliderLoraSlots(cfg, overrides.sliderValues) : []);
    for (const s of sliderSlots) {
        if (s?.name && Number.isFinite(Number(s.strength)) && Math.abs(Number(s.strength)) > 0.001) {
            loraSlots.push({ name: s.name, strength: Math.max(-10, Math.min(10, Number(s.strength))) });
        }
    }

    if (loraSlots.length) {
        let maxId = 100;
        for (const k of Object.keys(wf)) {
            const n = parseInt(k, 10);
            if (Number.isFinite(n) && n >= maxId) maxId = n + 1;
        }
        let targetNode = null;
        for (const node of Object.values(wf)) {
            if (node?.class_type === 'SnapRefMoss' && Array.isArray(node.inputs?.model)) {
                targetNode = node;
                break;
            }
        }
        if (!targetNode) {
            for (const node of Object.values(wf)) {
                if (node?.class_type === 'BasicGuider' && Array.isArray(node.inputs?.model)) {
                    targetNode = node;
                    break;
                }
            }
        }
        if (!targetNode) {
            for (const node of Object.values(wf)) {
                if ((node?.class_type === 'KSampler' || node?.class_type === 'KSamplerAdvanced') && Array.isArray(node.inputs?.model)) {
                    targetNode = node;
                    break;
                }
            }
        }
        if (targetNode) {
            for (const slot of loraSlots) {
                const newId = String(maxId++);
                wf[newId] = {
                    inputs: { lora_name: slot.name, strength_model: slot.strength, model: targetNode.inputs.model },
                    class_type: 'LoraLoaderModelOnly',
                    _meta: { title: 'MoonVoice Extra LoRA' },
                };
                targetNode.inputs.model = [newId, 0];
            }
        }
    }

    return { workflow: wf, seed, width, height, strength, fidelity };
}

async function _sidecarJson(sidecarOrigin, path, options = {}) {
    const resp = await fetch(`${sidecarOrigin.replace(/\/+$/, '')}${path}`, options);
    const text = await resp.text();
    let data = {};
    try { data = text ? JSON.parse(text) : {}; } catch {}
    if (!resp.ok) {
        throw new Error(data?.detail || `HTTP ${resp.status}: ${text.slice(0, 180)}`);
    }
    return data;
}

export async function fetchComfyStatus(sidecarOrigin, comfyOrigin) {
    const q = comfyOrigin ? `?origin=${encodeURIComponent(comfyOrigin)}` : '';
    return _sidecarJson(sidecarOrigin, `/comfyui/status${q}`);
}

export async function fetchComfyLoras(sidecarOrigin, comfyOrigin) {
    const q = comfyOrigin ? `?origin=${encodeURIComponent(comfyOrigin)}` : '';
    return _sidecarJson(sidecarOrigin, `/comfyui/loras${q}`);
}

export async function generateComfyImage(sidecarOrigin, payload) {
    return _sidecarJson(sidecarOrigin, '/comfyui/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    });
}

export async function resumeTtsBackend(sidecarOrigin, comfyOrigin) {
    return _sidecarJson(sidecarOrigin, '/comfyui/resume_tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ comfyui_origin: comfyOrigin || '' }),
    });
}

export async function fetchCardPortraits(sidecarOrigin, cardId) {
    return _sidecarJson(sidecarOrigin, `/portraits/${encodeURIComponent(cardId || 'default')}`);
}

export async function saveCardPortrait(sidecarOrigin, { cardId, charName, imageB64, autoMatting = true }) {
    return _sidecarJson(sidecarOrigin, '/portraits/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            card_id: cardId || 'default',
            char_name: charName,
            image_b64: imageB64,
            auto_matting: autoMatting,
        }),
    });
}

export async function matteCardPortrait(sidecarOrigin, { cardId, charName }) {
    return _sidecarJson(sidecarOrigin, '/portraits/matting', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ card_id: cardId || 'default', char_name: charName }),
    });
}

export async function deleteCardPortrait(sidecarOrigin, cardId, charName) {
    return _sidecarJson(
        sidecarOrigin,
        `/portraits/${encodeURIComponent(cardId || 'default')}/${encodeURIComponent(charName)}`,
        { method: 'DELETE' }
    );
}

export async function fetchPortraitHistory(sidecarOrigin, cardId, charName) {
    return _sidecarJson(
        sidecarOrigin,
        `/portraits/${encodeURIComponent(cardId || 'default')}/${encodeURIComponent(charName)}/history`
    );
}

export async function activatePortraitHistory(sidecarOrigin, { cardId, charName, versionId }) {
    return _sidecarJson(sidecarOrigin, '/portraits/history/activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            card_id: cardId || 'default',
            char_name: charName,
            version_id: versionId,
        }),
    });
}

export async function deletePortraitHistory(sidecarOrigin, cardId, charName, versionId) {
    return _sidecarJson(
        sidecarOrigin,
        `/portraits/${encodeURIComponent(cardId || 'default')}/${encodeURIComponent(charName)}/history/${encodeURIComponent(versionId)}`,
        { method: 'DELETE' }
    );
}

export async function batchFetchIllusCache(sidecarOrigin, keys = []) {
    if (!Array.isArray(keys) || !keys.length) return {};
    const data = await _sidecarJson(sidecarOrigin, '/illus/batch-get', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keys }),
    });
    return data?.records || {};
}

export async function saveIllusToSidecar(sidecarOrigin, payload) {
    const data = await _sidecarJson(sidecarOrigin, '/illus/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    });
    return data?.record || null;
}

export async function deleteIllusOnSidecar(sidecarOrigin, key) {
    return _sidecarJson(sidecarOrigin, '/illus/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key }),
    });
}

export async function fetchStyleCatalog(sidecarOrigin, q = '', category = '') {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (category) params.set('category', category);
    const qs = params.toString();
    return _sidecarJson(sidecarOrigin, `/styles${qs ? `?${qs}` : ''}`);
}

export async function addCustomStyleItem(sidecarOrigin, { name, tags, prompt }) {
    return _sidecarJson(sidecarOrigin, '/styles/custom', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, tags, prompt: prompt || tags }),
    });
}

export async function bgmInspect(sidecarOrigin, queryOrUrl) {
    return _sidecarJson(sidecarOrigin, '/library/bangumi/inspect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query_or_url: queryOrUrl }),
    });
}

export async function bgmImport(sidecarOrigin, payload) {
    return _sidecarJson(sidecarOrigin, '/library/bangumi/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    });
}

export async function bgmImportStart(sidecarOrigin, payload) {
    return _sidecarJson(sidecarOrigin, '/library/bangumi/import_start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    });
}

export async function bgmImportStatus(sidecarOrigin) {
    return _sidecarJson(sidecarOrigin, '/library/bangumi/status');
}

export async function bgmImportCancel(sidecarOrigin) {
    return _sidecarJson(sidecarOrigin, '/library/bangumi/cancel', { method: 'POST' });
}

export async function fetchFolderScattered(sidecarOrigin, folderName) {
    return _sidecarJson(sidecarOrigin, `/library/bangumi/scattered?folder=${encodeURIComponent(folderName || '')}`);
}

export async function consolidateScatteredItems(sidecarOrigin, payload) {
    return _sidecarJson(sidecarOrigin, '/library/bangumi/consolidate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    });
}

export async function dismissFolderScattered(sidecarOrigin, folderName) {
    return _sidecarJson(sidecarOrigin, '/library/bangumi/dismiss_scattered', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folder_name: folderName }),
    });
}

export async function setLibraryItemFromAlbum(sidecarOrigin, payload) {
    return _sidecarJson(sidecarOrigin, '/library/items/set-from-album', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    });
}

export async function fetchLibraryFolders(sidecarOrigin) {
    return _sidecarJson(sidecarOrigin, '/library/folders');
}

export async function createLibraryFolder(sidecarOrigin, folderName) {
    return _sidecarJson(sidecarOrigin, '/library/folders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folder_name: folderName }),
    });
}

export async function deleteLibraryFolder(sidecarOrigin, folderName) {
    return _sidecarJson(sidecarOrigin, `/library/folders/${encodeURIComponent(folderName)}`, { method: 'DELETE' });
}

export async function fetchLibraryItems(sidecarOrigin, folderName) {
    return _sidecarJson(sidecarOrigin, `/library/items?folder=${encodeURIComponent(folderName || '')}`);
}

export async function saveLibraryItem(sidecarOrigin, payload) {
    return _sidecarJson(sidecarOrigin, '/library/items/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    });
}

export async function activateLibraryStand(sidecarOrigin, payload) {
    return _sidecarJson(sidecarOrigin, '/library/items/activate-stand', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    });
}

export async function deleteLibraryItem(sidecarOrigin, folderName, charKey, standId = '') {
    const qs = standId ? `?stand_id=${encodeURIComponent(standId)}` : '';
    return _sidecarJson(sidecarOrigin, `/library/items/${encodeURIComponent(folderName)}/${encodeURIComponent(charKey)}${qs}`, { method: 'DELETE' });
}

export async function bindLibraryItemToCard(sidecarOrigin, payload) {
    return _sidecarJson(sidecarOrigin, '/library/items/bind-to-card', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    });
}

export async function renameLibraryItem(sidecarOrigin, payload) {
    return _sidecarJson(sidecarOrigin, '/library/items/rename', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    });
}
