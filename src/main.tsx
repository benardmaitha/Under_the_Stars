import React, { Suspense, lazy } from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './index.css'
import './extra.css'

// The public site is the default. /portal is the owner / organiser / crew area, /ticket/<code> shows a buyer's tickets.
// Both are loaded on demand so they never slow the main site down.
const Portal = lazy(() => import('./portal/Portal'))
const TicketPage = lazy(() => import('./TicketPage'))
const path = window.location.pathname

const root = (() => {
  if (path === '/portal' || path.startsWith('/portal/')) return <Suspense fallback={null}><Portal /></Suspense>
  if (path.startsWith('/ticket/')) return <Suspense fallback={null}><TicketPage /></Suspense>
  return <App />
})()

ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode>{root}</React.StrictMode>)
