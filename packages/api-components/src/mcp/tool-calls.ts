import type { AvailabilityWindowDetail } from '../components/events.js';
import type {
  AvailabilityRequestDetail,
  SlotSelectDetail,
} from '../components/availability-picker/availability-picker.js';
import type { PageChangeDetail } from '../components/provider-results/provider-results.js';
import { BOOK_APPOINTMENT_TOOL, prepareBookingArgs } from './booking.js';
import type { ProviderResultsData } from './map.js';
import type { McpFindCareResult } from './types.js';

/**
 * Component events → the `tools/call` that answers them.
 *
 * In a widget the components run in supplied mode: they never fetch, they emit what they need.
 * Each function here reads one event's `detail`, plus what the widget already knows about the
 * results on screen, and returns the `{ name, arguments }` for the widget's bridge to send — or
 * `undefined` when no tool can answer that event, which the widget should treat as "do nothing",
 * not as an error.
 *
 * Every function is pure: it sends nothing and logs nothing, and it never reads an event's
 * `detail` beyond the fields named (PHI-001). The imports above are type-only, so this module still
 * registers no custom elements.
 *
 * Argument names and limits follow the server's advertised input schemas
 * (`zocdoc-mcp-server/src/ZocdocMcpServer.Mcp/Handlers/*Handler.cs`).
 */

export const MCP_TOOLS = {
  findCare: 'findCare',
  searchProviders: 'searchProviders',
  searchAppointments: 'searchAppointments',
  getAppointmentAvailability: 'getAppointmentAvailability',
  bookAppointment: BOOK_APPOINTMENT_TOOL,
} as const;

export type McpToolName = (typeof MCP_TOOLS)[keyof typeof MCP_TOOLS];

/** One `tools/call` request, before the bridge wraps it in JSON-RPC. */
export interface McpToolCall {
  name: McpToolName;
  arguments: Record<string, unknown>;
}

/**
 * The tool call that produced the results on screen, which decides how an event is answered.
 *
 * - `findCare` — the guided search. Dates change by calling it again in the same conversation; it
 *   has no paging.
 * - `searchProviders` / `searchAppointments` — `arguments` are the ones the result came from,
 *   reused with a new `offset` or window so the rest of the search stays the same.
 * - `getAppointmentAvailability` — times for providers the widget already holds.
 */
export type McpResultsSource =
  | { tool: typeof MCP_TOOLS.findCare; conversationId: string }
  | {
      tool: typeof MCP_TOOLS.searchProviders | typeof MCP_TOOLS.searchAppointments;
      arguments: Record<string, unknown>;
    }
  | { tool: typeof MCP_TOOLS.getAppointmentAvailability };

/** What the widget knows about the results on screen. */
export interface McpResultsContext {
  source: McpResultsSource;
  /** The mapped result the components are rendering. */
  data: ProviderResultsData;
  /** The result's `mcpSessionId`, echoed so each call stays in the chat's session. */
  mcpSessionId?: string;
}

/** The server's `limit` default for each paged tool, used when the original call didn't set one. */
const DEFAULT_LIMITS = { searchProviders: 20, searchAppointments: 5 } as const;

/** `getAppointmentAvailability` takes at most this many `providerLocationIds`. */
const MAX_PROVIDER_LOCATION_IDS = 20;

/** `numDays` is 1–14 on every tool that takes it. */
const MAX_DAYS = 14;

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_DAY = 86_400_000;

/**
 * Days from `startDate` to `endDate`, both inclusive, clamped to what the tools accept. `undefined`
 * for a malformed or backwards window. Calendar arithmetic only, at UTC midnight, so no zone or DST
 * shift can change the count.
 */
