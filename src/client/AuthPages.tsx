import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, ApiError } from './api';
import { Brand, DISTRICTS, Field, Spinner, errMsg, useAuth } from './ui';

function AuthShell({ title, sub, wide, children }: { title: string; sub?: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <div className="auth-wrap">
      <div className="auth-brand">
        <Brand />
      </div>
      <div className={`auth-card ${wide ? 'wide' : ''}`}>
        <h1 className="auth-title">{title}</h1>
        {sub && <p className="auth-sub">{sub}</p>}
        {children}
      </div>
    </div>
  );
}

function homeFor(role: string): string {
  if (role === 'OWNER') return '/owner';
  if (role === 'ADMIN') return '/admin';
  return '/caller';
}

export function LoginPage() {
  const { user, setUser, loading } = useAuth();
  const navigate = useNavigate();
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (user) navigate(homeFor(user.role), { replace: true });
  }, [user, navigate]);

  if (loading) return <Spinner />;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setSubmitting(true);
    try {
      const d = await api<{ user: any }>('/auth/login', { method: 'POST', body: { loginId, password } });
      setUser(d.user);
      navigate(homeFor(d.user.role), { replace: true });
    } catch (e) {
      const ae = e as ApiError;
      let msg = errMsg(e);
      if (ae.code === 'PASSWORD_SETUP_REQUIRED') msg = 'Set your password using the secure link sent by SMS, then log in. / कृपया SMS मधील लिंकवरून पासवर्ड सेट करा.';
      if (ae.code === 'ACCOUNT_PENDING') msg = 'Your account is pending admin approval. / तुमचे खाते ॲडमिन मंजुरीसाठी प्रलंबित आहे.';
      setErr(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell title="Login / लॉगिन" sub="NILAMBARI TEAM · Religare DigiPay">
      {err && <div className="note note-red">{err}</div>}
      <form onSubmit={submit}>
        <Field label="Login ID" mr="लॉगिन आयडी" hint="Caller ID (e.g. NIL-CALL-0001) or Admin Login ID">
          <input className="input" value={loginId} onChange={(e) => setLoginId(e.target.value)} autoComplete="username" required />
        </Field>
        <Field label="Password" mr="पासवर्ड">
          <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        </Field>
        <button className="btn btn-primary" style={{ width: '100%' }} disabled={submitting}>
          {submitting ? 'Logging in...' : 'Login / लॉगिन'}
        </button>
      </form>
      <div className="auth-links">
        <Link to="/register">New caller? Register here / नवीन नोंदणी करा</Link>
      </div>
    </AuthShell>
  );
}

