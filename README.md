# Job Search Match Assistant / 求职匹配助手

[中文](#中文) | [English](#english)

一个面向 LinkedIn 岗位的简历匹配工具，支持 Python CSV 抓取分析模式和 Edge / Chromium 插件模式。匹配逻辑主要面向德国岗位，同时兼容少量瑞士岗位。

This project matches a resume against LinkedIn jobs through either a Python CSV workflow or an Edge / Chromium side-panel extension. The matching logic focuses on Germany roles and supports a smaller number of Switzerland roles.

## 中文

### 功能亮点

- 支持 LinkedIn 岗位详情页和搜索列表页抽取。
- 支持 PDF / DOCX / TXT 简历内容匹配。
- Python 模式和插件模式共享核心评分逻辑。
- 支持中文 / English 输出。
- 面向德国和瑞士岗位，重点处理语言、地点、工作模式、硬性德语要求和签证相关 JD 表述。
- 默认公开仓库安全配置，不包含真实 API key、本地 CV 路径或浏览器 profile。

### 两种模式

| 模式 | 适合场景 | 输出 |
| --- | --- | --- |
| Python CSV 模式 | 批量抓取 LinkedIn 搜索页或单个岗位，调用 Gemini 分析 | `outputs/LinkedIn_Match_Report_*.csv` |
| Edge / Chromium 插件模式 | 在 LinkedIn 页面侧边栏中上传简历、分析当前岗位、批量分析、查看历史和收藏 | 浏览器侧边栏 |

### 项目结构

```text
.
├── job_search.py              # Python CSV 抓取和 Gemini 分析入口
├── config.json                # 安全公开模板
├── config.example.json        # 复制为 config.local.json 后填写私密配置
├── requirements.txt           # Python 依赖
├── extension/                 # Edge / Chromium MV3 侧边栏插件
└── README.md
```

以下运行时文件已被 `.gitignore` 忽略：`config.local.json`、`.env`、`.venv/`、`ChromeProfile_Bot/`、`outputs/`、生成的 CSV、CV/简历文件和插件构建产物。

### Python CSV 模式快速开始

安装依赖：

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

创建本地私密配置：

```bash
cp config.example.json config.local.json
```

编辑 `config.local.json`：

- `api_config.gemini_api_key`：Gemini API key，也可以留空并使用环境变量 `GEMINI_API_KEY`。
- `file_paths.cv_pdf`：本地 CV PDF 路径。
- `language`：`zh` 或 `en`。
- `search_urls`：默认 LinkedIn 搜索页。
- `search_settings.max_jobs`：最多分析岗位数量。

运行 1 个岗位的测试：

```bash
python3 job_search.py --mode python --limit 1
```

也可以用环境变量提供 API key：

```bash
export GEMINI_API_KEY="your-gemini-api-key"
python3 job_search.py --mode python --limit 1
```

常用命令：

```bash
python3 job_search.py --mode python --language en --limit 1
python3 job_search.py --mode python --search-url "https://www.linkedin.com/jobs/search/..." --limit 20
python3 job_search.py --mode python --url "https://www.linkedin.com/jobs/view/1234567890/"
python3 job_search.py --mode extension
```

如果 LinkedIn 要求登录、验证码或安全确认，请在自动打开的浏览器中手动完成，然后回到终端按 Enter 继续。

Python 模式会在 `outputs/` 下生成 CSV：

```text
LinkedIn_Match_Report_YYYYMMDD_HHMMSS.csv
```

### 插件模式快速开始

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

插件完整说明见 [extension/README.zh-CN.md](extension/README.zh-CN.md)。

### 匹配逻辑

两个模式使用相同的主要评分维度：

| 维度 | 默认权重 |
| --- | ---: |
| `HARD_REQUIREMENTS` | 0.35 |
| `CORE_SKILLS` | 0.22 |
| `SENIORITY_AND_YEARS` | 0.13 |
| `LANGUAGE_AND_LOCATION` | 0.12 |
| `DOMAIN_AND_PRODUCT_FIT` | 0.08 |
| `SOFT_REQUIREMENTS` | 0.06 |
| `EDUCATION_CERTIFICATION` | 0.04 |

关键决策规则：

- 硬性德语要求可能触发 `skip`。
- `German is a plus`、`German preferred`、`Deutsch von Vorteil`、`wünschenswert` 不会直接触发 `skip`。
- 明确的 `no visa sponsorship`、`cannot sponsor work visa`、`no relocation/visa support`、`EU citizenship required` 或 `EU citizens only` 可能触发 `skip`。
- `valid work permit`、`right to work`、`eligible to work` 等泛化表述不会自动触发 `skip`。
- `overallMatchPercent` 根据各维度分数和权重加权计算。

### 公开发布检查

发布到 GitHub 前请确认：

- 不提交真实 API key、`.env` 或 `config.local.json`。
- 不提交本地 CV、简历、生成的 CSV 或浏览器 profile。
- 保持 `ChromeProfile_Bot/` 被忽略。它可能包含 Cookie、登录状态、浏览历史和 IndexedDB 数据。
- 如果真实 key 曾经进入 Git 历史，请先吊销并重新生成。

建议检查：

```bash
git status --ignored --short
git grep -n -I "your-gemini-api-key\|absolute/local/path" HEAD
```

### 隐私说明

Python 模式会把本地 CV 和 LinkedIn JD 文本发送给 Gemini 分析。插件模式会在你点击分析时，把所选 CV/JD 内容发送给你配置的模型 provider。使用真实个人数据前，请先确认对应 provider 的隐私政策。

### 许可证

MIT。见 [extension/LICENSE](extension/LICENSE)。

## English

### Highlights

- LinkedIn job detail and job-list extraction.
- Resume matching against PDF / DOCX / TXT content.
- Shared scoring logic between Python mode and extension mode.
- Bilingual Chinese / English output.
- Germany and Switzerland oriented language, location, work-mode, German requirement, and visa wording detection.
- Public-repository safe defaults: no real API key, no local CV path, no browser profile committed.

### Two Modes

| Mode | Best For | Output |
| --- | --- | --- |
| Python CSV mode | Scrape LinkedIn search pages or individual jobs and analyze them with Gemini | `outputs/LinkedIn_Match_Report_*.csv` |
| Edge / Chromium extension mode | Upload a resume, analyze current jobs, batch analyze, view history and favorites in a LinkedIn side panel | Browser side panel |

### Repository Layout

```text
.
├── job_search.py              # Python CSV scraping and Gemini analysis entry
├── config.json                # Safe public template
├── config.example.json        # Copy this to config.local.json for private local use
├── requirements.txt           # Python dependencies
├── extension/                 # Edge / Chromium MV3 side-panel extension
└── README.md
```

Runtime files are ignored by Git: `config.local.json`, `.env`, `.venv/`, `ChromeProfile_Bot/`, `outputs/`, generated CSV reports, local CV files, and extension build artifacts.

### Quick Start: Python CSV Mode

Install dependencies:

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

Create a private config:

```bash
cp config.example.json config.local.json
```

Edit `config.local.json`:

- `api_config.gemini_api_key`: your Gemini API key, or leave it empty and use `GEMINI_API_KEY`.
- `file_paths.cv_pdf`: path to your local CV PDF.
- `language`: `zh` or `en`.
- `search_urls`: default LinkedIn search URLs.
- `search_settings.max_jobs`: maximum jobs to analyze.

Run one-job smoke test:

```bash
python3 job_search.py --mode python --limit 1
```

Use an environment variable instead of writing the key into JSON:

```bash
export GEMINI_API_KEY="your-gemini-api-key"
python3 job_search.py --mode python --limit 1
```

Useful commands:

```bash
python3 job_search.py --mode python --language en --limit 1
python3 job_search.py --mode python --search-url "https://www.linkedin.com/jobs/search/..." --limit 20
python3 job_search.py --mode python --url "https://www.linkedin.com/jobs/view/1234567890/"
python3 job_search.py --mode extension
```

If LinkedIn asks for login, captcha, or a security check, complete it manually in the opened browser, then return to the terminal and press Enter.

Python mode exports reports under `outputs/`:

```text
LinkedIn_Match_Report_YYYYMMDD_HHMMSS.csv
```

### Quick Start: Extension Mode

```bash
cd extension
npm install
npm run build
```

Load the extension:

1. Open `edge://extensions` or `chrome://extensions`.
2. Enable Developer mode.
3. Click **Load unpacked**.
4. Select `extension/dist`.

See [extension/README.md](extension/README.md) for the full extension guide.

### Matching Logic

Both modes use the same main dimensions:

| Dimension | Default Weight |
| --- | ---: |
| `HARD_REQUIREMENTS` | 0.35 |
| `CORE_SKILLS` | 0.22 |
| `SENIORITY_AND_YEARS` | 0.13 |
| `LANGUAGE_AND_LOCATION` | 0.12 |
| `DOMAIN_AND_PRODUCT_FIT` | 0.08 |
| `SOFT_REQUIREMENTS` | 0.06 |
| `EDUCATION_CERTIFICATION` | 0.04 |

Key decision rules:

- Hard German requirements can trigger `skip`.
- `German is a plus`, `German preferred`, `Deutsch von Vorteil`, and `wünschenswert` do not directly trigger `skip`.
- Explicit `no visa sponsorship`, `cannot sponsor work visa`, `no relocation/visa support`, `EU citizenship required`, or `EU citizens only` can trigger `skip`.
- Generic wording such as `valid work permit`, `right to work`, or `eligible to work` does not automatically trigger `skip`.
- `overallMatchPercent` is calculated from weighted dimension scores.

### Public Release Checklist

Before publishing:

- Do not commit real API keys, `.env`, or `config.local.json`.
- Do not commit local CV files, resumes, generated CSV reports, or browser profiles.
- Keep `ChromeProfile_Bot/` ignored. It can contain cookies, login state, browsing history, and IndexedDB data.
- If a real key was ever committed to history, revoke it and create a new one before publishing.

Suggested checks:

```bash
git status --ignored --short
git grep -n -I "your-gemini-api-key\|absolute/local/path" HEAD
```

### Privacy

Python mode sends your local CV and LinkedIn JD text to Gemini for analysis. Extension mode sends the selected CV/JD content to the configured model provider when you start analysis. Review provider policies before using real personal data.

### License

MIT. See [extension/LICENSE](extension/LICENSE).
