import {
  BarChart3,
  FolderKanban,
  Home,
  LogOut,
} from 'lucide-react'

function Sidebar({
  activePage = 'Projects',
  onNavigate = () => {},
  isOpen = false,
  onClose = () => {},
}) {
  const navItems = [
    { name: 'Home', icon: Home },
    { name: 'Projects', icon: FolderKanban },
    { name: 'Analytics', icon: BarChart3 },
    { name: 'Reports', icon: BarChart3 },
  ]

  return (
    <>
      <button className={`sidebar-backdrop ${isOpen ? 'is-open' : ''}`} onClick={onClose} aria-label="Close navigation" tabIndex={isOpen ? 0 : -1} />
      <aside className={`sidebar ${isOpen ? 'is-mobile-open' : ''}`}>
      <div className="sidebar-brand">
        <div className="sidebar-logo">P</div>
        <span>ProjectHub</span>
      </div>

      <p className="sidebar-section-label">Workspace</p>
      <nav className="sidebar-navigation" aria-label="Main navigation">
        {navItems.map((item) => {
          const Icon = item.icon
          return (
            <button
              key={item.name}
              className={`sidebar-nav-item ${activePage === item.name ? 'active' : ''}`}
              onClick={() => onNavigate(item.name)}
            >
              <span className="sidebar-nav-icon"><Icon size={18} strokeWidth={1.8} /></span>
              <span>{item.name}</span>
            </button>
          )
        })}
      </nav>

      <div className="sidebar-bottom">
        <div className="sidebar-profile">
          <div className="sidebar-avatar">U</div>
          <div className="sidebar-profile-info">
            <strong>User</strong>
            <span>Super User</span>
          </div>
        </div>

        <button className="sidebar-logout" onClick={() => alert('Logout functionality will be added later.')}>
          <LogOut size={17} />
          Logout
        </button>
      </div>
      </aside>
    </>
  )
}

export default Sidebar
