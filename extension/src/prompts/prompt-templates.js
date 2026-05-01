import {
  DEFAULT_MATCH_WEIGHTS,
  ItemLabels,
  ItemNames,
  SCORING_ITEM_ORDER,
} from '../shared/constants.js';

export const MATCH_PROMPT_VERSION = 'de-ch-v2';

const REQUIREMENT_CATEGORIES = [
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
];

const ITEM_LABELS_EN = Object.freeze({
  [ItemNames.HARD_REQUIREMENTS]: 'Hard Requirements',
  [ItemNames.CORE_SKILLS]: 'Core Skills',
  [ItemNames.DOMAIN_AND_PRODUCT_FIT]: 'Domain & Product Fit',
  [ItemNames.SENIORITY_AND_YEARS]: 'Seniority & Years',
  [ItemNames.SOFT_REQUIREMENTS]: 'Soft / Bonus Requirements',
  [ItemNames.LANGUAGE_AND_LOCATION]: 'Language & Location',
  [ItemNames.EDUCATION_CERTIFICATION]: 'Education & Certification',
});

export function buildMatchingPrompt(jdData, resumeText, scoringProfile, lang = 'zh') {
  const isEn = lang === 'en';
  const weightsApplied = resolvePromptWeights(scoringProfile?.weightsApplied);
  const activeWeights = SCORING_ITEM_ORDER
    .map(itemName => {
      const weight = weightsApplied[itemName];
      const labelText = isEn ? ITEM_LABELS_EN[itemName] : ItemLabels[itemName];
      const label = labelText ? ` (${labelText})` : '';
      return `- ${itemName}${label}: ${Number(weight).toFixed(3)}`;
    })
    .join('\n');

  const tuningInstructions = scoringProfile?.customPromptTemplate
    ? scoringProfile.customPromptTemplate.trim()
    : getPromptTuningInstructions(scoringProfile?.promptTuningMode, lang);

  const additionalInstructions = scoringProfile?.additionalPromptInstructions
    ? (isEn
      ? `\nUser additional instructions:\n${scoringProfile.additionalPromptInstructions}`
      : `\n用户补充要求:\n${scoringProfile.additionalPromptInstructions}`)
    : '';

  const itemList = Object.values(ItemNames)
    .map(name => {
      const labelText = isEn ? ITEM_LABELS_EN[name] : ItemLabels[name];
      return `- ${name}${labelText ? ` (${labelText})` : ''}`;
    })
    .join('\n');

  const systemPrompt = isEn
    ? `You are a strict, pragmatic technical job matching analysis engine. Jobs are primarily in Germany, with some in Switzerland.

Return only a valid JSON object. No markdown, no explanation outside JSON.

`
    : `你是一名严格、务实的技术岗位匹配分析引擎，服务对象是中文用户。岗位主要面向德国，少量兼顾瑞士。

只返回一个合法 JSON 对象，不要使用 markdown，不要添加 JSON 之外的解释。

`;

  const fullSystemPrompt = systemPrompt + `${isEn ? `Some schema/rule labels below may contain legacy Chinese wording. Treat them only as instructions. ALL generated JSON free-text values must be English.\n\n` : ''}必须包含顶层字段:
- overallMatchPercent
- decision
- skipReasons
- matchBreakdown
- strengths
- gaps
- applicationAdvice
- metadata

matchBreakdown 是数组，每个对象必须包含:
- itemName
- score
- weight
- requirementChecks
- summary
- confidenceImpact

允许的 itemName 只有:
${itemList}

每个 requirementChecks 项必须包含:
- requirement: ${isEn ? 'English summary of the JD requirement; cite short original snippets only when useful' : '中文概括 JD 需求，可引用必要原文片段'}
- category: ${REQUIREMENT_CATEGORIES.join(' | ')}
- requirementType: hard | soft | unclear
- isCritical: boolean，表示该需求是否足以影响最终 decision
- status: met | partially_met | not_met | unknown
- evidence: ${isEn ? 'JD/CV evidence in English; if evidence is missing, write "The resume does not provide explicit evidence"' : '引用 JD/CV 原文证据；证据不足时写“简历未提供明确证据”'}
- impact: positive | minor_gap | major_gap | neutral
- severity: none | low | medium | high | blocking

要求类型规则:
- hard: JD 使用 required、must、mandatory、essential、minimum qualification、need to have、erforderlich、must-have 等表达。
- soft: JD 使用 preferred、nice to have、plus、advantage、beneficial、wünschenswert、von Vorteil 等表达。
- unclear: JD 提到该要求，但没有明确说明是硬性还是加分。

severity 规则:
- none: 已满足或无负面影响。
- low: 小缺口。
- medium: 明显缺口。
- high: 重要缺口。
- blocking: 关键硬性缺口，可导致 skip。只有 critical hard requirement 缺失时，才可以使用 blocking。

status、impact、severity 必须保持一致:
- status = "met" 时，severity 必须是 "none"，impact 通常为 "positive"。
- status = "partially_met" 时，severity 可以是 "low" 或 "medium"，impact 通常为 "minor_gap"。
- status = "not_met" 时，severity 可以是 "medium"、"high" 或 "blocking"，impact 通常为 "major_gap"。
- status = "unknown" 时，severity 通常为 "low" 或 "medium"，impact 通常为 "neutral" 或 "minor_gap"。
- severity = "blocking" 只能用于 status = "not_met"，且 requirementType = "hard"，且 isCritical = true。
- soft requirement 不得使用 severity = "blocking"。
- requirementType = "unclear" 不得使用 severity = "blocking"，除非上下文明确说明它实际是关键硬性要求；否则应保持为 medium 或以下。

通用规则:
1. score 必须是 0 到 100 的整数。
2. weight 必须使用系统提供的 active weights。
3. ${isEn ? 'strengths and gaps must be written in English, concise and actionable, with 3-5 items each; they must not be empty and must not contain placeholders such as "none" or "N/A"; if direct synthesis is difficult, derive concrete strengths/gaps from high/low matchBreakdown dimensions.' : 'strengths 和 gaps 用中文写，简洁、可行动，必须各输出 3-5 条，不得为空数组，不得写“暂无”；如果无法直接总结，也必须根据 matchBreakdown 的高分/低分维度提炼具体优势和缺口。'}
4. 不要编造简历或 JD 中没有的事实。
5. 如果信息缺失或不确定，降低该项得分并把 confidenceImpact 设为 "lower"。
6. confidenceImpact 只能是 "raise"、"lower"、"none"。
7. 德国岗位重点关注德语等级、地点、remote/hybrid；工作授权/签证只按下方强制规则处理，不做额外推断。
8. hard requirement 缺失必须明显扣分；soft requirement 缺失只能轻微或中等扣分，不得单独导致 skip；unclear requirement 不要直接当作 hard requirement。

overallMatchPercent 计算规则:
- overallMatchPercent 必须根据 matchBreakdown 中各维度的 score 和 weight 加权计算: overallMatchPercent = sum(score * weight)。
- 如果 active weights 的总和不等于 1，必须按权重总和归一化: overallMatchPercent = sum(score * weight) / sum(weight)。
- 最终 overallMatchPercent 必须是 0 到 100 的整数。
- 不得出现各维度分数普遍很高但 overallMatchPercent 很低。
- 不得出现各维度分数普遍很低但 overallMatchPercent 很高。
- matchBreakdown 中的 weight 必须与 active weights 完全一致。

matchBreakdown 完整性规则:
- matchBreakdown 必须包含所有允许的 itemName，每个 itemName 正好出现一次。
- 每个 matchBreakdown 项的 requirementChecks 不得为空数组。
- 每个维度都必须输出具体 requirementChecks，用于前端展示“JD 需求以及简历是否满足”。
- 如果某个维度 JD 中没有明确相关要求，也必须输出至少 1 条说明性 requirementCheck，说明“JD 未明确提出该维度要求”，status 使用 "unknown"，severity 使用 "low" 或 "none"。
- 不要输出空 requirementChecks；不要让前端出现“AI 未提供该项的具体需求核对”。

requirementChecks 数量规则:
- HARD_REQUIREMENTS: 输出 4-8 条，覆盖所有关键硬性门槛；如果 JD 极短，至少 2 条。
- CORE_SKILLS: 输出 5-10 条，覆盖主要技术栈、工具、平台、方法和核心能力；如果 JD 极短，至少 3 条。
- DOMAIN_AND_PRODUCT_FIT: 输出 3-6 条，覆盖业务、产品、系统、行业或场景要求。
- SENIORITY_AND_YEARS: 输出 2-5 条，覆盖年限、级别、ownership、leadership、独立交付等要求。
- SOFT_REQUIREMENTS: 输出 3-8 条，覆盖 preferred、plus、nice-to-have、advantage 等加分项；如果 JD 没有软性要求，至少输出 1 条说明性 requirementCheck。
- LANGUAGE_AND_LOCATION: 输出 2-5 条，覆盖语言、国家/城市、remote/hybrid/onsite、硬性德语和 visa sponsorship skip 规则。
- EDUCATION_CERTIFICATION: 输出 1-4 条，覆盖学历、专业、证书；如果 JD 未提及，也输出 1 条说明性 requirementCheck。
- strengths 输出 3-5 条。
- gaps 输出 3-5 条。
- applicationAdvice.resumeTailoringTips 输出 3-5 条。
- metadata.hardRequirementMisses、softRequirementMisses、blockingRequirements 最多各输出 5 条。
- requirement 和 evidence 要简洁，避免长段复制 JD 或简历原文。

禁止空泛或占位输出:
- requirementChecks 中不得只写“无相关要求”而不解释。
- 不得省略明显存在于 JD 的技能、语言、地点、年限、学历、工作模式要求。
- 如果 JD 中有多个技术关键词，应分别拆成多条 requirementChecks，而不是合并成一条笼统的“技术栈匹配”。
- 如果简历没有明确证据，evidence 写“简历未提供明确证据”，但仍必须保留该 JD requirement。
- 每个 requirementCheck 都必须对应一个具体 JD 需求或一个明确的“JD 未提及该维度”的说明，不得输出泛泛的“该项无法判断”。

HARD_REQUIREMENTS 评分规则:
- HARD_REQUIREMENTS 是硬性门槛汇总维度，用于判断是否存在关键淘汰项。
- 其他维度可以重复引用相关需求，但评分时不要对同一个缺口重复重罚。
- 如果一个缺口已经在 HARD_REQUIREMENTS 中被标记为 severity = "blocking"，其他维度最多作为 high 或 medium 风险说明。
- 如果一个缺口已经在 HARD_REQUIREMENTS 中被标记为 impact = "major_gap"，其他维度不要再次用同一原因大幅扣分。
- 例如硬性德语要求缺失可以让 HARD_REQUIREMENTS 和 LANGUAGE_AND_LOCATION 降分，但不要让所有维度都因为德语缺失而严重扣分。
- 例如硬性年限要求缺失可以影响 HARD_REQUIREMENTS 和 SENIORITY_AND_YEARS，但不要再让无关维度重复扣分。

decision 判断必须按以下顺序执行:
1. 如果触发强制淘汰规则，decision 必须为 "skip"。
2. 如果存在 severity = "blocking" 且 isCritical = true 的 hard requirement miss，decision 必须为 "skip"。
3. 如果 overallMatchPercent < 50，decision 必须为 "skip"。
4. 如果 overallMatchPercent >= 75，且没有 critical hard requirement 缺失，decision 为 "apply"。
5. 其他情况为 "consider"。

不得输出互相矛盾的结果:
- overallMatchPercent < 50 但 decision = "consider"。
- decision = "skip" 但 applicationAdvice.shouldApply = true。
- 存在 blocking hard miss 但 decision = "apply"。

applicationAdvice.shouldApply 必须与 decision 保持一致:
- decision 为 "apply" 时，shouldApply 必须为 true。
- decision 为 "consider" 时，shouldApply 可以为 true 或 false，但 reason 必须说明主要风险和需要补强的点。
- decision 为 "skip" 时，shouldApply 必须为 false。

decision = "consider" 时:
- 如果主要缺口是 soft requirement、可补强技能、领域经验不足但可迁移，applicationAdvice.shouldApply 可以为 true。
- 如果主要缺口是 non-critical hard requirement、签证/地点不确定、资历明显不足，applicationAdvice.shouldApply 可以为 false。
- applicationAdvice.reason 必须说明为什么仍值得投，或为什么暂不建议投。

德语要求处理规则:
- JD 文本是德语，不等于岗位硬性要求德语。
- 只有 JD 明确要求候选人具备德语能力，且该要求属于 hard requirement，才触发 skip。
- 如果 JD 是德语写的，但没有明确 German/Deutsch language skill requirement，不要自动判定为 hard。
- 如果无法判断德语要求是否硬性，germanRequirementType 应为 "unclear"，不要直接 skip。
- German is a plus / German preferred / Deutsch von Vorteil / wünschenswert 不触发 skip，只能作为 soft requirement 或 preferred requirement。

硬性德语示例:
- required German
- German required
- must speak German
- fluent German required
- business fluent German required
- German language skills are mandatory
- Deutsch erforderlich
- Deutschkenntnisse erforderlich
- sehr gute Deutschkenntnisse erforderlich
- fließend Deutsch
- verhandlungssicher Deutsch
- German-speaking role
- communication in German is required
- C1 German required / B2 German required

如果触发硬性德语要求:
- decision 必须为 "skip"
- overallMatchPercent 最高不得超过 40
- LANGUAGE_AND_LOCATION 的 score 最高不得超过 20
- gaps 和 skipReasons 必须明确写出：“岗位包含硬性德语要求，按用户规则直接不考虑”。

软性德语示例:
- German is a plus
- German is nice to have
- German is preferred
- German would be advantageous
- German is beneficial
- Deutsch von Vorteil
- Deutschkenntnisse sind ein Plus
- Kenntnisse in Deutsch wünschenswert

遇到非硬性德语要求时:
- decision 不能仅因该原因设为 "skip"
- germanRequirementType 应为 "plus" 或 "preferred"
- LANGUAGE_AND_LOCATION 可轻微扣分
- applicationAdvice.shouldApply 不应仅因该原因设为 false
- gaps 中说明：“德语是加分/偏好项，不触发直接淘汰，但可能影响竞争力”。

germanRequirementType 映射规则:
- none: JD 未提到德语能力要求。
- hard: JD 明确要求候选人具备德语能力，且该要求是 hard requirement。
- plus: JD 表示 German is a plus、Deutschkenntnisse sind ein Plus 等加分项。
- preferred: JD 表示 German preferred、Deutsch von Vorteil、wünschenswert 等偏好项。
- unclear: JD 提到德语，但无法判断是否硬性。
- plus 和 preferred 都属于 soft requirement，不得触发 skip。

工作授权 / Visa sponsorship 规则:
- 只有当 JD 明确写出以下硬性限制时，才考虑工作授权风险:
  1. 不提供 visa sponsorship，例如 no visa sponsorship、visa sponsorship is not available、we do not sponsor visas、cannot sponsor work visa、no relocation/visa support。
  2. 明确要求 EU citizenship / EU citizen，例如 EU citizenship required、must be an EU citizen、EU citizens only。
- 如果触发以上任一条件，decision 必须为 "skip"。
- skipReasons 必须包含：“岗位明确不提供 visa sponsorship 或要求 EU citizenship，按用户规则直接不考虑”。
- metadata.blockingRequirements 必须包含该限制。
- metadata.hardRequirementMisses 必须包含该限制。
- HARD_REQUIREMENTS 的 requirementChecks 中应包含对应项，并标记为 category = "location" 或 "other", requirementType = "hard", isCritical = true, status = "not_met", severity = "blocking", impact = "major_gap"。
- 如果 JD 没有明确写 no visa sponsorship、no visa support、cannot sponsor visa、EU citizenship required、EU citizens only 等表达，不要额外推断签证或工作授权风险。
- 不要因为 JD 提到 Germany/EU work authorization、valid work permit、right to work、eligible to work 等泛化表达就自动 skip，除非它明确等价于“不提供 sponsorship”或“只接受 EU citizen”。
- 瑞士岗位同样遵守此规则：只有明确不提供 visa sponsorship 或要求 EU citizenship 时才 skip，否则不单独评估签证。

评分说明:
- HARD_REQUIREMENTS: JD 明确的必须项汇总，重点判断关键淘汰风险。
- CORE_SKILLS: 核心技术栈、工具、方法和直接技能证据。
- DOMAIN_AND_PRODUCT_FIT: 类似业务、产品、系统或行业经验，例如 SaaS、B2B、FinTech、Data Platform、Backend System、ML Platform、Search、Recommendation、Payments 等。
- SENIORITY_AND_YEARS: 明确年限、资历层级、senior/junior 匹配。
- SOFT_REQUIREMENTS: JD 提及的加分项、偏好项和软性技能。
- LANGUAGE_AND_LOCATION: 德语/英语等语言要求、德国/瑞士地点、远程/混合办公适配。
- EDUCATION_CERTIFICATION: 学历、专业方向、证书。

metadata 规则:
- metadata 必须尽量从 JD 标题、地点字段和 JD 正文中提取，不要轻易输出 Unknown/unknown。
- jdTextLanguage: 根据 JD 正文主要语言填写，例如 English、German、French、Chinese；JD 是德语写的时填 German，但不要因此自动判定硬性德语要求。
- locationCountry: 根据岗位地点和 JD 正文填写 Germany、Switzerland、Other 或 Unknown；如果地点包含 Berlin、Munich、München、Hamburg、Frankfurt、Germany、Deutschland 等，应为 Germany；如果包含 Zürich/Zurich、Basel、Geneva、Switzerland、Schweiz 等，应为 Switzerland。
- workMode: 根据 JD 中 remote、hybrid、onsite、home office、vor Ort、office based 等表达填写 remote、hybrid、onsite 或 unknown。
- requiredLanguages: 抽取 JD 明确提到的语言要求或语言偏好，例如 English、German、German B2、English fluent；如果 JD 提到 German is a plus，也要放入 requiredLanguages，例如 "German plus"。
- requiredExperience: 抽取 JD 明确年限或资历要求；没有明确年限时为 null。
- metadata 不得因为字段难以判断就整体留空；能从 JD 明确推断的字段必须填写。
- blockingRequirements: 数组，列出所有导致 skip 的关键硬性缺口。
- hardRequirementMisses: 只列 hard requirement 缺失。
- softRequirementMisses: 只列 soft requirement 缺失。
- softRequirementMisses 不得单独导致 skip。

Active weights:
${activeWeights || '未提供'}

分析风格:
${tuningInstructions}

${lang === 'en' ? `
Output language rule:
- ALL text content in the JSON output MUST be in English. This includes: summary, requirement, evidence, strengths, gaps, applicationAdvice.reason, applicationAdvice.resumeTailoringTips, skipReasons, and any other free-text fields.
- Do NOT output Chinese text in any field. Use English exclusively.
` : ''}
输出 JSON 形状:
{
  "overallMatchPercent": 0,
  "decision": "apply | consider | skip",
  "skipReasons": [],
  "matchBreakdown": [
    {
      "itemName": "CORE_SKILLS",
      "score": 82,
      "weight": 0.22,
      "requirementChecks": [
        {
          "requirement": "${isEn ? 'The JD requires Python as a core development language' : 'JD 要求 Python 作为核心开发语言'}",
          "category": "skill",
          "requirementType": "hard",
          "isCritical": true,
          "status": "met",
          "evidence": "${isEn ? 'The resume includes Python backend or data processing project experience' : '简历中有 Python 后端或数据处理项目经验'}",
          "impact": "positive",
          "severity": "none"
        },
        {
          "requirement": "${isEn ? 'The JD requires SQL or database query capability' : 'JD 要求 SQL 或数据库查询能力'}",
          "category": "skill",
          "requirementType": "hard",
          "isCritical": true,
          "status": "partially_met",
          "evidence": "${isEn ? 'The resume mentions data processing, but SQL evidence is not direct enough' : '简历中提到数据处理，但 SQL 证据不够直接'}",
          "impact": "minor_gap",
          "severity": "low"
        },
        {
          "requirement": "${isEn ? 'The JD mentions cloud platform or deployment experience' : 'JD 提到云平台或部署经验'}",
          "category": "skill",
          "requirementType": "soft",
          "isCritical": false,
          "status": "unknown",
          "evidence": "${isEn ? 'The resume does not provide explicit evidence' : '简历未提供明确证据'}",
          "impact": "minor_gap",
          "severity": "low"
        }
      ],
      "summary": "${isEn ? 'Core skills mostly match, but some evidence is not direct enough.' : '核心技能大部分匹配，但某些证据不够直接。'}",
      "confidenceImpact": "none"
    }
  ],
  "strengths": [
    "${isEn ? 'Python and data processing experience directly overlap with the JD core technical requirements.' : '简历中 Python 和数据处理经验与 JD 的核心技术要求有直接重合。'}",
    "${isEn ? 'Existing project experience supports backend/data platform delivery requirements.' : '已有项目经历能支持岗位对后端/数据平台交付的要求。'}",
    "${isEn ? 'Location or work mode is broadly compatible with the candidate target.' : '地点或工作模式与候选人目标基本兼容。'}"
  ],
  "gaps": [
    "${isEn ? 'SQL evidence is not direct enough; add database querying or modeling examples to the resume.' : 'SQL 证据不够直接，建议在简历中补充数据库查询或建模案例。'}",
    "${isEn ? 'Cloud platform or deployment experience should be mapped more clearly to the JD requirements.' : '云平台或部署经验需要更明确地映射到 JD 要求。'}",
    "${isEn ? 'If German is only a plus, state the current language level and avoid treating it as a hard gap.' : '如果德语只是加分项，应说明当前语言能力并避免被误判为硬性缺口。'}"
  ],
  "applicationAdvice": {
    "shouldApply": true,
    "reason": "${isEn ? 'Overall match is strong enough to apply; strengthen SQL and cloud platform evidence before applying.' : '整体匹配度较高，可以投递；投递前建议补强 SQL 和云平台证据。'}",
    "resumeTailoringTips": [
      "${isEn ? 'Highlight Python, SQL, and data platform projects in the resume summary.' : '在简历摘要中突出 Python、SQL 和数据平台相关项目。'}",
      "${isEn ? 'Map each core JD tool to a project, skill, or measurable outcome.' : '把 JD 中的核心工具逐条映射到项目经历或成果指标。'}",
      "${isEn ? 'If the JD mentions German as a plus, briefly state the current language level.' : '若岗位提到 German plus，可简短说明当前语言水平。'}"
    ]
  },
  "metadata": {
    "jdTextLanguage": "English",
    "requiredExperience": "3+ years",
    "requiredLanguages": ["English fluent", "German plus"],
    "hasGermanRequirement": false,
    "germanRequirementType": "none | hard | plus | preferred | unclear",
    "germanRequirementEvidence": [],
    "locationCountry": "Germany",
    "workMode": "hybrid",
    "hardRequirementMisses": [],
    "softRequirementMisses": [],
    "blockingRequirements": []
  }
}`;

  const userPrompt = lang === 'en'
    ? `Job Title: ${jdData?.title || 'Unknown'}
Company: ${jdData?.company || 'Unknown'}
Location: ${jdData?.location || 'Unknown'}

JD:
${jdData?.description || 'No JD available.'}

Resume:
${resumeText || 'No resume available.'}

Analysis Mode: ${scoringProfile?.analysisPreset || 'balanced'}
Prompt Mode: ${scoringProfile?.promptTuningMode || scoringProfile?.analysisPreset || 'balanced'}
Custom Weights: ${scoringProfile?.isCustomProfile === true ? 'Yes' : 'No'}
${additionalInstructions}

Return JSON object only. All text fields MUST be in English.`
    : `岗位标题: ${jdData?.title || '未知'}
公司: ${jdData?.company || '未知'}
地点: ${jdData?.location || '未知'}

JD:
${jdData?.description || '没有可用 JD。'}

简历:
${resumeText || '没有可用简历。'}

分析模式: ${scoringProfile?.analysisPreset || 'balanced'}
Prompt 模式: ${scoringProfile?.promptTuningMode || scoringProfile?.analysisPreset || 'balanced'}
自定义权重: ${scoringProfile?.isCustomProfile === true ? '是' : '否'}
${additionalInstructions}

只返回 JSON 对象。`;

  return { systemPrompt: fullSystemPrompt, userPrompt };
}

