import { callLLM } from './llm-adapter.js';
import { buildMatchingPrompt, MATCH_PROMPT_VERSION } from '../prompts/prompt-templates.js';
import { safeParseJSON, validateAndRepair, buildFallbackResult } from '../shared/schema-validator.js';
import { applyQualityPenalty } from '../shared/degradation.js';
import { ConfidenceImpact, ItemLabels, ItemNames } from '../shared/constants.js';
import { buildScoringProfile, getEffectiveWeights } from '../shared/scoring-profile.js';
import { loadLang, getLang } from '../shared/i18n.js';

const EN_ITEM_LABELS = Object.freeze({
  [ItemNames.HARD_REQUIREMENTS]: 'Hard Requirements',
  [ItemNames.CORE_SKILLS]: 'Core Skills',
  [ItemNames.DOMAIN_AND_PRODUCT_FIT]: 'Domain & Product Fit',
  [ItemNames.SENIORITY_AND_YEARS]: 'Seniority & Years',
  [ItemNames.SOFT_REQUIREMENTS]: 'Soft / Bonus Requirements',
  [ItemNames.LANGUAGE_AND_LOCATION]: 'Language & Location',
  [ItemNames.EDUCATION_CERTIFICATION]: 'Education & Certification',
});

export async function runAnalysis(jdData, resumeText, modelConfig, onProgress = () => {}) {
  await loadLang();
  const startedAt = Date.now();
  const timings = {
    totalMs: 0,
    extractMs: 0,
    llmMs: 0,
    parseMs: 0,
    repairMs: 0,
    usedRetry: false,
    cacheHit: false,
  };
  const triggers = [];

  onProgress('validation', getLang() === 'en' ? 'Validating job and resume...' : '正在校验岗位和简历内容...');

  if (!jdData?.description || jdData.description.length < 50) {
    triggers.push('JD_EXTRACT_FAIL');
    if (!jdData?.description) {
      timings.totalMs = Date.now() - startedAt;
      return wrapWithMetadata(
        buildFallbackResult(getLang() === 'en' ? 'Not enough JD content extracted.' : '没有抽取到足够的 JD 内容。'),
        modelConfig,
        triggers,
        0,
        jdData,
        null,
        timings,
      );
    }
  }

  if (!resumeText || resumeText.length < 50) {
    triggers.push('RESUME_PARSE_FAIL');
    timings.totalMs = Date.now() - startedAt;
    return wrapWithMetadata(
      buildFallbackResult(getLang() === 'en' ? 'Resume text too short or parse failed.' : '简历文本太短或解析失败。'),
      modelConfig,
      triggers,
      0,
      jdData,
      null,
      timings,
    );
  }

  const scoringProfile = buildScoringProfile(modelConfig);
  const weights = getEffectiveWeights(modelConfig);

  onProgress('analysis', getLang() === 'en' ? 'Calling AI model for matching analysis...' : '正在调用 AI 模型分析匹配度...');
  const { systemPrompt, userPrompt } = buildMatchingPrompt(jdData, resumeText, scoringProfile, getLang());

  let llmResponse;
  try {
    const llmStartedAt = Date.now();
    llmResponse = await callLLM(modelConfig, { systemPrompt, userPrompt });
    timings.llmMs = Date.now() - llmStartedAt;
  } catch (error) {
    triggers.push('MODEL_NO_OUTPUT');
    timings.totalMs = Date.now() - startedAt;
    return wrapWithMetadata(
      buildFallbackResult(getLang() === 'en' ? `AI model call failed: ${error.message}` : `AI 模型调用失败: ${error.message}`),
      modelConfig,
      triggers,
      0,
      jdData,
      scoringProfile,
      timings,
    );
  }

  if (llmResponse.finishReason === 'length') {
    triggers.push('MODEL_TRUNCATED');
  }

  onProgress('parsing', getLang() === 'en' ? 'Parsing AI response...' : '正在解析 AI 返回结果...');
  const parseStartedAt = Date.now();
  let parsed = safeParseJSON(llmResponse.content);
  timings.parseMs = Date.now() - parseStartedAt;

  if (!parsed) {
    onProgress('retry', getLang() === 'en' ? 'First parse failed, attempting JSON repair...' : '第一次解析失败，正在轻量修复 JSON...');
    try {
      timings.usedRetry = true;
      const retryConfig = buildJSONRetryConfig(modelConfig);
      const retryPrompt = buildJSONRepairPrompt(llmResponse.content, getLang());
      const retryStartedAt = Date.now();
      const retryResponse = await callLLM(retryConfig, retryPrompt);
      timings.llmMs += Date.now() - retryStartedAt;
      const retryParseStartedAt = Date.now();
      parsed = safeParseJSON(retryResponse.content);
      timings.parseMs += Date.now() - retryParseStartedAt;
    } catch (error) {
      triggers.push(`JSON_REPAIR_FAILED:${error.message?.slice(0, 80) || 'unknown'}`);
    }

    if (!parsed && shouldRegenerateAfterParseFailure(llmResponse)) {
      onProgress('retry', getLang() === 'en' ? 'JSON repair failed, regenerating with compact prompt...' : 'JSON 修复失败，正在用精简 prompt 重新生成...');
      try {
        const regenConfig = buildJSONRegenerationConfig(modelConfig);
        const regenPrompt = buildCompactRegenerationPrompt(jdData, resumeText, scoringProfile, getLang());
        const regenStartedAt = Date.now();
        const regenResponse = await callLLM(regenConfig, regenPrompt);
        timings.llmMs += Date.now() - regenStartedAt;
        const regenParseStartedAt = Date.now();
        parsed = safeParseJSON(regenResponse.content);
        timings.parseMs += Date.now() - regenParseStartedAt;
      } catch (error) {
        triggers.push(`JSON_REGEN_FAILED:${error.message?.slice(0, 80) || 'unknown'}`);
      }
    }

    if (!parsed) {
      triggers.push('MODEL_NO_OUTPUT');
      timings.totalMs = Date.now() - startedAt;
      return wrapWithMetadata(
        buildFallbackResult(getLang() === 'en' ? 'AI response is not parseable JSON.' : 'AI 返回内容不是可解析的 JSON。'),
        modelConfig,
        triggers,
        0,
        jdData,
        scoringProfile,
        timings,
      );
    }
  }

  onProgress('scoring', getLang() === 'en' ? 'Calculating final score...' : '正在计算最终分数...');
  const repairStartedAt = Date.now();
  const { valid, data } = validateAndRepair(parsed, weights);
  timings.repairMs = Date.now() - repairStartedAt;
  if (!valid) {
    triggers.push('MODEL_FIELD_MISSING');
  }
  localizeRepairedFallbacks(data);

  mergeDetectedGermanRequirement(data, jdData);
  mergeDetectedWorkAuthorizationBlock(data, jdData);

  for (const item of data.matchBreakdown) {
    item.weight = weights[item.itemName] ?? item.weight;
    if (!item.requirementChecks.length) {
      item.confidenceImpact = ConfidenceImpact.LOWER;
      item.requirementChecks.push({
        requirement: getLang() === 'en' ? 'No clear JD requirement for this dimension, but included in overall scoring.' : '该维度没有足够明确的 JD 要求，但已纳入综合评分。',
        category: 'other',
        requirementType: 'unclear',
        isCritical: false,
        status: 'unknown',
        evidence: getLang() === 'en' ? 'JD did not explicitly state requirements for this dimension.' : 'JD 未明确提出该维度要求。',
        impact: 'neutral',
        severity: 'low',
      });
      triggers.push('MODEL_NO_EVIDENCE');
    }
  }

  const rawScore = calculateWeightedScore(data.matchBreakdown, weights);
  data.overallMatchPercent = applyQualityPenalty(rawScore, triggers);
  enforceDecisionRules(data);
  ensureNarrativeFields(data);

  timings.totalMs = Date.now() - startedAt;
  onProgress('complete', getLang() === 'en' ? 'Analysis complete.' : '分析完成。');

  return wrapWithMetadata(data, modelConfig, triggers, rawScore, jdData, scoringProfile, timings);
}

