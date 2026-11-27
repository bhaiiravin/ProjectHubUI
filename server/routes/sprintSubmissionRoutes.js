import crypto from 'node:crypto'
import { Buffer } from 'node:buffer'
import express from 'express'
import process from 'node:process'
import db from '../database/db.js'
import { createVerifiedDatabaseBackup, DatabaseBackupError } from '../services/databaseBackup.js'
import { maxFailedImportRetries, retryState } from '../services/importRetryPolicy.js'
import { recordNotification } from '../services/notificationService.js'
import { getSchedulerStatus, getActiveScheduler } from '../services/pollingScheduler.js'
import { executePoller, readWorkbookResponse } from '../services/excelPoller.js'

const router = express.Router()

// GET: Telemetry and status of the background polling scheduler
router.get('/scheduler-status', (req, res) => {
  try {
    const status = getSchedulerStatus()
    res.json({ success: true, scheduler: status })
  } catch (error) {
    res.status(500).json({ success: false, message: error.message })
  }
})

// POST: Trigger an immediate poll cycle on the active scheduler
router.post('/poll-now', async (req, res) => {
  try {
    const scheduler = getActiveScheduler()
    if (!scheduler) {
      return res.status(400).json({ success: false, message: 'Scheduler is not active' })
    }
    const result = await scheduler.run('manual')
    res.json({ success: true, result, scheduler: scheduler.getStatus() })
  } catch (error) {
    res.status(500).json({ success: false, message: error.message })
  }
})

function parseJsonSafely(value, fallback = null) {
  if (!value) return fallback
  try {
    return JSON.parse(value)
  } catch {
    return fallback
  }
}

function deriveIssueStatus(log, state) {
  if (log.importStatus === 'imported') return 'imported'
  if (log.failureType === 'validation') return 'validation_failed'
  return state.allowed ? 'pending_retry' : 'import_failed'
}

// GET: Historical import logs
router.get('/import-logs', (req, res) => {
  try {
    const limit = Math.min(100, Math.max(1, Number(req.query?.limit) || 50))
    const rawLogs = db.prepare(`
      SELECT
        l.id,
        l.submission_reference AS submissionReference,
        l.project_id AS projectId,
        p.name AS projectName,
        l.sprint_id AS sprintId,
        l.sprint_number AS sprintNumber,
        l.submitted_by AS submittedBy,
        l.submission_date AS submissionDate,
        l.import_status AS importStatus,
        l.error_details AS errorDetails,
        l.failure_type AS failureType,
        l.retry_count AS retryCount,
        l.last_retry_at AS lastRetryAt,
        l.created_at AS createdAt,
        l.updated_at AS updatedAt,
        o.correction_count AS correctionCount,
        o.corrected_payload AS correctedPayload,
        o.updated_at AS correctedAt,
        s.start_date AS startDate,
        s.end_date AS endDate,
        s.status AS sprintStatus,
        r.release_name AS releaseName
      FROM data_import_logs l
      LEFT JOIN projects p ON p.id = l.project_id
      LEFT JOIN import_submission_overrides o ON o.submission_reference = l.submission_reference
      LEFT JOIN sprints s ON s.id = l.sprint_id
      LEFT JOIN sprint_reports r ON r.sprint_id = l.sprint_id
      ORDER BY l.id DESC
      LIMIT ?
    `).all(limit)

    // Hide legacy notification-validation-* placeholder rows when a real Forms
    // submission_reference log exists for the same (projectId, sprintNumber).
    const realKeys = new Set(
      rawLogs
        .filter((log) => !String(log.submissionReference).startsWith('notification-validation-') && log.projectId && log.sprintNumber)
        .map((log) => `${log.projectId}:${log.sprintNumber}`),
    )
    const logs = rawLogs.filter((log) => {
      if (!String(log.submissionReference).startsWith('notification-validation-')) return true
      if (!log.projectId || !log.sprintNumber) return true
      return !realKeys.has(`${log.projectId}:${log.sprintNumber}`)
    })

    const maximumRetries = maxFailedImportRetries()
    const mappedLogs = logs.map((log) => {
      const state = retryState(log, maximumRetries)
      const sourceRetrySupported = !String(log.submissionReference).startsWith('notification-validation-')
      const issueStatus = deriveIssueStatus(log, state)
      const hasCorrection = Boolean(log.correctedPayload)
      return {
        id: log.id,
        submissionReference: log.submissionReference,
        projectId: log.projectId,
        projectName: log.projectName,
        sprintId: log.sprintId,
        sprintNumber: log.sprintNumber,
        submittedBy: log.submittedBy,
        submissionDate: log.submissionDate,
        importStatus: log.importStatus,
        errorDetails: log.importStatus === 'imported' ? null : log.errorDetails,
        failureType: log.importStatus === 'imported' ? null : log.failureType,
        retryCount: log.retryCount,
        lastRetryAt: log.lastRetryAt,
        createdAt: log.createdAt,
        updatedAt: log.updatedAt,
        issueStatus,
        retryAvailable: log.importStatus === 'failed' && state.allowed && (hasCorrection || sourceRetrySupported),
        // Any failed import can be edited — even notification-validation placeholders
        editAvailable: log.importStatus !== 'imported',
        sourceRetrySupported,
        hasCorrection,
        correctionCount: log.correctionCount || 0,
        correctedAt: hasCorrection ? log.correctedAt : null,
        startDate: log.startDate || null,
        endDate: log.endDate || null,
        sprintStatus: log.sprintStatus || null,
        releaseName: log.releaseName || null,
        maximumRetries,
      }
    })

    const summary = {
      total: mappedLogs.length,
      imported: mappedLogs.filter((l) => l.issueStatus === 'imported').length,
      failed: mappedLogs.filter((l) => l.issueStatus === 'validation_failed' || l.issueStatus === 'import_failed').length,
      pending: mappedLogs.filter((l) => l.issueStatus === 'pending_retry').length,
    }

    res.json({
      success: true,
      count: mappedLogs.length,
      summary,
      logs: mappedLogs,
    })
  } catch (error) {
    res.status(500).json({ success: false, message: error.message })
  }
})

