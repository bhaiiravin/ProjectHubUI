/**
 * ProjectHub – Microsoft Forms Excel Column Mapping Definition
 * 
 * Maps the 186 columns of 'OfficeForms.Table' in 'ProjectHub – Sprint & Release Update Form.xlsx'
 * to the payload format expected by POST /api/sprint-submissions.
 */

/**
 * Sanitizes header and cell text by normalizing whitespace,
 * replacing non-breaking spaces (\u00A0), and trimming.
 */
export function cleanText(value) {
  if (value === undefined || value === null) return null
  const str = String(value).replace(/\u00A0/g, ' ').replace(/\s+/g, ' ').trim()
  return str.length > 0 ? str : null
}

/**
 * Parses rating string like '4 – Very Good' or number 4 into a float from 0 to 5.
 */
export function parseRating(value) {
  if (value === undefined || value === null) return 0
  if (typeof value === 'number') {
    return Math.min(5, Math.max(0, value))
  }
  const cleaned = cleanText(value)
  if (!cleaned) return 0
  const match = cleaned.match(/^(\d+(?:\.\d+)?)/)
  if (match) {
    const num = parseFloat(match[1])
    return Math.min(5, Math.max(0, num))
  }
  return 0
}

/**
 * Converts Excel serial dates, Date objects, or date strings into 'YYYY-MM-DD'.
 */
export function toISODate(value) {
  if (!value) return null
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null
    return value.toISOString().slice(0, 10)
  }
  if (typeof value === 'number') {
    // Excel serial date to milliseconds
    const ms = Math.round((value - 25569) * 86400 * 1000)
    const date = new Date(ms)
    return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10)
  }
  const cleaned = cleanText(value)
  if (!cleaned) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(cleaned)) {
    const parsedIsoDate = new Date(`${cleaned}T00:00:00.000Z`)
    return Number.isNaN(parsedIsoDate.getTime()) || parsedIsoDate.toISOString().slice(0, 10) !== cleaned
      ? null
      : cleaned
  }
  const parsed = new Date(cleaned)
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10)
}

/**
 * Combines date value and time value into an ISO-8601 datetime string.
 */
export function toISODateTime(dateVal, timeVal) {
  const dateStr = toISODate(dateVal)
  if (!dateStr) return null

  let hours = 0
  let minutes = 0
  let seconds = 0
  let hasValidTime = true

  if (timeVal instanceof Date) {
    hours = timeVal.getUTCHours()
    minutes = timeVal.getUTCMinutes()
    seconds = timeVal.getUTCSeconds()
  } else if (typeof timeVal === 'number') {
    // Fraction of a day
    const totalSeconds = Math.round((timeVal % 1) * 86400)
    hours = Math.floor(totalSeconds / 3600)
    minutes = Math.floor((totalSeconds % 3600) / 60)
    seconds = totalSeconds % 60
  } else if (typeof timeVal === 'string') {
    const cleaned = cleanText(timeVal)
    if (cleaned) {
      // Handle formats like '10:00 PM', '10 PM', '10PM', '7:30 PM', '19:30', '12:00 AM'
      const match = cleaned.match(/^(\d{1,2})(?::(\d{1,2}))?(?::(\d{1,2}))?\s*(AM|PM)?$/i)
      if (match) {
        hours = parseInt(match[1], 10)
        minutes = match[2] ? parseInt(match[2], 10) : 0
        seconds = match[3] ? parseInt(match[3], 10) : 0
        const mer = match[4] ? match[4].toUpperCase() : null
        if (minutes > 59 || seconds > 59 || (mer && (hours < 1 || hours > 12)) || (!mer && hours > 23)) {
          hasValidTime = false
        } else {
          if (mer === 'PM' && hours < 12) hours += 12
          if (mer === 'AM' && hours === 12) hours = 0
        }
      } else {
        hasValidTime = false
      }
    }
  }

  if (!hasValidTime) return null

  const pad = (n) => String(n).padStart(2, '0')
  return `${dateStr}T${pad(hours)}:${pad(minutes)}:${pad(seconds)}+05:30`
}

/**
 * Column indices (1-based for ExcelJS row.getCell(colNumber))
 */
export const GLOBAL_COLUMNS = {
  id: 1,
  startTime: 2,
  completionTime: 3,
  email: 4,
  name: 5,
  projectManager: 6,
  submittedBy: 7,
  submissionDate: 8,
  selectProject: 9,
}

/**
 * Project configurations with database IDs and exact 1-based Excel column offsets.
 */
