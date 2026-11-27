
import Database from 'better-sqlite3'
import path from 'path'
import process from 'node:process'
import { fileURLToPath } from 'url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const configuredDatabasePath = process.env.PROJECTHUB_DB_PATH
const databasePath = configuredDatabasePath
  ? path.resolve(configuredDatabasePath)
  : path.join(__dirname, 'projecthub.db')

export { databasePath }

// Create or connect to SQLite database
const db = new Database(databasePath)

// Enable foreign key relationships
db.pragma('foreign_keys = ON')
db.pragma('busy_timeout = 5000')

// Create database tables
db.exec(`
  CREATE TABLE IF NOT EXISTS projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    category TEXT,
    manager TEXT,
    status TEXT DEFAULT 'Active',
    progress INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS employees (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    designation TEXT,
    technology_stack TEXT,
    email TEXT UNIQUE,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS project_members (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER,
    employee_id INTEGER,
    bandwidth INTEGER DEFAULT 0,
    FOREIGN KEY (project_id) REFERENCES projects(id),
    FOREIGN KEY (employee_id) REFERENCES employees(id),
    UNIQUE(project_id, employee_id)
  );

  CREATE TABLE IF NOT EXISTS sprints (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER,
    sprint_number INTEGER NOT NULL,
    start_date TEXT,
    end_date TEXT,
    tasks_completed INTEGER DEFAULT 0,
    total_tasks INTEGER DEFAULT 0,
    qa_bugs INTEGER DEFAULT 0,
    client_bugs INTEGER DEFAULT 0,
    status TEXT DEFAULT 'In Progress',
    FOREIGN KEY (project_id) REFERENCES projects(id)
  );

  CREATE TABLE IF NOT EXISTS performance (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    employee_id INTEGER,
    sprint_id INTEGER,
    overall_rating REAL DEFAULT 0,
    qa_rating REAL DEFAULT 0,
    team_lead_rating REAL DEFAULT 0,
    project_manager_rating REAL DEFAULT 0,
    remarks TEXT,
    FOREIGN KEY (employee_id) REFERENCES employees(id),
    FOREIGN KEY (sprint_id) REFERENCES sprints(id),
    UNIQUE(employee_id, sprint_id)
  );

  CREATE TABLE IF NOT EXISTS activities (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER,
    description TEXT NOT NULL,
    activity_time DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (project_id) REFERENCES projects(id)
  );

  CREATE TABLE IF NOT EXISTS sprint_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sprint_id INTEGER NOT NULL UNIQUE,
    release_name TEXT,
    release_version TEXT,
    deployment_environment TEXT,
    deployment_at TEXT,
    deployment_status TEXT,
    deployment_description TEXT,
    release_notes TEXT,
    deployment_issues TEXT,
    key_achievements TEXT,
    major_challenges TEXT,
    dependencies_blockers TEXT,
    pending_deliverables TEXT,
    next_sprint_plan TEXT,
    client_feedback TEXT,
    management_comments TEXT,
    submission_reference TEXT NOT NULL UNIQUE,
    submitted_at TEXT,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (sprint_id) REFERENCES sprints(id)
  );

  CREATE TABLE IF NOT EXISTS data_import_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    submission_reference TEXT NOT NULL UNIQUE,
    project_id INTEGER,
    sprint_id INTEGER,
    sprint_number INTEGER,
    submitted_by TEXT,
    submission_date TEXT,
    import_status TEXT NOT NULL,
    error_details TEXT,
    retry_count INTEGER NOT NULL DEFAULT 0,
    last_retry_at TEXT,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (project_id) REFERENCES projects(id),
    FOREIGN KEY (sprint_id) REFERENCES sprints(id),
    CHECK (import_status IN ('imported', 'failed')),
    CHECK (retry_count >= 0)
  );

  CREATE TABLE IF NOT EXISTS data_export_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    export_reference TEXT NOT NULL UNIQUE,
    project_id INTEGER,
    requested_by TEXT,
    requested_at TEXT,
    export_type TEXT NOT NULL,
    export_format TEXT,
    export_status TEXT NOT NULL,
    file_name TEXT,
    error_details TEXT,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (project_id) REFERENCES projects(id),
    CHECK (export_status IN ('completed', 'failed'))
  );

  CREATE UNIQUE INDEX IF NOT EXISTS idx_sprints_project_sprint_number
    ON sprints(project_id, sprint_number);

  CREATE INDEX IF NOT EXISTS idx_data_import_logs_project_submitted_at
    ON data_import_logs(project_id, submission_date DESC);

  CREATE INDEX IF NOT EXISTS idx_data_import_logs_status_created_at
    ON data_import_logs(import_status, created_at DESC);

  CREATE INDEX IF NOT EXISTS idx_data_export_logs_project_requested_at
    ON data_export_logs(project_id, requested_at DESC);

  CREATE INDEX IF NOT EXISTS idx_data_export_logs_status_created_at
    ON data_export_logs(export_status, created_at DESC);
`)

