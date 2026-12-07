# V0.2.0 RC1 预发布测试报告

测试日期：2026-08-23（Asia/Shanghai）

环境：Windows / PowerShell，Node v26.3.0，npm 11.16.0

目标版本：应用清单 `0.2.0`，开发包 `0.2.0-rc.1`

## 自动通过

- `npm ci`：按现有锁文件安装 112 个包；未升级依赖或重写版本范围。
- `npm test`：137 项通过、0 项失败、1 项跳过。跳过项是只有本机 Key 明确启用时才联网的高德可选集成测试。
- 坐标、高德搜索/步行路线、路线解析、导航状态机、偏航/重算、到达、Even App Location、文字 HUD、路线几何、位图快照和 `EvenHudImageAdapter` 全部通过离线边界测试。
- 新增 HUD 图像模块的 JavaScript 类型检查通过。
- `npm run build`：Vite 生产构建成功，36 个模块完成转换。
- `npm run simulator:smoke`：官方模拟器 0.8.0 的 G2 framebuffer（3,969 B）和手机 WebView（134,397 B）截图成功，控制台异常 0。冒烟脚本改为等待截图接口真正就绪，消除固定 4 秒等待造成的启动竞态。
- `app.json`：package ID 保持 `com.xiaoyumi.eveng2.amapwalknav.dev`；保留 location 权限和 `https://restapi.amap.com` 白名单；最低 SDK 为 `0.0.12`。
- 图像能力默认关闭；固定测试帧人工确认前，动态路线门禁不放行；任何图像错误均保留文字 HUD。

## 敏感信息与构建输入

- `app/.env.local` 仍被 Git 忽略，不加入包或提交。
- 扫描命中仅包括空占位 `.env.example`、脱敏测试值和只读上游原版示例；未发现真实高德 Key。
- `dist/` 不包含 `.env*`、`node_modules/`、测试日志或个人轨迹。
- 打包脚本会在生成包前再次扫描本机 Key 是否进入 `dist/`，并核对 package ID、内部版本、定位权限和高德白名单。

## 仍需真机

- 固定测试帧的方向、镜像、裁切、四级灰度和边框完整性。
- 动态路线骨架与原生文字 HUD 共存、真实刷新节奏、闪烁和断连回退。
- Even App Location、连续三个路口 step 时机、30m/5s 偏航、到达、前后台/锁屏及 15/30 分钟电量发热。

收到实际设备反馈前，上述项目都记为“未验证”，不得宣称真机通过。

## 构建产物

- 路径：`app/even-g2-amap-walk-nav-v0.2.0-rc1.ehpk`
- SHA-256：`1C547B1535FDD3D7084FA782552094C7CF3C278BF60B6D742A6550B52955DE93`
- 大小：115,776 bytes
- 构建时间：2026-08-23 21:45:13 +08:00
- 构建 commit：`078352daa4b120b43c59c25154f33df3419646c2`
- 官方 CLI：`evenhub-cli@0.1.13`
- 清单核验：内部版本 `0.2.0`、package ID、location 权限和高德白名单均通过打包门禁；第二次官方 CLI 打包与候选包 SHA-256 完全一致。
- 不上传、不公开发布。
