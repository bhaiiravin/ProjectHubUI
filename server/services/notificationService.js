import db from '../database/db.js'

const checkExistingNotification = db.prepare(`
  SELECT 1 FROM notifications
  WHERE project_id = ?
    AND sprint_number = ?
    AND description = ?
`)

const insertNotification = db.prepare(`
  INSERT INTO notifications (project_id, sprint_number, description, is_read, created_at)
  VALUES (?, ?, ?, 0, ?)
`)

/**
 * Inserts a notification only if an identical notification does not already exist.
 * Ensures project name, sprint number, and status are clearly stated.
 */
export function recordNotification({
  projectId,
  sprintNumber,
  projectName,
  eventType, // 'success' | 'validation_failed' | 'import_failed' | 'retry' | 'duplicate_skipped'
  description,
  createdAt = new Date().toISOString(),
}) {
  if (!projectId || !sprintNumber) return false

  let finalDescription = description
  if (!finalDescription) {
    const proj = projectName || `Project ${projectId}`
    switch (eventType) {
      case 'success':
        finalDescription = `New sprint ${sprintNumber} imported for ${proj}`
        break
      case 'validation_failed':
        finalDescription = `Sprint ${sprintNumber} validation failed for ${proj}`
        break
      case 'import_failed':
        finalDescription = `Sprint ${sprintNumber} import failed for ${proj}`
        break
      case 'retry':
        finalDescription = `Sprint ${sprintNumber} import retry for ${proj}`
        break
      case 'duplicate_skipped':
        finalDescription = `Sprint ${sprintNumber} duplicate submission skipped for ${proj}`
        break
      default:
        finalDescription = `Sprint ${sprintNumber} update for ${proj}`
    }
  }

  // Deduplication check: Avoid repeated notifications for the same event
  const exists = checkExistingNotification.get(projectId, sprintNumber, finalDescription)
  if (exists) {
    return false
  }

  try {
    insertNotification.run(projectId, sprintNumber, finalDescription, createdAt)
    return true
  } catch (err) {
    console.error('[notification] Failed to record notification:', err.message)
    return false
  }
}

export default {
  recordNotification,
}
