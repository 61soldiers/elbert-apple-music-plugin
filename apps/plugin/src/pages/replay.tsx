// Apple Music **Replay**: the account's own listening summary, straight from
// Apple — a year, any month of any year, or every year added together, plus
// an animated "Wrapped" story of a year (`wrapped.tsx`).
//
// Deliberately *not* Elbert's statistics page. Apple counts every device the
// account plays on; Elbert counts what played in Elbert. Showing them as one
// number would be wrong both ways, so they are separate sections that each
// say whose figure they show.
//
// Apple's quirks, all load-bearing:
// - Songs carry plays but **no listen time**; the page shows "≈" minutes
//   (plays × the song's length) and says it is an estimate.
// - The year in progress has **no totals** (Apple finalises a year when it
//   ends), so its hero sums the months and says so — and its song play counts
//   are a snapshot that can lag behind those hours, which the page also says.
// - Apple ranks by year only; a month gets listen time, counts and
//   milestones. A month's rankings therefore come from Elbert's own history
//   of Apple Music plays ("In Elbert"), never mixed into Apple's numbers.
// - Genres have no catalog page, so they aren't tappable.

import {
  BadgeRail,
  BarChart,
  Card,
  CardRail,
  type Child,
  ChipPicker,
  Column,
  CountTiles,
  EmptyState,
  ErrorView,
  LinkCard,
  NoteCard,
  type Page,
  RankList,
  Row,
  ScrollPage,
  SectionScaffold,
  Segmented,
  ShareBars,
  SlideIn,
  Stagger,
  StatHero,
  StatusLine,
  Text,
} from '@evolvedmesh/elbert-plugin-sdk';
import { invalidate } from '../cache';
import { replay, replayYears } from '../data';
import { groupDigits } from '../format';
import { type Item, itemSubtitle, type Summary, type SummaryEntry, sizedArtwork } from '../orchard/client';
import { IMPORT_PROVIDER } from '../privacy/parse';
import type { AllTime } from '../replay/alltime';
import { ArtIndex, detailBars, detailHero, detailRows, type HistoryStats } from '../replay/detail';
import { loadAllTime, monthsOf, withListening } from '../replay/load';
import { calendarDate, estimatedMinutes, milestoneArt, milestoneLabel } from '../replay/story';
import { formatMinutes, heroTime, isTimeUnit, TIME_UNITS, type TimeUnit } from '../replay/time';
import { onTimeUnitChange, setTimeUnit, timeUnit } from '../replay/unit';
import { definePage, edge, errorText, gutter, isCompact, onClose, openItem, PageLoader, routes, SECTION, tabs, watchDownloads } from './common';

/** The cards are 150–180 logical px; 360 covers them at 2×. */
const CARD_PX = 360;

type Mode = 'year' | 'month' | 'all';

const MODES = [
  { value: 'year', label: 'Year', icon: 'calendar' },
  { value: 'month', label: 'Month', icon: 'calendar-days' },
  { value: 'all', label: 'All time', icon: 'infinity' },
];

const hasTotals = (s: Summary) => s.listenTimeInMinutes > 0;

/** Apple's listen time where it has one, else the play count (songs never have minutes). */
export function entryCaption(e: SummaryEntry, unit: TimeUnit, songs = false): string {
  const plays = e.playCount === 1 ? '1 play' : `${groupDigits(e.playCount)} plays`;
  if (e.listenTimeInMinutes > 0) return `${formatMinutes(e.listenTimeInMinutes, unit)} · ${plays}`;
  const est = songs ? estimatedMinutes(e) : 0;
  return est >= 1 ? `${plays} · ≈ ${formatMinutes(est, unit)}` : plays;
}

const railCards = (entries: SummaryEntry[], unit: TimeUnit) =>
  entries.map((e) => ({ id: e.item?.id ?? '', title: e.name, subtitle: entryCaption(e, unit), coverUrl: sizedArtwork(e.item?.artwork, CARD_PX) }));

