// The Apple Music Home tab — or, until a session is ready, the setup flow.
//
// Elbert's own Home is the model, drawn with the same parts (`SpotlightCard`,
// `SectionHeading`, the media tiles with their hover Play): a spotlight on the
// weekly "New Music" mix (Play, or open it) with the account's pins beside it;
// then the feed of shelves — Recently Played, Playlists Made for You as big
// tiles, Stations, New Releases, Acoustic, … — every tile playable in one
// click; and Replay last, as a banner. A phone shows the spotlight alone (pins
// live on its Library tab).
//
// Request budget. Home costs three requests however many shelves Apple has:
// `/v1/me/recommendations` (MusicKit's Get Recommendations — the whole feed in
// one answer, cached 15 min), Recently Played, and the pins; Replay adds one
// when the end of the feed is reached. The shelves are already in hand, so
// revealing them as you scroll saves widgets and cover downloads (a few dozen
// at a time, not ~200), not requests. A pull-to-refresh within
// REFRESH_COOLDOWN of the last one is served from the cache.
//
// Apple's charts and editorial Browse rows used to live here and were removed
// on purpose: ~260 more cover downloads and two heavy calls per open (both
// seen returning 429), for generic filler. Don't reinstate them.

import {
  Button,
  Card,
  CardRail,
  Column,
  EmptyCard,
  Icon,
  IconButton,
  Loader,
  MediaRow,
  type Page,
  PinStrip,
  Row,
  ScrollPage,
  SectionHeading,
  SlideIn,
  Spacer,
  SpotlightCard,
  Stagger,
  SubNav,
  Text,
} from '@evolvedmesh/elbert-plugin-sdk';
import { invalidate } from '../cache';
import { settings } from '../connection';
import { pins, recentlyPlayed, recommendations, replayYears } from '../data';
import { activeCount } from '../downloads';
import type { Item, Pin, RecommendationGroup } from '../orchard/client';
import { sizedArtwork } from '../orchard/client';
import { managed } from '../orchard/managed';
import { buildShelves, pickSpotlight, type ReplayCard, replayCard, type Shelf, type Spotlight, shelfData } from '../shelves';
import { definePage, errorText, gutter, isCompact, LoadMore, lazyRoom, onClose, openItem, openPin, pinCard, SECTION, tabs, watchDownloads } from './common';
import { playItem } from './play_item';
import { SetupFlow, SetupView } from './setup';

/** Shelves drawn on open, and added each time the end of the feed scrolls into view. */
const FIRST_SHELVES = 4;
const MORE_SHELVES = 3;

/** A pull-to-refresh sooner than this after the last real one re-reads the cache. */
const REFRESH_COOLDOWN = 20_000;

/** The pins the panel beside the spotlight lists (two rows of two); the rest are a tap away on Library. */
const PANEL_PINS = 4;

/** The spotlight's cover is drawn up to 152 px, so 400 covers it at 2×. */
const SPOTLIGHT_PX = 400;

type Load = 'loading' | 'ready' | 'error';

interface Home {
  setup: SetupFlow;
  groups: RecommendationGroup[];
  recent: Item[];
  pins: Pin[];
  spotlightBusy: boolean;
  revealed: number;
  recs: Load;
  recsError: string;
  recentLoad: Load;
  replayRequested: boolean;
  /** `none` also covers a failure: Replay is a bonus here, the Replay tab shows the real error. */
  replay: ReplayCard | 'idle' | 'loading' | 'none';
  lastRefresh: number;
  loaded: boolean;
}

const shelvesOf = (m: Home) => buildShelves(m.groups, m.recent);

const settled = (m: Home) => m.recs !== 'loading' && m.recentLoad !== 'loading';

/** Redraws, and — once the feed is exhausted — asks for Replay. */
function advance(m: Home, page: Page) {
  if (settled(m) && m.revealed >= shelvesOf(m).length && !m.replayRequested) {
    m.replayRequested = true;
    void loadReplay(m, page);
  }
  page.refresh();
}

