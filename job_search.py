import argparse
import csv
import json
import os
import re
import sys
import time
from pathlib import Path
from typing import Any

os.environ["GRPC_ENABLE_FORK_SUPPORT"] = "0"
os.environ["GRPC_POLL_STRATEGY"] = "poll"

try:
    from selenium.common.exceptions import NoSuchElementException, WebDriverException
except ImportError:  # Allows --mode extension to work without Python scraping deps.
    NoSuchElementException = WebDriverException = Exception


MATCH_PROMPT_VERSION = "de-ch-v2-python"
SUPPORTED_LANGUAGES = {"zh", "en"}

ITEM_NAMES = {
    "HARD_REQUIREMENTS": "HARD_REQUIREMENTS",
    "CORE_SKILLS": "CORE_SKILLS",
    "DOMAIN_AND_PRODUCT_FIT": "DOMAIN_AND_PRODUCT_FIT",
    "SENIORITY_AND_YEARS": "SENIORITY_AND_YEARS",
    "SOFT_REQUIREMENTS": "SOFT_REQUIREMENTS",
    "LANGUAGE_AND_LOCATION": "LANGUAGE_AND_LOCATION",
    "EDUCATION_CERTIFICATION": "EDUCATION_CERTIFICATION",
}

ITEM_LABELS_BY_LANGUAGE = {
    "zh": {
        ITEM_NAMES["HARD_REQUIREMENTS"]: "硬性要求",
        ITEM_NAMES["CORE_SKILLS"]: "核心技能",
        ITEM_NAMES["DOMAIN_AND_PRODUCT_FIT"]: "领域与业务匹配",
        ITEM_NAMES["SENIORITY_AND_YEARS"]: "资历与年限",
        ITEM_NAMES["SOFT_REQUIREMENTS"]: "软性/加分要求",
        ITEM_NAMES["LANGUAGE_AND_LOCATION"]: "语言与地点",
        ITEM_NAMES["EDUCATION_CERTIFICATION"]: "学历与认证",
    },
    "en": {
        ITEM_NAMES["HARD_REQUIREMENTS"]: "Hard Requirements",
        ITEM_NAMES["CORE_SKILLS"]: "Core Skills",
        ITEM_NAMES["DOMAIN_AND_PRODUCT_FIT"]: "Domain and Product Fit",
        ITEM_NAMES["SENIORITY_AND_YEARS"]: "Seniority and Years",
        ITEM_NAMES["SOFT_REQUIREMENTS"]: "Soft and Preferred Requirements",
        ITEM_NAMES["LANGUAGE_AND_LOCATION"]: "Language and Location",
        ITEM_NAMES["EDUCATION_CERTIFICATION"]: "Education and Certification",
    },
}

ITEM_LABELS = ITEM_LABELS_BY_LANGUAGE["zh"]

SCORING_ITEM_ORDER = [
    ITEM_NAMES["HARD_REQUIREMENTS"],
    ITEM_NAMES["CORE_SKILLS"],
    ITEM_NAMES["DOMAIN_AND_PRODUCT_FIT"],
    ITEM_NAMES["SENIORITY_AND_YEARS"],
    ITEM_NAMES["SOFT_REQUIREMENTS"],
    ITEM_NAMES["LANGUAGE_AND_LOCATION"],
    ITEM_NAMES["EDUCATION_CERTIFICATION"],
]

DEFAULT_MATCH_WEIGHTS = {
    ITEM_NAMES["HARD_REQUIREMENTS"]: 0.35,
    ITEM_NAMES["CORE_SKILLS"]: 0.22,
    ITEM_NAMES["SENIORITY_AND_YEARS"]: 0.13,
    ITEM_NAMES["LANGUAGE_AND_LOCATION"]: 0.12,
    ITEM_NAMES["DOMAIN_AND_PRODUCT_FIT"]: 0.08,
    ITEM_NAMES["SOFT_REQUIREMENTS"]: 0.06,
    ITEM_NAMES["EDUCATION_CERTIFICATION"]: 0.04,
}

VALID_DECISIONS = {"apply", "consider", "skip"}
VALID_COUNTRIES = {"Germany", "Switzerland", "Other", "Unknown"}
VALID_WORK_MODES = {"remote", "hybrid", "onsite", "unknown"}

TEXT = {
    "zh": {
        "missing_api_key": "缺少 Gemini API key。请在 config.json 或 GEMINI_API_KEY 中配置。",
        "missing_genai": "Python CSV 模式需要安装 google-genai。",
        "missing_selenium": "Python CSV 模式需要安装 selenium 和 webdriver-manager。",
        "cv_not_found": "找不到简历文件: {path}",
        "uploading_cv": "正在上传简历: {path}...",
        "manual_title": "[Action Required] 浏览器已启动。",
        "manual_body": "如果 LinkedIn 未登录或出现验证码，请在浏览器中手动处理。",
        "manual_continue": "完成后回到终端按 Enter 继续...",
        "list_scan": "[List] 第 {current}/{total} 次扫描，累计 {count} 个岗位。",
        "list_complete": "[List] 搜索页提取完成，共 {count} 个唯一岗位。",
        "list_url_complete": "[List] {url} 发现 {count} 个岗位。",
        "list_all_complete": "[List] 共发现 {count} 个唯一岗位。",
        "scraping": "[Scraping] ({current}/{total}) {url}",
        "ai_analysis": "[AI Analysis] 正在按插件同款规则请求 Gemini 分析...",
        "process_error": "[Error] 处理失败: {error}",
        "gemini_retry": "[Warn] Gemini 暂时不可用，{delay}s 后重试 ({attempt}/{total})...",
        "export_done": "[Done] Python 抓取分析完成，CSV 已导出: {filename}",
        "json_parse_error": "AI 返回内容不是可解析的 JSON",
        "unknown_job": "未知岗位",
        "unknown_company": "未知公司",
        "no_resume_evidence": "简历未提供明确证据",
        "unspecified_requirement": "JD 未明确提出{label}要求",
        "unspecified_evidence": "JD 未明确提出该维度要求",
        "low_score_skip": "整体匹配度低于 50%，建议暂不投递",
        "visa_skip": "岗位明确不提供 visa sponsorship 或要求 EU citizenship，按用户规则直接不考虑",
        "german_skip": "岗位包含硬性德语要求，按用户规则直接不考虑",
        "german_blocking": "岗位包含硬性德语要求",
        "skip_reason_fallback": "存在关键缺口或匹配度过低，建议暂不投递。",
        "apply_reason_fallback": "整体匹配度较高，建议投递。",
        "consider_reason_fallback": "可以考虑投递，但需要关注主要风险并定向优化简历。",
        "strength_fallback_1": "已根据硬性要求、核心技能、领域场景、语言地点等维度完成综合匹配。",
        "strength_fallback_2": "可优先使用评分较高的维度作为投递材料的主线。",
        "strength_fallback_3": "简历与岗位的匹配点已在各维度需求核对中展开。",
        "gap_fallback_1": "可优先补充评分较低维度的简历证据，减少模型判断中的不确定性。",
        "gap_fallback_2": "需要把 JD 中的关键要求逐条映射到简历项目、技能或成果描述。",
        "gap_fallback_3": "对语言、地点、工作模式或资历要求仍需结合 JD 原文确认。",
        "score_suffix": "分数",
        "prompt_user": "中文用户",
        "prompt_output_language": "简体中文",
    },
    "en": {
        "missing_api_key": "Missing Gemini API key. Configure it in config.json or GEMINI_API_KEY.",
        "missing_genai": "Python CSV mode requires google-genai.",
        "missing_selenium": "Python CSV mode requires selenium and webdriver-manager.",
        "cv_not_found": "CV file not found: {path}",
        "uploading_cv": "Uploading CV: {path}...",
        "manual_title": "[Action Required] Browser started.",
        "manual_body": "If LinkedIn asks for login or captcha, complete it manually in the browser.",
        "manual_continue": "Return to the terminal and press Enter to continue...",
        "list_scan": "[List] Scan {current}/{total}, collected {count} jobs.",
        "list_complete": "[List] Search page extraction complete: {count} unique jobs.",
        "list_url_complete": "[List] {url} found {count} jobs.",
        "list_all_complete": "[List] Found {count} unique jobs in total.",
        "scraping": "[Scraping] ({current}/{total}) {url}",
        "ai_analysis": "[AI Analysis] Requesting Gemini analysis with extension-aligned rules...",
        "process_error": "[Error] Failed to process job: {error}",
        "gemini_retry": "[Warn] Gemini is temporarily unavailable; retrying in {delay}s ({attempt}/{total})...",
        "export_done": "[Done] Python scraping analysis complete. CSV exported: {filename}",
        "json_parse_error": "AI returned content that is not parseable JSON",
        "unknown_job": "Unknown job",
        "unknown_company": "Unknown company",
        "no_resume_evidence": "No clear evidence in the resume",
        "unspecified_requirement": "The JD does not explicitly state a {label} requirement",
        "unspecified_evidence": "The JD does not explicitly state this dimension requirement",
        "low_score_skip": "Overall match is below 50%; do not apply for now",
        "visa_skip": "The job explicitly offers no visa sponsorship or requires EU citizenship; skip according to the user rule",
        "german_skip": "The job contains a hard German-language requirement; skip according to the user rule",
        "german_blocking": "The job contains a hard German-language requirement",
        "skip_reason_fallback": "There is a critical gap or the overall match is too low; do not apply for now.",
        "apply_reason_fallback": "The overall match is strong; applying is recommended.",
        "consider_reason_fallback": "Consider applying, but address the main risks and tailor the resume first.",
        "strength_fallback_1": "The role was evaluated across hard requirements, core skills, domain fit, language, and location.",
        "strength_fallback_2": "Use the strongest scoring dimensions as the main storyline for the application.",
        "strength_fallback_3": "The CV-to-JD matches are expanded in the requirement checks for each dimension.",
        "gap_fallback_1": "Add stronger resume evidence for lower-scoring dimensions to reduce uncertainty.",
        "gap_fallback_2": "Map key JD requirements directly to projects, skills, and measurable outcomes in the resume.",
        "gap_fallback_3": "Confirm language, location, work mode, and seniority requirements against the JD wording.",
        "score_suffix": "Score",
        "prompt_user": "English-speaking user",
        "prompt_output_language": "English",
    },
}

