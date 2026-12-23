import {
  CharmElement,
  ZdButton,
  ZdCard,
  ZdDialog,
  ZdSkeleton,
} from '@zocdoc/api-primitive-components';
import { nothing, type PropertyValues } from 'lit';
import { property, state } from 'lit/decorators.js';
import { DEFAULT_PAGE_SIZE } from '../../client/provider-locations.js';
import type {
  AvailabilitySlot,
  ProviderLocation,
  ProviderLocationAvailability,
} from '../../client/types.js';
import { ZdAvailabilityGrid } from '../availability-grid/availability-grid.js';
import {
  ZdAvailabilityPicker,
  type SlotSelectDetail,
} from '../availability-picker/availability-picker.js';
import {
  ZdAvailabilityWindow,
  type WindowShiftDetail,
} from '../availability-window/availability-window.js';
import { ZdProviderCard, type BookSelectDetail } from '../provider-card/provider-card.js';
import { ZdProviderProfile } from '../provider-profile/provider-profile.js';
import type { AvailabilityWindowDetail, TypedEmit, TypedEventTarget } from '../events.js';
// Re-exported because the generated framework types import every event payload from this module.
export type { AvailabilityWindowDetail } from '../events.js';
export type { BookSelectDetail } from '../provider-card/provider-card.js';
import {
  nextWindowStart,
  resolveWindowStart,
  windowEndDate,
} from '../../utilities/availability-window.js';
import { formatCount } from '../../utilities/format.js';
import { NO_PROVIDERS_MATCH } from '../../utilities/messages.js';
import {
  afterDocumentParsed,
  hydrateFromMarkup,
  type HydrationShape,
} from '../../utilities/hydrate.js';
import { dayKey, todayDayKey } from '../../utilities/provider-time.js';
import { providerHeading } from '../../utilities/provider-summary.js';
import summaryStyles from '../../utilities/provider-summary.styles.js';
import styles from './provider-results.styles.js';

/**
 * What a card whose location the batch did not answer for gets.
 *
 * One shared frozen array rather than a fresh `[]` per render: a new array every time would look
 * to Lit like a changed value and set the grid's `willUpdate` running on every redraw. It still
 * has to be an array and not `undefined`, which is what would put the grid into self-fetching
 * mode — ten cards each making their own request is the thing the batch exists to avoid.
 *
 * Frozen as well as `readonly`, since every empty card is handed this same array and a write to
 * it would reach all of them.
 */
const NO_TIMESLOTS: readonly AvailabilitySlot[] = Object.freeze([]);

/** The card the patient chose. */
export interface ProviderSelectDetail {
  provider: ProviderLocation;
}

/**
 * A day cell pressed on one of the cards.
 *
 * The provider travels with the day, which is what the grid's own `day-select` cannot say: a page
 * showing ten cards needs to know *whose* Tuesday was pressed.
 */
export interface ProviderDaySelectDetail {
  day: string;
  provider: ProviderLocation;
}

/** A time chosen in the times dialog, with the provider it belongs to. */
export interface ProviderSlotSelectDetail extends SlotSelectDetail {
  provider: ProviderLocation;
}

/** The page the patient asked for. Zero-indexed, as the API counts pages. */
export interface PageChangeDetail {
  page: number;
}

/**
 * What a caller can add to one provider's card. `reason` and `review` render as text, never
 * markup. `sponsored` shows the component's own "Sponsored" label, so a paid placement is always
 * labelled and always worded the same way.
 */
export interface ProviderAnnotation {
  /** One line on why this provider fits the search. */
  reason?: string;
  /** A verified review snippet. */
  review?: string;
  /** Whether this is a paid placement. */
  sponsored?: boolean;
}

export interface ZdProviderResultsEventMap {
  'provider-select': CustomEvent<ProviderSelectDetail>;
  'day-select': CustomEvent<ProviderDaySelectDetail>;
  'slot-select': CustomEvent<ProviderSlotSelectDetail>;
  'page-change': CustomEvent<PageChangeDetail>;
  'window-change': CustomEvent<AvailabilityWindowDetail>;
  'book-select': CustomEvent<BookSelectDetail>;
}

