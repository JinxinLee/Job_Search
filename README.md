# Job Search / 求职匹配助手

一个面向 LinkedIn 岗位的双模式求职匹配工具：既可以用 Python 脚本直接抓取岗位并导出 CSV，也可以作为 Microsoft Edge / Chromium 插件在 LinkedIn 页面侧边栏中交互式分析。当前匹配逻辑主要面向德国岗位，同时兼容少量瑞士岗位。

This repository provides two ways to analyze LinkedIn jobs against a local CV: a Python CSV workflow for direct scraping and batch analysis, and an Edge / Chromium extension for interactive side-panel matching. The matching logic is focused on Germany roles, with limited Switzerland support.

## 中文说明

### 两种运行模式

| 模式 | 适合场景 | 输出 |
| --- | --- | --- |
| Python CSV 模式 | 一次性抓取 LinkedIn 搜索页或单个岗位，调用 Gemini 分析后导出表格 | `LinkedIn_Match_Report_*.csv` |
| Edge 插件模式 | 在 LinkedIn 页面中使用侧边栏 UI、上传简历、列表分析、历史和收藏 | 浏览器扩展侧边栏 |

### Python CSV 模式

安装 Python 依赖：

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install google-genai selenium webdriver-manager
```

先准备本地配置。仓库中的 `config.json` / `config.example.json` 是安全模板，不包含真实 API key 或本地 CV 路径。

推荐复制一份本地配置并加入自己的私密信息：

```bash
cp config.example.json config.local.json
```

然后运行时指定：

```bash
python3 job_search.py --config config.local.json --mode python --limit 1
```

如果当前目录存在 `config.local.json`，脚本会默认优先读取它；没有时才读取公开模板 `config.json`。

也可以不把 API key 写入 JSON，改用环境变量：

```bash
export GEMINI_API_KEY="your-gemini-api-key"
python3 job_search.py --mode python --limit 1
```

需要配置的字段：

- `language`：Python 模式输出语言，支持 `zh` 或 `en`。
- `api_config.gemini_api_key`：Gemini API key。
- `api_config.model_name`：Gemini 模型，例如 `gemini-2.5-flash-lite`。
- `file_paths.cv_pdf`：本地 CV PDF 路径。
- `search_urls`：默认 LinkedIn 搜索页。
- `search_settings.max_jobs`：最多分析岗位数量；`0` 表示不限制。
- `search_settings.list_scroll_rounds`：LinkedIn 左侧岗位列表滚动轮数。

运行默认搜索配置：

```bash
python3 job_search.py --mode python --limit 1
```

临时切换为英文输出：

```bash
python3 job_search.py --mode python --language en --limit 1
```

指定 LinkedIn 搜索页：

```bash
python3 job_search.py --mode python --language zh --search-url "https://www.linkedin.com/jobs/search/..." --limit 20
```

直接分析单个岗位：

```bash
python3 job_search.py --mode python --url "https://www.linkedin.com/jobs/view/1234567890/"
```

常用参数：

- `--mode python`：运行 Python 抓取分析模式。
- `--mode extension`：打印插件模式使用说明，不启动抓取。
- `--language zh|en`：切换终端提示、Prompt 输出语言、fallback 文案和 CSV 的人类可读维度列。
- `--config config.json`：指定配置文件。
- `--search-url ...`：传入 LinkedIn 搜索页，可重复使用。
- `--url ...`：传入 LinkedIn 单个岗位 URL，可重复使用。
- `--limit 1`：限制本次最多分析的岗位数。

运行时脚本会打开浏览器。如果 LinkedIn 要求登录、验证码或安全确认，请在浏览器里手动完成，然后回到终端按 Enter 继续。

### Edge 插件模式

构建扩展：

```bash
cd extension
npm install
npm run build
```

在 Edge 中加载：

1. 打开 `edge://extensions`。
2. 开启“开发人员模式”。
3. 点击“加载解压缩的扩展”。
4. 选择 `extension/dist`。

插件功能包括：

- LinkedIn 当前岗位 JD 抽取。
- 搜索结果左侧岗位列表读取和批量分析。
- PDF / DOCX / TXT 简历上传与本地持久化。
- Gemini 等多 provider 配置。
- 中文 / English UI 切换。
- 分析历史、收藏岗位、手动粘贴岗位。

### 匹配逻辑

Python 模式和插件模式使用同一套核心判断规则：

- 评分维度：
  - `HARD_REQUIREMENTS`
  - `CORE_SKILLS`
  - `DOMAIN_AND_PRODUCT_FIT`
  - `SENIORITY_AND_YEARS`
  - `SOFT_REQUIREMENTS`
  - `LANGUAGE_AND_LOCATION`
  - `EDUCATION_CERTIFICATION`
