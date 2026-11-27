import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { after, test } from 'node:test'
import { retryState } from './importRetryPolicy.js'

const fixtureDirectory = await mkdtemp(path.join(os.tmpdir(), 'projecthub-import-policy-'))
process.env.PROJECTHUB_DB_PATH = path.join(fixtureDirectory, 'projecthub-fixture.db')

const { default: db } = await import('../database/db.js')

const insertProject = db.prepare('INSERT INTO projects (name) VALUES (?)')
const insertSprint = db.prepare(`
  INSERT INTO sprints (project_id, sprint_number, status)
  VALUES (?, ?, 'Completed')
`)
const insertImportLog = db.prepare(`
  INSERT INTO data_import_logs (submission_reference, project_id, sprint_number, import_status)
  VALUES (?, ?, ?, ?)
`)

const alphaProjectId = Number(insertProject.run('Project Alpha').lastInsertRowid)
const betaProjectId = Number(insertProject.run('Project Beta').lastInsertRowid)

after(async () => {
  db.close()
  await rm(fixtureDirectory, { recursive: true, force: true })
})

test('shared import state preserves valid Forms responses and existing safeguards', async (t) => {
  await t.test('response ID 1 remains protected after an earlier successful import', () => {
    insertImportLog.run('1', alphaProjectId, 21, 'imported')

    assert.deepEqual(retryState({ importStatus: 'imported', retryCount: 0 }, 3), {
      allowed: false,
      isRetry: false,
      reason: 'already imported',
    })
  })

  await t.test('new response IDs 2 and 3 are eligible for normal processing', () => {
    assert.deepEqual(retryState(null, 3), { allowed: true, isRetry: false })
    assert.deepEqual(retryState(undefined, 3), { allowed: true, isRetry: false })
  })

  await t.test('reprocessing imported response IDs 2 and 3 is denied', () => {
    insertImportLog.run('2', betaProjectId, 16, 'imported')
    insertImportLog.run('3', alphaProjectId, 22, 'imported')

    assert.equal(retryState({ importStatus: 'imported', retryCount: 0 }, 3).allowed, false)
    assert.equal(retryState({ importStatus: 'imported', retryCount: 0 }, 3).reason, 'already imported')
    assert.throws(
      () => insertImportLog.run('2', betaProjectId, 16, 'imported'),
      /UNIQUE constraint failed: data_import_logs.submission_reference/
    )
  })

  await t.test('unique project and sprint protection rejects a duplicate sprint', () => {
    insertSprint.run(betaProjectId, 16)

    assert.throws(
      () => insertSprint.run(betaProjectId, 16),
      /UNIQUE constraint failed: sprints.project_id, sprints.sprint_number/
    )
  })

  await t.test('failed imports can retry up to the configured limit', () => {
    assert.deepEqual(retryState({ importStatus: 'failed', retryCount: 0 }, 3), {
      allowed: true,
      isRetry: true,
      retryCount: 0,
      maximumRetries: 3,
    })
    assert.equal(retryState({ importStatus: 'failed', retryCount: 2 }, 3).allowed, true)
    assert.deepEqual(retryState({ importStatus: 'failed', retryCount: 3 }, 3), {
      allowed: false,
      isRetry: false,
      reason: 'retry limit reached (3/3)',
    })
  })

  await t.test('source validation issues remain retryable after correction without consuming import retries', () => {
    assert.deepEqual(retryState({ importStatus: 'failed', failureType: 'validation', retryCount: 3 }, 3), {
      allowed: true,
      isRetry: true,
      retryCount: 3,
      maximumRetries: 3,
    })
  })
})
