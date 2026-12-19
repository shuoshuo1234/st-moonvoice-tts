// Copyright (c) 2026 Thirteen-Moons / shuoshuo1234
// Licensed under AGPL-3.0; see LICENSE for full terms
//
// ComfyUI MOSS + SnapRef-Moss 调度客户端、默认 2 步 API 工作流、立绘与 CPU 抠图接口。

export const IMAGE_FREQ_MODES = [
    {
        id: 'rich',
        label: '每层 1~2 张（推荐 · 剧情关键节点分镜）',
        rule: '- **克制频率**：本层正文请输出 **1~2 张**插画（至少 1 张，长剧情或转场可输出 2 张），分散插在对应核心瞬间段落后，每次单独另起一行输出（避免连续两段堆叠）；普通闲聊、纯心理独白、镜头无明显变化时不刷屏。',
    },
    {
        id: 'every',
        label: '每层 1 张（稳定每轮核心瞬间必出 1 张）',
        rule: '- **克制频率**：本层正文**必须输出恰好 1 张**插画，选取本轮最具画面感的核心瞬间，在对应段落后或正文末尾单独另起一行输出。',
    },
    {
        id: 'dense',
        label: '每层 2~3 张（密集分镜 · 动作/场景切换）',
        rule: '- **克制频率**：本层正文请输出 **2~3 张**插画（不少于 2 张、不超过 3 张），跟随人物动作变化、表情特写与场景推进分散插在对应段落后，每次单独另起一行输出。',
    },
    {
        id: 'manga',
        label: '每层 3~4 张（连环画模式 · 高密度配图）',
        rule: '- **克制频率**：本层正文请输出 **3~4 张**插画（不少于 3 张、不超过 4 张），为主要场景切换、角色动作与情绪特写分别配图，均匀穿插在各段落后，每次单独另起一行输出。',
    },
    {
        id: 'restrained',
        label: '每层 0~1 张（克制 · 仅转场或高潮出图）',
        rule: '- **克制频率**：本层仅在地点切换、新服装亮相、情绪剧烈转折、关键动作或亲密关系升温节点输出 **0~1 张**插画；普通闲聊、纯心理独白、镜头无明显变化时不输出。',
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
    // 按所选频率档位动态替换“克制频率”或旧版第1条规则，避免与预设/固定1张冲突
    const lines = base.split('\n');
    const freqIdx = lines.findIndex(l => l.includes('**克制频率**') || (/^1\.\s*/.test(l.trim()) && l.includes('独立成行')));
    if (freqIdx >= 0) {
        lines[freqIdx] = mode.rule;
        return lines.join('\n');
    }
    return `${mode.rule}\n${base}`;
}

export const DEFAULT_IMAGE_ASSIST_RULES = `## 剧情插画输出规范（MOSS-Image + SnapRef 适配）

请在完全保持原预设叙事人称（如第三人称）、文风与故事性的前提下，仅在**画面信息量显著变化**的关键节点输出插画标签（以下所有“视角/POV”仅指插画镜头的机位，严禁改变正文叙事人称）。

### 1. 标签格式与参数规则
严格使用以下单行格式（独立成行，双引号内为全中文自然语言，严禁与对白语音标签混写，严禁在思维链/规划栏/附页中出现）：
\`[画面|主角名|fidelity=数值]“中文自然语言画面描述”\`

- **主角名**：
  - **单主角聚焦（默认首选）**：画面以单一已设定主角为主（含过肩镜头、对方局部入镜或主观 POV 机位），填写该主角名（如 \`[画面|林晚]“……”\`），以锁死角色面部一致性。
  - **多人正脸同框 / 纯环境空镜**：无法聚焦单一主角时，统一填写 \`无\`（如 \`[画面|无]“……”\`）。
- **fidelity=数值**：
  - **日常常态**（服装未变）：省略 \`fidelity\` 参数（如 \`[画面|林晚]“……”\`）或写 \`fidelity=1.0\`。
  - **换装 / 衣着变动 / 亲密高张力场景**：写 \`fidelity=0.55~0.65\`（常规换装与亲密互动建议 \`0.60\`，大幅度姿态或大幅裸露变化建议 \`0.55\`），保留面部与发型同时放开服饰与肢体自由度。
  - 主角名为 \`无\` 时，省略 \`fidelity\`。

### 2. 触发时机与克制原则
- **何时触发**：地点切换、新服装亮相、情绪剧烈转折、关键动作或亲密关系升温与顶点节点。
- **克制频率**：本层正文请输出 **1~2 张**插画，分散插在对应核心瞬间段落后，每次单独另起一行输出；普通闲聊、纯心理独白、镜头无明显变化时不输出。

### 3. 多角色场景处理策略（单参考防出戏核心）
1. **单主角 + 局部前景锚点（首选）**：镜头对准核心主角的正面或四分之三侧面，另一方**绝不露正脸**，只以虚化前景、伸入画面的手/肩臂轮廓或主观 POV 机位作为交互锚点，主角名仍填该核心主角。
2. **严禁为“玩家/我（{{user}}）”画正脸**：凡是「我」与角色互动的场景，一律只拍该角色的单人镜头（前景带入“我”的手掌、衣袖或肩背轮廓即可），不要切到“我”的正脸，避免捏出陌生路人脸导致出戏。
3. **双已设定核心角色（A 与 B）的“正反打”触发门槛（平时勿滥用）**：
   - **平时日常对话、闲聊或「主角 + 路人」互动**，一律只用第 1 条（单主角 + 局部前景），**不要切正反打**。
   - **仅当同时满足**：① 双方均为有名字的核心已设定角色（且均非 \`{{user}}\`）、② 处于强情绪对峙/冲突或深度亲密高张力互动、③ 需要体现双方表情反差时，才启用正反打。
   - 优先**跨回合交替**（本轮 \`[画面|A]\`，下一轮切 \`[画面|B]\`）；仅当本轮允许输出 **2 张及以上** 且同楼确有双人强戏份时，才在同一回复的不同段落后分别切正反打，并共享同一光源与背景道具。
4. **万不得已才双人正脸同框**：仅当大远景全景确实需要两人正脸同框时，主角名填 \`无\`（关闭单人参考），并在描述中**补全所有出场角色的基础外貌（发色、发型、服装）与左右站位**。

### 4. 画面描述硬性约束（防画崩 & 适配 2 步模型）

#### 4.1 通用与防画崩规则
1. **严禁输出画风或媒介词**：画风（如日系二次元、水彩、油画、摄影等）由插件统一前置注入，描述正文中**不得出现任何画风词**。
2. **严禁在描述正文出现角色人名**：引号内的画面描述**禁止出现任何小说角色专有名**（仅在方括号 \`[画面|主角名]\` 中填写），正文一律改用 \`他 / 她\` 或身份代称（如 \`青年\`、\`少女\`）。
3. **所见即所得（Camera-Visible Only）**：只写当前机位**直接拍得到**的部位与动作；严禁描写被身体挡在另一侧的动作，**严禁描写镜面倒影**（易导致双头或畸形）。
4. **保护面部可见度**：只要主角名不为 \`无\`，优先使用**正面、四分之三侧面、中近景或特写**，确保五官清晰可辨，避免纯背影或重度遮脸。
5. **单镜头动作克制**：每张图只安排 **1个清晰姿态 + 1个明确眼神表情 + 1组简单光源**，避免多动作叠加导致肢体扭曲。
6. **去外貌冗余（仅单人常态时）**：主角不为 \`无\` 且非换装时，不重复描写参考图里已固化的发色、瞳色与日常固有服装。
7. **禁词与直观表达**：严禁英文 Tag（\`1girl\`、\`best quality\`）、画质套话（\`masterpiece\`、\`超高清\`）与 \`(词:1.2)\` 括号权重；避免文学隐喻，使用直观、无歧义的视觉名词与空间方位。

#### 4.2 亲密 / 高张力场景专项要求
1. **视角与机位（仅限插画镜头，不改变正文人称）**：优先采用 **主观 POV 机位**、**近景/半身特写** 或 **微俯/微仰对视机位**，把核心主角的面部表情与重点互动区域稳定留在画面主体内，增强临场感；涉及双人互动时尽量让另一方仅局部入镜（如手部、肩颈或虚化背影），以保住单人参考的面容还原。
2. **神态与情绪反应**：必须细致刻画眼神（失焦、迷离、湿润、紧盯或躲闪）、眉眼微蹙、双唇微张或轻咬、脸颊与耳尖泛红、胸口起伏等即时神态变化。
3. **衣着、体态与局部细节**：明确写清衣物状态（如半褪、敞开、凌乱褶皱或完全脱去）与彼此相对空间方位（如仰躺、跪坐、贴近等）；使用**直白、具象的视觉词汇**交代皮肤泛红、汗水反光、发丝粘连以及剧情所需的重点局部细节，不要用模糊比喻，也不要同时堆砌过多复杂肢体交叉。
4. **光影与氛围**：善用床头暖黄台灯、侧逆光或浴室柔光勾勒身体轮廓与湿润肌肤光泽，避免强硬顶光导致画面僵硬。

### 5. 格式示例

#### 示例 A：日常单人（锁定原立绘服装，省略 fidelity）
[画面|林晚]“中近景微仰视角。她侧身坐在午后教室的木质窗台边，一手轻托下巴，眼神微垂望向窗外，嘴角带着若有所思的浅笑。暖色阳光穿过树叶在她肩侧和桌面投下柔和光斑，室内空气安静。”

#### 示例 B：双人互动聚焦单主角（过肩 POV 机位，保持人脸一致）
[画面|林晚]“过肩主观近景机位。画面前景一侧虚化出青年深色袖口与伸出的手背，焦点落在她微微仰起的脸庞上；她眼神有些躲闪，耳尖泛红，一手轻攥着胸前衣领。室内暖黄台灯从侧上方照亮她发丝与脸颊轮廓。”

#### 示例 C：剧情换装（fidelity=0.60，保留面貌只换衣）
[画面|林晚|fidelity=0.60]“全身偏远景构图。她站在卧室浅色落地窗前整理衣襟，换上了一身深青色丝绒长裙与浅米色针织披肩，脚踩银色细带凉鞋，长发松散挽起留出几缕碎发，神情带着一丝新奇与羞怯。柔和晨光照亮窗纱与裙摆褶皱。”

#### 示例 D：多人正脸同框（主角名写 无，补全双方外貌与站位）
[画面|无]“中全景横构图。咖啡馆角落卡座内两人对坐，左侧黑色短发青年身穿深灰风衣、神情冷峻，右侧浅栗色短发少年身着米白毛衣、正身体前倾递出一张折起的便签。桌面暖光台灯映亮两杯咖啡，窗外是雨夜街灯倒影。”`;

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
