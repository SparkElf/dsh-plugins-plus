# Cockpit Copilot（驾驶舱血缘感知问一问）

设计状态：已批准开工（lead 派工 cockpit-copilot-lineage）。实现载体：`@sparkelf/dsh-artifact-app` 0.1.5 + DataOps artifact runtime SDK。本文档中英双章按仓规同步维护。

## 中文

### 1. 背景与目标

驾驶舱（artifact-app）目前只「看」不能「问」：自研产物是静态 baked 数据，SQL 只活在生成会话的 `execute_sql` 调用里，产物 HTML 不带血缘；用户看到一块指标想追问口径、环比、下钻构成时，只能回到对话重新描述。本设计给驾驶舱加一个**血缘感知的浮窗 copilot**：hover 语义块浮现「问一问」指示按钮，点击弹出锚定块边的浮窗，预设问题 chips + AI 即时推荐问题，回车或点 chip 后以该块声明的 SQL 为种子改参重跑 `execute_sql`，真值表 + 流式解释回浮窗，追问在同一 ephemeral 会话内续。数字全部来自 SQL 真值，模型只负责语言与推理，不做运行期整页解析（数值幻觉）。

### 2. 业界成熟交互案例调研（抄什么）

参考截图存本地 gitignored 目录 `docs/evidence/.local/cockpit-copilot-refs/`（不进公开仓）；来源 URL 如下。