export const PROJECT_CONFIGS = {
  'Project Alpha': {
    projectId: 1,
    name: 'Project Alpha',
    sprint: {
      name: 10,
      number: 11,
      startDate: 12,
      endDate: 13,
      status: 14,
      objective: 15,
      summary: 16,
      tasksPlanned: 25,
      tasksCompleted: 26,
      qaBugs: 27,
      clientBugs: 28,
      escalations: 29,
      escalationDetails: 30,
      deliveryRemarks: 31,
      clientFeedback: 32,
    },
    report: {
      releaseName: 17,
      deploymentEnvironment: 18,
      deploymentDate: 19,
      deploymentTime: 20,
      deploymentStatus: 21,
      deploymentDescription: 22,
      releaseNotes: 23,
      deploymentIssues: 24,
      keyAchievements: 63,
      majorChallenges: 64,
      dependenciesBlockers: 65,
      pendingDeliverables: 66,
      nextSprintPlan: 67,
      managementComments: 68,
    },
    employees: [
      { name: 'Aditi Deshmukh', nameCol: 33, overallCol: 34, qaCol: 35, leadCol: 36, pmCol: 37, remarksCol: 38 },
      { name: 'Siddharth Kulkarni', nameCol: 39, overallCol: 40, qaCol: 41, leadCol: 42, pmCol: 43, remarksCol: 44 },
      { name: 'Nikhil Joshi', nameCol: 45, overallCol: 46, qaCol: 47, leadCol: 48, pmCol: 49, remarksCol: 50 },
      { name: 'Kavya Menon', nameCol: 51, overallCol: 52, qaCol: 53, leadCol: 54, pmCol: 55, remarksCol: 56 },
      { name: 'Neha Sharma', nameCol: 57, overallCol: 58, qaCol: 59, leadCol: 60, pmCol: 61, remarksCol: 62 },
    ],
  },

  'Project Beta': {
    projectId: 2,
    name: 'Project Beta',
    sprint: {
      name: 69,
      number: 70,
      startDate: 71,
      endDate: 72,
      status: 73,
      objective: 74,
      summary: 75,
      tasksPlanned: 84,
      tasksCompleted: 85,
      qaBugs: 86,
      clientBugs: 87,
      escalations: 88,
      escalationDetails: 89,
      deliveryRemarks: 90,
      clientFeedback: 91,
    },
    report: {
      releaseName: 76,
      deploymentEnvironment: 77,
      deploymentDate: 78,
      deploymentTime: 79,
      deploymentStatus: 80,
      deploymentDescription: 81,
      releaseNotes: 82,
      deploymentIssues: 83,
      keyAchievements: 128,
      majorChallenges: 129,
      dependenciesBlockers: 130,
      pendingDeliverables: 131,
      nextSprintPlan: 132,
      managementComments: 133,
    },
    employees: [
      { name: 'Arjun Mehta', nameCol: 92, overallCol: 93, qaCol: 94, leadCol: 95, pmCol: 96, remarksCol: 97 },
      { name: 'Priya Shah', nameCol: 98, overallCol: 99, qaCol: 100, leadCol: 101, pmCol: 102, remarksCol: 103 },
      { name: 'Karan Joshi', nameCol: 104, overallCol: 105, qaCol: 106, leadCol: 107, pmCol: 108, remarksCol: 109 },
      { name: 'Sneha Patil', nameCol: 110, overallCol: 111, qaCol: 112, leadCol: 113, pmCol: 114, remarksCol: 115 },
      { name: 'Vikram Rao', nameCol: 116, overallCol: 117, qaCol: 118, leadCol: 119, pmCol: 120, remarksCol: 121 },
      { name: 'Ananya Desai', nameCol: 122, overallCol: 123, qaCol: 124, leadCol: 125, pmCol: 126, remarksCol: 127 },
    ],
  },

  'Project Gamma': {
    projectId: 3,
    name: 'Project Gamma',
    sprint: {
      name: 134,
      number: 135,
      startDate: 136,
      endDate: 137,
      status: 138,
      objective: 139,
      summary: 140,
      tasksPlanned: 149,
      tasksCompleted: 150,
      qaBugs: 151,
      clientBugs: 152,
      escalations: 153,
      escalationDetails: 154,
      deliveryRemarks: 155,
      clientFeedback: 156,
    },
    report: {
      releaseName: 141,
      deploymentEnvironment: 142,
      deploymentDate: 143,
      deploymentTime: 144,
      deploymentStatus: 145,
      deploymentDescription: 146,
      releaseNotes: 147,
      deploymentIssues: 148,
      keyAchievements: 181,
      majorChallenges: 182,
      dependenciesBlockers: 183,
      pendingDeliverables: 184,
      nextSprintPlan: 185,
      managementComments: 186,
    },
    employees: [
      { name: 'Ishaan Kulkarni', nameCol: 157, overallCol: 158, qaCol: 159, leadCol: 160, pmCol: 161, remarksCol: 162 },
      { name: 'Meera Joshi', nameCol: 163, overallCol: 164, qaCol: 165, leadCol: 166, pmCol: 167, remarksCol: 168 },
      { name: 'Rahul Nair', nameCol: 169, overallCol: 170, qaCol: 171, leadCol: 172, pmCol: 173, remarksCol: 174 },
      { name: 'Pooja Verma', nameCol: 175, overallCol: 176, qaCol: 177, leadCol: 178, pmCol: 179, remarksCol: 180 },
    ],
  },
}
