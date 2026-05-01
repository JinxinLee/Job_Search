import { Actions } from '../shared/constants.js';
import { loadConfig, saveConfig } from './config-manager.js';
import { CacheManager } from './cache-manager.js';
import { runAnalysis } from './match-engine.js';
import { callLLM } from './llm-adapter.js';
import { MATCH_PROMPT_VERSION, buildJDExtractionPrompt } from '../prompts/prompt-templates.js';
import { buildCacheContext } from '../shared/scoring-profile.js';
import { PositionManager } from './position-manager.js';
import { safeParseJSON } from '../shared/schema-validator.js';
import { loadLang, getLang } from '../shared/i18n.js';
import {
  loadPersistentResume,
  savePersistentResume,
  clearPersistentResume,
} from './resume-manager.js';

let currentJDData = null;
let currentResume = null;
let isAnalyzing = false;
const DEFAULT_BATCH_CONCURRENCY = 1;

chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true })
  .catch(err => console.warn('[SW] side panel setup failed:', err));

CacheManager.cleanupExpired().catch(err => console.warn('[SW] cache cleanup failed:', err));
warmResumeState();

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg?.type) {
    return undefined;
  }

  switch (msg.type) {
    case Actions.JD_EXTRACTED:
      currentJDData = normalizeJDData(msg.payload);
      sendResponse({ ok: true });
      return undefined;

    case Actions.JD_EXTRACT_FAILED:
      currentJDData = null;
      loadLang().then(() => {
        sendResponse({ ok: false, error: msg.payload?.error || swText('jdExtractFailed') });
      });
      return true;

    case Actions.RESUME_UPLOADED:
      handleResumeUploaded(msg.payload, sendResponse);
      return true;

    case Actions.CLEAR_RESUME:
      handleResumeCleared(sendResponse);
      return true;

    case Actions.START_ANALYSIS:
      handleStartAnalysis(msg.payload || {}, sendResponse);
      return true;

    case Actions.START_BATCH_ANALYSIS:
      handleBatchAnalysis(msg.payload || {}, sendResponse);
      return true;

    case Actions.UPDATE_CONFIG:
      handleUpdateConfig(msg.payload || {}, sendResponse);
      return true;

    case Actions.GET_CONFIG:
      handleGetConfig(sendResponse);
      return true;

    case Actions.GET_JD_DATA:
      handleGetJDData(sendResponse);
      return true;

    case Actions.GET_CACHED_SCORES:
      handleGetCachedScores(msg.payload || {}, sendResponse);
      return true;

    case Actions.TEST_CONNECTION:
      handleTestConnection(msg.payload || {}, sendResponse);
      return true;

    case Actions.GET_POSITION_LIBRARY:
      handleGetPositionLibrary(sendResponse);
      return true;

    case Actions.GET_MANUAL_JOBS:
      handleGetManualJobs(sendResponse);
      return true;

    case Actions.UPSERT_MANUAL_JOB:
      handleUpsertManualJob(msg.payload || {}, sendResponse);
      return true;

    case Actions.DELETE_MANUAL_JOB:
      handleDeleteManualJob(msg.payload || {}, sendResponse);
      return true;

    case Actions.START_MANUAL_ANALYSIS:
      handleStartManualAnalysis(msg.payload || {}, sendResponse);
      return true;

    case Actions.DETECT_INSERTED_JOB:
      handleDetectInsertedJob(msg.payload || {}, sendResponse);
      return true;

    case Actions.TOGGLE_SAVE_POSITION:
      handleToggleSavePosition(msg.payload || {}, sendResponse);
      return true;

    case Actions.DELETE_HISTORY_ENTRY:
      handleDeleteHistoryEntry(msg.payload || {}, sendResponse);
      return true;

    case Actions.DELETE_SAVED_POSITION:
      handleDeleteSavedPosition(msg.payload || {}, sendResponse);
      return true;

    default:
      loadLang().then(() => {
        sendResponse({ ok: false, error: swText('unknownAction') });
      });
      return true;
  }
});

async function warmResumeState() {
  currentResume = await loadPersistentResume();
}

async function getLocalizedPromptVersion() {
  await loadLang();
  return `${MATCH_PROMPT_VERSION}-${getLang()}`;
}