export function RegisterPage() {
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [form, setForm] = useState({
    fullName: '',
    mobile: '',
    whatsapp: '',
    email: '',
    district: '',
    taluka: '',
    village: '',
    address: '',
    preferredLanguage: 'mr',
    password: '',
    confirmPassword: '',
    termsAccepted: false,
  });
  const [photo, setPhoto] = useState<string | null>(null);
  const [photoErr, setPhotoErr] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [otp, setOtp] = useState('');
  const [requiresOtp, setRequiresOtp] = useState(false);
  const [verifiedByOtp, setVerifiedByOtp] = useState(false);
  const [otpMessage, setOtpMessage] = useState('');
  const [loginId, setLoginId] = useState('');
  const [applicationNo, setApplicationNo] = useState('');
  const [devLink, setDevLink] = useState('');

  const set = (k: string, v: any) => setForm((f) => ({ ...f, [k]: v }));

  const onPhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    setPhotoErr('');
    const file = e.target.files?.[0];
    if (!file) {
      setPhoto(null);
      return;
    }
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setPhotoErr('Photo must be JPEG, PNG or WebP');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setPhotoErr('Photo must be 2 MB or smaller');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setPhoto(String(reader.result));
    reader.readAsDataURL(file);
  };

  const review = (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    if (form.password !== form.confirmPassword) {
      setErr('Passwords do not match / पासवर्ड जुळत नाहीत');
      return;
    }
    if (!form.termsAccepted) {
      setErr('You must accept the Terms and Conditions');
      return;
    }
    setStep(2);
  };

  const start = async () => {
    setErr('');
    setBusy(true);
    try {
      const d = await api('/auth/register/start', { method: 'POST', body: { ...form, photoDataUrl: photo } });
      setLoginId(d.loginId);
      setApplicationNo(d.applicationNo || '');
      setOtpMessage(d.message || '');
      setRequiresOtp(Boolean(d.requiresOtp));
      setVerifiedByOtp(false);
      setOtp('');
      setStep(d.requiresOtp ? 3 : 4);
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const verify = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      const d = await api('/auth/register/verify', { method: 'POST', body: { mobile: form.mobile, otp } });
      if (d.loginId) setLoginId(d.loginId);
      if (d.applicationNo) setApplicationNo(d.applicationNo);
      setVerifiedByOtp(true);
      setStep(4);
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    setErr('');
    setBusy(true);
    try {
      const d = await api('/auth/resend-otp', { method: 'POST', body: { mobile: form.mobile } });
      if (d.message) setOtpMessage(d.message);
      if (d.requiresOtp === false) {
        setVerifiedByOtp(false);
        setStep(4);
      }
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  // Preview helper: after approval, admin shares the setup link.
  void setDevLink;

  return (
    <AuthShell wide title="Caller Registration / टेलिकॉलर नोंदणी" sub="NILAMBARI TEAM · Religare DigiPay">
      <div className="tabs">
        <span className={`tab ${step === 1 ? 'active' : ''}`}>1. Details / माहिती</span>
        <span className={`tab ${step === 2 ? 'active' : ''}`}>2. Review / पडताळणी</span>
        {requiresOtp && <span className={`tab ${step === 3 ? 'active' : ''}`}>3. OTP / OTP</span>}
        <span className={`tab ${step === 4 ? 'active' : ''}`}>{requiresOtp ? '4' : '3'}. Done / पूर्ण</span>
      </div>
      {err && <div className="note note-red">{err}</div>}

      {step === 1 && (
        <form onSubmit={review}>
          <div className="form-grid">
            <Field label="Full Name" mr="पूर्ण नाव">
              <input className="input" value={form.fullName} onChange={(e) => set('fullName', e.target.value)} required minLength={2} />
            </Field>
            <Field label="Mobile Number" mr="मोबाईल नंबर" hint="10-digit number, e.g. 9876543210">
              <input className="input" inputMode="numeric" value={form.mobile} onChange={(e) => set('mobile', e.target.value)} required />
            </Field>
            <Field label="WhatsApp Number" mr="व्हॉट्सॲप नंबर">
              <input className="input" inputMode="numeric" value={form.whatsapp} onChange={(e) => set('whatsapp', e.target.value)} required />
            </Field>
            <Field label="Email (optional)" mr="ईमेल (ऐच्छिक)">
              <input className="input" type="email" value={form.email} onChange={(e) => set('email', e.target.value)} />
            </Field>
            <Field label="District" mr="जिल्हा">
              <select className="input" value={form.district} onChange={(e) => set('district', e.target.value)} required>
                <option value="">Select / निवडा</option>
                {DISTRICTS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Taluka" mr="तालुका">
              <input className="input" value={form.taluka} onChange={(e) => set('taluka', e.target.value)} required />
            </Field>
            <Field label="Village / City" mr="गाव / शहर">
              <input className="input" value={form.village} onChange={(e) => set('village', e.target.value)} required />
            </Field>
            <Field label="Preferred Language" mr="पसंतीची भाषा">
              <select className="input" value={form.preferredLanguage} onChange={(e) => set('preferredLanguage', e.target.value)}>
                <option value="mr">मराठी (Marathi)</option>
                <option value="en">English</option>
              </select>
            </Field>
            <div className="full">
              <Field label="Full Address" mr="पूर्ण पत्ता">
                <textarea className="input" value={form.address} onChange={(e) => set('address', e.target.value)} required minLength={5} />
              </Field>
            </div>
            <Field label="Profile Photo (optional)" mr="प्रोफाइल फोटो (ऐच्छिक)" hint="JPEG / PNG / WebP, max 2 MB">
              <input className="input" type="file" accept="image/jpeg,image/png,image/webp" onChange={onPhoto} />
            </Field>
            <Field label="Password" mr="पासवर्ड" hint="Minimum 8 characters with a letter and a number">
              <input className="input" type="password" value={form.password} onChange={(e) => set('password', e.target.value)} required autoComplete="new-password" />
            </Field>
            <Field label="Confirm Password" mr="पासवर्ड पुन्हा">
              <input className="input" type="password" value={form.confirmPassword} onChange={(e) => set('confirmPassword', e.target.value)} required autoComplete="new-password" />
            </Field>
          </div>
          {photoErr && <div className="note note-red">{photoErr}</div>}
          {photo && <div className="note note-green">Photo selected ✓</div>}
          <label className="check">
            <input type="checkbox" checked={form.termsAccepted} onChange={(e) => set('termsAccepted', e.target.checked)} />
            <span>
              I agree to the Terms and Conditions, to record only genuine calls and leads, and to follow NILAMBARI TEAM rules.
              <br />
              <small lang="mr">मी अटी व शर्तींना संमती देतो/देते आणि खरी माहिती नोंदवेन.</small>
            </span>
          </label>
          <button className="btn btn-green" style={{ width: '100%' }} disabled={busy}>
            Review Application / अर्ज पुनरावलोकन करा
          </button>
        </form>
      )}

      {step === 2 && (
        <div>
          <div className="note">
            Check your details before submitting. Use Edit Information to change anything. / माहिती तपासा. बदल करण्यासाठी Edit Information वापरा.
          </div>
          <dl className="kv">
            <dt>Full Name</dt>
            <dd>{form.fullName}</dd>
            <dt>Mobile Number</dt>
            <dd>{form.mobile}</dd>
            <dt>WhatsApp Number</dt>
            <dd>{form.whatsapp}</dd>
            <dt>Email</dt>
            <dd>{form.email || '-'}</dd>
            <dt>District</dt>
            <dd>{form.district}</dd>
            <dt>Taluka</dt>
            <dd>{form.taluka}</dd>
            <dt>Village / City</dt>
            <dd>{form.village}</dd>
            <dt>Address</dt>
            <dd>{form.address}</dd>
            <dt>Preferred Language</dt>
            <dd>{form.preferredLanguage === 'mr' ? 'मराठी (Marathi)' : 'English'}</dd>
            <dt>Profile Photo</dt>
            <dd>{photo ? 'Selected' : 'Not uploaded (optional)'}</dd>
          </dl>
          <div className="btn-row">
            <button type="button" className="btn btn-ghost" onClick={() => setStep(1)} disabled={busy}>
              Edit Information / माहिती बदला
            </button>
            <button type="button" className="btn btn-green" onClick={start} disabled={busy}>
              {busy ? 'Submitting...' : 'Submit Application / अर्ज सादर करा'}
            </button>
          </div>
        </div>
      )}

      {step === 3 && (
        <form onSubmit={verify}>
          <div className="note">{otpMessage || `OTP is sent to ${form.mobile}. Enter the 6-digit code.`}</div>
          <Field label="OTP" mr="ओटीपी">
            <input className="input" inputMode="numeric" maxLength={6} value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))} required />
          </Field>
          <div className="btn-row">
            <button className="btn btn-green" style={{ flex: 1 }} disabled={busy || otp.length !== 6}>
              {busy ? 'Verifying...' : 'Verify OTP / OTP तपासा'}
            </button>
            <button type="button" className="btn btn-ghost" onClick={resend} disabled={busy}>
              Resend / पुन्हा पाठवा
            </button>
          </div>
        </form>
      )}

      {step === 4 && (
        <div>
          <div className="note note-green">
            <strong>{verifiedByOtp ? 'Registration submitted! Mobile verified successfully.' : 'Application submitted. Mobile verification pending Admin approval.'}</strong>
            <br />
            Application Number: <strong className="mono">{applicationNo || '-'}</strong>
            <br />
            Caller Reference ID: <strong className="mono">{loginId}</strong>
            <br />
            Application Status: <strong>PENDING APPROVAL</strong>
            <br />
            The admin will {verifiedByOtp ? 'review your profile' : 'verify your mobile number and review your profile'}. After approval, you will get an SMS with your Login ID and a secure password setup link.
          </div>
          <p className="muted" lang="mr">
            तुमचा अर्ज जमा झाला. अर्ज क्रमांक <strong>{applicationNo}</strong> आणि कॉलर आयडी <strong>{loginId}</strong> आहे. ॲडमिन मंजुरीनंतर तुम्हाला SMS द्वारे लॉगिन आयडी व पासवर्ड सेट करण्याची लिंक मिळेल.
          </p>
          <Link to="/login" className="btn btn-primary" style={{ width: '100%' }}>
            Go to Login / लॉगिन पानावर जा
          </Link>
        </div>
      )}

      <div className="auth-links">
        <Link to="/login">← Back to Login / लॉगिनकडे परत</Link>
      </div>
    </AuthShell>
  );
}