LIST_ITEM_SELECTORS = [
    ".job-card-container",
    ".job-card-list",
    ".jobs-search-results__list-item",
    "li[data-occludable-job-id]",
    "li[data-job-id]",
    ".scaffold-layout__list-item",
    "[data-view-name='job-card']",
]

SCROLL_CONTAINER_SELECTORS = [
    ".jobs-search-results-list",
    ".jobs-search-results-list__list",
    ".scaffold-layout__list",
    ".jobs-search-results__list",
    "div[aria-label*='Jobs']",
    "div[aria-label*='jobs']",
    "main",
]

JD_SELECTORS = [
    ".jobs-description__content .jobs-box__html-content",
    "#job-details",
    "[data-test-job-description]",
    "[data-testid='job-description']",
    ".jobs-description-content__text",
    ".jobs-description-content",
    ".show-more-less-html__markup",
    ".jobs-description__container",
    ".jobs-description-details__text",
    ".jobs-box__html-content",
    ".jobs-description__content",
    ".jobs-unified-description__content",
    ".jobs-description",
    "article.jobs-description",
    "[class*='jobs-description']",
    "[class*='job-details']",
]

TITLE_SELECTORS = [
    ".jobs-unified-top-card__job-title",
    ".job-details-jobs-unified-top-card__job-title h1",
    ".job-details-jobs-unified-top-card__job-title",
    ".jobs-details__main-content h1",
    "[data-test-job-title]",
    ".top-card-layout__title",
    "h1.t-24",
    "h1",
]

COMPANY_SELECTORS = [
    ".jobs-unified-top-card__company-name a",
    ".jobs-unified-top-card__company-name",
    ".job-details-jobs-unified-top-card__company-name a",
    ".job-details-jobs-unified-top-card__company-name",
    ".job-details-jobs-unified-top-card__primary-description a",
    ".jobs-details__main-content a[href*='/company/']",
    "a[href*='/company/']",
    ".topcard__org-name-link",
]

LOCATION_SELECTORS = [
    ".jobs-unified-top-card__bullet",
    ".job-details-jobs-unified-top-card__bullet",
    ".jobs-unified-top-card__subtitle-primary-grouping .t-black--light",
    ".job-details-jobs-unified-top-card__primary-description-container .tvm__text",
    ".jobs-unified-top-card__primary-description-without-tagline",
    ".job-details-jobs-unified-top-card__primary-description-container",
    ".topcard__flavor--bullet",
]


def normalize_language(value: Any) -> str:
    language = str(value or "zh").strip().lower()
    if language in {"cn", "zh-cn", "chinese", "中文"}:
        return "zh"
    if language in {"english", "en-us", "en-gb"}:
        return "en"
    return language if language in SUPPORTED_LANGUAGES else "zh"


def get_item_labels(language: str = "zh") -> dict[str, str]:
    return ITEM_LABELS_BY_LANGUAGE.get(normalize_language(language), ITEM_LABELS_BY_LANGUAGE["zh"])


def translate(language: str, key: str, **kwargs) -> str:
    language = normalize_language(language)
    template = TEXT.get(language, TEXT["zh"]).get(key, TEXT["zh"].get(key, key))
    return template.format(**kwargs) if kwargs else template


