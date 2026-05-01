export const Actions = Object.freeze({
  JD_EXTRACTED: 'JD_EXTRACTED',
  JD_EXTRACT_FAILED: 'JD_EXTRACT_FAILED',
  GET_JOB_LIST: 'GET_JOB_LIST',
  FOCUS_JOB: 'FOCUS_JOB',
  INJECT_SCORE: 'INJECT_SCORE',
  REFRESH_SCORES: 'REFRESH_SCORES',
  RESUME_UPLOADED: 'RESUME_UPLOADED',
  CLEAR_RESUME: 'CLEAR_RESUME',
  START_ANALYSIS: 'START_ANALYSIS',
  START_BATCH_ANALYSIS: 'START_BATCH_ANALYSIS',
  UPDATE_CONFIG: 'UPDATE_CONFIG',
  GET_CONFIG: 'GET_CONFIG',
  GET_JD_DATA: 'GET_JD_DATA',
  GET_CACHED_SCORES: 'GET_CACHED_SCORES',
  TEST_CONNECTION: 'TEST_CONNECTION',
  GET_POSITION_LIBRARY: 'GET_POSITION_LIBRARY',
  GET_MANUAL_JOBS: 'GET_MANUAL_JOBS',
  UPSERT_MANUAL_JOB: 'UPSERT_MANUAL_JOB',
  DELETE_MANUAL_JOB: 'DELETE_MANUAL_JOB',
  START_MANUAL_ANALYSIS: 'START_MANUAL_ANALYSIS',
  DETECT_INSERTED_JOB: 'DETECT_INSERTED_JOB',
  TOGGLE_SAVE_POSITION: 'TOGGLE_SAVE_POSITION',
  DELETE_HISTORY_ENTRY: 'DELETE_HISTORY_ENTRY',
  DELETE_SAVED_POSITION: 'DELETE_SAVED_POSITION',
  ANALYSIS_PROGRESS: 'ANALYSIS_PROGRESS',
  ANALYSIS_RESULT: 'ANALYSIS_RESULT',
  ANALYSIS_ERROR: 'ANALYSIS_ERROR',
  CONFIG_LOADED: 'CONFIG_LOADED',
  JD_DATA: 'JD_DATA',
});

export const ConfidenceImpact = Object.freeze({
  RAISE: 'raise',
  LOWER: 'lower',
  NONE: 'none',
});

export const ItemNames = Object.freeze({
  HARD_REQUIREMENTS: 'HARD_REQUIREMENTS',
  CORE_SKILLS: 'CORE_SKILLS',
  DOMAIN_AND_PRODUCT_FIT: 'DOMAIN_AND_PRODUCT_FIT',
  SENIORITY_AND_YEARS: 'SENIORITY_AND_YEARS',
  SOFT_REQUIREMENTS: 'SOFT_REQUIREMENTS',
  LANGUAGE_AND_LOCATION: 'LANGUAGE_AND_LOCATION',
  EDUCATION_CERTIFICATION: 'EDUCATION_CERTIFICATION',
});

export const ItemLabels = Object.freeze({
  [ItemNames.HARD_REQUIREMENTS]: '硬性要求',
  [ItemNames.CORE_SKILLS]: '核心技能',
  [ItemNames.DOMAIN_AND_PRODUCT_FIT]: '领域与业务匹配',
  [ItemNames.SENIORITY_AND_YEARS]: '资历与年限',
  [ItemNames.SOFT_REQUIREMENTS]: '软性/加分要求',
  [ItemNames.LANGUAGE_AND_LOCATION]: '语言与地点',
  [ItemNames.EDUCATION_CERTIFICATION]: '学历与认证',
});

export const LEGACY_ITEM_NAME_ALIASES = Object.freeze({
  硬性要求: ItemNames.HARD_REQUIREMENTS,
  核心技能: ItemNames.CORE_SKILLS,
  领域与业务匹配: ItemNames.DOMAIN_AND_PRODUCT_FIT,
  资历与年限: ItemNames.SENIORITY_AND_YEARS,
  '软性/加分要求': ItemNames.SOFT_REQUIREMENTS,
  语言与地点: ItemNames.LANGUAGE_AND_LOCATION,
  学历与认证: ItemNames.EDUCATION_CERTIFICATION,
});

export const ScoringPresets = Object.freeze({
  STRICT: 'strict',
  BALANCED: 'balanced',
  POTENTIAL: 'potential',
});

export const PromptTuningModes = Object.freeze({
  STRICT: 'strict',
  BALANCED: 'balanced',
  POTENTIAL: 'potential',
});

