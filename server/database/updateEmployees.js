
import process from 'node:process'
import db from './db.js'

const replacements = [
  ['Radhika Kothari', 'Aditi Deshmukh'],
  ['Malay Pramanik', 'Siddharth Kulkarni'],
  ['Amit Kukde', 'Nikhil Joshi'],
  ['Harshal Supare', 'Kavya Menon'],
]

const updateEmployees = db.transaction(() => {
  const update = db.prepare(`
    UPDATE employees
    SET name = ?, email = ?
    WHERE name = ?
  `)

  for (const [oldName, newName] of replacements) {
    const result = update.run(
      newName,
      `${newName.toLowerCase().replaceAll(' ', '.')}@projecthub.local`,
      oldName
    )

    if (result.changes === 0) {
      throw new Error(`Employee not found: ${oldName}`)
    }

    console.log(`${oldName} → ${newName}`)
  }
})

try {
  updateEmployees()
  console.log('All employee names updated successfully!')
} catch (error) {
  console.error('Update failed:', error.message)
  process.exitCode = 1
} finally {
  db.close()
}
