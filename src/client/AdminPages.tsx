import React, { useCallback, useEffect, useState } from 'react';
import { del, downloadFile, get, openBlobInNewTab, post, put, uploadDocument } from './api';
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
  useAuth,
  useToast,
  type NavItem,
} from './ui';
import { PaymentsTable } from './CallerPages';

export const todayStr = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

const ALL_LEAD_STATUSES = [
  'NEW_LEAD', 'CONTACTED', 'INTERESTED', 'FOLLOW_UP', 'HANDED_TO_ADMIN',
  'KYC_IN_PROGRESS', 'KYC_COMPLETED', 'ID_APPLICATION_SUBMITTED', 'ID_SUCCESSFUL', 'ID_REJECTED', 'NOT_INTERESTED',
];
const DIRECT_LEAD_STATUSES = ['NEW_LEAD', 'CONTACTED', 'INTERESTED', 'FOLLOW_UP', 'HANDED_TO_ADMIN', 'NOT_INTERESTED'];

export const ADMIN_NAV: NavItem[] = [
  { to: '/admin', en: 'Dashboard', mr: 'डॅशबोर्ड' },
  { to: '/admin/callers', en: 'Callers', mr: 'कॉलर्स' },
  { to: '/admin/leads', en: 'All Leads', mr: 'सर्व लीड्स' },
  { to: '/admin/ids', en: 'KYC & ID Processing', mr: 'KYC व आयडी प्रक्रिया' },
  { to: '/admin/payments', en: 'Payments & Commission', mr: 'पेमेंट व कमिशन' },
  { to: '/admin/reports', en: 'Reports', mr: 'अहवाल' },
  { to: '/admin/audit', en: 'Audit Log', mr: 'ऑडिट लॉग' },
  { to: '/admin/messages', en: 'SMS / WhatsApp Log', mr: 'संदेश लॉग' },
];

export const OWNER_NAV: NavItem[] = [
  { to: '/owner', en: 'Business Dashboard', mr: 'व्यवसाय डॅशबोर्ड' },
  ...ADMIN_NAV.slice(1),
  { to: '/owner/admins', en: 'Admin Accounts', mr: 'ॲडमिन खाती' },
  { to: '/owner/settings', en: 'Settings', mr: 'सेटिंग्ज' },
  { to: '/owner/backup', en: 'Backup & Export', mr: 'बॅकअप व निर्यात' },
];

