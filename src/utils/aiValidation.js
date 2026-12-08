const ALLOWED_SEVERITIES = new Set(['NORMAL', 'WATCH', 'WARNING', 'CRITICAL']);

function normalizeStringArray(value, maxItems = 6, maxLen = 240) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item) => typeof item === 'string' && item.trim().length > 0)
    .slice(0, maxItems)
    .map((item) => item.trim().slice(0, maxLen));
}

/**
 * Validates structured JSON produced by Gemini before any UI display or
 * coordinator action uses it. Rejects malformed or missing required fields.
 */
export function validateGeminiAnalysis(raw) {
  let parsed = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { valid: false, error: 'Gemini output is not valid JSON.' };
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { valid: false, error: 'Gemini output must be a JSON object.' };
  }

  const executiveSummary =
    typeof parsed.executiveSummary === 'string' ? parsed.executiveSummary.trim() : '';
  if (!executiveSummary || executiveSummary.length > 1500) {
    return { valid: false, error: 'Missing or invalid executiveSummary field.' };
  }

  const severityRaw =
    typeof parsed.severityAssessment === 'string'
      ? parsed.severityAssessment.trim().toUpperCase()
      : '';
  if (!ALLOWED_SEVERITIES.has(severityRaw)) {
    return { valid: false, error: 'Invalid severityAssessment enum value.' };
  }

  const approvalRequiredNotice =
    typeof parsed.approvalRequiredNotice === 'string' && parsed.approvalRequiredNotice.trim()
      ? parsed.approvalRequiredNotice.trim().slice(0, 300)
      : 'Human commander approval required before dispatching delivery vehicles.';

  return {
    valid: true,
    error: null,
    data: {
      executiveSummary,
      severityAssessment: severityRaw,
      priorityZones: normalizeStringArray(parsed.priorityZones),
      supplyRecommendations: normalizeStringArray(parsed.supplyRecommendations),
      routeSafetyWarnings: normalizeStringArray(parsed.routeSafetyWarnings),
      fleetRecommendations: normalizeStringArray(parsed.fleetRecommendations),
      approvalRequiredNotice,
    },
  };
}
