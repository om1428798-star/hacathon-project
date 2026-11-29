import { useState } from 'react';
import {
  ShieldCheck, Lock, Sparkles, BarChart3, Search, MailCheck, Upload, CheckCircle2,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import TransparencyDashboard from './TransparencyDashboard';

const PROFESSIONS = [
  'Software Engineer',
  'AI / ML Engineer',
  'Full-Stack Freelancer',
  'UI/UX Designer',
  'Data Scientist',
  'Cloud / DevOps Engineer',
  'Product Manager',
];

export default function AuthScreen({ onAuthenticated, onOpenVerifier }) {
  const [tab, setTab] = useState('auth'); // 'auth' | 'transparency'
  const [mode, setMode] = useState('login'); // 'login' | 'register' | 'verify'

  // Login fields (supports Gmail OR Mobile Number + Password)
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');

  // Registration fields
  const [role, setRole] = useState('candidate'); // 'candidate' | 'hr'
  const [fullName, setFullName] = useState('');
  const [gender, setGender] = useState('');
  const [profession, setProfession] = useState('');
  const [bio, setBio] = useState('');
  const [phone, setPhone] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirmPassword, setRegConfirmPassword] = useState('');
  const [orgName, setOrgName] = useState('');
  const [orgDomain, setOrgDomain] = useState('');
  const [regNumber, setRegNumber] = useState('');
  const [credentialDoc, setCredentialDoc] = useState(null);

  // Inline Pre-Signup Gmail OTP Verification State (High Security)
  const [inlineOtpSent, setInlineOtpSent] = useState(false);
  const [inlineOtpCode, setInlineOtpCode] = useState('');
  const [gmailVerificationToken, setGmailVerificationToken] = useState('');
  const [inlineOtpNotice, setInlineOtpNotice] = useState('');
  const [sendingInlineOtp, setSendingInlineOtp] = useState(false);
  const [verifyingInlineOtp, setVerifyingInlineOtp] = useState(false);

  // OTP Verification fields
  const [verifyEmail, setVerifyEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [verifyNotice, setVerifyNotice] = useState('');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function handleSendInlineOtp() {
    setError('');
    setInlineOtpNotice('');
    if (!regEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(regEmail.trim())) {
      setError('Enter a valid Gmail address first before sending OTP.');
      return;
    }
    setSendingInlineOtp(true);
    try {
      const res = await apiFetch('/api/auth/send-gmail-otp', {
        method: 'POST',
        body: JSON.stringify({ email: regEmail.trim(), fullName, role }),
      });
      setInlineOtpSent(true);
      setGmailVerificationToken('');
      setInlineOtpNotice(`6-digit security OTP sent to ${res.email}. Check your Gmail inbox.`);
    } catch (err) {
      if (err.data?.requiresVerification) {
        setVerifyEmail(err.data.email || regEmail.trim());
        setMode('verify');
        setVerifyNotice(`Account already exists and awaits verification. A fresh 6-digit OTP was sent to ${err.data.email}.`);
      } else {
        setError(err.message);
      }
    } finally {
      setSendingInlineOtp(false);
    }
  }

  async function handleCheckInlineOtp() {
    setError('');
    if (!inlineOtpCode.trim()) {
      setError('Enter the 6-digit OTP sent to your Gmail.');
      return;
    }
    setVerifyingInlineOtp(true);
    try {
      const res = await apiFetch('/api/auth/check-gmail-otp', {
        method: 'POST',
        body: JSON.stringify({ email: regEmail.trim(), otp: inlineOtpCode.trim() }),
      });
      setGmailVerificationToken(res.gmailVerificationToken);
      setInlineOtpNotice('Gmail verified via OTP! Complete the remaining fields and set your password.');
    } catch (err) {
      setError(err.message);
    } finally {
      setVerifyingInlineOtp(false);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setLoading(true);
    setError('');
    setVerifyNotice('');
    try {
      if (mode === 'verify') {
        const data = await apiFetch('/api/auth/verify-email', {
          method: 'POST',
          body: JSON.stringify({ email: verifyEmail, otp }),
        });
        onAuthenticated(data.token, data.user);
        return;
      }

      if (mode === 'login') {
        if (!identifier.trim() || !password) {
          setError('Both Gmail/Mobile number and Password are required to sign in.');
          setLoading(false);
          return;
        }
        const data = await apiFetch('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ identifier: identifier.trim(), password }),
        });
        onAuthenticated(data.token, data.user);
        return;
      }

      if (!fullName.trim() || !gender || !phone.trim() || !regEmail.trim() || !regPassword || !regConfirmPassword) {
        setError('All fields marked with * are mandatory. Please complete every input before creating your account.');
        setLoading(false);
        return;
      }
      if (phone.replace(/\D/g, '').length < 10) {
        setError('Please enter a valid 10+ digit Mobile Number.');
        setLoading(false);
        return;
      }
      if (role === 'candidate' && (!profession || !bio.trim())) {
        setError('Profession and Short Profile Description are mandatory for job/freelance applicants.');
        setLoading(false);
        return;
      }
      if (role === 'hr' && (!orgName.trim() || !orgDomain.trim() || !regNumber.trim())) {
        setError('Company Name, Company Domain, and Company Registration / CIN are mandatory for HR accounts.');
        setLoading(false);
        return;
      }
      if (!credentialDoc) {
        setError(
          role === 'candidate'
            ? 'Please upload your Degree Certificate (Image / PDF) — it is mandatory.'
            : 'Please upload your HR Degree / Company Authorization Document — it is mandatory.'
        );
        setLoading(false);
        return;
      }
      if (!gmailVerificationToken) {
        setError('High Security Requirement: Verify your Gmail address with the 6-digit OTP before creating your account.');
        setLoading(false);
        return;
      }
      if (regPassword !== regConfirmPassword) {
        setError('Passwords do not match. Please confirm your password.');
        setLoading(false);
        return;
      }

      // Registration with Multipart FormData (supports HR doc & Candidate degree image)
      const fd = new FormData();
      fd.append('role', role);
      fd.append('fullName', fullName);
      fd.append('gender', gender);
      fd.append('email', regEmail.trim());
      fd.append('password', regPassword);
      fd.append('phone', phone);
      fd.append('gmailVerificationToken', gmailVerificationToken);
      if (role === 'candidate') {
        fd.append('profession', profession);
        fd.append('bio', bio);
      } else {
        fd.append('organizationName', orgName);
        fd.append('organizationDomain', orgDomain);
        fd.append('registrationNumber', regNumber);
      }
      if (credentialDoc) {
        fd.append('credentialDoc', credentialDoc);
      }

      const data = await apiFetch('/api/auth/register', { method: 'POST', body: fd });
      if (data.token && data.user) {
        onAuthenticated(data.token, data.user);
        return;
      }
      if (data.requiresVerification) {
        setVerifyEmail(data.email || regEmail);
        setMode('verify');
        setVerifyNotice(
          data.emailSent
            ? `A 6-digit Gmail OTP was sent to ${data.email}. Enter it below to activate your account.`
            : `Account created, but Gmail SMTP could not deliver (${data.emailError || 'check App Password in .env'}).`
        );
      }
    } catch (err) {
      if (err.message.toLowerCase().includes('email verification required')) {
        const resolvedEmail = err.data?.email || identifier;
        setVerifyEmail(resolvedEmail);
        setMode('verify');
        setVerifyNotice(`Please verify ${resolvedEmail} with your 6-digit email OTP (or click Resend OTP).`);
      } else {
        setError(err.message);
      }
    } finally {
      setLoading(false);
    }
  }

  async function handleResendOtp() {
    setLoading(true);
    setError('');
    try {
      await apiFetch('/api/auth/resend-otp', {
        method: 'POST',
        body: JSON.stringify({ email: verifyEmail }),
      });
      setVerifyNotice(`Fresh 6-digit OTP emailed to ${verifyEmail}.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Top Navbar */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-sm">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <div className="font-bold text-slate-900 leading-tight">work_with_company.com</div>
              <div className="text-[11px] text-slate-500">Jobs, Freelancing &amp; Verified Company Recruitment</div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setTab('auth')}
              className={`px-3.5 py-2 rounded-xl text-sm font-medium transition ${tab === 'auth' ? 'bg-indigo-50 text-indigo-700' : 'text-slate-600 hover:bg-slate-100'}`}
            >
              Portal Sign In
            </button>
            <button
              onClick={() => setTab('transparency')}
              className={`px-3.5 py-2 rounded-xl text-sm font-medium flex items-center gap-1.5 transition ${tab === 'transparency' ? 'bg-indigo-50 text-indigo-700' : 'text-slate-600 hover:bg-slate-100'}`}
            >
              <BarChart3 className="w-4 h-4" />
              Transparency Hub
            </button>
            <button
              onClick={onOpenVerifier}
              className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium flex items-center gap-1.5"
            >
              <Search className="w-4 h-4 text-emerald-400" />
              Verify Offer ID
            </button>
          </div>
        </div>
      </header>

      {tab === 'transparency' ? (
        <main className="max-w-7xl w-full mx-auto px-4 sm:px-6 py-8">
          <TransparencyDashboard />
        </main>
      ) : (
        <main className="max-w-7xl w-full mx-auto px-4 sm:px-6 py-8 space-y-10">
          {/* TOP SECTION: Wide Login & Create Account Card */}
          <section className="w-full">
            <div className="w-full rounded-2xl bg-white border border-slate-200 shadow-lg p-6 sm:p-8 space-y-5">
              <div className="text-center text-red-600 text-sm font-bold tracking-wide">
                NOTE : Create account first then LOG -IN
              </div>
              <div className="flex rounded-xl bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => { setMode('login'); setError(''); setVerifyNotice(''); }}
                  className={`flex-1 py-2 text-sm font-medium rounded-lg transition ${mode === 'login' ? 'bg-white shadow-sm text-slate-900' : 'text-slate-600'}`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => { setMode('register'); setError(''); setVerifyNotice(''); }}
                  className={`flex-1 py-2 text-sm font-medium rounded-lg transition ${mode === 'register' ? 'bg-white shadow-sm text-slate-900' : 'text-slate-600'}`}
                >
                  Create Account
                </button>
              </div>

              {error && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs">{error}</div>
              )}

              {verifyNotice && (
                <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-800 text-xs">
                  <div className="flex items-start gap-2">
                    <MailCheck className="w-4 h-4 shrink-0 mt-0.5 text-indigo-600" />
                    <span>{verifyNotice}</span>
                  </div>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-3.5">
                {mode === 'verify' ? (
                  <>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">Registered Gmail Address</label>
                      <input
                        type="email"
                        required
                        value={verifyEmail}
                        onChange={(e) => setVerifyEmail(e.target.value)}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm bg-slate-50"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">6-Digit Gmail Verification OTP</label>
                      <input
                        type="text"
                        required
                        maxLength={6}
                        value={otp}
                        onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        placeholder="Enter 6-digit OTP"
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-center text-lg font-mono tracking-widest"
                      />
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <button type="button" onClick={handleResendOtp} disabled={loading} className="text-indigo-600 hover:underline font-medium">
                        Resend OTP Code
                      </button>
                      <button type="button" onClick={() => { setMode('login'); setError(''); setVerifyNotice(''); }} className="text-slate-500 hover:underline">
                        Back to Sign In
                      </button>
                    </div>
                  </>
                ) : mode === 'login' ? (
                  <>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">Gmail Address or Mobile Number <span className="text-red-500">*</span></label>
                      <input
                        type="text"
                        required
                        value={identifier}
                        onChange={(e) => setIdentifier(e.target.value)}
                        placeholder="e.g. aarav@campus.edu or +91-98111-22334"
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">Account Password <span className="text-red-500">*</span></label>
                      <input
                        type="password"
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
                      />
                    </div>
                  </>
                ) : (
                  <>
                    <div className="text-xs text-slate-500 font-medium">
                      All fields marked with <span className="text-red-500 font-bold">*</span> are mandatory.
                    </div>
                    {/* Role Selector */}
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1.5">Register Account As <span className="text-red-500">*</span></label>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setRole('candidate')}
                          className={`p-3 rounded-xl border text-left transition ${role === 'candidate' ? 'border-indigo-600 bg-indigo-50/70 text-indigo-950' : 'border-slate-200 hover:bg-slate-50'}`}
                        >
                          <div className="text-xs font-bold">For Job / Freelancing</div>
                          <div className="text-[11px] text-slate-500">Apply &amp; verify offer letters</div>
                        </button>
                        <button
                          type="button"
                          onClick={() => setRole('hr')}
                          className={`p-3 rounded-xl border text-left transition ${role === 'hr' ? 'border-indigo-600 bg-indigo-50/70 text-indigo-950' : 'border-slate-200 hover:bg-slate-50'}`}
                        >
                          <div className="text-xs font-bold">HR of a Company</div>
                          <div className="text-[11px] text-slate-500">Recruit &amp; issue signed offers</div>
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Full Name <span className="text-red-500">*</span></label>
                        <input
                          type="text"
                          required
                          value={fullName}
                          onChange={(e) => setFullName(e.target.value)}
                          placeholder="e.g. Sneha Patel"
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Gender <span className="text-red-500">*</span></label>
                        <select
                          required
                          value={gender}
                          onChange={(e) => setGender(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
                        >
                          <option value="" disabled>-- Select Gender --</option>
                          <option value="Male">Male</option>
                          <option value="Female">Female</option>
                          <option value="Non-binary">Non-binary</option>
                          <option value="Prefer not to say">Prefer not to say</option>
                        </select>
                      </div>
                    </div>

                    {role === 'candidate' ? (
                      <>
                        <div>
                          <label className="block text-xs font-medium text-slate-600 mb-1">Profession Applying For <span className="text-red-500">*</span></label>
                          <select
                            required
                            value={profession}
                            onChange={(e) => setProfession(e.target.value)}
                            className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
                          >
                            <option value="" disabled>-- Select Profession --</option>
                            {PROFESSIONS.map((p) => (
                              <option key={p} value={p}>{p}</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-600 mb-1">Short Profile Description <span className="text-red-500">*</span></label>
                          <input
                            type="text"
                            required
                            value={bio}
                            onChange={(e) => setBio(e.target.value)}
                            placeholder="Skills, years of experience, or freelancing focus"
                            className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-600 mb-1">Upload Degree Certificate (Image / PDF) <span className="text-red-500">*</span></label>
                          <label className={`flex items-center gap-2 px-3 py-2 rounded-xl border border-dashed cursor-pointer text-xs ${credentialDoc ? 'border-emerald-300 bg-emerald-50/50 text-emerald-800' : 'border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-700'}`}>
                            <Upload className="w-4 h-4 text-indigo-600 shrink-0" />
                            <span className="truncate">{credentialDoc ? credentialDoc.name : 'Mandatory: Choose degree certificate image or PDF...'}</span>
                            <input
                              type="file"
                              accept="image/*,.pdf,.txt"
                              onChange={(e) => setCredentialDoc(e.target.files?.[0] || null)}
                              className="hidden"
                            />
                          </label>
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="grid grid-cols-2 gap-2.5">
                          <div>
                            <label className="block text-xs font-medium text-slate-600 mb-1">Company Name <span className="text-red-500">*</span></label>
                            <input
                              type="text"
                              required
                              value={orgName}
                              onChange={(e) => setOrgName(e.target.value)}
                              placeholder="Acme Tech Pvt Ltd"
                              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-slate-600 mb-1">Company Domain <span className="text-red-500">*</span></label>
                            <input
                              type="text"
                              required
                              value={orgDomain}
                              onChange={(e) => setOrgDomain(e.target.value)}
                              placeholder="acmetech.io"
                              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                            />
                          </div>
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-600 mb-1">Upload HR Degree / Company Authorization Document <span className="text-red-500">*</span></label>
                          <label className={`flex items-center gap-2 px-3 py-2 rounded-xl border border-dashed cursor-pointer text-xs ${credentialDoc ? 'border-emerald-300 bg-emerald-50/50 text-emerald-800' : 'border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-700'}`}>
                            <Upload className="w-4 h-4 text-indigo-600 shrink-0" />
                            <span className="truncate">{credentialDoc ? credentialDoc.name : 'Mandatory: Upload HR degree or company authorization letter...'}</span>
                            <input
                              type="file"
                              accept="image/*,.pdf,.txt"
                              onChange={(e) => setCredentialDoc(e.target.files?.[0] || null)}
                              className="hidden"
                            />
                          </label>
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-600 mb-1">Company Registration / CIN <span className="text-red-500">*</span></label>
                          <input
                            type="text"
                            required
                            value={regNumber}
                            onChange={(e) => setRegNumber(e.target.value)}
                            placeholder="CIN-U72900KA2025PTC..."
                            className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                          />
                        </div>
                      </>
                    )}

                    {/* High-Security Gmail OTP Verification Block */}
                    <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-slate-800 uppercase tracking-wide">
                          Step: Gmail Authentication via OTP (High Security) <span className="text-red-500">*</span>
                        </span>
                        {gmailVerificationToken && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-semibold">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Gmail Verified
                          </span>
                        )}
                      </div>

                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="email"
                          name="reg-gmail"
                          autoComplete="off"
                          required
                          disabled={Boolean(gmailVerificationToken)}
                          value={regEmail}
                          onChange={(e) => {
                            setRegEmail(e.target.value);
                            setError('');
                            setInlineOtpSent(false);
                            setGmailVerificationToken('');
                            setInlineOtpCode('');
                            setInlineOtpNotice('');
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !gmailVerificationToken) {
                              e.preventDefault();
                              handleSendInlineOtp();
                            }
                          }}
                          placeholder="Enter Gmail address (e.g. you@gmail.com)"
                          className="flex-1 px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm disabled:bg-slate-100"
                        />
                        {!gmailVerificationToken ? (
                          <button
                            type="button"
                            onClick={handleSendInlineOtp}
                            disabled={sendingInlineOtp}
                            className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold shrink-0 disabled:opacity-50"
                          >
                            {sendingInlineOtp ? 'Sending OTP...' : inlineOtpSent ? 'Resend OTP' : 'Send OTP to Gmail'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setGmailVerificationToken('');
                              setInlineOtpSent(false);
                              setInlineOtpCode('');
                              setInlineOtpNotice('');
                            }}
                            className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-medium text-slate-600 shrink-0"
                          >
                            Change Gmail
                          </button>
                        )}
                      </div>

                      {inlineOtpSent && !gmailVerificationToken && (
                        <div className="flex flex-col sm:flex-row gap-2 pt-1">
                          <input
                            type="text"
                            maxLength={6}
                            value={inlineOtpCode}
                            onChange={(e) => setInlineOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleCheckInlineOtp();
                              }
                            }}
                            placeholder="Enter 6-digit OTP from Gmail"
                            className="flex-1 px-3 py-2 rounded-xl border border-indigo-300 bg-white text-sm font-mono tracking-widest"
                          />
                          <button
                            type="button"
                            onClick={handleCheckInlineOtp}
                            disabled={verifyingInlineOtp}
                            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shrink-0 disabled:opacity-50"
                          >
                            {verifyingInlineOtp ? 'Verifying...' : 'Verify Gmail OTP'}
                          </button>
                        </div>
                      )}

                      {inlineOtpNotice && (
                        <div className="text-xs text-indigo-800 bg-indigo-50 border border-indigo-200 p-2.5 rounded-lg">
                          <div>{inlineOtpNotice}</div>
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Mobile Number <span className="text-red-500">*</span></label>
                        <input
                          type="tel"
                          required
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          placeholder="+91 98765 43210"
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Set Password <span className="text-red-500">*</span></label>
                        <input
                          type="password"
                          name="reg-password"
                          autoComplete="new-password"
                          required
                          minLength={6}
                          value={regPassword}
                          onChange={(e) => setRegPassword(e.target.value)}
                          placeholder="Minimum 6 characters"
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Confirm Password <span className="text-red-500">*</span></label>
                        <input
                          type="password"
                          name="reg-confirm-password"
                          autoComplete="new-password"
                          required
                          minLength={6}
                          value={regConfirmPassword}
                          onChange={(e) => setRegConfirmPassword(e.target.value)}
                          placeholder="Re-enter password"
                          className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                        />
                      </div>
                    </div>
                  </>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-sm shadow-sm disabled:opacity-50"
                >
                  {loading
                    ? 'Please wait...'
                    : mode === 'verify'
                    ? 'Verify Gmail OTP & Enter Portal'
                    : mode === 'login'
                    ? 'Sign In to work_with_company.com'
                    : gmailVerificationToken
                    ? 'Create Verified Account'
                    : 'Verify Gmail via OTP & Create Account'}
                </button>
              </form>

              <div className="flex items-center justify-center gap-2 text-xs text-slate-400 pt-2 border-t border-slate-100">
                <Lock className="w-3.5 h-3.5" />
                Gmail OTP Verified &bull; AES-256-GCM Vault &bull; HMAC Signatures
              </div>
            </div>
          </section>

          {/* ABOUT COMPANY SECTION — Directly below Login & Create Account */}
          <section className="rounded-2xl bg-white border border-slate-200 shadow-sm p-6 sm:p-8 space-y-6">
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="text-lg sm:text-xl font-bold text-indigo-700">About company</h2>
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-700 text-xs font-semibold">
                  <Sparkles className="w-3.5 h-3.5" />
                  Jobs &amp; Freelancing &bull; Verified Offer Letters &bull; Fraud &amp; Blacklist Protection
                </span>
              </div>
              <h1 className="text-2xl sm:text-4xl font-extrabold text-slate-900 tracking-tight">
                Hire, freelance, and verify every offer with cryptographic trust.
              </h1>
              <p className="text-slate-600 text-sm sm:text-base leading-relaxed max-w-4xl">
                <strong>work_with_company.com</strong> connects verified companies and HR teams with job &amp; freelance applicants. Browse visual recruitment posts, apply with your resume, verify offer letters against AI fraud &amp; duplicate detection, and share compensation only with explicit consent.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200">
                <div className="text-xs font-semibold text-indigo-600 uppercase">Verified Hiring</div>
                <div className="mt-1 font-semibold text-slate-900 text-sm">Jobs &amp; Freelancing Feed</div>
                <p className="text-xs text-slate-500 mt-1">Visual company recruitment posts with role details, resume uploads, and Applied Jobs tracking.</p>
              </div>
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200">
                <div className="text-xs font-semibold text-emerald-600 uppercase">Offer Trust</div>
                <div className="mt-1 font-semibold text-slate-900 text-sm">AI Scam &amp; Duplicate Scan</div>
                <p className="text-xs text-slate-500 mt-1">Detects fake offer letters, salary tampering, and duplicate claims with HMAC signatures.</p>
              </div>
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200">
                <div className="text-xs font-semibold text-rose-600 uppercase">Accountability</div>
                <div className="mt-1 font-semibold text-slate-900 text-sm">Consent &amp; Blacklist Appeals</div>
                <p className="text-xs text-slate-500 mt-1">HR unlocks applicant/comp details with consent, backed by fraud investigations &amp; appeals.</p>
              </div>
            </div>
          </section>
        </main>
      )}
    </div>
  );
}
