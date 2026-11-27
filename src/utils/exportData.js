import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import { jsPDF } from 'jspdf'
import autoTable from 'jspdf-autotable'

export function formatDeploymentDate(value) {
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  }).format(date)
}

function safeFilePart(value) {
  return String(value || 'projecthub')
    .trim()
    .replace(/[^a-z0-9]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase() || 'projecthub'
}

export function exportFileName(parts, extension) {
  const dateParts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date())
  const date = Object.fromEntries(dateParts.map(({ type, value }) => [type, value]))
  const exportDate = `${date.year}-${date.month}-${date.day}`
  return `${parts.map(safeFilePart).filter(Boolean).join('-') || 'projecthub'}-${exportDate}.${extension}`
}

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const PDF_MIME = 'application/pdf'

function downloadBlob(blob, fileName) {
  if (!(blob instanceof Blob) || blob.size === 0) throw new Error('The export file could not be generated.')
  if (typeof document === 'undefined' || typeof URL?.createObjectURL !== 'function') {
    throw new Error('Downloading exports is not supported in this browser.')
  }
  // Legacy Edge and IE do not support the anchor download mechanism.
  if (typeof navigator !== 'undefined' && navigator.msSaveOrOpenBlob) {
    navigator.msSaveOrOpenBlob(blob, fileName)
    return { fileName, size: blob.size, type: blob.type }
  }
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName.endsWith('.xlsx') || fileName.endsWith('.pdf') ? fileName : `${fileName}`
  anchor.style.display = 'none'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  // Safari can begin reading the object URL after the click task, so don't revoke it
  // immediately. This is intentionally long enough for the browser to claim the Blob.
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
  return { fileName, size: blob.size, type: blob.type }
}

function displayValue(value) {
  if (value === null || value === undefined || value === '') return 'Not recorded'
  return value
}

function normalizedRows(rows, headers) {
  if (rows?.length) return rows.map((row) => headers.map((header) => displayValue(row[header.key])))
  return [[headers.length === 1 ? 'No records available' : 'No records available', ...Array(Math.max(0, headers.length - 1)).fill('')]]
}

function paintChartToPng(chart) {
  if (typeof document === 'undefined') throw new Error('Chart generation requires a browser canvas.')
  const canvas = document.createElement('canvas')
  canvas.width = 1280
  canvas.height = 680
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Your browser could not create an Excel chart image.')
  const labels = chart.labels || []
  const series = chart.series || []
  if (!labels.length || !series.length || !series.some((entry) => entry.values?.some((value) => Number.isFinite(Number(value))))) {
    throw new Error(`The chart “${chart.title || 'Analytics'}” has no recorded data.`)
  }
  const width = canvas.width
  const height = canvas.height
  const left = 100
  const right = width - 52
  const top = 118
  const bottom = height - 112
  const plotHeight = bottom - top
  const plotWidth = right - left
  const max = Math.max(1, Number(chart.max) || 0, ...series.flatMap((entry) => entry.values || []).map((value) => Number(value) || 0))
  const colors = ['#e66f29', '#3975a7', '#8e5bc2', '#25826d', '#c95770']
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, width, height)
  context.fillStyle = '#2b211c'
  context.font = '700 30px Arial'
  context.fillText(chart.title || 'ProjectHub analytics', 52, 56)
  context.fillStyle = '#6e625c'
  context.font = '18px Arial'
  context.fillText(chart.axisLabel || 'Recorded project data', 52, 84)
  context.strokeStyle = '#dcd4cc'
  context.fillStyle = '#746960'
  context.font = '16px Arial'
  for (let step = 0; step <= 5; step += 1) {
    const y = bottom - (plotHeight * step / 5)
    context.beginPath()
    context.moveTo(left, y)
    context.lineTo(right, y)
    context.stroke()
    context.fillText(String(Math.round(max * step * 100 / 5) / 100), 88 - context.measureText(String(Math.round(max * step * 100 / 5) / 100)).width, y + 5)
  }
  const group = plotWidth / labels.length
  if (chart.type === 'line') {
    series.forEach((entry, seriesIndex) => {
      context.strokeStyle = colors[seriesIndex % colors.length]
      context.fillStyle = colors[seriesIndex % colors.length]
      context.lineWidth = 4
      context.beginPath()
      ;(entry.values || []).forEach((rawValue, index) => {
        const x = left + group * index + group / 2
        const y = bottom - (Math.max(0, Number(rawValue) || 0) / max) * plotHeight
        if (index === 0) context.moveTo(x, y)
        else context.lineTo(x, y)
      })
      context.stroke()
      ;(entry.values || []).forEach((rawValue, index) => {
        const x = left + group * index + group / 2
        const y = bottom - (Math.max(0, Number(rawValue) || 0) / max) * plotHeight
        context.beginPath(); context.arc(x, y, 6, 0, Math.PI * 2); context.fill()
      })
    })
  } else {
    const barWidth = Math.max(10, Math.min(58, (group - 22) / series.length))
    series.forEach((entry, seriesIndex) => {
      context.fillStyle = colors[seriesIndex % colors.length]
      ;(entry.values || []).forEach((rawValue, index) => {
        const value = Math.max(0, Number(rawValue) || 0)
        const barHeight = value / max * plotHeight
        const x = left + group * index + (group - barWidth * series.length) / 2 + barWidth * seriesIndex
        context.fillRect(x, bottom - barHeight, barWidth - 4, barHeight)
      })
    })
  }
  context.fillStyle = '#574d47'
  context.font = '15px Arial'
  labels.forEach((label, index) => {
    const text = String(label)
    const x = left + group * index + group / 2
    context.save(); context.translate(x, bottom + 24); context.rotate(-Math.PI / 6)
    context.fillText(text, -context.measureText(text).width / 2, 0); context.restore()
  })
  let legendX = 52
  series.forEach((entry, index) => {
    context.fillStyle = colors[index % colors.length]
    context.fillRect(legendX, height - 45, 16, 16)
    context.fillStyle = '#574d47'
    context.font = '16px Arial'
    context.fillText(entry.label || `Series ${index + 1}`, legendX + 23, height - 32)
    legendX += context.measureText(entry.label || '').width + 58
  })
  return canvas.toDataURL('image/png')
}