const songRows = (entries: SummaryEntry[], unit: TimeUnit) =>
  entries.map((e) => ({
    id: e.item?.id ?? '',
    title: e.name,
    subtitle: e.item ? itemSubtitle(e.item) : '',
    coverUrl: sizedArtwork(e.item?.artwork, 96),
    caption: entryCaption(e, unit, true),
    disabled: !e.item,
  }));

const milestoneCards = (s: { milestones: Summary['milestones'] }) =>
  s.milestones.map((m) => ({
    art: milestoneArt(m.artworkLight || m.artworkDark),
    artDark: milestoneArt(m.artworkDark || m.artworkLight),
    label: milestoneLabel(m),
    caption: calendarDate(m.dateReached),
  }));

const genreRows = (entries: SummaryEntry[], unit: TimeUnit) =>
  entries.map((e) => ({ name: e.name, caption: entryCaption(e, unit), value: e.listenTimeInMinutes || e.playCount }));

const itemsOf = (entries: SummaryEntry[]) => entries.map((e) => e.item);

type Rail = 'artists' | 'songs' | 'albums' | 'playlists' | 'stations' | 'detailSongs' | 'detailAlbums' | 'detailArtists';
/** The catalog items behind each ranked list, in its order (for taps). */
type Lists = Partial<Record<Rail, (Item | undefined)[]>>;

/** What the "In Elbert" section needs, loaded beside the Apple data. */
interface DetailInput {
  stats: HistoryStats | null;
  /** Whether Elbert could be asked at all. */
  available: boolean;
  art: ArtIndex;
  scope: string;
}

/** The "In Elbert" section: its figures, or a note that nothing was logged. */
type DetailSection =
  | { kind: 'empty'; text: string }
  | ({ kind: 'figures'; caption: string; barsCaption: string; bars: ReturnType<typeof detailBars> } & ReturnType<typeof detailRows>['rows']);

function detailSection(d: DetailInput, unit: TimeUnit, lists: Lists, barsCaption: string): DetailSection | null {
  if (!d.available) return null;
  if (!d.stats || d.stats.plays === 0) return { kind: 'empty', text: `No Apple Music plays are logged in Elbert for ${d.scope}.` };
  const { rows, items } = detailRows(d.stats, d.art, unit);
  lists.detailSongs = items.songs;
  lists.detailAlbums = items.albums;
  lists.detailArtists = items.artists;
  const hero = detailHero(d.stats, unit);
  const bars = detailBars(d.stats, unit, 'd');
  return { kind: 'figures', caption: `${hero.listened} · ${hero.plays}`, barsCaption, bars: bars.length > 1 ? bars : [], ...rows };
}

interface BodyInput {
  mode: Mode;
  summary?: Summary;
  months: Summary[];
  all?: AllTime;
  detail: DetailInput;
  unit: TimeUnit;
  /** A month Apple hasn't published yet: only Elbert's own history has it. */
  pending?: boolean;
}

/** One of Apple's summaries (or all of them folded together) as the page shows it. */
interface Body {
  summaryId: string;
  hero: { caption: string; value: number; unit: string; note?: string };
  counts: { icon: string; label: string; value: number }[];
  highlights: { icon: string; text: string }[];
  /** The year's Replay playlist, by name. */
  playlist?: string;
  chart?: { title: string; caption: string; bars: { id: string; label: string; tooltip: string; value: number }[] };
  note?: { title: string; text: string };
  /** Why the year in progress counts fewer plays than its hours suggest. */
  songsNote?: string;
  songsTitle: string;
  artists: ReturnType<typeof railCards>;
  songs: ReturnType<typeof songRows>;
  albums: ReturnType<typeof railCards>;
  genres: ReturnType<typeof genreRows>;
  playlists: ReturnType<typeof railCards>;
  stations: ReturnType<typeof railCards>;
  milestones: ReturnType<typeof milestoneCards>;
}

