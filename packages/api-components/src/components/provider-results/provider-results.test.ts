import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';
import * as availability from '../../client/availability.js';
import { buildTimeslots } from '../../client/mock/fixtures.js';
import type { ProviderLocation, ProviderLocationAvailability } from '../../client/types.js';
import { expectNoViolations } from '../../utils/test/a11y.js';
import { dayFromToday } from '../../utils/test/dates.js';
import { mount, part, settled, shadow } from '../../utils/test/mount.js';
import { jsonBlock, mountBeforeUpgrade, renderedText } from '../../utils/test/hydration.js';
import * as handoff from '../../utilities/handoff.js';
import './index.js';

/**
 * Only so the availability tests can prove the cards fetch *nothing* — this component hands its
 * grids their slots, and the whole reason the batch lives in the parent is that ten cards asking
 * for themselves would be ten requests (TEST-002). `{ spy: true }` keeps the real implementations
 * while making the exports redefinable, which `vi.spyOn` needs in browser mode.
 */
vi.mock('../../client/availability.js', { spy: true });

/** Stubbed per test, so a handoff never leaves the test page. */
vi.mock('../../utilities/handoff.js', { spy: true });

/**
 * Deliberately unmistakable fake names. Providers are directory data rather than
 * patient data, so they are not PHI — but PHI-002 still rules out anything that
 * reads like a real person.
 *
 * The second entry has no `full_name` and no `specialties`, because production
 * marks every `Provider` field except `provider_id` optional. The component has
 * to survive that, so a fixture has to exercise it.
 */
const PROVIDERS: ProviderLocation[] = [
  {
    provider_location_id: 'pr_a|lo_a',
    accepts_patient_insurance: 'accepted',
    provider: {
      provider_id: 'pr_a',
      full_name: 'Dr. Ada Testerson',
      specialties: ['Dermatologist'],
      provider_photo_url: '//images.test/ada.jpg',
    },
    location: {
      address1: '1 Sandbox Plaza',
      city: 'Brooklyn',
      state: 'NY',
      zip_code: '11201',
      distance_to_patient_mi: 0.8,
    },
  },
  {
    provider_location_id: 'pr_b|lo_b',
    provider: { provider_id: 'pr_b', first_name: 'Bo', last_name: 'Sampleton' },
  },
];

/**
 * Two slots for the first provider and none at all for the second — the second has no entry
 * rather than an empty one, which is the case a batch produces when the API answers about fewer
 * locations than were asked about. Both cards still have to render a grid.
 */
function batch(): ProviderLocationAvailability[] {
  const timeslots = buildTimeslots(dayFromToday(0), ['14:00', '15:30']);
  return [
    { provider_location_id: 'pr_a|lo_a', first_availability: timeslots[0] ?? null, timeslots },
  ];
}

type Results = HTMLElement & {
  providers: ProviderLocation[];
  selectedId?: string;
  hidePhotos: boolean;
  insuranceName?: string;
  totalCount?: number;
  page: number;
  pageSize: number;
  loading: boolean;
  availability?: ProviderLocationAvailability[];
  availabilityStart?: string;
  availabilityDays: number;
  goToPage(page: number): void;
  shiftWindow(direction: -1 | 1): void;
};

/** One card's grid, which is a `zd-availability-grid` element with its own shadow root. */
type Grid = HTMLElement & { timeslots?: readonly unknown[]; startDate?: string };

/** One provider card, which is a `zd-provider-card` element with its own shadow root. */
type Card = HTMLElement & {
  provider?: ProviderLocation;
  hidePhoto?: boolean;
  insuranceName?: string;
};

/** Get all provider cards in the results. */
function cards(element: Results): Card[] {
  return [...shadow(element).querySelectorAll<Card>('zd-provider-card')];
}

/** Get a part from inside a provider card's shadow DOM. */
function cardPart(card: Card, partName: string): HTMLElement | null {
  return card.shadowRoot?.querySelector(`[part="${partName}"]`) ?? null;
}

async function mountWithAvailability(entries = batch()): Promise<Results> {
  const element = await mountResults(PROVIDERS);
  element.totalCount = 25;
  element.availability = entries;
  await settled(element);
  await settleGrids(element);
  return element;
}

/** The placeholder cards the list renders while `loading` is set. */
function skeletons(element: Results): HTMLElement[] {
  return [...shadow(element).querySelectorAll<HTMLElement>('[part="skeleton"]')];
}

function grids(element: Results): Grid[] {
  return [...shadow(element).querySelectorAll<Grid>('[part="provider-availability"]')];
}

/** The cards' grids update on their own schedule, so settling the list is not enough. */
async function settleGrids(element: Results): Promise<void> {
  await Promise.all(grids(element).map((grid) => settled(grid)));
}

/** The dialog listing one day's times. */
function timesDialog(element: Results): HTMLElement | null {
  return shadow(element).querySelector<HTMLElement>('[part="times-dialog"]');
}

