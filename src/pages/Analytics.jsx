import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, UsersRound } from 'lucide-react'
import TeamPerformanceComparison from '../components/analytics/TeamPerformanceComparison'
import IndividualPerformanceIndicators from '../components/analytics/IndividualPerformanceIndicators'
import SprintPerformanceTrends from '../components/analytics/SprintPerformanceTrends'
import SprintDeliveryQuality from '../components/analytics/SprintDeliveryQuality'
import TeamLeaderboard from '../components/analytics/TeamLeaderboard'
import useAutoRefreshTick from '../hooks/useAutoRefreshTick'
import { API_BASE_URL } from '../config/api'

const API_BASE = API_BASE_URL

const filtersKey = (projectId, memberIds, sprintRange) => `${projectId}|${[...memberIds].sort((a, b) => a - b).join(',')}|${sprintRange}`

function MemberPicker({ members, selectedIds, onChange }) {
  const [isOpen, setIsOpen] = useState(false)
  const label = selectedIds.length === 0
    ? 'All members'
    : selectedIds.length === 1
      ? members.find((member) => member.id === selectedIds[0])?.name || '1 member'
      : `${selectedIds.length} members selected`

  const toggleMember = (id) => {
    onChange(selectedIds.includes(id)
      ? selectedIds.filter((memberId) => memberId !== id)
      : [...selectedIds, id])
  }

  return (
    <div className="analytics-member-picker">
      <button type="button" className="analytics-select-trigger" aria-expanded={isOpen} onClick={() => setIsOpen((open) => !open)}>
        <UsersRound size={16} />
        <span>{label}</span>
        <ChevronDown size={15} />
      </button>
      {isOpen && (
        <div className="analytics-member-menu">
          <label className="analytics-member-option analytics-all-members-option">
            <input type="checkbox" checked={selectedIds.length === 0} onChange={() => onChange([])} />
            <span className="analytics-checkmark"><Check size={12} /></span>
            <span>All members</span>
          </label>
          {members.map((member) => (
            <label className="analytics-member-option" key={member.id}>
              <input type="checkbox" checked={selectedIds.includes(member.id)} onChange={() => toggleMember(member.id)} />
              <span className="analytics-checkmark"><Check size={12} /></span>
              <span>{member.name}</span>
              <small>{member.designation}</small>
            </label>
          ))}
          {!members.length && <p className="analytics-member-empty">No project members available.</p>}
        </div>
      )}
    </div>
  )
}

