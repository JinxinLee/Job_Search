import {
  Actions,
  DEFAULT_MODEL_CONFIG,
  ItemNames,
  PRESET_WEIGHT_PROFILES,
  PROVIDERS,
} from '../shared/constants.js';
import { getPromptTuningInstructions } from '../prompts/prompt-templates.js';
import { t, getLang, saveLang, loadLang, applyI18nToDOM } from '../shared/i18n.js';
import * as mammoth from 'mammoth';
import * as pdfjsLib from 'pdfjs-dist/build/pdf.mjs';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];

const els = {
  tabButtons: $$('.tab-btn'),
  tabPanels: $$('.tab-panel'),
  jdStatus: $('#jd-status'),
  jdInfo: $('#jd-info'),
  refreshContextBtn: $('#refresh-context-btn'),
  reanalyzeBtn: $('#reanalyze-btn'),
  resumeInput: $('#resume-input'),
  dropzone: $('#dropzone'),
  fileInfo: $('#file-info'),
  fileName: $('#file-name'),
  fileRemove: $('#file-remove'),
  resumeStatus: $('#resume-status'),
  jobListCard: $('#job-list-card'),
  jobListCount: $('#job-list-count'),
  jobList: $('#job-list'),
  batchCount: $('#batch-count'),
  batchAnalyzeBtn: $('#batch-analyze-btn'),
  manualRawInput: $('#manual-raw-input'),
  manualDetectBtn: $('#manual-detect-btn'),
  manualDetectAiBtn: $('#manual-detect-ai-btn'),
  manualClearBtn: $('#manual-clear-btn'),
  manualTitle: $('#manual-title'),
  manualCompany: $('#manual-company'),
  manualLocation: $('#manual-location'),
  manualSourceUrl: $('#manual-source-url'),
  manualDescription: $('#manual-description'),
  manualAnalyzeBtn: $('#manual-analyze-btn'),
  libraryRefreshBtn: $('#library-refresh-btn'),
  librarySegments: $$('[data-library-mode]'),
  libraryList: $('#library-list'),
  analyzeBtn: $('#analyze-btn'),
  progressContainer: $('#progress-container'),
  progressFill: $('#progress-fill'),
  progressText: $('#progress-text'),
  resultsContainer: $('#results-container'),
  scoreValue: $('#score-value'),
  resultTitle: $('#result-title'),
  resultContext: $('#result-context'),
  savePositionBtn: $('#save-position-btn'),
  breakdownList: $('#breakdown-list'),
  strengthsList: $('#strengths-list'),
  gapsList: $('#gaps-list'),
  metadataContent: $('#metadata-content'),
  settingProvider: $('#setting-provider'),
  settingBaseurl: $('#setting-baseurl'),
  settingApikey: $('#setting-apikey'),
  settingModel: $('#setting-model'),
  settingModelList: $('#setting-model-list'),
  testConnectionBtn: $('#test-connection-btn'),
  addModelBtn: $('#add-model-btn'),
  testConnectionHint: $('#test-connection-hint'),
  settingAnalysisPreset: $('#setting-analysis-preset'),
  settingModePromptPreview: $('#setting-mode-prompt-preview'),
  settingAdditionalInstructions: $('#setting-additional-instructions'),
  settingUseCustomWeights: $('#setting-use-custom-weights'),
  settingCustomPrompt: $('#setting-custom-prompt'),
  weightHardRequirements: $('#weight-hard-requirements'),
  weightCoreSkills: $('#weight-core-skills'),
  weightDomainProduct: $('#weight-domain-product'),
  weightSeniorityYears: $('#weight-seniority-years'),
  weightSoftRequirements: $('#weight-soft-requirements'),
  weightLangLocation: $('#weight-lang-location'),
  weightEducation: $('#weight-education'),
  settingWeightTotal: $('#setting-weight-total'),
  resetWeightsBtn: $('#reset-weights-btn'),
  settingMaxtokens: $('#setting-maxtokens'),
  settingTemperature: $('#setting-temperature'),
  settingTimeout: $('#setting-timeout'),
  settingRetries: $('#setting-retries'),
  settingAutoanalyze: $('#setting-autoanalyze'),
  settingEnableDiagnostics: $('#setting-enable-diagnostics'),
  saveConfigBtn: $('#save-config-btn'),
  saveHint: $('#save-hint'),
  langToggleBtn: $('#lang-toggle-btn'),
};

const weightInputMap = {
  [ItemNames.HARD_REQUIREMENTS]: els.weightHardRequirements,
  [ItemNames.CORE_SKILLS]: els.weightCoreSkills,
  [ItemNames.DOMAIN_AND_PRODUCT_FIT]: els.weightDomainProduct,
  [ItemNames.SENIORITY_AND_YEARS]: els.weightSeniorityYears,
  [ItemNames.SOFT_REQUIREMENTS]: els.weightSoftRequirements,
  [ItemNames.LANGUAGE_AND_LOCATION]: els.weightLangLocation,
  [ItemNames.EDUCATION_CERTIFICATION]: els.weightEducation,
};