/** The picker inside the times dialog. */
function timesPicker(element: Results): (HTMLElement & { timeslots?: readonly unknown[] }) | null {
  return shadow(element).querySelector('[part="times"]');
}

/** Presses a card's first open day and waits for the dialog and its picker to render. */
async function pressDay(element: Results, card = 0): Promise<void> {
  await settleGrids(element);
  grids(element)
    [card]!.shadowRoot!.querySelector<HTMLButtonElement>('[part="day"]:not([disabled])')!
    .click();
  await settled(element);
  const picker = timesPicker(element);
  if (picker) await settled(picker);
}

/** The count lines from one card's grid, which is what says whether it got the right slots. */
function gridCounts(grid: Grid): string[] {
  const root = grid.shadowRoot;
  if (!root) throw new Error('zd-availability-grid rendered no shadow root');
  return [...root.querySelectorAll('[part="day-count"]')].map(
    (node) => node.textContent?.trim() ?? ''
  );
}

async function mountResults(providers: ProviderLocation[]): Promise<Results> {
  const element = await mount<Results>('<zd-provider-results></zd-provider-results>');
  element.providers = providers;
  await settled(element);
  return element;
}

/**
 * A paged list: two providers in hand out of 25, ten to a page, so there are three pages and
 * `providers.length` is nothing like the total. That gap is what the pager exists for.
 */
async function mountPaged(page = 0): Promise<Results> {
  const element = await mountResults(PROVIDERS);
  element.totalCount = 25;
  element.pageSize = 10;
  element.page = page;
  await settled(element);
  return element;
}

function pagerButton(element: Results, direction: 'previous' | 'next'): HTMLElement {
  return part(element, `pager-${direction}`);
}

/**
 * Read off the attribute rather than the property: Charm's button leaves `disabled` undefined
 * until something sets it, and the attribute is what both the shadow `<button>` and a screen
 * reader are actually going by.
 */
function isDisabled(element: Results, direction: 'previous' | 'next'): boolean {
  return pagerButton(element, direction).hasAttribute('disabled');
}

