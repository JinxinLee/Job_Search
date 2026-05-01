const Actions = Object.freeze({
  JD_EXTRACTED: 'JD_EXTRACTED',
  JD_EXTRACT_FAILED: 'JD_EXTRACT_FAILED',
  GET_JOB_LIST: 'GET_JOB_LIST',
  FOCUS_JOB: 'FOCUS_JOB',
  INJECT_SCORE: 'INJECT_SCORE',
  REFRESH_SCORES: 'REFRESH_SCORES',
  GET_JD_DATA: 'GET_JD_DATA',
  GET_CACHED_SCORES: 'GET_CACHED_SCORES',
  JD_DATA: 'JD_DATA',
});

const CONTENT_SCRIPT_READY_KEY = '__jobSearchMatchContentReady__';

let _contentLang = 'zh';
function loadContentLang() {
  try {
    chrome.storage.local.get('uiLang', (result) => {
      setContentLang(result?.uiLang);
    });
  } catch { /* storage may not be available */ }
}

function setContentLang(lang) {
  _contentLang = lang === 'en' ? 'en' : 'zh';
}

function setupLanguageListener() {
  try {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local' || !changes.uiLang) {
        return;
      }
      setContentLang(changes.uiLang.newValue);
      refreshExistingScoreBadges();
    });
  } catch { /* storage listener may not be available */ }
}

const LIST_ITEM_SELECTORS = [
  '.job-card-container',
  '.job-card-list',
  '.jobs-search-results__list-item',
  'li[data-occludable-job-id]',
  'li[data-job-id]',
  '.scaffold-layout__list-item',
  '[data-view-name="job-card"]',
];
const LIST_ITEM_SELECTOR = LIST_ITEM_SELECTORS.join(', ');

const JD_SELECTORS = [
  '.jobs-description__content .jobs-box__html-content',
  '#job-details',
  '[data-test-job-description]',
  '[data-testid="job-description"]',
  '.jobs-description-content__text',
  '.jobs-description-content__text--stretch',
  '.jobs-description-content',
  '.show-more-less-html__markup',
  '.jobs-description__container',
  '.jobs-description-details__text',
  '.jobs-box__html-content',
  '.jobs-description__content',
  '.jobs-unified-description__content',
  '.jobs-description',
  'article.jobs-description',
  '[class*="jobs-description"]',
  '[class*="job-details"]',
];

const TITLE_SELECTORS = [
  '.jobs-unified-top-card__job-title',
  '.job-details-jobs-unified-top-card__job-title h1',
  '.job-details-jobs-unified-top-card__job-title',
  '.jobs-details__main-content h1',
  '[data-test-job-title]',
  '.top-card-layout__title',
  'h1.t-24',
  'h1',
];

const COMPANY_SELECTORS = [
  '.jobs-unified-top-card__company-name a',
  '.jobs-unified-top-card__company-name',
  '.job-details-jobs-unified-top-card__company-name a',
  '.job-details-jobs-unified-top-card__company-name',
  '.job-details-jobs-unified-top-card__primary-description a',
  '.jobs-details__main-content a[href*="/company/"]',
  'a[href*="/company/"]',
  '.topcard__org-name-link',
];

const LOCATION_SELECTORS = [
  '.jobs-unified-top-card__bullet',
  '.job-details-jobs-unified-top-card__bullet',
  '.jobs-unified-top-card__subtitle-primary-grouping .t-black--light',
  '.job-details-jobs-unified-top-card__primary-description-container .tvm__text',
  '.jobs-unified-top-card__primary-description-without-tagline',
  '.job-details-jobs-unified-top-card__primary-description-container',
  '.topcard__flavor--bullet',
];

const PRIMARY_DESCRIPTION_SELECTORS = [
  '.job-details-jobs-unified-top-card__primary-description-container',
  '.job-details-jobs-unified-top-card__primary-description',
  '.jobs-unified-top-card__primary-description-container',
  '.jobs-unified-top-card__primary-description-without-tagline',
  '.topcard__flavor-row',
];

const DETAIL_AREA_SELECTOR = '.jobs-details__main-content, .jobs-unified-top-card__primary-description-container, .jobs-unified-top-card__content--two-pane, .job-details-jobs-unified-top-card__container, .jobs-unified-top-card, .top-card-layout, main';
const SELECTED_CARD_SELECTORS = [
  ...LIST_ITEM_SELECTORS.map(selector => `${selector}[aria-current="true"]`),
  '.jobs-search-results__list-item--active',
  '.job-card-container--clickable[aria-pressed="true"]',
];