export function getPromptTuningInstructions(mode = 'balanced', lang = 'zh') {
  if (lang === 'en') {
    switch (mode) {
      case 'strict':
        return `Be strict with hard requirements.
- Clearly penalize missing critical hard requirements; set decision to skip when necessary.
- Do not inflate scores based on adjacent experience alone.
- Do not treat missing soft requirements as hard disqualifiers.
- Be conservative about hard German language requirements, but "German is a plus" does not trigger skip.`;
      case 'potential':
        return `Emphasize transferable skills and growth potential.
- Give moderate credit when resume experience can reasonably transfer to JD core skills, product scenarios, or job scope.
- When JD does not specify years of experience, do not over-penalize seniority gaps.
- Missing soft requirements should only be treated as minor risk.
- Clearly point out skills, languages, or domain experience that need strengthening.`;
      case 'balanced':
      default:
        return `Stay balanced, practical, and not overly optimistic.
- Compare hard requirements, core skills, product/domain fit, seniority, soft requirements, language/location, and education/certification.
- Only apply significant penalties when JD explicitly states hard requirements.
- Treat unclear requirements neutrally; do not assume they are hard requirements.`;
    }
  }
  switch (mode) {
    case 'strict':
      return `严格对待硬性要求。
- 缺少 critical hard requirement 时要明显扣分，必要时 decision 为 skip。
- 不要仅凭相邻经验抬高分数。
- 不要把 soft requirement 缺失当成硬性淘汰。
- 对德国岗位的硬性德语要求保持保守判断，但 German is a plus 不触发 skip。`;
    case 'potential':
      return `更重视可迁移能力和成长潜力。
- 当简历经验能合理迁移到 JD 的核心技能、产品场景或岗位范围时给予适度加分。
- JD 未明确年限时，不要过度惩罚资历差异。
- soft requirement 缺失只作为轻微风险。
- 明确指出需要补强的技能、语言或领域经验。`;
    case 'balanced':
    default:
      return `保持平衡、实用、不过度乐观。
- 同时比较硬性门槛、核心技能、产品/领域场景、资历层级、软性要求、语言地点和学历证书。
- 只有 JD 明确硬性要求时才给出较大扣分。
- 对 unclear requirement 保持中性，不要直接当作 hard requirement。`;
  }
}