function swText(key) {
  const isEn = getLang() === 'en';
  const messages = {
    busy: isEn ? 'An analysis is already in progress.' : '已有分析正在进行。',
    noResume: isEn ? 'Please upload a resume first.' : '请先上传简历。',
    noJD: isEn ? 'Not enough JD content extracted.' : '没有抽取到足够的 JD 内容。',
    noApiKey: isEn ? 'Please enter an API key in Settings first.' : '请先在设置页填写 API key。',
    batchItem: isEn ? 'Analyzing job {0}/{1}...' : '正在分析第 {0}/{1} 个岗位...',
    batchComplete: isEn ? 'Batch analysis complete.' : '批量分析完成。',
    pasteFirst: isEn ? 'Please paste job text first.' : '请先粘贴岗位文本。',
    apiKeyShort: isEn ? 'Please enter an API key first.' : '请先填写 API key。',
    unknownAction: isEn ? 'Unknown action.' : '未知操作。',
    jdExtractFailed: isEn ? 'JD extraction failed.' : 'JD 抽取失败。',
  };
  return messages[key] || key;
}

function formatText(template, ...args) {
  return args.reduce((text, arg, index) => text.replace(`{${index}}`, arg), template);
}

async function ensureResumeLoaded() {
  if (!currentResume?.text) {
    currentResume = await loadPersistentResume();
  }
  return currentResume;
}

async function getActiveTab() {
  const currentWindowTabs = await chrome.tabs.query({ active: true, currentWindow: true });
  if (currentWindowTabs[0]) {
    return currentWindowTabs[0];
  }
  const lastFocusedTabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return lastFocusedTabs[0] || null;
}

async function fetchCurrentJDData(forceRefresh = false) {
  if (!forceRefresh && currentJDData?.description) {
    return currentJDData;
  }

  const activeTab = await getActiveTab();
  if (!activeTab?.id) {
    return currentJDData;
  }

  try {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const response = await sendTabMessageWithInjection(activeTab.id, { type: Actions.GET_JD_DATA });
      if (response?.payload) {
        const nextJDData = normalizeJDData(response.payload);
        if (nextJDData.description || nextJDData.title || nextJDData.jobId) {
          currentJDData = nextJDData;
        }
        if (nextJDData.description) {
          break;
        }
      }
      await delay(400 + attempt * 250);
    }
  } catch {
    // Fall back to in-memory data.
  }

  return currentJDData;
}

async function ensureLinkedInContentScript(tabId) {
  if (!tabId) {
    return false;
  }
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['src/content/index.js'],
    });
    return true;
  } catch {
    return false;
  }
}

async function sendTabMessageWithInjection(tabId, message) {
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch (error) {
    const injected = await ensureLinkedInContentScript(tabId);
    if (!injected) {
      throw error;
    }
    await delay(150);
    return chrome.tabs.sendMessage(tabId, message);
  }
}

async function tryInjectScore(tabId, jobId, score) {
  if (!tabId || !jobId || typeof score !== 'number') {
    return;
  }
  try {
    await chrome.tabs.sendMessage(tabId, {
      type: Actions.INJECT_SCORE,
      payload: { jobId, score },
    });
  } catch {
    // Badge injection is best effort.
  }
}

function buildAnalysisPayload(result, jdData, extra = {}) {
  return {
    ...result,
    jobId: jdData?.jobId || null,
    sourceType: jdData?.sourceType || 'linkedin',
    jobTitle: jdData?.title || '',
    company: jdData?.company || '',
    location: jdData?.location || '',
    jobUrl: jdData?.url || '',
    sourceUrl: jdData?.sourceUrl || jdData?.url || '',
    ...extra,
  };
}

async function handleResumeUploaded(payload, sendResponse) {
  try {
    currentResume = await savePersistentResume(payload);
    sendResponse({ ok: true, resume: currentResume });
  } catch (error) {
    sendResponse({ ok: false, error: error.message });
  }
}

async function handleResumeCleared(sendResponse) {
  try {
    await clearPersistentResume();
    currentResume = null;
    sendResponse({ ok: true });
  } catch (error) {
    sendResponse({ ok: false, error: error.message });
  }
}

async function handleGetConfig(sendResponse) {
  const [config, resume] = await Promise.all([loadConfig(), ensureResumeLoaded()]);
  sendResponse({ ok: true, config, resume });
}

async function handleUpdateConfig(payload, sendResponse) {
  try {
    await saveConfig(payload);
    sendResponse({ ok: true, config: await loadConfig() });
  } catch (error) {
    sendResponse({ ok: false, error: error.message });
  }
}

