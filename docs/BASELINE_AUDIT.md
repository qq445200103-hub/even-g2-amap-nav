# MoonWalker 工作基线审计

审计日期：`2026-08-12`

审计对象：`app/`。该目录在本步骤开始时与 `upstream/MoonWalker-original/` 的 43 个文件逐文件一致。本步骤只读审计应用代码，不修改 `app/`。

## 1. 应用入口与构建入口

- `app/index.html` 是 Web 应用页面入口；末尾以 `<script type="module" src="/src/main.js">` 加载主逻辑，并加载 `/src/styles.css`。
- `app/src/main.js` 是运行时入口，集中保存状态、手机 UI 事件、高德/Photon 搜索、浏览器定位、方位与距离计算、HUD 更新和 Even Hub Bridge 生命周期。
- `app/vite.config.js` 以 Vite 构建：开发服务监听 `0.0.0.0:5173`，`base` 为 `./`，输出目录为 `dist/`，关闭 source map，并从 `package.json` 注入 `__APP_VERSION__`。
- `app/app.json` 是 Even Hub 包清单，`entrypoint` 为 `index.html`，应用版本为 `1.3.4`。

## 2. 手机 UI

- `app/index.html` 定义单页手机界面：地图服务切换、目的地搜索框、搜索结果/历史列表、开始/取消导航按钮、设置页、名言时长与显示位置选择、状态提示及权限弹层。
- `app/src/styles.css` 实现移动端布局、结果列表、底部按钮、设置弹层、权限弹层和明暗色主题。
- `app/src/main.js` 的 `DOMContentLoaded` 回调绑定全部手机端交互。
- `displayNavigationHistory()` 从 `state.navigationHistory` 渲染历史；`loadNavigationHistory()`、`saveNavigationHistory()` 和 `addToNavigationHistory()` 使用 `localStorage`，最多保存 20 项。
- 搜索框输入采用 500ms debounce；根据 `state.mapService` 调用 `searchLocation()` 或 `searchLocationPhoton()`。
- `toggleNavigation()` 打开权限弹层；确认后调用 `initOrientation()`、`getUserLocation()` 和 `startNavigationCore()`。

## 3. Even Hub SDK / 工具包连接

- `app/src/main.js` 从 `@evenrealities/even_hub_sdk` 导入 `waitForEvenAppBridge`、`ImageContainerProperty`、`RebuildPageContainer`。
- `initBridge()` 调用 `waitForEvenAppBridge()` 获取 Bridge，订阅 `onDeviceStatusChanged()` 和 `onEvenHubEvent()`，并通过 `getDeviceInfo()` 主动探测设备。
- `createInitialPage()` 调用 `createStartUpPageContainer()` 创建欢迎页。
- `switchToNavigationMode()` 和停止/预览相关逻辑调用 `rebuildPageContainer()`；箭头由 `updateImageRawData()` 写入，文字由 `textContainerUpgrade()` 更新。
- `beforeunload` 事件调用 `shutDownPageContainer(0)` 清理显示。
- 双击眼镜事件在 `onEvenHubEvent()` 中调用 `toggleNavigation()`。
- `app/package.json` 声明 `@evenrealities/even_hub_sdk` 与 `even-toolkit`。源代码直接使用前者；`even-toolkit` 在已读源码中未见直接 import，具体间接用途未确认。

## 4. GPS 与方向传感器

- `getUserLocation()` 的优先级：URL 的 `lat`/`lng` 调试参数，其次 `navigator.geolocation.getCurrentPosition()`，否则报错。
- 浏览器定位选项为 `enableHighAccuracy: true`、`timeout: 10000`、`maximumAge: 30000`。
- 当前实现每次只取单次定位，没有使用 `watchPosition()`；导航循环每 2 秒重新调用 `getUserLocation()`，失败时退回 `state.userLocation`。
- `initOrientation()` 处理 iOS `DeviceOrientationEvent.requestPermission()`，监听 `deviceorientation`；iOS 使用 `webkitCompassHeading`，Android 使用反向 `alpha`。

## 5. 高德地点搜索

- `searchLocation(keyword)` 请求高德 `v3/place/text`，输入包括环境变量 Key、关键词、`city=全国` 和 `output=json`。
- 返回 `status === '1'` 时，将 `pois` 映射为 `{ name, address, location, distance }`；`location` 保持高德返回的 `lng,lat` 字符串。
- 另有 `searchLocationPhoton()` 作为 Photon/OSM 全球地点搜索。
- 现有代码没有请求高德步行 Directions，也没有把搜索结果与道路路线关联。

## 6. 直线距离和方位角