function buildImportedPayloadFromDb(log) {
  if (!log.sprintId) return null
  const sprint = db.prepare(`
    SELECT id, project_id AS projectId, sprint_number AS number, start_date AS startDate,
           end_date AS endDate, tasks_completed AS tasksCompleted, total_tasks AS totalTasks,
           qa_bugs AS qaBugs, client_bugs AS clientBugs, status
    FROM sprints WHERE id = ?
  `).get(log.sprintId)
  if (!sprint) return null

  const performance = db.prepare(`
    SELECT p.employee_id AS employeeId, e.name AS employeeName,
           p.overall_rating AS overallRating, p.qa_rating AS qaRating,
           p.team_lead_rating AS teamLeadRating, p.project_manager_rating AS projectManagerRating,
           p.remarks
    FROM performance p
    JOIN employees e ON e.id = p.employee_id
    WHERE p.sprint_id = ?
    ORDER BY p.id
  `).all(log.sprintId)

  const report = db.prepare(`
    SELECT release_name AS releaseName, release_version AS releaseVersion,
           deployment_environment AS deploymentEnvironment, deployment_at AS deploymentAt,
           deployment_status AS deploymentStatus, deployment_description AS deploymentDescription,
           release_notes AS releaseNotes, deployment_issues AS deploymentIssues,
           key_achievements AS keyAchievements, major_challenges AS majorChallenges,
           dependencies_blockers AS dependenciesBlockers, pending_deliverables AS pendingDeliverables,
           next_sprint_plan AS nextSprintPlan, client_feedback AS clientFeedback,
           management_comments AS managementComments, sprint_objectives AS sprintObjectives,
           sprint_summary AS sprintSummary, escalation_details AS escalationDetails
    FROM sprint_reports WHERE sprint_id = ?
  `).get(log.sprintId) || {}

  return {
    submissionReference: log.submissionReference,
    submittedBy: log.submittedBy,
    submittedAt: log.submissionDate,
    project: { id: log.projectId, name: log.projectName },
    sprint: {
      number: sprint.number,
      startDate: sprint.startDate,
      endDate: sprint.endDate,
      tasksCompleted: sprint.tasksCompleted,
      totalTasks: sprint.totalTasks,
      qaBugs: sprint.qaBugs,
      clientBugs: sprint.clientBugs,
      status: sprint.status,
    },
    performance,
    report,
  }
}

function validateCorrectedPayload(rawPayload, submissionReference) {
  const errors = []
  let submission = null
  const candidate = {
    ...(rawPayload && typeof rawPayload === 'object' ? rawPayload : {}),
    submissionReference,
  }
  try {
    submission = validateSubmission(candidate)
    const existingSprint = db.prepare(
      'SELECT id FROM sprints WHERE project_id = ? AND sprint_number = ?',
    ).get(submission.project.id, submission.sprint.number)
    if (existingSprint) {
      errors.push(`Sprint ${submission.sprint.number} for ${submission.project.name} already exists in sprints table`)
    }
  } catch (err) {
    errors.push(err.message || 'Validation failed')
  }
  return { valid: errors.length === 0, submission, errors }
}

// GET: Detailed view for an import log / issue (original + corrected + attempts)
router.get('/import-issues/:submissionReference', async (req, res) => {
  const submissionReference = String(req.params.submissionReference || '').trim()
  if (!submissionReference || submissionReference.length > MAX_REFERENCE_LENGTH) {
    return res.status(400).json({ success: false, message: 'A valid submission reference is required' })
  }

  try {
    const log = getImportIssueDetail.get(submissionReference)
    if (!log) {
      return res.status(404).json({ success: false, message: 'Import record not found' })
    }

    const override = getSubmissionOverride.get(submissionReference)
    let originalPayload = parseJsonSafely(override?.originalPayload, null)
    const correctedPayload = parseJsonSafely(override?.correctedPayload, null)
    let workbookErrors = []

    // Lazy-load original parsed data from Excel workbook if not yet cached
    if (!originalPayload && !submissionReference.startsWith('notification-validation-')) {
      try {
        const parsedRow = await readWorkbookResponse(submissionReference)
        if (parsedRow?.payload) {
          originalPayload = parsedRow.payload
          workbookErrors = parsedRow.errors || []
          insertOriginalSubmission.run(
            submissionReference,
            JSON.stringify(originalPayload),
            log.errorDetails || workbookErrors[0] || null,
          )
        }
      } catch {
        // Workbook may be temporarily unavailable; fall back to DB if imported
      }
    }

    if (!originalPayload && log.importStatus === 'imported') {
      originalPayload = buildImportedPayloadFromDb(log)
    }

    const attempts = db.prepare(`
      SELECT id, event_type AS eventType, outcome, error_details AS errorDetails, created_at AS createdAt
      FROM import_retry_attempts
      WHERE submission_reference = ?
      ORDER BY created_at DESC, id DESC
    `).all(submissionReference)

    const maximumRetries = maxFailedImportRetries()
    const state = retryState(log, maximumRetries)
    const issueStatus = deriveIssueStatus(log, state)
    const projectId = correctedPayload?.project?.id || originalPayload?.project?.id || log.projectId
    const projectEmployees = projectId ? getProjectEmployees.all(projectId) : []
    const projects = db.prepare('SELECT id, name FROM projects ORDER BY name COLLATE NOCASE').all()

    const activePayload = correctedPayload || originalPayload
    let validationErrors = parseJsonSafely(override?.validationErrors, null)
    if (!Array.isArray(validationErrors)) {
      if (log.importStatus === 'imported') {
        validationErrors = []
      } else if (activePayload) {
        validationErrors = validateCorrectedPayload(activePayload, submissionReference).errors
      } else if (workbookErrors.length) {
        validationErrors = workbookErrors
      } else if (log.errorDetails) {
        validationErrors = [log.errorDetails]
      } else {
        validationErrors = []
      }
    }

    const sourceRetrySupported = !submissionReference.startsWith('notification-validation-')
    const hasCorrection = Boolean(correctedPayload)
    return res.json({
      success: true,
      issue: {
        ...log,
        issueStatus,
        errorDetails: log.importStatus === 'imported' ? null : log.errorDetails,
        failureType: log.importStatus === 'imported' ? null : log.failureType,
        retryAvailable: log.importStatus === 'failed' && state.allowed && (hasCorrection || sourceRetrySupported),
        // Any failed import can be edited — even notification-validation placeholders
        editAvailable: log.importStatus !== 'imported',
        sourceRetrySupported,
        maximumRetries,
      },
      originalPayload,
      correctedPayload,
      hasCorrection,
      correctionMeta: override ? {
        previousError: override.previousError,
        correctedBy: override.correctedBy,
        correctionCount: override.correctionCount,
        createdAt: override.createdAt,
        updatedAt: override.updatedAt,
      } : null,
      validationErrors,
      canRetry: log.importStatus === 'failed' && state.allowed && validationErrors.length === 0 && (hasCorrection || sourceRetrySupported),
      retryAttempts: attempts,
      projectEmployees,
      projects,
    })
  } catch (error) {
    console.error('Failed to load import issue details:', error)
    return res.status(500).json({ success: false, message: error.message || 'Unable to load import issue details' })
  }
})

