# 更新日志

版本号遵循语义化版本（主版本.次版本.修订号）。完整设计与接口说明见 [docs/DETAIL.md](./docs/DETAIL.md) 的「版本」一节。

## 1.8.0 — 2027-01-02

- **新增 ⑦ 角色行为蒸馏（独立于四区块资料提炼）**：左侧新增「⑦ 蒸馏」页签。角色资料卡回答「她是谁」，行为蒸馏回答「她在具体情境下会怎么做、怎么说、为什么」。流程：按篇把当前提炼对象（含已保存的其他称呼 / 别名）相关的对话切成每卷 ≤ 4.8 万字符 → 每卷一次模型调用**逐场精读**，产出带 `[场景 Sxxxx]` 证据的行为单元（情境 / 会怎样做 / 不会做 / 为什么 / 例外边界）、口吻样例、关系观察与 OOC 风险 → 全部笔记一次**归并**成一句话内核、价值排序、核心动机、核心恐惧、矛盾张力、阶段变化与 S / A / B 三级行为规则（最多 36 条）→ 可选的**独立审计**一次调用（对照行为单元与证据校正规则、删臆断、补边界）→ 编译成可直接粘贴给角色扮演模型的系统提示词。蒸馏不改动四区块结果，不调用四区块的提炼流程，也不改数据集原文。
- **模型与参数**：⑦ 蒸馏页可选「模型（留空 = 沿用 ④ 运行页所选模型）」「推理强度」「每卷最多字符数（6000–200000，默认 48000）」「本次侧重（focus，可选）」「独立审计（额外 1 次调用，默认开）」。每卷行为单元上限 6 条；每卷精读 / 归并 / 独立审计的输出预算上限 8000 / 16000 / 16000 tokens；沿用 `callLLMWithRetry` 的预算升级、截断重试与临时错误退避，以及推理强度选择（auto 取最低可用档）。日志与结果 `meta` 记录 provider / model / 实际推理档位 / 调用数 / 耗时 / 别名 / 对话来源 / `partial`。
- **UI（⑦ 蒸馏）**：角色 / 其他称呼 / 匹配场景统计与分卷数；「保存蒸馏参数」「✦ 开始全量蒸馏」「试跑第 1 卷」「停止蒸馏」；任务区有进度条、逐卷状态、实时日志；完成后显示统计（规则数、S/A/B 分布、场景覆盖、引文核验、行为单元、本次精读卷数）、部分试跑警告、一句话内核、核心画像、可折叠行为规则卡、口吻样例 / 关系观察 / 审计备注等；「编辑 JSON」可手改结果并保存（保存前自动快照，按当前证据重算统计）；「复制精简行为提示词」「复制完整行为提示词」「导出全部文件」「打开导出目录」。任务在插件服务端后台运行，页面轮询不会取消任务。
- **导出 8 个文件 + `manifest.json`**（自动写入 `courtyard_forge/distill/exports/<runId>/`，也可在页面改导出目录）：`<角色>_行为约束集.md`、`<角色>_行为约束集.json`、`<角色>_角色扮演系统提示词-完整版.md`、`<角色>_角色扮演系统提示词-精简版.md`、`behavior_units.jsonl`、`evidence.json`、`full.json`、`<角色>_蒸馏报告.md`、`manifest.json`（schema `courtyard.distill.export.v1`，含文件字数 / 字节数）。运行数据位于 `courtyard_forge/distill/`：`result.json`、`evidence.json`、`last_job.json`、`runs/<runId>/`（raw / notes / merge / audit / meta）、`versions/`（手动编辑前快照）、`exports/`。
- **接口 / 工具**：`POST /api/distill`（启动；可传 `provider / model / reasoningEffort / maxVolumeChars / focus / auditPass / limitVolumes / outDir / targetChar / confirm`）、`POST /api/distill/cancel`、`GET /api/distill/result`、`GET /api/distill/prompt?variant=full|core`、`POST /api/distill/config`、`POST /api/distill/save`、`POST /api/distill/export`、`POST /api/distill/reveal`；`GET /api/state.distill` 下发 `available / scenes / totalChars / mdDir / targetChar / targetAliases / targetMatched / volumesCount / volumes / maxVolumeChars / config / route / hasResult / result / job`。Agent 工具新增 `action="distill"`（可传 `focus / maxVolumeChars / limitVolumes / auditPass / confirm / outDir` 等）与 `"distill-cancel"`。预计调用 >24 次（全量 20 卷 + 归并 + 审计 = 22 次，不触发；调高卷数或试跑时按实际卷数）时需 `confirm:true`。
- **代码**：新增 `lib/distill.js`（纯函数：`DISTILL_SCHEMA`、`DISTILL_TUNING`、`normalizeVolumeNote`、`normalizeDistillDraft`、`cleanDistillResult`、`buildDistillVolumePrompt`、`buildDistillMergePrompt`、`buildDistillAuditPrompt`、`distillStats`、`quoteMatchesScene`、`compileDistillRulesMarkdown`、`compileDistillPrompt`、`renderBehaviorUnitsJsonl`、`renderDistillReport` 等）；`lib/engine.js` 集成 `startDistill`、`writeDistillStatus`、`archiveDistillResult`、`buildDistillExportFiles`、`exportDistillArtifacts`、`apiDistill*`、HTTP 路由、state.distill 与工具定义；`app/index.html` 新增 ⑦ 页签，`app/app.js` / `app/app.css` 新增蒸馏视图、轮询、事件与样式。修复了蒸馏提示词中 `${char}` 未插值的字面量问题，并补测试断言。
- **自测**：`tests/distill.test.mjs` **35 passed / 0 failed**（提示词、别名与 target 插值、归一化、统计、编译、报告等纯函数）；`tests/distill_engine.test.mjs` **12 passed / 0 failed**（假模型端到端：逐卷精读 → 归并 → 审计 → 自动导出 8 文件 + manifest、保存手动编辑、prompt API、工具 schema）；`tests/smoke.mjs` 原有 **94 passed / 0 failed** 仍全部通过。CI 新增两套蒸馏测试步骤。
- **真实试跑验证（2027-01-02，live 1.8.0）**：角色爱莉希雅（已保存 12 个别名）、当前 605 场 / 536092 字符对话、`zai/glm-5.4`、推理 `low`、独立审计、只跑第 1 卷（52 场 / 47260 字符）。run `20270102_122711_dst_5157`：3/3 次调用，12:27:11 → 12:28:46 共 95 秒（V01 精读 24.9s 得 6 条行为单元 / 6 条口吻样例 / 6 条关系观察；归并 39.5s 得 17 条规则 S 5 / A 9 / B 3；独立审计 30.6s 采用 17 条规则）。统计：行为单元 6（明示 4 / 推断 2）、引文核验 19/20（95%）、规则证据场景 11、场景覆盖 1.8%（试跑标记 `partial:true`）。无头 Chrome 走完 ⑦ 页签渲染 → 试跑 → 完成结果卡 → 「编辑 JSON」解析 17 条规则 → 保存（自动快照）→ 「导出全部文件」8 个 → manifest 字节校验 0 不符，浏览器无 JS 异常。试跑结果只用于证明链路可用，不能当作全量行为结论。

