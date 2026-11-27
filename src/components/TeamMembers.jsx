
import { ratingStatus } from '../utils/statusStyles'

function TeamMembers({ members = [], onViewMember = () => {} }) {
  return (
    <section className="team-members-section">
      <div className="section-heading">
        <div>
          <h2>Team Members</h2>
          <p>Project team and individual performance overview</p>
        </div>
        <span className="section-count">{members.length} Members</span>
      </div>

      <div className="table-wrapper">
        <table className="project-data-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Designation</th>
              <th>Tech Stack</th>
              <th>Bandwidth</th>
              <th>Key Updates</th>
              <th>Latest Rating</th>
              <th>Action</th>
            </tr>
          </thead>

          <tbody>
            {members.length > 0 ? (
              members.map((member) => {
                const latestRatingStatus = ratingStatus(member.latestRating)
                return <tr key={member.id}>
                  <td className="member-name">
                    <span className="member-initial">{member.name?.charAt(0)}</span>
                    <span>{member.name}</span>
                  </td>
                  <td>{member.designation}</td>
                  <td>{member.techStack}</td>
                  <td>{member.bandwidth}</td>
                  <td className="member-key-updates">{member.keyUpdates}</td>
                  <td className={`member-rating rating-indicator is-${latestRatingStatus.key}`}>
                    {member.latestRating === null || member.latestRating === undefined ? 'N/A' : <>{Number(member.latestRating).toFixed(2)} <small>/ 5 · {latestRatingStatus.label}</small></>}
                  </td>
                  <td className="member-action-cell">
                    <button
                      className="member-view-button"
                      onClick={() => onViewMember(member)}
                    >
                      View
                    </button>
                  </td>
                </tr>
              })
            ) : (
              <tr>
                <td colSpan="7" className="empty-table-message">
                  No team members available.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  )
}

export default TeamMembers