/** What the year-in-progress ranking covers: Apple's snapshot, up to the latest play it counted. */
function snapshotNote(s: Summary): string {
  const latest = [...s.topSongs, ...s.topArtists, ...s.topAlbums].reduce((best, e) => (e.lastPlayed && e.lastPlayed > best ? e.lastPlayed : best), '');
  const upTo = calendarDate(latest);
  return `${upTo ? `Apple counted these plays up to ${upTo}` : "These are Apple's own counts for the year so far"}, and refreshes them on its own schedule, so songs played since are not in them yet, even though the hours above are added up from the months. Plays Elbert logged are counted live under “In Elbert” below.`;
}

function allTimeBody(a: AllTime, unit: TimeUnit, lists: Lists): Body {
  const t = heroTime(a.minutes, unit);
  const yearsNote = a.years.some((y) => !hasTotals(y.summary)) ? ' The current year is added up from its months.' : '';
  const average = a.years.length ? a.minutes / a.years.length : 0;
  const highlights = [
    a.bestYear && { icon: 'trophy', text: `Best year: ${a.bestYear.summary.year} — ${formatMinutes(a.bestYear.minutes, unit)}` },
    a.busiestMonth && {
      icon: 'flame',
      text: `Busiest month: ${a.busiestMonth.name} ${a.busiestMonth.year} — ${formatMinutes(a.busiestMonth.listenTimeInMinutes, unit)}`,
    },
    average > 0 && { icon: 'chart-no-axes-column', text: `${formatMinutes(average, unit)} a year on average` },
  ].filter(Boolean) as { icon: string; text: string }[];
  lists.artists = itemsOf(a.artists);
  lists.songs = itemsOf(a.songs);
  lists.albums = itemsOf(a.albums);
  lists.playlists = itemsOf(a.playlists);
  lists.stations = itemsOf(a.stations);
  return {
    summaryId: 'all',
    hero: {
      caption: `REPLAY · ${a.firstYear || ''}${a.years.length > 1 ? ` – ${a.years[a.years.length - 1].summary.year}` : ''}`,
      value: t.value,
      unit: t.unit,
      note: `Every year of your Replay added together.${yearsNote}`,
    },
    counts: [
      { icon: 'calendar', label: 'years of Replay', value: a.years.length },
      { icon: 'medal', label: 'milestones', value: a.milestones.length },
    ],
    highlights,
    chart:
      a.years.length > 1
        ? {
            title: 'Year by year',
            caption: a.bestYear ? `Best year: ${a.bestYear.summary.year} — ${formatMinutes(a.bestYear.minutes, unit)}` : '',
            bars: a.years.map((y) => ({
              id: y.summary.id,
              label: `${y.summary.year}`.slice(2),
              tooltip: `${y.summary.year}: ${formatMinutes(y.minutes, unit)}`,
              value: y.minutes,
            })),
          }
        : undefined,
    note: {
      title: 'Built from each year’s top lists',
      text: 'Apple has no all-time Replay. Totals add up every year; rankings add each year’s top 100, so something that never made a year’s list isn’t counted.',
    },
    songsTitle: 'Top songs, all time',
    artists: railCards(a.artists, unit),
    songs: songRows(a.songs, unit),
    albums: railCards(a.albums, unit),
    genres: genreRows(a.genres, unit),
    playlists: railCards(a.playlists, unit),
    stations: railCards(a.stations, unit),
    milestones: milestoneCards(a),
  };
}