## 1.7.0 — 2026-12-27

- **角色其他称呼 / 别名联想（同一角色的不同名字不再漏读）**：角色在剧情里可能以不同身份名、化名、昵称出现（如昔涟的「德谬歌」「迷迷」）。④ 运行页「提炼对象」下新增「其他称呼（别名）」输入框（`#fTargetAliases`）、**「🌐 联网联想其他称呼」**（`#bGenAliases`）与「保存其他称呼」（`#bSaveAliases`）。联想由 `POST /api/aliases/generate` 完成：先取当前对话里的疑似称呼线索，再联网检索 Fandom 社区 wiki（MediaWiki API：搜索角色条目 → 抓取 wikitext → 单独抽取「信息栏字段」中的真名 / 称号 / 形态 / 种族 → 按 `<主条目> lore` 再找第一个相关形态条目）并用 Bing RSS 作为缺页补充；网页线索与模型知识一起生成 JSON 候选并填入输入框，**不会自动保存**——可手动修改后保存。联网访问会读取环境变量或 Windows 系统代理（WinINET 注册表 `ProxyEnable/ProxyServer`，无 scheme 自动补 `http://`），使用 DSH 自带的 undici `ProxyAgent`；返回 `webDebug` 便于排查（`cuesOnly:true` 可只返回网页线索、不调用模型）。保存接口 `POST /api/config {targetChar, targetAliases:[...]}`（也接受 `aliases`）把别名写入 `state.aliasMap[本名]`，`/api/state.settings.targetAliases` 与 `aliasMap` 下发；最多 12 个、每个 ≤ 12 字，去引号、排除本名、忽略大小写去重。
- **别名实测（昔涟）**：联网联想返回 12 个候选（`Cyrene / Mem / 迷迷 / Demiurge / 德谬歌 / PhiLia093 / Elysiae / Little Memmy / Pink Puppy / 粉色松鼠 / Sacred Beast / Flawless Ego`），人工筛选保存 `德谬歌 / 迷迷 / PhiLia093` 后，`state.volume.targetMatched` 与该对话源的命中场景数由 **233 → 415**（542 场中）。
- **别名全程生效**：保存后 `lib/util.js` 的 `normalizeAliasList` / `parseAliasSuggestion` / `targetFocusText` / `targetStatsFor`、`lib/fast.js` 的 `pickFastScenes` / `buildFastPrompt`、`lib/volume.js` 的 `volumePlanFor` / `buildVolumeNotePrompt` / `buildSupplementPrompt` / `buildMergePrompt`、`lib/pro.js` 的 `blockPrompt` / `auditPrompt` 都把别名当作同一角色：别名说话人的台词与提及计入目标命中，抽样 / 分卷覆盖这些场景，全部提示词加入「同一角色的其他称呼 / 别名……统一归属到本名，不要当作无关他人」的约束。别名只扩大剧情命中，不参与 `{{char}}` 占位符替换；`/api/state.volume|fast` 的 `targetMatched` 含别名命中，`targetAliases` 随状态与 run meta 记录。
- **默认区块**：已核对当前四个区块与 `lib/pro.js` 的 `DEFAULT_BLOCKS` 完全一致（1.6.9 已同步为默认），本次无需再改默认值。
- **自测**：`tests/smoke.mjs` 新增 11 条别名相关断言（规范化 / 模型候选解析 / 统计 / 抽样 / 各类提示词 / 引擎保存·更新·持久化·清除），现 **94 passed / 0 failed**。

