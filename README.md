# 黄金庭院工坊

> DSH 本地插件 · 角色资料提炼工作台（Pro 框架的服务端版）· `dsh-golden-courtyard-forge`

[![CI](https://github.com/sandshiro093/dsh-golden-courtyard-forge/actions/workflows/ci.yml/badge.svg)](https://github.com/sandshiro093/dsh-golden-courtyard-forge/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Latest release](https://img.shields.io/github/v/release/sandshiro093/dsh-golden-courtyard-forge)](https://github.com/sandshiro093/dsh-golden-courtyard-forge/releases)

把一份角色资料数据集（如爱莉希雅官方文本）变成可直接使用的角色素材：**识别数据集（散装目录 / 规范目录两种模式）→ 可选整理成规范目录 → 清洗分块 → 四区块提炼（角色信息 / 原作对话语言模式 / 背景故事 / 角色深度设计；三种方式：🧩 分卷全读（推荐 · 默认）/ ⚡ 取样提取（极速）/ 🧱 全量提取（分块，不推荐））→ 可选质量审核 → 导出 4 份分区 Markdown、SillyTavern 世界书 JSON、角色卡 JSON（chara_card_v2）、全量数据 JSON、证据清单 JSON**（可导出到默认目录，也可自选任意文件夹）。v1.8.0 起新增独立的 **⑦ 角色行为蒸馏**：不改动四区块结果，从原作对话提炼「什么情境下会怎样做、怎么说、为什么」的行为约束与角色扮演系统提示词。

界面、API 与数据结构详见 [docs/DETAIL.md](./docs/DETAIL.md)。

## 界面预览

| ④ 运行 · 三种提炼方式 | ⑤ 结果 · 分卷全读覆盖率核对 |
| --- | --- |
| ![运行页三种提炼方式](docs/screenshots/01-run-three-modes.png) | ![分卷全读引用覆盖率](docs/screenshots/02-volume-coverage.png) |
| **⑥ 导出 · 历史导出记录与自定义目录** | **导出文件预览 · 独立浮层窗口** |
| ![导出历史记录](docs/screenshots/04-export-history.png) | ![预览窗口](docs/screenshots/03-preview-window.png) |
| **① 语料 · 打开目录（文件夹浏览器）** | |
| ![数据集文件夹选择器](docs/screenshots/05-dataset-folder-picker.png) | |

## 安装

前置：已安装并运行 DeepSeek Harness（带 Web GUI 的桌面版），且在 DSH 里配置好至少一个可用模型（例如 `deepseek/deepseek-flash`）。本插件是一个 DSH bundle（包名 = `dsh-golden-courtyard-forge`）。

```powershell
# 1. 获取代码：git clone，或在 GitHub 页面 / Releases 下载 ZIP 后解压
git clone https://github.com/sandshiro093/dsh-golden-courtyard-forge.git
```

2. 在 DSH 里安装这个 bundle：让 DSH 的 agent 用 `plugin_manager` 执行 `action: install_bundle, target: "<clone 下来的目录绝对路径>"`；或在终端运行 `dsh plugin install "<目录绝对路径>"`。
3. 生效后：侧栏出现 **黄金庭院工坊**；也可以直接用浏览器打开 http://127.0.0.1:38920/ （默认端口，被占用时自动递增，以界面 / `status` 返回的 `webUrl` 为准）。
4. 不要同时启用旧的 `dsh-elysia-forge`（爱莉希雅工坊）：它默认也占用 38920 端口。

> 本仓库只包含插件代码与文档。你的数据集、语料、提炼结果、导出文件都留在本机工作区的 `courtyard_forge/` 里，不会被提交或上传。

## 三步上手

1. **① 语料**：填数据集目录（或点输入框旁的「📁 打开目录」在内置文件夹浏览器里选——可上一级 / 前往 / 工作目录 / 用户主目录 / 此电脑 / 当前填写路径 / 新建文件夹，选好后填回输入框）→ 用上方滑动开关选识别模式（默认左边「散装目录」）→ 点「扫描识别」。
   - **左边 · 散装目录（默认）**：不用整理。把 json / txt / md / jsonl / csv / html … 丢进一个文件夹就行，插件递归读取整个目录里所有文本文件，列出文件清单后直接「导入到语料库」。根目录 README.md 视为说明，不进入语料。**v1.6.5 起「导入到语料库」始终读取并绑定输入框里选中的目录**：如果当前是「规范目录」识别但所选目录未按规范整理，会自动按「散装目录」导入并把识别模式切过去（toast 会提示，输入框保留所选路径）；不再复制到工作区的 `organized/` 副本。
   - **右边 · 规范目录**：按「数据集整理说明.md」整理的目录——根目录下最多三个分类文件夹 `01_对话` / `02_设定` / `03_其他`（可选）+ `README.md`；也兼容旧版编号目录（`01_game_dialogue` …）。未按规范时点「整理成规范目录」，它把文本文件**复制**归类到独立副本（`courtyard_forge/organized/01_对话|02_设定|03_其他/…`），原始目录一个字节都不动。
   - **数据集整理说明.md**：卡片里有「下载 / 复制 / 新标签打开」，可以直接发给别人或其他模型照着整理。工作区根目录也放了一份。
2. **② 清洗** → ③ 区块（可在界面改四个区块的指令与要点、开关、增删）→ ④ 运行：顶部「提炼对象（角色名）」（默认 `爱莉希雅`；旁边可填「其他称呼（别名）」，或点「🌐 联网联想其他称呼」让模型联网生成候选、手动修改后保存）→ 「🧭 提炼方式（三选一）」单选（默认 🧩 分卷全读）→ 选模型 / 调参数（分块大小、重叠、最大输出、温度、重试、推理强度、是否终审）→ 「✦ 开始提炼（按所选方式）」。**只有属于当前提炼对象与当前对话源的结果才会被默认跳过**：换了角色或数据集后，旧结果（如爱莉希雅时期生成的）会显示为过期结果并自动计入「待提炼」，开始时重新提炼且先把旧结果存入版本历史（v1.6.5）。要手动重跑当前结果请勾「重跑全部启用区块（旧结果自动存版本）」；想直接覆盖已有结果、从第 1 卷重头开始，可点「↻ 重新开始（覆盖已有结果，从头开始）」（v1.6.9，旧结果同样自动存入版本历史）；若全部启用区块都已有当前结果，点「开始提炼」也会直接询问是否重跑全部。如果数据集目录里还没有可分卷全读的 `01_game_dialogue_md`（例如把昔涟的「昔涟_官方文本」规范目录设成数据集），运行页会出现 **「🛠 自动整理成分卷 Markdown」** 按钮；不点它也可以直接开始，分卷全读会先在后台自动整理再接着提炼，原始数据集不会被改动。
3. **⑤ 结果**：逐区块查看、编辑、对比历史版本；**⑥ 导出**：用「导出格式」下拉选择要导出的格式（全部格式 / 仅四个分区 Markdown / 世界书 / 角色卡 / 全量数据 / 证据清单），可在「导出位置」填任意文件夹或点「📁 选择文件夹…」在内置文件夹浏览器里选（可新建文件夹；留空或点「恢复默认」回到 `courtyard_forge/exports/<runId>/`），最后点「导出（按所选格式）」。页面下方的「历史导出记录」按时间倒序列出每一次导出（含旧运行、手动批次、自定义目录导出的记录），每条显示时间、类型、导出编号、文件数、总大小、字数和目录位置；点记录条展开文件明细，**点文件行「预览」会弹出一个独立的预览窗口**（浮在当前视野内，不会跑到页面底部；可拖标题栏移动、双击标题栏复位；点「✕」或按 Esc 关闭；窗口内可「复制全文」「下载」，预览只显示前 20 万字符）；「📁 打开目录」直接用系统文件管理器打开该条记录对应的目录（自定义目录导出的记录打开的就是你选的那个文件夹），「复制路径」可把目录路径拷到剪贴板；「打开导出总目录」打开 `courtyard_forge/exports/`。

## 特点

- **识别两模式**：`detectMode = loose`（散装目录，默认：文件夹里所有文本文件直接可导入）或 `structured`（规范目录：只认 `01_对话` / `02_设定` / `03_其他`、旧版编号目录或 `.courtyard-forge/manifest.json` 作为结构证据；名字随手起的文件夹如「b站视频」不算）。整理只复制不改原件。整理规范全文由 `datasetSpecMarkdown()` 生成，可经 `/api/spec`、`/api/spec.md`、界面「下载 / 复制」或工具 `action="spec"` 取得。
- **Pro 的清洗规则**：去围栏、去脚本/样式、去注释、去行内代码、去重、跳过过短/纯数字片段、排除键名（默认含 guid/uuid/…），每条证据都有 `SRC-xxxxx` 编号和来源路径（JSON/JSONL 记录会带「文件名 | 行号 · 字段路径」）。② 清洗页不再铺开保留片段预览，只显示「本次清洗掉了什么」：按原因（重复 / 过短 / 空值 / 排除字段 / 纯数字 / 代码行）汇总数量，每类最多 3 条截断样例和来源；状态接口也不下发每条记录的完整 `sources` 列表。
- **四区块提炼**（默认启用全部，可改；**默认要点 = 2026-12-27 当前版**，硬编码在 `lib/pro.js` 的 `DEFAULT_BLOCKS`；全新安装与 ③ 区块页「恢复默认区块」得到的都是这一套）：
  - `profile` 角色信息提炼（基础身份 / 外貌辨识 / 能力与资源 / 性格与稳定行为 / 角色核心 / 角色美学 / 喜好、习惯、口癖、语言习惯与小秘密）
  - `dialogue` 原作对话语言模式（按场景类型+情绪状态+对话对象分组采样 → 语言规范 → 语言深度指导 → 最终总结）
  - `story` 背景故事提取（核心身份 → 人生事件 → 外显表现 → 动机信念 → 三观 → 关系 → 本场剧情 + 原文保留）
  - `depth` 角色深度设计（情景聚类 × 外显表现 × 内隐逻辑 × 表现张力 → 互动动态 → 边界反例 → 可执行的 {{char}} 角色指导）
- **长文分层归并**：一段块太大时先分块提炼，再逐层 reduce，最后审计补漏合并成完整区块（沿用 Pro 的 splitLongReductionText / JSON 容错等逻辑）。→ 这就是「🧱 全量提取（分块）」：1,411 块 × 4 区块 + 归并 ≈ 1.13 万次调用，时间与费用极高，**不推荐**。
- **🧩 分卷全读（推荐 · 默认，v1.6.0）**：`POST /api/volume`、工具 `action="volume"`。把 `dataset/01_game_dialogue_md` 的 605 场对话（536,092 字符，含 574 场出现爱莉希雅）按篇切成 **20 卷**（每卷 ≤ 4.8 万字符，不跨文件、不切断单场）→ 每卷一次调用让模型**逐场**写一条以 `[场景 Sxxxx]` 编号开头、摘录原话短引的证据笔记（不是抽样，是每一场都过一遍）→ 系统用正则对照 605 个合法编号统计「**逐场笔记覆盖率**」→ 对没被任何笔记引用的场次自动**漏读补读**（最多 4 轮、最多 35% 场次）→ 全部笔记 1 次**归并成稿** → 再统计「**成稿引用覆盖率**」。每区块最少 20 + 1 = 21 次调用（不含补读）。报告存 `courtyard_forge/volume_report.json`；⑤ 结果页顶部「📊 分卷全读 · 引用覆盖率核对」卡片显示每个区块的：逐场笔记覆盖 n/605 → 补读次数/场次 → 补读后覆盖 → 成稿引用覆盖、仍未覆盖的场景清单、耗时、笔记数/字数、成稿字数。④ 运行页改为三选一单选：🧩 分卷全读（推荐 · 默认）／⚡ 取样提取（极速）／🧱 全量提取（分块，「预计约 1.13 万 次，时间和费用极高，不推荐」）。注意：这是覆盖率核对，不是语义正确性的保证——笔记写了某场编号只代表模型声称处理了那一场。
- **🛠 自动整理可分卷对话 Markdown（v1.6.4）**：分卷全读 / 取样提取只认 `01_game_dialogue_md` 下的场景 Markdown。`POST /api/organize-volume`、工具 `action="organize-volume"` 或 ④ 运行页按钮会把当前数据集自动整理成可分卷格式，输出到 `courtyard_forge/volume_ready/`：7 类来源 → 7 个 `NN_*.md`（每行 `说话人：正文`，保留分组 / 篇名 / 场景边界），设定与其他资料原样复制到 `02_设定` / `03_其他`。**只读原数据、不调用模型、不改原始文件**；不改变当前数据集目录，也不把原始大目录导入语料库。已经手工放好 `01_game_dialogue_md` 的数据集仍直接使用原目录。实测昔涟官方文本：**7 个对话 Markdown / 542 场 / 约 22.75 万字符**，约 1.7 秒完成，可直接切卷并开始分卷全读。
- **🎯 结果来源校验（v1.6.5）**：分卷全读 / 取样提取的结果会记录生成时的提炼对象（角色名）与对话 Markdown 来源（路径 + 文件大小 / 修改时间）。运行页只把「都匹配」的区块算作已有结果；其它结果（旧角色、旧对话源、升级前无来源记录且标题角色不符的旧结果）会列入过期结果并自动重跑。状态里可看到 `state.volume.stale` / `state.fast.stale` 与修正后的 `pending` / `withResult` / `estCalls`。
- **🩺 模型错误可读（v1.6.6）**：模型流没有正文、以错误结束时，任务报错会显示 DSH 的 finish 错误详情（如 `error: AUTH: 401 ...`），不再显示 `[object Object]`；便于区分是端点、密钥、额度还是请求参数等上游问题。
- **🛡 提炼稳定性 / 后台继续运行（v1.6.7）**：分卷全读、取样提取（极速）与分块全量现在会处理模型临时空回复 / 截断：只输出思考、正文为空却以 `max-tokens` 结束时，自动把输出预算 `8000 → 16000 → … → 32000` 翻倍后重试该次调用（不丢弃已完成区块）；正文被截断时丢弃半截正文并用更大预算重试；限流 / 服务器 / 网络等临时错误按「重试次数」指数退避（1.5s → 3s → 6s…）；`AUTH` / `BAD_REQUEST` 等配置错误立即失败；取消立即生效。运行日志会记录「输出预算升级 N」「重试中 / 已恢复」，任务在插件服务端后台执行，切换到其它会话或页面不影响任务；此前「切到后台就失败」对应的是模型 `max-tokens` 空回复被当成致命错误直接中断。
- **🧠 推理强度（思考预算）可设（v1.6.8）**：④ 运行页参数区新增「推理强度（思考预算）」下拉框。默认 `auto` 会看模型声明的推理档位并选**最低档**——支持 `off` 就直接关闭思考，自适应模型选最低非零档，不把输出预算耗在思考上；也可显式选 `off / minimal / low / medium / high / xhigh / max`，不支持的档位自动回退并在日志说明。推理 token 计入输出上限；实际档位会写进启动日志。Agent 工具新增 `reasoningEffort` 参数；`/api/models` 返回每个模型的 `reasoning { efforts, defaultEffort }`。
- **↻ 重新开始（覆盖已有结果，从头开始，v1.6.9）**：④ 运行页「开始提炼」旁新增按钮。点击并确认后，先把全部启用区块的当前结果存入版本历史，再清空当前结果，从第 1 卷重新提炼所有启用区块（不要求先取消，也不跳过已完成区块）；若重新开始后又中途停止，已清空的区块会保持待提炼，下次点「开始提炼」继续未完成的区块。极速提取与分块全量同样支持；接口 / 工具可传 `restart: true`（配 `blocks` 可只重新开始指定区块），预计调用超过 24 次仍需二次确认。
- **⚡ 取样提取（极速，v1.2.0，原「极速直读」）**：`POST /api/fast`、工具 `action="fast"`。每个区块只调用模型 **1 次**：`story` 把 605 场洁净对话（约 54 万字符 ≈ 32 万 tokens）整本直读一次成稿；`dialogue` / `depth` / `profile` 按「篇章 · 分组（往世乐土 13 英桀）/ 对话伙伴」分层抽样（约 55 场 13 万字符 / 45 场 9.7 万字符 / 33 场 6.5 万字符）后一次成稿。不做分块归并、不做终审，引用编号用 `[场景 Sxxxx]`；默认跳过已有结果的区块，勾选「重跑全部启用区块」或传 `blocks` 可强制重跑。实测（2026-12-23 · deepseek/deepseek-flash）：4 个区块全部走极速共 **4 次调用**、总耗时约 **2 分 40 秒**。结果直接写入 `courtyard_forge/runs/<runId>/` 并导出 `exports/<runId>/`；重跑前的旧结果自动留一份版本快照。
- **🎯 提炼对象（角色名，v1.3.0）**：④ 运行页顶部有「提炼对象（角色名）」输入框（默认 `爱莉希雅`，存 `state.targetChar`；接口/工具参数 `targetChar`）。所有区块要点、总指令、特别要求里的 `{{char}}` / `{{charEn}}` 等占位符都会**绑定成这个名字**，并在提示词最前面加入「提炼对象（唯一中心）」约束：只记录该角色本人的设定、经历、语言与行为；其他角色的属性、经历、台词只有在直接说明与该角色的关系 / 对方态度 / 对其影响时才作为证据引用并必须写明归属，不得写成该角色本人的；`dialogue` 只提炼其本人发言（别人的口癖不算）；`depth` 只分析其本人表现；终审 `auditPrompt` 也会复核有没有把别人的信息写成对象的。**极速抽样不再写死爱莉希雅**：`pickFastScenes` 按目标角色重算——`dialogue` 只取该角色有发言的场景，`depth`/`profile` 取其发言或正文提及的场景，对话伙伴奖励也排除目标本人；`/api/state.fast` 新增 `targetChar` 与 `targetMatched`（含说话或提及的场数）。角色名为空或对话 Markdown 里完全没有该角色（如名字写法不一致）时拒绝开始极速提炼并提示。修改角色名后，若导出名 / 世界书关键词仍是默认或跟随旧名，会一并跟随新名。实测（2026-12-23，target=爱莉希雅）：对话 55 场 / 13.0 万字符、深度抽样 45 场 / 9.7 万字符、profile 33 场 / 6.5 万字符（与旧版一致）；换成 `凯文` 时对话抽样 82 场 / 12.6 万字符、profile 28 场 / 6.5 万字符，确认抽样随角色变化。自测：`tools/test_target.mjs`（24 项断言全部 PASS）。
- **质量审核（终审）**：可在设置里开关；开启后在每个区块归并完成后追加一次审计补漏，失败时保留修订前结果。
- **🌐 角色其他称呼 / 别名联想（v1.7.0）**：同一个角色在剧情里可能有不同身份名、化名、昵称（例如昔涟在剧情中的「德谬歌」「迷迷」）。④ 运行页「提炼对象」下新增「其他称呼（别名）」输入框，可手工填写；点 **「🌐 联网联想其他称呼」**（`POST /api/aliases/generate {targetChar}`，需 `x-courtyard-forge: 1` 头）会读取当前对话数据里的疑似称呼线索，再联网检索 **Fandom 社区 wiki**（角色条目 wikitext 中的信息栏字段：真名 / 称号 / 形态 / 种族等，并追查一个相关形态条目；Bing RSS 仅作缺页补充；请求走系统代理，使用 DSH 自带 undici），与模型知识一起生成候选，返回 `{ok, targetChar, aliases, saved:false, model, reasoningEffort, raw, elapsedMs, web:{ok, note, items}, webDebug}`，填入输入框供**手动修改**，点「保存其他称呼」才生效（`POST /api/config {targetChar, targetAliases:[...]}`，也接受别名参数 `aliases`）。别名按提炼对象本名存入 `state.aliasMap[角色名]`（保留 `targetChar` 同时存 `targetAliases`），传 `[]` 可清除。最多 12 个、每个 ≤ 12 字；自动去掉引号、排除与角色名相同的项，并忽略大小写去重。保存后：分卷全读 / 极速提取 / 分块全量的全部提示词（逐场笔记、补读、归并、极速、分块、终审）都会加入「同一角色的其他称呼 / 别名：……与「本名」视为同一角色，统一归属到本名；原文里也可能以 别名 等称呼出现」的约束；`targetStatsFor` / `pickFastScenes` 把别名说话人的台词计入目标角色并统计别名提及，别名场景也会进入分卷全读与极速抽样的目标命中；`/api/state.settings.targetAliases`、`aliasMap`、`/api/state.volume|fast.targetMatched` 会反映。别名不参与 `{{char}}` 占位符替换，只用于扩大剧情命中。实测昔涟：模型给出 12 个候选（含 `迷迷 / Mem / 德谬歌 / Demiurge / PhiLia093` 等）；筛选保存 `德谬歌 / 迷迷 / PhiLia093` 后，命中场景 **233 → 415**（共 542 场）。
- **🧬 角色行为蒸馏（⑦ 蒸馏，v1.8.0）**：角色资料卡回答「她是谁」，行为蒸馏回答「她在具体情境下会怎么做」。左侧新增独立的 **⑦ 蒸馏** 页签，**不会修改 ①–⑥ 的四区块资料提炼结果**。读取当前提炼对象（含已保存的其他称呼 / 别名）在可分卷对话 Markdown 中的场景，按篇切成每卷 ≤ 4.8 万字符（`maxVolumeChars` 可在 6000–200000 调整）→ 每卷 1 次模型调用逐场精读，输出带 `[场景 Sxxxx]` 证据的行为单元（情境 / 会怎样做 / 不会做 / 为什么 / 例外边界）、口吻样例、关系观察与 OOC 风险 → 全部卷笔记 1 次**归并**成「一句话内核 + 价值排序 / 核心动机 / 核心恐惧 / 矛盾张力 / 阶段变化 + S/A/B 三级行为规则（最多 36 条）」→ 可选 **1 次独立审计**（对照证据校正规则、删臆断、补边界）→ 编译成可直接粘贴给角色扮演模型的系统提示词。每卷笔记最多 6 条行为单元，笔记 / 归并 / 审计输出上限 8000 / 16000 / 16000 tokens；模型调用沿用重试、预算升级与推理强度控制（蒸馏可单独指定 provider / model / reasoningEffort，留空则沿用 ④ 运行页模型）。页面支持「✦ 开始全量蒸馏」「试跑第 1 卷」「停止蒸馏」、逐卷进度与实时日志；完成后显示规则数、S/A/B 分布、场景覆盖、引文核验率、核心画像、可折叠规则卡，并可「编辑 JSON」「复制精简 / 完整行为提示词」「导出全部文件」。试跑（`limitVolumes`）只精读前 N 卷，结果带「部分试跑」警告，不会当作全量结论。每次运行自动导出 **8 个文件 + `manifest.json`** 到 `courtyard_forge/distill/exports/<runId>/`：`<角色>_行为约束集.md`、`<角色>_行为约束集.json`、`<角色>_角色扮演系统提示词-完整版.md`、`<角色>_角色扮演系统提示词-精简版.md`、`behavior_units.jsonl`、`evidence.json`、`full.json`、`<角色>_蒸馏报告.md`。接口：`POST /api/distill`、`POST /api/distill/cancel`、`GET /api/distill/result`、`GET /api/distill/prompt?variant=full|core`、`POST /api/distill/config|save|export|reveal`；Agent 工具 `action="distill"` / `"distill-cancel"`（可传 `limitVolumes`、`focus`、`maxVolumeChars`、`auditPass`、`confirm`、`outDir`）。真实试跑（2027-01-02，live 1.8.0，爱莉希雅，`zai/glm-5.4`、推理 `low`，1/20 卷 / 52 场 / 47260 字符）：3/3 次调用（精读 24.9s → 归并 39.5s → 独立审计 30.6s）共 95 秒，得到 17 条规则（S 5 / A 9 / B 3）、6 条行为单元、6 条口吻样例，引文核验 19/20；UI 的结果渲染、编辑 JSON 保存（自动快照）、导出 8 个文件全部通过。
- **导出格式（v1.5.0 起为下拉选择）**：`all`（全部格式：4 份分区 Markdown + 世界书 + 角色卡 + 全量数据 + 证据清单，默认）、`md`（**四个分区各一份独立 `.md`**：`01_<分区标题>_<名称>.md` … `04_<分区标题>_<名称>.md`，不再合并成一个 md）、`worldbook`（SillyTavern 世界书 JSON，43 字段；四个分区为 4 个条目）、`card`（chara_card_v2 + character_book）、`full`（全量数据 JSON）、`evidence`（证据清单 JSON）。`formats` 数组仍可一次传多个（如 `["md","worldbook"]`），后端兼容；界面下拉选「四个分区 Markdown」只生成 4 份 md。
- **可选导出位置（v1.5.0）**：⑥ 导出页「导出位置」输入框 `#exDir` 接受绝对路径或相对工作目录的路径；「📁 选择文件夹…」打开内置文件夹浏览器（`GET /api/fs?path=` 列目录、`POST /api/mkdir {parent,name}` 新建文件夹、`✓ 选择此文件夹` 把当前路径填入输入框）；「恢复默认」清空。留空 = 默认 `courtyard_forge/exports/<runId>/`；填了文件夹后导出文件**直接放在该文件夹里**（`manifest.json` 也在其中），不建子目录（若选的是某个 run 目录会覆盖该 run 的旧导出文件）。目标已存在同名文件会覆盖；`outDir` 若指向一个已存在的文件则报错。设置保存于 `state.settings.exportDir`，界面保存 / 导出都会记住；历史记录会标「自定义目录」并按 `outDir` 去重（同一物理目录的重复导出只显示最新一条，`id` 即该目录路径）。API 也可用 `outDir` 参数；工具参数 `outDir` 传空字符串 = 默认位置。相对路径按工作区解析；目录由 `os.homedir()` 等计算（用户主目录、此电脑 = 根盘符列表）。
- **世界书可调**：注入位置 0–7（角色定义前/后、作者注释前/后、@D 深度、@D 示例消息前/后、Outlet）、深度、角色、顺序、主关键词、Outlet 名。
- **版本管理**：保存 / 快照 / 恢复 / 清空前自动快照 / 逐行 diff。
- **历史导出记录（v1.4.0，v1.5.0 扩展）**：⑥ 导出页底部按导出时间倒序展示 `courtyard_forge/exports/` 下所有带 `manifest.json` 的导出目录**以及自定义目录导出留在各 `outDir` 的 `manifest.json`**（不只在本次会话的最近一次；同一目录重复导出按最新一条显示）。每条记录显示导出时间、类型徽章（极速提炼 ／ 分块提炼 ／ 「自定义目录」徽章）、runId、角色名、文件数、总大小、字数、模型路由；展开后显示目录路径（可复制）、格式列表与文件明细（文件名 / 大小 / 字数，可点开预览、下载）。`GET /api/exports` 返回 `{exportHistory, exportsRoot}`；`POST /api/reveal {runId}` 或 `{dir}` 在系统文件管理器中打开对应导出目录（`runId` 为空或 `*` 打开 `exports/` 总目录），由 `spawn('explorer.exe', [dir])` 实现，只允许清单里存在的目录。运行类型与会话信息从 `runs/<runId>/meta.json` 读取（缺失时回退 `status.json` / runId 规则）。
- **文件预览浮层窗口（v1.5.1）**：不再把预览渲染在导出页内容末尾。点击文件行会在 `<body>` 下的 `#pvLayer` 里新建一个独立的 `.pvWin` 固定定位窗口（宽 `min(1040px, 视口宽-32)`、高 `min(820px, 视口高×82%)`，居中，连续打开时按 26px 阶梯偏移）；每个窗口各自请求 `GET /api/output` 并 `textContent` 渲染（最多 20 万字符），各自有「复制全文 / 下载 / ✕」；可拖标题栏移动（限制在视口内，双击标题栏复位居中）；按 Esc 关闭最上层窗口。DOM 节点不依赖主界面 `render()`，所以页面每 1.6 秒的轮询刷新不会把预览窗口刷掉或挤到页面底部。
- **两种界面**：DSH 侧栏面板（内嵌 iframe + 「↗ 在浏览器中打开」）或直接浏览器打开独立端口。

## 数据放在哪里

`<workspaceDir>/courtyard_forge/`

```
organized/        整理成规范目录的副本（01_对话 / 02_设定 / 03_其他 + README.md + .courtyard-forge/manifest.json）
volume_ready/     自动整理成「可分卷全读」的对话 Markdown 目录（01_game_dialogue_md/*.md + 02_设定 / 03_其他 + README.md + .courtyard-forge/volume_manifest.json）
corpus/           导入语料的副本 + corpus_manifest.json
state.json        设置 / 区块 / 清洗与导出选项 / 模型选择
results.json      各区块结果、版本历史、运行历史
runs/<runId>/     每次提炼的 status.json / meta.json / 各区块中间 .md
exports/<runId>/  默认位置导出的文件 + manifest.json（⑥ 导出页「历史导出记录」枚举这里的每个子目录）
（自定义目录导出时，8 个文件 + manifest.json 直接写入你选中的文件夹，同时也会出现在历史导出记录里）
distill/          角色行为蒸馏（v1.8.0）：result.json / evidence.json / last_job.json / runs/<runId>/（raw、notes、merge、audit）/ exports/<runId>/（8 个文件 + manifest.json）/ versions/（手动编辑前快照）
```

`workspaceDir`（工作区根）默认自动探测：优先「已经用过本工坊（有 `courtyard_forge/state.json`）」的 DSH 工作区，其次是放着 `char_info.md` / `dataset` 的工作区，最后取列出的第一个工作区。想固定到某个目录，可以在 DSH profile 的 `cordis.patch.yml` 里覆盖（示例）：

```yaml
- id: golden-courtyard-forge
  name: 'dsh-golden-courtyard-forge'
  config:
    workspaceDir: 'D:\my-workspace'
```

默认数据集目录是 `<workspaceDir>/dataset`。

## Agent 工具

Host 还注册了 `courtyard_forge` 工具，参数 `action`：`status`、`scan`、`organize`、`organize-volume`（把当前数据集自动整理成可分卷全读的对话 Markdown）、`import`、`extract`（分块全量，不推荐）、`fast`（取样提取，极速）、`volume`（分卷全读，推荐默认）、`distill`（角色行为蒸馏）、`distill-cancel`（停止蒸馏）、`export`、`cancel`、`models`、`clear-corpus`、`spec`、`set-mode`（另有 `mode`、`dir`、`formats`、`blocks`、`provider`、`model`、`targetChar`、`auditPass`、`confirm`、`restart`、`autoOrganize`、`outDir`、`focus`、`maxVolumeChars`、`limitVolumes`）。`mode` 为 `loose`（散装目录）或 `structured`（规范目录），给出时同时切换当前识别模式；`spec` 返回整理说明全文；`set-mode` 切换并重新识别；`volume` 走分卷全读（缺少可分卷 Markdown 时会先自动整理再开始；`blocks` 可只跑指定区块，即使已有结果；`confirm` 用于 >24 次调用的确认）；`targetChar` 给出时为本次 `extract` / `fast` / `volume` / `distill` 指定提炼对象（角色名）并保存为当前配置；`export` 的 `formats` 可传 `all` 或五格式任意组合，`outDir` 给出时导出到该文件夹（空字符串 = 默认 `exports/<runId>/`；省略则沿用界面保存的导出位置设置）。`distill` 从原作对话提炼行为约束集与角色扮演提示词，可传 `limitVolumes`（只跑前 N 卷试跑）、`focus`（额外关注点）、`maxVolumeChars`（每卷上限）、`auditPass`（是否独立审计）、`reasoningEffort`、`outDir`；预计调用超过 24 次需 `confirm:true`，完成后自动导出 8 个文件 + `manifest.json`。`distill-cancel` 停止当前蒸馏任务。

## 开发与自测

```bash
node tests/smoke.mjs      # 最小冒烟测试：不需要数据集、DSH 或模型；Node.js >= 20
node tests/distill.test.mjs         # 角色行为蒸馏纯函数：提示词 / 归一化 / 统计 / 编译 / 报告（35 项）
node tests/distill_engine.test.mjs  # 角色行为蒸馏引擎端到端：假模型跑完精读 → 归并 → 审计 → 导出（12 项）
node --check lib/engine.js   # 所有 JS 都是 ES module，可单独做语法检查
```

GitHub Actions（[.github/workflows/ci.yml](.github/workflows/ci.yml)）在每次 push / PR 时运行全部 JS 语法检查、冒烟测试与行为蒸馏的两套测试。完整自测（605 场对话数据集、不调用真实模型的引擎冒烟 / 分卷 / 识别模式 / 角色名测试）放在作者的工作区 `tools/` 下，不在本仓库中（依赖私有数据集）。

版本变更见 [CHANGELOG.md](./CHANGELOG.md)。

## 已知边界

- 模型调用通过 DSH 的 `ctx.llm`，使用你已配置的 provider/密钥；插件不接触 API key。
- `/api/state` 只带清洗统计摘要（`stats.removed` 的原因计数与样例），不再带记录预览和完整 `sources`；全量证据通过导出 `evidence` 获取。`sources` 只在服务端用于分块，提示词里的来源标签对多处重复的片段写成「主来源 等 N 处」。
- `/api/state` 会附带 `detectMode`、`detectModes`、`spec`（整理说明全文，约 2 KB）与 `detection.fileList`（散装目录时列出全部文本文件相对路径，供界面显示「目录内的所有文件」）。
- 极速抽样的「角色匹配」是**精确匹配**：说话人必须与输入的角色名或其已保存的其他称呼（别名）完全一致，正文按这些名字做子串提及计数；默认不自动识别昵称、翻译名或「爱莉」「Elysia」这类写法差异——需要识别时请用 v1.7.0 的「🌐 联网联想其他称呼」，把确认后的别名保存（最多 12 个、每个 ≤ 12 字）。如果本名和别名在语料里都找不到（`targetMatched = 0`），`fast` 会直接报错提示检查写法；`dialogue` 抽样需要该角色（或别名）有台词的场景，如果只会被提及而从不说话，对该区块会报抽样为空并建议改用普通提炼（普通提炼不依赖对话 md，仍会用本名 + 已保存别名做提示词焦点约束）。已核对：`爱莉希雅` 的结果与旧版硬编码版完全一致（55/45/33 场）。
- 旧插件 `dsh-elysia-forge` 与新插件不要同时启用（端口冲突）；本仓库不再包含旧插件的代码或演示数据。
- 角色行为蒸馏只读取可分卷的对话 Markdown（与分卷全读同一来源）；试跑只精读前 N 卷，结果与导出都带「部分试跑」标记（`meta.partial=true`），不能当作全量结论。场景覆盖 / 引文核验是按 `[场景 Sxxxx]` 编号和引文匹配做的自动核对，不代表每条规则的语义都正确；「编辑 JSON」保存会重新归一化并按当前证据重算统计，保存前自动快照旧结果，但不会重新调用模型。蒸馏结果与四区块资料提炼分开存放，互不覆盖。
- 仅在本机 `127.0.0.1` 提供服务；POST 需要 `x-courtyard-forge` 头。

## 许可证

[MIT](LICENSE) © 2026 sandshiro093

## 反馈

Bug 报告与功能建议：[GitHub Issues](https://github.com/sandshiro093/dsh-golden-courtyard-forge/issues)。提问时请带上 DSH 版本、插件版本（`GET /api/ping`）与复现步骤；不要贴出你的 API key、个人数据或完整私密语料。
