import { useEffect, useState } from 'react';
import {
  ShieldCheck, LogOut, Bell, Search, BarChart3, Flag, LayoutDashboard, CheckCheck, Briefcase,
} from 'lucide-react';
import { apiFetch, getToken, setToken } from './lib/api';
import AuthScreen from './components/AuthScreen';
import CandidatePortal from './components/CandidatePortal';
import HrPortal from './components/HrPortal';
import AdminPortal from './components/AdminPortal';
import TransparencyDashboard from './components/TransparencyDashboard';
import PublicVerifierModal from './components/PublicVerifierModal';
import OfferAuditModal from './components/OfferAuditModal';
import FraudReportModal from './components/FraudReportModal';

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

  async function refreshSession() {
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
  }

  useEffect(() => {
    refreshSession();
  }, []);

  async function loadNotifications() {
    try {
      const res = await apiFetch('/api/notifications');
      setNotifications(res.notifications || []);
      setUnreadCount((res.notifications || []).filter((n) => !n.is_read).length);
    } catch {
      // ignore
    }
  }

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
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-slate-600 text-sm">
        Initializing work_with_company.com...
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
      {/* App Header — Brand & Profile on Left, Applied Jobs & Actions Opposite on Right */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          {/* Left: Brand + Profile Pill */}
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-sm shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="font-bold text-slate-900 leading-tight truncate">work_with_company.com</div>
              <div className="text-[11px] text-slate-500 truncate">
                <span className="uppercase font-semibold text-indigo-600">{user.role}</span> &middot; {user.fullName}
                {user.profession ? ` (${user.profession})` : ''}
              </div>
            </div>
          </div>

          {/* Right: Opposite side from Profile — Applied Jobs button (for candidates) + Portal Actions */}
          <div className="flex items-center gap-2 shrink-0">
            {user.role === 'candidate' && (
              <button
                onClick={() => { setView('portal'); setCandidateSection('applied'); }}
                className={`px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold flex items-center gap-1.5 border transition ${view === 'portal' && candidateSection === 'applied' ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100'}`}
              >
                <Briefcase className="w-4 h-4" />
                <span>Applied Jobs</span>
              </button>
            )}

            <button
              onClick={() => {
                setView('portal');
                if (user.role === 'candidate' && candidateSection === 'applied') setCandidateSection('feed');
              }}
              className={`px-3 py-2 rounded-xl text-xs sm:text-sm font-medium flex items-center gap-1.5 ${view === 'portal' && (user.role !== 'candidate' || candidateSection !== 'applied') ? 'bg-indigo-50 text-indigo-700' : 'text-slate-600 hover:bg-slate-100'}`}
            >
              <LayoutDashboard className="w-4 h-4" />
              <span className="hidden sm:inline">{user.role === 'candidate' ? 'Jobs & Offers' : 'My Portal'}</span>
            </button>

            <button
              onClick={() => setView('transparency')}
              className={`px-3 py-2 rounded-xl text-xs sm:text-sm font-medium flex items-center gap-1.5 ${view === 'transparency' ? 'bg-indigo-50 text-indigo-700' : 'text-slate-600 hover:bg-slate-100'}`}
            >
              <BarChart3 className="w-4 h-4" />
              <span className="hidden md:inline">Transparency</span>
            </button>

            <button
              onClick={() => setVerifierOpen(true)}
              className="px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-medium flex items-center gap-1.5"
            >
              <Search className="w-4 h-4 text-emerald-400" />
              <span className="hidden lg:inline">Verify ID</span>
            </button>

            <button
              onClick={() => setFraudModal({ open: true, initialTarget: null })}
              className="px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs sm:text-sm font-medium flex items-center gap-1.5"
            >
              <Flag className="w-4 h-4" />
              <span className="hidden lg:inline">Report Fraud</span>
            </button>

            {/* Notifications */}
            <div className="relative">
              <button
                onClick={() => {
                  const next = !notificationsOpen;
                  setNotificationsOpen(next);
                  if (next) loadNotifications();
                }}
                className="p-2 rounded-xl border border-slate-200 hover:bg-slate-100 text-slate-700 relative"
                title="Notifications"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notificationsOpen && (
                <div className="absolute right-0 mt-2 w-80 rounded-2xl bg-white shadow-xl border border-slate-200 overflow-hidden z-40">
                  <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
                    <span className="font-semibold text-xs text-slate-900">Notifications</span>
                    <button onClick={markAllRead} className="text-[11px] text-indigo-600 hover:underline flex items-center gap-1">
                      <CheckCheck className="w-3.5 h-3.5" /> Mark all read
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
              onClick={handleLogout}
              className="p-2 rounded-xl border border-slate-200 hover:bg-slate-100 text-slate-600"
              title="Sign Out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 flex-1">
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
      </main>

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
