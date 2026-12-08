# 记忆实证驱动整理与分层建模（Memory Evidence-Driven Reorg & Hierarchy）

设计状态：待 lead 审（研究 + 设计文档，本 PR 不改任何运行行为）。实现载体：`@sparkelf/dsh-knowledge-base`（memoryStore / graphStore / scenes / guardian）。本文档中英双章按仓规同步维护。代码证据均指向 `packages/knowledge-base/src/`（下文简写 `src/`）与 `packages/knowledge-base/skills/memory/`；联网来源全部于 2026-12-09 实际抓取核实（HTTP 200），不凭记忆列链接。

## 中文

### 1. 用户定调（字面）与范围

遗忘必须**实证触发**。信号 = 没召回到 / 召回搜索次数过多 / 召回牛头不对马嘴 / 语义难召回 / 关键词干扰 → **先试整理**（优化图谱场景 / 分类 / 存放、场景检索词、知识片段检索词、知识整理）→ 整理后仍不好且相同问题再现 → 才考虑遗忘。**禁固定阈值定死**。

本设计只做四件事：① 把五信号扩成可判据的反馈场景清单；② 定「实证信号 → 整理优先 → 复发才遗忘」流水线并与现有 supersede / archived / forget 三动作衔接；③ 评估整理流程是否技能化及落点；④ 核证现有 graph-json 模型能否表达场景 / 任务 / 主题的层次包含，给边类型方案、场景树、自上而下检索路由与平聚类迁移路径；⑤ 联网核实可借鉴的层次记忆 / 知识图谱工作。**不改运行行为**：不动召回引擎、不动聚类常数、不新增工具、不新增调度器、不自动遗忘。

术语大白话：召回 = 把记忆搜出来给模型用；FTS/BM25 = 全文关键词检索及其相关性打分（词面命中，不懂同义）；场景（scene）= 记忆图谱里一个语义主题节点（项目 / 领域 / 任务事件），正文是检索线索词（cues），用 `has_member` 边挂成员条目；supersede = 旧条目标记「被替代」但文件保留；archived = 标记「归档」不进召回；forget = 真删除并留墓碑审计。

### 2. 现状核证（代码事实，带出处）

**召回链路（纯词面，无向量）**：`memory_search` → `searchPersonalMemory`（`src/index.ts:8085`）先 `syncKnowledgeIndex()` 增量同步索引，再 `searchMemoryIndex`（与 `kb_search` 同套 FTS/BM25，topK 200，按 ownerId 限定本人条目）返回排序 entryId；`src/memoryContext.ts:609,656` 是这条接缝。**个人记忆召回今日没有向量通道**：`vectorIndex.ts` / `vectorIndexStats`（`src/index.ts:6666`）只服务知识文档，不服务记忆条目。两阶段召回：第一轮只回场景摘要（id/title/cues/成员数）+ 关键词命中片段 snippet，不展开成员全文（`src/memoryContext.ts:728-740`）；场景提分 = 命中查询词个数（`src/memoryContext.ts:826`），archived 场景排除，成员关系读 `has_member` 边、无图时回退文档 `sourceRefs`。**跨场景 1-hop 扩展不是自动的**：`memoryContext.ts` 无沿总图 links 自动扩展的代码，guardian 准则里的「召回时 1-hop 扩展」靠 agent 手动 `kg_get`。

**场景层（平聚类，无层次）**：`clusterMemoryScenes`（`src/memoryScenes.ts:412`）是并查集平聚类：同会话或共享语义 entities/tags + 7 天窗（`SCENE_LINK_WINDOW_MS`，:79）+ 内容 Dice 相似下限 0.08（`SCENE_CONTENT_LINK_MIN`，:94；Dice = 两串共有词占比，确定性护栏不是语义权威）；单簇 ≤12 成员（:81）超限按子主题→时间桶→会话→均衡块递归拆分；≥2 成员才成景（:83）；严格轮未归属的走一轮宽松残余轮。场景 id = 成员路径排序哈希（:377），成员不变则 id 与精修 cues 稳定。**成员归属以内容语义为准，守护 LLM 终判**（:17-31）；已精修 / 自建场景（origin=mixed）成员以 `sourceRefs` 为权威，`syncScenes` 不覆写（`src/memoryGraphWriter.ts:414-515`）：多数重叠的结构簇记入 `deferred`，空成员自建场景自动 `status: archived`，`update` 精修即复活。sync 返回 `archived / inherited / deferred / unassignedEntries / unassignedPaths`（`src/memoryRecordTool.ts:541-561`，未归属 ≥5 提示按主题 create）。**sync 保留非 `has_member` 边**（`src/memoryGraphWriter.ts:875`）——自定义层次边不会被派生同步冲掉。

**图谱模型（graph-json）**：节点类型是封闭枚举 `policy|fact|procedure|case|skill|decision|topic`（`src/graphModel.ts:35`），场景节点用 `topic`。边 = `{id, from, to, type: string, doc?}`（:59），**type 是自由字符串，仅校验非空**（`src/graphTools.ts:2834,3319`）；manifest 是拓扑权威，边文档 front matter 的 type 与 manifest 不一致时以 manifest 为准（`src/graphModel.ts:1059-1062`）。唯一被保留的结构边类型是 `has_member`（`src/memoryGraphWriter.ts:75`）；跨场景关系走总图 cross-graph links（自由 type）。**没有树不变量校验**：issue 码只有 missing-node / missing-edge-doc / duplicate-id / unknown-endpoint（`src/graphModel.ts:113`），无单亲 / 无环 / 深度约束；仅总图拒绝自环（`src/graphTools.ts:2824`）。存储是嵌入式 Relate 单文件 `.graphs/<id>/graph.rl`（`src/graphStore.ts:41-42`，`@relate/relate`）。个人记忆图谱 id=`personal-memory`、名「个人记忆图谱」，**画布默认视图已是 `layout: 'hierarchy', direction: 'TB'`**（`src/memoryGraphWriter.ts:71,910`）——层次渲染能力现成，缺的是层次数据与路由。

**三动作与审计 / 回滚**：条目生命周期 `status: active|superseded|archived` + `supersededBy`（`src/memoryTypes.ts:116-118`）；supersede 保留旧文件置 superseded 指向新条（`src/memoryStore.ts:887-901`）；forget 先追加墓碑再真删（`src/memoryStore.ts:1289-1295`），墓碑落 `遗忘记录.md`（`MEMORY_FORGET_MARKER`，字段 id/type/path/forgottenAt/sourceLabel/summary，:1683-1700），dream 尊重删除不重新抽回。审计面现成四件：`记忆日志/YYYY-MM-DD.md`（按时间追加的原始抽取 + 审计，:6）、`遗忘记录.md`（:11）、`记忆写入审计.md`（原子写 + meta 回滚双失败时留 entry_json 可无损恢复，:98,836-843）、个人 scope Git 提交（dream pre/post 恢复点，guardian.md:94-102）。元信息权威在 SQLite `kb_memory_meta`，治理计数权威在 `kb_rule_governance`。

**治理计数 ≠ 遗忘通道**：`ruleGovernance.ts:41-65` 有阈值（滑动窗 + 半衰减，默认 miss>3 / violation>3 / 30 天窗，guardian.md:122），超阈产生 enforced/promoted，**只是 AGENTS.md 内化候选证据**（:319-326），不注入 system prompt、不触发遗忘。guardian 准则明确「评判价值不做机械计数」（memory SKILL.md；guardian.md:80-86）。**本设计的整理 / 遗忘触发不得复用这套计数门**。

**触发器与写入者**：idle（turn/end 后 30 分钟去抖）/ compaction（即时）/ dream（schedule new_once）/ manual / 存储报错（`src/memoryTriggers.ts:8-14,27`）；guardian turn 结束后 Host 侧自动 scene sync（:63）。**守护会话是唯一写入者**，抽取 / SOP 评估子代理只产带证据的判断（memory SKILL.md）；guardian 是标准会话 + preset 组合挂核心工具（`src/guardianSession.ts:78-80`），不建队列不建调度器，guardian.md:9 明令不得另建 dream 任务。

