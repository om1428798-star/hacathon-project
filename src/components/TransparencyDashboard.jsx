import { useEffect, useMemo, useState } from 'react';
import { BarChart3, ShieldCheck, Lock, TrendingUp, AlertTriangle, Calculator, CheckCircle2 } from 'lucide-react';
import { apiFetch, formatShortINR } from '../lib/api';

export default function TransparencyDashboard() {
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [compareRoleA, setCompareRoleA] = useState(0);
  const [compareRoleB, setCompareRoleB] = useState(1);
  const [myCtc, setMyCtc] = useState('2500000');

  useEffect(() => {
    apiFetch('/api/transparency/stats')
      .then(setStats)
      .catch(console.error)
      .finally(() => setLoading(false));
  }, []);

  const maxAvg = useMemo(() => {
    if (!stats?.byCompanyRole?.length) return 1;
    return Math.max(...stats.byCompanyRole.map((r) => r.avgCtc || 0), 1);
  }, [stats]);

  if (loading) {
    return (
      <div role="status" aria-live="polite" className="p-8 text-center text-sm text-slate-600">
        Loading verified transparency metrics...
      </div>
    );
  }

  if (!stats) return null;

  const { summary, byCompanyRole, statusBreakdown, fraudStats, activeBlacklistCount, ledgerIntegrity } = stats;
  const roleA = byCompanyRole[compareRoleA] || null;
  const roleB = byCompanyRole[compareRoleB] || null;
  const myCtcNum = Number(myCtc || 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl bg-indigo-50/80 border border-indigo-200">
        <div className="flex items-start gap-3">
          <Lock className="w-5 h-5 text-indigo-700 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <h2 className="text-sm font-semibold text-indigo-950">Privacy-Preserving Transparency Dashboard</h2>
            <p className="text-xs text-indigo-800">
              All metrics are aggregated exclusively from cryptographically verified offers. Candidate names, emails, and raw offer documents are never exposed publicly.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white border border-indigo-200 text-xs font-medium text-emerald-700 shrink-0">
          <CheckCircle2 className="w-4 h-4 text-emerald-600" aria-hidden="true" />
          Ledger Chain: {ledgerIntegrity?.valid ? `Verified (${ledgerIntegrity.totalEntries} blocks)` : 'Integrity Alert'}
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between text-xs font-medium text-slate-600">
            <span>Verified Offers</span>
            <ShieldCheck className="w-4 h-4 text-emerald-600" aria-hidden="true" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">{summary?.verifiedOffers || 0}</div>
          <div className="mt-1 text-xs text-slate-600">
            {summary?.pendingOffers || 0} pending &middot; {summary?.rejectedOffers || 0} rejected
          </div>
        </div>

        <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between text-xs font-medium text-slate-600">
            <span>Avg Verified CTC</span>
            <TrendingUp className="w-4 h-4 text-indigo-600" aria-hidden="true" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">{formatShortINR(summary?.avgVerifiedCtc || 0)}</div>
          <div className="mt-1 text-xs text-slate-600">
            Range: {formatShortINR(summary?.minVerifiedCtc || 0)} &ndash; {formatShortINR(summary?.maxVerifiedCtc || 0)}
          </div>
        </div>

        <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between text-xs font-medium text-slate-600">
            <span>Fraud &amp; Investigations</span>
            <AlertTriangle className="w-4 h-4 text-amber-600" aria-hidden="true" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">{fraudStats?.totalReports || 0} Reports</div>
          <div className="mt-1 text-xs text-slate-600">
            {fraudStats?.verifiedFraudCount || 0} confirmed fraud &middot; {activeBlacklistCount} active blacklist
          </div>
        </div>

        <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between text-xs font-medium text-slate-600">
            <span>Offer Lifecycle Mix</span>
            <BarChart3 className="w-4 h-4 text-sky-600" aria-hidden="true" />
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {statusBreakdown.map((s) => (
              <span key={s.status} className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-xs font-medium">
                {s.status}: {s.count}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* Verified Offers by Company & Role */}
      <section aria-labelledby="benchmarks-heading" className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 id="benchmarks-heading" className="font-semibold text-slate-900">Verified Compensation Benchmarks by Company &amp; Role</h3>
            <p className="text-xs text-slate-600">Fixed vs. variable pay breakdown across verified employers</p>
          </div>
        </div>
        <div className="divide-y divide-slate-100">
          {byCompanyRole.map((row, idx) => {
            const fixedPct = row.avgCtc ? Math.round((row.avgFixed / row.avgCtc) * 100) : 0;
            const barWidth = Math.max(12, Math.round((row.avgCtc / maxAvg) * 100));
            return (
              <div key={`${row.companyName}-${row.roleTitle}-${idx}`} className="p-5 hover:bg-slate-50/70 transition">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-slate-900">{row.roleTitle}</div>
                    <div className="text-xs text-slate-600">
                      {row.companyName} &middot; {row.offerCount} verified offer{row.offerCount > 1 ? 's' : ''} &middot; {row.acceptedOrJoinedCount} accepted/joined
                    </div>
                  </div>
                  <div className="flex items-center gap-4 text-sm">
                    <div className="text-right">
                      <div className="font-bold text-slate-900">{formatShortINR(row.avgCtc)}</div>
                      <div className="text-xs text-slate-600">
                        Fixed {formatShortINR(row.avgFixed)} ({fixedPct}%) &middot; Var {formatShortINR(row.avgVariable)}
                      </div>
                    </div>
                  </div>
                </div>
                <div
                  role="progressbar"
                  aria-label={`${row.companyName} ${row.roleTitle} average CTC`}
                  aria-valuenow={Math.round(row.avgCtc)}
                  aria-valuemin={0}
                  aria-valuemax={Math.round(maxAvg)}
                  className="mt-3 w-full h-2.5 bg-slate-100 rounded-full overflow-hidden"
                >
                  <div className="h-full bg-indigo-600 rounded-full flex" style={{ width: `${barWidth}%` }}>
                    <div className="h-full bg-emerald-500" style={{ width: `${fixedPct}%` }} />
                  </div>
                </div>
              </div>
            );
          })}
          {byCompanyRole.length === 0 && (
            <div className="p-6 text-center text-sm text-slate-600">No verified offers recorded yet.</div>
          )}
        </div>
      </section>

      {/* Interactive Compensation Comparison Tool */}
      {byCompanyRole.length >= 1 && (
        <section aria-labelledby="comp-compare-heading" className="rounded-2xl bg-white border border-slate-200 shadow-sm p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Calculator className="w-5 h-5 text-indigo-600" aria-hidden="true" />
            <div>
              <h3 id="comp-compare-heading" className="font-semibold text-slate-900">Candidate Compensation Comparison Tool</h3>
              <p className="text-xs text-slate-600">Compare your offer CTC against verified employer benchmarks side-by-side</p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label htmlFor="my-ctc-input" className="block text-xs font-medium text-slate-700 mb-1">Your Offer CTC (INR / Year)</label>
              <input
                id="my-ctc-input"
                type="number"
                value={myCtc}
                onChange={(e) => setMyCtc(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
              />
              <div className="text-xs text-slate-600 mt-1">= {formatShortINR(myCtcNum)}</div>
            </div>

            <div>
              <label htmlFor="benchmark-a-select" className="block text-xs font-medium text-slate-700 mb-1">Benchmark A</label>
              <select
                id="benchmark-a-select"
                value={compareRoleA}
                onChange={(e) => setCompareRoleA(Number(e.target.value))}
                className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm bg-white"
              >
                {byCompanyRole.map((r, i) => (
                  <option key={i} value={i}>{r.companyName} &mdash; {r.roleTitle}</option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="benchmark-b-select" className="block text-xs font-medium text-slate-700 mb-1">Benchmark B</label>
              <select
                id="benchmark-b-select"
                value={compareRoleB}
                onChange={(e) => setCompareRoleB(Number(e.target.value))}
                className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm bg-white"
              >
                {byCompanyRole.map((r, i) => (
                  <option key={i} value={i}>{r.companyName} &mdash; {r.roleTitle}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
            {[roleA, roleB].filter(Boolean).map((bench, idx) => {
              const diff = myCtcNum - bench.avgCtc;
              const pct = bench.avgCtc ? Math.round((diff / bench.avgCtc) * 100) : 0;
              return (
                <div key={idx} className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between">
                  <div>
                    <div className="text-xs text-slate-600">{bench.companyName}</div>
                    <div className="font-semibold text-slate-900">{bench.roleTitle}</div>
                    <div className="text-xs text-slate-600 mt-0.5">
                      Verified Avg: {formatShortINR(bench.avgCtc)} (Fixed {formatShortINR(bench.avgFixed)})
                    </div>
                  </div>
                  <div className={`text-right font-semibold text-sm ${diff >= 0 ? 'text-emerald-700' : 'text-amber-700'}`}>
                    {diff >= 0 ? `+${pct}% above` : `${pct}% vs benchmark`}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
