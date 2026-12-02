import { lazy, Suspense, useState } from 'react'
import {
  LayoutDashboard, Map as MapIcon, FileText, BarChart3, Settings, Bell, LogOut, ChevronRight,
} from 'lucide-react'
import { signOut } from 'firebase/auth'
import { auth } from './firebase'
import { useTilt, ripple } from './useTilt'
import RouteArt from './RouteArt'

const MenuShards = lazy(() => import('./MenuShards'))

// Edit this list to add, remove or rename buttons.
// `href` is where the button goes; '#' means the page is not built yet.
const LINKS = [
  { label: 'Dashboard', hint: 'Overview at a glance', icon: LayoutDashboard, href: '#/dashboard' },
  { label: 'Maps API', hint: 'Customer station map', icon: MapIcon, href: '#/maps' },
  { label: 'Documents', hint: 'Plan file converter', icon: FileText, href: '#/documents' },
  { label: 'Reports', hint: 'Report tables & export', icon: BarChart3, href: '#/reports' },
  { label: 'Notifications', hint: 'Latest updates', icon: Bell, href: '#/notifications' },
  { label: 'Settings', hint: 'Theme & colors', icon: Settings, href: '#/settings' },
]

export default function Home({ user }) {
  const { stage, card } = useTilt()
  const [busy, setBusy] = useState(false)
  const name = user.displayName || user.email.split('@')[0]

  const logout = async (e) => {
    ripple(e)
    setBusy(true)
    try {
      await signOut(auth)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="stage" ref={stage}>
      <Suspense fallback={null}><MenuShards /></Suspense>
      <main className="card home" ref={card}>
        <section className="home-side in">
          <h1>SCC <b>Fleet</b></h1>
          <p className="sub">Signed in as {user.displayName ? `${name} · ${user.email}` : user.email}</p>

          <nav className="home-menu" aria-label="Main menu">
            {LINKS.map(({ label, hint, icon: Icon, href }) => (
              <a key={label} href={href}>
                <span className="ic"><Icon size={20} aria-hidden="true" /></span>
                <span className="tx"><strong>{label}</strong><small>{hint}</small></span>
                <ChevronRight className="ar" size={16} aria-hidden="true" />
              </a>
            ))}
          </nav>

          <button type="button" className="out" onClick={logout} disabled={busy}>
            <LogOut size={15} /> {busy ? 'Signing out…' : 'Sign out'}
          </button>
        </section>
        <RouteArt />
      </main>
    </div>
  )
}
