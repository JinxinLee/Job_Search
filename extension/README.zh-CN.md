# Job Search 匹配助手

面向德国和少量瑞士岗位的 LinkedIn 简历匹配 Edge 插件。界面为简体中文，使用 MV3、Vite 和浏览器侧边栏。

## 开发与构建

```bash
npm install
npm run build
```

构建产物在 `dist/`。在 Edge 打开 `edge://extensions`，开启开发人员模式，然后加载 `dist/` 文件夹。

## 功能

- 读取 LinkedIn 岗位详情和列表页岗位。
- 上传 PDF、DOCX、TXT 简历并保存在本地浏览器存储。
- 使用可配置的 Gemini、OpenAI、Anthropic、OpenRouter、Poe 或自定义接口分析匹配度。
- 支持当前岗位分析、列表批量分析、手动粘贴 JD、历史记录和岗位收藏。
- 评分维度固定为技能与经验、职责覆盖、年限资历、学历认证、语言地点。