describe('zd-provider-results', () => {
  it('renders one card per provider', async () => {
    const element = await mountResults(PROVIDERS);
    expect(cards(element)).toHaveLength(2);
  });

  it('shows an empty state when given no providers', async () => {
    const element = await mountResults([]);
    expect(shadow(element).textContent).toContain('No providers');
  });

  it('opens the profile dialog when a provider name is clicked', async () => {
    const element = await mountResults(PROVIDERS);
    const card = cards(element)[1]!;
    const nameButton = cardPart(card, 'name');

    nameButton?.click();
    await settled(element);

    const dialog = shadow(element).querySelector('zd-dialog');
    expect(dialog?.getAttribute('open')).not.toBeNull();
  });

  it('shows the provider profile in the dialog', async () => {
    const element = await mountResults(PROVIDERS);
    const card = cards(element)[0]!;
    const nameButton = cardPart(card, 'name');

    nameButton?.click();
    await settled(element);

    const profile = shadow(element).querySelector('zd-provider-profile');
    expect(profile).not.toBeNull();
  });

  it('closes the dialog when it reports that it closed', async () => {
    const element = await mountResults(PROVIDERS);
    const card = cards(element)[0]!;
    cardPart(card, 'name')?.click();
    await settled(element);

    const dialog = shadow(element).querySelector('zd-dialog') as HTMLElement;
    dialog.dispatchEvent(new Event('dialog-hide', { bubbles: true, composed: true }));
    await settled(element);

    expect(dialog.hasAttribute('open')).toBe(false);
  });

  /*
   * The dialog closes itself when the patient dismisses it, so this component has to hear about
   * it: a flag left true no longer describes the dialog it drives, and pressing the same name
   * again sets a flag that is already set — a no-op, so the profile never comes back.
   */
  it('reopens a profile the patient dismissed', async () => {
    const element = await mountResults(PROVIDERS);
    const name = (): HTMLElement | null => cardPart(cards(element)[0]!, 'name');

    name()?.click();
    await settled(element);

    const dialog = shadow(element).querySelector('zd-dialog') as HTMLElement & { hide(): void };
    dialog.hide();
    await settled(element);

    name()?.click();
    await settled(element);

    expect(dialog.hasAttribute('open')).toBe(true);
  });

  it('derives a display name from first and last name when full_name is absent', async () => {
    const element = await mountResults(PROVIDERS);
    const names = cards(element).map((card) => cardPart(card, 'name')?.textContent?.trim());
    expect(names).toEqual(['Dr. Ada Testerson', 'Bo Sampleton']);
  });

  it('omits the specialty line for a provider with no specialties', async () => {
    const element = await mountResults(PROVIDERS);
    const specialties = cards(element).map((card) => cardPart(card, 'specialty'));
    expect(specialties.filter(Boolean)).toHaveLength(1);
  });

  /*
   * Provider-card is a standalone component — these tests cover the wiring: that host properties
   * reach the cards and that the cards land inside a semantic list.
   */
  it('shows the distance and address on the card', async () => {
    const element = await mountResults(PROVIDERS);
    const where = cardPart(cards(element)[0]!, 'location')?.textContent;

    expect(where).toContain('1 Sandbox Plaza, Brooklyn, NY 11201');
  });

  it('passes hidePhotos to provider cards', async () => {
    const element = await mountResults(PROVIDERS);
    expect(cards(element)[0]!.hidePhoto).toBeFalsy();

    element.hidePhotos = true;
    await settled(element);

    expect(cards(element)[0]!.hidePhoto).toBe(true);
  });

  /* Without a plan named there is nothing for `accepts_patient_insurance` to be relative to. */
  it('passes insuranceName to provider cards', async () => {
    const element = await mountResults(PROVIDERS);
    expect(cards(element)[0]!.insuranceName).toBeFalsy();

    element.insuranceName = 'Test Health PPO';
    await settled(element);

    expect(cards(element)[0]!.insuranceName).toBe('Test Health PPO');
  });

  // A11Y-001. Providers are rendered inside a semantic list for screen reader item counts.
  it('uses native list semantics', async () => {
    const element = await mountResults(PROVIDERS);
    const root = shadow(element);

    expect(root.querySelectorAll('ul > li')).toHaveLength(2);
  });

  it('passes provider data to cards for rendering', async () => {
    const element = await mountResults(PROVIDERS);
    const card = cards(element)[0]!;

    expect(card.provider).toEqual(PROVIDERS[0]);
  });

  /*
   * The count is the total rather than `providers.length`, which is the whole reason it needs a
   * property: page two of 25 holds two providers and saying "2 providers" would be a worse
   * answer than saying nothing.
   */
  describe('the count line', () => {
    it('counts what the search matched, not what is on the page', async () => {
      const element = await mountPaged();

      expect(shadow(element).querySelector('[part="summary"]')?.textContent?.trim()).toBe(
        '25 providers'
      );
    });

    it('says nothing without a total to report', async () => {
      const element = await mountResults(PROVIDERS);

      expect(shadow(element).querySelector('[part="summary"]')).toBeNull();
    });

    it('drops the plural for a single match', async () => {
      const element = await mountResults(PROVIDERS);
      element.totalCount = 1;
      await settled(element);

      expect(shadow(element).querySelector('[part="summary"]')?.textContent?.trim()).toBe(
        '1 provider'
      );
    });

    /*
     * A11Y-002. Paging swaps the list without moving focus, so without this the only feedback a
     * screen reader user gets for pressing Next is that what they were reading has changed.
     */
    it('is a live region, since paging replaces the list silently', async () => {
      const element = await mountPaged();
      const summary = shadow(element).querySelector('[part="summary"]');

      expect(summary?.getAttribute('role')).toBe('status');
      expect(summary?.getAttribute('aria-live')).toBe('polite');
    });
  });

  describe('the pager', () => {
    it('is absent without a total, which is the only way to know where it ends', async () => {
      const element = await mountResults(PROVIDERS);

      expect(shadow(element).querySelector('[part="pager"]')).toBeNull();
    });

    /* One page is not something to page through. */
    it('is absent when everything fits on one page', async () => {
      const element = await mountResults(PROVIDERS);
      element.totalCount = 8;
      element.pageSize = 10;
      await settled(element);

      expect(shadow(element).querySelector('[part="pager"]')).toBeNull();
    });

    it('counts pages from the total and the page size', async () => {
      const element = await mountPaged();

      expect(shadow(element).querySelector('[part="pager-position"]')?.textContent?.trim()).toBe(
        'Page 1 of 3'
      );
    });

    it('disables Previous on the first page and Next on the last', async () => {
      const element = await mountPaged();
      expect(isDisabled(element, 'previous')).toBe(true);
      expect(isDisabled(element, 'next')).toBe(false);

      element.page = 2;
      await settled(element);

      expect(isDisabled(element, 'previous')).toBe(false);
      expect(isDisabled(element, 'next')).toBe(true);
    });

    it('emits page-change and moves its own page on Next', async () => {
      const element = await mountPaged();
      const events: CustomEvent[] = [];
      element.addEventListener('page-change', (event) => events.push(event as CustomEvent));

      pagerButton(element, 'next').click();
      await settled(element);

      expect(events).toHaveLength(1);
      expect(events[0]!.detail.page).toBe(1);
      expect(element.page).toBe(1);
    });

    it('goes back a page on Previous', async () => {
      const element = await mountPaged(2);
      const events: CustomEvent[] = [];
      element.addEventListener('page-change', (event) => events.push(event as CustomEvent));

      pagerButton(element, 'previous').click();

      expect(events[0]!.detail.page).toBe(1);
    });

    /*
     * `page` is a settable property, so a host page's own pager can ask for anything. An
     * out-of-range page is a request the API answers with an empty list, which this component
     * would then render as "no providers match" for a search that matched 25.
     */
    describe('goToPage', () => {
      it('clamps past the last page', async () => {
        const element = await mountPaged();
        element.goToPage(99);

        expect(element.page).toBe(2);
      });

      it('clamps below the first page', async () => {
        const element = await mountPaged(1);
        element.goToPage(-3);

        expect(element.page).toBe(0);
      });

      /* A repeated request is not a page change, and refetching the page in hand is waste. */
      it('says nothing when the page has not moved', async () => {
        const element = await mountPaged(1);
        const events: CustomEvent[] = [];
        element.addEventListener('page-change', (event) => events.push(event as CustomEvent));

        element.goToPage(1);

        expect(events).toHaveLength(0);
      });
    });
  });

  /*
   * The badges hook renders nothing here, which is the part worth pinning: the marks it exists
   * for ("Sponsored", awards) are not in this API, and a default that reserved space or invented
   * a label would put an unsourced claim on every card.
   */
  it('adds no badges of its own', async () => {
    const element = await mountResults(PROVIDERS);

    expect(shadow(element).querySelector('[part="provider-badges"]')).toBeNull();
  });

  describe('availability on the cards', () => {
    /*
     * The standalone case, and the default. A host page with no availability to show gets the
     * list it asked for and nothing else — not a row of empty grids implying the practices have
     * no openings (COMP-004).
     */
    it('renders no grids until availability is supplied', async () => {
      const element = await mountResults(PROVIDERS);

      expect(grids(element)).toHaveLength(0);
      expect(shadow(element).querySelector('[part="window"]')).toBeNull();
    });

    it('gives every card a grid once availability arrives', async () => {
      const element = await mountWithAvailability();

      expect(grids(element)).toHaveLength(2);
    });

    /* The batch answers for many locations at once, so each card has to be handed its own. */
    it('hands each card the slots for its own location', async () => {
      const element = await mountWithAvailability();
      const [first, second] = grids(element);

      expect(gridCounts(first!)[0]).toBe('2 appts');
      expect(gridCounts(second!)[0]).toBe('No appts');
    });

    /*
     * A location the batch did not answer for gets an empty list rather than nothing at all.
     * Nothing would read to the grid as permission to fetch for itself, which would turn one
     * request for the page into one per card — the thing the batch exists to prevent.
     */
    it('leaves a card the batch missed with slots rather than a licence to fetch', async () => {
      const getAvailability = vi.spyOn(availability, 'getAvailability');
      const element = await mountWithAvailability();

      expect(grids(element)[1]!.timeslots).toEqual([]);
      expect(getAvailability).not.toHaveBeenCalled();
    });

    /*
     * The grid is full of buttons, so it must not be nested inside another button. The provider
     * card's clickable name is a button; the availability slot is a sibling in the card layout,
     * not a child of the name button. The axe check below would catch violations.
     */
    it('slots the availability grid into the provider card', async () => {
      const element = await mountWithAvailability();
      const card = cards(element)[0]!;
      const grid = grids(element)[0]!;

      expect(grid.getAttribute('slot')).toBe('availability');
      expect(grid.parentElement).toBe(card);
    });

    /*
     * One control above the list, not one per card. Ten pagers stepping independently would put
     * every card on different dates, and a patient comparing them would be comparing nothing.
     */
    it('renders one window control for the whole list', async () => {
      const element = await mountWithAvailability();

      expect(shadow(element).querySelectorAll('zd-availability-window')).toHaveLength(1);
      for (const grid of grids(element)) {
        expect(grid.shadowRoot!.querySelector('zd-availability-window')).toBeNull();
      }
    });

    it('starts every card on the same day', async () => {
      const element = await mountWithAvailability();
      element.availabilityStart = dayFromToday(7);
      await settled(element);
      await settleGrids(element);

      expect(grids(element).map((grid) => grid.startDate)).toEqual([
        dayFromToday(7),
        dayFromToday(7),
      ]);
    });

    /*
     * Reported, not performed — the same shape as paging. This component never learns the visit
     * reason, so it could not fetch the new window even if it wanted to (COMP-002).
     */
    it('emits window-change with the range it moved to', async () => {
      const element = await mountWithAvailability();
      const events: CustomEvent[] = [];
      element.addEventListener('window-change', (event) => events.push(event as CustomEvent));

      const windowEl = shadow(element).querySelector('zd-availability-window')!;
      windowEl.shadowRoot!.querySelector<HTMLButtonElement>('[part="window-next"]')!.click();
      await settled(element);

      expect(events).toHaveLength(1);
      expect(events[0]!.detail).toEqual({
        startDate: dayFromToday(14),
        endDate: dayFromToday(27),
      });
    });

    /* Nowhere earlier to go on the first window, since the API returns nothing in the past. */
    it('disables the earlier control at today', async () => {
      const element = await mountWithAvailability();
      const windowEl = shadow(element).querySelector('zd-availability-window')!;
      const previous = windowEl.shadowRoot!.querySelector('[part="window-previous"]');

      expect(previous!.hasAttribute('disabled')).toBe(true);
    });

    it('says nothing when the window cannot move any earlier', async () => {
      const element = await mountWithAvailability();
      const events: CustomEvent[] = [];
      element.addEventListener('window-change', (event) => events.push(event as CustomEvent));

      element.shiftWindow(-1);

      expect(events).toHaveLength(0);
    });

    /*
     * A bare day key is not actionable by a parent holding ten cards, so the provider is attached
     * on the way through. Without it, a booking flow could not tell which card was pressed.
     */
    it('forwards day-select with the provider attached', async () => {
      const element = await mountWithAvailability();
      const events: CustomEvent[] = [];
      element.addEventListener('day-select', (event) => events.push(event as CustomEvent));

      const cell = grids(element)[0]!.shadowRoot!.querySelector<HTMLButtonElement>('[part="day"]');
      cell!.click();

      expect(events).toHaveLength(1);
      expect(events[0]!.detail.day).toBe(dayFromToday(0));
      expect(events[0]!.detail.provider).toBe(PROVIDERS[0]);
    });

    /* The grid's own event stops here, so a listener never sees the same press twice. */
    it('does not let a card day-select through unchanged', async () => {
      const element = await mountWithAvailability();
      const details: unknown[] = [];
      element.addEventListener('day-select', (event) =>
        details.push((event as CustomEvent).detail)
      );

      grids(element)[0]!.shadowRoot!.querySelector<HTMLButtonElement>('[part="day"]')!.click();

      expect(details).toHaveLength(1);
    });

    describe('the times dialog', () => {
      it('is closed until a day is pressed', async () => {
        const element = await mountWithAvailability();

        expect(timesDialog(element)?.hasAttribute('open')).toBe(false);
        expect(timesPicker(element)).toBeNull();
      });

      it('opens on a day with that day’s times for that provider', async () => {
        const element = await mountWithAvailability();
        await pressDay(element);

        const picker = timesPicker(element)!;
        expect(timesDialog(element)?.hasAttribute('open')).toBe(true);
        expect(picker.getAttribute('start-date')).toBe(dayFromToday(0));
        expect(picker.getAttribute('provider-location-id')).toBe('pr_a|lo_a');
        expect(picker.timeslots).toHaveLength(2);
        expect(picker.shadowRoot!.querySelectorAll('[part="slot"]')).toHaveLength(2);
      });

      it('names the provider in the heading', async () => {
        const element = await mountWithAvailability();
        await pressDay(element);

        expect(timesDialog(element)!.querySelector('[slot="heading"]')?.textContent).toBe(
          'Dr. Ada Testerson'
        );
      });

      it('asks the host for nothing, since the batch already answered', async () => {
        const element = await mountWithAvailability();
        const requests = vi.fn<(event: Event) => void>();
        element.addEventListener('availability-request', requests);
        await pressDay(element);

        expect(requests).not.toHaveBeenCalled();
        expect(timesPicker(element)!.shadowRoot!.querySelector('[part="slot"]')).not.toBeNull();
      });

      it('stays closed when day-select is cancelled', async () => {
        const element = await mountWithAvailability();
        element.addEventListener('day-select', (event) => event.preventDefault());
        await pressDay(element);

        expect(timesDialog(element)?.hasAttribute('open')).toBe(false);
      });

      it('emits slot-select with the provider and closes on a time', async () => {
        const element = await mountWithAvailability();
        const events: CustomEvent[] = [];
        element.addEventListener('slot-select', (event) => events.push(event as CustomEvent));
        await pressDay(element);

        const slot = timesPicker(element)!.shadowRoot!.querySelector<HTMLElement>('[part="slot"]')!;
        slot.click();
        await settled(element);

        expect(events).toHaveLength(1);
        expect(events[0]!.detail.startTime).toBe(batch()[0]!.timeslots![0]!.start_time);
        expect(events[0]!.detail.providerLocationId).toBe('pr_a|lo_a');
        expect(events[0]!.detail.provider).toBe(PROVIDERS[0]);
        expect(timesDialog(element)?.hasAttribute('open')).toBe(false);
      });

      it('reopens after the patient dismisses it', async () => {
        const element = await mountWithAvailability();
        await pressDay(element);
        timesDialog(element)!.dispatchEvent(new CustomEvent('dialog-hide'));
        await settled(element);
        expect(timesDialog(element)?.hasAttribute('open')).toBe(false);

        await pressDay(element);
        expect(timesDialog(element)?.hasAttribute('open')).toBe(true);
      });

      it('passes axe checks while open', async () => {
        const element = await mountWithAvailability();
        await pressDay(element);
        await expectNoViolations(element);
      });
    });

    /* The count line and the window control share a row, and the count still announces itself. */
    it('keeps the count line beside the window control', async () => {
      const element = await mountWithAvailability();
      const header = shadow(element).querySelector('[part="header"]');

      expect(header!.querySelector('[part="summary"]')).not.toBeNull();
      expect(header!.querySelector('zd-availability-window')).not.toBeNull();
    });
  });

  describe('loading', () => {
    it('shows a page of skeleton cards in place of providers', async () => {
      const element = await mountResults(PROVIDERS);
      element.pageSize = 4;
      element.loading = true;
      await settled(element);

      expect(skeletons(element)).toHaveLength(4);
      expect(skeletons(element).every((card) => card.hasAttribute('loading'))).toBe(true);
      expect(shadow(element).querySelector('[part="provider"]')).toBeNull();
    });

    /* "No providers match" for a search that has not answered yet would be a wrong answer. */
    it('does not show the empty state while loading', async () => {
      const element = await mountResults([]);
      element.loading = true;
      await settled(element);

      expect(shadow(element).querySelector('[part="empty"]')).toBeNull();
      expect(skeletons(element)).toHaveLength(10);
    });

    it('announces one status for the whole list', async () => {
      const element = await mountResults([]);
      element.loading = true;
      await settled(element);

      expect(part(element, 'loading').textContent?.trim()).toBe('Loading providers');
      expect(part(element, 'list').getAttribute('aria-hidden')).toBe('true');
    });

    /* The count and dates belong to the answer still in flight, so they are placeholders too. */
    it('shows skeletons for the count and window control in place of the header', async () => {
      const element = await mountResults(PROVIDERS);
      element.totalCount = 3;
      element.loading = true;
      await settled(element);

      const header = part(element, 'header-skeleton');
      expect(header.getAttribute('aria-hidden')).toBe('true');
      expect(header.querySelectorAll('zd-skeleton')).toHaveLength(2);
      expect(shadow(element).querySelector('[part="summary"]')).toBeNull();
      expect(shadow(element).querySelector('zd-availability-window')).toBeNull();
    });

    /*
     * The list is busy while it is replaced, and the status is outside it: a busy ancestor can hold
     * a live region's announcement back, which would silence the one thing said.
     */
    it('marks the list busy without putting the status inside it', async () => {
      const element = await mountResults(PROVIDERS);
      const region = part(element, 'results');
      expect(region.getAttribute('aria-busy')).toBe('false');

      element.loading = true;
      await settled(element);

      expect(part(element, 'results')).toBe(region);
      expect(region.getAttribute('aria-busy')).toBe('true');
      expect(part(element, 'loading').closest('[aria-busy="true"]')).toBeNull();

      element.loading = false;
      await settled(element);
      expect(region.getAttribute('aria-busy')).toBe('false');
    });

    /* A second press while the page is in flight would ask for a page past the one coming. */
    it('keeps the pager in place but disabled', async () => {
      const element = await mountPaged(1);
      element.loading = true;
      await settled(element);

      expect(isDisabled(element, 'previous')).toBe(true);
      expect(isDisabled(element, 'next')).toBe(true);
    });

    it('renders the providers once loading clears', async () => {
      const element = await mountResults(PROVIDERS);
      element.loading = true;
      await settled(element);

      element.loading = false;
      await settled(element);

      expect(skeletons(element)).toHaveLength(0);
      expect(cards(element)).toHaveLength(2);
    });
  });

  describe('accessibility', () => {
    it('passes axe checks with providers', async () => {
      const element = await mountResults(PROVIDERS);

      await expectNoViolations(element);
    });

    /*
     * The empty state is its own markup rather than a shorter list, so it is its own
     * check (A11Y-005). An empty `<ul>` in place of the message would pass every
     * assertion above and fail here.
     */
    it('passes axe checks when empty', async () => {
      const element = await mountResults([]);

      await expectNoViolations(element);
    });

    /* Selection adds `aria-current` to one card, which is markup nothing else covers. */
    it('passes axe checks with a provider selected', async () => {
      const element = await mountResults(PROVIDERS);
      element.selectedId = 'pr_b|lo_b';
      await settled(element);

      await expectNoViolations(element);
    });

    /*
     * The count line and the pager are markup no other state renders, and the pager's middle
     * page is the only one where neither button is disabled (A11Y-005).
     */
    /* Skeleton cards and a disabled pager are markup no other state renders (A11Y-005). */
    it('passes axe checks while loading', async () => {
      const element = await mountPaged(1);
      element.loading = true;
      await settled(element);

      await expectNoViolations(element);
    });

    it('passes axe checks with the count line and pager', async () => {
      const element = await mountPaged(1);

      await expectNoViolations(element);
    });

    /*
     * The one arrangement most likely to break: a grid of buttons per card, plus the shared window
     * control. A grid rendered inside `part="provider"` — itself a button — is axe's
     * `nested-interactive`, and this is the check that would catch it (A11Y-005).
     */
    it('passes axe checks with availability on every card', async () => {
      const element = await mountWithAvailability();

      await expectNoViolations(element);
    });
  });
});

