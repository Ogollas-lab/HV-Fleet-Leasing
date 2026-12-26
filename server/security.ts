import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import type {
  AuthenticatedUser,
  PermissionKey,
  SupportSessionInfo,
  UserRole,
} from './types.ts';

const RUNTIME_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');
const SESSION_COOKIE_NAME = 'hv_fleet_session';
const CSRF_COOKIE_NAME = 'hv_fleet_csrf';
const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8-hour shift session

function getSessionSecret(): string {
  return process.env.SESSION_SECRET || RUNTIME_FALLBACK_SECRET;
}

export function isDemoToolsEnabled(): boolean {
  return process.env.NODE_ENV !== 'production' && process.env.ENABLE_DEMO_TOOLS === 'true';
}

export function validateStrongPassword(password: string): string | null {
  if (typeof password !== 'string' || password.length < 10) {
    return 'Password must be at least 10 characters long.';
  }
  if (!/[A-Z]/.test(password)) {
    return 'Password must include at least one uppercase letter.';
  }
  if (!/[a-z]/.test(password)) {
    return 'Password must include at least one lowercase letter.';
  }
  if (!/[0-9]/.test(password)) {
    return 'Password must include at least one number.';
  }
  if (!/[^A-Za-z0-9]/.test(password)) {
    return 'Password must include at least one special character.';
  }
  return null;
}

export function generateTemporaryPassword(length = 14): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%^&*-_';
  const all = upper + lower + digits + symbols;

  const chars: string[] = [
    upper[crypto.randomInt(upper.length)],
    lower[crypto.randomInt(lower.length)],
    digits[crypto.randomInt(digits.length)],
    symbols[crypto.randomInt(symbols.length)],
  ];

  while (chars.length < Math.max(12, length)) {
    chars.push(all[crypto.randomInt(all.length)]);
  }

  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }

  return chars.join('');
}