/**
 * Renders a list of provider locations and emits the one the user picks.
 * Purely presentational — it performs no network requests, and it works on its
 * own with nothing above it (COMP-004).
 *
 * **Paging is reported, not performed.** `page-change` says which page the patient asked for
 * and the component updates `page` to match, but fetching it belongs to whatever owns the
 * request — this component never learns the search criteria, so it could not refetch if it
 * wanted to (COMP-002). `window-change` works the same way.
 *
 * Supply `availability` and each card grows a `zd-availability-grid` of day counts, with one
 * shared window control above the list driving all of them. Pressing a day opens a dialog listing
 * that day's times, from the same batch.
 *
 * **Handoff.** A list hydrated from JSON blocks has nobody to answer its events, so every card
 * shows "Book now" to the provider's Zocdoc profile, and each time in the times dialog links to
 * Zocdoc. Paging
 * and the window control are hidden, since nothing would fetch the page or window they ask for;
 * `interactive` shows them again for a page that will. `disable-handoff` turns handoff off.
 *
 * @tag zd-provider-results
 * @event provider-select - Emitted with `{ provider }` when "Book now" is chosen on a card,
 *   outside handoff mode.
 * @event page-change - Emitted with `{ page }` when the patient pages. Zero-indexed, matching
 *   the API. The owner of the search is expected to fetch that page and hand back new
 *   `providers`; nothing here changes until it does.
 * @event day-select - Emitted with `{ day, provider }` when a day is chosen on a card, forwarded
 *   from that card's grid with the provider attached. Cancelable: `preventDefault()` keeps the
 *   times dialog closed.
 * @event slot-select - Emitted with `{ startTime, providerLocationId, provider }` when a time is
 *   chosen in the times dialog. `startTime` is the API's own string, unmodified. Cancelable: in
 *   handoff mode `preventDefault()` stops the time's link to Zocdoc, and in any mode it keeps the
 *   dialog open.
 * @event window-change - Emitted with `{ startDate, endDate }` when the shared window moves. The
 *   owner of `availability` is expected to refetch that window; the dates on show move regardless.
 * @event book-select - Emitted with `{ provider }` in handoff mode, when "Book now" on a card is
 *   chosen. Cancelable: `preventDefault()` keeps the patient on the page.
 * @csspart header - The count line and the window control together, present only with availability.
 * @csspart summary - The line counting what the search found.
 * @csspart window - The shared availability window control.
 * @csspart window-range - The dates the window covers.
 * @csspart window-previous - The control stepping the window back.
 * @csspart window-next - The control stepping the window forward.
 * @csspart list - The list wrapper.
 * @csspart provider - One provider's card.
 * @csspart provider-summary - The summary block for one provider.
 * @csspart provider-photo - The provider's photo, unless `hide-photos` is set.
 * @csspart provider-detail - The text column beside the photo.
 * @csspart provider-name - The provider's display name and credential.
 * @csspart provider-specialty - The provider's primary specialty.
 * @csspart provider-location - The distance and address, or the video-visit line.
 * @csspart provider-insurance - The network line, when `insurance-name` is set.
 * @csspart provider-badges - The per-card slot for anything `renderBadges` adds.
 * @csspart provider-availability - One card's availability grid.
 * @csspart availability-days - The day list inside a card's grid.
 * @csspart availability-day - One day cell inside a card's grid.
 * @csspart availability-empty - A card's no-availability message.
 * @csspart times-dialog - The dialog listing one day's times for one card.
 * @csspart times - The `zd-availability-picker` inside it.
 * @csspart pager - The paging controls.
 * @csspart pager-previous - The button going back a page.
 * @csspart pager-next - The button going forward a page.
 * @csspart pager-position - The line saying which page this is.
 * @csspart empty - The message shown when there are no providers.
 * @csspart loading - The status line announced while `loading` is set.
 * @csspart results - The header and list together; `aria-busy` while `loading` is set.
 * @csspart skeleton - One placeholder card while `loading` is set.
 * @csspart header-skeleton - The placeholder count and window control while `loading` is set.
 */
export class ZdProviderResults extends CharmElement {
  public static override baseName = 'provider-results';

  declare public addEventListener: TypedEventTarget<ZdProviderResultsEventMap>['addEventListener'];
  declare public removeEventListener: TypedEventTarget<ZdProviderResultsEventMap>['removeEventListener'];
  declare protected emit: TypedEmit<ZdProviderResultsEventMap>;

  public static override styles = [
    ...super.styles,
    summaryStyles,
    styles,
  ] as typeof CharmElement.styles;

