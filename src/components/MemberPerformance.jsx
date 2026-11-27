import {
  ArrowLeft,
  BriefcaseBusiness,
  ChevronRight,
  ShieldCheck,
  Sparkles,
  UsersRound,
} from 'lucide-react'
import { useState } from 'react'
import ExportActions from './ExportActions'
import { exportFileName, exportPdfReport, exportWorkbook } from '../utils/exportData'
import { performanceDirection as getPerformanceDirection, ratingStatus } from '../utils/statusStyles'
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'

const performanceHeaders = [
  { key: 'sprintNumber', label: 'Sprint', width: 12 },
  { key: 'startDate', label: 'Start date', width: 15 },
  { key: 'deploymentDate', label: 'End date', width: 15 },
  { key: 'sprintStatus', label: 'Sprint status', width: 16 },
  { key: 'tasks', label: 'Tasks completed', width: 18 },
  { key: 'qaBugs', label: 'QA bugs', width: 12 },
  { key: 'clientBugs', label: 'Client bugs', width: 14 },
  { key: 'qaRating', label: 'QA rating (/5)', width: 16 },
  { key: 'teamLeadRating', label: 'Team lead rating (/5)', width: 20 },
  { key: 'projectManagerRating', label: 'Manager rating (/5)', width: 19 },
  { key: 'overallRating', label: 'Overall rating (/5)', width: 19 },
  { key: 'remarks', label: 'Remarks', width: 42 },
]

const clampRating = (rating) => Math.min(5, Math.max(0, Number.parseFloat(rating) || 0))

function RatingRing({ rating }) {
  const normalizedRating = clampRating(rating)
  const circumference = 251.2
  const progress = (normalizedRating / 5) * circumference

  return (
    <div className="overall-rating-ring" aria-label={`Overall performance rating ${normalizedRating.toFixed(2)} out of 5`}>
      <svg viewBox="0 0 100 100" role="img" aria-hidden="true">
        <circle className="rating-ring-track" cx="50" cy="50" r="40" />
        <circle
          className="rating-ring-progress"
          cx="50"
          cy="50"
          r="40"
          strokeDasharray={`${progress} ${circumference}`}
        />
      </svg>
      <div className="overall-rating-value">
        <strong>{normalizedRating.toFixed(2)}</strong>
        <span>/ 5</span>
      </div>
    </div>
  )
}

