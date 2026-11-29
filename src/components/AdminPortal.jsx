import { useEffect, useState } from 'react';
import { ShieldAlert, Building2, CheckCircle2, XCircle, Scale, FileCheck2, Gavel, X } from 'lucide-react';
import { apiFetch, formatINR, verificationBadgeClass } from '../lib/api';

export default function AdminPortal({ onInspectAudit }) {
  const [orgs, setOrgs] = useState([]);
  const [offers, setOffers] = useState([]);
  const [reports, setReports] = useState([]);
  const [blacklist, setBlacklist] = useState([]);
  const [ledger, setLedger] = useState({ chain: null, entries: [] });
  const [activeTab, setActiveTab] = useState('investigations'); // 'investigations' | 'orgs' | 'offers' | 'ledger'
  const [banner, setBanner] = useState(null);
  const [decisionNote, setDecisionNote] = useState({});

  async function loadAdminData() {
    try {
      const [orgRes, offRes, repRes, blRes, ledRes] = await Promise.all([
        apiFetch('/api/organizations'),
        apiFetch('/api/offers'),
        apiFetch('/api/fraud-reports'),
        apiFetch('/api/blacklist'),
        apiFetch('/api/ledger'),
      ]);
      setOrgs(orgRes.organizations || []);
      setOffers(offRes.offers || []);
      setReports(repRes.reports || []);
      setBlacklist(blRes.blacklist || []);
      setLedger(ledRes);
    } catch (err) {
      setBanner({ type: 'error', text: err.message });
    }
  }

  useEffect(() => {
    loadAdminData();
  }, []);

  async function verifyOrg(orgId, verificationStatus) {
    try {
      await apiFetch(`/api/organizations/${orgId}/verify`, {
        method: 'PATCH',
        body: JSON.stringify({ verificationStatus }),
      });
      setBanner({ type: 'success', text: `Organization updated to ${verificationStatus}.` });
      await loadAdminData();
    } catch (err) {
      setBanner({ type: 'error', text: err.message });
    }
  }

  async function verifyOffer(offerId, verificationStatus) {
    try {
      await apiFetch(`/api/offers/${offerId}/verify`, {
        method: 'PATCH',
        body: JSON.stringify({
          verificationStatus,
          notes: `Placement Coordinator ${verificationStatus.toLowerCase()} offer after audit check.`,
        }),
      });
      setBanner({ type: 'success', text: `Offer updated to ${verificationStatus}.` });
      await loadAdminData();
    } catch (err) {
      setBanner({ type: 'error', text: err.message });
    }
  }

  async function reviewFraudReport(reportId, status, addToBlacklist = false) {
    const reason = decisionNote[`fr-${reportId}`] || (status === 'Verified Fraud'
      ? 'Forensic review confirmed fraudulent submission; documented in audit ledger.'
      : status === 'Under Investigation'
      ? 'Assigned to placement ethics committee for evidence review.'
      : 'Insufficient evidence of intentional misrepresentation; dismissed.');
    try {
      await apiFetch(`/api/fraud-reports/${reportId}/review`, {
        method: 'PATCH',
        body: JSON.stringify({ status, adminDecisionReason: reason, addToBlacklist }),
      });
      setBanner({ type: 'success', text: `Fraud report updated to ${status}${addToBlacklist ? ' & entity blacklisted' : ''}.` });
      await loadAdminData();
    } catch (err) {
      setBanner({ type: 'error', text: err.message });
    }
  }

  async function decideAppeal(entryId, status) {
    const reason = decisionNote[`bl-${entryId}`] || (status === 'Reinstated'
      ? 'Appeal accepted after verifying supporting employer correspondence.'
      : 'Appeal reviewed; original forensic evidence remains valid.');
    try {
      await apiFetch(`/api/blacklist/${entryId}/decide`, {
        method: 'PATCH',
        body: JSON.stringify({ status, decisionReason: reason }),
      });
      setBanner({ type: 'success', text: `Blacklist appeal decision recorded: ${status}.` });
      await loadAdminData();
    } catch (err) {
      setBanner({ type: 'error', text: err.message });
    }
  }

  const pendingOrgs = orgs.filter((o) => o.verification_status === 'Pending').length;
  const pendingOffers = offers.filter((o) => o.verification_status === 'Pending Verification').length;
  const openReports = reports.filter((r) => ['Reported', 'Under Investigation'].includes(r.status)).length;
  const appealsPending = blacklist.filter((b) => b.status === 'Under Appeal').length;

  return (
    <div className="space-y-6">
      {banner && (
        <div role={banner.type === 'error' ? 'alert' : 'status'} aria-live="polite" className={`p-3.5 rounded-xl border text-sm flex items-center justify-between ${banner.type === 'error' ? 'bg-rose-50 border-rose-200 text-rose-800' : 'bg-emerald-50 border-emerald-200 text-emerald-800'}`}>
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} aria-label="Dismiss message" className="p-1"><X className="w-4 h-4" aria-hidden="true" /></button>
        </div>
      )}

      {/* Admin Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-sm">
          <div className="text-xs text-slate-500">Pending Org Verifications</div>
          <div className="mt-1 text-2xl font-bold text-slate-900">{pendingOrgs}</div>
        </div>
        <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-sm">
          <div className="text-xs text-slate-500">Pending Offer Audits</div>
          <div className="mt-1 text-2xl font-bold text-slate-900">{pendingOffers}</div>
        </div>
        <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-sm">
          <div className="text-xs text-slate-500">Open Fraud Investigations</div>
          <div className="mt-1 text-2xl font-bold text-rose-600">{openReports}</div>
        </div>
        <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-sm">
          <div className="text-xs text-slate-500">Blacklist Appeals Pending</div>
          <div className="mt-1 text-2xl font-bold text-indigo-600">{appealsPending}</div>
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'investigations', label: `Fraud & Blacklist Appeals (${openReports + appealsPending})` },
          { id: 'orgs', label: `Organizations (${orgs.length})` },
          { id: 'offers', label: `All Offers (${offers.length})` },
          { id: 'ledger', label: `Cryptographic Audit Ledger (${ledger.entries?.length || 0})` },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setActiveTab(t.id)}
            className={`px-4 py-2 rounded-xl text-xs font-semibold border transition ${activeTab === t.id ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {activeTab === 'investigations' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Fraud Reports Queue */}
          <div className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-2">
              <ShieldAlert className="w-5 h-5 text-rose-600" />
              <div>
                <h3 className="font-semibold text-slate-900 text-sm">Fraud Reports & Investigation Queue</h3>
                <p className="text-xs text-slate-500">Investigate evidence before blacklisting any entity</p>
              </div>
            </div>
            <div className="divide-y divide-slate-100">
              {reports.map((r) => (
                <div key={r.id} className="p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-bold text-slate-800">{r.report_code} &middot; {r.reason_category}</span>
                    <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold border ${verificationBadgeClass(r.status)}`}>
                      {r.status}
                    </span>
                  </div>
                  <div className="text-xs text-slate-700">
                    <strong>Target:</strong> {r.target_label} ({r.target_type}) &middot; <strong>Reporter:</strong> {r.reporter_name}
                  </div>
                  <p className="text-xs text-slate-600 bg-slate-50 p-2.5 rounded-lg border border-slate-200">{r.description}</p>
                  {r.admin_decision_reason && (
                    <div className="text-xs text-indigo-800 bg-indigo-50 p-2 rounded-lg">
                      <strong>Decision Record:</strong> {r.admin_decision_reason}
                    </div>
                  )}
                  {['Reported', 'Under Investigation'].includes(r.status) && (
                    <div className="space-y-2 pt-1">
                      <input
                        type="text"
                        value={decisionNote[`fr-${r.id}`] || ''}
                        onChange={(e) => setDecisionNote({ ...decisionNote, [`fr-${r.id}`]: e.target.value })}
                        placeholder="Document investigation findings & reason..."
                        className="w-full px-3 py-1.5 rounded-lg border border-slate-300 text-xs"
                      />
                      <div className="flex flex-wrap gap-1.5">
                        {r.status === 'Reported' && (
                          <button onClick={() => reviewFraudReport(r.id, 'Under Investigation', false)} className="px-2.5 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium">
                            Mark Investigating
                          </button>
                        )}
                        <button onClick={() => reviewFraudReport(r.id, 'Verified Fraud', true)} className="px-2.5 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-medium">
                          Confirm Fraud & Blacklist
                        </button>
                        <button onClick={() => reviewFraudReport(r.id, 'Dismissed', false)} className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-slate-700 text-xs font-medium">
                          Dismiss
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Blacklist & Appeals Adjudication */}
          <div className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-2">
              <Scale className="w-5 h-5 text-indigo-600" />
              <div>
                <h3 className="font-semibold text-slate-900 text-sm">Blacklist Registry & Appeals</h3>
                <p className="text-xs text-slate-500">Transparent reasons, due-process appeals, and reinstatement records</p>
              </div>
            </div>
            <div className="divide-y divide-slate-100">
              {blacklist.map((b) => (
                <div key={b.id} className="p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-sm text-slate-900">{b.entity_label}</div>
                      <div className="text-xs text-slate-500 font-mono">{b.entity_type.toUpperCase()} &middot; {b.entity_identifier}</div>
                    </div>
                    <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold border ${verificationBadgeClass(b.status)}`}>
                      {b.status}
                    </span>
                  </div>
                  <div className="text-xs text-slate-700">
                    <strong>Blacklist Reason:</strong> {b.reason}
                  </div>
                  {b.appeal_text && (
                    <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
                      <strong>Appeal Explanation:</strong> {b.appeal_text}
                    </div>
                  )}
                  {b.appeal_decision_reason && (
                    <div className="p-2 rounded-lg bg-slate-100 text-xs text-slate-700">
                      <strong>Adjudication Note:</strong> {b.appeal_decision_reason}
                    </div>
                  )}
                  {b.status !== 'Reinstated' && (
                    <div className="space-y-2 pt-1">
                      <input
                        type="text"
                        value={decisionNote[`bl-${b.id}`] || ''}
                        onChange={(e) => setDecisionNote({ ...decisionNote, [`bl-${b.id}`]: e.target.value })}
                        placeholder="Decision reason for upholding or reinstating..."
                        className="w-full px-3 py-1.5 rounded-lg border border-slate-300 text-xs"
                      />
                      <div className="flex gap-2">
                        <button onClick={() => decideAppeal(b.id, 'Reinstated')} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-medium">
                          <Gavel className="w-3.5 h-3.5" /> Reinstate Entity
                        </button>
                        <button onClick={() => decideAppeal(b.id, 'Active')} className="px-3 py-1.5 rounded-lg bg-slate-800 text-white text-xs font-medium">
                          Uphold Blacklist
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {activeTab === 'orgs' && (
        <div className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center gap-2">
            <Building2 className="w-5 h-5 text-indigo-600" />
            <h3 className="font-semibold text-slate-900">Organization Verification Registry</h3>
          </div>
          <div className="divide-y divide-slate-100">
            {orgs.map((o) => (
              <div key={o.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-slate-900">{o.name}</span>
                    <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold border ${verificationBadgeClass(o.verification_status)}`}>
                      {o.verification_status}
                    </span>
                    {Boolean(o.is_blacklisted) && (
                      <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 text-xs font-bold">BLACKLISTED</span>
                    )}
                  </div>
                  <div className="text-xs text-slate-500 font-mono">
                    Domain: {o.domain} &middot; Reg: {o.registration_number} &middot; {o.industry}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button onClick={() => verifyOrg(o.id, 'Verified')} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-semibold">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Verify Org
                  </button>
                  <button onClick={() => verifyOrg(o.id, 'Rejected')} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-rose-600 text-white text-xs font-semibold">
                    <XCircle className="w-3.5 h-3.5" /> Reject
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {activeTab === 'offers' && (
        <div className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200">
            <h3 className="font-semibold text-slate-900">Ecosystem-Wide Offer Audit</h3>
          </div>
          <div className="divide-y divide-slate-100">
            {offers.map((o) => (
              <div key={o.id} className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold bg-slate-100 px-2 py-0.5 rounded">{o.offer_code}</span>
                    <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold border ${verificationBadgeClass(o.verification_status)}`}>
                      {o.verification_status}
                    </span>
                    <span className="text-xs font-semibold text-slate-600">Risk {o.ai_risk_score}/100</span>
                  </div>
                  <div className="font-semibold text-slate-900 text-sm mt-1">
                    {o.company_name} &mdash; {o.role_title} ({o.candidate_name})
                  </div>
                  <div className="text-xs text-slate-500">CTC: {formatINR(o.ctc_amount)} &middot; Source: {o.source_type}</div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {o.verification_status !== 'Verified' && (
                    <button onClick={() => verifyOffer(o.id, 'Verified')} className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-semibold">
                      Approve & Sign
                    </button>
                  )}
                  {o.verification_status !== 'Rejected' && (
                    <button onClick={() => verifyOffer(o.id, 'Rejected')} className="px-3 py-1.5 rounded-xl bg-rose-600 text-white text-xs font-semibold">
                      Reject
                    </button>
                  )}
                  <button onClick={() => onInspectAudit(o)} className="px-3 py-1.5 rounded-xl border border-slate-300 text-xs font-medium">
                    Inspect Trail
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {activeTab === 'ledger' && (
        <div className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <FileCheck2 className="w-5 h-5 text-indigo-600" />
              <div>
                <h3 className="font-semibold text-slate-900">Tamper-Evident SHA-256 Audit Ledger</h3>
                <p className="text-xs text-slate-500">Every issuance, verification, consent check, and blacklist decision is hash-chained</p>
              </div>
            </div>
            <span className={`px-3 py-1 rounded-full text-xs font-semibold border ${ledger.chain?.valid ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-rose-50 text-rose-700 border-rose-200'}`}>
              {ledger.chain?.valid ? `Chain Valid (${ledger.chain.totalEntries} Blocks)` : 'Chain Verification Failed'}
            </span>
          </div>
          <div className="divide-y divide-slate-100 max-h-[520px] overflow-y-auto">
            {(ledger.entries || []).map((e) => (
              <div key={e.id} className="p-4 text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-indigo-700">#{e.id} &middot; {e.action} {e.offer_code ? `(${e.offer_code})` : ''}</span>
                  <span className="text-slate-400">{new Date(e.created_at).toLocaleString()}</span>
                </div>
                <div className="text-slate-800">{e.details}</div>
                <div className="font-mono text-[11px] text-slate-400 truncate">
                  prev: {e.prev_hash.slice(0, 14)}... &rarr; entry: {e.entry_hash.slice(0, 14)}...
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