  public static override get dependencies(): (typeof CharmElement)[] {
    return [
      ZdCard,
      ZdButton,
      ZdAvailabilityGrid,
      ZdAvailabilityWindow,
      ZdAvailabilityPicker,
      ZdProviderCard,
      ZdDialog,
      ZdProviderProfile,
      ZdSkeleton,
    ];
  }

  /**
   * The provider locations to display. Unset renders the same as `[]`; it's unset rather than
   * `[]` by default so a JSON block can supply it.
   */
  @property({ attribute: false })
  public providers?: ProviderLocation[];

  /** The properties a page can supply as JSON blocks, and their shapes (see `utilities/hydrate.ts`). */
  public static hydratable: Readonly<Record<string, HydrationShape>> = {
    providers: 'array',
    availability: 'array',
    annotations: 'object',
  };

  /** Whether any property came from a JSON block, read on the first update. */
  protected hydrated = false;

  protected override scheduleUpdate(): void | Promise<unknown> {
    return afterDocumentParsed(this, () => super.scheduleUpdate());
  }

  protected override willUpdate(changed: PropertyValues<this>): void {
    if (!this.hasUpdated) this.hydrated = hydrateFromMarkup(this, ZdProviderResults.hydratable);
    super.willUpdate(changed);
  }

  /** Stops a list hydrated from markup from handing taps off to Zocdoc. */
  @property({ type: Boolean, attribute: 'disable-handoff' })
  public disableHandoff = false;

  /**
   * Says the page will answer `page-change` and `window-change` itself, so a list hydrated from
   * markup keeps its pager and window control.
   */
  @property({ type: Boolean })
  public interactive = false;

  /** Whether taps go to Zocdoc: data from markup, and the page hasn't opted out. */
  protected get handingOff(): boolean {
    return this.hydrated && !this.disableHandoff;
  }

  /** Whether the pager and window control show: always, unless handing off to a page that won't answer them. */
  protected get navigable(): boolean {
    return !this.handingOff || this.interactive;
  }

  /** `providers`, with unset read as none. */
  protected get providerList(): ProviderLocation[] {
    return this.providers ?? [];
  }

  /**
   * Extra lines for the cards, keyed by `provider_location_id`: the card's `reason`, `review` and
   * `sponsored` slots, which a card inside this shadow root can't be handed any other way. An
   * entry for a provider not in `providers` is ignored.
   */
  @property({ attribute: false })
  public annotations?: Readonly<Record<string, ProviderAnnotation>>;

  /** The currently selected `provider_location_id`, if any. */
  @property({ attribute: 'selected-id' })
  public selectedId?: string;

  /**
   * Hides each provider's photo, which otherwise renders from Zocdoc's image CDN — see
   * `ProviderSummaryOptions.hidePhoto`.
   */
  @property({ type: Boolean, attribute: 'hide-photos' })
  public hidePhotos = false;

  /**
   * The insurance plan the search was run with. Supplying it is what allows the network line
   * to render at all, since `accepts_patient_insurance` is only meaningful against a plan.
   */
  @property({ attribute: 'insurance-name' })
  public insuranceName?: string;

  /**
   * The **unpaged** total from `total_count`, which is what makes the count line and the pager
   * possible: `providers` only ever holds the page in hand.
   *
   * Left undefined by a host page that has no total, in which case neither renders — a count
   * of the current page presented as the count of the search would be a lie, and a pager
   * cannot know where it ends.
   */
  @property({ type: Number, attribute: 'total-count' })
  public totalCount?: number;

  /** The zero-indexed page `providers` holds, matching the API's own indexing. */
  @property({ type: Number })
  public page = 0;

  /** The page size the search used. Defaults to the API's own, which is what it fell back to. */
  @property({ type: Number, attribute: 'page-size' })
  public pageSize = DEFAULT_PAGE_SIZE;

  /**
   * Day counts per card, from one batched availability request for the whole page.
   *
   * Batched by whoever owns the search, not by the cards: the endpoint takes an array of
   * `provider_location_ids` and answers for all of them at once, so ten cards fetching for
   * themselves would be ten requests for one screen. Left undefined by a host page with no
   * availability to show, in which case no card renders a grid at all — which is the standalone
   * case, and the list still works (COMP-004).
   *
   * Entries the batch did not answer for get {@link NO_TIMESLOTS} rather than nothing, so a card
   * says "no appointments" instead of quietly going and asking on its own.
   */
  @property({ attribute: false })
  public availability?: ProviderLocationAvailability[];