class LinkedInAutomationPipeline:
    """Python direct mode: scrape LinkedIn jobs, analyze with Gemini, export CSV.

    The scoring prompt and post-processing intentionally mirror the Edge extension:
    same dimensions, Germany/Switzerland focus, hard German skip, and explicit
    no-sponsorship / EU citizenship skip.
    """

    def __init__(self, config_path: str = "config.json", language: str | None = None):
        self.config_path = Path(config_path)
        with self.config_path.open("r", encoding="utf-8") as f:
            self.config = json.load(f)

        self.language = normalize_language(language or self.config.get("language", "zh"))
        self.api_config = self.config.get("api_config", {})
        api_key = self.api_config.get("gemini_api_key") or os.environ.get("GEMINI_API_KEY", "")
        if not api_key:
            raise ValueError(self.t("missing_api_key"))

        try:
            from google import genai
        except ImportError as exc:
            raise ImportError(self.t("missing_genai")) from exc

        self.client = genai.Client(api_key=api_key)
        self.model_name = self.api_config.get("model_name", "gemini-2.5-flash-lite")
        self.api_max_retries = int(self.api_config.get("max_retries", 3))
        self.api_retry_base_delay = int(self.api_config.get("retry_base_delay", 2))
        self.api_retry_max_delay = int(self.api_config.get("retry_max_delay", 30))
        self.results_list: list[dict[str, Any]] = []
        self.driver = None

        self.cv_file_obj = self._upload_cv(self.config["file_paths"]["cv_pdf"])

    def t(self, key: str, **kwargs) -> str:
        return translate(self.language, key, **kwargs)

    def labels(self) -> dict[str, str]:
        return get_item_labels(self.language)

    def _upload_cv(self, file_path: str):
        path = Path(file_path).expanduser()
        if not path.exists():
            raise FileNotFoundError(self.t("cv_not_found", path=path))
        print(self.t("uploading_cv", path=path))
        return self.client.files.upload(file=str(path), config={"display_name": "Job_Search_CV"})

    def _setup_driver(self):
        if self.driver:
            return self.driver

        try:
            from selenium import webdriver
            from selenium.webdriver.chrome.options import Options
            from selenium.webdriver.chrome.service import Service
            from webdriver_manager.chrome import ChromeDriverManager
        except ImportError as exc:
            raise ImportError(self.t("missing_selenium")) from exc

        chrome_config = self.config.get("chrome_config", {})
        chrome_opts = Options()
        chrome_opts.add_argument("--no-sandbox")
        chrome_opts.add_argument("--disable-dev-shm-usage")
        chrome_opts.add_argument("--disable-gpu")
        chrome_opts.add_argument("--disable-extensions")
        chrome_opts.add_argument("--window-size=1440,1100")

        user_data_dir = chrome_config.get("user_data_dir")
        profile_directory = chrome_config.get("profile_directory")
        if user_data_dir:
            chrome_opts.add_argument(f"--user-data-dir={user_data_dir}")
        if profile_directory:
            chrome_opts.add_argument(f"--profile-directory={profile_directory}")
        if chrome_config.get("headless"):
            chrome_opts.add_argument("--headless=new")

        self.driver = webdriver.Chrome(
            service=Service(ChromeDriverManager().install()),
            options=chrome_opts,
        )
        return self.driver

    def close(self):
        if self.driver:
            self.driver.quit()
            self.driver = None

    def wait_for_manual_login(self):
        if self.config.get("search_settings", {}).get("skip_login_prompt") is True:
            return
        driver = self._setup_driver()
        if "linkedin.com" not in (driver.current_url or ""):
            driver.get("https://www.linkedin.com/")
            time.sleep(2)
        print("\n" + "=" * 60)
        print(self.t("manual_title"))
        print(self.t("manual_body"))
        input(self.t("manual_continue"))
        print("=" * 60 + "\n")

    def get_jobs_from_search(self, search_url: str) -> list[dict[str, Any]]:
        driver = self._setup_driver()
        driver.get(search_url)
        time.sleep(self.config.get("search_settings", {}).get("wait_time", 8))

        max_scrolls = int(self.config.get("search_settings", {}).get("list_scroll_rounds", 10))
        stable_rounds = 0
        previous_count = 0
        jobs: dict[str, dict[str, Any]] = {}

        for round_index in range(max_scrolls):
            for job in self._collect_visible_jobs():
                if job.get("jobId"):
                    jobs[job["jobId"]] = {**jobs.get(job["jobId"], {}), **job}

            current_count = len(jobs)
            print(self.t("list_scan", current=round_index + 1, total=max_scrolls, count=current_count))
            if current_count == previous_count:
                stable_rounds += 1
            else:
                stable_rounds = 0
            if stable_rounds >= 2:
                break
            previous_count = current_count

            if not self._scroll_jobs_list():
                driver.execute_script("window.scrollTo(0, document.body.scrollHeight);")
            time.sleep(1.3)

        print(self.t("list_complete", count=len(jobs)))
        return list(jobs.values())

    def _collect_visible_jobs(self) -> list[dict[str, Any]]:
        driver = self._setup_driver()
        cards = []
        for selector in LIST_ITEM_SELECTORS:
            cards.extend(driver.find_elements("css selector", selector))

        jobs = []
        for card in cards:
            try:
                job_id = (
                    card.get_attribute("data-job-id")
                    or card.get_attribute("data-occludable-job-id")
                    or self._extract_job_id_from_href(card.get_attribute("href") or "")
                )
                if not job_id:
                    href = self._first_attr(card, "a[href*='/jobs/view/'], a[href*='currentJobId=']", "href")
                    job_id = self._extract_job_id_from_href(href)
                if not job_id:
                    continue
                jobs.append({
                    "jobId": job_id,
                    "title": self._card_title(card),
                    "company": self._card_company(card),
                    "location": self._card_location(card),
                    "url": f"https://www.linkedin.com/jobs/view/{job_id}/",
                    "sourceType": "linkedin",
                })
            except WebDriverException:
                continue
        return jobs

    def _scroll_jobs_list(self) -> bool:
        driver = self._setup_driver()
        for selector in SCROLL_CONTAINER_SELECTORS:
            elements = driver.find_elements("css selector", selector)
            for element in elements:
                try:
                    scroll_height = driver.execute_script("return arguments[0].scrollHeight || 0;", element)
                    client_height = driver.execute_script("return arguments[0].clientHeight || 0;", element)
                    if scroll_height and client_height and scroll_height > client_height:
                        driver.execute_script("arguments[0].scrollTop = arguments[0].scrollHeight;", element)
                        return True
                except WebDriverException:
                    continue
        return False

    def run_batch_analysis(self, search_urls: list[str]):
        self.wait_for_manual_login()
        all_jobs: dict[str, dict[str, Any]] = {}
        for search_url in search_urls:
            jobs = self.get_jobs_from_search(search_url)
            for job in jobs:
                all_jobs[job["jobId"]] = {**all_jobs.get(job["jobId"], {}), **job}
            print(self.t("list_url_complete", url=search_url, count=len(jobs)))

        jobs = list(all_jobs.values())
        print(self.t("list_all_complete", count=len(jobs)))
        self.process_jobs(jobs)

    def process_jobs(self, jobs_or_urls: list[Any]):
        driver = self._setup_driver()
        try:
            if len(driver.window_handles) == 1:
                driver.execute_script("window.open('about:blank', '_blank');")
            driver.switch_to.window(driver.window_handles[-1])

            limit = self.config.get("search_settings", {}).get("max_jobs")
            items = jobs_or_urls[: int(limit)] if limit else jobs_or_urls

            for index, item in enumerate(items, start=1):
                job = self._normalize_job_input(item)
                print("\n" + self.t("scraping", current=index, total=len(items), url=job.get("url")))
                entry = self._empty_csv_entry(job)
                try:
                    jd_data = self._extract_job_detail(job)
                    entry.update({
                        "URL": jd_data.get("url") or job.get("url"),
                        "Title": jd_data.get("title") or job.get("title") or "Unknown",
                        "Company_Name": jd_data.get("company") or job.get("company") or "Unknown",
                        "Location": jd_data.get("location") or job.get("location") or "",
                    })

                    print(self.t("ai_analysis"))
                    analysis_data = self._analyze_with_gemini(jd_data)
                    analysis_data = self._postprocess_analysis(analysis_data, jd_data)
                    entry.update(self._flatten_for_csv(analysis_data, jd_data))
                    entry["Status"] = "Success"
                except Exception as exc:
                    print(self.t("process_error", error=exc))
                    entry["Status"] = f"Failed: {exc}"
                self.results_list.append(entry)
        finally:
            self.close()
            self._export_results()

    def _extract_job_detail(self, job: dict[str, Any]) -> dict[str, Any]:
        driver = self._setup_driver()
        driver.get(job["url"])
        time.sleep(self.config.get("search_settings", {}).get("wait_time", 8))
        self._click_show_more()

        description = self._extract_jd_text()
        if len(description) < 30:
            description = driver.find_element("tag name", "body").text

        title = self._extract_first(TITLE_SELECTORS) or job.get("title") or self._infer_title()
        company = self._extract_first(COMPANY_SELECTORS) or job.get("company") or "Unknown"
        location = self._extract_first(LOCATION_SELECTORS) or job.get("location") or ""

        return {
            "jobId": job.get("jobId") or self._extract_job_id_from_href(driver.current_url),
            "title": clean_inline_text(title),
            "company": clean_inline_text(company),
            "location": clean_inline_text(location),
            "description": clean_text(description),
            "url": driver.current_url,
            "sourceUrl": driver.current_url,
            "sourceType": "linkedin",
        }

    def _click_show_more(self):
        driver = self._setup_driver()
        candidates = [
            "button[aria-label*='See more']",
            "button[aria-label*='Show more']",
            "button[aria-label*='Mehr anzeigen']",
            ".jobs-description__footer-button",
        ]
        for selector in candidates:
            for button in driver.find_elements("css selector", selector):
                try:
                    if button.is_displayed() and button.is_enabled():
                        driver.execute_script("arguments[0].click();", button)
                        time.sleep(0.5)
                        return
                except WebDriverException:
                    continue

    def _extract_jd_text(self) -> str:
        for selector in JD_SELECTORS:
            try:
                text = self._setup_driver().find_element("css selector", selector).text
                if looks_like_jd_text(text):
                    return text
            except (NoSuchElementException, WebDriverException):
                continue
        return ""

    def _analyze_with_gemini(self, jd_data: dict[str, Any]) -> dict[str, Any]:
        prompt = self._build_matching_prompt(jd_data)
        for attempt in range(1, self.api_max_retries + 1):
            try:
                response = self.client.models.generate_content(
                    model=self.model_name,
                    contents=[self.cv_file_obj, prompt],
                )
                return safe_parse_json(response.text or "", self.language)
            except Exception as exc:
                retryable = is_retryable_error(exc)
                if retryable and attempt < self.api_max_retries:
                    delay = min(self.api_retry_base_delay * (2 ** (attempt - 1)), self.api_retry_max_delay)
                    print(self.t("gemini_retry", delay=delay, attempt=attempt, total=self.api_max_retries))
                    time.sleep(delay)
                    continue
                raise

    def _build_matching_prompt(self, jd_data: dict[str, Any]) -> str:
        active_weights = "\n".join(
            f"- {item}: {DEFAULT_MATCH_WEIGHTS[item]:.3f}" for item in SCORING_ITEM_ORDER
        )
        labels = self.labels()
        item_list = "\n".join(f"- {item} ({labels[item]})" for item in SCORING_ITEM_ORDER)
        if self.language == "en":
            return f"""
You are a strict and practical technical job matching engine for an English-speaking user.
The target market is mainly Germany, with limited Switzerland support. Analyze the CV and JD with the same logic as the browser extension.

Return only one valid JSON object. Do not return markdown or any explanation outside JSON.

Output language:
- All user-facing free-text fields must be English: requirement, evidence, summary, strengths, gaps, applicationAdvice.reason, applicationAdvice.resumeTailoringTips, skipReasons, and metadata miss lists.
- Keep enum values exactly as specified, for example decision = apply | consider | skip and status = met | partially_met | not_met | unknown.
- Evidence may quote short JD/CV snippets in their original language when useful, but explain the implication in English.

Required top-level fields:
- overallMatchPercent
- decision: apply | consider | skip
- skipReasons
- matchBreakdown
- strengths
- gaps
- applicationAdvice
- metadata

Allowed itemName values:
{item_list}

Each matchBreakdown item must include:
- itemName
- score: 0-100
- weight: must use Active weights
- requirementChecks
- summary
- confidenceImpact: raise | lower | none

Each requirementChecks item must include:
- requirement: concise English summary of one specific JD requirement
- category: skill | experience | seniority | domain | language | location | education | certification | work_mode | other
- requirementType: hard | soft | unclear
- isCritical: boolean
- status: met | partially_met | not_met | unknown
- evidence: short JD/CV evidence; if the resume has no clear evidence, write "No clear evidence in the resume"
- impact: positive | minor_gap | major_gap | neutral
- severity: none | low | medium | high | blocking

Core rules:
1. matchBreakdown must include every allowed itemName exactly once.
2. requirementChecks must never be empty. Split core skills into separate checks; do not merge Python, SQL, AWS, Docker, etc. into one generic item.
3. overallMatchPercent = sum(score * weight), normalized by total weight if needed, and returned as an integer from 0 to 100.
4. strengths and gaps must each contain 3-5 English items; do not write "None" or "N/A".
5. HARD_REQUIREMENTS summarizes gatekeeping requirements. Avoid repeatedly over-penalizing the same gap across unrelated dimensions.

Decision priority:
1. If a forced skip rule is triggered, decision must be skip.
2. If there is a severity = blocking, isCritical = true hard requirement miss, decision must be skip.
3. If overallMatchPercent < 50, decision must be skip.
4. If overallMatchPercent >= 75 and there is no critical hard miss, decision must be apply.
5. Otherwise decision must be consider.

German-language rule:
- A German-language JD is not the same as a hard German-language requirement.
- Only explicit hard German skill requirements trigger skip.
- German is a plus / German preferred / Deutsch von Vorteil / wünschenswert do not trigger skip.
- If a hard German requirement is triggered, overallMatchPercent must be at most 40, LANGUAGE_AND_LOCATION score must be at most 20, and skipReasons must include "{self.t('german_skip')}".

Work authorization / visa sponsorship rule:
- Only explicit wording such as no visa sponsorship, visa sponsorship is not available, we do not sponsor visas, cannot sponsor work visa, no visa support, no relocation/visa support, or explicit EU citizenship / EU citizen requirements triggers skip.
- skipReasons must include "{self.t('visa_skip')}".
- Do not infer skip from generic wording such as valid work permit, right to work, eligible to work, or Germany/EU work authorization.

metadata must be extracted from the JD whenever possible:
- jdTextLanguage
- requiredExperience
- requiredLanguages
- hasGermanRequirement
- germanRequirementType: none | hard | plus | preferred | unclear
- germanRequirementEvidence
- locationCountry: Germany | Switzerland | Other | Unknown
- workMode: remote | hybrid | onsite | unknown
- hardRequirementMisses
- softRequirementMisses
- blockingRequirements

Active weights:
{active_weights}

Job title: {jd_data.get("title") or "Unknown"}
Company: {jd_data.get("company") or "Unknown"}
Location: {jd_data.get("location") or "Unknown"}
URL: {jd_data.get("url") or ""}

JD:
{truncate_text(jd_data.get("description") or "", 18000)}
"""
        return f"""
你是一名严格、务实的技术岗位匹配分析引擎，服务对象是中文用户。
岗位主要面向德国，少量兼顾瑞士。请使用与浏览器插件相同的逻辑分析 CV 与 JD。

只返回一个合法 JSON 对象，不要 markdown，不要 JSON 之外的解释。

输出语言规则:
- 所有用户可读的自由文本字段必须使用简体中文：requirement、evidence、summary、strengths、gaps、applicationAdvice.reason、applicationAdvice.resumeTailoringTips、skipReasons、metadata 缺口列表。
- 枚举值必须保持指定英文值，例如 decision = apply | consider | skip，status = met | partially_met | not_met | unknown。
- evidence 可以短引用 JD/CV 原文，但需要用中文说明其含义。

必须包含顶层字段:
- overallMatchPercent
- decision: apply | consider | skip
- skipReasons
- matchBreakdown
- strengths
- gaps
- applicationAdvice
- metadata

允许的 itemName 只有:
{item_list}

每个 matchBreakdown 项必须包含:
- itemName
- score: 0-100
- weight: 必须使用 Active weights
- requirementChecks
- summary
- confidenceImpact: raise | lower | none

每个 requirementChecks 项必须包含:
- requirement: 中文概括具体 JD 需求
- category: skill | experience | seniority | domain | language | location | education | certification | work_mode | other
- requirementType: hard | soft | unclear
- isCritical: boolean
- status: met | partially_met | not_met | unknown
- evidence: 简短引用 JD/CV 证据；简历缺证据时写“简历未提供明确证据”
- impact: positive | minor_gap | major_gap | neutral
- severity: none | low | medium | high | blocking

核心规则:
1. matchBreakdown 必须包含所有允许的 itemName，每个 itemName 正好出现一次。
2. requirementChecks 不得为空；核心技能拆细，不要把 Python、SQL、AWS、Docker 等合并成一条。
3. overallMatchPercent = sum(score * weight)，如权重总和不为 1 则归一化，结果为 0-100 整数。
4. strengths/gaps 必须各输出 3-5 条中文内容，不得写“暂无”。
5. HARD_REQUIREMENTS 是硬性门槛汇总，避免对同一缺口在多个维度重复重罚。

decision 优先级:
1. 如果触发强制淘汰规则，decision 必须为 skip。
2. 如果存在 severity = blocking 且 isCritical = true 的 hard requirement miss，decision 必须为 skip。
3. 如果 overallMatchPercent < 50，decision 必须为 skip。
4. 如果 overallMatchPercent >= 75 且没有 critical hard miss，decision 为 apply。
5. 其他情况为 consider。

德语规则:
- JD 文本是德语，不等于岗位硬性要求德语。
- 只有 JD 明确要求候选人具备德语能力且属于 hard requirement，才触发 skip。
- German is a plus / German preferred / Deutsch von Vorteil / wünschenswert 不触发 skip。
- 如果触发硬性德语要求，overallMatchPercent 最高 40，LANGUAGE_AND_LOCATION score 最高 20，skipReasons 包含“岗位包含硬性德语要求，按用户规则直接不考虑”。

工作授权 / Visa sponsorship 规则:
- 只有 JD 明确写 no visa sponsorship、visa sponsorship is not available、we do not sponsor visas、cannot sponsor work visa、no visa support、no relocation/visa support，或明确要求 EU citizenship / EU citizen 时，才触发 skip。
- skipReasons 包含“岗位明确不提供 visa sponsorship 或要求 EU citizenship，按用户规则直接不考虑”。
- 不要因为 valid work permit、right to work、eligible to work、Germany/EU work authorization 等泛化表达自动 skip。

metadata 必须尽量从 JD 中提取:
- jdTextLanguage
- requiredExperience
- requiredLanguages
- hasGermanRequirement
- germanRequirementType: none | hard | plus | preferred | unclear
- germanRequirementEvidence
- locationCountry: Germany | Switzerland | Other | Unknown
- workMode: remote | hybrid | onsite | unknown
- hardRequirementMisses
- softRequirementMisses
- blockingRequirements

Active weights:
{active_weights}

岗位标题: {jd_data.get("title") or "未知"}
公司: {jd_data.get("company") or "未知"}
地点: {jd_data.get("location") or "未知"}
URL: {jd_data.get("url") or ""}

JD:
{truncate_text(jd_data.get("description") or "", 18000)}
"""

    def _postprocess_analysis(self, analysis: dict[str, Any], jd_data: dict[str, Any]) -> dict[str, Any]:
        result = normalize_analysis_result(analysis, self.language)
        metadata = result["metadata"]

        german = detect_german_requirement(jd_data)
        if german["type"] != "none" and metadata.get("germanRequirementType") in {"", "none", "Unknown", "unknown"}:
            metadata["germanRequirementType"] = german["type"]
            metadata["hasGermanRequirement"] = True
            metadata["germanRequirementEvidence"] = german["evidence"]

        metadata["jdTextLanguage"] = known_value(metadata.get("jdTextLanguage")) or detect_job_language(jd_data)
        metadata["locationCountry"] = prefer_detected_country(metadata.get("locationCountry"), detect_location_country(jd_data))
        metadata["workMode"] = known_value(metadata.get("workMode")) or detect_work_mode(jd_data)
        metadata["requiredExperience"] = known_value(metadata.get("requiredExperience")) or extract_required_experience(jd_data)
        metadata["requiredLanguages"] = dedupe_strings([
            *as_list(metadata.get("requiredLanguages")),
            *extract_required_languages(jd_data),
        ])

        visa_block = detect_work_authorization_block(jd_data, self.language)
        if visa_block:
            hard_item = find_breakdown_item(result, ITEM_NAMES["HARD_REQUIREMENTS"])
            hard_item["requirementChecks"].insert(0, {
                "requirement": visa_block["requirement"],
                "category": visa_block["category"],
                "requirementType": "hard",
                "isCritical": True,
                "status": "not_met",
                "evidence": visa_block["evidence"],
                "impact": "major_gap",
                "severity": "blocking",
            })
            hard_item["requirementChecks"] = hard_item["requirementChecks"][:8]
            hard_item["score"] = min(int(hard_item.get("score") or 0), 20)
            add_unique(result["skipReasons"], self.t("visa_skip"))
            add_unique(metadata["blockingRequirements"], visa_block["requirement"])
            add_unique(metadata["hardRequirementMisses"], visa_block["requirement"])
            result["decision"] = "skip"
            result["overallMatchPercent"] = min(int(result.get("overallMatchPercent") or 0), 40)

        if metadata.get("germanRequirementType") == "hard":
            lang_item = find_breakdown_item(result, ITEM_NAMES["LANGUAGE_AND_LOCATION"])
            lang_item["score"] = min(int(lang_item.get("score") or 0), 20)
            add_unique(result["skipReasons"], self.t("german_skip"))
            add_unique(metadata["blockingRequirements"], self.t("german_blocking"))
            result["decision"] = "skip"
            result["overallMatchPercent"] = min(int(result.get("overallMatchPercent") or 0), 40)

        raw_score = calculate_weighted_score(result["matchBreakdown"])
        if result["decision"] != "skip":
            result["overallMatchPercent"] = raw_score
            if raw_score < 50:
                result["decision"] = "skip"
                add_unique(result["skipReasons"], self.t("low_score_skip"))
            elif raw_score >= 75:
                result["decision"] = "apply"
                result["skipReasons"] = []
            else:
                result["decision"] = "consider"
                result["skipReasons"] = []

        advice = result["applicationAdvice"]
        if result["decision"] == "skip":
            advice["shouldApply"] = False
            advice["reason"] = advice.get("reason") or (result["skipReasons"][0] if result["skipReasons"] else self.t("skip_reason_fallback"))
        elif result["decision"] == "apply":
            advice["shouldApply"] = True
            advice["reason"] = advice.get("reason") or self.t("apply_reason_fallback")
        else:
            advice["shouldApply"] = advice.get("shouldApply") is not False
            advice["reason"] = advice.get("reason") or self.t("consider_reason_fallback")

        ensure_narrative_fields(result, self.language)
        metadata["promptVersion"] = MATCH_PROMPT_VERSION
        return result

    def _flatten_for_csv(self, analysis: dict[str, Any], jd_data: dict[str, Any]) -> dict[str, Any]:
        metadata = analysis.get("metadata", {})
        advice = analysis.get("applicationAdvice", {})
        row = {
            "URL": jd_data.get("url", ""),
            "Title": jd_data.get("title", ""),
            "Company_Name": jd_data.get("company", ""),
            "Location": jd_data.get("location", ""),
            "Score": analysis.get("overallMatchPercent", 0),
            "Decision": analysis.get("decision", "consider"),
            "Should_Apply": advice.get("shouldApply", False),
            "Skip_Reasons": join_list(analysis.get("skipReasons")),
            "Strengths": join_list(analysis.get("strengths")),
            "Gaps": join_list(analysis.get("gaps")),
            "Application_Advice": advice.get("reason", ""),
            "Resume_Tailoring_Tips": join_list(advice.get("resumeTailoringTips")),
            "JD_Language": metadata.get("jdTextLanguage", "Unknown"),
            "Required_Experience": metadata.get("requiredExperience") or "",
            "Required_Languages": join_list(metadata.get("requiredLanguages")),
            "German_Requirement_Type": metadata.get("germanRequirementType", "none"),
            "German_Required": "Yes" if metadata.get("germanRequirementType") == "hard" else "No",
            "Location_Country": metadata.get("locationCountry", "Unknown"),
            "Work_Mode": metadata.get("workMode", "unknown"),
            "Hard_Requirement_Misses": join_list(metadata.get("hardRequirementMisses")),
            "Soft_Requirement_Misses": join_list(metadata.get("softRequirementMisses")),
            "Blocking_Requirements": join_list(metadata.get("blockingRequirements")),
            "Prompt_Version": metadata.get("promptVersion", MATCH_PROMPT_VERSION),
            "Summary": advice.get("reason", ""),
            "Tech_Gaps": join_list(extract_category_gaps(analysis, "skill")),
            "Key_Advantage": first_or_empty(analysis.get("strengths")),
            "Revision_suggestions": join_list(advice.get("resumeTailoringTips")),
        }

        for item in analysis.get("matchBreakdown", []):
            item_name = item.get("itemName", "")
            label = self.labels().get(item_name, item_name)
            row[f"{item_name}_Score"] = item.get("score", 0)
            row[f"{item_name}_Summary"] = item.get("summary", "")
            row[f"{item_name}_Checks"] = format_requirement_checks(item.get("requirementChecks", []))
            row[f"{label}_{self.t('score_suffix')}"] = item.get("score", 0)

        return row

    def _empty_csv_entry(self, job: dict[str, Any]) -> dict[str, Any]:
        return {
            "URL": job.get("url", ""),
            "Title": job.get("title", "N/A"),
            "Company_Name": job.get("company", "Unknown"),
            "Location": job.get("location", ""),
            "Score": 0,
            "Decision": "skip",
            "Status": "Pending",
            "Summary": "",
        }

    def _export_results(self):
        output_dir = Path(self.config.get("search_settings", {}).get("output_dir", ".")).expanduser()
        output_dir.mkdir(parents=True, exist_ok=True)
        filename = output_dir / f"LinkedIn_Match_Report_{time.strftime('%Y%m%d_%H%M%S')}.csv"
        fieldnames: list[str] = []
        for row in self.results_list:
            for key in row.keys():
                if key not in fieldnames:
                    fieldnames.append(key)

        with filename.open("w", encoding="utf-8-sig", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=fieldnames)
            writer.writeheader()
            writer.writerows(self.results_list)
        print("\n" + self.t("export_done", filename=filename))

    def _normalize_job_input(self, item: Any) -> dict[str, Any]:
        if isinstance(item, dict):
            job = dict(item)
        else:
            url = str(item)
            job = {"url": url, "jobId": self._extract_job_id_from_href(url)}
        if not job.get("url") and job.get("jobId"):
            job["url"] = f"https://www.linkedin.com/jobs/view/{job['jobId']}/"
        return job

    def _extract_first(self, selectors: list[str]) -> str:
        driver = self._setup_driver()
        for selector in selectors:
            try:
                text = driver.find_element("css selector", selector).text
                if text and text.strip():
                    return text.strip()
            except (NoSuchElementException, WebDriverException):
                continue
        return ""

    def _first_attr(self, context, selector: str, attr: str) -> str:
        try:
            return context.find_element("css selector", selector).get_attribute(attr) or ""
        except (NoSuchElementException, WebDriverException):
            return ""

    def _card_title(self, card) -> str:
        selectors = [
            ".job-card-list__title",
            ".job-card-container__title",
            "[class*='job-card-list__title']",
            "[class*='job-card-container__title']",
            "a[href*='/jobs/view/']",
            "strong",
            "h3",
        ]
        return clean_inline_text(first_card_text(card, selectors)) or self.t("unknown_job")

    def _card_company(self, card) -> str:
        selectors = [
            ".job-card-container__company-name",
            "[class*='company-name']",
            ".artdeco-entity-lockup__subtitle",
            ".job-card-container__primary-description",
            "[class*='primary-description']",
        ]
        return clean_inline_text(first_card_text(card, selectors)) or self.t("unknown_company")

    def _card_location(self, card) -> str:
        selectors = [
            ".job-card-container__metadata-item",
            "[class*='metadata-item']",
            ".artdeco-entity-lockup__caption",
            "[class*='caption']",
        ]
        return clean_inline_text(first_card_text(card, selectors))

    def _extract_job_id_from_href(self, href: str) -> str:
        if not href:
            return ""
        patterns = [
            r"/jobs/view/(\d+)",
            r"currentJobId=(\d+)",
            r"jobs-(\d+)",
        ]
        for pattern in patterns:
            match = re.search(pattern, href)
            if match:
                return match.group(1)
        return ""

    def _infer_title(self) -> str:
        title = self._setup_driver().title or ""
        return clean_inline_text(title.split("|")[0] or title) or "Unknown"