function periodBody(input: BodyInput, s: Summary, lists: Lists): Body {
  const { months, unit } = input;
  const month = s.period === 'month';
  const monthsTotal = months.reduce((sum, m) => sum + m.listenTimeInMinutes, 0);
  const derived = !month && !hasTotals(s) && monthsTotal > 0;
  const pending = !!input.pending && month;
  const minutes = pending ? (input.detail.stats?.listenedMs ?? 0) / 60000 : month || hasTotals(s) ? s.listenTimeInMinutes : monthsTotal;
  const t = heroTime(minutes, unit);
  const prev = month && !pending ? months.find((m) => m.month === s.month - 1) : undefined;
  const change =
    prev && prev.listenTimeInMinutes > 0 && minutes > 0 ? Math.round(((minutes - prev.listenTimeInMinutes) / prev.listenTimeInMinutes) * 100) : null;
  const note = pending
    ? 'Apple publishes a month once it is over. This is the Apple Music listening Elbert logged.'
    : derived
      ? "Added up from this year's months — Apple only finalises a year's own total once the year is over."
      : minutes === 0
        ? "Apple hasn't published a total for this period yet."
        : change !== null && prev
          ? `${change >= 0 ? '+' : ''}${change}% on ${prev.name} (${formatMinutes(prev.listenTimeInMinutes, unit)})`
          : undefined;
  const counts = [
    { icon: 'music', label: 'songs', value: s.uniqueSongCount },
    { icon: 'user-round', label: 'artists', value: s.uniqueArtistCount },
    { icon: 'disc-3', label: 'albums', value: s.uniqueAlbumCount },
    { icon: 'tags', label: 'genres', value: s.uniqueGenreCount },
  ].filter((c) => c.value > 0);
  const busiest = months.reduce<Summary | null>((best, m) => (!best || m.listenTimeInMinutes > best.listenTimeInMinutes ? m : best), null);
  lists.artists = itemsOf(s.topArtists);
  lists.songs = itemsOf(s.topSongs);
  lists.albums = itemsOf(s.topAlbums);
  lists.playlists = itemsOf(s.topPlaylists);
  lists.stations = itemsOf(s.topStations);
  return {
    summaryId: s.id,
    hero: { caption: month ? `${s.name} ${s.year}`.toUpperCase() : `REPLAY ${s.name}`, value: t.value, unit: t.unit, note },
    counts,
    highlights: [],
    playlist: !month && s.playlistId ? s.playlistName || `Replay ${s.year}` : undefined,
    chart:
      !month && months.length > 1
        ? {
            title: 'Month by month',
            caption: busiest ? `Busiest month: ${busiest.name} — ${formatMinutes(busiest.listenTimeInMinutes, unit)}` : '',
            bars: months.map((m) => ({
              id: m.id,
              label: m.name.slice(0, 1),
              tooltip: `${m.name}: ${formatMinutes(m.listenTimeInMinutes, unit)}`,
              value: m.listenTimeInMinutes,
            })),
          }
        : undefined,
    note:
      month && !pending && s.topSongs.length === 0
        ? {
            title: 'Apple only ranks by year',
            text: 'A month gets its own listening time, counts and milestones from Apple. Its top artists, albums and songs below come from the Apple Music plays Elbert has logged.',
          }
        : undefined,
    songsNote: !month && !hasTotals(s) && s.topSongs.length > 0 ? snapshotNote(s) : undefined,
    songsTitle: 'Top songs',
    artists: railCards(s.topArtists, unit),
    songs: songRows(s.topSongs, unit),
    albums: railCards(s.topAlbums, unit),
    genres: genreRows(s.topGenres, unit),
    playlists: railCards(s.topPlaylists, unit),
    stations: railCards(s.topStations, unit),
    milestones: milestoneCards(s),
  };
}

/** Everything the Replay body shows, and the catalog items behind each ranked list. */
function replayBody(input: BodyInput) {
  const lists: Lists = {};
  const body = input.mode === 'all' && input.all ? allTimeBody(input.all, input.unit, lists) : periodBody(input, input.summary as Summary, lists);
  const barsCaption = input.mode === 'month' ? 'By day' : input.mode === 'year' ? 'By month' : 'By year';
  const detail = detailSection(input.detail, input.unit, lists, barsCaption);
  return { body, detail, lists };
}

// ---- The page ---------------------------------------------------------------------------

type Load = { status: 'loading' } | { status: 'ready' } | { status: 'error'; error: string };

interface Model {
  /** The page as a whole: the list of years. */
  index: Load | { status: 'empty' };
  /** The chosen period under the pickers. */
  period: Load;
  mode: Mode;
  years: Summary[];
  year: string;
  /** The selected year's months that have any listening (the month picker). */
  months: Summary[];
  /** All twelve, for the year's chart. */
  allMonths: Summary[];
  /** Months only Elbert's history has so far (Apple publishes a month once it is over). */
  pending: string[];
  month: string;
  seq: number;
  summary?: Summary;
  all?: AllTime;
  detail: DetailInput;
}