## 1.6.9 — 2026-12-27

- **新增「↻ 重新开始（覆盖已有结果，从头开始）」**：④ 运行页「开始提炼」旁新增按钮 `#bRestart`（任务运行时禁用）。点击后先弹出明确确认：把**全部启用区块**的当前结果自动存入版本历史，清空当前结果，然后从第 1 卷 / 第 1 次调用重新开始，不再跳过任何已完成区块。这就是对「停止后从哪里继续」的补充：平时点「开始提炼」只跳过已完成区块，被打断的区块从该区块第 1 卷重来；点「重新开始」则连已完成区块也整体重做。旧结果不会丢，在 ⑤ 结果页的版本下拉里可以查看或恢复。
- **覆盖语义**：清空发生在任务真正启动之前；若重新开始后又中途停止，已清空的区块会保持待提炼状态，下次点「开始提炼」会继续未完成的区块，不会误跳过。极速提取 / 分块全量同样支持。
- **接口与工具**：`POST /api/extract`、`/api/fast`、`/api/volume` 新增可选 `restart: true`；Agent 工具 `action="extract|fast|volume"` 新增布尔参数 `restart`。`restart:true` 且不传 `blocks` 时选择全部启用区块；传 `blocks` 时只重新开始指定区块。`restart:true` 不再触发「已有结果，是否重跑」的 `needRerun` 询问；预计调用超过 24 次时仍返回 `needConfirm`，需二次确认。运行日志会记录「重新开始：已把 N 个区块的旧结果存入版本历史，清空当前结果后从头提炼」。
- **自测**：`tests/smoke.mjs` 新增 4 条断言（分卷全读重新开始跑满全部启用区块并覆盖结果、旧结果进版本历史且带日志、工具 schema、极速提取重新开始），现 **83 passed / 0 failed**。
- **默认区块同步**：把用户 ③ 区块页当前内容设为默认（`lib/pro.js` 的 `DEFAULT_BLOCKS`）：`profile` 第 5 条改为「角色核心：角色展现的人格与灵魂，角色内核，角色核心张力，人格底线、价值偏好」，第 6 条改为「角色美学：角色气质神韵（一句话总结）、角色的美学设计，标志性元素/标志性动作，内在、气质」；其余区块与要点同步保留。全新安装与「恢复默认区块」都会得到这一版。

