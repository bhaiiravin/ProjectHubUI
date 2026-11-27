import db from './db.js'
import process from 'node:process'

const SPRINT_TARGETS = [
  { id: 1, name: 'Project Alpha', count: 20, firstStart: '2026-02-16', taskBase: 34, completionBase: 0.84, seed: 17 },
  { id: 2, name: 'Project Beta', count: 15, firstStart: '2026-04-27', taskBase: 42, completionBase: 0.79, seed: 41 },
  { id: 3, name: 'Project Gamma', count: 30, firstStart: '2025-09-29', taskBase: 29, completionBase: 0.76, seed: 73 },
]

const METRIC_OFFSETS = [-0.08, 0.12, -0.04, 0.07]
const MANAGER_CYCLES = [
  [0, 0.04, 0.01],
  [0.03, 0, 0.04],
  [0.01, -0.02, 0.05],
  [0.02, 0.05, 0],
]

const addDays = (date, days) => {
  const value = new Date(`${date}T00:00:00Z`)
  value.setUTCDate(value.getUTCDate() + days)
  return value.toISOString().slice(0, 10)
}

const clamp = (value, min = 0, max = 5) => Math.min(max, Math.max(min, value))
const roundRating = (value) => Number(clamp(value, 0, 5).toFixed(2))
const noise = (seed) => {
  const value = Math.sin(seed * 12.9898) * 43758.5453
  return value - Math.floor(value)
}

function deliveryFor(project, sprintNumber) {
  const pulse = noise(project.seed + sprintNumber * 5)
  const volume = Math.round(project.taskBase + (pulse * 13) - 4 + Math.sin(sprintNumber * 0.74 + project.seed) * 4)
  const difficulty = noise(project.seed * 3 + sprintNumber * 7)
  const incident = sprintNumber % (project.id + 5) === 0 ? 0.18 : 0
  const recovery = sprintNumber > 1 && (sprintNumber - 1) % (project.id + 5) === 0 ? 0.08 : 0
  const completionRate = clamp(project.completionBase + (difficulty - 0.5) * 0.24 - incident + recovery, 0.52, 0.97)
  const totalTasks = Math.max(22, volume)
  const tasksCompleted = Math.min(totalTasks, Math.max(0, Math.round(totalTasks * completionRate)))
  const qaBugs = Math.max(0, Math.round(2 + (1 - completionRate) * 17 + noise(project.seed + sprintNumber * 11) * 4 + (incident * 14)))
  const clientBugs = Math.max(0, Math.round(noise(project.seed * 5 + sprintNumber * 13) * 3 + (completionRate < 0.68 ? 2 : 0)))

  return { totalTasks, tasksCompleted, qaBugs, clientBugs }
}

function nonManagerSignal(profile, sprintNumber, totalSprints, employeeId, projectId) {
  const eventOne = 3 + ((employeeId * 3 + projectId) % Math.max(2, totalSprints - 5))
  const eventTwo = 4 + ((employeeId * 5 + projectId * 2) % Math.max(3, totalSprints - 6))
  const wave = Math.sin(sprintNumber * 0.84 + employeeId * 0.61) * 0.18
  const index = profile % 6

  if (index === 0) {
    return 3.0 + sprintNumber * 0.045 + wave + (sprintNumber === eventOne ? -1.25 : 0) + (sprintNumber === eventOne + 1 ? 0.48 : 0)
  }
  if (index === 1) {
    return 3.85 - sprintNumber * 0.028 + wave + (sprintNumber === eventOne ? -0.92 : 0) + (sprintNumber === eventOne + 1 ? 0.7 : 0)
  }
  if (index === 2) {
    return 3.52 + Math.sin(sprintNumber * 1.18 + employeeId) * 0.34 + (sprintNumber === eventOne ? 0.72 : 0) + (sprintNumber === eventTwo ? -0.82 : 0)
  }
  if (index === 3) {
    return 3.3 + Math.sin(sprintNumber * 0.93 + employeeId) * 0.48 + (sprintNumber === eventOne ? -1.35 : 0) + (sprintNumber === eventOne + 1 ? 0.58 : 0)
  }
  if (index === 4) {
    const pivot = Math.max(4, Math.floor(totalSprints * 0.62))
    return 2.8 + Math.min(sprintNumber, pivot) * 0.07 - Math.max(0, sprintNumber - pivot) * 0.038 + wave + (sprintNumber === eventTwo ? -0.96 : 0)
  }
  return 3.18 + Math.sin(sprintNumber * 0.62 + employeeId) * 0.38 + (sprintNumber === eventOne ? 0.92 : 0) + (sprintNumber === eventTwo ? -2.25 : 0) + (sprintNumber === eventTwo + 1 ? 0.82 : 0)
}

