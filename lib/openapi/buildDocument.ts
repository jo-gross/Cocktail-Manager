/**
 * Builds the OpenAPI 3.1 document from the collected ResourceApiDocs.
 * Each operation is emitted at /api/v1{basePath}. The unversioned /api paths
 * were removed; /api/v1 is the only API surface (plus the master-key instance
 * admin routes under /api/admin, `pathPrefix: '/api'`).
 *
 * The required API-key permission is surfaced three ways per operation:
 *  - as a 3.1 security "role name"        → security: [{ ApiKeyAuth: ['X'] }]
 *  - as a human-readable description line  → "Required API-key permission: `X`"
 *  - as a machine-readable extension       → x-required-permission: 'X'
 * The full catalog is documented via the `Permission` component schema.
 *
 * Operations a paired bar device may call carry its tier (`RouteSpec.device`, docs/DEVICES.md) as
 * `security: [{ DeviceCookieAuth: [] }]` (one more alternative), a description line and `x-device-tier`.
 */
import { OpenAPIRegistry, OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';
import { OPENAPI_TAG_GROUPS, OPENAPI_TAGS } from '@lib/openapi/tags';
import type { HttpVerb, ResourceApiDoc, RouteSpec } from '@lib/openapi/types';
import { ErrorResponse, cursorPaginatedEnvelope, dataEnvelope } from '@lib/schemas/common';
import { PERMISSION_DESCRIPTIONS, PermissionEnum } from '@lib/schemas/permissions';
import { planErrorDescription } from '@lib/entitlements/openapi';
import type { DeviceTier } from '@lib/devices/access';

export const API_VERSION = '1.0.0';

const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'patch', 'options', 'head', 'trace'];
const errorContent = { 'application/json': { schema: ErrorResponse } };

function authNote(spec: RouteSpec): string {
  if (spec.auth === 'master') {
    return '**Authentication:** instance master API key only (instance administration). Sessions and workspace API keys get 401.';
  }
  if (spec.auth === 'user') {
    return '**Authentication:** requires a logged-in session (any user). API keys are NOT accepted.';
  }
  if (spec.sessionOnly) {
    return '**Authentication:** requires a logged-in workspace-member session. API keys (workspace or the instance master key) are NOT accepted for this operation.';
  }
  if (!spec.permission) {
    return '**Authentication:** requires a valid session or API key (no specific permission).';
  }
  const description = PERMISSION_DESCRIPTIONS[spec.permission];
  return `**Required API-key permission:** \`${spec.permission}\`${description ? ` — ${description}` : ''}`;
}

const DEVICE_TIER_NOTES: Record<DeviceTier, string> = {
  read: 'every paired device (`VIEW`, `ORDER`, `BAR`)',
  order: 'devices with base access `ORDER` or `BAR`',
  bar: 'devices with base access `BAR`',
  manage: 'devices with an operator of role MANAGER (stage D4)',
};

function deviceNote(spec: RouteSpec): string | null {
  if (!spec.device) return null;
  return `**Bar devices:** tier \`${spec.device}\` — ${DEVICE_TIER_NOTES[spec.device]}, with the \`cm-device\` cookie when no personal session is present.`;
}

const etagHeader = { ETag: { description: 'Weak validator of the answer; send it back as `If-None-Match`.', schema: { type: 'string' } } };

function successResponse(spec: RouteSpec) {
  if (spec.rawResponse) {
    return {
      description: spec.rawResponse.description ?? spec.summary,
      // Event streams are text; everything else raw is binary (images, PDFs, …).
      content: Object.fromEntries(
        spec.rawResponse.contentTypes.map((ct) => [ct, { schema: ct === 'text/event-stream' ? { type: 'string' } : { type: 'string', format: 'binary' } }]),
      ),
    };
  }
  const envelope = spec.pagination === 'cursor' ? cursorPaginatedEnvelope(spec.response!) : dataEnvelope(spec.response!);
  return {
    description: spec.summary,
    ...(spec.notModified ? { headers: etagHeader } : {}),
    content: { 'application/json': { schema: envelope } },
  };
}

