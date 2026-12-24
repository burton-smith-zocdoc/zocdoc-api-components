# API Components in Zocdoc MCP Apps widgets: integration readiness

**Status:** Phase 1 is implemented in `packages/api-components/src/mcp/`. Phases 0, 2, 3 and 4 are not started.
**Date:** 2026-11-13
**Scope:** how `@zocdoc/api-components` could power the widgets that `zocdoc-mcp-server` serves to MCP Apps hosts.

**Framing.** The goal is clarity on what it would take, not consistency or compatibility with the widgets that ship today. The existing Zinc/React widgets in `zocdoc-mcp-frontend` are used as evidence of how the platform behaves. They are not treated as a constraint. Host and server behaviour (CSP, inlining, tool contracts, auth) *is* a constraint, because no widget can avoid it.

## Sources and version caveat

| Codebase | How it was read | Revision |
|---|---|---|
| API Components | Local checkout, `src/` and `packages/api-components/agent-docs/` | branch `upgrade-charm` at `0dd551e` |
| MCP widget frontend | Local checkout `frontend-monorepo/webapps/zocdoc-mcp-frontend` | local working copy, not pulled |
| MCP server | `gh api` against `Zocdoc/zocdoc-mcp-server` | `main` on 2026-11-13 |

- `zocdoc-mcp-frontend` does **not** depend on `@zocdoc/api-components`. It isn't in its `package.json`, the monorepo `yarn.lock`, or `node_modules`. There is no installed version to match against, so every API Components claim comes from this repo's source.
- `@zocdoc/api-components` is `0.0.0`, `"private": true` (`packages/api-components/package.json`). It has no published version and no release process.
- Subagents read most of the files and reported the line numbers below. I re-read `zocdoc-mcp-frontend/README.md`, `src/README.md`, the two mapper utilities, and `packages/api-components/src/utilities/provider-time.ts` myself. Spot-check any other line number before relying on it.

---

## 1. Executive recommendation

**Build a new MCP widget whose UI is API Components running in supplied-data mode.** A thin adapter does two jobs:

1. It maps tool-result `structuredContent` into component properties.
2. It turns component events into `tools/call` requests through the MCP Apps bridge.

The MCP server stays the only path to Zocdoc APIs and the only holder of credentials. It also stays the owner of booking.

**`<zd-booking>` is not a drop-in fit, and shouldn't be used as-is.**

- It always fetches. It calls `getAvailability` and `createAppointment` (`POST /v1/appointments`) itself (`src/components/booking/booking.ts`). Its time step binds only `providerLocationId`, `visitReasonId`, `patientType` and `startDate` to the picker, so it can't take supplied time slots.
- Its booking would bypass the server's `bookAppointment` flow. That flow covers prepare/confirm consent, the patient-token exchange, insurance and address checks, and `pending` polling.
- The host blocks direct calls anyway. The frontend README says: "Do not fetch it from the widget, because the host blocks origins that the server does not allow" (`zocdoc-mcp-frontend/README.md:46`).

**The composable, data-rendering components are a good fit with little or no library change.** These are the provider results, card, summary and profile components, the availability picker and grid with supplied `timeslots`, and booking confirmation. A booking *flow* in the widget should either use those pieces directly, or use a new "controlled" `zd-booking` mode added to this library (see Phase 2).

Direct browser calls to the public API (Option A) are ruled out by the host. A fake-HTTP transport shim (Option C) is possible but brittle.

---

## 2. Proposed request/response path

Each step below matches code that exists today, except the steps marked **new**.

```
Server: tool handler → Zocdoc APIs (server-side token) → structuredContent
  → host → widget iframe: ui/notifications/tool-result          (zmf src/mcpApp/bridge.ts)
  → adapter (new): camelCase tool DTO → snake_case ProviderLocation / AvailabilitySlot
  → <zd-provider-results .providers .availability disable-handoff>   (supplied mode, no fetch)

User picks a time
  → component event: book-select / slot-select (cancelable → preventDefault)
  → adapter (new) → bridge.callTool('bookAppointment', {providerLocationId, visitReasonId,
                                                        startTime, mcpSessionId, ...})
  → host tools/call → server BookAppointmentHandler (prepare mode, books nothing)
  → structuredContent { bookingId, outcome: ready_to_book | needs_input | ... }
  → adapter → booking UI state (summary, missing fields, issues)

User confirms
  → adapter → bridge.callTool('bookAppointment', {bookingId, confirm: true, mcpSessionId})
  → server polls ≤ MaxWait → outcome: booked | pending | failed | requires_zocdoc ...
  → adapter → <zd-booking-confirmation status=...> or an error/handoff view
  → bridge.updateModelContext(outcome only)                     (never patient fields)
```