async function handleGetJDData(sendResponse) {
  try {
    const jdData = await fetchCurrentJDData(true);
    const resume = await ensureResumeLoaded();
    const activeTab = await getActiveTab();
    let jobList = [];
    let activeJobId = jdData?.jobId || null;

    if (activeTab?.id) {
      try {
        for (let attempt = 0; attempt < 3; attempt += 1) {
          const listResponse = await sendTabMessageWithInjection(activeTab.id, { type: Actions.GET_JOB_LIST });
          jobList = Array.isArray(listResponse?.jobs) ? listResponse.jobs : [];
          activeJobId = listResponse?.activeJobId || activeJobId;
          if (jobList.length) {
            break;
          }
          await delay(350);
        }
      } catch {
        jobList = [];
      }
    }

    sendResponse({
      ok: true,
      jdData,
      jobList,
      activeJobId,
      resumeAvailable: !!resume?.text,
    });
  } catch (error) {
    sendResponse({ ok: false, error: error.message, jdData: currentJDData });
  }
}

async function handleGetCachedScores(payload, sendResponse) {
  try {
    const resume = await ensureResumeLoaded();
    if (!resume?.hash) {
      sendResponse({ ok: true, entries: [] });
      return;
    }
    const config = await loadConfig();
    const cacheContext = await buildCacheContext(config, resume.hash, await getLocalizedPromptVersion());
    const entries = await CacheManager.getEntries(payload.jobIds || [], cacheContext);
    sendResponse({ ok: true, entries });
  } catch (error) {
    sendResponse({ ok: false, error: error.message, entries: [] });
  }
}

async function handleStartAnalysis(payload, sendResponse) {
  await loadLang();
  if (isAnalyzing) {
    sendResponse({ ok: false, error: swText('busy') });
    return;
  }

  isAnalyzing = true;
  try {
    const result = await analyzeOneJob({
      jdData: payload.jdData || await fetchCurrentJDData(true),
      forceRefresh: payload.forceRefresh === true,
      sourceType: 'linkedin',
    });
    sendResponse({ ok: true, result });
  } catch (error) {
    sendResponse({ ok: false, error: error.message });
  } finally {
    isAnalyzing = false;
  }
}

async function analyzeOneJob({ jdData, forceRefresh = false, sourceType = 'linkedin', extra = {} }) {
  await loadLang();
  const resume = await ensureResumeLoaded();
  if (!resume?.text) {
    throw new Error(swText('noResume'));
  }

  const normalizedJD = normalizeJDData({ ...jdData, sourceType });
  if (!normalizedJD?.description || normalizedJD.description.length < 30) {
    throw new Error(swText('noJD'));
  }

  const config = await loadConfig();
  if (!config.apiKey?.trim()) {
    throw new Error(swText('noApiKey'));
  }

  const activeTab = await getActiveTab();
  const cacheContext = await buildCacheContext(config, resume.hash, await getLocalizedPromptVersion());
  const cacheKeyJobId = normalizedJD.jobId || normalizedJD.manualJobId || normalizedJD.url || normalizedJD.title;

  if (!forceRefresh) {
    const cached = await CacheManager.getResult(cacheKeyJobId, cacheContext);
    if (cached) {
      return buildAnalysisPayload(cached, normalizedJD, { cacheHit: true, ...extra });
    }
  }

  const result = await runAnalysis(
    normalizedJD,
    resume.text,
    config,
    (stage, message) => broadcastProgress({ stage, message, jobId: cacheKeyJobId }),
  );

  const payload = buildAnalysisPayload(result, normalizedJD, { cacheHit: false, ...extra });
  await CacheManager.saveResult(cacheKeyJobId, cacheContext, normalizedJD, payload);
  await PositionManager.updateSavedPositionResult(cacheKeyJobId, sourceType, payload);
  await tryInjectScore(activeTab?.id, normalizedJD.jobId, payload.overallMatchPercent);
  return payload;
}

