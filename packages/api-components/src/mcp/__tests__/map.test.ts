import { describe, expect, it } from 'vitest';
import {
  providerAddress,
  providerHeading,
  providerLocationLine,
} from '../../utilities/provider-summary.js';
import {
  FIND_CARE_QUESTION,
  FIND_CARE_RESULTS,
  PHOTO,
  PL_IN_PERSON,
  PL_VIRTUAL,
  SEARCH_APPOINTMENTS,
  SEARCH_PROVIDERS,
  UNCHECKED_AVAILABILITY,
  VISIT_REASON,
} from '../test/tool-results.js';
import {
  fromAvailabilityResult,
  fromFindCareResult,
  fromSearchProviders,
  toAvailability,
  toProviderLocation,
  toProviderLocationFromAvailability,
} from '../map.js';

describe('fromSearchProviders', () => {
  const data = fromSearchProviders(SEARCH_PROVIDERS);

  it('keeps entries with a composite id and drops the rest', () => {
    expect(data.providers.map((p) => p.provider_location_id)).toEqual([PL_IN_PERSON, PL_VIRTUAL]);
  });

  it('takes the total from the result, not the page', () => {
    expect(data.totalCount).toBe(42);
    expect(data.visitReasonId).toBe(VISIT_REASON);
  });

  it('leaves availability undefined so components read it as not loaded', () => {
    expect(data.availability).toBeUndefined();
  });

  it('maps an in-person entry onto the wire fields the components read', () => {
    expect(data.providers[0]).toEqual({
      provider_location_id: PL_IN_PERSON,
      provider_location_type: 'in_person_provider',
      accepts_patient_insurance: 'accepted',
      location: { address1: '1 Sandbox Plaza, Brooklyn, NY 11201', distance_to_patient_mi: 0.8 },
      practice: { practice_id: '', practice_name: 'Sandbox Health Partners' },
      first_availability_date_in_provider_local_time: '2026-12-01',
      provider: {
        provider_id: 'pr_sandbox-provider-1',
        full_name: 'Ada Testerson',
        first_name: 'Ada',
        last_name: 'Testerson',
        title: 'MD',
        specialties: ['Primary Care Physician'],
        default_visit_reason_id: VISIT_REASON,
        provider_photo_url: PHOTO,
      },
    });
  });

  it('renders through the shared summary helpers unchanged', () => {
    const [inPerson, virtual] = data.providers;
    expect(providerHeading(inPerson!)).toBe('Ada Testerson, MD');
    expect(providerAddress(inPerson!)).toBe('1 Sandbox Plaza, Brooklyn, NY 11201');
    expect(providerLocationLine(virtual!)).toMatch(/^Video visit/);
  });

  it('gives a virtual location no address and falls back to the display name', () => {
    const virtual = data.providers[1]!;
    expect(virtual.location).toBeUndefined();
    expect(virtual.provider.full_name).toBe('Sandbox Video Clinic');
    expect(virtual.accepts_patient_insurance).toBe('not_accepted');
  });

  it('leaves network status absent when the search named no plan', () => {
    const mapped = toProviderLocation({
      providerLocationId: PL_IN_PERSON,
      provider: { name: 'X' },
    });
    expect(mapped).not.toHaveProperty('accepts_patient_insurance');
  });

  it('drops fields with no wire equivalent rather than inventing one', () => {
    const json = JSON.stringify(data.providers);
    expect(json).not.toMatch(/rating|reviewCount|inNetwork/);
  });
});