const NO_DETAIL: DetailInput = { stats: null, available: false, art: new ArtIndex(), scope: '' };

async function historyStats(period: string): Promise<HistoryStats | null> {
  try {
    return (await elbert.history.stats?.({ period, provider: IMPORT_PROVIDER })) ?? null;
  } catch (e) {
    console.debug(`history.stats(${period}) failed: ${errorText(e)}`);
    return null;
  }
}

const hasHistoryStats = () => typeof elbert.history.stats === 'function';

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** The year's months that only Elbert's history has, as stand-in summaries (no Apple totals). */
async function elbertMonths(year: number): Promise<Summary[]> {
  const periods = await elbert.history.periods?.({ provider: IMPORT_PROVIDER }).catch(() => null);
  const y = periods?.years.find((p) => p.year === year);
  return (y?.months ?? [])
    .filter((m) => m.listenedMs > 0)
    .map((m) => ({
      id: `month-${year}-${m.month}`,
      period: 'month',
      name: MONTH_NAMES[m.month - 1],
      year,
      month: m.month,
      listenTimeInMinutes: 0,
      uniqueSongCount: 0,
      uniqueAlbumCount: 0,
      uniqueArtistCount: 0,
      uniqueGenreCount: 0,
      topSongs: [],
      topAlbums: [],
      topArtists: [],
      topGenres: [],
      topPlaylists: [],
      topStations: [],
      milestones: [],
    }));
}

const yearOf = (id: string) => Number(/^(?:year|month)-(\d{4})/.exec(id)?.[1] ?? 0);

/** Loads the chosen period; a newer choice makes an older load's answer stale. */
async function load(m: Model, page: Page, force = false) {
  const seq = ++m.seq;
  const stale = () => seq !== m.seq;
  const show = (period: Load) => {
    m.period = period;
    page.refresh();
  };
  show({ status: 'loading' });
  try {
    if (m.mode === 'all') {
      if (force) invalidate('replay:');
      const { all, art } = await loadAllTime(m.years);
      const stats = await historyStats('all');
      if (stale()) return;
      m.all = all;
      m.detail = { stats, available: hasHistoryStats(), art, scope: 'any year' };
    } else {
      const year = m.years.find((y) => y.id === m.year) ?? m.years[0];
      if (!year) return;
      m.year = year.id;
      if (force) {
        invalidate(`replay:${year.id}`);
        invalidate(`replay:months:${year.year}`);
        invalidate(`replay:${m.month}`);
      }
      const [yearSummary, allMonths] = await Promise.all([replay(year.id), monthsOf(year.year)]);
      if (stale()) return;
      m.allMonths = allMonths;
      const apple = withListening(allMonths);
      const logged = await elbertMonths(year.year);
      if (stale()) return;
      const months = [...apple, ...logged.filter((e) => !apple.some((a) => a.month === e.month))].sort((a, b) => a.month - b.month);
      m.pending = months.filter((x) => !apple.includes(x)).map((x) => x.id);
      m.months = months;
      const art = new ArtIndex().add(yearSummary);
      if (m.mode === 'month') {
        if (!months.some((x) => x.id === m.month)) m.month = months[months.length - 1]?.id ?? '';
        const picked = months.find((x) => x.id === m.month);
        if (!picked) {
          m.summary = undefined;
          return show({ status: 'error', error: `Apple has no listening for ${year.name}.` });
        }
        page.refresh();
        const [summary, stats] = await Promise.all([m.pending.includes(picked.id) ? picked : replay(picked.id), historyStats(picked.id)]);
        if (stale()) return;
        m.summary = summary;
        m.detail = { stats, available: hasHistoryStats(), art, scope: `${picked.name} ${picked.year}` };
      } else {
        const stats = await historyStats(year.id);
        if (stale()) return;
        m.summary = yearSummary;
        m.detail = { stats, available: hasHistoryStats(), art, scope: year.name };
      }
    }
    show({ status: 'ready' });
  } catch (e) {
    if (!stale()) show({ status: 'error', error: errorText(e) });
  }
}

