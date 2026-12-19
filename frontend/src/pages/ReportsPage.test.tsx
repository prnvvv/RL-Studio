import { describe, expect, it } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { ThemeProvider } from '../contexts/ThemeContext'
import { ReportsSummaryPage } from './ReportsSummaryPage'
import { ReportsHistoryPage } from './ReportsHistoryPage'
import { ReportsEvaluationsPage } from './ReportsEvaluationsPage'

function renderReports(initialEntry = '/reports') {
  render(
    <ThemeProvider>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/reports" element={<ReportsSummaryPage />} />
          <Route path="/reports/history" element={<ReportsHistoryPage />} />
          <Route path="/reports/evaluations" element={<ReportsEvaluationsPage />} />
          <Route path="/reports/config" element={<ReportsSummaryPage />} />
          <Route path="/reports/artifacts" element={<ReportsSummaryPage />} />
        </Routes>
      </MemoryRouter>
    </ThemeProvider>,
  )
}

describe('ReportsPage', () => {
  it('shows the title, subtitle, and run history tab with labelled filter control', () => {
    renderReports('/reports/history')

    expect(screen.getByRole('heading', { level: 1, name: 'Reports' })).toBeInTheDocument()
    expect(screen.getByText(/review recorded training outcomes/i)).toBeInTheDocument()
    expect(screen.getByLabelText('Filter runs')).toBeInTheDocument()
  })

  it('renders the documented columns even with no records', () => {
    renderReports('/reports/history')

    const table = screen.getByRole('table')
    const headers = within(table).getAllByRole('columnheader')
    expect(headers.map((header) => header.textContent)).toEqual([
      'Run ID',
      'Agent',
      'Environment',
      'Steps',
      'Final Reward',
      'Success Rate',
      'Status',
      'Date',
    ])
  })

  it('states that no run records exist instead of showing example rows', () => {
    renderReports('/reports/history')

    expect(screen.getByText('No runs recorded for this project')).toBeInTheDocument()
    expect(screen.getAllByRole('row')).toHaveLength(2) // header + empty cell
    expect(screen.queryByText('run_0001')).not.toBeInTheDocument()
  })

  it('does not present the page as live, historical, or demo data', () => {
    renderReports('/reports/history')

    expect(screen.getByText('No data source')).toBeInTheDocument()
    expect(
      screen.queryByText(/live telemetry|demo data|demonstration data/i),
    ).not.toBeInTheDocument()
  })

  it('explains why the filter is disabled rather than letting it silently do nothing', () => {
    renderReports('/reports/history')

    const input = screen.getByLabelText('Filter runs')
    expect(input).toBeDisabled()
    expect(screen.getByRole('status', { name: 'Filter results' })).toHaveTextContent(
      /no runs loaded/i,
    )
  })

  it('never renders an export action while export is unimplemented', () => {
    renderReports('/reports/history')

    expect(screen.queryByRole('button', { name: /export|download/i })).not.toBeInTheDocument()
  })

  it('offers no per-row actions', () => {
    renderReports('/reports/history')

    const table = screen.getByRole('table')
    expect(within(table).queryAllByRole('button')).toHaveLength(0)
    expect(within(table).queryAllByRole('link')).toHaveLength(0)
  })

  it('shows no evaluation panel until a run is selected (evaluations live in the run report)', () => {
    renderReports('/reports')
    expect(
      screen.queryByRole('region', { name: 'Recovery acceptance record' }),
    ).not.toBeInTheDocument()
  })

  it('displays a connected recovery acceptance record honestly when ids are supplied', async () => {
    renderReports('/reports?incidentId=inc_demo&evaluationId=eval_demo')
    const summary = await screen.findByRole('region', { name: 'Recovery acceptance record' })
    expect(
      await within(summary).findByText(/The evaluation record could not be loaded/),
    ).toBeInTheDocument()
  })

  it('presents the redesigned header and marks Reports as the active destination', () => {
    renderReports('/reports')
    expect(screen.getByText('Training analytics')).toBeInTheDocument()
    const nav = screen.getByRole('navigation', { name: 'Primary' })
    expect(within(nav).getByRole('link', { name: 'Reports' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(within(nav).getAllByRole('link', { current: 'page' })).toHaveLength(1)
  })

  it('uses a purposeful empty state with no decorative image role or fabricated rows', () => {
    renderReports('/reports/history')
    const history = screen.getByRole('region', { name: 'Run history' })
    expect(within(history).getByText('No runs recorded for this project')).toBeInTheDocument()
    expect(
      within(history).getByText('When this project has recorded runs, they will appear here.'),
    ).toBeInTheDocument()
    expect(within(history).queryByRole('img')).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /run_/ })).not.toBeInTheDocument()
  })
})