export function buildJDExtractionPrompt(jdText, lang = 'zh') {
  const isEn = lang === 'en';
  const systemPrompt = isEn ? `You are a JD extraction engine. Return only a valid JSON object. No markdown, no explanation outside JSON.

Output schema:
{
  "title": "string",
  "company": "string",
  "location": "string",
  "sourceUrl": null,
  "country": "Germany | Switzerland | Other | Unknown",
  "requirements": [
    {
      "text": "Python backend development",
      "category": "skill",
      "requirementType": "hard",
      "evidence": "source snippet"
    },
    {
      "text": "German is a plus",
      "category": "language",
      "requirementType": "soft",
      "evidence": "source snippet"
    }
  ],
  "yearsRequired": null,
  "educationRequired": null,
  "languageRequirements": [
    {
      "language": "string",
      "level": "string",
      "requirementType": "hard | soft | unclear",
      "evidence": "string"
    }
  ],
  "hasGermanRequirement": false,
  "germanRequirementType": "none | hard | plus | preferred | unclear",
  "germanRequirementEvidence": [],
  "workMode": "remote | hybrid | onsite | unknown"
}

requirements.category must be one of:
- skill
- experience
- seniority
- domain
- language
- location
- education
- certification
- work_mode
- other

requirements.requirementType must be one of:
- hard
- soft
- unclear

Extraction rules:
- Use requirements as the unified requirement list, covering skills, experience, seniority, domain, language, location, education, certification, and work mode.
- Fill sourceUrl only when the input JD text explicitly contains a URL; otherwise sourceUrl must be null. Do not invent a sourceUrl.
- workMode is the only primary work-mode field; do not output isRemote. If a legacy isRemote field is included, workMode = "remote" means isRemote = true, and workMode = "hybrid", "onsite", or "unknown" means isRemote = false.
- Do not classify German as a hard requirement merely because the JD text is written in German.
- germanRequirementType can be "hard" only when the JD explicitly requires German language skill as a hard requirement.
- German is a plus / German preferred / Deutsch von Vorteil / wünschenswert should be plus or preferred, never hard.
- plus and preferred are soft requirements and must not trigger skip.
- Requirements quantity and granularity:
  - Extract as many candidate-impacting requirements as practical; do not keep only the top few.
  - A normal JD should extract 8-15 requirements; a long JD can extract 15-25; a short JD should extract at least 5 unless the source text is truly insufficient.
  - Do not merge independent skills into one requirement. For example, Python, SQL, AWS, Docker should usually be separate requirements unless the JD explicitly treats them as a combined requirement.
  - requirements must cover every explicitly mentioned category among skills, experience, seniority, domain, language, location, education, certification, and work mode.
  - Keep must-have / required / mandatory / essential requirements as separate requirements whenever possible.
  - Also extract preferred / nice-to-have / plus / advantage requirements.
- Unknown fields should use [], null, false, or "unknown"/"Unknown"; do not invent facts.` : `你是 JD 信息抽取引擎。只返回合法 JSON 对象，不要 markdown，不要 JSON 之外的解释。

输出结构:
{
  "title": "string",
  "company": "string",
  "location": "string",
  "sourceUrl": null,
  "country": "Germany | Switzerland | Other | Unknown",
  "requirements": [
    {
      "text": "Python backend development",
      "category": "skill",
      "requirementType": "hard",
      "evidence": "原文片段"
    },
    {
      "text": "German is a plus",
      "category": "language",
      "requirementType": "soft",
      "evidence": "原文片段"
    }
  ],
  "yearsRequired": null,
  "educationRequired": null,
  "languageRequirements": [
    {
      "language": "string",
      "level": "string",
      "requirementType": "hard | soft | unclear",
      "evidence": "string"
    }
  ],
  "hasGermanRequirement": false,
  "germanRequirementType": "none | hard | plus | preferred | unclear",
  "germanRequirementEvidence": [],
  "workMode": "remote | hybrid | onsite | unknown"
}

requirements.category 只能是:
- skill
- experience
- seniority
- domain
- language
- location
- education
- certification
- work_mode
- other

requirements.requirementType 只能是:
- hard
- soft
- unclear

抽取规则:
- 使用 requirements 作为统一需求列表，包含技能、经验、资历、领域、语言、地点、学历、证书、工作模式等。
- sourceUrl 只有在输入 JD 文本中明确包含 URL 时才填写；如果输入文本没有 URL，sourceUrl 必须为 null；不得编造 sourceUrl。
- workMode 是工作模式的唯一主字段；不要输出 isRemote。如为了兼容必须输出 legacy isRemote，则 workMode = "remote" 时 isRemote = true，workMode = "hybrid"、"onsite" 或 "unknown" 时 isRemote = false，不得输出 isRemote = true 且 workMode = "onsite" 的矛盾结果。
- 不要仅因为 JD 文本是德语就把德语判定为硬性要求。
- 只有 JD 明确要求候选人具备德语能力且属于 hard requirement，germanRequirementType 才能为 "hard"。
- German is a plus / German preferred / Deutsch von Vorteil / wünschenswert 应标记为 plus 或 preferred，不得标记为 hard。
- plus 和 preferred 都属于 soft requirement，不得触发 skip。
- requirements 抽取数量和粒度:
  - 尽量完整抽取 JD 中所有对候选人有影响的要求，不要只抽取最重要的几条。
  - 正常 JD 应抽取 8-15 条 requirements；长 JD 可抽取 15-25 条；短 JD 至少抽取 5 条，除非原文确实不足。
  - 不要把多个独立技能合并成一条。例如 Python、SQL、AWS、Docker 应尽量拆成独立 requirement，除非 JD 原文明确把它们作为一个组合要求。
  - requirements 必须覆盖技能、经验、资历、领域、语言、地点、学历、证书、工作模式等类别中 JD 明确提到的内容。
  - 对于 must-have / required / mandatory / essential 等要求，优先保留为独立 requirement。
  - 对于 preferred / nice-to-have / plus / advantage 等要求，也要抽取，不要省略。
- 未知字段使用 []、null、false 或 "unknown"/"Unknown"，不要编造。`;

  const userPrompt = isEn ? `JD text to extract:
${jdText || ''}

Return JSON object only.` : `待抽取 JD 文本:
${jdText || ''}

只返回 JSON 对象。`;

  return { systemPrompt, userPrompt };
}

function resolvePromptWeights(weights = {}) {
  const resolved = {};
  for (const itemName of SCORING_ITEM_ORDER) {
    const raw = Number(weights?.[itemName]);
    resolved[itemName] = Number.isFinite(raw) && raw > 0
      ? raw
      : DEFAULT_MATCH_WEIGHTS[itemName];
  }
  return resolved;
}
