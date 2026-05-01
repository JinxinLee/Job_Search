# Job Search Match Assistant / 求职匹配助手

一个面向 LinkedIn 岗位的简历匹配工具，支持两种工作方式：

- **Python CSV 模式**：直接抓取 LinkedIn 搜索页或单个岗位，调用 Gemini 分析并导出 CSV。
- **Edge / Chromium 插件模式**：在 LinkedIn 页面侧边栏中上传简历、抽取 JD、批量分析、查看历史和收藏。

The project supports two workflows for matching a resume against LinkedIn jobs:

- **Python CSV mode**: scrape LinkedIn jobs directly, analyze them with Gemini, and export CSV reports.
- **Edge / Chromium extension mode**: analyze jobs interactively inside a LinkedIn side panel.

The matching logic focuses on Germany roles and supports a smaller number of Switzerland roles.

## Highlights

- LinkedIn job detail and job-list extraction.
- Resume matching against PDF / DOCX / TXT content.
- Shared scoring logic between Python mode and extension mode.
- Bilingual Chinese / English output.
- Germany and Switzerland oriented language, location, work-mode, German requirement, and visa wording detection.
- Public-repository safe defaults: no real API key, no local CV path, no browser profile committed.

## Repository Layout

```text
.
├── job_search.py              # Python CSV scraping and Gemini analysis mode
├── config.json                # Safe public template
├── config.example.json        # Copy this to config.local.json for private local use
├── requirements.txt           # Python dependencies
├── extension/                 # Edge / Chromium MV3 side-panel extension
└── README.md
```

Runtime files are ignored by Git: `config.local.json`, `.env`, `.venv/`, `ChromeProfile_Bot/`, `outputs/`, generated CSV reports, local CV files, and extension build artifacts.

## Quick Start: Python CSV Mode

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

## Quick Start: Extension Mode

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

## Matching Logic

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

## Public Release Checklist

Before publishing:

- Do not commit real API keys, `.env`, or `config.local.json`.
- Do not commit local CV files, resumes, generated CSV reports, or browser profiles.
- Keep `ChromeProfile_Bot/` ignored. It can contain cookies, login state, browsing history, and IndexedDB data.
- If a real key was ever committed to history, revoke it and create a new one before publishing.

This repository was reset into a new Git history for public release. If you later create another repo from local files, repeat the same checks:

```bash
git status --ignored --short
git grep -n -I "your-gemini-api-key\|absolute/local/path" HEAD
```

## Privacy

Python mode sends your local CV and LinkedIn JD text to Gemini for analysis. Extension mode sends the selected CV/JD content to the configured model provider when you start analysis. Review provider policies before using real personal data.

## License

MIT. See [extension/LICENSE](extension/LICENSE).
