import express from 'express'
import db from '../database/db.js'

const router = express.Router()

// Get all notifications, newest first
router.get('/', (req, res) => {
  try {
    const notifications = db.prepare(`
      SELECT
        n.id,
        n.project_id AS projectId,
        p.name AS projectName,
        n.sprint_number AS sprintNumber,
        n.description,
        n.is_read AS isRead,
        n.created_at AS createdAt
      FROM notifications n
      JOIN projects p ON p.id = n.project_id
      ORDER BY n.created_at DESC, n.id DESC
    `).all()
    const unreadCount = db.prepare(`
      SELECT COUNT(*) AS count
      FROM notifications
      WHERE is_read = 0
    `).get().count

    res.json({ success: true, notifications, unreadCount })
  } catch (error) {
    console.error('Failed to fetch notifications:', error)
    res.status(500).json({ success: false, message: error.message })
  }
})

// Mark every unread notification as read.
router.post('/mark-all-read', (req, res) => {
  try {
    const result = db.prepare(`
      UPDATE notifications
      SET is_read = 1
      WHERE is_read = 0
    `).run()

    res.json({ success: true, updatedCount: result.changes })
  } catch (error) {
    console.error('Failed to mark all notifications read:', error)
    res.status(500).json({ success: false, message: error.message })
  }
})

// Mark a notification as read
router.post('/:id/mark-read', (req, res) => {
  const id = Number(req.params.id)
  if (!Number.isSafeInteger(id) || id <= 0) {
    return res.status(400).json({ success: false, message: 'Invalid notification id' })
  }
  try {
    const result = db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ?').run(id)
    if (result.changes === 0) {
      return res.status(404).json({ success: false, message: 'Notification not found' })
    }

    res.json({ success: true, updatedCount: result.changes })
  } catch (error) {
    console.error('Failed to mark notification read:', error)
    res.status(500).json({ success: false, message: error.message })
  }
})

export default router
