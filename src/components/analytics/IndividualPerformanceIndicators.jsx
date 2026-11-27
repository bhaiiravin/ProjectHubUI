import { BriefcaseBusiness, ShieldCheck, Star, UsersRound } from 'lucide-react'

const RATING_INDICATORS = [
  { key: 'overallRating', label: 'Overall Rating', icon: Star },
  { key: 'qaRating', label: 'QA Rating', icon: ShieldCheck },
  { key: 'teamLeadRating', label: 'Team Lead Rating', icon: UsersRound },
  { key: 'projectManagerRating', label: 'Project Manager Rating', icon: BriefcaseBusiness },
]

function IndividualPerformanceIndicators({ member }) {
  return (
    <section className="analytics-panel analytics-individual-evaluation-panel">
      <div className="analytics-panel-heading">
        <div>
          <span className="analytics-eyebrow">Individual evaluation</span>
          <h2>Performance evaluation</h2>
          <p>Average recorded ratings for {member.name} across the selected sprints.</p>
        </div>
        <span className="analytics-panel-note">Scale: 0–5</span>
      </div>

      <div className="analytics-rating-indicator-grid">
        {RATING_INDICATORS.map(({ key, label, icon: Icon }) => {
          const rating = member[key]
          const isRated = rating !== null && rating !== undefined
          const progress = isRated ? Math.min(100, Math.max(0, (rating / 5) * 100)) : 0

          return (
            <article className="analytics-rating-indicator" key={key}>
              <div className="analytics-rating-indicator-top">
                <span className="analytics-rating-icon"><Icon size={17} strokeWidth={1.9} /></span>
                <span className="analytics-rating-label">{label}</span>
              </div>
              <div className="analytics-rating-value-row">
                <strong className={isRated ? '' : 'is-unrated'}>{isRated ? rating.toFixed(2) : 'Not rated'}</strong>
                {isRated && <span>/ 5</span>}
              </div>
              <div
                className="analytics-rating-meter"
                role="progressbar"
                aria-label={`${label}${isRated ? `: ${rating.toFixed(2)} out of 5` : ': not rated'}`}
                aria-valuemin={0}
                aria-valuemax={5}
                aria-valuenow={isRated ? rating : undefined}
              >
                <span style={{ width: `${progress}%` }} />
              </div>
            </article>
          )
        })}
      </div>
    </section>
  )
}

export default IndividualPerformanceIndicators