def normalize_analysis_result(raw: dict[str, Any], language: str = "zh") -> dict[str, Any]:
    language = normalize_language(language)
    result = raw if isinstance(raw, dict) else {}
    breakdown = normalize_breakdown(result.get("matchBreakdown"), language)
    metadata = result.get("metadata") if isinstance(result.get("metadata"), dict) else {}
    advice = result.get("applicationAdvice") if isinstance(result.get("applicationAdvice"), dict) else {}
    return {
        "overallMatchPercent": clamp_score(result.get("overallMatchPercent")),
        "decision": result.get("decision") if result.get("decision") in VALID_DECISIONS else "consider",
        "skipReasons": as_list(result.get("skipReasons"))[:5],
        "matchBreakdown": breakdown,
        "strengths": as_list(result.get("strengths"))[:5],
        "gaps": as_list(result.get("gaps"))[:5],
        "applicationAdvice": {
            "shouldApply": advice.get("shouldApply") is not False,
            "reason": str(advice.get("reason") or ""),
            "resumeTailoringTips": as_list(advice.get("resumeTailoringTips"))[:5],
        },
        "metadata": {
            "jdTextLanguage": metadata.get("jdTextLanguage") or metadata.get("jdLanguage") or "Unknown",
            "jdLanguage": metadata.get("jdTextLanguage") or metadata.get("jdLanguage") or "Unknown",
            "requiredExperience": metadata.get("requiredExperience"),
            "requiredLanguages": as_list(metadata.get("requiredLanguages")),
            "hasGermanRequirement": metadata.get("hasGermanRequirement") is True,
            "germanRequirementType": normalize_enum(metadata.get("germanRequirementType"), {"none", "hard", "plus", "preferred", "unclear"}, "none"),
            "germanRequirementEvidence": as_list(metadata.get("germanRequirementEvidence")),
            "locationCountry": normalize_enum(metadata.get("locationCountry"), VALID_COUNTRIES, "Unknown"),
            "workMode": normalize_enum(metadata.get("workMode"), VALID_WORK_MODES, "unknown"),
            "hardRequirementMisses": as_list(metadata.get("hardRequirementMisses"))[:5],
            "softRequirementMisses": as_list(metadata.get("softRequirementMisses"))[:5],
            "blockingRequirements": as_list(metadata.get("blockingRequirements"))[:5],
        },
    }


