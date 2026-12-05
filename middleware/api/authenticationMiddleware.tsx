import { NextApiRequest, NextApiResponse } from 'next';
import prisma from '../../prisma/prisma';
import { asWorkspace } from '../../prisma/asWorkspace';
import { Role, User, Workspace, Permission } from '@generated/prisma/client';
import { constants as HttpStatus } from 'http2';
import { auth } from '@lib/auth';
import { fail } from '@lib/http/responses';
import { appendSetCookie, isSecureRequest, readCookie } from '@lib/http/cookies';
import { isSameOriginRequest } from '@lib/http/sameOrigin';
import { authenticateApiKey, checkMasterApiKey } from './jwtApiKeyMiddleware';
import { hasPermission } from '@lib/permissions/apiKeyPermissions';
import { MASTER_API_KEY_USER_ID, setRequestApiKeyPermissions, setRequestDevice, setRequestSessionId } from '@lib/http/requestAuth';
import { workspaceAccessError, type WorkspaceAccessVia } from '@lib/entitlements/guards';
import { deviceTierAllows, effectiveDeviceRole, type DeviceTier } from '@lib/devices/access';
import { runWithAuditAttribution } from '@lib/devices/auditAttribution';
import { hasDeviceCookie } from '@lib/devices/cookie';
import { authenticateDevice, deviceActorUser, devicePrincipal } from '@lib/devices/deviceAuth';
import { clearOperatorCookie, OPERATOR_ENDED_HEADER } from '@lib/devices/operatorCookie';
import { authenticateOperator, clearsOperatorCookie, recordOperatorActivity } from '@lib/devices/operatorSession';

type WorkspaceHandler = (req: NextApiRequest, res: NextApiResponse, user: User, workspace: Workspace) => void;

/** Options of the workspace middlewares. */
export interface WorkspaceAuthOptions {
  /**
   * Lowest device tier the operation accepts (`RouteSpec.device`, docs/DEVICES.md). Without it the `cm-device` cookie
   * is never read and bar devices get 401.
   */
  device?: DeviceTier;
}

/** v1 error envelope plus the historic top-level `message` for older clients. */
function authFail(res: NextApiResponse, status: number, code: string, message: string, issues?: unknown) {
  return res.status(status).json({ ...fail(code, message, issues), message });
}

/**
 * Entitlement gate after authentication (docs/ENTITLEMENTS.md "Status"): a `READ_ONLY` or `SUSPENDED` workspace refuses
 * the request unless the route is exempt, workspace API keys need the `api` feature and bar devices the `devices`
 * feature. No-op with `ENTITLEMENTS_MODE=off`. Answers and returns `true` when the request is refused.
 */
async function refusedByEntitlements(req: NextApiRequest, res: NextApiResponse, workspaceId: string, via: WorkspaceAccessVia): Promise<boolean> {
  const error = await workspaceAccessError(req, workspaceId, via);
  if (!error) return false;
  authFail(res, error.status, error.code, error.message, error.issues);
  return true;
}

/**
 * Helper function to get session from BetterAuth
 * Converts NextApiRequest headers to Web Headers format
 */
async function getBetterAuthSession(req: NextApiRequest) {
  // Convert Node.js headers to Web Headers
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value) {
      headers.set(key, Array.isArray(value) ? value.join(', ') : value);
    }
  }

  // Try BetterAuth first
  try {
    const session = await auth.api.getSession({ headers });
    if (session) {
      return session;
    }
  } catch (error) {
    console.error('BetterAuth getSession error:', error);
  }

  // Fallback: Check for demo session directly via cookie
  // This is needed because demo sessions are created manually, not through BetterAuth
  const sessionToken = readCookie(req.headers.cookie, 'better-auth.session_token');
  if (sessionToken) {
    // Look up session directly in database
    const dbSession = await prisma.session.findFirst({
      where: {
        token: sessionToken,
        expiresAt: { gt: new Date() },
      },
      include: { user: true },
    });

    if (dbSession) {
      return {
        session: {
          id: dbSession.id,
          token: dbSession.token,
          userId: dbSession.userId,
          expiresAt: dbSession.expiresAt,
        },
        user: {
          id: dbSession.user.id,
          name: dbSession.user.name,
          email: dbSession.user.email,
          image: dbSession.user.image,
          emailVerified: dbSession.user.emailVerified,
        },
      };
    }
  }

  return null;
}

