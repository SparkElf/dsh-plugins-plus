# PWA 安装入口恒可见 0.2.12 三态 E2E 证据

环境：生产 relay tokensfree 0.2.12（bundle sha256 ff34c796…，plugins 859489c）；手机侧 ego-browser 移动视口（Android Chrome UA + 390x844@2x），全新配对（一次性测试桥，设备已撤销）；本地同配方字节 127.0.0.1:18788 对照。部署审计：VPS /opt/dsh-mobile-bridge/DEPLOY-AUDIT-pwa-0.2.12.md。

| 文件 | 路径 | 结果 |
|---|---|---|
| prod-state1-visible.png | 生产新配对落地 relayed marker：「安装到主屏幕」悬浮按钮恒可见（无 beforeinstallprompt，正是报障场景） | 通过 |
| prod-state2-guide.png | 生产点击按钮：Android「安装应用 ⋮（三个点）菜单」指引 overlay | 通过 |
| prod-state2-guide-ios.png | 生产 iPhone Safari UA：分享→添加到主屏幕指引 overlay | 通过 |
| prod-state3-standalone.png | 生产 navigator.standalone=true：入口隐藏，relayed 页面正常 | 通过 |
| prod-state3-installed.png | 生产 localStorage dsh-bridge-pwa-installed=1：入口隐藏 | 通过 |
| state1-visible.png | 本地桌面视口对照：恒可见按钮 | 通过 |
| state3-standalone-hidden.png | 本地 standalone 对照：隐藏 | 通过 |

门禁汇总：
- focused vitest：packages/mobile-bridge-server 27/27（pwa.spec 19 含 14 个新 vm 行为断言：三态/UA 三分支/iPadOS 伪装/prompt 捕获与 dismissed 保留/appinstalled 持久化），maxWorkers=2。
- 本地 ego 单 Space(3)：恒可见、无 prompt 点击指引（other/android/ios）、prompt 捕获一键直装、standalone 隐藏、installed 标记隐藏、配对页无 manifest 零 beforeinstallprompt —— 全 PASS。
- 生产 ego 单 Space(1)：上表 5 帧 + fails=0；测试设备 3664857a… 已撤销（AFTER_COUNT=0），ego origin 清理 remaining 0。
- 已知瞬态：relay restart 使内存票据失效，所有者桌面一次轮换失败后重连自愈（journal 0 重复）。