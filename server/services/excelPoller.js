/**
 * ProjectHub – Microsoft Forms Excel Reader / Poller Service
 * 
 * Reads the Microsoft Forms response workbook from OneDrive using ExcelJS,
 * processes project branching, converts serial dates/times and rating scales,
 * checks duplicate submissions and sprint conflicts against SQLite,
 * and builds payloads compatible with POST /api/sprint-submissions.
 * 
 * Supports:
 *   - Dry-run mode (--dry-run)
 *   - Controlled live-import mode (--live)
 *   - Targeted single-response import (--id <number>)
 */

import ExcelJS from 'exceljs'
import { constants } from 'node:fs'
import { access, stat } from 'node:fs/promises'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import db from '../database/db.js'
import { createVerifiedDatabaseBackup } from './databaseBackup.js'
import { maxFailedImportRetries, retryState } from './importRetryPolicy.js'
import { recordNotification } from './notificationService.js'
import {
  cleanText,
  parseRating,
  toISODate,
  toISODateTime,
  GLOBAL_COLUMNS,
  PROJECT_CONFIGS,
} from './columnMap.js'

/**
 * Loads employee and assignment metadata from the database for validation.
 */
function loadDatabaseMetadata() {
  const employees = db.prepare('SELECT id, name FROM employees').all()
  const employeeByName = new Map()
  for (const emp of employees) {
    employeeByName.set(cleanText(emp.name).toLowerCase(), emp.id)
  }

  const projectMembers = db.prepare('SELECT project_id, employee_id FROM project_members').all()
  const assignedByProject = new Map()
  for (const pm of projectMembers) {
    if (!assignedByProject.has(pm.project_id)) {
      assignedByProject.set(pm.project_id, new Set())
    }
    assignedByProject.get(pm.project_id).add(pm.employee_id)
  }

  const existingSprints = db.prepare('SELECT project_id, sprint_number FROM sprints').all()
  const sprintExists = new Set(
    existingSprints.map((s) => `${s.project_id}-${s.sprint_number}`)
  )

  const importLogs = db.prepare(`
    SELECT
      submission_reference,
      import_status AS importStatus,
      failure_type AS failureType,
      retry_count AS retryCount
    FROM data_import_logs
  `).all()
  const importLogMap = new Map()
  for (const log of importLogs) {
    importLogMap.set(String(log.submission_reference), log)
  }

  return { employeeByName, assignedByProject, sprintExists, importLogMap }
}

const upsertValidationFailure = db.prepare(`
  INSERT INTO data_import_logs (
    submission_reference, project_id, sprint_number, submitted_by,
    submission_date, import_status, error_details, failure_type
  ) VALUES (?, ?, ?, ?, ?, 'failed', ?, 'validation')
  ON CONFLICT(submission_reference) DO UPDATE SET
    project_id = excluded.project_id,
    sprint_number = excluded.sprint_number,
    submitted_by = excluded.submitted_by,
    submission_date = excluded.submission_date,
    error_details = excluded.error_details,
    failure_type = 'validation',
    updated_at = CURRENT_TIMESTAMP
  WHERE data_import_logs.import_status = 'failed'
`)

const insertOriginalOverride = db.prepare(`
  INSERT OR IGNORE INTO import_submission_overrides (
    submission_reference, original_payload, previous_error, validation_errors
  ) VALUES (?, ?, ?, ?)
`)

function recordValidationFailureIssue(result) {
  if (!result.submissionReference || !result.projectId || !result.sprintNumber || !result.errors.length) return
  const firstError = result.errors[0].slice(0, 2_000)
  upsertValidationFailure.run(
    result.submissionReference,
    result.projectId,
    result.sprintNumber,
    result.submittedBy || null,
    result.submittedAt || null,
    firstError,
  )
  if (result.payload) {
    insertOriginalOverride.run(
      result.submissionReference,
      JSON.stringify(result.payload),
      firstError,
      JSON.stringify(result.errors),
    )
  }
}

export class WorkbookUnavailableError extends Error {
  constructor(message, cause) {
    super(message, { cause })
    this.name = 'WorkbookUnavailableError'
  }
}