// PUT: Save ProjectHub-side corrections for a failed import submission
router.put('/import-issues/:submissionReference', async (req, res) => {
  const submissionReference = String(req.params.submissionReference || '').trim()
  if (!submissionReference || submissionReference.length > MAX_REFERENCE_LENGTH) {
    return res.status(400).json({ success: false, message: 'A valid submission reference is required' })
  }

  const importLog = getImportIssueDetail.get(submissionReference)
  if (!importLog) {
    return res.status(404).json({ success: false, message: 'Import issue not found' })
  }
  if (importLog.importStatus === 'imported') {
    return res.status(409).json({ success: false, message: 'Already imported submissions cannot be edited' })
  }
  if (submissionReference.startsWith('notification-validation-')) {
    return res.status(409).json({
      success: false,
      message: 'This historical notification placeholder has no editable Forms response reference.',
    })
  }

  const rawPayload = req.body?.payload
  if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
    return res.status(400).json({ success: false, message: 'A corrected submission payload is required' })
  }

  const correctedBy = typeof req.body?.correctedBy === 'string' && req.body.correctedBy.trim()
    ? req.body.correctedBy.trim().slice(0, MAX_PERSON_LENGTH)
    : 'ProjectHub Admin'

  try {
    const existingOverride = getSubmissionOverride.get(submissionReference)
    let originalPayloadJson = existingOverride?.originalPayload || null
    if (!originalPayloadJson) {
      try {
        const parsedRow = await readWorkbookResponse(submissionReference)
        if (parsedRow?.payload) {
          originalPayloadJson = JSON.stringify(parsedRow.payload)
        }
      } catch {
        // Proceed even if workbook cannot be reached
      }
    }

    const originalPayload = parseJsonSafely(originalPayloadJson, null)
    const nowIso = new Date().toISOString()
    const sanitizedPayload = {
      submittedBy: rawPayload?.submittedBy || originalPayload?.submittedBy || importLog.submittedBy || 'ProjectHub Submitter',
      submittedAt: rawPayload?.submittedAt || originalPayload?.submittedAt || importLog.submissionDate || nowIso,
      ...rawPayload,
      submissionReference,
    }
    const { valid, errors } = validateCorrectedPayload(sanitizedPayload, submissionReference)
    const previousError = existingOverride?.previousError || importLog.errorDetails || null

    db.transaction(() => {
      saveSubmissionCorrection.run(
        submissionReference,
        originalPayloadJson,
        JSON.stringify(sanitizedPayload),
        previousError,
        JSON.stringify(errors),
        correctedBy,
      )
      insertImportAttempt.run(
        submissionReference,
        'correction',
        valid ? 'validation_passed' : 'validation_failed',
        valid ? null : errors[0],
        JSON.stringify(sanitizedPayload),
        nowIso,
      )
    })()

    return res.json({
      success: true,
      valid,
      validationErrors: errors,
      canRetry: valid,
      correctedPayload: sanitizedPayload,
      message: valid
        ? 'Corrections saved and validated. You can now retry importing this submission.'
        : `Corrections saved, but ${errors.length} validation issue(s) remain.`,
    })
  } catch (error) {
    console.error('Failed to save submission correction:', error)
    return res.status(500).json({ success: false, message: error.message || 'Unable to save submission corrections' })
  }
})

