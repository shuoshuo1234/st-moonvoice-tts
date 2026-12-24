// Copyright (c) 2026 Thirteen-Moons
// Licensed under AGPL-3.0; see LICENSE for full terms
// Derivative works must retain attribution to Thirteen-Moons
// v1.2.7

// 场景音效的混音规则（纯逻辑，可单测）—— 见 scene-mixer.js。
// 聊天气泡的显示过滤（托管一条酒馆正则）—— 见 chat-filter.js。
// 本文件由酒馆以 type="module" 加载，所以可以直接 import。
import { TRACK_RULES, createMixState, planScene, isEventName,
         catalogFromTracks, catalogFromLegacy, emptyCatalog,
         formatSceneListByTracks } from './scene-mixer.js';
import { mvIcon } from './icons.js';
import {
    detectTauriTavern,
    resolveAudioOutputSettings,
    setAudioOutputMode,
    getAudioOutputMode,
    routeMediaElement,
    createAudioForUrl,
} from './audio-router.js';
import { mountStudioModal, injectMagicWandMenu, openStudioModal, triggerVfxPreviewPeek, syncAllRangeFills, syncRangeFill, setSidecarConnected, probeSidecarConnection, refreshStudioPowerState } from './studio-ui.js';
import {
    COMFY_SIZE_PRESETS,
    alignDim16,
    parseComfyPromptOverrides,
    extractImageDirectives,
    buildComfyWorkflow,
    extractSpeciesLabel,
    applyRoleAgeReplacement,
    batchFetchIllusCache,
    saveIllusToSidecar,
    deleteIllusOnSidecar,
    CHASSIS_CORPUS_GROUPS,
    getChassisGroups,
    saveChassisGroups,
    renderSelectedChassisBarHtml,
    bindSelectedChassisBarEvents,
    getCharChassisTags,
    setCharChassisTags,
    buildChassisCorpusPromptText,
    DEFAULT_SLIDER_LORAS,
    getSliderLoraDefs,
    getCharSliderLoraValues,
    setCharSliderLoraValues,
    DEFAULT_IMAGE_ASSIST_RULES,
    IMAGE_FREQ_MODES,
    buildImageAssistPrompt,
    PRESET_CONFLICT_AUDIT_GUIDE,
    fetchComfyStatus,
    fetchStyleCatalog,
    generateComfyImage,
    resumeTtsBackend,
    fetchCardPortraits,
    saveCardPortrait,
    matteCardPortrait,
    deleteCardPortrait,
} from './comfyui-studio.js';
import {
    encodeMvPack,
    decodeMvPack,
    encodeAssistCipher,
    exportPackAssetsFromSidecar,
    checkPackConflictsOnSidecar,
    importPackAssetsToSidecar,
} from './pack-manager.js';
import {
         DEFAULT_PATTERN,
         DEFAULT_FLAGS,
         PATTERN_PRESETS,
         pickTagHidingConfig,
         planPromptTagStrip,
         applyPromptTagStripInPlace,
         planSpecInsertIndex,
         buildSceneHideScript,
         upsertScript,
         removeScript,
         findScript,
         listSchemes,
         matchSchemeName,
         addUserScheme,
         removeUserScheme,
         normalizeRegexInput,
         parseSchemeInput,
         formatSchemeInput,
         normalizeTagHidingSettings } from './chat-filter.js';
import { SceneVfx } from './scene-vfx.js';
import { TextVfx, DEFAULT_TEXT_RULES } from './vfx-text.js';
function _schedulePluginReload(message) {
    try {
        if (window.toastr && typeof window.toastr.info === 'function') {
            window.toastr.info(message, '么有：月声 TTS', { timeOut: 1500 });
        }
    } catch (_) {}
    setTimeout(() => {
        try { window.location.reload(); } catch (_) {}
    }, 650);
}

export function onInstall() {
    _schedulePluginReload('月声插件已安装，正在自动刷新页面以启用...');
}

export function onUpdate() {
    _schedulePluginReload('月声插件已更新，正在自动刷新页面以应用新版本...');
}

(function () {
    // 设置存储键：写进 SillyTavern 的 extension_settings，一旦改动用户配置就会丢，绝不可改
    const extensionName = "st-breezetts2";
    // 扩展目录名：必须与 manifest.json 的 name 以及实际文件夹名一致
    const extensionFolder = "ST-MoonVoice";
    const extensionFolderPath = (() => {
        try {
            if (typeof import.meta !== 'undefined' && import.meta.url) {
                return new URL('./', import.meta.url).href;
            }
        } catch (e) {}

        try {
            const currentScript = document.currentScript;
            if (currentScript && currentScript.src) {
                return currentScript.src.replace(/\/[^\/]+$/, '/');
            }
        } catch (e) {}

        try {
            const links = document.querySelectorAll('link[rel="stylesheet"]');
            for (const link of links) {
                const href = link.href || '';
                if (href.includes(extensionFolder) || href.includes(extensionName)) {
                    return href.replace(/\/[^\/]+$/, '/');
                }
            }
        } catch (e) {}

        return `scripts/extensions/third-party/${extensionFolder}/`;
    })();

    // ==================== 默认设置 ====================
    const defaultSettings = {
        pluginEnabled: true,
        apiUrl: 'http://127.0.0.1:7881/tts',
        cloningUrl: 'http://127.0.0.1:7881/api/v1/breezetts2_cloning',
        voiceListUrl: 'http://127.0.0.1:7881/voices',
        model: 'breeze-tts-2',
        defaultVoice: '', // 留空则用音色库第一个；建议在面板里指定
        npcAutoVoice: true,   // 未绑定角色是否自动分配音色（大模型创造的新角色）
        npcVoicePool: [],     // NPC 音色池；留空 = 用音色库里所有已配逐字稿的音色,
        speed: 1.0,
        volume: 1.0,
        audioOutputMode: '',        // '' 表示尚未初始化，启动时自动识别；'standard' | 'tt'
        audioOutputModeUserSet: false, // 用户手动切换后置为 true，重启不再被自动检测覆盖
        parsingMode: 'gal', // 'gal' | 'audiobook' | 'rp'
        skipNarrator: true, // GAL 模式下跳过 [旁白] 朗读，保留场景特效
        enableInline: true,
        inlineTheme: 'bubble',
        inlineSingleLineScroll: false,
        inlineTextColorOverride: false,
        inlineTextColorDarken: 35,
        inlineKaomojiEnabled: true,
        inlineKaomojiPosition: 'text-end',
        inlineKaomojiAnimOnPlay: true,
        inlineKaomojiAnimIdle: false,
        inlineKaomojiAmplitude: '1',
        kaomojiBank: null,
        autoInference: true,
        autoPlay: false,
        streamingPlay: true,
        streamingSkipCount: 1,
        // 相邻音频之间的停顿（秒）。
        // 旧版是 rpSentenceDelay / galSentenceDelay 两个按模式分开的字段，默认留空等于不延迟，
        // 结果两句之间首尾相接，听起来像在抢话。现统一为全局设置（所有模式生效，含听书模式）。
        segmentGap: 0.25,
        // 换角色时在上述间隔之外再加的时间：同一角色连着说话只要很短换气，
        // 换人时也这么短就会糊成一片，加一点才像正常对话。
        speakerChangeGap: 0.35,
        showFloatingPlayer: true, 
        cacheImportPath: '\\\\SillyTavern\\\\data\\\\TTSsound',
        ambientSoundVolume: 0.4,
        // 环境音效01（第二条循环轨）的音量。默认比环境音低一点：这一轨通常放 BGM，
        // 它要垫在人声与环境音之下，跟环境音同音量容易糊成一片。
        ambient1SoundVolume: 0.3,
        ambientFadeDuration: 0,
        ambientLoopByScene: false,
        sceneVfxEnabled: true,
        sceneVfxShake: true,
        sceneVfxAutoSniff: true,
        sceneVfxScrollWake: false,
        sceneVfxSyncPrompt: true,
        sceneVfxWebGL: true,
        sceneVfxDebugFloating: false,
        sceneVfxIntimateEnabled: false,
        sceneVfxIntimateIntensity: 'standard',
        sceneVfxOverrides: {},
        sceneVfxCustomCategories: [],
        sceneVfxCustomEffects: [],
        sceneVfxTrash: [],
        textVfxEnabled: false,
        textVfxScrollWake: false,
        textVfxRules: null,
        textVfxCustomStyles: [],
        // 事件音（pjy/事件音效/ 与 pjy/事件音效01/ 下的文件）的音量。事件音不循环、
        // 不顶替循环轨，只是叠上去响一声，所以音量和环境音分开调。两个事件文件夹共用这一项。
        eventSoundVolume: 0.6,
        // 隐藏聊天气泡里的方括号标签（[角色|性别][情感][场景]）。由插件托管一条酒馆正则
        // （markdownOnly = 仅格式显示），所以**聊天记录文件与发给模型的提示词都不变**，
        // GAL/RP 模式的配音也不受影响（它读的是底层 chat[i].mes）。
        // **默认开启**：GAL 那串标签读起来很吵，多数人只想看台词；不喜欢的在
        // 「💬 聊天显示」里关掉即可。详细说明见 README 与 chat-filter.js。
        chatTagHiding: {
            enabled: true,
            pattern: DEFAULT_PATTERN,
            flags: DEFAULT_FLAGS,
            replace: '',
            userSchemes: [],   // 用户自己存的过滤方案（下拉里的「我的方案」）
        },
        voiceMap: {},
        charFirstFloorMap: {},
        charArchivedMap: {},
        promptInjection: {
            enabled: true,
            // 提示词分两块存，是这次结构调整的重点：
            //   body      —— 插件维护：格式规范、情感描述要求、格式示例，以及清单前的说明。
            //                默认跟随插件更新刷新（followUpdates）；想自己改正文就把它关掉。
            //   sceneList —— 你自己维护：可用音效清单那一节。插件**永不覆盖**它，
            //                所以增减环境音只需要改这里，不会被版本更新冲掉。
            // 注入时拼成 body + sceneList。
            body: '# 附加语音与格式规范（严禁缩水篇幅，保留原预设文风与对话密度）\n**核心原则：1. 全额遵守原预设规定的正文字数、细节密度、人称与对话频次，绝不因标签缩水或提前收尾；2. 旁白、环境、动作与心理照常写作，绝不给旁白加 `[旁白|...]` 标签；3. 只要角色真正开口说话（哪怕一两个字或短句），必须另起一行套用下方标签，严禁普通引号夹在旁白里。**\n\n## 台词格式：\n[角色名|性别-年龄段][情感描述][场景]“台词内容”\n\n- **角色名**：附竖线与固定 11 选 1 性别年龄段（`男-儿童 / 男-少年 / 男-青年 / 男-中年 / 男-老年 / 女-儿童 / 女-少年 / 女-青年 / 女-中年 / 女-老年 / 中性-未定`），**必须原样照抄上述 11 项之一，严禁自创**（严禁写 `男-成年`、`女-成年`、`女-少女`、`女-熟女`、`男-壮年` 等词；拿不准、非人或群体一律用 `中性-未定`）。\n- **情感描述**：10~30 字自然语言描述语气、情绪、语速、音色，不复述台词、不含 `]`、不可留空。\n- **台词内容**：用「」或 “” 包裹。\n- **场景（可留空 `[]`）**：严格取自文末清单，严禁自造；可用顿号 `、` 多轨并用（如 `[雨声、正常抽插-2档、暧昧]`），有对应真实音效时优先填写（带档位按强度选），氛围标签仅作补充。4 轨：1. `ambient` 环境底噪（安静时留空 `[]`）；2. `ambient1` 节奏/第二循环轨；3. `event` 瞬时事件音；4. `event1` 转折/打断事件音。\n\n## 单段格式切片示例（仅供展示标签写法，严禁模仿其短篇幅）：\n窗外的雨丝斜斜敲打在玻璃上，昏暗的玄关里还残留着一丝潮湿的凉意。他站在门边沉默了片刻，指尖无意识地摩挲着衣角。\n[小明|男-少年][语气轻快上扬，带着藏不住的笑意，语速偏快][雨声]“今天的天气还挺凉快的呢。”\n说完，他抬起眼看向屋檐下的身影，嘴角的弧度微微收敛了几分。\n[小雪|女-少年][声音低沉缓慢，带着压抑的鼻音，像刚哭过][雨声]“我没事，真的没事。”\n（以上仅为局部 4 行排版切片，不代表回复总长度；实际正文必须写足原预设规定的字数、细节描写与对话回合。）\n\n---\n\n## 可用环境音\n\n**这一节只是资源清单，与剧情无关。** 选不到合适的就写 `[]`，不要为了用音效而强行改变剧情，也绝不要编造清单里没有的标签。\n\n',
            sceneList: '#### 正常场景列表：\n乡村_傍晚、森林、森林_清晨、森林_起风、沙滩_海浪、瀑布、雨声、雨声_室内、房间_开门\n#### NSFW场景列表：\n',
            followUpdates: true,
            depth: 4,
            role: "system"
        },
        // 喂给模型的那一份里，把历史消息上行首的 [角色|性别][情感][场景] 去掉，
        // 只留最近 keep 条当示范（见 chat-filter.js 的 planPromptTagStrip）。
        // 起因：模型每轮都能看到自己上一轮的标签，会照着上一轮的措辞写情感描述，
        // 越写越固定。去掉历史里的例子、把格式交给提示词约束；留最近一条既是格式样板，
        // 也顺带保住了"当前场景"（否则模型可能每句微调场景名 → 环境音反复重启）。
        // 只影响这次请求，聊天记录与显示都不变。
        stripHistoryTags: {
            enabled: true,
            keep: 1,
        },
        ttsEnabled: true,
        regexFilter: {
            enabled: false,
            pattern: ''
        },
        comfyui: {
            enabled: true,
            autoIllustrate: false,
            manualParaIllustrate: true,
            replaceOtherCharAge: true,
            ageQuantifier: true,
            ageQuantifierFirstOnly: true,
            firstSpecies: true,
            replacePrimaryChar: true,
            imageFreqMode: 'rich',
            autoScheduleMode: 'image_first',
            origin: 'http://127.0.0.1:8188',
            workflowMode: 'moss2step',
            customWorkflowJson: '',
            sizePreset: '768x1024',
            width: 768,
            height: 1024,
            seedMode: 'random',
            fixedSeed: 4242,
            lastSeed: 4242,
            strength: 1.0,
            fidelity: 1.0,
            styleId: 'c3bead11ff0f5a71aff50391744dc0d4',
            styleName: 'Anime Style（日系二次元）',
            styleTag: 'Anime Style',
            portraitTemplate: 'solo，全身立绘，正面站姿，双手自然下垂，纯色干净背景，五官清晰，平视镜头',
            charChassisMap: {},
            customChassisTags: [],
            syncCorpusToPrompt: true,
            sliderLoraDefs: DEFAULT_SLIDER_LORAS.map(d => ({ ...d, isDefault: true })),
            charSliderLoraMap: {},
            imgLabSliderValues: {},
        },
        moonAssist: {
            enabled: true,
            voiceRules: true,
            imageRules: true,
            imageCorpus: true,
            imageRulesBody: '',
            intimateEnabled: false,
            intimateRulesCipher: '',
        }
    };

    // 提示词里「可用音效清单」那一节的起点：body 与 sceneList 就在这里切开，
    // 迁移旧的 content 时也靠它定位，所以两处共用一个常量。
    const SCENE_SECTION_MARK = '#### 正常场景列表：';

    // ==================== 工具函数 ====================
    /**
     * 将 HTML 转换为 Markdown 文本
     * 注意：保留换行符 \n，仅合并水平空白，以确保听书模式分段正则正常工作
     */
    function htmlToMarkdown(html) {
        let text = html;
        text = stripDecorativeBlocks(text);
        text = text.replace(/<br\s*\/?>/gi, '\n');
        text = text.replace(/<\/p>/gi, '\n');
        text = text.replace(/<pre[^>]*><code[^>]*>([\s\S]*?)<\/code><\/pre>/gi, '\n\n```\n$1\n```\n');
        text = text.replace(/<code[^>]*>([^<]*)<\/code>/gi, '`$1`');
        text = text.replace(/<em>([\s\S]*?)<\/em>/gi, '*$1*');
        text = text.replace(/<i>([\s\S]*?)<\/i>/gi, '*$1*');
        text = text.replace(/<strong>([\s\S]*?)<\/strong>/gi, '**$1**');
        text = text.replace(/<b>([\s\S]*?)<\/b>/gi, '**$1**');
        text = text.replace(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/gi, (match, content) => {
            const cleanContent = content.replace(/<[^>]+>/g, '');
            const level = match.match(/<h([1-6])/)[1];
            return '\n' + '#'.repeat(level) + ' ' + cleanContent + '\n';
        });
        text = text.replace(/<[^>]+>/g, ' ');
        text = text.replace(/[ \t]+/g, ' ');
        text = text.replace(/\n{2,}/g, '\n');
        text = text.trim();
        return text;
    }

        // ==================== 设置管理 ====================
    function getContext() {
        try {
            if (typeof SillyTavern !== 'undefined' && SillyTavern?.getContext) {
                return SillyTavern.getContext();
            }
            if (window.SillyTavern?.getContext) {
                return window.SillyTavern.getContext();
            }
        } catch (e) {
            console.warn('[MoonVoice] 获取上下文失败:', e);
        }
        return null;
    }

    function deepMergeDefaults(target, source) {
        // 注意：使用 JSON.parse(JSON.stringify) 进行深拷贝，未来若设置对象体积增大可考虑结构化克隆优化
        if (!source || typeof source !== 'object') return target;
        if (!target || typeof target !== 'object') return JSON.parse(JSON.stringify(source));
        for (const key of Object.keys(source)) {
            if (!Object.prototype.hasOwnProperty.call(target, key)) {
                target[key] = typeof source[key] === 'object' && source[key] !== null ? JSON.parse(JSON.stringify(source[key])) : source[key];
            } else if (
                typeof source[key] === 'object' && source[key] !== null && !Array.isArray(source[key]) &&
                typeof target[key] === 'object' && target[key] !== null && !Array.isArray(target[key])
            ) {
                deepMergeDefaults(target[key], source[key]);
            }
        }
        return target;
    }

    function getSettings() {
        const ctx = getContext();
        const contextStore = ctx?.extensionSettings;
        let root = null;
        if (contextStore && contextStore[extensionName] && typeof contextStore[extensionName] === 'object') {
            root = contextStore[extensionName];
        }
        if (!root || !root.presets) {
            const oldData = root && root.apiUrl ? root : null;
            const migratedPreset = oldData ? deepMergeDefaults(JSON.parse(JSON.stringify(oldData)), defaultSettings) : JSON.parse(JSON.stringify(defaultSettings));
            delete migratedPreset.selected_preset;
            delete migratedPreset.presets;
            root = { selected_preset: 'Default', presets: { 'Default': migratedPreset } };
        }
        if (contextStore) contextStore[extensionName] = root;
        if (!root.presets[root.selected_preset]) {
            root.selected_preset = Object.keys(root.presets)[0] || 'Default';
            if (!root.presets[root.selected_preset]) {
                root.presets['Default'] = JSON.parse(JSON.stringify(defaultSettings));
                root.selected_preset = 'Default';
            }
        }
        const active = root.presets[root.selected_preset];
        // 旧的按模式延迟（rpSentenceDelay / galSentenceDelay）已被统一的 segmentGap 取代。
        // 必须在 deepMergeDefaults 之前记录「用户是否已经设过 segmentGap」，
        // 否则合并会把缺失的键填成默认值，就再也分不清"没设过"和"设成了默认值"。
        const hadSegmentGap = active.segmentGap !== undefined;
        // 提示词迁移的判据**也必须取自合并之前**，理由同上：deepMergeDefaults 会把缺失的
        // body / sceneList 填成默认值，填过之后就再也分不清「还没迁移」和「已经迁移」了。
        // （第一版就是写成合并后再判断，结果迁移形同不存在，老用户改过的清单会被默认清单替换。）
        const injBefore = (active.promptInjection && typeof active.promptInjection === 'object')
            ? active.promptInjection : null;
        const hadPromptBody = !!injBefore && typeof injBefore.body === 'string';
        const legacyPromptContent = (injBefore && typeof injBefore.content === 'string')
            ? injBefore.content : '';
        deepMergeDefaults(active, defaultSettings);
        if (!hadSegmentGap) {
            const legacy = [active.galSentenceDelay, active.rpSentenceDelay]
                .map(v => parseFloat(v))
                .filter(v => !isNaN(v) && v > 0);
            if (legacy.length) {
                active.segmentGap = Math.max(...legacy);
                console.log(`[MoonVoice] 已把旧的按模式延迟迁移为音频间隔: ${active.segmentGap}s`);
            }
        }

        // 提示词存储结构：老版本是一整块 promptInjection.content；现在拆成
        //   body      —— 插件维护（格式规范 / 情感描述要求 / 格式示例）
        //   sceneList —— 用户维护（可用音效清单那一节），插件永不覆盖
        // 这里是**一次性**迁移；幂等判断用的是合并前抓下来的 hadPromptBody。
        try {
            const inj = active.promptInjection;
            if (inj && typeof inj === 'object' && !hadPromptBody) {
                const legacy = legacyPromptContent;
                // 「是不是一直在用插件的提示词」只在这里猜一次，猜完就落成显式设置，
                // 之后不再靠内容判断 —— 旧机制误伤用户自定义提示词，正是发生在这里。
                // 判据要**结构性**的（必须是小标题），不能只匹配这几个词：用户自己写的
                // 提示词里完全可能出现「格式输出规范」这类说法，那样会被误判成自己人。
                const OURS = ['# 格式输出规范', '### 情感描述', '### 角色名'];
                const ours = OURS.every(k => legacy.includes(k));
                if (legacy) {
                    const at = legacy.indexOf(SCENE_SECTION_MARK);
                    // 切出来的清单原样保住（用户可能已经增删过音效名）
                    inj.sceneList = at >= 0
                        ? legacy.slice(at).trim() + '\n'
                        : defaultSettings.promptInjection.sceneList;
                    inj.followUpdates = ours;
                    inj.body = ours ? defaultSettings.promptInjection.body : legacy;
                } else {
                    inj.body = defaultSettings.promptInjection.body;
                    inj.sceneList = defaultSettings.promptInjection.sceneList;
                    inj.followUpdates = true;
                }
                // 旧的 content 刻意保留不删：万一上面的切分没覆盖到用户写的某一段，
                // 它还在设置里，可以人工找回。插件此后不再读写它。
                console.log('[MoonVoice] 提示词已拆成 body + sceneList',
                            ours ? '（沿用插件的正文，继续跟随更新）'
                                 : '（检测到自写正文，已停止自动更新）');
            }
        } catch (e) { console.warn('[MoonVoice] 提示词迁移失败:', e); }

        // 跟随插件更新：开着的话正文每次读设置都刷到最新默认值 —— 提示词的改进因此
        // 能真正到达用户手里，而不是像旧机制那样只在「换标记」那一次生效。
        // 清单不在此列，它是用户的，任何情况下都不动。
        try {
            const inj = active.promptInjection;
            if (inj && typeof inj === 'object') {
                if (inj.followUpdates !== false && typeof inj.body === 'string'
                    && inj.body !== defaultSettings.promptInjection.body) {
                    inj.body = defaultSettings.promptInjection.body;
                    console.log('[MoonVoice] 提示词正文已同步到当前版本');
                }
                if (typeof inj.sceneList !== 'string') {
                    inj.sceneList = defaultSettings.promptInjection.sceneList;
                }
            }
        } catch (e) { console.warn('[MoonVoice] 提示词同步失败:', e); }
        if (typeof active.voiceMap !== 'object') active.voiceMap = {};
        if (!active.charFirstFloorMap || typeof active.charFirstFloorMap !== 'object') active.charFirstFloorMap = {};
        if (!active.charArchivedMap || typeof active.charArchivedMap !== 'object') active.charArchivedMap = {};
        if (!active.regexFilter || typeof active.regexFilter !== 'object') {
            active.regexFilter = { enabled: false, pattern: '' };
        }
        if (!active.comfyui || typeof active.comfyui !== 'object') {
            active.comfyui = { ...defaultSettings.comfyui };
        } else {
            for (const [k, v] of Object.entries(defaultSettings.comfyui)) {
                if (active.comfyui[k] === undefined) active.comfyui[k] = v;
            }
        }
        return active;
    }

    /**
     * 计算「上一句播完」到「下一句开始」之间该停顿多少秒。
     *
     * 同角色连续说话只需要一个短的换气停顿；换角色时如果也这么短，
     * 两句会糊在一起，听起来像两个人在抢话，所以换人时额外加 speakerChangeGap。
     *
     * @param {string} prevCharacter 刚播完那句的角色
     * @param {string} nextCharacter 即将播放那句的角色
     */
    function getSegmentGap(prevCharacter, nextCharacter) {
        const s = getSettings();
        const base = Math.max(0, parseFloat(s.segmentGap) || 0);
        const extra = Math.max(0, parseFloat(s.speakerChangeGap) || 0);
        const a = (prevCharacter === null || prevCharacter === undefined) ? '' : String(prevCharacter).trim();
        const b = (nextCharacter === null || nextCharacter === undefined) ? '' : String(nextCharacter).trim();
        // 任一侧角色未知时不加码，避免误判成"换人"而拖慢节奏
        const changed = a !== '' && b !== '' && a !== b;
        return base + (changed ? extra : 0);
    }

    // 最近一次实际播放的角色，用于跨消息续播时判断是否换了人
    let lastPlayedCharacter = null;

    /**
     * 统一入口：间隔到了再执行 next()。gap 为 0 时同步执行，避免无谓的异步跳步。
     */
    function runAfterSegmentGap(gapSeconds, next) {
        const ms = Math.max(0, gapSeconds * 1000);
        if (ms > 0) { setTimeout(next, ms); } else { next(); }
    }

    function getRootSettings() {
        getSettings();
        const ctx = getContext();
        if (ctx?.extensionSettings?.[extensionName]) return ctx.extensionSettings[extensionName];
        return null;
    }

    function saveSettings() {
        const ctx = getContext();
        if (!ctx) { console.warn('[MoonVoice] 保存设置失败: 上下文不可用'); return; }
        if (!ctx.extensionSettings) ctx.extensionSettings = {};
        const root = getRootSettings();
        if (!root) return;
        ctx.extensionSettings[extensionName] = root;
        if (typeof ctx.saveSettingsDebounced === 'function') ctx.saveSettingsDebounced();
        else if (typeof ctx.saveSettings === 'function') ctx.saveSettings();
        else console.warn('[MoonVoice] 保存设置失败: 无保存函数');
    }

    function switchPreset(name) {
        const root = getRootSettings();
        if (!root.presets[name]) return;
        root.selected_preset = name;
        saveSettings();
        syncChatTagHiding();   // 这个设置是随预设走的，换预设要跟着换规则
        const settingsEl = document.getElementById('breezetts2-settings');
        const wasStudioOpen = document.getElementById('mv-studio-overlay')?.classList.contains('is-open');
        const overlayEl = document.getElementById('mv-studio-overlay');
        if (overlayEl) overlayEl.remove();
        if (settingsEl) { settingsEl.remove(); injectSettingsPanel(); }
        if (wasStudioOpen) openStudioModal('settings');
        const modalEl = document.getElementById('breezetts2-modal');
        if (modalEl) { modalEl.remove(); showConfigPopup(); }
    }

    /**
     * 一次性迁移：这个设置最早叫「隐藏场景标签」（键名 sceneTagHiding），名字不准确
     * —— 它删的是**整个方括号标签格式**（角色/情感/场景），不只是场景那一段。
     * 改名为 chatTagHiding 时把老值搬过来，免得试过的人丢设置。
     */
    function migrateTagHidingKey() {
        const s = getSettings();
        // 每次加载都归一化并**写回**：既做旧键迁移，也做「旧默认模式 -> 新默认模式」的升级。
        // 只算不写会留下「托管正则已是新的、面板里还显示旧模式」的错位（用户实测报过）。
        const { config, changed, hadLegacy } = normalizeTagHidingSettings(s);
        if (hadLegacy) delete s.sceneTagHiding;
        if (!changed) return;
        s.chatTagHiding = config;
        saveSettings();
        console.log(hadLegacy
            ? '[MoonVoice] 已把旧的「隐藏场景标签」设置迁移为「隐藏方括号标签」'
            : '[MoonVoice] 已把「隐藏方括号标签」的设置归一化（旧默认模式升级为新默认）');
    }

    /**
     * 把「隐藏方括号标签」这个设置同步成一条**酒馆正则**（extension_settings.regex 里我们那条）。
     *
     * 为什么托管酒馆正则而不是自己改 DOM：酒馆的正则扩展本来就是这个用途，它有一条已经
     * 测好的显示管线（markdownOnly 只作用于显示层，不写回聊天记录、也不进提示词）。
     * 插件自己插 DOM 会在消息重渲染 / 编辑 / swipe 时反复失效，还会跟酒馆的渲染抢方向盘。
     * 托管还有个好处：用户能在酒馆的「正则」面板里看见这条规则、也能自己改。
     *
     * 只增删改 id 为 BRACKET_TAG_HIDE_ID 的那一条，**绝不碰用户自己的正则**。
     * @returns {'ok'|'removed'|'disabled-ext'|'bad-pattern'|'no-context'}
     */
    function isPluginEnabled(s = null) {
        const cur = s || getSettings();
        return cur?.pluginEnabled !== false;
    }

    function syncChatTagHiding() {
        const ctx = getContext();
        if (!ctx || !ctx.extensionSettings) return 'no-context';
        const store = ctx.extensionSettings;
        const settings = getSettings();
        const cfg = pickTagHidingConfig(settings);   // 兼容旧的 sceneTagHiding 键
        const list = Array.isArray(store.regex) ? store.regex : [];
        const existing = findScript(list);

        if (!isPluginEnabled(settings) || !cfg.enabled) {
            // 关掉时把托管的那条删掉，不留垃圾规则
            if (existing) {
                store.regex = removeScript(list);
                saveSettings();
                console.log('[MoonVoice] 已移除托管的「隐藏方括号标签」正则');
                return 'removed';
            }
            return 'removed';
        }
        // 酒馆的正则扩展被停用时规则不会生效，提前告诉用户（面板上也会提示）
        if (Array.isArray(ctx.disabledExtensions) && ctx.disabledExtensions.includes('regex')) {
            console.warn('[MoonVoice] 酒馆的正则扩展处于停用状态，「隐藏方括号标签」不会生效');
            return 'disabled-ext';
        }
        const script = buildSceneHideScript(cfg);
        if (!script) {
            console.warn('[MoonVoice] 隐藏方括号标签的正则非法，未写入:', cfg.pattern);
            return 'bad-pattern';
        }
        // 内容没变就不写：避免每次开面板都动一遍 extension_settings（也会白触发一次保存）
        if (existing && JSON.stringify(existing) === JSON.stringify(script)) return 'ok';
        store.regex = upsertScript(list, script);
        saveSettings();
        console.log('[MoonVoice] 已写入托管的「隐藏方括号标签」正则:', script.findRegex);
        return 'ok';
    }

    function getBaseCardId() {
        try {
            const ctx = window.SillyTavern?.getContext?.() || window.getContext?.();
            if (ctx?.characterId !== undefined && ctx?.characterId !== null) return `char_${ctx.characterId}`;
            if (ctx?.groupId) return `group_${ctx.groupId}`;
        } catch (e) { console.error('[MoonVoice] 获取卡片ID失败:', e); }
        return 'default';
    }

    // 方案 A：新聊天按“角色卡 + 当前聊天”完全隔离；升级前已在进行的旧聊天自动兼容原 char_X 绑定与立绘
    function getCardId() {
        const base = getBaseCardId();
        if (base === 'default') return 'default';
        try {
            const ctx = window.SillyTavern?.getContext?.() || window.getContext?.();
            const rawChatId = (ctx?.chatId !== undefined && ctx?.chatId !== null) ? String(ctx.chatId).trim() : '';
            if (!rawChatId) return base;
            const scopedId = `${base}__c_${_mvParaHash(rawChatId)}`;
            const root = getRootSettings();
            if (root?.chatScopedKnown?.[scopedId] === 'scoped') {
                return scopedId;
            }
            const chatLen = Array.isArray(ctx?.chat) ? ctx.chat.length : 0;
            if (chatLen <= 1) {
                if (root) {
                    if (!root.chatScopedKnown) root.chatScopedKnown = {};
                    root.chatScopedKnown[scopedId] = 'scoped';
                    saveSettings();
                }
                return scopedId;
            }
            // 旧版升级前的已有长对话（未标记 scoped）：沿用原 base ID，避免已绑定的透明立绘/声线/底盘丢失
            return base;
        } catch (e) { console.error('[MoonVoice] 获取聊天隔离ID失败:', e); }
        return base;
    }

    function getCardName() {
        try {
            const ctx = window.SillyTavern?.getContext?.() || window.getContext?.();
            if (ctx?.characterId !== undefined) return ctx.name || ctx.characters?.[ctx.characterId]?.name || '未知角色';
            if (ctx?.groupId) return ctx.groups?.find(g => g.id === ctx.groupId)?.name || '群组';
        } catch (e) { }
        return '默认';
    }

    function getVoiceMap() {
        const root = getRootSettings();
        if (!root) return {};
        if (!root.voiceMap) root.voiceMap = {};
        const cardId = getCardId();
        if (!root.voiceMap[cardId]) root.voiceMap[cardId] = {};
        return root.voiceMap[cardId];
    }

    function getVoiceSourceMap() {
        const root = getRootSettings();
        if (!root) return {};
        if (!root.voiceSourceMap) root.voiceSourceMap = {};
        const cardId = getCardId();
        if (!root.voiceSourceMap[cardId]) root.voiceSourceMap[cardId] = {};
        return root.voiceSourceMap[cardId];
    }

    function getCharFirstFloorMap() {
        const root = getRootSettings();
        if (!root) return {};
        if (!root.charFirstFloorMap) root.charFirstFloorMap = {};
        const cardId = getCardId();
        if (!root.charFirstFloorMap[cardId]) root.charFirstFloorMap[cardId] = {};
        return root.charFirstFloorMap[cardId];
    }

    function getCharArchivedMap() {
        const root = getRootSettings();
        if (!root) return {};
        if (!root.charArchivedMap) root.charArchivedMap = {};
        const cardId = getCardId();
        if (!root.charArchivedMap[cardId]) root.charArchivedMap[cardId] = {};
        return root.charArchivedMap[cardId];
    }

    function getComfyConfig() {
        const s = getSettings();
        if (!s.comfyui || typeof s.comfyui !== 'object') {
            s.comfyui = { ...defaultSettings.comfyui };
        }
        return s.comfyui;
    }

    // ==================== 正文插画 IndexedDB 持久缓存与行内解析 ====================
    const mvIllusMem = new Map();
    const mvIllusAutoTriggered = new Set();
    let _mvIllusDbPromise = null;

    function _openIllusDb() {
        if (_mvIllusDbPromise) return _mvIllusDbPromise;
        _mvIllusDbPromise = new Promise((resolve) => {
            try {
                const req = indexedDB.open('MoonVoiceIllusDB', 1);
                req.onupgradeneeded = () => {
                    const db = req.result;
                    if (!db.objectStoreNames.contains('illus')) db.createObjectStore('illus');
                };
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => resolve(null);
            } catch {
                resolve(null);
            }
        });
        return _mvIllusDbPromise;
    }

    async function getIllusCache(key) {
        if (mvIllusMem.has(key)) return mvIllusMem.get(key);
        const db = await _openIllusDb();
        if (!db) return null;
        return new Promise((resolve) => {
            try {
                const tx = db.transaction('illus', 'readonly');
                const req = tx.objectStore('illus').get(key);
                req.onsuccess = () => {
                    if (req.result) mvIllusMem.set(key, req.result);
                    resolve(req.result || null);
                };
                req.onerror = () => resolve(null);
            } catch {
                resolve(null);
            }
        });
    }

    async function setIllusCache(key, val) {
        mvIllusMem.set(key, val);
        const db = await _openIllusDb();
        if (!db) return;
        return new Promise((resolve) => {
            try {
                const tx = db.transaction('illus', 'readwrite');
                tx.oncomplete = () => resolve(true);
                tx.onerror = () => { console.warn('[MoonVoice Illus] IndexedDB 写入失败:', tx.error); resolve(false); };
                tx.onabort = () => { console.warn('[MoonVoice Illus] IndexedDB 事务中止:', tx.error); resolve(false); };
                tx.objectStore('illus').put(val, key);
            } catch (err) {
                console.warn('[MoonVoice Illus] IndexedDB put 异常:', err);
                resolve(false);
            }
        });
    }

    function _resolveIllusImgSrc(item) {
        if (!item) return '';
        if (item.file_url) {
            const origin = (getSettings().ttsServer || 'http://127.0.0.1:7881').replace(/\/+$/, '');
            return item.file_url.startsWith('http') ? item.file_url : `${origin}${item.file_url}`;
        }
        return mvDataUrlToBlobUrl(item.dataUrl || '');
    }

    async function prefetchIllusKeys(keys = []) {
        const missing = [...new Set((keys || []).map(k => String(k || '').trim()).filter(k => k && !mvIllusMem.has(k)))];
        if (!missing.length) return;
        try {
            const origin = getSettings().ttsServer || 'http://127.0.0.1:7881';
            const recs = await batchFetchIllusCache(origin, missing);
            for (const [k, v] of Object.entries(recs || {})) {
                if (v && typeof v === 'object') mvIllusMem.set(k, v);
            }
        } catch {}
    }

    async function deleteIllusCache(key) {
        mvIllusMem.delete(key);
        try {
            const origin = getSettings().ttsServer || 'http://127.0.0.1:7881';
            await deleteIllusOnSidecar(origin, key);
        } catch {}
        const db = await _openIllusDb();
        if (!db) return;
        try {
            const tx = db.transaction('illus', 'readwrite');
            tx.objectStore('illus').delete(key);
        } catch {}
    }

    function _normalizeIllusRecord(raw) {
        if (!raw || typeof raw !== 'object') return null;
        const meta = {
            origPrompt: raw.origPrompt,
            editedPrompt: raw.editedPrompt,
            charName: raw.charName,
            fidelity: raw.fidelity,
            strength: raw.strength,
            sizePreset: raw.sizePreset,
            width: raw.width,
            height: raw.height,
            seedMode: raw.seedMode,
            fixedSeed: raw.fixedSeed,
            replaceSecondary: raw.replaceSecondary,
            quantifier: raw.quantifier,
            quantifierFirstOnly: raw.quantifierFirstOnly,
            firstSpecies: raw.firstSpecies,
            replacePrimary: raw.replacePrimary,
            isCollapsed: raw.isCollapsed,
        };
        if (Array.isArray(raw.items) && raw.items.length) {
            const items = raw.items.filter(x => x && (x.dataUrl || x.file_url));
            if (!items.length && !meta.editedPrompt && meta.charName === undefined) return null;
            const activeIndex = items.length ? Math.max(0, Math.min(items.length - 1, Number(raw.activeIndex ?? items.length - 1) || 0)) : 0;
            return { ...meta, activeIndex, items, active: items[activeIndex] || null };
        }
        if (raw.dataUrl || raw.file_url) {
            return { ...meta, activeIndex: 0, items: [raw], active: raw };
        }
        if (meta.editedPrompt !== undefined || meta.charName !== undefined || meta.fidelity !== undefined) {
            return { ...meta, activeIndex: 0, items: [], active: null };
        }
        return null;
    }

    async function saveIllusEditState(key, patch = {}) {
        if (!key) return null;
        const existingRaw = await getIllusCache(key);
        const existing = _normalizeIllusRecord(existingRaw) || { activeIndex: 0, items: [] };
        const next = {
            ...existing,
            ...patch,
            items: existing.items || [],
            activeIndex: patch.activeIndex !== undefined ? patch.activeIndex : (existing.activeIndex || 0),
        };
        delete next.active;
        mvIllusMem.set(key, next);
        try {
            const origin = getSettings().ttsServer || 'http://127.0.0.1:7881';
            const sidecarRec = await saveIllusToSidecar(origin, { key, record: patch });
            if (sidecarRec) {
                mvIllusMem.set(key, sidecarRec);
                return _normalizeIllusRecord(sidecarRec);
            }
        } catch {}
        await setIllusCache(key, next);
        return _normalizeIllusRecord(next);
    }

    async function appendIllusHistory(key, itemPayload, extraMeta = {}) {
        if (!key || !itemPayload?.dataUrl) return _normalizeIllusRecord(itemPayload);
        const existing = _normalizeIllusRecord(await getIllusCache(key));
        const isPara = String(key).startsWith('para_');
        const metaForSave = {
            ...(existing || {}),
            ...extraMeta,
            isCollapsed: extraMeta.isCollapsed !== undefined ? extraMeta.isCollapsed : (existing?.isCollapsed !== undefined ? existing.isCollapsed : isPara),
        };
        delete metaForSave.active;
        delete metaForSave.items;
        try {
            const origin = getSettings().ttsServer || 'http://127.0.0.1:7881';
            const sidecarRec = await saveIllusToSidecar(origin, {
                key,
                record: metaForSave,
                new_image_b64: itemPayload.dataUrl,
                new_item_meta: {
                    seed: itemPayload.seed,
                    prompt: itemPayload.prompt,
                    refUsed: itemPayload.refUsed,
                    refMissing: itemPayload.refMissing,
                    targetChar: itemPayload.targetChar,
                },
            });
            if (sidecarRec) {
                mvIllusMem.set(key, sidecarRec);
                return _normalizeIllusRecord(sidecarRec);
            }
        } catch (err) {
            console.warn('[MoonVoice Illus] 侧车落盘失败，回退本地缓存:', err);
        }
        const items = existing?.items ? [...existing.items, itemPayload] : [itemPayload];
        if (items.length > 10) items.splice(0, items.length - 10);
        const record = { ...metaForSave, activeIndex: items.length - 1, items };
        await setIllusCache(key, record);
        return _normalizeIllusRecord(record);
    }

    async function selectIllusHistoryIndex(key, idx) {
        if (!key) return null;
        const existing = _normalizeIllusRecord(await getIllusCache(key));
        if (!existing || !existing.items.length) return null;
        const nextIdx = Math.max(0, Math.min(existing.items.length - 1, Number(idx) || 0));
        return saveIllusEditState(key, { activeIndex: nextIdx });
    }

    function _applyIllusRecordToCardEl(cardEl, norm) {
        if (!cardEl || !norm) return;
        if (norm.origPrompt !== undefined && !cardEl.dataset.origPrompt) {
            cardEl.dataset.origPrompt = encodeURIComponent(norm.origPrompt);
        }
        if (norm.editedPrompt !== undefined) {
            cardEl.dataset.editedPrompt = encodeURIComponent(norm.editedPrompt);
            cardEl.dataset.prompt = encodeURIComponent(norm.editedPrompt);
        }
        if (norm.charName !== undefined) cardEl.dataset.char = encodeURIComponent(norm.charName || '');
        if (norm.fidelity !== undefined && norm.fidelity !== null) cardEl.dataset.fidelity = String(norm.fidelity);
        if (norm.strength !== undefined && norm.strength !== null) cardEl.dataset.strength = String(norm.strength);
        if (norm.sizePreset !== undefined) cardEl.dataset.sizePreset = String(norm.sizePreset);
        if (norm.width !== undefined) cardEl.dataset.width = String(norm.width);
        if (norm.height !== undefined) cardEl.dataset.height = String(norm.height);
        if (norm.seedMode !== undefined) cardEl.dataset.seedMode = String(norm.seedMode);
        if (norm.fixedSeed !== undefined) cardEl.dataset.fixedSeed = String(norm.fixedSeed);
        if (norm.replaceSecondary !== undefined) cardEl.dataset.replaceAge = norm.replaceSecondary ? '1' : '0';
        if (norm.quantifier !== undefined) cardEl.dataset.ageQuantifier = norm.quantifier ? '1' : '0';
        if (norm.quantifierFirstOnly !== undefined) cardEl.dataset.ageQuantFirst = norm.quantifierFirstOnly ? '1' : '0';
        if (norm.firstSpecies !== undefined) cardEl.dataset.firstSpecies = norm.firstSpecies ? '1' : '0';
        if (norm.replacePrimary !== undefined) cardEl.dataset.replacePrimary = norm.replacePrimary ? '1' : '0';
    }

    let mvIllusActivePromise = null;
    let mvIllusPendingCards = [];
    let mvIllusDrainRunning = false;
    let mvUserVoicePreempted = false;
    let mvAutoTtsWaiters = [];

    function _notifyIllusDrained() {
        if (mvIllusActivePromise || mvIllusPendingCards.length) return;
        const waiters = mvAutoTtsWaiters.splice(0, mvAutoTtsWaiters.length);
        waiters.forEach(fn => { try { fn(); } catch {} });
    }

    function waitForIllusDrain(timeoutMs = 180000) {
        if (!mvIllusActivePromise && !mvIllusPendingCards.length) return Promise.resolve();
        return new Promise(resolve => {
            let done = false;
            const finish = () => {
                if (done) return;
                done = true;
                resolve();
            };
            mvAutoTtsWaiters.push(finish);
            setTimeout(finish, timeoutMs);
        });
    }

    async function preemptIllusForUserVoice() {
        mvUserVoicePreempted = true;
        if (mvIllusPendingCards.length) {
            const dropped = mvIllusPendingCards.splice(0, mvIllusPendingCards.length);
            dropped.forEach(c => {
                const st = c?.querySelector?.('.mv-ic-status');
                if (st) st.textContent = '已让位给语音（可手动点生成）';
            });
        }
        if (mvIllusActivePromise) {
            try { await mvIllusActivePromise; } catch {}
        }
        _notifyIllusDrained();
    }

    async function _drainAutoIllustrateQueue() {
        if (mvIllusDrainRunning) return;
        mvIllusDrainRunning = true;
        try {
            while (mvIllusPendingCards.length) {
                if (mvUserVoicePreempted) {
                    const dropped = mvIllusPendingCards.splice(0, mvIllusPendingCards.length);
                    dropped.forEach(c => {
                        const st = c?.querySelector?.('.mv-ic-status');
                        if (st) st.textContent = '已让位给语音（可手动点生成）';
                    });
                    break;
                }
                const cardEl = mvIllusPendingCards.shift();
                if (!cardEl || !document.body.contains(cardEl)) continue;
                await runInlineCardGeneration(cardEl);
            }
        } finally {
            mvIllusDrainRunning = false;
            _notifyIllusDrained();
        }
    }

    function enqueueAutoIllustrateCard(cardEl) {
        if (!cardEl || mvUserVoicePreempted) return;
        if (mvIllusPendingCards.includes(cardEl)) return;
        const st = cardEl.querySelector('.mv-ic-status');
        if (st && !cardEl.dataset.busy) st.textContent = '排队等待自动生图（图优先，语音冷却中）...';
        mvIllusPendingCards.push(cardEl);
        _drainAutoIllustrateQueue();
    }

    async function runInlineCardGeneration(cardEl) {
        if (!cardEl || cardEl.dataset.busy === '1') return;
        cardEl.dataset.busy = '1';
        cardEl.classList.add('is-generating');
        let _resolveActive = null;
        const prevActive = mvIllusActivePromise;
        mvIllusActivePromise = new Promise(r => { _resolveActive = r; });
        if (prevActive) {
            try { await prevActive; } catch {}
        }
        const cfg = getComfyConfig();
        if (cfg.enabled === false) {
            delete cardEl.dataset.busy;
            cardEl.classList.remove('is-generating');
            if (typeof toastr !== 'undefined') toastr.info('生图功能已在总控中关闭');
            return;
        }
        const sidecarOrigin = getSettings().ttsServer || 'http://127.0.0.1:7881';
        const cardId = getCardId();
        const key = cardEl.dataset.illusKey || '';
        const refChar = decodeURIComponent(cardEl.dataset.char || '').trim();
        const fidStr = cardEl.dataset.fidelity || '';
        const promptText = decodeURIComponent(cardEl.dataset.prompt || '');
        if (!promptText) {
            delete cardEl.dataset.busy;
            cardEl.classList.remove('is-generating');
            return;
        }

        const statusEl = cardEl.querySelector('.mv-ic-status');
        const barTitleEl = cardEl.querySelector('.mv-msg-illus-bar > span');
        const prevBarTitle = barTitleEl ? barTitleEl.textContent : '';
        const actionBtns = cardEl.querySelectorAll('.mv-inline-illus-gen, .mv-inline-illus-regen, .mv-inline-illus-tweak');
        actionBtns.forEach(b => { b.disabled = true; });
        if (statusEl) statusEl.textContent = 'ComfyUI 生图中（独立绘图通道，非语音）...';
        if (barTitleEl) barTitleEl.textContent = 'ComfyUI 重绘中...';

        let hasPortrait = false;
        let matchedCharName = '';
        if (refChar) {
            try {
                const pRes = await fetchCardPortraits(sidecarOrigin, cardId);
                const items = Array.isArray(pRes?.items) ? pRes.items : [];
                const hit = items.find(p => p.char_name === refChar) || items.find(p => String(p.char_name || '').trim() === refChar);
                if (hit) {
                    hasPortrait = true;
                    matchedCharName = hit.char_name;
                }
            } catch (e) {
                console.warn('[MoonVoice Illus] 获取立绘列表失败:', e);
            }
        }
        const chassisTags = (matchedCharName && hasPortrait)
            ? getCharChassisTags(cfg, cardId, matchedCharName)
            : (refChar ? getCharChassisTags(cfg, cardId, refChar) : []);
        const sliderValues = (matchedCharName && hasPortrait)
            ? getCharSliderLoraValues(cfg, cardId, matchedCharName)
            : (refChar ? getCharSliderLoraValues(cfg, cardId, refChar) : {});
        const replaceAge = cardEl.dataset.replaceAge !== undefined ? cardEl.dataset.replaceAge === '1' : (cfg.replaceOtherCharAge !== false);
        const useQuantifier = cardEl.dataset.ageQuantifier !== undefined ? cardEl.dataset.ageQuantifier === '1' : (cfg.ageQuantifier !== false);
        const quantifierFirstOnly = cardEl.dataset.ageQuantFirst !== undefined ? cardEl.dataset.ageQuantFirst === '1' : (cfg.ageQuantifierFirstOnly !== false);
        const firstSpecies = cardEl.dataset.firstSpecies !== undefined ? cardEl.dataset.firstSpecies === '1' : (cfg.firstSpecies !== false);
        const replacePrimary = cardEl.dataset.replacePrimary !== undefined ? cardEl.dataset.replacePrimary === '1' : (cfg.replacePrimaryChar !== false);
        const roleTagMap = {};
        const roleSpeciesMap = {};
        try {
            (getMergedCharacterList() || []).forEach(c => {
                if (!c?.name) return;
                if (c.tag) roleTagMap[c.name] = c.tag;
                const sp = extractSpeciesLabel(getCharChassisTags(cfg, cardId, c.name), cfg);
                if (sp) roleSpeciesMap[c.name] = sp;
            });
        } catch {}
        const finalScenePrompt = applyRoleAgeReplacement(promptText, {
            refCharName: refChar,
            roleTagMap,
            roleSpeciesMap,
            replaceAge,
            useQuantifier,
            quantifierFirstOnly,
            firstSpecies,
            replacePrimary,
        });
        const cardStrength = cardEl.dataset.strength !== undefined ? parseFloat(cardEl.dataset.strength) : cfg.strength;
        const cardWidth = cardEl.dataset.width !== undefined ? alignDim16(cardEl.dataset.width, 768) : cfg.width;
        const cardHeight = cardEl.dataset.height !== undefined ? alignDim16(cardEl.dataset.height, 1024) : cfg.height;
        const cardSeedMode = cardEl.dataset.seedMode || cfg.seedMode;
        const cardFixedSeed = cardEl.dataset.fixedSeed !== undefined ? (parseInt(cardEl.dataset.fixedSeed, 10) || cfg.fixedSeed) : cfg.fixedSeed;
        console.log('[MoonVoice Illus] 生图参数:', { cardId, refChar, matchedCharName, hasPortrait, chassisTags, sliderValues, strength: cardStrength, fidelity: fidStr || cfg.fidelity, styleTag: cfg.styleTag || '', replaceAge, useQuantifier, replacePrimary });

        try {
            const inlineStyle = cfg.inlineStyleCleared ? '' : (cfg.inlineStyleTag || cfg.styleTag || '');
            const built = buildComfyWorkflow({ ...cfg, seedMode: cardSeedMode, fixedSeed: cardFixedSeed, styleTag: inlineStyle }, {
                prompt: finalScenePrompt,
                chassisTags,
                sliderValues,
                width: cardWidth,
                height: cardHeight,
                strength: cardStrength,
                fidelity: fidStr ? parseFloat(fidStr) : cfg.fidelity,
                disableReference: !(matchedCharName && hasPortrait),
            });
            cfg.lastSeed = built.seed;
            saveSettings();

            const res = await generateComfyImage(sidecarOrigin, {
                comfyui_origin: cfg.origin || 'http://127.0.0.1:8188',
                workflow: built.workflow,
                card_id: (matchedCharName && hasPortrait) ? cardId : '',
                char_name: (matchedCharName && hasPortrait) ? matchedCharName : '',
                free_after: true,
            });
            const dataUrl = `data:${res.mime || 'image/png'};base64,${res.image_b64}`;
            const payload = {
                dataUrl,
                seed: built.seed,
                prompt: promptText,
                refUsed: (matchedCharName && hasPortrait) ? matchedCharName : '',
                refMissing: Boolean(refChar && !hasPortrait),
                targetChar: refChar,
            };
            const origPromptVal = decodeURIComponent(cardEl.dataset.origPrompt || '') || promptText;
            const isPara = String(key).startsWith('para_');
            const record = key ? await appendIllusHistory(key, payload, {
                origPrompt: origPromptVal,
                editedPrompt: promptText,
                charName: refChar,
                fidelity: fidStr ? parseFloat(fidStr) : cfg.fidelity,
                strength: cardStrength,
                sizePreset: cardEl.dataset.sizePreset || cfg.sizePreset,
                width: cardWidth,
                height: cardHeight,
                seedMode: cardSeedMode,
                fixedSeed: cardFixedSeed,
                replaceSecondary: replaceAge,
                quantifier: useQuantifier,
                quantifierFirstOnly,
                firstSpecies,
                replacePrimary,
            }) : _normalizeIllusRecord(payload);
            const shouldCollapse = record?.isCollapsed !== undefined ? Boolean(record.isCollapsed) : isPara;
            if (shouldCollapse) _collapseInlineCard(cardEl, record);
            else _renderInlineCardImage(cardEl, record);
        } catch (err) {
            if (statusEl) statusEl.textContent = `ComfyUI 生图失败: ${err.message}`;
            if (barTitleEl && prevBarTitle) barTitleEl.textContent = prevBarTitle;
            actionBtns.forEach(b => { b.disabled = false; });
            if (typeof toastr !== 'undefined') toastr.error(`生图失败: ${err.message}`);
        } finally {
            cardEl.classList.remove('is-generating');
            delete cardEl.dataset.busy;
            if (typeof _resolveActive === 'function') _resolveActive();
            mvIllusActivePromise = null;
            _notifyIllusDrained();
        }
    }

    const mvCollapsedIllusKeys = new Set();
    const mvBlobUrlCache = new Map();

    function mvDataUrlToBlobUrl(dataUrl) {
        if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) return dataUrl || '';
        const cached = mvBlobUrlCache.get(dataUrl);
        if (cached) return cached;
        try {
            const comma = dataUrl.indexOf(',');
            if (comma < 0) return dataUrl;
            const meta = dataUrl.slice(5, comma);
            const mime = meta.split(';')[0] || 'image/png';
            const b64 = dataUrl.slice(comma + 1);
            const bin = atob(b64);
            const bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            const blobUrl = URL.createObjectURL(new Blob([bytes], { type: mime }));
            if (mvBlobUrlCache.size > 80) {
                const firstKey = mvBlobUrlCache.keys().next().value;
                const oldUrl = mvBlobUrlCache.get(firstKey);
                if (oldUrl) try { URL.revokeObjectURL(oldUrl); } catch {}
                mvBlobUrlCache.delete(firstKey);
            }
            mvBlobUrlCache.set(dataUrl, blobUrl);
            return blobUrl;
        } catch {
            return dataUrl;
        }
    }

    function _centerIllusHistoryThumb(stripEl, activeIdx, smooth = true) {
        if (!stripEl) return;
        const btn = stripEl.querySelector(`.mv-illus-hist-thumb[data-hidx="${activeIdx}"]`);
        if (!btn) return;
        const target = Math.max(0, Math.min(
            stripEl.scrollWidth - stripEl.clientWidth,
            btn.offsetLeft - (stripEl.clientWidth - btn.offsetWidth) / 2
        ));
        if (smooth && typeof stripEl.scrollTo === 'function') stripEl.scrollTo({ left: target, behavior: 'smooth' });
        else stripEl.scrollLeft = target;
    }

    function _preloadIllusNeighbors(items, idx) {
        if (!Array.isArray(items) || items.length <= 1) return;
        [idx - 1, idx + 1].forEach((n) => {
            if (n < 0 || n >= items.length) return;
            const src = _resolveIllusImgSrc(items[n]);
            if (!src) return;
            const img = new Image();
            img.decoding = 'async';
            img.src = src;
            if (typeof img.decode === 'function') img.decode().catch(() => {});
        });
    }

    function _renderInlineCardImage(cardEl, rawOrRecord) {
        const norm = _normalizeIllusRecord(rawOrRecord);
        const payload = norm?.active;
        const imgSrc = _resolveIllusImgSrc(payload);
        if (!cardEl || !imgSrc) return;
        cardEl._mvRecord = norm;
        cardEl._mvPayload = payload;
        const key = cardEl.dataset.illusKey || '';
        if (key) mvCollapsedIllusKeys.delete(key);
        delete cardEl.dataset.collapsed;
        cardEl.classList.add('has-image');
        cardEl.classList.remove('is-collapsed');
        const hasHistory = norm.items.length > 1;
        const activeIdx = Math.max(0, Math.min(norm.items.length - 1, Number(norm.activeIndex) || 0));
        const mediaHtml = hasHistory
            ? `<div class="mv-illus-fade-stage"><img class="mv-msg-illus-img mv-illus-fade-base" src="${imgSrc}" alt="剧情插画" decoding="async"><img class="mv-msg-illus-img mv-illus-fade-ghost" alt="" aria-hidden="true" decoding="async"></div>`
            : `<img class="mv-msg-illus-img" src="${imgSrc}" alt="剧情插画" loading="lazy">`;
        const historyHtml = hasHistory
            ? `<div class="mv-illus-history-strip" title="点击切换历史生成图">${norm.items.map((it, i) => `<button type="button" class="mv-illus-hist-thumb${i === activeIdx ? ' is-active' : ''}" data-hidx="${i}" title="历史第 ${i + 1} 张"><img src="${_resolveIllusImgSrc(it)}" alt="" loading="lazy"></button>`).join('')}</div>`
            : '';
        cardEl.innerHTML = `<div class="mv-msg-illus-img-wrap${hasHistory ? ' has-history' : ''}">${mediaHtml}<div class="mv-illus-tl-actions"><button type="button" class="mv-illus-overlay-icon mv-inline-illus-delete" title="删除此图">${mvIcon('trash')}</button></div><div class="mv-illus-tr-actions"><button type="button" class="mv-illus-overlay-icon mv-inline-illus-tweak" title="微调参数生图">${mvIcon('gear')}</button><button type="button" class="mv-illus-overlay-icon mv-inline-illus-collapse" title="收起图片"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M5 12h14"/></svg></button></div><div class="mv-illus-bl-actions"><button type="button" class="mv-illus-overlay-pill mv-inline-illus-regen" title="重新生图">${mvIcon('refresh')}<span>重绘</span></button></div>${historyHtml}</div>`;
        const wrapEl = cardEl.querySelector('.mv-msg-illus-img-wrap');
        const stripEl = cardEl.querySelector('.mv-illus-history-strip');
        if (stripEl) requestAnimationFrame(() => _centerIllusHistoryThumb(stripEl, activeIdx, false));
        if (hasHistory) _preloadIllusNeighbors(norm.items, activeIdx);
        if (wrapEl) _bindInlineIllusSwipe(cardEl, wrapEl);
    }

    function _bindInlineIllusSwipe(cardEl, wrapEl) {
        if (!cardEl || !wrapEl) return;
        const baseImg = wrapEl.querySelector('.mv-illus-fade-base');
        const ghostImg = wrapEl.querySelector('.mv-illus-fade-ghost');
        const stripEl = wrapEl.querySelector('.mv-illus-history-strip');
        let sx = 0, sy = 0, st = 0, lastDx = 0, axis = '', tracking = false, mouseDown = false;
        let previewIdx = -1, rafId = 0, pendingDx = 0, animGen = 0, animTimer = 0;
        const isCtrl = (el) => Boolean(el?.closest?.('button, .mv-illus-history-strip, .mv-illus-tl-actions, .mv-illus-tr-actions, .mv-illus-bl-actions'));
        const EASE = 'opacity 0.34s cubic-bezier(0.22, 1, 0.36, 1), transform 0.34s cubic-bezier(0.22, 1, 0.36, 1)';
        const resetLayers = () => {
            if (baseImg) { baseImg.style.transition = 'none'; baseImg.style.opacity = '1'; baseImg.style.transform = 'none'; }
            if (ghostImg) { ghostImg.style.transition = 'none'; ghostImg.style.opacity = '0'; ghostImg.style.visibility = 'hidden'; ghostImg.style.transform = 'none'; }
            previewIdx = -1;
        };
        const finishCommit = (idx, src, gen) => {
            if (gen !== animGen) return;
            if (baseImg && src) baseImg.src = src;
            resetLayers();
            if (cardEl._mvRecord?.items) _preloadIllusNeighbors(cardEl._mvRecord.items, idx);
        };
        const updateStrip = (idx, smooth = true) => {
            if (!stripEl) return;
            stripEl.querySelectorAll('.mv-illus-hist-thumb').forEach((b) => b.classList.toggle('is-active', Number(b.dataset.hidx) === idx));
            _centerIllusHistoryThumb(stripEl, idx, smooth);
        };
        const transitionToIndex = (nextIdx, fromDrag = false) => {
            const rec = cardEl._mvRecord;
            if (!rec || !Array.isArray(rec.items) || !rec.items.length || !baseImg || !ghostImg) return;
            const cur = Number.isFinite(rec.activeIndex) ? rec.activeIndex : 0;
            const clamped = Math.max(0, Math.min(rec.items.length - 1, nextIdx));
            if (clamped === cur) {
                animGen++; clearTimeout(animTimer);
                baseImg.style.transition = EASE; baseImg.style.opacity = '1'; baseImg.style.transform = 'none';
                ghostImg.style.transition = EASE; ghostImg.style.opacity = '0';
                const gen = animGen;
                animTimer = setTimeout(() => { if (gen === animGen) resetLayers(); }, 350);
                return;
            }
            const targetSrc = _resolveIllusImgSrc(rec.items[clamped]);
            if (!targetSrc) return;
            const dir = clamped > cur ? 1 : -1;
            animGen++; clearTimeout(animTimer);
            const gen = animGen;
            rec.activeIndex = clamped; rec.active = rec.items[clamped]; cardEl._mvPayload = rec.active;
            updateStrip(clamped, true);
            const key = cardEl.dataset.illusKey || '';
            if (key) selectIllusHistoryIndex(key, clamped).catch(() => {});
            const runFade = () => {
                if (gen !== animGen) return;
                baseImg.style.transition = EASE; ghostImg.style.transition = EASE;
                baseImg.style.opacity = '0'; baseImg.style.transform = `translate3d(${-dir * 10}px,0,0) scale(0.988)`;
                ghostImg.style.opacity = '1'; ghostImg.style.transform = 'translate3d(0,0,0) scale(1)';
                animTimer = setTimeout(() => finishCommit(clamped, targetSrc, gen), 350);
            };
            if (fromDrag && previewIdx === clamped && ghostImg.getAttribute('src') === targetSrc) {
                runFade();
            } else {
                ghostImg.style.transition = 'none'; ghostImg.src = targetSrc;
                ghostImg.style.visibility = 'visible'; ghostImg.style.opacity = '0';
                ghostImg.style.transform = `translate3d(${dir * 10}px,0,0) scale(1.012)`;
                baseImg.style.transition = 'none';
                requestAnimationFrame(runFade);
            }
        };
        cardEl._mvSelectHistory = (idx) => transitionToIndex(idx, false);
        const paintDrag = () => {
            rafId = 0;
            const rec = cardEl._mvRecord;
            if (!baseImg || !ghostImg || !rec || !Array.isArray(rec.items) || rec.items.length <= 1) return;
            const cur = Number.isFinite(rec.activeIndex) ? rec.activeIndex : 0;
            const dx = pendingDx, dir = dx < 0 ? 1 : -1, targetIdx = cur + dir;
            const w = Math.max(140, wrapEl.clientWidth || 300);
            if (targetIdx >= 0 && targetIdx < rec.items.length) {
                const targetSrc = _resolveIllusImgSrc(rec.items[targetIdx]);
                if (targetSrc && previewIdx !== targetIdx) {
                    previewIdx = targetIdx;
                    ghostImg.style.transition = 'none';
                    if (ghostImg.getAttribute('src') !== targetSrc) ghostImg.src = targetSrc;
                    ghostImg.style.visibility = 'visible';
                }
                const p = Math.min(1, Math.abs(dx) / Math.min(260, w * 0.55));
                baseImg.style.transition = 'none'; ghostImg.style.transition = 'none';
                baseImg.style.opacity = String(1 - p * 0.85);
                baseImg.style.transform = `translate3d(${-dir * p * 12}px,0,0) scale(${1 - p * 0.012})`;
                ghostImg.style.opacity = String(p);
                ghostImg.style.transform = `translate3d(${dir * (1 - p) * 12}px,0,0) scale(${0.988 + p * 0.012})`;
            } else {
                previewIdx = -1;
                ghostImg.style.opacity = '0'; ghostImg.style.visibility = 'hidden';
                baseImg.style.transition = 'none';
                baseImg.style.opacity = String(1 - Math.min(0.12, Math.abs(dx) / 600));
                baseImg.style.transform = `translate3d(${dx * 0.06}px,0,0)`;
            }
        };
        const beginDrag = (x, y) => {
            sx = x; sy = y; st = Date.now(); lastDx = 0; pendingDx = 0; axis = ''; previewIdx = -1;
            if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
            animGen++; clearTimeout(animTimer);
            const rec = cardEl._mvRecord;
            if (rec?.active && baseImg) {
                const curSrc = _resolveIllusImgSrc(rec.active);
                if (curSrc && baseImg.getAttribute('src') !== curSrc) baseImg.src = curSrc;
            }
            resetLayers();
        };
        const moveDrag = (x, y, ev) => {
            const rec = cardEl._mvRecord;
            if (!baseImg || !ghostImg || !rec || !Array.isArray(rec.items) || rec.items.length <= 1) return false;
            const dx = x - sx, dy = y - sy;
            if (!axis) { if (Math.hypot(dx, dy) < 6) return false; axis = Math.abs(dx) > Math.abs(dy) * 1.15 ? 'x' : 'y'; }
            if (axis !== 'x') return false;
            if (ev && ev.cancelable) ev.preventDefault();
            lastDx = dx; pendingDx = dx;
            if (!rafId) rafId = requestAnimationFrame(paintDrag);
            return true;
        };
        const endDrag = () => {
            if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
            const rec = cardEl._mvRecord;
            if (!baseImg || !ghostImg || !rec || !Array.isArray(rec.items) || rec.items.length <= 1) return;
            const cur = Number.isFinite(rec.activeIndex) ? rec.activeIndex : 0;
            if (axis !== 'x') { resetLayers(); return; }
            const w = Math.max(120, wrapEl.clientWidth || 300);
            const ok = (Math.abs(lastDx) >= 24 && Date.now() - st <= 300) || Math.abs(lastDx) >= w * 0.14;
            if (ok && lastDx < 0 && cur < rec.items.length - 1) transitionToIndex(cur + 1, true);
            else if (ok && lastDx > 0 && cur > 0) transitionToIndex(cur - 1, true);
            else transitionToIndex(cur, true);
        };
        wrapEl.addEventListener('touchstart', (e) => { e.stopPropagation(); if (!e.touches || e.touches.length !== 1 || isCtrl(e.target)) { tracking = false; return; } tracking = true; beginDrag(e.touches[0].clientX, e.touches[0].clientY); }, { passive: true });
        wrapEl.addEventListener('touchmove', (e) => { e.stopPropagation(); if (tracking && e.touches?.length) moveDrag(e.touches[0].clientX, e.touches[0].clientY, e); }, { passive: false });
        wrapEl.addEventListener('touchend', (e) => { e.stopPropagation(); if (tracking) { tracking = false; endDrag(); } }, { passive: true });
        wrapEl.addEventListener('touchcancel', (e) => { e.stopPropagation(); if (tracking) { tracking = false; endDrag(); } }, { passive: true });
        wrapEl.addEventListener('mousedown', (e) => { if (e.button === 0 && !isCtrl(e.target)) { mouseDown = true; beginDrag(e.clientX, e.clientY); } });
        wrapEl.addEventListener('mousemove', (e) => { if (mouseDown) moveDrag(e.clientX, e.clientY, e); });
        const onUp = () => { if (mouseDown) { mouseDown = false; endDrag(); } };
        wrapEl.addEventListener('mouseup', onUp);
        wrapEl.addEventListener('mouseleave', onUp);
    }

    if (!window.__mvIllusSwipeGuardBound) {
        window.__mvIllusSwipeGuardBound = true;
        const _blockStSwipeOnIllus = (e) => {
            if (e.target?.closest?.('.mv-inline-illus-card, .mv-msg-illus-img-wrap')) {
                e.stopImmediatePropagation();
                e.stopPropagation();
            }
        };
        document.addEventListener('swiped-left', _blockStSwipeOnIllus, true);
        document.addEventListener('swiped-right', _blockStSwipeOnIllus, true);
        document.addEventListener('swiped', _blockStSwipeOnIllus, true);
    }

    function _collapseInlineCard(cardEl, rawOrRecord = null) {
        if (!cardEl) return;
        const norm = rawOrRecord ? _normalizeIllusRecord(rawOrRecord) : (cardEl._mvRecord || _normalizeIllusRecord(cardEl._mvPayload));
        const payload = norm?.active;
        const imgSrc = _resolveIllusImgSrc(payload);
        if (!imgSrc) return;
        if (norm) cardEl._mvRecord = norm;
        cardEl._mvPayload = payload;
        const key = cardEl.dataset.illusKey || '';
        if (key) {
            mvCollapsedIllusKeys.add(key);
            mvCollapsedIllusKeys.delete(`open:${key}`);
        }
        cardEl.dataset.collapsed = '1';
        cardEl.classList.add('has-image', 'is-collapsed');
        const refChar = decodeURIComponent(cardEl.dataset.char || '') || payload.targetChar || payload.refUsed || '';
        const sidecarOrigin = getSettings().ttsServer || 'http://127.0.0.1:7881';
        const cardId = getCardId();
        const portraits = mvCardPortraitsMem.get(cardId)?.items || [];
        const hasRef = Boolean(refChar);
        cardEl.innerHTML = `
            <div class="mv-msg-illus-collapsed${hasRef ? '' : ' is-noref'}" title="点击展开插画">
                <img class="mv-msg-illus-collapsed-bg" src="${imgSrc}" alt="" aria-hidden="true">
                <div class="mv-msg-illus-collapsed-fg">
                    ${hasRef ? `
                        <div class="mv-ic-left mv-collapsed-ref">
                            ${_renderCharCircleAvatarHtml(refChar, portraits, sidecarOrigin)}
                            <span class="mv-ic-charname">${escapeHtmlAttrText(refChar)}</span>
                        </div>
                        <span class="mv-illus-signature is-mini"><span class="mv-sig-cn">月声</span><span class="mv-sig-en">by</span><span class="mv-sig-cn">么有</span></span>
                    ` : `
                        <span class="mv-illus-signature is-mini"><span class="mv-sig-cn">月声</span><span class="mv-sig-en">by</span><span class="mv-sig-cn">么有</span></span>
                    `}
                    <span class="mv-illus-expand-hint">点击展开 <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg></span>
                </div>
            </div>
        `;
        if (hasRef && !portraits.length) {
            _getCachedCardPortraits(cardId).then(items => {
                if (!document.body.contains(cardEl) || !cardEl.classList.contains('is-collapsed')) return;
                const leftEl = cardEl.querySelector('.mv-collapsed-ref');
                if (leftEl) {
                    leftEl.innerHTML = `${_renderCharCircleAvatarHtml(refChar, items, sidecarOrigin)}<span class="mv-ic-charname">${escapeHtmlAttrText(refChar)}</span>`;
                }
            });
        }
    }

    const mvCardPortraitsMem = new Map();
    async function _getCachedCardPortraits(cardId, force = false) {
        const cid = cardId || 'default';
        const hit = mvCardPortraitsMem.get(cid);
        if (!force && hit && (Date.now() - hit.ts < 15000)) return hit.items;
        try {
            const sidecarOrigin = getSettings().ttsServer || 'http://127.0.0.1:7881';
            const res = await fetchCardPortraits(sidecarOrigin, cid);
            const items = Array.isArray(res?.items) ? res.items : [];
            mvCardPortraitsMem.set(cid, { ts: Date.now(), items });
            return items;
        } catch {
            return hit?.items || [];
        }
    }

    function _renderCharCircleAvatarHtml(charName, portraits = [], sidecarOrigin = '') {
        const clean = String(charName || '').trim();
        if (!clean) {
            return `<span class="mv-ic-avatar is-empty">${mvIcon('camera')}</span>`;
        }
        const p = portraits.find(x => x.char_name === clean);
        const rawUrl = p?.cutout_url || p?.portrait_url || '';
        if (rawUrl) {
            const src = rawUrl.startsWith('http') ? rawUrl : `${sidecarOrigin}${rawUrl}`;
            return `<span class="mv-ic-avatar"><img src="${escapeHtmlAttrText(src)}" alt=""></span>`;
        }
        const color = (getRootSettings()?.charColorMap?.[clean]) || '#4a5568';
        return `<span class="mv-ic-avatar is-fallback" style="background:${escapeHtmlAttrText(color)};">${escapeHtmlAttrText(clean.slice(0, 2))}</span>`;
    }

    function _renderPromptPreviewHtml(cfg, { refChar = '', chassisTags = [], promptText = '', replaceAge = true, useQuantifier = true, quantifierFirstOnly = true, firstSpecies = true, replacePrimary = true } = {}) {
        const cardId = getCardId();
        const roleTagMap = {};
        const roleSpeciesMap = {};
        try {
            (getMergedCharacterList() || []).forEach(c => {
                if (!c?.name) return;
                if (c.tag) roleTagMap[c.name] = c.tag;
                const sp = extractSpeciesLabel(getCharChassisTags(cfg, cardId, c.name), cfg);
                if (sp) roleSpeciesMap[c.name] = sp;
            });
        } catch {}
        const processed = applyRoleAgeReplacement(promptText, { refCharName: refChar, roleTagMap, roleSpeciesMap, replaceAge, useQuantifier, quantifierFirstOnly, firstSpecies, replacePrimary });
        const styleTag = cfg?.inlineStyleCleared ? '' : String(cfg?.inlineStyleTag || cfg?.styleTag || '').trim();
        const chips = [];
        if (styleTag) chips.push(`<span class="mv-pv-badge is-style">风格 · ${escapeHtmlAttrText(styleTag)}</span>`);
        if (chassisTags.length) chips.push(`<span class="mv-pv-badge is-chassis">底盘 · ${escapeHtmlAttrText(chassisTags.join(' / '))}</span>`);
        chips.push(`<span class="mv-pv-badge is-body">正文 · ${escapeHtmlAttrText(processed || '（空）')}</span>`);
        return chips.join('');
    }

    function _renderInlineCardPlaceholder(cardEl) {
        if (!cardEl) return;
        const refChar = decodeURIComponent(cardEl.dataset.char || '');
        const sidecarOrigin = getSettings().ttsServer || 'http://127.0.0.1:7881';
        const cardId = getCardId();
        const cachedList = mvCardPortraitsMem.get(cardId)?.items || [];
        const isPara = String(cardEl.dataset.illusKey || '').startsWith('para_') || cardEl.classList.contains('mv-para-prep-card');
        const allChars = isPara && !refChar ? _getActiveChatCharacters().slice(0, 3) : [];
        const _resolveCharBgUrl = (charName, list) => {
            const clean = String(charName || '').trim();
            if (!clean) return '';
            const p = (list || []).find(x => x.char_name === clean);
            const rawUrl = p?.portrait_url || p?.cutout_url || '';
            if (!rawUrl) return '';
            return rawUrl.startsWith('http') ? rawUrl : `${sidecarOrigin}${rawUrl}`;
        };
        const bgSrc = _resolveCharBgUrl(refChar, cachedList) || (allChars.length ? _resolveCharBgUrl(allChars[0].name, cachedList) : '');
        const bgHtml = bgSrc ? `<img class="mv-ic-glass-bg" src="${escapeHtmlAttrText(bgSrc)}" alt="" aria-hidden="true">` : '';
        const avatarHtml = (isPara && !refChar && allChars.length > 1)
            ? `<div class="mv-para-mini-avatars">${allChars.map(c => _renderCharCircleAvatarHtml(c.name, cachedList, sidecarOrigin)).join('')}</div>`
            : _renderCharCircleAvatarHtml(refChar, cachedList, sidecarOrigin);
        cardEl.classList.remove('has-image', 'is-collapsed');
        cardEl.innerHTML = `
            <div class="mv-ic-glass-bar${bgSrc ? ' has-char-bg' : ''}">
                ${bgHtml}
                <div class="mv-ic-left">
                    ${avatarHtml}
                    <span class="mv-ic-charname">${escapeHtmlAttrText(refChar || (isPara ? '未选主角' : '风景 / 多人'))}</span>
                </div>
                <div class="mv-ic-btns">
                    ${isPara
                        ? `<button type="button" class="mv-rect-btn mv-rect-ghost mv-inline-illus-tweak">优化</button>`
                        : `<button type="button" class="mv-illus-gear-bare mv-inline-illus-tweak" title="编辑生图参数">${mvIcon('gear')}</button>`
                    }
                    <button type="button" class="mv-rect-btn mv-rect-primary mv-inline-illus-gen">${mvIcon('sparkle')} 生图</button>
                </div>
            </div>
        `;
        if (refChar && !cachedList.length) {
            _getCachedCardPortraits(cardId).then(items => {
                if (!document.body.contains(cardEl) || cardEl.classList.contains('has-image') || cardEl.querySelector('.mv-para-prep-expanded')) return;
                const leftEl = cardEl.querySelector('.mv-ic-left');
                if (leftEl) {
                    leftEl.innerHTML = `${_renderCharCircleAvatarHtml(refChar, items, sidecarOrigin)}<span class="mv-ic-charname">${escapeHtmlAttrText(refChar)}</span>`;
                }
                const barEl = cardEl.querySelector('.mv-ic-glass-bar');
                const asyncBg = _resolveCharBgUrl(refChar, items);
                if (barEl && asyncBg && !barEl.querySelector('.mv-ic-glass-bg')) {
                    const img = document.createElement('img');
                    img.className = 'mv-ic-glass-bg';
                    img.src = asyncBg;
                    img.alt = '';
                    img.setAttribute('aria-hidden', 'true');
                    barEl.prepend(img);
                    barEl.classList.add('has-char-bg');
                }
            });
        }
    }

    function _getIllusChatKey() {
        try {
            const cid = getContext()?.chatId || 'default';
            return _mvParaHash(String(cid));
        } catch {
            return 'default';
        }
    }

    function _buildInlineIllusKey(cardId, mesId, idx, normChar, promptText) {
        const hash = _mvParaHash(`${normChar || ''}|${promptText || ''}`);
        return `${cardId}::${_getIllusChatKey()}::${mesId || 'x'}::${idx}::${hash}`;
    }

    function _buildInlineCardHtml(key, normChar, fidRaw, promptText) {
        const fidAttr = fidRaw !== null && fidRaw !== undefined && fidRaw !== '' ? ` data-fidelity="${escapeHtmlAttrText(String(fidRaw))}"` : '';
        return `<div class="mv-inline-illus-card" data-illus-key="${escapeHtmlAttrText(key)}" data-char="${encodeURIComponent(normChar || '')}"${fidAttr} data-prompt="${encodeURIComponent(promptText)}"></div>`;
    }

    function processInlineImageDirectives(msg, mesText) {
        if (!msg || !mesText) return;
        const cfg = getComfyConfig();
        if (cfg.enabled === false) return;
        const mesId = getMessageId(msg);
        const cardId = getBaseCardId();
        let html = mesText.innerHTML;
        let replaced = false;
        let idx = 0;

        // 1. 优先直接替换 DOM 中仍保留完整 [画面|...] 的指令
        if (html.includes('[画面|')) {
            const re = /\[画面\|([^\]|<\n]+?)(?:\|fidelity\s*=\s*([01](?:\.\d+)?))?\]\s*(?:<q[^>]*>\s*)?(?:“([^”<\n]+)”|"([^"<\n]+)"|&quot;([^&<\n]+)&quot;)(?:\s*<\/q>)?/gi;
            html = html.replace(re, (full, rawChar, fidRaw, q1, q2, q3) => {
                const cName = String(rawChar || '').trim();
                const normChar = (!cName || cName === '无' || cName === '风景') ? '' : cName;
                const promptText = String(q1 || q2 || q3 || '').trim();
                if (!promptText) return full;
                replaced = true;
                const key = _buildInlineIllusKey(cardId, mesId, idx++, normChar, promptText);
                return _buildInlineCardHtml(key, normChar, fidRaw, promptText);
            });
        }

        // 2. 兼容酒馆「隐藏方括号标签」正则：正则可能已先剥离了 [画面|...]，DOM 中仅剩带引号的画面描述
        const ctx = getContext();
        const rawMes = mesId ? ctx?.chat?.[parseInt(mesId)]?.mes : '';
        const rawDirectives = rawMes ? extractImageDirectives(rawMes) : [];
        if (rawDirectives.length > 0) {
            for (const dir of rawDirectives) {
                const key = _buildInlineIllusKey(cardId, mesId, dir.index, dir.charName, dir.prompt);
                if (html.includes(`data-illus-key="${escapeHtmlAttrText(key)}"`)) continue;
                const escPrompt = dir.prompt.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                const quoteOnlyRe = new RegExp(`(?:<q[^>]*>\\s*)?(?:“|&quot;|")?${escPrompt}(?:”|&quot;|")?(?:\\s*<\\/q>)?`);
                const cardHtml = _buildInlineCardHtml(key, dir.charName, dir.fidelity, dir.prompt);
                if (quoteOnlyRe.test(html)) {
                    html = html.replace(quoteOnlyRe, cardHtml);
                    replaced = true;
                } else {
                    html += cardHtml;
                    replaced = true;
                }
            }
        }

        if (replaced) {
            mesText.innerHTML = html;
        }

        const cards = Array.from(mesText.querySelectorAll('.mv-inline-illus-card'));
        cards.forEach(cardEl => {
            if (!cardEl.dataset.origPrompt && cardEl.dataset.prompt) {
                cardEl.dataset.origPrompt = cardEl.dataset.prompt;
            }
            if (!cardEl.innerHTML.trim()) _renderInlineCardPlaceholder(cardEl);
        });
        const batchKeys = cards.map(c => c.dataset.illusKey || '').filter(Boolean);
        prefetchIllusKeys(batchKeys).then(() => {
            batchKeys.forEach(key => {
                const cardEl = mesText.querySelector(`.mv-inline-illus-card[data-illus-key="${CSS.escape(key)}"]`);
                if (!cardEl) return;
                getIllusCache(key).then(cached => {
                    const norm = _normalizeIllusRecord(cached);
                    if (norm) _applyIllusRecordToCardEl(cardEl, norm);
                    if (norm?.active && _resolveIllusImgSrc(norm.active)) {
                        const isCollapsed = mvCollapsedIllusKeys.has(key) || cardEl.dataset.collapsed === '1' || (norm.isCollapsed === true && !mvCollapsedIllusKeys.has(`open:${key}`));
                        if (isCollapsed) {
                            _collapseInlineCard(cardEl, norm);
                        } else {
                            _renderInlineCardImage(cardEl, norm);
                        }
                    } else {
                        if (norm && !norm.active && !cardEl.classList.contains('has-image')) {
                            _renderInlineCardPlaceholder(cardEl);
                        }
                        if (cfg.autoIllustrate && !mvIllusAutoTriggered.has(key)) {
                            mvIllusAutoTriggered.add(key);
                            mvUserVoicePreempted = false;
                            if ((cfg.autoScheduleMode || 'image_first') !== 'interleave') {
                                enqueueAutoIllustrateCard(cardEl);
                            }
                        }
                    }
                });
            });
        });
    }

    // 单楼角色增量缓存：mesId -> Set<charName>，避免上百层对话时重复全篇扫描
    const mesCharsCache = new Map();
    let lastTrackedCardChatKey = '';

    function extractCharsFromText(rawText) {
        const list = [];
        if (!rawText) return list;
        String(rawText).split('\n').forEach(line => {
            const parsed = parseVNLine(line.trim());
            if (parsed?.character && !['旁白', 'Narrator'].includes(parsed.character)) {
                list.push({ name: parsed.character, tag: parsed.voiceTag || '' });
            }
        });
        return list;
    }

    function touchCharacterPresence(charName, mesId) {
        const key = String(charName || '').trim();
        if (!key || ['旁白', 'Narrator'].includes(key)) return false;
        let changed = false;
        const archivedMap = getCharArchivedMap();
        if (archivedMap[key]) {
            delete archivedMap[key];
            changed = true;
        }
        const floor = Number(mesId);
        if (Number.isInteger(floor) && floor >= 0) {
            const firstFloorMap = getCharFirstFloorMap();
            const prev = firstFloorMap[key];
            if (typeof prev !== 'number' || !Number.isFinite(prev) || floor < prev) {
                firstFloorMap[key] = floor;
                changed = true;
            }
        }
        return changed;
    }

    function isCharPresentInOtherFloors(charName, excludeMesId) {
        const ctx = getContext();
        const chatArray = Array.isArray(ctx?.chat) ? ctx.chat : [];
        const ex = Number(excludeMesId);
        for (let i = 0; i < chatArray.length; i++) {
            if (i === ex) continue;
            const msg = chatArray[i];
            if (!msg || msg.is_user) continue;
            const chars = extractCharsFromText(msg.mes || '');
            if (chars.some(c => c.name === charName)) return true;
        }
        return false;
    }

    function refreshStudioCastIfOpen() {
        try {
            const overlay = document.getElementById('mv-studio-overlay');
            if (overlay?.classList.contains('is-open')) {
                renderCastTab();
            }
        } catch {}
    }

    function reconcileMessageCharacters(mesId) {
        const idNum = Number(mesId);
        if (!Number.isInteger(idNum) || idNum < 0) return;
        const ctx = getContext();
        const chatArray = Array.isArray(ctx?.chat) ? ctx.chat : [];
        const chatItem = chatArray[idNum];
        if (chatItem?.is_user) return;

        let rawText = chatItem?.mes || '';
        if (!rawText) {
            const msgEl = document.querySelector(`.mes[mesid="${idNum}"] .mes_text`);
            if (msgEl) rawText = msgEl.innerText || '';
        }

        const newChars = extractCharsFromText(rawText);
        const newSet = new Set(newChars.map(c => c.name));
        const oldSet = mesCharsCache.get(idNum);
        mesCharsCache.set(idNum, newSet);

        let changed = false;
        newChars.forEach(c => {
            if (touchCharacterPresence(c.name, idNum)) changed = true;
        });

        // 新出场角色若开启了自动选配且音色库已就绪，立刻按标签/档案落盘匹配声线，避免绑定页空着
        const settingsNow = getSettings();
        if (settingsNow.npcAutoVoice !== false && (npcVoicePool || []).length && newChars.length) {
            const voiceMapNow = getVoiceMap();
            const hasUnbound = newChars.some(c => c?.name && !voiceMapNow[c.name]);
            if (hasUnbound) {
                const profiles = collectChatCharacterProfiles();
                newChars.forEach(c => {
                    if (c?.name && !voiceMapNow[c.name]) {
                        const picked = resolveNpcVoice(c.name, c.tag, { commit: true, profiles });
                        if (picked) changed = true;
                    }
                });
            }
        }

        if (oldSet && oldSet.size) {
            const voiceMap = getVoiceMap();
            const sourceMap = getVoiceSourceMap();
            const firstFloorMap = getCharFirstFloorMap();
            const archivedMap = getCharArchivedMap();
            for (const oldName of oldSet) {
                if (newSet.has(oldName)) continue;
                if (isCharPresentInOtherFloors(oldName, idNum)) continue;
                if (sourceMap[oldName] === 'manual') {
                    if (!archivedMap[oldName]) {
                        archivedMap[oldName] = true;
                        changed = true;
                    }
                    if (oldName in firstFloorMap) {
                        delete firstFloorMap[oldName];
                        changed = true;
                    }
                } else {
                    if (oldName in voiceMap) { delete voiceMap[oldName]; changed = true; }
                    if (oldName in sourceMap) { delete sourceMap[oldName]; changed = true; }
                    if (oldName in firstFloorMap) { delete firstFloorMap[oldName]; changed = true; }
                    if (oldName in archivedMap) { delete archivedMap[oldName]; changed = true; }
                }
            }
        }

        if (changed) {
            saveSettings();
            refreshStudioCastIfOpen();
        }
    }

    function archiveDeletedFloorCharacters() {
        const ctx = getContext();
        const chatArray = Array.isArray(ctx?.chat) ? ctx.chat : [];
        const chatLen = chatArray.length;

        for (const cachedId of Array.from(mesCharsCache.keys())) {
            if (cachedId >= chatLen) mesCharsCache.delete(cachedId);
        }

        const firstFloorMap = getCharFirstFloorMap();
        const archivedMap = getCharArchivedMap();
        const voiceMap = getVoiceMap();
        let changed = false;

        Object.keys(firstFloorMap).forEach(name => {
            const floor = firstFloorMap[name];
            if (typeof floor === 'number' && floor >= chatLen) {
                if (voiceMap[name]) {
                    archivedMap[name] = true;
                }
                delete firstFloorMap[name];
                changed = true;
            }
        });

        if (changed) {
            saveSettings();
            refreshStudioCastIfOpen();
        }
    }

    function syncCastCharacters() {
        const ctx = getContext();
        const chatArray = Array.isArray(ctx?.chat) ? ctx.chat : [];
        const realFirstFloor = new Map();

        mesCharsCache.clear();
        for (let i = 0; i < chatArray.length; i++) {
            const msg = chatArray[i];
            if (!msg || msg.is_user) continue;
            const chars = extractCharsFromText(msg.mes || '');
            mesCharsCache.set(i, new Set(chars.map(c => c.name)));
            for (const c of chars) {
                if (!realFirstFloor.has(c.name)) realFirstFloor.set(c.name, i);
            }
        }

        const voiceMap = getVoiceMap();
        const sourceMap = getVoiceSourceMap();
        const firstFloorMap = getCharFirstFloorMap();
        const archivedMap = getCharArchivedMap();
        let changed = false;

        for (const [name, floor] of realFirstFloor.entries()) {
            if (archivedMap[name]) { delete archivedMap[name]; changed = true; }
            if (firstFloorMap[name] !== floor) { firstFloorMap[name] = floor; changed = true; }
        }

        Object.keys(voiceMap).forEach(name => {
            if (realFirstFloor.has(name)) return;
            if (sourceMap[name] === 'manual') {
                if (!archivedMap[name]) { archivedMap[name] = true; changed = true; }
                if (name in firstFloorMap) { delete firstFloorMap[name]; changed = true; }
            } else {
                delete voiceMap[name];
                if (name in sourceMap) delete sourceMap[name];
                if (name in firstFloorMap) delete firstFloorMap[name];
                if (name in archivedMap) delete archivedMap[name];
                changed = true;
            }
        });

        if (changed) saveSettings();
    }

    function handleChatChangedVoiceHistory() {
        const ctx = getContext();
        const chatId = ctx?.chatId ? String(ctx.chatId).trim() : '';
        const base = getBaseCardId();
        const chatLen = Array.isArray(ctx?.chat) ? ctx.chat.length : 0;

        if (base !== 'default' && chatId && chatLen <= 1) {
            const root = getRootSettings();
            if (root) {
                const scopedId = `${base}__c_${_mvParaHash(chatId)}`;
                if (!root.chatScopedKnown) root.chatScopedKnown = {};
                if (root.chatScopedKnown[scopedId] !== 'scoped') {
                    root.chatScopedKnown[scopedId] = 'scoped';
                    saveSettings();
                }
            }
        }

        const cardId = getCardId();
        const curKey = `${cardId}::${chatId}`;

        mesCharsCache.clear();
        mvCardPortraitsMem.clear();
        lastTrackedCardChatKey = curKey;
        setTimeout(() => refreshStudioCastIfOpen(), 150);
    }

    // 12 个低饱和度莫兰迪/柔彩舒适色（适配手机 OLED 屏且保证白色角色名清晰可读）
    const CHAR_COMFORT_PALETTE = [
        '#d98a9f', // 柔樱粉
        '#6b9ac4', // 雾霾蓝
        '#6fa88d', // 鼠尾草绿
        '#d4936a', // 杏桃橘
        '#9c89b8', // 香芋紫
        '#5fa3a8', // 海盐青
        '#c97b84', // 豆沙玫瑰
        '#8b9d77', // 橄榄青苔
        '#b88b6d', // 焦糖奶咖
        '#7b88b8', // 暮色鸢尾
        '#c79a5b', // 蜂蜜琥珀
        '#a8799b', // 梅子丁香
    ];

    function hslToHex(h, s, l) {
        s /= 100; l /= 100;
        const k = n => (n + h / 30) % 12;
        const a = s * Math.min(l, 1 - l);
        const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
        const toHex = x => Math.round(x * 255).toString(16).padStart(2, '0');
        return `#${toHex(f(0))}${toHex(f(8))}${toHex(f(4))}`;
    }

    function hexToHsl(hex) {
        const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
        if (!m) return { h: 340, s: 45, l: 58 };
        const n = parseInt(m[1], 16);
        const r = ((n >> 16) & 255) / 255;
        const g = ((n >> 8) & 255) / 255;
        const b = (n & 255) / 255;
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        let h = 0, s = 0, l = (max + min) / 2;
        if (max !== min) {
            const d = max - min;
            s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
            if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
            else if (max === g) h = ((b - r) / d + 2) * 60;
            else h = ((r - g) / d + 4) * 60;
        }
        return { h: Math.round(h), s: Math.round(s * 100), l: Math.round(l * 100) };
    }

    // 把手动选的颜色钳制在舒适饱和度与明度区间，避免荧光刺眼或白字看不清
    function clampComfortableHex(hex) {
        const { h, s, l } = hexToHsl(hex);
        const safeS = Math.max(25, Math.min(58, s));
        const safeL = Math.max(46, Math.min(64, l));
        return hslToHex(h, safeS, safeL);
    }

    function getCharColorMap() {
        const root = getRootSettings();
        if (!root) return {};
        if (!root.charColorMap) root.charColorMap = {};
        const cardId = getCardId();
        if (!root.charColorMap[cardId]) root.charColorMap[cardId] = {};
        return root.charColorMap[cardId];
    }

    function resolveCharColor(charName) {
        const key = String(charName || '').trim() || '旁白';
        const colorMap = getCharColorMap();
        if (colorMap[key]) return colorMap[key];

        const used = new Set(Object.values(colorMap).map(c => String(c).toLowerCase()));
        const unused = CHAR_COMFORT_PALETTE.filter(c => !used.has(c.toLowerCase()));
        let picked;
        if (unused.length > 0) {
            picked = unused[Math.floor(Math.random() * unused.length)];
        } else {
            const count = Object.keys(colorMap).length;
            const hue = Math.round((count * 137.508 + Math.random() * 25) % 360);
            picked = hslToHex(hue, 44, 58);
        }
        colorMap[key] = picked;
        saveSettings();
        return picked;
    }

    // ==================== 情感颜文字库与多情绪轮换（17 类细化情绪） ====================
    const KAOMOJI_MOOD_META = [
        { key: 'cry', label: '哭泣 / 抽泣', anim: 'anim-sob', pattern: /哭|泪|泣|哽咽|抽泣|大哭|泪奔|呜咽|鼻酸|眼眶/ },
        { key: 'sad', label: '失落 / 难过 / 寂寞', anim: 'anim-sob', pattern: /失落|难过|悲|伤心|委屈|可怜|寂寞|孤独|惆怅|沮丧|低落|叹气|遗憾/ },
        { key: 'angry', label: '生气 / 炸毛', anim: 'anim-shake', pattern: /怒|气|生气|愤怒|恼|恨|吼|咆哮|烦躁|炸毛|咬牙|切齿|凶|瞪|冷哼|不满/ },
        { key: 'nervous', label: '紧张 / 慌张 / 心虚', anim: 'anim-shake', pattern: /紧张|慌|慌张|心虚|局促|结巴|忐忑|害怕|恐惧|发抖|战栗|手足无措/ },
        { key: 'yandere', label: '病娇 / 地雷系 / 阴郁', anim: 'anim-tilt', pattern: /病娇|黑化|阴郁|阴森|偏执|疯狂|占有欲|扭曲|诡异|冷笑|病态|死盯/ },
        { key: 'love', label: '爱意 / 抱抱 / 亲昵', anim: 'anim-sway', pattern: /爱|喜欢|亲|吻|抱|拥抱|贴贴|宠溺|依恋|深情|迷恋|倾心|心动/ },
        { key: 'shy', label: '害羞 / 脸红', anim: 'anim-sway', pattern: /羞|脸红|害羞|羞涩|羞赧|腼腆|娇|扭捏|不好意思|耳根红/ },
        { key: 'shock', label: '震惊 / 呆住', anim: 'anim-pop', pattern: /惊|震惊|吃惊|惊讶|吓|愕然|呆|愣|懵|诧异|惊呼|不可思议|目瞪口呆/ },
        { key: 'thinking', label: '思考 / 疑惑 / 歪头', anim: 'anim-tilt', pattern: /思考|思索|疑惑|困惑|不解|纳闷|好奇|歪头|若有所思|怀疑|琢磨/ },
        { key: 'party', label: '欢呼 / 跳舞 / 音乐', anim: 'anim-bounce', pattern: /欢呼|庆祝|跳舞|唱歌|哼歌|打call|狂欢|起舞|雀跃|手舞足蹈/ },
        { key: 'happy', label: '开心 / 兴奋', anim: 'anim-bounce', pattern: /笑|开心|高兴|快乐|喜悦|欢|兴奋|激动|欣喜|灿烂|轻快|甜|畅快|哈哈/ },
        { key: 'smug', label: '得意 / 坏笑', anim: 'anim-tilt', pattern: /得意|坏笑|邪魅|调侃|戏谑|挑衅|狡黠|腹黑|傲娇|傲|哼哼|自信|玩味|挑眉/ },
        { key: 'sleepy', label: '犯困 / 慵懒', anim: 'anim-float', pattern: /困|睡|打哈欠|慵懒|懒洋洋|疲惫|累|虚弱|迷糊|迷离|发呆|恍惚/ },
        { key: 'speechless', label: '无语 / 尴尬', anim: 'anim-tilt', pattern: /无语|尴尬|汗|无奈|吐槽|黑线|敷衍|沉默|冷漠|白眼/ },
        { key: 'greet', label: '问候 / 道谢 / 礼貌', anim: 'anim-bounce', pattern: /问候|打招呼|早安|晚安|再见|挥手|道谢|谢谢|感谢|鞠躬|礼貌/ },
        { key: 'heal', label: '治愈 / 温柔', anim: 'anim-float', pattern: /温柔|柔和|安抚|治愈|安慰|体贴|温和|平静|微笑|暖|安心/ },
        { key: 'cat', label: '猫系 / 卖萌', anim: 'anim-bounce', pattern: /猫|喵|卖萌|撒娇|蹭|俏皮|古灵精怪|吐舌|眨眼/ },
    ];

    const DEFAULT_KAOMOJI_BANK = {
        cry: ['(T_T)', '( ; ω ; )', '(ಥ_ಥ)', '(╥﹏╥)', '｡ﾟ(ﾟ´Д`ﾟ)ﾟ｡', '(つД`)ﾉ', '(ノД`)', '｡゚(ﾟ´ω`ﾟ)゚｡', '(ノД`)・゜・。', '(つω`｡)', '(இдஇ)', '｡ﾟ･（>﹏<）･ﾟ｡', '(╥_╥)', '(ToT)', '(இ﹏இ`｡)', '(┯_┯)', '(´；Д；`)', '(´；∀；`)', '(=ＴェＴ=)', '( ´•̥̥̥ω•̥̥̥` )', '( ；∀；)'],
        sad: ['(´;︵;`)', '(;ω;`)', '(；´・ω・`)', '(´-ω-`;)', '(´･ω･`；)', '(・へ・)', '(ノ_・。)', '(μ_μ)', '(◞ ‸ ◟ㆀ)', '(ó﹏ò｡)', 'ಥ╭╮ಥ', '(っ- ‸ - ς)', '( ╥ω╥ )', '(╯︵╰,)', '(´∩｀。)', '(｡•́︿•̀｡)'],
        angry: ['ヽ(`Д´)ノ', '(ー_ー)!!', '(`Д´)', '(# ﾟДﾟ)', '(ノ`Д´)ノ', '(♯`∧´)', '(`ε´)', '(｀ω´)', 'ヽ(｀Д´)ﾉ', '(╬ ಠ益ಠ)', '(ﾉ｀Д)ﾉ', '(ಠ益ಠ)', 'ლ(ಠ益ಠლ)', '(-_-#)', '(ﾉಥ益ಥ)ﾉ', '(｀益´)', 'ヽ(｀皿´)ﾉ', '(╬ ಠεಠ)', '(=`ω´=)', 'ヽ(#`Д´)ノ', '(#`皿´)', '(╬ﾟдﾟ)', '(ง •̀_•́)ง✊', '(⁎˃ᆺ˂)', '(ﾉ´∀｀*)ﾉ︵┻━┻'],
        nervous: ['(´-﹏-`；)', '(・・;', '(;´・ω・)', '(・ω・;)', '(；´Д｀)', '(；・ω・)', '(；´･ω･)', '(((( ;°Д°))))', '(;°△°)', '(; ◉ᆺ◉)', '(°ω°;)', '(^_^;)', '(; ￣Д￣)', '(╥_╥;)', '(;°Δ°)', '(° ° ;)', '( ；´Д`)', '(;ꏿ⌓ꏿ;)', '(;꒪⌓꒪)', '((;°Δ°;))', '(((゜д゜;)))'],
        yandere: ['✞(；﹏；)♡', '†(╥_╥)†', '〔；ω；〕✦', '【╥﹏╥】♡', '(´;ω;`)☓', '✧(；-；)✧', '♡(｡╯︵╰｡)♡', '☾(＞_＜。)☽', '†(T_T)♡', '✟(；д；)✟', '〔´；д；`〕☆', '♡(｡T ω T｡)♡', '(；へ：)✞', '✦(╥ω╥)✦', '【｡ﾟ(ﾟ´Д｀ﾟ)ﾟ｡】', '♰(；´⌒`)♰', '(╯︵╰,)♡', '†(；ω；｀)†', '☓(×_×)☓', '♡(； ᵕ ；)♡', '†(-_-。)♡'],
        love: ['(♡´▽`♡)', '(*♡∀♡)', '( ˘ ³˘)♥', '♡＾▽＾♡', '(◍•ᴗ•◍)♡', 'ヾ(´︶`♡)ﾉ', '(っ´ω`)っ', '⊂(・ω・⊂)', '♡(.◜ω◝.)♡', '(｡•ω•｡)ﾉ♡', '(*・ε・*)', '(｡・ε・｡)', '(｡・з・｡)', '(*＾ε＾*)', '(*＾з＾*)', '(づ￣ ³￣)づ', '～(^з^)-☆', '(๑ơ ₃ ơ)♥', '( ु´•͈ᴗ•͈)◞♡', '♡(ŐωŐ人)'],
        shy: ['(*´ω`*)', '(*≧ω≦)', '(´,,•ω•,,)♡', '(*´∀`*)♡', '(*・ω・)', '(*ﾟ▽ﾟ*)', '(〃▽〃)', '(〃´∀｀〃)', '(*・ω・)ﾉ', '(´,,•ω•,,`)', '(◍´꒳`◍)', '( ˶´ ᵕ `˶)♡', '(⁄ ⁄•⁄ω⁄•⁄ ⁄)', '(//ω//)', '(//∇//)', '(⁄ ⁄•⁄-⁄•⁄ ⁄)', '(*・ᴗ・*)', '(´ω`*)ゝ', '(*´▽｀*)', '♥(ˆ⌣ˆԅ)', '(*/ω＼*)', '(๑>ᴗ<๑)'],
        shock: ['(´°ω°`)', 'Σ(°△°|||)', 'Σ(ﾟДﾟ)', '(ﾟﾛﾟ)', '＼(◎o◎)／', '(๑°ㅁ°๑)', 'Σ(°ロ°)', '∑(ﾟДﾟ)', '(°o°)', 'Σ(･ω･ﾉ)ﾉ', '（ﾟДﾟ）', '(⊙ω⊙)', 'Σ(っ °Д °;)っ', '∑(O_O；)', '(ﾟοﾟ人))', '(⊙_☉)', "('◇')", 'Σ(･口･)', '(°ー°)', '(⊙x⊙;)', 'Σ(☉‿⊙)', '(´⊙ω⊙`)！', '(」°ロ°)」'],
        thinking: ['(´・_・`)', '(・_・?)', 'σ(･ω･＊)', '( ´-`).｡oO', '( ・ω・)....', '(´ε｀;)', '( ・ω・)ノ?', '(´・ω・)...', '( ´・・)', '(・・?)', '( ˘•ω•˘ ).oO', '(？_？)', '(・・;;)', '(・_・;)', '(・・ )', '(´-ω-`)φ...', '(。-`ω-)', '( *∵* )', '｢(ﾟﾍﾟ)', '(。-`ω´-)', '(ーωー)'],
        party: ['ヽ(´▽`)/', '٩(◕‿◕｡)۶', '(≧∇≦)/', '♪(*´∀`*)♪', '(∩´∀｀)∩', '♪ヽ(´▽｀)/', '＼(ﾟДﾟ)／♪', 'ヽ(°◇°)ノ♫', 'ヽ(◕∀◕)ノ♪', 'ヾ(≧O≧)ﾉ♪', 'ヽ(°ε°)ノ☆', '(ﾉ´▽`)ﾉ♪', 'ヾ(´∀`♥)ﾉ', '♬(ノ´∀`)ノ', '♩(・ω・)♩', 'ヾ(⌐■_■)ノ♪', '♪(๑ᴖ◡ᴖ๑)♪', '٩(ˊᗜˋ*)و♪', '(◕‿◕)♫', 'ヾ(´︶`*)ﾉ♬', '٩(◕‿◕)۶', '♬♩♪♩(๑ゝω╹๑)♩♪♩♬'],
        happy: ['(◕‿◕)', '(*≧▽≦)', '(≧◡≦)', '(⌒▽⌒)', '(*´∀`*)', '(*´▽`*)', '(´∀｀)♡', '(*ˊᗜˋ*)', 'ヽ(○´∀`)ﾉ♪', '(ノ*>∀<)ノ', '(╹◡╹)', 'ヾ(≧▽≦*)o', '(｡>‿‿<｡ )', '(｡•ᴗ•｡)', '( ˶ˆᗜˆ˵ )', 'ヾ(≧▽≦)ノ', '(´∀｀●)', '(*・▽・*)', '(｡・▽・｡)', '( ・▽・ )', '(✧ω✧)', '(☆▽☆)', '(ﾉ◕ヮ◕)ﾉ*:･ﾟ✧'],
        smug: ['(◕‿-)✧', '(●ˇ∀ˇ●)', '(=｀ω´=)', '(￣ー￣)', '(๑˃ᴗ˂)ﻭ', '⸜(｡˃ ᵕ ˂ )⸝', '(*´罒`*)', '(^m^)', '(*・∀・*)', '(｡´ー´｡)', '( ´ー´ )', '✧(≖ ‿ ≖)✧', '(｀∀´)Ψ', '(・ω<)☆', '(*ゝω・)ノ', '(^_-)-☆', '(¬‿¬✿)', '(｀∀´●)', '(¬‿¬)', '(☞ ͡° ͜ʖ ͡°)☞', '( •̀ ω •́ )✧', '(๑¯∀¯๑)'],
        sleepy: ['(=^-ω-^=)', '(－.－) zzZ', '(=_=) zzZ', '(∪｡∪)｡｡｡zzZ', '( ˘ω˘ )zzz', '( _ _ ).｡o○', '(－。－;)', '(:3っ)へ', '(-ω-｡)', '(ᴗ˳ᴗ)', '(u_u)', '(-д-｡)', '(´～｀)', '( ´ρ`)', '(´-ω-)旦', '(=_=)', '(－_－) zzZ', '(￣～￣)zzz', '(-_-)゜zzz', '(-ω-`)', '( -.-)zzZ', '(_ _).oO', '( ु⁎ᴗ_ᴗ⁎)ु.｡oO'],
        speechless: ['(；・∀・)', '(-_-)', '( ﾟдﾟ)', '( ´_ゝ`)φ', '(・ω・`)…', '(；´・`)>', '(^∇^;)', '(¯▿¯;)', '(◑_◑;)', '(。ﾟωﾟ。;)', '(^o^;)', '(o´_｀o;)', '(;°_°;)', '( ´・_・｀;)', '(-_-;)ﾉ', 'ヽ(゜ロ゜;)ノ', '( ´Д`;)', '(;^-^)', '(;・_・)', '(ーдー;)', '(;=ω=;)', '(;;;・_・)', '(；￣Д￣）', '(≖_≖ )'],
        greet: ['( ´ ▽ ` )ﾉ', '(｡･ω･)ﾉﾞ', '(_ _)', 'ヾ(ᵕ‿ᵕ)ﾉ☆', 'ヽ(・ー・)ノ✨', 'ヾ(＾ー＾)ﾉ', '(￣▽￣)ノ♪', '( ´_ゝ`)ノシ', '(＾▽＾)／', '(｡･ω･｡)ﾉ♡', 'ヾ(＠⌒ー⌒＠)ノ', '(*´ω`*)ﾉｼ', '(*ˊᗜˋ*)ノ', '(。・∀・)ノ', '(´∀｀)ノ', '(人´∀`*)', '(๑╹◡╹)ﾉ"""'],
        heal: ['(´｡• ᵕ •｡`)', '(◠‿◠)', '( ´ ▽ ` )', '(*´◒`*)', '(◠ω◠)', '( ´ ▽ ` )ノ', '( ⁎ᵕᴗᵕ⁎ )', '♡( ◡‿◡ )', '٩(ˊωˋ*)و', '(｡＾ー＾｡)', '( ＾ー＾ )', '*.✧(ﾟᴗﾟ)✧.*', '°˖✧(˙‿˙)°˖✧', '(˘◡˘)♡', '(ᵕᴗᵕ)♡', '♡(˘ᴗ˘)♡', '( ˘ω˘ )ゝ', '(´ω｀*)ノ', '♡(◡‿◡✿)', '♡´･ᴗ･`♡', '(´･ᴗ･` )', '(´▽`ʃ♡ƪ)'],
        cat: ['(●´ω｀●)', '(◍•ᴗ•◍)', '(◕ᴗ◕)', '(=^・^=)', 'ฅ^•ﻌ•^ฅ', '(^・ω・^ )', '(=ﾟωﾟ)ノ', '( ˶ˆ꒳ˆ˵ )', '(*>ω<*)', "(ฅ'ω'ฅ)♪", 'ヾ(･ω･*)ﾉ', '(=^･ω･^=)', '=^_^=', '(*・ω・*)', '(｡・ω・｡)', '( ・ω・ )', 'ヽ(◕▽◕)ノ！', 'ヾ(˙ヮ˙)ﾉ♡', 'ヽ(◕ω◕)ノ♡', '♥(◕ᴗ◕)♥', '(=^‥^=)', '(◍•ᴗ•◍)ﾉ♡'],
    };

    function getCharKaomojiMap() {
        const root = getRootSettings();
        if (!root) return {};
        if (!root.charKaomojiMap) root.charKaomojiMap = {};
        const cardId = getCardId();
        if (!root.charKaomojiMap[cardId]) root.charKaomojiMap[cardId] = {};
        return root.charKaomojiMap[cardId];
    }

    function isCharKaomojiEnabled(charName) {
        const key = String(charName || '').trim() || '旁白';
        const map = getCharKaomojiMap();
        return map[key] !== false;
    }

    function getActiveKaomojiBank() {
        const s = getSettings();
        const custom = s.kaomojiBank;
        const bank = {};
        for (const m of KAOMOJI_MOOD_META) {
            const list = custom && Array.isArray(custom[m.key]) ? custom[m.key] : DEFAULT_KAOMOJI_BANK[m.key];
            bank[m.key] = [...list];
        }
        return bank;
    }

    function simpleTextHash(str) {
        let h = 2166136261;
        for (let i = 0; i < str.length; i++) {
            h ^= str.charCodeAt(i);
            h = Math.imul(h, 16777619);
        }
        return h >>> 0;
    }

    function extractKaomojiSlots(emotionText, dialogueText) {
        const emo = String(emotionText || '').trim();
        if (!emo) return [];
        const matched = [];
        for (const meta of KAOMOJI_MOOD_META) {
            const m = meta.pattern.exec(emo);
            if (m) matched.push({ meta, idx: m.index });
        }
        if (!matched.length) return [];
        matched.sort((a, b) => a.idx - b.idx);

        const bank = getActiveKaomojiBank();
        const slots = [];
        for (const item of matched) {
            const list = bank[item.meta.key] || [];
            if (!list.length) continue;
            const pickIdx = simpleTextHash(`${dialogueText || ''}::${item.meta.key}`) % list.length;
            slots.push({ mood: item.meta.key, anim: item.meta.anim, text: list[pickIdx] });
            if (slots.length >= 3) break;
        }
        return slots;
    }

    function escapeHtmlAttrText(str) {
        return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    function buildKaomojiStageHtml(slots, posClass) {
        if (!slots || !slots.length) return '';
        const slotsHtml = slots.map((s, idx) =>
            `<span class="breezetts2-kaomoji-slot ${s.anim}${idx === 0 ? ' is-active' : ''}" data-slot-idx="${idx}"><span class="breezetts2-kaomoji-glyph">${escapeHtmlAttrText(s.text)}</span></span>`
        ).join('');
        return `<span class="breezetts2-kaomoji-stage ${posClass}" aria-hidden="true">${slotsHtml}</span>`;
    }

    let kaomojiRotateTimer = null;
    function startKaomojiRotationLoop() {
        if (kaomojiRotateTimer) return;
        kaomojiRotateTimer = setInterval(() => {
            const s = getSettings();
            if (s.inlineKaomojiEnabled === false) return;
            const onPlay = s.inlineKaomojiAnimOnPlay !== false;
            const onIdle = s.inlineKaomojiAnimIdle === true;
            if (!onPlay && !onIdle) return;

            document.querySelectorAll('.breezetts2-kaomoji-stage').forEach(stage => {
                const slots = stage.querySelectorAll('.breezetts2-kaomoji-slot');
                if (slots.length <= 1) return;
                const isPlaying = !!stage.closest('.playing');
                if (!onIdle && !(onPlay && isPlaying)) return;

                let activeIdx = 0;
                slots.forEach((sl, i) => { if (sl.classList.contains('is-active')) activeIdx = i; });
                const nextIdx = (activeIdx + 1) % slots.length;
                slots[activeIdx].classList.remove('is-active');
                slots[nextIdx].classList.add('is-active');
            });
        }, 2500);
    }

    function ensureWavSuffix(filename) {
        if (!filename) return filename;
        filename = filename.trim();
        if (!filename.toLowerCase().endsWith('.wav') && !filename.toLowerCase().endsWith('.mp3') && !filename.toLowerCase().endsWith('.ogg')) {
            return filename + '.wav';
        }
        return filename;
    }

    // ==================== 全局音频缓存 ====================
    const audioCache = {};
    function createPlaybackState() {
        return { audio: null, msg: null, mesId: null, index: -1, playlist: null, totalDuration: 0, controller: null, sessionId: null, stop: function () { if (this.audio) { try { this.audio.pause(); this.audio.onended = null; this.audio.onerror = null; } catch (e) { } } if (this.shouldRevoke && this.blobUrl) { try { URL.revokeObjectURL(this.blobUrl); } catch (e) { } } this.audio = null; } };
    }
    let currentPlayback = createPlaybackState();
    const inferenceLocks = new Set();
    let globalInferEpoch = 0;
    const mesInferEpochs = new Map();

    function isInferActive(mesId, epoch, gEpoch) {
        return globalInferEpoch === gEpoch && mesInferEpochs.get(mesId) === epoch;
    }

    function cancelInferenceTasks({ mesId = null, abortRunning = true } = {}) {
        if (mesId != null) {
            const key = String(mesId);
            mesInferEpochs.delete(key);
            inferenceLocks.delete(key);
            if (typeof ttsGenQueue?.cancelLow === 'function') {
                ttsGenQueue.cancelLow({ mesId: key, abortRunning });
            }
            const msgEl = document.querySelector(`.mes[mesid="${key}"]`);
            if (msgEl) {
                const inferBtn = msgEl.querySelector('.breezetts2-infer');
                if (inferBtn) inferBtn.classList.remove('breezetts2-inferring', 'disabled');
                msgEl.querySelectorAll('.breezetts2-inline-regen.regenerating').forEach(el => el.classList.remove('regenerating'));
            }
            return;
        }
        globalInferEpoch++;
        mesInferEpochs.clear();
        inferenceLocks.clear();
        if (typeof ttsGenQueue?.cancelLow === 'function') {
            ttsGenQueue.cancelLow({ mesId: null, abortRunning });
        }
        document.querySelectorAll('.breezetts2-infer.breezetts2-inferring, .breezetts2-infer.disabled').forEach(btn => {
            btn.classList.remove('breezetts2-inferring', 'disabled');
        });
        document.querySelectorAll('.breezetts2-inline-regen.regenerating').forEach(el => {
            el.classList.remove('regenerating');
        });
    }

    function resolveLiveVoiceForCharacter(character, fallbackVoice = '', voiceTag = '') {
        const charKey = String(character || '').trim();
        const voiceMap = getVoiceMap();
        if (charKey && voiceMap[charKey]) {
            return ensureWavSuffix(voiceMap[charKey]);
        }
        if (charKey) {
            const npcVoice = resolveNpcVoice(charKey, voiceTag);
            if (npcVoice) return ensureWavSuffix(npcVoice);
        }
        if (fallbackVoice && String(fallbackVoice).trim()) {
            return ensureWavSuffix(String(fallbackVoice).trim());
        }
        const cardVoices = Object.values(voiceMap).filter(Boolean);
        if (cardVoices.length > 0) return ensureWavSuffix(cardVoices[0]);
        return ensureWavSuffix(getSettings().defaultVoice || '');
    }

    function onCharacterVoiceChanged(charName, newVoice = '') {
        const charKey = String(charName || '').trim();
        const normVoice = newVoice && String(newVoice).trim() ? ensureWavSuffix(String(newVoice).trim()) : '';
        console.log(`[MoonVoice] 角色音色变更: "${charKey || '*'}" -> "${normVoice || '(自动分配)'}"，中止旧推理并清理受影响缓存`);

        // 1. 立即中止进行中的后台批量/流式生成任务（避免旧音色任务继续占着侧车锁）
        cancelInferenceTasks({ abortRunning: true });

        // 2. 若当前正在流式/队列播放且涉及该角色，立即停止旧播放
        if (currentPlayback && currentPlayback.audio && (!charKey || lastPlayedCharacter === charKey || currentPlayback.playlist)) {
            currentPlayback.sessionId = 0;
            if (typeof currentPlayback.stop === 'function') {
                currentPlayback.stop();
            } else {
                try { currentPlayback.audio.pause(); } catch (e) { }
            }
            if (currentPlayback.msg) clearPlayingInMessage(currentPlayback.msg);
            AmbientPlayer.stop();
            attachBottomProgress(null);
            if (typeof TTSPlayerWindow?.updatePlayState === 'function') {
                TTSPlayerWindow.updatePlayState(false);
            }
            currentPlayback = createPlaybackState();
        }

        // 3. 清理 audioCache 中包含该角色的楼层缓存（其他角色台词仍保留在 IndexedDB，秒级复用）
        Object.keys(audioCache).forEach(mid => {
            const list = audioCache[mid];
            if (!Array.isArray(list)) return;
            const affected = !charKey || list.some(item => String(item?.character || '').trim() === charKey);
            if (!affected) return;
            list.forEach(item => {
                if (item && item.blobUrl) {
                    try { URL.revokeObjectURL(item.blobUrl); } catch (e) { }
                }
            });
            delete audioCache[mid];
        });

        // 4. 实时更新正文中对应角色的行内播放/重生成按钮 data-v，避免继续沿用旧音色快照
        if (charKey) {
            document.querySelectorAll('.breezetts2-dialogue[data-c], .breezetts2-inline-regen[data-c]').forEach(el => {
                try {
                    if (base64ToUtf8(el.dataset.c || '') === charKey) {
                        el.dataset.v = normVoice;
                    }
                } catch (e) { /* 忽略 */ }
            });
        }
    }

    function clearMemoryAudioCache() {
        try {
            Object.values(audioCache).forEach(list => {
                if (!Array.isArray(list)) return;
                list.forEach(item => { if (item && item.blobUrl) { try { URL.revokeObjectURL(item.blobUrl); } catch (e) { } } });
            });
        } catch (e) { console.warn('[MoonVoice] 清理内存缓存失败:', e); }
        Object.keys(audioCache).forEach(k => delete audioCache[k]);
        if (typeof currentPlayback.stop === 'function') {
            currentPlayback.stop(); // 复用 stop：顺带释放行内播放的临时 blobUrl（如有）
        } else if (currentPlayback.audio) {
            try { currentPlayback.audio.pause(); } catch (e) { }
        }
        currentPlayback = createPlaybackState();
    }

    function getMessageId(msg) {
        if (!msg) return null;
        let mesIdAttr = msg.getAttribute('mesid');
        if (!mesIdAttr) mesIdAttr = msg.dataset?.mesid;
        if (!mesIdAttr) mesIdAttr = msg.getAttribute('data-mesid');
        if (mesIdAttr) return String(mesIdAttr);
        // fallback：仅当元素仍在 DOM 中时才用 index，避免消息删除后索引漂移
        if (!document.contains(msg)) return null;
        const list = Array.from(document.querySelectorAll('.mes'));
        const idx = list.indexOf(msg);
        return idx >= 0 ? String(idx) : null;
    }

    function utf8ToBase64(str) { try { return btoa(unescape(encodeURIComponent(str))); } catch (e) { console.warn('[MoonVoice] UTF8转Base64失败:', e); return ''; } }
    function base64ToUtf8(str) { try { return decodeURIComponent(escape(atob(str))); } catch (e) { console.warn('[MoonVoice] Base64转UTF8失败:', e); return ''; } }

    // ==================== IndexedDB 音频存储  ====================
    const AudioStorage = (function () {
        let dbPromise = null;
        function getDB() {
            if (dbPromise) return dbPromise;
            dbPromise = new Promise((resolve, reject) => {
                if (!window.indexedDB) { console.warn('[MoonVoice] 浏览器不支持indexedDB，音频缓存已禁用'); resolve(null); return; }
                // 库名沿用改名前的老名字（BreezeTTS2），刻意不改：它是浏览器里的
                // 本地音频缓存库，改名等于让所有老用户的缓存凭空消失（会重新合成一遍）。
                // 与之同类被冻结的标识符还有插件设置键与 CSS 类前缀——两者都带改名前
                // 那个项目名的缩写，动了就是丢用户配置 / 样式失配，同样不能改。
                const request = window.indexedDB.open('BreezeTTS2_Store', 2);
                request.onerror = () => { console.error('[MoonVoice] indexedDB open error:', request.error); resolve(null); };
                request.onupgradeneeded = (event) => {
                    const db = event.target.result;
                    if (!db.objectStoreNames.contains('audios')) { const store = db.createObjectStore('audios', { keyPath: 'hash' }); store.createIndex('timestamp', 'timestamp', { unique: false }); }
                    if (!db.objectStoreNames.contains('configs')) db.createObjectStore('configs');
                };
                request.onsuccess = () => { resolve(request.result); };
            });
            return dbPromise;
        }
        async function saveAudio(record) {
            const db = await getDB(); if (!db) return;
            return new Promise((resolve, reject) => {
                const tx = db.transaction('audios', 'readwrite');
                const store = tx.objectStore('audios');
                const req = store.put(record);
                tx.oncomplete = () => resolve();
                tx.onerror = () => { console.error('[MoonVoice] saveAudio error:', tx.error); reject(tx.error); };
                req.onerror = () => { console.error('[MoonVoice] saveAudio request error:', req.error); };
            });
        }
        async function getAudio(hash) {
            const db = await getDB(); if (!db) return null;
            return new Promise((resolve, reject) => {
                const tx = db.transaction('audios', 'readonly');
                const store = tx.objectStore('audios');
                const req = store.get(hash);
                req.onsuccess = () => { resolve(req.result || null); };
                req.onerror = () => { console.error('[MoonVoice] getAudio error:', req.error); reject(req.error); };
            });
        }
        async function getAllAudios() {
            const db = await getDB(); if (!db) return [];
            return new Promise((resolve, reject) => {
                const tx = db.transaction('audios', 'readonly');
                const store = tx.objectStore('audios');
                const req = store.getAll();
                req.onsuccess = () => { resolve(req.result || []); };
                req.onerror = () => { console.error('[MoonVoice] getAllAudios error:', req.error); reject(req.error); };
            });
        }
        async function clearAllAudios() {
            const db = await getDB(); if (!db) return;
            return new Promise((resolve, reject) => {
                const tx = db.transaction('audios', 'readwrite');
                const store = tx.objectStore('audios');
                const req = store.clear();
                tx.oncomplete = () => resolve();
                tx.onerror = () => { console.error('[MoonVoice] clearAllAudios error:', tx.error); reject(tx.error); };
                req.onerror = () => { console.error('[MoonVoice] clearAllAudios request error:', req.error); };
            });
        }
        async function saveConfig(key, value) {
            const db = await getDB(); if (!db) return;
            return new Promise((resolve, reject) => {
                const tx = db.transaction('configs', 'readwrite');
                const store = tx.objectStore('configs');
                const req = store.put(value, key);
                tx.oncomplete = () => resolve();
                tx.onerror = () => reject(tx.error);
                req.onerror = () => reject(req.error);
            });
        }
        async function getConfig(key) {
            const db = await getDB(); if (!db) return null;
            return new Promise((resolve, reject) => {
                const tx = db.transaction('configs', 'readonly');
                const store = tx.objectStore('configs');
                const req = store.get(key);
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error);
            });
        }
        return { saveAudio, getAudio, getAllAudios, clearAllAudios, saveConfig, getConfig };
    })();

    // ==================== 本地仓库管理 ====================
    const LocalRepo = (function () {
        let dirHandle = null;
        async function init() {
            try {
                const handle = await AudioStorage.getConfig('localDirHandle');
                if (handle) { dirHandle = handle; }
            } catch (e) { console.warn('[MoonVoice] 本地仓库初始化失败:', e); }
        }
        async function setHandle(handle) { if (!handle) return; dirHandle = handle; await AudioStorage.saveConfig('localDirHandle', handle); }
        function getHandle() { return dirHandle; }
        async function requestPermission() {
            if (!dirHandle) return false;
            const opts = { mode: 'readwrite' };
            try {
                if ((await dirHandle.queryPermission(opts)) === 'granted') return true;
                if ((await dirHandle.requestPermission(opts)) === 'granted') return true;
            } catch (e) { console.warn('[MoonVoice] 权限请求失败', e); }
            return false;
        }
        return { init, setHandle, getHandle, requestPermission };
    })();

    // ==================== 场景音效播放 ====================
    // 规则（谁是谁的轨、谁打断谁、事件什么时候响）在 scene-mixer.js 里，本模块只负责
    // "取目录 + 按动作操作 Audio 元素"。这样那套规则能被单测覆盖，这里只留播放器该管的事：
    // 元素生命周期、淡入淡出、随台词暂停、异步请求先后。
    const AmbientPlayer = (function () {
        // ---------- 状态 ----------
        let dirHandle = null;
        // 目录：{ 轨道 id: { 场景名: url } }。去后缀与后缀优先级在 scene-mixer 里做完了。
        let catalog = null;
        // 引擎状态：每条循环轨当前请求的名字、被打断后要静音的名字、事件轨上次见到的名字。
        let mixState = createMixState();
        // 循环轨的运行态。事件音是 fire-and-forget，不在 playing 里登记。
        const playing = {};
        for (const r of TRACK_RULES) if (r.kind === 'ambient') playing[r.id] = { audio: null, name: null, scale: 1, reqId: 0 };
        // 事件音（一次性）：两个事件轨共用一个集合，靠自身 ended/error 收尾。
        const activeEvents = new Set();
        let eventGen = 0;
        // 跨域音效（/pjy/...）转本地 blob: 缓存：
        // TT酒馆模式或 SceneVfx 接入 WebAudio 时，跨域 HTTP 直链若直接 createMediaElementSource
        // 极易被 WebView CORS 策略强制静音（且不报错）；先转同源 blob: 再播可 100% 规避静音并复用缓存。
        const sceneBlobCache = new Map();
        const sceneBlobPending = new Map();
        const SCENE_BLOB_CACHE_MAX = 24;

        function _evictSceneBlobIfNeeded() {
            if (sceneBlobCache.size <= SCENE_BLOB_CACHE_MAX) return;
            const inUse = new Set();
            for (const st of Object.values(playing)) {
                if (st?.audio?.src) inUse.add(st.audio.src);
            }
            for (const a of activeEvents) {
                if (a?.src) inUse.add(a.src);
            }
            for (const [k, blobUrl] of sceneBlobCache.entries()) {
                if (sceneBlobCache.size <= SCENE_BLOB_CACHE_MAX) break;
                if (inUse.has(blobUrl)) continue;
                sceneBlobCache.delete(k);
                try { URL.revokeObjectURL(blobUrl); } catch { /* 忽略 */ }
            }
        }

        async function _resolveSceneAudio(url) {
            const urlStr = String(url || '');
            if (!/^https?:/i.test(urlStr)) {
                return { playUrl: urlStr, canWebAudio: true };
            }
            if (sceneBlobCache.has(urlStr)) {
                const cached = sceneBlobCache.get(urlStr);
                // 刷新 LRU 顺序
                sceneBlobCache.delete(urlStr);
                sceneBlobCache.set(urlStr, cached);
                return { playUrl: cached, canWebAudio: true };
            }
            if (sceneBlobPending.has(urlStr)) {
                return sceneBlobPending.get(urlStr);
            }
            const task = (async () => {
                try {
                    const resp = await fetchWithTimeout(urlStr, { mode: 'cors' }, 20000);
                    if (!resp.ok) return { playUrl: urlStr, canWebAudio: false };
                    const blob = await resp.blob();
                    const blobUrl = URL.createObjectURL(blob);
                    sceneBlobCache.set(urlStr, blobUrl);
                    _evictSceneBlobIfNeeded();
                    return { playUrl: blobUrl, canWebAudio: true };
                } catch {
                    // 拉取失败时回退原生直链播放，且严禁绑定 WebAudio 以防 CORS 静音
                    return { playUrl: urlStr, canWebAudio: false };
                } finally {
                    sceneBlobPending.delete(urlStr);
                }
            })();
            sceneBlobPending.set(urlStr, task);
            return task;
        }
        // 被"随台词暂停"停下的循环轨。只恢复我们自己暂停的那些，避免误播。
        const pausedByPlayback = new Set();
        let playSceneRequestId = 0; // 防异步错乱：被更新的请求取代时放弃本次

        function _ruleOf(trackId) { return TRACK_RULES.find(r => r.id === trackId); }
        function _getFadeDuration() { return parseInt(getSettings().ambientFadeDuration ?? 0) || 0; }
        function _trackVolume(trackId) {
            const key = _ruleOf(trackId)?.volumeKey || 'ambientSoundVolume';
            const v = parseFloat(getSettings()[key]);
            // 缺键时给个安全值：deepMergeDefaults 会补默认值，这里只是兜底不产生 NaN
            return Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0.4));
        }

        async function init() {
            _stopEvents();   // 兜底：清掉上一次初始化可能遗留的事件音元素
            for (const r of TRACK_RULES) {
                if (r.kind !== 'ambient') continue;
                playing[r.id] = { audio: null, name: null, scale: 1, reqId: (playing[r.id]?.reqId || 0) + 1 };
            }
            pausedByPlayback.clear();
            mixState = createMixState();
            try {
                const saved = await AudioStorage.getConfig('ambientDirHandle');
                if (saved) { dirHandle = saved; }
            } catch (e) { console.warn('[MoonVoice][Ambient] 初始化失败', e); }
            preloadScenes();
        }
        async function setDirHandle(handle) { if (!handle) return; dirHandle = handle; await AudioStorage.saveConfig('ambientDirHandle', handle); }
        function getDirHandle() { return dirHandle; }
        async function queryPermission() {
            if (!dirHandle) return false;
            try { return (await dirHandle.queryPermission({ mode: 'read' })) === 'granted'; } catch (e) { console.warn('[MoonVoice][Ambient] 查询权限失败r:', e); }
            return false;
        }
        async function requestPermission() {
            if (!dirHandle) return false;
            try {
                if ((await dirHandle.queryPermission({ mode: 'read' })) === 'granted') return true;
                if ((await dirHandle.requestPermission({ mode: 'read' })) === 'granted') return true;
            } catch (e) { console.warn('[MoonVoice][Ambient] 权限请求失败:', e); }
            return false;
        }

        // ---------- 淡入淡出 ----------
        // rAF 句柄必须挂在**音频元素自己**身上，不能用全局变量。全局单变量的三个后果：
        //   1) 新元素的 _fadeOut 会在 _cancelFadeOut 里把**上一个元素**还在跑的淡出取消掉，
        //      那个元素就既不会 pause() 也不会清 src —— 而它是 loop=true 的，
        //      于是永远以中间音量循环播放下去，且已不在插件管理范围内。
        //      （实测：三句各换一个场景、淡出 800ms，前两个全被搁置在音量 0.06。）
        //   2) _fadeOut 不会取消同一元素上还在跑的 _fadeIn，两个 rAF 循环会同时改 volume，互相打架。
        //   3) stopImmediate()/setVolume() 里的 _cancelFade() 会误伤无关元素的淡出。
        // 改成每个元素自己记后，这三个问题一起消失。现在有多条循环轨，这一点更关键。
        function _cancelFade(audioEl) {
            if (!audioEl) return;
            if (audioEl._bzFadeOut != null) { cancelAnimationFrame(audioEl._bzFadeOut); audioEl._bzFadeOut = null; }
            if (audioEl._bzFadeIn != null) { cancelAnimationFrame(audioEl._bzFadeIn); audioEl._bzFadeIn = null; }
        }

        function _fadeOut(audioEl, onDone) {
            _cancelFade(audioEl);
            const fadeDur = _getFadeDuration();
            if (!fadeDur) { audioEl.pause(); audioEl.src = ''; if (onDone) onDone(); return; }
            const start = performance.now();
            const startVol = audioEl.volume;
            function step(now) {
                const t = Math.max(0, Math.min(1, (now - start) / fadeDur));
                audioEl.volume = Math.max(0, Math.min(1, startVol * (1 - t)));
                if (t < 1) { audioEl._bzFadeOut = requestAnimationFrame(step); }
                else { audioEl.pause(); audioEl.src = ''; audioEl._bzFadeOut = null; if (onDone) onDone(); }
            }
            audioEl._bzFadeOut = requestAnimationFrame(step);
        }

        /** 淡入到 target。target 由调用方按**该轨的音量**给出 —— 两条循环轨音量可以不同。 */
        function _fadeIn(audioEl, target) {
            _cancelFade(audioEl);
            const fadeDur = _getFadeDuration();
            if (!fadeDur) { audioEl.volume = target; return; }
            audioEl.volume = 0;
            const start = performance.now();
            function step(now) {
                const t = Math.max(0, Math.min(1, (now - start) / fadeDur));
                audioEl.volume = Math.max(0, Math.min(1, target * t));
                if (t < 1) { audioEl._bzFadeIn = requestAnimationFrame(step); }
                else { audioEl._bzFadeIn = null; }
            }
            audioEl._bzFadeIn = requestAnimationFrame(step);
        }

        /** 从当前音量平滑过渡到 target（用于背景音逐句衰减，不打断播放）。 */
        function _fadeTo(audioEl, target) {
            if (!audioEl) return;
            _cancelFade(audioEl);
            const clamped = Math.max(0, Math.min(1, target));
            const fadeDur = Math.max(300, _getFadeDuration() || 600);
            const startVol = audioEl.volume;
            if (Math.abs(startVol - clamped) < 0.005) { audioEl.volume = clamped; return; }
            const start = performance.now();
            function step(now) {
                const t = Math.max(0, Math.min(1, (now - start) / fadeDur));
                audioEl.volume = Math.max(0, Math.min(1, startVol + (clamped - startVol) * t));
                if (t < 1) { audioEl._bzFadeIn = requestAnimationFrame(step); }
                else { audioEl._bzFadeIn = null; }
            }
            audioEl._bzFadeIn = requestAnimationFrame(step);
        }

        // ==================== 场景音目录 ====================
        // 侧车按子文件夹分轨道（见 scene-mixer.js 的 TRACK_RULES 与 breeze_api.py 的
        // SCENE_TRACKS，两边的 id 必须一致）：
        //   环境音效 / pjy 根目录   -> ambient   循环、顶替上一段（旧行为，永不被事件影响）
        //   环境音效01              -> ambient1  第二条循环轨，唯一会被事件打断的轨
        //   事件音效                -> event     只响一次，每次出现都响（旧行为）
        //   事件音效01              -> event1    场景名变化时响一次，触发时打断 ambient1
        // 旧版侧车没有 tracks 字段，此时退化成"环境音 + 事件音"两条轨（等同旧插件行为）。
        let catalogFetchTime = 0;
        let catalogPromise = null;
        const SCENE_LIST_TTL = 60000;
        let disabledSceneNames = [];

        function _baseUrl() {
            const raw = getSettings().apiUrl || 'http://127.0.0.1:7881';
            return (raw.match(/^(https?:\/\/[^\/]+)/i)?.[0] || 'http://127.0.0.1:7881').replace(/\/$/, '');
        }
        // 把「pjy 下的相对路径」转成可用的 URL：逐段编码，保留 / 作为分隔符
        function _sceneUrl(relPath) {
            const enc = relPath.split('/').map(s => encodeURIComponent(s)).join('/');
            return `${_baseUrl()}/pjy/${enc}`;
        }

        async function _getCatalog(forceRefresh = false) {
            if (!forceRefresh && catalog && (Date.now() - catalogFetchTime < SCENE_LIST_TTL)) return catalog;
            if (!forceRefresh && catalogPromise) return catalogPromise;
            catalogPromise = fetchWithTimeout(`${_baseUrl()}/api/v1/scene_audios`)
                .then(res => res.json())
                .then(data => {
                    const toUrl = rel => _sceneUrl(rel);
                    catalog = (data && data.tracks)
                        ? catalogFromTracks(data.tracks, toUrl)
                        : catalogFromLegacy(data, toUrl);
                    disabledSceneNames = Array.isArray(data?.disabled_names)
                        ? data.disabled_names.filter(x => typeof x === 'string' && x.trim())
                        : [];
                    catalogFetchTime = Date.now();
                    const counts = TRACK_RULES
                        .map(r => `${r.id} ${Object.keys(catalog[r.id] || {}).length}`).join(' / ');
                    console.log('[MoonVoice][Ambient] 场景音已加载：', counts);
                    return catalog;
                })
                .catch(e => {
                    // 失败不写进 catalog：下次调用会重试。返回空目录只是让本次调用安全返回。
                    console.warn('[MoonVoice][Ambient] 获取场景音列表失败，下次重试:', e);
                    return catalog || emptyCatalog();
                })
                .finally(() => { catalogPromise = null; });
            return catalogPromise;
        }

        async function preloadScenes() {
            try { await _getCatalog(); } catch (e) { console.warn('[MoonVoice][Ambient] preloadScenes failed:', e); }
        }

        async function fetchFreshCatalog() {
            return _getCatalog(true);
        }

        /**
         * 同步判断这个名字是不是事件音 —— 只查已加载的目录，不发请求。
         * 播放列表分段时用它把事件音行单独成段：事件音只是叠上去响一声，
         * 不该把正在播的循环轨切断重来。目录没加载时返回 false（按循环音处理，等同旧行为）。
         */
        function isEventScene(sceneName) {
            return isEventName(catalog, sceneName);
        }

        // ==================== 循环轨 ====================
        async function _playAmbient(trackId, name, url, scale = 1) {
            const st = playing[trackId];
            if (!st) return;
            const safeScale = Math.max(0, Math.min(1, Number.isFinite(scale) ? scale : 1));
            // 同场景且正在播 -> 保持不断流，仅在衰减倍率变化时平滑调节音量
            if (st.name === name && st.audio && !st.audio.paused) {
                if (Math.abs((st.scale ?? 1) - safeScale) > 0.005) {
                    st.scale = safeScale;
                    _fadeTo(st.audio, _trackVolume(trackId) * safeScale);
                }
                return;
            }

            const oldAudio = st.audio;
            const myReqId = ++st.reqId;
            st.name = name;
            st.scale = safeScale;
            pausedByPlayback.delete(trackId);

            const { playUrl, canWebAudio } = await _resolveSceneAudio(url);
            // 等待拉取期间若已切走场景或停播，放弃本次播放
            if (st.reqId !== myReqId) return;

            const audio = new Audio();
            audio.src = playUrl;
            audio.loop = true;
            audio.volume = 0;
            st.audio = audio;
            if (canWebAudio) {
                routeMediaElement(audio);
            }

            if (oldAudio && !oldAudio.paused) {
                _fadeOut(oldAudio, null);
            } else if (oldAudio) {
                // 已被暂停的旧音效：收掉它身上可能残留的 rAF，别再碰其他元素
                _cancelFade(oldAudio);
            }

            audio.play().then(() => {
                if (st.audio === audio) {
                    if (canWebAudio) SceneVfx.attachAudio(audio, 'ambient');
                    _fadeIn(audio, _trackVolume(trackId) * (st.scale ?? 1));
                }
            }).catch(e => {
                // 若 blob/WebAudio 路由播放失败，使用全新未绑定的原生 Audio 兜底直出
                if (canWebAudio && /^https?:/i.test(String(url || ''))) {
                    const fallback = new Audio(url);
                    fallback.loop = true;
                    fallback.volume = 0;
                    st.audio = fallback;
                    fallback.play().then(() => {
                        if (st.audio === fallback) _fadeIn(fallback, _trackVolume(trackId) * (st.scale ?? 1));
                    }).catch(err => {
                        console.warn(`[MoonVoice][Ambient] 播放错误（${trackId} / ${name}）:`, err);
                        if (st.audio === fallback) { st.audio = null; st.name = null; st.scale = 1; }
                    });
                    return;
                }
                console.warn(`[MoonVoice][Ambient] 播放错误（${trackId} / ${name}）:`, e);
                if (st.audio === audio) { st.audio = null; st.name = null; st.scale = 1; }
            });
        }

        /** 停掉一条循环轨。immediate=true 时不淡出（每句之间的场景转换用）。 */
        function _stopAmbient(trackId, immediate = false) {
            const st = playing[trackId];
            if (!st) return;
            st.reqId++;
            const audio = st.audio;
            st.audio = null;
            st.name = null;
            st.scale = 1;
            pausedByPlayback.delete(trackId);
            if (!audio) return;
            if (immediate) { _cancelFade(audio); audio.pause(); audio.src = ''; }
            else { _fadeOut(audio, null); }
        }

        // ==================== 事件音（一次性） ====================
        // 循环轨之外的独立通道：不循环、不顶替循环轨（叠在它们之上）、放完自动消失。
        // 是否会打断某条循环轨，由规则表决定（目前只有 事件音效01 -> 环境音效01）。
        async function _playEvent(trackId, url) {
            const myGen = eventGen;
            const { playUrl, canWebAudio } = await _resolveSceneAudio(url);
            if (myGen !== eventGen) return;

            const vol = _trackVolume(trackId);
            const audio = new Audio();
            audio.src = playUrl;
            audio.loop = false;
            audio.volume = vol;
            activeEvents.add(audio);
            if (canWebAudio) {
                routeMediaElement(audio);
            }
            const cleanup = () => {
                activeEvents.delete(audio);
                try { audio.onended = null; audio.onerror = null; } catch (e) { /* 忽略 */ }
            };
            audio.onended = cleanup;
            audio.onerror = cleanup;
            audio.play().then(() => {
                if (canWebAudio) SceneVfx.attachAudio(audio, 'ambient');
            }).catch(e => {
                cleanup();
                if (canWebAudio && /^https?:/i.test(String(url || ''))) {
                    const fallback = new Audio(url);
                    fallback.loop = false;
                    fallback.volume = vol;
                    activeEvents.add(fallback);
                    const fbCleanup = () => {
                        activeEvents.delete(fallback);
                        try { fallback.onended = null; fallback.onerror = null; } catch (_) {}
                    };
                    fallback.onended = fbCleanup;
                    fallback.onerror = fbCleanup;
                    fallback.play().catch(err => {
                        fbCleanup();
                        if (err && err.name === 'NotAllowedError') { return; }
                        console.warn('[MoonVoice][Ambient] 事件音播放失败:', err);
                    });
                    return;
                }
                // 自动播放被拦截不算错误：等用户点过页面后自然会响
                if (e && e.name === 'NotAllowedError') { return; }
                console.warn('[MoonVoice][Ambient] 事件音播放失败:', e);
            });
        }

        function _stopEvents() {
            eventGen++;
            // 常规播放流程里不调用：事件音是 fire-and-forget，靠自身 ended/error 收尾。
            // 只在插件（重新）初始化时兜底清一次，防止上次遗留的元素还挂在集合里。
            activeEvents.forEach(a => {
                try { _cancelFade(a); a.pause(); a.src = ''; } catch (e) { /* 忽略 */ }
            });
            activeEvents.clear();
        }

        // ==================== 对外：按场景标签播放 ====================
        /**
         * 把"这一句的场景标签"交给规则引擎，再执行它给出的动作。
         *
         * 传入空字符串 / null 表示空方括号 `[]` —— 停掉全部循环轨（与旧行为一致）。
         * 目录还没加载好时会等一次（首次播放常见），期间若有更新的请求到来就放弃本次。
         */
        async function playScene(sceneName, vfxCtx = null) {
            if (vfxCtx) {
                SceneVfx.playContext({ scene: sceneName || null, ...vfxCtx });
            } else {
                SceneVfx.playScene(sceneName || null);
            }
            const requestId = ++playSceneRequestId;
            const cat = catalog || await _getCatalog();
            if (requestId !== playSceneRequestId) {
                console.log('[MoonVoice][Ambient] playScene: 请求已过期，放弃:', sceneName);
                return;
            }
            const { actions, state } = planScene(mixState, sceneName, cat);
            mixState = state;
            if (sceneName && !actions.length) {
                console.log('[MoonVoice][Ambient] 场景标签未匹配到音效文件:', sceneName);
            }
            for (const a of actions) {
                if (a.kind === 'ambient') {
                    _playAmbient(a.track, a.name, a.url, a.scale ?? 1);
                } else if (a.kind === 'ambient-stop') {
                    const reasonLabel = a.reason === 'interrupted'
                        ? '被事件打断'
                        : a.reason === 'r_ducked'
                            ? 'R级衰减静音'
                            : a.reason === 'decayed'
                                ? '连续出场自动淡出'
                                : '清空场景';
                    console.log(`[MoonVoice][Ambient] 停掉 ${a.track}（${reasonLabel}）`);
                    _stopAmbient(a.track, false);
                } else if (a.kind === 'event') {
                    console.log(`[MoonVoice][Ambient] 事件音 ${a.track}: ${a.name}`);
                    _playEvent(a.track, a.url);
                }
            }
        }

        /** 停止全部循环轨并重置引擎状态（消息播完、或切换播放对象时用）。 */
        function stop() {
            playSceneRequestId++;
            for (const r of TRACK_RULES) if (r.kind === 'ambient') _stopAmbient(r.id, false);
            mixState = createMixState();
            pausedByPlayback.clear();
            SceneVfx.scheduleStop();
        }
        /**
         * 硬停全部循环轨，**不重置引擎状态**。
         *
         * 注意：不改 mixState 是有意的 —— 打断造成的静音要留着；若这里重置，
         * 每句之间被 stopImmediate 一清，"刹车之后车一直停着"就不成立了。
         */
        function stopImmediate() {
            playSceneRequestId++;
            for (const r of TRACK_RULES) if (r.kind === 'ambient') _stopAmbient(r.id, true);
            // 注意：**不**在这里清事件音。stopImmediate() 是每句之间的场景转换用的，
            // 清掉的话"电话铃"这种比台词长的音效会被下一句拦腰切断。
            // 事件音是 fire-and-forget，靠自身的 ended/error 收尾。
        }
        function getActiveNames() {
            return Object.values(playing)
                .filter(s => s && s.audio && !s.audio.paused && s.name)
                .map(s => s.name)
                .join(' ');
        }
        /** 随台词一起暂停。只作用于循环轨；事件音是短音，让它自然响完。 */
        function pause() {
            for (const r of TRACK_RULES) {
                if (r.kind !== 'ambient') continue;
                const st = playing[r.id];
                if (!st || !st.audio || st.audio.paused) continue;
                pausedByPlayback.add(r.id);
                try { st.audio.pause(); } catch (e) { /* 忽略 */ }
            }
            if (pausedByPlayback.size) console.log('[MoonVoice][Ambient] 循环轨随播放暂停:', [...pausedByPlayback].join(','));
        }
        /** 随台词一起恢复。只恢复确实是被我们暂停的那些，避免误播。 */
        function resume() {
            const ids = [...pausedByPlayback];
            pausedByPlayback.clear();
            for (const id of ids) {
                const st = playing[id];
                if (!st || !st.audio || !st.audio.paused) continue;
                try {
                    st.audio.play().catch(e => console.warn(`[MoonVoice][Ambient] 恢复 ${id} 失败:`, e));
                    console.log(`[MoonVoice][Ambient] 循环轨随播放恢复: ${id}`);
                } catch (e) { /* 忽略 */ }
            }
        }

        /**
         * 设置音量。
         *   setVolume(0.5)                 —— 旧签名：作用于环境音轨（播放器窗口的快捷按钮在用）
         *   setVolume('ambient1', 0.3)     —— 按轨道设置（设置面板用）
         */
        function setVolume(a, b) {
            const trackId = (typeof a === 'string') ? a : 'ambient';
            const raw = (typeof a === 'string') ? b : a;
            const v = Math.max(0, Math.min(1, parseFloat(raw) || 0));
            const s = getSettings();
            s[_ruleOf(trackId)?.volumeKey || 'ambientSoundVolume'] = v;
            saveSettings();
            const st = playing[trackId];
            if (st && st.audio && !st.audio.paused) { _cancelFade(st.audio); st.audio.volume = Math.max(0, Math.min(1, v * (st.scale ?? 1))); }
        }
        function getVolume(trackId = 'ambient') { return _trackVolume(trackId); }

        function getCatalogSync() { return catalog; }
        function getDisabledNames() { return disabledSceneNames; }
        async function getCatalog() { return catalog || await _getCatalog(); }
        async function fetchSceneAudioBlob(url) {
            const urlStr = String(url || '');
            if (!urlStr) return null;
            if (sceneBlobCache.has(urlStr)) {
                try {
                    const cachedUrl = sceneBlobCache.get(urlStr);
                    const resp = await fetch(cachedUrl);
                    if (resp.ok) {
                        const blob = await resp.blob();
                        if (blob && blob.size > 0) return blob;
                    }
                } catch { /* 继续尝试拉取 */ }
            }
            if (!/^https?:/i.test(urlStr)) {
                try {
                    const resp = await fetch(urlStr);
                    if (resp.ok) return await resp.blob();
                } catch { return null; }
                return null;
            }
            try {
                const resp = await fetchWithTimeout(urlStr, { mode: 'cors' }, 8000);
                if (!resp.ok) return null;
                const blob = await resp.blob();
                if (blob && blob.size > 0) {
                    const blobUrl = URL.createObjectURL(blob);
                    sceneBlobCache.set(urlStr, blobUrl);
                    _evictSceneBlobIfNeeded();
                    return blob;
                }
            } catch { /* 离线或拉取失败 */ }
            return null;
        }

        return { init, preloadScenes, fetchFreshCatalog, getCatalogSync, getDisabledNames, getCatalog, fetchSceneAudioBlob, setDirHandle, getDirHandle, requestPermission, playScene, stop, stopImmediate, setVolume, getVolume, isEventScene, getActiveNames, pause, resume };
    })();

    function fetchWithTimeout(url, options = {}, timeout = 90000) {
        const controller = new AbortController();
        const extSignal = options && options.signal ? options.signal : null;
        let onExtAbort = null;
        if (extSignal) {
            if (extSignal.aborted) {
                controller.abort(extSignal.reason);
            } else {
                onExtAbort = () => controller.abort(extSignal.reason);
                extSignal.addEventListener('abort', onExtAbort, { once: true });
            }
        }
        const timeoutId = setTimeout(() => {
            const err = new Error('请求超时');
            err.name = 'TimeoutError';
            controller.abort(err);
        }, timeout);
        return fetch(url, { ...options, signal: controller.signal })
            .finally(() => {
                clearTimeout(timeoutId);
                if (extSignal && onExtAbort) {
                    try { extSignal.removeEventListener('abort', onExtAbort); } catch (e) { }
                }
            });
    }

    // ==================== NPC 音色自动分配 ====================
    // 大模型会创造新角色，插件自动为它们建条目（音色为空）。原逻辑是所有未绑定角色
    // 共用同一个回退音色；这里改成按角色名确定性分配，让不同 NPC 拿到不同声音。
    const NPC_VOICE_POOL_LS_KEY = 'mv_npc_voice_pool_v1';
    let npcVoicePool = (() => {
        try {
            const raw = localStorage.getItem(NPC_VOICE_POOL_LS_KEY);
            const parsed = raw ? JSON.parse(raw) : [];
            return Array.isArray(parsed) ? parsed.filter(v => v && v.id) : [];
        } catch {
            return [];
        }
    })();   // 缓存：可用于 NPC 的音色（已配逐字稿，支持离线恢复）

    async function refreshNpcVoicePool() {
        try {
            const s = getSettings();
            const url = s.voiceListUrl || 'http://127.0.0.1:7881/voices';
            const res = await fetchWithTimeout(url, { mode: 'cors' }, 3500);
            const data = await res.json();
            const list = Array.isArray(data) ? data : (data.voices || []);
            npcVoicePool = list
                .filter(v => v && typeof v === 'object' && v.ready !== false)
                .map(v => ({ id: v.filename || v.name, tag: v.tag || '' }))
                .filter(v => v.id);
            try { localStorage.setItem(NPC_VOICE_POOL_LS_KEY, JSON.stringify(npcVoicePool)); } catch { /* 忽略 */ }
            npcResolvedCache = {};   // 池子变了，重新分配
            const tagged = npcVoicePool.filter(v => v.tag).length;
            console.log(`[MoonVoice] NPC 音色池已更新: 共 ${npcVoicePool.length} 个，其中有标签 ${tagged} 个`);
        } catch (e) {
            console.warn('[MoonVoice] 获取 NPC 音色池失败，沿用本地缓存:', e);
        }
        return npcVoicePool;
    }

    // FNV-1a：同一个名字永远得到同一个下标，跨会话稳定
    function hashName(str) {
        let h = 2166136261;
        for (let i = 0; i < str.length; i++) {
            h ^= str.charCodeAt(i);
            h = Math.imul(h, 16777619);
        }
        return h >>> 0;
    }

    // 与 sidecar 的 VOICE_TAGS 保持一致
    const VOICE_TAGS = ['男-儿童', '男-少年', '男-青年', '男-中年', '男-老年',
                        '女-儿童', '女-少年', '女-青年', '女-中年', '女-老年', '中性-未定'];
    const AGE_ORDER = ['儿童', '少年', '青年', '中年', '老年'];

    let npcResolvedCache = {};   // 角色名 -> 音色 id，保证同一会话内同一角色永远同一音色

    function parseVoiceTag(tag) {
        const raw = String(tag || '').trim();
        if (!raw) return null;
        if (VOICE_TAGS.includes(raw)) {
            const parts = raw.split('-');
            return { gender: parts[0], age: parts[1], raw };
        }
        // 容错归一化：防止模型偶发滑词（如 男-成年、女-少女、女-熟女、男-壮年）导致判空或跨性别乱配
        const clean = raw.replace(/[—–_·/\s]+/g, '-');
        if (/中性|未知|非人|群体|未定/.test(clean) && !/[男女]/.test(clean)) {
            return { gender: '中性', age: '未定', raw: '中性-未定' };
        }
        const gMatch = clean.match(/(男|女)/);
        if (!gMatch) return null;
        const gender = gMatch[1];
        let age = '';
        if (/儿童|幼儿|幼童|幼年|小孩|正太|萝莉|男童|女童|孩童/.test(clean)) age = '儿童';
        else if (/少年|少女|青少|高中|初中|学生/.test(clean)) age = '少年';
        else if (/老年|老人|老者|长者|老翁|老妇|年迈/.test(clean)) age = '老年';
        else if (/中年|壮年|熟女|大叔|阿姨|少妇|中壮/.test(clean)) age = '中年';
        else if (/青年|成年|成人|年轻|御姐|青壮/.test(clean)) age = '青年';
        else {
            const byNum = ageNumberToStage(clean);
            age = byNum || '青年';
        }
        const normalized = `${gender}-${age}`;
        if (!VOICE_TAGS.includes(normalized)) return null;
        return { gender, age, raw: normalized };
    }

    // 角色名可能带标签： [中年车夫|男-中年]  ->  name="中年车夫", tag="男-中年"
    // 容错：没有竖线时整串当名字；标签非法时同样退回无标签
    function splitVoiceTag(raw) {
        const parts = String(raw || '').split('|').map(s => s.trim());
        const tag = parts.length > 1 ? parts.slice(1).join('|').trim() : '';
        return { name: parts[0] || '', tag: tag };
    }

    function ageNumberToStage(ageVal) {
        const raw = String(ageVal || '').trim();
        if (!raw) return '';
        const stageMatch = raw.match(/(儿童|少年|青年|中年|老年)/);
        if (stageMatch) return stageMatch[1];
        const numMatch = raw.match(/(\d+)/);
        if (!numMatch) return '';
        const n = parseInt(numMatch[1], 10);
        if (isNaN(n)) return '';
        if (n <= 10) return '儿童';
        if (n <= 17) return '少年';
        if (n <= 35) return '青年';
        if (n <= 55) return '中年';
        return '老年';
    }

    function inferTagFromCharName(charName) {
        const name = String(charName || '').trim();
        if (!name) return '';
        if (/爷爷|老伯|老头|老先生|外公|祖父|老爷子|老翁/.test(name)) return '男-老年';
        if (/奶奶|婆婆|老太太|老妇|外婆|祖母|老太/.test(name)) return '女-老年';
        if (/大叔|叔叔|伯伯|叔父|父亲|爸爸|中年男/.test(name)) return '男-中年';
        if (/阿姨|大妈|婶婶|姑姑|母亲|妈妈|太太|夫人/.test(name)) return '女-中年';
        if (/男童|男孩|小男孩|男宝/.test(name)) return '男-儿童';
        if (/女童|女孩|小女孩|女宝/.test(name)) return '女-儿童';
        if (/少爷|公子|弟弟|小哥|哥哥|少年/.test(name)) return '男-少年';
        if (/小姐|姑娘|妹妹|姐姐|少女|小妹/.test(name)) return '女-少年';
        return '';
    }

    /**
     * 四级信息采集漏斗：
     * 1. 时光记忆 <horae>（npc:角色名|...~性别:xx~年龄:xx）
     * 2. 其他记忆/状态插件常见结构块（<memory>/<summary>/<status>/<details>/[记忆]）
     * 3. 本插件原生台词标签 [角色名|性别-年龄段]
     * 4. 角色名与称谓关键词兜底
     */
    function collectChatCharacterProfiles() {
        const profiles = {};
        const ctx = getContext();
        const chatArray = ctx?.chat || [];
        const ensureProfile = (name) => {
            const k = String(name || '').trim();
            if (!k) return null;
            if (!profiles[k]) profiles[k] = { gender: '', age: '', source: '' };
            return profiles[k];
        };

        for (const msg of chatArray) {
            if (!msg || !msg.mes || msg.is_system) continue;
            const text = String(msg.mes);

            // Tier 1: <horae> 档案
            const horaeBlocks = text.match(/<horae>[\s\S]*?<\/horae>/gi) || [];
            for (const block of horaeBlocks) {
                const lines = block.split(/\r?\n/);
                for (const line of lines) {
                    const m = line.match(/^\s*npc:([^|~\n]+)(.*)$/i);
                    if (!m) continue;
                    const p = ensureProfile(m[1]);
                    if (!p) continue;
                    const rest = m[2] || '';
                    const gMatch = rest.match(/~性别[:：]\s*(男|女|中性)/);
                    const aMatch = rest.match(/~年龄[:：]\s*([^~\r\n]+)/);
                    if (gMatch && !p.gender) p.gender = gMatch[1];
                    if (aMatch && !p.age) p.age = ageNumberToStage(aMatch[1]);
                    if (p.gender && p.age) p.source = 'horae';
                }
            }

            // Tier 2: 其他记忆/状态插件通用结构块
            const memBlocks = text.match(/<(memory|summary|status|details)>[\s\S]*?<\/\1>/gi) || [];
            for (const block of memBlocks) {
                const lines = block.split(/\r?\n/);
                for (const line of lines) {
                    const m = line.match(/^\s*([^\s:：|（(]{1,12})\s*[:：|（(]\s*([^\r\n]+)/);
                    if (!m) continue;
                    const candName = m[1].trim();
                    const rest = m[2] || '';
                    const gMatch = rest.match(/(?:性别[:：]?\s*)?(男|女|中性)/);
                    const aMatch = rest.match(/(?:年龄[:：]?\s*)?(约?\d+\s*岁|儿童|少年|青年|中年|老年)/);
                    if (gMatch || aMatch) {
                        const p = ensureProfile(candName);
                        if (p) {
                            if (gMatch && !p.gender) p.gender = gMatch[1];
                            if (aMatch && !p.age) p.age = ageNumberToStage(aMatch[1]);
                            if (p.gender && p.age && !p.source) p.source = 'memory';
                        }
                    }
                }
            }

            // Tier 3: 本插件原生台词标签 [角色|性别-年龄段]
            for (const line of text.split(/\r?\n/)) {
                const parsed = parseVNLine(line.trim());
                if (parsed?.character && parsed.voiceTag) {
                    const vt = parseVoiceTag(parsed.voiceTag);
                    if (vt) {
                        const p = ensureProfile(parsed.character);
                        if (p) {
                            if (!p.gender) p.gender = vt.gender;
                            if (!p.age) p.age = vt.age;
                            if (!p.source) p.source = 'dialogue';
                        }
                    }
                }
            }
        }
        return profiles;
    }

    /**
     * 给未绑定角色挑音色（手动绑定 > 自动绑定；同年龄段优先避重，不够用时才复用）。
     *
     * @param {string} character 角色名（不含标签）
     * @param {string} [voiceTag] 来自 [角色名|性别-年龄段]
     * @param {{commit?: boolean, profiles?: Object}} [opts]
     */
    function resolveNpcVoice(character, voiceTag, opts) {
        const s = getSettings();
        const key = String(character || '').trim();
        if (!key) return '';

        const voiceMap = getVoiceMap();
        const sourceMap = getVoiceSourceMap();
        // 手动绑定（或老版本已有绑定）绝对优先，绝不覆盖
        if (voiceMap[key]) return voiceMap[key];

        if (s.npcAutoVoice === false) return '';
        if (npcResolvedCache[key]) return npcResolvedCache[key];

        const commit = !opts || opts.commit !== false;
        let effectiveTag = parseVoiceTag(voiceTag)?.raw || '';
        if (!effectiveTag) {
            const profiles = opts?.profiles || collectChatCharacterProfiles();
            const prof = profiles[key];
            if (prof && prof.gender && prof.age) {
                const candidate = `${prof.gender}-${prof.age}`;
                if (VOICE_TAGS.includes(candidate)) effectiveTag = candidate;
            }
        }
        if (!effectiveTag) {
            effectiveTag = inferTagFromCharName(key);
        }

        // 统计当前角色卡已被占用的音色次数（仅计在场角色，历史绑定不计入重复占用）
        const archivedMap = getCharArchivedMap();
        const usedCounts = {};
        Object.entries(voiceMap).forEach(([charKey, v]) => {
            if (v && !archivedMap[charKey]) usedCounts[v] = (usedCounts[v] || 0) + 1;
        });

        const pickLeastUsed = (candidates) => {
            if (!candidates || !candidates.length) return '';
            const unused = candidates.filter(c => !usedCounts[c.id]);
            if (unused.length) {
                return unused[hashName(key) % unused.length].id;
            }
            // 同年龄段音色不够用时，优先挑复用次数最少的同年龄段音色
            let minUse = Infinity;
            for (const c of candidates) {
                const cnt = usedCounts[c.id] || 0;
                if (cnt < minUse) minUse = cnt;
            }
            const least = candidates.filter(c => (usedCounts[c.id] || 0) === minUse);
            return least[hashName(key) % least.length].id;
        };

        let picked = '';
        let decided = false;
        const custom = Array.isArray(s.npcVoicePool) ? s.npcVoicePool.filter(Boolean) : [];
        if (custom.length) {
            const customObjs = custom.map(id => ({ id }));
            picked = pickLeastUsed(customObjs);
            decided = true;
        } else {
            const pool = (npcVoicePool || []).filter(v => v && v.tag);
            if (pool.length) {
                const want = parseVoiceTag(effectiveTag);
                decided = !!want;
                const exact = want ? pool.filter(v => v.tag === want.raw) : [];
                if (exact.length) {
                    picked = pickLeastUsed(exact);
                } else if (want) {
                    // 库里压根没有该标签时才按性别/年龄打分回退
                    let best = -Infinity, bestList = [];
                    for (const v of pool) {
                        const vt = parseVoiceTag(v.tag);
                        let sc = 0;
                        if (vt) {
                            if (vt.gender === want.gender) sc += 2;
                            else if (vt.gender === '中性') sc += 1;
                            else sc -= 1;
                            const d = Math.abs(AGE_ORDER.indexOf(vt.age) - AGE_ORDER.indexOf(want.age));
                            if (d === 0) sc += 2;
                            else if (d === 1) sc += 1;
                            else sc -= 1;
                        }
                        if (sc > best) { best = sc; bestList = [v]; }
                        else if (sc === best) bestList.push(v);
                    }
                    picked = pickLeastUsed(bestList);
                } else {
                    picked = pickLeastUsed(pool);
                }
            }
        }

        if (picked) {
            if (commit && decided) {
                npcResolvedCache[key] = picked;
                // 仅当 voiceMap[key] 仍为空时写入自动绑定，绝不覆盖手动配置
                if (!voiceMap[key]) {
                    voiceMap[key] = picked;
                    sourceMap[key] = 'auto';
                    const ageStage = parseVoiceTag(effectiveTag)?.age;
                    if (ageStage === '青年' || ageStage === '中年' || ageStage === '老年') {
                        const kMap = getCharKaomojiMap();
                        if (kMap[key] === undefined) {
                            kMap[key] = false;
                        }
                    }
                    saveSettings();
                }
            }
            console.log(`[MoonVoice] 智能分配: "${key}"${effectiveTag ? '（' + effectiveTag + '）' : '（无标签）'} -> ${picked}`
                + (commit && decided ? ' [自动绑定]' : '（临时）'));
        }
        return picked;
    }

    // 逐字稿是 Breeze 的合成条件之一：改了稿子输出就变，必须换缓存键，
    // 否则旧音频（用错误逐字稿合成的）会被一直复用。
    // 同时持久化一份到本地 localStorage，后端断线时也能算出与在线时完全一致的哈希，确保离线可播。
    const VOICE_TRANSCRIPT_LS_KEY = 'mv_voice_transcript_cache_v1';
    const VOICE_TRANSCRIPT_TTL_MS = 30000;
    let voiceTranscriptCache = (() => {
        try {
            const raw = localStorage.getItem(VOICE_TRANSCRIPT_LS_KEY);
            const parsed = raw ? JSON.parse(raw) : null;
            return (parsed && typeof parsed === 'object') ? parsed : {};
        } catch {
            return {};
        }
    })();
    let voiceTranscriptSyncTs = 0;
    let voiceTranscriptOfflineTs = 0;
    let voiceTranscriptPending = null;

    function _persistVoiceTranscriptCache() {
        try {
            localStorage.setItem(VOICE_TRANSCRIPT_LS_KEY, JSON.stringify(voiceTranscriptCache));
        } catch { /* 忽略配额异常 */ }
    }

    async function fetchVoiceTranscript(voiceId, { allowNetwork = true } = {}) {
        if (!voiceId) return '';
        const now = Date.now();
        if (
            !allowNetwork
            || (voiceTranscriptSyncTs > 0 && (now - voiceTranscriptSyncTs) < VOICE_TRANSCRIPT_TTL_MS)
            || (voiceTranscriptOfflineTs > 0 && (now - voiceTranscriptOfflineTs) < 8000)
        ) {
            return voiceTranscriptCache[voiceId] || '';
        }
        if (!voiceTranscriptPending) {
            voiceTranscriptPending = (async () => {
                try {
                    const s = getSettings();
                    const url = s.voiceListUrl || 'http://127.0.0.1:7881/voices';
                    // 2.5 秒短超时：后端离线时快速回退本地缓存，绝不卡死等 90 秒
                    const res = await fetchWithTimeout(url, { mode: 'cors' }, 2500);
                    if (!res.ok) throw new Error(`HTTP ${res.status}`);
                    const data = await res.json();
                    const list = Array.isArray(data) ? data : (data.voices || []);
                    const nextMap = { ...voiceTranscriptCache };
                    for (const v of list) {
                        if (!v || typeof v !== 'object') continue;
                        const id = v.filename || v.name;
                        if (id) nextMap[id] = v.ref_text || '';
                    }
                    voiceTranscriptCache = nextMap;
                    voiceTranscriptSyncTs = Date.now();
                    voiceTranscriptOfflineTs = 0;
                    _persistVoiceTranscriptCache();
                } catch (e) {
                    voiceTranscriptOfflineTs = Date.now();
                    console.warn('[MoonVoice] 读取音色逐字稿失败，使用本地持久化缓存以保证离线命中:', e);
                } finally {
                    voiceTranscriptPending = null;
                }
            })();
        }
        await voiceTranscriptPending;
        return voiceTranscriptCache[voiceId] || '';
    }

    async function findOfflineFallbackAudio(character, text, voiceId) {
        const cleanText = String(text || '').trim();
        if (!cleanText) return null;
        try {
            const all = await AudioStorage.getAllAudios();
            if (!Array.isArray(all) || !all.length) return null;
            const charKey = String(character || '').trim();
            const normVoice = voiceId ? ensureWavSuffix(voiceId) : '';
            const candidates = all.filter(r => r && r.blob && String(r.text || '').trim() === cleanText);
            if (!candidates.length) return null;
            const score = (r) => {
                let s = 0;
                if (charKey && String(r.character || '').trim() === charKey) s += 4;
                if (normVoice && r.voice && ensureWavSuffix(r.voice) === normVoice) s += 2;
                return s;
            };
            candidates.sort((a, b) => (score(b) - score(a)) || ((b.timestamp || 0) - (a.timestamp || 0)));
            const best = candidates[0];
            return {
                hash: best.hash,
                blob: best.blob,
                character: best.character || character,
                text: cleanText,
                voice: best.voice || normVoice,
                speed: best.speed || 1.0,
                volume: best.volume || 1.0,
                isCached: true,
            };
        } catch (e) {
            console.warn('[MoonVoice] 离线兜底查缓存失败:', e);
            return null;
        }
    }

    async function generateHash(character, voiceId, text, speed, volume, emotion, voiceFp) {
        // emotion 现在是完整的情感描述（instruction），必须参与哈希，
        // 否则换一种情绪写法会命中旧音频。
        const emotionPart = emotion ? `|${emotion}` : '';
        // voiceFp = 该音色的逐字稿；改动它必须让缓存失效
        const voicePart = voiceFp ? `|v:${voiceFp}` : '';
        const input = `${character || ''}|${voiceId || ''}|${speed}|${volume}|${text || ''}${emotionPart}${voicePart}`;
        try {
            const encoder = new TextEncoder();
            const data = encoder.encode(input);
            if (window.crypto && window.crypto.subtle && window.crypto.subtle.digest) {
                const digest = await window.crypto.subtle.digest('SHA-256', data);
                const hashArray = Array.from(new Uint8Array(digest));
                return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
            }
        } catch (e) { console.warn('[MoonVoice] SHA-256哈希失败，回退到简单哈希:', e); }
        let hash = 0;
        for (let i = 0; i < input.length; i++) {
            const ch = input.charCodeAt(i);
            hash = ((hash << 5) - hash) + ch;
            hash |= 0;
        }
        return `fallback_${hash.toString(16)}`;
    }

    // ==================== 音频转码 ====================
    async function convertToWav(file) {
        console.log(`[MoonVoice] Converting: ${file.name} (${file.type}, ${file.size} bytes)`);
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = async () => {
                try {
                    const arrayBuffer = reader.result;
                    const audioContext = new (window.AudioContext || window.webkitAudioContext)();
                    const audioBuffer = await audioContext.decodeAudioData(arrayBuffer);
                    const wavBlob = audioBufferToWav(audioBuffer);
                    const base64 = await blobToBase64Pure(wavBlob);
                    await audioContext.close();
                    resolve(base64);
                } catch (e) { console.error('[MoonVoice] 音频转码失败:', e); reject(e); }
            };
            reader.onerror = reject;
            reader.readAsArrayBuffer(file);
        });
    }

    function audioBufferToWav(audioBuffer) {
        const numChannels = audioBuffer.numberOfChannels;
        const sampleRate = audioBuffer.sampleRate;
        const length = audioBuffer.length * numChannels;
        const samples = new Int16Array(length);
        for (let ch = 0; ch < numChannels; ch++) {
            const data = audioBuffer.getChannelData(ch);
            for (let i = 0; i < audioBuffer.length; i++) {
                const s = Math.max(-1, Math.min(1, data[i]));
                samples[i * numChannels + ch] = s < 0 ? s * 0x8000 : s * 0x7FFF;
            }
        }
        const dataLen = samples.length * 2;
        const buffer = new ArrayBuffer(44 + dataLen);
        const view = new DataView(buffer);
        const writeStr = (o, s) => { for (let i = 0; i < s.length; i++) view.setUint8(o + i, s.charCodeAt(i)); };
        writeStr(0, 'RIFF'); view.setUint32(4, 36 + dataLen, true); writeStr(8, 'WAVE'); writeStr(12, 'fmt ');
        view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, numChannels, true);
        view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * numChannels * 2, true);
        view.setUint16(32, numChannels * 2, true); view.setUint16(34, 16, true); writeStr(36, 'data');
        view.setUint32(40, dataLen, true);
        for (let i = 0; i < samples.length; i++) view.setInt16(44 + i * 2, samples[i], true);
        return new Blob([buffer], { type: 'audio/wav' });
    }

    function blobToBase64Pure(blob) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => { const result = reader.result; resolve(result.includes(',') ? result.split(',')[1] : result); };
            reader.onerror = reject;
            reader.readAsDataURL(blob);
        });
    }

    // ==================== GAL/听书/RP模式解析 ====================
    // 原版此处有「情绪词 -> 8 维情感向量」映射表与 getEmotionVectorFromText()。
    // Breeze TTS 2 没有情感向量，改用自然语言 instruction，故整块移除。

    function parseVNLine(text) {
        try {
            const settings = getSettings();
            const mode = settings.parsingMode || 'gal';
            if (mode !== 'gal') return null;
            const trimmed = (text || '').trim().replace(/\s+/g, ' ').trim();
            if (!trimmed) return null;
            // 生图指令 [画面|...] 绝不作为语音台词解析，避免误触发 TTS 与角色提取
            if (/^\s*\[画面(?:\||\]|\s|$)/i.test(trimmed)) return null;
            let emotion = null;
            // Breeze：第二对方括号里是自然语言的情感描述（由大模型生成），
            // 原样透传为合成指令，不再查表映射成 8 维向量。
            const applyTextEmotion = (label) => {
                if (!emotion && label && label.trim()) { emotion = label.trim(); }
            };

            // 格式1: [角色][表情][场景]「对话」 或 [角色][表情][场景] 对话（三重标签）
            // 第三个方括号用 * 而非 +：上游用 + 时，空场景 `[角色][情感][]“台词”` 匹配失败，
            // 会退到其它分支并把方括号混进台词（解析成 `[]“台词”`）。本插件提示词允许留空场景，故修正。
            const threeTagRegex = /^\s*\[([^\]\n]+)\]\s*\[([^\]\n]*)\]\s*\[([^\]\n]*)\]\s*:?\s*([「"“『](.*?)[」"”』]|.+)\s*$/;
            const m3 = trimmed.match(threeTagRegex);
            if (m3) {
                const _rc = splitVoiceTag((m3[1] || '').replace(/\s+/g, ' ').trim());
                const character = _rc.name;
                const voiceTag = _rc.tag;
                const expression = (m3[2] || '').replace(/\s+/g, ' ').trim();
                const scene = (m3[3] || '').replace(/\s+/g, ' ').trim();
                const rawContent = (m3[4] || '').trim();
                const quoteInner = m3[5];
                const inner = quoteInner !== undefined ? quoteInner.trim() : rawContent;
                if (character && inner) {
                    applyTextEmotion(expression);
                    const r3 = { character, scene, dialogue: inner, rawContent, quoted: rawContent, isQuoted: quoteInner !== undefined, emotion, voiceTag };
                    return r3;
                }
            }

            // 格式2: [角色][表情]「对话」 或 [角色][表情] 对话（两重标签）
            const pipeTagRegex = /^\s*\[([^\]\n]+)\]\s*(?:\|\s*)?\[([^\]]*)\]\s*:?\s*([「"“『](.*?)[」"”』]|.+)\s*$/;
            let match = trimmed.match(pipeTagRegex);
            if (match) {
                const _rc2 = splitVoiceTag((match[1] || '').replace(/\s+/g, ' ').trim());
                const character = _rc2.name;
                const voiceTag = _rc2.tag;
                const expression = (match[2] || '').replace(/\s+/g, ' ').trim();
                const rawContent = (match[3] || '').trim();
                const quoteInner = match[4];
                const inner = quoteInner !== undefined ? quoteInner.trim() : rawContent;
                if (character && inner) {
                    applyTextEmotion(expression);
                    return { character, dialogue: inner, rawContent, quoted: rawContent, isQuoted: quoteInner !== undefined, emotion, voiceTag };
                }
            }

            // 格式3 & 4: [角色]「对话」 或 [角色] 对话（无表情标签，允许无空格紧接引号）
            const bracketRegex = /^\s*\[([^\]]+)\](?:\[[\d.,\s-]*\])?\s*([「"“『](.*?)[」"”』]|.+)\s*$/;
            match = trimmed.match(bracketRegex);
            if (match) {
                const _rc3 = splitVoiceTag((match[1] || '').replace(/\s+/g, ' ').trim());
                const character = _rc3.name;
                const voiceTag = _rc3.tag;
                let content = (match[2] || '').trim();
                if (!character || !content) return null;
                const quoteMatch = content.match(/^[「"“『](.*?)[」"”』]\s*$/);
                const dialogue = quoteMatch ? quoteMatch[1].trim() : content;
                if (!dialogue) return null;
                return { character, dialogue, rawContent: content, quoted: content, isQuoted: !!quoteMatch, emotion, voiceTag };
            }

            // 格式5 & 6: [角色] 台词（无引号，允许无空格紧接内容）
            const noQuoteRegex = /^\s*\[([^\]]+)\]\s*(.+)\s*$/;
            match = trimmed.match(noQuoteRegex);
            if (match) {
                const _rc4 = splitVoiceTag((match[1] || '').replace(/\s+/g, ' ').trim());
                const character = _rc4.name;
                const voiceTag = _rc4.tag;
                const dialogue = (match[2] || '').trim();
                if (character && dialogue) {
                    return { character, dialogue, rawContent: dialogue, quoted: dialogue, isQuoted: false, emotion, voiceTag };
                }
            }
            return null;
        } catch (e) { console.error('[MoonVoice] parseVNLine error:', e); }
        return null;
    }

    /**
     * 剥离思考类标签（think/thinking/thought/summary/details）及其全部内容
     * 兼容两种形式：<think>...</think> 和被HTML转义的 &lt;think&gt;...&lt;/think&gt;
     */
    function stripThinkBlocks(text) {
        if (!text) return text;
        const before = text;
        // 原生形式
        text = text.replace(/<(think|thinking|thought|summary|details)(\s[^>]*)?>[\s\S]*?<\/\1\s*>/gi, '');
        // 转义实体形式
        text = text.replace(/&lt;(think|thinking|thought|summary|details)(\s[^&>]*)?&gt;[\s\S]*?&lt;\/\1\s*&gt;/gi, '');
        if (before !== text) {
            console.log('[MoonVoice] 思考标签块已剥离');
        }
        return text;
    }
    
    /**
     * 剥离"仅影响显示"正则产生的装饰性 HTML 块
     * 特征：带 inline style 的 div/span，或非标准 HTML 标签（如 <status>）
     * 注意：只删"装饰块"，不碰普通格式标签（<b>、<em> 等）
     */
    function stripDecorativeBlocks(html) {
        if (!html) return html;
        let text = html;
        let prev;
        // 循环处理嵌套标签，直到扫不干净为止
        do {
            prev = text;
            // 1. 带 style 属性的 div/span → 整段删除（标签+内容一起删）;限制：只删带 style 的，避免误杀普通 div
            text = text.replace(/<div\b[^>]*?\bstyle\s*=[^>]*?>[\s\S]*?<\/div\s*>/gi, ' ');
            text = text.replace(/<span\b[^>]*?\bstyle\s*=[^>]*?>[\s\S]*?<\/span\s*>/gi, ' ');
            // 2. 非标准 HTML 标签（如 <status>、<card>、<think-block> 等）→ 整段删除
            const allowedTags = 'div|span|p|br|b|strong|em|i|u|s|strike|del|ins|code|pre|font|mark|small|big|sub|sup|center|q|cite|nobr|h[1-6]|a|img|ul|ol|li|blockquote|table|tr|td|th|thead|tbody|hr';
            text = text.replace(new RegExp(`<(?!/?(?:${allowedTags})\\b)[a-z][a-z0-9]*\\b[^>]*>[\\s\\S]*?</[a-z][a-z0-9]*\\s*>`, 'gi'), ' ');
        } while (text !== prev);
        return text;
    }

    /**
     * 按侧车返回的 disabled_names（已停用的用户自定义音效包与 R 级扩展音效），
     * 在注入给 AI 的瞬间无损过滤 sceneList，不修改用户本地保存的提示词设置。
     */
    function filterDisabledSceneList(sceneListText, disabledNames) {
        if (typeof sceneListText !== 'string' || !sceneListText.trim()) return sceneListText || '';
        if (!Array.isArray(disabledNames) || disabledNames.length === 0) return sceneListText;

        const disabledExact = new Set();
        const disabledBases = new Set();
        for (const raw of disabledNames) {
            const name = String(raw || '').trim();
            if (!name) continue;
            disabledExact.add(name);
            const base = name.replace(/[-_\s]*\d+\s*档$/, '').trim();
            if (base) disabledBases.add(base);
        }

        const isTokenDisabled = (token) => {
            const clean = token.trim();
            if (!clean) return false;
            if (disabledExact.has(clean)) return true;
            const base = clean
                .replace(/[（(][^）)]*档[^）)]*[）)]$/g, '')
                .replace(/[-_\s]*\d+\s*(?:[~～-]\s*\d+)?\s*档$/g, '')
                .trim();
            return Boolean(base && (disabledExact.has(base) || disabledBases.has(base)));
        };

        const lines = sceneListText.split(/\r?\n/);
        const outLines = [];
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith('#')) {
                outLines.push(line);
                continue;
            }
            const sep = trimmed.includes('、') ? '、' : (trimmed.includes('，') ? '，' : ',');
            const parts = line.split(/[、，,]/).map(s => s.trim()).filter(Boolean);
            if (parts.length <= 1) {
                if (!isTokenDisabled(trimmed)) outLines.push(line);
                continue;
            }
            const kept = parts.filter(p => !isTokenDisabled(p));
            if (kept.length > 0) {
                outLines.push(kept.join(sep));
            }
        }

        const cleaned = [];
        for (let i = 0; i < outLines.length; i++) {
            const cur = outLines[i];
            const isHeading = cur.trim().startsWith('####');
            if (isHeading) {
                const next = outLines[i + 1];
                if (!next || !next.trim() || next.trim().startsWith('####')) {
                    continue;
                }
            }
            cleaned.push(cur);
        }
        return cleaned.join('\n').trim();
    }

    function escapeHtml(str) {
        if (!str) return '';
        return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    /**
     * RP模式解析：提取各种引号内的内容，避免跨类型匹配
     * 支持：「」 "" 『』 “” ‘’
     */
    function parseRP(text) {
        const quoteRegex = /(「([^」]+)」|"([^"]+)"|『([^』]+)』|“([^”]+)”|‘([^’]+)’)/g;
        const matches = [];
        let match;
        while ((match = quoteRegex.exec(text)) !== null) {
            const dialogue = match[2] || match[3] || match[4] || match[5] || match[6];
            if (dialogue) {
                matches.push({ dialogue: dialogue.trim(), rawContent: match[0] });
            }
        }
        return matches;
    }

    /**
     * 收集当前聊天里出现过的角色，**连同它们的「性别-年龄段」标签一起返回**。
     *
     * 标签是 NPC 音色分配的唯一依据。这个函数以前只返回名字、把 parseVNLine 已经解析
     * 出来的 voiceTag 丢掉了，于是配音面板只能做无标签分配（全池哈希随机），
     * 还会把那个随机结果写进缓存，导致播放时标签失效。
     *
     * 同一角色在不同行可能带不同标签，取**首次出现的非空标签**（先出现的先定）。
     *
     * @returns {Array<{name: string, tag: string}>} 按名字排序
     */
    function getMergedCharacterList() {
        /** @type {Map<string, string>} 角色名 -> 标签（可能为空串） */
        const characters = new Map();
        const archivedForFilter = getCharArchivedMap();
        const add = (name, tag) => {
            const n = String(name || '').trim();
            if (!n || archivedForFilter[n]) return;
            const t = String(tag || '').trim();
            if (!characters.has(n)) characters.set(n, t);
            else if (!characters.get(n) && t) characters.set(n, t);   // 之前空着，这次补上
        };

        const ctx = getContext();
        // 真群聊：从群成员获取角色名（群成员没有台词标签信息）
        if (ctx?.groupId) {
            const group = ctx.groups?.find(g => g.id === ctx.groupId);
            if (group?.members) {
                for (const member of group.members) {
                    const character = ctx.characters?.find(char => char.avatar === member);
                    if (character?.name) add(character.name, '');
                }
            }
        } else {
            // 单角色/GAL模式：优先从底层聊天记录(chat数组)提取原始文本，绕过表层正则隐藏
            const chatArray = ctx?.chat || [];
            document.querySelectorAll('.mes[is_user="false"]').forEach(msgEl => {
                let mesIdAttr = msgEl.getAttribute('mesid') || msgEl.dataset?.mesid || msgEl.getAttribute('data-mesid');
                let rawText = '';
                const mesIdNum = Number(mesIdAttr);
                if (!isNaN(mesIdNum) && chatArray[mesIdNum]) {
                    rawText = chatArray[mesIdNum].mes || '';
                } else {
                    const mesText = msgEl.querySelector('.mes_text');
                    if (mesText) rawText = mesText.innerText || '';
                }
                if (rawText) {
                    const msgChars = extractCharsFromText(rawText);
                    if (!isNaN(mesIdNum) && mesIdNum >= 0) {
                        mesCharsCache.set(mesIdNum, new Set(msgChars.map(c => c.name)));
                    }
                    msgChars.forEach(c => {
                        add(c.name, c.tag);
                        if (!isNaN(mesIdNum) && mesIdNum >= 0) {
                            touchCharacterPresence(c.name, mesIdNum);
                        }
                    });
                }
            });
        }
        // 加上在场已绑定的角色；处于「历史绑定」中的隐藏角色不展示
        const voiceMap = getVoiceMap();
        const archivedMap = getCharArchivedMap();
        Object.keys(voiceMap).forEach(k => {
            if (!archivedMap[k]) add(k, '');
        });
        return Array.from(characters, ([name, tag]) => ({ name, tag }))
            .sort((a, b) => a.name.localeCompare(b.name));
    }

    /** 仅提取当前聊天窗口内出场且未归档的角色（不混入全局 voiceMap 里其他聊天的角色） */
    function _getActiveChatCharacters() {
        const characters = new Map();
        const archivedForFilter = getCharArchivedMap();
        const add = (name, tag) => {
            const n = String(name || '').trim();
            if (!n || archivedForFilter[n]) return;
            const t = String(tag || '').trim();
            if (!characters.has(n)) characters.set(n, t);
            else if (!characters.get(n) && t) characters.set(n, t);
        };
        const ctx = getContext();
        if (ctx?.groupId) {
            const group = ctx.groups?.find(g => g.id === ctx.groupId);
            if (group?.members) {
                for (const member of group.members) {
                    const character = ctx.characters?.find(char => char.avatar === member);
                    if (character?.name) add(character.name, '');
                }
            }
        } else {
            const chatArray = ctx?.chat || [];
            document.querySelectorAll('.mes[is_user="false"]').forEach(msgEl => {
                const mesIdAttr = msgEl.getAttribute('mesid') || msgEl.dataset?.mesid || msgEl.getAttribute('data-mesid');
                let rawText = '';
                const mesIdNum = Number(mesIdAttr);
                if (!isNaN(mesIdNum) && chatArray[mesIdNum]) {
                    rawText = chatArray[mesIdNum].mes || '';
                } else {
                    const mesText = msgEl.querySelector('.mes_text');
                    if (mesText) rawText = mesText.innerText || '';
                }
                if (rawText) {
                    extractCharsFromText(rawText).forEach(c => add(c.name, c.tag));
                }
            });
        }
        return Array.from(characters, ([name, tag]) => ({ name, tag }))
            .sort((a, b) => a.name.localeCompare(b.name));
    }

    // ==================== TTS接口与缓存流程 ====================
    /**
     * 推理与缓存核心函数
     * 作用域重构：
     * 1. 自定义正则：全局生效，作为后处理第一步
     * 2. 听书模式：若未启用自定义正则，则执行内置硬过滤
     * 3. GAL/RP模式：不执行内置硬过滤，仅清理空白
     */
    function createTtsCancelError(reason = 'cancelled') {
        const err = new Error(reason);
        err.name = 'TtsCancelledError';
        err.isTtsCancelled = true;
        return err;
    }

    function isTtsCancelError(err) {
        return !!(err && (err.isTtsCancelled || err.name === 'TtsCancelledError'));
    }

    const ttsGenQueue = (() => {
        const highQueue = []; // 点单句 / 重新生成（高优先级插队）
        const lowQueue = [];  // 楼层批量 / 自动推理（低优先级后台任务）
        let running = false;
        let activeJob = null;

        async function drain() {
            if (running) return;
            running = true;
            try {
                while (highQueue.length || lowQueue.length) {
                    const job = highQueue.length ? highQueue.shift() : lowQueue.shift();
                    if (job.controller.signal.aborted) {
                        job.resolve(null);
                        continue;
                    }
                    activeJob = job;
                    try {
                        const res = await job.fn(job.controller.signal);
                        job.resolve(res);
                    } catch (err) {
                        if (job.controller.signal.aborted || isTtsCancelError(err)) {
                            job.resolve(null);
                        } else {
                            job.reject(err);
                        }
                    } finally {
                        if (activeJob === job) activeJob = null;
                    }
                }
            } finally {
                running = false;
            }
        }

        function cancelLow({ mesId = null, abortRunning = true } = {}) {
            const targetMesId = mesId != null ? String(mesId) : null;
            for (let i = lowQueue.length - 1; i >= 0; i--) {
                const job = lowQueue[i];
                if (targetMesId !== null && String(job.meta?.mesId ?? '') !== targetMesId) continue;
                lowQueue.splice(i, 1);
                try { job.controller.abort(createTtsCancelError('cancelled_in_queue')); } catch (e) { }
                job.resolve(null);
            }
            if (abortRunning && activeJob && activeJob.priority === 'low') {
                if (targetMesId === null || String(activeJob.meta?.mesId ?? '') === targetMesId) {
                    try { activeJob.controller.abort(createTtsCancelError('cancelled_running')); } catch (e) { }
                }
            }
        }

        function enqueue(fn, priority = 'low', meta = {}) {
            return new Promise((resolve, reject) => {
                const job = { fn, priority, meta, controller: new AbortController(), resolve, reject };
                if (priority === 'high') {
                    highQueue.push(job);
                } else {
                    lowQueue.push(job);
                }
                drain();
            });
        }

        return { enqueue, cancelLow };
    })();

    async function ensureAudioRecord({ text, character, voice, allowFetch = true, emotion = null, forceRegen = false, priority = 'low', mesId = null }) {
        if (!text?.trim()) return null;
        const settings = getSettings();
        const originalText = text;
        let processedText = text;

        // 1. 全局自定义正则过滤（所有模式生效）
        if (settings.regexFilter?.enabled && settings.regexFilter?.pattern) {
            try {
                const userRegex = new RegExp(settings.regexFilter.pattern, 'gm');
                const beforeUser = processedText;
                processedText = processedText.replace(userRegex, '');
                console.log('[MoonVoice] 用户正则过滤:', beforeUser, '->', processedText);
            } catch (e) {
                console.warn('[MoonVoice] 用户正则错误:', e);
            }
        }

        // 2. 听书模式内置硬过滤（若用户启用了自定义正则，则跳过内置硬过滤）
        if (settings.parsingMode === 'audiobook' && !(settings.regexFilter?.enabled)) {
            console.log('[MoonVoice] ===== 听书模式内置硬过滤开始 =====');
            console.log('[MoonVoice] 原始文本:', JSON.stringify(originalText));
            // 2.1 保护加粗内容（用占位符）
            const boldMap = new Map();
            let boldIndex = 0;
            processedText = processedText.replace(/\*\*([^*]+)\*\*/g, (match, content) => {
                const placeholder = `{{BOLD:${boldIndex}}}`;
                boldMap.set(placeholder, content);
                boldIndex++;
                console.log(`[MoonVoice] 加粗保护: ${match} ->${placeholder}`);
                return placeholder;
            });

            // 2.2 处理超链接（保留文字，删除链接部分，替换成空格避免粘连）
            processedText = processedText.replace(/\[([^\]]+)\]\([^\)]+\)/g, ' ');

            // 2.3 定义需要删除的整个格式（包括内部文字）
            const patterns = [
                { regex: /```[\s\S]*?```/g, name: '多行代码块' },
                { regex: /`[^`]*`/g, name: '行内代码' },
                { regex: /:[a-z_]+:/g, name: 'Emoji短代码' },
                { regex: /^[\-\+]\s+/gm, name: '列表符号' },
                { regex: /\*[^*]+\*/g, name: '*斜体*' },
                { regex: /[（(][^）)]*[）)]/g, name: '括号内容' },
                { regex: /<[^>]+>[\s\S]*?<\/[^>]+>/g, name: 'HTML/XML块' },
                { regex: /<[^>]+\/>/g, name: '自闭合标签' },
                { regex: /^#{1,6}\s+/gm, name: 'Markdown标题标记' },
                { regex: /[.#]?[a-zA-Z_-][a-zA-Z0-9_-]*\s*\{[^}]*\}/g, name: 'CSS块' },
                { regex: /https?:\/\/[^\s]+/g, name: 'URL' },
                { regex: /www\.[^\s]+/g, name: 'www链接' },
                { regex: /[\w\.-]+@[\w\.-]+\.\w+/g, name: '邮箱' },
                { regex: /ISBN[:\s]*[\d\-X]+/gi, name: 'ISBN' },
                { regex: /\[\d+\]/g, name: '方括号脚注' },
                { regex: /\(\d+\)/g, name: '圆括号脚注' },
                { regex: /(?<=[\u4e00-\u9fa5])\s*\/\s*(?=[\u4e00-\u9fa5])/g, name: '中文间斜杠' }
            ];
            patterns.forEach(({ regex, name }) => {
                const before = processedText;
                processedText = processedText.replace(regex, '');
                if (before !== processedText) {
                    console.log(`[MoonVoice] 删除${name}:${regex.source} -> 剩余: ${JSON.stringify(processedText)}`);
                }
            });

            // 2.4 还原加粗内容（先还原，再删符号，确保加粗内的引号/括号也被清理）
            boldMap.forEach((content, placeholder) => {
                processedText = processedText.split(placeholder).join(content);
            });
            console.log('[MoonVoice] 加粗还原完成');

            // 2.5 替换破折号为逗号
            processedText = processedText.replace(/—+/g, '，');

            // 2.6 仅删除特定标点符号，保留内部文字
            const symbolOnlyRegex = /["“”‘’「」『』\[\]【】{}|]/g;
            processedText = processedText.replace(symbolOnlyRegex, '');

            // 2.7 清理多余空白，并消除中文之间的空格，保留换行符以供后续分段使用
            processedText = processedText
                .replace(/[ \t]+/g, ' ')          // 合并水平空白
                .replace(/([\u4e00-\u9fa5，。！？、；：])\s+(?=[\u4e00-\u9fa5，。！？、；：])/g, '$1') // 去除中文及中文标点之间的空格
                .replace(/\n{2,}/g, '\n')          // 合并多余换行
                .trim();
            console.log('[MoonVoice] 过滤后文本:', JSON.stringify(processedText));
            console.log('[MoonVoice] ===== 文本处理结束 =====');
        } else {
            // GAL/RP 模式：只清理水平空白，保留格式符号和换行结构
            processedText = processedText.replace(/[ \t]+/g, ' ').trim();
        }

        text = processedText;

        // 缓存和 API 逻辑
        const normVoice = ensureWavSuffix(voice || settings.defaultVoice);
        const speed = parseFloat(settings.speed || 1.0) || 1.0;
        const volume = parseFloat(settings.volume || 1.0) || 1.0;
        const voiceFp = await fetchVoiceTranscript(normVoice, { allowNetwork: allowFetch });
        const hash = await generateHash(character || 'Unknown', normVoice, text, speed, volume, emotion, voiceFp);

        if (!forceRegen) {
            try {
                const cached = await AudioStorage.getAudio(hash);
                if (cached && cached.blob) {
                    return { hash, blob: cached.blob, character, text, voice: normVoice, speed, volume, isCached: true };
                }
                const recentlyOffline = voiceTranscriptOfflineTs > 0 && (Date.now() - voiceTranscriptOfflineTs < 10000);
                if (recentlyOffline) {
                    const fallbackRec = await findOfflineFallbackAudio(character, text, normVoice);
                    if (fallbackRec && fallbackRec.blob) {
                        return fallbackRec;
                    }
                }
            } catch (e) { console.warn('[MoonVoice] 读取缓存失败:', e); }
        }

        if (!allowFetch) {
            if (!forceRegen) {
                return await findOfflineFallbackAudio(character, text, normVoice);
            }
            return null;
        }

        // Breeze sidecar 契约：emotion 即大模型给出的自然语言情感描述，
        // 直接作为 instruction 透传。缺省时由 sidecar 回退到该音色的默认指令。
        const payload = {
            text: text,
            prompt_audio: normVoice,
        };
        if (emotion && String(emotion).trim()) {
            payload.instruction = String(emotion).trim();
        }
        if (forceRegen) {
            let seed = Math.floor(Math.random() * 2147483647) + 1;
            if (seed === 42) seed = 43;
            payload.seed = seed;
            console.log(`[MoonVoice] 单句重新生成: seed=${seed}, text=${JSON.stringify(text)}`);
        }

        return await ttsGenQueue.enqueue(async (signal) => {
            if (signal?.aborted) return null;
            try {
                const res = await fetchWithTimeout(settings.apiUrl, {
                    method: 'POST',
                    mode: 'cors',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload),
                    signal,
                });
                if (signal?.aborted) return null;
                if (!res.ok) {
                    const errText = await res.text().catch(() => '');
                    throw new Error(`HTTP ${res.status}${errText ? ' ' + errText : ''}`);
                }
                const blob = await res.blob();
                if (signal?.aborted) return null;
                const record = { hash, blob, character, text, voice: normVoice, speed, volume, timestamp: Date.now(), isCached: false };
                AudioStorage.saveAudio(record).catch(e => { console.warn('[MoonVoice] 保存缓存失败:', e); });
                return record;
            } catch (e) {
                if (signal?.aborted || isTtsCancelError(e)) {
                    return null;
                }
                console.error('[MoonVoice] TTS API Error:', e);
                if (e && (e.name === 'AbortError' || e.name === 'TimeoutError')) {
                    if (!forceRegen) {
                        const fallbackRec = await findOfflineFallbackAudio(character, text, normVoice);
                        if (fallbackRec && fallbackRec.blob) {
                            console.log('[MoonVoice] 后端连接超时，已命中本地兜底音频缓存:', text.slice(0, 20));
                            return fallbackRec;
                        }
                    }
                    throw new Error('生成超时，后端可能仍在处理上一条语音，请稍后重试');
                }
                if (e instanceof TypeError || (e.message && (e.message.includes('Failed to fetch') || e.message.includes('NetworkError')))) {
                    if (!forceRegen) {
                        const fallbackRec = await findOfflineFallbackAudio(character, text, normVoice);
                        if (fallbackRec && fallbackRec.blob) {
                            console.log('[MoonVoice] 后端离线，已命中本地兜底音频缓存:', text.slice(0, 20));
                            return fallbackRec;
                        }
                    }
                    if (forceRegen) {
                        throw new Error('后端离线或无法连接，无法重新生成语音');
                    }
                    console.warn('后端离线，仅使用本地缓存');
                    return null;
                }
                throw e;
            }
        }, priority, { mesId, character });
    }

    async function playSingleLine(text, voiceFile, character, context) {
        if (!text?.trim()) return;
        const ctx = context || {};
        const allowFetch = ctx.autoInfer === false ? false : true;
        const emotion = ctx.emotion || null;
        const scene = ctx.scene || null;
        let msg = ctx.msg || null;
        const encT = ctx.encT || utf8ToBase64(text);
        const encC = ctx.encC || utf8ToBase64(character || '');

        // 始终优先读取角色最新绑定的音色，避免正文按钮 data-v 残留旧音色快照
        let finalVoice = resolveLiveVoiceForCharacter(character, voiceFile, ctx.voiceTag);

        const forceRegen = Boolean(ctx.forceRegen);
        const mesId = ctx.mesId || (msg ? getMessageId(msg) : null);
        if (!forceRegen && mesId && audioCache[mesId]) {
            const cleanText = text.trim();
            const recordInCache = audioCache[mesId].find(r =>
                r.text === cleanText && (!r.voice || ensureWavSuffix(r.voice) === finalVoice)
            );
            if (recordInCache && recordInCache.blobUrl) {
                playAudioFromRecord({ blobUrl: recordInCache.blobUrl, msg, encT, encC, character, text: cleanText, volume: ctx.volume, scene, emotion });
                return;
            }
        }

        let record;
        setLineGenerating(msg, encT, encC, true);
        try {
            record = await ensureAudioRecord({ text, character, voice: finalVoice, allowFetch, emotion, forceRegen, priority: 'high', mesId });
            if (!record) return;
            markLineRegenReady(msg, encT, encC);
        } catch (e) {
            if (!isTtsCancelError(e) && window.toastr) window.toastr.error('TTS失败: ' + e.message);
            return;
        } finally {
            setLineGenerating(msg, encT, encC, false);
        }
        const url = URL.createObjectURL(record.blob);
        let shouldRevoke = true;
        if (forceRegen && mesId && Array.isArray(audioCache[mesId])) {
            const cleanText = text.trim();
            const recordInCache = audioCache[mesId].find(r => r.hash === record.hash || r.text === cleanText);
            if (recordInCache) {
                if (typeof currentPlayback.stop === 'function') {
                    currentPlayback.stop();
                }
                if (recordInCache.blobUrl && recordInCache.blobUrl !== url) {
                    try { URL.revokeObjectURL(recordInCache.blobUrl); } catch (e) { }
                }
                recordInCache.blobUrl = url;
                recordInCache.hash = record.hash;
                recordInCache.voice = record.voice;
                shouldRevoke = false;
            }
        }
        playAudioFromRecord({ blobUrl: url, msg, encT, encC, character, text, volume: record.volume, shouldRevoke, scene, emotion });
    }

    function isNarratorSpeaker(character) {
        const c = String(character || '').trim().toLowerCase();
        return !c || c === 'narrator' || c === '旁白';
    }

    async function playAudioFromRecord({ blobUrl, msg, encT, encC, character, text, volume, shouldRevoke = false, scene = null, emotion = null }) {
        const audio = new Audio(blobUrl);
        const settings = getSettings();
        let vol = isNaN(volume) ? (settings.volume || 1.0) : volume;
        vol = Math.max(0, Math.min(1.0, vol));// 强制限制在 0 ~ 1.0 之间，防止 HTMLMediaElement 报错
        audio.volume = vol;
        routeMediaElement(audio);
        if (msg) { clearPlayingInMessage(msg); setLinePlayingByEncoded(msg, encT, encC, true); }
        if (typeof currentPlayback.stop === 'function') {
            currentPlayback.stop(); // 中断旧播放：暂停、清事件、释放其临时 blobUrl（如有）
        } else if (currentPlayback.audio) {
            try {
                currentPlayback.audio.pause();
            } catch (e) {
            }
        }
        if (currentPlayback.msg && currentPlayback.msg !== msg) {
            clearPlayingInMessage(currentPlayback.msg); // 清除旧消息上残留的播放高亮
        }
        currentPlayback = { audio, msg, mesId: msg ? getMessageId(msg) : null, blobUrl, shouldRevoke, index: -1, playlist: null, totalDuration: 0, controller: null, stop: function () { if (this.audio) { try { this.audio.pause(); this.audio.onended = null; this.audio.onerror = null; } catch (e) { } } if (this.shouldRevoke && this.blobUrl) { try { URL.revokeObjectURL(this.blobUrl); } catch (e) { } } this.audio = null; } };

        clearScrollVfxTimer();
        attachBottomProgress(audio);
        attachDialogueMarquee(audio, msg, encT, encC);
        SceneVfx.attachAudio(audio, 'voice');
        AmbientPlayer.playScene(scene || null, { emotion, text, isNarrator: isNarratorSpeaker(character) });
        TextVfx.scheduleForPlayback(audio, { text, emotion, scene, ambientScene: AmbientPlayer.getActiveNames() });
        const cleanup = () => {
            if (shouldRevoke) URL.revokeObjectURL(blobUrl);
            if (msg) { setLinePlayingByEncoded(msg, encT, encC, false); }
            AmbientPlayer.stop();
        };
        audio.onended = () => {
            markLineRegenReady(msg, encT, encC);
            cleanup();
        };
        audio.onerror = cleanup;
        try {
            await audio.play();
        } catch (e) {
            cleanup();
            console.error('[MoonVoice] 音频播放失败:', e);
            if (e.name === 'NotAllowedError') {
                if (window.toastr) window.toastr.warning('浏览器已拦截自动播放，请先点击页面任意处，或手动点击播放按钮');
            } else {
                if (window.toastr) window.toastr.error('播放失败: ' + e.message);
            }
        }
    }

    async function playTTS(text, voiceFile) { return playSingleLine(text, voiceFile, '', {}); }

    // ==================== 音声克隆 ====================
    async function cloneVoice(characterName, base64Audio, originalFileName) {
        const settings = getSettings();
        console.log(`[MoonVoice] Clone: ${characterName}, base64 len=${base64Audio.length}`);
        try {
            const byteString = atob(base64Audio);
            const ab = new ArrayBuffer(byteString.length);
            const ia = new Uint8Array(ab);
            for (let i = 0; i < byteString.length; i++) ia[i] = byteString.charCodeAt(i);
            const blob = new Blob([ab], { type: 'audio/wav' });
            const uploadFileName = originalFileName || (characterName + '.wav');
            const formData = new FormData();
            formData.append('file', blob, uploadFileName);
            const baseUrl = (settings.cloningUrl || 'http://127.0.0.1:7881/api/v1/breezetts2_cloning').replace(/\/api\/v1\/breezetts2_cloning.*$/ , '').replace(/\/+$/, '');
            const uploadUrl = baseUrl + '/api/v1/upload';
            console.log(`[MoonVoice] Uploading to: ${uploadUrl}, filename:${uploadFileName}`);
            const res = await fetchWithTimeout(uploadUrl, { method: 'POST', mode: 'cors', body: formData });
            const text = await res.text();
            if (!res.ok) { if (window.toastr) window.toastr.error(`上传失败 HTTP ${res.status}:${text}`); return null; }
            const data = JSON.parse(text);
            const id = data.filename || data.id || data.voice_id || data.name;
            if (id) { if (window.toastr) window.toastr.success(`参考音频上传成功: ${id}`); return id; }
            return null;
        } catch (e) {
            console.error('[MoonVoice] 克隆失败:', e);
            if (window.toastr) window.toastr.error('上传失败: ' + e.message);
            return null;
        }
    }

    function getCharacterFirstAppearanceMap() {
        const result = {};
        const ctx = getContext();
        const chatArray = ctx?.chat || [];
        const charNames = (getMergedCharacterList() || []).map(e => e.name).filter(Boolean);
        if (!charNames.length) return result;
        const remaining = new Set(charNames);

        for (const msg of chatArray) {
            if (!msg || !msg.mes || msg.is_system || remaining.size === 0) continue;
            const cleaned = String(msg.mes)
                .replace(/<(horae|memory|summary|status|details)>[\s\S]*?<\/\1>/gi, '')
                .replace(/\[[^\]]*\]/g, '');
            const lines = String(msg.mes).split(/\r?\n/);
            for (const rawLine of lines) {
                const line = rawLine.trim();
                if (!line || /^<(horae|memory|summary|status|details)>/i.test(line)) continue;
                const parsed = parseVNLine(line);
                if (parsed?.character && remaining.has(parsed.character)) {
                    const snippet = (parsed.dialogue || parsed.text || line).replace(/\s+/g, ' ').trim();
                    if (snippet) {
                        result[parsed.character] = snippet.slice(0, 120);
                        remaining.delete(parsed.character);
                        continue;
                    }
                }
            }
            if (remaining.size > 0) {
                for (const name of [...remaining]) {
                    if (cleaned.includes(name)) {
                        const hitLine = cleaned.split(/\r?\n/).find(l => l.includes(name)) || '';
                        const snippet = hitLine.replace(/\s+/g, ' ').trim();
                        if (snippet) {
                            result[name] = snippet.slice(0, 120);
                            remaining.delete(name);
                        }
                    }
                }
            }
        }
        return result;
    }

    // ==================== 配音配置面板 ====================
    function showConfigPopup() {
        const cardId = getCardId();
        const cardName = getCardName();
        const settings = getSettings();
        const voiceMap = getVoiceMap();
        const voiceSourceMap = getVoiceSourceMap();

        const updateDuplicateWarning = () => {
            const dupEl = document.getElementById('breezetts2-dup-warning');
            if (!dupEl) return;
            const byVoice = {};
            const characters = getMergedCharacterList();
            const seenChars = new Set();
            characters.forEach(e => { if (e?.name) seenChars.add(e.name); });
            Object.keys(voiceMap).forEach(k => { if (k) seenChars.add(k); });
            seenChars.forEach(ch => {
                const v = (voiceMap[ch] || '').trim();
                if (!v) return;
                if (!byVoice[v]) byVoice[v] = [];
                byVoice[v].push(ch);
            });
            const dups = Object.entries(byVoice).filter(([, chars]) => chars.length >= 2);
            if (!dups.length) {
                dupEl.style.display = 'none';
                dupEl.innerHTML = '';
                return;
            }
            dupEl.innerHTML = dups.map(([voice, chars]) =>
                `<div class="breezetts2-dup-item">⚠️ <b>${escapeHtmlAttrText(chars.join('-'))}</b> 配音重复 <span class="breezetts2-dup-voice">(${escapeHtmlAttrText(voice)})</span></div>`
            ).join('');
            dupEl.style.display = 'block';
        };

        const renderListResults = () => {
            const characters = getMergedCharacterList();
            const profiles = collectChatCharacterProfiles();
            if (settings.npcAutoVoice !== false && (npcVoicePool || []).length) {
                characters.forEach(entry => {
                    if (!voiceMap[entry.name]) {
                        resolveNpcVoice(entry.name, entry.tag, { commit: true, profiles });
                    }
                });
            }
            const container = document.getElementById('breezetts2-char-list-container');
            if (!container) return;
            let rowsHtml = characters.length === 0 ? '<div class="breezetts2-empty">未检测到角色 [角色|...]|「对话」</div>' : characters.map(entry => {
                const char = entry.name;
                const voice = voiceMap[char] || '';
                const isAutoBound = !!voice && voiceSourceMap[char] === 'auto';
                const charColor = resolveCharColor(char);
                const previewHint = voice ? '加载逐字稿中...' : '未绑定音色';
                const kaomojiOn = isCharKaomojiEnabled(char);
                return `
                <div class="breezetts2-char-row breezetts2-char-card" data-char="${char}">
                    <div class="breezetts2-char-main">
                        <button type="button" class="breezetts2-char-color-btn" data-char="${char}" style="--char-color: ${charColor};" title="修改角色名牌颜色"></button>
                        <div class="breezetts2-char-name" title="${char}">${char}</div>
                        <select class="breezetts2-voice-select text_pole" data-char="${char}">
                            <option value="">-- 加载中... --</option>
                        </select>
                        ${isAutoBound ? `<span class="breezetts2-auto-badge" data-char="${char}" title="系统按记忆/标签自动匹配；手动切换音色即锁定为手动">自动</span>` : `<span class="breezetts2-auto-badge" data-char="${char}" style="display:none;">自动</span>`}
                        <input type="hidden" class="breezetts2-voice-input" data-char="${char}" value="${voice}">
                        <div class="breezetts2-del-btn" data-char="${char}" title="删除配置"><i class="fa-solid fa-trash-can"></i></div>
                    </div>
                    <div class="breezetts2-char-sub">
                        <button type="button" class="breezetts2-preview-voice" data-char="${char}" title="试听参考音频"${voice ? '' : ' disabled'}><i class="fa-solid fa-circle-play"></i></button>
                        <div class="breezetts2-transcript-preview" data-char="${char}" title="${previewHint}">${previewHint}</div>
                        <button type="button" class="breezetts2-char-kaomoji-btn${kaomojiOn ? ' active' : ''}" data-char="${char}" title="${kaomojiOn ? '点击隐藏该角色颜文字' : '点击显示该角色颜文字'}"><i class="fa-regular fa-face-smile"></i></button>
                        <button type="button" class="breezetts2-transcript-toggle" data-char="${char}" title="编辑逐字稿"><i class="fa-solid fa-pen"></i></button>
                    </div>
                    <div class="breezetts2-transcript-drawer" data-char="${char}" style="display:none;">
                        <textarea class="breezetts2-voice-text text_pole" data-char="${char}" rows="2" placeholder="先选择参考音频"></textarea>
                        <div class="breezetts2-transcript-hint">修改后点击空白处自动保存到后端</div>
                    </div>
                </div>
            `}).join('');
            container.innerHTML = rowsHtml;
            requestAnimationFrame(() => {
                container.querySelectorAll('.breezetts2-char-name').forEach(el => {
                    el.classList.toggle('is-overflow', el.scrollWidth > el.clientWidth + 1);
                });
            });
            bindRowEvents(container);
            updateDuplicateWarning();
        };

        const modal = document.createElement('div');
        modal.id = 'breezetts2-modal';
        modal.className = 'breezetts2-modal-overlay';
        modal.innerHTML = `
            <div class="breezetts2-modal-box">
                <div class="breezetts2-popup-header breezetts2-popup-header-flex">
                    <h3>🎙️ 配音配置 · ${cardName}</h3>
                    <div class="breezetts2-header-actions">
                        <button type="button" class="menu_button" id="breezetts2-import" title="导入全部配置"><i class="fa-solid fa-file-import"></i> 导入</button>
                        <button type="button" class="menu_button" id="breezetts2-export" title="导出全部配置"><i class="fa-solid fa-file-export"></i> 导出</button>
                    </div>
                </div>
                <div class="breezetts2-add-container">
                    <input type="text" id="breezetts2-new-char" class="text_pole" placeholder="输入新角色名">
                    <button class="menu_button" id="breezetts2-add-btn"><i class="fa-solid fa-plus"></i> 添加</button>
                </div>
                <div class="breezetts2-dup-warning" id="breezetts2-dup-warning" style="display:none;"></div>
                <details class="breezetts2-collapse breezetts2-popup-advanced">
                    <summary>⚙️ 预设与 NPC 自动分配设置</summary>
                    <div class="breezetts2-collapse-body">
                        <div class="breezetts2-preset-bar-popup">
                            <select id="breezetts2-popup-preset-select" class="text_pole"></select>
                            <input type="text" id="breezetts2-popup-preset-name" class="text_pole" placeholder="预设名称">
                            <div id="breezetts2-popup-preset-save" class="menu_button" title="保存/新建预设"><i class="fa-solid fa-floppy-disk"></i></div>
                            <div id="breezetts2-popup-preset-delete" class="menu_button" title="删除预设"><i class="fa-solid fa-trash-can"></i></div>
                        </div>
                        <div class="breezetts2-npc-bar">
                            <label class="breezetts2-npc-auto">
                                <input type="checkbox" id="breezetts2-npc-auto"${settings.npcAutoVoice !== false ? ' checked' : ''}>
                                未绑定角色自动分配音色
                            </label>
                            <input type="text" id="breezetts2-npc-pool" class="text_pole"
                                placeholder="NPC 音色池（留空 = 音色库全部已配逐字稿的音色，逗号分隔）"
                                value="${(Array.isArray(settings.npcVoicePool) ? settings.npcVoicePool : []).join(',')}">
                        </div>
                    </div>
                </details>
                <div class="breezetts2-char-list" id="breezetts2-char-list-container"></div>
                <div class="breezetts2-popup-footer">
                    <button class="menu_button" id="breezetts2-cancel">取消</button>
                    <button class="menu_button menu_button_icon" id="breezetts2-save">保存</button>
                </div>
            </div>
        `;
        document.body.appendChild(modal);
        renderListResults();

        const populatePopupPresetUI = () => {
            const root = getRootSettings();
            const selectEl = modal.querySelector('#breezetts2-popup-preset-select');
            const nameEl = modal.querySelector('#breezetts2-popup-preset-name');
            if (!selectEl || !nameEl) return;
            selectEl.innerHTML = Object.keys(root.presets).map(name => `<option value="${name}"${name === root.selected_preset ? ' selected' : ''}>${name}</option>`).join('');
            nameEl.value = root.selected_preset;
        };
        populatePopupPresetUI();

        const popupPresetSelect = modal.querySelector('#breezetts2-popup-preset-select');
        if (popupPresetSelect) { popupPresetSelect.onchange = () => { switchPreset(popupPresetSelect.value); }; }
        const popupPresetSave = modal.querySelector('#breezetts2-popup-preset-save');
        if (popupPresetSave) {
            popupPresetSave.onclick = () => {
                const root = getRootSettings();
                const nameEl = modal.querySelector('#breezetts2-popup-preset-name');
                const name = (nameEl?.value || '').trim();
                if (!name) { if (window.toastr) window.toastr.warning('请输入预设名称'); return; }
                root.presets[name] = JSON.parse(JSON.stringify(getSettings()));
                root.selected_preset = name;
                saveSettings();
                populatePopupPresetUI();
                if (window.toastr) window.toastr.success(`预设 "${name}" 已保存`);
            };
        }
        const popupPresetDel = modal.querySelector('#breezetts2-popup-preset-delete');
        if (popupPresetDel) {
            popupPresetDel.onclick = () => {
                const root = getRootSettings();
                const keys = Object.keys(root.presets);
                if (keys.length <= 1) { if (window.toastr) window.toastr.warning('至少需要保留一个预设'); return; }
                const current = root.selected_preset;
                if (!confirm(`确定要删除预设 "${current}" 吗？`)) return;
                delete root.presets[current];
                switchPreset(Object.keys(root.presets)[0]);
                if (window.toastr) window.toastr.success(`已删除预设 "${current}"`);
            };
        }

        modal.onclick = e => { if (e.target === modal) modal.remove(); };
        modal.querySelector('#breezetts2-cancel').onclick = () => modal.remove();

        const addBtn = modal.querySelector('#breezetts2-add-btn');
        const addInput = modal.querySelector('#breezetts2-new-char');
        const doAdd = () => {
            const name = addInput.value.trim();
            if (name) { if (!voiceMap[name]) { voiceMap[name] = ""; } saveSettings(); addInput.value = ''; renderListResults(); }
        };
        const npcAutoEl = modal.querySelector('#breezetts2-npc-auto');
        if (npcAutoEl) npcAutoEl.onchange = () => {
            getSettings().npcAutoVoice = npcAutoEl.checked;
            saveSettings();
            renderListResults();   // 立即刷新行内的“自动分配”提示
        };
        const npcPoolEl = modal.querySelector('#breezetts2-npc-pool');
        if (npcPoolEl) npcPoolEl.onchange = () => {
            getSettings().npcVoicePool = npcPoolEl.value.split(',').map(s => s.trim()).filter(Boolean);
            saveSettings();
            renderListResults();
        };
        refreshNpcVoicePool().then(() => renderListResults());

        addBtn.onclick = doAdd;
        addInput.onkeydown = (e) => { if (e.key === 'Enter') doAdd(); };

        modal.querySelector('#breezetts2-save').onclick = () => {
            const changedChars = [];
            modal.querySelectorAll('.breezetts2-voice-input').forEach(input => {
                const char = input.dataset.char;
                let val = input.value.trim();
                const nextVal = val ? ensureWavSuffix(val) : "";
                if ((voiceMap[char] || '') !== nextVal) {
                    changedChars.push({ char, val: nextVal });
                }
                voiceMap[char] = nextVal;
            });
            saveSettings();
            changedChars.forEach(({ char, val }) => onCharacterVoiceChanged(char, val));
            if (window.toastr) window.toastr.success('已保存');
            modal.remove();
            refreshAllMessages();
        };

        modal.querySelector('#breezetts2-export').onclick = () => {
            const allData = JSON.parse(JSON.stringify(settings.voiceMap));
            const json = JSON.stringify(allData, null, 2);
            const blob = new Blob([json], { type: 'application/json' });
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = `${getCardName()}_配音配置.json`;
            a.click();
            if (window.toastr) window.toastr.success('已导出全部配置');
        };

        modal.querySelector('#breezetts2-import').onclick = () => {
            const input = document.createElement('input');
            input.type = 'file'; input.accept = '.json';
            input.onchange = async () => {
                const file = input.files[0];
                if (!file) return;
                try {
                    const data = JSON.parse(await file.text());
                    Object.entries(data).forEach(([cid, charMap]) => {
                        if (!settings.voiceMap[cid]) settings.voiceMap[cid] = {};
                        Object.assign(settings.voiceMap[cid], charMap);
                    });
                    saveSettings();
                    if (window.toastr) window.toastr.success('已导入');
                    modal.remove();
                    showConfigPopup();
                } catch (e) { if (window.toastr) window.toastr.error('导入失败'); }
            };
            input.click();
        };

        function bindRowEvents(container) {
            const charColorMap = getCharColorMap();
            const closeColorPopover = () => {
                document.querySelectorAll('.breezetts2-color-popover').forEach(p => p.remove());
            };
            container.querySelectorAll('.breezetts2-char-color-btn').forEach(btn => {
                btn.onclick = (e) => {
                    e.stopPropagation();
                    const char = btn.dataset.char;
                    const existing = document.querySelector('.breezetts2-color-popover');
                    if (existing && existing.dataset.char === char) {
                        closeColorPopover();
                        return;
                    }
                    closeColorPopover();

                    const currentColor = resolveCharColor(char);
                    const pop = document.createElement('div');
                    pop.className = 'breezetts2-color-popover';
                    pop.dataset.char = char;
                    pop.innerHTML = `
                        <div class="breezetts2-color-grid">
                            ${CHAR_COMFORT_PALETTE.map(c => `<button type="button" class="breezetts2-color-swatch${c.toLowerCase() === currentColor.toLowerCase() ? ' active' : ''}" data-color="${c}" style="background:${c};" title="${c}"></button>`).join('')}
                        </div>
                        <div class="breezetts2-color-actions">
                            <button type="button" class="menu_button breezetts2-color-random" title="从舒适色板随机选一色">🎲 随机</button>
                            <label class="menu_button breezetts2-color-custom-wrap" title="自定义微调（自动柔化防刺眼）">
                                🎨 微调
                                <input type="color" class="breezetts2-color-custom" value="${currentColor}">
                            </label>
                        </div>
                    `;
                    document.body.appendChild(pop);

                    const rect = btn.getBoundingClientRect();
                    const popRect = pop.getBoundingClientRect();
                    const left = Math.max(8, Math.min(window.innerWidth - popRect.width - 8, rect.left));
                    const top = (rect.bottom + 6 + popRect.height <= window.innerHeight)
                        ? rect.bottom + 6
                        : Math.max(8, rect.top - popRect.height - 6);
                    pop.style.left = `${left}px`;
                    pop.style.top = `${top}px`;

                    const applyColor = (nextHex) => {
                        charColorMap[char] = nextHex;
                        btn.style.setProperty('--char-color', nextHex);
                        pop.querySelectorAll('.breezetts2-color-swatch').forEach(s => {
                            s.classList.toggle('active', s.dataset.color.toLowerCase() === nextHex.toLowerCase());
                        });
                        const customInp = pop.querySelector('.breezetts2-color-custom');
                        if (customInp) customInp.value = nextHex;
                        saveSettings();
                        refreshAllMessages();
                    };

                    pop.onclick = (ev) => ev.stopPropagation();
                    pop.querySelectorAll('.breezetts2-color-swatch').forEach(sw => {
                        sw.onclick = () => {
                            applyColor(sw.dataset.color);
                            closeColorPopover();
                        };
                    });
                    const randBtn = pop.querySelector('.breezetts2-color-random');
                    if (randBtn) {
                        randBtn.onclick = () => {
                            const cur = (charColorMap[char] || '').toLowerCase();
                            const pool = CHAR_COMFORT_PALETTE.filter(c => c.toLowerCase() !== cur);
                            const next = pool[Math.floor(Math.random() * pool.length)] || CHAR_COMFORT_PALETTE[0];
                            applyColor(next);
                        };
                    }
                    const customInput = pop.querySelector('.breezetts2-color-custom');
                    if (customInput) {
                        customInput.onchange = (ev) => {
                            const safeHex = clampComfortableHex(ev.target.value);
                            applyColor(safeHex);
                        };
                    }

                    const onDocClick = () => {
                        closeColorPopover();
                        document.removeEventListener('click', onDocClick);
                    };
                    setTimeout(() => document.addEventListener('click', onDocClick), 0);
                };
            });

            const charKaomojiMap = getCharKaomojiMap();
            container.querySelectorAll('.breezetts2-char-kaomoji-btn').forEach(btn => {
                btn.onclick = () => {
                    const char = btn.dataset.char;
                    const nextVal = !isCharKaomojiEnabled(char);
                    charKaomojiMap[char] = nextVal;
                    btn.classList.toggle('active', nextVal);
                    btn.title = nextVal ? '点击隐藏该角色颜文字' : '点击显示该角色颜文字';
                    saveSettings();
                    refreshAllMessages();
                };
            });

            container.querySelectorAll('.breezetts2-del-btn').forEach(btn => {
                btn.onclick = () => {
                    const char = btn.dataset.char;
                    if (confirm(`确定要移除角色 "${char}" 的配置吗？`)) {
                        delete voiceMap[char]; delete voiceSourceMap[char]; delete charColorMap[char]; delete charKaomojiMap[char]; saveSettings(); renderListResults(); refreshAllMessages();
                    }
                };
            });
            container.querySelectorAll('.breezetts2-voice-input').forEach(input => {
                input.onchange = () => {
                    const char = input.dataset.char;
                    const nextVal = input.value.trim();
                    voiceMap[char] = nextVal ? ensureWavSuffix(nextVal) : '';
                    const sel = container.querySelector(`.breezetts2-voice-select[data-char="${char}"]`);
                    if (sel) {
                        const opt = [...sel.options].find(o => o.value === voiceMap[char]);
                        if (opt) sel.value = opt.value;
                    }
                    saveSettings();
                    onCharacterVoiceChanged(char, voiceMap[char]);
                };
            });

            container.querySelectorAll('.breezetts2-transcript-toggle').forEach(btn => {
                btn.onclick = () => {
                    const char = btn.dataset.char;
                    const drawer = container.querySelector(`.breezetts2-transcript-drawer[data-char="${char}"]`);
                    if (!drawer) return;
                    const isOpen = drawer.style.display !== 'none';
                    drawer.style.display = isOpen ? 'none' : 'block';
                    btn.classList.toggle('active', !isOpen);
                    if (!isOpen) {
                        const ta = drawer.querySelector('.breezetts2-voice-text');
                        if (ta) ta.focus();
                    }
                };
            });

            let activePreviewAudio = null;
            let activePreviewRevoke = null;
            let activePreviewBtn = null;
            const stopPreviewAudio = () => {
                if (activePreviewAudio) {
                    try {
                        activePreviewAudio.onended = null;
                        activePreviewAudio.onerror = null;
                        activePreviewAudio.pause();
                        activePreviewAudio.removeAttribute('src');
                        activePreviewAudio.load();
                    } catch (e) { }
                    activePreviewAudio = null;
                }
                if (typeof activePreviewRevoke === 'function') {
                    try { activePreviewRevoke(); } catch (e) { }
                    activePreviewRevoke = null;
                }
                if (activePreviewBtn) {
                    activePreviewBtn.classList.remove('playing');
                    const icon = activePreviewBtn.querySelector('i');
                    if (icon) icon.className = 'fa-solid fa-circle-play';
                    activePreviewBtn = null;
                }
            };

            const settings = getSettings();
            const sidecarBase = (settings.voiceListUrl || 'http://127.0.0.1:7881/voices')
                .replace(/\/+$/, '').replace(/\/voices$/, '');

            container.querySelectorAll('.breezetts2-preview-voice').forEach(btn => {
                btn.onclick = async () => {
                    const char = btn.dataset.char;
                    const vid = voiceMap[char] || '';
                    if (!vid) return;
                    if (activePreviewBtn === btn && activePreviewAudio) {
                        stopPreviewAudio();
                        return;
                    }
                    stopPreviewAudio();
                    const encodedVid = vid.split('/').map(encodeURIComponent).join('/');
                    const audioUrl = `${sidecarBase}/voices/${encodedVid}/audio`;
                    activePreviewBtn = btn;
                    btn.classList.add('playing');
                    const icon = btn.querySelector('i');
                    if (icon) icon.className = 'fa-solid fa-circle-stop';
                    let audio = null;
                    try {
                        const res = await createAudioForUrl(audioUrl, { volume: settings.volume ?? 1.0 });
                        if (activePreviewBtn !== btn) {
                            res.revoke();
                            return;
                        }
                        audio = res.audio;
                        activePreviewAudio = audio;
                        activePreviewRevoke = res.revoke;
                    } catch (e) {
                        if (activePreviewBtn === btn) stopPreviewAudio();
                        if (window.toastr) window.toastr.error('试听失败: ' + e.message);
                        return;
                    }
                    audio.onended = stopPreviewAudio;
                    audio.onerror = () => {
                        if (activePreviewAudio !== audio) return;
                        stopPreviewAudio();
                        if (window.toastr) window.toastr.error('参考音频试听失败');
                    };
                    try {
                        await audio.play();
                    } catch (e) {
                        stopPreviewAudio();
                        if (window.toastr) window.toastr.error('试听失败: ' + e.message);
                    }
                };
            });

            const voiceListUrl = settings.voiceListUrl || 'http://127.0.0.1:7881/voices' ;
            fetchWithTimeout(voiceListUrl, { mode: 'cors' })
                .then(r => r.json())
                .then(data => {
                    const voices = Array.isArray(data) ? data : (data.voices || []);

                    // 逐字稿属于「音色」而非「角色」，以 sidecar 音色库为唯一数据源
                    const voiceRef = {};
                    voices.forEach(v => {
                        if (v && typeof v === 'object') voiceRef[v.filename || v.name] = v.ref_text || '';
                    });
                    const saveTranscript = async (voiceId, text) => {
                        try {
                            const res = await fetchWithTimeout(sidecarBase + '/voices/' + encodeURIComponent(voiceId), {
                                method: 'PUT', mode: 'cors',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ ref_text: text }),
                            });
                            if (!res.ok) throw new Error('HTTP ' + res.status);
                            if (window.toastr) window.toastr.success('逐字稿已保存：' + voiceId);
                        } catch (e) {
                            if (window.toastr) window.toastr.error('逐字稿保存失败：' + e.message);
                        }
                    };
                    const syncText = (char) => {
                        const ta = container.querySelector(`.breezetts2-voice-text[data-char="${char}"]`);
                        const previewEl = container.querySelector(`.breezetts2-transcript-preview[data-char="${char}"]`);
                        const previewBtn = container.querySelector(`.breezetts2-preview-voice[data-char="${char}"]`);
                        const toggleBtn = container.querySelector(`.breezetts2-transcript-toggle[data-char="${char}"]`);
                        const vid = voiceMap[char] || '';
                        const refText = (voiceRef[vid] || '').trim();
                        const missingTranscript = !!vid && !refText;
                        if (ta) {
                            ta.dataset.voice = vid;
                            ta.value = voiceRef[vid] || '';
                            ta.placeholder = vid
                                ? '该音色的逐字稿：Breeze 克隆必需，须与参考音频内容完全一致'
                                : '请先为该角色选择参考音频';
                            ta.classList.toggle('missing', missingTranscript);
                        }
                        if (previewBtn) {
                            previewBtn.disabled = !vid;
                        }
                        if (toggleBtn) {
                            toggleBtn.disabled = !vid;
                            toggleBtn.classList.toggle('is-missing', missingTranscript);
                        }
                        if (previewEl) {
                            if (missingTranscript) {
                                previewEl.innerHTML = '<span class="breezetts2-missing-tag">⚠️ 缺逐字稿</span>';
                                previewEl.title = '该音色尚未配置逐字稿，点击右侧编辑按钮补充';
                            } else if (vid && refText) {
                                previewEl.textContent = refText;
                                previewEl.title = refText;
                            } else if (!vid && settings.npcAutoVoice !== false) {
                                previewEl.textContent = '未绑定音色（出场时按标签自动分配）';
                                previewEl.title = previewEl.textContent;
                            } else {
                                previewEl.textContent = '未绑定音色';
                                previewEl.title = '未绑定音色';
                            }
                        }
                    };

                    container.querySelectorAll('.breezetts2-voice-text').forEach(ta => {
                        const char = ta.dataset.char;
                        syncText(char);
                        ta.onchange = async () => {
                            const vid = ta.dataset.voice || voiceMap[char] || '';
                            if (!vid) {
                                if (window.toastr) window.toastr.warning('请先为该角色选择参考音频');
                                ta.value = '';
                                return;
                            }
                            voiceRef[vid] = ta.value;
                            await saveTranscript(vid, ta.value);
                            // 同步所有使用同一音色的角色状态
                            container.querySelectorAll('.breezetts2-voice-text').forEach(otherTa => {
                                syncText(otherTa.dataset.char);
                            });
                        };
                    });

                    container.querySelectorAll('.breezetts2-voice-select').forEach(sel => {
                        const char = sel.dataset.char;
                        const currentVoice = voiceMap[char] || '';
                        sel.innerHTML = '<option value="">-- 未绑定（自动分配）--</option>' + voices.map(v => {
                            const name = typeof v === 'string' ? v : (v.filename || v.name || v);
                            const refOk = typeof v === 'object' ? !!(v.ref_text || '').trim() : true;
                            return `<option value="${name}"${name === currentVoice ? ' selected' : ''}>${name}${refOk ? '' : ' [缺逐字稿]'}</option>`;
                        }).join('') + '<option value="__manual__">✏️ 手动输入文件名...</option>';
                        if (currentVoice && !voices.some(v => (typeof v === 'string' ? v : (v.filename || v.name)) === currentVoice)) {
                            const opt = document.createElement('option');
                            opt.value = currentVoice;
                            opt.textContent = `${currentVoice} (手动)`;
                            opt.selected = true;
                            sel.insertBefore(opt, sel.lastElementChild);
                        }
                        sel.onchange = () => {
                            let val = sel.value;
                            if (val === '__manual__') {
                                const entered = prompt('输入参考音频文件名（如 voice.wav）：', voiceMap[char] || '');
                                if (entered && entered.trim()) {
                                    val = ensureWavSuffix(entered.trim());
                                    if (![...sel.options].some(o => o.value === val)) {
                                        const opt = document.createElement('option');
                                        opt.value = val;
                                        opt.textContent = `${val} (手动)`;
                                        sel.insertBefore(opt, sel.lastElementChild);
                                    }
                                    sel.value = val;
                                } else {
                                    sel.value = voiceMap[char] || '';
                                    return;
                                }
                            }
                            voiceMap[char] = val;
                            if (val) {
                                voiceSourceMap[char] = 'manual';
                            } else {
                                delete voiceSourceMap[char];
                            }
                            const autoBadge = container.querySelector(`.breezetts2-auto-badge[data-char="${char}"]`);
                            if (autoBadge) autoBadge.style.display = 'none';
                            const voiceInput = container.querySelector(`.breezetts2-voice-input[data-char="${char}"]`);
                            if (voiceInput) voiceInput.value = val;
                            syncText(char);
                            updateDuplicateWarning();
                            saveSettings();
                            onCharacterVoiceChanged(char, val);
                        };
                    });
                })
                .catch(() => {
                    container.querySelectorAll('.breezetts2-voice-select').forEach(sel => {
                        const char = sel.dataset.char;
                        const currentVoice = voiceMap[char] || '';
                        sel.innerHTML = `<option value="" disabled>⚠ 无法获取列表</option>` + (currentVoice ? `<option value="${currentVoice}" selected>${currentVoice}</option>` : '');
                    });
                });
        }
    }

    async function handleUpload(char, file, dropText, voiceInput) {
        if (dropText) { dropText.textContent = '转码并克隆中...'; dropText.className = 'breezetts2-drop-text cloning'; }
        try {
            const base64 = await convertToWav(file);
            const id = await cloneVoice(char, base64, file.name);
            if (id) {
                const finalId = ensureWavSuffix(id);
                if (dropText) { dropText.textContent = finalId; dropText.className = 'breezetts2-drop-text success'; }
                if (voiceInput) voiceInput.value = finalId;
            } else {
                if (dropText) { dropText.textContent = '失败'; dropText.className = 'breezetts2-drop-text error'; }
            }
        } catch (e) {
            if (dropText) { dropText.textContent = '错误'; dropText.className = 'breezetts2-drop-text error'; }
        }
    }

    // ==================== M消息界面注入 ====================
    function injectMessageButtons(msg) {
        if (!isPluginEnabled()) return;
        if (msg.querySelector('.breezetts2-msg-btns')) return;
        const btns = msg.querySelector('.mes_buttons');
        if (!btns) return;
        const group = document.createElement('div');
        group.className = 'breezetts2-msg-btns mes_button_row';
        const settings = getSettings();
        const ttsOn = settings.ttsEnabled !== false;
        const comfyOn = settings.comfyui?.enabled !== false;
        group.innerHTML = `
            <div class="mes_button breezetts2-play" title="播放整楼层" style="${ttsOn ? '' : 'display:none;'}">${mvIcon('speaker')}</div>
            <div class="mes_button breezetts2-infer" title="先推理后播放" style="${ttsOn ? '' : 'display:none;'}">${mvIcon('sparkle')}</div>
            <div class="mes_button breezetts2-illustrate" title="用 ComfyUI 为本楼生图" style="${comfyOn ? '' : 'display:none;'}">${mvIcon('camera')}</div>
            <div class="mes_button breezetts2-cfg" title="配置">${mvIcon('gear')}</div>
        `;
        const playBtn = group.querySelector('.breezetts2-play');
        const inferBtn = group.querySelector('.breezetts2-infer');
        const illusBtn = group.querySelector('.breezetts2-illustrate');
        if (playBtn) { playBtn.onclick = async e => { e.stopPropagation(); await preemptIllusForUserVoice(); playMessageQueue(msg, playBtn); }; }
        if (inferBtn) { inferBtn.onclick = async e => { e.stopPropagation(); await preemptIllusForUserVoice(); inferMessageAudios(msg, inferBtn); }; }
        if (illusBtn) { illusBtn.onclick = e => { e.stopPropagation(); openMsgIllustrateModal(msg); }; }
        group.querySelector('.breezetts2-cfg').onclick = e => { e.stopPropagation(); showConfigPopup(); };
        btns.appendChild(group);
    }

    function _extractMsgSceneSummary(msg) {
        const mesId = getMessageId(msg);
        const ctx = getContext();
        const chatItem = mesId ? ctx?.chat?.[parseInt(mesId, 10)] : null;
        const raw = chatItem?.mes || msg.querySelector('.mes_text')?.innerText || '';
        const chars = extractCharsFromText(raw).map(c => c.name);
        const uniqChars = [...new Set(chars)];
        // 清理方括号前导标签保留可读画面内容，供用户微调
        const cleanLines = String(raw).split('\n').map(l => l.replace(/^\[[^\]]*\](\[[^\]]*\]){0,2}/g, '').trim()).filter(Boolean);
        return {
            chars: uniqChars,
            rawText: raw,
            sceneText: cleanLines.slice(-4).join(' ').slice(0, 260),
        };
    }

    async function openMsgIllustrateModal(msg, cardCtx = null) {
        const cfg = getComfyConfig();
        if (cfg.enabled === false) {
            if (typeof toastr !== 'undefined') toastr.info('请先在月声设置中开启 ComfyUI 生图');
            return;
        }
        const sidecarOrigin = getSettings().ttsServer || 'http://127.0.0.1:7881';
        const cardId = getCardId();
        const info = cardCtx ? null : _extractMsgSceneSummary(msg);
        const overrideParsed = cardCtx ? null : parseComfyPromptOverrides(info.rawText, cfg.fidelity);

        let portraits = [];
        try {
            const pRes = await fetchCardPortraits(sidecarOrigin, cardId);
            portraits = Array.isArray(pRes?.items) ? pRes.items : [];
        } catch {}

        const existing = document.getElementById('mv-comfy-illus-modal');
        if (existing) existing.remove();

        const targetChar = cardCtx
            ? (cardCtx.charName || '')
            : (info.chars.length === 1 ? info.chars[0] : '');
        const hasTargetPortrait = Boolean(targetChar && portraits.some(p => p.char_name === targetChar));
        const defaultRefChar = hasTargetPortrait ? targetChar : '';
        const initialPrompt = cardCtx ? (cardCtx.prompt || '') : (overrideParsed.prompt || info.sceneText);
        const initialFidelity = cardCtx && Number.isFinite(cardCtx.fidelity)
            ? cardCtx.fidelity
            : (overrideParsed ? overrideParsed.fidelity : Number(cfg.fidelity ?? 0.65));

        const autoRefNote = hasTargetPortrait
            ? `已自动匹配「${escapeHtmlAttrText(defaultRefChar)}」的正常立绘（不使用声线透明抠图）`
            : (targetChar
                ? `角色「${escapeHtmlAttrText(targetChar)}」尚未绑定立绘，将自动跳过参考生图`
                : '当前为风景或无指定角色，将自动跳过参考生图');

        const portraitNameSet = new Set(portraits.map(p => p.char_name).filter(Boolean));
        const mergedCharNames = [];
        const seenChar = new Set();
        for (const p of portraits) {
            if (p.char_name && !seenChar.has(p.char_name)) {
                seenChar.add(p.char_name);
                mergedCharNames.push(p.char_name);
            }
        }
        try {
            const castList = getMergedCharacterList();
            for (const c of (Array.isArray(castList) ? castList : [])) {
                const nm = (c?.name || '').trim();
                if (nm && !seenChar.has(nm)) {
                    seenChar.add(nm);
                    mergedCharNames.push(nm);
                }
            }
        } catch {}
        const preselectChar = defaultRefChar || targetChar || (info?.chars?.[0] || '') || '';

        const charOpts = `<option value="">无参考（纯文生图 / 多人 / 风景）</option>` + mergedCharNames.map(nm => {
            const hasP = portraitNameSet.has(nm);
            const label = hasP ? `参考立绘 · ${nm}` : `${nm}（未绑立绘 · 仅同步底盘）`;
            return `<option value="${escapeHtmlAttrText(nm)}"${nm === preselectChar ? ' selected' : ''}>${escapeHtmlAttrText(label)}</option>`;
        }).join('');

        const sizeOpts = COMFY_SIZE_PRESETS.map(p =>
            `<option value="${p.id}"${p.id === (cfg.sizePreset || '768x1024') ? ' selected' : ''}>${p.label}</option>`
        ).join('');

        const activeChassisSet = new Set(getCharChassisTags(cfg, cardId, preselectChar));
        const buildChassisSectionHtml = () => {
            const groups = getChassisGroups(cfg);
            const knownTags = new Set(groups.flatMap(g => g.tags || []));
            const orphanTags = Array.from(activeChassisSet).filter(t => t && !knownTags.has(t));
            const orphanHtml = orphanTags.length ? `
                <details class="mv-chassis-group mv-chassis-group-fold" data-grp-id="__orphan__" open>
                    <summary class="mv-chassis-ghead"><span class="mv-chassis-glabel">已选（未在词库，点一下可移除）</span></summary>
                    <div class="mv-chassis-pills">${orphanTags.map(t => `<button type="button" class="mv-chassis-pill is-on" data-tag="${escapeHtmlAttrText(t)}">${escapeHtmlAttrText(t)}</button>`).join('')}</div>
                </details>
            ` : '';
            return groups.map(g => `
                <details class="mv-chassis-group mv-chassis-group-fold" data-grp-id="${escapeHtmlAttrText(g.id)}">
                    <summary class="mv-chassis-ghead"><span class="mv-chassis-glabel">${escapeHtmlAttrText(g.label)}</span></summary>
                    <div class="mv-chassis-pills">${g.tags.map(t => `<button type="button" class="mv-chassis-pill${activeChassisSet.has(t) ? ' is-on' : ''}" data-tag="${escapeHtmlAttrText(t)}">${escapeHtmlAttrText(t)}</button>`).join('')}</div>
                </details>
            `).join('') + orphanHtml;
        };

        const modal = document.createElement('div');
        modal.id = 'mv-comfy-illus-modal';
        modal.className = 'mv-comfy-modal-backdrop';
        modal.innerHTML = `
            <div class="mv-comfy-modal">
                <div class="mv-comfy-modal-head">
                    <span>ComfyUI ${cardCtx ? '当前插画微调' : '本楼插画'}（自动腾出 TTS 显存）</span>
                    <button type="button" class="mv-circle-btn" id="mv-ci-close">${mvIcon('close')}</button>
                </div>
                <div class="mv-comfy-modal-body">
                    <div class="mv-field">
                        <label>参考角色立绘（SnapRef 单角色参考）</label>
                        <select id="mv-ci-ref" class="mv-studio-select">${charOpts}</select>
                        <div class="mv-hint" style="margin-top:4px;font-size:0.76em;opacity:0.72;">${autoRefNote}</div>
                    </div>
                    <div class="mv-chassis-wrap">
                    <details class="mv-chassis-box">
                        <summary>角色底盘语料库</summary>
                        <div class="mv-chassis-body">
                            <div id="mv-ci-chassis-groups">${buildChassisSectionHtml()}</div>
                            <div class="mv-chassis-add-row">
                                <input type="text" id="mv-ci-chassis-new" class="mv-studio-input" placeholder="添加自定义底盘词（如：九尾狐、二头身、透明幽灵）">
                                <button type="button" class="mv-pill-btn mv-pill-ghost" id="mv-ci-chassis-add">+ 添加</button>
                            </div>
                            <div class="mv-chassis-opts-row">
                                <label><input type="checkbox" id="mv-ci-save-chassis" checked> 同步保存为当前参考角色的默认底盘</label>
                            </div>
                        </div>
                    </details>
                    <div class="mv-chassis-selected-bar" id="mv-ci-chassis-selected">${renderSelectedChassisBarHtml(activeChassisSet)}</div>
                    </div>
                    <div class="mv-field">
                        <label>画面 / 场景提示词（仅当前画面描述）</label>
                        <textarea id="mv-ci-prompt" class="mv-studio-textarea" rows="3">${escapeHtmlAttrText(initialPrompt)}</textarea>
                        <div class="mv-ci-age-opts">
                            <label><input type="checkbox" id="mv-ci-replace-age"${(cardCtx?.cardEl?.dataset?.replaceAge !== undefined ? cardCtx.cardEl.dataset.replaceAge === '1' : (cfg.replaceOtherCharAge !== false)) ? ' checked' : ''}> 替换非参考角色为年龄段</label>
                            <label><input type="checkbox" id="mv-ci-age-quantifier"${(cardCtx?.cardEl?.dataset?.ageQuantifier !== undefined ? cardCtx.cardEl.dataset.ageQuantifier === '1' : (cfg.ageQuantifier !== false)) ? ' checked' : ''}> 补充量词（如：一名青年）</label>
                        </div>
                        <div class="mv-prompt-preview-box" id="mv-ci-preview-box"></div>
                        ${cardCtx ? `<label style="display:flex;align-items:center;gap:6px;margin-top:4px;font-size:0.76em;opacity:0.78;"><input type="checkbox" id="mv-ci-sync-mes"> 同时更新本楼 [画面|...] 标签源码（不改小说正文与台词，不影响记忆插件）</label>` : ''}
                    </div>
                    <div class="mv-comfy-row-2">
                        <div class="mv-field">
                            <label>尺寸预设</label>
                            <select id="mv-ci-size" class="mv-studio-select">${sizeOpts}</select>
                        </div>
                        <div class="mv-field">
                            <label>随机种子</label>
                            <select id="mv-ci-seed-mode" class="mv-studio-select">
                                <option value="random"${cfg.seedMode === 'random' ? ' selected' : ''}>每次随机</option>
                                <option value="lock"${cfg.seedMode === 'lock' ? ' selected' : ''}>锁定上一个 (${cfg.lastSeed || 4242})</option>
                                <option value="fixed"${cfg.seedMode === 'fixed' ? ' selected' : ''}>指定数字</option>
                            </select>
                        </div>
                    </div>
                    <div class="mv-comfy-row-2" id="mv-ci-custom-dims" style="${(cfg.sizePreset || '768x1024') === 'custom' ? '' : 'display:none;'}">
                        <div class="mv-field"><label>宽 (16倍数)</label><input type="number" id="mv-ci-w" class="mv-studio-input" step="16" min="256" max="2048" value="${cfg.width || 768}"></div>
                        <div class="mv-field"><label>高 (16倍数)</label><input type="number" id="mv-ci-h" class="mv-studio-input" step="16" min="256" max="2048" value="${cfg.height || 1024}"></div>
                    </div>
                    <div class="mv-field" id="mv-ci-fixed-seed-row" style="${cfg.seedMode === 'fixed' ? '' : 'display:none;'}">
                        <label>固定 Seed 数值</label>
                        <input type="number" id="mv-ci-seed-num" class="mv-studio-input" value="${cfg.fixedSeed || 4242}">
                    </div>
                    <div class="mv-comfy-row-2">
                        <div class="mv-field">
                            <label>参考强度 Strength: <b id="mv-ci-str-val">${Number(cfg.strength ?? 1).toFixed(2)}</b></label>
                            <input type="range" id="mv-ci-str" min="0" max="2" step="0.05" value="${cfg.strength ?? 1}">
                        </div>
                        <div class="mv-field">
                            <label>保真度 Fidelity（换装可降到 0.5~0.75）: <b id="mv-ci-fid-val">${initialFidelity.toFixed(2)}</b></label>
                            <input type="range" id="mv-ci-fid" min="0" max="1" step="0.05" value="${initialFidelity}">
                        </div>
                    </div>
                </div>
                <div class="mv-comfy-modal-foot">
                    <button type="button" class="mv-pill-btn mv-pill-ghost" id="mv-ci-cancel">取消</button>
                    ${cardCtx?.cardEl ? `<button type="button" class="mv-pill-btn mv-pill-ghost" id="mv-ci-save-only">保存参数</button>` : ''}
                    <button type="button" class="mv-pill-btn mv-pill-primary" id="mv-ci-go">${mvIcon('sparkle')} 开始生图</button>
                </div>
            </div>
        `;
        document.body.appendChild(modal);

        const close = () => modal.remove();
        modal.querySelector('#mv-ci-close').onclick = close;
        modal.querySelector('#mv-ci-cancel').onclick = close;
        modal.addEventListener('click', e => { if (e.target === modal) close(); });

        const sizeSel = modal.querySelector('#mv-ci-size');
        const customDims = modal.querySelector('#mv-ci-custom-dims');
        sizeSel.onchange = () => {
            customDims.style.display = sizeSel.value === 'custom' ? '' : 'none';
            const preset = COMFY_SIZE_PRESETS.find(p => p.id === sizeSel.value);
            if (preset && preset.id !== 'custom') {
                modal.querySelector('#mv-ci-w').value = preset.width;
                modal.querySelector('#mv-ci-h').value = preset.height;
            }
        };
        const seedSel = modal.querySelector('#mv-ci-seed-mode');
        const fixedRow = modal.querySelector('#mv-ci-fixed-seed-row');
        seedSel.onchange = () => { fixedRow.style.display = seedSel.value === 'fixed' ? '' : 'none'; };

        const strIn = modal.querySelector('#mv-ci-str');
        const fidIn = modal.querySelector('#mv-ci-fid');
        strIn.oninput = () => { modal.querySelector('#mv-ci-str-val').textContent = parseFloat(strIn.value).toFixed(2); };
        fidIn.oninput = () => { modal.querySelector('#mv-ci-fid-val').textContent = parseFloat(fidIn.value).toFixed(2); };

        const previewBoxEl = modal.querySelector('#mv-ci-preview-box');
        const promptInpEl = modal.querySelector('#mv-ci-prompt');
        const repAgeEl = modal.querySelector('#mv-ci-replace-age');
        const ageQuantEl = modal.querySelector('#mv-ci-age-quantifier');
        const refreshModalPreview = () => {
            if (!previewBoxEl) return;
            const curRef = (modal.querySelector('#mv-ci-ref')?.value || '').trim();
            previewBoxEl.innerHTML = _renderPromptPreviewHtml(cfg, {
                refChar: curRef,
                chassisTags: Array.from(activeChassisSet),
                promptText: promptInpEl?.value || '',
                replaceAge: Boolean(repAgeEl?.checked),
                useQuantifier: Boolean(ageQuantEl?.checked),
            });
        };
        if (ageQuantEl && repAgeEl) ageQuantEl.disabled = !repAgeEl.checked;
        repAgeEl?.addEventListener('change', () => {
            if (ageQuantEl) ageQuantEl.disabled = !repAgeEl.checked;
            cfg.replaceOtherCharAge = repAgeEl.checked;
            saveSettings();
            refreshModalPreview();
        });
        ageQuantEl?.addEventListener('change', () => {
            cfg.ageQuantifier = ageQuantEl.checked;
            saveSettings();
            refreshModalPreview();
        });
        promptInpEl?.addEventListener('input', refreshModalPreview);
        refreshModalPreview();

        const chassisGroupsEl = modal.querySelector('#mv-ci-chassis-groups');
        const chassisCountEl = modal.querySelector('#mv-ci-chassis-count');
        const syncModalChassisNow = () => {
            const curRef = (modal.querySelector('#mv-ci-ref')?.value || '').trim();
            const saveTarget = (curRef || targetChar || '').trim();
            if (!saveTarget || !modal.querySelector('#mv-ci-save-chassis')?.checked) return;
            setCharChassisTags(cfg, cardId, saveTarget, Array.from(activeChassisSet));
            saveSettings();
            window.dispatchEvent(new CustomEvent('mv-chassis-updated', { detail: { cardId, charName: saveTarget, source: 'inline-modal' } }));
        };
        const ciSelectedEl = modal.querySelector('#mv-ci-chassis-selected');
        const refreshCiSelectedBar = () => {
            if (!ciSelectedEl) return;
            ciSelectedEl.innerHTML = renderSelectedChassisBarHtml(activeChassisSet);
            bindSelectedChassisBarEvents(ciSelectedEl, activeChassisSet, () => {
                chassisGroupsEl?.querySelectorAll('.mv-chassis-pill').forEach(b => b.classList.toggle('is-on', activeChassisSet.has(b.dataset.tag || '')));
                refreshCiSelectedBar(); syncModalChassisNow(); refreshModalPreview();
            });
        };
        const bindChassisEvents = () => {
            if (!chassisGroupsEl) return;
            refreshCiSelectedBar();
            chassisGroupsEl.querySelectorAll('.mv-chassis-pill').forEach(btn => {
                btn.onclick = () => {
                    const tag = btn.dataset.tag || '';
                    if (!tag) return;
                    if (activeChassisSet.has(tag)) activeChassisSet.delete(tag);
                    else activeChassisSet.add(tag);
                    btn.classList.toggle('is-on', activeChassisSet.has(tag));
                    refreshCiSelectedBar();
                    syncModalChassisNow();
                    refreshModalPreview();
                };
            });
            chassisGroupsEl.querySelectorAll('.mv-chassis-del').forEach(btn => {
                btn.onclick = (e) => {
                    e.stopPropagation();
                    const tag = btn.dataset.delTag || '';
                    if (!tag) return;
                    const groups = getChassisGroups(cfg);
                    groups.forEach(g => { g.tags = (g.tags || []).filter(t => t !== tag); });
                    saveChassisGroups(cfg, groups);
                    activeChassisSet.delete(tag);
                    saveSettings();
                    chassisGroupsEl.innerHTML = buildChassisSectionHtml();
                    bindChassisEvents();
                    refreshCiSelectedBar();
                    syncModalChassisNow();
                    refreshModalPreview();
                };
            });
        };
        bindChassisEvents();

        modal.querySelector('#mv-ci-chassis-add')?.addEventListener('click', () => {
            const inp = modal.querySelector('#mv-ci-chassis-new');
            const val = (inp?.value || '').trim();
            if (!val) return;
            const groups = getChassisGroups(cfg);
            let customGrp = groups.find(g => g.id === 'custom' || g.label === '自定义词条');
            if (!customGrp) {
                customGrp = { id: 'custom', label: '自定义词条', tags: [] };
                groups.push(customGrp);
            }
            if (!customGrp.tags.includes(val)) customGrp.tags.push(val);
            saveChassisGroups(cfg, groups);
            activeChassisSet.add(val);
            saveSettings();
            if (inp) inp.value = '';
            chassisGroupsEl.innerHTML = buildChassisSectionHtml();
            bindChassisEvents();
            if (chassisCountEl) chassisCountEl.textContent = activeChassisSet.size ? ` · 已选 ${activeChassisSet.size}` : '';
            syncModalChassisNow();
        });

        modal.querySelector('#mv-ci-ref')?.addEventListener('change', (e) => {
            const ch = e.target.value;
            activeChassisSet.clear();
            getCharChassisTags(cfg, cardId, ch).forEach(t => activeChassisSet.add(t));
            chassisGroupsEl.innerHTML = buildChassisSectionHtml();
            bindChassisEvents();
            if (chassisCountEl) chassisCountEl.textContent = activeChassisSet.size ? ` · 已选 ${activeChassisSet.size}` : '';
            refreshModalPreview();
        });

        modal.querySelector('#mv-ci-save-only')?.addEventListener('click', () => {
            if (!cardCtx?.cardEl) return;
            const refChar = modal.querySelector('#mv-ci-ref').value;
            const promptText = modal.querySelector('#mv-ci-prompt').value.trim();
            cardCtx.cardEl.dataset.char = encodeURIComponent(refChar || '');
            cardCtx.cardEl.dataset.prompt = encodeURIComponent(promptText);
            cardCtx.cardEl.dataset.fidelity = String(parseFloat(fidIn.value));
            cardCtx.cardEl.dataset.replaceAge = repAgeEl?.checked ? '1' : '0';
            cardCtx.cardEl.dataset.ageQuantifier = ageQuantEl?.checked ? '1' : '0';
            cfg.replaceOtherCharAge = Boolean(repAgeEl?.checked);
            cfg.ageQuantifier = Boolean(ageQuantEl?.checked);
            saveSettings();
            if (!cardCtx.cardEl.classList.contains('has-image')) {
                _renderInlineCardPlaceholder(cardCtx.cardEl);
            }
            if (typeof toastr !== 'undefined') toastr.success('已保存本张生图参数');
            close();
        });

        modal.querySelector('#mv-ci-go').onclick = async () => {
            const goBtn = modal.querySelector('#mv-ci-go');
            goBtn.disabled = true;
            goBtn.textContent = '显存切换并生图中...';
            try {
                const refChar = modal.querySelector('#mv-ci-ref').value;
                const promptText = modal.querySelector('#mv-ci-prompt').value.trim();
                const w = alignDim16(modal.querySelector('#mv-ci-w').value, 768);
                const h = alignDim16(modal.querySelector('#mv-ci-h').value, 1024);
                const sMode = seedSel.value;
                const fSeed = parseInt(modal.querySelector('#mv-ci-seed-num').value, 10) || 4242;
                const selectedChassis = Array.from(activeChassisSet);

                const saveTargetChar = (refChar || targetChar || '').trim();
                if (modal.querySelector('#mv-ci-save-chassis')?.checked && saveTargetChar) {
                    setCharChassisTags(cfg, cardId, saveTargetChar, selectedChassis);
                    saveSettings();
                    window.dispatchEvent(new CustomEvent('mv-chassis-updated', { detail: { cardId, charName: saveTargetChar } }));
                }
                if (cardCtx?.cardEl && modal.querySelector('#mv-ci-sync-mes')?.checked && promptText) {
                    const mesId = getMessageId(msg);
                    const ctx = getContext();
                    const chatItem = mesId ? ctx?.chat?.[parseInt(mesId, 10)] : null;
                    if (chatItem && typeof chatItem.mes === 'string') {
                        const oldPrompt = cardCtx.prompt || '';
                        const escOld = oldPrompt.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                        const tagLineRe = new RegExp(`(\\[画面\\|[^\\]\\n]+\\]\\s*[“"])${escOld}([”"])`);
                        if (oldPrompt && tagLineRe.test(chatItem.mes)) {
                            chatItem.mes = chatItem.mes.replace(tagLineRe, `$1${promptText}$2`);
                            cardCtx.cardEl.dataset.prompt = encodeURIComponent(promptText);
                            cardCtx.prompt = promptText;
                            if (typeof ctx.saveChatConditional === 'function') ctx.saveChatConditional();
                        }
                    }
                }

                cfg.sizePreset = sizeSel.value;
                cfg.width = w;
                cfg.height = h;
                cfg.seedMode = sMode;
                cfg.fixedSeed = fSeed;
                cfg.strength = parseFloat(strIn.value);

                const hasSelectedPortrait = Boolean(refChar && portraitNameSet.has(refChar));
                const portraitRefChar = hasSelectedPortrait ? refChar : '';
                if (cardCtx?.cardEl) {
                    cardCtx.cardEl.dataset.char = encodeURIComponent(refChar || '');
                    cardCtx.cardEl.dataset.prompt = encodeURIComponent(promptText);
                    cardCtx.cardEl.dataset.fidelity = String(parseFloat(fidIn.value));
                    cardCtx.cardEl.dataset.replaceAge = repAgeEl?.checked ? '1' : '0';
                    cardCtx.cardEl.dataset.ageQuantifier = ageQuantEl?.checked ? '1' : '0';
                }
                const roleTagMap = {};
                try { (getMergedCharacterList() || []).forEach(c => { if (c?.name && c?.tag) roleTagMap[c.name] = c.tag; }); } catch {}
                const finalModalPrompt = applyRoleAgeReplacement(promptText, {
                    refCharName: refChar,
                    roleTagMap,
                    replaceAge: Boolean(repAgeEl?.checked),
                    useQuantifier: Boolean(ageQuantEl?.checked),
                });

                const built = buildComfyWorkflow(cfg, {
                    prompt: finalModalPrompt,
                    chassisTags: selectedChassis,
                    sliderValues: getCharSliderLoraValues(cfg, cardId, refChar),
                    width: w,
                    height: h,
                    strength: parseFloat(strIn.value),
                    fidelity: parseFloat(fidIn.value),
                    disableReference: !hasSelectedPortrait,
                });
                cfg.lastSeed = built.seed;
                saveSettings();

                const res = await generateComfyImage(sidecarOrigin, {
                    comfyui_origin: cfg.origin || 'http://127.0.0.1:8188',
                    workflow: built.workflow,
                    card_id: portraitRefChar ? cardId : '',
                    char_name: portraitRefChar,
                    free_after: true,
                });
                const dataUrl = `data:${res.mime || 'image/png'};base64,${res.image_b64}`;
                const payload = {
                    dataUrl,
                    seed: built.seed,
                    prompt: promptText,
                    refUsed: portraitRefChar,
                    refMissing: false,
                };
                if (cardCtx?.cardEl) {
                    const record = cardCtx.key ? await appendIllusHistory(cardCtx.key, payload) : _normalizeIllusRecord(payload);
                    _renderInlineCardImage(cardCtx.cardEl, record);
                } else {
                    _renderMsgIllustration(msg, dataUrl, built.seed);
                }
                close();
                if (typeof toastr !== 'undefined') toastr.success('插画生成完成（已自动卸载 ComfyUI 显存）');
            } catch (err) {
                if (typeof toastr !== 'undefined') toastr.error(`生图失败: ${err.message}`);
                goBtn.disabled = false;
                goBtn.innerHTML = `${mvIcon('sparkle')} 开始生图`;
            }
        };
    }

    function _renderMsgIllustration(msg, dataUrl, seed) {
        const mesText = msg.querySelector('.mes_text');
        if (!mesText) return;
        let wrap = msg.querySelector('.mv-msg-illus-wrap');
        if (!wrap) {
            wrap = document.createElement('div');
            wrap.className = 'mv-msg-illus-wrap';
            mesText.after(wrap);
        }
        wrap.innerHTML = `
            <div class="mv-msg-illus-bar">
                <span>月声插画 · Seed ${seed}</span>
                <div class="mv-msg-illus-actions">
                    <button type="button" class="mv-pill-btn mv-pill-ghost mv-mi-regen" title="重新生图">${mvIcon('refresh')} 重绘</button>
                    <button type="button" class="mv-pill-btn mv-pill-ghost mv-mi-hide" title="收起">${mvIcon('close')}</button>
                </div>
            </div>
            <img class="mv-msg-illus-img" src="${dataUrl}" alt="剧情插画">
        `;
        wrap.querySelector('.mv-mi-regen').onclick = () => openMsgIllustrateModal(msg);
        wrap.querySelector('.mv-mi-hide').onclick = () => wrap.remove();
    }

    function injectInlineButtons(msg, force = false) {
        if (!isPluginEnabled()) return;
        if (msg.querySelector('.edit_textarea')) return;
        const mesText = msg.querySelector('.mes_text');
        if (!mesText) return;
        const settings = getSettings();
        const curCardChatKey = `${getBaseCardId()}::${_getIllusChatKey()}`;
        if (force || mesText.dataset.mvParaInjected !== '1' || mesText.dataset.mvParaChatKey !== curCardChatKey) {
            processInlineImageDirectives(msg, mesText);
            _injectParagraphIllusButtons(msg, mesText);
            if (getBaseCardId() !== 'default' && getContext()?.chatId) {
                mesText.dataset.mvParaInjected = '1';
                mesText.dataset.mvParaChatKey = curCardChatKey;
            }
        }
        if (settings.ttsEnabled === false || settings.enableInline === false) {
            mesText.dataset.breezetts2Injected = 'true';
            mesText.dataset.mvNoDialogue = '1';
            return;
        }

        const mode = settings.parsingMode || 'gal';
        // 听书模式和RP模式不注入行内按钮
        if (mode === 'audiobook' || mode === 'rp') {
            mesText.dataset.breezetts2Injected = 'true';
            mesText.dataset.mvNoDialogue = '1';
            return;
        }

        if (!force && mesText.dataset.breezetts2Injected === 'true') {
            if (mesText.dataset.mvNoDialogue === '1' || mesText.querySelector('.breezetts2-dialogue')) return;
        }

        const voiceMap = getVoiceMap();
        
        // GAL 模式：优先读取底层原始数据,保留换行结构提取
        let textContent = '';
        const mesIdForBtn = getMessageId(msg);
        const ctxForBtn = getContext();
        const messageDataForBtn = mesIdForBtn ? ctxForBtn?.chat?.[parseInt(mesIdForBtn)] : null;
        if (messageDataForBtn && messageDataForBtn.mes) {
            textContent = messageDataForBtn.mes;
        } else {
            // 如果底层不可用，则从 DOM 提取
            try {
                const clone = mesText.cloneNode(true);
                clone.querySelectorAll('.breezetts2-voice-icon, .breezetts2-char-badge, .breezetts2-kaomoji-stage').forEach(el => el.remove());
                clone.querySelectorAll('.breezetts2-inline-play, .breezetts2-inline-regen, .breezetts2-dialogue, .breezetts2-dialogue-viewport, .breezetts2-dialogue-inner').forEach(el => {
                    if (el.classList.contains('breezetts2-dialogue') || el.classList.contains('breezetts2-dialogue-viewport') || el.classList.contains('breezetts2-dialogue-inner')) el.replaceWith(...el.childNodes);
                    else el.remove();
                });
                textContent = clone.innerText || '';
            } catch (e) {
                textContent = mesText.innerText || '';
            }
        }

        const lines = textContent.split('\n');
        const vnLines = [];
        const skipNarrator = settings.skipNarrator !== false;
        for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            const parsed = parseVNLine(trimmed);
            if (parsed) {
                if (skipNarrator && isNarratorSpeaker(parsed.character)) continue;
                vnLines.push({ original: trimmed, parsed: parsed, voice: voiceMap[parsed.character], scene: parsed.scene || null });
            }
        }

        if (vnLines.length === 0) { mesText.dataset.breezetts2Injected = 'true'; return; }

        // 防嵌套：若 DOM 中残留旧的注入标签（外部渲染异常等导致），先解除包裹再重新注入
        mesText.querySelectorAll('.breezetts2-voice-icon, .breezetts2-char-badge, .breezetts2-kaomoji-stage, .breezetts2-inline-play, .breezetts2-inline-regen').forEach(el => el.remove());
        mesText.querySelectorAll('.breezetts2-dialogue-inner').forEach(el => el.replaceWith(...el.childNodes));
        mesText.querySelectorAll('.breezetts2-dialogue-viewport').forEach(el => el.replaceWith(...el.childNodes));
        mesText.querySelectorAll('.breezetts2-dialogue').forEach(el => el.replaceWith(...el.childNodes));

        let html = mesText.innerHTML;
        let modified = false;
        for (const vn of vnLines) {
            const enc = utf8ToBase64(vn.parsed.dialogue);
            const charEnc = utf8ToBase64(vn.parsed.character);
            // 标签也要带到行内 span 上：playSingleLine 靠它给未绑定角色挑音色。
            // 以前只带了角色名，于是行内点击播放会做无标签分配、并把结果写进缓存，
            // 让之后所有自动分配都丢掉标签。
            const tagEnc = vn.parsed.voiceTag ? utf8ToBase64(vn.parsed.voiceTag) : '';
            const emotionEnc = vn.parsed.emotion || '';
            const dialogueContent = vn.parsed.rawContent;
            if (!dialogueContent) continue;

            const escapedDialogue = dialogueContent.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const dialogueRegex = new RegExp(`(${escapedDialogue})(?![^<]*breezetts2-dialogue)`, 'g');
            html = html.replace(dialogueRegex, (match) => {
                if (match.includes('breezetts2-dialogue')) return match;
                modified = true;
                const sceneAttr = (vn.scene || '').replace(/"/g, '&quot;');
                const charColor = resolveCharColor(vn.parsed.character);
                const colorStyle = charColor ? ` style="--breezetts2-inline-accent: ${charColor};"` : '';
                const cachedList = mesIdForBtn && Array.isArray(audioCache[mesIdForBtn]) ? audioCache[mesIdForBtn] : null;
                const hasCached = cachedList ? cachedList.some(r => r.text === vn.parsed.dialogue.trim()) : false;
                const regenClass = hasCached ? 'breezetts2-inline-regen ready' : 'breezetts2-inline-regen';
                const dataAttrs = `data-t="${enc}" data-v="${vn.voice || ''}" data-c="${charEnc}" data-g="${tagEnc}" data-e="${emotionEnc}" data-s="${sceneAttr}"`;
                const charBadgeText = (vn.parsed.character || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
                const kaomojiPos = settings.inlineKaomojiPosition || 'text-end';
                const kaomojiSlots = (settings.inlineKaomojiEnabled !== false && isCharKaomojiEnabled(vn.parsed.character))
                    ? extractKaomojiSlots(vn.parsed.emotion, vn.parsed.dialogue)
                    : [];
                const kaomojiHtml = buildKaomojiStageHtml(kaomojiSlots, `pos-${kaomojiPos}`);
                const badgeInnerHtml = kaomojiPos === 'badge-before'
                    ? `${kaomojiHtml}${charBadgeText}`
                    : (kaomojiPos === 'badge-after' ? `${charBadgeText}${kaomojiHtml}` : charBadgeText);
                const charBadgeHtml = charBadgeText ? `<span class="breezetts2-char-badge" data-t="${enc}" data-c="${charEnc}"${colorStyle} aria-hidden="true">${badgeInnerHtml}</span>` : '';
                const textStartKaomoji = kaomojiPos === 'text-start' ? kaomojiHtml : '';
                const textEndKaomoji = kaomojiPos === 'text-end' ? kaomojiHtml : '';
                const regenBtnHtml = `<span class="${regenClass}" ${dataAttrs}${colorStyle} title="重新生成该句语音">${mvIcon('refresh')}</span>`;
                if (settings.inlineSingleLineScroll === true) {
                    return `${charBadgeHtml}<span class="breezetts2-dialogue" ${dataAttrs}${colorStyle} title="点击播放">${textStartKaomoji}<span class="breezetts2-dialogue-viewport"><span class="breezetts2-dialogue-inner">${match}</span></span>${textEndKaomoji}${regenBtnHtml}</span>`;
                }
                return `${charBadgeHtml}<span class="breezetts2-dialogue" ${dataAttrs}${colorStyle} title="点击播放">${textStartKaomoji}<span class="breezetts2-dialogue-viewport"><span class="breezetts2-dialogue-inner">${match}</span></span>${textEndKaomoji}</span>${regenBtnHtml}`;
            });
        }

        if (modified) {
            mesText.innerHTML = html;
            if ((settings.inlineTheme || 'bubble') !== 'original') {
                mesText.querySelectorAll('.breezetts2-char-badge').forEach(badge => {
                    let cursor = badge;
                    while (cursor && cursor !== mesText) {
                        const prev = cursor.previousSibling;
                        if (prev) {
                            if (prev.nodeType === Node.TEXT_NODE) {
                                if (/^[ \t\u3000\r\n]+$/.test(prev.nodeValue)) {
                                    const prevEl = prev.previousSibling;
                                    if (!prevEl || prevEl.tagName === 'BR') {
                                        prev.nodeValue = '';
                                    }
                                } else {
                                    prev.nodeValue = prev.nodeValue.replace(/(^|\n)[ \t\u3000]+$/, '$1');
                                }
                            }
                            break;
                        }
                        const parent = cursor.parentElement;
                        if (!parent || parent === mesText || /^(P|DIV|LI|BLOCKQUOTE)$/i.test(parent.tagName)) {
                            break;
                        }
                        cursor = parent;
                    }
                });
            }
            // 点击事件已统一由 init() 中的事件委托处理（防止其他插件克隆/重写 .mes_text DOM 后 data-bound 残留导致 onclick 失效）
            updateOverflowMarks(mesText);
        }
        if (!mesText.querySelector('.breezetts2-dialogue')) mesText.dataset.mvNoDialogue = '1';
        else delete mesText.dataset.mvNoDialogue;
        mesText.dataset.breezetts2Injected = 'true';
    }

    /**
     * 从消息中收集需要推理的文本行
     * 架构重组：文本提取 -> 角色路由 -> 解析模式分发 -> 分段处理
     */
    function collectVNLinesFromMessage(msg) {
        const result = [];
        if (!msg) return result;
        const mesText = msg.querySelector('.mes_text');
        if (!mesText) return result;
        const voiceMap = getVoiceMap();
        const settings = getSettings();
        const mode = settings.parsingMode || 'gal';

        // 提前获取底层原始数据，以供 GAL/RP 模式使用
        const mesId = getMessageId(msg);
        const ctx = getContext();
        const messageData = mesId ? ctx?.chat?.[parseInt(mesId)] : null;

        // 1. 文本提取路径分离
        let textContent = '';
        if (mode === 'audiobook') {
            // 听书模式：当原始消息中存在思考标签时走"剥离+重渲染"路径；若无直接转Markdown，使用 HTML 转 MD，捕捉所有符号，但保留换行符
            const rawMes = messageData && messageData.mes ? messageData.mes : null;
            const hasThinkTags = rawMes && /(<|&lt;)(think|thinking|thought|summary|details)[\s>&]/i.test(rawMes);
            let renderedHtml = null;
            if (hasThinkTags && typeof ctx?.messageFormatting === 'function') {
                try {
                    renderedHtml = ctx.messageFormatting(
                        stripThinkBlocks(rawMes),
                        messageData.name || '',
                        !!messageData.is_system,
                        false,
                        parseInt(mesId)
                    );
                } catch (e) {
                    console.warn('[MoonVoice] messageFormatting 重渲染失败，回退到DOM剥离:', e);
                    renderedHtml = null;
                }
            }
            if (renderedHtml === null) {
                renderedHtml = stripThinkBlocks(mesText.innerHTML);
            }
            textContent = htmlToMarkdown(renderedHtml);
        } else {
            // GAL/RP 模式：优先读取底层原始数据(messageData.mes)
            if (messageData && messageData.mes) {
                textContent = messageData.mes;
            } else {
                // Fallback: 如果底层不可用，则从 DOM 提取
                try {
                    const clone = mesText.cloneNode(true);
                    clone.querySelectorAll('.breezetts2-voice-icon, .breezetts2-char-badge, .breezetts2-kaomoji-stage').forEach(el => el.remove());
                clone.querySelectorAll('.breezetts2-inline-play, .breezetts2-inline-regen, .breezetts2-dialogue').forEach(el => {
                        if (el.classList.contains('breezetts2-dialogue')) el.replaceWith(...el.childNodes);
                        else el.remove();
                    });
                    textContent = clone.innerText || '';
                } catch (e) {
                    textContent = mesText.innerText || '';
                }
            }
        }

        if (!textContent) return result;
        textContent = textContent.replace(/\r/g, '\n');
        textContent = stripThinkBlocks(textContent);


        // 2. 角色路由判定（底层逻辑）
        const isGroupChat = !!ctx?.groupId;
        let speakerName, speakerVoice;

        if (isGroupChat && messageData?.name && !messageData.is_user) {
            // 真群聊：用消息里的角色名
            speakerName = messageData.name;
            speakerVoice = voiceMap[speakerName] || settings.defaultVoice;
        } else {
            // 单人模式：用当前角色卡名
            speakerName = ctx?.name2 || getCardName();
            const voices = Object.values(voiceMap);
            const fallbackVoice = voices.length > 0 ? voices[0] : settings.defaultVoice;
            speakerVoice = voiceMap[speakerName] || fallbackVoice;
        }
        if (!window._breezetts2_logged_routes) window._breezetts2_logged_routes = new Set();
        const routeKey = `${speakerName}_${speakerVoice}`;
        if (!window._breezetts2_logged_routes.has(routeKey)) {
            console.log(`[MoonVoice] 角色路由: speaker="${speakerName}", voice="${speakerVoice}"`);
            window._breezetts2_logged_routes.add(routeKey);
        }


        // 3. 解析模式分发（顶层逻辑）
        if (mode === 'rp') {
            // RP模式：提取引号内容；若消息含有代码则剥离代码块，避免念出代码中的引号内容
            const textForParse = textContent
                .replace(/```[\s\S]*?```/g, ' ')
                .replace(/`[^`\n]*`/g, ' ')
                .replace(/<([a-z][a-z0-9]*)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
                .replace(/<[^>]+>/g, ' ');
            const quotes = parseRP(textForParse);
            if (quotes.length > 0) {
                for (const q of quotes) {
                    result.push({ text: q.dialogue, character: speakerName, voice: speakerVoice, emotion: null, scene: null });
                }
            } else {
                // 无引号，整句朗读（使用剥离代码块后的文本，避免念出代码本身）
                const fallback = textForParse.replace(/\s+/g, ' ').trim();
                if (fallback) {
                    result.push({ text: fallback, character: speakerName, voice: speakerVoice, emotion: null, scene: null });
                }
            }
            return result;
        }

        if (mode === 'audiobook') {
            // 听书模式：全文朗读
            result.push({ text: textContent.trim(), character: speakerName, voice: speakerVoice, emotion: null, scene: null });
            return splitResult(result); // 听书必须分段
        }

        // GAL 模式逻辑
        const hasVNMarkers = /\[[^\]]+\]/.test(textContent);
        if (!hasVNMarkers) {
            // 无 GAL 标记，回退到单人朗读
            const trimmed = textContent.trim();
            if (trimmed) {
                result.push({ text: trimmed, character: speakerName, voice: speakerVoice, emotion: null, scene: null });
            }
            
            return result; // GAL 模式不分段
        }

        // GAL 格式解析
        const skipNarrator = settings.skipNarrator !== false;
        let hadParsedVNLine = false;
        for (const line of textContent.split('\n')) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            const parsed = parseVNLine(trimmed);
            if (parsed) {
                hadParsedVNLine = true;
                if (skipNarrator && isNarratorSpeaker(parsed.character)) continue;
                let voice = voiceMap[parsed.character];
                if (!voice) {
                    const npcVoice = resolveNpcVoice(parsed.character, parsed.voiceTag);
                    if (npcVoice) {
                        voice = npcVoice;
                        console.log(`[MoonVoice] 角色 "${parsed.character}" 未绑定 -> 自动分配: ${npcVoice}`);
                    } else {
                        voice = speakerVoice;
                        console.warn(`[MoonVoice] 角色 "${parsed.character}" 未绑定，回退到:${voice}`);
                    }
                }
                result.push({
                    text: parsed.dialogue,
                    character: parsed.character,
                    scene: parsed.scene || null,
                    voice: voice,
                    emotion: parsed.emotion || null,
                    voiceTag: parsed.voiceTag || null,
                });
            }
        }

        if (result.length === 0 && !hadParsedVNLine) {
            const trimmed = textContent.trim();
            if (trimmed) {
                result.push({ text: trimmed, character: speakerName, voice: speakerVoice, emotion: null, scene: null });
            }
        }
        return result; // GAL 模式不分段
    }

    /**
     * 分段函数
     * 仅听书模式会调用此函数
     */
    function splitResult(result) {
        if (result.length !== 1) return result;
        const settings = getSettings();
        const mode = settings.parsingMode || 'gal';
        // GAL 模式不分段（虽然理论上不会走到这里，作为双保险保留）
        if (mode === 'gal') return result;

        const originalText = result[0].text;
        // 保护所有会被过滤的内容：替换成无标点的占位符
        let protectedText = originalText;
        const protectMap = new Map();
        let protectIndex = 0;

        function protect(regex) {
            protectedText = protectedText.replace(regex, (match) => {
                const placeholder = `§P${protectIndex}§`;
                protectMap.set(placeholder, match);
                protectIndex++;
                return placeholder;
            });
        }

        // 按顺序保护（先保护长的，再保护短的，避免冲突）
        protect(/```[\s\S]*?```/g); // 多行代码块
        protect(/[（(][^）)]*[）)]/g); // 括号内容
        protect(/(?<!\*)\*[^*]+\*(?!\*)/g); // 斜体
        protect(/`[^`]*`/g); // 行内代码
        protect(/<[^>]+>[\s\S]*?<\/[^>]+>/g); // HTML/XML块
        protect(/<[^>]+\/>/g); // 自闭合标签
        protect(/\[[^\]]+\]\([^\)]+\)/g); // 超链接
        protect(/https?:\/\/[^\s]+/g); // URL
        protect(/www\.[^\s]+/g); // www链接
        protect(/[\w\.-]+@[\w\.-]+\.\w+/g); // 邮箱
        protect(/ISBN[:\s]*[\d\-X]+/gi); // ISBN
        protect(/\[\d+\]/g); // 方括号脚注
        protect(/\(\d+\)/g); // 圆括号脚注
        protect(/:[a-z_]+:/g); // Emoji短代码

        // 粗略过滤：用于判断是否分段（基于 protectedText，占位符很短）
        let roughText = protectedText
            .replace(/^[\*\-\+]\s+/gm, '')
            .replace(/^#{1,6}\s+/gm, '')
            .replace(/["“”‘’「」『』\[\]【】{}|/]/g, '')
            .replace(/—+/g, '，') 
            .replace(/([\u4e00-\u9fa5，。！？、；：])\s+(?=[\u4e00-\u9fa5，。！？、；：])/g, '$1')
            .trim();

        // 用粗略过滤后的字数判断是否分段
        if (roughText.length <= 32) return result;

        // 分段逻辑（保留 \n 作为分割点）
        const sentences = protectedText.match(/[^。！？\n~]+[。！？\n~]?/g) || [protectedText];
        if (sentences.length > 1) {
            const base = result[0];
            const merged = [];
            let current = '';
            for (const sentence of sentences) {
                const s = sentence.trim();
                if (!s) continue;
                // 如果当前句太短（< 12 字），和下一句合并
                if (current.length < 12) {
                    current += s;
                } else {
                    if (current) merged.push(current);
                    current = s;
                }
            }
            if (current) merged.push(current);

            // 如果合并后还是只有一句，就不分了
            if (merged.length <= 1) return result;

            result.length = 0;
            for (const item of merged) {
                // 还原所有占位符
                let restored = item;
                protectMap.forEach((original, placeholder) => {
                    restored = restored.split(placeholder).join(original);
                });
                result.push({ ...base, text: restored });
            }
            if (getSettings().parsingMode === 'audiobook') {
                console.log(`[MoonVoice] 自动分段: ${merged.length} 句 (过滤后${roughText.length}字)`);
            }
        }
        return result;
    }

    let activeMarqueeAnims = [];

    function updateOverflowMarks(rootEl) {
        if (!rootEl) return;
        requestAnimationFrame(() => {
            rootEl.querySelectorAll('.breezetts2-dialogue').forEach(span => {
                const viewport = span.querySelector('.breezetts2-dialogue-viewport') || span;
                const inner = span.querySelector('.breezetts2-dialogue-inner');
                if (!inner) return;
                span.classList.toggle('can-scroll', inner.scrollWidth > viewport.clientWidth + 2);
            });
        });
    }

    function stopDialogueMarquee(msg) {
        activeMarqueeAnims.forEach(anim => {
            try { anim.cancel(); } catch {}
        });
        activeMarqueeAnims = [];
        const scope = msg || document;
        scope.querySelectorAll('.breezetts2-dialogue-inner').forEach(inner => {
            inner.style.transform = '';
        });
    }

    function attachDialogueMarquee(audio, msg, encT, encC) {
        stopDialogueMarquee(msg);
        if (!audio || !msg || !encT) return;
        if (document.body?.dataset?.breezetts2InlineScroll !== 'true') return;
        const selectorDialogue = `.breezetts2-dialogue[data-t="${encT}"]` + (encC ? `[data-c="${encC}"]` : '');
        const spans = [...msg.querySelectorAll(selectorDialogue)];
        if (!spans.length) return;

        const targets = spans.map(span => ({
            span,
            viewport: span.querySelector('.breezetts2-dialogue-viewport') || span,
            inner: span.querySelector('.breezetts2-dialogue-inner'),
        })).filter(t => t.inner && typeof t.inner.animate === 'function');
        if (!targets.length) return;

        let built = false;
        const buildAnims = () => {
            if (built) return;
            const dur = audio.duration;
            if (!isFinite(dur) || dur <= 0) return;
            built = true;
            const rate = Number(audio.playbackRate) || 1;
            const curMs = (audio.currentTime || 0) * 1000;

            targets.forEach(({ span, viewport, inner }) => {
                const overflow = inner.scrollWidth - viewport.clientWidth;
                if (overflow > 2) {
                    span.classList.add('can-scroll');
                    const anim = inner.animate(
                        [
                            { transform: 'translate3d(0px, 0, 0)', offset: 0 },
                            { transform: 'translate3d(0px, 0, 0)', offset: 0.05 },
                            { transform: `translate3d(${-overflow}px, 0, 0)`, offset: 0.95 },
                            { transform: `translate3d(${-overflow}px, 0, 0)`, offset: 1 },
                        ],
                        { duration: dur * 1000, easing: 'linear', fill: 'forwards' }
                    );
                    anim.playbackRate = rate;
                    anim.currentTime = curMs;
                    if (audio.paused) anim.pause();
                    activeMarqueeAnims.push(anim);
                }
            });
        };

        buildAnims();
        if (!built) {
            audio.addEventListener('loadedmetadata', buildAnims, { once: true });
        }

        audio.addEventListener('play', () => {
            if (!built) buildAnims();
            const curMs = (audio.currentTime || 0) * 1000;
            activeMarqueeAnims.forEach(a => {
                a.currentTime = curMs;
                a.play();
            });
        });
        audio.addEventListener('pause', () => {
            if (!audio.ended) activeMarqueeAnims.forEach(a => a.pause());
        });
        audio.addEventListener('seeked', () => {
            const curMs = (audio.currentTime || 0) * 1000;
            activeMarqueeAnims.forEach(a => { a.currentTime = curMs; });
        });
        audio.addEventListener('ratechange', () => {
            const rate = Number(audio.playbackRate) || 1;
            activeMarqueeAnims.forEach(a => { a.playbackRate = rate; });
        });
        audio.addEventListener('ended', () => stopDialogueMarquee(msg), { once: true });
        audio.addEventListener('error', () => stopDialogueMarquee(msg), { once: true });
    }

    function clearPlayingInMessage(msg) {
        if (!msg) return;
        stopDialogueMarquee(msg);
        msg.querySelectorAll('.breezetts2-dialogue.playing, .breezetts2-char-badge.playing').forEach(el => { el.classList.remove('playing'); });
    }

    function setLinePlayingByEncoded(msg, encT, encC, isPlaying) {
        if (!msg || !encT) return;
        const selectorDialogue = `.breezetts2-dialogue[data-t="${encT}"]` + (encC ? `[data-c="${encC}"]` : '');
        const selectorBadge = `.breezetts2-char-badge[data-t="${encT}"]` + (encC ? `[data-c="${encC}"]` : '');
        msg.querySelectorAll(`${selectorDialogue}, ${selectorBadge}`).forEach(el => {
            if (isPlaying) { el.classList.add('playing'); } else { el.classList.remove('playing'); }
        });
    }

    function markLineRegenReady(msg, encT, encC) {
        if (!msg || !encT) return;
        const selector = `.breezetts2-inline-regen[data-t="${encT}"]` + (encC ? `[data-c="${encC}"]` : '');
        msg.querySelectorAll(selector).forEach(el => el.classList.add('ready'));
    }

    function setLineGenerating(msg, encT, encC, isGenerating) {
        if (!msg || !encT) return;
        const selector = `.breezetts2-inline-regen[data-t="${encT}"]` + (encC ? `[data-c="${encC}"]` : '');
        msg.querySelectorAll(selector).forEach(el => {
            if (isGenerating) el.classList.add('regenerating');
            else el.classList.remove('regenerating');
        });
    }

    // ==================== 底部播放进度发光条 ====================
    // 播放音频时，在页面底部显示一条从左到右推进的发光进度线。
    // 单句模式（流式播放）：透明度跟随进度变化——前段淡入、60%起渐隐，句尾时已接近全透明，下一句归零重新开始时视觉上无跳变，
    // 整层模式（播缓存）：全程不透明连续推进，延迟等待时停在原地。
    let bottomProgressEl = null;
    let bottomBoundAudio = null;

    function ensureBottomProgress() {
        if (bottomProgressEl) return;
        bottomProgressEl = document.createElement('div');
        bottomProgressEl.id = 'breezetts2-bottom-progress';
        document.body.appendChild(bottomProgressEl);
    }

    /**
     * 绑定音频到底部进度条（每次播放新的音频会自动解除上一个的绑定）
     * @param {HTMLAudioElement|null} audio 要跟踪的音频；传 null 清空进度条
     * @param {Function} [getProgress] 可选，返回 [当前秒数, 总秒数]。
     *   提供时为"整层模式"：进度跨句连续，延迟等待时停在原地，全程不透明；
     *   不提供时为"单句模式"：前段淡入、60%后渐隐，句与句之间无跳变。
     */
    function attachBottomProgress(audio, getProgress) {
        ensureBottomProgress();
        if (bottomBoundAudio && bottomBoundAudio._breezetts2BottomUpdate) {
            bottomBoundAudio.removeEventListener('timeupdate', bottomBoundAudio._breezetts2BottomUpdate);
            delete bottomBoundAudio._breezetts2BottomUpdate;
        }
        bottomBoundAudio = audio || null;
        if (!audio) {
            // 清空进度条：保持当前宽度淡出，随后无动画归零，避免"从右端带着动画缩回"的观感（与单句模式的渐隐收尾观感一致）
            bottomProgressEl.style.opacity = '0';
            setTimeout(() => {
                if (bottomBoundAudio || !bottomProgressEl) return; 
                bottomProgressEl.style.transition = 'none';
                bottomProgressEl.style.width = '0%';
                bottomProgressEl.style.opacity = '1';
                requestAnimationFrame(() => {
                    if (bottomProgressEl) bottomProgressEl.style.transition = '';
                });
            }, 350);
            return;
        }
        const playlistMode = typeof getProgress === 'function';
        const update = () => {
            if (!bottomProgressEl || bottomBoundAudio !== audio) return;
            let elapsed, total;
            if (playlistMode) {
                [elapsed, total] = getProgress();
            } else {
                elapsed = audio.currentTime;
                total = audio.duration;
            }
            if (!isFinite(total) || total <= 0 || !isFinite(elapsed)) {
                bottomProgressEl.style.width = '0%';
                return;
            }
            const pct = Math.min(1, Math.max(0, elapsed / total));
            bottomProgressEl.style.width = `${pct * 100}%`;
            let opacity = 1;
            if (!playlistMode) {
                // 单句模式透明度曲线：前 15% 淡入，60% 起线性渐隐至句尾接近透明
                const fadeIn = Math.min(1, pct / 0.15);
                const fadeOut = pct < 0.6 ? 1 : Math.max(0, 1 - (pct - 0.6) / 0.4);
                opacity = fadeIn * fadeOut;
            }
            bottomProgressEl.style.opacity = opacity.toFixed(3);
        };
        audio._breezetts2BottomUpdate = update;
        audio.addEventListener('timeupdate', update);
        update();
    }

    // ==================== 悬浮播放器 ====================
    const TTSPlayerWindow = (() => {
        let container = null; let elements = {};
        let dragInfo = { isDragging: false, startX: 0, startY: 0, initialLeft: 0, initialTop: 0 };
        let currentTotalDuration = 0; let globalController = null; let lastVolume = 1.0; let lastAmbientVolume = 0.4; let hideTimer = null;
        const speedCycle = [0.25, 0.5, 1.0, 1.25, 1.5, 2.0, 3.0];

        function init() {
            if (container) return;
            container = document.createElement('div');
            container.className = 'breezetts2-player-window';
            container.innerHTML = `
                <div class="breezetts2-player-top" style="cursor: move;">
                    <div class="breezetts2-player-cover">
                        <img id="breezetts2-player-avatar" src="" alt="avatar" style="display:none;" onerror="this.style.display='none'; if(!this.parentElement.querySelector('i')) { this.parentElement.insertAdjacentHTML('afterbegin', '<i class=\\'fa-solid fa-music\\'></i>'); }">
                    </div>
                    <div class="breezetts2-player-info">
                        <div class="breezetts2-player-charname" id="breezetts2-player-name">Name</div>
                        <div class="breezetts2-player-text">
                            <span class="breezetts2-player-text-inner" id="breezetts2-player-currtext">...</span>
                        </div>
                    </div>
                    <div class="breezetts2-player-speed-area">
                        <div class="breezetts2-player-speed-btn" id="breezetts2-player-speed-disp" title="右键原位编辑\n左键循环倍速\n悬停滑块细调">1.0x</div>
                        <div class="breezetts2-player-speed-popup">
                            <input type="range" class="breezetts2-speed-slider" id="breezetts2-player-speed-slider" min="0.1" max="3" step="0.1" value="1.0" orient="vertical">
                        </div>
                    </div>
                    <div class="breezetts2-player-volume-area">
                        <div class="breezetts2-player-volume-btn" id="breezetts2-player-volume-icon" title="右键原位编辑\n左键静音及恢复\n悬停滑块细调"><i class="fa-solid fa-volume-high"></i></div>
                        <div class="breezetts2-player-volume-popup">
                            <input type="range" class="breezetts2-volume-slider" id="breezetts2-player-volume-slider" min="0" max="2" step="0.05" value="1.0" orient="vertical">
                        </div>
                    </div>
                    <div class="breezetts2-player-ambient-area">
                        <div class="breezetts2-player-ambient-btn" id="breezetts2-player-ambient-icon" title="环境音（独立于人声，点击静音）\n右键原位编辑\n左键静音及恢复\n悬停滑块细调"><i class="fa-solid fa-music"></i></div>
                        <div class="breezetts2-player-ambient-popup">
                            <input type="range" class="breezetts2-volume-slider" id="breezetts2-player-ambient-slider" min="0" max="1" step="0.05" value="0.4" orient="vertical">
                        </div>
                    </div>
                    <div class="breezetts2-player-controls">
                        <button class="breezetts2-ctrl-btn" id="breezetts2-player-prev" title="上一楼层"><i class="fa-solid fa-backward-step"></i></button>
                        <button class="breezetts2-ctrl-btn play-btn" id="breezetts2-player-play"><i class="fa-solid fa-play"></i></button>
                        <button class="breezetts2-ctrl-btn" id="breezetts2-player-next" title="下一楼层"><i class="fa-solid fa-forward-step"></i></button>
                    </div>
                    <button class="breezetts2-player-close" id="breezetts2-player-close" title="退出全文朗读"><i class="fa-solid fa-xmark"></i></button>
                </div>
                <div class="breezetts2-player-bottom">
                    <input type="range" class="breezetts2-player-progress" id="breezetts2-player-progress" min="0" max="1000" value="0">
                    <div class="breezetts2-player-time">
                        <span id="breezetts2-player-time-curr">0:00</span>
                        <span id="breezetts2-player-time-left">-0:00</span>
                    </div>
                </div>
            `;
            document.body.appendChild(container);
            elements = {
                avatar: container.querySelector('#breezetts2-player-avatar'),
                name: container.querySelector('#breezetts2-player-name'),
                currText: container.querySelector('#breezetts2-player-currtext'),
                speedBtn: container.querySelector('#breezetts2-player-speed-disp'),
                speedSlider: container.querySelector('#breezetts2-player-speed-slider'),
                speedPopup: container.querySelector('.breezetts2-player-speed-popup'),
                volumeBtn: container.querySelector('#breezetts2-player-volume-icon'),
                volumeSlider: container.querySelector('#breezetts2-player-volume-slider'),
                volumePopup: container.querySelector('.breezetts2-player-volume-popup'),
                ambientBtn: container.querySelector('#breezetts2-player-ambient-icon'),
                ambientSlider: container.querySelector('#breezetts2-player-ambient-slider'),
                ambientPopup: container.querySelector('.breezetts2-player-ambient-popup'),
                btnPrev: container.querySelector('#breezetts2-player-prev'),
                btnPlay: container.querySelector('#breezetts2-player-play'),
                btnNext: container.querySelector('#breezetts2-player-next'),
                btnClose: container.querySelector('#breezetts2-player-close'),
                progress: container.querySelector('#breezetts2-player-progress'),
                timeCurr: container.querySelector('#breezetts2-player-time-curr'),
                timeLeft: container.querySelector('#breezetts2-player-time-left'),
                topArea: container.querySelector('.breezetts2-player-top')
            };

            // 移除 HTML 内联的 onerror，改由 JS 安全绑定，防止破坏 DOM 结构导致显示一半
            if (elements.avatar) {
                elements.avatar.removeAttribute('onerror');
            }

            elements.btnClose.addEventListener('click', hide);
            elements.btnPlay.addEventListener('click', () => {
                if (!globalController) return;
                const icon = elements.btnPlay.querySelector('i');
                if (icon.classList.contains('fa-pause')) { globalController.pause(); } else { globalController.play(); }
            });
            elements.progress.addEventListener('input', (e) => {
                if (!globalController) return;
                const percent = parseInt(e.target.value, 10) / 1000;
                globalController.seek(percent);
            });

            const updateSpeed = (val) => {
                val = parseFloat(val); if (isNaN(val)) return;
                val = Math.max(0.1, Math.min(3.0, val));
                elements.speedBtn.textContent = val.toFixed(1) + 'x';
                elements.speedSlider.value = val;
                syncRangeFill(elements.speedSlider);
                const s = getSettings(); s.speed = val; saveSettings();
                if (currentPlayback.audio) { currentPlayback.audio.playbackRate = val; }
            };
            elements.speedBtn.addEventListener('click', () => {
                const current = parseFloat(getSettings().speed || 1.0);
                let next = speedCycle[0];
                for (let i = 0; i < speedCycle.length; i++) { if (speedCycle[i] > current + 0.01) { next = speedCycle[i]; break; } }
                updateSpeed(next);
            });
            elements.speedSlider.addEventListener('input', (e) => updateSpeed(e.target.value));

            const updateVolume = (val, save = true) => {
                val = parseFloat(val); if (isNaN(val)) return;
                val = Math.max(0, Math.min(2.0, val));
                elements.volumeSlider.value = val;
                syncRangeFill(elements.volumeSlider);
                const icon = elements.volumeBtn.querySelector('i');
                if (icon) {
                    if (val === 0) icon.className = 'fa-solid fa-volume-xmark';
                    else if (val < 0.5) icon.className = 'fa-solid fa-volume-low';
                    else icon.className = 'fa-solid fa-volume-high';
                }
                if (save) { const s = getSettings(); s.volume = val; saveSettings(); if (val > 0) lastVolume = val; }
                if (currentPlayback.audio) { currentPlayback.audio.volume = Math.min(1.0, val); }
            };
            elements.volumeBtn.addEventListener('click', () => {
                const s = getSettings();
                if (parseFloat(s.volume) > 0) { lastVolume = parseFloat(s.volume); updateVolume(0); } else { updateVolume(lastVolume || 1.0); }
            });
            elements.volumeSlider.addEventListener('input', (e) => updateVolume(e.target.value));

            // 环境音音量：独立于人声。环境音是循环的，所以这里点静音就等于「关掉环境音」，
            // 不用再跑去设置面板。（事件音很短，不给它单独的悬浮控件。）
            const updateAmbientVolume = (val, save = true) => {
                val = parseFloat(val); if (isNaN(val)) return;
                val = Math.max(0, Math.min(1.0, val));
                elements.ambientSlider.value = val;
                syncRangeFill(elements.ambientSlider);
                const icon = elements.ambientBtn.querySelector('i');
                if (icon) icon.className = val === 0 ? 'fa-solid fa-ban' : 'fa-solid fa-music';
                if (save) {
                    AmbientPlayer.setVolume(val);   // 会写进 settings 并立即作用于正在播的环境音
                    if (val > 0) lastAmbientVolume = val;
                }
            };
            elements.ambientBtn.addEventListener('click', () => {
                const s = getSettings();
                if (parseFloat(s.ambientSoundVolume ?? 0.4) > 0) {
                    lastAmbientVolume = parseFloat(s.ambientSoundVolume ?? 0.4);
                    updateAmbientVolume(0);
                } else { updateAmbientVolume(lastAmbientVolume || 0.4); }
            });
            elements.ambientSlider.addEventListener('input', (e) => updateAmbientVolume(e.target.value));

            const setupInlineEdit = (btnEl, currentValueGetter, valSetter) => {
                btnEl.addEventListener('contextmenu', (e) => {
                    e.preventDefault();
                    if (btnEl.querySelector('input')) return;
                    const originalHTML = btnEl.innerHTML;
                    const input = document.createElement('input');
                    input.type = 'number'; input.className = 'breezetts2-inline-edit-input';
                    input.value = currentValueGetter(); input.step = '0.1';
                    btnEl.innerHTML = ''; btnEl.appendChild(input);
                    input.focus(); input.select();
                    const finishEdit = (save) => {
                        btnEl.innerHTML = originalHTML;
                        if (save) {
                            let val = parseFloat(input.value);
                            if (btnEl === elements.volumeBtn && val > 2.0) { val = val / 100.0; }
                            valSetter(val);
                        }
                    };
                    input.addEventListener('keydown', (e) => {
                        if (e.key === 'Enter') { e.preventDefault(); finishEdit(true); }
                        if (e.key === 'Escape') finishEdit(false);
                    });
                    input.addEventListener('blur', () => finishEdit(false));
                });
            };
            setupInlineEdit(elements.speedBtn, () => parseFloat(getSettings().speed || 1.0), updateSpeed);
            setupInlineEdit(elements.volumeBtn, () => parseFloat(getSettings().volume || 1.0), updateVolume);
            setupInlineEdit(elements.ambientBtn, () => parseFloat(getSettings().ambientSoundVolume ?? 0.4), updateAmbientVolume);

            const setupPopup = (areaClass, popupEl) => {
                const area = container.querySelector(`.${areaClass}`);
                const show = () => {
                    if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
                    // 三个弹窗同时只留一个
                    [elements.speedPopup, elements.volumePopup, elements.ambientPopup]
                        .forEach(p => { if (p && p !== popupEl) p.classList.remove('visible'); });
                    popupEl.classList.add('visible');
                };
                const hide = () => { hideTimer = setTimeout(() => { popupEl.classList.remove('visible'); }, 500); };
                area.addEventListener('mouseenter', show);
                area.addEventListener('mouseleave', hide);
                popupEl.addEventListener('mouseenter', show);
                popupEl.addEventListener('mouseleave', hide);
            };
            setupPopup('breezetts2-player-speed-area', elements.speedPopup);
            setupPopup('breezetts2-player-volume-area', elements.volumePopup);
            setupPopup('breezetts2-player-ambient-area', elements.ambientPopup);

            elements.topArea.addEventListener('mousedown', (e) => {
                if (e.target.closest('.breezetts2-ctrl-btn') || e.target.closest('.breezetts2-player-close') || e.target.closest('.breezetts2-player-speed-area') || e.target.closest('.breezetts2-player-volume-area') || e.target.closest('.breezetts2-player-ambient-area')) return;
                dragInfo.isDragging = true; dragInfo.startX = e.clientX; dragInfo.startY = e.clientY;
                const rect = container.getBoundingClientRect();
                dragInfo.initialLeft = rect.left; dragInfo.initialTop = rect.top;
                container.style.transform = 'none';
                container.style.left = dragInfo.initialLeft + 'px';
                container.style.top = dragInfo.initialTop + 'px';
                container.style.bottom = 'auto';
                container.style.right = 'auto';
            });
            document.addEventListener('mousemove', (e) => {
                if (!dragInfo.isDragging) return;
                const dx = e.clientX - dragInfo.startX;
                const dy = e.clientY - dragInfo.startY;
                container.style.left = (dragInfo.initialLeft + dx) + 'px';
                container.style.top = (dragInfo.initialTop + dy) + 'px';
            });
            document.addEventListener('mouseup', () => { dragInfo.isDragging = false; });

            elements.btnPrev.addEventListener('click', () => navigateFloor(-1));
            elements.btnNext.addEventListener('click', () => navigateFloor(1));
        }

        function formatTime(seconds) {
            if (!seconds || isNaN(seconds)) return '0:00';
            const m = Math.floor(seconds / 60);
            const s = Math.floor(seconds % 60);
            return `${m}:${s.toString().padStart(2, '0')}`;
        }

        function updateProgress(elapsed, total) {
            if (!container || !container.classList.contains('visible')) return;
            currentTotalDuration = total;
            const percent = total > 0 ? Math.min(1, Math.max(0, elapsed / total)) : 0;
            elements.progress.value = Math.floor(percent * 1000);
            elements.progress.style.setProperty('--value', `${percent * 100}%`);
            elements.timeCurr.textContent = formatTime(elapsed);
            elements.timeLeft.textContent = '-' + formatTime(total - elapsed);
        }

        function updatePlayState(isPlaying) {
            if (!container) return;
            elements.btnPlay.innerHTML = isPlaying ? '<i class="fa-solid fa-pause"></i>' : '<i class="fa-solid fa-play"></i>';
        }

        function updateInfo(data) {
            if (!container) return;
            if (data.name) elements.name.textContent = data.name;
            if (data.text) {
                const text = data.text;
                elements.currText.textContent = text;
                elements.currText.classList.remove('marquee');
                elements.currText.style.animationDuration = '0s';
                setTimeout(() => {
                    const parent = elements.currText.parentElement;
                    if (elements.currText.scrollWidth > parent.clientWidth + 5) {
                    const safeText = escapeHtml(text);
                    elements.currText.innerHTML = `${safeText} <span style="margin-right:50px;"></span>${safeText}`;
                        elements.currText.classList.add('marquee');
                        const duration = Math.max(10, Math.floor(elements.currText.scrollWidth / 40));
                        elements.currText.style.animationDuration = `${duration}s`;
                    }
                }, 50);
            }
            if (data.avatarUrl) {
                const cover = container.querySelector('.breezetts2-player-cover');
                if (cover) {
                    // 如果 img 被之前的 onerror 挤出 DOM，重新放回去
                    if (!cover.contains(elements.avatar)) {
                        cover.innerHTML = '';
                        cover.appendChild(elements.avatar);
                    }
                    // 用 JS 安全绑定 onerror
                    elements.avatar.onerror = () => {
                        elements.avatar.style.display = 'none';
                        cover.innerHTML = '<i class="fa-solid fa-music"></i>';
                    };
                    elements.avatar.src = data.avatarUrl;
                    elements.avatar.style.display = 'block';
                }
            }
        }

        function navigateFloor(direction) {
            if (!currentPlayback.msg) return;
            const currentMsg = currentPlayback.msg;
            const allMes = Array.from(document.querySelectorAll('.mes[is_user="false"]'));
            const currentIndex = allMes.indexOf(currentMsg);
            if (currentIndex === -1) return;
            let targetMsg = null;
            let iterIndex = currentIndex + direction;
            while (iterIndex >= 0 && iterIndex < allMes.length) {
                const tempMsg = allMes[iterIndex];
                if (tempMsg.querySelector('.breezetts2-play')) { targetMsg = tempMsg; break; }
                iterIndex += direction;
            }
            if (targetMsg) {
                const btn = targetMsg.querySelector('.breezetts2-play');
                if (btn) btn.click();
            } else {
                if (window.toastr) window.toastr.info(direction === 1 ? '已经是最后一个有效楼层' : '已经是第一个有效楼层');
            }
        }

        function show(msg, controller) {
            init();
            const settings = getSettings();
            if (settings.showFloatingPlayer === false) {
                globalController = controller; // 仍然保存控制器以便外部控制
                return; // 不显示 UI
            }
            globalController = controller;
            const speed = parseFloat(settings.speed || 1.0);
            const volume = parseFloat(settings.volume || 1.0);
            elements.speedBtn.textContent = speed.toFixed(1) + 'x';
            elements.speedSlider.value = speed;
            elements.volumeSlider.value = volume;
            lastVolume = volume > 0 ? volume : (lastVolume || 1.0);
            const vIcon = elements.volumeBtn.querySelector('i');
            if (vIcon) {
                if (volume === 0) vIcon.className = 'fa-solid fa-volume-xmark';
                else if (volume < 0.5) vIcon.className = 'fa-solid fa-volume-low';
                else vIcon.className = 'fa-solid fa-volume-high';
            }
            // 环境音按钮状态也要跟着设置同步（可能刚在设置面板里改过）
            const ambientVolume = Math.max(0, Math.min(1, parseFloat(settings.ambientSoundVolume ?? 0.4)));
            elements.ambientSlider.value = ambientVolume;
            if (ambientVolume > 0) lastAmbientVolume = ambientVolume;
            const aIcon = elements.ambientBtn.querySelector('i');
            if (aIcon) aIcon.className = ambientVolume === 0 ? 'fa-solid fa-ban' : 'fa-solid fa-music';
            const nameEl = msg.querySelector('.ch_name');
            const avatarEl = msg.querySelector('.avatar img');
            updateInfo({ name: nameEl ? nameEl.textContent.trim() : 'Unknown', avatarUrl: avatarEl ? avatarEl.src : null, text: '正在缓冲...' });
            container.classList.add('visible');
        }

        function hide() {
            if (container) {
                container.classList.remove('visible');
                if (globalController) { globalController.pause(); }
                globalController = null;
            }
        }

        return { show, hide, updateProgress, updatePlayState, updateInfo };
    })();

    async function streamInferAndPlay(msg, lines, triggerBtn, isSilent, { inferEpoch, gEpoch, onFinish } = {}) {
        const settings = getSettings();
        const mesId = getMessageId(msg);
        if (!mesId) {
            if (typeof onFinish === 'function') onFinish();
            return [];
        }
        const list = [];
        const skipCount = settings.streamingSkipCount || 1;
        let currentInferIndex = 0; let currentPlayIndex = 0;
        let isPlaying = false; let currentAudio = null;
        let inferDone = false;
        let streamCompletedDuration = 0; // 已播完句子的累计时长
        // 语音事件间隔用：上一句播完的时刻与角色。
        // pendingGapFrom 为 null 表示「不需要施加间隔」（首次播放、拖动进度等）。
        let pendingGapFrom = null;
        let pendingGapPrevChar = null;
        const sessionId = Date.now();
        const isStillValid = () => (
            inferEpoch == null
                ? (inferenceLocks.has(mesId) && (!msg || msg.isConnected))
                : (isInferActive(mesId, inferEpoch, gEpoch) && (!msg || msg.isConnected))
        );

        const playNextAudio = async () => {
            const waitForContent = () => {
                return new Promise(resolve => {
                    const checkInterval = setInterval(() => {
                        if (currentPlayback.sessionId !== sessionId) { clearInterval(checkInterval); resolve('aborted'); }
                        else if (currentPlayIndex < list.length) { clearInterval(checkInterval); resolve(); }
                        else if (inferDone) { clearInterval(checkInterval); resolve('done'); }
                    }, 50);
                });
            };
            const waitResult = await waitForContent();
            if (waitResult === 'aborted') {
                return;
            }
            if (waitResult === 'done' || currentPlayIndex >= list.length) {
                AmbientPlayer.stop();
                if (typeof currentPlayback.stop === 'function') currentPlayback.stop();
                clearPlayingInMessage(msg);
                attachBottomProgress(null);
                return;
            }

            // 间隔在这里施加，而不是在上一句的 onended 里：流式推理时下一句
            // 可能还没合成好，那时拿不到下一句的角色，间隔会被整个跳过。
            if (pendingGapFrom !== null) {
                const prevChar = pendingGapPrevChar;
                const endedAt = pendingGapFrom;
                pendingGapFrom = null; pendingGapPrevChar = null;
                const cur = list[currentPlayIndex];
                const gapSec = getSegmentGap(prevChar, cur && cur.character);
                if (gapSec > 0) {
                    // 等待下一句合成的时间本身已经算作停顿了，不要叠加，
                    // 否则推理慢的时候会出现「等合成 + 再等间隔」的双重空档。
                    const alreadyWaitedSec = (performance.now() - endedAt) / 1000;
                    const waitMs = Math.max(0, (gapSec - alreadyWaitedSec) * 1000);
                    if (waitMs > 0) {
                        await new Promise(r => setTimeout(r, waitMs));
                        if (currentPlayback.sessionId !== sessionId) { return; } // 等待期间被中断/切走
                    }
                }
            }

            const item = list[currentPlayIndex];
            if (!item) {
                console.warn('[MoonVoice] Streaming: invalid item at index', currentPlayIndex);
                currentPlayIndex++; playNextAudio(); return;
            }
            if (currentAudio) { currentAudio.pause(); currentAudio.onended = null; currentAudio.onerror = null; currentAudio.src = ''; }
            currentAudio = new Audio(item.blobUrl);
            currentPlayback.audio = currentAudio;
            currentPlayback.msg = msg; currentPlayback.mesId = mesId;
            currentPlayback.index = currentPlayIndex; currentPlayback.sessionId = sessionId;
            lastPlayedCharacter = item.character || null;
            const vol = parseFloat(settings.volume || 1.0);
            currentAudio.volume = Math.max(0, Math.min(1, vol));
            currentAudio.playbackRate = parseFloat(settings.speed || 1.0);
            routeMediaElement(currentAudio);
            const encT = utf8ToBase64(item.text);
            const encC = utf8ToBase64(item.character || '');
            clearPlayingInMessage(msg);
            setLinePlayingByEncoded(msg, encT, encC, true);
            const avatarEl = msg.querySelector('.avatar img');
            let displayChar = item.character || 'Unknown';
            if (displayChar.toLowerCase() === 'narrator' && avatarEl) {
                const nameEl = msg.querySelector('.ch_name');
                if (nameEl) displayChar = nameEl.textContent.trim();
            }
            TTSPlayerWindow.updateInfo({ name: displayChar, text: item.text, avatarUrl: avatarEl ? avatarEl.src : null });
            clearScrollVfxTimer();
            attachBottomProgress(currentAudio);
            attachDialogueMarquee(currentAudio, msg, encT, encC);
            SceneVfx.attachAudio(currentAudio, 'voice');
            AmbientPlayer.playScene(item.scene || null, { emotion: item.emotion, text: item.text, isNarrator: isNarratorSpeaker(item.character) });
            TextVfx.scheduleForPlayback(currentAudio, { text: item.text, emotion: item.emotion, scene: item.scene, ambientScene: AmbientPlayer.getActiveNames() });
            currentAudio.onended = () => {
                if (isFinite(currentAudio.duration) && currentAudio.duration > 0) streamCompletedDuration += currentAudio.duration;        
                setLinePlayingByEncoded(msg, encT, encC, false);
                markLineRegenReady(msg, encT, encC);
                
                const mySessionId = sessionId; // 捕获当前会话ID
                if (currentPlayback.sessionId === mySessionId) {
                    // 间隔不在这里等。流式推理时下一句往往还没合成好，
                    // 此刻 list[currentPlayIndex + 1] 是 undefined（角色未知），
                    // 间隔会被整个跳过。改为记下播完的时刻，交给 playNextAudio
                    // 在下一句真正就绪之后再等（并把合成耗时算进间隔里）。
                    pendingGapFrom = performance.now();
                    pendingGapPrevChar = item.character || null;
                    currentPlayIndex++;
                    playNextAudio();
                }
            };
            currentAudio.onerror = () => {
                console.error('[MoonVoice] Streaming track error at index:', currentPlayIndex);
                setLinePlayingByEncoded(msg, encT, encC, false);

                currentPlayIndex++; playNextAudio();
            };
            
            currentAudio.addEventListener('timeupdate', () => {
                if (isFinite(currentAudio.duration) && currentAudio.duration > 0) {
                    TTSPlayerWindow.updateProgress(streamCompletedDuration + currentAudio.currentTime, streamCompletedDuration + currentAudio.duration);
                }
            });
            
            try { await currentAudio.play(); } catch (e) {
                if (e.name === 'NotAllowedError') { if (window.toastr) window.toastr.warning('浏览器已拦截自动播放，请先点击页面任意处'); return; }
                currentPlayIndex++; playNextAudio();
            }
        };

        const inferLoop = async () => {
            try {
                while (currentInferIndex < lines.length) {
                    if (!isStillValid()) {
                        return;
                    }
                    const line = lines[currentInferIndex];
                    const liveVoice = resolveLiveVoiceForCharacter(line.character, line.voice, line.voiceTag);
                    if (!liveVoice) { currentInferIndex++; continue; }
                    const lineEncT = utf8ToBase64(line.text);
                    const lineEncC = utf8ToBase64(line.character || '');
                    setLineGenerating(msg, lineEncT, lineEncC, true);
                    try {
                        const record = await ensureAudioRecord({ text: line.text, character: line.character, voice: liveVoice, emotion: line.emotion, priority: 'low', mesId });
                        if (!isStillValid()) return;
                        if (!record) { currentInferIndex++; continue; }
                        markLineRegenReady(msg, lineEncT, lineEncC);
                        const blobUrl = URL.createObjectURL(record.blob);
                        const newItem = { text: line.text, character: line.character, scene: line.scene || null, voice: record.voice || liveVoice, hash: record.hash, blobUrl };
                        list.push(newItem);
                        audioCache[mesId] = list;
                        if (window.toastr && !isSilent) {
                            const progress = Math.round(((currentInferIndex + 1) / lines.length) * 100);
                            const msgText = `推理进度: ${currentInferIndex + 1}/${lines.length} (${progress}%)`;
                            try { window.toastr.info(msgText); } catch (e) { console.warn('[MoonVoice] 弹窗通知失败:', e); }
                        }
                        if (list.length >= skipCount && !isPlaying) {
                            isPlaying = true; currentPlayIndex = 0; currentPlayback.sessionId = sessionId;
                            currentPlayback.controller = {
                                pause: () => { if (currentAudio) currentAudio.pause(); AmbientPlayer.pause(); },
                                play: () => { if (currentAudio) currentAudio.play(); AmbientPlayer.resume(); },
                                seek: (percent) => {
                                    const targetTime = list.length * percent;
                                    const targetIndex = Math.min(Math.floor(targetTime), list.length - 1);
                                    if (targetIndex === currentPlayIndex && currentAudio) { currentAudio.currentTime = targetTime - targetIndex; }
                                    else { currentPlayIndex = targetIndex; playNextAudio(); }
                                }
                            };
                            TTSPlayerWindow.show(msg, currentPlayback.controller);
                            playNextAudio();
                        }
                    } catch (e) {
                        if (!isTtsCancelError(e)) console.error('[MoonVoice] 流式推理失败:', e);
                    } finally {
                        setLineGenerating(msg, lineEncT, lineEncC, false);
                    }
                    currentInferIndex++;
                    if (currentInferIndex >= lines.length && !isPlaying && list.length > 0 && isStillValid()) {
                        inferDone = true; isPlaying = true; currentPlayIndex = 0; currentPlayback.sessionId = sessionId;
                        currentPlayback.controller = {
                            pause: () => { if (currentAudio) currentAudio.pause(); AmbientPlayer.pause(); },
                            play: () => { if (currentAudio) currentAudio.play(); AmbientPlayer.resume(); },
                            seek: (percent) => {
                                const targetTime = list.length * percent;
                                const targetIndex = Math.min(Math.floor(targetTime), list.length - 1);
                                if (targetIndex === currentPlayIndex && currentAudio) { currentAudio.currentTime = targetTime - targetIndex; }
                                else { currentPlayIndex = targetIndex; playNextAudio(); }
                            }
                        };
                        TTSPlayerWindow.show(msg, currentPlayback.controller);
                        playNextAudio();
                    }
                }
            } finally {
                inferDone = true;
                if (typeof onFinish === 'function') onFinish();
            }
        };
        inferLoop();
        return list;
    }

    async function inferMessageAudios(msg, triggerBtn, isSilent = false) {
        if (!msg) return;
        const mesId = getMessageId(msg);
        if (!mesId) return;
        if (audioCache[mesId] && audioCache[mesId].length) {
            const settings = getSettings();
            if (settings.streamingPlay) {
                audioCache[mesId].forEach(item => { if (item.blobUrl) URL.revokeObjectURL(item.blobUrl); });
                delete audioCache[mesId];
            } else { return audioCache[mesId]; }
        }
        if (inferenceLocks.has(mesId)) {
            return audioCache[mesId] || [];
        }
        inferenceLocks.add(mesId);
        const myGlobalEpoch = globalInferEpoch;
        const myEpoch = (mesInferEpochs.get(mesId) || 0) + 1;
        mesInferEpochs.set(mesId, myEpoch);

        let iconEl = null; let originalIconClass = '';
        if (triggerBtn) {
            triggerBtn.classList.add('disabled');
            iconEl = triggerBtn.querySelector('i');
            if (iconEl) { originalIconClass = iconEl.className; iconEl.className = 'fa-solid fa-spinner fa-spin'; }
        } else {
            const inferBtn = msg.querySelector('.breezetts2-infer');
            if (inferBtn) inferBtn.classList.add('breezetts2-inferring');
        }

        let cleanedUp = false;
        const cleanupLockAndUi = () => {
            if (cleanedUp) return;
            cleanedUp = true;
            if (mesInferEpochs.get(mesId) === myEpoch) {
                mesInferEpochs.delete(mesId);
                inferenceLocks.delete(mesId);
            }
            if (triggerBtn) {
                triggerBtn.classList.remove('disabled');
                if (iconEl && originalIconClass) { iconEl.className = originalIconClass; }
            } else {
                const inferBtn = msg.querySelector('.breezetts2-infer');
                if (inferBtn) inferBtn.classList.remove('breezetts2-inferring');
            }
        };

        const settings = getSettings();
        let handoffToStream = false;
        try {
            const lines = collectVNLinesFromMessage(msg);
            const list = [];
            const unvoicedCount = lines.filter(l => !l.voice).length;
            if (!lines.length) {
                if (!isSilent && window.toastr) {
                    const modeHint = settings.parsingMode === 'rp' ? '未发现引号对话内容，请检查RP模式及消息文本'
                        : settings.parsingMode === 'audiobook' ? '未发现可朗读的文本内容'
                        : '未在消息中发现符合格式的 [角色] 文本，请检查是否为 GAL 模式及剧本格式';
                    window.toastr.warning(modeHint);
                }
                return [];
            } else if (unvoicedCount === lines.length) {
                if (!isSilent && window.toastr) window.toastr.warning('发现角色对话但均未在配置表格中关联配音，请先点击配置绑定音色');
                return [];
            }
            if (settings.streamingPlay) {
                const skipCount = settings.streamingSkipCount || 1;
                if (window.toastr && !isSilent) { window.toastr.info(`流式推理播放模式已启用（每推理 ${skipCount} 句后开始播放）`); }
                handoffToStream = true;
                return await streamInferAndPlay(msg, lines, triggerBtn, isSilent, {
                    inferEpoch: myEpoch,
                    gEpoch: myGlobalEpoch,
                    onFinish: cleanupLockAndUi,
                });
            }

            for (const line of lines) {
                if (!isInferActive(mesId, myEpoch, myGlobalEpoch) || (msg && !msg.isConnected)) {
                    break;
                }
                const liveVoice = resolveLiveVoiceForCharacter(line.character, line.voice, line.voiceTag);
                const lineEncT = utf8ToBase64(line.text);
                const lineEncC = utf8ToBase64(line.character || '');
                setLineGenerating(msg, lineEncT, lineEncC, true);
                try {
                    if (!liveVoice) continue;
                    const record = await ensureAudioRecord({ text: line.text, character: line.character, voice: liveVoice, emotion: line.emotion, priority: 'low', mesId });
                    if (!isInferActive(mesId, myEpoch, myGlobalEpoch)) break;
                    if (!record) continue;
                    markLineRegenReady(msg, lineEncT, lineEncC);
                    const blobUrl = URL.createObjectURL(record.blob);
                    list.push({ text: line.text, character: line.character, scene: line.scene || null, voice: record.voice || liveVoice, hash: record.hash, blobUrl });
                } catch (e) {
                    if (!isTtsCancelError(e)) console.error('[MoonVoice] 单句推理失败:', e);
                } finally {
                    setLineGenerating(msg, lineEncT, lineEncC, false);
                }
            }
            if (isInferActive(mesId, myEpoch, myGlobalEpoch)) {
                audioCache[mesId] = list;
                return list;
            }
            list.forEach(item => { if (item?.blobUrl) { try { URL.revokeObjectURL(item.blobUrl); } catch (e) { } } });
            return [];
        } finally {
            if (!handoffToStream) {
                cleanupLockAndUi();
            }
        }
    }

    function playMessageQueue(msg, triggerBtn) {
        if (!msg || getSettings().ttsEnabled === false) return;
        SceneVfx.resumeAudio();
        const mesId = getMessageId(msg);
        if (!mesId) return;
        if (inferenceLocks.has(mesId)) { return; }

        (async () => {
            let queue = audioCache[mesId] || [];
            if (!queue.length) {
                await inferMessageAudios(msg, null, true);
                queue = audioCache[mesId] || [];
                if (!queue.length) { return; }
            }
            if (typeof currentPlayback.stop === 'function') { currentPlayback.stop(); } else if (currentPlayback.audio) { try { currentPlayback.audio.pause(); } catch (e) { } }
            clearPlayingInMessage(currentPlayback.msg);

            const playlist = [];
            let totalDuration = 0;
            const loadDuration = (blobUrl) => new Promise((resolve) => {
                const a = new Audio(blobUrl);
                a.onloadedmetadata = () => resolve(a.duration);
                a.onerror = () => resolve(0);
                setTimeout(() => resolve(0), 1000);
            });
            // 并行获取所有句子的时长（blob 均为本地资源，无带宽压力），避免逐句串行等待
            const durations = await Promise.all(queue.map(item => loadDuration(item.blobUrl)));
            for (let i = 0; i < queue.length; i++) {
                const item = queue[i];
                const dur = durations[i];
                playlist.push({ ...item, index: i, duration: dur, startOffset: totalDuration });
                totalDuration += dur;
            }

            if (totalDuration === 0) { if (window.toastr) window.toastr.error('音频时长获取失败'); return; }
            const settings = getSettings();
            let currentIndex = 0; let currentAudio = null;
            const currentQueueId = Date.now();
            currentPlayback.sessionId = currentQueueId;

            (function buildSceneSegments() {
                // 分段只针对环境音。事件音是"过客"，对分段透明——否则中间夹一行
                // [敲门] 会把「乡村清晨…乡村清晨」切成两段，环境音在事件前后会被
                // 停掉再重新淡入。事件音越密，环境音重启越频繁。
                let i = 0;
                while (i < playlist.length) {
                    if (AmbientPlayer.isEventScene(playlist[i].scene)) {
                        // 事件音不该"起一段"，给它一个只含自己的空段即可
                        playlist[i].sceneSegStart = i;
                        playlist[i].sceneSegEnd = i;
                        i++;
                        continue;
                    }
                    const scene = playlist[i].scene;
                    let j = i;
                    while (j < playlist.length
                           && (playlist[j].scene === scene || AmbientPlayer.isEventScene(playlist[j].scene))) j++;
                    for (let k = i; k < j; k++) { playlist[k].sceneSegStart = i; playlist[k].sceneSegEnd = j - 1; }
                    i = j;
                }
            })();

            const playTrack = (index, seekTime = 0) => {
                if (currentPlayback.sessionId !== currentQueueId) return;
                if (index >= playlist.length) {
                    currentPlayback.stop();
                    clearPlayingInMessage(msg);
                    attachBottomProgress(null);
                    return;
                }
                currentIndex = index;
                const item = playlist[index];
                if (currentAudio) { currentAudio.pause(); currentAudio.onended = null; currentAudio.onerror = null; currentAudio.src = ''; }
                const audio = new Audio(item.blobUrl);
                currentAudio = audio;
                currentPlayback.audio = audio;
                currentPlayback.msg = msg; currentPlayback.mesId = mesId;
                currentPlayback.index = index; currentPlayback.playlist = playlist;
                currentPlayback.totalDuration = totalDuration;
                lastPlayedCharacter = item.character || null;
                const vol = parseFloat(settings.volume || 1.0);
                audio.volume = Math.max(0, Math.min(1, vol));
                audio.playbackRate = parseFloat(settings.speed || 1.0);
                routeMediaElement(audio);
                const vfxCtx = { emotion: item.emotion, text: item.text, isNarrator: isNarratorSpeaker(item.character) };
                if (AmbientPlayer.isEventScene(item.scene)) {
                    // 事件音每次出现都要触发，与"分段起点"无关——它只是一次性的叠音
                    AmbientPlayer.playScene(item.scene || null, vfxCtx);
                } else if (getSettings().ambientLoopByScene) {
                    if (index === item.sceneSegStart) {
                        console.log('[MoonVoice][Ambient] LoopByScene: START scene=' + item.scene + ' seg=[' + item.sceneSegStart + ',' + item.sceneSegEnd + ']');
                    }
                    // 同名循环轨在 _playAmbient 内保持不断流，同时逐句推进衰减计数与 R 级 4 条静音
                    AmbientPlayer.playScene(item.scene || null, vfxCtx);
                } else { AmbientPlayer.playScene(item.scene || null, vfxCtx); }

                if (seekTime > 0) { audio.currentTime = seekTime; }
                const encT = utf8ToBase64(item.text);
                const encC = utf8ToBase64(item.character || '');
                clearPlayingInMessage(msg);
                setLinePlayingByEncoded(msg, encT, encC, true);
                const avatarEl = msg.querySelector('.avatar img');
                let displayChar = item.character || 'Unknown';
                if (displayChar.toLowerCase() === 'narrator' && avatarEl) { const nameEl = msg.querySelector('.ch_name'); if (nameEl) displayChar = nameEl.textContent.trim(); }
                TTSPlayerWindow.updateInfo({ name: displayChar, text: item.text, avatarUrl: avatarEl ? avatarEl.src : null });
                clearScrollVfxTimer();
                attachBottomProgress(audio, () => [item.startOffset + audio.currentTime, totalDuration]);
                attachDialogueMarquee(audio, msg, encT, encC);
                SceneVfx.attachAudio(audio, 'voice');
                TextVfx.scheduleForPlayback(audio, { text: item.text, emotion: item.emotion, scene: item.scene, ambientScene: AmbientPlayer.getActiveNames() });


                audio.addEventListener('timeupdate', () => {
                    const elapsed = item.startOffset + audio.currentTime;
                    TTSPlayerWindow.updateProgress(elapsed, totalDuration);
                });
                audio.addEventListener('play', () => TTSPlayerWindow.updatePlayState(true));
                audio.addEventListener('pause', () => TTSPlayerWindow.updatePlayState(false));

                audio.onended = () => {
                    setLinePlayingByEncoded(msg, encT, encC, false);
                    markLineRegenReady(msg, encT, encC);
                    if (getSettings().ambientLoopByScene) {
                        const isLastInSeg = (index === item.sceneSegEnd);
                        const isLastTrack = (index + 1 >= playlist.length);
                        if (isLastInSeg || isLastTrack) { AmbientPlayer.stop(); }
                    } else {
                        if (index + 1 >= playlist.length) { AmbientPlayer.stop(); } else { AmbientPlayer.stopImmediate(); }
                    }
                    
                    const myQueueId = currentQueueId; // 捕获当前队列ID
                    const nextItem = playlist[index + 1];
                    // 最后一句之后不加间隔：后面要么是播放结束，要么由消息续播自己控制节奏
                    const gap = nextItem ? getSegmentGap(item.character, nextItem.character) : 0;
                    runAfterSegmentGap(gap, () => {
                        if (currentPlayback.sessionId === myQueueId) { // 确保还是同一个播放队列
                            playTrack(index + 1);
                        }
                    });
                };
                audio.onerror = () => { console.error('[MoonVoice] 音频轨道错误'); playTrack(index + 1); };
                audio.play().catch(e => {
                    console.error('[MoonVoice] 自动播放被阻止', e);
                    if (e.name === 'NotAllowedError') {
                        if (window.toastr) window.toastr.warning('浏览器已拦截自动播放，请先点击页面任意处，或手动点击播放按钮');
                        return;
                    }
                    playTrack(index + 1);
                });
            };

            const controller = {
                seek: (percent) => {
                    const targetTime = totalDuration * percent;
                    let targetIndex = 0; let offsetInTrack = 0;
                    for (let i = 0; i < playlist.length; i++) {
                        const track = playlist[i];
                        if (targetTime >= track.startOffset && targetTime < (track.startOffset + track.duration)) {
                            targetIndex = i; offsetInTrack = targetTime - track.startOffset; break;
                        }
                    }
                    if (percent >= 0.99) { targetIndex = playlist.length - 1; offsetInTrack = playlist[targetIndex].duration - 0.1; }
                    if (targetIndex === currentIndex && currentAudio) { currentAudio.currentTime = offsetInTrack; } else { playTrack(targetIndex, offsetInTrack); }
                },
                pause: () => { if (currentAudio) currentAudio.pause(); AmbientPlayer.pause(); },
                play: () => { if (currentAudio) currentAudio.play(); AmbientPlayer.resume(); }
            };
            currentPlayback.controller = controller;
            TTSPlayerWindow.show(msg, controller);
            playTrack(0);
        })().catch(e => {
            console.error('[MoonVoice] playMessageQueue error:', e);
            if (window.toastr) window.toastr.error('播放队列出错: ' + e.message);
        });
    }

    async function autoPlayMessage(msg) {
        if (!msg) return;
        const mesId = getMessageId(msg);
        if (!mesId) return;
        if (currentPlayback.audio && !currentPlayback.audio.paused) { return; }
        const queue = audioCache[mesId] || [];
        if (!queue.length) { return; }
        // 跨消息续播也走同一套间隔：上一条消息的最后一句与这一条的第一句之间同样要停顿，
        // 否则连着两条消息会读成一整段没有断句的独白。
        const gap = getSegmentGap(lastPlayedCharacter, queue[0] && queue[0].character);
        runAfterSegmentGap(gap, () => {
            try { playMessageQueue(msg, null); } catch (e) { console.warn('[MoonVoice] AutoPlay: playMessageQueue threw synchronously:', e); }
        });
    }

    function refreshAllMessages() {
        const enabled = isPluginEnabled();
        document.querySelectorAll('.mes[is_user="false"]').forEach(msg => {
            if (!enabled) {
                msg.querySelectorAll('.breezetts2-msg-btns').forEach(el => el.remove());
            }
            const mesText = msg.querySelector('.mes_text');
            if (mesText) {
                mesText.querySelectorAll('.breezetts2-voice-icon, .breezetts2-char-badge, .breezetts2-kaomoji-stage, .mv-para-illus-btn').forEach(el => el.remove());
                mesText.querySelectorAll('.breezetts2-inline-play, .breezetts2-inline-regen, .breezetts2-dialogue, .breezetts2-dialogue-viewport, .breezetts2-dialogue-inner').forEach(el => {
                    if (el.classList.contains('breezetts2-dialogue') || el.classList.contains('breezetts2-dialogue-viewport') || el.classList.contains('breezetts2-dialogue-inner')) { el.replaceWith(...el.childNodes); } else { el.remove(); }
                });
                delete mesText.dataset.breezetts2Injected;
                delete mesText.dataset.mvParaInjected;
            }
            if (!enabled) return;
            injectMessageButtons(msg);
            injectInlineButtons(msg, true);
        });
    }

    // ==================== 更新检查 ====================
    const UPDATE_CHECKER = (() => {
        const REMOTE_MANIFEST_URL = 'https://raw.githubusercontent.com/shuoshuo1234/st-moonvoice-tts/main/manifest.json';
        const CHECK_INTERVAL_HOURS = 24;
        let hasUpdate = false;
        let remoteVersion = null;
        let currentVersion = null;

        function parseVersionParts(ver) {
            return (String(ver || '').match(/\d+/g) || []).map(Number);
        }

        function isRemoteNewer(localVer, remVer) {
            const currentParts = parseVersionParts(localVer);
            const remoteParts = parseVersionParts(remVer);
            const maxLen = Math.max(currentParts.length, remoteParts.length);
            for (let i = 0; i < maxLen; i++) {
                const c = currentParts[i] || 0;
                const r = remoteParts[i] || 0;
                if (r > c) return true;
                if (r < c) return false;
            }
            return false;
        }

        async function getCurrentVersion() {
            if (currentVersion) return currentVersion;
            try {
                const response = await fetchWithTimeout(`${extensionFolderPath}manifest.json?t=${Date.now()}`, { cache: 'no-store' });
                if (response.ok) {
                    const data = await response.json();
                    currentVersion = data.version || '1.0.0';
                } else {
                    currentVersion = '1.0.0';  
                }
            } catch (e) {
                currentVersion = '1.0.0';
            }
            return currentVersion;
        }

        async function checkUpdate(retryCount = 1) {
            if (!REMOTE_MANIFEST_URL) return;
            try {
                const lastCheck = localStorage.getItem('breezetts2_last_update_check');
                const now = Date.now();
                if (lastCheck && (now - parseInt(lastCheck)) < CHECK_INTERVAL_HOURS * 3600 * 1000) {
                    const cachedResult = localStorage.getItem('breezetts2_update_available');
                    if (cachedResult === 'true') {
                        remoteVersion = localStorage.getItem('breezetts2_remote_version');
                        const localVer = await getCurrentVersion();
                        if (remoteVersion && isRemoteNewer(localVer, remoteVersion)) {
                            hasUpdate = true;
                            updateUI();
                        } else {
                            localStorage.setItem('breezetts2_update_available', 'false');
                        }
                    }
                    return;
                }

                const [localVer, response] = await Promise.all([
                    getCurrentVersion(),
                    fetchWithTimeout(REMOTE_MANIFEST_URL, { method: 'GET', cache: 'no-cache' })
                ]);
                
                if (!response.ok) return;
                const data = await response.json();
                if (!data.version) return;
                
                remoteVersion = data.version;
                localStorage.setItem('breezetts2_last_update_check', String(now));
                localStorage.setItem('breezetts2_remote_version', remoteVersion);

                hasUpdate = isRemoteNewer(localVer, remoteVersion);
                localStorage.setItem('breezetts2_update_available', String(hasUpdate));
                
                if (currentVersion) {
                    localStorage.setItem('breezetts2_local_version', currentVersion);
                }                

                if (hasUpdate) {
                    console.log('[MoonVoice] 发现新版本:', remoteVersion, '当前:', localVer);
                    updateUI();
                }
            } catch (e) {
                if (retryCount > 0 && e.message !== 'Request timeout') {
                    setTimeout(() => checkUpdate(retryCount - 1), 1000);
                    return;
                }
                console.warn('[MoonVoice] 更新检查失败:', e);
            }
        }

        function updateUI() {
            const drawerToggle = document.querySelector('#breezetts2-settings .inline-drawer-toggle');
            if (!hasUpdate) {
                if (drawerToggle) {
                    drawerToggle.querySelectorAll('.breezetts2-update-badge').forEach(el => el.remove());
                }
                return;
            }
            if (drawerToggle && !drawerToggle.querySelector('.breezetts2-update-badge')) {
                const badge = document.createElement('span');
                badge.className = 'breezetts2-update-badge';
                badge.textContent = 'New!';
                badge.title = `有新版本 ${remoteVersion} 可用，请前往github下载更新`;
                badge.style.cssText = `
                    display: inline-block;
                    margin-left: 6px;
                    color: #ff4444;
                    font-size: 12px;
                    font-weight: 600;
                    vertical-align: middle;
                `;
                const titleB = drawerToggle.querySelector('b');
                if (titleB) {
                    titleB.appendChild(badge);
                } else {
                    drawerToggle.appendChild(badge);
                }
            }

            // 弹窗提醒（每个浏览器会话只弹一次）
            if (!sessionStorage.getItem('breezetts2_update_notified')) {
                sessionStorage.setItem('breezetts2_update_notified', 'true');
                setTimeout(() => {
                    const localVerDisplay = currentVersion || localStorage.getItem('breezetts2_local_version') || '未知';
                    const msg = `月声 发现新版本！\n\n当前版本：${localVerDisplay}\n最新版本：${remoteVersion}\n\n请前往 GitHub下载更新。`;
                    if (window.toastr) {
                        window.toastr.info(msg, '更新提示', { timeOut: 7000, closeButton: true });
                    } else {
                        alert(msg);
                    }
                }, 1200);
            }
        }

        function scheduleCheck() {
            setTimeout(checkUpdate, 5000);
        }

        return { checkUpdate, scheduleCheck, hasUpdate: () => hasUpdate };
    })();   
    // ==================== 插件设置面板 ====================
    /**
     * 过滤方案下拉的选项：内置方案 / 我的方案 / 当前（自定义）。
     * 正在用的那个会被 selected；内容与任何方案都不一致时选「当前（自定义）」。
     */
    function schemeOptions(cfg) {
        const cur = cfg || {};
        const active = matchSchemeName(cur);
        const all = listSchemes(cur);
        const render = (list) => list.map(s =>
            `<option value="${s.name}"${s.name === active ? ' selected' : ''}>${s.name}</option>`).join('');
        const builtin = all.filter(s => s.builtin);
        const mine = all.filter(s => !s.builtin);
        // 它不是"一个方案"，而是"当前内容没存成任何方案"的状态指示 —— 所以不可选（disabled）。
        return `<option value=""${active ? '' : ' selected'} disabled>当前设置（未保存为方案）</option>`
            + `<optgroup label="内置方案">${render(builtin)}</optgroup>`
            + (mine.length ? `<optgroup label="我的方案">${render(mine)}</optgroup>` : '');
    }

    function injectSettingsPanel() {
        if (document.getElementById('breezetts2-settings') && document.getElementById('mv-studio-overlay')) {
            const settings = getSettings();
            const urlInput = document.getElementById('breezetts2-url');
            if (urlInput && urlInput.value !== settings.apiUrl) urlInput.value = settings.apiUrl;
            const pathMsg = settings.cacheImportPath || '未设置本地目录';
            const pathInput = document.getElementById('breezetts2-local-path');
            if (pathInput && pathInput.value !== pathMsg) pathInput.value = pathMsg;
            return;
        }
        const staleSettings = document.getElementById('breezetts2-settings');
        if (staleSettings) staleSettings.remove();
        const container = document.getElementById('extensions_settings') || document.getElementById('extensions_settings_container');
        if (!container) return;
        const settings = getSettings();
        const volumeVal = typeof settings.volume === 'number' ? settings.volume : 1.0;
        const supportsDirPicker = typeof window.showDirectoryPicker === 'function';
        let pathDisplay = supportsDirPicker ? (settings.cacheImportPath || '未设置本地目录') : '应用端模式（文件导入 / 单文件备份）';
        const handle = LocalRepo.getHandle();
        if (supportsDirPicker && handle && handle.name) { pathDisplay = handle.name; }

        let parsedHost = '127.0.0.1';
        let parsedPort = '7881';
        try {
            const u = new URL(settings.apiUrl || 'http://127.0.0.1:7881/tts');
            parsedHost = u.hostname || '127.0.0.1';
            parsedPort = u.port || (u.protocol === 'https:' ? '443' : '80');
        } catch (e) { }
        let parsedComfyHost = parsedHost;
        let parsedComfyPort = '8188';
        try {
            const cu = new URL(settings.comfyui?.origin || `http://${parsedHost}:8188`);
            parsedComfyHost = cu.hostname || parsedHost;
            parsedComfyPort = cu.port || '8188';
        } catch (e) { }

        const launcherHtml = `
            <div id="breezetts2-settings" class="extension_settings">
                <div class="inline-drawer">
                    <div class="inline-drawer-toggle inline-drawer-header">
                        <b>月声 播放器</b>
                        <i class="inline-drawer-icon fa-solid fa-circle-chevron-down"></i>
                    </div>
                    <div class="inline-drawer-content" style="display:none;">
                        <div class="mv-drawer-launcher">
                            <div class="mv-drawer-launcher-info">
                                <span class="mv-drawer-launcher-title">独立声音工作台已启用</span>
                                <span class="mv-drawer-launcher-sub">也可从左下角魔法棒菜单「月声配音」直接打开</span>
                            </div>
                            <button type="button" class="menu_button mv-open-studio-btn" id="mv-drawer-open-studio">
                                ${mvIcon('speaker')} 打开月声配音
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        `;
        const launcherDiv = document.createElement('div');
        launcherDiv.innerHTML = launcherHtml;
        container.appendChild(launcherDiv.firstElementChild);
        document.getElementById('mv-drawer-open-studio')?.addEventListener('click', () => openStudioModal('cast'));

        const html = `
                        <!-- 置顶 6 分段标签导航 -->
                        <div class="mv-settings-tabs-dock">
                            <div class="breezetts2-tabs" id="breezetts2-settings-tabs" role="tablist">
                                <button type="button" class="breezetts2-tab-btn active" data-tab="appearance">外观</button>
                                <button type="button" class="breezetts2-tab-btn" data-tab="play">总控</button>
                                <button type="button" class="breezetts2-tab-btn" data-tab="kaomoji">颜文字</button>
                                <button type="button" class="breezetts2-tab-btn" data-tab="ambient">音效</button>
                                <button type="button" class="breezetts2-tab-btn" data-tab="vfx">视效</button>
                                <button type="button" class="breezetts2-tab-btn" data-tab="advanced">连接</button>
                            </div>
                        </div>

                        <div class="mv-settings-scroll" id="mv-settings-scroll">
                        <!-- Tab 1: 外观（默认首屏） -->
                        <div class="breezetts2-tab-pane active" data-tab-pane="appearance">
                            <div id="mv-appearance-slot"></div>
                            <div class="breezetts2-setting-module">
                                <div class="breezetts2-module-header breezetts2-vfx-header-bar">
                                    <span class="breezetts2-vfx-header-title">${mvIcon('palette')} 台词点击与样式 <span class="breezetts2-info" tabindex="0">!<span class="breezetts2-info-body">把聊天里的台词变成可点击播放的高亮样式，并支持角色名牌与专属配色。</span></span></span>
                                    <div class="breezetts2-vfx-header-actions">
                                        <input type="checkbox" id="breezetts2-enable-inline"${settings.enableInline !== false ? ' checked' : ''} title="启用/关闭行内增强渲染">
                                    </div>
                                </div>
                                <div class="breezetts2-setting-row checkbox-row" id="breezetts2-inline-theme-row" style="${settings.enableInline === false ? 'display: none;' : ''} gap:8px;">
                                    <label for="breezetts2-inline-theme" style="flex-shrink:0;">外观主题</label>
                                    <select id="breezetts2-inline-theme" class="text_pole" style="flex:1; max-width:190px; margin:0;"><option value="bubble"${(settings.inlineTheme || 'bubble') === 'bubble' ? ' selected' : ''}>声纹气泡（推荐）</option><option value="scrapbook"${settings.inlineTheme === 'scrapbook' ? ' selected' : ''}>轻小说手账便签</option><option value="vn"${settings.inlineTheme === 'vn' ? ' selected' : ''}>Galgame 剧本框</option><option value="whisper"${settings.inlineTheme === 'whisper' ? ' selected' : ''}>极简声纹批注</option><option value="tape"${settings.inlineTheme === 'tape' ? ' selected' : ''}>语音磁带波形条</option><option value="original"${settings.inlineTheme === 'original' ? ' selected' : ''}>原版简约</option></select>
                                </div>
                                <div class="breezetts2-vfx-switch-grid">
                                    <div class="breezetts2-vfx-switch-cell" id="breezetts2-inline-scroll-row" style="${settings.enableInline === false ? 'display: none;' : ''}">
                                        <label for="breezetts2-inline-scroll">台词单行滚动 <span class="breezetts2-info" tabindex="0">!<span class="breezetts2-info-body">开启后每句台词只显示一行，末尾渐隐；点击播放后按语音时长向左滚动，播完回到初始位置。</span></span></label>
                                        <input type="checkbox" id="breezetts2-inline-scroll"${settings.inlineSingleLineScroll === true ? ' checked' : ''}>
                                    </div>
                                    <div class="breezetts2-vfx-switch-cell" id="breezetts2-inline-text-color-row" style="${settings.enableInline === false ? 'display: none;' : ''}">
                                        <label for="breezetts2-inline-text-color-override">文字颜色覆盖 <span class="breezetts2-info" tabindex="0">!<span class="breezetts2-info-body">开启后将台词正文原本受酒馆主题控制的文字颜色，改为跟随各角色的专属配色。</span></span></label>
                                        <input type="checkbox" id="breezetts2-inline-text-color-override"${settings.inlineTextColorOverride === true ? ' checked' : ''}>
                                    </div>
                                </div>
                                <div class="breezetts2-inline-slider-row" id="breezetts2-inline-text-darken-row" style="${(settings.enableInline === false || settings.inlineTextColorOverride !== true) ? 'display: none;' : ''} margin-bottom:0;">
                                    <label for="breezetts2-inline-text-darken">颜色加深</label>
                                    <input type="range" id="breezetts2-inline-text-darken" min="0" max="70" step="5" value="${settings.inlineTextColorDarken ?? 35}">
                                    <span class="breezetts2-slider-val" id="breezetts2-inline-text-darken-val">${settings.inlineTextColorDarken ?? 35}%</span>
                                </div>
                            </div>

                            <div class="breezetts2-setting-module">
                                <div class="breezetts2-module-header breezetts2-vfx-header-bar">
                                    <span class="breezetts2-vfx-header-title">${mvIcon('tag')} 隐藏方括号标签 <span class="breezetts2-info" tabindex="0">!<span class="breezetts2-info-body">把<b>行首</b>那串 <code>[角色|性别][情感][场景]</code> 从气泡里藏掉，只留台词。<br><b>只改显示</b>：聊天记录与发给模型的提示词都不变，配音也不受影响。</span></span></span>
                                    <div class="breezetts2-vfx-header-actions">
                                        <input type="checkbox" id="breezetts2-hide-tags" ${settings.chatTagHiding?.enabled ? 'checked' : ''} title="启用/关闭隐藏方括号标签">
                                    </div>
                                </div>
                                <details class="breezetts2-vfx-clean-collapse" id="breezetts2-hide-tags-row" style="${settings.chatTagHiding?.enabled ? '' : 'display: none;'} margin-top:0;">
                                    <summary>高级过滤规则与方案</summary>
                                    <div class="breezetts2-collapse-body">
                                        <div class="breezetts2-setting-row checkbox-row" style="gap:8px;"><label style="flex-shrink:0;">过滤方案</label><select id="breezetts2-hide-tags-scheme" style="flex:1; margin:0;">${schemeOptions(settings.chatTagHiding)}</select></div>
                                        <div class="breezetts2-setting-row checkbox-row" id="breezetts2-hide-tags-pattern-row" style="gap:8px;"><label style="flex-shrink:0;">方案内容</label><input type="text" id="breezetts2-hide-tags-pattern" class="text_pole" value="${formatSchemeInput(pickTagHidingConfig(settings))}" placeholder="/模式/标志" style="flex:1; margin:0;"></div>
                                        <div class="breezetts2-setting-row" id="breezetts2-hide-tags-save-row" style="display:flex; align-items:center;"><input type="text" id="breezetts2-hide-tags-scheme-name" class="text_pole" placeholder="方案名（存进上面的下拉）" style="flex: 1; min-width: 0; margin:0;"><button id="breezetts2-hide-tags-save" class="menu_button" style="flex: 0 0 auto; margin:0 0 0 6px;">存为方案</button><button id="breezetts2-hide-tags-delete" class="menu_button" style="flex: 0 0 auto; margin:0 0 0 4px;">删除</button></div>
                                        <div class="breezetts2-setting-row" id="breezetts2-hide-tags-status" style="font-size:0.83em; margin-bottom:0;"></div>
                                    </div>
                                </details>
                            </div>
                        </div>

                        <!-- Tab 2: 总控（语音与生图双总闸 + 播放控制） -->
                        <div class="breezetts2-tab-pane" data-tab-pane="play">
                            <div class="breezetts2-setting-module mv-master-power-card${settings.pluginEnabled === false ? ' is-off' : ''}" id="breezetts2-plugin-master-card">
                                <div class="breezetts2-module-header breezetts2-vfx-header-bar" style="margin-bottom:4px;">
                                    <span class="breezetts2-vfx-header-title">${mvIcon('bolt')} 月声插件总开关 <span class="mv-master-power-badge" id="breezetts2-plugin-master-badge">${settings.pluginEnabled === false ? '已关闭' : '已开启'}</span></span>
                                    <div class="breezetts2-vfx-header-actions">
                                        <input type="checkbox" id="breezetts2-plugin-master-enabled"${settings.pluginEnabled !== false ? ' checked' : ''} title="关闭后插件彻底静默，不影响原版预设与正常聊天">
                                    </div>
                                </div>
                                <div style="font-size:0.78em;opacity:0.74;line-height:1.45;">关闭后插件进入彻底静默状态：不注入任何提示词、不修改聊天气泡、不干扰原有预设；绑定 / 声坊 / 图坊将暂停使用，直到再次手动打开。</div>
                            </div>

                            <div class="breezetts2-setting-module">
                                <div class="breezetts2-module-header">${mvIcon('bolt')} 功能总控</div>
                                <div class="breezetts2-vfx-switch-grid">
                                    <div class="breezetts2-vfx-switch-cell">
                                        <label for="breezetts2-master-tts">语音朗读 (TTS) <span class="breezetts2-info" tabindex="0">!<span class="breezetts2-info-body">关闭后不连接 TTS 后端、不自动推理和注入行内语音按钮，适合只想用生图的用户。</span></span></label>
                                        <input type="checkbox" id="breezetts2-master-tts"${settings.ttsEnabled !== false ? ' checked' : ''}>
                                    </div>
                                    <div class="breezetts2-vfx-switch-cell">
                                        <label for="breezetts2-master-comfy">ComfyUI 生图 <span class="breezetts2-info" tabindex="0">!<span class="breezetts2-info-body">关闭后隐藏「图坊」导航、立绘入口、楼层生图按钮与正文插画渲染，适合只听语音的用户。</span></span></label>
                                        <input type="checkbox" id="breezetts2-master-comfy"${settings.comfyui?.enabled !== false ? ' checked' : ''}>
                                    </div>
                                </div>
                                <div class="breezetts2-setting-row checkbox-row" style="margin-bottom:0;margin-top:6px;">
                                    <label for="breezetts2-master-auto-illus">正文出现 [画面|...] 时自动生图</label>
                                    <input type="checkbox" id="breezetts2-master-auto-illus"${settings.comfyui?.autoIllustrate ? ' checked' : ''}>
                                </div>
                                <div class="breezetts2-setting-row checkbox-row" style="margin-bottom:0;margin-top:6px;">
                                    <label for="breezetts2-master-para-illus">手动点击段落生图 <span style="opacity:0.6;font-size:0.86em;">（此功能不稳定）</span> <span class="breezetts2-info" tabindex="0">!<span class="breezetts2-info-body">在非台词正文段落末尾显示相机生图图标，随时点击单段生图；与 AI 自动出图互不冲突。</span></span></label>
                                    <input type="checkbox" id="breezetts2-master-para-illus"${settings.comfyui?.manualParaIllustrate !== false ? ' checked' : ''}>
                                </div>
                                <div class="breezetts2-setting-row" style="margin-bottom:0;margin-top:6px;">
                                    <label>自动生图与语音调度</label>
                                    <select id="breezetts2-master-schedule-mode" class="text_pole">
                                        <option value="image_first"${(settings.comfyui?.autoScheduleMode || 'image_first') === 'image_first' ? ' selected' : ''}>图优先（TTS 冷却，生图清空后再出声）</option>
                                        <option value="interleave"${settings.comfyui?.autoScheduleMode === 'interleave' ? ' selected' : ''}>正文顺序交替（按出现顺序交替生图与语音）</option>
                                    </select>
                                </div>
                                <div class="breezetts2-setting-row checkbox-row" style="margin-bottom:0;margin-top:6px;">
                                    <label for="breezetts2-master-sync-corpus">向 AI 同步生图底盘语料 <span class="breezetts2-info" tabindex="0">!<span class="breezetts2-info-body">开启后，发给大模型前会自动把插件里的角色底盘语料库与已绑定角色设定注入预设的 {{mv_image_corpus}} 占位符，实时同步且不污染聊天正文。</span></span></label>
                                    <input type="checkbox" id="breezetts2-master-sync-corpus"${settings.comfyui?.syncCorpusToPrompt !== false ? ' checked' : ''}>
                                </div>
                            </div>

                            <div class="breezetts2-setting-module">
                                <div class="breezetts2-module-header breezetts2-vfx-header-bar">
                                    <span class="breezetts2-vfx-header-title">${mvIcon('sparkle')} 月声辅助（插件统一注入，兼容原版预设）</span>
                                    <div class="breezetts2-vfx-header-actions">
                                        <input type="checkbox" id="breezetts2-assist-enabled"${settings.moonAssist?.enabled !== false ? ' checked' : ''} title="总开关：配合任意原版预设使用">
                                    </div>
                                </div>
                                <div id="breezetts2-assist-body" style="${settings.moonAssist?.enabled !== false ? '' : 'display:none;'}">
                                    <div class="breezetts2-vfx-switch-grid">
                                        <div class="breezetts2-vfx-switch-cell">
                                            <label for="breezetts2-assist-voice">语音规则</label>
                                            <input type="checkbox" id="breezetts2-assist-voice"${(settings.moonAssist?.voiceRules ?? settings.promptInjection?.enabled) !== false ? ' checked' : ''}>
                                        </div>
                                        <div class="breezetts2-vfx-switch-cell">
                                            <label for="breezetts2-assist-image">生图规则</label>
                                            <input type="checkbox" id="breezetts2-assist-image"${settings.moonAssist?.imageRules !== false ? ' checked' : ''}>
                                        </div>
                                        <div class="breezetts2-vfx-switch-cell">
                                            <label for="breezetts2-assist-corpus">底盘语料库</label>
                                            <input type="checkbox" id="breezetts2-assist-corpus"${settings.moonAssist?.imageCorpus !== false ? ' checked' : ''}>
                                        </div>
                                        ${settings.moonAssist?.intimateRulesCipher ? `
                                        <div class="breezetts2-vfx-switch-cell">
                                            <label for="breezetts2-assist-intimate">亲密增强</label>
                                            <input type="checkbox" id="breezetts2-assist-intimate"${settings.moonAssist?.intimateEnabled ? ' checked' : ''}>
                                        </div>` : ''}
                                    </div>
                                    <div class="breezetts2-setting-row" style="margin-top:6px;margin-bottom:0;">
                                        <label>AI 出图频率档位</label>
                                        <select id="breezetts2-assist-image-freq" class="text_pole">
                                            ${IMAGE_FREQ_MODES.map(m => `<option value="${m.id}"${(settings.comfyui?.imageFreqMode || 'rich') === m.id ? ' selected' : ''}>${m.label}</option>`).join('')}
                                        </select>
                                    </div>
                                    <details class="breezetts2-vfx-clean-collapse" style="margin-top:6px;">
                                        <summary>插件端修改 MOSS 生图规则 / 预设冲突排查引导</summary>
                                        <div class="breezetts2-collapse-body">
                                            <textarea id="breezetts2-assist-image-body" class="text_pole" rows="5" placeholder="留空则使用内置 MOSS + SnapRef 生图规范...">${escapeHtmlAttrText(settings.moonAssist?.imageRulesBody || DEFAULT_IMAGE_ASSIST_RULES)}</textarea>
                                            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;">
                                                <button type="button" id="breezetts2-assist-image-reset" class="menu_button" style="flex:0 0 auto;">恢复默认生图规则</button>
                                                <button type="button" id="breezetts2-assist-copy-guide" class="menu_button" style="flex:1;min-width:140px;">复制预设冲突排查引导词</button>
                                            </div>
                                        </div>
                                    </details>
                                </div>
                            </div>

                            <div class="breezetts2-setting-module">
                                <div class="breezetts2-module-header">${mvIcon('speaker')} 基础语音</div>
                                <div class="breezetts2-vfx-field-grid">
                                    <div class="breezetts2-setting-row">
                                        <label>解析模式</label>
                                        <select id="breezetts2-parsing-mode" class="text_pole">
                                            <option value="gal"${settings.parsingMode === 'gal' ? ' selected' : ''}>GAL（仅台词）</option>
                                            <option value="audiobook"${settings.parsingMode === 'audiobook' ? ' selected' : ''}>听书（全文）</option>
                                            <option value="rp"${settings.parsingMode === 'rp' ? ' selected' : ''}>RP（仅引号）</option>
                                        </select>
                                    </div>
                                    <div class="breezetts2-setting-row">
                                        <label>默认音色</label>
                                        <input type="text" id="breezetts2-voice" class="text_pole" value="${settings.defaultVoice}" placeholder="留空用音色库首个">
                                    </div>
                                </div>
                                <div class="breezetts2-setting-row checkbox-row" style="margin-top:6px;">
                                    <label for="breezetts2-skip-narrator">跳过旁白（GAL 模式下仅朗读角色台词，保留旁白场景特效）</label>
                                    <input type="checkbox" id="breezetts2-skip-narrator"${settings.skipNarrator !== false ? ' checked' : ''}>
                                </div>
                                <div class="breezetts2-inline-slider-row">
                                    <label>全局音量</label>
                                    <input type="range" id="breezetts2-volume" min="0" max="1" step="0.05" value="${volumeVal}">
                                    <span class="breezetts2-slider-val" id="breezetts2-volume-val">${volumeVal.toFixed(2)}</span>
                                </div>
                                <div class="breezetts2-inline-slider-row">
                                    <label>默认语速</label>
                                    <input type="range" id="breezetts2-speed" min="0.5" max="2" step="0.1" value="${settings.speed}">
                                    <span class="breezetts2-slider-val" id="breezetts2-speed-val">${settings.speed}</span>
                                </div>
                                <div class="breezetts2-setting-row" style="margin-top:8px;">
                                    <label style="display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;">
                                        <span>音频输出模式 <span class="breezetts2-info" tabindex="0">!<span class="breezetts2-info-body">TT酒馆（TauriTavern）部分设备原生播放会触发通话音/窄带沙哑，选择「TT酒馆」将把插件全部声音（正文、音色试听、音效、工作台）借道 WebAudio 规避。首次启动自动识别，手动切换后会永久记住，重启酒馆不会被自动检测改回。</span></span></span>
                                        <span id="breezetts2-audio-mode-badge" style="font-size:0.78em;opacity:0.72;">${settings.audioOutputModeUserSet ? '已手动锁定（重启保持）' : `自动识别：${detectTauriTavern() ? 'TT酒馆' : '普通酒馆'}`}</span>
                                    </label>
                                    <select id="breezetts2-audio-output-mode" class="text_pole">
                                        <option value="standard"${(getAudioOutputMode() || 'standard') === 'standard' ? ' selected' : ''}>普通酒馆（原生直出）</option>
                                        <option value="tt"${getAudioOutputMode() === 'tt' ? ' selected' : ''}>TT酒馆（WebAudio 防通话音）</option>
                                    </select>
                                </div>
                                <div class="breezetts2-setting-row" style="margin-top:6px;margin-bottom:0;">
                                    <label>模式听感试听（从音色库选一个音色对比两种模式）</label>
                                    <div style="display:flex;gap:6px;align-items:center;width:100%;">
                                        <select id="breezetts2-audio-test-voice" class="text_pole" style="flex:1;min-width:0;margin:0;">
                                            <option value="">正在加载音色库...</option>
                                        </select>
                                        <button type="button" id="breezetts2-audio-test-btn" class="menu_button" style="flex:0 0 auto;white-space:nowrap;margin:0;">
                                            <i class="fa-solid fa-volume-high"></i> <span>试听</span>
                                        </button>
                                    </div>
                                </div>
                            </div>

                            <div class="breezetts2-setting-module">
                                <div class="breezetts2-module-header">${mvIcon('bolt')} 自动播放与悬浮窗</div>
                                <div class="breezetts2-vfx-switch-grid">
                                    <div class="breezetts2-vfx-switch-cell">
                                        <label for="breezetts2-auto-inference">自动生成 <span class="breezetts2-info" tabindex="0">!<span class="breezetts2-info-body">AI 回复一出来就自动在后台把语音提前生成好。</span></span></label>
                                        <input type="checkbox" id="breezetts2-auto-inference"${settings.autoInference === true ? ' checked' : ''}>
                                    </div>
                                    <div class="breezetts2-vfx-switch-cell">
                                        <label for="breezetts2-auto-play">全生成完播 <span class="breezetts2-info" tabindex="0">!<span class="breezetts2-info-body">等整条消息全部语音都生成完之后再自动连续播放。</span></span></label>
                                        <input type="checkbox" id="breezetts2-auto-play"${settings.autoPlay === true ? ' checked' : ''}>
                                    </div>
                                    <div class="breezetts2-vfx-switch-cell">
                                        <label for="breezetts2-streaming-play">边生成边播 <span class="breezetts2-info" tabindex="0">!<span class="breezetts2-info-body">推荐开启：不用等整段全生成完，缓冲到指定句数就立刻开播。</span></span></label>
                                        <input type="checkbox" id="breezetts2-streaming-play"${settings.streamingPlay === true ? ' checked' : ''}>
                                    </div>
                                    <div class="breezetts2-vfx-switch-cell">
                                        <label for="breezetts2-show-floating">悬浮控制器 <span class="breezetts2-info" tabindex="0">!<span class="breezetts2-info-body">播放语音时显示可拖动的悬浮迷你播放器，方便随时暂停或切句。</span></span></label>
                                        <input type="checkbox" id="breezetts2-show-floating"${settings.showFloatingPlayer !== false ? ' checked' : ''}>
                                    </div>
                                </div>
                                <div class="breezetts2-setting-row checkbox-row" id="breezetts2-streaming-skip-row" style="${settings.streamingPlay !== true ? 'display: none;' : ''} gap:8px;">
                                    <label for="breezetts2-streaming-skip-count">缓冲句数</label>
                                    <div style="display: flex; align-items: center; gap: 6px;">
                                        <input type="number" id="breezetts2-streaming-skip-count" class="text_pole" min="1" max="50" value="${settings.streamingSkipCount || 1}" style="width: 68px; margin:0;">
                                        <span style="font-size: 0.82em; opacity: 0.72;">句后开播</span>
                                    </div>
                                </div>

                                <details class="breezetts2-vfx-clean-collapse">
                                    <summary>节奏微调（句间停顿）</summary>
                                    <div class="breezetts2-collapse-body">
                                        <div class="breezetts2-vfx-field-grid" style="margin-bottom:0;">
                                            <div class="breezetts2-setting-row">
                                                <label>相邻句间隔 (秒)</label>
                                                <input type="number" id="breezetts2-segment-gap" class="text_pole" value="${settings.segmentGap ?? 0.25}" min="0" max="10" step="0.05">
                                            </div>
                                            <div class="breezetts2-setting-row">
                                                <label>换角色额外 (秒)</label>
                                                <input type="number" id="breezetts2-speaker-change-gap" class="text_pole" value="${settings.speakerChangeGap ?? 0.35}" min="0" max="10" step="0.05">
                                            </div>
                                        </div>
                                    </div>
                                </details>
                            </div>
                        </div>

                        <!-- Tab 3: 颜文字管理 -->
                        <div class="breezetts2-tab-pane" data-tab-pane="kaomoji">
                            <div class="breezetts2-setting-module">
                                <div class="breezetts2-module-header breezetts2-vfx-header-bar">
                                    <span class="breezetts2-vfx-header-title">${mvIcon('emoji')} 情感颜文字 <span class="breezetts2-info" tabindex="0">!<span class="breezetts2-info-body">根据每句台词的情感自动配上小颜文字（如开心、害羞、委屈），青年/中年/老年自动配音默认不开启。</span></span></span>
                                    <div class="breezetts2-vfx-header-actions">
                                        <input type="checkbox" id="breezetts2-kaomoji-enable"${settings.inlineKaomojiEnabled !== false ? ' checked' : ''} title="启用/关闭情感颜文字">
                                    </div>
                                </div>
                                <div class="breezetts2-vfx-field-grid">
                                    <div class="breezetts2-setting-row" id="breezetts2-kaomoji-pos-row" style="${settings.inlineKaomojiEnabled === false ? 'display: none;' : ''}">
                                        <label for="breezetts2-kaomoji-pos">显示位置</label>
                                        <select id="breezetts2-kaomoji-pos" class="text_pole">
                                            <option value="badge-before"${settings.inlineKaomojiPosition === 'badge-before' ? ' selected' : ''}>名牌内 · 名前</option>
                                            <option value="badge-after"${settings.inlineKaomojiPosition === 'badge-after' ? ' selected' : ''}>名牌内 · 名后</option>
                                            <option value="text-start"${settings.inlineKaomojiPosition === 'text-start' ? ' selected' : ''}>台词框 · 句首</option>
                                            <option value="text-end"${(settings.inlineKaomojiPosition || 'text-end') === 'text-end' ? ' selected' : ''}>台词框 · 句尾</option>
                                        </select>
                                    </div>
                                    <div class="breezetts2-setting-row" id="breezetts2-kaomoji-amp-row" style="${settings.inlineKaomojiEnabled === false ? 'display: none;' : ''}">
                                        <label for="breezetts2-kaomoji-amp">动态幅度</label>
                                        <select id="breezetts2-kaomoji-amp" class="text_pole">
                                            <option value="0.6"${String(settings.inlineKaomojiAmplitude || '1') === '0.6' ? ' selected' : ''}>轻柔（0.6×）</option>
                                            <option value="1"${String(settings.inlineKaomojiAmplitude || '1') === '1' ? ' selected' : ''}>标准（1.0×）</option>
                                            <option value="1.5"${String(settings.inlineKaomojiAmplitude || '1') === '1.5' ? ' selected' : ''}>活泼（1.5×）</option>
                                        </select>
                                    </div>
                                </div>
                                <div class="breezetts2-vfx-switch-grid" style="margin-bottom:0;">
                                    <div class="breezetts2-vfx-switch-cell" id="breezetts2-kaomoji-play-row" style="${settings.inlineKaomojiEnabled === false ? 'display: none;' : ''}">
                                        <label for="breezetts2-kaomoji-anim-play">播音时动态</label>
                                        <input type="checkbox" id="breezetts2-kaomoji-anim-play"${settings.inlineKaomojiAnimOnPlay !== false ? ' checked' : ''}>
                                    </div>
                                    <div class="breezetts2-vfx-switch-cell" id="breezetts2-kaomoji-idle-row" style="${settings.inlineKaomojiEnabled === false ? 'display: none;' : ''}">
                                        <label for="breezetts2-kaomoji-anim-idle">待机微动</label>
                                        <input type="checkbox" id="breezetts2-kaomoji-anim-idle"${settings.inlineKaomojiAnimIdle === true ? ' checked' : ''}>
                                    </div>
                                </div>
                            </div>

                            <div class="breezetts2-setting-module">
                                <div class="breezetts2-module-header breezetts2-vfx-header-bar">
                                    <span class="breezetts2-vfx-header-title">${mvIcon('box')} 颜文字保存库</span>
                                    <button type="button" class="menu_button breezetts2-vfx-mini-btn" id="breezetts2-kaomoji-reset" title="恢复内置 100+ 颜文字">恢复默认</button>
                                </div>
                                <div class="breezetts2-setting-row checkbox-row" style="gap:8px;">
                                    <label for="breezetts2-kaomoji-mood" style="flex-shrink:0;">情绪分类</label>
                                    <select id="breezetts2-kaomoji-mood" class="text_pole" style="flex:1; max-width:200px; margin:0;">
                                        ${KAOMOJI_MOOD_META.map(m => `<option value="${m.key}">${m.label}</option>`).join('')}
                                    </select>
                                </div>
                                <div class="breezetts2-kaomoji-bank-list" id="breezetts2-kaomoji-bank-list"></div>
                                <div class="breezetts2-setting-row" style="display:flex; align-items:center; gap:6px; margin:8px 0 0;">
                                    <input type="text" id="breezetts2-kaomoji-new" class="text_pole" placeholder="输入新颜文字加入当前分类..." style="flex:1; min-width:0; margin:0;">
                                    <button type="button" class="menu_button" id="breezetts2-kaomoji-add" style="margin:0; flex-shrink:0;">+ 添加</button>
                                </div>
                            </div>
                        </div>

                        <!-- Tab 3: 场景音效 -->
                        <div class="breezetts2-tab-pane" data-tab-pane="ambient">
                            <div class="breezetts2-setting-module">
                                <div class="breezetts2-module-header breezetts2-vfx-header-bar">
                                    <span class="breezetts2-vfx-header-title">${mvIcon('cloudRain')} 四轨场景音效 <span class="breezetts2-info" tabindex="0">!<span class="breezetts2-info-body">对应本地 pjy 文件夹里的环境音效、环境音效01、事件音效与事件音效01，播放台词时按场景词自动混音。</span></span></span>
                                    <button type="button" class="menu_button breezetts2-vfx-mini-btn" id="breezetts2-stop-all-ambient" title="立即停止全部循环音">${mvIcon('mute')} 停止全部</button>
                                </div>
                                <div class="breezetts2-inline-slider-row">
                                    <label>环境音</label>
                                    <input type="range" id="breezetts2-ambient-volume" class="breezetts2-slider" min="0" max="1" step="0.05" value="${settings.ambientSoundVolume ?? 0.4}">
                                    <span class="breezetts2-slider-val" id="breezetts2-ambient-volume-val">${((settings.ambientSoundVolume ?? 0.4) * 100).toFixed(0)}%</span>
                                </div>
                                <div class="breezetts2-inline-slider-row">
                                    <label>环境音01</label>
                                    <input type="range" id="breezetts2-ambient1-volume" class="breezetts2-slider" min="0" max="1" step="0.05" value="${settings.ambient1SoundVolume ?? 0.3}">
                                    <span class="breezetts2-slider-val" id="breezetts2-ambient1-volume-val">${((settings.ambient1SoundVolume ?? 0.3) * 100).toFixed(0)}%</span>
                                </div>
                                <div class="breezetts2-inline-slider-row">
                                    <label>事件音</label>
                                    <input type="range" id="breezetts2-event-volume" class="breezetts2-slider" min="0" max="1" step="0.05" value="${settings.eventSoundVolume ?? 0.6}">
                                    <span class="breezetts2-slider-val" id="breezetts2-event-volume-val">${((settings.eventSoundVolume ?? 0.6) * 100).toFixed(0)}%</span>
                                </div>
                                <div class="breezetts2-vfx-field-grid" style="margin:6px 0 0; align-items:center;">
                                    <div class="breezetts2-setting-row">
                                        <label>淡入淡出</label>
                                        <select id="breezetts2-ambient-fade" class="text_pole"><option value="0"${(settings.ambientFadeDuration ?? 0) == 0 ? ' selected' : ''}>关闭</option><option value="100"${(settings.ambientFadeDuration ?? 0) == 100 ? ' selected' : ''}>0.1 秒</option><option value="200"${(settings.ambientFadeDuration ?? 0) == 200 ? ' selected' : ''}>0.2 秒</option><option value="300"${(settings.ambientFadeDuration ?? 0) == 300 ? ' selected' : ''}>0.3 秒</option><option value="400"${(settings.ambientFadeDuration ?? 0) == 400 ? ' selected' : ''}>0.4 秒</option><option value="500"${(settings.ambientFadeDuration ?? 0) == 500 ? ' selected' : ''}>0.5 秒</option><option value="1000"${(settings.ambientFadeDuration ?? 0) == 1000 ? ' selected' : ''}>1 秒</option><option value="1500"${(settings.ambientFadeDuration ?? 0) == 1500 ? ' selected' : ''}>1.5 秒</option><option value="2000"${(settings.ambientFadeDuration ?? 0) == 2000 ? ' selected' : ''}>2 秒</option><option value="3000"${(settings.ambientFadeDuration ?? 0) == 3000 ? ' selected' : ''}>3 秒</option></select>
                                    </div>
                                    <div class="breezetts2-vfx-switch-cell" style="align-self:end; height:32px;">
                                        <label for="breezetts2-ambient-loop-scene">同场景循环 <span class="breezetts2-info" tabindex="0">!<span class="breezetts2-info-body">开启后，连续多句处于同一个场景时，背景环境音会无缝持续循环，不会每句重新开头。</span></span></label>
                                        <input type="checkbox" id="breezetts2-ambient-loop-scene" ${settings.ambientLoopByScene ? 'checked' : ''}>
                                    </div>
                                </div>
                            </div>
                        </div>

                        <!-- Tab 4: 场景视效 -->
                        <div class="breezetts2-tab-pane" data-tab-pane="vfx">
                            <div class="breezetts2-setting-module">
                                <div class="breezetts2-module-header breezetts2-vfx-header-bar">
                                    <span class="breezetts2-vfx-header-title">${mvIcon('sparkle')} 场景视觉特效 <span class="breezetts2-info" tabindex="0">!<span class="breezetts2-info-body">播语音或看文时，在画面四周显示下雨、起雾、打雷、光影等氛围特效，会自动避开屏幕中间的文字阅读区。</span></span></span>
                                    <div class="breezetts2-vfx-header-actions">
                                        <input type="checkbox" id="breezetts2-vfx-enabled" ${settings.sceneVfxEnabled !== false ? 'checked' : ''} title="启用/关闭场景视觉特效">
                                    </div>
                                </div>
                                <div id="breezetts2-vfx-scene-body" class="breezetts2-vfx-section-body${settings.sceneVfxEnabled === false ? ' is-off' : ''}">
                                    <div class="breezetts2-vfx-switch-grid">
                                        <div class="breezetts2-vfx-switch-cell">
                                            <label for="breezetts2-vfx-scroll-wake">滑动阅读唤醒 <span class="breezetts2-info" tabindex="0">!<span class="breezetts2-info-body">正常往下滑着看小说时自动触发特效，3 秒后自动淡出；往上回翻或快速划屏不会乱触发，同种特效结束后 4 秒内不会重复弹。</span></span></label>
                                            <input type="checkbox" id="breezetts2-vfx-scroll-wake" ${settings.sceneVfxScrollWake === true ? 'checked' : ''}>
                                        </div>
                                        <div class="breezetts2-vfx-switch-cell">
                                            <label for="breezetts2-vfx-shake">画面微震动 <span class="breezetts2-info" tabindex="0">!<span class="breezetts2-info-body">打雷、撞击或激烈剧情时，让画面轻微抖动一下，更有临场感。</span></span></label>
                                            <input type="checkbox" id="breezetts2-vfx-shake" ${settings.sceneVfxShake !== false ? 'checked' : ''}>
                                        </div>
                                        <div class="breezetts2-vfx-switch-cell">
                                            <label for="breezetts2-vfx-autosniff">旁白与情感感应 <span class="breezetts2-info" tabindex="0">!<span class="breezetts2-info-body">就算台词里没有写专门的场景标签，也会自动识别旁白描写和情感括号里的词（比如写到下雨、起风）来出特效。</span></span></label>
                                            <input type="checkbox" id="breezetts2-vfx-autosniff" ${settings.sceneVfxAutoSniff !== false ? 'checked' : ''}>
                                        </div>
                                        <div class="breezetts2-vfx-switch-cell">
                                            <label for="breezetts2-vfx-sync-prompt">向 AI 同步视效词 <span class="breezetts2-info" tabindex="0">!<span class="breezetts2-info-body">把你启用的特效词告诉 AI，让 AI 写剧情时能主动填上对应场景词来触发特效（不装本地音效包也能玩）。</span></span></label>
                                            <input type="checkbox" id="breezetts2-vfx-sync-prompt" ${settings.sceneVfxSyncPrompt !== false ? 'checked' : ''}>
                                        </div>
                                    </div>
                                    <div class="breezetts2-setting-row checkbox-row" id="breezetts2-vfx-intimate-row" style="${SceneVfx.hasIntimateEffects() ? '' : 'display:none;'}"><label for="breezetts2-vfx-intimate">亲密关系活动</label><input type="checkbox" id="breezetts2-vfx-intimate" ${settings.sceneVfxIntimateEnabled === true ? 'checked' : ''}></div>
                                    <div class="breezetts2-setting-row checkbox-row" id="breezetts2-vfx-intimate-intensity-row" style="${SceneVfx.hasIntimateEffects() && settings.sceneVfxIntimateEnabled === true ? '' : 'display:none;'} gap:8px;">
                                        <label for="breezetts2-vfx-intimate-intensity" style="flex-shrink:0;">亲密特效浓度</label>
                                        <select id="breezetts2-vfx-intimate-intensity" class="text_pole" style="flex:1; max-width:170px; margin:0;">
                                            <option value="soft"${settings.sceneVfxIntimateIntensity === 'soft' ? ' selected' : ''}>柔和（夜间护眼）</option>
                                            <option value="standard"${(settings.sceneVfxIntimateIntensity || 'standard') === 'standard' ? ' selected' : ''}>标准（推荐）</option>
                                            <option value="rich"${settings.sceneVfxIntimateIntensity === 'rich' ? ' selected' : ''}>浓郁（强氛围）</option>
                                        </select>
                                    </div>
                                    <details class="breezetts2-vfx-clean-collapse">
                                        <summary>特效列表与分类管理</summary>
                                        <div class="breezetts2-collapse-body">
                                            <div class="breezetts2-vfx-cat-row" style="margin-top:2px;">
                                                <input type="text" id="breezetts2-vfx-new-cat-name" class="text_pole" placeholder="新建自定义分类名称..." style="flex:1; min-width:0;">
                                                <button type="button" class="menu_button breezetts2-vfx-mini-btn" id="breezetts2-vfx-add-cat-btn" style="flex-shrink:0;">+ 新建分类</button>
                                            </div>
                                            <div id="breezetts2-vfx-list" class="breezetts2-vfx-list"></div>
                                        </div>
                                    </details>
                                    <details class="breezetts2-vfx-clean-collapse">
                                        <summary>高级设置、视效包与 AI 导入</summary>
                                        <div class="breezetts2-collapse-body">
                                            <div class="breezetts2-vfx-switch-grid" style="margin-top:4px;">
                                                <div class="breezetts2-vfx-switch-cell">
                                                    <label for="breezetts2-vfx-webgl">GPU 光影渲染 <span class="breezetts2-info" tabindex="0">!<span class="breezetts2-info-body">用显卡渲染更丝滑的水波、雾气和光束；如果设备或浏览器不支持，会自动切回普通模式。</span></span></label>
                                                    <input type="checkbox" id="breezetts2-vfx-webgl" ${settings.sceneVfxWebGL !== false ? 'checked' : ''}>
                                                </div>
                                                <div class="breezetts2-vfx-switch-cell">
                                                    <label for="breezetts2-vfx-debug-floating">悬浮调试按钮 <span class="breezetts2-info" tabindex="0">!<span class="breezetts2-info-body">在页面角落显示一个可拖动的“视效”小按钮，方便随时点开试看每种特效和悬浮文字的效果。</span></span></label>
                                                    <input type="checkbox" id="breezetts2-vfx-debug-floating" ${settings.sceneVfxDebugFloating === true ? 'checked' : ''}>
                                                </div>
                                            </div>
                                            <div class="breezetts2-vfx-toolbar">
                                                <button type="button" class="menu_button breezetts2-vfx-mini-btn" id="breezetts2-vfx-import-pack-btn">${mvIcon('download')} 导入视效包</button>
                                                <button type="button" class="menu_button breezetts2-vfx-mini-btn" id="breezetts2-vfx-export-pack-btn">${mvIcon('upload')} 导出视效包</button>
                                                <label id="breezetts2-vfx-export-intimate-wrap" style="display:${SceneVfx.hasIntimateEffects() ? 'inline-flex' : 'none'}; align-items:center; gap:4px; font-size:0.82em; cursor:pointer;">
                                                    <input type="checkbox" id="breezetts2-vfx-export-intimate"> 包含亲密关系包
                                                </label>
                                                <input type="file" id="breezetts2-vfx-import-pack-file" accept=".json,application/json" style="display:none;">
                                            </div>
                                            <details class="breezetts2-vfx-clean-collapse" style="margin-top:8px;">
                                                <summary>+ 导入 AI 生成特效</summary>
                                                <div class="breezetts2-collapse-body">
                                                    <div class="breezetts2-setting-row" style="justify-content:space-between; gap:8px;">
                                                        <span style="font-size:0.82em; opacity:0.82;">把提示词发给 AI，描述画面后粘贴代码：</span>
                                                        <button type="button" class="menu_button" id="breezetts2-vfx-copy-prompt" style="margin:0; flex-shrink:0;">${mvIcon('copy')} 复制提示词</button>
                                                    </div>
                                                    <div class="breezetts2-setting-row"><label>效果名称</label><input type="text" id="breezetts2-vfx-import-label" class="text_pole" placeholder="可选，不填则用代码里的名称"></div>
                                                    <div class="breezetts2-setting-row"><label>放入分类</label><select id="breezetts2-vfx-import-category" class="text_pole" style="flex:1;"></select></div>
                                                    <div class="breezetts2-setting-row"><label>场景唤醒词</label><input type="text" id="breezetts2-vfx-import-keywords" class="text_pole" placeholder="逗号或顿号分隔，如：樱花、落樱、花瓣"></div>
                                                    <div class="breezetts2-setting-row" style="flex-direction:column; align-items:flex-start;">
                                                        <label style="margin-bottom:4px;">粘贴 AI 生成的代码</label>
                                                        <textarea id="breezetts2-vfx-import-code" class="text_pole" rows="4" placeholder="粘贴 AI 输出的 ({ id: ..., mount(el) { ... } }) 代码..."></textarea>
                                                    </div>
                                                    <div class="breezetts2-setting-row" style="justify-content:flex-end;">
                                                        <button type="button" class="menu_button" id="breezetts2-vfx-import-btn" style="margin:0;">+ 导入并启用</button>
                                                    </div>
                                                </div>
                                            </details>
                                            <details class="breezetts2-vfx-clean-collapse" id="breezetts2-vfx-trash-details" style="margin-top:6px;">
                                                <summary id="breezetts2-vfx-trash-summary">${mvIcon('trash')} 回收站 (0)</summary>
                                                <div class="breezetts2-collapse-body">
                                                    <div style="display:flex; justify-content:space-between; align-items:center; font-size:0.82em; opacity:0.8;">
                                                        <span>已删除的自定义特效和分类可在此还原</span>
                                                        <button type="button" class="menu_button breezetts2-vfx-mini-btn" id="breezetts2-vfx-trash-clear">清空</button>
                                                    </div>
                                                    <div id="breezetts2-vfx-trash-list" class="breezetts2-vfx-trash-list"></div>
                                                </div>
                                            </details>
                                        </div>
                                    </details>
                                    <div class="breezetts2-vfx-subnote">起雾与氛围光影会自动避开屏幕中间 40% 阅读区。</div>
                                </div>
                            </div>
                            <div class="breezetts2-setting-module">
                                <div class="breezetts2-module-header breezetts2-vfx-header-bar">
                                    <span class="breezetts2-vfx-header-title">${mvIcon('chatText')} 悬浮拟声文字 <span class="breezetts2-info" tabindex="0">!<span class="breezetts2-info-body">在台词出现拟声词或情绪词时，在屏幕边缘弹出漫画气泡、毛笔字或散落符号（可在词条里设置弹出次数或跟声音踩点）。</span></span></span>
                                    <div class="breezetts2-vfx-header-actions">
                                        <button type="button" class="menu_button breezetts2-vfx-mini-btn" id="breezetts2-tvfx-add-rule-btn">+ 添加词条</button>
                                        <input type="checkbox" id="breezetts2-tvfx-enabled" ${settings.textVfxEnabled === true ? 'checked' : ''} title="启用/关闭悬浮拟声文字">
                                    </div>
                                </div>
                                <div id="breezetts2-tvfx-section-body" class="breezetts2-vfx-section-body${settings.textVfxEnabled !== true ? ' is-off' : ''}">
                                    <div class="breezetts2-vfx-switch-cell" style="margin-bottom:8px;">
                                        <label for="breezetts2-tvfx-scroll-wake">滑动唤醒文字 <span class="breezetts2-info" tabindex="0">!<span class="breezetts2-info-body">不点语音、只是正常往下滑着看正文对话时，也能自动弹出对应的悬浮拟声文字。</span></span></label>
                                        <input type="checkbox" id="breezetts2-tvfx-scroll-wake" ${settings.textVfxScrollWake === true ? 'checked' : ''}>
                                    </div>
                                    <details class="breezetts2-vfx-clean-collapse">
                                        <summary id="breezetts2-tvfx-list-summary">拟声词条列表</summary>
                                        <div class="breezetts2-collapse-body">
                                            <div id="breezetts2-tvfx-rule-list" class="breezetts2-vfx-list" style="margin-top:2px;"></div>
                                        </div>
                                    </details>
                                    <details class="breezetts2-vfx-clean-collapse">
                                        <summary>+ 导入 AI 字效风格</summary>
                                        <div class="breezetts2-collapse-body">
                                            <div class="breezetts2-setting-row" style="justify-content:space-between; gap:8px;">
                                                <span style="font-size:0.82em; opacity:0.82;">支持水墨、像素、霓虹等新风格：</span>
                                                <button type="button" class="menu_button" id="breezetts2-tvfx-copy-prompt" style="margin:0; flex-shrink:0;">${mvIcon('copy')} 复制提示词</button>
                                            </div>
                                            <div class="breezetts2-setting-row"><label>风格名称</label><input type="text" id="breezetts2-tvfx-style-label" class="text_pole" placeholder="可选，不填则用代码里的名称"></div>
                                            <div class="breezetts2-setting-row" style="flex-direction:column; align-items:flex-start;">
                                                <label style="margin-bottom:4px;">粘贴 AI 生成的风格代码</label>
                                                <textarea id="breezetts2-tvfx-style-code" class="text_pole" rows="4" placeholder="粘贴 AI 输出的 ({ id: ..., render(box, text, ctx) { ... } }) 代码..."></textarea>
                                            </div>
                                            <div class="breezetts2-setting-row" style="justify-content:flex-end;">
                                                <button type="button" class="menu_button" id="breezetts2-tvfx-style-import-btn" style="margin:0;">+ 导入风格</button>
                                            </div>
                                        </div>
                                    </details>
                                </div>
                            </div>
                        </div>

                        <!-- Tab 6: 连接与高级 -->
                        <div class="breezetts2-tab-pane" data-tab-pane="advanced">
                            <div class="breezetts2-setting-module">
                                <div class="breezetts2-module-header">${mvIcon('plug')} 后端快捷连接</div>
                                <div id="mv-connect-guide-banner" class="mv-connect-guide-banner" style="display:none;">
                                    <div class="mv-connect-guide-head">
                                        <span>如何查看并填写「月坞 IP」？</span>
                                        <button type="button" class="mv-bare-text-btn" id="mv-connect-guide-close" style="font-size:0.95em;opacity:0.75;">知道了</button>
                                    </div>
                                    <ol class="mv-connect-guide-steps">
                                        <li>打开电脑版 <b>MoonDock（月坞）</b>，进入左侧 <b>「总览」</b> 页面并启动服务。</li>
                                        <li>在总览页的 <b>「局域网连接 / 手机扫码配对」</b> 卡片中查看电脑的局域网 IP（例如 <code>192.168.1.x</code>）。</li>
                                        <li>将 IP 填入下方 <b>「月坞 IP」</b>（与月坞在同一台电脑则填 <code>127.0.0.1</code>），点击 <b>「应用」</b> 再点 <b>「检测」</b> 即可。</li>
                                    </ol>
                                </div>
                                <div class="breezetts2-quick-connect" style="margin-bottom:6px;">
                                    <div class="breezetts2-quick-field" style="flex:1.6;">
                                        <span class="breezetts2-quick-label">月坞 IP</span>
                                        <input type="text" id="breezetts2-quick-host" class="text_pole" value="${parsedHost}" placeholder="电脑版月坞总览里的局域网IP（本机 127.0.0.1）">
                                    </div>
                                    <div class="breezetts2-quick-field" style="flex:0.8;">
                                        <span class="breezetts2-quick-label">端口</span>
                                        <input type="number" id="breezetts2-quick-port" class="text_pole" value="${parsedPort}" placeholder="7881" min="1" max="65535">
                                    </div>
                                    <button type="button" class="menu_button" id="breezetts2-quick-apply" style="align-self:flex-end; height:32px; margin:0;" title="保存并同步更新全部接口地址">应用</button>
                                </div>
                                <div class="breezetts2-quick-connect" style="margin-bottom:6px;">
                                    <div class="breezetts2-quick-field" style="flex:1.6;">
                                        <span class="breezetts2-quick-label">ComfyUI 生图 IP</span>
                                        <input type="text" id="breezetts2-comfy-host" class="text_pole" value="${parsedComfyHost}" placeholder="默认同月坞 IP">
                                    </div>
                                    <div class="breezetts2-quick-field" style="flex:0.8;">
                                        <span class="breezetts2-quick-label">端口</span>
                                        <input type="number" id="breezetts2-comfy-port" class="text_pole" value="${parsedComfyPort}" placeholder="8188" min="1" max="65535">
                                    </div>
                                    <button type="button" class="menu_button" id="breezetts2-quick-test" style="align-self:flex-end; height:32px; margin:0;" title="同时检测月声后端与 ComfyUI 连通状态">检测</button>
                                    <button type="button" class="menu_button" id="breezetts2-check-update" style="align-self:flex-end; height:32px; margin:0; opacity:0.82;" title="检查后端脚本微更新（仅 ~100KB，无需重下整包）">更新</button>
                                </div>
                                <div id="breezetts2-quick-status" style="font-size:0.8em;opacity:0.86;margin-bottom:6px;line-height:1.5;"></div>
                                <details class="breezetts2-vfx-clean-collapse">
                                    <summary>详细接口地址与模型（自动同步）</summary>
                                    <div class="breezetts2-collapse-body">
                                        <div class="breezetts2-setting-row"><label>TTS 服务地址</label><input type="text" id="breezetts2-url" class="text_pole" value="${settings.apiUrl}"></div>
                                        <div class="breezetts2-setting-row"><label>音色克隆地址</label><input type="text" id="breezetts2-clone-url" class="text_pole" value="${settings.cloningUrl}"></div>
                                        <div class="breezetts2-setting-row"><label>音频列表地址</label><input type="text" id="breezetts2-voice-list-url" class="text_pole" value="${settings.voiceListUrl || 'http://127.0.0.1:7881/voices'}"></div>
                                        <div class="breezetts2-setting-row" style="margin-bottom:0;"><label>推理模型名称</label><input type="text" id="breezetts2-model" class="text_pole" value="${settings.model}"></div>
                                    </div>
                                </details>
                            </div>

                            <div class="breezetts2-setting-module">
                                <div class="breezetts2-module-header breezetts2-vfx-header-bar">
                                    <span class="breezetts2-vfx-header-title">${mvIcon('doc')} 提示词注入 <span class="breezetts2-info" tabindex="0">!<span class="breezetts2-info-body">自动教 AI 按 [角色|性别-年龄段][情感][场景]“台词” 格式写剧本，配音和音效才能准确识别。</span></span></span>
                                    <div class="breezetts2-vfx-header-actions">
                                        <input type="checkbox" id="breezetts2-prompt-enable"${settings.promptInjection?.enabled ? ' checked' : ''} title="启用/关闭提示词注入">
                                    </div>
                                </div>
                                <div class="breezetts2-vfx-switch-cell" style="margin-bottom:0;">
                                    <label for="breezetts2-prompt-follow">正文跟随插件更新 <span class="breezetts2-info" tabindex="0">!<span class="breezetts2-info-body">开启后，插件更新带来更好的格式说明时会自动同步给你；手动改过正文可关掉它。</span></span></label>
                                    <input type="checkbox" id="breezetts2-prompt-follow"${settings.promptInjection?.followUpdates !== false ? ' checked' : ''}>
                                </div>
                                <details class="breezetts2-vfx-clean-collapse">
                                    <summary>展开提示词详情与音效清单</summary>
                                    <div class="breezetts2-collapse-body">
                                        <div class="breezetts2-vfx-field-grid">
                                            <div class="breezetts2-setting-row"><label>注入深度</label><input type="number" id="breezetts2-prompt-depth" class="text_pole" value="${settings.promptInjection?.depth ?? 4}" min="0"></div>
                                            <div class="breezetts2-setting-row"><label>角色</label><select id="breezetts2-prompt-role" class="text_pole"><option value="system"${settings.promptInjection?.role === 'system' ? ' selected' : ''}>System</option><option value="user"${settings.promptInjection?.role === 'user' ? ' selected' : ''}>User</option><option value="assistant"${settings.promptInjection?.role === 'assistant' ? ' selected' : ''}>Assistant</option></select></div>
                                        </div>
                                        <div class="breezetts2-setting-row checkbox-row"><label for="breezetts2-strip-history-tags">注入时去掉历史里的标签</label><input type="checkbox" id="breezetts2-strip-history-tags" ${settings.stripHistoryTags?.enabled !== false ? 'checked' : ''}></div>
                                        <div class="breezetts2-setting-row checkbox-row" id="breezetts2-strip-keep-row" style="${settings.stripHistoryTags?.enabled !== false ? '' : 'display: none;'} gap:8px;"><label>保留示范条数</label><input type="number" id="breezetts2-strip-keep" class="text_pole" min="0" max="5" value="${settings.stripHistoryTags?.keep ?? 1}" style="width: 72px; margin:0;"></div>
                                        <div class="breezetts2-setting-row" style="flex-direction:column; align-items:flex-start;"><label style="margin-bottom:4px;">提示词正文<span id="breezetts2-prompt-body-note" style="font-weight:normal; opacity:0.7;"></span></label><textarea id="breezetts2-prompt-body" class="text_pole" rows="5" placeholder="提示词正文...">${settings.promptInjection?.body || ''}</textarea></div>
                                        <div class="breezetts2-setting-row" style="flex-direction:column; align-items:flex-start;">
                                            <div style="display:flex; align-items:center; justify-content:space-between; width:100%; gap:8px; flex-wrap:wrap; margin-bottom:4px;">
                                                <label style="margin:0;">可用音效清单（你的，插件不会改它）</label>
                                                <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                                                    <label for="breezetts2-prompt-sync-intimate" style="display:inline-flex; align-items:center; gap:4px; margin:0; font-size:0.85em; font-weight:normal; cursor:pointer;"><input type="checkbox" id="breezetts2-prompt-sync-intimate"${settings.moonAssist?.intimateEnabled !== false ? ' checked' : ''} style="margin:0;">含亲密/NSFW</label>
                                                    <button type="button" class="menu_button" id="breezetts2-prompt-sync-scenes" style="margin:0; padding:4px 10px; font-size:0.85em;">${mvIcon('refresh')} 从侧车同步 4 轨清单</button>
                                                </div>
                                            </div>
                                            <textarea id="breezetts2-prompt-scenelist" class="text_pole" rows="5" placeholder="#### 环境底噪（ambient）：&#10;雨声、森林&#10;#### 节奏与第二循环轨（ambient1）：">${settings.promptInjection?.sceneList || ''}</textarea>
                                        </div>
                                        <div class="breezetts2-setting-row" style="font-size:0.85em; margin-bottom:0;" id="breezetts2-prompt-names-hint"></div>
                                    </div>
                                </details>
                            </div>

                            <div class="breezetts2-setting-module">
                                <div class="breezetts2-module-header">${mvIcon('mic')} 缓存与文本过滤</div>
                                <div class="breezetts2-vfx-switch-cell" style="margin-bottom:8px;">
                                    <label for="breezetts2-regex-enable">自定义正则过滤 <span class="breezetts2-info" tabindex="0">!<span class="breezetts2-info-body">开启后会替代听书模式的内置过滤，按你写的正则删掉不想被朗读的符号或标签。</span></span></label>
                                    <input type="checkbox" id="breezetts2-regex-enable"${settings.regexFilter?.enabled ? ' checked' : ''}>
                                </div>
                                <div class="breezetts2-setting-row" id="breezetts2-regex-row" style="${settings.regexFilter?.enabled ? 'display:flex; align-items:center;' : 'display: none;'}"><label style="flex: 0 0 auto; margin:0 8px 0 0;">正则</label><input type="text" id="breezetts2-regex-pattern" class="text_pole" value="${settings.regexFilter?.pattern || ''}" placeholder="粘贴正则表达式" style="flex: 1; margin:0;"><button class="menu_button" id="breezetts2-regex-test" title="测试正则" style="margin:0 0 0 6px;">${mvIcon('flask')}</button></div>
                                <div class="breezetts2-setting-row" id="breezetts2-regex-preview-row" style="${settings.regexFilter?.enabled ? 'font-size: 0.85em; opacity: 0.8;' : 'display: none;'}"><span>预览: </span><span id="breezetts2-regex-preview">无</span></div>
                                <div class="breezetts2-path-container"><input type="text" id="breezetts2-local-path" class="breezetts2-path-display" value="${pathDisplay}" readonly title="${pathDisplay}"><button class="menu_button" id="breezetts2-choose-folder" title="选择本地文件夹" style="${supportsDirPicker ? '' : 'display:none;'}">${mvIcon('folder')} 选择</button><button class="menu_button breezetts2-auth-btn" id="breezetts2-auth-btn" title="需授权读写权限" style="display:none;">${mvIcon('refresh')} 授权</button></div>
                                <div class="breezetts2-audio-pool"><div>已缓存音频: <span id="breezetts2-cache-count">0</span> 条</div><div class="breezetts2-audio-pool-actions"><button class="menu_button" id="breezetts2-scan-import" title="${supportsDirPicker ? '扫描本地目录' : '选择音频或备份文件导入'}">${mvIcon('download')} ${supportsDirPicker ? '扫描导入' : '文件导入'}</button><button class="menu_button" id="breezetts2-export-cache" title="${supportsDirPicker ? '导出到文件夹' : '打包为单文件备份下载'}">${mvIcon('box')} 导出备份</button><button class="menu_button" id="breezetts2-clear-cache" title="清空缓存">${mvIcon('trash')} 清空</button></div></div>
                            </div>
                            <div class="breezetts2-setting-module">
                                <div class="breezetts2-module-header">${mvIcon('box')} 资源包备份与导入（.mvpack 加密封装） <span class="breezetts2-info" tabindex="0">!<span class="breezetts2-info-body">采用非压缩包防扫描格式（.mvpack），支持手机与电脑本地备份，网盘存储不泄露内部文件名；导入时支持勾选模块及重名音效覆盖/跳过处理。</span></span></div>
                                <div class="breezetts2-vfx-switch-grid" style="margin-bottom:8px;">
                                    <label class="breezetts2-vfx-switch-cell"><span>角色声线</span><input type="checkbox" class="mv-pack-exp-chk" value="voices" checked></label>
                                    <label class="breezetts2-vfx-switch-cell"><span>视效包</span><input type="checkbox" class="mv-pack-exp-chk" value="vfx" checked></label>
                                    <label class="breezetts2-vfx-switch-cell"><span>悬浮字体包</span><input type="checkbox" class="mv-pack-exp-chk" value="textVfx" checked></label>
                                    <label class="breezetts2-vfx-switch-cell"><span>角色资源包</span><input type="checkbox" class="mv-pack-exp-chk" value="charResources" checked></label>
                                    <label class="breezetts2-vfx-switch-cell"><span>亲密关系包（独立）</span><input type="checkbox" class="mv-pack-exp-chk" value="intimate"></label>
                                </div>
                                <div style="display:flex;gap:8px;flex-wrap:wrap;">
                                    <button type="button" class="menu_button" id="breezetts2-mvpack-export" style="flex:1;min-width:130px;">${mvIcon('save')} 导出 .mvpack</button>
                                    <button type="button" class="menu_button" id="breezetts2-mvpack-import" style="flex:1;min-width:130px;">${mvIcon('upload')} 导入 .mvpack</button>
                                    <input type="file" id="breezetts2-mvpack-file" accept=".mvpack" style="display:none;">
                                </div>
                            </div>
                            <div class="breezetts2-setting-module">
                                <div class="breezetts2-module-header">${mvIcon('save')} 配置预设</div>
                                <div class="breezetts2-preset-bar breezetts2-preset-compact" style="margin-bottom:0;">
                                    <select id="breezetts2-preset-select" class="text_pole" title="切换配置预设"></select>
                                    <input type="text" id="breezetts2-preset-name" class="text_pole" placeholder="重命名或新预设名...">
                                    <div id="breezetts2-preset-save" class="menu_button" title="保存/新建预设">${mvIcon('save')}</div>
                                    <div id="breezetts2-preset-delete" class="menu_button" title="删除预设">${mvIcon('trash')}</div>
                                </div>
                            </div>
                        </div>
                        </div>
        `;
        const panel = mountStudioModal({
            getSettings,
            saveSettings,
            getCardId,
            getComfyConfig,
            getVoiceMap,
            getVoiceSourceMap,
            getMergedCharacterList,
            syncCastCharacters,
            collectChatCharacterProfiles,
            resolveNpcVoice,
            normalizeVoiceTag: (t) => parseVoiceTag(t)?.raw || '',
            getCharacterFirstAppearanceMap,
            resolveCharColor,
            setCharColor: (charName, hex) => {
                const key = String(charName || '').trim() || '旁白';
                const colorMap = getCharColorMap();
                if (hex) colorMap[key] = hex;
                else delete colorMap[key];
                saveSettings();
            },
            isCharKaomojiEnabled,
            deleteCastCharacter: (charName) => {
                const key = String(charName || '').trim();
                if (!key) return;
                const voiceMap = getVoiceMap();
                const sourceMap = getVoiceSourceMap();
                const firstFloorMap = getCharFirstFloorMap();
                const archivedMap = getCharArchivedMap();
                delete voiceMap[key];
                delete sourceMap[key];
                delete firstFloorMap[key];
                archivedMap[key] = true;
                saveSettings();
            },
            setCharKaomojiEnabled: (charName, enabled) => {
                const key = String(charName || '').trim() || '旁白';
                const map = getCharKaomojiMap();
                map[key] = !!enabled;
                saveSettings();
            },
            escapeHtmlAttrText,
            fetchWithTimeout,
            onVoiceListChanged: () => {
                const refreshBtn = document.getElementById('breezetts2-refresh-voices');
                if (refreshBtn) refreshBtn.click();
            },
            onCharacterVoiceChanged,
            openSettingsSubTab: (subTab, opts = {}) => {
                const host = document.getElementById('breezetts2-settings-host');
                if (!host) return;
                const tabBtn = host.querySelector(`.breezetts2-tab-btn[data-tab="${subTab}"]`);
                if (tabBtn) tabBtn.click();
                const scrollEl = host.querySelector('#mv-settings-scroll');
                if (scrollEl) scrollEl.scrollTop = 0;
                if (opts?.guideConnect) {
                    const guide = host.querySelector('#mv-connect-guide-banner');
                    if (guide) guide.style.display = '';
                    const hostInp = host.querySelector('#breezetts2-quick-host');
                    if (hostInp) {
                        hostInp.classList.remove('mv-guide-highlight');
                        void hostInp.offsetWidth;
                        hostInp.classList.add('mv-guide-highlight');
                        setTimeout(() => {
                            try { hostInp.focus(); hostInp.select(); } catch {}
                        }, 120);
                        setTimeout(() => hostInp.classList.remove('mv-guide-highlight'), 3600);
                    }
                }
                if (opts?.highlightMaster) {
                    const masterCard = host.querySelector('#breezetts2-plugin-master-card');
                    if (masterCard) {
                        masterCard.classList.remove('mv-guide-highlight');
                        void masterCard.offsetWidth;
                        masterCard.classList.add('mv-guide-highlight');
                        setTimeout(() => masterCard.classList.remove('mv-guide-highlight'), 3600);
                    }
                }
            },
        }, html);
        if (!panel) return;

        panel.querySelector('#mv-connect-guide-close')?.addEventListener('click', () => {
            const g = panel.querySelector('#mv-connect-guide-banner');
            if (g) g.style.display = 'none';
        });

        const settingsScrollEl = panel.querySelector('#mv-settings-scroll');
        panel.querySelectorAll('.breezetts2-tab-btn').forEach(tabBtn => {
            tabBtn.onclick = () => {
                const target = tabBtn.dataset.tab;
                panel.querySelectorAll('.breezetts2-tab-btn').forEach(b => b.classList.toggle('active', b === tabBtn));
                panel.querySelectorAll('.breezetts2-tab-pane').forEach(p => p.classList.toggle('active', p.dataset.tabPane === target));
                if (settingsScrollEl) settingsScrollEl.scrollTop = 0;
                syncAllRangeFills(panel);
            };
        });

        // 快捷 IP / 端口同步 & 双端连通检测
        const quickHostEl = panel.querySelector('#breezetts2-quick-host');
        const quickPortEl = panel.querySelector('#breezetts2-quick-port');
        const comfyHostEl = panel.querySelector('#breezetts2-comfy-host');
        const comfyPortEl = panel.querySelector('#breezetts2-comfy-port');
        const quickApplyBtn = panel.querySelector('#breezetts2-quick-apply');
        const quickTestBtn = panel.querySelector('#breezetts2-quick-test');
        const quickStatusEl = panel.querySelector('#breezetts2-quick-status');
        let prevSyncedHost = (quickHostEl?.value || '').trim() || '127.0.0.1';
        const applyQuickHostPort = (silent = false) => {
            const rawHost = (quickHostEl?.value || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '') || '127.0.0.1';
            const rawPort = (quickPortEl?.value || '').trim();
            const portNum = parseInt(rawPort, 10);
            if (!portNum || portNum < 1 || portNum > 65535) {
                if (!silent && window.toastr) window.toastr.warning('请输入有效的月声端口号（1 ~ 65535）');
                return false;
            }
            if (comfyHostEl && (!comfyHostEl.value.trim() || comfyHostEl.value.trim() === prevSyncedHost)) {
                comfyHostEl.value = rawHost;
            }
            prevSyncedHost = rawHost;
            const cHost = (comfyHostEl?.value || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '') || rawHost;
            const cPort = parseInt((comfyPortEl?.value || '').trim(), 10) || 8188;

            const s = getSettings();
            const rewriteUrl = (oldUrl, fallbackPath) => {
                try {
                    const u = new URL(oldUrl || `http://${rawHost}:${portNum}${fallbackPath}`);
                    u.hostname = rawHost;
                    u.port = String(portNum);
                    return u.toString();
                } catch (e) {
                    return `http://${rawHost}:${portNum}${fallbackPath}`;
                }
            };
            s.ttsServer = `http://${rawHost}:${portNum}`;
            s.apiUrl = rewriteUrl(s.apiUrl, '/tts');
            s.cloningUrl = rewriteUrl(s.cloningUrl, '/api/v1/breezetts2_cloning');
            s.voiceListUrl = rewriteUrl(s.voiceListUrl, '/voices');
            const comfyCfg = getComfyConfig();
            comfyCfg.origin = `http://${cHost}:${cPort}`;
            const urlInp = panel.querySelector('#breezetts2-url');
            const cloneInp = panel.querySelector('#breezetts2-clone-url');
            const listInp = panel.querySelector('#breezetts2-voice-list-url');
            if (urlInp) urlInp.value = s.apiUrl;
            if (cloneInp) cloneInp.value = s.cloningUrl;
            if (listInp) listInp.value = s.voiceListUrl;
            if (quickHostEl) quickHostEl.value = rawHost;
            if (comfyHostEl) comfyHostEl.value = cHost;
            if (comfyPortEl) comfyPortEl.value = String(cPort);
            saveSettings();
            if (!silent && window.toastr) window.toastr.success(`已同步：月声 ${rawHost}:${portNum} · ComfyUI ${cHost}:${cPort}`);
            return true;
        };
        if (quickApplyBtn) quickApplyBtn.onclick = () => {
            if (applyQuickHostPort(false)) {
                probeSidecarConnection();
            }
        };
        [quickHostEl, quickPortEl, comfyHostEl, comfyPortEl].forEach(el => {
            if (el) el.onkeydown = (e) => {
                if (e.key === 'Enter' && applyQuickHostPort(false)) {
                    probeSidecarConnection();
                }
            };
        });
        if (quickTestBtn) {
            quickTestBtn.onclick = async () => {
                if (!applyQuickHostPort(true)) return;
                const s = getSettings();
                const sidecarOrigin = (s.ttsServer || 'http://127.0.0.1:7881').replace(/\/+$/, '');
                const comfyOrigin = (getComfyConfig().origin || 'http://127.0.0.1:8188').replace(/\/+$/, '');
                quickTestBtn.disabled = true;
                if (quickStatusEl) quickStatusEl.textContent = '正在检测月声后端与 ComfyUI...';
                let sidecarOk = false;
                let ttsAlive = false;
                let comfyOk = false;
                let comfyErr = '';
                let healthJson = null;
                try {
                    const hr = await fetch(`${sidecarOrigin}/health`, { signal: AbortSignal.timeout(4000) });
                    if (hr.ok) {
                        healthJson = await hr.json();
                        sidecarOk = true;
                        ttsAlive = Boolean(healthJson?.tts_alive || healthJson?.backend_ok);
                    }
                } catch {}
                if (sidecarOk) {
                    try {
                        const cs = await fetchComfyStatus(sidecarOrigin, comfyOrigin);
                        comfyOk = Boolean(cs?.comfyui_reachable || cs?.comfy_online);
                        if (cs?.tts_alive) ttsAlive = true;
                        comfyErr = cs?.error || '';
                    } catch (e) {
                        comfyErr = e.message;
                    }
                }
                const ttsBadge = sidecarOk
                    ? (ttsAlive ? '🟢 月声侧车与 TTS 已连接' : '🟡 月声侧车在线（TTS 未拉起）')
                    : '🔴 月声侧车未连接';
                const comfyBadge = comfyOk
                    ? '🟢 ComfyUI 已连接'
                    : (sidecarOk ? `🔴 ComfyUI 未连接${comfyErr ? ` (${comfyErr})` : ''}` : '⚪ ComfyUI 未检测（需先连上侧车）');
                let extraHint = '';
                if (sidecarOk && Number(healthJson?.api_level || 0) < 2) {
                    extraHint += `<div style="margin-top:4px;color:#fbbf24;">⚠️ 当前为旧版后端（${healthJson?.about?.version || '旧版'}）：语音功能可正常使用，图坊/生图等新功能需更新后端。</div>`;
                }
                if (sidecarOk && healthJson?.isnetis_ready === false) {
                    extraHint += `<div style="margin-top:4px;color:#93c5fd;">📦 未检测到抠图模型 <code>isnetis.onnx</code>（立绘自动抠图需要）：<a href="https://hf-mirror.com/spaces/skytnt/anime-remove-background/resolve/main/isnetis.onnx" target="_blank" rel="noopener" style="color:#60a5fa;text-decoration:underline;">镜像下载</a> <button type="button" class="menu_button" id="breezetts2-open-data-dir" style="padding:1px 7px;font-size:0.9em;margin-left:4px;display:inline-flex;width:auto;">打开安放目录</button></div>`;
                }
                if (quickStatusEl) {
                    quickStatusEl.innerHTML = `${ttsBadge} &nbsp;|&nbsp; ${comfyBadge}${extraHint}`;
                    const openDirBtn = quickStatusEl.querySelector('#breezetts2-open-data-dir');
                    if (openDirBtn) {
                        openDirBtn.onclick = async () => {
                            try {
                                const r = await fetch(`${sidecarOrigin}/sidecar/open_dir`, {
                                    method: 'POST',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({ target: 'data' }),
                                });
                                const d = await r.json();
                                if (!d?.ok && d?.path) toastr.info(`请将 isnetis.onnx 放入：${d.path}`);
                            } catch {
                                toastr.info('请将 isnetis.onnx 放入 MoonVoice\\data 目录');
                            }
                        };
                    }
                }
                setSidecarConnected(sidecarOk);
                if (sidecarOk) {
                    const guide = panel.querySelector('#mv-connect-guide-banner');
                    if (guide) guide.style.display = 'none';
                }
                quickTestBtn.disabled = false;
            };
        }

        const checkUpdateBtn = panel.querySelector('#breezetts2-check-update');
        if (checkUpdateBtn) {
            checkUpdateBtn.onclick = async () => {
                const s = getSettings();
                const sidecarOrigin = (s.ttsServer || 'http://127.0.0.1:7881').replace(/\/+$/, '');
                checkUpdateBtn.disabled = true;
                if (quickStatusEl) quickStatusEl.textContent = '正在检查后端脚本更新...';
                try {
                    const r = await fetch(`${sidecarOrigin}/sidecar/check_update`, { signal: AbortSignal.timeout(12000) });
                    if (r.status === 404) {
                        if (quickStatusEl) quickStatusEl.textContent = '⚠️ 当前侧车为旧版底座，不支持在线热更新脚本，请先替换新版底座 exe。';
                        return;
                    }
                    const d = await r.json();
                    if (!d?.ok) {
                        if (quickStatusEl) quickStatusEl.textContent = `检查更新失败：${d?.error || '网络不可达'}`;
                        return;
                    }
                    if (!d.has_update) {
                        if (quickStatusEl) quickStatusEl.textContent = `✅ 当前后端已是最新（${d.local_version}）`;
                        return;
                    }
                    if (quickStatusEl) {
                        quickStatusEl.innerHTML = `🆕 发现后端脚本新版 <b>${d.remote_version}</b>（当前 ${d.local_version}） <button type="button" class="menu_button" id="breezetts2-apply-script-update" style="padding:2px 8px;font-size:0.9em;margin-left:6px;display:inline-flex;width:auto;">一键更新脚本</button>`;
                        const applyBtn = quickStatusEl.querySelector('#breezetts2-apply-script-update');
                        if (applyBtn) {
                            applyBtn.onclick = async () => {
                                applyBtn.disabled = true;
                                applyBtn.textContent = '更新中...';
                                try {
                                    const ur = await fetch(`${sidecarOrigin}/sidecar/update_script`, {
                                        method: 'POST',
                                        headers: { 'Content-Type': 'application/json' },
                                        body: JSON.stringify({ url: d.url || '' }),
                                    });
                                    const ud = await ur.json();
                                    if (!ur.ok || !ud?.ok) throw new Error(ud?.detail || `HTTP ${ur.status}`);
                                    quickStatusEl.innerHTML = `✅ 已更新后端脚本至 <b>${ud.version}</b>，请重启本地 sidecar 窗口生效！`;
                                } catch (e) {
                                    quickStatusEl.textContent = `❌ 更新失败：${e.message}`;
                                }
                            };
                        }
                    }
                } catch (e) {
                    if (quickStatusEl) quickStatusEl.textContent = `检查更新失败：请先确保月声侧车已启动 (${e.message})`;
                } finally {
                    checkUpdateBtn.disabled = false;
                }
            };
        }

        // 颜文字设置与词库管理
        const kaoEnableChk = panel.querySelector('#breezetts2-kaomoji-enable');
        const kaoPosSel = panel.querySelector('#breezetts2-kaomoji-pos');
        const kaoPlayChk = panel.querySelector('#breezetts2-kaomoji-anim-play');
        const kaoIdleChk = panel.querySelector('#breezetts2-kaomoji-anim-idle');
        const kaoAmpSel = panel.querySelector('#breezetts2-kaomoji-amp');
        const kaoRows = ['#breezetts2-kaomoji-pos-row', '#breezetts2-kaomoji-play-row', '#breezetts2-kaomoji-idle-row', '#breezetts2-kaomoji-amp-row']
            .map(id => panel.querySelector(id)).filter(Boolean);
        if (kaoEnableChk) {
            kaoEnableChk.onchange = (e) => {
                const s = getSettings();
                s.inlineKaomojiEnabled = e.target.checked;
                kaoRows.forEach(r => { r.style.display = e.target.checked ? '' : 'none'; });
                saveSettings();
                applyInlineColorVar();
                refreshAllMessages();
            };
        }
        if (kaoPosSel) {
            kaoPosSel.onchange = (e) => {
                const s = getSettings();
                s.inlineKaomojiPosition = e.target.value || 'text-end';
                saveSettings();
                applyInlineColorVar();
                refreshAllMessages();
            };
        }
        if (kaoPlayChk) {
            kaoPlayChk.onchange = (e) => {
                const s = getSettings();
                s.inlineKaomojiAnimOnPlay = e.target.checked;
                saveSettings();
                applyInlineColorVar();
            };
        }
        if (kaoIdleChk) {
            kaoIdleChk.onchange = (e) => {
                const s = getSettings();
                s.inlineKaomojiAnimIdle = e.target.checked;
                saveSettings();
                applyInlineColorVar();
            };
        }
        if (kaoAmpSel) {
            kaoAmpSel.onchange = (e) => {
                const s = getSettings();
                s.inlineKaomojiAmplitude = e.target.value || '1';
                saveSettings();
                applyInlineColorVar();
            };
        }

        const kaoMoodSel = panel.querySelector('#breezetts2-kaomoji-mood');
        const kaoListEl = panel.querySelector('#breezetts2-kaomoji-bank-list');
        const kaoNewInput = panel.querySelector('#breezetts2-kaomoji-new');
        const kaoAddBtn = panel.querySelector('#breezetts2-kaomoji-add');
        const kaoResetBtn = panel.querySelector('#breezetts2-kaomoji-reset');
        const ensureWritableKaomojiBank = () => {
            const s = getSettings();
            if (!s.kaomojiBank || typeof s.kaomojiBank !== 'object') {
                s.kaomojiBank = getActiveKaomojiBank();
            }
            for (const m of KAOMOJI_MOOD_META) {
                if (!Array.isArray(s.kaomojiBank[m.key])) {
                    s.kaomojiBank[m.key] = [...DEFAULT_KAOMOJI_BANK[m.key]];
                }
            }
            return s.kaomojiBank;
        };
        const renderKaomojiBankList = () => {
            if (!kaoMoodSel || !kaoListEl) return;
            const moodKey = kaoMoodSel.value || 'cry';
            const bank = getActiveKaomojiBank();
            const items = bank[moodKey] || [];
            if (!items.length) {
                kaoListEl.innerHTML = '<div style="font-size:0.82em; opacity:0.6; padding:6px;">该分类暂无颜文字</div>';
                return;
            }
            kaoListEl.innerHTML = items.map((text, idx) =>
                `<span class="breezetts2-kaomoji-chip">${escapeHtmlAttrText(text)}<button type="button" class="breezetts2-kaomoji-chip-del" data-idx="${idx}" title="移除">×</button></span>`
            ).join('');
            kaoListEl.querySelectorAll('.breezetts2-kaomoji-chip-del').forEach(del => {
                del.onclick = () => {
                    const bankObj = ensureWritableKaomojiBank();
                    const idx = parseInt(del.dataset.idx, 10);
                    if (!isNaN(idx)) {
                        bankObj[moodKey].splice(idx, 1);
                        saveSettings();
                        renderKaomojiBankList();
                        refreshAllMessages();
                    }
                };
            });
        };
        if (kaoMoodSel) {
            kaoMoodSel.onchange = renderKaomojiBankList;
            renderKaomojiBankList();
        }
        const addKaomojiToBank = () => {
            if (!kaoMoodSel || !kaoNewInput) return;
            const val = kaoNewInput.value.trim();
            if (!val) return;
            const moodKey = kaoMoodSel.value || 'cry';
            const bankObj = ensureWritableKaomojiBank();
            if (!bankObj[moodKey].includes(val)) {
                bankObj[moodKey].push(val);
                saveSettings();
                refreshAllMessages();
            }
            kaoNewInput.value = '';
            renderKaomojiBankList();
        };
        if (kaoAddBtn) kaoAddBtn.onclick = addKaomojiToBank;
        if (kaoNewInput) kaoNewInput.onkeydown = (e) => { if (e.key === 'Enter') addKaomojiToBank(); };
        if (kaoResetBtn) {
            kaoResetBtn.onclick = () => {
                if (!confirm('确定要恢复默认颜文字保存库吗？自定义的增删将被重置。')) return;
                const s = getSettings();
                s.kaomojiBank = null;
                saveSettings();
                renderKaomojiBankList();
                refreshAllMessages();
                if (window.toastr) window.toastr.success('已恢复默认颜文字库');
            };
        }

        // 一键停止全部循环音
        const stopAllAmbBtn = panel.querySelector('#breezetts2-stop-all-ambient');
        if (stopAllAmbBtn) {
            stopAllAmbBtn.onclick = () => {
                AmbientPlayer.stop();
                if (window.toastr) window.toastr.info('已停止全部场景循环音');
            };
        }

        const bindInput = (id, field) => { const el = panel.querySelector(id); if (el) { el.oninput = el.onchange = (e) => { const s = getSettings(); s[field] = e.target.value; saveSettings(); }; } };
        bindInput('#breezetts2-url', 'apiUrl'); bindInput('#breezetts2-clone-url', 'cloningUrl'); bindInput('#breezetts2-voice-list-url', 'voiceListUrl'); bindInput('#breezetts2-model', 'model');

        const parsingModeSelect = panel.querySelector('#breezetts2-parsing-mode');
        if (parsingModeSelect) {
            parsingModeSelect.onchange = (e) => {
                const s = getSettings();
                s.parsingMode = e.target.value;
                saveSettings();
                refreshAllMessages();
                // 音频间隔现在是全局设置（所有模式都生效），不再随解析模式显示/隐藏
            };
        }
        const skipNarratorChk = panel.querySelector('#breezetts2-skip-narrator');
        if (skipNarratorChk) {
            skipNarratorChk.onchange = (e) => {
                const s = getSettings();
                s.skipNarrator = e.target.checked;
                saveSettings();
                refreshAllMessages();
            };
        }

        // 音频输出模式切换（TT酒馆 / 普通酒馆）与音色库对比试听
        const audioModeSelect = panel.querySelector('#breezetts2-audio-output-mode');
        const audioModeBadge = panel.querySelector('#breezetts2-audio-mode-badge');
        const audioTestVoiceSel = panel.querySelector('#breezetts2-audio-test-voice');
        const audioTestBtn = panel.querySelector('#breezetts2-audio-test-btn');
        let modeTestAudio = null;
        let modeTestRevoke = null;
        let modeTestPending = false;
        const stopModeTestAudio = () => {
            modeTestPending = false;
            if (modeTestAudio) {
                try {
                    modeTestAudio.onended = null;
                    modeTestAudio.onerror = null;
                    modeTestAudio.pause();
                    modeTestAudio.removeAttribute('src');
                    modeTestAudio.load();
                } catch {}
                modeTestAudio = null;
            }
            if (typeof modeTestRevoke === 'function') {
                try { modeTestRevoke(); } catch {}
                modeTestRevoke = null;
            }
            if (audioTestBtn) {
                audioTestBtn.classList.remove('playing');
                audioTestBtn.innerHTML = '<i class="fa-solid fa-volume-high"></i> <span>试听</span>';
            }
        };
        if (audioModeSelect) {
            audioModeSelect.value = getAudioOutputMode();
            audioModeSelect.onchange = (e) => {
                stopModeTestAudio();
                const nextMode = e.target.value === 'tt' ? 'tt' : 'standard';
                const s = getSettings();
                s.audioOutputMode = nextMode;
                s.audioOutputModeUserSet = true;
                setAudioOutputMode(nextMode, { userSet: true });
                saveSettings();
                if (audioModeBadge) {
                    audioModeBadge.textContent = '已手动锁定（重启保持）';
                }
                if (typeof toastr !== 'undefined') {
                    toastr.success(`已切换为「${nextMode === 'tt' ? 'TT酒馆' : '普通酒馆'}」音频输出并记住选择`);
                }
            };
        }
        if (audioTestVoiceSel) {
            const fillModeTestVoices = async () => {
                const s = getSettings();
                const listUrl = s.voiceListUrl || 'http://127.0.0.1:7881/voices';
                try {
                    const resp = await fetchWithTimeout(listUrl, { mode: 'cors' });
                    const data = await resp.json();
                    const voices = Array.isArray(data) ? data : (data.voices || []);
                    const valid = voices
                        .map(v => (typeof v === 'string' ? { id: v, name: v } : { id: v?.id || v?.name || '', name: v?.name || v?.id || '', tag: v?.tag || '' }))
                        .filter(v => v.id);
                    if (!valid.length) {
                        audioTestVoiceSel.innerHTML = '<option value="">音色库暂无可用音色</option>';
                        return;
                    }
                    const preferred = s.defaultVoice && valid.some(v => v.id === s.defaultVoice) ? s.defaultVoice : valid[0].id;
                    audioTestVoiceSel.innerHTML = valid.map(v => {
                        const label = v.tag ? `[${v.tag}] ${v.name}` : v.name;
                        return `<option value="${escapeHtmlAttrText(v.id)}"${v.id === preferred ? ' selected' : ''}>${escapeHtmlAttrText(label)}</option>`;
                    }).join('');
                } catch {
                    audioTestVoiceSel.innerHTML = '<option value="">加载音色库失败（请检查侧车连接）</option>';
                }
            };
            fillModeTestVoices();
        }
        if (audioTestBtn) {
            audioTestBtn.onclick = async () => {
                if (modeTestAudio || modeTestPending) {
                    stopModeTestAudio();
                    return;
                }
                const vid = audioTestVoiceSel?.value || '';
                if (!vid) {
                    if (typeof toastr !== 'undefined') toastr.warning('请先选择一个音色库音色');
                    return;
                }
                const s = getSettings();
                const sidecarBase = (s.voiceListUrl || 'http://127.0.0.1:7881/voices')
                    .replace(/\/+$/, '').replace(/\/voices$/, '');
                const encodedVid = vid.split('/').map(encodeURIComponent).join('/');
                const audioUrl = `${sidecarBase}/voices/${encodedVid}/audio`;
                const targetMode = audioModeSelect?.value === 'tt' ? 'tt' : 'standard';
                modeTestPending = true;
                audioTestBtn.classList.add('playing');
                audioTestBtn.innerHTML = '<i class="fa-solid fa-circle-stop"></i> <span>停止</span>';
                try {
                    const res = await createAudioForUrl(audioUrl, { mode: targetMode, volume: s.volume ?? 1.0 });
                    if (!modeTestPending) {
                        res.revoke();
                        return;
                    }
                    modeTestAudio = res.audio;
                    modeTestRevoke = res.revoke;
                    modeTestAudio.onended = stopModeTestAudio;
                    modeTestAudio.onerror = () => {
                        stopModeTestAudio();
                        if (typeof toastr !== 'undefined') toastr.error('试听失败，请检查侧车连接');
                    };
                    await modeTestAudio.play();
                } catch (e) {
                    stopModeTestAudio();
                    if (typeof toastr !== 'undefined') toastr.error('试听失败: ' + e.message);
                }
            };
        }

        // 音频间隔：允许小数。输入过程中不做激进矫正，否则打 "0.5" 会在中途被截成 0。
        const bindGapInput = (id, field) => {
            const el = panel.querySelector(id);
            if (!el) return;
            el.oninput = (e) => {
                const s = getSettings();
                const v = parseFloat(e.target.value);
                s[field] = isNaN(v) ? 0 : Math.max(0, Math.min(10, v));
                saveSettings();
            };
        };
        bindGapInput('#breezetts2-segment-gap', 'segmentGap');
        bindGapInput('#breezetts2-speaker-change-gap', 'speakerChangeGap');

        const bindCheckbox = (id, field, needRefresh = false) => { const el = panel.querySelector(id); if (el) { el.onchange = (e) => { const s = getSettings(); s[field] = e.target.checked; saveSettings(); if (needRefresh) refreshAllMessages(); }; } };
        const applyMasterSwitchesToUI = () => {
            const s = getSettings();
            const pluginOn = s.pluginEnabled !== false;
            const ttsOn = pluginOn && s.ttsEnabled !== false;
            const comfyOn = pluginOn && s.comfyui?.enabled !== false;
            const masterCard = panel.querySelector('#breezetts2-plugin-master-card');
            const masterBadge = panel.querySelector('#breezetts2-plugin-master-badge');
            if (masterCard) masterCard.classList.toggle('is-off', !pluginOn);
            if (masterBadge) masterBadge.textContent = pluginOn ? '已开启' : '已关闭';
            document.querySelectorAll('.mv-nav-btn[data-main-tab="image"]').forEach(b => {
                b.style.display = (!pluginOn || s.comfyui?.enabled !== false) ? '' : 'none';
            });
            document.querySelectorAll('.breezetts2-play, .breezetts2-infer').forEach(b => { b.style.display = ttsOn ? '' : 'none'; });
            document.querySelectorAll('.breezetts2-illustrate').forEach(b => { b.style.display = comfyOn ? '' : 'none'; });
            const cToggle = panel.querySelector('#mv-comfy-enabled');
            if (cToggle) cToggle.checked = s.comfyui?.enabled !== false;
        };
        const mPluginMaster = panel.querySelector('#breezetts2-plugin-master-enabled');
        if (mPluginMaster) mPluginMaster.onchange = (e) => {
            const s = getSettings();
            const nextOn = Boolean(e.target.checked);
            s.pluginEnabled = nextOn;
            saveSettings();
            if (!nextOn) {
                try { AmbientPlayer.stop(); } catch {}
                try { TTSPlayerWindow.hide(); } catch {}
                try { attachBottomProgress(null); } catch {}
                try { cancelInferenceTasks({ abortRunning: true }); } catch {}
            }
            syncChatTagHiding();
            syncSceneVfxFromSettings();
            applyMasterSwitchesToUI();
            refreshAllMessages();
            refreshStudioPowerState();
            if (nextOn) {
                probeSidecarConnection();
                if (window.toastr) window.toastr.success('月声插件已开启');
            } else {
                if (window.toastr) window.toastr.info('月声插件已彻底关闭（不干扰原版预设与聊天）');
            }
        };
        const mTts = panel.querySelector('#breezetts2-master-tts');
        const mComfy = panel.querySelector('#breezetts2-master-comfy');
        const mAutoIllus = panel.querySelector('#breezetts2-master-auto-illus');
        const mParaIllus = panel.querySelector('#breezetts2-master-para-illus');
        if (mTts) mTts.onchange = (e) => {
            const s = getSettings();
            s.ttsEnabled = e.target.checked;
            saveSettings();
            applyMasterSwitchesToUI();
            refreshAllMessages();
        };
        if (mComfy) mComfy.onchange = (e) => {
            const cfg = getComfyConfig();
            cfg.enabled = e.target.checked;
            saveSettings();
            applyMasterSwitchesToUI();
            refreshAllMessages();
        };
        if (mAutoIllus) mAutoIllus.onchange = (e) => {
            const cfg = getComfyConfig();
            cfg.autoIllustrate = e.target.checked;
            saveSettings();
        };
        if (mParaIllus) mParaIllus.onchange = (e) => {
            const cfg = getComfyConfig();
            cfg.manualParaIllustrate = e.target.checked;
            saveSettings();
            refreshAllMessages();
        };
        const mScheduleSel = panel.querySelector('#breezetts2-master-schedule-mode');
        if (mScheduleSel) mScheduleSel.onchange = (e) => {
            const cfg = getComfyConfig();
            cfg.autoScheduleMode = e.target.value || 'image_first';
            saveSettings();
        };
        const assistFreqSel = panel.querySelector('#breezetts2-assist-image-freq');
        if (assistFreqSel) assistFreqSel.onchange = (e) => {
            const cfg = getComfyConfig();
            cfg.imageFreqMode = e.target.value || 'rich';
            saveSettings();
            refreshAllMessages();
        };
        const mSyncCorpus = panel.querySelector('#breezetts2-master-sync-corpus');
        if (mSyncCorpus) mSyncCorpus.onchange = (e) => {
            const cfg = getComfyConfig();
            cfg.syncCorpusToPrompt = e.target.checked;
            saveSettings();
        };

        const ensureMoonAssist = () => {
            const s = getSettings();
            if (!s.moonAssist || typeof s.moonAssist !== 'object') {
                s.moonAssist = { ...defaultSettings.moonAssist };
            }
            return s.moonAssist;
        };
        const assistBody = panel.querySelector('#breezetts2-assist-body');
        const assistEn = panel.querySelector('#breezetts2-assist-enabled');
        const assistVoice = panel.querySelector('#breezetts2-assist-voice');
        const assistImage = panel.querySelector('#breezetts2-assist-image');
        const assistCorpus = panel.querySelector('#breezetts2-assist-corpus');
        const assistIntimate = panel.querySelector('#breezetts2-assist-intimate');
        const assistImageBody = panel.querySelector('#breezetts2-assist-image-body');
        if (assistEn) assistEn.onchange = (e) => {
            const ma = ensureMoonAssist();
            ma.enabled = e.target.checked;
            if (assistBody) assistBody.style.display = ma.enabled ? '' : 'none';
            const s = getSettings();
            if (s.promptInjection) s.promptInjection.enabled = ma.enabled && (ma.voiceRules !== false);
            saveSettings();
        };
        if (assistVoice) assistVoice.onchange = (e) => {
            const ma = ensureMoonAssist();
            ma.voiceRules = e.target.checked;
            const s = getSettings();
            if (s.promptInjection) s.promptInjection.enabled = e.target.checked;
            saveSettings();
        };
        if (assistImage) assistImage.onchange = (e) => {
            ensureMoonAssist().imageRules = e.target.checked;
            saveSettings();
        };
        if (assistCorpus) assistCorpus.onchange = (e) => {
            const on = e.target.checked;
            ensureMoonAssist().imageCorpus = on;
            getComfyConfig().syncCorpusToPrompt = on;
            if (mSyncCorpus) mSyncCorpus.checked = on;
            saveSettings();
        };
        if (assistIntimate) assistIntimate.onchange = (e) => {
            ensureMoonAssist().intimateEnabled = e.target.checked;
            saveSettings();
        };
        if (assistImageBody) assistImageBody.onchange = () => {
            const val = assistImageBody.value.trim();
            ensureMoonAssist().imageRulesBody = val === DEFAULT_IMAGE_ASSIST_RULES.trim() ? '' : val;
            saveSettings();
        };
        panel.querySelector('#breezetts2-assist-image-reset')?.addEventListener('click', () => {
            ensureMoonAssist().imageRulesBody = '';
            if (assistImageBody) assistImageBody.value = DEFAULT_IMAGE_ASSIST_RULES;
            saveSettings();
            if (typeof toastr !== 'undefined') toastr.success('已恢复默认 MOSS 生图规则');
        });
        panel.querySelector('#breezetts2-assist-copy-guide')?.addEventListener('click', async () => {
            try {
                await navigator.clipboard.writeText(PRESET_CONFLICT_AUDIT_GUIDE);
                if (typeof toastr !== 'undefined') toastr.success('已复制预设冲突排查引导词，发给大模型即可');
            } catch {
                if (typeof toastr !== 'undefined') toastr.info('复制失败，请手动授权剪贴板');
            }
        });
        applyMasterSwitchesToUI();
        bindCheckbox('#breezetts2-enable-inline', 'enableInline', true);
        const inlineEnableChk = panel.querySelector('#breezetts2-enable-inline');
        const inlineThemeRow = panel.querySelector('#breezetts2-inline-theme-row');
        const inlineScrollRow = panel.querySelector('#breezetts2-inline-scroll-row');
        const inlineTextColorRow = panel.querySelector('#breezetts2-inline-text-color-row');
        const inlineTextDarkenRow = panel.querySelector('#breezetts2-inline-text-darken-row');
        const inlineTextColorChk = panel.querySelector('#breezetts2-inline-text-color-override');
        const inlineTextDarkenInput = panel.querySelector('#breezetts2-inline-text-darken');
        const inlineTextDarkenVal = panel.querySelector('#breezetts2-inline-text-darken-val');
        if (inlineEnableChk) {
            const origOnChange = inlineEnableChk.onchange;
            inlineEnableChk.onchange = (e) => {
                if (origOnChange) origOnChange(e);
                const enabled = e.target.checked;
                if (inlineThemeRow) inlineThemeRow.style.display = enabled ? '' : 'none';
                if (inlineScrollRow) inlineScrollRow.style.display = enabled ? '' : 'none';
                if (inlineTextColorRow) inlineTextColorRow.style.display = enabled ? '' : 'none';
                if (inlineTextDarkenRow) inlineTextDarkenRow.style.display = (enabled && inlineTextColorChk?.checked) ? '' : 'none';
            };
        }
        if (inlineTextColorChk) {
            inlineTextColorChk.onchange = (e) => {
                const s = getSettings();
                s.inlineTextColorOverride = e.target.checked;
                saveSettings();
                if (inlineTextDarkenRow) inlineTextDarkenRow.style.display = e.target.checked ? '' : 'none';
                applyInlineColorVar();
            };
        }
        if (inlineTextDarkenInput) {
            inlineTextDarkenInput.oninput = (e) => {
                const v = Math.max(0, Math.min(70, parseInt(e.target.value, 10) || 0));
                if (inlineTextDarkenVal) inlineTextDarkenVal.textContent = `${v}%`;
                document.documentElement.style.setProperty('--breezetts2-text-darken', `${v}%`);
            };
            inlineTextDarkenInput.onchange = (e) => {
                const v = Math.max(0, Math.min(70, parseInt(e.target.value, 10) || 0));
                const s = getSettings();
                s.inlineTextColorDarken = v;
                saveSettings();
                applyInlineColorVar();
            };
        }
        const inlineScrollChk = panel.querySelector('#breezetts2-inline-scroll');
        if (inlineScrollChk) {
            inlineScrollChk.onchange = (e) => {
                const s = getSettings();
                s.inlineSingleLineScroll = e.target.checked;
                saveSettings();
                applyInlineColorVar();
                refreshAllMessages();
            };
        }
        const inlineThemeSelect = panel.querySelector('#breezetts2-inline-theme');
        if (inlineThemeSelect) {
            inlineThemeSelect.onchange = (e) => {
                const s = getSettings();
                s.inlineTheme = e.target.value || 'bubble';
                saveSettings();
                applyInlineColorVar();
            };
        }
        bindCheckbox('#breezetts2-auto-inference', 'autoInference', false);
        const showFloatingChk = panel.querySelector('#breezetts2-show-floating');
        if (showFloatingChk) {
            showFloatingChk.onchange = (e) => {
                const s = getSettings();
                s.showFloatingPlayer = e.target.checked;
                saveSettings();
                if (!e.target.checked) { TTSPlayerWindow.hide(); }
            };
        }
        bindCheckbox('#breezetts2-auto-play', 'autoPlay', false);
        bindCheckbox('#breezetts2-streaming-play', 'streamingPlay', false);

        const regexEnableChk = panel.querySelector('#breezetts2-regex-enable');
        const regexPatternInput = panel.querySelector('#breezetts2-regex-pattern');
        const regexTestBtn = panel.querySelector('#breezetts2-regex-test');
        const regexRow = panel.querySelector('#breezetts2-regex-row');
        const regexPreviewRow = panel.querySelector('#breezetts2-regex-preview-row');
        const updateRegexPreview = () => {
            const s = getSettings(); const previewEl = panel.querySelector('#breezetts2-regex-preview');
            if (!previewEl) return;
            if (!s.regexFilter?.enabled || !s.regexFilter?.pattern) { previewEl.textContent = '无'; return; }
            try {
                const testText = '测试文本 *星号* `代码` [括号] #标题';
                const regex = new RegExp(s.regexFilter.pattern, 'gm');
                const filtered = testText.replace(regex, '');
                previewEl.textContent = `"${testText}" -> "${filtered}"`;
            } catch (e) { previewEl.textContent = '正则语法错误: ' + e.message; }
        };
        if (regexEnableChk) {
            regexEnableChk.onchange = (e) => {
                const s = getSettings(); if (!s.regexFilter) s.regexFilter = { enabled: false, pattern: '' };
                s.regexFilter.enabled = e.target.checked;
                if (regexRow) regexRow.style.display = e.target.checked ? '' : 'none';
                if (regexPreviewRow) regexPreviewRow.style.display = e.target.checked ? '' : 'none';
                saveSettings(); updateRegexPreview();
            };
        }
        if (regexPatternInput) {
            regexPatternInput.oninput = (e) => {
                const s = getSettings(); if (!s.regexFilter) s.regexFilter = { enabled: false, pattern: '' };
                s.regexFilter.pattern = e.target.value; saveSettings(); updateRegexPreview();
            };
        }
        if (regexTestBtn) {
            regexTestBtn.onclick = () => {
                const s = getSettings();
                if (!s.regexFilter?.pattern) { if (window.toastr) window.toastr.warning('请先输入正则表达式'); return; }
                try {
                    const testText = '测试文本 *星号* `代码` [括号] #标题';
                    const regex = new RegExp(s.regexFilter.pattern, 'gm');
                    const filtered = testText.replace(regex, '');
                    if (window.toastr) window.toastr.success(`测试结果: "${testText}" -> "${filtered}"`);
                } catch (e) { if (window.toastr) window.toastr.error('正则语法错误: ' + e.message); }
            };
        }
        updateRegexPreview();

        const streamingSkipRow = panel.querySelector('#breezetts2-streaming-skip-row');
        const streamingSkipCount = panel.querySelector('#breezetts2-streaming-skip-count');
        const streamingPlayCheckbox = panel.querySelector('#breezetts2-streaming-play');
        const autoPlayCheckbox = panel.querySelector('#breezetts2-auto-play');
        if (streamingPlayCheckbox) {
            streamingPlayCheckbox.onchange = (e) => {
                const s = getSettings();
                if (e.target.checked) { s.streamingPlay = true; s.autoPlay = false; if (autoPlayCheckbox) autoPlayCheckbox.checked = false; if (streamingSkipRow) streamingSkipRow.style.display = ''; }
                else { s.streamingPlay = false; if (streamingSkipRow) streamingSkipRow.style.display = 'none'; }
                saveSettings();
            };
        }
        if (autoPlayCheckbox) {
            autoPlayCheckbox.onchange = (e) => {
                const s = getSettings();
                if (e.target.checked) { s.autoPlay = true; s.streamingPlay = false; if (streamingPlayCheckbox) streamingPlayCheckbox.checked = false; if (streamingSkipRow) streamingSkipRow.style.display = 'none'; }
                else { s.autoPlay = false; }
                saveSettings();
            };
        }
        if (streamingSkipCount) {
            streamingSkipCount.onchange = (e) => {
                const s = getSettings();
                const countVal = parseInt(e.target.value) || 1;
                s.streamingSkipCount = Math.max(1, Math.min(50, countVal));
                e.target.value = s.streamingSkipCount; saveSettings();
            };
        }
        const voiceInput = panel.querySelector('#breezetts2-voice');
        if (voiceInput) { voiceInput.onchange = (e) => { const s = getSettings(); s.defaultVoice = ensureWavSuffix(e.target.value); saveSettings(); }; }
        const speedInput = panel.querySelector('#breezetts2-speed');
        if (speedInput) { speedInput.oninput = (e) => { const val = parseFloat(e.target.value); document.getElementById('breezetts2-speed-val').textContent = val; const s = getSettings(); s.speed = val; saveSettings(); }; }
        const volInput = panel.querySelector('#breezetts2-volume');
        if (volInput) { volInput.oninput = (e) => { const val = parseFloat(e.target.value); document.getElementById('breezetts2-volume-val').textContent = val.toFixed(2); const s = getSettings(); s.volume = val; saveSettings(); }; }

        const bindPrompt = (id, field) => { const el = panel.querySelector(id); if (el) { el.oninput = el.onchange = (e) => { const s = getSettings(); if (!s.promptInjection || typeof s.promptInjection !== 'object') { s.promptInjection = JSON.parse(JSON.stringify(defaultSettings.promptInjection)); } s.promptInjection[field] = e.target.type === 'checkbox' ? e.target.checked : e.target.value; saveSettings(); }; } };
        bindPrompt('#breezetts2-prompt-enable', 'enabled'); bindPrompt('#breezetts2-prompt-depth', 'depth'); bindPrompt('#breezetts2-prompt-role', 'role');
        bindPrompt('#breezetts2-prompt-body', 'body'); bindPrompt('#breezetts2-prompt-scenelist', 'sceneList');
        bindPrompt('#breezetts2-prompt-follow', 'followUpdates');

        // ---- 从侧车一键同步 4 轨音效清单 ----
        const syncScenesBtn = panel.querySelector('#breezetts2-prompt-sync-scenes');
        const syncIntimateChk = panel.querySelector('#breezetts2-prompt-sync-intimate');
        const sceneListEl = panel.querySelector('#breezetts2-prompt-scenelist');
        if (syncScenesBtn && sceneListEl) {
            syncScenesBtn.onclick = async () => {
                const origHtml = syncScenesBtn.innerHTML;
                syncScenesBtn.disabled = true;
                syncScenesBtn.textContent = '同步中...';
                try {
                    const cat = await AmbientPlayer.fetchFreshCatalog();
                    const totalFiles = TRACK_RULES.reduce((acc, r) => acc + Object.keys(cat?.[r.id] || {}).length, 0);
                    if (!totalFiles) {
                        if (window.toastr) window.toastr.warning('侧车未返回任何音效文件，请检查侧车连接与 pjy 目录');
                        return;
                    }
                    const includeIntimate = syncIntimateChk ? syncIntimateChk.checked : true;
                    const formatted = formatSceneListByTracks(cat, { includeIntimate });
                    if (!formatted.trim()) {
                        if (window.toastr) window.toastr.warning('按当前过滤条件没有可同步的音效');
                        return;
                    }
                    sceneListEl.value = formatted;
                    const s = getSettings();
                    if (!s.promptInjection || typeof s.promptInjection !== 'object') {
                        s.promptInjection = JSON.parse(JSON.stringify(defaultSettings.promptInjection));
                    }
                    s.promptInjection.sceneList = formatted;
                    saveSettings();
                    const counts = TRACK_RULES.map(r => `${r.id}:${Object.keys(cat?.[r.id] || {}).length}`).join(' / ');
                    if (window.toastr) window.toastr.success(`已同步 4 轨音效清单（${counts}）`);
                } catch (err) {
                    console.warn('[MoonVoice] 同步侧车音效清单失败:', err);
                    if (window.toastr) window.toastr.error('同步失败，请检查侧车是否在线');
                } finally {
                    syncScenesBtn.disabled = false;
                    syncScenesBtn.innerHTML = origHtml;
                }
            };
        }

        // ---- 注入时去掉历史标签（见 chat-filter.js 的 planPromptTagStrip）----
        const stripChk = panel.querySelector('#breezetts2-strip-history-tags');
        const stripKeepRow = panel.querySelector('#breezetts2-strip-keep-row');
        const stripKeepInput = panel.querySelector('#breezetts2-strip-keep');
        const ensureStripCfg = () => {
            const s = getSettings();
            if (!s.stripHistoryTags || typeof s.stripHistoryTags !== 'object') {
                s.stripHistoryTags = { enabled: true, keep: 1 };
            }
            return s.stripHistoryTags;
        };
        if (stripChk) {
            stripChk.onchange = (e) => {
                const cfg = ensureStripCfg();
                cfg.enabled = e.target.checked;
                saveSettings();
                if (stripKeepRow) stripKeepRow.style.display = e.target.checked ? '' : 'none';
            };
        }
        if (stripKeepInput) {
            stripKeepInput.onchange = (e) => {
                const v = parseInt(e.target.value);
                ensureStripCfg().keep = Number.isFinite(v) ? Math.max(0, Math.min(5, v)) : 1;
                e.target.value = ensureStripCfg().keep;
                saveSettings();
            };
        }

        // 跟随更新开着时，正文每次加载都会被刷成默认值，所以那个框设成只读并说明原因 ——
        // 否则用户敲进去的字会在下次读设置时凭空消失，像是编辑器坏了。
        const promptFollow = panel.querySelector('#breezetts2-prompt-follow');
        const promptBodyEl = panel.querySelector('#breezetts2-prompt-body');
        const promptBodyNote = panel.querySelector('#breezetts2-prompt-body-note');
        const syncPromptBodyState = () => {
            const following = !(promptFollow && !promptFollow.checked);
            if (promptBodyEl) {
                promptBodyEl.readOnly = following;
                promptBodyEl.style.opacity = following ? '0.75' : '1';
            }
            if (promptBodyNote) {
                promptBodyNote.textContent = following
                    ? '（跟随插件更新，只读；想自己写就关掉上面的开关）'
                    : '（已停用自动更新，这里由你维护）';
            }
        };
        if (promptFollow) promptFollow.onchange = (e) => { syncPromptBodyState(); };
        syncPromptBodyState();

        // 整合包自带的样例音效里，哪些名字没出现在用户的清单里 —— 只提示，不动内容。
        // 这就是「清单也能跟上更新」的实现方式：让用户看见，由他决定加不加。
        (() => {
            const hintEl = panel.querySelector('#breezetts2-prompt-names-hint');
            if (!hintEl) return;
            const list = (getSettings().promptInjection || {}).sceneList || '';
            const shipped = defaultSettings.promptInjection.sceneList;
            const names = shipped.split('\n')
                .filter(ln => !ln.trim().startsWith('#'))
                .join('、').split('、')
                .map(s => s.trim()).filter(Boolean);
            const missing = names.filter(n => !list.includes(n));
            if (!names.length) { hintEl.textContent = ''; return; }
            hintEl.textContent = missing.length
                ? `提示：整合包自带的这些音效名不在你的清单里 —— ${missing.join('、')}（要用就把它们补进上面的清单，并在 pjy/ 里放好对应文件）`
                : '你的清单已包含整合包自带的全部音效名。';
        })();

        const ambVolSlider = panel.querySelector('#breezetts2-ambient-volume');
        if (ambVolSlider) { ambVolSlider.oninput = (e) => { const v = parseFloat(e.target.value); AmbientPlayer.setVolume(v); const disp = panel.querySelector('#breezetts2-ambient-volume-val'); if (disp) disp.textContent = Math.round(v * 100) + '%'; }; }
        // 环境音效01 是第二条循环轨，音量单独可调（默认 0.3）。按轨道传参。
        const amb1VolSlider = panel.querySelector('#breezetts2-ambient1-volume');
        if (amb1VolSlider) { amb1VolSlider.oninput = (e) => { const v = parseFloat(e.target.value); AmbientPlayer.setVolume('ambient1', v); const disp = panel.querySelector('#breezetts2-ambient1-volume-val'); if (disp) disp.textContent = Math.round(v * 100) + '%'; }; }
        const evtVolSlider = panel.querySelector('#breezetts2-event-volume');
        if (evtVolSlider) {
            evtVolSlider.oninput = (e) => {
                const v = Math.max(0, Math.min(1, parseFloat(e.target.value)));
                const s = getSettings(); s.eventSoundVolume = v; saveSettings();
                const disp = panel.querySelector('#breezetts2-event-volume-val');
                if (disp) disp.textContent = Math.round(v * 100) + '%';
            };
        }
        const ambFadeSelect = panel.querySelector('#breezetts2-ambient-fade');
        if (ambFadeSelect) { ambFadeSelect.onchange = (e) => { const s = getSettings(); s.ambientFadeDuration = parseInt(e.target.value) || 0; saveSettings(); }; }
        const ambLoopSceneChk = panel.querySelector('#breezetts2-ambient-loop-scene');
        if (ambLoopSceneChk) { ambLoopSceneChk.onchange = (e) => { const s = getSettings(); s.ambientLoopByScene = e.target.checked; saveSettings(); }; }
        const vfxEnabledChk = panel.querySelector('#breezetts2-vfx-enabled');
        const vfxSceneBody = panel.querySelector('#breezetts2-vfx-scene-body');
        if (vfxEnabledChk) {
            vfxEnabledChk.onchange = (e) => {
                const s = getSettings();
                s.sceneVfxEnabled = e.target.checked;
                if (vfxSceneBody) vfxSceneBody.classList.toggle('is-off', !e.target.checked);
                saveSettings();
                syncSceneVfxFromSettings();
            };
        }
        const vfxShakeChk = panel.querySelector('#breezetts2-vfx-shake');
        if (vfxShakeChk) {
            vfxShakeChk.onchange = (e) => {
                const s = getSettings();
                s.sceneVfxShake = e.target.checked;
                saveSettings();
                syncSceneVfxFromSettings();
            };
        }
        const vfxAutoSniffChk = panel.querySelector('#breezetts2-vfx-autosniff');
        if (vfxAutoSniffChk) {
            vfxAutoSniffChk.onchange = (e) => {
                const s = getSettings();
                s.sceneVfxAutoSniff = e.target.checked;
                saveSettings();
                syncSceneVfxFromSettings();
            };
        }
        const vfxScrollWakeChk = panel.querySelector('#breezetts2-vfx-scroll-wake');
        if (vfxScrollWakeChk) {
            vfxScrollWakeChk.onchange = (e) => {
                const s = getSettings();
                s.sceneVfxScrollWake = e.target.checked;
                saveSettings();
                syncVfxScrollObserver();
            };
        }
        const vfxSyncPromptChk = panel.querySelector('#breezetts2-vfx-sync-prompt');
        if (vfxSyncPromptChk) {
            vfxSyncPromptChk.onchange = (e) => {
                const s = getSettings();
                s.sceneVfxSyncPrompt = e.target.checked;
                saveSettings();
            };
        }
        const vfxWebglChk = panel.querySelector('#breezetts2-vfx-webgl');
        if (vfxWebglChk) {
            vfxWebglChk.onchange = (e) => {
                const s = getSettings();
                s.sceneVfxWebGL = e.target.checked;
                saveSettings();
                syncSceneVfxFromSettings();
            };
        }
        const vfxDebugChk = panel.querySelector('#breezetts2-vfx-debug-floating');
        if (vfxDebugChk) {
            vfxDebugChk.onchange = (e) => {
                const s = getSettings();
                s.sceneVfxDebugFloating = e.target.checked;
                saveSettings();
                syncVfxDebugFloating();
            };
        }
        const vfxIntimateRowWrap = panel.querySelector('#breezetts2-vfx-intimate-row');
        const vfxIntimateChk = panel.querySelector('#breezetts2-vfx-intimate');
        const vfxIntimateRow = panel.querySelector('#breezetts2-vfx-intimate-intensity-row');
        const vfxExportIntimateWrap = panel.querySelector('#breezetts2-vfx-export-intimate-wrap');
        const updateVfxDynamicControls = () => {
            const hasIntimate = SceneVfx.hasIntimateEffects();
            const s = getSettings();
            if (vfxIntimateRowWrap) vfxIntimateRowWrap.style.display = hasIntimate ? '' : 'none';
            if (vfxIntimateRow) vfxIntimateRow.style.display = (hasIntimate && s.sceneVfxIntimateEnabled === true) ? '' : 'none';
            if (vfxExportIntimateWrap) vfxExportIntimateWrap.style.display = hasIntimate ? 'inline-flex' : 'none';
            if (vfxIntimateChk) vfxIntimateChk.checked = s.sceneVfxIntimateEnabled === true;

            const catSel = panel.querySelector('#breezetts2-vfx-import-category');
            if (catSel) {
                const prevVal = catSel.value || 'custom';
                const cats = SceneVfx.listCategories();
                catSel.innerHTML = '';
                for (const c of cats) {
                    const opt = document.createElement('option');
                    opt.value = c.id;
                    opt.textContent = c.label;
                    catSel.appendChild(opt);
                }
                catSel.value = cats.some(c => c.id === prevVal) ? prevVal : 'custom';
            }
            syncAllRangeFills(panel);
        };

        if (vfxIntimateChk) {
            vfxIntimateChk.onchange = (e) => {
                const s = getSettings();
                s.sceneVfxIntimateEnabled = e.target.checked;
                saveSettings();
                syncSceneVfxFromSettings();
                updateVfxDynamicControls();
                renderVfxManagerList();
            };
        }
        const vfxIntimateIntensitySel = panel.querySelector('#breezetts2-vfx-intimate-intensity');
        if (vfxIntimateIntensitySel) {
            vfxIntimateIntensitySel.onchange = (e) => {
                const s = getSettings();
                s.sceneVfxIntimateIntensity = e.target.value || 'standard';
                saveSettings();
                syncSceneVfxFromSettings();
            };
        }

        let activeVfxCategory = 'all';
        function buildVfxCard(item) {
            const card = document.createElement('div');
            card.className = `breezetts2-vfx-item${item.enabled ? '' : ' is-disabled'}`;

            const top = document.createElement('div');
            top.className = 'breezetts2-vfx-item-top';

            const title = document.createElement('div');
            title.className = 'breezetts2-vfx-item-title';
            const nameSpan = document.createElement('span');
            nameSpan.textContent = item.label;
            const badge = document.createElement('span');
            badge.className = `breezetts2-vfx-badge${item.isBuiltin ? '' : ' is-custom'}`;
            badge.textContent = `${item.isBuiltin ? '内置' : '自定义'} · ${item.mode === 'impulse' ? '瞬时' : '持续'}`;
            title.appendChild(nameSpan);
            title.appendChild(badge);

            const actions = document.createElement('div');
            actions.className = 'breezetts2-vfx-item-actions';

            const previewBtn = document.createElement('button');
            previewBtn.type = 'button';
            previewBtn.className = 'menu_button breezetts2-vfx-mini-btn';
            previewBtn.title = '试播 2 秒后按正常流程淡出';
            previewBtn.textContent = '▶ 试播';
            previewBtn.onclick = () => {
                triggerVfxPreviewPeek(2200);
                SceneVfx.previewEffect(item.id, 2000);
            };

            const toggleChk = document.createElement('input');
            toggleChk.type = 'checkbox';
            toggleChk.checked = item.enabled;
            toggleChk.title = '启用或禁用此特效';
            toggleChk.onchange = (e) => {
                const s = getSettings();
                if (!s.sceneVfxOverrides || typeof s.sceneVfxOverrides !== 'object') s.sceneVfxOverrides = {};
                const prev = s.sceneVfxOverrides[item.id] || {};
                s.sceneVfxOverrides[item.id] = { ...prev, enabled: e.target.checked };
                saveSettings();
                syncSceneVfxFromSettings();
                renderVfxManagerList();
            };

            actions.appendChild(previewBtn);
            actions.appendChild(toggleChk);

            if (item.isBuiltin) {
                const resetBtn = document.createElement('button');
                resetBtn.type = 'button';
                resetBtn.className = 'menu_button breezetts2-vfx-mini-btn';
                resetBtn.title = '恢复默认唤醒词';
                resetBtn.textContent = '↺';
                resetBtn.onclick = () => {
                    const s = getSettings();
                    if (s.sceneVfxOverrides && s.sceneVfxOverrides[item.id]) {
                        delete s.sceneVfxOverrides[item.id].keywords;
                        saveSettings();
                    }
                    syncSceneVfxFromSettings();
                    renderVfxManagerList();
                    if (window.toastr) window.toastr.info(`已重置「${item.label}」默认唤醒词`);
                };
                actions.appendChild(resetBtn);
            } else {
                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'menu_button breezetts2-vfx-mini-btn';
                delBtn.title = '移入回收站';
                delBtn.textContent = '🗑';
                delBtn.onclick = () => {
                    const s = getSettings();
                    if (!Array.isArray(s.sceneVfxCustomEffects)) s.sceneVfxCustomEffects = [];
                    if (!Array.isArray(s.sceneVfxTrash)) s.sceneVfxTrash = [];
                    const removed = s.sceneVfxCustomEffects.find(c => c.id === item.id);
                    s.sceneVfxCustomEffects = s.sceneVfxCustomEffects.filter(c => c.id !== item.id);
                    if (removed) {
                        const catObj = SceneVfx.listCategories().find(c => c.id === removed.category);
                        s.sceneVfxTrash.unshift({
                            type: 'effect',
                            deletedAt: Date.now(),
                            data: { ...removed, categoryLabel: catObj ? catObj.label : removed.category }
                        });
                    }
                    saveSettings();
                    SceneVfx.removeCustomEffect(item.id);
                    syncSceneVfxFromSettings();
                    updateVfxDynamicControls();
                    renderVfxManagerList();
                    renderVfxTrashList();
                    if (window.toastr) window.toastr.info(`已将「${item.label}」移入回收站`);
                };
                actions.appendChild(delBtn);
            }

            top.appendChild(title);
            top.appendChild(actions);

            const kwRow = document.createElement('div');
            kwRow.className = 'breezetts2-vfx-kw-row';
            const kwLabel = document.createElement('span');
            kwLabel.className = 'breezetts2-vfx-kw-label';
            kwLabel.textContent = '唤醒词';
            const kwInput = document.createElement('input');
            kwInput.type = 'text';
            kwInput.className = 'text_pole breezetts2-vfx-kw-input';
            kwInput.value = item.keywords;
            kwInput.placeholder = '用顿号或逗号分隔唤醒词';
            kwInput.onchange = (e) => {
                const val = e.target.value.trim();
                const s = getSettings();
                if (!s.sceneVfxOverrides || typeof s.sceneVfxOverrides !== 'object') s.sceneVfxOverrides = {};
                const prev = s.sceneVfxOverrides[item.id] || {};
                if (item.isBuiltin) {
                    s.sceneVfxOverrides[item.id] = { ...prev, keywords: val || item.defaultKeywords };
                } else {
                    const custom = (s.sceneVfxCustomEffects || []).find(c => c.id === item.id);
                    if (custom) custom.keywords = val;
                    s.sceneVfxOverrides[item.id] = { ...prev, keywords: val };
                }
                saveSettings();
                syncSceneVfxFromSettings();
            };
            kwRow.appendChild(kwLabel);
            kwRow.appendChild(kwInput);

            card.appendChild(top);
            card.appendChild(kwRow);
            return card;
        }

        function renderVfxManagerList() {
            const listEl = panel.querySelector('#breezetts2-vfx-list');
            if (!listEl) return;
            const items = SceneVfx.listEffects();
            const cats = SceneVfx.listCategories();
            listEl.innerHTML = '';

            // 分类筛选栏
            const catBar = document.createElement('div');
            catBar.className = 'breezetts2-vfx-cats';
            const makeCatBtn = (id, text) => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = `breezetts2-vfx-cat-btn${activeVfxCategory === id ? ' active' : ''}`;
                btn.textContent = text;
                btn.onclick = () => {
                    activeVfxCategory = id;
                    renderVfxManagerList();
                };
                return btn;
            };
            catBar.appendChild(makeCatBtn('all', `全部 (${items.length})`));
            for (const c of cats) {
                const count = items.filter(it => it.category === c.id).length;
                if (c.id === 'custom' && count === 0) continue;
                catBar.appendChild(makeCatBtn(c.id, `${c.label} (${count})`));
            }
            listEl.appendChild(catBar);

            if (activeVfxCategory === 'all') {
                for (const c of cats) {
                    const groupItems = items.filter(it => it.category === c.id);
                    if (!groupItems.length && c.protected) continue;
                    const enabledCount = groupItems.filter(it => it.enabled).length;
                    const details = document.createElement('details');
                    details.className = 'breezetts2-vfx-cat-group';
                    const summary = document.createElement('summary');
                    summary.style.cssText = 'display:flex; align-items:center; gap:6px;';
                    const sumText = document.createElement('span');
                    sumText.textContent = `${c.label}（${enabledCount}/${groupItems.length} 已启用）`;
                    summary.appendChild(sumText);

                    if (!c.protected) {
                        const delCatBtn = document.createElement('button');
                        delCatBtn.type = 'button';
                        delCatBtn.className = 'menu_button breezetts2-vfx-mini-btn breezetts2-vfx-cat-del';
                        delCatBtn.textContent = '🗑 删除分类';
                        delCatBtn.title = '将此分类及其下特效移入回收站';
                        delCatBtn.onclick = (e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            const s = getSettings();
                            if (!Array.isArray(s.sceneVfxCustomCategories)) s.sceneVfxCustomCategories = [];
                            if (!Array.isArray(s.sceneVfxCustomEffects)) s.sceneVfxCustomEffects = [];
                            if (!Array.isArray(s.sceneVfxTrash)) s.sceneVfxTrash = [];
                            const catEffects = s.sceneVfxCustomEffects.filter(ef => ef.category === c.id);
                            s.sceneVfxCustomEffects = s.sceneVfxCustomEffects.filter(ef => ef.category !== c.id);
                            s.sceneVfxCustomCategories = s.sceneVfxCustomCategories.filter(ct => ct.id !== c.id);
                            s.sceneVfxTrash.unshift({
                                type: 'category',
                                deletedAt: Date.now(),
                                data: { category: { id: c.id, label: c.label }, effects: catEffects }
                            });
                            if (activeVfxCategory === c.id) activeVfxCategory = 'all';
                            saveSettings();
                            syncSceneVfxFromSettings();
                            updateVfxDynamicControls();
                            renderVfxManagerList();
                            renderVfxTrashList();
                            if (window.toastr) window.toastr.info(`已将分类「${c.label}」及其中 ${catEffects.length} 个特效移入回收站`);
                        };
                        summary.appendChild(delCatBtn);
                    }

                    const body = document.createElement('div');
                    body.className = 'breezetts2-vfx-cat-group-body';
                    if (!groupItems.length) {
                        const emptyHint = document.createElement('div');
                        emptyHint.style.cssText = 'font-size:0.82em; opacity:0.62; padding:4px 2px;';
                        emptyHint.textContent = '暂无特效，可从下方导入';
                        body.appendChild(emptyHint);
                    } else {
                        for (const item of groupItems) {
                            body.appendChild(buildVfxCard(item));
                        }
                    }
                    details.appendChild(summary);
                    details.appendChild(body);
                    listEl.appendChild(details);
                }
            } else {
                const filtered = items.filter(it => it.category === activeVfxCategory);
                if (!filtered.length) {
                    const emptyHint = document.createElement('div');
                    emptyHint.style.cssText = 'font-size:0.84em; opacity:0.65; padding:8px 4px;';
                    emptyHint.textContent = '该分类暂无特效';
                    listEl.appendChild(emptyHint);
                } else {
                    for (const item of filtered) {
                        listEl.appendChild(buildVfxCard(item));
                    }
                }
            }
        }

        function renderVfxTrashList() {
            const listEl = panel.querySelector('#breezetts2-vfx-trash-list');
            const summaryEl = panel.querySelector('#breezetts2-vfx-trash-summary');
            const trash = Array.isArray(getSettings().sceneVfxTrash) ? getSettings().sceneVfxTrash : [];
            if (summaryEl) summaryEl.textContent = `🗑️ 回收站 (${trash.length})`;
            if (!listEl) return;
            listEl.innerHTML = '';
            if (!trash.length) {
                const empty = document.createElement('div');
                empty.style.cssText = 'font-size:0.82em; opacity:0.6; padding:4px 2px;';
                empty.textContent = '回收站为空';
                listEl.appendChild(empty);
                return;
            }
            trash.forEach((entry, idx) => {
                const row = document.createElement('div');
                row.className = 'breezetts2-vfx-trash-item';
                const info = document.createElement('span');
                if (entry.type === 'category') {
                    const cnt = Array.isArray(entry.data?.effects) ? entry.data.effects.length : 0;
                    info.textContent = `[分类] ${entry.data?.category?.label || entry.data?.category?.id}（含 ${cnt} 个特效）`;
                } else if (entry.type === 'text_rule') {
                    info.textContent = `[拟声词] ${entry.data?.displayText || entry.data?.keywords || entry.data?.id}`;
                } else {
                    info.textContent = `[特效] ${entry.data?.label || entry.data?.id}（原分类：${entry.data?.categoryLabel || entry.data?.category || '自定义'}）`;
                }
                const btns = document.createElement('div');
                btns.style.cssText = 'display:flex; gap:4px; flex-shrink:0;';

                const restoreBtn = document.createElement('button');
                restoreBtn.type = 'button';
                restoreBtn.className = 'menu_button breezetts2-vfx-mini-btn';
                restoreBtn.textContent = '↩ 还原';
                restoreBtn.onclick = () => {
                    const s = getSettings();
                    if (!Array.isArray(s.sceneVfxCustomEffects)) s.sceneVfxCustomEffects = [];
                    if (!Array.isArray(s.sceneVfxCustomCategories)) s.sceneVfxCustomCategories = [];
                    if (!Array.isArray(s.sceneVfxTrash)) s.sceneVfxTrash = [];
                    const cur = s.sceneVfxTrash.splice(idx, 1)[0];
                    if (cur) {
                        const ensureCat = (catId, catLabel) => {
                            if (!catId) return;
                            const exists = SceneVfx.listCategories().some(c => c.id === catId) || s.sceneVfxCustomCategories.some(c => c.id === catId);
                            if (!exists && catId !== 'intimate') {
                                s.sceneVfxCustomCategories.push({ id: catId, label: catLabel || catId });
                            }
                            if (catId === 'intimate') s.sceneVfxIntimateEnabled = true;
                        };
                        if (cur.type === 'category' && cur.data?.category) {
                            ensureCat(cur.data.category.id, cur.data.category.label);
                            for (const ef of (cur.data.effects || [])) {
                                if (!s.sceneVfxCustomEffects.some(x => x.id === ef.id)) s.sceneVfxCustomEffects.push(ef);
                            }
                        } else if (cur.type === 'text_rule' && cur.data) {
                            if (!Array.isArray(s.textVfxRules)) s.textVfxRules = TextVfx.getDefaultRules();
                            if (!s.textVfxRules.some(r => r.id === cur.data.id)) s.textVfxRules.push(cur.data);
                        } else if (cur.data) {
                            ensureCat(cur.data.category, cur.data.categoryLabel);
                            if (!s.sceneVfxCustomEffects.some(x => x.id === cur.data.id)) {
                                s.sceneVfxCustomEffects.push(cur.data);
                            }
                        }
                    }
                    saveSettings();
                    syncSceneVfxFromSettings();
                    updateVfxDynamicControls();
                    renderVfxManagerList();
                    renderVfxTrashList();
                    if (window.toastr) window.toastr.success('已从回收站还原');
                };

                const purgeBtn = document.createElement('button');
                purgeBtn.type = 'button';
                purgeBtn.className = 'menu_button breezetts2-vfx-mini-btn';
                purgeBtn.textContent = '✕';
                purgeBtn.title = '彻底删除';
                purgeBtn.onclick = () => {
                    const s = getSettings();
                    if (Array.isArray(s.sceneVfxTrash)) s.sceneVfxTrash.splice(idx, 1);
                    saveSettings();
                    renderVfxTrashList();
                };

                btns.appendChild(restoreBtn);
                btns.appendChild(purgeBtn);
                row.appendChild(info);
                row.appendChild(btns);
                listEl.appendChild(row);
            });
        }

        updateVfxDynamicControls();
        renderVfxManagerList();
        renderVfxTrashList();

        const trashClearBtn = panel.querySelector('#breezetts2-vfx-trash-clear');
        if (trashClearBtn) {
            trashClearBtn.onclick = () => {
                const s = getSettings();
                s.sceneVfxTrash = [];
                saveSettings();
                renderVfxTrashList();
                if (window.toastr) window.toastr.info('已清空视效回收站');
            };
        }

        const addCatBtn = panel.querySelector('#breezetts2-vfx-add-cat-btn');
        const newCatInput = panel.querySelector('#breezetts2-vfx-new-cat-name');
        if (addCatBtn && newCatInput) {
            addCatBtn.onclick = () => {
                const label = newCatInput.value.trim();
                if (!label) return;
                const s = getSettings();
                if (!Array.isArray(s.sceneVfxCustomCategories)) s.sceneVfxCustomCategories = [];
                if (SceneVfx.listCategories().some(c => c.label === label)) {
                    if (window.toastr) window.toastr.warning('已存在同名分类');
                    return;
                }
                const id = `cat_${Date.now().toString(36)}`;
                s.sceneVfxCustomCategories.push({ id, label });
                saveSettings();
                newCatInput.value = '';
                syncSceneVfxFromSettings();
                updateVfxDynamicControls();
                renderVfxManagerList();
                if (window.toastr) window.toastr.success(`已新建分类「${label}」`);
            };
        }

        const importPackBtn = panel.querySelector('#breezetts2-vfx-import-pack-btn');
        const importPackFile = panel.querySelector('#breezetts2-vfx-import-pack-file');
        if (importPackBtn && importPackFile) {
            importPackBtn.onclick = () => importPackFile.click();
            importPackFile.onchange = async (e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                try {
                    const data = JSON.parse(await file.text());
                    const effects = Array.isArray(data?.effects) ? data.effects : [];
                    if (!effects.length) {
                        if (window.toastr) window.toastr.error('视效包里没有可用特效');
                        return;
                    }
                    const s = getSettings();
                    if (!Array.isArray(s.sceneVfxCustomCategories)) s.sceneVfxCustomCategories = [];
                    if (!Array.isArray(s.sceneVfxCustomEffects)) s.sceneVfxCustomEffects = [];

                    const existingCats = SceneVfx.listCategories();
                    const packCats = Array.isArray(data.categories) ? data.categories : [];
                    for (const pc of packCats) {
                        if (!pc?.id || !pc?.label || pc.id === 'intimate') continue;
                        if (!existingCats.some(c => c.id === pc.id) && !s.sceneVfxCustomCategories.some(c => c.id === pc.id)) {
                            s.sceneVfxCustomCategories.push({ id: pc.id, label: pc.label });
                        }
                    }

                    let importedCount = 0;
                    let importedIntimate = false;
                    for (const ef of effects) {
                        const res = SceneVfx.compileCustomEffect(ef.code || '', {
                            id: ef.id,
                            label: ef.label,
                            category: ef.category || 'custom',
                            keywords: ef.keywords
                        });
                        if (!res.ok) continue;
                        const catId = res.def.category;
                        if (catId === 'intimate') {
                            importedIntimate = true;
                        } else if (!existingCats.some(c => c.id === catId) && !s.sceneVfxCustomCategories.some(c => c.id === catId)) {
                            s.sceneVfxCustomCategories.push({ id: catId, label: ef.categoryLabel || catId });
                        }
                        const rec = {
                            id: res.def.id,
                            label: res.def.label,
                            category: catId,
                            keywords: res.def.defaultKeywords,
                            code: String(ef.code).trim()
                        };
                        const idx = s.sceneVfxCustomEffects.findIndex(c => c.id === rec.id);
                        if (idx >= 0) s.sceneVfxCustomEffects[idx] = rec;
                        else s.sceneVfxCustomEffects.push(rec);
                        importedCount++;
                    }
                    if (importedIntimate) s.sceneVfxIntimateEnabled = true;
                    if (Array.isArray(data.textStyles) && data.textStyles.length) {
                        if (!Array.isArray(s.textVfxCustomStyles)) s.textVfxCustomStyles = [];
                        for (const ts of data.textStyles) {
                            if (!ts?.code) continue;
                            const idx = s.textVfxCustomStyles.findIndex(x => x.id === ts.id);
                            if (idx >= 0) s.textVfxCustomStyles[idx] = ts;
                            else s.textVfxCustomStyles.push(ts);
                        }
                    }
                    if (Array.isArray(data.textRules) && data.textRules.length) {
                        if (!Array.isArray(s.textVfxRules)) s.textVfxRules = TextVfx.getDefaultRules();
                        for (const tr of data.textRules) {
                            if (!tr?.id) continue;
                            const idx = s.textVfxRules.findIndex(x => x.id === tr.id);
                            if (idx >= 0) s.textVfxRules[idx] = tr;
                            else s.textVfxRules.push(tr);
                        }
                    }
                    saveSettings();
                    syncSceneVfxFromSettings();
                    updateVfxDynamicControls();
                    renderVfxManagerList();
                    renderTextVfxRules();
                    if (window.toastr) window.toastr.success(`已成功导入 ${importedCount} 个视效${importedIntimate ? '（已激活亲密关系分类）' : ''}`);
                } catch (err) {
                    if (window.toastr) window.toastr.error('视效包解析失败: ' + err.message);
                }
            };
        }

        const exportPackBtn = panel.querySelector('#breezetts2-vfx-export-pack-btn');
        if (exportPackBtn) {
            exportPackBtn.onclick = () => {
                const s = getSettings();
                const includeIntimate = !!panel.querySelector('#breezetts2-vfx-export-intimate')?.checked;
                const allCustom = Array.isArray(s.sceneVfxCustomEffects) ? s.sceneVfxCustomEffects : [];
                const effectsToExport = includeIntimate
                    ? allCustom
                    : allCustom.filter(ef => ef.category !== 'intimate');
                const textRulesToExport = Array.isArray(s.textVfxRules) ? s.textVfxRules : [];
                const textStylesToExport = Array.isArray(s.textVfxCustomStyles) ? s.textVfxCustomStyles : [];
                if (!effectsToExport.length && !textRulesToExport.length && !textStylesToExport.length) {
                    if (window.toastr) window.toastr.warning('当前没有可导出的自定义视效（官版内置不导出）');
                    return;
                }
                const allCats = SceneVfx.listCategories();
                const usedCatIds = new Set(effectsToExport.map(ef => ef.category || 'custom'));
                const catsToExport = allCats
                    .filter(c => usedCatIds.has(c.id) && (!c.protected || c.id === 'custom'))
                    .map(c => ({ id: c.id, label: c.label }));
                const payload = {
                    format: 'moonvoice-vfx-pack',
                    version: 1,
                    exportedAt: new Date().toISOString(),
                    includesIntimate: includeIntimate,
                    categories: catsToExport,
                    effects: effectsToExport.map(ef => {
                        const cObj = allCats.find(c => c.id === ef.category);
                        return { ...ef, categoryLabel: cObj ? cObj.label : ef.category };
                    }),
                    textStyles: textStylesToExport,
                    textRules: textRulesToExport
                };
                const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
                const a = document.createElement('a');
                a.href = URL.createObjectURL(blob);
                a.download = includeIntimate ? 'moonvoice-vfx-full-pack.json' : 'moonvoice-vfx-custom-pack.json';
                a.click();
                setTimeout(() => URL.revokeObjectURL(a.href), 1500);
                if (window.toastr) window.toastr.success(`已导出 ${effectsToExport.length} 个自定义视效`);
            };
        }

        const copyPromptBtn = panel.querySelector('#breezetts2-vfx-copy-prompt');
        if (copyPromptBtn) {
            copyPromptBtn.onclick = async () => {
                const promptText = SceneVfx.getAiPrompt();
                try {
                    await navigator.clipboard.writeText(promptText);
                    if (window.toastr) window.toastr.success('已复制 AI 特效编写提示词');
                } catch (e) {
                    const ta = document.createElement('textarea');
                    ta.value = promptText;
                    document.body.appendChild(ta);
                    ta.select();
                    document.execCommand('copy');
                    document.body.removeChild(ta);
                    if (window.toastr) window.toastr.success('已复制 AI 特效编写提示词');
                }
            };
        }

        const importBtn = panel.querySelector('#breezetts2-vfx-import-btn');
        if (importBtn) {
            importBtn.onclick = () => {
                const labelEl = panel.querySelector('#breezetts2-vfx-import-label');
                const catEl = panel.querySelector('#breezetts2-vfx-import-category');
                const kwEl = panel.querySelector('#breezetts2-vfx-import-keywords');
                const codeEl = panel.querySelector('#breezetts2-vfx-import-code');
                const res = SceneVfx.compileCustomEffect(codeEl?.value || '', {
                    label: labelEl?.value || '',
                    category: catEl?.value || 'custom',
                    keywords: kwEl?.value || ''
                });
                if (!res.ok) {
                    if (window.toastr) window.toastr.error(res.error || '导入失败');
                    return;
                }
                const s = getSettings();
                if (!Array.isArray(s.sceneVfxCustomEffects)) s.sceneVfxCustomEffects = [];
                const record = {
                    id: res.def.id,
                    label: res.def.label,
                    category: res.def.category || 'custom',
                    keywords: res.def.defaultKeywords,
                    code: codeEl.value.trim()
                };
                if (record.category === 'intimate') s.sceneVfxIntimateEnabled = true;
                const idx = s.sceneVfxCustomEffects.findIndex(c => c.id === record.id);
                if (idx >= 0) s.sceneVfxCustomEffects[idx] = record;
                else s.sceneVfxCustomEffects.push(record);
                saveSettings();
                syncSceneVfxFromSettings();
                updateVfxDynamicControls();
                renderVfxManagerList();
                if (labelEl) labelEl.value = '';
                if (kwEl) kwEl.value = '';
                if (codeEl) codeEl.value = '';
                if (window.toastr) window.toastr.success(`已导入并启用特效「${res.def.label}」`);
            };
        }

        // ---- 悬浮拟声文字管理 ----
        const tvfxEnabledChk = panel.querySelector('#breezetts2-tvfx-enabled');
        const tvfxSectionBody = panel.querySelector('#breezetts2-tvfx-section-body');
        if (tvfxEnabledChk) {
            tvfxEnabledChk.onchange = (e) => {
                const s = getSettings();
                s.textVfxEnabled = e.target.checked;
                if (tvfxSectionBody) tvfxSectionBody.classList.toggle('is-off', !e.target.checked);
                saveSettings();
                syncSceneVfxFromSettings();
            };
        }
        const tvfxScrollWakeChk = panel.querySelector('#breezetts2-tvfx-scroll-wake');
        if (tvfxScrollWakeChk) {
            tvfxScrollWakeChk.onchange = (e) => {
                const s = getSettings();
                s.textVfxScrollWake = e.target.checked;
                saveSettings();
                syncVfxScrollObserver();
            };
        }

        function ensureTextRulesArray() {
            const s = getSettings();
            if (!Array.isArray(s.textVfxRules)) {
                s.textVfxRules = TextVfx.getDefaultRules();
                saveSettings();
            }
            return s.textVfxRules;
        }

        function renderTextVfxRules() {
            const listEl = panel.querySelector('#breezetts2-tvfx-rule-list');
            const summaryEl = panel.querySelector('#breezetts2-tvfx-list-summary');
            const rulesList = ensureTextRulesArray();
            if (summaryEl) summaryEl.textContent = `展开拟声词条列表 (${rulesList.length})`;
            if (!listEl) return;
            const styles = TextVfx.listStyles();
            listEl.innerHTML = '';

            for (const rule of rulesList) {
                const card = document.createElement('div');
                card.className = `breezetts2-vfx-item${rule.enabled === false ? ' is-disabled' : ''}`;

                const top = document.createElement('div');
                top.className = 'breezetts2-vfx-item-top';

                const kwInput = document.createElement('input');
                kwInput.type = 'text';
                kwInput.className = 'text_pole breezetts2-vfx-kw-input';
                kwInput.value = rule.keywords || '';
                kwInput.placeholder = '唤醒词（顿号分隔）';
                kwInput.style.flex = '1';
                kwInput.onchange = (e) => {
                    rule.keywords = e.target.value.trim();
                    saveSettings();
                    syncSceneVfxFromSettings();
                };

                const actions = document.createElement('div');
                actions.className = 'breezetts2-vfx-item-actions';

                const previewBtn = document.createElement('button');
                previewBtn.type = 'button';
                previewBtn.className = 'menu_button breezetts2-vfx-mini-btn';
                previewBtn.textContent = '▶ 试看';
                previewBtn.onclick = () => {
                    triggerVfxPreviewPeek(2200);
                    TextVfx.previewRule(rule);
                };

                const chk = document.createElement('input');
                chk.type = 'checkbox';
                chk.checked = rule.enabled !== false;
                chk.onchange = (e) => {
                    rule.enabled = e.target.checked;
                    saveSettings();
                    syncSceneVfxFromSettings();
                    renderTextVfxRules();
                };

                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'menu_button breezetts2-vfx-mini-btn';
                delBtn.textContent = '🗑';
                delBtn.title = '移入回收站';
                delBtn.onclick = () => {
                    const s = getSettings();
                    if (!Array.isArray(s.sceneVfxTrash)) s.sceneVfxTrash = [];
                    s.textVfxRules = (s.textVfxRules || []).filter(r => r.id !== rule.id);
                    s.sceneVfxTrash.unshift({ type: 'text_rule', deletedAt: Date.now(), data: { ...rule } });
                    saveSettings();
                    syncSceneVfxFromSettings();
                    renderTextVfxRules();
                    renderVfxTrashList();
                    if (window.toastr) window.toastr.info('已将拟声词条移入回收站');
                };

                actions.appendChild(previewBtn);
                actions.appendChild(chk);
                actions.appendChild(delBtn);
                top.appendChild(kwInput);
                top.appendChild(actions);

                const row2 = document.createElement('div');
                row2.className = 'breezetts2-vfx-kw-row';
                row2.style.flexWrap = 'wrap';

                const dispInput = document.createElement('input');
                dispInput.type = 'text';
                dispInput.className = 'text_pole breezetts2-vfx-kw-input';
                dispInput.value = rule.displayText || '';
                dispInput.placeholder = '弹出文字(留空用原词)';
                dispInput.style.maxWidth = '110px';
                dispInput.onchange = (e) => {
                    rule.displayText = e.target.value;
                    saveSettings();
                    syncSceneVfxFromSettings();
                };

                const styleSel = document.createElement('select');
                styleSel.className = 'text_pole';
                styleSel.style.cssText = 'flex:1; min-width:110px; font-size:0.88em; padding:3px 5px;';
                for (const st of styles) {
                    const opt = document.createElement('option');
                    opt.value = st.id;
                    opt.textContent = st.label;
                    if (st.id === rule.styleId) opt.selected = true;
                    styleSel.appendChild(opt);
                }
                styleSel.onchange = (e) => {
                    rule.styleId = e.target.value;
                    saveSettings();
                    syncSceneVfxFromSettings();
                };

                const scopeSel = document.createElement('select');
                scopeSel.className = 'text_pole';
                scopeSel.style.cssText = 'width:96px; font-size:0.84em; padding:3px 4px;';
                scopeSel.innerHTML = `<option value="both"${(rule.scope || 'both') === 'both' ? ' selected' : ''}>正文+情感</option><option value="emotion_only"${rule.scope === 'emotion_only' ? ' selected' : ''}>仅情感/符号</option>`;
                scopeSel.onchange = (e) => {
                    rule.scope = e.target.value;
                    saveSettings();
                    syncSceneVfxFromSettings();
                };

                const colorInp = document.createElement('input');
                colorInp.type = 'color';
                colorInp.value = rule.color || '#1c1e26';
                colorInp.style.cssText = 'width:26px; height:24px; padding:0; border:none; background:none; cursor:pointer;';
                colorInp.onchange = (e) => {
                    rule.color = e.target.value;
                    saveSettings();
                    syncSceneVfxFromSettings();
                };

                row2.appendChild(dispInput);
                row2.appendChild(styleSel);
                row2.appendChild(scopeSel);
                row2.appendChild(colorInp);

                const row3 = document.createElement('div');
                row3.className = 'breezetts2-vfx-kw-row';
                row3.style.cssText = 'flex-wrap:wrap; align-items:center; gap:8px; margin-top:4px; font-size:0.84em;';

                const scrollLbl = document.createElement('label');
                scrollLbl.style.cssText = 'display:inline-flex; align-items:center; gap:4px; opacity:0.88;';
                scrollLbl.textContent = '滑动次数';
                const scrollCntInp = document.createElement('input');
                scrollCntInp.type = 'number';
                scrollCntInp.min = '1';
                scrollCntInp.max = '5';
                scrollCntInp.className = 'text_pole';
                scrollCntInp.style.cssText = 'width:48px; padding:2px 4px; text-align:center;';
                scrollCntInp.value = String(Math.max(1, Math.min(5, Number(rule.scrollCount ?? 1))));
                scrollCntInp.onchange = (e) => {
                    const v = Math.max(1, Math.min(5, parseInt(e.target.value, 10) || 1));
                    e.target.value = String(v);
                    rule.scrollCount = v;
                    saveSettings();
                    syncSceneVfxFromSettings();
                };
                scrollLbl.appendChild(scrollCntInp);

                const clickLbl = document.createElement('label');
                clickLbl.style.cssText = 'display:inline-flex; align-items:center; gap:4px; opacity:0.88;';
                clickLbl.textContent = '点击次数';
                const clickCntInp = document.createElement('input');
                clickCntInp.type = 'number';
                clickCntInp.min = '1';
                clickCntInp.max = '5';
                clickCntInp.className = 'text_pole';
                clickCntInp.style.cssText = 'width:48px; padding:2px 4px; text-align:center;';
                clickCntInp.value = String(Math.max(1, Math.min(5, Number(rule.clickCount ?? 1))));
                clickCntInp.disabled = rule.audioBeatSync === true;
                clickCntInp.style.opacity = rule.audioBeatSync === true ? '0.45' : '1';
                clickCntInp.onchange = (e) => {
                    const v = Math.max(1, Math.min(5, parseInt(e.target.value, 10) || 1));
                    e.target.value = String(v);
                    rule.clickCount = v;
                    saveSettings();
                    syncSceneVfxFromSettings();
                };
                clickLbl.appendChild(clickCntInp);

                const beatLbl = document.createElement('label');
                beatLbl.style.cssText = 'display:inline-flex; align-items:center; gap:4px; cursor:pointer; opacity:0.92;';
                beatLbl.title = '开启后，点击语音播放时忽略固定次数，随实时环境音/人声峰值踩点弹出';
                const beatChk = document.createElement('input');
                beatChk.type = 'checkbox';
                beatChk.checked = rule.audioBeatSync === true;
                beatChk.onchange = (e) => {
                    rule.audioBeatSync = e.target.checked;
                    clickCntInp.disabled = rule.audioBeatSync;
                    clickCntInp.style.opacity = rule.audioBeatSync ? '0.45' : '1';
                    saveSettings();
                    syncSceneVfxFromSettings();
                };
                beatLbl.appendChild(beatChk);
                beatLbl.appendChild(document.createTextNode('随声音频率踩点'));

                row3.appendChild(scrollLbl);
                row3.appendChild(clickLbl);
                row3.appendChild(beatLbl);

                card.appendChild(top);
                card.appendChild(row2);
                card.appendChild(row3);
                listEl.appendChild(card);
            }
        }
        renderTextVfxRules();

        const addRuleBtn = panel.querySelector('#breezetts2-tvfx-add-rule-btn');
        if (addRuleBtn) {
            addRuleBtn.onclick = () => {
                const list = ensureTextRulesArray();
                list.unshift({
                    id: `rule_${Date.now().toString(36)}`,
                    enabled: true,
                    keywords: '新拟声词',
                    displayText: '咚!',
                    styleId: 'comic_bold',
                    scope: 'both',
                    color: '#1c1e26',
                    scrollCount: 1,
                    clickCount: 1,
                    audioBeatSync: false
                });
                saveSettings();
                syncSceneVfxFromSettings();
                renderTextVfxRules();
            };
        }

        const tvfxCopyBtn = panel.querySelector('#breezetts2-tvfx-copy-prompt');
        if (tvfxCopyBtn) {
            tvfxCopyBtn.onclick = async () => {
                const txt = TextVfx.getAiPrompt();
                try { await navigator.clipboard.writeText(txt); } catch (_) {}
                if (window.toastr) window.toastr.success('已复制 AI 字效提示词');
            };
        }

        const tvfxImportBtn = panel.querySelector('#breezetts2-tvfx-style-import-btn');
        if (tvfxImportBtn) {
            tvfxImportBtn.onclick = () => {
                const lbl = panel.querySelector('#breezetts2-tvfx-style-label');
                const code = panel.querySelector('#breezetts2-tvfx-style-code');
                const res = TextVfx.compileCustomTextStyle(code?.value || '', { label: lbl?.value || '' });
                if (!res.ok) {
                    if (window.toastr) window.toastr.error(res.error || '导入失败');
                    return;
                }
                const s = getSettings();
                if (!Array.isArray(s.textVfxCustomStyles)) s.textVfxCustomStyles = [];
                const rec = { id: res.def.id, label: res.def.label, code: code.value.trim() };
                const idx = s.textVfxCustomStyles.findIndex(x => x.id === rec.id);
                if (idx >= 0) s.textVfxCustomStyles[idx] = rec;
                else s.textVfxCustomStyles.push(rec);
                saveSettings();
                syncSceneVfxFromSettings();
                renderTextVfxRules();
                if (lbl) lbl.value = '';
                if (code) code.value = '';
                if (window.toastr) window.toastr.success(`已导入字效风格「${res.def.label}」`);
            };
        }
        // ---- 隐藏方括号标签（托管一条酒馆正则，见 chat-filter.js）----
        const hideTagsChk = panel.querySelector('#breezetts2-hide-tags');
        const hideTagsRow = panel.querySelector('#breezetts2-hide-tags-row');
        const hideTagsPresets = panel.querySelector('#breezetts2-hide-tags-presets');
        const hideTagsInput = panel.querySelector('#breezetts2-hide-tags-pattern');
        const hideTagsStatus = panel.querySelector('#breezetts2-hide-tags-status');
        const hideTagsEnsureCfg = () => {
            const s = getSettings();
            if (!s.chatTagHiding || typeof s.chatTagHiding !== 'object') {
                s.chatTagHiding = { enabled: false, pattern: DEFAULT_PATTERN, flags: DEFAULT_FLAGS };
            }
            return s.chatTagHiding;
        };
        // ---- 过滤方案：下拉 / 存为方案 / 删除 / 手动改方案内容 ----
        const schemeSel = panel.querySelector('#breezetts2-hide-tags-scheme');
        const schemeNameInput = panel.querySelector('#breezetts2-hide-tags-scheme-name');
        const schemeSaveBtn = panel.querySelector('#breezetts2-hide-tags-save');
        const schemeDelBtn = panel.querySelector('#breezetts2-hide-tags-delete');
        const setHideTagsStatus = (msg, good = true) => {
            if (!hideTagsStatus) return;
            hideTagsStatus.textContent = msg || '';
            hideTagsStatus.style.color = good ? '' : 'var(--fullred, #e06666)';
        };
        const refreshSchemeSelect = () => {
            if (schemeSel) schemeSel.innerHTML = schemeOptions(hideTagsEnsureCfg());
        };
        const applyScheme = (name) => {
            const cfg = hideTagsEnsureCfg();
            const hit = listSchemes(cfg).find(s => s.name === name);
            if (!hit) return false;                      // 选的是「当前（自定义）」
            cfg.pattern = hit.pattern;
            cfg.flags = hit.flags;
            cfg.replace = hit.replace || '';
            if (hideTagsInput) hideTagsInput.value = formatSchemeInput(hit);
            saveSettings();
            updateHideTagsStatus(syncChatTagHiding());
            setHideTagsStatus(`已应用方案：${hit.name}`);
            return true;
        };
        if (schemeSel) schemeSel.addEventListener('change', (e) => applyScheme(e.target.value));
        if (schemeSaveBtn) {
            schemeSaveBtn.addEventListener('click', () => {
                const cfg = hideTagsEnsureCfg();
                const parsed = parseSchemeInput(hideTagsInput ? hideTagsInput.value : cfg.pattern, cfg.flags);
                const res = addUserScheme(cfg, schemeNameInput ? schemeNameInput.value : '',
                    parsed.pattern, parsed.flags, parsed.replace);
                if (!res.ok) { setHideTagsStatus(res.error, false); return; }
                cfg.pattern = parsed.pattern;
                cfg.flags = parsed.flags;
                cfg.replace = parsed.replace;
                if (hideTagsInput) hideTagsInput.value = formatSchemeInput(parsed);
                saveSettings();
                refreshSchemeSelect();
                updateHideTagsStatus(syncChatTagHiding());
                setHideTagsStatus('已存为方案 —— 以后可从下拉里直接选');
            });
        }
        if (schemeDelBtn) {
            schemeDelBtn.addEventListener('click', () => {
                const cfg = hideTagsEnsureCfg();
                const name = schemeSel ? schemeSel.value : '';
                if (!name) { setHideTagsStatus('「当前（自定义）」不是存下来的方案，没有可删的', false); return; }
                if (!listSchemes(cfg).some(s => !s.builtin && s.name === name)) {
                    setHideTagsStatus('内置方案删不掉（它随插件更新）', false);
                    return;
                }
                removeUserScheme(cfg, name);
                saveSettings();
                refreshSchemeSelect();
                setHideTagsStatus(`已删除方案：${name}`);
            });
        }
        if (hideTagsInput) {
            hideTagsInput.addEventListener('change', () => {
                const cfg = hideTagsEnsureCfg();
                const parsed = parseSchemeInput(hideTagsInput.value, cfg.flags);
                cfg.pattern = parsed.pattern;
                cfg.flags = parsed.flags;
                cfg.replace = parsed.replace;
                hideTagsInput.value = parsed.pattern ? formatSchemeInput(parsed) : '';
                saveSettings();
                refreshSchemeSelect();
                updateHideTagsStatus(syncChatTagHiding());
            });
        }
        // 「i / !」小标：点击展开/收起（互斥只开一个；自动防溢出屏幕边缘；点空白自动关闭）
        const positionInfoPopover = (tip) => {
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
        panel.addEventListener('pointerenter', (e) => {
            const tip = e.target && e.target.closest ? e.target.closest('.breezetts2-info') : null;
            if (tip && panel.contains(tip)) positionInfoPopover(tip);
        }, true);
        panel.addEventListener('click', (e) => {
            const tip = e.target && e.target.closest ? e.target.closest('.breezetts2-info') : null;
            if (!tip || !panel.contains(tip)) return;
            e.preventDefault();
            e.stopPropagation();
            const clickedBody = e.target.closest && e.target.closest('.breezetts2-info-body');
            document.querySelectorAll('.breezetts2-info.is-open').forEach(el => {
                if (el !== tip) el.classList.remove('is-open');
            });
            if (clickedBody) {
                tip.classList.add('is-open');
                positionInfoPopover(tip);
                return;
            }
            const willOpen = !tip.classList.contains('is-open');
            tip.classList.toggle('is-open', willOpen);
            if (willOpen) positionInfoPopover(tip);
            else if (typeof tip.blur === 'function') tip.blur();
        });
        if (!window.__breezetts2InfoDocBound) {
            window.__breezetts2InfoDocBound = true;
            document.addEventListener('click', (e) => {
                if (e.target && e.target.closest && e.target.closest('.breezetts2-info')) return;
                document.querySelectorAll('.breezetts2-info.is-open').forEach(el => {
                    el.classList.remove('is-open');
                    if (typeof el.blur === 'function') el.blur();
                });
            });
        }

        const updateHideTagsStatus = (result) => {
            if (!hideTagsStatus) return;
            const ctx = getContext();
            const extOff = Array.isArray(ctx?.disabledExtensions) && ctx.disabledExtensions.includes('regex');
            const cfg = hideTagsEnsureCfg();
            if (!cfg.enabled) { hideTagsStatus.textContent = ''; return; }
            if (result === 'bad-pattern') {
                hideTagsStatus.innerHTML = '<b>正则语法错误</b>，这条规则没有写进酒馆。请检查写法（直接写模式，或用 <code>/模式/标志</code>）。';
                return;
            }
            if (result === 'disabled-ext' || extOff) {
                hideTagsStatus.innerHTML = '⚠️ 酒馆的<b>正则扩展处于停用状态</b>，这条规则不会生效 —— 在上面的「扩展」里把「正则」启用即可。';
                return;
            }
            if (result === 'ok') {
                hideTagsStatus.textContent = '已生效。酒馆正则面板里可以看到「月声 · 隐藏方括号标签」这条规则。';
                return;
            }
            hideTagsStatus.textContent = '';
        };
        if (hideTagsChk) {
            hideTagsChk.onchange = (e) => {
                const cfg = hideTagsEnsureCfg();
                cfg.enabled = e.target.checked;
                saveSettings();
                if (hideTagsRow) hideTagsRow.style.display = e.target.checked ? '' : 'none';
                if (hideTagsPresets) hideTagsPresets.style.display = e.target.checked ? '' : 'none';
                updateHideTagsStatus(syncChatTagHiding());
                refreshAllMessages();   // 立即生效：让聊天按新规则重渲染
            };
        }
        if (hideTagsInput) {
            // 用 onchange 而不是 oninput：每敲一个字就重渲染整个聊天太重了
            hideTagsInput.onchange = (e) => {
                const cfg = hideTagsEnsureCfg();
                cfg.pattern = e.target.value;
                saveSettings();
                updateHideTagsStatus(syncChatTagHiding());
                refreshAllMessages();
            };
        }
        updateHideTagsStatus(syncChatTagHiding());

        const pathInputEl = panel.querySelector('#breezetts2-local-path');
        const authBtn = panel.querySelector('#breezetts2-auth-btn');
        const updatePathUI = async () => {
            if (typeof window.showDirectoryPicker !== 'function') {
                if (pathInputEl) {
                    pathInputEl.value = '应用端模式（文件导入 / 单文件备份）';
                    pathInputEl.title = pathInputEl.value;
                }
                if (chooseBtn) chooseBtn.style.display = 'none';
                if (authBtn) authBtn.style.display = 'none';
                return;
            }
            const h = LocalRepo.getHandle(); const s = getSettings();
            let displayPath = '未设置本地目录';
            if (h && h.name) { displayPath = h.name; } else if (s.cacheImportPath) { displayPath = s.cacheImportPath; }
            if (pathInputEl) pathInputEl.value = displayPath;
            if (pathInputEl) pathInputEl.title = displayPath;
            if (h) {
                let hasPerm = false;
                try { if ((await h.queryPermission({ mode: 'readwrite' })) === 'granted') { hasPerm = true; } } catch (e) { }
                if (hasPerm) { authBtn.style.display = 'none'; } else { authBtn.style.display = 'inline-block'; }
            } else { authBtn.style.display = 'none'; }
        };
        const chooseBtn = panel.querySelector('#breezetts2-choose-folder');
        if (chooseBtn) {
            chooseBtn.onclick = async () => {
                if (!window.showDirectoryPicker) { if (window.toastr) window.toastr.error('浏览器不支持 File System Access API'); return; }
                try {
                    const h = await window.showDirectoryPicker();
                    if (h) { await LocalRepo.setHandle(h); const s = getSettings(); s.cacheImportPath = h.name; saveSettings(); await updatePathUI(); if (window.toastr) window.toastr.success(`已选定目录: ${h.name}`); }
                } catch (e) { if (e.name !== 'AbortError') console.error(e); }
            };
        }
        if (authBtn) {
            authBtn.onclick = async () => {
                const success = await LocalRepo.requestPermission();
                if (success) { if (window.toastr) window.toastr.success('已获授权'); await updatePathUI(); }
                else { if (window.toastr) window.toastr.warning('授权失败或被拒绝'); }
            };
        }
        const scanImportBtn = panel.querySelector('#breezetts2-scan-import');
        if (scanImportBtn) {
            scanImportBtn.onclick = async () => {
                if (typeof window.showDirectoryPicker !== 'function') {
                    await importFromFilesOrBackup();
                    await updateAudioPoolStats();
                    return;
                }
                const h = LocalRepo.getHandle();
                if (!h) { if (window.toastr) window.toastr.warning('请先点击【📂 选择】设置本地音频目录'); return; }
                const hasPerm = await LocalRepo.requestPermission();
                if (!hasPerm) { if (window.toastr) window.toastr.error('未获得读写权限，无法扫描'); await updatePathUI(); return; }
                await importFromLocalDirectory(h);
                await updateAudioPoolStats();
            };
        }
        const exportBtn = panel.querySelector('#breezetts2-export-cache');
        if (exportBtn) {
            exportBtn.onclick = async () => {
                if (typeof window.showDirectoryPicker !== 'function') {
                    await exportAudioCacheAsBackupFile();
                    return;
                }
                const h = LocalRepo.getHandle();
                if (!h) { if (window.toastr) window.toastr.warning('请先点击【📂 选择】设置本地音频目录'); return; }
                const hasPerm = await LocalRepo.requestPermission();
                if (!hasPerm) { if (window.toastr) window.toastr.error('未获得读写权限，无法导出'); await updatePathUI(); return; }
                await exportAudioCacheToFolder(h);
                await updateAudioPoolStats();
            };
        }
        const clearBtn = panel.querySelector('#breezetts2-clear-cache');
        if (clearBtn) {
            clearBtn.onclick = async () => {
                if (!window.confirm || window.confirm('确定要清空所有缓存的音频吗？')) {
                    await AudioStorage.clearAllAudios().catch(() => { });
                    clearMemoryAudioCache();
                    if (window.toastr) window.toastr.success('已清空缓存池');
                    await updateAudioPoolStats();
                }
            };
        }

        // ---- .mvpack 模块化加密备份与导入 ----
        const mvPackExportBtn = panel.querySelector('#breezetts2-mvpack-export');
        const mvPackImportBtn = panel.querySelector('#breezetts2-mvpack-import');
        const mvPackFileInput = panel.querySelector('#breezetts2-mvpack-file');

        if (mvPackExportBtn) {
            mvPackExportBtn.onclick = async () => {
                const picked = new Set(Array.from(panel.querySelectorAll('.mv-pack-exp-chk:checked')).map(el => el.value));
                if (!picked.size) {
                    if (window.toastr) window.toastr.warning('请至少勾选 1 个要导出的模块');
                    return;
                }
                mvPackExportBtn.disabled = true;
                try {
                    const s = getSettings();
                    const root = getRootSettings();
                    const sidecarOrigin = s.ttsServer || 'http://127.0.0.1:7881';
                    let assets = { voices: [], portraits: [], sfx: [] };
                    if (picked.has('voices') || picked.has('charResources') || picked.has('intimate')) {
                        assets = await exportPackAssetsFromSidecar(sidecarOrigin, {
                            include_voices: picked.has('voices'),
                            include_portraits: picked.has('charResources'),
                            include_sfx: picked.has('intimate'),
                            sfx_scope: 'intimate',
                        });
                    }
                    const modules = {};
                    if (picked.has('voices')) {
                        modules.voices = {
                            assets: assets.voices || [],
                            voiceMap: root?.voiceMap || {},
                            voiceSourceMap: root?.voiceSourceMap || {},
                        };
                    }
                    if (picked.has('vfx')) {
                        modules.vfx = {
                            sceneVfxCustom: s.sceneVfxCustom || [],
                            sceneVfxPreset: s.sceneVfxPreset || 'none',
                        };
                    }
                    if (picked.has('textVfx')) {
                        modules.textVfx = {
                            textVfxCustom: s.textVfxCustom || [],
                            textVfxStyle: s.textVfxStyle || 'none',
                        };
                    }
                    if (picked.has('charResources')) {
                        const comfy = getComfyConfig();
                        modules.charResources = {
                            portraits: assets.portraits || [],
                            charChassisMap: comfy.charChassisMap || {},
                            customChassisTags: comfy.customChassisTags || [],
                            chassisGroups: Array.isArray(comfy.chassisGroups) ? comfy.chassisGroups : [],
                            charSliderLoraMap: comfy.charSliderLoraMap || {},
                            sliderLoraDefs: comfy.sliderLoraDefs || [],
                            charColorMap: root?.charColorMap || {},
                            charKaomojiMap: root?.charKaomojiMap || {},
                        };
                    }
                    if (picked.has('intimate')) {
                        modules.intimate = {
                            sfx: assets.sfx || [],
                            intimateVfx: (s.sceneVfxCustom || []).filter(x => x?.category === 'intimate' || x?.intimate === true),
                            intimateRulesCipher: s.moonAssist?.intimateRulesCipher || '',
                        };
                    }
                    const packBytes = await encodeMvPack({
                        version: 1,
                        createdAt: new Date().toISOString(),
                        modules,
                    });
                    const blob = new Blob([packBytes], { type: 'application/octet-stream' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `moonvoice-backup-${new Date().toISOString().slice(0, 10)}.mvpack`;
                    document.body.appendChild(a);
                    a.click();
                    a.remove();
                    setTimeout(() => URL.revokeObjectURL(url), 3000);
                    if (window.toastr) window.toastr.success('已导出 .mvpack 加密资源包');
                } catch (err) {
                    if (window.toastr) window.toastr.error(`导出失败: ${err.message}`);
                } finally {
                    mvPackExportBtn.disabled = false;
                }
            };
        }

        const openMvPackImportModal = async (pack) => {
            const mods = pack?.modules || {};
            const modMeta = [
                { key: 'voices', label: `角色声线 (${mods.voices?.assets?.length || 0} 个音色)` },
                { key: 'vfx', label: `视效包 (${mods.vfx?.sceneVfxCustom?.length || 0} 项自定义)` },
                { key: 'textVfx', label: `悬浮字体包 (${mods.textVfx?.textVfxCustom?.length || 0} 项)` },
                { key: 'charResources', label: `角色资源包 (${mods.charResources?.portraits?.length || 0} 份立绘)` },
                { key: 'intimate', label: `亲密关系包（独立：${mods.intimate?.sfx?.length || 0} 音效 + 隐藏规则）` },
            ].filter(m => Boolean(mods[m.key]));

            if (!modMeta.length) {
                if (window.toastr) window.toastr.warning('该 .mvpack 文件里没有可导入的模块');
                return;
            }

            const s = getSettings();
            const sidecarOrigin = s.ttsServer || 'http://127.0.0.1:7881';
            let conflicts = { sfx_conflicts: [], voice_conflicts: [], portrait_conflicts: [] };
            try {
                conflicts = await checkPackConflictsOnSidecar(sidecarOrigin, {
                    sfx_names: (mods.intimate?.sfx || []).map(x => x.filename),
                    voice_filenames: (mods.voices?.assets || []).map(x => x.filename),
                    portrait_keys: (mods.charResources?.portraits || []).map(x => ({ card_id: x.card_id, char_name: x.char_name })),
                });
            } catch {}

            const oldModal = document.getElementById('mv-pack-import-modal');
            if (oldModal) oldModal.remove();

            const conflictRows = [
                ...(conflicts.sfx_conflicts || []).map(c => ({ id: `sfx:${c.name}`, label: `音效「${c.name}」（已存在于 ${c.existing.join(', ')}）` })),
                ...(conflicts.voice_conflicts || []).map(c => ({ id: `voice:${c.name}`, label: `声线音频「${c.name}」` })),
                ...(conflicts.portrait_conflicts || []).map(c => ({ id: `portrait:${c.card_id}:${c.char_name}`, label: `角色立绘「${c.char_name}」` })),
            ];

            const modal = document.createElement('div');
            modal.id = 'mv-pack-import-modal';
            modal.className = 'mv-comfy-modal-backdrop';
            modal.innerHTML = `
                <div class="mv-comfy-modal">
                    <div class="mv-comfy-modal-head">
                        <span>导入 .mvpack 资源包</span>
                        <button type="button" class="mv-circle-btn" id="mv-pk-close">${mvIcon('close')}</button>
                    </div>
                    <div class="mv-comfy-modal-body">
                        <div class="mv-field">
                            <label>勾选要导入的模块</label>
                            <div style="display:flex;flex-direction:column;gap:6px;">
                                ${modMeta.map(m => `<label style="display:flex;align-items:center;gap:8px;font-size:0.84em;"><input type="checkbox" class="mv-pk-mod-chk" value="${m.key}" checked> ${escapeHtmlAttrText(m.label)}</label>`).join('')}
                            </div>
                        </div>
                        ${conflictRows.length ? `
                            <div class="mv-field">
                                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                                    <label style="color:#ffb86c;">检测到 ${conflictRows.length} 项重名冲突（音效禁止重名）</label>
                                    <div style="display:flex;gap:4px;">
                                        <button type="button" class="mv-pill-btn mv-pill-ghost" id="mv-pk-all-overwrite">全部覆盖</button>
                                        <button type="button" class="mv-pill-btn mv-pill-ghost" id="mv-pk-all-skip">全部跳过</button>
                                    </div>
                                </div>
                                <div style="max-height:170px;overflow-y:auto;display:flex;flex-direction:column;gap:5px;margin-top:6px;">
                                    ${conflictRows.map(r => `
                                        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:0.78em;padding:4px 6px;border-radius:6px;background:rgba(255,255,255,0.04);">
                                            <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtmlAttrText(r.label)}</span>
                                            <select class="mv-studio-select mv-pk-dec" data-cid="${escapeHtmlAttrText(r.id)}" style="width:auto;min-width:74px;padding:2px 6px;">
                                                <option value="skip" selected>跳过</option>
                                                <option value="overwrite">覆盖</option>
                                            </select>
                                        </div>
                                    `).join('')}
                                </div>
                            </div>
                        ` : '<div class="mv-hint" style="font-size:0.78em;opacity:0.75;">未检测到本地重名文件冲突。</div>'}
                    </div>
                    <div class="mv-comfy-modal-foot">
                        <button type="button" class="mv-pill-btn mv-pill-ghost" id="mv-pk-cancel">取消</button>
                        <button type="button" class="mv-pill-btn mv-pill-primary" id="mv-pk-go">${mvIcon('download')} 开始导入</button>
                    </div>
                </div>
            `;
            document.body.appendChild(modal);
            const close = () => modal.remove();
            modal.querySelector('#mv-pk-close').onclick = close;
            modal.querySelector('#mv-pk-cancel').onclick = close;
            modal.addEventListener('click', e => { if (e.target === modal) close(); });
            modal.querySelector('#mv-pk-all-overwrite')?.addEventListener('click', () => {
                modal.querySelectorAll('.mv-pk-dec').forEach(sel => { sel.value = 'overwrite'; });
            });
            modal.querySelector('#mv-pk-all-skip')?.addEventListener('click', () => {
                modal.querySelectorAll('.mv-pk-dec').forEach(sel => { sel.value = 'skip'; });
            });

            modal.querySelector('#mv-pk-go').onclick = async () => {
                const goBtn = modal.querySelector('#mv-pk-go');
                goBtn.disabled = true;
                goBtn.textContent = '导入中...';
                try {
                    const picked = new Set(Array.from(modal.querySelectorAll('.mv-pk-mod-chk:checked')).map(el => el.value));
                    const decisions = {};
                    modal.querySelectorAll('.mv-pk-dec').forEach(sel => { decisions[sel.dataset.cid] = sel.value; });

                    const hasSidecarAssets = (
                        (picked.has('voices') && (mods.voices?.assets?.length || 0) > 0)
                        || (picked.has('charResources') && (mods.charResources?.portraits?.length || 0) > 0)
                        || (picked.has('intimate') && (mods.intimate?.sfx?.length || 0) > 0)
                    );
                    if (hasSidecarAssets) {
                        await importPackAssetsToSidecar(sidecarOrigin, {
                            voices: picked.has('voices') ? (mods.voices?.assets || []) : [],
                            portraits: picked.has('charResources') ? (mods.charResources?.portraits || []) : [],
                            sfx: picked.has('intimate') ? (mods.intimate?.sfx || []) : [],
                            conflict_mode: 'skip',
                            item_decisions: decisions,
                        });
                    }

                    const root = getRootSettings();
                    if (picked.has('voices') && mods.voices) {
                        if (mods.voices.voiceMap) root.voiceMap = { ...(root.voiceMap || {}), ...mods.voices.voiceMap };
                        if (mods.voices.voiceSourceMap) root.voiceSourceMap = { ...(root.voiceSourceMap || {}), ...mods.voices.voiceSourceMap };
                    }
                    if (picked.has('vfx') && mods.vfx) {
                        const existing = Array.isArray(s.sceneVfxCustom) ? s.sceneVfxCustom : [];
                        const byId = new Map(existing.map(x => [x.id || x.name, x]));
                        for (const item of (mods.vfx.sceneVfxCustom || [])) {
                            if (item) byId.set(item.id || item.name, item);
                        }
                        s.sceneVfxCustom = Array.from(byId.values());
                    }
                    if (picked.has('textVfx') && mods.textVfx) {
                        const existing = Array.isArray(s.textVfxCustom) ? s.textVfxCustom : [];
                        const byId = new Map(existing.map(x => [x.id || x.name, x]));
                        for (const item of (mods.textVfx.textVfxCustom || [])) {
                            if (item) byId.set(item.id || item.name, item);
                        }
                        s.textVfxCustom = Array.from(byId.values());
                    }
                    if (picked.has('charResources') && mods.charResources) {
                        const comfy = getComfyConfig();
                        if (mods.charResources.charChassisMap) comfy.charChassisMap = { ...(comfy.charChassisMap || {}), ...mods.charResources.charChassisMap };
                        if (Array.isArray(mods.charResources.chassisGroups) && mods.charResources.chassisGroups.length) {
                            saveChassisGroups(comfy, mods.charResources.chassisGroups);
                        }
                        if (Array.isArray(mods.charResources.customChassisTags)) {
                            comfy.customChassisTags = [...new Set([...(comfy.customChassisTags || []), ...mods.charResources.customChassisTags])];
                        }
                        if (mods.charResources.charSliderLoraMap) comfy.charSliderLoraMap = { ...(comfy.charSliderLoraMap || {}), ...mods.charResources.charSliderLoraMap };
                        if (Array.isArray(mods.charResources.sliderLoraDefs) && mods.charResources.sliderLoraDefs.length) {
                            comfy.sliderLoraDefs = mods.charResources.sliderLoraDefs;
                        }
                        if (mods.charResources.charColorMap) root.charColorMap = { ...(root.charColorMap || {}), ...mods.charResources.charColorMap };
                        if (mods.charResources.charKaomojiMap) root.charKaomojiMap = { ...(root.charKaomojiMap || {}), ...mods.charResources.charKaomojiMap };
                    }
                    if (picked.has('intimate') && mods.intimate) {
                        if (!s.moonAssist || typeof s.moonAssist !== 'object') s.moonAssist = { ...defaultSettings.moonAssist };
                        if (mods.intimate.intimateRulesCipher) {
                            s.moonAssist.intimateRulesCipher = mods.intimate.intimateRulesCipher;
                            s.moonAssist.intimateEnabled = true;
                        } else if (mods.intimate.intimateRulesPlain) {
                            s.moonAssist.intimateRulesCipher = encodeAssistCipher(mods.intimate.intimateRulesPlain);
                            s.moonAssist.intimateEnabled = true;
                        }
                        if (Array.isArray(mods.intimate.intimateVfx) && mods.intimate.intimateVfx.length) {
                            const existing = Array.isArray(s.sceneVfxCustom) ? s.sceneVfxCustom : [];
                            const byId = new Map(existing.map(x => [x.id || x.name, x]));
                            for (const item of mods.intimate.intimateVfx) {
                                if (item) byId.set(item.id || item.name, item);
                            }
                            s.sceneVfxCustom = Array.from(byId.values());
                        }
                    }

                    saveSettings();
                    close();
                    injectSettingsPanel();
                    if (window.toastr) window.toastr.success('资源包导入完成');
                } catch (err) {
                    if (window.toastr) window.toastr.error(`导入失败: ${err.message}`);
                    goBtn.disabled = false;
                    goBtn.innerHTML = `${mvIcon('download')} 开始导入`;
                }
            };
        };

        if (mvPackImportBtn && mvPackFileInput) {
            mvPackImportBtn.onclick = () => mvPackFileInput.click();
            mvPackFileInput.onchange = async () => {
                const file = mvPackFileInput.files?.[0];
                mvPackFileInput.value = '';
                if (!file) return;
                try {
                    const buf = await file.arrayBuffer();
                    const pack = await decodeMvPack(buf);
                    await openMvPackImportModal(pack);
                } catch (err) {
                    if (window.toastr) window.toastr.error(`读取资源包失败: ${err.message}`);
                }
            };
        }

        const populatePresetUI = () => {
            const root = getRootSettings();
            const selectEl = panel.querySelector('#breezetts2-preset-select');
            const nameEl = panel.querySelector('#breezetts2-preset-name');
            if (!selectEl || !nameEl) return;
            selectEl.innerHTML = Object.keys(root.presets).map(name => `<option value="${name}"${name === root.selected_preset ? ' selected' : ''}>${name}</option>`).join('');
            nameEl.value = root.selected_preset;
        };
        populatePresetUI();

        const presetSelect = panel.querySelector('#breezetts2-preset-select');
        if (presetSelect) { presetSelect.onchange = () => { switchPreset(presetSelect.value); }; }
        const presetSaveBtn = panel.querySelector('#breezetts2-preset-save');
        if (presetSaveBtn) {
            presetSaveBtn.onclick = () => {
                const root = getRootSettings();
                const nameEl = panel.querySelector('#breezetts2-preset-name');
                const name = (nameEl?.value || '').trim();
                if (!name) { if (window.toastr) window.toastr.warning('请输入预设名称'); return; }
                root.presets[name] = JSON.parse(JSON.stringify(getSettings()));
                root.selected_preset = name;
                saveSettings(); populatePresetUI();
                if (window.toastr) window.toastr.success(`预设 "${name}" 已保存`);
            };
        }
        const presetDelBtn = panel.querySelector('#breezetts2-preset-delete');
        if (presetDelBtn) {
            presetDelBtn.onclick = () => {
                const root = getRootSettings();
                const keys = Object.keys(root.presets);
                if (keys.length <= 1) { if (window.toastr) window.toastr.warning('至少需要保留一个预设'); return; }
                const current = root.selected_preset;
                if (!confirm(`确定要删除预设 "${current}" 吗？`)) return;
                delete root.presets[current];
                switchPreset(Object.keys(root.presets)[0]);
                if (window.toastr) window.toastr.success(`已删除预设 "${current}"`);
            };
        }
        updatePathUI(); updateAudioPoolStats();

        // 预加载场景音列表，防止首次播放时异步延迟导致丢失
        AmbientPlayer.preloadScenes();
    }

    async function updateAudioPoolStats() {
        try {
            const list = await AudioStorage.getAllAudios();
            const countEl = document.getElementById('breezetts2-cache-count');
            if (countEl) { countEl.textContent = String(list.length || 0); }
        } catch (e) { console.warn('[MoonVoice] 更新缓存统计失败:', e); }
    }

    const IMPORT_FILENAME_REGEX = /^\[(.*?)\]_(.+)_([a-f0-9]{6,})\.(?:wav|mp3|ogg)$/i;

    async function getAllAudioFilesFromDir(dirHandle, list = []) {
        try {
            for await (const [name, handle] of dirHandle.entries()) {
                if (handle.kind === 'file') {
                    const n = name.toLowerCase();
                    if (n.endsWith('.wav') || n.endsWith('.mp3') || n.endsWith('.ogg')) list.push(handle);
                } else if (handle.kind === 'directory') { await getAllAudioFilesFromDir(handle, list); }
            }
        } catch (e) { console.warn('[MoonVoice] 扫描目录失败:', e); }
        return list;
    }

    async function importFromLocalDirectory(providedHandle) {
        if (!window.showDirectoryPicker) { if (window.toastr) window.toastr.error('当前浏览器不支持 File System Access API'); return; }
        try {
            const dirHandle = providedHandle || await window.showDirectoryPicker();
            const fileHandles = await getAllAudioFilesFromDir(dirHandle);
            if (!fileHandles.length) { if (window.toastr) window.toastr.info('该目录下未发现 .wav / .mp3 / .ogg 文件'); return; }
            let imported = 0; let skipped = 0;
            for (let i = 0; i < fileHandles.length; i++) {
                const f = fileHandles[i];
                try {
                    const file = await f.getFile();
                    const blob = file.slice(0, file.size, file.type || 'audio/wav');
                    const name = f.name;
                    const match = name.match(IMPORT_FILENAME_REGEX);
                    let character, text, hash;
                    if (match) {
                        character = (match[1] || '').trim() || 'Imported';
                        text = (match[2] || '').trim() || name;
                        hash = (match[3] || '').toLowerCase();
                    } else {
                        character = 'Imported';
                        text = name.replace(/\.(wav|mp3|ogg)$/i, '');
                        hash = await generateHash(character, 'imported', text, 1, 1);
                    }
                    const existing = await AudioStorage.getAudio(hash);
                    if (existing && existing.blob) { skipped++; }
                    else {
                        const record = { hash, blob, character, text, voice: '', speed: 1, volume: 1, timestamp: Date.now() };
                        await AudioStorage.saveAudio(record);
                        imported++;
                    }
                } catch (e) { console.warn('[MoonVoice] 导入文件失败:', f.name, e); }
                if (window.toastr && (i + 1) % 10 === 0) { window.toastr.info(`正在导入: ${i + 1}/${fileHandles.length}`); }
            }
            if (window.toastr) window.toastr.success(`同步完成：新增 ${imported} 条，跳过已存在${skipped} 条`);
        } catch (e) {
            if (e.name === 'AbortError') return;
            console.error('[MoonVoice] 从本地目录导入出错:', e);
            if (window.toastr) window.toastr.error('导入失败: ' + e.message);
        }
    }

    function blobToBase64(blob) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => {
                const res = String(reader.result || '');
                const idx = res.indexOf(',');
                resolve(idx >= 0 ? res.slice(idx + 1) : res);
            };
            reader.onerror = reject;
            reader.readAsDataURL(blob);
        });
    }

    function base64ToBlob(b64, mimeType) {
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return new Blob([bytes], { type: mimeType || 'audio/wav' });
    }

    async function importFromFilesOrBackup() {
        return new Promise((resolve) => {
            const input = document.createElement('input');
            input.type = 'file';
            input.multiple = true;
            input.accept = '.wav,.mp3,.ogg,.json';
            input.onchange = async () => {
                const files = [...(input.files || [])];
                if (!files.length) { resolve(); return; }
                let imported = 0; let skipped = 0;
                for (const file of files) {
                    try {
                        if (file.name.toLowerCase().endsWith('.json')) {
                            const data = JSON.parse(await file.text());
                            const list = Array.isArray(data?.records) ? data.records : [];
                            for (const rec of list) {
                                if (!rec?.hash || !rec?.base64) continue;
                                const existing = await AudioStorage.getAudio(rec.hash);
                                if (existing && existing.blob) { skipped++; continue; }
                                const blob = base64ToBlob(rec.base64, rec.mimeType || 'audio/wav');
                                await AudioStorage.saveAudio({
                                    hash: rec.hash,
                                    blob,
                                    character: rec.character || 'Imported',
                                    text: rec.text || '',
                                    voice: rec.voice || '',
                                    speed: rec.speed ?? 1,
                                    volume: rec.volume ?? 1,
                                    timestamp: rec.timestamp || Date.now(),
                                });
                                imported++;
                            }
                        } else if (/\.(wav|mp3|ogg)$/i.test(file.name)) {
                            const blob = file.slice(0, file.size, file.type || 'audio/wav');
                            const match = file.name.match(IMPORT_FILENAME_REGEX);
                            let character, text, hash;
                            if (match) {
                                character = (match[1] || '').trim() || 'Imported';
                                text = (match[2] || '').trim() || file.name;
                                hash = (match[3] || '').toLowerCase();
                            } else {
                                character = 'Imported';
                                text = file.name.replace(/\.(wav|mp3|ogg)$/i, '');
                                hash = await generateHash(character, 'imported', text, 1, 1);
                            }
                            const existing = await AudioStorage.getAudio(hash);
                            if (existing && existing.blob) { skipped++; }
                            else {
                                await AudioStorage.saveAudio({ hash, blob, character, text, voice: '', speed: 1, volume: 1, timestamp: Date.now() });
                                imported++;
                            }
                        }
                    } catch (e) { console.warn('[MoonVoice] 导入文件失败:', file.name, e); }
                }
                if (window.toastr) window.toastr.success(`导入完成：新增 ${imported} 条，跳过已存在 ${skipped} 条`);
                resolve();
            };
            input.click();
        });
    }

    async function exportAudioCacheAsBackupFile() {
        if (!AudioStorage || !AudioStorage.getAllAudios) return;
        try {
            const records = await AudioStorage.getAllAudios();
            if (!records.length) { if (window.toastr) window.toastr.info('暂无可导出的缓存音频'); return; }
            const packed = [];
            for (const rec of records) {
                if (!rec?.blob) continue;
                const base64 = await blobToBase64(rec.blob);
                packed.push({
                    hash: rec.hash,
                    character: rec.character || '',
                    text: rec.text || '',
                    voice: rec.voice || '',
                    speed: rec.speed ?? 1,
                    volume: rec.volume ?? 1,
                    timestamp: rec.timestamp || Date.now(),
                    mimeType: rec.blob.type || 'audio/wav',
                    base64,
                });
            }
            const json = JSON.stringify({ version: 1, exportedAt: Date.now(), records: packed });
            const blob = new Blob([json], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
            a.href = url;
            a.download = `MoonVoice_缓存备份_${dateStr}.json`;
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 5000);
            if (window.toastr) window.toastr.success(`已导出 ${packed.length} 条音频备份`);
        } catch (e) {
            console.error('[MoonVoice] 打包导出缓存失败:', e);
            if (window.toastr) window.toastr.error('导出失败: ' + e.message);
        }
    }

    async function exportAudioCacheToFolder(providedHandle) {
        if (!AudioStorage || !AudioStorage.getAllAudios) return;
        if (!window.showDirectoryPicker) { if (window.toastr) window.toastr.error('当前浏览器不支持 File System Access API'); return; }
        try {
            const records = await AudioStorage.getAllAudios();
            if (!records.length) { if (window.toastr) window.toastr.info('暂无可导出的缓存音频'); return; }
            const dirHandle = providedHandle || await window.showDirectoryPicker();
            let idx = 0;
            for (const rec of records) {
                idx++;
                const safeChar = (rec.character || 'voice').slice(0, 16);
                const previewText = (rec.text || '').slice(0, 10).replace(/\s+/g, '');
                const shortHash = (rec.hash || 'hash').slice(0, 6);
                const rawName = `[${safeChar}]_${previewText}_${shortHash}.wav`;
                const fileName = rawName.replace(/[\\/:*?"<>|]/g, '_');
                const fileHandle = await dirHandle.getFileHandle(fileName, { create: true });
                const writable = await fileHandle.createWritable();
                await writable.write(rec.blob);
                await writable.close();
                if (window.toastr && idx % 5 === 0) { window.toastr.info(`导出进度: ${idx}/${records.length}`); }
            }
            if (window.toastr) window.toastr.success(`导出完成，共 ${records.length} 条`);
        } catch (e) {
            console.error('[MoonVoice] 导出音频缓存到文件夹出错:', e);
            if (window.toastr) window.toastr.error('导出失败: ' + e.message);
        }
    }

    // ==================== 事件监听 ====================
    function setupEventListeners() {
        try {
            const eventSource = window.eventSource || window.SillyTavern?.getContext?.()?.eventSource;
            const event_types = window.event_types || window.SillyTavern?.getContext?.()?.event_types;
            if (!eventSource || !event_types) {
                return;
            }

            const autoTriggerTimers = new Map();
            const lastAutoTriggeredSig = new Map();

            const resolveAssistantMsg = (mesId) => {
                if (mesId !== undefined && mesId !== null && mesId !== '') {
                    const el = document.querySelector(`.mes[mesid="${mesId}"]`);
                    if (el && el.getAttribute('is_user') === 'false') return el;
                    if (el) return null; // 用户消息不触发
                }
                const all = document.querySelectorAll('.mes[is_user="false"]');
                return all.length ? all[all.length - 1] : null;
            };

            const getMessageSignature = (msg) => {
                if (!msg) return '';
                const mesId = getMessageId(msg);
                const ctx = getContext();
                const chatItem = mesId !== null && mesId !== undefined ? ctx?.chat?.[parseInt(mesId, 10)] : null;
                const swipeId = chatItem?.swipe_id ?? msg.getAttribute('swipeid') ?? '';
                const rawText = (chatItem?.mes ?? msg.querySelector('.mes_text')?.innerText ?? '').trim();
                return `${mesId}::${swipeId}::${rawText.length}::${rawText.slice(0, 64)}::${rawText.slice(-64)}`;
            };

            const resetMessageState = (mesId) => {
                const msg = resolveAssistantMsg(mesId);
                const targetId = msg ? getMessageId(msg) : (mesId !== undefined && mesId !== null ? String(mesId) : null);
                if (targetId) {
                    if (currentPlayback.mesId && String(currentPlayback.mesId) === String(targetId)) {
                        currentPlayback.sessionId = 0;
                        if (typeof currentPlayback.stop === 'function') {
                            currentPlayback.stop();
                        } else if (currentPlayback.audio) {
                            try { currentPlayback.audio.pause(); } catch (e) { }
                        }
                        AmbientPlayer.stop();
                        attachBottomProgress(null);
                        currentPlayback = createPlaybackState();
                    }
                    if (audioCache[targetId]) {
                        audioCache[targetId].forEach(item => {
                            if (item?.blobUrl) {
                                try { URL.revokeObjectURL(item.blobUrl); } catch (e) { }
                            }
                        });
                        delete audioCache[targetId];
                    }
                    cancelInferenceTasks({ mesId: targetId, abortRunning: true });
                    lastAutoTriggeredSig.delete(targetId);
                }
                if (msg) {
                    const mesText = msg.querySelector('.mes_text');
                    if (mesText) delete mesText.dataset.breezetts2Injected;
                    clearPlayingInMessage(msg);
                    injectMessageButtons(msg);
                    injectInlineButtons(msg, true);
                }
            };

            const isGeneratingNow = () => {
                try {
                    const stopBtn = document.getElementById('mes_stop');
                    if (stopBtn && stopBtn.offsetParent !== null && getComputedStyle(stopBtn).display !== 'none') {
                        return true;
                    }
                    const ctx = getContext();
                    if (ctx && (ctx.isStreaming || ctx.generating)) return true;
                } catch (e) { }
                return false;
            };

            const scheduleAutoTTS = (mesId, options = {}) => {
                if (!isPluginEnabled()) return;
                const { forceRefresh = false, allowWhileGenerating = false, delay = 350 } = options;
                const key = (mesId !== undefined && mesId !== null && mesId !== '') ? String(mesId) : '__last__';
                if (autoTriggerTimers.has(key)) {
                    clearTimeout(autoTriggerTimers.get(key));
                }
                const timer = setTimeout(async () => {
                    autoTriggerTimers.delete(key);
                    if (!allowWhileGenerating && isGeneratingNow()) {
                        return;
                    }
                    polling();
                    const msg = resolveAssistantMsg(mesId);
                    if (!msg) return;
                    const actualId = getMessageId(msg);
                    if (!actualId) return;

                    if (forceRefresh) {
                        const mesText = msg.querySelector('.mes_text');
                        if (mesText) delete mesText.dataset.breezetts2Injected;
                        injectMessageButtons(msg);
                        injectInlineButtons(msg, true);
                    }

                    const sig = getMessageSignature(msg);
                    if (!sig || lastAutoTriggeredSig.get(actualId) === sig) {
                        return;
                    }
                    // 忽略占位文本（如生成中的 "..."）
                    const ctx = getContext();
                    const chatItem = ctx?.chat?.[parseInt(actualId, 10)];
                    const rawText = (chatItem?.mes ?? '').trim();
                    if (!rawText || rawText === '...') return;

                    lastAutoTriggeredSig.set(actualId, sig);
                    const settings = getSettings();
                    const comfyCfg = getComfyConfig();
                    if (comfyCfg.enabled !== false && comfyCfg.autoIllustrate && (comfyCfg.autoScheduleMode || 'image_first') === 'interleave') {
                        // 正文顺序交替模式：按正文顺序交替执行生图与语音推理
                        const cards = Array.from(msg.querySelectorAll('.mv-inline-illus-card:not(.has-image)'));
                        if (cards.length > 0 && !mvUserVoicePreempted) {
                            await runInlineCardGeneration(cards[0]);
                        }
                        if (settings.autoInference) {
                            await inferMessageAudios(msg, null, true);
                        }
                        for (let ci = 1; ci < cards.length; ci++) {
                            if (mvUserVoicePreempted) break;
                            await runInlineCardGeneration(cards[ci]);
                        }
                        if (settings.autoInference && settings.autoPlay && !settings.streamingPlay) {
                            await autoPlayMessage(msg);
                        }
                        return;
                    }
                    if (comfyCfg.enabled !== false && comfyCfg.autoIllustrate) {
                        // 图优先模式：TTS 先冷却，等待当前自动生图队列全部清空后再启动语音
                        await waitForIllusDrain();
                    }
                    if (settings.autoInference) {
                        await inferMessageAudios(msg, null, true);
                        if (settings.autoPlay && !settings.streamingPlay) {
                            await autoPlayMessage(msg);
                        }
                    }
                }, delay);
                autoTriggerTimers.set(key, timer);
            };

            if (event_types.MESSAGE_EDITED) {
                eventSource.on(event_types.MESSAGE_EDITED, (mesId) => {
                    if (!isPluginEnabled()) return;
                    resetMessageState(mesId);
                    reconcileMessageCharacters(mesId);
                    const msgEl = document.querySelector(`.mes[mesid="${mesId}"]`);
                    if (msgEl) injectInlineButtons(msgEl, true);
                });
            }
            if (event_types.MESSAGE_SWIPED) {
                eventSource.on(event_types.MESSAGE_SWIPED, (mesId) => {
                    if (!isPluginEnabled()) return;
                    resetMessageState(mesId);
                    reconcileMessageCharacters(mesId);
                    scheduleAutoTTS(mesId, { forceRefresh: true, delay: 250 });
                });
            }
            if (event_types.MESSAGE_UPDATED) {
                eventSource.on(event_types.MESSAGE_UPDATED, (mesId) => {
                    if (!isPluginEnabled()) return;
                    resetMessageState(mesId);
                    reconcileMessageCharacters(mesId);
                    const msgEl = document.querySelector(`.mes[mesid="${mesId}"]`);
                    if (msgEl) injectInlineButtons(msgEl, true);
                    scheduleAutoTTS(mesId, { forceRefresh: true, delay: 350 });
                });
            }
            if (event_types.CHARACTER_MESSAGE_RENDERED) {
                eventSource.on(event_types.CHARACTER_MESSAGE_RENDERED, (mesId) => {
                    if (!isPluginEnabled()) return;
                    reconcileMessageCharacters(mesId);
                    setTimeout(() => polling(), 100);
                    scheduleAutoTTS(mesId, { forceRefresh: true, delay: 350 });
                });
            }
            if (event_types.MESSAGE_DELETED) {
                eventSource.on(event_types.MESSAGE_DELETED, () => {
                    if (!isPluginEnabled()) return;
                    archiveDeletedFloorCharacters();
                });
            }
            if (event_types.MESSAGE_RECEIVED) {
                eventSource.on(event_types.MESSAGE_RECEIVED, (mesId) => {
                    if (!isPluginEnabled()) return;
                    scheduleAutoTTS(mesId, { forceRefresh: true, delay: 450 });
                });
            }
            if (event_types.GENERATION_ENDED) {
                eventSource.on(event_types.GENERATION_ENDED, () => {
                    if (!isPluginEnabled()) return;
                    const all = document.querySelectorAll('.mes[is_user="false"]');
                    const lastMsg = all.length ? all[all.length - 1] : null;
                    const lastId = lastMsg ? getMessageId(lastMsg) : null;
                    if (lastId) {
                        const prevSig = lastAutoTriggeredSig.get(lastId);
                        const curSig = getMessageSignature(lastMsg);
                        if (prevSig && curSig && prevSig !== curSig) {
                            resetMessageState(lastId);
                        }
                    }
                    scheduleAutoTTS(lastId, { forceRefresh: true, allowWhileGenerating: true, delay: 300 });
                });
            }

            if (event_types.CHAT_COMPLETION_PROMPT_READY) {
                eventSource.on(event_types.CHAT_COMPLETION_PROMPT_READY, (eventData) => {
                    const settings = getSettings();
                    if (!isPluginEnabled(settings)) return;

                    // ---- 1. 先处理历史消息里的语音标签（已排除 [画面|...] 插画标签，且必须原地修改）----
                    try {
                        const stripCfg = settings.stripHistoryTags || {};
                        // 必须原地改：openai.js 那条路径不会读回 eventData.chat（详见 chat-filter.js 注释）
                        applyPromptTagStripInPlace(eventData.chat, stripCfg);
                    } catch (e) {
                        console.warn('[MoonVoice] 处理历史标签时出错（本次不处理）:', e);
                    }

                    // ---- 2. 组装语音规则与生图规则，合并为单条结构化 system 消息按用户设定深度注入 ----
                    const config = settings.promptInjection;
                    const ma = settings.moonAssist || {};
                    const assistOn = ma.enabled !== false;
                    let voiceContent = '';
                    let imgContent = '';

                    // 2a. 同步角色底盘语料库到 {{mv_image_corpus}} 占位符 + 组装生图规则
                    try {
                        const comfyCfg = getComfyConfig();
                        const corpusOn = assistOn && (ma.imageCorpus !== false) && (comfyCfg.syncCorpusToPrompt !== false);
                        const corpusText = (comfyCfg.enabled !== false && corpusOn)
                            ? buildChassisCorpusPromptText(comfyCfg, getCardId())
                            : '';
                        let hadCorpusPlaceholder = false;
                        if (Array.isArray(eventData?.chat)) {
                            for (const m of eventData.chat) {
                                if (m && typeof m.content === 'string' && m.content.includes('{{mv_image_corpus}}')) {
                                    hadCorpusPlaceholder = true;
                                    m.content = m.content.replaceAll('{{mv_image_corpus}}', corpusText);
                                }
                            }
                        }
                        const maImageOn = assistOn && comfyCfg.enabled !== false && (ma.imageRules !== false);
                        if (assistOn && comfyCfg.enabled !== false && (maImageOn || (!hadCorpusPlaceholder && corpusText))) {
                            const imgParts = [];
                            if (maImageOn) {
                                imgParts.push('【插画视角隔离】以下仅控制 `[画面|...]` 镜头机位，不得改变正文叙事人称（如第三人称严禁因 POV 写成“我”），也不得缩短正文字数。');
                                imgParts.push(buildImageAssistPrompt(ma.imageRulesBody || '', comfyCfg.imageFreqMode || 'rich'));
                                if (ma.intimateEnabled && ma.intimateRulesCipher) {
                                    try {
                                        const bin = atob(ma.intimateRulesCipher);
                                        const bytes = Uint8Array.from(bin, (ch, idx) => ch.charCodeAt(0) ^ (0x5A + (idx % 17)));
                                        const decoded = new TextDecoder().decode(bytes);
                                        if (decoded.trim()) imgParts.push(decoded.trim());
                                    } catch {}
                                }
                            }
                            if (corpusText && !hadCorpusPlaceholder) {
                                imgParts.push(`【当前角色卡生图底盘语料库（生图自动前置，切勿在引号描述中写出角色名字）】\n${corpusText}`);
                            }
                            imgContent = imgParts.join('\n\n').trim();
                        }
                    } catch (e) {
                        console.warn('[MoonVoice] 同步月声辅助生图规则失败:', e);
                    }

                    // 2b. 组装语音与四轨音效规则
                    const maVoiceOn = assistOn && (ma.voiceRules !== false);
                    if (config && maVoiceOn) {
                        const parts = [];
                        const rawSceneList = config.sceneList || defaultSettings.promptInjection.sceneList;
                        const filteredSceneList = filterDisabledSceneList(
                            rawSceneList,
                            AmbientPlayer.getDisabledNames?.() || []
                        );
                        parts.push(config.body || defaultSettings.promptInjection.body, filteredSceneList);
                        if (settings.sceneVfxEnabled !== false && settings.sceneVfxSyncPrompt !== false) {
                            const vfxTags = SceneVfx.getPromptTagSummary();
                            if (vfxTags.length) {
                                parts.push(`#### 视觉氛围标签（仅作可选补充，可与真实音效用顿号 \`、\` 并写在同一方括号内如 \`[雨声、暧昧]\`，不得替代上方真实音效，更严禁自造未列出的标签或插入旁白）：\n${vfxTags.join('、')}`);
                            }
                        }
                        voiceContent = parts
                            .filter(s => typeof s === 'string' && s.trim())
                            .join('\n\n');
                    }

                    // 2c. 合并注入：避免在聊天中段连插两条大 system 消息冲淡预设字数与出图数量要求
                    if (Array.isArray(eventData?.chat) && (voiceContent || imgContent)) {
                        const mergedHeader = '【月声扩展输出规范 — 原预设字数与文风优先】请全额执行原预设规定的**正文字数区间、叙事文风、人称与角色对话密度**；绝不要因附加语音或插画标签而缩短篇幅或提前收尾。';
                        // 语音放前、插画放后：让“出图数量（硬性）”处于规则块尾部，注意力更稳
                        const sections = [mergedHeader];
                        if (voiceContent) sections.push(voiceContent);
                        if (imgContent) sections.push(imgContent);
                        const finalContent = sections.join('\n\n---\n\n').trim();
                        const parsedDepth = parseInt(config?.depth, 10);
                        const depth = (Number.isFinite(parsedDepth) && parsedDepth >= 0) ? parsedDepth : 2;
                        const injection = { role: config?.role || 'system', content: finalContent };
                        const index = planSpecInsertIndex(eventData.chat.length, depth);
                        eventData.chat.splice(index, 0, injection);
                    }
                });
            }
            // 切换聊天时清理播放状态：停掉旧聊天的音频/环境音、释放内存中的 blobUrl，并收起悬浮播放器和底部进度条
            if (event_types.CHAT_CHANGED) {
                eventSource.on(event_types.CHAT_CHANGED, () => {
                    autoTriggerTimers.forEach(t => clearTimeout(t));
                    autoTriggerTimers.clear();
                    lastAutoTriggeredSig.clear();
                    clearMemoryAudioCache();
                    AmbientPlayer.stop();
                    TTSPlayerWindow.hide();
                    attachBottomProgress(null);
                    cancelInferenceTasks({ abortRunning: true });
                    handleChatChangedVoiceHistory();
                    document.querySelectorAll('.mes_text').forEach(mt => {
                        delete mt.dataset.mvParaInjected;
                        delete mt.dataset.mvParaChatKey;
                        delete mt.dataset.breezetts2Injected;
                    });
                    setTimeout(() => polling(), 180);
                });
            }            
        } catch (e) {
            console.error('[MoonVoice] Event listener setup error:', e);
        }
    }

    // ==================== MutationObserver 即时响应 ====================
    let observerSuppressed = false;
    let pollPending = false;
    let chatObserver = null;
    let lastScrollObserveAt = 0;

    function polling() {
        observerSuppressed = true;
        try {
            injectSettingsPanel();
            injectMagicWandMenu();
            if (!isPluginEnabled()) return;
            const now = Date.now();
            if (now - lastScrollObserveAt > 1200) {
                lastScrollObserveAt = now;
                observeChatParagraphsForScroll();
            }
            const curCardChatKey = `${getBaseCardId()}::${_getIllusChatKey()}`;
            document.querySelectorAll('.mes[is_user="false"]').forEach(msg => {
                injectMessageButtons(msg);
                const mesText = msg.querySelector('.mes_text');
                if (!mesText) return;
                if (mesText.dataset.mvParaChatKey !== curCardChatKey && getBaseCardId() !== 'default' && getContext()?.chatId) {
                    delete mesText.dataset.breezetts2Injected;
                    delete mesText.dataset.mvParaInjected;
                } else if (mesText.dataset.breezetts2Injected === 'true') {
                    // 只有原本有台词但被外部插件/酒馆重渲染抹掉时才重新注入；纯旁白楼层不反复重扫
                    if (!mesText.dataset.mvNoDialogue && !mesText.querySelector('.breezetts2-dialogue')) {
                        delete mesText.dataset.breezetts2Injected;
                        delete mesText.dataset.mvParaInjected;
                    } else {
                        return;
                    }
                }
                injectInlineButtons(msg);
            });
        } finally {
            setTimeout(() => {
                observerSuppressed = false;
            }, 0);
        }
    }

    function scheduleObserverPolling() {
        // 节流：变化风暴期间最多 500ms 触发一次 polling
        if (observerSuppressed || pollPending) return;
        pollPending = true;
        setTimeout(() => {
            pollPending = false;
            polling();
        }, 500);
    }

    function setupMutationObserver() {
        const target = document.getElementById('chat');
        if (!target) {
            // DOM 未就绪：5 秒后重试（最多 3 次），仍失败则放弃，退化为纯轮询
            if (!setupMutationObserver._retries) setupMutationObserver._retries = 0;
            if (setupMutationObserver._retries < 3) {
                setupMutationObserver._retries++;
                console.warn('[MoonVoice] #chat 未找到，5秒后重试 (', setupMutationObserver._retries, '/3 )');
                setTimeout(setupMutationObserver, 5000);
            } else {
                console.warn('[MoonVoice] #chat 持续未找到，放弃观察器，仅使用轮询');
            }
            return;
        }
        try {
            chatObserver = new MutationObserver(scheduleObserverPolling);
            chatObserver.observe(target, { childList: true, subtree: true });
            console.log('[MoonVoice] MutationObserver 已启用');
        } catch (e) {
            console.warn('[MoonVoice] MutationObserver 创建失败，继续使用轮询:', e);
        }
    }

    function applyInlineColorVar() {
        const s = getSettings();
        const theme = s.inlineTheme || defaultSettings.inlineTheme || 'bubble';
        const darken = Math.max(0, Math.min(70, Number(s.inlineTextColorDarken ?? 35)));
        const amp = parseFloat(s.inlineKaomojiAmplitude || '1') || 1;
        document.documentElement.style.setProperty('--breezetts2-inline-accent', '#d98a9f');
        document.documentElement.style.setProperty('--breezetts2-text-darken', `${darken}%`);
        document.documentElement.style.setProperty('--breezetts2-kaomoji-amp', String(amp));
        if (document.body) {
            document.body.dataset.breezetts2InlineTheme = theme;
            document.body.dataset.breezetts2InlineScroll = s.inlineSingleLineScroll === true ? 'true' : 'false';
            document.body.dataset.breezetts2InlineTextColor = s.inlineTextColorOverride === true ? 'true' : 'false';
            document.body.dataset.breezetts2KaomojiPlay = s.inlineKaomojiAnimOnPlay !== false ? 'true' : 'false';
            document.body.dataset.breezetts2KaomojiIdle = s.inlineKaomojiAnimIdle === true ? 'true' : 'false';
            document.body.dataset.breezetts2KaomojiPos = s.inlineKaomojiPosition || 'text-end';
        }
    }

    function syncSceneVfxFromSettings() {
        const s = getSettings();
        const masterOn = isPluginEnabled(s);
        SceneVfx.configure({
            enabled: masterOn && s.sceneVfxEnabled !== false,
            shakeEnabled: masterOn && s.sceneVfxShake !== false,
            autoSniffNarrator: masterOn && s.sceneVfxAutoSniff !== false,
            webglEnabled: masterOn && s.sceneVfxWebGL !== false,
            intimateEnabled: masterOn && s.sceneVfxIntimateEnabled === true,
            intimateIntensity: s.sceneVfxIntimateIntensity || 'standard',
            customCategories: Array.isArray(s.sceneVfxCustomCategories) ? s.sceneVfxCustomCategories : [],
            overrides: s.sceneVfxOverrides || {},
            customEffects: Array.isArray(s.sceneVfxCustomEffects) ? s.sceneVfxCustomEffects : []
        });
        TextVfx.configure({
            enabled: masterOn && s.textVfxEnabled === true,
            rules: Array.isArray(s.textVfxRules) ? s.textVfxRules : DEFAULT_TEXT_RULES,
            customStyles: Array.isArray(s.textVfxCustomStyles) ? s.textVfxCustomStyles : []
        });
        refreshVfxDebugPopover();
    }

    function triggerDebugPreviewDim(pop, durationMs = 2200) {
        if (!pop) return;
        pop.classList.add('is-previewing');
        if (pop._previewDimTimer) clearTimeout(pop._previewDimTimer);
        pop._previewDimTimer = setTimeout(() => {
            pop._previewDimTimer = null;
            pop.classList.remove('is-previewing');
        }, durationMs);
    }

    function clearDebugPreviewDim(pop) {
        if (!pop) return;
        if (pop._previewDimTimer) {
            clearTimeout(pop._previewDimTimer);
            pop._previewDimTimer = null;
        }
        pop.classList.remove('is-previewing');
    }

    function refreshVfxDebugPopover() {
        const pop = document.getElementById('breezetts2-vfx-debug-pop');
        if (!pop) return;
        const items = SceneVfx.listEffects().filter(it => it.enabled);
        const s = getSettings();
        const textRules = (Array.isArray(s.textVfxRules) ? s.textVfxRules : DEFAULT_TEXT_RULES).filter(r => r && r.enabled !== false);
        const listBody = pop.querySelector('.breezetts2-vfx-debug-list');
        if (!listBody) return;
        listBody.innerHTML = '';
        if (!items.length && !textRules.length) {
            const empty = document.createElement('div');
            empty.style.cssText = 'font-size:11px; opacity:0.65; padding:4px 2px;';
            empty.textContent = '暂无已启用的视觉特效';
            listBody.appendChild(empty);
            return;
        }
        if (textRules.length) {
            const tvHead = document.createElement('div');
            tvHead.className = 'breezetts2-vfx-debug-cat';
            tvHead.textContent = '💬 悬浮拟声文字';
            listBody.appendChild(tvHead);
            const tvGrid = document.createElement('div');
            tvGrid.className = 'breezetts2-vfx-debug-grid';
            for (const r of textRules) {
                const row = document.createElement('div');
                row.className = 'breezetts2-vfx-debug-item';
                const playBtn = document.createElement('button');
                playBtn.type = 'button';
                playBtn.className = 'breezetts2-vfx-debug-play';
                const disp = (r.displayText && r.displayText.trim()) ? r.displayText.trim() : (r.keywords || '文字');
                const firstKw = (r.keywords || '').split(/[、,]/)[0] || '';
                playBtn.title = `${disp}${firstKw ? ` (${firstKw})` : ''}`;
                playBtn.textContent = disp;
                playBtn.onclick = () => {
                    TextVfx.previewRule(r);
                    triggerDebugPreviewDim(pop, 2000);
                };
                row.appendChild(playBtn);
                tvGrid.appendChild(row);
            }
            listBody.appendChild(tvGrid);
        }
        const cats = SceneVfx.listCategories();
        for (const cat of cats) {
            const catItems = items.filter(it => it.category === cat.id);
            if (!catItems.length) continue;
            const catHead = document.createElement('div');
            catHead.className = 'breezetts2-vfx-debug-cat';
            catHead.textContent = cat.label;
            listBody.appendChild(catHead);

            const catGrid = document.createElement('div');
            catGrid.className = 'breezetts2-vfx-debug-grid';
            for (const item of catItems) {
                const row = document.createElement('div');
                row.className = 'breezetts2-vfx-debug-item';

                const playBtn = document.createElement('button');
                playBtn.type = 'button';
                playBtn.className = 'breezetts2-vfx-debug-play';
                playBtn.title = `试播：${item.label}`;
                playBtn.textContent = item.label;
                playBtn.onclick = () => {
                    SceneVfx.previewEffect(item.id, 2000);
                    triggerDebugPreviewDim(pop, 2200);
                };
                row.appendChild(playBtn);

                if (item.mode === 'ambient') {
                    const pinBtn = document.createElement('button');
                    pinBtn.type = 'button';
                    pinBtn.className = `breezetts2-vfx-debug-pin${item.isPinned ? ' is-pinned' : ''}`;
                    pinBtn.title = item.isPinned ? '取消常驻' : '常驻锁定此特效';
                    pinBtn.innerHTML = mvIcon('pin');
                    pinBtn.onclick = () => {
                        SceneVfx.pinEffect(item.id);
                        refreshVfxDebugPopover();
                        triggerDebugPreviewDim(pop, 2200);
                    };
                    row.appendChild(pinBtn);
                }
                catGrid.appendChild(row);
            }
            listBody.appendChild(catGrid);
        }
    }

    function syncVfxDebugFloating() {
        const show = getSettings().sceneVfxDebugFloating === true;
        let wrap = document.getElementById('breezetts2-vfx-debug-wrap');
        if (!show) {
            if (wrap) wrap.remove();
            return;
        }
        if (wrap) {
            refreshVfxDebugPopover();
            return;
        }
        if (!document.body) return;
        wrap = document.createElement('div');
        wrap.id = 'breezetts2-vfx-debug-wrap';

        const pop = document.createElement('div');
        pop.id = 'breezetts2-vfx-debug-pop';
        pop.innerHTML = `
            <div class="breezetts2-vfx-debug-head">
                <span>${mvIcon('sparkle')} 视效调试</span>
                <div class="breezetts2-vfx-debug-head-actions">
                    <button type="button" class="breezetts2-vfx-debug-pin" id="breezetts2-vfx-debug-stop" title="立即停止当前特效" style="opacity:1;">${mvIcon('stop')}</button>
                    <button type="button" class="breezetts2-vfx-debug-pin" id="breezetts2-vfx-debug-close" title="收起调试窗" style="opacity:1;">${mvIcon('close')}</button>
                </div>
            </div>
            <div class="breezetts2-vfx-debug-list"></div>
        `;

        const btn = document.createElement('button');
        btn.id = 'breezetts2-vfx-debug-btn';
        btn.type = 'button';
        btn.title = '点开测试画面特效（支持拖拽位置）';
        btn.innerHTML = `${mvIcon('sparkle')} 视效`;

        let dragging = false;
        let moved = false;
        let startX = 0, startY = 0, startRight = 16, startBottom = 92;

        btn.addEventListener('pointerdown', (e) => {
            dragging = true;
            moved = false;
            startX = e.clientX;
            startY = e.clientY;
            const rect = wrap.getBoundingClientRect();
            startRight = Math.max(8, window.innerWidth - rect.right);
            startBottom = Math.max(8, window.innerHeight - rect.bottom);
            try { btn.setPointerCapture(e.pointerId); } catch (_) {}
        });
        btn.addEventListener('pointermove', (e) => {
            if (!dragging) return;
            const dx = e.clientX - startX;
            const dy = e.clientY - startY;
            if (Math.abs(dx) > 5 || Math.abs(dy) > 5) moved = true;
            if (!moved) return;
            wrap.style.right = `${Math.max(6, Math.min(window.innerWidth - 60, startRight - dx))}px`;
            wrap.style.bottom = `${Math.max(6, Math.min(window.innerHeight - 44, startBottom - dy))}px`;
        });
        btn.addEventListener('pointerup', (e) => {
            if (!dragging) return;
            dragging = false;
            try { btn.releasePointerCapture(e.pointerId); } catch (_) {}
            if (!moved) {
                const isOpen = pop.classList.toggle('is-open');
                if (isOpen) refreshVfxDebugPopover();
            }
        });

        wrap.appendChild(pop);
        wrap.appendChild(btn);
        document.body.appendChild(wrap);

        const stopBtn = pop.querySelector('#breezetts2-vfx-debug-stop');
        if (stopBtn) {
            stopBtn.onclick = () => {
                clearDebugPreviewDim(pop);
                SceneVfx.stopImmediate();
                refreshVfxDebugPopover();
            };
        }
        const closeBtn = pop.querySelector('#breezetts2-vfx-debug-close');
        if (closeBtn) {
            closeBtn.onclick = () => {
                clearDebugPreviewDim(pop);
                pop.classList.remove('is-open');
            };
        }
        refreshVfxDebugPopover();
    }

    let vfxScrollObserver = null;
    let scrollVfxTimer = null;
    function clearScrollVfxTimer() {
        if (scrollVfxTimer) {
            clearTimeout(scrollVfxTimer);
            scrollVfxTimer = null;
        }
    }
    const vfxScrollSeen = new WeakSet();
    const vfxScrollObserved = new WeakSet();
    const vfxScrollTrack = {
        lastTop: null,
        lastTime: 0,
        direction: 'down',
        isFast: false,
        fastCooldownUntil: 0,
        boundEl: null,
        boundWin: false
    };

    function getCurrentChatScrollTop() {
        const chatEl = document.getElementById('chat');
        if (chatEl && chatEl.scrollHeight > chatEl.clientHeight + 4) {
            return chatEl.scrollTop;
        }
        return window.scrollY || document.documentElement?.scrollTop || 0;
    }

    function onVfxChatScroll() {
        const curTop = getCurrentChatScrollTop();
        const now = performance.now();
        if (vfxScrollTrack.lastTop !== null) {
            const delta = curTop - vfxScrollTrack.lastTop;
            const dt = Math.max(8, now - vfxScrollTrack.lastTime);
            if (Math.abs(delta) >= 2) {
                vfxScrollTrack.direction = delta > 0 ? 'down' : 'up';
                const velocity = Math.abs(delta) / dt; // px/ms
                if (velocity > 1.8 || Math.abs(delta) > 380) {
                    vfxScrollTrack.isFast = true;
                    vfxScrollTrack.fastCooldownUntil = now + 450;
                } else if (now >= vfxScrollTrack.fastCooldownUntil) {
                    vfxScrollTrack.isFast = false;
                }
            }
        }
        vfxScrollTrack.lastTop = curTop;
        vfxScrollTrack.lastTime = now;
    }

    function ensureVfxScrollTrackListeners() {
        const chatEl = document.getElementById('chat');
        if (chatEl && vfxScrollTrack.boundEl !== chatEl) {
            if (vfxScrollTrack.boundEl) {
                vfxScrollTrack.boundEl.removeEventListener('scroll', onVfxChatScroll);
            }
            chatEl.addEventListener('scroll', onVfxChatScroll, { passive: true });
            vfxScrollTrack.boundEl = chatEl;
        }
        if (!vfxScrollTrack.boundWin && typeof window !== 'undefined' && window.addEventListener) {
            window.addEventListener('scroll', onVfxChatScroll, { passive: true });
            vfxScrollTrack.boundWin = true;
        }
    }

    function isNormalReadingScroll() {
        const now = performance.now();
        if (vfxScrollTrack.lastTop === null) return false;
        if ((now - vfxScrollTrack.lastTime) > 800) return false;
        if (vfxScrollTrack.direction !== 'down') return false;
        if (vfxScrollTrack.isFast || now < vfxScrollTrack.fastCooldownUntil) return false;
        return true;
    }

    function extractScrollProseWithoutVoiceUI(el) {
        if (!el) return '';
        let out = '';
        const walk = (node) => {
            if (!node) return;
            if (node.nodeType === 3) {
                out += node.nodeValue || '';
                return;
            }
            if (node.nodeType !== 1) return;
            // 不检测插件注入的语音文字/播放按钮控件里的内容，避免与点击语音二次唤醒冲突
            if (node.matches && node.matches('.breezetts2-dialogue, .breezetts2-inline-btn, .breezetts2-inline-kaomoji, .breezetts2-regen-btn, .breezetts2-msg-controls, button')) {
                return;
            }
            for (const child of node.childNodes) walk(child);
        };
        walk(el);
        return out.trim();
    }

    function extractQuotedSegments(text) {
        const segs = [];
        if (!text) return segs;
        const re = /[“"]([^”"\n]+)[”"]/g;
        let m;
        while ((m = re.exec(text)) !== null) {
            const inner = (m[1] || '').trim();
            if (inner) segs.push(inner);
        }
        return segs;
    }

    function observeChatParagraphsForScroll() {
        ensureVfxScrollTrackListeners();
        if (!vfxScrollObserver) return;
        const chatEl = document.getElementById('chat');
        if (!chatEl) return;
        chatEl.querySelectorAll('.mes_text p, .mes_text blockquote, .mes_text li, .mes_text > div:not([class*="breezetts2"])').forEach(p => {
            if (!vfxScrollObserved.has(p)) {
                vfxScrollObserved.add(p);
                vfxScrollObserver.observe(p);
            }
        });
    }

    function syncVfxScrollObserver() {
        const s = getSettings();
        const needObserver = (s.sceneVfxScrollWake === true) || (s.textVfxScrollWake === true);
        if (!needObserver || typeof IntersectionObserver === 'undefined') {
            if (vfxScrollObserver) {
                vfxScrollObserver.disconnect();
                vfxScrollObserver = null;
            }
            return;
        }
        if (!vfxScrollObserver) {
            // 从屏幕底部往上超出 60% 部分（即进入屏幕上方 40% 区域）时触发
            vfxScrollObserver = new IntersectionObserver((entries) => {
                const cur = getSettings();
                const canTrigger = isNormalReadingScroll();
                for (const entry of entries) {
                    const el = entry.target;
                    if (!entry.isIntersecting) {
                        vfxScrollSeen.delete(el);
                        continue;
                    }
                    if (!canTrigger) continue;
                    if (vfxScrollSeen.has(el)) continue;
                    vfxScrollSeen.add(el);

                    const prose = extractScrollProseWithoutVoiceUI(el);
                    if (!prose) continue;

                    if (cur.sceneVfxScrollWake === true && cur.sceneVfxEnabled !== false) {
                        const matched = SceneVfx.playContext({ text: prose, isNarrator: true, stopOnNoMatch: false, strictScrollMatch: true, scrollCooldownMs: 4000 });
                        if (matched) {
                            clearScrollVfxTimer();
                            scrollVfxTimer = setTimeout(() => {
                                scrollVfxTimer = null;
                                SceneVfx.scheduleStop();
                            }, 3000);
                        }
                    }
                    if (cur.textVfxScrollWake === true && cur.textVfxEnabled === true) {
                        const quoted = extractQuotedSegments(prose);
                        if (quoted.length) TextVfx.triggerFromScroll(quoted);
                    }
                }
            }, {
                root: null,
                rootMargin: '0px 0px -60% 0px',
                threshold: 0.01
            });
        }
        ensureVfxScrollTrackListeners();
        observeChatParagraphsForScroll();
    }

    function _mvParaHash(str) {
        let h = 2166136261;
        for (let i = 0; i < str.length; i++) {
            h ^= str.charCodeAt(i);
            h = Math.imul(h, 16777619);
        }
        return (h >>> 0).toString(36);
    }

    function _extractCleanParaText(pEl) {
        const clone = pEl.cloneNode(true);
        clone.querySelectorAll('.mv-para-illus-btn, .breezetts2-voice-icon, .breezetts2-char-badge, .breezetts2-kaomoji-stage, .breezetts2-inline-play, .breezetts2-inline-regen').forEach(el => el.remove());
        return (clone.innerText || clone.textContent || '').replace(/\s+/g, ' ').trim();
    }

    function _injectParagraphIllusButtons(msg, mesText) {
        if (!mesText) return;
        const cfg = getComfyConfig();
        const manualMode = cfg.enabled !== false && cfg.manualParaIllustrate !== false;
        mesText.querySelectorAll('.mv-para-illus-btn').forEach(el => el.remove());

        const cardId = getBaseCardId();
        const mesId = getMessageId(msg) || '0';
        const paraItems = [];
        mesText.querySelectorAll('p').forEach(pEl => {
            if (pEl.closest('.mv-inline-illus-card')) return;
            if (pEl.querySelector('.breezetts2-dialogue, .breezetts2-voice-icon, .breezetts2-char-badge, q')) return;
            const cleanText = _extractCleanParaText(pEl);
            if (cleanText.length < 15 || parseVNLine(cleanText)) return;
            if (manualMode) {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'mv-para-illus-btn';
                btn.title = '为此段生图';
                btn.innerHTML = mvIcon('camera');
                pEl.appendChild(btn);
            }

            const key = `para_${cardId}_${_getIllusChatKey()}_${mesId}_${_mvParaHash(cleanText)}`;
            if (!pEl.nextElementSibling?.classList?.contains('mv-inline-illus-card')) {
                paraItems.push({ pEl, cleanText, key });
            }
        });
        if (paraItems.length) {
            prefetchIllusKeys(paraItems.map(x => x.key)).then(() => {
                const chatKey = _getIllusChatKey();
                paraItems.forEach(({ pEl, cleanText, key }) => {
                    let targetP = pEl;
                    if (!document.body.contains(targetP)) {
                        const expectedHash = _mvParaHash(cleanText);
                        const expectedKey = `para_${cardId}_${chatKey}_${mesId}_${expectedHash}`;
                        targetP = Array.from(mesText.querySelectorAll('p')).find(cand => {
                            if (cand.closest('.mv-inline-illus-card')) return false;
                            return `para_${cardId}_${chatKey}_${mesId}_${_mvParaHash(_extractCleanParaText(cand))}` === expectedKey;
                        }) || null;
                    }
                    if (!targetP || !document.body.contains(targetP) || targetP.nextElementSibling?.classList?.contains('mv-inline-illus-card')) return;
                    getIllusCache(key).then(cached => {
                        const norm = _normalizeIllusRecord(cached);
                        if (norm?.active && _resolveIllusImgSrc(norm.active) && document.body.contains(targetP) && !targetP.nextElementSibling?.classList?.contains('mv-inline-illus-card')) {
                            const cardEl = document.createElement('div');
                            cardEl.className = 'mv-inline-illus-card mv-para-prep-card';
                            cardEl.dataset.illusKey = key;
                            cardEl.dataset.origPrompt = encodeURIComponent(cleanText);
                            cardEl.dataset.char = encodeURIComponent(norm.charName !== undefined ? (norm.charName || '') : (norm.active.targetChar || ''));
                            cardEl.dataset.prompt = encodeURIComponent(norm.editedPrompt !== undefined ? norm.editedPrompt : cleanText);
                            _applyIllusRecordToCardEl(cardEl, norm);
                            const isCollapsed = mvCollapsedIllusKeys.has(key) || (norm.isCollapsed !== false && !mvCollapsedIllusKeys.has(`open:${key}`));
                            if (isCollapsed) {
                                _collapseInlineCard(cardEl, norm);
                            } else {
                                _renderInlineCardImage(cardEl, norm);
                            }
                            targetP.insertAdjacentElement('afterend', cardEl);
                        }
                    });
                });
            });
        }
    }

    async function _openInlineCardEditor(cardEl) {
        if (!cardEl) return;
        const cfg = getComfyConfig();
        const cardId = getCardId();
        const sidecarOrigin = getSettings().ttsServer || 'http://127.0.0.1:7881';
        const key = cardEl.dataset.illusKey || '';
        const wasHasImage = cardEl.classList.contains('has-image');
        const wasCollapsed = cardEl.classList.contains('is-collapsed');

        if (key) {
            await prefetchIllusKeys([key]);
            const norm = _normalizeIllusRecord(await getIllusCache(key));
            if (norm) _applyIllusRecordToCardEl(cardEl, norm);
        }

        const origPrompt = decodeURIComponent(cardEl.dataset.origPrompt || cardEl.dataset.prompt || '');
        if (!cardEl.dataset.origPrompt && origPrompt) cardEl.dataset.origPrompt = encodeURIComponent(origPrompt);
        const curPrompt = decodeURIComponent(cardEl.dataset.editedPrompt || cardEl.dataset.prompt || origPrompt);
        const selCharInit = decodeURIComponent(cardEl.dataset.char || '');
        const initFid = cardEl.dataset.fidelity !== undefined ? parseFloat(cardEl.dataset.fidelity) : Number(cfg.fidelity ?? 0.65);
        const initStr = cardEl.dataset.strength !== undefined ? parseFloat(cardEl.dataset.strength) : Number(cfg.strength ?? 1.0);
        const initSize = cardEl.dataset.sizePreset || cfg.sizePreset || '768x1024';
        const initW = cardEl.dataset.width || cfg.width || 768;
        const initH = cardEl.dataset.height || cfg.height || 1024;
        const initSeedMode = cardEl.dataset.seedMode || cfg.seedMode || 'random';
        const initFixedSeed = cardEl.dataset.fixedSeed || cfg.fixedSeed || 4242;
        const initRepSec = cardEl.dataset.replaceAge !== undefined ? cardEl.dataset.replaceAge === '1' : (cfg.replaceOtherCharAge !== false);
        const initQuant = cardEl.dataset.ageQuantifier !== undefined ? cardEl.dataset.ageQuantifier === '1' : (cfg.ageQuantifier !== false);
        const initQuantFirst = cardEl.dataset.ageQuantFirst !== undefined ? cardEl.dataset.ageQuantFirst === '1' : (cfg.ageQuantifierFirstOnly !== false);
        const initFirstSp = cardEl.dataset.firstSpecies !== undefined ? cardEl.dataset.firstSpecies === '1' : (cfg.firstSpecies !== false);
        const initRepPri = cardEl.dataset.replacePrimary !== undefined ? cardEl.dataset.replacePrimary === '1' : (cfg.replacePrimaryChar !== false);

        const portraits = await _getCachedCardPortraits(cardId);
        const allChars = _getActiveChatCharacters();
        const orderedChars = [];
        const seen = new Set();
        const pushChar = (c) => {
            if (c?.name && !seen.has(c.name)) {
                seen.add(c.name);
                orderedChars.push(c);
            }
        };
        if (selCharInit) pushChar(allChars.find(c => c.name === selCharInit) || { name: selCharInit });
        allChars.forEach(c => { if (c?.name && origPrompt.includes(c.name)) pushChar(c); });
        allChars.forEach(pushChar);

        const avatarsHtml = orderedChars.map(c => {
            const isSel = c.name === selCharInit;
            return `<button type="button" class="mv-para-avatar-opt${isSel ? ' is-selected' : ' is-dimmed'}" data-pchar="${escapeHtmlAttrText(c.name)}" title="${escapeHtmlAttrText(c.name)}">${_renderCharCircleAvatarHtml(c.name, portraits, sidecarOrigin)}<span class="mv-para-av-name">${escapeHtmlAttrText(c.name)}</span></button>`;
        }).join('');

        const sizeOpts = COMFY_SIZE_PRESETS.map(p =>
            `<option value="${p.id}"${p.id === initSize ? ' selected' : ''}>${p.label}</option>`
        ).join('');

        const activeChassisSet = new Set(selCharInit ? getCharChassisTags(cfg, cardId, selCharInit) : []);
        const buildChassisHtml = () => {
            const groups = getChassisGroups(cfg);
            const knownTags = new Set(groups.flatMap(g => g.tags || []));
            const orphanTags = Array.from(activeChassisSet).filter(t => t && !knownTags.has(t));
            const orphanHtml = orphanTags.length ? `
                <details class="mv-chassis-group mv-chassis-group-fold" data-grp-id="__orphan__" open>
                    <summary class="mv-chassis-ghead"><span class="mv-chassis-glabel">已选（未在词库，点一下可移除）</span></summary>
                    <div class="mv-chassis-pills">${orphanTags.map(t => `<button type="button" class="mv-chassis-pill is-on" data-tag="${escapeHtmlAttrText(t)}">${escapeHtmlAttrText(t)}</button>`).join('')}</div>
                </details>
            ` : '';
            return groups.map(g => `
                <details class="mv-chassis-group mv-chassis-group-fold" data-grp-id="${escapeHtmlAttrText(g.id)}">
                    <summary class="mv-chassis-ghead"><span class="mv-chassis-glabel">${escapeHtmlAttrText(g.label)}</span></summary>
                    <div class="mv-chassis-pills">${g.tags.map(t => `<button type="button" class="mv-chassis-pill${activeChassisSet.has(t) ? ' is-on' : ''}" data-tag="${escapeHtmlAttrText(t)}">${escapeHtmlAttrText(t)}</button>`).join('')}</div>
                </details>
            `).join('') + orphanHtml;
        };

        const oldBackdrop = document.getElementById('mv-inline-edit-backdrop');
        if (oldBackdrop) oldBackdrop.remove();
        const edBackdrop = document.createElement('div');
        edBackdrop.id = 'mv-inline-edit-backdrop';
        edBackdrop.className = 'mv-comfy-modal-backdrop';
        edBackdrop.innerHTML = `
            <div class="mv-inline-edit-panel is-modal">
                <div class="mv-edit-head">
                    <span class="mv-edit-title">${mvIcon('sparkle')} 生图编辑</span>
                    <button type="button" class="mv-edit-close-btn" title="关闭编辑">${mvIcon('close')}</button>
                </div>
                <div class="mv-edit-scroll-body">
                    <div class="mv-para-avatar-scroll">
                        <div class="mv-para-avatar-grid">${avatarsHtml || '<span style="font-size:12px;opacity:0.65;">暂无本聊天角色（纯风景/自由生图）</span>'}</div>
                    </div>
                    <div class="mv-para-divider"></div>
                    <div class="mv-para-edit-area">
                        <textarea class="mv-studio-textarea mv-para-prompt-inp" rows="4" placeholder="可手动调整这段生图提示词...">${escapeHtmlAttrText(curPrompt)}</textarea>
                        <div class="mv-para-edit-foot">
                            <button type="button" class="mv-bare-btn mv-para-reset-btn" title="恢复为原段落正文">${mvIcon('refresh')}<span>复原</span></button>
                            <button type="button" class="mv-rect-btn mv-rect-primary mv-para-go-btn">${mvIcon('sparkle')} 生图</button>
                            <span class="mv-para-char-count">${curPrompt.length} 字</span>
                        </div>
                    </div>
                    <div class="mv-ci-age-opts">
                        <label><input type="checkbox" class="mv-ed-rep-sec"${initRepSec ? ' checked' : ''}> 次角色替换</label>
                        <label><input type="checkbox" class="mv-ed-quant"${initQuant ? ' checked' : ''}${initRepSec ? '' : ' disabled'}> 量词</label>
                        <label><input type="checkbox" class="mv-ed-quant-first"${initQuantFirst ? ' checked' : ''}${(initRepSec && initQuant) ? '' : ' disabled'}> 量词首次</label>
                        <label><input type="checkbox" class="mv-ed-first-sp"${initFirstSp ? ' checked' : ''}${initRepSec ? '' : ' disabled'}> 首次种族</label>
                        <label><input type="checkbox" class="mv-ed-rep-pri"${initRepPri ? ' checked' : ''}> 主角色替换</label>
                    </div>
                    <details class="mv-chassis-box mv-ed-advanced-box" style="margin-top:8px;">
                        <summary>高级选项（强度 / 保真度 / 尺寸 / 种子）</summary>
                        <div class="mv-chassis-body">
                            <div class="mv-edit-row-2" style="margin-top:2px;">
                                <div class="mv-edit-cell">
                                    <label>参考强度 <b class="mv-ed-str-val">${initStr.toFixed(2)}</b></label>
                                    <input type="range" class="mv-ed-str" min="0" max="2" step="0.05" value="${initStr}">
                                </div>
                                <div class="mv-edit-cell">
                                    <label>保真度 <b class="mv-ed-fid-val">${initFid.toFixed(2)}</b></label>
                                    <input type="range" class="mv-ed-fid" min="0" max="1" step="0.05" value="${initFid}">
                                </div>
                            </div>
                            <div class="mv-edit-row-2">
                                <div class="mv-edit-cell">
                                    <label>尺寸预设</label>
                                    <select class="mv-studio-select mv-ed-size">${sizeOpts}</select>
                                </div>
                                <div class="mv-edit-cell">
                                    <label>随机种子</label>
                                    <select class="mv-studio-select mv-ed-seed">
                                        <option value="random"${initSeedMode === 'random' ? ' selected' : ''}>每次随机</option>
                                        <option value="lock"${initSeedMode === 'lock' ? ' selected' : ''}>锁定上一个 (${cfg.lastSeed || 4242})</option>
                                        <option value="fixed"${initSeedMode === 'fixed' ? ' selected' : ''}>指定数字</option>
                                    </select>
                                </div>
                            </div>
                            <div class="mv-edit-row-2 mv-ed-custom-dims" style="${initSize === 'custom' ? '' : 'display:none;'}">
                                <div class="mv-edit-cell"><label>宽 (16倍数)</label><input type="number" class="mv-studio-input mv-ed-w" step="16" min="256" max="2048" value="${initW}"></div>
                                <div class="mv-edit-cell"><label>高 (16倍数)</label><input type="number" class="mv-studio-input mv-ed-h" step="16" min="256" max="2048" value="${initH}"></div>
                            </div>
                            <div class="mv-edit-cell mv-ed-fixed-seed-row" style="${initSeedMode === 'fixed' ? '' : 'display:none;'}margin-top:6px;">
                                <label>固定 Seed 数值</label>
                                <input type="number" class="mv-studio-input mv-ed-seednum" value="${initFixedSeed}">
                            </div>
                        </div>
                    </details>
                    <details class="mv-chassis-box mv-ed-style-box" style="margin-top:8px;">
                        <summary>画风库（正文专用 · 不联动生图台）<span class="mv-ed-style-cur">${escapeHtmlAttrText(cfg.inlineStyleCleared ? ' · 无画风' : (cfg.inlineStyleName || cfg.inlineStyleTag || cfg.styleName || cfg.styleTag || ' · 默认'))}</span></summary>
                        <div class="mv-chassis-body">
                            <div style="display:flex;gap:6px;align-items:center;margin-bottom:6px;">
                                <input type="search" class="mv-studio-input mv-ed-style-search" placeholder="搜索画风名称/标签..." style="flex:1;">
                                <button type="button" class="mv-rect-btn mv-rect-ghost mv-ed-style-clear">清除画风</button>
                            </div>
                            <div class="mv-ed-style-list" style="max-height:220px;overflow-y:auto;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;">
                                <span style="font-size:11px;opacity:0.65;grid-column:1/-1;">展开后加载画风列表...</span>
                            </div>
                        </div>
                    </details>
                    <div class="mv-chassis-wrap" style="margin-top:8px;">
                    <details class="mv-chassis-box mv-ed-chassis-box">
                        <summary>角色底盘语料库</summary>
                        <div class="mv-chassis-body">
                            <div class="mv-ed-chassis-groups">${buildChassisHtml()}</div>
                            <div class="mv-chassis-add-row">
                                <input type="text" class="mv-studio-input mv-ed-chassis-new" placeholder="添加自定义底盘词">
                                <button type="button" class="mv-rect-btn mv-rect-ghost mv-ed-chassis-add">+ 添加</button>
                            </div>
                        </div>
                    </details>
                    <div class="mv-chassis-selected-bar mv-ed-chassis-selected">${renderSelectedChassisBarHtml(activeChassisSet)}</div>
                    </div>
                </div>
                <div class="mv-prompt-preview-box mv-ed-preview-box"></div>
            </div>
        `;
        document.body.appendChild(edBackdrop);
        const edRoot = edBackdrop.querySelector('.mv-inline-edit-panel');

        const inp = edRoot.querySelector('.mv-para-prompt-inp');
        const cntEl = edRoot.querySelector('.mv-para-char-count');
        const repSecChk = edRoot.querySelector('.mv-ed-rep-sec');
        const quantChk = edRoot.querySelector('.mv-ed-quant');
        const quantFirstChk = edRoot.querySelector('.mv-ed-quant-first');
        const firstSpChk = edRoot.querySelector('.mv-ed-first-sp');
        const repPriChk = edRoot.querySelector('.mv-ed-rep-pri');
        const strIn = edRoot.querySelector('.mv-ed-str');
        const fidIn = edRoot.querySelector('.mv-ed-fid');
        const sizeSel = edRoot.querySelector('.mv-ed-size');
        const seedSel = edRoot.querySelector('.mv-ed-seed');
        const wIn = edRoot.querySelector('.mv-ed-w');
        const hIn = edRoot.querySelector('.mv-ed-h');
        const seedNumIn = edRoot.querySelector('.mv-ed-seednum');
        const customDimsEl = edRoot.querySelector('.mv-ed-custom-dims');
        const fixedSeedRow = edRoot.querySelector('.mv-ed-fixed-seed-row');
        const pvBox = edRoot.querySelector('.mv-ed-preview-box');
        const chassisGroupsEl = edRoot.querySelector('.mv-ed-chassis-groups');
        const chassisCntEl = edRoot.querySelector('.mv-ed-chassis-cnt');
        const styleBoxEl = edRoot.querySelector('.mv-ed-style-box');
        const styleListEl = edRoot.querySelector('.mv-ed-style-list');
        const styleSearchEl = edRoot.querySelector('.mv-ed-style-search');
        const styleCurEl = edRoot.querySelector('.mv-ed-style-cur');
        let inlineStylesCache = window.__mvInlineStylesCache || null;
        const renderInlineStyleList = () => {
            if (!styleListEl) return;
            if (!inlineStylesCache) {
                styleListEl.innerHTML = '<span style="font-size:11px;opacity:0.65;">正在加载画风库...</span>';
                return;
            }
            const q = (styleSearchEl?.value || '').trim().toLowerCase();
            const list = inlineStylesCache.filter(it => !q || `${it.name} ${it.tags} ${it.category}`.toLowerCase().includes(q)).slice(0, 80);
            const activeSid = cfg.inlineStyleCleared ? '' : (cfg.inlineStyleId || '');
            styleListEl.innerHTML = list.map(it => {
                const on = activeSid && String(activeSid) === String(it.id);
                const thumbSrc = it.thumb_url ? `${sidecarOrigin}${it.thumb_url}` : '';
                const tagText = it.tags || it.prompt || it.name || '';
                return `
                    <div class="mv-style-card${on ? ' is-selected' : ''}" role="button" tabindex="0" data-isid="${escapeHtmlAttrText(it.id)}" title="${escapeHtmlAttrText(tagText)}" style="cursor:pointer;">
                        <div class="mv-style-card-media">
                            ${thumbSrc
                                ? `<img class="mv-style-card-img" src="${escapeHtmlAttrText(thumbSrc)}" alt="${escapeHtmlAttrText(it.name || '')}" loading="lazy">`
                                : `<div class="mv-style-card-noimg">${mvIcon('palette')}</div>`}
                            ${on ? `<span class="mv-style-card-badge">已选</span>` : ''}
                        </div>
                        <div class="mv-style-card-meta">
                            <div class="mv-style-card-name">${escapeHtmlAttrText(it.name || '')}</div>
                            <div class="mv-style-card-tag">${escapeHtmlAttrText(tagText)}</div>
                        </div>
                    </div>
                `;
            }).join('') || '<span style="font-size:11px;opacity:0.65;grid-column:1/-1;">无匹配画风</span>';
            styleListEl.querySelectorAll('[data-isid]').forEach(btn => {
                btn.onclick = (ev) => {
                    ev.stopPropagation();
                    const picked = inlineStylesCache.find(x => String(x.id) === String(btn.dataset.isid));
                    if (!picked) return;
                    cfg.inlineStyleId = String(picked.id || '');
                    cfg.inlineStyleName = picked.name || picked.tags || '';
                    cfg.inlineStyleTag = picked.tags || picked.prompt || picked.name || '';
                    cfg.inlineStyleCleared = false;
                    saveSettings();
                    if (styleCurEl) styleCurEl.textContent = ` · ${cfg.inlineStyleName}`;
                    renderInlineStyleList();
                    updateAll(false);
                };
            });
        };
        styleBoxEl?.addEventListener('toggle', async () => {
            if (!styleBoxEl.open) return;
            if (!inlineStylesCache) {
                try {
                    const res = await fetchStyleCatalog(sidecarOrigin);
                    inlineStylesCache = Array.isArray(res?.items) ? res.items : [];
                    window.__mvInlineStylesCache = inlineStylesCache;
                } catch {
                    inlineStylesCache = [];
                }
            }
            renderInlineStyleList();
        });
        styleSearchEl?.addEventListener('input', renderInlineStyleList);
        edRoot.querySelector('.mv-ed-style-clear')?.addEventListener('click', (ev) => {
            ev.stopPropagation();
            cfg.inlineStyleId = '';
            cfg.inlineStyleName = '';
            cfg.inlineStyleTag = '';
            cfg.inlineStyleCleared = true;
            saveSettings();
            if (styleCurEl) styleCurEl.textContent = ' · 无画风';
            renderInlineStyleList();
            updateAll(false);
        });

        let persistTimer = 0;
        const collectPatch = () => {
            const curCh = decodeURIComponent(cardEl.dataset.char || '');
            const txt = inp?.value ?? '';
            const wVal = alignDim16(wIn?.value || initW, 768);
            const hVal = alignDim16(hIn?.value || initH, 1024);
            return {
                origPrompt,
                editedPrompt: txt,
                charName: curCh,
                strength: parseFloat(strIn?.value ?? initStr),
                fidelity: parseFloat(fidIn?.value ?? initFid),
                sizePreset: sizeSel?.value || initSize,
                width: wVal,
                height: hVal,
                seedMode: seedSel?.value || initSeedMode,
                fixedSeed: parseInt(seedNumIn?.value || initFixedSeed, 10) || 4242,
                replaceSecondary: Boolean(repSecChk?.checked),
                quantifier: Boolean(quantChk?.checked),
                quantifierFirstOnly: Boolean(quantFirstChk?.checked),
                firstSpecies: Boolean(firstSpChk?.checked),
                replacePrimary: Boolean(repPriChk?.checked),
            };
        };
        const syncCardDataset = (patch) => {
            cardEl.dataset.origPrompt = encodeURIComponent(patch.origPrompt);
            cardEl.dataset.editedPrompt = encodeURIComponent(patch.editedPrompt);
            cardEl.dataset.prompt = encodeURIComponent(patch.editedPrompt);
            cardEl.dataset.char = encodeURIComponent(patch.charName || '');
            cardEl.dataset.strength = String(patch.strength);
            cardEl.dataset.fidelity = String(patch.fidelity);
            cardEl.dataset.sizePreset = patch.sizePreset;
            cardEl.dataset.width = String(patch.width);
            cardEl.dataset.height = String(patch.height);
            cardEl.dataset.seedMode = patch.seedMode;
            cardEl.dataset.fixedSeed = String(patch.fixedSeed);
            cardEl.dataset.replaceAge = patch.replaceSecondary ? '1' : '0';
            cardEl.dataset.ageQuantifier = patch.quantifier ? '1' : '0';
            cardEl.dataset.ageQuantFirst = patch.quantifierFirstOnly ? '1' : '0';
            cardEl.dataset.firstSpecies = patch.firstSpecies ? '1' : '0';
            cardEl.dataset.replacePrimary = patch.replacePrimary ? '1' : '0';
        };
        const updateAll = (immediate = false) => {
            const patch = collectPatch();
            syncCardDataset(patch);
            if (cntEl) cntEl.textContent = `${patch.editedPrompt.length} 字`;
            if (pvBox) {
                pvBox.innerHTML = _renderPromptPreviewHtml(cfg, {
                    refChar: patch.charName,
                    chassisTags: Array.from(activeChassisSet),
                    promptText: patch.editedPrompt,
                    replaceAge: patch.replaceSecondary,
                    useQuantifier: patch.quantifier,
                    quantifierFirstOnly: patch.quantifierFirstOnly,
                    firstSpecies: patch.firstSpecies,
                    replacePrimary: patch.replacePrimary,
                });
            }
            if (key) {
                if (immediate) saveIllusEditState(key, patch);
                else {
                    clearTimeout(persistTimer);
                    persistTimer = setTimeout(() => saveIllusEditState(key, collectPatch()), 260);
                }
            }
        };

        const edSelectedEl = edRoot.querySelector('.mv-ed-chassis-selected');
        const refreshEdSelectedBar = () => {
            if (!edSelectedEl) return;
            edSelectedEl.innerHTML = renderSelectedChassisBarHtml(activeChassisSet);
            bindSelectedChassisBarEvents(edSelectedEl, activeChassisSet, () => {
                chassisGroupsEl?.querySelectorAll('.mv-chassis-pill').forEach(b => b.classList.toggle('is-on', activeChassisSet.has(b.dataset.tag || '')));
                refreshEdSelectedBar();
                const curCh = decodeURIComponent(cardEl.dataset.char || '');
                if (curCh) {
                    setCharChassisTags(cfg, cardId, curCh, Array.from(activeChassisSet));
                    saveSettings();
                    window.dispatchEvent(new CustomEvent('mv-chassis-updated', { detail: { cardId, charName: curCh, source: 'inline-editor' } }));
                }
                updateAll();
            });
        };
        const bindChassisPills = () => {
            if (!chassisGroupsEl) return;
            refreshEdSelectedBar();
            chassisGroupsEl.querySelectorAll('.mv-chassis-pill').forEach(btn => {
                btn.onclick = (ev) => {
                    ev.stopPropagation();
                    const tag = btn.dataset.tag || '';
                    if (!tag) return;
                    if (activeChassisSet.has(tag)) activeChassisSet.delete(tag);
                    else activeChassisSet.add(tag);
                    btn.classList.toggle('is-on', activeChassisSet.has(tag));
                    refreshEdSelectedBar();
                    const curCh = decodeURIComponent(cardEl.dataset.char || '');
                    if (curCh) {
                        setCharChassisTags(cfg, cardId, curCh, Array.from(activeChassisSet));
                        saveSettings();
                        window.dispatchEvent(new CustomEvent('mv-chassis-updated', { detail: { cardId, charName: curCh, source: 'inline-editor' } }));
                    }
                    updateAll();
                };
            });
        };
        bindChassisPills();
        edRoot.querySelector('.mv-ed-chassis-add')?.addEventListener('click', (ev) => {
            ev.stopPropagation();
            const cInp = edRoot.querySelector('.mv-ed-chassis-new');
            const val = (cInp?.value || '').trim();
            if (!val) return;
            const groups = getChassisGroups(cfg);
            let customGrp = groups.find(g => g.id === 'custom' || g.label === '自定义词条');
            if (!customGrp) {
                customGrp = { id: 'custom', label: '自定义词条', tags: [] };
                groups.push(customGrp);
            }
            if (!customGrp.tags.includes(val)) customGrp.tags.push(val);
            saveChassisGroups(cfg, groups);
            activeChassisSet.add(val);
            saveSettings();
            if (cInp) cInp.value = '';
            chassisGroupsEl.innerHTML = buildChassisHtml();
            bindChassisPills();
            if (chassisCntEl) chassisCntEl.textContent = activeChassisSet.size ? `· 已选 ${activeChassisSet.size}` : '';
            const curCh = decodeURIComponent(cardEl.dataset.char || '');
            if (curCh) {
                setCharChassisTags(cfg, cardId, curCh, Array.from(activeChassisSet));
                saveSettings();
                window.dispatchEvent(new CustomEvent('mv-chassis-updated', { detail: { cardId, charName: curCh, source: 'inline-editor' } }));
            }
            updateAll();
        });

        updateAll(false);
        inp?.addEventListener('input', () => updateAll(false));
        repSecChk?.addEventListener('change', () => {
            if (quantChk) quantChk.disabled = !repSecChk.checked;
            if (quantFirstChk) quantFirstChk.disabled = !(repSecChk.checked && quantChk?.checked);
            if (firstSpChk) firstSpChk.disabled = !repSecChk.checked;
            cfg.replaceOtherCharAge = repSecChk.checked;
            saveSettings();
            updateAll(true);
        });
        quantChk?.addEventListener('change', () => {
            if (quantFirstChk) quantFirstChk.disabled = !(repSecChk?.checked && quantChk.checked);
            cfg.ageQuantifier = quantChk.checked;
            saveSettings();
            updateAll(true);
        });
        quantFirstChk?.addEventListener('change', () => {
            cfg.ageQuantifierFirstOnly = quantFirstChk.checked;
            saveSettings();
            updateAll(true);
        });
        firstSpChk?.addEventListener('change', () => {
            cfg.firstSpecies = firstSpChk.checked;
            saveSettings();
            updateAll(true);
        });
        repPriChk?.addEventListener('change', () => {
            cfg.replacePrimaryChar = repPriChk.checked;
            saveSettings();
            updateAll(true);
        });
        strIn?.addEventListener('input', () => {
            edRoot.querySelector('.mv-ed-str-val').textContent = parseFloat(strIn.value).toFixed(2);
            updateAll(false);
        });
        fidIn?.addEventListener('input', () => {
            edRoot.querySelector('.mv-ed-fid-val').textContent = parseFloat(fidIn.value).toFixed(2);
            updateAll(false);
        });
        sizeSel?.addEventListener('change', () => {
            if (customDimsEl) customDimsEl.style.display = sizeSel.value === 'custom' ? '' : 'none';
            const preset = COMFY_SIZE_PRESETS.find(p => p.id === sizeSel.value);
            if (preset && preset.id !== 'custom') {
                if (wIn) wIn.value = preset.width;
                if (hIn) hIn.value = preset.height;
            }
            updateAll(true);
        });
        seedSel?.addEventListener('change', () => {
            if (fixedSeedRow) fixedSeedRow.style.display = seedSel.value === 'fixed' ? '' : 'none';
            updateAll(true);
        });
        wIn?.addEventListener('change', () => updateAll(true));
        hIn?.addEventListener('change', () => updateAll(true));
        seedNumIn?.addEventListener('change', () => updateAll(true));

        edRoot.querySelectorAll('.mv-para-avatar-opt').forEach(btn => {
            btn.onclick = (ev) => {
                ev.stopPropagation();
                const picked = btn.dataset.pchar || '';
                const curCh = decodeURIComponent(cardEl.dataset.char || '');
                const nextCh = (curCh === picked) ? '' : picked;
                cardEl.dataset.char = encodeURIComponent(nextCh);
                edRoot.querySelectorAll('.mv-para-avatar-opt').forEach(b => {
                    const on = (b.dataset.pchar || '') === nextCh;
                    b.classList.toggle('is-selected', on);
                    b.classList.toggle('is-dimmed', !on);
                });
                activeChassisSet.clear();
                if (nextCh) getCharChassisTags(cfg, cardId, nextCh).forEach(t => activeChassisSet.add(t));
                chassisGroupsEl.innerHTML = buildChassisHtml();
                bindChassisPills();
                if (chassisCntEl) chassisCntEl.textContent = activeChassisSet.size ? `· 已选 ${activeChassisSet.size}` : '';
                updateAll(true);
            };
        });

        edRoot.querySelector('.mv-para-reset-btn').onclick = (ev) => {
            ev.stopPropagation();
            if (inp) inp.value = origPrompt;
            updateAll(true);
        };
        const closeEditorOverlay = async () => {
            clearTimeout(persistTimer);
            const patch = collectPatch();
            syncCardDataset(patch);
            if (key) await saveIllusEditState(key, patch);
            edBackdrop.remove();
            if (!wasHasImage && !cardEl.classList.contains('has-image')) {
                _renderInlineCardPlaceholder(cardEl);
            }
        };
        edRoot.querySelector('.mv-edit-close-btn').onclick = (ev) => {
            ev.stopPropagation();
            closeEditorOverlay();
        };
        edBackdrop.addEventListener('click', (ev) => {
            if (ev.target === edBackdrop) closeEditorOverlay();
        });
        edRoot.querySelector('.mv-para-go-btn').onclick = async (ev) => {
            ev.stopPropagation();
            clearTimeout(persistTimer);
            const patch = collectPatch();
            syncCardDataset(patch);
            if (key) await saveIllusEditState(key, patch);
            edBackdrop.remove();
            _renderInlineCardPlaceholder(cardEl);
            runInlineCardGeneration(cardEl);
        };
    }

    async function _openParaPrepCard(pEl, msgEl, paraText, preChar = '', preTag = '') {
        const cfg = getComfyConfig();
        const cardId = getCardId();
        const key = `para_${getBaseCardId()}_${_getIllusChatKey()}_${getMessageId(msgEl) || '0'}_${_mvParaHash(paraText)}`;
        let cardEl = pEl.nextElementSibling;
        if (!cardEl || !cardEl.classList?.contains('mv-inline-illus-card')) {
            cardEl = document.createElement('div');
            cardEl.className = 'mv-inline-illus-card mv-para-prep-card';
            pEl.insertAdjacentElement('afterend', cardEl);
        }
        cardEl.dataset.illusKey = key;
        cardEl.dataset.origPrompt = encodeURIComponent(paraText);
        await prefetchIllusKeys([key]);
        const existing = _normalizeIllusRecord(await getIllusCache(key));
        if (existing) _applyIllusRecordToCardEl(cardEl, existing);
        if (!cardEl.dataset.editedPrompt) cardEl.dataset.editedPrompt = encodeURIComponent(paraText);
        if (!cardEl.dataset.prompt) cardEl.dataset.prompt = cardEl.dataset.editedPrompt;
        if (cardEl.dataset.char === undefined) cardEl.dataset.char = encodeURIComponent(preChar || '');
        if (cardEl.dataset.replaceAge === undefined) cardEl.dataset.replaceAge = cfg.replaceOtherCharAge !== false ? '1' : '0';
        if (cardEl.dataset.ageQuantifier === undefined) cardEl.dataset.ageQuantifier = cfg.ageQuantifier !== false ? '1' : '0';
        if (cardEl.dataset.ageQuantFirst === undefined) cardEl.dataset.ageQuantFirst = cfg.ageQuantifierFirstOnly !== false ? '1' : '0';
        if (cardEl.dataset.firstSpecies === undefined) cardEl.dataset.firstSpecies = cfg.firstSpecies !== false ? '1' : '0';
        if (cardEl.dataset.replacePrimary === undefined) cardEl.dataset.replacePrimary = cfg.replacePrimaryChar !== false ? '1' : '0';
        await _getCachedCardPortraits(cardId);
        if (existing?.active && _resolveIllusImgSrc(existing.active)) {
            const isCollapsed = mvCollapsedIllusKeys.has(key) || (existing.isCollapsed !== false && !mvCollapsedIllusKeys.has(`open:${key}`));
            if (isCollapsed) _collapseInlineCard(cardEl, existing);
            else _renderInlineCardImage(cardEl, existing);
            return;
        }
        _renderInlineCardPlaceholder(cardEl);
    }

    function setupInlineDelegation() {
        if (window.__breezetts2InlineDelegated) return;
        window.__breezetts2InlineDelegated = true;
        document.addEventListener('click', async (e) => {
            if (!e.target?.closest?.('.mv-para-ref-popover, .mv-para-illus-btn')) {
                document.querySelectorAll('.mv-para-ref-popover').forEach(el => el.remove());
            }
            const paraBtn = e.target?.closest?.('.mv-para-illus-btn');
            if (paraBtn) {
                e.stopPropagation();
                document.querySelectorAll('.mv-para-ref-popover').forEach(el => el.remove());
                const pEl = paraBtn.closest('p');
                const msgEl = paraBtn.closest('.mes');
                if (!pEl || !msgEl) return;
                const paraText = _extractCleanParaText(pEl);
                if (!paraText) return;
                const knownChars = getMergedCharacterList() || [];
                const hits = knownChars.filter(c => c?.name && paraText.includes(c.name));
                const isAmbiguousSubject = (charName) => {
                    const idx = paraText.indexOf(charName);
                    if (idx < 0) return true;
                    const before = paraText.slice(0, idx);
                    if (/(?:^|[，,。！？!?；;：“"「（\s])(?:他|她|它|对方|那人|少年|少女|男子|女子|青年)/.test(before)) return true;
                    if (/(?:等|向|看|望|对|朝|给|把|被|听|问|跟|和|与|替|帮|叫|让|令|使|离|靠近|抱住|拉住|牵着|望着|看着|盯着|等待|回应)\s*$/.test(before)) return true;
                    return false;
                };
                const autoChar = (hits.length === 1 && !isAmbiguousSubject(hits[0].name)) ? hits[0].name : '';
                const autoTag = autoChar ? hits[0].tag : '';
                await _openParaPrepCard(pEl, msgEl, paraText, autoChar, autoTag);
                return;
            }
            const illusGen = e.target?.closest?.('.mv-inline-illus-gen, .mv-inline-illus-regen');
            if (illusGen) {
                e.stopPropagation();
                const cardEl = illusGen.closest('.mv-inline-illus-card');
                if (cardEl) runInlineCardGeneration(cardEl);
                return;
            }
            const illusTweak = e.target?.closest?.('.mv-inline-illus-tweak');
            if (illusTweak) {
                e.stopPropagation();
                const msgEl = illusTweak.closest('.mes');
                const cardEl = illusTweak.closest('.mv-inline-illus-card');
                if (cardEl) {
                    await _openInlineCardEditor(cardEl);
                } else if (msgEl) {
                    openMsgIllustrateModal(msgEl, null);
                }
                return;
            }
            const illusHistBtn = e.target?.closest?.('.mv-illus-hist-thumb');
            if (illusHistBtn) {
                e.stopPropagation();
                const cardEl = illusHistBtn.closest('.mv-inline-illus-card');
                const hidx = Number(illusHistBtn.dataset.hidx);
                if (cardEl && Number.isFinite(hidx)) {
                    if (typeof cardEl._mvSelectHistory === 'function') {
                        cardEl._mvSelectHistory(hidx, true);
                        return;
                    }
                    const key = cardEl.dataset.illusKey || '';
                    if (key) {
                        const nextRec = await selectIllusHistoryIndex(key, hidx);
                        if (nextRec) _renderInlineCardImage(cardEl, nextRec);
                    } else if (cardEl._mvRecord?.items?.[hidx]) {
                        cardEl._mvRecord.activeIndex = hidx;
                        cardEl._mvRecord.active = cardEl._mvRecord.items[hidx];
                        _renderInlineCardImage(cardEl, cardEl._mvRecord);
                    }
                }
                return;
            }
            const illusDelete = e.target?.closest?.('.mv-inline-illus-delete');
            if (illusDelete) {
                e.stopPropagation();
                const cardEl = illusDelete.closest('.mv-inline-illus-card');
                if (cardEl) {
                    const key = cardEl.dataset.illusKey || '';
                    if (key) {
                        mvCollapsedIllusKeys.delete(key);
                        await deleteIllusCache(key);
                    }
                    if (key.startsWith('para_')) {
                        cardEl.remove();
                    } else {
                        delete cardEl.dataset.collapsed;
                        cardEl.classList.remove('has-image', 'is-collapsed');
                        cardEl._mvPayload = null;
                        _renderInlineCardPlaceholder(cardEl);
                    }
                }
                return;
            }
            const illusCollapse = e.target?.closest?.('.mv-inline-illus-collapse');
            if (illusCollapse) {
                e.stopPropagation();
                const cardEl = illusCollapse.closest('.mv-inline-illus-card');
                if (cardEl) {
                    const key = cardEl.dataset.illusKey || '';
                    if (key) saveIllusEditState(key, { isCollapsed: true });
                    _collapseInlineCard(cardEl);
                }
                return;
            }
            const illusExpand = e.target?.closest?.('.mv-msg-illus-collapsed');
            if (illusExpand) {
                e.stopPropagation();
                const cardEl = illusExpand.closest('.mv-inline-illus-card');
                if (cardEl) {
                    const key = cardEl.dataset.illusKey || '';
                    if (key) {
                        mvCollapsedIllusKeys.delete(key);
                        mvCollapsedIllusKeys.add(`open:${key}`);
                        saveIllusEditState(key, { isCollapsed: false });
                    }
                    delete cardEl.dataset.collapsed;
                    if (_resolveIllusImgSrc(cardEl._mvRecord?.active || cardEl._mvPayload)) {
                        _renderInlineCardImage(cardEl, cardEl._mvRecord || cardEl._mvPayload);
                    } else if (key) {
                        await prefetchIllusKeys([key]);
                        const cached = await getIllusCache(key);
                        const norm = _normalizeIllusRecord(cached);
                        if (_resolveIllusImgSrc(norm?.active)) _renderInlineCardImage(cardEl, norm);
                    }
                }
                return;
            }
            const illusHide = e.target?.closest?.('.mv-inline-illus-hide');
            if (illusHide) {
                e.stopPropagation();
                const cardEl = illusHide.closest('.mv-inline-illus-card');
                if (cardEl) _renderInlineCardPlaceholder(cardEl);
                return;
            }

            const regenBtn = e.target?.closest?.('.breezetts2-inline-regen');
            if (regenBtn) {
                e.stopPropagation();
                if (regenBtn.classList.contains('regenerating')) return;
                await preemptIllusForUserVoice();
                const text = base64ToUtf8(regenBtn.dataset.t || '');
                const voice = regenBtn.dataset.v || '';
                const character = base64ToUtf8(regenBtn.dataset.c || '');
                const voiceTag = regenBtn.dataset.g ? base64ToUtf8(regenBtn.dataset.g) : '';
                const emotion = regenBtn.dataset.e || null;
                const msgEl = regenBtn.closest('.mes');
                regenBtn.classList.add('regenerating');
                try {
                    await playSingleLine(text, voice, character, {
                        msg: msgEl,
                        encT: regenBtn.dataset.t,
                        encC: regenBtn.dataset.c,
                        emotion,
                        scene: regenBtn.dataset.s || null,
                        voiceTag,
                        forceRegen: true,
                    });
                } finally {
                    regenBtn.classList.remove('regenerating');
                }
                return;
            }

            const span = e.target?.closest?.('.breezetts2-dialogue');
            if (!span) return;
            if (Date.now() < _inlineSuppressClickUntil) {
                e.preventDefault();
                e.stopPropagation();
                return;
            }
            if (span.classList.contains('mv-save-blur')) {
                e.preventDefault();
                e.stopPropagation();
                dismissInlineSaveOverlay();
                return;
            }
            e.stopPropagation();
            SceneVfx.resumeAudio();
            const msgEl = span.closest('.mes');
            if (!span.classList.contains('playing')) {
                await preemptIllusForUserVoice();
            }
            if (span.classList.contains('playing')) {
                currentPlayback.sessionId = 0;
                if (typeof currentPlayback.stop === 'function') {
                    currentPlayback.stop();
                } else if (currentPlayback.audio) {
                    try {
                        currentPlayback.audio.pause();
                        currentPlayback.audio.onended = null;
                        currentPlayback.audio.onerror = null;
                    } catch (err) { }
                }
                if (currentPlayback.msg) clearPlayingInMessage(currentPlayback.msg);
                if (msgEl) clearPlayingInMessage(msgEl);
                AmbientPlayer.stop();
                attachBottomProgress(null);
                if (typeof TTSPlayerWindow?.updatePlayState === 'function') {
                    TTSPlayerWindow.updatePlayState(false);
                }
                currentPlayback = createPlaybackState();
                return;
            }
            const text = base64ToUtf8(span.dataset.t || '');
            const voice = span.dataset.v || '';
            const character = base64ToUtf8(span.dataset.c || '');
            const voiceTag = span.dataset.g ? base64ToUtf8(span.dataset.g) : '';
            const emotion = span.dataset.e || null;
            playSingleLine(text, voice, character, {
                msg: msgEl,
                encT: span.dataset.t,
                encC: span.dataset.c,
                emotion,
                scene: span.dataset.s || null,
                voiceTag,
            });
        });

        setupInlineLongPressSave();
    }

    // ==================== 正文长按保存单条音频（三端适配） ====================
    let _inlineSuppressClickUntil = 0;
    let _inlineSaveOverlayEl = null;
    let _inlineSaveActiveSpan = null;
    let _inlineSaveBusy = false;
    let _inlineSaveOpenToken = 0;

    function buildSavedAudioFilename(character, text, blob, suffix = '') {
        const safeChar = String(character || '角色').replace(/[\\/:*?"<>|\r\n\t]+/g, '').trim().slice(0, 12) || '角色';
        const safeText = String(text || '语音').replace(/[\\/:*?"<>|\r\n\t\s]+/g, '').slice(0, 14) || '语音';
        const mime = String(blob?.type || '').toLowerCase();
        const ext = mime.includes('mpeg') || mime.includes('mp3') ? 'mp3'
            : mime.includes('ogg') ? 'ogg'
                : 'wav';
        const stamp = String(Date.now()).slice(-6);
        const tag = suffix ? `_${suffix}` : '';
        return `${safeChar}_${safeText}${tag}_${stamp}.${ext}`;
    }

    function _triggerAnchorDownload(href, filename) {
        const a = document.createElement('a');
        a.href = href;
        a.download = filename;
        a.rel = 'noopener';
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { try { a.remove(); } catch { } }, 1500);
    }

    function _blobToDataUrl(blob) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = reject;
            reader.readAsDataURL(blob);
        });
    }

    function _getTauriGlobal() {
        const candidates = [window];
        try { if (window.parent && window.parent !== window) candidates.push(window.parent); } catch { }
        try { if (window.top && window.top !== window) candidates.push(window.top); } catch { }
        for (const w of candidates) {
            try {
                if (w && w.__TAURI__) return w.__TAURI__;
            } catch { }
        }
        return null;
    }

    async function saveAudioBlobToDevice(blob, filename) {
        if (!blob) throw new Error('音频数据为空');
        const mime = blob.type || 'audio/wav';
        const isTT = detectTauriTavern();
        const ua = String(navigator?.userAgent || '');
        const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
        const isIOS = /iPhone|iPad|iPod/i.test(ua);

        const tryNativeShare = async () => {
            if (typeof navigator === 'undefined' || typeof navigator.share !== 'function' || typeof File === 'undefined') {
                return false;
            }
            const file = new File([blob], filename, { type: mime });
            if (typeof navigator.canShare === 'function' && !navigator.canShare({ files: [file] })) {
                return false;
            }
            try {
                await navigator.share({ files: [file], title: filename });
                return true;
            } catch (err) {
                if (err && err.name === 'AbortError') return 'cancelled';
                console.warn('[MoonVoice] navigator.share 保存失败，尝试降级:', err);
                return false;
            }
        };

        // 1. TT酒馆（TauriTavern）
        if (isTT) {
            // 梯队 1：探测 Tauri 原生保存接口
            try {
                const tauri = _getTauriGlobal();
                const saveDialog = tauri?.dialog?.save;
                const writeBin = tauri?.fs?.writeBinaryFile || tauri?.fs?.writeFile;
                if (typeof saveDialog === 'function' && typeof writeBin === 'function') {
                    const targetPath = await saveDialog({
                        defaultPath: filename,
                        filters: [{ name: 'Audio', extensions: [filename.split('.').pop() || 'wav'] }],
                    });
                    if (!targetPath) return 'cancelled';
                    const bytes = new Uint8Array(await blob.arrayBuffer());
                    await writeBin(targetPath, bytes);
                    return 'saved';
                }
            } catch (err) {
                console.warn('[MoonVoice] Tauri 原生保存不可用，尝试系统分享面板:', err);
            }

            // 梯队 2：Android/iOS WebView 系统原生分享（可存本地文件管理器/发微信）
            const shared = await tryNativeShare();
            if (shared === 'cancelled') return 'cancelled';
            if (shared === true) return 'shared';

            // 梯队 3：Data URL 兜底下载（规避 WebView 吞掉 blob: URL）
            const dataUrl = await _blobToDataUrl(blob);
            _triggerAnchorDownload(dataUrl, filename);
            return 'fallback_download';
        }

        // 2. 普通酒馆移动端（手机浏览器）
        if (isMobile) {
            if (isIOS) {
                const shared = await tryNativeShare();
                if (shared === 'cancelled') return 'cancelled';
                if (shared === true) return 'shared';
            }
            const blobUrl = URL.createObjectURL(blob);
            try {
                _triggerAnchorDownload(blobUrl, filename);
                return 'saved';
            } finally {
                setTimeout(() => { try { URL.revokeObjectURL(blobUrl); } catch { } }, 15000);
            }
        }

        // 3. 电脑端（PC 浏览器 / 桌面端）
        const blobUrl = URL.createObjectURL(blob);
        try {
            _triggerAnchorDownload(blobUrl, filename);
            return 'saved';
        } finally {
            setTimeout(() => { try { URL.revokeObjectURL(blobUrl); } catch { } }, 15000);
        }
    }

    function dismissInlineSaveOverlay() {
        if (_inlineSaveBusy) return;
        _inlineSaveOpenToken++;
        if (_inlineSaveActiveSpan) {
            _inlineSaveActiveSpan.classList.remove('mv-save-blur');
            _inlineSaveActiveSpan = null;
        }
        if (_inlineSaveOverlayEl) {
            _inlineSaveOverlayEl.classList.remove('visible');
        }
    }

    function resolveSceneTracksForSpanWithCatalog(span, catalog) {
        if (!span || !catalog) return [];
        const hasAnyAudio = TRACK_RULES.some(r => Object.keys(catalog[r.id] || {}).length > 0);
        if (!hasAnyAudio) return [];

        const text = base64ToUtf8(span.dataset.t || '').trim();
        const character = base64ToUtf8(span.dataset.c || '').trim();
        const directScene = span.dataset.s || null;
        const msgEl = span.closest('.mes');

        let state = createMixState();
        let lastActions = [];
        let simulated = false;

        if (msgEl && text) {
            try {
                const lines = collectVNLinesFromMessage(msgEl);
                if (Array.isArray(lines) && lines.length > 0) {
                    // 定位本句在同楼层中相同 (data-t, data-c) 的第 nth 次出现，避免重复台词定位偏差
                    const encT = span.dataset.t || '';
                    const encC = span.dataset.c || '';
                    const sameSpans = Array.from(msgEl.querySelectorAll('.breezetts2-dialogue')).filter(el =>
                        (el.dataset.t || '') === encT && (el.dataset.c || '') === encC
                    );
                    const targetNth = Math.max(0, sameSpans.indexOf(span));

                    let targetIdx = -1;
                    let seen = 0;
                    for (let i = 0; i < lines.length; i++) {
                        const l = lines[i];
                        const lText = String(l?.text || '').trim();
                        const lChar = String(l?.character || '').trim();
                        if (lText === text && (!character || lChar === character)) {
                            if (seen === targetNth) { targetIdx = i; break; }
                            seen++;
                        }
                    }
                    if (targetIdx < 0) {
                        targetIdx = lines.findIndex(l => String(l?.text || '').trim() === text);
                    }
                    if (targetIdx >= 0) {
                        for (let i = 0; i <= targetIdx; i++) {
                            const res = planScene(state, lines[i]?.scene || null, catalog);
                            state = res.state;
                            lastActions = res.actions;
                        }
                        simulated = true;
                    }
                }
            } catch (e) {
                console.warn('[MoonVoice] 推演本句同步音效失败，回退单句标签:', e);
            }
        }

        if (!simulated) {
            const res = planScene(createMixState(), directScene, catalog);
            state = res.state;
            lastActions = res.actions;
        }

        const tracks = [];
        for (const r of TRACK_RULES) {
            if (r.kind !== 'ambient') continue;
            const st = state[r.id];
            if (!st || !st.name) continue;
            const url = catalog[r.id]?.[st.name];
            if (!url) continue;
            const effVol = Math.max(0, Math.min(1, AmbientPlayer.getVolume(r.id) * (st.scale ?? 1)));
            if (effVol <= 0.001) continue;
            tracks.push({ kind: 'ambient', track: r.id, name: st.name, url, volume: effVol });
        }
        for (const a of lastActions) {
            if (a.kind !== 'event' || !a.url) continue;
            const effVol = Math.max(0, Math.min(1, AmbientPlayer.getVolume(a.track)));
            if (effVol <= 0.001) continue;
            tracks.push({ kind: 'event', track: a.track, name: a.name, url: a.url, volume: effVol });
        }
        return tracks;
    }

    async function resolveSceneTracksForSpan(span) {
        if (!span) return [];
        const syncCat = AmbientPlayer.getCatalogSync();
        if (syncCat) return resolveSceneTracksForSpanWithCatalog(span, syncCat);
        const catalog = await AmbientPlayer.getCatalog().catch(() => null);
        return resolveSceneTracksForSpanWithCatalog(span, catalog);
    }

    async function mixVoiceWithSceneTracks(voiceBlob, tracks) {
        if (!voiceBlob || !Array.isArray(tracks) || !tracks.length) {
            return { blob: voiceBlob, mixed: false, loadedCount: 0 };
        }
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
        if (!AudioCtx || !OfflineCtx) {
            return { blob: voiceBlob, mixed: false, loadedCount: 0 };
        }

        const decodeCtx = new AudioCtx();
        try {
            const voiceBuf = await decodeCtx.decodeAudioData(await voiceBlob.arrayBuffer());
            const decodedTracks = await Promise.all(tracks.map(async (t) => {
                try {
                    const sfxBlob = await AmbientPlayer.fetchSceneAudioBlob(t.url);
                    if (!sfxBlob) return null;
                    const buf = await decodeCtx.decodeAudioData(await sfxBlob.arrayBuffer());
                    return { ...t, buffer: buf };
                } catch (e) {
                    console.warn(`[MoonVoice] 解码音效失败(${t.name}):`, e);
                    return null;
                }
            }));
            const validTracks = decodedTracks.filter(Boolean);
            if (!validTracks.length) {
                return { blob: voiceBlob, mixed: false, loadedCount: 0 };
            }

            const settings = getSettings();
            const speed = Math.max(0.5, Math.min(2.0, parseFloat(settings.speed || 1.0) || 1.0));
            const voiceVol = Math.max(0, Math.min(1, parseFloat(settings.volume || 1.0) || 1.0));
            const voiceDur = voiceBuf.duration / speed;

            let maxEventDur = 0;
            for (const t of validTracks) {
                if (t.kind === 'event' && t.buffer.duration > maxEventDur) {
                    maxEventDur = t.buffer.duration;
                }
            }
            const totalDur = Math.max(0.1, voiceDur, Math.min(voiceDur + 1.5, maxEventDur));
            const sampleRate = voiceBuf.sampleRate || 24000;
            const outChannels = Math.min(
                2,
                Math.max(voiceBuf.numberOfChannels || 1, ...validTracks.map(t => t.buffer.numberOfChannels || 1))
            );
            const totalFrames = Math.max(1, Math.ceil(totalDur * sampleRate));

            const offlineCtx = new OfflineCtx(outChannels, totalFrames, sampleRate);

            // 轻量软限幅器，防止人声 + 强节奏音效叠加破音削波
            const limiter = offlineCtx.createDynamicsCompressor();
            limiter.threshold.setValueAtTime(-3, 0);
            limiter.knee.setValueAtTime(12, 0);
            limiter.ratio.setValueAtTime(4, 0);
            limiter.attack.setValueAtTime(0.005, 0);
            limiter.release.setValueAtTime(0.12, 0);
            limiter.connect(offlineCtx.destination);

            // 1. 人声轨
            const voiceSrc = offlineCtx.createBufferSource();
            voiceSrc.buffer = voiceBuf;
            voiceSrc.playbackRate.setValueAtTime(speed, 0);
            const voiceGain = offlineCtx.createGain();
            voiceGain.gain.setValueAtTime(voiceVol, 0);
            voiceSrc.connect(voiceGain);
            voiceGain.connect(limiter);
            voiceSrc.start(0);

            // 2. 同步激活的循环轨 & 事件轨
            const fadeInDur = Math.min(0.25, totalDur * 0.25);
            const fadeOutDur = Math.min(0.6, totalDur * 0.35);

            for (const t of validTracks) {
                const src = offlineCtx.createBufferSource();
                src.buffer = t.buffer;
                const gain = offlineCtx.createGain();
                if (t.kind === 'ambient') {
                    src.loop = true;
                    gain.gain.setValueAtTime(0.0001, 0);
                    gain.gain.linearRampToValueAtTime(t.volume, fadeInDur);
                    const fadeOutStart = Math.max(fadeInDur, totalDur - fadeOutDur);
                    gain.gain.setValueAtTime(t.volume, fadeOutStart);
                    gain.gain.linearRampToValueAtTime(0.0001, totalDur);
                    src.connect(gain);
                    gain.connect(limiter);
                    src.start(0);
                    src.stop(totalDur);
                } else {
                    src.loop = false;
                    gain.gain.setValueAtTime(t.volume, 0);
                    if (t.buffer.duration > totalDur) {
                        const tailStart = Math.max(0, totalDur - 0.25);
                        gain.gain.setValueAtTime(t.volume, tailStart);
                        gain.gain.linearRampToValueAtTime(0.0001, totalDur);
                    }
                    src.connect(gain);
                    gain.connect(limiter);
                    src.start(0);
                }
            }

            const rendered = await offlineCtx.startRendering();
            const mixedBlob = audioBufferToWav(rendered);
            return { blob: mixedBlob, mixed: true, loadedCount: validTracks.length };
        } finally {
            try { await decodeCtx.close(); } catch { /* 忽略 */ }
        }
    }

    function _ensureInlineSaveOverlay() {
        if (_inlineSaveOverlayEl && _inlineSaveOverlayEl.isConnected) return _inlineSaveOverlayEl;
        const el = document.createElement('div');
        el.id = 'mv-inline-save-overlay';
        el.className = 'mv-inline-save-overlay';
        el.innerHTML = `<div class="mv-inline-save-pill">
            <button type="button" class="mv-inline-save-btn" data-mode="voice">
                <span class="mv-inline-save-label">人声</span>
            </button>
            <span class="mv-inline-save-divider mv-inline-save-divider-mix" aria-hidden="true"></span>
            <button type="button" class="mv-inline-save-btn mv-inline-save-btn-mix" data-mode="mixed">
                <span class="mv-inline-save-label">人声+音效</span>
            </button>
            <span class="mv-inline-save-divider" aria-hidden="true"></span>
            <button type="button" class="mv-inline-save-btn mv-inline-save-btn-edit" data-mode="edit">
                <span class="mv-inline-save-label">编辑</span>
            </button>
        </div>`;
        document.body.appendChild(el);
        _inlineSaveOverlayEl = el;
        return el;
    }

    function _positionInlineSaveOverlay(span, overlay) {
        if (!span || !overlay) return;
        const spanRect = span.getBoundingClientRect();
        if (!spanRect || (spanRect.width === 0 && spanRect.height === 0)) return;

        // 合并前置角色名标志与紧邻重生成按钮的水平范围，确保弹出位置以整条语音视觉区域居中，不再偏右或乱跳
        let left = spanRect.left;
        let right = spanRect.right;
        const prevEl = span.previousElementSibling;
        if (prevEl && prevEl.classList.contains('breezetts2-char-badge')) {
            const bRect = prevEl.getBoundingClientRect();
            if (bRect.width > 0 && bRect.height > 0) {
                left = Math.min(left, bRect.left);
                right = Math.max(right, bRect.right);
            }
        }
        const nextEl = span.nextElementSibling;
        if (nextEl && nextEl.classList.contains('breezetts2-inline-regen')) {
            const rRect = nextEl.getBoundingClientRect();
            if (rRect.width > 0 && rRect.height > 0) {
                right = Math.max(right, rRect.right);
            }
        }

        const vw = window.innerWidth || document.documentElement.clientWidth || 360;
        const vh = window.innerHeight || document.documentElement.clientHeight || 640;
        const measuredW = overlay.getBoundingClientRect().width || overlay.offsetWidth || 120;
        const measuredH = overlay.getBoundingClientRect().height || overlay.offsetHeight || 34;
        let cx = (left + right) / 2;
        let cy = spanRect.top + spanRect.height / 2;
        cx = Math.max(measuredW / 2 + 12, Math.min(vw - measuredW / 2 - 12, cx));
        cy = Math.max(measuredH / 2 + 12, Math.min(vh - measuredH / 2 - 12, cy));
        overlay.style.left = `${Math.round(cx)}px`;
        overlay.style.top = `${Math.round(cy)}px`;
        const accent = span.style.getPropertyValue('--breezetts2-inline-accent');
        if (accent) overlay.style.setProperty('--mv-save-accent', accent);
        else overlay.style.removeProperty('--mv-save-accent');
    }

    async function _resolveCachedBlobForSpan(span) {
        const text = base64ToUtf8(span.dataset.t || '');
        const character = base64ToUtf8(span.dataset.c || '');
        const voiceTag = span.dataset.g ? base64ToUtf8(span.dataset.g) : '';
        const emotion = span.dataset.e || null;
        const msgEl = span.closest('.mes');
        const mesId = msgEl ? getMessageId(msgEl) : null;
        const liveVoice = resolveLiveVoiceForCharacter(character, span.dataset.v || '', voiceTag);

        if (mesId && Array.isArray(audioCache[mesId])) {
            const cleanText = text.trim();
            const hit = audioCache[mesId].find(r =>
                r && r.text === cleanText && r.blobUrl && (!r.voice || ensureWavSuffix(r.voice) === liveVoice)
            );
            if (hit) {
                try {
                    const resp = await fetch(hit.blobUrl);
                    if (resp.ok) {
                        const blob = await resp.blob();
                        if (blob && blob.size > 0) return { blob, text, character, voice: liveVoice, emotion, msgEl, mesId };
                    }
                } catch { /* 回退 IndexedDB */ }
            }
        }

        const rec = await ensureAudioRecord({
            text,
            character,
            voice: liveVoice,
            allowFetch: false,
            emotion,
            forceRegen: false,
            priority: 'high',
            mesId,
        });
        return {
            blob: rec?.blob || null,
            text,
            character,
            voice: liveVoice,
            emotion,
            msgEl,
            mesId,
        };
    }

    async function _applyInlineDialogueEdit(span, rawNewText, { regenerate = false } = {}) {
        if (!span || !span.isConnected) return false;
        const newText = String(rawNewText || '').replace(/[\r\n]+/g, ' ').trim();
        if (!newText) {
            if (window.toastr) window.toastr.warning('台词内容不能为空');
            return false;
        }
        const oldEncT = span.dataset.t || '';
        const encC = span.dataset.c || '';
        const oldText = base64ToUtf8(oldEncT);
        const character = base64ToUtf8(encC);
        const voiceTag = span.dataset.g ? base64ToUtf8(span.dataset.g) : '';
        const emotion = span.dataset.e || null;
        const scene = span.dataset.s || null;
        const msgEl = span.closest('.mes');
        const mesId = msgEl ? getMessageId(msgEl) : null;
        const liveVoice = resolveLiveVoiceForCharacter(character, span.dataset.v || '', voiceTag);

        // 定位该句在同楼层相同 (data-t, data-c) 中的第 nth 次出现
        const sameSpans = msgEl
            ? Array.from(msgEl.querySelectorAll('.breezetts2-dialogue')).filter(el =>
                (el.dataset.t || '') === oldEncT && (el.dataset.c || '') === encC
            )
            : [span];
        const targetNth = Math.max(0, sameSpans.indexOf(span));

        // 1. 同步修改酒馆底层消息 chat[mesId].mes 并持久化保存
        const ctx = getContext();
        const chatItem = (mesId != null && ctx?.chat) ? ctx.chat[parseInt(mesId, 10)] : null;
        if (chatItem && typeof chatItem.mes === 'string' && newText !== oldText) {
            const lineBreak = chatItem.mes.includes('\r\n') ? '\r\n' : '\n';
            const rawLines = chatItem.mes.split(/\r?\n/);
            let replaced = false;
            let seen = 0;

            for (let i = 0; i < rawLines.length; i++) {
                const parsed = parseVNLine(rawLines[i]);
                if (!parsed) continue;
                const matchText = String(parsed.dialogue || '').trim() === oldText.trim();
                const matchChar = !character || String(parsed.character || '').trim() === character.trim();
                if (matchText && matchChar) {
                    if (seen === targetNth) {
                        const oldDlg = parsed.dialogue;
                        const idxInLine = rawLines[i].lastIndexOf(oldDlg);
                        if (idxInLine >= 0) {
                            rawLines[i] = rawLines[i].slice(0, idxInLine) + newText + rawLines[i].slice(idxInLine + oldDlg.length);
                            replaced = true;
                        }
                        break;
                    }
                    seen++;
                }
            }

            if (!replaced && oldText) {
                let occ = 0;
                const escOld = oldText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                const re = new RegExp(escOld, 'g');
                chatItem.mes = chatItem.mes.replace(re, (m) => {
                    if (occ++ === targetNth) {
                        replaced = true;
                        return newText;
                    }
                    return m;
                });
            } else if (replaced) {
                chatItem.mes = rawLines.join(lineBreak);
            }

            if (replaced) {
                try {
                    if (typeof ctx.saveChatConditional === 'function') await ctx.saveChatConditional();
                    else if (typeof ctx.saveChat === 'function') await ctx.saveChat();
                } catch (e) {
                    console.warn('[MoonVoice] 保存修改后的聊天消息失败:', e);
                }
            }
        }

        // 2. 同步更新当前正文 DOM（保留外层引号与全部样式/事件绑定）
        const newEncT = utf8ToBase64(newText);
        span.dataset.t = newEncT;

        const innerEl = span.querySelector('.breezetts2-dialogue-inner');
        if (innerEl) {
            const curRaw = innerEl.textContent || '';
            const quotePair = curRaw.match(/^([“"「『])([\s\S]*)([”"」』])$/);
            if (quotePair) {
                innerEl.textContent = `${quotePair[1]}${newText}${quotePair[3]}`;
            } else if (oldText && curRaw.includes(oldText)) {
                innerEl.textContent = curRaw.replace(oldText, newText);
            } else {
                innerEl.textContent = newText;
            }
        }

        const prevBadge = span.previousElementSibling;
        if (prevBadge && prevBadge.classList.contains('breezetts2-char-badge') && prevBadge.dataset.t === oldEncT) {
            prevBadge.dataset.t = newEncT;
        }
        const regenEl = span.querySelector(`.breezetts2-inline-regen[data-t="${oldEncT}"]`)
            || (span.nextElementSibling?.classList?.contains('breezetts2-inline-regen') ? span.nextElementSibling : null);
        if (regenEl && regenEl.dataset.t === oldEncT) {
            regenEl.dataset.t = newEncT;
            if (newText !== oldText) regenEl.classList.remove('ready');
        }

        // 3. 清理内存缓存中旧台词条目，避免播到旧语音
        if (mesId != null && Array.isArray(audioCache[mesId]) && newText !== oldText) {
            const cleanOld = oldText.trim();
            for (let i = audioCache[mesId].length - 1; i >= 0; i--) {
                const item = audioCache[mesId][i];
                if (item && String(item.text || '').trim() === cleanOld && (!character || String(item.character || '').trim() === character)) {
                    if (item.blobUrl) {
                        try { URL.revokeObjectURL(item.blobUrl); } catch { }
                    }
                    audioCache[mesId].splice(i, 1);
                }
            }
        }

        // 4. 若用户选择“保存并生成”，立即按新台词重新生成并播放
        if (regenerate) {
            await preemptIllusForUserVoice();
            await playSingleLine(newText, liveVoice, character, {
                msg: msgEl,
                encT: newEncT,
                encC,
                emotion,
                scene,
                voiceTag,
                forceRegen: true,
            });
        } else if (window.toastr) {
            window.toastr.success('已修改台词，点击台词可按新内容生成语音');
        }
        return true;
    }

    function _openInlineEditModal(span) {
        if (!span || !span.isConnected) return;
        const oldText = base64ToUtf8(span.dataset.t || '');
        const character = base64ToUtf8(span.dataset.c || '');
        const safeChar = character
            ? character.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            : '';
        const accent = span.style.getPropertyValue('--breezetts2-inline-accent') || '';

        const existing = document.getElementById('mv-voice-edit-bar');
        if (existing) {
            if (typeof existing._mvCleanup === 'function') existing._mvCleanup();
            else existing.remove();
        }

        span.classList.add('mv-edit-focus');
        document.body.classList.add('mv-voice-editing');

        const bar = document.createElement('div');
        bar.id = 'mv-voice-edit-bar';
        bar.className = 'mv-voice-edit-bar';
        if (accent) {
            bar.style.setProperty('--mv-edit-accent', accent);
            bar.style.setProperty('--breezetts2-inline-accent', accent);
        }
        const badgeHtml = safeChar
            ? `<span class="breezetts2-char-badge mv-voice-edit-badge" aria-hidden="true"><span class="mv-voice-edit-badge-text">${safeChar}</span></span>`
            : '';
        bar.innerHTML = `<div class="mv-voice-edit-dock" role="dialog" aria-label="编辑台词">
            <div class="mv-voice-edit-field">
                ${badgeHtml}
                <textarea class="mv-voice-edit-textarea" rows="1" placeholder="输入新的台词内容..."></textarea>
            </div>
            <button type="button" class="mv-voice-edit-confirm" data-act="save">确定</button>
        </div>`;

        document.body.appendChild(bar);
        const ta = bar.querySelector('.mv-voice-edit-textarea');
        const badge = bar.querySelector('.mv-voice-edit-badge');
        const saveBtn = bar.querySelector('[data-act="save"]');
        const vv = window.visualViewport;
        let closed = false;

        const syncBadgeIndent = () => {
            if (!ta || !badge) return;
            const bRect = badge.getBoundingClientRect();
            if (!bRect || bRect.width <= 0) return;
            const mr = parseFloat(getComputedStyle(badge).marginRight) || 0;
            // 留出主题徽标外边距（bubble/scrapbook 含 ::after 小尾巴），其它主题至少留 8px 呼吸距
            const indent = Math.ceil(bRect.width + Math.max(8, mr));
            ta.style.textIndent = `${indent}px`;
        };

        const syncBadgeScroll = () => {
            if (!ta || !badge) return;
            const st = ta.scrollTop || 0;
            badge.style.transform = st > 0 ? `translateY(calc(-50% - ${st}px))` : '';
            const fadeAt = Math.max(10, (badge.offsetHeight || 20) * 0.65);
            badge.style.opacity = st > fadeAt ? '0' : '1';
        };

        const resizeTa = () => {
            if (!ta) return;
            ta.style.height = 'auto';
            const nextH = Math.min(104, Math.max(24, ta.scrollHeight));
            ta.style.height = `${nextH}px`;
            ta.style.overflowY = ta.scrollHeight > 104 ? 'auto' : 'hidden';
            syncBadgeScroll();
        };

        const syncViewport = () => {
            if (closed || !bar.isConnected || !vv) return;
            const kbOffset = Math.max(0, window.innerHeight - (vv.height + vv.offsetTop));
            bar.style.bottom = kbOffset > 40 ? `${Math.round(kbOffset + 8)}px` : '';
            syncBadgeIndent();
            resizeTa();
        };

        const ensureSpanVisible = () => {
            if (closed || !span.isConnected || !bar.isConnected) return;
            const barRect = bar.getBoundingClientRect();
            const spanRect = span.getBoundingClientRect();
            if (spanRect.bottom > barRect.top - 16 || spanRect.top < 16) {
                try { span.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch { }
            }
        };

        const detachListeners = () => {
            document.removeEventListener('keydown', onKeyDown, true);
            document.removeEventListener('pointerdown', onOutsidePointerDown, true);
            if (vv) {
                vv.removeEventListener('resize', syncViewport);
                vv.removeEventListener('scroll', syncViewport);
            }
        };

        const closeBar = () => {
            if (closed) return;
            closed = true;
            detachListeners();
            span.classList.remove('mv-edit-focus');
            document.body.classList.remove('mv-voice-editing');
            bar.classList.remove('visible');
            setTimeout(() => { try { bar.remove(); } catch { } }, 200);
        };

        bar._mvCleanup = () => {
            if (closed) return;
            closed = true;
            detachListeners();
            span.classList.remove('mv-edit-focus');
            document.body.classList.remove('mv-voice-editing');
            try { bar.remove(); } catch { }
        };

        const submit = async (regenerate) => {
            const nextText = ta ? ta.value : '';
            if (!String(nextText || '').replace(/[\r\n]+/g, ' ').trim()) {
                if (window.toastr) window.toastr.warning('台词内容不能为空');
                if (ta) ta.focus();
                return;
            }
            closeBar();
            await _applyInlineDialogueEdit(span, nextText, { regenerate });
        };

        const onKeyDown = (ev) => {
            if (ev.key === 'Escape') {
                ev.preventDefault();
                ev.stopPropagation();
                closeBar();
            } else if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
                ev.preventDefault();
                ev.stopPropagation();
                submit(false);
            }
        };

        const onOutsidePointerDown = (ev) => {
            if (bar.contains(ev.target)) return;
            if (span.contains(ev.target)) {
                _inlineSuppressClickUntil = Date.now() + 300;
            }
            closeBar();
        };

        document.addEventListener('keydown', onKeyDown, true);
        if (vv) {
            vv.addEventListener('resize', syncViewport);
            vv.addEventListener('scroll', syncViewport);
        }
        requestAnimationFrame(() => {
            if (closed) return;
            document.addEventListener('pointerdown', onOutsidePointerDown, true);
        });

        if (ta) {
            ta.value = oldText;
            ta.addEventListener('input', resizeTa);
            ta.addEventListener('scroll', syncBadgeScroll, { passive: true });
            syncBadgeIndent();
            resizeTa();
            requestAnimationFrame(() => {
                if (closed) return;
                syncViewport();
                bar.classList.add('visible');
                syncBadgeIndent();
                resizeTa();
                try { ta.focus({ preventScroll: true }); } catch { ta.focus(); }
                ta.setSelectionRange(ta.value.length, ta.value.length);
                setTimeout(ensureSpanVisible, 260);
            });
            if (document.fonts && typeof document.fonts.ready?.then === 'function') {
                document.fonts.ready.then(() => {
                    if (closed || !bar.isConnected) return;
                    syncBadgeIndent();
                    resizeTa();
                }).catch(() => { });
            }
        } else {
            requestAnimationFrame(() => {
                if (closed) return;
                syncViewport();
                bar.classList.add('visible');
            });
        }

        if (saveBtn) saveBtn.onclick = () => submit(false);
    }

    async function _openInlineSaveOverlay(span) {
        if (!span || !span.isConnected) return;
        const myToken = ++_inlineSaveOpenToken;
        if (_inlineSaveActiveSpan && _inlineSaveActiveSpan !== span) {
            _inlineSaveActiveSpan.classList.remove('mv-save-blur');
        }
        _inlineSaveActiveSpan = span;
        span.classList.add('mv-save-blur');

        const overlay = _ensureInlineSaveOverlay();
        const voiceBtn = overlay.querySelector('.mv-inline-save-btn[data-mode="voice"]');
        const mixBtn = overlay.querySelector('.mv-inline-save-btn[data-mode="mixed"]');
        const editBtn = overlay.querySelector('.mv-inline-save-btn[data-mode="edit"]');
        const voiceLabelEl = voiceBtn?.querySelector('.mv-inline-save-label');
        const mixLabelEl = mixBtn?.querySelector('.mv-inline-save-label');

        const encT = span.dataset.t || '';
        const encC = span.dataset.c || '';

        const cachedPromise = _resolveCachedBlobForSpan(span);
        // 在弹出可见态之前就确定是否存在同步音效（目录已缓存时为同步零耗时，冷启动最多等 150ms），
        // 避免先按窄按钮弹出、再展开双/三按钮导致位置重算跳动
        let resolvedTracks = null;
        const syncCat = AmbientPlayer.getCatalogSync();
        if (syncCat) {
            resolvedTracks = resolveSceneTracksForSpanWithCatalog(span, syncCat);
        } else {
            resolvedTracks = await Promise.race([
                resolveSceneTracksForSpan(span),
                new Promise(r => setTimeout(() => r([]), 150)),
            ]);
        }
        if (myToken !== _inlineSaveOpenToken || _inlineSaveActiveSpan !== span || !span.isConnected) return;

        const hasScene = Array.isArray(resolvedTracks) && resolvedTracks.length > 0;
        overlay.classList.toggle('has-mix', hasScene);
        if (voiceLabelEl) voiceLabelEl.textContent = '人声';
        if (mixLabelEl) mixLabelEl.textContent = '人声+音效';
        if (voiceBtn) voiceBtn.disabled = false;
        if (mixBtn) mixBtn.disabled = false;
        if (editBtn) editBtn.disabled = false;

        // 先在不可见状态下按最终宽度精准定位，再单帧淡入，彻底杜绝水平跳动
        _positionInlineSaveOverlay(span, overlay);
        requestAnimationFrame(() => {
            if (myToken !== _inlineSaveOpenToken || _inlineSaveActiveSpan !== span) return;
            overlay.classList.add('visible');
        });

        const handleSaveClick = async (mode, ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            if (_inlineSaveBusy) return;
            _inlineSaveBusy = true;
            if (voiceBtn) voiceBtn.disabled = true;
            if (mixBtn) mixBtn.disabled = true;
            if (editBtn) editBtn.disabled = true;
            const activeLabel = mode === 'mixed' ? mixLabelEl : voiceLabelEl;

            try {
                const info = await cachedPromise;
                const tracks = resolvedTracks || [];
                let voiceBlob = info?.blob || null;
                if (!voiceBlob) {
                    if (activeLabel) activeLabel.textContent = '生成中...';
                    await preemptIllusForUserVoice();
                    setLineGenerating(info.msgEl, encT, encC, true);
                    try {
                        const rec = await ensureAudioRecord({
                            text: info.text,
                            character: info.character,
                            voice: info.voice,
                            allowFetch: true,
                            emotion: info.emotion,
                            forceRegen: false,
                            priority: 'high',
                            mesId: info.mesId,
                        });
                        if (!rec || !rec.blob) {
                            if (window.toastr) window.toastr.warning('未能生成音频，请检查后端连接');
                            return;
                        }
                        voiceBlob = rec.blob;
                        markLineRegenReady(info.msgEl, encT, encC);
                    } finally {
                        setLineGenerating(info.msgEl, encT, encC, false);
                    }
                }

                let finalBlob = voiceBlob;
                let suffix = '';
                let fallbackOfflineNote = false;

                if (mode === 'mixed' && Array.isArray(tracks) && tracks.length > 0) {
                    if (activeLabel) activeLabel.textContent = '混音中...';
                    const mixRes = await mixVoiceWithSceneTracks(voiceBlob, tracks);
                    if (mixRes && mixRes.mixed && mixRes.blob) {
                        finalBlob = mixRes.blob;
                        suffix = '混音';
                    } else {
                        fallbackOfflineNote = true;
                    }
                }

                if (activeLabel) activeLabel.textContent = '保存中...';
                const filename = buildSavedAudioFilename(info.character, info.text, finalBlob, suffix);
                const result = await saveAudioBlobToDevice(finalBlob, filename);
                if (result === 'saved') {
                    if (window.toastr) {
                        window.toastr.success(fallbackOfflineNote
                            ? `离线无法获取音效，已保存纯人声：${filename}`
                            : `已保存音频：${filename}`);
                    }
                } else if (result === 'shared') {
                    if (window.toastr) {
                        window.toastr.success(fallbackOfflineNote
                            ? '离线无法获取音效，已调起系统面板保存纯人声'
                            : '已调起系统分享/保存面板');
                    }
                } else if (result === 'fallback_download') {
                    if (window.toastr) window.toastr.info(`已尝试保存 ${filename}（若 TT 酒馆拦截下载，请在系统面板或浏览器中保存）`);
                }
            } catch (err) {
                if (!isTtsCancelError(err) && window.toastr) {
                    window.toastr.error('保存音频失败: ' + (err?.message || err));
                }
            } finally {
                _inlineSaveBusy = false;
                if (voiceBtn) voiceBtn.disabled = false;
                if (mixBtn) mixBtn.disabled = false;
                if (editBtn) editBtn.disabled = false;
                dismissInlineSaveOverlay();
            }
        };

        if (voiceBtn) voiceBtn.onclick = (ev) => handleSaveClick('voice', ev);
        if (mixBtn) mixBtn.onclick = (ev) => handleSaveClick('mixed', ev);
        if (editBtn) {
            editBtn.onclick = (ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                if (_inlineSaveBusy) return;
                const targetSpan = span;
                dismissInlineSaveOverlay();
                _openInlineEditModal(targetSpan);
            };
        }
    }

    function setupInlineLongPressSave() {
        const chatEl = document.getElementById('chat') || document.body;
        if (!chatEl || chatEl.dataset.mvLongPressSaveBound === '1') return;
        chatEl.dataset.mvLongPressSaveBound = '1';

        const LONG_PRESS_MS = 480;
        const MOVE_TOLERANCE_PX = 10;
        let timer = null;
        let startX = 0;
        let startY = 0;
        let pressingSpan = null;
        let activePointerId = null;

        const clearPress = () => {
            if (timer) { clearTimeout(timer); timer = null; }
            pressingSpan = null;
            activePointerId = null;
        };

        chatEl.addEventListener('pointerdown', (e) => {
            if (e.pointerType === 'mouse' && e.button !== 0) return;
            if (e.target?.closest?.('.breezetts2-inline-regen')) return;
            const span = e.target?.closest?.('.breezetts2-dialogue');
            if (!span) return;
            clearPress();
            pressingSpan = span;
            activePointerId = e.pointerId;
            startX = e.clientX;
            startY = e.clientY;
            timer = setTimeout(() => {
                const targetSpan = pressingSpan;
                clearPress();
                if (!targetSpan || !targetSpan.isConnected) return;
                _inlineSuppressClickUntil = Date.now() + 500;
                try { if (typeof navigator?.vibrate === 'function') navigator.vibrate(15); } catch { }
                _openInlineSaveOverlay(targetSpan);
            }, LONG_PRESS_MS);
        }, { passive: true });

        chatEl.addEventListener('pointermove', (e) => {
            if (!timer || (activePointerId !== null && e.pointerId !== activePointerId)) return;
            const dx = Math.abs(e.clientX - startX);
            const dy = Math.abs(e.clientY - startY);
            if (dx > MOVE_TOLERANCE_PX || dy > MOVE_TOLERANCE_PX) {
                clearPress();
            }
        }, { passive: true });

        chatEl.addEventListener('pointerup', clearPress, { passive: true });
        chatEl.addEventListener('pointercancel', clearPress, { passive: true });

        // 仅在语音台词 span 上屏蔽系统长按菜单，不影响旁白正常选字复制
        chatEl.addEventListener('contextmenu', (e) => {
            const span = e.target?.closest?.('.breezetts2-dialogue');
            if (!span) return;
            e.preventDefault();
        });

        document.addEventListener('pointerdown', (e) => {
            if (!_inlineSaveActiveSpan || _inlineSaveBusy) return;
            if (_inlineSaveOverlayEl && _inlineSaveOverlayEl.contains(e.target)) return;
            if (_inlineSaveActiveSpan.contains(e.target)) return;
            dismissInlineSaveOverlay();
        }, true);

        window.addEventListener('scroll', () => {
            if (_inlineSaveActiveSpan && !_inlineSaveBusy) dismissInlineSaveOverlay();
        }, true);

        window.addEventListener('resize', () => {
            if (_inlineSaveActiveSpan && _inlineSaveOverlayEl) {
                _positionInlineSaveOverlay(_inlineSaveActiveSpan, _inlineSaveOverlayEl);
            }
        });

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && _inlineSaveActiveSpan) {
                dismissInlineSaveOverlay();
            }
        });
    }

    function init() {
        const loadedSettings = getSettings();
        resolveAudioOutputSettings(loadedSettings);
        applyInlineColorVar();
        startKaomojiRotationLoop();
        setupInlineDelegation();
        LocalRepo.init();
        AmbientPlayer.init();
        syncSceneVfxFromSettings();
        TextVfx.setBeatSource(SceneVfx);
        syncVfxDebugFloating();
        syncVfxScrollObserver();
        migrateTagHidingKey();  // 旧键 sceneTagHiding -> chatTagHiding（一次性）
        syncChatTagHiding();   // 把「隐藏方括号标签」对齐成酒馆正则（用户可能在别处删过它）
        setupEventListeners();
        setInterval(polling, 15000); // 低频兜底：覆盖观察器盲区
        setupMutationObserver();
        polling();
        refreshNpcVoicePool();
        UPDATE_CHECKER.scheduleCheck();//检查更新
        updateAudioPoolStats();
    }

    if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', init); }
    else { init(); }

    window.BreezeTTS = {
        play: function (text, voice, character, context) {
            const ctx = context || {};
            if (ctx.source === 'kanon_frontend') {
                const iframes = document.querySelectorAll('iframe');
                for (const f of iframes) {
                    const msgEl = f.closest('.mes');
                    if (msgEl) { ctx.msg = msgEl; ctx.mesId = getMessageId(msgEl); break; }
                }
            }
            return playSingleLine(text, voice || null, character || '', ctx);
        },
        getSettings: getSettings,
        getVoiceMap: getVoiceMap,
        parseVNLine: parseVNLine,
        getCardId: getCardId,
        SceneVfx: SceneVfx,
        TextVfx: TextVfx,
    };
})();
