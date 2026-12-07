# V0.1 API 与模型契约

0.2.0 新增的纯数据 HUD 路线几何契约见 `docs/HUD_ROUTE_MODEL.md`。该适配层位于现有成功解析之后，不改变本页的网络、Key、错误和 Route 契约。

## 坐标约束

- 浏览器 `navigator.geolocation` 和 URL 模拟定位输入均标记为 `WGS84`。
- 高德 POI、步行路线请求、响应和 polyline 均标记为 `GCJ-02`。
- 所有高德接口坐标字符串固定为 `经度,纬度`，每个数值最多 6 位小数。
- `AMapWalkingClient` 只接受两个明确标记为 `GCJ-02` 的坐标；不得以 WGS84 静默代替。

## `AMapWalkingClient`

文件：`app/src/amap/walking-client.js`

### 输入

```text
requestWalkingRoute({
  origin: Coordinate<GCJ-02>,
  destination: Coordinate<GCJ-02>,
  destinationId?: string,
  signal?: AbortSignal
}) -> Promise<AMapWalkingResponse>
```

### 请求

- 方法：`GET`
- 端点：`https://restapi.amap.com/v5/direction/walking`
- 固定参数：`output=json`、`isindoor=0`、`show_fields=cost,navi,polyline`
- 必填参数：`key`、`origin`、`destination`
- 当所选高德 POI 有 ID 时增加 `destination_id`

### 并发与错误

- 同一客户端只允许一个在途请求；第二个请求返回 `IN_FLIGHT`。
- `cancelCurrentRequest()` 主动取消并等待在途请求结束。
- 错误码包括：`TIMEOUT`、`CANCELLED`、`ABORTED`、`NETWORK_ERROR`、`HTTP_ERROR`、`INVALID_JSON`、`AMAP_ERROR`、`EMPTY_PATHS`、`EMPTY_STEPS`。
- UI 错误不包含完整请求 URL 或 Key；日志只记录安全的名称、代码和消息。

## `AMapRouteParser`

文件：`app/src/amap/route-parser.js`

```text
parse(response) -> Route
```

### Route

```text
Route {
  totalDistanceM: number,
  totalDurationS: number,
  polyline: Coordinate<GCJ-02>[],
  steps: Step[]
}
```

### Step

```text
Step {
  index: number,
  instruction: string,
  orientation: string,
  roadName: string,
  distanceM: number,
  durationS: number,
  action: string,
  assistantAction: string,
  walkType: string,
  maneuver: Maneuver,
  polyline: Coordinate<GCJ-02>[],
  start: Coordinate<GCJ-02> | null,
  end: Coordinate<GCJ-02> | null
}
```

- 距离单位为米，时间单位为秒。
- `route.paths`、`steps`、`cost` 和 `navi` 兼容数组、单对象及包裹对象。
- 每个 step 保留自己的 polyline；Route polyline 按 step 顺序合并，并按坐标首次出现顺序去重。
- 可选字段缺失时使用空字符串、0 或 `null`，未知动作不影响 instruction。

## `Maneuver`

`straight | left | right | slight-left | slight-right | uturn | crosswalk | stairs | arrive | unknown`

映射只使用高德 `navi.action`、`navi.assistant_action` 与项目内通用词义规则。`walk_type` 仅作为原始字段保留，不参与动作推断。无法识别时使用 `unknown`，同时保留原始 `instruction`。

## 手机端路线预览

```text
选择高德 POI
  -> 获取 GPS(WGS84)
  -> CoordinateConverter 转为 GCJ-02
  -> AMapWalkingClient
  -> AMapRouteParser
  -> createRoutePreviewModel
  -> 显示总距离与预计时间
```

本阶段不启动实时导航，不推进 step，也不更新逐向 HUD。

## 测试边界

- `npm test` 默认只运行本地 fixture 和 mock fetch，不联网。
- 可选集成测试需显式设置 `RUN_AMAP_INTEGRATION=1`，并只从被 Git 忽略的 `app/.env.local` 读取本机 Key。
- fixture 不保存真实 Key、个人位置或真实行程；坐标为人工示例数据。