// Retry a failed import: uses saved ProjectHub corrections if present, otherwise
// re-reads the Microsoft Forms workbook response through the existing import pipeline.
router.post('/import-issues/:submissionReference/retry', async (req, res) => {
  const submissionReference = String(req.params.submissionReference || '').trim()
  if (!submissionReference || submissionReference.length > MAX_REFERENCE_LENGTH) {
    return res.status(400).json({ success: false, message: 'A valid submission reference is required' })
  }

  const importLog = getImportLogByReference.get(submissionReference)
  if (!importLog) {
    return res.status(404).json({ success: false, message: 'Import issue not found' })
  }
  const state = retryState(importLog, maxFailedImportRetries())
  if (importLog.importStatus === 'imported') {
    return res.status(409).json({ success: false, message: 'This sprint has already been imported and cannot be retried' })
  }
  if (submissionReference.startsWith('notification-validation-')) {
    return res.status(409).json({
      success: false,
      message: 'This historical validation issue has no recoverable Forms response reference. Correct the source workbook or submit corrected Forms data before importing.',
    })
  }
  if (!state.allowed) {
    return res.status(409).json({ success: false, message: `This import cannot be retried: ${state.reason}` })
  }
  if (activeSubmissionReferences.has(submissionReference)) {
    return res.status(409).json({ success: false, message: 'This submission is already being retried' })
  }

  const override = getSubmissionOverride.get(submissionReference)
  const correctedPayload = parseJsonSafely(override?.correctedPayload, null)

  if (correctedPayload) {
    activeSubmissionReferences.add(submissionReference)
    const nowIso = new Date().toISOString()
    try {
      const candidate = {
        submittedBy: correctedPayload.submittedBy || importLog.submittedBy || 'ProjectHub Submitter',
        submittedAt: correctedPayload.submittedAt || importLog.submissionDate || nowIso,
        ...correctedPayload,
        submissionReference,
      }
      const submission = validateSubmission(candidate)

      await createVerifiedDatabaseBackup({ reason: 'import-issue-retry' })
      const result = saveSubmission(submission, { isRetry: true })
      insertImportAttempt.run(
        submissionReference,
        'retry',
        'imported',
        null,
        JSON.stringify(candidate),
        nowIso,
      )

      return res.json({
        success: true,
        message: `Sprint ${submission.sprint.number} for ${submission.project.name} was imported successfully after retry.`,
        sprintId: result.sprintId,
        sprintNumber: submission.sprint.number,
      })
    } catch (error) {
      const isExpectedError = error instanceof SubmissionError
      const statusCode = isExpectedError
        ? error.statusCode
        : error.code === 'SQLITE_CONSTRAINT_UNIQUE'
          ? 409
          : 500
      const failureType = isExpectedError && statusCode === 400 ? 'validation' : 'import'
      const errorMsg = isExpectedError
        ? error.message
        : statusCode === 409
          ? `Sprint ${correctedPayload?.sprint?.number || importLog.sprintNumber} already exists for this project`
          : error.message || 'Unable to retry the import'

      db.transaction(() => {
        updateFailedImportLog.run(nowIso, errorMsg.slice(0, 2_000), failureType, submissionReference)
        insertImportAttempt.run(
          submissionReference,
          'retry',
          'failed',
          errorMsg.slice(0, 2_000),
          JSON.stringify(correctedPayload),
          nowIso,
        )
      })()

      return res.status(statusCode === 500 ? 500 : 422).json({
        success: false,
        message: errorMsg,
      })
    } finally {
      activeSubmissionReferences.delete(submissionReference)
    }
  }

  try {
    const port = Number(process.env.PORT) || 5000
    const results = await executePoller({
      live: true,
      targetId: submissionReference,
      apiUrl: process.env.SPRINT_SUBMISSIONS_API_URL || `http://127.0.0.1:${port}`,
    })
    const result = results[0]
    const nowIso = new Date().toISOString()

    if (!result) {
      return res.status(404).json({
        success: false,
        message: 'The original Forms response is no longer present in the source workbook. Correct and re-submit the source data, then retry.',
      })
    }
    if (result.importResult?.ok) {
      insertImportAttempt.run(
        submissionReference,
        'retry',
        'imported',
        null,
        result.payload ? JSON.stringify(result.payload) : null,
        nowIso,
      )
      return res.json({ success: true, message: `Sprint ${result.sprintNumber} was imported successfully after retry.` })
    }
    const validationError = result.errors?.[0]
    const errorMsg = validationError
      ? `The source workbook still needs correction: ${validationError}`
      : result.importResult?.data?.message || result.importResult?.error || 'The import retry failed. Review the issue details and try again after correcting the source data.'
    insertImportAttempt.run(
      submissionReference,
      'retry',
      'failed',
      errorMsg.slice(0, 2_000),
      result.payload ? JSON.stringify(result.payload) : null,
      nowIso,
    )
    return res.status(422).json({
      success: false,
      message: errorMsg,
    })
  } catch (error) {
    console.error('Import issue retry failed:', error)
    return res.status(500).json({ success: false, message: error.message || 'Unable to retry the import' })
  }
})

const SPRINT_STATUSES = new Set(['Completed', 'In Progress', 'Upcoming'])
const MAX_REFERENCE_LENGTH = 200
const MAX_PERSON_LENGTH = 200
const MAX_TEXT_LENGTH = 20_000

class SubmissionError extends Error {
  constructor(statusCode, message, { recordFailure = true } = {}) {
    super(message)
    this.statusCode = statusCode
    this.recordFailure = recordFailure
  }
}

const getImportLogByReference = db.prepare(`
  SELECT id, import_status AS importStatus, failure_type AS failureType, retry_count AS retryCount
  FROM data_import_logs
  WHERE submission_reference = ?
`)

const getProjectById = db.prepare(`
  SELECT id, name
  FROM projects
  WHERE id = ?
`)

const getProjectsByName = db.prepare(`
  SELECT id, name
  FROM projects
  WHERE name = ? COLLATE NOCASE
`)

const getExistingSprint = db.prepare(`
  SELECT id
  FROM sprints
  WHERE project_id = ?
    AND sprint_number = ?
`)

const getAssignedEmployees = db.prepare(`
  SELECT e.id
  FROM project_members pm
  JOIN employees e ON e.id = pm.employee_id
  WHERE pm.project_id = ?
`)

const insertSprint = db.prepare(`
  INSERT INTO sprints (
    project_id, sprint_number, start_date, end_date,
    tasks_completed, total_tasks, qa_bugs, client_bugs, status
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
`)

const insertPerformance = db.prepare(`
  INSERT INTO performance (
    employee_id, sprint_id, overall_rating, qa_rating,
    team_lead_rating, project_manager_rating, remarks
  ) VALUES (?, ?, ?, ?, ?, ?, ?)
`)

