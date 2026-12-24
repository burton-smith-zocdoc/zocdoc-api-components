import { describe, expect, it } from 'vitest';
import {
  CONVERSATION_ID,
  FIND_CARE_QUESTION,
  FIND_CARE_RESULTS,
  PL_IN_PERSON,
  PL_VIRTUAL,
  SEARCH_APPOINTMENTS,
  SEARCH_PROVIDERS,
  VISIT_REASON,
} from '../test/tool-results.js';
import { fromAvailabilityResult, fromSearchProviders } from '../map.js';
import {
  availabilityRequestToolCall,
  findCareSource,
  pageChangeToolCall,
  slotSelectToolCall,
  windowChangeToolCall,
  type McpResultsContext,
} from '../tool-calls.js';

const SESSION = 'mcp_sandbox-session';
const WEEK = { startDate: '2026-12-01', endDate: '2026-12-07' };

const appointments = fromAvailabilityResult(SEARCH_APPOINTMENTS);
const providers = fromSearchProviders(SEARCH_PROVIDERS);

const SEARCH_ARGS = { location: '11201', visitReasonId: VISIT_REASON, limit: 5 };

describe('windowChangeToolCall', () => {
  it('asks findCare again in the same conversation with only the new dates', () => {
    const call = windowChangeToolCall(WEEK, {
      source: { tool: 'findCare', conversationId: CONVERSATION_ID },
      data: appointments,
      mcpSessionId: SESSION,
    });
    expect(call).toEqual({
      name: 'findCare',
      arguments: {
        conversationId: CONVERSATION_ID,
        startDate: '2026-12-01',
        numDays: 7,
        mcpSessionId: SESSION,
      },
    });
  });

  it('repeats a searchAppointments search with the new window, keeping its other arguments', () => {
    const call = windowChangeToolCall(WEEK, {
      source: {
        tool: 'searchAppointments',
        arguments: { ...SEARCH_ARGS, offset: 5, mcpSessionId: 'mcp_stale' },
      },
      data: appointments,
      mcpSessionId: SESSION,
    });
    expect(call).toEqual({
      name: 'searchAppointments',
      arguments: {
        ...SEARCH_ARGS,
        offset: 5,
        startDate: '2026-12-01',
        numDays: 7,
        mcpSessionId: SESSION,
      },
    });
  });

  it('sends a searchProviders window to getAppointmentAvailability for the providers on screen', () => {
    const call = windowChangeToolCall(WEEK, {
      source: { tool: 'searchProviders', arguments: SEARCH_ARGS },
      data: providers,
    });
    expect(call).toEqual({
      name: 'getAppointmentAvailability',
      arguments: {
        providerLocationIds: [PL_IN_PERSON, PL_VIRTUAL],
        visitReasonId: VISIT_REASON,
        startDate: '2026-12-01',
        numDays: 7,
      },
    });
  });

  it('sends at most 20 provider location ids', () => {
    const many = Array.from({ length: 25 }, (_, i) => ({
      ...providers.providers[0]!,
      provider_location_id: `pr_sandbox-${i}|lo_sandbox-${i}`,
    }));
    const call = windowChangeToolCall(WEEK, {
      source: { tool: 'getAppointmentAvailability' },
      data: { ...providers, providers: many },
    });
    expect(call?.arguments.providerLocationIds).toHaveLength(20);
  });

  it('gives no call without a visit reason, which getAppointmentAvailability requires', () => {
    const call = windowChangeToolCall(WEEK, {
      source: { tool: 'searchProviders', arguments: {} },
      data: { ...providers, visitReasonId: undefined },
    });
    expect(call).toBeUndefined();
  });

  it('caps the window at 14 days and counts across a DST change exactly', () => {
    const context: McpResultsContext = {
      source: { tool: 'findCare', conversationId: CONVERSATION_ID },
      data: appointments,
    };
    expect(
      windowChangeToolCall({ startDate: '2026-12-01', endDate: '2026-12-31' }, context)?.arguments
        .numDays
    ).toBe(14);
    expect(
      windowChangeToolCall({ startDate: '2026-11-01', endDate: '2026-11-03' }, context)?.arguments
        .numDays
    ).toBe(3);
    expect(
      windowChangeToolCall({ startDate: '2026-12-01', endDate: '2026-12-01' }, context)?.arguments
        .numDays
    ).toBe(1);
  });

  it('gives no call for a malformed or backwards window', () => {
    const context: McpResultsContext = {
      source: { tool: 'findCare', conversationId: CONVERSATION_ID },
      data: appointments,
    };
    expect(
      windowChangeToolCall({ startDate: '12/01/2026', endDate: '2026-12-07' }, context)
    ).toBeUndefined();
    expect(
      windowChangeToolCall({ startDate: '2026-12-07', endDate: '2026-12-01' }, context)
    ).toBeUndefined();
  });
});

