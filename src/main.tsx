import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './styles.css'
import { addPhotos, db, requestPersistence } from './db/appdb'

void requestPersistence()

if (import.meta.env.DEV) {
  // Handles for poking at the app from the browser console during development.
  Object.assign(window, { __pw: { db, addPhotos } })
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