const insertSprintReport = db.prepare(`
  INSERT INTO sprint_reports (
    sprint_id, release_name, release_version, deployment_environment,
    deployment_at, deployment_status, deployment_description, release_notes,
    deployment_issues, key_achievements, major_challenges,
    dependencies_blockers, pending_deliverables, next_sprint_plan,
    client_feedback, management_comments, sprint_objectives, sprint_summary,
    escalation_details, submission_reference, submitted_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`)

const insertImportLog = db.prepare(`
  INSERT INTO data_import_logs (
    submission_reference, project_id, sprint_id, sprint_number,
    submitted_by, submission_date, import_status, error_details
    , failure_type
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
`)

const updateFailedImportLog = db.prepare(`
  UPDATE data_import_logs
  SET
    retry_count = retry_count + 1,
    last_retry_at = ?,
    error_details = ?,
    failure_type = ?,
    updated_at = CURRENT_TIMESTAMP
  WHERE submission_reference = ?
    AND import_status = 'failed'
`)

const markRetryAsImported = db.prepare(`
  UPDATE data_import_logs
  SET
    project_id = ?,
    sprint_id = ?,
    sprint_number = ?,
    submitted_by = ?,
    submission_date = ?,
    import_status = 'imported',
    error_details = NULL,
    failure_type = NULL,
    last_retry_at = ?,
    updated_at = CURRENT_TIMESTAMP
  WHERE submission_reference = ?
    AND import_status = 'failed'
`)

const getImportIssueDetail = db.prepare(`
  SELECT
    l.id, l.submission_reference AS submissionReference, l.project_id AS projectId,
    p.name AS projectName, l.sprint_id AS sprintId, l.sprint_number AS sprintNumber,
    l.submitted_by AS submittedBy, l.submission_date AS submissionDate,
    l.import_status AS importStatus, l.error_details AS errorDetails,
    l.failure_type AS failureType, l.retry_count AS retryCount,
    l.last_retry_at AS lastRetryAt, l.created_at AS createdAt, l.updated_at AS updatedAt
  FROM data_import_logs l
  LEFT JOIN projects p ON p.id = l.project_id
  WHERE l.submission_reference = ?
`)

const getSubmissionOverride = db.prepare(`
  SELECT
    original_payload AS originalPayload, corrected_payload AS correctedPayload,
    previous_error AS previousError, validation_errors AS validationErrors,
    corrected_by AS correctedBy, correction_count AS correctionCount,
    created_at AS createdAt, updated_at AS updatedAt
  FROM import_submission_overrides
  WHERE submission_reference = ?
`)

const insertOriginalSubmission = db.prepare(`
  INSERT OR IGNORE INTO import_submission_overrides (
    submission_reference, original_payload, previous_error
  ) VALUES (?, ?, ?)
`)

const saveSubmissionCorrection = db.prepare(`
  INSERT INTO import_submission_overrides (
    submission_reference, original_payload, corrected_payload, previous_error,
    validation_errors, corrected_by, correction_count, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, 1, CURRENT_TIMESTAMP)
  ON CONFLICT(submission_reference) DO UPDATE SET
    corrected_payload = excluded.corrected_payload,
    previous_error = excluded.previous_error,
    validation_errors = excluded.validation_errors,
    corrected_by = excluded.corrected_by,
    correction_count = import_submission_overrides.correction_count + 1,
    updated_at = CURRENT_TIMESTAMP
`)

const insertImportAttempt = db.prepare(`
  INSERT INTO import_retry_attempts (
    submission_reference, event_type, outcome, error_details, payload_snapshot, created_at
  ) VALUES (?, ?, ?, ?, ?, ?)
`)

const getProjectEmployees = db.prepare(`
  SELECT e.id, e.name
  FROM project_members pm
  JOIN employees e ON e.id = pm.employee_id
  WHERE pm.project_id = ?
  ORDER BY e.name COLLATE NOCASE
`)

// Insert activity for recent activity feed
const insertActivity = db.prepare(`
  INSERT INTO activities (project_id, description, activity_time)
  VALUES (?, ?, ?)
`)

const getActivityForImportedSprint = db.prepare(`
  SELECT 1
  FROM activities
  WHERE project_id = ?
    AND description = ?
`)


function fail(statusCode, message, options) {
  throw new SubmissionError(statusCode, message, options)
}

function requireObject(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail(400, `${label} must be an object`)
  }

  return value
}

function requiredText(value, label, maxLength = MAX_TEXT_LENGTH) {
  if (typeof value !== 'string' || !value.trim()) {
    fail(400, `${label} is required`)
  }

  const normalized = value.trim()
  if (normalized.length > maxLength) {
    fail(400, `${label} must not exceed ${maxLength} characters`)
  }

  return normalized
}

function optionalText(value, label, maxLength = MAX_TEXT_LENGTH) {
  if (value === undefined || value === null || value === '') return null
  return requiredText(value, label, maxLength)
}

function positiveInteger(value, label) {
  const normalized = typeof value === 'string' && /^\d+$/.test(value.trim())
    ? Number(value.trim())
    : value

  if (!Number.isSafeInteger(normalized) || normalized <= 0) {
    fail(400, `${label} must be a positive integer`)
  }

  return normalized
}

function nonNegativeInteger(value, label) {
  const normalized = typeof value === 'string' && /^\d+$/.test(value.trim())
    ? Number(value.trim())
    : value

  if (!Number.isSafeInteger(normalized) || normalized < 0) {
    fail(400, `${label} must be a non-negative integer`)
  }

  return normalized
}

function rating(value, label) {
  const normalized = typeof value === 'string' && value.trim() !== ''
    ? Number(value.trim())
    : value

  if (!Number.isFinite(normalized) || normalized < 0 || normalized > 5) {
    fail(400, `${label} must be a number from 0 to 5`)
  }

  return normalized
}

