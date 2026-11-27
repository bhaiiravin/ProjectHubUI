import process from 'node:process'

export const DEFAULT_MAX_FAILED_IMPORT_RETRIES = 3

export function maxFailedImportRetries(env = process.env) {
  const configured = Number(env.SPRINT_SUBMISSION_MAX_RETRIES)
  return Number.isSafeInteger(configured) && configured >= 0
    ? configured
    : DEFAULT_MAX_FAILED_IMPORT_RETRIES
}

export function retryState(importLog, maximumRetries = maxFailedImportRetries()) {
  if (!importLog) return { allowed: true, isRetry: false }

  if (importLog.importStatus === 'imported') {
    return { allowed: false, isRetry: false, reason: 'already imported' }
  }

  const retryCount = Number(importLog.retryCount) || 0
  // Validation failures are retried only after the source workbook has been
  // corrected. They should not exhaust transient-import retry attempts while
  // the same invalid Forms response is being polled.
  if (importLog.importStatus === 'failed' && importLog.failureType === 'validation') {
    return { allowed: true, isRetry: true, retryCount, maximumRetries }
  }

  if (importLog.importStatus === 'failed' && retryCount < maximumRetries) {
    return { allowed: true, isRetry: true, retryCount, maximumRetries }
  }

  return {
    allowed: false,
    isRetry: false,
    reason: `retry limit reached (${retryCount}/${maximumRetries})`,
  }
}