type SessionUserLookup = { kind: 'user'; user: User; sessionId: string } | { kind: 'none' } | { kind: 'unknownUser' };

/** The user of a valid personal session (`none` without a session, `unknownUser` when its user row is gone). */
async function lookupSessionUser(req: NextApiRequest): Promise<SessionUserLookup> {
  const session = await getBetterAuthSession(req);
  if (session == null || !session.user?.id) return { kind: 'none' };

  const userResult = await prisma.user.findUnique({
    where: {
      id: session.user.id,
    },
  });
  return userResult == null ? { kind: 'unknownUser' } : { kind: 'user', user: userResult, sessionId: session.session.id };
}

/** Personal sessions only. Never reads the device cookie: bar devices get 401 like anonymous callers. */
export function withAuthentication(fn: (fnReq: NextApiRequest, fnRes: NextApiResponse, fnUser: User) => void) {
  return async (req: NextApiRequest, res: NextApiResponse) => {
    const lookup = await lookupSessionUser(req);

    if (lookup.kind === 'none') {
      return authFail(res, HttpStatus.HTTP_STATUS_UNAUTHORIZED, 'UNAUTHENTICATED', 'not authenticated');
    }
    if (lookup.kind === 'unknownUser') {
      return authFail(res, HttpStatus.HTTP_STATUS_UNAUTHORIZED, 'UNAUTHENTICATED', 'user is not permitted');
    }

    return fn(req, res, lookup.user);
  };
}

/**
 * Device branch (docs/DEVICES.md), reached only without a personal session and only for operations with a device
 * tier: writes must be same-origin (else 403), the device must be active, paired with this workspace (else 403), and its operator (if one is signed in) is
 * checked with every end condition. The effective tier and role of the device and its operator must reach the
 * operation's tier and its session roles (else 403); the plan gate runs with `via: 'device'` (feature `devices`,
 * workspace status).
 *
 * Handlers act as the member of a member profile (so foreign keys to the user and the audit work), else as the
 * device's synthetic user. `requestActor` gives the attribution of queue entries and bookings, and audit entries
 * written during the request also name the device (and the profile while the bar attributes profiles).
 */
async function withDevice(req: NextApiRequest, res: NextApiResponse, workspaceId: string, tier: DeviceTier, allowedRoles: Role[], fn: WorkspaceHandler) {
  // Devices are browsers only: their writes must come from the app itself (CSRF defence beyond `SameSite=Lax`).
  if (req.method !== 'GET' && req.method !== 'HEAD' && !isSameOriginRequest(req)) {
    return authFail(res, HttpStatus.HTTP_STATUS_FORBIDDEN, 'FORBIDDEN', 'Cross-origin requests are not allowed');
  }
  const authenticated = await authenticateDevice(req);
  if (!authenticated) {
    return authFail(res, HttpStatus.HTTP_STATUS_UNAUTHORIZED, 'UNAUTHENTICATED', 'not authenticated');
  }
  if (authenticated.renewedCookie) appendSetCookie(res, authenticated.renewedCookie);

  const { device } = authenticated;
  if (device.workspaceId !== workspaceId) {
    return authFail(res, HttpStatus.HTTP_STATUS_FORBIDDEN, 'FORBIDDEN', 'The device is not paired with this workspace');
  }
  // An ended operator does not refuse the request: it runs as the device alone, and the client learns about it.
  const lookup = await authenticateOperator(req, device);
  if (lookup.kind === 'ended') {
    if (clearsOperatorCookie(lookup)) appendSetCookie(res, clearOperatorCookie(isSecureRequest(req)));
    res.setHeader(OPERATOR_ENDED_HEADER, 'ended');
  }
  const active = lookup.kind === 'active' ? lookup.active : null;
  if (active) res.setHeader(OPERATOR_ENDED_HEADER, 'active');
  const principal = devicePrincipal(device, active?.operator);
  if (!deviceTierAllows(principal.access, tier) || !allowedRoles.includes(effectiveDeviceRole(principal.operator))) {
    return authFail(res, HttpStatus.HTTP_STATUS_FORBIDDEN, 'FORBIDDEN', 'The device access does not allow this operation');
  }
  if (await refusedByEntitlements(req, res, workspaceId, 'device')) return;

  // Writes are real interaction; the client reports other interaction itself (`POST /api/device/operator/activity`).
  if (active && req.method !== 'GET' && req.method !== 'HEAD') await recordOperatorActivity(active);
  setRequestDevice(req, principal);
  const attribution = { deviceId: device.id, profileId: principal.operator?.attributed ? principal.operator.profileId : null };
  return runWithAuditAttribution(attribution, () => fn(req, res, active?.member ?? deviceActorUser(device), device.workspace));
}

