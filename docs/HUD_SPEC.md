# EVEN G2 中文步行 HUD 规范

## 目标与边界

V0.1 HUD 只显示步行逐向信息，不显示小地图、语音、驾车、骑行、收藏、账号或后台服务。HUD 数据只来自项目自有的 `RouteTracker → HudViewModel`，不在跟踪算法中拼接 UI 字符串。

## 三层信息

G2 画布按 576 × 288 设计：

1. 顶层：64 × 64 单色动作位图 + 大距离，例如 `右转位图 120m`。
2. 中层：当前动作与道路，最多约 18 个中文字符，例如 `右转进入人民路`。
3. 底层：优先显示下一步，例如 `下一步 ← 建设路`；最后一步回退为 `剩余 1.8km · 约24分钟`。

重算固定显示：`正在重新规划…` / `继续留意周围道路`。到达固定显示：`✓ 已到达` / 目的地。错误显示：`导航暂不可用` / 手机端可理解的简短错误。

## formatter 与 ViewModel

- `hud/formatter.js`：maneuver → 箭头/中文动作、米/公里、分钟、道路名与 instruction 截断。
- `hud/view-model.js`：把 `NavigationSnapshot` 转为不可变 `HudModel`，并生成内容 `signature`。
- `hud/arrow-bitmap.js`：在运行时生成项目自有 64 × 64 黑白 PNG 位图。G2 不依赖 Unicode 箭头字形；手机和网页模拟器仍显示字符便于审阅。
- `hud/even-hub-renderer.js`：唯一允许调用 Even Hub SDK HUD 更新接口的模块。

`HudModel` 字段：`mode`、`arrow`、`arrowKey`、`distanceText`、`currentText`、`nextText`、`signature`。

## 动作映射

| Maneuver | 手机/模拟器箭头 | 中文动作 | G2 降级位图 |
| --- | --- | --- | --- |
| straight | ↑ | 直行 | 向上箭头 |
| left | ← | 左转 | 左箭头 |
| right | → | 右转 | 右箭头 |
| slight-left | ↖ | 向左前方 | 左前箭头 |
| slight-right | ↗ | 向右前方 | 右前箭头 |
| uturn | ↩ | 掉头 | U 形箭头 |
| crosswalk | ↑ | 通过人行横道 | 向上箭头 |
| stairs | ↑ | 走楼梯 | 向上箭头 |
| arrive | ✓ | 到达目的地 | 对勾 |
| unknown | ↑ | 继续步行 | 向上箭头 |

未知动作保留原 instruction；instruction 也为空才回退为“继续步行”。道路名先截到 9 个字符，再组装当前提示；formatter 将当前/下一行分别限制为 16/17 个字符，最终 ViewModel 再以 18/19 个字符保护 SDK 容器，不把动作词缩掉。

## 刷新与生命周期

`EvenHubHudRenderer` 串行发送 SDK 操作，避免并发写容器：

- 进入导航时一次性 `rebuildPageContainer` 创建 1 个图片容器和 3 个文本容器。
- 箭头变化时才 `updateImageRawData`。
- 单行变化时才 `textContainerUpgrade`；`signature` 相同直接跳过，因此 2Hz GPS 不会造成无意义刷新和闪烁。
- 停止、到达、断开或页面卸载时停止位置监听、取消重算、清空 renderer 状态。
- 设备状态与眼镜事件使用 SDK 返回的 unsubscribe 函数，并在页面卸载时注销。

## 六个模拟场景

开发服务器打开 `?mock=hud&scenario=right-turn`，可在顶部切换：`straight`、`right-turn`、`left-turn`、`rerouting`、`arrived`、`error`。场景全部是人工数据，不含 Key 或个人位置。网页 mock 冒烟已通过；当前锁文件没有提供 `evenhub-simulator` 可执行文件，因此 `npm run simulator` 在本机尚不能启动官方模拟器，需后续按 Even 官方工具安装流程补齐。

## 真机待确认

1. 字体：中文字号、标点和省略号在 G2 内置字体中的实际可读性；动作箭头以位图兜底。
2. 刷新：连续步行时图片/文字增量更新是否无闪烁，SDK 对 `contentLength` 的镜片端表现。
3. GPS：城市峡谷、平行道路和路口处的 accuracy、step 切换与 30m/5s 偏航阈值。

## 0.2.0 路线位图与 Bridge 接入

`HudRouteModel → 归一化几何 → HudBitmapFrame → 离屏 Canvas` 仍是无 SDK 的纯渲染管线。新增的 `EvenHudImageAdapter` 独占图像 bridge 调用；高德解析、路线跟踪与 Canvas renderer 均不依赖 bridge。

### 逻辑尺寸与 SDK 审计

