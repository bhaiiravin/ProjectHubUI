
function ProjectHeader({
  projectName = 'Project Alpha',
  onAdd = () => {},
  onExport = () => {},
}) {
  return (
    <section className="project-header">

      {/* Breadcrumb */}
      <div className="project-breadcrumb">
        <span>‹</span>
        <span>Projects</span>
        <span>›</span>
        <strong>{projectName}</strong>
      </div>

      {/* Heading and Actions */}
      <div className="project-header-content">

        <div className="project-heading">
          <h1>{projectName}</h1>
          <p>Project Dashboard – Overall Performance</p>
        </div>

        <div className="project-header-actions">

          <button
            className="project-add-button"
            onClick={onAdd}
          >
            <span>+</span> Add
          </button>

          <button
            className="project-export-button"
            onClick={onExport}
          >
            Export <span>⌄</span>
          </button>

        </div>

      </div>

    </section>
  )
}

export default ProjectHeader
