import React, { createContext, useContext, useEffect, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { api, setUnauthorizedHandler } from './api';

export type User = {
  id: string;
  role: 'OWNER' | 'ADMIN' | 'CALLER';
  loginId: string;
  fullName: string;
  mobile: string;
  status: string;
  preferredLanguage?: 'mr' | 'en';
  [key: string]: any;
};

type AuthCtx = { user: User | null; loading: boolean; setUser: (u: User | null) => void; refresh: () => Promise<void> };
export const AuthContext = createContext<AuthCtx>({ user: null, loading: true, setUser: () => {}, refresh: async () => {} });
export const useAuth = () => useContext(AuthContext);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const refresh = async () => {
    try {
      const d = await api<{ user: User }>('/auth/me');
      setUser(d.user);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    setUnauthorizedHandler(() => setUser(null));
    refresh();
  }, []);
  return <AuthContext.Provider value={{ user, loading, setUser, refresh }}>{children}</AuthContext.Provider>;
}

export function Bilingual({ en, mr, block }: { en: React.ReactNode; mr: React.ReactNode; block?: boolean }) {
  return (
    <span className={block ? 'bi bi-block' : 'bi'}>
      <span>{en}</span>
      <small lang="mr">{mr}</small>
    </span>
  );
}

export function Brand({ small }: { small?: boolean }) {
  return (
    <div className={small ? 'brand brand-small' : 'brand'}>
      <div className="brand-mark">N</div>
      <div>
        <div className="brand-name">NILAMBARI TELECALLING CRM</div>
        <div className="brand-sub">Religare DigiPay · Maharashtra</div>
      </div>
    </div>
  );
}

export function todayIST(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
}

export function Money({ v }: { v: number }) {
  return <>₹{Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}</>;
}

export function toInputDate(v: any): string {
  if (!v) return '';
  const s = typeof v === 'string' ? v : new Date(v).toISOString();
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : '';
}

export function fmtDate(v: any): string {
  if (!v) return '-';
  const s = typeof v === 'string' ? v : new Date(v).toISOString();
  const part = s.slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(part)) return part.split('-').reverse().join('-');
  return s;
}

export function fmtDateTime(v: any): string {
  if (!v) return '-';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return String(v);
  return d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function StatusBadge({ status }: { status: string }) {
  return <span className={`badge badge-${String(status).toLowerCase()}`}>{status}</span>;
}

export function Toast({ msg, kind = 'ok', onClose }: { msg: string; kind?: 'ok' | 'err'; onClose?: () => void }) {
  if (!msg) return null;
  return (
    <div className={`toast toast-${kind}`} role="alert">
      <span>{msg}</span>
      {onClose && (
        <button className="toast-x" onClick={onClose} aria-label="Close">
          ×
        </button>
      )}
    </div>
  );
}

export function useToast() {
  const [toast, setToast] = useState<{ msg: string; kind: 'ok' | 'err' }>({ msg: '', kind: 'ok' });
  const show = (msg: string, kind: 'ok' | 'err' = 'ok') => setToast({ msg, kind });
  const node = <Toast msg={toast.msg} kind={toast.kind} onClose={() => setToast({ msg: '', kind: 'ok' })} />;
  return { show, node, clear: () => setToast({ msg: '', kind: 'ok' }) };
}

export function errMsg(e: any): string {
  return e?.message || 'Something went wrong';
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="modal-head">
          <h3>{title}</h3>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

export type NavItem = { to: string; en: string; mr: string };

export function Shell({ nav, children }: { nav: NavItem[]; children: React.ReactNode }) {
  const { user, setUser } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);

  useEffect(() => setOpen(false), [location.pathname]);

  const logout = async () => {
    try {
      await api('/auth/logout', { method: 'POST' });
    } catch {
      /* ignore */
    }
    setUser(null);
    navigate('/login');
  };

  return (
    <div className="app">
      <aside className={`sidebar ${open ? 'open' : ''}`}>
        <Brand small />
        <nav className="nav">
          {nav.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.to.split('/').length <= 2} className={({ isActive }) => (isActive ? 'nav-item active' : 'nav-item')}>
              <Bilingual en={n.en} mr={n.mr} block />
            </NavLink>
          ))}
        </nav>
        <div className="side-foot">
          <div className="who">
            <strong>{user?.fullName}</strong>
            <span>
              {user?.loginId} · {user?.role}
            </span>
          </div>
          <button className="btn btn-outline btn-sm" onClick={logout}>
            Logout / बाहेर पडा
          </button>
        </div>
      </aside>
      <div className="main-wrap">
        <header className="topbar">
          <button className="hamburger" onClick={() => setOpen(!open)} aria-label="Menu">
            ☰
          </button>
          <div className="topbar-title">
            <Bilingual en="NILAMBARI TEAM" mr="निलंबरी टीम" />
          </div>
          <div className="topbar-user">{user?.loginId}</div>
        </header>
        <main className="main">{children}</main>
      </div>
    </div>
  );
}

export function Card({ title, children, actions, className }: { title?: React.ReactNode; children: React.ReactNode; actions?: React.ReactNode; className?: string }) {
  return (
    <section className={`card ${className || ''}`}>
      {(title || actions) && (
        <div className="card-head">
          {title && <h2>{title}</h2>}
          {actions && <div className="card-actions">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function Field({ label, mr, children, hint }: { label: string; mr?: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="field">
      <span className="field-label">
        {label}
        {mr && <small lang="mr"> / {mr}</small>}
      </span>
      {children}
      {hint && <small className="hint">{hint}</small>}
    </label>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="loading">
      <div className="spinner" /> {label || 'Loading...'}
    </div>
  );
}

export const DISTRICTS = [
  'Ahmednagar', 'Akola', 'Amravati', 'Chhatrapati Sambhajinagar', 'Beed', 'Bhandara', 'Buldhana', 'Chandrapur',
  'Dhule', 'Gadchiroli', 'Gondia', 'Hingoli', 'Jalgaon', 'Jalna', 'Kolhapur', 'Latur', 'Mumbai City', 'Mumbai Suburban',
  'Nagpur', 'Nanded', 'Nandurbar', 'Nashik', 'Dharashiv', 'Palghar', 'Parbhani', 'Pune', 'Raigad', 'Ratnagiri',
  'Sangli', 'Satara', 'Sindhudurg', 'Solapur', 'Thane', 'Wardha', 'Washim', 'Yavatmal',
];
