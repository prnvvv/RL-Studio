import { BrowserRouter } from 'react-router-dom'
import { ClerkProvider } from '@clerk/react'
import { ActiveProjectProvider } from '../contexts/ActiveProjectContext'
import { KeyboardNavigationProvider } from '../contexts/KeyboardNavigationContext'
import { LayoutPreferencesProvider } from '../contexts/LayoutPreferencesContext'
import { ThemeProvider } from '../contexts/ThemeContext'
import { AppRouter } from './router'

function App() {
  return (
    <BrowserRouter>
      <ClerkProvider>
        <ThemeProvider>
          <LayoutPreferencesProvider>
            <KeyboardNavigationProvider>
              <ActiveProjectProvider>
                <AppRouter />
              </ActiveProjectProvider>
            </KeyboardNavigationProvider>
          </LayoutPreferencesProvider>
        </ThemeProvider>
      </ClerkProvider>
    </BrowserRouter>
  )
}

export default App
