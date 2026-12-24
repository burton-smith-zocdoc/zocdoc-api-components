/**
 * The tool results the Zocdoc MCP server returns as `structuredContent`, as this package reads them.
 *
 * Hand-mirrored from the server's C# models — there is no published `outputSchema` to generate
 * from. Each interface names its source so drift can be checked against it:
 * `zocdoc-mcp-server/src/ZocdocMcpServer.Mcp/Models/{ProviderLocationDto,GetAvailabilityModels,FindCareModels,BookingToolResponse}.cs`.
 *
 * **Every field is optional on purpose**, including ones the server marks `required`. These values
 * cross a `postMessage` boundary from a host page, so nothing about their shape is guaranteed at
 * runtime; the mappers treat a missing field as absent rather than trusting the type.
 *
 * Deliberately **absent**: the booking result's `patient` profile. The server includes it for
 * widget clients, but nothing in this package renders a patient, so the type gives a caller no way
 * to pass one through by accident (PHI-001).
 */

/** `ProviderDto`. The server's `name` is the display name, `fullName` the structured one. */
export interface McpProvider {
  name?: string;
  specialty?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  title?: string | null;
  fullName?: string | null;
  genderIdentity?: string | null;
  defaultVisitReasonId?: string | null;
  /** Absolute `https:` URL when present. */
  providerPhotoUrl?: string | null;
}

/** `LocationDto`. The address is one preformatted line, not its parts. */
export interface McpLocation {
  address?: string;
  /** EDAS's location type, `physical` or `virtual`, copied as is. */
  type?: string;
}

/** `ProviderLocationDto`, one entry of `searchProviders`' `providerLocations`. */
export interface McpProviderLocation {
  /** `pr_{id}|lo_{id}` — see the server's `ProviderLocationId.Pattern`. */
  providerLocationId?: string;
  provider?: McpProvider;
  location?: McpLocation;
  practice?: { name?: string | null } | null;
  rating?: number | null;
  reviewCount?: number | null;
  /** `YYYY-MM-DD`. */
  firstAvailabilityDate?: string | null;
  distanceMiles?: number | null;
  /** Relative to the plan the search was made with; absent when it had none. */
  inNetwork?: boolean | null;
  additionalProviderLocations?: McpProviderLocation[] | null;
}

/** `SearchProviderLocationsResponse`, the `searchProviders` result. */
export interface McpSearchProvidersResult {
  visitReasonId?: string | null;
  providerLocations?: McpProviderLocation[];
  totalCount?: number;
  filteredCount?: number;
  offset?: number;
  limit?: number;
}

/** `TimeslotDto`. */
export interface McpTimeslot {
  /** ISO-8601 carrying the provider's own UTC offset. Passed to `bookAppointment` unchanged. */
  startTime?: string;
  /** A server-minted zocdoc.com URL for this exact slot. */
  bookingUrl?: string;
}

/** `ProviderAvailability`, one entry of an availability result. */
export interface McpProviderAvailability {
  providerLocationId?: string;
  visitReasonId?: string | null;
  timeslots?: McpTimeslot[];
  count?: number;
  /** `false` means these times were not checked: an empty list is "unknown", not "none". */
  availabilityChecked?: boolean | null;
  providerName?: string | null;
  specialty?: string | null;
  practiceName?: string | null;
  address?: string | null;
  locationType?: string | null;
  providerPhotoUrl?: string | null;
  profileUrl?: string | null;
  distanceMiles?: number | null;
  averageOverallRating?: number | null;
  inNetwork?: boolean | null;
  additionalProviderLocations?: McpProviderAvailability[] | null;
}

/**
 * `GetAvailabilityResponse`, the shape `getAppointmentAvailability`, `searchAppointments` and
 * `searchProviderByName` share, and the `results` of a `findCare` results turn.
 */
export interface McpAvailabilityResult {
  visitReasonId?: string | null;
  availability?: McpProviderAvailability[];
  totalTimeslots?: number;
  summary?: string | null;
  insurancePlanId?: string | null;
}

/** `FindCareStatus`. Only `results` carries anything this package renders. */
export const MCP_FIND_CARE_STATUSES = ['question', 'results', 'location_needed', 'crisis'] as const;

export type McpFindCareStatus = (typeof MCP_FIND_CARE_STATUSES)[number];

/**
 * `FindCareResponse` (`Models/FindCareModels.cs`), one turn of the guided `findCare` conversation.
 *
 * Only the fields a results turn needs are mirrored. The triage turns' `question`, `nextCall` and
 * `message` drive the widget's own triage UI, which no component here renders, so they are left out
 * rather than typed and never read.
 */
export interface McpFindCareResult {
  status?: string;
  /** Echo it on the next `findCare` call to stay in the same conversation. */
  conversationId?: string;
  /** What the conversation settled on, as server-written text. */
  searchedFor?: string | null;
  specialtyId?: string | null;
  insurancePlanId?: string | null;
  insuranceCarrierId?: string | null;
  /** The availability for a results turn; absent on every other turn. In-network providers come first. */
  results?: McpAvailabilityResult | null;
  /** The chat's session id, added by the server to object-shaped results; echo it on every call. */
  mcpSessionId?: string;
}

/** `BookingCodeCatalog.Outcomes`. */
export const MCP_BOOKING_OUTCOMES = [
  'ready_to_book',
  'needs_input',
  'slot_unavailable',
  'requires_zocdoc',
  'cannot_book',
  'pending',
  'booked',
  'failed',
] as const;

export type McpBookingOutcome = (typeof MCP_BOOKING_OUTCOMES)[number];

/** `BookingIssue`. `message` is server-written patient-facing text; it holds no patient values. */
export interface McpBookingIssue {
  code?: string;
  field?: string | null;
  resolution?: string;
  message?: string;
  nextStep?: string;
}

/** `BookingSummary` — what the patient confirms. Never logged. */
export interface McpBookingSummary {
  providerId?: string;
  locationId?: string;
  startTime?: string;
  visitReasonId?: string;
  providerName?: string | null;
  providerPhotoUrl?: string | null;
  isVirtual?: boolean | null;
  /** The address of an in-person location, or the two-letter state of a virtual one. */
  location?: string | null;
  providerSpecialty?: string | null;
}

/** `BookingBlocked`. Server-written text; holds no patient data. */
export interface McpBookingBlocked {
  code?: string;
  title?: string;
  message?: string;
}

/** `BookingToolResponse`, the `bookAppointment` result for both modes, minus `patient`. */
export interface McpBookingResult {
  bookingId?: string;
  outcome?: string;
  notices?: { code?: string; message?: string }[];
  issues?: McpBookingIssue[];
  summary?: McpBookingSummary;
  /** Tool-input names of the fields the patient must supply. Names only, never values. */
  missingFields?: string[];
  /** Set only when the outcome is `booked`. */
  appointment?: { appointmentId?: string; startTime?: string } | null;
  /** An absolute `https://www.zocdoc.com` URL, or null. Always null while `pending`. */
  completeOnZocdocUrl?: string | null;
  isRetryable?: boolean;
  errorCode?: string | null;
  blocked?: McpBookingBlocked | null;
  /** The chat's session id; echo it on every call the widget makes. */
  mcpSessionId?: string;
}
