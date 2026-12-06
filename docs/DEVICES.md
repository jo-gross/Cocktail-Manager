# Bar devices

A bar device is a browser, usually a tablet at the bar, paired with exactly one workspace. It works the bar view without
a personal account: cards, recipes, search, the queue and bookings. A device is no member: it never counts as a seat,
never sees member data and never reaches settings. Persons always win: while someone is signed in on the tablet, the
device steps aside and returns after the sign-out.

Staff switch on a device with a profile and a PIN: the device then works with the rights of its **operator**. Staff
without an account have bar rights; members act with their own role, at most MANAGER, and MANAGER operators keep the
bar's content right on the device (see [Operators](#operators-profiles-with-pin)).

Code: `lib/devices/` (access and tiers, pairing codes, secrets, cookies, lifetime, authentication, pairing, operator
sessions, PIN entry, the hand-wired routes, client mode), `lib/profiles/` (PIN rules, failure budgets, the bar's device
defaults, archiving), the device branch in `middleware/api/authenticationMiddleware.tsx`, the management in
`lib/schemas/devices.ts`, `lib/schemas/profiles.ts`, `lib/api/controllers/devices.ts`, `lib/api/controllers/profiles.ts`
and `lib/api/v1/`, the client in `components/devices/`, `components/profiles/`, `components/layout/AuthBoundary` and
`pages/geraet.tsx`. See also [Entitlements](ENTITLEMENTS.md), [Instance API](INSTANCE-API.md) and [ENV.md](ENV.md).

## Overview for operators

