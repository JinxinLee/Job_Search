import {
  ConfidenceImpact,
  DEFAULT_MATCH_WEIGHTS,
  ItemLabels,
  ItemNames,
  LEGACY_ITEM_NAME_ALIASES,
  SCORING_ITEM_ORDER,
} from './constants.js';

const VALID_CONFIDENCE_IMPACTS = new Set(Object.values(ConfidenceImpact));
const VALID_ITEM_NAMES = SCORING_ITEM_ORDER;
const VALID_COUNTRIES = new Set(['Germany', 'Switzerland', 'Other', 'Unknown']);
const VALID_DECISIONS = new Set(['apply', 'consider', 'skip']);
const VALID_REQUIREMENT_CATEGORIES = new Set([
  'skill',
  'experience',
  'seniority',
  'domain',
  'language',
  'location',
  'education',
  'certification',
  'work_mode',
  'other',
]);
const VALID_REQUIREMENT_TYPES = new Set(['hard', 'soft', 'unclear']);
const VALID_REQUIREMENT_STATUSES = new Set(['met', 'partially_met', 'not_met', 'unknown']);
const VALID_REQUIREMENT_IMPACTS = new Set(['positive', 'minor_gap', 'major_gap', 'neutral']);
const VALID_REQUIREMENT_SEVERITIES = new Set(['none', 'low', 'medium', 'high', 'blocking']);
const VALID_GERMAN_REQUIREMENT_TYPES = new Set(['none', 'hard', 'plus', 'preferred', 'soft', 'unclear']);
const VALID_WORK_MODES = new Set(['remote', 'hybrid', 'onsite', 'unknown']);

export function safeParseJSON(raw) {
  if (!raw || typeof raw !== 'string') {
    return null;
  }

  const candidates = buildJSONCandidates(raw);

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed;
      }
    } catch {
      // Try the next candidate.
    }
  }

  return null;
}

function buildJSONCandidates(raw) {
  const normalized = normalizeJSONLikeText(raw);
  const candidates = [];

  addCandidate(candidates, normalized);

  const fencedMatches = [...normalized.matchAll(/```(?:json|JSON)?\s*([\s\S]*?)```/g)];
  for (const match of fencedMatches) {
    addCandidate(candidates, match[1]);
  }

  const balanced = extractBalancedJSONObject(normalized);
  if (balanced) {
    addCandidate(candidates, balanced);
  }

  return candidates.flatMap(candidate => {
    const repaired = repairJSONCandidate(candidate);
    return candidate === repaired ? [candidate] : [candidate, repaired];
  });
}

function addCandidate(candidates, value) {
  const candidate = String(value || '').trim();
  if (candidate && !candidates.includes(candidate)) {
    candidates.push(candidate);
  }
}

