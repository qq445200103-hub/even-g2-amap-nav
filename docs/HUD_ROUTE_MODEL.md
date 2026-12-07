# 0.2.0 HUD 路线纯数据契约

本阶段只建立高德步行路线到 HUD 路线几何的数据适配层，不创建、更新或调用任何 Even 图像容器。现有路线请求、Key 读取、网络白名单和 UI 错误入口保持不变。

## 处理位置

```text
AMapWalkingClient 成功响应
  → AMapRouteParser.parse(response)
  → Route
  → createHudRouteModel(route)
  → HudRouteModel（只存内存，暂不渲染）
```

初次算路和重算成功后均更新 `state.hudRouteModel`。转换失败不会改写高德客户端的错误类型，也不会接触请求 URL 或 Key。

## 输入

适配器输入是现有 `AMapRouteParser` 产生的 `Route`，不是未经验证的网络 JSON：

```js
{
  totalDistanceM: 180,
  totalDurationS: 150,
  steps: [{
    index: 0,
    instruction: '沿测试步道向东直行',
    roadName: '测试步道',
    maneuver: 'straight',
    polyline: [
      { lng: 120, lat: 30, datum: 'GCJ-02' },
      { lng: 120.0005, lat: 30, datum: 'GCJ-02' }
    ]
  }]
}
```

`RouteStep` 和 `Maneuver` 沿用 `app/src/amap/route-model.js`。适配器不重新推断 maneuver，不改写中文 instruction。

## 规范化输出

```js
{
  schemaVersion: 1,
  source: 'amap-walking',
  totalDistanceM: 180,
  totalDurationS: 150,
  geometry: {
    points: [{
      pointIndex: 0,
      lng: 120,
      lat: 30,
      datum: 'GCJ-02',
      stepRefs: [{
        stepIndex: 0,
        maneuver: 'straight',
        instruction: '沿测试步道向东直行'
      }]
    }],
    segments: [{
      fromPointIndex: 0,
      toPointIndex: 1,
      stepIndex: 0,
      maneuver: 'straight',
      instruction: '沿测试步道向东直行'
    }],
    steps: [{
      stepIndex: 0,
      maneuver: 'straight',
      instruction: '沿测试步道向东直行',
      roadName: '测试步道',
      pointIndexes: [0, 1]
    }],
    bounds: { minLng: 120, minLat: 30, maxLng: 120.0005, maxLat: 30 }
  }
}
```

所有输出对象和数组均冻结，供后续投影/裁剪模块只读消费。

## polyline 规范化规则

- 坐标顺序固定为 `lng,lat`，坐标系必须是 `GCJ-02`。
- 经度必须是有限数字且位于 `[-180, 180]`；纬度必须位于 `[-90, 90]`。
- 空 token、缺少经纬度、额外字段、非数字、无穷值及越界点被过滤。
- 每个 step 内连续重复的坐标只保留一个；非连续重访同一点仍保留在线段序列中，避免破坏折返或环形路线。
- 跨 step 共享的边界点只保存一个 `RoutePoint`，但其 `stepRefs` 同时保留前后 step 的 `stepIndex`、`maneuver` 和 `instruction`。
- segment 只连接同一个 step 内相邻的有效点。空 step 和单点 step 不制造伪线段，也不会把前后两个不相邻 step 直接连接。
- 没有任何有效点时返回空 `points/segments` 和 `bounds: null`；step 的文字与动作关联仍保留。

## 异常与返回

| 输入/情况 | 行为 |
| --- | --- |
| 高德 `status/infocode` 失败、空 paths、空 steps | 继续由 `AMapWalkingClient` / `AMapRouteParser` 返回现有错误 |
| 单个 polyline 点损坏或越界 | 过滤该点，保留同路线其他有效数据 |
| step 的 polyline 为空 | 保留 step 元数据，`pointIndexes: []` |
| 路线对象缺少 `steps` 数组 | 抛出不含网络信息的 `TypeError` |
| 未知 maneuver | 规范化为 `unknown`；中文 instruction 不丢失 |

适配器不会返回完整 URL、Key、位置日志，也不会发起网络请求。

## 当前/下一步文字对应

`selectHudRouteStepContext(model, stepIndex)` 以 RouteTracker 的 `snapshot.stepIndex` 查找：

