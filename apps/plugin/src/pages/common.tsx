// What every Apple Music page shares: how a page is defined and cleaned up,
// the section's tabs and gutters, card shapes, song rows, and navigation to an
// item.

import {
  type Child,
  Column,
  CompactTrackList,
  Loader,
  type Page,
  type RowMenuItem,
  Spacer,
  Stack,
  type StickyHeader,
  type Tab,
  type TrackItem,
} from '@evolvedmesh/elbert-plugin-sdk';
import { playStation } from '../activity';
import { type Card, itemCard, RAIL_PX } from '../cards';
import { activeCount, onDownloadsChange } from '../downloads';
import { errorCode, errorText } from '../errors';
import { type Album, type Artist, type LibraryPlaylist, type Pin, type Playlist, type Song, sizedArtwork } from '../orchard/client';
import { SECTION } from '../playback';

export { errorText, RAIL_PX, SECTION };

// ---- Pages -----------------------------------------------------------------------------

const cleanups = new WeakMap<Page, (() => void)[]>();

/** Runs [fn] when [page] closes (at once, when it already has). */
export function onClose(page: Page, fn: () => void) {
  if (page.closed) return fn();
  const list = cleanups.get(page) ?? [];
  list.push(fn);
  cleanups.set(page, list);
}

export interface PageSpec<M> {
  /** The page's model. Start loading here, and call `page.refresh()` as things land. */
  open(page: Page): M;
  /** Draws the model; runs again after every `page.refresh()`. */
  render(model: M, page: Page): Child;
}

/**
 * `elbert.ui.page` around a model object. The model holds live things (lists,
 * timers, the sign-in form), so it is kept here rather than on `page.state`,
 * which has to be JSON.
 */
export function definePage<M extends object>(name: string, spec: PageSpec<M>) {
  const models = new WeakMap<Page, M>();
  elbert.ui.page(name, {
    open(page) {
      models.set(page, spec.open(page));
    },
    render(page) {
      const model = models.get(page);
      return model ? spec.render(model, page) : <PageLoader />;
    },
    close(page) {
      for (const fn of cleanups.get(page) ?? []) {
        try {
          fn();
        } catch (e) {
          console.error(`cleanup of ${name} failed`, e);
        }
      }
      cleanups.delete(page);
    },
  });
}

/** A whole page that is still loading. */
export function PageLoader() {
  return (
    <Stack fit="expand">
      <Column flex={1} justify="center">
        <Loader />
      </Column>
    </Stack>
  );
}

// ---- Layout ------------------------------------------------------------------------------

export const isCompact = (page: Page) => page.layout === 'compact';

/**
 * The side gutter of content inside a `ScrollPage`. Elbert insets a phone's
 * scroll pages itself (and lets rails reach the screen's edge), so only wider
 * ones add their own. Pad a `Column` with it: a `ScrollPage`'s own `padding`
 * would replace those insets, and the room it leaves under the dock and player.
 */
export const gutter = (page: Page, wide = 24) => (isCompact(page) ? 0 : wide);

/** The same for content held still above a `ScrollPage`, which nothing else insets. */
export const edge = (page: Page, wide = 24) => (isCompact(page) ? 12 : wide);

/**
 * Elbert builds only the children near the viewport once a column (or scroll
 * page) holds more than 40 of them; with fewer it builds everything, on screen
 * or not. These are 40 dp of room as that many children: put them in a long
 * page that must not build all of itself. It matters because every cover
 * mounted is kept decoded, Elbert holds only about 120, and past that it
 * reloads them without end (blank tiles, several busy cores).
 */
export const lazyRoom = () => Array.from({ length: 40 }, (_, i) => <Spacer key={`room-${i}`} size={1} />);

/**
 * A spinner that asks for more once it comes into view, once for each [count]
 * the list has had (a new key is a new marker). It is built only near the
 * viewport (see [lazyRoom]): off screen it would still redraw every frame, as
 * a list's own `hasMore` spinner does, so lists on a page use this instead.
 * `ScrollPage.onEndReached` is not used: Elbert fires it only once for as long
 * as the page's handlers keep their order, so a second page of results would
 * never be asked for.
 */
