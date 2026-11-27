import { useEffect, useState } from 'react'
import {
  BriefcaseBusiness,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock3,
  FolderKanban,
  RefreshCw,
  TimerReset,
  UsersRound,
} from 'lucide-react'
import useAutoRefreshTick from '../hooks/useAutoRefreshTick'
import { API_BASE_URL } from '../config/api'

const COMPANY_OVERVIEW_API = `${API_BASE_URL}/company-overview`
const EMPLOYEES_PER_PAGE = 5

function CompanyOverview() {
  const [overview, setOverview] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [retryCount, setRetryCount] = useState(0)
  const [employeePage, setEmployeePage] = useState(1)
  const autoRefreshTick = useAutoRefreshTick()

  useEffect(() => {
    const controller = new AbortController()

    const fetchOverview = async () => {
      try {
        setLoading(true)
        setError('')

        const response = await fetch(COMPANY_OVERVIEW_API, {
          signal: controller.signal,
        })
        const result = await response.json()

        if (!response.ok || !result.success) {
          throw new Error(result.message || 'Unable to load company overview')
        }

        setOverview(result)
        setEmployeePage(1)
      } catch (requestError) {
        if (requestError.name !== 'AbortError') {
          setError(requestError.message || 'Unable to load company overview')
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false)
        }
      }
    }

    fetchOverview()

    return () => controller.abort()
  }, [retryCount, autoRefreshTick])

  const handleRetry = () => setRetryCount((count) => count + 1)

  if (loading) {
    return (
      <section className="company-overview" aria-busy="true">
        <OverviewHeader />
        <DashboardMessage message="Loading company overview..." />
      </section>
    )
  }

  if (error) {
    return (
      <section className="company-overview">
        <OverviewHeader />
        <DashboardMessage
          error={error}
          onRetry={handleRetry}
        />
      </section>
    )
  }

  const kpis = overview?.kpis || {}
  const resources = overview?.resources || {}
  const employees = Array.isArray(resources.employees) ? resources.employees : []
  const multiProjectEmployees = Array.isArray(resources.multiProjectEmployees)
    ? resources.multiProjectEmployees
    : []
  const recentActivities = Array.isArray(overview?.recentActivities)
    ? [...overview.recentActivities].sort(compareActivities)
    : []
  const sprints = overview?.sprints || {}
  const statusCounts = sprints.statusCounts || {}
  const taskCompletion = sprints.taskCompletion || {}
  const totalTasks = toNumber(taskCompletion.total)
  const completedTasks = toNumber(taskCompletion.completed)
  const taskCompletionPercent = totalTasks > 0
    ? Math.round((completedTasks / totalTasks) * 100)
    : 0
  const sortedEmployees = [...employees].sort(compareEmployees)
  const employeePageCount = Math.max(1, Math.ceil(sortedEmployees.length / EMPLOYEES_PER_PAGE))
  const currentEmployeePage = Math.min(employeePage, employeePageCount)
  const employeeStartIndex = (currentEmployeePage - 1) * EMPLOYEES_PER_PAGE
  const employeePreview = sortedEmployees.slice(
    employeeStartIndex,
    employeeStartIndex + EMPLOYEES_PER_PAGE
  )
  const isEmpty = employees.length === 0 && recentActivities.length === 0 &&
    toNumber(sprints.total) === 0 && toNumber(kpis.totalProjects) === 0 &&
    toNumber(kpis.totalEmployees) === 0

  if (isEmpty) {
    return (
      <section className="company-overview">
        <OverviewHeader />
        <DashboardMessage message="No company overview data is available yet." />
      </section>
    )
  }

  const kpiCards = [
    {
      label: 'Total Projects',
      value: toNumber(kpis.totalProjects),
      icon: FolderKanban,
    },
    {
      label: 'Total Employees',
      value: toNumber(kpis.totalEmployees),
      icon: UsersRound,
    },
    {
      label: 'In-Progress Sprints',
      value: toNumber(kpis.inProgressSprints),
      icon: TimerReset,
    },
    {
      label: 'Task Completion',
      value: `${taskCompletionPercent}%`,
      icon: ClipboardList,
    },
  ]

  return (
    <section className="company-overview">
      <OverviewHeader />

      <section className="company-overview-kpis" aria-label="Company key performance indicators">
        {kpiCards.map((card) => {
          const Icon = card.icon

          return (
            <article className="company-overview-kpi-card" key={card.label}>
              <span className="company-overview-kpi-icon" aria-hidden="true">
                <Icon size={19} strokeWidth={1.8} />
              </span>
              <span className="company-overview-kpi-label">{card.label}</span>
              <strong>{card.value}</strong>
            </article>
          )
        })}
      </section>

      <div className="company-overview-insight-grid">
        <section className="company-overview-section company-overview-resource-section" aria-labelledby="resources-heading">
          <SectionHeader
            eyebrow="Resource overview"
            title="Team allocation"
            description="Assignments and stored bandwidth across the company."
          />

          <div className="company-overview-resource-summary">
            <SummaryStat label="Assigned employees" value={toNumber(resources.assignedEmployees)} />
            <SummaryStat label="Unassigned employees" value={toNumber(resources.unassignedEmployees)} />
            <SummaryStat label="Multi-project employees" value={multiProjectEmployees.length} />
          </div>

          {employeePreview.length === 0 ? (
            <EmptySection message="No employee allocations are available." />
          ) : (
            <div className="company-overview-allocation-list">
              {employeePreview.map((employee) => (
                <article className="company-overview-allocation-row" key={employee.id}>
                  <span className="company-overview-person-mark" aria-hidden="true">
                    {getInitials(employee.name)}
                  </span>
                  <div className="company-overview-allocation-person">
                    <strong>{employee.name || 'Unnamed employee'}</strong>
                    <span>{employee.designation || 'Role not recorded'}</span>
                  </div>
                  <div className="company-overview-allocation-projects">
                    <span>{projectNames(employee.projects)}</span>
                    <small>{toNumber(employee.projectCount)} {pluralize(toNumber(employee.projectCount), 'project')}</small>
                  </div>
                  <strong className="company-overview-bandwidth">
                    {toNumber(employee.assignedBandwidth)}
                    <small>assigned bandwidth</small>
                  </strong>
                </article>
              ))}
            </div>
          )}

          {employees.length > 0 && (
            <div className="company-overview-allocation-pagination">
              <span>
                Showing {employeeStartIndex + 1}-{Math.min(employeeStartIndex + EMPLOYEES_PER_PAGE, employees.length)} of {employees.length} employees
              </span>
              {employeePageCount > 1 && (
                <div className="company-overview-pagination-controls" aria-label="Employee allocation pages">
                  <button
                    type="button"
                    onClick={() => setEmployeePage(currentEmployeePage - 1)}
                    disabled={currentEmployeePage === 1}
                    aria-label="Previous employee page"
                  >
                    <ChevronLeft size={15} aria-hidden="true" />
                  </button>
                  <span className="company-overview-pagination-status" aria-live="polite">
                    Page {currentEmployeePage} of {employeePageCount}
                  </span>
                  <button
                    type="button"
                    onClick={() => setEmployeePage(currentEmployeePage + 1)}
                    disabled={currentEmployeePage === employeePageCount}
                    aria-label="Next employee page"
                  >
                    <ChevronRight size={15} aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>
          )}

          <div className="company-overview-multi-project-note">
            <BriefcaseBusiness size={17} strokeWidth={1.8} aria-hidden="true" />
            <span>
              {multiProjectEmployees.length > 0
                ? `${multiProjectEmployees.length} ${pluralize(multiProjectEmployees.length, 'employee')} currently ${multiProjectEmployees.length === 1 ? 'is' : 'are'} assigned to multiple projects.`
                : 'No employees are currently assigned to multiple projects.'}
            </span>
          </div>
        </section>

        <section className="company-overview-section company-overview-sprint-section" aria-labelledby="sprints-heading">
          <SectionHeader
            eyebrow="Sprint analytics"
            title="Delivery snapshot"
            description="Counts reflect recorded sprint status and task totals."
          />

          <div className="company-overview-sprint-stats">
            <SummaryStat label="Total sprints" value={toNumber(sprints.total)} />
            <SummaryStat label="Completed" value={toNumber(statusCounts.completed)} />
            <SummaryStat label="In progress" value={toNumber(statusCounts.inProgress)} />
            <SummaryStat label="Upcoming" value={toNumber(statusCounts.upcoming)} />
          </div>

          <div className="company-overview-task-card">
            <div className="company-overview-task-heading">
              <span className="company-overview-task-icon" aria-hidden="true">
                <ClipboardList size={18} strokeWidth={1.8} />
              </span>
              <div>
                <span>Recorded task completion</span>
                <strong>{completedTasks} of {totalTasks} tasks</strong>
              </div>
              <b>{taskCompletionPercent}%</b>
            </div>
            <div
              className="company-overview-task-progress"
              role="progressbar"
              aria-label="Recorded task completion"
              aria-valuemin="0"
              aria-valuemax="100"
              aria-valuenow={taskCompletionPercent}
            >
              <span style={{ width: `${Math.min(100, taskCompletionPercent)}%` }} />
            </div>
          </div>
        </section>
      </div>

      <section className="company-overview-section company-overview-activity-section" aria-labelledby="activity-heading">
        <SectionHeader
          eyebrow="Recent activity"
          title="Latest recorded updates"
          description="Activity entries are shown in recorded chronological order."
        />

        {recentActivities.length === 0 ? (
          <EmptySection message="No recent activities have been recorded." />
        ) : (
          <div className="company-overview-activity-list">
            {recentActivities.map((activity) => (
              <article className="company-overview-activity-row" key={activity.id}>
                <span className="company-overview-activity-icon" aria-hidden="true">
                  <Clock3 size={17} strokeWidth={1.8} />
                </span>
                <div>
                  <strong>{activity.description || 'Activity recorded'}</strong>
                  <span>{activity.project?.name || 'No project associated'}</span>
                </div>
                <time dateTime={activity.activityTime || undefined}>
                  {formatTimestamp(activity.activityTime)}
                </time>
              </article>
            ))}
          </div>
        )}
      </section>
    </section>
  )
}

function OverviewHeader() {
  return (
    <header className="company-overview-header">
      <div>
        <p className="company-overview-eyebrow">Company overview</p>
        <h1>Good to see you, Admin!</h1>
        <p>An overview of your projects, people and delivery performance.</p>
      </div>
    </header>
  )
}

function SectionHeader({ eyebrow, title, description, action }) {
  return (
    <header className="company-overview-section-header">
      <div>
        <p>{eyebrow}</p>
        <h2>{title}</h2>
        <span>{description}</span>
      </div>
      {action}
    </header>
  )
}

function SummaryStat({ label, value }) {
  return (
    <div className="company-overview-summary-stat">
      <strong>{value}</strong>
      <span>{label}</span>
    </div>
  )
}

function DashboardMessage({ message, error, onRetry }) {
  return (
    <div className={`company-overview-message ${error ? 'company-overview-message-error' : ''}`} role={error ? 'alert' : 'status'}>
      {error ? <h2>Unable to load company overview</h2> : <h2>{message}</h2>}
      {error && <p>{error}</p>}
      {onRetry && (
        <button type="button" onClick={onRetry}>
          <RefreshCw size={15} aria-hidden="true" />
          Try again
        </button>
      )}
    </div>
  )
}

function EmptySection({ message }) {
  return <div className="company-overview-empty-section">{message}</div>
}

function toNumber(value) {
  const numericValue = Number(value)
  return Number.isFinite(numericValue) ? numericValue : 0
}

function pluralize(value, word) {
  return value === 1 ? word : `${word}s`
}

function getInitials(name) {
  const initials = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase()

  return initials || '?'
}

function projectNames(projects) {
  if (!Array.isArray(projects) || projects.length === 0) {
    return 'No project assigned'
  }

  return projects
    .map((project) => project?.name)
    .filter(Boolean)
    .join(', ') || 'No project assigned'
}

function compareEmployees(left, right) {
  const bandwidthDifference = toNumber(right.assignedBandwidth) - toNumber(left.assignedBandwidth)

  if (bandwidthDifference !== 0) {
    return bandwidthDifference
  }

  return String(left.name || '').localeCompare(String(right.name || ''))
}

function compareActivities(left, right) {
  const timeDifference = String(right.activityTime || '').localeCompare(String(left.activityTime || ''))

  if (timeDifference !== 0) {
    return timeDifference
  }

  return toNumber(right.id) - toNumber(left.id)
}

function formatTimestamp(value) {
  if (!value) {
    return 'Time not recorded'
  }

  const date = new Date(String(value).replace(' ', 'T'))

  if (Number.isNaN(date.getTime())) {
    return value
  }

  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date)
}

export default CompanyOverview