let currentJDData = null;
let currentListJobs = [];
let currentResume = null;
let currentConfig = { ...DEFAULT_MODEL_CONFIG };
let currentLibrary = { history: [], savedPositions: [], manualJobs: [] };
let currentResult = null;
let libraryMode = 'history';
let isBusy = false;

document.addEventListener('DOMContentLoaded', init);

installBrowserCompatibilityPolyfills();

function installBrowserCompatibilityPolyfills() {
  if (typeof Promise.withResolvers !== 'function') {
    Promise.withResolvers = function withResolvers() {
      let resolve;
      let reject;
      const promise = new Promise((promiseResolve, promiseReject) => {
        resolve = promiseResolve;
        reject = promiseReject;
      });
      return { promise, resolve, reject };
    };
  }

  if (typeof Uint8Array.prototype.toHex !== 'function') {
    Object.defineProperty(Uint8Array.prototype, 'toHex', {
      value() {
        let hex = '';
        for (const byte of this) {
          hex += byte.toString(16).padStart(2, '0');
        }
        return hex;
      },
      configurable: true,
    });
  }
}

async function init() {
  await loadLang();
  applyI18nToDOM();
  bindUI();
  chrome.runtime.onMessage.addListener(message => {
    if (message?.type === Actions.ANALYSIS_PROGRESS) {
      updateProgress(message.payload || {});
    }
  });

  await loadConfigAndResume();
  await refreshContext();
  await loadLibrary();
  updateActionState();
}

function bindUI() {
  els.tabButtons.forEach(button => {
    button.addEventListener('click', () => switchTab(button.dataset.tab));
  });

  els.refreshContextBtn.addEventListener('click', refreshContext);
  els.analyzeBtn.addEventListener('click', () => analyzeCurrent(false));
  els.reanalyzeBtn.addEventListener('click', () => analyzeCurrent(true));
  els.batchAnalyzeBtn.addEventListener('click', analyzeBatch);
  els.libraryRefreshBtn.addEventListener('click', loadLibrary);
  els.savePositionBtn.addEventListener('click', toggleCurrentSaved);

  els.dropzone.addEventListener('click', () => els.resumeInput.click());
  els.resumeInput.addEventListener('change', () => {
    const file = els.resumeInput.files?.[0];
    if (file) {
      handleResumeFile(file);
    }
  });
  els.dropzone.addEventListener('dragover', event => {
    event.preventDefault();
    els.dropzone.classList.add('dragover');
  });
  els.dropzone.addEventListener('dragleave', () => els.dropzone.classList.remove('dragover'));
  els.dropzone.addEventListener('drop', event => {
    event.preventDefault();
    els.dropzone.classList.remove('dragover');
    const file = event.dataTransfer?.files?.[0];
    if (file) {
      handleResumeFile(file);
    }
  });
  els.fileRemove.addEventListener('click', clearResume);

  els.manualDetectBtn.addEventListener('click', () => detectManualJob('rule'));
  els.manualDetectAiBtn.addEventListener('click', () => detectManualJob('ai'));
  els.manualAnalyzeBtn.addEventListener('click', analyzeManualJob);
  els.manualClearBtn.addEventListener('click', clearManualForm);
  [els.manualTitle, els.manualDescription, els.manualRawInput].forEach(input => {
    input.addEventListener('input', updateActionState);
  });

  els.librarySegments.forEach(button => {
    button.addEventListener('click', () => {
      libraryMode = button.dataset.libraryMode || 'history';
      els.librarySegments.forEach(item => item.classList.toggle('active', item === button));
      renderLibrary();
    });
  });

  els.settingProvider.addEventListener('change', applyProviderDefaults);
  els.addModelBtn.addEventListener('click', addActiveModelToList);
  els.testConnectionBtn.addEventListener('click', testConnection);
  els.saveConfigBtn.addEventListener('click', saveConfig);
  els.settingAnalysisPreset.addEventListener('change', () => {
    resetWeightsToPreset();
    renderPromptPreview();
  });
  els.resetWeightsBtn.addEventListener('click', resetWeightsToPreset);
  Object.values(weightInputMap).forEach(input => input.addEventListener('input', updateWeightTotal));

  els.langToggleBtn.addEventListener('click', async () => {
    const next = getLang() === 'zh' ? 'en' : 'zh';
    await saveLang(next);
    applyI18nToDOM();
    renderJDInfo();
    renderJobList();
    renderResumeState();
    renderLibrary();
    updateWeightTotal();
    renderPromptPreview();
    if (currentResult) {
      renderResult(currentResult);
    }
  });
}

