import { ChevronDown, Download, FileSpreadsheet, FileText } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'

function ExportActions({ onExport, disabled = false, isExporting = false, className = '' }) {
  const [isOpen, setIsOpen] = useState(false)
  const containerRef = useRef(null)
  const triggerRef = useRef(null)
  const menuRef = useRef(null)
  const menuId = useId()

  useEffect(() => {
    const closeOnOutsideClick = (event) => {
      if (!containerRef.current?.contains(event.target)) setIsOpen(false)
    }
    const closeOnEscape = (event) => {
      if (event.key === 'Escape' && isOpen) {
        setIsOpen(false)
        triggerRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', closeOnOutsideClick)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [isOpen])

  useEffect(() => {
    if (isOpen) menuRef.current?.querySelector('button')?.focus()
  }, [isOpen])

  const exportAs = (format) => {
    setIsOpen(false)
    onExport(format)
  }

  return (
    <div className={`export-actions ${className}`} ref={containerRef}>
      <button
        type="button"
        className="dashboard-export-button export-trigger"
        ref={triggerRef}
        onClick={() => setIsOpen((open) => !open)}
        disabled={disabled}
        aria-busy={isExporting || undefined}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-controls={menuId}
      >
        <Download size={15} aria-hidden="true" />
        {isExporting ? 'Exporting…' : 'Export'}
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {isOpen && (
        <div className="export-menu" id={menuId} ref={menuRef} role="menu" aria-label="Export format">
          <button type="button" role="menuitem" onClick={() => exportAs('pdf')}>
            <FileText size={16} aria-hidden="true" />
            <span>Export as PDF</span>
          </button>
          <button type="button" role="menuitem" onClick={() => exportAs('xlsx')}>
            <FileSpreadsheet size={16} aria-hidden="true" />
            <span>Export as Excel</span>
          </button>
        </div>
      )}
    </div>
  )
}

export default ExportActions
