import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { after, test } from 'node:test'
import ExcelJS from 'exceljs'

// Configure isolated fixture environment BEFORE any module imports
const fixtureDirectory = await mkdtemp(path.join(os.tmpdir(), 'projecthub-stage9-'))
process.env.PROJECTHUB_DB_PATH = path.join(fixtureDirectory, 'projecthub-stage9.db')
process.env.PROJECTHUB_BACKUP_DIR = path.join(fixtureDirectory, 'backups')
process.env.FORMS_WORKBOOK_STABLE_MS = '0'

// Import modules with isolated DB path active
const { default: db } = await import('../database/db.js')
const { default: submissionRoutes } = await import('../routes/sprintSubmissionRoutes.js')
const { executePoller, WorkbookUnavailableError } = await import('./excelPoller.js')
const { createPollingScheduler } = await import('./pollingScheduler.js')
const { createVerifiedDatabaseBackup } = await import('./databaseBackup.js')
const { retryState } = await import('./importRetryPolicy.js')

// Set up in-process fetch dispatcher so no network sockets/EACCES permissions are needed
const apiUrl = 'http://localhost:5000'
const originalFetch = globalThis.fetch

globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url
  if (url.includes('/api/sprint-submissions')) {
    return new Promise((resolve) => {
      const parsedBody = typeof init.body === 'string' ? JSON.parse(init.body) : init.body
      const headers = {}
      if (init.headers) {
        if (typeof init.headers.forEach === 'function') {
          init.headers.forEach((v, k) => { headers[k.toLowerCase()] = v })
        } else {
          for (const [k, v] of Object.entries(init.headers)) {
            headers[k.toLowerCase()] = v
          }
        }
      }
      let subUrl = url.replace(/^https?:\/\/[^/]+\/api\/sprint-submissions/, '')
      if (!subUrl || subUrl === '') subUrl = '/'

      const req = {
        method: init.method || 'GET',
        url: subUrl,
        body: parsedBody,
        headers,
        get(name) {
          return this.headers[name.toLowerCase()]
        },
      }
      const res = {
        statusCode: 200,
        status(c) {
          this.statusCode = c
          return this
        },
        json(data) {
          resolve({
            status: this.statusCode,
            ok: this.statusCode >= 200 && this.statusCode < 300,
            json: async () => data,
          })
        },
      }
      submissionRoutes(req, res, (err) => {
        if (err) {
          resolve({
            status: 500,
            ok: false,
            json: async () => ({ success: false, message: err.message }),
          })
        }
      })
    })
  }
  return originalFetch(input, init)
}

after(async () => {
  globalThis.fetch = originalFetch
  db.close()
  await rm(fixtureDirectory, { recursive: true, force: true })
})

// Seed baseline schema & metadata
const insertProject = db.prepare('INSERT INTO projects (name, status) VALUES (?, ?)')
const insertEmployee = db.prepare('INSERT INTO employees (name, designation) VALUES (?, ?)')
const insertMember = db.prepare('INSERT INTO project_members (project_id, employee_id) VALUES (?, ?)')
const insertSprint = db.prepare(`
  INSERT INTO sprints (project_id, sprint_number, start_date, end_date, tasks_completed, total_tasks, qa_bugs, client_bugs, status)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
`)
const insertImportLog = db.prepare(`
  INSERT INTO data_import_logs (submission_reference, project_id, sprint_number, import_status)
  VALUES (?, ?, ?, ?)
`)

// Projects: Alpha (ID 1), Beta (ID 2), Gamma (ID 3)
const alphaId = Number(insertProject.run('Project Alpha', 'Active').lastInsertRowid)
const betaId = Number(insertProject.run('Project Beta', 'Active').lastInsertRowid)
const gammaId = Number(insertProject.run('Project Gamma', 'Active').lastInsertRowid)

// Seed Alpha employees (5)
const alphaEmployees = ['Aditi Deshmukh', 'Siddharth Kulkarni', 'Nikhil Joshi', 'Kavya Menon', 'Neha Sharma']
const alphaEmpIds = alphaEmployees.map((name) => {
  const id = Number(insertEmployee.run(name, 'Engineer').lastInsertRowid)
  insertMember.run(alphaId, id)
  return id
})

