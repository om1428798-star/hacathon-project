import { useEffect, useState } from 'react';
import {
  Upload, Sparkles, ShieldCheck, ShieldAlert, Lock, Eye, Check, X,
  FileText, AlertTriangle, Briefcase, MapPin, CheckCircle2, Download, Search,
} from 'lucide-react';
import { apiFetch, formatINR, getToken, offerStatusBadgeClass, verificationBadgeClass } from '../lib/api';

const SAMPLE_CLEAN_OFFER = `OFFICIAL OFFER OF EMPLOYMENT
Offer ID: VO-2026-9120
Company: TechCorp Solutions Pvt Ltd
Role: Cloud Security Engineer
Location: Bengaluru
Total CTC: 2600000
Fixed Pay: 2200000
Variable Pay: 400000
Joining Date: 2027-02-10
HR Contact: hr@techcorp.io`;

const SAMPLE_SCAM_OFFER = `CONGRATULATIONS! INSTANT JOB OFFER
Company: QuickHire Offshore Staffing
Role: Senior Remote Architect
Total CTC: 4800000
Fixed Pay: 3000000
Variable Pay: 500000
Please pay INR 12,000 refundable registration fee / security deposit via UPI to confirm your slot.
Contact: quickhire.hr99@gmail.com (WhatsApp Only)`;

const THEME_CLASSES = {
  indigo: 'from-indigo-600 via-indigo-700 to-slate-900',
  emerald: 'from-emerald-600 via-teal-700 to-slate-900',
  sky: 'from-sky-600 via-blue-700 to-slate-900',
  amber: 'from-amber-500 via-orange-600 to-slate-900',
};

function applicationStatusBadge(status) {
  if (status === 'Shortlisted / Contacted') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  if (status === 'Rejected') return 'bg-rose-50 text-rose-700 border-rose-200';
  return 'bg-amber-50 text-amber-700 border-amber-200';
}

