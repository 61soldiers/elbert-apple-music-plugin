// The account's own library, as one page of sections at every width: pins,
// playlists, shortcuts to the three flat lists (Songs · Albums · Artists) and
// Downloads, then a "Recently Added" grid. Each flat list opens on a page of
// its own (`/apple-music/library/<list>`).
//
// It began as a phone layout — a segmented control over Songs / Albums /
// Artists hid the pins and playlists on tabs you had to already know about —
// and desktop shares it. What differs by width is chrome only: a phone gets a
// "Library" header, desktop the sub-nav and New playlist.

import {
  CardGrid,
  CardRail,
  CategoryTiles,
  Column,
  Loader,
  MediaRowList,
  type Page,
  PageHeader,
  PinStrip,
  ScrollPage,
  SectionHeading,
  SectionScaffold,
  Text,
} from '@evolvedmesh/elbert-plugin-sdk';
import { invalidate, invalidatePaged, type Paged } from '../cache';
import { libraryAlbums, libraryArtists, libraryPlaylists, librarySongs, pins, recentlyAdded } from '../data';
import { activeCount } from '../downloads';
import { type Album, type Artist, type LibraryPlaylist, type Pin, type Song, sizedArtwork } from '../orchard/client';
import { playSongs } from '../playback';
import { definePage, errorText, gutter, isCompact, LoadMore, libraryPlaylistRoute, openPin, RAIL_PX, routes, SECTION, tabs, watchDownloads } from './common';
import { createPlaylistWithPrompt } from './songs';

// ---- Library overview -----------------------------------------------------------------

const RAIL_PLAYLISTS = 20;

type Load = { status: 'loading' } | { status: 'ready' } | { status: 'error'; error: string };

interface Overview {
  pins: Pin[];
  playlists: Paged<LibraryPlaylist>;
  recent: Paged<Album>;
  playlistsLoad: Load;
  recentLoad: Load;
}

const tiles = () => {
  const active = activeCount();
  return [
    { id: 'songs', icon: 'music', label: 'Songs' },
    { id: 'albums', icon: 'disc-3', label: 'Albums' },
    { id: 'artists', icon: 'user', label: 'Artists' },
    { id: 'downloads', icon: 'folder-down', label: 'Downloads', ...(active > 0 ? { trailing: `${active} active` } : {}) },
  ];
};

const libraryPlaylistCard = (p: LibraryPlaylist) => ({
  id: p.id,
  title: p.name,
  subtitle: p.canEdit ? 'Your playlist' : 'Apple Music',
  coverUrl: sizedArtwork(p.artwork, RAIL_PX),
  placeholderIcon: 'list-music',
});

const recentCard = (a: Album) => ({ id: a.id, title: a.name, subtitle: a.artistName, coverUrl: sizedArtwork(a.artwork, RAIL_PX) });

async function loadOverview(m: Overview, page: Page, force = false) {
  if (force) {
    invalidate('pins');
    invalidatePaged('lib:playlists');
    invalidatePaged('lib:recent');
  }
  const pinned = pins()
    .then((list) => {
      m.pins = list;
      page.refresh();
    })
    .catch(() => {});
  /**
   * Loads a list's first page (unless it has it). The list on screen is only
   * replaced once the new one is in, so a refresh doesn't empty the shelf.
   */
  const first = async <T,>(list: Paged<T>, done: (load: Load, list: Paged<T>) => void) => {
    try {
      if (!list.isLoaded) await list.load();
      done({ status: 'ready' }, list);
    } catch (e) {
      done({ status: 'error', error: errorText(e) }, list);
    }
    page.refresh();
  };
  await Promise.all([
    pinned,
    first(libraryPlaylists(), (load, list) => {
      m.playlistsLoad = load;
      if (load.status === 'ready') m.playlists = list;
    }),
    first(recentlyAdded(), (load, list) => {
      m.recentLoad = load;
      if (load.status === 'ready') m.recent = list;
    }),
  ]);
}