async function loadReplay(m: Home, page: Page) {
  m.replay = 'loading';
  page.refresh();
  try {
    m.replay = replayCard(await replayYears()) ?? 'none';
  } catch {
    m.replay = 'none';
  }
  page.refresh();
}

async function load(m: Home, page: Page, force = false) {
  if (force && Date.now() - m.lastRefresh >= REFRESH_COOLDOWN) {
    m.lastRefresh = Date.now();
    invalidate('recs');
    invalidate('recent');
    invalidate('pins');
    invalidate('replay:index');
  }
  m.revealed = FIRST_SHELVES;
  m.replayRequested = false;
  m.replay = 'idle';

  const recs = recommendations()
    .then((groups) => {
      m.groups = groups;
      m.recs = 'ready';
    })
    .catch((e) => {
      m.recs = 'error';
      m.recsError = errorText(e);
    });
  const recent = recentlyPlayed()
    .then((items) => {
      m.recent = items;
      m.recentLoad = 'ready';
    })
    .catch(() => {
      // Apple's own Recently Played group (in the recommendations) stands in.
      m.recent = [];
      m.recentLoad = 'error';
    });
  const pinned = pins()
    .then((list) => {
      m.pins = list;
      page.refresh();
    })
    .catch(() => {});

  // Draw as soon as either feed lands; the order is rebuilt when the other does.
  const draw = () => advance(m, page);
  await Promise.all([recs.then(draw), recent.then(draw), pinned]);
}

// ---- Views -----------------------------------------------------------------------------

function Title({ page }: { page: Page }) {
  const side = gutter(page);
  return (
    <Column key="title" padding={[0, side, 20, side]}>
      <Row gap={10}>
        <Icon name="music-4" color="primary" size={26} />
        <Column flex={1}>
          <Text role="headlineMedium" weight={700} size={28}>
            Apple Music
          </Text>
        </Column>
        {isCompact(page) ? (
          <IconButton icon="folder-down" label="Downloads" badge={activeCount()} onPress={() => elbert.ui.navigate(`${SECTION}/downloads`)} />
        ) : null}
      </Row>
    </Column>
  );
}

function SpotlightView({ m, page, spot }: { m: Home; page: Page; spot: Spotlight }) {
  return (
    <SpotlightCard
      key="spotlight"
      icon="list-music"
      coverUrl={sizedArtwork(spot.item.artwork, SPOTLIGHT_PX)}
      eyebrow={spot.eyebrow}
      title={spot.item.name}
      subtitle={spot.details}
      busy={m.spotlightBusy}
      onPress={() => openItem(spot.item)}
      onPlay={async () => {
        if (m.spotlightBusy) return;
        m.spotlightBusy = true;
        page.refresh();
        try {
          await playItem(spot.item);
        } finally {
          m.spotlightBusy = false;
          page.refresh();
        }
      }}
      openLabel="Open"
      openIcon="arrow-up-right"
      onOpen={() => openItem(spot.item)}
    />
  );
}

/** The first pins, two to a row; "See all" opens them all on Library. */
function PinsPanel({ list }: { list: Pin[] }) {
  const shown = list.slice(0, PANEL_PINS);
  const rows: Pin[][] = [];
  for (let i = 0; i < shown.length; i += 2) rows.push(shown.slice(i, i + 2));
  return (
    <Card key="pins" tone="low" radius="extraLarge" padding={[12, 8, 8, 20]}>
      <Row gap={8}>
        <Icon name="pin" color="primary" size={18} />
        <Column flex={1}>
          <Text role="titleMedium" weight={800}>
            Pinned
          </Text>
        </Column>
        <Button variant="text" label="See all" onPress={() => elbert.ui.navigate(`${SECTION}/library`, { mode: 'go' })} />
      </Row>
      <Spacer size={4} />
      {rows.map((row) => (
        <Row key={row[0].id} gap={12}>
          {row.map((pin) => {
            const card = pinCard(pin);
            return (
              <Column key={pin.id} flex={1}>
                <MediaRow title={card.title} subtitle={card.subtitle} coverUrl={card.coverUrl} onPress={() => openPin(pin)} />
              </Column>
            );
          })}
          {/* An odd pin keeps to its column. */}
          {row.length < 2 ? <Spacer key="filler" flex={1} /> : null}
        </Row>
      ))}
    </Card>
  );
}

