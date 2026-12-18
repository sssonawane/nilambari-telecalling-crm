import React, { useCallback, useEffect, useState } from 'react';
import { downloadFile, get, openBlobInNewTab, post, put, uploadPhoto } from './api';
import { get as apiGet } from './api';
import {
  Card,
  Field,
  Modal,
  Money,
  Shell,
  Spinner,
  StatusBadge,
  errMsg,
  fmtDate,
  fmtDateTime,
  toInputDate,
  todayIST,
  useAuth,
  useToast,
  type NavItem,
} from './ui';

export const CALLER_NAV: NavItem[] = [
  { to: '/caller', en: 'Dashboard', mr: 'डॅशबोर्ड' },
  { to: '/caller/daily-reports', en: 'Daily Call Report', mr: 'दैनिक कॉल अहवाल' },
  { to: '/caller/leads', en: 'My Leads', mr: 'माझ्या लीड्स' },
  { to: '/caller/ids', en: 'KYC & ID Status', mr: 'KYC व आयडी स्थिती' },
  { to: '/caller/earnings', en: 'Commission & Payments', mr: 'कमिशन व पेमेंट' },
  { to: '/caller/reports', en: 'My Reports', mr: 'माझे अहवाल' },
  { to: '/caller/profile', en: 'My Profile', mr: 'माझी माहिती' },
];

export function CallerShell({ children }: { children: React.ReactNode }) {
  return <Shell nav={CALLER_NAV}>{children}</Shell>;
}