async function newPlaylist(m: Overview, page: Page) {
  const created = await createPlaylistWithPrompt();
  if (created) {
    await elbert.ui.toast(`Created "${created.name}".`);
    await loadOverview(m, page, true);
  }
}

/** A line standing in for a shelf that has nothing to draw, or null when it has. */
function shelfState(load: Load, count: number, empty: string) {
  if (load.status === 'loading') return <Loader key="loading" />;
  if (load.status === 'error' || !count) {
    return (
      <Text key="message" align="center">
        {load.status === 'error' ? load.error : empty}
      </Text>
    );
  }
  return null;
}

definePage<Overview>('library', {
  open(page) {
    const m: Overview = {
      pins: [],
      playlists: libraryPlaylists(),
      recent: recentlyAdded(),
      playlistsLoad: { status: 'loading' },
      recentLoad: { status: 'loading' },
    };
    watchDownloads(page);
    void loadOverview(m, page);
    return m;
  },
  render(m, page) {
    const compact = isCompact(page);
    const side = gutter(page);
    const playlists = m.playlists.items;
    const recent = m.recent.items;
    return (
      <SectionScaffold
        tabs={tabs()}
        current={`${SECTION}/library`}
        // On a phone New playlist would float over the grid; it is on the
        // Playlists page there, one tap away via "See all".
        actions={compact ? [] : [{ label: 'New playlist', icon: 'plus', primary: true, onPress: () => newPlaylist(m, page) }]}
      >
        <ScrollPage topInset={false} onRefresh={() => loadOverview(m, page, true)}>
          {compact ? (
            <Column key="header" padding={[0, 0, 18, 0]}>
              <PageHeader title="Library" />
            </Column>
          ) : null}

          {/* Pins: a compact strip of shortcuts, not a shelf. */}
          {m.pins.length ? (
            <Column key="pins" padding={[6, side, 28, side]}>
              <SectionHeading title="Pinned" />
              <PinStrip
                items={m.pins.map((p) => ({ id: p.id, title: p.name, coverUrl: sizedArtwork(p.artwork, 160) }))}
                onOpen={(index) => {
                  const pin = m.pins[index];
                  if (pin) return openPin(pin);
                }}
              />
            </Column>
          ) : null}

          <Column key="playlists" padding={[0, side, 28, side]}>
            <SectionHeading title="Playlists" actionLabel="See all" onAction={() => elbert.ui.navigate(`${SECTION}/playlists`)} />
            {shelfState(m.playlistsLoad, playlists.length, 'No playlists yet.') ?? (
              <CardRail
                key="rail"
                size="home"
                // Playlist names here are short; a second reserved line was
                // empty under every card.
                titleLines={1}
                // A rail builds every tile it is given: the rest are under "See all".
                items={playlists.slice(0, RAIL_PLAYLISTS).map(libraryPlaylistCard)}
                onOpen={(index) => {
                  const p = playlists[index];
                  if (p) return elbert.ui.navigate(libraryPlaylistRoute(p));
                }}
              />
            )}
          </Column>

          {/* The flat lists. The phone dock has no slot to spare, so this is how
              Songs and Artists stay reachable there — Apple's own Library shape. */}
          <Column key="tiles" padding={[0, side, 28, side]}>
            <CategoryTiles
              items={tiles()}
              onOpen={(index) => {
                const id = tiles()[index]?.id;
                if (id) return elbert.ui.navigate(id === 'downloads' ? `${SECTION}/downloads` : `${SECTION}/library/${id}`);
              }}
            />
          </Column>

          <Column key="recent" padding={[0, side]}>
            <SectionHeading title="Recently Added" />
            {shelfState(m.recentLoad, recent.length, 'No albums in your library.') ?? (
              <CardGrid
                key="grid"
                titleLines={1}
                items={recent.map(recentCard)}
                onOpen={(index) => {
                  const a = recent[index];
                  if (a) return elbert.ui.navigate(routes.album(a.id));
                }}
              />
            )}
            {m.recent.hasMore ? (
              <LoadMore
                count={recent.length}
                onLoadMore={async () => {
                  if (await m.recent.loadMore()) page.refresh();
                }}
              />
            ) : null}
          </Column>
        </ScrollPage>
      </SectionScaffold>
    );
  },
});