async function verifyWorkbookPackage(buffer, expectedSheets, expectedCharts) {
  const bytes = new Uint8Array(buffer)
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 0x03 || bytes[3] !== 0x04) {
    throw new Error('The generated Excel file is not a valid XLSX package.')
  }
  const zip = await JSZip.loadAsync(buffer)
  const requiredFiles = ['[Content_Types].xml', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels']
  if (requiredFiles.some((path) => !zip.file(path))) throw new Error('The generated Excel workbook is incomplete.')
  const workbookXml = await zip.file('xl/workbook.xml').async('string')
  expectedSheets.forEach((name) => {
    if (!workbookXml.includes(`name="${name}"`)) throw new Error(`The “${name}” worksheet was not generated.`)
  })
  const sheetMatches = workbookXml.match(/<sheet\s+[^>]*name="([^"]+)"/g) || []
  if (expectedSheets.length === 1 && sheetMatches.length !== 1) {
    throw new Error(`Expected exactly 1 worksheet but found ${sheetMatches.length}.`)
  }
  const media = Object.keys(zip.files).filter((path) => /^xl\/media\/image\d+\.png$/.test(path))
  if (media.length < expectedCharts) throw new Error('One or more Excel chart images were not embedded.')
  return { mediaCount: media.length, zipEntries: Object.keys(zip.files).length }
}

/** Builds a standards-compliant XLSX package entirely from the displayed API data. */
export async function buildWorkbook({ sheets }) {
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'ProjectHub'
  workbook.created = new Date()
  workbook.calcProperties.fullCalcOnLoad = true

  for (const [sheetIndex, {
    name,
    title,
    metadata = [],
    headers,
    rows = [],
    formulas = [],
    numberFormats = [],
    highlightRows = [],
    chart = null,
    charts = [],
  }] of sheets.entries()) {
    const worksheet = workbook.addWorksheet(String(name || 'Data').slice(0, 31))
    worksheet.columns = headers.map((header) => ({
      key: header.key,
      width: Math.min(45, Math.max(14, header.width || String(header.label).length + 2)),
    }))
    let headerRow = 1

    if (title) {
      worksheet.mergeCells(1, 1, 1, headers.length)
      const titleCell = worksheet.getCell(1, 1)
      titleCell.value = title
      titleCell.font = { bold: true, size: 15, color: { argb: 'FF2B211C' } }
      titleCell.alignment = { vertical: 'middle' }
      worksheet.getRow(1).height = 24
      headerRow += 2
    }
    metadata.forEach(({ label, value }) => {
      worksheet.getCell(headerRow, 1).value = label
      worksheet.getCell(headerRow, 1).font = { bold: true, color: { argb: 'FF6E625C' } }
      worksheet.getCell(headerRow, 2).value = displayValue(value)
      headerRow += 1
    })
    if (metadata.length) headerRow += 1

    const dataRows = normalizedRows(rows, headers)
    if (rows.length) {
      worksheet.addTable({
        name: `ProjectHubTable${sheetIndex + 1}`,
        ref: `A${headerRow}`,
        headerRow: true,
        totalsRow: false,
        style: { theme: 'TableStyleMedium2', showRowStripes: true },
        columns: headers.map((header) => ({ name: header.label })),
        rows: dataRows,
      })
    } else {
      worksheet.getRow(headerRow).values = headers.map((header) => header.label)
      worksheet.getRow(headerRow + 1).values = dataRows[0]
    }

    const header = worksheet.getRow(headerRow)
    header.font = { bold: true, color: { argb: 'FFFFFFFF' } }
    header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE66F29' } }
    header.alignment = { vertical: 'middle', wrapText: true }
    worksheet.views = [{ state: 'frozen', ySplit: headerRow }]
    worksheet.autoFilter = { from: { row: headerRow, column: 1 }, to: { row: Math.max(headerRow + 1, headerRow + rows.length), column: headers.length } }

    formulas.forEach(({ key, formula }) => {
      const column = headers.findIndex((headerDef) => headerDef.key === key) + 1
      if (!column) return
      rows.forEach((row, index) => {
        const rowNumber = headerRow + index + 1
        worksheet.getCell(rowNumber, column).value = { formula: formula(rowNumber, row) }
        worksheet.getCell(rowNumber, column).numFmt = '0.0%'
      })
    })

    numberFormats.forEach(({ key, format }) => {
      const column = headers.findIndex((headerDef) => headerDef.key === key) + 1
      if (!column) return
      rows.forEach((_, index) => {
        worksheet.getCell(headerRow + index + 1, column).numFmt = format
      })
    })

    highlightRows.forEach(({ key, value, color = 'FFFFF1E8' }) => {
      const rowIndex = rows.findIndex((row) => row[key] === value)
      if (rowIndex < 0) return
      const row = worksheet.getRow(headerRow + rowIndex + 1)
      row.font = { bold: true, color: { argb: 'FF9A3412' } }
      row.eachCell((cell) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: color } }
      })
    })

    worksheet.eachRow((row, index) => {
      row.alignment = { vertical: 'top', wrapText: true }
      if (index > headerRow && index % 2 === 0 && !rows.length) {
        row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } }
      }
    })
    const sheetCharts = [...charts, ...(chart ? [chart] : [])]
    sheetCharts.forEach((chartDefinition, index) => {
      const imageData = paintChartToPng(chartDefinition)
      const imageId = workbook.addImage({ base64: imageData, extension: 'png' })
      worksheet.addImage(imageId, {
        tl: { col: Math.max(headers.length + 1, 7), row: 1 + index * 22 },
        ext: { width: 760, height: 404 },
        editAs: 'oneCell',
      })
    })
  }

  const buffer = await workbook.xlsx.writeBuffer()
  const expectedCharts = sheets.reduce((count, sheet) => count + (sheet.chart ? 1 : 0) + (sheet.charts?.length || 0), 0)
  const verification = await verifyWorkbookPackage(buffer, sheets.map(({ name }) => String(name || 'Data').slice(0, 31)), expectedCharts)
  return { buffer, verification }
}