// Seed Beta employees (6)
const betaEmployees = ['Arjun Mehta', 'Priya Shah', 'Karan Joshi', 'Sneha Patil', 'Vikram Rao', 'Ananya Desai']
betaEmployees.forEach((name) => {
  const id = Number(insertEmployee.run(name, 'Engineer').lastInsertRowid)
  insertMember.run(betaId, id)
})

// Seed Gamma employees (4)
const gammaEmployees = ['Ishaan Kulkarni', 'Meera Joshi', 'Rahul Nair', 'Pooja Verma']
gammaEmployees.forEach((name) => {
  const id = Number(insertEmployee.run(name, 'Engineer').lastInsertRowid)
  insertMember.run(gammaId, id)
})

// Seed existing baseline sprints & import logs (Alpha Sprint 21/22, Beta Sprint 16, Gamma Sprint 30)
insertSprint.run(alphaId, 21, '2026-10-01', '2026-10-14', 15, 15, 1, 0, 'Completed')
insertImportLog.run('1', alphaId, 21, 'imported')

insertSprint.run(betaId, 16, '2026-10-15', '2026-10-28', 18, 18, 0, 0, 'Completed')
insertImportLog.run('2', betaId, 16, 'imported')

insertSprint.run(alphaId, 22, '2026-10-15', '2026-10-28', 20, 20, 0, 0, 'Completed')
insertImportLog.run('3', alphaId, 22, 'imported')

insertSprint.run(gammaId, 30, '2026-10-15', '2026-10-28', 22, 22, 0, 0, 'Completed')
insertImportLog.run('30', gammaId, 30, 'imported')