def normalize_breakdown(raw_breakdown: Any, language: str = "zh") -> list[dict[str, Any]]:
    by_name = {}
    if isinstance(raw_breakdown, list):
        for item in raw_breakdown:
            if isinstance(item, dict) and item.get("itemName") in SCORING_ITEM_ORDER:
                by_name[item["itemName"]] = item

    normalized = []
    for item_name in SCORING_ITEM_ORDER:
        item = by_name.get(item_name, {})
        checks = normalize_requirement_checks(item.get("requirementChecks"), language)
        if not checks:
            checks = [create_unspecified_requirement_check(item_name, language)]
        normalized.append({
            "itemName": item_name,
            "score": clamp_score(item.get("score")),
            "weight": DEFAULT_MATCH_WEIGHTS[item_name],
            "requirementChecks": checks,
            "summary": str(item.get("summary") or ""),
            "confidenceImpact": item.get("confidenceImpact") if item.get("confidenceImpact") in {"raise", "lower", "none"} else "none",
        })
    return normalized


def normalize_requirement_checks(raw_checks: Any, language: str = "zh") -> list[dict[str, Any]]:
    if not isinstance(raw_checks, list):
        return []
    language = normalize_language(language)
    checks = []
    for raw in raw_checks[:10]:
        if not isinstance(raw, dict):
            continue
        status = normalize_enum(raw.get("status"), {"met", "partially_met", "not_met", "unknown"}, "unknown")
        requirement_type = normalize_enum(raw.get("requirementType"), {"hard", "soft", "unclear"}, "unclear")
        severity = normalize_enum(raw.get("severity"), {"none", "low", "medium", "high", "blocking"}, infer_severity(status))
        impact = normalize_enum(raw.get("impact"), {"positive", "minor_gap", "major_gap", "neutral"}, infer_impact(status))
        if status == "met":
            severity = "none"
            impact = "positive" if impact == "major_gap" else impact
        if requirement_type != "hard" and severity == "blocking":
            severity = "high"
        checks.append({
            "requirement": str(raw.get("requirement") or raw.get("text") or raw.get("name") or translate(language, "unspecified_evidence")),
            "category": normalize_enum(raw.get("category"), {"skill", "experience", "seniority", "domain", "language", "location", "education", "certification", "work_mode", "other"}, "other"),
            "requirementType": requirement_type,
            "isCritical": raw.get("isCritical") is True or (requirement_type == "hard" and severity == "blocking"),
            "status": status,
            "evidence": str(raw.get("evidence") or translate(language, "no_resume_evidence")),
            "impact": impact,
            "severity": severity,
        })
    return checks