function configuredNonNegativeInteger(value, fallback) {
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : fallback
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

function isTemporaryWorkbookError(error) {
  return ['EACCES', 'EBUSY', 'EPERM', 'ENOENT'].includes(error?.code)
}

function hasValidRating(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 && value <= 5
  const text = cleanText(value)
  const match = text?.match(/^(\d+(?:\.\d+)?)/)
  if (!match) return false
  const parsed = Number(match[1])
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 5
}

/**
 * Reads a OneDrive workbook only after it is readable and stable. A second
 * stat after ExcelJS reads prevents using a file that changed during parsing.
 */
export async function readWorkbookSafely(workbookPath, {
  stableForMs = configuredNonNegativeInteger(process.env.FORMS_WORKBOOK_STABLE_MS, 5_000),
  retries = configuredNonNegativeInteger(process.env.FORMS_WORKBOOK_READ_RETRIES, 2),
  retryDelayMs = configuredNonNegativeInteger(process.env.FORMS_WORKBOOK_RETRY_DELAY_MS, 1_000),
  logger = console,
} = {}) {
  let lastError

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const before = await stat(workbookPath)
      if (!before.isFile() || before.size === 0) {
        throw new WorkbookUnavailableError('Workbook is missing, empty, or not a regular file')
      }
      await access(workbookPath, constants.R_OK)

      const fileAgeMs = Date.now() - before.mtimeMs
      if (fileAgeMs < stableForMs) {
        throw new WorkbookUnavailableError(`Workbook changed ${Math.max(0, Math.round(fileAgeMs))}ms ago and is still stabilizing`)
      }

      const workbook = new ExcelJS.Workbook()
      await workbook.xlsx.readFile(workbookPath)

      const after = await stat(workbookPath)
      if (before.size !== after.size || before.mtimeMs !== after.mtimeMs) {
        throw new WorkbookUnavailableError('Workbook changed while it was being read')
      }

      return {
        workbook,
        lastModified: before.mtime.toISOString(),
        size: before.size,
        attempts: attempt + 1,
      }
    } catch (error) {
      lastError = error instanceof WorkbookUnavailableError
        ? error
        : new WorkbookUnavailableError(`Workbook is unavailable: ${error.message}`, error)

      if (!isTemporaryWorkbookError(error) && !(error instanceof WorkbookUnavailableError)) break
      if (attempt < retries) {
        logger.warn(`[poller] Workbook unavailable (attempt ${attempt + 1}/${retries + 1}): ${lastError.message}`)
        await delay(retryDelayMs)
      }
    }
  }

  throw lastError
}

/**
 * Extracts and transforms a single Excel worksheet row into an API submission payload.
 */
