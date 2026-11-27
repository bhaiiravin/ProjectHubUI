function TeamLeaderboard({ entries = [], selectedMemberId = null }) {
  const hasPerformanceTrend = entries.some(
    (member) => member.performanceTrend !== null && member.performanceTrend !== undefined
  )

  const formatTrend = (value) => {
    if (value === null || value === undefined) return 'Not enough history'
    if (value === 0) return 'No change'
    return `${value > 0 ? '+' : ''}${value.toFixed(2)}`
  }

  return (
    <section className="analytics-panel analytics-leaderboard-panel">
      <div className="analytics-panel-heading">
        <div>
          <span className="analytics-eyebrow">Project team</span>
          <h2>Team leaderboard</h2>
          <p>Ranked by average overall rating for the selected sprints.</p>
        </div>
      </div>
      <div className="analytics-table-wrap">
        <table className="analytics-table">
          <thead><tr><th>Rank</th><th>Employee</th><th>Designation</th><th>Overall rating</th>{hasPerformanceTrend && <th>Performance trend</th>}</tr></thead>
          <tbody>
            {entries.length ? entries.map((member) => (
              <tr key={member.id} className={member.id === selectedMemberId ? 'analytics-leaderboard-selected-row' : ''}>
                <td><span className={`leaderboard-rank ${member.rank === 1 ? 'leaderboard-rank-first' : ''}`}>{member.rank ? `#${member.rank}` : '—'}</span></td>
                <td className="leaderboard-member"><span className="leaderboard-initial">{member.name?.charAt(0) || 'M'}</span><strong>{member.name}</strong></td>
                <td>{member.designation || '—'}</td>
                <td className="leaderboard-rating">{member.overallRating === null ? 'Not recorded' : `${member.overallRating.toFixed(2)} / 5`}</td>
                {hasPerformanceTrend && <td className={`leaderboard-trend ${member.performanceTrend > 0 ? 'is-positive' : member.performanceTrend < 0 ? 'is-negative' : ''}`}>{formatTrend(member.performanceTrend)}</td>}
              </tr>
            )) : <tr><td colSpan={hasPerformanceTrend ? 5 : 4} className="analytics-table-empty">No assigned team members match these filters.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  )
}

export default TeamLeaderboard