## 1.6.8 — 2026-12-27

- **推理强度（思考预算）可设，默认不再把预算耗在思考上**：④ 运行页参数区新增「推理强度（思考预算）」下拉框（`#pReasoning`）。`auto`（默认）会读取当前模型声明的推理档位并选**最低档**：支持 `off` 的模型直接关闭思考；自适应档位模型选最低非空档（如 `low`）。也可显式选 `off / minimal / low / medium / high / xhigh / max`；模型不支持的档位自动回退最低档，并在运行日志说明。模型未声明推理档位时不额外下发（沿用服务端默认）。`/api/models` 每项新增 `reasoning: { efforts:[{id,name}], defaultEffort }`；`state.settings.reasoningEffort` 持久化；`lib/llm.js` 的 `callLLM` 把实际档位放进 `ctx.llm.stream(options)` 的 `options.reasoningEffort`（`auto` 绝不原样下发）。分卷全读 / 极速提取 / 分块全量所有调用生效；任务启动日志新增「推理强度：已应用「x」（自动选最低档）」/「沿用服务端默认」。Agent 工具新增参数 `reasoningEffort`。
- **原因**：监测 `minimax/MiniMax-M3.1-Flash` 提炼时发现该推理型模型每次调用先输出 3–4 万字符思考（8000 tokens 全耗在思考上，正文 0 字），第三次升到 32000 tokens 才写出 60 场笔记，单次耗时约 5 分钟；而此前 `minimax/DeepSeek-Flash` 同任务每卷 31–50 秒。慢的是该模型没限制推理强度，不是所有 minimax 模型/provider 都慢。
- **兼容与自测**：`lib/engine.js` 的 `resolveRoute` 统一解析推理能力并把结果写入 `route.reasoning` / `route.reasoningEffort`，运行日志、run meta 记录实际档位；`listModelCatalog` 读取 `llm.resolveModelInfo(provider, id)` 失败时不影响模型列表。`tests/smoke.mjs` 新增 11 条断言（归一化、auto 取最低档、显式档、回退与说明、无声明不传、目录暴露能力、callLLM 下发/不下发 auto、引擎端到端假模型自动用 low 并写入日志、配置持久化），现 **78 passed, 0 failed**。

## 1.6.7 — 2026-12-27

- **修复提炼中途一次模型空回复就整任务失败（表现为「切到别的会话/后台就提炼失败」）**：分卷全读的失败日志显示模型把输出预算全用在思考上、正文 0 字（`finish: max-tokens`），旧版直接报「模型没有返回文本」并中断整个任务。新增 `callLLMWithRetry`（`lib/llm.js`）：遇到空正文 `max-tokens`，把输出预算翻倍（`8000 → 16000 → … → 32000` 上限）后重试；正文被截断（`max-tokens` 但有正文）也丢弃不完整正文、提高预算重试，仍触顶才保留并提示「可能被截断」；临时性错误（如 `RATE_LIMIT` / `SERVER` / `NETWORK`）按「重试次数」指数退避重试（1.5s → 3s → 6s… 上限 30s）；`AUTH`、`BAD_REQUEST`、`CONTENT_FILTER`、`MODEL_NOT_FOUND`、`CONTEXT_LENGTH` 立即失败不浪费调用；用户取消（AbortSignal）立即生效。分卷全读（逐场笔记 / 补读 / 归并）与取样提取（极速）全部接入；分块全量也使用同一套重试。任务在「输出预算升级 N」「模型调用失败，将重试…」「已重试恢复」时写入运行日志，运行状态与导出不受页面 / 会话切换影响。
- **诊断**：旧 `callLLM` 只拼接 `text-delta`（不含 `reasoning-delta`），`finish:` 或错误时直接抛错且整任务 catch 停止；失败 run 为 `minimax/DeepSeek-Flash`、`profile V03`、`max-tokens`、52.4s、正文 0。DSH 的 `ctx.llm.stream` 本身不按页面可见性暂停请求，任务由插件服务端后台异步执行；之前「不能后台提炼」的直接触发因素是中间一次模型空输出 / 截断变成致命错误。
- **自测**：`tests/smoke.mjs` 新增 14 条脚本化断言（不访问网络）：纯思考 max-tokens 诊断、错误 finish 丢弃半截正文、预算翻倍重试、截断正文丢弃重试、到达上限标记 truncated、瞬态错误指数退避成功、重试耗尽报最后错误、AUTH 不重试、取消不调用，以及一条**分卷全读端到端**（脚本模型第一次只思考返回 max-tokens → 系统升级预算 → 完成逐场笔记 → 归并成稿 → 任务 done），现 **67 passed, 0 failed**。

