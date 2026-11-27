
import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'

function SprintDetails({ sprints = [] }) {
  const pageSize = 4
  const [currentPage, setCurrentPage] = useState(1)
  const pageCount = Math.max(1, Math.ceil(sprints.length / pageSize))
  const activePage = Math.min(currentPage, pageCount)
  const visibleSprints = sprints.slice(
    (activePage - 1) * pageSize,
    activePage * pageSize
  )

  return (
    <section className="sprint-details-section">
      <div className="section-heading">
        <div>
          <h2>Sprint Details</h2>
          <p>Sprint-wise delivery and performance records</p>
        </div>
        <span className="section-count">{sprints.length} Sprints</span>
      </div>

      <div className="table-wrapper">
        <table className="project-data-table sprint-data-table">
          <thead>
            <tr>
              <th>Sprint #</th>
              <th>Release #</th>
              <th>Deployment Date</th>
              <th>Task Description</th>
              <th>Project Member</th>
              <th>QA Bugs</th>
              <th>Client Bugs</th>
              <th>Overall Rating</th>
              <th>Status</th>
              <th>Remarks</th>
            </tr>
          </thead>

          <tbody>
            {sprints.length > 0 ? (
              visibleSprints.map((sprint) => (
                <tr key={sprint.id}>
                  <td>{sprint.sprintNumber}</td>
                  <td>{sprint.releaseNumber}</td>
                  <td>{sprint.deploymentDate}</td>
                  <td className="sprint-task-description">
                    {sprint.taskDescription}
                  </td>
                  <td>{sprint.projectMember}</td>
                  <td>{sprint.qaBugs}</td>
                  <td>{sprint.clientBugs}</td>
                  <td className="member-rating">{sprint.overallRating}</td>
                  <td>
                    <span className={`status-pill ${sprint.status?.toLowerCase().replace(/\s+/g, '-')}`}>
                      {sprint.status}
                    </span>
                  </td>
                  <td>{sprint.remarks}</td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan="10" className="empty-table-message">
                  No sprint records available.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {sprints.length > 0 && (
        <nav className="table-pagination" aria-label="Sprint table pagination">
          <span className="pagination-summary">
            Showing {(activePage - 1) * pageSize + 1}–{Math.min(activePage * pageSize, sprints.length)} of {sprints.length}
          </span>
          <div className="pagination-controls">
            <button
              className="pagination-button"
              onClick={() => setCurrentPage((page) => Math.max(1, page - 1))}
              disabled={activePage === 1}
              aria-label="Previous sprint page"
            >
              <ChevronLeft size={15} />
            </button>
            {Array.from({ length: pageCount }, (_, index) => index + 1).map((page) => (
              <button
                key={page}
                className={`pagination-button ${page === activePage ? 'active' : ''}`}
                onClick={() => setCurrentPage(page)}
                aria-label={`Sprint page ${page}`}
                aria-current={page === activePage ? 'page' : undefined}
              >
                {page}
              </button>
            ))}
            <button
              className="pagination-button"
              onClick={() => setCurrentPage((page) => Math.min(pageCount, page + 1))}
              disabled={activePage === pageCount}
              aria-label="Next sprint page"
            >
              <ChevronRight size={15} />
            </button>
          </div>
        </nav>
      )}
    </section>
  )
}

export default SprintDetails
