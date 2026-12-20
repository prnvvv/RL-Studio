import { useLayoutPreferences } from '../../contexts/LayoutPreferencesContext'

export function LayoutPreferencesSection() {
  const {
    sidebarCollapsed,
    setSidebarCollapsed,
    contentWidth,
    setContentWidth,
  } = useLayoutPreferences()

  return (
    <div className="settings-preferences">
      <label className="choice-option">
        <input
          type="checkbox"
          checked={sidebarCollapsed}
          onChange={(event) => setSidebarCollapsed(event.target.checked)}
        />
        <span>
          <span className="settings-preferences__label">Collapse page sidebars</span>
          <span className="settings-preferences__hint">
            Settings navigation starts hidden. Saved in this browser only.
          </span>
        </span>
      </label>

      <label className="settings-preferences__range">
        <span className="settings-preferences__label">Content width: {contentWidth}px</span>
        <input
          type="range"
          min={880}
          max={1600}
          step={40}
          value={contentWidth}
          onChange={(event) => setContentWidth(Number(event.target.value))}
        />
        <span className="settings-preferences__hint">
          Maximum width of the main content column. Applies on the next render.
        </span>
      </label>

      <p role="status" aria-live="polite" className="settings-preferences__status">
        Layout preferences are stored locally under rl-studio.layout.* and do not change runs,
        metrics or backend state.
      </p>
    </div>
  )
}