- 逻辑画布和默认栅格输出固定为 576 × 288，符合 G2 显示目标。
- 当前安装的 `@evenrealities/even_hub_sdk@0.0.12` 类型声明把单个 `ImageContainerProperty` 限制为宽 20–288、高 20–144；本次未升级 SDK 或锁文件。
- Bridge 布局使用居中在左侧的 288×144 图像容器 `(x=0,y=72)`，右侧保留三个原生文字容器。576×288 仍是设计/快照逻辑画布，不能据此声称单个图像容器已经覆盖镜片全屏。
- `renderHudBitmap` 可通过配置缩放到其他输出尺寸，所有布局仍从 576×288 逻辑坐标等比计算。

### 信息层级

画面采用仪表级单色导航布局：

- 左侧约 326×256：粗局部路线、已走过弱灰路线、当前位置圆环、下一转弯菱形。
- 右侧约 194×252：矢量方向箭头、大距离、当前指令 1–2 行、较弱的下一步单行。
- 不显示底图、POI、交通颜色、图例或沿途道路名。
- 字号、线宽、安全边距和文字上限集中在 `bitmap-config.js`；超长中文按像素宽度换行和省略，不依赖固定英文字符宽度。
- 箭头由 Canvas 路径绘制，不依赖镜片字体是否包含 Unicode 箭头。
- 最终像素量化为 0/85/170/255 四级灰度，透明度固定为 255。

### 快照与可重复命令

运行 `npm run snapshot:hud` 会从不含真实位置的固定 fixture 生成：直行、左转、右转、曲线、掉头、超长中文、无下一步共 7 张 PNG，并在 `docs/evidence/v0.1.2/hud-bitmap/test-results/pixel-snapshots.json` 写入 PNG 与 RGBA SHA-256、字节数和性能数据。

`tests/hud-bitmap-renderer.test.js` 重新栅格化相同 fixture，逐张校验 576×288 尺寸、四级灰度、PNG 哈希和像素哈希；快照变化必须显式重新生成并视觉复核。

### 性能与刷新策略

本地 Node v26.3.0、`@napi-rs/canvas` 的 280 次离屏样本结果，以证据 JSON 为准：

- 本次快照基准的纯绘制与四级灰度量化：平均约 1.47 ms，P95 约 1.84 ms。
- PNG 证据编码：平均约 3.53 ms，P95 约 4.14 ms。
- 绘制加 PNG 证据编码平均约 4.99 ms；实际 bridge 路径不做 PNG 编码，而是线性提取 Gray8。
- RGBA 原始帧 663,552 B；Gray8 165,888 B；Gray4 理论载荷 82,944 B；实际 PNG 约 3.7–6.0 KB，随内容变化。
- 一个 576×288 RGBA 帧的确定性像素内存是 648 KiB。基准进程 RSS 增量约 176.5 MiB，包含原生 Canvas 运行时、7 个场景和重复分配，不能当成手机单帧常驻内存。
- `HudBitmapRenderGate` 使用内容签名去重，并默认至少间隔 500 ms；预估上限 2 Hz。位置回调只是候选更新来源，内容不变或仍在节流窗口时不会重绘。

当前未测量 BLE/bridge 发送耗时，刷新上限只是渲染侧预算，不代表真机安全刷新频率。

### 图像能力门禁与回退

- 设置中的实验开关分为 `off`、`test`、`dynamic`，默认 `off`。
- `test`/`dynamic` 第一次建立容器时只发送一张非对称固定测试帧，用于确认上方箭头、边框、尺寸和四级灰度。动态模式必须先由用户点击确认；确认前不会发送路线帧。
- 动态路线沿用内容签名和 500ms 门控，不在每次 location 回调中无条件重绘或发送。
- 每个 SDK 帧从 288×144 四级灰度 RGBA 转为 41,472 B Gray8；由锁定 SDK 的 `ImageRawDataUpdate` 标记 `compressMode: 2` 并完成 Gray4/LZ4 处理。理论 Gray4 数据为 20,736 B，实际 bridge 载荷由 SDK 决定。
- 图像创建、RGBA/Gray8 校验、SDK 灰度转换或发送失败后，adapter 立即禁用本次路线骨架并通过页面重建恢复原来的箭头位图 + 三行文字 HUD。
- 销毁同样通过页面重建移除路线图像；锁定 SDK 没有单独销毁某个图片容器的方法。
- `ImageRawDataUpdateResult` 的整数 `2` 在锁定 SDK 中规范化为 `imageSizeInvalid`，类型注释明确宿主也可能用它表达灰度转换失败；若宿主直接返回字符串 `imageToGray4Failed`，adapter 会单独翻译。

真实 G2 的方向、物理大小、灰度、边框完整性和安全刷新率仍需固定测试帧真机确认，不得由自动测试替代。
