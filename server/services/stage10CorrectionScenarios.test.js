import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { after, test } from 'node:test'

// Configure isolated fixture environment BEFORE any module imports
const fixtureDirectory = await mkdtemp(path.join(os.tmpdir(), 'projecthub-stage10-'))
process.env.PROJECTHUB_DB_PATH = path.join(fixtureDirectory, 'projecthub-stage10.db')
process.env.PROJECTHUB_BACKUP_DIR = path.join(fixtureDirectory, 'backups')
process.env.FORMS_WORKBOOK_STABLE_MS = '0'

// Import modules with isolated DB path active
const { default: db } = await import('../database/db.js')
const { default: submissionRoutes } = await import('../routes/sprintSubmissionRoutes.js')

// Helper function to dispatch mock requests to submissionRoutes
function dispatchRequest(method, url, body = null) {
  return new Promise((resolve) => {
    let subUrl = url.replace(/^(?:https?:\/\/[^/]+)?(?:\/api\/sprint-submissions)?/, '')
    if (!subUrl || subUrl === '') subUrl = '/'

    const req = {
      method,
      url: subUrl,
      body,
      query: {},
      params: {},
      headers: { 'content-type': 'application/json' },
      get(name) {
        return this.headers[name.toLowerCase()]
      },
    }
    const res = {
      statusCode: 200,
      headers: {},
      status(c) {
        this.statusCode = c
        return this
      },
      json(data) {
        resolve({
          status: this.statusCode,
          ok: this.statusCode >= 200 && this.statusCode < 300,
          body: data,
        })
      },
    }
    submissionRoutes(req, res, (err) => {
      if (err) {
        resolve({
          status: 500,
          ok: false,
          body: { success: false, message: err.message },
        })
      } else {
        resolve({
          status: 404,
          ok: false,
          body: { success: false, message: `Route not matched: ${subUrl}` },
        })
      }
    })
  })
}

after(async () => {
  db.close()
  await rm(fixtureDirectory, { recursive: true, force: true })
})

// Seed baseline test data
const insertProject = db.prepare('INSERT INTO projects (name, status) VALUES (?, ?)')
const insertEmployee = db.prepare('INSERT INTO employees (name, designation) VALUES (?, ?)')
const insertMember = db.prepare('INSERT INTO project_members (project_id, employee_id) VALUES (?, ?)')
const insertSprint = db.prepare(`
  INSERT INTO sprints (project_id, sprint_number, start_date, end_date, tasks_completed, total_tasks, qa_bugs, client_bugs, status)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
`)
const insertImportLog = db.prepare(`
  INSERT INTO data_import_logs (submission_reference, project_id, sprint_id, sprint_number, submitted_by, import_status, error_details, failure_type)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)
`)

insertProject.run('Project Alpha', 'Active')
const pBeta = insertProject.run('Project Beta', 'Active').lastInsertRowid
const pGamma = insertProject.run('Project Gamma', 'Active').lastInsertRowid

const eArjun = insertEmployee.run('Arjun Mehta', 'Developer').lastInsertRowid
const ePriya = insertEmployee.run('Priya Shah', 'Tech Lead').lastInsertRowid
const eKaran = insertEmployee.run('Karan Joshi', 'QA Engineer').lastInsertRowid

insertMember.run(pBeta, eArjun)
insertMember.run(pBeta, ePriya)
insertMember.run(pBeta, eKaran)

// Baseline existing sprint for Beta
insertSprint.run(pBeta, 16, '2026-11-02', '2026-11-13', 22, 25, 3, 1, 'Completed')

// Pre-existing imported Gamma Sprint 33 (Reference '8')
const sGamma33 = insertSprint.run(pGamma, 33, '2026-10-15', '2026-10-28', 19, 20, 2, 0, 'Completed').lastInsertRowid
insertImportLog.run('8', pGamma, sGamma33, 33, 'Meera Joshi', 'imported', null, null)

