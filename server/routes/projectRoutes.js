
import express from 'express'
import db from '../database/db.js'

const router = express.Router()

export function getCompanyOverview(req, res) {
  try {
    const kpis = db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM projects) AS totalProjects,
        (SELECT COUNT(*) FROM employees) AS totalEmployees,
        (SELECT COUNT(*) FROM sprints WHERE status = 'In Progress')
          AS inProgressSprints,
        (SELECT COUNT(*) FROM project_members) AS totalTeamAssignments
    `).get()

    const portfolio = db.prepare(`
      SELECT
        p.id,
        p.name,
        p.category,
        p.manager,
        p.status,
        p.progress,
        COUNT(pm.id) AS totalMembers
      FROM projects p
      LEFT JOIN project_members pm
        ON pm.project_id = p.id
      GROUP BY
        p.id,
        p.name,
        p.category,
        p.manager,
        p.status,
        p.progress
      ORDER BY p.id
    `).all()

    const resourceCounts = db.prepare(`
      SELECT
        COUNT(DISTINCT pm.employee_id) AS assignedEmployees,
        (SELECT COUNT(*) FROM employees) - COUNT(DISTINCT pm.employee_id)
          AS unassignedEmployees
      FROM project_members pm
    `).get()

    const employees = db.prepare(`
      SELECT
        e.id,
        e.name,
        e.designation,
        COUNT(pm.project_id) AS projectCount,
        COALESCE(SUM(pm.bandwidth), 0) AS assignedBandwidth
      FROM employees e
      LEFT JOIN project_members pm
        ON pm.employee_id = e.id
      GROUP BY e.id, e.name, e.designation
      ORDER BY e.id
    `).all()

    const assignments = db.prepare(`
      SELECT
        pm.employee_id AS employeeId,
        p.id,
        p.name,
        pm.bandwidth
      FROM project_members pm
      JOIN projects p
        ON p.id = pm.project_id
      ORDER BY pm.employee_id, p.id
    `).all()

    const projectsByEmployee = new Map()

    assignments.forEach((assignment) => {
      const projects = projectsByEmployee.get(assignment.employeeId) || []

      projects.push({
        id: assignment.id,
        name: assignment.name,
        bandwidth: assignment.bandwidth,
      })

      projectsByEmployee.set(assignment.employeeId, projects)
    })

    const employeeAllocations = employees.map((employee) => ({
      ...employee,
      projects: projectsByEmployee.get(employee.id) || [],
    }))

    const multiProjectEmployees = employeeAllocations.filter(
      (employee) => employee.projectCount > 1
    )

    const recentActivities = db.prepare(`
      SELECT
        a.id,
        a.description,
        a.activity_time AS activityTime,
        p.id AS projectId,
        p.name AS projectName
      FROM activities a
      LEFT JOIN projects p
        ON p.id = a.project_id
      ORDER BY a.activity_time DESC, a.id DESC
    `).all().map((activity) => ({
      id: activity.id,
      description: activity.description,
      activityTime: activity.activityTime,
      project: activity.projectId === null
        ? null
        : {
            id: activity.projectId,
            name: activity.projectName,
          },
    }))

    const sprintOverview = db.prepare(`
      SELECT
        COUNT(*) AS total,
        COALESCE(SUM(CASE WHEN status = 'Completed' THEN 1 ELSE 0 END), 0)
          AS completed,
        COALESCE(SUM(CASE WHEN status = 'In Progress' THEN 1 ELSE 0 END), 0)
          AS inProgress,
        COALESCE(SUM(CASE WHEN status = 'Upcoming' THEN 1 ELSE 0 END), 0)
          AS upcoming,
        COALESCE(SUM(tasks_completed), 0) AS tasksCompleted,
        COALESCE(SUM(total_tasks), 0) AS totalTasks
      FROM sprints
    `).get()

    res.json({
      success: true,
      kpis,
      portfolio,
      resources: {
        assignedEmployees: resourceCounts.assignedEmployees,
        unassignedEmployees: resourceCounts.unassignedEmployees,
        multiProjectEmployees,
        employees: employeeAllocations,
      },
      recentActivities,
      sprints: {
        total: sprintOverview.total,
        statusCounts: {
          completed: sprintOverview.completed,
          inProgress: sprintOverview.inProgress,
          upcoming: sprintOverview.upcoming,
        },
        taskCompletion: {
          completed: sprintOverview.tasksCompleted,
          total: sprintOverview.totalTasks,
        },
      },
    })
  } catch (error) {
    console.error('Company overview API error:', error)

    res.status(500).json({
      success: false,
      message: 'Unable to fetch company overview',
    })
  }
}

// GET: All company projects with assigned team-member totals
router.get('/', (req, res) => {
  try {
    const projects = db.prepare(`
      SELECT
        p.id,
        p.name,
        p.category,
        p.manager,
        p.status,
        p.progress,
        p.created_at,
        COUNT(pm.id) AS totalMembers
      FROM projects p
      LEFT JOIN project_members pm
        ON pm.project_id = p.id
      GROUP BY
        p.id,
        p.name,
        p.category,
        p.manager,
        p.status,
        p.progress,
        p.created_at
      ORDER BY p.id
    `).all()

    res.json({
      success: true,
      projects,
    })
  } catch (error) {
    console.error('Company projects API error:', error)

    res.status(500).json({
      success: false,
      message: 'Unable to fetch company projects',
    })
  }
})

// GET: Recorded sprint release and deployment reports.
router.get('/reports', (req, res) => {
  try {
    const parseOptionalId = (value, label) => {
      if (value === undefined || value === '') return null

      const parsed = Number(value)
      if (!Number.isSafeInteger(parsed) || parsed <= 0) {
        return { error: `${label} must be a positive integer` }
      }

      return parsed
    }

    const projectId = parseOptionalId(req.query.projectId, 'projectId')
    const sprintId = parseOptionalId(req.query.sprintId, 'sprintId')
    const sprintNumber = parseOptionalId(req.query.sprintNumber, 'sprintNumber')
    const invalidFilter = [projectId, sprintId, sprintNumber].find((value) => value?.error)

    if (invalidFilter) {
      return res.status(400).json({ success: false, message: invalidFilter.error })
    }

    const clauses = []
    const parameters = []
    if (projectId) {
      clauses.push('s.project_id = ?')
      parameters.push(projectId)
    }
    if (sprintId) {
      clauses.push('s.id = ?')
      parameters.push(sprintId)
    }
    if (sprintNumber) {
      clauses.push('s.sprint_number = ?')
      parameters.push(sprintNumber)
    }

    const whereClause = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
    const reports = db.prepare(`
      SELECT
        r.id AS reportId,
        p.id AS projectId,
        p.name AS projectName,
        s.id AS sprintId,
        s.sprint_number AS sprintNumber,
        s.start_date AS startDate,
        s.end_date AS endDate,
        s.status AS sprintStatus,
        r.release_name AS releaseName,
        r.release_version AS releaseVersion,
        r.deployment_environment AS deploymentEnvironment,
        r.deployment_at AS deploymentAt,
        r.deployment_status AS deploymentStatus,
        r.deployment_description AS deploymentDescription,
        r.release_notes AS releaseNotes,
        r.deployment_issues AS deploymentIssues,
        r.key_achievements AS keyAchievements,
        r.major_challenges AS majorChallenges,
        r.dependencies_blockers AS dependenciesBlockers,
        r.pending_deliverables AS pendingDeliverables,
        r.next_sprint_plan AS nextSprintPlan,
        r.client_feedback AS clientFeedback,
        r.management_comments AS managementComments
      FROM sprint_reports r
      JOIN sprints s ON s.id = r.sprint_id
      JOIN projects p ON p.id = s.project_id
      ${whereClause}
      ORDER BY COALESCE(r.deployment_at, r.submitted_at, r.created_at) DESC, r.id DESC
    `).all(...parameters)

    res.json({ success: true, reports })
  } catch (error) {
    console.error('Sprint reports API error:', error)
    res.status(500).json({ success: false, message: 'Unable to fetch sprint reports' })
  }
})

// GET: Project analytics data for the selected team members and recorded sprint range.
// This endpoint only reads recorded delivery and evaluation data. It intentionally does
// not fill gaps in performance history with estimated values.
router.get('/:projectId/analytics', (req, res) => {
  try {
    const projectId = Number(req.params.projectId)

    if (!Number.isInteger(projectId) || projectId <= 0) {
      return res.status(400).json({ success: false, message: 'Invalid project ID' })
    }

    const project = db.prepare(`
      SELECT id, name
      FROM projects
      WHERE id = ?
    `).get(projectId)

    if (!project) {
      return res.status(404).json({ success: false, message: 'Project not found' })
    }

    const allMembers = db.prepare(`
      SELECT e.id, e.name, e.designation
      FROM project_members pm
      JOIN employees e ON e.id = pm.employee_id
      WHERE pm.project_id = ?
      ORDER BY e.name COLLATE NOCASE, e.id
    `).all(projectId)

    const allSprints = db.prepare(`
      SELECT
        id,
        sprint_number AS sprintNumber,
        start_date AS startDate,
        end_date AS endDate,
        tasks_completed AS tasksCompleted,
        total_tasks AS totalTasks,
        qa_bugs AS qaBugs,
        client_bugs AS clientBugs,
        status
      FROM sprints
      WHERE project_id = ?
      ORDER BY sprint_number ASC, id ASC
    `).all(projectId)

    const memberIds = String(req.query.memberIds || '')
      .split(',')
      .map((id) => Number(id.trim()))
      .filter((id) => Number.isInteger(id) && id > 0)
      .filter((id, index, ids) => ids.indexOf(id) === index)

    const assignedMemberIds = new Set(allMembers.map((member) => member.id))
    if (memberIds.some((id) => !assignedMemberIds.has(id))) {
      return res.status(400).json({
        success: false,
        message: 'One or more selected employees are not assigned to this project',
      })
    }

    const selectedMembers = memberIds.length
      ? allMembers.filter((member) => memberIds.includes(member.id))
      : allMembers

    const requestedRange = String(req.query.sprintRange || 'all')
    const requestedCount = Number(requestedRange)
    const canUseRequestedRange = Number.isInteger(requestedCount)
      && requestedCount > 0
      && requestedCount <= allSprints.length
    const selectedSprints = canUseRequestedRange
      ? allSprints.slice(-requestedCount)
      : allSprints

    const availableRanges = [3, 6]
      .filter((count) => allSprints.length >= count)
      .map((count) => ({ value: String(count), label: `Last ${count} Sprints` }))
    availableRanges.push({ value: 'all', label: 'All Sprints' })

    const selectedSprintIds = selectedSprints.map((sprint) => sprint.id)
    const selectedEmployeeIds = selectedMembers.map((member) => member.id)
    const allEmployeeIds = allMembers.map((member) => member.id)
    const selectedMemberIdSet = new Set(selectedEmployeeIds)
    const employeePlaceholders = allEmployeeIds.map(() => '?').join(', ')
    const sprintPlaceholders = selectedSprintIds.map(() => '?').join(', ')

    let averages = []
    let performanceRecords = []

    if (allEmployeeIds.length && selectedSprintIds.length) {
      averages = db.prepare(`
        SELECT
          p.employee_id AS employeeId,
          AVG(p.overall_rating) AS overallRating,
          AVG(p.qa_rating) AS qaRating,
          AVG(p.team_lead_rating) AS teamLeadRating,
          AVG(p.project_manager_rating) AS projectManagerRating
        FROM performance p
        WHERE p.employee_id IN (${employeePlaceholders})
          AND p.sprint_id IN (${sprintPlaceholders})
        GROUP BY p.employee_id
      `).all(...allEmployeeIds, ...selectedSprintIds)

      performanceRecords = db.prepare(`
        SELECT
          p.employee_id AS employeeId,
          p.sprint_id AS sprintId,
          p.overall_rating AS overallRating,
          p.qa_rating AS qaRating,
          p.team_lead_rating AS teamLeadRating,
          p.project_manager_rating AS projectManagerRating
        FROM performance p
        WHERE p.employee_id IN (${employeePlaceholders})
          AND p.sprint_id IN (${sprintPlaceholders})
      `).all(...allEmployeeIds, ...selectedSprintIds)
    }

    const roundRating = (value) => value === null || value === undefined
      ? null
      : Math.round(value * 100) / 100
    const averagesByEmployee = new Map(averages.map((record) => [record.employeeId, record]))
    const toMemberPerformance = (member) => {
      const ratings = averagesByEmployee.get(member.id)

      return {
        ...member,
        overallRating: roundRating(ratings?.overallRating),
        qaRating: roundRating(ratings?.qaRating),
        teamLeadRating: roundRating(ratings?.teamLeadRating),
        projectManagerRating: roundRating(ratings?.projectManagerRating),
      }
    }
    const teamPerformance = selectedMembers.map(toMemberPerformance)
    const fullTeamPerformance = allMembers.map(toMemberPerformance)

    const recordsBySprint = new Map()
    performanceRecords.forEach((record) => {
      const records = recordsBySprint.get(record.sprintId) || []
      records.push({
        employeeId: record.employeeId,
        overallRating: roundRating(record.overallRating),
        qaRating: roundRating(record.qaRating),
        teamLeadRating: roundRating(record.teamLeadRating),
        projectManagerRating: roundRating(record.projectManagerRating),
      })
      recordsBySprint.set(record.sprintId, records)
    })

    const performanceTrends = selectedSprints.map((sprint) => ({
      sprintId: sprint.id,
      sprintNumber: sprint.sprintNumber,
      startDate: sprint.startDate,
      endDate: sprint.endDate,
      ratings: (recordsBySprint.get(sprint.id) || [])
        .filter((rating) => selectedMemberIdSet.has(rating.employeeId)),
    }))

    const performanceTrendByEmployee = new Map()
    allEmployeeIds.forEach((employeeId) => {
      const recordedOverallRatings = selectedSprints
        .flatMap((sprint) => recordsBySprint.get(sprint.id) || [])
        .filter((rating) => rating.employeeId === employeeId)
        .map((rating) => rating.overallRating)
        .filter((rating) => rating !== null && rating !== undefined)

      // A direction is meaningful only when at least two recorded values exist.
      performanceTrendByEmployee.set(
        employeeId,
        recordedOverallRatings.length >= 2
          ? roundRating(recordedOverallRatings.at(-1) - recordedOverallRatings[0])
          : null
      )
    })

    let previousRatedValue = null
    let hasPreviousRatedValue = false
    let currentRank = null
    const leaderboard = [...fullTeamPerformance]
      .sort((left, right) => {
        if (left.overallRating === null) return 1
        if (right.overallRating === null) return -1
        if (right.overallRating !== left.overallRating) return right.overallRating - left.overallRating
        return left.name.localeCompare(right.name)
      })
      .map((member, index) => {
        if (member.overallRating === null) {
          return { ...member, rank: null, performanceTrend: performanceTrendByEmployee.get(member.id) }
        }

        if (!hasPreviousRatedValue || member.overallRating !== previousRatedValue) {
          currentRank = index + 1
          previousRatedValue = member.overallRating
          hasPreviousRatedValue = true
        }

        return {
          ...member,
          rank: currentRank,
          performanceTrend: performanceTrendByEmployee.get(member.id),
        }
      })

    res.json({
      success: true,
      project,
      members: allMembers,
      availableRanges,
      selectedFilters: {
        // Keep an omitted member filter distinct from an explicit selection.
        // The response data still contains the complete assigned team when the
        // filter is omitted, while the client can accurately retain its
        // "All members" selection state.
        memberIds,
        sprintRange: canUseRequestedRange ? String(requestedCount) : 'all',
      },
      teamPerformance,
      performanceTrends,
      deliveryQuality: selectedSprints,
      leaderboard,
    })
  } catch (error) {
    console.error('Project analytics API error:', error)
    res.status(500).json({ success: false, message: 'Unable to fetch project analytics' })
  }
})

// GET: Project dashboard data
router.get('/:projectId/dashboard', (req, res) => {
  try {
    const projectId = Number(req.params.projectId)

    if (!Number.isInteger(projectId) || projectId <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Invalid project ID',
      })
    }

    // 1. Project details
    const project = db.prepare(`
      SELECT
        id,
        name,
        category,
        manager
      FROM projects
      WHERE id = ?
    `).get(projectId)

    if (!project) {
      return res.status(404).json({
        success: false,
        message: 'Project not found',
      })
    }

    // 2. Team members and their average ratings
    const teamMembers = db.prepare(`
      SELECT
        e.id,
        e.name,
        e.designation,
        e.technology_stack AS techStack,
        pm.bandwidth,
        ROUND(AVG(p.overall_rating), 2) AS rating,
        (
          SELECT latestPerformance.overall_rating
          FROM performance latestPerformance
          JOIN sprints latestSprint ON latestSprint.id = latestPerformance.sprint_id
          WHERE latestPerformance.employee_id = e.id
            AND latestSprint.project_id = pm.project_id
          ORDER BY latestSprint.sprint_number DESC, latestPerformance.id DESC
          LIMIT 1
        ) AS latestRating,
        COALESCE((
          SELECT latestPerformance.remarks
          FROM performance latestPerformance
          JOIN sprints latestSprint ON latestSprint.id = latestPerformance.sprint_id
          WHERE latestPerformance.employee_id = e.id
            AND latestSprint.project_id = pm.project_id
          ORDER BY latestSprint.sprint_number DESC, latestPerformance.id DESC
          LIMIT 1
        ), 'No recorded update') AS keyUpdates
      FROM project_members pm
      JOIN employees e
        ON e.id = pm.employee_id
      LEFT JOIN sprints s
        ON s.project_id = pm.project_id
      LEFT JOIN performance p
        ON p.employee_id = e.id
        AND p.sprint_id = s.id
      WHERE pm.project_id = ?
      GROUP BY e.id, e.name, e.designation,
               e.technology_stack, pm.bandwidth
      ORDER BY e.id
    `).all(projectId)

    // 3. Sprint details
    const sprintDetails = db.prepare(`
      SELECT
        s.id,
        s.sprint_number AS sprintNumber,
        s.start_date AS startDate,
        s.end_date AS endDate,
        s.tasks_completed AS tasksCompleted,
        s.total_tasks AS totalTasks,
        s.qa_bugs AS qaBugs,
        s.client_bugs AS clientBugs,
        s.status,
        ROUND(AVG(per.overall_rating), 2) AS averageRating
      FROM sprints s
      LEFT JOIN performance per ON per.sprint_id = s.id
      WHERE s.project_id = ?
      GROUP BY s.id, s.sprint_number, s.start_date, s.end_date, s.tasks_completed,
        s.total_tasks, s.qa_bugs, s.client_bugs, s.status
      ORDER BY s.sprint_number DESC
    `).all(projectId)

    const teamPerformanceHistory = db.prepare(`
      SELECT
        e.id AS employeeId,
        e.name AS employeeName,
        s.id AS sprintId,
        s.sprint_number AS sprintNumber,
        s.start_date AS startDate,
        s.end_date AS endDate,
        s.status,
        s.tasks_completed AS tasksCompleted,
        s.total_tasks AS totalTasks,
        s.qa_bugs AS qaBugs,
        s.client_bugs AS clientBugs,
        p.overall_rating AS overallRating,
        p.qa_rating AS qaRating,
        p.team_lead_rating AS teamLeadRating,
        p.project_manager_rating AS projectManagerRating,
        p.remarks
      FROM performance p
      JOIN sprints s ON s.id = p.sprint_id
      JOIN employees e ON e.id = p.employee_id
      WHERE s.project_id = ?
      ORDER BY s.sprint_number ASC, e.name COLLATE NOCASE, e.id
    `).all(projectId)

    // 4. Calculate project metrics
    const metrics = db.prepare(`
      SELECT
        COUNT(*) AS totalSprints,
        SUM(CASE WHEN status = 'Completed' THEN 1 ELSE 0 END)
          AS completedSprints,
        COALESCE(SUM(tasks_completed), 0) AS tasksCompleted,
        COALESCE(SUM(total_tasks), 0) AS totalSprintTasks,
        COALESCE(SUM(qa_bugs), 0) AS qaBugs,
        COALESCE(SUM(client_bugs), 0) AS clientBugs
      FROM sprints
      WHERE project_id = ?
    `).get(projectId)

    const ratingResult = db.prepare(`
      SELECT ROUND(AVG(p.overall_rating), 2) AS averageRating
      FROM project_members pm
      JOIN sprints s ON s.project_id = pm.project_id
      JOIN performance p
        ON p.employee_id = pm.employee_id
        AND p.sprint_id = s.id
      WHERE pm.project_id = ?
    `).get(projectId)

    const metricCards = [
      {
        id: 1,
        label: 'Total Team Members',
        value: teamMembers.length,
        icon: 'users',
      },
      {
        id: 2,
        label: 'QA Bugs',
        value: metrics.qaBugs,
        icon: 'bug',
      },
      {
        id: 3,
        label: 'Client Bugs',
        value: metrics.clientBugs,
        icon: 'bug',
      },
      {
        id: 4,
        label: 'Team Average Rating',
        value: `${ratingResult.averageRating ?? 0} / 5`,
        icon: 'star',
      },
      {
        id: 5,
        label: 'Completed Sprints',
        value: metrics.completedSprints,
        icon: 'target',
      },
      {
        id: 6,
        label: 'Tasks Completed',
        value: metrics.tasksCompleted,
        icon: 'check-circle',
      },
      {
        id: 7,
        label: 'Total Sprint Tasks',
        value: metrics.totalSprintTasks,
        icon: 'clipboard-list',
      },
      {
        id: 8,
        label: 'Pending Tasks',
        value: Math.max(
          0,
          metrics.totalSprintTasks - metrics.tasksCompleted
        ),
        icon: 'clock',
      },
    ]

    res.json({
      success: true,
      project,
      metricCards,
      teamMembers,
      sprintDetails,
      teamPerformanceHistory,
    })

  } catch (error) {
    console.error('Project dashboard API error:', error)

    res.status(500).json({
      success: false,
      message: 'Unable to fetch project dashboard data',
    })
  }
})



// GET: Individual employee performance
router.get('/:projectId/members/:employeeId/performance', (req, res) => {
  try {
    const projectId = Number(req.params.projectId)
    const employeeId = Number(req.params.employeeId)

    if (
      !Number.isInteger(projectId) ||
      projectId <= 0 ||
      !Number.isInteger(employeeId) ||
      employeeId <= 0
    ) {
      return res.status(400).json({
        success: false,
        message: 'Invalid project or employee ID',
      })
    }

    // 1. Fetch employee details and project assignment
    const member = db.prepare(`
      SELECT
        e.id,
        e.name,
        e.designation,
        e.technology_stack AS techStack,
        e.email,
        pm.bandwidth
      FROM employees e
      JOIN project_members pm
        ON pm.employee_id = e.id
      WHERE pm.project_id = ?
        AND e.id = ?
    `).get(projectId, employeeId)

    if (!member) {
      return res.status(404).json({
        success: false,
        message: 'Employee not found in this project',
      })
    }

    // 2. Fetch individual performance metrics
    const metricsData = db.prepare(`
      SELECT
        COUNT(p.id) AS totalSprints,
        ROUND(AVG(p.overall_rating), 2) AS averageRating,
        ROUND(AVG(p.qa_rating), 2) AS averageQaRating,
        ROUND(AVG(p.team_lead_rating), 2) AS averageTeamLeadRating,
        ROUND(AVG(p.project_manager_rating), 2) AS averageManagerRating
      FROM performance p
      JOIN sprints s
        ON s.id = p.sprint_id
      WHERE p.employee_id = ?
        AND s.project_id = ?
    `).get(employeeId, projectId)

    const metrics = [
      {
        title: 'Overall Rating',
        value: `${metricsData.averageRating ?? 0} / 5`,
      },
      {
        title: 'QA Rating',
        value: `${metricsData.averageQaRating ?? 0} / 5`,
      },
      {
        title: 'Team Lead Rating',
        value: `${metricsData.averageTeamLeadRating ?? 0} / 5`,
      },
      {
        title: 'Project Manager Rating',
        value: `${metricsData.averageManagerRating ?? 0} / 5`,
      },
      {
        title: 'Sprints Recorded',
        value: metricsData.totalSprints,
      },
    ]

    // 3. Fetch sprint-wise performance history
    const performanceHistory = db.prepare(`
      SELECT
        p.id,
        s.sprint_number AS sprintNumber,
        s.start_date AS startDate,
        s.end_date AS deploymentDate,
        s.status AS sprintStatus,
        s.tasks_completed AS tasksCompleted,
        s.total_tasks AS totalTasks,
        s.qa_bugs AS qaBugs,
        s.client_bugs AS clientBugs,
        p.overall_rating AS overallRating,
        p.qa_rating AS qaRating,
        p.team_lead_rating AS teamLeadRating,
        p.project_manager_rating AS projectManagerRating,
        p.remarks
      FROM performance p
      JOIN sprints s
        ON s.id = p.sprint_id
      WHERE p.employee_id = ?
        AND s.project_id = ?
      ORDER BY s.sprint_number DESC
    `).all(employeeId, projectId)

    res.json({
      success: true,
      member,
      metrics,
      performanceHistory,
    })

  } catch (error) {
    console.error('Member performance API error:', error)

    res.status(500).json({
      success: false,
      message: 'Unable to fetch employee performance',
    })
  }
})


export default router