function Stat({ label, mr, value, tone, isMoney }: { label: string; mr: string; value: any; tone?: string; isMoney?: boolean }) {
  return (
    <div className={`stat ${tone || ''}`}>
      <div className="stat-label">
        {label} <span lang="mr">· {mr}</span>
      </div>
      <div className="stat-value">{isMoney ? <Money v={Number(value)} /> : value}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------
export function CallerDashboard() {
  const { user } = useAuth();
  const [data, setData] = useState<any>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    get('/caller/dashboard').then(setData).catch((e) => setErr(errMsg(e)));
  }, []);
  if (err) return <div className="note note-red">{err}</div>;
  if (!data) return <Spinner />;
  return (
    <div>
      <div className="page-head">
        <div>
          <h1>नमस्कार, {user?.fullName} 👋</h1>
          <p>
            {user?.loginId} · {fmtDate(data.today)} · Dashboard / डॅशबोर्ड
          </p>
        </div>
      </div>
      {!data.hasReportToday && (
        <div className="note note-gold">
          You have not submitted today's daily call report yet. / आजचा दैनिक कॉल अहवाल अजून भरलेला नाही.
        </div>
      )}
      <div className="grid grid-stats">
        <Stat label="Total Calls" mr="एकूण कॉल्स" value={data.totalCalls} />
        <Stat label="Today's Calls" mr="आजचे कॉल्स" value={data.todayCalls} />
        <Stat label="Leads Generated" mr="तयार केलेल्या लीड्स" value={data.leadsGenerated} />
        <Stat label="Interested Leads" mr="इंटरेस्टेड लीड्स" value={data.interestedLeads} tone="green" />
        <Stat label="Follow-ups Pending" mr="बाकी फॉलो-अप" value={data.followUpsPending} tone="gold" />
        <Stat label="Leads Under Admin Processing" mr="ॲडमिनकडे प्रक्रियेत" value={data.leadsUnderAdminProcessing} tone="gold" />
        <Stat label="Successful IDs" mr="यशस्वी आयडी" value={data.successfulIds} tone="green" />
        <Stat label="Total Commission" mr="एकूण कमिशन" value={data.totalCommission} isMoney tone="gold" />
        <Stat label="Paid Commission" mr="दिलेले कमिशन" value={data.paidCommission} isMoney tone="green" />
        <Stat label="Pending Commission" mr="बाकी कमिशन" value={data.pendingCommission} isMoney tone={data.pendingCommission > 0 ? 'gold' : ''} />
      </div>
      <Card title="KYC Progress / KYC प्रगती">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Documents Pending</th>
                <th>KYC In Progress</th>
                <th>KYC Submitted</th>
                <th>KYC Verified</th>
                <th>KYC Rejected</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>{data.kycProgress?.DOCUMENTS_PENDING ?? 0}</td>
                <td>{data.kycProgress?.KYC_IN_PROGRESS ?? 0}</td>
                <td>{data.kycProgress?.KYC_SUBMITTED ?? 0}</td>
                <td>{data.kycProgress?.KYC_VERIFIED ?? 0}</td>
                <td>{data.kycProgress?.KYC_REJECTED ?? 0}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="hint" style={{ marginTop: 8 }}>
          Admin performs KYC and ID processing. You can only view the status of your own leads. / KYC व आयडी प्रक्रिया ॲडमिन करतो. तुम्ही फक्त तुमच्या लीड्सची स्थिती पाहू शकता.
        </p>
      </Card>
      <Card title="Daily, Weekly & Monthly Performance / दैनिक, साप्ताहिक व मासिक कामगिरी">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Period</th>
                <th>Range</th>
                <th className="num">Calls</th>
                <th className="num">Leads Generated</th>
                <th className="num">Interested</th>
                <th className="num">Follow-ups</th>
                <th className="num">Successful IDs</th>
                <th className="num">Commission Earned</th>
                <th className="num">Commission Paid</th>
              </tr>
            </thead>
            <tbody>
              {(['daily', 'weekly', 'monthly'] as const).map((p) => {
                const x = data.performance?.[p] || {};
                return (
                  <tr key={p}>
                    <td>{p === 'daily' ? 'Daily / दैनिक' : p === 'weekly' ? 'Weekly / साप्ताहिक' : 'Monthly / मासिक'}</td>
                    <td>{x.from ? `${fmtDate(x.from)} to ${fmtDate(x.to)}` : '-'}</td>
                    <td className="num">{x.totalCalls ?? 0}</td>
                    <td className="num">{x.leadsGenerated ?? 0}</td>
                    <td className="num">{x.interestedLeads ?? 0}</td>
                    <td className="num">{x.followUps ?? 0}</td>
                    <td className="num">{x.successfulIds ?? 0}</td>
                    <td className="num">
                      <Money v={Number(x.commissionEarned || 0)} />
                    </td>
                    <td className="num">
                      <Money v={Number(x.commissionPaid || 0)} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
      <Card title="Quick actions / जलद कामे">
        <div className="btn-row">
          <a className="btn btn-green" href="/caller/daily-reports">
            + Daily Call Report / दैनिक अहवाल
          </a>
          <a className="btn btn-primary" href="/caller/leads">
            + Submit Lead / लीड पाठवा
          </a>
          <a className="btn btn-ghost" href="/caller/earnings">
            View Commission / कमिशन पहा
          </a>
        </div>
        {data.pendingIdVerification > 0 && (
          <p className="muted" style={{ marginTop: 10 }}>
            {data.pendingIdVerification} of your leads are with Admin for KYC / ID processing.
          </p>
        )}
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Daily call reports
// ---------------------------------------------------------------------------
type ReportForm = {
  reportDate: string;
  totalCalls: string;
  answeredCalls: string;
  notAnsweredCalls: string;
  interestedCustomers: string;
  followUps: string;
  newLeads: string;
  remarks: string;
};

const emptyReport = (): ReportForm => ({
  reportDate: todayIST(),
  totalCalls: '',
  answeredCalls: '',
  notAnsweredCalls: '',
  interestedCustomers: '0',
  followUps: '0',
  newLeads: '0',
  remarks: '',
});

export function CallerDailyReportsPage() {
  const t = useToast();
  const [reports, setReports] = useState<any[]>([]);
  const [form, setForm] = useState<ReportForm>(emptyReport());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = useCallback(() => {
    setLoading(true);
    return get('/caller/daily-reports')
      .then((d) => setReports(d.reports))
      .catch((e) => t.show(errMsg(e), 'err'))
      .finally(() => setLoading(false));
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const set = (k: keyof ReportForm, v: string) => setForm((f) => ({ ...f, [k]: v }));
  const total = Number(form.totalCalls || 0);
  const answered = Number(form.answeredCalls || 0);
  const autoNotAnswered = Math.max(0, total - answered);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    t.clear();
    if (answered > total) {
      t.show('Answered calls cannot be more than total calls / उत्तर दिलेले कॉल एकूण कॉलपेक्षा जास्त असू शकत नाहीत', 'err');
      return;
    }
    const body: any = {
      reportDate: form.reportDate,
      totalCalls: total,
      answeredCalls: answered,
      notAnsweredCalls: autoNotAnswered,
      interestedCustomers: Number(form.interestedCustomers || 0),
      followUps: Number(form.followUps || 0),
      newLeads: Number(form.newLeads || 0),
      remarks: form.remarks,
    };
    if (form.notAnsweredCalls !== '' && Number(form.notAnsweredCalls) !== autoNotAnswered) {
      t.show('Not answered calls must equal total calls minus answered calls', 'err');
      return;
    }
    setBusy(true);
    try {
      if (editingId) {
        await put(`/caller/daily-reports/${editingId}`, body);
        t.show('Report updated / अहवाल अपडेट झाला');
      } else {
        await post('/caller/daily-reports', body);
        t.show('Report saved / अहवाल जतन झाला');
      }
      setForm(emptyReport());
      setEditingId(null);
      await load();
    } catch (e) {
      t.show(errMsg(e), 'err');
    } finally {
      setBusy(false);
    }
  };

  const edit = (r: any) => {
    setEditingId(r.id);
    setForm({
      reportDate: toInputDate(r.report_date),
      totalCalls: String(r.total_calls),
      answeredCalls: String(r.answered_calls),
      notAnsweredCalls: String(r.not_answered_calls),
      interestedCustomers: String(r.interested_customers),
      followUps: String(r.follow_ups),
      newLeads: String(r.new_leads),
      remarks: r.remarks || '',
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Daily Call Report / दैनिक कॉल अहवाल</h1>
          <p>Enter the calls you made from your own mobile phone. / तुम्ही तुमच्या मोबाईलवरून केलेल्या कॉल्सची नोंद करा.</p>
        </div>
      </div>
      {t.node}
      <Card title={editingId ? 'Edit Report / अहवाल संपादित करा' : 'New Report / नवीन अहवाल'}>
        <form onSubmit={submit}>
          <div className="form-grid">
            <Field label="Report Date" mr="अहवाल दिनांक">
              <input className="input" type="date" value={form.reportDate} max={todayIST()} onChange={(e) => set('reportDate', e.target.value)} required />
            </Field>
            <Field label="Total Calls" mr="एकूण कॉल्स">
              <input className="input" type="number" min={0} value={form.totalCalls} onChange={(e) => set('totalCalls', e.target.value)} required />
            </Field>
            <Field label="Answered Calls" mr="उत्तर दिलेले कॉल्स">
              <input className="input" type="number" min={0} max={total} value={form.answeredCalls} onChange={(e) => set('answeredCalls', e.target.value)} required />
            </Field>
            <Field label="Not Answered Calls" mr="न उत्तर दिलेले" hint="Auto-calculated: total − answered">
              <input className="input" type="number" value={form.notAnsweredCalls === '' ? autoNotAnswered : form.notAnsweredCalls} onChange={(e) => set('notAnsweredCalls', e.target.value)} />
            </Field>
            <Field label="Interested Customers" mr="इंटरेस्टेड ग्राहक">
              <input className="input" type="number" min={0} value={form.interestedCustomers} onChange={(e) => set('interestedCustomers', e.target.value)} />
            </Field>
            <Field label="Follow-ups" mr="फॉलो-अप">
              <input className="input" type="number" min={0} value={form.followUps} onChange={(e) => set('followUps', e.target.value)} />
            </Field>
            <Field label="New Leads" mr="नवीन लीड्स">
              <input className="input" type="number" min={0} value={form.newLeads} onChange={(e) => set('newLeads', e.target.value)} />
            </Field>
            <div className="full">
              <Field label="Remarks" mr="शेरा">
                <textarea className="input" value={form.remarks} onChange={(e) => set('remarks', e.target.value)} maxLength={2000} />
              </Field>
            </div>
          </div>
          <div className="btn-row">
            <button className="btn btn-green" disabled={busy}>
              {busy ? 'Saving...' : editingId ? 'Update Report / अपडेट करा' : 'Save Report / अहवाल जतन करा'}
            </button>
            {editingId && (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  setEditingId(null);
                  setForm(emptyReport());
                }}
              >
                Cancel Edit
              </button>
            )}
          </div>
        </form>
      </Card>
      <Card title="My Reports / माझे अहवाल">
        {loading ? (
          <Spinner />
        ) : reports.length === 0 ? (
          <div className="empty">No daily reports yet. / अजून कोणताही अहवाल नाही.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th className="num">Total</th>
                  <th className="num">Answered</th>
                  <th className="num">Not Ans.</th>
                  <th className="num">Interested</th>
                  <th className="num">Follow-ups</th>
                  <th className="num">New Leads</th>
                  <th>Remarks</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {reports.map((r) => (
                  <tr key={r.id}>
                    <td>{fmtDate(r.report_date)}</td>
                    <td className="num">{r.total_calls}</td>
                    <td className="num">{r.answered_calls}</td>
                    <td className="num">{r.not_answered_calls}</td>
                    <td className="num">{r.interested_customers}</td>
                    <td className="num">{r.follow_ups}</td>
                    <td className="num">{r.new_leads}</td>
                    <td>{r.remarks || '-'}</td>
                    <td>
                      <button className="btn btn-sm btn-ghost" onClick={() => edit(r)}>
                        Edit
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Leads
// ---------------------------------------------------------------------------
const CALLER_STATUSES = ['NEW_LEAD', 'CONTACTED', 'INTERESTED', 'FOLLOW_UP', 'NOT_INTERESTED', 'HANDED_TO_ADMIN'];
const ALL_LEAD_STATUSES = [
  'NEW_LEAD', 'CONTACTED', 'INTERESTED', 'FOLLOW_UP', 'HANDED_TO_ADMIN',
  'KYC_IN_PROGRESS', 'KYC_COMPLETED', 'ID_APPLICATION_SUBMITTED', 'ID_SUCCESSFUL', 'ID_REJECTED', 'NOT_INTERESTED',
];
const LOCKED_STATUSES = ['HANDED_TO_ADMIN', 'KYC_IN_PROGRESS', 'KYC_COMPLETED', 'ID_APPLICATION_SUBMITTED', 'ID_SUCCESSFUL', 'ID_REJECTED'];

const emptyLead = () => ({
  customerName: '',
  mobile: '',
  whatsapp: '',
  district: '',
  taluka: '',
  businessName: '',
  leadSource: '',
  leadDate: todayIST(),
  status: 'NEW_LEAD',
  followUpDate: '',
  notes: '',
  consentConfirmed: false,
});

export function CallerLeadsPage() {
  const t = useToast();
  const [leads, setLeads] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<any>(emptyLead());
  const [editId, setEditId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (q) qs.set('q', q);
      if (status) qs.set('status', status);
      const d = await get(`/caller/leads?${qs.toString()}`);
      setLeads(d.leads);
    } catch (e) {
      t.show(errMsg(e), 'err');
    } finally {
      setLoading(false);
    }
  }, [q, status]);

  useEffect(() => {
    const id = setTimeout(load, 250);
    return () => clearTimeout(id);
  }, [load]);

  const set = (k: string, v: any) => setForm((f: any) => ({ ...f, [k]: v }));

  const openAdd = () => {
    setEditId(null);
    setForm(emptyLead());
    setShowForm(true);
  };
  const openEdit = (l: any) => {
    setEditId(l.id);
    setForm({
      customerName: l.customer_name,
      mobile: l.mobile,
      whatsapp: l.whatsapp || '',
      district: l.district || '',
      taluka: l.taluka || '',
      businessName: l.business_name || '',
      leadSource: l.lead_source || '',
      leadDate: toInputDate(l.lead_date),
      status: l.status,
      followUpDate: toInputDate(l.follow_up_date),
      notes: l.notes || '',
      consentConfirmed: true,
    });
    setShowForm(true);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    t.clear();
    setBusy(true);
    try {
      const body = { ...form, leadDate: form.leadDate || todayIST(), followUpDate: form.followUpDate || null, consentConfirmed: editId ? true : !!form.consentConfirmed };
      if (editId) {
        await put(`/caller/leads/${editId}`, body);
        t.show('Lead updated / लीड अपडेट झाली');
      } else {
        await post('/caller/leads', body);
        t.show('Lead added / लीड जोडली');
      }
      setShowForm(false);
      await load();
    } catch (e) {
      t.show(errMsg(e), 'err');
    } finally {
      setBusy(false);
    }
  };

  const quickStatus = async (l: any, newStatus: string) => {
    t.clear();
    try {
      await put(`/caller/leads/${l.id}`, { status: newStatus });
      t.show('Status updated');
      await load();
    } catch (e) {
      t.show(errMsg(e), 'err');
    }
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>My Leads / माझ्या लीड्स</h1>
          <p>Generate customer leads and submit them to Admin. You can see only your own leads. / ग्राहक लीड्स तयार करा आणि ॲडमिनकडे पाठवा. तुम्हाला फक्त तुमच्या लीड्स दिसतात.</p>
        </div>
        <button className="btn btn-green" onClick={openAdd}>
          + Add Lead / लीड जोडा
        </button>
      </div>
      {t.node}
      <Card>
        <div className="filters">
          <input className="input grow" placeholder="Search name, mobile, business, district / शोधा" value={q} onChange={(e) => setQ(e.target.value)} />
          <select className="input" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses / सर्व</option>
            {ALL_LEAD_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
        {loading ? (
          <Spinner />
        ) : leads.length === 0 ? (
          <div className="empty">No leads found. / कोणतीही लीड सापडली नाही.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Mobile</th>
                  <th>Business</th>
                  <th>District</th>
                  <th>Status</th>
                  <th>Follow-up</th>
                  <th>Notes</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {leads.map((l) => (
                  <tr key={l.id}>
                    <td>
                      <strong>{l.customer_name}</strong>
                      <div className="meta muted">{fmtDate(l.lead_date)}</div>
                    </td>
                    <td>
                      {l.mobile}
                      {l.whatsapp && l.whatsapp !== l.mobile && <div className="meta muted">WA: {l.whatsapp}</div>}
                    </td>
                    <td>{l.business_name || '-'}</td>
                    <td>{l.district || '-'}</td>
                    <td>
                      <StatusBadge status={l.status} />
                      <div className="meta muted" style={{ marginTop: 4 }}>
                        KYC: {l.kyc_status || 'NOT_STARTED'}
                        <br />
                        ID: {l.id_status || 'NOT_APPLIED'}
                      </div>
                      {LOCKED_STATUSES.includes(l.status) ? (
                        <div className="meta muted" style={{ marginTop: 4 }}>
                          {l.status === 'HANDED_TO_ADMIN' ? 'Waiting for Admin' : 'Locked · Admin processing'}
                        </div>
                      ) : (
                        <>
                          <select
                            className="input"
                            style={{ marginTop: 6, padding: '4px 6px', fontSize: '0.78rem' }}
                            value={l.status}
                            onChange={(e) => quickStatus(l, e.target.value)}
                            aria-label="Update status"
                          >
                            {CALLER_STATUSES.map((s) => (
                              <option key={s} value={s}>
                                {s}
                              </option>
                            ))}
                          </select>
                          {['NEW_LEAD', 'CONTACTED', 'INTERESTED', 'FOLLOW_UP'].includes(l.status) && (
                            <button className="btn btn-sm btn-green" style={{ marginTop: 6 }} onClick={() => quickStatus(l, 'HANDED_TO_ADMIN')}>
                              Submit to Admin
                            </button>
                          )}
                        </>
                      )}
                    </td>
                    <td>{l.follow_up_date ? fmtDate(l.follow_up_date) : '-'}</td>
                    <td style={{ maxWidth: 200 }}>{l.notes || '-'}</td>
                    <td>
                      {LOCKED_STATUSES.includes(l.status) ? (
                        <span className="muted">View only</span>
                      ) : (
                        <button className="btn btn-sm btn-ghost" onClick={() => openEdit(l)}>
                          Edit
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="hint" style={{ marginTop: 10 }}>
          After you submit a lead to Admin, it is locked. Admin handles KYC, ID application and verification. You can only view the status. / ॲडमिनकडे पाठवल्यानंतर लीड लॉक होते. KYC, आयडी अर्ज व पडताळणी ॲडमिन करतो. तुम्ही फक्त स्थिती पाहू शकता.
        </p>
      </Card>

      {showForm && (
        <Modal title={editId ? 'Edit Lead / लीड संपादित करा' : 'Add Lead / नवीन लीड'} onClose={() => setShowForm(false)}>
          <form onSubmit={submit}>
            <div className="form-grid">
              <Field label="Customer Name" mr="ग्राहकाचे नाव">
                <input className="input" value={form.customerName} onChange={(e) => set('customerName', e.target.value)} required />
              </Field>
              <Field label="Mobile Number" mr="मोबाईल नंबर">
                <input className="input" inputMode="numeric" value={form.mobile} onChange={(e) => set('mobile', e.target.value)} required />
              </Field>
              <Field label="WhatsApp Number" mr="व्हॉट्सॲप">
                <input className="input" inputMode="numeric" value={form.whatsapp} onChange={(e) => set('whatsapp', e.target.value)} />
              </Field>
              <Field label="Business Name" mr="व्यवसायाचे नाव">
                <input className="input" value={form.businessName} onChange={(e) => set('businessName', e.target.value)} />
              </Field>
              <Field label="District" mr="जिल्हा">
                <input className="input" value={form.district} onChange={(e) => set('district', e.target.value)} />
              </Field>
              <Field label="Taluka" mr="तालुका">
                <input className="input" value={form.taluka} onChange={(e) => set('taluka', e.target.value)} />
              </Field>
              <Field label="Lead Source" mr="स्रोत" hint="e.g. Reference, WhatsApp, Visit">
                <input className="input" value={form.leadSource} onChange={(e) => set('leadSource', e.target.value)} />
              </Field>
              <Field label="Lead Date" mr="लीड दिनांक">
                <input className="input" type="date" value={form.leadDate} onChange={(e) => set('leadDate', e.target.value)} />
              </Field>
              <Field label="Lead Status" mr="लीड स्थिती">
                <select className="input" value={form.status} onChange={(e) => set('status', e.target.value)}>
                  {CALLER_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </Field>
              <div className="full">
                <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', cursor: 'pointer' }}>
                  <input type="checkbox" checked={!!form.consentConfirmed} onChange={(e) => set('consentConfirmed', e.target.checked)} required={!editId} />
                  <span>
                    Customer has given consent to share these details with NILAMBARI TEAM. / ग्राहकाने ही माहिती निलंबरी टीमला देण्यास संमती दिली आहे.
                  </span>
                </label>
                <small className="hint">Contact customers from your own mobile phone. Do not submit details without customer consent.</small>
              </div>
              <Field label="Follow-up Date" mr="फॉलो-अप दिनांक">
                <input className="input" type="date" value={form.followUpDate} onChange={(e) => set('followUpDate', e.target.value)} />
              </Field>
              <div className="full">
                <Field label="Notes" mr="नोंदी">
                  <textarea className="input" value={form.notes} onChange={(e) => set('notes', e.target.value)} />
                </Field>
              </div>
            </div>
            <div className="btn-row">
              <button className="btn btn-green" disabled={busy}>
                {busy ? 'Saving...' : 'Save Lead / जतन करा'}
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setShowForm(false)}>
                Cancel / रद्द करा
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// ID registrations
// ---------------------------------------------------------------------------
export function CallerIdsPage() {
  const t = useToast();
  const [leads, setLeads] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    get('/caller/id-status')
      .then((d) => setLeads(d.leads))
      .catch((e) => t.show(errMsg(e), 'err'))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>KYC &amp; ID Status / KYC व आयडी स्थिती</h1>
          <p>
            Admin processes KYC and ID applications. You can see only the status of your own leads. KYC documents are never shown to callers. / KYC व आयडी प्रक्रिया ॲडमिन करतो. तुम्हाला फक्त तुमच्या लीड्सची स्थिती दिसते.
          </p>
        </div>
      </div>
      {t.node}
      <Card title="My Leads – KYC & ID Progress / माझ्या लीड्स – KYC व आयडी प्रगती">
        {loading ? (
          <Spinner />
        ) : leads.length === 0 ? (
          <div className="empty">No leads yet. Add a lead first. / अजून लीड नाही.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Lead Status</th>
                  <th>KYC Status</th>
                  <th>ID Status</th>
                  <th>Application / ID Reference</th>
                  <th>Updated</th>
                </tr>
              </thead>
              <tbody>
                {leads.map((l) => (
                  <tr key={l.lead_id}>
                    <td>
                      <strong>{l.customer_name}</strong>
                      <div className="muted">{l.mobile}</div>
                      <div className="muted">{l.business_name || '-'} · {l.district || '-'}</div>
                    </td>
                    <td>
                      <StatusBadge status={l.status} />
                    </td>
                    <td>
                      <StatusBadge status={l.kyc_status} />
                      {l.kyc_remarks && <div className="muted">{l.kyc_remarks}</div>}
                    </td>
                    <td>
                      <StatusBadge status={l.id_status} />
                      {l.id_rejection_reason && <div className="muted">{l.id_rejection_reason}</div>}
                    </td>
                    <td>
                      {l.id_application_reference || '-'}
                      {l.id_verified_at && <div className="muted">Verified {fmtDate(l.id_verified_at)}</div>}
                    </td>
                    <td>{fmtDate(l.updated_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="hint" style={{ marginTop: 10 }}>
          ₹500 commission is created automatically only when Admin marks an ID as ID_SUCCESSFUL. / ID_SUCCESSFUL झाल्यावरच ₹500 कमिशन आपोआप जमा होते.
        </p>
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Earnings
// ---------------------------------------------------------------------------
export function CallerEarningsPage() {
  const t = useToast();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    get('/caller/commissions')
      .then(setData)
      .catch((e) => t.show(errMsg(e), 'err'))
      .finally(() => setLoading(false));
  }, []);

  const shareReceipt = async (p: any) => {
    try {
      const d = await get(`/caller/payments/${p.id}/receipt-share`);
      window.open(d.waUrl, '_blank', 'noopener');
    } catch (e) {
      t.show(errMsg(e), 'err');
    }
  };

  if (loading) return <Spinner />;
  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Commission & Payments / कमिशन व पेमेंट</h1>
          <p>₹500 commission per verified ID. Only admin can record payments.</p>
        </div>
      </div>
      {t.node}
      <div className="grid grid-stats">
        <Stat label="Total Commission" mr="एकूण कमिशन" value={data?.earned || 0} isMoney tone="gold" />
        <Stat label="Paid Commission" mr="दिलेले कमिशन" value={data?.paid || 0} isMoney tone="green" />
        <Stat label="Pending Commission" mr="बाकी कमिशन" value={data?.pending || 0} isMoney />
      </div>
      <Card title="Commission Entries / कमिशन नोंदी">
        {(data?.commissions || []).length === 0 ? (
          <div className="empty">No commission yet. It is created when the admin verifies your ID registration.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Customer</th>
                  <th>Official ID Reference</th>
                  <th className="num">Commission</th>
                </tr>
              </thead>
              <tbody>
                {data.commissions.map((c: any) => (
                  <tr key={c.id}>
                    <td>{fmtDate(c.created_at)}</td>
                    <td>{c.customer_name}</td>
                    <td>{c.official_id_reference || '-'}</td>
                    <td className="num">
                      <Money v={Number(c.amount)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Card title="Payment History / पेमेंट इतिहास">
        <PaymentsTable payments={data?.payments || []} onView={(p) => openBlobInNewTab(`/caller/payments/${p.id}/receipt`).catch((e) => t.show(errMsg(e), 'err'))} onDownload={(p) => downloadFile(`/caller/payments/${p.id}/receipt`, `${p.receipt_no}.pdf`).catch((e) => t.show(errMsg(e), 'err'))} onShare={shareReceipt} />
      </Card>
    </div>
  );
}

export function PaymentsTable({
  payments,
  onView,
  onDownload,
  onShare,
  showCaller,
}: {
  payments: any[];
  onView?: (p: any) => void;
  onDownload?: (p: any) => void;
  onShare?: (p: any) => void;
  showCaller?: boolean;
}) {
  if (!payments.length) return <div className="empty">No payments recorded yet. / अजून पेमेंट नोंद नाही.</div>;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Receipt No</th>
            <th>Date</th>
            {showCaller && <th>Caller</th>}
            <th className="num">Amount</th>
            <th>Method</th>
            <th>UTR / Reference</th>
            <th>Remarks</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {payments.map((p) => (
            <tr key={p.id}>
              <td className="mono">{p.receipt_no}</td>
              <td>{fmtDate(p.payment_date)}</td>
              {showCaller && (
                <td>
                  {p.caller_name} <div className="muted">{p.caller_login_id}</div>
                </td>
              )}
              <td className="num">
                <Money v={Number(p.amount)} />
              </td>
              <td>{p.method === 'UPI' ? 'UPI' : 'Bank Transfer'}</td>
              <td>{p.utr_reference || '-'}</td>
              <td>{p.remarks || '-'}</td>
              <td>
                <div className="btn-row">
                  {onView && (
                    <button className="btn btn-sm btn-ghost" onClick={() => onView(p)}>
                      View
                    </button>
                  )}
                  {onDownload && (
                    <button className="btn btn-sm btn-ghost" onClick={() => onDownload(p)}>
                      PDF
                    </button>
                  )}
                  {onShare && (
                    <button className="btn btn-sm btn-green" onClick={() => onShare(p)}>
                      WhatsApp
                    </button>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------
export function CallerReportsPage() {
  const t = useToast();
  const [period, setPeriod] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [date, setDate] = useState(todayIST());
  const [report, setReport] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [waUrl, setWaUrl] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setWaUrl('');
    try {
      const d = await get(`/caller/reports?period=${period}&date=${date}`);
      setReport(d.report);
    } catch (e) {
      t.show(errMsg(e), 'err');
    } finally {
      setLoading(false);
    }
  }, [period, date]);
  useEffect(() => {
    load();
  }, [load]);

  const share = async () => {
    try {
      const d = await get(`/caller/reports/share?period=${period}&date=${date}`);
      setWaUrl(d.waUrl);
      window.open(d.waUrl, '_blank', 'noopener');
    } catch (e) {
      t.show(errMsg(e), 'err');
    }
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>My Reports / माझे अहवाल</h1>
          <p>Daily, weekly and monthly performance with WhatsApp sharing.</p>
        </div>
      </div>
      {t.node}
      <Card>
        <div className="filters">
          <div className="tabs" style={{ marginBottom: 0 }}>
            {(['daily', 'weekly', 'monthly'] as const).map((p) => (
              <button key={p} className={`tab ${period === p ? 'active' : ''}`} onClick={() => setPeriod(p)}>
                {p === 'daily' ? 'Daily / दैनिक' : p === 'weekly' ? 'Weekly / साप्ताहिक' : 'Monthly / मासिक'}
              </button>
            ))}
          </div>
          <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          <button className="btn btn-green" onClick={share}>
            Share on WhatsApp / व्हॉट्सॲपवर शेअर करा
          </button>
          <button className="btn btn-ghost" onClick={() => downloadFile(`/caller/reports/export?period=${period}&date=${date}&format=pdf`, `nilambari-${period}-report.pdf`).catch((e) => t.show(errMsg(e), 'err'))}>
            Export PDF
          </button>
          <button className="btn btn-ghost" onClick={() => downloadFile(`/caller/reports/export?period=${period}&date=${date}&format=csv`, `nilambari-${period}-report.csv`).catch((e) => t.show(errMsg(e), 'err'))}>
            Export CSV
          </button>
        </div>
        {waUrl && <div className="note note-green">WhatsApp share opened. Report text is also available there. / व्हॉट्सॲप शेअर उघडले.</div>}
        {loading || !report ? (
          <Spinner />
        ) : (
          <>
            <p className="muted">
              Period: {fmtDate(report.from)} to {fmtDate(report.to)}
            </p>
            <div className="grid grid-stats">
              <Stat label="Total Calls" mr="एकूण कॉल्स" value={report.totalCalls} />
              <Stat label="Answered Calls" mr="उत्तर दिलेले" value={report.answeredCalls} tone="green" />
              <Stat label="New Leads" mr="नवीन लीड्स" value={report.newLeads} />
              <Stat label="Interested" mr="इंटरेस्टेड" value={report.interestedCustomers} />
              <Stat label="Follow-ups" mr="फॉलो-अप" value={report.followUps} />
              <Stat label="Successful IDs" mr="यशस्वी आयडी" value={report.successfulIds} tone="green" />
              <Stat label="Commission Earned" mr="कमिशन" value={report.commissionEarnedInPeriod} isMoney tone="gold" />
              <Stat label="Commission Paid" mr="दिलेले" value={report.commissionPaidInPeriod} isMoney tone="green" />
              <Stat label="Pending Commission" mr="बाकी" value={report.pendingCommission} isMoney />
            </div>
          </>
        )}
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Profile
// ---------------------------------------------------------------------------
export function CallerProfilePage() {
  const { user, refresh } = useAuth();
  const t = useToast();
  const [form, setForm] = useState<any>({});
  const [photoUrl, setPhotoUrl] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [pw, setPw] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });

  useEffect(() => {
    get('/caller/profile')
      .then((d) => setForm(d.user))
      .catch((e) => t.show(errMsg(e), 'err'));
    apiGet('/caller/profile')
      .then(() => {
        // photo is optional; fetch as blob only when user has one
        if (user?.hasPhoto) {
          fetch('/api/caller/profile/photo', { credentials: 'include' })
            .then((r) => (r.ok ? r.blob() : null))
            .then((b) => b && setPhotoUrl(URL.createObjectURL(b)))
            .catch(() => undefined);
        }
      })
      .catch(() => undefined);
  }, []);

  const set = (k: string, v: any) => setForm((f: any) => ({ ...f, [k]: v }));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    t.clear();
    setBusy(true);
    try {
      const d = await put('/caller/profile', {
        fullName: form.fullName,
        whatsapp: form.whatsapp,
        email: form.email,
        district: form.district,
        taluka: form.taluka,
        village: form.village,
        address: form.address,
        preferredLanguage: form.preferredLanguage,
      });
      setForm(d.user);
      refresh();
      t.show('Profile saved / माहिती जतन झाली');
    } catch (e) {
      t.show(errMsg(e), 'err');
    } finally {
      setBusy(false);
    }
  };

  const onPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    t.clear();
    try {
      const d = await uploadPhoto('/caller/profile/photo', file);
      setPhotoUrl(URL.createObjectURL(file));
      void d;
      refresh();
      t.show('Photo updated / फोटो अपडेट झाला');
    } catch (e) {
      t.show(errMsg(e), 'err');
    }
  };

  const changePw = async (e: React.FormEvent) => {
    e.preventDefault();
    t.clear();
    try {
      await post('/caller/profile/change-password', pw);
      t.show('Password changed. Please log in again.', 'ok');
      setTimeout(() => window.location.assign('/login'), 1200);
    } catch (e) {
      t.show(errMsg(e), 'err');
    }
  };

  if (!form.id) return <Spinner />;
  return (
    <div>
      <div className="page-head">
        <div>
          <h1>My Profile / माझी माहिती</h1>
          <p>
            {form.loginId} · Status: <StatusBadge status={form.status} />
          </p>
        </div>
      </div>
      {t.node}
      <Card title="Personal Information / वैयक्तिक माहिती">
        <form onSubmit={save}>
          <div style={{ display: 'flex', gap: 14, alignItems: 'center', marginBottom: 12, flexWrap: 'wrap' }}>
            {photoUrl ? <img src={photoUrl} alt="Profile" className="photo" /> : <div className="photo" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800 }}>{String(form.fullName || '?').slice(0, 1)}</div>}
            <div>
              <label className="btn btn-ghost btn-sm">
                Upload Photo / फोटो बदला
                <input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={onPhoto} />
              </label>
              <div className="hint">JPEG/PNG/WebP, max 2 MB</div>
            </div>
          </div>
          <div className="form-grid">
            <Field label="Full Name" mr="पूर्ण नाव">
              <input className="input" value={form.fullName || ''} onChange={(e) => set('fullName', e.target.value)} required />
            </Field>
            <Field label="Mobile (Login)" mr="मोबाईल (लॉगिन)" hint="Mobile number cannot be changed here. Contact admin.">
              <input className="input" value={form.mobile || ''} disabled />
            </Field>
            <Field label="WhatsApp Number" mr="व्हॉट्सॲप">
              <input className="input" value={form.whatsapp || ''} onChange={(e) => set('whatsapp', e.target.value)} />
            </Field>
            <Field label="Email" mr="ईमेल">
              <input className="input" value={form.email || ''} onChange={(e) => set('email', e.target.value)} />
            </Field>
            <Field label="District" mr="जिल्हा">
              <input className="input" value={form.district || ''} onChange={(e) => set('district', e.target.value)} />
            </Field>
            <Field label="Taluka" mr="तालुका">
              <input className="input" value={form.taluka || ''} onChange={(e) => set('taluka', e.target.value)} />
            </Field>
            <Field label="Village / City" mr="गाव / शहर">
              <input className="input" value={form.village || ''} onChange={(e) => set('village', e.target.value)} />
            </Field>
            <Field label="Preferred Language" mr="पसंतीची भाषा">
              <select className="input" value={form.preferredLanguage || 'mr'} onChange={(e) => set('preferredLanguage', e.target.value)}>
                <option value="mr">मराठी</option>
                <option value="en">English</option>
              </select>
            </Field>
            <div className="full">
              <Field label="Full Address" mr="पूर्ण पत्ता">
                <textarea className="input" value={form.address || ''} onChange={(e) => set('address', e.target.value)} />
              </Field>
            </div>
          </div>
          <button className="btn btn-green" disabled={busy}>
            {busy ? 'Saving...' : 'Save Profile / जतन करा'}
          </button>
        </form>
      </Card>
      <Card title="Change Password / पासवर्ड बदला">
        <form onSubmit={changePw}>
          <div className="form-grid">
            <Field label="Current Password" mr="सध्याचा पासवर्ड">
              <input className="input" type="password" value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} required />
            </Field>
            <Field label="New Password" mr="नवीन पासवर्ड">
              <input className="input" type="password" value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} required />
            </Field>
            <Field label="Confirm New Password" mr="नवीन पासवर्ड पुन्हा">
              <input className="input" type="password" value={pw.confirmPassword} onChange={(e) => setPw({ ...pw, confirmPassword: e.target.value })} required />
            </Field>
          </div>
          <button className="btn btn-primary">Change Password / पासवर्ड बदला</button>
        </form>
      </Card>
    </div>
  );
}

// Helper used by tests / other modules.
export async function fetchCallerDashboard() {
  return get('/caller/dashboard');
}
