# 黄金庭院工坊 · 详细说明

> DSH 本地插件 `dsh-golden-courtyard-forge`。以《角色资料提炼工作台_Pro》的提炼框架为核心，改成「DSH 宿主进程里的提炼引擎 + 浏览器工作台」结构。

## 它是什么

黄金庭院工坊把一份角色资料数据集（爱莉希雅 / 《崩坏3》官方文本）变成可用的角色扮演素材：

1. **数据集识别两种模式**（`detectMode`，界面顶部滑动开关切换）：
   - `loose` 散装目录（默认，开关左侧）：不用整理——把 json / txt / md / jsonl / csv / html … 直接丢进一个文件夹，递归读取整个目录（含所有子文件夹）里的文本文件即可导入；界面列出「目录内的所有文件」。根目录 `README.md` 视为说明，不进入语料。
   - `structured` 规范目录（开关右侧）：识别按《数据集整理说明.md》整理的目录——根目录下 `01_对话` / `02_设定` / `03_其他`（最多三个分类文件夹，可省略其中空的）+ `README.md`；兼容旧版编号目录（`01_game_dialogue` … `07_youtube_official_jp`）与 `.courtyard-forge/manifest.json`。随手起的文件夹名（如「b站视频」）不算结构证据。不符合时 `organize` 会把文本文件**复制**归类到 `courtyard_forge/organized/01_对话|02_设定|03_其他/`（含生成的 README.md 与 `.courtyard-forge/manifest.json`），**原始目录一个字节都不动**。
   - 整理说明全文由 `datasetSpecMarkdown()` 生成：`GET /api/spec`（JSON）、`GET /api/spec.md`（Markdown）、界面「下载 / 复制 / 新标签打开」、工具 `action="spec"`；工作区根目录另存了一份 `数据集整理说明.md`。整理只是按文件名/目录名粗分类，数据清洗留给下一步。
2. **清洗与分块**（沿用 Pro 的清洗规则）：去代码块围栏、脚本样式、注释、行内代码、重复片段、过短片段、纯数字、排除键名；按证据编号 `SRC-00001` 归并重复片段，保留来源。按「分块大小 + 重叠」切分证据块。
3. **四区块提炼**（可在 UI 中自由开关 / 编辑 / 增删 / 导入 Markdown 模板）：
   - `profile` 角色信息提炼 —— 身份、外貌、能力资源、性格行为、喜好语言习惯、来源/置信度/证据类型。
   - `dialogue` 原作对话语言模式 —— 场景×情绪×对象采样、样本质量评分、语言规范、语言深度指导、最终总结（如何说像 {{char}}、为什么不会说哪些话）。
   - `story` 背景故事提取 —— 核心身份→人生事件→外显表现→动机信念→三观→关系→本场剧情，尽量保留原文。
   - `depth` 角色深度设计 —— 情景聚类→外显表现→内隐逻辑→表现张力→互动逻辑→边界反例→可执行指导。
4. **长语料分层归并**：同一区块先对每个分块分别提炼（≤ `maxTokens`），再对多份部分结果逐层归并（过长的部分结果会再切段归并），最后做一次**审计补漏（audit pass）**输出该区块的完整 Markdown。中间部分结果作为证据供下一步使用。
5. **质量审核（终审）**：由设置项 `auditPass` 控制。开启后在每个区块归并完成后追加一次审计补漏；失败时保留修订前结果并继续。
6. **导出**（⑥ 导出页用「导出格式」下拉选择：全部格式 / 四个分区 Markdown / 世界书 / 角色卡 / 全量数据 / 证据清单；并可选导出文件夹）：
   - `md` 纯文本 Markdown：**四个分区各存成一份独立 `.md`** —— `01_<分区标题>_<名称>.md` … `04_<分区标题>_<名称>.md`（四段之间不再合并；`renderSectionMd` 生成，文件名取区块标题前 30 字）。（v1.5.0 起）
   - `worldbook` SillyTavern 世界书 JSON（`entries` 对象，含 Pro 的 43 个字段：key/keysecondary/comment/content/constant/selective/selectiveLogic/addMemo/order/position/disable/recursion 系列/probability/depth/role/outletName…，注入位置 0–7、深度、角色、顺序、主关键词、Outlet 可配）
   - `card` SillyTavern 角色卡 JSON（`spec: chara_card_v2`, `data.character_book.entries` 带 `keys/secondary_keys/comment/content/constant/selective/insertion_order/enabled/position` 并保留 Pro 注入细节于 `extensions`）
   - `full` 全量数据 JSON（预处理信息、清洗选项、版本数量、世界书选项、所有区块的指令/要点/内容）
   - `evidence` 证据清单 JSON（来源文件、清洗统计、逐条 `{id, source, also_found_in, text}`）
7. **版本历史**：每次模型重新提炼或手动保存前，旧文本自动进历史；支持逐行 diff、恢复、手动快照、清空（清空前自动快照）。
   - **文件预览浮层窗口（v1.5.1）**：⑥ 导出页的历史导出记录里点文件行「预览」→ `openPreviewWin(dir, file)` 在 `#pvLayer` 新建独立 `.pvWin` 窗口（fixed 定位、居中、连续打开按 `(n%6)*26px` 偏移、z-index 递增），各自 `GET /api/output?dir=&file=` 并 `textContent` 填充；标题栏可拖动（`left/top` 限制在视口内，双击复位居中）；按 Esc 或在最后一个窗口点「✕」关闭。预览上限 200,000 字符；「复制全文」「下载」作用于完整文件。
8. **两种打开方式**：
   - DSH 侧栏面板「黄金庭院工坊」：`iframe` 嵌入独立端口的完整工作台，带「↗ 在浏览器中打开」。
   - 浏览器直接访问独立端口（默认 `http://127.0.0.1:38920/`，被占用时自动递增）。
   - 另有 DSH 前缀路由 `http://127.0.0.1:<DSH端口>/dsh-golden-courtyard-forge/`（需要 DSH 自己的登录态，未登录访问返回 403 JSON）。

## 文件结构

```
dsh-golden-courtyard-forge/
  index.js                 Host 入口：export { name, inject, apply, createEngine }
  client.js                DSH 客户端：注册 main 面板 + 侧栏「黄金庭院工坊」
  app/index.html|app.css|app.js   完整网页工作台（纯原生，无构建）
  lib/engine.js            引擎：状态、语料、API、HTTP 服务、任务调度、导出
  lib/pro.js               从 Pro 移植的清洗 / 解析 / 分块 / 提示词与四区块定义
  lib/scan.js              数据集识别与整理（detectDataset / organizeDataset）
  lib/dialogue_md.js       自动整理为可分卷全读的对话 Markdown（organizeForVolume / convertDialogueSource / readVolumeReadyManifest）
  lib/llm.js               ctx.llm 模型目录与流式调用、JSON 容错解析
  lib/util.js              小工具（TEXT_EXT、walkFiles、writeJson…）
  locale/zh.json|en.json   插件标题与侧栏文案
  icon.svg                 侧栏图标
  cordis.patch.yml         配置：workspaceDir
  docs/DETAIL.md           本文件
  README.md                快速上手
```