## 1.6.6 — 2026-12-27

- **修复模型报错被显示为 `[object Object]`**：`lib/llm.js` 的 `callLLM` 在模型流没有正文时读取结束原因 `finish.reason`；遇到 DSH 的错误结构 `{kind:'error', failure:{code,message}}` 时改为输出 `error: <code>: <message>`（例如 `error: AUTH: 401 ...`），不再把对象直接拼进错误提示。成功路径（拼接 `text-delta`、返回 `{text, finishReason, ms}`）不变。
- **自测**：`tests/smoke.mjs` 新增 3 条断言（用假的 `ctx.llm.stream`，不调用真实模型）：错误 finish 输出 code/message 且不含 `[object Object]`；普通对象 finish 序列化为 JSON；`text-delta` 正常路径不受影响。现 **56 passed, 0 failed**。

## 1.6.5 — 2026-12-27

- **修复「开始提炼提示已有结果」**：分卷全读 / 取样提取现在为每个区块的结果记录来源 `{targetChar, sourceKind, sourceKey(=对话 Markdown 路径+文件大小/mtime), mdDir, mode, runId, at}`（`results.json` 的 `provenance`，随 `state.resultProvenance` 下发）。只有「提炼对象 + 对话源」都匹配的结果才算已有结果并被跳过；旧角色（如爱莉希雅）或旧对话源 / 旧语料分块生成的结果在运行页标为 **过期结果**，自动计入「待提炼」，开始后重新提取（旧结果在覆盖前自动存入版本历史）。升级前没有来源记录的旧结果按首行标题里的角色名判断是否属于当前对象。
- **状态与重跑体验**：`state.volume` / `state.fast` 新增 `stale:[{id, reason}]`，`pending` 包含过期区块、`withResult` 只含当前来源的区块，`estCalls` 按真实的待提炼区块重算。全部启用区块都已有当前结果时，`volume` / `fast` 返回 `{ok:false, needRerun:true, rerunBlocks:[...]}`；界面会询问是否重跑全部启用区块，确认后继续，并照常走 >24 次调用的二次确认。版本快照与恢复都保留 provenance；清空结果 / 全部清空时一并清除。
- **修复导入本地语料后显示路径不变**：`importDirToCorpus` 以前在「规范目录」识别模式下、所选目录未按规范整理时，会先把文件复制到工作区固定的 `organized/` 并把 `datasetDir` 改成它，导致路径看起来仍是旧目录。现在 **导入始终读取并绑定用户选中的目录**：当前为「规范目录」模式但选中的是散装目录时，自动按散装目录导入并把 `detectMode` 切到 `loose`（返回 `modeSwitched:true`，toast 提示）；不再复制到 `organized/`，也不再用旧副本。`autoOrganize:false` 时仍报错并提示切到散装目录或先整理。
- **自测**：`tests/smoke.mjs` 新增 19 条 provenance（旧结果按角色/标题/对话源失效、needRerun、版本保留与恢复、清空）与导入绑定（选中目录就是 `datasetDir`、规范→散装自动切换、后续自动整理跟随新目录、失败不改状态）断言，现 **53 passed, 0 failed**。

## 1.6.4 — 2026-12-27