export function LoadMore(props: { count: number; onLoadMore: () => unknown }) {
  return (
    <Column key={`more-${props.count}`}>
      {lazyRoom()}
      <CompactTrackList key="marker" items={[]} hasMore onLoadMore={props.onLoadMore} />
    </Column>
  );
}

// ---- Section chrome -------------------------------------------------------------------

export function tabs(): Tab[] {
  return [
    { label: 'Home', icon: 'house', route: SECTION },
    { label: 'Search', icon: 'search', route: `${SECTION}/search` },
    { label: 'Library', icon: 'library', route: `${SECTION}/library` },
    { label: 'Replay', icon: 'chart-no-axes-column', route: `${SECTION}/replay` },
    { label: 'Downloads', icon: 'folder-down', route: `${SECTION}/downloads`, badge: activeCount() },
  ];
}

/** Keeps a section page current (the Downloads badge on its tabs) while it is open. */
export function watchDownloads(page: Page) {
  onClose(
    page,
    onDownloadsChange(() => page.refresh()),
  );
}

// ---- Cards ----------------------------------------------------------------------------

export { type Card, itemCard };

export const albumCard = (a: Album, px = RAIL_PX): Card => ({
  id: a.id,
  title: a.name,
  subtitle: a.artistName,
  coverUrl: sizedArtwork(a.artwork, px),
  placeholderIcon: 'disc-3',
});
export const playlistCard = (p: Playlist | LibraryPlaylist, px = RAIL_PX): Card => ({
  id: p.id,
  title: p.name,
  subtitle: 'curatorName' in p ? (p.curatorName ?? 'Playlist') : 'Playlist',
  coverUrl: sizedArtwork(p.artwork, px),
  placeholderIcon: 'list-music',
});
export const artistCard = (a: Artist, px = RAIL_PX): Card => ({
  id: a.id,
  title: a.name,
  subtitle: 'Artist',
  coverUrl: sizedArtwork(a.artwork, px),
  placeholderIcon: 'mic-vocal',
});
export const pinCard = (p: Pin): Card => ({
  id: p.id,
  title: p.name,
  subtitle: p.artistName ?? p.curatorName ?? '',
  coverUrl: sizedArtwork(p.artwork, RAIL_PX),
  placeholderIcon: 'pin',
});

// ---- Detail pages ------------------------------------------------------------------------

/** An entry of a `StickyHeader`'s ⋯ menu. */
export type HeaderMenuEntry = NonNullable<Parameters<typeof StickyHeader>[0]['menu']>[number];

/** The year of an ISO date (`2021-03-05`), or nothing. */
export function releaseYear(date: string | undefined): number | undefined {
  const y = Number.parseInt(date?.slice(0, 4) ?? '', 10);
  return y > 0 ? y : undefined;
}

/** Opens Elbert's About sheet: facts with no value are left out. */
export function showAbout(title: string, facts: [string, string | undefined][], text?: string) {
  return elbert.ui.details({
    title,
    facts: facts.filter((f): f is [string, string] => !!f[1]).map(([label, value]) => ({ label, value })),
    ...(text ? { text } : {}),
  });
}

// ---- Song rows ---------------------------------------------------------------------------

export type SongMenuAction = 'play' | 'queue' | 'playlist' | 'removeFromPlaylist' | 'artist' | 'album' | 'lyrics' | 'download' | 'info';

/**
 * A track row for `TrackList`. [localId] is the library track a song plays as
 * when there is a local copy, so the now-playing indicator finds it either way.
 */
export function songRow(s: Song, opts: { localId?: string | null; status?: TrackItem['status']; coverUrl?: string; menu?: RowMenuItem[] } = {}): TrackItem {
  return {
    id: s.id,
    title: s.name,
    artist: s.artistName,
    coverUrl: sizedArtwork(s.artwork, 120) ?? opts.coverUrl,
    badge: s.quality.lossless ? 'ALAC' : undefined,
    status: opts.status ?? (opts.localId ? 'saved' : undefined),
    isLocal: !!opts.localId,
    artistLink: !!s.artistId,
    matchIds: [`applemusic-stream:${s.id}`, ...(opts.localId ? [opts.localId] : [])],
    menu: opts.menu,
    // What the track table's columns show, where the user draws lists as one.
    album: s.albumName,
    durationMs: s.durationMs,
    year: releaseYear(s.releaseDate),
    genre: s.genres.find((g) => g !== 'Music'),
    trackNumber: s.trackNumber > 0 ? s.trackNumber : undefined,
    discNumber: s.discNumber > 0 ? s.discNumber : undefined,
    isrc: s.isrc,
  };
}

