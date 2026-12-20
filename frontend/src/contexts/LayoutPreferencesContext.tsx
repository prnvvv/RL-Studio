import { createContext, useContext, useEffect } from 'react'
import type { ReactNode } from 'react'
import { usePersistentState } from '../hooks/usePersistentState'

interface LayoutPreferencesContextValue {
  sidebarCollapsed: boolean
  setSidebarCollapsed: (value: boolean) => void
  contentWidth: number
  setContentWidth: (value: number) => void
}

const LayoutPreferencesContext = createContext<LayoutPreferencesContextValue | undefined>(undefined)

const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean'
const isWidth = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 880 && value <= 1600

export function LayoutPreferencesProvider({ children }: { children: ReactNode }) {
  const [sidebarCollapsed, setSidebarCollapsed] = usePersistentState<boolean>(
    'rl-studio.layout.sidebarCollapsed',
    false,
    isBoolean,
  )
  const [contentWidth, setContentWidth] = usePersistentState<number>(
    'rl-studio.layout.contentWidth',
    1240,
    isWidth,
  )

  useEffect(() => {
    const root = document.documentElement
    root.dataset.sidebarCollapsed = sidebarCollapsed ? 'on' : 'off'
    root.style.setProperty('--app-content-width', `${contentWidth}px`)
  }, [sidebarCollapsed, contentWidth])

  return (
    <LayoutPreferencesContext.Provider
      value={{ sidebarCollapsed, setSidebarCollapsed, contentWidth, setContentWidth }}
    >
      {children}
    </LayoutPreferencesContext.Provider>
  )
}

export function useLayoutPreferences(): LayoutPreferencesContextValue {
  const context = useContext(LayoutPreferencesContext)
  if (context === undefined) {
    throw new Error('useLayoutPreferences must be used within a LayoutPreferencesProvider')
  }
  return context
}
