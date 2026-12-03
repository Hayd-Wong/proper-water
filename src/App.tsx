import { HashRouter, NavLink, Navigate, Route, Routes } from 'react-router'
import { DEV_DB } from './db/appdb'
import { CalibratePage } from './ui/pages/CalibratePage'
import { PadsPage } from './ui/pages/PadsPage'
import { ResultsPage } from './ui/pages/ResultsPage'
import { StripsPage } from './ui/pages/StripsPage'

function Header() {
  const tab = ({ isActive }: { isActive: boolean }) => (isActive ? 'active' : '')
  return (
    <header className="app-header">
      <NavLink to="/strips" className="brand">
        <svg width="22" height="22" viewBox="0 0 64 64" aria-hidden="true">
          <path d="M32 3C21 18 11 30 11 41a21 21 0 0 0 42 0C53 30 43 18 32 3z" fill="currentColor" />
          <rect x="27" y="22" width="10" height="34" rx="2" fill="var(--card)" />
        </svg>
        Proper Water
      </NavLink>
      {DEV_DB && (
        <span className="dev-db" title="Development only: ?db= in the address opens a separate database">
          {DEV_DB}
        </span>
      )}
      <nav aria-label="Pages">
        <NavLink to="/strips" className={tab}>
          Strips
        </NavLink>
        <NavLink to="/calibrate" className={tab}>
          Calibrate
        </NavLink>
        <NavLink to="/results" className={tab}>
          Results
        </NavLink>
      </nav>
    </header>
  )
}

export default function App() {
  return (
    <HashRouter>
      <Header />
      <main>
        <Routes>
          <Route path="/strips" element={<StripsPage />} />
          <Route path="/strips/:id" element={<PadsPage />} />
          <Route path="/calibrate" element={<CalibratePage />} />
          <Route path="/results" element={<ResultsPage />} />
          <Route path="*" element={<Navigate to="/strips" replace />} />
        </Routes>
      </main>
      <footer className="app-footer">
        Everything runs in this browser. Photos, labels and the calibration are saved here (IndexedDB) and never uploaded. To
        share with your group, save a project file on the Results page.
        <div className="muted">Version {__APP_VERSION__}</div>
      </footer>
    </HashRouter>
  )
}
