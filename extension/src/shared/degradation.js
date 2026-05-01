export function computeQualityPenalty(triggers = []) {
  const unique = new Set(triggers);
  if (unique.has('MODEL_NO_OUTPUT') || unique.has('RESUME_PARSE_FAIL')) {
    return 0.65;
  }
  if (unique.has('JD_EXTRACT_FAIL') || unique.has('MODEL_FIELD_MISSING')) {
    return 0.85;
  }
  return 1;
}

export function applyQualityPenalty(score, triggers = []) {
  return Math.round(Number(score || 0) * computeQualityPenalty(triggers));
}