Links such as "complete on Zocdoc" or a profile URL go through `ui/open-link`. They never use `<a target=_blank>`, which a sandboxed frame without `allow-popups` blocks (`agent-docs/guides/markup-and-supplied-data.md:181`).

---

## 3. Options compared

| | A. Embed, call the public API directly | **B. Render-only plus adapter (recommended)** | C. MCP-backed `transport` shim |
|---|---|---|---|
| User experience | Full `<zd-booking>` flow | Full flow made from composed components (or a controlled `zd-booking`) | Full flow, with HTTP translated into tool calls |
| Reuse | Highest, on paper | High: every display component; the booking shell needs work | High |
| Effort | Low to wire, but blocked | Medium | High |
| Security/auth fit | Poor: needs a browser token and a CSP opening; no real patient sign-in exists | Good: no new credentials or API path | Medium: a hidden second contract |
| Primary risks | The host blocks origins; a second booking path; `pending_booking` counted as booked | Shape mapping; bundle size; booking UX must follow server outcomes | Must emulate `/v1/*` responses, statuses and errors; conflicts with prepare/confirm |

### Which layer owns each responsibility

| Responsibility | A | B (recommended) | C |
|---|---|---|---|
| Search | Component → public API | MCP tools (`findCare`, `searchProviders`, `searchAppointments`, `searchProviderByName`); component renders | Tool behind the shim |
| Availability | Component → API | Tool result, supplied as `timeslots` / `availability` | Tool behind the shim |
| Patient data | Browser form → API | The server asks for missing fields through `bookAppointment` `needs_input`; patient identity comes from the token, never from arguments | Browser form → shim → tool |
| Authentication | Host page's `getToken` | Server (Auth0 → on-behalf-of exchange, `McpV2PatientTokenProvider`) | Server |
| Authorization | API token scope | Server (`AllowedTools` per client, `BookingToolPolicy.WidgetCanBook`) | Server |
| Appointment creation | `zd-booking` → `POST /v1/appointments` | `bookAppointment` prepare, then `confirm: true` | Shim → tool |
| Error handling | `ZocdocError` classes in the browser | Server error codes; the bridge reads only `error_code` and `retryable` | The shim must translate |

### Why not C

- `configureZocdoc({ transport })` is real (`src/client/configure.ts:5,23`, `src/client/http.ts:128-129`). But it swaps `fetch` for the whole page and speaks HTTP `Request`/`Response`.
- A shim would have to pretend `POST /v1/appointments` exists. The server deliberately models booking as prepare → confirm with `pending` polling, which has no clean HTTP equivalent.
- A shim hides the contract. B makes the contract explicit in the adapter.

---

## 4. What can be reused, by component

From `agent-docs/guides/markup-and-supplied-data.md:34-52` and source imports. A component fetches only when its data property is `undefined`. Any defined value, including `[]`, puts it in supplied mode, where it emits a request event instead of fetching.

| Component | Network by default | Can render supplied data | Fit for MCP |
|---|---|---|---|
| `zd-provider-results`, `zd-provider-card`, `zd-provider-summary`, `zd-provider-profile` | Never | Yes | ✅ Direct |
| `zd-availability-picker`, `zd-availability-grid` | Yes | Yes, via `timeslots`; emit `availability-request` | ✅ Direct |
| `zd-availability-window` | Never | Yes | ✅ Direct |
| `zd-booking-confirmation` | Never | Yes, `status`, `start-time`, `provider-name`, ... | ✅ Direct; map server `outcome` to `status` |
| `zd-provider-search` | Yes | Yes, `supplied` | ⚠️ Possible; MCP search is conversational (`findCare` turns), so the form is less useful |
| `zd-patient-form` | Never | Yes | ⚠️ Mismatch: the server collects missing fields one at a time through `needs_input`; it doesn't take a full patient record |
| `zd-appointment` | Yes | Yes, `appointment` + `providerLocation` | ❌ No MCP tool for an existing appointment, cancel or reschedule |
| `zd-sign-in` | n/a | n/a | ❌ Mock-backed only; sign-in is the host's and server's job |
| `zd-booking` | Always | No (no supplied timeslots; books by itself) | ❌ As-is; ✅ with a new controlled mode (Phase 2) |