let lastExtractJobId = null;
let lastKnownUrl = window.location.href;
const seenJobs = new Map();

function bootstrap() {
  loadContentLang();
  setupLanguageListener();
  injectBadgeStyles();
  setupMessageListener();
  setupObservers();
  scheduleVisibleScoresRefresh();
  scheduleCurrentJobSync();
}

function extractFirst(selectors, context = document) {
  for (const selector of selectors) {
    try {
      const element = context.querySelector(selector);
      const text = element?.innerText?.trim();
      if (text) {
        return text;
      }
    } catch {
      // LinkedIn frequently changes experiments; ignore invalid selectors.
    }
  }
  return '';
}

async function expandDescriptionIfNeeded() {
  const buttons = [...document.querySelectorAll('button, [role="button"]')];
  const expandButton = buttons.find(button => {
    const text = cleanInlineText(button.innerText || button.textContent || button.getAttribute('aria-label') || '').toLowerCase();
    return /show more|see more|mehr anzeigen|更多|展开|显示更多/.test(text);
  });

  if (expandButton) {
    expandButton.click();
    await delay(250);
  }
}

function extractJDText() {
  for (const selector of JD_SELECTORS) {
    const element = document.querySelector(selector);
    const text = cleanBlockText(element?.innerText || element?.textContent || '');
    if (looksLikeJDText(text)) {
      return { text, confidence: 'high', selector };
    }
  }

  const candidates = [
    ...document.querySelectorAll('main, .job-view-layout, .jobs-search__job-details, .scaffold-layout__detail, [class*="jobs-search__job-details"], [class*="job-view"]'),
  ]
    .map(element => cleanBlockText(element.innerText || element.textContent || ''))
    .filter(text => text.length > 150)
    .sort((a, b) => b.length - a.length);

  if (candidates[0]) {
    return {
      text: candidates[0],
      confidence: looksLikeJDText(candidates[0]) ? 'medium' : 'low',
      selector: 'largest_job_container',
    };
  }

  return { text: '', confidence: 'failed', selector: null };
}

function getCurrentJobId() {
  const url = new URL(window.location.href);
  const queryJobId = url.searchParams.get('currentJobId');
  if (queryJobId) {
    return queryJobId;
  }

  const pathMatch = url.pathname.match(/\/jobs\/view\/(\d+)/);
  if (pathMatch) {
    return pathMatch[1];
  }

  for (const selector of SELECTED_CARD_SELECTORS) {
    const selectedCard = document.querySelector(selector);
    if (selectedCard) {
      return getJobIdFromCard(selectedCard);
    }
  }

  return null;
}

async function extractJobData() {
  await expandDescriptionIfNeeded();
  const jd = extractJDText();
  const detailsContainer = document.querySelector(DETAIL_AREA_SELECTOR);
  const company = extractCompany(detailsContainer || document);
  const location = extractLocation(detailsContainer || document, company);

  return {
    jobId: getCurrentJobId(),
    title: extractFirst(TITLE_SELECTORS, detailsContainer || document) || inferTitleFromDocument(),
    company,
    location,
    description: jd.text,
    extractionConfidence: jd.confidence,
    url: window.location.href,
    timestamp: new Date().toISOString(),
  };
}

function extractCompany(context) {
  const directCompany = extractFirst(COMPANY_SELECTORS, context);
  if (directCompany) {
    return directCompany;
  }

  const segments = getPrimaryDescriptionSegments(context);
  return segments[0] || '';
}

function extractLocation(context, company = '') {
  const directLocation = extractFirst(LOCATION_SELECTORS, context);
  if (looksLikeLocation(directLocation)) {
    return cleanInlineText(directLocation);
  }

  const segments = getPrimaryDescriptionSegments(context);
  const normalizedCompany = normalizeInlineText(company);
  for (const segment of segments) {
    const cleaned = cleanInlineText(segment);
    if (!cleaned || (normalizedCompany && normalizeInlineText(cleaned) === normalizedCompany)) {
      continue;
    }
    if (looksLikeLocation(cleaned)) {
      return cleaned;
    }
  }

  return '';
}

