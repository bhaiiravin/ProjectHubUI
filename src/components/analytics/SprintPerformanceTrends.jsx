import { useState } from 'react'
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'

const SERIES_COLORS = [
  'var(--chart-series-1)',
  'var(--chart-series-2)',
  'var(--chart-series-3)',
  'var(--chart-series-4)',
  'var(--chart-series-5)',
  'var(--chart-series-6)',
]

const RATING_OPTIONS = [
  { key: 'overallRating', label: 'Overall rating' },
  { key: 'qaRating', label: 'QA rating' },
  { key: 'teamLeadRating', label: 'Team lead rating' },
  { key: 'projectManagerRating', label: 'Project manager rating' },
]

function SeriesLegend({ members, hiddenMemberIds, activeMemberId, onToggle, onHover }) {
  return (
    <div className="analytics-series-legend analytics-trend-legend" aria-label="Performance trend series">
      {members.map((member, index) => {
        const isHidden = hiddenMemberIds.includes(member.id)

        return (
          <button
            type="button"
            key={member.id}
            className={`analytics-series-legend-item ${isHidden ? 'is-hidden' : ''} ${activeMemberId === member.id ? 'is-active' : ''}`}
            aria-pressed={!isHidden}
            onClick={() => onToggle(member.id)}
            onMouseEnter={() => onHover(member.id)}
            onMouseLeave={() => onHover(null)}
          >
            <span className="analytics-series-swatch" style={{ background: SERIES_COLORS[index % SERIES_COLORS.length] }} />
            <span>{member.name}</span>
          </button>
        )
      })}
    </div>
  )
}

function formatImprovement(value) {
  if (value === null) return 'Not enough history'
  if (value === 0) return 'No change'
  return `${value > 0 ? '+' : ''}${value.toFixed(2)} points`
}

function SprintPerformanceTrends({ members = [], trends = [], ratingKey, onRatingChange }) {
  const [hiddenMemberIds, setHiddenMemberIds] = useState([])
  const [activeMemberId, setActiveMemberId] = useState(null)
  const chartData = trends.map((sprint) => {
    const row = { sprint: `Sprint ${sprint.sprintNumber}` }
    sprint.ratings.forEach((rating) => { row[rating.employeeId] = rating[ratingKey] })
    return row
  })
  const visibleMembers = members.filter((member) => !hiddenMemberIds.includes(member.id))
  const canChart = chartData.some((row) => visibleMembers.some((member) => row[member.id] !== null && row[member.id] !== undefined))
  const improvements = members.map((member) => {
    const values = chartData
      .map((row) => row[member.id])
      .filter((value) => value !== null && value !== undefined)

    return {
      id: member.id,
      name: member.name,
      value: values.length >= 2 ? values.at(-1) - values[0] : null,
    }
  })

  const latestIndexByMember = Object.fromEntries(members.map((member) => [
    member.id,
    chartData.reduce((latestIndex, row, index) => (
      row[member.id] !== null && row[member.id] !== undefined ? index : latestIndex
    ), -1),
  ]))

  const toggleMember = (memberId) => {
    setHiddenMemberIds((current) => current.includes(memberId)
      ? current.filter((id) => id !== memberId)
      : [...current, memberId])
  }

  return (
    <section className="analytics-panel analytics-trends-panel">
      <div className="analytics-panel-heading analytics-heading-with-control">
        <div>
          <span className="analytics-eyebrow">Sprint history</span>
          <h2>Performance trends</h2>
          <p>Compare employee ratings sprint by sprint.</p>
        </div>
        <label className="analytics-inline-filter">
          <span className="sr-only">Rating category</span>
          <select value={ratingKey} onChange={(event) => onRatingChange(event.target.value)}>
            {RATING_OPTIONS.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
          </select>
        </label>
      </div>
      <div className="analytics-line-chart">
        {canChart ? (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={chartData} margin={{ top: 18, right: 20, left: -22, bottom: 3 }}>
              <CartesianGrid stroke="var(--border)" strokeDasharray="3 5" vertical={false} />
              <XAxis dataKey="sprint" tickLine={false} axisLine={false} tick={{ fill: 'var(--muted)', fontSize: 11 }} />
              <YAxis domain={[0, 5]} ticks={[0, 1, 2, 3, 4, 5]} tickLine={false} axisLine={false} tick={{ fill: 'var(--muted)', fontSize: 11 }} />
              <Tooltip
                contentStyle={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 10, boxShadow: 'var(--shadow)' }}
                labelStyle={{ color: 'var(--text)', fontWeight: 800 }}
                itemStyle={{ color: 'var(--text)' }}
                formatter={(value, name) => [value === null || value === undefined ? 'Not rated' : `${Number(value).toFixed(2)} / 5`, name]}
              />
              {visibleMembers.map((member) => {
                const colorIndex = members.findIndex((candidate) => candidate.id === member.id)
                const color = SERIES_COLORS[colorIndex % SERIES_COLORS.length]
                const isFocused = activeMemberId === null || activeMemberId === member.id

                return (
                  <Line
                    key={member.id}
                    type="monotone"
                    dataKey={member.id}
                    name={member.name}
                    stroke={color}
                    strokeOpacity={isFocused ? 1 : 0.24}
                    strokeWidth={activeMemberId === member.id ? 3.25 : 2.35}
                    dot={(dotProps) => {
                      const value = dotProps.payload?.[member.id]
                      if (value === null || value === undefined) return null
                      const isLatest = dotProps.index === latestIndexByMember[member.id]
                      return <circle cx={dotProps.cx} cy={dotProps.cy} r={isLatest ? 5 : 3.2} fill="var(--surface)" stroke={color} strokeWidth={isLatest ? 2.5 : 1.8} />
                    }}
                    activeDot={{ r: 6, strokeWidth: 2, fill: 'var(--surface)' }}
                    connectNulls={false}
                    onMouseEnter={() => setActiveMemberId(member.id)}
                    onMouseLeave={() => setActiveMemberId(null)}
                  />
                )
              })}
            </LineChart>
          </ResponsiveContainer>
        ) : <div className="analytics-chart-empty">{members.length ? 'All employee series are hidden. Use the legend to show one.' : `No recorded ${RATING_OPTIONS.find((option) => option.key === ratingKey)?.label.toLowerCase()} values match these filters.`}</div>}
      </div>
      {members.length > 0 && (
        <>
          <SeriesLegend
            members={members}
            hiddenMemberIds={hiddenMemberIds}
            activeMemberId={activeMemberId}
            onToggle={toggleMember}
            onHover={setActiveMemberId}
          />
          <div className="analytics-improvement-list" aria-label="Rating improvement from earliest to latest available sprint">
            {improvements.filter((item) => !hiddenMemberIds.includes(item.id)).map((item) => (
              <span className={`analytics-improvement-item ${item.value > 0 ? 'is-positive' : item.value < 0 ? 'is-negative' : ''}`} key={item.id}>
                <b>{item.name}</b><em>{formatImprovement(item.value)}</em>
              </span>
            ))}
          </div>
        </>
      )}
    </section>
  )
}

export default SprintPerformanceTrends