- **自动整理为「可分卷全读」的对话 Markdown**：新增 `lib/dialogue_md.js`，把当前数据集里的官方文本自动转成 `01_game_dialogue_md/NN_*.md`（首行篇名 / `【分组】` / `场景 N` / `说话人：正文`）。支持对话分组（主线 / 剧情上下文 / 分组对话）、角色语音、其他角色语音、手机短信、关键词候选、说话人标签命中、纯文本等来源；设定 / 其他资料原样复制到 `02_设定` / `03_其他`。只读原始数据集，不改任何原文件，不调用模型。
- **输出位置**：`<workspaceDir>/courtyard_forge/volume_ready/`（含 `.courtyard-forge/volume_manifest.json` 与 `README.md`）。若数据集目录里已有手工整理好的 `01_game_dialogue_md`，仍优先直接使用。自动整理产物绑定来源数据集：切换数据集后旧产物自动失效，切回可复用；自动整理不会改 `datasetDir`，也不会把 500MB 原始数据导入语料库。
- **三个触发入口**：① ④ 运行页在缺少可分卷 Markdown 时显示「🛠 自动整理成分卷 Markdown」按钮（`#bAutoVolume`），整理完成后页面自动变为可用并显示场数 / 卷数；② 直接点「✦ 开始提炼」走分卷全读（或极速）时，后端会在开始前自动整理，再继续提炼；③ `POST /api/organize-volume`（`{ok,mdFiles,scenes,chars,organizedDir,state,…}`）与 Agent 工具 `action="organize-volume"`。
- **状态字段**：`state.volume` 新增 `mdDir` / `usingReady` / `ready{dir,exists,usable,direct,sourceDir,sourceSubdir,createdAt,summary}` / `canAutoOrganize`；`state.fast` 新增 `mdDir` / `usingReady`；`GET /api/state` 的 `sig` 已纳入这些字段。
- **实测**：昔涟官方文本 `cyrene_database/dataset/昔涟_官方文本` → 7 个对话 Markdown（542 场 / 约 22.75 万字符），整理约 1.7 秒；另有设定等 13 个文件原样复制。`tests/smoke.mjs` 新增自动整理与引擎链路断言，现 **34 passed, 0 failed**。

## 1.6.3 — 2026-12-27

- **修复大目录扫描时插件卡死**：数据集识别（`detectDataset`：递归遍历 + 逐文件 stat / 读文本）从主线程移到 `worker_threads` 线程（新增 `lib/detect-worker.js`）。`/api/state` 轮询只读缓存，缓存为空时先返回「⏳ 正在扫描目录…」占位并在后台扫描，绝不在主线程里同步扫盘；同一目录的并发扫描合并为一次。只有「扫描识别」/ 切换目录或识别模式 / 导入 / 整理等显式操作才等待一次新的扫描结果（`detectionFresh`），期间 `/api/ping`、`/api/state` 与页面操作保持响应。大目录（≥ 5000 文件）不再因 20 秒缓存过期而被轮询自动触发重扫。
- **`/api/state` 响应瘦身**：`detection.fileList` 只回传前 300 条路径（`fileListTotal` 仍是总数），不再每次都把十万级文件路径塞进状态快照。
- **超限提示**：目录文本合计超过语料库总量上限（64MB）时，识别结果带 `overTotalLimit: true`，`notes`、状态标签与识别提示都会说明「直接导入会被拒绝，请精简或分批」。
- 前端：扫描期间显示「⏳ 正在扫描目录…」状态与提示，按钮禁用防重复点击，完成后自动刷新；`tests/smoke.mjs` 新增占位、`fileList` 截断、worker 线程识别、超限提示的检查。

## 1.6.2 — 2026-12-27

- **① 语料页的「📁 打开目录」**：数据集目录输入框与「扫描识别」之间新增按钮，打开内置文件夹浏览器（与 ⑥ 导出页的导出位置选择器同一个弹窗，可「上一级 / 前往 / 工作目录 / 用户主目录 / 此电脑 / 当前填写路径 / 新建文件夹」），选好后把路径填回 `#datasetDir`，再点「扫描识别」或「导入到语料库」即可。弹窗宽度、标题「选择数据集文件夹」、提示语、确认按钮文案和快捷按钮随用途变化；导出位置选择器行为不变。

## 1.6.1 — 2026-12-24