def create_unspecified_requirement_check(item_name: str, language: str = "zh") -> dict[str, Any]:
    labels = get_item_labels(language)
    return {
        "requirement": translate(language, "unspecified_requirement", label=labels.get(item_name, "this dimension")),
        "category": {
            ITEM_NAMES["CORE_SKILLS"]: "skill",
            ITEM_NAMES["DOMAIN_AND_PRODUCT_FIT"]: "domain",
            ITEM_NAMES["SENIORITY_AND_YEARS"]: "seniority",
            ITEM_NAMES["LANGUAGE_AND_LOCATION"]: "language",
            ITEM_NAMES["EDUCATION_CERTIFICATION"]: "education",
        }.get(item_name, "other"),
        "requirementType": "unclear",
        "isCritical": False,
        "status": "unknown",
        "evidence": translate(language, "unspecified_evidence"),
        "impact": "neutral",
        "severity": "low",
    }


def calculate_weighted_score(breakdown: list[dict[str, Any]]) -> int:
    total = 0.0
    total_weight = 0.0
    for item in breakdown:
        weight = float(DEFAULT_MATCH_WEIGHTS.get(item.get("itemName"), 0))
        total += clamp_score(item.get("score")) * weight
        total_weight += weight
    if total_weight <= 0:
        return 0
    return int(round(max(0, min(100, total / total_weight))))


def detect_german_requirement(jd_data: dict[str, Any]) -> dict[str, Any]:
    text = f"{jd_data.get('title', '')}\n{jd_data.get('description', '')}"
    hard_patterns = [
        r"required german",
        r"german required",
        r"must speak german",
        r"fluent german required",
        r"business fluent german required",
        r"german language skills are mandatory",
        r"deutsch erforderlich",
        r"deutschkenntnisse erforderlich",
        r"sehr gute deutschkenntnisse erforderlich",
        r"flie(?:ß|ss)end deutsch",
        r"verhandlungssicher(?:es)? deutsch",
        r"german-speaking role",
        r"communication in german is required",
        r"\b[bc][12]\s+german required",
    ]
    plus_patterns = [
        r"german is a plus",
        r"german is nice to have",
        r"german would be advantageous",
        r"german is beneficial",
        r"deutsch von vorteil",
        r"deutschkenntnisse sind ein plus",
        r"kenntnisse in deutsch wünschenswert",
    ]
    preferred_patterns = [
        r"german is preferred",
        r"preferred german",
        r"deutschkenntnisse.*wünschenswert",
        r"deutsch.*wünschenswert",
    ]
    for pattern in hard_patterns:
        evidence = extract_pattern_evidence(text, pattern)
        if evidence:
            return {"type": "hard", "evidence": [evidence]}
    for pattern in plus_patterns:
        evidence = extract_pattern_evidence(text, pattern)
        if evidence:
            return {"type": "plus", "evidence": [evidence]}
    for pattern in preferred_patterns:
        evidence = extract_pattern_evidence(text, pattern)
        if evidence:
            return {"type": "preferred", "evidence": [evidence]}
    return {"type": "none", "evidence": []}


