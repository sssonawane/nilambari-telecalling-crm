import { rateLimit } from 'express-rate-limit';
import type { NextFunction, Request, Response } from 'express';
import { config } from './config.js';
import { forbidden } from './http.js';

const isTest = process.env.NODE_ENV === 'test';

export const apiLimiter = rateLimit({
  windowMs: 60_000,
  limit: 600,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: () => isTest,
});

export const authLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 60,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: () => isTest,
  message: { error: 'RATE_LIMITED', message: 'Too many attempts. Try again in 15 minutes.' },
});

export const otpLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: () => isTest,
  message: { error: 'RATE_LIMITED', message: 'Too many OTP requests. Try again later.' },
});

/** Reject cross-site state-changing requests (CSRF protection with SameSite cookies). */
export function originGuard(req: Request, _res: Response, next: NextFunction): void {
  const method = req.method.toUpperCase();
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return next();
  const origin = req.headers.origin;
  if (!origin || origin === 'null') return next();
  let host = '';
  try {
    host = new URL(origin).host;
  } catch {
    return next(forbidden('Invalid origin', 'CSRF_BLOCKED'));
  }
  const allowed = new Set<string>();
  for (const u of [config.clientOrigin, config.appUrl]) {
    try {
      allowed.add(new URL(u).host);
    } catch {
      /* ignore invalid configured URL */
    }
  }
  if (req.headers.host) allowed.add(req.headers.host);
  if (!allowed.has(host)) return next(forbidden('Cross-site request blocked', 'CSRF_BLOCKED'));
  next();
}
