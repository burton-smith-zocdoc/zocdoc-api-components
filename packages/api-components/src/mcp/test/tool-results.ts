import type {
  McpAvailabilityResult,
  McpBookingResult,
  McpFindCareResult,
  McpSearchProvidersResult,
} from '../types.js';

/**
 * Synthetic MCP tool results, hand-built from the server's C# models — not recorded. No tool result
 * has been captured from a running server; when one is, it replaces these the way
 * `client/__fixtures__` holds recorded API bodies.
 *
 * Every name, address and id is invented and sandbox-flavoured (PHI-002, TEST-003). The ZIP is the
 * documented test ZIP 11201.
 */

export const PL_IN_PERSON = 'pr_sandbox-provider-1|lo_sandbox-location-1';
export const PL_VIRTUAL = 'pr_sandbox-provider-2|lo_sandbox-location-2';
export const VISIT_REASON = 'pc_sandbox-visit-reason';

/** A grey circle, inline, so nothing that renders these fixtures makes an outbound request (PHI-003). */
export const PHOTO =
  'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"%3E%3Crect width="64" height="64" fill="%23d8d8d8"/%3E%3C/svg%3E';

/** `searchProviders` — `SearchProviderLocationsResponse`. */
export const SEARCH_PROVIDERS: McpSearchProvidersResult = {
  visitReasonId: VISIT_REASON,
  providerLocations: [
    {
      providerLocationId: PL_IN_PERSON,
      provider: {
        name: 'Ada Testerson, MD',
        specialty: 'Primary Care Physician',
        firstName: 'Ada',
        lastName: 'Testerson',
        title: 'MD',
        fullName: 'Ada Testerson',
        defaultVisitReasonId: VISIT_REASON,
        providerPhotoUrl: PHOTO,
      },
      location: { address: '1 Sandbox Plaza, Brooklyn, NY 11201', type: 'physical' },
      practice: { name: 'Sandbox Health Partners' },
      rating: 4.8,
      reviewCount: 120,
      firstAvailabilityDate: '2026-12-01',
      distanceMiles: 0.8,
      inNetwork: true,
    },
    {
      providerLocationId: PL_VIRTUAL,
      provider: { name: 'Sandbox Video Clinic', specialty: 'Primary Care Physician' },
      location: { address: '', type: 'virtual' },
      practice: null,
      inNetwork: false,
    },
    // Dropped: the id doesn't match the server's composite pattern.
    { providerLocationId: 'not-a-provider-location', provider: { name: 'Dropped' } },
  ],
  totalCount: 42,
  filteredCount: 3,
  offset: 0,
  limit: 10,
};

/** `searchAppointments` — `GetAvailabilityResponse` with inline provider identity. */
export const SEARCH_APPOINTMENTS: McpAvailabilityResult = {
  visitReasonId: VISIT_REASON,
  totalTimeslots: 3,
  availability: [
    {
      providerLocationId: PL_IN_PERSON,
      visitReasonId: VISIT_REASON,
      timeslots: [
        {
          startTime: '2026-12-01T09:00:00-05:00',
          bookingUrl: 'https://www.zocdoc.com/booking/sandbox-slot-1',
        },
        {
          startTime: '2026-12-01T23:30:00-05:00',
          bookingUrl: 'https://www.zocdoc.com/booking/sandbox-slot-2',
        },
      ],
      count: 2,
      providerName: 'Ada Testerson, MD',
      specialty: 'Primary Care Physician',
      practiceName: 'Sandbox Health Partners',
      address: '1 Sandbox Plaza, Brooklyn, NY 11201',
      locationType: 'physical',
      providerPhotoUrl: PHOTO,
      profileUrl: 'https://www.zocdoc.com/doctor/sandbox-1',
      distanceMiles: 0.8,
      averageOverallRating: 4.8,
      inNetwork: true,
    },
    {
      providerLocationId: PL_VIRTUAL,
      timeslots: [{ startTime: '2026-12-02T10:15:00-08:00', bookingUrl: '' }],
      count: 1,
      providerName: 'Sandbox Video Clinic',
      locationType: 'virtual',
      address: 'NY',
    },
  ],
};

