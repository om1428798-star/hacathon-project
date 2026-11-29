import { useEffect, useState } from 'react';
import {
  Building2, Search, Send, ShieldCheck, ShieldAlert, CheckCircle2, XCircle,
  FileText, Lock, X, PlusCircle, Users, Phone, Mail, Download, ArrowLeft, Briefcase,
} from 'lucide-react';
import { apiFetch, formatINR, getToken, offerStatusBadgeClass, verificationBadgeClass } from '../lib/api';

function appBadgeClass(status) {
  if (status === 'Shortlisted / Contacted') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  if (status === 'Rejected') return 'bg-rose-50 text-rose-700 border-rose-200';
  return 'bg-amber-50 text-amber-700 border-amber-200';
}

export default function HrPortal({ user, onInspectAudit, onReportFraud }) {
  const [hrTab, setHrTab] = useState('applicants'); // 'applicants' | 'post' | 'offers'
  const [applications, setApplications] = useState([]);
  const [selectedApp, setSelectedApp] = useState(null);
  const [contactProfileApp, setContactProfileApp] = useState(null);
  const [professionFilter, setProfessionFilter] = useState('');
  const [decisionMsg, setDecisionMsg] = useState('');
  const [deciding, setDeciding] = useState(false);

  const [offers, setOffers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState(null);

  // Post Recruitment Form
  const [recTitle, setRecTitle] = useState('');
  const [recProfession, setRecProfession] = useState('Software Engineer');
  const [recJobType, setRecJobType] = useState('Full-Time');
  const [recLocation, setRecLocation] = useState('Remote / Hybrid');
  const [recCompRange, setRecCompRange] = useState('INR 18 – 26 LPA');
  const [recSkills, setRecSkills] = useState('React,Node.js,PostgreSQL');
  const [recDesc, setRecDesc] = useState('');
  const [recTheme, setRecTheme] = useState('indigo');
  const [postingRec, setPostingRec] = useState(false);

  // Candidate Cross-Offer Lookup
  const [searchQuery, setSearchQuery] = useState('aarav@campus.edu');
  const [checkResult, setCheckResult] = useState(null);
  const [checking, setChecking] = useState(false);

  // Issue Official Offer Form
  const [candidateEmail, setCandidateEmail] = useState('priya@campus.edu');
  const [candidateName, setCandidateName] = useState('Priya Verma');
  const [roleTitle, setRoleTitle] = useState('Staff Data Engineer');
  const [location, setLocation] = useState('Bengaluru / Hybrid');
  const [ctcAmount, setCtcAmount] = useState('2900000');
  const [fixedAmount, setFixedAmount] = useState('2400000');
  const [variableAmount, setVariableAmount] = useState('500000');
  const [joiningDate, setJoiningDate] = useState('2027-02-15');
  const [issuing, setIssuing] = useState(false);

  async function loadHrData() {
    setLoading(true);
    try {
      const [offRes, appRes] = await Promise.all([
        apiFetch('/api/offers'),
        apiFetch('/api/hr/applications'),
      ]);
      setOffers(offRes.offers || []);
      setApplications(appRes.applications || []);
    } catch (err) {
      setBanner({ type: 'error', text: err.message });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadHrData();
  }, []);

  async function handleApplicantDecision(appId, decision) {
    setDeciding(true);
    setBanner(null);
    try {
      const res = await apiFetch(`/api/hr/applications/${appId}/decision`, {
        method: 'PATCH',
        body: JSON.stringify({ decision, message: decisionMsg }),
      });
      setDecisionMsg('');
      await loadHrData();
      if (decision === 'Shortlisted / Contacted') {
        setSelectedApp(null);
        setContactProfileApp(res.application);
        setBanner({ type: 'success', text: `Applicant ${res.application.applicant_name} shortlisted! Contact details unlocked below.` });
      } else {
        setSelectedApp(res.application);
        setBanner({ type: 'success', text: `Application rejected and notification sent to ${res.application.applicant_name}.` });
      }
    } catch (err) {
      setBanner({ type: 'error', text: err.message });
    } finally {
      setDeciding(false);
    }
  }

  async function downloadVaultFile(url, fallbackName) {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${getToken()}` } });
    if (!res.ok) return;
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objUrl;
    a.download = fallbackName;
    a.click();
    URL.revokeObjectURL(objUrl);
  }

  async function handlePostRecruitment(e) {
    e.preventDefault();
    setPostingRec(true);
    setBanner(null);
    try {
      const res = await apiFetch('/api/recruitments', {
        method: 'POST',
        body: JSON.stringify({
          title: recTitle,
          profession: recProfession,
          jobType: recJobType,
          location: recLocation,
          compRange: recCompRange,
          skillsCsv: recSkills,
          description: recDesc,
          bannerTheme: recTheme,
        }),
      });
      setBanner({ type: 'success', text: `Recruitment post "${res.recruitment.title}" published to the Candidate Feed!` });
      setRecTitle('');
      setRecDesc('');
      setHrTab('applicants');
    } catch (err) {
      setBanner({ type: 'error', text: err.message });
    } finally {
      setPostingRec(false);
    }
  }

  async function handleCandidateCheck(e, override) {
    if (e) e.preventDefault();
    const q = (override || searchQuery).trim();
    if (!q) return;
    setChecking(true);
    setBanner(null);
    setCheckResult(null);
    try {
      const res = await apiFetch(`/api/hr/candidate-check?query=${encodeURIComponent(q)}`);
      setCheckResult(res);
    } catch (err) {
      setBanner({ type: 'error', text: err.message });
    } finally {
      setChecking(false);
    }
  }

  async function handleRequestConsent(candidateId) {
    try {
      await apiFetch('/api/consent/request', {
        method: 'POST',
        body: JSON.stringify({
          candidateId,
          purpose: `Verify competing offer compensation for ${user.organization?.name || 'recruitment evaluation'}`,
        }),
      });
      setBanner({ type: 'success', text: 'Consent request sent to candidate. They will receive an instant notification.' });
      await handleCandidateCheck(null, searchQuery);
    } catch (err) {
      setBanner({ type: 'error', text: err.message });
    }
  }

  async function handleIssueOffer(e) {
    e.preventDefault();
    setIssuing(true);
    setBanner(null);
    try {
      const res = await apiFetch('/api/offers/issue', {
        method: 'POST',
        body: JSON.stringify({
          candidateEmail,
          candidateName,
          roleTitle,
          location,
          ctcAmount: Number(ctcAmount),
          fixedAmount: Number(fixedAmount),
          variableAmount: Number(variableAmount || 0),
          joiningDate,
        }),
      });
      setBanner({
        type: 'success',
        text: `Official Offer ${res.offer.offer_code} issued & cryptographically signed (${res.offer.verification_status}).`,
      });
      await loadHrData();
    } catch (err) {
      setBanner({ type: 'error', text: err.message });
    } finally {
      setIssuing(false);
    }
  }

  async function handleVerifyOffer(offerId, verificationStatus) {
    const notes = verificationStatus === 'Verified'
      ? 'Verified against official employer HR compensation registry.'
      : 'Rejected: offer details do not match company issuance records.';
    try {
      await apiFetch(`/api/offers/${offerId}/verify`, {
        method: 'PATCH',
        body: JSON.stringify({ verificationStatus, notes }),
      });
      setBanner({ type: 'success', text: `Offer marked as ${verificationStatus}.` });
      await loadHrData();
    } catch (err) {
      setBanner({ type: 'error', text: err.message });
    }
  }

  async function handleStatusChange(offerId, offerStatus) {
    try {
      await apiFetch(`/api/offers/${offerId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ offerStatus }),
      });
      setBanner({ type: 'success', text: `Offer lifecycle status updated to ${offerStatus}.` });
      await loadHrData();
    } catch (err) {
      setBanner({ type: 'error', text: err.message });
    }
  }

  const org = user.organization;
  const filteredApps = applications.filter((a) => {
    const pf = professionFilter.trim().toLowerCase();
    return !pf || String(a.profession || '').toLowerCase().includes(pf) || String(a.recruitment_profession || '').toLowerCase().includes(pf);
  });

  return (
    <div className="space-y-6">
      {banner && (
        <div role={banner.type === 'error' ? 'alert' : 'status'} aria-live="polite" className={`p-3.5 rounded-xl border text-sm flex items-center justify-between ${banner.type === 'error' ? 'bg-rose-50 border-rose-200 text-rose-800' : 'bg-emerald-50 border-emerald-200 text-emerald-800'}`}>
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} aria-label="Dismiss message" className="p-1"><X className="w-4 h-4" aria-hidden="true" /></button>
        </div>
      )}

      {/* Organization Verification Status Card */}
      <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
            <Building2 className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="font-bold text-slate-900">{org?.name || 'Unassigned Organization'}</h3>
              <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold border ${verificationBadgeClass(org?.verification_status || 'Pending')}`}>
                Org {org?.verification_status || 'Pending'}
              </span>
            </div>
            <p className="text-xs text-slate-500">
              Domain: <span className="font-mono">{org?.domain || 'N/A'}</span> &middot; HR: {user.fullName}
            </p>
          </div>
        </div>
        {org?.verification_status === 'Verified' ? (
          <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-semibold">
            <ShieldCheck className="w-4 h-4" /> Authorized Employer &amp; Verified Offer Issuer
          </div>
        ) : (
          <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-50 text-amber-800 border border-amber-200 text-xs font-semibold">
            <ShieldAlert className="w-4 h-4" /> Awaiting Admin Org Approval
          </div>
        )}
      </div>

      {/* HR Navigation Tabs */}
      <div className="flex flex-wrap gap-2">
        <button
          onClick={() => { setHrTab('applicants'); setContactProfileApp(null); }}
          className={`px-4 py-2 rounded-xl text-xs font-semibold border flex items-center gap-1.5 ${hrTab === 'applicants' ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'}`}
        >
          <Users className="w-4 h-4" />
          Job Applicants ({applications.length})
        </button>
        <button
          onClick={() => setHrTab('post')}
          className={`px-4 py-2 rounded-xl text-xs font-semibold border flex items-center gap-1.5 ${hrTab === 'post' ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'}`}
        >
          <Briefcase className="w-4 h-4" />
          Post Job / Freelancing
        </button>
        <button
          onClick={() => setHrTab('offers')}
          className={`px-4 py-2 rounded-xl text-xs font-semibold border flex items-center gap-1.5 ${hrTab === 'offers' ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'}`}
        >
          <ShieldCheck className="w-4 h-4" />
          Offers, Consent &amp; Verification ({offers.length})
        </button>
      </div>

      {/* TAB 1: JOB APPLICANTS INBOX + APPLICANT REVIEW (DENY / CONTACT) + CONTACT PROFILE */}
      {hrTab === 'applicants' && (
        <>
          {contactProfileApp ? (
            /* CONTACT PROFILE SCREEN (Unlocked after clicking Contact) */
            <div className="rounded-2xl bg-white border border-emerald-200 shadow-sm p-6 space-y-5">
              <div className="flex items-center justify-between">
                <button
                  onClick={() => setContactProfileApp(null)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900"
                >
                  <ArrowLeft className="w-4 h-4" /> Back to Applicants List
                </button>
                <span className="px-3 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-semibold">
                  Shortlisted / Contact Unlocked
                </span>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
                <div>
                  <h3 className="text-xl font-bold text-slate-900">{contactProfileApp.applicant_name}</h3>
                  <p className="text-sm text-indigo-700 font-medium">
                    {contactProfileApp.profession} &middot; Applied for {contactProfileApp.recruitment_title}
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    Gender: {contactProfileApp.applicant_gender || 'Not specified'} &middot; {contactProfileApp.title_or_campus || ''}
                  </p>
                </div>
                <button
                  onClick={() => {
                    setCandidateEmail(contactProfileApp.applicant_email);
                    setCandidateName(contactProfileApp.applicant_name);
                    setRoleTitle(contactProfileApp.recruitment_title || contactProfileApp.profession);
                    setHrTab('offers');
                  }}
                  className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <Send className="w-4 h-4" /> Issue Verified Offer to Applicant
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex items-center gap-3">
                  <Mail className="w-5 h-5 text-indigo-600" />
                  <div>
                    <div className="text-xs text-slate-500">Verified Gmail / Email</div>
                    <div className="font-semibold text-slate-900 text-sm">{contactProfileApp.applicant_email}</div>
                  </div>
                </div>
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex items-center gap-3">
                  <Phone className="w-5 h-5 text-emerald-600" />
                  <div>
                    <div className="text-xs text-slate-500">Mobile Number</div>
                    <div className="font-semibold text-slate-900 text-sm">{contactProfileApp.applicant_phone || 'Not provided'}</div>
                  </div>
                </div>
              </div>

              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <div className="text-xs font-semibold text-slate-600 uppercase">Applicant Description</div>
                <p className="text-sm text-slate-800">{contactProfileApp.applicant_description}</p>
              </div>

              <div className="flex flex-wrap gap-3">
                <button
                  onClick={() => downloadVaultFile(`/api/applications/${contactProfileApp.id}/resume`, contactProfileApp.resume_filename || 'resume.txt')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
                >
                  <Download className="w-4 h-4 text-indigo-600" /> Download Uploaded Resume ({contactProfileApp.resume_filename})
                </button>
                {contactProfileApp.credential_doc_name && (
                  <button
                    onClick={() => downloadVaultFile(`/api/users/${contactProfileApp.candidate_id}/credential-doc`, contactProfileApp.credential_doc_name)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
                  >
                    <Download className="w-4 h-4 text-emerald-600" /> Download Degree Certificate ({contactProfileApp.credential_doc_name})
                  </button>
                )}
              </div>
            </div>
          ) : selectedApp ? (
            /* APPLICANT DETAIL REVIEW INTERFACE (Description + Resume Below + DENY / CONTACT at bottom) */
            <div className="rounded-2xl bg-white border border-slate-200 shadow-sm p-6 space-y-5">
              <div className="flex items-center justify-between">
                <button
                  onClick={() => setSelectedApp(null)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900"
                >
                  <ArrowLeft className="w-4 h-4" /> Back to Applicants List
                </button>
                <span className={`px-3 py-1 rounded-full text-xs font-semibold border ${appBadgeClass(selectedApp.status)}`}>
                  {selectedApp.status}
                </span>
              </div>

              <div className="space-y-1 border-b border-slate-100 pb-4">
                <h3 className="text-xl font-bold text-slate-900">{selectedApp.applicant_name}</h3>
                <p className="text-sm text-indigo-700 font-medium">
                  Profession: {selectedApp.profession} &middot; Applied for {selectedApp.recruitment_title} ({selectedApp.job_type})
                </p>
                <p className="text-xs text-slate-500">
                  Gender: {selectedApp.applicant_gender || 'Not specified'} &middot; {selectedApp.title_or_campus || ''}
                </p>
              </div>

              {/* Applicant Description */}
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">About the Applicant</div>
                <p className="text-sm text-slate-800 leading-relaxed">{selectedApp.applicant_description}</p>
              </div>

              {/* Uploaded Resume Below */}
              <div className="p-4 rounded-xl bg-indigo-50/50 border border-indigo-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-indigo-100 text-indigo-700 flex items-center justify-center">
                    <FileText className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-slate-900">Uploaded Resume</div>
                    <div className="text-xs text-slate-600 font-mono">{selectedApp.resume_filename}</div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={() => downloadVaultFile(`/api/applications/${selectedApp.id}/resume`, selectedApp.resume_filename || 'resume.txt')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-indigo-200 hover:bg-indigo-50 text-xs font-semibold text-indigo-700"
                  >
                    <Download className="w-3.5 h-3.5" /> View / Download Resume
                  </button>
                  {selectedApp.credential_doc_name && (
                    <button
                      onClick={() => downloadVaultFile(`/api/users/${selectedApp.candidate_id}/credential-doc`, selectedApp.credential_doc_name)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700"
                    >
                      <Download className="w-3.5 h-3.5" /> Degree Image
                    </button>
                  )}
                </div>
              </div>

              {/* Decision Message + Bottom DENY / CONTACT Buttons */}
              <div className="space-y-3 pt-2 border-t border-slate-200">
                <label className="block text-xs font-medium text-slate-600">Message to Applicant (sent on Deny or Contact)</label>
                <input
                  type="text"
                  value={decisionMsg}
                  onChange={(e) => setDecisionMsg(e.target.value)}
                  placeholder="Optional custom note (e.g. Great portfolio, scheduling interview / Not a match right now)..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
                />

                <div className="flex flex-col sm:flex-row justify-end gap-3 pt-1">
                  <button
                    type="button"
                    disabled={deciding}
                    onClick={() => handleApplicantDecision(selectedApp.id, 'Rejected')}
                    className="px-6 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-50"
                  >
                    <XCircle className="w-4 h-4" /> DENY (Reject &amp; Notify)
                  </button>
                  <button
                    type="button"
                    disabled={deciding}
                    onClick={() => handleApplicantDecision(selectedApp.id, 'Shortlisted / Contacted')}
                    className="px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-50"
                  >
                    <Phone className="w-4 h-4" /> CONTACT (View Contact Profile)
                  </button>
                </div>
              </div>
            </div>
          ) : (
            /* APPLICANTS LIST */
            <div className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="font-semibold text-slate-900">Company Job Applicants ({filteredApps.length})</h3>
                  <p className="text-xs text-slate-500">Click any applicant to inspect their description, uploaded resume, and Deny or Contact</p>
                </div>
                <input
                  type="text"
                  value={professionFilter}
                  onChange={(e) => setProfessionFilter(e.target.value)}
                  placeholder="Filter by profession (e.g. Software Engineer)..."
                  className="px-3 py-2 rounded-xl border border-slate-300 text-xs w-full sm:w-64"
                />
              </div>

              {filteredApps.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">No job applicants match this filter yet.</div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {filteredApps.map((app) => (
                    <div
                      key={app.id}
                      onClick={() => {
                        if (app.contactUnlocked && app.status === 'Shortlisted / Contacted') {
                          setContactProfileApp(app);
                        } else {
                          setSelectedApp(app);
                        }
                      }}
                      className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-indigo-50/40 cursor-pointer transition"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-slate-900 text-base">{app.applicant_name}</span>
                          <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold border ${appBadgeClass(app.status)}`}>
                            {app.status}
                          </span>
                        </div>
                        <div className="text-xs text-indigo-700 font-medium">
                          Profession: {app.profession} &middot; Applied for: {app.recruitment_title}
                        </div>
                        <p className="text-xs text-slate-600 line-clamp-1">{app.applicant_description}</p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="px-3 py-1.5 rounded-xl bg-slate-100 text-slate-700 text-xs font-semibold">
                          {app.contactUnlocked && app.status === 'Shortlisted / Contacted' ? 'Open Contact Profile →' : 'Review Resume →'}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* TAB 2: POST RECRUITMENT (JOBS & FREELANCING) */}
      {hrTab === 'post' && (
        <div className="rounded-2xl bg-white border border-slate-200 shadow-sm p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Briefcase className="w-5 h-5 text-indigo-600" />
            <div>
              <h3 className="font-semibold text-slate-900">Publish Job or Freelancing Recruitment Post</h3>
              <p className="text-xs text-slate-500">Appears as a visual card in the Candidate Recruitment Feed</p>
            </div>
          </div>

          <form onSubmit={handlePostRecruitment} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Role / Opening Title</label>
              <input required value={recTitle} onChange={(e) => setRecTitle(e.target.value)} placeholder="e.g. Senior Backend Engineer" className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Target Profession</label>
              <input required value={recProfession} onChange={(e) => setRecProfession(e.target.value)} placeholder="e.g. Software Engineer" className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Engagement Type</label>
              <select value={recJobType} onChange={(e) => setRecJobType(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white">
                <option value="Full-Time">Full-Time</option>
                <option value="Freelance">Freelance</option>
                <option value="Contract">Contract</option>
                <option value="Internship">Internship</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Location</label>
              <input required value={recLocation} onChange={(e) => setRecLocation(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Compensation Range</label>
              <input required value={recCompRange} onChange={(e) => setRecCompRange(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Card Visual Theme</label>
              <select value={recTheme} onChange={(e) => setRecTheme(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white">
                <option value="indigo">Indigo Trust</option>
                <option value="emerald">Emerald Growth</option>
                <option value="sky">Sky Freelance</option>
                <option value="amber">Amber Spotlight</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-600 mb-1">Required Skills (comma-separated)</label>
              <input value={recSkills} onChange={(e) => setRecSkills(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-600 mb-1">Recruitment Description</label>
              <textarea required rows={3} value={recDesc} onChange={(e) => setRecDesc(e.target.value)} placeholder="Describe responsibilities, deliverables, and offer verification terms..." className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
            </div>
            <div className="sm:col-span-2 flex justify-end">
              <button type="submit" disabled={postingRec} className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold">
                {postingRec ? 'Publishing...' : 'Publish Recruitment Post'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* TAB 3: OFFERS, CONSENT CHECK & VERIFICATION (HACKATHON CORE) */}
      {hrTab === 'offers' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Candidate Cross-Offer & Consent Check */}
            <div className="lg:col-span-6 p-6 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-4">
              <div className="flex items-center gap-2">
                <Search className="w-5 h-5 text-indigo-600" />
                <div>
                  <h3 className="font-semibold text-slate-900">Candidate Cross-Offer &amp; Consent Check</h3>
                  <p className="text-xs text-slate-500">Check if a candidate holds another verified offer &amp; view authorized compensation</p>
                </div>
              </div>

              <form onSubmit={handleCandidateCheck} className="flex gap-2">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Candidate email or ID (e.g. aarav@campus.edu, CAND-2026-102)"
                  className="flex-1 px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                />
                <button
                  type="submit"
                  disabled={checking}
                  className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium"
                >
                  {checking ? 'Checking...' : 'Check'}
                </button>
              </form>

              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span>Test lookups:</span>
                {[
                  { label: 'Aarav (Consent ON)', val: 'aarav@campus.edu' },
                  { label: 'Priya (Comp Restricted)', val: 'priya@campus.edu' },
                  { label: 'Karan (Blacklisted)', val: 'fake.candidate@mail.test' },
                ].map((item) => (
                  <button
                    key={item.val}
                    type="button"
                    onClick={() => {
                      setSearchQuery(item.val);
                      handleCandidateCheck(null, item.val);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium"
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              {checkResult && (
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3 text-sm">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="font-bold text-slate-900">{checkResult.candidate.fullName}</div>
                      <div className="text-xs text-slate-500 font-mono">
                        {checkResult.candidate.candidateCode} &middot; {checkResult.candidate.email}
                      </div>
                    </div>
                    {checkResult.candidate.isBlacklisted ? (
                      <span className="px-2.5 py-1 rounded-full bg-rose-100 text-rose-800 text-xs font-bold border border-rose-300">
                        BLACKLISTED
                      </span>
                    ) : (
                      <span className="px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 text-xs font-semibold">
                        Good Standing
                      </span>
                    )}
                  </div>

                  {checkResult.blacklistRecord && (
                    <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
                      <strong>Fraud Alert ({checkResult.blacklistRecord.status}):</strong> {checkResult.blacklistRecord.reason}
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="p-3 rounded-xl bg-white border border-slate-200">
                      <div className="text-slate-500">Holds Another Verified Offer?</div>
                      <div className="font-bold text-slate-900 text-sm mt-0.5">
                        {checkResult.holdsAnotherOffer === null
                          ? 'Hidden by Candidate'
                          : checkResult.holdsAnotherOffer
                          ? `Yes (${checkResult.activeVerifiedOfferCount} active)`
                          : 'No active verified offers'}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-white border border-slate-200">
                      <div className="text-slate-500">Compensation Visibility</div>
                      <div className={`font-bold text-sm mt-0.5 ${checkResult.compDetailsAuthorized ? 'text-emerald-600' : 'text-amber-600'}`}>
                        {checkResult.compDetailsAuthorized ? 'Authorized by Consent' : 'Consent Restricted'}
                      </div>
                    </div>
                  </div>

                  {checkResult.compDetailsAuthorized ? (
                    <div className="space-y-2">
                      <div className="text-xs font-semibold text-slate-600">Authorized Verified Offer Breakdown:</div>
                      {checkResult.authorizedOffers.length === 0 ? (
                        <div className="text-xs text-slate-500">No verified offers shared.</div>
                      ) : (
                        checkResult.authorizedOffers.map((ao) => (
                          <div key={ao.id} className="p-3 rounded-xl bg-white border border-slate-200 text-xs flex items-center justify-between">
                            <div>
                              <div className="font-semibold text-slate-900">{ao.companyName} &middot; {ao.roleTitle}</div>
                              <div className="text-slate-500 font-mono">{ao.offerCode} &middot; Status: {ao.offerStatus}</div>
                            </div>
                            <div className="text-right">
                              <div className="font-bold text-indigo-700">{formatINR(ao.ctcAmount)}</div>
                              <div className="text-slate-500">Fixed {formatINR(ao.fixedAmount)}</div>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  ) : (
                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 text-amber-900">
                        <Lock className="w-4 h-4 shrink-0" />
                        <span>Candidate has not enabled public compensation sharing.</span>
                      </div>
                      {checkResult.latestConsentRequest?.status === 'Pending' ? (
                        <span className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 text-amber-800 font-semibold shrink-0">
                          Request Pending
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleRequestConsent(checkResult.candidate.id)}
                          className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold shrink-0"
                        >
                          Request Consent
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Issue Official Offer Form */}
            <div className="lg:col-span-6 p-6 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-4">
              <div className="flex items-center gap-2">
                <PlusCircle className="w-5 h-5 text-emerald-600" />
                <div>
                  <h3 className="font-semibold text-slate-900">Issue Official Digitally Signed Offer</h3>
                  <p className="text-xs text-slate-500">Generates unique Offer ID, SHA-256 hash, HMAC signature, and immutable ledger entry</p>
                </div>
              </div>

              <form onSubmit={handleIssueOffer} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Candidate Email</label>
                  <input type="email" required value={candidateEmail} onChange={(e) => setCandidateEmail(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Candidate Name</label>
                  <input type="text" value={candidateName} onChange={(e) => setCandidateName(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Role Title</label>
                  <input type="text" required value={roleTitle} onChange={(e) => setRoleTitle(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Location</label>
                  <input type="text" value={location} onChange={(e) => setLocation(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Total CTC (INR)</label>
                  <input type="number" required value={ctcAmount} onChange={(e) => setCtcAmount(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Fixed Pay (INR)</label>
                  <input type="number" required value={fixedAmount} onChange={(e) => setFixedAmount(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Variable Pay (INR)</label>
                  <input type="number" value={variableAmount} onChange={(e) => setVariableAmount(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Joining Date</label>
                  <input type="date" value={joiningDate} onChange={(e) => setJoiningDate(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
                </div>

                <div className="sm:col-span-2 flex justify-end pt-1">
                  <button
                    type="submit"
                    disabled={issuing}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold disabled:opacity-50"
                  >
                    <Send className="w-4 h-4" />
                    {issuing ? 'Signing & Issuing...' : 'Issue Signed Offer'}
                  </button>
                </div>
              </form>
            </div>
          </div>

          {/* Organization Offers & Candidate-Submitted Verification Queue */}
          <div className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200">
              <h3 className="font-semibold text-slate-900">Organization Offer Registry &amp; Verification Queue ({offers.length})</h3>
              <p className="text-xs text-slate-500">Verify candidate-uploaded letters claiming offers from your organization, and manage issued offer statuses</p>
            </div>

            {loading ? (
              <div className="p-8 text-center text-sm text-slate-500">Loading organization offers...</div>
            ) : offers.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">No offers associated with your organization yet.</div>
            ) : (
              <div className="divide-y divide-slate-100">
                {offers.map((o) => (
                  <div key={o.id} className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50/70">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-700">{o.offer_code}</span>
                        <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold border ${verificationBadgeClass(o.verification_status)}`}>
                          {o.verification_status}
                        </span>
                        <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold border ${offerStatusBadgeClass(o.offer_status)}`}>
                          {o.offer_status}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[11px] font-medium">
                          {o.source_type === 'company_issued' ? 'Official Issue' : 'Candidate Uploaded'}
                        </span>
                      </div>
                      <div className="font-semibold text-slate-900">
                        {o.candidate_name} ({o.candidate_email}) &mdash; {o.role_title}
                      </div>
                      <div className="text-xs text-slate-600">
                        CTC: <strong>{formatINR(o.ctc_amount)}</strong> &middot; Fixed: {formatINR(o.fixed_amount)} &middot; AI Risk: <strong>{o.ai_risk_score}/100</strong>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {o.verification_status === 'Pending Verification' && (
                        <>
                          <button
                            onClick={() => handleVerifyOffer(o.id, 'Verified')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" /> Verify
                          </button>
                          <button
                            onClick={() => handleVerifyOffer(o.id, 'Rejected')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold"
                          >
                            <XCircle className="w-3.5 h-3.5" /> Reject
                          </button>
                        </>
                      )}

                      <select
                        value={o.offer_status}
                        onChange={(e) => handleStatusChange(o.id, e.target.value)}
                        className="px-3 py-1.5 rounded-xl border border-slate-300 text-xs font-medium bg-white"
                      >
                        <option value="Offered">Offered</option>
                        <option value="Accepted">Accepted</option>
                        <option value="Declined">Declined</option>
                        <option value="Withdrawn">Withdrawn</option>
                        <option value="Joined">Joined</option>
                      </select>

                      <button
                        onClick={() => onInspectAudit(o)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-medium text-slate-700"
                      >
                        <FileText className="w-3.5 h-3.5 text-indigo-600" /> Audit
                      </button>

                      <button
                        onClick={() => onReportFraud({ targetType: 'offer', targetLabel: `${o.candidate_email} (${o.offer_code})`, offerCode: o.offer_code })}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-xs font-medium text-rose-700"
                      >
                        Flag Fraud
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