function getPrimaryDescriptionSegments(context) {
  const combined = extractFirst(PRIMARY_DESCRIPTION_SELECTORS, context);
  if (!combined) {
    return [];
  }

  return combined
    .split(/\n|·|\||•/)
    .map(part => cleanInlineText(part))
    .filter(Boolean);
}

function cleanInlineText(value) {
  return (value || '').replace(/\s+/g, ' ').trim();
}

function cleanBlockText(value) {
  return (value || '')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function looksLikeJDText(text) {
  if (!text || text.length < 120) {
    return false;
  }
  return /\b(about the job|job description|responsibilities|requirements|qualifications|your profile|what you bring|aufgaben|anforderungen|qualifikation|profil|über die stelle|stellenbeschreibung)\b/i.test(text)
    || text.length > 500;
}

function normalizeInlineText(value) {
  return cleanInlineText(value).toLowerCase();
}

function looksLikeLocation(value) {
  const text = normalizeInlineText(value);
  if (!text) {
    return false;
  }
  if (/\b(applicants?|clicked apply|week|weeks|day|days|month|months|hour|hours|ago|promoted|reposted)\b/.test(text)) {
    return false;
  }
  if (/\b(remote|hybrid|on-site|onsite)\b/.test(text)) {
    return true;
  }
  if (text.includes(',')) {
    return true;
  }
  return /\b(germany|deutschland|switzerland|schweiz|berlin|munich|münchen|hamburg|frankfurt|zurich|zürich|basel|geneva|genf|bern|stuttgart|cologne|köln)\b/.test(text);
}

function getJobIdFromCard(card) {
  const directId = card.getAttribute('data-occludable-job-id')
    || card.getAttribute('data-job-id')
    || card.dataset.jobId;

  if (directId) {
    return directId;
  }

  const link = card.querySelector('a[href*="/jobs/view/"], a[href*="currentJobId="]');
  if (!link) {
    return null;
  }

  return getJobIdFromLink(link);
}

function getJobIdFromLink(link) {
  const href = link?.getAttribute?.('href') || '';
  if (!href) {
    return null;
  }
  const viewMatch = href.match(/\/jobs\/view\/(\d+)/);
  if (viewMatch) {
    return viewMatch[1];
  }
  try {
    const hrefUrl = new URL(href, window.location.origin);
    return hrefUrl.searchParams.get('currentJobId');
  } catch {
    return null;
  }
}

function getJobUrlFromCard(card, jobId = '') {
  const link = card.querySelector(`a[href*="/jobs/view/${jobId}"], a[href*="currentJobId=${jobId}"]`)
    || card.querySelector('a[href*="/jobs/view/"], a[href*="currentJobId="]');
  if (!link) {
    return '';
  }

  try {
    return new URL(link.getAttribute('href') || '', window.location.origin).href;
  } catch {
    return link.href || '';
  }
}

function getCardTitle(card) {
  const titleElement = card.querySelector('.job-card-list__title, .job-card-container__title, [class*="job-card-list__title"], [class*="job-card-container__title"], a[href*="/jobs/view/"], a[href*="currentJobId="], strong, h3');
  const title = titleElement?.getAttribute?.('aria-label')
    || titleElement?.innerText
    || titleElement?.textContent
    || '';
  return cleanInlineText(title).split('\n')[0] || (_contentLang === 'en' ? 'Unknown Job' : '未知岗位');
}

function getCardCompany(card) {
  const companyElement = card.querySelector('.job-card-container__company-name, [class*="company-name"], .artdeco-entity-lockup__subtitle, .job-card-container__primary-description, [class*="primary-description"]');
  return cleanInlineText(companyElement?.innerText || companyElement?.textContent || '').split('\n')[0] || (_contentLang === 'en' ? 'Unknown Company' : '未知公司');
}

function getCardLocation(card) {
  const element = card.querySelector('.job-card-container__metadata-item, [class*="metadata-item"], .artdeco-entity-lockup__caption, .job-card-container__metadata-wrapper, [class*="metadata-wrapper"]');
  return cleanInlineText(element?.innerText || element?.textContent || '').split('\n')[0] || '';
}

function collectJobsFromDOM() {
  const cards = new Set([...document.querySelectorAll(LIST_ITEM_SELECTOR)]);
  document.querySelectorAll('a[href*="/jobs/view/"], a[href*="currentJobId="]').forEach(link => {
    const card = link.closest(LIST_ITEM_SELECTOR)
      || link.closest('li')
      || link.closest('[data-job-id]')
      || link.parentElement;
    if (card) {
      cards.add(card);
    }
  });

  cards.forEach(card => {
    const jobId = getJobIdFromCard(card);
    if (!jobId) {
      return;
    }

    const existing = seenJobs.get(jobId) || {};
    seenJobs.set(jobId, {
      ...existing,
      jobId,
      title: firstUseful(existing.title, getCardTitle(card), _contentLang === 'en' ? 'Unknown Job' : '未知岗位'),
      company: firstUseful(existing.company, getCardCompany(card), _contentLang === 'en' ? 'Unknown Company' : '未知公司'),
      location: firstUseful(existing.location, getCardLocation(card), ''),
      url: existing.url || getJobUrlFromCard(card, jobId),
    });
  });

  return [...seenJobs.values()];
}

function firstUseful(...values) {
  for (const value of values) {
    const text = cleanInlineText(value);
    if (text && text !== '未知岗位' && text !== '未知公司' && text !== 'Unknown Job' && text !== 'Unknown Company') {
      return text;
    }
  }
  return cleanInlineText(values.at(-1) || '');
}

function getJobsList() {
  return collectJobsFromDOM();
}

async function loadFullJobsList() {
  const scrollContainer = findJobsScrollContainer();
  collectJobsFromDOM();

  if (!scrollContainer) {
    window.scrollTo({ top: document.body.scrollHeight, behavior: 'auto' });
    await delay(350);
    collectJobsFromDOM();
    return getJobsList();
  }

  let stableRounds = 0;
  let lastCount = seenJobs.size;

  scrollContainer.scrollTo({ top: 0, behavior: 'auto' });
  await delay(250);
  collectJobsFromDOM();

  for (let i = 0; i < 18; i += 1) {
    scrollContainer.scrollTop = scrollContainer.scrollHeight;
    scrollContainer.dispatchEvent(new Event('scroll', { bubbles: true }));
    await delay(550);
    collectJobsFromDOM();

    if (seenJobs.size === lastCount) {
      stableRounds += 1;
    } else {
      stableRounds = 0;
      lastCount = seenJobs.size;
    }

    if (stableRounds >= 3) {
      break;
    }
  }

  return getJobsList();
}

function findJobsScrollContainer() {
  const candidates = [
    '.jobs-search-results-list',
    '.jobs-search-results__list',
    '.scaffold-layout__list',
    '.jobs-search-results-list__subtitle',
    '[aria-label*="Jobs"]',
    '[aria-label*="jobs"]',
    '[class*="jobs-search-results"]',
    '[class*="scaffold-layout__list"]',
  ]
    .flatMap(selector => [...document.querySelectorAll(selector)])
    .filter(Boolean);

  const withCards = candidates
    .map(element => findScrollableAncestor(element))
    .filter(Boolean)
    .filter((element, index, array) => array.indexOf(element) === index)
    .filter(element => element.querySelector?.(LIST_ITEM_SELECTOR) || element.querySelector?.('a[href*="/jobs/view/"], a[href*="currentJobId="]'));

  if (withCards[0]) {
    return withCards[0];
  }

  const all = [...document.querySelectorAll('div, ul, section, main')];
  return all
    .filter(element => element.scrollHeight > element.clientHeight + 120)
    .filter(element => element.querySelector?.(LIST_ITEM_SELECTOR) || element.querySelector?.('a[href*="/jobs/view/"], a[href*="currentJobId="]'))
    .sort((a, b) => (b.scrollHeight - b.clientHeight) - (a.scrollHeight - a.clientHeight))[0]
    || null;
}

function findScrollableAncestor(element) {
  let node = element;
  while (node && node !== document.body) {
    const style = window.getComputedStyle(node);
    const canScroll = /(auto|scroll)/.test(`${style.overflowY} ${style.overflow}`);
    if ((canScroll || node.scrollHeight > node.clientHeight + 80) && node.scrollHeight > node.clientHeight) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
}

function focusJob(jobId) {
  const cards = [...document.querySelectorAll(LIST_ITEM_SELECTOR)];
  for (const card of cards) {
    if (getJobIdFromCard(card) !== jobId) {
      continue;
    }

    const clickable = card.querySelector(`a[href*="/jobs/view/${jobId}"], a[href*="currentJobId=${jobId}"]`)
      || card.querySelector('a')
      || card;

    clickable.scrollIntoView({ behavior: 'smooth', block: 'center' });
    window.setTimeout(() => clickable.click(), 60);
    return true;
  }

  const cached = seenJobs.get(jobId);
  if (cached?.url) {
    window.location.assign(cached.url);
    return true;
  }

  return false;
}

function injectScoreBadge(jobId, score) {
  const cards = [...document.querySelectorAll(LIST_ITEM_SELECTOR)];
  for (const card of cards) {
    if (getJobIdFromCard(card) !== jobId) {
      continue;
    }

    const anchor = card.querySelector('.job-card-container__primary-description, .job-card-container__metadata-wrapper, .artdeco-entity-lockup__subtitle')
      || card.querySelector('.job-card-list__title')?.parentElement
      || card;

    let badge = card.querySelector('.job-search-match-badge');
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'job-search-match-badge';
      anchor.appendChild(badge);
    }

    badge.dataset.jobId = jobId;
    badge.dataset.score = String(score);
    badge.style.background = getBadgeColor(score);
    badge.textContent = formatListBadgeText(score);
    badge.title = formatBadgeTitle(score);
    return true;
  }
  return false;
}

function injectDetailBadge(jobId, score) {
  if (!jobId || getCurrentJobId() !== jobId) {
    return false;
  }

  const container = document.querySelector(DETAIL_AREA_SELECTOR);
  if (!container) {
    return false;
  }

  let badge = document.querySelector('.job-search-match-detail-badge');
  if (!badge) {
    badge = document.createElement('span');
    badge.className = 'job-search-match-detail-badge';
    container.appendChild(badge);
  }

  badge.dataset.jobId = jobId;
  badge.dataset.score = String(score);
  badge.style.background = getBadgeColor(score);
  badge.textContent = formatDetailBadgeText(score);
  badge.title = formatBadgeTitle(score);
  return true;
}

function refreshExistingScoreBadges() {
  document.querySelectorAll('.job-search-match-badge, .job-search-match-detail-badge').forEach(badge => {
    const score = Number(badge.dataset.score);
    if (!Number.isFinite(score)) {
      return;
    }
    badge.textContent = badge.classList.contains('job-search-match-detail-badge')
      ? formatDetailBadgeText(score)
      : formatListBadgeText(score);
    badge.title = formatBadgeTitle(score);
  });
}

function formatListBadgeText(score) {
  return _contentLang === 'en' ? `${Math.round(score)}% Match` : `${Math.round(score)}% 匹配`;
}

function formatDetailBadgeText(score) {
  return _contentLang === 'en' ? `${Math.round(score)}% Resume Match` : `${Math.round(score)}% 简历匹配`;
}

function formatBadgeTitle(score) {
  return _contentLang === 'en' ? `Resume match score: ${Math.round(score)}%` : `当前简历匹配分: ${Math.round(score)}%`;
}

function getBadgeColor(score) {
  if (score >= 80) {
    return '#0f766e';
  }
  if (score >= 60) {
    return '#2563eb';
  }
  if (score >= 40) {
    return '#b45309';
  }
  return '#b91c1c';
}

function injectBadgeStyles() {
  if (document.getElementById('job-search-match-badge-style')) {
    return;
  }

  const style = document.createElement('style');
  style.id = 'job-search-match-badge-style';
  style.textContent = `
    .job-search-match-badge,
    .job-search-match-detail-badge {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-height: 20px;
      padding: 2px 8px;
      margin-left: 8px;
      border-radius: 999px;
      color: #fff;
      font-size: 12px;
      font-weight: 700;
      line-height: 1.2;
      white-space: nowrap;
      box-shadow: 0 2px 8px rgba(15, 23, 42, 0.15);
      vertical-align: middle;
    }

    .job-search-match-detail-badge {
      margin-top: 8px;
      margin-left: 0;
    }
  `;
  document.head.appendChild(style);
}

async function refreshVisibleScores() {
  const jobs = getJobsList();
  if (!jobs.length) {
    return;
  }

  try {
    const response = await sendRuntimeMessage(Actions.GET_CACHED_SCORES, { jobIds: jobs.map(job => job.jobId) });

    const entries = Array.isArray(response?.entries) ? response.entries : [];
    for (const entry of entries) {
      const score = entry?.summary?.score ?? entry?.data?.overallMatchPercent;
      if (typeof score === 'number') {
        injectScoreBadge(entry.jobId, score);
      }
    }
  } catch {
    // The side panel or worker may not be ready.
  }
}

async function syncCurrentJob(jobId) {
  const data = await extractJobData();
  if (!data.jobId && jobId) {
    data.jobId = jobId;
  }

  if (!data.description) {
    sendRuntimeMessage(Actions.JD_EXTRACT_FAILED, { jobId, error: _contentLang === 'en' ? 'Failed to extract JD.' : '没有抽取到 JD。' }).catch(() => {});
    return;
  }

  lastExtractJobId = data.jobId;
  sendRuntimeMessage(Actions.JD_EXTRACTED, data).catch(() => {});
}

function sendRuntimeMessage(type, payload) {
  return new Promise((resolve, reject) => {
    try {
      chrome.runtime.sendMessage({ type, payload }, response => {
        const runtimeError = chrome.runtime.lastError;
        if (runtimeError) {
          reject(new Error(runtimeError.message));
          return;
        }
        resolve(response);
      });
    } catch (error) {
      reject(error);
    }
  });
}

function setupObservers() {
  const observer = new MutationObserver(() => {
    scheduleCurrentJobSync();
    debouncedRefreshScores();
  });
  observer.observe(document.body, { childList: true, subtree: true });

  window.addEventListener('popstate', () => {
    lastKnownUrl = window.location.href;
    lastExtractJobId = null;
    scheduleCurrentJobSync();
    scheduleVisibleScoresRefresh();
  });

  window.setInterval(() => {
    if (window.location.href !== lastKnownUrl) {
      lastKnownUrl = window.location.href;
      lastExtractJobId = null;
      scheduleCurrentJobSync();
      scheduleVisibleScoresRefresh();
    }
  }, 800);
}

function setupMessageListener() {
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg?.type) {
      return undefined;
    }

    switch (msg.type) {
      case Actions.GET_JD_DATA:
        extractJobData()
          .then(payload => sendResponse({ type: Actions.JD_DATA, payload }))
          .catch(error => sendResponse({ type: Actions.JD_DATA, payload: null, error: error.message }));
        return true;

      case Actions.GET_JOB_LIST:
        loadFullJobsList()
          .then(jobs => sendResponse({ jobs, activeJobId: getCurrentJobId() }))
          .catch(error => sendResponse({ jobs: getJobsList(), activeJobId: getCurrentJobId(), error: error.message }));
        return true;

      case Actions.FOCUS_JOB:
        if (msg.payload?.url && msg.payload?.jobId && !seenJobs.has(msg.payload.jobId)) {
          seenJobs.set(msg.payload.jobId, {
            jobId: msg.payload.jobId,
            title: msg.payload.title || '',
            company: msg.payload.company || '',
            location: msg.payload.location || '',
            url: msg.payload.url,
          });
        }
        sendResponse({ success: focusJob(msg.payload?.jobId) });
        return true;

      case Actions.INJECT_SCORE:
        injectScoreBadge(msg.payload?.jobId, msg.payload?.score);
        injectDetailBadge(msg.payload?.jobId, msg.payload?.score);
        sendResponse({ success: true });
        return true;

      case Actions.REFRESH_SCORES:
        scheduleVisibleScoresRefresh();
        sendResponse({ success: true });
        return true;

      default:
        return undefined;
    }
  });
}

function debounce(fn, delay) {
  let timer = null;
  return (...args) => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => fn(...args), delay);
  };
}

function inferTitleFromDocument() {
  const rawTitle = document.title || '';
  return cleanInlineText(rawTitle.split('|')[0] || rawTitle);
}

function delay(ms) {
  return new Promise(resolve => window.setTimeout(resolve, ms));
}

const debouncedRefreshScores = debounce(() => {
  refreshVisibleScores().catch(() => {});
}, 500);

const debouncedSyncCurrentJob = debounce(() => {
  const currentJobId = getCurrentJobId();
  if (!currentJobId || currentJobId === lastExtractJobId) {
    return;
  }
  syncCurrentJob(currentJobId).catch(() => {});
}, 350);

function scheduleCurrentJobSync() {
  debouncedSyncCurrentJob();
}

function scheduleVisibleScoresRefresh() {
  debouncedRefreshScores();
}

if (!window[CONTENT_SCRIPT_READY_KEY]) {
  window[CONTENT_SCRIPT_READY_KEY] = true;
  bootstrap();
}