## 运行数据位置

引擎把数据放在 `<workspaceDir>/courtyard_forge/`（`workspaceDir` 来自 `cordis.patch.yml`）：

| 路径 | 内容 |
| --- | --- |
| `organized/` | 整理成规范目录的副本（`01_对话` / `02_设定` / `03_其他` + `README.md` + `.courtyard-forge/manifest.json`） |
| `volume_ready/` | 自动整理成可分卷全读的对话 Markdown（v1.6.4）：`01_game_dialogue_md/NN_*.md`、`02_设定/`、`03_其他/`、`README.md`、`.courtyard-forge/volume_manifest.json`（记录 `sourceDir` 绑定来源） |
| `corpus/` + `corpus_manifest.json` | 导入的语料库（每个文件一份文本副本） |
| `state.json` | 设置（数据集目录、区块、清洗选项、导出选项、模型选择、端口…） |
| `results.json` | 各区块当前结果 + 版本历史 + 运行历史 |
| `runs/<runId>/` | 每次提炼的 `status.json`、`meta.json`、各区块中间 Markdown |
| `exports/<runId>/` | 该次导出的所有文件与 `manifest.json`（手动导出用 `manual-YYYYMMDD-HHMMSS`） |
| `distill/` | 角色行为蒸馏（v1.8.0）：`result.json`、`evidence.json`、`last_job.json`、`runs/<runId>/`（`meta.json` / `status.json` / `raw/` / `notes/` / `merge.json` / `draft.json` / `audit.json`）、`exports/<runId>/`（8 个文件 + `manifest.json`）、`versions/`（手动编辑前快照） |

