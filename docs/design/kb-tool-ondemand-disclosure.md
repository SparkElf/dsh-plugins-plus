# 知识库工具按需披露设计（skill-gated 可见性过滤，零新协议）

设计状态：**doc-only 送审，本轮不实施**。任务：tree-0a27e34035874f95 / kb-tool-ondemand-design。

结论先行：知识库插件的 34 个 kb/kg/memory 工具 schema 目前对每个会话全量常驻（权限允许时），字符估约 10.7k token/会话。本方案**不新增注册路径、不引入 MCP、不改任何工具语义**：保留现有「权限披露协调器」作为唯一注册 owner，在其上叠加 DSH 框架原生的**按会话 `ctx.tools.restrict({deny})` 可见性过滤**——默认会话只暴露 5 个高频只读工具，`knowledge-base` / `memory` skill 加载后按映射表放开对应组，守护会话豁免全量。预计默认会话 kb/kg/memory schema 从 34 个降到 5 个，字符量 37,290 → 11,876（−68%）。

## 1. 现状实读

### 1.1 注册面：41 条披露规则（任务口径 34 + workflow 7）

唯一权威清单是 `packages/knowledge-base/src/toolDisclosure.ts:74-151` 的 `KB_TOOL_ACCESS` 策略映射，构造时 `assertCompleteDisclosure`（同文件 467-478 行）强制「每个工具定义必有规则、每条规则必有定义」，漂移即启动失败。按前缀清点：

| 组 | 数量 | 工具 |
|---|---|---|
| kb_ | 20 | search / chunk_get / outline / outline_rewrite / outline_save / vectorize / file_write / file_move / file_delete / file_mkdir / file_extract / config_get / config_update / grant_list / grant_set / audit_list / review_list / review_decide / sync / index_rebuild |
| kg_ | 4 | get / add / set / del |
| memory_ | 10 | search / context / guardian_send / record / scenes / promote_sop / rule_governance / migrate / agents_md / guardian_run |
| workflow_ | 7 | list / publish / update / unpublish / review_list / review_scan / review_decide（**不在本任务 34 口径内，本方案不动**） |

披露分组为 `read / write / manage / publish`（`toolDisclosure.ts:45`），按调用方权限上下文（`/api/ai/review/context` 投影）决定注册与否。

注册接线在 `packages/knowledge-base/src/index.ts:8451-8473`：七个 `create*Tools` 工厂产出全部定义，交给 `createToolDisclosure`，注册接缝是 `registry: { register: definition => host.tools.register(definition) }`；协调器按 Host ctx 存入 `toolDisclosures`（index.ts:3448），即**插件实例级**，多会话共享同一份注册。权限上下文变化/凭据变化触发 `syncToolDisclosure`（index.ts:8538-8558），失败时 fail-closed 全部 dispose（toolDisclosure.ts:405-422）。

一个定义复用事实：`memory_search` 与 `memory_context` 是**同一个定义的两个名字**——`createMemoryContextTool(host, name='memory_search')`（memoryTools.ts:145），`memory_context` 是保留兼容的弃用别名（memoryTools.ts:354-356）。两者 schema 字符量相同，各占一个槽位。

### 1.2 每会话 schema token 估算（字符估法，非实测 tokenizer）

方法：从源码提取每个工具的 `name + description + parameters` 文本（即 `projectToolSchema` 投影进模型 tool list 的内容主体），统计字符数，按英文 JSON 经验比率 3.5 字符/token 估算；保守口径 2.5 字符/token 一并给出。未跑实测 tokenizer（本轮 doc-only、无运行态改动），实现阶段验收须以真实装配投影复测。

| 口径 | schema 字符 | ≈token @3.5 | ≈token @2.5（保守） |
|---|---|---|---|
| 全量 41（权限全满足的调用方） | 40,898 | 11,685 | 16,359 |
| 任务口径 34（kb20+kg4+memory10） | 37,290 | 10,654 | 14,916 |
| 其中 kb20 | 11,638 | 3,325 | — |
| 其中 kg4 | 7,371 | 2,106 | — |
| 其中 memory10（含别名双份 3,609×2） | 14,672 | 4,192 | — |
| **默认 5（本方案）** | **11,876** | **3,393** | 4,750 |
| 默认会话节省（34 口径） | −25,414（−68%） | −7,261 | — |

