# RouteTracker：路线跟踪、偏航重算与到达状态机

## 范围

本阶段只把导航快照接到手机调试面板，尚未改变 G2 HUD。实现完全依据本项目的 `Route` / `Step` 合同与需求独立编写，没有读取或引用 `g2-drive-nav` 源码。

`RouteTracker.update(position)` 只接受明确标记为 GCJ-02 的 `Position(lng, lat, timestamp, accuracyM)`；浏览器 GPS 的 WGS84 坐标必须先由 `CoordinateConverter` 转换。高德 POI、Directions 与 polyline 已是 GCJ-02，不得再次转换。

## 模块 API

- `navigation/constants.js`
  - `NAVIGATION_DEFAULTS`：集中保存所有阈值。
  - `NavigationState`：`idle`、`navigating`、`rerouting`、`arrived`、`error`、`stopped`。
- `navigation/geometry.js`
  - `measurePolyline(polyline)`：计算折线长度。
  - `projectPositionOnPolyline(position, polyline)`：返回最近点、横向距离、线段索引及沿线距离。
  - `buildRouteGeometry(route)`：为每个 step 建立沿路线累计里程。
  - `projectPositionOnStep(...)` / `findClosestStepProjection(...)`：匹配当前及相邻 step。
- `navigation/route-tracker.js`
  - `createPosition(...)`：校验并创建 GCJ-02 定位点。
  - `new RouteTracker(route, options)`：建立跟踪器。
  - `update(position)`：消费一个定位点并返回 `NavigationSnapshot`。
  - `beginReroute()` / `replaceRoute(route)` / `failReroute(error)`：重算期间的原子状态切换。
  - `getSnapshot()` / `stop()`：读取快照或停止跟踪。
- `navigation/reroute-controller.js`
  - `handleSnapshot(snapshot, context)`：仅在 `rerouteNeeded` 时发起单一在途重算，并按偏航 excursion 去重。
  - `cancel()` / `getStatus()`：取消请求或读取冷却状态。

`NavigationSnapshot` 包含：`state`、`stepIndex`、`currentStep`、`nextStep`、`distanceToManeuverM`、`distanceRemainingM`、`routeDistanceM`、`offRouteDistanceM`、`rerouteNeeded`、`arrived`、`diagnostics`。最后一个 step 的 `nextStep` 固定为 `null`。

## 跟踪规则

每个定位点会投影到当前 step 及其前后相邻 step。横向偏差取候选中的最近值；沿线进度在 step 切换判断后以当前 step 为准，避免附近平行道路把全局进度提前拉到后续路段。最大进度单调增加，当前接受进度最多允许 8m 的 GPS 回跳。

step 推进需要同时满足：

1. 当前投影已进入动作点 12m 范围；
2. 下一 step 的横向匹配不比当前 step 差超过 2m；
3. 连续 2 个有效定位点确认。

step 只向前推进，不因路口抖动回退。`diagnostics` 保留候选 step、当前/下一匹配距离、原始/接受/最大进度和连续确认数，便于真机调参。

## 状态图

```text
navigating
  ├─ 偏航 >30m 持续 >=5000ms ─→ rerouting
  │                                  ├─ 成功：原子替换 Route、清零 step/偏航 ─→ navigating
  │                                  └─ 失败：保留错误、进入 10000ms 冷却 ─→ error
  ├─ 最终路段 + 路线尾端附近 + 目的地 <=20m 持续 >=5000ms ─→ arrived
  └─ 用户停止 ─→ stopped

error ── 后续有效定位继续跟踪；同一次持续偏航不会再次发请求
arrived / stopped ── 不再消费定位点，也不再触发重算
```

当 `accuracyM > 45m` 时，偏航和到达计时均不累积；`diagnostics.offRouteTimerPausedForPoorAccuracy` 会标记原因。只有有效精度的定位点回到 `<=30m` 才会立即清零本次偏航锁存。达到持续阈值后 `rerouteNeeded` 在本次 excursion 内保持为真，但 `RerouteController` 使用 `offRouteExcursionId` 保证只发起一次；失败后的同一次偏航不会重试，新一次偏航则会等待冷却结束后再触发。

## 可调常量与默认值

| 常量字段 | 默认值 | 用途 |
| --- | ---: | --- |
| `stepManeuverProximityM` | 12m | step 动作点接近半径 |
| `stepAdvanceConfirmationCount` | 2 个点 | step 推进连续确认数 |
| `nextStepMatchToleranceM` | 2m | 下一 step 匹配允许劣于当前的余量 |
| `progressRollbackToleranceM` | 8m | GPS 造成的进度小幅回跳容忍 |
| `offRouteThresholdM` | 30m | 偏航横向距离阈值 |
| `offRouteDurationMs` | 5000ms | 偏航持续时间 |
| `maxOffRouteAccuracyM` | 45m | 可参与偏航/到达计时的最大 GPS accuracy |
| `arrivalRadiusM` | 20m | 目的地到达半径 |
| `arrivalRouteEndProximityM` | 25m | 必须同时接近路线尾端的范围 |
| `arrivalDurationMs` | 5000ms | 到达持续确认时间 |
| `rerouteCooldownMs` | 10000ms | 重算失败后的退避冷却 |
| `navigationUpdateIntervalMs` | 2000ms | 手机定位更新间隔 |

## 手机端编排

选择高德 POI 并取得路线预览后，按钮会启动手机调试导航。每 2 秒执行 `GPS(WGS84) → CoordinateConverter(GCJ-02) → RouteTracker`，在面板显示 snapshot。偏航脉冲交给后台运行的 `RerouteController`，重算在途时定位循环仍可继续识别回线或到达；成功后同时替换跟踪 Route 与路线预览。到达会清理 interval、取消在途重算并保留 `arrived` 快照。页面卸载和用户停止也会清理 timer / 请求。