function switchTab(tabName) {
  els.tabButtons.forEach(button => button.classList.toggle('active', button.dataset.tab === tabName));
  els.tabPanels.forEach(panel => panel.classList.toggle('active', panel.id === `tab-${tabName}`));
}

async function loadConfigAndResume() {
  const response = await sendMessage(Actions.GET_CONFIG);
  if (!response?.ok) {
    showSaveHint(response?.error || t('config.readFailed'), 'bad');
    return;
  }
  currentConfig = response.config || { ...DEFAULT_MODEL_CONFIG };
  currentResume = response.resume || null;
  applyConfigToForm(currentConfig);
  renderResumeState();
}

async function refreshContext() {
  setStatus(els.jdStatus, t('jd.status.reading'), 'warn');
  const response = await sendMessage(Actions.GET_JD_DATA);
  if (!response?.ok) {
    setStatus(els.jdStatus, t('jd.status.failed'), 'bad');
    els.jdInfo.textContent = response?.error || t('analysis.noPage');
    return;
  }

  currentJDData = response.jdData || null;
  currentListJobs = Array.isArray(response.jobList) ? response.jobList : [];
  renderJDInfo();
  renderJobList();
  updateActionState();
}

function renderJDInfo() {
  if (!currentJDData?.description) {
    setStatus(els.jdStatus, t('jd.status.notDetected'), 'warn');
    els.jdInfo.textContent = t('jd.info.openPage');
    els.reanalyzeBtn.classList.add('hidden');
    return;
  }

  setStatus(els.jdStatus, t('jd.status.read'), 'good');
  els.jdInfo.innerHTML = `
    <strong>${escapeHtml(currentJDData.title || t('jd.info.unknownJob'))}</strong>
    <p>${escapeHtml([currentJDData.company, currentJDData.location].filter(Boolean).join(' · ') || t('jd.info.unknownCompanyLocation'))}</p>
    <p>${t('jd.info.jdChars', currentJDData.description.length.toLocaleString(), currentJDData.extractionConfidence || 'unknown')}</p>
  `;
  els.reanalyzeBtn.classList.remove('hidden');
}

function renderJobList() {
  const hasJobs = currentListJobs.length > 0;
  els.jobListCard.classList.toggle('hidden', !hasJobs);
  els.jobListCount.textContent = String(currentListJobs.length);
  els.jobList.innerHTML = hasJobs
    ? currentListJobs.slice(0, 30).map(job => `
        <div class="job-card">
          <strong>${escapeHtml(job.title || t('jd.info.unknownJob'))}</strong>
          <p>${escapeHtml([job.company, job.location].filter(Boolean).join(' · ') || t('jd.info.unknownCompanyLocation'))}</p>
        </div>
      `).join('')
    : '';
}

async function handleResumeFile(file) {
  try {
    setStatus(els.resumeStatus, t('resume.status.parsing'), 'warn');
    const text = (await extractResumeText(file)).trim();
    if (text.length < 80) {
      throw new Error(t('resume.error.tooShort'));
    }

    const response = await sendMessage(Actions.RESUME_UPLOADED, {
      text,
      fileName: file.name,
    });
    if (!response?.ok) {
      throw new Error(response?.error || t('resume.error.saveFailed'));
    }

    currentResume = response.resume;
    renderResumeState();
    await loadLibrary();
    updateActionState();
  } catch (error) {
    setStatus(els.resumeStatus, t('resume.status.failed'), 'bad');
    showSaveHint(t('resume.error.uploadFailed', error.message), 'bad');
  } finally {
    els.resumeInput.value = '';
  }
}

async function clearResume() {
  const response = await sendMessage(Actions.CLEAR_RESUME);
  if (!response?.ok) {
    showSaveHint(response?.error || t('resume.error.removeFailed'), 'bad');
    return;
  }
  currentResume = null;
  renderResumeState();
  await loadLibrary();
  updateActionState();
}

function renderResumeState() {
  if (!currentResume?.text) {
    setStatus(els.resumeStatus, t('resume.status.notUploaded'), 'warn');
    els.fileInfo.classList.add('hidden');
    return;
  }

  setStatus(els.resumeStatus, t('resume.status.saved'), 'good');
  els.fileName.textContent = currentResume.fileName || 'resume.txt';
  els.fileInfo.classList.remove('hidden');
}

async function extractResumeText(file) {
  const extension = file.name.split('.').pop().toLowerCase();
  if (extension === 'txt') {
    return file.text();
  }
  if (extension === 'pdf') {
    return extractPDFText(file);
  }
  if (extension === 'docx' || extension === 'doc') {
    return extractDOCXText(file);
  }
  throw new Error(t('resume.error.unsupported'));
}