/** The ⋯ menu every Apple Music song row carries; [removable] adds "Remove from playlist". */
export function songMenu(s: Song, opts: { inLibrary: boolean; removable?: boolean; pick: (index: number, action: SongMenuAction) => unknown }): RowMenuItem[] {
  const entry = (action: SongMenuAction, label: string, icon: string): RowMenuItem => ({ label, icon, run: (index) => opts.pick(index, action) });
  const divider: RowMenuItem = { divider: true };
  return [
    entry('play', 'Play', 'play'),
    entry('queue', 'Add to queue', 'list-plus'),
    entry('playlist', 'Add to playlist', 'list-music'),
    ...(opts.removable ? [entry('removeFromPlaylist', 'Remove from playlist', 'list-minus')] : []),
    divider,
    ...(s.artistId ? [entry('artist', 'Go to artist', 'user')] : []),
    ...(s.albumId ? [entry('album', 'Go to album', 'disc')] : []),
    ...(s.hasLyrics ? [entry('lyrics', 'View lyrics', 'mic-vocal')] : []),
    divider,
    entry('download', opts.inLibrary ? 'Download again' : 'Download', 'download'),
    divider,
    entry('info', 'Track info', 'info'),
  ];
}

// ---- Navigation -----------------------------------------------------------------------

const enc = encodeURIComponent;

export const routes = {
  playlist: (id: string) => `${SECTION}/playlists/${enc(id)}`,
  album: (id: string) => `${SECTION}/albums/${enc(id)}`,
  song: (id: string) => `${SECTION}/songs/${enc(id)}`,
  artist: (id: string) => `${SECTION}/artists/${enc(id)}`,
  libraryPlaylist: (id: string) => `${SECTION}/library/playlists/${enc(id)}`,
  replay: (id: string) => `${SECTION}/replay/${enc(id)}`,
  wrapped: (year: string) => `${SECTION}/replay/wrapped/${enc(year)}`,
};

/** Opens a card: a page for most things; a station *plays*, having no list to show. */
export async function openItem(item: { id: string; type: string; name: string }) {
  switch (item.type) {
    case 'playlists':
      return elbert.ui.navigate(routes.playlist(item.id));
    case 'albums':
      return elbert.ui.navigate(routes.album(item.id));
    case 'songs':
      return elbert.ui.navigate(routes.song(item.id));
    case 'artists':
      return elbert.ui.navigate(routes.artist(item.id));
    case 'stations':
      return startStation(item.id, item.name);
  }
}

export async function startStation(id: string, name: string) {
  await elbert.ui.toast(`Starting "${name}"…`, { durationMs: 2000 });
  try {
    await playStation(id);
  } catch (e) {
    await elbert.ui.toast(
      errorCode(e) === 'station_not_playable' ? `"${name}" is one of Apple's live radio channels, which has no track list to play from.` : errorText(e),
    );
  }
}

/** A pin with a catalog id opens the catalog page; a personal playlist opens by library id. */
export async function openPin(pin: Pin) {
  if (!pin.catalogId) {
    const libraryId = pin.libraryId ?? pin.id;
    if (pin.type === 'playlists' && libraryId) await elbert.ui.navigate(routes.libraryPlaylist(libraryId));
    return;
  }
  await openItem({ id: pin.catalogId, type: pin.type, name: pin.name });
}

/**
 * Where a library playlist opens. Turns on **canEdit**, not on having a
 * catalog id: Apple gives a shareable catalog id to playlists of your own too,
 * and only the library page can edit one.
 */
export function libraryPlaylistRoute(p: LibraryPlaylist) {
  return !p.canEdit && p.catalogId ? routes.playlist(p.catalogId) : routes.libraryPlaylist(p.id);
}
