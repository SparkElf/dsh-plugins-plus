# mobile-pairing 0.2.21 三路径真实浏览器 E2E 证据

环境：隔离 DSH_HOME（/tmp/mb-e2e-home，profile mbtest，端口 3097，symlink farm 复用 plus profile 依赖）运行修复后插件；relay 为生产 VPS tokensfree 0.2.11（未改动）；手机侧 ego-browser 全新 context（relay origin 的 cookie/localStorage/SW 已按 origin 清空）。

| 文件 | 路径 | 结果 |
|---|---|---|
| round4-host-login.png | 修复前复现：新配对成功但落地「连接到此 Host」登录页 | 根因证据 |
| round5-path1-fresh-pair.png | 路径1 新配对：落地真实 Harness shell | 通过 |
| round6-path2-reopen.png | 路径2 已配对重开 /bridge/：免扫码自动连接 | 通过 |
| round6-path2-rescan.png | 路径2 已配对重扫新 QR：设备 id 稳定 | 通过 |
| round7-path3-revoked.png | 路径3 桌面撤销后导航：「此设备已下线」页 | 通过 |
| round7-path3-repaired.png | 路径3 返回配对后扫新 QR：重新配对进入 Harness | 通过 |

focused vitest：packages/mobile-bridge 43/43（maxWorkers=2）。