## HTTP API（工作台使用；POST 需要头 `x-courtyard-forge: 1` 且同源）

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| GET | `/api/ping` | 存活与版本文案 |
| GET | `/api/state` | 全量视图：`detectMode`、`detectModes`、`spec`（整理说明全文）、检测结果（含 `detection.fileList`、`kind`、`ready`）、摘要、设置、区块、默认值、统计、chunks、results/versions、runHistory、job、webUrl、**exportHistory**（全部历史导出记录，v1.4.0）、**distill**（v1.8.0 角色行为蒸馏摘要：`available / scenes / totalChars / mdDir / targetChar / targetAliases / targetMatched / volumesCount / volumes / maxVolumeChars / config / route / hasResult / result / job`） |
| GET | `/api/spec` · `/api/spec.md` | 「数据集整理说明.md」全文（JSON `{filename,markdown}` / 纯 Markdown） |
| GET | `/api/models?force=1` | 模型目录（`ctx.llm`） |
| GET | `/api/output?run=&file=` 或 `?dir=&file=` | 按导出清单读取文件内容（默认目录按 `runId` 找 `exports/<runId>/`；自定义目录传 `dir`，只允许已登记在历史导出记录里的目录） |
| GET | `/api/exports` | 历史导出记录：`{ok, exportsRoot, exportHistory}`；`exportHistory` 为 `exports/` 下所有带 `manifest.json` 的目录以及自定义目录导出的目录（每条含 `id`（目录路径）、`runId/generatedAt/exportName/formats/files[{file,title,kind,bytes,chars,exists}]/totalBytes/worldbookEntries/counts/outDir/manifestPath/kindLabel/route/custom/missingFiles`，按时间倒序，同一 `id` 去重取最新） |
| GET | `/api/fs?path=` | 文件夹浏览器：列出某目录（默认 `exportsRoot`）的子目录；返回 `{ok, path, dirs:[{name,path}], roots}`（`roots` 为盘符） |
| GET | `/api/version?id=&index=` | 读取某区块历史版本内容 |
| POST | `/api/config` | 保存设置 / 区块 / 清洗选项 / 重置区块；也可 `{dir, detectMode:'loose'\|'structured'}` 切换目录与识别模式 |
| POST | `/api/aliases/generate` `{targetChar?, provider?, model?, reasoningEffort?, cuesOnly?}` | **v1.7.0**：联网联想角色其他称呼（aliases）。先取当前对话数据线索，再联网检索 **Fandom 社区 wiki**（MediaWiki API：`list=search` 找条目 → `action=parse&prop=wikitext` 取原文 → `infoboxCues` 抽取信息栏的 `title*/realname/alias*/species/...` 字段 → 用 `<主条目> lore` 搜索并抓取第一个独立相关条目，如 Cyrene → Mem），Bing RSS 只在 wiki 页面不足 2 条时兜底；网页线索 + 模型知识生成 JSON 候选，返回 `{ok, targetChar, aliases, saved:false, model, reasoningEffort, raw, elapsedMs, web:{ok, note, items}, webDebug:{proxy,diag,proxyDiag,install}}`；不会自动保存（需人工修改后 `/api/config`）。默认联想档用 `reasoningEffort:'low'`。联网请求走系统代理：先读 `HTTPS_PROXY/HTTP_PROXY` 等环境变量，否则 Windows 查 `reg query HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings` 的 `ProxyEnable/ProxyServer`（无协议头自动补 `http://`）；有代理时动态解析 DSH 自带的 `undici`（候选 base：`DSH_INSTALL_DIR`、本包 package.json、`process.resourcesPath/app.asar/dsh`、`dirname(process.execPath)/resources/app.asar/dsh`）并用 `ProxyAgent`，才可访问 Fandom；调试时可传 `cuesOnly:true` 只返回网页线索不调用模型。失败返回 `{ok:false,error}`（含 `raw/webDebug` 等诊断）。 |
| POST | `/api/config`（别名参数） | `{targetChar?, targetAliases:[...]}` 或 `{aliases:[...]}` 保存当前（或给定）提炼对象的其他称呼，写入 `state.aliasMap[本名]`，同时下发 `settings.targetAliases` 与 `state.aliasMap`。自动规范化（去引号、排除本名、忽略大小写去重、最多 12 个 × 12 字）；传 `[]` 清除。 |
| POST | `/api/scan` `{dir, mode?}` | 识别某个目录（不改状态）；`mode` 缺省用当前 `detectMode` |
| POST | `/api/organize` `{dir, mode?}` | 整理成规范目录（复制，不动原文件）；成功后可自动把状态切到 `structured` 并指向整理后的目录 |
| POST | `/api/organize-volume` `{}` | **v1.6.4**：把当前 `datasetDir` 自动整理成可分卷全读的对话 Markdown（输出到 `courtyard_forge/volume_ready/`，不改原始数据集，不调用模型，不改变 `datasetDir`）。返回 `{ok,organizedDir,dialogueDir,sourceDir,mdFiles,sourceFiles,scenes,chars,copied,skipped,summary,elapsedMs,state}`；失败返回 `{ok:false,error}` |
| POST | `/api/import` `{dir, mode?,autoOrganize}` | **v1.6.5**：将所选目录导入语料库并把它设为当前 `datasetDir`。始终读取并绑定所选目录，不再改到工作区 `organized/` 副本：已整理好的散装 / 规范目录直接导入；当前为规范目录识别但所选为散装目录时，`autoOrganize`（默认 true）会按 `loose` 导入并把 `detectMode` 切到 `loose`（`modeSwitched:true`），`autoOrganize:false` 则报错提示切模式或先整理。返回 `{ok,imported,datasetDir,sourceDir,detectMode,modeSwitched,state}` |
| POST | `/api/ingest` `{files:[{name,raw}]}` | 直接上传文本到语料库 |
| POST | `/api/corpus/clear` | 清空语料库 |
| POST | `/api/extract` `{blocks?,confirm?,targetChar?,reasoningEffort?,restart?}` | 启动提炼（分块全量模式；语料很大时首次会返回 `needConfirm`）。`restart:true` 先把所选区块旧结果存入版本历史并清空当前结果，再从头重跑（v1.6.9） |
| POST | `/api/fast` `{blocks?,provider?,model?,confirm?,targetChar?,reasoningEffort?,restart?}` | 取样提取（极速，原「极速直读」）：每区块 1 次调用，`story` 整本直读、`dialogue/depth/profile` 分层抽样。**v1.6.5**：与分卷全读一样按「提炼对象 + 对话源」校验结果来源；只有来源匹配的结果才默认跳过，过期结果自动计入待提炼；全部启用区块均有当前结果时返回 `{ok:false,needRerun:true,rerunBlocks:[...]}`；`state.fast.stale` 列出过期项及原因 |
| POST | `/api/volume` `{blocks?,provider?,model?,confirm?,targetChar?,reasoningEffort?,restart?}` | 分卷全读（推荐 · 默认，v1.6.0）：读取 `01_game_dialogue_md` 的场景对话按篇切卷（每卷 ≤ 4.8 万字符）→ 每卷逐场写引用 `[场景 Sxxxx]` 的笔记 → 核对逐场笔记覆盖率 → 对未被引用的场次做漏读补读（最多 4 轮 / 最多 35% 场次）→ 全部笔记 1 次归并成稿 → 统计成稿引用覆盖率。**v1.6.4**：若当前数据集目录没有 `01_game_dialogue_md/`，开始前会自动整理（`organizeForVolume(datasetDir, home/volume_ready)`，约 1.7s）再继续；`state.volume.mdDir` / `usingReady` / `ready` 说明当前读取的是哪里。**v1.6.5**：结果记录来源（`targetChar` + 对话 Markdown 的路径/大小/mtime），换角色或对话源后旧结果自动计入待提炼并在覆盖前存版本；`state.volume.stale` 给出原因。全部启用区块均已有当前结果时不传 blocks 会返回 `{ok:false,needRerun:true,rerunBlocks}`，界面确认后带 blocks 重跑。首次调用时若按 `blocks × (卷数 + 1)` 预计超过 24 次需传 `confirm:true`。只传 `blocks` 可只跑指定区块（即使已有结果）；不传则跳过来源匹配的现有结果 |
| POST | `/api/cancel` | 停止当前任务（当前模型调用结束后生效，已完成的区块保留） |
| POST | `/api/result` `{id,action:'save'\|'snapshot'\|'restore'\|'clear',text?,index?,reason?}` | 结果编辑 / 版本 |
| POST | `/api/export` `{formats?, outDir?}` | 按所选格式导出（`formats` 可传 `all` 或五格式数组/逗号串；缺省沿用 `state.exportFormats`；无 runId 时自动建手动批次）。`outDir` 给出且非空 → 直接导出到该文件夹（绝对或相对工作区；会创建目录）；空字符串 → 默认 `exports/<runId>/`；省略 → 沿用 `state.settings.exportDir` |
| POST | `/api/mkdir` `{parent, name}` | 在 `parent` 下新建文件夹 `name`（只允许单层名字、拒绝 `..` / 分隔符），返回 `{ok, path}` |
| POST | `/api/reveal` `{runId?}` 或 `{dir?}` | 在系统文件管理器中打开导出目录；`runId` 为空或 `*` 打开 `exports/` 总目录；`dir` 为历史记录中登记的自定义目录路径。只允许已登记（存在 `manifest.json`）的目录 |
| GET | `/api/distill/result` | **v1.8.0**：读取当前角色行为蒸馏结果 `{ok, result, updatedAt, config}`；无结果返回 `{ok:false,error}`。`result.schema='courtyard.distill.v1'`，含 `core`（`oneLine / essence / values / motivations / fears / tensions / stages` 等）、`rules[]`（`id / priority S\|A\|B / category / title / situation / do / dont / why / boundary / evidence / source` 等）、`voice[]`、`states[]`、`relationships[]`、`oocRisks[]`、`auditNotes[]`、`stats`、`meta`。 |
| GET | `/api/distill/prompt?variant=full\|core` | **v1.8.0**：编译角色扮演系统提示词，返回 `{ok, variant, text, chars}`；`full` 含完整行为规则与口吻样例（试跑实测 7554 字），`core` 为精简版（4638 字）。 |
| POST | `/api/distill` `{provider?, model?, reasoningEffort?, maxVolumeChars?, focus?, auditPass?, limitVolumes?, outDir?, targetChar?, confirm?}` | **v1.8.0**：启动角色行为蒸馏（后台异步，返回 `{ok, runId, job, outDir, estimatedCalls}`）。读取当前数据集可分卷对话 Markdown（缺失时自动整理）；按当前 `targetChar` + 已保存别名匹配场景，按 `maxVolumeChars`（6000–200000，默认 48000）切卷；`limitVolumes:N` 只精读前 N 卷（结果标记 `meta.partial=true` 并给出试跑警告）；每卷精读 → 归并 → `auditPass !== false` 时独立审计 → 写入 `distill/result.json` / `evidence.json` 并自动导出 8 文件 + manifest。预计调用数 = 实际卷数 + 1 归并 + 1 审计，>24 且未 `confirm:true` 返回 `{ok:false,needConfirm:true,estimatedCalls,error}`；若已有四区块提炼任务运行或已有蒸馏任务运行会拒绝。与四区块结果互不覆盖。 |
| POST | `/api/distill/config` | **v1.8.0**：保存蒸馏参数（`provider / model / reasoningEffort / maxVolumeChars / focus / auditPass`，也可放在 `distillConfig` 对象里），返回 `{ok, distillConfig, state}`；`model` 留空表示沿用 ④ 运行页模型。 |
| POST | `/api/distill/save` `{result}` | **v1.8.0**：保存手动编辑的蒸馏 JSON。先归一化并按当前 `evidence.json` 重算统计（场景总数等沿用旧值），保存前把旧结果快照到 `distill/versions/`；`meta.manualEdit=true`、`meta.editedAt`。返回 `{ok, result, updatedAt, state}`；运行中拒绝保存。 |
| POST | `/api/distill/export` `{outDir?}` | **v1.8.0**：把当前蒸馏结果重新导出为 8 个文件 + `manifest.json`（不传 `outDir` 沿用 `result.meta.exportDir`，否则用默认 `distill/exports/<runId>/`）。返回 `{ok, outDir, files, manifest, state}`；运行中拒绝。 |
| POST | `/api/distill/reveal` `{outDir?}` | **v1.8.0**：在系统文件管理器中打开蒸馏导出目录（仅允许当前结果记录目录或 `distill/` 下的目录）。 |
| POST | `/api/distill/cancel` | **v1.8.0**：请求停止正在运行的蒸馏（当前模型调用结束后生效）；返回 `{ok, cancelled, message, state}`。 |

