import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  ArrowLeft,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  ClipboardList,
  Edit3,
  FileText,
  RefreshCw,
  Search,
  X,
  XCircle,
} from 'lucide-react'
import useAutoRefreshTick from '../hooks/useAutoRefreshTick'
import ExportActions from '../components/ExportActions'
import { exportFileName, exportPdfReport, exportWorkbook, formatDeploymentDate } from '../utils/exportData'
import { API_BASE_URL } from '../config/api'
import { deploymentStatusClass } from '../utils/statusStyles'

const API_BASE = API_BASE_URL

function valueOrNotProvided(value) {
  return value || 'Not provided'
}

async function readJsonResponse(response, label) {
  const contentType = response.headers.get('content-type') || ''

  if (!response.ok) {
    const body = await response.text()
    if (contentType.includes('application/json')) {
      try {
        const payload = JSON.parse(body)
        if (payload?.message) throw new Error(payload.message)
      } catch (error) {
        if (error.message) throw error
      }
    }
    const responseKind = contentType.includes('text/html') ? 'HTML error page' : 'error response'
    const detail = body.replace(/\s+/g, ' ').trim().slice(0, 160)
    throw new Error(`${label} request failed (${response.status}): ${responseKind}${detail ? ` — ${detail}` : ''}`)
  }

  if (!contentType.includes('application/json')) {
    throw new Error(`${label} returned an unexpected response type (${contentType || 'unknown'})`)
  }

  try {
    return await response.json()
  } catch {
    throw new Error(`${label} returned invalid JSON`)
  }
}