### 3. 交付① 反馈场景扩展清单（信号 × 证据来源 × 触发后动作）

证据来源全部是**现成字段 / 日志 / 审计**，不新增每会话埋点；guardian 每轮 dream 扫描活跃会话时顺带采集（复用 guardian.md:108 的同一次扫描）。动作分三级：**整理**（reorg：场景 / cues / 成员 / 分类 / 存放 / 正文）、**重归纳**（re-induct：重写标题 / cues / 正文使其自包含可召回）、**候选遗忘**（forget-candidate：仅登记候选 + 证据，绝不自动执行；执行须满足 §4 复发门且走用户授权口径）。

用户五信号（判据化）：

| # | 信号 | 判据（证据存在性，非计数门） | 证据来源（现成） | 触发后动作 |
| --- | --- | --- | --- | --- |
| S1 | 没召回到 | 某任务需要某记忆但 `memory_search` 返回空 / 无相关条目，而该记忆确已存在（按 path/标题可定位） | 源会话 `session_event_search` 的 memory_search 工具调用 + 结果；`memory_search` 返回 total/hasMore（`src/memoryTools.ts:217-240`）；`kb_memory_meta` active 行 | 整理：补 cues/aliases 中英同义触发词、修标题、必要时 `memory_scenes(create/update)` 归位；重归纳正文 |
| S2 | 召回搜索次数过多 | 同一任务内反复换关键词搜同一主题（多次 memory_search 仍靠 snippet 拼凑），说明词面缺口或场景分裂 | 源会话事件序列里同主题多次 memory_search 调用与查询词；场景摘要命中情况 | 整理：合并同义场景、补别名 cues、把分散条目归到一个语义主题；**不以「搜了 N 次」定阈值**，以「换词仍难命中」这一事实判 |
| S3 | 召回牛头不对马嘴 | 命中并引用了某条目，但用户当场否定 / 纠正「不是这个 / 这不对」 | 源会话用户负反馈消息 + 该轮 memory_search 结果引用（事件可定位）；guardian.md:108 负反馈采样 | 先重归纳：修条目正文 / 标题 / cues 使其语义准确；若属误归组则 `update memberPaths` 移走；**复发**才登记候选遗忘 |
| S4 | 语义难召回 | 内容相关但词面不命中（同义 / 跨语言 / 上位词），FTS 词面缺口 | 同 S1/S2 证据 + 条目正文与查询词比对（guardian LLM 语义判断）；记忆召回无向量通道（§2），故这是词面缺口不是向量问题 | 整理：cues/aliases 补中英别名 / 同义触发词（guardian.md:70 硬要求）；重归纳标题承担检索 |
| S5 | 关键词干扰 | 通用词 / 类型词（踩坑 / 事实 / dream / idle 等 facet）命中大量无关条目，噪声压过主题 | memory_search 结果里类型 facet 命中占比；`isTypeFacetToken`（`src/memoryScenes.ts:103-111`）已把类型词排除出聚类，但召回 snippet 仍可能命中 | 整理：标题去内部词 / 类型词（guardian.md:60-62），cues 用主题语义词；场景标题禁纯类型名（工具已拒绝，`src/memoryScenes.ts:122`） |

扩展信号（除五信号外应触发整理 / 重归纳的条件）：

| # | 信号 | 判据 | 证据来源（现成） | 触发后动作 |
| --- | --- | --- | --- | --- |
| E1 | 同义场景分裂 | 多个场景标题 / cues 指向同一语义主题（如「盒子链路排障」与「盒子部署与品牌」分裂），成员可互相归属 | `memory_scenes(list)` 的 id/title/cues/origin/members（`src/memoryGraphWriter.ts:721`）；sync `deferred`（多数重叠簇）；场景 id 哈希随成员漂移而变（`src/memoryScenes.ts:377`） | 整理：合并到一个语义主题（`update memberPaths` 并集去重 ≤12），另一个归档或改名为子主题；跨主题关系走总图 link |
| E2 | 场景成员语义漂移 | 场景内某成员正文与主题不符（「让买西瓜结果买鸡蛋」，guardian.md:143） | `memory_scenes(get)` 逐成员正文；用户负反馈事件 | 整理：`update memberPaths` 移到正确主题或 `create` 新主题；审计表留痕（成员 / 原场景 / 判定 / 新场景） |
| E3 | 检索命中但答案被否（S3 的持久形态） | 同一失败模式在整理后再次出现：引用了条目仍被用户否定 | 前后两轮源会话事件对比（整理前 S3 证据 + 整理后同主题负反馈）；day doc 审计行 | 重归纳优先；**整理后复发**才登记候选遗忘（§4），不自动删 |
| E4 | 跨场景重复条目 | 同一成员 path 出现在多个场景的 `has_member` 边 | `kg_get` 边遍历 / `listScenes` members 交集 | 整理：归一主场景，其余用总图 cross-graph link 表达关联，不重复挂成员 |
| E5 | 来源会话归档后场景悬空 | 场景 cues 依赖的 sourceSession 已归档 / 不可读（如 group-room 不在守护可读作用域，lesson mem-d3ec5a68） | 场景 cues 的「来源会话任务」行；`session_search` 可用性；守护可读作用域 | 整理：cues 去 session 依赖、补语义主题别名（场景是语义主题不是会话容器）；**不自动遗忘成员**（记忆价值不随会话归档消失） |
| E6 | cue 词过期 / 未精修 | 场景仍是派生草稿：标题 `场景：… 等 N 片段` + cues 含「本 cues 为派生草稿」提示行，或 origin=ai 未精修 | `listScenes` title 模式 + origin（`src/memoryScenes.ts:428-443` 草稿模板） | 重归纳：`update` 改语义主题标题 + 补中英别名 cues（guardian.md:147） |
| E7 | 向量 / FTS 分歧大（**条件适用**） | 知识文档通道：向量召回与 FTS 召回结果差异大，或向量索引过期 / 模型不一致 | `vectorIndexStats`（`src/index.ts:6666`）vs FTS 命中；`kb_vectorize` dryRun/rebuild 报告。**记忆通道今日纯 FTS 无向量（§2），此信号对记忆暂不适用**，未来若引入记忆向量才启用 | 知识通道：定向 `kb_vectorize(rebuild)` / 重生成摘要；记忆通道：仅登记「词面缺口」走 S4 整理 |
| E8 | 未归属堆积 | sync 返回 unassignedPaths 非空且 ≥5（现成提示线，是结构护栏不是遗忘门） | `src/memoryRecordTool.ts:554-561` | 整理：按内容主题 `create` 语义场景，不让记忆长期堆在场景层外 |
| E9 | 过宽场景 | 自建场景成员 >12（`SCENE_MAX_MEMBERS` 是派生护栏，自建超限靠守护拆） | `listScenes` members.length | 整理：`create` 细场景 + `update` 旧场景 memberPaths 拆细 |
| E10 | 空场景 / 零可解析成员 | sync 自动 `status: archived`（已处理），或成员文件被删致边悬空 | sync `archived` 数组（`src/memoryGraphWriter.ts:504-506`）；`kg_get` missing 标记 | 已自动归档；复活走 `update`；悬空边修指向，不遗忘条目 |
| E11 | 替代链断裂 / 孤儿 | `supersededBy` 指向不存在 id，或文件孤儿 / meta 缺行 | `memoryRecovery.ts` 恢复遍；`kb_memory_meta` join md；`记忆写入审计.md` entry_json | 整理：修复替代链 / 补 meta（`memory_migrate` 恢复孤儿），**不借修复删改记忆** |
| E12 | 治理归因拿不准堆积 | `memory_rule_governance` 返回 unattributed 观测 | 治理工具返回（guardian.md:119） | 问主人确认后以显式 ruleId 重提；**这是规则交付观测，不是遗忘信号** |
| E13 | 凭据引用失效 / 隐私升级 | 条目 credentialRef 指向已删凭据，或内容应升级 privacy | 条目 credentialRef + 凭据管理器；privacy 分级（guardian.md:167-174） | 整理：更新引用 / 升级 privacy；确需删除走用户授权 forget，不自动 |
| E14 | 场景 id churn（精修丢失风险） | 成员微变致哈希 id 变，派生簇声称已精修场景 | sync `inherited`/`deferred`（`src/memoryGraphWriter.ts:434-451` 多数重叠继承） | 整理：继承机制已保精修；审计观察 id 漂移，必要时 `update` 固化成员 |