describe('pageChangeToolCall', () => {
  it('repeats the search at the page offset, using the original limit', () => {
    const call = pageChangeToolCall(
      { page: 2 },
      {
        source: { tool: 'searchProviders', arguments: { ...SEARCH_ARGS, offset: 0 } },
        data: providers,
        mcpSessionId: SESSION,
      }
    );
    expect(call).toEqual({
      name: 'searchProviders',
      arguments: { ...SEARCH_ARGS, limit: 5, offset: 10, mcpSessionId: SESSION },
    });
  });

  it("falls back to each tool's server default limit", () => {
    const args = { location: '11201' };
    expect(
      pageChangeToolCall(
        { page: 1 },
        { source: { tool: 'searchProviders', arguments: args }, data: providers }
      )?.arguments
    ).toMatchObject({ limit: 20, offset: 20 });
    expect(
      pageChangeToolCall(
        { page: 1 },
        { source: { tool: 'searchAppointments', arguments: args }, data: appointments }
      )?.arguments
    ).toMatchObject({ limit: 5, offset: 5 });
  });

  it('gives no call for tools without paging', () => {
    expect(
      pageChangeToolCall(
        { page: 1 },
        { source: { tool: 'findCare', conversationId: CONVERSATION_ID }, data: appointments }
      )
    ).toBeUndefined();
    expect(
      pageChangeToolCall(
        { page: 1 },
        { source: { tool: 'getAppointmentAvailability' }, data: appointments }
      )
    ).toBeUndefined();
  });

  it('gives no call for a negative or fractional page', () => {
    const context: McpResultsContext = {
      source: { tool: 'searchProviders', arguments: SEARCH_ARGS },
      data: providers,
    };
    expect(pageChangeToolCall({ page: -1 }, context)).toBeUndefined();
    expect(pageChangeToolCall({ page: 1.5 }, context)).toBeUndefined();
  });
});

describe('availabilityRequestToolCall', () => {
  const request = {
    providerLocationId: PL_IN_PERSON,
    visitReasonId: VISIT_REASON,
    patientType: 'new' as const,
    startDate: '2026-12-01',
    days: 30,
  };

  it("asks for one provider's times, capped at 14 days", () => {
    expect(
      availabilityRequestToolCall(request, { data: appointments, mcpSessionId: SESSION })
    ).toEqual({
      name: 'getAppointmentAvailability',
      arguments: {
        providerLocationIds: [PL_IN_PERSON],
        visitReasonId: VISIT_REASON,
        startDate: '2026-12-01',
        numDays: 14,
        mcpSessionId: SESSION,
      },
    });
  });

  it("falls back to the result's visit reason", () => {
    const call = availabilityRequestToolCall(
      { ...request, visitReasonId: undefined },
      { data: appointments }
    );
    expect(call?.arguments.visitReasonId).toBe(VISIT_REASON);
  });

  it('gives no call for an existing patient, since the tool only answers for new ones', () => {
    expect(
      availabilityRequestToolCall({ ...request, patientType: 'existing' }, { data: appointments })
    ).toBeUndefined();
  });
});

describe('slotSelectToolCall', () => {
  const slot = { providerLocationId: PL_IN_PERSON, startTime: '2026-12-01T09:00:00-05:00' };

  it("prepares a booking with the slot's own visit reason and the time unchanged", () => {
    expect(slotSelectToolCall(slot, { data: appointments, mcpSessionId: SESSION })).toEqual({
      name: 'bookAppointment',
      arguments: {
        providerLocationId: PL_IN_PERSON,
        visitReasonId: VISIT_REASON,
        startTime: '2026-12-01T09:00:00-05:00',
        mcpSessionId: SESSION,
      },
    });
  });

  it("prefers the slot's visit reason over the result's", () => {
    const data = {
      ...appointments,
      visitReasonId: 'pc_sandbox-root',
      availability: [
        {
          provider_location_id: PL_IN_PERSON,
          first_availability: null,
          timeslots: [{ start_time: slot.startTime, visit_reason_id: 'pc_sandbox-entry' }],
        },
      ],
    };
    expect(slotSelectToolCall(slot, { data })?.arguments.visitReasonId).toBe('pc_sandbox-entry');
  });

  it('gives no call without any visit reason', () => {
    expect(
      slotSelectToolCall(slot, { data: { ...providers, visitReasonId: undefined } })
    ).toBeUndefined();
  });

  it('never confirms', () => {
    expect(slotSelectToolCall(slot, { data: appointments })?.arguments).not.toHaveProperty(
      'confirm'
    );
  });
});

describe('findCareSource', () => {
  it('answers events from a results turn in the same conversation', () => {
    expect(findCareSource(FIND_CARE_RESULTS)).toEqual({
      tool: 'findCare',
      conversationId: CONVERSATION_ID,
    });
  });

  it('gives no source for a turn without results', () => {
    expect(findCareSource(FIND_CARE_QUESTION)).toBeUndefined();
    expect(findCareSource(undefined)).toBeUndefined();
  });
});