---

## 5. Data mapping

The tool results use the **same field set as the public API, in camelCase**. API Components reads the public API's **snake_case** wire types (`src/client/types.ts`).

Mapping evidence:

- **`zmf src/utils/mapProviderLocationsToProviders.ts`** reads these fields from `structuredContent.providerLocations[]`:
  - Location level: `providerLocationId`, `practice`, `location`.
  - Provider level: `provider.firstName`, `lastName`, `fullName`, `title`, `npi`, `specialties`, `specialtyIds`, `defaultVisitReasonId`, `visitReasonIds`, `languages`, `statement`, `credentials`, `providerPhotoUrl`, `profileUrl`.
  - Extras: `acceptsNewPatients`, `rating`, `reviewCount`, `distanceMiles`, `inNetwork`.
- **`zmf src/utils/mapAvailabilityToProviders.ts`** reads `startTime` strings carrying the provider's own offset.

Mapping notes:

- **Case conversion covers most of it.** For example, `providerLocationId` → `provider_location_id`, and `provider.defaultVisitReasonId` → `provider.default_visit_reason_id`. Write it as an explicit, typed mapper, not a generic deep-snake-case function, so unknown fields can't leak into components.
- **Extra fields have nowhere to go.** `rating`, `reviewCount`, `inNetwork`, `acceptsNewPatients` and `distanceMiles` have no matching wire field.
  - Use the card's slots (`badges`, `review`) or `zd-provider-results` `annotations`.
  - `distanceMiles` could map to `location.distance_to_patient_mi`. Check that it means the same thing.
- **Time zones are compatible.** Both sides keep the provider's wall-clock time instead of converting to the viewer's zone. API Components uses `providerLocalTime()` with `timeZone: 'UTC'` formatters (`src/utilities/provider-time.ts:1-25`, `availability-picker.ts:42-52`), and zmf slices the string (`mapAvailabilityToProviders.ts:16-20`). Pass `startTime` through unchanged.
- **Booking URLs.** Use the server-minted `bookingUrl` on slots. The public API's `booking_url` is `null` in all recorded production slots (`src/client/types.ts` comment).
- **Photos.** `providerPhotoUrl()` adds `https:` to protocol-relative URLs (`src/utilities/provider-summary.ts`). The photo CDN host must be listed in the server's `resourceDomains`.
- **Paging.** `total-count` needs the tool's `totalCount`. Paging must become a tool call, because results are never fetched in the widget.
- **No published schema.** `McpProtocol.cs` emits no `outputSchema`, and the zmf types are hand-mirrored from server DTOs. A contract test is the only drift guard (see §9).
- **`findCare`.** Read from `FindCareModels.cs` on the server's `main`: a results turn's `results` is the `searchAppointments` `GetAvailabilityResponse`, unwrapped. zmf's `src/types/findCare.ts` has `turnNumber` and `searchedNear`, which `main` doesn't define. They may come from a branch.
- **Not verified:** any tool result captured from a running server. The Phase 1 fixtures are hand-built from the C# models.

### Field coverage (Phase 1, measured)

The server DTOs (`ProviderLocationDto.cs`, `GetAvailabilityModels.cs`) are **thinner than zmf's mapper suggests**. The mapper reads fields like `npi`, `languages` and `statement` defensively, but the DTOs don't carry them. The adapter is `packages/api-components/src/mcp/map.ts`. "Read by" lists the non-test source files under `components/` and `utilities/` that reference each field.

