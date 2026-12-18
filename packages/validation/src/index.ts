import { z } from 'zod';

/** Shared request schemas: used by the API (ZodValidationPipe) and by mobile forms (react-hook-form). */

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export const email = z.string().trim().toLowerCase().email('Enter a valid email address').max(254);
export const password = z
  .string()
  .min(10, 'Use at least 10 characters')
  .max(128)
  .regex(/[A-Za-z]/, 'Include at least one letter')
  .regex(/\d/, 'Include at least one number');

export const registerSchema = z.object({
  email,
  password,
  fullName: z.string().trim().min(2, 'Enter your name').max(100),
  accountType: z.enum(['INDIVIDUAL', 'BUSINESS']).default('INDIVIDUAL'),
  organizationName: z.string().trim().min(2).max(100).optional(),
  timezone: z.string().max(64).optional(),
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({ email, password: z.string().min(1, 'Enter your password').max(128) });
export type LoginInput = z.infer<typeof loginSchema>;

export const refreshSchema = z.object({ refreshToken: z.string().min(20).max(512) });
export const verifyEmailSchema = z.object({ email, code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code') });
export const forgotPasswordSchema = z.object({ email });
export const resetPasswordSchema = z.object({ email, code: z.string().regex(/^\d{6}$/), newPassword: password });
export const changePasswordSchema = z.object({ currentPassword: z.string().min(1), newPassword: password });
export const updateProfileSchema = z.object({
  fullName: z.string().trim().min(2).max(100).optional(),
  phone: z.string().trim().max(32).optional().nullable(),
  timezone: z.string().max(64).optional(),
  language: z.enum(['en', 'hi']).optional(),
  theme: z.enum(['system', 'light', 'dark']).optional(),
  notificationPreferences: z.record(z.boolean()).optional(),
});

// Organizations & members
export const createOrganizationSchema = z.object({
  name: z.string().trim().min(2).max(100),
  timezone: z.string().max(64).default('UTC'),
  industry: z.string().max(64).optional(),
});
export const updateOrganizationSchema = createOrganizationSchema.partial();
export const inviteMemberSchema = z.object({
  email,
  role: z.enum(['MANAGER', 'STAFF']),
  locationIds: z.array(z.string().uuid()).max(100).default([]),
});
export const acceptInvitationSchema = z.object({ token: z.string().min(20).max(200) });
export const updateMemberSchema = z.object({
  role: z.enum(['MANAGER', 'STAFF']).optional(),
  locationIds: z.array(z.string().uuid()).max(100).optional(),
  grantedPermissions: z.array(z.string().max(64)).max(20).optional(),
  revokedPermissions: z.array(z.string().max(64)).max(40).optional(),
});
export const transferOwnershipSchema = z.object({ memberId: z.string().uuid(), password: z.string().min(1) });

// Locations
export const locationSchema = z.object({
  name: z.string().trim().min(1).max(100),
  type: z.enum(['BRANCH', 'BUILDING', 'FLOOR', 'ROOM', 'AREA']),
  parentId: z.string().uuid().nullable().optional(),
  address: z.string().max(300).optional().nullable(),
  timezone: z.string().max(64).optional().nullable(),
});
export const updateLocationSchema = locationSchema.partial();

// Devices
export const registerDeviceSchema = z.object({
  serialNumber: z.string().trim().regex(/^[A-Za-z0-9_-]{3,64}$/, 'Serial numbers use letters, digits, - and _'),
  claimCode: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{8}$/, 'Claim code is 8 letters/digits'),
  name: z.string().trim().min(1).max(80).optional(),
  locationId: z.string().uuid().optional().nullable(),
  manufacturerCode: z.string().max(64).optional(),
  modelCode: z.string().max(64).optional(),
});
export type RegisterDeviceInput = z.infer<typeof registerDeviceSchema>;

/** QR payload format: scentos://pair?serial=XXX&code=YYYYYYYY */
export function parsePairingQr(data: string): { serialNumber: string; claimCode: string } | null {
  const m = /^scentos:\/\/pair\?(.+)$/.exec(data.trim());
  if (!m) return null;
  const params = new Map(m[1].split('&').map((kv) => kv.split('=').map(decodeURIComponent) as [string, string]));
  const serialNumber = params.get('serial');
  const claimCode = params.get('code');
  if (!serialNumber || !claimCode) return null;
  return { serialNumber, claimCode };
}

export const updateDeviceSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  locationId: z.string().uuid().nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
  purchaseDate: z.string().regex(ISO_DATE).nullable().optional(),
  warrantyUntil: z.string().regex(ISO_DATE).nullable().optional(),
  fragranceTypeId: z.string().uuid().nullable().optional(),
});

export const commandSchema = z.object({
  action: z.string().min(1).max(64),
  params: z.record(z.unknown()).default({}),
  idempotencyKey: z.string().min(8).max(100).optional(),
});
export type CommandInput = z.infer<typeof commandSchema>;

// Groups
export const groupSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().max(300).optional().nullable(),
  locationId: z.string().uuid().nullable().optional(),
});
export const groupMembersSchema = z.object({ deviceIds: z.array(z.string().uuid()).min(1).max(500) });