// Overload for with API key permission
export function withWorkspacePermission(
  permissions: Role[],
  apiKeyPermission: Permission | null,
  fn: WorkspaceHandler,
  options?: WorkspaceAuthOptions,
): (req: NextApiRequest, res: NextApiResponse) => Promise<void>;
// Overload for without API key permission (backward compatibility)
export function withWorkspacePermission(permissions: Role[], fn: WorkspaceHandler): (req: NextApiRequest, res: NextApiResponse) => Promise<void>;
// Implementation
export function withWorkspacePermission(
  permissions: Role[],
  apiKeyPermissionOrFn: Permission | null | WorkspaceHandler,
  fn?: WorkspaceHandler,
  options: WorkspaceAuthOptions = {},
) {
  // Determine if apiKeyPermissionOrFn is actually the function (backward compatibility)
  const apiKeyPermission = typeof apiKeyPermissionOrFn === 'function' ? null : (apiKeyPermissionOrFn as Permission | null);
  const handler = typeof apiKeyPermissionOrFn === 'function' ? apiKeyPermissionOrFn : fn!;

  return async (req: NextApiRequest, res: NextApiResponse) => {
    const workspaceId = req.query.workspaceId;
    if (typeof workspaceId !== 'string' || workspaceId.length === 0) {
      return authFail(res, HttpStatus.HTTP_STATUS_BAD_REQUEST, 'VALIDATION_ERROR', 'workspaceId is required');
    }

    // Check for master API key first
    if (checkMasterApiKey(req)) {
      const workspaceResult = await prisma.workspace.findUnique({
        where: { id: workspaceId },
      });
      if (!workspaceResult) {
        return authFail(res, HttpStatus.HTTP_STATUS_NOT_FOUND, 'NOT_FOUND', 'Workspace not found');
      }
      // Master key has full access - create a dummy user for compatibility
      const dummyUser: User = {
        id: MASTER_API_KEY_USER_ID,
        name: 'Master API Key',
        email: null,
        emailVerified: false,
        image: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      setRequestApiKeyPermissions(req, 'all');
      return handler(req, res, dummyUser, asWorkspace(workspaceResult));
    }

    // Try API key authentication
    const apiKeyAuth = await authenticateApiKey(req);
    if (apiKeyAuth) {
      // Verify workspace matches
      if (apiKeyAuth.workspace.id !== workspaceId) {
        return authFail(res, HttpStatus.HTTP_STATUS_FORBIDDEN, 'FORBIDDEN', 'API key is not valid for this workspace');
      }

      // Check permissions if required
      if (apiKeyPermission) {
        const hasRequiredPermission = hasPermission(apiKeyAuth.permissions, apiKeyPermission);

        if (!hasRequiredPermission) {
          return authFail(res, HttpStatus.HTTP_STATUS_FORBIDDEN, 'FORBIDDEN', 'API key does not have required permission');
        }
      }

      // Act as the real user who created the key. Handlers use `user.id` to
      // write audit logs and to `connect` user relations (e.g. a calculation's
      // updatedByUser), which are FK-constrained to a real User row — so a
      // synthetic id would fail with P2003/P2025. authenticateApiKey only accepts
      // keys whose creator is still an ADMIN/OWNER member of the key's workspace.
      // Handlers that must not grant the creator's session role to the key check
      // getRequestApiKeyPermissions(req).
      const dummyUser: User = {
        id: apiKeyAuth.apiKey.createdByUserId,
        name: apiKeyAuth.apiKey.name,
        email: null,
        emailVerified: false,
        image: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      if (await refusedByEntitlements(req, res, apiKeyAuth.workspace.id, 'apiKey')) return;
      setRequestApiKeyPermissions(req, apiKeyAuth.permissions);
      return handler(req, res, dummyUser, apiKeyAuth.workspace);
    }

    // Fall back to a logged-in workspace-member session, then to a bar device.
    return withWorkspaceSession(permissions, handler, options)(req, res);
  };
}

/** Expand a role list down the hierarchy (USER ⊂ MANAGER ⊂ ADMIN ⊂ OWNER) without mutating the input. */
function escalateRoles(roles: Role[]): Role[] {
  const set = new Set(roles);
  if (set.has(Role.USER)) {
    set.add(Role.MANAGER);
    set.add(Role.ADMIN);
    set.add(Role.OWNER);
  }
  if (set.has(Role.MANAGER)) {
    set.add(Role.ADMIN);
    set.add(Role.OWNER);
  }
  if (set.has(Role.ADMIN)) {
    set.add(Role.OWNER);
  }
  return Array.from(set);
}

/**
 * Session-only workspace auth: authenticates the caller by a logged-in workspace-member SESSION
 * (role-hierarchy escalation + membership check). Unlike `withWorkspacePermission`, it does NOT accept
 * API keys or the instance master key — use it for operations that act on the caller's own identity or
 * write a real-user FK (leave, api-key create/delete, join-request self-cancel).
 *
 * With `options.device`, a request without a personal session may come from a bar device instead (the person always
 * wins over the device cookie). Without it the device cookie is never read.
 */
export function withWorkspaceSession(
  permissions: Role[],
  fn: WorkspaceHandler,
  options: WorkspaceAuthOptions = {},
): (req: NextApiRequest, res: NextApiResponse) => Promise<void> {
  const allowedRoles = escalateRoles(permissions);
  return async (req: NextApiRequest, res: NextApiResponse) => {
    const workspaceId = req.query.workspaceId;
    if (typeof workspaceId !== 'string' || workspaceId.length === 0) {
      return authFail(res, HttpStatus.HTTP_STATUS_BAD_REQUEST, 'VALIDATION_ERROR', 'workspaceId is required');
    }

    const lookup = await lookupSessionUser(req);
    if (lookup.kind === 'none' && options.device && hasDeviceCookie(req)) {
      return withDevice(req, res, workspaceId, options.device, allowedRoles, fn);
    }
    if (lookup.kind === 'none') {
      return authFail(res, HttpStatus.HTTP_STATUS_UNAUTHORIZED, 'UNAUTHENTICATED', 'not authenticated');
    }
    if (lookup.kind === 'unknownUser') {
      return authFail(res, HttpStatus.HTTP_STATUS_UNAUTHORIZED, 'UNAUTHENTICATED', 'user is not permitted');
    }

    const user = lookup.user;
    const workspaceResult = await prisma.workspace.findFirst({
      where: {
        id: workspaceId,
        users: { some: { userId: user.id, role: { in: allowedRoles } } },
      },
    });
    if (workspaceResult == null) {
      return authFail(res, HttpStatus.HTTP_STATUS_FORBIDDEN, 'FORBIDDEN', 'User is not permitted');
    }
    if (await refusedByEntitlements(req, res, workspaceResult.id, 'session')) return;

    // Long-lived responses (the event stream) re-check this session later.
    setRequestSessionId(req, lookup.sessionId);
    return fn(req, res, user, asWorkspace(workspaceResult));
  };
}
