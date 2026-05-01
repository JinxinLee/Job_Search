import assert from 'node:assert/strict';
import { buildJDExtractionPrompt, buildMatchingPrompt, getPromptTuningInstructions } from '../src/prompts/prompt-templates.js';
import {
  buildJSONRepairPrompt,
  calculateWeightedScore,
  detectJobLanguage,
  detectLocationCountry,
  detectWorkMode,
  detectWorkAuthorizationBlock,
  enforceDecisionRules,
  ensureNarrativeFields,
  extractRequiredLanguages,
} from '../src/background/match-engine.js';
import { safeParseJSON, validateAndRepair } from '../src/shared/schema-validator.js';
import { DEFAULT_MATCH_WEIGHTS, ItemLabels, ItemNames, SCORING_ITEM_ORDER } from '../src/shared/constants.js';
import { setLang } from '../src/shared/i18n.js';

const weightsApplied = Object.fromEntries(SCORING_ITEM_ORDER.map(itemName => [itemName, 1 / SCORING_ITEM_ORDER.length]));

function buildResult({ score, metadata = {}, checksByItem = {}, applicationAdvice = {} }) {
  return {
    overallMatchPercent: score,
    decision: 'consider',
    skipReasons: [],
    matchBreakdown: SCORING_ITEM_ORDER.map(itemName => ({
      itemName,
      score,
      weight: weightsApplied[itemName],
      requirementChecks: checksByItem[itemName] || [],
      summary: '测试摘要',
      confidenceImpact: 'none',
    })),
    strengths: [],
    gaps: [],
    applicationAdvice: {
      shouldApply: true,
      reason: '',
      resumeTailoringTips: [],
      ...applicationAdvice,
    },
    metadata: {
      jdTextLanguage: 'Unknown',
      requiredExperience: null,
      requiredLanguages: [],
      hasGermanRequirement: false,
      germanRequirementType: 'none',
      germanRequirementEvidence: [],
      locationCountry: 'Germany',
      workMode: 'unknown',
      hardRequirementMisses: [],
      softRequirementMisses: [],
      blockingRequirements: [],
      ...metadata,
    },
  };
}