  /**
   * The first day of the availability window, as `YYYY-MM-DD`. Defaults to today.
   *
   * Set by this component's own window control and read by every card, which is what keeps them
   * showing the same dates. Whoever supplies `availability` is expected to bind this back down
   * after a `window-change` so the counts and the dates above them cannot disagree.
   */
  @property({ attribute: 'availability-start' })
  public availabilityStart?: string;

  /** How many days of availability each card shows. Clamped to the API's 30-day maximum. */
  @property({ type: Number, attribute: 'availability-days' })
  public availabilityDays = 14;

  /**
   * Shows a page of skeleton cards in place of `providers`. Reported state, like paging: this
   * component never fetches, so whoever owns the search sets this while a page is in flight and
   * clears it when the new `providers` arrive.
   */
  @property({ type: Boolean, reflect: true })
  public loading = false;

  @state()
  private profileOpen = false;

  @state()
  private profileProvider?: ProviderLocation;

  @state()
  private timesOpen = false;

  /**
   * The card, the day and that day's slots that the times dialog lists. Kept after closing, so the
   * dialog doesn't empty while it animates out.
   *
   * The slots are filtered once, when the day is pressed, so every open hands the picker a new
   * array alongside its new `start-date`. A picker whose window moves under unchanged supplied
   * slots asks for more with `availability-request` and shows loading until it gets them.
   */
  @state()
  private timesFor?: { location: ProviderLocation; day: string; slots: AvailabilitySlot[] };

  /**
   * The last page's zero-index, or `undefined` when there is nothing to derive it from.
   *
   * Written as `!(pageSize > 0)` rather than `pageSize <= 0` so that a `NaN` — which is what
   * `page-size="ten"` parses to — is caught as well. It would otherwise pass the guard and make
   * every page count `NaN`.
   */
  protected get lastPage(): number | undefined {
    if (this.totalCount === undefined || !(this.pageSize > 0)) return undefined;
    return Math.max(0, Math.ceil(this.totalCount / this.pageSize) - 1);
  }

  /**
   * Announced when the list is empty. A parent that owns a request-state machine
   * renders its own empty message instead of this component, so in practice only
   * the standalone case reaches here.
   */
  protected renderEmpty(): unknown {
    return this.html`<p part="empty" role="status">${NO_PROVIDERS_MATCH}</p>`;
  }

  /**
   * How many the search found, which is the one number a patient reads before deciding whether
   * to narrow it.
   *
   * A live region, because paging replaces the whole list without moving focus or changing the
   * page — without it, the only feedback a screen reader user gets for pressing Next is that
   * the list they were reading is now different (A11Y-002). Counting the total rather than the
   * page is the point: `providers.length` is 10 on every page of 334.
   */
  protected renderSummary(): unknown {
    if (this.totalCount === undefined) return nothing;

    // One text node rather than a number in its own span: it is one phrase, and splitting it
    // is what stops a browser translating it (I18N-004).
    const count = formatCount(this.totalCount);
    const label = this.totalCount === 1 ? `${count} provider` : `${count} providers`;

    return this
      .html`<p class="summary" part="summary" role="status" aria-live="polite">${label}</p>`;
  }

  /**
   * The count line and, when there is availability to page through, the window control beside it.
   *
   * One control for the whole list rather than one per card, which is what the production search
   * page does and the only arrangement that makes sense: ten pagers stepping independently would
   * put every card on different dates, and a patient comparing them would be comparing nothing.
   * The cards get `hide-window` for the same reason.
   */
  protected handleWindowShift(event: CustomEvent<WindowShiftDetail>): void {
    this.shiftWindow(event.detail.direction);
  }

  protected renderHeader(): unknown {
    const summary = this.renderSummary();
    if (this.availability === undefined) return summary;

    const startDate = resolveWindowStart(this.availabilityStart);

    return this.html`
      <div class="header" part="header">
        ${summary}
        ${this.navigable ? this.renderWindow(startDate) : nothing}
      </div>
    `;
  }

  protected renderWindow(startDate: string): unknown {
    return this.html`
        <scoped-availability-window
          start-date=${startDate}
          end-date=${windowEndDate(startDate, this.availabilityDays)}
          .canGoEarlier=${startDate > todayDayKey()}
          @window-shift=${this.handleWindowShift}
        ></scoped-availability-window>
    `;
  }

