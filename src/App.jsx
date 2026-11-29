import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import {
  ShieldCheck, LogOut, Bell, Search, BarChart3, Flag, LayoutDashboard, CheckCheck, Briefcase,
} from 'lucide-react';
import { apiFetch, getToken, setToken } from './lib/api';
import AuthScreen from './components/AuthScreen';
import PublicVerifierModal from './components/PublicVerifierModal';
import OfferAuditModal from './components/OfferAuditModal';
import FraudReportModal from './components/FraudReportModal';

const CandidatePortal = lazy(() => import('./components/CandidatePortal'));
const HrPortal = lazy(() => import('./components/HrPortal'));
const AdminPortal = lazy(() => import('./components/AdminPortal'));
const TransparencyDashboard = lazy(() => import('./components/TransparencyDashboard'));

function PortalFallback() {
  return (
    <div role="status" aria-live="polite" className="p-8 text-center text-sm text-slate-600">
      Loading OfferTrust workspace...
    </div>
  );
}

export default function App() {
  const [user, setUser] = useState(null);
  const [loadingAuth, setLoadingAuth] = useState(true);
  const [view, setView] = useState('portal'); // 'portal' | 'transparency'
  const [candidateSection, setCandidateSection] = useState('feed'); // 'feed' | 'applied' | 'offers'
  const [verifierOpen, setVerifierOpen] = useState(false);
  const [auditOffer, setAuditOffer] = useState(null);
  const [fraudModal, setFraudModal] = useState({ open: false, initialTarget: null });
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);

  const refreshSession = useCallback(async () => {
    const token = getToken();
    if (!token) {
      setLoadingAuth(false);
      return;
    }
    try {
      const res = await apiFetch('/api/auth/me');
      setUser(res.user);
      setUnreadCount(res.unreadNotifications || 0);
    } catch {
      setToken('');
      setUser(null);
    } finally {
      setLoadingAuth(false);
    }
  }, []);

  useEffect(() => {
    refreshSession();
  }, [refreshSession]);

  useEffect(() => {
    if (!notificationsOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setNotificationsOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [notificationsOpen]);

  const loadNotifications = useCallback(async () => {
    try {
      const res = await apiFetch('/api/notifications');
      setNotifications(res.notifications || []);
      setUnreadCount((res.notifications || []).filter((n) => !n.is_read).length);
    } catch {
      // ignore transient notification fetch errors
    }
  }, []);

  async function markAllRead() {
    await apiFetch('/api/notifications/read-all', { method: 'POST' });
    setUnreadCount(0);
    setNotifications((prev) => prev.map((n) => ({ ...n, is_read: 1 })));
  }

  function handleAuthenticated(token, authedUser) {
    setToken(token);
    setUser(authedUser);
    setView('portal');
    setCandidateSection('feed');
    loadNotifications();
  }

  function handleLogout() {
    setToken('');
    setUser(null);
    setNotificationsOpen(false);
  }

  if (loadingAuth) {
    return (
      <div role="status" aria-live="polite" className="min-h-screen flex items-center justify-center bg-slate-50 text-slate-600 text-sm">
        Initializing OfferTrust Portal...
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <AuthScreen onAuthenticated={handleAuthenticated} onOpenVerifier={() => setVerifierOpen(true)} />
        <PublicVerifierModal isOpen={verifierOpen} onClose={() => setVerifierOpen(false)} />
      </>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:px-4 focus:py-2 focus:rounded-lg focus:bg-indigo-600 focus:text-white focus:text-sm focus:font-semibold"
      >
        Skip to main content
      </a>

      {/* App Header */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-sm shrink-0" aria-hidden="true">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="font-bold text-slate-900 leading-tight truncate">OfferTrust</div>
              <div className="text-[11px] text-slate-600 truncate">
                <span className="uppercase font-semibold text-indigo-700">{user.role}</span> &middot; {user.fullName}
                {user.profession ? ` (${user.profession})` : ''}
              </div>
            </div>
          </div>

          <nav aria-label="Portal navigation" className="flex items-center gap-2 shrink-0">
            {user.role === 'candidate' && (
              <button
                type="button"
                onClick={() => { setView('portal'); setCandidateSection('applied'); }}
                aria-current={view === 'portal' && candidateSection === 'applied' ? 'page' : undefined}
                className={`px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold flex items-center gap-1.5 border transition ${view === 'portal' && candidateSection === 'applied' ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100'}`}
              >
                <Briefcase className="w-4 h-4" aria-hidden="true" />
                <span>Applied Jobs</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setView('portal');
                if (user.role === 'candidate' && candidateSection === 'applied') setCandidateSection('feed');
              }}
              aria-current={view === 'portal' && (user.role !== 'candidate' || candidateSection !== 'applied') ? 'page' : undefined}
              className={`px-3 py-2 rounded-xl text-xs sm:text-sm font-medium flex items-center gap-1.5 ${view === 'portal' && (user.role !== 'candidate' || candidateSection !== 'applied') ? 'bg-indigo-50 text-indigo-700' : 'text-slate-600 hover:bg-slate-100'}`}
            >
              <LayoutDashboard className="w-4 h-4" aria-hidden="true" />
              <span className="hidden sm:inline">{user.role === 'candidate' ? 'Offers & Jobs' : 'My Portal'}</span>
            </button>

            <button
              type="button"
              onClick={() => setView('transparency')}
              aria-current={view === 'transparency' ? 'page' : undefined}
              className={`px-3 py-2 rounded-xl text-xs sm:text-sm font-medium flex items-center gap-1.5 ${view === 'transparency' ? 'bg-indigo-50 text-indigo-700' : 'text-slate-600 hover:bg-slate-100'}`}
            >
              <BarChart3 className="w-4 h-4" aria-hidden="true" />
              <span className="hidden md:inline">Transparency</span>
            </button>

            <button
              type="button"
              onClick={() => setVerifierOpen(true)}
              className="px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-medium flex items-center gap-1.5"
            >
              <Search className="w-4 h-4 text-emerald-400" aria-hidden="true" />
              <span className="hidden lg:inline">Verify Offer ID</span>
            </button>

            <button
              type="button"
              onClick={() => setFraudModal({ open: true, initialTarget: null })}
              className="px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs sm:text-sm font-medium flex items-center gap-1.5"
            >
              <Flag className="w-4 h-4" aria-hidden="true" />
              <span className="hidden lg:inline">Report Fraud</span>
            </button>

            {/* Notifications */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  const next = !notificationsOpen;
                  setNotificationsOpen(next);
                  if (next) loadNotifications();
                }}
                aria-label={`Notifications (${unreadCount} unread)`}
                aria-expanded={notificationsOpen}
                aria-haspopup="true"
                className="p-2 rounded-xl border border-slate-200 hover:bg-slate-100 text-slate-700 relative"
              >
                <Bell className="w-4 h-4" aria-hidden="true" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notificationsOpen && (
                <div
                  role="region"
                  aria-label="Recent notifications"
                  className="absolute right-0 mt-2 w-80 rounded-2xl bg-white shadow-xl border border-slate-200 overflow-hidden z-40"
                >
                  <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
                    <span className="font-semibold text-xs text-slate-900">Notifications</span>
                    <button type="button" onClick={markAllRead} className="text-[11px] text-indigo-600 hover:underline flex items-center gap-1">
                      <CheckCheck className="w-3.5 h-3.5" aria-hidden="true" /> Mark all read
                    </button>
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                    {notifications.length === 0 ? (
                      <div className="p-4 text-xs text-slate-500 text-center">No notifications yet.</div>
                    ) : (
                      notifications.map((n) => (
                        <div key={n.id} className={`p-3 text-xs ${n.is_read ? 'bg-white' : 'bg-indigo-50/40'}`}>
                          <div className="font-semibold text-slate-900">{n.title}</div>
                          <div className="text-slate-600 mt-0.5">{n.message}</div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={handleLogout}
              aria-label="Sign out"
              className="p-2 rounded-xl border border-slate-200 hover:bg-slate-100 text-slate-600"
            >
              <LogOut className="w-4 h-4" aria-hidden="true" />
            </button>
          </nav>
        </div>
      </header>

      {/* Main Content */}
      <main id="main-content" tabIndex={-1} className="max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 flex-1 focus:outline-none">
        <Suspense fallback={<PortalFallback />}>
          {view === 'transparency' ? (
            <TransparencyDashboard />
          ) : user.role === 'candidate' ? (
            <CandidatePortal
              user={user}
              section={candidateSection}
              onChangeSection={setCandidateSection}
              onUserUpdated={setUser}
              onInspectAudit={setAuditOffer}
              onReportFraud={(target) => setFraudModal({ open: true, initialTarget: target })}
            />
          ) : user.role === 'admin' ? (
            <AdminPortal onInspectAudit={setAuditOffer} />
          ) : (
            <HrPortal
              user={user}
              onInspectAudit={setAuditOffer}
              onReportFraud={(target) => setFraudModal({ open: true, initialTarget: target })}
            />
          )}
        </Suspense>
      </main>

      <footer className="border-t border-slate-200 bg-white py-4 px-4 text-center text-xs text-slate-500">
        OfferTrust &mdash; Transparent &amp; Verified Recruitment Offer Portal &middot; Consent-Gated Compensation &middot; SHA-256 Audit Ledger
      </footer>

      <PublicVerifierModal isOpen={verifierOpen} onClose={() => setVerifierOpen(false)} />
      <OfferAuditModal offer={auditOffer} onClose={() => setAuditOffer(null)} />
      <FraudReportModal
        isOpen={fraudModal.open}
        initialTarget={fraudModal.initialTarget}
        onClose={() => setFraudModal({ open: false, initialTarget: null })}
      />
    </div>
  );
}
