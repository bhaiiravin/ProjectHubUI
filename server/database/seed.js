
import process from 'node:process'
import db from './db.js'

// Avoid inserting duplicate sample data
const existingProjects = db.prepare(
  'SELECT COUNT(*) AS count FROM projects'
).get().count

if (existingProjects > 0) {
  console.log('Sample data already exists. Skipping insertion.')
  db.close()
  process.exit(0)
}

const seedDatabase = db.transaction(() => {

  // 1. PROJECTS
  const projectData = [
    ['Project Alpha', 'Enterprise Application', 'ABC', 'In Progress', 68],
    ['Project Beta', 'Cloud Solutions', 'PQR', 'In Progress', 75],
    ['Project Gamma', 'AI-Based Solutions', 'XYZ', 'At Risk', 45],
  ]

  const insertProject = db.prepare(`
    INSERT INTO projects (name, category, manager, status, progress)
    VALUES (?, ?, ?, ?, ?)
  `)

  projectData.forEach(project => insertProject.run(...project))

  // 2. EMPLOYEES
  const employees = [
    ['Aditi Deshmukh', 'Backend Developer', 'Java, Spring Boot', 'aditi@projecthub.local'],
    ['Siddharth Kulkarni', 'Frontend Developer', 'React, JavaScript', 'siddharth@projecthub.local'],
    ['Nikhil Joshi', 'QA / BA', 'Testing, Jira', 'nikhil@projecthub.local'],
    ['Kavya Menon', 'Developer', 'JavaScript, Node.js', 'kavya@projecthub.local'],
    ['Neha Sharma', 'UI/UX Designer', 'Figma, CSS', 'neha@projecthub.local'],

    ['Arjun Mehta', 'Backend Developer', 'Python, Django', 'arjun@projecthub.local'],
    ['Priya Shah', 'Cloud Engineer', 'AWS, Docker', 'priya@projecthub.local'],
    ['Karan Joshi', 'Frontend Developer', 'React, TypeScript', 'karan@projecthub.local'],
    ['Sneha Patil', 'QA Engineer', 'Selenium, Testing', 'sneha@projecthub.local'],
    ['Vikram Rao', 'Database Developer', 'SQL, PostgreSQL', 'vikram@projecthub.local'],
    ['Ananya Desai', 'DevOps Engineer', 'Azure, CI/CD', 'ananya@projecthub.local'],

    ['Ishaan Kulkarni', 'AI/ML Developer', 'Python, Machine Learning', 'ishaan@projecthub.local'],
    ['Meera Joshi', 'AI Engineer', 'Python, TensorFlow', 'meera@projecthub.local'],
    ['Rahul Nair', 'Frontend Developer', 'React, CSS', 'rahul@projecthub.local'],
    ['Pooja Verma', 'QA Engineer', 'API Testing, Postman', 'pooja@projecthub.local'],
  ]

  const insertEmployee = db.prepare(`
    INSERT INTO employees (name, designation, technology_stack, email)
    VALUES (?, ?, ?, ?)
  `)

  employees.forEach(employee => insertEmployee.run(...employee))

  // 3. PROJECT MEMBERS AND BANDWIDTH
  const assignments = [
    // Project Alpha: 5 members
    [1, 1, 100], [1, 2, 100], [1, 3, 100], [1, 4, 85], [1, 5, 75],

    // Project Beta: 6 members
    [2, 6, 90], [2, 7, 80], [2, 8, 100],
    [2, 9, 85], [2, 10, 70], [2, 11, 95],

    // Project Gamma: 4 members
    [3, 12, 100], [3, 13, 80], [3, 14, 90], [3, 15, 75],
  ]

  const insertMember = db.prepare(`
    INSERT INTO project_members (project_id, employee_id, bandwidth)
    VALUES (?, ?, ?)
  `)

  assignments.forEach(assignment => insertMember.run(...assignment))

  // 4. SPRINTS
  const insertSprint = db.prepare(`
    INSERT INTO sprints (
      project_id, sprint_number, start_date, end_date,
      tasks_completed, total_tasks, qa_bugs, client_bugs, status
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)

  const sprintIds = {}

  for (let projectId = 1; projectId <= 3; projectId++) {
    sprintIds[projectId] = []

    for (let sprint = 1; sprint <= 5; sprint++) {
      const result = insertSprint.run(
        projectId,
        sprint,
        `2026-0${Math.min(sprint + 1, 9)}-01`,
        `2026-0${Math.min(sprint + 1, 9)}-14`,
        18 + sprint * 3,
        25 + sprint * 3,
        Math.max(1, 9 - sprint),
        Math.max(0, 4 - sprint),
        sprint === 5 ? 'In Progress' : 'Completed'
      )

      sprintIds[projectId].push(Number(result.lastInsertRowid))
    }
  }

  // 5. EMPLOYEE PERFORMANCE
  const insertPerformance = db.prepare(`
    INSERT INTO performance (
      employee_id, sprint_id, overall_rating,
      qa_rating, team_lead_rating, project_manager_rating, remarks
    )
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `)

  const memberAssignments = db.prepare(`
    SELECT project_id, employee_id
    FROM project_members
  `).all()

  memberAssignments.forEach(({ project_id, employee_id }) => {
    for (let sprint = 0; sprint < 5; sprint++) {
      const rating = Number(
        (2.4 + sprint * 0.25 + (employee_id % 3) * 0.1).toFixed(2)
      )

      insertPerformance.run(
        employee_id,
        sprintIds[project_id][sprint],
        rating,
        Math.min(5, Number((rating + 0.2).toFixed(2))),
        Math.min(5, Number((rating - 0.1).toFixed(2))),
        Math.min(5, Number((rating + 0.1).toFixed(2))),
        sprint === 4 ? 'Latest sprint performance' : 'Performance recorded'
      )
    }
  })

  // 6. RECENT ACTIVITIES
  const activities = [
    [1, 'Project Alpha - Sprint 5 updated successfully'],
    [2, 'Project Beta - New sprint progress recorded'],
    [3, 'Project Gamma - AI module development updated'],
    [1, 'New employee performance ratings submitted'],
  ]

  const insertActivity = db.prepare(`
    INSERT INTO activities (project_id, description)
    VALUES (?, ?)
  `)

  activities.forEach(activity => insertActivity.run(...activity))
})

seedDatabase()

console.log('----------------------------------')
console.log('ProjectHub sample data inserted!')
console.log('Projects: 3')
console.log('Employees: 15')
console.log('Project assignments: 15')
console.log('Sprints: 15')
console.log('Performance records: 75')
console.log('Activities: 4')
console.log('----------------------------------')

db.close()