- **默认区块调校版**：把调校后的四区块（名称 / 描述 / 要点：profile 7 点、dialogue 3 点、story 7 点、depth 7 点）写入 `lib/pro.js` 的 `DEFAULT_BLOCKS`。全新安装与 ③ 区块页「恢复默认区块」共用这一套默认内容。
- **更便携的工作区探测**：仓库自带的 `cordis.patch.yml` 不再写死本机路径；未配置 `workspaceDir` 时优先选择「已用过本工坊（有 `courtyard_forge/state.json`）」的工作区，其次是放着 `char_info.md` / `dataset` 的工作区。也可以在 DSH profile 的 `cordis.patch.yml` 里为 `id: golden-courtyard-forge` 覆盖 `config.workspaceDir` 固定工作区。
- 开源发布准备：MIT 许可证、`.gitignore` / `.gitattributes`、GitHub Actions CI、`tests/smoke.mjs` 冒烟测试，以及 `docs/screenshots/` 截图。

## 1.6.0 — 2026-12-23

- **🧩 分卷全读（推荐 · 默认）**：把 `dataset/01_game_dialogue_md` 的 605 场对话按篇切成 20 卷（每卷 ≤ 4.8 万字符，不跨文件、不切断单场）→ 每卷一次调用让模型逐场写以 `[场景 Sxxxx]` 编号开头的证据笔记 → 用合法编号核对**逐场笔记覆盖率** → 对未被引用的场次打包补读（最多 4 轮、最多 35% 场次）→ 全部笔记一次归并成稿 → 再统计**成稿引用覆盖率**。
- ④ 运行页改为「提炼方式（三选一）」：🧩 分卷全读（推荐 · 默认）／ ⚡ 取样提取（极速，原极速直读）／ 🧱 全量提取（分块，标注「时间与费用极高，不推荐」）。
- ⑤ 结果页新增「📊 分卷全读 · 引用覆盖率核对」卡片：逐场笔记覆盖 → 补读次数/场次 → 补读后覆盖 → 成稿引用覆盖、仍未覆盖清单、耗时、笔记数/字数、成稿字数。覆盖率核对不是语义正确性的保证。

## 1.5.1 — 2026-12-23

- 导出预览改为独立浮层窗口（`#pvLayer` / `.pvWin`）：每次点击「预览」打开一个窗口，各自可复制全文 / 下载 / ✕，可拖标题栏、双击复位居中、Esc 关闭最上层；不再受页面轮询刷新影响而跑到页面底部。

## 1.5.0 — 2026-12-23

- 导出格式改为下拉选择：`all` / 四个分区 Markdown / 世界书 / 角色卡 / 全量数据 / 证据清单。
- `md` 导出改为**四个分区各自一份独立 `.md`**（`01_角色信息提炼_<名>.md` … `04_角色深度设计_<名>.md`）。
- 新增可选导出位置：自定义绝对/相对路径、内置文件夹浏览器（可选目录、新建文件夹）、恢复默认；自定义目录导出直接写入所选文件夹，同样进入历史导出记录。

## 1.4.0 — 2026-12-23

- ⑥ 导出页新增「历史导出记录」：按时间倒序列出所有带 `manifest.json` 的导出目录；可展开文件明细、预览 / 下载、复制路径、在系统文件管理器中打开目录（`GET /api/exports`、`POST /api/reveal`）。

## 1.3.0 — 2026-12-23

- 新增「🎯 提炼对象（角色名）」：`{{char}}` 等占位符绑定为具体角色，其他角色只作为关系/语境证据；取样提取的抽样随角色重算。

## 1.2.0 — 2026-12-23

- 新增「⚡ 取样提取（极速）」：每区块 1 次模型调用，整本直读或分层抽样一次成稿。
- 数据集识别改为两模式（散装目录默认 / 规范目录），提供可导出的《数据集整理说明.md》。

## 1.1.1 / 1.1.0 — 2026-12-22

- 任务停止（`POST /api/cancel`）与阶段结果保存。
- 数据集识别两模式、规范目录简化。

## 1.0.0 — 2026-12-21

- 首个版本：以角色资料提炼工作台 Pro 的清洗 / 解析 / 四区块 / 分层归并 / 质量审核 / 版本 diff / 五格式导出为核心，新增数据集识别与自动整理、语料库、模型选择、独立 HTTP 端口、DSH 侧栏 iframe 与 agent 工具。
