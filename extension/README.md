# Job Search 匹配助手 / Job Search Match Assistant

> **[中文版](#中文) ｜ [English](#english)**

---

<a id="中文"></a>

## 🇨🇳 中文

### 简介

Job Search 匹配助手是一个基于 **Chrome / Edge MV3** 的浏览器侧边栏扩展。它可以自动抽取 LinkedIn 岗位信息（JD），结合你上传的简历，通过 AI 大模型进行多维度匹配分析，输出量化评分和详细建议。

该插件主要面向在**德国**和**瑞士**求职的候选人设计，对德语要求、工作签证、工作模式等细节有专门的检测和处理逻辑。

### 核心功能

| 功能 | 说明 |
|------|------|
| **岗位自动抽取** | 打开 LinkedIn 岗位详情页或列表页，自动抽取标题、公司、地点、JD 文本 |
| **简历管理** | 支持上传 PDF、DOCX、TXT 格式简历，文本提取后保存在本地 `chrome.storage` |
| **AI 匹配分析** | 调用大模型（Gemini / OpenAI / Anthropic / OpenRouter / Poe / 自定义）进行简历-JD 匹配 |
| **7 维评分体系** | 硬性要求、核心技能、领域/业务匹配、资历年限、软性要求、语言与地点、学历与认证 |
| **批量分析** | 在 LinkedIn 列表页选取可见岗位进行批量匹配分析 |
| **手动粘贴 JD** | 支持手动粘贴 JD 文本或通过 AI 自动识别字段 |
| **历史记录与收藏** | 查看分析历史、收藏感兴趣的岗位、管理手动录入的岗位 |
| **分数注入** | 分析完成后在 LinkedIn 页面上直接显示匹配分数徽章 |
| **中英双语** | 侧边栏 UI、AI Prompt、分析结果、进度信息均支持一键中英切换 |

### 评分维度

| 维度 | 权重（平衡模式） | 说明 |
|------|:---:|------|
| 硬性要求 Hard Requirements | 20% | Visa、国籍限制、必须持有的证书等不可协商的门槛 |
| 核心技能 Core Skills | 22% | 编程语言、框架、工具栈等核心技术能力 |
| 领域/业务 Domain & Product | 15% | 行业经验、产品场景、业务理解 |
| 资历年限 Seniority & Years | 13% | 工作年限、职级匹配 |
| 软性要求 Soft Requirements | 10% | 沟通能力、领导力、团队协作等 |
| 语言与地点 Language & Location | 12% | 工作语言、地理位置、工作模式（远程/混合/到岗） |
| 学历与认证 Education & Certification | 8% | 学历、专业证书 |

支持三种分析模式：**严格匹配**、**平衡评估**（默认）、**潜力优先**。每种模式有不同的权重分配和 Prompt 调优策略。也可自定义权重和 Prompt。

### 特殊检测逻辑

- **德语要求检测**：自动识别 JD 中的德语硬性要求 / 加分项 / 偏好项，硬性德语要求会直接触发 `skip` 决策
- **签证阻断检测**：自动识别 "no visa sponsorship"、"EU citizenship required" 等限制性条款，触发阻断
- **工作模式检测**：自动识别 remote / hybrid / onsite
- **JD 语言检测**：自动识别 JD 文本为英语 / 德语 / 法语 / 中文

### 项目结构

```
extension/
├── manifest.json              # MV3 manifest
├── vite.config.js             # Vite 构建配置
├── package.json
├── setup_public.cjs           # 构建前资源准备脚本
├── assets/icons/              # 扩展图标
├── public/                    # 静态资源
├── dist/                      # 构建输出
└── src/
    ├── background/            # Service Worker 层
    │   ├── service-worker.js  # 消息路由与主协调器
    │   ├── match-engine.js    # 匹配分析引擎 & 决策逻辑
    │   ├── llm-adapter.js     # LLM API 统一适配器
    │   ├── config-manager.js  # 配置持久化
    │   ├── cache-manager.js   # 分析结果缓存
    │   ├── position-manager.js# 岗位收藏与历史管理
    │   └── resume-manager.js  # 简历存储
    ├── content/
    │   └── index.js           # LinkedIn 页面注入脚本
    ├── prompts/
    │   └── prompt-templates.js# Prompt 模板（中英双语）
    ├── shared/
    │   ├── constants.js       # 常量与预设权重
    │   ├── i18n.js            # 国际化模块（中英翻译字典）
    │   ├── schema-validator.js# JSON 校验与修复
    │   ├── scoring-profile.js # 评分配置构建
    │   └── degradation.js     # 质量降级惩罚
    └── sidepanel/
        ├── index.html         # 侧边栏 HTML
        ├── index.css          # 样式
        └── app.js             # 侧边栏前端逻辑
```

### 安装与使用

#### 1. 构建

```bash
cd extension
npm install
npm run build
```

构建产物输出到 `dist/` 目录。

#### 2. 加载到浏览器

1. 打开 Edge 或 Chrome，进入 `edge://extensions`（Edge）或 `chrome://extensions`（Chrome）
2. 打开 **开发人员模式**
3. 点击 **加载解压缩的扩展**，选择 `dist/` 文件夹
4. 固定扩展到工具栏

#### 3. 配置

1. 点击扩展图标打开侧边栏
2. 切换到 **设置** 标签页
3. 选择 Provider（Gemini / OpenAI / Anthropic / OpenRouter / Poe / 自定义）
4. 填入 API Key
5. 点击 **测试连接**（通过后会自动保存配置）

#### 4. 使用流程

1. **上传简历**：在侧边栏"简历"区域上传 PDF / DOCX / TXT 文件
2. **浏览岗位**：在 LinkedIn 打开岗位详情页或搜索结果页
3. **分析**：点击 **分析当前岗位** 或 **批量分析**
4. **查看结果**：查看总分、各维度拆解、优势、缺口和建议
5. **收藏**：收藏感兴趣的岗位供后续对比

### 开发

```bash
# 开发模式（监听文件变化自动重建）
npm run dev

# 生产构建
npm run build

# 运行 Prompt 测试
npm test
```

### 支持的 LLM Provider

| Provider | 默认接口地址 | 说明 |
|----------|------------|------|
| Gemini | `https://generativelanguage.googleapis.com/v1beta/openai/` | Google Gemini API (OpenAI-compatible endpoint) |
| OpenAI | `https://api.openai.com/v1/` | GPT-4o, GPT-4o-mini 等 |
| Anthropic | `https://api.anthropic.com/v1/` | Claude 系列 |
| OpenRouter | `https://openrouter.ai/api/v1/` | 多模型聚合路由 |
| Poe | `https://api.poe.com/bot/` | Poe Bot API |
| 自定义 | 用户填写 | 任何兼容 OpenAI Chat Completions API 的接口 |

### 许可证

MIT

---

<a id="english"></a>

## 🇬🇧 English

### Introduction

Job Search Match Assistant is a **Chrome / Edge MV3** browser side panel extension. It automatically extracts LinkedIn job postings (JD), combines them with your uploaded resume, and uses AI large language models for multi-dimensional matching analysis, producing quantitative scores and detailed recommendations.

The extension is primarily designed for candidates seeking positions in **Germany** and **Switzerland**, with specialized detection and handling logic for German language requirements, work visa restrictions, and work mode preferences.

### Core Features

| Feature | Description |
|---------|-------------|
| **Auto JD Extraction** | Opens LinkedIn job detail or list pages and auto-extracts title, company, location, and JD text |
| **Resume Management** | Upload PDF, DOCX, or TXT resumes; text is extracted and stored locally in `chrome.storage` |
| **AI Matching Analysis** | Calls LLMs (Gemini / OpenAI / Anthropic / OpenRouter / Poe / Custom) for resume-JD matching |
| **7-Dimension Scoring** | Hard Requirements, Core Skills, Domain/Product Fit, Seniority/Years, Soft Requirements, Language & Location, Education & Certification |
| **Batch Analysis** | Select visible jobs on LinkedIn list pages for batch matching analysis |
| **Manual JD Paste** | Paste raw JD text or auto-detect fields using AI |
| **History & Bookmarks** | View analysis history, bookmark positions of interest, manage manual job entries |
| **Score Injection** | Displays match score badges directly on LinkedIn pages after analysis |
| **Bilingual UI** | Side panel UI, AI prompts, analysis results, and progress messages support one-click Chinese/English switching |

### Scoring Dimensions

| Dimension | Weight (Balanced) | Description |
|-----------|:-----------------:|-------------|
| Hard Requirements | 20% | Visa, citizenship restrictions, mandatory certifications — non-negotiable thresholds |
| Core Skills | 22% | Programming languages, frameworks, tool stacks, and core technical capabilities |
| Domain & Product | 15% | Industry experience, product scenarios, business understanding |
| Seniority & Years | 13% | Years of experience, level matching |
| Soft Requirements | 10% | Communication, leadership, teamwork, etc. |
| Language & Location | 12% | Working language, geography, work mode (remote/hybrid/onsite) |
| Education & Certification | 8% | Degrees, professional certifications |

Three analysis modes are supported: **Strict Matching**, **Balanced Assessment** (default), and **Potential-First**. Each mode uses different weight distributions and prompt-tuning strategies. Custom weights and prompts are also supported.

### Special Detection Logic

- **German Language Detection**: Auto-detects hard German requirements / plus / preferred in JD text; hard German requirements trigger `skip` decision
- **Visa Blocking Detection**: Auto-detects "no visa sponsorship", "EU citizenship required", etc.; triggers blocking
- **Work Mode Detection**: Auto-detects remote / hybrid / onsite
- **JD Language Detection**: Auto-detects whether JD text is English / German / French / Chinese

### Project Structure

```
extension/
├── manifest.json              # MV3 manifest
├── vite.config.js             # Vite build configuration
├── package.json
├── setup_public.cjs           # Pre-build asset preparation script
├── assets/icons/              # Extension icons
├── public/                    # Static assets
├── dist/                      # Build output
└── src/
    ├── background/            # Service Worker layer
    │   ├── service-worker.js  # Message routing & main coordinator
    │   ├── match-engine.js    # Matching analysis engine & decision logic
    │   ├── llm-adapter.js     # Unified LLM API adapter
    │   ├── config-manager.js  # Configuration persistence
    │   ├── cache-manager.js   # Analysis result caching
    │   ├── position-manager.js# Position bookmarks & history management
    │   └── resume-manager.js  # Resume storage
    ├── content/
    │   └── index.js           # LinkedIn page injection script
    ├── prompts/
    │   └── prompt-templates.js# Prompt templates (bilingual CN/EN)
    ├── shared/
    │   ├── constants.js       # Constants & preset weight profiles
    │   ├── i18n.js            # Internationalization module (CN/EN dictionary)
    │   ├── schema-validator.js# JSON validation & repair
    │   ├── scoring-profile.js # Scoring profile builder
    │   └── degradation.js     # Quality degradation penalty
    └── sidepanel/
        ├── index.html         # Side panel HTML
        ├── index.css          # Styles
        └── app.js             # Side panel frontend logic
```

### Installation & Usage

#### 1. Build

```bash
cd extension
npm install
npm run build
```

Build output goes to the `dist/` directory.

#### 2. Load into Browser

1. Open Edge or Chrome, navigate to `edge://extensions` (Edge) or `chrome://extensions` (Chrome)
2. Enable **Developer mode**
3. Click **Load unpacked**, select the `dist/` folder
4. Pin the extension to the toolbar

#### 3. Configuration

1. Click the extension icon to open the side panel
2. Switch to the **Settings** tab
3. Select a Provider (Gemini / OpenAI / Anthropic / OpenRouter / Poe / Custom)
4. Enter your API Key
5. Click **Test Connection** (configuration is auto-saved on success)

#### 4. Workflow

1. **Upload Resume**: Upload a PDF / DOCX / TXT file in the side panel "Resume" section
2. **Browse Jobs**: Open a LinkedIn job detail page or search results page
3. **Analyze**: Click **Analyze Current Job** or **Batch Analyze**
4. **View Results**: Review overall score, dimension breakdowns, strengths, gaps, and recommendations
5. **Bookmark**: Save positions of interest for later comparison

### Development

```bash
# Development mode (watch for file changes, auto-rebuild)
npm run dev

# Production build
npm run build

# Run prompt tests
npm test
```

### Supported LLM Providers

| Provider | Default Base URL | Notes |
|----------|-----------------|-------|
| Gemini | `https://generativelanguage.googleapis.com/v1beta/openai/` | Google Gemini API (OpenAI-compatible endpoint) |
| OpenAI | `https://api.openai.com/v1/` | GPT-4o, GPT-4o-mini, etc. |
| Anthropic | `https://api.anthropic.com/v1/` | Claude series |
| OpenRouter | `https://openrouter.ai/api/v1/` | Multi-model aggregation router |
| Poe | `https://api.poe.com/bot/` | Poe Bot API |
| Custom | User-specified | Any endpoint compatible with OpenAI Chat Completions API |

### License

MIT
