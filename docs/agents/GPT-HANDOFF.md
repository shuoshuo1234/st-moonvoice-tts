# MoonVoice 给 GPT 的接手说明

更新时间：2026-12-18

## 项目地址

源码工作区：

```text
C:\Users\shuo\.gemini\antigravity\scratch\st-moonvoice-tts
```

项目是 `shuoshuo1234/st-moonvoice-tts`，当前开发分支是 `dev`。

新窗口先读：

- `AGENTS.md`
- `docs/agents/SESSION-START.md`
- `docs/agents/FEATURE-CODE-MAP-v1.md`
- `docs/agents/project-maintenance-v1.md`

## 当前用户正在验证的问题

图坊 → 生图台的尺寸控件在生成完成后会恢复旧尺寸。

当前源码已经修改了 `studio-ui.js`：

1. 自定义宽高输入时，将 `cfg.sizePreset` 设为 `custom`。
2. 自定义宽高使用 `_saveComfySettings()` 保存，而不是只调用 `_ctx.saveSettings()`。
3. 生图时从保存的 `cfg.sizePreset`、`cfg.width`、`cfg.height` 取尺寸，避免过期 DOM 下拉值覆盖已保存配置。
4. 切换绑定角色时，先清空上一个角色的临时滑块 LoRA 值，再加载新角色的已保存值，避免角色之间串用。

对应代码位置大约在：

- `studio-ui.js:3097`：自定义宽高保存
- `studio-ui.js:3141`：生图尺寸读取
- `studio-ui.js:2953`：绑定角色切换与滑块状态

行号会变化，必须以当前文件中的符号和代码为准。

## 酒馆实际目录

用户确认的酒馆根目录是：

```text
E:\C\SillyTavern-Community-0.1.0-alpha.8-win-x64
```

当前尚未确认 `ST-MoonVoice` 的实际插件子目录，也尚未把工作区改动同步到酒馆。不要猜测路径，也不要声称已经同步。

## 同步步骤

在 PowerShell 中只搜索用户确认的酒馆根目录：

```powershell
Get-ChildItem 'E:\C\SillyTavern-Community-0.1.0-alpha.8-win-x64' -Filter 'studio-ui.js' -Recurse -File | Where-Object { $_.FullName -match 'ST-MoonVoice' } | Select-Object -ExpandProperty FullName
```

找到实际插件文件后，先确认它所在目录确实包含 `index.js`、`manifest.json` 和 `studio-ui.js`，再复制：

```powershell
$source = 'C:\Users\shuo\.gemini\antigravity\scratch\st-moonvoice-tts\studio-ui.js'
$target = '这里替换为上一步找到的酒馆插件 studio-ui.js 完整路径'
Copy-Item $source $target -Force
Get-FileHash $source, $target -Algorithm SHA256
```

只有两份文件的 SHA256 一致，才可以说同步成功。复制后在酒馆页面执行 `Ctrl+F5`，再重新打开图坊测试。

## 验证重点

1. 选择一个预设尺寸，例如 `832×1248`。
2. 点击生成。
3. 生成完成后确认控件仍显示 `832×1248`。
4. 选择“自定义宽高”，输入例如 `896×1152`。
5. 生成完成后确认仍显示 `896×1152`。
6. 切换绑定角色，确认上一个角色的特殊滑块 LoRA 值不会残留。

如果酒馆同步后仍回退，先确认浏览器加载的 `studio-ui.js` 请求 URL 是否就是刚复制的目标文件，再继续改源码。

## 当前工作区状态

本次交接时源码和项目文档仍是未提交改动。不要重置或覆盖这些改动；先查看 `git status` 和 `git diff`。项目维护规则要求 JavaScript 改动后运行兼容 Node 的语法检查，并把浏览器依赖行为放到 SillyTavern 运行时验证。