  /**
   * Moves every card's window at once.
   *
   * Reported, not performed — the same shape as paging. This component never learns the visit
   * reason, so it could not refetch even if it wanted to (COMP-002); `availability-start` moves so
   * the dates on show are honest immediately, and whoever owns the request is expected to answer
   * with new `availability` for that window.
   */
  public shiftWindow(direction: -1 | 1): void {
    const current = resolveWindowStart(this.availabilityStart);
    const startDate = nextWindowStart(current, direction, this.availabilityDays);

    // Clamped at today, so there is nowhere to go and nothing to announce.
    if (startDate === current) return;

    this.availabilityStart = startDate;
    this.emit('window-change', {
      detail: { startDate, endDate: windowEndDate(startDate, this.availabilityDays) },
    });
  }

  /**
   * One card's slots, or {@link NO_TIMESLOTS} when the batch did not answer for it.
   *
   * The distinction matters: the grid treats an absent `timeslots` as permission to fetch for
   * itself, so returning nothing here would turn one batched request into one per card.
   */
  private timeslotsFor(location: ProviderLocation): readonly AvailabilitySlot[] {
    const entry = this.availability?.find(
      (item) => item.provider_location_id === location.provider_location_id
    );

    return entry?.timeslots ?? NO_TIMESLOTS;
  }

  /**
   * A card's day counts.
   *
   * Rendered as a **sibling** of `part="provider"`, never inside it: that part is a `<button>`,
   * and a grid of buttons nested in a button is the axe `nested-interactive` violation — and, more
   * to the point, unreachable by keyboard (A11Y-001).
   */
  protected renderAvailability(location: ProviderLocation): unknown {
    if (this.availability === undefined) return nothing;

    return this.html`
      <scoped-availability-grid
        slot="availability"
        class="provider-availability"
        part="provider-availability"
        exportparts="days: availability-days, day: availability-day, empty: availability-empty"
        hide-window
        provider-location-id=${location.provider_location_id}
        start-date=${resolveWindowStart(this.availabilityStart)}
        days=${this.availabilityDays}
        .timeslots=${this.timeslotsFor(location)}
        @day-select=${(event: CustomEvent<{ day: string }>) => {
          event.stopPropagation();
          this.selectDay(location, event.detail.day);
        }}
      ></scoped-availability-grid>
    `;
  }

  /**
   * A day pressed on a card: `day-select` with the provider attached, then that day's times in a
   * dialog unless a listener cancels it.
   *
   * Restated with the provider because a bare day key is not actionable by a parent that has ten
   * cards and no way to tell which one it came from. In handoff mode the event is emitted too:
   * the dialog is on this page, so nothing has left it yet, and the times inside are what link
   * to Zocdoc.
   */
  protected selectDay(location: ProviderLocation, day: string): void {
    const selected = this.emit('day-select', {
      detail: { day, provider: location },
      cancelable: true,
    });
    if (selected.defaultPrevented) return;

    const slots = this.timeslotsFor(location).filter((slot) => dayKey(slot.start_time) === day);
    this.timesFor = { location, day, slots };
    this.timesOpen = true;
  }

  /** Follows the dialog on `dialog-hide`, for the same reason as {@link closeProfileDialog}. */
  protected closeTimesDialog(): void {
    this.timesOpen = false;
  }

  /**
   * A time chosen in the dialog, restated with the provider for the same reason as `day-select`.
   *
   * Re-emitted rather than left to pass through, and the inner event cancelled when the outer one
   * is: in handoff mode the time is a link, and `preventDefault()` on this event is what has to
   * keep the patient on the page. The dialog closes unless the event was cancelled.
   */
  protected handleSlotSelect(
    event: CustomEvent<SlotSelectDetail>,
    location: ProviderLocation
  ): void {
    event.stopPropagation();
    const selected = this.emit('slot-select', {
      detail: { ...event.detail, provider: location },
      cancelable: true,
    });
    if (selected.defaultPrevented) {
      event.preventDefault();
      return;
    }
    this.timesOpen = false;
  }

  protected openProfileDialog(provider: ProviderLocation): void {
    this.profileProvider = provider;
    this.profileOpen = true;
  }

  /**
   * Follows the dialog rather than driving it, on `dialog-hide` — the event the dialog actually
   * emits when it closes, and not `close`, which nothing dispatches.
   *
   * The dialog dismisses itself on its own close button, Escape and the backdrop, so a flag left
   * true after any of those no longer describes the dialog it drives: pressing the same provider's
   * name again would set a flag that was already set, and the profile would never come back.
   */
  protected closeProfileDialog(): void {
    this.profileOpen = false;
  }