describe('zd-provider-results annotations', () => {
  /** The light-DOM text a card was handed for one of its annotation slots. */
  function slotted(card: Card, name: string): string | undefined {
    return card.querySelector(`[slot="${name}"]`)?.textContent ?? undefined;
  }

  async function mountAnnotated(annotations: Record<string, unknown>): Promise<Results> {
    const element = await mountResults(PROVIDERS);
    (element as Results & { annotations?: unknown }).annotations = annotations;
    await settled(element);
    return element;
  }

  it('renders annotations per provider', async () => {
    const element = await mountAnnotated({
      'pr_a|lo_a': { reason: 'Sees patients for skin checks', review: 'Thorough and kind' },
      'pr_b|lo_b': { sponsored: true },
    });
    const [first, second] = cards(element);

    expect(slotted(first!, 'reason')).toBe('Sees patients for skin checks');
    expect(slotted(first!, 'review')).toBe('Thorough and kind');
    expect(slotted(first!, 'sponsored')).toBeUndefined();
    expect(slotted(second!, 'reason')).toBeUndefined();
    expect(slotted(second!, 'sponsored')).toBeDefined();
  });

  it('renders the Sponsored label from the component, not caller text', async () => {
    const element = await mountAnnotated({
      'pr_a|lo_a': { sponsored: true },
      'pr_b|lo_b': { sponsored: false },
    });
    const [first, second] = cards(element);

    expect(slotted(first!, 'sponsored')).toBe('Sponsored');
    expect(slotted(second!, 'sponsored')).toBeUndefined();
  });

  it('escapes annotation text', async () => {
    const element = await mountAnnotated({ 'pr_a|lo_a': { reason: '<b>Bold</b> claim' } });
    const [first] = cards(element);

    expect(slotted(first!, 'reason')).toBe('<b>Bold</b> claim');
    expect(first!.querySelector('b')).toBeNull();
  });

  it('ignores annotations for providers not in the list', async () => {
    const element = await mountAnnotated({ 'pr_z|lo_z': { reason: 'Not on this page' } });

    expect(cards(element)).toHaveLength(2);
    expect(shadow(element).textContent).not.toContain('Not on this page');
    for (const card of cards(element)) expect(slotted(card, 'reason')).toBeUndefined();
  });

  it('reads annotations from a JSON block', async () => {
    const element = await mount<Results>(
      `<zd-provider-results>${jsonBlock('providers', PROVIDERS)}${jsonBlock('annotations', {
        'pr_a|lo_a': { reason: 'Sees patients for skin checks' },
      })}</zd-provider-results>`
    );
    expect(slotted(cards(element)[0]!, 'reason')).toBe('Sees patients for skin checks');
  });

  it('passes axe checks with annotations', async () => {
    const element = await mountAnnotated({
      'pr_a|lo_a': { reason: 'Sees patients for skin checks', sponsored: true },
      'pr_b|lo_b': { review: 'Thorough and kind' },
    });
    await expectNoViolations(element);
  });
});