- 只有明确硬性德语要求才触发 `skip`。
- `German is a plus`、`German preferred`、`Deutsch von Vorteil`、`wünschenswert` 只作为软性要求，不直接淘汰。
- `no visa sponsorship`、`cannot sponsor work visa`、`no relocation/visa support`、`EU citizenship required`、`EU citizens only` 会触发 `skip`。
- `valid work permit`、`right to work`、`eligible to work` 等泛化表达不会自动触发 `skip`。
- `overallMatchPercent` 按各维度分数和权重加权计算。

### CSV 输出

Python 模式会在 `outputs/` 中生成类似下面的文件：

```text
LinkedIn_Match_Report_YYYYMMDD_HHMMSS.csv
```

主要字段包括：

- 岗位信息：`URL`、`Title`、`Company_Name`、`Location`
- 总体结果：`Score`、`Decision`、`Should_Apply`、`Summary`
- 申请建议：`Strengths`、`Gaps`、`Application_Advice`、`Resume_Tailoring_Tips`
- 元数据：`JD_Language`、`Required_Languages`、`German_Requirement_Type`、`Location_Country`、`Work_Mode`
- 风险项：`Hard_Requirement_Misses`、`Soft_Requirement_Misses`、`Blocking_Requirements`
- 维度结果：每个评分维度的 `Score`、`Summary`、`Checks`

### 已验证

已完成一次真实 LinkedIn 抓取和 Gemini 分析测试：

- LinkedIn 搜索列表读取成功。
- 仅分析 1 个岗位。
- Gemini 分析成功。
- CSV 导出成功；生成的 CSV 报告已被 `.gitignore` 忽略，不应提交到公开仓库。

### 隐私说明

Python CSV 模式会把本地 CV 和 LinkedIn JD 发送给 Gemini 进行匹配分析。插件模式也会在用户点击分析时把相应 CV/JD 内容发送给所配置的模型 provider。

公开仓库前请确认：

- 不提交真实 API key、`.env`、`config.local.json`。
- 不提交本地 CV、简历、LinkedIn CSV 报告或浏览器 profile。
- `ChromeProfile_Bot/` 可能包含 Cookie、登录状态、浏览历史和 IndexedDB 数据，不能公开。
- 如果真实 API key 曾经进入 Git 历史，请立即在 provider 控制台吊销并重新生成。

如果这些文件已经被 Git 跟踪过，`.gitignore` 不会自动移除它们。发布前请从索引中移除，但保留本地文件：

```bash
git rm -r --cached ChromeProfile_Bot .DS_Store __pycache__ .venv outputs
git rm --cached LinkedIn_Match_Report_*.csv
```

如果仓库曾经提交过真实 API key，除了轮换 key，还需要用 `git filter-repo` 或 BFG 清理 Git 历史后再公开。

## English

### Two Modes

| Mode | Best for | Output |
| --- | --- | --- |
| Python CSV mode | Scrape LinkedIn search results or individual job pages, analyze with Gemini, and export a spreadsheet | `LinkedIn_Match_Report_*.csv` |
| Edge extension mode | Analyze jobs directly inside LinkedIn with a side-panel UI, resume storage, history, and favorites | Browser extension side panel |

### Python CSV Mode

