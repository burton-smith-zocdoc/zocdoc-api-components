import type { Meta, StoryObj } from '@storybook/web-components';
import { html } from 'lit';
import '../components/availability-picker/index.js';
import '../components/booking-confirmation/index.js';
import '../components/provider-results/index.js';
import { bookingModelContext, bookingState } from './booking.js';
import { fromAvailabilityResult, fromSearchProviders } from './map.js';
import {
  BOOKING,
  PL_IN_PERSON,
  SEARCH_APPOINTMENTS,
  SEARCH_PROVIDERS,
  VISIT_REASON,
} from './test/tool-results.js';

/**
 * What the components look like when their data comes from an MCP tool result rather than the
 * public API: each story runs a synthetic tool result through the `@zocdoc/api-components/mcp`
 * mappers and sets the output as properties, as a widget would.
 *
 * No mock transport is configured, because a widget has none: every component here is in supplied
 * mode and fetches nothing (PHI-003). The tool results are hand-built from the server's models with
 * sandbox names and ids (PHI-002).
 *
 * The fixture times are pinned to the first week of December 2026, so the stories pin their windows
 * to it too rather than to today.
 */
const meta: Meta = {
  title: 'API Components/MCP Apps',
  parameters: { controls: { disable: true } },
};

export default meta;
type Story = StoryObj;

/** The first day the fixture times fall on. */
const FIXTURE_START = '2026-12-01';

/**
 * A `searchProviders` result. It carries no times, so the cards have no availability, and the total
 * comes from the tool's `totalCount` rather than the page.
 *
 * The data is thinner than the public API's: the address is the server's one preformatted line,
 * and the virtual entry shows "Video visit" from its type alone. `rating` and `reviewCount` are
 * dropped, since no wire field holds them.
 */
export const SearchProviders: Story = {
  render: () => {
    const data = fromSearchProviders(SEARCH_PROVIDERS);
    return html`<zd-provider-results
      .providers=${data.providers}
      total-count=${data.totalCount}
      insurance-name="Sandbox National PPO"
    ></zd-provider-results>`;
  },
};

/**
 * A `searchAppointments` result, which carries each provider's identity inline beside its times.
 * One result fills both `providers` and `availability`.
 *
 * Pressing a day opens that day's times in a dialog, from the same result. A time logs
 * `slot-select` with the `startTime` that goes back to `bookAppointment` as-is.
 *
 * Paging and window changes log `page-change` and `window-change`. In a widget, each becomes a
 * tool call whose result is mapped and set again.
 */
export const SearchAppointments: Story = {
  render: () => {
    const data = fromAvailabilityResult(SEARCH_APPOINTMENTS);
    return html`<zd-provider-results
      .providers=${data.providers}
      .availability=${data.availability}
      total-count=${data.totalCount}
      availability-start=${FIXTURE_START}
      availability-days="7"
    ></zd-provider-results>`;
  },
};

/**
 * One provider's times from the same result, in the picker. The times read as the provider's wall
 * clock, 9:00 AM and 11:30 PM, whatever zone this browser is in, because the mapper passes each
 * `startTime` through unchanged.
 *
 * `slot-select` logs the `startTime` that would go back to `bookAppointment` as-is.
 */
export const PickATime: Story = {
  render: () => {
    const data = fromAvailabilityResult(SEARCH_APPOINTMENTS);
    const entry = data.availability?.find((a) => a.provider_location_id === PL_IN_PERSON);
    const provider = data.providers.find((p) => p.provider_location_id === PL_IN_PERSON);
    return html`<zd-availability-picker
      provider-location-id=${PL_IN_PERSON}
      visit-reason-id=${VISIT_REASON}
      start-date=${FIXTURE_START}
      .provider=${provider}
      .timeslots=${entry?.timeslots ?? []}
    ></zd-availability-picker>`;
  },
};

/**
 * A `bookAppointment` result of `booked`. This is the only booking outcome an existing component
 * renders: `bookingState` gives it `confirmationStatus: 'confirmed'`, and the widget passes that,
 * the appointment id and the time to the confirmation.
 */
export const Booked: Story = {
  render: () => {
    const result = BOOKING.booked;
    const state = bookingState(result);
    return html`<zd-booking-confirmation
      appointment-id=${state.appointmentId ?? ''}
      status=${state.confirmationStatus ?? ''}
      start-time=${result.appointment?.startTime ?? ''}
      provider-name=${result.summary?.providerName ?? ''}
    ></zd-booking-confirmation>`;
  },
};

const cell = 'padding: 0.5rem 0.75rem; border-block-end: 1px solid #ddd; text-align: start;';

/**
 * Every `bookAppointment` outcome through `bookingState`, with what the widget renders for each and
 * what it tells the model. No component renders these states yet besides `booked`. Until the
 * controlled `zd-booking` mode exists, the widget renders them itself.
 *
 * The model context column carries ids and codes only, never the summary or patient values.
 *
 * Note `pending`: the server's "submitted, outcome not known yet", not the API's `pending_booking`.
 * It gets no confirmation status and no Zocdoc link, even though this fixture sends one, so the
 * widget can't tell a patient they hold an appointment they may not have.
 */
export const BookingOutcomes: Story = {
  render: () => html`
    <table style="border-collapse: collapse; font-size: 0.875rem;">
      <thead>
        <tr>
          <th style=${cell}>Server outcome</th>
          <th style=${cell}>View</th>
          <th style=${cell}>Confirmation status</th>
          <th style=${cell}>Zocdoc link</th>
          <th style=${cell}>Model context</th>
        </tr>
      </thead>
      <tbody>
        ${Object.entries(BOOKING).map(([outcome, result]) => {
          const state = bookingState(result);
          return html`<tr>
            <td style=${cell}><code>${outcome}</code></td>
            <td style=${cell}><code>${state.view}</code></td>
            <td style=${cell}>${state.confirmationStatus ?? '—'}</td>
            <td style=${cell}>${state.completeOnZocdocUrl ? 'yes' : '—'}</td>
            <td style=${cell}><code>${JSON.stringify(bookingModelContext(state))}</code></td>
          </tr>`;
        })}
      </tbody>
    </table>
  `,
};