// Schedules
export const scheduleSlotSchema = z
  .object({
    daysOfWeek: z.array(z.number().int().min(1).max(7)).max(7).default([]),
    start: z.string().regex(HHMM, 'Use HH:mm'),
    end: z.string().regex(HHMM, 'Use HH:mm'),
    intensity: z.number().int().min(0).max(100).nullable().optional(),
    mode: z.string().max(32).nullable().optional(),
  })
  .refine((s) => s.start !== s.end, { message: 'Start and end must differ', path: ['end'] });

export const scheduleSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    type: z.enum(['ONE_TIME', 'DAILY', 'WEEKLY']),
    kind: z.enum(['NORMAL', 'HOLIDAY', 'OVERRIDE']).default('NORMAL'),
    executionMode: z.enum(['CLOUD', 'DEVICE']).default('CLOUD'),
    targetType: z.enum(['DEVICE', 'GROUP', 'LOCATION']),
    targetId: z.string().uuid(),
    timezone: z.string().min(1).max(64),
    enabled: z.boolean().default(true),
    startDate: z.string().regex(ISO_DATE).nullable().optional(),
    endDate: z.string().regex(ISO_DATE).nullable().optional(),
    slots: z.array(scheduleSlotSchema).max(24),
    isTemplate: z.boolean().default(false),
    allowConflicts: z.boolean().default(false),
  })
  .refine((s) => s.type !== 'ONE_TIME' || !!s.startDate, { message: 'One-time schedules need a date', path: ['startDate'] })
  .refine((s) => s.kind !== 'NORMAL' || s.slots.length > 0, { message: 'Add at least one time slot', path: ['slots'] })
  .refine((s) => s.type !== 'WEEKLY' || s.slots.every((x) => x.daysOfWeek.length > 0), {
    message: 'Weekly slots need at least one day',
    path: ['slots'],
  })
  .refine((s) => !s.startDate || !s.endDate || s.startDate <= s.endDate, { message: 'End date is before start date', path: ['endDate'] });
export type ScheduleInput = z.infer<typeof scheduleSchema>;

// Fragrance & maintenance
export const fragranceTypeSchema = z.object({
  name: z.string().trim().min(1).max(80),
  family: z.string().max(40).optional().nullable(),
  supplier: z.string().max(80).optional().nullable(),
  notes: z.string().max(500).optional().nullable(),
});
export const refillSchema = z.object({
  deviceId: z.string().uuid(),
  fragranceTypeId: z.string().uuid().nullable().optional(),
  volumeMl: z.number().positive().max(10000),
  cartridgeReplaced: z.boolean().default(false),
  cartridgeCapacityMl: z.number().positive().max(10000).optional(),
  notes: z.string().max(500).optional().nullable(),
  performedAt: z.string().datetime().optional(),
});
export const maintenanceSchema = z.object({
  deviceId: z.string().uuid(),
  type: z.enum(['CLEANING', 'REFILL', 'CARTRIDGE_REPLACEMENT', 'SERVICE', 'REPAIR', 'INSPECTION']),
  notes: z.string().max(1000).optional().nullable(),
  performedAt: z.string().datetime().optional(),
});
export const maintenancePlanSchema = z.object({
  deviceId: z.string().uuid(),
  type: z.enum(['CLEANING', 'REFILL', 'CARTRIDGE_REPLACEMENT', 'SERVICE', 'REPAIR', 'INSPECTION']),
  intervalDays: z.number().int().min(1).max(730),
});
export const supportRequestSchema = z.object({
  deviceId: z.string().uuid().optional().nullable(),
  subject: z.string().trim().min(3).max(120),
  description: z.string().trim().min(3).max(2000),
  severity: z.enum(['INFO', 'WARNING', 'CRITICAL']).default('WARNING'),
});

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  sort: z.string().max(40).optional(),
  order: z.enum(['asc', 'desc']).default('desc'),
  q: z.string().max(100).optional(),
});

export const reportQuerySchema = z.object({
  period: z.enum(['daily', 'weekly', 'monthly']).default('weekly'),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  locationId: z.string().uuid().optional(),
  groupId: z.string().uuid().optional(),
  format: z.enum(['json', 'csv', 'pdf']).default('json'),
});

export { z };