export const ErrorTypes = Object.freeze({
  CONFIG_MISSING: 'CONFIG_MISSING',
  AUTH_FAILED: 'AUTH_FAILED',
  MODEL_NOT_FOUND: 'MODEL_NOT_FOUND',
  RATE_LIMITED: 'RATE_LIMITED',
  NETWORK_FAILED: 'NETWORK_FAILED',
  LINKEDIN_CONTEXT_UNAVAILABLE: 'LINKEDIN_CONTEXT_UNAVAILABLE',
  JD_EXTRACTION_FAILED: 'JD_EXTRACTION_FAILED',
  RESUME_PARSE_FAILED: 'RESUME_PARSE_FAILED',
  MODEL_OUTPUT_INVALID: 'MODEL_OUTPUT_INVALID',
  CACHE_MISMATCH: 'CACHE_MISMATCH',
  UNKNOWN_ERROR: 'UNKNOWN_ERROR',
});

export const DEFAULT_ANALYSIS_PRESET = ScoringPresets.BALANCED;

export const PRESET_WEIGHT_PROFILES = Object.freeze({
  [ScoringPresets.STRICT]: Object.freeze({
    [ItemNames.HARD_REQUIREMENTS]: 0.40,
    [ItemNames.CORE_SKILLS]: 0.20,
    [ItemNames.SENIORITY_AND_YEARS]: 0.15,
    [ItemNames.LANGUAGE_AND_LOCATION]: 0.15,
    [ItemNames.DOMAIN_AND_PRODUCT_FIT]: 0.05,
    [ItemNames.SOFT_REQUIREMENTS]: 0.03,
    [ItemNames.EDUCATION_CERTIFICATION]: 0.02,
  }),
  [ScoringPresets.BALANCED]: Object.freeze({
    [ItemNames.HARD_REQUIREMENTS]: 0.35,
    [ItemNames.CORE_SKILLS]: 0.22,
    [ItemNames.SENIORITY_AND_YEARS]: 0.13,
    [ItemNames.LANGUAGE_AND_LOCATION]: 0.12,
    [ItemNames.DOMAIN_AND_PRODUCT_FIT]: 0.08,
    [ItemNames.SOFT_REQUIREMENTS]: 0.06,
    [ItemNames.EDUCATION_CERTIFICATION]: 0.04,
  }),
  [ScoringPresets.POTENTIAL]: Object.freeze({
    [ItemNames.HARD_REQUIREMENTS]: 0.30,
    [ItemNames.CORE_SKILLS]: 0.20,
    [ItemNames.SENIORITY_AND_YEARS]: 0.10,
    [ItemNames.LANGUAGE_AND_LOCATION]: 0.12,
    [ItemNames.DOMAIN_AND_PRODUCT_FIT]: 0.12,
    [ItemNames.SOFT_REQUIREMENTS]: 0.12,
    [ItemNames.EDUCATION_CERTIFICATION]: 0.04,
  }),
});

export const DEFAULT_MATCH_WEIGHTS = PRESET_WEIGHT_PROFILES[ScoringPresets.BALANCED];

export const ANALYSIS_PRESET_OPTIONS = Object.freeze([
  { id: ScoringPresets.STRICT, label: '严格匹配' },
  { id: ScoringPresets.BALANCED, label: '平衡评估' },
  { id: ScoringPresets.POTENTIAL, label: '潜力优先' },
]);

export const SCORING_ITEM_ORDER = Object.freeze([
  ItemNames.HARD_REQUIREMENTS,
  ItemNames.CORE_SKILLS,
  ItemNames.DOMAIN_AND_PRODUCT_FIT,
  ItemNames.SENIORITY_AND_YEARS,
  ItemNames.SOFT_REQUIREMENTS,
  ItemNames.LANGUAGE_AND_LOCATION,
  ItemNames.EDUCATION_CERTIFICATION,
]);

export const DEFAULT_MODEL_CONFIG = Object.freeze({
  provider: 'gemini',
  baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/',
  apiKey: '',
  modelId: 'gemini-2.5-flash-lite',
  modelIds: ['gemini-2.5-flash-lite', 'gemini-2.5-flash', 'gemini-2.5-pro'],
  maxTokens: 8192,
  temperature: 0.1,
  timeoutMs: 60000,
  maxRetries: 2,
  autoAnalyzeCount: 0,
  analysisPreset: DEFAULT_ANALYSIS_PRESET,
  promptTuningMode: PromptTuningModes.BALANCED,
  useCustomWeights: false,
  customWeights: {},
  additionalPromptInstructions: '',
  customPromptTemplate: '',
  enableDiagnostics: true,
  providerProfiles: {},
});

export const PROVIDERS = Object.freeze([
  { id: 'gemini', name: 'Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/' },
  { id: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com' },
  { id: 'anthropic', name: 'Anthropic', baseUrl: 'https://api.anthropic.com' },
  { id: 'openrouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai' },
  { id: 'poe', name: 'Poe', baseUrl: 'https://api.poe.com/v1' },
  { id: 'custom', name: '自定义', baseUrl: '' },
]);