/** `searchProviderByName` — an entry whose times were never checked. */
export const UNCHECKED_AVAILABILITY: McpAvailabilityResult = {
  availability: [
    {
      providerLocationId: PL_IN_PERSON,
      timeslots: [],
      count: 0,
      availabilityChecked: false,
      providerName: 'Ada Testerson, MD',
    },
  ],
};

/** A `findCare` conversation id — the server's `^[0-9a-fA-F-]{36}(-[0-9a-fA-F])?$` shape, invented. */
export const CONVERSATION_ID = '00000000-0000-4000-8000-000000000000-0';

/**
 * `findCare` results turn — `FindCareResponse` wrapping the `GetAvailabilityResponse` that
 * `searchAppointments` returns. The server puts in-network providers first.
 */
export const FIND_CARE_RESULTS: McpFindCareResult = {
  status: 'results',
  conversationId: CONVERSATION_ID,
  searchedFor: 'Primary Care Physician',
  specialtyId: 'sp_sandbox-specialty',
  insurancePlanId: null,
  results: SEARCH_APPOINTMENTS,
  mcpSessionId: 'mcp_sandbox-session',
};

/** `findCare` question turn. Nothing in it is a list of providers. */
export const FIND_CARE_QUESTION: McpFindCareResult = {
  status: 'question',
  conversationId: CONVERSATION_ID,
  mcpSessionId: 'mcp_sandbox-session',
};

const SUMMARY = {
  providerId: 'pr_sandbox-provider-1',
  locationId: 'lo_sandbox-location-1',
  startTime: '2026-12-01T09:00:00-05:00',
  visitReasonId: VISIT_REASON,
  providerName: 'Ada Testerson, MD',
  isVirtual: false,
  location: '1 Sandbox Plaza, Brooklyn, NY 11201',
};

function booking(overrides: Partial<McpBookingResult>): McpBookingResult {
  return {
    bookingId: 'bk_sandbox-1',
    outcome: 'ready_to_book',
    notices: [],
    issues: [],
    summary: SUMMARY,
    missingFields: [],
    appointment: null,
    completeOnZocdocUrl: null,
    isRetryable: false,
    errorCode: null,
    mcpSessionId: 'mcp_sandbox-session',
    ...overrides,
  };
}

/** One `bookAppointment` result per outcome — `BookingToolResponse`. */
export const BOOKING = {
  ready_to_book: booking({}),
  needs_input: booking({
    outcome: 'needs_input',
    issues: [
      {
        code: 'patient_address_required',
        field: 'patient_address',
        resolution: 'agent_can_provide',
        message: 'This appointment requires an address.',
        nextStep: 'ask_patient',
      },
    ],
    missingFields: ['patientAddress'],
  }),
  slot_unavailable: booking({ outcome: 'slot_unavailable' }),
  requires_zocdoc: booking({
    outcome: 'requires_zocdoc',
    completeOnZocdocUrl: 'https://www.zocdoc.com/booking/sandbox-complete',
  }),
  cannot_book: booking({ outcome: 'cannot_book' }),
  // The server nulls the link on pending; this one breaks that rule to prove the mapper enforces it.
  pending: booking({
    outcome: 'pending',
    completeOnZocdocUrl: 'https://www.zocdoc.com/booking/sandbox-complete',
  }),
  booked: booking({
    outcome: 'booked',
    appointment: { appointmentId: 'ap_sandbox-1', startTime: '2026-12-01T09:00:00-05:00' },
  }),
  failed: booking({ outcome: 'failed', isRetryable: true, errorCode: 'NETWORK_ERROR' }),
} as const satisfies Record<string, McpBookingResult>;
