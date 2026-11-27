import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { after, test } from 'node:test'
import ExcelJS from 'exceljs'

const fixtureDirectory = await mkdtemp(path.join(os.tmpdir(), 'projecthub-poller-'))
process.env.PROJECTHUB_DB_PATH = path.join(fixtureDirectory, 'projecthub-fixture.db')
process.env.FORMS_WORKBOOK_STABLE_MS = '0'

const { default: db } = await import('../database/db.js')
const { executePoller } = await import('./excelPoller.js')
const workbookPath = path.join(fixtureDirectory, 'forms-fixture.xlsx')

const projectId = Number(db.prepare('INSERT INTO projects (name) VALUES (?)').run('Project Alpha').lastInsertRowid)
const employeeNames = ['Aditi Deshmukh', 'Siddharth Kulkarni', 'Nikhil Joshi', 'Kavya Menon', 'Neha Sharma']
const insertEmployee = db.prepare('INSERT INTO employees (name) VALUES (?)')
const insertMember = db.prepare('INSERT INTO project_members (project_id, employee_id) VALUES (?, ?)')
employeeNames.forEach((name) => insertMember.run(projectId, Number(insertEmployee.run(name).lastInsertRowid)))

async function createFormsFixture({ submissionReference = 'safe-fixture-1001', omitOverallRating = false } = {}) {
  const workbook = new ExcelJS.Workbook()
  const worksheet = workbook.addWorksheet('Sheet1')
  worksheet.getRow(1).getCell(1).value = 'Id'
  const row = worksheet.getRow(2)
  const submissionTime = new Date('2026-11-24T10:30:00.000Z')
  row.getCell(1).value = submissionReference
  row.getCell(3).value = submissionTime
  row.getCell(5).value = 'Fixture Submitter'
  row.getCell(8).value = submissionTime
  row.getCell(9).value = 'Project Alpha'
  row.getCell(11).value = 99
  row.getCell(12).value = new Date('2026-11-01T00:00:00.000Z')
  row.getCell(13).value = new Date('2026-11-14T00:00:00.000Z')
  row.getCell(14).value = 'Completed'
  row.getCell(25).value = 10
  row.getCell(26).value = 10
  row.getCell(27).value = 1
  row.getCell(28).value = 0
  row.getCell(33).value = employeeNames[0]
  row.getCell(39).value = employeeNames[1]
  row.getCell(45).value = employeeNames[2]
  row.getCell(51).value = employeeNames[3]
  row.getCell(57).value = employeeNames[4]
  ;[34, 35, 36, 37, 40, 41, 42, 43, 46, 47, 48, 49, 52, 53, 54, 55, 58, 59, 60, 61].forEach((column) => {
    if (!(omitOverallRating && column === 34)) row.getCell(column).value = 4
  })
  row.getCell(17).value = 'Fixture release'
  await workbook.xlsx.writeFile(workbookPath)
}

after(async () => {
  db.close()
  await rm(fixtureDirectory, { recursive: true, force: true })
})

test('dry-run polling detects an eligible isolated Forms response without database writes', async () => {
  await createFormsFixture()
  const results = await executePoller({ customPath: workbookPath, live: false })
  assert.equal(results.length, 1)
  assert.equal(results[0].eligible, true)
  assert.equal(results[0].payload.sprint.number, 99)
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM sprints').get().count, 0)

  await createFormsFixture({ submissionReference: 'safe-fixture-missing-rating', omitOverallRating: true })
  const invalidResults = await executePoller({ customPath: workbookPath, live: false })
  assert.equal(invalidResults[0].eligible, false)
  assert.match(invalidResults[0].errors.join(' '), /missing or invalid overall rating/)

  // Live polling records a single validation issue (rather than only a
  // notification), and repeated polling does not create duplicate records or
  // consume retry attempts while the source data remains unchanged.
  await executePoller({ customPath: workbookPath, live: true })
  await executePoller({ customPath: workbookPath, live: true })
  const validationIssue = db.prepare(`
    SELECT import_status, failure_type, retry_count, error_details
    FROM data_import_logs WHERE submission_reference = ?
  `).get('safe-fixture-missing-rating')
  assert.deepEqual(
    { status: validationIssue.import_status, failureType: validationIssue.failure_type, retries: validationIssue.retry_count },
    { status: 'failed', failureType: 'validation', retries: 0 },
  )
  assert.match(validationIssue.error_details, /missing or invalid overall rating/)
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM data_import_logs WHERE submission_reference = ?').get('safe-fixture-missing-rating').count, 1)

  await createFormsFixture()
  db.prepare(`
    INSERT INTO data_import_logs (submission_reference, project_id, sprint_number, import_status)
    VALUES (?, ?, ?, 'imported')
  `).run('safe-fixture-1001', projectId, 99)
  const duplicateResults = await executePoller({ customPath: workbookPath, live: false })
  assert.equal(duplicateResults[0].eligible, false)
  assert.match(duplicateResults[0].errors.join(' '), /already imported/)
})
