# 主动助手 26 任务 · 生产级 Prompt 汇总索引

> **执行产物索引（中文权威）**，同 [proactive-agent.md](proactive-agent.md) 文首「执行产物单权威」约定；设计合同（五层架构/双会话投递/门控/账本/安全/ADR）双语见该稿。本索引供用户一览 26 件能力：**每份任务文件 = 完整 5 段式生产级 prompt 全文 + 输入输出 JSON Schema + 触发配置 + 账本字段 + 网关接线（L1/L2/L3+投递超级助手）+ 启用开关默认值 + 验收判据**。
>
> 落点披露（doc-only）：任务文件与 [SKILL.md](proactive-agent/SKILL.md) 索引落 `docs/design/proactive-agent/`（镜像未来技能布局，references/tasks/ 按 8 大类分文件夹）；本轮不挂载、不生效（docs/ 不在技能扫描根），实施轮 M2/M3 移入真实技能目录。MVP 四件（1/2/14/20）沿用设计稿 §6 现稿全文；其余 22 件本轮新写；外部依赖件写明**依赖缺失时 NO_ACTION 降级**。

## 一览表（26 件 × 触发 / 输出档 / 依赖 / 默认启用 / 文件）

| # | 任务 | 触发 | 输出档 | 依赖 | 默认启用 | 文件 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 承诺抽取 | dream 钩子（会话结束） | L1 静默入库 | 会话记录+承诺账本 | **enabled** | [01-promise-extract.md](proactive-agent/references/tasks/01-commitment/01-promise-extract.md) |
| 2 | 承诺临期核销与推进 | schedule 每日 08:00 | L1 核销 / L2 降级 / L3 推进卡 | 会话记录+操作日志+账本 | **enabled** | [02-promise-due.md](proactive-agent/references/tasks/01-commitment/02-promise-due.md) |
| 3 | 等待回复/悬空项追踪 | schedule 每日 09:00 | L2 待审批队列 / L3 升级 | 会话外发记录（邮箱源待三期，缺失跳过该源） | disabled | [03-awaiting-reply.md](proactive-agent/references/tasks/01-commitment/03-awaiting-reply.md) |
| 4 | 周期账单与到期审计 | schedule 每周日 20:00 | L2 周报 / L3 临期 | 邮箱集成（三期；缺失→NO_ACTION） | disabled | [04-bill-audit.md](proactive-agent/references/tasks/01-commitment/04-bill-audit.md) |
| 5 | 碎片输入自动归档 | 会话内事件（扔入链接/截图/语音） | L1 静默完成记日志 | 会话碎片+个人 kb（会话内直出） | disabled | [05-fragment-archive.md](proactive-agent/references/tasks/02-fragment-sync/05-fragment-archive.md) |
| 6 | 多源日程静默同步 | 事件：新邮件/新 IM | L3 确认卡 | 邮箱/IM+日历集成（三期；缺失→NO_ACTION） | disabled | [06-calendar-sync.md](proactive-agent/references/tasks/02-fragment-sync/06-calendar-sync.md) |
| 7 | 日程冲突与高压排期排查 | schedule 每日 18:00 | L3 冲突预警卡 | 日历集成（三期；缺失→NO_ACTION） | disabled | [07-calendar-conflict.md](proactive-agent/references/tasks/02-fragment-sync/07-calendar-conflict.md) |
| 8 | 会前自动备料 | 事件派生：开始前 45min | L3 通知档（actions 空） | 日历+邮箱集成（三期；日历缺失→NO_ACTION，邮箱缺失→部分降级） | disabled | [08-premeeting-prep.md](proactive-agent/references/tasks/03-preparation/08-premeeting-prep.md) |
| 9 | 事件驱动自动验收/后置处理 | webhook（部署/PR 合并/下载完成） | L1 通过归档 / L3 失败强提醒 | webhook 事件源+验收白名单（三期；缺失→NO_ACTION） | disabled | [09-event-acceptance.md](proactive-agent/references/tasks/03-preparation/09-event-acceptance.md) |
| 10 | 常规来信/消息预起草 | 事件：新来信（非垃圾需回复） | L3 审批卡 [直接发][微调] | 邮箱/IM 集成（三期；缺失→NO_ACTION） | disabled | [10-reply-predraft.md](proactive-agent/references/tasks/03-preparation/10-reply-predraft.md) |
| 11 | 出行与关键节点异动应对 | 行程前 24h 窗口每 30min 轮询（上限 48 次，窗口外停） | L3 强提醒+替代方案 | 航班/天气 API+行程源（三期；缺失→NO_ACTION） | disabled | [11-travel-disruption.md](proactive-agent/references/tasks/03-preparation/11-travel-disruption.md) |
| 12 | 关注信源降噪速报 | schedule 每日 07:30（多档可选） | L2 折叠简报 / L3 重大异动单推 | 公开网络源（不可达→NO_ACTION） | disabled | [12-source-monitor.md](proactive-agent/references/tasks/04-external-monitor/12-source-monitor.md) |
| 13 | 主题延展调研（Pulse 型） | schedule 夜间 02:00 | L2 次晨「今日新发现」 | 公开网络+记忆话题（不可达→NO_ACTION） | disabled | [13-pulse-research.md](proactive-agent/references/tasks/04-external-monitor/13-pulse-research.md) |
| 14 | 节律聚合简报（晨间） | schedule 每日 08:30 | L2 单卡收口 | 内部聚合队列+账本（日程/信源栏目待三期） | **enabled** | [14-morning-digest.md](proactive-agent/references/tasks/04-external-monitor/14-morning-digest.md) |
| 15 | 基础设施健康巡检 | 复用 system-patrol 10min | L1 正常静默 / 越界移交 16 | 巡检探针+阈值表 | disabled（现有复用） | [15-infra-patrol.md](proactive-agent/references/tasks/05-system-guard/15-infra-patrol.md) |
| 16 | 异常根因定位与自愈提案 | 事件：巡检越界/告警 | L3 强提醒+[一键执行自愈] | 日志/进程状态/事故记录（内部） | disabled | [16-rootcause-selfheal.md](proactive-agent/references/tasks/05-system-guard/16-rootcause-selfheal.md) |
| 17 | 配额、费用与安全审计 | schedule 每日 21:00 | L3 立即告警 / L2 周报 | 用量日志+备份+暴露面扫描（云账单待三期，缺失跳过该源） | disabled | [17-quota-cost-audit.md](proactive-agent/references/tasks/05-system-guard/17-quota-cost-audit.md) |
| 18 | 会话记忆提炼与压缩 | 复用 dream 钩子 | L1 静默写入 | 会话记录+记忆库 | disabled（现有复用） | [18-memory-distill.md](proactive-agent/references/tasks/06-memory-evolution/18-memory-distill.md) |
| 19 | 记忆冲突与过期体检 | 记忆写入事件 + schedule 每周日 23:00 | L2 冲突复核队列 | 记忆库+复核 day-doc | disabled（现有复用） | [19-memory-conflict-check.md](proactive-agent/references/tasks/06-memory-evolution/19-memory-conflict-check.md) |
| 20 | 操作摩擦挖掘与 SOP 草案生成 | schedule 每晚 23:30 | L2 提案队列 / L3 高置信 | 操作日志+SOP 库 | **enabled** | [20-friction-mining.md](proactive-agent/references/tasks/06-memory-evolution/20-friction-mining.md) |
| 21 | 失败与纠偏复盘调优 | 事件：连续失败/频繁纠偏 | L2 复核队列 [写入规则] / L3 高频 | 操作日志+纠偏话术+governance 计数 | disabled | [21-failure-retrospective.md](proactive-agent/references/tasks/06-memory-evolution/21-failure-retrospective.md) |
| 22 | 长期目标盘点与排期助推 | schedule 每周日 19:00 / 停滞事件 | L2 温和助推卡 [帮我占坑][本周跳过] | 记忆目标+产出证据（日历空闲扫描待三期，缺失降级提议专注块） | disabled | [22-goal-nudge.md](proactive-agent/references/tasks/07-longterm-goal/22-goal-nudge.md) |
| 23 | 认知负荷与专注护航 | 事件：深夜高强度/明示专注/冲刺结束 | L1 自动静音 / L2 事后汇总 | 会话活动时间线（专注日程信号待三期） | disabled | [23-focus-guard.md](proactive-agent/references/tasks/07-longterm-goal/23-focus-guard.md) |
| 24 | 隐性需求补全与盲区预警 | 会话内：下达任务/讨论方案当下 | L3 会话内前置确认（直出，不走心跳） | 记忆教训+会话上下文 | disabled | [24-implicit-need.md](proactive-agent/references/tasks/08-in-session/24-implicit-need.md) |
| 25 | 执行受挫自适应绕路 | 会话内：工具报错/计划走不通 | L3 会话内带备选汇报（直出，不走心跳） | 错误输出+记忆解法 | disabled | [25-setback-reroute.md](proactive-agent/references/tasks/08-in-session/25-setback-reroute.md) |
| 26 | 当前工作区卡点帮扶 | 事件：IDE/终端/桌面上下文（同报错≥3/卡滞≥20min） | L2 轻量气泡（零接管） | IDE/终端/桌面集成（三期；缺失→NO_ACTION） | disabled | [26-workspace-block-help.md](proactive-agent/references/tasks/08-in-session/26-workspace-block-help.md) |

## 计数与口径核对

- 26 件 = MVP 4（1/2/14/20，默认 enabled）+ 现有复用 3（15/18/19）+ 二期内部 11（3/5/12/13/16/17/21/22/23/24/25）+ 三期外部依赖 8（4/6/7/8/9/10/11/26），与设计稿 §7 分期表一致。
- 8 大类文件夹：01-commitment（1–4）/ 02-fragment-sync（5–7）/ 03-preparation（8–11）/ 04-external-monitor（12–14）/ 05-system-guard（15–17）/ 06-memory-evolution（18–21）/ 07-longterm-goal（22–23）/ 08-in-session（24–26）。
- 输出档语义：L1=静默账本/日志（无用户可见消息）；L2=聚合简报收口（26 件中的轻量气泡/即时单提示为 L2 特例，见各文件）；L3=即时通知/审批卡（写操作一律现批准链）。全部非 NO_ACTION 结果经守护投递机制投递超级助手会话处置（会话内直出件 5/24/25 除外）。
- 外部依赖件依赖缺失时 NO_ACTION 降级（整任务不运行、不报错打扰）；部分依赖件（3/8/17/22）缺失源跳过、内部源照常。