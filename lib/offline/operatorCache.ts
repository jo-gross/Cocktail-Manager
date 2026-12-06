/**
 * Operator data never stays offline (docs/DEVICES.md, "Client (device mode)"; pure, browser- and worker-safe).
 *
 * The service worker stores API answers for the offline bar view (lib/offline/swRouting.ts). For bar devices:
 * - an answer made for a signed-in operator (`X-CM-Operator: active`, e.g. a manage page of a MANAGER operator) is
 *   never stored, so the cache only holds what the device may read without an operator;
 * - `GET /api/device` is stored only without its operator (`operator: null`), so an offline reload never names an
 *   operator, whose session may have ended meanwhile;
 * - when an operator session ends (lock, timeout, switch, `event: operator`), the client drops the device's cached
 *   answers of its bar anyway (`clearOperatorCache`), also those an older worker stored. `GET /api/device` itself
 *   stays (it never holds an operator), so the device still starts offline; a new worker drops the copies of older
 *   workers when it activates.
 */
export const OPERATOR_RESPONSE_HEADER = 'X-CM-Operator';
export const DEVICE_SESSION_PATH = '/api/device';

/** `skip`: do not store; `store`: as it is; `store-without-operator`: store the body with `data.operator = null`. */
export type OperatorCacheDecision = 'skip' | 'store' | 'store-without-operator';

export interface CachedResponseInfo {
  pathname: string;
  status: number;
  /** Value of `X-CM-Operator`, or null. */
  operatorHeader: string | null;
}

/** Whether (and how) the worker stores an API answer; only complete `200` answers are stored, as before. */
export function operatorCacheDecision({ pathname, status, operatorHeader }: CachedResponseInfo): OperatorCacheDecision {
  if (status !== 200) return 'skip';
  if (operatorHeader === 'active') return 'skip';
  if (pathname === DEVICE_SESSION_PATH) return 'store-without-operator';
  return 'store';
}

/** The body of `GET /api/device` without its operator (`{ data: null }` and other shapes stay as they are). */
export function withoutOperator(body: unknown): unknown {
  if (!body || typeof body !== 'object') return body;
  const data = (body as { data?: unknown }).data;
  if (!data || typeof data !== 'object') return body;
  return { ...body, data: { ...data, operator: null } };
}

/**
 * `cacheWillUpdate` of the worker's API route: the answer to store (rewritten without the operator for
 * `GET /api/device`), or null to store nothing. Only complete `200` answers are stored, like Serwist's default.
 */
export async function operatorCacheWillUpdate({ request, response }: { request: Request; response: Response }): Promise<Response | null> {
  const decision = operatorCacheDecision({
    pathname: new URL(request.url).pathname,
    status: response.status,
    operatorHeader: response.headers.get(OPERATOR_RESPONSE_HEADER),
  });
  if (decision === 'skip') return null;
  if (decision === 'store') return response;
  try {
    const body = JSON.stringify(withoutOperator(await response.clone().json()));
    return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
  } catch {
    return null;
  }
}

/** Cached answers dropped when an operator of `workspaceId` ends: the bar's v1 reads and the device routes below `/api/device`. */
export function isDeviceModeCacheUrl(url: URL, workspaceId: string): boolean {
  const { pathname } = url;
  return pathname.startsWith(`${DEVICE_SESSION_PATH}/`) || pathname.startsWith(`/api/v1/workspaces/${workspaceId}/`);
}
