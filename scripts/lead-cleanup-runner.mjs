export const CLEANUP_BATCH_SIZE = 100;
const MAX_BATCHES = 100;

export function retentionCutoff(raw, now = new Date()) {
  const value = raw || '1095';
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new Error('Invalid RETENTION_LEAD_DAYS');
  }
  const cutoff = new Date(now);
  cutoff.setDate(cutoff.getDate() - Number(value));
  if (!Number.isFinite(cutoff.getTime())) {
    throw new Error('Invalid cleanup cutoff');
  }
  return cutoff.toISOString();
}

function validCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function validBatch(data) {
  return (
    data !== null &&
    typeof data === 'object' &&
    validCount(data.deleted) &&
    data.deleted <= CLEANUP_BATCH_SIZE &&
    validCount(data.remainingEligible) &&
    validCount(data.quoteLinked)
  );
}

// A transport failure can mean a response was lost after a commit. Never
// blindly retry, claim completion, or expose provider error details.
export async function cleanupLeadBatches(runBatch) {
  let confirmedDeleted = 0;
  let remainingEligible = null;
  let quoteLinked = null;
  for (let i = 0; i < MAX_BATCHES; i += 1) {
    let response;
    try {
      response = await runBatch();
    } catch {
      return { outcome: 'unknown', confirmedDeleted };
    }
    if (!response || response.error || !validBatch(response.data)) {
      return { outcome: 'unknown', confirmedDeleted };
    }
    const data = response.data;
    confirmedDeleted += data.deleted;
    remainingEligible = data.remainingEligible;
    quoteLinked = data.quoteLinked;
    if (remainingEligible === 0) {
      return {
        outcome: quoteLinked === 0 ? 'complete' : 'retention_review_required',
        confirmedDeleted,
        remainingEligible,
        quoteLinked,
      };
    }
    if (data.deleted === 0) break;
  }
  return {
    outcome: 'incomplete',
    confirmedDeleted,
    remainingEligible,
    quoteLinked,
  };
}

export function cleanupExitCode(summary) {
  return summary.outcome === 'complete' ? 0 : 1;
}