function buildJSONRetryConfig(modelConfig) {
  return {
    ...modelConfig,
    temperature: 0,
    maxTokens: Math.min(Math.max(Number(modelConfig.maxTokens || 0), 2048), 4096),
    maxRetries: 0,
    timeoutMs: Math.min(Number(modelConfig.timeoutMs || 60000), 25000),
  };
}

function buildJSONRegenerationConfig(modelConfig) {
  return {
    ...modelConfig,
    temperature: 0,
    maxTokens: Math.max(Number(modelConfig.maxTokens || 0), 8192),
    maxRetries: 0,
    timeoutMs: Math.min(Number(modelConfig.timeoutMs || 60000), 35000),
  };
}

export function buildJSONRepairPrompt(invalidContent = '', lang = 'zh') {
  const invalidSample = String(invalidContent || '').slice(0, 10000);
  const isEn = lang === 'en';
  return {
    systemPrompt: isEn ? `You are a JSON repair engine. Return only one valid JSON object. No markdown, no explanation.
Rules:
- Preserve fields and values whenever possible; only repair JSON syntax.
- Remove markdown, surrounding commentary, and trailing commas.
- If a string contains bare line breaks, convert them to \\n.
- Output must start with { and end with }.
- Preserve the original free-text language used in the JSON content.` : `你是 JSON 修复器。只返回一个合法 JSON 对象，不要 markdown，不要解释。
规则:
- 尽量保留原内容的字段和值，只修复 JSON 语法。
- 删除 markdown、前后说明文字和尾逗号。
- 如果字符串中有裸换行，改为 \\n。
- 输出必须以 { 开头，以 } 结尾。`,
    userPrompt: isEn ? `Repair the following content into a JSON object parseable by JSON.parse:
${invalidSample}` : `请把下面内容修复成可被 JSON.parse 解析的 JSON 对象:
${invalidSample}`,
  };
}