def detect_work_authorization_block(jd_data: dict[str, Any], language: str = "zh") -> dict[str, Any] | None:
    language = normalize_language(language)
    text = f"{jd_data.get('title', '')}\n{jd_data.get('description', '')}"
    checks = [
        {
            "requirement": {
                "zh": "JD 明确不提供 visa sponsorship 或 visa support",
                "en": "The JD explicitly states that visa sponsorship or visa support is not available",
            }[language],
            "category": "other",
            "patterns": [
                r"no visa sponsorship",
                r"visa sponsorship (?:is )?not available",
                r"visa sponsorship (?:is )?unavailable",
                r"we do not sponsor visas?",
                r"(?:cannot|can't|unable to|not able to) sponsor (?:a )?(?:work )?visas?",
                r"no visa support",
                r"no relocation/visa support",
                r"no relocation or visa support",
                r"visa support (?:is )?not available",
            ],
        },
        {
            "requirement": {
                "zh": "JD 明确要求 EU citizenship / EU citizen",
                "en": "The JD explicitly requires EU citizenship / EU citizen status",
            }[language],
            "category": "location",
            "patterns": [
                r"eu citizenship required",
                r"must be an eu citizen",
                r"eu citizens only",
                r"only eu citizens",
            ],
        },
    ]
    for check in checks:
        for pattern in check["patterns"]:
            evidence = extract_pattern_evidence(text, pattern)
            if evidence:
                return {
                    "requirement": check["requirement"],
                    "category": check["category"],
                    "evidence": evidence,
                }
    return None


def detect_location_country(jd_data: dict[str, Any]) -> str:
    text = f"{jd_data.get('location', '')}\n{jd_data.get('description', '')}".lower()
    if re.search(r"\b(germany|deutschland|berlin|munich|münchen|hamburg|frankfurt|cologne|köln|stuttgart|düsseldorf|dortmund|leipzig|dresden|hannover)\b", text):
        return "Germany"
    if re.search(r"\b(switzerland|schweiz|suisse|zurich|zürich|geneva|genf|basel|bern|lausanne|zug|winterthur)\b", text):
        return "Switzerland"
    return "Other" if text.strip() else "Unknown"


def detect_work_mode(jd_data: dict[str, Any]) -> str:
    text = f"{jd_data.get('location', '')}\n{jd_data.get('description', '')}".lower()
    if re.search(r"\b(hybrid|hybride|hybrides|partly remote)\b|teilweise remote", text):
        return "hybrid"
    if re.search(r"\b(remote|fully remote|home office|work from home|remotely)\b|remote arbeit|remote-?first", text):
        return "remote"
    if re.search(r"\b(onsite|on-site|vor ort|office based|büro)\b", text):
        return "onsite"
    return "unknown"


def detect_job_language(jd_data: dict[str, Any]) -> str:
    text = f"{jd_data.get('title', '')}\n{jd_data.get('description', '')}".strip()
    if not text:
        return "Unknown"
    normalized = f" {text.lower()} "
    scores = {
        "German": sum(1 for p in [" der ", " die ", " das ", " und ", " mit ", " für ", " erfahrung ", " aufgaben ", " kenntnisse "] if p in normalized),
        "English": sum(1 for p in [" the ", " and ", " with ", " for ", " experience ", " role ", " responsibilities ", " you ", " your "] if p in normalized),
        "French": sum(1 for p in [" le ", " la ", " les ", " des ", " pour ", " avec ", " expérience "] if p in normalized),
    }
    language, score = max(scores.items(), key=lambda item: item[1])
    return language if score > 0 else "English"


def extract_required_experience(jd_data: dict[str, Any]) -> str | None:
    text = f"{jd_data.get('title', '')}\n{jd_data.get('description', '')}"
    patterns = [
        r"(\d+)\s*\+?\s*(?:to|-)\s*(\d+)\s+years?",
        r"minimum of\s+(\d+)\s+years?",
        r"at least\s+(\d+)\s+years?",
        r"(\d+)\+?\s+years?\s+of\s+experience",
        r"(\d+)\+?\s+years?\s+experience",
        r"(\d+)\+?\s+jahre",
        r"mindestens\s+(\d+)\s+jahre",
    ]
    for pattern in patterns:
        match = re.search(pattern, text, re.I)
        if match:
            return f"{match.group(1)}-{match.group(2)} years" if len(match.groups()) > 1 and match.group(2) else f"{match.group(1)}+ years"
    return None


def extract_required_languages(jd_data: dict[str, Any]) -> list[str]:
    text = f"{jd_data.get('title', '')}\n{jd_data.get('description', '')}"
    checks = [
        ("German", [r"\bgerman\b", r"\bdeutsch\b", r"\bdeutsche sprache\b", r"\bdeutschkenntnisse\b"]),
        ("English", [r"\benglish\b", r"\benglisch\b"]),
        ("French", [r"\bfrench\b", r"\bfranzösisch\b", r"\bfrançais\b"]),
    ]
    languages = []
    for label, patterns in checks:
        if not any(re.search(pattern, text, re.I) for pattern in patterns):
            continue
        context = extract_language_context(text, patterns)
        level_match = re.search(r"\b([abc][12]|native|fluent|business fluent|verhandlungssicher|flie(?:ß|ss)end|professional|advanced)\b", context, re.I)
        qualifier = detect_language_qualifier(context)
        languages.append(" ".join(part for part in [label, level_match.group(1) if level_match else "", qualifier] if part))
    return dedupe_strings(languages)


def extract_language_context(text: str, patterns: list[str]) -> str:
    sentences = re.split(r"(?<=[.!?。；;])\s+|\n+", text)
    for sentence in sentences:
        if any(re.search(pattern, sentence, re.I) for pattern in patterns):
            return sentence
    return text[:240]


def detect_language_qualifier(context: str) -> str:
    if re.search(r"plus|nice to have|beneficial|advantageous|ein plus", context, re.I):
        return "plus"
    if re.search(r"preferred|von vorteil|wünschenswert|advantage", context, re.I):
        return "preferred"
    if re.search(r"required|mandatory|must|essential|erforderlich|voraussetzung", context, re.I):
        return "required"
    return ""


def ensure_narrative_fields(result: dict[str, Any], language: str = "zh"):
    language = normalize_language(language)
    result["strengths"] = [item for item in as_list(result.get("strengths")) if item.lower() not in {"none", "n/a", "暂无", "无"}]
    result["gaps"] = [item for item in as_list(result.get("gaps")) if item.lower() not in {"none", "n/a", "暂无", "无"}]
    if len(result["strengths"]) < 3:
        result["strengths"] = dedupe_strings([
            *result["strengths"],
            *derive_strengths(result.get("matchBreakdown", []), language),
            translate(language, "strength_fallback_1"),
            translate(language, "strength_fallback_2"),
            translate(language, "strength_fallback_3"),
        ])[:5]
    if len(result["gaps"]) < 3:
        result["gaps"] = dedupe_strings([
            *result["gaps"],
            *derive_gaps(result.get("matchBreakdown", []), language),
            translate(language, "gap_fallback_1"),
            translate(language, "gap_fallback_2"),
            translate(language, "gap_fallback_3"),
        ])[:5]


def derive_strengths(breakdown: list[dict[str, Any]], language: str = "zh") -> list[str]:
    labels = get_item_labels(language)
    strengths = []
    for item in breakdown:
        label = labels.get(item.get("itemName"), item.get("itemName", "Dimension"))
        for check in item.get("requirementChecks", []):
            if check.get("status") == "met" or check.get("impact") == "positive":
                strengths.append(f"{label}: {check.get('requirement')}")
    if strengths:
        return strengths
    return [
        f"{labels.get(item.get('itemName'), item.get('itemName'))}: {item.get('summary')}"
        for item in breakdown
        if clamp_score(item.get("score")) >= 70 and item.get("summary")
    ]


def derive_gaps(breakdown: list[dict[str, Any]], language: str = "zh") -> list[str]:
    labels = get_item_labels(language)
    gaps = []
    for item in breakdown:
        label = labels.get(item.get("itemName"), item.get("itemName", "Dimension"))
        for check in item.get("requirementChecks", []):
            if check.get("status") in {"not_met", "partially_met", "unknown"} and check.get("severity") != "none":
                gaps.append(f"{label}: {check.get('requirement')}")
    if gaps:
        return gaps
    return [
        f"{labels.get(item.get('itemName'), item.get('itemName'))}: {item.get('summary')}"
        for item in breakdown
        if clamp_score(item.get("score")) < 70 and item.get("summary")
    ]


def find_breakdown_item(result: dict[str, Any], item_name: str) -> dict[str, Any]:
    for item in result.get("matchBreakdown", []):
        if item.get("itemName") == item_name:
            return item
    item = {
        "itemName": item_name,
        "score": 0,
        "weight": DEFAULT_MATCH_WEIGHTS[item_name],
        "requirementChecks": [],
        "summary": "",
        "confidenceImpact": "lower",
    }
    result.setdefault("matchBreakdown", []).append(item)
    return item