// ---- One flat list on a page of its own ---------------------------------------------------

type ListKind = 'songs' | 'albums' | 'artists';

const LISTS: Record<ListKind, { title: string; empty: string; list: () => Paged<Song | Album | Artist>; key: string }> = {
  songs: { title: 'Songs', empty: 'No songs in your library.', list: librarySongs, key: 'lib:songs' },
  albums: { title: 'Albums', empty: 'No albums in your library.', list: libraryAlbums, key: 'lib:albums' },
  artists: { title: 'Artists', empty: 'No artists in your library.', list: libraryArtists, key: 'lib:artists' },
};

interface FlatList {
  kind: ListKind;
  list: Paged<Song | Album | Artist>;
  load: Load;
}

function listCard(kind: 'albums' | 'artists', item: Album | Artist) {
  return {
    id: item.id,
    title: item.name,
    subtitle: kind === 'albums' ? (item as Album).artistName : 'Artist',
    coverUrl: sizedArtwork(item.artwork, RAIL_PX),
    ...(kind === 'artists' ? { placeholderIcon: 'mic-vocal' } : {}),
  };
}

async function loadList(m: FlatList, page: Page, force = false) {
  const spec = LISTS[m.kind];
  if (force) invalidatePaged(spec.key);
  // The list on screen stays until the new one is in.
  const list = spec.list();
  try {
    if (!list.isLoaded) await list.load();
    m.list = list;
    m.load = { status: 'ready' };
  } catch (e) {
    m.load = { status: 'error', error: errorText(e) };
  }
  page.refresh();
}

function listBody(m: FlatList, page: Page) {
  const { kind, list } = m;
  const items = list.items;
  const state = shelfState(m.load, items.length, LISTS[kind].empty);
  if (state) return state;
  const open = (index: number) => {
    const item = items[index];
    if (!item) return;
    // Songs already in the local library play from disk (playableQueue).
    if (kind === 'songs') return playSongs(items as Song[], index);
    return elbert.ui.navigate(kind === 'albums' ? routes.album(item.id) : routes.artist(item.id));
  };
  const more = async () => {
    if (await list.loadMore()) page.refresh();
  };
  if (kind === 'songs') {
    return (
      <Column key="songs">
        <MediaRowList
          items={(items as Song[]).map((s) => ({ id: s.id, title: s.name, subtitle: s.artistName, coverUrl: sizedArtwork(s.artwork, 120) }))}
          onOpen={open}
        />
        {list.hasMore ? <LoadMore count={items.length} onLoadMore={more} /> : null}
      </Column>
    );
  }
  return (
    <Column key="grid">
      <CardGrid items={(items as (Album | Artist)[]).map((item) => listCard(kind, item))} onOpen={open} />
      {list.hasMore ? <LoadMore count={items.length} onLoadMore={more} /> : null}
    </Column>
  );
}

definePage<FlatList>('libraryList', {
  open(page) {
    const kind = (page.params.list in LISTS ? page.params.list : 'songs') as ListKind;
    const m: FlatList = { kind, list: LISTS[kind].list(), load: { status: 'loading' } };
    void loadList(m, page);
    return m;
  },
  render(m, page) {
    const side = gutter(page);
    return (
      <ScrollPage onRefresh={() => loadList(m, page, true)}>
        <Column key="content" padding={[0, side]}>
          <Column key="header" padding={[0, 0, 8, 0]}>
            <PageHeader title={LISTS[m.kind].title} />
          </Column>
          {listBody(m, page)}
        </Column>
      </ScrollPage>
    );
  },
});
