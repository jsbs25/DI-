# 公众号定时发布

北京时间 07:00 / 20:00 各一篇，主题品格/待人/克制/感恩/守信/求知，表面不提宗教。

## 你要做的两步
1. 微信公众平台 → 设置与开发 → 基本配置：复制 AppID、AppSecret，
   粘进 ONE Boss 后台「公众号定时发布」，勾开启，保存。密钥不要发聊天。
2. 同一页「IP白名单」加入服务器出口IP（Enzonic 面板/服务器公网IP），
   不加微信返回 40164 invalid ip，发不出去。

## 代码
- server/wechatPublish.ts：token→草稿→freepublish 发布，60秒轮询，时段去重。
- Boss 后台字段存服务器数据文件，不进仓库；环境变量 WECHAT_APP_ID/SECRET 兜底。
- POST /api/boss/wechat-publish-now 可手动试发一篇。
- 封面：Boss 后台 thumbMediaId 留空时自动上传站内品牌图为永久素材。