function assertPromptInterpolation() {
  const { systemPrompt, userPrompt } = buildMatchingPrompt(
    {
      title: 'Senior Data Engineer',
      company: 'Example GmbH',
      location: 'Berlin, Germany',
      description: 'German is a plus. Python and SQL required.',
    },
    'CV: Python, SQL, data pipelines.',
    {
      analysisPreset: 'balanced',
      promptTuningMode: 'balanced',
      isCustomProfile: false,
      additionalPromptInstructions: '请更重视数据工程经验。',
      weightsApplied,
    },
  );

  assert.match(userPrompt, /岗位标题: Senior Data Engineer/);
  assert.match(userPrompt, /公司: Example GmbH/);
  assert.match(userPrompt, /地点: Berlin, Germany/);
  assert.match(userPrompt, /请更重视数据工程经验/);
  assert.doesNotMatch(userPrompt, /\\?\$\{jdData/);
  assert.doesNotMatch(userPrompt, /\\?\$\{resumeText/);
  assert.match(systemPrompt, /severity = "blocking"/);
  assert.match(systemPrompt, /applicationAdvice\.shouldApply 必须与 decision 保持一致/);
  assert.match(systemPrompt, /JD 文本是德语，不等于岗位硬性要求德语/);
  assert.match(systemPrompt, /German is a plus/);
  assert.match(systemPrompt, /blockingRequirements/);
}

function assertEnglishPromptMode() {
  const { systemPrompt, userPrompt } = buildMatchingPrompt(
    {
      title: 'Senior Data Engineer',
      company: 'Example GmbH',
      location: 'Berlin, Germany',
      description: 'Hybrid role. Fluent English required. German is a plus. Python and SQL required.',
    },
    'CV: Python, SQL, data pipelines.',
    {
      analysisPreset: 'balanced',
      promptTuningMode: 'balanced',
      isCustomProfile: false,
      additionalPromptInstructions: 'Prioritize data engineering experience.',
      weightsApplied,
    },
    'en',
  );

  assert.match(userPrompt, /Job Title: Senior Data Engineer/);
  assert.match(userPrompt, /User additional instructions:/);
  assert.match(userPrompt, /All text fields MUST be in English/);
  assert.match(systemPrompt, /ALL generated JSON free-text values must be English/);
  assert.match(systemPrompt, /English summary of the JD requirement/);
  assert.match(systemPrompt, /The JD requires Python as a core development language/);
  assert.match(systemPrompt, /Hard Requirements/);
  assert.doesNotMatch(systemPrompt, /中文概括 JD 需求/);
  assert.doesNotMatch(systemPrompt, /简历中有 Python 后端/);
}

function assertEnglishFallbacksAndDecisionRules() {
  setLang('en');
  try {
    const result = buildResult({
      score: 82,
      metadata: {
        hasGermanRequirement: true,
        germanRequirementType: 'hard',
        germanRequirementEvidence: ['German required'],
      },
    });
    enforceDecisionRules(result);
    ensureNarrativeFields(result);
    assert.equal(result.decision, 'skip');
    assert.ok(result.skipReasons.some(reason => /hard German language requirement/i.test(reason)));
    assert.ok(result.applicationAdvice.reason.match(/hard German language requirement|critical gap|match score/i));
    assert.ok(result.strengths.some(text => /Comprehensive matching|Hard Requirements|Core Skills/i.test(text)));

    const visa = detectWorkAuthorizationBlock({ description: 'No visa sponsorship is available for this role.' }, 'en');
    assert.ok(visa.requirement.includes('visa sponsorship'));
    assert.doesNotMatch(visa.requirement, /明确/);

    const repairPrompt = buildJSONRepairPrompt('{"ok":true,}', 'en');
    assert.match(repairPrompt.systemPrompt, /JSON repair engine/);
    assert.match(repairPrompt.userPrompt, /Repair the following content/);
  } finally {
    setLang('zh');
  }
}

function assertMetadataAndNarrativePromptRules() {
  const { systemPrompt } = buildMatchingPrompt(
    {
      title: 'Data Engineer',
      company: 'Example GmbH',
      location: 'Berlin, Germany',
      description: 'Hybrid role. Fluent English required. German is a plus. Python and SQL required.',
    },
    'CV: Python, SQL.',
    { analysisPreset: 'balanced', promptTuningMode: 'balanced', weightsApplied },
  );

  assert.match(systemPrompt, /strengths 和 gaps.*不得为空数组/);
  assert.match(systemPrompt, /根据 matchBreakdown 的高分\/低分维度提炼具体优势和缺口/);
  assert.match(systemPrompt, /metadata 必须尽量从 JD 标题、地点字段和 JD 正文中提取/);
  assert.match(systemPrompt, /jdTextLanguage/);
  assert.match(systemPrompt, /locationCountry/);
  assert.match(systemPrompt, /workMode/);
  assert.match(systemPrompt, /requiredLanguages/);
  assert.doesNotMatch(systemPrompt, /"strengths": \["\.\.\."\]/);
  assert.doesNotMatch(systemPrompt, /"jdTextLanguage": "Unknown"/);
}

function assertLocalMetadataFallbacks() {
  const jd = {
    title: 'Senior Data Engineer',
    location: 'Berlin, Germany',
    description: 'This is a hybrid role with two home office days. Fluent English required. German is a plus. You will work with Python and SQL.',
  };

  assert.equal(detectLocationCountry(jd), 'Germany');
  assert.equal(detectWorkMode(jd), 'hybrid');
  assert.equal(detectJobLanguage(jd), 'English');
  const languages = extractRequiredLanguages(jd);
  assert.ok(languages.some(item => /English fluent required/i.test(item)));
  assert.ok(languages.some(item => /German plus/i.test(item)));

  assert.equal(detectLocationCountry({
    location: 'Zürich, Switzerland',
    description: 'Onsite role in Zürich.',
  }), 'Switzerland');

  const sparse = buildResult({ score: 72 });
  ensureNarrativeFields(sparse);
  assert.ok(sparse.strengths.length >= 3);
  assert.ok(sparse.gaps.length >= 3);
  assert.ok(sparse.strengths.every(item => !/暂无|^none$/i.test(item)));
  assert.ok(sparse.gaps.every(item => !/暂无|^none$/i.test(item)));
}

function assertRequirementCheckPromptDensityRules() {
  const { systemPrompt } = buildMatchingPrompt(
    {
      title: 'Senior Backend Engineer',
      company: 'Example GmbH',
      location: 'Berlin',
      description: 'Python, SQL, AWS, Docker, Kubernetes, microservices, German is a plus.',
    },
    'CV: Python backend, AWS, Docker.',
    { analysisPreset: 'balanced', promptTuningMode: 'balanced', weightsApplied },
  );

  assert.match(systemPrompt, /requirementChecks 不得为空数组/);
  assert.match(systemPrompt, /JD 未明确提出该维度要求/);
  assert.match(systemPrompt, /HARD_REQUIREMENTS: 输出 4-8 条/);
  assert.match(systemPrompt, /CORE_SKILLS: 输出 5-10 条/);
  assert.match(systemPrompt, /如果 JD 中有多个技术关键词，应分别拆成多条 requirementChecks/);
  assert.doesNotMatch(systemPrompt, /requirementChecks 可以为空数组/);
  assert.doesNotMatch(systemPrompt, /每个 matchBreakdown\.requirementChecks 最多输出 5 条/);
}

function assertRobustJSONParsing() {
  assert.deepEqual(safeParseJSON('说明文字\n```json\n{"ok":true,}\n```\n结束'), { ok: true });
  assert.deepEqual(safeParseJSON('json: {"outer":{"value":1,}, "list":[1,2,],}'), {
    outer: { value: 1 },
    list: [1, 2],
  });
  assert.deepEqual(safeParseJSON('prefix {"a":"{ brace in string }","b":2} suffix'), {
    a: '{ brace in string }',
    b: 2,
  });
}

function assertLightweightJSONRepairPrompt() {
  const invalid = '{"ok":true,}';
  const prompt = buildJSONRepairPrompt(invalid);
  assert.match(prompt.systemPrompt, /JSON 修复器/);
  assert.match(prompt.userPrompt, /\{"ok":true,\}/);
  assert.doesNotMatch(prompt.systemPrompt, /岗位主要面向德国/);
  assert.ok(prompt.userPrompt.length < 11000);
}

function assertWeightsFallback() {
  const { systemPrompt } = buildMatchingPrompt(
    { title: 'Backend Engineer', company: 'Example GmbH', location: 'Berlin', description: 'Python required.' },
    'CV: Python backend.',
    { analysisPreset: 'balanced', promptTuningMode: 'balanced', weightsApplied: {} },
  );

  assert.doesNotMatch(systemPrompt, /Active weights:\n未提供/);
  for (const [itemName, weight] of Object.entries(DEFAULT_MATCH_WEIGHTS)) {
    assert.match(systemPrompt, new RegExp(`${itemName}.*${Number(weight).toFixed(3)}`));
  }

  const parsed = validateAndRepair({
    overallMatchPercent: 70,
    matchBreakdown: SCORING_ITEM_ORDER.map(itemName => ({
      itemName,
      score: 70,
      requirementChecks: [],
      summary: '测试',
      confidenceImpact: 'none',
    })),
    strengths: [],
    gaps: [],
    metadata: {},
  }, {}).data;

  for (const item of parsed.matchBreakdown) {
    assert.equal(item.weight, DEFAULT_MATCH_WEIGHTS[item.itemName]);
  }
}

function assertJDExtractionPrompt() {
  const { systemPrompt, userPrompt } = buildJDExtractionPrompt('Example JD');
  assert.match(userPrompt, /Example JD/);
  assert.match(systemPrompt, /"requirements": \[/);
  assert.match(systemPrompt, /"category": "skill"/);
  assert.match(systemPrompt, /"germanRequirementType": "none \| hard \| plus \| preferred \| unclear"/);
  assert.match(systemPrompt, /"sourceUrl": null/);
  assert.match(systemPrompt, /sourceUrl 只有在输入 JD 文本中明确包含 URL 时才填写/);
  assert.match(systemPrompt, /workMode 是工作模式的唯一主字段/);
  assert.match(systemPrompt, /正常 JD 应抽取 8-15 条 requirements/);
  assert.match(systemPrompt, /Python、SQL、AWS、Docker 应尽量拆成独立 requirement/);
  assert.match(systemPrompt, /preferred \/ nice-to-have \/ plus \/ advantage 等要求，也要抽取/);
  assert.doesNotMatch(systemPrompt, /requiredSkills/);

  const englishPrompt = buildJDExtractionPrompt('Example JD', 'en');
  assert.match(englishPrompt.systemPrompt, /JD extraction engine/);
  assert.match(englishPrompt.systemPrompt, /A normal JD should extract 8-15 requirements/);
  assert.match(englishPrompt.userPrompt, /JD text to extract:/);
  assert.doesNotMatch(englishPrompt.systemPrompt, /你是 JD 信息抽取引擎/);
}

function assertPromptTuning() {
  assert.match(getPromptTuningInstructions('strict'), /critical hard requirement/);
  assert.match(getPromptTuningInstructions('strict'), /German is a plus 不触发 skip/);
  assert.match(getPromptTuningInstructions('potential'), /核心技能、产品场景或岗位范围/);
  assert.match(getPromptTuningInstructions('balanced'), /unclear requirement/);
}

function assertRequirementConsistencyRepair() {
  const raw = {
    overallMatchPercent: 80,
    matchBreakdown: SCORING_ITEM_ORDER.map(itemName => ({
      itemName,
      score: 80,
      summary: '测试',
      confidenceImpact: 'none',
      requirementChecks: itemName === ItemNames.HARD_REQUIREMENTS
        ? [
            {
              requirement: '已满足要求不应高风险',
              category: 'skill',
              requirementType: 'hard',
              isCritical: true,
              status: 'met',
              evidence: 'CV evidence',
              impact: 'major_gap',
              severity: 'blocking',
            },
            {
              requirement: '软性要求不得 blocking',
              category: 'skill',
              requirementType: 'soft',
              isCritical: true,
              status: 'not_met',
              evidence: 'Missing nice-to-have',
              impact: 'major_gap',
              severity: 'blocking',
            },
            {
              requirement: 'blocking 只能用于 critical hard not_met',
              category: 'skill',
              requirementType: 'hard',
              isCritical: true,
              status: 'not_met',
              evidence: 'Missing hard skill',
              impact: 'major_gap',
              severity: 'blocking',
            },
          ]
        : [],
    })),
    strengths: [],
    gaps: [],
    metadata: {},
  };
  const repaired = validateAndRepair(raw, weightsApplied).data;
  const checks = repaired.matchBreakdown.find(item => item.itemName === ItemNames.HARD_REQUIREMENTS).requirementChecks;
  assert.equal(checks[0].status, 'met');
  assert.equal(checks[0].severity, 'none');
  assert.equal(checks[1].requirementType, 'soft');
  assert.notEqual(checks[1].severity, 'blocking');
  assert.equal(checks[2].severity, 'blocking');
  assert.equal(checks[2].isCritical, true);
}

function assertWeightedScoreCalculation() {
  const breakdown = [
    { itemName: ItemNames.HARD_REQUIREMENTS, score: 100 },
    { itemName: ItemNames.CORE_SKILLS, score: 50 },
  ];
  assert.equal(calculateWeightedScore(breakdown, {
    [ItemNames.HARD_REQUIREMENTS]: 0.5,
    [ItemNames.CORE_SKILLS]: 0.5,
  }), 75);
  assert.equal(calculateWeightedScore(breakdown, {
    [ItemNames.HARD_REQUIREMENTS]: 2,
    [ItemNames.CORE_SKILLS]: 1,
  }), 83);
}

function assertGermanPlusDoesNotSkip() {
  const result = buildResult({
    score: 76,
    metadata: {
      hasGermanRequirement: true,
      germanRequirementType: 'plus',
      germanRequirementEvidence: ['German is a plus'],
    },
    checksByItem: {
      [ItemNames.LANGUAGE_AND_LOCATION]: [{
        requirement: 'German is a plus',
        category: 'language',
        requirementType: 'soft',
        isCritical: false,
        status: 'not_met',
        evidence: '简历未提供德语证据',
        impact: 'minor_gap',
        severity: 'low',
      }],
    },
  });
  enforceDecisionRules(result);
  assert.notEqual(result.decision, 'skip');
  assert.notEqual(result.applicationAdvice.shouldApply, false);
}

function assertGermanRequiredSkips() {
  const result = buildResult({
    score: 82,
    metadata: {
      hasGermanRequirement: true,
      germanRequirementType: 'hard',
      germanRequirementEvidence: ['German required'],
    },
  });
  result.matchBreakdown.find(item => item.itemName === ItemNames.LANGUAGE_AND_LOCATION).score = 90;
  enforceDecisionRules(result);
  assert.equal(result.decision, 'skip');
  assert.ok(result.overallMatchPercent <= 40);
  assert.ok(result.matchBreakdown.find(item => item.itemName === ItemNames.LANGUAGE_AND_LOCATION).score <= 20);
  assert.equal(result.applicationAdvice.shouldApply, false);
  assert.ok(result.skipReasons.includes('岗位包含硬性德语要求，按用户规则直接不考虑'));
}

function assertGermanTextWithoutExplicitRequirementDoesNotSkip() {
  const result = buildResult({
    score: 78,
    metadata: {
      jdTextLanguage: 'German',
      hasGermanRequirement: false,
      germanRequirementType: 'none',
    },
  });
  enforceDecisionRules(result);
  assert.equal(result.decision, 'apply');
}

function assertSoftMissDoesNotSkip() {
  const result = buildResult({
    score: 68,
    checksByItem: {
      [ItemNames.SOFT_REQUIREMENTS]: [{
        requirement: 'German is nice to have',
        category: 'language',
        requirementType: 'soft',
        isCritical: false,
        status: 'not_met',
        evidence: '简历未提供德语证据',
        impact: 'minor_gap',
        severity: 'low',
      }],
    },
  });
  enforceDecisionRules(result);
  assert.equal(result.decision, 'consider');
  assert.equal(result.metadata.blockingRequirements.length, 0);
}

function assertCriticalHardMissSkips() {
  const result = buildResult({
    score: 84,
    checksByItem: {
      [ItemNames.HARD_REQUIREMENTS]: [{
        requirement: 'JD 要求必须有 Kubernetes 生产经验',
        category: 'skill',
        requirementType: 'hard',
        isCritical: true,
        status: 'not_met',
        evidence: '简历未提供明确证据',
        impact: 'major_gap',
        severity: 'blocking',
      }],
    },
  });
  enforceDecisionRules(result);
  assert.equal(result.decision, 'skip');
  assert.ok(result.overallMatchPercent <= 49);
  assert.equal(result.applicationAdvice.shouldApply, false);
  assert.ok(result.metadata.blockingRequirements.some(text => text.includes('Kubernetes')));
}

function buildBlockingVisaCheck(requirement, evidence) {
  return {
    requirement,
    category: 'other',
    requirementType: 'hard',
    isCritical: true,
    status: 'not_met',
    evidence,
    impact: 'major_gap',
    severity: 'blocking',
  };
}

function assertNoVisaSponsorshipSkips() {
  const detected = detectWorkAuthorizationBlock({ description: 'This role has no visa sponsorship.' });
  assert.ok(detected);
  const result = buildResult({
    score: 82,
    checksByItem: {
      [ItemNames.HARD_REQUIREMENTS]: [buildBlockingVisaCheck(detected.requirement, detected.evidence)],
    },
  });
  enforceDecisionRules(result);
  assert.equal(result.decision, 'skip');
  assert.equal(result.applicationAdvice.shouldApply, false);
  assert.ok(result.skipReasons.includes('岗位明确不提供 visa sponsorship 或要求 EU citizenship，按用户规则直接不考虑'));
  assert.ok(result.metadata.blockingRequirements.some(text => /visa/i.test(text)));
  assert.equal(result.matchBreakdown.find(item => item.itemName === ItemNames.HARD_REQUIREMENTS).requirementChecks[0].severity, 'blocking');
}

function assertEuCitizenshipSkips() {
  const detected = detectWorkAuthorizationBlock({ description: 'EU citizenship required for this position.' });
  assert.ok(detected);
  const result = buildResult({
    score: 82,
    checksByItem: {
      [ItemNames.HARD_REQUIREMENTS]: [buildBlockingVisaCheck(detected.requirement, detected.evidence)],
    },
  });
  enforceDecisionRules(result);
  assert.equal(result.decision, 'skip');
  assert.equal(result.applicationAdvice.shouldApply, false);
  assert.equal(result.matchBreakdown.find(item => item.itemName === ItemNames.HARD_REQUIREMENTS).requirementChecks[0].severity, 'blocking');
}

function assertGenericWorkPermitDoesNotSkip() {
  assert.equal(detectWorkAuthorizationBlock({ description: 'Candidates need a valid work permit and right to work in Germany.' }), null);
  const result = buildResult({
    score: 78,
    checksByItem: {
      [ItemNames.HARD_REQUIREMENTS]: [{
        requirement: 'Valid work permit or right to work',
        category: 'location',
        requirementType: 'hard',
        isCritical: true,
        status: 'not_met',
        evidence: 'valid work permit and right to work in Germany',
        impact: 'major_gap',
        severity: 'blocking',
      }],
    },
  });
  enforceDecisionRules(result);
  assert.notEqual(result.decision, 'skip');
  assert.notEqual(result.matchBreakdown.find(item => item.itemName === ItemNames.HARD_REQUIREMENTS).requirementChecks[0].severity, 'blocking');
}

function assertNoVisaRiskWhenAbsent() {
  assert.equal(detectWorkAuthorizationBlock({ description: 'Backend role in Berlin. Python and SQL required.' }), null);
}

function assertScoreThresholds() {
  const lowScore = buildResult({ score: 49 });
  enforceDecisionRules(lowScore);
  assert.equal(lowScore.decision, 'skip');
  assert.equal(lowScore.applicationAdvice.shouldApply, false);

  const highScore = buildResult({ score: 75 });
  enforceDecisionRules(highScore);
  assert.equal(highScore.decision, 'apply');
  assert.equal(highScore.applicationAdvice.shouldApply, true);
}

function assertItemLabelsAndBreakdownCompleteness() {
  for (const itemName of SCORING_ITEM_ORDER) {
    assert.ok(ItemLabels[itemName], `${itemName} missing label`);
  }

  const duplicateAndMissing = {
    overallMatchPercent: 70,
    matchBreakdown: [
      { itemName: ItemNames.CORE_SKILLS, score: 80, requirementChecks: [], summary: 'A', confidenceImpact: 'none' },
      { itemName: ItemNames.CORE_SKILLS, score: 70, requirementChecks: [], summary: 'B', confidenceImpact: 'none' },
    ],
    strengths: [],
    gaps: [],
    metadata: {},
  };
  const repaired = validateAndRepair(duplicateAndMissing, weightsApplied).data;
  assert.equal(repaired.matchBreakdown.length, SCORING_ITEM_ORDER.length);
  assert.deepEqual(new Set(repaired.matchBreakdown.map(item => item.itemName)), new Set(SCORING_ITEM_ORDER));
  for (const item of repaired.matchBreakdown) {
    assert.ok(item.requirementChecks.length > 0, `${item.itemName} should have fallback requirementChecks`);
  }
  const education = repaired.matchBreakdown.find(item => item.itemName === ItemNames.EDUCATION_CERTIFICATION);
  assert.match(education.requirementChecks[0].requirement, /JD 未明确提出.*要求/);
}

assertPromptInterpolation();
assertEnglishPromptMode();
assertEnglishFallbacksAndDecisionRules();
assertMetadataAndNarrativePromptRules();
assertLocalMetadataFallbacks();
assertRequirementCheckPromptDensityRules();
assertRobustJSONParsing();
assertLightweightJSONRepairPrompt();
assertWeightsFallback();
assertJDExtractionPrompt();
assertPromptTuning();
assertRequirementConsistencyRepair();
assertWeightedScoreCalculation();
assertGermanPlusDoesNotSkip();
assertGermanRequiredSkips();
assertGermanTextWithoutExplicitRequirementDoesNotSkip();
assertSoftMissDoesNotSkip();
assertCriticalHardMissSkips();
assertNoVisaSponsorshipSkips();
assertEuCitizenshipSkips();
assertGenericWorkPermitDoesNotSkip();
assertNoVisaRiskWhenAbsent();
assertScoreThresholds();
assertItemLabelsAndBreakdownCompleteness();

console.log('Prompt and decision rule tests passed.');