export default function CandidatePortal({ user, section = 'feed', onChangeSection, onUserUpdated, onInspectAudit, onReportFraud }) {
  const [offers, setOffers] = useState([]);
  const [recruitments, setRecruitments] = useState([]);
  const [appliedJobs, setAppliedJobs] = useState([]);
  const [consentRequests, setConsentRequests] = useState([]);
  const [blacklistEntries, setBlacklistEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState(null);

  // Feed filters
  const [feedSearch, setFeedSearch] = useState('');
  const [feedType, setFeedType] = useState('ALL');
  const [matchMyProf, setMatchMyProf] = useState(false);

  // Apply modal state
  const [applyModalRec, setApplyModalRec] = useState(null);
  const [applyResume, setApplyResume] = useState(null);
  const [applyDesc, setApplyDesc] = useState(user.bio || '');
  const [applying, setApplying] = useState(false);

  // Offer Upload & AI Scan form state
  const [file, setFile] = useState(null);
  const [rawText, setRawText] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [roleTitle, setRoleTitle] = useState('');
  const [location, setLocation] = useState('Bengaluru / Hybrid');
  const [ctcAmount, setCtcAmount] = useState('');
  const [fixedAmount, setFixedAmount] = useState('');
  const [variableAmount, setVariableAmount] = useState('');
  const [joiningDate, setJoiningDate] = useState('2027-02-01');
  const [scanPreview, setScanPreview] = useState(null);
  const [scanning, setScanning] = useState(false);
  const [uploading, setUploading] = useState(false);

  // Appeal state
  const [appealText, setAppealText] = useState('');

  async function loadAll() {
    setLoading(true);
    try {
      const [offRes, recRes, appRes, reqRes, blRes] = await Promise.all([
        apiFetch('/api/offers'),
        apiFetch('/api/recruitments'),
        apiFetch('/api/applications/mine'),
        apiFetch('/api/consent/requests'),
        apiFetch('/api/blacklist'),
      ]);
      setOffers(offRes.offers || []);
      setRecruitments(recRes.recruitments || []);
      setAppliedJobs(appRes.applications || []);
      setConsentRequests(reqRes.requests || []);
      setBlacklistEntries((blRes.blacklist || []).filter((b) => b.entity_type === 'user' && b.entity_id === user.id));
    } catch (err) {
      setBanner({ type: 'error', text: err.message });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  async function handleApplySubmit(e) {
    e.preventDefault();
    if (!applyModalRec) return;
    setApplying(true);
    setBanner(null);
    try {
      const fd = new FormData();
      if (applyResume) fd.append('resume', applyResume);
      fd.append('description', applyDesc);
      await apiFetch(`/api/recruitments/${applyModalRec.id}/apply`, { method: 'POST', body: fd });
      setBanner({
        type: 'success',
        text: `Applied to ${applyModalRec.company_name} (${applyModalRec.title})! Added to your Applied Jobs.`,
      });
      setApplyModalRec(null);
      setApplyResume(null);
      await loadAll();
    } catch (err) {
      setBanner({ type: 'error', text: err.message });
    } finally {
      setApplying(false);
    }
  }

  async function downloadMyResume(appId, filename) {
    const res = await fetch(`/api/applications/${appId}/resume`, {
      headers: { Authorization: `Bearer ${getToken()}` },
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename || `resume_${appId}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleRunAiScan(overrideText) {
    setScanning(true);
    setBanner(null);
    try {
      const fd = new FormData();
      if (file) fd.append('file', file);
      fd.append('rawText', overrideText ?? rawText);
      if (companyName) fd.append('companyName', companyName);
      if (roleTitle) fd.append('roleTitle', roleTitle);
      if (ctcAmount) fd.append('ctcAmount', ctcAmount);
      if (fixedAmount) fd.append('fixedAmount', fixedAmount);
      if (variableAmount) fd.append('variableAmount', variableAmount);

      const res = await apiFetch('/api/offers/analyze-preview', { method: 'POST', body: fd });
      setScanPreview(res);

      if (res.ocrExtracted) {
        if (!companyName && res.ocrExtracted.companyName) setCompanyName(res.ocrExtracted.companyName);
        if (!roleTitle && res.ocrExtracted.roleTitle) setRoleTitle(res.ocrExtracted.roleTitle);
        if (!ctcAmount && res.ocrExtracted.ctcAmount) setCtcAmount(String(res.ocrExtracted.ctcAmount));
        if (!fixedAmount && res.ocrExtracted.fixedAmount) setFixedAmount(String(res.ocrExtracted.fixedAmount));
        if (!variableAmount && res.ocrExtracted.variableAmount !== undefined) setVariableAmount(String(res.ocrExtracted.variableAmount));
        if (res.ocrExtracted.location) setLocation(res.ocrExtracted.location);
        if (res.ocrExtracted.joiningDate) setJoiningDate(res.ocrExtracted.joiningDate);
      }
    } catch (err) {
      setBanner({ type: 'error', text: err.message });
    } finally {
      setScanning(false);
    }
  }

  async function handleUploadOffer(e) {
    e.preventDefault();
    setUploading(true);
    setBanner(null);
    try {
      const fd = new FormData();
      if (file) fd.append('file', file);
      fd.append('rawText', rawText);
      fd.append('companyName', companyName);
      fd.append('roleTitle', roleTitle);
      fd.append('location', location);
      fd.append('ctcAmount', ctcAmount);
      fd.append('fixedAmount', fixedAmount);
      fd.append('variableAmount', variableAmount || '0');
      fd.append('joiningDate', joiningDate);

      const res = await apiFetch('/api/offers/upload', { method: 'POST', body: fd });
      setBanner({
        type: res.offer.verification_status === 'Rejected' ? 'error' : 'success',
        text: `Offer ${res.offer.offer_code} submitted (${res.offer.verification_status}, AI Risk Score ${res.offer.ai_risk_score}/100).`,
      });
      setFile(null);
      setRawText('');
      setCompanyName('');
      setRoleTitle('');
      setCtcAmount('');
      setFixedAmount('');
      setVariableAmount('');
      setScanPreview(null);
      await loadAll();
    } catch (err) {
      setBanner({ type: 'error', text: err.message });
    } finally {
      setUploading(false);
    }
  }

  async function handleStatusChange(offerId, offerStatus) {
    try {
      await apiFetch(`/api/offers/${offerId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ offerStatus }),
      });
      setBanner({ type: 'success', text: `Offer lifecycle status updated to ${offerStatus}.` });
      await loadAll();
    } catch (err) {
      setBanner({ type: 'error', text: err.message });
    }
  }

  async function toggleConsent(field, val) {
    try {
      const res = await apiFetch('/api/candidate/consent', {
        method: 'PATCH',
        body: JSON.stringify({ [field]: val }),
      });
      onUserUpdated(res.user);
      setBanner({ type: 'success', text: 'Consent preference updated and logged on the audit ledger.' });
    } catch (err) {
      setBanner({ type: 'error', text: err.message });
    }
  }

  async function toggleOfferCompShare(offerId, shareCompConsent) {
    try {
      await apiFetch('/api/candidate/consent', {
        method: 'PATCH',
        body: JSON.stringify({ offerId, shareCompConsent }),
      });
      await loadAll();
    } catch (err) {
      setBanner({ type: 'error', text: err.message });
    }
  }

  async function respondConsentRequest(reqId, decision) {
    try {
      await apiFetch(`/api/consent/requests/${reqId}`, {
        method: 'PATCH',
        body: JSON.stringify({ decision }),
      });
      setBanner({ type: 'success', text: `Consent request ${decision.toLowerCase()}.` });
      await loadAll();
    } catch (err) {
      setBanner({ type: 'error', text: err.message });
    }
  }

  async function submitBlacklistAppeal(entryId) {
    try {
      await apiFetch(`/api/blacklist/${entryId}/appeal`, {
        method: 'POST',
        body: JSON.stringify({ appealText }),
      });
      setAppealText('');
      setBanner({ type: 'success', text: 'Appeal submitted for Placement Coordinator / Admin review.' });
      await loadAll();
    } catch (err) {
      setBanner({ type: 'error', text: err.message });
    }
  }

  const filteredFeed = recruitments.filter((r) => {
    const q = feedSearch.toLowerCase();
    const matchesSearch = !q || r.company_name.toLowerCase().includes(q) || r.title.toLowerCase().includes(q) || r.profession.toLowerCase().includes(q);
    const matchesType = feedType === 'ALL' || r.job_type === feedType;
    const matchesProf = !matchMyProf || !user.profession || r.profession.toLowerCase().includes(user.profession.toLowerCase());
    return matchesSearch && matchesType && matchesProf;
  });

  return (
    <div className="space-y-6">
      {banner && (
        <div role={banner.type === 'error' ? 'alert' : 'status'} aria-live="polite" className={`p-3.5 rounded-xl border text-sm flex items-center justify-between ${banner.type === 'error' ? 'bg-rose-50 border-rose-200 text-rose-800' : 'bg-emerald-50 border-emerald-200 text-emerald-800'}`}>
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} aria-label="Dismiss message" className="p-1"><X className="w-4 h-4" aria-hidden="true" /></button>
        </div>
      )}

      {/* Blacklist Appeal Banner if flagged */}
      {blacklistEntries.filter((b) => b.status !== 'Reinstated').map((bl) => (
        <div key={bl.id} className="p-5 rounded-2xl bg-rose-50 border border-rose-300 space-y-3">
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-rose-950">Account Flagged on Blacklist ({bl.status})</div>
              <div className="text-xs text-rose-800 mt-0.5">Reason: {bl.reason}</div>
              {bl.appeal_text && (
                <div className="text-xs text-indigo-800 mt-1 bg-white/80 p-2 rounded-lg border border-rose-200">
                  <strong>Submitted Appeal:</strong> {bl.appeal_text}
                </div>
              )}
            </div>
          </div>
          {bl.status === 'Active' && (
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={appealText}
                onChange={(e) => setAppealText(e.target.value)}
                placeholder="Explain why this flag should be reviewed or lifted..."
                className="flex-1 px-3 py-2 rounded-xl border border-rose-300 bg-white text-sm"
              />
              <button
                onClick={() => submitBlacklistAppeal(bl.id)}
                className="px-4 py-2 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-semibold"
              >
                Submit Appeal
              </button>
            </div>
          )}
        </div>
      ))}

      {/* Sub-tabs inside Candidate Workspace */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => onChangeSection?.('feed')}
            className={`px-4 py-2 rounded-xl text-xs font-semibold border transition ${section === 'feed' ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'}`}
          >
            Recruitment Feed ({recruitments.length})
          </button>
          <button
            onClick={() => onChangeSection?.('applied')}
            className={`px-4 py-2 rounded-xl text-xs font-semibold border transition ${section === 'applied' ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'}`}
          >
            Applied Jobs ({appliedJobs.length})
          </button>
          <button
            onClick={() => onChangeSection?.('offers')}
            className={`px-4 py-2 rounded-xl text-xs font-semibold border transition ${section === 'offers' ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'}`}
          >
            Offer Verification &amp; Consent ({offers.length})
          </button>
        </div>

        <div className="text-xs text-slate-500">
          Profession: <strong className="text-slate-800">{user.profession || 'General'}</strong> &middot; ID: <span className="font-mono">{user.candidateCode}</span>
        </div>
      </div>

      {/* SECTION 1: FACEBOOK-STYLE VISUAL RECRUITMENT FEED */}
      {section === 'feed' && (
        <div className="space-y-4">
          <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={feedSearch}
                onChange={(e) => setFeedSearch(e.target.value)}
                placeholder="Search companies, professions, or freelance gigs..."
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-300 text-sm"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {['ALL', 'Full-Time', 'Freelance'].map((t) => (
                <button
                  key={t}
                  onClick={() => setFeedType(t)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-medium border ${feedType === t ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-600 border-slate-200'}`}
                >
                  {t === 'ALL' ? 'All Types' : t}
                </button>
              ))}
              {user.profession && (
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer">
                  <input type="checkbox" checked={matchMyProf} onChange={(e) => setMatchMyProf(e.target.checked)} className="accent-indigo-600" />
                  Match "{user.profession}"
                </label>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {filteredFeed.map((r) => {
              const grad = THEME_CLASSES[r.banner_theme] || THEME_CLASSES.indigo;
              const skills = String(r.skills_csv || '').split(',').map((s) => s.trim()).filter(Boolean);
              return (
                <div key={r.id} className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden flex flex-col">
                  {/* Visual Feed Post Header */}
                  <div className="px-5 py-3.5 flex items-center justify-between border-b border-slate-100">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-9 h-9 rounded-full bg-indigo-600 text-white font-bold text-sm flex items-center justify-center shrink-0">
                        {r.company_name.slice(0, 2).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-bold text-slate-900 text-sm truncate">{r.company_name}</span>
                          {r.org_verification_status === 'Verified' && (
                            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" title="Verified Employer" />
                          )}
                        </div>
                        {/* Small-letter subtitle right below company name */}
                        <div className="text-[11px] text-slate-500 truncate">
                          recruitment is for: <span className="font-medium text-indigo-700">{r.profession}</span> &middot; {r.job_type}
                        </div>
                      </div>
                    </div>
                    <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${r.job_type === 'Freelance' ? 'bg-sky-50 text-sky-700 border-sky-200' : 'bg-indigo-50 text-indigo-700 border-indigo-200'}`}>
                      {r.job_type}
                    </span>
                  </div>

                  {/* Facebook-style Visual Recruitment Banner Card */}
                  <div className={`bg-gradient-to-br ${grad} p-6 text-white space-y-2`}>
                    <div className="text-xs uppercase tracking-wider text-white/80 font-semibold">{r.profession}</div>
                    <h4 className="text-xl font-extrabold leading-snug">{r.title}</h4>
                    <div className="flex flex-wrap items-center gap-3 text-xs text-white/90 pt-1">
                      <span className="inline-flex items-center gap-1"><MapPin className="w-3.5 h-3.5" /> {r.location}</span>
                      <span className="inline-flex items-center gap-1 font-semibold bg-white/15 px-2.5 py-0.5 rounded-full">{r.comp_range}</span>
                    </div>
                  </div>

                  {/* Post Body + Skills + Apply CTA */}
                  <div className="p-5 flex-1 flex flex-col justify-between space-y-4">
                    <div className="space-y-3">
                      <p className="text-sm text-slate-700 leading-relaxed">{r.description}</p>
                      <div className="flex flex-wrap gap-1.5">
                        {skills.map((s) => (
                          <span key={s} className="px-2.5 py-0.5 rounded-lg bg-slate-100 text-slate-700 text-xs font-medium">
                            {s}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                      {r.myApplication ? (
                        <div className="flex items-center justify-between w-full">
                          <span className={`px-3 py-1 rounded-full text-xs font-semibold border ${applicationStatusBadge(r.myApplication.status)}`}>
                            Applied &middot; {r.myApplication.status}
                          </span>
                          <button
                            onClick={() => onChangeSection?.('applied')}
                            className="text-xs font-semibold text-indigo-600 hover:underline"
                          >
                            View in Applied Jobs &rarr;
                          </button>
                        </div>
                      ) : (
                        <button
                          onClick={() => {
                            setApplyModalRec(r);
                            setApplyDesc(user.bio || `Applying for ${r.title} (${r.profession})`);
                          }}
                          className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold flex items-center justify-center gap-2"
                        >
                          <Briefcase className="w-4 h-4" />
                          Apply &amp; Upload Resume to HR
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
            {filteredFeed.length === 0 && (
              <div className="col-span-full p-8 text-center text-sm text-slate-500 bg-white rounded-2xl border border-slate-200">
                No active recruitments match your filter.
              </div>
            )}
          </div>
        </div>
      )}

      {/* SECTION 2: APPLIED JOBS */}
      {section === 'applied' && (
        <div className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h3 className="font-semibold text-slate-900">Applied Jobs &amp; Freelance Applications ({appliedJobs.length})</h3>
              <p className="text-xs text-slate-500">Track HR decisions, uploaded resumes, and feedback messages</p>
            </div>
            <button onClick={() => onChangeSection?.('feed')} className="px-3 py-1.5 rounded-xl bg-indigo-50 text-indigo-700 text-xs font-semibold">
              Browse Recruitment Feed
            </button>
          </div>
          {appliedJobs.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">You haven't applied to any recruitments yet. Browse the Recruitment Feed to apply!</div>
          ) : (
            <div className="divide-y divide-slate-100">
              {appliedJobs.map((app) => (
                <div key={app.id} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-slate-50/70">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold border ${applicationStatusBadge(app.status)}`}>
                        {app.status}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-xs font-medium">{app.job_type}</span>
                      <span className="text-xs text-slate-400">{new Date(app.created_at).toLocaleDateString()}</span>
                    </div>
                    <div className="font-bold text-slate-900 text-base">
                      {app.recruitment_title} <span className="font-normal text-slate-500">at</span> {app.company_name}
                    </div>
                    <div className="text-xs text-slate-500">
                      {app.location} &middot; {app.comp_range} &middot; Resume: <span className="font-mono">{app.resume_filename}</span>
                    </div>
                    {app.hr_message && (
                      <div className={`mt-2 p-2.5 rounded-xl text-xs border ${app.status === 'Rejected' ? 'bg-rose-50 border-rose-200 text-rose-800' : 'bg-emerald-50 border-emerald-200 text-emerald-800'}`}>
                        <strong>HR Message:</strong> {app.hr_message}
                      </div>
                    )}
                  </div>
                  <div className="shrink-0">
                    <button
                      onClick={() => downloadMyResume(app.id, app.resume_filename)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-medium text-slate-700"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download Resume
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* SECTION 3: OFFER VERIFICATION, AI FRAUD SCAN & CONSENT (HACKATHON CORE) */}
      {section === 'offers' && (
        <div className="space-y-6">
          {/* Consent Controls + Incoming HR Requests */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-6 p-5 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-4">
              <div className="flex items-center gap-2">
                <Lock className="w-5 h-5 text-indigo-600" />
                <div>
                  <h3 className="font-semibold text-slate-900">Consent &amp; Privacy Controls</h3>
                  <p className="text-xs text-slate-500">Candidate ID: <span className="font-mono font-semibold text-slate-700">{user.candidateCode}</span></p>
                </div>
              </div>

              <div className="space-y-3">
                <label className="flex items-start justify-between gap-4 p-3 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
                  <div>
                    <div className="text-sm font-medium text-slate-900">Allow HR to check active offer count</div>
                    <div className="text-xs text-slate-500">Lets verified HR check if you currently hold another verified offer (company names stay hidden).</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={user.consentAllowOfferCheck}
                    onChange={(e) => toggleConsent('consentAllowOfferCheck', e.target.checked)}
                    className="mt-1 h-4 w-4 accent-indigo-600"
                  />
                </label>

                <label className="flex items-start justify-between gap-4 p-3 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
                  <div>
                    <div className="text-sm font-medium text-slate-900">Allow HR to view verified compensation details</div>
                    <div className="text-xs text-slate-500">Permits HR professionals to inspect CTC, Fixed, and Variable amounts for offers you approve.</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={user.consentAllowCompDetails}
                    onChange={(e) => toggleConsent('consentAllowCompDetails', e.target.checked)}
                    className="mt-1 h-4 w-4 accent-indigo-600"
                  />
                </label>
              </div>
            </div>

            <div className="lg:col-span-6 p-5 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-3">
              <div className="flex items-center gap-2">
                <Eye className="w-5 h-5 text-emerald-600" />
                <div>
                  <h3 className="font-semibold text-slate-900">Incoming HR Consent Requests</h3>
                  <p className="text-xs text-slate-500">Approve or deny explicit compensation access requests</p>
                </div>
              </div>

              <div className="space-y-2.5 max-h-48 overflow-y-auto">
                {consentRequests.length === 0 && (
                  <div className="text-xs text-slate-500 py-6 text-center bg-slate-50 rounded-xl border border-dashed border-slate-200">
                    No HR consent requests yet.
                  </div>
                )}
                {consentRequests.map((req) => (
                  <div key={req.id} className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 truncate">{req.hr_org_name}</div>
                      <div className="text-xs text-slate-600">{req.hr_name} &middot; {req.purpose}</div>
                    </div>
                    {req.status === 'Pending' ? (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          onClick={() => respondConsentRequest(req.id, 'Approved')}
                          className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium flex items-center gap-1"
                        >
                          <Check className="w-3.5 h-3.5" /> Approve
                        </button>
                        <button
                          onClick={() => respondConsentRequest(req.id, 'Denied')}
                          className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-medium"
                        >
                          Deny
                        </button>
                      </div>
                    ) : (
                      <span className={`px-2.5 py-1 rounded-full text-xs font-semibold border ${verificationBadgeClass(req.status === 'Approved' ? 'Verified' : 'Rejected')}`}>
                        {req.status}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Upload & AI OCR Fraud Scanner */}
          <div className="rounded-2xl bg-white border border-slate-200 shadow-sm p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                  <Upload className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-semibold text-slate-900">Upload Offer Letter &amp; Run AI Fraud Scan</h3>
                  <p className="text-xs text-slate-500">Smart OCR extracts salary &amp; company details, computes SHA-256 hash, and checks for duplicates or scams</p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setRawText(SAMPLE_CLEAN_OFFER);
                    setCompanyName(''); setRoleTitle(''); setCtcAmount(''); setFixedAmount(''); setVariableAmount('');
                    handleRunAiScan(SAMPLE_CLEAN_OFFER);
                  }}
                  className="px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-xs font-medium"
                >
                  Load Sample Genuine Offer
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRawText(SAMPLE_SCAM_OFFER);
                    setCompanyName(''); setRoleTitle(''); setCtcAmount(''); setFixedAmount(''); setVariableAmount('');
                    handleRunAiScan(SAMPLE_SCAM_OFFER);
                  }}
                  className="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-medium"
                >
                  Load Sample Scam Offer
                </button>
              </div>
            </div>

            <form onSubmit={handleUploadOffer} className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-5 space-y-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Offer Letter File (PDF / TXT / Scan)</label>
                  <input
                    type="file"
                    onChange={(e) => setFile(e.target.files?.[0] || null)}
                    className="w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-3 file:rounded-xl file:border-0 file:bg-indigo-50 file:text-indigo-700 file:font-semibold hover:file:bg-indigo-100 border border-slate-200 rounded-xl p-1.5"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Or Paste Offer Letter Text for AI OCR Extraction</label>
                  <textarea
                    rows={5}
                    value={rawText}
                    onChange={(e) => setRawText(e.target.value)}
                    placeholder="Paste offer text here..."
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-mono"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => handleRunAiScan()}
                  disabled={scanning}
                  className="w-full py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
                >
                  <Sparkles className="w-4 h-4 text-amber-400" />
                  {scanning ? 'Analyzing Document...' : 'Run AI OCR & Fraud Risk Scan'}
                </button>
              </div>

              <div className="lg:col-span-7 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Company Name</label>
                    <input required value={companyName} onChange={(e) => setCompanyName(e.target.value)} placeholder="e.g. TechCorp Solutions Pvt Ltd" className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Role / Designation</label>
                    <input required value={roleTitle} onChange={(e) => setRoleTitle(e.target.value)} placeholder="e.g. Software Engineer" className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Total CTC (INR)</label>
                    <input type="number" required value={ctcAmount} onChange={(e) => setCtcAmount(e.target.value)} placeholder="2400000" className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Fixed Pay (INR)</label>
                    <input type="number" required value={fixedAmount} onChange={(e) => setFixedAmount(e.target.value)} placeholder="2000000" className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Variable / Bonus (INR)</label>
                    <input type="number" value={variableAmount} onChange={(e) => setVariableAmount(e.target.value)} placeholder="400000" className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Joining Date</label>
                    <input type="text" value={joiningDate} onChange={(e) => setJoiningDate(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
                  </div>
                </div>

                {scanPreview && (
                  <div className={`p-3.5 rounded-xl border text-xs space-y-1.5 ${scanPreview.analysis.riskScore >= 60 ? 'bg-rose-50 border-rose-200' : scanPreview.analysis.riskScore >= 25 ? 'bg-amber-50 border-amber-200' : 'bg-emerald-50 border-emerald-200'}`}>
                    <div className="flex items-center justify-between font-semibold">
                      <span>AI Risk Assessment: {scanPreview.analysis.riskLevel} ({scanPreview.analysis.riskScore}/100)</span>
                      <span className="font-mono text-[11px]">SHA256: {scanPreview.documentHash.slice(0, 14)}...</span>
                    </div>
                    <ul className="list-disc pl-4 space-y-0.5 text-slate-700">
                      {scanPreview.analysis.flags.map((f, i) => <li key={i}>{f}</li>)}
                    </ul>
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={uploading}
                    className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold disabled:opacity-50"
                  >
                    {uploading ? 'Encrypting & Submitting...' : 'Encrypt & Submit for Verification'}
                  </button>
                </div>
              </div>
            </form>
          </div>

          {/* Candidate Offers List */}
          <div className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200">
              <h3 className="font-semibold text-slate-900">My Job Offers ({offers.length})</h3>
              <p className="text-xs text-slate-500">Track verification status, compensation breakdown, and HR sharing permissions</p>
            </div>

            {loading ? (
              <div className="p-8 text-center text-sm text-slate-500">Loading your offers...</div>
            ) : offers.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">No offers found yet. Upload an offer letter above to get started.</div>
            ) : (
              <div className="divide-y divide-slate-100">
                {offers.map((o) => (
                  <div key={o.id} className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50/70">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-700">{o.offer_code}</span>
                        <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold border ${verificationBadgeClass(o.verification_status)}`}>
                          {o.verification_status}
                        </span>
                        <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold border ${offerStatusBadgeClass(o.offer_status)}`}>
                          {o.offer_status}
                        </span>
                        {o.ai_risk_score >= 25 && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 text-xs font-medium">
                            <AlertTriangle className="w-3 h-3" /> Risk {o.ai_risk_score}/100
                          </span>
                        )}
                      </div>
                      <div className="font-semibold text-slate-900 text-base">
                        {o.role_title} <span className="text-slate-400 font-normal">at</span> {o.company_name}
                      </div>
                      <div className="text-xs text-slate-600 flex flex-wrap gap-x-4 gap-y-1">
                        <span><strong>CTC:</strong> {formatINR(o.ctc_amount)}</span>
                        <span><strong>Fixed:</strong> {formatINR(o.fixed_amount)}</span>
                        <span><strong>Variable:</strong> {formatINR(o.variable_amount)}</span>
                        <span><strong>DOJ:</strong> {o.joining_date}</span>
                      </div>
                      {o.verification_notes && (
                        <div className="text-xs text-slate-500 italic">{o.verification_notes}</div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(o.share_comp_consent)}
                          onChange={(e) => toggleOfferCompShare(o.id, e.target.checked)}
                          className="accent-indigo-600"
                        />
                        HR Comp Visible
                      </label>

                      <select
                        value={o.offer_status}
                        onChange={(e) => handleStatusChange(o.id, e.target.value)}
                        disabled={o.verification_status === 'Rejected'}
                        className="px-3 py-1.5 rounded-xl border border-slate-300 text-xs font-medium bg-white"
                      >
                        <option value="Offered">Offered</option>
                        <option value="Accepted">Accepted</option>
                        <option value="Declined">Declined</option>
                        <option value="Joined">Joined</option>
                      </select>

                      <button
                        onClick={() => onInspectAudit(o)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-medium text-slate-700"
                      >
                        <FileText className="w-3.5 h-3.5 text-indigo-600" />
                        Audit &amp; Vault
                      </button>

                      <button
                        onClick={() => onReportFraud({ targetType: 'offer', targetLabel: `${o.company_name} (${o.offer_code})`, offerCode: o.offer_code })}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-xs font-medium text-rose-700"
                      >
                        Report
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Apply & Upload Resume Modal */}
      {applyModalRec && (
        <div role="dialog" aria-modal="true" aria-labelledby="apply-modal-title" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div>
                <h3 id="apply-modal-title" className="font-semibold text-base">Apply &amp; Upload Resume</h3>
                <p className="text-xs text-slate-300">{applyModalRec.company_name} &mdash; {applyModalRec.title}</p>
              </div>
              <button type="button" onClick={() => setApplyModalRec(null)} aria-label="Close application modal" className="p-1 text-slate-300 hover:text-white"><X className="w-5 h-5" aria-hidden="true" /></button>
            </div>
            <form onSubmit={handleApplySubmit} className="p-6 space-y-4">
              <div>
                <label htmlFor="apply-resume-file" className="block text-xs font-medium text-slate-700 mb-1">Upload Resume (PDF / TXT / Image)</label>
                <label htmlFor="apply-resume-file" className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl border border-dashed border-slate-300 bg-slate-50 hover:bg-slate-100 cursor-pointer text-xs text-slate-700">
                  <Upload className="w-4 h-4 text-indigo-600 shrink-0" aria-hidden="true" />
                  <span className="truncate">{applyResume ? applyResume.name : 'Choose your resume file...'}</span>
                  <input
                    id="apply-resume-file"
                    type="file"
                    accept=".pdf,.txt,.png,.jpg,.jpeg,.webp"
                    onChange={(e) => setApplyResume(e.target.files?.[0] || null)}
                    className="sr-only"
                  />
                </label>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Applicant Description / Cover Note for HR</label>
                <textarea
                  required
                  rows={4}
                  value={applyDesc}
                  onChange={(e) => setApplyDesc(e.target.value)}
                  placeholder="Describe your experience, projects, or freelancing portfolio for HR..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setApplyModalRec(null)} className="px-4 py-2 rounded-xl border border-slate-300 text-sm font-medium text-slate-700">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={applying}
                  className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold flex items-center gap-1.5"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {applying ? 'Submitting...' : 'Submit Application'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