export function parseRow(row, meta) {
  const errors = []
  const warnings = []

  // Global columns
  const rawId = row.getCell(GLOBAL_COLUMNS.id).value
  const submissionReference = rawId !== undefined && rawId !== null ? String(rawId).trim() : null
  if (!submissionReference) {
    errors.push('Row missing unique Id (submissionReference)')
  }

  const submittedBy = cleanText(row.getCell(GLOBAL_COLUMNS.submittedBy).value)
    || cleanText(row.getCell(GLOBAL_COLUMNS.name).value)
    || 'Anonymous'

  const rawCompletionTime = row.getCell(GLOBAL_COLUMNS.completionTime).value
  const rawSubmissionDate = row.getCell(GLOBAL_COLUMNS.submissionDate).value
  const submittedAt = toISODateTime(rawSubmissionDate || rawCompletionTime, rawCompletionTime)
  if (!submittedAt) {
    errors.push('Missing or invalid submission date')
  }

  // Branching: Identify project
  const rawSelectProject = cleanText(row.getCell(GLOBAL_COLUMNS.selectProject).value)
  if (!rawSelectProject) {
    errors.push('Missing "Select Project" value')
    return {
      submissionReference,
      submittedBy,
      submittedAt,
      project: null,
      errors,
      warnings,
      payload: null,
      eligible: false,
    }
  }

  // Match project
  let matchedConfig = null
  for (const cfg of Object.values(PROJECT_CONFIGS)) {
    if (rawSelectProject.toLowerCase().includes(cfg.name.toLowerCase())) {
      matchedConfig = cfg
      break
    }
  }

  if (!matchedConfig) {
    errors.push(`Unrecognized project: "${rawSelectProject}"`)
    return {
      submissionReference,
      submittedBy,
      submittedAt,
      project: rawSelectProject,
      errors,
      warnings,
      payload: null,
      eligible: false,
    }
  }

  const projectId = matchedConfig.projectId
  const projectName = matchedConfig.name
  const sprintCols = matchedConfig.sprint
  const reportCols = matchedConfig.report

  // Sprint details
  const rawSprintNum = row.getCell(sprintCols.number).value
  const sprintNumber = parseInt(cleanText(rawSprintNum) || '0', 10)
  if (!sprintNumber || sprintNumber <= 0) {
    errors.push(`Invalid sprint number: "${rawSprintNum}"`)
  }

  const startDate = toISODate(row.getCell(sprintCols.startDate).value)
  const endDate = toISODate(row.getCell(sprintCols.endDate).value)
  if (!startDate) errors.push('Missing or invalid sprint start date')
  if (!endDate) errors.push('Missing or invalid sprint end date')
  if (startDate && endDate && startDate > endDate) {
    errors.push(`Sprint start date (${startDate}) is after end date (${endDate})`)
  }

  let status = cleanText(row.getCell(sprintCols.status).value) || 'Completed'
  if (!['Completed', 'In Progress', 'Upcoming'].includes(status)) {
    warnings.push(`Status "${status}" normalized to "In Progress"`)
    status = 'In Progress'
  }

  const tasksCompleted = parseInt(cleanText(row.getCell(sprintCols.tasksCompleted).value) || '0', 10)
  const totalTasks = parseInt(cleanText(row.getCell(sprintCols.tasksPlanned).value) || '0', 10)
  const qaBugs = parseInt(cleanText(row.getCell(sprintCols.qaBugs).value) || '0', 10)
  const clientBugs = parseInt(cleanText(row.getCell(sprintCols.clientBugs).value) || '0', 10)

  if (tasksCompleted > totalTasks) {
    warnings.push(`Tasks completed (${tasksCompleted}) exceeds total tasks (${totalTasks}); clamping total tasks`)
  }

  // Employee Performance Ratings
  const performance = []
  const assignedSet = meta.assignedByProject.get(projectId) || new Set()

  for (let idx = 0; idx < matchedConfig.employees.length; idx++) {
    const empCfg = matchedConfig.employees[idx]
    const cellName = cleanText(row.getCell(empCfg.nameCol).value) || empCfg.name
    const rawOverallRating = row.getCell(empCfg.overallCol).value
    const rawQaRating = row.getCell(empCfg.qaCol).value
    const rawTeamLeadRating = row.getCell(empCfg.leadCol).value
    const rawProjectManagerRating = row.getCell(empCfg.pmCol).value
    const ratingValues = [
      ['overall', rawOverallRating],
      ['QA', rawQaRating],
      ['team lead', rawTeamLeadRating],
      ['project manager', rawProjectManagerRating],
    ]
    ratingValues.forEach(([label, value]) => {
      if (!hasValidRating(value)) errors.push(`Employee "${cellName}" has a missing or invalid ${label} rating`)
    })
    const overallRating = parseRating(rawOverallRating)
    const qaRating = parseRating(rawQaRating)
    const teamLeadRating = parseRating(rawTeamLeadRating)
    const projectManagerRating = parseRating(rawProjectManagerRating)
    const remarks = cleanText(row.getCell(empCfg.remarksCol).value)

    const empId = meta.employeeByName.get(cellName.toLowerCase())
    if (!empId) {
      errors.push(`Employee "${cellName}" not found in database employees table`)
      continue
    }

    if (!assignedSet.has(empId)) {
      errors.push(`Employee "${cellName}" (ID ${empId}) is not assigned to ${projectName}`)
      continue
    }

    performance.push({
      employeeId: empId,
      employeeName: cellName,
      overallRating,
      qaRating,
      teamLeadRating,
      projectManagerRating,
      remarks,
    })
  }

  if (performance.length === 0) {
    errors.push('No employee performance ratings found for this project')
  }

  // Release and Deployment Report Details
  const deployDateVal = row.getCell(reportCols.deploymentDate).value
  const deployTimeVal = row.getCell(reportCols.deploymentTime).value
  const deploymentAt = toISODateTime(deployDateVal, deployTimeVal)

  const report = {
    releaseName: cleanText(row.getCell(reportCols.releaseName).value),
    releaseVersion: null,
    deploymentEnvironment: cleanText(row.getCell(reportCols.deploymentEnvironment).value),
    deploymentAt,
    deploymentStatus: cleanText(row.getCell(reportCols.deploymentStatus).value),
    deploymentDescription: cleanText(row.getCell(reportCols.deploymentDescription).value),
    releaseNotes: cleanText(row.getCell(reportCols.releaseNotes).value),
    deploymentIssues: cleanText(row.getCell(reportCols.deploymentIssues).value),
    keyAchievements: cleanText(row.getCell(reportCols.keyAchievements).value),
    majorChallenges: cleanText(row.getCell(reportCols.majorChallenges).value),
    dependenciesBlockers: cleanText(row.getCell(reportCols.dependenciesBlockers).value),
    pendingDeliverables: cleanText(row.getCell(reportCols.pendingDeliverables).value),
    nextSprintPlan: cleanText(row.getCell(reportCols.nextSprintPlan).value),
    clientFeedback: cleanText(row.getCell(sprintCols.clientFeedback).value),
    managementComments: cleanText(row.getCell(reportCols.managementComments).value),
    // sprintCols.objectives does not exist in columnMap — no corresponding Excel column
    sprintObjectives: null,
    sprintSummary: sprintCols.summary ? cleanText(row.getCell(sprintCols.summary).value) : null,
    escalationDetails: sprintCols.escalationDetails ? cleanText(row.getCell(sprintCols.escalationDetails).value) : null,
  }

  // Conflict / duplicate checks against SQLite
  let alreadyImported = false
  let sprintConflict = false

  if (submissionReference) {
    const importLog = meta.importLogMap.get(submissionReference)
    const state = retryState(importLog, maxFailedImportRetries())
    alreadyImported = importLog?.importStatus === 'imported'

    if (!state.allowed) {
      errors.push(`Submission reference "${submissionReference}" cannot be processed: ${state.reason}`)
    } else if (state.isRetry) {
      warnings.push(`Submission reference "${submissionReference}" will retry failed import attempt ${state.retryCount + 1}/${state.maximumRetries}`)
    }
  }

  if (projectId && sprintNumber && meta.sprintExists.has(`${projectId}-${sprintNumber}`)) {
    sprintConflict = true
    errors.push(`Sprint ${sprintNumber} for ${projectName} already exists in sprints table`)
  }

  const eligible = errors.length === 0 && !alreadyImported && !sprintConflict

  // Structured payload matching POST /api/sprint-submissions
  const payload = {
    submissionReference,
    submittedBy,
    submittedAt,
    project: {
      id: projectId,
      name: projectName,
    },
    sprint: {
      number: sprintNumber,
      startDate,
      endDate,
      tasksCompleted,
      totalTasks: Math.max(tasksCompleted, totalTasks),
      qaBugs,
      clientBugs,
      status,
    },
    performance: performance.map((p) => ({
      employeeId: p.employeeId,
      employeeName: p.employeeName,
      overallRating: p.overallRating,
      qaRating: p.qaRating,
      teamLeadRating: p.teamLeadRating,
      projectManagerRating: p.projectManagerRating,
      remarks: p.remarks,
    })),
    report,
  }

  return {
    submissionReference,
    submittedBy,
    submittedAt,
    project: projectName,
    projectId,
    sprintNumber,
    startDate,
    endDate,
    status,
    performance,
    report,
    alreadyImported,
    sprintConflict,
    errors,
    warnings,
    eligible,
    payload,
  }
}

