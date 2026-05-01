# Job Search Match Assistant Extension

Chinese guide: [README.zh-CN.md](README.zh-CN.md)

An Edge / Chromium MV3 side-panel extension for matching LinkedIn jobs against a local resume. It is designed for Germany-focused job search with limited Switzerland support, and shares the same matching logic as the Python CSV workflow in the repository root.

## What It Does

- Extracts job title, company, location, and JD text from LinkedIn job detail pages.
- Reads visible jobs from LinkedIn search/list pages for batch analysis.
- Uploads PDF / DOCX / TXT resumes and stores extracted resume text locally.
- Calls configurable model providers for resume-to-JD matching.
- Displays overall match score, dimension scores, requirement checks, strengths, gaps, and application advice.
- Saves analysis history, favorite jobs, and manually pasted jobs.
- Injects match-score badges back into LinkedIn pages.
- Supports Chinese and English UI/analysis output.

## Installation

```bash
cd extension
npm install
npm run build
```

Load the built extension:

1. Open `edge://extensions` or `chrome://extensions`.
2. Enable Developer mode.
3. Click **Load unpacked**.
4. Select `extension/dist`.

The extension is not packaged for a browser store. It is intended for local development and personal use.

## First-Time Setup

1. Open LinkedIn in Edge or Chrome.
2. Click the extension icon to open the side panel.
3. Go to Settings.
4. Choose a provider. Gemini is the default.
5. Enter an API key and click **Test Connection**.
6. Upload a resume in PDF, DOCX, or TXT format.
7. Open a LinkedIn job page and run analysis.

API keys and resume text are stored in browser local storage. They are not committed to this repository.

## Supported Providers

| Provider | Default Base URL | Notes |
| --- | --- | --- |
| Gemini | `https://generativelanguage.googleapis.com/v1beta/openai/` | Default provider |
| OpenAI | `https://api.openai.com` | OpenAI-compatible chat models |
| Anthropic | `https://api.anthropic.com` | Claude models |
| OpenRouter | `https://openrouter.ai` | Model router |
| Poe | `https://api.poe.com/v1` | Poe API |
| Custom | User configured | Any compatible endpoint supported by the adapter |

## Scoring Dimensions

Default balanced weights:

| Item Name | Label | Weight |
| --- | --- | ---: |
| `HARD_REQUIREMENTS` | Hard requirements | 0.35 |
| `CORE_SKILLS` | Core skills | 0.22 |
| `SENIORITY_AND_YEARS` | Seniority and years | 0.13 |
| `LANGUAGE_AND_LOCATION` | Language and location | 0.12 |
| `DOMAIN_AND_PRODUCT_FIT` | Domain and product fit | 0.08 |
| `SOFT_REQUIREMENTS` | Soft and preferred requirements | 0.06 |
| `EDUCATION_CERTIFICATION` | Education and certification | 0.04 |

Analysis presets:

- **Strict**: stronger penalty for critical hard requirement misses.
- **Balanced**: default practical assessment.
- **Potential**: gives more credit to transferable skills and growth potential.

## Special Decision Rules

- A German-language JD alone is not treated as a hard German requirement.
- Explicit hard German-language requirements can trigger `skip`.
- `German is a plus`, `German preferred`, `Deutsch von Vorteil`, and `wünschenswert` are soft requirements and do not directly trigger `skip`.
- Explicit `no visa sponsorship`, `cannot sponsor work visa`, `no relocation/visa support`, `EU citizenship required`, or `EU citizens only` can trigger `skip`.
- Generic wording like `valid work permit`, `right to work`, or `eligible to work` does not automatically trigger `skip`.
- Soft requirement misses cannot independently trigger `skip`.

## Development

```bash
npm install
npm run dev
```

Useful scripts:

```bash
npm run build   # Build extension/dist
npm run dev     # Watch and rebuild
npm test        # Prompt and scoring-rule tests
```

## Project Structure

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

Generated folders are intentionally ignored:

- `node_modules/`
- `dist/`
- `public/`

## Privacy

The extension only runs on LinkedIn job pages declared in `manifest.json`. Resume text, API keys, cached analysis, history, favorites, and manual jobs are stored in browser local storage. When analysis runs, the selected resume and JD content are sent to the configured model provider.

Do not publish browser storage exports, API keys, resumes, screenshots with personal data, or generated analysis reports.

## Troubleshooting

- **The side panel opens but no JD is found**: refresh the LinkedIn job page, open the job detail pane, then run extraction again.
- **Batch analysis misses jobs**: scroll the LinkedIn left job list first; LinkedIn virtualizes list items.
- **Resume upload fails**: try TXT first, then PDF/DOCX; verify the browser allows local extension storage.
- **Model output is invalid JSON**: lower temperature, use Gemini/OpenAI-compatible endpoints, or run `npm test` after prompt edits.
- **Scores do not show on LinkedIn**: refresh the page and use the extension action again.

## License

MIT. See [LICENSE](LICENSE).
