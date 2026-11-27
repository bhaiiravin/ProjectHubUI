import { useEffect, useState } from 'react'
import { ArrowUpRight, Users } from 'lucide-react'
import useAutoRefreshTick from '../hooks/useAutoRefreshTick'
import { API_BASE_URL } from '../config/api'

const PROJECTS_API = `${API_BASE_URL}/projects`

function CompanyProjectOverview({ onSelectProject = () => {} }) {
  const [projects, setProjects] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [retryCount, setRetryCount] = useState(0)
  const autoRefreshTick = useAutoRefreshTick()

  useEffect(() => {
    const controller = new AbortController()

    const fetchProjects = async () => {
      try {
        setLoading(true)
        setError('')

        const response = await fetch(PROJECTS_API, {
          signal: controller.signal,
        })
        const result = await response.json()

        if (!response.ok || !result.success || !Array.isArray(result.projects)) {
          throw new Error(result.message || 'Unable to load company projects')
        }

        setProjects(result.projects)
      } catch (requestError) {
        if (requestError.name !== 'AbortError') {
          setError(requestError.message || 'Unable to load company projects')
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false)
        }
      }
    }

    fetchProjects()

    return () => controller.abort()
  }, [retryCount, autoRefreshTick])

  const handleRetry = () => setRetryCount((count) => count + 1)

  const handleSelectProject = (projectId) => {
    onSelectProject(projectId)
  }

  if (loading) {
    return (
      <section className="company-project-overview" aria-busy="true">
        <OverviewHeader />
        <div className="company-project-message" role="status">
          Loading company projects...
        </div>
      </section>
    )
  }

  if (error) {
    return (
      <section className="company-project-overview">
        <OverviewHeader />
        <div className="company-project-message company-project-error" role="alert">
          <h2>Unable to load company projects</h2>
          <p>{error}</p>
          <button type="button" onClick={handleRetry}>
            Retry
          </button>
        </div>
      </section>
    )
  }

  return (
    <section className="company-project-overview">
      <OverviewHeader projectCount={projects.length} />

      {projects.length === 0 ? (
        <div className="company-project-message company-project-empty">
          <h2>No projects yet</h2>
          <p>Projects created for the company will appear here.</p>
        </div>
      ) : (
        <div className="company-project-grid">
          {projects.map((project) => {
            const memberCount = Number(project.totalMembers) || 0
            const managerInitials = getInitials(project.manager)

            return (
              <article
                key={project.id}
                className="company-project-card"
                tabIndex="0"
                role="button"
                aria-label={`View ${project.name}`}
                onClick={() => handleSelectProject(project.id)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    handleSelectProject(project.id)
                  }
                }}
              >
                <div className="company-project-card-topline">
                  <span className="company-project-category">{project.category}</span>
                  <span className="company-project-id">{String(project.id).padStart(2, '0')}</span>
                </div>

                <h2>{project.name}</h2>

                <div className="company-project-divider" />

                <div className="company-project-people">
                  <div className="company-project-manager">
                    <span className="company-project-manager-avatar" aria-hidden="true">
                      {managerInitials}
                    </span>
                    <span className="company-project-person-copy">
                      <span>PROJECT MANAGER</span>
                      <strong>{project.manager}</strong>
                    </span>
                  </div>

                  <div className="company-project-team" aria-label={`${memberCount} assigned team members`}>
                    <span className="company-project-team-icon" aria-hidden="true">
                      <Users size={17} strokeWidth={1.9} />
                    </span>
                    <span className="company-project-team-copy">
                      <span>Assigned team</span>
                      <strong>{memberCount}</strong>
                      <em>{memberCount === 1 ? 'member' : 'members'}</em>
                    </span>
                  </div>
                </div>

                <span className="company-project-view-action">
                  View project <span className="company-project-action-icon" aria-hidden="true"><ArrowUpRight size={16} strokeWidth={2.2} /></span>
                </span>
              </article>
            )
          })}
        </div>
      )}
    </section>
  )
}

function OverviewHeader({ projectCount }) {
  return (
    <header className="company-project-header">
      <div>
        <p className="company-project-eyebrow">Company portfolio</p>
        <h1>Our Projects</h1>
        <p className="company-project-introduction">
          Explore the teams and leaders bringing your company&apos;s work to life.
        </p>
      </div>
      {typeof projectCount === 'number' && (
        <span className="company-project-count">
          <strong>{projectCount}</strong>
          <span>{projectCount === 1 ? 'project in portfolio' : 'projects in portfolio'}</span>
        </span>
      )}
    </header>
  )
}

function getInitials(name) {
  const initials = (name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase()

  return initials || '?'
}

export default CompanyProjectOverview