export function timingSafeEqualStrings(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

// RFC 6238 / RFC 4226 Base32 TOTP (zero external dependencies)
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function encodeBase32(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function decodeBase32(input: string): Buffer {
  const cleaned = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(char);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpSecret(): string {
  return encodeBase32(crypto.randomBytes(20));
}

export function buildOtpAuthUri(username: string, secret: string, issuer = 'Dragonkite Kenya Ltd'): string {
  const label = encodeURIComponent(`${issuer}:${username}`);
  const iss = encodeURIComponent(issuer);
  return `otpauth://totp/${label}?secret=${encodeURIComponent(secret)}&issuer=${iss}&algorithm=SHA1&digits=6&period=30`;
}

export function generateTotpCode(secret: string, timeMs = Date.now()): string {
  const key = decodeBase32(secret);
  const counter = Math.floor(timeMs / 1000 / 30);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter), 0);
  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(binary % 1_000_000).padStart(6, '0');
}

export function verifyTotpCode(secret: string | null | undefined, code: string | undefined, windowSteps = 1): boolean {
  if (!secret || !code) return false;
  const cleanedCode = code.trim().replace(/\s+/g, '');
  if (!/^\d{6}$/.test(cleanedCode)) return false;
  const now = Date.now();
  for (let step = -windowSteps; step <= windowSteps; step += 1) {
    const candidate = generateTotpCode(secret, now + step * 30_000);
    if (timingSafeEqualStrings(candidate, cleanedCode)) {
      return true;
    }
  }
  return false;
}

export const ROLE_PERMISSIONS: Record<UserRole, PermissionKey[]> = {
  ADMIN: [
    'view_vehicles',
    'manage_vehicles',
    'view_clients',
    'manage_clients',
    'view_bookings',
    'manage_bookings',
    'manage_leases',
    'record_payments',
    'verify_payments',
    'view_financials',
    'manage_expenses',
    'manage_owner_contracts',
    'view_profitability',
    'manage_maintenance',
    'manage_incidents',
    'manage_users',
    'revoke_user_sessions',
    'view_audit_logs',
    'manage_decisions',
    'manage_demo_data',
    'reset_demo_data',
  ],
  EMPLOYEE: [
    'view_vehicles',
    'manage_vehicles',
    'view_clients',
    'manage_clients',
    'view_bookings',
    'manage_bookings',
    'manage_leases',
    'record_payments',
    'manage_maintenance',
    'manage_incidents',
  ],
  PLATFORM_DEVELOPER: [
    'view_vehicles',
    'manage_vehicles',
    'view_clients',
    'manage_clients',
    'view_bookings',
    'manage_bookings',
    'manage_leases',
    'record_payments',
    'verify_payments',
    'view_financials',
    'manage_expenses',
    'manage_owner_contracts',
    'view_profitability',
    'manage_maintenance',
    'manage_incidents',
    'manage_users',
    'revoke_user_sessions',
    'view_audit_logs',
    'manage_decisions',
    'manage_demo_data',
    'reset_demo_data',
    'manage_platform_access',
    'manage_platform_diagnostics',
  ],
};

export interface PermissionDefinition {
  key: PermissionKey;
  label: string;
  group: 'OPERATIONS' | 'CONFIDENTIAL_FINANCE' | 'GOVERNANCE' | 'PLATFORM';
  description: string;
  sensitive: boolean;
}

export const PERMISSION_CATALOG: PermissionDefinition[] = [
  { key: 'view_vehicles', label: 'View Fleet Vehicles', group: 'OPERATIONS', description: 'Inspect vehicle register, statuses, and service schedules.', sensitive: false },
  { key: 'manage_vehicles', label: 'Manage Fleet Vehicles', group: 'OPERATIONS', description: 'Register vehicles and update non-locked vehicle operational status.', sensitive: false },
  { key: 'view_clients', label: 'View Clients', group: 'OPERATIONS', description: 'Access client profiles, contacts, and lease history.', sensitive: false },
  { key: 'manage_clients', label: 'Manage Clients', group: 'OPERATIONS', description: 'Register and update client records and operational notes.', sensitive: false },
  { key: 'view_bookings', label: 'View Bookings & Leases', group: 'OPERATIONS', description: 'Inspect reservation schedules and active lease timelines.', sensitive: false },
  { key: 'manage_bookings', label: 'Manage Bookings', group: 'OPERATIONS', description: 'Create, confirm, or cancel client vehicle bookings.', sensitive: false },
  { key: 'manage_leases', label: 'Activate & Return Leases', group: 'OPERATIONS', description: 'Convert bookings to leases, record returns, and run inspections.', sensitive: false },
  { key: 'record_payments', label: 'Record Payments', group: 'OPERATIONS', description: 'Log unverified M-Pesa or bank payment references from clients.', sensitive: false },
  { key: 'manage_maintenance', label: 'Manage Maintenance', group: 'OPERATIONS', description: 'Schedule and complete servicing, repairs, and renewals.', sensitive: false },
  { key: 'manage_incidents', label: 'Manage Incidents', group: 'OPERATIONS', description: 'Record and track damage, speeding, or overdue incidents.', sensitive: false },
  { key: 'verify_payments', label: 'Verify & Adjust Payments', group: 'CONFIDENTIAL_FINANCE', description: 'Verify unconfirmed payments and issue reversals/adjustments.', sensitive: true },
  { key: 'view_financials', label: 'View Financial Ledgers', group: 'CONFIDENTIAL_FINANCE', description: 'Access business revenue, balances, and expense totals.', sensitive: true },
  { key: 'manage_expenses', label: 'Manage Expenses', group: 'CONFIDENTIAL_FINANCE', description: 'Record and reverse vehicle or operating expenses.', sensitive: true },
  { key: 'manage_owner_contracts', label: 'Manage Owners & Payouts', group: 'CONFIDENTIAL_FINANCE', description: 'View and modify confidential owner agreements and payouts.', sensitive: true },
  { key: 'view_profitability', label: 'View Net Profitability', group: 'CONFIDENTIAL_FINANCE', description: 'Access per-vehicle net contribution and loan balances.', sensitive: true },
  { key: 'manage_users', label: 'Manage Staff & RBAC', group: 'GOVERNANCE', description: 'Create employee/admin accounts, assign roles, reset passwords, and toggle access.', sensitive: true },
  { key: 'revoke_user_sessions', label: 'Revoke User Sessions', group: 'GOVERNANCE', description: 'Force-terminate active login sessions for company users.', sensitive: true },
  { key: 'view_audit_logs', label: 'View Immutable Audit Trail', group: 'GOVERNANCE', description: 'Inspect security events, actor snapshots, and JSON diffs.', sensitive: false },
  { key: 'manage_decisions', label: 'Manage Business Rules & Decisions', group: 'GOVERNANCE', description: 'Review, update, approve, or log governance policy decisions.', sensitive: true },
  { key: 'manage_demo_data', label: 'Manage Demo Records', group: 'GOVERNANCE', description: 'Create, update, and selectively clear demonstration records.', sensitive: false },
  { key: 'reset_demo_data', label: 'Reset Baseline Demo Data', group: 'GOVERNANCE', description: 'Review demo dataset status and restore baseline demonstration records.', sensitive: false },
  { key: 'manage_platform_access', label: 'Manage Organisation Access & Billing', group: 'PLATFORM', description: 'Control payment notices, suspension, reactivation, and support sessions.', sensitive: true },
  { key: 'manage_platform_diagnostics', label: 'Platform System Diagnostics', group: 'PLATFORM', description: 'Inspect database health, RLS readiness, and technical configuration.', sensitive: true },
];

const VALID_PERMISSION_SET = new Set<PermissionKey>(PERMISSION_CATALOG.map((p) => p.key));

export function validatePermissionList(input: unknown): PermissionKey[] | null {
  if (!Array.isArray(input)) return null;
  const deduped = new Set<PermissionKey>();
  for (const item of input) {
    if (typeof item === 'string' && VALID_PERMISSION_SET.has(item as PermissionKey)) {
      deduped.add(item as PermissionKey);
    }
  }
  return Array.from(deduped);
}

export function resolveUserPermissions(
  role: UserRole,
  overrideJson: string | null | undefined
): { permissions: PermissionKey[]; hasCustomPermissions: boolean } {
  const defaults = ROLE_PERMISSIONS[role] || [];
  if (!overrideJson) {
    return { permissions: [...defaults], hasCustomPermissions: false };
  }
  try {
    const parsed = JSON.parse(overrideJson);
    const valid = validatePermissionList(parsed);
    if (!valid) {
      return { permissions: [...defaults], hasCustomPermissions: false };
    }
    return { permissions: valid, hasCustomPermissions: true };
  } catch {
    return { permissions: [...defaults], hasCustomPermissions: false };
  }
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (typeof password !== 'string' || typeof storedHash !== 'string') return false;
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex || keyHex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(keyHex)) return false;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

export function simulatePasswordVerification(password: string): void {
  if (typeof password !== 'string') return;
  crypto.scryptSync(password, 'dragonkite-timing-parity-salt', 64);
}

export function hashOpaqueToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

export function generatePasswordResetToken(): { rawToken: string; tokenHash: string } {
  const rawToken = crypto.randomBytes(32).toString('base64url');
  return { rawToken, tokenHash: hashOpaqueToken(rawToken) };
}

export interface SessionPayload {
  uid: number;
  role: UserRole;
  sv: number;
  exp: number;
  nonce: string;
}

export function signSessionToken(userId: number, role: UserRole, sessionVersion = 1): string {
  const payload: SessionPayload = {
    uid: userId,
    role,
    sv: sessionVersion,
    exp: Date.now() + SESSION_TTL_MS,
    nonce: crypto.randomBytes(8).toString('hex'),
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string | undefined): SessionPayload | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (
      !parsed ||
      typeof parsed.uid !== 'number' ||
      typeof parsed.exp !== 'number' ||
      typeof parsed.sv !== 'number'
    ) {
      return null;
    }
    if (Date.now() > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx <= 0) continue;
    const key = pair.slice(0, idx).trim();
    const value = decodeURIComponent(pair.slice(idx + 1).trim());
    result[key] = value;
  }
  return result;
}

