
import { useState } from 'react'
import './App.css'

import Sidebar from './components/sidebar'
import Topbar from './components/Topbar'
import CompanyOverview from './pages/CompanyOverview'
import CompanyProjectOverview from './pages/CompanyProjectOverview'
import ProjectDashboard from './pages/ProjectDashboard'
import Analytics from './pages/Analytics'
import Reports from './pages/Reports'

function App() {
  const [darkMode, setDarkMode] = useState(false)
  const [searchValue, setSearchValue] = useState('')
  const [currentScreen, setCurrentScreen] = useState('home')
  const [selectedProjectId, setSelectedProjectId] = useState(null)
  const [selectedMemberId, setSelectedMemberId] = useState(null)
  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false)
  const isProjectsScreen = currentScreen === 'projects' || currentScreen === 'project-dashboard'

  const handleProjectSelect = (projectId) => {
    setSelectedProjectId(projectId)
    setSelectedMemberId(null)
    setCurrentScreen('project-dashboard')
  }

  const handleMemberSelect = ({ projectId, employeeId }) => {
    setSelectedProjectId(projectId)
    setSelectedMemberId(employeeId)
    setCurrentScreen('project-dashboard')
  }

  const handleBackToProjects = () => {
    setSelectedProjectId(null)
    setSelectedMemberId(null)
    setCurrentScreen('projects')
  }

  const handleNavigateHome = () => {
    setSelectedProjectId(null)
    setSelectedMemberId(null)
    setCurrentScreen('home')
  }

  const handleSidebarNavigation = (page) => {
    setIsMobileNavOpen(false)
    if (page === 'Home') {
      handleNavigateHome()
    }

    if (page === 'Projects') {
      handleBackToProjects()
    }

    if (page === 'Analytics') {
      setSelectedProjectId(null)
      setSelectedMemberId(null)
      setCurrentScreen('analytics')
    }

    if (page === 'Reports') {
      setSelectedProjectId(null)
      setSelectedMemberId(null)
      setCurrentScreen('reports')
    }
  }

  const activePage = currentScreen === 'home'
    ? 'Home'
    : isProjectsScreen
      ? 'Projects'
      : currentScreen === 'analytics'
        ? 'Analytics'
        : currentScreen === 'reports'
          ? 'Reports'
        : ''

  return (
    <div className={`app ${darkMode ? 'dark' : 'light'}`}>
      <Sidebar
        activePage={activePage}
        onNavigate={handleSidebarNavigation}
        isOpen={isMobileNavOpen}
        onClose={() => setIsMobileNavOpen(false)}
      />

      <main className="main-content">
        <Topbar
          searchValue={searchValue}
          onSearchChange={setSearchValue}
          onSelectProject={handleProjectSelect}
          onSelectMember={handleMemberSelect}
          darkMode={darkMode}
          onToggleTheme={() => setDarkMode(!darkMode)}
          onMenuToggle={() => setIsMobileNavOpen((isOpen) => !isOpen)}
          isMobileNavOpen={isMobileNavOpen}
        />

        <div className="dashboard">
          {currentScreen === 'home' ? (
            <CompanyOverview />
          ) : currentScreen === 'projects' ? (
            <CompanyProjectOverview onSelectProject={handleProjectSelect} />
          ) : currentScreen === 'analytics' ? (
            <Analytics />
          ) : currentScreen === 'reports' ? (
            <Reports />
          ) : (
            <ProjectDashboard
              projectId={selectedProjectId}
              initialMemberId={selectedMemberId}
              onBackToProjects={handleBackToProjects}
            />
          )}
        </div>
      </main>
    </div>
  )
}

export default App
