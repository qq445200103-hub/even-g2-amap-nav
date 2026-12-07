# MoonWalker 原版运行基线

## 运行范围

- 日期：2026-08-12（Asia/Shanghai）
- 目标：只验证 `app/` 中保存的 MoonWalker 工作基线能够安装、构建、启动，并与 Even Hub 模拟器连接。
- 未加入 Directions、RouteTracker、逐向路线或新 UI；未修改 `upstream/MoonWalker-original/`。
- 本次使用公开模拟坐标，不使用个人位置。

> 原版跑通不等于逐向导航跑通。

## 环境与依赖

- `app/package.json` 要求 Node.js `>=20.0.0`。
- 实际 Node.js：`v26.3.0`。
- 实际 npm：`11.16.0`。
- 安装命令：`npm ci`。
- 安装结果：成功，新增 58 个本地依赖包；`package-lock.json` 未改写。
- npm 给出 `esbuild@0.21.5` 安装脚本未列入 allow-scripts 的提醒；本次 Vite 构建仍成功。

## 环境变量

- `app/.env.local` 原先不存在，已由 `.env.example` 复制为仅含占位值的本机模板。
- `app/.gitignore` 明确忽略 `.env.local`；Git 忽略检查已通过。
- 本机尚未配置可用的 `VITE_AMAP_KEY`，因此本次没有验证高德地点搜索。
- Key 不应发送到聊天，也不得进入源码、日志、截图或提交；只需由开发者在本机 `app/.env.local` 中填写。

## 构建与服务

- 构建命令：`npm run build`。
- 构建结果：成功；Vite `5.4.21`，5 个模块完成转换，约 955 ms。
- 构建产物：`dist/index.html`、CSS、JavaScript 和静态资源；`dist/` 受 Git 忽略。
- 开发命令：`npm run dev -- --host 127.0.0.1 --port 5173 --strictPort`。
- 开发地址：`http://localhost:5173/`，HTTP 冒烟请求返回 200。
- 模拟器加载地址：`http://localhost:5173/?lat=39.9054&lng=116.3976`。
- 上述坐标是公开测试坐标，不是个人位置。

## 模拟器命令

- 原脚本 `npm run simulator` 已实际执行，但失败：当前项目未安装或提供 `evenhub-simulator` 可执行命令。
- 为保持 `package.json` 和锁文件不变，本次使用一次性官方包运行：`npm exec --yes --package=@evenrealities/evenhub-simulator@0.8.0 -- evenhub-simulator <本地测试地址>`。
- 一次性运行成功打开 `Browser` 和 `Glasses Display` 两个模拟器窗口；未把模拟器加入项目依赖。

## 实际验证结果

| 项目 | 结果 | 说明 |
| --- | --- | --- |
| 页面加载 | 通过 | MoonWalker 手机页面可见，开发服务返回 200。 |
| 中文地点搜索 | 部分通过 | Photon 对“天安门”返回中文结果；高德搜索因本机 Key 未配置而未验证。 |
| 选择目的地 | 通过 | 选中“天安门地区管理委员会”后，Start Navigation 可用。 |
| 模拟 GPS | 通过 | URL 公开模拟坐标被原版优先读取，无需暴露真实位置。 |
| 手机端导航状态 | 通过 | 确认权限说明后进入 Cancel Navigation 状态。 |
| 眼镜模拟 HUD | 通过 | 实际显示方向箭头和直线方位/距离 `208° 622m`。 |
| 连续位置更新 | 通过但有限制 | 观察超过两个更新周期后导航仍保持运行；自动化浏览器控制台未发现未处理异常。 |
| 名言附加请求 | 有已处理失败 | HUD 底部显示 `Request failed, retrying...`；原版进入重试流程，未导致导航退出。 |
| 真机 G2 | 未验证 | 本步骤只运行官方桌面模拟器。 |

## `pack` 的 Windows 兼容性检查

`npm run pack` 脚本含 POSIX 专用写法：`cp`、`2>/dev/null`，以及依赖 shell 语义的分号。在当前 Windows/PowerShell 项目环境中不具备可移植性；本步骤按要求只记录问题，没有为打包重构原版，也没有运行打包。

## 已知限制与下一步手工验证

1. 在本机 `app/.env.local` 填写可用的高德 Web 服务 Key，不要将 Key 发到聊天。
2. 重启开发服务器，在 Amap 模式搜索一个中文目的地并确认结果返回。
3. 在 Even Hub 模拟器或手机页面选择目的地并开始导航，确认定位权限或模拟坐标可用。
4. 在 `Glasses Display` 或真机 G2 确认箭头与直线距离持续更新，并观察控制台无未处理异常。

这些步骤完成前，“高德搜索”和“真机 HUD”仍不能标记为通过。原版当前仅计算到目的地的直线距离与方位，不代表高德步行路线或中文逐向导航已经实现。
