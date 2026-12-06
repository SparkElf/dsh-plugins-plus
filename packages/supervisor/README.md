# @sparkelf/dsh-plugin-supervisor

## 中文

该软件包是一个独立 Node Supervisor 进程：根据显式 manifest 启动、停止、构建和重启一个 Plus Web runtime，并持有该 Web 端口与本地命令 socket。它不再挂载任何 Host Cordis 插件，也不再捕获或恢复会话——重启后被中断会话的续跑由 Web profile 的 `@deepseek-ai/dsh-session-auto-resume` bundle 负责（标记 running Turn、boot 扫描唤醒、崩溃循环时先询问）。恢复编排语义（goal 重新置执行、子代理续派）由部署的全局唤醒规则承载，不在本进程内。

### 使用

本软件包提供 `dsh-plus-supervisor` 可执行文件。Supervisor 读取以下 manifest：

```json
{
  "dshHome": "/root/.dsh",
  "port": 3080,
  "supervisorPort": 3082,
  "socketPath": "/root/.dsh/supervisor/runtime.sock",
  "runtime": {
    "command": "node",
    "args": ["/path/to/apps/cli/lib/bin.js", "--profile", "plus", "--port", "3080", "--no-open"],
    "cwd": "/path/to/materialized-dsh"
  },
  "build": {
    "command": "pnpm",
    "args": ["run", "build:official"],
    "cwd": "/path/to/materialized-dsh"
  }
}
```

使用 `dsh-plus-supervisor --manifest <path>` 启动 Supervisor。同一可执行文件还接受放在 `--manifest` 前的 `status`、`start`、`stop`、`restart`、`reload` 和 `rebuild-and-restart`。进度页监听配置的 `supervisorPort`，展示 process、build 与 ready 阶段。

一次重启依次执行：可选构建、停止旧进程、启动配置的命令、等待 Web 端口监听。Web 起来后由其 profile 内的 session-auto-resume 自行扫描并续跑被中断的会话；Supervisor 不发送任何恢复消息。Web 子进程自行退出时，Supervisor 按退避自动 respawn（最多 5 次）。

部署注意：systemd 单元管理的是 daemon 而非 web，须设 `KillMode=process`（见 `systemd/deepseek-harness-plus.killmode.conf`），由 daemon 统一停 web，避免 control-group 在 stop 时越序杀进程。安装：`cp systemd/deepseek-harness-plus.killmode.conf /etc/systemd/system/deepseek-harness-plus.service.d/killmode.conf && systemctl daemon-reload`。

### 已知限制

- 每个 Supervisor 进程管理一个 runtime manifest 和一个 Web 端口。
- Supervisor 只等待 Web 端口监听即置 ready；会话续跑的就绪与进度由 Web profile 的 session-auto-resume 卡片呈现。

## English

This package is a plain Node Supervisor process: it starts, stops, rebuilds, and restarts one explicitly described Plus Web runtime, and owns that Web port and a local command socket. It mounts no Host Cordis plugin and no longer captures or recovers Sessions — continuing the Sessions a restart interrupted belongs to the Web profile's `@deepseek-ai/dsh-session-auto-resume` bundle (marks running Turns, scans and resumes them at boot, asks first on a crash loop). The recovery orchestration semantics (re-arming a paused goal, re-dispatching subagents) are carried by the deployment's global wake rules, not by this process.

### Usage

The package provides the `dsh-plus-supervisor` executable. The Supervisor reads this manifest:

```json
{
  "dshHome": "/root/.dsh",
  "port": 3080,
  "supervisorPort": 3082,
  "socketPath": "/root/.dsh/supervisor/runtime.sock",
  "runtime": {
    "command": "node",
    "args": ["/path/to/apps/cli/lib/bin.js", "--profile", "plus", "--port", "3080", "--no-open"],
    "cwd": "/path/to/materialized-dsh"
  },
  "build": {
    "command": "pnpm",
    "args": ["run", "build:official"],
    "cwd": "/path/to/materialized-dsh"
  }
}
```

Start the Supervisor with `dsh-plus-supervisor --manifest <path>`. The same executable accepts `status`, `start`, `stop`, `restart`, `reload`, and `rebuild-and-restart` before `--manifest`. The progress page listens on the configured `supervisorPort` and reports the process, build, and ready phases.

A restart performs one ordered operation: optional build, stop the old process, start the configured command, wait for its Web port to listen. Once Web is up, the session-auto-resume bundle inside its profile scans and continues the interrupted Sessions on its own; the Supervisor sends no recovery message. When the Web child exits on its own, the Supervisor respawns it with backoff (at most 5 attempts).

Deployment note: the systemd unit manages the daemon, not the web, and must set `KillMode=process` (see `systemd/deepseek-harness-plus.killmode.conf`) so the daemon stops web in order rather than the control-group killing processes out of sequence on stop. Install: `cp systemd/deepseek-harness-plus.killmode.conf /etc/systemd/system/deepseek-harness-plus.service.d/killmode.conf && systemctl daemon-reload`.

### Known Limitations

- The Supervisor manages one runtime manifest and one Web port per process.
- The Supervisor marks ready as soon as the Web port listens; continuation readiness and progress are shown by the Web profile's session-auto-resume card.

The implementation was extracted from `SparkElf/deepseek-harness-plus` master at `d57a57795f25753a3ccf7d69fc25a34fa2e77d9e`.

## Accepted profile guard

Install `runtime/profile-guard.mjs` at a stable path outside the mutable profile, then add it as the service `ExecStartPre`. A closure-verified promotion explicitly records the accepted profile:

`dsh-plus-profile-guard accept --profile /path/to/profile --profile-link ~/.dsh/profiles/plus --manifest ~/.dsh/supervisor/runtime.json --state ~/.dsh/supervisor/accepted-profile.json`

Every Supervisor start must run:

`node ~/.dsh/supervisor/profile-guard.mjs guard --state ~/.dsh/supervisor/accepted-profile.json`

The guard verifies the accepted profile complete runtime fingerprint. If an updater changed the profile symlink without a new explicit acceptance, it atomically restores both the accepted symlink and its status-free runtime manifest before any code is imported from the mutable profile.