export function isHttpsRequest(req: Request): boolean {
  const forwardedProto = req.headers['x-forwarded-proto'];
  const proto = Array.isArray(forwardedProto) ? forwardedProto[0] : forwardedProto;
  return Boolean(
    req.secure ||
      (typeof proto === 'string' && proto.split(',')[0].trim().toLowerCase() === 'https') ||
      process.env.NODE_ENV === 'production'
  );
}

export function setAuthCookies(req: Request, res: Response, token: string): string {
  const csrfToken = crypto.randomBytes(24).toString('hex');
  const isHttps = isHttpsRequest(req);
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: isHttps ? 'none' : 'lax',
    secure: isHttps,
    ...(isHttps ? { partitioned: true } : {}),
    maxAge: SESSION_TTL_MS,
    path: '/',
  });
  res.cookie(CSRF_COOKIE_NAME, csrfToken, {
    httpOnly: false,
    sameSite: isHttps ? 'none' : 'lax',
    secure: isHttps,
    ...(isHttps ? { partitioned: true } : {}),
    maxAge: SESSION_TTL_MS,
    path: '/',
  });
  return csrfToken;
}

export function clearAuthCookies(req: Request, res: Response): void {
  const isHttps = isHttpsRequest(req);
  const opts = {
    path: '/',
    sameSite: (isHttps ? 'none' : 'lax') as 'none' | 'lax',
    secure: isHttps,
    ...(isHttps ? { partitioned: true } : {}),
  };
  res.clearCookie(SESSION_COOKIE_NAME, opts);
  res.clearCookie(CSRF_COOKIE_NAME, opts);
}