  /**
   * Anything a host page wants on a card that the API does not supply — the "Sponsored" mark,
   * an award, a practice badge. Returns nothing by default.
   *
   * A `protected` hook for a subclass rather than a per-card slot: a slot would need its name
   * built from each `provider_location_id`, which contains a literal `|`, and a host page
   * writing `slot="badges-pr_a|lo_a"` by hand is worse than one line of JavaScript. Nothing in
   * this package overrides it — it exists because those marks are real on the production UI and
   * unsourceable from this API, so the alternative is host pages rebuilding the whole card.
   */
  protected renderBadges(_location: ProviderLocation): unknown {
    return nothing;
  }

  /**
   * One skeleton card per slot on the page, so the list holds its height and the pager doesn't
   * jump while a page loads.
   *
   * The list is hidden from assistive technology and one status line speaks for it: each card's
   * own "Loading provider" would otherwise be announced once per card (A11Y-002). The header is a
   * placeholder too: the count and the dates belong to the answer that has not arrived yet.
   */
  protected renderLoading(): unknown {
    const count = this.pageSize > 0 ? this.pageSize : DEFAULT_PAGE_SIZE;

    return this.html`
      <div class="header" part="header-skeleton" aria-hidden="true">
        <scoped-skeleton class="skeleton summary" animation="wave"></scoped-skeleton>
        <scoped-skeleton class="skeleton window" animation="wave"></scoped-skeleton>
      </div>
      <ul class="list" part="list" aria-hidden="true">
        ${Array.from(
          { length: count },
          () => this.html`
            <li>
              <scoped-provider-card part="skeleton" loading>
                <scoped-availability-grid
                  class="provider-availability"
                  slot="availability"
                  loading
                  hide-window
                ></scoped-availability-grid>
              </scoped-provider-card>
            </li>
          `
        )}
      </ul>
    `;
  }

  /**
   * The status line lives outside the busy region and always exists, so its text changing is what
   * a screen reader announces; the region around the list carries `aria-busy` while it is being
   * replaced, which tells assistive technology not to read it half-built (A11Y-002). Both are the
   * same elements in every state, so the attributes change rather than the nodes.
   */
  protected override render(): unknown {
    return this.html`
      <p class="visually-hidden" part="loading" role="status">${this.loading ? 'Loading providers' : ''}</p>
      <div class="results" part="results" aria-busy=${this.loading ? 'true' : 'false'}>
        ${this.loading ? this.renderLoading() : this.renderResults()}
      </div>
      ${this.navigable && (this.loading || this.providerList.length > 0) ? this.renderPager() : nothing}
      ${!this.loading && this.providerList.length > 0 ? this.renderProfileDialog() : nothing}
      ${!this.loading && this.availability !== undefined ? this.renderTimesDialog() : nothing}
    `;
  }

  /** The card's annotation slots for one provider, through text bindings only. */
  protected renderAnnotations(location: ProviderLocation): unknown {
    const annotation = Object.hasOwn(this.annotations ?? {}, location.provider_location_id)
      ? this.annotations![location.provider_location_id]
      : undefined;
    if (!annotation) return nothing;

    return this.html`
      ${annotation.reason ? this.html`<span slot="reason">${annotation.reason}</span>` : nothing}
      ${annotation.review ? this.html`<span slot="review">${annotation.review}</span>` : nothing}
      ${annotation.sponsored === true ? this.html`<span slot="sponsored">Sponsored</span>` : nothing}
    `;
  }

  protected renderResults(): unknown {
    if (this.providerList.length === 0) {
      return this.renderEmpty();
    }

    return this.html`
      ${this.renderHeader()}

      <ul class="list" part="list">
        ${this.providerList.map((location) => {
          const badges = this.renderBadges(location);
          return this.html`
            <li>
              <scoped-provider-card
                class="provider"
                part="provider"
                .provider=${location}
                .handoff=${this.handingOff}
                ?selectable=${!this.handingOff}
                ?hide-photo=${this.hidePhotos}
                insurance-name=${this.insuranceName ?? nothing}
                @profile-request=${(e: CustomEvent<{ provider: ProviderLocation }>) =>
                  this.openProfileDialog(e.detail.provider)}
                @book-select=${(e: CustomEvent<BookSelectDetail>) => this.handleBookSelect(e)}
              >
                ${this.renderAnnotations(location)}
                ${badges === nothing ? nothing : this.html`<span slot="badges">${badges}</span>`}
                ${this.renderAvailability(location)}
              </scoped-provider-card>
            </li>
          `;
        })}
      </ul>
    `;
  }