安全：独立端口只监听 `127.0.0.1`；会校验 `Host`（仅 loopback）与 `Origin`（无 Origin 或同源 / loopback 放行）；所有 POST 必须带 `x-courtyard-forge` 头，避免浏览器跨站表单误触发。DSH 前缀路由走 DSH 自身鉴权。

## Agent 工具

`courtyard_forge`（Host 注册，供 agent 调用）：

```json
{ "action": "status | scan | organize | organize-volume | import | extract | fast | volume | distill | distill-cancel | export | cancel | models | clear-corpus | spec | set-mode",
  "mode": "可选：loose（散装目录）| structured（规范目录）；给出时同时切换当前识别模式",
  "dir": "可选，相对 workspaceDir 或绝对路径",
  "formats": ["md","worldbook","card","full","evidence"]（或 "all"；md = 4 份分区独立文件）,
  "outDir": "可选：导出到该文件夹（空字符串 = 默认 exports/<runId>/）",
  "blocks": ["profile","dialogue","story","depth"],
  "model": "可选（模型 id）", "provider": "可选", "reasoningEffort": "可选（auto|off|minimal|low|medium|high|xhigh|max）",
  "restart": false, "confirm": false,
  "focus": "distill 可选：额外关注点", "maxVolumeChars": 48000, "limitVolumes": 0 }
```

用 `workspaceDir` 定位默认工作区；`status` 返回摘要、设置、chunk 数、job、最近导出等。`spec` 返回整理说明全文（可直接发给别人或其他模型照着整理）；`set-mode` 切换识别模式并重新识别。`organize-volume` = 把当前数据集自动整理成可分卷全读的对话 Markdown（输出 `courtyard_forge/volume_ready/`，不改原文件；`volume` / `fast` 开始前缺少 Markdown 时也会自动执行）。`extract` = 分块全量（不推荐，成千上万次调用）；`fast` = 取样提取（极速，每区块 1 次）；`volume` = 分卷全读（推荐，每区块按卷数 + 1 次归并）。运行页默认方式存于 `state.settings.runMode`（`volume` / `fast` / `extract`）。`distill` = 角色行为蒸馏（从原作对话逐卷提取可观察行为单元 → 归并角色内核与 S/A/B 行为约束集 → 可选独立审计 → 自动导出行为约束集、完整版 / 精简版角色扮演提示词与证据；可传 `focus / maxVolumeChars / limitVolumes / auditPass / outDir`，预计调用 >24 需 `confirm:true`）；`distill-cancel` = 停止正在运行的蒸馏。`distill` 与四区块提炼独立，不改 `results` / `results.json`。

## 配置项（`cordis.patch.yml`）

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `workspaceDir` | 空（自动探测 DSH 工作区） | 数据根；`dataset` 默认取它的 `dataset/` 子目录。自动探测优先级：显式配置的有效路径 > 已有 `courtyard_forge/state.json` 的已用工作区 > 放着 `char_info.md` / `dataset` 的工作区 > 列出的第一个工作区；可在 DSH profile 的 `cordis.patch.yml` 里按 `id: golden-courtyard-forge` 覆盖 |
| `port` | 38920 | 独立端口起始值，被占用则递增（也可在 state 中改） |

## 数据目录与隐私

- 所有模型调用通过 DSH 自己的 `ctx.llm`（使用你已配置的 provider 与密钥），插件不保存、不读取任何 API key。
- 语料、结果、导出都在本机 `<workspaceDir>/courtyard_forge/`。
- 默认不自动开始提炼：需要你在「④ 运行」页点「开始提炼」（或在浏览器中打开后手动操作）。

## 已知边界

- 首次导入大语料（28MB / 414 文件）会逐文件复制进 `corpus/`（约多占 28MB），并重建清洗片段；`/api/state` 不再下发逐条记录（`records`），只带 `stats.removed` 的原因计数与样例，全量证据通过导出 `evidence` 获取。
- 单次模型调用的超时按 Pro 的默认值（evidence 180s、reduce 300s）。超大 `maxTokens`（如 ≥16000）时 DeepSeek 等 provider 可能直接报错，建议 6000–12000。
- 模型目录里有些 provider 的模型条目很多（如 volink），`/api/models` 只是透传 `ctx.llm` 返回。
- 其他称呼（别名）用于「角色匹配 + 提示词归属约束」，不会改写 `{{char}}` 占位符；别名来自用户确认（可点「🌐 联网联想其他称呼」获取候选后手动修改保存）。自动联想以 Fandom 社区 wiki 为主（保留信息栏里的真名 / 称号 / 形态 / 种族字段，并追查一个相关形态条目；Bing RSS 仅作缺页补充），网页只是线索且可能包含噪声，候选必须人工筛选；联想本身会调用一次模型（默认 low 档）。网络不可用或不走代理时不阻断手动填写。昔涟实测：候选 12 个 → 保存 `德谬歌 / 迷迷 / PhiLia093` → 命中场景从 233 增至 415 / 542。
- 角色行为蒸馏（v1.8.0）只读取可分卷对话 Markdown（与分卷全读同一来源）；试跑只精读前 N 卷，`meta.partial=true`，页面与导出报告都会标明「部分试跑」，不能当作全量结论。场景覆盖与引文核验是基于 `[场景 Sxxxx]` 编号 / 引文匹配的自动统计，不代表每条规则在语义上正确；模型仍可能归纳过度或把推断写成原文明示（行为单元有 `explicit / inferred` 标记，归并稿的规则有来源标记）。手动编辑保存会归一化并重算统计，但不会重新调用模型；运行中不能保存或导出。蒸馏结果是独立的「行为约束集 / 角色扮演提示词」，不是对四区块资料结果的替换。
- 独立端口的页面与 DSH 面板 iframe 共享同一份引擎状态（同一 host 进程）。