| Wire field | Read by | `searchProviders` | `searchAppointments` | Notes |
|---|---|---|---|---|
| `provider_location_id` | all | ✅ | ✅ | Validated against the server's `pr_…\|lo_…` pattern; anything else is dropped. |
| `provider.provider_id` | all | ✅ derived | ✅ derived | The `pr_` half of the composite id. |
| `provider.full_name` | `provider-name` | ✅ `fullName` ?? `name` | ✅ `providerName` | `providerName` already includes the title ("…, MD"). |
| `provider.first_name` / `last_name` / `title` | card, profile, summary | ✅ | ❌ | Without them, the heading falls back to `full_name`. |
| `provider.specialties` | card, profile, summary | ✅ one item | ✅ one item | The server sends a single `specialty` string. |
| `provider.default_visit_reason_id` | `booking` | ✅ | ✅ from the entry or root `visitReasonId` | |
| `provider.provider_photo_url` | `provider-summary` | ✅ | ✅ | The photo CDN must be in `resourceDomains`. |
| `provider.profile_url` | picker, card, results, handoff | ❌ | ✅ | |
| `provider_location_type` | card, profile, summary | ✅ `physical`/`virtual` | ✅ | Mapped to `in_person_provider` / `virtual_provider`. |
| `accepts_patient_insurance` | card, profile, results, summary | ✅ `inNetwork` | ✅ `inNetwork` | Absent when the search named no plan. |
| `location.address1` | summary | ✅ one line | ✅ one line | Pre-formatted on the server. `city` / `state` / `zip_code` are never set. Omitted for virtual locations. |
| `location.distance_to_patient_mi` | profile, summary | ✅ `distanceMiles` | ✅ | Same meaning still to confirm (see above). |
| `practice.practice_name` | name, profile | ✅ | ✅ | `practice_id` is `''`. The server sends no id, and no component reads one. |
| `first_availability_date_in_provider_local_time` | none | ✅ | n/a | Mapped, but no component reads it today. |
| `timeslots[].start_time` | grid, picker, booking | n/a | ✅ unchanged | Never round-tripped through `Date`. |
| `timeslots[].booking_url` | picker, handoff | n/a | ✅ | Server-minted. Empty strings are dropped. |
| `location.time_zone` | none | ❌ | ❌ | Not needed. Times carry the provider's offset. |
| `location.phone_number` | profile | ❌ | ❌ | The profile hides the call link. |
| `provider.statement` / `languages` / `credentials` | profile | ❌ | ❌ | **`zd-provider-profile` renders almost empty.** Leave it out of the MVP. |
| `booking_requirements` | booking, patient-form | ❌ | ❌ | **`zd-booking` can't know required fields up front.** The server reports them per attempt as `needs_input` `issues` / `missingFields`. This is one more reason for the Phase 2 controlled mode. |
| `virtual_location` | none in the MVP set | ❌ | ❌ | |

Dropped deliberately, because they have no wire field: `rating`, `reviewCount`, `averageOverallRating`, `additionalProviderLocations`, `filteredCount`, and an entry with `availabilityChecked: false`. Passing that entry on would turn "not checked" into "no openings".

**What the MVP can render faithfully:** `zd-provider-results` / `zd-provider-card` (name, specialty, photo, address line, distance, network), `zd-availability-grid` / `zd-availability-picker` (slots), and a booking summary built from the widget's own markup. A `zd-booking-confirmation` should render only for `booked`.

---

## 6. Compatibility risks

### Delivery

- **Hosting.** The server reads `{CDN}/manifest.json` (cached 10 minutes), fetches the hashed bundle, and inlines it into the widget HTML (`WidgetAssetService`, `WidgetHtmlGenerator`; zmf `README.md:40-44`). A widget has to ship as **one self-contained JS file**: "ChatGPT requires all JS inlined" (`webpack/client.config.babel.js`).
- **Path of least resistance.** Add a new entry to `zmf webpack/bundles.babel.js`, which gives it the same CDN, manifest and deploy pipeline. Hosting it anywhere else needs server config changes to `WidgetAssets:*` in `appsettings.json`.
- **Versioning.** The template URI gets a hash of the bundle URL (`WidgetModels.cs:64-66`), so a new deploy busts the cache. There is still only one environment: no staging, no branch preview (zmf `README.md:78-83`).

### Bundle size (measured from local `dist`, built 2026-11-05)

| File | Raw | gzip -9 |
|---|---|---|
| `dist/bundle/zocdoc.js` (IIFE, everything plus mocks) | 676 KB | 156 KB |
| `dist/bundle/zocdoc.esm.js` | 883 KB | 202 KB |
| `primitives/dist/theme/all.css` | 166 KB | 20 KB |
| `primitives/dist/theme/tokens.css` | 106 KB | 11 KB |

- The full bundles include the mock fixtures and every component. The widget should import individual component modules from `.` and should **not** use `./bundle`.
- Tree-shaken size is unknown. Lit plus Charm primitives is likely tens of KB gzipped.
- The zmf CI gate fails on more than 5% and more than 5 KB of growth over `master`, per file (`README.md:65`). How the gate treats a brand-new file isn't verified.
- Every byte ships in every tool response, because the bundle is inlined.

### Styling and theme