默认 5 逐项：kb_search 1,867、kb_chunk_get 1,313、kb_outline 1,478、memory_search 3,609、memory_context 3,609（字符）。workflow 7（3,608 字符）不在本方案范围，维持现状。

### 1.3 DSH 工具装配链实读（plus-182 checkout）

`packages/core/tools/src/index.ts`（ToolsService，618 行）是框架原生接缝，关键事实：

1. **注册按 scope 分层**：`register()` 把定义插入调用方 ctx 所属 scope 的层（168-198 行，`scopeOf(this.ctx)`）；插件从宿主 ctx 注册 → 落**全局层**，所有 agent scope 继承。重复注册报错信息明示按 agent 变体应走 `agent.ctx`（62 行）。
2. **模型 tool list 按 scope 装配**：构造器向 `ctx.systemPrompt.tools` 注册装配回调（145-153 行），每个模型步按 `getAll(scope)` 投影 schema——**会话级过滤天然存在装配点**。
3. **`restrict({allow?, deny?})` 是现成的按会话过滤接缝**（273-296 行）：要求 scoped ctx（agent.ctx），对**继承工具**做交集掩码；返回精确 disposer；`deny` 接受任意名字，**可以在工具尚未注册时先行 deny**（267-268 行注释）——这正好覆盖「会话启动早于权限上下文解析」的时序。`allow` 名字必须是已知继承工具，本方案只用 `deny`，不受该约束。
4. **过滤同时作用于可见性与执行**：`visible(scope)` 对每层跑 `admits(name)`（305-321 行）；`execute()` 的 reject 路径对 root 不直接提供、且 `registered(name, agent)` 解析不到的名字返回 `ToolNotFoundError`（UNKNOWN_TOOL，563-572 行）。**被 deny 的工具不仅不出现在 schema，调用也会被拒**——满足「dispose 后不可用」验收。
5. **变更通知现成**：层效果变化自动 `ctx.emit('tools/change')`（121-122 行），restrict 安装/解除即触发，下一步装配自动读到新表面，无需新事件。
6. **scope 生命周期自动清理**：restrict 走 `layers.effect(this.ctx, …)`，agent scope 销毁时 cordis effect 自动释放——**无需引用计数**。

### 1.4 skill 加载钩子链实读

- `skill` 加载工具在 `packages/skill/tool-skill/src/index.ts`（name: 'skill'，121 行）；加载即 `ctx.skills.get(name, lookup)`（179、227 行），并构造持久会话事件源 `SkillInvocationSource { kind: 'skill-invocation', name, form: 'instructions' }`（234 行；类型定义 packages/skill/skill/src/index.ts:151-168）。**skill 加载是已持久化的会话事件，可被订阅，无需新协议**。
- `skills/change`（packages/skill/skill/src/index.ts:664）是**目录变化**事件，不是加载事件，不能用作触发源。
- `modelInvocable` 是 skill 的调用策略位（skill/src/index.ts:137-138），决定 skill 是否可被模型加载，与本方案的「加载后放开工具」正交，不改。
- **按会话挂钩点现成**：agents 服务发 `agent/created` / `agent/disposed` 事件（packages/core/agent/src/index.ts:116-123、210-213、508；dispatch.ts:597 给出 `{ agent }` 载荷形状），setup 回调「receives the full scoped context」。知识库插件已 inject `['agents','agentLoop','agentPresets',…]`（knowledge-base index.ts:296），且守护会话就是插件自己经 `guardianLoop.createAgent(ctx, …)` 创建的（index.ts:8151-8164、8251-8254）——**插件天然知道哪个 agent 是守护会话**。

## 2. 方案对比与推荐（④ 两案）

### 案 A：按会话动态 register/dispose（skill 加载时向 agent.ctx 注册）

skill 加载 → 把对应组工具注册进该会话的 agent scope；会话结束 dispose。

**不推荐**，理由均有实读依据：

