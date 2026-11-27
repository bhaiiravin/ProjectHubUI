
import express from 'express'
import cors from 'cors'
import process from 'node:process'
import db from './database/db.js'
import projectRoutes, { getCompanyOverview } from './routes/projectRoutes.js'
import notificationRoutes from './routes/notificationRoutes.js'
import sprintSubmissionRoutes from './routes/sprintSubmissionRoutes.js'
import { startPollingScheduler, stopPollingScheduler } from './services/pollingScheduler.js'


const app = express()
const PORT = Number(process.env.PORT) || 5000

// Middleware
app.use(cors())
app.use(express.json())
app.get('/api/company-overview', getCompanyOverview)
app.use('/api/projects', projectRoutes)
app.use('/api/notifications', notificationRoutes)
app.use('/api/sprint-submissions', sprintSubmissionRoutes)


// Test backend route
app.get('/', (req, res) => {
  res.json({
    success: true,
    message: 'ProjectHub Backend is running successfully!'
  })
})

// Backend health check
app.get('/api/health', (req, res) => {
  res.json({
    status: 'OK',
    message: 'ProjectHub API is working'
  })
})

// Database connection check
app.get('/api/db-status', (req, res) => {
  try {
    const tables = db.prepare(`
      SELECT name FROM sqlite_master
      WHERE type = 'table'
      AND name NOT LIKE 'sqlite_%'
    `).all()

    res.json({
      success: true,
      message: 'Database connected successfully!',
      tables: tables.map(table => table.name)
    })
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    })
  }
})

// Start backend server
const server = app.listen(PORT, () => {
  console.log(`ProjectHub Backend running at http://localhost:${PORT}`)
  startPollingScheduler({ port: PORT })
})

function shutdown(signal) {
  console.log(`Received ${signal}; stopping Excel polling scheduler.`)
  stopPollingScheduler()
  server.close(() => process.exit(0))
}

process.once('SIGINT', () => shutdown('SIGINT'))
process.once('SIGTERM', () => shutdown('SIGTERM'))