/**
 * Submits payload to POST /api/sprint-submissions with API-key authentication.
 */
export async function submitPayload(payload, { apiUrl, apiKey }) {
  const endpoint = `${apiUrl}/api/sprint-submissions`
  const headers = {
    'Content-Type': 'application/json',
  }
  if (apiKey) {
    headers['x-api-key'] = apiKey
  }

  const response = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  })

  const result = await response.json()
  return {
    status: response.status,
    ok: response.ok,
    data: result,
  }
}

export async function readWorkbookResponse(targetId, { customPath = null } = {}) {
  const workbookPath = customPath
    || process.env.FORMS_WORKBOOK_PATH
    || 'C:\\Users\\BhairaviNaik\\OneDrive - Kizora Software Pvt Ltd\\ProjectHub – Sprint & Release Update Form.xlsx'

  const meta = loadDatabaseMetadata()
  const workbookRead = await readWorkbookSafely(workbookPath)
  const worksheet = workbookRead.workbook.getWorksheet('Sheet1') || workbookRead.workbook.worksheets[0]
  if (!worksheet) return null

  for (let rowNumber = 2; rowNumber <= worksheet.rowCount; rowNumber++) {
    const row = worksheet.getRow(rowNumber)
    const rawId = row.getCell(GLOBAL_COLUMNS.id).value
    if (rawId === null || rawId === undefined || rawId === '') continue
    if (String(rawId).trim() === String(targetId).trim()) {
      return parseRow(row, meta)
    }
  }
  return null
}

