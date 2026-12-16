import { z } from 'zod';

export const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(72, 'Password is too long')
  .regex(/[A-Za-z]/, 'Password must contain a letter')
  .regex(/\d/, 'Password must contain a number');

export const mobileSchema = z.string().trim().min(10, 'Mobile number is required').max(16, 'Invalid mobile number');

export const leadStatuses = [
  'NEW_LEAD',
  'CONTACTED',
  'INTERESTED',
  'FOLLOW_UP',
  'HANDED_TO_ADMIN',
  'KYC_IN_PROGRESS',
  'KYC_COMPLETED',
  'ID_APPLICATION_SUBMITTED',
  'ID_SUCCESSFUL',
  'ID_REJECTED',
  'NOT_INTERESTED',
] as const;

export const kycStatuses = [
  'NOT_STARTED',
  'DOCUMENTS_PENDING',
  'KYC_IN_PROGRESS',
  'KYC_SUBMITTED',
  'KYC_VERIFIED',
  'KYC_REJECTED',
] as const;

export const idStatuses = [
  'NOT_APPLIED',
  'APPLICATION_SUBMITTED',
  'ID_PENDING',
  'ID_SUCCESSFUL',
  'ID_REJECTED',
] as const;

export const kycDocTypes = ['CONSENT_FORM', 'BUSINESS_PROOF', 'ID_PROOF', 'ADDRESS_PROOF', 'PHOTO', 'OTHER'] as const;

/** Statuses a caller may use while generating a lead. */
export const callerLeadStatuses = ['NEW_LEAD', 'CONTACTED', 'INTERESTED', 'FOLLOW_UP', 'HANDED_TO_ADMIN', 'NOT_INTERESTED'] as const;
/** Statuses controlled only by Admin through the KYC / ID workflow. */
export const adminControlledLeadStatuses = ['KYC_IN_PROGRESS', 'KYC_COMPLETED', 'ID_APPLICATION_SUBMITTED', 'ID_SUCCESSFUL', 'ID_REJECTED'] as const;
/** Statuses a lead can be edited by the caller. After handoff the lead is locked. */
export const callerEditableLeadStatuses = ['NEW_LEAD', 'CONTACTED', 'INTERESTED', 'FOLLOW_UP', 'NOT_INTERESTED'] as const;

export const registrationSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name is required').max(120),
  mobile: mobileSchema,
  whatsapp: mobileSchema,
  email: z.string().trim().email('Invalid email').max(200).optional().or(z.literal('')),
  district: z.string().trim().min(2, 'District is required').max(80),
  taluka: z.string().trim().min(1, 'Taluka is required').max(80),
  village: z.string().trim().min(1, 'Village/City is required').max(120),
  address: z.string().trim().min(5, 'Full address is required').max(500),
  preferredLanguage: z.enum(['mr', 'en']).default('mr'),
  password: passwordSchema,
  confirmPassword: z.string(),
  termsAccepted: z.literal(true, { message: 'You must accept the Terms and Conditions' }),
  photoDataUrl: z.string().optional().nullable(),
});

export const correctionSchema = z.object({
  token: z.string().trim().min(10, 'Correction token is required').max(200),
  fullName: z.string().trim().min(2, 'Full name is required').max(120),
  whatsapp: mobileSchema,
  email: z.string().trim().email('Invalid email').max(200).optional().or(z.literal('')),
  district: z.string().trim().min(2, 'District is required').max(80),
  taluka: z.string().trim().min(1, 'Taluka is required').max(80),
  village: z.string().trim().min(1, 'Village/City is required').max(120),
  address: z.string().trim().min(5, 'Full address is required').max(500),
  preferredLanguage: z.enum(['mr', 'en']).default('mr'),
});

export const leadSchema = z.object({
  customerName: z.string().trim().min(2, 'Customer name is required').max(120),
  mobile: mobileSchema,
  whatsapp: mobileSchema.optional().or(z.literal('')).nullable(),
  district: z.string().trim().max(80).optional().nullable(),
  taluka: z.string().trim().max(80).optional().nullable(),
  businessName: z.string().trim().max(160).optional().nullable(),
  leadSource: z.string().trim().max(80).optional().nullable(),
  leadDate: z.string().trim().optional().nullable(),
  status: z.enum(leadStatuses).optional(),
  followUpDate: z.string().trim().optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
  consentConfirmed: z.boolean().optional(),
});

export const dailyReportSchema = z.object({
  reportDate: z.string().trim().min(1, 'Report date is required'),
  totalCalls: z.coerce.number().int().min(0).max(100000),
  answeredCalls: z.coerce.number().int().min(0).max(100000),
  notAnsweredCalls: z.coerce.number().int().min(0).max(100000).optional(),
  interestedCustomers: z.coerce.number().int().min(0).max(100000).default(0),
  followUps: z.coerce.number().int().min(0).max(100000).default(0),
  newLeads: z.coerce.number().int().min(0).max(100000).default(0),
  remarks: z.string().trim().max(2000).optional().nullable(),
});

export function firstZodError(err: z.ZodError): string {
  const issue = err.issues[0];
  return issue ? issue.message : 'Invalid input';
}
