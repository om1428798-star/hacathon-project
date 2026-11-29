import { useEffect, useState } from 'react';
import { X, FileCheck2, ShieldCheck, AlertTriangle, Download } from 'lucide-react';
import { apiFetch, getToken, verificationBadgeClass } from '../lib/api';

export default function OfferAuditModal({ offer, onClose }) {
  const [audit, setAudit] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!offer) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [offer, onClose]);

  useEffect(() => {
    if (!offer) return;
    setLoading(true);
    apiFetch(`/api/offers/${offer.id}/audit`)
      .then(setAudit)
      .catch(console.error)
      .finally(() => setLoading(false));
  }, [offer]);

  if (!offer) return null;

  let aiFlags = [];
  try {
    aiFlags = JSON.parse(offer.ai_flags_json || '[]');
  } catch {
    aiFlags = [];
  }

  async function downloadDocument() {
    const res = await fetch(`/api/offers/${offer.id}/document`, {
      headers: { Authorization: `Bearer ${getToken()}` },
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = offer.original_filename || `${offer.offer_code}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="audit-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4"
    >
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 bg-slate-900 text-white">
          <div className="flex items-center gap-2.5">
            <FileCheck2 className="w-5 h-5 text-indigo-400" aria-hidden="true" />
            <div>
              <h2 id="audit-modal-title" className="font-semibold">Digital Verification &amp; Audit Trail</h2>
              <p className="text-xs text-slate-300 font-mono">{offer.offer_code} &middot; {offer.company_name}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close audit trail modal"
            className="p-1.5 rounded-lg hover:bg-slate-800"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 p-4 rounded-xl border border-slate-200 text-xs">
            <div>
              <span className="text-slate-600">Verification Status:</span>
              <span className={`ml-2 px-2 py-0.5 rounded-full font-semibold border ${verificationBadgeClass(offer.verification_status)}`}>
                {offer.verification_status}
              </span>
            </div>
            <div>
              <span className="text-slate-600">AI Fraud Risk Score:</span>
              <span className={`ml-2 font-bold ${offer.ai_risk_score >= 60 ? 'text-rose-700' : offer.ai_risk_score >= 25 ? 'text-amber-700' : 'text-emerald-700'}`}>
                {offer.ai_risk_score} / 100
              </span>
            </div>
            <div className="sm:col-span-2">
              <span className="text-slate-600">Document SHA-256:</span>
              <div className="font-mono text-slate-800 break-all mt-0.5">{offer.document_hash}</div>
            </div>
            <div className="sm:col-span-2">
              <span className="text-slate-600">HMAC Digital Signature:</span>
              <div className="font-mono text-slate-800 break-all mt-0.5">
                {offer.digital_signature || 'Not signed (awaiting HR/Admin verification)'}
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600">AI Fraud &amp; Anomaly Signals</h3>
            <div className="space-y-1.5">
              {aiFlags.map((flag, i) => (
                <div key={i} className="flex items-start gap-2 text-xs p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                  {offer.ai_risk_score >= 25 ? (
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
                  ) : (
                    <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
                  )}
                  <span className="text-slate-700">{flag}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600">Immutable Hash-Chained Audit Log</h3>
              {audit?.chainStatus && (
                <span className={`text-xs font-medium ${audit.chainStatus.valid ? 'text-emerald-700' : 'text-rose-700'}`}>
                  {audit.chainStatus.valid ? 'Chain Integrity Valid' : 'Chain Broken'}
                </span>
              )}
            </div>
            {loading ? (
              <div role="status" className="text-xs text-slate-600 py-4">Loading audit ledger...</div>
            ) : (
              <div className="space-y-2">
                {(audit?.entries || []).map((entry) => (
                  <div key={entry.id} className="p-3 rounded-xl border border-slate-200 bg-white text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-indigo-700">{entry.action}</span>
                      <span className="text-slate-500">{new Date(entry.created_at).toLocaleString()}</span>
                    </div>
                    <div className="text-slate-700">{entry.details}</div>
                    <div className="text-[11px] text-slate-500 font-mono truncate">
                      Actor: {entry.actor_name} ({entry.actor_role}) &middot; Hash: {entry.entry_hash.slice(0, 18)}...
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="px-6 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between">
          <button
            type="button"
            onClick={downloadDocument}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-medium text-slate-700"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Decrypt &amp; Download Vault Copy
          </button>
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium">
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