/** Builds, validates, and downloads an XLSX only after all analytics are embedded. */
export async function exportWorkbook({ fileName, sheets }) {
  const { buffer, verification } = await buildWorkbook({ sheets })
  const download = downloadBlob(new Blob([buffer], { type: XLSX_MIME }), fileName)
  return { ...download, verification }
}

/**
 * Builds a consolidated, single-worksheet Excel workbook for a project dashboard report.
 * Contains four vertical sections in order:
 *  1. Team Analytics
 *  2. Project KPIs
 *  3. Sprint Details
 *  4. Project Analytics (trends and delivery quality charts)
 */
export async function buildProjectConsolidatedWorkbook({
  project,
  teamAnalyticsRows = [],
  projectMetrics = [],
  sprints = [],
  sprintReports = [],
  charts = [],
  analyticsCharts,
  teamChart,
  kpiChart,
}) {
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'ProjectHub'
  workbook.created = new Date()
  workbook.calcProperties.fullCalcOnLoad = true

  const worksheet = workbook.addWorksheet('Project Report')

  // Set 11 column widths
  worksheet.columns = [
    { key: 'colA', width: 28 }, // Metric / Sprint name
    { key: 'colB', width: 16 }, // Start Date / Value
    { key: 'colC', width: 18 }, // End Date / Benchmark / Scope
    { key: 'colD', width: 18 }, // Tasks Completed
    { key: 'colE', width: 18 }, // Total Sprint Tasks
    { key: 'colF', width: 16 }, // Pending Tasks
    { key: 'colG', width: 14 }, // QA Bugs
    { key: 'colH', width: 14 }, // Client Bugs
    { key: 'colI', width: 24 }, // Team Average Rating (/5)
    { key: 'colJ', width: 22 }, // Sprint Completion Rate
    { key: 'colK', width: 18 }, // Sprint Status
  ]

  // Row 1: Report Title
  worksheet.mergeCells(1, 1, 1, 11)
  const titleCell = worksheet.getCell(1, 1)
  titleCell.value = `${project.name} — Consolidated Project Report`
  titleCell.font = { bold: true, size: 16, color: { argb: 'FFFFFFFF' } }
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } }
  titleCell.alignment = { horizontal: 'center', vertical: 'middle' }
  worksheet.getRow(1).height = 34

  // Row 2: Metadata / Subtitle
  worksheet.mergeCells(2, 1, 2, 11)
  const metaCell = worksheet.getCell(2, 1)
  const metaDate = new Date().toLocaleString('en-IN')
  metaCell.value = `Category: ${project.category || 'N/A'}   |   Project Manager: ${project.manager || 'N/A'}   |   Export Generated: ${metaDate}`
  metaCell.font = { size: 10, italic: true, color: { argb: 'FF475569' } }
  metaCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } }
  metaCell.alignment = { horizontal: 'center', vertical: 'middle' }
  worksheet.getRow(2).height = 22

  // Freeze panes below header rows (freeze below Row 2)
  worksheet.views = [{ state: 'frozen', ySplit: 2 }]

  // Row 3: Blank separator
  worksheet.getRow(3).height = 14

  let currentRow = 4

  // ==========================================
  // SECTION 1: Team Analytics
  // ==========================================
  worksheet.mergeCells(currentRow, 1, currentRow, 11)
  const s1Header = worksheet.getCell(currentRow, 1)
  s1Header.value = '1. TEAM ANALYTICS'
  s1Header.font = { bold: true, size: 12, color: { argb: 'FFFFFFFF' } }
  s1Header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE66F29' } }
  s1Header.alignment = { vertical: 'middle', indent: 1 }
  worksheet.getRow(currentRow).height = 26
  currentRow += 2

  const teamRows = teamAnalyticsRows.map((entry) => {
    const rawVal = String(entry.value || '')
    const numVal = parseFloat(rawVal)
    const benchmark = '4.00 / 5'
    let assessment = 'Meets Target'
    if (Number.isFinite(numVal)) {
      assessment = numVal >= 4.2 ? 'Exceeds Benchmark' : numVal >= 3.8 ? 'Meets Benchmark' : 'Needs Attention'
    } else if (rawVal === 'Not recorded') {
      assessment = 'Pending Evaluation'
    }
    return [entry.label, entry.value, benchmark, assessment]
  })

  worksheet.addTable({
    name: 'TeamAnalyticsSection',
    ref: `A${currentRow}`,
    headerRow: true,
    style: { theme: 'TableStyleLight1', showRowStripes: true },
    columns: [
      { name: 'Team Performance Indicator' },
      { name: 'Recorded Score' },
      { name: 'Evaluation Benchmark' },
      { name: 'Performance Status' },
    ],
    rows: teamRows.length ? teamRows : [['Team Ratings', 'Not recorded', '4.00 / 5', 'Pending Evaluation']],
  })
  currentRow += Math.max(teamRows.length, 1) + 3 // Data rows + header + 2 spacer rows

  // ==========================================
  // SECTION 2: Project KPIs
  // ==========================================
  worksheet.mergeCells(currentRow, 1, currentRow, 11)
  const s2Header = worksheet.getCell(currentRow, 1)
  s2Header.value = '2. PROJECT KPIS'
  s2Header.font = { bold: true, size: 12, color: { argb: 'FFFFFFFF' } }
  s2Header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2563EB' } }
  s2Header.alignment = { vertical: 'middle', indent: 1 }
  worksheet.getRow(currentRow).height = 26
  currentRow += 2

  const kpiScopeMap = {
    'Total Team Members': 'Active Project Personnel',
    'Completed Sprints': 'Closed Iterations to Date',
    'Tasks Completed': 'Delivered User Stories & Tasks',
    'QA Bugs': 'Cumulative QA Defects',
    'Client Bugs': 'Cumulative Client Defects',
    'Team Average Rating': 'Historical Rating (/5)',
  }

  const kpiRows = projectMetrics.map((card) => [
    card.label,
    displayValue(card.value),
    kpiScopeMap[card.label] || 'Project Metric',
  ])

  worksheet.addTable({
    name: 'ProjectKpisSection',
    ref: `A${currentRow}`,
    headerRow: true,
    style: { theme: 'TableStyleLight1', showRowStripes: true },
    columns: [
      { name: 'Project KPI Indicator' },
      { name: 'Recorded Value' },
      { name: 'Measurement Scope' },
    ],
    rows: kpiRows.length ? kpiRows : [['Project Metrics', 'Not recorded', 'Project Metric']],
  })
  currentRow += Math.max(kpiRows.length, 1) + 3 // Data rows + header + 2 spacer rows

  // ==========================================
  // SECTION 3: Sprint Details
  // ==========================================
  worksheet.mergeCells(currentRow, 1, currentRow, 11)
  const s3Header = worksheet.getCell(currentRow, 1)
  s3Header.value = '3. SPRINT DETAILS'
  s3Header.font = { bold: true, size: 12, color: { argb: 'FFFFFFFF' } }
  s3Header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0D9488' } }
  s3Header.alignment = { vertical: 'middle', indent: 1 }
  worksheet.getRow(currentRow).height = 26
  currentRow += 2

  const sprintTableStart = currentRow
  const sprintDataRows = sprints.map((s) => {
    const total = Number(s.totalTasks) || 0
    const completed = Number(s.tasksCompleted) || 0
    const pending = Math.max(0, total - completed)
    const rate = total > 0 ? completed / total : 0
    return [
      `Sprint ${s.sprintNumber}`,
      s.startDate || 'N/A',
      s.endDate || 'N/A',
      completed,
      total,
      pending,
      Number(s.qaBugs) || 0,
      Number(s.clientBugs) || 0,
      s.averageRating !== null && s.averageRating !== undefined ? Number(s.averageRating) : 'N/A',
      rate,
      s.status || 'Completed',
    ]
  })

  worksheet.addTable({
    name: 'SprintDetailsSection',
    ref: `A${sprintTableStart}`,
    headerRow: true,
    style: { theme: 'TableStyleMedium2', showRowStripes: true },
    columns: [
      { name: 'Sprint' },
      { name: 'Start Date' },
      { name: 'End Date' },
      { name: 'Tasks Completed' },
      { name: 'Total Sprint Tasks' },
      { name: 'Pending Tasks' },
      { name: 'QA Bugs' },
      { name: 'Client Bugs' },
      { name: 'Team Average Rating (/5)' },
      { name: 'Sprint Completion Rate' },
      { name: 'Sprint Status' },
    ],
    rows: sprintDataRows.length ? sprintDataRows : [['Sprint 1', 'N/A', 'N/A', 0, 0, 0, 0, 0, 0, 0, 'Completed']],
  })

  // Apply percentage formula for column J on sprint details table
  sprints.forEach((_, idx) => {
    const rowNum = sprintTableStart + 1 + idx
    worksheet.getCell(`J${rowNum}`).value = { formula: `IF(E${rowNum}=0, 0, D${rowNum}/E${rowNum})` }
    worksheet.getCell(`J${rowNum}`).numFmt = '0.0%'
  })

  currentRow += Math.max(sprints.length, 1) + 3 // Data rows + header + 2 spacer rows

  // ==========================================
  // SECTION 4: Project Analytics & Visualizations
  // ==========================================
  worksheet.mergeCells(currentRow, 1, currentRow, 11)
  const s4Header = worksheet.getCell(currentRow, 1)
  s4Header.value = '4. PROJECT ANALYTICS & TREND CHARTS'
  s4Header.font = { bold: true, size: 12, color: { argb: 'FFFFFFFF' } }
  s4Header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF7C3AED' } }
  s4Header.alignment = { vertical: 'middle', indent: 1 }
  worksheet.getRow(currentRow).height = 26
  currentRow += 2

  // Summary Metrics Bar
  const totalPlanned = sprints.reduce((acc, s) => acc + (Number(s.totalTasks) || 0), 0)
  const totalCompleted = sprints.reduce((acc, s) => acc + (Number(s.tasksCompleted) || 0), 0)
  const totalQaBugs = sprints.reduce((acc, s) => acc + (Number(s.qaBugs) || 0), 0)
  const totalClientBugs = sprints.reduce((acc, s) => acc + (Number(s.clientBugs) || 0), 0)
  const overallRate = totalPlanned > 0 ? `${((totalCompleted / totalPlanned) * 100).toFixed(1)}%` : '0.0%'

  worksheet.addTable({
    name: 'ProjectAnalyticsSummary',
    ref: `A${currentRow}`,
    headerRow: true,
    style: { theme: 'TableStyleLight1', showRowStripes: true },
    columns: [
      { name: 'Analytics Summary' },
      { name: 'Cumulative Value' },
      { name: 'Target Assessment' },
    ],
    rows: [
      ['Total Sprints Tracked', sprints.length, 'Historical Coverage'],
      ['Total Planned Tasks', totalPlanned, 'All Sprints Scope'],
      ['Total Delivered Tasks', totalCompleted, 'Successfully Delivered'],
      ['Overall Task Completion Rate', overallRate, 'Delivery Performance'],
      ['Total QA Defects Identified', totalQaBugs, 'Quality Verification'],
      ['Total Client Defects Reported', totalClientBugs, 'Post-Release Quality'],
    ],
  })
  currentRow += 9 // 6 summary rows + header + 2 spacer rows

  // Embed Charts — place each one with a label row above it
  const chartsToEmbed = analyticsCharts || charts
  chartsToEmbed.forEach((chartDefinition) => {
    const imageData = paintChartToPng(chartDefinition)
    const imageId = workbook.addImage({ base64: imageData, extension: 'png' })
    worksheet.addImage(imageId, {
      tl: { col: 0, row: currentRow },
      ext: { width: 780, height: 380 },
      editAs: 'oneCell',
    })
    currentRow += 20 // 20 rows of vertical clearance for each chart
  })

  // Also embed team and KPI charts if provided separately
  if (teamChart && (!analyticsCharts || !analyticsCharts.includes(teamChart))) {
    try {
      const imgData = paintChartToPng(teamChart)
      const imgId = workbook.addImage({ base64: imgData, extension: 'png' })
      worksheet.addImage(imgId, {
        tl: { col: 0, row: currentRow },
        ext: { width: 780, height: 380 },
        editAs: 'oneCell',
      })
      currentRow += 20
    } catch { /* skip if no data */ }
  }
  if (kpiChart && (!analyticsCharts || !analyticsCharts.includes(kpiChart))) {
    try {
      const imgData = paintChartToPng(kpiChart)
      const imgId = workbook.addImage({ base64: imgData, extension: 'png' })
      worksheet.addImage(imgId, {
        tl: { col: 0, row: currentRow },
        ext: { width: 780, height: 380 },
        editAs: 'oneCell',
      })
      currentRow += 20
    } catch { /* skip if no data */ }
  }

  // ==========================================
  // SECTION 5: Sprint Report Details
  // ==========================================
  const reportFields = [
    { key: 'deploymentDescription', label: 'Deployment Description' },
    { key: 'releaseNotes', label: 'Release Notes' },
    { key: 'deploymentIssues', label: 'Deployment Issues' },
    { key: 'keyAchievements', label: 'Key Achievements' },
    { key: 'majorChallenges', label: 'Major Challenges' },
    { key: 'dependenciesBlockers', label: 'Dependencies / Blockers' },
    { key: 'pendingDeliverables', label: 'Pending Deliverables' },
    { key: 'nextSprintPlan', label: 'Next Sprint Plan' },
    { key: 'clientFeedback', label: 'Client Feedback' },
    { key: 'managementComments', label: 'Management Comments' },
  ]

  worksheet.mergeCells(currentRow, 1, currentRow, 11)
  const s5Header = worksheet.getCell(currentRow, 1)
  s5Header.value = '5. SPRINT REPORT DETAILS'
  s5Header.font = { bold: true, size: 12, color: { argb: 'FFFFFFFF' } }
  s5Header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF334155' } }
  s5Header.alignment = { vertical: 'middle', indent: 1 }
  worksheet.getRow(currentRow).height = 26
  currentRow += 2

  if (!sprintReports.length) {
    worksheet.mergeCells(currentRow, 1, currentRow, 11)
    const noReportCell = worksheet.getCell(currentRow, 1)
    noReportCell.value = 'No sprint reports have been recorded for this project.'
    noReportCell.font = { italic: true, color: { argb: 'FF6B7280' } }
    noReportCell.alignment = { vertical: 'middle' }
    currentRow += 2
  } else {
    sprintReports.forEach((report, reportIndex) => {
      // Report sub-header: Sprint & deployment metadata
      worksheet.mergeCells(currentRow, 1, currentRow, 11)
      const subHeader = worksheet.getCell(currentRow, 1)
      subHeader.value = `Sprint ${report.sprintNumber} — ${report.projectName || project.name}`
      subHeader.font = { bold: true, size: 11, color: { argb: 'FF1E293B' } }
      subHeader.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } }
      subHeader.alignment = { vertical: 'middle', indent: 1 }
      worksheet.getRow(currentRow).height = 24
      currentRow += 1

      // Deployment metadata row
      const metaItems = [
        ['Release Name', report.releaseName],
        ['Environment', report.deploymentEnvironment],
        ['Deployment Date', formatDeploymentDate(report.deploymentAt) || report.deploymentAt],
        ['Status', report.deploymentStatus],
        ['Version', report.releaseVersion],
      ].filter(([, val]) => val)

      worksheet.addTable({
        name: `ReportMeta${reportIndex + 1}`,
        ref: `A${currentRow}`,
        headerRow: true,
        style: { theme: 'TableStyleLight1', showRowStripes: false },
        columns: metaItems.map(([label]) => ({ name: label })),
        rows: [metaItems.map(([, val]) => val || 'N/A')],
      })
      currentRow += 3 // header + 1 data row + spacer

      // Qualitative report fields as label-value pairs
      reportFields.forEach((field) => {
        const rawValue = report[field.key]
        const value = rawValue || 'Not recorded'

        // Label cell (column A) — bold
        const labelCell = worksheet.getCell(currentRow, 1)
        labelCell.value = field.label
        labelCell.font = { bold: true, size: 10, color: { argb: 'FF374151' } }
        labelCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF9FAFB' } }
        labelCell.alignment = { vertical: 'top', wrapText: true }
        labelCell.border = {
          bottom: { style: 'thin', color: { argb: 'FFE5E7EB' } },
        }

        // Value cell (columns B–K merged)
        worksheet.mergeCells(currentRow, 2, currentRow, 11)
        const valueCell = worksheet.getCell(currentRow, 2)
        valueCell.value = value
        valueCell.font = { size: 10, color: value === 'Not recorded' ? { argb: 'FF9CA3AF' } : { argb: 'FF1F2937' } }
        valueCell.alignment = { vertical: 'top', wrapText: true }
        valueCell.border = {
          bottom: { style: 'thin', color: { argb: 'FFE5E7EB' } },
        }

        // Auto-size row height based on estimated content length
        const contentLength = String(value).length
        if (contentLength > 200) {
          worksheet.getRow(currentRow).height = 80
        } else if (contentLength > 100) {
          worksheet.getRow(currentRow).height = 55
        } else if (contentLength > 50) {
          worksheet.getRow(currentRow).height = 38
        } else {
          worksheet.getRow(currentRow).height = 22
        }

        currentRow += 1
      })

      // Spacer between reports
      currentRow += 2
    })
  }

  // Count all embedded chart images for verification
  const totalChartImages = chartsToEmbed.length
    + (teamChart && (!analyticsCharts || !analyticsCharts.includes(teamChart)) ? 1 : 0)
    + (kpiChart && (!analyticsCharts || !analyticsCharts.includes(kpiChart)) ? 1 : 0)

  const buffer = await workbook.xlsx.writeBuffer()
  const verification = await verifyWorkbookPackage(buffer, ['Project Report'], totalChartImages)
  return { buffer, verification }
}