  protected renderProfileDialog(): unknown {
    return this.html`
      <scoped-dialog
        ?open=${this.profileOpen}
        @dialog-hide=${() => this.closeProfileDialog()}
      >
        ${
          this.profileProvider
            ? this
                .html`<scoped-provider-profile .provider=${this.profileProvider} ?hide-photo=${this.hidePhotos}></scoped-provider-profile>`
            : nothing
        }
      </scoped-dialog>
    `;
  }

  /**
   * One day's times for one card, in a stacked picker windowed to that single day.
   *
   * The heading names the provider and the dialog labels itself from it, so a screen reader opening
   * it hears whose times these are; the picker's own day line says which day. The native modal
   * moves focus into the dialog on open and back to the day on close (A11Y-003).
   *
   * The picker is supplied, so it never fetches: its slots are the ones the card counted, read
   * from the same batch when the day was pressed. The patient-type control is hidden because nothing here would answer its
   * `availability-request` — the batch belongs to whoever owns the search.
   */
  protected renderTimesDialog(): unknown {
    const target = this.timesFor;

    return this.html`
      <scoped-dialog
        part="times-dialog"
        ?open=${this.timesOpen}
        @dialog-hide=${() => this.closeTimesDialog()}
      >
        ${
          target
            ? this.html`
              <span slot="heading">${providerHeading(target.location)}</span>
              <scoped-availability-picker
                part="times"
                layout="stacked"
                hide-patient-type
                days="1"
                start-date=${target.day}
                provider-location-id=${target.location.provider_location_id}
                .provider=${target.location}
                .handoff=${this.handingOff}
                .timeslots=${target.slots}
                @slot-select=${(event: CustomEvent<SlotSelectDetail>) =>
                  this.handleSlotSelect(event, target.location)}
                @availability-request=${(event: Event) => event.stopPropagation()}
              ></scoped-availability-picker>
            `
            : nothing
        }
      </scoped-dialog>
    `;
  }

  /**
   * Previous and Next, plus where the patient is.
   *
   * Nothing renders without a total: a Next button that cannot know whether there is a next
   * page either strands the patient on an empty result or disables itself only after they
   * press it. Real buttons, so Enter and Space work and `disabled` is announced.
   */
  protected renderPager(): unknown {
    const lastPage = this.lastPage;
    if (lastPage === undefined || lastPage === 0) return nothing;

    const position = `Page ${formatCount(this.page + 1)} of ${formatCount(lastPage + 1)}`;

    return this.html`
      <div class="pager" part="pager">
        <scoped-button
          part="pager-previous"
          variant="secondary"
          size="small"
          ?disabled=${this.loading || this.page <= 0}
          @click=${() => this.goToPage(this.page - 1)}
        >
          Previous
        </scoped-button>

        <p class="pager-position" part="pager-position">${position}</p>

        <scoped-button
          part="pager-next"
          variant="secondary"
          size="small"
          ?disabled=${this.loading || this.page >= lastPage}
          @click=${() => this.goToPage(this.page + 1)}
        >
          Next
        </scoped-button>
      </div>
    `;
  }

  /**
   * Asks for a page. Public so a host page's own pager can drive this one's state.
   *
   * Clamped and deduplicated here rather than trusted: `page` is a settable property, and an
   * out-of-range page is a request the API answers with an empty list — which this component
   * would then render as "no providers match", for a search that matched hundreds.
   */
  public goToPage(page: number): void {
    const lastPage = this.lastPage;
    const target = Math.max(0, lastPage === undefined ? page : Math.min(page, lastPage));

    if (target === this.page) return;

    this.page = target;
    this.emit('page-change', { detail: { page: target } });
  }

  /**
   * A card's "Book now". In handoff mode it is a link and its `book-select` passes through
   * untouched, so the page can still cancel it. Otherwise it is the patient choosing that
   * provider, said as `provider-select`.
   */
  protected handleBookSelect(event: CustomEvent<BookSelectDetail>): void {
    if (this.handingOff) return;
    event.stopPropagation();
    this.selectedId = event.detail.provider.provider_location_id;
    this.emit('provider-select', { detail: { provider: event.detail.provider } });
  }
}