function buildCompactRegenerationPrompt(jdData, resumeText, scoringProfile, lang = 'zh') {
  const isEn = lang === 'en';
  const weights = scoringProfile?.weightsApplied || {};
  const activeWeights = Object.entries(weights)
    .map(([itemName, weight]) => `- ${itemName}: ${Number(weight).toFixed(3)}`)
    .join('\n');
  return {
    systemPrompt: isEn ? `You are a technical job matching engine. Return only a valid JSON object. No markdown, no explanation.
Required fields: overallMatchPercent, decision, skipReasons, matchBreakdown, strengths, gaps, applicationAdvice, metadata.
matchBreakdown must include: HARD_REQUIREMENTS, CORE_SKILLS, DOMAIN_AND_PRODUCT_FIT, SENIORITY_AND_YEARS, SOFT_REQUIREMENTS, LANGUAGE_AND_LOCATION, EDUCATION_CERTIFICATION.
Each item must include itemName, score, weight, requirementChecks, summary, confidenceImpact.
Each requirementChecks item must include requirement, category, requirementType, isCritical, status, evidence, impact, severity.
Decision rules: blocking critical hard miss, hard German requirement, or explicit no visa sponsorship/EU citizenship => skip; overallMatchPercent < 50 => skip; >=75 and no critical hard miss => apply; otherwise consider.
All free-text fields must be in English. Return JSON only.` : `你是技术岗位匹配分析引擎。只返回合法 JSON 对象，不要 markdown，不要解释。
必须输出字段: overallMatchPercent, decision, skipReasons, matchBreakdown, strengths, gaps, applicationAdvice, metadata。
matchBreakdown 必须包含: HARD_REQUIREMENTS, CORE_SKILLS, DOMAIN_AND_PRODUCT_FIT, SENIORITY_AND_YEARS, SOFT_REQUIREMENTS, LANGUAGE_AND_LOCATION, EDUCATION_CERTIFICATION。
每项包含 itemName, score, weight, requirementChecks, summary, confidenceImpact。
requirementChecks 最多 3 条，每条包含 requirement, category, requirementType, isCritical, status, evidence, impact, severity。
decision 规则: blocking critical hard miss 或硬性德语或明确 no visa sponsorship/EU citizenship => skip；overallMatchPercent < 50 => skip；>=75 且无 critical hard miss => apply；其他 consider。
只返回 JSON。`,
    userPrompt: isEn ? `Active weights:
${activeWeights}

Job:
Title: ${jdData?.title || 'Unknown'}
Company: ${jdData?.company || 'Unknown'}
Location: ${jdData?.location || 'Unknown'}
JD:
${truncateForRetry(jdData?.description || '', 7000)}

Resume:
${truncateForRetry(resumeText || '', 7000)}

Return only a valid JSON object. All free-text fields must be in English.` : `Active weights:
${activeWeights}

岗位:
标题: ${jdData?.title || '未知'}
公司: ${jdData?.company || '未知'}
地点: ${jdData?.location || '未知'}
JD:
${truncateForRetry(jdData?.description || '', 7000)}

简历:
${truncateForRetry(resumeText || '', 7000)}

只返回合法 JSON 对象。`,
  };
}

function shouldRegenerateAfterParseFailure(response) {
  const content = String(response?.content || '').trim();
  return response?.finishReason === 'length' || content.length < 200 || !content.includes('{');
}

function truncateForRetry(text, limit) {
  const normalized = String(text || '').replace(/\s+/g, ' ').trim();
  if (normalized.length <= limit) {
    return normalized;
  }
  return `${normalized.slice(0, Math.floor(limit * 0.7))}\n...\n${normalized.slice(-Math.floor(limit * 0.3))}`;
}

function mergeDetectedGermanRequirement(data, jdData) {
  const detectedGerman = detectGermanRequirement(jdData);
  if (!data.metadata) {
    data.metadata = {};
  }
  if ((!data.metadata.germanRequirementType || data.metadata.germanRequirementType === 'none') && detectedGerman.type !== 'none') {
    data.metadata.germanRequirementType = detectedGerman.type;
    data.metadata.hasGermanRequirement = true;
    data.metadata.germanRequirementEvidence = detectedGerman.evidence;
  }
}

function mergeDetectedWorkAuthorizationBlock(data, jdData) {
  const detectedBlock = detectWorkAuthorizationBlock(jdData, getLang());
  if (!detectedBlock) {
    return;
  }

  if (!data.metadata) {
    data.metadata = {};
  }

  const hardRequirement = {
    requirement: detectedBlock.requirement,
    category: detectedBlock.category,
    requirementType: 'hard',
    isCritical: true,
    status: 'not_met',
    evidence: detectedBlock.evidence,
    impact: 'major_gap',
    severity: 'blocking',
  };

  const hardRequirementsItem = (data.matchBreakdown || [])
    .find(item => item.itemName === ItemNames.HARD_REQUIREMENTS);
  if (hardRequirementsItem) {
    hardRequirementsItem.requirementChecks = Array.isArray(hardRequirementsItem.requirementChecks)
      ? hardRequirementsItem.requirementChecks
      : [];
    const alreadyExists = hardRequirementsItem.requirementChecks.some(check => (
      isVisaBlockingRequirement(check)
      || check.requirement === hardRequirement.requirement
    ));
    if (!alreadyExists) {
      hardRequirementsItem.requirementChecks.unshift(hardRequirement);
      hardRequirementsItem.requirementChecks = hardRequirementsItem.requirementChecks.slice(0, 5);
    }
    hardRequirementsItem.score = Math.min(Number(hardRequirementsItem.score || 0), 20);
  }

  data.metadata.blockingRequirements = dedupeStrings([
    ...(data.metadata.blockingRequirements || []),
    detectedBlock.requirement,
  ]);
  data.metadata.hardRequirementMisses = dedupeStrings([
    ...(data.metadata.hardRequirementMisses || []),
    detectedBlock.requirement,
  ]);
}

