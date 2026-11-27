import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  createPollingScheduler,
  pollingConfiguration,
  startPollingScheduler,
  stopPollingScheduler,
} from './pollingScheduler.js'

test('polling configuration keeps live import disabled unless both flags are true', () => {
  const disabled = pollingConfiguration({ env: {} })
  assert.equal(disabled.enabled, false)
  assert.equal(disabled.live, false)

  const dryRun = pollingConfiguration({ env: { ENABLE_EXCEL_POLLING: 'true' } })
  assert.equal(dryRun.enabled, true)
  assert.equal(dryRun.live, false)

  const live = pollingConfiguration({ env: { ENABLE_EXCEL_POLLING: 'true', ENABLE_EXCEL_LIVE_IMPORT: 'true' } })
  assert.equal(live.live, true)
})

test('scheduler never overlaps poll executions and can be stopped', async () => {
  let resolvePoll
  let calls = 0
  const logger = { info() {}, warn() {}, error() {} }
  const scheduler = createPollingScheduler({
    configuration: { enabled: true, live: false, intervalMs: 60_000, runOnStartup: false, apiUrl: 'http://127.0.0.1:5000' },
    logger,
    execute: async () => {
      calls += 1
      await new Promise((resolve) => { resolvePoll = resolve })
      return []
    },
  })

  const firstRun = scheduler.run('test')
  const overlappingRun = await scheduler.run('test-overlap')
  assert.deepEqual(overlappingRun, { skipped: true, reason: 'overlapping-run' })
  assert.equal(calls, 1)
  resolvePoll()
  await firstRun

  assert.equal(scheduler.start(), true)
  assert.equal(scheduler.stop(), true)
  assert.equal(scheduler.stop(), false)
})

test('global scheduler will not initialize when polling is disabled', () => {
  stopPollingScheduler()
  const scheduler = startPollingScheduler({
    configuration: { enabled: false, live: false, intervalMs: 60_000, runOnStartup: false, apiUrl: 'http://127.0.0.1:5000' },
    logger: { info() {}, warn() {}, error() {} },
  })
  assert.equal(scheduler, null)
})
