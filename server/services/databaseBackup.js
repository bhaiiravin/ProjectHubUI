import { randomUUID } from 'node:crypto'
import { access, mkdir, stat } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import Database from 'better-sqlite3'
import db, { databasePath } from '../database/db.js'

export class DatabaseBackupError extends Error {
  constructor(message, cause) {
    super(message, { cause })
    this.name = 'DatabaseBackupError'
  }
}

function backupTimestamp() {
  return new Date().toISOString().replace(/[:.]/g, '-')
}

function resolveBackupDirectory() {
  return process.env.PROJECTHUB_BACKUP_DIR
    ? path.resolve(process.env.PROJECTHUB_BACKUP_DIR)
    : path.join(path.dirname(databasePath), 'backups')
}

async function verifyBackup(backupPath) {
  const fileInfo = await stat(backupPath)
  if (!fileInfo.isFile() || fileInfo.size === 0) {
    throw new DatabaseBackupError('SQLite backup file is missing or empty')
  }

  await access(backupPath)
  const backupDb = new Database(backupPath, { readonly: true, fileMustExist: true })

  try {
    const integrity = backupDb.pragma('integrity_check')
    const valid = integrity.length > 0 && integrity.every((row) => {
      const value = Object.values(row)[0]
      return String(value).toLowerCase() === 'ok'
    })

    if (!valid) {
      throw new DatabaseBackupError(`SQLite backup integrity check failed: ${JSON.stringify(integrity)}`)
    }

    return { size: fileInfo.size, integrity: 'ok' }
  } finally {
    backupDb.close()
  }
}

/**
 * Creates a native SQLite backup and proves the resulting file can be read.
 * Callers must await this before beginning any import write.
 */
export async function createVerifiedDatabaseBackup({
  database = db,
  backupDirectory = resolveBackupDirectory(),
  reason = 'import',
  logger = console,
} = {}) {
  const filename = `projecthub-pre-${reason}-${backupTimestamp()}-${randomUUID()}.db`
  const backupPath = path.join(backupDirectory, filename)

  try {
    await mkdir(backupDirectory, { recursive: true })
    logger.info(`[backup] Creating native SQLite backup: ${filename}`)
    await database.backup(backupPath)

    const verification = await verifyBackup(backupPath)
    logger.info(`[backup] Verified ${filename}: integrity=${verification.integrity}, bytes=${verification.size}`)

    return {
      filename,
      path: backupPath,
      verified: true,
      ...verification,
    }
  } catch (error) {
    logger.error(`[backup] Backup or verification failed for ${filename}: ${error.message}`)
    throw new DatabaseBackupError('Unable to create a verified SQLite backup', error)
  }
}