1. **制造第二个注册 owner**。权限披露协调器已独占 register/dispose（toolDisclosure.ts:277-351 注释明示「The coordinator owns every tool registration」）。案 A 让会话层也持有注册，同一名字出现全局+会话两份定义，靠「近 scope 遮蔽远 scope」（tools/index.ts:301、340-360）叠加。
2. **破坏 fail-closed 教义**：权限刷新时协调器 dispose 全局定义，但会话 scope 的遮蔽副本仍在——工具表面活过了它的权限证明，正是 toolDisclosure.ts:272-275 明文要防的泄漏。要堵这个洞就得让协调器感知每个会话的注册，等于把插件实例级协调器改成会话级矩阵。
3. **共享插件实例需要引用计数/会话登记簿**：注册、dispose、权限刷新、会话结束四方时序交织，状态与竞态面显著变大，违反「单一 owner、最少状态」原则。

### 案 B（推荐）：全量注册不变 + 按会话 restrict 可见性过滤

注册面完全不动：权限披露协调器仍是唯一注册 owner，注册/ disposed 语义、fail-closed、凭据刷新全部原样。会话级只加一层**视图掩码**：

```
权限披露（注册与否，插件实例级，现状不变）
  → 会话 restrict（可见与否，agent scope 级，本方案新增）
    → execute() 内门控（requireGuardian/dim/proactive，现状不变）
      → DataOps 后端最终授权（现状不变）
```

- 会话启动（`agent/created`）：`agent.ctx.tools.restrict({ deny: KB_SURFACE_34 − DEFAULT_5 })`。deny 名字稳定，先于权限解析安装也成立（§1.3 第 3 条）。
- skill 加载（订阅该会话 `skill` 工具调用事件，读 `args.name`）：按 §3 映射重算 deny 集，**dispose 旧 restrict + 安装新 restrict**（一次替换，两个精确 disposer，无叠加态）。`tools/change` 自动通知，下一模型步装配即见新表面。
- 会话结束（`agent/disposed` / scope 销毁）：restrict 是 scope effect，cordis 自动释放，**零手工清理、零引用计数**。
- 守护会话：插件创建时已知其身份（§1.4），**不安装 deny**，全量表面照旧（仍受权限披露约束）。

**为什么 B 更干净**：restrict 是框架为「按 scope 限制继承工具」原生提供的声明式接缝，自带精确 disposer、自动生命周期、变更通知与执行拒绝；B 不新增注册路径、不新增协议/事件、不新增跨会话状态，新增物只有一张「skill 名 → 放开组」纯数据映射和一个事件订阅。心智模型一句话：**注册管权限，掩码管经济，门控管授权，三层各一个 owner**。

安全定性（对齐本仓 AGENTS.md「单一权威机制」）：restrict 层是 **token 经济层，不是安全边界**。掩码缺失/过期最坏后果是多烧 token，绝不会放行未授权操作——execute() 门控与后端授权不依赖掩码存在。因此本方案不新增任何鉴权语义，也不复制任何权限策略。

## 3. 默认注册集与 skill 触发映射（②③）

### 3.1 默认 5（论证）

| 工具 | 保留理由 |
|---|---|
| kb_search | 知识库主召回，描述明文「Call this first for factual questions」，一切 KB 任务入口 |
| kb_chunk_get | 引用解析必需：系统提示的 kb:// 引用规则要求先解析 token 再引用，任何带引用的回答都要用 |
| kb_outline | kb_search 描述明文要求宽泛/对比类问题先读大纲；只读导航，文档型会话高频 |
| memory_search | 全局约定「每个新任务先 memory_search 召回」，每会话必用 |
| memory_context | memory_search 的弃用别名（同一定义，memoryTools.ts:354-356），现存提示词/skill 仍在调用；默认剔除会让别名调用吃 UNKNOWN_TOOL，故保留兼容。未来去重可再省 3,609 字符，**不在本轮范围** |

排除论证：kg_get（图谱任务必然先加载 knowledge-base skill，随组放开即可）；memory_guardian_send（守护流程会加载 memory skill，普通会话低频）；全部 write/manage 组（低频且技能驱动）。5 ≤ 6，满足任务帽。

### 3.2 触发映射表

