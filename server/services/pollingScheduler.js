import process from 'node:process'
import { executePoller } from './excelPoller.js'

const DEFAULT_INTERVAL_MS = 5 * 60 * 1000
const MINIMUM_INTERVAL_MS = 30 * 1000

let activeScheduler = null

function isEnabled(value) {
  return String(value).toLowerCase() === 'true'
}

function pollingInterval(value) {
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed >= MINIMUM_INTERVAL_MS
    ? parsed
    : DEFAULT_INTERVAL_MS
}

export function pollingConfiguration({ env = process.env, port = 5000 } = {}) {
  const enabled = isEnabled(env.ENABLE_EXCEL_POLLING)
  const live = enabled && isEnabled(env.ENABLE_EXCEL_LIVE_IMPORT)

  return {
    enabled,
    live,
    intervalMs: pollingInterval(env.EXCEL_POLL_INTERVAL_MS),
    runOnStartup: isEnabled(env.EXCEL_POLL_RUN_ON_STARTUP),
    apiUrl: env.SPRINT_SUBMISSIONS_API_URL || `http://127.0.0.1:${port}`,
  }
}

function summarize(results) {
  return {
    scanned: results.length,
    eligible: results.filter((result) => result.eligible).length,
    imported: results.filter((result) => result.importResult?.ok).length,
    skipped: results.filter((result) => result.importResult && !result.importResult.ok).length,
  }
}

export function createPollingScheduler({
  configuration,
  execute = executePoller,
  logger = console,
} = {}) {
  let timer = null
  let inFlight = false
  let lastCheckAt = null
  let lastSuccessfulCheck = null
  let lastSuccessfulImport = null
  let lastError = null
  let nextScheduledCheck = null

  const stats = {
    totalPolls: 0,
    totalScanned: 0,
    totalEligible: 0,
    totalImported: 0,
    totalSkipped: 0,
    totalFailed: 0,
  }

  const run = async (trigger = 'scheduled') => {
    if (inFlight) {
      logger.warn(`[poller] Skipping ${trigger} run because a previous poll is still running.`)
      return { skipped: true, reason: 'overlapping-run' }
    }

    inFlight = true
    lastCheckAt = new Date().toISOString()
    const startedAt = Date.now()
    logger.info(`[poller] ${trigger} poll started (mode=${configuration.live ? 'live' : 'dry-run'}).`)

    try {
      const results = await execute({ live: configuration.live, apiUrl: configuration.apiUrl })
      const summary = summarize(results)
      lastSuccessfulCheck = new Date().toISOString()
      lastError = null
      stats.totalPolls += 1
      stats.totalScanned += summary.scanned
      stats.totalEligible += summary.eligible
      stats.totalImported += summary.imported
      stats.totalSkipped += summary.skipped
      if (summary.imported > 0) {
        lastSuccessfulImport = new Date().toISOString()
      }
      logger.info(`[poller] ${trigger} poll completed in ${Date.now() - startedAt}ms: ${JSON.stringify(summary)}`)
      if (timer) {
        nextScheduledCheck = new Date(Date.now() + configuration.intervalMs).toISOString()
      }
      return { skipped: false, ...summary }
    } catch (error) {
      lastError = error.message || String(error)
      stats.totalFailed += 1
      logger.error(`[poller] ${trigger} poll failed after ${Date.now() - startedAt}ms: ${error.message}`)
      if (timer) {
        nextScheduledCheck = new Date(Date.now() + configuration.intervalMs).toISOString()
      }
      return { skipped: false, error }
    } finally {
      inFlight = false
    }
  }

  const getStatus = () => ({
    enabled: configuration.enabled,
    live: configuration.live,
    intervalMs: configuration.intervalMs,
    runOnStartup: configuration.runOnStartup,
    isRunning: inFlight,
    timerActive: Boolean(timer),
    lastCheckAt,
    lastSuccessfulCheck,
    lastSuccessfulImport,
    lastError,
    nextScheduledCheck: timer ? nextScheduledCheck : null,
    stats: { ...stats },
  })

  return {
    get isRunning() {
      return inFlight
    },
    start() {
      if (timer) return false
      nextScheduledCheck = new Date(Date.now() + configuration.intervalMs).toISOString()
      timer = setInterval(() => {
        void run('scheduled')
      }, configuration.intervalMs)
      timer.unref?.()
      logger.info(`[poller] Scheduler enabled: interval=${configuration.intervalMs}ms, mode=${configuration.live ? 'live' : 'dry-run'}.`)
      if (configuration.runOnStartup) void run('startup')
      return true
    },
    stop() {
      if (!timer) return false
      clearInterval(timer)
      timer = null
      nextScheduledCheck = null
      logger.info('[poller] Scheduler stopped.')
      return true
    },
    run,
    getStatus,
  }
}

export function startPollingScheduler(options = {}) {
  const configuration = options.configuration || pollingConfiguration(options)
  const logger = options.logger || console

  if (!configuration.enabled) {
    logger.info('[poller] Scheduler disabled. Set ENABLE_EXCEL_POLLING=true to enable it.')
    return null
  }

  if (activeScheduler) {
    logger.warn('[poller] Scheduler is already running; duplicate scheduler was not started.')
    return activeScheduler
  }

  activeScheduler = createPollingScheduler({ ...options, configuration })
  activeScheduler.start()
  return activeScheduler
}

export function stopPollingScheduler() {
  if (!activeScheduler) return false
  const stopped = activeScheduler.stop()
  activeScheduler = null
  return stopped
}

export function getActiveScheduler() {
  return activeScheduler
}

export function getSchedulerStatus(options = {}) {
  if (activeScheduler) {
    return activeScheduler.getStatus()
  }
  const config = options.configuration || pollingConfiguration(options)
  return {
    enabled: config.enabled,
    live: config.live,
    intervalMs: config.intervalMs,
    runOnStartup: config.runOnStartup,
    isRunning: false,
    timerActive: false,
    lastCheckAt: null,
    lastSuccessfulCheck: null,
    lastSuccessfulImport: null,
    lastError: null,
    nextScheduledCheck: null,
    stats: {
      totalPolls: 0,
      totalScanned: 0,
      totalEligible: 0,
      totalImported: 0,
      totalSkipped: 0,
      totalFailed: 0,
    },
  }
}