// The spotlight and the pins: side by side on a wide page, as Elbert's Home
// puts what's playing beside the week; stacked (pins as chips) on a narrower
// one; the spotlight alone on a phone, whose pins are on the Library tab.
function TopRow({ m, page }: { m: Home; page: Page }) {
  const spot = pickSpotlight(m.groups, m.recent);
  const spotlight = spot ? <SpotlightView m={m} page={page} spot={spot} /> : null;
  const side = gutter(page);
  if (page.layout === 'expanded') {
    return (
      <Column key="top" padding={[0, side]}>
        {spotlight && m.pins.length ? (
          <Row gap={16} align="stretch">
            <Column flex={7} justify="center">
              {spotlight}
            </Column>
            <Column flex={5}>
              <PinsPanel list={m.pins} />
            </Column>
          </Row>
        ) : (
          (spotlight ?? (m.pins.length ? <PinsPanel list={m.pins} /> : null))
        )}
      </Column>
    );
  }
  return (
    <Column key="top" padding={[0, side]} gap={16}>
      {spotlight}
      {!isCompact(page) && m.pins.length ? (
        <PinStrip
          key="pin-strip"
          items={m.pins.map(pinCard)}
          onOpen={(index) => {
            const pin = m.pins[index];
            if (pin) return openPin(pin);
          }}
        />
      ) : null}
    </Column>
  );
}

function ShelfView({ page, shelf, delay }: { page: Page; shelf: Shelf; delay: number }) {
  const data = shelfData(shelf, delay);
  const side = gutter(page);
  const open = (index: number) => {
    const item = shelf.items[index];
    if (item) return openItem(item);
  };
  // A tile's hover Play button.
  const play = (index: number) => {
    const item = shelf.items[index];
    if (item) return playItem(item);
  };
  return (
    <SlideIn key={`shelf-${data.key}`} delayMs={data.delay}>
      <Column padding={[0, side, 36, side]} gap={6}>
        <SectionHeading title={data.title} caption={data.reason} />
        {data.kind === 'feature' ? (
          <CardRail cardWidth={260} items={data.items} onOpen={open} onPlay={play} />
        ) : (
          <CardRail size={data.kind === 'stations' ? 'artist' : 'home'} items={data.items} onOpen={open} onPlay={play} />
        )}
      </Column>
    </SlideIn>
  );
}

/**
 * The latest Replay year as a banner: its headline number, and the way into the
 * Replay tab. A plain card: Elbert's decorations (gradients, orbs) are painted
 * square, so they would stick out of a card's rounded corners.
 */
function ReplayBanner({ page, replay }: { page: Page; replay: ReplayCard }) {
  const open = () => elbert.ui.navigate(`${SECTION}/replay`, { mode: 'go' });
  return (
    <Card tone="high" radius="extraLarge" padding={[28, 24, 28, 28]} onPress={open}>
      <Row gap={18}>
        <Icon name="chart-no-axes-column" color="primary" size={34} />
        <Column flex={1} gap={4}>
          <Text role="headlineMedium" weight={800} maxLines={1}>
            {replay.title}
          </Text>
          {replay.hasHeadline ? (
            <Text role="headlineSmall" color="primary" weight={700} maxLines={1}>
              {replay.headline}
            </Text>
          ) : null}
          <Text role="bodyMedium" color="onSurfaceVariant" maxLines={1}>
            {replay.subtitle}
          </Text>
        </Column>
        {isCompact(page) ? (
          <Icon name="chevron-right" color="onSurfaceVariant" size={24} />
        ) : (
          <Button label="Open Replay" icon="chart-no-axes-column" onPress={open} />
        )}
      </Row>
    </Card>
  );
}

