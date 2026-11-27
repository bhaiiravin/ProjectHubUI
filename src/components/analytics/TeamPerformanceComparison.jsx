import { useMemo, useState } from 'react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'

const hasRating = (rating) => Number.isFinite(rating)

function shortName(name) {
  return name.length > 18 ? `${name.slice(0, 17)}...` : name
}

function EmployeeTick({ x, y, payload }) {
  const name = payload?.value || ''

  return (
    <g transform={`translate(${x},${y})`}>
      <title>{name}</title>
      <text x={-7} y={4} textAnchor="end" fill="var(--muted)" fontSize="10" fontWeight="700">
        {shortName(name)}
      </text>
    </g>
  )
}

function RatingLabel({ x, y, width, height, value }) {
  if (!hasRating(value)) return null

  return (
    <text
      x={x + width + 7}
      y={y + (height / 2) + 3.5}
      fill="var(--muted-strong)"
      fontSize="10"
      fontWeight="800"
    >
      {value.toFixed(2)}
    </text>
  )
}

function InteractiveBar({ x, y, width, height, fill, payload, value, focusedEmployeeId, selectedEmployeeId, onHover, onLeave, onSelect }) {
  if (!hasRating(value) || width <= 0 || height <= 0) return null

  const isFocused = focusedEmployeeId === null || focusedEmployeeId === payload.id
  const isSelected = selectedEmployeeId === payload.id
  const accessibleName = `${payload.name}: ${value.toFixed(2)} out of 5`

  const select = () => onSelect(payload.id)
  const handleKeyDown = (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      select()
    }
  }

  return (
    <rect
      x={x}
      y={y}
      width={width}
      height={height}
      rx={5}
      ry={5}
      fill={fill}
      fillOpacity={isFocused ? 1 : 0.24}
      stroke={isSelected ? 'var(--text)' : 'transparent'}
      strokeOpacity={isSelected ? 0.42 : 0}
      strokeWidth={isSelected ? 1.5 : 0}
      className="analytics-comparison-bar-shape"
      role="button"
      tabIndex={0}
      aria-label={`Highlight ${accessibleName}`}
      onMouseEnter={() => onHover(payload.id)}
      onMouseLeave={onLeave}
      onFocus={() => onHover(payload.id)}
      onBlur={onLeave}
      onClick={select}
      onKeyDown={handleKeyDown}
    />
  )
}

function ComparisonTooltip({ active, payload, sprintRangeLabel }) {
  if (!active || !payload?.length) return null

  const item = payload[0]
  const member = item.payload
  const value = item.value

  return (
    <div className="analytics-comparison-tooltip">
      <strong>{member.name}</strong>
      <span>Average overall rating</span>
      <b>{hasRating(value) ? `${value.toFixed(2)} / 5` : 'Not rated'}</b>
      <small>{sprintRangeLabel}</small>
    </div>
  )
}

function TeamPerformanceComparison({ members = [], sprintRangeLabel = 'All Sprints' }) {
  const [hoveredEmployeeId, setHoveredEmployeeId] = useState(null)
  const [selectedEmployeeId, setSelectedEmployeeId] = useState(null)
  const rankedMembers = useMemo(() => [...members].sort((left, right) => {
    const leftRating = left.overallRating
    const rightRating = right.overallRating

    if (!hasRating(leftRating)) return hasRating(rightRating) ? 1 : left.name.localeCompare(right.name)
    if (!hasRating(rightRating)) return -1
    if (rightRating !== leftRating) return rightRating - leftRating
    return left.name.localeCompare(right.name)
  }), [members])
  const selectedMember = members.some((member) => member.id === selectedEmployeeId) ? selectedEmployeeId : null
  const focusedEmployeeId = hoveredEmployeeId ?? selectedMember
  const chartHeight = Math.max(230, 44 + (rankedMembers.length * 42))

  const toggleEmployee = (employeeId) => {
    setSelectedEmployeeId((current) => current === employeeId ? null : employeeId)
  }

  return (
    <section className="analytics-panel analytics-comparison-section" aria-labelledby="performance-comparison-title">
      <div className="analytics-panel-heading">
        <div>
          <span className="analytics-eyebrow">Team comparison</span>
          <h2 id="performance-comparison-title">Overall Performance Comparison</h2>
          <p>Average overall ratings for {sprintRangeLabel.toLowerCase()}.</p>
        </div>
        <span className="analytics-panel-note">Scale: 0-5</span>
      </div>

      {members.length ? (
        <div className="analytics-comparison-chart" style={{ height: chartHeight }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={rankedMembers}
              layout="vertical"
              margin={{ top: 12, right: 46, left: 1, bottom: 8 }}
              barCategoryGap="28%"
            >
              <CartesianGrid stroke="var(--border)" strokeDasharray="3 5" horizontal={false} />
              <XAxis
                type="number"
                domain={[0, 5]}
                ticks={[0, 1, 2, 3, 4, 5]}
                tickLine={false}
                axisLine={false}
                tick={{ fill: 'var(--muted)', fontSize: 10 }}
              />
              <YAxis
                type="category"
                dataKey="name"
                width={104}
                tickLine={false}
                axisLine={false}
                tick={<EmployeeTick />}
              />
              <Tooltip
                content={<ComparisonTooltip sprintRangeLabel={sprintRangeLabel} />}
                cursor={{ fill: 'color-mix(in srgb, var(--comparison-bar) 9%, transparent)' }}
              />
              <Bar
                dataKey="overallRating"
                name="Overall Rating"
                fill="var(--comparison-bar)"
                maxBarSize={25}
                isAnimationActive={false}
                shape={(props) => (
                  <InteractiveBar
                    {...props}
                    focusedEmployeeId={focusedEmployeeId}
                    selectedEmployeeId={selectedMember}
                    onHover={setHoveredEmployeeId}
                    onLeave={() => setHoveredEmployeeId(null)}
                    onSelect={toggleEmployee}
                  />
                )}
              >
                <LabelList dataKey="overallRating" position="right" content={<RatingLabel />} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : <div className="analytics-chart-empty">No assigned team members match these filters.</div>}
    </section>
  )
}

export default TeamPerformanceComparison