describe('fromAvailabilityResult', () => {
  const data = fromAvailabilityResult(SEARCH_APPOINTMENTS);

  it('builds providers from the inline identity', () => {
    expect(data.providers.map((p) => p.provider.full_name)).toEqual([
      'Ada Testerson, MD',
      'Sandbox Video Clinic',
    ]);
    expect(data.providers[0]!.provider.profile_url).toBe('https://www.zocdoc.com/doctor/sandbox-1');
    expect(data.totalCount).toBe(2);
  });

  it('passes startTime through byte for byte, offset and all', () => {
    expect(data.availability![0]!.timeslots!.map((s) => s.start_time)).toEqual([
      '2026-12-01T09:00:00-05:00',
      '2026-12-01T23:30:00-05:00',
    ]);
    expect(data.availability![1]!.timeslots![0]!.start_time).toBe('2026-12-02T10:15:00-08:00');
  });

  it('keeps the server booking URL and drops an empty one', () => {
    expect(data.availability![0]!.timeslots![0]!.booking_url).toBe(
      'https://www.zocdoc.com/booking/sandbox-slot-1'
    );
    expect(data.availability![1]!.timeslots![0]).not.toHaveProperty('booking_url');
  });

  it('falls back to the root visit reason for an entry with none', () => {
    expect(data.availability![1]!.timeslots![0]!.visit_reason_id).toBe(VISIT_REASON);
  });

  it('sets first_availability to the earliest slot', () => {
    expect(data.availability![0]!.first_availability?.start_time).toBe('2026-12-01T09:00:00-05:00');
  });

  it('does not report unchecked times as no openings', () => {
    expect(fromAvailabilityResult(UNCHECKED_AVAILABILITY).availability).toEqual([]);
  });

  it('reports a checked, empty entry as no openings', () => {
    expect(toAvailability({ providerLocationId: PL_IN_PERSON, timeslots: [] })).toEqual({
      provider_location_id: PL_IN_PERSON,
      first_availability: null,
      timeslots: [],
    });
  });

  it('yields no provider for an entry the server sent without identity', () => {
    expect(
      toProviderLocationFromAvailability({ providerLocationId: PL_IN_PERSON })
    ).toBeUndefined();
  });
});

describe('malformed input', () => {
  it('tolerates empty and missing results', () => {
    expect(fromSearchProviders({})).toEqual({
      providers: [],
      availability: undefined,
      totalCount: 0,
      visitReasonId: undefined,
    });
    expect(fromAvailabilityResult({}).availability).toEqual([]);
  });

  it('drops slots with no start time and ignores unknown location types', () => {
    const entry = toAvailability({
      providerLocationId: PL_IN_PERSON,
      timeslots: [{ startTime: '' }, {}, { startTime: '2026-12-01T09:00:00-05:00' }],
    });
    expect(entry?.timeslots).toHaveLength(1);

    const mapped = toProviderLocation({
      providerLocationId: PL_IN_PERSON,
      location: { type: 'hologram', address: 'Somewhere' },
    });
    expect(mapped).not.toHaveProperty('provider_location_type');
    expect(mapped?.location?.address1).toBe('Somewhere');
  });

  it('rejects an id that only looks composite', () => {
    expect(toProviderLocation({ providerLocationId: `${PL_IN_PERSON}\n` })).toBeUndefined();
    expect(toProviderLocation({ providerLocationId: 'pr_a|lo_b|lo_c' })).toBeUndefined();
  });
});

describe('fromFindCareResult', () => {
  it('reads a results turn exactly as the searchAppointments result it wraps', () => {
    expect(fromFindCareResult(FIND_CARE_RESULTS)).toEqual(
      fromAvailabilityResult(SEARCH_APPOINTMENTS)
    );
  });

  it('keeps the server order, in-network first', () => {
    expect(
      fromFindCareResult(FIND_CARE_RESULTS)?.providers.map((p) => p.provider_location_id)
    ).toEqual([PL_IN_PERSON, PL_VIRTUAL]);
  });

  it('gives nothing for a turn that is not results', () => {
    expect(fromFindCareResult(FIND_CARE_QUESTION)).toBeUndefined();
    expect(fromFindCareResult({ status: 'results', results: null })).toBeUndefined();
    expect(fromFindCareResult({ status: 'crisis', results: SEARCH_APPOINTMENTS })).toBeUndefined();
    expect(fromFindCareResult(undefined)).toBeUndefined();
  });
});
