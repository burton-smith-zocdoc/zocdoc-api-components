import { describe, expect, it } from 'vitest';
import { BOOKING, PL_IN_PERSON, VISIT_REASON } from '../test/tool-results.js';
import {
  bookingModelContext,
  bookingState,
  confirmBookingArgs,
  prepareBookingArgs,
  type BookingView,
} from '../booking.js';
import type { McpBookingResult } from '../types.js';

describe('bookingState', () => {
  const expected: Record<keyof typeof BOOKING, BookingView> = {
    ready_to_book: 'confirm',
    needs_input: 'ask',
    pending: 'in_progress',
    booked: 'booked',
    slot_unavailable: 'choose_again',
    cannot_book: 'choose_again',
    requires_zocdoc: 'handoff',
    failed: 'failed',
  };

  it.each(Object.entries(expected))('classifies %s as %s', (outcome, view) => {
    expect(bookingState(BOOKING[outcome as keyof typeof BOOKING]).view).toBe(view);
  });

  it('gives only a booked result a confirmation status', () => {
    expect(bookingState(BOOKING.booked)).toMatchObject({
      confirmationStatus: 'confirmed',
      appointmentId: 'ap_sandbox-1',
    });
    for (const outcome of ['pending', 'ready_to_book', 'failed'] as const) {
      expect(bookingState(BOOKING[outcome]).confirmationStatus).toBeUndefined();
    }
  });

  it('never maps server pending onto the API pending_booking wording', () => {
    expect(bookingState(BOOKING.pending).confirmationStatus).not.toBe('pending_booking');
  });

  it('never exposes a Zocdoc link while pending, even if the server sends one', () => {
    expect(bookingState(BOOKING.pending).completeOnZocdocUrl).toBeUndefined();
    expect(bookingState(BOOKING.requires_zocdoc).completeOnZocdocUrl).toBe(
      'https://www.zocdoc.com/booking/sandbox-complete'
    );
  });

  it.each([
    'https://evil.example/booking',
    'http://www.zocdoc.com/booking',
    'https://user:pw@www.zocdoc.com/booking',
    'https://zocdoc.com.evil.example/booking',
  ])('refuses the handoff link %s', (url) => {
    const state = bookingState({ ...BOOKING.requires_zocdoc, completeOnZocdocUrl: url });
    expect(state.completeOnZocdocUrl).toBeUndefined();
  });

  it('treats a booked result with no appointment id as unknown, not booked', () => {
    const state = bookingState({ ...BOOKING.booked, appointment: null });
    expect(state.view).toBe('unknown');
    expect(state.confirmationStatus).toBeUndefined();
  });

  it('treats unrecognised or malformed results as unknown, never failed', () => {
    for (const result of [undefined, null, {}, { outcome: 'definitely_booked' }, { outcome: 7 }]) {
      const state = bookingState(result as McpBookingResult);
      expect(state.view).toBe('unknown');
      expect(state.isRetryable).toBe(false);
    }
  });

  it('carries retryability and the error code', () => {
    expect(bookingState(BOOKING.failed)).toMatchObject({
      isRetryable: true,
      errorCode: 'NETWORK_ERROR',
    });
  });
});

describe('tool arguments', () => {
  it('builds a prepare call from a slot pick only', () => {
    expect(
      prepareBookingArgs({
        providerLocationId: PL_IN_PERSON,
        visitReasonId: VISIT_REASON,
        startTime: '2026-12-01T09:00:00-05:00',
        mcpSessionId: 'mcp_sandbox-session',
      })
    ).toEqual({
      providerLocationId: PL_IN_PERSON,
      visitReasonId: VISIT_REASON,
      startTime: '2026-12-01T09:00:00-05:00',
      mcpSessionId: 'mcp_sandbox-session',
    });
  });

  it('builds a confirm call with the booking id and nothing that changes the booking', () => {
    expect(confirmBookingArgs('bk_sandbox-1', 'mcp_sandbox-session')).toEqual({
      bookingId: 'bk_sandbox-1',
      confirm: true,
      mcpSessionId: 'mcp_sandbox-session',
    });
    expect(confirmBookingArgs('bk_sandbox-1')).toEqual({
      bookingId: 'bk_sandbox-1',
      confirm: true,
    });
  });
});

describe('bookingModelContext', () => {
  it('carries outcome and ids, never the summary or a patient value', () => {
    const withPatient = {
      ...BOOKING.booked,
      // Widget clients get the patient profile in structuredContent; it must not reach the model.
      patient: { firstName: 'Ada' },
    } as McpBookingResult;

    const context = bookingModelContext(bookingState(withPatient));

    expect(context).toEqual({
      tool: 'bookAppointment',
      outcome: 'booked',
      bookingId: 'bk_sandbox-1',
      appointmentId: 'ap_sandbox-1',
    });
    const json = JSON.stringify(context);
    expect(json).not.toMatch(/Sandbox Plaza|Testerson|startTime|patient|firstName/);
  });
});
