import type { AppointmentStatus } from '../client/types.js';
import { isZocdocHost } from '../utilities/handoff.js';
import { parseHttpsUrl } from '../utilities/https-url.js';
import { MCP_BOOKING_OUTCOMES, type McpBookingOutcome, type McpBookingResult } from './types.js';

/**
 * `bookAppointment`'s two calls, and what a widget should do with each result.
 *
 * The server owns booking: patient identity comes from the exchanged token, never from arguments,
 * and consent is the prepare → summary → `confirm: true` sequence. This module only builds the
 * arguments and reads the outcome; it never decides to confirm.
 */

export const BOOK_APPOINTMENT_TOOL = 'bookAppointment';

/** What a slot pick gives the prepare call. Names match the tool's input schema. */
export interface PrepareBookingInput {
  providerLocationId: string;
  visitReasonId: string;
  /** The slot's `start_time`, exactly as the tool result gave it. */
  startTime: string;
  /** Echo of the result's `mcpSessionId`, so the call stays in the chat's session. */
  mcpSessionId?: string;
}

/**
 * Arguments for the prepare call. It books nothing: it creates booking state and answers with what
 * the patient must confirm or supply.
 *
 * Insurance, address and acknowledgements are deliberately not parameters here. The server asks for
 * each through `needs_input` with the exact field it wants, and those values are the patient's own —
 * a widget collects them in response to an issue, not up front.
 */
export function prepareBookingArgs(input: PrepareBookingInput): Record<string, unknown> {
  return {
    providerLocationId: input.providerLocationId,
    visitReasonId: input.visitReasonId,
    startTime: input.startTime,
    ...(input.mcpSessionId && { mcpSessionId: input.mcpSessionId }),
  };
}

/**
 * Arguments for the confirm call: the booking id and `confirm: true`, and nothing else — the server
 * rejects a confirm that tries to change the booking.
 *
 * Call this only from an explicit patient action on a `ready_to_book` result. Re-sending it while
 * `pending` is safe (submit is idempotent per `bookingId`); re-sending after an unknown outcome is
 * not something to do automatically.
 */
export function confirmBookingArgs(
  bookingId: string,
  mcpSessionId?: string
): Record<string, unknown> {
  return { bookingId, confirm: true, ...(mcpSessionId && { mcpSessionId }) };
}

/**
 * What the widget should show for a booking result.
 *
 * - `confirm` — show the summary and wait for the patient's yes.
 * - `ask` — the patient must supply or acknowledge something (`issues`, `missingFields`).
 * - `in_progress` — the booking was submitted and has no outcome yet. Not a success.
 * - `booked` — done; render `zd-booking-confirmation` with `confirmationStatus`.
 * - `choose_again` — this slot can't be booked; go back to the results.
 * - `handoff` — finish on zocdoc.com via `completeOnZocdocUrl`.
 * - `failed` — the booking was not made.
 * - `unknown` — the result isn't one this version understands. Show nothing that claims an outcome.
 */
export type BookingView =
  | 'confirm'
  | 'ask'
  | 'in_progress'
  | 'booked'
  | 'choose_again'
  | 'handoff'
  | 'failed'
  | 'unknown';

const VIEWS = {
  ready_to_book: 'confirm',
  needs_input: 'ask',
  pending: 'in_progress',
  booked: 'booked',
  slot_unavailable: 'choose_again',
  cannot_book: 'choose_again',
  requires_zocdoc: 'handoff',
  failed: 'failed',
} as const satisfies Record<McpBookingOutcome, BookingView>;

function isOutcome(value: unknown): value is McpBookingOutcome {
  return (MCP_BOOKING_OUTCOMES as readonly unknown[]).includes(value);
}

/** The classified result. Carries ids and codes only — never the summary or any patient value. */
export interface BookingState {
  view: BookingView;
  outcome: McpBookingOutcome | undefined;
  bookingId: string | undefined;
  /**
   * The status to give `zd-booking-confirmation`, set only for `booked`.
   *
   * Server `pending` is **not** `pending_booking`. `pending_booking` is the API's "the request was
   * sent and the practice has to accept it" — a finished attempt. Server `pending` is "submitted,
   * no answer yet", and rendering the request-sent wording for it would tell the patient more than
   * anyone knows.
   */
  confirmationStatus: AppointmentStatus | undefined;
  appointmentId: string | undefined;
  /** Only for `handoff` and non-retryable `failed`; never while `in_progress` (the server's double-booking guard). */
  completeOnZocdocUrl: string | undefined;
  isRetryable: boolean;
  errorCode: string | undefined;
}

/**
 * Classifies a `bookAppointment` result.
 *
 * Defensive by design: the value came across `postMessage`. Anything malformed or unrecognised is
 * `unknown`, never `failed` (which would invite a retry that could book twice) and never `booked`.
 */
export function bookingState(result: McpBookingResult | null | undefined): BookingState {
  const outcome = isOutcome(result?.outcome) ? result.outcome : undefined;
  const view: BookingView = outcome ? VIEWS[outcome] : 'unknown';
  const appointmentId = view === 'booked' ? result?.appointment?.appointmentId : undefined;
  const url = result?.completeOnZocdocUrl;

  return {
    // A `booked` result with no appointment id is not one we can show as booked.
    view: view === 'booked' && !appointmentId ? 'unknown' : view,
    outcome,
    bookingId: result?.bookingId || undefined,
    confirmationStatus: view === 'booked' && appointmentId ? 'confirmed' : undefined,
    appointmentId: appointmentId || undefined,
    completeOnZocdocUrl:
      view !== 'in_progress' && typeof url === 'string' && isZocdocHttps(url) ? url : undefined,
    isRetryable: result?.isRetryable === true,
    errorCode: result?.errorCode || undefined,
  };
}

/** The server promises an absolute `https://www.zocdoc.com` URL; anything else is not followed. */
function isZocdocHttps(url: string): boolean {
  const parsed = parseHttpsUrl(url);
  return !!parsed && isZocdocHost(parsed.hostname) && !parsed.username && !parsed.password;
}

/**
 * What a widget may tell the model about a booking: the outcome and ids, nothing the patient typed
 * or confirmed. Use it for `ui/update-model-context` instead of passing the result itself, whose
 * `summary` and (for widget clients) `patient` are PHI.
 */
export function bookingModelContext(state: BookingState): Record<string, unknown> {
  return {
    tool: BOOK_APPOINTMENT_TOOL,
    outcome: state.outcome ?? 'unknown',
    ...(state.bookingId && { bookingId: state.bookingId }),
    ...(state.appointmentId && { appointmentId: state.appointmentId }),
    ...(state.errorCode && { errorCode: state.errorCode }),
  };
}
