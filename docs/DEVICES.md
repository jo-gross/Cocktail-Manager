# Bar devices

A bar device is a browser, usually a tablet at the bar, paired with exactly one workspace. It works the bar view without
a personal account: cards, recipes, search, the queue and bookings. A device is no member: it never counts as a seat,
never sees member data and never reaches settings. Persons always win: while someone is signed in on the tablet, the
device steps aside and returns after the sign-out.

Code: `lib/devices/` (access and tiers, pairing codes, secrets, cookie, lifetime, authentication, pairing, the
hand-wired routes, client mode), the device branch in `middleware/api/authenticationMiddleware.tsx`, the management in
`lib/schemas/devices.ts`, `lib/api/controllers/devices.ts` and `lib/api/v1/devices.ts`, the client in
`components/devices/`, `components/layout/AuthBoundary` and `pages/geraet.tsx`. See also
[Entitlements](ENTITLEMENTS.md), [Instance API](INSTANCE-API.md) and [ENV.md](ENV.md).

Stage D4 adds operators (profiles with PIN) on top of this; see [Extension points](#extension-points-stage-d4).

## Access

- **Cookie `cm-device`:** a random 256-bit token (base64url), `HttpOnly`, `SameSite=Lax`, path `/`, `Secure` on https
  (directly or behind a proxy that sends `X-Forwarded-Proto: https`), `Max-Age` up to the device's `expiresAt`. The
  database stores only its SHA-256. JavaScript never sees it; the client learns about its device from `GET /api/device`.
- **No cache:** every request looks the device up by the hash of its cookie, so a revoked or expired device is refused
  by its next request.
- **Order of the workspace middleware** (`withWorkspacePermission`, `withWorkspaceSession`): instance master key →
  workspace API key → personal session → device. The device cookie is read only when the request has **no** personal
  session and the operation has a `device` tier; otherwise it is ignored entirely (not even looked up).
- **Answers:**

  | Situation | Answer |
  | --- | --- |
  | Operation without a `device` tier, a device cookie and no session | `401 UNAUTHENTICATED` "not authenticated" (as for anonymous callers) |
  | Unknown, malformed, revoked or expired device | `401 UNAUTHENTICATED` |
  | Device of another workspace | `403 FORBIDDEN` "The device is not paired with this workspace" |
  | Device tier below the operation's tier | `403 FORBIDDEN` "The device access does not allow this operation" |
  | Plan: feature `devices` missing, `READ_ONLY`, `SUSPENDED` | `402` (see [Plans](#plans)) |

- **Inside handlers** a device acts as the synthetic user `device:<id>` (no `User` row). `actorUserId` stores it as
  `null` in user columns, and `requestActor` gives `{ userId: null, deviceId }` for the queue, bookings and the audit
  log. `ctx.device` carries the device principal (id, workspace, tier, name, stations).
- **Routes for persons** (`withAuthentication`: the own account, workspace list and creation, joining, user settings,
  join requests) never accept devices.

## Tiers

Every API operation decides its device tier in its `RouteSpec` (`device: 'read' | 'order' | 'bar'`). Without the field
the operation refuses devices: an allow list, not a block list. The OpenAPI document lists the tier as `x-device-tier`
and the security scheme `DeviceCookieAuth`. Tiers are ordered: `read` < `order` < `bar` < `manage`; a device passes the
operations of its own and every lower tier.

| Base access of the device | Tier | May |
| --- | --- | --- |
| `VIEW` | `read` | Cards, recipes with ingredients, glasses, garnishes and images, search, units, translations, the active guest menu's extras, announcements, the plan status, stations, the queue and its live events |
| `ORDER` | `order` | additionally queue cocktails |
| `BAR` (default) | `bar` | additionally "in progress", done and reject, booking, and the device's own bookings of the bar day |
| `requireOperator` set | `read` | whatever the base access (operators come with stage D4) |

`manage` exists for stage D4 (operators of MANAGER members) and is never reached in this stage; no operation uses it.

### Every operation with a device tier

Paths relative to `/api/v1/workspaces/{workspaceId}`. Every other operation of the v1 document has no tier and refuses
devices. The integration test `authMatrix.integration.test.ts` pins this list, so a change needs a deliberate update.

| Operation | Tier |
| --- | --- |
| `GET announcements` | `read` |
| `GET cards` | `read` |
| `GET cards/{cardId}` | `read` |
| `GET cocktails` | `read` |
| `GET cocktails/{cocktailId}` | `read` |
| `GET cocktails/{cocktailId}/image` | `read` |
| `GET cocktails/{cocktailId}/ratings` | `read` |
| `GET entitlement` | `read` |
| `GET events` (live stream) | `read` |
| `GET garnishes` | `read` |
| `GET garnishes/{garnishId}` | `read` |
| `GET garnishes/{garnishId}/image` | `read` |
| `GET glasses` | `read` |
| `GET glasses/{glassId}` | `read` |
| `GET glasses/{glassId}/image` | `read` |
| `GET guest-menus/active/extras` | `read` |
| `GET ingredients` | `read` |
| `GET ingredients/{ingredientId}` | `read` |
| `GET ingredients/{ingredientId}/image` | `read` |
| `GET queue` | `read` |
| `GET stations` | `read` |
| `GET translations` | `read` |
| `GET units` | `read` |
| `GET units/conversions` | `read` |
| `POST queue/add` | `order` |
| `PUT queue/{queueItemId}` ("in progress") | `bar` |
| `POST queue/remove` (reject) | `bar` |
| `POST statistics/cocktails/add` (done, booking) | `bar` |
| `GET statistics/own-bookings` | `bar` |

Deliberately without a tier (a device needs a personal sign-in), among others:

- `GET /api/v1/workspaces/{workspaceId}` (it lists the members) and `GET settings`: a device reads the settings it
  needs (time zone, bar-day start, currency, prices, content languages) from `GET /api/device`.
- Members, join requests and codes, API keys, devices and pairing codes, audit logs, every settings page.
- Statistics (lists, logs, advanced), calculations, exports, imports, backups, templates, signage, guest menu
  management, the portal handoff.
- `POST cocktails/{cocktailId}/ratings` (new ratings) and `PUT cocktails/{cocktailId}/availability` ("heute aus"). The
  latter is an open question for stage D4 (operators).
- Every write to recipes, cards, stations and other content (stage D4 adds `manage` for MANAGER operators).

## Lifetime

A device stays paired as long as it is used at least once every 90 days, but never longer than 365 days after pairing.
Then it has to be paired again with a new code.

- **Idle expiry:** `expiresAt` lies 90 days after the last use. Using the device moves it, at most once a day; that
  answer sets the cookie again with the new `Max-Age`.
- **Cap:** `expiresAt` never moves past 365 days after pairing; within a day of the cap, use no longer moves it.
- **Last use:** `lastSeenAt` (and the browser's user agent, at most 300 characters) is written at most every 5 minutes,
  so a busy tablet costs no write per request. A failed write is logged and does not refuse the request.
- **Status** in the management: `active`, `expired` (idle or past the cap) or `revoked`.
- **The device list shows when the access ends:** "Läuft ohne Nutzung am … ab" while use still moves the expiry,
  "Läuft am … ab (365 Tage nach dem Koppeln, danach neu koppeln)" near the cap, "Abgelaufen am …" and "Widerrufen am …".

Code: `lib/devices/lifetime.ts` (pure), `lib/devices/deviceAuth.ts`.

## Pairing codes

- **Format:** 8 characters of Crockford base32 (40 bits, no `I`, `L`, `O`, `U`), shown as `K7Q2-M9XD`. Input is
  forgiving: case does not matter, `O` reads as `0`, `I` and `L` as `1`, hyphens and spaces are ignored.
- **Storage:** an HMAC-SHA256 of the normalised code, keyed with `BETTER_AUTH_SECRET` and the domain separator
  `device-pairing-code:v1`, so a database dump alone does not reveal a valid code. The code is shown exactly once: in the
  answer of `POST devices/pairing-codes` (`Cache-Control: no-store`) with the pairing link `/geraet?code=XXXX-XXXX` and its
  QR code (SVG, rendered on the server). The link uses the origin of the manager's browser (`Origin`), else the public URL
  of the app.
- **Validity:** single use and 15 minutes by default. Codes for several devices allow 2–50 pairings within up to
  24 hours (default 60 minutes); each pairing creates its own device named `"<name> <n>"`, so their names have at most
  57 characters.
- **Template:** a code carries the configuration of its devices (name, stations, base access, `requireOperator`,
  `maxRole`, group display, `allowShowAll`, queue filter, `autoLockSeconds`, language, theme, `keepAwake`). Stations
  deleted after the code was created are left out at pairing.
- **Limits:** at most 50 open codes per workspace (`409 PAIRING_CODE_LIMIT_REACHED`). Codes stay stored after use,
  expiry or revocation for the audit trail.

### `POST /api/device/pair`

Public and hand-wired (not in the OpenAPI document). Body `{ code }`.

1. **Same origin only:** `Sec-Fetch-Site` other than `same-origin`, or an `Origin` of another host, answers
   `403 FORBIDDEN` before anything is counted.
2. **Failed attempts per client IP** (see `TRUST_PROXY`): 20 within 10 minutes (refilled over that time); then
   `429 TOO_MANY_ATTEMPTS` with `Retry-After`, valid codes included. Only failures count: a successful pairing uses no
   allowance, so a venue pairs any number of tablets from one network with a code for several devices. The allowance
   is checked before an attempt and charged after a failure (like the guest menu PIN), so a few parallel requests of
   one client may pass it; the instance-wide budget is exact. Behind a reverse proxy without `TRUST_PROXY`, every
   request seems to come from the proxy, so all clients share one allowance.
3. **Instance-wide failure budget:** at most 1000 failed attempts within 10 minutes (rows in `DevicePairingFailure`).
   When it is used up, every attempt answers `429 TOO_MANY_ATTEMPTS` (`Retry-After: 60`), valid codes included, so
   guessing across many IPs gets nowhere. The whole attempt runs in one transaction under the advisory lock
   `device-pairing` (`lock_timeout` 2 s; a congested lock answers `429` as well), so parallel guesses cannot overshoot.
4. **One answer for every failure:** unknown, malformed, expired, revoked and used-up codes and a broken body all answer
   `400 PAIRING_FAILED` "The code is invalid or has expired" and count against the budget.
5. **Plan** (hosted instances only): the feature `devices` and room in the `devices` limit; otherwise `402` and nothing
   is consumed. Only a valid code can lead there, so the holder of a code may learn about the plan.
6. **Success:** the device the browser held so far is revoked (one bar per device), the code is consumed atomically,
   the device is created from its template, the audit log of the bar gets a `CREATE` entry of the device itself, and
   the answer sets the cookie: `200 { data: { workspaceId } }`.

**"Dieses Gerät einrichten":** `POST devices/pair-browser` (a MANAGER's personal session only, never an API key) records
a used single-use code for the audit trail, pairs the calling browser the same way and sets its cookie. The client then
clears the offline data and signs the person out, so the browser works as the device. It counts against no budget.

### Why these limits

- **Guessing stays hopeless.** Codes have 40 bits (about 1.1 × 10¹² values). An attack held at the instance budget for
  a whole year makes about 52.6 million guesses. Even with 50 codes open all the time, the chance that one of them hits
  a code is about 0.2 % (52.6 × 10⁶ × 50 / 2⁴⁰ ≈ 0.24 %). Codes for one device are open for 15 minutes only.
- **A hit is contained.** It gives one bar one device with at most `BAR` access (the code's template): no member data,
  no settings, nothing beyond the bar view. Managers see every device in the device list (when and by whom it was
  paired, last use, browser) and revoke it at once.
- **A few clients cannot block pairing for every bar.** Each client IP adds at most 20 failures in 10 minutes, so
  using up the instance budget takes at least 50 addresses, and successful pairings never use an allowance.
- **Fallback while the budget is used up:** "Dieses Gerät einrichten" (Einstellungen → Geräte, see above: a MANAGER
  signs in personally on the tablet) uses no budget and keeps working. The pairing page says so in its 429 message: "Zu viele
  Versuche. Bitte gleich noch einmal versuchen oder persönlich anmelden und das Gerät direkt einrichten."

## The device's own routes

Hand-wired, outside the OpenAPI document, `Cache-Control: no-store`; they never read the personal session.

- **`GET /api/device`:** `{ data: DeviceSession | null }`. `null` without a device; an unknown, revoked or expired cookie
  is also cleared. The session holds:
  - `device`: id, name, effective `access`, `baseAccess`, `requireOperator`, `stationIds` (in order), `groupMode`,
    `allowShowAll`, `queueFilter`, `language`, `theme`, `keepAwake`, `expiresAt`;
  - `workspace`: id, name, `setupCompletedAt` and only the settings `timezone`, `statisticDayStartTime`, `currency`,
    `usePrices`, `contentLocales`;
  - `stations` of the bar (id, name, colour, order, number of groups);
  - `plan`: `{ status, devicesIncluded }` (always `ACTIVE`/`true` with `ENTITLEMENTS_MODE=off`, without a query).

  Never members, emails or user ids.
- **`POST /api/device/unpair`** (same origin only): the device revokes itself (audit entry of the device, reason
  `unpaired`), its streams end and the cookie is cleared: `{ unpaired: true }`, or `false` without an active device.

## Management (Einstellungen → Geräte)

Sessions with role MANAGER and above; workspace API keys with `DEVICES_READ` (lists) or `DEVICES_UPDATE` (changes);
`pair-browser` only for sessions. Paths relative to `/api/v1/workspaces/{workspaceId}`:

| Operation | Purpose |
| --- | --- |
| `GET devices?status=all\|active` | Devices, active ones first, then by name; revoked and expired ones stay listed |
| `PATCH devices/{deviceId}` | Rename or configure; omitted fields keep their value; `409 DEVICE_REVOKED` for revoked devices |
| `DELETE devices/{deviceId}` | Revoke at once; `{ count }` is 0 when it was revoked already |
| `POST devices/revoke-all` | "Alle Geräte abmelden": every device that is not revoked yet |
| `GET devices/pairing-codes` | Open codes (neither revoked, expired nor used up), without the code itself |
| `POST devices/pairing-codes` | Create a code (see above) |
| `DELETE devices/pairing-codes/{codeId}` | Revoke an open code; devices paired with it stay |
| `POST devices/pair-browser` | Pair the calling browser |

- **Revocation is soft** (`revokedAt`): the device stays listed, and its queue entries, bookings and audit entries keep
  their origin. It takes effect on the next request and at once on open streams.
- Station ids of a body must belong to the workspace (`400 INVALID_REFERENCE`); the first station is the one queue
  entries of the device get.
- **Audit and notification:** every change writes an entry to the audit log of the bar (`WorkspaceDevice` or
  `DevicePairingCode`; revocations as `UPDATE` with `reason`: `revoked`, `revoked all`, `unpaired`, `paired again`) and
  notifies the `device` topic in its transaction. Changing or deleting a station notifies every device of the bar.
- The device list shows name, status, access, stations, last use, browser, when the access ends (see
  [Lifetime](#lifetime)), who paired it and when. It never contains the token hash or emails. Revoked and expired
  devices are listed after ticking "Widerrufene und abgelaufene anzeigen".

## Live events and open streams

`GET events` accepts devices (`read`; at most 5 streams per device, workspace and app process, see [ENV.md](ENV.md)). A
`device` notification (`{ workspaceId, topic: 'device', deviceId }`, `deviceId: null` for every device of the bar)
makes the open streams of that device check their access at once instead of within the regular 60 seconds:

| Result | Event |
| --- | --- |
| Revoked (or unpaired, or paired again elsewhere) | `event: revoked`, `{ reason: 'DEVICE_REVOKED' }`, stream ends |
| Expired | `{ reason: 'DEVICE_EXPIRED' }`, stream ends |
| Plan refuses (feature missing, `SUSPENDED`) | `{ reason: '<error code>' }`, e.g. `WORKSPACE_SUSPENDED`, stream ends |
| Still allowed (configuration changed) | `event: device`, `{ deviceId }`: the client reloads `GET /api/device` |

Persons' streams are not affected. Notifications use `pg_notify` on commit, so other app instances react as well.

## Attribution

- **Queue:** entries of a device have `origin: { kind: 'device', id, name, color }` and "in progress" by a device
  `inProgressBy` of the same kind (`createdByDeviceId`, `inProgressByDeviceId`). A device's entries get its first
  station (a `stationId` in the body is ignored); persons may name one of the bar's stations. `stationId` appears in the
  DTO only when set. "Own" entries of a device are those it queued or makes.
- **Bookings:** `deviceId` on the statistic row, `user: null`; the DTO carries `device: { id, name }` only for bookings
  of a device. The logs search also matches device names.
- **Audit log:** a `deviceId` column; the DTO carries `device: { id, name }` only for entries of a device.
- **Names** are loaded with one query, and only when rows reference a device (a Prisma `include` would query the device
  table on every read, also in bars without devices). The queue ETag includes device names only when present.
  Revoked devices keep their names in the history.

## Plans

| `ENTITLEMENTS_MODE` | Devices |
| --- | --- |
| `off` (self-hosted) | always available, no limit, no extra queries |
| `managed` | feature `devices` and limit `devices` (see below) |

- **Feature `devices`:** needed to create codes, to pair and for every request of a device (`402 PLAN_FEATURE_MISSING`,
  like workspace API keys and `api`). Devices stay paired; `GET /api/device` reports `devicesIncluded: false`, and the
  device shows "Für dieses Gerät ist ein Bar-Tarif nötig" until the feature is back.
- **Limit `devices`:** counts devices that are neither revoked nor expired; checked when creating a code (+1) and when
  pairing (under the guard lock). A snapshot without `limits.devices` (older control planes) means unlimited, like the
  control plane's resolver. Over the limit after a downgrade, existing devices keep working.
- **Status:** `READ_ONLY` and `SUSPENDED` apply to devices like to persons (the status view `GET entitlement` stays
  open); open streams of a device end with the status code. The device shows the suspended state and stays paired.
- **Plan card:** "x von y Geräten" in managed mode; the management page shows the usage next to the list.
- **Instance API:** `usage.devices` (see [Instance API](INSTANCE-API.md#usage-counts)).

## Client (device mode)

- **Principal:** `UserContext` knows who uses the browser: a person, or a device (`principal`, `device`). Without a
  session `AuthBoundary` asks `GET /api/device` once (and again after a sign-out). A failing `/api/users` never signs
  a device out. A refused request (401) in device mode re-checks the device (at most every 5 seconds).
- **Load path** (`lib/devices/deviceHint.ts`): a non-secret hint in `localStorage` (`cm.deviceHint`) marks a browser as
  a device. It is set whenever `GET /api/device` returns a device and cleared whenever device mode ends (unpaired,
  revoked, expired, or a check answering `null`); the server decides access in any case.
  - **Without the hint** (every browser that was never paired) workspace pages load exactly as before devices
    existed: the workspace request starts at once, in parallel with the session lookup, and nothing waits for
    `GET /api/device`. On bad Wi-Fi the service worker therefore falls back to the offline copy as quickly as before.
  - **With the hint** workspace pages wait for the session and, without one, for the device check, so a device never
    sees a page it may not open.
  - **A device without its hint** (e.g. cleared storage) loads like a person's browser; its workspace request is
    refused (401), which asks `GET /api/device` before leaving the page. The device is found, device mode starts and
    the hint is set again; only a browser that is no device either goes to the start page with the usual message.
- **`proxy.ts`** lets `/workspaces/*` pass with the device cookie.
- **Routes** (`DeviceBoundary`, `deviceRouteDecision`): the bar view of its own bar (cards, order view, search,
  cocktail details), `/geraet`, `/signage` and the error pages. `/` leads to the bar view unless the person wants to
  sign in (`/?login`). Everything else shows "Bitte persönlich anmelden" with a sign-in button; another bar shows which
  bar the device belongs to.
- **Header** (`DeviceModeBar`): device name, "Anonym", and a menu with "Heutige Buchungen" (from `bar`), "Persönlich
  anmelden" and "Gerät entkoppeln" (with a confirmation).
- **Configuration drives** the station display (`groupMode` and `allowShowAll` of the device; "Nur Station" without
  `allowShowAll` shows a hint and no "Alle anzeigen" when no group matches), the default queue filter (Alle, Eigene
  zuerst, Nur eigene, **Meine Station**), language and theme. "Meine Station" is offered to persons as well, for their
  station choice. View settings of a device (grouping, fast "done", statistic actions) stay in this browser
  (`localStorage` `cm.deviceSettings.<deviceId>`).
- **Tier in the UI:** `read` shows no queue or booking buttons, `order` queues but does not work the queue, `bar` does
  everything of the bar view. The manage gear, the theme changer, the station choice, history, PDF export and new
  ratings in the cocktail details, tours and "Abo verwalten" are not shown on devices.
- **Live queue:** always on in device mode; `event: device` reloads the configuration, `event: revoked` re-checks the
  device and ends device mode when it is gone (toast "Dieses Gerät wurde abgemeldet", offline data cleared, back to the
  start page).
- **Kiosk comfort:** the screen stays on (`navigator.wakeLock`, device setting `keepAwake`, default on); after
  10 minutes without interaction the bar view closes dialogs and returns to the active card.
- **Offline:** the bar data cache of the service worker is allowed for devices (`GET /api/device` is cached like the
  session lookup). Unpairing and revocation clear it.
- **Pairing UI:** "Als Bar-Gerät anmelden" on the start page, `/geraet` (also `/geraet?code=…` from the QR code; a
  signed-in person is signed out after pairing), and "Dieses Gerät einrichten" on the management page.

## Security notes

- A device sees no member emails or ids, no audit log, no settings beyond the five it needs, and none of the person
  routes. Tenant isolation is tested with a device caller over every operation it may reach.
- Tokens are stored as SHA-256, pairing codes as keyed HMAC. Rotating `BETTER_AUTH_SECRET` invalidates open pairing
  codes; paired devices keep working.
- CSRF: `SameSite=Lax` plus the same-origin check of `pair` and `unpair`; the other device requests are the app's own
  JSON requests.
- The unsigned session fallback of the middleware never applies to devices; the device cookie is the only device
  credential.

## Extension points (stage D4)

- `effectiveDeviceTier` (`lib/devices/access.ts`) gets the operator: MANAGER members reach `manage`, capped by the
  device's `maxRole`, and an operator lifts `requireOperator`.
- `maxRole` (`USER`/`MANAGER`), `autoLockSeconds` (60–3600 or the bar's default) and `requireOperator` are stored and
  configurable already.
- `ClientPrincipal` and `DevicePrincipal` leave room for `operator`; `QueueActorKind` already has `profile`; the
  `Actor` of attribution and the audit columns take a profile next to the device.
- The `device` topic and the immediate stream re-check carry operator lock and PIN changes the same way.

## Tests

- Unit: `lib/devices/__tests__/` (code normalisation, generation and HMAC, device tokens, tier ordering and effective
  access, lifetime, cookie attributes and the same-origin check, schemas, client mapping and routes, the load path of
  `AuthBoundary` with and without the hint),
  `lib/queue/__tests__/view.test.ts` ("Meine Station", own entries of a device), `lib/entitlements/__tests__/snapshot.test.ts`
  (optional `devices` limit).
- Integration: `lib/__tests__/api/v1/devices.integration.test.ts` (pairing: single use, multi-use, expired, wrong
  code, uniform failures, cross-site, failures per IP, successful pairings using no allowance, the global budget at
  its boundary, plan; the device's own routes; lifetime and cap;
  revocation of requests and streams; attribution and stations; management; master key; plan rules; bars without
  devices answer as before and read no device table), the device caller in `authMatrix.integration.test.ts` (pinned
  tier list; every operation without a tier refuses without reading the cookie; lower tiers; other workspaces;
  revoked, expired and unknown devices; routes for persons) and `tenantIsolation.integration.test.ts`, and the
  device part of `entitlements.integration.test.ts` (`ENTITLEMENTS_MODE=off`).