function ratingsFor({ employeeId, projectId, sprintNumber, totalSprints, isManager }) {
  if (isManager) {
    const growth = Math.floor((sprintNumber - 1) / 3) * 0.055
    const base = 3.58 + ((employeeId + projectId) % 4) * 0.1 + growth
    return METRIC_OFFSETS.map((offset, metricIndex) => roundRating(
      base + offset + MANAGER_CYCLES[metricIndex][(sprintNumber - 1) % 3]
    ))
  }

  const profile = (employeeId * 7 + projectId * 3) % 6
  const central = nonManagerSignal(profile, sprintNumber, totalSprints, employeeId, projectId)

  return METRIC_OFFSETS.map((offset, metricIndex) => {
    const categoryWave = Math.sin(sprintNumber * (0.57 + metricIndex * 0.11) + employeeId * (metricIndex + 1)) * (0.12 + metricIndex * 0.025)
    const categoryEvent = sprintNumber === 2 + ((employeeId + metricIndex * 3) % Math.max(2, totalSprints - 3))
      ? (metricIndex % 2 === 0 ? -0.34 : 0.26)
      : 0
    return roundRating(central + offset + categoryWave + categoryEvent)
  })
}

function remarkFor(overallRating, sprintNumber, totalSprints) {
  if (sprintNumber === totalSprints) return 'Current sprint evaluation recorded'
  if (overallRating >= 4.5) return 'Exceptional sprint contribution'
  if (overallRating < 1) return 'Critical sprint; recovery plan tracked'
  if (overallRating < 2) return 'Performance support and follow-up recorded'
  if (overallRating < 3) return 'Improvement areas identified'
  return 'Sprint performance recorded'
}

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

