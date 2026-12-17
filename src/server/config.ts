import 'dotenv/config';
import path from 'node:path';

const isProd = process.env.NODE_ENV === 'production';

function requiredSecret(name: string, fallback: string): string {
  const value = process.env[name];
  if (value && value.length >= 16) return value;
  if (isProd) {
    throw new Error(`${name} must be set to at least 16 characters in production`);
  }
  return value || fallback;
}

export const config = {
  isProd,
  host: process.env.HOST || '127.0.0.1',
  port: Number(process.env.PORT) || 4100,
  databaseUrl: process.env.DATABASE_URL || 'postgresql://postgres@127.0.0.1:5433/nilambari_crm',
  jwtSecret: requiredSecret('JWT_SECRET', 'dev_jwt_secret_not_for_production_use'),
  sessionSecret: requiredSecret('SESSION_SECRET', 'dev_session_secret_not_for_production_use'),
  otpPepper: process.env.OTP_PEPPER || process.env.SESSION_SECRET || 'dev_otp_pepper_not_for_production_use',
  appUrl: (process.env.APP_URL || 'http://localhost:5174').replace(/\/$/, ''),
  clientOrigin: process.env.CLIENT_ORIGIN || 'http://localhost:5174',
  uploadDir: path.resolve(process.env.UPLOAD_DIR || './uploads'),
  photoMaxSize: Number(process.env.PHOTO_MAX_SIZE) || 2 * 1024 * 1024,
  smsProvider: (process.env.SMS_PROVIDER || '').toLowerCase(),
  registrationOtpEnabled: process.env.REGISTRATION_OTP_ENABLED === 'true',
  autoMigrate: process.env.AUTO_MIGRATE ? process.env.AUTO_MIGRATE === 'true' : !isProd,
  accessTokenMinutes: 20,
  refreshTokenDays: 30,
  otpExpiryMinutes: 5,
  otpMaxAttempts: 5,
  passwordTokenHours: 48,
  commissionCaller: 500,
  allocationAdmin: 400,
  allocationTeam: 1200,
  idPrice: 2100,
};

export function smsConfigured(): boolean {
  if (config.smsProvider === 'custom') return Boolean(process.env.SMS_API_URL && process.env.SMS_API_KEY);
  if (config.smsProvider === 'msg91') {
    return Boolean(process.env.MSG91_AUTH_KEY && process.env.MSG91_SENDER_ID && process.env.MSG91_FLOW_TEMPLATE_ID);
  }
  return false;
}

export function whatsappConfigured(): boolean {
  return Boolean(process.env.WHATSAPP_PHONE_NUMBER_ID && process.env.WHATSAPP_ACCESS_TOKEN);
}
