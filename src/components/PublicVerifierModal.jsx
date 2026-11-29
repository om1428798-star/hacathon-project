import { useEffect, useState } from 'react';
import { ShieldCheck, ShieldAlert, Search, X, CheckCircle2, FileCheck2, Lock } from 'lucide-react';
import { apiFetch, verificationBadgeClass } from '../lib/api';

export default function PublicVerifierModal({ isOpen, onClose }) {
  const [query, setQuery] = useState('VO-2026-8401');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  async function handleVerify(e, overrideQuery) {
    if (e) e.preventDefault();
    const target = (overrideQuery || query).trim();
    if (!target) return;
    setLoading(true);
    setError('');
    setResult(null);
    try {
      const data = await apiFetch(`/api/verify/${encodeURIComponent(target)}`);
      setResult(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="verifier-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4"
    >
      <div className="w-full max-w-2xl rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 bg-slate-900 text-white">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-emerald-400" aria-hidden="true" />
            <div>
              <h2 id="verifier-modal-title" className="font-semibold text-base">Instant Cryptographic Offer Verifier</h2>
              <p className="text-xs text-slate-300">Verify authenticity by Offer ID or SHA-256 hash without exposing confidential salary or PII</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close offer verifier modal"
            className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-300"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          <form onSubmit={handleVerify} className="flex gap-2">
            <div className="relative flex-1">
              <label htmlFor="verifier-query-input" className="sr-only">Offer ID or SHA-256 Document Hash</label>
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" aria-hidden="true" />
              <input
                id="verifier-query-input"
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Enter Offer ID (e.g. VO-2026-8401) or SHA-256 Document Hash"
                className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-300 text-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-medium text-sm disabled:opacity-50"
            >
              {loading ? 'Verifying...' : 'Verify'}
            </button>
          </form>

          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <span>Quick sample IDs:</span>
            {['VO-2026-8401', 'VO-2026-8405', 'VO-2026-8406'].map((sample) => (
              <button
                key={sample}
                type="button"
                onClick={() => {
                  setQuery(sample);
                  handleVerify(null, sample);
                }}
                className="px-2.5 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 font-mono"
              >
                {sample}
              </button>
            ))}
          </div>

          {error && (
            <div role="alert" className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm flex items-start gap-2.5">
              <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
              <div>{error}</div>
            </div>
          )}

          {result && (
            <div
              aria-live="polite"
              className={`p-5 rounded-xl border ${result.verified ? 'bg-emerald-50/50 border-emerald-200' : 'bg-amber-50/50 border-amber-200'} space-y-4`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  {result.verified ? (
                    <CheckCircle2 className="w-6 h-6 text-emerald-600" aria-hidden="true" />
                  ) : (
                    <ShieldAlert className="w-6 h-6 text-rose-600" aria-hidden="true" />
                  )}
                  <div>
                    <div className="font-semibold text-slate-900">
                      {result.verified ? 'Authentic & Digitally Signed Offer' : 'Not Verified / Flagged Offer'}
                    </div>
                    <div className="text-xs text-slate-600 font-mono">Offer ID: {result.offerCode}</div>
                  </div>
                </div>
                <span className={`px-3 py-1 rounded-full text-xs font-semibold border ${verificationBadgeClass(result.verificationStatus)}`}>
                  {result.verificationStatus}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-sm bg-white p-4 rounded-xl border border-slate-200">
                <div>
                  <div className="text-xs text-slate-500">Issuing Employer</div>
                  <div className="font-medium text-slate-900">{result.companyName}</div>
                  <div className="text-xs text-slate-600">Org: {result.orgVerificationStatus}</div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Role</div>
                  <div className="font-medium text-slate-900">{result.roleTitle}</div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Candidate (Masked)</div>
                  <div className="font-medium text-slate-900">{result.candidateMasked}</div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">HMAC Signature</div>
                  <div className={`font-medium ${result.signatureValid ? 'text-emerald-700' : 'text-rose-700'}`}>
                    {result.signatureValid ? 'Valid Cryptographic Sig' : 'No Valid Signature'}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">AI Fraud Risk Score</div>
                  <div className="font-medium text-slate-900">{result.aiRiskScore} / 100</div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Audit Ledger</div>
                  <div className="font-medium text-slate-900 flex items-center gap-1">
                    <FileCheck2 className="w-3.5 h-3.5 text-indigo-600" aria-hidden="true" />
                    {result.auditEntryCount} Events ({result.ledgerIntegrity?.valid ? 'Chain OK' : 'Broken'})
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between text-xs text-slate-600 bg-white/80 px-3 py-2 rounded-lg border border-slate-200">
                <span className="flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                  Compensation details remain private unless candidate grants HR consent.
                </span>
                <span className="font-mono truncate max-w-[180px]" title={result.documentHash}>
                  SHA256: {result.documentHash?.slice(0, 14)}...
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