/** Builds, validates, and downloads the consolidated single-worksheet project report. */
export async function exportProjectConsolidatedWorkbook(options) {
  const { buffer, verification } = await buildProjectConsolidatedWorkbook(options)
  const download = downloadBlob(new Blob([buffer], { type: XLSX_MIME }), options.fileName)
  return { ...download, verification }
}

/** Generates a compact, readable PDF from the same database-backed API data. */
function drawBarChart(pdf, chart, cursor, pageWidth) {
  const left = 52
  const right = pageWidth - 42
  const top = cursor + 16
  const height = 154
  const bottom = top + height
  const labels = chart.labels || []
  const series = chart.series || []
  const max = chart.max || Math.max(1, ...series.flatMap((entry) => entry.values || []))
  const chartWidth = right - left
  const groupWidth = chartWidth / Math.max(labels.length, 1)
  const barWidth = Math.max(4, Math.min(20, (groupWidth - 8) / Math.max(series.length, 1)))

  pdf.setDrawColor(180)
  pdf.setTextColor(95)
  pdf.setFontSize(7)
  for (let step = 0; step <= 4; step += 1) {
    const y = bottom - (height * step / 4)
    pdf.line(left, y, right, y)
    pdf.text(String(Math.round(max * step / 4 * 100) / 100), left - 7, y + 2, { align: 'right' })
  }
  series.forEach((entry, seriesIndex) => {
    const [red, green, blue] = entry.color || [230, 111, 41]
    pdf.setFillColor(red, green, blue)
    ;(entry.values || []).forEach((rawValue, labelIndex) => {
      const value = Number(rawValue) || 0
      const barHeight = Math.max(0, (value / max) * height)
      const x = left + labelIndex * groupWidth + 4 + seriesIndex * barWidth
      pdf.rect(x, bottom - barHeight, barWidth - 1, barHeight, 'F')
      if (labels.length <= 10) {
        pdf.setTextColor(60)
        pdf.text(String(Math.round(value * 100) / 100), x + (barWidth - 1) / 2, bottom - barHeight - 4, { align: 'center' })
      }
    })
  })
  labels.forEach((label, index) => {
    const x = left + index * groupWidth + groupWidth / 2
    pdf.setTextColor(80)
    pdf.text(String(label), x, bottom + 12, { align: 'center', maxWidth: groupWidth - 2 })
  })
  let legendX = left
  series.forEach((entry) => {
    const [red, green, blue] = entry.color || [230, 111, 41]
    pdf.setFillColor(red, green, blue)
    pdf.rect(legendX, cursor, 7, 7, 'F')
    pdf.setTextColor(60)
    pdf.text(entry.label, legendX + 10, cursor + 6)
    legendX += pdf.getTextWidth(entry.label) + 28
  })
  return bottom + 30
}