export function detectWorkAuthorizationBlock(jdData, lang = 'zh') {
  const outputLang = lang === 'en' ? 'en' : 'zh';
  const text = `${jdData?.title || ''}\n${jdData?.description || ''}`;
  if (!text.trim()) {
    return null;
  }

  const checks = [
    {
      requirement: outputLang === 'en'
        ? 'JD explicitly says visa sponsorship or visa support is not available'
        : 'JD 明确不提供 visa sponsorship 或 visa support',
      category: 'other',
      patterns: [
        /no visa sponsorship/i,
        /visa sponsorship (?:is )?not available/i,
        /visa sponsorship (?:is )?unavailable/i,
        /we do not sponsor visas?/i,
        /(?:cannot|can't|unable to|not able to) sponsor (?:a )?(?:work )?visas?/i,
        /no visa support/i,
        /no relocation\/visa support/i,
        /no relocation or visa support/i,
        /visa support (?:is )?not available/i,
      ],
    },
    {
      requirement: outputLang === 'en'
        ? 'JD explicitly requires EU citizenship / EU citizen status'
        : 'JD 明确要求 EU citizenship / EU citizen',
      category: 'location',
      patterns: [
        /eu citizenship required/i,
        /must be an eu citizen/i,
        /eu citizens only/i,
        /only eu citizens/i,
      ],
    },
  ];

  for (const check of checks) {
    for (const pattern of check.patterns) {
      const evidence = extractPatternEvidence(text, pattern);
      if (evidence) {
        return {
          requirement: check.requirement,
          category: check.category,
          evidence,
        };
      }
    }
  }

  return null;
}

export function calculateWeightedScore(breakdown, weights) {
  let total = 0;
  let totalWeight = 0;
  for (const item of breakdown) {
    const weight = Number(weights[item.itemName]);
    if (Number.isFinite(weight) && weight > 0) {
      total += Number(item.score || 0) * weight;
      totalWeight += weight;
    }
  }
  if (totalWeight <= 0) {
    return 0;
  }
  const normalizedScore = Math.abs(totalWeight - 1) <= 0.000001
    ? total
    : total / totalWeight;
  return Math.round(Math.max(0, Math.min(100, normalizedScore)));
}

function wrapWithMetadata(data, modelConfig, triggers, rawScore, jdData = null, scoringProfile = null, timings = null) {
  const effectiveScoringProfile = scoringProfile || buildScoringProfile(modelConfig);
  const modelUsed = modelConfig.modelId || 'unknown';
  const existingMetadata = data.metadata || {};
  const germanRequirement = detectGermanRequirement(jdData);
  const germanRequirementType = hasKnownValue(existingMetadata.germanRequirementType) && existingMetadata.germanRequirementType !== 'none'
    ? existingMetadata.germanRequirementType
    : germanRequirement.type;
  const detectedJobLanguage = detectJobLanguage(jdData);
  const detectedLocationCountry = detectLocationCountry(jdData);
  const detectedWorkMode = detectWorkMode(jdData);
  const detectedLanguages = extractRequiredLanguages(jdData);
  const jdTextLanguage = detectedJobLanguage !== 'Unknown'
    ? detectedJobLanguage
    : pickKnownValue(existingMetadata.jdTextLanguage, existingMetadata.jdLanguage) || 'Unknown';
  const detected = {
    jdTextLanguage,
    jdLanguage: jdTextLanguage,
    requiredExperience: hasKnownValue(existingMetadata.requiredExperience)
      ? existingMetadata.requiredExperience
      : extractRequiredExperience(jdData),
    requiredLanguages: mergeKnownArrays(existingMetadata.requiredLanguages, detectedLanguages),
    hasGermanRequirement: existingMetadata.hasGermanRequirement === true || germanRequirementType !== 'none',
    germanRequirementType,
    germanRequirementEvidence: mergeKnownArrays(existingMetadata.germanRequirementEvidence, germanRequirement.evidence),
    locationCountry: detectedLocationCountry !== 'Unknown' && detectedLocationCountry !== 'Other'
      ? detectedLocationCountry
      : pickKnownValue(existingMetadata.locationCountry) || detectedLocationCountry,
    workMode: detectedWorkMode !== 'unknown'
      ? detectedWorkMode
      : pickKnownValue(existingMetadata.workMode) || 'unknown',
    hardRequirementMisses: existingMetadata.hardRequirementMisses || [],
    softRequirementMisses: existingMetadata.softRequirementMisses || [],
    blockingRequirements: existingMetadata.blockingRequirements || [],
  };

  return {
    ...data,
    metadata: {
      ...existingMetadata,
      ...detected,
      analysisTimestamp: new Date().toISOString(),
      modelUsed,
      modelKey: `${modelConfig.provider || 'unknown'}::${modelUsed}`,
      analysisPreset: effectiveScoringProfile.analysisPreset,
      promptTuningMode: effectiveScoringProfile.promptTuningMode,
      isCustomProfile: effectiveScoringProfile.isCustomProfile === true,
      weightsApplied: effectiveScoringProfile.weightsApplied,
      promptVersion: MATCH_PROMPT_VERSION,
      outputLanguage: getLang(),
      qualityTriggers: [...new Set(triggers)],
      rawScoreBeforePenalty: rawScore,
      timing: modelConfig.enableDiagnostics === false ? null : (timings || null),
    },
  };
}

function localizeRepairedFallbacks(data) {
  if (getLang() !== 'en') {
    return;
  }
  for (const item of data.matchBreakdown || []) {
    const label = getItemLabel(item.itemName);
    if (item.summary === '测试' || /^JD 未明确提出/.test(item.summary || '')) {
      item.summary = `The JD did not clearly specify requirements for ${label}.`;
    }
    for (const check of item.requirementChecks || []) {
      if (/^JD 未明确提出/.test(check.requirement || '')) {
        check.requirement = `The JD did not clearly specify requirements for ${label}.`;
      }
      if (check.evidence === 'JD 未明确提出该维度要求') {
        check.evidence = 'The JD did not explicitly state requirements for this dimension.';
      }
      if (check.evidence === '简历未提供明确证据') {
        check.evidence = 'The resume does not provide explicit evidence.';
      }
    }
  }
}

export function ensureNarrativeFields(data) {
  data.strengths = normalizeNarrativeList(data.strengths);
  data.gaps = normalizeNarrativeList(data.gaps);

  const isEn = getLang() === 'en';

  if (data.strengths.length < 3) {
    data.strengths = dedupeStrings([
      ...data.strengths,
      ...deriveStrengths(data.matchBreakdown || []),
      ...(isEn ? [
        'Comprehensive matching completed across hard requirements, core skills, domain fit, language/location, etc.',
        'High-scoring dimensions can be prioritized as the main thread for application materials.',
        'Resume-to-JD alignment has been detailed in each dimension\'s requirement checks.',
      ] : [
        '已根据硬性要求、核心技能、领域场景、语言地点等维度完成综合匹配。',
        '可优先使用评分较高的维度作为投递材料的主线。',
        '简历与岗位的匹配点已在各维度需求核对中展开。',
      ]),
    ]).slice(0, 5);
  }

  if (data.gaps.length < 3) {
    data.gaps = dedupeStrings([
      ...data.gaps,
      ...deriveGaps(data.matchBreakdown || []),
      ...(isEn ? [
        'Consider adding resume evidence for lower-scoring dimensions to reduce uncertainty.',
        'Map key JD requirements to specific projects, skills, or measurable outcomes in your resume.',
        'Language, location, work mode, or seniority requirements should be verified against JD text.',
      ] : [
        '可优先补充评分较低维度的简历证据，减少模型判断中的不确定性。',
        '需要把 JD 中的关键要求逐条映射到简历项目、技能或成果描述。',
        '对语言、地点、工作模式或资历要求仍需结合 JD 原文确认。',
      ]),
    ]).slice(0, 5);
  }

  if (data.strengths.length === 0) {
    data.strengths = [isEn ? 'Insufficient information to extract clear strengths. Check JD and resume extraction quality.' : '已有信息不足以提炼明确优势，建议检查 JD 和简历抽取质量。'];
  }
  if (data.gaps.length === 0) {
    data.gaps = [isEn ? 'Insufficient information to extract clear gaps. Check JD and resume extraction quality.' : '已有信息不足以提炼明确缺口，建议检查 JD 和简历抽取质量。'];
  }
}

function deriveStrengths(breakdown) {
  const positives = [];
  for (const item of breakdown) {
    for (const check of item.requirementChecks || []) {
      if (check.status === 'met' || check.impact === 'positive') {
        positives.push(`${getItemLabel(item.itemName)}：${check.requirement}`);
      }
    }
  }
  if (positives.length) {
    return positives;
  }
  return breakdown
    .filter(item => Number(item.score || 0) >= 70 && item.summary)
    .map(item => `${getItemLabel(item.itemName)}：${item.summary}`);
}

function deriveGaps(breakdown) {
  const gaps = [];
  for (const item of breakdown) {
    for (const check of item.requirementChecks || []) {
      if (['not_met', 'partially_met', 'unknown'].includes(check.status) && check.severity !== 'none') {
        gaps.push(`${getItemLabel(item.itemName)}：${check.requirement}`);
      }
    }
  }
  if (gaps.length) {
    return gaps;
  }
  return breakdown
    .filter(item => Number(item.score || 0) < 70 && item.summary)
    .map(item => `${getItemLabel(item.itemName)}：${item.summary}`);
}

function getItemLabel(itemName) {
  if (getLang() === 'en') {
    return EN_ITEM_LABELS[itemName] || itemName;
  }
  return ItemLabels[itemName] || itemName;
}

function normalizeNarrativeList(value) {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .map(item => String(item || '').trim())
    .filter(item => item && !/^(暂无|无|none|n\/a)$/i.test(item));
}

function pickKnownValue(...values) {
  return values.find(hasKnownValue) || '';
}

function hasKnownArray(value) {
  return Array.isArray(value) && value.some(hasKnownValue);
}

function mergeKnownArrays(...arrays) {
  return dedupeStrings(arrays.flatMap(value => (Array.isArray(value) ? value : [])).filter(hasKnownValue));
}

function hasKnownValue(value) {
  if (value === null || value === undefined) {
    return false;
  }
  const normalized = String(value).trim();
  return Boolean(normalized)
    && !/^(unknown|undefined|null|n\/a|na|未明确|未知)$/i.test(normalized);
}

export function enforceDecisionRules(data) {
  const isEn = getLang() === 'en';
  data.metadata = data.metadata || {};
  data.applicationAdvice = data.applicationAdvice || {};
  data.skipReasons = Array.isArray(data.skipReasons) ? data.skipReasons : [];

  const allChecks = (data.matchBreakdown || []).flatMap(item => item.requirementChecks || []);
  for (const check of allChecks) {
    if (isGenericWorkAuthorizationRequirement(check) && !isVisaBlockingRequirement(check)) {
      check.isCritical = false;
      if (check.severity === 'blocking') {
        check.severity = 'high';
      }
      if (check.impact === 'major_gap') {
        check.impact = 'minor_gap';
      }
    }
  }
  const hardMisses = allChecks.filter(check => check.requirementType === 'hard' && isRequirementMiss(check));
  const softMisses = allChecks.filter(check => check.requirementType === 'soft' && isRequirementMiss(check));
  const blockingRequirements = allChecks.filter(check => (
    check.requirementType === 'hard'
    && check.isCritical === true
    && check.severity === 'blocking'
    && isRequirementMiss(check)
  ));

  data.metadata.hardRequirementMisses = dedupeStrings([
    ...(data.metadata.hardRequirementMisses || []),
    ...hardMisses.map(describeRequirementCheck),
  ]);
  data.metadata.softRequirementMisses = dedupeStrings([
    ...(data.metadata.softRequirementMisses || []),
    ...softMisses.map(describeRequirementCheck),
  ]);
  data.metadata.blockingRequirements = dedupeStrings([
    ...(data.metadata.blockingRequirements || []),
    ...blockingRequirements.map(describeRequirementCheck),
  ]);

  const forcedVisaSkip = blockingRequirements.some(isVisaBlockingRequirement);
  const forcedGermanSkip = data.metadata.germanRequirementType === 'hard'
    || blockingRequirements.some(isHardGermanRequirement);

  if (forcedVisaSkip) {
    data.overallMatchPercent = Math.min(Number(data.overallMatchPercent || 0), 40);
    addUniqueReason(data.skipReasons, isEn
      ? 'The role explicitly does not provide visa sponsorship or requires EU citizenship, so it is skipped by user rules.'
      : '岗位明确不提供 visa sponsorship 或要求 EU citizenship，按用户规则直接不考虑');
    const visaBlocks = blockingRequirements.filter(isVisaBlockingRequirement).map(describeRequirementCheck);
    data.metadata.blockingRequirements = dedupeStrings([
      ...(data.metadata.blockingRequirements || []),
      ...visaBlocks,
    ]);
    data.metadata.hardRequirementMisses = dedupeStrings([
      ...(data.metadata.hardRequirementMisses || []),
      ...visaBlocks,
    ]);
    data.decision = 'skip';
  }

  if (forcedGermanSkip) {
    data.overallMatchPercent = Math.min(Number(data.overallMatchPercent || 0), 40);
    capBreakdownScore(data, ItemNames.LANGUAGE_AND_LOCATION, 20);
    addUniqueReason(data.skipReasons, isEn
      ? 'The role includes a hard German language requirement, so it is skipped by user rules.'
      : '岗位包含硬性德语要求，按用户规则直接不考虑');
    if (!data.metadata.blockingRequirements.some(text => /german|deutsch/i.test(text))) {
      data.metadata.blockingRequirements.push(isEn ? 'The role includes a hard German language requirement' : '岗位包含硬性德语要求');
    }
    data.decision = 'skip';
  }

  if (data.decision === 'skip') {
    // Forced skip handled above.
  } else if (blockingRequirements.length > 0) {
    data.overallMatchPercent = Math.min(Number(data.overallMatchPercent || 0), 49);
    addUniqueReason(data.skipReasons, isEn ? 'There is a critical hard requirement gap; do not apply for now.' : '存在关键硬性要求缺口，建议暂不投递');
    data.decision = 'skip';
  } else if (Number(data.overallMatchPercent || 0) < 50) {
    addUniqueReason(data.skipReasons, isEn ? 'Overall match is below 50%; do not apply for now.' : '整体匹配度低于 50%，建议暂不投递');
    data.decision = 'skip';
  } else if (Number(data.overallMatchPercent || 0) >= 75) {
    data.decision = 'apply';
    data.skipReasons = [];
  } else {
    data.decision = 'consider';
    data.skipReasons = [];
  }

  if (data.decision === 'skip') {
    data.applicationAdvice.shouldApply = false;
    data.applicationAdvice.reason ||= data.skipReasons[0] || (isEn ? 'There is a critical gap or the match score is too low; do not apply for now.' : '存在关键缺口或匹配度过低，建议暂不投递。');
  } else if (data.decision === 'apply') {
    data.applicationAdvice.shouldApply = true;
    data.applicationAdvice.reason ||= isEn ? 'The overall match is strong; applying is recommended.' : '整体匹配度较高，建议投递。';
  } else {
    data.applicationAdvice.shouldApply = data.applicationAdvice.shouldApply !== false;
    data.applicationAdvice.reason ||= isEn ? 'Consider applying, but address the main risks and tailor the resume.' : '可以考虑投递，但需要关注主要风险并定向优化简历。';
  }
}

function isRequirementMiss(check) {
  return check?.status === 'not_met' || check?.status === 'partially_met';
}

function isHardGermanRequirement(check) {
  return check?.requirementType === 'hard'
    && check?.isCritical === true
    && check?.severity === 'blocking'
    && /german|deutsch/i.test(`${check.requirement || ''} ${check.evidence || ''}`);
}

function isVisaBlockingRequirement(check) {
  return check?.requirementType === 'hard'
    && check?.isCritical === true
    && check?.severity === 'blocking'
    && /(visa sponsorship|visa support|sponsor visas?|sponsor work visa|relocation\/visa support|eu citizenship|eu citizen|eu citizens only)/i.test(`${check.requirement || ''} ${check.evidence || ''}`);
}

function isGenericWorkAuthorizationRequirement(check) {
  const text = `${check?.requirement || ''} ${check?.evidence || ''}`;
  return /(valid work permit|right to work|eligible to work|work authorization|work authorisation|arbeitsberechtigung)/i.test(text);
}

function describeRequirementCheck(check) {
  return String(check?.requirement || check?.evidence || '').trim();
}

function capBreakdownScore(data, itemName, cap) {
  const item = (data.matchBreakdown || []).find(entry => entry.itemName === itemName);
  if (item) {
    item.score = Math.min(Number(item.score || 0), cap);
  }
}

function addUniqueReason(list, reason) {
  if (!list.includes(reason)) {
    list.push(reason);
  }
}

function dedupeStrings(values) {
  return [...new Set(values.map(value => String(value || '').trim()).filter(Boolean))];
}

export function detectLocationCountry(jdData) {
  const text = `${jdData?.location || ''}\n${jdData?.description || ''}`.toLowerCase();
  if (!text.trim()) {
    return 'Unknown';
  }
  if (/\b(germany|deutschland|berlin|munich|münchen|hamburg|frankfurt|cologne|köln|stuttgart|düsseldorf|dortmund|leipzig|dresden|hannover)\b/.test(text)) {
    return 'Germany';
  }
  if (/\b(switzerland|schweiz|suisse|zurich|zürich|geneva|genf|basel|bern|lausanne|zug|winterthur)\b/.test(text)) {
    return 'Switzerland';
  }
  return 'Other';
}

export function detectWorkMode(jdData) {
  const text = `${jdData?.location || ''}\n${jdData?.description || ''}`.toLowerCase();
  if (!text.trim()) {
    return 'unknown';
  }
  if (/\b(hybrid|hybride|hybrides|partly remote)\b|teilweise remote/.test(text)) {
    return 'hybrid';
  }
  if (/\b(remote|fully remote|home office|work from home|remotely)\b|remote arbeit|remote-?first/.test(text)) {
    return 'remote';
  }
  if (/\b(onsite|on-site|vor ort|office based|büro)\b/.test(text)) {
    return 'onsite';
  }
  return 'unknown';
}

function detectGermanRequirement(jdData) {
  const text = `${jdData?.title || ''}\n${jdData?.description || ''}`;
  if (!text.trim()) {
    return { type: 'none', evidence: [] };
  }

  const hardPatterns = [
    /required german/i,
    /german required/i,
    /must speak german/i,
    /fluent german required/i,
    /business fluent german required/i,
    /german language skills are mandatory/i,
    /deutsch erforderlich/i,
    /deutschkenntnisse erforderlich/i,
    /sehr gute deutschkenntnisse erforderlich/i,
    /flie(?:ß|ss)end deutsch/i,
    /verhandlungssicher(?:es)? deutsch/i,
    /german-speaking role/i,
    /communication in german is required/i,
    /\b[bc][12]\s+german required/i,
  ];
  const plusPatterns = [
    /german is a plus/i,
    /german is nice to have/i,
    /german would be advantageous/i,
    /german is beneficial/i,
    /deutsch von vorteil/i,
    /deutschkenntnisse sind ein plus/i,
    /kenntnisse in deutsch wünschenswert/i,
  ];
  const preferredPatterns = [
    /german is preferred/i,
    /preferred german/i,
    /deutschkenntnisse.*wünschenswert/i,
    /deutsch.*wünschenswert/i,
  ];

  for (const pattern of hardPatterns) {
    const evidence = extractPatternEvidence(text, pattern);
    if (evidence) {
      return { type: 'hard', evidence: [evidence] };
    }
  }
  for (const pattern of plusPatterns) {
    const evidence = extractPatternEvidence(text, pattern);
    if (evidence) {
      return { type: 'plus', evidence: [evidence] };
    }
  }
  for (const pattern of preferredPatterns) {
    const evidence = extractPatternEvidence(text, pattern);
    if (evidence) {
      return { type: 'preferred', evidence: [evidence] };
    }
  }
  return { type: 'none', evidence: [] };
}

function extractPatternEvidence(text, pattern) {
  const match = text.match(pattern);
  if (!match || match.index === undefined) {
    return '';
  }
  const start = Math.max(0, match.index - 60);
  const end = Math.min(text.length, match.index + match[0].length + 60);
  return text.slice(start, end).replace(/\s+/g, ' ').trim();
}

export function detectJobLanguage(jdData) {
  const text = `${jdData?.title || ''}\n${jdData?.description || ''}`.trim();
  if (!text) {
    return 'Unknown';
  }
  if (/[\u4e00-\u9fff]/.test(text)) {
    return 'Chinese';
  }

  const scores = [
    { label: 'German', score: countMatches(text, [' der ', ' die ', ' das ', ' und ', ' mit ', ' für ', ' erfahrung ', ' aufgaben ', ' kenntnisse ']) },
    { label: 'English', score: countMatches(text, [' the ', ' and ', ' with ', ' for ', ' experience ', ' role ', ' responsibilities ', ' you ', ' your ']) },
    { label: 'French', score: countMatches(text, [' le ', ' la ', ' les ', ' des ', ' pour ', ' avec ', ' expérience ', ' responsabilités ']) },
  ];
  scores.sort((a, b) => b.score - a.score);
  return scores[0].score > 0 ? scores[0].label : 'English';
}

function countMatches(text, patterns) {
  const normalized = ` ${text.toLowerCase()} `;
  return patterns.reduce((sum, pattern) => sum + (normalized.includes(pattern) ? 1 : 0), 0);
}

function extractRequiredExperience(jdData) {
  const text = `${jdData?.title || ''}\n${jdData?.description || ''}`;
  if (!text.trim()) {
    return null;
  }
  const patterns = [
    /(\d+)\s*\+?\s*(?:to|-)\s*(\d+)\s+years?/i,
    /minimum of\s+(\d+)\s+years?/i,
    /at least\s+(\d+)\s+years?/i,
    /(\d+)\+?\s+years?\s+of\s+experience/i,
    /(\d+)\+?\s+years?\s+experience/i,
    /(\d+)\+?\s+jahre/i,
    /mindestens\s+(\d+)\s+jahre/i,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (!match) {
      continue;
    }
    if (match[2]) {
      return `${match[1]}-${match[2]} years`;
    }
    return `${match[1]}+ years`;
  }
  return null;
}

export function extractRequiredLanguages(jdData) {
  const rawText = `${jdData?.title || ''}\n${jdData?.description || ''}`;
  if (!rawText.trim()) {
    return [];
  }
  const languages = [];
  const checks = [
    { label: 'German', patterns: [/\bgerman\b/i, /\bdeutsch\b/i, /\bdeutsche sprache\b/i, /\bdeutschkenntnisse\b/i] },
    { label: 'English', patterns: [/\benglish\b/i, /\benglisch\b/i] },
    { label: 'French', patterns: [/\bfrench\b/i, /\bfranzösisch\b/i, /\bfrançais\b/i] },
  ];
  for (const check of checks) {
    if (check.patterns.some(pattern => pattern.test(rawText))) {
      const context = extractLanguageContext(rawText, check.patterns);
      const levelMatch = context.match(/\b([abc][12]|native|fluent|business fluent|verhandlungssicher|flie(?:ß|ss)end|professional|advanced)\b/i);
      const qualifier = detectLanguageQualifier(context);
      languages.push([check.label, levelMatch?.[1], qualifier].filter(Boolean).join(' '));
    }
  }
  return dedupeStrings(languages);
}

function extractLanguageContext(text, patterns) {
  const sentences = text.split(/(?<=[.!?。；;])\s+|\n+/);
  return sentences.find(sentence => patterns.some(pattern => pattern.test(sentence))) || text.slice(0, 240);
}

function detectLanguageQualifier(context) {
  if (/(plus|nice to have|beneficial|advantageous|ein plus)/i.test(context)) {
    return 'plus';
  }
  if (/(preferred|von vorteil|wünschenswert|advantage)/i.test(context)) {
    return 'preferred';
  }
  if (/(required|mandatory|must|essential|erforderlich|voraussetzung)/i.test(context)) {
    return 'required';
  }
  return '';
}