async function start(m: Model, page: Page) {
  try {
    const index = await replayYears();
    m.years = index.summaries.filter((y) => y.period === 'year');
    if (!m.years.length) {
      m.index = { status: 'empty' };
      page.refresh();
      return;
    }
    // `/replay/:id` opens straight onto a year or a month.
    const id = page.params.id;
    if (id?.startsWith('month-')) {
      const y = m.years.find((y) => y.year === yearOf(id));
      if (y) {
        m.mode = 'month';
        m.year = y.id;
        m.month = id;
      }
    } else if (id?.startsWith('year-') && m.years.some((y) => y.id === id)) {
      m.year = id;
    }
    m.year ||= m.years[0].id;
    m.index = { status: 'ready' };
    await load(m, page);
  } catch (e) {
    m.index = { status: 'error', error: errorText(e) };
    page.refresh();
  }
}

// ---- Views -----------------------------------------------------------------------------

/** A titled block of the body. */
function section(key: string, delayMs: number, title: string, side: number, children: Child) {
  return (
    <SlideIn key={key} delayMs={delayMs}>
      <Column padding={[0, 0, 28, 0]}>
        <Column padding={[0, side, 14, side]}>
          <Text role="headlineSmall" weight={700} size={21}>
            {title}
          </Text>
        </Column>
        {children}
      </Column>
    </SlideIn>
  );
}

/** A block of the body without a title, spaced like the rest. */
function block(key: string, delayMs: number, side: number, child: Child, bottom = 28) {
  return (
    <SlideIn key={key} delayMs={delayMs}>
      <Column padding={[0, side, bottom, side]}>{child}</Column>
    </SlideIn>
  );
}

function unitSwitch() {
  return (
    <Segmented
      options={TIME_UNITS}
      value={timeUnit()}
      onChange={(unit) => {
        if (isTimeUnit(unit)) return setTimeUnit(unit);
      }}
    />
  );
}