async function handleBatchAnalysis(payload, sendResponse) {
  await loadLang();
  if (isAnalyzing) {
    sendResponse({ ok: false, error: swText('busy') });
    return;
  }

  isAnalyzing = true;
  try {
    const jobs = Array.isArray(payload.jobs) ? payload.jobs : [];
    const limit = payload.limit === 'all' ? jobs.length : Number(payload.limit || jobs.length);
    const selectedJobs = jobs.slice(0, Number.isFinite(limit) ? limit : jobs.length);
    const results = [];
    const activeTab = await getActiveTab();

    let index = 0;
    async function worker() {
      while (index < selectedJobs.length) {
        const currentIndex = index;
        index += 1;
        const job = selectedJobs[currentIndex];
        try {
          broadcastProgress({
            stage: 'queue',
            message: formatText(swText('batchItem'), currentIndex + 1, selectedJobs.length),
            jobId: job.jobId,
            current: currentIndex + 1,
            total: selectedJobs.length,
          });

          let jdData = job;
          if (!jdData.description && activeTab?.id && job.jobId) {
            await sendTabMessageWithInjection(activeTab.id, {
              type: Actions.FOCUS_JOB,
              payload: {
                jobId: job.jobId,
                title: job.title,
                company: job.company,
                location: job.location,
                url: job.url,
              },
            }).catch(() => {});
            await delay(1200);
            jdData = await fetchCurrentJDData(true);
          }

          const result = await analyzeOneJob({
            jdData: { ...jdData, jobId: job.jobId || jdData?.jobId },
            forceRefresh: payload.forceRefresh === true,
            sourceType: 'linkedin',
            extra: { batchIndex: currentIndex },
          });
          results.push(result);
        } catch (error) {
          results.push({
            jobId: job.jobId,
            jobTitle: job.title,
            company: job.company,
            location: job.location,
            error: error.message,
          });
        }
      }
    }

    const workerCount = Math.min(DEFAULT_BATCH_CONCURRENCY, selectedJobs.length || 1);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
    broadcastProgress({ stage: 'complete', message: swText('batchComplete') });
    sendResponse({ ok: true, results });
  } catch (error) {
    sendResponse({ ok: false, error: error.message });
  } finally {
    isAnalyzing = false;
  }
}

async function handleStartManualAnalysis(payload, sendResponse) {
  await loadLang();
  if (isAnalyzing) {
    sendResponse({ ok: false, error: swText('busy') });
    return;
  }

  isAnalyzing = true;
  try {
    const savedJob = await PositionManager.upsertManualJob(payload.job || payload);
    const result = await analyzeOneJob({
      jdData: {
        ...savedJob,
        jobId: savedJob.manualJobId,
        url: savedJob.sourceUrl,
      },
      forceRefresh: payload.forceRefresh === true,
      sourceType: 'inserted',
    });
    await PositionManager.markManualJobAnalyzed(savedJob.manualJobId);
    sendResponse({ ok: true, job: savedJob, result });
  } catch (error) {
    sendResponse({ ok: false, error: error.message });
  } finally {
    isAnalyzing = false;
  }
}

async function handleTestConnection(payload, sendResponse) {
  try {
    await loadLang();
    const config = { ...(await loadConfig()), ...payload };
    if (!config.apiKey?.trim()) {
      throw new Error(swText('apiKeyShort'));
    }
    const response = await callLLM(config, {
      systemPrompt: 'Return valid JSON only: {"ok":true}',
      userPrompt: 'Return {"ok":true}.',
    });
    const parsed = safeParseJSON(response.content);
    sendResponse({ ok: true, response: parsed || response.content, model: response.resolvedModel || config.modelId });
  } catch (error) {
    sendResponse({ ok: false, error: error.message });
  }
}

async function handleGetPositionLibrary(sendResponse) {
  try {
    const resume = await ensureResumeLoaded();
    const [manualJobs, savedPositions] = await Promise.all([
      PositionManager.listManualJobs(),
      PositionManager.listSavedPositions(),
    ]);

    let history = [];
    if (resume?.hash) {
      const config = await loadConfig();
      const cacheContext = await buildCacheContext(config, resume.hash, await getLocalizedPromptVersion());
      history = await CacheManager.listEntries(cacheContext);
    }

    sendResponse({ ok: true, history, savedPositions, manualJobs });
  } catch (error) {
    sendResponse({ ok: false, error: error.message, history: [], savedPositions: [], manualJobs: [] });
  }
}

async function handleGetManualJobs(sendResponse) {
  try {
    sendResponse({ ok: true, jobs: await PositionManager.listManualJobs() });
  } catch (error) {
    sendResponse({ ok: false, error: error.message, jobs: [] });
  }
}

async function handleUpsertManualJob(payload, sendResponse) {
  try {
    const job = await PositionManager.upsertManualJob(payload);
    sendResponse({ ok: true, job });
  } catch (error) {
    sendResponse({ ok: false, error: error.message });
  }
}

async function handleDeleteManualJob(payload, sendResponse) {
  try {
    await PositionManager.deleteManualJob(payload.manualJobId || payload.jobId);
    sendResponse({ ok: true });
  } catch (error) {
    sendResponse({ ok: false, error: error.message });
  }
}

