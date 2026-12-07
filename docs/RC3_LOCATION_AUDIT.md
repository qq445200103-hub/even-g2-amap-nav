# RC3 定位审计与修复

审计日期：2026-08-13

## RC2 原定位实现

- 一次定位：`navigator.geolocation.getCurrentPosition`。
- 连续导航：`navigator.geolocation.watchPosition`，停止时调用 `clearWatch`。
- 所有 `code=1` 均显示“定位权限被拒绝”，无法区分 WebView 权限通道、Even App bridge 和系统定位状态。
- RC2 声明并安装 `@evenrealities/even_hub_sdk 0.0.8`。App Location API 从官方 SDK 0.0.11 才加入。

## 根因

RC2 使用的是 Even App WebView 的裸浏览器 Geolocation 权限通道，没有使用 Even App 已授权的原生 App Location bridge；因此“官方导航可定位”和“RC2 WebView 返回权限拒绝”可以同时发生。SDK 0.0.8 也不具备 App Location API。

## RC3 新定位实现

- SDK 精确升级到官方稳定版 `0.0.12`。
- 一次定位：`bridge.getAppLocation({ accuracy: High, timeoutMs: 5000 })`。
- 连续定位：`bridge.startAppLocationUpdates({ accuracy: High, intervalMs: 1000, distanceFilter: 3 })`，通过 `bridge.onAppLocationChanged` 接收位置。
- 到达、手工停止、启动回滚和页面退出时退订并调用 `bridge.stopAppLocationUpdates()`。
- Even App 返回的坐标明确标记为 WGS84，再沿既有高德官方接口转换为 GCJ-02。
- 真机错误分别显示：系统定位未授权、Even App bridge 定位失败、定位超时、`location=null`、SDK bridge 不可用、无效定位。
- 不回退 `navigator.geolocation`，避免再次进入错误的 WebView 权限通道。

## Manifest

- `package_id`：`com.xiaoyumi.eveng2.amapwalknav.dev`，未变。
- 内部版本：`0.1.2`。
- `min_sdk_version`：`0.0.12`。
- `permissions` 中保留有描述的 `location` 权限。
- `network.whitelist` 继续保留 `https://restapi.amap.com`。

RC3 仍需真机验证，本文不宣称真机定位通过。