## 版本（最新在上）

- 1.8.0 — 2027-01-02：新增「⑦ 角色行为蒸馏」——从原作对话提炼可执行行为规律与角色扮演提示词，独立于四区块资料提炼。`lib/distill.js`（新，纯函数）：`DISTILL_SCHEMA='courtyard.distill.v1'`、`DISTILL_TUNING`（`maxVolumeChars:48000`、`maxUnitsPerVolume:6`、`maxRules:36`、`noteMaxTokens:8000`、`mergeMaxTokens:16000`、`auditMaxTokens:16000`）、`DISTILL_CATEGORIES`、`DISTILL_PRIORITIES`（S/A/B）、`normalizeVolumeNote`、`normalizeDistillDraft`、`cleanDistillResult`、`buildDistillVolumePrompt`（逐场精读 + 别名归属 + `[场景 Sxxxx]` 证据 + JSON schema + focus）、`buildDistillMergePrompt`（笔记 → 核心画像 + 规则）、`buildDistillAuditPrompt`（对照证据审计）、`quoteMatchesScene`、`distillStats`（规则数 / S·A·B / 有证据规则数 / 证据场景 / 场景覆盖 / 引文核验率 / 行为单元明示与推断数等）、`compileDistillRulesMarkdown`、`compileDistillPrompt({variant:'full'|'core'})`、`renderBehaviorUnitsJsonl`、`renderDistillReport`。`lib/engine.js`：`VERSION='1.8.0'`；`normalizeDistillConfig`；`distillRoot = <home>/distill`；`publicDistillJob` / `readDistillResult` / `distillSummary` 并下发 `state.distill`；`writeDistillStatus`、`archiveDistillResult`、`buildDistillExportFiles`、`exportDistillArtifacts`（8 文件 + manifest，schema `courtyard.distill.export.v1`）；`apiDistillConfig` / `apiDistillResult` / `apiDistillPrompt` / `apiDistillSave` / `apiDistillExport` / `apiDistillReveal` / `apiDistillCancel`；`startDistill(payload)` 复用 `volumePlanFor` / `buildVolumes` / `callLLMWithRetry`，按实际卷数估算调用数（卷数 + 1 归并 + 审计），超过 24 需 confirm；逐卷精读 → 归并 → 可选独立审计 → 写 `result.json` / `evidence.json` 并自动导出；任务运行中与四区块任务互斥，页面轮询只读。`app/index.html` 新增「⑦ 蒸馏」页签，`app/app.js` 新增 `viewDistill` / `bindDistill` / `loadDistillResult` / 轮询刷新与编辑保存导出事件，`app/app.css` 新增蒸馏样式。`tests/distill.test.mjs` **35 passed**、`tests/distill_engine.test.mjs` **12 passed**（假模型端到端 + 导出 + 手动保存 + prompt API + 工具 schema）、`tests/smoke.mjs` **94 passed**；CI 新增两套蒸馏测试。真实试跑 run `20270102_122711_dst_5157`（爱莉希雅，`zai/glm-5.4`，推理 low，1/20 卷 52 场 47260 字符）：3/3 次调用、95 秒、17 条规则（S 5 / A 9 / B 3）、6 条行为单元（明示 4 / 推断 2）、6 条口吻样例、引文核验 19/20、`meta.partial=true`；无头 Chrome 验证 ⑦ 页签 → 试跑 → 结果渲染 → 编辑 JSON 保存 → 导出 8 文件 + manifest 全通过。

