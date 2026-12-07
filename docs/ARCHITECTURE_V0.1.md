# V0.1 清洁室架构

## 设计目标

以 `app/` 中的 MoonWalker 工作副本为 UI 与 Even Hub 接入基线，独立实现中文目的地搜索、高德步行路线、路线跟踪、偏航重算、到达和 EVEN G2 中文逐向 HUD。`upstream/MoonWalker-original/` 永久只读。

## 模块边界

建议在 `app/src/` 下逐步形成以下边界；具体文件名可在实现阶段细化，但依赖方向必须保持清晰。

### `geo/`：坐标与几何

职责：

- 明确标注 `WGS84` 与 `GCJ02` 坐标类型；
- WGS84 → GCJ-02 转换；
- 两点距离、点到线段/折线距离、最近投影点；
- 可测试的纯函数，不执行网络请求或 UI 更新。

禁止：读取环境变量、直接调用高德、操作 DOM 或 Even Hub Bridge。

### `amap/`：请求与解析

职责：

- 从配置接收高德 Web 服务 Key，不持久化或记录 Key；
- 中文 POI 搜索请求与响应校验；
- 步行 Directions 请求、错误分类、超时与取消；
- `AMapRouteParser` 将高德响应解析为项目自有的 `Route`、`RouteStep` 和路线折线模型。

输出模型至少应包含：总距离、总时长、路线 polyline、按顺序排列的 steps、每个 step 的中文指令、距离和 polyline。

### `navigation/`：路线跟踪与重算

职责：

- `RouteTracker` 接收标准化位置和解析后的路线；
- 计算路线进度、当前 step、下一 step、到路线折线的最近距离；
- 偏航规则：离路线超过 30m 且持续约 5 秒后触发一次重算；
- 重算期间去重，同一次持续偏航只触发一次；取得新路线或恢复后才能重新武装；
- 到达判断与导航状态机。

此模块不直接执行 fetch、不操作 DOM、不调用 Even Hub SDK；它通过事件或返回值提出 `rerouteRequested`、`arrived` 和 HUD 所需状态。

### `hud/`：中文显示

职责：

- 将导航状态格式化为有限长度的中文当前提示和下一提示；
- 格式化距离、到达、重算中和错误状态；
- 管理 EVEN G2 容器布局与最小必要更新；
- 通过窄接口包装 Even Hub SDK，避免业务层依赖 SDK 细节。

### `ui/`：手机端

职责：

- 中文目的地输入、搜索结果选择和导航控制；
- 显示定位、请求、导航、偏航重算、到达与错误状态；
- 组合配置与服务，不承担坐标算法、路线解析或路线跟踪计算。

### `tests/` 与 `test-fixtures/`

- `tests/`：纯函数、解析器、跟踪状态机和集成边界测试。
- `test-fixtures/`：脱敏且固定的高德响应、GPS 轨迹和路线样本；不得包含真实 Key。
- 测试必须覆盖正常步行、step 切换、短暂偏离不重算、持续偏航只重算一次、恢复后再次偏航、到达和错误响应。

## 自有核心模型

建议的概念模型：

- `Coordinate { lat, lng, datum }`
- `Route { id, distanceM, durationS, polyline, steps }`
- `RouteStep { index, instructionZh, distanceM, polyline }`
- `NavigationProgress { currentStepIndex, nextStepIndex, distanceToRouteM, distanceToStepEndM, distanceToDestinationM }`
- `NavigationState = idle | locating | routing | navigating | rerouting | arrived | error`
- `HudModel { primaryZh, secondaryZh, distanceText, state }`

名称是本项目的设计草案，不来自 `g2-drive-nav` 源码；实现时可以在不改变边界的前提下调整。

## 文字数据流

```text
GPS(WGS84)
  → geo/WGS84ToGCJ02
  → 高德坐标(GCJ-02)
  → amap/中文地点搜索 + 高德步行路线
  → AMapRouteParser
  → RouteTracker
  → 中文 HUD Model
  → hud/Even Hub Adapter
  → Even Hub SDK
  → EVEN G2
```

手机 UI 同时消费搜索结果和 `RouteTracker` 状态，但不绕过模块直接计算路线进度。

## 重算数据流

```text
GPS 更新
  → RouteTracker 计算贴线距离
  → 距离 > 30m？
      否：清除偏航计时并继续
      是：开始/延续偏航计时
  → 持续约 5 秒且本轮尚未触发？
      否：继续跟踪
      是：发出一次 rerouteRequested
  → amap 请求新步行路线
  → AMapRouteParser
  → RouteTracker.replaceRoute()
  → 重新武装偏航检测
```

## 安全与边界

- 高德 Key 只从运行时环境读取；不得进入源码、测试夹具、日志、截图、README 或提交记录。
- 网络错误信息必须去除请求 URL 中的 Key 后再记录。
- `upstream/MoonWalker-original/` 不参与格式化、构建输出或自动修复。
- V0.1 只做步行；不加入驾车、骑行、小地图、语音、账号、收藏、历史路线或公开商用发布。