describe('zd-provider-results markup hydration', () => {
  it('renders the same from JSON blocks as from the properties', async () => {
    const fromProperty = await mountResults(PROVIDERS);
    fromProperty.availability = batch();
    await settled(fromProperty);
    // Without handoff, so both lists offer the same "Book now" button.
    const fromMarkup = await mount<Results>(
      `<zd-provider-results disable-handoff>${jsonBlock('providers', PROVIDERS)}${jsonBlock('availability', batch())}</zd-provider-results>`
    );

    // Each card renders its provider in its own shadow root, so compare the cards' text too.
    const cardText = (element: Results) =>
      [...shadow(element).querySelectorAll<HTMLElement>('zd-provider-card')].map(renderedText);

    expect(cardText(fromMarkup)).toHaveLength(2);
    expect(cardText(fromMarkup)[0]).toContain('Ada Testerson');
    expect(cardText(fromMarkup)).toEqual(cardText(fromProperty));
    expect(renderedText(fromMarkup)).toBe(renderedText(fromProperty));
  });

  it('lets a property set before upgrade win over the block', async () => {
    const chosen = [PROVIDERS[1]!];
    const element = await mountBeforeUpgrade<Results>(
      `<zd-provider-results>${jsonBlock('providers', PROVIDERS)}</zd-provider-results>`,
      { providers: chosen }
    );
    expect(element.providers).toBe(chosen);
  });

  it('fetches no availability when it is supplied in markup', async () => {
    const getAvailability = vi.spyOn(availability, 'getAvailability');
    await mount<Results>(
      `<zd-provider-results>${jsonBlock('providers', PROVIDERS)}${jsonBlock('availability', batch())}</zd-provider-results>`
    );
    expect(getAvailability).not.toHaveBeenCalled();
  });
});