function drawLineChart(pdf, chart, cursor, pageWidth) {
  const left = 52
  const right = pageWidth - 42
  const top = cursor + 22
  const height = 154
  const bottom = top + height
  const labels = chart.labels || []
  const series = chart.series || []
  const max = chart.max || Math.max(1, ...series.flatMap((entry) => entry.values || []))
  const chartWidth = right - left
  const stepWidth = labels.length > 1 ? chartWidth / (labels.length - 1) : chartWidth / 2

  pdf.setDrawColor(180)
  pdf.setTextColor(95)
  pdf.setFontSize(7)
  for (let step = 0; step <= 5; step += 1) {
    const y = bottom - (height * step / 5)
    pdf.line(left, y, right, y)
    pdf.text(String(Math.round(max * step / 5 * 100) / 100), left - 7, y + 2, { align: 'right' })
  }
  series.forEach((entry, seriesIndex) => {
    const [red, green, blue] = entry.color || [230, 111, 41]
    const values = entry.values || []
    pdf.setDrawColor(red, green, blue)
    pdf.setLineWidth(1.5)
    values.forEach((rawValue, index) => {
      const value = Number(rawValue)
      if (!Number.isFinite(value)) return
      const x = left + (labels.length > 1 ? index * stepWidth : chartWidth / 2)
      const y = bottom - ((value / max) * height)
      const previous = Number(values[index - 1])
      if (index > 0 && Number.isFinite(previous)) {
        const previousY = bottom - ((previous / max) * height)
        const previousX = left + (labels.length > 1 ? (index - 1) * stepWidth : chartWidth / 2)
        pdf.line(previousX, previousY, x, y)
      }
      pdf.setFillColor(red, green, blue)
      pdf.circle(x, y, 2.2, 'F')
      if (labels.length <= 10) {
        pdf.setTextColor(60)
        pdf.text(String(Math.round(value * 100) / 100), x, y - 5 - (seriesIndex % 2) * 8, { align: 'center' })
      }
    })
  })
  labels.forEach((label, index) => {
    const x = left + (labels.length > 1 ? index * stepWidth : chartWidth / 2)
    pdf.setTextColor(80)
    pdf.text(String(label), x, bottom + 12, { align: 'center', maxWidth: Math.max(28, stepWidth - 2) })
  })
  let legendX = left
  series.forEach((entry) => {
    const [red, green, blue] = entry.color || [230, 111, 41]
    pdf.setFillColor(red, green, blue)
    pdf.circle(legendX + 3, cursor + 4, 3, 'F')
    pdf.setTextColor(60)
    pdf.text(entry.label, legendX + 10, cursor + 6)
    legendX += pdf.getTextWidth(entry.label) + 24
  })
  return bottom + 30
}