function ReplayBody({ m, page }: { m: Model; page: Page }) {
  if (m.period.status === 'loading') return <PageLoader />;
  if (m.period.status === 'error') return <ErrorView message={m.period.error} back={false} />;
  if (m.mode === 'all' ? !m.all : !m.summary) return <PageLoader />;

  const compact = isCompact(page);
  const side = gutter(page, 20);
  const { body, detail, lists } = replayBody({
    mode: m.mode,
    summary: m.summary,
    months: m.allMonths,
    pending: m.pending.includes(m.month),
    all: m.all,
    detail: m.detail,
    unit: timeUnit(),
  });
  const open = (rail: Rail) => (index: number) => {
    const item = lists[rail]?.[index];
    if (item) return openItem(item);
  };
  const rail = (key: Rail, items: Body['artists']) => (
    <Column padding={[0, side]}>
      <CardRail size="replay" items={items} onOpen={open(key)} />
    </Column>
  );
  const ranked = (key: Rail, items: Body['songs'], collapsed = 10) => <RankList items={items} collapsed={collapsed} padding={side} onOpen={open(key)} />;
  /** A bar: a month in a year's chart, or a year in the all-time chart. */
  const openBar = (id: string) => {
    if (m.mode === 'all' && id.startsWith('year-')) {
      m.mode = 'year';
      m.year = id;
      return load(m, page);
    }
    if (id.startsWith('month-')) {
      m.mode = 'month';
      m.month = id;
      return load(m, page);
    }
  };
  const { chart } = body;
  const figures = detail?.kind === 'figures' ? detail : null;
  const wrapped = m.mode === 'all' ? 'All-time Wrapped' : `${m.years.find((y) => y.id === m.year)?.name ?? ''} Wrapped`.trim();

  return (
    <Stagger key="body" durationMs={900} restartKey={body.summaryId}>
      <ScrollPage topInset={false} onRefresh={() => load(m, page, true)}>
        {block(
          'hero',
          60,
          side,
          <Column padding={[4, 0, 0, 0]}>
            <StatHero caption={body.hero.caption} value={body.hero.value} unit={body.hero.unit} note={body.hero.note} />
          </Column>,
          20,
        )}
        {compact ? (
          <Row key="units" gap={12} padding={[0, side, 16, side]}>
            <Text role="labelLarge" color="onSurfaceVariant">
              Time in
            </Text>
            {unitSwitch()}
          </Row>
        ) : null}
        {m.mode === 'month'
          ? null
          : block(
              'wrapped',
              100,
              side,
              <LinkCard
                icon="sparkles"
                title={wrapped}
                subtitle="Scroll through your listening, animated"
                onPress={() => elbert.ui.navigate(routes.wrapped(m.mode === 'all' ? 'all' : String(yearOf(m.year))))}
              />,
              16,
            )}
        {body.counts.length ? block('counts', 120, side, <CountTiles tiles={body.counts} />) : null}
        {body.highlights.length
          ? block(
              'highlights',
              150,
              side,
              <Card tone="low">
                {body.highlights.map((h) => (
                  <Column key={h.icon} padding={[4, 0]}>
                    <StatusLine icon={h.icon} tone="primary" text={h.text} />
                  </Column>
                ))}
              </Card>,
            )
          : null}
        {body.playlist
          ? block(
              'playlist',
              180,
              side,
              <LinkCard
                icon="list-music"
                title={body.playlist}
                subtitle="Apple's playlist of your most played"
                onPress={() => {
                  const id = m.summary?.playlistId;
                  if (id) return elbert.ui.navigate(routes.playlist(id));
                }}
              />,
            )
          : null}
        {chart
          ? section(
              'chart',
              240,
              chart.title,
              side,
              <Column padding={[0, side]}>
                <BarChart bars={chart.bars} caption={chart.caption} animationKey={body.summaryId} onOpen={(index) => openBar(chart.bars[index]?.id ?? '')} />
              </Column>,
            )
          : null}
        {body.note ? block('note', 240, side, <NoteCard title={body.note.title} text={body.note.text} />) : null}
        {body.artists.length ? section('artists', 300, 'Top artists', side, rail('artists', body.artists)) : null}
        {body.songs.length
          ? section(
              'songs',
              360,
              body.songsTitle,
              side,
              <Column>
                {body.songsNote ? (
                  <Column key="lag" padding={[0, side, 12, side]}>
                    <NoteCard icon="clock" title="Play counts can lag" text={body.songsNote} />
                  </Column>
                ) : null}
                {ranked('songs', body.songs)}
              </Column>,
            )
          : null}
        {body.albums.length ? section('albums', 420, 'Top albums', side, rail('albums', body.albums)) : null}
        {body.genres.length
          ? section(
              'genres',
              480,
              'Top genres',
              side,
              <Column padding={[0, side]}>
                <ShareBars items={body.genres} />
              </Column>,
            )
          : null}
        {body.playlists.length ? section('playlists', 540, 'Top playlists', side, rail('playlists', body.playlists)) : null}
        {body.stations.length ? section('stations', 600, 'Top stations', side, rail('stations', body.stations)) : null}
        {body.milestones.length
          ? section(
              'milestones',
              660,
              'Milestones',
              side,
              <Column padding={[0, side]}>
                <BadgeRail items={body.milestones} />
              </Column>,
            )
          : null}

        {/* "In Elbert": the detail Apple doesn't rank, from Elbert's own history. */}
        {figures
          ? section(
              'detail',
              700,
              'In Elbert',
              side,
              <Column padding={[0, side]}>
                <Text role="bodyMedium" color="onSurfaceVariant">
                  Apple Music plays Elbert logged: streamed here, or imported from Apple's data export. Separate from Apple's own figures above.
                </Text>
                <Column key="caption" padding={[10, 0, 0, 0]}>
                  <Text role="titleMedium" weight={700} color="primary">
                    {figures.caption}
                  </Text>
                </Column>
                {figures.bars.length ? (
                  <Column key="bars" padding={[14, 0, 0, 0]}>
                    <BarChart bars={figures.bars} caption={figures.barsCaption} animationKey={body.summaryId} />
                  </Column>
                ) : null}
              </Column>,
            )
          : null}
        {detail?.kind === 'empty'
          ? block(
              'detail-empty',
              700,
              side,
              <NoteCard
                icon="history"
                title="Nothing logged in Elbert"
                text={detail.text}
                buttonLabel="Import play activity"
                buttonIcon="file-up"
                onPress={() => elbert.ui.navigate(`${SECTION}/settings`)}
              />,
            )
          : null}
        {figures?.artists.length ? section('detail-artists', 740, 'Top artists in Elbert', side, ranked('detailArtists', figures.artists, 5)) : null}
        {figures?.albums.length ? section('detail-albums', 780, 'Top albums in Elbert', side, ranked('detailAlbums', figures.albums, 5)) : null}
        {figures?.songs.length ? section('detail-songs', 820, 'Top songs in Elbert', side, ranked('detailSongs', figures.songs)) : null}
      </ScrollPage>
    </Stagger>
  );
}