| Part | What it is | Who sets it up |
| --- | --- | --- |
| [Stations](#stations) | Work areas of the bar ("Tresen", "Terrasse"); card groups belong to stations, tablets show the groups of theirs | managers: Verwaltung → Stationen, the card editor |
| Bar devices | Tablets paired once with a device code; no account, no member, no seat ([Pairing codes](#pairing-codes)) | managers: Verwaltung → Geräte |
| [Profiles](#operators-profiles-with-pin) | Staff who switch in on a device with name, colour and PIN: staff without an account (bar rights) or the profile of a member (the member's role, at most MANAGER) | managers: Verwaltung → Profile (staff); every member for themselves ("Mein Bar-Profil") |
| Live queue | Queue changes reach every open bar view within a second, with origin and "in progress by" per entry ([Live events](#live-events-and-open-streams)) | nothing to set up |
| [Order routing](#order-routing-für) | "Für" before adding to the queue: an order goes to a station, one bar device or all ("Alle") | nothing to set up; offered once the bar has stations or devices |

Stations, devices and profiles form the group "Bar-Betrieb" of the manage overview
(`/workspaces/{workspaceId}/manage/stations`, `…/devices`, `…/profiles`); managers and above see it, members with the
role USER do not. A bar device with a MANAGER operator gets only Stationen there: the devices and profiles need a
personal sign-in.

- **Self-hosted** (`ENTITLEMENTS_MODE=off`, the default): everything is available, without limits and without new
  variables. Behind a reverse proxy, check the [proxy notes](ENV.md#live-queue-behind-a-reverse-proxy) and set
  `TRUST_PROXY`, so the pairing allowance counts per client IP.
- **Hosted** (`managed`): devices need the plan feature `devices` and count against the limit `devices`
  ([Plans](#plans)). Roll out the control plane's plan catalog with devices before an app version with devices.
- **Unchanged without the feature:** a bar without stations, devices and profiles looks and answers as before; only the
  queue updates live, with polling as fallback.
- **Lost or stolen tablet:** revoke it under Verwaltung → Geräte; its next request and its open views are signed out
  at once ([Management](#management-verwaltung--geräte)). "Alle Geräte abmelden" revokes every device of the bar.
- **Putting a tablet aside:** "Gerätemodus verlassen" in the device menu shows the normal start page without
  unpairing; "Als Bar-Gerät „…“ fortfahren" there returns without a code
  ([Leaving device mode](#leaving-device-mode-gerätemodus-verlassen)).
- **Backups** contain the stations and the device defaults of the bar, never devices, codes or profiles
  ([Backups](#backups)).
- **Privacy:** recording who did what is off by default; read the note before switching it on
  ([Attribution and privacy](#attribution-and-privacy)).

## Stations

- **What:** a work area of the bar: a name (up to 60 characters, unique per bar ignoring case), an optional colour of a
  fixed palette and an order; at most 50 per bar. Managed under Verwaltung → Stationen (sessions with MANAGER, workspace
  API keys with `STATIONS_READ`/`STATIONS_UPDATE`, devices with a MANAGER operator); every member and device of the bar
  reads them. Deleting a station removes it from card groups, devices and profiles; queue entries keep no station.
- **Card groups:** in the card editor each group gets its stations (none, one or several). Cloning a card keeps them;
  the card body takes `stationIds` per group (omitted: unchanged). In card answers only groups with stations carry
  `stationIds`, so the cards of a bar without stations answer exactly as before.
- **Bar view:** a device shows the groups of its stations as configured (`groupMode`): all groups as without stations,
  "Stationen hervorheben" (its groups first and open, the others collapsed) or "Nur Station" (only its groups, with
  "Alle anzeigen" unless switched off). Persons choose stations and display per bar in their browser (`localStorage`
  `cm.stationView.<workspaceId>`); without a choice nothing changes. The order view always shows every group.
- **Queue:** an entry goes to the station chosen under "Für" (see [Order routing](#order-routing-für)); without a choice
  a device records its first station and a person their first chosen station. The filter "Meine Station" shows the
  entries of the chosen stations (on a device also those for the device).
- **Profiles:** staff profiles may have stations; a device with stations offers only profiles without stations or with
  one of its stations.

Code: `lib/stations/`, `lib/api/controllers/stations.ts`, `components/stations/`, `components/bar/`.

## Order routing ("Für")

Before "Zur Warteschlange hinzufügen" staff choose where an order goes: a station, one bar device, or "Alle". Example:
one tablet takes orders at the service counter, and they appear on the tablets of the bar.

- **Where:** the chips "Für" (radio chips, exactly one chosen; arrow keys move the choice) before the add button of the
  order view and of the add dialog ("mit Notiz"); both use `QueueTargetSelect`. The quick add buttons ("Liste" on the
  cocktail cards) send the same choice. Chips: "Alle" (no target), every station of the bar (with its colour) and
  every active device (neither revoked nor expired; the own one marked "(dieses Gerät)").
- **"Wie Karte"** (order view only, when the chosen card has groups with stations): a chip before "Alle" that sends each
  cocktail to the first station of the card group it was picked from; cocktails from groups without a station go to
  the default target. It is the default for such a card; choosing another chip overrides it for the whole order. The
  browser remembers per bar whether the order view follows the card (`localStorage`
  `cm.queueTargetFollowsCard.<workspaceId>`).
- **Where each cocktail goes:** the order summary shows a dot per cocktail, the colour of its station (or the tablet
  icon of a device, nothing for "Alle"); the dots follow the choice, so an override moves them all.
- **Only with targets:** the chips show only when the bar has stations or active devices. Otherwise nothing changes:
  no chips, and the requests carry no target.
- **Default:** the own station (the first station of a device, the first station a person chose in the bar view), else
  "Alle". The browser remembers the last choice per bar (`localStorage` `cm.queueTarget.<workspaceId>`: `none`,
  `station:<id>` or `device:<id>`); a remembered station or device that no longer exists falls back to the default.
  The targets are loaded again whenever the order view or the dialog opens.
- **Stored:** a station in `CocktailQueue.stationId`, a device in `CocktailQueue.targetDeviceId` (FK to
  `WorkspaceDevice`, `ON DELETE SET NULL`, indexed). An entry has at most one target.
- **API** (additive; older clients send what they sent before):
  - `POST queue/add`: `stationId` (nullable, `null` = no target) and `targetDeviceId` (nullable). Both set:
    `400 VALIDATION_ERROR`; ids of another bar or unknown ones: `400 INVALID_REFERENCE`; a revoked or expired target
    device: `400 TARGET_DEVICE_INACTIVE` "The target device is revoked or expired". Devices may send a target; without
    either field a device records its first station, as before, and a person or API key no target.
  - `GET queue/targets`: `{ stations: [{ id, name, color }], devices: [{ id, name }] }`, the stations in their order and
    the active devices by name; nothing else of a device (no user agent, expiry or stations). Members (API keys with
    `QUEUE_READ`), the master key and devices from `order`.
  - Queue items carry `targetDevice: { id, name }` only when set (like `stationId`), so bars without devices answer
    exactly as before. Its name is part of the queue ETag only then.
- **Filters** (`lib/queue/view.ts`; the server has no notion of "own"): "Meine Station" shows the entries for one of my
  stations or for this device. On a device, "own" ("Eigene zuerst", "Nur eigene") also includes the entries for the
  device, with or without an operator. Nothing changes for persons; the grouping by origin is unchanged.
- **Queue row:** after the origin, a calm outlined chip names the target: the station with its colour as a dot, or the
  device with the tablet icon ("Für: Tresen" as tooltip and for screen readers). Rows merge identical entries per
  target: the same cocktail and note for another target gets a row of its own, so "done" acts on an entry of that
  target.
- **Live:** adding notifies `queue`; every open stream of the bar, those of the target devices included, receives the
  new queue at once.
- **Revoked target device:** its entries keep the target and show its name; "Alle" still lists them. It is no longer
  offered as a target.

Code: `lib/queue/target.ts` (pure rules), `lib/queue/targetStore.ts` (targets and choice shared by the add buttons of a
tab), `components/queue/useQueueTarget.ts`, `components/queue/QueueTargetSelect.tsx`,
`components/queue/QueueTargetBadge.tsx`, `listQueueTargets` and `addToQueue` in `lib/api/controllers/queue.ts`.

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
| A write (not `GET`/`HEAD`) of a device from another site | `403 FORBIDDEN` "Cross-origin requests are not allowed" |
  | Tier (or role) of the device and its operator below the operation's | `403 FORBIDDEN` "The device access does not allow this operation" |
  | Plan: feature `devices` missing, `READ_ONLY`, `SUSPENDED` | `402` (see [Plans](#plans)) |

- **Inside handlers** a device acts as the synthetic user `device:<id>` (no `User` row); with the operator of a member
  profile it acts as that member (see [Operators](#operators-profiles-with-pin)). `actorUserId` stores the synthetic
  user as `null` in user columns, and `requestActor` gives the attribution for the queue, bookings and the audit log
  (see [Attribution and privacy](#attribution-and-privacy)). `ctx.device` carries the device principal (id, workspace,
  tier, name, stations, operator).
- **Routes for persons** (`withAuthentication`: the own account, workspace list and creation, joining, user settings,
  join requests) never accept devices.

## Tiers

Every API operation decides its device tier in its `RouteSpec` (`device: 'read' | 'order' | 'bar' | 'manage'`). Without
the field the operation refuses devices: an allow list, not a block list. The OpenAPI document lists the tier as
`x-device-tier` and the security scheme `DeviceCookieAuth`. Tiers are ordered: `read` < `order` < `bar` < `manage`; a
device passes the operations of its own and every lower tier. On top of the tier, the role the operation asks of
sessions must fit the device: USER without an operator, else the operator's role (the auth matrix checks that `read`,
`order` and `bar` ask for USER and `manage` for at most MANAGER).

| Who uses the device | Tier | May |
| --- | --- | --- |
| Base access `VIEW`, no operator | `read` | Cards, recipes with ingredients, glasses, garnishes and images, search, units, translations, the active guest menu's extras, announcements, the plan status, stations, the queue and its live events |
| Base access `ORDER`, no operator | `order` | additionally queue cocktails, for a station or device of the bar ([Order routing](#order-routing-für)) |
| Base access `BAR` (default), no operator | `bar` | additionally "in progress", done and reject, booking, "heute aus", and the device's own bookings of the bar day |
| `requireOperator` set, no operator | `read` | Read-only, except with base access `LOCKED` |
| Base access `LOCKED`, no operator | `locked` | Profile picker and PIN sign-in only; no workspace API access |
| Operator: staff without an account, or a member with the role USER | `bar` | whatever the base access |
| Operator: a member with the role MANAGER or above, capped by the device's `maxRole` | `manage` | additionally the content of the bar like a MANAGER (below) |

ADMIN and OWNER never take effect on a device: operations that need them (deleting content, units, preparation
actions, settings) have no tier.

### Every operation with a device tier

Paths relative to `/api/v1/workspaces/{workspaceId}`. Every other operation of the v1 document has no tier and refuses
devices. The integration test `authMatrix.integration.test.ts` pins this list, so a change needs a deliberate update.

| Operation | Tier |
| --- | --- |
| `GET announcements` | `read` |
| `GET cards`, `GET cards/{cardId}` | `read` |
| `GET cocktails`, `GET cocktails/{cocktailId}`, `GET cocktails/{cocktailId}/image`, `GET cocktails/{cocktailId}/ratings` | `read` |
| `GET entitlement` | `read` |
| `GET events` (live stream) | `read` |
| `GET garnishes`, `GET garnishes/{garnishId}`, `GET garnishes/{garnishId}/image` | `read` |
| `GET glasses`, `GET glasses/{glassId}`, `GET glasses/{glassId}/image` | `read` |
| `GET guest-menus/active/extras` | `read` |
| `GET ingredients`, `GET ingredients/{ingredientId}`, `GET ingredients/{ingredientId}/image` | `read` |
| `GET queue` | `read` |
| `GET stations` | `read` |
| `GET translations` | `read` |
| `GET units`, `GET units/conversions` | `read` |
| `POST queue/add`, `GET queue/targets` | `order` |
| `PUT queue/{queueItemId}` ("in progress"), `POST queue/remove` (reject) | `bar` |
| `POST statistics/cocktails/add` (done, booking), `GET statistics/own-bookings` | `bar` |
| `PUT cocktails/{cocktailId}/availability` ("heute aus") | `bar` |

The `manage` tier covers the content operations below. A device can never grant a role above MANAGER.

| Area | Operations (`manage`) |
| --- | --- |
| Cocktails | `POST cocktails`, `PUT cocktails/{cocktailId}`, `PUT …/archive`, `PUT …/unarchive`, `POST …/clone`, `GET cocktails/check`, `GET cocktails/{cocktailId}/guest-info` |
| Ingredients | `POST ingredients`, `PUT ingredients/{ingredientId}`, `POST …/clone`, `GET …/references`, `GET ingredients/check` |
| Glasses | `POST glasses`, `PUT glasses/{glassId}`, `POST …/clone`, `GET …/references`, `GET glasses/check` |
| Garnishes | `POST garnishes`, `PUT garnishes/{garnishId}`, `POST …/clone`, `GET garnishes/check` |
| Allergens and alcohol | `GET guest-info/overview`, `PUT guest-info/bulk` |
| Ice, preparation actions | `GET ice`, `POST ice`, `GET ice/{iceId}`, `PUT ice/{iceId}`, `GET actions` (writing actions needs ADMIN) |
| Tags | `GET tags`, `GET/POST/PUT tags/categories`, `PUT/DELETE tags/categories/{categoryId}`, `POST tags/categories/defaults`, `GET/PUT tags/definitions` |
| Translations of the content | `GET translations/content`, `PUT translations/content` (the entity forms save them) |
| Cards (with the stations of their groups) | `POST cards`, `PUT cards/{cardId}`, `PUT …/archive`, `PUT …/unarchive`, `POST …/clone` |
| Stations | `POST stations`, `PATCH stations/{stationId}`, `DELETE stations/{stationId}` |
| Calculations | `GET/POST calculations`, `GET/PUT calculations/{calculationId}`, `GET/POST calculations/groups`, `PUT/DELETE calculations/groups/{groupId}`, `POST calculations/groups/assign` |
| Guest menus (with publishing) | `GET/POST guest-menus`, `GET/PATCH/DELETE guest-menus/{menuId}`, `PUT …/draft`, `POST …/duplicate`, `GET …/preview`, `POST …/preview-token/regenerate`, `POST …/publish`, `POST …/unpublish`, `GET …/qr.svg`, `PUT guest-menus/reorder`, `GET/POST guest-menus/templates`, `GET/PUT/DELETE guest-menus/templates/{templateId}`, `GET guest-menus/templates/built-in` |
| Monitor content (not its key) | `GET/PUT admin/signage`, `POST/PATCH admin/signage/slides`, `DELETE admin/signage/slides/{slideId}`, `PATCH admin/signage/slides/{slideId}/guest-menu`, `GET admin/signage/slides/{slideId}/image`, `POST admin/signage/slides/guest-menu` |
| Bookings | `DELETE statistics/cocktails/{cocktailStatisticId}`, `DELETE statistics/logs/{cocktailStatisticId}` (the same deletion under two paths; "Heutige Buchungen" on the device uses `statistics/logs`, like the booking logs) |

Deliberately without a tier (a personal sign-in is needed), among others:

- `GET /api/v1/workspaces/{workspaceId}` (it lists the members) and `GET settings`: a device reads the settings it
  needs (time zone, bar-day start, currency, prices, content languages) from `GET /api/device`.
- Every settings page and setting, members, join requests and codes, API keys, devices and pairing codes, profiles,
  audit logs.
- Statistics (lists, logs, advanced, saved sets): no evaluations of persons on a device.
- Deleting content (ADMIN): cocktails, ingredients, glasses, garnishes, ice, calculations, cards. Units, conversions and
  writing preparation actions (ADMIN).
- Exports and imports (JSON, PDF, print HTML, table tents), backups, templates (applying start content), the signage
  key, the portal handoff, onboarding.
- Ratings: `POST cocktails/{cocktailId}/ratings` (new ratings) and deleting them.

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
  answer of `POST devices/pairing-codes` (`Cache-Control: no-store`) with the pairing link `/geraet#code=XXXX-XXXX` and its
  QR code (SVG, rendered on the server). The link uses the origin of the manager's browser (`Origin`), else the public URL
  of the app.
- **The code stays out of logs and caches:** it sits in the fragment of the link, which the browser never sends, so it
  appears in no request line, `Referer` or proxy log. `/geraet` reads it from `location.hash` (and, for QR codes printed
  before, from `?code=`), fills the field and removes it from the address bar and the history entry at once
  (`history.replaceState`). `/geraet` is answered with `Referrer-Policy: no-referrer` and `Cache-Control: no-store`, and
  the service worker never caches it (`network-only`).
- **Validity:** one code pairs one device and is valid for up to 15 minutes. Previously issued multi-use codes
  can no longer be redeemed; devices already paired with them stay paired.
- **Template:** a code carries the configuration of its devices (name, stations, base access, `requireOperator`,
  `maxRole`, group display, `allowShowAll`, queue filter, `autoLockSeconds`, language, theme, `keepAwake`). Stations
  deleted after the code was created are left out at pairing.
- **Limits:** at most 50 open codes per workspace (`409 PAIRING_CODE_LIMIT_REACHED`). Codes stay stored after use,
  expiry or revocation for the audit trail.
- **"Neu koppeln"** (`POST devices/{deviceId}/pairing-code`, active and expired devices): a single-use code for 15
  minutes bound to the device (`deviceId`). The browser that enters it takes over the device: name, stations and
  configuration stay, it gets a new token, the PIN lock of the device is lifted and its operator sessions end. The
  previous browser keeps working until then; afterwards its requests are refused and its open streams end at once
  (streams are bound to the token they were opened with). An active device keeps its slot; an expired device needs
  a free slot in the plan to reactivate. A new code for the device revokes its older open ones; a code of a device that was revoked
  meanwhile fails like an unknown code. The browser that already holds the device can use it without losing it.

### `POST /api/device/pair`

Public and hand-wired (not in the OpenAPI document). Body `{ code }`.

1. **Same origin only:** `Sec-Fetch-Site` other than `same-origin`, or an `Origin` of another host, answers
   `403 FORBIDDEN` before anything is counted.
2. **Failed attempts per client** (its IP, see `TRUST_PROXY`; IPv6 addresses count by their /64, which one
   connection usually gets as a whole): 20 within 10 minutes (refilled over that time); then `429 TOO_MANY_ATTEMPTS`
   with `Retry-After`, valid codes included. Only failures count: every attempt takes an allowance before it runs and
   gets it back unless it failed, so a venue pairs any number of tablets from one network with a code for several
   devices. A client has at most one attempt in flight; a parallel one answers `429` (`Retry-After: 1`) without being
   counted, so a burst of parallel requests cannot pass the allowance. Behind a reverse proxy without `TRUST_PROXY`,
   every request seems to come from the proxy, so all clients share one allowance.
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
- **A few clients cannot block pairing for every bar.** Each client adds at most 20 failures in 10 minutes, also with
  a burst of parallel requests (one attempt in flight, the allowance taken before it), so using up the instance budget
  takes at least 50 IPv4 addresses or IPv6 /64 networks at once, and successful pairings never use an allowance.
- **Fallback while the budget is used up:** "Dieses Gerät einrichten" (Verwaltung → Geräte, see above: a MANAGER
  signs in personally on the tablet) uses no budget and keeps working. The pairing page says so in its 429 message: "Zu viele
  Versuche. Bitte gleich noch einmal versuchen oder persönlich anmelden und das Gerät direkt einrichten."

## The device's own routes

Hand-wired, outside the OpenAPI document, `Cache-Control: no-store`; they never read the personal session.

- **`GET /api/device`:** `{ data: DeviceSession | null }`. `null` without a device; an unknown, revoked or expired cookie
  is also cleared (and the operator cookie with it). The session holds:
  - `device`: id, name, effective `access` (with the operator), `baseAccess`, `requireOperator`, `stationIds` (in order),
    `groupMode`, `allowShowAll`, `queueFilter`, `language`, `theme`, `keepAwake`, `expiresAt`;
  - `workspace`: id, name, `setupCompletedAt`, `publicSlug` and only the settings `timezone`, `statisticDayStartTime`,
    `currency`, `usePrices`, `contentLocales`;
  - `stations` of the bar (id, name, colour, order, number of groups);
  - `plan`: `{ status, devicesIncluded }` (always `ACTIVE`/`true` with `ENTITLEMENTS_MODE=off`, without a query);
  - `operator`: the signed-in profile (`profileId`, `name`, `color`, `role` USER or MANAGER, `attributed`,
    `autoLockSeconds`, `lockInSeconds`) or `null`; `profilesAvailable`: whether the picker has profiles to offer.

  Never members, emails or user ids. Reading it is no activity of the operator, and an operator session that is over
  ends here (its cookie is cleared).
- **`POST /api/device/unpair`** (same origin only): only an operator with the role MANAGER unpairs the device (else
  `403 OPERATOR_REQUIRED`, the device stays paired; a person signed in on the tablet revokes it under Verwaltung →
  Geräte). The device is revoked (audit entry with the member, the device and, while attributed, the profile; reason
  `unpaired`), its operator session and streams end and both cookies are cleared: `{ unpaired: true }`, or `false`
  without an active device. Anyone on the device may instead leave device mode without unpairing
  ([Leaving device mode](#leaving-device-mode-gerätemodus-verlassen)); that needs no route of its own.
- The operator routes `/api/device/profiles` and `/api/device/operator` are described under
  [Operators](#operators-profiles-with-pin).

## Management (Verwaltung → Geräte)

The page `/workspaces/{workspaceId}/manage/devices` (group "Bar-Betrieb" of the manage overview) holds the device list,
the [device defaults of the bar](#device-defaults-of-the-bar) and the open codes; a bar device never opens it, also not
with a MANAGER operator. The API: sessions with role MANAGER and above; workspace API keys with `DEVICES_READ` (lists)
or `DEVICES_UPDATE` (changes); `pair-browser` only for sessions. Paths relative to `/api/v1/workspaces/{workspaceId}`:

| Operation | Purpose |
| --- | --- |
| `GET devices?status=all\|active` | Devices, active ones first, then by name; revoked and expired ones stay listed |
| `PATCH devices/{deviceId}` | Rename or configure; omitted fields keep their value; `409 DEVICE_REVOKED` for revoked devices |
| `DELETE devices/{deviceId}` | Revoke at once; `{ count }` is 0 when it was revoked already |
| `POST devices/{deviceId}/unlock` | "PIN-Sperre aufheben": lift the PIN lock of the device and reset its count of wrong PINs (see [PIN](#pin)); `409 DEVICE_REVOKED` for revoked devices |
| `POST devices/revoke-all` | "Alle Geräte abmelden": every device that is not revoked yet |
| `GET devices/pairing-codes` | Open codes (neither revoked, expired nor used up), without the code itself |
| `POST devices/pairing-codes` | Create a code (see above) |
| `DELETE devices/pairing-codes/{codeId}` | Revoke an open code; devices paired with it stay |
| `POST devices/pair-browser` | Pair the calling browser |

- **Revocation is soft** (`revokedAt`): the device stays listed, and its queue entries, bookings and audit entries keep
  their origin. It takes effect on the next request and at once on open streams; its operator session ends with it.
- **Configuration** includes the highest role of operators (`maxRole`: USER or MANAGER, default MANAGER) and the
  inactivity lock of operators (`autoLockSeconds`, 60–3600, or the bar's default).
- Station ids of a body must belong to the workspace (`400 INVALID_REFERENCE`); the first station is the default target
  of the queue entries of the device ([Order routing](#order-routing-für)).
- **Audit and notification:** every change writes an entry to the audit log of the bar (`WorkspaceDevice` or
  `DevicePairingCode`; revocations as `UPDATE` with `reason`: `revoked`, `revoked all`, `unpaired`, `paired again`;
  lifted PIN locks with `reason: pin unlocked`) and notifies the device in its transaction (`device` topic; a lifted PIN
  lock the `operator` topic, so the picker offers PIN entry again at once). Changing or deleting a station notifies
  every device of the bar.
- The device list shows name, status, access, stations, last use, browser, when the access ends (see
  [Lifetime](#lifetime)), who paired it and when, and while PIN entry is locked "PIN-Eingabe gesperrt bis 21:43" with
  the action "PIN-Sperre aufheben" (`pinLockedUntil`). It never contains the token hash or emails. Revoked and expired
  devices are listed after ticking "Widerrufene und abgelaufene anzeigen".

## Live events and open streams

`GET events` accepts devices (`read`). Per app process, a person or a device holds at most 5 streams per workspace and
20 across all workspaces (`EVENT_STREAMS_PER_PRINCIPAL`), else `429 TOO_MANY_STREAMS`; the process holds at most 2000
(`EVENT_STREAMS_MAX`), else `503 STREAM_CAPACITY_REACHED`. Both answers carry `Retry-After: 60`, and the bar view polls
meanwhile (see [ENV.md](ENV.md#live-queue-behind-a-reverse-proxy)). Every stream is re-checked every 60 seconds: a
person's ends when the session it was opened with is signed out or revoked (`SESSION_REVOKED`, also by the instance
API's "revoke sessions") or expired (`SESSION_EXPIRED`), when the membership ends (`ACCESS_REVOKED`) or the bar is
suspended (`WORKSPACE_SUSPENDED`; `READ_ONLY` keeps reads and the stream). A device's stream receives members only under
an opaque key (see [Security notes](#security-notes)). A
`device` notification (`{ workspaceId, topic: 'device', deviceId }`, `deviceId: null` for every device of the bar)
makes the open streams of that device check their access at once instead of within the regular 60 seconds:

| Result | Event |
| --- | --- |
| Revoked (or unpaired, or paired again elsewhere) | `event: revoked`, `{ reason: 'DEVICE_REVOKED' }`, stream ends |
| Expired | `{ reason: 'DEVICE_EXPIRED' }`, stream ends |
| Plan refuses (feature missing, `SUSPENDED`) | `{ reason: '<error code>' }`, e.g. `WORKSPACE_SUSPENDED`, stream ends |
| Still allowed (configuration changed) | `event: device`, `{ deviceId }`: the client reloads `GET /api/device` |

An `operator` notification (`{ workspaceId, topic: 'operator', deviceId }`, `deviceId: null` for every device of the
bar) sends `event: operator` (`{ deviceId }`) to the streams of the device without ending them: the client reloads
`GET /api/device`, so every tab follows a new operator or returns to the profile picker. Persons' streams are not
affected. Notifications use `pg_notify` on commit, so other app instances react as well.

## Operators (profiles with PIN)

A **profile** is a person who signs in on the bar's devices: staff without an account (bar rights only, no member, no
seat) or the profile of a member. A profile whose PIN was entered on a device is the device's **operator** until the
session ends.

### Profiles

- **Staff** (Verwaltung → Profile, sessions with MANAGER, API keys with `PROFILES_READ`/`PROFILES_UPDATE`): name
  (1–40 characters), colour of the station palette, PIN and optional stations. Managers edit, archive, restore, reset the
  PIN (they type a new one and never see PINs) and unlock. At most 200 profiles per bar are not archived
  (`409 PROFILE_LIMIT_REACHED`).
- **Members** keep their own profile under "Mein Bar-Profil" (`GET/PUT/DELETE profiles/me`, personal sessions only, any
  role): name, colour and PIN; one per member and bar. Managers see it read-only with its member and may only unlock it
  (`409 PROFILE_MANAGED_BY_MEMBER`). A member who leaves or is removed takes the profile along (archived in the same
  transaction); a member removed elsewhere (e.g. the account deleted) is noticed by the next request of the operator or
  the next PIN entry, which ends the session and archives the profile. A member profile never turns into one without an
  account (`isMemberProfile`).
- **Stations:** devices with stations show only profiles without stations or with a station of the device; devices
  without stations show every profile. PIN entry follows the same rule.
- **Audit:** creating, changing, archiving, PIN resets, locks and unlocks (`WorkspaceProfile`); never a PIN or its hash.

### PIN

- Digits only, from the bar's `minPinLength` (4–8, default 4) up to 8 (`400 PIN_TOO_SHORT`). A longer minimum applies to
  new and changed PINs; existing shorter PINs keep working until they change.
- **Members with MANAGER or above need at least 6 digits** for their own profile: on a device it reaches the bar's
  content. "Mein Bar-Profil" says so and asks for 6 digits (`minPinLength` of `GET profiles/me` is the member's).
  Staff and USER members keep the bar's minimum. The length of a PIN is noted when it is set (`pinLength`, never the
  PIN); a MANAGER member whose PIN is shorter, or was set before its length was noted, is refused on the device before
  the PIN is checked: `403 PIN_UPDATE_REQUIRED` with `issues.minPinLength: 6` (nothing counts, and the answer is the
  same for a right and a wrong PIN). The picker asks to sign in personally and set a new PIN under "Mein Bar-Profil",
  which shows the same hint. The role is read at each sign-in, so a member promoted after setting a 4-digit PIN is
  caught at their next one.
- bcrypt with cost 10 (like the guest menu PIN), never logged or returned. `pinVersion` rises with every change or reset,
  which ends every session of the profile and lifts its locks (count, escalation and hard lock).
- **Failure budgets in the database** (not per IP: the tablets of a bar share one address), checked and counted in one
  transaction per attempt under a per-device advisory lock and then one per profile (always in that order), so
  parallel attempts on one device or on several cannot overshoot:
  - per profile: every 5th wrong PIN locks it for longer, for 5, then 15, then 60, then 240 minutes (the escalation
    lasts until a correct PIN); the 15th wrong PIN since the last success or a manager's unlock locks it **until a
    manager unlocks it** (`pinHardLockedAt`): time no longer lifts it, only "Entsperren" (Verwaltung → Profile), a
    manager's PIN reset (staff) or a new own PIN of the member ("Mein Bar-Profil"). The picker shows such a profile as
    "Gesperrt – ein Manager muss entsperren" without a countdown; the answer is `429 PROFILE_LOCKED` without
    `Retry-After`, with `issues: { retryAfterSeconds: null, hardLocked: true }`. A success resets the count and the
    escalation, a manager's unlock the count only;
  - per device: 20 wrong PINs within 10 minutes (from the first failure of the window) lock PIN entry on the whole device
    for 10 minutes; successes do not reset it, so a known PIN buys no further guesses. A guest typing wrong PINs must not
    lock the staff out during service: a manager lifts the lock under Verwaltung → Geräte ("PIN-Sperre aufheben",
    `POST devices/{deviceId}/unlock`, under the same per-device lock as the attempts).
  - While locked, attempts are refused before the PIN is checked and count no further. Every lock is audited.
- **One answer for every failure:** a wrong PIN, an unknown, archived or foreign profile, one of another station, a
  removed member: `400 PIN_INVALID` "The PIN is wrong" (the PIN is compared against a random hash then, so the timing
  tells nothing). Only locks are told: `429 PROFILE_LOCKED` or `429 DEVICE_PIN_LOCKED` with `Retry-After` and
  `issues.retryAfterSeconds` (a hard lock without both, see above).

#### Why these PIN limits

- **A profile gives at most 15 guesses until a manager looks at it.** 5 wrong PINs lock it for 5 minutes, 5 more for
  15, the 15th for good. Simulated on one tablet (one guess every 2 seconds, always the next unlocked profile, device
  locks waited out; `pinGuessing.integration.test.ts`), 30 and 90 days give the same result: 15 guesses per profile,
  then every profile stays locked. For uniformly chosen PINs that is a chance of 0.15 % to find a 4-digit PIN of one
  profile and 1.49 % to find one of 10 profiles; for the 6-digit PIN of a MANAGER 0.0015 % and 0.015 %. Before the hard
  lock, one tablet compared about 130 guesses per profile and day (10 profiles: 11.8 % per day for 4 digits).
- **An unlock does not reset the escalation.** If a manager unlocks a profile every day without asking why, each day
  adds 15 guesses (the timed locks then last 60 and 240 minutes): 450 in 30 days, 1350 in 90, i.e. 4.5 % and 13.5 %
  for one 4-digit PIN and 0.045 % and 0.135 % for a 6-digit one. The hard locks are in the audit log and the profiles
  page, so repeated unlocks stand out.
- **Real PINs are not uniform** (1234, birthdays): the numbers are a lower bound. A MANAGER, whose profile reaches the
  bar's content, therefore needs 6 digits; staff profiles stay at the bar view with bar rights.
- **Parallel tablets do not add guesses.** The profile's count is taken under its own lock, so 5 tablets guessing at
  once still compare 5 PINs before the first lock.

### Operator sessions

Hand-wired routes, outside the OpenAPI document, `Cache-Control: no-store`, never reading the personal session; writes
are same-origin only:

| Route | Purpose |
| --- | --- |
| `GET /api/device/profiles` | The picker: profiles of the device (name, colour, `lockedForSeconds`, `hardLocked`) and `deviceLockedForSeconds` |
| `POST /api/device/operator` `{ profileId, pin }` | PIN entry (above); signs the profile in, ends the previous operator of the device (`SWITCH`) and sets `cm-operator`; answers like `GET /api/device`. Stays possible while the bar is `READ_ONLY` |
| `DELETE /api/device/operator` | "Sperren": ends the session (`LOCK`) and clears the cookie |
| `POST /api/device/operator/activity` | The client reports interaction; answers the operator with `lockInSeconds`, or `null` |

- **Cookie `cm-operator`:** a 256-bit token, httpOnly, `SameSite=Lax`, path `/`, `Secure` on https, `Max-Age` 12 hours;
  the database keeps its SHA-256 (`DeviceOperatorSession.tokenHash`). It counts only together with the `cm-device` cookie
  of the device it was issued to.
- **End conditions,** checked on every device request (`lib/devices/operatorRules.ts`): no activity for the device's
  `autoLockSeconds`, else the bar's `deviceAutoLockSeconds` (60–3600, default 300) (`TIMEOUT`); 12 hours after the PIN
  (`MAX_AGE`); the profile archived (`REVOKED`); `pinVersion` changed (`PIN_CHANGED`); the member gone
  (`MEMBER_REMOVED`); the device revoked or expired (the device itself is refused, its session ends with the
  revocation). A request whose operator is over runs as the device alone: its answer clears the cookie and carries
  `X-CM-Operator: ended`, and the client reloads the device. The cookie stays when the device already has another
  active operator: that request left the browser before the cookie of the new operator arrived (the `operator` event
  of a switch reaches the tablet before the answer of the sign-in), and clearing it would delete the new one. Every answer made for an active operator (v1 requests,
  `GET /api/device`, the sign-in) carries `X-CM-Operator: active`, so the service worker never stores it
  ([Client](#client-device-mode), "Offline").
- **Activity:** writes of the operator and the client's activity signal (touch, keys, scrolling, at most every 30 seconds)
  move `lastActivityAt`, which is written at most every 30 seconds. Reads, the event stream and `GET /api/device` are no
  activity, so an open bar view locks.
- **Effective role:** staff USER; a member their live role (`WorkspaceUser`), capped by the device's `maxRole` and never
  above MANAGER. Requests of a member operator act as the member; the request principal carries
  `operator: { profileId, linkedUserId, role, … }`.
- **Live:** every change of an operator (sign-in, lock, a timeout noticed by a request, PIN reset, archiving, member
  removed or role changed), of the profiles a device offers, of the bar's device defaults and a lifted PIN lock notify
  the `operator` topic of `cm_events`; the streams of the device send `event: operator`, so every tab reloads the
  device and returns to the picker at once. The stream is also open on pages without the live queue while an operator
  is signed in or the picker shows. Tabs of the same browser also signal each other through `localStorage`
  (`cm.operatorChanged`), also when the stream is not available.
- **What is kept of a session** (see [Attribution and privacy](#attribution-and-privacy)): without attribution a session
  is deleted as soon as it ends, so only active sessions exist; with attribution ended sessions keep their time and
  reason (`endReason`) and are deleted 90 days after they started. The retention sweep (`lib/devices/operatorRetention.ts`)
  runs at most once a minute per process: 30 seconds after the app starts, after a sign-in and from the 60-second
  re-check of every open event stream, so also while nobody signs in. An instance without operator sessions and last
  sign-ins costs it one query. For bars without attribution it also removes what is left over: sessions ended before the
  switch, sessions over without a request that noticed it (12 hours after the PIN, or longer without activity than the
  lock time of their device: its own `autoLockSeconds`, else the bar's), and last sign-ins written by a sign-in that
  raced the switch.

### Device defaults of the bar

`WorkspaceSetting` keys, validated like the other settings, part of backups, changed by sessions with ADMIN (like the
settings pages; workspace API keys with `WORKSPACE_UPDATE` and the master key may as well), shown to managers. They are
a section of the devices page (Verwaltung → Geräte), not a settings page. When one
of them changes (`PUT settings` or a backup import), the same transaction notifies every device of the bar (`operator`
topic), so the tablets apply the new attribution, lock time and "own" queue entries at once; switching the attribution
off deletes the bar's ended operator sessions and clears the last sign-ins of its profiles. Every end of an operator
session and every change of the defaults take the advisory lock `operator-sessions` of the bar before they read the
setting or delete, so a session ending while the attribution is switched off is deleted as well (taken after the rows a
transaction changes before, so the order is fixed).

| Key | Values | Default |
| --- | --- | --- |
| `deviceAutoLockSeconds` | 60–3600 | 300 |
| `minPinLength` | 4–8 | 4 |
| `attributeProfiles` | `true`, `false` | `false` |

### On the device

- **Profile picker** (`ProfilePicker`, full screen, large tiles): opens when the operator ends (lock, timeout,
  revocation, another tab) and on load of a device with `requireOperator`; "Anonym weiter" (or "Nur ansehen" with
  `requireOperator`) closes it. With base access `LOCKED`, only the picker is available until PIN sign-in. The picker
  shows the bar's logo when set; Cocktail-Manager attribution follows the same branding rule as guest menus. The PIN pad
  (`PinPad`) has big digits, shows dots only, and counts down the lock of a
  profile or of the device.
- **Auto-lock** (`useOperatorAutoLock`): a warning 30 seconds before ("Sperrt in 0:25 wegen Inaktivität", any touch keeps
  working); at the end the client asks the server, which ends the session, and the picker opens.
- **Operator switches** remount the page, so nothing of the previous operator stays in it; role checks follow the new
  operator. View settings, language and theme stay per device; tours stay off on devices.

## Attribution and privacy

Who made a drink is a monitoring of the performance and conduct of employees. In Germany that touches the GDPR (data
minimisation, purpose limitation, informing the staff) and, where there is a works council, its right of
co-determination (§ 87 (1) no. 6 BetrVG). The bar therefore decides with the setting **"Personen zuordnen"**
(`attributeProfiles`, Verwaltung → Geräte → Gerätestandards der Bar, ADMIN), off by default. The devices page says so
next to the switch.

> **Note for operators (not legal advice):** before you turn the attribution on, inform your staff what is stored and
> why, and involve the works council if there is one. With the attribution off, the bar does not record who did what: a
> sign-in on a device is deleted as soon as it ends. With it on, who was signed in on which device and when is kept for
> 90 days (as a history it is not shown anywhere in the app). Switching it off deletes those sign-ins and the profiles'
> "Zuletzt angemeldet"; bookings and history entries already stored keep their profile.
>
> Two things the setting does not cover:
>
> - **It governs profiles only.** People who sign in personally (on the tablet or their own phone) are always
>   attributed, as before devices existed: their queue entries (`createdByUserId`), "in progress by"
>   (`inProgressByUserId`) and bookings (`userId`) name them, whatever the setting.
> - **PIN locks and their unlocking are always kept** in the audit log, with the profile, the device and the time; an
>   unlock also names the manager. They are security records, and they tell who tried to sign in, or was locked, and
>   when. Content changes of members stay in the audit log as well, as accountability records.

| Stored for writes on a device | Attribution off (default) | Attribution on |
| --- | --- | --- |
| Queue: origin and "in progress by" | the device | the device and the profile (and the member of a member profile); the entry shows the profile's name and colour |
| Bookings (`CocktailStatisticItem`) | the device; `userId` stays `null`, also for member profiles | the device, the profile and `userId` = the member of a member profile (`null` for staff) |
| "Heute aus" (audit entry) | the device | the device, the profile and the member |
| Content changes (`manage`, audit entries) | the device and the **member** (content changes stay accountable) | additionally the profile |
| Deleting a booking ("Heutige Buchungen", MANAGER operators; audit entry `CocktailStatisticItem`, `DELETE`) | the device and the member | additionally the profile |
| Operator sessions (who was signed in where and when) | only while active: deleted when they end | ended ones kept with time and reason for 90 days |
| Last sign-in of a profile (`lastUsedAt`, "Zuletzt angemeldet" on the profiles page) | not written, not shown; switching off clears it | written with every PIN sign-in |

- **Queue:** origins of the kind `device` (`createdByDeviceId`, `inProgressByDeviceId`, name of the device, colour from
  its id) or, while attributed, `profile` (`createdByProfileId`, `inProgressByProfileId`, name and colour of the
  profile). An entry goes to the station or device of the body ("Für", see [Order routing](#order-routing-für)); without
  one a device's entries get its first station. `stationId` and `targetDevice` appear in the DTO only when set. "Own"
  entries of a device are those of its operator while attributed, else those the device queued or makes, and in both
  cases those queued for the device. Entries of unknown origin (from before the upgrade, or added with the master key)
  show no badge; only the grouping by origin lists them, under "Unbekannt".
- **Deleting bookings:** every deletion is audited: `deleteCocktailStatistic` writes a `CocktailStatisticItem` `DELETE`
  entry with the deleted row in the same transaction. Persons and API keys (their creator) are named as `user`, the
  master key as none; on a device the entry names the member, the device and, while attributed, the profile. Before
  this, only deletions on a device were audited. The app shows these entries nowhere yet; they are in
  `GET audit-logs?entityType=CocktailStatisticItem`.
- **Bookings:** `deviceId` on the statistic row; the DTO carries `device: { id, name }` only for bookings of a device and
  `profile: { id, name }` only for attributed bookings. "Buchungs-Logs" shows the profile (with its device), the device
  or the person. The logs search also matches device and profile names. Device mode shows no evaluations of persons.
- **Audit log:** `deviceId` and `profileId` columns; the DTO carries `device` and `profile` only when set. Content
  changes of an operator run as the member (`user.id` = `linkedUserId`), so `userId` names the member and foreign keys to
  the user (calculations' `updatedByUserId`) work; the device and, while attributed, the profile are added to every
  audit entry written during the request (`lib/devices/auditAttribution.ts`, a request context).
- **Names** of devices and profiles are loaded with one query each, and only when rows reference them (a Prisma
  `include` would query their tables on every read, also in bars without devices). The queue ETag includes them only
  when present. Revoked devices and archived profiles keep their names in the history.

## Plans

| `ENTITLEMENTS_MODE` | Devices |
| --- | --- |
| `off` (self-hosted) | always available, no limit, no extra queries |
| `managed` | feature `devices` and limit `devices` (see below) |

- **Feature `devices`:** needed to create codes, to pair and for every request of a device (`402 PLAN_FEATURE_MISSING`,
  like workspace API keys and `api`). Devices stay paired; `GET /api/device` reports `devicesIncluded: false`, and the
  device shows "Für dieses Gerät ist ein Bar-Tarif nötig" until the feature is back. On a managed instance without
  an applicable plan, devices remain disabled until a plan arrives.
- **Limit `devices`:** counts devices that are neither revoked nor expired; checked when creating a code (+1) and when
  pairing (under the guard lock). A snapshot without `limits.devices` (older control planes) means unlimited, like the
  control plane's resolver. An explicitly invalid device limit allows no new slots. Over the limit after a
  downgrade, existing devices keep working as long as the feature is still included.
- **Status:** `READ_ONLY` and `SUSPENDED` apply to devices like to persons (the status view `GET entitlement` stays
  open). Neither status allows redeeming existing pairing codes. The device shows the suspended state ("Bar gesperrt", from
  its device session) and stays paired. When the plan of the app shell learns of the suspension first (a refused read),
  the device reloads its session instead of showing the members' status view with export and leave.
- **Plan card:** "x von y Geräten" in managed mode; the management page shows the usage next to the list.
- **Instance API:** `usage.devices` (see [Instance API](INSTANCE-API.md#usage-counts)).

## Backups

A workspace backup (Einstellungen → Daten, `admin/backups/export`) contains:

- **the stations** and the stations of every card group (`barStations`, `cocktailCardGroupStations`; both optional, so
  older backups import as before). On import a station of the same name (ignoring case) is reused, the others are added
  after the bar's stations, and the groups get the stations of the backup.
- **the device defaults of the bar** (`deviceAutoLockSeconds`, `minPinLength`, `attributeProfiles`), as settings.

It never contains devices, device codes, profiles, PINs, operator sessions or failure budgets: a restored bar pairs its
tablets again and its staff set up their profiles again. Queue entries, bookings and the audit log are not part of a
backup either, so their device and profile references never leave the instance.

## Client (device mode)

- **Principal:** `UserContext` knows who uses the browser: a person, or a device (`principal`, `device`). Without a
  session `AuthBoundary` asks `GET /api/device` once (and again after a sign-out). A failing `/api/users` never signs
  a device out. A refused request (401) in device mode re-checks the device (at most every 5 seconds).
- **Load path** (`lib/devices/deviceHint.ts`): a non-secret hint in `localStorage` (`cm.deviceHint`) marks a browser as
  a device. It is set whenever `GET /api/device` returns a device and cleared whenever device mode ends (unpaired,
  revoked, expired, or a check answering `null`); the server decides access in any case. A paused device keeps it
  ([Leaving device mode](#leaving-device-mode-gerätemodus-verlassen)).
  - **Without the hint** (every browser that was never paired) workspace pages load exactly as before devices
    existed: the workspace request starts at once, in parallel with the session lookup, and nothing waits for
    `GET /api/device`. On bad Wi-Fi the service worker therefore falls back to the offline copy as quickly as before.
  - **With the hint** workspace pages wait for the session and, without one, for the device check, so a device never
    sees a page it may not open.
  - **A device without its hint** (e.g. cleared storage, or Safari removing the site data of a site not visited for
    7 days) loads like a person's browser; its workspace request is refused (401), which asks `GET /api/device` before
    leaving the page. The device is found, device mode starts, the hint is set again and the error alerts of the refused
    requests that still wait for their grace period are dropped (`alertService.discardPendingErrors`); only a browser
    that is no device either goes to the start page with the usual message.
  - **Device mode ending** (revoked, expired, unpaired) or paused: `DeviceBoundary` keeps covering the page until the
    start page shows, so the page never loads its bar as nobody.
- **`proxy.ts`** lets `/workspaces/*` pass with the device cookie.
- **Routes** (`DeviceBoundary`, `deviceRouteDecision`): the bar view of its own bar (cards, order view, search,
  cocktail details), `/geraet`, `/signage` and the error pages; with a MANAGER operator also the content pages
  (`OPERATOR_MANAGE_ROUTES`, matched exactly: the manage overview, cocktails, ingredients, garnishes, glasses,
  allergens, tags, cards, stations, guest menus, monitor and calculations). `/` leads to the bar view unless the person
  wants to sign in (`/?login`). Everything else (settings, also the translation center, devices, profiles, members,
  statistics, logs, help) shows "Bitte persönlich anmelden" with a sign-in button; another bar shows which bar the
  device belongs to. The manage overview offers only those pages: of "Bar-Betrieb" only Stationen. On the content pages
  exports, imports, histories, start content, rating removal, the signage key and the monitor link are not offered, and
  the pages take the bar's settings from the device (`GET /api/device`) instead of `GET settings`; role checks of the
  pages use the operator's role (`isUserPermitted`). Tours and the setup checklist stay off.
- **Header** (`DeviceModeBar`): device name, the operator chip (colour and name; "Anonym" without one, tappable while
  profiles exist), "Sperren" with an operator, and a menu with "Profil wechseln", "Heutige Buchungen" (from `bar`; the
  bookings of the device in the bar day, and for MANAGER operators a delete action per booking with a confirmation),
  "Verwaltung" (MANAGER operators), "Persönlich anmelden", "Gerätemodus verlassen" (everyone, see below) and "Gerät
  entkoppeln" (MANAGER operators, with a confirmation).
- **Configuration drives** the station display (`groupMode` and `allowShowAll` of the device; "Nur Station" without
  `allowShowAll` shows a hint and no "Alle anzeigen" when no group matches), the default queue filter (Alle, Eigene
  zuerst, Nur eigene, **Meine Station**), the default target of new orders (its first station, see
  [Order routing](#order-routing-für)), language and theme. "Meine Station" is offered to persons as well, for their
  station choice. View settings of a device (grouping, fast "done", statistic actions) stay in this browser
  (`localStorage` `cm.deviceSettings.<deviceId>`).
- **Tier in the UI:** `read` shows no queue or booking buttons, `order` queues (with the "Für" choice) but does not work
  the queue, `bar` does everything of the bar view. The manage gear, the theme changer, the station choice, history, PDF export and new
  ratings in the cocktail details, tours and "Abo verwalten" are not shown on devices.
- **Live queue:** always on in device mode; `event: device` and `event: operator` reload the device, `event: revoked`
  re-checks the device and ends device mode when it is gone (toast "Dieses Gerät wurde abgemeldet", offline data
  cleared, back to the start page).
- **Kiosk comfort:** the screen stays on (`navigator.wakeLock`, device setting `keepAwake`, default on); after
  10 minutes without interaction the bar view closes dialogs and returns to the active card.
- **Offline:** the bar data cache of the service worker is allowed for devices (`GET /api/device` is cached like the
  session lookup). Unpairing and revocation clear it. Operator data never stays offline (`lib/offline/operatorCache.ts`):
  the worker stores no answer marked `X-CM-Operator: active` (e.g. the manage pages of a MANAGER operator), and stores
  `GET /api/device` only with `operator: null`. When an operator session ends (lock, timeout, switch, `event: operator`,
  another tab), the client drops the cached answers of the bar's v1 reads and of `/api/device/…`, and a lock asks
  `GET /api/device` again. An offline reload after "Sperren" therefore shows the device without an operator and no
  manage page.
- **Pairing UI:** "Als Bar-Gerät anmelden" on the start page, `/geraet` (also `/geraet#code=…` from the QR code; a
  signed-in person is signed out after pairing), and "Dieses Gerät einrichten" on the devices page (Verwaltung →
  Geräte).

### Leaving device mode ("Gerätemodus verlassen")

The tablet's equivalent of signing out: anyone on the device (anonymous or any operator) leaves device mode, and the
device stays paired. Unpairing stays with MANAGER operators ("Gerät entkoppeln") and the device list.

1. **Leave** (device menu): a signed-in operator is signed out first, exactly like "Sperren"
   (`DELETE /api/device/operator`), so nobody continues as that person. If that fails (offline), the device stays in
   device mode with the message "Der Gerätemodus konnte nicht verlassen werden.".
2. **Pause marker:** the browser stores the id of the device in `localStorage` (`cm.devicePaused`, next to the hint).
   The server knows nothing of it: the cookie stays, nothing is revoked or audited.
3. **Start page:** the offline bar data is cleared (as when device mode ends; the offline prefetch of the bar view
   stops when the view is left, so nothing of the bar is stored afterwards), every tab of the browser follows the
   marker, workspace pages stay covered and leave for the start page, with the toast "Gerätemodus verlassen. Das Gerät
   bleibt gekoppelt …".
4. **While paused** (and no person is signed in) `AuthBoundary` does not enter device mode: no bar, no event stream,
   no profiles, no `/api/v1` request of the device. The only device request is `GET /api/device` when a page loads
   without a session (as for every device with the hint); it tells whether the device is still active, and counts as
   use for the [lifetime](#lifetime) like every answer of it.
5. **Continue:** the start page (and `/geraet`) shows the card "Als Bar-Gerät „<name>“ fortfahren" with the bar's
   name. It asks `GET /api/device` again, signs out an operator that is still there (a lock that never reached the
   server), clears the marker and opens the bar view anonymously. No code is needed.
6. **Revoked or expired meanwhile:** `GET /api/device` answers `null`; the marker and the hint are cleared and the
   card does not show (tapping a card that is still on screen says "Dieses Gerät ist nicht mehr gekoppelt …"). No
   "abgemeldet" toast: a paused device showed nothing of its bar.
7. **Persons:** signing in personally while paused works as before (the person wins, the person's load path is
   unchanged). After the sign-out the device is asked again and stays paused: the start page offers "fortfahren"
   instead of returning to device mode by itself.
8. **The marker belongs to one device:** pairing this browser again (a code, "Dieses Gerät einrichten") creates a new
   device, so a marker of another id is cleared and the new device works at once. Clearing the site data clears the
   marker with the hint; the device then loads as an active device again.

## Security notes

- A device sees no member emails or ids, no audit log, no settings beyond the five it needs, and none of the person
  routes. Queue origins and "in progress by" of members reach a device (`GET queue`, the event stream, the answers of
  its queue writes) with an opaque key per bar instead of the user id: an HMAC of the user id keyed with
  `BETTER_AUTH_SECRET` and the domain separator `device-member-key:v1` (`m_…`, `lib/queue/deviceView.ts`), stable so the
  device still groups by origin; name and colour stay. The device view has its own ETag (`…-d"`). Persons receive the
  user ids as before. Tenant isolation is tested with a device caller and with a MANAGER operator over every operation they may
  reach; a profile of another bar can neither sign in nor act on a device.
- Tokens (device and operator) are stored as SHA-256, pairing codes as keyed HMAC, PINs as bcrypt. Rotating
  `BETTER_AUTH_SECRET` invalidates open pairing codes; paired devices keep working.
- CSRF: `SameSite=Lax` plus the same-origin check (`Sec-Fetch-Site`, `Origin`) of `pair`, `unpair`, the operator routes
  and every v1 write of a device (`403 FORBIDDEN` "Cross-origin requests are not allowed"; devices are browsers only).
  Requests without both headers come from non-browser clients and pass, as for the other routes.
- The unsigned session fallback of the middleware never applies to devices; the device cookie is the only device
  credential, the operator cookie counts only with it.

## Compatibility with existing installations

Without devices, profiles or stations, existing routes keep their permissions, status codes and response formats
except for these documented changes:

- The queue updates live and shows order origins and who is making each drink. Queue entries gain `origin`,
  `inProgressBy` and `inProgressAt`; the queue list sends `Cache-Control: private, no-cache` and an ETag.
- Instance usage gains `devices` (`0` without active devices), and the master key lists the new device, profile and
  station permissions in `GET /api/v1/me`. Existing permissions still apply to existing operations.
- Every booking deletion is audited, including deletions by persons, workspace API keys and the master key.
- The app restricts cross-origin framing using `X-Frame-Options: SAMEORIGIN` and `frame-ancestors 'self'`.
  Guest menus and signage stay embeddable; routes with their own CSP retain it.
- If an allowed response body change affects an ETag generated by Next.js, that ETag changes too.

Without an available routing target, the order view hides “Für” and sends no target. Queue entries only include a
station or device target when set. Completing an order still consumes the queue entry atomically in the booking
transaction; note normalization and the existing not-found and ambiguous-match errors are retained. The queue is
never cached offline, and master-key bookings still have no user attribution.

## Tests

- Unit: `lib/devices/__tests__/` (code normalisation, generation and HMAC, the pairing link with the code in the
  fragment and `/geraet` taking it from the fragment or an older query and removing it from the address, device tokens, tier ordering, effective
  access and operator roles, end conditions of operator sessions, lifetime, cookie attributes and the same-origin check,
  schemas, client mapping and routes with operators (the devices and profiles pages refused, the stations open), the
  load path of `AuthBoundary` with and without the hint, with operators and when device mode ends, leaving device mode
  (the operator signed out first, the pause in every tab, nothing of the bar loaded while paused, the start page card
  only for a paused active device, resuming, a revoked device clearing the pause, a personal sign-in and sign-out
  keeping it), an ended operator dropping the cached answers of the bar and a lock asking the device again), the client's
  auto-lock, "Heutige Buchungen" with the delete action of MANAGER operators), `lib/__tests__/alertService.test.ts`
  (dropped errors of a device found late), `lib/profiles/__tests__/` (PIN rules with the 6 digits of MANAGER members,
  lockout escalation and the hard lock, device defaults), `lib/offline/__tests__/operatorCache.test.ts` (what the
  service worker stores for devices, what an ended operator drops), `lib/queue/__tests__/deviceView.test.ts` (no user
  ids for devices), `lib/events/__tests__/hub.test.ts` (stream limits, the device view of a state),
  `lib/http/__tests__/rateLimit.test.ts` (refunds, IPv6 /64), `lib/queue/__tests__/liveConnection.test.ts` (polling
  after a refused stream),
  `lib/queue/__tests__/view.test.ts` ("Meine Station", own entries of a device, entries for a device in both, rows per
  target, rows without unknown origins), `lib/queue/__tests__/queuePanelOrigins.test.tsx` (no badge for unknown
  origins, "Unbekannt" only as a section, the target of a row), `lib/queue/__tests__/target.test.ts` (default,
  remembered choice and its fallback, request fields), `lib/queue/__tests__/useQueueTarget.test.tsx` (default per
  caller, one choice and one request for every add button), `lib/queue/__tests__/queueTargetSelect.test.tsx` (the
  "Für" chips and "Wie Karte"), `lib/entitlements/__tests__/snapshot.test.ts` (optional `devices` limit),
  `lib/entitlements/__tests__/planShell.test.tsx` (a suspended bar on a device: no members' status view),
  `lib/workspace/__tests__/manageOverview.test.tsx` (the group "Bar-Betrieb" per role and on a device),
  `lib/devices/__tests__/deviceBoundaryPicker.test.tsx` ("Anonym weiter" closes the picker, an operator ending
  elsewhere opens it), `lib/devices/__tests__/profilePickerPinUpdate.test.tsx` (the keys of a profile that needs a new
  PIN work again once the device reloads its profiles), `lib/__tests__/prefetchCardData.test.ts` (the offline prefetch
  of the bar view stops when the view is left) and `lib/stations/__tests__/cardGroupList.test.tsx` (the group price in
  the language of the page).
- Integration: `lib/__tests__/api/v1/devices.integration.test.ts` (pairing: single use, expired, wrong
  code, uniform failures, cross-site, failures per IP, successful pairings using no allowance, the global budget at
  its boundary, plan; the device's own routes; lifetime and cap;
  revocation of requests and streams; attribution and stations; management, with the lifted PIN lock (lock state,
  reset, audit, notification, role and permission); master key; plan rules; bars without devices and profiles answer
  as before and read no device or profile table, also when a client names no target explicitly),
  `lib/__tests__/api/v1/profiles.integration.test.ts` (PIN: correct, wrong, uniform failures, profile and device
  lockouts, parallel attempts; the cookie of a new operator kept when a request of the previous one answers after the
switch; reset ends sessions; auto-lock with the bar default and the device's value; 12-hour
  maximum; member removed or leaving; archived profiles; revoked devices; effective roles and `manage`; writes of member
  operators attributed to the member with device and profile in the audit; booking deletions of MANAGER operators audited
  the same way, those of persons without the device; attribution off and on for queue, bookings,
  "heute aus" and audit; management and own profiles; the ADMIN rule of the device defaults; ended sessions deleted at
  once without attribution, also when it is switched off by a setting or a backup import, and kept with their reason
  for 90 days with it; device defaults notifying every device of the bar; the `operator`
  topic), `lib/__tests__/api/v1/queueTargets.integration.test.ts` (order routing: station, device and no target, a
  device's default, both targets, foreign ids, revoked and expired target devices, revoked targets keeping their name,
  the ETag, `GET queue/targets` per caller, the streams of the target devices), the device and operator callers in
  `authMatrix.integration.test.ts` (pinned tier list; tiers ask for no more than their role; every operation without a
  tier refuses devices and operators without reading their cookies; lower tiers; other workspaces; revoked, expired and
  unknown devices; routes for persons) and `tenantIsolation.integration.test.ts` (also the targets of queueing and their
  list), the device part of `entitlements.integration.test.ts` (`ENTITLEMENTS_MODE=off`),
  `deviceSecurity.integration.test.ts` (person streams ending with their session or a suspended bar; stream limits per
  principal and process; no ended session after a lock racing "Personen zuordnen"; the sweep by the lock time of each
  device and from open streams; no user ids for devices in the queue, its stream, the targets and write answers; the
  profile count under parallel attempts from several tablets; a pairing burst of one client and IPv6 /64; cross-site
  device writes; the 6 digits of MANAGER members, also after a promotion) and `pinGuessing.integration.test.ts` (the
  guessing simulation of [Why these PIN limits](#why-these-pin-limits)).
