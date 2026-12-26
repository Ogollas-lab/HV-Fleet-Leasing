import express, { type NextFunction, type RequestHandler, type Response } from 'express';
import {
  clearDemonstrationDataOnly,
  getDatabaseFallbackReason,
  getDb,
  provisionPlatformDeveloperAccount,
  seedDemonstrationData,
} from './db.ts';
import type { AppDatabase, DbClient } from './db-adapter.ts';
import {
  PERMISSION_CATALOG,
  ROLE_PERMISSIONS,
  buildOtpAuthUri,
  checkLoginRateLimit,
  clearAuthCookies,
  clearLoginFailures,
  clearLoginFailuresForUser,
  LOCKOUT_DURATION_MS,
  MAX_FAILED_ATTEMPTS,
  generatePasswordResetToken,
  generateTemporaryPassword,
  generateTotpSecret,
  getDocumentStoragePath,
  getSessionCookieFromRequest,
  hasPermission,
  hashOpaqueToken,
  hashPassword,
  isDemoToolsEnabled,
  parseCookies,
  recordLoginFailure,
  requireAuth,
  requirePermission,
  requireRole,
  resolveUserPermissions,
  saveValidatedBase64Document,
  setAuthCookies,
  signSessionToken,
  simulatePasswordVerification,
  timingSafeEqualStrings,
  validateCsrf,
  validatePermissionList,
  validateStrongPassword,
  verifyPassword,
  verifySessionToken,
  verifyTotpCode,
  type RequestWithUser,
} from './security.ts';
import {
  hasJourneyInput,
  validateJourneyFields,
} from './journey.ts';
import {
  checkVehicleSchedulingConflict,
  computeLeaseFinancials,
  computeVehicleProfitability,
  refreshOperationalStatusesAndNotifications,
  writeAuditLog,
} from './services.ts';
import type {
  AuthenticatedUser,
  OrgAccessPublicInfo,
  OrganisationAccessStatus,
  PermissionKey,
  SupportAccessMode,
  SupportSessionInfo,
  UserRole,
} from './types.ts';

class RouteError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function isUniqueConstraintError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: string }).code;
  if (code === '23505') return true;
  const msg = err instanceof Error ? err.message : '';
  return msg.includes('UNIQUE');
}

function asyncHandler(
  fn: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void> | void
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req as RequestWithUser, res, next)).catch((err) => {
      if (err instanceof RouteError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      next(err);
    });
  };
}

interface OrgAccessControlRow {
  id: number;
  organisation_name: string;
  access_status: OrganisationAccessStatus;
  billing_status_note: string | null;
  payment_policy_summary: string | null;
  agreed_amount_ksh: number | null;
  payment_due_date: string | null;
  grace_period_days: number;
  grace_period_ends_at: string | null;
  payment_reference: string | null;
  notice_sent_at: string | null;
  suspension_reason: string | null;
  suspended_at: string | null;
  reactivated_at: string | null;
  support_contact_email: string | null;
  support_contact_phone: string | null;
  updated_by_user_id: number | null;
  updated_by_username: string | null;
  updated_at: string | null;
}

const VALID_ORG_ACCESS_STATUSES: OrganisationAccessStatus[] = [
  'ACTIVE',
  'PAYMENT_PENDING',
  'SUSPENDED',
  'REACTIVATION_PENDING',
  'DEACTIVATED',
];

function isOrgSuspendedStatus(status: OrganisationAccessStatus | string): boolean {
  return status === 'SUSPENDED' || status === 'REACTIVATION_PENDING' || status === 'DEACTIVATED';
}

async function getOrgAccessControl(db: AppDatabase): Promise<OrgAccessControlRow> {
  const row = await db.queryOne<OrgAccessControlRow>('SELECT * FROM organisation_access_control WHERE id = 1');
  if (row) return row;
  return {
    id: 1,
    organisation_name: 'Dragonkite Kenya Ltd',
    access_status: 'ACTIVE',
    billing_status_note: 'Organisation account active and in good standing.',
    payment_policy_summary: 'Access is governed by agreed platform billing & maintenance terms.',
    agreed_amount_ksh: null,
    payment_due_date: null,
    grace_period_days: 7,
    grace_period_ends_at: null,
    payment_reference: null,
    notice_sent_at: null,
    suspension_reason: null,
    suspended_at: null,
    reactivated_at: null,
    support_contact_email: process.env.PLATFORM_SUPPORT_EMAIL?.trim() || 'support@dragonkite.platform',
    support_contact_phone: null,
    updated_by_user_id: null,
    updated_by_username: null,
    updated_at: null,
  };
}

function toPublicOrgAccess(row: OrgAccessControlRow): OrgAccessPublicInfo {
  const notice =
    row.access_status === 'SUSPENDED' || row.access_status === 'DEACTIVATED'
      ? row.suspension_reason || row.billing_status_note
      : row.billing_status_note;
  return {
    organisationName: row.organisation_name || 'Dragonkite Kenya Ltd',
    status: row.access_status,
    notice: notice || null,
    paymentPolicySummary: row.payment_policy_summary || null,
    agreedAmountKsh: row.agreed_amount_ksh !== null ? Number(row.agreed_amount_ksh) : null,
    paymentDueDate: row.payment_due_date || null,
    gracePeriodDays: Number(row.grace_period_days ?? 7),
    gracePeriodEndsAt: row.grace_period_ends_at || null,
    paymentReference: row.payment_reference || null,
    supportContactEmail: row.support_contact_email || null,
    supportContactPhone: row.support_contact_phone || null,
    updatedAt: row.updated_at || null,
  };
}

function hasSensitiveAccess(req: RequestWithUser): boolean {
  return req.authUser?.role === 'ADMIN' || req.authUser?.role === 'PLATFORM_DEVELOPER';
}

function assertSupportWritable(req: RequestWithUser, res: Response): boolean {
  if (req.authUser?.role === 'PLATFORM_DEVELOPER' && req.supportSession?.mode === 'READ_ONLY') {
    res.status(403).json({
      error: 'Support session is READ_ONLY. Switch to FULL_TROUBLESHOOTING or revoke the read-only session to perform company data writes.',
      code: 'SUPPORT_READ_ONLY_MODE',
    });
    return false;
  }
  return true;
}

function isUserTemporarilySuspended(suspendedUntil: string | null | undefined): boolean {
  if (!suspendedUntil) return false;
  const ms = Date.parse(suspendedUntil);
  return Number.isFinite(ms) && ms > Date.now();
}

function extractSafeUserAgent(req: RequestWithUser): string | null {
  const ua = req.headers['user-agent'];
  if (typeof ua !== 'string' || !ua.trim()) return null;
  return ua.trim().slice(0, 180);
}

async function createUserSecurityNotification(
  db: DbClient,
  input: {
    userId: number;
    severity: 'INFO' | 'WARNING' | 'CRITICAL';
    eventType: string;
    title: string;
    message: string;
    actorUsername?: string | null;
  }
): Promise<void> {
  await db.run(
    `
    INSERT INTO user_security_notifications (
      user_id, severity, event_type, title, message, actor_username, is_read, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, 0, ?)
    `,
    input.userId,
    input.severity,
    input.eventType,
    input.title.slice(0, 140),
    input.message.slice(0, 600),
    input.actorUsername || null,
    new Date().toISOString()
  );
}

async function recordUserSession(
  db: DbClient,
  input: {
    userId: number;
    token: string;
    sessionVersion: number;
    ipAddress?: string | null;
    userAgent?: string | null;
  }
): Promise<void> {
  const nowIso = new Date().toISOString();
  const expiresIso = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString();
  await db.run(
    `
    INSERT INTO user_sessions (
      user_id, token_hash, session_version, ip_address, user_agent, created_at, last_seen_at, expires_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (token_hash) DO NOTHING
    `,
    input.userId,
    hashOpaqueToken(input.token),
    input.sessionVersion,
    input.ipAddress || null,
    input.userAgent || null,
    nowIso,
    nowIso,
    expiresIso
  );
}

async function revokeAllSessionsForUser(
  db: DbClient,
  userId: number,
  reason: string,
  nowIso = new Date().toISOString()
): Promise<number> {
  const res = await db.run(
    'UPDATE user_sessions SET revoked_at = ?, revoked_reason = ? WHERE user_id = ? AND revoked_at IS NULL',
    nowIso,
    reason,
    userId
  );
  await db.run(
    'UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL',
    nowIso,
    userId
  );
  return Number(res.changes ?? 0);
}

function requireOperationalAccess(
  perm: PermissionKey,
  options?: { write?: boolean; confidential?: boolean }
): RequestHandler {
  return asyncHandler(async (req: RequestWithUser, res, next) => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentication required.', code: 'UNAUTHENTICATED' });
      return;
    }
    if (!req.authUser.isActive) {
      res.status(403).json({ error: 'Account is deactivated.', code: 'ACCOUNT_DISABLED' });
      return;
    }

    if (req.authUser.role === 'PLATFORM_DEVELOPER') {
      const isWrite = options?.write ?? !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
      if (isWrite && req.supportSession?.mode === 'READ_ONLY') {
        res.status(403).json({
          error: 'Support session is READ_ONLY. Switch to FULL_TROUBLESHOOTING or revoke the read-only session to perform operational writes.',
          code: 'SUPPORT_READ_ONLY_MODE',
        });
        return;
      }
      if (options?.confidential && !isWrite) {
        await writeAuditLog(getDb(), {
          user: req.authUser,
          action: 'DEVELOPER_SENSITIVE_DATA_ACCESSED',
          entityType: req.supportSession ? 'SUPPORT_SESSION' : 'SUPER_ADMIN',
          entityId: req.supportSession?.id ?? req.authUser.id,
          contextNote: `Super Admin accessed confidential endpoint ${req.method} ${req.path}${
            req.supportSession ? ` (Reason: ${req.supportSession.reason})` : ''
          }.`,
          ipAddress: req.ip,
        });
      }
      next();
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
  });
}

function requireStaffManagementAccess(options?: { write?: boolean }): RequestHandler {
  return asyncHandler(async (req: RequestWithUser, res, next) => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentication required.', code: 'UNAUTHENTICATED' });
      return;
    }
    if (!req.authUser.isActive) {
      res.status(403).json({ error: 'Account is deactivated.', code: 'ACCOUNT_DISABLED' });
      return;
    }

    if (req.authUser.role === 'PLATFORM_DEVELOPER') {
      const isWrite = options?.write ?? !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
      if (isWrite && req.supportSession?.mode === 'READ_ONLY') {
        res.status(403).json({
          error: 'Support session is READ_ONLY. Switch to FULL_TROUBLESHOOTING or revoke the read-only session to modify staff accounts.',
          code: 'SUPPORT_READ_ONLY_MODE',
        });
        return;
      }
      next();
      return;
    }

    if (req.authUser.role !== 'ADMIN' || !req.authUser.permissions.includes('manage_users')) {
      res.status(403).json({
        error: 'Access denied. Staff & Access management requires Administrator privileges.',
        code: 'FORBIDDEN',
      });
      return;
    }
    next();
  });
}

