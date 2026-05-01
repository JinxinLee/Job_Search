import {
  ANALYSIS_PRESET_OPTIONS,
  DEFAULT_ANALYSIS_PRESET,
  DEFAULT_MODEL_CONFIG,
  ItemLabels,
  PRESET_WEIGHT_PROFILES,
  SCORING_ITEM_ORDER,
} from './constants.js';

export function getPresetOptionMap() {
  return ANALYSIS_PRESET_OPTIONS.reduce((acc, option) => {
    acc[option.id] = option;
    return acc;
  }, {});
}

export function getPresetLabel(presetId) {
  return getPresetOptionMap()[presetId]?.label
    || getPresetOptionMap()[DEFAULT_ANALYSIS_PRESET]?.label
    || '平衡评估';
}

export function getPresetWeights(presetId = DEFAULT_ANALYSIS_PRESET) {
  return {
    ...(PRESET_WEIGHT_PROFILES[presetId] || PRESET_WEIGHT_PROFILES[DEFAULT_ANALYSIS_PRESET]),
  };
}

export function sanitizeCustomWeights(weights) {
  const sanitized = {};
  for (const itemName of SCORING_ITEM_ORDER) {
    const value = Number.parseFloat(readWeightValue(weights, itemName));
    if (Number.isFinite(value) && value > 0) {
      sanitized[itemName] = value;
    }
  }
  return sanitized;
}

export function normalizeWeights(weights) {
  const filtered = {};
  let total = 0;

  for (const itemName of SCORING_ITEM_ORDER) {
    const raw = Number.parseFloat(readWeightValue(weights, itemName));
    const value = Number.isFinite(raw) && raw > 0 ? raw : 0;
    filtered[itemName] = value;
    total += value;
  }

  if (total <= 0) {
    return getPresetWeights(DEFAULT_ANALYSIS_PRESET);
  }

  const normalized = {};
  for (const itemName of SCORING_ITEM_ORDER) {
    normalized[itemName] = Number((filtered[itemName] / total).toFixed(6));
  }
  return normalized;
}

function readWeightValue(weights, itemName) {
  return weights?.[itemName] ?? weights?.[ItemLabels[itemName]];
}

export function hasCustomWeights(config) {
  return config?.useCustomWeights === true
    && Object.keys(sanitizeCustomWeights(config?.customWeights)).length > 0;
}

export function getEffectiveWeights(config) {
  const source = hasCustomWeights(config)
    ? sanitizeCustomWeights(config.customWeights)
    : getPresetWeights(config?.analysisPreset || DEFAULT_ANALYSIS_PRESET);
  return normalizeWeights(source);
}

export function buildScoringProfile(config) {
  const presetId = config?.analysisPreset || DEFAULT_ANALYSIS_PRESET;
  const promptTuningMode = config?.promptTuningMode || presetId;
  return {
    analysisPreset: presetId,
    promptTuningMode,
    isCustomProfile: hasCustomWeights(config),
    additionalPromptInstructions: typeof config?.additionalPromptInstructions === 'string'
      ? config.additionalPromptInstructions.trim()
      : '',
    customPromptTemplate: typeof config?.customPromptTemplate === 'string'
      ? config.customPromptTemplate.trim()
      : '',
    weightsApplied: getEffectiveWeights(config),
  };
}

export function normalizeBaseUrl(baseUrl = '') {
  const trimmed = String(baseUrl || '').trim();
  if (!trimmed) {
    return '';
  }

  try {
    const url = new URL(trimmed);
    const normalizedPath = url.pathname.replace(/\/+$/, '');
    return `${url.origin}${normalizedPath}`;
  } catch {
    return trimmed.replace(/\/+$/, '');
  }
}

export function buildModelKey(config = DEFAULT_MODEL_CONFIG) {
  return [
    config?.provider || DEFAULT_MODEL_CONFIG.provider,
    normalizeBaseUrl(config?.baseUrl || DEFAULT_MODEL_CONFIG.baseUrl),
    config?.modelId || DEFAULT_MODEL_CONFIG.modelId,
  ].join('::');
}

function sortKeysDeep(value) {
  if (Array.isArray(value)) {
    return value.map(sortKeysDeep);
  }
  if (value && typeof value === 'object') {
    return Object.keys(value).sort().reduce((acc, key) => {
      acc[key] = sortKeysDeep(value[key]);
      return acc;
    }, {});
  }
  return value;
}

export async function hashValue(value) {
  const normalized = JSON.stringify(sortKeysDeep(value));
  const buffer = new TextEncoder().encode(normalized);
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest))
    .map(byte => byte.toString(16).padStart(2, '0'))
    .join('');
}

export async function buildCacheContext(config, resumeHash, promptVersion = 'v1') {
  const scoringProfile = buildScoringProfile(config);
  const modelKey = buildModelKey(config);
  return {
    resumeHash,
    promptVersion,
    modelKey,
    modelKeyHash: await hashValue(modelKey),
    scoringProfile,
    scoringProfileHash: await hashValue({
      analysisPreset: scoringProfile.analysisPreset,
      promptTuningMode: scoringProfile.promptTuningMode,
      isCustomProfile: scoringProfile.isCustomProfile,
      additionalPromptInstructions: scoringProfile.additionalPromptInstructions,
      customPromptTemplate: scoringProfile.customPromptTemplate,
      weightsApplied: scoringProfile.weightsApplied,
    }),
  };
}