- The theme CSS is **not** in the bundle (`src/bundle.ts:19-27`). The widget has to inline `tokens.css`/`all.css` itself, for example with style-loader like zmf does for Zinc.
- `reset.css` hides the page until components are defined. Check that this doesn't make the bridge report a 0-height frame before the components upgrade (`bridge.ts` ResizeObserver).
- **Dark mode.** The bridge sets `:root[data-theme=light|dark]` from host context and reads no other context fields. The `--zd-*` tokens need a dark mapping, which doesn't exist in this repo today.
- **Fonts.** `--zd-font-family-base` starts with `'Sharp Sans'`. Where the font file is served from is unconfirmed, and it must be in `resourceDomains` or the text falls back to Arial.
- **Shadow DOM** isolates styles. Customisation goes through `--zd-*` and `::part()` (`agent-docs/guides/theming.md:113`).
- **Prefix.** The `zd` prefix is hardcoded (`packages/primitives/src/configure.ts:22`). That's fine in a dedicated iframe.

### Framework integration

- The zmf widgets use React 18.2. `@zocdoc/api-components/react` exists, with `react >= 18` as an optional peer. The wrappers weren't tested in this audit.
- A widget entry doesn't have to use React. A plain Lit or DOM entry that talks to the bridge directly is smaller.
- `zmf src/mcpApp/bridge.ts` is framework-agnostic and could be lifted out or reused.

### Lifecycle and events

- Events come from `this.emit()` as `CustomEvent`s on the element. The adapter listens for specific names: `book-select`, `slot-select`, `availability-request`, `page-change`, `window-change`, `profile-request`.
- For cancelable events, call `preventDefault()` so the library doesn't open zocdoc.com itself.
- Set `disable-handoff` on every component.

### CSP and sandbox

- `resourceDomains` is the CDN origin plus seven CloudFront hosts (`appsettings.json:91-100`, `WidgetAssetService.cs:50-51`). No `connectDomains` setting was found, which matches the README's statement that the host blocks origins the server doesn't allow.
- The code that writes the CSP into `_meta.ui.csp` wasn't read.

### Accessibility

- Components have `role="status"`/`aria-live` regions, assertive alerts for failures, and focus moves on step change (`booking.ts:~429-443`, `:752`, `:766`).
- An adapter-driven flow has to keep these: move focus to the new step's heading after each tool result (A11Y-003).
- Tool-call latency is up to 45 s (`bridge.ts:70`), so a polite live region must announce the loading state.

---

## 7. Security and product risks

### Verified