// Non-destructive migration: keeps the legacy `failed` import status while
// recording whether the failure came from source-data validation or import IO.
try {
  db.exec("ALTER TABLE data_import_logs ADD COLUMN failure_type TEXT")
} catch (error) {
  if (!String(error.message).includes('duplicate column name')) throw error
}

for (const migration of [
  'ALTER TABLE sprint_reports ADD COLUMN sprint_objectives TEXT',
  'ALTER TABLE sprint_reports ADD COLUMN sprint_summary TEXT',
  'ALTER TABLE sprint_reports ADD COLUMN escalation_details TEXT',
]) {
  try {
    db.exec(migration)
  } catch (error) {
    if (!String(error.message).includes('duplicate column name')) throw error
  }
}

console.log('ProjectHub SQLite database connected successfully!')

export default db

// Notifications table for UI alerts
db.exec(`
  CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    sprint_number INTEGER NOT NULL,
    description TEXT NOT NULL,
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (project_id) REFERENCES projects(id)
  );
  CREATE INDEX IF NOT EXISTS idx_notifications_project ON notifications(project_id);
  CREATE INDEX IF NOT EXISTS idx_notifications_unread ON notifications(is_read);
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS import_submission_overrides (
    submission_reference TEXT PRIMARY KEY,
    original_payload TEXT,
    corrected_payload TEXT,
    previous_error TEXT,
    validation_errors TEXT,
    corrected_by TEXT,
    correction_count INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (submission_reference) REFERENCES data_import_logs(submission_reference),
    CHECK (correction_count >= 0)
  );

  CREATE TABLE IF NOT EXISTS import_retry_attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    submission_reference TEXT NOT NULL,
    event_type TEXT NOT NULL,
    outcome TEXT NOT NULL,
    error_details TEXT,
    payload_snapshot TEXT,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (submission_reference) REFERENCES data_import_logs(submission_reference)
  );

  CREATE INDEX IF NOT EXISTS idx_import_retry_attempts_reference_created
    ON import_retry_attempts(submission_reference, created_at DESC, id DESC);
`)

// Earlier workbook validation failures were surfaced only as notifications.
// Preserve those audit events in the new Import History without changing any
// sprint, report, or notification record. The notification ID makes this
// idempotent across restarts and prevents duplicate history entries.
const legacyValidationNotifications = db.prepare(`
  SELECT id, project_id, sprint_number, description, created_at
  FROM notifications
  WHERE description LIKE 'Sprint % validation failed for %: %'
`)
const insertLegacyValidationIssue = db.prepare(`
  INSERT OR IGNORE INTO data_import_logs (
    submission_reference, project_id, sprint_number, submission_date,
    import_status, error_details, failure_type
  ) VALUES (?, ?, ?, ?, 'failed', ?, 'validation')
`)
db.transaction(() => {
  for (const notification of legacyValidationNotifications.all()) {
    const separatorIndex = notification.description.indexOf(': ')
    const errorDetails = separatorIndex >= 0
      ? notification.description.slice(separatorIndex + 2)
      : notification.description
    insertLegacyValidationIssue.run(
      `notification-validation-${notification.id}`,
      notification.project_id,
      notification.sprint_number,
      notification.created_at,
      errorDetails,
    )
  }
})()
