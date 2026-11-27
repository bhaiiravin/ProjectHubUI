import { useState } from 'react'
import { Bug, CheckCircle2, MessageSquareWarning } from 'lucide-react'
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts'

const toCount = (value) => Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0

function QualityIndicator({ label, value, icon: Icon, tone }) {
  return (
    <article className={`analytics-quality-indicator ${tone}`}>
      <span className="analytics-quality-icon"><Icon size={17} strokeWidth={1.9} /></span>
      <div>
        <span>{label}</span>
        <strong>{value}</strong>
      </div>
    </article>
  )
}

function SprintDeliveryQuality({ sprints = [] }) {
  const [selectedSprintId, setSelectedSprintId] = useState('')

  const selectedSprint = sprints.find((sprint) => String(sprint.id) === selectedSprintId)
    || sprints.at(-1)
    || null
  const totalTasks = toCount(selectedSprint?.totalTasks)
  const tasksCompleted = Math.min(totalTasks, toCount(selectedSprint?.tasksCompleted))
  const remainingTasks = Math.max(0, totalTasks - tasksCompleted)
  const completionPercentage = totalTasks > 0 ? (tasksCompleted / totalTasks) * 100 : null
  const donutData = [
    { name: 'Tasks completed', value: tasksCompleted, fill: 'var(--accent)' },
    { name: 'Remaining tasks', value: remainingTasks, fill: 'var(--border)' },
  ]

  return (
    <section className="analytics-panel analytics-delivery-panel">
      <div className="analytics-panel-heading analytics-delivery-heading">
        <div>
          <span className="analytics-eyebrow">Delivery &amp; quality</span>
          <h2>Sprint outcomes</h2>
          <p>Task completion and reported issues for a recorded sprint.</p>
        </div>
        <label className="analytics-inline-filter analytics-sprint-filter">
          <span className="sr-only">Sprint</span>
          <select value={selectedSprint ? String(selectedSprint.id) : ''} onChange={(event) => setSelectedSprintId(event.target.value)} disabled={!sprints.length}>
            {sprints.map((sprint) => <option key={sprint.id} value={sprint.id}>Sprint {sprint.sprintNumber}</option>)}
          </select>
        </label>
      </div>
      {selectedSprint ? (
        <div className="analytics-delivery-content">
          <div className="analytics-donut-wrap">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Tooltip
                  contentStyle={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 10, boxShadow: 'var(--shadow)' }}
                  formatter={(value, name) => [`${value} tasks`, name]}
                />
                <Pie data={donutData} dataKey="value" nameKey="name" innerRadius="67%" outerRadius="88%" startAngle={90} endAngle={-270} paddingAngle={2} stroke="none">
                  {donutData.map((item) => <Cell key={item.name} fill={item.fill} />)}
                </Pie>
              </PieChart>
            </ResponsiveContainer>
            <div className="analytics-donut-centre" aria-label={completionPercentage === null ? 'Completion not available' : `${completionPercentage.toFixed(1)} percent complete`}>
              <strong>{completionPercentage === null ? '—' : `${completionPercentage.toFixed(1)}%`}</strong>
              <span>complete</span>
            </div>
          </div>
          <div className="analytics-delivery-summary">
            <div className="analytics-task-stat"><CheckCircle2 size={17} strokeWidth={1.9} /><span>Tasks completed</span><strong>{tasksCompleted}</strong></div>
            <div className="analytics-task-stat"><span className="analytics-task-stat-spacer" /><span>Remaining tasks</span><strong>{remainingTasks}</strong></div>
            <div className="analytics-task-stat analytics-task-stat-total"><span className="analytics-task-stat-spacer" /><span>Total tasks</span><strong>{totalTasks}</strong></div>
            <div className="analytics-quality-grid">
              <QualityIndicator label="QA bugs" value={toCount(selectedSprint.qaBugs)} icon={Bug} tone="analytics-quality-qa" />
              <QualityIndicator label="Client bugs" value={toCount(selectedSprint.clientBugs)} icon={MessageSquareWarning} tone="analytics-quality-client" />
            </div>
          </div>
        </div>
      ) : <div className="analytics-chart-empty">No sprints are recorded for this project and selected period.</div>}
    </section>
  )
}

export default SprintDeliveryQuality
