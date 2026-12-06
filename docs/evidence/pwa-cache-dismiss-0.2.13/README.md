# PWA dismiss 持久隐藏 + 解密资产 cache-first + open 握手超时 0.2.13 E2E 证据

环境：生产 relay tokensfree 0.2.13（bundle sha256 b73e809a…，plugins 364557c）+ 本地同配方字节 127.0.0.1:18788 对照；ego 单 Space(22) 移动视口（Android Chrome UA + 390x844@2x），CDP Network.setCacheDisabled 排除浏览器 HTTP cache；生产用一次性测试桥 fc13b124（设备 2146e9c2 已撤销 AFTER_COUNT=0）。部署审计：VPS /opt/dsh-mobile-bridge/DEPLOY-AUDIT-pwa-0.2.13.md。

| 文件 | 结果 |
|---|---|
| prod-cold.png | 生产新配对冷加载：relayed marker（非 Sub2API）+ 资产经 relay（js/css 各 1 次）|
| prod-warm.png | 生产二次加载：资产 relay 增量 0（CacheStorage 命中），页面正常 |
| prod-btn-visible.png | 生产「安装到主屏幕」悬浮按钮 + 旁 × 关闭入口恒可见 |
| prod-dismiss-close.png | 生产点 × 后：按钮+× 消失，localStorage dsh-bridge-pwa-dismissed=1，页面正常 |
| prod-guide.png | 生产点按钮（无 beforeinstallprompt 报障场景）：Android ⋮（三个点）指引 + 「关闭后不再显示此按钮；之后仍可随时在浏览器菜单中安装」+ 知道了 |
| prod-dismiss-guide.png | 生产点知道了后：overlay+按钮+× 全消失，flag=1 |
| local-guide.png / local-dismiss-close.png | 本地对照：指引 / × dismiss 后隐藏 |

门禁汇总：
- focused vitest 49/49（pwa.spec 41：dismiss 8 + SW 缓存 8 vm + open 超时 5 vm + facade 2 + 原有），maxWorkers=2，serial-heavy；mobile-bridge-server tsc 0 错。
- 缓存命中权威判据（SW respondWith transferSize 恒 0，故用 Host relay 增量 + CacheStorage match）：
  - 本地干净冷/热（round-06）：冷 relay js1/css1/api1/shell1，桶 matchCount3 matches{js200,css200,api null}；热 relay **js0/css0**/api1/shell1，三载稳定。
  - 生产冷/热（round-10）：冷 relay js1/css1，热 **js0/css0**；桶 dshmb-assets-19d1b7950c92496c matchCount3，api 永不缓存（match null，每载 relay）。
- 首屏耗时对比：
  - 生产真实链路：DCL 1742→276ms（6.3x，-1466ms）；assetExecuted 1739→275ms（6.3x，-1464ms）；load 3469→2244ms；wall 7314→2356ms。
  - 本地慢链路（资产 800ms 延迟，round-09）：DCL 1053→105ms、assetExecuted 1052→100ms（~10x）。
- 应用 WS open 握手慢链路（Host open 延迟 4s，round-08）：默认 15s → open 成功 openAt5747ms（3s 必失败场景）；localStorage 覆盖 1000ms → closed:1011 快速失败可重试。
- dismiss：× 与指引知道了两路均隐藏按钮+×+flag=1，reload 保持隐藏；standalone 首载隐藏（vm 断言）。
- 非200不缓存旁证：ego 内部请求 /dist/detector.js、AdobeClean 字体、favicon 被 mock Host 404，每载重 relay（不缓存）。