| 触发 | 放开的工具（在默认 5 之外） |
|---|---|
| `knowledge-base` skill 加载 | kb 文件组：file_write / file_move / file_delete / file_mkdir / file_extract；大纲写组：outline_save / outline_rewrite；向量化：vectorize；**kg 全组**：kg_get / kg_add / kg_set / kg_del；审核/配置组：config_get / config_update / grant_list / grant_set / audit_list / review_list / review_decide / sync / index_rebuild |
| `memory` skill 加载 | memory 写组：record / scenes / guardian_send / rule_governance / agents_md / migrate / promote_sop |
| 守护会话（插件创建、身份已知） | **不安装 deny**：34 全量常驻（含 memory_guardian_run），仍受权限披露约束 |
| 无 skill 的普通会话 | 仅默认 5 |

粒度决策（披露与任务细稿的差异）：任务希望「kg 组随 knowledge-base 图谱节触发」。实读事实：references/graph.md 是 skill 正文指示用 read 工具读的**文件**，不存在按 reference 的加载事件（skill 加载事件只到 skill 名为止，§1.4）。要做到节级粒度只能去嗅探对特定文件路径的 read 调用——路径耦合、脆弱、且引入新观察协议。故 **kg 组随 knowledge-base skill 整体加载放开**：代价是加载 KB skill 的会话多付 kg4 的 7,371 字符（≈2.1k token），而这些会话本就是图谱/文档操作会话，属合理成本；换来零新协议与稳定触发源。

memory_guardian_run 不在 memory skill 放开列表：它是 manage 组的管理动作（kb:config:manage），仅守护会话全量表面包含；普通会话加载 memory skill 后仍 deny。requireGuardian 类 execute() 门控照常兜底（§4）。

workflow 7 工具：不在 34 口径，不参与映射，维持现有权限披露原样。

## 4. 门控不变（⑤）

以下门控全部位于 execute() 与后端，与注册/可见性时机**正交**，本方案一行不改：

- **requireGuardian**：memory_record / promote_sop / rule_governance / migrate / agents_md 及 scenes 的 sync/update 在 execute() 内校验活的守护会话（toolDisclosure.ts:105-118 注释明示该分工）。普通会话即便加载 memory skill 使工具可见，非守护调用仍被 execute() 拒绝。
- **dim gate**：dims 1–9 整数校验在 execute()（memoryTools.ts:189-194）。
- **proactive gate**：proactive.enabled=false 时主动感知条目退出召回，在 execute()（memoryTools.ts:200-202）。
- **路径级 canRead/canWrite、部门过滤、DataOps 后端最终授权**：toolDisclosure.ts:18-24 的三层分工原样保留。

掩码层失效模式定性：restrict 安装失败 → 该会话退回全量表面（多烧 token，不越权）；restrict 误装到守护会话 → 守护工具吃 UNKNOWN_TOOL（功能故障，由验收 4 拦截）。两者都不产生授权漏洞。

## 5. 验收（⑥，实现阶段执行）

1. **token 对照**：默认会话以 `ctx.tools.getAll(agentScope)` ∩ KB_SURFACE_34 实测计数 = 5；以真实装配投影（projectToolSchema 输出）复测字符/token，对照本文 §1.2 估算（34→5，37,290→11,876 字符）。
2. **skill 触发后可用实锤**：普通会话经 `skill` 工具加载 knowledge-base → 下一模型步 tool list 出现 kb_file_write 等映射工具，并真实调用成功一次（写一个测试文档再删除）；加载 memory → memory_record 可见（非守护调用仍被 execute() 拒，验证门控正交）。
3. **dispose 后不可用**：被 deny 工具直接调用 → UNKNOWN_TOOL（tools/index.ts:563-572 路径）；会话结束 → agent/disposed 后 restrict effect 随 scope 释放，无残留注册（全局注册面不变）。
4. **守护全量不受影响**：守护会话 tool list 含 34 全量（权限满足时），memory_record 真实写入成功；守护会话不安装 deny 的判定有单测覆盖。
5. **ego 实机**：UI 侧经 ego-browser + verify-kit 在 :3091 隔离靶机走「默认会话→加载 skill→工具出现→调用成功」完整用户路径（遵循全局 GUI 约定，禁 Playwright 本地跑）。

测试层级：映射集计算/守护豁免为 focused 单测（既有 vitest runner）；端到端为 ego 系统测试一层。不设冒烟项。

## 6. 不做什么（⑦）

