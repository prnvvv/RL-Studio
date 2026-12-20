import { createContext, useContext, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useTheme } from './ThemeContext'
import { usePersistentState } from '../hooks/usePersistentState'

const DESTINATIONS = [
  { key: '1', label: 'Projects', path: '/projects' },
  { key: '2', label: 'Studio', path: '/studio' },
  { key: '3', label: 'Monitoring', path: '/monitoring' },
  { key: '4', label: 'Reports', path: '/reports' },
  { key: '5', label: 'Diagnosis & Recovery', path: '/diagnosis-recovery' },
  { key: '6', label: 'Settings', path: '/settings' },
] as const

interface KeyboardNavContextValue {
  helpOpen: boolean
  keyboardMode: boolean
  openHelp: () => void
  closeHelp: () => void
  toggleKeyboardMode: () => void
}

const KeyboardNavContext = createContext<KeyboardNavContextValue | undefined>(undefined)

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
}

export function KeyboardNavigationProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate()
  const location = useLocation()
  const { theme, setTheme } = useTheme()
  const [helpOpen, setHelpOpen] = useState(false)
  const [keyboardMode, setKeyboardMode] = usePersistentState<boolean>(
    'rl-studio.keyboardNav',
    false,
    (value): value is boolean => typeof value === 'boolean',
  )

  useEffect(() => {
    document.documentElement.dataset.keyboardNav = keyboardMode ? 'on' : 'off'
  }, [keyboardMode])

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setHelpOpen(false)
        return
      }
      if (isEditableTarget(event.target)) return

      if (
        event.key === '?' ||
        ((event.ctrlKey || event.metaKey) && !event.altKey && event.key === '/')
      ) {
        event.preventDefault()
        setHelpOpen((open) => !open)
        return
      }

      if (!event.altKey || event.ctrlKey || event.metaKey) return

      const destination = DESTINATIONS.find((item) => item.key === event.key)
      if (destination) {
        event.preventDefault()
        setHelpOpen(false)
        navigate(destination.path)
        return
      }

      switch (event.key.toLowerCase()) {
        case 'k':
          event.preventDefault()
          setKeyboardMode(!keyboardMode)
          break
        case 'm':
          event.preventDefault()
          setTheme(theme === 'high-contrast' ? 'dark' : 'high-contrast')
          break
        case 'e':
          event.preventDefault()
          navigate(`/monitoring/events${location.search}`)
          break
        case 'o':
          event.preventDefault()
          document.getElementById('main-content')?.focus()
          break
        default:
          break
      }
    }

    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [keyboardMode, location.search, navigate, setKeyboardMode, setTheme, theme])

  const value: KeyboardNavContextValue = {
    helpOpen,
    keyboardMode,
    openHelp: () => setHelpOpen(true),
    closeHelp: () => setHelpOpen(false),
    toggleKeyboardMode: () => setKeyboardMode(!keyboardMode),
  }

  return (
    <KeyboardNavContext.Provider value={value}>
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      {children}
      {helpOpen ? (
        <div
          className="shortcut-backdrop"
          onClick={value.closeHelp}
          role="presentation"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Keyboard shortcuts"
            className="shortcut-dialog"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="shortcut-dialog__head">
              <h2>Keyboard shortcuts</h2>
              <button type="button" className="mon-button" onClick={value.closeHelp} autoFocus>
                Close
              </button>
            </div>
            <table className="shortcut-table">
              <tbody>
                <tr>
                  <th scope="row">?</th>
                  <td>Show or hide this panel</td>
                </tr>
                <tr>
                  <th scope="row">Alt + 1…6</th>
                  <td>Projects, Studio, Monitoring, Reports, Diagnosis, Settings</td>
                </tr>
                <tr>
                  <th scope="row">Alt + E</th>
                  <td>Open the monitoring event panel for the current scope</td>
                </tr>
                <tr>
                  <th scope="row">Alt + O</th>
                  <td>Focus the main content region</td>
                </tr>
                <tr>
                  <th scope="row">Alt + M</th>
                  <td>Toggle the high-contrast theme</td>
                </tr>
                <tr>
                  <th scope="row">Alt + K</th>
                  <td>
                    {keyboardMode ? 'Turn off' : 'Turn on'} enhanced keyboard focus ({keyboardMode
                      ? 'on'
                      : 'off'})
                  </td>
                </tr>
                <tr>
                  <th scope="row">Esc</th>
                  <td>Close this panel</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </KeyboardNavContext.Provider>
  )
}

export function useKeyboardNav(): KeyboardNavContextValue {
  const context = useContext(KeyboardNavContext)
  if (context === undefined) {
    throw new Error('useKeyboardNav must be used within a KeyboardNavigationProvider')
  }
  return context
}
