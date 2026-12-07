# Even HUD 图像适配器契约

审计与实现日期：2026-08-13。锁定依赖：`@evenrealities/even_hub_sdk@0.0.12`。本步骤没有升级依赖或改写锁文件。

## 锁定 SDK 证据

以本地锁文件、`node_modules/@evenrealities/even_hub_sdk/dist/index.d.ts` 和同包 README 为准：

- `new ImageContainerProperty({ xPosition, yPosition, width, height, containerID, containerName })`；宽度范围 20–288，高度范围 20–144。
- `new ImageRawDataUpdate({ containerID, containerName, imageData })`；`imageData` 类型是 `number[] | string | Uint8Array | ArrayBuffer`。
- `bridge.updateImageRawData(data): Promise<ImageRawDataUpdateResult>`。
- 返回枚举为 `success`、`imageException`、`imageSizeInvalid`、`imageToGray4Failed`、`sendFailed`；宿主整数为 0–3，整数 2 存在“尺寸/灰度转换”二义性。
- 页面最多 4 个图片容器、8 个文字容器、总计 1–12 个容器。
- SDK 没有单独销毁某个图片容器的方法；移除图片必须用 `rebuildPageContainer` 重建页面，停止整个页面才使用 `shutDownPageContainer`。

同包 README 展示灰度字节数组，并说明 SDK 内部会使用 LZ4。只读上游 MoonWalker 快照把 Canvas PNG 去掉 data URL 前缀后以 base64 string 传入同一 API，但这不是锁定 `0.0.12` README 的当前首选形式。本项目按当前 README 把四级灰度 RGBA 转换成长度严格为 `288×144 = 41,472` 的 Gray8 `Uint8Array`；`ImageRawDataUpdate.toJson()` 会保留字节并加入 `compressMode: 2`，由 SDK 完成后续 Gray4/LZ4 处理。发送前验证源帧尺寸、RGBA 长度、0/85/170/255 四级灰度和 alpha=255。真实镜片灰度转换仍由固定测试帧验证。

## 页面布局与 ID

路线图像复用本项目文字 HUD 中原箭头容器的 ID `2101`，但不会在同一页面同时创建两个 `2101`：

- 路线图模式：`2101 nav-route-image`，`x=0,y=72,width=288,height=144`；右侧保留 `2102` 距离、`2103` 当前提示、`2104` 下一提示。
- 纯文字回退：`2101 nav-arrow` 恢复为 64×64 动作位图；`2102`–`2104` 恢复原三层文字布局。

所有页面切换均为一次 `RebuildPageContainer`。图像和文字不会由两个模块分别无序创建。

## `EvenHudImageAdapter` API

- `probeCapabilities()`：只读检查 feature、bridge、`rebuildPageContainer`、`updateImageRawData` 和布局回调。
- `initialize({ textModel, testBitmap })`：幂等创建图文共存页面，并且首次只发送固定测试帧。
- `update(bitmap)`：串行、同签名去重地发送动态 288×144 Gray8 路线帧。
- `setConnected(boolean)`：同步设备连接状态；断开后拒绝更新。
- `disable(error?)`：关闭路线骨架并恢复纯文字 HUD。
- `destroy()`：幂等销毁适配器状态，并以页面重建移除路线图像。

状态为 `idle → ready → active`；失败进入 `disabled`；销毁进入 `destroyed`。适配器翻译 feature 关闭、bridge 不可用/未就绪、G2 未连接、能力缺失、容器创建失败、RGBA/Gray8 无效、图片异常、尺寸无效、灰度转换失败和发送失败。日志只记录这些稳定错误码，不记录图片、坐标、URL 或 Key。

## 安全门禁与生命周期

- feature flag 默认 `off`，另有固定测试帧 `test` 和动态路线 `dynamic`。
- 固定测试帧为 288×144 非对称四级灰度图：完整边框、左上方向箭头、两级灰条和右下标记。它能暴露镜像、旋转、裁切、缩放和灰阶问题。
- 动态模式在测试帧人工确认前不会发送路线；确认后仍受内容签名和 500ms 最小间隔控制。
- 任一图像失败只关闭骨架，手机导航与文字 HUD 继续。
- 停止导航、切换模式和页面清理会销毁 adapter；重复初始化、重复销毁、销毁后更新均安全。

## 未改动的保护项

本步骤没有修改 Even App Location provider、`app.json` 的 location 权限、`https://restapi.amap.com` 白名单、高德请求/错误入口或 KeyProvider，也没有修改 `upstream/`。这些链路必须在后续回归中继续检查。