export function SetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const [checking, setChecking] = useState(true);
  const [valid, setValid] = useState(false);
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [err, setErr] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!token) {
      setChecking(false);
      return;
    }
    api(`/auth/password-token/check?token=${encodeURIComponent(token)}`)
      .then((d) => {
        setValid(Boolean(d.valid));
        setLoginId(d.loginId || '');
      })
      .catch(() => setValid(false))
      .finally(() => setChecking(false));
  }, [token]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    if (password !== confirmPassword) {
      setErr('Passwords do not match / पासवर्ड जुळत नाहीत');
      return;
    }
    setBusy(true);
    try {
      await api('/auth/set-password', { method: 'POST', body: { token, password, confirmPassword } });
      setDone(true);
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell title="Set Password / पासवर्ड सेट करा" sub="Secure password setup">
      {checking ? (
        <Spinner />
      ) : done ? (
        <div>
          <div className="note note-green">
            Password set successfully. Login ID: <strong className="mono">{loginId || 'your Caller ID'}</strong>. Please log in with your new password.
          </div>
          <Link to="/login" className="btn btn-green" style={{ width: '100%' }}>
            Login / लॉगिन
          </Link>
        </div>
      ) : !valid ? (
        <div>
          <div className="note note-red">This password setup link is invalid, used or expired. Ask the admin to send a new link.</div>
          <Link to="/login">← Back to Login</Link>
        </div>
      ) : (
        <form onSubmit={submit}>
          {err && <div className="note note-red">{err}</div>}
          {loginId && <div className="note">Login ID: <strong className="mono">{loginId}</strong></div>}
          <Field label="New Password" mr="नवीन पासवर्ड" hint="Minimum 8 characters with a letter and a number">
            <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="new-password" />
          </Field>
          <Field label="Confirm Password" mr="पासवर्ड पुन्हा">
            <input className="input" type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required autoComplete="new-password" />
          </Field>
          <button className="btn btn-green" style={{ width: '100%' }} disabled={busy}>
            {busy ? 'Saving...' : 'Set Password / पासवर्ड सेट करा'}
          </button>
          <p className="hint" style={{ marginTop: 10 }}>
            For your safety, never share your password. NILAMBARI TEAM will never send your permanent password by SMS.
          </p>
        </form>
      )}
    </AuthShell>
  );
}