- **No credentials in the browser.** No zmf widget code touches tokens. The patient token is exchanged on the server (`McpV2PatientTokenProvider`, `docs/superpowers/specs/2026-11-02-mcp-v2-patient-token-exchange-design.md`; the spec is a draft and the implementation wasn't read). The library never mints tokens (CLIENT-002).
- **Consent** is the prepare → summary → `confirm: true` sequence (book-appointment spec §1). The widget must never call confirm without an explicit user action.
- **`pending` vs `booked`.**
  - The server polls up to a `MaxWait` of about 12 s and then returns `pending`, with no `completeOnZocdocUrl`, as a guard against double booking.
  - zmf re-sends the confirm call up to 3 times (`MAX_PENDING_CALLS`). It never retries automatically after an unknown outcome.
  - `zd-booking` treats `pending_booking` and `confirmed` the same: both are in `BOOKED_STATUSES` (`booking.ts:64`) and both emit `booking-complete`.
  - Server `pending` is **not** the API's `pending_booking`. Server `pending` means "submitted, outcome not known yet": the booking may or may not exist. API `pending_booking` means the booking exists and the practice hasn't accepted it yet. Rendering server `pending` as `zd-booking-confirmation status="pending_booking"` would tell the patient they hold an appointment they may not have.
  - The adapter (`bookingState`, Phase 1) maps server `pending` to its own `in_progress` view with no confirmation status and no Zocdoc link. Only `booked` with an `appointmentId` maps to `confirmationStatus: 'confirmed'`. `booked` without an id, or any outcome the adapter doesn't recognise, maps to `unknown`, never to `failed`, so the widget never offers a retry that could double-book.
  - **Open question for the server team:** can `booked` mean the practice still has to accept it (the API's `pending_booking`)? If so, `BookingToolResponse` needs to carry that status; today the adapter has to assume `booked` means confirmed.
- **Patient data paths.**
  - For Widget clients, the server strips `patient` from model text but includes it in `structuredContent` (`BookAppointmentHandler.cs:1056-1058`). Some hosts let the model read `structuredContent`.
  - `updateModelContext` must carry outcomes only.
  - The bridge parses only `error_code` and `retryable` from tool errors, because `message` can quote patient input (`bridge.ts:293-311`).
  - The library's `booking-error` `detail.error` carries a raw client error body. That event is unused in this design, but the adapter must never log `detail`.
- **No analytics.** zmf has no metrics or Sentry (`README.md:104-129`). API Components forbids third-party calls (PHI-003). Keep it that way.

### Host limits

- **Verified.** `callTool` needs `hostCapabilities.serverTools`; without it, zmf falls back to `sendMessage`/`updateModelContext` and the chat. The new widget needs the same fallback, or it must render read-only.
- **Verified.** The server has no app-only tool visibility and no `destructiveHint` (`ToolRegistry.cs:81-86`, `McpProtocol.cs:138-161`). The model and the widget see the same tools.
- **Open.** Nothing was found for patient sign-in or step-up started from a widget.
  - The server maps upstream `login_required`/`consent_required`/`interaction_required` to `PATIENT_AUTH_REQUIRED` (from the token-exchange spec).
  - What the host does with that — re-run the connector OAuth, or just show an error — wasn't verified.
- **Open.** The `client-ui-capability` spec calls Claude.ai's MCP Apps support "unverified". The zmf README asks for each host to be checked by hand.

### Client matrix (`appsettings.Production.json`)

- **`Widget` format:** `chatgpt` (V2), `claude-ai`, `claude-ai-v2`, `developer`, `qa`.
- **Others:**
  - `Json`: `chatgpt-aea…` (V1), `meta*`, `instinct*`, `internal`.
  - `A2ui`: `gemini`.
- **Widget booking** is allowed for `developer`, `claude-ai`, `claude-ai-v2`, `chatgpt` and `internal-preview` (`BookingToolPolicy.WidgetCanBook`).

---

## 8. Phased plan

### Phase 0: decisions (no code)

1. **Delivery home for the widget.** Choose between:
   - a new entry in `zmf`, which reuses its pipeline and gate;
   - a separate bundle and CDN, which needs server `WidgetAssets` changes.
2. **Ownership.** `zmf` is owned by `patient-acquisition` (`zd-metadata.yaml`), and `src/README.md` says to take widget architecture proposals to marketplace growth. Agree who owns a widget built on API Components.
3. **Publishing.** Decide whether `@zocdoc/api-components` is published, or consumed some other way, such as a workspace link or a vendored build. It is `private` at `0.0.0` today.
4. **Brand and theme.** Decide whether the `--zd-*` Charm theme and the Sharp Sans font are acceptable inside chat hosts, and who owns the dark-mode mapping.

### Phase 1: contract and adapter (API Components repo plus fixtures)

**Status: implemented in `packages/api-components/src/mcp/`.**

- **`@zocdoc/api-components/mcp`** subpath (`package.json` `exports`). It:
  - converts tool-result DTOs to wire types (`fromSearchProviders`, `fromAvailabilityResult`, `toProviderLocation`, `toAvailability`; `map.ts`);
  - maps server booking outcomes to a widget view, `confirm | ask | in_progress | booked | choose_again | handoff | failed | unknown` (`bookingState`; `booking.ts`). Only `booked` with an appointment id carries `confirmationStatus: 'confirmed'`. A Zocdoc handoff link passes only if it is https on a Zocdoc host with no credentials, and never while `pending`;
  - builds `bookAppointment` arguments (`prepareBookingArgs`, `confirmBookingArgs`) and an ids-only `updateModelContext` payload (`bookingModelContext`);
  - does **not** call fetch or `configureZocdoc`, and imports no component.
- DTO types are hand-mirrored, with every field optional (`types.ts`). `McpBookingResult` deliberately has no `patient` field.
- Maps a `findCare` turn (`fromFindCareResult`; `map.ts`). Its results turn wraps the same `GetAvailabilityResponse` as `searchAppointments` (`FindCareHandler.cs`, `FindCareModels.cs`); every other turn gives `undefined`.
- Maps component events to typed `tools/call` descriptors (`tool-calls.ts`). Argument names and limits come from the server handlers' advertised input schemas:
  - `window-change` goes to `findCare` (same `conversationId`, new `startDate`/`numDays`), to `searchAppointments`, or to `getAppointmentAvailability` (at most 20 ids) after `searchProviders`. `numDays` is capped at 14.
  - `page-change` goes to `searchProviders`/`searchAppointments` with `offset = page × limit`. `findCare` doesn't page.
  - A standalone picker's `availability-request` goes to `getAppointmentAvailability`, for new patients only, because the tool always assumes a new patient.
  - `slot-select` goes to the `bookAppointment` prepare call, with the slot's own visit reason.
- Synthetic fixtures for `searchProviders`, `searchAppointments`, an unchecked `searchProviderByName` entry, a `findCare` results turn and question turn, and every `bookAppointment` outcome (`mcp/test/tool-results.ts`, excluded from the build). Sandbox-style names and ids only (PHI-002).
- 63 unit tests in the `client` Vitest project (`mcp/__tests__/`).
- Field-coverage report: §5.
- **Left for later:**
  - `performingProvider` on a timeslot isn't mapped, so `slotSelectToolCall` never sends `performingProviderId`.
  - `findCare` date changes follow the tool's description but haven't been run against a server.

### Phase 2: library changes that unlock a booking flow

- **Controlled `zd-booking`** (proposal). Add a mode where it:
  - accepts `timeslots` and `outcome`/`issues` as properties;
  - emits `booking-request` / `booking-confirm` events instead of calling `createAppointment`.
  - Model it on the existing supplied-mode convention.
  - Without this, compose the flow from the individual components inside the widget.
- **Separate pending from confirmed.** Give `pending_booking` its own visual and event treatment, not just `booking-complete`. This is separate from server `pending` (outcome unknown). The widget renders that as its own "still checking" state, not through `zd-booking-confirmation`.
- **Supplied paging.** Make sure `zd-booking` passes `timeslots` to its picker. Confirm `zd-availability-*` and `zd-provider-results` paging events are enough to drive tool calls.
- **Dark theme** token mapping, keyed on `:root[data-theme=dark]`.
- **Size.** A per-component import story and a measured tree-shaken size for the widget's component set.

### Phase 3: prototype widget, local and Storybook only

- A new widget entry renders results plus a slot picker from fixtures, through the bridge. It calls `bookAppointment` prepare and confirm.
- Run it against a local server. The server repo has `.claude/skills/claude-connector-local`, `LOCAL_NGROK_SETUP.md` and `docs/fake-booking-testing.md`; none were read for this audit.
- Server change, only if the widget becomes a new template: register its `ui://widget/<name>.html` the same way `BookingWidgetPolicy` and `GuidedSearchWidgetPolicy` do.

### Phase 4: production decision

- Check the size gate, CSP and fonts in Claude and ChatGPT, run the a11y audit, and get security review of the data paths.

### Out of scope

- `zd-sign-in` and patient auth in the widget.
- Any direct public-API call.
- A `transport` shim.
- `zd-appointment` management: there are no matching MCP tools.
- Changing how the server owns booking.
- Fixing the server's stale `WIDGET_INTEGRATION.md`, which still describes the old ChatGPT format.

---

## 9. Acceptance criteria and test plan

| Area | Criteria |
|---|---|
| Adapter unit tests (`client` Vitest project) | Every fixture maps to valid wire types. Unknown fields are dropped. `startTime` passes through byte for byte. |
| Component tests (`components` project, TEST-002) | Each component in supplied mode makes **zero** transport calls: install the mock transport and assert it's never called. Cancelable events with `preventDefault` stop handoff. |
| Contract tests | Fixtures are generated from, or checked against, server DTOs (`BookingResponseBuilder.cs:38-78`, search handlers). They fail on schema drift. |
| Bridge integration | `callTool` covers `unsupported`, `not-connected`, `invalid-result` and `unknown-outcome`. Tool errors read only `error_code` and `retryable`. There is a chat fallback when `serverTools` is missing. |
| Booking states | `ready_to_book`, `needs_input` (address, member ID, acknowledgements), `slot_unavailable`, `requires_zocdoc`, `cannot_book`, `pending` (including the cap), `booked`, `failed` (retryable and not), `PATIENT_AUTH_REQUIRED`. Confirm never fires without a user action. `pending` is never shown as confirmed. |
| Sandboxed iframe | Run with the production `resourceDomains`, no `connectDomains`, and no `allow-popups`. No blocked requests. Links go through `ui/open-link`. Photos and fonts load. |
| Accessibility (A11Y-005) | axe-core passes in every state. The flow works with the keyboard only. A screen reader announces loading, empty, error, pending and booked. Focus moves to the heading after each tool result. |
| Size and CSP | The gzipped widget bundle is measured and stays within the agreed budget. No `eval`. The inlined CSS is minified. |
| PHI | No patient values in console output, model context, fixtures or stories (PHI-001/002). |

---

## 10. Facts, assumptions, recommendations

### Facts (verified in source or docs)

- The host blocks origins the server doesn't allow, so widgets get data only through tool results or `callTool`.
- `zd-booking` always fetches and books by itself, and treats `pending_booking` as booked.
- Display and availability components render supplied data without fetching.
- Tool DTOs carry the same field set as the public API, in camelCase.
- Both libraries keep slot times in the provider's local time.
- The server owns auth, consent and booking. No app-only tool visibility exists.
- `@zocdoc/api-components` isn't published.

### Assumptions (unverified)

- Per-component imports shrink the bundle enough for inlining.
- The search tool outputs include every field the components read.
- Claude.ai behaves like ChatGPT for widget-initiated `tools/call`.

### Recommendations

- Option B.
- A `/mcp` adapter subpath.
- A controlled `zd-booking` mode as the main library change.
- Prototype locally before any production decision.

### Questions for owners

- **MCP server:**
  - Where is `_meta.ui.csp` emitted, and is leaving out `connectDomains` deliberate?
  - Will search tools publish `outputSchema`?
  - What does a host do with `PATIENT_AUTH_REQUIRED` from a widget call?
- **Security:** sign-off on `structuredContent` carrying patient fields to a component library.
- **Product and design:** do we want the Charm/`--zd-*` look inside chat hosts?
- **Platform (`patient-acquisition`):** the delivery home, and the size budget for a new widget.

---

## 11. Evidence index

**API Components** (this repo, `packages/`)

- `api-components/package.json` (exports, version, private).
- `api-components/src/components/booking/booking.ts` (`BOOKED_STATUSES` :64, step derivation :356-361, `book()` :~492-557, picker binding :709-725, live regions :752/:766).
- `api-components/src/client/configure.ts`, `http.ts:120-157`, `errors.ts`, `patient-auth.ts`, `types.ts`, `appointments.ts`.
- `api-components/src/utilities/provider-time.ts:1-25`, `availability-picker.ts:42-52`.
- `api-components/src/bundle.ts:19-27`, `bundle-config.ts`.
- `api-components/agent-docs/guides/markup-and-supplied-data.md` (:34-52, :161, :181), `guides/theming.md`, `guides/getting-started/authentication.md`.
- `primitives/src/configure.ts:22`.

**MCP frontend** (`frontend-monorepo/webapps/zocdoc-mcp-frontend/`)

- `README.md` (:9-13, :34-46, :48-67, :69-83, :104-154), `src/README.md`, `zd-metadata.yaml`, `bundlesize.config.json`.
- `src/mcpApp/bridge.ts` (:67, :70, :143-198, :293-341).
- `src/utils/mapProviderLocationsToProviders.ts`, `src/utils/mapAvailabilityToProviders.ts`.
- `src/views/ProviderCards/ProviderCardsContainer.tsx` (:298, :347-377), `src/views/Booking/{BookingFlow.tsx,startBooking.ts}`, `src/types/{booking,findCare,provider}.ts`.
- `webpack/client.config.babel.js`, `webpack/bundles.babel.js`.

**MCP server** (`Zocdoc/zocdoc-mcp-server`, `main`)

- `src/ZocdocMcpServer.Mcp/Booking/{BookingWidgetPolicy,BookingResponseBuilder,BookAppointmentHandler}.cs`.
- `Configuration/{McpClientConfig,McpClientsOptions,ClientProfilePolicyConfig}.cs`.
- `WidgetModels.cs` (:27, :46-54, :64-66), `WidgetAssetService.cs` (:33, :50-51), `McpControllerBase.cs` (:1365-1425), `ToolRegistry.cs` (:81-86), `McpProtocol.cs` (:138-161).
- `appsettings.json` (:91-100), `appsettings.Production.json`.
- `.claude/rules/{widgets,booking,client-config}.md`.
- `docs/superpowers/specs/2026-10-23-book-appointment-tool-design.md`, `2026-11-02-mcp-v2-patient-token-exchange-design.md`, `2026-10-14-client-ui-capability-design.md`.

**Not read:** search-tool output schemas, the CSP emitter, `McpV2PatientTokenProvider`, the `zd-booking-confirmation` wording, the source of `zd-sign-in`, `zd-patient-form` and `zd-appointment`, and the server's local-testing docs.
