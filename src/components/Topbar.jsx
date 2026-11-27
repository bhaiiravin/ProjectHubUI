import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, Bell, Check, CheckCheck, Clock, Inbox, Menu, Moon, Search, Sun, X } from 'lucide-react'
import useAutoRefreshTick from '../hooks/useAutoRefreshTick'
import { API_BASE_URL } from '../config/api'

const COMPANY_OVERVIEW_API = `${API_BASE_URL}/company-overview`
const NOTIFICATIONS_API = `${API_BASE_URL}/notifications`

function formatNotificationTime(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value

  const now = new Date()
  const diffMs = now.getTime() - date.getTime()
  const diffMins = Math.floor(diffMs / 60000)
  const diffHours = Math.floor(diffMins / 60)
  const diffDays = Math.floor(diffHours / 24)

  if (diffMins < 1) return 'Just now'
  if (diffMins < 60) return `${diffMins}m ago`
  if (diffHours < 24) return `${diffHours}h ago`
  if (diffDays === 1) return 'Yesterday'
  if (diffDays < 7) return `${diffDays}d ago`

  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date)
}

function Topbar({
  searchValue = '',
  onSearchChange = () => {},
  onSelectProject = () => {},
  onSelectMember = () => {},
  darkMode = false,
  onToggleTheme = () => {},
  onMenuToggle = () => {},
  isMobileNavOpen = false,
}) {
  const [searchData, setSearchData] = useState(null)
  const [isLoading, setIsLoading] = useState(true)
  const [hasLoadError, setHasLoadError] = useState(false)
  const [isOpen, setIsOpen] = useState(false)
  const [activeResultIndex, setActiveResultIndex] = useState(-1)
  const searchRef = useRef(null)
  const inputRef = useRef(null)
  const query = searchValue.trim()

  // Notification state
  const [notifications, setNotifications] = useState([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [isNotificationOpen, setIsNotificationOpen] = useState(false)
  const [isNotificationsLoading, setIsNotificationsLoading] = useState(false)
  const [notificationError, setNotificationError] = useState('')
  const [isMarkingAll, setIsMarkingAll] = useState(false)
  const notificationRef = useRef(null)
  const pendingMarkReadRef = useRef(new Set())
  const autoRefreshTick = useAutoRefreshTick()

  // Load notifications in background on mount and auto-refresh ticks
  useEffect(() => {
    const controller = new AbortController()

    const loadNotifications = async () => {
      try {
        const response = await fetch(NOTIFICATIONS_API, { signal: controller.signal })
        const result = await response.json()

        if (!controller.signal.aborted && response.ok && result.success) {
          setNotifications(result.notifications || [])
          setUnreadCount(
            result.unreadCount ?? (result.notifications || []).filter((n) => !n.isRead).length
          )
        }
      } catch (error) {
        if (error.name !== 'AbortError') {
          console.debug('Background notification fetch error:', error)
        }
      }
    }

    loadNotifications()
    return () => controller.abort()
  }, [autoRefreshTick])

  // Explicit interactive fetch (used when opening dropdown or retrying on error)
  const fetchNotificationsInteractive = useCallback(async () => {
    try {
      setIsNotificationsLoading(true)
      setNotificationError('')
      const response = await fetch(NOTIFICATIONS_API)
      const result = await response.json()

      if (!response.ok || !result.success) {
        throw new Error(result.message || 'Unable to load notifications')
      }

      setNotifications(result.notifications || [])
      setUnreadCount(
        result.unreadCount ?? (result.notifications || []).filter((n) => !n.isRead).length
      )
    } catch (error) {
      setNotificationError(error.message || 'Unable to load notifications')
    } finally {
      setIsNotificationsLoading(false)
    }
  }, [])


  // Mark single notification as read
  const handleMarkAsRead = useCallback(async (item) => {
    if (item.isRead || pendingMarkReadRef.current.has(item.id)) return

    pendingMarkReadRef.current.add(item.id)
    try {
      const response = await fetch(`${NOTIFICATIONS_API}/${item.id}/mark-read`, {
        method: 'POST',
      })
      const result = await response.json()

      if (response.ok && result.success) {
        setNotifications((prev) =>
          prev.map((n) => (n.id === item.id ? { ...n, isRead: 1 } : n))
        )
        setUnreadCount((prev) => Math.max(0, prev - 1))
      }
    } catch (error) {
      console.error('Failed to mark notification as read:', error)
    } finally {
      pendingMarkReadRef.current.delete(item.id)
    }
  }, [])

  // Mark all unread notifications as read
  const handleMarkAllRead = useCallback(async () => {
    if (unreadCount === 0 || isMarkingAll) return

    setIsMarkingAll(true)
    try {
      const response = await fetch(`${NOTIFICATIONS_API}/mark-all-read`, {
        method: 'POST',
      })
      const result = await response.json()

      if (response.ok && result.success) {
        setNotifications((prev) => prev.map((n) => ({ ...n, isRead: 1 })))
        setUnreadCount(0)
      }
    } catch (error) {
      console.error('Failed to mark all notifications as read:', error)
    } finally {
      setIsMarkingAll(false)
    }
  }, [unreadCount, isMarkingAll])

  // Handle clicking a notification
  const handleNotificationClick = useCallback(
    (item) => {
      handleMarkAsRead(item)
      if (item.projectId) {
        onSelectProject(item.projectId)
        setIsNotificationOpen(false)
      }
    },
    [handleMarkAsRead, onSelectProject]
  )

  const toggleNotifications = () => {
    setIsNotificationOpen((prev) => {
      const next = !prev
      if (next) {
        fetchNotificationsInteractive()
      }
      return next
    })
  }

  // Search data fetching
  useEffect(() => {
    const controller = new AbortController()

    const loadSearchData = async () => {
      try {
        setIsLoading(true)
        setHasLoadError(false)
        const response = await fetch(COMPANY_OVERVIEW_API, { signal: controller.signal })
        const result = await response.json()

        if (!response.ok || !result.success) {
          throw new Error(result.message || 'Unable to load search data')
        }

        setSearchData(result)
      } catch (error) {
        if (error.name !== 'AbortError') setHasLoadError(true)
      } finally {
        if (!controller.signal.aborted) setIsLoading(false)
      }
    }

    loadSearchData()
    return () => controller.abort()
  }, [])

  // Close search and notification dropdown on outside click
  useEffect(() => {
    const closeWhenClickedOutside = (event) => {
      if (!searchRef.current?.contains(event.target)) {
        setIsOpen(false)
        setActiveResultIndex(-1)
      }
      if (!notificationRef.current?.contains(event.target)) {
        setIsNotificationOpen(false)
      }
    }

    document.addEventListener('mousedown', closeWhenClickedOutside)
    return () => document.removeEventListener('mousedown', closeWhenClickedOutside)
  }, [])

  // Close search or notification on Escape key
  useEffect(() => {
    const handleGlobalKeyDown = (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        inputRef.current?.focus()
      } else if (event.key === 'Escape') {
        setIsOpen(false)
        setIsNotificationOpen(false)
      }
    }

    window.addEventListener('keydown', handleGlobalKeyDown)
    return () => window.removeEventListener('keydown', handleGlobalKeyDown)
  }, [])

  const results = useMemo(() => {
    if (!query || !searchData) return []

    const normalizedQuery = query.toLocaleLowerCase()
    const projects = Array.isArray(searchData.portfolio) ? searchData.portfolio : []
    const employees = Array.isArray(searchData.resources?.employees) ? searchData.resources.employees : []
    const projectResults = projects
      .filter((project) => project.name?.toLocaleLowerCase().includes(normalizedQuery))
      .map((project) => ({
        id: `project-${project.id}`,
        type: 'Project',
        name: project.name,
        detail: project.category || 'Project dashboard',
        projectId: project.id,
      }))
    const memberResults = employees.flatMap((employee) => {
      if (!employee.name?.toLocaleLowerCase().includes(normalizedQuery)) return []

      return (employee.projects || []).map((project) => ({
        id: `member-${employee.id}-${project.id}`,
        type: 'Team Member',
        name: employee.name,
        detail: `${employee.designation || 'Team member'} · ${project.name}`,
        employeeId: employee.id,
        projectId: project.id,
      }))
    })

    return [...projectResults, ...memberResults]
  }, [query, searchData])

  const closeSearch = () => {
    setIsOpen(false)
    setActiveResultIndex(-1)
  }

  const selectResult = (result) => {
    if (!result) return

    if (result.type === 'Project') {
      onSelectProject(result.projectId)
    } else {
      onSelectMember({ projectId: result.projectId, employeeId: result.employeeId })
    }

    onSearchChange('')
    closeSearch()
  }

  const handleSubmit = (event) => {
    event.preventDefault()

    if (!query) {
      closeSearch()
      return
    }

    if (activeResultIndex >= 0) {
      selectResult(results[activeResultIndex])
      return
    }

    setIsOpen(true)
  }

  const handleInputChange = (event) => {
    onSearchChange(event.target.value)
    setIsOpen(Boolean(event.target.value.trim()))
    setActiveResultIndex(-1)
  }

  const handleKeyDown = (event) => {
    if (event.key === 'Escape') {
      closeSearch()
      return
    }

    if (!results.length || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return

    event.preventDefault()
    setIsOpen(true)
    setActiveResultIndex((current) => {
      if (event.key === 'ArrowDown') return current >= results.length - 1 ? 0 : current + 1
      return current <= 0 ? results.length - 1 : current - 1
    })
  }

  const showSuggestions = isOpen && Boolean(query)

  return (
    <header className="project-topbar">
      <button
        className="mobile-menu-toggle"
        type="button"
        onClick={onMenuToggle}
        aria-label={isMobileNavOpen ? 'Close navigation' : 'Open navigation'}
        aria-expanded={isMobileNavOpen}
      >
        {isMobileNavOpen ? <X size={20} /> : <Menu size={20} />}
      </button>
      <form className="topbar-search" role="search" ref={searchRef} onSubmit={handleSubmit}>
        <Search className="search-icon" size={19} strokeWidth={2} />
        <input
          ref={inputRef}
          type="search"
          placeholder="Search projects, team members..."
          value={searchValue}
          onChange={handleInputChange}
          onFocus={() => setIsOpen(Boolean(query))}
          onKeyDown={handleKeyDown}
          aria-label="Search projects and team members"
          aria-autocomplete="list"
          aria-controls="global-search-results"
          aria-expanded={showSuggestions}
          aria-activedescendant={activeResultIndex >= 0 ? results[activeResultIndex]?.id : undefined}
        />
        <kbd>Ctrl K</kbd>

        {showSuggestions && (
          <div className="topbar-search-suggestions" id="global-search-results" role="listbox">
            {isLoading ? <p className="topbar-search-status">Loading search data...</p> : null}
            {!isLoading && hasLoadError ? <p className="topbar-search-status">Search is temporarily unavailable.</p> : null}
            {!isLoading && !hasLoadError && results.length === 0 ? (
              <p className="topbar-search-status">No projects or team members match “{query}”.</p>
            ) : null}
            {!isLoading && !hasLoadError && results.map((result, index) => (
              <button
                type="button"
                id={result.id}
                role="option"
                aria-selected={activeResultIndex === index}
                className={`topbar-search-result ${activeResultIndex === index ? 'is-active' : ''}`}
                key={result.id}
                onMouseEnter={() => setActiveResultIndex(index)}
                onClick={() => selectResult(result)}
              >
                <span className="topbar-search-result-type">{result.type}</span>
                <span className="topbar-search-result-copy">
                  <strong>{result.name}</strong>
                  <small>{result.detail}</small>
                </span>
              </button>
            ))}
          </div>
        )}
      </form>
      <div className="topbar-right">
        <button
          className={`topbar-theme-toggle ${darkMode ? 'dark-active' : 'light-active'}`}
          onClick={onToggleTheme}
          title={`Switch to ${darkMode ? 'light' : 'dark'} theme`}
          aria-label={`Switch to ${darkMode ? 'light' : 'dark'} theme`}
        >
          <span className="theme-toggle-track">
            <span className="theme-toggle-knob">
              {darkMode ? <Moon size={13} /> : <Sun size={13} />}
            </span>
          </span>
        </button>

        {/* Functional Notification Dropdown */}
        <div className="topbar-notification-wrapper" ref={notificationRef}>
          <button
            className={`topbar-notification ${isNotificationOpen ? 'is-active' : ''}`}
            title="Notifications"
            onClick={toggleNotifications}
            aria-expanded={isNotificationOpen}
            aria-haspopup="true"
            aria-label={`Notifications ${unreadCount > 0 ? `(${unreadCount} unread)` : ''}`}
          >
            <Bell size={20} strokeWidth={1.8} />
            {unreadCount > 0 && (
              <span className="topbar-notification-badge" aria-hidden="true">
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            )}
          </button>

          {isNotificationOpen && (
            <div
              className="topbar-notification-dropdown"
              role="region"
              aria-label="Notifications panel"
            >
              <div className="notification-dropdown-header">
                <div className="notification-dropdown-title-group">
                  <h3 className="notification-dropdown-title">Notifications</h3>
                  {unreadCount > 0 && (
                    <span className="notification-dropdown-badge">
                      {unreadCount} new
                    </span>
                  )}
                </div>
                {unreadCount > 0 && (
                  <button
                    type="button"
                    className="notification-mark-all-btn"
                    onClick={handleMarkAllRead}
                    disabled={isMarkingAll}
                  >
                    <CheckCheck size={14} />
                    <span>Mark all as read</span>
                  </button>
                )}
              </div>

              {isNotificationsLoading && notifications.length === 0 ? (
                <div className="notification-dropdown-status" role="status">
                  <p>Loading notifications...</p>
                </div>
              ) : notificationError && notifications.length === 0 ? (
                <div className="notification-dropdown-status" role="alert">
                  <AlertCircle size={22} style={{ color: '#dc2626' }} />
                  <h4>Unable to load notifications</h4>
                  <p>{notificationError}</p>
                  <button
                    type="button"
                    className="notification-retry-btn"
                    onClick={fetchNotificationsInteractive}
                  >
                    Try again
                  </button>
                </div>
              ) : notifications.length === 0 ? (
                <div className="notification-dropdown-status">
                  <Inbox size={26} strokeWidth={1.5} />
                  <h4>No notifications</h4>
                  <p>Imported sprint updates and alerts will appear here.</p>
                </div>
              ) : (
                <div className="notification-dropdown-list" role="list">
                  {notifications.map((item) => {
                    const isUnread = !item.isRead
                    return (
                      <button
                        type="button"
                        key={item.id}
                        className={`notification-dropdown-item ${isUnread ? 'is-unread' : ''}`}
                        onClick={() => handleNotificationClick(item)}
                        role="listitem"
                      >
                        <div className="notification-item-icon-wrapper" aria-hidden="true">
                          {isUnread ? <Bell size={14} /> : <Check size={14} />}
                        </div>
                        <div className="notification-item-body">
                          <div className="notification-item-top">
                            {item.projectName && (
                              <span className="notification-project-pill">
                                {item.projectName}
                              </span>
                            )}
                            {item.sprintNumber && (
                              <span className="notification-sprint-pill">
                                Sprint {item.sprintNumber}
                              </span>
                            )}
                            <span className="notification-item-time">
                              <Clock size={11} />
                              {formatNotificationTime(item.createdAt)}
                            </span>
                          </div>
                          <p className="notification-item-desc">{item.description}</p>
                        </div>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        <span className="topbar-divider" />
        <div className="topbar-profile">
          <button className="topbar-user-avatar" title="User Profile">U</button>
          <div className="topbar-profile-tooltip" role="tooltip">
            <strong>User</strong>
            <span>Super Admin</span>
          </div>
        </div>
      </div>
    </header>
  )
}

export default Topbar