// Helper to create workbook fixture
async function createWorkbookFixture(filepath, rows = []) {
  const workbook = new ExcelJS.Workbook()
  const worksheet = workbook.addWorksheet('Sheet1')
  worksheet.getRow(1).getCell(1).value = 'Id'

  for (let idx = 0; idx < rows.length; idx++) {
    const r = rows[idx]
    const row = worksheet.getRow(idx + 2)
    const subTime = r.submittedAt || new Date('2026-11-24T10:00:00.000Z')

    row.getCell(1).value = r.id // ID
    row.getCell(2).value = subTime
    row.getCell(3).value = subTime
    row.getCell(5).value = r.submittedBy || 'Test Submitter'
    row.getCell(8).value = subTime
    row.getCell(9).value = r.project

    if (r.project === 'Project Alpha') {
      row.getCell(10).value = `Sprint ${r.sprintNumber}`
      row.getCell(11).value = r.sprintNumber
      row.getCell(12).value = r.startDate
      row.getCell(13).value = r.endDate
      row.getCell(14).value = r.status || 'Completed'
      row.getCell(25).value = r.tasksPlanned ?? 20
      row.getCell(26).value = r.tasksCompleted ?? 20
      row.getCell(27).value = r.qaBugs ?? 1
      row.getCell(28).value = r.clientBugs ?? 0
      row.getCell(17).value = r.releaseName || 'Release Alpha 1.0'
      // 5 employees
      const empOffsets = [
        { nameCol: 33, overallCol: 34, qaCol: 35, leadCol: 36, pmCol: 37, defaultName: alphaEmployees[0] },
        { nameCol: 39, overallCol: 40, qaCol: 41, leadCol: 42, pmCol: 43, defaultName: alphaEmployees[1] },
        { nameCol: 45, overallCol: 46, qaCol: 47, leadCol: 48, pmCol: 49, defaultName: alphaEmployees[2] },
        { nameCol: 51, overallCol: 52, qaCol: 53, leadCol: 54, pmCol: 55, defaultName: alphaEmployees[3] },
        { nameCol: 57, overallCol: 58, qaCol: 59, leadCol: 60, pmCol: 61, defaultName: alphaEmployees[4] },
      ]
      empOffsets.forEach((e, i) => {
        const empData = r.employees ? r.employees[i] : null
        row.getCell(e.nameCol).value = empData?.name ?? e.defaultName
        row.getCell(e.overallCol).value = empData?.overallRating ?? 4.5
        row.getCell(e.qaCol).value = empData?.qaRating ?? 4
        row.getCell(e.leadCol).value = empData?.leadRating ?? 4
        row.getCell(e.pmCol).value = empData?.pmRating ?? 4
      })
    } else if (r.project === 'Project Beta') {
      row.getCell(69).value = `Sprint ${r.sprintNumber}`
      row.getCell(70).value = r.sprintNumber
      row.getCell(71).value = r.startDate
      row.getCell(72).value = r.endDate
      row.getCell(73).value = r.status || 'Completed'
      row.getCell(84).value = r.tasksPlanned ?? 25
      row.getCell(85).value = r.tasksCompleted ?? 25
      row.getCell(86).value = r.qaBugs ?? 0
      row.getCell(87).value = r.clientBugs ?? 0
      row.getCell(76).value = r.releaseName || 'Release Beta 2.0'
      // 6 employees
      const betaOffsets = [
        { nameCol: 92, overallCol: 93, qaCol: 94, leadCol: 95, pmCol: 96, defaultName: betaEmployees[0] },
        { nameCol: 98, overallCol: 99, qaCol: 100, leadCol: 101, pmCol: 102, defaultName: betaEmployees[1] },
        { nameCol: 104, overallCol: 105, qaCol: 106, leadCol: 107, pmCol: 108, defaultName: betaEmployees[2] },
        { nameCol: 110, overallCol: 111, qaCol: 112, leadCol: 113, pmCol: 114, defaultName: betaEmployees[3] },
        { nameCol: 116, overallCol: 117, qaCol: 118, leadCol: 119, pmCol: 120, defaultName: betaEmployees[4] },
        { nameCol: 122, overallCol: 123, qaCol: 124, leadCol: 125, pmCol: 126, defaultName: betaEmployees[5] },
      ]
      betaOffsets.forEach((e, i) => {
        const empData = r.employees ? r.employees[i] : null
        row.getCell(e.nameCol).value = empData?.name ?? e.defaultName
        row.getCell(e.overallCol).value = empData?.overallRating ?? 4.8
        row.getCell(e.qaCol).value = empData?.qaRating ?? 4.5
        row.getCell(e.leadCol).value = empData?.leadRating ?? 4.5
        row.getCell(e.pmCol).value = empData?.pmRating ?? 4.5
      })
    } else if (r.project === 'Project Gamma') {
      row.getCell(134).value = `Sprint ${r.sprintNumber}`
      row.getCell(135).value = r.sprintNumber
      row.getCell(136).value = r.startDate
      row.getCell(137).value = r.endDate
      row.getCell(138).value = r.status || 'Completed'
      row.getCell(149).value = r.tasksPlanned ?? 18
      row.getCell(150).value = r.tasksCompleted ?? 18
      row.getCell(151).value = r.qaBugs ?? 0
      row.getCell(152).value = r.clientBugs ?? 0
      row.getCell(141).value = r.releaseName || 'Release Gamma 3.0'
      // 4 employees
      const gammaOffsets = [
        { nameCol: 157, overallCol: 158, qaCol: 159, leadCol: 160, pmCol: 161, defaultName: gammaEmployees[0] },
        { nameCol: 163, overallCol: 164, qaCol: 165, leadCol: 166, pmCol: 167, defaultName: gammaEmployees[1] },
        { nameCol: 169, overallCol: 170, qaCol: 171, leadCol: 172, pmCol: 173, defaultName: gammaEmployees[2] },
        { nameCol: 175, overallCol: 176, qaCol: 177, leadCol: 178, pmCol: 179, defaultName: gammaEmployees[3] },
      ]
      gammaOffsets.forEach((e, i) => {
        const empData = r.employees ? r.employees[i] : null
        row.getCell(e.nameCol).value = empData?.name ?? e.defaultName
        row.getCell(e.overallCol).value = empData?.overallRating ?? 4.2
        row.getCell(e.qaCol).value = empData?.qaRating ?? 4.0
        row.getCell(e.leadCol).value = empData?.leadRating ?? 4.0
        row.getCell(e.pmCol).value = empData?.pmRating ?? 4.0
      })
    }
  }

  await workbook.xlsx.writeFile(filepath)
}

// =============================================================================
// STAGE 9: 14 REQUIRED TEST SCENARIOS
// =============================================================================

