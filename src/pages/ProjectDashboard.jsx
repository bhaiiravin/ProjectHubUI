
import { useCallback, useEffect, useRef, useState } from 'react'

import MetricCard from '../components/MetricCard'
import TeamMembers from '../components/TeamMembers'
import SprintDetails from '../components/SprintDetails'
import MemberPerformance from '../components/MemberPerformance'
import ExportActions from '../components/ExportActions'
import useAutoRefreshTick from '../hooks/useAutoRefreshTick'
import { exportFileName, exportPdfReport, exportProjectConsolidatedWorkbook } from '../utils/exportData'
import { API_BASE_URL } from '../config/api'

const metricHeaders = [
  { key: 'label', label: 'Metric', width: 28 },
  { key: 'value', label: 'Value', width: 20 },
]
const sprintHeaders = [
  { key: 'sprintNumber', label: 'Sprint', width: 12 },
  { key: 'startDate', label: 'Start date', width: 15 },
  { key: 'endDate', label: 'End date', width: 15 },
  { key: 'tasksCompleted', label: 'Tasks completed', width: 18 },
  { key: 'totalTasks', label: 'Total tasks', width: 15 },
  { key: 'pendingTasks', label: 'Pending tasks', width: 15 },
  { key: 'qaBugs', label: 'QA bugs', width: 12 },
  { key: 'clientBugs', label: 'Client bugs', width: 14 },
  { key: 'averageRating', label: 'Team average rating (/5)', width: 22 },
  { key: 'completionRate', label: 'Completion rate', width: 17 },
  { key: 'status', label: 'Status', width: 16 },
]
function ProjectDashboard({ projectId, initialMemberId = null, onBackToProjects = () => {} }) {
  const [dashboardData, setDashboardData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [dashboardRetry, setDashboardRetry] = useState(0)
  const [exportError, setExportError] = useState('')
  const [isExporting, setIsExporting] = useState(false)

  // Member performance navigation
  const [selectedMember, setSelectedMember] = useState(null)
  const [performanceData, setPerformanceData] = useState(null)
  const [memberLoading, setMemberLoading] = useState(false)
  const [memberError, setMemberError] = useState('')
  const autoRefreshTick = useAutoRefreshTick()
  const loadedProjectIdRef = useRef(projectId)

  const openMemberPerformance = useCallback(async (member) => {
    try {
      setSelectedMember(member)
      setPerformanceData(null)
      setMemberError('')
      setMemberLoading(true)

      const response = await fetch(
        `${API_BASE_URL}/projects/${projectId}/members/${member.id}/performance`
      )

      const result = await response.json()

      if (!response.ok || !result.success) {
        throw new Error(
          result.message || 'Unable to load member performance'
        )
      }

      setPerformanceData(result)
    } catch (err) {
      setMemberError(
        err.message || 'Unable to load member performance'
      )
    } finally {
      setMemberLoading(false)
    }
  }, [projectId])

  // Fetch the selected project dashboard
  useEffect(() => {
    const controller = new AbortController()
    const projectChanged = loadedProjectIdRef.current !== projectId
    loadedProjectIdRef.current = projectId

    const fetchDashboard = async () => {
      try {
        setLoading(true)
        setError('')
        if (projectChanged) {
          setDashboardData(null)
          setSelectedMember(null)
          setPerformanceData(null)
          setMemberError('')
        }

        const response = await fetch(
          `${API_BASE_URL}/projects/${projectId}/dashboard`,
          { signal: controller.signal }
        )

        const result = await response.json()

        if (!response.ok || !result.success) {
          throw new Error(result.message || 'Unable to load dashboard')
        }

        setDashboardData(result)

        const initialMember = result.teamMembers.find(
          (member) => member.id === Number(initialMemberId)
        )

        if (initialMember) await openMemberPerformance(initialMember)
      } catch (err) {
        if (err.name !== 'AbortError') {
          setError(err.message || 'Something went wrong')
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false)
        }
      }
    }

    fetchDashboard()

    return () => controller.abort()
  }, [projectId, dashboardRetry, initialMemberId, openMemberPerformance, autoRefreshTick])

  useEffect(() => {
    if (autoRefreshTick === 0 || !selectedMember) return
    const refresh = window.setTimeout(() => {
      void openMemberPerformance(selectedMember)
    }, 0)

    return () => window.clearTimeout(refresh)
  }, [autoRefreshTick, openMemberPerformance, selectedMember])

  // Open individual member performance
  const handleViewMember = (member) => openMemberPerformance(member)

  // Return to project dashboard
  const handleBackToProject = () => {
    setSelectedMember(null)
    setPerformanceData(null)
    setMemberError('')
  }

  // Open Microsoft Forms sprint submission form in a new tab
  const handleAddSprint = () => {
    const formsUrl = import.meta.env.VITE_MS_FORMS_URL
    if (formsUrl && formsUrl.trim()) {
      window.open(formsUrl.trim(), '_blank', 'noopener,noreferrer')
    } else {
      alert('Microsoft Forms submission URL is not configured. Please set VITE_MS_FORMS_URL in your environment.')
    }
  }

  const handleProjectExport = async (format) => {
    if (!dashboardData || isExporting) return
    try {
      setExportError('')
      setIsExporting(true)
      const { project, metricCards, sprintDetails } = dashboardData
      const [analyticsResponse, reportsResponse] = await Promise.all([
        fetch(`${API_BASE_URL}/projects/${projectId}/analytics?sprintRange=all`),
        fetch(`${API_BASE_URL}/projects/reports?projectId=${projectId}`),
      ])
      const [analytics, reportsData] = await Promise.all([
        analyticsResponse.json(),
        reportsResponse.json(),
      ])
      if (!analyticsResponse.ok || !analytics.success) {
        throw new Error(analytics.message || 'Unable to load complete project analytics for export.')
      }
      if (!reportsResponse.ok || !reportsData.success) {
        throw new Error(reportsData.message || 'Unable to load sprint reports for export.')
      }
      const sprintReports = (reportsData.reports || [])
        .filter((report) => Number(report.projectId) === Number(projectId))
        .sort((left, right) => Number(left.sprintNumber) - Number(right.sprintNumber))
      const metrics = metricCards.map(({ label, value }) => ({ label, value }))
      const chronologicalSprints = [...sprintDetails].sort((left, right) => left.sprintNumber - right.sprintNumber)
      const exportedSprints = chronologicalSprints.map((sprint) => {
        const total = Number(sprint.totalTasks) || 0
        const completed = Number(sprint.tasksCompleted) || 0
        return {
          ...sprint,
          pendingTasks: Math.max(0, total - completed),
          completionRate: total > 0 ? `${((completed / total) * 100).toFixed(1)}%` : '0.0%',
        }
      })
      const projectInfo = [
        { label: 'Project name', value: project.name },
        { label: 'Category', value: project.category },
        { label: 'Project manager', value: project.manager },
        { label: 'Export generated', value: new Date().toLocaleString('en-IN') },
      ]
      const recordedTeamRatings = analytics.teamPerformance || []
      const teamAnalyticsRows = [
        ['Overall Team Rating', 'overallRating'],
        ['QA Rating', 'qaRating'],
        ['Team Lead Rating', 'teamLeadRating'],
        ['Project Manager Rating', 'projectManagerRating'],
      ].map(([label, key]) => {
        const values = recordedTeamRatings.map((member) => Number(member[key])).filter(Number.isFinite)
        const value = values.length ? (values.reduce((total, rating) => total + rating, 0) / values.length).toFixed(2) : 'Not recorded'
        return { label, value: value === 'Not recorded' ? value : `${value} / 5` }
      })
      const teamRatingValues = teamAnalyticsRows.map((entry) => {
        const parsed = parseFloat(entry.value)
        return Number.isFinite(parsed) ? parsed : 0
      })
      const teamAnalyticsChart = teamRatingValues.some((val) => val > 0) ? {
        title: 'Team analytics KPIs (/5)',
        axisLabel: 'Aggregated team-level rating out of 5',
        max: 5,
        labels: ['Overall Team', 'QA Rating', 'Team Lead', 'PM Rating'],
        series: [{ label: 'Team rating (/5)', color: [230, 111, 41], values: teamRatingValues }],
      } : null
      const totalTasksCount = chronologicalSprints.reduce((sum, sprint) => sum + (Number(sprint.totalTasks) || 0), 0)
      const totalCompletedCount = chronologicalSprints.reduce((sum, sprint) => sum + (Number(sprint.tasksCompleted) || 0), 0)
      const totalPendingCount = Math.max(0, totalTasksCount - totalCompletedCount)
      const totalQaBugsCount = chronologicalSprints.reduce((sum, sprint) => sum + (Number(sprint.qaBugs) || 0), 0)
      const totalClientBugsCount = chronologicalSprints.reduce((sum, sprint) => sum + (Number(sprint.clientBugs) || 0), 0)
      const projectKpiChart = chronologicalSprints.length ? {
        title: 'Project KPI overview (cumulative counts)',
        axisLabel: 'Total tasks and reported bugs across recorded sprints',
        labels: ['Tasks Completed', 'Pending Tasks', 'QA Bugs', 'Client Bugs'],
        series: [{
          label: 'Recorded total',
          color: [37, 99, 235],
          values: [totalCompletedCount, totalPendingCount, totalQaBugsCount, totalClientBugsCount],
        }],
      } : null
      const deliveryChart = {
        labels: chronologicalSprints.map((sprint) => `S${sprint.sprintNumber}`),
        series: [
          { label: 'Tasks completed', color: [230, 111, 41], values: chronologicalSprints.map((sprint) => sprint.tasksCompleted) },
          { label: 'Total tasks', color: [57, 117, 167], values: chronologicalSprints.map((sprint) => sprint.totalTasks) },
        ],
      }
      const qualityChart = {
        title: 'Sprint quality trend',
        labels: chronologicalSprints.map((sprint) => `S${sprint.sprintNumber}`),
        series: [
          { label: 'QA bugs', color: [208, 92, 117], values: chronologicalSprints.map((sprint) => sprint.qaBugs) },
          { label: 'Client bugs', color: [142, 91, 194], values: chronologicalSprints.map((sprint) => sprint.clientBugs) },
        ],
      }
      const completionChart = {
        title: 'Sprint task completion rate',
        type: 'line',
        max: 100,
        axisLabel: 'Completed tasks as a percentage of planned tasks',
        labels: chronologicalSprints.map((sprint) => `S${sprint.sprintNumber}`),
        series: [{
          label: 'Completion rate (%)', color: [230, 111, 41],
          values: chronologicalSprints.map((sprint) => sprint.totalTasks ? Number((sprint.tasksCompleted / sprint.totalTasks * 100).toFixed(1)) : 0),
        }],
      }
      deliveryChart.title = 'Sprint delivery trend'
      const common = {
        title: `${project.name} project report`,
        subtitle: `Category: ${project.category} · Manager: ${project.manager} · Generated ${new Date().toLocaleString('en-IN')}`,
        orientation: 'landscape',
        sections: [
          { heading: '1. Team Analytics', headers: metricHeaders, rows: teamAnalyticsRows, ...(teamAnalyticsChart ? { chart: teamAnalyticsChart } : {}) },
          { heading: '2. Project KPIs', headers: metricHeaders, rows: metrics, ...(projectKpiChart ? { chart: projectKpiChart } : {}) },
          { heading: '3. Sprint Details', headers: sprintHeaders, rows: exportedSprints },
          { heading: '4. Project Analytics — Sprint Delivery Trend', chart: deliveryChart },
          { heading: '4. Project Analytics — Sprint Quality Trend', chart: qualityChart },
          { heading: '4. Project Analytics — Task Completion Rate', chart: completionChart },
          { heading: '5. Sprint Report Details', reports: sprintReports },
        ],
      }
      if (format === 'pdf') {
        await exportPdfReport({ ...common, fileName: exportFileName(['ProjectHub', project.name, 'Report'], 'pdf') })
      } else {
        await exportProjectConsolidatedWorkbook({
          fileName: exportFileName(['ProjectHub', project.name, 'Report'], 'xlsx'),
          project,
          projectInfo,
          teamAnalyticsRows,
          projectMetrics: metrics,
          sprints: chronologicalSprints,
          sprintReports,
          charts: [
            ...(teamAnalyticsChart ? [teamAnalyticsChart] : []),
            ...(projectKpiChart ? [projectKpiChart] : []),
            deliveryChart,
            qualityChart,
            completionChart,
          ],
          analyticsCharts: [deliveryChart, qualityChart, completionChart],
          teamChart: teamAnalyticsChart,
          kpiChart: projectKpiChart,
        })
      }
    } catch (exportFailure) {
      setExportError(exportFailure.message || 'Unable to create the project export.')
    } finally {
      setIsExporting(false)
    }
  }

  // Loading dashboard
  if (loading) {
    return (
      <div className="dashboard-message">
        Loading project dashboard...
      </div>
    )
  }

  // Dashboard error
  if (error) {
    return (
      <div className="dashboard-message error-message">
        <h2>Unable to load dashboard</h2>
        <p>{error}</p>
        <button onClick={() => setDashboardRetry((count) => count + 1)}>
          Try Again
        </button>
      </div>
    )
  }

  if (!dashboardData) {
    return null
  }

  // Show individual member performance screen
  if (selectedMember) {
    if (memberLoading) {
      return (
        <div className="dashboard-message">
          Loading {selectedMember.name}'s performance...
        </div>
      )
    }

    if (memberError) {
      return (
        <div className="dashboard-message error-message">
          <h2>Unable to load member performance</h2>
          <p>{memberError}</p>
          <button onClick={handleBackToProject}>
            Back to Project
          </button>
        </div>
      )
    }

    if (performanceData) {
      return (
        <MemberPerformance
          member={performanceData.member}
          metrics={performanceData.metrics}
          performanceHistory={performanceData.performanceHistory}
          projectName={dashboardData.project.name}
          onBack={handleBackToProject}
        />
      )
    }
  }

  const {
    project,
    metricCards,
    teamMembers,
    sprintDetails,
  } = dashboardData

  return (
    <div className="project-dashboard">

      {/* Project Header */}
      <div className="project-dashboard-header">
        <div>
          <div className="project-breadcrumb">
            Projects <span>›</span> {project.name}
          </div>

          <h1>{project.name}</h1>

          <p>
            {project.category} | Project Manager: {project.manager}
          </p>
        </div>

        <div className="dashboard-actions">
          <button
            className="dashboard-export-button"
            onClick={onBackToProjects}
          >
            Back to Projects
          </button>

          <button
            className="dashboard-add-button"
            onClick={handleAddSprint}
          >
            + Add
          </button>

          <ExportActions onExport={handleProjectExport} disabled={isExporting} isExporting={isExporting} />
        </div>
      </div>

      {exportError ? <p className="export-error" role="alert">{exportError}</p> : null}

      {/* Project Metrics */}
      <section className="dashboard-metrics-grid">
        {metricCards.map((metric) => (
          <MetricCard
            key={metric.id}
            label={metric.label}
            value={metric.value}
            icon={metric.icon}
          />
        ))}
      </section>

      {/* Team Members */}
      <TeamMembers
        members={teamMembers.map((member) => ({
          ...member,
          techStack: Array.isArray(member.techStack)
            ? member.techStack.join(', ')
            : member.techStack,
          keyUpdates: member.keyUpdates || 'No recorded update',
          bandwidth: `${member.bandwidth}%`,
          rating: member.rating?.toFixed(2) ?? 'N/A',
        }))}
        onViewMember={handleViewMember}
      />

      {/* Sprint Details */}
      <SprintDetails
        sprints={sprintDetails.map((sprint) => ({
          ...sprint,
          sprintNumber: `Sprint ${sprint.sprintNumber}`,
          releaseNumber: `Release ${sprint.sprintNumber}`,
          deploymentDate: sprint.endDate,
          taskDescription: `${sprint.tasksCompleted}/${sprint.totalTasks} tasks completed`,
          projectMember: 'Project Team',
          overallRating: '—',
          remarks: 'Performance recorded',
        }))}
      />

    </div>
  )
}

export default ProjectDashboard