async function extractPDFText(file) {
  installBrowserCompatibilityPolyfills();
  pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL(pdfWorkerUrl.replace(/^\//, ''));

  const arrayBuffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({
    data: arrayBuffer,
    useWorkerFetch: false,
    isEvalSupported: false,
  }).promise;
  let fullText = '';

  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    fullText += `${content.items.map(item => item.str).join(' ')}\n`;
  }
  return fullText;
}

async function extractDOCXText(file) {
  const result = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
  return result.value;
}

async function analyzeCurrent(forceRefresh) {
  if (isBusy) {
    return;
  }
  await runBusy(async () => {
    showProgress('start', t('progress.startCurrent'));
    const response = await sendMessage(Actions.START_ANALYSIS, { forceRefresh });
    if (!response?.ok) {
      throw new Error(response?.error || t('analysis.failed'));
    }
    renderResult(response.result);
    await loadLibrary();
  });
}

async function analyzeBatch() {
  if (isBusy || !currentListJobs.length) {
    return;
  }
  await runBusy(async () => {
    showProgress('queue', t('progress.startBatch'));
    const response = await sendMessage(Actions.START_BATCH_ANALYSIS, {
      jobs: currentListJobs,
      limit: els.batchCount.value,
    });
    if (!response?.ok) {
      throw new Error(response?.error || t('analysis.batchFailed'));
    }
    const successful = response.results.filter(item => !item.error);
    if (successful[0]) {
      renderResult(successful[0]);
    }
    showProgress('complete', t('progress.batchDone', successful.length, response.results.length));
    await loadLibrary();
  });
}

async function analyzeManualJob() {
  if (isBusy) {
    return;
  }

  const job = collectManualJob();
  if (!job.title || !job.description) {
    showSaveHint(t('manual.error.needTitleJD'), 'bad');
    return;
  }

  await runBusy(async () => {
    showProgress('start', t('progress.startManual'));
    const response = await sendMessage(Actions.START_MANUAL_ANALYSIS, { job, forceRefresh: true });
    if (!response?.ok) {
      throw new Error(response?.error || t('analysis.manualFailed'));
    }
    renderResult(response.result);
    await loadLibrary();
  });
}

async function detectManualJob(mode) {
  const rawInput = els.manualRawInput.value.trim();
  if (!rawInput) {
    showSaveHint(t('manual.hint.pasteFirst'), 'bad');
    return;
  }
  const response = await sendMessage(Actions.DETECT_INSERTED_JOB, { rawInput, mode });
  if (!response?.ok) {
    showSaveHint(response?.error || t('manual.hint.detectFailed'), 'bad');
    return;
  }
  fillManualForm(response.job || {});
  showSaveHint(mode === 'ai' ? t('manual.hint.aiDone') : t('manual.hint.ruleDone'), 'good');
  updateActionState();
}

function collectManualJob() {
  return {
    rawInput: els.manualRawInput.value.trim(),
    title: els.manualTitle.value.trim(),
    company: els.manualCompany.value.trim(),
    location: els.manualLocation.value.trim(),
    sourceUrl: els.manualSourceUrl.value.trim(),
    description: els.manualDescription.value.trim() || els.manualRawInput.value.trim(),
  };
}

function fillManualForm(job) {
  els.manualTitle.value = job.title || '';
  els.manualCompany.value = job.company || '';
  els.manualLocation.value = job.location || '';
  els.manualSourceUrl.value = job.sourceUrl || '';
  els.manualDescription.value = job.description || job.rawInput || '';
}

function clearManualForm() {
  [els.manualRawInput, els.manualTitle, els.manualCompany, els.manualLocation, els.manualSourceUrl, els.manualDescription]
    .forEach(input => { input.value = ''; });
  updateActionState();
}

async function runBusy(task) {
  isBusy = true;
  updateActionState();
  try {
    els.progressContainer.classList.remove('hidden');
    await task();
  } catch (error) {
    showProgress('error', error.message);
    showSaveHint(error.message, 'bad');
  } finally {
    isBusy = false;
    updateActionState();
  }
}

function renderResult(result) {
  if (!result) {
    return;
  }

  currentResult = result;
  els.resultsContainer.classList.remove('hidden');
  const score = Number(result.overallMatchPercent || 0);
  els.scoreValue.textContent = String(score);
  els.scoreValue.style.background = `conic-gradient(${scoreColor(score)} ${score * 3.6}deg, #e8edf5 0deg)`;
  els.resultTitle.textContent = result.jobTitle || t('result.title');
  els.resultContext.textContent = [result.company, result.location].filter(Boolean).join(' · ');

  els.breakdownList.innerHTML = (result.matchBreakdown || []).map(item => `
    <div class="breakdown-item">
      <div class="breakdown-item-header">
        <strong>${escapeHtml(getItemLabel(item.itemName) || t('result.scoringItem'))}</strong>
        <span>${Number(item.score || 0)}%</span>
      </div>
      <div class="meter"><span style="width:${Number(item.score || 0)}%"></span></div>
      ${renderEvidence(item)}
      ${item.summary ? `<p style="margin-top: 8px; font-size: 13px; color: var(--text-color);">${escapeHtml(item.summary)}</p>` : ''}
    </div>
  `).join('');

  renderList(els.strengthsList, result.strengths || []);
  renderList(els.gapsList, result.gaps || []);
  renderMetadata(result.metadata || {});

  const jobId = result.jobId || result.sourceUrl || result.jobTitle || '';
  els.savePositionBtn.dataset.jobId = jobId;
  els.savePositionBtn.dataset.sourceType = result.sourceType || 'linkedin';
  els.savePositionBtn.dataset.title = result.jobTitle || '';
  els.savePositionBtn.dataset.company = result.company || '';
  els.savePositionBtn.dataset.location = result.location || '';
  els.savePositionBtn.dataset.url = result.jobUrl || result.sourceUrl || '';
  els.savePositionBtn.classList.toggle('hidden', !jobId);
}

function renderEvidence(item) {
  if (item.requirementChecks && item.requirementChecks.length > 0) {
    return `<ul class="insight-list">${item.requirementChecks.map(c => {
      const typeLabel = c.requirementType === 'hard' ? t('evidence.hard') : c.requirementType === 'soft' ? t('evidence.soft') : t('evidence.unclear');
      const severityLabel = getSeverityLabel(c.severity);
      const statusLabel = getStatusLabel(c.status);
      const categoryLabel = getCategoryLabel(c.category);
      return `<li><strong>[${typeLabel}${c.isCritical ? ' · ' + t('evidence.critical') : ''}]</strong> ${escapeHtml(c.requirement)}<br/><span style="color: var(--muted);">${escapeHtml(categoryLabel)} · ${escapeHtml(statusLabel)} · ${escapeHtml(severityLabel)}：${escapeHtml(c.evidence)}</span></li>`;
    }).join('')}</ul>`;
  }
  const evidence = Array.isArray(item.evidence) ? item.evidence.slice(0, 3) : [];
  if (!evidence.length) {
    return '';
  }
  return `<ul class="insight-list">${evidence.map(text => `<li>${escapeHtml(text)}</li>`).join('')}</ul>`;
}

function renderList(container, items) {
  container.innerHTML = items?.length
    ? items.map(item => `<li>${escapeHtml(item)}</li>`).join('')
    : `<li>${t('result.noItems')}</li>`;
}

function renderMetadata(metadata) {
  const pairs = [
    [t('meta.jdLanguage'), displayKnownValue(metadata.jdTextLanguage || metadata.jdLanguage, t('meta.notIdentified'))],
    [t('meta.country'), displayKnownValue(metadata.locationCountry, t('meta.jdNotClear'))],
    [t('meta.workMode'), getWorkModeLabel(metadata.workMode || 'unknown')],
    [t('meta.germanReq'), getGermanRequirementLabel(metadata.germanRequirementType || 'none')],
    [t('meta.experience'), metadata.requiredExperience || t('meta.notClear')],
    [t('meta.langReq'), formatLanguageList(metadata.requiredLanguages)],
    [t('meta.blockingGaps'), Array.isArray(metadata.blockingRequirements) && metadata.blockingRequirements.length ? metadata.blockingRequirements.join('；') : t('meta.none')],
    [t('meta.model'), metadata.modelUsed || 'unknown'],
    [t('meta.promptVersion'), metadata.promptVersion || 'unknown'],
  ];
  els.metadataContent.innerHTML = pairs
    .map(([key, value]) => `<div><strong>${escapeHtml(key)}：</strong>${escapeHtml(String(value))}</div>`)
    .join('');
}

function displayKnownValue(value, fallback) {
  const normalized = String(value || '').trim();
  if (!normalized || /^(unknown|undefined|null|n\/a|na|未明确|未知)$/i.test(normalized)) {
    return fallback;
  }
  return normalized;
}

function formatLanguageList(value) {
  if (!Array.isArray(value)) {
    return t('meta.notClear');
  }
  const languages = value.map(item => displayKnownValue(item, '')).filter(Boolean);
  return languages.length ? languages.join(', ') : t('meta.notClear');
}

function getItemLabel(itemName) {
  return t(`item.${itemName}`) !== `item.${itemName}` ? t(`item.${itemName}`) : itemName;
}

function getStatusLabel(status) {
  return t(`status.${status}`) !== `status.${status}` ? t(`status.${status}`) : t('status.unknown');
}

function getSeverityLabel(severity) {
  return t(`severity.${severity}`) !== `severity.${severity}` ? t(`severity.${severity}`) : t('severity.unrated');
}

function getCategoryLabel(category) {
  return t(`category.${category}`) !== `category.${category}` ? t(`category.${category}`) : t('category.other');
}

function getGermanRequirementLabel(type) {
  return t(`german.${type}`) !== `german.${type}` ? t(`german.${type}`) : t('german.none');
}

function getWorkModeLabel(mode) {
  return t(`workMode.${mode}`) !== `workMode.${mode}` ? t(`workMode.${mode}`) : t('workMode.unknown');
}

async function loadLibrary() {
  const response = await sendMessage(Actions.GET_POSITION_LIBRARY);
  if (!response?.ok) {
    els.libraryList.textContent = response?.error || t('config.readFailed');
    return;
  }
  currentLibrary = {
    history: response.history || [],
    savedPositions: response.savedPositions || [],
    manualJobs: response.manualJobs || [],
  };
  renderLibrary();
}

function renderLibrary() {
  let html = '';
  if (libraryMode === 'history') {
    const entries = currentLibrary.history || [];
    html = entries.length
      ? entries.slice(0, 20).map(entry => renderHistoryCard(entry)).join('')
      : t('library.history.empty');
  } else if (libraryMode === 'saved') {
    const entries = currentLibrary.savedPositions || [];
    html = entries.length
      ? entries.slice(0, 20).map(position => renderSavedCard(position)).join('')
      : t('library.saved.empty');
  } else {
    const entries = currentLibrary.manualJobs || [];
    html = entries.length
      ? entries.slice(0, 20).map(job => renderManualCard(job)).join('')
      : t('library.manual.empty');
  }

  els.libraryList.innerHTML = html;
  bindLibraryButtons();
}

function renderHistoryCard(entry) {
  const summary = entry.summary || {};
  return `
    <div class="result-card">
      <strong>${escapeHtml(summary.title || t('jd.info.unknownJob'))}</strong>
      <p>${escapeHtml([summary.company, summary.location].filter(Boolean).join(' · ') || t('jd.info.unknownCompanyLocation'))}</p>
      <p>${t('library.history.score', summary.score ?? '-', formatDate(summary.analyzedAt))}</p>
      <button class="secondary library-open" data-kind="history" data-job-id="${escapeHtml(entry.jobId)}" type="button">${t('library.history.btn')}</button>
    </div>
  `;
}

function renderSavedCard(position) {
  return `
    <div class="result-card">
      <strong>${escapeHtml(position.title || t('jd.info.unknownJob'))}</strong>
      <p>${escapeHtml([position.company, position.location].filter(Boolean).join(' · ') || t('jd.info.unknownCompanyLocation'))}</p>
      <p>${t('library.saved.savedAt', formatDate(position.savedAt))}</p>
      <button class="secondary library-open" data-kind="saved" data-job-id="${escapeHtml(position.jobId)}" data-source-type="${escapeHtml(position.sourceType)}" type="button">${t('library.saved.btn')}</button>
    </div>
  `;
}

function renderManualCard(job) {
  return `
    <div class="result-card">
      <strong>${escapeHtml(job.title || t('library.unnamed'))}</strong>
      <p>${escapeHtml([job.company, job.location].filter(Boolean).join(' · ') || t('jd.info.unknownCompanyLocation'))}</p>
      <p>${t('library.manual.updatedAt', formatDate(job.updatedAt))}</p>
      <button class="secondary library-open" data-kind="manual" data-job-id="${escapeHtml(job.manualJobId)}" type="button">${t('library.manual.btn')}</button>
    </div>
  `;
}

function bindLibraryButtons() {
  $$('.library-open').forEach(button => {
    button.addEventListener('click', () => {
      const kind = button.dataset.kind;
      const jobId = button.dataset.jobId;
      if (kind === 'history') {
        const entry = currentLibrary.history.find(item => item.jobId === jobId);
        renderResult(entry?.data);
      } else if (kind === 'saved') {
        const entry = currentLibrary.savedPositions.find(item => item.jobId === jobId);
        if (entry?.lastResult) {
          renderResult(entry.lastResult);
        } else {
          showSaveHint(t('library.saved.noResult'), 'warn');
        }
      } else if (kind === 'manual') {
        const job = currentLibrary.manualJobs.find(item => item.manualJobId === jobId);
        if (job) {
          fillManualForm(job);
        }
      }
    });
  });
}

async function toggleCurrentSaved() {
  const dataset = els.savePositionBtn.dataset;
  const response = await sendMessage(Actions.TOGGLE_SAVE_POSITION, {
    jobId: dataset.jobId,
    sourceType: dataset.sourceType,
    title: dataset.title,
    company: dataset.company,
    location: dataset.location,
    url: dataset.url,
    sourceUrl: dataset.url,
  });
  if (!response?.ok) {
    showSaveHint(response?.error || t('save.failed'), 'bad');
    return;
  }
  showSaveHint(response.saved ? t('save.saved') : t('save.unsaved'), 'good');
  await loadLibrary();
}

function applyConfigToForm(config) {
  currentConfig = { ...DEFAULT_MODEL_CONFIG, ...config };
  els.settingProvider.value = currentConfig.provider || DEFAULT_MODEL_CONFIG.provider;
  els.settingBaseurl.value = currentConfig.baseUrl || '';
  els.settingApikey.value = currentConfig.apiKey || '';
  els.settingModel.value = currentConfig.modelId || '';
  els.settingModelList.value = (currentConfig.modelIds || []).join('\n');
  els.settingAnalysisPreset.value = currentConfig.analysisPreset || DEFAULT_MODEL_CONFIG.analysisPreset;
  els.settingAdditionalInstructions.value = currentConfig.additionalPromptInstructions || '';
  els.settingUseCustomWeights.checked = currentConfig.useCustomWeights === true;
  els.settingCustomPrompt.value = currentConfig.customPromptTemplate || '';
  els.settingMaxtokens.value = currentConfig.maxTokens || DEFAULT_MODEL_CONFIG.maxTokens;
  els.settingTemperature.value = currentConfig.temperature ?? DEFAULT_MODEL_CONFIG.temperature;
  els.settingTimeout.value = Math.round((currentConfig.timeoutMs || DEFAULT_MODEL_CONFIG.timeoutMs) / 1000);
  els.settingRetries.value = currentConfig.maxRetries ?? DEFAULT_MODEL_CONFIG.maxRetries;
  els.settingAutoanalyze.value = currentConfig.autoAnalyzeCount ?? 0;
  els.settingEnableDiagnostics.checked = currentConfig.enableDiagnostics !== false;

  const weights = currentConfig.useCustomWeights
    ? currentConfig.customWeights
    : PRESET_WEIGHT_PROFILES[els.settingAnalysisPreset.value];
  applyWeights(weights);
  renderPromptPreview();
}

function collectConfigFromForm() {
  const modelIds = els.settingModelList.value
    .split(/\n+/)
    .map(item => item.trim())
    .filter(Boolean);
  const activeModel = els.settingModel.value.trim();
  if (activeModel && !modelIds.includes(activeModel)) {
    modelIds.unshift(activeModel);
  }

  return {
    provider: els.settingProvider.value,
    baseUrl: els.settingBaseurl.value.trim(),
    apiKey: els.settingApikey.value.trim(),
    modelId: activeModel,
    modelIds,
    maxTokens: Number(els.settingMaxtokens.value) || DEFAULT_MODEL_CONFIG.maxTokens,
    temperature: Number(els.settingTemperature.value) || 0,
    timeoutMs: (Number(els.settingTimeout.value) || 60) * 1000,
    maxRetries: Number(els.settingRetries.value) || 0,
    autoAnalyzeCount: Number(els.settingAutoanalyze.value) || 0,
    analysisPreset: els.settingAnalysisPreset.value,
    promptTuningMode: els.settingAnalysisPreset.value,
    useCustomWeights: els.settingUseCustomWeights.checked,
    customWeights: collectWeightsFromForm(),
    additionalPromptInstructions: els.settingAdditionalInstructions.value.trim(),
    customPromptTemplate: els.settingCustomPrompt.value.trim(),
    enableDiagnostics: els.settingEnableDiagnostics.checked,
    providerProfiles: currentConfig.providerProfiles || {},
  };
}

function applyProviderDefaults() {
  const provider = PROVIDERS.find(item => item.id === els.settingProvider.value);
  if (provider && (!els.settingBaseurl.value.trim() || provider.id !== currentConfig.provider)) {
    els.settingBaseurl.value = provider.baseUrl || '';
  }
}

function addActiveModelToList() {
  const activeModel = els.settingModel.value.trim();
  if (!activeModel) {
    return;
  }
  const models = new Set(els.settingModelList.value.split(/\n+/).map(item => item.trim()).filter(Boolean));
  models.add(activeModel);
  els.settingModelList.value = [...models].join('\n');
}

async function testConnection() {
  els.testConnectionHint.textContent = t('settings.provider.testing');
  const formConfig = collectConfigFromForm();
  const response = await sendMessage(Actions.TEST_CONNECTION, formConfig);
  if (response?.ok) {
    const saveResponse = await sendMessage(Actions.UPDATE_CONFIG, formConfig);
    if (saveResponse?.ok) {
      currentConfig = saveResponse.config || formConfig;
      els.testConnectionHint.textContent = t('settings.provider.testOk', response.model || 'model ok');
      els.testConnectionHint.className = 'hint good';
      showSaveHint(t('config.saved'), 'good');
      await loadLibrary();
    } else {
      els.testConnectionHint.textContent = t('settings.provider.testOkSaveFail', saveResponse?.error || t('config.unknownError'));
      els.testConnectionHint.className = 'hint bad';
    }
  } else {
    els.testConnectionHint.textContent = response?.error || t('settings.provider.testFail');
    els.testConnectionHint.className = 'hint bad';
  }
}

async function saveConfig() {
  const nextConfig = collectConfigFromForm();
  const response = await sendMessage(Actions.UPDATE_CONFIG, nextConfig);
  if (!response?.ok) {
    showSaveHint(response?.error || t('config.saveFailed'), 'bad');
    return;
  }
  currentConfig = response.config || nextConfig;
  showSaveHint(t('config.saved'), 'good');
  await loadLibrary();
}

function applyWeights(weights = {}) {
  for (const [itemName, input] of Object.entries(weightInputMap)) {
    const value = weights[itemName] ?? 0;
    input.value = Math.round(Number(value || 0) * 100);
  }
  updateWeightTotal();
}

function collectWeightsFromForm() {
  const weights = {};
  for (const [itemName, input] of Object.entries(weightInputMap)) {
    weights[itemName] = Number(input.value || 0);
  }
  return weights;
}

function resetWeightsToPreset() {
  applyWeights(PRESET_WEIGHT_PROFILES[els.settingAnalysisPreset.value]);
}

function updateWeightTotal() {
  const total = Object.values(weightInputMap).reduce((sum, input) => sum + Number(input.value || 0), 0);
  els.settingWeightTotal.textContent = t('weight.total', total);
  els.settingWeightTotal.style.color = Math.abs(total - 100) <= 1 ? 'var(--muted)' : 'var(--warn)';
}

function renderPromptPreview() {
  els.settingModePromptPreview.value = getPromptTuningInstructions(els.settingAnalysisPreset.value, getLang());
}

function updateActionState() {
  const hasResume = !!currentResume?.text;
  const hasJD = !!currentJDData?.description;
  els.analyzeBtn.disabled = isBusy || !hasResume || !hasJD;
  els.reanalyzeBtn.disabled = isBusy || !hasResume || !hasJD;
  els.batchAnalyzeBtn.disabled = isBusy || !hasResume || !currentListJobs.length;
  els.manualAnalyzeBtn.disabled = isBusy || !hasResume || !els.manualTitle.value.trim() || !(els.manualDescription.value.trim() || els.manualRawInput.value.trim());
}

function showProgress(stage, message) {
  updateProgress({ stage, message });
  els.progressContainer.classList.remove('hidden');
}

function updateProgress(payload) {
  const stagePercent = {
    start: 8,
    validation: 18,
    queue: 28,
    analysis: 52,
    parsing: 72,
    retry: 64,
    scoring: 88,
    complete: 100,
    error: 100,
  };
  const percent = payload.total
    ? Math.round(((payload.current || 0) / payload.total) * 100)
    : stagePercent[payload.stage] || 20;
  els.progressFill.style.width = `${Math.max(4, Math.min(100, percent))}%`;
  els.progressText.textContent = payload.message || t('progress.processing');
}

function setStatus(element, text, tone = '') {
  element.textContent = text;
  element.className = `status ${tone}`.trim();
}

function showSaveHint(message, tone = '') {
  els.saveHint.textContent = message;
  els.saveHint.style.color = tone === 'bad' ? 'var(--bad)' : tone === 'good' ? 'var(--primary-dark)' : 'var(--muted)';
}

function scoreColor(score) {
  if (score >= 80) return 'var(--primary)';
  if (score >= 60) return 'var(--blue)';
  if (score >= 40) return 'var(--warn)';
  return 'var(--bad)';
}

function formatDate(value) {
  if (!value) {
    return '-';
  }
  try {
    return new Intl.DateTimeFormat(getLang() === 'en' ? 'en-US' : 'zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(value));
  } catch {
    return '-';
  }
}

function sendMessage(type, payload) {
  return new Promise(resolve => {
    try {
      chrome.runtime.sendMessage({ type, payload }, response => {
        const runtimeError = chrome.runtime.lastError;
        if (runtimeError) {
          resolve({ ok: false, error: runtimeError.message });
          return;
        }
        resolve(response);
      });
    } catch (error) {
      resolve({ ok: false, error: error.message });
    }
  });
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}
