import {
  Bug,
  CheckCircle2,
  ClipboardList,
  Clock3,
  Star,
  Target,
  UsersRound,
} from 'lucide-react'

const metricIcons = {
  users: UsersRound,
  bug: Bug,
  star: Star,
  target: Target,
  'check-circle': CheckCircle2,
  'clipboard-list': ClipboardList,
  clock: Clock3,
}

function MetricCard({ label, value, icon, description }) {
  const Icon = metricIcons[icon] || Target

  return (
    <article className="metric-card">
      <div className="metric-card-top">
        <span className="metric-card-icon"><Icon size={20} strokeWidth={1.9} /></span>
      </div>
      <div className="metric-card-content">
        <p className="metric-card-title">{label}</p>
        <h2>{value}</h2>
        {description && <span className="metric-card-description">{description}</span>}
      </div>
    </article>
  )
}

export default MetricCard