| 产品 | 成熟交互 | 本设计抄的点 | 参考 |
| --- | --- | --- | --- |
| Tableau Pulse | 每条 insight 附 suggested questions；Ask 按钮自由提问；答案=图表+insight+source references+follow-up questions；Breakdown 按维度拆贡献、默认对比上一周期 | 预设 chips（口径/环比/下钻 top3）+ AI 推荐问题 + 答案附真值表与口径来源 + 追问 chips；环比=上一周期对比、下钻=按维度拆贡献 | [Explore Metrics with Tableau Pulse](https://help.tableau.com/current/online/en-us/pulse_explore_metrics.htm)（tableau-pulse-explore.png） |
| Power BI Copilot / Fabric IQ | Copilot pane 回答数据问题；展开 reasoning steps 看生成的 DAX 与数据表；display options 在 visual/table/query 间切换；「Data used」可验证；同会话 follow-up | 回答=流式文本+真值表+可展开的改参 SQL（验证数字来源）；追问同 ephemeral 会话续 | [Ask data questions with Copilot](https://learn.microsoft.com/en-us/power-bi/create-reports/copilot-ask-data-question)（powerbi-copilot-ask.png） |
| ThoughtSpot Spotter | 上下文感知对话：记住初始查询响应追问；自主建议后续问题；主动 surfaced insights；RBAC 治理 | /ask 首帧流式推荐 2-3 条可点问题；追问带上下文；权限沿用 DataOps 资源授权不复制策略 | [ThoughtSpot AI agent Spotter](https://www.techtarget.com/searchbusinessanalytics/news/366615693/ThoughtSpot-AI-agent-Spotter-enables-conversational-BI)（thoughtspot-spotter.png） |
| Amazon Q in QuickSight | Q bar 挂在 dashboard 顶部，自然语言问数→视觉答案；Q 可嵌入第三方页 | 问数入口贴近数据块而非全局聊天窗；嵌入态（share）同样可问，走只读 scoped 通道 | [Asking questions with Amazon QuickSight Q](https://docs.aws.amazon.com/quicksight/latest/user/quicksight-q-ask.html)、[Embedding the Q search bar](https://docs.amazonaws.cn/en_us/quicksight/latest/user/embedding-quicksight-q.html)（quicksight-q-ask.png） |
| CopilotKit CopilotPopup | 浮动 launcher 气泡→overlay 聊天窗，不改页面布局；suggestions 组件；open/onOpenChange 受控 | 浮窗 overlay 不改驾驶舱布局；指示按钮=launcher；popover 受控开合（Esc/外点关） | [CopilotPopup](https://docs.showcase.copilotkit.ai/langgraph-python/prebuilt-components/popup)（copilotkit-popup.png） |
| Intercom Fin Messenger | 角落 launcher 气泡，外观/语言/可见性可配；点开即对话 | 指示按钮=智能体头像+「问一问」文案（头像取 bot-agent 自绘头像库，禁外网素材）；开关控制可见性 | [Customize the Fin Messenger](https://fin.ai/help/en/articles/10697253-customize-the-fin-messenger)（intercom-fin-messenger.png） |
| Notion AI | 块级 hover/空格唤起 AI 菜单，就地写作与问答，不离开上下文 | hover 语义块→块旁浮现指示按钮（块级就地唤起，非全局入口）；移动端长按等价 hover | [Notion AI Guide](https://prismix.dev/guides/notion-ai-guide)（notion-ai-guide.png） |
| Linear Agents | agent 与人类成员并列工作于 issue 上下文；开放 agent 平台 | WebMCP registerTool 标准轨可选开关（默认关）：支持 WebMCP 的浏览器 agent 原生认识「问一问」 | [Agent platform – Linear Docs](https://linear.app/docs/agents-in-linear)（linear-agents.png） |

### 3. 交互规格

1. **hover 语义块**：指针进入带 `data-provenance`（或 `data-query-key`/`data-pivot`）的语义块，块旁右上角浮现指示按钮：bot 头像（bot-agent 头像库 `super` 配方独立副本）+「问一问」文案。指针离开块与按钮即隐藏；按钮自身可 hover 保持。
2. **点击指示按钮**：弹出简易悬浮输入框（popover），锚定块边（优先块右侧，空间不足翻转左/下，随 iframe 滚动与 resize 重定位，块滚出视口即收起）。popover 内容自上而下：块标签与口径摘要、**预设问题 chips**（由 provenance 口径模板生成：口径「这个指标怎么算的？」/环比「环比上一周期变化多少？」/下钻「按维度下钻看 Top3 构成」）、**AI 即时推荐问题**（popover 打开即调 /ask suggest 模式，首帧流式推荐 2-3 条可点 chip）、输入框（回车提交）。
3. **提问**：回车或点 chip → /ask ask 模式 → SSE 流式渲染：改参 SQL（可展开验证）→ **真值表**（execute_sql 真实行）→ 流式文字解释（数字只引用真值表）→ 追问 chips（2-3 条）。追问在同一 ephemeral 会话续（conversationId）。
4. **关闭**：Esc、点击 popover 与指示按钮之外区域、块滚出视口。关闭即中止未完成流（AbortController）。
5. **移动端**：长按语义块（≥500ms）等价 hover+点击，直接打开 popover；touch 滚动取消长按。
6. **降级**：llm 服务不可用 → /ask 503，浮窗显示明确错误，预设 chips 仍可见；无 provenance 的块不浮现按钮。

### 4. 开关控制（不是每个大屏都有浮窗）

- artifact HTML 头部 `<meta name="artifact-app-ai-copilot" content="true">` 为唯一开关，**默认 false（不写 meta）**；生成期由 artifact-app-authoring 技能指导写入（用户明确要「能问」才写）。
- client 组件仅在 iframe 文档 meta 开启时挂载 copilot overlay（监听器、指示按钮、popover 全部不挂载于关闭态）。
- 服务端 /ask 同样校验 meta：未开启的 artifact 拒绝（409），防绕过 UI 直调。
- WebMCP `navigator.modelContext.registerTool('ask-metric')` 为可选标准轨，插件 Config `webMcpEnabled` **默认 false**，经 /config 路由下发 client。

### 5. 埋点 schema（统一 context）

浮窗 context 统一两变体，`kind` 判别：

- **sql 变体（自研块）**：`data-provenance='{"resourceRef":"urn:dataops:resource:123","sql":"SELECT month, SUM(amount) AS amount FROM sales GROUP BY month","aggKey":"amount","asOf":"2026-12-08T05:00:00Z"}'`。baked 静态块由生成技能回填当次 `execute_sql` 的 {resourceRef, sql, 聚合口径 aggKey, asOf}；query 块同写。可选扩展字段：`sources:[{resourceRef,alias}]`（多源 query 块）、`label`（块显示名，chips 文案用）、`key`（链 SDK registry）。
- **pivot 变体（托管 Wyn 块）**：`data-pivot='{"dashboardId":"…","datasetId":"…","scenarioId":"…","chartType":"pivotChart|KPI","aggKey":"…","caliber":"…"}'`，坐标来自 Wyn pivot 语义层 API（`api/dashboards/{domainId}`→scenarios→`api/pivot/datasets/schema`→`api/pivot?datasetId`）。由 bi-proxy 注入 bridge 脚本附着（cockpit-embed-blank 接续项）；本轮 /ask 对 pivot 变体显式拒绝「托管块续问通道未开通」，schema 与拒绝路径先落测试。
- **SDK query key registry（兜底）**：runtime `artifactApp.query({sources, sql, maxRows, key})` 新增可选 `key`；查询成功后记 `window.__provenance[key] = {sources, sql, asOf}`（容量上限 64，FIFO 淘汰）。防 LLM 漏写/写错 sql：块带 `data-query-key` 时 client 以 registry 运行时真值优先于手写属性。SDK 不做元素自动绑定（不知道 DOM 映射）。
- **client 解析顺序**：`closest('[data-provenance]')` 属性 → 有 key 且 registry 命中则 registry 的 sources/sql/asOf 覆盖 → 统一 {kind:'sql', resourceRef, sources?, sql, aggKey?, asOf?, label?}；`data-pivot` → {kind:'pivot', …}。

### 6. 最小改动面

| 面 | 改动 | 位置 |
| --- | --- | --- |
| 技能 1 处 | provenance 硬要求 + aiCopilot meta 指导 + query 传 key | `packages/artifact-app/skills/artifact-app-authoring/SKILL.md` |
| SDK 1 处 | query key registry 兜底 | DataOps `backend/src/artifact-app/runtime/artifact-app-runtime.js` |
| client 1 组件 | copilot overlay（core 纯 DOM 逻辑 + React 挂载壳 + standalone IIFE 供 share 壳复用） | `packages/artifact-app/src/client/CockpitCopilot.tsx` + `src/client/copilot/{core,avatar,standalone}.ts` |
| backend 1 endpoint | `/dsh-artifact-app/ask`（登录态）与 `/dsh-artifact-app/share/<token>/ask`（share 态），即派工单 `/api/artifact-app/ask` 的落地面，与 config/token/render 同路由族、吃 per-tab 前缀 | `packages/artifact-app/src/ask.ts`（index.ts / share-routes.ts 各挂一处） |

零新增 MCP/DSH 工具：续问复用现成 DataOps `data.query`（execute_sql）网关。llm 走现成 `ctx.get('llm')` + `agentDefaultModel.currentSelection()`（可选服务结构面，同 system-patrol 先例），不改 DSH 核心。

**SSE 事件格式（AG-UI 子集）**：`RUN_STARTED` / `TOOL_CALL_START|ARGS|END`（toolCallName=execute_sql，args 含改参 SQL）/ `CUSTOM`（name=suggestions|truth-table|follow-ups）/ `TEXT_MESSAGE_START|CONTENT|END` / `RUN_FINISHED` / `RUN_ERROR`。suggest 模式首帧即 `CUSTOM suggestions`。

**ephemeral 会话**：插件实例内存 Map（conversationId → {artifactId, provenance, turns≤8, TTL 30min, 容量 100 FIFO}），不落 DSH 主会话、不落盘；浮窗关闭即弃。

### 7. 数据流（点击→回答）

点击块 → client 读 provenance（SDK registry 兜底）→ POST /ask {artifactId, provenance, question, mode, conversationId?} → 服务端：取 artifact HTML（DataOps 鉴权）→ 校验 meta 开启 → 从 HTML 声明重建 sources 与口径 registry → 校验 resourceRef ∈ 声明源、种子 SQL 命中声明口径（规范化比对）→ llm 以种子 SQL 改维度/过滤/时间窗（只许同 alias）→ SQL 守卫（单句 SELECT/WITH、禁写禁 DDL、alias ⊆ 声明、LIMIT≤200）→ DataOps `data.query` execute_sql 真值（资源权限/alias 覆盖/私有列由 DataOps 权威校验）→ llm 流式解释（数字只来自真值表）→ SSE 回浮窗 → 追问同 conversationId 续。

### 8. 安全

- **scoped 拒跨源**：执行 sources 一律服务端从 artifact HTML 声明重建，绝不信任请求体自带 sources；provenance.resourceRef 不在声明源集合 → 403；种子 SQL 不命中声明口径 → 403。DataOps 仍是资源级权限唯一权威（插件不复制 grant 策略）。
- **share 匿名态**：`/share/<token>/ask` 走 share token peek（不耗次数）+ token↔cockpitId 绑定 + 只读 query 通道 + 每 token 速率限制（Config `askShareRatePerMinute` 默认 6）；数据以分享者 workspace credential 服务（与 shareGateway 同模型）。登录态 /ask 每凭证速率限制（`askRatePerMinute` 默认 12）。
- **凭据禁打印**：token/credential 不进日志、审计、SSE、错误文案；share 审计事件只记 mode 与结果。
- **SQL 守卫**：单语句、SELECT/WITH 开头、禁 INSERT/UPDATE/DELETE/DROP/ALTER/CREATE/TRUNCATE/GRANT/REVOKE/COPY/EXPORT/OUTFILE/CALL/EXEC/ATTACH 等、长度≤4000、LIMIT 上限 200（缺失补、超限改）。
- **iframe 边界**：copilot overlay 渲染在父文档（DSH client / share 壳），iframe 内 HTML 仍走既有 sandbox+CSP；core 只读 iframe DOM 属性与 registry，不向 iframe 注入脚本。

### 9. 验收

- focused 单测：hover 指示按钮出现 / meta 关不挂载 / chips 由 provenance 生成 / 流式回答（mock llm+DataOps）/ scoped 拒跨源 / 种子 SQL 不命中拒绝 / SQL 守卫 / share 速率限制 / SDK registry 记录与淘汰。
- 3091 实机截图（verify-kit + ego-browser）：hover 按钮、popover+chips+AI 推荐、问答流式+真值表；本地留证 `docs/evidence/.local/`，禁公开上传。
- 交接：lead 派另一 worker 用 3000 的 AI 会话生成带 aiCopilot 的新驾驶舱并截图验交互（本任务不做生成）。

### 10. 不做什么（保最小）与接续

不改 DSH 核心 / 不新插件 / 不新 MCP 工具 / 不做 Wyn 坐标 overlay / 不做运行期 LLM 整页解析。pivot 执行通道待 bi-proxy 注入 bridge 落地后接续（复用同 /ask schema，注入脚本附 data-pivot）；JSON-LD provenance 导出为可选后续，不在本轮。

## English

### 1. Background and goal

Cockpits (artifact-app) are view-only today: self-authored artifacts are static baked data, the SQL lives only in the generating session's `execute_sql` calls, and the HTML carries no lineage. A viewer who wants to ask about a metric's caliber, period-over-period change, or drill-down composition must return to the chat and re-describe it. This design adds a **lineage-aware floating copilot**: hovering a semantic block surfaces an "ask" indicator button; clicking opens a popover anchored to the block edge with preset question chips plus AI-recommended questions; Enter or a chip re-runs `execute_sql` with parameters modified from the block's declared seed SQL, and a truth table plus a streaming explanation return to the popover, with follow-ups continuing in the same ephemeral conversation. Every number comes from SQL truth; the model owns language and reasoning only, never runtime whole-page parsing (numeric hallucination).

### 2. Industry interaction survey (what we copy)

Reference screenshots live in the gitignored local directory `docs/evidence/.local/cockpit-copilot-refs/` (never in the public repo); source URLs follow.

| Product | Mature interaction | What this design copies | Reference |
| --- | --- | --- | --- |
| Tableau Pulse | Suggested questions per insight; Ask button for free questions; answers = chart + insight + source references + follow-up questions; Breakdown splits contribution by dimension and compares the prior period by default | Preset chips (caliber / period-over-period / drill-down top3) + AI recommendations + answers with truth table and caliber source + follow-up chips; period-over-period = prior-period comparison, drill-down = contribution by dimension | [Explore Metrics with Tableau Pulse](https://help.tableau.com/current/online/en-us/pulse_explore_metrics.htm) (tableau-pulse-explore.png) |
| Power BI Copilot / Fabric IQ | Copilot pane answers data questions; expandable reasoning steps show the generated DAX and data table; display options switch visual/table/query; "Data used" is verifiable; follow-ups in the same session | Answer = streaming text + truth table + expandable modified SQL (verify number provenance); follow-ups continue the same ephemeral conversation | [Ask data questions with Copilot](https://learn.microsoft.com/en-us/power-bi/create-reports/copilot-ask-data-question) (powerbi-copilot-ask.png) |
| ThoughtSpot Spotter | Context-aware conversation remembers the initial query for follow-ups; autonomously suggests next questions; proactively surfaces insights; RBAC governance | /ask first frame streams 2-3 clickable recommendations; follow-ups carry context; authorization stays with DataOps resource grants, never replicated | [ThoughtSpot AI agent Spotter](https://www.techtarget.com/searchbusinessanalytics/news/366615693/ThoughtSpot-AI-agent-Spotter-enables-conversational-BI) (thoughtspot-spotter.png) |
| Amazon Q in QuickSight | Q bar sits on the dashboard, natural-language questions → visual answers; Q embeds into third-party pages | The ask entry sits next to the data block, not a global chat window; the embedded (share) state asks too, through a read-only scoped channel | [Asking questions with Amazon QuickSight Q](https://docs.aws.amazon.com/quicksight/latest/user/quicksight-q-ask.html), [Embedding the Q search bar](https://docs.amazonaws.cn/en_us/quicksight/latest/user/embedding-quicksight-q.html) (quicksight-q-ask.png) |
| CopilotKit CopilotPopup | Floating launcher bubble → overlay chat window without reflowing the page; suggestions component; controlled open/onOpenChange | The popover overlays without changing cockpit layout; the indicator is the launcher; open state is controlled (Esc/outside click closes) | [CopilotPopup](https://docs.showcase.copilotkit.ai/langgraph-python/prebuilt-components/popup) (copilotkit-popup.png) |
| Intercom Fin Messenger | Corner launcher bubble with configurable appearance/language/visibility; click opens the conversation | Indicator = agent avatar + "问一问" copy (avatar from the bot-agent self-drawn avatar catalog, no external assets); a switch controls visibility | [Customize the Fin Messenger](https://fin.ai/help/en/articles/10697253-customize-the-fin-messenger) (intercom-fin-messenger.png) |
| Notion AI | Block-level hover/spacebar AI menu for in-place writing and Q&A without leaving context | Hover a semantic block → indicator appears beside it (block-level in-place entry, not a global one); mobile long-press is the hover equivalent | [Notion AI Guide](https://prismix.dev/guides/notion-ai-guide) (notion-ai-guide.png) |
| Linear Agents | Agents work alongside humans in issue context; open agent platform | WebMCP registerTool as the optional standard track (default off): WebMCP-capable browser agents natively recognize the ask tool | [Agent platform – Linear Docs](https://linear.app/docs/agents-in-linear) (linear-agents.png) |

### 3. Interaction spec

1. **Hover a semantic block**: entering a block carrying `data-provenance` (or `data-query-key`/`data-pivot`) surfaces an indicator button at the block's top-right: bot avatar (an independent copy of the bot-agent avatar catalog's `super` recipe) plus "问一问" copy. It hides when the pointer leaves both block and button; hovering the button itself keeps it.
2. **Click the indicator**: a simple floating input (popover) opens, anchored to the block edge (right preferred, flipping left/below when space is short, repositioning on iframe scroll and resize, collapsing when the block scrolls out of view). Top to bottom: block label and caliber summary, **preset question chips** generated from provenance caliber templates (caliber "how is this metric computed?", period-over-period "change vs the prior period?", drill-down "top3 composition by dimension"), **AI instant recommendations** (opening the popover calls /ask suggest mode; the first frame streams 2-3 clickable chips), and an input (Enter submits).
3. **Asking**: Enter or a chip → /ask ask mode → SSE streaming render: modified SQL (expandable for verification) → **truth table** (real execute_sql rows) → streaming explanation (numbers cite the truth table only) → follow-up chips (2-3). Follow-ups continue the same ephemeral conversation (conversationId).
4. **Closing**: Esc, clicking outside the popover and indicator, or the block scrolling out of view. Closing aborts any in-flight stream (AbortController).
5. **Mobile**: long-press (≥500ms) on a semantic block equals hover+click and opens the popover directly; touch scrolling cancels the press.
6. **Degradation**: llm unavailable → /ask 503 with a clear popover error, preset chips stay visible; blocks without provenance never surface the button.

### 4. Switch control (not every dashboard gets a popover)

- The artifact HTML head meta `<meta name="artifact-app-ai-copilot" content="true">` is the only switch, **default false (meta absent)**; the artifact-app-authoring skill guides writing it at generation time (only when the user explicitly wants asking).
- The client component mounts the copilot overlay only when the iframe document's meta is on (listeners, indicator, popover all stay unmounted in the off state).
- The server /ask validates the same meta: an artifact without it is refused (409), preventing direct calls that bypass the UI.
- WebMCP `navigator.modelContext.registerTool('ask-metric')` is the optional standard track; plugin Config `webMcpEnabled` **defaults false** and reaches the client through the /config route.

### 5. Instrumentation schema (unified context)

The popover context has two variants discriminated by `kind`:

- **sql variant (self-authored blocks)**: `data-provenance='{"resourceRef":"urn:dataops:resource:123","sql":"SELECT month, SUM(amount) AS amount FROM sales GROUP BY month","aggKey":"amount","asOf":"2026-12-08T05:00:00Z"}'`. Baked static blocks backfill the generating `execute_sql`'s {resourceRef, sql, aggregation caliber aggKey, asOf}; query blocks write the same. Optional extensions: `sources:[{resourceRef,alias}]` (multi-source query blocks), `label` (block display name for chip copy), `key` (links the SDK registry).
- **pivot variant (managed Wyn blocks)**: `data-pivot='{"dashboardId":"…","datasetId":"…","scenarioId":"…","chartType":"pivotChart|KPI","aggKey":"…","caliber":"…"}'`, coordinates from the Wyn pivot semantic-layer API (`api/dashboards/{domainId}`→scenarios→`api/pivot/datasets/schema`→`api/pivot?datasetId`). Attached by the bi-proxy injected bridge script (the cockpit-embed-blank follow-up); this round /ask explicitly refuses the pivot variant with "managed-block follow-up channel not open yet", landing the schema and refusal path under test first.
- **SDK query key registry (fallback)**: the runtime `artifactApp.query({sources, sql, maxRows, key})` gains an optional `key`; after a successful query it records `window.__provenance[key] = {sources, sql, asOf}` (capacity 64, FIFO eviction). It guards against the LLM omitting or miswriting sql: when a block carries `data-query-key`, the client prefers the registry's runtime truth over the handwritten attribute. The SDK does no automatic element binding (it does not know the DOM mapping).
- **Client resolution order**: `closest('[data-provenance]')` attribute → if a key exists and the registry hits, the registry's sources/sql/asOf override → unified {kind:'sql', resourceRef, sources?, sql, aggKey?, asOf?, label?}; `data-pivot` → {kind:'pivot', …}.

### 6. Minimal change surface

| Surface | Change | Location |
| --- | --- | --- |
| Skill, 1 place | provenance hard requirement + aiCopilot meta guidance + query key passing | `packages/artifact-app/skills/artifact-app-authoring/SKILL.md` |
| SDK, 1 place | query key registry fallback | DataOps `backend/src/artifact-app/runtime/artifact-app-runtime.js` |
| Client, 1 component | copilot overlay (pure-DOM core + React mount shell + standalone IIFE reused by the share shell) | `packages/artifact-app/src/client/CockpitCopilot.tsx` + `src/client/copilot/{core,avatar,standalone}.ts` |
| Backend, 1 endpoint | `/dsh-artifact-app/ask` (signed-in) and `/dsh-artifact-app/share/<token>/ask` (share), the mounted form of the assignment's `/api/artifact-app/ask`, in the same route family as config/token/render and riding the per-tab prefix | `packages/artifact-app/src/ask.ts` (mounted once each in index.ts / share-routes.ts) |

Zero new MCP/DSH tools: follow-ups reuse the existing DataOps `data.query` (execute_sql) gateway. The llm goes through the existing `ctx.get('llm')` + `agentDefaultModel.currentSelection()` (optional structural service faces, the system-patrol precedent); no DSH core change.

**SSE event format (AG-UI subset)**: `RUN_STARTED` / `TOOL_CALL_START|ARGS|END` (toolCallName=execute_sql, args carry the modified SQL) / `CUSTOM` (name=suggestions|truth-table|follow-ups) / `TEXT_MESSAGE_START|CONTENT|END` / `RUN_FINISHED` / `RUN_ERROR`. Suggest mode emits `CUSTOM suggestions` as its first frame.

**Ephemeral conversations**: a plugin-instance in-memory Map (conversationId → {artifactId, provenance, turns≤8, TTL 30min, capacity 100 FIFO}), never in the DSH main session list and never on disk; closing the popover discards it.

### 7. Data flow (click → answer)

Click a block → the client reads provenance (SDK registry fallback) → POST /ask {artifactId, provenance, question, mode, conversationId?} → server: fetch the artifact HTML (DataOps authorizes) → validate the meta is on → rebuild sources and the caliber registry from the HTML declarations → validate resourceRef ∈ declared sources and the seed SQL hits a declared caliber (normalized comparison) → the llm modifies dimensions/filters/time window from the seed SQL (same aliases only) → SQL guard (single SELECT/WITH statement, no writes/DDL, aliases ⊆ declarations, LIMIT≤200) → DataOps `data.query` execute_sql truth (resource permissions, alias coverage, private columns validated authoritatively by DataOps) → the llm streams the explanation (numbers from the truth table only) → SSE back to the popover → follow-ups continue under the same conversationId.

### 8. Security

- **Scoped cross-source refusal**: execution sources are always rebuilt server-side from the artifact HTML declarations, never trusted from the request body; a provenance.resourceRef outside the declared set → 403; a seed SQL that hits no declared caliber → 403. DataOps remains the sole authority for resource-level permissions (the plugin replicates no grant policy).
- **Anonymous share state**: `/share/<token>/ask` uses share-token peek (no use counted) + token↔cockpitId binding + the read-only query channel + a per-token rate limit (Config `askShareRatePerMinute`, default 6); data is served through the issuer's workspace credential (the shareGateway model). Signed-in /ask rate-limits per credential (`askRatePerMinute`, default 12).
- **Credentials never printed**: tokens/credentials never enter logs, audit, SSE, or error copy; share audit events record only mode and outcome.
- **SQL guard**: single statement, SELECT/WITH leading, INSERT/UPDATE/DELETE/DROP/ALTER/CREATE/TRUNCATE/GRANT/REVOKE/COPY/EXPORT/OUTFILE/CALL/EXEC/ATTACH etc. forbidden, length≤4000, LIMIT ceiling 200 (appended when missing, rewritten when over).
- **iframe boundary**: the copilot overlay renders in the parent document (DSH client / share shell); the iframe HTML keeps the existing sandbox+CSP; the core only reads iframe DOM attributes and the registry, injecting no script into the iframe.

### 9. Acceptance

- Focused unit tests: hover indicator appears / meta off mounts nothing / chips generated from provenance / streaming answer (mock llm+DataOps) / scoped cross-source refusal / seed-SQL mismatch refusal / SQL guard / share rate limit / SDK registry recording and eviction.
- Live 3091 screenshots (verify-kit + ego-browser): hover button, popover+chips+AI recommendations, streaming Q&A+truth table; local evidence in `docs/evidence/.local/`, never uploaded publicly.
- Handoff: the lead dispatches another worker to generate a new aiCopilot cockpit through the 3000 AI session and screenshot-verify the interaction (this task does not generate).

### 10. Out of scope (keeping it minimal) and follow-ups

No DSH core change / no new plugin / no new MCP tool / no Wyn coordinate overlay / no runtime LLM whole-page parsing. The pivot execution channel follows once the bi-proxy injected bridge lands (reusing the same /ask schema, the injected script attaches data-pivot); JSON-LD provenance export is an optional later item, not this round.