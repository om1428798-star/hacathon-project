const TOKEN_KEY = 'verioffer_token';

export function getToken() {
  return localStorage.getItem(TOKEN_KEY) || '';
}

export function setToken(token) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export async function apiFetch(path, options = {}) {
  const token = getToken();
  const headers = new Headers(options.headers || {});
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (!(options.body instanceof FormData) && !headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(path, { ...options, headers });
  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();
  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.data = data;
    err.status = res.status;
    throw err;
  }
  return data;
}

export function formatINR(amount) {
  const n = Number(amount || 0);
  if (!n) return 'INR 0';
  const lpa = n / 100000;
  return `INR ${n.toLocaleString('en-IN')} (${lpa.toFixed(1)} LPA)`;
}

export function formatShortINR(amount) {
  const n = Number(amount || 0);
  return `${(n / 100000).toFixed(1)} LPA`;
}

export function verificationBadgeClass(status) {
  switch (status) {
    case 'Verified':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'Pending Verification':
    case 'Pending':
      return 'bg-amber-50 text-amber-700 border-amber-200';
    case 'Rejected':
    case 'Verified Fraud':
    case 'Active':
      return 'bg-rose-50 text-rose-700 border-rose-200';
    case 'Under Investigation':
    case 'Under Appeal':
      return 'bg-indigo-50 text-indigo-700 border-indigo-200';
    case 'Reinstated':
    case 'Dismissed':
      return 'bg-slate-100 text-slate-700 border-slate-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

export function offerStatusBadgeClass(status) {
  switch (status) {
    case 'Joined':
      return 'bg-emerald-600 text-white border-emerald-600';
    case 'Accepted':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'Offered':
      return 'bg-sky-50 text-sky-700 border-sky-200';
    case 'Declined':
      return 'bg-slate-100 text-slate-600 border-slate-200';
    case 'Withdrawn':
      return 'bg-rose-50 text-rose-700 border-rose-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}
