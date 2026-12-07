# @sparkelf/dsh-artifact-app

DataOps 驾驶舱（Artifact App）在 DSH 右侧栏的入口：驾驶舱列表、沙箱查看器、HTML 文件预览、外链分享、模型工具和 `artifact-app-authoring` 技能。

## 组成

| 部分 | 作用 |
| --- | --- |
| `GET /dsh-artifact-app/config` | 客户端读取 render / gateway 地址与 tab type |
| `GET /dsh-artifact-app/token` | 同源页面读取当前工作区 DataOps token（只用于 postMessage 注入 iframe） |
| `GET /dsh-artifact-app/apps` | 驾驶舱列表代理（浏览器不持有读接口 token） |
| `POST /dsh-artifact-app/preview` | HTML 文件预览：按文件路径建/复用草稿 |
| `GET /dsh-artifact-app/render/:id` | 取 HTML、校验合同、注入主题 / ECharts / runtime，返回 `text/html` + CSP |
| `GET /dsh-artifact-app/gateway/api/artifact-apps/:id/{query,call-api,html,export}` | 沙箱 HTML 唯一出口；只代理取数/详情/导出接口，带 CORS |
| `GET /dsh-artifact-app/open/events` | SSE：`open_cockpit` / `cockpit_updated`，客户端据此开 tab、刷新查看器 |
| `GET/POST /dsh-artifact-app/shares`、`PATCH/DELETE /dsh-artifact-app/shares/:id` | 分享管理 API：生成 / 列表+审计 / 改期改次数 / 吊销（每次经 DataOps `canManage` 裁决） |
| `GET /dsh-artifact-app/share/:token` | 外链入口：万相登录校验 + READ/临时READ 校验，返回只读 viewer 壳页 |
| `GET /dsh-artifact-app/share/:token/render` | 外链沙箱文档：固定读已发布版本，注入 runtime + CSP |
| `POST /dsh-artifact-app/share/:token/gateway/api/artifact-apps/:id/{query,call-api}` | 外链只读取数出口；禁 export/html/grants，绑定分享对应的驾驶舱 |
| `POST /dsh-artifact-app/ask` | 问一问：血缘 scoped 续问，AG-UI 子集 SSE 流式回答（登录态） |
| `POST /dsh-artifact-app/share/:token/ask` | 外链问一问：token 绑定 + 速率限制，只读续问 |
| `GET /dsh-artifact-app/copilot.js` | share 壳页加载的 standalone copilot 脚本（与 React client 同一 core） |

## 工具

`artifact_template_list`、`artifact_template_publish`、`artifact_template_get`、`component_search`、`component_read`、`cockpit_list`、`cockpit_get`、`cockpit_publish`、`cockpit_open`、`cockpit_update`、`cockpit_delete`（插件审批）、`cockpit_grant`、`cockpit_share`（create/list/update/revoke）。

没有 `cockpit_create` / `cockpit_save_html` / `cockpit_preview`：草稿就是工作区里的 HTML 文件。

## 客户端

- 右侧栏 tab `dataops-artifact-apps`（标题「驾驶舱」）：列表 + 沙箱 iframe 查看器。
- 应用卡「分享」按钮（仅 `canManage` 时显示）打开分享对话框：生成外链（有效期 / 次数 / 备注）、复制链接、改期/次数、吊销、审计列表。
- HTML 文件查看器：只匹配 `/artifact-apps/**/*.html` 且文件头含 `<meta name="artifact-app" content="cockpit">`；打开即建/复用预览草稿并渲染。
- `OpenCockpitBridge`：SSE → `betterSidebar.openTab` / `updateTab`。

## 问一问（Cockpit Copilot）

血缘感知的块级续问，设计定案见 `docs/design/cockpit-copilot.md`（仓库根 docs）。

- **开关**：artifact HTML head 的 `<meta name="artifact-app-ai-copilot" content="true">` 是唯一开关，默认关。生成期由 `artifact-app-authoring` 技能按用户意愿写入；client 组件与 `/ask` 都只在开启时挂载/放行。
- **埋点**：每个语义块挂 `data-provenance={resourceRef,sql,aggKey,asOf}`（baked 块回填当次 execute_sql；query 块同写并给 `artifactApp.query` 传 `key`，运行时记 `window.__provenance[key]` 兜底）。托管 Wyn 块的 pivot 坐标变体共用同一 context schema，执行通道待 bi-proxy bridge 落地（当前显式 501）。
- **交互**：hover 语义块 → 块旁浮现 bot 头像 +「问一问」指示按钮；点击 → 锚定块边的 popover：口径/环比/下钻 top3 预设 chips + /ask 首帧 AI 推荐 2-3 条；回车或点 chip → 改参 SQL（可展开）→ execute_sql 真值表 → 流式解释 → 追问 chips。Esc/外点关闭，移动端长按触发。
- **scoped**：执行 sources 一律服务端从 artifact HTML 声明重建；resourceRef 越源 403、种子 SQL 不命中声明口径 403；SQL 守卫单句 SELECT/WITH、禁写禁 DDL、alias ⊆ 声明、LIMIT≤200。DataOps 仍是资源权限唯一权威。
- **ephemeral**：续问会话是插件实例内存（TTL 30min、≤8 轮、≤100 条 FIFO），不落 DSH 主会话、不落盘；浮窗关闭即弃。
- **模型**：走现成 `ctx.get('llm')` + `agentDefaultModel.currentSelection()`，零新增 MCP/DSH 工具；llm 不可用返回 503。
- **WebMCP**：`navigator.modelContext.registerTool('ask-metric')` 可选标准轨，Config `webMcpEnabled` 默认 false。

## 外链分享