export function buildOpenApiDocument(resources: ResourceApiDoc[]) {
  const registry = new OpenAPIRegistry();

  registry.registerComponent('securitySchemes', 'WorkspaceApiKeyAuth', {
    type: 'http',
    scheme: 'bearer',
    bearerFormat: 'JWT',
    description:
      'Workspace API key (JWT), scoped to a single workspace. Create one under Workspace → Settings → API Keys ' +
      'and send it as `Authorization: Bearer <token>`. Each key carries a set of permissions; the required ' +
      'permission is documented per operation (see the `Permission` schema for the full list).',
  });

  registry.registerComponent('securitySchemes', 'InstanceApiKeyAuth', {
    type: 'http',
    scheme: 'bearer',
    description:
      'Instance master API key — the `INSTANCE_MASTER_API_KEY` server env value, sent as ' +
      '`Authorization: Bearer <token>`. It is instance-wide (NOT scoped to a workspace) and bypasses the ' +
      'per-operation permission checks, so it authorizes every workspace operation. Intended for self-hosting / ' +
      'instance administration, not for third-party integrations. Call `GET /me` to introspect a token (its ' +
      '`isMaster` flag is true for this key).',
  });

  registry.registerComponent('securitySchemes', 'SessionCookieAuth', {
    type: 'apiKey',
    in: 'cookie',
    name: 'better-auth.session_token',
    description:
      'Logged-in user session (browser cookie). Used by the few workspace-member operations that act on the ' +
      "caller's own identity (e.g. leaving a workspace, creating/revoking API keys) and therefore do NOT accept " +
      'API keys — neither a workspace key nor the instance master key.',
  });

  registry.registerComponent('securitySchemes', 'DeviceCookieAuth', {
    type: 'apiKey',
    in: 'cookie',
    name: 'cm-device',
    description:
      'Paired bar device (httpOnly browser cookie set by `POST /api/device/pair`), bound to one workspace. Accepted only by ' +
      'the operations that name a device tier (`x-device-tier`: `read` < `order` < `bar` < `manage`); every other ' +
      'operation answers 401. A personal session takes precedence over the device cookie.',
  });

  // Documented in components even though it is referenced only from descriptions.
  registry.register('Permission', PermissionEnum);

  const deviceTiers = new Map<string, DeviceTier>();

  const registerOperation = (fullPath: string, basePath: string, method: HttpVerb, spec: RouteSpec) => {
    const request: Record<string, unknown> = {};
    if (spec.params) request.params = spec.params;
    if (spec.query) request.query = spec.query;
    if (spec.headers) request.headers = spec.headers;
    if (spec.body) request.body = { content: { 'application/json': { schema: spec.body } } };

    const responses: Record<number, unknown> = {
      [spec.status ?? 200]: successResponse(spec),
      ...(spec.notModified ? { 304: { description: 'Not modified: the `If-None-Match` ETag still matches (no body).', headers: etagHeader } } : {}),
      400: { description: 'Validation error', content: errorContent },
      401: { description: 'Missing or invalid credentials', content: errorContent },
      403: { description: 'Insufficient permissions', content: errorContent },
    };
    for (const [code, description] of Object.entries(spec.errorResponses ?? {})) {
      responses[Number(code)] = { description, content: errorContent };
    }
    const planError = planErrorDescription(method, basePath, spec);
    if (planError) responses[402] = { description: planError, content: errorContent };

    const description = [authNote(spec), deviceNote(spec), spec.description]
      .filter(Boolean)
      .join('\n\n');

    const security: Array<Record<string, string[]>> = spec.auth === 'master'
      ? [{ InstanceApiKeyAuth: [] }]
      : spec.sessionOnly
        ? [{ SessionCookieAuth: [] }]
        : spec.permission
          ? [{ WorkspaceApiKeyAuth: [spec.permission] }, { InstanceApiKeyAuth: [] }]
          : [{ WorkspaceApiKeyAuth: [] }, { InstanceApiKeyAuth: [] }];
    if (spec.device) {
      security.push({ DeviceCookieAuth: [] });
      deviceTiers.set(`${method.toLowerCase()} ${fullPath}`, spec.device);
    }

    registry.registerPath({
      method: method.toLowerCase() as Lowercase<HttpVerb>,
      path: fullPath,
      summary: spec.summary,
      description,
      tags: spec.tags,
      security,
      request: Object.keys(request).length > 0 ? request : undefined,
      responses: responses as Parameters<typeof registry.registerPath>[0]['responses'],
    });
  };

  for (const resource of resources) {
    for (const [method, spec] of Object.entries(resource.operations) as Array<[HttpVerb, RouteSpec]>) {
      registerOperation(`${resource.pathPrefix ?? '/api/v1'}${resource.basePath}`, resource.basePath, method, spec);
    }
  }

  const generator = new OpenApiGeneratorV31(registry.definitions);
  const doc = generator.generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'Cocktail Manager API',
      version: API_VERSION,
      description:
        'Versioned (`/api/v1`) REST API of the Cocktail Manager. Authenticate with a workspace API key (Bearer JWT) ' +
        'or, for the operations marked as such, a logged-in session.',
    },
    servers: [
      { url: 'https://app.cocktail-manager.de', description: 'Produktion' },
      { url: 'https://staging.cocktail-manager.de', description: 'Staging' },
      { url: 'http://localhost:3000', description: 'Lokale Entwicklung' },
    ],
    security: [{ WorkspaceApiKeyAuth: [] }, { InstanceApiKeyAuth: [] }],
  });

  // Mirror the required permission as a machine-readable extension (derived from
  // the security scope so it never drifts from what is enforced), and the device tier.
  for (const [path, pathItem] of Object.entries(doc.paths ?? {}) as Array<[string, Record<string, { security?: Array<Record<string, string[]>> }>]>) {
    for (const [method, operation] of Object.entries(pathItem)) {
      if (!HTTP_METHODS.includes(method) || !operation || typeof operation !== 'object') continue;
      const scope = operation.security?.[0]?.WorkspaceApiKeyAuth?.[0];
      if (scope) {
        (operation as Record<string, unknown>)['x-required-permission'] = scope;
      }
      const deviceTier = deviceTiers.get(`${method} ${path}`);
      if (deviceTier) {
        (operation as Record<string, unknown>)['x-device-tier'] = deviceTier;
      }
    }
  }

  const enriched = doc as unknown as Record<string, unknown>;
  enriched.tags = OPENAPI_TAGS;
  enriched['x-tagGroups'] = OPENAPI_TAG_GROUPS;

  return doc;
}