// Pre-existing failed Beta Sprint 17 (Reference '7')
insertImportLog.run('7', pBeta, null, 17, 'Priya Shah', 'failed', 'Sprint start date (2026-12-14) is after end date (2026-11-29)', 'validation')

// Pre-seed original payload in overrides so tests do not rely on live Excel workbook access
const insertOverride = db.prepare(`
  INSERT INTO import_submission_overrides (submission_reference, original_payload, previous_error)
  VALUES (?, ?, ?)
`)
insertOverride.run('7', JSON.stringify({
  project: { id: pBeta, name: 'Project Beta' },
  sprint: { number: 17, startDate: '2026-12-14', endDate: '2026-11-29', status: 'In Progress', tasksCompleted: 20, totalTasks: 26, qaBugs: 6, clientBugs: 3 },
  performance: [{ employeeId: eArjun, overallRating: 3, qaRating: 3, teamLeadRating: 3, projectManagerRating: 3, remarks: 'OK' }],
  report: { releaseName: '3.2.0' },
}), 'Sprint start date (2026-12-14) is after end date (2026-11-29)')

test('Stage 10 Correction Scenarios Suite', async (t) => {
  // Scenario A: Beta Sprint 17 – validation failure due to incorrect dates. Correct the dates and retry.
  await t.test('Scenario A: Beta Sprint 17 date correction and successful retry', async () => {
    // 1. Check details endpoint returns editAvailable
    const detailsRes = await dispatchRequest('GET', '/api/sprint-submissions/import-issues/7')
    assert.equal(detailsRes.status, 200)
    assert.equal(detailsRes.body.issue.editAvailable, true)
    assert.equal(detailsRes.body.issue.issueStatus, 'validation_failed')

    // 2. Save corrected dates
    const correctionPayload = {
      project: { id: pBeta, name: 'Project Beta' },
      sprint: {
        number: 17,
        startDate: '2026-11-14',
        endDate: '2026-11-29',
        status: 'Completed',
        tasksCompleted: 20,
        totalTasks: 26,
        qaBugs: 6,
        clientBugs: 3,
      },
      performance: [
        { employeeId: eArjun, overallRating: 4, qaRating: 4, teamLeadRating: 4, projectManagerRating: 4, remarks: 'Good job' },
        { employeeId: ePriya, overallRating: 5, qaRating: 5, teamLeadRating: 5, projectManagerRating: 5, remarks: 'Excellent leadership' },
      ],
      report: {
        releaseName: '3.2.0',
        deploymentEnvironment: 'Staging',
        deploymentStatus: 'Deployed',
      },
    }

    const putRes = await dispatchRequest('PUT', '/api/sprint-submissions/import-issues/7', {
      payload: correctionPayload,
      correctedBy: 'Admin QA',
    })
    assert.equal(putRes.status, 200)
    assert.equal(putRes.body.valid, true)
    assert.equal(putRes.body.canRetry, true)

    // 3. Retry import
    const retryRes = await dispatchRequest('POST', '/api/sprint-submissions/import-issues/7/retry')
    assert.equal(retryRes.status, 200)
    assert.equal(retryRes.body.success, true)
    assert.match(retryRes.body.message, /imported successfully/)

    // Verify DB update
    const updatedLog = db.prepare('SELECT import_status, sprint_id, error_details FROM data_import_logs WHERE submission_reference = ?').get('7')
    assert.equal(updatedLog.import_status, 'imported')
    assert.ok(updatedLog.sprint_id > 0)
    assert.equal(updatedLog.error_details, null)
  })

  // Scenario B: A submission that was successfully imported must not be imported again.
  await t.test('Scenario B: Already imported submission cannot be retried', async () => {
    const retryRes = await dispatchRequest('POST', '/api/sprint-submissions/import-issues/7/retry')
    assert.equal(retryRes.status, 409)
    assert.match(retryRes.body.message, /already been imported/)
  })

  // Scenario C: A failed retry must retain its corrected values.
  await t.test('Scenario C: Failed retry retains corrected values and records attempt', async () => {
    // Setup a new failing record
    insertImportLog.run('99-fail', pBeta, null, 99, 'Tester', 'failed', 'Initial error', 'validation')

    const invalidCorrection = {
      project: { id: pBeta, name: 'Project Beta' },
      sprint: {
        number: 99,
        startDate: '2026-12-01',
        endDate: '2026-11-01', // start > end invalid
        status: 'Completed',
        tasksCompleted: 10,
        totalTasks: 10,
        qaBugs: 0,
        clientBugs: 0,
      },
      performance: [{ employeeId: eArjun, overallRating: 4, qaRating: 4, teamLeadRating: 4, projectManagerRating: 4, remarks: 'OK' }],
    }

    // Save correction
    await dispatchRequest('PUT', '/api/sprint-submissions/import-issues/99-fail', { payload: invalidCorrection })

    // Attempt retry
    const retryRes = await dispatchRequest('POST', '/api/sprint-submissions/import-issues/99-fail/retry')
    assert.equal(retryRes.status, 422)

    // Verify corrected payload is preserved in import_submission_overrides
    const override = db.prepare('SELECT corrected_payload FROM import_submission_overrides WHERE submission_reference = ?').get('99-fail')
    assert.ok(override)
    const parsed = JSON.parse(override.corrected_payload)
    assert.equal(parsed.sprint.startDate, '2026-12-01')
  })

  // Scenario D: A successful retry must update the status to Imported.
  await t.test('Scenario D: Status and summary update on successful retry', async () => {
    const logsRes = await dispatchRequest('GET', '/api/sprint-submissions/import-logs')
    assert.equal(logsRes.status, 200)
    const log7 = logsRes.body.logs.find((l) => l.submissionReference === '7')
    assert.equal(log7.issueStatus, 'imported')
    assert.equal(log7.importStatus, 'imported')
  })

  // Scenario E: Previous failed attempts must remain visible in history.
  await t.test('Scenario E: Attempt history retains all events', async () => {
    const attempts = db.prepare('SELECT event_type, outcome FROM import_retry_attempts WHERE submission_reference = ?').all('7')
    assert.ok(attempts.length >= 2) // correction + retry
    const correctionAttempt = attempts.find((a) => a.event_type === 'correction')
    assert.ok(correctionAttempt)
    const retryAttempt = attempts.find((a) => a.event_type === 'retry')
    assert.equal(retryAttempt.outcome, 'imported')
  })

  // Scenario F: Gamma Sprint 33, which is already imported, must remain successfully imported and must not be duplicated.
  await t.test('Scenario F: Gamma Sprint 33 remains protected against duplication', async () => {
    const retryRes = await dispatchRequest('POST', '/api/sprint-submissions/import-issues/8/retry')
    assert.equal(retryRes.status, 409)

    // Ensure only 1 sprint row exists for Gamma Sprint 33
    const gammaSprints = db.prepare('SELECT COUNT(*) as count FROM sprints WHERE project_id = ? AND sprint_number = 33').get(pGamma)
    assert.equal(gammaSprints.count, 1)
  })

  // Scenario G: Existing Alpha, Beta and Gamma sprint data must remain unchanged apart from intended corrections.
  await t.test('Scenario G: Baseline sprint counts are intact', async () => {
    // Beta has sprint 16 (baseline) + sprint 17 (imported via retry) = 2
    const betaSprints = db.prepare('SELECT COUNT(*) as count FROM sprints WHERE project_id = ?').get(pBeta)
    assert.equal(betaSprints.count, 2)

    // Gamma has sprint 33 (baseline) = 1
    const gammaSprints = db.prepare('SELECT COUNT(*) as count FROM sprints WHERE project_id = ?').get(pGamma)
    assert.equal(gammaSprints.count, 1)
  })
})