function isoDate(value, label) {
  const date = requiredText(value, label, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    fail(400, `${label} must use YYYY-MM-DD format`)
  }

  const parsed = new Date(`${date}T00:00:00.000Z`)
  if (Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== date) {
    fail(400, `${label} is not a valid calendar date`)
  }

  return date
}

function isoDateTime(value, label, { required = false } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) fail(400, `${label} is required`)
    return null
  }

  const dateTime = requiredText(value, label, 100)
  if (Number.isNaN(Date.parse(dateTime))) {
    fail(400, `${label} must be a valid ISO-8601 date and time`)
  }

  return dateTime
}

function hasReportInformation(report) {
  return Object.values(report).some((value) => value !== null && value !== undefined && value !== '')
}

function resolveProject(projectInput) {
  const project = requireObject(projectInput, 'project')
  const projectId = project.id === undefined || project.id === null || project.id === ''
    ? null
    : positiveInteger(project.id, 'project.id')
  const projectName = optionalText(project.name, 'project.name', MAX_PERSON_LENGTH)

  if (!projectId && !projectName) {
    fail(400, 'project.id or project.name is required')
  }

  const byId = projectId ? getProjectById.get(projectId) : null
  if (projectId && !byId) fail(404, 'Project not found')

  const byName = projectName ? getProjectsByName.all(projectName) : []
  if (projectName && byName.length === 0) fail(404, 'Project not found')
  if (byName.length > 1) fail(409, 'Project name is ambiguous; submit project.id')

  const resolved = byId || byName[0]
  if (byId && projectName && byId.name.localeCompare(projectName, undefined, { sensitivity: 'accent' }) !== 0) {
    fail(400, 'project.id and project.name do not identify the same project')
  }

  return resolved
}

function validateSubmission(body) {
  const input = requireObject(body, 'Request body')
  const submissionReference = requiredText(
    input.submissionReference,
    'submissionReference',
    MAX_REFERENCE_LENGTH
  )
  const submittedBy = requiredText(input.submittedBy, 'submittedBy', MAX_PERSON_LENGTH)
  const submittedAt = isoDateTime(input.submittedAt, 'submittedAt', { required: true })
  const project = resolveProject(input.project)
  const sprintInput = requireObject(input.sprint, 'sprint')
  const sprint = {
    number: positiveInteger(sprintInput.number, 'sprint.number'),
    startDate: isoDate(sprintInput.startDate, 'sprint.startDate'),
    endDate: isoDate(sprintInput.endDate, 'sprint.endDate'),
    tasksCompleted: nonNegativeInteger(sprintInput.tasksCompleted, 'sprint.tasksCompleted'),
    totalTasks: nonNegativeInteger(sprintInput.totalTasks, 'sprint.totalTasks'),
    qaBugs: nonNegativeInteger(sprintInput.qaBugs, 'sprint.qaBugs'),
    clientBugs: nonNegativeInteger(sprintInput.clientBugs, 'sprint.clientBugs'),
    status: requiredText(sprintInput.status, 'sprint.status', 30),
  }

  if (sprint.startDate > sprint.endDate) {
    fail(400, 'sprint.startDate must be on or before sprint.endDate')
  }
  if (sprint.tasksCompleted > sprint.totalTasks) {
    fail(400, 'sprint.tasksCompleted must not exceed sprint.totalTasks')
  }
  if (!SPRINT_STATUSES.has(sprint.status)) {
    fail(400, 'sprint.status must be Completed, In Progress, or Upcoming')
  }

  const existingSprint = getExistingSprint.get(project.id, sprint.number)
  if (existingSprint) {
    fail(409, 'A sprint with this project and sprint number already exists')
  }

  if (!Array.isArray(input.performance) || input.performance.length === 0) {
    fail(400, 'performance must contain at least one employee rating')
  }

  const assignedEmployeeIds = new Set(getAssignedEmployees.all(project.id).map((employee) => employee.id))
  const seenEmployeeIds = new Set()
  const performance = input.performance.map((entry, index) => {
    const record = requireObject(entry, `performance[${index}]`)
    const employeeId = positiveInteger(record.employeeId, `performance[${index}].employeeId`)

    if (seenEmployeeIds.has(employeeId)) {
      fail(400, `performance contains duplicate employee ID ${employeeId}`)
    }
    if (!assignedEmployeeIds.has(employeeId)) {
      fail(400, `Employee ${employeeId} is not assigned to this project`)
    }
    seenEmployeeIds.add(employeeId)

    return {
      employeeId,
      overallRating: rating(record.overallRating, `performance[${index}].overallRating`),
      qaRating: rating(record.qaRating, `performance[${index}].qaRating`),
      teamLeadRating: rating(record.teamLeadRating, `performance[${index}].teamLeadRating`),
      projectManagerRating: rating(record.projectManagerRating, `performance[${index}].projectManagerRating`),
      remarks: optionalText(record.remarks, `performance[${index}].remarks`),
    }
  })

  const reportInput = input.report === undefined || input.report === null
    ? {}
    : requireObject(input.report, 'report')
  const report = {
    releaseName: optionalText(reportInput.releaseName, 'report.releaseName'),
    releaseVersion: optionalText(reportInput.releaseVersion, 'report.releaseVersion'),
    deploymentEnvironment: optionalText(reportInput.deploymentEnvironment, 'report.deploymentEnvironment'),
    deploymentAt: isoDateTime(reportInput.deploymentAt, 'report.deploymentAt'),
    deploymentStatus: optionalText(reportInput.deploymentStatus, 'report.deploymentStatus'),
    deploymentDescription: optionalText(reportInput.deploymentDescription, 'report.deploymentDescription'),
    releaseNotes: optionalText(reportInput.releaseNotes, 'report.releaseNotes'),
    deploymentIssues: optionalText(reportInput.deploymentIssues, 'report.deploymentIssues'),
    keyAchievements: optionalText(reportInput.keyAchievements, 'report.keyAchievements'),
    majorChallenges: optionalText(reportInput.majorChallenges, 'report.majorChallenges'),
    dependenciesBlockers: optionalText(reportInput.dependenciesBlockers, 'report.dependenciesBlockers'),
    pendingDeliverables: optionalText(reportInput.pendingDeliverables, 'report.pendingDeliverables'),
    nextSprintPlan: optionalText(reportInput.nextSprintPlan, 'report.nextSprintPlan'),
    clientFeedback: optionalText(reportInput.clientFeedback, 'report.clientFeedback'),
    managementComments: optionalText(reportInput.managementComments, 'report.managementComments'),
    sprintObjectives: optionalText(reportInput.sprintObjectives, 'report.sprintObjectives'),
    sprintSummary: optionalText(reportInput.sprintSummary, 'report.sprintSummary'),
    escalationDetails: optionalText(reportInput.escalationDetails, 'report.escalationDetails'),
  }

  return { submissionReference, submittedBy, submittedAt, project, sprint, performance, report }
}

