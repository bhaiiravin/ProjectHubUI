export function deploymentStatusClass(status) {
  const normalized = String(status || '').trim().toLowerCase()

  if (['successful', 'success', 'completed', 'deployed'].includes(normalized)) return 'is-success'
  if (['failed', 'failure', 'unsuccessful'].includes(normalized)) return 'is-failed'
  if (['in progress', 'in-progress', 'running', 'deploying'].includes(normalized)) return 'is-progress'
  if (['scheduled', 'pending', 'planned'].includes(normalized)) return 'is-scheduled'
  return 'is-neutral'
}

export function ratingStatus(rating) {
  const value = Number(rating)
  if (!Number.isFinite(value)) return { key: 'unrated', label: 'Not rated' }
  if (value <= 2) return { key: 'critical', label: 'Critical' }
  if (value < 3) return { key: 'needs-improvement', label: 'Needs Improvement' }
  if (value < 4) return { key: 'satisfactory', label: 'Satisfactory' }
  return { key: 'good', label: 'Good' }
}

export function performanceDirection(history = []) {
  const ratings = history
    .map((record) => Number(record?.overallRating ?? record))
    .filter(Number.isFinite)

  if (ratings.length < 2) return { key: 'stable', label: 'Stable' }

  const change = ratings.at(-1) - ratings.at(-2)
  if (change > 0.1) return { key: 'improving', label: 'Improving' }
  if (change < -0.1) {
    return ratings.at(-1) <= 2
      ? { key: 'needs-attention', label: 'Needs Attention' }
      : { key: 'declining', label: 'Declining' }
  }
  return { key: 'stable', label: 'Stable' }
}