function Reports() {
  const [projects, setProjects] = useState([])
  const [reports, setReports] = useState([])
  const [importLogs, setImportLogs] = useState([])
  const [importSummary, setImportSummary] = useState(null)
  const [selectedProjectId, setSelectedProjectId] = useState('')
  const [selectedReport, setSelectedReport] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [retryCount, setRetryCount] = useState(0)
  const [retryingReference, setRetryingReference] = useState('')
  // Details drawer state
  const [detailsReference, setDetailsReference] = useState(null)
  const [detailsData, setDetailsData] = useState(null)
  const [detailsLoading, setDetailsLoading] = useState(false)
  const [detailsError, setDetailsError] = useState('')
  // Edit submission modal state
  const [editIssue, setEditIssue] = useState(null)
  const autoRefreshTick = useAutoRefreshTick()

  useEffect(() => {
    const controller = new AbortController()

    const loadReports = async () => {
      try {
        setLoading(true)
        setError('')
        const params = new URLSearchParams()
        if (selectedProjectId) params.set('projectId', selectedProjectId)
        const reportsUrl = `${API_BASE}/projects/reports${params.size ? `?${params.toString()}` : ''}`

        const [projectsResponse, reportsResponse, importLogsResponse] = await Promise.all([
          fetch(`${API_BASE}/projects`, { signal: controller.signal }),
          fetch(reportsUrl, { signal: controller.signal }),
          fetch(`${API_BASE}/sprint-submissions/import-logs?limit=50`, { signal: controller.signal }),
        ])
        const [projectsResult, reportsResult, importLogsResult] = await Promise.all([
          readJsonResponse(projectsResponse, 'Projects API'),
          readJsonResponse(reportsResponse, 'Reports API'),
          readJsonResponse(importLogsResponse, 'Import history API'),
        ])

        if (!projectsResponse.ok || !projectsResult.success || !Array.isArray(projectsResult.projects)) {
          throw new Error(projectsResult.message || 'Unable to load projects')
        }
        if (!reportsResponse.ok || !reportsResult.success || !Array.isArray(reportsResult.reports)) {
          throw new Error(reportsResult.message || 'Unable to load sprint reports')
        }
        if (!importLogsResponse.ok || !importLogsResult.success || !Array.isArray(importLogsResult.logs)) {
          throw new Error(importLogsResult.message || 'Unable to load import history')
        }

        setProjects(projectsResult.projects)
        setReports(reportsResult.reports)
        setImportLogs(importLogsResult.logs)
        setImportSummary(importLogsResult.summary || null)
        setSelectedReport((currentReport) => {
          if (!currentReport) return null
          return reportsResult.reports.find((report) => report.reportId === currentReport.reportId) || null
        })
      } catch (requestError) {
        if (requestError.name !== 'AbortError') {
          setError(requestError.message || 'Unable to load sprint reports')
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }

    loadReports()
    return () => controller.abort()
  }, [selectedProjectId, retryCount, autoRefreshTick])

  const handleProjectChange = (event) => {
    setSelectedProjectId(event.target.value)
    setSelectedReport(null)
  }

  const handleRetryImport = async (issue) => {
    if (retryingReference) return
    setRetryingReference(issue.submissionReference)
    try {
      const response = await fetch(`${API_BASE}/sprint-submissions/import-issues/${encodeURIComponent(issue.submissionReference)}/retry`, {
        method: 'POST',
      })
      const result = await readJsonResponse(response, 'Import retry')
      if (!result.success) throw new Error(result.message || 'Unable to retry the import')
      setRetryCount((count) => count + 1)
      return { success: true, message: result.message }
    } catch (requestError) {
      setRetryCount((count) => count + 1)
      return { success: false, message: requestError.message || 'Unable to retry the import' }
    } finally {
      setRetryingReference('')
    }
  }

  const openDetails = useCallback(async (submissionReference) => {
    setDetailsReference(submissionReference)
    setDetailsData(null)
    setDetailsError('')
    setDetailsLoading(true)
    try {
      const response = await fetch(`${API_BASE}/sprint-submissions/import-issues/${encodeURIComponent(submissionReference)}`)
      const result = await readJsonResponse(response, 'Import details')
      if (!result.success) throw new Error(result.message || 'Unable to load details')
      setDetailsData(result)
    } catch (err) {
      setDetailsError(err.message || 'Unable to load details')
    } finally {
      setDetailsLoading(false)
    }
  }, [])

  const closeDetails = useCallback(() => {
    setDetailsReference(null)
    setDetailsData(null)
    setDetailsError('')
  }, [])

  const openEditModal = useCallback((issue) => {
    setEditIssue(issue)
  }, [])

  const closeEditModal = useCallback(() => {
    setEditIssue(null)
  }, [])

  const onCorrectionSaved = useCallback(() => {
    setRetryCount((c) => c + 1)
  }, [])

  if (selectedReport) {
    return <ReportDetails report={selectedReport} onBack={() => setSelectedReport(null)} />
  }

  return (
    <section className="reports-page">
      <header className="reports-page-header">
        <div>
          <span className="reports-eyebrow">Release management</span>
          <h1>Sprint Reports</h1>
          <p>Review recorded releases, deployments, outcomes, and delivery follow-ups.</p>
        </div>
      </header>

      <section className="reports-filter-bar" aria-label="Report filters">
        <label className="reports-filter-field">
          <span>Project</span>
          <select value={selectedProjectId} onChange={handleProjectChange} disabled={loading && !projects.length}>
            <option value="">All projects</option>
            {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
          </select>
        </label>
        <span className="reports-filter-summary">{reports.length} {reports.length === 1 ? 'report' : 'reports'} found</span>
      </section>

      {loading ? <div className="reports-message" role="status">Loading sprint reports...</div> : null}
      {error ? (
        <div className="reports-message reports-message-error" role="alert">
          <h2>Unable to load reports</h2>
          <p>{error}</p>
          <button type="button" onClick={() => setRetryCount((count) => count + 1)}>Try again</button>
        </div>
      ) : null}
      {!loading && !error && reports.length === 0 ? (
        <div className="reports-message reports-message-empty">
          <ClipboardList size={22} aria-hidden="true" />
          <h2>No sprint reports found</h2>
          <p>Recorded release and deployment reports will appear here.</p>
        </div>
      ) : null}
      {!loading && !error && reports.length > 0 ? (
        <div className="reports-list">
          {reports.map((report) => <ReportCard key={report.reportId} report={report} onView={() => setSelectedReport(report)} />)}
        </div>
      ) : null}
      {!loading && !error ? (
        <ImportHistory
          logs={importLogs}
          summary={importSummary}
          onViewDetails={openDetails}
        />
      ) : null}

      {/* Details Drawer */}
      {detailsReference ? (
        <SubmissionDetailsDrawer
          submissionReference={detailsReference}
          data={detailsData}
          loading={detailsLoading}
          error={detailsError}
          onClose={closeDetails}
          onEdit={openEditModal}
          onRetry={handleRetryImport}
          retryingReference={retryingReference}
        />
      ) : null}

      {/* Edit Submission Modal */}
      {editIssue ? (
        <EditSubmissionModal
          issue={editIssue}
          onClose={closeEditModal}
          onSaved={onCorrectionSaved}
          onRetry={handleRetryImport}
          retryingReference={retryingReference}
        />
      ) : null}
    </section>
  )
}

function ReportCard({ report, onView }) {
  return (
    <article className="report-card">
      <div className="report-card-topline">
        <span className="report-project-name">{report.projectName}</span>
        <span className="report-sprint-label">Sprint {report.sprintNumber}</span>
      </div>
      <div className="report-card-title-row">
        <span className="report-card-icon" aria-hidden="true"><FileText size={18} /></span>
        <div>
          <h2>{valueOrNotProvided(report.releaseName)}</h2>
          <p>{report.releaseVersion ? `Version ${report.releaseVersion}` : 'Version not provided'}</p>
        </div>
      </div>
      <dl className="report-card-metadata">
        <div><dt>Environment</dt><dd>{valueOrNotProvided(report.deploymentEnvironment)}</dd></div>
        <div><dt>Deployment</dt><dd>{formatDeploymentDate(report.deploymentAt) ?? 'Not recorded'}</dd></div>
        <div><dt>Status</dt><dd><span className={`report-status-pill ${deploymentStatusClass(report.deploymentStatus)}`}>{valueOrNotProvided(report.deploymentStatus)}</span></dd></div>
      </dl>
      <button type="button" className="report-view-button" onClick={onView}>View details</button>
    </article>
  )
}

function ReportDetails({ report, onBack }) {
  const [exportError, setExportError] = useState('')
  const detailSections = [
    ['Deployment description', report.deploymentDescription],
    ['Release notes', report.releaseNotes],
    ['Deployment issues', report.deploymentIssues],
    ['Key achievements', report.keyAchievements],
    ['Major challenges', report.majorChallenges],
    ['Dependencies / blockers', report.dependenciesBlockers],
    ['Pending deliverables', report.pendingDeliverables],
    ['Next sprint plan', report.nextSprintPlan],
    ['Client feedback', report.clientFeedback],
    ['Management comments', report.managementComments],
  ]
  const summaryHeaders = [
    { key: 'projectName', label: 'Project', width: 24 },
    { key: 'sprintNumber', label: 'Sprint', width: 12 },
    { key: 'startDate', label: 'Sprint start', width: 15 },
    { key: 'endDate', label: 'Sprint end', width: 15 },
    { key: 'sprintStatus', label: 'Sprint status', width: 17 },
    { key: 'releaseName', label: 'Release', width: 24 },
    { key: 'releaseVersion', label: 'Release version', width: 18 },
    { key: 'deploymentEnvironment', label: 'Environment', width: 18 },
    { key: 'deploymentAt', label: 'Deployment date', width: 24 },
    { key: 'deploymentStatus', label: 'Deployment status', width: 18 },
  ]
  const detailHeaders = [{ key: 'field', label: 'Report field', width: 28 }, { key: 'value', label: 'Recorded value', width: 70 }]
  const detailRows = detailSections.map(([field, value]) => ({ field, value }))
  const handleExport = async (format) => {
    try {
      setExportError('')
      const exportReport = {
        ...report,
        deploymentAt: formatDeploymentDate(report.deploymentAt) ?? report.deploymentAt ?? '',
      }
      if (format === 'pdf') {
        exportPdfReport({
          fileName: exportFileName([report.projectName, `sprint-${report.sprintNumber}`, 'report'], 'pdf'),
          title: `${report.projectName} — Sprint ${report.sprintNumber} report`,
          subtitle: 'Release, deployment, delivery, and follow-up information recorded for this sprint.',
          sections: [
            { heading: 'Sprint and release summary', headers: summaryHeaders, rows: [exportReport] },
            ...detailSections.map(([heading, text]) => ({ heading, text: valueOrNotProvided(text) })),
          ],
        })
      } else {
        await exportWorkbook({
          fileName: exportFileName([report.projectName, `sprint-${report.sprintNumber}`, 'report'], 'xlsx'),
          sheets: [
            { name: 'Sprint Summary', headers: summaryHeaders, rows: [exportReport] },
            { name: 'Report Details', headers: detailHeaders, rows: detailRows },
          ],
        })
      }
    } catch (error) {
      setExportError(error.message || 'Unable to create the sprint report export.')
    }
  }

  return (
    <section className="reports-page report-details-page">
      <button type="button" className="reports-back-button" onClick={onBack}><ArrowLeft size={15} /> Back to reports</button>
      <header className="report-details-header">
        <div>
          <span className="reports-eyebrow">{report.projectName} · Sprint {report.sprintNumber}</span>
          <h1>{valueOrNotProvided(report.releaseName)}</h1>
          <p>{report.releaseVersion ? `Release version ${report.releaseVersion}` : 'Release version not provided'}</p>
        </div>
        <span className={`report-status-pill report-details-status ${deploymentStatusClass(report.deploymentStatus)}`}>{valueOrNotProvided(report.deploymentStatus)}</span>
        <ExportActions onExport={handleExport} />
      </header>
      {exportError ? <p className="export-error" role="alert">{exportError}</p> : null}

      <section className="report-summary-grid" aria-label="Deployment summary">
        <SummaryItem label="Sprint dates" value={`${valueOrNotProvided(report.startDate)} to ${valueOrNotProvided(report.endDate)}`} />
        <SummaryItem label="Sprint status" value={valueOrNotProvided(report.sprintStatus)} />
        <SummaryItem label="Environment" value={valueOrNotProvided(report.deploymentEnvironment)} />
        <SummaryItem label="Deployment date" value={formatDeploymentDate(report.deploymentAt) ?? 'Not recorded'} icon={<CalendarDays size={16} />} />
      </section>

      <section className="report-details-content">
        {detailSections.map(([label, value]) => (
          <article className="report-detail-section" key={label}>
            <h2>{label}</h2>
            <p>{valueOrNotProvided(value)}</p>
          </article>
        ))}
      </section>
    </section>
  )
}

// ─── Status config ──────────────────────────────────────────────────────────

const ISSUE_STATUS = {
  imported: { label: 'Imported', className: 'is-imported' },
  validation_failed: { label: 'Validation failed', className: 'is-validation-failed' },
  pending_retry: { label: 'Retry pending', className: 'is-pending-retry' },
  import_failed: { label: 'Import failed', className: 'is-import-failed' },
}

function formatImportDate(value) {
  if (!value) return 'Not recorded'
  const date = new Date(value)
  return Number.isNaN(date.valueOf()) ? value : date.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
}

// ─── Summary bar ─────────────────────────────────────────────────────────────

function ImportSummaryBar({ summary }) {
  if (!summary) return null
  return (
    <div className="import-summary-bar" aria-label="Import summary">
      <span className="import-summary-pill is-total">{summary.total} Total</span>
      <span className="import-summary-pill is-imported">{summary.imported} Imported</span>
      {summary.failed > 0
        ? <span className="import-summary-pill is-failed">{summary.failed} Failed</span>
        : <span className="import-summary-pill is-ok">{summary.failed} Failed</span>}
      <span className="import-summary-pill is-pending">{summary.pending || 0} Pending</span>
    </div>
  )
}

// ─── Import History ───────────────────────────────────────────────────────────

function ImportHistory({ logs, summary, onViewDetails }) {
  const [filterProject, setFilterProject] = useState('')
  const [filterStatus, setFilterStatus] = useState('')
  const formsUrl = import.meta.env.VITE_MS_FORMS_URL

  const projectNames = [...new Set(logs.map((l) => l.projectName).filter(Boolean))].sort()

  const filtered = logs.filter((log) => {
    if (filterProject && log.projectName !== filterProject) return false
    if (filterStatus && log.issueStatus !== filterStatus) return false
    return true
  })

  return (
    <section className="import-history-section" aria-labelledby="import-history-title">
      <div className="section-heading import-history-heading">
        <div>
          <h2 id="import-history-title">Import History &amp; Issues</h2>
          <p>Track Forms workbook imports, validation issues, and source-data corrections.</p>
        </div>
        <span className="section-count">{logs.length} Records</span>
      </div>

      <ImportSummaryBar summary={summary} />

      <div className="import-filter-bar">
        <div className="import-filter-field">
          <Search size={13} aria-hidden="true" />
          <select
            value={filterProject}
            onChange={(e) => setFilterProject(e.target.value)}
            aria-label="Filter by project"
          >
            <option value="">All projects</option>
            {projectNames.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </div>
        <div className="import-filter-field">
          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            aria-label="Filter by status"
          >
            <option value="">All Status</option>
            <option value="imported">Imported</option>
            <option value="validation_failed">Validation failed</option>
            <option value="import_failed">Import failed</option>
            <option value="pending_retry">Retry pending</option>
          </select>
        </div>
        {(filterProject || filterStatus) ? (
          <button
            type="button"
            className="import-filter-clear"
            onClick={() => { setFilterProject(''); setFilterStatus('') }}
          >
            <X size={12} /> Clear
          </button>
        ) : null}
      </div>

      <p className="import-history-guidance">
        A retry re-reads the original Microsoft Forms workbook response through validation and duplicate checks. For validation issues, view <strong>Details</strong> to inspect errors and edit submission data.
        {formsUrl ? <> <a href={formsUrl} target="_blank" rel="noreferrer">Open sprint submission form</a>.</> : null}
      </p>

      {filtered.length ? (
        <div className="table-wrapper import-history-table-wrap">
          <table className="project-data-table import-history-table">
            <thead>
              <tr>
                <th className="col-project">Project</th>
                <th className="col-sprint">Sprint</th>
                <th className="col-submitted-by">Submitted by</th>
                <th className="col-date">Date</th>
                <th className="col-status">Status</th>
                <th className="col-actions">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((issue) => {
                const status = ISSUE_STATUS[issue.issueStatus] || ISSUE_STATUS.import_failed
                return (
                  <tr key={issue.id}>
                    <td className="col-project">
                      <span className="import-project-name">{issue.projectName || <em className="muted-text">Unresolved</em>}</span>
                    </td>
                    <td className="col-sprint">
                      {issue.sprintNumber
                        ? <span className="import-sprint-label">Sprint {issue.sprintNumber}</span>
                        : <em className="muted-text">—</em>}
                    </td>
                    <td className="col-submitted-by">
                      <span className="import-submitted-by">{issue.submittedBy || '—'}</span>
                    </td>
                    <td className="col-date">
                      <span className="import-date">{formatImportDate(issue.submissionDate || issue.createdAt)}</span>
                    </td>
                    <td className="col-status">
                      <span className={`import-status-pill ${status.className}`}>{status.label}</span>
                    </td>
                    <td className="col-actions">
                      <button
                        type="button"
                        className="import-action-button"
                        onClick={() => onViewDetails(issue.submissionReference)}
                        title="View full submission details"
                      >
                        Details <ChevronRight size={12} />
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      ) : logs.length === 0
        ? <div className="import-history-empty">No import activity has been recorded yet.</div>
        : <div className="import-history-empty">No records match the current filter.</div>}
    </section>
  )
}

// ─── Submission Details Drawer ────────────────────────────────────────────────

function SubmissionDetailsDrawer({ submissionReference, data, loading, error, onClose, onEdit, onRetry, retryingReference }) {
  const drawerRef = useRef(null)
  const retrying = retryingReference === submissionReference
  const [retryFeedback, setRetryFeedback] = useState(null)

  // Trap focus & close on Escape
  useEffect(() => {
    const handleKey = (e) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', handleKey)
    drawerRef.current?.focus({ preventScroll: true })
    return () => document.removeEventListener('keydown', handleKey)
  }, [onClose])

  const issue = data?.issue
  const original = data?.originalPayload
  const corrected = data?.correctedPayload
  const attempts = data?.retryAttempts || []
  const validationErrors = data?.validationErrors || []
  const status = issue ? (ISSUE_STATUS[issue.issueStatus] || ISSUE_STATUS.import_failed) : null

  const handleDrawerRetry = async () => {
    setRetryFeedback(null)
    const result = await onRetry(issue)
    if (result) {
      setRetryFeedback(result)
    }
  }

  return (
    <>
      <div className="submission-details-overlay" onClick={onClose} aria-hidden="true" />
      <aside
        className="submission-details-drawer"
        ref={drawerRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Submission details"
      >
        <div className="drawer-header">
          <div className="drawer-title-row">
            <h2>Submission Details</h2>
            {status ? <span className={`import-status-pill ${status.className}`}>{status.label}</span> : null}
          </div>
          {issue ? (
            <p className="drawer-subtitle">{issue.projectName || 'Unresolved project'} · Sprint {issue.sprintNumber || '—'}</p>
          ) : null}
          <button type="button" className="drawer-close-button" onClick={onClose} aria-label="Close details">
            <X size={18} />
          </button>
        </div>

        <div className="drawer-body">
          {loading ? <div className="drawer-loading">Loading submission details…</div> : null}
          {error ? <div className="drawer-error"><AlertCircle size={15} /> {error}</div> : null}

          {!loading && !error && issue ? (
            <>
              {/* Import status section */}
              <section className="drawer-section">
                <h3>Import Status</h3>
                <dl className="drawer-dl">
                  <DrawerItem label="Reference" value={issue.submissionReference} />
                  <DrawerItem label="Submitted by" value={issue.submittedBy} />
                  <DrawerItem label="Submission date" value={formatImportDate(issue.submissionDate || issue.createdAt)} />
                  <DrawerItem label="Retry count" value={issue.retryCount > 0 ? `${issue.retryCount} attempt(s)` : 'None'} />
                  {issue.lastRetryAt ? <DrawerItem label="Last retry" value={formatImportDate(issue.lastRetryAt)} /> : null}
                </dl>
              </section>

              {/* Validation errors or Error message */}
              {(validationErrors.length > 0 || issue.errorDetails) ? (
                <section className="drawer-section drawer-errors">
                  <h3><XCircle size={14} /> {issue.issueStatus === 'validation_failed' ? 'Validation Error' : 'Import Error'}</h3>
                  {validationErrors.length > 0 ? (
                    <ul className="drawer-error-list">
                      {validationErrors.map((e, i) => <li key={i}>{e}</li>)}
                    </ul>
                  ) : (
                    <p className="drawer-error-message">{issue.errorDetails}</p>
                  )}
                </section>
              ) : null}

              {/* Original submission payload */}
              {original ? (
                <section className="drawer-section">
                  <h3>{data.hasCorrection ? 'Original Submission' : 'Submission Data'}</h3>
                  <PayloadView payload={original} />
                </section>
              ) : null}

              {/* Corrected payload */}
              {corrected ? (
                <section className="drawer-section drawer-corrected">
                  <h3>Corrected Values</h3>
                  <p className="drawer-correction-meta">
                    {data.correctionMeta?.correctedBy ? `Corrected by ${data.correctionMeta.correctedBy}` : 'Correction applied'}{' '}
                    {data.correctionMeta?.updatedAt ? `· ${formatImportDate(data.correctionMeta.updatedAt)}` : ''}
                  </p>
                  <PayloadView payload={corrected} />
                </section>
              ) : null}

              {/* Retry history */}
              {attempts.length > 0 ? (
                <section className="drawer-section">
                  <h3>Retry History</h3>
                  <div className="drawer-attempts">
                    {attempts.map((a) => (
                      <div key={a.id} className={`drawer-attempt drawer-attempt-${a.outcome}`}>
                        <span className="attempt-event">{a.eventType}</span>
                        <span className="attempt-outcome">{a.outcome}</span>
                        <span className="attempt-date">{formatImportDate(a.createdAt)}</span>
                        {a.errorDetails ? <p className="attempt-error">{a.errorDetails}</p> : null}
                      </div>
                    ))}
                  </div>
                </section>
              ) : null}

              {retryFeedback ? (
                <div className={`drawer-feedback ${retryFeedback.success ? 'is-success' : 'is-error'}`}>
                  {retryFeedback.success ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}
                  <span>{retryFeedback.message}</span>
                </div>
              ) : null}

              {/* Actions */}
              <div className="drawer-actions">
                {issue.editAvailable ? (
                  <button
                    type="button"
                    className="import-action-button import-edit-button"
                    onClick={() => { onClose(); onEdit(issue) }}
                  >
                    <Edit3 size={13} /> Edit Submission
                  </button>
                ) : null}
                {issue.retryAvailable ? (
                  <button
                    type="button"
                    className="import-action-button import-retry-button"
                    onClick={handleDrawerRetry}
                    disabled={retrying}
                  >
                    {retrying ? 'Retrying…' : <><RefreshCw size={13} /> Retry Import</>}
                  </button>
                ) : null}
              </div>
            </>
          ) : null}
        </div>
      </aside>
    </>
  )
}

function DrawerItem({ label, value }) {
  if (!value && value !== 0) return null
  return (
    <>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </>
  )
}

function PayloadView({ payload }) {
  if (!payload) return null
  const sprint = payload.sprint || {}
  const report = payload.report || {}
  const performance = payload.performance || []

  return (
    <div className="payload-view">
      {sprint.number ? (
        <div className="payload-group">
          <span className="payload-group-title">Sprint</span>
          <dl className="drawer-dl">
            <DrawerItem label="Sprint number" value={sprint.number} />
            <DrawerItem label="Start date" value={sprint.startDate} />
            <DrawerItem label="End date" value={sprint.endDate} />
            <DrawerItem label="Status" value={sprint.status} />
            <DrawerItem label="Tasks completed" value={sprint.tasksCompleted != null ? `${sprint.tasksCompleted} / ${sprint.totalTasks}` : null} />
            <DrawerItem label="QA bugs" value={sprint.qaBugs} />
            <DrawerItem label="Client bugs" value={sprint.clientBugs} />
          </dl>
        </div>
      ) : null}
      {report.releaseName || report.deploymentAt ? (
        <div className="payload-group">
          <span className="payload-group-title">Deployment</span>
          <dl className="drawer-dl">
            <DrawerItem label="Release name" value={report.releaseName} />
            <DrawerItem label="Environment" value={report.deploymentEnvironment} />
            <DrawerItem label="Deployment at" value={report.deploymentAt} />
            <DrawerItem label="Status" value={report.deploymentStatus} />
          </dl>
        </div>
      ) : null}
      {performance.length > 0 ? (
        <div className="payload-group">
          <span className="payload-group-title">Performance ({performance.length} employees)</span>
          {performance.map((emp, i) => (
            <dl key={i} className="drawer-dl payload-emp">
              <DrawerItem label="Employee" value={emp.employeeName || emp.name} />
              <DrawerItem label="Overall" value={emp.overallRating} />
              <DrawerItem label="QA" value={emp.qaRating} />
              <DrawerItem label="Team lead" value={emp.teamLeadRating} />
              <DrawerItem label="PM" value={emp.projectManagerRating} />
              <DrawerItem label="Remarks" value={emp.remarks} />
            </dl>
          ))}
        </div>
      ) : null}
    </div>
  )
}

// ─── Edit Submission Modal ────────────────────────────────────────────────────

function buildEditForm(payload, projectEmployees = []) {
  const sprint = payload.sprint || {}
  const report = payload.report || {}
  const empMap = new Map((projectEmployees || []).map((e) => [e.id, e.name]))
  const perf = (payload.performance || []).map((emp) => ({
    employeeId: emp.employeeId,
    employeeName: emp.employeeName || emp.name || empMap.get(emp.employeeId) || '',
    overallRating: emp.overallRating ?? '',
    qaRating: emp.qaRating ?? '',
    teamLeadRating: emp.teamLeadRating ?? '',
    projectManagerRating: emp.projectManagerRating ?? '',
    remarks: emp.remarks || '',
  }))
  return {
    startDate: sprint.startDate || '',
    endDate: sprint.endDate || '',
    status: sprint.status || 'Completed',
    tasksCompleted: sprint.tasksCompleted ?? '',
    totalTasks: sprint.totalTasks ?? '',
    qaBugs: sprint.qaBugs ?? '',
    clientBugs: sprint.clientBugs ?? '',
    releaseName: report.releaseName || '',
    deploymentEnvironment: report.deploymentEnvironment || '',
    deploymentAt: report.deploymentAt || '',
    deploymentStatus: report.deploymentStatus || '',
    deploymentDescription: report.deploymentDescription || '',
    deploymentIssues: report.deploymentIssues || '',
    releaseNotes: report.releaseNotes || '',
    keyAchievements: report.keyAchievements || '',
    majorChallenges: report.majorChallenges || '',
    dependenciesBlockers: report.dependenciesBlockers || '',
    pendingDeliverables: report.pendingDeliverables || '',
    nextSprintPlan: report.nextSprintPlan || '',
    clientFeedback: report.clientFeedback || '',
    managementComments: report.managementComments || '',
    sprintObjectives: report.sprintObjectives || '',
    sprintSummary: report.sprintSummary || '',
    escalationDetails: report.escalationDetails || '',
    performance: perf,
  }
}

function EditSubmissionModal({ issue, onClose, onSaved, onRetry, retryingReference }) {
  const [step, setStep] = useState('loading')
  const [originalData, setOriginalData] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [form, setForm] = useState({})
  const [validationErrors, setValidationErrors] = useState([])
  const [saveError, setSaveError] = useState('')
  const [canRetry, setCanRetry] = useState(false)
  const modalRef = useRef(null)
  const retrying = retryingReference === issue.submissionReference

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      try {
        const response = await fetch(`${API_BASE}/sprint-submissions/import-issues/${encodeURIComponent(issue.submissionReference)}`)
        const result = await readJsonResponse(response, 'Edit details')
        if (!result.success) throw new Error(result.message)
        if (cancelled) return
        const active = result.correctedPayload || result.originalPayload || {}
        setOriginalData(result)
        setForm(buildEditForm(active, result.projectEmployees))
        setCanRetry(result.canRetry || false)
        setStep('form')
      } catch (err) {
        if (!cancelled) {
          setLoadError(err.message || 'Unable to load submission')
          setStep('error')
        }
      }
    }
    load()
    return () => { cancelled = true }
  }, [issue.submissionReference])

  useEffect(() => {
    const handleKey = (e) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', handleKey)
    modalRef.current?.focus({ preventScroll: true })
    return () => document.removeEventListener('keydown', handleKey)
  }, [onClose])

  function setField(key, value) {
    setForm((prev) => ({ ...prev, [key]: value }))
  }

  function setPerfField(idx, key, value) {
    setForm((prev) => {
      const performance = [...(prev.performance || [])]
      performance[idx] = { ...performance[idx], [key]: value }
      return { ...prev, performance }
    })
  }

  async function handleSave() {
    setSaveError('')
    setValidationErrors([])
    setStep('saving')

    const sprint = {
      number: originalData?.originalPayload?.sprint?.number || originalData?.correctedPayload?.sprint?.number,
      startDate: form.startDate || null,
      endDate: form.endDate || null,
      status: form.status || 'Completed',
      tasksCompleted: form.tasksCompleted !== '' ? Number(form.tasksCompleted) : 0,
      totalTasks: form.totalTasks !== '' ? Number(form.totalTasks) : 0,
      qaBugs: form.qaBugs !== '' ? Number(form.qaBugs) : 0,
      clientBugs: form.clientBugs !== '' ? Number(form.clientBugs) : 0,
    }
    const report = {
      releaseName: form.releaseName || null,
      deploymentEnvironment: form.deploymentEnvironment || null,
      deploymentAt: form.deploymentAt || null,
      deploymentStatus: form.deploymentStatus || null,
      deploymentDescription: form.deploymentDescription || null,
      deploymentIssues: form.deploymentIssues || null,
      releaseNotes: form.releaseNotes || null,
      keyAchievements: form.keyAchievements || null,
      majorChallenges: form.majorChallenges || null,
      dependenciesBlockers: form.dependenciesBlockers || null,
      pendingDeliverables: form.pendingDeliverables || null,
      nextSprintPlan: form.nextSprintPlan || null,
      clientFeedback: form.clientFeedback || null,
      managementComments: form.managementComments || null,
      sprintObjectives: form.sprintObjectives || null,
      sprintSummary: form.sprintSummary || null,
      escalationDetails: form.escalationDetails || null,
    }

    const payload = {
      submissionReference: issue.submissionReference,
      submittedBy: originalData?.originalPayload?.submittedBy || originalData?.issue?.submittedBy || '',
      submittedAt: originalData?.originalPayload?.submittedAt || originalData?.issue?.submissionDate || null,
      project: originalData?.originalPayload?.project || { id: issue.projectId, name: issue.projectName },
      sprint,
      report,
      performance: form.performance,
    }

    try {
      const response = await fetch(`${API_BASE}/sprint-submissions/import-issues/${encodeURIComponent(issue.submissionReference)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ payload, correctedBy: 'ProjectHub Admin' }),
      })
      const result = await readJsonResponse(response, 'Save correction')
      if (!result.success) throw new Error(result.message)
      setValidationErrors(result.validationErrors || [])
      setCanRetry(result.canRetry || false)
      setStep('form')
      onSaved()
      if (result.valid) {
        setSaveError('')
      }
    } catch (err) {
      setSaveError(err.message || 'Unable to save corrections')
      setStep('form')
    }
  }

  return (
    <>
      <div className="edit-modal-overlay" onClick={onClose} aria-hidden="true" />
      <div
        className="edit-submission-modal"
        ref={modalRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Edit submission"
      >
        <div className="edit-modal-header">
          <div>
            <h2>Edit Submission</h2>
            <p>{issue.projectName || 'Unknown project'} · Sprint {issue.sprintNumber || '—'}</p>
          </div>
          <button type="button" className="drawer-close-button" onClick={onClose} aria-label="Close edit form">
            <X size={18} />
          </button>
        </div>

        <div className="edit-modal-body">
          {step === 'loading' ? <div className="drawer-loading">Loading submission data…</div> : null}
          {step === 'error' ? <div className="drawer-error"><AlertCircle size={15} /> {loadError}</div> : null}

          {(step === 'form' || step === 'saving') && (
            <>
              {validationErrors.length > 0 ? (
                <div className="edit-validation-errors">
                  <strong><XCircle size={14} /> {validationErrors.length} validation issue(s)</strong>
                  <ul>{validationErrors.map((e, i) => <li key={i}>{e}</li>)}</ul>
                </div>
              ) : null}
              {saveError ? <div className="edit-save-error"><AlertCircle size={14} /> {saveError}</div> : null}
              {canRetry && validationErrors.length === 0 ? (
                <div className="edit-ready-notice">
                  <CheckCircle2 size={14} /> Corrections saved and validated — ready to retry import.
                </div>
              ) : null}

              <fieldset className="edit-fieldset" disabled={step === 'saving'}>
                <legend>Sprint Details</legend>
                <div className="edit-field-row">
                  <FormField label="Start date" type="date" value={form.startDate} onChange={(v) => setField('startDate', v)} />
                  <FormField label="End date" type="date" value={form.endDate} onChange={(v) => setField('endDate', v)} />
                </div>
                <div className="edit-field-row">
                  <FormField label="Status" type="select" value={form.status} onChange={(v) => setField('status', v)}
                    options={['Completed', 'In Progress', 'Upcoming']} />
                  <FormField label="Tasks completed" type="number" value={form.tasksCompleted} onChange={(v) => setField('tasksCompleted', v)} />
                  <FormField label="Total tasks" type="number" value={form.totalTasks} onChange={(v) => setField('totalTasks', v)} />
                </div>
                <div className="edit-field-row">
                  <FormField label="QA bugs" type="number" value={form.qaBugs} onChange={(v) => setField('qaBugs', v)} />
                  <FormField label="Client bugs" type="number" value={form.clientBugs} onChange={(v) => setField('clientBugs', v)} />
                </div>
              </fieldset>

              <fieldset className="edit-fieldset" disabled={step === 'saving'}>
                <legend>Deployment</legend>
                <FormField label="Release name" value={form.releaseName} onChange={(v) => setField('releaseName', v)} />
                <div className="edit-field-row">
                  <FormField label="Environment" value={form.deploymentEnvironment} onChange={(v) => setField('deploymentEnvironment', v)} />
                  <FormField label="Deployment status" value={form.deploymentStatus} onChange={(v) => setField('deploymentStatus', v)} />
                </div>
                <FormField label="Deployment date/time (ISO or time string)" value={form.deploymentAt} onChange={(v) => setField('deploymentAt', v)} />
                <FormField label="Deployment description" type="textarea" value={form.deploymentDescription} onChange={(v) => setField('deploymentDescription', v)} />
                <FormField label="Deployment issues" type="textarea" value={form.deploymentIssues} onChange={(v) => setField('deploymentIssues', v)} />
                <FormField label="Release notes" type="textarea" value={form.releaseNotes} onChange={(v) => setField('releaseNotes', v)} />
              </fieldset>

              <fieldset className="edit-fieldset" disabled={step === 'saving'}>
                <legend>Sprint Report</legend>
                <FormField label="Key achievements" type="textarea" value={form.keyAchievements} onChange={(v) => setField('keyAchievements', v)} />
                <FormField label="Major challenges" type="textarea" value={form.majorChallenges} onChange={(v) => setField('majorChallenges', v)} />
                <FormField label="Dependencies / blockers" type="textarea" value={form.dependenciesBlockers} onChange={(v) => setField('dependenciesBlockers', v)} />
                <FormField label="Pending deliverables" type="textarea" value={form.pendingDeliverables} onChange={(v) => setField('pendingDeliverables', v)} />
                <FormField label="Next sprint plan" type="textarea" value={form.nextSprintPlan} onChange={(v) => setField('nextSprintPlan', v)} />
                <FormField label="Client feedback" type="textarea" value={form.clientFeedback} onChange={(v) => setField('clientFeedback', v)} />
                <FormField label="Management comments" type="textarea" value={form.managementComments} onChange={(v) => setField('managementComments', v)} />
                <FormField label="Sprint objectives" type="textarea" value={form.sprintObjectives} onChange={(v) => setField('sprintObjectives', v)} />
                <FormField label="Sprint summary" type="textarea" value={form.sprintSummary} onChange={(v) => setField('sprintSummary', v)} />
                <FormField label="Escalation details" type="textarea" value={form.escalationDetails} onChange={(v) => setField('escalationDetails', v)} />
              </fieldset>

              {form.performance?.length > 0 ? (
                <fieldset className="edit-fieldset" disabled={step === 'saving'}>
                  <legend>Performance Ratings</legend>
                  {form.performance.map((emp, idx) => (
                    <div key={idx} className="edit-emp-block">
                      <span className="edit-emp-name">{emp.employeeName || `Employee ${idx + 1}`}</span>
                      <div className="edit-field-row">
                        <FormField label="Overall (0–5)" type="number" value={emp.overallRating} onChange={(v) => setPerfField(idx, 'overallRating', v)} min="0" max="5" step="0.5" />
                        <FormField label="QA (0–5)" type="number" value={emp.qaRating} onChange={(v) => setPerfField(idx, 'qaRating', v)} min="0" max="5" step="0.5" />
                        <FormField label="Team Lead (0–5)" type="number" value={emp.teamLeadRating} onChange={(v) => setPerfField(idx, 'teamLeadRating', v)} min="0" max="5" step="0.5" />
                        <FormField label="PM (0–5)" type="number" value={emp.projectManagerRating} onChange={(v) => setPerfField(idx, 'projectManagerRating', v)} min="0" max="5" step="0.5" />
                      </div>
                      <FormField label="Remarks" value={emp.remarks} onChange={(v) => setPerfField(idx, 'remarks', v)} />
                    </div>
                  ))}
                </fieldset>
              ) : null}
            </>
          )}
        </div>

        <div className="edit-modal-footer">
          <button type="button" className="edit-cancel-button" onClick={onClose}>Cancel</button>
          {(step === 'form' || step === 'saving') ? (
            <button
              type="button"
              className="edit-save-button"
              onClick={handleSave}
              disabled={step === 'saving'}
            >
              {step === 'saving' ? 'Saving…' : 'Save corrections'}
            </button>
          ) : null}
          {canRetry && validationErrors.length === 0 ? (
            <button
              type="button"
              className="import-action-button import-retry-button"
              onClick={() => { onRetry(issue); onClose() }}
              disabled={retrying}
            >
              {retrying ? 'Retrying…' : <><RefreshCw size={13} /> Retry Import</>}
            </button>
          ) : null}
        </div>
      </div>
    </>
  )
}

function FormField({ label, type = 'text', value, onChange, options, min, max, step }) {
  const id = `field-${label.toLowerCase().replace(/\W+/g, '-')}`
  const handleChange = (e) => onChange(e.target.value)
  return (
    <div className="edit-form-field">
      <label htmlFor={id}>{label}</label>
      {type === 'textarea' ? (
        <textarea id={id} value={value || ''} onChange={handleChange} rows={3} />
      ) : type === 'select' ? (
        <select id={id} value={value || ''} onChange={handleChange}>
          {options.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      ) : (
        <input id={id} type={type} value={value ?? ''} onChange={handleChange} min={min} max={max} step={step} />
      )}
    </div>
  )
}

// ─── Shared helpers ───────────────────────────────────────────────────────────

function SummaryItem({ label, value, icon }) {
  return (
    <article className="report-summary-item">
      <span>{icon}{label}</span>
      <strong>{value}</strong>
    </article>
  )
}

export default Reports