### 4. 交付② 流水线：实证信号 → 整理优先 → 复发才遗忘

```
[0 采集] dream/idle 扫描活跃会话（复用同一次扫描，无新埋点）
   └─ 顺带读 memory_search 调用/结果、用户负反馈、sync 返回、listScenes、治理返回
[1 登记] day doc 审计行：信号编号 | 证据指针(会话/事件/条目path/场景id) | 初判
[2 整理优先] reorg / re-induct（§3 动作列）：场景合并/拆分/改名/归位、cues+aliases、
   成员 memberPaths、条目正文自包含、分类与存放、替代链修复
   └─ 写审计：改了什么、依据哪条证据；Git post 恢复点
[3 复发判定] 整理后，同一问题是否再现？
   └─ 「同一问题」= 同主题 + 同失败模式（语义判定，守护 LLM 比对前后证据对），
      不是「又搜了 N 次」「又过了 N 天」。无复发 → 结案，继续观察。
[4 候选遗忘] 仅当「整理后复发」成立，且属用户要求删除 / 偏好过期 / 长期低价值
   └─ 登记 forget-candidate + 证据对（整理前/后）；执行走用户授权口径，不自动删
[5 三动作择一] 有替代者 → supersede（旧条保留可审计）
   无替代者但过时 → archived（不进召回，可复活）
   整理+复发仍无效且低价值/用户要求 → forget（真删 + 遗忘记录.md 墓碑）
[6 审计/回滚] Git pre/post（个人 scope）+ 墓碑 + 记忆写入审计.md + memory_migrate(rollback)
```

**与现三动作衔接**（guardian.md:53 口径不变）：supersede 不是删除，旧条保留文件置 `status=superseded`+`supersededBy`，召回只读 active，替代链可审计；archived 给「过时但无替代者」的条目与空场景；forget 是最后手段，真删并写清原因，dream 不重新抽回。**优先级 supersede > archived > forget**：能替代不归档，能归档不真删。

**无硬阈值原则**（用户字面「禁固定阈值定死」）：
- 所有触发是**证据存在性判定**（有没有这条失败证据），不是计数门（不数次数、不设评分阈值、不按天数定死）。
- 「复发」是**语义同一性**判断：同主题同失败模式在整理后再次出现，由守护 LLM 比对登记的前后证据对认定，审计必须留下这对证据让人可推翻。
- 现有结构常数（7 天窗 / 12 成员上限 / 0.08 Dice 下限 / 未归属 ≥5 提示）是**确定性聚类护栏**，保留不动；它们只决定派生视图形状，**永不作为整理 / 遗忘的触发门**（`src/memoryScenes.ts:17-31` 已明确护栏不是语义权威）。
- 治理计数（miss>3 / violation>3）只服务 AGENTS.md 内化候选（§2），**不得复用为遗忘 / 整理门**。
- 候选遗忘**不自动执行**：信号只产生「整理」动作与「候选登记」；真删须满足复发门 + 用户授权口径（用户要求 / 过期 / 长期低价值），与现有 guardian 遗忘规则一致。

### 5. 交付③ 技能化评估与推荐落点

边界对照：**技能 = 可复用流程文档 + 触发词**（按需加载，不改写入权）；**guardian = 唯一写入者**（memory SKILL.md），子代理只产判断。guardian.md:9 明令不得另建 dream 任务 / 第二调度器。

| 方案 | 形态 | 优点 | 缺点 / 风险 |
| --- | --- | --- | --- |
| A（推荐） | 现 `memory` 技能新增 `references/reorg.md`，SKILL.md 角色表加一行「整理 / 重归纳 / 遗忘候选评估」触发词；guardian 在 dream/idle 命中信号时加载，被派的整理子代理按它产判断 | 不产生第二写入者 / 第二调度器；与现 guardian.md/extract.md/sop-evaluate.md 三角色参考同构；触发词进 SKILL.md description 可被发现；写入仍归 guardian | guardian 准则已长，reorg 参考须薄（只写流程 + 审计行格式 + 三动作择一，不重复 guardian.md） |
| B | 独立会话技能 `memory-reorg`（任何会话可发现加载） | 跨用户 / 跨 agent 可复用 | 若指导写入即违反唯一写入者；若自带调度即第二 dream；技能中心发现噪声；与「不建队列不建调度器」冲突 |

**推荐落点 = A**：整理流程做成 `memory` 技能的一份 reference（流程文档 + 触发词），供 guardian / 整理子代理按需加载，**不做独立会话技能**。理由：整理是 guardian dream 职责的延伸（guardian.md:139-150 场景图谱职责已含合并 / 拆细 / 精修），不是新写入通道；技能化只沉淀「怎么判信号、怎么整理、怎么登记复发与候选」的可复用流程，写入权与调度权不变。若该流程日后被验证跨用户可复用，再按 `memorySkillPromotion.ts:223` 的 SOP→技能晋升路径晋升为独立技能，但**写入仍路由回 guardian**。本 PR 不落技能文件（铁律：不改运行行为）；实施切分见 §8 P1。

### 6. 交付④ 分层建模核证与方案

**核证结论：结构上能表达，语义上未落地。** 边 type 是自由字符串（§2），`has_subscene` / `has_subtask` / `has_subtopic` 今天就能写进 manifest 且不被 sync 冲掉（`src/memoryGraphWriter.ts:875` 保留非 has_member 边）；画布默认已是 hierarchy/TB 视图。缺三件：① **树不变量**（单亲 / 无环 / 深度）无写入校验；② **自上而下检索路由**无实现（`resolveSceneSummaries` 平铺匹配 cues，无祖先 cues 继承、无沿容器边下钻）；③ 场景树数据本身不存在（平聚类只产叶子场景）。

**层次边类型方案（最小受支持改动）**：新增一个保留容器边类型 `has_subscene`（scene→scene，与 `has_member` 并列），表达 场景⊃子场景。任务⊃子任务、主题⊃子主题**复用同一容器机制**：节点仍是 `topic`（不扩封闭枚举），按需用 `has_subtask` / `has_subtopic` 字符串 type 即可——它们只是 type 值，无 schema 迁移。**不一次性造三套类型**：当前真实需求是场景树，先落 `has_subscene`；任务 / 主题层次等出现真实需求再按同模式加 type 值（避免过度设计）。容器边语义：from=父，to=子；子节点在容器边族内**单亲**（一个子场景只有一个父场景），跨主题关联仍走总图 cross-graph link（不是容器边）。

**树不变量（写入期校验，实施期 P2）**：`kg_add(kind=edge)` / `memory_scenes` 扩展对容器边族校验——拒绝自环、拒绝环（沿容器边可达性检查）、拒绝多亲（同一 to 已有容器边父则拒）、深度软上限（结构护栏，类似 SCENE_MAX_MEMBERS，不是语义门）。manifest 仍是拓扑权威；校验失败拒绝写入并报错，不静默。

**场景树形态**：根 = 领域 / 项目（curated topic，origin=mixed），子 = 任务事件场景，叶 = 条目（`has_member`）。派生平聚类**保留为叶子候选生成器**（不改 `clusterMemoryScenes`），层次是 curated 叠加层：guardian 按语义主题 `memory_scenes(create)` 建父场景，`kg_add(kind=edge, type=has_subscene)` 连父子。curated 成员权威、deferred / 继承 / 空场景归档机制全部不变。

**检索自上而下路由（借鉴 GraphRAG dynamic community selection，§7）**：query → 匹配根 / 祖先场景 cues（现成场景提分 = 命中词数）→ 沿 `has_subscene` 下钻到 cues 命中的子场景 → 叶场景沿 `has_member` 取成员 → 第二轮 `memory_scenes(get)` 精读。**祖先 cues 继承**：子场景 cues 缺词时由父场景中英别名覆盖（guardian 写父 cues 时并集子主题别名）。**相关性剪枝**：每层由守护 LLM 判「该子树与查询是否相关」，不相关整枝剪掉（语义判定，非阈值），对应 GraphRAG 从根逐层 rate→prune→traverse。实现接缝：扩展 `resolveSceneSummaries`（`src/memoryContext.ts:728`）沿容器边游走，P2 代码 PR。