export function CorrectionPage() {
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const [checking, setChecking] = useState(true);
  const [valid, setValid] = useState(false);
  const [meta, setMeta] = useState<{ loginId: string; applicationNo: string; correctionNote: string } | null>(null);
  const [form, setForm] = useState<any>({});
  const [err, setErr] = useState('');
  const [done, setDone] = useState<{ applicationNo: string; loginId: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!token) {
      setChecking(false);
      return;
    }
    api(`/auth/correction-token/check?token=${encodeURIComponent(token)}`)
      .then((d) => {
        setValid(Boolean(d.valid));
        if (d.valid) {
          setMeta({ loginId: d.loginId, applicationNo: d.applicationNo, correctionNote: d.correctionNote || '' });
          setForm(d.profile || {});
        }
      })
      .catch(() => setValid(false))
      .finally(() => setChecking(false));
  }, [token]);

  const set = (k: string, v: any) => setForm((f: any) => ({ ...f, [k]: v }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      const d = await api('/auth/registration/correct', { method: 'POST', body: { ...form, token } });
      setDone({ applicationNo: d.applicationNo, loginId: d.loginId });
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell wide title="Registration Correction / नोंदणी दुरुस्ती" sub="NILAMBARI TEAM · Religare DigiPay">
      {checking ? (
        <Spinner />
      ) : done ? (
        <div>
          <div className="note note-green">
            Correction submitted successfully.
            <br />
            Application Number: <strong className="mono">{done.applicationNo || '-'}</strong>
            <br />
            Caller Reference ID: <strong className="mono">{done.loginId}</strong>
            <br />
            Status: <strong>PENDING APPROVAL</strong>. The admin will review your corrected details.
          </div>
          <Link to="/login" className="btn btn-primary" style={{ width: '100%' }}>
            Go to Login / लॉगिन पानावर जा
          </Link>
        </div>
      ) : !valid ? (
        <div>
          <div className="note note-red">This correction link is invalid, used or expired. Ask the admin to send a new link.</div>
          <Link to="/login">← Back to Login</Link>
        </div>
      ) : (
        <form onSubmit={submit}>
          {err && <div className="note note-red">{err}</div>}
          <div className="note note-gold">
            <strong>Admin correction note:</strong> {meta?.correctionNote || '-'}
            <br />
            Application: <strong className="mono">{meta?.applicationNo}</strong> · Caller ID: <strong className="mono">{meta?.loginId}</strong>
          </div>
          <div className="form-grid">
            <Field label="Full Name" mr="पूर्ण नाव">
              <input className="input" value={form.fullName || ''} onChange={(e) => set('fullName', e.target.value)} required minLength={2} />
            </Field>
            <Field label="Mobile (Login)" mr="मोबाईल" hint="Mobile number cannot be changed here. Contact admin.">
              <input className="input" value={form.mobile || ''} disabled />
            </Field>
            <Field label="WhatsApp Number" mr="व्हॉट्सॲप">
              <input className="input" value={form.whatsapp || ''} onChange={(e) => set('whatsapp', e.target.value)} required />
            </Field>
            <Field label="Email (optional)" mr="ईमेल">
              <input className="input" type="email" value={form.email || ''} onChange={(e) => set('email', e.target.value)} />
            </Field>
            <Field label="District" mr="जिल्हा">
              <select className="input" value={form.district || ''} onChange={(e) => set('district', e.target.value)} required>
                <option value="">Select / निवडा</option>
                {DISTRICTS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Taluka" mr="तालुका">
              <input className="input" value={form.taluka || ''} onChange={(e) => set('taluka', e.target.value)} required />
            </Field>
            <Field label="Village / City" mr="गाव / शहर">
              <input className="input" value={form.village || ''} onChange={(e) => set('village', e.target.value)} required />
            </Field>
            <Field label="Preferred Language" mr="पसंतीची भाषा">
              <select className="input" value={form.preferredLanguage || 'mr'} onChange={(e) => set('preferredLanguage', e.target.value)}>
                <option value="mr">मराठी (Marathi)</option>
                <option value="en">English</option>
              </select>
            </Field>
            <div className="full">
              <Field label="Full Address" mr="पूर्ण पत्ता">
                <textarea className="input" value={form.address || ''} onChange={(e) => set('address', e.target.value)} required minLength={5} />
              </Field>
            </div>
          </div>
          <button className="btn btn-green" style={{ width: '100%' }} disabled={busy}>
            {busy ? 'Submitting...' : 'Submit Correction / दुरुस्ती पाठवा'}
          </button>
        </form>
      )}
      <div className="auth-links">
        <Link to="/login">← Back to Login / लॉगिनकडे परत</Link>
      </div>
    </AuthShell>
  );
}
