# RC1 高德网络审计与 RC2 修复

审计日期：2026-08-13

## 清单与打包核验

- 原版 `upstream/MoonWalker-original/app.json` 的 `permissions → network → whitelist` 包含 `https://restapi.amap.com`，另含 Photon 和语录服务三个域名。
- 当前 `app/app.json` 的同一位置包含 `https://restapi.amap.com`。工作副本移除了不再使用的 Photon/语录域名，但从未移除高德域名。
- 仓库根目录没有第二份 `app.json`。`app/tools/pack.mjs` 以 `app/` 为工作目录，执行 `evenhub pack app.json dist`，因此 RC1 使用的是 `app/app.json`。
- RC1 SHA-256 为 `00BB9B9272C821EFF219B53A1517BA8710D7A777EC97FB95E94CA3EF9EED3FA0`。使用当前 `app/app.json` 和 RC1 的 `dist` 两次重打，均得到完全相同的 SHA-256 和 97,356 字节大小。
- RC1 EHPK 二进制元数据记录的原始清单长度为 740 字节，与 `app/app.json` 的 UTF-8 字节长度完全一致。结合官方 CLI 的字节级可重复打包，确认 RC1 包含的就是当前清单；没有发现清单错用或高德白名单丢失。

## 原版与 RC1 请求对照

原版 MoonWalker：

- 地点搜索：`https://restapi.amap.com/v3/place/text`
- 传输：单参数 `fetch(url)`，直接访问高德，无代理。
- 参数：`key`、`keywords`、`city=全国`、`output=json`。

RC1：

- 地点搜索：`https://restapi.amap.com/v3/place/text`
- WGS84 转 GCJ-02：`https://restapi.amap.com/v3/assistant/coordinate/convert`
- 步行路线：`https://restapi.amap.com/v5/direction/walking`
- 三个端点均为 `https://restapi.amap.com` 同源直连，无代理。
- 地点搜索另传分页参数；路线端点另传步行路线所需参数。这些参数不改变网络白名单命中域名。
- RC1 与原版最关键的传输差异是：RC1 三个客户端都向 `fetch` 传入含 `AbortSignal` 的第二参数，原版只调用 `fetch(url)`。

## 结论与最小修复

已排除的根因：高德白名单缺失、错误 `app.json` 被打包、代理链路、地点搜索端点变更。

当前最符合证据的原因是 Even Hub 私测 WebView 的网络边界与 RC1 的 `fetch(url, { signal })` 组合存在兼容性差异。RC1 把底层异常统一转换成“网络连接失败”，因此现有 RC1 日志无法进一步证明原生异常类型；该判断需由 RC2 真机结果最终确认。

RC2 将三个高德客户端统一为与 MoonWalker 相同的单参数 `fetch(url)` 直连。超时和取消改为 Promise 外层的逻辑终止，不把 `AbortSignal` 传过 Even Hub 网络边界。URL 和 Key 不写入错误日志。打包脚本新增高德白名单硬检查，缺失时拒绝出包。

## RC2

- 文件：`app/even-g2-amap-walk-nav-v0.1.1-rc2.ehpk`
- EHPK 内部版本：`0.1.1`
- SHA-256：`A99AA64A94D7AE263339B758128FECD27E8696105E1A1C2FC89A96063D4874EE`
- 大小：97,565 字节
- 自动测试：82 通过，0 失败，1 个需本机 Key 的可选联网测试按设计跳过。
- 额外本机联网核验：步行路线集成测试 1/1 通过；地点搜索直连返回结果。核验过程未输出 Key、完整 URL 或坐标。
- 构建和模拟器冒烟测试：通过。
- 真机状态：尚未验证，不得宣称通过。