**平聚类迁移路径**：不重写聚类、不迁移存储。① 现有叶子场景与 curated 成员原样保留（id 哈希稳定）；② guardian 在 dream 里按语义主题建父场景 + 容器边（纯叠加，sync 保留）；③ 同义场景分裂（E1）合并时把被并场景改挂为子场景或归档；④ 回滚：容器边可 `kg_del` 移除，Git pre/post 兜底。派生 sync 仍平铺产叶子候选，层次只由 curated 容器边表达——**派生视图与层次权威分离**，与现「curated 成员权威、sync 不覆写」一致。

### 7. 交付⑤ 联网研究借鉴（全部 2026-12-09 抓取核实在世）

| 项目 / 论文 | 在世状态（核实） | 可借鉴点（对本设计） | 链接 |
| --- | --- | --- | --- |
| Microsoft GraphRAG | repo 37.0k★，**官方声明维护模式**（不再收新 PR / 新功能，只修 bug/CVE）；docs + 论文在世 | **Hierarchical Leiden** 递归社区聚类到社区大小阈值 → 多层社区报告；**dynamic community selection**：从根逐层 LLM rate 相关性→剪掉不相关子树→只把相关报告送 map-reduce，level1 省 77% token。直接支撑 §6 场景树 + 自上而下路由 + 语义剪枝（非阈值） | [repo](https://github.com/microsoft/graphrag)、[indexing dataflow（Leiden）](https://microsoft.github.io/graphrag/index/default_dataflow/)、[dynamic selection 博客](https://www.microsoft.com/en-us/research/blog/graphrag-improving-global-search-via-dynamic-community-selection/)、[论文 arXiv:2404.16130](https://arxiv.org/abs/2404.16130) |
| Graphiti / Zep | repo 活跃（1138 commits），论文在世 | **时序知识图谱**：事实有有效窗口，旧事实**失效不删除**（invalidated not deleted）+ episodes 溯源 + 混合检索（语义+BM25+图遍历）+ Pydantic 自定义本体；新增 **Relate 嵌入式后端**（与本仓 graph.rl 嵌入式路线同向）。直接印证 supersede/archived「替代不删、可审计」与候选遗忘慎用 | [repo](https://github.com/getzep/graphiti)、[Zep 论文 arXiv:2501.13956](https://arxiv.org/abs/2501.13956) |
| HippoRAG / HippoRAG 2 | repo 4.2k★ 活跃，两论文在世 | KG + **Personalized PageRank** 做多跳关联召回；**index_manifest.json 把向量/OpenIE 状态绑定到模型身份**，身份不符拒绝复用而非静默混用——直接支撑 E7「索引过期/分歧」信号与「重嵌入优先于遗忘」 | [repo](https://github.com/OSU-NLP-Group/HippoRAG)、[HippoRAG2 arXiv:2502.14802](https://arxiv.org/abs/2502.14802)、[HippoRAG arXiv:2405.14831](https://arxiv.org/abs/2405.14831) |
| Mem0 / Mem0 graph | repo 70.2k★ 活跃，论文 + graph 文档在世 | 2026-04 新算法：**ADD-only 单遍抽取**（记忆累积不覆写）+ 实体链接 + **多信号检索**（语义+BM25+实体匹配融合）+ 时序推理；graph memory 原生内置（实体→节点、共享实体→连接，无外部图库），**只影响排序不改结果形状**。借鉴：实体共现连接补词面缺口（S4/E4）；注意其 ADD-only 与本设计 supersede/forget 不同，本设计保留替代链与实证遗忘 | [repo](https://github.com/mem0ai/mem0)、[graph memory 文档](https://docs.mem0.ai/platform/features/graph-memory)、[论文 arXiv:2504.19413](https://arxiv.org/abs/2504.19413) |
| Cognee | repo 活跃（13378 commits），论文 + improve 文档在世 | 四操作 remember/recall/**improve**/forget；improve = **反馈驱动富化**：feedback_weight 按会话答案反馈升降被检索图元素权重、session distillation 把净有用度非负的会话指导蒸馏为持久 lesson、**conflict review 标 current/superseded/conflicting**、global context index（bucket+root 摘要）。直接印证「整理/重归纳优先于遗忘」与替代链标记；其蒸馏门是净有用度+置信（本设计不抄计数门，只借鉴反馈→富化顺序） | [repo](https://github.com/topoteretes/cognee)、[improve 文档](https://docs.cognee.ai/core-concepts/main-operations/improve)、[论文 arXiv:2505.24478](https://arxiv.org/abs/2505.24478) |
| Letta / MemGPT | letta repo 25.7k★（**源码已迁 letta-ai/letta-code**，4.0k★ 活跃；旧 V1 在 archive 分支）；MemGPT 论文 + memory 文档在世 | **OS 式分层记忆**（core/recall/archival，虚拟上下文管理 + 中断）；**MemFS git -backed 记忆文件系统**；`/doctor` 审计「层次漂移 / 过大 / 重复 / 占 token」；**Reorganize memory 工作流：先备份仓库再拆大文件 / 合并重复 / 重构层次**——与本设计「整理优先 + Git 恢复点 + 层次重构」几乎同构；dreaming = 后台子代理离线巩固（sleep-time compute） | [letta](https://github.com/letta-ai/letta)、[letta-code](https://github.com/letta-ai/letta-code)、[memory & dreaming 文档](https://docs.letta.com/configuration/memory)、[MemGPT arXiv:2310.08560](https://arxiv.org/abs/2310.08560)、[sleep-time arXiv:2504.13171](https://arxiv.org/abs/2504.13171) |
| HTN（层次任务网络） | Wikipedia 在世（经典规划形式化） | primitive/compound/goal 三类任务 + **compound 分解为子任务 + 排序约束**，任务网络可作另一 compound 任务的前置。借鉴：任务⊃子任务用容器边表达分解即可，**不引入完整 HTN 规划器**（一般情形不可判定，过度设计）；排序约束若需要可作边属性，当前只做包含 | [Wikipedia HTN](https://en.wikipedia.org/wiki/Hierarchical_task_network) |

### 8. 实施切分与验收（供 lead 审后派工，本 PR 只到 P0）

| 阶段 | 内容 | 改运行行为？ | 验收判据 |
| --- | --- | --- | --- |
| P0（本 PR） | 本设计文档 + 信号清单 + 研究核实 | 否（纯文档） | 中英双章齐；代码出处可核对；链接全部在世；lead 审通过 |
| P1 | `memory` 技能新增 `references/reorg.md`（薄流程 + 审计行格式 + 三动作择一 + 无硬阈值原则）+ SKILL.md 角色表触发词 + guardian.md 交叉引用 | 否（技能/准则文档，写入权不变） | `validate-skills.mjs` 过；guardian 加载后按流程产判断不越权写入；不新增调度器 |
| P2 | 容器边 `has_subscene` + 树不变量写入校验 + `resolveSceneSummaries` 自上而下路由 + 祖先 cues 继承 | 是（代码，另 PR） | focused 单测：自环/环/多亲拒绝、sync 保留容器边、路由下钻命中、剪枝不相关子树；画布 hierarchy 渲染实机截图 |
| P3 | dream 扫描顺带采集 §3 信号证据并写 day doc 审计行（复用现成扫描，无新埋点） | 是（代码，另 PR） | 审计行含信号编号+证据指针+初判；不产生自动遗忘；治理计数不被复用为遗忘门 |

### 9. 风险与开放问题

- **召回 trace 无专存**：今日 memory_search 结果活在源会话事件里，guardian 经 `session_event_search` 读取；P3 是否把 trace 摘要落 day doc（轻量审计行，非新引擎）待 lead 定。
- **「复发」语义判定归守护 LLM**：审计必须留前后证据对，让人可推翻；拿不准不登记候选，继续观察（与 guardian.md「拿不准保留」一致）。
- **forget 不可逆**：真删后只有墓碑 + Git 可恢复；候选遗忘不自动执行，须用户授权口径。
- **E7 条件适用**：记忆召回纯 FTS，向量/FTS 分歧信号今日只对知识文档通道成立；记忆引入向量是未来独立决策，不在本设计内自动开启。
- **无硬阈值 ≠ 无结构护栏**：7 天/12/0.08/≥5 保留为聚类护栏，永不作遗忘门；若 lead 认为连护栏也应去掉，须另议（会改变派生视图形状，属运行行为变更）。
- **GraphRAG 维护模式**：借鉴其方法（Leiden 层次 + 动态选择），不引入其代码依赖；Letta 源码已迁 letta-code，引用以新仓为准。

## English

Design status: pending lead review (research + design doc; this PR changes no runtime behavior). Carrier: `@sparkelf/dsh-knowledge-base` (memoryStore / graphStore / scenes / guardian). Bilingual chapters maintained per repo convention. Code evidence points at `packages/knowledge-base/src/` (abbreviated `src/`) and `packages/knowledge-base/skills/memory/`; every external source was actually fetched and verified live (HTTP 200) on 2026-12-09 — no links from memory.

### 1. User directive (literal) and scope

Forgetting must be **evidence-triggered**. Signals = not recalled / too many recall searches / recall mismatch / semantically hard to recall / keyword noise → **try reorganization first** (optimize graph scenes / classification / storage, scene retrieval terms, knowledge-fragment retrieval terms, knowledge tidying) → still bad after reorg AND the same problem recurs → only then consider forgetting. **No fixed hard thresholds.**

This design does five things: ① expand the five signals into a criteria-backed feedback-scenario list; ② define the "evidence signal → reorg-first → forget-on-recurrence" pipeline and wire it to the existing supersede / archived / forget actions; ③ assess whether the reorg flow should become a skill and where it lands; ④ verify whether the current graph-json model can express scene / task / topic containment, and give an edge-type scheme, scene tree, top-down retrieval routing, and a migration path from flat clustering; ⑤ verify live borrowable hierarchical-memory / knowledge-graph work. **No runtime behavior change**: no recall-engine change, no clustering-constant change, no new tool, no new scheduler, no automatic forgetting.

Plain-language glossary: recall = searching memory out for the model; FTS/BM25 = full-text keyword search and its relevance scoring (lexical hits, no synonym understanding); scene = a semantic-topic node in the memory graph (project / domain / task event) whose body is retrieval cue words, hanging member entries via `has_member` edges; supersede = mark an old entry "replaced" but keep its file; archived = mark "retired", excluded from recall; forget = true delete plus a tombstone audit.

### 2. Current-state verification (code facts, with sources)

**Recall chain (lexical only, no vectors)**: `memory_search` → `searchPersonalMemory` (`src/index.ts:8085`) first runs `syncKnowledgeIndex()` then `searchMemoryIndex` (same FTS/BM25 engine as `kb_search`, topK 200, owner-scoped) returning ranked entryIds; the seam is `src/memoryContext.ts:609,656`. **Personal-memory recall has no vector channel today**: `vectorIndex.ts` / `vectorIndexStats` (`src/index.ts:6666`) serve knowledge documents only. Two-stage recall: round 1 returns scene summaries (id/title/cues/member count) + keyword-hit snippets, never expanded member text (`src/memoryContext.ts:728-740`); scene boost = number of matched query terms (`src/memoryContext.ts:826`), archived scenes excluded, membership read from `has_member` edges with a `sourceRefs` fallback. **Cross-scene 1-hop expansion is not automatic**: `memoryContext.ts` has no code walking overview links; the guardian reference's "1-hop expansion at recall" is a manual `kg_get` step.

**Scene layer (flat clustering, no hierarchy)**: `clusterMemoryScenes` (`src/memoryScenes.ts:412`) is union-find flat clustering: same session or shared semantic entities/tags + a 7-day window (`SCENE_LINK_WINDOW_MS`, :79) + a content Dice floor of 0.08 (`SCENE_CONTENT_LINK_MIN`, :94; Dice = shared-token ratio, a deterministic guard, not the semantic authority); clusters cap at 12 members (:81), oversized ones split by sub-topic→time bucket→session→balanced chunks; ≥2 members form a scene (:83); a relaxed residual pass clusters leftovers. Scene id = hash of sorted member paths (:377), so unchanged membership keeps id and refined cues. **Membership is content-semantic, the guardian LLM owns the final call** (:17-31); curated/self-created scenes (origin=mixed) keep `sourceRefs` as authority and `syncScenes` never overwrites them (`src/memoryGraphWriter.ts:414-515`): majority-overlap derived clusters are `deferred`, zero-member curated scenes auto-`status: archived`, `update` revives. sync returns `archived / inherited / deferred / unassignedEntries / unassignedPaths` (`src/memoryRecordTool.ts:541-561`; ≥5 unassigned hints create). **sync preserves non-`has_member` edges** (`src/memoryGraphWriter.ts:875`) — custom hierarchy edges survive derived re-sync.

**Graph model (graph-json)**: node type is a closed enum `policy|fact|procedure|case|skill|decision|topic` (`src/graphModel.ts:35`); scenes use `topic`. An edge = `{id, from, to, type: string, doc?}` (:59); **type is a free-form string, validated non-empty only** (`src/graphTools.ts:2834,3319`); the manifest is the topology authority and wins over an edge document's front-matter type on mismatch (`src/graphModel.ts:1059-1062`). The only reserved structural edge type is `has_member` (`src/memoryGraphWriter.ts:75`); cross-scene relations ride overview cross-graph links (free-form type). **No tree invariants are enforced**: issue codes are only missing-node / missing-edge-doc / duplicate-id / unknown-endpoint (`src/graphModel.ts:113`) — no single-parent / acyclicity / depth constraint; only the overview refuses self-loops (`src/graphTools.ts:2824`). Storage is an embedded Relate single file `.graphs/<id>/graph.rl` (`src/graphStore.ts:41-42`, `@relate/relate`). The personal memory graph id=`personal-memory`, name "个人记忆图谱", and **the canvas default view is already `layout: 'hierarchy', direction: 'TB'`** (`src/memoryGraphWriter.ts:71,910`) — hierarchy rendering exists; hierarchy data and routing do not.

**Three actions, audit, rollback**: entry lifecycle `status: active|superseded|archived` + `supersededBy` (`src/memoryTypes.ts:116-118`); supersede keeps the old file marked superseded pointing at the new entry (`src/memoryStore.ts:887-901`); forget appends a tombstone then truly deletes (`src/memoryStore.ts:1289-1295`), the tombstone lands in `遗忘记录.md` (`MEMORY_FORGET_MARKER`, fields id/type/path/forgottenAt/sourceLabel/summary, :1683-1700), and dream respects the delete without re-extracting. Four existing audit surfaces: `记忆日志/YYYY-MM-DD.md` (append-only raw extraction + audit, :6), `遗忘记录.md` (:11), `记忆写入审计.md` (entry_json for lossless recovery on double failure of atomic write + meta rollback, :98,836-843), and personal-scope Git commits (dream pre/post recovery points, guardian.md:94-102). Metadata authority is SQLite `kb_memory_meta`; governance counts authority is `kb_rule_governance`.

**Governance counting ≠ a forgetting channel**: `ruleGovernance.ts:41-65` has thresholds (sliding window + half-life decay; defaults miss>3 / violation>3 / 30-day window, guardian.md:122); above-threshold enforced/promoted are **only AGENTS.md internalization candidate evidence** (:319-326), never injected into the system prompt and never triggering forgetting. The guardian reference explicitly says value judgment uses no mechanical counting (memory SKILL.md; guardian.md:80-86). **This design's reorg/forget triggers must not reuse that counting gate.**

**Triggers and writer**: idle (30-minute debounce after turn/end) / compaction (immediate) / dream (schedule new_once) / manual / storage-error (`src/memoryTriggers.ts:8-14,27`); host-side scene sync runs after a guardian turn (:63). **The guardian session is the sole writer**; extraction / SOP-evaluation subagents only produce evidence-backed judgments (memory SKILL.md); the guardian is a standard session whose preset composition mounts core tools (`src/guardianSession.ts:78-80`), builds no queue and no scheduler, and guardian.md:9 forbids creating a second dream task.

### 3. Deliverable ① Feedback-scenario extension list (signal × evidence source × action)

Every evidence source is an **existing field / log / audit**, with no new per-session instrumentation; the guardian collects them during its dream scan of active sessions (reusing the same scan as guardian.md:108). Actions have three tiers: **reorg** (scenes / cues / members / classification / storage / body), **re-induct** (rewrite title / cues / body to be self-contained and recallable), **forget-candidate** (register a candidate + evidence only, never auto-execute; execution must pass the §4 recurrence gate and the user-authorization rule).

The user's five signals (made criteria-based):

| # | Signal | Criterion (evidence existence, not a count gate) | Evidence source (existing) | Action |
| --- | --- | --- | --- | --- |
| S1 | Not recalled | A task needs a memory but `memory_search` returns empty / nothing relevant, while the memory demonstrably exists (locatable by path/title) | Source-session `session_event_search` of memory_search calls + results; `memory_search` total/hasMore (`src/memoryTools.ts:217-240`); active rows in `kb_memory_meta` | Reorg: add bilingual synonym cues/aliases, fix title, `memory_scenes(create/update)` to place it; re-induct body |
| S2 | Too many recall searches | Within one task, repeated keyword changes searching the same topic (multiple memory_search calls still piecing snippets together) — a lexical gap or scene split | The source-session event sequence of same-topic memory_search calls and query terms; scene-summary hits | Reorg: merge synonym scenes, add alias cues, gather scattered entries into one semantic topic; **no "searched N times" threshold** — judge by the fact that re-wording still misses |
| S3 | Recall mismatch | An entry was hit and cited, but the user rejects/corrects it on the spot ("not this / that's wrong") | Source-session user negative-feedback message + that turn's memory_search citation (locatable events); guardian.md:108 negative-feedback sampling | Re-induct first: fix body/title/cues for semantic accuracy; if mis-grouped, `update memberPaths` to move it; register a forget-candidate only on **recurrence** |
| S4 | Semantically hard to recall | Content is relevant but lexically missed (synonym / cross-language / hypernym) — an FTS lexical gap | Same evidence as S1/S2 + body-vs-query comparison (guardian LLM semantic judgment); memory recall has no vector channel (§2), so this is a lexical gap, not a vector issue | Reorg: add zh+en alias/synonym trigger words to cues/aliases (guardian.md:70 hard requirement); re-induct title to carry retrieval |
| S5 | Keyword noise | Generic/type words (踩坑/事实/dream/idle facets) hit many irrelevant entries, noise drowning the topic | Type-facet hit share in memory_search results; `isTypeFacetToken` (`src/memoryScenes.ts:103-111`) already excludes type words from clustering, but recall snippets can still hit them | Reorg: strip internal/type words from titles (guardian.md:60-62), use topic-semantic cues; pure type-name scene titles are already refused (`src/memoryScenes.ts:122`) |

Extended signals (conditions beyond the five that should trigger reorg / re-induction):

| # | Signal | Criterion | Evidence source (existing) | Action |
| --- | --- | --- | --- | --- |
| E1 | Synonymous scene split | Multiple scene titles/cues name one semantic topic; members belong to each other | `memory_scenes(list)` id/title/cues/origin/members (`src/memoryGraphWriter.ts:721`); sync `deferred` (majority-overlap clusters); scene id hash drifting with membership (`src/memoryScenes.ts:377`) | Reorg: merge into one semantic topic (`update memberPaths`, union dedup ≤12), archive or rename the other to a sub-topic; cross-topic relations ride overview links |
| E2 | Scene-member semantic drift | A member's body does not fit the scene topic ("asked for watermelon, bought eggs", guardian.md:143) | `memory_scenes(get)` per-member bodies; user negative-feedback events | Reorg: `update memberPaths` to the right topic or `create` a new one; audit row (member / old scene / verdict / new scene) |
| E3 | Hit but answer rejected (persistent S3) | The same failure mode reappears after reorg: an entry is cited and still rejected | Before/after source-session event comparison (pre-reorg S3 evidence + post-reorg same-topic negative feedback); day-doc audit row | Re-induct first; register a forget-candidate only on **post-reorg recurrence** (§4), never auto-delete |
| E4 | Cross-scene duplicate entry | One member path appears in multiple scenes' `has_member` edges | `kg_get` edge walk / `listScenes` members intersection | Reorg: keep one home scene, express other relations via overview cross-graph links, no duplicate membership |
| E5 | Scene dangling after source session archived | The sourceSession a scene's cues depend on is archived/unreadable (e.g. group-room outside guardian read scope, lesson mem-d3ec5a68) | The "source session" line in scene cues; `session_search` availability; guardian read scope | Reorg: drop session dependence from cues, add semantic-topic aliases (a scene is a semantic topic, not a session container); **never auto-forget members** (memory value does not vanish when a session archives) |
| E6 | Stale / unrefined cues | The scene is still a derived draft: title `场景：… 等 N 片段` + the "derived draft" hint line in cues, or origin=ai unrefined | `listScenes` title pattern + origin (draft template `src/memoryScenes.ts:428-443`) | Re-induct: `update` to a semantic-topic title + bilingual alias cues (guardian.md:147) |
| E7 | Vector/FTS divergence (**conditional**) | Knowledge-document channel: vector vs FTS results diverge, or the vector index is stale / model-mismatched | `vectorIndexStats` (`src/index.ts:6666`) vs FTS hits; `kb_vectorize` dryRun/rebuild reports. **Memory channel is FTS-only today (§2), so this signal does not apply to memory yet**; enable only if memory vectors are introduced later | Knowledge channel: targeted `kb_vectorize(rebuild)` / regenerate summaries; memory channel: register a "lexical gap" and run S4 reorg |
| E8 | Unassigned accumulation | sync returns non-empty unassignedPaths ≥5 (an existing structural hint, not a forget gate) | `src/memoryRecordTool.ts:554-561` | Reorg: `create` semantic scenes by content topic; do not let memory pile up outside the scene layer |
| E9 | Over-wide scene | A curated scene has >12 members (`SCENE_MAX_MEMBERS` is a derived guard; curated overflow is split by the guardian) | `listScenes` members.length | Reorg: `create` finer scenes + `update` the old scene's memberPaths to split |
| E10 | Empty scene / zero resolvable members | sync auto-`status: archived` (already handled), or member files deleted leaving dangling edges | sync `archived` array (`src/memoryGraphWriter.ts:504-506`); `kg_get` missing flag | Already auto-archived; revive via `update`; fix dangling edge targets, do not forget entries |
| E11 | Broken supersede chain / orphan | `supersededBy` points at a nonexistent id, or file orphan / missing meta row | `memoryRecovery.ts` recovery pass; `kb_memory_meta` join md; `记忆写入审计.md` entry_json | Reorg: repair the chain / backfill meta (`memory_migrate` orphan recovery); **never delete/alter memory under the guise of repair** |
| E12 | Unattributed governance pile-up | `memory_rule_governance` returns unattributed observations | Governance tool return (guardian.md:119) | Ask the owner, then re-submit with an explicit ruleId; **this is rule-delivery observation, not a forgetting signal** |
| E13 | Dead credential reference / privacy upgrade | An entry's credentialRef points at a deleted credential, or content should raise privacy | Entry credentialRef + credential manager; privacy tiers (guardian.md:167-174) | Reorg: update the reference / raise privacy; true deletion goes through user-authorized forget, never automatic |
| E14 | Scene id churn (refinement-loss risk) | A small membership change flips the hash id; a derived cluster claims a refined scene | sync `inherited`/`deferred` (majority-overlap adoption, `src/memoryGraphWriter.ts:434-451`) | Reorg: adoption already preserves refinement; audit id drift, `update` to pin membership when needed |

### 4. Deliverable ② Pipeline: evidence signal → reorg-first → forget-on-recurrence

```
[0 collect] dream/idle scan of active sessions (reuse the same scan, no new instrumentation)
   └─ read memory_search calls/results, user negative feedback, sync returns, listScenes, governance returns
[1 register] day-doc audit row: signal id | evidence pointer (session/event/entry path/scene id) | initial verdict
[2 reorg first] reorg / re-induct (§3 action column): scene merge/split/rename/placement, cues+aliases,
   member memberPaths, self-contained entry body, classification & storage, supersede-chain repair
   └─ write audit: what changed, on which evidence; Git post recovery point
[3 recurrence] after reorg, does the same problem reappear?
   └─ "same problem" = same topic + same failure mode (semantic judgment; the guardian LLM compares
      the registered before/after evidence pair), NOT "searched N more times" or "N more days passed".
      No recurrence → close, keep observing.
[4 forget-candidate] only when "post-reorg recurrence" holds AND it is user-requested deletion /
   expired preference / long-term low value
   └─ register forget-candidate + the before/after evidence pair; execution follows the user-authorization
      rule, never auto-delete
[5 pick one of three] has a replacement → supersede (old entry kept, auditable)
   outdated without replacement → archived (out of recall, revivable)
   reorg+recurrence still ineffective and low-value/user-requested → forget (true delete + 遗忘记录.md tombstone)
[6 audit/rollback] Git pre/post (personal scope) + tombstone + 记忆写入审计.md + memory_migrate(rollback)
```

**Wiring to the existing three actions** (guardian.md:53 unchanged): supersede is not deletion — the old file stays with `status=superseded`+`supersededBy`, recall reads active only, the replacement chain stays auditable; archived is for "outdated but no replacement" entries and empty scenes; forget is the last resort, a true delete with a written reason, and dream does not re-extract it. **Priority supersede > archived > forget**: replace before archiving, archive before truly deleting.

**No-hard-threshold principle** (user literal "no fixed thresholds"):
- Every trigger is an **evidence-existence judgment** (does this failure evidence exist), not a count gate (no occurrence counting, no score threshold, no fixed day span).
- "Recurrence" is a **semantic-identity** judgment: the same topic and failure mode reappearing after reorg, decided by the guardian LLM comparing the registered before/after evidence pair; the audit must keep that pair so a human can overturn it.
- Existing structural constants (7-day window / 12-member cap / 0.08 Dice floor / ≥5 unassigned hint) are **deterministic clustering guards**, kept unchanged; they only shape the derived view and **never gate reorg or forgetting** (`src/memoryScenes.ts:17-31` already states the guard is not the semantic authority).
- Governance counts (miss>3 / violation>3) serve only AGENTS.md internalization candidates (§2) and **must not be reused as a forget/reorg gate**.
- Forget-candidates **never auto-execute**: signals produce only reorg actions and candidate registration; true deletion requires the recurrence gate plus the user-authorization rule (user request / expired / long-term low value), consistent with the existing guardian forgetting rule.

### 5. Deliverable ③ Skill-ification assessment and recommended landing

Boundary contrast: **a skill = a reusable process document + trigger words** (loaded on demand, changes no write authority); **the guardian = the sole writer** (memory SKILL.md), subagents only produce judgments. guardian.md:9 forbids a second dream task / scheduler.

| Option | Form | Pros | Cons / risks |
| --- | --- | --- | --- |
| A (recommended) | Add `references/reorg.md` to the existing `memory` skill; add a role-table row "reorg / re-induct / forget-candidate evaluation" with trigger words in SKILL.md; the guardian loads it on dream/idle when signals hit, and a dispatched reorg subagent reads it to produce judgments | No second writer / scheduler; isomorphic to the existing guardian.md/extract.md/sop-evaluate.md role references; trigger words in the SKILL.md description are discoverable; writes stay with the guardian | The guardian reference is already long; the reorg reference must stay thin (flow + audit-row format + three-action choice only, not duplicating guardian.md) |
| B | A standalone session skill `memory-reorg` (discoverable by any session) | Reusable across users / agents | If it instructs writes it violates the sole-writer rule; if it carries a schedule it is a second dream; skill-center discovery noise; conflicts with "no queue, no scheduler" |

**Recommended landing = A**: make the reorg flow a reference under the `memory` skill (process doc + trigger words) loaded on demand by the guardian / reorg subagent, **not a standalone session skill**. Rationale: reorg is an extension of the guardian's dream duty (guardian.md:139-150 scene-graph duties already cover merge / split / refine), not a new write channel; skill-ification only sediments the reusable "how to judge signals, how to reorg, how to register recurrence and candidates" flow, leaving write and schedule authority unchanged. If the flow later proves reusable across users, promote it to a standalone skill via the SOP→skill path in `memorySkillPromotion.ts:223`, but **writes still route back to the guardian**. This PR lands no skill file (iron rule: no runtime behavior change); see §8 P1.

### 6. Deliverable ④ Hierarchy modeling verification and scheme

**Verdict: structurally expressible, semantically not yet landed.** Edge type is a free-form string (§2); `has_subscene` / `has_subtask` / `has_subtopic` can be written into the manifest today and survive sync (`src/memoryGraphWriter.ts:875` preserves non-has_member edges); the canvas default is already a hierarchy/TB view. Three things are missing: ① **tree invariants** (single parent / acyclicity / depth) have no write-time validation; ② **top-down retrieval routing** is unimplemented (`resolveSceneSummaries` matches cues flat, with no ancestor-cue inheritance and no descent along containment edges); ③ the scene-tree data itself does not exist (flat clustering only produces leaf scenes).

**Hierarchical edge-type scheme (minimal supported change)**: add one reserved containment edge type `has_subscene` (scene→scene, parallel to `has_member`) for scene⊃sub-scene. Task⊃sub-task and topic⊃sub-topic **reuse the same containment mechanism**: nodes stay `topic` (do not extend the closed enum); use `has_subtask` / `has_subtopic` string types when needed — they are just type values, no schema migration. **Do not build three type families at once**: the real need today is the scene tree, so land `has_subscene` first; add task/topic type values later when a real need appears (avoid over-design). Containment semantics: from=parent, to=child; a child has a **single parent** within the containment family; cross-topic relations still ride overview cross-graph links (not containment edges).

**Tree invariants (write-time validation, implementation P2)**: `kg_add(kind=edge)` / `memory_scenes` extensions validate the containment family — refuse self-loops, refuse cycles (reachability along containment edges), refuse multiple parents (a `to` that already has a containment parent), and a soft depth cap (a structural guard like SCENE_MAX_MEMBERS, not a semantic gate). The manifest stays the topology authority; validation failure refuses the write with an error, never silently.

**Scene-tree shape**: root = domain / project (curated topic, origin=mixed), children = task-event scenes, leaves = entries (`has_member`). Derived flat clustering **stays as the leaf candidate generator** (`clusterMemoryScenes` unchanged); hierarchy is a curated overlay: the guardian creates parent scenes by semantic topic via `memory_scenes(create)` and links parent/child via `kg_add(kind=edge, type=has_subscene)`. Curated membership authority, deferred / adoption / empty-scene archiving all stay unchanged.

**Top-down retrieval routing (borrowing GraphRAG dynamic community selection, §7)**: query → match root/ancestor scene cues (existing scene boost = matched-term count) → descend `has_subscene` to children whose cues match → at a leaf scene take `has_member` members → round-2 `memory_scenes(get)` close reading. **Ancestor-cue inheritance**: when a child's cues lack a term, the parent's bilingual aliases cover it (the guardian writes parent cues as the union of child topic aliases). **Relevance pruning**: at each level the guardian LLM judges whether a subtree is relevant to the query and prunes irrelevant whole branches (semantic judgment, not a threshold), mirroring GraphRAG's root-down rate→prune→traverse. Implementation seam: extend `resolveSceneSummaries` (`src/memoryContext.ts:728`) to walk containment edges, in the P2 code PR.

**Migration from flat clustering**: no clustering rewrite, no storage migration. ① Existing leaf scenes and curated members stay as-is (stable id hash); ② the guardian creates parent scenes + containment edges during dream (pure overlay, preserved by sync); ③ when merging synonym scenes (E1), re-hang the merged scene as a child or archive it; ④ rollback: containment edges are removable via `kg_del`, with Git pre/post as backstop. Derived sync still produces flat leaf candidates; hierarchy is expressed only by curated containment edges — **derived view and hierarchy authority stay separate**, consistent with the existing "curated membership is authoritative, sync never overwrites".

### 7. Deliverable ⑤ External research (all fetched and verified live on 2026-12-09)

| Project / paper | Live status (verified) | Borrowable point (for this design) | Links |
| --- | --- | --- | --- |
| Microsoft GraphRAG | repo 37.0k★, **officially in maintenance mode** (no new PRs/features, bug/CVE fixes only); docs + paper live | **Hierarchical Leiden** recursive community clustering down to a community-size threshold → multi-level community reports; **dynamic community selection**: from the root, an LLM rates relevance per level → prunes irrelevant subtrees → only relevant reports go to map-reduce, saving 77% tokens at level 1. Directly supports §6 scene tree + top-down routing + semantic pruning (not thresholds) | [repo](https://github.com/microsoft/graphrag), [indexing dataflow (Leiden)](https://microsoft.github.io/graphrag/index/default_dataflow/), [dynamic selection blog](https://www.microsoft.com/en-us/research/blog/graphrag-improving-global-search-via-dynamic-community-selection/), [paper arXiv:2404.16130](https://arxiv.org/abs/2404.16130) |
| Graphiti / Zep | repo active (1138 commits), paper live | **Temporal knowledge graph**: facts carry validity windows, old facts are **invalidated not deleted** + episodes provenance + hybrid retrieval (semantic+BM25+graph traversal) + Pydantic custom ontology; a new **Relate embedded backend** (same direction as this repo's graph.rl embedded store). Directly validates supersede/archived "replace without deleting, auditable" and cautious candidate forgetting | [repo](https://github.com/getzep/graphiti), [Zep paper arXiv:2501.13956](https://arxiv.org/abs/2501.13956) |
| HippoRAG / HippoRAG 2 | repo 4.2k★ active, both papers live | KG + **Personalized PageRank** for multi-hop associative recall; **index_manifest.json binds vector/OpenIE state to model identity**, refusing mismatched reuse instead of silently mixing — directly supports E7 "stale/divergent index" and "re-embed before forgetting" | [repo](https://github.com/OSU-NLP-Group/HippoRAG), [HippoRAG2 arXiv:2502.14802](https://arxiv.org/abs/2502.14802), [HippoRAG arXiv:2405.14831](https://arxiv.org/abs/2405.14831) |
| Mem0 / Mem0 graph | repo 70.2k★ active, paper + graph docs live | April-2026 algorithm: **ADD-only single-pass extraction** (memories accumulate, nothing overwritten) + entity linking + **multi-signal retrieval** (semantic+BM25+entity fusion) + temporal reasoning; native built-in graph memory (entities→nodes, shared entities→connections, no external graph store), **affects ranking only, not response shape**. Borrow: entity co-occurrence links to fill lexical gaps (S4/E4); note its ADD-only differs from this design's supersede/forget — we keep the replacement chain and evidence-driven forgetting | [repo](https://github.com/mem0ai/mem0), [graph memory docs](https://docs.mem0.ai/platform/features/graph-memory), [paper arXiv:2504.19413](https://arxiv.org/abs/2504.19413) |
| Cognee | repo active (13378 commits), paper + improve docs live | Four operations remember/recall/**improve**/forget; improve = **feedback-driven enrichment**: feedback_weight raises/lowers retrieved graph elements by session-answer feedback, session distillation turns net-helpful session guidance into durable lessons, **conflict review marks current/superseded/conflicting**, global context index (bucket+root summaries). Directly validates "reorg/re-induct before forgetting" and replacement-chain marking; its distillation gate is net-helpfulness+confidence (this design copies the feedback→enrichment order, not the count gate) | [repo](https://github.com/topoteretes/cognee), [improve docs](https://docs.cognee.ai/core-concepts/main-operations/improve), [paper arXiv:2505.24478](https://arxiv.org/abs/2505.24478) |
| Letta / MemGPT | letta repo 25.7k★ (**source moved to letta-ai/letta-code**, 4.0k★ active; old V1 on the archive branch); MemGPT paper + memory docs live | **OS-style tiered memory** (core/recall/archival, virtual context management + interrupts); **MemFS git-backed memory filesystem**; `/doctor` audits "hierarchy drift / oversize / duplication / token usage"; **Reorganize memory workflow: back up the repository before splitting large files, merging duplicates, restructuring the hierarchy** — nearly isomorphic to this design's "reorg-first + Git recovery point + hierarchy restructure"; dreaming = background subagents consolidating offline (sleep-time compute) | [letta](https://github.com/letta-ai/letta), [letta-code](https://github.com/letta-ai/letta-code), [memory & dreaming docs](https://docs.letta.com/configuration/memory), [MemGPT arXiv:2310.08560](https://arxiv.org/abs/2310.08560), [sleep-time arXiv:2504.13171](https://arxiv.org/abs/2504.13171) |
| HTN (hierarchical task network) | Wikipedia live (classic planning formalism) | primitive/compound/goal tasks + **compound decomposition into subtasks + ordering constraints**, a task network can precondition another compound task. Borrow: express task⊃subtask with containment edges for decomposition only, **do not introduce a full HTN planner** (undecidable in general, over-design); ordering constraints can be edge attributes if ever needed — today only containment | [Wikipedia HTN](https://en.wikipedia.org/wiki/Hierarchical_task_network) |

### 8. Implementation split and acceptance (for lead to dispatch after review; this PR is P0 only)

| Phase | Content | Changes runtime behavior? | Acceptance criteria |
| --- | --- | --- | --- |
| P0 (this PR) | This design doc + signal list + research verification | No (doc only) | Both bilingual chapters complete; code sources checkable; all links live; lead review passes |
| P1 | Add `references/reorg.md` to the `memory` skill (thin flow + audit-row format + three-action choice + no-hard-threshold principle) + SKILL.md role-table trigger words + guardian.md cross-reference | No (skill/reference docs, write authority unchanged) | `validate-skills.mjs` passes; the guardian loads it and produces judgments without overstepping writes; no new scheduler |
| P2 | Containment edge `has_subscene` + tree-invariant write validation + top-down routing in `resolveSceneSummaries` + ancestor-cue inheritance | Yes (code, separate PR) | Focused unit tests: self-loop/cycle/multi-parent refused, sync preserves containment edges, routing descends to hits, irrelevant subtrees pruned; live hierarchy canvas screenshot |
| P3 | Collect §3 signal evidence during the dream scan and write day-doc audit rows (reuse the existing scan, no new instrumentation) | Yes (code, separate PR) | Audit rows carry signal id + evidence pointer + initial verdict; no automatic forgetting; governance counts never reused as a forget gate |

### 9. Risks and open questions

- **No dedicated recall-trace store**: today memory_search results live in source-session events, read by the guardian via `session_event_search`; whether P3 should land a trace summary in the day doc (a lightweight audit row, not a new engine) is for the lead to decide.
- **"Recurrence" is a guardian-LLM semantic judgment**: the audit must keep the before/after evidence pair so a human can overturn it; when unsure, register no candidate and keep observing (consistent with guardian.md "when unsure, keep").
- **forget is irreversible**: after a true delete only the tombstone + Git can recover; forget-candidates never auto-execute and require the user-authorization rule.
- **E7 is conditional**: memory recall is FTS-only, so the vector/FTS divergence signal holds for the knowledge-document channel today; introducing memory vectors is a separate future decision, not auto-enabled by this design.
- **No hard thresholds ≠ no structural guards**: 7-day/12/0.08/≥5 stay as clustering guards and never gate forgetting; if the lead wants even the guards removed, that is a separate discussion (it changes the derived view shape, a runtime behavior change).
- **GraphRAG maintenance mode**: borrow its methods (Leiden hierarchy + dynamic selection), not its code dependency; Letta source moved to letta-code, cite the new repo.