- `calculateDirection(from, to)` 使用球面初始方位角公式计算 `bearing`，用 Haversine 公式计算两点直线距离 `distance`。
- `getDirectionArrow(bearing)` 将绝对或相对航向量化为八方向箭头。
- `formatDistance(meters)` 在 1km 以下显示整数米，以上显示一位小数公里。
- `startNavigationCore()` 始终把当前位置直接连到最终目的地；这不是道路步行路线或逐向导航。

## 7. HUD 与更新频率

- `createWelcomeTextObjects()` 定义欢迎页文字容器。
- `switchToNavigationMode()` 建立箭头、距离和名言三个容器；`DISPLAY_POSITIONS` 与 `getDisplayOffsets()` 控制顶部/中部/底部显示。
- `updateGlassesDisplay(text)` 更新距离容器；当前内容是八方向箭头或方位角加直线距离，不是道路 step 指令。
- `startNavigationCore()` 的 `navigationInterval` 每 `2000ms` 更新一次位置、方向和 HUD，即 0.5Hz。
- 名言正常轮换间隔为 `600000ms`（10 分钟），失败重试为 `5000ms`；显示时长由设置控制。
- 直线距离小于 `50m` 时显示 `✓ Arrived`，3 秒后停止导航。

## 8. 权限与网络白名单

`app/app.json` 声明：

- `location`：用于定位、方位和距离计算。
- `network` 白名单：`https://restapi.amap.com`、`https://photon.komoot.io`、`https://stoic-quotes.com`、`https://v1.hitokoto.cn`。
- 支持语言字段为 `en`、`zh`，但现有手机 UI 和 HUD 主要仍是英文。

## 9. 环境变量

- `app/.env.example` 声明 `VITE_AMAP_KEY`，值是占位符；真实值应只保存在被 Git 忽略的本地 `.env`/`.env.local`。
- `app/src/main.js` 通过 `import.meta.env.VITE_AMAP_KEY` 读取高德 Web 服务 Key。
- `import.meta.env.BASE_URL` 用于资源路径；`__APP_VERSION__` 由 Vite 从 `package.json` 注入。
- 本次审计未发现真实高德 Key，也未记录或回显 Key。

## 10. 开发、构建、模拟器与打包命令

`app/package.json` 要求 Node.js `>=20.0.0`，脚本如下：

- `npm run dev`：运行 Vite 开发服务。
- `npm run build`：执行 `vite build`，输出 `dist/`。
- `npm run preview`：预览构建产物。
- `npm run simulator`：运行 `evenhub-simulator http://localhost:5173`。
- `npm run qr`：运行 `evenhub qr`。
- `npm run walk`：运行 `node tools/walk-simulator.mjs`。
- `npm run pack`：先构建，再执行 shell 风格的资源复制，最后 `evenhub pack app.json ./dist -o moonwalker.ehpk`。其中 `cp ... 2>/dev/null` 是 POSIX shell 写法，在原生 Windows PowerShell/npm 环境的可移植性未确认。

`app/tools/walk-simulator.mjs` 通过 Chrome DevTools Protocol 向 `localhost:5173` 注入每秒一次的直线插值 GPS；主要函数是 `haversine()`、`bearing()`、`getWebSocketUrl()`、`send()` 和 `main()`。它是人工运行工具，不是可重复的自动断言测试。

## 11. 已具备

- 高德中文关键词地点搜索和 Photon 备选搜索。
- 手机端结果选择、历史记录、开始/停止导航和设置 UI。
- 浏览器 GPS 单次获取与最近位置回退。
- 设备朝向读取、两点直线距离、球面方位角和八方向箭头。
- Even Hub Bridge 建连、页面创建/重建、文字与图片更新、双击停止。
- 2 秒一次的 HUD 刷新、50m 直线到达提示。
- 可人工驱动 GPS 的直线步行模拟器。

## 12. V0.1 缺失

| 能力 | 状态与证据 |
| --- | --- |
| 真实步行 Directions | 缺失；没有步行路线 API 请求。 |
| WGS84 → GCJ-02 | 缺失；GPS 坐标未经转换即与高德 POI 坐标计算。 |
| 路线 steps 解析 | 缺失；没有 route/path/step 数据模型或解析器。 |
| 当前/下一 step | 缺失；HUD 仅显示最终目的地方位和直线距离。 |
| 贴线距离 | 缺失；没有点到折线或最近路段计算。 |
| 偏航持续计时 | 缺失；没有偏航状态、阈值或持续时间窗口。 |
| 重算 | 缺失；没有路线请求重试/去重或重算状态机。 |
| 到达判断 | 仅有简化版；以到最终 POI 的直线距离 `<50m` 判定，不基于路线终点/step。 |
| 中文逐向 HUD | 缺失；现有 HUD 是箭头/角度、距离和英文到达文本。 |
| 可重复测试 | 缺失；没有自动化测试和固定断言；现有 `walk-simulator.mjs` 需要人工操作 Chrome。 |