describe('zd-provider-results handoff', () => {
  /** An invented Zocdoc profile path, not a real provider (PHI-002). */
  const PROFILE_URL = 'https://www.zocdoc.com/doctor/test-provider-12345';
  const LINKED = PROVIDERS.map((location) => ({
    ...location,
    provider: {
      ...location.provider,
      profile_url: `${PROFILE_URL}-${location.provider.provider_id}`,
    },
  }));

  let navigate: MockInstance<typeof handoff.navigateTo>;

  beforeEach(() => {
    navigate = vi.spyOn(handoff, 'navigateTo').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Two of 25 providers, so the pager would render, with availability, so the window would. */
  function hydrated(attrs = ''): Promise<Results> {
    return mount<Results>(
      `<zd-provider-results total-count="25" page-size="10" ${attrs}>${jsonBlock('providers', LINKED)}${jsonBlock('availability', batch())}</zd-provider-results>`
    );
  }

  function bookLinks(element: Results): (HTMLElement | null)[] {
    return cards(element).map((card) => cardPart(card, 'book'));
  }

  it('hydrated results show Book now on every card', async () => {
    const links = bookLinks(await hydrated());

    expect(links).toHaveLength(2);
    for (const link of links) {
      expect(link?.textContent?.trim()).toMatch(/^Book now/);
      expect(link?.getAttribute('href')).toMatch(/^https:\/\/www\.zocdoc\.com\//);
    }
  });

  it('day cell tap in handoff mode opens the times dialog rather than leaving the page', async () => {
    const element = await hydrated();
    const booked = vi.fn<(event: Event) => void>();
    element.addEventListener('book-select', booked);

    await pressDay(element);

    expect(booked).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(timesDialog(element)?.hasAttribute('open')).toBe(true);
  });

  it('does not tell screen readers a day opens Zocdoc, since it opens the dialog', async () => {
    const element = await hydrated();
    await settleGrids(element);

    expect(
      grids(element)[0]!.shadowRoot!.querySelector('[part="day"]:not([disabled]) .visually-hidden')
    ).toBeNull();
  });

  it('links each time in the dialog to Zocdoc in handoff mode', async () => {
    const element = await hydrated();
    await pressDay(element);

    const slot = timesPicker(element)!.shadowRoot!.querySelector('[part="slot"]');
    expect(slot?.getAttribute('href')).toContain('test-provider-12345-pr_a?');
    expect(slot?.textContent).toContain('opens Zocdoc');
  });

  it('leaves the times in the dialog as buttons with disable-handoff', async () => {
    const element = await hydrated('disable-handoff');
    await pressDay(element);

    const slot = timesPicker(element)!.shadowRoot!.querySelector('[part="slot"]');
    expect(slot).not.toBeNull();
    expect(slot!.hasAttribute('href')).toBe(false);
  });

  it('preventDefault on slot-select stops a time in the dialog following its link', async () => {
    const element = await hydrated();
    element.addEventListener('slot-select', (event) => event.preventDefault());
    await pressDay(element);

    const slot = timesPicker(element)!.shadowRoot!.querySelector<HTMLElement>('[part="slot"]')!;
    const link = slot.shadowRoot!.querySelector('a')!;
    const click = new MouseEvent('click', { bubbles: true, composed: true, cancelable: true });
    link.dispatchEvent(click);

    expect(click.defaultPrevented).toBe(true);
    expect(timesDialog(element)?.hasAttribute('open')).toBe(true);
  });

  it('passes axe checks with the times dialog open in handoff mode', async () => {
    const element = await hydrated();
    await pressDay(element);
    await expectNoViolations(element);
  });

  it('pager and window control hidden when hydrated, shown with interactive', async () => {
    const hidden = await hydrated();
    const shown = await hydrated('interactive');

    expect(shadow(hidden).querySelector('[part="pager"]')).toBeNull();
    expect(shadow(hidden).querySelector('zd-availability-window')).toBeNull();
    expect(shadow(shown).querySelector('[part="pager"]')).not.toBeNull();
    expect(shadow(shown).querySelector('zd-availability-window')).not.toBeNull();
  });

  it('disable-handoff leaves the cards without links', async () => {
    const element = await hydrated('disable-handoff');

    expect(bookLinks(element).map((link) => link?.hasAttribute('href'))).toEqual([false, false]);
  });

  it('property-driven results show Book now as a button that emits provider-select', async () => {
    const element = await mountResults(LINKED);
    element.availability = batch();
    element.totalCount = 25;
    element.pageSize = 10;
    await settled(element);

    const links = bookLinks(element);
    expect(links.map((link) => link?.hasAttribute('href'))).toEqual([false, false]);

    const chosen: CustomEvent[] = [];
    const booked = vi.fn<(event: Event) => void>();
    element.addEventListener('provider-select', (event) => chosen.push(event as CustomEvent));
    element.addEventListener('book-select', booked);
    links[1]!.shadowRoot!.querySelector('button')!.click();

    expect(chosen.map((event) => event.detail.provider.provider_location_id)).toEqual([
      'pr_b|lo_b',
    ]);
    expect(booked).not.toHaveBeenCalled();
    expect(element.selectedId).toBe('pr_b|lo_b');
    expect(shadow(element).querySelector('[part="pager"]')).not.toBeNull();
    grids(element)[0]!.shadowRoot!.querySelector<HTMLButtonElement>('[part="day"]')!.click();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('passes axe checks when hydrated', async () => {
    await expectNoViolations(await hydrated());
  });
});