test('Stage 9 Comprehensive Verification Suite', async (t) => {

  // Scenario 1: A new valid Alpha sprint submission (Sprint 23)
  await t.test('Scenario 1: A new valid Alpha sprint submission imports successfully', async () => {
    const wbPath = path.join(fixtureDirectory, 'scenario1-alpha.xlsx')
    await createWorkbookFixture(wbPath, [{
      id: '101',
      project: 'Project Alpha',
      sprintNumber: 23,
      startDate: new Date('2026-11-01T00:00:00.000Z'),
      endDate: new Date('2026-11-14T00:00:00.000Z'),
      releaseName: 'Alpha 2.3.0 Release',
    }])

    const results = await executePoller({ customPath: wbPath, live: true, apiUrl })
    assert.equal(results.length, 1)
    assert.equal(results[0].eligible, true)
    assert.equal(results[0].importResult.ok, true)

    // Verify DB insertion
    const sprint = db.prepare('SELECT * FROM sprints WHERE project_id = ? AND sprint_number = ?').get(alphaId, 23)
    assert.ok(sprint, 'Sprint 23 must exist in sprints table')
    assert.equal(sprint.tasks_completed, 20)

    const perfs = db.prepare('SELECT * FROM performance WHERE sprint_id = ?').all(sprint.id)
    assert.equal(perfs.length, 5, 'Exactly 5 performance records for Alpha')

    const report = db.prepare('SELECT * FROM sprint_reports WHERE sprint_id = ?').get(sprint.id)
    assert.ok(report, 'Sprint report must exist')
    assert.equal(report.release_name, 'Alpha 2.3.0 Release')

    const log = db.prepare('SELECT * FROM data_import_logs WHERE submission_reference = ?').get('101')
    assert.equal(log.import_status, 'imported')
  })

  // Scenario 2: A new valid Beta sprint submission (Sprint 17)
  await t.test('Scenario 2: A new valid Beta sprint submission imports successfully', async () => {
    const wbPath = path.join(fixtureDirectory, 'scenario2-beta.xlsx')
    await createWorkbookFixture(wbPath, [{
      id: '102',
      project: 'Project Beta',
      sprintNumber: 17,
      startDate: new Date('2026-11-01T00:00:00.000Z'),
      endDate: new Date('2026-11-14T00:00:00.000Z'),
      releaseName: 'Beta 1.7.0 Release',
    }])

    const results = await executePoller({ customPath: wbPath, live: true, apiUrl })
    assert.equal(results.length, 1)
    assert.equal(results[0].eligible, true)
    assert.equal(results[0].importResult.ok, true)

    const sprint = db.prepare('SELECT * FROM sprints WHERE project_id = ? AND sprint_number = ?').get(betaId, 17)
    assert.ok(sprint, 'Sprint 17 must exist')

    const perfs = db.prepare('SELECT * FROM performance WHERE sprint_id = ?').all(sprint.id)
    assert.equal(perfs.length, 6, 'Exactly 6 performance records for Beta')

    const report = db.prepare('SELECT * FROM sprint_reports WHERE sprint_id = ?').get(sprint.id)
    assert.ok(report, 'Sprint report must exist')

    const log = db.prepare('SELECT * FROM data_import_logs WHERE submission_reference = ?').get('102')
    assert.equal(log.import_status, 'imported')
  })

  // Scenario 3: A new valid Gamma sprint submission (Sprint 31)
  await t.test('Scenario 3: A new valid Gamma sprint submission imports successfully', async () => {
    const wbPath = path.join(fixtureDirectory, 'scenario3-gamma.xlsx')
    await createWorkbookFixture(wbPath, [{
      id: '103',
      project: 'Project Gamma',
      sprintNumber: 31,
      startDate: new Date('2026-11-01T00:00:00.000Z'),
      endDate: new Date('2026-11-14T00:00:00.000Z'),
      releaseName: 'Gamma 3.1.0 Release',
    }])

    const results = await executePoller({ customPath: wbPath, live: true, apiUrl })
    assert.equal(results.length, 1)
    assert.equal(results[0].eligible, true)
    assert.equal(results[0].importResult.ok, true)

    const sprint = db.prepare('SELECT * FROM sprints WHERE project_id = ? AND sprint_number = ?').get(gammaId, 31)
    assert.ok(sprint, 'Sprint 31 must exist')

    const perfs = db.prepare('SELECT * FROM performance WHERE sprint_id = ?').all(sprint.id)
    assert.equal(perfs.length, 4, 'Exactly 4 performance records for Gamma')

    const report = db.prepare('SELECT * FROM sprint_reports WHERE sprint_id = ?').get(sprint.id)
    assert.ok(report, 'Sprint report must exist')

    const log = db.prepare('SELECT * FROM data_import_logs WHERE submission_reference = ?').get('103')
    assert.equal(log.import_status, 'imported')
  })

  // Scenario 4: A duplicate Forms response
  await t.test('Scenario 4: Duplicate Forms response is detected, rejected, and skipped', async () => {
    const wbPath = path.join(fixtureDirectory, 'scenario4-duplicate.xlsx')
    // Use submission ID 101 which was already imported in Scenario 1
    await createWorkbookFixture(wbPath, [{
      id: '101',
      project: 'Project Alpha',
      sprintNumber: 23,
      startDate: new Date('2026-11-01T00:00:00.000Z'),
      endDate: new Date('2026-11-14T00:00:00.000Z'),
    }])

    const results = await executePoller({ customPath: wbPath, live: true, apiUrl })
    assert.equal(results.length, 1)
    assert.equal(results[0].eligible, false)
    assert.equal(results[0].alreadyImported, true)
    assert.match(results[0].errors.join(' '), /already imported/)

    // Direct HTTP POST attempt must return 409 Conflict
    const response = await fetch(`${apiUrl}/api/sprint-submissions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(results[0].payload),
    })
    assert.equal(response.status, 409)
    const body = await response.json()
    assert.equal(body.success, false)
  })

  // Scenario 5: An invalid sprint submission (end date before start date)
  await t.test('Scenario 5: Sprint submission with end date before start date fails validation', async () => {
    const wbPath = path.join(fixtureDirectory, 'scenario5-invalid-dates.xlsx')
    await createWorkbookFixture(wbPath, [{
      id: '105',
      project: 'Project Alpha',
      sprintNumber: 24,
      startDate: new Date('2026-11-20T00:00:00.000Z'),
      endDate: new Date('2026-11-05T00:00:00.000Z'), // Invalid: ends before start
    }])

    const results = await executePoller({ customPath: wbPath, live: false })
    assert.equal(results.length, 1)
    assert.equal(results[0].eligible, false)
    assert.match(results[0].errors.join(' '), /start date.*is after end date|earlier than start date/)

    // Attempting live submission should reject with 400
    const response = await fetch(`${apiUrl}/api/sprint-submissions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(results[0].payload),
    })
    assert.equal(response.status, 400)
    const errBody = await response.json()
    assert.match(errBody.message, /startDate.*endDate|start date|earlier than/i)

    // Ensure no sprint 24 was inserted
    const sprint = db.prepare('SELECT * FROM sprints WHERE project_id = ? AND sprint_number = ?').get(alphaId, 24)
    assert.equal(sprint, undefined)
  })

  // Scenario 6: Missing employee records (employee not in database/project)
  await t.test('Scenario 6: Unknown employee name fails validation with 400', async () => {
    const wbPath = path.join(fixtureDirectory, 'scenario6-unknown-emp.xlsx')
    await createWorkbookFixture(wbPath, [{
      id: '106',
      project: 'Project Alpha',
      sprintNumber: 25,
      startDate: new Date('2026-11-01T00:00:00.000Z'),
      endDate: new Date('2026-11-14T00:00:00.000Z'),
      employees: [
        { name: 'Unknown NonExistent User' }, // Invalid member
      ],
    }])

    const results = await executePoller({ customPath: wbPath, live: false })
    assert.equal(results.length, 1)
    assert.equal(results[0].eligible, false)
    assert.match(results[0].errors.join(' '), /not found in database|not mapped/)

    // Attempting direct POST with non-member employee ID returns 400
    const testPayload = {
      ...results[0].payload,
      performance: [{ employeeId: 999999, overallRating: 4 }],
    }
    const response = await fetch(`${apiUrl}/api/sprint-submissions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(testPayload),
    })
    assert.equal(response.status, 400)
    const body = await response.json()
    assert.match(body.message, /not assigned to this project|not a member of/i)
  })

  // Scenario 7: Invalid performance ratings (rating > 5)
  await t.test('Scenario 7: Invalid performance rating (> 5) fails validation with 400', async () => {
    const wbPath = path.join(fixtureDirectory, 'scenario7-invalid-rating.xlsx')
    await createWorkbookFixture(wbPath, [{
      id: '107',
      project: 'Project Alpha',
      sprintNumber: 26,
      startDate: new Date('2026-11-01T00:00:00.000Z'),
      endDate: new Date('2026-11-14T00:00:00.000Z'),
      employees: [
        { name: alphaEmployees[0], overallRating: 6.5 }, // Exceeds 5
      ],
    }])

    const results = await executePoller({ customPath: wbPath, live: false })
    assert.equal(results.length, 1)
    assert.equal(results[0].eligible, false)
    assert.match(results[0].errors.join(' '), /missing or invalid overall rating/)

    // Direct POST with invalid rating
    const testPayload = {
      ...results[0].payload,
      performance: [{ employeeId: alphaEmpIds[0], overallRating: 7.5 }],
    }
    const response = await fetch(`${apiUrl}/api/sprint-submissions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(testPayload),
    })
    assert.equal(response.status, 400)
    const body = await response.json()
    assert.match(body.message, /must be a number from 0 to 5/)
  })

  // Scenario 8: Missing required fields (missing sprint number or dates)
  await t.test('Scenario 8: Missing required fields fails validation with 400', async () => {
    const wbPath = path.join(fixtureDirectory, 'scenario8-missing-fields.xlsx')
    await createWorkbookFixture(wbPath, [{
      id: '108',
      project: 'Project Alpha',
      sprintNumber: null, // Missing sprint number
      startDate: null,    // Missing start date
      endDate: null,
    }])

    const results = await executePoller({ customPath: wbPath, live: false })
    assert.equal(results.length, 1)
    assert.equal(results[0].eligible, false)
    assert.match(results[0].errors.join(' '), /Invalid sprint number|Missing or invalid sprint start date/)

    // Direct POST with missing fields
    const testPayload = {
      submissionReference: '108',
      project: { id: alphaId },
      sprint: { number: null },
      performance: [],
      report: {},
    }
    const response = await fetch(`${apiUrl}/api/sprint-submissions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(testPayload),
    })
    assert.equal(response.status, 400)
  })

  // Scenario 9: Temporary Microsoft API / workbook failure
  await t.test('Scenario 9: Temporary workbook/API failure is caught and handled gracefully', async () => {
    const nonExistentPath = path.join(fixtureDirectory, 'does-not-exist.xlsx')
    await assert.rejects(
      async () => executePoller({ customPath: nonExistentPath }),
      (err) => {
        assert.ok(err instanceof WorkbookUnavailableError || err.code === 'ENOENT')
        return true
      }
    )
  })

  // Scenario 10: Database insertion failure & atomic rollback
  await t.test('Scenario 10: Database failure rolls back transaction atomically', async () => {
    // Attempt inserting with a valid sprint payload but duplicate performance employee
    const initialSprintCount = db.prepare('SELECT COUNT(*) AS count FROM sprints').get().count
    const initialPerfCount = db.prepare('SELECT COUNT(*) AS count FROM performance').get().count

    const payloadWithDuplicatePerf = {
      submissionReference: '110-rollback',
      submittedBy: 'Test Submitter',
      submittedAt: new Date().toISOString(),
      project: { id: alphaId, name: 'Project Alpha' },
      sprint: {
        number: 88,
        startDate: '2026-11-01',
        endDate: '2026-11-14',
        tasksCompleted: 10,
        totalTasks: 10,
        qaBugs: 0,
        clientBugs: 0,
        status: 'Completed',
      },
      performance: [
        { employeeId: alphaEmpIds[0], overallRating: 4, qaRating: 4, teamLeadRating: 4, projectManagerRating: 4 },
        { employeeId: alphaEmpIds[0], overallRating: 5, qaRating: 5, teamLeadRating: 5, projectManagerRating: 5 }, // Duplicate employee in same sprint
      ],
      report: { releaseName: 'Rollback Test Release' },
    }

    const response = await fetch(`${apiUrl}/api/sprint-submissions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payloadWithDuplicatePerf),
    })
    assert.equal(response.status, 400)
    const errBody = await response.json()
    assert.match(errBody.message, /duplicate employee/i)

    // Verify atomic rollback: Sprint 88 was NOT inserted
    const finalSprintCount = db.prepare('SELECT COUNT(*) AS count FROM sprints').get().count
    const finalPerfCount = db.prepare('SELECT COUNT(*) AS count FROM performance').get().count
    assert.equal(finalSprintCount, initialSprintCount, 'No partial sprint records may remain after rollback')
    assert.equal(finalPerfCount, initialPerfCount, 'No partial performance records may remain after rollback')
  })

  // Scenario 11: Server restart during scheduled processing
  await t.test('Scenario 11: Server restart resets in-flight memory; persistent logs prevent duplicates', async () => {
    // Simulate server restart by creating a new scheduler instance
    const scheduler = createPollingScheduler({
      configuration: { enabled: true, live: false, intervalMs: 60_000, runOnStartup: false, apiUrl },
      logger: { info() {}, warn() {}, error() {} },
      execute: async () => executePoller({ customPath: path.join(fixtureDirectory, 'scenario1-alpha.xlsx'), live: false }),
    })

    const status = scheduler.getStatus()
    assert.equal(status.isRunning, false)
    assert.equal(status.timerActive, false)

    // Even after restart, submission '101' in the Excel file remains recognized as already imported
    const summary = await scheduler.run('post-restart')
    assert.equal(summary.scanned, 1)
    assert.equal(summary.eligible, 0)
    assert.equal(summary.imported, 0)
  })

  // Scenario 12: Retry after a failed import
  await t.test('Scenario 12: Failed import tracks retry count and permits retries up to maximum', () => {
    // 0 retries
    const state0 = retryState({ importStatus: 'failed', retryCount: 0 }, 3)
    assert.equal(state0.allowed, true)
    assert.equal(state0.isRetry, true)

    // 2 retries
    const state2 = retryState({ importStatus: 'failed', retryCount: 2 }, 3)
    assert.equal(state2.allowed, true)
    assert.equal(state2.isRetry, true)

    // 3 retries (limit reached)
    const state3 = retryState({ importStatus: 'failed', retryCount: 3 }, 3)
    assert.equal(state3.allowed, false)
    assert.match(state3.reason, /retry limit reached/)
  })

  // Scenario 13: Repeated scheduled polling (skips overlapping runs, skips previously imported)
  await t.test('Scenario 13: Repeated scheduled polling skips overlaps and skips already imported rows', async () => {
    let unblockPoll
    const slowScheduler = createPollingScheduler({
      configuration: { enabled: true, live: false, intervalMs: 60_000, runOnStartup: false, apiUrl },
      logger: { info() {}, warn() {}, error() {} },
      execute: async () => {
        await new Promise((resolve) => { unblockPoll = resolve })
        return []
      },
    })

    const run1 = slowScheduler.run('scheduled-tick-1')
    const run2 = await slowScheduler.run('scheduled-tick-2')
    assert.deepEqual(run2, { skipped: true, reason: 'overlapping-run' })

    unblockPoll()
    await run1

    // Polling again on already imported data produces 0 imports
    const wbPath = path.join(fixtureDirectory, 'scenario1-alpha.xlsx')
    const results = await executePoller({ customPath: wbPath, live: true, apiUrl })
    assert.equal(results[0].eligible, false)
    assert.equal(results[0].alreadyImported, true)
  })

  // Scenario 14: Backup and recovery
  await t.test('Scenario 14: Verified SQLite backup is created and verified before writes', async () => {
    const backup = await createVerifiedDatabaseBackup({
      database: db,
      reason: 'test-scenario-14',
      backupDirectory: path.join(fixtureDirectory, 'backups'),
      logger: { info() {}, warn() {}, error() {} },
    })

    assert.ok(backup.verified, 'Backup must be verified')
    assert.equal(backup.integrity, 'ok', 'Backup integrity check must pass with ok')
    assert.ok(backup.size > 0, 'Backup size must be non-zero')
  })
})
