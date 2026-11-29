import { useState } from 'react';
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4">
      <div className="w-full max-w-lg rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 bg-rose-950 text-white">
          <div className="flex items-center gap-2">
            <Flag className="w-5 h-5 text-rose-400" />
            <h3 className="font-semibold">Report Fake Offer or Recruitment Fraud</h3>
          </div>
          <button onClick={onClose} className="p-1 rounded-lg hover:bg-rose-900">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && <div className="p-3 rounded-xl bg-rose-50 text-rose-700 text-xs border border-rose-200">{error}</div>}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Entity Type</label>
              <select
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
              <label className="block text-xs font-medium text-slate-600 mb-1">Offer ID (Optional)</label>
              <input
                type="text"
                value={offerCode}
                onChange={(e) => setOfferCode(e.target.value)}
                placeholder="e.g. VO-2026-8405"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Target Name / Email / Domain</label>
            <input
              type="text"
              required
              value={targetLabel}
              onChange={(e) => setTargetLabel(e.target.value)}
              placeholder="e.g. fake.hr@scamjobs.xyz or VO-2026-9999"
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Fraud Category</label>
            <select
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
            <label className="block text-xs font-medium text-slate-600 mb-1">Incident Description</label>
            <textarea
              required
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe the discrepancy, misleading claim, or scam details..."
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Evidence Notes / Reference Hash</label>
            <input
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