export function createApiRouter(): express.Router {
  const router = express.Router();

  // Populate req.authUser + supportSession + session_version validation
  router.use(
    asyncHandler(async (req: RequestWithUser, _res, next) => {
      const token = getSessionCookieFromRequest(req);
      const payload = verifySessionToken(token);
      if (payload) {
        const db = getDb();
        const row = await db.queryOne<{
          id: number;
          username: string;
          full_name: string;
          email: string;
          role: UserRole;
          permissions_override_json: string | null;
          is_active: number;
          must_change_password: number;
          session_version: number;
          mfa_enabled: number;
          suspended_until: string | null;
        }>(
          `
          SELECT id, username, full_name, email, role, permissions_override_json,
                 is_active, must_change_password, session_version, mfa_enabled, suspended_until
          FROM users WHERE id = ?
          `,
          payload.uid
        );
        const suspendedActive =
          row && row.role !== 'PLATFORM_DEVELOPER' && isUserTemporarilySuspended(row.suspended_until);
        let sessionRevoked = false;
        if (row && token) {
          const trackedSession = await db.queryOne<{
            id: number;
            revoked_at: string | null;
            expires_at: string;
            last_seen_at: string;
          }>(
            'SELECT id, revoked_at, expires_at, last_seen_at FROM user_sessions WHERE token_hash = ? LIMIT 1',
            hashOpaqueToken(token)
          );
          if (trackedSession) {
            if (trackedSession.revoked_at !== null || Date.parse(trackedSession.expires_at) <= Date.now()) {
              sessionRevoked = true;
            } else if (Date.now() - Date.parse(trackedSession.last_seen_at) > 60_000) {
              void db
                .run('UPDATE user_sessions SET last_seen_at = ? WHERE id = ?', new Date().toISOString(), trackedSession.id)
                .catch(() => {});
            }
          }
        }
        if (
          row &&
          Number(row.is_active) === 1 &&
          !suspendedActive &&
          !sessionRevoked &&
          Number(row.session_version) === Number(payload.sv)
        ) {
          const resolved = resolveUserPermissions(row.role, row.permissions_override_json);
          let supportSession: SupportSessionInfo | null = null;
          if (row.role === 'PLATFORM_DEVELOPER') {
            const nowIso = new Date().toISOString();
            const ssRow = await db.queryOne<{
              id: number;
              mode: SupportAccessMode;
              reason: string;
              ticket_ref: string | null;
              granted_at: string;
              expires_at: string;
            }>(
              `
              SELECT id, mode, reason, ticket_ref, granted_at, expires_at
              FROM platform_support_sessions
              WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?
              ORDER BY id DESC LIMIT 1
              `,
              Number(row.id),
              nowIso
            );
            if (ssRow) {
              supportSession = {
                id: Number(ssRow.id),
                mode: ssRow.mode,
                reason: ssRow.reason,
                ticketRef: ssRow.ticket_ref,
                grantedAt: ssRow.granted_at,
                expiresAt: ssRow.expires_at,
              };
            }
          }
          req.supportSession = supportSession;
          req.authUser = {
            id: Number(row.id),
            username: row.username,
            fullName: row.full_name,
            email: row.email,
            role: row.role,
            permissions: resolved.permissions,
            hasCustomPermissions: resolved.hasCustomPermissions,
            isActive: true,
            mustChangePassword: Number(row.must_change_password) === 1,
            mfaEnabled: Number(row.mfa_enabled) === 1,
            sessionVersion: Number(row.session_version),
            supportSession,
          };
        }
      }
      next();
    })
  );

  // Validate CSRF token on all state-changing routes (after login/logout/public-notice exemptions)
  router.use(validateCsrf);

  // Enforce Organisation Suspension & Mandatory First-Login Password Change gates
  router.use(
    asyncHandler(async (req: RequestWithUser, res, next) => {
      const publicPaths = new Set([
        '/health',
        '/auth/bootstrap-status',
        '/auth/login',
        '/auth/logout',
        '/auth/setup-admin',
        '/auth/forgot-password',
        '/auth/reset-password',
        '/organisation/submit-payment-notice',
        '/platform/bootstrap-developer',
        '/platform/first-run-setup',
      ]);
      if (publicPaths.has(req.path)) {
        next();
        return;
      }

      if (req.authUser && req.authUser.role !== 'PLATFORM_DEVELOPER') {
        const orgAccess = await getOrgAccessControl(getDb());
        if (isOrgSuspendedStatus(orgAccess.access_status)) {
          res.status(403).json({
            error:
              orgAccess.suspension_reason ||
              orgAccess.billing_status_note ||
              'Organisation access for Dragonkite Kenya Ltd is currently suspended pending billing reconciliation.',
            code: 'ORGANISATION_SUSPENDED',
            orgAccess: toPublicOrgAccess(orgAccess),
          });
          return;
        }
      }

      const passwordGateExempt = new Set(['/auth/me', '/auth/change-password', '/auth/logout']);
      if (req.authUser?.mustChangePassword && !passwordGateExempt.has(req.path)) {
        res.status(403).json({
          error: 'You must update your temporary password before accessing the workspace.',
          code: 'PASSWORD_CHANGE_REQUIRED',
        });
        return;
      }

      next();
    })
  );

  router.get(
    '/health',
    asyncHandler(async (_req, res) => {
      const db = getDb();
      await db.queryOne('SELECT 1 AS ok');
      res.json({
        status: 'ok',
        service: 'dragonkite-management-system',
        company: 'Dragonkite Kenya Ltd',
        databaseEngine: db.dialect,
        fallbackFromPostgres: Boolean(getDatabaseFallbackReason()),
      });
    })
  );

  // ---------------- AUTHENTICATION & FIRST-TIME ADMIN BOOTSTRAP ----------------
  router.get(
    '/auth/bootstrap-status',
    asyncHandler(async (_req, res) => {
      const db = getDb();
      const row = await db.queryOne<{ cnt: number }>(
        "SELECT COUNT(*) as cnt FROM users WHERE role IN ('ADMIN', 'EMPLOYEE')"
      );
      const userCount = Number(row?.cnt ?? 0);
      const devRow = await db.queryOne<{ cnt: number }>(
        "SELECT COUNT(*) as cnt FROM users WHERE role = 'PLATFORM_DEVELOPER'"
      );
      const hasSuperAdmin = Number(devRow?.cnt ?? 0) > 0;
      const provisionTokenSet = Boolean(process.env.PLATFORM_DEVELOPER_PROVISION_TOKEN?.trim());
      const managementSetupAvailable =
        !hasSuperAdmin && (process.env.NODE_ENV !== 'production' || provisionTokenSet);
      const orgAccess = await getOrgAccessControl(db);
      res.json({
        setupRequired: userCount === 0,
        requiresSetupToken: Boolean(process.env.INITIAL_ADMIN_SETUP_TOKEN?.trim()),
        managementSetupAvailable,
        managementSetupRequiresToken: provisionTokenSet,
        demoToolsEnabled: isDemoToolsEnabled(),
        environment: process.env.NODE_ENV === 'production' ? 'production' : 'development',
        orgAccess: toPublicOrgAccess(orgAccess),
      });
    })
  );

  router.post(
    '/auth/setup-admin',
    asyncHandler(async (req: RequestWithUser, res) => {
      const setupRateKey = `setup:${req.ip || 'local'}`;
      const rateCheck = checkLoginRateLimit(setupRateKey);
      if (!rateCheck.allowed) {
        res.status(429).json({
          error: `Too many setup attempts. Try again in ${rateCheck.retryAfterSec} seconds.`,
        });
        return;
      }

      const expectedToken = process.env.INITIAL_ADMIN_SETUP_TOKEN?.trim() || '';
      const b = req.body ?? {};
      if (expectedToken) {
        const providedToken = typeof b.setupToken === 'string' ? b.setupToken.trim() : '';
        if (!providedToken || !timingSafeEqualStrings(providedToken, expectedToken)) {
          recordLoginFailure(setupRateKey);
          res.status(403).json({
            error: 'Valid initial administrator setup token is required.',
            code: 'INVALID_SETUP_TOKEN',
          });
          return;
        }
      }

      const fullName = typeof b.fullName === 'string' ? b.fullName.trim() : '';
      const username = typeof b.username === 'string' ? b.username.trim().toLowerCase() : '';
      const email = typeof b.email === 'string' ? b.email.trim().toLowerCase() : '';
      const password = typeof b.password === 'string' ? b.password : '';

      if (fullName.length < 2) {
        res.status(400).json({ error: 'Administrator full name must be at least 2 characters.' });
        return;
      }
      if (!/^[a-zA-Z0-9._-]{3,32}$/.test(username)) {
        res.status(400).json({ error: 'Username must be 3–32 characters using letters, numbers, dots, hyphens, or underscores.' });
        return;
      }
      if (username === 'stevedev') {
        res.status(400).json({ error: 'That username is reserved for Platform Developer access.' });
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        res.status(400).json({ error: 'A valid work email address is required.' });
        return;
      }
      const passwordError = validateStrongPassword(password);
      if (passwordError) {
        res.status(400).json({ error: passwordError });
        return;
      }

      const db = getDb();
      const orgAccess = await getOrgAccessControl(db);
      if (isOrgSuspendedStatus(orgAccess.access_status)) {
        res.status(403).json({
          error: orgAccess.suspension_reason || 'Organisation onboarding is unavailable while access is suspended.',
          code: 'ORGANISATION_SUSPENDED',
          orgAccess: toPublicOrgAccess(orgAccess),
        });
        return;
      }

      const createdUser = await db.transaction(async (tx) => {
        const countRow = await tx.queryOne<{ cnt: number }>(
          "SELECT COUNT(*) as cnt FROM users WHERE role IN ('ADMIN', 'EMPLOYEE')"
        );
        if (Number(countRow?.cnt ?? 0) > 0) {
          throw new RouteError(403, 'Initial administrator setup has already been completed.');
        }

        const nowIso = new Date().toISOString();
        const insertRes = await tx.run(
          `
          INSERT INTO users (
            username, full_name, email, role, permissions_override_json, password_hash,
            is_active, must_change_password, session_version, last_login_at, updated_at
          )
          VALUES (?, ?, ?, 'ADMIN', NULL, ?, 1, 0, 1, ?, ?)
          `,
          username,
          fullName,
          email,
          hashPassword(password),
          nowIso,
          nowIso
        );

        const newUserId = Number(insertRes.lastInsertRowid);
        const resolved = resolveUserPermissions('ADMIN', null);
        const authUser: AuthenticatedUser = {
          id: newUserId,
          username,
          fullName,
          email,
          role: 'ADMIN',
          permissions: resolved.permissions,
          hasCustomPermissions: resolved.hasCustomPermissions,
          isActive: true,
          mustChangePassword: false,
          mfaEnabled: false,
          sessionVersion: 1,
        };

        await writeAuditLog(tx, {
          user: authUser,
          action: 'INITIAL_ADMIN_SETUP',
          entityType: 'USER',
          entityId: newUserId,
          afterObj: { username, email, role: 'ADMIN' },
          contextNote: 'Completed one-time initial Dragonkite Kenya Ltd Administrator onboarding.',
          ipAddress: req.ip,
        });

        return authUser;
      });

      clearLoginFailures(setupRateKey);
      const token = signSessionToken(createdUser.id, createdUser.role, 1);
      await recordUserSession(db, {
        userId: createdUser.id,
        token,
        sessionVersion: 1,
        ipAddress: req.ip,
        userAgent: extractSafeUserAgent(req),
      });
      const csrfToken = setAuthCookies(req, res, token);

      res.status(201).json({
        user: createdUser,
        orgAccess: toPublicOrgAccess(orgAccess),
        sessionToken: token,
        csrfToken,
      });
    })
  );

  router.post(
    '/auth/login',
    asyncHandler(async (req: RequestWithUser, res) => {
      const { username, password, portal, mfaCode } = req.body ?? {};
      const cleanUser = typeof username === 'string' ? username.trim().toLowerCase() : '';
      const cleanPass = typeof password === 'string' ? password : '';
      const cleanPortal =
        portal === 'EMPLOYEE' || portal === 'ADMIN' || portal === 'PLATFORM_DEVELOPER'
          ? (portal as UserRole)
          : undefined;

      if (!cleanUser || !cleanPass) {
        res.status(400).json({ error: 'Username and password are required.' });
        return;
      }

      const rateKey = `${req.ip || 'local'}:${cleanUser}`;
      const rateCheck = checkLoginRateLimit(rateKey);
      if (!rateCheck.allowed) {
        res.status(429).json({
          error: `Too many failed login attempts. Try again in ${rateCheck.retryAfterSec} seconds.`,
        });
        return;
      }

      const db = getDb();
      const userRow = await db.queryOne<{
        id: number;
        username: string;
        full_name: string;
        email: string;
        role: UserRole;
        permissions_override_json: string | null;
        password_hash: string;
        is_active: number;
        must_change_password: number;
        session_version: number;
        mfa_enabled: number;
        mfa_secret: string | null;
        failed_login_attempts: number;
        locked_until: string | null;
        suspended_until: string | null;
        suspension_reason: string | null;
      }>(
        `
        SELECT id, username, full_name, email, role, permissions_override_json, password_hash,
               is_active, must_change_password, session_version, mfa_enabled, mfa_secret,
               failed_login_attempts, locked_until, suspended_until, suspension_reason
        FROM users WHERE LOWER(username) = ?
        `,
        cleanUser
      );

      if (!userRow) {
        simulatePasswordVerification(cleanPass);
        recordLoginFailure(rateKey);
        console.warn(`[AUTH_FAIL] reason=USER_NOT_FOUND username=${cleanUser} portal=${cleanPortal || 'UNIFIED'}`);
        await writeAuditLog(db, {
          usernameSnapshot: cleanUser,
          roleSnapshot: 'UNKNOWN',
          action: 'AUTH_LOGIN_FAILED',
          entityType: 'USER',
          entityId: null,
          contextNote: 'Invalid credentials submitted.',
          ipAddress: req.ip,
        });
        res.status(401).json({ error: 'Invalid username or password.' });
        return;
      }

      const persistDbLoginFailure = async () => {
        const currentLockMs = userRow.locked_until ? Date.parse(userRow.locked_until) : NaN;
        const lockExpired = Number.isFinite(currentLockMs) && currentLockMs <= Date.now();
        const priorAttempts = lockExpired ? 0 : Number(userRow.failed_login_attempts || 0);
        const nextAttempts = priorAttempts + 1;
        const nextLockedUntil =
          nextAttempts >= MAX_FAILED_ATTEMPTS ? new Date(Date.now() + LOCKOUT_DURATION_MS).toISOString() : null;
        await db.run(
          'UPDATE users SET failed_login_attempts = ?, locked_until = ?, updated_at = ? WHERE id = ?',
          nextAttempts,
          nextLockedUntil,
          new Date().toISOString(),
          userRow.id
        );
        return { nextAttempts, nextLockedUntil };
      };

      const dbLockUntilMs = userRow.locked_until ? Date.parse(userRow.locked_until) : NaN;
      if (Number.isFinite(dbLockUntilMs) && dbLockUntilMs > Date.now()) {
        simulatePasswordVerification(cleanPass);
        const retryAfterSec = Math.max(1, Math.ceil((dbLockUntilMs - Date.now()) / 1000));
        console.warn(`[AUTH_FAIL] reason=ACCOUNT_LOCKED username=${userRow.username} role=${userRow.role}`);
        res.status(429).json({
          error: `Account temporarily locked due to repeated failed attempts. Try again in ${retryAfterSec} seconds.`,
        });
        return;
      }

      if (!verifyPassword(cleanPass, userRow.password_hash)) {
        recordLoginFailure(rateKey);
        const failureState = await persistDbLoginFailure();
        console.warn(`[AUTH_FAIL] reason=INVALID_PASSWORD username=${userRow.username} role=${userRow.role} portal=${cleanPortal || 'UNIFIED'}`);
        await writeAuditLog(db, {
          usernameSnapshot: userRow.username,
          roleSnapshot: userRow.role,
          action: failureState.nextLockedUntil ? 'AUTH_ACCOUNT_LOCKED' : 'AUTH_LOGIN_FAILED',
          entityType: 'USER',
          entityId: userRow.id,
          contextNote: failureState.nextLockedUntil
            ? `Account temporarily locked after ${failureState.nextAttempts} consecutive failed attempts.`
            : 'Invalid credentials submitted.',
          ipAddress: req.ip,
        });
        if (failureState.nextLockedUntil) {
          res.status(429).json({
            error: `Account temporarily locked due to repeated failed attempts. Try again in ${Math.ceil(LOCKOUT_DURATION_MS / 1000)} seconds.`,
          });
          return;
        }
        res.status(401).json({ error: 'Invalid username or password.' });
        return;
      }

      // Company staff remain isolated only when an explicit portal is supplied; verified PLATFORM_DEVELOPER may sign in from any portal while preserving PLATFORM_DEVELOPER role
      if (userRow.role !== 'PLATFORM_DEVELOPER' && cleanPortal && userRow.role !== cleanPortal) {
        console.warn(`[AUTH_FAIL] reason=PORTAL_MISMATCH username=${userRow.username} role=${userRow.role} portal=${cleanPortal}`);
        await writeAuditLog(db, {
          usernameSnapshot: userRow.username,
          roleSnapshot: userRow.role,
          action: 'AUTH_PORTAL_MISMATCH',
          entityType: 'USER',
          entityId: userRow.id,
          contextNote: `Blocked login attempt for role ${userRow.role} via ${cleanPortal} portal.`,
          ipAddress: req.ip,
        });
        res.status(403).json({
          error:
            userRow.role === 'ADMIN'
              ? 'Administrator accounts must sign in using the Administrator login option.'
              : 'Employee accounts must sign in using the Employee login option.',
          code: 'PORTAL_ROLE_MISMATCH',
        });
        return;
      }

      if (Number(userRow.is_active) !== 1) {
        console.warn(`[AUTH_FAIL] reason=ACCOUNT_DISABLED username=${userRow.username} role=${userRow.role}`);
        await writeAuditLog(db, {
          usernameSnapshot: userRow.username,
          roleSnapshot: userRow.role,
          action: 'AUTH_LOGIN_BLOCKED_DISABLED',
          entityType: 'USER',
          entityId: userRow.id,
          contextNote: 'Blocked login attempt on disabled account.',
          ipAddress: req.ip,
        });
        res.status(403).json({
          error: userRow.suspension_reason
            ? `This account has been disabled: ${userRow.suspension_reason}`
            : 'This user account has been deactivated by an Administrator.',
          code: 'ACCOUNT_DISABLED',
        });
        return;
      }

      if (userRow.role !== 'PLATFORM_DEVELOPER' && userRow.suspended_until) {
        if (isUserTemporarilySuspended(userRow.suspended_until)) {
          console.warn(`[AUTH_FAIL] reason=ACCOUNT_SUSPENDED username=${userRow.username} role=${userRow.role}`);
          await writeAuditLog(db, {
            usernameSnapshot: userRow.username,
            roleSnapshot: userRow.role,
            action: 'AUTH_LOGIN_BLOCKED_SUSPENDED',
            entityType: 'USER',
            entityId: userRow.id,
            contextNote: `Blocked login attempt while temporarily suspended until ${userRow.suspended_until}.`,
            ipAddress: req.ip,
          });
          res.status(403).json({
            error: `Your account is temporarily suspended until ${new Date(userRow.suspended_until).toLocaleString()}.${
              userRow.suspension_reason ? ` Reason: ${userRow.suspension_reason}` : ''
            }`,
            code: 'ACCOUNT_SUSPENDED',
          });
          return;
        }
        // Automatically lift expired temporary suspension
        await db.run(
          'UPDATE users SET suspended_until = NULL, suspension_reason = NULL, updated_at = ? WHERE id = ?',
          new Date().toISOString(),
          userRow.id
        );
      }

      const orgAccess = await getOrgAccessControl(db);
      if (userRow.role !== 'PLATFORM_DEVELOPER' && isOrgSuspendedStatus(orgAccess.access_status)) {
        await writeAuditLog(db, {
          usernameSnapshot: userRow.username,
          roleSnapshot: userRow.role,
          action: 'AUTH_BLOCKED_ORG_SUSPENDED',
          entityType: 'ORGANISATION_ACCESS',
          entityId: '1',
          contextNote: `Blocked ${userRow.role} login while organisation access status is ${orgAccess.access_status}.`,
          ipAddress: req.ip,
        });
        res.status(403).json({
          error:
            orgAccess.suspension_reason ||
            orgAccess.billing_status_note ||
            'Organisation access for Dragonkite Kenya Ltd is currently suspended pending billing reconciliation.',
          code: 'ORGANISATION_SUSPENDED',
          orgAccess: toPublicOrgAccess(orgAccess),
        });
        return;
      }

      if (Number(userRow.mfa_enabled) === 1) {
        const cleanMfa = typeof mfaCode === 'string' ? mfaCode.trim() : '';
        if (!cleanMfa) {
          res.status(401).json({
            error: 'Multi-factor authentication verification code is required.',
            code: 'MFA_REQUIRED',
            mfaRequired: true,
          });
          return;
        }
        if (!verifyTotpCode(userRow.mfa_secret, cleanMfa)) {
          recordLoginFailure(rateKey);
          const failureState = await persistDbLoginFailure();
          console.warn(`[AUTH_FAIL] reason=MFA_INVALID username=${userRow.username} role=${userRow.role}`);
          await writeAuditLog(db, {
            usernameSnapshot: userRow.username,
            roleSnapshot: userRow.role,
            action: failureState.nextLockedUntil ? 'AUTH_ACCOUNT_LOCKED' : 'AUTH_MFA_FAILED',
            entityType: 'USER',
            entityId: userRow.id,
            contextNote: failureState.nextLockedUntil
              ? `Account temporarily locked after ${failureState.nextAttempts} failed MFA attempts.`
              : 'Invalid 6-digit MFA code.',
            ipAddress: req.ip,
          });
          if (failureState.nextLockedUntil) {
            res.status(429).json({
              error: `Account temporarily locked due to repeated failed attempts. Try again in ${Math.ceil(LOCKOUT_DURATION_MS / 1000)} seconds.`,
            });
            return;
          }
          res.status(401).json({
            error: 'Invalid 6-digit authentication code.',
            code: 'MFA_INVALID',
            mfaRequired: true,
          });
          return;
        }
      }

      clearLoginFailures(rateKey);
      const nowIso = new Date().toISOString();
      await db.run(
        'UPDATE users SET last_login_at = ?, failed_login_attempts = 0, locked_until = NULL WHERE id = ?',
        nowIso,
        userRow.id
      );

      let supportSession: SupportSessionInfo | null = null;
      if (userRow.role === 'PLATFORM_DEVELOPER') {
        const ssRow = await db.queryOne<{
          id: number;
          mode: SupportAccessMode;
          reason: string;
          ticket_ref: string | null;
          granted_at: string;
          expires_at: string;
        }>(
          `
          SELECT id, mode, reason, ticket_ref, granted_at, expires_at
          FROM platform_support_sessions
          WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?
          ORDER BY id DESC LIMIT 1
          `,
          Number(userRow.id),
          nowIso
        );
        if (ssRow) {
          supportSession = {
            id: Number(ssRow.id),
            mode: ssRow.mode,
            reason: ssRow.reason,
            ticketRef: ssRow.ticket_ref,
            grantedAt: ssRow.granted_at,
            expiresAt: ssRow.expires_at,
          };
        }
      }

      const resolvedLoginPerms = resolveUserPermissions(userRow.role, userRow.permissions_override_json);
      const sessionVersion = Number(userRow.session_version || 1);
      const authUser: AuthenticatedUser = {
        id: Number(userRow.id),
        username: userRow.username,
        fullName: userRow.full_name,
        email: userRow.email,
        role: userRow.role,
        permissions: resolvedLoginPerms.permissions,
        hasCustomPermissions: resolvedLoginPerms.hasCustomPermissions,
        isActive: true,
        mustChangePassword: Number(userRow.must_change_password) === 1,
        mfaEnabled: Number(userRow.mfa_enabled) === 1,
        sessionVersion,
        supportSession,
      };

      const token = signSessionToken(Number(userRow.id), userRow.role, sessionVersion);
      await recordUserSession(db, {
        userId: Number(userRow.id),
        token,
        sessionVersion,
        ipAddress: req.ip,
        userAgent: extractSafeUserAgent(req),
      });
      const csrfToken = setAuthCookies(req, res, token);

      await writeAuditLog(db, {
        user: authUser,
        action: 'AUTH_LOGIN_SUCCESS',
        entityType: 'USER',
        entityId: userRow.id,
        contextNote: `Signed in as ${userRow.role} via ${cleanPortal || userRow.role} portal.`,
        ipAddress: req.ip,
      });

      res.json({
        user: authUser,
        loginPortal: cleanPortal || userRow.role,
        orgAccess: toPublicOrgAccess(orgAccess),
        sessionToken: token,
        csrfToken,
      });
    })
  );

  router.post(
    '/auth/logout',
    asyncHandler(async (req: RequestWithUser, res) => {
      const db = getDb();
      const rawToken = getSessionCookieFromRequest(req);
      if (rawToken) {
        await db
          .run(
            'UPDATE user_sessions SET revoked_at = ?, revoked_reason = ? WHERE token_hash = ? AND revoked_at IS NULL',
            new Date().toISOString(),
            'USER_LOGOUT',
            hashOpaqueToken(rawToken)
          )
          .catch(() => {});
      }
      if (req.authUser) {
        await writeAuditLog(db, {
          user: req.authUser,
          action: 'AUTH_LOGOUT',
          entityType: 'USER',
          entityId: req.authUser.id,
          contextNote: 'User signed out.',
          ipAddress: req.ip,
        });
      }
      clearAuthCookies(req, res);
      res.json({ ok: true });
    })
  );

  router.get(
    '/auth/me',
    asyncHandler(async (req: RequestWithUser, res) => {
      if (!req.authUser) {
        res.status(401).json({ error: 'Not authenticated.' });
        return;
      }
      const orgAccess = await getOrgAccessControl(getDb());
      const cookies = parseCookies(req.headers.cookie);
      res.json({
        user: req.authUser,
        orgAccess: toPublicOrgAccess(orgAccess),
        ...(cookies.hv_fleet_csrf ? { csrfToken: cookies.hv_fleet_csrf } : {}),
      });
    })
  );

  router.post(
    '/auth/change-password',
    requireAuth,
    asyncHandler(async (req: RequestWithUser, res) => {
      const { currentPassword, newPassword } = req.body ?? {};
      if (typeof currentPassword !== 'string' || typeof newPassword !== 'string') {
        res.status(400).json({ error: 'Current password and new password are required.' });
        return;
      }
      const pwError = validateStrongPassword(newPassword);
      if (pwError) {
        res.status(400).json({ error: pwError });
        return;
      }
      const db = getDb();
      const row = await db.queryOne<{ password_hash: string; session_version: number }>(
        'SELECT password_hash, session_version FROM users WHERE id = ?',
        req.authUser!.id
      );
      if (!row || !verifyPassword(currentPassword, row.password_hash)) {
        res.status(400).json({ error: 'Current password is incorrect.' });
        return;
      }
      if (verifyPassword(newPassword, row.password_hash)) {
        res.status(400).json({ error: 'New password must be different from your current/temporary password.' });
        return;
      }

      const nextVersion = Number(row.session_version || 1) + 1;
      const nowIso = new Date().toISOString();
      const token = signSessionToken(req.authUser!.id, req.authUser!.role, nextVersion);
      await db.transaction(async (tx) => {
        await tx.run(
          `
          UPDATE users
          SET password_hash = ?, must_change_password = 0, session_version = ?, updated_at = ?
          WHERE id = ?
          `,
          hashPassword(newPassword),
          nextVersion,
          nowIso,
          req.authUser!.id
        );
        await revokeAllSessionsForUser(tx, req.authUser!.id, 'PASSWORD_CHANGED', nowIso);
        await recordUserSession(tx, {
          userId: req.authUser!.id,
          token,
          sessionVersion: nextVersion,
          ipAddress: req.ip,
          userAgent: extractSafeUserAgent(req),
        });
      });

      const csrfToken = setAuthCookies(req, res, token);

      await writeAuditLog(db, {
        user: req.authUser,
        action: 'AUTH_PASSWORD_CHANGED',
        entityType: 'USER',
        entityId: req.authUser!.id,
        contextNote: 'Password updated and prior sessions invalidated.',
        ipAddress: req.ip,
      });

      res.json({
        ok: true,
        user: { ...req.authUser!, mustChangePassword: false, sessionVersion: nextVersion },
        sessionToken: token,
        csrfToken,
      });
    })
  );

  // Self-service permitted profile details update (full name & email only — never role/status/permissions)
  router.patch(
    '/auth/profile',
    requireAuth,
    asyncHandler(async (req: RequestWithUser, res) => {
      const b = req.body ?? {};
      const nextFullName = typeof b.fullName === 'string' ? b.fullName.trim() : req.authUser!.fullName;
      const nextEmail = typeof b.email === 'string' ? b.email.trim().toLowerCase() : req.authUser!.email;

      if (nextFullName.length < 2 || nextFullName.length > 100) {
        res.status(400).json({ error: 'Full name must be between 2 and 100 characters.' });
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
        res.status(400).json({ error: 'Please provide a valid email address.' });
        return;
      }

      const db = getDb();
      const dup = await db.queryOne<{ id: number }>(
        'SELECT id FROM users WHERE LOWER(email) = ? AND id != ? LIMIT 1',
        nextEmail,
        req.authUser!.id
      );
      if (dup) {
        res.status(409).json({ error: 'That email address is already used by another account.' });
        return;
      }

      await db.run(
        'UPDATE users SET full_name = ?, email = ?, updated_at = ? WHERE id = ?',
        nextFullName,
        nextEmail,
        new Date().toISOString(),
        req.authUser!.id
      );

      await createUserSecurityNotification(db, {
        userId: req.authUser!.id,
        severity: 'INFO',
        eventType: 'PROFILE_UPDATED',
        title: 'Account Details Updated',
        message: 'Your account profile name/email details were updated.',
        actorUsername: req.authUser!.username,
      });

      await writeAuditLog(db, {
        user: req.authUser,
        action: 'AUTH_PROFILE_UPDATED',
        entityType: 'USER',
        entityId: req.authUser!.id,
        beforeObj: { fullName: req.authUser!.fullName, email: req.authUser!.email },
        afterObj: { fullName: nextFullName, email: nextEmail },
        contextNote: `User @${req.authUser!.username} updated permitted account details.`,
        ipAddress: req.ip,
      });

      res.json({
        ok: true,
        user: { ...req.authUser!, fullName: nextFullName, email: nextEmail },
      });
    })
  );

  // ---------------- PASSWORD RECOVERY (NON-ENUMERATING, HASHED SINGLE-USE TOKEN) ----------------
  router.post(
    '/auth/forgot-password',
    asyncHandler(async (req: RequestWithUser, res) => {
      const rawIdentifier =
        typeof req.body?.identifier === 'string' ? req.body.identifier.trim().toLowerCase() : '';
      if (!rawIdentifier || rawIdentifier.length < 2) {
        res.status(400).json({ error: 'Please enter your username or registered email address.' });
        return;
      }

      const rateKey = `reset-req:${req.ip || 'local'}:${rawIdentifier}`;
      const rateCheck = checkLoginRateLimit(rateKey);
      if (!rateCheck.allowed) {
        res.status(429).json({
          error: `Too many recovery requests. Try again in ${rateCheck.retryAfterSec} seconds.`,
        });
        return;
      }
      recordLoginFailure(rateKey);

      const genericMessage =
        'If an active account matches those details, a recovery token has been prepared. If your team does not use automated email delivery, contact your Dragonkite Kenya Ltd Administrator for an instant temporary password.';

      const db = getDb();
      const userRow = await db.queryOne<{
        id: number;
        username: string;
        email: string;
        role: UserRole;
        is_active: number;
      }>(
        'SELECT id, username, email, role, is_active FROM users WHERE (LOWER(username) = ? OR LOWER(email) = ?) AND is_active = 1 LIMIT 1',
        rawIdentifier,
        rawIdentifier
      );

      if (userRow) {
        const nowIso = new Date().toISOString();
        const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString(); // 30 minutes
        const { rawToken, tokenHash } = generatePasswordResetToken();

        await db.transaction(async (tx) => {
          await tx.run(
            'UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL',
            nowIso,
            userRow.id
          );
          await tx.run(
            `
            INSERT INTO password_reset_tokens (user_id, token_hash, expires_at, requested_ip, created_at)
            VALUES (?, ?, ?, ?, ?)
            `,
            userRow.id,
            tokenHash,
            expiresAt,
            req.ip || 'local',
            nowIso
          );
          await writeAuditLog(tx, {
            usernameSnapshot: userRow.username,
            roleSnapshot: userRow.role,
            action: 'AUTH_PASSWORD_RESET_REQUESTED',
            entityType: 'USER',
            entityId: userRow.id,
            contextNote: 'Password recovery token issued (30-minute expiry, single-use).',
            ipAddress: req.ip,
          });
        });

        const webhookUrl = process.env.PASSWORD_RESET_WEBHOOK_URL?.trim();
        if (webhookUrl) {
          const baseUrl = (process.env.APP_URL || '').replace(/\/+$/, '');
          const resetUrl = baseUrl ? `${baseUrl}/?resetToken=${encodeURIComponent(rawToken)}` : null;
          fetch(webhookUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              email: userRow.email,
              username: userRow.username,
              resetToken: rawToken,
              resetUrl,
              expiresAt,
            }),
          }).catch(() => {
            console.warn('[PASSWORD_RESET] Webhook dispatch failed; token remains stored hashed.');
          });
        }
      }

      res.json({ ok: true, message: genericMessage });
    })
  );

  router.post(
    '/auth/reset-password',
    asyncHandler(async (req: RequestWithUser, res) => {
      const rateKey = `reset-complete:${req.ip || 'local'}`;
      const rateCheck = checkLoginRateLimit(rateKey);
      if (!rateCheck.allowed) {
        res.status(429).json({
          error: `Too many reset attempts. Try again in ${rateCheck.retryAfterSec} seconds.`,
        });
        return;
      }

      const rawToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
      const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
      if (!rawToken || rawToken.length < 16) {
        recordLoginFailure(rateKey);
        res.status(400).json({ error: 'A valid recovery code is required.' });
        return;
      }
      const pwError = validateStrongPassword(newPassword);
      if (pwError) {
        res.status(400).json({ error: pwError });
        return;
      }

      const db = getDb();
      const tokenHash = hashOpaqueToken(rawToken);
      const nowIso = new Date().toISOString();

      const tokenRow = await db.queryOne<{
        id: number;
        user_id: number;
        expires_at: string;
        used_at: string | null;
        username: string;
        role: UserRole;
        is_active: number;
        session_version: number;
      }>(
        `
        SELECT t.id, t.user_id, t.expires_at, t.used_at,
               u.username, u.role, u.is_active, u.session_version
        FROM password_reset_tokens t
        JOIN users u ON u.id = t.user_id
        WHERE t.token_hash = ?
        LIMIT 1
        `,
        tokenHash
      );

      if (
        !tokenRow ||
        tokenRow.used_at !== null ||
        Number(tokenRow.is_active) !== 1 ||
        Date.parse(tokenRow.expires_at) <= Date.now()
      ) {
        recordLoginFailure(rateKey);
        res.status(400).json({
          error: 'This recovery code is invalid, expired, or has already been used.',
          code: 'INVALID_RESET_TOKEN',
        });
        return;
      }

      const nextVersion = Number(tokenRow.session_version || 1) + 1;
      await db.transaction(async (tx) => {
        await tx.run(
          'UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL',
          nowIso,
          tokenRow.user_id
        );
        await revokeAllSessionsForUser(tx, tokenRow.user_id, 'PASSWORD_RECOVERY_RESET', nowIso);
        await tx.run(
          `
          UPDATE users
          SET password_hash = ?,
              must_change_password = 0,
              session_version = ?,
              failed_login_attempts = 0,
              locked_until = NULL,
              updated_at = ?
          WHERE id = ?
          `,
          hashPassword(newPassword),
          nextVersion,
          nowIso,
          tokenRow.user_id
        );
        await createUserSecurityNotification(tx, {
          userId: tokenRow.user_id,
          severity: 'WARNING',
          eventType: 'PASSWORD_RESET',
          title: 'Password Reset Completed',
          message: 'Your password was reset using a recovery code and all previous sessions were terminated.',
          actorUsername: tokenRow.username,
        });
        await writeAuditLog(tx, {
          usernameSnapshot: tokenRow.username,
          roleSnapshot: tokenRow.role,
          action: 'AUTH_PASSWORD_RESET_COMPLETED',
          entityType: 'USER',
          entityId: tokenRow.user_id,
          contextNote: 'Password reset completed via single-use recovery code; prior sessions revoked.',
          ipAddress: req.ip,
        });
      });

      clearLoginFailures(rateKey);
      clearLoginFailuresForUser(tokenRow.username);
      res.json({
        ok: true,
        message: 'Your password has been updated. You can now sign in with your new password.',
      });
    })
  );

  // ---------------- DASHBOARD ----------------
  router.get(
    '/dashboard',
    requireAuth,
    asyncHandler(async (req: RequestWithUser, res) => {
      const db = getDb();
      await refreshOperationalStatusesAndNotifications(db);
      const user = req.authUser!;

      const statusRows = await db.queryAll<{ status: string; count: number }>(
        'SELECT status, COUNT(*) as count FROM vehicles GROUP BY status'
      );

      const fleetSummary: Record<string, number> = {
        TOTAL: 0,
        AVAILABLE: 0,
        RESERVED: 0,
        LEASED: 0,
        OVERDUE: 0,
        MAINTENANCE: 0,
        REPAIR: 0,
        UNAVAILABLE: 0,
      };
      for (const r of statusRows) {
        const cnt = Number(r.count);
        fleetSummary[r.status] = cnt;
        fleetSummary.TOTAL += cnt;
      }

      const upcomingReturns = await db.queryAll(`
        SELECT l.id, l.lease_ref, l.expected_return_at, l.status, l.agreed_charge_cents,
               v.id as vehicle_id, v.registration_number, v.make, v.model,
               c.id as client_id, c.full_name as client_name, c.phone as client_phone
        FROM leases l
        JOIN vehicles v ON v.id = l.vehicle_id
        JOIN clients c ON c.id = l.client_id
        WHERE l.status IN ('ACTIVE', 'OVERDUE', 'RETURNED_PENDING_INSPECTION')
        ORDER BY l.expected_return_at ASC
      `);

      const upcomingBookings = await db.queryAll(`
        SELECT b.id, b.booking_ref, b.collection_at, b.expected_return_at, b.status, b.agreed_charge_cents,
               v.registration_number, v.make, v.model,
               c.full_name as client_name, c.is_returning
        FROM bookings b
        JOIN vehicles v ON v.id = b.vehicle_id
        JOIN clients c ON c.id = b.client_id
        WHERE b.status IN ('CONFIRMED', 'ENQUIRY')
        ORDER BY b.collection_at ASC
        LIMIT 10
      `);

      const clientCounts = (await db.queryOne<{
        returning_clients: number;
        new_clients: number;
        total_clients: number;
      }>(`
        SELECT
          COALESCE(SUM(CASE WHEN is_returning = 1 THEN 1 ELSE 0 END), 0) as returning_clients,
          COALESCE(SUM(CASE WHEN is_returning = 0 THEN 1 ELSE 0 END), 0) as new_clients,
          COUNT(*) as total_clients
        FROM clients
      `)) ?? { returning_clients: 0, new_clients: 0, total_clients: 0 };

      const upcomingMaintenance = await db.queryAll(`
        SELECT m.id, m.title, m.record_type, m.scheduled_date, m.status,
               v.id as vehicle_id, v.registration_number, v.make, v.model
        FROM maintenance_records m
        JOIN vehicles v ON v.id = m.vehicle_id
        WHERE m.status IN ('UPCOMING', 'IN_PROGRESS')
        ORDER BY m.scheduled_date ASC
        LIMIT 8
      `);

      const insuranceReminders = await db.queryAll(`
        SELECT id, registration_number, make, model, insurance_provider, insurance_expiry_date
        FROM vehicles
        ORDER BY insurance_expiry_date ASC
        LIMIT 6
      `);

      const recentPaymentsOperational = await db.queryAll(`
        SELECT p.id, p.payment_ref, p.amount_paid_cents, p.payment_method, p.external_reference,
               p.verification_status, p.payment_date, c.full_name as client_name, v.registration_number
        FROM payments p
        JOIN clients c ON c.id = p.client_id
        JOIN vehicles v ON v.id = p.vehicle_id
        ORDER BY p.created_at DESC
        LIMIT 6
      `);

      const responsePayload: Record<string, unknown> = {
        role: user.role,
        fleetSummary,
        clientCounts,
        upcomingReturns,
        upcomingBookings,
        upcomingMaintenance,
        insuranceReminders,
        recentPaymentsOperational,
      };

      if (hasSensitiveAccess(req)) {
        if (user.role === 'PLATFORM_DEVELOPER') {
          await writeAuditLog(db, {
            user,
            action: 'DEVELOPER_SENSITIVE_DATA_ACCESSED',
            entityType: req.supportSession ? 'SUPPORT_SESSION' : 'SUPER_ADMIN',
            entityId: req.supportSession?.id ?? user.id,
            contextNote: `Super Admin viewed financial summary on /dashboard${
              req.supportSession ? ` (Reason: ${req.supportSession.reason})` : ''
            }.`,
            ipAddress: req.ip,
          });
        }
        const revenueRow = (await db.queryOne<{
          verified_revenue_cents: number;
          unverified_payments_cents: number;
        }>(`
          SELECT
            COALESCE(SUM(CASE WHEN verification_status = 'VERIFIED' THEN amount_paid_cents ELSE 0 END), 0) as verified_revenue_cents,
            COALESCE(SUM(CASE WHEN verification_status = 'RECORDED_UNVERIFIED' THEN amount_paid_cents ELSE 0 END), 0) as unverified_payments_cents
          FROM payments
        `)) ?? { verified_revenue_cents: 0, unverified_payments_cents: 0 };

        const allLeases = await db.queryAll<{ id: number }>('SELECT id FROM leases');
        let outstandingClientBalancesCents = 0;
        for (const l of allLeases) {
          outstandingClientBalancesCents += (await computeLeaseFinancials(db, Number(l.id))).outstandingBalanceCents;
        }

        const ownerPayRow = (await db.queryOne<{
          owner_balance_due_cents: number;
          owner_total_due_cents: number;
        }>(`
          SELECT
            COALESCE(SUM(amount_due_cents - amount_paid_cents), 0) as owner_balance_due_cents,
            COALESCE(SUM(amount_due_cents), 0) as owner_total_due_cents
          FROM owner_payments
        `)) ?? { owner_balance_due_cents: 0, owner_total_due_cents: 0 };

        const financingRow = (await db.queryOne<{
          outstanding_financing_cents: number;
          monthly_financing_cents: number;
        }>(`
          SELECT
            COALESCE(SUM(outstanding_loan_cents), 0) as outstanding_financing_cents,
            COALESCE(SUM(monthly_financing_cents), 0) as monthly_financing_cents
          FROM vehicle_ownership_arrangements
        `)) ?? { outstanding_financing_cents: 0, monthly_financing_cents: 0 };

        const expensesRow = (await db.queryOne<{
          maintenance_repair_expenses_cents: number;
          total_expenses_cents: number;
        }>(`
          SELECT
            COALESCE(SUM(CASE WHEN is_reversed = 0 AND category IN ('MAINTENANCE', 'REPAIR') THEN amount_cents ELSE 0 END), 0) as maintenance_repair_expenses_cents,
            COALESCE(SUM(CASE WHEN is_reversed = 0 THEN amount_cents ELSE 0 END), 0) as total_expenses_cents
          FROM expenses
        `)) ?? { maintenance_repair_expenses_cents: 0, total_expenses_cents: 0 };

        const vehicles = await db.queryAll<{
          id: number;
          registration_number: string;
          make: string;
          model: string;
        }>('SELECT id, registration_number, make, model FROM vehicles ORDER BY id ASC');

        const vehicleProfitability = await Promise.all(
          vehicles.map(async (v) => ({
            vehicleId: Number(v.id),
            registrationNumber: v.registration_number,
            vehicleName: `${v.make} ${v.model}`,
            ...(await computeVehicleProfitability(db, Number(v.id))),
          }))
        );

        const totalNetContributionCents = vehicleProfitability.reduce((sum, vp) => sum + vp.netContributionCents, 0);

        responsePayload.financialSummary = {
          verifiedRevenueCents: Number(revenueRow.verified_revenue_cents),
          unverifiedPaymentsCents: Number(revenueRow.unverified_payments_cents),
          outstandingClientBalancesCents,
          ownerBalanceDueCents: Number(ownerPayRow.owner_balance_due_cents),
          ownerTotalDueCents: Number(ownerPayRow.owner_total_due_cents),
          outstandingFinancingCents: Number(financingRow.outstanding_financing_cents),
          monthlyFinancingCents: Number(financingRow.monthly_financing_cents),
          maintenanceRepairExpensesCents: Number(expensesRow.maintenance_repair_expenses_cents),
          totalExpensesCents: Number(expensesRow.total_expenses_cents),
          totalNetContributionCents,
        };
        responsePayload.vehicleProfitability = vehicleProfitability;
      }

      if (user.role === 'PLATFORM_DEVELOPER') {
        const auditCount = (await db.queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM audit_logs'))?.cnt ?? 0;
        const openIncidents =
          (await db.queryOne<{ cnt: number }>("SELECT COUNT(*) as cnt FROM incidents WHERE resolution_status != 'RESOLVED'"))?.cnt ?? 0;
        const pendingDecisions =
          (await db.queryOne<{ cnt: number }>("SELECT COUNT(*) as cnt FROM business_decisions WHERE status != 'APPROVED'"))?.cnt ?? 0;
        const orgAccess = await getOrgAccessControl(db);
        responsePayload.technicalSummary = {
          databaseEngine:
            db.dialect === 'postgres'
              ? 'Supabase PostgreSQL (Pooled SSL, RLS Enabled)'
              : 'SQLite (WAL, Foreign Keys Enforced)',
          auditLogCount: Number(auditCount),
          openIncidentsCount: Number(openIncidents),
          unresolvedDecisionsCount: Number(pendingDecisions),
          rbacEnforced: true,
        };
        responsePayload.orgAccess = toPublicOrgAccess(orgAccess);
      }

      res.json(responsePayload);
    })
  );

  // ---------------- VEHICLES ----------------
  router.get(
    '/vehicles',
    requireOperationalAccess('view_vehicles'),
    asyncHandler(async (req: RequestWithUser, res) => {
      const db = getDb();
      await refreshOperationalStatusesAndNotifications(db);

      const statusFilter = typeof req.query.status === 'string' ? req.query.status : '';
      const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';

      let query = `
        SELECT v.*,
          (SELECT l.expected_return_at FROM leases l WHERE l.vehicle_id = v.id AND l.status IN ('ACTIVE', 'OVERDUE') ORDER BY l.id DESC LIMIT 1) as active_expected_return_at,
          (SELECT l.lease_ref FROM leases l WHERE l.vehicle_id = v.id AND l.status IN ('ACTIVE', 'OVERDUE') ORDER BY l.id DESC LIMIT 1) as active_lease_ref,
          (SELECT b.collection_at FROM bookings b WHERE b.vehicle_id = v.id AND b.status = 'CONFIRMED' ORDER BY b.collection_at ASC LIMIT 1) as next_booking_at
        FROM vehicles v
        WHERE 1=1
      `;
      const params: string[] = [];
      if (statusFilter && statusFilter !== 'ALL') {
        query += ' AND v.status = ?';
        params.push(statusFilter);
      }
      if (search) {
        query += ' AND (LOWER(v.registration_number) LIKE ? OR LOWER(v.make) LIKE ? OR LOWER(v.model) LIKE ?)';
        params.push(`%${search}%`, `%${search}%`, `%${search}%`);
      }
      query += ' ORDER BY v.id ASC';

      const rows = await db.queryAll<Record<string, unknown>>(query, ...params);
      const isAdmin = hasSensitiveAccess(req);

      const enriched = await Promise.all(
        rows.map(async (v) => {
          if (!isAdmin) return v;
          const ownership = await db.queryOne(
            `
            SELECT voa.ownership_type, vo.owner_name
            FROM vehicle_ownership_arrangements voa
            LEFT JOIN vehicle_owners vo ON vo.id = voa.owner_id
            WHERE voa.vehicle_id = ?
            `,
            Number(v.id)
          );
          return {
            ...v,
            ownership: ownership || null,
            profitability: await computeVehicleProfitability(db, Number(v.id)),
          };
        })
      );

      res.json({ vehicles: enriched });
    })
  );

  router.get(
    '/vehicles/:id',
    requireOperationalAccess('view_vehicles'),
    asyncHandler(async (req: RequestWithUser, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid vehicle ID.' });
        return;
      }
      const db = getDb();
      const vehicle = await db.queryOne('SELECT * FROM vehicles WHERE id = ?', id);
      if (!vehicle) {
        res.status(404).json({ error: 'Vehicle not found.' });
        return;
      }

      const bookings = await db.queryAll(
        `
        SELECT b.*, c.full_name as client_name
        FROM bookings b JOIN clients c ON c.id = b.client_id
        WHERE b.vehicle_id = ? ORDER BY b.collection_at DESC
        `,
        id
      );

      const leases = await db.queryAll(
        `
        SELECT l.*, c.full_name as client_name
        FROM leases l JOIN clients c ON c.id = l.client_id
        WHERE l.vehicle_id = ? ORDER BY l.collection_at DESC
        `,
        id
      );

      const isAdmin = hasSensitiveAccess(req);

      const maintenance = await db.queryAll(
        `
        SELECT id, vehicle_id, record_type, title, description, mileage_at_service,
               scheduled_date, completed_date, status, created_at
               ${isAdmin ? ', cost_cents' : ''}
        FROM maintenance_records WHERE vehicle_id = ? ORDER BY scheduled_date DESC
        `,
        id
      );

      const inspections = await db.queryAll(
        `
        SELECT i.id, i.vehicle_id, i.lease_id, i.inspection_type, i.mileage_reading,
               i.condition_notes, i.damage_found, i.damage_description, i.inspected_at,
               u.full_name as inspector_name
               ${isAdmin ? ', i.estimated_repair_cost_cents' : ''}
        FROM inspections i
        LEFT JOIN users u ON u.id = i.inspected_by_user_id
        WHERE i.vehicle_id = ? ORDER BY i.inspected_at DESC
        `,
        id
      );

      const incidents = await db.queryAll(
        `
        SELECT inc.*, c.full_name as client_name
        FROM incidents inc
        LEFT JOIN clients c ON c.id = inc.client_id
        WHERE inc.vehicle_id = ? ORDER BY inc.occurred_at DESC
        `,
        id
      );

      const payload: Record<string, unknown> = {
        vehicle,
        bookings,
        leases,
        maintenance,
        inspections,
        incidents,
      };

      if (isAdmin) {
        payload.ownership =
          (await db.queryOne(
            `
            SELECT voa.*, vo.owner_name, vo.contact_phone, vo.contact_email
            FROM vehicle_ownership_arrangements voa
            LEFT JOIN vehicle_owners vo ON vo.id = voa.owner_id
            WHERE voa.vehicle_id = ?
            `,
            id
          )) || null;
        payload.expenses = await db.queryAll('SELECT * FROM expenses WHERE vehicle_id = ? ORDER BY expense_date DESC', id);
        payload.ownerPayments = await db.queryAll(
          `
          SELECT op.*, vo.owner_name
          FROM owner_payments op JOIN vehicle_owners vo ON vo.id = op.owner_id
          WHERE op.vehicle_id = ? ORDER BY op.due_date DESC
          `,
          id
        );
        payload.payments = await db.queryAll(
          `
          SELECT p.*, c.full_name as client_name
          FROM payments p JOIN clients c ON c.id = p.client_id
          WHERE p.vehicle_id = ? ORDER BY p.payment_date DESC
          `,
          id
        );
        payload.profitability = await computeVehicleProfitability(db, id);
      }

      res.json(payload);
    })
  );

  router.post(
    '/vehicles',
    requireOperationalAccess('manage_vehicles', { write: true }),
    asyncHandler(async (req: RequestWithUser, res) => {
      const b = req.body ?? {};
      const reg = typeof b.registrationNumber === 'string' ? b.registrationNumber.trim().toUpperCase() : '';
      const make = typeof b.make === 'string' ? b.make.trim() : '';
      const model = typeof b.model === 'string' ? b.model.trim() : '';
      const year = Number(b.year);
      const vin = typeof b.vinOrChassis === 'string' ? b.vinOrChassis.trim().toUpperCase() : '';
      const category = ['SUV', 'Sedan', 'Crossover', 'Executive'].includes(b.category) ? b.category : 'Sedan';
      const color = typeof b.color === 'string' ? b.color.trim() : '';
      const mileage = b.currentMileage === undefined || b.currentMileage === '' ? 0 : Number(b.currentMileage);
      const dailyRateKsh = b.dailyRateKsh === undefined || b.dailyRateKsh === '' ? 0 : Number(b.dailyRateKsh);
      const dailyRateCents = Math.round(dailyRateKsh * 100);
      const insuranceProvider = typeof b.insuranceProvider === 'string' ? b.insuranceProvider.trim() : '';
      const insurancePolicy = typeof b.insurancePolicyNumber === 'string' ? b.insurancePolicyNumber.trim() : '';
      const insuranceExpiry = typeof b.insuranceExpiryDate === 'string' ? b.insuranceExpiryDate : '';
      const nextServiceDate = typeof b.nextServiceDate === 'string' ? b.nextServiceDate : '';
      const serviceIntervalKm = b.serviceIntervalKm === undefined || b.serviceIntervalKm === '' ? 10000 : Number(b.serviceIntervalKm);

      if (!reg || !make || !model || !vin || !insuranceProvider || !insuranceExpiry || !nextServiceDate) {
        res.status(400).json({ error: 'All mandatory vehicle, VIN, insurance, and service schedule fields are required.' });
        return;
      }
      if (
        !Number.isFinite(mileage) ||
        mileage < 0 ||
        !Number.isFinite(dailyRateCents) ||
        dailyRateCents < 0 ||
        !Number.isFinite(serviceIntervalKm) ||
        serviceIntervalKm <= 0
      ) {
        res.status(400).json({ error: 'Mileage, daily rate, and service interval must be valid non-negative numbers.' });
        return;
      }

      const db = getDb();
      try {
        const result = await db.run(
          `
          INSERT INTO vehicles (
            registration_number, make, model, year, vin_or_chassis, category, color,
            current_mileage, condition_summary, status, daily_rate_cents,
            insurance_provider, insurance_policy_number, insurance_expiry_date,
            service_interval_km, next_service_mileage, next_service_date, is_demo
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'AVAILABLE', ?, ?, ?, ?, ?, ?, ?, 0)
          `,
          reg,
          make,
          model,
          Number.isFinite(year) ? year : new Date().getFullYear(),
          vin,
          category,
          color || 'Unspecified',
          mileage,
          typeof b.conditionSummary === 'string' && b.conditionSummary.trim()
            ? b.conditionSummary.trim()
            : 'Registered in good operational condition',
          dailyRateCents,
          insuranceProvider,
          insurancePolicy || 'PENDING',
          insuranceExpiry,
          serviceIntervalKm,
          mileage + serviceIntervalKm,
          nextServiceDate
        );

        const newId = result.lastInsertRowid;
        await writeAuditLog(db, {
          user: req.authUser,
          action: 'VEHICLE_REGISTERED',
          entityType: 'VEHICLE',
          entityId: newId,
          afterObj: { registrationNumber: reg, make, model, status: 'AVAILABLE' },
          ipAddress: req.ip,
        });

        res.status(201).json({ id: newId });
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          res.status(409).json({ error: 'A vehicle with that registration number or VIN already exists.' });
          return;
        }
        res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to register vehicle.' });
      }
    })
  );

  router.patch(
    '/vehicles/:id',
    requireOperationalAccess('manage_vehicles', { write: true }),
    asyncHandler(async (req: RequestWithUser, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid vehicle ID.' });
        return;
      }
      const db = getDb();
      const existing = await db.queryOne<Record<string, unknown>>('SELECT * FROM vehicles WHERE id = ?', id);
      if (!existing) {
        res.status(404).json({ error: 'Vehicle not found.' });
        return;
      }

      const { status, currentMileage, conditionSummary, insuranceExpiryDate } = req.body ?? {};
      const allowedStatuses = ['AVAILABLE', 'RESERVED', 'LEASED', 'OVERDUE', 'MAINTENANCE', 'REPAIR', 'UNAVAILABLE'];
      const nextStatus = typeof status === 'string' && allowedStatuses.includes(status) ? status : String(existing.status);

      if (nextStatus === 'AVAILABLE' && existing.status !== 'AVAILABLE') {
        const blockingLease = await db.queryOne<{ lease_ref: string; status: string }>(
          `
          SELECT lease_ref, status FROM leases
          WHERE vehicle_id = ? AND status IN ('ACTIVE', 'OVERDUE', 'RETURNED_PENDING_INSPECTION')
          LIMIT 1
          `,
          id
        );

        if (blockingLease) {
          res.status(409).json({
            error: `Cannot mark vehicle AVAILABLE while lease ${blockingLease.lease_ref} is ${blockingLease.status}. Record actual return and complete inspection first.`,
          });
          return;
        }
      }

      const nextMileage =
        currentMileage !== undefined && currentMileage !== null && currentMileage !== ''
          ? Number(currentMileage)
          : Number(existing.current_mileage);
      if (!Number.isFinite(nextMileage) || nextMileage < 0) {
        res.status(400).json({ error: 'Current mileage must be a valid non-negative number.' });
        return;
      }

      await db.run(
        `
        UPDATE vehicles
        SET status = ?, current_mileage = ?, condition_summary = ?, insurance_expiry_date = ?
        WHERE id = ?
        `,
        nextStatus,
        Math.trunc(nextMileage),
        typeof conditionSummary === 'string' ? conditionSummary : String(existing.condition_summary ?? ''),
        typeof insuranceExpiryDate === 'string' ? insuranceExpiryDate : String(existing.insurance_expiry_date ?? ''),
        id
      );

      await writeAuditLog(db, {
        user: req.authUser,
        action: 'VEHICLE_UPDATED',
        entityType: 'VEHICLE',
        entityId: id,
        beforeObj: { status: existing.status, mileage: existing.current_mileage },
        afterObj: { status: nextStatus, mileage: currentMileage ?? existing.current_mileage },
        ipAddress: req.ip,
      });

      res.json({ ok: true });
    })
  );

  // ---------------- CLIENTS ----------------
  router.get(
    '/clients',
    requireOperationalAccess('view_clients'),
    asyncHandler(async (req: RequestWithUser, res) => {
      const db = getDb();
      const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
      const isAdmin = hasSensitiveAccess(req);

      let query = `
        SELECT c.id, c.full_name, c.phone, c.email, c.national_id_or_passport, c.driver_license_no,
               c.address, c.is_returning, c.internal_notes, c.is_demo, c.created_at
               ${isAdmin ? ', c.assessment_summary' : ''},
               (SELECT COUNT(*) FROM leases l WHERE l.client_id = c.id) as total_leases,
               (SELECT COUNT(*) FROM incidents inc WHERE inc.client_id = c.id) as incident_count
        FROM clients c
        WHERE 1=1
      `;
      const params: string[] = [];
      if (search) {
        query += ' AND (LOWER(c.full_name) LIKE ? OR LOWER(c.phone) LIKE ? OR LOWER(c.national_id_or_passport) LIKE ?)';
        params.push(`%${search}%`, `%${search}%`, `%${search}%`);
      }
      query += ' ORDER BY c.id ASC';

      const clients = await db.queryAll<Record<string, unknown>>(query, ...params);
      const enriched = await Promise.all(
        clients.map(async (c) => {
          const leases = await db.queryAll<{ id: number }>('SELECT id FROM leases WHERE client_id = ?', Number(c.id));
          let outstandingBalanceCents = 0;
          for (const l of leases) {
            outstandingBalanceCents += (await computeLeaseFinancials(db, Number(l.id))).outstandingBalanceCents;
          }
          return { ...c, outstandingBalanceCents };
        })
      );

      res.json({ clients: enriched });
    })
  );

  router.get(
    '/clients/:id',
    requireOperationalAccess('view_clients'),
    asyncHandler(async (req: RequestWithUser, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid client ID.' });
        return;
      }
      const db = getDb();
      const isAdmin = hasSensitiveAccess(req);

      const client = await db.queryOne(
        `
        SELECT id, full_name, phone, email, national_id_or_passport, driver_license_no,
               address, is_returning, internal_notes, is_demo, created_at
               ${isAdmin ? ', assessment_summary' : ''}
        FROM clients WHERE id = ?
        `,
        id
      );

      if (!client) {
        res.status(404).json({ error: 'Client not found.' });
        return;
      }

      const bookings = await db.queryAll(
        `
        SELECT b.*, v.registration_number, v.make, v.model
        FROM bookings b JOIN vehicles v ON v.id = b.vehicle_id
        WHERE b.client_id = ? ORDER BY b.collection_at DESC
        `,
        id
      );

      const leases = await db.queryAll<Record<string, unknown>>(
        `
        SELECT l.*, v.registration_number, v.make, v.model
        FROM leases l JOIN vehicles v ON v.id = l.vehicle_id
        WHERE l.client_id = ? ORDER BY l.collection_at DESC
        `,
        id
      );

      const enrichedLeases = await Promise.all(
        leases.map(async (l) => ({
          ...l,
          financials: await computeLeaseFinancials(db, Number(l.id)),
        }))
      );

      const payments = await db.queryAll(
        `
        SELECT p.*, v.registration_number, l.lease_ref
        FROM payments p
        JOIN vehicles v ON v.id = p.vehicle_id
        JOIN leases l ON l.id = p.lease_id
        WHERE p.client_id = ? ORDER BY p.payment_date DESC
        `,
        id
      );

      const incidents = await db.queryAll(
        `
        SELECT inc.*, v.registration_number
        FROM incidents inc JOIN vehicles v ON v.id = inc.vehicle_id
        WHERE inc.client_id = ? ORDER BY inc.occurred_at DESC
        `,
        id
      );

      res.json({ client, bookings, leases: enrichedLeases, payments, incidents });
    })
  );

  router.post(
    '/clients',
    requireOperationalAccess('manage_clients', { write: true }),
    asyncHandler(async (req: RequestWithUser, res) => {
      const b = req.body ?? {};
      const fullName = typeof b.fullName === 'string' ? b.fullName.trim() : '';
      const phone = typeof b.phone === 'string' ? b.phone.trim() : '';
      const nationalId = typeof b.nationalId === 'string' ? b.nationalId.trim().toUpperCase() : '';
      const licenseNo = typeof b.driverLicenseNo === 'string' ? b.driverLicenseNo.trim().toUpperCase() : '';
      const address = typeof b.address === 'string' ? b.address.trim() : '';

      if (!fullName || !phone || !nationalId || !licenseNo) {
        res.status(400).json({ error: 'Full name, phone, national ID/passport, and driver license number are required.' });
        return;
      }

      const db = getDb();
      try {
        const result = await db.run(
          `
          INSERT INTO clients (
            full_name, phone, email, national_id_or_passport, driver_license_no,
            address, is_returning, internal_notes, assessment_summary, is_demo
          ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, 0)
          `,
          fullName,
          phone,
          typeof b.email === 'string' && b.email.trim() ? b.email.trim() : null,
          nationalId,
          licenseNo,
          address || 'Nairobi, Kenya',
          typeof b.internalNotes === 'string' ? b.internalNotes.trim() : null,
          hasSensitiveAccess(req) && typeof b.assessmentSummary === 'string' ? b.assessmentSummary.trim() : null
        );

        const newId = result.lastInsertRowid;
        await writeAuditLog(db, {
          user: req.authUser,
          action: 'CLIENT_CREATED',
          entityType: 'CLIENT',
          entityId: newId,
          afterObj: { fullName, phone, nationalId },
          ipAddress: req.ip,
        });

        res.status(201).json({ id: newId });
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          res.status(409).json({ error: 'A client with that National ID / Passport already exists.' });
          return;
        }
        res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create client.' });
      }
    })
  );

  router.patch(
    '/clients/:id',
    requireOperationalAccess('manage_clients', { write: true }),
    asyncHandler(async (req: RequestWithUser, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid client ID.' });
        return;
      }
      const db = getDb();
      const existing = await db.queryOne<Record<string, unknown>>('SELECT * FROM clients WHERE id = ?', id);
      if (!existing) {
        res.status(404).json({ error: 'Client not found.' });
        return;
      }

      const { phone, email, address, internalNotes, assessmentSummary } = req.body ?? {};
      const nextAssessment =
        hasSensitiveAccess(req) && typeof assessmentSummary === 'string'
          ? assessmentSummary.trim()
          : (existing.assessment_summary as string | null) ?? null;

      await db.run(
        `
        UPDATE clients SET phone = ?, email = ?, address = ?, internal_notes = ?, assessment_summary = ?
        WHERE id = ?
        `,
        typeof phone === 'string' && phone.trim() ? phone.trim() : String(existing.phone),
        typeof email === 'string' ? email.trim() : (existing.email as string | null) ?? null,
        typeof address === 'string' && address.trim() ? address.trim() : String(existing.address ?? ''),
        typeof internalNotes === 'string' ? internalNotes.trim() : (existing.internal_notes as string | null) ?? null,
        nextAssessment,
        id
      );

      await writeAuditLog(db, {
        user: req.authUser,
        action: 'CLIENT_UPDATED',
        entityType: 'CLIENT',
        entityId: id,
        contextNote: 'Updated client record.',
        ipAddress: req.ip,
      });
      res.json({ ok: true });
    })
  );

  // ---------------- BOOKINGS ----------------
  router.get(
    '/bookings',
    requireOperationalAccess('view_bookings'),
    asyncHandler(async (req, res) => {
      const db = getDb();
      const where: string[] = [];
      const params: unknown[] = [];

      const destinationFilter = typeof req.query.destination === 'string' ? req.query.destination.trim() : '';
      if (destinationFilter) {
        where.push("LOWER(COALESCE(b.destination, '')) LIKE LOWER(?)");
        params.push(`%${destinationFilter}%`);
      }

      const purposeFilter = typeof req.query.purposeOfHire === 'string' ? req.query.purposeOfHire.trim() : '';
      if (purposeFilter === 'NOT_RECORDED') {
        where.push('b.purpose_of_hire IS NULL');
      } else if (purposeFilter) {
        where.push('b.purpose_of_hire = ?');
        params.push(purposeFilter);
      }

      const collectionDateFilter = typeof req.query.collectionDate === 'string' ? req.query.collectionDate.trim() : '';
      if (/^\d{4}-\d{2}-\d{2}$/.test(collectionDateFilter)) {
        where.push('substr(b.collection_at, 1, 10) = ?');
        params.push(collectionDateFilter);
      }

      const vehicleIdFilter = req.query.vehicleId ? Number(req.query.vehicleId) : null;
      if (vehicleIdFilter && Number.isInteger(vehicleIdFilter) && vehicleIdFilter > 0) {
        where.push('b.vehicle_id = ?');
        params.push(vehicleIdFilter);
      }

      const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
      const bookings = await db.queryAll(
        `
        SELECT b.*, c.full_name as client_name, c.phone as client_phone,
               v.registration_number, v.make, v.model, v.status as vehicle_status,
               u.full_name as assigned_employee
        FROM bookings b
        JOIN clients c ON c.id = b.client_id
        JOIN vehicles v ON v.id = b.vehicle_id
        LEFT JOIN users u ON u.id = b.assigned_user_id
        ${whereClause}
        ORDER BY b.collection_at DESC
        `,
        ...params
      );
      res.json({ bookings });
    })
  );

  router.post(
    '/bookings',
    requireOperationalAccess('manage_bookings', { write: true }),
    asyncHandler(async (req: RequestWithUser, res) => {
      const b = req.body ?? {};
      const clientId = Number(b.clientId);
      const vehicleId = Number(b.vehicleId);
      const collectionAt = typeof b.collectionAt === 'string' ? b.collectionAt : '';
      const expectedReturnAt = typeof b.expectedReturnAt === 'string' ? b.expectedReturnAt : '';
      const agreedChargeCents = Math.round(Number(b.agreedChargeKsh || 0) * 100);
      const status = b.status === 'ENQUIRY' ? 'ENQUIRY' : 'CONFIRMED';

      if (
        !Number.isInteger(clientId) ||
        clientId <= 0 ||
        !Number.isInteger(vehicleId) ||
        vehicleId <= 0 ||
        !collectionAt ||
        !expectedReturnAt ||
        !Number.isFinite(agreedChargeCents) ||
        agreedChargeCents <= 0
      ) {
        res.status(400).json({ error: 'Client, vehicle, valid schedule window, and agreed charge (KSh) are required.' });
        return;
      }
      const collectionMs = Date.parse(collectionAt);
      const expectedReturnMs = Date.parse(expectedReturnAt);
      if (!Number.isFinite(collectionMs) || !Number.isFinite(expectedReturnMs)) {
        res.status(400).json({ error: 'Valid collection and expected return date/times are required.' });
        return;
      }
      if (expectedReturnMs <= collectionMs) {
        res.status(400).json({ error: 'Expected return date/time must be after collection date/time.' });
        return;
      }

      const journey = validateJourneyFields(
        {
          destination: b.destination,
          purposeOfHire: b.purposeOfHire,
          purposeOtherDetail: b.purposeOtherDetail,
          journeyDescription: b.journeyDescription,
        },
        { requireFields: true }
      );
      if (!journey.ok) {
        res.status(400).json({ error: journey.error });
        return;
      }

      const durationDays = Math.max(1, Math.ceil((expectedReturnMs - collectionMs) / 86400000));

      const db = getDb();
      const created = await db.transaction(async (tx) => {
        if (status === 'CONFIRMED') {
          const conflict = await checkVehicleSchedulingConflict(tx, vehicleId, collectionAt, expectedReturnAt);
          if (conflict.hasConflict) {
            throw new RouteError(409, conflict.reason || 'Vehicle scheduling conflict.');
          }
        }

        const bookingRef = `BKG-${new Date().getFullYear()}-${String(Date.now()).slice(-5)}`;
        const result = await tx.run(
          `
          INSERT INTO bookings (
            booking_ref, client_id, vehicle_id, collection_at, expected_return_at,
            duration_days, agreed_charge_cents, status, assigned_user_id, notes,
            destination, purpose_of_hire, purpose_other_detail, journey_description, is_demo
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
          `,
          bookingRef,
          clientId,
          vehicleId,
          new Date(collectionAt).toISOString(),
          new Date(expectedReturnAt).toISOString(),
          durationDays,
          agreedChargeCents,
          status,
          req.authUser!.id,
          typeof b.notes === 'string' ? b.notes.trim() : null,
          journey.value.destination,
          journey.value.purposeOfHire,
          journey.value.purposeOtherDetail,
          journey.value.journeyDescription
        );

        if (status === 'CONFIRMED') {
          await tx.run("UPDATE vehicles SET status = 'RESERVED' WHERE id = ? AND status = 'AVAILABLE'", vehicleId);
        }

        const newId = result.lastInsertRowid;
        await writeAuditLog(tx, {
          user: req.authUser,
          action: 'BOOKING_CREATED',
          entityType: 'BOOKING',
          entityId: newId,
          afterObj: {
            bookingRef,
            vehicleId,
            clientId,
            status,
            agreedChargeCents,
            destination: journey.value.destination,
            purposeOfHire: journey.value.purposeOfHire,
            purposeOtherDetail: journey.value.purposeOtherDetail,
            journeyDescription: journey.value.journeyDescription,
          },
          ipAddress: req.ip,
        });

        return { id: newId, bookingRef };
      });

      res.status(201).json(created);
    })
  );

  router.patch(
    '/bookings/:id',
    requireOperationalAccess('manage_bookings', { write: true }),
    asyncHandler(async (req: RequestWithUser, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid booking ID.' });
        return;
      }
      const body = (req.body ?? {}) as Record<string, unknown>;
      const { status, notes } = body;
      const allowedBookingStatuses = ['ENQUIRY', 'CONFIRMED', 'CANCELLED', 'CONVERTED'];
      if (status !== undefined && (typeof status !== 'string' || !allowedBookingStatuses.includes(status))) {
        res.status(400).json({ error: 'Invalid booking status.' });
        return;
      }
      const touchingJourney = hasJourneyInput(body);
      const db = getDb();

      await db.transaction(async (tx) => {
        const existing = await tx.queryOne<Record<string, unknown>>('SELECT * FROM bookings WHERE id = ?', id);
        if (!existing) {
          throw new RouteError(404, 'Booking not found.');
        }

        let nextDestination = (existing.destination as string | null) ?? null;
        let nextPurpose = (existing.purpose_of_hire as string | null) ?? null;
        let nextPurposeOther = (existing.purpose_other_detail as string | null) ?? null;
        let nextJourneyDesc = (existing.journey_description as string | null) ?? null;

        if (touchingJourney) {
          const validated = validateJourneyFields(
            {
              destination: body.destination !== undefined ? body.destination : existing.destination,
              purposeOfHire: body.purposeOfHire !== undefined ? body.purposeOfHire : existing.purpose_of_hire,
              purposeOtherDetail:
                body.purposeOtherDetail !== undefined ? body.purposeOtherDetail : existing.purpose_other_detail,
              journeyDescription:
                body.journeyDescription !== undefined ? body.journeyDescription : existing.journey_description,
            },
            { requireFields: true }
          );
          if (!validated.ok) {
            throw new RouteError(400, validated.error);
          }
          nextDestination = validated.value.destination;
          nextPurpose = validated.value.purposeOfHire;
          nextPurposeOther = validated.value.purposeOtherDetail;
          nextJourneyDesc = validated.value.journeyDescription;
        }

        if (status === 'CONFIRMED' && existing.status !== 'CONFIRMED') {
          const conflict = await checkVehicleSchedulingConflict(
            tx,
            Number(existing.vehicle_id),
            String(existing.collection_at),
            String(existing.expected_return_at),
            id
          );
          if (conflict.hasConflict) {
            throw new RouteError(409, conflict.reason || 'Vehicle scheduling conflict.');
          }
          await tx.run("UPDATE vehicles SET status = 'RESERVED' WHERE id = ? AND status = 'AVAILABLE'", Number(existing.vehicle_id));
        }

        if (status === 'CANCELLED' && existing.status === 'CONFIRMED') {
          const otherConfirmed = await tx.queryOne(
            `SELECT id FROM bookings WHERE vehicle_id = ? AND status = 'CONFIRMED' AND id != ? LIMIT 1`,
            Number(existing.vehicle_id),
            id
          );
          const activeLease = await tx.queryOne(
            `SELECT id FROM leases WHERE vehicle_id = ? AND status IN ('ACTIVE', 'OVERDUE', 'RETURNED_PENDING_INSPECTION') LIMIT 1`,
            Number(existing.vehicle_id)
          );
          if (!otherConfirmed && !activeLease) {
            await tx.run("UPDATE vehicles SET status = 'AVAILABLE' WHERE id = ? AND status = 'RESERVED'", Number(existing.vehicle_id));
          }
        }

        await tx.run(
          `UPDATE bookings
           SET status = ?, notes = ?, destination = ?, purpose_of_hire = ?,
               purpose_other_detail = ?, journey_description = ?
           WHERE id = ?`,
          typeof status === 'string' ? status : String(existing.status),
          typeof notes === 'string' ? notes : (existing.notes as string | null) ?? null,
          nextDestination,
          nextPurpose,
          nextPurposeOther,
          nextJourneyDesc,
          id
        );

        await writeAuditLog(tx, {
          user: req.authUser,
          action: touchingJourney && status === undefined ? 'BOOKING_JOURNEY_UPDATED' : 'BOOKING_UPDATED',
          entityType: 'BOOKING',
          entityId: id,
          beforeObj: {
            status: existing.status,
            destination: existing.destination ?? null,
            purposeOfHire: existing.purpose_of_hire ?? null,
            purposeOtherDetail: existing.purpose_other_detail ?? null,
            journeyDescription: existing.journey_description ?? null,
          },
          afterObj: {
            status: status ?? existing.status,
            destination: nextDestination,
            purposeOfHire: nextPurpose,
            purposeOtherDetail: nextPurposeOther,
            journeyDescription: nextJourneyDesc,
          },
          ipAddress: req.ip,
        });
      });

      res.json({ ok: true });
    })
  );

  // ---------------- LEASES & COLLECTION / RETURN WORKFLOW ----------------
  router.get(
    '/leases',
    requireOperationalAccess('view_bookings'),
    asyncHandler(async (req, res) => {
      const db = getDb();
      await refreshOperationalStatusesAndNotifications(db);

      const where: string[] = [];
      const params: unknown[] = [];

      const destinationFilter = typeof req.query.destination === 'string' ? req.query.destination.trim() : '';
      if (destinationFilter) {
        where.push("LOWER(COALESCE(l.destination, '')) LIKE LOWER(?)");
        params.push(`%${destinationFilter}%`);
      }

      const purposeFilter = typeof req.query.purposeOfHire === 'string' ? req.query.purposeOfHire.trim() : '';
      if (purposeFilter === 'NOT_RECORDED') {
        where.push('l.purpose_of_hire IS NULL');
      } else if (purposeFilter) {
        where.push('l.purpose_of_hire = ?');
        params.push(purposeFilter);
      }

      const collectionDateFilter = typeof req.query.collectionDate === 'string' ? req.query.collectionDate.trim() : '';
      if (/^\d{4}-\d{2}-\d{2}$/.test(collectionDateFilter)) {
        where.push('substr(l.collection_at, 1, 10) = ?');
        params.push(collectionDateFilter);
      }

      const vehicleIdFilter = req.query.vehicleId ? Number(req.query.vehicleId) : null;
      if (vehicleIdFilter && Number.isInteger(vehicleIdFilter) && vehicleIdFilter > 0) {
        where.push('l.vehicle_id = ?');
        params.push(vehicleIdFilter);
      }

      const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
      const rows = await db.queryAll<Record<string, unknown>>(
        `
        SELECT l.*, c.full_name as client_name, c.phone as client_phone,
               v.registration_number, v.make, v.model, v.status as vehicle_status,
               u.full_name as assigned_employee
        FROM leases l
        JOIN clients c ON c.id = l.client_id
        JOIN vehicles v ON v.id = l.vehicle_id
        LEFT JOIN users u ON u.id = l.assigned_user_id
        ${whereClause}
        ORDER BY l.collection_at DESC
        `,
        ...params
      );

      const leases = await Promise.all(
        rows.map(async (l) => ({
          ...l,
          financials: await computeLeaseFinancials(db, Number(l.id)),
        }))
      );
      res.json({ leases });
    })
  );

  router.post(
    '/leases/activate',
    requireOperationalAccess('manage_leases', { write: true }),
    asyncHandler(async (req: RequestWithUser, res) => {
      const b = (req.body ?? {}) as Record<string, unknown>;
      const bookingId = b.bookingId ? Number(b.bookingId) : null;
      const collectionMileage = Number(b.collectionMileage);
      const conditionNotes = typeof b.conditionNotes === 'string' ? b.conditionNotes.trim() : '';
      const termsSummary =
        typeof b.termsSummary === 'string' && b.termsSummary.trim()
          ? b.termsSummary.trim()
          : 'Standard client lease terms applied.';

      const db = getDb();
      const created = await db.transaction(async (tx) => {
        let clientId = Number(b.clientId);
        let vehicleId = Number(b.vehicleId);
        let collectionAt = typeof b.collectionAt === 'string' ? b.collectionAt : new Date().toISOString();
        let expectedReturnAt = typeof b.expectedReturnAt === 'string' ? b.expectedReturnAt : '';
        let agreedChargeCents = Math.round(Number(b.agreedChargeKsh || 0) * 100);
        let journeyInput = {
          destination: b.destination,
          purposeOfHire: b.purposeOfHire,
          purposeOtherDetail: b.purposeOtherDetail,
          journeyDescription: b.journeyDescription,
        };

        if (bookingId) {
          const booking = await tx.queryOne<Record<string, unknown>>('SELECT * FROM bookings WHERE id = ?', bookingId);
          if (!booking) {
            throw new RouteError(404, 'Booking not found.');
          }
          if (booking.status !== 'CONFIRMED') {
            throw new RouteError(400, 'Only CONFIRMED bookings can be activated into a lease.');
          }
          clientId = Number(booking.client_id);
          vehicleId = Number(booking.vehicle_id);
          collectionAt = new Date().toISOString();
          expectedReturnAt = String(booking.expected_return_at);
          agreedChargeCents = Number(booking.agreed_charge_cents);
          // Carry forward booking journey details unless explicitly overridden in the request
          journeyInput = {
            destination: b.destination !== undefined && b.destination !== '' ? b.destination : booking.destination,
            purposeOfHire:
              b.purposeOfHire !== undefined && b.purposeOfHire !== '' ? b.purposeOfHire : booking.purpose_of_hire,
            purposeOtherDetail:
              b.purposeOtherDetail !== undefined
                ? b.purposeOtherDetail
                : booking.purpose_other_detail,
            journeyDescription:
              b.journeyDescription !== undefined
                ? b.journeyDescription
                : booking.journey_description,
          };
        }

        if (
          !Number.isInteger(clientId) ||
          clientId <= 0 ||
          !Number.isInteger(vehicleId) ||
          vehicleId <= 0 ||
          !expectedReturnAt ||
          !Number.isFinite(agreedChargeCents) ||
          agreedChargeCents <= 0 ||
          !Number.isFinite(collectionMileage) ||
          collectionMileage < 0
        ) {
          throw new RouteError(400, 'Client, vehicle, expected return, agreed charge, and valid collection mileage are required.');
        }

        const journey = validateJourneyFields(journeyInput, { requireFields: true });
        if (!journey.ok) {
          throw new RouteError(400, journey.error);
        }

        const colMs = Date.parse(collectionAt);
        const retMs = Date.parse(expectedReturnAt);
        if (!Number.isFinite(colMs) || !Number.isFinite(retMs) || retMs <= colMs) {
          throw new RouteError(400, 'Expected return date/time must be a valid date after collection.');
        }

        const conflict = await checkVehicleSchedulingConflict(
          tx,
          vehicleId,
          new Date(colMs).toISOString(),
          new Date(retMs).toISOString(),
          bookingId ?? undefined
        );
        if (conflict.hasConflict) {
          throw new RouteError(409, conflict.reason || 'Vehicle scheduling conflict.');
        }

        const durationDays = Math.max(1, Math.ceil((retMs - colMs) / 86400000));

        const leaseRef = `LSE-${new Date().getFullYear()}-${String(Date.now()).slice(-5)}`;
        const leaseRes = await tx.run(
          `
          INSERT INTO leases (
            lease_ref, booking_id, client_id, vehicle_id, collection_at, expected_return_at,
            duration_days, agreed_charge_cents, terms_summary, status, collection_mileage,
            inspection_completed, assigned_user_id,
            destination, purpose_of_hire, purpose_other_detail, journey_description, is_demo
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, 0, ?, ?, ?, ?, ?, 0)
          `,
          leaseRef,
          bookingId,
          clientId,
          vehicleId,
          new Date(collectionAt).toISOString(),
          new Date(expectedReturnAt).toISOString(),
          durationDays,
          agreedChargeCents,
          termsSummary,
          collectionMileage,
          req.authUser!.id,
          journey.value.destination,
          journey.value.purposeOfHire,
          journey.value.purposeOtherDetail,
          journey.value.journeyDescription
        );

        const leaseId = leaseRes.lastInsertRowid;

        await tx.run(
          `
          INSERT INTO inspections (
            vehicle_id, lease_id, inspection_type, mileage_reading, condition_notes,
            damage_found, inspected_by_user_id
          ) VALUES (?, ?, 'COLLECTION', ?, ?, 0, ?)
          `,
          vehicleId,
          leaseId,
          collectionMileage,
          conditionNotes || 'Verified vehicle condition at collection.',
          req.authUser!.id
        );

        await tx.run(
          `
          UPDATE vehicles
          SET status = 'LEASED',
              current_mileage = CASE WHEN current_mileage >= ? THEN current_mileage ELSE ? END
          WHERE id = ?
          `,
          collectionMileage,
          collectionMileage,
          vehicleId
        );

        await tx.run('UPDATE clients SET is_returning = 1 WHERE id = ?', clientId);

        if (bookingId) {
          await tx.run("UPDATE bookings SET status = 'CONVERTED' WHERE id = ?", bookingId);
        }

        await writeAuditLog(tx, {
          user: req.authUser,
          action: 'LEASE_ACTIVATED',
          entityType: 'LEASE',
          entityId: leaseId,
          afterObj: {
            leaseRef,
            vehicleId,
            clientId,
            collectionMileage,
            destination: journey.value.destination,
            purposeOfHire: journey.value.purposeOfHire,
            purposeOtherDetail: journey.value.purposeOtherDetail,
            journeyDescription: journey.value.journeyDescription,
          },
          ipAddress: req.ip,
        });

        return { id: leaseId, leaseRef };
      });

      res.status(201).json(created);
    })
  );

  router.patch(
    '/leases/:id',
    requireOperationalAccess('manage_leases', { write: true }),
    asyncHandler(async (req: RequestWithUser, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid lease ID.' });
        return;
      }
      const body = (req.body ?? {}) as Record<string, unknown>;
      const db = getDb();

      await db.transaction(async (tx) => {
        const existing = await tx.queryOne<Record<string, unknown>>('SELECT * FROM leases WHERE id = ?', id);
        if (!existing) {
          throw new RouteError(404, 'Lease not found.');
        }

        const touchingJourney = hasJourneyInput(body);
        let nextDestination = (existing.destination as string | null) ?? null;
        let nextPurpose = (existing.purpose_of_hire as string | null) ?? null;
        let nextPurposeOther = (existing.purpose_other_detail as string | null) ?? null;
        let nextJourneyDesc = (existing.journey_description as string | null) ?? null;

        if (touchingJourney) {
          const validated = validateJourneyFields(
            {
              destination: body.destination !== undefined ? body.destination : existing.destination,
              purposeOfHire: body.purposeOfHire !== undefined ? body.purposeOfHire : existing.purpose_of_hire,
              purposeOtherDetail:
                body.purposeOtherDetail !== undefined ? body.purposeOtherDetail : existing.purpose_other_detail,
              journeyDescription:
                body.journeyDescription !== undefined ? body.journeyDescription : existing.journey_description,
            },
            { requireFields: true }
          );
          if (!validated.ok) {
            throw new RouteError(400, validated.error);
          }
          nextDestination = validated.value.destination;
          nextPurpose = validated.value.purposeOfHire;
          nextPurposeOther = validated.value.purposeOtherDetail;
          nextJourneyDesc = validated.value.journeyDescription;
        }

        const nextTerms =
          typeof body.termsSummary === 'string' && body.termsSummary.trim()
            ? body.termsSummary.trim()
            : String(existing.terms_summary);

        await tx.run(
          `UPDATE leases
           SET destination = ?, purpose_of_hire = ?, purpose_other_detail = ?,
               journey_description = ?, terms_summary = ?
           WHERE id = ?`,
          nextDestination,
          nextPurpose,
          nextPurposeOther,
          nextJourneyDesc,
          nextTerms,
          id
        );

        await writeAuditLog(tx, {
          user: req.authUser,
          action: 'LEASE_JOURNEY_UPDATED',
          entityType: 'LEASE',
          entityId: id,
          beforeObj: {
            destination: existing.destination ?? null,
            purposeOfHire: existing.purpose_of_hire ?? null,
            purposeOtherDetail: existing.purpose_other_detail ?? null,
            journeyDescription: existing.journey_description ?? null,
          },
          afterObj: {
            destination: nextDestination,
            purposeOfHire: nextPurpose,
            purposeOtherDetail: nextPurposeOther,
            journeyDescription: nextJourneyDesc,
          },
          ipAddress: req.ip,
        });
      });

      res.json({ ok: true });
    })
  );

  router.post(
    '/leases/:id/return',
    requireOperationalAccess('manage_leases', { write: true }),
    asyncHandler(async (req: RequestWithUser, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid lease ID.' });
        return;
      }
      const { returnMileage, actualReturnAt } = req.body ?? {};
      const mileage = Number(returnMileage);
      if (!Number.isFinite(mileage) || mileage <= 0) {
        res.status(400).json({ error: 'Valid return odometer mileage is required.' });
        return;
      }

      const db = getDb();
      await db.transaction(async (tx) => {
        const lease = await tx.queryOne<Record<string, unknown>>('SELECT * FROM leases WHERE id = ?', id);
        if (!lease) {
          throw new RouteError(404, 'Lease not found.');
        }
        if (!['ACTIVE', 'OVERDUE'].includes(String(lease.status))) {
          throw new RouteError(400, 'Only ACTIVE or OVERDUE leases can record an actual return.');
        }
        if (mileage < Number(lease.collection_mileage)) {
          throw new RouteError(
            400,
            `Return mileage (${mileage}) cannot be less than collection mileage (${lease.collection_mileage}).`
          );
        }

        let returnIso = new Date().toISOString();
        if (actualReturnAt !== undefined && actualReturnAt !== null && actualReturnAt !== '') {
          const parsedReturnMs = typeof actualReturnAt === 'string' ? Date.parse(actualReturnAt) : NaN;
          if (!Number.isFinite(parsedReturnMs)) {
            throw new RouteError(400, 'Invalid actual return date/time.');
          }
          returnIso = new Date(parsedReturnMs).toISOString();
        }

        await tx.run(
          `
          UPDATE leases
          SET actual_return_at = ?, return_mileage = ?, status = 'RETURNED_PENDING_INSPECTION'
          WHERE id = ?
          `,
          returnIso,
          mileage,
          id
        );

        await tx.run("UPDATE vehicles SET status = 'UNAVAILABLE', current_mileage = ? WHERE id = ?", mileage, Number(lease.vehicle_id));

        await writeAuditLog(tx, {
          user: req.authUser,
          action: 'LEASE_ACTUAL_RETURN_RECORDED',
          entityType: 'LEASE',
          entityId: id,
          beforeObj: { status: lease.status },
          afterObj: { status: 'RETURNED_PENDING_INSPECTION', returnMileage: mileage, actualReturnAt: returnIso },
          contextNote: 'Vehicle held in UNAVAILABLE until return inspection completes.',
          ipAddress: req.ip,
        });
      });

      res.json({ ok: true, status: 'RETURNED_PENDING_INSPECTION' });
    })
  );

  // ---------------- INSPECTIONS ----------------
  router.get(
    '/inspections',
    requireOperationalAccess('view_vehicles'),
    asyncHandler(async (req: RequestWithUser, res) => {
      const db = getDb();
      const isAdmin = hasSensitiveAccess(req);
      const rows = await db.queryAll(`
        SELECT i.id, i.vehicle_id, i.lease_id, i.inspection_type, i.mileage_reading,
               i.condition_notes, i.damage_found, i.damage_description, i.inspected_at,
               ${isAdmin ? 'i.estimated_repair_cost_cents,' : ''}
               v.registration_number, v.make, v.model,
               l.lease_ref, u.full_name as inspector_name
        FROM inspections i
        JOIN vehicles v ON v.id = i.vehicle_id
        LEFT JOIN leases l ON l.id = i.lease_id
        LEFT JOIN users u ON u.id = i.inspected_by_user_id
        ORDER BY i.inspected_at DESC
      `);
      res.json({ inspections: rows });
    })
  );

  router.post(
    '/inspections',
    requireOperationalAccess('manage_leases', { write: true }),
    asyncHandler(async (req: RequestWithUser, res) => {
      const b = req.body ?? {};
      const leaseId = b.leaseId ? Number(b.leaseId) : null;
      const vehicleId = Number(b.vehicleId);
      const inspectionType = b.inspectionType === 'COLLECTION' ? 'COLLECTION' : 'RETURN';
      const mileageReading = Number(b.mileageReading);
      const conditionNotes = typeof b.conditionNotes === 'string' ? b.conditionNotes.trim() : '';
      const damageFound = Boolean(b.damageFound);
      const damageDescription = typeof b.damageDescription === 'string' ? b.damageDescription.trim() : '';
      const estimatedRepairCostCents = Math.round(Number(b.estimatedRepairCostKsh || 0) * 100);
      const clientLiable = Boolean(b.clientLiable);

      if (
        !Number.isInteger(vehicleId) ||
        vehicleId <= 0 ||
        !Number.isFinite(mileageReading) ||
        mileageReading < 0 ||
        !conditionNotes ||
        !Number.isFinite(estimatedRepairCostCents) ||
        estimatedRepairCostCents < 0
      ) {
        res.status(400).json({ error: 'Vehicle, valid mileage reading, condition notes, and valid repair estimate are required.' });
        return;
      }

      if (b.leaseId !== undefined && b.leaseId !== null && b.leaseId !== '' && (!Number.isInteger(leaseId) || (leaseId ?? 0) <= 0)) {
        res.status(400).json({ error: 'Invalid lease ID for inspection.' });
        return;
      }

      const db = getDb();
      const inspId = await db.transaction(async (tx) => {
        let clientId: number | null = null;
        if (leaseId) {
          const lease = await tx.queryOne<{
            client_id: number;
            vehicle_id: number;
            collection_mileage: number;
          }>('SELECT client_id, vehicle_id, collection_mileage FROM leases WHERE id = ?', leaseId);
          if (!lease) {
            throw new RouteError(404, 'Referenced lease not found.');
          }
          if (Number(lease.vehicle_id) !== vehicleId) {
            throw new RouteError(400, 'Inspection vehicle does not match the referenced lease.');
          }
          if (inspectionType === 'RETURN' && mileageReading < Number(lease.collection_mileage)) {
            throw new RouteError(
              400,
              `Return inspection mileage (${mileageReading}) cannot be less than collection mileage (${lease.collection_mileage}).`
            );
          }
          clientId = Number(lease.client_id);
        }

        const inspRes = await tx.run(
          `
          INSERT INTO inspections (
            vehicle_id, lease_id, inspection_type, mileage_reading, condition_notes,
            damage_found, damage_description, estimated_repair_cost_cents, inspected_by_user_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          `,
          vehicleId,
          leaseId,
          inspectionType,
          mileageReading,
          conditionNotes,
          damageFound ? 1 : 0,
          damageFound ? damageDescription : null,
          damageFound ? estimatedRepairCostCents : 0,
          req.authUser!.id
        );

        if (leaseId && inspectionType === 'RETURN') {
          await tx.run("UPDATE leases SET status = 'COMPLETED', inspection_completed = 1 WHERE id = ?", leaseId);
        }

        if (damageFound) {
          await tx.run(
            `
            INSERT INTO incidents (
              vehicle_id, client_id, lease_id, incident_type, occurred_at,
              description, evidence_note, client_liable, charge_amount_cents,
              resolution_status, recorded_by_user_id, is_demo
            ) VALUES (?, ?, ?, 'VEHICLE_DAMAGE', ?, ?, ?, ?, ?, 'OPEN', ?, 0)
            `,
            vehicleId,
            clientId,
            leaseId,
            new Date().toISOString(),
            damageDescription || conditionNotes,
            `Identified during ${inspectionType.toLowerCase()} inspection.`,
            clientLiable ? 1 : 0,
            clientLiable ? estimatedRepairCostCents : 0,
            req.authUser!.id
          );
          await tx.run(
            `
            UPDATE vehicles
            SET status = 'REPAIR',
                condition_summary = ?,
                current_mileage = CASE WHEN current_mileage >= ? THEN current_mileage ELSE ? END
            WHERE id = ?
            `,
            `Damage flagged on inspection: ${damageDescription || conditionNotes}`,
            mileageReading,
            mileageReading,
            vehicleId
          );
        } else if (inspectionType === 'RETURN') {
          await tx.run(
            `
            UPDATE vehicles
            SET status = 'AVAILABLE',
                condition_summary = ?,
                current_mileage = CASE WHEN current_mileage >= ? THEN current_mileage ELSE ? END
            WHERE id = ?
            `,
            conditionNotes,
            mileageReading,
            mileageReading,
            vehicleId
          );
        }

        await writeAuditLog(tx, {
          user: req.authUser,
          action: 'INSPECTION_COMPLETED',
          entityType: 'INSPECTION',
          entityId: inspRes.lastInsertRowid,
          afterObj: {
            vehicleId,
            leaseId,
            inspectionType,
            damageFound,
            resultingVehicleStatus: damageFound ? 'REPAIR' : 'AVAILABLE',
          },
          ipAddress: req.ip,
        });

        return inspRes.lastInsertRowid;
      });

      res.status(201).json({ id: inspId });
    })
  );

  // ---------------- INCIDENTS ----------------
  router.get(
    '/incidents',
    requireOperationalAccess('view_vehicles'),
    asyncHandler(async (req: RequestWithUser, res) => {
      const db = getDb();
      const isAdmin = hasSensitiveAccess(req);
      const incidents = await db.queryAll(`
        SELECT inc.id, inc.vehicle_id, inc.client_id, inc.lease_id, inc.incident_type,
               inc.occurred_at, inc.description, inc.evidence_note, inc.client_liable,
               inc.resolution_status, inc.created_at,
               ${isAdmin ? 'inc.charge_amount_cents,' : ''}
               v.registration_number, c.full_name as client_name, l.lease_ref
        FROM incidents inc
        JOIN vehicles v ON v.id = inc.vehicle_id
        LEFT JOIN clients c ON c.id = inc.client_id
        LEFT JOIN leases l ON l.id = inc.lease_id
        ORDER BY inc.occurred_at DESC
      `);
      res.json({ incidents });
    })
  );

  router.post(
    '/incidents',
    requireOperationalAccess('manage_incidents', { write: true }),
    asyncHandler(async (req: RequestWithUser, res) => {
      const b = req.body ?? {};
      const vehicleId = Number(b.vehicleId);
      const clientId = b.clientId ? Number(b.clientId) : null;
      const leaseId = b.leaseId ? Number(b.leaseId) : null;
      const incidentType = [
        'VEHICLE_DAMAGE',
        'TRAFFIC_VIOLATION',
        'SPEEDING',
        'UNPAID_CHARGE',
        'LATE_RETURN',
        'OTHER',
      ].includes(b.incidentType)
        ? b.incidentType
        : 'OTHER';
      const description = typeof b.description === 'string' ? b.description.trim() : '';
      const evidenceNote = typeof b.evidenceNote === 'string' ? b.evidenceNote.trim() : '';
      const clientLiable = Boolean(b.clientLiable);
      const chargeCents = Math.round(Number(b.chargeAmountKsh || 0) * 100);

      if (
        !Number.isInteger(vehicleId) ||
        vehicleId <= 0 ||
        !description ||
        !evidenceNote ||
        !Number.isFinite(chargeCents) ||
        chargeCents < 0
      ) {
        res.status(400).json({ error: 'Vehicle, incident description, supporting evidence note, and valid charge amount are required.' });
        return;
      }

      const db = getDb();
      const result = await db.run(
        `
        INSERT INTO incidents (
          vehicle_id, client_id, lease_id, incident_type, occurred_at,
          description, evidence_note, client_liable, charge_amount_cents,
          resolution_status, recorded_by_user_id, is_demo
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, 0)
        `,
        vehicleId,
        clientId,
        leaseId,
        incidentType,
        typeof b.occurredAt === 'string' && b.occurredAt ? b.occurredAt : new Date().toISOString(),
        description,
        evidenceNote,
        clientLiable ? 1 : 0,
        chargeCents,
        req.authUser!.id
      );

      await writeAuditLog(db, {
        user: req.authUser,
        action: 'INCIDENT_RECORDED',
        entityType: 'INCIDENT',
        entityId: result.lastInsertRowid,
        afterObj: { vehicleId, clientId, incidentType },
        ipAddress: req.ip,
      });

      res.status(201).json({ id: result.lastInsertRowid });
    })
  );

  router.patch(
    '/incidents/:id',
    requireOperationalAccess('manage_incidents', { write: true }),
    asyncHandler(async (req: RequestWithUser, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid incident ID.' });
        return;
      }
      const { resolutionStatus } = req.body ?? {};
      if (!['OPEN', 'UNDER_REVIEW', 'RESOLVED'].includes(resolutionStatus)) {
        res.status(400).json({ error: 'Invalid resolution status.' });
        return;
      }
      const db = getDb();
      await db.run('UPDATE incidents SET resolution_status = ? WHERE id = ?', resolutionStatus, id);
      await writeAuditLog(db, {
        user: req.authUser,
        action: 'INCIDENT_STATUS_UPDATED',
        entityType: 'INCIDENT',
        entityId: id,
        afterObj: { resolutionStatus },
        ipAddress: req.ip,
      });
      res.json({ ok: true });
    })
  );

  // ---------------- PAYMENTS ----------------
  router.get(
    '/payments',
    requireOperationalAccess('record_payments'),
    asyncHandler(async (_req, res) => {
      const db = getDb();
      const payments = await db.queryAll<Record<string, unknown>>(`
        SELECT p.*, c.full_name as client_name, v.registration_number,
               l.lease_ref, l.agreed_charge_cents,
               u_rec.full_name as recorded_by_name,
               u_ver.full_name as verified_by_name
        FROM payments p
        JOIN clients c ON c.id = p.client_id
        JOIN vehicles v ON v.id = p.vehicle_id
        JOIN leases l ON l.id = p.lease_id
        LEFT JOIN users u_rec ON u_rec.id = p.recorded_by_user_id
        LEFT JOIN users u_ver ON u_ver.id = p.verified_by_user_id
        ORDER BY p.created_at DESC
      `);

      const enriched = await Promise.all(
        payments.map(async (p) => ({
          ...p,
          leaseFinancials: await computeLeaseFinancials(db, Number(p.lease_id)),
          adjustments: await db.queryAll(
            `
            SELECT pa.*, u.full_name as created_by_name
            FROM payment_adjustments pa LEFT JOIN users u ON u.id = pa.created_by_user_id
            WHERE pa.payment_id = ? ORDER BY pa.created_at DESC
            `,
            Number(p.id)
          ),
        }))
      );

      res.json({ payments: enriched });
    })
  );

  router.post(
    '/payments',
    requireOperationalAccess('record_payments', { write: true }),
    asyncHandler(async (req: RequestWithUser, res) => {
      const b = req.body ?? {};
      const leaseId = Number(b.leaseId);
      const amountPaidCents = Math.round(Number(b.amountPaidKsh || 0) * 100);
      const paymentMethod = b.paymentMethod === 'BANK_TRANSFER' ? 'BANK_TRANSFER' : 'MPESA_PAYBILL';
      const externalReference = typeof b.externalReference === 'string' ? b.externalReference.trim().toUpperCase() : '';
      const paymentDate =
        typeof b.paymentDate === 'string' && b.paymentDate ? b.paymentDate : new Date().toISOString().slice(0, 10);

      if (!Number.isInteger(leaseId) || leaseId <= 0 || !Number.isFinite(amountPaidCents) || amountPaidCents <= 0 || !externalReference) {
        res.status(400).json({ error: 'Lease, positive payment amount (KSh), and unique M-Pesa/Bank reference are required.' });
        return;
      }

      const db = getDb();
      const created = await db.transaction(async (tx) => {
        const lease = await tx.queryOne<{
          id: number;
          client_id: number;
          vehicle_id: number;
          agreed_charge_cents: number;
        }>('SELECT id, client_id, vehicle_id, agreed_charge_cents FROM leases WHERE id = ?', leaseId);
        if (!lease) {
          throw new RouteError(404, 'Associated lease not found.');
        }

        const duplicate = await tx.queryOne<{ payment_ref: string }>(
          'SELECT payment_ref FROM payments WHERE UPPER(external_reference) = ?',
          externalReference
        );
        if (duplicate) {
          throw new RouteError(
            409,
            `Duplicate payment reference! Reference ${externalReference} is already recorded under ${duplicate.payment_ref}.`
          );
        }

        const paymentRef = `PAY-${new Date().getFullYear()}-${String(Date.now()).slice(-5)}`;
        const result = await tx.run(
          `
          INSERT INTO payments (
            payment_ref, lease_id, client_id, vehicle_id, amount_charged_cents,
            amount_paid_cents, payment_date, payment_method, external_reference,
            verification_status, recorded_by_user_id, notes, is_demo
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'RECORDED_UNVERIFIED', ?, ?, 0)
          `,
          paymentRef,
          lease.id,
          lease.client_id,
          lease.vehicle_id,
          lease.agreed_charge_cents,
          amountPaidCents,
          paymentDate,
          paymentMethod,
          externalReference,
          req.authUser!.id,
          typeof b.notes === 'string' ? b.notes.trim() : null
        );

        const newId = result.lastInsertRowid;
        await writeAuditLog(tx, {
          user: req.authUser,
          action: 'PAYMENT_RECORDED_UNVERIFIED',
          entityType: 'PAYMENT',
          entityId: newId,
          afterObj: {
            paymentRef,
            amountPaidCents,
            paymentMethod,
            externalReference,
            verificationStatus: 'RECORDED_UNVERIFIED',
          },
          ipAddress: req.ip,
        });

        return { id: newId, paymentRef, verificationStatus: 'RECORDED_UNVERIFIED' };
      });

      res.status(201).json(created);
    })
  );

  router.post(
    '/payments/:id/verify',
    requireOperationalAccess('verify_payments', { write: true }),
    asyncHandler(async (req: RequestWithUser, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid payment ID.' });
        return;
      }
      const { decision } = req.body ?? {};
      if (!['VERIFIED', 'FLAGGED'].includes(decision)) {
        res.status(400).json({ error: 'Verification decision must be VERIFIED or FLAGGED.' });
        return;
      }

      const db = getDb();
      await db.transaction(async (tx) => {
        const existing = await tx.queryOne<Record<string, unknown>>('SELECT * FROM payments WHERE id = ?', id);
        if (!existing) {
          throw new RouteError(404, 'Payment record not found.');
        }

        await tx.run(
          `
          UPDATE payments
          SET verification_status = ?, verified_by_user_id = ?, verified_at = ?
          WHERE id = ?
          `,
          decision,
          req.authUser!.id,
          new Date().toISOString(),
          id
        );

        await writeAuditLog(tx, {
          user: req.authUser,
          action: `PAYMENT_${decision}`,
          entityType: 'PAYMENT',
          entityId: id,
          beforeObj: { verificationStatus: existing.verification_status },
          afterObj: { verificationStatus: decision, externalReference: existing.external_reference },
          ipAddress: req.ip,
        });
      });

      res.json({ ok: true, verificationStatus: decision });
    })
  );

  router.post(
    '/payments/:id/adjust',
    requireOperationalAccess('verify_payments', { write: true }),
    asyncHandler(async (req: RequestWithUser, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid payment ID.' });
        return;
      }
      const { adjustmentType, amountDeltaKsh, reason } = req.body ?? {};
      const parsedDelta = Number(amountDeltaKsh);
      const deltaCents = Math.round(parsedDelta * 100);

      if (!['CORRECTION', 'REVERSAL', 'DAMAGE_CHARGE'].includes(adjustmentType) || !reason || !Number.isFinite(deltaCents)) {
        res.status(400).json({ error: 'Adjustment type, valid amount, and reason are required.' });
        return;
      }

      const db = getDb();
      await db.transaction(async (tx) => {
        const payment = await tx.queryOne<Record<string, unknown>>('SELECT * FROM payments WHERE id = ?', id);
        if (!payment) {
          throw new RouteError(404, 'Payment not found.');
        }

        await tx.run(
          `
          INSERT INTO payment_adjustments (payment_id, adjustment_type, amount_delta_cents, reason, created_by_user_id)
          VALUES (?, ?, ?, ?, ?)
          `,
          id,
          adjustmentType,
          deltaCents,
          String(reason).trim(),
          req.authUser!.id
        );

        if (adjustmentType === 'REVERSAL') {
          await tx.run("UPDATE payments SET verification_status = 'REVERSED' WHERE id = ?", id);
        }

        await writeAuditLog(tx, {
          user: req.authUser,
          action: 'PAYMENT_ADJUSTED',
          entityType: 'PAYMENT',
          entityId: id,
          afterObj: { adjustmentType, deltaCents, reason },
          contextNote: 'Historical payment record preserved; adjustment ledger entry appended.',
          ipAddress: req.ip,
        });
      });

      res.status(201).json({ ok: true });
    })
  );

  // ---------------- MAINTENANCE ----------------
  router.get(
    '/maintenance',
    requireOperationalAccess('view_vehicles'),
    asyncHandler(async (req: RequestWithUser, res) => {
      const db = getDb();
      const isAdmin = hasSensitiveAccess(req);
      const records = await db.queryAll(`
        SELECT m.id, m.vehicle_id, m.record_type, m.title, m.description,
               m.mileage_at_service, m.scheduled_date, m.completed_date, m.status, m.is_demo, m.created_at,
               ${isAdmin ? 'm.cost_cents,' : ''}
               v.registration_number, v.make, v.model, v.current_mileage, v.next_service_mileage, v.insurance_expiry_date
        FROM maintenance_records m
        JOIN vehicles v ON v.id = m.vehicle_id
        ORDER BY m.scheduled_date ASC
      `);
      res.json({ maintenance: records });
    })
  );

  router.post(
    '/maintenance',
    requireOperationalAccess('manage_maintenance', { write: true }),
    asyncHandler(async (req: RequestWithUser, res) => {
      const b = req.body ?? {};
      const vehicleId = Number(b.vehicleId);
      const recordType = ['SCHEDULED_SERVICE', 'REPAIR', 'INSURANCE_RENEWAL'].includes(b.recordType)
        ? b.recordType
        : 'SCHEDULED_SERVICE';
      const title = typeof b.title === 'string' ? b.title.trim() : '';
      const description = typeof b.description === 'string' ? b.description.trim() : '';
      const scheduledDate = typeof b.scheduledDate === 'string' ? b.scheduledDate : '';
      const status = ['UPCOMING', 'IN_PROGRESS', 'COMPLETED'].includes(b.status) ? b.status : 'UPCOMING';
      const canSetCost = hasSensitiveAccess(req);
      const costCents = canSetCost ? Math.round(Number(b.costKsh || 0) * 100) : 0;

      if (!Number.isInteger(vehicleId) || vehicleId <= 0 || !title || !scheduledDate || !Number.isFinite(costCents) || costCents < 0) {
        res.status(400).json({ error: 'Vehicle, maintenance title, scheduled date, and valid cost are required.' });
        return;
      }

      const db = getDb();
      const newId = await db.transaction(async (tx) => {
        const vehicle = await tx.queryOne<{ current_mileage: number; status: string }>(
          'SELECT current_mileage, status FROM vehicles WHERE id = ?',
          vehicleId
        );
        if (!vehicle) {
          throw new RouteError(404, 'Vehicle not found.');
        }

        const mileageAtService =
          b.mileageAtService !== undefined && b.mileageAtService !== ''
            ? Number(b.mileageAtService)
            : Number(vehicle.current_mileage);
        if (!Number.isFinite(mileageAtService) || mileageAtService < 0) {
          throw new RouteError(400, 'Mileage at service must be a valid non-negative number.');
        }

        const result = await tx.run(
          `
          INSERT INTO maintenance_records (
            vehicle_id, record_type, title, description, mileage_at_service,
            scheduled_date, completed_date, status, cost_cents, recorded_by_user_id, is_demo
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
          `,
          vehicleId,
          recordType,
          title,
          description || title,
          Math.trunc(mileageAtService),
          scheduledDate,
          status === 'COMPLETED' ? scheduledDate : null,
          status,
          costCents,
          req.authUser!.id
        );

        if (status === 'IN_PROGRESS' && vehicle.status === 'AVAILABLE') {
          const nextVStatus = recordType === 'REPAIR' ? 'REPAIR' : 'MAINTENANCE';
          await tx.run('UPDATE vehicles SET status = ? WHERE id = ?', nextVStatus, vehicleId);
        }

        if (canSetCost && costCents > 0 && status === 'COMPLETED') {
          await tx.run(
            `
            INSERT INTO expenses (vehicle_id, category, description, amount_cents, expense_date, reference, recorded_by_user_id, is_demo)
            VALUES (?, ?, ?, ?, ?, ?, ?, 0)
            `,
            vehicleId,
            recordType === 'REPAIR' ? 'REPAIR' : 'MAINTENANCE',
            title,
            costCents,
            scheduledDate,
            `MNT-${result.lastInsertRowid}`,
            req.authUser!.id
          );
        }

        await writeAuditLog(tx, {
          user: req.authUser,
          action: 'MAINTENANCE_RECORDED',
          entityType: 'MAINTENANCE',
          entityId: result.lastInsertRowid,
          afterObj: { vehicleId, recordType, title, status },
          ipAddress: req.ip,
        });

        return result.lastInsertRowid;
      });

      res.status(201).json({ id: newId });
    })
  );

  router.patch(
    '/maintenance/:id',
    requireOperationalAccess('manage_maintenance', { write: true }),
    asyncHandler(async (req: RequestWithUser, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid maintenance record ID.' });
        return;
      }
      const { status } = req.body ?? {};
      if (!['UPCOMING', 'IN_PROGRESS', 'COMPLETED'].includes(status)) {
        res.status(400).json({ error: 'Invalid maintenance status.' });
        return;
      }

      const db = getDb();
      const todayDate = new Date().toISOString().slice(0, 10);

      await db.transaction(async (tx) => {
        const record = await tx.queryOne<Record<string, unknown>>('SELECT * FROM maintenance_records WHERE id = ?', id);
        if (!record) {
          throw new RouteError(404, 'Maintenance record not found.');
        }

        await tx.run(
          `
          UPDATE maintenance_records
          SET status = ?, completed_date = CASE WHEN ? = 'COMPLETED' THEN ? ELSE completed_date END
          WHERE id = ?
          `,
          status,
          status,
          todayDate,
          id
        );

        if (status === 'IN_PROGRESS') {
          const nextVStatus = record.record_type === 'REPAIR' ? 'REPAIR' : 'MAINTENANCE';
          await tx.run(
            "UPDATE vehicles SET status = ? WHERE id = ? AND status IN ('AVAILABLE', 'UNAVAILABLE')",
            nextVStatus,
            Number(record.vehicle_id)
          );
        } else if (status === 'COMPLETED') {
          await tx.run(
            "UPDATE vehicles SET status = 'AVAILABLE' WHERE id = ? AND status IN ('MAINTENANCE', 'REPAIR')",
            Number(record.vehicle_id)
          );
        }

        await writeAuditLog(tx, {
          user: req.authUser,
          action: 'MAINTENANCE_STATUS_UPDATED',
          entityType: 'MAINTENANCE',
          entityId: id,
          beforeObj: { status: record.status },
          afterObj: { status },
          ipAddress: req.ip,
        });
      });

      res.json({ ok: true });
    })
  );

  // ---------------- CONTRACTS & PRIVATE DOCUMENT DOWNLOAD ----------------
  router.get(
    '/contracts',
    requireAuth,
    asyncHandler(async (req: RequestWithUser, res) => {
      const db = getDb();
      const user = req.authUser!;
      const requestedScope = typeof req.query.scope === 'string' ? req.query.scope : '';

      const sensitiveAllowed = hasSensitiveAccess(req);
      if (requestedScope === 'OWNER_AGREEMENT' && !sensitiveAllowed) {
        res.status(403).json({
          error: 'Confidential Business-to-Vehicle-Owner agreements are restricted strictly to Administrators.',
          code: 'FORBIDDEN',
        });
        return;
      }

      let query = `
        SELECT ct.id, ct.contract_ref, ct.contract_scope, ct.vehicle_id, ct.client_id,
               ct.owner_id, ct.lease_id, ct.title, ct.terms_text, ct.document_filename,
               ct.document_mime, ct.document_size, ct.is_demo, ct.created_at,
               v.registration_number, c.full_name as client_name, vo.owner_name,
               l.lease_ref, l.destination as lease_destination,
               l.purpose_of_hire as lease_purpose_of_hire,
               l.purpose_other_detail as lease_purpose_other_detail,
               l.journey_description as lease_journey_description
        FROM contracts ct
        LEFT JOIN vehicles v ON v.id = ct.vehicle_id
        LEFT JOIN clients c ON c.id = ct.client_id
        LEFT JOIN vehicle_owners vo ON vo.id = ct.owner_id
        LEFT JOIN leases l ON l.id = ct.lease_id
        WHERE 1=1
      `;
      if (!sensitiveAllowed) {
        query += " AND ct.contract_scope = 'CLIENT_LEASE'";
      } else if (requestedScope) {
        query +=
          requestedScope === 'OWNER_AGREEMENT'
            ? " AND ct.contract_scope = 'OWNER_AGREEMENT'"
            : " AND ct.contract_scope = 'CLIENT_LEASE'";
      }
      query += ' ORDER BY ct.created_at DESC';

      if (user.role === 'PLATFORM_DEVELOPER' && req.supportSession) {
        await writeAuditLog(db, {
          user,
          action: 'DEVELOPER_SENSITIVE_DATA_ACCESSED',
          entityType: 'SUPPORT_SESSION',
          entityId: req.supportSession.id,
          contextNote: `Developer accessed contracts list (scope=${requestedScope || 'ALL'}, Reason: ${req.supportSession.reason}).`,
          ipAddress: req.ip,
        });
      }

      const contracts = await db.queryAll(query);
      res.json({ contracts });
    })
  );

  router.post(
    '/contracts',
    requireOperationalAccess('manage_leases', { write: true }),
    asyncHandler(async (req: RequestWithUser, res) => {
      const b = req.body ?? {};
      const scope = b.contractScope === 'OWNER_AGREEMENT' ? 'OWNER_AGREEMENT' : 'CLIENT_LEASE';
      if (scope === 'OWNER_AGREEMENT' && !hasSensitiveAccess(req)) {
        res.status(403).json({ error: 'Only Administrators can register confidential vehicle-owner contracts.' });
        return;
      }

      const title = typeof b.title === 'string' ? b.title.trim() : '';
      const termsText = typeof b.termsText === 'string' ? b.termsText.trim() : '';
      if (!title || !termsText) {
        res.status(400).json({ error: 'Contract title and terms summary are required.' });
        return;
      }

      const parseOptionalPositiveId = (val: unknown, label: string): number | null => {
        if (val === undefined || val === null || val === '') return null;
        const parsed = Number(val);
        if (!Number.isInteger(parsed) || parsed <= 0) {
          throw new RouteError(400, `Invalid ${label}.`);
        }
        return parsed;
      };

      const vehicleId = parseOptionalPositiveId(b.vehicleId, 'vehicle ID');
      const clientId = parseOptionalPositiveId(b.clientId, 'client ID');
      const ownerId = parseOptionalPositiveId(b.ownerId, 'owner ID');
      const leaseId = parseOptionalPositiveId(b.leaseId, 'lease ID');

      let fileMeta: {
        storedFilename: string;
        cleanOriginalName: string;
        byteSize: number;
        mimeType: string;
        normalizedBase64: string;
      } | null = null;
      if (b.fileBase64 && b.fileName && b.fileMime) {
        try {
          fileMeta = saveValidatedBase64Document(String(b.fileName), String(b.fileMime), String(b.fileBase64));
        } catch (err) {
          res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid file upload.' });
          return;
        }
      }

      const db = getDb();
      const contractRef = `CTR-${scope === 'OWNER_AGREEMENT' ? 'OWN' : 'CLI'}-${String(Date.now()).slice(-5)}`;
      const result = await db.run(
        `
        INSERT INTO contracts (
          contract_ref, contract_scope, vehicle_id, client_id, owner_id, lease_id,
          title, terms_text, document_filename, stored_filename, document_mime,
          document_size, document_data_base64, uploaded_by_user_id, is_demo
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
        `,
        contractRef,
        scope,
        vehicleId,
        clientId,
        ownerId,
        leaseId,
        title,
        termsText,
        fileMeta?.cleanOriginalName ?? null,
        fileMeta?.storedFilename ?? null,
        fileMeta?.mimeType ?? null,
        fileMeta?.byteSize ?? null,
        fileMeta?.normalizedBase64 ?? null,
        req.authUser!.id
      );

      await writeAuditLog(db, {
        user: req.authUser,
        action: 'CONTRACT_CREATED',
        entityType: 'CONTRACT',
        entityId: result.lastInsertRowid,
        afterObj: { contractRef, scope, title, hasFile: Boolean(fileMeta) },
        ipAddress: req.ip,
      });

      res.status(201).json({ id: result.lastInsertRowid, contractRef });
    })
  );

  router.get(
    '/contracts/:id/download',
    requireAuth,
    asyncHandler(async (req: RequestWithUser, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid contract ID.' });
        return;
      }

      const db = getDb();
      const contract = await db.queryOne<Record<string, unknown>>('SELECT * FROM contracts WHERE id = ?', id);
      if (!contract) {
        res.status(404).json({ error: 'Contract not found.' });
        return;
      }

      if (contract.contract_scope === 'OWNER_AGREEMENT' && !hasSensitiveAccess(req)) {
        await writeAuditLog(db, {
          user: req.authUser,
          action: 'UNAUTHORIZED_DOCUMENT_ACCESS_ATTEMPT',
          entityType: 'CONTRACT',
          entityId: id,
          contextNote: 'Blocked unauthorized download of confidential owner agreement.',
          ipAddress: req.ip,
        });
        res.status(403).json({ error: 'Access denied to confidential vehicle-owner contract.' });
        return;
      }

      if (!contract.stored_filename && !contract.document_data_base64) {
        res.status(404).json({ error: 'No uploaded file attached to this contract record.' });
        return;
      }

      const filePath = contract.stored_filename
        ? getDocumentStoragePath(String(contract.stored_filename))
        : null;
      const base64Data =
        typeof contract.document_data_base64 === 'string' && contract.document_data_base64
          ? contract.document_data_base64
          : null;

      if (!filePath && !base64Data) {
        res.status(404).json({ error: 'Stored document file is missing.' });
        return;
      }

      const safeFilename = String(contract.document_filename || `contract-${id}`)
        .replace(/[^a-zA-Z0-9._-]/g, '_')
        .slice(0, 180) || `contract-${id}`;

      await writeAuditLog(db, {
        user: req.authUser,
        action: 'CONTRACT_DOCUMENT_DOWNLOADED',
        entityType: 'CONTRACT',
        entityId: id,
        contextNote: `Downloaded ${safeFilename}`,
        ipAddress: req.ip,
      });

      res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
      res.setHeader('Content-Type', String(contract.document_mime || 'application/octet-stream'));
      if (filePath) {
        res.sendFile(filePath);
        return;
      }
      res.send(Buffer.from(base64Data!, 'base64'));
    })
  );

  // ---------------- CONFIDENTIAL FINANCE & OWNERSHIP (ADMIN / ACTIVE SUPPORT) ----------------
  router.get(
    '/finance/overview',
    requireOperationalAccess('view_profitability', { confidential: true }),
    asyncHandler(async (_req, res) => {
      const db = getDb();
      const owners = await db.queryAll('SELECT * FROM vehicle_owners ORDER BY id ASC');
      const arrangements = await db.queryAll(`
        SELECT voa.*, v.registration_number, v.make, v.model, v.status as vehicle_status,
               vo.owner_name
        FROM vehicle_ownership_arrangements voa
        JOIN vehicles v ON v.id = voa.vehicle_id
        LEFT JOIN vehicle_owners vo ON vo.id = voa.owner_id
        ORDER BY v.id ASC
      `);

      const ownerPayments = await db.queryAll(`
        SELECT op.*, v.registration_number, vo.owner_name, l.lease_ref
        FROM owner_payments op
        JOIN vehicles v ON v.id = op.vehicle_id
        JOIN vehicle_owners vo ON vo.id = op.owner_id
        LEFT JOIN leases l ON l.id = op.lease_id
        ORDER BY op.due_date DESC
      `);

      const expenses = await db.queryAll(`
        SELECT e.*, v.registration_number, u.full_name as recorded_by_name
        FROM expenses e
        LEFT JOIN vehicles v ON v.id = e.vehicle_id
        LEFT JOIN users u ON u.id = e.recorded_by_user_id
        ORDER BY e.expense_date DESC, e.id DESC
      `);

      const vehicles = await db.queryAll<{
        id: number;
        registration_number: string;
        make: string;
        model: string;
        status: string;
      }>('SELECT id, registration_number, make, model, status FROM vehicles ORDER BY id ASC');

      const profitability = await Promise.all(
        vehicles.map(async (v) => ({
          vehicleId: Number(v.id),
          registrationNumber: v.registration_number,
          vehicleName: `${v.make} ${v.model}`,
          status: v.status,
          ...(await computeVehicleProfitability(db, Number(v.id))),
        }))
      );

      res.json({ owners, arrangements, ownerPayments, expenses, profitability });
    })
  );

  router.post(
    '/finance/owners',
    requireOperationalAccess('manage_owner_contracts', { write: true }),
    asyncHandler(async (req: RequestWithUser, res) => {
      const b = req.body ?? {};
      const ownerName = typeof b.ownerName === 'string' ? b.ownerName.trim() : '';
      const contactPhone = typeof b.contactPhone === 'string' ? b.contactPhone.trim() : '';
      const idRef = typeof b.idOrCompanyRef === 'string' ? b.idOrCompanyRef.trim() : '';

      if (!ownerName || !contactPhone || !idRef) {
        res.status(400).json({ error: 'Owner name, contact phone, and ID/company reference are required.' });
        return;
      }

      const db = getDb();
      const result = await db.run(
        `
        INSERT INTO vehicle_owners (owner_name, contact_phone, contact_email, id_or_company_ref, notes, is_demo)
        VALUES (?, ?, ?, ?, ?, 0)
        `,
        ownerName,
        contactPhone,
        typeof b.contactEmail === 'string' ? b.contactEmail.trim() : null,
        idRef,
        typeof b.notes === 'string' ? b.notes.trim() : null
      );

      await writeAuditLog(db, {
        user: req.authUser,
        action: 'VEHICLE_OWNER_CREATED',
        entityType: 'VEHICLE_OWNER',
        entityId: result.lastInsertRowid,
        afterObj: { ownerName, idRef },
        ipAddress: req.ip,
      });

      res.status(201).json({ id: result.lastInsertRowid });
    })
  );

  router.post(
    '/finance/ownership',
    requireOperationalAccess('manage_owner_contracts', { write: true }),
    asyncHandler(async (req: RequestWithUser, res) => {
      const b = req.body ?? {};
      const vehicleId = Number(b.vehicleId);
      const ownershipType = ['BUSINESS_OWNED', 'EXTERNAL_OWNER', 'FINANCED'].includes(b.ownershipType)
        ? String(b.ownershipType)
        : '';
      const ownerId = b.ownerId ? Number(b.ownerId) : null;
      const acquisitionDate =
        typeof b.acquisitionDate === 'string' && b.acquisitionDate ? b.acquisitionDate : new Date().toISOString().slice(0, 10);
      const acquisitionCostCents = Math.round(Number(b.acquisitionCostKsh || 0) * 100);
      const financingInstitution = typeof b.financingInstitution === 'string' ? b.financingInstitution.trim() : null;
      const totalLoanCents = Math.round(Number(b.totalLoanKsh || 0) * 100);
      const outstandingLoanCents = Math.round(Number(b.outstandingLoanKsh || 0) * 100);
      const monthlyFinancingCents = Math.round(Number(b.monthlyFinancingKsh || 0) * 100);
      const ruleNote = typeof b.ownerPayoutRuleNote === 'string' ? b.ownerPayoutRuleNote.trim() : '';

      if (
        !Number.isInteger(vehicleId) ||
        vehicleId <= 0 ||
        !ownershipType ||
        !ruleNote ||
        !Number.isFinite(acquisitionCostCents) ||
        acquisitionCostCents < 0 ||
        !Number.isFinite(totalLoanCents) ||
        totalLoanCents < 0 ||
        !Number.isFinite(outstandingLoanCents) ||
        outstandingLoanCents < 0 ||
        !Number.isFinite(monthlyFinancingCents) ||
        monthlyFinancingCents < 0
      ) {
        res.status(400).json({ error: 'Vehicle, ownership type, arrangement rule note, and valid financial figures are required.' });
        return;
      }

      const db = getDb();
      const existing = await db.queryOne<{ id: number }>(
        'SELECT id FROM vehicle_ownership_arrangements WHERE vehicle_id = ?',
        vehicleId
      );

      if (existing) {
        await db.run(
          `
          UPDATE vehicle_ownership_arrangements
          SET ownership_type = ?, owner_id = ?, acquisition_date = ?, acquisition_cost_cents = ?,
              financing_institution = ?, total_loan_cents = ?, outstanding_loan_cents = ?,
              monthly_financing_cents = ?, owner_payout_rule_note = ?, confidential_notes = ?
          WHERE vehicle_id = ?
          `,
          ownershipType,
          ownerId,
          acquisitionDate,
          acquisitionCostCents,
          financingInstitution,
          totalLoanCents,
          outstandingLoanCents,
          monthlyFinancingCents,
          ruleNote,
          typeof b.confidentialNotes === 'string' ? b.confidentialNotes.trim() : null,
          vehicleId
        );
      } else {
        await db.run(
          `
          INSERT INTO vehicle_ownership_arrangements (
            vehicle_id, ownership_type, owner_id, acquisition_date, acquisition_cost_cents,
            financing_institution, total_loan_cents, outstanding_loan_cents, monthly_financing_cents,
            owner_payout_rule_note, confidential_notes, is_demo
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
          `,
          vehicleId,
          ownershipType,
          ownerId,
          acquisitionDate,
          acquisitionCostCents,
          financingInstitution,
          totalLoanCents,
          outstandingLoanCents,
          monthlyFinancingCents,
          ruleNote,
          typeof b.confidentialNotes === 'string' ? b.confidentialNotes.trim() : null
        );
      }

      await writeAuditLog(db, {
        user: req.authUser,
        action: 'OWNERSHIP_ARRANGEMENT_SAVED',
        entityType: 'VEHICLE_OWNERSHIP',
        entityId: vehicleId,
        afterObj: { ownershipType, ownerId, outstandingLoanCents },
        ipAddress: req.ip,
      });

      res.json({ ok: true });
    })
  );

  router.post(
    '/finance/expenses',
    requireOperationalAccess('manage_expenses', { write: true }),
    asyncHandler(async (req: RequestWithUser, res) => {
      const b = req.body ?? {};
      const vehicleId = b.vehicleId ? Number(b.vehicleId) : null;
      const category = ['MAINTENANCE', 'REPAIR', 'INSURANCE', 'FINANCING', 'OWNER_PAYMENT', 'OPERATING'].includes(b.category)
        ? b.category
        : 'OPERATING';
      const description = typeof b.description === 'string' ? b.description.trim() : '';
      const amountCents = Math.round(Number(b.amountKsh || 0) * 100);
      const expenseDate =
        typeof b.expenseDate === 'string' && b.expenseDate ? b.expenseDate : new Date().toISOString().slice(0, 10);
      const reference = typeof b.reference === 'string' ? b.reference.trim() : `EXP-${String(Date.now()).slice(-5)}`;

      if (!description || amountCents <= 0) {
        res.status(400).json({ error: 'Expense description and positive amount (KSh) are required.' });
        return;
      }

      const db = getDb();
      const result = await db.run(
        `
        INSERT INTO expenses (vehicle_id, category, description, amount_cents, expense_date, reference, recorded_by_user_id, is_demo)
        VALUES (?, ?, ?, ?, ?, ?, ?, 0)
        `,
        vehicleId,
        category,
        description,
        amountCents,
        expenseDate,
        reference,
        req.authUser!.id
      );

      await writeAuditLog(db, {
        user: req.authUser,
        action: 'EXPENSE_RECORDED',
        entityType: 'EXPENSE',
        entityId: result.lastInsertRowid,
        afterObj: { vehicleId, category, amountCents, reference },
        ipAddress: req.ip,
      });

      res.status(201).json({ id: result.lastInsertRowid });
    })
  );

  router.post(
    '/finance/expenses/:id/reverse',
    requireOperationalAccess('manage_expenses', { write: true }),
    asyncHandler(async (req: RequestWithUser, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid expense ID.' });
        return;
      }
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
      if (!reason) {
        res.status(400).json({ error: 'A reversal reason is required to maintain financial audit integrity.' });
        return;
      }

      const db = getDb();
      const existing = await db.queryOne<Record<string, unknown>>('SELECT * FROM expenses WHERE id = ?', id);
      if (!existing) {
        res.status(404).json({ error: 'Expense record not found.' });
        return;
      }

      await db.run('UPDATE expenses SET is_reversed = 1, reversal_reason = ? WHERE id = ?', reason, id);
      await writeAuditLog(db, {
        user: req.authUser,
        action: 'EXPENSE_REVERSED',
        entityType: 'EXPENSE',
        entityId: id,
        beforeObj: { isReversed: 0, amountCents: existing.amount_cents },
        afterObj: { isReversed: 1, reason },
        ipAddress: req.ip,
      });
      res.json({ ok: true });
    })
  );

  router.post(
    '/finance/owner-payments',
    requireOperationalAccess('manage_owner_contracts', { write: true }),
    asyncHandler(async (req: RequestWithUser, res) => {
      const b = req.body ?? {};
      const vehicleId = Number(b.vehicleId);
      const ownerId = Number(b.ownerId);
      const leaseId = b.leaseId ? Number(b.leaseId) : null;
      const amountDueCents = Math.round(Number(b.amountDueKsh || 0) * 100);
      const amountPaidCents = Math.round(Number(b.amountPaidKsh || 0) * 100);
      const dueDate = typeof b.dueDate === 'string' && b.dueDate ? b.dueDate : new Date().toISOString().slice(0, 10);

      if (
        !Number.isInteger(vehicleId) ||
        vehicleId <= 0 ||
        !Number.isInteger(ownerId) ||
        ownerId <= 0 ||
        !Number.isFinite(amountDueCents) ||
        amountDueCents <= 0 ||
        !Number.isFinite(amountPaidCents) ||
        amountPaidCents < 0
      ) {
        res.status(400).json({ error: 'Vehicle, vehicle owner, positive amount due (KSh), and valid paid amount are required.' });
        return;
      }

      const status = amountPaidCents >= amountDueCents ? 'PAID' : amountPaidCents > 0 ? 'PARTIAL' : 'DUE';
      const db = getDb();
      const result = await db.run(
        `
        INSERT INTO owner_payments (
          vehicle_id, owner_id, lease_id, amount_due_cents, amount_paid_cents,
          status, due_date, paid_date, payment_reference, notes, is_demo
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
        `,
        vehicleId,
        ownerId,
        leaseId,
        amountDueCents,
        amountPaidCents,
        status,
        dueDate,
        amountPaidCents > 0 ? dueDate : null,
        typeof b.paymentReference === 'string' ? b.paymentReference.trim() : null,
        typeof b.notes === 'string' ? b.notes.trim() : null
      );

      await writeAuditLog(db, {
        user: req.authUser,
        action: 'OWNER_PAYMENT_CREATED',
        entityType: 'OWNER_PAYMENT',
        entityId: result.lastInsertRowid,
        afterObj: { vehicleId, ownerId, amountDueCents, amountPaidCents, status },
        ipAddress: req.ip,
      });

      res.status(201).json({ id: result.lastInsertRowid });
    })
  );

  router.patch(
    '/finance/owner-payments/:id',
    requireOperationalAccess('manage_owner_contracts', { write: true }),
    asyncHandler(async (req: RequestWithUser, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid owner payment ID.' });
        return;
      }
      const { amountPaidKsh, paymentReference } = req.body ?? {};
      const db = getDb();
      const existing = await db.queryOne<Record<string, unknown>>('SELECT * FROM owner_payments WHERE id = ?', id);
      if (!existing) {
        res.status(404).json({ error: 'Owner payment record not found.' });
        return;
      }

      const newPaidCents = Math.round(Number(amountPaidKsh ?? Number(existing.amount_paid_cents) / 100) * 100);
      if (!Number.isFinite(newPaidCents) || newPaidCents < 0) {
        res.status(400).json({ error: 'Paid amount must be a valid non-negative number.' });
        return;
      }
      const dueCents = Number(existing.amount_due_cents);
      const status = newPaidCents >= dueCents ? 'PAID' : newPaidCents > 0 ? 'PARTIAL' : 'DUE';
      const todayDate = new Date().toISOString().slice(0, 10);

      await db.run(
        `
        UPDATE owner_payments
        SET amount_paid_cents = ?,
            status = ?,
            paid_date = CASE WHEN ? > 0 THEN ? ELSE paid_date END,
            payment_reference = COALESCE(?, payment_reference)
        WHERE id = ?
        `,
        newPaidCents,
        status,
        newPaidCents,
        todayDate,
        paymentReference || null,
        id
      );

      await writeAuditLog(db, {
        user: req.authUser,
        action: 'OWNER_PAYMENT_UPDATED',
        entityType: 'OWNER_PAYMENT',
        entityId: id,
        beforeObj: { amountPaidCents: existing.amount_paid_cents, status: existing.status },
        afterObj: { amountPaidCents: newPaidCents, status },
        ipAddress: req.ip,
      });

      res.json({ ok: true });
    })
  );

  // ---------------- REPORTS ----------------
  router.get(
    '/reports',
    requireAuth,
    asyncHandler(async (req: RequestWithUser, res) => {
      const db = getDb();
      const user = req.authUser!;

      const period = typeof req.query.period === 'string' ? req.query.period : 'ALL';

      let dateFloor = '1970-01-01';
      if (period === 'DAILY') {
        dateFloor = new Date().toISOString().slice(0, 10);
      } else if (period === 'WEEKLY') {
        dateFloor = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
      } else if (period === 'MONTHLY') {
        dateFloor = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
      }

      const utilizationByVehicle = await db.queryAll(
        `
        SELECT v.registration_number, v.make, v.model, v.status,
               COUNT(l.id) as lease_count,
               COALESCE(SUM(l.duration_days), 0) as total_leased_days
        FROM vehicles v
        LEFT JOIN leases l ON l.vehicle_id = v.id AND substr(l.collection_at, 1, 10) >= ?
        GROUP BY v.id, v.registration_number, v.make, v.model, v.status
        ORDER BY total_leased_days DESC, v.id ASC
        `,
        dateFloor
      );

      const statusDistribution = await db.queryAll(`
        SELECT status, COUNT(*) as count FROM vehicles GROUP BY status
      `);

      const totalLeasesInPeriod =
        (await db.queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM leases WHERE substr(collection_at, 1, 10) >= ?', dateFloor))
          ?.cnt ?? 0;
      const totalIncidentsInPeriod =
        (await db.queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM incidents WHERE substr(occurred_at, 1, 10) >= ?', dateFloor))
          ?.cnt ?? 0;

      const purposeOfHireBreakdown = await db.queryAll(
        `
        SELECT COALESCE(purpose_of_hire, 'Not recorded') as purpose_of_hire,
               COUNT(*) as lease_count,
               COALESCE(SUM(duration_days), 0) as total_leased_days
        FROM leases
        WHERE substr(collection_at, 1, 10) >= ?
        GROUP BY COALESCE(purpose_of_hire, 'Not recorded')
        ORDER BY lease_count DESC, total_leased_days DESC
        `,
        dateFloor
      );

      const destinationSummary = await db.queryAll(
        `
        SELECT destination,
               COUNT(*) as lease_count,
               COALESCE(SUM(duration_days), 0) as total_leased_days
        FROM leases
        WHERE substr(collection_at, 1, 10) >= ?
          AND destination IS NOT NULL
          AND TRIM(destination) != ''
        GROUP BY destination
        ORDER BY lease_count DESC, total_leased_days DESC
        LIMIT 12
        `,
        dateFloor
      );

      const journeyRecords = await db.queryAll(
        `
        SELECT l.id, l.lease_ref, l.collection_at, l.expected_return_at, l.duration_days,
               l.status, l.destination, l.purpose_of_hire, l.purpose_other_detail, l.journey_description,
               v.registration_number, v.make, v.model, c.full_name as client_name
        FROM leases l
        JOIN vehicles v ON v.id = l.vehicle_id
        JOIN clients c ON c.id = l.client_id
        WHERE substr(l.collection_at, 1, 10) >= ?
        ORDER BY l.collection_at DESC
        `,
        dateFloor
      );

      const operationalReport = {
        period,
        utilizationByVehicle,
        statusDistribution,
        totalLeasesInPeriod: Number(totalLeasesInPeriod),
        totalIncidentsInPeriod: Number(totalIncidentsInPeriod),
        purposeOfHireBreakdown,
        destinationSummary,
        journeyRecords,
      };

      if (!hasSensitiveAccess(req)) {
        res.json({ operationalReport, financialReport: null });
        return;
      }

      if (user.role === 'PLATFORM_DEVELOPER' && req.supportSession) {
        await writeAuditLog(db, {
          user,
          action: 'DEVELOPER_SENSITIVE_DATA_ACCESSED',
          entityType: 'SUPPORT_SESSION',
          entityId: req.supportSession.id,
          contextNote: `Developer viewed financial reports (period=${period}, Reason: ${req.supportSession.reason}).`,
          ipAddress: req.ip,
        });
      }

      const vehicles = await db.queryAll<{
        id: number;
        registration_number: string;
        make: string;
        model: string;
      }>('SELECT id, registration_number, make, model FROM vehicles ORDER BY id ASC');

      const vehiclePerformance = await Promise.all(
        vehicles.map(async (v) => {
          const rev =
            (
              await db.queryOne<{ total: number }>(
                `
                SELECT COALESCE(SUM(amount_paid_cents), 0) as total
                FROM payments WHERE vehicle_id = ? AND verification_status = 'VERIFIED' AND payment_date >= ?
                `,
                v.id,
                dateFloor
              )
            )?.total ?? 0;

          const ownerDue =
            (
              await db.queryOne<{ total: number }>(
                `
                SELECT COALESCE(SUM(amount_due_cents), 0) as total
                FROM owner_payments WHERE vehicle_id = ? AND due_date >= ?
                `,
                v.id,
                dateFloor
              )
            )?.total ?? 0;

          const exp =
            (
              await db.queryOne<{ total: number }>(
                `
                SELECT COALESCE(SUM(amount_cents), 0) as total
                FROM expenses WHERE vehicle_id = ? AND is_reversed = 0 AND expense_date >= ?
                `,
                v.id,
                dateFloor
              )
            )?.total ?? 0;

          return {
            vehicleId: Number(v.id),
            registrationNumber: v.registration_number,
            vehicleName: `${v.make} ${v.model}`,
            verifiedRevenueCents: Number(rev),
            ownerObligationsCents: Number(ownerDue),
            expensesCents: Number(exp),
            netContributionCents: Number(rev) - Number(ownerDue) - Number(exp),
          };
        })
      );

      const expensesByCategory = await db.queryAll(
        `
        SELECT category, COALESCE(SUM(amount_cents), 0) as total_cents
        FROM expenses
        WHERE is_reversed = 0 AND expense_date >= ?
        GROUP BY category
        `,
        dateFloor
      );

      res.json({
        operationalReport,
        financialReport: {
          period,
          vehiclePerformance,
          expensesByCategory,
        },
      });
    })
  );

  // ---------------- NOTIFICATIONS ----------------
  router.get(
    '/notifications',
    requireAuth,
    asyncHandler(async (req: RequestWithUser, res) => {
      const db = getDb();
      await refreshOperationalStatusesAndNotifications(db);
      const roleScope = hasSensitiveAccess(req) ? 'ADMIN' : 'EMPLOYEE';
      const notifications = await db.queryAll(
        `
        SELECT * FROM notifications
        WHERE target_role = 'ALL' OR target_role = ?
        ORDER BY is_read ASC, created_at DESC
        LIMIT 25
        `,
        roleScope
      );
      const securityNotifications = await db.queryAll(
        `
        SELECT * FROM user_security_notifications
        WHERE user_id = ?
        ORDER BY is_read ASC, created_at DESC
        LIMIT 20
        `,
        req.authUser!.id
      );
      res.json({ notifications, securityNotifications });
    })
  );

  router.post(
    '/notifications/:id/read',
    requireAuth,
    asyncHandler(async (req: RequestWithUser, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid notification ID.' });
        return;
      }
      const roleScope = hasSensitiveAccess(req) ? 'ADMIN' : 'EMPLOYEE';
      await getDb().run(
        "UPDATE notifications SET is_read = 1 WHERE id = ? AND (target_role = 'ALL' OR target_role = ?)",
        id,
        roleScope
      );
      res.json({ ok: true });
    })
  );

  router.post(
    '/notifications/security/:id/read',
    requireAuth,
    asyncHandler(async (req: RequestWithUser, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid security notification ID.' });
        return;
      }
      await getDb().run(
        'UPDATE user_security_notifications SET is_read = 1 WHERE id = ? AND user_id = ?',
        id,
        req.authUser!.id
      );
      res.json({ ok: true });
    })
  );

  router.post(
    '/notifications/read-all',
    requireAuth,
    asyncHandler(async (req: RequestWithUser, res) => {
      const db = getDb();
      const roleScope = hasSensitiveAccess(req) ? 'ADMIN' : 'EMPLOYEE';
      await db.run(
        "UPDATE notifications SET is_read = 1 WHERE target_role = 'ALL' OR target_role = ?",
        roleScope
      );
      await db.run(
        'UPDATE user_security_notifications SET is_read = 1 WHERE user_id = ?',
        req.authUser!.id
      );
      res.json({ ok: true });
    })
  );

  // ---------------- GOVERNANCE: USERS, RBAC, AUDIT LOGS, DECISIONS, DEMO DATA ----------------
  router.get('/governance/rbac', requireAuth, (req: RequestWithUser, res) => {
    const allowed =
      req.authUser!.role === 'ADMIN' ||
      req.authUser!.role === 'PLATFORM_DEVELOPER';
    if (!allowed) {
      res.status(403).json({ error: 'Access denied for RBAC governance overview.', code: 'FORBIDDEN' });
      return;
    }
    res.json({
      rolePermissions: ROLE_PERMISSIONS,
      permissionCatalog: PERMISSION_CATALOG,
      demoToolsEnabled: isDemoToolsEnabled(),
    });
  });

  // Company-only user management (strictly excludes PLATFORM_DEVELOPER)
  router.get(
    '/users',
    requireStaffManagementAccess({ write: false }),
    asyncHandler(async (_req, res) => {
      const rows = await getDb().queryAll<{
        id: number;
        username: string;
        full_name: string;
        email: string;
        role: UserRole;
        permissions_override_json: string | null;
        is_active: number;
        must_change_password: number;
        session_version: number;
        last_login_at: string | null;
        updated_at: string | null;
        created_at: string;
        created_by_name: string | null;
      }>(
        `
        SELECT u.id, u.username, u.full_name, u.email, u.role, u.permissions_override_json,
               u.is_active, u.must_change_password, u.session_version, u.last_login_at, u.updated_at, u.created_at,
               creator.full_name as created_by_name
        FROM users u
        LEFT JOIN users creator ON creator.id = u.created_by_user_id
        WHERE u.role IN ('ADMIN', 'EMPLOYEE')
        ORDER BY u.id ASC
        `
      );
      const users = rows.map((r) => {
        const resolved = resolveUserPermissions(r.role, r.permissions_override_json);
        return {
          id: Number(r.id),
          username: r.username,
          full_name: r.full_name,
          email: r.email,
          role: r.role,
          is_active: Number(r.is_active),
          must_change_password: Number(r.must_change_password) === 1,
          session_version: Number(r.session_version || 1),
          last_login_at: r.last_login_at,
          updated_at: r.updated_at,
          created_at: r.created_at,
          created_by_name: r.created_by_name,
          effectivePermissions: resolved.permissions,
          hasCustomPermissions: resolved.hasCustomPermissions,
        };
      });
      res.json({ users });
    })
  );

  router.post(
    '/users',
    requireStaffManagementAccess({ write: true }),
    asyncHandler(async (req: RequestWithUser, res) => {
      const { username, fullName, email, role, password, permissions, generateTemporaryPassword: genTemp } =
        req.body ?? {};
      const cleanUsername = typeof username === 'string' ? username.trim().toLowerCase() : '';
      const cleanFullName = typeof fullName === 'string' ? fullName.trim() : '';
      const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';

      if (role === 'PLATFORM_DEVELOPER' || cleanUsername === 'stevedev') {
        res.status(403).json({
          error: 'Platform Developer accounts cannot be created or managed from company staff administration.',
          code: 'FORBIDDEN',
        });
        return;
      }

      if (!cleanUsername || !/^[a-zA-Z0-9._-]{3,32}$/.test(cleanUsername)) {
        res.status(400).json({ error: 'Username must be 3–32 characters (letters, numbers, dots, hyphens, underscores).' });
        return;
      }
      if (cleanFullName.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || !['ADMIN', 'EMPLOYEE'].includes(role)) {
        res.status(400).json({ error: 'Valid full name, email, and company role (EMPLOYEE or ADMIN) are required.' });
        return;
      }

      let generatedTempPassword: string | undefined;
      let effectivePassword = typeof password === 'string' ? password : '';
      if (genTemp === true || !effectivePassword) {
        if (genTemp === true) {
          generatedTempPassword = generateTemporaryPassword();
          effectivePassword = generatedTempPassword;
        }
      }

      const pwError = validateStrongPassword(effectivePassword);
      if (pwError) {
        res.status(400).json({ error: pwError });
        return;
      }

      let overrideJson: string | null = null;
      if (permissions !== undefined && permissions !== null) {
        const validPerms = validatePermissionList(permissions);
        if (!validPerms) {
          res.status(400).json({ error: 'Invalid permission list provided.' });
          return;
        }
        overrideJson = JSON.stringify(validPerms);
      }

      const db = getDb();
      const existingDup = await db.queryOne<{ username: string; email: string }>(
        'SELECT username, email FROM users WHERE LOWER(username) = ? OR LOWER(email) = ? LIMIT 1',
        cleanUsername,
        cleanEmail
      );
      if (existingDup) {
        const dupMsg =
          existingDup.username.toLowerCase() === cleanUsername
            ? 'Username already exists.'
            : 'Email address is already registered to another staff account.';
        res.status(409).json({ error: dupMsg });
        return;
      }

      const nowIso = new Date().toISOString();
      try {
        const result = await db.run(
          `
          INSERT INTO users (
            username, full_name, email, role, permissions_override_json, password_hash,
            is_active, must_change_password, session_version, created_by_user_id, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, 1, 1, 1, ?, ?)
          `,
          cleanUsername,
          cleanFullName,
          cleanEmail,
          role,
          overrideJson,
          hashPassword(effectivePassword),
          req.authUser!.id,
          nowIso
        );

        await writeAuditLog(db, {
          user: req.authUser,
          action: 'USER_CREATED',
          entityType: 'USER',
          entityId: result.lastInsertRowid,
          afterObj: {
            username: cleanUsername,
            fullName: cleanFullName,
            email: cleanEmail,
            role,
            isActive: true,
            hasCustomPermissions: overrideJson !== null,
            mustChangePassword: true,
            actingAdmin: req.authUser!.username,
            outcome: 'SUCCESS',
          },
          contextNote: `Created company ${role} account @${cleanUsername} with temporary onboarding password.`,
          ipAddress: req.ip,
        });

        res.status(201).json({
          id: result.lastInsertRowid,
          mustChangePassword: true,
          ...(generatedTempPassword ? { temporaryPassword: generatedTempPassword } : {}),
        });
      } catch (err) {
        res.status(409).json({
          error: isUniqueConstraintError(err) ? 'Username or email already exists.' : 'Failed to create user.',
        });
      }
    })
  );

  router.patch(
    '/users/:id',
    requireStaffManagementAccess({ write: true }),
    asyncHandler(async (req: RequestWithUser, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }
      const { role, isActive, fullName, email, permissions, newPassword } = req.body ?? {};
      const db = getDb();
      const existing = await db.queryOne<{
        id: number;
        username: string;
        full_name: string;
        email: string;
        role: UserRole;
        permissions_override_json: string | null;
        is_active: number;
        session_version: number;
      }>('SELECT id, username, full_name, email, role, permissions_override_json, is_active, session_version FROM users WHERE id = ?', id);

      if (!existing) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }
      if (existing.role === 'PLATFORM_DEVELOPER' || role === 'PLATFORM_DEVELOPER') {
        res.status(403).json({
          error: 'Platform Developer accounts cannot be modified through company user management.',
          code: 'FORBIDDEN',
        });
        return;
      }
      if (id === req.authUser!.id && isActive === false) {
        res.status(400).json({ error: 'You cannot deactivate your own active session account.' });
        return;
      }
      if (id === req.authUser!.id && typeof role === 'string' && role !== 'ADMIN') {
        res.status(400).json({ error: 'You cannot downgrade your own active Administrator role.' });
        return;
      }
      if (role !== undefined && !['ADMIN', 'EMPLOYEE'].includes(role)) {
        res.status(400).json({ error: 'Invalid role selected. Allowed company roles: EMPLOYEE or ADMIN.' });
        return;
      }

      const nextRole: UserRole = ['ADMIN', 'EMPLOYEE'].includes(role) ? role : existing.role;
      const nextActive = typeof isActive === 'boolean' ? (isActive ? 1 : 0) : Number(existing.is_active);
      const nextFullName = typeof fullName === 'string' ? fullName.trim() : existing.full_name;
      const nextEmail = typeof email === 'string' ? email.trim().toLowerCase() : existing.email;

      if (nextFullName.length < 2) {
        res.status(400).json({ error: 'Full name must be at least 2 characters.' });
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
        res.status(400).json({ error: 'A valid work email address is required.' });
        return;
      }

      const emailConflict = await db.queryOne<{ id: number }>(
        'SELECT id FROM users WHERE LOWER(email) = ? AND id != ? LIMIT 1',
        nextEmail,
        id
      );
      if (emailConflict) {
        res.status(409).json({ error: 'Email address is already registered to another staff account.' });
        return;
      }

      if (existing.role === 'ADMIN' && Number(existing.is_active) === 1 && (nextRole !== 'ADMIN' || nextActive !== 1)) {
        const otherActiveAdmins = await db.queryOne<{ cnt: number }>(
          "SELECT COUNT(*) AS cnt FROM users WHERE role = 'ADMIN' AND is_active = 1 AND id != ?",
          id
        );
        if (Number(otherActiveAdmins?.cnt ?? 0) === 0) {
          res.status(400).json({
            error: 'Cannot deactivate or downgrade the last active Administrator account. Assign another active Administrator first.',
            code: 'LAST_ACTIVE_ADMIN_PROTECTED',
          });
          return;
        }
      }

      let nextOverrideJson = existing.permissions_override_json;
      if (permissions === null) {
        nextOverrideJson = null;
      } else if (permissions !== undefined) {
        const validPerms = validatePermissionList(permissions);
        if (!validPerms) {
          res.status(400).json({ error: 'Invalid permissions array supplied.' });
          return;
        }
        if (id === req.authUser!.id && !validPerms.includes('manage_users')) {
          res.status(400).json({ error: 'You cannot remove manage_users from your own active session account.' });
          return;
        }
        nextOverrideJson = JSON.stringify(validPerms);
      }

      const hasNewPassword = typeof newPassword === 'string' && newPassword.length > 0;
      if (hasNewPassword) {
        const pwError = validateStrongPassword(newPassword);
        if (pwError) {
          res.status(400).json({ error: pwError });
          return;
        }
      }

      const shouldBumpSessionVersion =
        hasNewPassword ||
        nextActive !== Number(existing.is_active) ||
        nextRole !== existing.role ||
        nextOverrideJson !== existing.permissions_override_json;
      const nextSessionVersion = shouldBumpSessionVersion
        ? Number(existing.session_version || 1) + 1
        : Number(existing.session_version || 1);
      const nowIso = new Date().toISOString();

      try {
        await db.run(
          `
          UPDATE users
          SET role = ?, is_active = ?, full_name = ?, email = ?, permissions_override_json = ?,
              session_version = ?, updated_at = ?
          WHERE id = ?
          `,
          nextRole,
          nextActive,
          nextFullName,
          nextEmail,
          nextOverrideJson,
          nextSessionVersion,
          nowIso,
          id
        );

        if (hasNewPassword) {
          await db.run(
            'UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?',
            hashPassword(newPassword),
            id
          );
        }
        if (shouldBumpSessionVersion) {
          await revokeAllSessionsForUser(
            db,
            id,
            nextActive === 0 ? 'ACCOUNT_DISABLED' : hasNewPassword ? 'PASSWORD_RESET' : 'ROLE_OR_PERMS_CHANGED',
            nowIso
          );
        }
        if (nextActive !== Number(existing.is_active)) {
          await createUserSecurityNotification(db, {
            userId: id,
            severity: nextActive === 0 ? 'CRITICAL' : 'INFO',
            eventType: nextActive === 0 ? 'ACCOUNT_DISABLED' : 'ACCOUNT_REACTIVATED',
            title: nextActive === 0 ? 'Account Disabled' : 'Account Reactivated',
            message:
              nextActive === 0
                ? `Your account was disabled by @${req.authUser!.username} and active sessions were terminated.`
                : `Your account was reactivated by @${req.authUser!.username}. You may sign in again.`,
            actorUsername: req.authUser!.username,
          });
        } else if (hasNewPassword) {
          await createUserSecurityNotification(db, {
            userId: id,
            severity: 'WARNING',
            eventType: 'PASSWORD_RESET',
            title: 'Password Reset by Administrator',
            message: `Your password was reset by @${req.authUser!.username}. You must set a new password at next sign-in.`,
            actorUsername: req.authUser!.username,
          });
        }

        const prevResolved = resolveUserPermissions(existing.role, existing.permissions_override_json);
        const nextResolved = resolveUserPermissions(nextRole, nextOverrideJson);

        const statusChangedOnly =
          nextActive !== Number(existing.is_active) &&
          nextRole === existing.role &&
          nextOverrideJson === existing.permissions_override_json &&
          !hasNewPassword;
        const roleChangedOnly =
          nextRole !== existing.role &&
          nextActive === Number(existing.is_active) &&
          !hasNewPassword;

        const auditAction = statusChangedOnly
          ? nextActive === 0
            ? 'USER_DEACTIVATED'
            : 'USER_REACTIVATED'
          : roleChangedOnly
          ? 'USER_ROLE_CHANGED'
          : 'USER_PERMISSIONS_UPDATED';

        const contextNote = statusChangedOnly
          ? `${nextActive === 0 ? 'Deactivated' : 'Reactivated'} staff account @${existing.username}${
              nextActive === 0 ? ' and revoked all active sessions' : ''
            }.`
          : roleChangedOnly
          ? `Changed role for @${existing.username} from ${existing.role} to ${nextRole} and refreshed sessions.`
          : hasNewPassword
          ? `Updated role/permissions and reset password for @${existing.username}.`
          : `Updated role/permissions for @${existing.username}.`;

        await writeAuditLog(db, {
          user: req.authUser,
          action: auditAction,
          entityType: 'USER',
          entityId: id,
          beforeObj: {
            username: existing.username,
            role: existing.role,
            isActive: Number(existing.is_active) === 1,
            fullName: existing.full_name,
            email: existing.email,
            permissionsCount: prevResolved.permissions.length,
            hasCustomPermissions: prevResolved.hasCustomPermissions,
          },
          afterObj: {
            username: existing.username,
            role: nextRole,
            isActive: nextActive === 1,
            fullName: nextFullName,
            email: nextEmail,
            permissionsCount: nextResolved.permissions.length,
            hasCustomPermissions: nextResolved.hasCustomPermissions,
            passwordReset: hasNewPassword,
            sessionsRevoked: shouldBumpSessionVersion,
            actingAdmin: req.authUser!.username,
            outcome: 'SUCCESS',
          },
          contextNote,
          ipAddress: req.ip,
        });
        res.json({ ok: true });
      } catch (err) {
        res.status(409).json({
          error: isUniqueConstraintError(err) ? 'Username or email already exists.' : 'Failed to update user.',
        });
      }
    })
  );

  router.post(
    '/users/:id/reset-password',
    requireStaffManagementAccess({ write: true }),
    asyncHandler(async (req: RequestWithUser, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }
      const db = getDb();
      const target = await db.queryOne<{ id: number; username: string; role: UserRole; session_version: number }>(
        'SELECT id, username, role, session_version FROM users WHERE id = ?',
        id
      );
      if (!target) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }
      if (target.role === 'PLATFORM_DEVELOPER') {
        res.status(403).json({ error: 'Platform Developer accounts cannot be modified here.', code: 'FORBIDDEN' });
        return;
      }

      const b = req.body ?? {};
      let generatedTempPassword: string | undefined;
      let nextPassword = typeof b.newPassword === 'string' ? b.newPassword : '';
      if (b.generateTemporaryPassword === true || !nextPassword) {
        generatedTempPassword = generateTemporaryPassword();
        nextPassword = generatedTempPassword;
      }

      const pwError = validateStrongPassword(nextPassword);
      if (pwError) {
        res.status(400).json({ error: pwError });
        return;
      }

      const nextVersion = Number(target.session_version || 1) + 1;
      const nowIso = new Date().toISOString();
      await db.run(
        `
        UPDATE users
        SET password_hash = ?, must_change_password = 1, session_version = ?,
            failed_login_attempts = 0, locked_until = NULL, updated_at = ?
        WHERE id = ?
        `,
        hashPassword(nextPassword),
        nextVersion,
        nowIso,
        id
      );
      await revokeAllSessionsForUser(db, id, 'PASSWORD_RESET', nowIso);
      await createUserSecurityNotification(db, {
        userId: id,
        severity: 'WARNING',
        eventType: 'PASSWORD_RESET',
        title: 'Password Reset by Administrator',
        message: `Your password was reset by @${req.authUser!.username} and all previous sessions were signed out. You will be prompted to set a personal password on next login.`,
        actorUsername: req.authUser!.username,
      });

      await writeAuditLog(db, {
        user: req.authUser,
        action: 'USER_PASSWORD_RESET',
        entityType: 'USER',
        entityId: id,
        beforeObj: {
          username: target.username,
          role: target.role,
          sessionVersion: Number(target.session_version || 1),
        },
        afterObj: {
          username: target.username,
          role: target.role,
          mustChangePassword: true,
          sessionVersion: nextVersion,
          sessionsRevoked: true,
          actingAdmin: req.authUser!.username,
          outcome: 'SUCCESS',
        },
        contextNote: `Administrator reset password for @${target.username} and invalidated active sessions (must change on next sign-in).`,
        ipAddress: req.ip,
      });

      res.json({
        ok: true,
        mustChangePassword: true,
        ...(generatedTempPassword ? { temporaryPassword: generatedTempPassword } : {}),
      });
    })
  );

  router.post(
    '/users/:id/revoke-sessions',
    requireStaffManagementAccess({ write: true }),
    asyncHandler(async (req: RequestWithUser, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }
      const db = getDb();
      const target = await db.queryOne<{ id: number; username: string; role: UserRole; session_version: number }>(
        'SELECT id, username, role, session_version FROM users WHERE id = ?',
        id
      );
      if (!target) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }
      if (target.role === 'PLATFORM_DEVELOPER') {
        res.status(403).json({ error: 'Platform Developer sessions are isolated from company user management.', code: 'FORBIDDEN' });
        return;
      }
      if (id === req.authUser!.id) {
        res.status(400).json({ error: 'Use Sign Out to terminate your own current session.' });
        return;
      }

      const nowIso = new Date().toISOString();
      await db.run(
        'UPDATE users SET session_version = session_version + 1, updated_at = ? WHERE id = ?',
        nowIso,
        id
      );
      await revokeAllSessionsForUser(db, id, 'ADMIN_FORCE_LOGOUT', nowIso);
      await createUserSecurityNotification(db, {
        userId: id,
        severity: 'WARNING',
        eventType: 'SESSION_TERMINATED',
        title: 'Active Sessions Terminated',
        message: `All active sessions for your account were signed out by @${req.authUser!.username}.`,
        actorUsername: req.authUser!.username,
      });

      await writeAuditLog(db, {
        user: req.authUser,
        action: 'USER_SESSIONS_REVOKED',
        entityType: 'USER',
        entityId: id,
        afterObj: {
          username: target.username,
          actingAdmin: req.authUser!.username,
          outcome: 'SUCCESS',
        },
        contextNote: `Administrator force-revoked all active sessions for @${target.username}.`,
        ipAddress: req.ip,
      });

      res.json({ ok: true });
    })
  );

  router.get(
    '/audit-logs',
    requirePermission('view_audit_logs'),
    asyncHandler(async (req: RequestWithUser, res) => {
      const db = getDb();
      const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
      const entityType = typeof req.query.entityType === 'string' ? req.query.entityType.trim().toUpperCase() : '';
      const role = typeof req.query.role === 'string' ? req.query.role.trim().toUpperCase() : '';
      const rawLimit = Number(req.query.limit || 250);
      const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 10), 500) : 250;

      let query = `
        SELECT id, user_id, username_snapshot, user_role_snapshot, action,
               entity_type, entity_id, before_json, after_json, context_note, ip_address, created_at
        FROM audit_logs
        WHERE 1=1
      `;
      const params: Array<string | number> = [];
      if (entityType && entityType !== 'ALL') {
        query += ' AND entity_type = ?';
        params.push(entityType);
      }
      if (role && role !== 'ALL') {
        query += ' AND user_role_snapshot = ?';
        params.push(role);
      }
      if (search) {
        query += ` AND (
          LOWER(username_snapshot) LIKE ? OR
          LOWER(action) LIKE ? OR
          LOWER(entity_type) LIKE ? OR
          LOWER(COALESCE(entity_id, '')) LIKE ? OR
          LOWER(COALESCE(context_note, '')) LIKE ?
        )`;
        const pat = `%${search}%`;
        params.push(pat, pat, pat, pat, pat);
      }
      query += ' ORDER BY id DESC LIMIT ?';
      params.push(limit);

      const rows = await db.queryAll(query, ...params);
      const entityTypes = (
        await db.queryAll<{ entity_type: string }>('SELECT DISTINCT entity_type FROM audit_logs ORDER BY entity_type ASC')
      ).map((r) => r.entity_type);

      res.json({ logs: rows, entityTypes });
    })
  );

  // ---------------- BUSINESS DECISIONS GOVERNANCE ----------------
  router.get(
    '/system/decisions',
    requireAuth,
    asyncHandler(async (_req, res) => {
      const db = getDb();
      const rows = await db.queryAll<{
        id: number;
        topic: string;
        category: string;
        impact: string;
        current_placeholder: string;
        proposed_resolution: string | null;
        owner: string;
        status: string;
        decided_by_name: string | null;
        decided_at: string | null;
        updated_at: string;
      }>(`
        SELECT id, topic, category, impact, current_placeholder, proposed_resolution,
               owner, status, decided_by_name, decided_at, updated_at
        FROM business_decisions
        ORDER BY id ASC
      `);

      const decisions = rows.map((r) => ({
        id: Number(r.id),
        topic: r.topic,
        category: r.category,
        impact: r.impact,
        currentPlaceholder: r.current_placeholder,
        proposedResolution: r.proposed_resolution,
        owner: r.owner,
        status: r.status,
        decidedByName: r.decided_by_name,
        decidedAt: r.decided_at,
        updatedAt: r.updated_at,
      }));

      const summary = {
        total: decisions.length,
        pending: decisions.filter((d) => d.status === 'PENDING_CONFIRMATION').length,
        inReview: decisions.filter((d) => d.status === 'IN_REVIEW').length,
        approved: decisions.filter((d) => d.status === 'APPROVED').length,
        deferred: decisions.filter((d) => d.status === 'DEFERRED').length,
      };

      res.json({ decisions, summary });
    })
  );

  router.post(
    '/system/decisions',
    requirePermission('manage_decisions'),
    asyncHandler(async (req: RequestWithUser, res) => {
      const b = req.body ?? {};
      const topic = typeof b.topic === 'string' ? b.topic.trim() : '';
      const category = ['COMMERCIAL', 'FINANCIAL', 'OPERATIONS', 'LEGAL', 'TECHNICAL'].includes(b.category)
        ? b.category
        : 'OPERATIONS';
      const impact = typeof b.impact === 'string' ? b.impact.trim() : '';
      const currentPlaceholder = typeof b.currentPlaceholder === 'string' ? b.currentPlaceholder.trim() : '';
      const proposedResolution = typeof b.proposedResolution === 'string' ? b.proposedResolution.trim() : null;
      const owner = typeof b.owner === 'string' && b.owner.trim() ? b.owner.trim() : 'Administrators';
      const status = ['PENDING_CONFIRMATION', 'IN_REVIEW', 'APPROVED', 'DEFERRED'].includes(b.status)
        ? b.status
        : 'PENDING_CONFIRMATION';

      if (!topic || !impact || !currentPlaceholder) {
        res.status(400).json({ error: 'Topic, impact, and current operational rule/placeholder are required.' });
        return;
      }

      const db = getDb();
      const isFinal = status === 'APPROVED' || status === 'DEFERRED';
      const result = await db.run(
        `
        INSERT INTO business_decisions (
          topic, category, impact, current_placeholder, proposed_resolution,
          owner, status, decided_by_user_id, decided_by_name, decided_at, is_demo
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
        `,
        topic,
        category,
        impact,
        currentPlaceholder,
        proposedResolution || null,
        owner,
        status,
        isFinal ? req.authUser!.id : null,
        isFinal ? req.authUser!.fullName : null,
        isFinal ? new Date().toISOString() : null
      );

      const newId = result.lastInsertRowid;
      await writeAuditLog(db, {
        user: req.authUser,
        action: 'BUSINESS_DECISION_CREATED',
        entityType: 'BUSINESS_DECISION',
        entityId: newId,
        afterObj: { topic, category, status, owner },
        contextNote: `Logged governance business decision #${newId}: ${topic}.`,
        ipAddress: req.ip,
      });

      res.status(201).json({ id: newId });
    })
  );

  router.patch(
    '/system/decisions/:id',
    requirePermission('manage_decisions'),
    asyncHandler(async (req: RequestWithUser, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid decision ID.' });
        return;
      }
      const db = getDb();
      const existing = await db.queryOne<Record<string, unknown>>('SELECT * FROM business_decisions WHERE id = ?', id);
      if (!existing) {
        res.status(404).json({ error: 'Business decision not found.' });
        return;
      }

      const b = req.body ?? {};
      const nextTopic = typeof b.topic === 'string' && b.topic.trim() ? b.topic.trim() : String(existing.topic);
      const nextCategory = ['COMMERCIAL', 'FINANCIAL', 'OPERATIONS', 'LEGAL', 'TECHNICAL'].includes(b.category)
        ? b.category
        : String(existing.category);
      const nextImpact = typeof b.impact === 'string' && b.impact.trim() ? b.impact.trim() : String(existing.impact);
      const nextPlaceholder =
        typeof b.currentPlaceholder === 'string' && b.currentPlaceholder.trim()
          ? b.currentPlaceholder.trim()
          : String(existing.current_placeholder);
      const nextResolution =
        b.proposedResolution !== undefined
          ? typeof b.proposedResolution === 'string'
            ? b.proposedResolution.trim() || null
            : null
          : (existing.proposed_resolution as string | null);
      const nextOwner = typeof b.owner === 'string' && b.owner.trim() ? b.owner.trim() : String(existing.owner);
      const nextStatus = ['PENDING_CONFIRMATION', 'IN_REVIEW', 'APPROVED', 'DEFERRED'].includes(b.status)
        ? b.status
        : String(existing.status);

      const shouldStampSignoff = nextStatus === 'APPROVED' || nextStatus === 'DEFERRED';
      const decidedById = shouldStampSignoff ? req.authUser!.id : null;
      const decidedByName = shouldStampSignoff ? req.authUser!.fullName : null;
      const decidedAt = shouldStampSignoff ? new Date().toISOString() : null;

      await db.run(
        `
        UPDATE business_decisions
        SET topic = ?, category = ?, impact = ?, current_placeholder = ?,
            proposed_resolution = ?, owner = ?, status = ?,
            decided_by_user_id = ?, decided_by_name = ?, decided_at = ?,
            updated_at = ?
        WHERE id = ?
        `,
        nextTopic,
        nextCategory,
        nextImpact,
        nextPlaceholder,
        nextResolution,
        nextOwner,
        nextStatus,
        decidedById,
        decidedByName,
        decidedAt,
        new Date().toISOString(),
        id
      );

      await writeAuditLog(db, {
        user: req.authUser,
        action: 'BUSINESS_DECISION_UPDATED',
        entityType: 'BUSINESS_DECISION',
        entityId: id,
        beforeObj: {
          status: existing.status,
          currentPlaceholder: existing.current_placeholder,
          proposedResolution: existing.proposed_resolution,
          owner: existing.owner,
        },
        afterObj: {
          status: nextStatus,
          currentPlaceholder: nextPlaceholder,
          proposedResolution: nextResolution,
          owner: nextOwner,
        },
        contextNote: `Updated decision #${id} (${nextTopic}) to ${nextStatus}.`,
        ipAddress: req.ip,
      });

      res.json({ ok: true });
    })
  );

  // ---------------- DEMONSTRATION DATA MANAGEMENT (NON-PRODUCTION ONLY WHEN ENABLED) ----------------
  router.use('/demo', (_req, res, next) => {
    if (!isDemoToolsEnabled()) {
      res.status(403).json({
        error: 'Demonstration tools are disabled in this environment.',
        code: 'DEMO_TOOLS_DISABLED',
      });
      return;
    }
    next();
  });

  router.get(
    '/demo/overview',
    requirePermission('reset_demo_data'),
    asyncHandler(async (req: RequestWithUser, res) => {
      const db = getDb();
      const canViewFinancials = hasPermission(req.authUser, 'view_financials');

      const countPair = async (table: string) => {
        const row = (await db.queryOne<{ demo_count: number; live_count: number }>(`
          SELECT
            COALESCE(SUM(CASE WHEN is_demo = 1 THEN 1 ELSE 0 END), 0) as demo_count,
            COALESCE(SUM(CASE WHEN is_demo = 0 THEN 1 ELSE 0 END), 0) as live_count
          FROM ${table}
        `)) ?? { demo_count: 0, live_count: 0 };
        return { demo: Number(row.demo_count), live: Number(row.live_count) };
      };

      const counts: Record<string, { demo: number; live: number }> = {
        vehicles: await countPair('vehicles'),
        clients: await countPair('clients'),
        bookings: await countPair('bookings'),
        leases: await countPair('leases'),
        payments: await countPair('payments'),
        maintenance: await countPair('maintenance_records'),
        incidents: await countPair('incidents'),
        contracts: await countPair('contracts'),
      };
      if (canViewFinancials) {
        counts.owners = await countPair('vehicle_owners');
        counts.expenses = await countPair('expenses');
      }

      const vehicles = await db.queryAll(
        'SELECT id, registration_number, make, model, year, category, color, status, daily_rate_cents, condition_summary, current_mileage, created_at FROM vehicles WHERE is_demo = 1 ORDER BY id DESC'
      );
      const clients = await db.queryAll(
        'SELECT id, full_name, phone, email, national_id_or_passport, driver_license_no, address, internal_notes, created_at FROM clients WHERE is_demo = 1 ORDER BY id DESC'
      );
      const bookings = await db.queryAll(`
        SELECT b.id, b.booking_ref, b.collection_at, b.expected_return_at, b.status, b.agreed_charge_cents, b.notes,
               v.registration_number, c.full_name as client_name
        FROM bookings b
        JOIN vehicles v ON v.id = b.vehicle_id
        JOIN clients c ON c.id = b.client_id
        WHERE b.is_demo = 1
        ORDER BY b.id DESC
      `);
      const maintenance = await db.queryAll(`
        SELECT m.id, m.vehicle_id, m.record_type, m.title, m.description, m.scheduled_date, m.status,
               v.registration_number
               ${canViewFinancials ? ', m.cost_cents' : ''}
        FROM maintenance_records m
        JOIN vehicles v ON v.id = m.vehicle_id
        WHERE m.is_demo = 1
        ORDER BY m.id DESC
      `);
      const incidents = await db.queryAll(`
        SELECT i.id, i.vehicle_id, i.incident_type, i.occurred_at, i.description, i.evidence_note,
               i.resolution_status, v.registration_number, c.full_name as client_name
        FROM incidents i
        JOIN vehicles v ON v.id = i.vehicle_id
        LEFT JOIN clients c ON c.id = i.client_id
        WHERE i.is_demo = 1
        ORDER BY i.id DESC
      `);

      const records: Record<string, unknown[]> = {
        vehicles,
        clients,
        bookings,
        maintenance,
        incidents,
      };

      if (canViewFinancials) {
        records.owners = await db.queryAll(
          'SELECT id, owner_name, contact_phone, contact_email, id_or_company_ref, notes, created_at FROM vehicle_owners WHERE is_demo = 1 ORDER BY id DESC'
        );
        records.expenses = await db.queryAll(`
          SELECT e.id, e.vehicle_id, e.category, e.description, e.amount_cents, e.expense_date, e.reference, e.is_reversed,
                 v.registration_number
          FROM expenses e
          LEFT JOIN vehicles v ON v.id = e.vehicle_id
          WHERE e.is_demo = 1
          ORDER BY e.id DESC
        `);
      }

      res.json({ counts, records, canViewFinancials });
    })
  );

  router.post(
    '/demo/records',
    requirePermission('manage_demo_data'),
    asyncHandler(async (req: RequestWithUser, res) => {
      const db = getDb();
      const b = req.body ?? {};
      const entityType = typeof b.entityType === 'string' ? b.entityType.trim().toUpperCase() : '';
      const canViewFinancials = hasPermission(req.authUser, 'view_financials');

      try {
        if (entityType === 'VEHICLE') {
          const reg = typeof b.registrationNumber === 'string' ? b.registrationNumber.trim().toUpperCase() : '';
          const make = typeof b.make === 'string' ? b.make.trim() : '';
          const model = typeof b.model === 'string' ? b.model.trim() : '';
          const year = Number(b.year || new Date().getFullYear());
          const vin =
            typeof b.vinOrChassis === 'string' && b.vinOrChassis.trim()
              ? b.vinOrChassis.trim().toUpperCase()
              : `DEMO-VIN-${Date.now()}`;
          const category = ['SUV', 'Sedan', 'Crossover', 'Executive'].includes(b.category) ? b.category : 'SUV';
          const color = typeof b.color === 'string' && b.color.trim() ? b.color.trim() : 'Silver';
          const dailyRateCents = Math.round(Number(b.dailyRateKsh || 6500) * 100);
          const conditionSummary =
            typeof b.conditionSummary === 'string' && b.conditionSummary.trim()
              ? b.conditionSummary.trim()
              : 'Illustrative demonstration vehicle record.';
          if (!reg || !make || !model) {
            res.status(400).json({ error: 'Registration number, make, and model are required for a demo vehicle.' });
            return;
          }
          const nextDate = new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10);
          const result = await db.run(
            `
            INSERT INTO vehicles (
              registration_number, make, model, year, vin_or_chassis, category, color,
              current_mileage, condition_summary, status, daily_rate_cents,
              insurance_provider, insurance_policy_number, insurance_expiry_date,
              service_interval_km, next_service_mileage, next_service_date, is_demo
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'AVAILABLE', ?, 'Demo Comprehensive Insurer', ?, ?, 10000, 10000, ?, 1)
            `,
            reg,
            make,
            model,
            year,
            vin,
            category,
            color,
            Number(b.currentMileage || 25000),
            conditionSummary,
            dailyRateCents,
            `DEMO-POL-${Date.now().toString().slice(-6)}`,
            nextDate,
            nextDate
          );
          const newId = result.lastInsertRowid;
          await writeAuditLog(db, {
            user: req.authUser,
            action: 'DEMO_RECORD_CREATED',
            entityType: 'DEMO_VEHICLE',
            entityId: newId,
            afterObj: { registrationNumber: reg, make, model, isDemo: true },
            contextNote: `Created demonstration vehicle ${reg} (${make} ${model}).`,
            ipAddress: req.ip,
          });
          res.status(201).json({ id: newId });
          return;
        }

        if (entityType === 'CLIENT') {
          const fullName = typeof b.fullName === 'string' ? b.fullName.trim() : '';
          const phone = typeof b.phone === 'string' ? b.phone.trim() : '';
          const nationalId =
            typeof b.nationalId === 'string' && b.nationalId.trim()
              ? b.nationalId.trim().toUpperCase()
              : `DEMO-ID-${Date.now().toString().slice(-6)}`;
          const licenseNo =
            typeof b.driverLicenseNo === 'string' && b.driverLicenseNo.trim()
              ? b.driverLicenseNo.trim().toUpperCase()
              : `DL-DEMO-${Date.now().toString().slice(-5)}`;
          if (!fullName || !phone) {
            res.status(400).json({ error: 'Full name and phone are required for a demo client.' });
            return;
          }
          const result = await db.run(
            `
            INSERT INTO clients (
              full_name, phone, email, national_id_or_passport, driver_license_no,
              address, is_returning, internal_notes, is_demo
            ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, 1)
            `,
            fullName,
            phone,
            typeof b.email === 'string' && b.email.trim() ? b.email.trim() : null,
            nationalId,
            licenseNo,
            typeof b.address === 'string' && b.address.trim() ? b.address.trim() : 'Westlands, Nairobi (Demo)',
            typeof b.internalNotes === 'string' && b.internalNotes.trim()
              ? b.internalNotes.trim()
              : 'Created via Demonstration Data Console.'
          );
          const newId = result.lastInsertRowid;
          await writeAuditLog(db, {
            user: req.authUser,
            action: 'DEMO_RECORD_CREATED',
            entityType: 'DEMO_CLIENT',
            entityId: newId,
            afterObj: { fullName, phone, nationalId, isDemo: true },
            contextNote: `Created demonstration client ${fullName}.`,
            ipAddress: req.ip,
          });
          res.status(201).json({ id: newId });
          return;
        }

        if (entityType === 'MAINTENANCE') {
          const vehicleId = Number(b.vehicleId);
          const title = typeof b.title === 'string' ? b.title.trim() : '';
          const description =
            typeof b.description === 'string' && b.description.trim() ? b.description.trim() : 'Demo maintenance task.';
          const scheduledDate =
            typeof b.scheduledDate === 'string' && b.scheduledDate ? b.scheduledDate : new Date().toISOString().slice(0, 10);
          if (!vehicleId || !title) {
            res.status(400).json({ error: 'Vehicle and maintenance title are required.' });
            return;
          }
          const veh = await db.queryOne<{ id: number; current_mileage: number; is_demo: number }>(
            'SELECT id, current_mileage, is_demo FROM vehicles WHERE id = ?',
            vehicleId
          );
          if (!veh || Number(veh.is_demo) !== 1) {
            res.status(400).json({ error: 'Demo maintenance records must target an existing demonstration vehicle.' });
            return;
          }
          const result = await db.run(
            `
            INSERT INTO maintenance_records (
              vehicle_id, record_type, title, description, mileage_at_service,
              scheduled_date, status, cost_cents, recorded_by_user_id, is_demo
            ) VALUES (?, 'SCHEDULED_SERVICE', ?, ?, ?, ?, 'UPCOMING', 0, ?, 1)
            `,
            vehicleId,
            title,
            description,
            veh.current_mileage,
            scheduledDate,
            req.authUser!.id
          );
          const newId = result.lastInsertRowid;
          await writeAuditLog(db, {
            user: req.authUser,
            action: 'DEMO_RECORD_CREATED',
            entityType: 'DEMO_MAINTENANCE',
            entityId: newId,
            afterObj: { vehicleId, title, scheduledDate, isDemo: true },
            contextNote: `Created demonstration maintenance record "${title}".`,
            ipAddress: req.ip,
          });
          res.status(201).json({ id: newId });
          return;
        }

        if (entityType === 'INCIDENT') {
          const vehicleId = Number(b.vehicleId);
          const description = typeof b.description === 'string' ? b.description.trim() : '';
          const incidentType = [
            'VEHICLE_DAMAGE',
            'TRAFFIC_VIOLATION',
            'SPEEDING',
            'UNPAID_CHARGE',
            'LATE_RETURN',
            'OTHER',
          ].includes(b.incidentType)
            ? b.incidentType
            : 'OTHER';
          if (!vehicleId || !description) {
            res.status(400).json({ error: 'Demo vehicle and incident description are required.' });
            return;
          }
          const veh = await db.queryOne<{ id: number; is_demo: number }>(
            'SELECT id, is_demo FROM vehicles WHERE id = ?',
            vehicleId
          );
          if (!veh || Number(veh.is_demo) !== 1) {
            res.status(400).json({ error: 'Demo incidents must target an existing demonstration vehicle.' });
            return;
          }
          const result = await db.run(
            `
            INSERT INTO incidents (
              vehicle_id, client_id, incident_type, occurred_at, description,
              evidence_note, client_liable, charge_amount_cents, resolution_status, recorded_by_user_id, is_demo
            ) VALUES (?, NULL, ?, ?, ?, ?, 0, 0, 'OPEN', ?, 1)
            `,
            vehicleId,
            incidentType,
            new Date().toISOString(),
            description,
            typeof b.evidenceNote === 'string' && b.evidenceNote.trim() ? b.evidenceNote.trim() : 'Demo incident test entry.',
            req.authUser!.id
          );
          const newId = result.lastInsertRowid;
          await writeAuditLog(db, {
            user: req.authUser,
            action: 'DEMO_RECORD_CREATED',
            entityType: 'DEMO_INCIDENT',
            entityId: newId,
            afterObj: { vehicleId, incidentType, description, isDemo: true },
            contextNote: `Created demonstration incident (${incidentType}).`,
            ipAddress: req.ip,
          });
          res.status(201).json({ id: newId });
          return;
        }

        if (entityType === 'OWNER') {
          if (!canViewFinancials) {
            res.status(403).json({ error: 'Financial/owner permission required to create demo owner records.', code: 'FORBIDDEN' });
            return;
          }
          const ownerName = typeof b.ownerName === 'string' ? b.ownerName.trim() : '';
          const contactPhone = typeof b.contactPhone === 'string' ? b.contactPhone.trim() : '';
          if (!ownerName || !contactPhone) {
            res.status(400).json({ error: 'Owner name and contact phone are required.' });
            return;
          }
          const result = await db.run(
            `
            INSERT INTO vehicle_owners (owner_name, contact_phone, contact_email, id_or_company_ref, notes, is_demo)
            VALUES (?, ?, ?, ?, ?, 1)
            `,
            ownerName,
            contactPhone,
            typeof b.contactEmail === 'string' ? b.contactEmail.trim() : null,
            typeof b.idOrCompanyRef === 'string' && b.idOrCompanyRef.trim()
              ? b.idOrCompanyRef.trim()
              : `DEMO-OWN-${Date.now().toString().slice(-4)}`,
            typeof b.notes === 'string' ? b.notes.trim() : 'Demo external vehicle owner.'
          );
          const newId = result.lastInsertRowid;
          await writeAuditLog(db, {
            user: req.authUser,
            action: 'DEMO_RECORD_CREATED',
            entityType: 'DEMO_OWNER',
            entityId: newId,
            afterObj: { ownerName, isDemo: true },
            contextNote: `Created demonstration vehicle owner ${ownerName}.`,
            ipAddress: req.ip,
          });
          res.status(201).json({ id: newId });
          return;
        }

        if (entityType === 'EXPENSE') {
          if (!canViewFinancials) {
            res.status(403).json({ error: 'Financial permission required to create demo expenses.', code: 'FORBIDDEN' });
            return;
          }
          const description = typeof b.description === 'string' ? b.description.trim() : '';
          const amountCents = Math.round(Number(b.amountKsh || 0) * 100);
          const category = ['MAINTENANCE', 'REPAIR', 'INSURANCE', 'FINANCING', 'OWNER_PAYMENT', 'OPERATING'].includes(b.category)
            ? b.category
            : 'OPERATING';
          const vehicleId = b.vehicleId ? Number(b.vehicleId) : null;
          if (!description || amountCents <= 0) {
            res.status(400).json({ error: 'Expense description and positive amount (KSh) are required.' });
            return;
          }
          const result = await db.run(
            `
            INSERT INTO expenses (
              vehicle_id, category, description, amount_cents, expense_date,
              reference, recorded_by_user_id, is_reversed, is_demo
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1)
            `,
            vehicleId,
            category,
            description,
            amountCents,
            new Date().toISOString().slice(0, 10),
            `EXP-DEMO-${Date.now().toString().slice(-5)}`,
            req.authUser!.id
          );
          const newId = result.lastInsertRowid;
          await writeAuditLog(db, {
            user: req.authUser,
            action: 'DEMO_RECORD_CREATED',
            entityType: 'DEMO_EXPENSE',
            entityId: newId,
            afterObj: { category, description, amountCents, isDemo: true },
            contextNote: `Created demonstration expense (${category}).`,
            ipAddress: req.ip,
          });
          res.status(201).json({ id: newId });
          return;
        }

        res.status(400).json({ error: 'Unsupported demonstration entity type.' });
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          res.status(409).json({ error: 'A record with that unique registration, VIN, or ID already exists.' });
          return;
        }
        res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create demo record.' });
      }
    })
  );

  router.patch(
    '/demo/records/:entityType/:id',
    requirePermission('manage_demo_data'),
    asyncHandler(async (req: RequestWithUser, res) => {
      const entityType = String(req.params.entityType || '').toUpperCase();
      const id = Number(req.params.id);
      const db = getDb();
      const b = req.body ?? {};
      const canViewFinancials = hasPermission(req.authUser, 'view_financials');

      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid record ID.' });
        return;
      }

      if (entityType === 'VEHICLE') {
        const existing = await db.queryOne<Record<string, unknown>>('SELECT * FROM vehicles WHERE id = ?', id);
        if (!existing) {
          res.status(404).json({ error: 'Vehicle not found.' });
          return;
        }
        if (Number(existing.is_demo) !== 1) {
          res.status(400).json({ error: 'Only demonstration records (is_demo = 1) can be modified here.' });
          return;
        }
        const allowedStatuses = ['AVAILABLE', 'RESERVED', 'LEASED', 'OVERDUE', 'MAINTENANCE', 'REPAIR', 'UNAVAILABLE'];
        const nextStatus = typeof b.status === 'string' ? b.status : String(existing.status);
        if (!allowedStatuses.includes(nextStatus)) {
          res.status(400).json({ error: 'Invalid vehicle status.' });
          return;
        }
        if (nextStatus === 'AVAILABLE' && existing.status !== 'AVAILABLE') {
          const blocking = await db.queryOne<{ lease_ref: string; status: string }>(
            "SELECT lease_ref, status FROM leases WHERE vehicle_id = ? AND status IN ('ACTIVE', 'OVERDUE', 'RETURNED_PENDING_INSPECTION') LIMIT 1",
            id
          );
          if (blocking) {
            res.status(409).json({
              error: `Cannot mark vehicle AVAILABLE while lease ${blocking.lease_ref} is ${blocking.status}.`,
            });
            return;
          }
        }
        const nextRate = b.dailyRateKsh !== undefined ? Math.round(Number(b.dailyRateKsh) * 100) : Number(existing.daily_rate_cents);
        if (!Number.isFinite(nextRate) || nextRate < 0) {
          res.status(400).json({ error: 'Daily rate must be a valid non-negative number.' });
          return;
        }
        const nextCondition = typeof b.conditionSummary === 'string' ? b.conditionSummary.trim() : String(existing.condition_summary);
        const nextColor = typeof b.color === 'string' && b.color.trim() ? b.color.trim() : String(existing.color);
        await db.run(
          'UPDATE vehicles SET status = ?, daily_rate_cents = ?, condition_summary = ?, color = ? WHERE id = ?',
          nextStatus,
          nextRate,
          nextCondition,
          nextColor,
          id
        );
        await writeAuditLog(db, {
          user: req.authUser,
          action: 'DEMO_RECORD_UPDATED',
          entityType: 'DEMO_VEHICLE',
          entityId: id,
          beforeObj: { status: existing.status, dailyRateCents: existing.daily_rate_cents, color: existing.color },
          afterObj: { status: nextStatus, dailyRateCents: nextRate, color: nextColor },
          contextNote: `Updated demo vehicle ${existing.registration_number}.`,
          ipAddress: req.ip,
        });
        res.json({ ok: true });
        return;
      }

      if (entityType === 'CLIENT') {
        const existing = await db.queryOne<Record<string, unknown>>('SELECT * FROM clients WHERE id = ?', id);
        if (!existing) {
          res.status(404).json({ error: 'Client not found.' });
          return;
        }
        if (Number(existing.is_demo) !== 1) {
          res.status(400).json({ error: 'Only demonstration records (is_demo = 1) can be modified here.' });
          return;
        }
        const nextName = typeof b.fullName === 'string' && b.fullName.trim() ? b.fullName.trim() : String(existing.full_name);
        const nextPhone = typeof b.phone === 'string' && b.phone.trim() ? b.phone.trim() : String(existing.phone);
        const nextAddress = typeof b.address === 'string' && b.address.trim() ? b.address.trim() : String(existing.address);
        const nextNotes = typeof b.internalNotes === 'string' ? b.internalNotes.trim() : (existing.internal_notes as string | null);
        await db.run(
          'UPDATE clients SET full_name = ?, phone = ?, address = ?, internal_notes = ? WHERE id = ?',
          nextName,
          nextPhone,
          nextAddress,
          nextNotes,
          id
        );
        await writeAuditLog(db, {
          user: req.authUser,
          action: 'DEMO_RECORD_UPDATED',
          entityType: 'DEMO_CLIENT',
          entityId: id,
          beforeObj: { fullName: existing.full_name, phone: existing.phone },
          afterObj: { fullName: nextName, phone: nextPhone },
          contextNote: `Updated demo client ${nextName}.`,
          ipAddress: req.ip,
        });
        res.json({ ok: true });
        return;
      }

      if (entityType === 'MAINTENANCE') {
        const existing = await db.queryOne<Record<string, unknown>>('SELECT * FROM maintenance_records WHERE id = ?', id);
        if (!existing || Number(existing.is_demo) !== 1) {
          res.status(404).json({ error: 'Demonstration maintenance record not found.' });
          return;
        }
        const nextTitle = typeof b.title === 'string' && b.title.trim() ? b.title.trim() : String(existing.title);
        const nextStatus = ['UPCOMING', 'IN_PROGRESS', 'COMPLETED'].includes(b.status) ? b.status : String(existing.status);
        const nextDate = typeof b.scheduledDate === 'string' && b.scheduledDate ? b.scheduledDate : String(existing.scheduled_date);
        await db.run(
          'UPDATE maintenance_records SET title = ?, status = ?, scheduled_date = ? WHERE id = ?',
          nextTitle,
          nextStatus,
          nextDate,
          id
        );
        await writeAuditLog(db, {
          user: req.authUser,
          action: 'DEMO_RECORD_UPDATED',
          entityType: 'DEMO_MAINTENANCE',
          entityId: id,
          beforeObj: { title: existing.title, status: existing.status },
          afterObj: { title: nextTitle, status: nextStatus },
          contextNote: `Updated demo maintenance record #${id}.`,
          ipAddress: req.ip,
        });
        res.json({ ok: true });
        return;
      }

      if (entityType === 'INCIDENT') {
        const existing = await db.queryOne<Record<string, unknown>>('SELECT * FROM incidents WHERE id = ?', id);
        if (!existing || Number(existing.is_demo) !== 1) {
          res.status(404).json({ error: 'Demonstration incident record not found.' });
          return;
        }
        const nextStatus = ['OPEN', 'UNDER_REVIEW', 'RESOLVED'].includes(b.resolutionStatus)
          ? b.resolutionStatus
          : String(existing.resolution_status);
        const nextDesc = typeof b.description === 'string' && b.description.trim() ? b.description.trim() : String(existing.description);
        await db.run('UPDATE incidents SET resolution_status = ?, description = ? WHERE id = ?', nextStatus, nextDesc, id);
        await writeAuditLog(db, {
          user: req.authUser,
          action: 'DEMO_RECORD_UPDATED',
          entityType: 'DEMO_INCIDENT',
          entityId: id,
          beforeObj: { resolutionStatus: existing.resolution_status },
          afterObj: { resolutionStatus: nextStatus },
          contextNote: `Updated demo incident #${id}.`,
          ipAddress: req.ip,
        });
        res.json({ ok: true });
        return;
      }

      if (entityType === 'BOOKING') {
        const existing = await db.queryOne<Record<string, unknown>>('SELECT * FROM bookings WHERE id = ?', id);
        if (!existing || Number(existing.is_demo) !== 1) {
          res.status(404).json({ error: 'Demonstration booking not found.' });
          return;
        }
        const nextStatus = ['ENQUIRY', 'CONFIRMED', 'CANCELLED'].includes(b.status) ? b.status : String(existing.status);
        const nextNotes = typeof b.notes === 'string' ? b.notes.trim() : (existing.notes as string | null);
        await db.run('UPDATE bookings SET status = ?, notes = ? WHERE id = ?', nextStatus, nextNotes, id);
        await writeAuditLog(db, {
          user: req.authUser,
          action: 'DEMO_RECORD_UPDATED',
          entityType: 'DEMO_BOOKING',
          entityId: id,
          beforeObj: { status: existing.status },
          afterObj: { status: nextStatus },
          contextNote: `Updated demo booking ${existing.booking_ref}.`,
          ipAddress: req.ip,
        });
        res.json({ ok: true });
        return;
      }

      if (entityType === 'EXPENSE' || entityType === 'OWNER') {
        if (!canViewFinancials) {
          res.status(403).json({ error: 'Financial permission required.', code: 'FORBIDDEN' });
          return;
        }
        if (entityType === 'EXPENSE') {
          const existing = await db.queryOne<Record<string, unknown>>('SELECT * FROM expenses WHERE id = ?', id);
          if (!existing || Number(existing.is_demo) !== 1) {
            res.status(404).json({ error: 'Demonstration expense not found.' });
            return;
          }
          const nextDesc = typeof b.description === 'string' && b.description.trim() ? b.description.trim() : String(existing.description);
          const nextAmt = b.amountKsh !== undefined ? Math.round(Number(b.amountKsh) * 100) : Number(existing.amount_cents);
          if (!Number.isFinite(nextAmt) || nextAmt <= 0) {
            res.status(400).json({ error: 'Expense amount must be a positive number.' });
            return;
          }
          await db.run('UPDATE expenses SET description = ?, amount_cents = ? WHERE id = ?', nextDesc, nextAmt, id);
          await writeAuditLog(db, {
            user: req.authUser,
            action: 'DEMO_RECORD_UPDATED',
            entityType: 'DEMO_EXPENSE',
            entityId: id,
            beforeObj: { description: existing.description, amountCents: existing.amount_cents },
            afterObj: { description: nextDesc, amountCents: nextAmt },
            ipAddress: req.ip,
          });
          res.json({ ok: true });
          return;
        }
        const existing = await db.queryOne<Record<string, unknown>>('SELECT * FROM vehicle_owners WHERE id = ?', id);
        if (!existing || Number(existing.is_demo) !== 1) {
          res.status(404).json({ error: 'Demonstration owner not found.' });
          return;
        }
        const nextName = typeof b.ownerName === 'string' && b.ownerName.trim() ? b.ownerName.trim() : String(existing.owner_name);
        const nextPhone = typeof b.contactPhone === 'string' && b.contactPhone.trim() ? b.contactPhone.trim() : String(existing.contact_phone);
        await db.run('UPDATE vehicle_owners SET owner_name = ?, contact_phone = ? WHERE id = ?', nextName, nextPhone, id);
        await writeAuditLog(db, {
          user: req.authUser,
          action: 'DEMO_RECORD_UPDATED',
          entityType: 'DEMO_OWNER',
          entityId: id,
          beforeObj: { ownerName: existing.owner_name },
          afterObj: { ownerName: nextName },
          ipAddress: req.ip,
        });
        res.json({ ok: true });
        return;
      }

      res.status(400).json({ error: 'Unsupported demonstration entity type.' });
    })
  );

  router.delete(
    '/demo/records/:entityType/:id',
    requirePermission('manage_demo_data'),
    asyncHandler(async (req: RequestWithUser, res) => {
      const entityType = String(req.params.entityType || '').toUpperCase();
      const id = Number(req.params.id);
      const db = getDb();
      const canViewFinancials = hasPermission(req.authUser, 'view_financials');

      const tableMap: Record<string, { table: string; financialOnly?: boolean }> = {
        VEHICLE: { table: 'vehicles' },
        CLIENT: { table: 'clients' },
        BOOKING: { table: 'bookings' },
        MAINTENANCE: { table: 'maintenance_records' },
        INCIDENT: { table: 'incidents' },
        EXPENSE: { table: 'expenses', financialOnly: true },
        OWNER: { table: 'vehicle_owners', financialOnly: true },
      };

      const meta = tableMap[entityType];
      if (!meta || !Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid demonstration entity type or ID.' });
        return;
      }
      if (meta.financialOnly && !canViewFinancials) {
        res.status(403).json({ error: 'Financial permission required to delete this demonstration record.', code: 'FORBIDDEN' });
        return;
      }

      const existing = await db.queryOne<Record<string, unknown>>(`SELECT * FROM ${meta.table} WHERE id = ?`, id);
      if (!existing) {
        res.status(404).json({ error: 'Record not found.' });
        return;
      }
      if (Number(existing.is_demo) !== 1) {
        res.status(400).json({ error: 'Only demonstration records (is_demo = 1) can be cleared through this control.' });
        return;
      }

      try {
        await db.run(`DELETE FROM ${meta.table} WHERE id = ? AND is_demo = 1`, id);
        await writeAuditLog(db, {
          user: req.authUser,
          action: 'DEMO_RECORD_DELETED',
          entityType: `DEMO_${entityType}`,
          entityId: id,
          beforeObj: existing,
          contextNote: `Cleared demonstration ${entityType.toLowerCase()} record #${id}.`,
          ipAddress: req.ip,
        });
        res.json({ ok: true });
      } catch {
        res.status(409).json({
          error: `Cannot delete ${entityType.toLowerCase()} #${id} individually while dependent bookings, leases, or maintenance records reference it. Clear dependent records or use "Clear All Demo Data".`,
        });
      }
    })
  );

  router.post(
    '/demo/clear',
    requirePermission('manage_demo_data'),
    asyncHandler(async (req: RequestWithUser, res) => {
      const db = getDb();
      const deletedCounts = await clearDemonstrationDataOnly(db);

      await writeAuditLog(db, {
        user: req.authUser,
        action: 'DEMO_DATA_CLEARED',
        entityType: 'SYSTEM',
        entityId: 'DEMO_DATASET',
        afterObj: deletedCounts,
        contextNote: 'Cleared demonstration records while preserving live operational records and user accounts.',
        ipAddress: req.ip,
      });

      res.json({ ok: true, deletedCounts });
    })
  );

  router.get(
    '/system/technical',
    requireRole(['ADMIN', 'PLATFORM_DEVELOPER']),
    asyncHandler(async (_req, res) => {
      const db = getDb();
      const counts = {
        vehicles: Number((await db.queryOne<{ c: number }>('SELECT COUNT(*) as c FROM vehicles'))?.c ?? 0),
        clients: Number((await db.queryOne<{ c: number }>('SELECT COUNT(*) as c FROM clients'))?.c ?? 0),
        bookings: Number((await db.queryOne<{ c: number }>('SELECT COUNT(*) as c FROM bookings'))?.c ?? 0),
        leases: Number((await db.queryOne<{ c: number }>('SELECT COUNT(*) as c FROM leases'))?.c ?? 0),
        payments: Number((await db.queryOne<{ c: number }>('SELECT COUNT(*) as c FROM payments'))?.c ?? 0),
        auditLogs: Number((await db.queryOne<{ c: number }>('SELECT COUNT(*) as c FROM audit_logs'))?.c ?? 0),
      };
      res.json({
        counts,
        rolePermissions: ROLE_PERMISSIONS,
        databaseEngine: db.dialect,
      });
    })
  );

  router.post(
    '/system/reset-demo',
    requirePermission('reset_demo_data'),
    asyncHandler(async (req: RequestWithUser, res) => {
      if (!isDemoToolsEnabled()) {
        res.status(403).json({
          error: 'Demonstration dataset reset is disabled in this environment.',
          code: 'DEMO_TOOLS_DISABLED',
        });
        return;
      }
      const db = getDb();
      const actingUser = req.authUser!;
      await seedDemonstrationData(db, true);

      const refreshed = await db.queryOne<{ id: number; role: UserRole; session_version: number }>(
        'SELECT id, role, session_version FROM users WHERE username = ?',
        actingUser.username
      );
      let newToken: string | undefined;
      let newCsrfToken: string | undefined;
      if (refreshed) {
        newToken = signSessionToken(Number(refreshed.id), refreshed.role, Number(refreshed.session_version || 1));
        newCsrfToken = setAuthCookies(req, res, newToken);
      }

      await writeAuditLog(db, {
        user: refreshed ? { ...actingUser, id: Number(refreshed.id) } : null,
        usernameSnapshot: actingUser.username,
        roleSnapshot: actingUser.role,
        action: 'DEMO_DATA_RESET',
        entityType: 'SYSTEM',
        entityId: 'DEMO_DATASET',
        contextNote: 'Demonstration dataset safely restored to baseline.',
        ipAddress: req.ip,
      });

      res.json({
        ok: true,
        ...(newToken ? { sessionToken: newToken } : {}),
        ...(newCsrfToken ? { csrfToken: newCsrfToken } : {}),
      });
    })
  );

  // ---------------- ORGANISATION ACCESS & DEVELOPER SUPER ACCESS ----------------
  router.get(
    '/organisation/access-status',
    requireAuth,
    asyncHandler(async (req: RequestWithUser, res) => {
      const orgAccess = await getOrgAccessControl(getDb());
      res.json({
        orgAccess: toPublicOrgAccess(orgAccess),
        ...(req.authUser!.role === 'ADMIN' || req.authUser!.role === 'PLATFORM_DEVELOPER'
          ? { details: orgAccess }
          : {}),
      });
    })
  );

  router.post(
    '/organisation/submit-payment-notice',
    asyncHandler(async (req: RequestWithUser, res) => {
      const { username, password, paymentReference, note } = req.body ?? {};
      const cleanUser = typeof username === 'string' ? username.trim().toLowerCase() : '';
      const cleanPass = typeof password === 'string' ? password : '';
      const cleanRef = typeof paymentReference === 'string' ? paymentReference.trim().toUpperCase() : '';
      const cleanNote = typeof note === 'string' ? note.trim() : '';

      if (!cleanUser || !cleanPass || cleanRef.length < 4) {
        res.status(400).json({
          error: 'Administrator username, password, and a valid payment reference (min 4 characters) are required.',
        });
        return;
      }

      const rateKey = `paynotice:${req.ip || 'local'}:${cleanUser}`;
      const rateCheck = checkLoginRateLimit(rateKey);
      if (!rateCheck.allowed) {
        res.status(429).json({
          error: `Too many verification attempts. Try again in ${rateCheck.retryAfterSec} seconds.`,
        });
        return;
      }

      const db = getDb();
      const adminRow = await db.queryOne<{
        id: number;
        username: string;
        role: UserRole;
        password_hash: string;
        is_active: number;
      }>(
        'SELECT id, username, role, password_hash, is_active FROM users WHERE LOWER(username) = ?',
        cleanUser
      );

      if (!adminRow || adminRow.role !== 'ADMIN' || Number(adminRow.is_active) !== 1 || !verifyPassword(cleanPass, adminRow.password_hash)) {
        recordLoginFailure(rateKey);
        res.status(401).json({ error: 'Valid Dragonkite Administrator credentials are required to submit a payment confirmation.' });
        return;
      }

      clearLoginFailures(rateKey);
      const nowIso = new Date().toISOString();
      const current = await getOrgAccessControl(db);
      const nextStatus: OrganisationAccessStatus =
        current.access_status === 'SUSPENDED' ? 'REACTIVATION_PENDING' : current.access_status;

      await db.transaction(async (tx) => {
        await tx.run(
          `
          UPDATE organisation_access_control
          SET access_status = ?,
              payment_reference = ?,
              billing_status_note = ?,
              notice_sent_at = COALESCE(notice_sent_at, ?),
              updated_by_user_id = ?,
              updated_by_username = ?,
              updated_at = ?
          WHERE id = 1
          `,
          nextStatus,
          cleanRef,
          cleanNote
            ? `Payment notice submitted (${cleanRef}): ${cleanNote}`
            : `Payment confirmation reference ${cleanRef} submitted by Administrator @${adminRow.username}.`,
          nowIso,
          adminRow.id,
          adminRow.username,
          nowIso
        );

        await tx.run(
          `
          INSERT INTO organisation_access_history (
            previous_status, new_status, reason, billing_note, payment_reference,
            changed_by_user_id, changed_by_username, changed_by_role, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          `,
          current.access_status,
          nextStatus,
          `Administrator @${adminRow.username} submitted billing payment reference ${cleanRef}.`,
          cleanNote || null,
          cleanRef,
          adminRow.id,
          adminRow.username,
          'ADMIN',
          nowIso
        );

        await writeAuditLog(tx, {
          user: {
            id: Number(adminRow.id),
            username: adminRow.username,
            fullName: adminRow.username,
            email: '',
            role: 'ADMIN',
            permissions: [],
            isActive: true,
          },
          action: 'ORGANISATION_PAYMENT_NOTICE_SUBMITTED',
          entityType: 'ORGANISATION_ACCESS',
          entityId: '1',
          beforeObj: { status: current.access_status },
          afterObj: { status: nextStatus, paymentReference: cleanRef },
          contextNote: cleanNote || 'Admin submitted payment confirmation reference for developer verification.',
          ipAddress: req.ip,
        });
      });

      const updated = await getOrgAccessControl(db);
      res.json({ ok: true, orgAccess: toPublicOrgAccess(updated) });
    })
  );

  // One-time env-token-protected API provisioner for SteveDev (when PLATFORM_DEVELOPER_PROVISION_TOKEN is configured)
  router.post(
    '/platform/bootstrap-developer',
    asyncHandler(async (req: RequestWithUser, res) => {
      const configuredToken = process.env.PLATFORM_DEVELOPER_PROVISION_TOKEN?.trim() || '';
      if (!configuredToken) {
        res.status(403).json({
          error: 'Remote developer bootstrap is disabled unless PLATFORM_DEVELOPER_PROVISION_TOKEN is configured on the server.',
          code: 'PROVISION_DISABLED',
        });
        return;
      }

      const b = req.body ?? {};
      const providedToken = typeof b.provisionToken === 'string' ? b.provisionToken.trim() : '';
      if (!providedToken || !timingSafeEqualStrings(providedToken, configuredToken)) {
        res.status(403).json({ error: 'Invalid provisioning token.', code: 'FORBIDDEN' });
        return;
      }

      const password = typeof b.password === 'string' ? b.password : '';
      const pwError = validateStrongPassword(password);
      if (pwError) {
        res.status(400).json({ error: pwError });
        return;
      }

      const db = getDb();
      const existing = await db.queryOne<{ id: number }>(
        "SELECT id FROM users WHERE role = 'PLATFORM_DEVELOPER' OR LOWER(username) = 'stevedev'"
      );
      if (existing) {
        res.status(409).json({ error: 'SteveDev platform developer account is already provisioned.' });
        return;
      }

      const mustRotateOnFirstLogin = b.mustChangePassword !== false;
      const result = await provisionPlatformDeveloperAccount(db, {
        password,
        email: typeof b.email === 'string' ? b.email.trim() : undefined,
        mustChangePassword: mustRotateOnFirstLogin,
      });

      await writeAuditLog(db, {
        usernameSnapshot: 'SteveDev',
        roleSnapshot: 'PLATFORM_DEVELOPER',
        action: 'PLATFORM_DEV_PROVISIONED',
        entityType: 'USER',
        entityId: result.userId,
        contextNote: 'Provisioned SteveDev PLATFORM_DEVELOPER account using server provisioning token.',
        ipAddress: req.ip,
      });

      res.status(201).json({ ok: true, userId: result.userId, mustChangePassword: mustRotateOnFirstLogin });
    })
  );

  // Strictly one-time Super Admin (SteveDev) setup when no PLATFORM_DEVELOPER exists yet.
  // Locked permanently once SteveDev exists; requires PLATFORM_DEVELOPER_PROVISION_TOKEN in production.
  router.post(
    '/platform/first-run-setup',
    asyncHandler(async (req: RequestWithUser, res) => {
      const setupRateKey = `devsetup:${req.ip || 'local'}`;
      const rateCheck = checkLoginRateLimit(setupRateKey);
      if (!rateCheck.allowed) {
        res.status(429).json({
          error: `Too many setup attempts. Try again in ${rateCheck.retryAfterSec} seconds.`,
        });
        return;
      }

      const configuredToken = process.env.PLATFORM_DEVELOPER_PROVISION_TOKEN?.trim() || '';
      const isProd = process.env.NODE_ENV === 'production';
      if (isProd && !configuredToken) {
        res.status(403).json({
          error: 'First-run setup is disabled in production unless PLATFORM_DEVELOPER_PROVISION_TOKEN is configured.',
          code: 'PROVISION_DISABLED',
        });
        return;
      }

      const b = req.body ?? {};
      if (configuredToken) {
        const providedToken = typeof b.provisionToken === 'string' ? b.provisionToken.trim() : '';
        if (!providedToken || !timingSafeEqualStrings(providedToken, configuredToken)) {
          recordLoginFailure(setupRateKey);
          res.status(403).json({ error: 'Valid provisioning token is required.', code: 'FORBIDDEN' });
          return;
        }
      }

      const email = typeof b.email === 'string' ? b.email.trim().toLowerCase() : '';
      const password = typeof b.password === 'string' ? b.password : '';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        res.status(400).json({ error: 'A valid email address is required.' });
        return;
      }
      const pwError = validateStrongPassword(password);
      if (pwError) {
        res.status(400).json({ error: pwError });
        return;
      }

      const db = getDb();
      const orgAccess = await getOrgAccessControl(db);
      const createdUser = await db.transaction(async (tx) => {
        const existing = await tx.queryOne<{ id: number }>(
          "SELECT id FROM users WHERE role = 'PLATFORM_DEVELOPER' OR LOWER(username) = 'stevedev' LIMIT 1"
        );
        if (existing) {
          throw new RouteError(409, 'SteveDev Super Admin account has already been initialized.');
        }

        const dupEmail = await tx.queryOne<{ id: number }>(
          'SELECT id FROM users WHERE LOWER(email) = ? LIMIT 1',
          email
        );
        if (dupEmail) {
          throw new RouteError(409, 'That email address is already registered to another account.');
        }

        const nowIso = new Date().toISOString();
        const insertRes = await tx.run(
          `
          INSERT INTO users (
            username, full_name, email, role, permissions_override_json, password_hash,
            is_active, must_change_password, session_version, mfa_enabled, mfa_secret,
            last_login_at, updated_at
          )
          VALUES ('SteveDev', 'SteveDev (Super Admin)', ?, 'PLATFORM_DEVELOPER', NULL, ?, 1, 0, 1, 0, NULL, ?, ?)
          `,
          email,
          hashPassword(password),
          nowIso,
          nowIso
        );
        const newUserId = Number(insertRes.lastInsertRowid);
        const resolved = resolveUserPermissions('PLATFORM_DEVELOPER', null);
        const authUser: AuthenticatedUser = {
          id: newUserId,
          username: 'SteveDev',
          fullName: 'SteveDev (Super Admin)',
          email,
          role: 'PLATFORM_DEVELOPER',
          permissions: resolved.permissions,
          hasCustomPermissions: false,
          isActive: true,
          mustChangePassword: false,
          mfaEnabled: false,
          sessionVersion: 1,
        };

        await writeAuditLog(tx, {
          user: authUser,
          action: 'PLATFORM_DEV_PROVISIONED',
          entityType: 'USER',
          entityId: newUserId,
          afterObj: { username: 'SteveDev', email, role: 'PLATFORM_DEVELOPER' },
          contextNote: 'Completed one-time SteveDev Super Admin initialization via management setup.',
          ipAddress: req.ip,
        });

        return authUser;
      });

      clearLoginFailures(setupRateKey);
      const token = signSessionToken(createdUser.id, createdUser.role, 1);
      await recordUserSession(db, {
        userId: createdUser.id,
        token,
        sessionVersion: 1,
        ipAddress: req.ip,
        userAgent: extractSafeUserAgent(req),
      });
      const csrfToken = setAuthCookies(req, res, token);

      res.status(201).json({
        user: createdUser,
        loginPortal: 'PLATFORM_DEVELOPER',
        orgAccess: toPublicOrgAccess(orgAccess),
        sessionToken: token,
        csrfToken,
      });
    })
  );

  router.get(
    '/platform/overview',
    requireRole(['PLATFORM_DEVELOPER']),
    asyncHandler(async (req: RequestWithUser, res) => {
      const db = getDb();
      const nowIso = new Date().toISOString();
      const orgAccess = await getOrgAccessControl(db);
      const accessHistory = await db.queryAll(
        'SELECT * FROM organisation_access_history ORDER BY id DESC LIMIT 50'
      );
      const supportSessionHistory = await db.queryAll(
        'SELECT * FROM platform_support_sessions ORDER BY id DESC LIMIT 30'
      );
      const rawOrgUsers = await db.queryAll<{
        id: number;
        username: string;
        full_name: string;
        email: string;
        role: 'ADMIN' | 'EMPLOYEE';
        permissions_override_json: string | null;
        is_active: number;
        must_change_password: number;
        session_version: number;
        failed_login_attempts: number;
        locked_until: string | null;
        suspended_until: string | null;
        suspension_reason: string | null;
        last_login_at: string | null;
        updated_at: string | null;
        created_at: string;
        created_by_name: string | null;
      }>(
        `
        SELECT u.id, u.username, u.full_name, u.email, u.role, u.permissions_override_json,
               u.is_active, u.must_change_password, u.session_version,
               u.failed_login_attempts, u.locked_until, u.suspended_until, u.suspension_reason,
               u.last_login_at, u.updated_at, u.created_at,
               creator.full_name AS created_by_name
        FROM users u
        LEFT JOIN users creator ON creator.id = u.created_by_user_id
        WHERE u.role IN ('ADMIN', 'EMPLOYEE')
        ORDER BY u.id ASC
        `
      );
      const activeSessions = await db.queryAll<{
        id: number;
        user_id: number;
        username: string;
        full_name: string;
        role: UserRole;
        ip_address: string | null;
        user_agent: string | null;
        created_at: string;
        last_seen_at: string;
        expires_at: string;
      }>(
        `
        SELECT s.id, s.user_id, u.username, u.full_name, u.role,
               s.ip_address, s.user_agent, s.created_at, s.last_seen_at, s.expires_at
        FROM user_sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.revoked_at IS NULL AND s.expires_at > ?
          AND u.session_version = s.session_version
          AND u.is_active = 1
        ORDER BY s.last_seen_at DESC
        LIMIT 100
        `,
        nowIso
      );
      const sessionCountByUser = new Map<number, number>();
      for (const s of activeSessions) {
        const uid = Number(s.user_id);
        sessionCountByUser.set(uid, (sessionCountByUser.get(uid) || 0) + 1);
      }
      const orgUsers = rawOrgUsers.map((u) => {
        const resolved = resolveUserPermissions(u.role, u.permissions_override_json);
        return {
          id: Number(u.id),
          username: u.username,
          full_name: u.full_name,
          email: u.email,
          role: u.role,
          is_active: Number(u.is_active),
          must_change_password: Number(u.must_change_password),
          session_version: Number(u.session_version || 1),
          failed_login_attempts: Number(u.failed_login_attempts || 0),
          locked_until: u.locked_until,
          suspended_until: isUserTemporarilySuspended(u.suspended_until) ? u.suspended_until : null,
          suspension_reason:
            Number(u.is_active) === 0 || isUserTemporarilySuspended(u.suspended_until)
              ? u.suspension_reason
              : null,
          last_login_at: u.last_login_at,
          updated_at: u.updated_at,
          created_at: u.created_at,
          created_by_name: u.created_by_name,
          active_session_count: sessionCountByUser.get(Number(u.id)) || 0,
          effectivePermissions: resolved.permissions,
          hasCustomPermissions: resolved.hasCustomPermissions,
        };
      });
      const loginHistory = await db.queryAll(
        `
        SELECT id, username_snapshot, user_role_snapshot, action, context_note, ip_address, created_at
        FROM audit_logs
        WHERE action LIKE 'AUTH_%'
        ORDER BY id DESC
        LIMIT 60
        `
      );
      const accountActivity = await db.queryAll(
        `
        SELECT id, username_snapshot, user_role_snapshot, action, entity_id, context_note, ip_address, created_at
        FROM audit_logs
        WHERE action IN (
          'USER_CREATED', 'USER_UPDATED', 'USER_DEACTIVATED', 'USER_SUSPENDED',
          'USER_REACTIVATED', 'USER_ROLE_CHANGED', 'USER_PERMISSIONS_UPDATED',
          'USER_PASSWORD_RESET', 'USER_SESSIONS_REVOKED', 'PLATFORM_REVOKED_USER_SESSIONS',
          'PLATFORM_GLOBAL_LOGOUT', 'AUTH_PASSWORD_CHANGED', 'AUTH_PROFILE_UPDATED',
          'PLATFORM_MFA_ENABLED', 'PLATFORM_MFA_DISABLED'
        )
        ORDER BY id DESC
        LIMIT 60
        `
      );
      const counts = {
        vehicles: Number((await db.queryOne<{ c: number }>('SELECT COUNT(*) as c FROM vehicles'))?.c ?? 0),
        clients: Number((await db.queryOne<{ c: number }>('SELECT COUNT(*) as c FROM clients'))?.c ?? 0),
        bookings: Number((await db.queryOne<{ c: number }>('SELECT COUNT(*) as c FROM bookings'))?.c ?? 0),
        leases: Number((await db.queryOne<{ c: number }>('SELECT COUNT(*) as c FROM leases'))?.c ?? 0),
        payments: Number((await db.queryOne<{ c: number }>('SELECT COUNT(*) as c FROM payments'))?.c ?? 0),
        auditLogs: Number((await db.queryOne<{ c: number }>('SELECT COUNT(*) as c FROM audit_logs'))?.c ?? 0),
        activeSessions: activeSessions.length,
        activeAdmins: orgUsers.filter((u) => u.role === 'ADMIN' && u.is_active === 1 && !u.suspended_until).length,
        activeEmployees: orgUsers.filter((u) => u.role === 'EMPLOYEE' && u.is_active === 1 && !u.suspended_until).length,
      };

      res.json({
        orgAccess,
        publicOrgAccess: toPublicOrgAccess(orgAccess),
        accessHistory,
        activeSupportSession: req.supportSession || null,
        supportSessionHistory,
        orgUsers,
        activeSessions,
        loginHistory,
        accountActivity,
        diagnostics: {
          databaseEngine: db.dialect,
          fallbackFromPostgres: Boolean(getDatabaseFallbackReason()),
          counts,
          rlsTablesConfigured: 24,
          sessionSecretConfigured: Boolean(process.env.SESSION_SECRET?.trim()),
          mfaEnabled: Boolean(req.authUser?.mfaEnabled),
          environment: process.env.NODE_ENV === 'production' ? 'production' : 'development',
        },
      });
    })
  );

  router.post(
    '/platform/support-access',
    requireRole(['PLATFORM_DEVELOPER']),
    asyncHandler(async (req: RequestWithUser, res) => {
      const b = req.body ?? {};
      const mode: SupportAccessMode =
        b.mode === 'FULL_TROUBLESHOOTING' ? 'FULL_TROUBLESHOOTING' : 'READ_ONLY';
      const reason = typeof b.reason === 'string' ? b.reason.trim() : '';
      const ticketRef = typeof b.ticketRef === 'string' && b.ticketRef.trim() ? b.ticketRef.trim() : null;
      const rawMinutes = Number(b.durationMinutes || 120);
      const durationMinutes = Number.isFinite(rawMinutes)
        ? Math.min(Math.max(Math.trunc(rawMinutes), 15), 240)
        : 120;

      if (reason.length < 10) {
        res.status(400).json({ error: 'Support access reason must be at least 10 characters for audit accountability.' });
        return;
      }

      const db = getDb();
      const nowIso = new Date().toISOString();
      const expiresIso = new Date(Date.now() + durationMinutes * 60_000).toISOString();

      const session = await db.transaction(async (tx) => {
        await tx.run(
          'UPDATE platform_support_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL',
          nowIso,
          req.authUser!.id
        );

        const inserted = await tx.run(
          `
          INSERT INTO platform_support_sessions (
            user_id, username_snapshot, mode, reason, ticket_ref, granted_at, expires_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)
          `,
          req.authUser!.id,
          req.authUser!.username,
          mode,
          reason,
          ticketRef,
          nowIso,
          expiresIso
        );

        await writeAuditLog(tx, {
          user: req.authUser,
          action: 'PLATFORM_SUPPORT_ACCESS_GRANTED',
          entityType: 'SUPPORT_SESSION',
          entityId: inserted.lastInsertRowid,
          afterObj: { mode, reason, ticketRef, expiresAt: expiresIso },
          contextNote: `Developer started ${mode} support session (${durationMinutes}m): ${reason}`,
          ipAddress: req.ip,
        });

        return {
          id: Number(inserted.lastInsertRowid),
          mode,
          reason,
          ticketRef,
          grantedAt: nowIso,
          expiresAt: expiresIso,
        } satisfies SupportSessionInfo;
      });

      res.status(201).json({ supportSession: session });
    })
  );

  router.post(
    '/platform/support-access/revoke',
    requireRole(['PLATFORM_DEVELOPER']),
    asyncHandler(async (req: RequestWithUser, res) => {
      const db = getDb();
      const nowIso = new Date().toISOString();
      await db.run(
        'UPDATE platform_support_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL',
        nowIso,
        req.authUser!.id
      );

      await writeAuditLog(db, {
        user: req.authUser,
        action: 'PLATFORM_SUPPORT_ACCESS_REVOKED',
        entityType: 'SUPPORT_SESSION',
        entityId: req.supportSession?.id ?? null,
        contextNote: 'Developer manually revoked active support access session.',
        ipAddress: req.ip,
      });

      res.json({ ok: true });
    })
  );

  router.patch(
    '/platform/organisation-access',
    requireRole(['PLATFORM_DEVELOPER']),
    asyncHandler(async (req: RequestWithUser, res) => {
      const b = req.body ?? {};
      const db = getDb();
      const current = await getOrgAccessControl(db);

      const nextStatus: OrganisationAccessStatus =
        typeof b.accessStatus === 'string' && VALID_ORG_ACCESS_STATUSES.includes(b.accessStatus as OrganisationAccessStatus)
          ? (b.accessStatus as OrganisationAccessStatus)
          : current.access_status;
      const reason = typeof b.reason === 'string' ? b.reason.trim() : '';

      if (nextStatus !== current.access_status && reason.length < 10) {
        res.status(400).json({ error: 'A clear audit reason (minimum 10 characters) is required for any access status transition.' });
        return;
      }

      const becomingSuspended =
        (nextStatus === 'SUSPENDED' || nextStatus === 'DEACTIVATED') &&
        nextStatus !== current.access_status;

      if (becomingSuspended) {
        if (b.confirmSuspension !== true) {
          res.status(400).json({ error: 'Explicit suspension confirmation is required.' });
          return;
        }
        const hasPriorNotice =
          current.access_status === 'PAYMENT_PENDING' ||
          current.access_status === 'REACTIVATION_PENDING' ||
          Boolean(current.notice_sent_at);
        if (!hasPriorNotice && b.noticeConfirmed !== true) {
          res.status(400).json({
            error: 'Prior payment notice must be issued or confirmed before suspending Dragonkite Kenya Ltd.',
            code: 'PRIOR_NOTICE_REQUIRED',
          });
          return;
        }
      }

      const nowIso = new Date().toISOString();
      const graceDays =
        b.gracePeriodDays !== undefined && Number.isFinite(Number(b.gracePeriodDays))
          ? Math.max(0, Math.min(90, Math.trunc(Number(b.gracePeriodDays))))
          : Number(current.grace_period_days ?? 7);
      const dueDate =
        b.paymentDueDate !== undefined
          ? typeof b.paymentDueDate === 'string' && b.paymentDueDate.trim()
            ? b.paymentDueDate.trim()
            : null
          : current.payment_due_date;
      let graceEndsAt =
        typeof b.gracePeriodEndsAt === 'string' && b.gracePeriodEndsAt.trim()
          ? b.gracePeriodEndsAt.trim()
          : current.grace_period_ends_at;
      if (dueDate && !graceEndsAt) {
        const parsedDue = Date.parse(dueDate);
        if (Number.isFinite(parsedDue)) {
          graceEndsAt = new Date(parsedDue + graceDays * 86400000).toISOString().slice(0, 10);
        }
      }

      const billingNote =
        typeof b.billingStatusNote === 'string' ? b.billingStatusNote.trim() || null : current.billing_status_note;
      const policySummary =
        typeof b.paymentPolicySummary === 'string' ? b.paymentPolicySummary.trim() || null : current.payment_policy_summary;
      const agreedAmount =
        b.agreedAmountKsh !== undefined && b.agreedAmountKsh !== '' && b.agreedAmountKsh !== null
          ? Math.max(0, Math.round(Number(b.agreedAmountKsh)))
          : current.agreed_amount_ksh;
      const paymentRef =
        typeof b.paymentReference === 'string' ? b.paymentReference.trim() || null : current.payment_reference;
      const supportEmail =
        typeof b.supportContactEmail === 'string' ? b.supportContactEmail.trim() || null : current.support_contact_email;
      const supportPhone =
        typeof b.supportContactPhone === 'string' ? b.supportContactPhone.trim() || null : current.support_contact_phone;

      const noticeSentAt =
        nextStatus === 'PAYMENT_PENDING'
          ? current.notice_sent_at || nowIso
          : b.noticeConfirmed === true && !current.notice_sent_at
            ? nowIso
            : current.notice_sent_at;
      const suspensionReason = becomingSuspended
        ? reason || billingNote || 'Platform access suspended per billing policy.'
        : nextStatus === 'ACTIVE'
          ? null
          : current.suspension_reason;
      const suspendedAt = becomingSuspended ? nowIso : nextStatus === 'ACTIVE' ? current.suspended_at : current.suspended_at;
      const reactivatedAt = nextStatus === 'ACTIVE' && current.access_status !== 'ACTIVE' ? nowIso : current.reactivated_at;

      await db.transaction(async (tx) => {
        await tx.run(
          `
          UPDATE organisation_access_control
          SET access_status = ?,
              billing_status_note = ?,
              payment_policy_summary = ?,
              agreed_amount_ksh = ?,
              payment_due_date = ?,
              grace_period_days = ?,
              grace_period_ends_at = ?,
              payment_reference = ?,
              notice_sent_at = ?,
              suspension_reason = ?,
              suspended_at = ?,
              reactivated_at = ?,
              support_contact_email = ?,
              support_contact_phone = ?,
              updated_by_user_id = ?,
              updated_by_username = ?,
              updated_at = ?
          WHERE id = 1
          `,
          nextStatus,
          billingNote,
          policySummary,
          agreedAmount,
          dueDate,
          graceDays,
          graceEndsAt,
          paymentRef,
          noticeSentAt,
          suspensionReason,
          suspendedAt,
          reactivatedAt,
          supportEmail,
          supportPhone,
          req.authUser!.id,
          req.authUser!.username,
          nowIso
        );

        await tx.run(
          `
          INSERT INTO organisation_access_history (
            previous_status, new_status, reason, billing_note, payment_reference, grace_period_days,
            changed_by_user_id, changed_by_username, changed_by_role, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `,
          current.access_status,
          nextStatus,
          reason || 'Updated billing & access policy metadata.',
          billingNote,
          paymentRef,
          graceDays,
          req.authUser!.id,
          req.authUser!.username,
          req.authUser!.role,
          nowIso
        );

        // Immediately invalidate all company Admin & Employee sessions when suspending or deactivating
        if (isOrgSuspendedStatus(nextStatus)) {
          await tx.run(
            "UPDATE users SET session_version = session_version + 1, updated_at = ? WHERE role IN ('ADMIN', 'EMPLOYEE')",
            nowIso
          );
          await tx.run(
            `
            UPDATE user_sessions
            SET revoked_at = ?, revoked_reason = 'ORGANISATION_SUSPENDED'
            WHERE revoked_at IS NULL
              AND user_id IN (SELECT id FROM users WHERE role IN ('ADMIN', 'EMPLOYEE'))
            `,
            nowIso
          );
        }

        await writeAuditLog(tx, {
          user: req.authUser,
          action: 'ORGANISATION_ACCESS_STATUS_CHANGED',
          entityType: 'ORGANISATION_ACCESS',
          entityId: '1',
          beforeObj: {
            accessStatus: current.access_status,
            paymentReference: current.payment_reference,
          },
          afterObj: {
            accessStatus: nextStatus,
            paymentReference: paymentRef,
            gracePeriodDays: graceDays,
          },
          contextNote: reason || `Updated Dragonkite Kenya Ltd access state to ${nextStatus}.`,
          ipAddress: req.ip,
        });
      });

      const updated = await getOrgAccessControl(db);
      res.json({ ok: true, orgAccess: updated, publicOrgAccess: toPublicOrgAccess(updated) });
    })
  );

  // Super Admin exclusively creates Admin or Employee accounts with initial credentials
  router.post(
    '/platform/users',
    requireRole(['PLATFORM_DEVELOPER']),
    asyncHandler(async (req: RequestWithUser, res) => {
      const { username, fullName, email, role, password, generateTemporaryPassword: genTemp, permissions } =
        req.body ?? {};
      const cleanUsername = typeof username === 'string' ? username.trim().toLowerCase() : '';
      const cleanFullName = typeof fullName === 'string' ? fullName.trim() : '';
      const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';

      if (role === 'PLATFORM_DEVELOPER' || cleanUsername === 'stevedev') {
        res.status(403).json({
          error: 'Only one Super Admin (SteveDev) account can exist in the system.',
          code: 'SUPER_ADMIN_PROTECTED',
        });
        return;
      }
      if (!cleanUsername || !/^[a-zA-Z0-9._-]{3,32}$/.test(cleanUsername)) {
        res.status(400).json({ error: 'Username must be 3–32 characters (letters, numbers, dots, hyphens, underscores).' });
        return;
      }
      if (cleanFullName.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || !['ADMIN', 'EMPLOYEE'].includes(role)) {
        res.status(400).json({ error: 'Valid full name, email, and role (ADMIN or EMPLOYEE) are required.' });
        return;
      }

      let generatedTempPassword: string | undefined;
      let effectivePassword = typeof password === 'string' ? password : '';
      if (genTemp === true || !effectivePassword) {
        generatedTempPassword = generateTemporaryPassword();
        effectivePassword = generatedTempPassword;
      }
      const pwError = validateStrongPassword(effectivePassword);
      if (pwError) {
        res.status(400).json({ error: pwError });
        return;
      }

      let overrideJson: string | null = null;
      if (permissions !== undefined && permissions !== null) {
        const validPerms = validatePermissionList(permissions);
        if (!validPerms) {
          res.status(400).json({ error: 'Invalid permission list provided.' });
          return;
        }
        overrideJson = JSON.stringify(validPerms);
      }

      const db = getDb();
      const dup = await db.queryOne<{ username: string; email: string }>(
        'SELECT username, email FROM users WHERE LOWER(username) = ? OR LOWER(email) = ? LIMIT 1',
        cleanUsername,
        cleanEmail
      );
      if (dup) {
        res.status(409).json({
          error:
            dup.username.toLowerCase() === cleanUsername
              ? 'Username already exists.'
              : 'Email address is already registered to another account.',
        });
        return;
      }

      const nowIso = new Date().toISOString();
      const inserted = await db.run(
        `
        INSERT INTO users (
          username, full_name, email, role, permissions_override_json, password_hash,
          is_active, must_change_password, session_version, created_by_user_id, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 1, 1, 1, ?, ?)
        `,
        cleanUsername,
        cleanFullName,
        cleanEmail,
        role,
        overrideJson,
        hashPassword(effectivePassword),
        req.authUser!.id,
        nowIso
      );
      const newUserId = Number(inserted.lastInsertRowid);

      await createUserSecurityNotification(db, {
        userId: newUserId,
        severity: 'INFO',
        eventType: 'ACCOUNT_CREATED',
        title: `Welcome — ${role === 'ADMIN' ? 'Administrator' : 'Employee'} Account Created`,
        message: `Your account (@${cleanUsername}) was created by Super Admin @${req.authUser!.username}. Please keep your personal password confidential.`,
        actorUsername: req.authUser!.username,
      });

      await writeAuditLog(db, {
        user: req.authUser,
        action: 'USER_CREATED',
        entityType: 'USER',
        entityId: newUserId,
        afterObj: {
          username: cleanUsername,
          fullName: cleanFullName,
          email: cleanEmail,
          role,
          mustChangePassword: true,
          createdBySuperAdmin: true,
        },
        contextNote: `Super Admin @${req.authUser!.username} created ${role} account @${cleanUsername} with temporary onboarding credentials.`,
        ipAddress: req.ip,
      });

      res.status(201).json({
        ok: true,
        id: newUserId,
        username: cleanUsername,
        role,
        mustChangePassword: true,
        ...(generatedTempPassword ? { temporaryPassword: generatedTempPassword } : {}),
      });
    })
  );

  // Super Admin updates any Admin/Employee account details, role, permissions, or active status
  router.patch(
    '/platform/users/:id',
    requireRole(['PLATFORM_DEVELOPER']),
    asyncHandler(async (req: RequestWithUser, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }
      const { role, isActive, fullName, email, permissions, reason } = req.body ?? {};
      const db = getDb();
      const target = await db.queryOne<{
        id: number;
        username: string;
        full_name: string;
        email: string;
        role: UserRole;
        permissions_override_json: string | null;
        is_active: number;
        session_version: number;
        suspended_until: string | null;
      }>(
        'SELECT id, username, full_name, email, role, permissions_override_json, is_active, session_version, suspended_until FROM users WHERE id = ?',
        id
      );
      if (!target) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }
      if (target.role === 'PLATFORM_DEVELOPER' || role === 'PLATFORM_DEVELOPER') {
        res.status(403).json({
          error: 'Super Admin privileges cannot be assigned to or modified via ordinary user management.',
          code: 'SUPER_ADMIN_PROTECTED',
        });
        return;
      }
      if (role !== undefined && !['ADMIN', 'EMPLOYEE'].includes(role)) {
        res.status(400).json({ error: 'Role must be ADMIN or EMPLOYEE.' });
        return;
      }

      const nextRole: UserRole = role === 'ADMIN' || role === 'EMPLOYEE' ? role : target.role;
      const nextActive = typeof isActive === 'boolean' ? (isActive ? 1 : 0) : Number(target.is_active);
      const nextFullName = typeof fullName === 'string' ? fullName.trim() : target.full_name;
      const nextEmail = typeof email === 'string' ? email.trim().toLowerCase() : target.email;
      const cleanReason = typeof reason === 'string' && reason.trim() ? reason.trim() : null;

      if (nextFullName.length < 2) {
        res.status(400).json({ error: 'Full name must be at least 2 characters.' });
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
        res.status(400).json({ error: 'Valid email address is required.' });
        return;
      }

      const dupEmail = await db.queryOne<{ id: number }>(
        'SELECT id FROM users WHERE LOWER(email) = ? AND id != ? LIMIT 1',
        nextEmail,
        id
      );
      if (dupEmail) {
        res.status(409).json({ error: 'Email address is already used by another account.' });
        return;
      }

      let nextOverrideJson = target.permissions_override_json;
      if (permissions === null) nextOverrideJson = null;
      else if (permissions !== undefined) {
        const validPerms = validatePermissionList(permissions);
        if (!validPerms) {
          res.status(400).json({ error: 'Invalid permission list provided.' });
          return;
        }
        nextOverrideJson = JSON.stringify(validPerms);
      }

      const shouldBump =
        nextActive !== Number(target.is_active) ||
        nextRole !== target.role ||
        nextOverrideJson !== target.permissions_override_json;
      const nextSessionVersion = shouldBump ? Number(target.session_version || 1) + 1 : Number(target.session_version || 1);
      const nowIso = new Date().toISOString();
      const nextSuspendedUntil = nextActive === 1 && Number(target.is_active) === 0 ? null : target.suspended_until;
      const nextSuspensionReason =
        nextActive === 0 ? cleanReason || 'Disabled by Super Admin' : nextSuspendedUntil ? null : null;

      await db.run(
        `
        UPDATE users
        SET role = ?, is_active = ?, full_name = ?, email = ?, permissions_override_json = ?,
            session_version = ?, suspended_until = ?, suspension_reason = ?, updated_at = ?
        WHERE id = ?
        `,
        nextRole,
        nextActive,
        nextFullName,
        nextEmail,
        nextOverrideJson,
        nextSessionVersion,
        nextSuspendedUntil,
        nextActive === 0 ? nextSuspensionReason : null,
        nowIso,
        id
      );

      if (shouldBump) {
        await revokeAllSessionsForUser(
          db,
          id,
          nextActive === 0 ? 'SUPER_ADMIN_DISABLED' : 'SUPER_ADMIN_UPDATED',
          nowIso
        );
      }

      if (nextActive !== Number(target.is_active)) {
        await createUserSecurityNotification(db, {
          userId: id,
          severity: nextActive === 0 ? 'CRITICAL' : 'INFO',
          eventType: nextActive === 0 ? 'ACCOUNT_DISABLED' : 'ACCOUNT_REACTIVATED',
          title: nextActive === 0 ? 'Account Disabled by Super Admin' : 'Account Reactivated by Super Admin',
          message:
            nextActive === 0
              ? `Your account was disabled by Super Admin @${req.authUser!.username}${cleanReason ? `. Reason: ${cleanReason}` : '.'} Active sessions have been terminated.`
              : `Your account was reactivated by Super Admin @${req.authUser!.username}. You may sign in again.`,
          actorUsername: req.authUser!.username,
        });
      }

      const action =
        nextActive !== Number(target.is_active)
          ? nextActive === 0
            ? 'USER_DEACTIVATED'
            : 'USER_REACTIVATED'
          : nextRole !== target.role
          ? 'USER_ROLE_CHANGED'
          : 'USER_UPDATED';

      await writeAuditLog(db, {
        user: req.authUser,
        action,
        entityType: 'USER',
        entityId: id,
        beforeObj: { username: target.username, role: target.role, isActive: Number(target.is_active) === 1, fullName: target.full_name, email: target.email },
        afterObj: { username: target.username, role: nextRole, isActive: nextActive === 1, fullName: nextFullName, email: nextEmail, reason: cleanReason, sessionsRevoked: shouldBump },
        contextNote: `Super Admin @${req.authUser!.username} updated @${target.username} (${action})${cleanReason ? `: ${cleanReason}` : '.'}`,
        ipAddress: req.ip,
      });

      res.json({ ok: true });
    })
  );

  // Super Admin temporarily suspends an Admin or Employee account
  router.post(
    '/platform/users/:id/suspend',
    requireRole(['PLATFORM_DEVELOPER']),
    asyncHandler(async (req: RequestWithUser, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }
      const b = req.body ?? {};
      const reason = typeof b.reason === 'string' ? b.reason.trim() : '';
      if (reason.length < 5) {
        res.status(400).json({ error: 'Please enter a suspension reason (at least 5 characters).' });
        return;
      }
      let suspendedUntilIso = '';
      if (typeof b.suspendedUntil === 'string' && b.suspendedUntil.trim()) {
        const parsed = Date.parse(b.suspendedUntil);
        if (!Number.isFinite(parsed) || parsed <= Date.now()) {
          res.status(400).json({ error: 'Suspension end time must be a valid future date/time.' });
          return;
        }
        suspendedUntilIso = new Date(parsed).toISOString();
      } else {
        const hours = Math.min(Math.max(Number(b.durationHours || 24), 1), 24 * 90);
        suspendedUntilIso = new Date(Date.now() + hours * 3_600_000).toISOString();
      }

      const db = getDb();
      const target = await db.queryOne<{ id: number; username: string; role: UserRole }>(
        'SELECT id, username, role FROM users WHERE id = ?',
        id
      );
      if (!target) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }
      if (target.role === 'PLATFORM_DEVELOPER') {
        res.status(403).json({
          error: 'The Super Admin account cannot be suspended.',
          code: 'SUPER_ADMIN_PROTECTED',
        });
        return;
      }

      const nowIso = new Date().toISOString();
      await db.run(
        `
        UPDATE users
        SET suspended_until = ?, suspension_reason = ?, session_version = session_version + 1, updated_at = ?
        WHERE id = ?
        `,
        suspendedUntilIso,
        reason,
        nowIso,
        id
      );
      const revokedCount = await revokeAllSessionsForUser(db, id, 'SUPER_ADMIN_SUSPENDED', nowIso);

      await createUserSecurityNotification(db, {
        userId: id,
        severity: 'CRITICAL',
        eventType: 'ACCOUNT_SUSPENDED',
        title: 'Account Temporarily Suspended',
        message: `Your account was temporarily suspended until ${new Date(suspendedUntilIso).toLocaleString()} by Super Admin @${req.authUser!.username}. Reason: ${reason}`,
        actorUsername: req.authUser!.username,
      });

      await writeAuditLog(db, {
        user: req.authUser,
        action: 'USER_SUSPENDED',
        entityType: 'USER',
        entityId: id,
        afterObj: { username: target.username, role: target.role, suspendedUntil: suspendedUntilIso, reason, revokedSessions: revokedCount },
        contextNote: `Super Admin @${req.authUser!.username} temporarily suspended @${target.username} until ${suspendedUntilIso}: ${reason}`,
        ipAddress: req.ip,
      });

      res.json({ ok: true, suspendedUntil: suspendedUntilIso, revokedSessions: revokedCount });
    })
  );

  // Super Admin lifts temporary suspension immediately
  router.post(
    '/platform/users/:id/unsuspend',
    requireRole(['PLATFORM_DEVELOPER']),
    asyncHandler(async (req: RequestWithUser, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }
      const db = getDb();
      const target = await db.queryOne<{ id: number; username: string; role: UserRole }>(
        'SELECT id, username, role FROM users WHERE id = ?',
        id
      );
      if (!target || target.role === 'PLATFORM_DEVELOPER') {
        res.status(404).json({ error: 'Company user not found.' });
        return;
      }

      await db.run(
        'UPDATE users SET suspended_until = NULL, suspension_reason = NULL, is_active = 1, updated_at = ? WHERE id = ?',
        new Date().toISOString(),
        id
      );
      await createUserSecurityNotification(db, {
        userId: id,
        severity: 'INFO',
        eventType: 'ACCOUNT_REACTIVATED',
        title: 'Account Suspension Lifted',
        message: `Your temporary suspension was lifted by Super Admin @${req.authUser!.username}. You may sign in again.`,
        actorUsername: req.authUser!.username,
      });
      await writeAuditLog(db, {
        user: req.authUser,
        action: 'USER_REACTIVATED',
        entityType: 'USER',
        entityId: id,
        contextNote: `Super Admin @${req.authUser!.username} lifted suspension for @${target.username}.`,
        ipAddress: req.ip,
      });
      res.json({ ok: true });
    })
  );

  // Super Admin resets any Admin or Employee password without affecting SteveDev
  router.post(
    '/platform/users/:id/reset-password',
    requireRole(['PLATFORM_DEVELOPER']),
    asyncHandler(async (req: RequestWithUser, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }
      const db = getDb();
      const target = await db.queryOne<{ id: number; username: string; role: UserRole; session_version: number }>(
        'SELECT id, username, role, session_version FROM users WHERE id = ?',
        id
      );
      if (!target) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }
      if (target.role === 'PLATFORM_DEVELOPER') {
        res.status(403).json({
          error: 'Use your personal Password settings to update your Super Admin password.',
          code: 'SUPER_ADMIN_PROTECTED',
        });
        return;
      }

      const b = req.body ?? {};
      let generatedTempPassword: string | undefined;
      let nextPassword = typeof b.newPassword === 'string' ? b.newPassword : '';
      if (b.generateTemporaryPassword === true || !nextPassword) {
        generatedTempPassword = generateTemporaryPassword();
        nextPassword = generatedTempPassword;
      }
      const pwError = validateStrongPassword(nextPassword);
      if (pwError) {
        res.status(400).json({ error: pwError });
        return;
      }

      const nowIso = new Date().toISOString();
      const nextVersion = Number(target.session_version || 1) + 1;
      await db.run(
        `
        UPDATE users
        SET password_hash = ?, must_change_password = 1, session_version = ?,
            failed_login_attempts = 0, locked_until = NULL, updated_at = ?
        WHERE id = ?
        `,
        hashPassword(nextPassword),
        nextVersion,
        nowIso,
        id
      );
      clearLoginFailuresForUser(target.username);
      const revokedCount = await revokeAllSessionsForUser(db, id, 'SUPER_ADMIN_PASSWORD_RESET', nowIso);

      await createUserSecurityNotification(db, {
        userId: id,
        severity: 'WARNING',
        eventType: 'PASSWORD_RESET',
        title: 'Password Reset by Super Admin',
        message: `Your password was reset by Super Admin @${req.authUser!.username}. All active sessions were closed and you must choose a new personal password on next login.`,
        actorUsername: req.authUser!.username,
      });

      await writeAuditLog(db, {
        user: req.authUser,
        action: 'USER_PASSWORD_RESET',
        entityType: 'USER',
        entityId: id,
        afterObj: {
          username: target.username,
          role: target.role,
          mustChangePassword: true,
          sessionsRevoked: revokedCount,
        },
        contextNote: `Super Admin @${req.authUser!.username} reset password for @${target.username} and revoked active sessions.`,
        ipAddress: req.ip,
      });

      res.json({
        ok: true,
        mustChangePassword: true,
        revokedSessions: revokedCount,
        ...(generatedTempPassword ? { temporaryPassword: generatedTempPassword } : {}),
      });
    })
  );

  router.post(
    '/platform/users/:id/revoke-sessions',
    requireRole(['PLATFORM_DEVELOPER']),
    asyncHandler(async (req: RequestWithUser, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
      if (reason.length < 5) {
        res.status(400).json({ error: 'Please provide a brief security reason (min 5 characters).' });
        return;
      }
      const db = getDb();
      const target = await db.queryOne<{ id: number; username: string; role: UserRole }>(
        'SELECT id, username, role FROM users WHERE id = ?',
        id
      );
      if (!target || target.role === 'PLATFORM_DEVELOPER') {
        res.status(404).json({ error: 'Company user not found.' });
        return;
      }

      const nowIso = new Date().toISOString();
      await db.run(
        'UPDATE users SET session_version = session_version + 1, updated_at = ? WHERE id = ?',
        nowIso,
        id
      );
      const revokedCount = await revokeAllSessionsForUser(db, id, 'SUPER_ADMIN_FORCE_LOGOUT', nowIso);

      await createUserSecurityNotification(db, {
        userId: id,
        severity: 'WARNING',
        eventType: 'SESSION_TERMINATED',
        title: 'Signed Out by Super Admin',
        message: `All active sessions across your devices were terminated by Super Admin @${req.authUser!.username}. Reason: ${reason}`,
        actorUsername: req.authUser!.username,
      });

      await writeAuditLog(db, {
        user: req.authUser,
        action: 'PLATFORM_REVOKED_USER_SESSIONS',
        entityType: 'USER',
        entityId: id,
        afterObj: { username: target.username, role: target.role, revokedSessions: revokedCount, reason },
        contextNote: `Super Admin @${req.authUser!.username} revoked active sessions for @${target.username}: ${reason}`,
        ipAddress: req.ip,
      });

      res.json({ ok: true, revokedSessions: revokedCount });
    })
  );

  // Global Logout: simultaneously invalidates ALL Admin & Employee sessions without touching SteveDev
  router.post(
    '/platform/sessions/revoke-all',
    requireRole(['PLATFORM_DEVELOPER']),
    asyncHandler(async (req: RequestWithUser, res) => {
      const b = req.body ?? {};
      if (b.confirmGlobalLogout !== true) {
        res.status(400).json({ error: 'Explicit confirmation is required to log out all users.' });
        return;
      }
      const reason = typeof b.reason === 'string' ? b.reason.trim() : '';
      if (reason.length < 5) {
        res.status(400).json({ error: 'Please provide a brief reason (minimum 5 characters) for global logout.' });
        return;
      }

      const db = getDb();
      const nowIso = new Date().toISOString();
      const { affectedUsers, revokedSessions } = await db.transaction(async (tx) => {
        const staffUsers = await tx.queryAll<{ id: number }>(
          "SELECT id FROM users WHERE role IN ('ADMIN', 'EMPLOYEE')"
        );
        const updUsers = await tx.run(
          "UPDATE users SET session_version = session_version + 1, updated_at = ? WHERE role IN ('ADMIN', 'EMPLOYEE')",
          nowIso
        );
        const updSessions = await tx.run(
          `
          UPDATE user_sessions
          SET revoked_at = ?, revoked_reason = 'GLOBAL_LOGOUT'
          WHERE revoked_at IS NULL
            AND user_id IN (SELECT id FROM users WHERE role IN ('ADMIN', 'EMPLOYEE'))
          `,
          nowIso
        );
        await tx.run(
          `
          UPDATE password_reset_tokens
          SET used_at = ?
          WHERE used_at IS NULL
            AND user_id IN (SELECT id FROM users WHERE role IN ('ADMIN', 'EMPLOYEE'))
          `,
          nowIso
        );
        for (const u of staffUsers) {
          await createUserSecurityNotification(tx, {
            userId: Number(u.id),
            severity: 'CRITICAL',
            eventType: 'GLOBAL_LOGOUT',
            title: 'Global Sign-Out Executed',
            message: `Super Admin @${req.authUser!.username} terminated all active Admin and Employee sessions. Reason: ${reason}`,
            actorUsername: req.authUser!.username,
          });
        }
        await writeAuditLog(tx, {
          user: req.authUser,
          action: 'PLATFORM_GLOBAL_LOGOUT',
          entityType: 'SYSTEM',
          entityId: 'ALL_COMPANY_SESSIONS',
          afterObj: {
            affectedUsers: Number(updUsers.changes ?? staffUsers.length),
            revokedSessions: Number(updSessions.changes ?? 0),
            reason,
          },
          contextNote: `Global logout executed by @${req.authUser!.username} across ${staffUsers.length} Admin/Employee accounts: ${reason}`,
          ipAddress: req.ip,
        });
        return {
          affectedUsers: Number(updUsers.changes ?? staffUsers.length),
          revokedSessions: Number(updSessions.changes ?? 0),
        };
      });

      res.json({ ok: true, affectedUsers, revokedSessions });
    })
  );

  // Super Admin self-profile update
  router.patch(
    '/platform/account',
    requireRole(['PLATFORM_DEVELOPER']),
    asyncHandler(async (req: RequestWithUser, res) => {
      const b = req.body ?? {};
      const nextFullName = typeof b.fullName === 'string' ? b.fullName.trim() : req.authUser!.fullName;
      const nextEmail = typeof b.email === 'string' ? b.email.trim().toLowerCase() : req.authUser!.email;
      if (nextFullName.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
        res.status(400).json({ error: 'Valid full name and email are required.' });
        return;
      }
      const db = getDb();
      const dup = await db.queryOne<{ id: number }>(
        'SELECT id FROM users WHERE LOWER(email) = ? AND id != ? LIMIT 1',
        nextEmail,
        req.authUser!.id
      );
      if (dup) {
        res.status(409).json({ error: 'Email address is already in use.' });
        return;
      }
      await db.run(
        'UPDATE users SET full_name = ?, email = ?, updated_at = ? WHERE id = ?',
        nextFullName,
        nextEmail,
        new Date().toISOString(),
        req.authUser!.id
      );
      await writeAuditLog(db, {
        user: req.authUser,
        action: 'AUTH_PROFILE_UPDATED',
        entityType: 'USER',
        entityId: req.authUser!.id,
        afterObj: { fullName: nextFullName, email: nextEmail },
        contextNote: 'Super Admin updated own account details.',
        ipAddress: req.ip,
      });
      res.json({ ok: true, user: { ...req.authUser!, fullName: nextFullName, email: nextEmail } });
    })
  );

  router.post(
    '/platform/mfa/setup',
    requireRole(['PLATFORM_DEVELOPER']),
    asyncHandler(async (req: RequestWithUser, res) => {
      const secret = generateTotpSecret();
      const db = getDb();
      await db.run(
        'UPDATE users SET mfa_secret = ?, updated_at = ? WHERE id = ?',
        secret,
        new Date().toISOString(),
        req.authUser!.id
      );
      res.json({
        secret,
        otpAuthUri: buildOtpAuthUri(req.authUser!.username, secret, 'Dragonkite Platform Control'),
      });
    })
  );

  router.post(
    '/platform/mfa/enable',
    requireRole(['PLATFORM_DEVELOPER']),
    asyncHandler(async (req: RequestWithUser, res) => {
      const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
      const db = getDb();
      const row = await db.queryOne<{ mfa_secret: string | null }>(
        'SELECT mfa_secret FROM users WHERE id = ?',
        req.authUser!.id
      );
      if (!row?.mfa_secret) {
        res.status(400).json({ error: 'Generate an MFA setup secret first.' });
        return;
      }
      if (!verifyTotpCode(row.mfa_secret, code)) {
        res.status(400).json({ error: 'Invalid 6-digit verification code.' });
        return;
      }
      await db.run(
        'UPDATE users SET mfa_enabled = 1, updated_at = ? WHERE id = ?',
        new Date().toISOString(),
        req.authUser!.id
      );
      await writeAuditLog(db, {
        user: req.authUser,
        action: 'PLATFORM_MFA_ENABLED',
        entityType: 'USER',
        entityId: req.authUser!.id,
        contextNote: 'Enabled TOTP multi-factor authentication on Platform Developer account.',
        ipAddress: req.ip,
      });
      res.json({ ok: true, mfaEnabled: true });
    })
  );

  router.post(
    '/platform/mfa/disable',
    requireRole(['PLATFORM_DEVELOPER']),
    asyncHandler(async (req: RequestWithUser, res) => {
      const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
      const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
      const db = getDb();
      const row = await db.queryOne<{ password_hash: string; mfa_secret: string | null }>(
        'SELECT password_hash, mfa_secret FROM users WHERE id = ?',
        req.authUser!.id
      );
      if (!row || !verifyPassword(currentPassword, row.password_hash) || !verifyTotpCode(row.mfa_secret, code)) {
        res.status(400).json({ error: 'Current password and valid 6-digit MFA code are required.' });
        return;
      }
      await db.run(
        'UPDATE users SET mfa_enabled = 0, mfa_secret = NULL, updated_at = ? WHERE id = ?',
        new Date().toISOString(),
        req.authUser!.id
      );
      await writeAuditLog(db, {
        user: req.authUser,
        action: 'PLATFORM_MFA_DISABLED',
        entityType: 'USER',
        entityId: req.authUser!.id,
        contextNote: 'Disabled TOTP multi-factor authentication on Platform Developer account.',
        ipAddress: req.ip,
      });
      res.json({ ok: true, mfaEnabled: false });
    })
  );

  return router;
}
