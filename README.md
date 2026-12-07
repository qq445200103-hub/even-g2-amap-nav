# Even G2 AMap Walking Navigation (P018)

> 对应备选清单编号：**22**（面向智能眼镜极窄单色 HUD 的中文高德步行导航原型）

## 简介 / Overview
将高德地图中文 POI 检索、步行路线规划、转向提示与偏航重算状态机适配至 Even G2 智能眼镜窄屏 HUD 的原型工程：
- 包含 HUD 骨架排版、转向/到达状态机与离线模拟器自动化测试；
- **当前验证边界**：已完成自动化与官方 Simulator 固定帧验证，尚未完成真机 GPS、户外续航与后台锁屏验收。

## 脱敏与上游归属说明
- 已清理 `.env`、高德 API Key 及本机工作目录；使用前请复制 `.env.example` 并填入您自己的高德 Web 服务 Key。
- Even Hub SDK 及相关第三方依赖归属见 `THIRD_PARTY_NOTICES.md`。