definePage<Model>('replay', {
  open(page) {
    const m: Model = {
      index: { status: 'loading' },
      period: { status: 'loading' },
      mode: 'year',
      years: [],
      year: '',
      months: [],
      allMonths: [],
      pending: [],
      month: '',
      seq: 0,
      detail: NO_DETAIL,
    };
    watchDownloads(page);
    onClose(
      page,
      onTimeUnitChange(() => page.refresh()),
    );
    void start(m, page);
    return m;
  },
  render(m, page) {
    const compact = isCompact(page);
    const side = edge(page, 16);
    const { index } = m;
    const content = () => {
      if (index.status === 'loading') return <PageLoader />;
      if (index.status === 'error') return <ErrorView message={index.error} />;
      return (
        <EmptyState
          icon="chart-no-axes-column"
          title="No Replay yet"
          message="Apple builds a Replay once the account has listening history. Elbert's own statistics are under Statistics in the sidebar."
        />
      );
    };
    return (
      <SectionScaffold tabs={tabs()} current={`${SECTION}/replay`} title="Replay">
        {index.status === 'ready'
          ? // The pickers stay put; the summary scrolls under them.
            [
              <Row key="modes" gap={12} wrap padding={[0, side, 8, side]}>
                <Segmented
                  options={MODES}
                  value={m.mode}
                  onChange={(mode) => {
                    if ((mode !== 'year' && mode !== 'month' && mode !== 'all') || mode === m.mode) return;
                    m.mode = mode;
                    if (mode === 'month') m.month = '';
                    return load(m, page);
                  }}
                />
                {/* On a phone the unit switch sits under the hero instead of stacking another row up here. */}
                {compact ? null : unitSwitch()}
              </Row>,
              m.mode === 'all' ? null : (
                <Column key="years" padding={[0, side, 8, side]}>
                  <ChipPicker
                    options={m.years.map((y) => ({ value: y.id, label: y.name }))}
                    value={m.year}
                    onChange={(id) => {
                      m.year = id;
                      m.month = '';
                      return load(m, page);
                    }}
                  />
                </Column>
              ),
              m.mode === 'month' && m.months.length ? (
                <Column key="months" padding={[0, side, 8, side]}>
                  <ChipPicker
                    options={m.months.map((x) => ({ value: x.id, label: x.name.slice(0, 3) }))}
                    value={m.month}
                    onChange={(id) => {
                      m.month = id;
                      return load(m, page);
                    }}
                  />
                </Column>
              ) : null,
              // A direct child of the scaffold, so it takes the room left and scrolls in it.
              <ReplayBody m={m} page={page} />,
            ]
          : content()}
      </SectionScaffold>
    );
  },
});