Install Python dependencies:

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install google-genai selenium webdriver-manager
```

Prepare local configuration first. The committed `config.json` / `config.example.json` files are safe templates and do not contain a real API key or local CV path.

Recommended local setup:

```bash
cp config.example.json config.local.json
```

Then run with:

```bash
python3 job_search.py --config config.local.json --mode python --limit 1
```

If `config.local.json` exists, the script reads it by default. Otherwise it falls back to the committed `config.json` template.

You can also keep the API key out of JSON and use an environment variable:

```bash
export GEMINI_API_KEY="your-gemini-api-key"
python3 job_search.py --mode python --limit 1
```

Fields to configure:

- `language`: Python output language, either `zh` or `en`.
- `api_config.gemini_api_key`: Gemini API key.
- `api_config.model_name`: Gemini model, for example `gemini-2.5-flash-lite`.
- `file_paths.cv_pdf`: local CV PDF path.
- `search_urls`: default LinkedIn search URLs.
- `search_settings.max_jobs`: maximum jobs to analyze; `0` means unlimited.
- `search_settings.list_scroll_rounds`: how many times to scroll the LinkedIn job list.

Run with the default search configuration:

```bash
python3 job_search.py --mode python --limit 1
```

Temporarily switch to English output:

```bash
python3 job_search.py --mode python --language en --limit 1
```

Run against a LinkedIn search URL:

```bash
python3 job_search.py --mode python --language zh --search-url "https://www.linkedin.com/jobs/search/..." --limit 20
```

Analyze one job directly:

```bash
python3 job_search.py --mode python --url "https://www.linkedin.com/jobs/view/1234567890/"
```

Common arguments:

- `--mode python`: run the Python scraping and CSV analysis workflow.
- `--mode extension`: print extension-mode instructions without scraping.
- `--language zh|en`: switch terminal messages, prompt output language, fallback text, and human-readable CSV dimension columns.
- `--config config.json`: use a custom config file.
- `--search-url ...`: add a LinkedIn search URL; can be passed multiple times.
- `--url ...`: add a LinkedIn job URL; can be passed multiple times.
- `--limit 1`: limit how many jobs are analyzed in this run.

The script opens a browser. If LinkedIn asks for login, captcha, or a security check, complete it manually in the browser, then return to the terminal and press Enter.

### Edge Extension Mode

Build the extension:

```bash
cd extension
npm install
npm run build
```

Load it in Edge:

1. Open `edge://extensions`.
2. Enable Developer mode.
3. Click “Load unpacked”.
4. Select `extension/dist`.

Extension features:

- Extract the current LinkedIn job description.
- Read and analyze jobs from the left-side LinkedIn search list.
- Upload and persist PDF / DOCX / TXT resumes locally.
- Configure Gemini and other providers.
- Switch between Chinese and English UI.
- Keep analysis history, favorite jobs, and manually pasted jobs.

### Matching Logic

Both modes follow the same core matching rules:

- Scoring dimensions:
  - `HARD_REQUIREMENTS`
  - `CORE_SKILLS`
  - `DOMAIN_AND_PRODUCT_FIT`
  - `SENIORITY_AND_YEARS`
  - `SOFT_REQUIREMENTS`
  - `LANGUAGE_AND_LOCATION`
  - `EDUCATION_CERTIFICATION`
- Only an explicit hard German requirement triggers `skip`.
- `German is a plus`, `German preferred`, `Deutsch von Vorteil`, and `wünschenswert` are soft requirements and do not directly reject a role.
- `no visa sponsorship`, `cannot sponsor work visa`, `no relocation/visa support`, `EU citizenship required`, and `EU citizens only` trigger `skip`.
- Generic wording such as `valid work permit`, `right to work`, or `eligible to work` does not automatically trigger `skip`.
- `overallMatchPercent` is calculated from weighted dimension scores.

### CSV Output

Python mode creates files under `outputs/`, such as:

```text
LinkedIn_Match_Report_YYYYMMDD_HHMMSS.csv
```

Main columns:

- Job info: `URL`, `Title`, `Company_Name`, `Location`
- Overall result: `Score`, `Decision`, `Should_Apply`, `Summary`
- Advice: `Strengths`, `Gaps`, `Application_Advice`, `Resume_Tailoring_Tips`
- Metadata: `JD_Language`, `Required_Languages`, `German_Requirement_Type`, `Location_Country`, `Work_Mode`
- Risks: `Hard_Requirement_Misses`, `Soft_Requirement_Misses`, `Blocking_Requirements`
- Dimension results: each scoring dimension has `Score`, `Summary`, and `Checks`

### Verified Test

A real LinkedIn scraping and Gemini analysis smoke test has passed:

- LinkedIn search-list extraction succeeded.
- One job was analyzed.
- Gemini analysis succeeded.
- CSV export succeeded; generated CSV reports are ignored by `.gitignore` and should not be committed.

### Privacy Note

Python CSV mode sends the local CV and LinkedIn JD text to Gemini for analysis. Extension mode sends the selected CV/JD content to the configured model provider when the user starts analysis.

Before publishing this repository:

- Do not commit real API keys, `.env`, or `config.local.json`.
- Do not commit local CV files, resumes, LinkedIn CSV reports, or browser profiles.
- `ChromeProfile_Bot/` may contain cookies, login state, browsing history, and IndexedDB data. Never publish it.
- If a real API key has ever been committed to Git history, revoke it in the provider console and create a new one.

If these files have already been tracked by Git, `.gitignore` will not remove them automatically. Remove them from the index while keeping local files:

```bash
git rm -r --cached ChromeProfile_Bot .DS_Store __pycache__ .venv outputs
git rm --cached LinkedIn_Match_Report_*.csv
```

If a real API key was committed in history, rotate the key and clean Git history with `git filter-repo` or BFG before making the repository public.