export function exportPdfReport({ fileName, title, subtitle, sections, orientation = 'portrait' }) {
  const pdf = new jsPDF({ unit: 'pt', format: 'a4', orientation })
  const pageWidth = pdf.internal.pageSize.getWidth()
  const pageHeight = pdf.internal.pageSize.getHeight()
  let cursor = 48

  const startPage = () => {
    pdf.setTextColor(20)
    pdf.setFontSize(18)
    pdf.text(title, 40, 48)
    return subtitle ? 90 : 70
  }

  pdf.setFontSize(18)
  pdf.text(title, 40, cursor)
  cursor += 22
  if (subtitle) {
    pdf.setFontSize(9)
    pdf.setTextColor(80)
    pdf.text(subtitle, 40, cursor, { maxWidth: pageWidth - 80 })
    cursor += 20
  }

  sections.forEach((section) => {
    if (cursor > pageHeight - 90) {
      pdf.addPage()
      cursor = startPage()
    }
    pdf.setTextColor(20)
    pdf.setFontSize(12)
    pdf.text(section.heading, 40, cursor)
    cursor += 10

    if (section.text) {
      pdf.setFontSize(9)
      const lines = pdf.splitTextToSize(section.text || 'Not recorded', pageWidth - 80)
      pdf.text(lines, 40, cursor + 12)
      cursor += lines.length * 11 + 18
    }
    if (section.highlight) {
      const text = `Performance direction: ${section.highlight}`
      pdf.setFillColor(255, 241, 232)
      pdf.roundedRect(40, cursor + 5, Math.min(pageWidth - 80, 290), 24, 5, 5, 'F')
      pdf.setTextColor(154, 52, 18)
      pdf.setFontSize(10)
      pdf.text(text, 50, cursor + 20)
      cursor += 38
    }
    if (section.chart) {
      if (cursor > pageHeight - 220) {
        pdf.addPage()
        cursor = startPage()
      }
      cursor = section.chart.type === 'line'
        ? drawLineChart(pdf, section.chart, cursor, pageWidth)
        : drawBarChart(pdf, section.chart, cursor, pageWidth)
    }
    if (section.headers) {
      autoTable(pdf, {
        startY: cursor + 8,
        head: [section.headers.map((header) => header.label)],
        body: normalizedRows(section.rows, section.headers),
        margin: { left: 40, right: 40 },
        styles: { fontSize: 7, cellPadding: 4, overflow: 'linebreak' },
        headStyles: { fillColor: [37, 99, 235] },
      })
      cursor = (pdf.lastAutoTable?.finalY || cursor) + 22
    }

    // Sprint Report Details — qualitative report content
    if (section.reports) {
      const reportFieldDefs = [
        { key: 'deploymentDescription', label: 'Deployment Description' },
        { key: 'releaseNotes', label: 'Release Notes' },
        { key: 'deploymentIssues', label: 'Deployment Issues' },
        { key: 'keyAchievements', label: 'Key Achievements' },
        { key: 'majorChallenges', label: 'Major Challenges' },
        { key: 'dependenciesBlockers', label: 'Dependencies / Blockers' },
        { key: 'pendingDeliverables', label: 'Pending Deliverables' },
        { key: 'nextSprintPlan', label: 'Next Sprint Plan' },
        { key: 'clientFeedback', label: 'Client Feedback' },
        { key: 'managementComments', label: 'Management Comments' },
      ]
      const reports = section.reports || []
      if (!reports.length) {
        cursor += 8
        pdf.setFontSize(9)
        pdf.setTextColor(130)
        pdf.text('No sprint reports have been recorded for this project.', 40, cursor)
        cursor += 18
      } else {
        reports.forEach((report) => {
          // Ensure we start each report on a new page if near bottom
          if (cursor > pageHeight - 160) {
            pdf.addPage()
            cursor = startPage()
          }

          // Report sub-heading with sprint and deployment metadata
          cursor += 6
          pdf.setFillColor(226, 232, 240)
          pdf.roundedRect(40, cursor - 5, pageWidth - 80, 22, 4, 4, 'F')
          pdf.setTextColor(30, 41, 59)
          pdf.setFontSize(10)
          pdf.text(`Sprint ${report.sprintNumber} — ${report.projectName || ''}`, 48, cursor + 8)
          cursor += 24

          // Deployment metadata line
          const formattedDeployment = formatDeploymentDate(report.deploymentAt) || report.deploymentAt
          const metaParts = [
            report.releaseName ? `Release: ${report.releaseName}` : null,
            report.deploymentEnvironment ? `Env: ${report.deploymentEnvironment}` : null,
            report.deploymentAt ? `Deployed: ${formattedDeployment}` : null,
            report.deploymentStatus ? `Status: ${report.deploymentStatus}` : null,
            report.releaseVersion ? `Version: ${report.releaseVersion}` : null,
          ].filter(Boolean)

          if (metaParts.length) {
            pdf.setFontSize(8)
            pdf.setTextColor(100, 116, 139)
            pdf.text(metaParts.join('   ·   '), 48, cursor)
            cursor += 14
          }

          // Render each qualitative field
          reportFieldDefs.forEach((field) => {
            const rawValue = report[field.key]
            const value = rawValue || 'Not recorded'

            // Estimate height needed for this field
            pdf.setFontSize(8)
            const valueLines = pdf.splitTextToSize(String(value), pageWidth - 162)
            const neededHeight = Math.max(16, valueLines.length * 10 + 10)

            // Page break check
            if (cursor + neededHeight > pageHeight - 50) {
              pdf.addPage()
              cursor = startPage()
            }

            // Label
            pdf.setFontSize(8)
            pdf.setTextColor(55, 65, 81)
            pdf.text(field.label, 48, cursor + 4, { baseline: 'top' })

            // Value
            pdf.setTextColor(rawValue ? 31 : 156, rawValue ? 41 : 163, rawValue ? 55 : 175)
            pdf.text(valueLines, 162, cursor + 4, { baseline: 'top' })

            // Underline separator
            pdf.setDrawColor(229, 231, 235)
            pdf.setLineWidth(0.5)
            pdf.line(48, cursor + neededHeight - 2, pageWidth - 42, cursor + neededHeight - 2)

            cursor += neededHeight
          })

          cursor += 12 // spacing between reports
        })
      }
    }
  })

  const pageCount = pdf.getNumberOfPages()
  for (let page = 1; page <= pageCount; page += 1) {
    pdf.setPage(page)
    pdf.setDrawColor(210)
    pdf.line(40, pageHeight - 30, pageWidth - 40, pageHeight - 30)
    pdf.setTextColor(100)
    pdf.setFontSize(8)
    pdf.text('ProjectHub · Confidential performance report', 40, pageHeight - 18)
    pdf.text(`Page ${page} of ${pageCount}`, pageWidth - 40, pageHeight - 18, { align: 'right' })
  }

  const blob = pdf.output('blob')
  if (blob.size < 64 || blob.type !== PDF_MIME) throw new Error('The generated PDF report is incomplete.')
  return downloadBlob(blob, fileName)
}
