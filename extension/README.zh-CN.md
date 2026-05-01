# Job Search 匹配助手插件

English guide: [README.md](README.md)

这是一个 Edge / Chromium MV3 侧边栏插件，用于在 LinkedIn 页面中把岗位 JD 与本地简历进行匹配分析。插件主要面向德国岗位，同时兼容少量瑞士岗位；匹配逻辑与仓库根目录的 Python CSV 模式保持一致。

## 功能概览

- 从 LinkedIn 岗位详情页抽取标题、公司、地点和 JD 文本。
- 从 LinkedIn 搜索/列表页读取左侧可见岗位，并支持批量分析。
- 上传 PDF / DOCX / TXT 简历，并把抽取后的简历文本保存在浏览器本地。
- 调用可配置的大模型 provider 进行简历与 JD 匹配。
- 展示总分、维度分数、需求核对、优势、缺口和投递建议。
- 保存分析历史、收藏岗位和手动粘贴岗位。
- 在 LinkedIn 页面回写匹配分数徽章。
- 支持中文 / English UI 与分析输出切换。

## 安装

```bash
cd extension
npm install
npm run build
```

加载插件：

1. 打开 `edge://extensions` 或 `chrome://extensions`。
2. 开启开发者模式。
3. 点击“加载解压缩的扩展”。
4. 选择 `extension/dist`。

该插件目前不是应用商店版本，主要用于本地开发和个人使用。

## 首次配置

1. 在 Edge 或 Chrome 中打开 LinkedIn。
2. 点击插件图标打开侧边栏。
3. 进入设置页。
4. 选择模型 provider，默认是 Gemini。
5. 填写 API key，并点击“测试连接”。
6. 上传 PDF、DOCX 或 TXT 简历。
7. 打开 LinkedIn 岗位页并开始分析。

API key 和简历文本保存在浏览器本地存储中，不会写入本仓库。

## 支持的 Provider

| Provider | 默认 Base URL | 说明 |
| --- | --- | --- |
| Gemini | `https://generativelanguage.googleapis.com/v1beta/openai/` | 默认 provider |
| OpenAI | `https://api.openai.com` | OpenAI 兼容聊天模型 |
| Anthropic | `https://api.anthropic.com` | Claude 模型 |
| OpenRouter | `https://openrouter.ai` | 多模型路由 |
| Poe | `https://api.poe.com/v1` | Poe API |
| 自定义 | 用户配置 | 由适配器支持的兼容接口 |

## 评分维度

默认平衡权重：

| Item Name | 中文标签 | 权重 |
| --- | --- | ---: |
| `HARD_REQUIREMENTS` | 硬性要求 | 0.35 |
| `CORE_SKILLS` | 核心技能 | 0.22 |
| `SENIORITY_AND_YEARS` | 资历与年限 | 0.13 |
| `LANGUAGE_AND_LOCATION` | 语言与地点 | 0.12 |
| `DOMAIN_AND_PRODUCT_FIT` | 领域与业务匹配 | 0.08 |
| `SOFT_REQUIREMENTS` | 软性/加分要求 | 0.06 |
| `EDUCATION_CERTIFICATION` | 学历与认证 | 0.04 |

分析预设：

- **严格匹配**：更重视硬性门槛和关键缺口。
- **平衡评估**：默认模式，强调实用、不过度乐观。
- **潜力优先**：更重视可迁移能力和成长潜力。

## 特殊决策规则

- JD 是德语写的，不等于岗位硬性要求德语。
- 只有明确硬性德语要求才可能触发 `skip`。
- `German is a plus`、`German preferred`、`Deutsch von Vorteil`、`wünschenswert` 属于软性要求，不会直接触发 `skip`。
- 明确出现 `no visa sponsorship`、`cannot sponsor work visa`、`no relocation/visa support`、`EU citizenship required` 或 `EU citizens only` 可能触发 `skip`。
- `valid work permit`、`right to work`、`eligible to work` 等泛化表达不会自动触发 `skip`。
- soft requirement 缺失不能单独导致 `skip`。

## 开发

```bash
npm install
npm run dev
```

常用脚本：

```bash
npm run build   # 构建 extension/dist
npm run dev     # 监听文件并自动重建
npm test        # Prompt 和评分规则测试
```

## 目录结构

```text
extension/
├── manifest.json
├── package.json
├── setup_public.cjs
├── vite.config.js
├── assets/icons/
├── scripts/prompt-tests.mjs
└── src/
    ├── background/
    │   ├── service-worker.js
    │   ├── match-engine.js
    │   ├── llm-adapter.js
    │   ├── config-manager.js
    │   ├── cache-manager.js
    │   ├── position-manager.js
    │   └── resume-manager.js
    ├── content/index.js
    ├── prompts/prompt-templates.js
    ├── shared/
    │   ├── constants.js
    │   ├── i18n.js
    │   ├── scoring-profile.js
    │   ├── schema-validator.js
    │   └── degradation.js
    └── sidepanel/
        ├── index.html
        ├── index.css
        └── app.js
```

以下生成目录会被忽略：

- `node_modules/`
- `dist/`
- `public/`

## 隐私说明

插件只在 `manifest.json` 声明的 LinkedIn 岗位页面运行。简历文本、API key、分析缓存、历史记录、收藏岗位和手动岗位保存在浏览器本地存储中。开始分析时，所选简历和 JD 内容会发送给你配置的模型 provider。

不要公开浏览器存储导出、API key、简历、包含个人信息的截图或生成的分析报告。

## 常见问题

- **侧边栏打开但读不到 JD**：刷新 LinkedIn 岗位页，确认右侧岗位详情已展开，再重新抽取。
- **批量分析岗位不全**：先滚动 LinkedIn 左侧岗位列表；LinkedIn 会虚拟化列表内容。
- **简历上传失败**：先用 TXT 测试，再尝试 PDF/DOCX；确认浏览器允许扩展使用本地存储。
- **模型返回不是合法 JSON**：降低 temperature，使用 Gemini/OpenAI 兼容接口，或修改 prompt 后运行 `npm test`。
- **LinkedIn 页面不显示分数徽章**：刷新页面后重新使用插件分析。

## 许可证

MIT。见 [LICENSE](LICENSE)。