function dayCount({ startDate, endDate }: AvailabilityWindowDetail): number | undefined {
  if (!DAY_KEY.test(startDate) || !DAY_KEY.test(endDate)) return undefined;
  const start = Date.parse(`${startDate}T00:00:00Z`);
  const end = Date.parse(`${endDate}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return undefined;
  return Math.min(MAX_DAYS, Math.round((end - start) / MS_PER_DAY) + 1);
}

function withSession(
  args: Record<string, unknown>,
  mcpSessionId: string | undefined
): Record<string, unknown> {
  return mcpSessionId ? { ...args, mcpSessionId } : args;
}

/** A stale session id from the original arguments must not override the current one. */
function withoutSession(args: Record<string, unknown>): Record<string, unknown> {
  const { mcpSessionId: _dropped, ...rest } = args;
  return rest;
}

/**
 * Times for the given providers over a window, through `getAppointmentAvailability`.
 *
 * `undefined` without a visit reason, which the tool requires. Only the first 20 ids are sent, the
 * tool's limit; a card past that keeps whatever times it had.
 */
function availabilityCall(
  providerLocationIds: string[],
  visitReasonId: string | undefined,
  startDate: string,
  numDays: number,
  mcpSessionId: string | undefined
): McpToolCall | undefined {
  const ids = providerLocationIds.slice(0, MAX_PROVIDER_LOCATION_IDS);
  if (!visitReasonId || ids.length === 0) return undefined;
  return {
    name: MCP_TOOLS.getAppointmentAvailability,
    arguments: withSession(
      { providerLocationIds: ids, visitReasonId, startDate, numDays },
      mcpSessionId
    ),
  };
}

/**
 * `window-change` from `zd-provider-results` or `zd-availability-grid`: fetch the window it moved
 * onto.
 *
 * - `findCare` asks again in the same conversation with only the new dates, as the tool's
 *   description says to.
 * - `searchAppointments` repeats the search with the new window.
 * - `searchProviders` has no dates, so the window goes to `getAppointmentAvailability` for the
 *   providers on screen, as does a `getAppointmentAvailability` source.
 *
 * A window wider than 14 days asks for the first 14, the most any tool returns.
 */
export function windowChangeToolCall(
  detail: AvailabilityWindowDetail,
  context: McpResultsContext
): McpToolCall | undefined {
  const numDays = dayCount(detail);
  if (numDays === undefined) return undefined;
  const { startDate } = detail;
  const { source, data, mcpSessionId } = context;

  switch (source.tool) {
    case MCP_TOOLS.findCare:
      return {
        name: MCP_TOOLS.findCare,
        arguments: withSession(
          { conversationId: source.conversationId, startDate, numDays },
          mcpSessionId
        ),
      };
    case MCP_TOOLS.searchAppointments:
      return {
        name: MCP_TOOLS.searchAppointments,
        arguments: withSession(
          { ...withoutSession(source.arguments), startDate, numDays },
          mcpSessionId
        ),
      };
    case MCP_TOOLS.searchProviders:
    case MCP_TOOLS.getAppointmentAvailability:
      return availabilityCall(
        data.providers.map((provider) => provider.provider_location_id),
        data.visitReasonId,
        startDate,
        numDays,
        mcpSessionId
      );
  }
}

/**
 * `page-change` from `zd-provider-results`: repeat the search at the page's offset.
 *
 * Only `searchProviders` and `searchAppointments` page. `findCare` and
 * `getAppointmentAvailability` have no offset, so a page change from them gets `undefined` — set
 * `totalCount` to the providers on screen and the pager has nowhere to go.
 *
 * A `searchProviders` page carries no times. Follow its result with {@link windowChangeToolCall}
 * for the window on show.
 */
export function pageChangeToolCall(
  detail: PageChangeDetail,
  context: McpResultsContext
): McpToolCall | undefined {
  const { source, mcpSessionId } = context;
  if (source.tool !== MCP_TOOLS.searchProviders && source.tool !== MCP_TOOLS.searchAppointments) {
    return undefined;
  }
  if (!Number.isInteger(detail.page) || detail.page < 0) return undefined;

  const given = source.arguments.limit;
  const limit =
    typeof given === 'number' && Number.isInteger(given) && given > 0
      ? given
      : DEFAULT_LIMITS[source.tool];

  return {
    name: source.tool,
    arguments: withSession(
      { ...withoutSession(source.arguments), limit, offset: detail.page * limit },
      mcpSessionId
    ),
  };
}

/**
 * `availability-request` from a standalone `zd-availability-picker` with supplied `timeslots`: one
 * provider's times for the picker's window, through `getAppointmentAvailability`.
 *
 * `undefined` for existing patients. The tool always answers for a new patient, and showing a
 * returning patient new-patient times would offer slots they may not be able to book. Hide the
 * picker's patient-type control in a widget (`hide-patient-type`) so it never asks.
 */
export function availabilityRequestToolCall(
  detail: AvailabilityRequestDetail,
  context: Pick<McpResultsContext, 'data' | 'mcpSessionId'>
): McpToolCall | undefined {
  if (detail.patientType !== 'new') return undefined;
  if (!DAY_KEY.test(detail.startDate) || !Number.isInteger(detail.days) || detail.days < 1) {
    return undefined;
  }
  return availabilityCall(
    [detail.providerLocationId],
    detail.visitReasonId ?? context.data.visitReasonId,
    detail.startDate,
    Math.min(MAX_DAYS, detail.days),
    context.mcpSessionId
  );
}

/**
 * `slot-select` from `zd-provider-results`'s times dialog or a `zd-availability-picker`: the
 * `bookAppointment` prepare call for that time. It books nothing; confirming is a separate,
 * explicit patient action (`confirmBookingArgs`).
 *
 * The visit reason is the slot's own, from the availability entry it came from — the one the
 * server expects — and the result's root reason only when the slot has none. `undefined` when
 * neither exists, because the server would reject the call.
 */
export function slotSelectToolCall(
  detail: SlotSelectDetail,
  context: Pick<McpResultsContext, 'data' | 'mcpSessionId'>
): McpToolCall | undefined {
  const { data, mcpSessionId } = context;
  const slot = data.availability
    ?.find((entry) => entry.provider_location_id === detail.providerLocationId)
    ?.timeslots?.find((candidate) => candidate.start_time === detail.startTime);
  const visitReasonId = slot?.visit_reason_id ?? data.visitReasonId;
  if (!visitReasonId || !detail.providerLocationId || !detail.startTime) return undefined;

  return {
    name: MCP_TOOLS.bookAppointment,
    arguments: prepareBookingArgs({
      providerLocationId: detail.providerLocationId,
      visitReasonId,
      startTime: detail.startTime,
      mcpSessionId,
    }),
  };
}

/**
 * The source to answer events with after a `findCare` turn, or `undefined` for a turn without
 * results or a conversation id.
 */
export function findCareSource(
  result: McpFindCareResult | null | undefined
): McpResultsSource | undefined {
  if (result?.status !== 'results' || !result.results || !result.conversationId) return undefined;
  return { tool: MCP_TOOLS.findCare, conversationId: result.conversationId };
}