const saveSubmission = db.transaction((submission, { isRetry = false } = {}) => {
  const sprintResult = insertSprint.run(
    submission.project.id,
    submission.sprint.number,
    submission.sprint.startDate,
    submission.sprint.endDate,
    submission.sprint.tasksCompleted,
    submission.sprint.totalTasks,
    submission.sprint.qaBugs,
    submission.sprint.clientBugs,
    submission.sprint.status
  )
  const sprintId = Number(sprintResult.lastInsertRowid)

  for (const record of submission.performance) {
    insertPerformance.run(
      record.employeeId,
      sprintId,
      record.overallRating,
      record.qaRating,
      record.teamLeadRating,
      record.projectManagerRating,
      record.remarks
    )
  }

  const report = submission.report
  if (hasReportInformation(report)) {
    insertSprintReport.run(
      sprintId,
      report.releaseName,
      report.releaseVersion,
      report.deploymentEnvironment,
      report.deploymentAt,
      report.deploymentStatus,
      report.deploymentDescription,
      report.releaseNotes,
      report.deploymentIssues,
      report.keyAchievements,
      report.majorChallenges,
      report.dependenciesBlockers,
      report.pendingDeliverables,
      report.nextSprintPlan,
      report.clientFeedback,
      report.managementComments,
      report.sprintObjectives,
      report.sprintSummary,
      report.escalationDetails,
      submission.submissionReference,
      submission.submittedAt
    )
  }

  // Insert activity for recent activity feed
  const activityDescription = `Sprint ${submission.sprint.number} imported`
  const activityExists = getActivityForImportedSprint.get(submission.project.id, activityDescription)
  if (!activityExists) {
    insertActivity.run(submission.project.id, activityDescription, submission.submittedAt)
  }

  // Insert notification for topbar alerts
  recordNotification({
    projectId: submission.project.id,
    sprintNumber: submission.sprint.number,
    projectName: submission.project.name,
    eventType: 'success',
    description: `New sprint ${submission.sprint.number} imported for ${submission.project.name}`,
    createdAt: submission.submittedAt,
  })

  if (isRetry) {
    const update = markRetryAsImported.run(
      submission.project.id,
      sprintId,
      submission.sprint.number,
      submission.submittedBy,
      submission.submittedAt,
      new Date().toISOString(),
      submission.submissionReference
    )
    if (update.changes !== 1) {
      throw new Error('Failed-import record is no longer available for retry')
    }
  } else {
    insertImportLog.run(
      submission.submissionReference,
      submission.project.id,
      sprintId,
      submission.sprint.number,
      submission.submittedBy,
      submission.submittedAt,
      'imported',
      null,
      null
    )
  }

  return { sprintId, performanceRecords: submission.performance.length }
})

async function recordFailedImport(context, error, { backupAlreadyVerified = false, failureType = 'import' } = {}) {
  if (!context.submissionReference) return

  const existingLog = getImportLogByReference.get(context.submissionReference)
  if (existingLog?.importStatus === 'imported') return

  try {
    if (!backupAlreadyVerified) {
      await createVerifiedDatabaseBackup({ reason: 'failed-import-log' })
    }

    const errorDetails = String(error.message || 'Submission import failed').slice(0, 2_000)
    if (existingLog?.importStatus === 'failed') {
      updateFailedImportLog.run(new Date().toISOString(), errorDetails, failureType, context.submissionReference)
      if (context.projectId && context.sprintNumber) {
        const proj = getProjectById.get(context.projectId)
        const projectName = proj?.name || `Project ${context.projectId}`
        const retryCount = (existingLog.retryCount || 0) + 1
        const maxRetries = maxFailedImportRetries()
        recordNotification({
          projectId: context.projectId,
          sprintNumber: context.sprintNumber,
          projectName,
          eventType: 'retry',
          description: `Sprint ${context.sprintNumber} import retry attempt ${retryCount}/${maxRetries} for ${projectName}: ${errorDetails}`,
        })
      }
    } else {
      insertImportLog.run(
        context.submissionReference,
        context.projectId || null,
        null,
        context.sprintNumber || null,
        context.submittedBy || null,
        context.submittedAt || null,
        'failed',
        errorDetails,
        failureType
      )
      if (context.projectId && context.sprintNumber) {
        const proj = getProjectById.get(context.projectId)
        const projectName = proj?.name || `Project ${context.projectId}`
        recordNotification({
          projectId: context.projectId,
          sprintNumber: context.sprintNumber,
          projectName,
          eventType: 'import_failed',
          description: `Sprint ${context.sprintNumber} import failed for ${projectName}: ${errorDetails}`,
        })
      }
    }
  } catch (logError) {
    console.error('Unable to record failed sprint submission import:', logError.message)
  }
}