function MemberPerformance({
  member,
  metrics = [],
  performanceHistory = [],
  projectName = 'Project',
  onBack = () => {},
}) {
  const [exportError, setExportError] = useState('')
  const [isExporting, setIsExporting] = useState(false)
  if (!member) return <p>Member details are not available.</p>

  const techStack = (Array.isArray(member.techStack) ? member.techStack : (member.techStack || '').split(','))
    .map((technology) => technology.trim())
    .filter(Boolean)
  const bandwidth = Math.min(100, Math.max(0, Number(member.bandwidth) || 0))
  const ratingFor = (title) => clampRating(metrics.find((metric) => metric.title === title)?.value)
  const overallRating = ratingFor('Overall Rating')
  const latestSprint = performanceHistory[0]
  const historyChronological = [...performanceHistory].sort((a, b) => Number(a.sprintNumber) - Number(b.sprintNumber))
  const chartData = historyChronological.map((record) => ({
    sprint: `Sprint ${record.sprintNumber}`,
    rating: clampRating(record.overallRating),
  }))
  const evaluatorRatings = [
    { title: 'QA Rating', value: ratingFor('QA Rating'), icon: ShieldCheck },
    { title: 'Team Lead Rating', value: ratingFor('Team Lead Rating'), icon: UsersRound },
    { title: 'Project Manager Rating', value: ratingFor('Project Manager Rating'), icon: BriefcaseBusiness },
  ]
  const exportRows = performanceHistory.map((record) => ({
    ...record,
    tasks: `${record.tasksCompleted} / ${record.totalTasks}`,
  }))
  const latestRating = latestSprint ? clampRating(latestSprint.overallRating) : null
  const latestRatingStatus = ratingStatus(latestRating)
  const performanceDirection = getPerformanceDirection(historyChronological)
  const handleExport = async (format) => {
    if (isExporting) return
    try {
      setExportError('')
      setIsExporting(true)
      const employeeInfo = [
        { field: 'Employee name', value: member.name },
        { field: 'Designation', value: member.designation },
        { field: 'Email', value: member.email },
        { field: 'Technology stack', value: techStack.join(', ') },
        { field: 'Resource bandwidth', value: `${bandwidth}%` },
        { field: 'Project', value: projectName },
        { field: 'Performance direction', value: performanceDirection.label },
        { field: 'Export generated', value: new Date().toLocaleString('en-IN') },
      ]
      const employeeOverviewRows = [
        ...employeeInfo,
        ...metrics.map((metric) => ({ field: metric.title, value: metric.value })),
      ]
      const snapshotRows = [
        { metric: 'Overall performance rating', value: overallRating },
        ...evaluatorRatings.map(({ title, value }) => ({ metric: title, value })),
        { metric: 'Recorded sprints', value: performanceHistory.length },
      ]
      const evaluationRows = [
        ...snapshotRows,
        { metric: 'Performance Direction', value: performanceDirection.label },
      ]
      const summaryDetails = [
        { metric: 'Latest sprint rating', value: latestSprint ? clampRating(latestSprint.overallRating) : null },
        { metric: 'Resource bandwidth (%)', value: bandwidth },
        { metric: 'Performance direction', value: performanceDirection.label },
      ]
      const ratingChart = {
        title: 'Evaluation rating comparison',
        max: 5,
        labels: snapshotRows.slice(0, 4).map((row) => row.metric.replace(' Rating', '')),
        series: [{ label: 'Average rating (/5)', color: [230, 111, 41], values: snapshotRows.slice(0, 4).map((row) => row.value) }],
      }
      const trendChart = {
        title: 'Historical performance direction',
        type: 'line',
        max: 5,
        labels: chartData.map((row) => row.sprint.replace('Sprint ', 'S')),
        series: [{ label: 'Overall rating (/5)', color: [230, 111, 41], values: chartData.map((row) => row.rating) }],
      }
      const employeeHeaders = [{ key: 'field', label: 'Field', width: 26 }, { key: 'value', label: 'Value', width: 45 }]
      const summaryHeaders = [{ key: 'metric', label: 'Performance indicator', width: 30 }, { key: 'value', label: 'Value', width: 22 }]
      if (format === 'pdf') {
        exportPdfReport({
          fileName: exportFileName(['ProjectHub', member.name, 'Performance'], 'pdf'),
          title: `${member.name} performance profile`,
          subtitle: `${projectName} — recorded sprint-wise performance only.`,
          sections: [
            { heading: 'Employee Overview', headers: employeeHeaders, rows: employeeOverviewRows },
            { heading: 'Evaluation Snapshot', chart: ratingChart, headers: summaryHeaders, rows: evaluationRows },
            { heading: 'Performance Direction', highlight: performanceDirection.label, headers: summaryHeaders, rows: summaryDetails },
            { heading: 'Performance Analytics', chart: trendChart },
            { heading: 'Complete sprint-wise performance history', headers: performanceHeaders, rows: exportRows },
          ],
        })
      } else {
        await exportWorkbook({
          fileName: exportFileName(['ProjectHub', member.name, 'Performance'], 'xlsx'),
          sheets: [
            { name: 'Employee Overview', title: `${member.name} performance overview`, headers: employeeHeaders, rows: employeeOverviewRows },
            { name: 'Evaluation Snapshot', title: 'Evaluation Snapshot — Performance Direction', headers: summaryHeaders, rows: evaluationRows, highlightRows: [{ key: 'metric', value: 'Performance Direction', color: 'FFFFE1C7' }] },
            { name: 'Sprint-wise Performance', headers: performanceHeaders, rows: exportRows },
            {
              name: 'Performance Analytics',
              headers: [{ key: 'sprint', label: 'Sprint', width: 14 }, { key: 'rating', label: 'Overall rating (/5)', width: 22 }],
              rows: chartData,
              charts: [trendChart, ratingChart],
            },
          ],
        })
      }
    } catch (error) {
      console.error('Performance export failed:', error)
      setExportError(error.message || 'Unable to create the performance export.')
    } finally {
      setIsExporting(false)
    }
  }
  const formatDate = (date) => {
    if (!date) return '—'
    const parsedDate = new Date(`${date}T00:00:00`)
    return Number.isNaN(parsedDate.getTime()) ? date : parsedDate.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
  }
  return (
    <div className="member-performance-page">
      <div className="project-breadcrumb member-performance-breadcrumb">
        <button className="performance-breadcrumb-button" onClick={onBack}>Projects</button>
        <ChevronRight size={13} />
        <button className="performance-breadcrumb-button" onClick={onBack}>{projectName}</button>
        <ChevronRight size={13} />
        <strong>{member.name}</strong>
      </div>

      <header className="member-performance-header">
        <div>
          <button className="performance-back-button" onClick={onBack}><ArrowLeft size={15} /> Back to Project</button>
          <h1>Executive Performance Profile</h1>
          <p>A focused view of individual performance, progress, and sprint delivery.</p>
        </div>
        <ExportActions onExport={handleExport} disabled={isExporting} isExporting={isExporting} />
      </header>
      {exportError ? <p className="export-error" role="alert">{exportError}</p> : null}

      <section className="member-profile-card executive-profile-card">
        <div className="member-profile-main">
          <div className="member-profile-avatar">{member.name?.charAt(0)?.toUpperCase() || 'M'}</div>
          <div className="member-profile-details">
            <span className="member-profile-label">Team member</span>
            <h2>{member.name}</h2>
            <p>{member.designation || 'Designation not available'}</p>
            {member.email && <span className="member-email">{member.email}</span>}
            <div className="member-tech-list">
              {techStack.length ? techStack.map((technology) => <span className="member-tech-tag" key={technology}>{technology}</span>) : <span className="member-no-data">No technology information available.</span>}
            </div>
          </div>
        </div>

        <div className="member-bandwidth-card">
          <div className="member-bandwidth-heading"><span>Resource Bandwidth</span><strong>{bandwidth}%</strong></div>
          <div className="member-bandwidth-track"><div className="member-bandwidth-fill" style={{ width: `${bandwidth}%` }} /></div>
          <span className="member-bandwidth-caption">Current project allocation</span>
        </div>

        <div className="overall-rating-panel">
          <RatingRing rating={overallRating} />
          <div><span>Overall Performance</span><strong>Performance rating</strong></div>
        </div>
      </section>

      <section className="member-kpi-section">
        <div className="member-section-title">
          <div><h2>Evaluation Snapshot</h2><p>Average ratings across all recorded sprints</p></div>
          <span className="section-count">{performanceHistory.length} Sprints</span>
        </div>
        <div className="member-performance-metrics">
          {evaluatorRatings.map(({ title, value, icon: Icon }) => (
            <article className="member-performance-metric" key={title}>
              <span className="performance-kpi-icon"><Icon size={19} /></span>
              <div><span className="member-performance-metric-label">{title}</span><h3>{value.toFixed(2)} <small>/ 5</small></h3></div>
              <div className="mini-rating-bar"><span style={{ width: `${value * 20}%` }} /></div>
            </article>
          ))}
        </div>
      </section>

      <section className={`member-latest-sprint is-${latestRatingStatus.key}`} aria-label="Latest sprint performance">
        <div className="member-section-title">
          <div><h2>Latest Sprint Performance</h2><p>Most recent sprint rating; separate from the overall project rating above.</p></div>
          <span className={`latest-sprint-badge is-${latestRatingStatus.key}`}>{latestRatingStatus.label}</span>
        </div>
        <div className="latest-sprint-content">
          <div className="latest-sprint-rating">
            <span>Latest overall rating</span>
            <h3 className={`rating-indicator is-${latestRatingStatus.key}`}>{latestRating === null ? '—' : latestRating.toFixed(2)} <small>/ 5</small></h3>
            <small>{latestRatingStatus.label}</small>
          </div>
          <div className="latest-sprint-stat"><span>Sprint</span><strong>{latestSprint ? `Sprint ${latestSprint.sprintNumber}` : 'Not recorded'}</strong></div>
          <div className="latest-sprint-stat"><span>Tasks</span><strong>{latestSprint ? `${latestSprint.tasksCompleted} / ${latestSprint.totalTasks}` : '—'}</strong></div>
          <div className="latest-sprint-stat"><span>Overall project rating</span><strong>{overallRating.toFixed(2)} / 5</strong></div>
        </div>
        {latestSprint ? <div className="latest-sprint-remarks"><span>Latest remarks</span><p>{latestSprint.remarks || 'No remarks recorded.'}</p></div> : null}
      </section>

      <section className="member-performance-insights">
        <article className="member-performance-trend">
          <div className="member-section-title">
            <div><h2>Performance Trend</h2><p>Sprint-wise overall performance rating</p></div>
            <span className="trend-legend"><i /> Overall rating</span>
          </div>
          <div className="performance-chart">
            {chartData.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 12, right: 12, left: -24, bottom: 0 }}>
                  <CartesianGrid stroke="var(--border)" strokeDasharray="3 5" vertical={false} />
                  <XAxis dataKey="sprint" tickLine={false} axisLine={false} tick={{ fill: 'var(--muted)', fontSize: 11 }} />
                  <YAxis domain={[0, 5]} ticks={[0, 1, 2, 3, 4, 5]} tickLine={false} axisLine={false} tick={{ fill: 'var(--muted)', fontSize: 11 }} />
                  <Tooltip contentStyle={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: '8px', boxShadow: 'var(--shadow)' }} labelStyle={{ color: 'var(--text)', fontWeight: 700 }} itemStyle={{ color: 'var(--accent-strong)' }} formatter={(value) => [`${Number(value).toFixed(2)} / 5`, 'Overall rating']} />
                  <Bar dataKey="rating" maxBarSize={46} radius={[6, 6, 0, 0]} fill="var(--accent)" activeBar={{ fill: 'var(--accent-strong)' }} />
                </BarChart>
              </ResponsiveContainer>
            ) : <div className="chart-empty-state">No performance ratings recorded yet.</div>}
          </div>
        </article>

        <aside className="performance-summary-card">
          <div className="member-section-title"><div><h2>Performance Summary</h2><p>Current project position</p></div><Sparkles size={19} /></div>
          <div className="summary-stat"><span>Latest sprint</span><strong className={`rating-indicator is-${latestRatingStatus.key}`}>{latestSprint ? `${latestRating.toFixed(2)} / 5 · ${latestRatingStatus.label}` : '—'}</strong></div>
          <div className="summary-stat"><span>Resource bandwidth</span><strong>{bandwidth}%</strong><div className="member-bandwidth-track"><div className="member-bandwidth-fill" style={{ width: `${bandwidth}%` }} /></div></div>
          <div className="summary-stat"><span>Performance direction</span><strong className={`performance-direction is-${performanceDirection.key}`}>{performanceDirection.label}</strong></div>
        </aside>
      </section>

      <section className="sprint-timeline-section">
        <div className="member-section-title"><div><h2>Sprint Performance Timeline</h2><p>Delivery and evaluation record in chronological order</p></div></div>
        <div className="sprint-timeline-list">
          {historyChronological.map((record, index) => {
            const isLatest = index === historyChronological.length - 1
            return (
              <article className={`sprint-timeline-card ${isLatest ? 'latest-timeline-card' : ''}`} key={record.id}>
                <div className="timeline-card-header"><span>Sprint {record.sprintNumber}</span>{isLatest && <em>Latest</em>}</div>
                <strong className={`timeline-rating rating-indicator is-${ratingStatus(record.overallRating).key}`}>{clampRating(record.overallRating).toFixed(2)} <small>/ 5</small></strong>
                <span className="timeline-date">{formatDate(record.deploymentDate)}</span>
                <div className="timeline-stats"><span>{record.tasksCompleted}/{record.totalTasks} tasks</span><span>{record.qaBugs} QA bugs</span><span>{record.clientBugs} client bugs</span></div>
                <p>{record.remarks || 'No remarks recorded.'}</p>
              </article>
            )
          })}
          {!historyChronological.length && <div className="timeline-empty-state">No sprint history available.</div>}
        </div>
      </section>

      <section className="performance-history-section">
        <div className="section-heading"><div><h2>Detailed Performance History</h2><p>Individual sprint-wise performance and evaluation records</p></div><span className="section-count">{performanceHistory.length} Records</span></div>
        <div className="table-wrapper"><table className="project-data-table member-history-table"><thead><tr><th>Sprint</th><th>Deployment Date</th><th>Tasks Completed</th><th>QA Bugs</th><th>Client Bugs</th><th>QA Rating</th><th>Team Lead</th><th>Manager</th><th>Overall Rating</th><th>Remarks</th></tr></thead><tbody>
          {performanceHistory.length ? performanceHistory.map((record, index) => <tr key={record.id} className={index === 0 ? 'latest-performance-row' : ''}><td className="history-sprint-number">Sprint {record.sprintNumber}{index === 0 && <span className="history-latest-label">Latest</span>}</td><td>{formatDate(record.deploymentDate)}</td><td>{record.tasksCompleted} / {record.totalTasks}</td><td>{record.qaBugs}</td><td>{record.clientBugs}</td><td>{record.qaRating}</td><td>{record.teamLeadRating}</td><td>{record.projectManagerRating}</td><td className={`member-rating rating-indicator is-${ratingStatus(record.overallRating).key}`}>{clampRating(record.overallRating).toFixed(2)} / 5{index === 0 ? ` · ${ratingStatus(record.overallRating).label}` : ''}</td><td>{record.remarks || '—'}</td></tr>) : <tr><td colSpan="10" className="empty-table-message">No performance records available.</td></tr>}
        </tbody></table></div>
      </section>
    </div>
  )
}

export default MemberPerformance
