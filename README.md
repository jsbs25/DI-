# EARTH ONE · 独一 DUYI

<p align="center">
  <strong>燃灯同学.com — 一个属于你的 3D 学习庭院</strong><br/>
  书库 · 语言中心 · ONE AI 实时对话 · 通讯中心 · 音乐空间<br/>
  钥匙码解锁，无需注册。手机、平板、电脑都能用，可添加到主桌面像 App 一样打开。
</p>

---

## 这是什么

EARTH ONE（独一）是一个以 3D 中式庭院为主界面的学习与阅读网站。庭院里有书库、语言中心、通讯中心和中央学习总结牌，底部导航正中间是活的 ONE AI：点它进入 AI 中心，点头像就能开始双向实时语音对话——你说话，它出声回应，口型跟着动。

- **书库**：多来源典籍检索与高清 PDF 流式阅读（JBIG2 / OpenJPEG WASM 解码、阿语原版渲染、点词查义、AI 伴读与生词本）
- **语言中心**：多语言沉浸式学习，含世界语言实时对话陪练、发音测评与间隔重复记忆
- **ONE AI**：实时全双工语音对话、文字聊天、联网查资料并给出处、打开网页办事、拍照看图、读文件总结、生图与做短视频；对外只自称 ONE AI
- **AI 伙伴**：晓晓（沙金色头巾、黄连帽衫）、成成（背带裤小男孩）为专属定制款；普通会员可选男生款大熊猫「胖达」或女生款「奶团」。伙伴会眨眼、说话动嘴、挥手、打字、跳舞，每天自动换装（十套轮换，雨天冷天有对应装扮）
- **通讯中心**：实时消息、多语互译、语音消息与音视频通话
- **音乐空间**：跨模块统一播放，AI 说话时自动避让
- **3D 庭院**：Three.js 实时生态，24 小时光影同步、实时天气、昼夜切换

## 访问方式

网站用**钥匙码**解锁（1 个月 / 2 个月 / 3 个月 / 1 年），无需注册账号。价格与获取方式见网站首页介绍区。

## 技术架构

- **前端**：React 19 · TypeScript · Vite 8 · Tailwind CSS v4 · Three.js · pdfjs-dist v6（WASM）· epubjs · PWA
- **后端**：Node.js · Express · WebSocket · LiveKit · 多模型 AI 路由（免费模型优先，额度不足自动回退）
- **实时语音**：Gemini Live 全双工（多模型自动兜底 + 录音转文字备用通道）
- **跨端**：iPhone / Android 浏览器与主桌面 PWA、iPad、桌面浏览器、`electron/` 桌面外壳
- **部署**：推送 `main` 后自动构建部署（见 `.github/workflows/deploy-production.yml`）

## 目录结构

```text
.
├── server.ts                  # Express + WebSocket 全栈服务入口
├── server/                    # AI 内核与多模型路由、实时语音、书库、语言陪练、数据存储
├── src/
│   ├── App.tsx                # 路由与全局编排
│   ├── components/
│   │   ├── paradise/          # 3D 庭院与学习总结牌
│   │   ├── library/           # 书库与阅读器
│   │   ├── learning/          # 语言中心
│   │   ├── chat/              # 通讯中心
│   │   └── ai/                # AI 中心、伙伴头像与实时语音
│   └── music/                 # 统一音乐播放内核
├── electron/                  # Electron 桌面外壳
└── deploy/                    # 生产部署模板
```

## 本地运行

```bash
npm install
cp .env.example .env   # 填 GEMINI_API_KEY 等（见 .env.example）
npm run dev            # 开发：http://localhost:3000
npm run lint           # 类型检查
npm run build          # 构建前端
NODE_ENV=production npm start
```

## 开源许可与致谢

第三方开源依赖与许可声明见 [`THIRD_PARTY_LICENSES.md`](./THIRD_PARTY_LICENSES.md)。

<!-- ci check -->
