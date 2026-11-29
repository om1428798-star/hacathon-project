import { useEffect, useState } from 'react';
import { Flag, X } from 'lucide-react';
import { apiFetch } from '../lib/api';

export default function FraudReportModal({ isOpen, onClose, onSubmitted, initialTarget = null }) {
  const [targetType, setTargetType] = useState(initialTarget?.targetType || 'offer');
  const [targetLabel, setTargetLabel] = useState(initialTarget?.targetLabel || '');
  const [offerCode, setOfferCode] = useState(initialTarget?.offerCode || '');
  const [reasonCategory, setReasonCategory] = useState('Fabricated Offer Letter');
  const [description, setDescription] = useState('');
  const [evidenceNotes, setEvidenceNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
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

  async function handleSubmit(e) {
    e.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      const data = await apiFetch('/api/fraud-reports', {
        method: 'POST',
        body: JSON.stringify({
          targetType,
          targetLabel,
          offerCode,
          reasonCategory,
          description,
          evidenceNotes,
        }),
      });
      onSubmitted?.(data.report);
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="fraud-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4"
    >
      <div className="w-full max-w-lg rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 bg-rose-950 text-white">
          <div className="flex items-center gap-2">
            <Flag className="w-5 h-5 text-rose-400" aria-hidden="true" />
            <h2 id="fraud-modal-title" className="font-semibold">Report Fake Offer or Recruitment Fraud</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close fraud report modal"
            className="p-1 rounded-lg hover:bg-rose-900"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && <div role="alert" className="p-3 rounded-xl bg-rose-50 text-rose-700 text-xs border border-rose-200">{error}</div>}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="fraud-entity-type" className="block text-xs font-medium text-slate-700 mb-1">Entity Type</label>
              <select
                id="fraud-entity-type"
                value={targetType}
                onChange={(e) => setTargetType(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
              >
                <option value="offer">Offer Letter</option>
                <option value="user">Candidate / HR User</option>
                <option value="organization">Company / Agency</option>
              </select>
            </div>
            <div>
              <label htmlFor="fraud-offer-id" className="block text-xs font-medium text-slate-700 mb-1">Offer ID (Optional)</label>
              <input
                id="fraud-offer-id"
                type="text"
                value={offerCode}
                onChange={(e) => setOfferCode(e.target.value)}
                placeholder="e.g. VO-2026-8405"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
              />
            </div>
          </div>

          <div>
            <label htmlFor="fraud-target-label" className="block text-xs font-medium text-slate-700 mb-1">Target Name / Email / Domain</label>
            <input
              id="fraud-target-label"
              type="text"
              required
              value={targetLabel}
              onChange={(e) => setTargetLabel(e.target.value)}
              placeholder="e.g. fake.hr@scamjobs.xyz or VO-2026-9999"
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
            />
          </div>

          <div>
            <label htmlFor="fraud-category" className="block text-xs font-medium text-slate-700 mb-1">Fraud Category</label>
            <select
              id="fraud-category"
              value={reasonCategory}
              onChange={(e) => setReasonCategory(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
            >
              <option>Fabricated Offer Letter</option>
              <option>Altered Salary / CTC Manipulation</option>
              <option>Upfront Recruitment Fee Scam</option>
              <option>Impersonating Verified Employer</option>
              <option>Duplicate / Conflicting Offer Abuse</option>
            </select>
          </div>

          <div>
            <label htmlFor="fraud-description" className="block text-xs font-medium text-slate-700 mb-1">Incident Description</label>
            <textarea
              id="fraud-description"
              required
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe the discrepancy, misleading claim, or scam details..."
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
            />
          </div>

          <div>
            <label htmlFor="fraud-evidence" className="block text-xs font-medium text-slate-700 mb-1">Evidence Notes / Reference Hash</label>
            <input
              id="fraud-evidence"
              type="text"
              value={evidenceNotes}
              onChange={(e) => setEvidenceNotes(e.target.value)}
              placeholder="e.g. Email header mismatch, UPI demand screenshot, PDF metadata"
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50">
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-medium disabled:opacity-50"
            >
              {submitting ? 'Submitting...' : 'Submit Fraud Report'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