/**
 * Core poller engine supporting dry-run, live execution, and target-ID filtering.
 */
export async function executePoller({
  live = false,
  targetId = null,
  customPath = null,
  apiUrl = 'http://localhost:5000',
  apiKey = process.env.SPRINT_SUBMISSIONS_API_KEY,
} = {}) {
  const workbookPath = customPath
    || process.env.FORMS_WORKBOOK_PATH
    || 'C:\\Users\\BhairaviNaik\\OneDrive - Kizora Software Pvt Ltd\\ProjectHub – Sprint & Release Update Form.xlsx'

  console.log('='.repeat(70))
  console.log(` PROJECTHUB EXCEL READER – ${live ? 'LIVE INGESTION MODE' : 'DRY-RUN INSPECTION'}`)
  console.log(` Mode: ${live ? 'LIVE (Submitting to POST /api/sprint-submissions)' : 'READ-ONLY (No SQLite writes, No HTTP POSTs)'}`)
  if (targetId !== null) {
    console.log(` Target Filter: ONLY Excel Response ID ${targetId}`)
  }
  console.log('='.repeat(70))
  console.log(`Workbook Path: ${workbookPath}`)

  const meta = loadDatabaseMetadata()
  console.log(`Database state: ${meta.employeeByName.size} employees, ${meta.sprintExists.size} sprints, ${meta.importLogMap.size} import logs.`)

  const workbookRead = await readWorkbookSafely(workbookPath)
  const workbook = workbookRead.workbook
  console.log(`Workbook last modified: ${workbookRead.lastModified} | Bytes: ${workbookRead.size} | Read attempts: ${workbookRead.attempts}`)

  const worksheet = workbook.getWorksheet('Sheet1') || workbook.worksheets[0]
  if (!worksheet) {
    throw new Error('No worksheet found in workbook')
  }

  console.log(`Worksheet: "${worksheet.name}" | Rows: ${worksheet.rowCount} | Cols: ${worksheet.columnCount}\n`)

  const results = []

  for (let rowNumber = 2; rowNumber <= worksheet.rowCount; rowNumber++) {
    const row = worksheet.getRow(rowNumber)
    const rawId = row.getCell(GLOBAL_COLUMNS.id).value
    if (rawId === null || rawId === undefined || rawId === '') {
      continue
    }

    const rowIdStr = String(rawId).trim()
    if (targetId !== null && rowIdStr !== String(targetId)) {
      continue // Skip rows not matching the target ID
    }

    const parsed = parseRow(row, meta)
    results.push(parsed)
  }

  console.log(`Found ${results.length} response rows matching filter.\n`)

  if (live && results.some((result) => result.eligible)) {
    console.log('[poller] Eligible responses found. Creating verified SQLite backup before live import batch.')
    const backup = await createVerifiedDatabaseBackup({ reason: 'live-import-batch' })
    console.log(`[poller] Backup verified: ${backup.filename} (${backup.size} bytes, integrity=${backup.integrity})`)
  }

  for (let i = 0; i < results.length; i++) {
    const res = results[i]
    console.log('-'.repeat(70))
    console.log(`RESPONSE [${i + 1}/${results.length}] – Excel Id: ${res.submissionReference}`)
    console.log('-'.repeat(70))
    console.log(`Selected Project : ${res.project} (Database ID: ${res.projectId || 'N/A'})`)
    console.log(`Submitted By     : ${res.submittedBy} at ${res.submittedAt}`)
    console.log(`Sprint Number    : Sprint ${res.sprintNumber}`)
    console.log(`Sprint Dates     : ${res.startDate} to ${res.endDate}`)
    console.log(`Sprint Status    : ${res.status}`)
    console.log(`Performance Recs : ${res.performance.length} employees parsed`)

    console.log('\nEmployee Ratings Breakdown:')
    for (const p of res.performance) {
      console.log(`  - [ID: ${p.employeeId}] ${p.employeeName}: Overall=${p.overallRating}/5, QA=${p.qaRating}/5, Lead=${p.teamLeadRating}/5, PM=${p.projectManagerRating}/5${p.remarks ? ` ("${p.remarks}")` : ''}`)
    }

    if (res.report.releaseName) {
      console.log(`\nRelease & Deployment: ${res.report.releaseName} | Env: ${res.report.deploymentEnvironment || 'N/A'} | Status: ${res.report.deploymentStatus || 'N/A'} | Deployed At: ${res.report.deploymentAt || 'N/A'}`)
    }

    if (res.warnings.length > 0) {
      console.log('\nWarnings:')
      res.warnings.forEach((w) => console.log(`  ⚠️  ${w}`))
    }

    if (res.errors.length > 0) {
      console.log('\nValidation / Conflict Errors:')
      res.errors.forEach((e) => console.log(`  ❌ ${e}`))
    }

    console.log(`\nImport Eligibility: ${res.eligible ? '✅ ELIGIBLE' : '⛔ NOT ELIGIBLE'}`)
    console.log(`Already in Logs   : ${res.alreadyImported ? 'YES (Duplicate Id)' : 'NO'}`)
    console.log(`Sprint Conflict   : ${res.sprintConflict ? 'YES (Conflict in DB)' : 'NO'}`)

    // If in live mode, submit via API
    if (live) {
      if (!res.eligible) {
        console.log(`\n🚫 SKIPPING LIVE IMPORT: Response ${res.submissionReference} is not eligible.`)
        res.importResult = { ok: false, message: 'Skipped due to validation/conflict errors' }
        if (res.projectId && res.sprintNumber) {
          if (res.alreadyImported) {
            recordNotification({
              projectId: res.projectId,
              sprintNumber: res.sprintNumber,
              projectName: res.project,
              eventType: 'duplicate_skipped',
              description: `Sprint ${res.sprintNumber} duplicate submission skipped for ${res.project}`,
            })
          } else if (res.errors.length > 0) {
            recordValidationFailureIssue(res)
            recordNotification({
              projectId: res.projectId,
              sprintNumber: res.sprintNumber,
              projectName: res.project,
              eventType: 'validation_failed',
              description: `Sprint ${res.sprintNumber} validation failed for ${res.project}: ${res.errors[0]}`,
            })
          }
        }
      } else {
        console.log(`\n🚀 SUBMITTING LIVE IMPORT to ${apiUrl}/api/sprint-submissions...`)
        try {
          const submissionResult = await submitPayload(res.payload, { apiUrl, apiKey })
          res.importResult = submissionResult

          if (submissionResult.ok) {
            console.log('✅ IMPORT SUCCESSFUL!')
            console.log('API Response:', JSON.stringify(submissionResult.data, null, 2))
          } else {
            console.error(`❌ IMPORT FAILED (HTTP ${submissionResult.status}):`, submissionResult.data)
          }
        } catch (postError) {
          console.error('❌ Network / HTTP Error during submission:', postError.message)
          res.importResult = { ok: false, error: postError.message }
        }
      }
    } else {
      console.log('\nGenerated API Payload (sample):')
      console.log(JSON.stringify(res.payload, null, 2))
    }

    console.log('\n')
  }

  console.log('='.repeat(70))
  if (live) {
    const successCount = results.filter((r) => r.importResult?.ok).length
    console.log(`LIVE INGESTION SUMMARY: ${successCount}/${results.length} imported successfully.`)
  } else {
    console.log(`DRY-RUN SUMMARY: ${results.filter((r) => r.eligible).length}/${results.length} responses eligible for import.`)
  }
  console.log('='.repeat(70))

  return results
}

/**
 * Backward compatibility alias for dry-run
 */
export async function runDryRun(customPath) {
  return executePoller({ live: false, customPath })
}

// CLI entry point
const __filename = fileURLToPath(import.meta.url)
if (process.argv[1] === __filename) {
  const args = process.argv.slice(2)
  const isLive = args.includes('--live') || args.includes('--import')
  let targetId = null

  const idIdx = args.findIndex((a) => a === '--id' || a === '--response-id')
  if (idIdx !== -1 && args[idIdx + 1]) {
    targetId = args[idIdx + 1]
  }

  executePoller({ live: isLive, targetId })
    .then((results) => {
      if (isLive && results.some((r) => r.importResult && !r.importResult.ok)) {
        process.exit(1)
      }
      process.exit(0)
    })
    .catch((err) => {
      console.error('Poller execution error:', err)
      process.exit(1)
    })
}