- 1.7.0 — 2026-12-27：新增「🌐 角色其他称呼 / 别名联想」并记入提示词、抽样与结果来源。`lib/util.js`：新增 `normalizeAliasList(target, names)`（去引号/去空白、排除与 target 相同项、忽略大小写去重、最多 12 个 × 12 字）、`parseAliasSuggestion(text)`（从模型返回中解析 JSON 字符串数组或 `{"aliases":[...]}`）、`targetFocusText(targetChar, targetAliases)`；`targetStatsFor(scene, target, aliases)` 把别名说话人的台词计入目标角色并统计别名提及。`lib/fast.js`：`pickFastScenes(scenes, kind, budget, target, aliases)`、`buildFastPrompt(block, scenes, opts)` 的 `targetAliases`、`partnerFor` 均计入别名（`fd.aliases`、`fd.matched`、`fastInfo.aliases`）；`fd.matched` 是目标本名或任一别名出现在场景中的场景数。`lib/pro.js`：`blockPrompt` / `auditPrompt` 的 opts 增加 `targetAliases`，注入「同一角色的其他称呼 / 别名：……（与本名视为同一角色，统一归属到本名，不要当作无关他人）」规则。`lib/volume.js`：`volumePlanFor(datasetDir, targetChar, aliases)` / `buildVolumes` 按别名重算命中；`buildVolumeNotePrompt` / `buildSupplementPrompt` / `buildMergePrompt` 支持 `targetAliases` 并把别名命中 / 归属写入提示词；`scenesForBlock` 等沿用 plan 的 matched 场景。`lib/engine.js`：`VERSION='1.7.0'`；默认 `state.aliasMap={}`、`state.settings.targetAliases` 经 `aliasesFor` 归一化；`setAliases` / `aliasesFor`；`apiConfig` 支持 `targetAliases`/`aliases`；`stateView` 下发 `aliasMap`、`settings.targetAliases`，`volumeInfo` / `fastInfo` 带 `targetAliases` 与 `targetMatched`（含别名）；`apiGenerateAliases`（见 API 表）联网联想，包含 Fandom wiki 检索与信息栏字段抽取（`cleanWikiText` / `infoboxCues` / `webSearchAliasCues`）、Bing RSS 兜底、系统代理探测 + undici `ProxyAgent` 抓取（`detectWebProxy` / `webFetchImpl` / `webFetch`）、本地场景线索、模型 JSON 解析与 `cuesOnly` 调试；`apiHandler` 注册 `POST /api/aliases/generate`；`startExtraction` / `startVolumeExtraction` / `startFastExtraction` 统一读取 `aliasesFor(st, targetChar)`，把 `targetAliases` 传入全部提示词、启动日志（「提炼对象：本名（其他称呼：…）」）与 run meta。`app/app.js`：④ 运行页目标卡新增 `#fTargetAliases` 输入框、`#bGenAliases`（联网联想）、`#bSaveAliases` 保存按钮、`#aliasesHint` 提示；别名草稿保存在 `aliasDraft`、未保存不生效；`bSaveTarget` 与 `bSaveAliases` 保存 `targetChar` + 别名（逗号 / 顿号 / 分号 / 换行分隔）；`bGenAliases` 调用 `/api/aliases/generate` 后填入输入框供人工修改；`sig(state)` 纳入 `targetAliases` 变化；1.6.9 的 `restart` 能力不变。`tests/smoke.mjs` 新增 11 条别名断言（规范化 / 解析 / 统计 / 抽样 / 四类提示词 / 引擎保存、更新、持久化、清除），共 **94 passed / 0 failed**。已核对：live 四区块与仓库 `DEFAULT_BLOCKS` 完全一致（1.6.9 已把用户当前区块设为默认，本次无需再改 `pro.js` 的默认值）。
- 1.6.9 — 2026-12-27：新增「重新开始（覆盖已有结果，从头开始）」。`lib/engine.js` 新增 `clearResultsForRestart(blocks, modeLabel)`：启动新任务前对所选区块的旧结果调用 `saveVersion(id, '重新开始（分卷全读|极速提取|全量提取）前自动保存')`，再删除 `rstore.results[id]` / `rstore.provenance[id]` 并写回 `results.json`（返回清空的旧结果数量 `cleared`）。`startExtraction` / `startVolumeExtraction` / `startFastExtraction` 读取 `payload.restart === true`：有 `blocks` 时只选这些，否则选全部启用区块；不触发 `needRerun`；估算 >24 仍要 `confirm`；确认后才清空并记录日志「重新开始：已把 N 个区块的旧结果存入版本历史，清空当前结果后从头提炼（不跳过任何区块）」；`POST /api/extract|fast|volume` 与工具 `extract|fast|volume` 已透传 `restart`，toolDef 增加 `restart` 布尔参数。`app/app.js` ④ 运行页新增 `#bRestart` 按钮「↻ 重新开始（覆盖已有结果，从头开始）」：`bindRun` 内点击后 `confirm`，调用 `collectRunCfg` 保存参数 → POST 对应 `path` 带 `{restart:true}`；运行中按钮禁用；`tests/smoke.mjs` 新增 4 条断言共 83 passed / 0 failed。`package.json` / `VERSION='1.6.9'`。同时把用户当前 ③ 区块页内容同步进 `lib/pro.js` 的 `DEFAULT_BLOCKS`（`profile` 第 5、6 条改为「角色核心…」「角色美学…」），成为全新安装与「恢复默认区块」的默认。
- 1.6.8 — 2026-12-27：推理强度（思考预算）控制。`lib/llm.js`：新增 `REASONING_EFFORT_IDS`（`off/minimal/low/medium/high/xhigh/max`）、`normalizeReasoningEffort`、`pickReasoningEffort(info, pref)`（auto=最低声明档；显式不支持时回退最低档并写 note；无声明返回 effort:null）、`resolveRouteReasoning(ctx, route, pref)`（读 `ctx.get('llm').resolveModelInfo(provider, model)` 的 `reasoning.efforts/defaultEffort`，失败不阻塞）；`listModelCatalog` 每项模型新增 `reasoning:{efforts:[{id,name}],defaultEffort}`；`callLLM` 增加选项 `reasoningEffort`（优先显式参数，其次 `route.reasoningEffort`，`auto/default` 不下发），写入 `llm.stream(options).reasoningEffort`；诊断保留 `reasoningEffort`。`lib/engine.js`：`VERSION='1.6.8'`；defaultState / loadState / stateView / apiConfig 支持 `settings.reasoningEffort`（默认 auto）；`resolveRoute(st,payload)` 解析 payload → 默认路由并调用 `resolveRouteReasoning`，路由上带 `reasoning` 对象与 `reasoningEffort`；`reasoningLogLine(route)` 写启动日志；run meta 的 settings 记录 `reasoningEffort`；toolDef 新增 `reasoningEffort` enum，toolAction extract/fast/volume 传入；jobBrief 模型行显示推理强度。前端 `app/app.js`：`selectedModelEntry` / `reasoningLabel` / `reasoningOptions` / `reasoningHint`，viewRun 新增 `#pReasoning` 下拉与 `#reasoningHint` 说明，`collectRunCfg` 保存 reasoningEffort，modelSel 切换后 render 刷新选项。`tests/smoke.mjs` 新增 11 条断言，共 78 passed。
- 1.6.7 — 2026-12-27：修复分卷全读 / 极速提取中途一次模型空回复或截断就整任务失败（用户反馈「切到其它会话 / 后台就失败」；实际失败 run `minimax/DeepSeek-Flash` 在 V03 以 `finish: max-tokens` 仅返回思考、正文 0 字，旧逻辑抛错后整任务中断）。`lib/llm.js`：`callLLM` 重构为共用 `runStream`；新增 `NON_RETRYABLE_CODES`、`waitWithAbort` 与 `callLLMWithRetry(ctx, route, opts)`：`opts.retries`（默认 0，封顶 10）、`maxTokens` 起步预算（默认 4000）、`maxTokensCap`（默认 `max(32000, budget)`）；当 `finishKind==='max-tokens'`（空正文错误 `EMPTY_MAX_TOKENS` 或成功但可能被截断）且预算 < 上限时，`budget=min(cap,budget*2)`，不消耗重试次数，等待 1s 后重发，`onRetry({kind:'escalate'|'truncated',attempt,calls,maxTokens,nextBudget,reasoningChars,truncated,message})`；到达上限的空正文抛 `EMPTY_MAX_TOKENS`，成功正文返回 `{text,finishReason,attempts,budgetEscalations,maxTokens,truncated,reasoningChars,usage,ms}`；瞬态错误 / 空 stop 正文 / `LLM_ABORTED` 消耗 `retries`，指数退避 `1500*2^(k-1)` 上限 30000ms；`AUTH`/`BAD_REQUEST`/`CONTENT_FILTER`/`MODEL_NOT_FOUND`/`CONTEXT_LENGTH`/`ABORTED` 立即抛；外部 AbortSignal 中止等待抛 `AbortError`。`callLLM` 成功仍返回 `{text,finishReason,ms}`（附 `finishKind/reasoningChars/usage/truncated`），错误对象带 `code/failureCode/retryable/reasoningChars/maxTokens/textChars`。`lib/engine.js`：`VERSION='1.6.7'`；导入 `callLLMWithRetry`，新增 `LLM_MAX_OUTPUT_CAP=32000`；分卷全读、极速提取、分块全量的 `call` 包装改为 `callLLMWithRetry(... retries: st.retries, maxTokens: 本次输出上限, maxTokensCap, onRetry: info => { log(`…${info.message}`); tick() })`；`onRetry` 中的预算升级 / 重试信息写入 job.logs。`tests/smoke.mjs` 增至 **67 passed / 0 failed**（新增 10 条 LLM 预算 / 重试 / 取消断言与 1 条分卷全读端到端假模型恢复断言）。
- 1.6.6 — 2026-12-27：修复 `lib/llm.js` 的 `callLLM` 在模型流无正文时把 `finish.reason` 对象拼成 `[object Object]` 的问题：新增 `describeFinish(reason)`，遇到 DSH 的 `{kind:'error', failure:{code,message}}` 输出 `error: <code>: <message>`，普通对象做 400 字内 JSON 序列化；无正文错误消息改为可读的 `模型没有返回文本（label）（finish: ...，耗时 nms）`。成功路径不变。`tests/smoke.mjs` 增至 **56 passed / 0 failed**（新增错误 finish、普通对象 finish、正常 text-delta 三条断言）。`VERSION='1.6.6'`。
- 1.6.5 — 2026-12-27：修复两个问题。① **已有结果与来源绑定**：`lib/engine.js` 的 `normalizeResultStore` 新增 `provenance`（`state.resultProvenance` 下发）；`fastPlanFor` 增加 `mdSig`（对话 Markdown 目录 + 各文件 `name:size:mtimeMs`）；新增 `dialogueProvenanceFor(targetChar, fd, mode, runId)` 与 `dialogueResultState(st, fd)`（返回 `pending/withResult/stale`）。`sourceKind='dialogue'` 的结果必须 `targetChar` 与 `sourceKey===fd.mdSig` 都匹配才算当前；`sourceKind='corpus'`（分块全量结果）或对话源变化的结果、以及升级前无 provenance 的旧结果（按首行标题是否包含当前角色名判断）都进入 `stale` 与 `pending`，`withResult` 只含当前结果，`estCalls` 按 `pending` 重算。`state.volume` / `state.fast` 新增 `stale:[{id,reason}]`。`startVolumeExtraction` / `startFastExtraction` 未显式传 blocks 时跳过逻辑由 `!rstore.results[b.id]` 改为 `rs.pending.includes(b.id)`；全部启用区块都已有当前结果时返回 `{ok:false,needRerun:true,rerunBlocks:[enabled ids]}`。保存结果时写 provenance（`dialogue` 于 volume / fast 成功处，`corpus` 于分块提炼处，`corpusKey` 含 docs 数 / 大小 / 记录数 / 字符数）；`saveVersion` 快照保留 provenance，`apiResult` 恢复版本时一并恢复 provenance，清空 / 清空全部时清除。`app/app.js` 的 `viewRun` 展示过期结果与原因；`bExtract` 改为 `runWithConfirm(payload)`，依次处理 `needRerun`（确认后带 `rerunBlocks` 重发）与 `needConfirm`。② **导入本地语料绑定所选目录**：`importDirToCorpus` 删除对 `organized` 的自动复制，改为读取并绑定用户所选 `target`；若当前识别模式是 `structured` 但所选目录只在 `loose` 模式就绪，则在 `autoOrganize`（默认 true）时把 `md` 切为 `loose` 并返回 `modeSwitched:true`；否则给出明确报错。`apiImport` 返回 `sourceDir` / `modeSwitched`，`datasetDir` 始终等于所选目录；`bImport` toast 说明是否自动切换。`tests/smoke.mjs` 增至 **53 passed / 0 failed**（新增 provenance 失效 / 匹配 / 版本保留恢复 / 清空、needRerun、导入绑定路径 / 自动切 loose / 不生成 organized / 重新导入切回并使旧 ready 失效等断言）。`VERSION='1.6.5'`。
- 1.6.4 — 2026-12-27：`lib/dialogue_md.js`（新）：`organizeForVolume(sourceDir, targetDir)` 自动把数据集里的 7 类官方文本来源（对话分组 → main / context / grouped-dialogues；角色语音 / 其他角色语音；手机短信；关键词候选 / 说话人标签命中 / 普通台词；纯文本）整理为分卷解析器可读的 `01_game_dialogue_md/NN_*.md`（首行篇名、`【分组】`、`场景 N`、每行 `说话人：正文`），同时把设定 / 其他资料原样复制到 `02_设定` / `03_其他`；输出到独立 `courtyard_forge/volume_ready/`（`targetDir` 不能是数据集目录或其子目录；仅清理本工具自己的旧产物；写入 `.courtyard-forge/volume_manifest.json` 记录 `sourceDir/summary/files/copiedFiles/skipped` 与 `README.md`）；整理后用 `parseDialogueScenes(targetDir)` 实际校验。自动选择数据集内的规范子目录作为 `workDir`（如 `cyrene_database/dataset/昔涟_官方文本`：`01_对话` 下 7 个对话文件 → 7 个 Markdown、**542 场 / 约 22.75 万字符**，另有 13 个设定/其他文件原样复制；`raw/` 与 `_work/` 不参与；约 1.7 秒）。`lib/engine.js`：`VERSION='1.6.4'`；`volumeReadyStatus(datasetDir)` / `resolveDialogueRoot(datasetDir)` / `resetDialogueCaches()` / `apiOrganizeVolume()`；`fastPlanFor` 读取 `resolveDialogueRoot(datasetDir)` 并把 `mdDir/usingReady` 写入 plan；`state.volume` 增加 `mdDir/usingReady/ready{dir,exists,usable,direct,sourceDir,sourceSubdir,createdAt,summary}/canAutoOrganize`，`state.fast` 增加 `mdDir/usingReady`；`startVolumeExtraction` / `startFastExtraction` 在缺少 `01_game_dialogue_md` 时先自动整理再继续（`autoNote` 写运行日志）；新增 `POST /api/organize-volume` 与工具 `action="organize-volume"`。前端 `app/app.js`：④ 运行页在 `!volume.available` 时渲染 `.autoVolBox` 与 `#bAutoVolume` 按钮（整理中禁用 + ⏳ 状态，调用 `/api/organize-volume`，成功 toast 并重绘，显示场数/卷数/Markdown 路径与来源）；`sig()` 纳入 volume/fast 的可用与 usingReady 状态；`app/app.css` 新增 `.autoVolBox` 样式。`tests/smoke.mjs`：新增 11 条自动整理与引擎链路断言（fixture 临时文件，不接触真实数据），共 **34 passed / 0 failed**。
- 1.6.2 — 2026-12-27：① 语料页数据集目录输入框旁新增「📁 打开目录（`#bPickDataset`）」，复用 ⑥ 导出页的 `openDirPicker(startPath, opts)` 文件夹浏览器（`GET /api/fs` 列目录、`POST /api/mkdir` 新建文件夹）：标题「选择数据集文件夹」、快捷按钮（工作目录 / 用户主目录 / 此电脑 / 当前填写路径）、确认后把所选路径写回 `#datasetDir`，再由用户点「扫描识别」或「导入到语料库」。`openDirPicker` 不传 `opts` 时行为与原来一致（导出位置 → `#exDir`）。`VERSION='1.6.2'`。
- 1.6.3 — 2026-12-27：修复大目录扫描卡死。`lib/engine.js` 新增 `detectionFresh(dir, mode)`（`worker_threads` 里跑 `detectDataset`，同 key 并发合并，结果写入 `detectCache`）与 `detectionCached(dir, mode)`（`stateView()` 专用：只读缓存，无缓存时返回 `pendingDetection()` 占位并后台扫描，不在主线程扫盘）；`importDirToCorpus` / `apiScan` / `apiOrganize` / `apiImport` / `apiConfig` / `startExtraction` 及 `toolAction` 的 scan / organize / import / set-mode 改为 `await`。`lib/scan.js` 新增 `pendingDetection()`；`detectDataset` 的 `fileList` 最多 300 条（`fileListTotal` 为总数），文本合计超过 `MAX_TOTAL_DOCS`（64MB）时写 `notes` 提示并置 `overTotalLimit: true`。新增 `lib/detect-worker.js`。前端 `ingestStatus` / `viewIngest` / `kindToast` 支持 `pending` 占位与 `overTotalLimit` 超限标签，`bScan` 与模式切换按钮扫描期间禁用并提示。`VERSION='1.6.3'`。
- 1.6.1 — 2026-12-24：把调校后的四区块（名称 / 描述 / 要点，profile 7 点、dialogue 3 点、story 7 点、depth 7 点）写入 `lib/pro.js` 的 `DEFAULT_BLOCKS`，成为全新安装与「恢复默认区块（`/api/config {resetBlocks:true}`）」共用的默认内容；`tools/default_blocks_promoted_20261224.json` 留了一份快照。仓库 `cordis.patch.yml` 不再写死本机 `workspaceDir`（默认 `config: {}`），`resolveWorkspace()` 优先选已有 `courtyard_forge/state.json` 的工作区、其次含 `char_info.md` / `dataset` 的工作区，并支持在 profile 的 `cordis.patch.yml` 里覆盖。补充 MIT LICENSE、.gitignore/.gitattributes、GitHub Actions CI、`tests/smoke.mjs` 冒烟测试与 `docs/screenshots/` 截图。
- 1.6.0 — 2026-12-23：新增「🧩 分卷全读（推荐 · 默认）」提炼方式（`lib/volume.js`、`POST /api/volume`、工具 `volume`）：把 `dataset/01_game_dialogue_md` 的 605 场对话按篇切成 20 卷（每卷 ≤ 48,000 字符，不跨文件、不切断单场）→ 每卷一次调用让模型逐场写引用 `[场景 Sxxxx]` 的证据笔记 → `citedSceneIds()` 用正则对照 605 个合法编号核对「逐场笔记覆盖率」→ 对未被引用的场次打包补读（最多 4 轮、最多 35% 场次）→ 全部笔记 1 次归并成稿 → 对成稿再统计引用覆盖率。报告写 `courtyard_forge/volume_report.json`，并随 `state.volumeReport`、`job.volume` 下发；⑤ 结果页顶部显示「📊 分卷全读 · 引用覆盖率核对」卡（逐场笔记覆盖 → 补读次数/场次 → 补读后覆盖 → 成稿引用覆盖、仍未覆盖清单、耗时、笔记数/字数、成稿字数）。④ 运行页改为「提炼方式（三选一）」单选：🧩 分卷全读（推荐 · 默认）／⚡ 取样提取（极速）／🧱 全量提取（分块，标注「时间与费用极高，不推荐」）；`state.settings.runMode` 默认 `volume`。仅当数据集含 `01_game_dialogue_md/` 且角色名能匹配到场景时分卷可用。
- 1.5.1 — 2026-12-23：导出预览改为独立浮层窗口（`#pvLayer` / `.pvWin`）：`openPreviewWin(dir,file)` 每次点击新建窗口、各自「复制全文 / 下载 / ✕」，可拖标题栏（限制在视口内、双击复位居中），Esc 关闭最上层；不再受主界面轮询 `render()` 影响而跑到页面底部。`VERSION='1.5.1'`。
- 1.5.0 — 2026-12-23：导出格式改为下拉选择（`all` 或单格式）；`md` 改为四个分区各自一份独立 Markdown（`01_角色信息提炼_<名>.md` … `04_角色深度设计_<名>.md`）；新增可选导出文件夹（`state.settings.exportDir`、`outDir` 参数、`/api/fs`、`/api/mkdir`、内置「选择导出文件夹」弹窗、`恢复默认`）；自定义目录导出的文件直接放在所选文件夹并同样进入历史导出记录（标「自定义目录」，`id` 为目录路径，支持预览与打开目录）。
- 1.4.0 — 2026-12-23：⑥ 导出页新增「历史导出记录」：枚举所有带 `manifest.json` 的导出目录（`listExportHistory()`、`GET /api/exports`、`POST /api/reveal`），记录条可展开文件明细、预览/下载文件、复制路径、在文件管理器打开目录；运行类型从 `runs/<runId>/meta.json` 读取。
- 1.2.0 — 2026-12-23：新增「⚡ 极速直读」（`lib/fast.js`、`POST /api/fast`、工具 `fast`）：每区块 1 次模型调用，story 整本 605 场对话一次成稿，dialogue/depth/profile 分层抽样；`targetChar`（v1.3.0）绑定提炼对象并让抽样随角色变化；`/api/cancel` 与阶段保存（v1.1.1）。

以下为早期版本：

- 1.0.0 — 2026-12-21：首个版本。以 Pro 清洗/解析/四区块/分层归并/质量审核/版本 diff/五格式导出为核心，新增数据集识别与自动整理、语料库、模型选择、独立 HTTP 端口、DSH 侧栏 iframe、agent 工具。
- 1.1.0 — 2026-12-21：数据集识别改为两模式（loose 散装目录默认 / structured 规范目录），目录结构简化为 `01_对话` / `02_设定` / `03_其他` + `README.md`；新增 `datasetSpecMarkdown()` 与 `/api/spec`、工具 `spec` / `set-mode`，界面加滑动开关、目录内文件清单与整理说明下载；状态包去掉 `records` 并精简清洗展示。