function Analytics() {
  const [projects, setProjects] = useState([])
  const [projectId, setProjectId] = useState('')
  const [memberIds, setMemberIds] = useState([])
  const [sprintRange, setSprintRange] = useState('all')
  const [analytics, setAnalytics] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [ratingKey, setRatingKey] = useState('overallRating')
  const appliedKeyRef = useRef('')
  const lastRequestRef = useRef(null)
  const autoRefreshTick = useAutoRefreshTick()

  const fetchAnalytics = useCallback(async (nextProjectId, nextMemberIds = [], nextSprintRange = 'all', force = false) => {
    const requestKey = filtersKey(nextProjectId, nextMemberIds, nextSprintRange)
    if (!force && requestKey === appliedKeyRef.current) return

    try {
      setLoading(true)
      setError('')
      lastRequestRef.current = { projectId: nextProjectId, memberIds: nextMemberIds, sprintRange: nextSprintRange }
      const params = new URLSearchParams({ sprintRange: nextSprintRange })
      if (nextMemberIds.length) params.set('memberIds', nextMemberIds.join(','))
      const response = await fetch(`${API_BASE}/projects/${nextProjectId}/analytics?${params.toString()}`)
      const result = await response.json()
      if (!response.ok || !result.success) throw new Error(result.message || 'Unable to load analytics')

      setAnalytics(result)
      setMemberIds(result.selectedFilters.memberIds)
      setSprintRange(result.selectedFilters.sprintRange)
      appliedKeyRef.current = filtersKey(nextProjectId, result.selectedFilters.memberIds, result.selectedFilters.sprintRange)
    } catch (err) {
      setError(err.message || 'Unable to load analytics')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()

    const loadProjects = async () => {
      try {
        setLoading(true)
        const response = await fetch(`${API_BASE}/projects`, { signal: controller.signal })
        const result = await response.json()
        if (!response.ok || !result.success) throw new Error(result.message || 'Unable to load projects')
        setProjects(result.projects)
        if (result.projects.length) {
          const firstProjectId = String(result.projects[0].id)
          setProjectId(firstProjectId)
          await fetchAnalytics(firstProjectId)
        } else {
          setLoading(false)
        }
      } catch (err) {
        if (err.name !== 'AbortError') {
          setError(err.message || 'Unable to load projects')
          setLoading(false)
        }
      }
    }

    loadProjects()
    return () => controller.abort()
  }, [fetchAnalytics])

  useEffect(() => {
    if (autoRefreshTick === 0) return
    const request = lastRequestRef.current
    if (request?.projectId) {
      fetchAnalytics(request.projectId, request.memberIds, request.sprintRange, true)
    }
  }, [autoRefreshTick, fetchAnalytics])

  const handleProjectChange = (event) => {
    const nextProjectId = event.target.value
    setProjectId(nextProjectId)
    setMemberIds([])
    setSprintRange('all')
    fetchAnalytics(nextProjectId, [], 'all')
  }

  const handleMemberChange = (nextMemberIds) => {
    setMemberIds(nextMemberIds)
    if (projectId) fetchAnalytics(projectId, nextMemberIds, sprintRange)
  }

  const handleSprintRangeChange = (event) => {
    const nextSprintRange = event.target.value
    setSprintRange(nextSprintRange)
    if (projectId) fetchAnalytics(projectId, memberIds, nextSprintRange)
  }

  const retry = () => {
    const request = lastRequestRef.current || { projectId, memberIds, sprintRange }
    if (request.projectId) fetchAnalytics(request.projectId, request.memberIds, request.sprintRange, true)
  }

  const selectedMembers = analytics?.teamPerformance || []
  const appliedMemberIds = analytics?.selectedFilters?.memberIds || []
  const individuallySelectedMember = appliedMemberIds.length === 1
    ? selectedMembers.find((member) => member.id === appliedMemberIds[0])
    : null
  const selectedSprintRange = analytics?.selectedFilters?.sprintRange || sprintRange
  const sprintRangeLabel = analytics?.availableRanges?.find((range) => range.value === selectedSprintRange)?.label || 'All Sprints'
  return (
    <div className="analytics-page">
      <header className="analytics-page-header">
        <div>
          <span className="analytics-eyebrow">Workspace intelligence</span>
          <h1>Team Analytics</h1>
          <p>Compare performance, evaluate delivery and track team progress.</p>
        </div>
      </header>

      <section className="analytics-filter-bar" aria-label="Analytics filters">
        <label className="analytics-filter-field">
          <span>Project</span>
          <select value={projectId} onChange={handleProjectChange} disabled={!projects.length}>
            {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
          </select>
        </label>
        <div className="analytics-filter-field">
          <span>Team members</span>
          <MemberPicker members={analytics?.members || []} selectedIds={memberIds} onChange={handleMemberChange} />
        </div>
        <label className="analytics-filter-field">
          <span>Sprint period</span>
          <select value={sprintRange} onChange={handleSprintRangeChange} disabled={!analytics?.availableRanges?.length}>
            {(analytics?.availableRanges || [{ value: 'all', label: 'All Sprints' }]).map((range) => <option key={range.value} value={range.value}>{range.label}</option>)}
          </select>
        </label>
      </section>

      {loading && !analytics ? <div className="analytics-message">Loading team analytics…</div> : null}
      {error ? (
        <div className="analytics-message analytics-error-message">
          <h2>Unable to load analytics</h2><p>{error}</p><button type="button" onClick={retry}>Try again</button>
        </div>
      ) : null}
      {!loading && !error && !analytics && <div className="analytics-message">No projects are available for analysis.</div>}
      {analytics && !error ? (
        <div className={`analytics-content ${loading ? 'analytics-is-refreshing' : ''}`}>
          <div className="analytics-card-column">
            {individuallySelectedMember
              ? <IndividualPerformanceIndicators member={individuallySelectedMember} />
              : <TeamPerformanceComparison members={selectedMembers} sprintRangeLabel={sprintRangeLabel} />}
            <SprintDeliveryQuality sprints={analytics.deliveryQuality} />
          </div>
          <div className="analytics-card-column">
            <SprintPerformanceTrends members={selectedMembers} trends={analytics.performanceTrends} ratingKey={ratingKey} onRatingChange={setRatingKey} />
            <TeamLeaderboard entries={analytics.leaderboard} selectedMemberId={individuallySelectedMember?.id} />
          </div>
        </div>
      ) : null}
    </div>
  )
}

export default Analytics