function authenticatedRequest(req, res, next) {
  const configuredKey = process.env.SPRINT_SUBMISSIONS_API_KEY
  const requiresAuthentication = Boolean(configuredKey)
    || process.env.REQUIRE_SPRINT_SUBMISSION_AUTH === 'true'
    || process.env.NODE_ENV === 'production'

  if (!requiresAuthentication) return next()
  if (!configuredKey) {
    return res.status(503).json({
      success: false,
      message: 'Sprint submission authentication is not configured',
    })
  }

  const authorization = req.get('authorization') || ''
  const bearerToken = authorization.startsWith('Bearer ')
    ? authorization.slice('Bearer '.length)
    : ''
  const suppliedKey = req.get('x-api-key') || bearerToken
  const expectedBuffer = Buffer.from(configuredKey)
  const suppliedBuffer = Buffer.from(suppliedKey)
  const keysMatch = suppliedBuffer.length === expectedBuffer.length
    && crypto.timingSafeEqual(suppliedBuffer, expectedBuffer)

  if (!keysMatch) {
    return res.status(401).json({
      success: false,
      message: 'Unauthorized sprint submission request',
    })
  }

  return next()
}

function failureContextFromRequest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return {}

  const submissionReference = typeof body.submissionReference === 'string'
    ? body.submissionReference.trim()
    : null
  const submittedBy = typeof body.submittedBy === 'string'
    ? body.submittedBy.trim()
    : null
  const submittedAt = typeof body.submittedAt === 'string'
    ? body.submittedAt.trim()
    : null
  const projectId = body.project && typeof body.project === 'object'
    ? Number(body.project.id)
    : null
  const sprintNumber = body.sprint && typeof body.sprint === 'object'
    ? Number(body.sprint.number)
    : null

  return {
    submissionReference: submissionReference && submissionReference.length <= MAX_REFERENCE_LENGTH
      ? submissionReference
      : null,
    submittedBy: submittedBy && submittedBy.length <= MAX_PERSON_LENGTH ? submittedBy : null,
    submittedAt,
    projectId: Number.isSafeInteger(projectId) && projectId > 0 ? projectId : null,
    sprintNumber: Number.isSafeInteger(sprintNumber) && sprintNumber > 0 ? sprintNumber : null,
  }
}

const activeSubmissionReferences = new Set()

router.post('/', authenticatedRequest, async (req, res) => {
  const context = failureContextFromRequest(req.body)
  let claimedReference = false
  let backupVerified = false

  try {
    if (context.submissionReference) {
      if (activeSubmissionReferences.has(context.submissionReference)) {
        fail(409, 'This submission is already being processed', { recordFailure: false })
      }
      activeSubmissionReferences.add(context.submissionReference)
      claimedReference = true

      const importLog = getImportLogByReference.get(context.submissionReference)
      const state = retryState(importLog, maxFailedImportRetries())
      if (!state.allowed) {
        if (state.reason === 'already imported' && context.projectId && context.sprintNumber) {
          const proj = getProjectById.get(context.projectId)
          const projectName = proj?.name || `Project ${context.projectId}`
          recordNotification({
            projectId: context.projectId,
            sprintNumber: context.sprintNumber,
            projectName,
            eventType: 'duplicate_skipped',
            description: `Sprint ${context.sprintNumber} duplicate submission skipped for ${projectName}`,
          })
        }
        const message = state.reason === 'already imported'
          ? 'This submission reference has already been processed'
          : `This failed submission cannot be retried: ${state.reason}`
        fail(409, message, { recordFailure: false })
      }
      context.isRetry = state.isRetry
    }

    const submission = validateSubmission(req.body)
    context.submissionReference = submission.submissionReference
    context.projectId = submission.project.id
    context.sprintNumber = submission.sprint.number
    context.submittedBy = submission.submittedBy
    context.submittedAt = submission.submittedAt

    const backup = await createVerifiedDatabaseBackup({ reason: 'sprint-submission' })
    backupVerified = backup.verified
    console.info(`[backup] Proceeding with submission ${submission.submissionReference} after verified backup ${backup.filename}`)

    const result = saveSubmission(submission, { isRetry: Boolean(context.isRetry) })
    return res.status(201).json({
      success: true,
      message: 'Sprint submission imported successfully',
      submissionReference: submission.submissionReference,
      project: submission.project,
      sprintId: result.sprintId,
      sprintNumber: submission.sprint.number,
      performanceRecords: result.performanceRecords,
    })
  } catch (error) {
    if (error instanceof DatabaseBackupError) {
      return res.status(503).json({
        success: false,
        message: 'Import aborted because a verified database backup could not be created',
      })
    }

    const isExpectedError = error instanceof SubmissionError
    const statusCode = isExpectedError
      ? error.statusCode
      : error.code === 'SQLITE_CONSTRAINT_UNIQUE'
        ? 409
        : 500
    const message = isExpectedError
      ? error.message
      : statusCode === 409
        ? 'A conflicting sprint submission already exists'
        : 'Unable to import sprint submission'

    if (!(isExpectedError && error.recordFailure === false)) {
      await recordFailedImport(context, error, {
        backupAlreadyVerified: backupVerified,
        failureType: isExpectedError && statusCode === 400 ? 'validation' : 'import',
      })
    }

    if (isExpectedError && statusCode === 400 && context.projectId && context.sprintNumber) {
      const proj = getProjectById.get(context.projectId)
      const projectName = proj?.name || `Project ${context.projectId}`
      recordNotification({
        projectId: context.projectId,
        sprintNumber: context.sprintNumber,
        projectName,
        eventType: 'validation_failed',
        description: `Sprint ${context.sprintNumber} validation failed for ${projectName}: ${error.message}`,
      })
    }

    if (!isExpectedError) {
      console.error('Sprint submission API error:', error)
    }

    return res.status(statusCode).json({ success: false, message })
  } finally {
    if (claimedReference) activeSubmissionReferences.delete(context.submissionReference)
  }
})

export default router
