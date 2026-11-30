// One of the account's library playlists — the page your own playlists open
// on, and the only one that can reorder: reorder or remove (drag, ✕ to
// remove), rename, sync to library and delete all go straight to Apple, so
// they show up in Apple's own apps too. Laid out as Elbert's own playlist
// page is.
//
// Every edit needs the *whole* playlist: Apple has no "move one track", so
// an edit replaces the full list and anything never loaded would be dropped.
// While editing, the page shows its own working order rather than refetching,
// so the list doesn't snap back for as long as a refetch takes.

import {
  Button,
  Column,
  ErrorView,
  type Page,
  ReorderableTrackList,
  ScrollPage,
  SlideIn,
  Spacer,
  Stagger,
  StickyHeader,
  TrackList,
  TracksHeading,
} from '@evolvedmesh/elbert-plugin-sdk';
import type { Paged } from '../cache';
import { invalidateLibraryPlaylists, libraryPlaylist, libraryPlaylistTracks } from '../data';
import { downloadSongs } from '../downloads';
import { formatCount, formatReadableDuration } from '../format';
import { stripHtml } from '../html';
import { type LibraryPlaylist, type Song, sizedArtwork } from '../orchard/client';
import { playSongs } from '../playback';
import { setTracks } from '../playlists';
import { definePage, errorText, gutter, LoadMore, PageLoader, showAbout } from './common';
import { type PlaylistAction, playlistMenu, runPlaylistAction } from './playlist_actions';
import { SongList } from './tracks';

interface Model {
  playlist: LibraryPlaylist | null;
  paged: Paged<Song> | null;
  list: SongList;
  /** The page's own order while editing. */
  working: Song[] | null;
  editing: boolean;
  busy: boolean;
  /** The songs are in and matched against the library: the page can draw. */
  ready: boolean;
  error: string | null;
}

const tracks = (m: Model) => m.working ?? m.paged?.items ?? m.playlist?.tracks ?? [];

const descriptionOf = (p: LibraryPlaylist) => stripHtml(p.description).trim();

function about(p: LibraryPlaylist) {
  return showAbout(p.name, [], descriptionOf(p));
}

async function load(m: Model, page: Page) {
  const id = page.params.id;
  try {
    m.playlist = await libraryPlaylist(id);
    m.paged = await libraryPlaylistTracks(id);
    await m.list.set(m.paged.items);
    m.ready = true;
  } catch (e) {
    m.error = errorText(e);
  }
  page.refresh();
}

async function loadEvery(m: Model) {
  if (m.working) return m.working;
  const all = (await m.paged?.loadAll()) ?? [];
  return all.length ? all : tracks(m);
}

async function pushOrder(m: Model, order: Song[]) {
  if (!m.playlist) return null;
  m.working = order;
  await m.list.set(order);
  const error = await setTracks(
    m.playlist.id,
    order.map((t) => t.id),
    true,
  );
  if (error) await elbert.ui.toast(error);
  return error;
}

async function whileBusy(m: Model, page: Page, run: () => Promise<void>) {
  m.busy = true;
  page.refresh();
  try {
    await run();
  } catch (e) {
    await elbert.ui.toast(errorText(e));
  } finally {
    m.busy = false;
    page.refresh();
  }
}

/** The ⋯ menu's "Remove from playlist". By position, so a song listed twice loses only that row. */
async function removeAt(m: Model, page: Page, index: number) {
  const song = tracks(m)[index];
  if (!song) return;
  await whileBusy(m, page, async () => {
    // The loaded part is a prefix of the whole list, so the row's index holds.
    const next = [...(await loadEvery(m))];
    if (next[index]?.id !== song.id) return;
    next.splice(index, 1);
    const previous = m.working;
    if (!(await pushOrder(m, next))) {
      await elbert.ui.toast(`Removed "${song.name}" from ${m.playlist?.name}.`, { durationMs: 2000 });
      return;
    }
    // Apple refused: show what it still has.
    m.working = previous;
    await m.list.set(previous ?? m.paged?.items ?? []);
  });
}

async function toggleEditing(m: Model, page: Page) {
  if (m.editing) {
    m.editing = false;
    page.refresh();
    return;
  }
  await whileBusy(m, page, async () => {
    m.working = await loadEvery(m);
    await m.list.set(m.working);
    m.editing = true;
  });
}