const expandSprintHistory = db.transaction(() => {
  const getProject = db.prepare('SELECT id, name, manager FROM projects WHERE id = ?')
  const getMembers = db.prepare('SELECT e.id, e.name, e.designation FROM project_members pm JOIN employees e ON e.id = pm.employee_id WHERE pm.project_id = ? ORDER BY e.id')
  const getSprint = db.prepare('SELECT id FROM sprints WHERE project_id = ? AND sprint_number = ?')
  const updateSprint = db.prepare(`
    UPDATE sprints
    SET start_date = ?, end_date = ?, tasks_completed = ?, total_tasks = ?, qa_bugs = ?, client_bugs = ?, status = ?
    WHERE id = ?
  `)
  const insertSprint = db.prepare(`
    INSERT INTO sprints (project_id, sprint_number, start_date, end_date, tasks_completed, total_tasks, qa_bugs, client_bugs, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const upsertPerformance = db.prepare(`
    INSERT INTO performance (employee_id, sprint_id, overall_rating, qa_rating, team_lead_rating, project_manager_rating, remarks)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(employee_id, sprint_id) DO UPDATE SET
      overall_rating = excluded.overall_rating,
      qa_rating = excluded.qa_rating,
      team_lead_rating = excluded.team_lead_rating,
      project_manager_rating = excluded.project_manager_rating,
      remarks = excluded.remarks
  `)

  for (const target of SPRINT_TARGETS) {
    const project = getProject.get(target.id)
    assert(project?.name === target.name, `Project identity check failed for project ${target.id}`)

    const members = getMembers.all(target.id)
    assert(members.length > 0, `${target.name} has no assigned members`)
    const managerMatches = members.filter((member) => member.name === project.manager)
    assert(managerMatches.length === 1, `${target.name} manager could not be verified as an assigned employee`)
    const managerId = managerMatches[0].id

    const duplicateSprintNumbers = db.prepare(`
      SELECT sprint_number FROM sprints WHERE project_id = ? GROUP BY sprint_number HAVING COUNT(*) > 1
    `).all(target.id)
    assert(duplicateSprintNumbers.length === 0, `${target.name} has duplicate sprint numbers`)

    const existingSprints = db.prepare('SELECT sprint_number FROM sprints WHERE project_id = ?').all(target.id)
    assert(existingSprints.length <= target.count, `${target.name} already has more than ${target.count} sprints`)
    assert(existingSprints.every(({ sprint_number: sprintNumber }) => sprintNumber >= 1 && sprintNumber <= target.count), `${target.name} has an out-of-range sprint number`)

    for (let sprintNumber = 1; sprintNumber <= target.count; sprintNumber += 1) {
      const startDate = addDays(target.firstStart, (sprintNumber - 1) * 14)
      const endDate = addDays(startDate, 13)
      const delivery = deliveryFor(target, sprintNumber)
      const status = sprintNumber === target.count ? 'In Progress' : 'Completed'
      const existingSprint = getSprint.get(target.id, sprintNumber)
      const sprintId = existingSprint?.id || Number(insertSprint.run(
        target.id, sprintNumber, startDate, endDate, delivery.tasksCompleted, delivery.totalTasks, delivery.qaBugs, delivery.clientBugs, status
      ).lastInsertRowid)

      if (existingSprint) {
        updateSprint.run(startDate, endDate, delivery.tasksCompleted, delivery.totalTasks, delivery.qaBugs, delivery.clientBugs, status, sprintId)
      }

      for (const member of members) {
        const [overallRating, qaRating, teamLeadRating, projectManagerRating] = ratingsFor({
          employeeId: member.id,
          projectId: target.id,
          sprintNumber,
          totalSprints: target.count,
          isManager: member.id === managerId,
        })
        upsertPerformance.run(
          member.id,
          sprintId,
          overallRating,
          qaRating,
          teamLeadRating,
          projectManagerRating,
          remarkFor(overallRating, sprintNumber, target.count)
        )
      }
    }
  }

  const actualCounts = db.prepare(`
    SELECT p.id, COUNT(s.id) AS sprintCount
    FROM projects p LEFT JOIN sprints s ON s.project_id = p.id
    WHERE p.id IN (1, 2, 3)
    GROUP BY p.id
  `).all()
  SPRINT_TARGETS.forEach((target) => {
    assert(actualCounts.find((count) => count.id === target.id)?.sprintCount === target.count, `${target.name} sprint count validation failed`)
  })

  const missingPerformance = db.prepare(`
    SELECT COUNT(*) AS count
    FROM project_members pm
    JOIN sprints s ON s.project_id = pm.project_id
    LEFT JOIN performance p ON p.employee_id = pm.employee_id AND p.sprint_id = s.id
    WHERE pm.project_id IN (1, 2, 3) AND p.id IS NULL
  `).get().count
  assert(missingPerformance === 0, 'Performance completeness validation failed')

  const invalidData = db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM performance WHERE overall_rating NOT BETWEEN 0 AND 5 OR qa_rating NOT BETWEEN 0 AND 5 OR team_lead_rating NOT BETWEEN 0 AND 5 OR project_manager_rating NOT BETWEEN 0 AND 5) AS invalidRatings,
      (SELECT COUNT(*) FROM sprints WHERE tasks_completed < 0 OR total_tasks < 0 OR tasks_completed > total_tasks OR qa_bugs < 0 OR client_bugs < 0) AS invalidDelivery
  `).get()
  assert(invalidData.invalidRatings === 0 && invalidData.invalidDelivery === 0, 'Rating or delivery validation failed')

  return {
    sprintCounts: actualCounts,
    performanceCount: db.prepare('SELECT COUNT(*) AS count FROM performance').get().count,
  }
})

try {
  const result = expandSprintHistory()
  console.log('Sprint history expansion completed successfully.')
  console.log(JSON.stringify(result, null, 2))
} catch (error) {
  console.error(`Sprint history expansion failed: ${error.message}`)
  process.exitCode = 1
} finally {
  db.close()
}