### 链接与登录链路（cookie SSO）

外链形如 `<门户 origin>/dsh-artifact-app/share/<token>`，走万相网关：

1. **已登录（免登录）**：浏览器带有效 `dataops_dsh_session` cookie 时，Nginx `auth_request`
   静默放行，并把调用者的 DataOps runtime JWT 注入 `Authorization`。插件用该 JWT 打
   `/api/auth/me` 确认身份，再校验分享 token，然后渲染只读 viewer——全程无登录交互。
2. **未登录 / 会话过期（跳登录）**：请求到达插件但没有可用 Bearer（直连、或 `me` 返回 401）时，
   插件 302 到 `<门户 origin>/?returnUrl=<分享路径>`（万相登录入口）。登录后重新打开链接即走免登录路径。
   经 box Nginx 且无 cookie 时，401 在网关层产生（到不了插件）；如需网关层直接跳登录，可在
   `dsh-artifact-app` location 内加 `error_page 401 = @share_login;` + `location @share_login { return 302 /?returnUrl=$request_uri; }`
   （部署侧可选增强，本包不改 Nginx）。

### 权限校验

- 调用者 JWT 打 DataOps `GET /api/artifact-apps/:id`：200 = 自有 READ/MANAGE（取数注入**本人 JWT**，
  审计记 `via=grant`）；403/404 = 无授权，凭已兑换的分享 token 获得**临时 READ**（审计记 `via=share`）。
- 临时 READ 只在外链边界生效：HTML 固定读**已发布版本**、经工作区凭证取回；iframe 只注入分享 token
  占位符，**绝不注入签发者 JWT**；分享网关识别占位符后用工作区凭证取数。DataOps 仍是永久授权的唯一权威。
- 只读：分享网关仅放行 `query`/`call-api`，且驾驶舱 id 必须与 token 绑定值一致；无 export/html/grants/元数据写。

### Token 设计

`s1.<base64url(payload)>.<base64url(HMAC-SHA256)>`，payload = `{ v, sid(分享id), cid(驾驶舱id), exp, max }`。
签名密钥为工作区本地随机 32 字节（`share-secret`，0600）。记录（吊销状态、已用次数、备注、创建人）存
`shares.json`（原子写），审计追加 `shares-audit.jsonl`（create/update/revoke/open/deny/ask）。目录约定与
dataops-managed 相同：`$DSH_HOME/artifact-app/`（缺省 `/workspace/.dataops/dsh/artifact-app/`）。
有效期/次数以**记录为准**（改期后旧 token 的自包含 claim 失效即拒），吊销立即生效。
次数按「打开外链」计数；render/gateway 子资源不计数，但仍受签名/有效期/吊销约束。

### 路由边界（重要）

万相 Nginx 按调用者 cookie 把 `/dsh-artifact-app/*` 路由到**调用者本人的工作区**，而分享记录与签名密钥
是工作区本地状态，DataOps 后端也没有 shares API。因此：

- 外链在「网关路由到签发工作区」时完整可用：共享工作区部署、签发者本人打开、standalone DSH。
- 跨工作区接收者会落到自己的工作区，token 无法验证 → 明确拒绝（「可能由其他工作区签发」）。
- 真正的跨工作区临时 READ 需要后端扩展：`artifact_app_shares` 表 + `POST/GET/DELETE /api/artifact-apps/:id/shares`
  （MANAGE 门禁）+ AuthGuard/资源服务接受 `?shareToken=` 作为临时 READ 依据（含吊销/次数/有效期），
  前端/插件只需把 token 透传给后端。该扩展不在本包范围内。

现有 grants 流程（`cockpit_grant`、列表可见性、授权后双方各自列表可见）零改动。

## 配置

```yaml
- insert:
    - id: artifact-app
      name: '@sparkelf/dsh-artifact-app'
      config:
        baseUrl: http://host.docker.internal:3101   # DataOps API
        webBaseUrl: ''                              # 浏览器可达的 DataOps 前端；空则用请求 origin
        credentialRef: DATAOPS_ACCESS_TOKEN         # 与 dataops-managed 共用
        htmlMaxBytes: 2097152
        injectRuntime: true
        workspaceRoot: /workspace                   # html_path 的相对根
        requestTimeoutMs: 30000
        askRatePerMinute: 12          # 登录态 /ask 每调用方 IP 每分钟上限
        askShareRatePerMinute: 6      # 外链 /ask 每 token 每分钟上限
        webMcpEnabled: false          # WebMCP registerTool 标准轨，默认关
```

## 安全

- 驾驶舱 HTML 视为不可信内容：iframe `sandbox="allow-scripts"`（opaque origin），CSP 禁止外链，只放行 DSH origin 的 gateway。
- token 不进 HTML、不进 URL；由父页面 `postMessage` 注入运行时闭包，401 时重取并重发。
- 分享 token 进 URL（外链的本质）：签名防篡改、限时限次、可吊销；审计记录打开/拒绝。临时查看者的页面永远拿不到签发者 JWT。
- 发布前校验 `window.artifactApp`、`artifactApp.ready()`、`data-slot="charts"`、无外链资源、≤ `htmlMaxBytes`；缺项返回 `TEMPLATE_CONTRACT_MISSING`。
- 授权始终在 DataOps API：插件不复刻权限规则；技能按 `artifact-app:create` 披露。
- 问一问 scoped：sources 服务端重建、种子 SQL 必须命中声明口径、跨源 403；share 态 token 绑定 + 速率限制；凭据不进日志/审计/SSE/错误文案。

## 开发

```bash
npm run build      # tsdown：lib/index.js + lib/client.js + lib/copilot.js
npm run typecheck
```