- 不 MCP 化：不引入 MCP server/client、不改工具传输形态（已定 skill-gated 动态注册方向，本方案是其最干净实现）。
- 不改任何工具的名字、描述、参数、输出、execute 语义。
- 不动团队版 ai-knowledge-mcp 暴露面。
- 不新增协议/事件：只用现成 `agent/created`、`agent/disposed`、会话内 `skill` 工具调用事件、`tools/change`。
- 不改权限披露协调器的注册语义与 fail-closed 行为。
- 不动 workflow 7 工具、不做 memory_context 别名去重（另立任务）。

## 7. ADR

- **ADR-1 可见性过滤用 restrict 而非按会话注册**：备选 A（会话级 register/dispose）制造第二注册 owner、破坏 fail-closed、需引用计数；备选 MCP 引入新协议与进程边界。选 B：框架原生 scoped restrict，单注册 owner 不变，零新协议。后果：掩码层是经济层非安全层，须在代码注释与本文件明示。
- **ADR-2 默认集 = 5**：四高频 + kb_outline（描述强制大纲先行）；保留 memory_context 别名兼容。后果：别名双份 schema 成本暂留，去重另议。
- **ADR-3 kg 组随 knowledge-base skill 整体放开**：无按 reference 的加载事件，节级嗅探脆弱。后果：KB skill 会话多付 ≈2.1k token，可接受。
- **ADR-4 守护豁免靠插件自有创建标记**：守护 agent 由插件经 agentLoop.createAgent 创建，身份在创建时已知，不依赖运行时嗅探。后果：须保证标记先于 agent/created 处理可用（实现阶段验证时序）。

## 8. 实现任务清单（本轮不实施）

1. `toolDisclosure.ts`：新增 `KB_SURFACE_NAMES`（34）、`DEFAULT_SURFACE`（5）、`SKILL_ACTIVATION`（skill 名 → 放开名单）纯数据导出，全部从 KB_TOOL_ACCESS 派生或与其同处维护，构造期断言与策略映射一致（沿用 assertCompleteDisclosure 模式）。
2. `index.ts`：`agent/created` 监听 → 非守护 agent 安装 deny restrict；订阅该会话 skill 加载事件 → 替换 restrict；守护创建路径打标记。监听附着点（ctx.on 与 agents 服务载体的事件传播）实现时以 dispatch.ts 实际发射路径验证。
3. focused 单测：映射集计算、守护豁免、deny 先于注册安装、替换幂等。
4. ego 系统测试 + §5 实测 token 对照，PR 附证据。

依赖序：1 → 2 → 3 → 4，单模块（knowledge-base 插件）内收敛，无跨仓改动；DSH 基座零改动（全部接缝现成）。

## 9. 证据索引

| 断言 | 出处 |
|---|---|
| 41 条披露规则 / 34 口径 / 分组 | dsh-plugins-plus packages/knowledge-base/src/toolDisclosure.ts:74-151、45 |
| 注册接线 / 插件实例级协调器 / 刷新触发 | packages/knowledge-base/src/index.ts:8451-8473、3448、8538-8558 |
| memory_search/context 同定义别名 | packages/knowledge-base/src/memoryTools.ts:145、354-356 |
| dim/proactive 门控在 execute | packages/knowledge-base/src/memoryTools.ts:189-194、200-202 |
| 守护 agent 由插件创建 / inject agents | packages/knowledge-base/src/index.ts:296、8151-8164、8251-8254 |
| scope 分层注册 / 按 scope 装配 / restrict / UNKNOWN_TOOL / tools/change | plus-182 packages/core/tools/src/index.ts:62、145-153、168-198、273-296、305-321、563-572、121-122 |
| skill 加载事件源 / skills/change 是目录事件 / modelInvocable | plus-182 packages/skill/tool-skill/src/index.ts:121、179、227-234；packages/skill/skill/src/index.ts:151-168、664、137-138 |
| agent/created / agent/disposed 事件 | plus-182 packages/core/agent/src/index.ts:116-123、210-213、508；dispatch.ts:597 |

字符估口径：name+description+parameters 源码文本字符数，@3.5 与 @2.5 双比率；未跑实测 tokenizer，实现阶段以装配投影复测。本仓无 check-docs-health 脚本，等效自检：引用路径存在性脚本校验 + 结构人工复核（随 PR 提交）。