- `currentStep` 与现有 `snapshot.currentStep` 使用相同 index、maneuver 和 instruction；
- `nextStep` 是模型中的下一项，与现有文字 HUD 的下一步顺序一致；
- 最后一步的 `nextStep` 为 `null`；
- 空 polyline 不影响文字 step 的存在和顺序。

后续路线骨架渲染必须从这个上下文选择强调段，不能自行重新推断当前或下一动作。

## 纯函数式局部几何管线

`buildHudRouteGeometry(model, gcj02Position, options)` 消费上述 `HudRouteModel`，只返回可绘制数据；它不读取 DOM、Canvas 或 Even SDK，也不保留内部状态。连续调用时把上一帧返回的 `progress` 作为 `options.previousProgress` 传回，即可确定性重放投影去抖和 step 切换：

```js
const frame = buildHudRouteGeometry(hudRouteModel, gcj02Position, {
  previousProgress: previousFrame?.progress,
})
```

主要输出契约：

| 字段 | 含义 |
| --- | --- |
| `routePath[]` | 已裁剪、可选 RDP 简化并映射到 HUD 安全区的有序点；`moveTo` 表示不应连接的子路径起点 |
| `currentMarker` | 实际当前位置；局部米制坐标恒为 `(0, 0)`，同时提供 `hudX/hudY` |
| `nextTurnMarker` | 当前 step 之后的下一关键动作点；超过前视上限时保留语义但 `visible=false` |
| `bounds.meters` | 朝向旋转后的局部米制边界 |
| `bounds.hud` | 抽象 HUD 区域和安全边距；像素 Y 轴明确向下 |
| `scale` | 单一 `pixelsPerMeter` 比例，X/Y 不分别拉伸 |
| `bearing` | 当前路线切线方位角，正北 0°、顺时针增加 |
| `progress` | 原始/稳定沿线距离、历史最大进度、偏离距离、投影 step、已确认 step 与候选确认次数 |
| `window` | 实际身后/前方裁剪范围 |

### 投影、坐标和去抖

- 当前坐标必须明确标为 `GCJ-02`；WGS84 不会被静默接受。
- 以当前点为局部原点，把纬度差换算为北向米数；经度差乘以 `cos(参考纬度)` 后换算为东向米数，不能把经纬度分别拉伸到屏幕。
- 投影遍历实际路线线段；相交、重叠或掉头路线优先选择与上一帧沿线进度连续的候选。
- `rawAlongM` 保留原始投影；`alongM` 是显示进度。重复 GPS 回跳最多退到历史最大进度减去容差，不会逐帧继续倒退。
- 距路线超过偏离阈值时冻结稳定进度和上一帧 bearing，但仍报告原始投影和偏离距离。
- step 向前切换要求已经进入下一 step 一定距离，并连续获得配置次数的确认；不会因单帧路口漂移回切。

### 局部窗口与关键转弯

- 默认保留身后 30 m。
- 前方优先裁到下一显式 maneuver 或方向变化达到阈值的关键点，并额外保留转弯后 30 m。
- 前视至少 80 m、最多 400 m；路线不足时由真实起终点夹紧。
- Ramer–Douglas–Peucker 只删除非关键中间点；step 边界、显著几何转弯和窗口端点均强制保留。

### 集中配置默认值

所有可调参数只定义在 `app/src/hud/route-geometry-constants.js`：

| 参数 | 默认值 |
| --- | ---: |
| `lookBehindM` | 30 m |
| `minimumLookAheadM` | 80 m |
| `maximumLookAheadM` | 400 m |
| `afterTurnContextM` | 30 m |
| `offRouteThresholdM` | 30 m |
| `progressRollbackToleranceM` | 8 m |
| `projectionDistanceSlackM` | 8 m |
| `projectionContinuityWindowM` | 80 m |
| `stepSwitchAdvanceM` | 3 m |
| `stepSwitchConfirmationCount` | 2 帧 |
| `criticalTurnAngleDeg` | 35° |
| `simplifyToleranceM` | 1.5 m |
| `viewportWidthPx` / `viewportHeightPx` | 288 / 144 |
| `safeMarginPx` | 12 px |
| `minimumMetricSpanM` | 20 m |

这些像素值只定义纯数据输出坐标系，当前阶段没有创建图像容器，也没有调用 Even SDK。
