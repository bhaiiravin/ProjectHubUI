import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import ExcelJS from 'exceljs'
import JSZip from 'jszip'

const root = process.cwd()
const outputDirectory = path.join(root, 'export-verification')
const endpoint = 'http://127.0.0.1:9222'
await mkdir(outputDirectory, { recursive: true })

const target = await fetch(`${endpoint}/json/new?${encodeURIComponent('http://127.0.0.1:4173')}`, { method: 'PUT' }).then((response) => response.json())
const socket = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }) })
let sequence = 0
const pending = new Map()
const consoleProblems = []
socket.addEventListener('message', async (event) => {
  const payload = typeof event.data === 'string' ? event.data : await event.data.text()
  const message = JSON.parse(payload)
  if (message.id) pending.get(message.id)?.(message)
  if (message.method === 'Runtime.exceptionThrown') consoleProblems.push(message.params.exceptionDetails.text || 'Runtime exception')
  if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') consoleProblems.push(message.params.entry.text)
  if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
    consoleProblems.push(message.params.args.map((argument) => argument.description || argument.value || argument.type).join(' '))
  }
})
const call = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++sequence
  pending.set(id, (message) => {
    pending.delete(id)
    if (message.error) reject(new Error(message.error.message))
    else resolve(message.result)
  })
  socket.send(JSON.stringify({ id, method, params }))
})
const evaluate = async (expression) => {
  const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text)
  return result.result.value
}
const waitFor = async (expression, label) => {
  const deadline = Date.now() + 15_000
  while (Date.now() < deadline) {
    if (await evaluate(`Boolean(${expression})`)) return
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  throw new Error(`Timed out waiting for ${label}`)
}
const clickByText = async (text) => evaluate(`(() => { const item = [...document.querySelectorAll('button')].find((button) => button.textContent.trim().includes(${JSON.stringify(text)})); if (!item) return false; item.click(); return true })()`)
const waitForFileCount = async (count) => {
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    const files = (await readdir(outputDirectory)).filter((file) => /\.(xlsx|pdf)$/i.test(file))
    if (files.length >= count) return files
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  const exportError = await evaluate("document.querySelector('.export-error')?.textContent || ''")
  throw new Error(`Timed out waiting for a browser download. ${exportError} ${consoleProblems.join(' | ')}`)
}
const screenshot = async (name, width, height) => {
  await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width <= 430 })
  await new Promise((resolve) => setTimeout(resolve, 250))
  const overflow = await evaluate('document.documentElement.scrollWidth <= window.innerWidth')
  const image = await call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  await writeFile(path.join(outputDirectory, name), Buffer.from(image.data, 'base64'))
  if (!overflow) throw new Error(`Horizontal page overflow at ${width}x${height}.`)
}

await call('Page.enable')
await call('Runtime.enable')
await call('Log.enable')
await call('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: outputDirectory, eventsEnabled: true })
await waitFor("document.querySelector('.sidebar-navigation')", 'application shell')
await clickByText('Projects')
await waitFor("document.querySelector('.company-project-card')", 'projects')
await evaluate("document.querySelector('.company-project-card').click()")
await waitFor("document.querySelector('.project-dashboard')", 'project dashboard')

for (const [name, width, height] of [
  ['dashboard-1920x1080.png', 1920, 1080], ['dashboard-1600x900.png', 1600, 900], ['dashboard-1366x768.png', 1366, 768],
  ['dashboard-1024x768.png', 1024, 768], ['dashboard-768x1024.png', 768, 1024], ['dashboard-430x932.png', 430, 932],
  ['dashboard-390x844.png', 390, 844], ['dashboard-375x812.png', 375, 812],
]) await screenshot(name, width, height)

let expectedFiles = 0
await clickByText('Export')
await clickByText('Export as Excel')
await waitForFileCount(++expectedFiles)
await waitFor("!document.querySelector('.export-trigger')?.disabled", 'project Excel export completion')
await clickByText('Export')
await clickByText('Export as PDF')
await waitForFileCount(++expectedFiles)
await waitFor("!document.querySelector('.export-trigger')?.disabled", 'project PDF export completion')

await evaluate("document.querySelector('.member-view-button')?.click()")
await waitFor("document.querySelector('.member-performance-page')", 'individual performance profile')
for (const [name, width, height] of [['profile-1024x768.png', 1024, 768], ['profile-390x844.png', 390, 844]]) await screenshot(name, width, height)
await clickByText('Export')
await clickByText('Export as Excel')
await waitForFileCount(++expectedFiles)
await waitFor("!document.querySelector('.export-trigger')?.disabled", 'performance Excel export completion')
await clickByText('Export')
await clickByText('Export as PDF')
await waitForFileCount(++expectedFiles)
await waitFor("!document.querySelector('.export-trigger')?.disabled", 'performance PDF export completion')

const files = (await readdir(outputDirectory)).filter((file) => /\.(xlsx|pdf)$/i.test(file)).sort()
const xlsxFiles = files.filter((file) => file.endsWith('.xlsx'))
const pdfFiles = files.filter((file) => file.endsWith('.pdf'))
if (xlsxFiles.length !== 2 || pdfFiles.length !== 2) throw new Error(`Expected 2 XLSX and 2 PDF files; found ${files.join(', ')}`)
const workbookChecks = []
for (const file of xlsxFiles) {
  const bytes = await readFile(path.join(outputDirectory, file))
  if (bytes.subarray(0, 4).toString('binary') !== 'PK\x03\x04') throw new Error(`${file} does not have an XLSX ZIP signature.`)
  const zip = await JSZip.loadAsync(bytes)
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(bytes)
  const images = Object.keys(zip.files).filter((entry) => /^xl\/media\/image\d+\.png$/.test(entry))
  workbookChecks.push({ file, sheets: workbook.worksheets.map((sheet) => sheet.name), embeddedPngCharts: images.length, zipEntries: Object.keys(zip.files).length })
}
const pdfChecks = []
for (const file of pdfFiles) {
  const bytes = await readFile(path.join(outputDirectory, file))
  if (bytes.subarray(0, 4).toString() !== '%PDF') throw new Error(`${file} does not have a PDF signature.`)
  pdfChecks.push({ file, bytes: bytes.length, pages: (bytes.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length })
}
const report = { files, workbookChecks, pdfChecks, consoleProblems }
await writeFile(path.join(outputDirectory, 'verification.json'), `${JSON.stringify(report, null, 2)}\n`)
if (consoleProblems.length) throw new Error(`Browser console errors: ${consoleProblems.join(' | ')}`)
socket.close()
console.log(JSON.stringify(report, null, 2))