function Feed({ m, page }: { m: Home; page: Page }) {
  const side = gutter(page);
  const shelves = shelvesOf(m);
  const visible = shelves.slice(0, m.revealed);
  const done = settled(m);
  return (
    <Stagger durationMs={700}>
      <ScrollPage onRefresh={() => load(m, page, true)}>
        <SlideIn key="head">
          <Title page={page} />
        </SlideIn>
        <SlideIn key="nav" delayMs={40}>
          <Column padding={[0, side, 24, side]} align="start">
            {isCompact(page) ? (
              <Button variant="chip" icon="arrow-left" label="Your library" onPress={() => elbert.ui.navigate('/', { mode: 'go' })} />
            ) : (
              <Column key="tabs" align="stretch">
                <SubNav tabs={tabs()} current={SECTION} />
              </Column>
            )}
          </Column>
        </SlideIn>
        {m.recs === 'loading' ? <Loader key="top-loading" /> : null}
        {m.recs === 'error' ? (
          <Text key="top-error" color="error" align="center">
            {m.recsError}
          </Text>
        ) : null}
        {m.recs === 'ready' ? (
          <SlideIn key="top" delayMs={80}>
            <TopRow m={m} page={page} />
          </SlideIn>
        ) : null}
        {/* The gap under the top row, and what keeps only the nearby shelves built. */}
        {lazyRoom()}
        {!visible.length && !done ? <Loader key="shelves-loading" /> : null}
        {!visible.length && done ? (
          <Column key="shelves-empty" padding={[0, side, 36, side]}>
            <EmptyCard icon="sparkles" title="Nothing to recommend yet" text="Play some music and check back." />
          </Column>
        ) : null}
        {visible.map((shelf, i) => (
          <ShelfView page={page} shelf={shelf} delay={i < FIRST_SHELVES ? i * 50 : 0} />
        ))}
        {/* Draws the next few shelves as the user nears the end of these. */}
        {done && m.revealed < shelves.length ? (
          <LoadMore
            count={m.revealed}
            onLoadMore={() => {
              if (m.revealed >= shelves.length) return;
              m.revealed += MORE_SHELVES;
              advance(m, page);
            }}
          />
        ) : null}
        {m.replay === 'loading' ? <Loader key="replay-loading" /> : null}
        {typeof m.replay === 'object' ? (
          <SlideIn key="replay">
            <Column padding={[0, side, 32, side]}>
              <ReplayBanner page={page} replay={m.replay} />
            </Column>
          </SlideIn>
        ) : null}
      </ScrollPage>
    </Stagger>
  );
}

definePage<Home>('home', {
  open(page) {
    const model: Omit<Home, 'setup'> = {
      groups: [],
      recent: [],
      pins: [],
      spotlightBusy: false,
      revealed: FIRST_SHELVES,
      recs: 'loading',
      recsError: '',
      recentLoad: 'loading',
      replayRequested: false,
      replay: 'idle',
      lastRefresh: 0,
      loaded: false,
    };
    const m = model as Home;
    // The feed loads the first time the session turns out to be ready.
    const start = () => {
      if (m.setup.ready && !m.loaded) {
        m.loaded = true;
        void load(m, page);
      }
      page.refresh();
    };
    m.setup = new SetupFlow(start);
    onClose(page, () => m.setup.dispose());
    watchDownloads(page);
    // A managed server out of date with the bundled source is rebuilt on open.
    if (settings.orchardEnabled && settings.orchardManaged) void managed.ensureCurrent();
    setTimeout(start, 0);
    return m;
  },
  render(m, page) {
    if (!m.setup.ready) {
      return (
        <ScrollPage>
          <SetupView flow={m.setup} />
        </ScrollPage>
      );
    }
    return <Feed m={m} page={page} />;
  },
});