function normalizeJSONLikeText(raw) {
  return String(raw || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```$/i, '')
    .trim();
}

function extractBalancedJSONObject(text) {
  const start = text.indexOf('{');
  if (start < 0) {
    return '';
  }

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = start; index < text.length; index += 1) {
    const char = text[index];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === '\\') {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }

    if (char === '"') {
      inString = true;
    } else if (char === '{') {
      depth += 1;
    } else if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        return text.slice(start, index + 1);
      }
    }
  }

  return '';
}

function repairJSONCandidate(candidate) {
  return String(candidate || '')
    .trim()
    .replace(/^\s*json\s*[:：]\s*/i, '')
    .replace(/,\s*([}\]])/g, '$1')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
}

export function validateAndRepair(result, weights = {}) {
  const errors = [];
  const repaired = result && typeof result === 'object' ? { ...result } : {};

  repaired.matchBreakdown = normalizeBreakdown(repaired.matchBreakdown, weights, errors);
  repaired.overallMatchPercent = clampScore(repaired.overallMatchPercent);
  repaired.decision = normalizeDecision(repaired.decision);
  repaired.skipReasons = normalizeStringArray(repaired.skipReasons, 5);
  repaired.strengths = normalizeStringArray(repaired.strengths, 5);
  repaired.gaps = normalizeStringArray(repaired.gaps, 5);
  repaired.applicationAdvice = normalizeApplicationAdvice(repaired.applicationAdvice, repaired.decision);
  repaired.metadata = normalizeMetadata(repaired.metadata);

  if (!Number.isFinite(Number(result?.overallMatchPercent))) {
    errors.push('overallMatchPercent is missing or invalid.');
  }

  return {
    valid: errors.length === 0,
    data: repaired,
    errors,
  };
}

export function buildFallbackResult(reason = '分析失败。') {
  return {
    overallMatchPercent: 0,
    decision: 'skip',
    skipReasons: [reason],
    matchBreakdown: VALID_ITEM_NAMES.map(itemName => ({
      itemName,
      score: 0,
      weight: DEFAULT_MATCH_WEIGHTS[itemName] || 0,
      requirementChecks: [createFallbackRequirementCheck(reason)],
      summary: reason,
      confidenceImpact: ConfidenceImpact.LOWER,
      // Deprecated compatibility fields for older cached UI payloads.
      evidence: [reason],
      prosCons: {
        strengths: [],
        gaps: [reason],
      },
    })),
    strengths: [],
    gaps: [reason],
    applicationAdvice: {
      shouldApply: false,
      reason,
      resumeTailoringTips: [],
    },
    metadata: {
      jdTextLanguage: 'Unknown',
      jdLanguage: 'Unknown',
      requiredExperience: null,
      requiredLanguages: [],
      hasGermanRequirement: false,
      germanRequirementType: 'none',
      germanRequirementEvidence: [],
      locationCountry: 'Unknown',
      workMode: 'unknown',
      hardRequirementMisses: [],
      softRequirementMisses: [],
      blockingRequirements: [],
    },
  };
}

function normalizeBreakdown(rawBreakdown, weights, errors) {
  const resolvedWeights = resolveWeights(weights);
  const byName = new Map();
  if (Array.isArray(rawBreakdown)) {
    for (const item of rawBreakdown) {
      if (!item || typeof item !== 'object') {
        continue;
      }
      const itemName = normalizeItemName(item.itemName);
      if (itemName) {
        byName.set(itemName, { ...item, itemName });
      }
    }
  } else {
    errors.push('matchBreakdown is missing.');
  }

  return VALID_ITEM_NAMES.map(itemName => {
    const item = byName.get(itemName) || {};
    if (!byName.has(itemName)) {
      errors.push(`matchBreakdown missing ${itemName}.`);
    }
    const requirementChecks = normalizeRequirementChecks(item, itemName);
    const prosCons = item.prosCons && typeof item.prosCons === 'object' ? item.prosCons : {};
    const evidence = requirementChecks
      .map(check => check.evidence)
      .filter(Boolean)
      .slice(0, 6);

    return {
      itemName,
      score: clampScore(item.score),
      weight: resolvedWeights[itemName],
      requirementChecks,
      summary: normalizeText(item.summary) || normalizeStringArray(item.evidence).join('；'),
      confidenceImpact: VALID_CONFIDENCE_IMPACTS.has(item.confidenceImpact)
        ? item.confidenceImpact
        : ConfidenceImpact.NONE,
      // Deprecated compatibility fields. New rendering and scoring should use requirementChecks/summary.
      evidence,
      prosCons: {
        strengths: normalizeStringArray(prosCons.strengths),
        gaps: normalizeStringArray(prosCons.gaps),
      },
    };
  });
}

function normalizeRequirementChecks(item = {}, itemName = '') {
  const rawChecks = Array.isArray(item.requirementChecks) ? item.requirementChecks : [];
  const checks = rawChecks
    .map(normalizeRequirementCheck)
    .filter(Boolean)
    .slice(0, 5);

  if (checks.length) {
    return checks;
  }

  const legacyEvidence = normalizeStringArray(item.evidence);
  const legacyChecks = legacyEvidence.map(text => ({
    requirement: text,
    category: 'other',
    requirementType: 'unclear',
    isCritical: false,
    status: 'unknown',
    evidence: text,
    impact: 'neutral',
    severity: 'medium',
  }));
  if (legacyChecks.length) {
    return legacyChecks;
  }

  return [createUnspecifiedRequirementCheck(itemName)];
}

function normalizeRequirementCheck(raw) {
  if (!raw || typeof raw !== 'object') {
    return null;
  }

  const requirement = normalizeText(raw.requirement || raw.text || raw.name);
  const evidence = normalizeText(raw.evidence) || '简历未提供明确证据';
  if (!requirement && !evidence) {
    return null;
  }

  const requirementType = normalizeEnum(raw.requirementType, VALID_REQUIREMENT_TYPES, 'unclear');
  const status = normalizeEnum(raw.status, VALID_REQUIREMENT_STATUSES, 'unknown');
  const impact = normalizeEnum(raw.impact, VALID_REQUIREMENT_IMPACTS, inferImpact(status));
  const severity = normalizeEnum(raw.severity, VALID_REQUIREMENT_SEVERITIES, inferSeverity(status, impact));
  const isCritical = raw.isCritical === true || (requirementType === 'hard' && severity === 'blocking');
  const consistent = normalizeRequirementConsistency({
    requirementType,
    status,
    impact,
    severity,
    isCritical,
  });

  return {
    requirement: requirement || evidence,
    category: normalizeEnum(raw.category, VALID_REQUIREMENT_CATEGORIES, 'other'),
    requirementType: consistent.requirementType,
    isCritical: consistent.isCritical,
    status: consistent.status,
    evidence,
    impact: consistent.impact,
    severity: consistent.severity,
  };
}

function createFallbackRequirementCheck(reason) {
  return {
    requirement: reason,
    category: 'other',
    requirementType: 'unclear',
    isCritical: false,
    status: 'unknown',
    evidence: reason,
    impact: 'neutral',
    severity: 'medium',
  };
}

function createUnspecifiedRequirementCheck(itemName) {
  return {
    requirement: `JD 未明确提出${ItemLabels[itemName] || '该维度'}要求`,
    category: defaultCategoryForItem(itemName),
    requirementType: 'unclear',
    isCritical: false,
    status: 'unknown',
    evidence: 'JD 未明确提出该维度要求',
    impact: 'neutral',
    severity: 'low',
  };
}

function defaultCategoryForItem(itemName) {
  const map = {
    [ItemNames.HARD_REQUIREMENTS]: 'other',
    [ItemNames.CORE_SKILLS]: 'skill',
    [ItemNames.DOMAIN_AND_PRODUCT_FIT]: 'domain',
    [ItemNames.SENIORITY_AND_YEARS]: 'seniority',
    [ItemNames.SOFT_REQUIREMENTS]: 'other',
    [ItemNames.LANGUAGE_AND_LOCATION]: 'language',
    [ItemNames.EDUCATION_CERTIFICATION]: 'education',
  };
  return map[itemName] || 'other';
}

function normalizeMetadata(metadata = {}) {
  const requiredLanguages = Array.isArray(metadata.requiredLanguages)
    ? metadata.requiredLanguages
        .map(item => {
          if (typeof item === 'string') {
            return item;
          }
          if (item && typeof item === 'object') {
            const language = item.language || item.name || '';
            const level = item.level || '';
            return [language, level].filter(Boolean).join(' ');
          }
          return '';
        })
        .filter(Boolean)
    : [];

  const country = VALID_COUNTRIES.has(metadata.locationCountry)
    ? metadata.locationCountry
    : VALID_COUNTRIES.has(metadata.country)
      ? metadata.country
      : 'Unknown';

  const jdTextLanguage = metadata.jdTextLanguage || metadata.jdLanguage || 'Unknown';

  return {
    jdTextLanguage,
    jdLanguage: jdTextLanguage,
    requiredExperience: metadata.requiredExperience ?? null,
    requiredLanguages,
    hasGermanRequirement: metadata.hasGermanRequirement === true,
    germanRequirementType: normalizeEnum(metadata.germanRequirementType, VALID_GERMAN_REQUIREMENT_TYPES, 'none'),
    germanRequirementEvidence: normalizeStringArray(metadata.germanRequirementEvidence),
    locationCountry: country,
    workMode: normalizeEnum(metadata.workMode, VALID_WORK_MODES, 'unknown'),
    hardRequirementMisses: normalizeRequirementMisses(metadata.hardRequirementMisses),
    softRequirementMisses: normalizeRequirementMisses(metadata.softRequirementMisses),
    blockingRequirements: normalizeRequirementMisses(metadata.blockingRequirements),
  };
}

function normalizeApplicationAdvice(advice = {}, decision = 'consider') {
  const normalized = advice && typeof advice === 'object' ? advice : {};
  const shouldApply = decision === 'skip'
    ? false
    : decision === 'apply'
      ? true
      : normalized.shouldApply !== false;

  return {
    shouldApply,
    reason: normalizeText(normalized.reason) || defaultAdviceReason(decision),
    resumeTailoringTips: normalizeStringArray(normalized.resumeTailoringTips, 5),
  };
}

function normalizeDecision(value) {
  return VALID_DECISIONS.has(value) ? value : 'consider';
}

function normalizeItemName(value) {
  if (VALID_ITEM_NAMES.includes(value)) {
    return value;
  }
  if (LEGACY_ITEM_NAME_ALIASES[value]) {
    return LEGACY_ITEM_NAME_ALIASES[value];
  }
  const labelMatch = Object.entries(ItemLabels).find(([, label]) => label === value);
  return labelMatch?.[0] || null;
}

function normalizeRequirementMisses(value) {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .map(item => {
      if (typeof item === 'string') {
        return item.trim();
      }
      if (item && typeof item === 'object') {
        return normalizeText(item.requirement || item.text || item.evidence || item.reason);
      }
      return '';
    })
    .filter(Boolean)
    .slice(0, 5);
}

function normalizeStringArray(value, maxItems = 12) {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .map(item => String(item || '').trim())
    .filter(Boolean)
    .slice(0, maxItems);
}

function normalizeText(value) {
  return String(value || '').trim();
}

function normalizeEnum(value, validValues, fallback) {
  return validValues.has(value) ? value : fallback;
}

function inferImpact(status) {
  if (status === 'met') {
    return 'positive';
  }
  if (status === 'partially_met') {
    return 'minor_gap';
  }
  if (status === 'not_met') {
    return 'major_gap';
  }
  return 'neutral';
}

function inferSeverity(status, impact) {
  if (status === 'met' || impact === 'positive') {
    return 'none';
  }
  if (impact === 'major_gap') {
    return 'high';
  }
  if (status === 'partially_met' || impact === 'minor_gap') {
    return 'medium';
  }
  return 'low';
}

function normalizeRequirementConsistency(check) {
  const normalized = { ...check };

  if (normalized.status === 'met') {
    normalized.severity = 'none';
    if (normalized.impact !== 'neutral') {
      normalized.impact = 'positive';
    }
    if (normalized.requirementType !== 'hard') {
      normalized.isCritical = false;
    }
    return normalized;
  }

  if (normalized.status === 'partially_met') {
    if (!['low', 'medium'].includes(normalized.severity)) {
      normalized.severity = 'medium';
    }
    if (!['minor_gap', 'neutral'].includes(normalized.impact)) {
      normalized.impact = 'minor_gap';
    }
  }

  if (normalized.status === 'unknown') {
    if (!['low', 'medium'].includes(normalized.severity)) {
      normalized.severity = 'medium';
    }
    if (!['neutral', 'minor_gap'].includes(normalized.impact)) {
      normalized.impact = 'neutral';
    }
    normalized.isCritical = false;
  }

  if (normalized.status === 'not_met') {
    if (!['medium', 'high', 'blocking'].includes(normalized.severity)) {
      normalized.severity = 'medium';
    }
    if (normalized.impact !== 'neutral') {
      normalized.impact = 'major_gap';
    }
  }

  if (normalized.requirementType === 'soft') {
    normalized.isCritical = false;
    if (normalized.severity === 'blocking') {
      normalized.severity = normalized.status === 'not_met' ? 'high' : 'medium';
    }
  }

  if (normalized.requirementType === 'unclear' && normalized.severity === 'blocking') {
    normalized.severity = 'high';
    normalized.isCritical = false;
  }

  if (normalized.severity === 'blocking') {
    if (normalized.status !== 'not_met' || normalized.requirementType !== 'hard' || normalized.isCritical !== true) {
      normalized.severity = normalized.status === 'not_met' ? 'high' : 'medium';
    } else {
      normalized.impact = 'major_gap';
      normalized.isCritical = true;
    }
  }

  return normalized;
}

function resolveWeights(weights = {}) {
  const resolved = {};
  let total = 0;
  for (const itemName of VALID_ITEM_NAMES) {
    const value = Number(weights?.[itemName]);
    resolved[itemName] = Number.isFinite(value) && value > 0
      ? value
      : DEFAULT_MATCH_WEIGHTS[itemName];
    total += Number(resolved[itemName] || 0);
  }

  if (total <= 0) {
    return { ...DEFAULT_MATCH_WEIGHTS };
  }
  return resolved;
}

function defaultAdviceReason(decision) {
  if (decision === 'apply') {
    return '整体匹配度较高，建议投递。';
  }
  if (decision === 'skip') {
    return '存在关键缺口或匹配度过低，建议暂不投递。';
  }
  return '可以考虑投递，但需要关注主要风险并定向优化简历。';
}

function clampScore(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return 0;
  }
  return Math.max(0, Math.min(100, Math.round(numeric)));
}
