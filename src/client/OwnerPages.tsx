import React, { useCallback, useEffect, useState } from 'react';
import { downloadFile, get, post, put } from './api';
import { Card, Field, Money, Spinner, StatusBadge, errMsg, fmtDate, fmtDateTime, useToast } from './ui';

export function OwnerAdminsPage() {
  const t = useToast();
  const [admins, setAdmins] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState({ fullName: '', loginId: '', mobile: '', email: '', password: '' });
  const [busy, setBusy] = useState(false);
  const [blockTarget, setBlockTarget] = useState<any>(null);
  const [reason, setReason] = useState('');
  const [devLink, setDevLink] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await get('/owner/admins');
      setAdmins(d.admins);
    } catch (e) {
      t.show(errMsg(e), 'err');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    t.clear();
    setBusy(true);
    try {
      await post('/owner/admins', form);
      t.show('Admin account created.');
      setForm({ fullName: '', loginId: '', mobile: '', email: '', password: '' });
      await load();
    } catch (e) {
      t.show(errMsg(e), 'err');
    } finally {
      setBusy(false);
    }
  };

  const action = async (kind: 'block' | 'unblock' | 'reset', a: any) => {
    t.clear();
    try {
      const d = await post(`/owner/admins/${a.id}/${kind === 'reset' ? 'reset-password-link' : kind}`, kind === 'block' ? { reason } : {});
      if (d.devSetupUrl) setDevLink(d.devSetupUrl);
      t.show(kind === 'block' ? 'Admin blocked.' : kind === 'unblock' ? 'Admin unblocked.' : 'Reset link created.');
      setBlockTarget(null);
      setReason('');
      await load();
    } catch (e) {
      t.show(errMsg(e), 'err');
    }
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Admin Accounts / ॲडमिन खाती</h1>
          <p>Owner only. Admins cannot change owner credentials or transfer ownership.</p>
        </div>
      </div>
      {t.node}
      {devLink && (
        <div className="dev-box">
          Development mode reset link: <span className="mono">{devLink}</span>
        </div>
      )}
      <Card title="Create Admin / नवीन ॲडमिन">
        <form onSubmit={create}>
          <div className="form-grid">
            <Field label="Full Name" mr="पूर्ण नाव">
              <input className="input" value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} required />
            </Field>
            <Field label="Login ID" mr="लॉगिन आयडी" hint="4-50 chars: letters, numbers, . _ -">
              <input className="input" value={form.loginId} onChange={(e) => setForm({ ...form, loginId: e.target.value })} required />
            </Field>
            <Field label="Mobile Number" mr="मोबाईल">
              <input className="input" value={form.mobile} onChange={(e) => setForm({ ...form, mobile: e.target.value })} required />
            </Field>
            <Field label="Email (optional)" mr="ईमेल">
              <input className="input" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </Field>
            <Field label="Temporary Password" mr="तात्पुरता पासवर्ड" hint="Share it with the admin in person. They can change it in their profile.">
              <input className="input" type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required />
            </Field>
          </div>
          <button className="btn btn-green" disabled={busy}>
            {busy ? 'Creating...' : 'Create Admin / ॲडमिन तयार करा'}
          </button>
        </form>
      </Card>
      <Card title="Admins / ॲडमिन">
        {loading ? (
          <Spinner />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Login ID</th>
                  <th>Name</th>
                  <th>Mobile</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th>Last Login</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {admins.map((a) => (
                  <tr key={a.id}>
                    <td className="mono">{a.loginId}</td>
                    <td>{a.fullName}</td>
                    <td>{a.mobile}</td>
                    <td>{a.role}</td>
                    <td>
                      <StatusBadge status={a.status} />
                    </td>
                    <td>{fmtDateTime(a.lastLoginAt)}</td>
                    <td>
                      {a.role === 'ADMIN' && (
                        <div className="btn-row">
                          {a.status === 'BLOCKED' ? (
                            <button className="btn btn-sm btn-green" onClick={() => action('unblock', a)}>
                              Unblock
                            </button>
                          ) : (
                            <button className="btn btn-sm btn-danger" onClick={() => { setReason(''); setBlockTarget(a); }}>
                              Block
                            </button>
                          )}
                          {a.status === 'ACTIVE' && (
                            <button className="btn btn-sm btn-ghost" onClick={() => action('reset', a)}>
                              Reset Link
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {blockTarget && (
        <div className="modal-back" onClick={() => setBlockTarget(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>Block Admin {blockTarget.loginId}</h3>
              <button className="icon-btn" onClick={() => setBlockTarget(null)}>
                ×
              </button>
            </div>
            <div className="modal-body">
              <Field label="Block Reason" mr="कारण">
                <textarea className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
              </Field>
              <div className="btn-row">
                <button className="btn btn-danger" disabled={reason.trim().length < 2} onClick={() => action('block', blockTarget)}>
                  Confirm Block
                </button>
                <button className="btn btn-ghost" onClick={() => setBlockTarget(null)}>
                  Cancel
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function OwnerSettingsPage() {
  const t = useToast();
  const [form, setForm] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    get('/owner/settings')
      .then((d) => setForm(d.settings))
      .catch((e) => t.show(errMsg(e), 'err'));
  }, []);
  if (!form) return <Spinner />;
  const sum = Number(form.commission_caller || 0) + Number(form.allocation_admin || 0) + Number(form.allocation_team || 0);
  const mismatch = Math.abs(sum - Number(form.id_price || 0)) > 0.001;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    t.clear();
    if (mismatch) {
      t.show('Caller commission + Admin allocation + Team allocation must equal ID price', 'err');
      return;
    }
    setBusy(true);
    try {
      const d = await put('/owner/settings', form);
      setForm(d.settings);
      t.show('Settings saved. New rates apply to future verifications only.');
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
          <h1>System Settings / सेटिंग्ज</h1>
          <p>Business allocation per verified ID. Total must equal the ID price.</p>
        </div>
      </div>
      {t.node}
      <Card>
        <form onSubmit={save}>
          <div className="form-grid">
            <Field label="ID Price (₹)" mr="आयडी किंमत">
              <input className="input" type="number" min={1} step="0.01" value={form.id_price} onChange={(e) => setForm({ ...form, id_price: e.target.value })} />
            </Field>
            <Field label="Caller / Referral Commission (₹)" mr="कॉलर कमिशन">
              <input className="input" type="number" min={0} step="0.01" value={form.commission_caller} onChange={(e) => setForm({ ...form, commission_caller: e.target.value })} />
            </Field>
            <Field label="Main Admin Allocation (₹)" mr="ॲडमिन हिस्सा">
              <input className="input" type="number" min={0} step="0.01" value={form.allocation_admin} onChange={(e) => setForm({ ...form, allocation_admin: e.target.value })} />
            </Field>
            <Field label="NILAMBARI TEAM Allocation (₹)" mr="टीम हिस्सा">
              <input className="input" type="number" min={0} step="0.01" value={form.allocation_team} onChange={(e) => setForm({ ...form, allocation_team: e.target.value })} />
            </Field>
          </div>
          <div className={`note ${mismatch ? 'note-red' : 'note-green'}`}>
            Allocation sum: <Money v={sum} /> / ID price: <Money v={Number(form.id_price || 0)} /> {mismatch ? '— does not match!' : '— matches ✓'}
          </div>
          <button className="btn btn-green" disabled={busy || mismatch}>
            {busy ? 'Saving...' : 'Save Settings / जतन करा'}
          </button>
        </form>
      </Card>
    </div>
  );
}

export function OwnerBackupPage() {
  const t = useToast();
  const [data, setData] = useState<any>(null);
  useEffect(() => {
    get('/owner/backups')
      .then(setData)
      .catch((e) => t.show(errMsg(e), 'err'));
  }, []);
  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Backup & Export / बॅकअप व निर्यात</h1>
          <p>Owner only. Use the backup script for a full PostgreSQL dump that can be restored.</p>
        </div>
      </div>
      {t.node}
      <Card title="Data Export / डेटा निर्यात">
        <p className="muted">Downloads a JSON export of users (without password hashes), leads, daily reports, IDs, commissions, payments and audit logs.</p>
        <button className="btn btn-green" onClick={() => downloadFile('/owner/export', `nilambari-export-${new Date().toISOString().slice(0, 10)}.json`).catch((e) => t.show(errMsg(e), 'err'))}>
          Download JSON Export
        </button>
      </Card>
      <Card title="Database Backups / डेटाबेस बॅकअप">
        <div className="note">
          Full backup: <span className="mono">npm run backup</span> · Restore: <span className="mono">npm run restore -- &lt;backup-file.sql.gz&gt;</span>
          <br />
          See docs/BACKUP-RESTORE.md for details.
        </div>
        {!data ? (
          <Spinner />
        ) : (
          <>
            <p className="muted">
              Backup folder: <span className="mono">{data.backupDir}</span> · Keep last {data.keep} copies
            </p>
            {data.backups.length === 0 ? (
              <div className="empty">No backup files found in the backup folder yet.</div>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>File</th>
                      <th className="num">Size</th>
                      <th>Created</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.backups.map((b: any) => (
                      <tr key={b.name}>
                        <td className="mono">{b.name}</td>
                        <td className="num">{(b.size / 1024).toFixed(1)} KB</td>
                        <td>{fmtDate(b.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </Card>
    </div>
  );
}
