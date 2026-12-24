import type {
  AvailabilitySlot,
  InsuranceAcceptance,
  ProviderLocation,
  ProviderLocationAvailability,
  ProviderLocationType,
} from '../client/types.js';
import type {
  McpAvailabilityResult,
  McpFindCareResult,
  McpProviderAvailability,
  McpProviderLocation,
  McpSearchProvidersResult,
  McpTimeslot,
} from './types.js';

/**
 * Tool results → the wire types the components render.
 *
 * The MCP server's DTOs carry the public API's fields in camelCase, but thinner: an address is one
 * preformatted line, there is no practice id, and a location's type is EDAS's `physical`/`virtual`
 * rather than the API's `in_person_provider`/`virtual_provider`. Each mapper builds only what the
 * DTO actually says and leaves the rest absent, so a component falls back to its own "not known"
 * rendering rather than to an invented value.
 *
 * Explicit field by field rather than a generic deep case conversion, so a field the server adds
 * later never reaches a component unreviewed.
 *
 * Pure: no network, no logging, no globals (PHI-001, PHI-003).
 */

/** The server's `ProviderLocationId.Pattern`. */
const PROVIDER_LOCATION_ID = /^(pr_[a-zA-Z0-9_-]+)\|lo_[a-zA-Z0-9_-]+$/;

/** EDAS's location type, as the server copies it, onto the API's. */
const LOCATION_TYPES: Readonly<Record<string, ProviderLocationType>> = {
  physical: 'in_person_provider',
  virtual: 'virtual_provider',
};

function text(value: string | null | undefined): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