export function getBearerTokenFromRequest(req: Request): string | undefined {
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    const token = auth.slice(7).trim();
    return token || undefined;
  }
  return undefined;
}

export function getSessionCookieFromRequest(req: Request): string | undefined {
  const cookies = parseCookies(req.headers.cookie);
  return cookies[SESSION_COOKIE_NAME] || getBearerTokenFromRequest(req);
}

export function validateCsrf(req: Request, res: Response, next: NextFunction): void {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    next();
    return;
  }
  if (
    req.path === '/auth/login' ||
    req.path === '/auth/logout' ||
    req.path === '/auth/setup-admin' ||
    req.path === '/auth/forgot-password' ||
    req.path === '/auth/reset-password' ||
    req.path === '/organisation/submit-payment-notice' ||
    req.path === '/platform/bootstrap-developer' ||
    req.path === '/platform/first-run-setup'
  ) {
    next();
    return;
  }
  const bearerToken = getBearerTokenFromRequest(req);
  if (bearerToken && verifySessionToken(bearerToken)) {
    next();
    return;
  }
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[CSRF_COOKIE_NAME];
  const headerToken = req.headers['x-csrf-token'];
  if (!cookieToken || typeof headerToken !== 'string' || cookieToken !== headerToken) {
    res.status(403).json({
      error: 'CSRF verification failed. Please refresh your session.',
      code: 'CSRF_INVALID',
    });
    return;
  }
  next();
}

export interface RequestWithUser extends Request {
  authUser?: AuthenticatedUser;
  supportSession?: SupportSessionInfo | null;
}

export function hasPermission(user: AuthenticatedUser | undefined, perm: PermissionKey): boolean {
  if (!user) return false;
  return user.permissions.includes(perm);
}

export function requireAuth(req: RequestWithUser, res: Response, next: NextFunction): void {
  if (!req.authUser) {
    res.status(401).json({ error: 'Authentication required.', code: 'UNAUTHENTICATED' });
    return;
  }
  if (!req.authUser.isActive) {
    res.status(403).json({ error: 'Account is deactivated.', code: 'ACCOUNT_DISABLED' });
    return;
  }
  next();
}

export function requirePermission(perm: PermissionKey) {
  return (req: RequestWithUser, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentication required.', code: 'UNAUTHENTICATED' });
      return;
    }
    if (!req.authUser.permissions.includes(perm)) {
      res.status(403).json({
        error: `Access denied. Required permission: ${perm}`,
        code: 'FORBIDDEN',
      });
      return;
    }
    next();
  };
}

export function requireRole(roles: UserRole[]) {
  return (req: RequestWithUser, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentication required.', code: 'UNAUTHENTICATED' });
      return;
    }
    if (!roles.includes(req.authUser.role)) {
      res.status(403).json({
        error: 'Access denied for your current role.',
        code: 'FORBIDDEN',
      });
      return;
    }
    next();
  };
}

// In-memory brute-force protection for login attempts
interface LoginAttemptBucket {
  count: number;
  firstAttemptAt: number;
  lockedUntil: number;
}
const loginAttempts = new Map<string, LoginAttemptBucket>();
export const MAX_FAILED_ATTEMPTS = 5;
const ATTEMPT_WINDOW_MS = 5 * 60 * 1000;
export const LOCKOUT_DURATION_MS = 5 * 60 * 1000;