def safe_parse_json(raw_text: str, language: str = "zh") -> dict[str, Any]:
    cleaned = re.sub(r"```(?:json)?", "", raw_text or "", flags=re.I).replace("```", "").strip()
    candidates = []
    balanced = extract_balanced_json_object(cleaned)
    if balanced:
        candidates.append(balanced)
    match = re.search(r"\{[\s\S]*\}", cleaned)
    if match:
        candidates.append(match.group(0))
    candidates.append(cleaned)

    for candidate in candidates:
        repaired = re.sub(r",\s*([}\]])", r"\1", candidate.strip())
        try:
            parsed = json.loads(repaired)
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError:
            continue
    raise ValueError(translate(language, "json_parse_error"))


def extract_balanced_json_object(text: str) -> str:
    start = text.find("{")
    if start < 0:
        return ""
    depth = 0
    in_string = False
    escape = False
    for index in range(start, len(text)):
        char = text[index]
        if escape:
            escape = False
            continue
        if char == "\\":
            escape = True
            continue
        if char == '"':
            in_string = not in_string
            continue
        if in_string:
            continue
        if char == "{":
            depth += 1
        elif char == "}":
            depth -= 1
            if depth == 0:
                return text[start:index + 1]
    return ""


def looks_like_jd_text(text: str) -> bool:
    normalized = clean_text(text)
    if len(normalized) < 120:
        return False
    keywords = [
        "requirements", "responsibilities", "qualifications", "about the job",
        "what you", "experience", "skills", "aufgaben", "anforderungen", "profil",
    ]
    return any(keyword in normalized.lower() for keyword in keywords)


def clean_text(value: str) -> str:
    return re.sub(r"\s+", " ", value or "").strip()


def clean_inline_text(value: str) -> str:
    return clean_text(value).split("\n")[0].strip()


def first_card_text(card, selectors: list[str]) -> str:
    for selector in selectors:
        try:
            element = card.find_element("css selector", selector)
            text = element.get_attribute("aria-label") or element.text
            if text:
                return text
        except (NoSuchElementException, WebDriverException):
            continue
    return ""


def extract_pattern_evidence(text: str, pattern: str) -> str:
    match = re.search(pattern, text or "", re.I)
    if not match:
        return ""
    start = max(0, match.start() - 60)
    end = min(len(text), match.end() + 60)
    return clean_text(text[start:end])


def prefer_detected_country(existing: Any, detected: str) -> str:
    if detected in {"Germany", "Switzerland"}:
        return detected
    return normalize_enum(existing, VALID_COUNTRIES, detected or "Unknown")


def known_value(value: Any) -> str:
    text = str(value or "").strip()
    if not text or text.lower() in {"unknown", "undefined", "null", "n/a", "na", "未明确", "未知"}:
        return ""
    return text


def clamp_score(value: Any) -> int:
    try:
        return int(round(max(0, min(100, float(value)))))
    except (TypeError, ValueError):
        return 0


def normalize_enum(value: Any, allowed: set[str], fallback: str) -> str:
    text = str(value or "").strip()
    return text if text in allowed else fallback


def infer_severity(status: str) -> str:
    return {
        "met": "none",
        "partially_met": "low",
        "not_met": "medium",
        "unknown": "low",
    }.get(status, "low")


def infer_impact(status: str) -> str:
    return {
        "met": "positive",
        "partially_met": "minor_gap",
        "not_met": "major_gap",
        "unknown": "neutral",
    }.get(status, "neutral")


def as_list(value: Any) -> list[str]:
    if isinstance(value, list):
        return [str(item).strip() for item in value if str(item).strip()]
    if value is None:
        return []
    text = str(value).strip()
    return [text] if text else []


def dedupe_strings(values: list[Any]) -> list[str]:
    seen = set()
    result = []
    for value in values:
        text = str(value or "").strip()
        if text and text not in seen:
            seen.add(text)
            result.append(text)
    return result


def add_unique(values: list[str], value: str):
    if value and value not in values:
        values.append(value)


def join_list(values: Any) -> str:
    return "；".join(as_list(values))


def first_or_empty(values: Any) -> str:
    items = as_list(values)
    return items[0] if items else ""


def format_requirement_checks(checks: list[dict[str, Any]]) -> str:
    formatted = []
    for check in checks[:8]:
        formatted.append(
            f"[{check.get('requirementType')}/{check.get('status')}/{check.get('severity')}] "
            f"{check.get('requirement')} -> {check.get('evidence')}"
        )
    return "；".join(formatted)


def extract_category_gaps(analysis: dict[str, Any], category: str) -> list[str]:
    gaps = []
    for item in analysis.get("matchBreakdown", []):
        for check in item.get("requirementChecks", []):
            if check.get("category") == category and check.get("status") in {"not_met", "partially_met", "unknown"}:
                gaps.append(check.get("requirement", ""))
    return dedupe_strings(gaps)


def truncate_text(text: str, limit: int) -> str:
    normalized = clean_text(text)
    if len(normalized) <= limit:
        return normalized
    head = normalized[: int(limit * 0.7)]
    tail = normalized[-int(limit * 0.3):]
    return f"{head}\n...\n{tail}"


def is_retryable_error(exc: Exception) -> bool:
    message = str(exc).lower()
    return any(token in message for token in ["503", "unavailable", "resource_exhausted", "rate limit", "timeout"])


def load_search_urls(config: dict[str, Any], cli_urls: list[str] | None) -> list[str]:
    if cli_urls:
        return cli_urls
    configured = config.get("search_urls") or config.get("target_urls")
    if isinstance(configured, list) and configured:
        return configured
    return ["https://www.linkedin.com/jobs/collections/top-applicant/"]


def print_extension_mode_info(language: str = "zh"):
    language = normalize_language(language)
    root = Path(__file__).resolve().parent
    extension_dir = root / "extension"
    dist_dir = extension_dir / "dist"
    if language == "en":
        print("Extension mode")
        print("=" * 50)
        print(f"Source directory: {extension_dir}")
        print(f"Load directory: {dist_dir}")
        print("Build command: cd extension && npm run build")
        print("Edge loading: edge://extensions -> Developer mode -> Load unpacked -> select extension/dist")
        print("Python CSV mode: python job_search.py --mode python --search-url '<LinkedIn URL>'")
        return
    print("插件模式说明")
    print("=" * 50)
    print(f"源码目录: {extension_dir}")
    print(f"加载目录: {dist_dir}")
    print("构建命令: cd extension && npm run build")
    print("Edge 加载: edge://extensions -> 开发人员模式 -> 加载解压缩的扩展 -> 选择 extension/dist")
    print("Python 直抓 CSV 模式: python job_search.py --mode python --search-url '<LinkedIn URL>'")


def default_config_path() -> Path:
    root = Path(__file__).resolve().parent
    local_config = root / "config.local.json"
    return local_config if local_config.exists() else root / "config.json"


def parse_args():
    parser = argparse.ArgumentParser(description="Job Search 双模式入口：Python CSV 抓取分析 / Edge 插件模式")
    parser.add_argument("--mode", choices=["python", "extension"], default=None, help="运行模式")
    parser.add_argument("--language", choices=["zh", "en"], default=None, help="Python 模式输出语言 / Python output language")
    parser.add_argument("--config", default=None, help="配置文件路径；默认优先读取 config.local.json，否则读取 config.json")
    parser.add_argument("--search-url", action="append", default=None, help="LinkedIn 搜索页 URL，可重复传入")
    parser.add_argument("--url", action="append", default=None, help="LinkedIn 单个岗位 URL，可重复传入")
    parser.add_argument("--limit", type=int, default=None, help="本次最多分析多少个岗位")
    return parser.parse_args()


def main():
    args = parse_args()
    config_path = Path(args.config) if args.config else default_config_path()
    config = {}
    if config_path.exists():
        with config_path.open("r", encoding="utf-8") as f:
            config = json.load(f)

    mode = args.mode or config.get("app_mode") or "python"
    language = normalize_language(args.language or config.get("language", "zh"))
    if mode == "extension":
        print_extension_mode_info(language)
        return

    pipeline = LinkedInAutomationPipeline(config_path=str(config_path), language=language)
    if args.limit is not None:
        pipeline.config.setdefault("search_settings", {})["max_jobs"] = args.limit
    if args.url:
        pipeline.wait_for_manual_login()
        pipeline.process_jobs(args.url)
    else:
        pipeline.run_batch_analysis(load_search_urls(config, args.search_url))


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\n[Exit] 用户中断。")
        sys.exit(130)