function finiteNumber(value: number | null | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * `inNetwork` is answered relative to the plan the search was made with, exactly as
 * `accepts_patient_insurance` is, so the two map one to one. Absent means the search named no plan,
 * which the components already treat as "don't show a network line".
 */
function acceptance(inNetwork: boolean | null | undefined): InsuranceAcceptance | undefined {
  if (inNetwork === true) return 'accepted';
  if (inNetwork === false) return 'not_accepted';
  return undefined;
}

/** The provider half of the composite id, or `undefined` for one that doesn't match the server's pattern. */
function providerIdOf(providerLocationId: string | undefined): string | undefined {
  return providerLocationId ? PROVIDER_LOCATION_ID.exec(providerLocationId)?.[1] : undefined;
}

interface LocationFields {
  providerLocationId: string;
  providerId: string;
  locationType: string | null | undefined;
  address: string | null | undefined;
  distanceMiles: number | null | undefined;
  inNetwork: boolean | null | undefined;
  practiceName: string | null | undefined;
}

/**
 * The location-level fields both DTO shapes share.
 *
 * A virtual location gets no `location`: the server's one address line is meaningless for a video
 * visit, and `providerLocationLine` renders "Video visit" from the type alone. The one-line address
 * goes into `address1`, the only `Location` field that can hold it whole — `providerAddress` joins
 * the parts it finds, so a lone `address1` renders unchanged.
 */
function locationFields(fields: LocationFields): Omit<ProviderLocation, 'provider'> {
  const type = fields.locationType ? LOCATION_TYPES[fields.locationType] : undefined;
  const address = text(fields.address);
  const distance = finiteNumber(fields.distanceMiles);
  const accepts = acceptance(fields.inNetwork);
  const practiceName = text(fields.practiceName);

  return {
    provider_location_id: fields.providerLocationId,
    ...(type && { provider_location_type: type }),
    ...(accepts && { accepts_patient_insurance: accepts }),
    ...(type !== 'virtual_provider' &&
      (address || distance !== undefined) && {
        location: {
          ...(address && { address1: address }),
          ...(distance !== undefined && { distance_to_patient_mi: distance }),
        },
      }),
    // The server sends no practice id. Only the name is ever rendered, so an empty id is safer than
    // dropping a name the card falls back to when a provider has none.
    ...(practiceName && { practice: { practice_id: '', practice_name: practiceName } }),
  };
}

/**
 * One `searchProviders` entry as a `ProviderLocation`, or `undefined` when it has no usable id —
 * every component keys on `provider_location_id`, and `bookAppointment` would reject the entry anyway.
 *
 * `rating`, `reviewCount` and `additionalProviderLocations` have no wire field and are dropped. Read
 * them from the DTO directly if a card needs them.
 */
export function toProviderLocation(dto: McpProviderLocation): ProviderLocation | undefined {
  const providerLocationId = dto.providerLocationId;
  const providerId = providerIdOf(providerLocationId);
  if (!providerLocationId || !providerId) return undefined;

  const provider = dto.provider ?? {};
  const specialty = text(provider.specialty);
  const fullName = text(provider.fullName) ?? text(provider.name);
  const firstAvailability = text(dto.firstAvailabilityDate);

  return {
    ...locationFields({
      providerLocationId,
      providerId,
      locationType: dto.location?.type,
      address: dto.location?.address,
      distanceMiles: dto.distanceMiles,
      inNetwork: dto.inNetwork,
      practiceName: dto.practice?.name,
    }),
    ...(firstAvailability && { first_availability_date_in_provider_local_time: firstAvailability }),
    provider: {
      provider_id: providerId,
      ...(fullName && { full_name: fullName }),
      ...(text(provider.firstName) && { first_name: provider.firstName! }),
      ...(text(provider.lastName) && { last_name: provider.lastName! }),
      ...(text(provider.title) && { title: provider.title! }),
      ...(text(provider.genderIdentity) && { gender_identity: provider.genderIdentity! }),
      ...(specialty && { specialties: [specialty] }),
      ...(text(provider.defaultVisitReasonId) && {
        default_visit_reason_id: provider.defaultVisitReasonId!,
      }),
      ...(text(provider.providerPhotoUrl) && { provider_photo_url: provider.providerPhotoUrl! }),
    },
  };
}

/**
 * The provider an availability entry describes, for results that carry identity inline instead of
 * alongside a `providerLocations` list — `searchAppointments` and `findCare`'s results turn.
 *
 * `undefined` for an entry with no usable id, and for one with no `providerName`: the server omits
 * the identity fields on some paths (`getAppointmentAvailability`'s original handler, and every
 * Gemini response), and a card with no name is worse than no card.
 */
export function toProviderLocationFromAvailability(
  entry: McpProviderAvailability
): ProviderLocation | undefined {
  const providerLocationId = entry.providerLocationId;
  const providerId = providerIdOf(providerLocationId);
  const name = text(entry.providerName);
  if (!providerLocationId || !providerId || !name) return undefined;

  const specialty = text(entry.specialty);

  return {
    ...locationFields({
      providerLocationId,
      providerId,
      locationType: entry.locationType,
      address: entry.address,
      distanceMiles: entry.distanceMiles,
      inNetwork: entry.inNetwork,
      practiceName: entry.practiceName,
    }),
    provider: {
      provider_id: providerId,
      full_name: name,
      ...(specialty && { specialties: [specialty] }),
      ...(text(entry.visitReasonId) && { default_visit_reason_id: entry.visitReasonId! }),
      ...(text(entry.providerPhotoUrl) && { provider_photo_url: entry.providerPhotoUrl! }),
      ...(text(entry.profileUrl) && { profile_url: entry.profileUrl! }),
    },
  };
}

/**
 * `startTime` passes through byte for byte. It carries the provider's own offset, the components
 * render it in the provider's wall clock (`providerLocalTime`), and `bookAppointment` takes it back
 * unchanged — re-serialising it through a `Date` would book a different time.
 */
function toSlot(
  slot: McpTimeslot,
  visitReasonId: string | undefined
): AvailabilitySlot | undefined {
  const startTime = text(slot.startTime);
  if (!startTime) return undefined;
  const bookingUrl = text(slot.bookingUrl);
  return {
    start_time: startTime,
    ...(visitReasonId && { visit_reason_id: visitReasonId }),
    ...(bookingUrl && { booking_url: bookingUrl }),
  };
}

/**
 * One availability entry as the API's `ProviderLocationAvailability`, or `undefined` when it has no
 * id, or when the server says its times were never checked (`availabilityChecked: false`) — an empty
 * `timeslots` there means "unknown", and passing it on would render as "no openings".
 *
 * `fallbackVisitReasonId` is the result's root `visitReasonId`, which covers every entry when the
 * entry carries none of its own.
 */
export function toAvailability(
  entry: McpProviderAvailability,
  fallbackVisitReasonId?: string | null
): ProviderLocationAvailability | undefined {
  const providerLocationId = entry.providerLocationId;
  if (!providerLocationId || !providerIdOf(providerLocationId)) return undefined;
  if (entry.availabilityChecked === false) return undefined;

  const visitReasonId = text(entry.visitReasonId) ?? text(fallbackVisitReasonId);
  const timeslots = (entry.timeslots ?? []).flatMap((slot) => toSlot(slot, visitReasonId) ?? []);

  return {
    provider_location_id: providerLocationId,
    first_availability: timeslots[0] ?? null,
    timeslots,
  };
}

/** What `zd-provider-results` takes, built from one tool result. */
export interface ProviderResultsData {
  providers: ProviderLocation[];
  /** `undefined` when the result had no availability at all, which the component reads as "not loaded". */
  availability: ProviderLocationAvailability[] | undefined;
  totalCount: number;
  visitReasonId: string | undefined;
}

/** A `searchProviders` result. It carries no times; fetch them with an availability tool. */
export function fromSearchProviders(result: McpSearchProvidersResult): ProviderResultsData {
  const providers = (result.providerLocations ?? []).flatMap(
    (dto) => toProviderLocation(dto) ?? []
  );
  return {
    providers,
    availability: undefined,
    totalCount: finiteNumber(result.totalCount) ?? providers.length,
    visitReasonId: text(result.visitReasonId),
  };
}

/**
 * A `searchAppointments` or `getAppointmentAvailability` result — the shape `findCare`'s results
 * turn also carries.
 *
 * The result has no total, so `totalCount` is the number of providers it holds. An entry with no
 * inline identity yields availability but no provider; pair it with providers you already hold.
 */
export function fromAvailabilityResult(result: McpAvailabilityResult): ProviderResultsData {
  const entries = result.availability ?? [];
  const providers = entries.flatMap((entry) => toProviderLocationFromAvailability(entry) ?? []);
  return {
    providers,
    availability: entries.flatMap((entry) => toAvailability(entry, result.visitReasonId) ?? []),
    totalCount: providers.length,
    visitReasonId: text(result.visitReasonId),
  };
}

/**
 * A `findCare` turn, or `undefined` for any turn that isn't results — a question, a request for a
 * ZIP, or a crisis message, none of which is a list of providers.
 *
 * The results turn wraps the same `GetAvailabilityResponse` that `searchAppointments` returns, so
 * this reads it exactly as {@link fromAvailabilityResult} does, keeping the server's
 * in-network-first order.
 */
export function fromFindCareResult(
  result: McpFindCareResult | null | undefined
): ProviderResultsData | undefined {
  if (result?.status !== 'results' || !result.results) return undefined;
  return fromAvailabilityResult(result.results);
}