export function AdminShell({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  return <Shell nav={user?.role === 'OWNER' ? OWNER_NAV : ADMIN_NAV}>{children}</Shell>;
}

function Stat({ label, mr, value, tone, isMoney }: { label: string; mr?: string; value: any; tone?: string; isMoney?: boolean }) {
  return (
    <div className={`stat ${tone || ''}`}>
      <div className="stat-label">
        {label} {mr && <span lang="mr">· {mr}</span>}
      </div>
      <div className="stat-value">{isMoney ? <Money v={Number(value)} /> : value}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Admin / Owner dashboard
// ---------------------------------------------------------------------------
export function AdminDashboard() {
  const { user } = useAuth();
  const t = useToast();
  const [data, setData] = useState<any>(null);
  const [notifs, setNotifs] = useState<any[]>([]);

  const load = useCallback(async () => {
    try {
      const [d, n] = await Promise.all([
        get(user?.role === 'OWNER' ? '/owner/dashboard' : '/admin/dashboard'),
        get('/admin/notifications'),
      ]);
      setData(d);
      setNotifs(n.notifications);
    } catch (e) {
      t.show(errMsg(e), 'err');
    }
  }, [user?.role]);
  useEffect(() => {
    load();
  }, [load]);

  const markRead = async (id?: number) => {
    await post('/admin/notifications/read', id ? { id } : {});
    await load();
  };

  if (!data) return <Spinner />;
  const isOwner = user?.role === 'OWNER';
  return (
    <div>
      <div className="page-head">
        <div>
          <h1>{isOwner ? 'Business Dashboard / व्यवसाय डॅशबोर्ड' : 'Admin Dashboard / ॲडमिन डॅशबोर्ड'}</h1>
          <p>NILAMBARI TEAM · Religare DigiPay · {todayStr()}</p>
        </div>
      </div>
      {t.node}
      {isOwner ? (
        <div className="grid grid-stats">
          <Stat label="Total Callers" mr="एकूण कॉलर्स" value={data.callers.total} />
          <Stat label="Active Callers" mr="सक्रिय" value={data.callers.active} tone="green" />
          <Stat label="Pending Approval" mr="प्रलंबित" value={data.callers.pending} tone="gold" />
          <Stat label="Blocked" mr="ब्लॉक" value={data.callers.blocked} tone="red" />
          <Stat label="Verified IDs" mr="यशस्वी आयडी" value={data.verifiedIds} tone="green" />
          <Stat label="Total Sales" mr="एकूण विक्री" value={data.revenue} isMoney tone="gold" />
          <Stat label="NILAMBARI TEAM Allocation" mr="टीम हिस्सा" value={data.teamAllocation} isMoney />
          <Stat label="Admin Allocation" mr="ॲडमिन हिस्सा" value={data.adminAllocation} isMoney />
          <Stat label="Caller Commission" mr="कॉलर कमिशन" value={data.callerCommission} isMoney />
          <Stat label="Commission Paid" mr="दिलेले" value={data.callerCommissionPaid} isMoney tone="green" />
          <Stat label="Commission Pending" mr="बाकी" value={data.callerCommissionPending} isMoney tone="red" />
          <Stat label="Total Leads" mr="एकूण लीड्स" value={data.totalLeads} />
        </div>
      ) : (
        <>
          <h2 className="section-title">KYC &amp; ID Workflow / KYC व आयडी प्रक्रिया</h2>
          <div className="grid grid-stats">
            <Stat label="New Leads Received" mr="नवीन लीड्स" value={data.workflow?.newLeads ?? 0} />
            <Stat label="Assigned for Processing" mr="प्रक्रियेत" value={data.workflow?.assignedForProcessing ?? 0} tone="gold" />
            <Stat label="Interested Customers" mr="इंटरेस्टेड ग्राहक" value={data.workflow?.interestedCustomers ?? 0} />
            <Stat label="KYC Pending" mr="KYC प्रलंबित" value={data.workflow?.kycPending ?? 0} tone="gold" />
            <Stat label="Documents Pending" mr="कागदपत्रे प्रलंबित" value={data.workflow?.documentsPending ?? 0} tone="gold" />
            <Stat label="KYC Completed" mr="KYC पूर्ण" value={data.workflow?.kycCompleted ?? 0} tone="green" />
            <Stat label="ID Applications Submitted" mr="आयडी अर्ज पाठवले" value={data.workflow?.applicationsSubmitted ?? 0} />
            <Stat label="Successful IDs" mr="यशस्वी आयडी" value={data.workflow?.successfulIds ?? 0} tone="green" />
            <Stat label="Rejected IDs" mr="नाकारलेले आयडी" value={data.workflow?.rejectedIds ?? 0} tone="red" />
          </div>
          <h2 className="section-title">Callers &amp; Accounts / कॉलर व खाती</h2>
          <div className="grid grid-stats">
            <Stat label="Pending Approvals" mr="प्रलंबित मंजुरी" value={data.callers.pending} tone="gold" />
            <Stat label="Active Callers" mr="सक्रिय कॉलर्स" value={data.callers.active} tone="green" />
            <Stat label="Blocked Callers" mr="ब्लॉक कॉलर्स" value={data.callers.blocked} tone="red" />
            <Stat label="Total Leads" mr="एकूण लीड्स" value={data.leads.total} />
            <Stat label="Today's Leads" mr="आजच्या लीड्स" value={data.leads.today} />
            <Stat label="Today's Calls" mr="आजचे कॉल्स" value={data.todayCalls} />
            <Stat label="Total Sales" mr="एकूण विक्री" value={data.totalRevenue} isMoney />
            <Stat label="Caller Commission" mr="कॉलर कमिशन" value={data.callerCommission} isMoney />
            <Stat label="Commission Paid" mr="दिलेले" value={data.paidCommission} isMoney tone="green" />
            <Stat label="Commission Pending" mr="बाकी" value={data.pendingCommission} isMoney tone="red" />
          </div>
          <Card title="Caller-wise Successful IDs &amp; Commission / कॉलरनिहाय यशस्वी आयडी व कमिशन">
            {(data.callerWise || []).length === 0 ? (
              <div className="empty">No successful IDs yet.</div>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Caller ID</th>
                      <th>Caller</th>
                      <th className="num">Successful IDs</th>
                      <th className="num">Commission Earned (₹500 each)</th>
                      <th className="num">Commission Paid</th>
                      <th className="num">Pending</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.callerWise.map((c: any) => (
                      <tr key={c.callerId}>
                        <td className="mono">{c.callerId}</td>
                        <td>{c.name}</td>
                        <td className="num">{c.successfulIds}</td>
                        <td className="num"><Money v={c.commissionEarned} /></td>
                        <td className="num"><Money v={c.commissionPaid} /></td>
                        <td className="num"><Money v={c.pendingCommission} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
      <Card
        title="Notifications / सूचना"
        actions={
          notifs.some((n) => !n.read_at) ? (
            <button className="btn btn-sm btn-ghost" onClick={() => markRead()}>
              Mark all read
            </button>
          ) : undefined
        }
      >
        {notifs.length === 0 ? (
          <div className="empty">No notifications yet. / अजून सूचना नाहीत.</div>
        ) : (
          <div className="list">
            {notifs.map((n) => (
              <div className="list-row" key={n.id} style={{ background: n.read_at ? '#fff' : '#fff8e0' }}>
                <div>
                  <div className="strong">{n.message}</div>
                  <div className="meta muted">
                    {fmtDateTime(n.created_at)} · {n.type}
                  </div>
                </div>
                <div className="btn-row">
                  {!n.read_at && (
                    <button className="btn btn-sm btn-ghost" onClick={() => markRead(n.id)}>
                      Mark read
                    </button>
                  )}
                  {n.entity_type === 'user' && n.type === 'NEW_REGISTRATION' && (
                    <a className="btn btn-sm btn-green" href="/admin/callers?status=PENDING">
                      Review
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Callers management
// ---------------------------------------------------------------------------
function mobileVerificationLabel(status?: string, verified?: boolean) {
  if (verified || status === 'VERIFIED') return 'Verified';
  if (status === 'PENDING_OTP') return 'Pending OTP verification';
  return 'Pending manual verification';
}

export function AdminCallersPage() {
  const t = useToast();
  const { user: currentUser } = useAuth();
  const [callers, setCallers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [detail, setDetail] = useState<any>(null);
  const [modal, setModal] = useState<{ kind: 'approve' | 'reject' | 'block' | 'reset' | 'unblock' | 'correction' | 'verifyMobile'; caller: any } | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [devLink, setDevLink] = useState('');
  const [detailTab, setDetailTab] = useState('info');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (status) qs.set('status', status);
      if (q) qs.set('q', q);
      const d = await get(`/admin/callers?${qs.toString()}`);
      setCallers(d.callers);
    } catch (e) {
      t.show(errMsg(e), 'err');
    } finally {
      setLoading(false);
    }
  }, [status, q]);

  useEffect(() => {
    const id = setTimeout(load, 250);
    return () => clearTimeout(id);
  }, [load]);

  const openDetail = async (c: any) => {
    try {
      const d = await get(`/admin/callers/${c.id}`);
      setDetail(d);
      setDetailTab('info');
    } catch (e) {
      t.show(errMsg(e), 'err');
    }
  };

  const act = async () => {
    if (!modal) return;
    t.clear();
    setBusy(true);
    try {
      let d: any = { ok: true };
      if (modal.kind === 'verifyMobile') d = await post(`/admin/callers/${modal.caller.id}/verify-mobile`);
      if (modal.kind === 'approve') {
        if (!modal.caller.mobileVerified) {
          try {
            await post(`/admin/callers/${modal.caller.id}/verify-mobile`);
          } catch (e: any) {
            if (e?.code !== 'ALREADY_VERIFIED') throw e;
          }
        }
        d = await post(`/admin/callers/${modal.caller.id}/approve`);
      }
      if (modal.kind === 'reject') d = await post(`/admin/callers/${modal.caller.id}/reject`, { reason });
      if (modal.kind === 'block') d = await post(`/admin/callers/${modal.caller.id}/block`, { reason });
      if (modal.kind === 'unblock') d = await post(`/admin/callers/${modal.caller.id}/unblock`);
      if (modal.kind === 'reset') d = await post(`/admin/callers/${modal.caller.id}/reset-password-link`);
      if (modal.kind === 'correction') d = await post(`/admin/callers/${modal.caller.id}/request-correction`, { note: reason });
      const dev = d.devSetupUrl || d.devCorrectionUrl || '';
      setDevLink(dev);
      const labels: Record<string, string> = {
        approve: 'Caller approved.',
        verifyMobile: 'Mobile number marked verified.',
        reject: 'Caller rejected.',
        block: 'Caller blocked and all sessions revoked.',
        unblock: 'Caller unblocked.',
        reset: 'New password setup link generated.',
        correction: 'Correction requested from caller.',
      };
      t.show(`${labels[modal.kind]}${d.smsStatus ? ` SMS: ${d.smsStatus}.` : ''}`);
      setModal(null);
      if (dev && ['approve', 'reset', 'correction'].includes(modal.kind)) setDetail(null);
      setReason('');
      await load();
      if (detail) await openDetail(modal.caller);
    } catch (e) {
      t.show(errMsg(e), 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Callers / कॉलर्स</h1>
          <p>Verify registrations, approve or reject, block or unblock accounts. Caller records are never deleted.</p>
        </div>
      </div>
      {t.node}
      {devLink && (
        <div className="dev-box">
          <strong>Development mode (SMS not configured):</strong> share this secure password setup link with the caller:
          <br />
          <span className="mono">{devLink}</span>{' '}
          <button className="btn btn-sm btn-ghost" onClick={() => navigator.clipboard?.writeText(devLink)}>
            Copy
          </button>
        </div>
      )}
      <Card>
        <div className="filters">
          <input className="input grow" placeholder="Search name, Caller ID, mobile, district" value={q} onChange={(e) => setQ(e.target.value)} />
          <select className="input" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            {['PENDING', 'CORRECTION_REQUIRED', 'ACTIVE', 'BLOCKED', 'REJECTED', 'SUSPENDED'].map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
        {loading ? (
          <Spinner />
        ) : callers.length === 0 ? (
          <div className="empty">No callers found.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Caller</th>
                  <th>Mobile</th>
                  <th>District</th>
                  <th>Status</th>
                  <th className="num">Leads</th>
                  <th className="num">IDs</th>
                  <th className="num">Earned</th>
                  <th className="num">Paid</th>
                  <th className="num">Pending</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {callers.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <button className="btn btn-sm btn-ghost" onClick={() => openDetail(c)}>
                        <strong>{c.loginId}</strong>
                      </button>
                      <div>{c.fullName}</div>
                      <div className="muted mono">{c.applicationNo || '-'}</div>
                      <div className="muted">Joined {fmtDate(c.createdAt)}</div>
                    </td>
                    <td>
                      {c.mobile}
                      <div className="muted">{mobileVerificationLabel(c.mobileVerificationStatus, c.mobileVerified)}</div>
                    </td>
                    <td>{c.district || '-'}</td>
                    <td>
                      <StatusBadge status={c.status} />
                      {c.blockedReason && <div className="muted">{c.blockedReason}</div>}
                    </td>
                    <td className="num">{c.leadsCount}</td>
                    <td className="num">{c.verifiedIds}</td>
                    <td className="num">
                      <Money v={c.totalCommission} />
                    </td>
                    <td className="num">
                      <Money v={c.paidCommission} />
                    </td>
                    <td className="num">
                      <Money v={c.pendingCommission} />
                    </td>
                    <td>
                      <div className="btn-row">
                        {c.status === 'PENDING' && (
                          <>
                            <button className="btn btn-sm btn-ghost" onClick={() => openDetail(c)}>
                              Review
                            </button>
                          </>
                        )}
                        {['BLOCKED', 'SUSPENDED'].includes(c.status) ? (
                          <button className="btn btn-sm btn-green" onClick={() => { setReason(''); setModal({ kind: 'unblock', caller: c }); }}>
                            Unblock
                          </button>
                        ) : (
                          c.status !== 'REJECTED' && (
                            <button className="btn btn-sm btn-danger" onClick={() => { setReason(''); setModal({ kind: 'block', caller: c }); }}>
                              Block
                            </button>
                          )
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {detail && (
        <Modal title={`${detail.caller.loginId} · ${detail.caller.fullName}`} onClose={() => setDetail(null)}>
          <div className="tabs">
            {[
              ['info', 'Profile'],
              ['stats', 'Performance'],
              ['ids', 'IDs'],
              ['pay', 'Payments'],
              ['audit', 'Audit'],
            ].map(([k, l]) => (
              <button key={k} className={`tab ${detailTab === k ? 'active' : ''}`} onClick={() => setDetailTab(k)}>
                {l}
              </button>
            ))}
          </div>
          {detailTab === 'info' && (
            <>
              <div className="btn-row" style={{ marginBottom: 12 }}>
                {['ADMIN', 'OWNER'].includes(currentUser?.role || '') && !detail.caller.mobileVerified && ['PENDING', 'CORRECTION_REQUIRED'].includes(detail.caller.status) && (
                  <button className="btn btn-green btn-sm" onClick={() => { setReason(''); setModal({ kind: 'verifyMobile', caller: detail.caller }); }}>
                    Mark Mobile Verified
                  </button>
                )}
                {['PENDING', 'CORRECTION_REQUIRED'].includes(detail.caller.status) && (
                  <>
                    <button className="btn btn-green btn-sm" onClick={() => { setReason(''); setModal({ kind: 'approve', caller: detail.caller }); }}>
                      Approve
                    </button>
                    <button className="btn btn-danger btn-sm" onClick={() => { setReason(''); setModal({ kind: 'reject', caller: detail.caller }); }}>
                      Reject
                    </button>
                    <button className="btn btn-ghost btn-sm" onClick={() => { setReason(''); setModal({ kind: 'correction', caller: detail.caller }); }}>
                      Request Correction
                    </button>
                  </>
                )}
                {['BLOCKED', 'SUSPENDED'].includes(detail.caller.status) ? (
                  <button className="btn btn-green btn-sm" onClick={() => { setReason(''); setModal({ kind: 'unblock', caller: detail.caller }); }}>
                    Unblock
                  </button>
                ) : (
                  detail.caller.status !== 'REJECTED' && (
                    <button className="btn btn-danger btn-sm" onClick={() => { setReason(''); setModal({ kind: 'block', caller: detail.caller }); }}>
                      Block Account
                    </button>
                  )
                )}
                {detail.caller.status === 'ACTIVE' && (
                  <button className="btn btn-ghost btn-sm" onClick={() => { setReason(''); setModal({ kind: 'reset', caller: detail.caller }); }}>
                    Reset Password Link
                  </button>
                )}
                {detail.caller.hasPhoto && (
                  <button
                    className="btn btn-ghost btn-sm"
                    onClick={() => downloadFile(`/admin/callers/${detail.caller.id}/photo`, `${detail.caller.loginId}-photo.jpg`).catch((e) => t.show(errMsg(e), 'err'))}
                  >
                    Photo
                  </button>
                )}
              </div>
              <dl className="kv">
                <dt>Application Number</dt>
                <dd className="mono">{detail.caller.applicationNo || '-'}</dd>
                <dt>Caller Reference ID</dt>
                <dd className="mono">{detail.caller.loginId}</dd>
                <dt>Status</dt>
                <dd>
                  <StatusBadge status={detail.caller.status} />
                </dd>
                <dt>Full Name</dt>
                <dd>{detail.caller.fullName}</dd>
                <dt>Mobile / WhatsApp</dt>
                <dd>
                  {detail.caller.mobile} / {detail.caller.whatsapp || '-'}{' '}
                  {detail.caller.mobileVerified ? '✓' : '✗'} {mobileVerificationLabel(detail.caller.mobileVerificationStatus, detail.caller.mobileVerified)}
                </dd>
                <dt>Email</dt>
                <dd>{detail.caller.email || '-'}</dd>
                <dt>District / Taluka</dt>
                <dd>
                  {detail.caller.district || '-'} / {detail.caller.taluka || '-'}
                </dd>
                <dt>Village / City</dt>
                <dd>{detail.caller.village || '-'}</dd>
                <dt>Address</dt>
                <dd>{detail.caller.address || '-'}</dd>
                <dt>Language</dt>
                <dd>{detail.caller.preferredLanguage}</dd>
                <dt>Registered On</dt>
                <dd>{fmtDateTime(detail.caller.createdAt)}</dd>
                <dt>Approved On</dt>
                <dd>{fmtDateTime(detail.caller.approvedAt)}</dd>
                <dt>Last Login</dt>
                <dd>{fmtDateTime(detail.caller.lastLoginAt)}</dd>
                {detail.caller.blockedReason && (
                  <>
                    <dt>Block Reason</dt>
                    <dd>{detail.caller.blockedReason}</dd>
                    <dt>Blocked On</dt>
                    <dd>{fmtDateTime(detail.caller.blockedAt)}</dd>
                  </>
                )}
                {detail.caller.correctionNote && (
                  <>
                    <dt>Correction Requested</dt>
                    <dd>{detail.caller.correctionNote}</dd>
                    <dt>Correction Requested On</dt>
                    <dd>{fmtDateTime(detail.caller.correctionRequestedAt)}</dd>
                  </>
                )}
                {detail.caller.rejectedReason && (
                  <>
                    <dt>Rejection Reason</dt>
                    <dd>{detail.caller.rejectedReason}</dd>
                  </>
                )}
              </dl>
            </>
          )}
          {detailTab === 'stats' && (
            <div className="grid grid-stats">
              <Stat label="Leads" value={detail.caller.leadsCount} />
              <Stat label="Verified IDs" value={detail.caller.verifiedIds} />
              <Stat label="Total Commission" value={detail.caller.totalCommission} isMoney />
              <Stat label="Paid" value={detail.caller.paidCommission} isMoney />
              <Stat label="Pending" value={detail.caller.pendingCommission} isMoney />
            </div>
          )}
          {detailTab === 'ids' && (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Customer</th>
                    <th>Date</th>
                    <th>Status</th>
                    <th>Reference</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.registrations.map((r: any) => (
                    <tr key={r.id}>
                      <td>{r.customer_name}</td>
                      <td>{fmtDate(r.application_date)}</td>
                      <td>
                        <StatusBadge status={r.status} />
                      </td>
                      <td>{r.official_id_reference || '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {detailTab === 'pay' && (
            <>
              <PaymentsTable
                payments={detail.payments}
                onView={(p) => openBlobInNewTab(`/admin/payments/${p.id}/receipt`).catch((e) => t.show(errMsg(e), 'err'))}
                onDownload={(p) => downloadFile(`/admin/payments/${p.id}/receipt`, `${p.receipt_no}.pdf`).catch((e) => t.show(errMsg(e), 'err'))}
              />
              <h3 style={{ marginTop: 12 }}>Commission Entries</h3>
              {detail.commissions.map((c: any) => (
                <div className="list-row" key={c.id}>
                  <span>
                    {c.customer_name} · {c.official_id_reference}
                  </span>
                  <span>
                    <Money v={Number(c.amount)} />
                  </span>
                </div>
              ))}
            </>
          )}
          {detailTab === 'audit' && (
            <div className="list">
              {detail.auditLogs.map((a: any) => (
                <div className="list-row" key={a.id}>
                  <span>{a.action}</span>
                  <span className="meta muted">{fmtDateTime(a.created_at)}</span>
                </div>
              ))}
            </div>
          )}
        </Modal>
      )}

      {modal && (
        <Modal
          title={
            modal.kind === 'verifyMobile'
              ? 'Verify Mobile Number / मोबाईल पडताळणी'
              : modal.kind === 'approve'
              ? 'Approve Caller / मंजुरी द्या'
              : modal.kind === 'reject'
                ? 'Reject Caller / नाकारा'
                : modal.kind === 'block'
                  ? 'Block Caller / ब्लॉक करा'
                  : modal.kind === 'unblock'
                    ? 'Unblock Caller / अनब्लॉक करा'
                    : modal.kind === 'correction'
                      ? 'Request Correction / दुरुस्ती मागा'
                      : 'Reset Password Link'
          }
          onClose={() => setModal(null)}
        >
          <p className="muted">
            {modal.caller.loginId} · {modal.caller.fullName}
          </p>
          {modal.kind === 'verifyMobile' && (
            <div className="note note-gold">
              Confirm that you checked the caller's mobile number. This marks the mobile number as verified. Approval is a separate step.
            </div>
          )}
          {modal.kind === 'approve' && (
            <div className="note note-green">
              The caller will become ACTIVE. An SMS with the Login ID and secure password setup link will be sent (when SMS provider is configured).
              {!modal.caller.mobileVerified && (
                <>
                  <br />
                  <strong>Mobile verification is pending. Click "Verify Mobile &amp; Approve" to mark the mobile number verified and approve in one step.</strong>
                </>
              )}
            </div>
          )}
          {modal.kind === 'block' && (
            <>
              <div className="note note-red">Blocking immediately revokes all active sessions. All leads, reports, commission and payment records are preserved.</div>
              <Field label="Block Reason" mr="ब्लॉक कारण">
                <select className="input" onChange={(e) => setReason(e.target.value)} value={setReasonOptions.includes(reason) ? reason : ''}>
                  <option value="">Select a common reason</option>
                  {setReasonOptions.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Reason details" mr="कारण तपशील">
                <textarea className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Enter or edit the exact block reason" />
              </Field>
            </>
          )}
          {(modal.kind === 'reject' || modal.kind === 'reset') && modal.kind === 'reject' && (
            <Field label="Rejection Reason" mr="नाकारण्याचे कारण">
              <textarea className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
            </Field>
          )}
          {modal.kind === 'reset' && <div className="note">The caller must set a new password using the new link. Current sessions are revoked.</div>}
          {modal.kind === 'correction' && (
            <>
              <div className="note note-gold">
                Status becomes CORRECTION_REQUIRED. The caller gets a secure correction link, edits the details and resubmits for approval.
              </div>
              <Field label="Correction Note (required)" mr="दुरुस्ती सूचना">
                <textarea className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Full address is incomplete. Add taluka and village." />
              </Field>
            </>
          )}
          {devLink && modal.kind === 'reset' && <div className="dev-box mono">{devLink}</div>}
          <div className="btn-row">
            <button className="btn btn-green" onClick={act} disabled={busy || ((modal.kind === 'block' || modal.kind === 'reject' || modal.kind === 'correction') && reason.trim().length < 2)}>
              {busy ? 'Please wait...' : modal.kind === 'approve' && !modal.caller.mobileVerified ? 'Verify Mobile & Approve' : 'Confirm'}
            </button>
            <button className="btn btn-ghost" onClick={() => { setModal(null); setDevLink(''); }}>
              Close
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

const setReasonOptions = [
  'Incorrect work',
  'Fake leads',
  'Duplicate leads',
  'Fraudulent activity',
  'Misbehavior',
  'Violation of company rules',
  'Unauthorized activity',
  'Other',
];

// ---------------------------------------------------------------------------
// Admin leads
// ---------------------------------------------------------------------------
export function AdminLeadsPage() {
  const t = useToast();
  const [leads, setLeads] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [edit, setEdit] = useState<any>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (q) qs.set('q', q);
      if (status) qs.set('status', status);
      const d = await get(`/admin/leads?${qs.toString()}`);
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

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    t.clear();
    try {
      await put(`/admin/leads/${edit.id}`, {
        status: edit.status,
        followUpDate: edit.followUpDate || null,
        notes: edit.notes,
        customerName: edit.customerName,
        businessName: edit.businessName,
        district: edit.district,
      });
      t.show('Lead updated');
      setEdit(null);
      await load();
    } catch (e) {
      t.show(errMsg(e), 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>All Leads / सर्व लीड्स</h1>
          <p>Review leads and hand them to the KYC &amp; ID Processing workflow. KYC and ID statuses are changed only by Admin through the workflow.</p>
        </div>
      </div>
      {t.node}
      <Card>
        <div className="filters">
          <input className="input grow" placeholder="Search customer, mobile, business, caller" value={q} onChange={(e) => setQ(e.target.value)} />
          <select className="input" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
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
          <div className="empty">No leads found.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Mobile</th>
                  <th>Business / District</th>
                  <th>Caller</th>
                  <th>Status</th>
                  <th>Lead Date</th>
                  <th>Follow-up</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {leads.map((l) => (
                  <tr key={l.id}>
                    <td>
                      <strong>{l.customer_name}</strong>
                      <div className="muted">{l.lead_source || '-'}</div>
                    </td>
                    <td>{l.mobile}</td>
                    <td>
                      {l.business_name || '-'}
                      <div className="muted">{l.district || '-'}</div>
                    </td>
                    <td>
                      {l.caller_name}
                      <div className="muted mono">{l.caller_login_id}</div>
                    </td>
                    <td>
                      <StatusBadge status={l.status} />
                    </td>
                    <td>{fmtDate(l.lead_date)}</td>
                    <td>{l.follow_up_date ? fmtDate(l.follow_up_date) : '-'}</td>
                    <td>
                      <button
                        className="btn btn-sm btn-ghost"
                        onClick={() =>
                          setEdit({
                            id: l.id,
                            status: l.status,
                            followUpDate: toInputDate(l.follow_up_date),
                            notes: l.notes || '',
                            customerName: l.customer_name,
                            businessName: l.business_name || '',
                            district: l.district || '',
                          })
                        }
                      >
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
      {edit && (
        <Modal title="Edit Lead" onClose={() => setEdit(null)}>
          <form onSubmit={save}>
            <div className="form-grid">
              <Field label="Customer Name">
                <input className="input" value={edit.customerName} onChange={(e) => setEdit({ ...edit, customerName: e.target.value })} />
              </Field>
              <Field label="Business Name">
                <input className="input" value={edit.businessName} onChange={(e) => setEdit({ ...edit, businessName: e.target.value })} />
              </Field>
              <Field label="District">
                <input className="input" value={edit.district} onChange={(e) => setEdit({ ...edit, district: e.target.value })} />
              </Field>
              <Field label="Status">
                <select className="input" value={edit.status} onChange={(e) => setEdit({ ...edit, status: e.target.value })}>
                  {ALL_LEAD_STATUSES.map((s) => (
                    <option key={s} value={s} disabled={s !== edit.status && !DIRECT_LEAD_STATUSES.includes(s)}>
                      {s}
                    </option>
                  ))}
                </select>
                <small className="hint">KYC, ID application and ID statuses are changed in KYC &amp; ID Processing.</small>
              </Field>
              <Field label="Follow-up Date">
                <input className="input" type="date" value={edit.followUpDate} onChange={(e) => setEdit({ ...edit, followUpDate: e.target.value })} />
              </Field>
              <div className="full">
                <Field label="Notes">
                  <textarea className="input" value={edit.notes} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} />
                </Field>
              </div>
            </div>
            <div className="btn-row">
              <button className="btn btn-green" disabled={busy}>
                Save
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setEdit(null)}>
                Cancel
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// ID verification
// ---------------------------------------------------------------------------
const KYC_STATUS_OPTIONS = ['NOT_STARTED', 'DOCUMENTS_PENDING', 'KYC_IN_PROGRESS', 'KYC_SUBMITTED', 'KYC_VERIFIED', 'KYC_REJECTED'];
const KYC_DOC_TYPES: [string, string][] = [
  ['CONSENT_FORM', 'Customer Consent Form'],
  ['BUSINESS_PROOF', 'Business Proof'],
  ['ID_PROOF', 'ID Proof'],
  ['ADDRESS_PROOF', 'Address Proof'],
  ['PHOTO', 'Customer Photo'],
  ['OTHER', 'Other Document'],
];
const PROCESSING_TABS = [
  'HANDED_TO_ADMIN', 'INTERESTED', 'KYC_IN_PROGRESS', 'KYC_COMPLETED',
  'ID_APPLICATION_SUBMITTED', 'ID_SUCCESSFUL', 'ID_REJECTED', '',
];

export function AdminIdsPage() {
  const t = useToast();
  const [leads, setLeads] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState('HANDED_TO_ADMIN');
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<any>(null);
  const [docs, setDocs] = useState<any[]>([]);
  const [activeReg, setActiveReg] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [kycStatus, setKycStatus] = useState('KYC_IN_PROGRESS');
  const [kycRemarks, setKycRemarks] = useState('');
  const [docType, setDocType] = useState('CONSENT_FORM');
  const [docFile, setDocFile] = useState<File | null>(null);
  const [appRef, setAppRef] = useState('');
  const [appDate, setAppDate] = useState(todayStr());
  const [appPayment, setAppPayment] = useState('PENDING');
  const [appIdStatus, setAppIdStatus] = useState('APPLICATION_SUBMITTED');
  const [updateRef, setUpdateRef] = useState('');
  const [updateIdStatus, setUpdateIdStatus] = useState('APPLICATION_SUBMITTED');
  const [officialRef, setOfficialRef] = useState('');
  const [verifyPayment, setVerifyPayment] = useState('PAID');
  const [rejectReason, setRejectReason] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (status) qs.set('status', status);
      if (q) qs.set('q', q);
      const d = await get(`/admin/leads?${qs.toString()}`);
      setLeads(d.leads);
    } catch (e) {
      t.show(errMsg(e), 'err');
    } finally {
      setLoading(false);
    }
  }, [status, q]);
  useEffect(() => {
    const id = setTimeout(load, 250);
    return () => clearTimeout(id);
  }, [load]);

  const loadLeadExtras = async (leadId: string) => {
    const [d, r] = await Promise.all([
      get(`/admin/leads/${leadId}/kyc-documents`),
      get(`/admin/id-registrations?leadId=${leadId}`),
    ]);
    setDocs(d.documents || []);
    const regs: any[] = r.registrations || [];
    const reg = regs.find((x) => x.status === 'SUBMITTED') || regs[0] || null;
    setActiveReg(reg);
    setUpdateRef(reg?.official_id_reference || '');
    setUpdateIdStatus(reg?.id_status === 'ID_PENDING' ? 'ID_PENDING' : 'APPLICATION_SUBMITTED');
  };

  const openLead = async (l: any) => {
    setSelected(l);
    setDocs([]);
    setActiveReg(null);
    setKycStatus(l.kyc_status || 'KYC_IN_PROGRESS');
    setKycRemarks(l.kyc_remarks || '');
    setDocFile(null);
    setDocType('CONSENT_FORM');
    setAppRef(l.id_application_reference || '');
    setAppDate(todayStr());
    setAppPayment('PENDING');
    setAppIdStatus('APPLICATION_SUBMITTED');
    setOfficialRef(l.id_application_reference || '');
    setVerifyPayment('PAID');
    setRejectReason('');
    try {
      await loadLeadExtras(l.id);
    } catch (e) {
      t.show(errMsg(e), 'err');
    }
  };

  const run = async (fn: () => Promise<void>) => {
    t.clear();
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      t.show(errMsg(e), 'err');
    } finally {
      setBusy(false);
    }
  };

  const saveKyc = () =>
    run(async () => {
      const d = await put(`/admin/leads/${selected.id}/kyc`, { kycStatus, remarks: kycRemarks || null });
      setSelected((s: any) => ({ ...s, ...d.lead }));
      t.show(`KYC status updated to ${d.lead.kyc_status}.`);
      await load();
    });

  const uploadDoc = () =>
    run(async () => {
      if (!docFile) {
        t.show('Select a document file first.', 'err');
        return;
      }
      await uploadDocument(`/admin/leads/${selected.id}/kyc-documents`, docFile, { docType });
      setDocFile(null);
      t.show('KYC document uploaded securely.');
      await loadLeadExtras(selected.id);
    });

  const deleteDoc = (doc: any) => {
    if (!window.confirm(`Delete document "${doc.original_name}"?`)) return;
    run(async () => {
      await del(`/admin/kyc-documents/${doc.id}`);
      t.show('Document deleted.');
      await loadLeadExtras(selected.id);
    });
  };

  const createApplication = () =>
    run(async () => {
      const d = await post(`/admin/leads/${selected.id}/id-application`, {
        applicationReference: appRef || null,
        applicationDate: appDate,
        paymentStatus: appPayment,
        idStatus: appIdStatus,
      });
      setSelected((s: any) => ({ ...s, ...d.lead }));
      setActiveReg(d.registration);
      setUpdateRef(d.registration.official_id_reference || '');
      setUpdateIdStatus(appIdStatus);
      t.show('ID application created and linked to the lead and caller.');
      await load();
    });

  const updateApplication = () =>
    run(async () => {
      const d = await put(`/admin/id-registrations/${activeReg.id}/application`, {
        officialApplicationReference: updateRef || null,
        idStatus: updateIdStatus,
      });
      if (d.lead) setSelected((s: any) => ({ ...s, ...d.lead }));
      setActiveReg((r: any) => ({ ...r, ...d.registration }));
      t.show('ID application updated.');
      await load();
    });

  const verifyId = () =>
    run(async () => {
      const d = await post(`/admin/id-registrations/${activeReg.id}/verify`, {
        officialIdReference: officialRef,
        paymentStatus: verifyPayment,
      });
      if (d.lead) setSelected((s: any) => ({ ...s, ...d.lead }));
      setActiveReg((r: any) => ({ ...r, ...d.registration }));
      t.show(`ID marked ID_SUCCESSFUL. Commission of Rs ${d.commission.amount} credited to caller ${activeReg.caller_login_id || selected?.caller_login_id || ''} once.`);
      await load();
    });

  const rejectId = () =>
    run(async () => {
      const d = await post(`/admin/id-registrations/${activeReg.id}/reject`, { reason: rejectReason });
      if (d.lead) setSelected((s: any) => ({ ...s, ...d.lead }));
      setActiveReg((r: any) => ({ ...r, ...d.registration }));
      t.show('ID application rejected with reason.');
      await load();
    });

  const activeSubmission = activeReg && activeReg.status === 'SUBMITTED';

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>KYC &amp; ID Processing / KYC व आयडी प्रक्रिया</h1>
          <p>
            Admin handles KYC, document verification, ID applications and ID verification. ID_SUCCESSFUL creates exactly one ₹500 caller commission.
          </p>
        </div>
      </div>
      {t.node}
      <Card>
        <div className="tabs">
          {PROCESSING_TABS.map((s) => (
            <button key={s || 'all'} className={`tab ${status === s ? 'active' : ''}`} onClick={() => setStatus(s)}>
              {s || 'ALL'}
            </button>
          ))}
        </div>
        <div className="filters">
          <input className="input grow" placeholder="Search customer, mobile, business, district, caller" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {loading ? (
          <Spinner />
        ) : leads.length === 0 ? (
          <div className="empty">No leads in this stage.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Caller</th>
                  <th>Lead Status</th>
                  <th>KYC Status</th>
                  <th>ID Status</th>
                  <th className="num">Docs</th>
                  <th>Application / ID Ref</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {leads.map((l) => (
                  <tr key={l.id}>
                    <td>
                      <strong>{l.customer_name}</strong>
                      <div className="muted">{l.mobile}</div>
                      <div className="muted">{l.business_name || '-'} · {l.district || '-'}</div>
                    </td>
                    <td>
                      {l.caller_name}
                      <div className="muted mono">{l.caller_login_id}</div>
                    </td>
                    <td>
                      <StatusBadge status={l.status} />
                    </td>
                    <td>
                      <StatusBadge status={l.kyc_status} />
                    </td>
                    <td>
                      <StatusBadge status={l.id_status} />
                      {l.id_rejection_reason && <div className="muted">{l.id_rejection_reason}</div>}
                    </td>
                    <td className="num">{l.kyc_document_count ?? 0}</td>
                    <td>{l.id_application_reference || '-'}</td>
                    <td>
                      <button className="btn btn-sm btn-green" onClick={() => openLead(l)}>
                        Open
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {selected && (
        <Modal title={`${selected.customer_name} · ${selected.mobile}`} onClose={() => setSelected(null)}>
          <dl className="kv">
            <dt>Caller</dt>
            <dd>
              {selected.caller_name} <span className="mono">{selected.caller_login_id}</span>
            </dd>
            <dt>Business / Location</dt>
            <dd>
              {selected.business_name || '-'} · {selected.district || '-'} / {selected.taluka || '-'}
            </dd>
            <dt>Lead Status</dt>
            <dd>
              <StatusBadge status={selected.status} />
            </dd>
            <dt>KYC Status</dt>
            <dd>
              <StatusBadge status={selected.kyc_status} />
            </dd>
            <dt>ID Status</dt>
            <dd>
              <StatusBadge status={selected.id_status} />
            </dd>
          </dl>

          <h3 style={{ marginTop: 14 }}>1. KYC Processing / KYC प्रक्रिया</h3>
          <div className="note">
            Collect only the documents needed for Religare DigiPay KYC. Documents are visible to Admin/Owner only and every view is recorded in the audit log.
          </div>
          <div className="form-grid">
            <Field label="KYC Status" mr="KYC स्थिती">
              <select className="input" value={kycStatus} onChange={(e) => setKycStatus(e.target.value)}>
                {KYC_STATUS_OPTIONS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="KYC Remarks / Reason" mr="शेरा">
              <input className="input" value={kycRemarks} onChange={(e) => setKycRemarks(e.target.value)} placeholder="Required if KYC is rejected" />
            </Field>
          </div>
          <button className="btn btn-green btn-sm" disabled={busy} onClick={saveKyc}>
            Save KYC Status
          </button>

          <h3 style={{ marginTop: 14 }}>2. KYC Documents / कागदपत्रे</h3>
          <div className="filters">
            <select className="input" value={docType} onChange={(e) => setDocType(e.target.value)}>
              {KYC_DOC_TYPES.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
            <input className="input grow" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => setDocFile(e.target.files?.[0] || null)} />
            <button className="btn btn-green btn-sm" disabled={busy || !docFile} onClick={uploadDoc}>
              Upload
            </button>
          </div>
          {docs.length === 0 ? (
            <div className="empty">No KYC documents uploaded. At least one document is required before KYC_VERIFIED.</div>
          ) : (
            <div className="list">
              {docs.map((d) => (
                <div className="list-row" key={d.id}>
                  <span>
                    <strong>{d.doc_type}</strong> · {d.original_name}
                    <div className="meta muted">
                      {Math.ceil(Number(d.size_bytes) / 1024)} KB · {fmtDateTime(d.created_at)} · {d.uploaded_by_name}
                    </div>
                  </span>
                  <span className="btn-row">
                    <button className="btn btn-sm btn-ghost" onClick={() => downloadFile(`/admin/kyc-documents/${d.id}/download`, d.original_name || 'kyc-document').catch((e) => t.show(errMsg(e), 'err'))}>
                      Download
                    </button>
                    <button className="btn btn-sm btn-danger" onClick={() => deleteDoc(d)}>
                      Delete
                    </button>
                  </span>
                </div>
              ))}
            </div>
          )}

          <h3 style={{ marginTop: 14 }}>3. ID Application &amp; Verification / आयडी अर्ज व पडताळणी</h3>
          {selected.kyc_status !== 'KYC_VERIFIED' && (
            <div className="note note-gold">Mark KYC as KYC_VERIFIED before submitting an ID application. / आयडी अर्जापूर्वी KYC_VERIFIED करा.</div>
          )}
          {selected.kyc_status === 'KYC_VERIFIED' && selected.status === 'ID_SUCCESSFUL' && !activeSubmission && (
            <div className="note note-green">
              ID_SUCCESSFUL · Official reference: <strong>{selected.id_application_reference || '-'}</strong> · Verified on {fmtDate(selected.id_verified_at)}
            </div>
          )}
          {selected.kyc_status === 'KYC_VERIFIED' && selected.status !== 'ID_SUCCESSFUL' && !activeSubmission && activeReg?.status !== 'SUBMITTED' && (
            <>
              {selected.id_status === 'ID_REJECTED' && (
                <div className="note note-red">Previous ID application was rejected: {selected.id_rejection_reason || '-'}. You can submit a new application.</div>
              )}
              <div className="form-grid">
                <Field label="Application Reference (optional)" mr="अर्ज संदर्भ">
                  <input className="input" value={appRef} onChange={(e) => setAppRef(e.target.value)} />
                </Field>
                <Field label="Application Date" mr="अर्ज दिनांक">
                  <input className="input" type="date" value={appDate} max={todayStr()} onChange={(e) => setAppDate(e.target.value)} />
                </Field>
                <Field label="Customer Payment Status" mr="ग्राहक पेमेंट">
                  <select className="input" value={appPayment} onChange={(e) => setAppPayment(e.target.value)}>
                    <option value="PENDING">PENDING</option>
                    <option value="PAID">PAID</option>
                  </select>
                </Field>
                <Field label="ID Status" mr="आयडी स्थिती">
                  <select className="input" value={appIdStatus} onChange={(e) => setAppIdStatus(e.target.value)}>
                    <option value="APPLICATION_SUBMITTED">APPLICATION_SUBMITTED</option>
                    <option value="ID_PENDING">ID_PENDING</option>
                  </select>
                </Field>
              </div>
              <button className="btn btn-green btn-sm" disabled={busy} onClick={createApplication}>
                Submit ID Application
              </button>
            </>
          )}
          {activeSubmission && (
            <>
              <div className="note">
                Application active for caller {activeReg.caller_login_id || selected?.caller_login_id || '-'}. Update the official reference or pending status, then verify or reject.
              </div>
              <div className="form-grid">
                <Field label="Official Application Reference" mr="अधिकृत अर्ज संदर्भ">
                  <input className="input" value={updateRef} onChange={(e) => setUpdateRef(e.target.value)} />
                </Field>
                <Field label="ID Status" mr="आयडी स्थिती">
                  <select className="input" value={updateIdStatus} onChange={(e) => setUpdateIdStatus(e.target.value)}>
                    <option value="APPLICATION_SUBMITTED">APPLICATION_SUBMITTED</option>
                    <option value="ID_PENDING">ID_PENDING</option>
                  </select>
                </Field>
              </div>
              <button className="btn btn-ghost btn-sm" disabled={busy || updateRef.trim().length < 2} onClick={updateApplication}>
                Save Application Update
              </button>
              <div className="note note-green" style={{ marginTop: 10 }}>
                Verify only after actual confirmation from Religare DigiPay. Verification sets ID_SUCCESSFUL and creates exactly one ₹500 commission.
              </div>
              <div className="form-grid">
                <Field label="Official ID Reference (required)" mr="अधिकृत आयडी संदर्भ">
                  <input className="input" value={officialRef} onChange={(e) => setOfficialRef(e.target.value)} />
                </Field>
                <Field label="Customer Payment Status">
                  <select className="input" value={verifyPayment} onChange={(e) => setVerifyPayment(e.target.value)}>
                    <option value="PAID">PAID</option>
                    <option value="PENDING">PENDING</option>
                  </select>
                </Field>
              </div>
              <div className="btn-row">
                <button className="btn btn-green btn-sm" disabled={busy || officialRef.trim().length < 2} onClick={verifyId}>
                  Mark ID Successful (Verify)
                </button>
              </div>
              <Field label="Rejection Reason (required to reject)" mr="नाकारण्याचे कारण">
                <textarea className="input" value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} />
              </Field>
              <button className="btn btn-danger btn-sm" disabled={busy || rejectReason.trim().length < 2} onClick={rejectId}>
                Reject ID Application
              </button>
            </>
          )}
          <div className="btn-row" style={{ marginTop: 12 }}>
            <button className="btn btn-ghost" onClick={() => setSelected(null)}>
              Close
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Payments & commissions
// ---------------------------------------------------------------------------
export function AdminPaymentsPage() {
  const t = useToast();
  const [tab, setTab] = useState<'payments' | 'commissions'>('payments');
  const [payments, setPayments] = useState<any[]>([]);
  const [commissions, setCommissions] = useState<any[]>([]);
  const [commissionTotals, setCommissionTotals] = useState<any>({});
  const [callers, setCallers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState({ callerId: '', amount: '', paymentDate: todayStr(), method: 'UPI', utrReference: '', remarks: '' });
  const [busy, setBusy] = useState(false);
  const [editComm, setEditComm] = useState<any>(null);
  const [commAmount, setCommAmount] = useState('');
  const [commReason, setCommReason] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [p, c, u] = await Promise.all([get('/admin/payments'), get('/admin/commissions'), get('/admin/callers')]);
      setPayments(p.payments);
      setCommissions(c.commissions);
      setCommissionTotals({ earned: c.earned, paid: c.paid, pending: c.pending });
      setCallers(u.callers.filter((x: any) => x.pendingCommission > 0 || x.status === 'ACTIVE'));
    } catch (e) {
      t.show(errMsg(e), 'err');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const selectedCaller = callers.find((c) => c.id === form.callerId);
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const record = async (e: React.FormEvent) => {
    e.preventDefault();
    t.clear();
    setBusy(true);
    try {
      const d = await post('/admin/payments', {
        callerId: form.callerId,
        amount: Number(form.amount),
        paymentDate: form.paymentDate,
        method: form.method,
        utrReference: form.utrReference,
        remarks: form.remarks,
      });
      t.show(`Payment ${d.payment.receipt_no} recorded. Pending balance is now Rs ${d.balances.pending}. SMS: ${d.smsStatus}.`);
      setForm({ callerId: '', amount: '', paymentDate: todayStr(), method: 'UPI', utrReference: '', remarks: '' });
      await load();
    } catch (e) {
      t.show(errMsg(e), 'err');
    } finally {
      setBusy(false);
    }
  };

  const saveComm = async () => {
    if (!editComm) return;
    t.clear();
    setBusy(true);
    try {
      await put(`/admin/commissions/${editComm.id}`, { amount: Number(commAmount), reason: commReason });
      t.show('Commission updated and recorded in audit log.');
      setEditComm(null);
      await load();
    } catch (e) {
      t.show(errMsg(e), 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Payments & Commission / पेमेंट व कमिशन</h1>
          <p>Only Admin/Owner can record payments. Receipt PDF is generated for each recorded payment.</p>
        </div>
      </div>
      {t.node}
      <div className="grid grid-stats">
        <Stat label="Total Commission" mr="एकूण कमिशन" value={commissionTotals.earned || 0} isMoney />
        <Stat label="Paid" mr="दिलेले" value={commissionTotals.paid || 0} isMoney tone="green" />
        <Stat label="Pending" mr="बाकी" value={commissionTotals.pending || 0} isMoney tone="red" />
      </div>
      <div className="tabs">
        <button className={`tab ${tab === 'payments' ? 'active' : ''}`} onClick={() => setTab('payments')}>
          Payments / पेमेंट
        </button>
        <button className={`tab ${tab === 'commissions' ? 'active' : ''}`} onClick={() => setTab('commissions')}>
          Commission Entries / कमिशन नोंदी
        </button>
      </div>
      {tab === 'payments' && (
        <>
          <Card title="Record Payment / पेमेंट नोंदवा">
            <form onSubmit={record}>
              <div className="form-grid">
                <Field label="Caller" mr="कॉलर">
                  <select className="input" value={form.callerId} onChange={(e) => set('callerId', e.target.value)} required>
                    <option value="">Select caller</option>
                    {callers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.loginId} · {c.fullName} (pending ₹{c.pendingCommission})
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Amount (₹)" mr="रक्कम" hint={selectedCaller ? `Maximum pending: ₹${selectedCaller.pendingCommission}` : 'Partial payments are allowed'}>
                  <input className="input" type="number" min={1} step="0.01" max={selectedCaller ? selectedCaller.pendingCommission : undefined} value={form.amount} onChange={(e) => set('amount', e.target.value)} required />
                </Field>
                <Field label="Payment Date" mr="दिनांक">
                  <input className="input" type="date" value={form.paymentDate} max={todayStr()} onChange={(e) => set('paymentDate', e.target.value)} required />
                </Field>
                <Field label="Payment Method" mr="पद्धत">
                  <select className="input" value={form.method} onChange={(e) => set('method', e.target.value)}>
                    <option value="UPI">UPI / Google Pay / PhonePe</option>
                    <option value="BANK_TRANSFER">Bank Transfer</option>
                  </select>
                </Field>
                <Field label="UTR / Transaction Reference" mr="युटीआर संदर्भ">
                  <input className="input" value={form.utrReference} onChange={(e) => set('utrReference', e.target.value)} placeholder="e.g. 426812345678" />
                </Field>
                <Field label="Remarks" mr="शेरा">
                  <input className="input" value={form.remarks} onChange={(e) => set('remarks', e.target.value)} />
                </Field>
              </div>
              <button className="btn btn-green" disabled={busy}>
                {busy ? 'Recording...' : 'Record Payment / पेमेंट नोंदवा'}
              </button>
            </form>
          </Card>
          <Card title="Payment History / पेमेंट इतिहास">
            {loading ? (
              <Spinner />
            ) : (
              <PaymentsTable
                payments={payments}
                showCaller
                onView={(p) => openBlobInNewTab(`/admin/payments/${p.id}/receipt`).catch((e) => t.show(errMsg(e), 'err'))}
                onDownload={(p) => downloadFile(`/admin/payments/${p.id}/receipt`, `${p.receipt_no}.pdf`).catch((e) => t.show(errMsg(e), 'err'))}
              />
            )}
          </Card>
        </>
      )}
      {tab === 'commissions' && (
        <Card title="Commission Entries / कमिशन नोंदी">
          {loading ? (
            <Spinner />
          ) : commissions.length === 0 ? (
            <div className="empty">No commission entries yet.</div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Caller</th>
                    <th>Customer</th>
                    <th>ID Reference</th>
                    <th className="num">Commission</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {commissions.map((c) => (
                    <tr key={c.id}>
                      <td>{fmtDate(c.created_at)}</td>
                      <td>
                        {c.caller_name}
                        <div className="muted mono">{c.caller_login_id}</div>
                      </td>
                      <td>{c.customer_name}</td>
                      <td>{c.official_id_reference}</td>
                      <td className="num">
                        <Money v={Number(c.amount)} />
                      </td>
                      <td>
                        <button
                          className="btn btn-sm btn-ghost"
                          onClick={() => {
                            setEditComm(c);
                            setCommAmount(String(c.amount));
                            setCommReason('');
                          }}
                        >
                          Change
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
      {editComm && (
        <Modal title={`Change Commission · ${editComm.caller_login_id}`} onClose={() => setEditComm(null)}>
          <Field label="New Amount (₹)" mr="नवीन रक्कम">
            <input className="input" type="number" min={1} step="0.01" value={commAmount} onChange={(e) => setCommAmount(e.target.value)} />
          </Field>
          <Field label="Reason (required, recorded in audit log)" mr="कारण">
            <textarea className="input" value={commReason} onChange={(e) => setCommReason(e.target.value)} />
          </Field>
          <div className="btn-row">
            <button className="btn btn-green" disabled={busy || commReason.trim().length < 3} onClick={saveComm}>
              Save Change
            </button>
            <button className="btn btn-ghost" onClick={() => setEditComm(null)}>
              Cancel
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------
type ReportDef = { key: string; label: string; path: string; supportsPeriod?: boolean; needsRange?: boolean };

const REPORTS: ReportDef[] = [
  { key: 'callers', label: 'Caller Performance', path: '/admin/reports/callers', needsRange: true },
  { key: 'district', label: 'District-wise', path: '/admin/reports/district', needsRange: true },
  { key: 'sales', label: 'Sales (Daily/Weekly/Monthly)', path: '/admin/reports/sales', needsRange: true, supportsPeriod: true },
  { key: 'commissions', label: 'Commission Report', path: '/admin/reports/commissions', needsRange: true },
  { key: 'payments', label: 'Payment Report', path: '/admin/reports/payments', needsRange: true },
  { key: 'pending', label: 'Pending Payments', path: '/admin/reports/pending-payments' },
  { key: 'blocked', label: 'Blocked Callers', path: '/admin/reports/blocked' },
];

function monthStart() {
  return `${todayStr().slice(0, 7)}-01`;
}

export function AdminReportsPage() {
  const t = useToast();
  const [key, setKey] = useState('callers');
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(todayStr());
  const [period, setPeriod] = useState('daily');
  const [data, setData] = useState<any>(null);
  const [dataKey, setDataKey] = useState('');
  const [loading, setLoading] = useState(false);
  const def = REPORTS.find((r) => r.key === key)!;
  // Never render a previous report's data with the next report's table layout.
  const view = data && dataKey === key ? data : null;

  const qs = () => {
    const p = new URLSearchParams();
    if (def.needsRange) {
      p.set('from', from);
      p.set('to', to);
    }
    if (def.supportsPeriod) p.set('period', period);
    return p;
  };

  const load = useCallback(async () => {
    setLoading(true);
    setData(null);
    try {
      const p = qs();
      p.set('format', 'json');
      const d = await get(`${def.path}?${p.toString()}`);
      setData(d);
      setDataKey(key);
    } catch (e) {
      t.show(errMsg(e), 'err');
    } finally {
      setLoading(false);
    }
  }, [key, from, to, period]);
  useEffect(() => {
    load();
  }, [load]);

  const exportAs = (format: 'pdf' | 'csv') => {
    const p = qs();
    p.set('format', format);
    downloadFile(`${def.path}?${p.toString()}`, `nilambari-${def.key}-report.${format}`).catch((e) => t.show(errMsg(e), 'err'));
  };

  const summaryPairs: [string, string][] = [];
  if (view) {
    if (key === 'callers') {
      summaryPairs.push(['Callers', String(view.callers.length)], ['Total Calls', String(view.callers.reduce((s: number, r: any) => s + r.totalCalls, 0))], ['Successful IDs', String(view.callers.reduce((s: number, r: any) => s + r.successfulIds, 0))], ['Total Pending Commission', `Rs ${view.callers.reduce((s: number, r: any) => s + r.pendingCommission, 0).toFixed(2)}`]);
    }
    if (key === 'sales') {
      summaryPairs.push(['Total Verified IDs', String(view.rows.reduce((s: number, r: any) => s + r.verifiedIds, 0))], ['Total Sales', `Rs ${view.rows.reduce((s: number, r: any) => s + r.sales, 0)}`], ['Caller Commission', `Rs ${view.rows.reduce((s: number, r: any) => s + r.callerCommission, 0).toFixed(2)}`], ['Total Paid', `Rs ${view.rows.reduce((s: number, r: any) => s + r.paymentsPaid, 0).toFixed(2)}`]);
    }
    if (key === 'pending') summaryPairs.push(['Callers with pending payment', String(view.callers.length)], ['Total Pending', `Rs ${view.totalPending}`]);
    if (key === 'commissions') summaryPairs.push(['Entries', String(view.commissions.length)], ['Total', `Rs ${view.total}`]);
    if (key === 'payments') summaryPairs.push(['Payments', String(view.payments.length)], ['Total', `Rs ${view.total}`]);
  }

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Reports / अहवाल</h1>
          <p>All caller performance, sales, commission, payment, pending and blocked caller reports. Export as PDF or CSV.</p>
        </div>
      </div>
      {t.node}
      <Card>
        <div className="tabs">
          {REPORTS.map((r) => (
            <button key={r.key} className={`tab ${key === r.key ? 'active' : ''}`} onClick={() => setKey(r.key)}>
              {r.label}
            </button>
          ))}
        </div>
        <div className="filters">
          {def.needsRange && (
            <>
              <Field label="From" mr="पासून">
                <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
              </Field>
              <Field label="To" mr="पर्यंत">
                <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
              </Field>
            </>
          )}
          {def.supportsPeriod && (
            <Field label="Group by" mr="गट">
              <select className="input" value={period} onChange={(e) => setPeriod(e.target.value)}>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
              </select>
            </Field>
          )}
          <div className="btn-row">
            <button className="btn btn-ghost" onClick={() => exportAs('pdf')}>
              Export PDF
            </button>
            <button className="btn btn-ghost" onClick={() => exportAs('csv')}>
              Export CSV
            </button>
          </div>
        </div>
        {loading || (data && !view) ? (
          <Spinner />
        ) : !view ? (
          <div className="empty">No data</div>
        ) : (
          <>
            {summaryPairs.length > 0 && (
              <div className="grid grid-stats">
                {summaryPairs.map(([k, v]) => (
                  <Stat key={k} label={k} value={v} />
                ))}
              </div>
            )}
            <div className="table-wrap">
              {key === 'callers' && (
                <table>
                  <thead>
                    <tr>
                      <th>Caller ID</th>
                      <th>Name</th>
                      <th>District</th>
                      <th className="num">Calls</th>
                      <th className="num">Answered</th>
                      <th className="num">Leads</th>
                      <th className="num">IDs</th>
                      <th className="num">Earned</th>
                      <th className="num">Paid</th>
                      <th className="num">Pending</th>
                    </tr>
                  </thead>
                  <tbody>
                    {view.callers.map((r: any) => (
                      <tr key={r.callerId}>
                        <td className="mono">{r.callerId}</td>
                        <td>{r.name}</td>
                        <td>{r.district}</td>
                        <td className="num">{r.totalCalls}</td>
                        <td className="num">{r.answeredCalls}</td>
                        <td className="num">{r.newLeads}</td>
                        <td className="num">{r.successfulIds}</td>
                        <td className="num">₹{r.commissionEarned}</td>
                        <td className="num">₹{r.commissionPaid}</td>
                        <td className="num">₹{r.pendingCommission}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {key === 'district' && (
                <table>
                  <thead>
                    <tr>
                      <th>District</th>
                      <th className="num">Leads</th>
                      <th className="num">Interested</th>
                      <th className="num">Verified IDs</th>
                    </tr>
                  </thead>
                  <tbody>
                    {view.districts.map((r: any) => (
                      <tr key={r.district}>
                        <td>{r.district}</td>
                        <td className="num">{r.leads}</td>
                        <td className="num">{r.interested}</td>
                        <td className="num">{r.verifiedIds}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {key === 'sales' && (
                <table>
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th className="num">Verified IDs</th>
                      <th className="num">Sales</th>
                      <th className="num">Admin</th>
                      <th className="num">Team</th>
                      <th className="num">Caller Commission</th>
                      <th className="num">Paid</th>
                    </tr>
                  </thead>
                  <tbody>
                    {view.rows.map((r: any) => (
                      <tr key={r.bucket}>
                        <td>{fmtDate(r.bucket)}</td>
                        <td className="num">{r.verifiedIds}</td>
                        <td className="num">₹{r.sales}</td>
                        <td className="num">₹{r.adminAllocation}</td>
                        <td className="num">₹{r.teamAllocation}</td>
                        <td className="num">₹{r.callerCommission}</td>
                        <td className="num">₹{r.paymentsPaid}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {key === 'commissions' && (
                <table>
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Caller</th>
                      <th>Customer</th>
                      <th>Reference</th>
                      <th className="num">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {view.commissions.map((r: any) => (
                      <tr key={r.id}>
                        <td>{fmtDate(r.created_at)}</td>
                        <td>
                          {r.full_name} <span className="muted mono">{r.login_id}</span>
                        </td>
                        <td>{r.customer_name}</td>
                        <td>{r.official_id_reference}</td>
                        <td className="num">₹{Number(r.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {key === 'payments' && (
                <table>
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Receipt</th>
                      <th>Caller</th>
                      <th>Method</th>
                      <th>UTR</th>
                      <th className="num">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {view.payments.map((r: any) => (
                      <tr key={r.id}>
                        <td>{fmtDate(r.payment_date)}</td>
                        <td className="mono">{r.receipt_no}</td>
                        <td>
                          {r.full_name} <span className="muted mono">{r.login_id}</span>
                        </td>
                        <td>{r.method}</td>
                        <td>{r.utr_reference || '-'}</td>
                        <td className="num">₹{Number(r.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {key === 'pending' && (
                <table>
                  <thead>
                    <tr>
                      <th>Caller ID</th>
                      <th>Name</th>
                      <th>Mobile</th>
                      <th>District</th>
                      <th className="num">Earned</th>
                      <th className="num">Paid</th>
                      <th className="num">Pending</th>
                    </tr>
                  </thead>
                  <tbody>
                    {view.callers.map((r: any) => (
                      <tr key={r.loginId}>
                        <td className="mono">{r.loginId}</td>
                        <td>{r.name}</td>
                        <td>{r.mobile}</td>
                        <td>{r.district}</td>
                        <td className="num">₹{r.earned}</td>
                        <td className="num">₹{r.paid}</td>
                        <td className="num">₹{r.pending}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {key === 'blocked' && (
                <table>
                  <thead>
                    <tr>
                      <th>Caller ID</th>
                      <th>Name</th>
                      <th>Mobile</th>
                      <th>Reason</th>
                      <th>Blocked On</th>
                      <th>Blocked By</th>
                    </tr>
                  </thead>
                  <tbody>
                    {view.callers.map((r: any) => (
                      <tr key={r.login_id}>
                        <td className="mono">{r.login_id}</td>
                        <td>{r.full_name}</td>
                        <td>{r.mobile}</td>
                        <td>{r.blocked_reason}</td>
                        <td>{fmtDate(r.blocked_at)}</td>
                        <td>{r.blocked_by_name || '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </>
        )}
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Audit log & messages
// ---------------------------------------------------------------------------
export function AdminAuditPage() {
  const t = useToast();
  const [logs, setLogs] = useState<any[]>([]);
  const [action, setAction] = useState('');
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    setLoading(true);
    get(`/admin/audit?limit=200${action ? `&action=${encodeURIComponent(action)}` : ''}`)
      .then((d) => setLogs(d.logs))
      .catch((e) => t.show(errMsg(e), 'err'))
      .finally(() => setLoading(false));
  }, [action]);
  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Audit Log / ऑडिट लॉग</h1>
          <p>Append-only record of important actions. Callers cannot edit or delete audit logs.</p>
        </div>
      </div>
      {t.node}
      <Card>
        <div className="filters">
          <input className="input grow" placeholder="Filter by action e.g. CALLER_BLOCKED" value={action} onChange={(e) => setAction(e.target.value.toUpperCase())} />
        </div>
        {loading ? (
          <Spinner />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Time</th>
                  <th>User</th>
                  <th>Role</th>
                  <th>Action</th>
                  <th>Entity</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((l) => (
                  <tr key={l.id}>
                    <td>{fmtDateTime(l.created_at)}</td>
                    <td>
                      {l.actor_name || 'System'}
                      <div className="muted mono">{l.actor_login_id || '-'}</div>
                    </td>
                    <td>{l.actor_role || '-'}</td>
                    <td className="mono">{l.action}</td>
                    <td>
                      {l.entity_type} <span className="muted mono">{String(l.entity_id || '').slice(0, 8)}</span>
                    </td>
                    <td className="mono" style={{ maxWidth: 260, wordBreak: 'break-word' }}>
                      {JSON.stringify(l.details)}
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

export function AdminMessagesPage() {
  const t = useToast();
  const [data, setData] = useState<any>(null);
  useEffect(() => {
    get('/admin/messages')
      .then(setData)
      .catch((e) => t.show(errMsg(e), 'err'));
  }, []);
  if (!data) return <Spinner />;
  return (
    <div>
      <div className="page-head">
        <div>
          <h1>SMS / WhatsApp Log / संदेश लॉग</h1>
          <p>Messages are only marked SENT when the provider accepts them. QUEUED means no provider is configured.</p>
        </div>
      </div>
      {t.node}
      <div className="grid grid-2">
        <div className={`note ${data.smsConfigured ? 'note-green' : 'note-gold'}`}>
          <strong>SMS provider:</strong> {data.smsConfigured ? 'Configured' : 'Not configured'} — set SMS_PROVIDER and credentials in server .env to send real SMS.
        </div>
        <div className={`note ${data.whatsappConfigured ? 'note-green' : 'note-gold'}`}>
          <strong>WhatsApp Cloud API:</strong> {data.whatsappConfigured ? 'Configured' : 'Not configured'} — manual WhatsApp share (wa.me) works without API credentials.
        </div>
      </div>
      <Card>
        {data.messages.length === 0 ? (
          <div className="empty">No messages yet.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Channel</th>
                  <th>Mobile</th>
                  <th>Category</th>
                  <th>Status</th>
                  <th>Body</th>
                  <th>Error</th>
                </tr>
              </thead>
              <tbody>
                {data.messages.map((m: any) => (
                  <tr key={m.id}>
                    <td>{fmtDateTime(m.created_at)}</td>
                    <td>{m.channel}</td>
                    <td>{m.mobile}</td>
                    <td>{m.category}</td>
                    <td>
                      <StatusBadge status={m.status} />
                    </td>
                    <td style={{ maxWidth: 320 }}>{m.body}</td>
                    <td>{m.error || '-'}</td>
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