export function checkLoginRateLimit(key: string): { allowed: boolean; retryAfterSec?: number } {
  const now = Date.now();
  const bucket = loginAttempts.get(key);
  if (!bucket) return { allowed: true };
  if (bucket.lockedUntil > now) {
    return {
      allowed: false,
      retryAfterSec: Math.ceil((bucket.lockedUntil - now) / 1000),
    };
  }
  if (now - bucket.firstAttemptAt > ATTEMPT_WINDOW_MS) {
    loginAttempts.delete(key);
    return { allowed: true };
  }
  return { allowed: true };
}

function pruneExpiredLoginAttempts(now: number): void {
  for (const [entryKey, bucket] of loginAttempts.entries()) {
    const expiredWindow = now - bucket.firstAttemptAt > ATTEMPT_WINDOW_MS;
    const lockExpired = bucket.lockedUntil <= now;
    if (expiredWindow && lockExpired) {
      loginAttempts.delete(entryKey);
    }
  }
}

export function recordLoginFailure(key: string): void {
  const now = Date.now();
  if (loginAttempts.size > 500) {
    pruneExpiredLoginAttempts(now);
  }
  const bucket = loginAttempts.get(key);
  if (!bucket || now - bucket.firstAttemptAt > ATTEMPT_WINDOW_MS) {
    loginAttempts.set(key, { count: 1, firstAttemptAt: now, lockedUntil: 0 });
    return;
  }
  bucket.count += 1;
  if (bucket.count >= MAX_FAILED_ATTEMPTS) {
    bucket.lockedUntil = now + LOCKOUT_DURATION_MS;
  }
}

export function clearLoginFailures(key: string): void {
  loginAttempts.delete(key);
}

export function clearLoginFailuresForUser(username: string): void {
  const suffix = `:${username.trim().toLowerCase()}`;
  for (const key of loginAttempts.keys()) {
    if (key.endsWith(suffix)) {
      loginAttempts.delete(key);
    }
  }
}

// Private document storage & upload validation
const STORAGE_DIR = path.resolve(process.cwd(), 'storage', 'documents');
if (!fs.existsSync(STORAGE_DIR)) {
  fs.mkdirSync(STORAGE_DIR, { recursive: true });
}

const ALLOWED_EXTENSIONS = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.txt']);
const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'text/plain',
]);
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5MB

export function saveValidatedBase64Document(
  originalName: string,
  mimeType: string,
  base64Content: string
): {
  storedFilename: string;
  cleanOriginalName: string;
  byteSize: number;
  mimeType: string;
  normalizedBase64: string;
} {
  const cleanOriginalName = path.basename(originalName).replace(/[^a-zA-Z0-9._-]/g, '_');
  const ext = path.extname(cleanOriginalName).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext) || !ALLOWED_MIME_TYPES.has(mimeType)) {
    throw new Error('Unsupported document format. Allowed: PDF, PNG, JPG, TXT.');
  }

  const rawBase64 = base64Content.includes(',') ? base64Content.split(',')[1] : base64Content;
  const buffer = Buffer.from(rawBase64, 'base64');
  if (buffer.length === 0 || buffer.length > MAX_UPLOAD_BYTES) {
    throw new Error('Document size must be between 1 byte and 5 MB.');
  }

  // Basic magic byte validation for PDF/PNG/JPEG
  if (ext === '.pdf' && buffer.subarray(0, 4).toString('ascii') !== '%PDF') {
    throw new Error('Invalid PDF file signature.');
  }
  if (ext === '.png' && !buffer.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) {
    throw new Error('Invalid PNG file signature.');
  }
  if ((ext === '.jpg' || ext === '.jpeg') && (buffer[0] !== 0xff || buffer[1] !== 0xd8)) {
    throw new Error('Invalid JPEG file signature.');
  }

  const storedFilename = `${crypto.randomUUID()}${ext}`;
  const destPath = path.resolve(STORAGE_DIR, storedFilename);
  fs.writeFileSync(destPath, buffer);

  return {
    storedFilename,
    cleanOriginalName,
    byteSize: buffer.length,
    mimeType,
    normalizedBase64: buffer.toString('base64'),
  };
}

export function getDocumentStoragePath(storedFilename: string): string | null {
  const safeName = path.basename(storedFilename);
  if (!safeName || safeName === '.' || safeName === '..') return null;
  const fullPath = path.resolve(STORAGE_DIR, safeName);
  if (!fullPath.startsWith(STORAGE_DIR + path.sep)) return null;
  if (!fs.existsSync(fullPath)) return null;
  return fullPath;
}