async function handleDetectInsertedJob(payload, sendResponse) {
  try {
    const rawText = String(payload.rawInput || '').trim();
    if (!rawText) {
      await loadLang();
      throw new Error(swText('pasteFirst'));
    }

    if (payload.mode === 'ai') {
      await loadLang();
      const config = await loadConfig();
      if (config.apiKey?.trim()) {
        const prompt = buildJDExtractionPrompt(rawText, getLang());
        const response = await callLLM(config, prompt);
        const parsed = safeParseJSON(response.content);
        if (parsed) {
          sendResponse({ ok: true, job: normalizeManualDetectedJob(parsed, rawText) });
          return;
        }
      }
    }

    sendResponse({ ok: true, job: detectJobByRules(rawText) });
  } catch (error) {
    sendResponse({ ok: false, error: error.message });
  }
}

async function handleToggleSavePosition(payload, sendResponse) {
  try {
    const result = await PositionManager.toggleSavedPosition(payload);
    sendResponse({ ok: true, ...result });
  } catch (error) {
    sendResponse({ ok: false, error: error.message });
  }
}

async function handleDeleteSavedPosition(payload, sendResponse) {
  try {
    const deleted = await PositionManager.deleteSavedPosition(payload.jobId, payload.sourceType);
    sendResponse({ ok: true, deleted });
  } catch (error) {
    sendResponse({ ok: false, error: error.message });
  }
}

async function handleDeleteHistoryEntry(payload, sendResponse) {
  try {
    const resume = await ensureResumeLoaded();
    const config = await loadConfig();
    const cacheContext = await buildCacheContext(config, resume.hash, await getLocalizedPromptVersion());
    const deleted = await CacheManager.deleteEntry(payload.jobId, cacheContext);
    sendResponse({ ok: true, deleted });
  } catch (error) {
    sendResponse({ ok: false, error: error.message });
  }
}

function normalizeJDData(data = {}) {
  return {
    jobId: data.jobId || data.manualJobId || '',
    manualJobId: data.manualJobId || '',
    sourceType: data.sourceType || 'linkedin',
    title: data.title || data.jobTitle || '',
    company: data.company || '',
    location: data.location || '',
    description: data.description || '',
    extractionConfidence: data.extractionConfidence || 'unknown',
    url: data.url || data.sourceUrl || '',
    sourceUrl: data.sourceUrl || data.url || '',
    rawInput: data.rawInput || '',
    timestamp: data.timestamp || new Date().toISOString(),
  };
}

function normalizeManualDetectedJob(parsed, rawInput) {
  return {
    title: parsed.title || '',
    company: parsed.company || '',
    location: parsed.location || '',
    description: rawInput,
    sourceUrl: parsed.sourceUrl || '',
    rawInput,
  };
}

function detectJobByRules(rawInput) {
  const lines = rawInput
    .split(/\n+/)
    .map(line => line.trim())
    .filter(Boolean);
  const sourceUrl = rawInput.match(/https?:\/\/\S+/)?.[0]?.replace(/[),.]+$/, '') || '';
  const title = lines.find(line => line.length <= 120 && !/^https?:\/\//.test(line)) || '';
  const company = findLabeledValue(lines, ['company', 'unternehmen', 'firma', '公司']) || '';
  const location = findLabeledValue(lines, ['location', 'standort', '地点', '城市'])
    || lines.find(line => /\b(berlin|munich|münchen|hamburg|frankfurt|zurich|zürich|basel|remote|hybrid|germany|switzerland|deutschland|schweiz)\b/i.test(line))
    || '';
  return {
    title,
    company,
    location,
    sourceUrl,
    description: rawInput,
    rawInput,
  };
}

function findLabeledValue(lines, labels) {
  for (const line of lines) {
    const match = line.match(/^([^:：]+)[:：]\s*(.+)$/);
    if (!match) {
      continue;
    }
    const key = match[1].trim().toLowerCase();
    if (labels.some(label => key.includes(label))) {
      return match[2].trim();
    }
  }
  return '';
}

function broadcastProgress(payload) {
  try {
    chrome.runtime.sendMessage({
      type: Actions.ANALYSIS_PROGRESS,
      payload,
    }, () => {
      // The side panel may be closed; progress delivery is best effort.
      void chrome.runtime.lastError;
    });
  } catch {
    // Ignore progress delivery failures.
  }
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}