function menuPick(m: Model, page: Page, action: PlaylistAction) {
  const p = m.playlist;
  // The header menu can't grey an item out while something runs.
  if (!p || m.busy) return;
  return runPlaylistAction(action, {
    libraryId: p.id,
    name: p.name,
    loadAll: () => loadEvery(m),
    editOrder: () => toggleEditing(m, page),
    setBusy: (b) => {
      m.busy = b;
      page.refresh();
    },
    renamed: (name) => {
      m.playlist = { ...p, name };
      page.refresh();
    },
    deleted: () => {
      invalidateLibraryPlaylists();
      void elbert.ui.navigate('', { mode: 'pop' });
    },
  });
}

definePage<Model>('libraryPlaylist', {
  open(page) {
    const m: Model = {
      playlist: null,
      paged: null,
      list: new SongList(() => page.refresh()),
      working: null,
      editing: false,
      busy: false,
      ready: false,
      error: null,
    };
    m.list.watch(page);
    void load(m, page);
    return m;
  },
  render(m, page) {
    if (m.error) return <ErrorView message={m.error} />;
    const p = m.playlist;
    if (!p || !m.paged || !m.ready) return <PageLoader />;
    const list = tracks(m);
    const more = m.working == null && !!m.paged.hasMore;
    const n = list.length;
    const description = descriptionOf(p);
    const totalMs = list.reduce((sum, t) => sum + t.durationMs, 0);
    // The header's ⋯ menu; a read-only playlist has none but About.
    const menu = [
      ...(description ? [{ label: 'About', icon: 'info', run: () => about(p) }] : []),
      ...(p.canEdit ? playlistMenu({ withOrder: n > 0, editing: m.editing, run: (action) => menuPick(m, page, action) }) : []),
    ];
    return (
      <Stagger>
        <ScrollPage topInset={false}>
          <StickyHeader
            key="header"
            title={p.name}
            subtitle={p.canEdit ? 'Your playlist' : 'Read-only'}
            type="PLAYLIST"
            coverUrl={sizedArtwork(p.artwork, 240)}
            // Elbert's playlist header: `30 songs · 1 hr 52 min`.
            summary={`${more ? `${n}+ songs` : formatCount(n, 'song')} · ${formatReadableDuration(totalMs)}`}
            onSummary={description ? () => about(p) : undefined}
            menu={menu}
            onPlay={() => playSongs(tracks(m), 0)}
            onShuffle={() => playSongs(tracks(m), 0, true)}
            onDownload={
              n > 0
                ? () =>
                    whileBusy(m, page, async () => {
                      const all = await loadEvery(m);
                      await downloadSongs(all, { label: p.name });
                      await elbert.ui.toast(`Downloading "${p.name}" — ${all.length} track(s).`);
                    })
                : undefined
            }
            downloadLabel={n > 0 ? `Download (${n}${more ? '+' : ''})` : 'Download all'}
            downloadBusy={m.busy}
          />
          <Column key="heading" padding={[24, gutter(page, 16), 12, gutter(page, 16)]}>
            <SlideIn delayMs={200}>
              {m.editing ? (
                <TracksHeading text="Tracks" toggle={false}>
                  <Button label="Done" icon="check" onPress={() => toggleEditing(m, page)} />
                </TracksHeading>
              ) : (
                <TracksHeading text="Tracks" />
              )}
            </SlideIn>
          </Column>
          {m.editing ? (
            <ReorderableTrackList
              key="edit"
              items={list.map((t) => ({
                id: t.id,
                title: t.name,
                artist: t.artistName,
                coverUrl: sizedArtwork(t.artwork, 120),
                durationMs: t.durationMs,
              }))}
              removeLabel="Remove from playlist"
              onReorder={(from, to) => {
                const next = [...tracks(m)];
                next.splice(to, 0, ...next.splice(from, 1));
                const done = pushOrder(m, next);
                page.refresh();
                return done;
              }}
              onRemove={(index) => {
                const next = [...tracks(m)];
                next.splice(index, 1);
                const done = pushOrder(m, next);
                page.refresh();
                return done;
              }}
            />
          ) : (
            <TrackList
              key="tracks"
              items={m.list.rows(p.canEdit ? { onRemove: (index) => removeAt(m, page, index) } : {})}
              onPlay={(index) => playSongs(tracks(m), index)}
            />
          )}
          {more && !m.editing ? (
            <LoadMore
              count={n}
              onLoadMore={async () => {
                if (m.working == null && (await m.paged?.loadMore())) await m.list.set(m.paged?.items ?? []);
              }}
            />
          ) : null}
          <Spacer key="end" size={12} />
        </ScrollPage>
      </Stagger>
    );
  },
});
