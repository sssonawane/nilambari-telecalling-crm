import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import type { NextFunction, Request, Response } from 'express';
import type { PoolClient } from 'pg';
import { config } from './config.js';
import { one, pool, query } from './db.js';
import { forbidden, unauthorized } from './http.js';
import type { Role } from './types.js';

export const ACCESS_COOKIE = 'nilambari_at';
export const REFRESH_COOKIE = 'nilambari_rt';

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 11);
}

export async function verifyPassword(password: string, hash: string | null): Promise<boolean> {
  if (!hash) return false;
  try {
    return await bcrypt.compare(password, hash);
  } catch {
    return false;
  }
}

export function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function hashOtp(mobile: string, purpose: string, code: string): string {
  return crypto.createHmac('sha256', config.otpPepper).update(`${mobile}:${purpose}:${code}`).digest('hex');
}

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function randomOtp(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export function safeEqualHex(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'hex');
  const bb = Buffer.from(b, 'hex');
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

type TokenPayload = { sub: string; role: Role; tv: number; sid?: string };

export function signAccessToken(user: { id: string; role: Role; token_version: number }, sessionId?: string): string {
  return jwt.sign({ sub: user.id, role: user.role, tv: user.token_version, sid: sessionId }, config.jwtSecret, {
    expiresIn: `${config.accessTokenMinutes}m`,
  });
}

export function setAuthCookies(res: Response, accessToken: string, refreshToken: string): void {
  const secure = config.isProd;
  res.cookie(ACCESS_COOKIE, accessToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: '/',
    maxAge: config.accessTokenMinutes * 60 * 1000,
  });
  res.cookie(REFRESH_COOKIE, refreshToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: '/',
    maxAge: config.refreshTokenDays * 24 * 60 * 60 * 1000,
  });
}

export function clearAuthCookies(res: Response): void {
  res.clearCookie(ACCESS_COOKIE, { path: '/' });
  res.clearCookie(REFRESH_COOKIE, { path: '/' });
}

export async function createSession(
  c: PoolClient,
  userId: string,
  req: Request,
): Promise<{ refreshToken: string; sessionId: string }> {
  const refreshToken = randomToken(48);
  const rows = await query<{ id: string }>(
    c,
    `INSERT INTO sessions(user_id, token_hash, expires_at, ip, user_agent)
     VALUES ($1,$2, now() + ($3 || ' days')::interval, $4, $5) RETURNING id`,
    [userId, sha256(refreshToken), String(config.refreshTokenDays), req.ip ?? null, String(req.headers['user-agent'] || '').slice(0, 300)],
  );
  return { refreshToken, sessionId: rows[0].id };
}

export async function revokeAllSessions(c: PoolClient, userId: string): Promise<void> {
  await c.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [userId]);
  await c.query('UPDATE users SET token_version = token_version + 1 WHERE id = $1', [userId]);
}

export async function issueAccessAndRefresh(
  c: PoolClient,
  user: { id: string; role: Role; token_version: number },
  req: Request,
): Promise<{ accessToken: string; refreshToken: string }> {
  const { refreshToken, sessionId } = await createSession(c, user.id, req);
  const accessToken = signAccessToken(user, sessionId);
  return { accessToken, refreshToken };
}

type DbUser = {
  id: string;
  role: Role;
  login_id: string | null;
  full_name: string;
  mobile: string;
  status: string;
  mobile_verified: boolean;
  must_set_password: boolean;
  token_version: number;
  password_hash: string | null;
};

export async function authenticate(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    let token: string | undefined = req.cookies?.[ACCESS_COOKIE];
    const auth = req.headers.authorization;
    if (!token && auth && auth.startsWith('Bearer ')) token = auth.slice(7).trim();
    if (!token) throw unauthorized();

    let payload: TokenPayload;
    try {
      payload = jwt.verify(token, config.jwtSecret) as TokenPayload;
    } catch {
      throw unauthorized('Session expired. Please log in again.', 'TOKEN_EXPIRED');
    }
    const user = await one<DbUser>(
      poolQuery,
      `SELECT id, role, login_id, full_name, mobile, status, mobile_verified, must_set_password, token_version, password_hash
       FROM users WHERE id = $1`,
      [payload.sub],
    );
    if (!user) throw unauthorized('Account not found', 'TOKEN_EXPIRED');
    if (user.status === 'BLOCKED') throw forbidden('Your account is blocked.', 'ACCOUNT_BLOCKED');
    if (user.status !== 'ACTIVE') throw unauthorized('Account is not active', 'ACCOUNT_INACTIVE');
    if (!user.mobile_verified || !user.password_hash || user.must_set_password)
      throw unauthorized('Account setup is not complete', 'ACCOUNT_INACTIVE');
    if (user.token_version !== payload.tv) throw unauthorized('Session has been revoked', 'TOKEN_REVOKED');
    if (payload.sid) {
      const session = await one<{ revoked_at: Date | null; expires_at: Date }>(
        poolQuery,
        'SELECT revoked_at, expires_at FROM sessions WHERE id = $1 AND user_id = $2',
        [payload.sid, user.id],
      );
      if (!session || session.revoked_at || new Date(session.expires_at).getTime() < Date.now()) {
        throw unauthorized('Session has been revoked. Please log in again.', 'TOKEN_REVOKED');
      }
    }

    req.user = {
      id: user.id,
      role: user.role,
      loginId: user.login_id || '',
      fullName: user.full_name,
      mobile: user.mobile,
    };
    next();
  } catch (err) {
    next(err);
  }
}

const poolQuery = pool;

export function requireRole(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    try {
      if (!req.user) throw unauthorized();
      if (!roles.includes(req.user.role)) throw forbidden('You do not have permission for this action.', 'ROLE_FORBIDDEN');
      next();
    } catch (err) {
      next(err);
    }
  };
}
