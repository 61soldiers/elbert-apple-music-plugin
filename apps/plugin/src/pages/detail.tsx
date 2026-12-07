// One catalog playlist, album or song, laid out as Elbert's own album and
// playlist pages are: the detail header (a summary line, Play / Shuffle /
// Download, About and the rest in its ⋯ menu), a Tracks heading with the
// cards/table switch, and the tracks with their download status.
//
// A catalog playlist page can't tell on its own whether the playlist is
// yours — Apple gives a shareable catalog id to playlists of your own too —
// so it asks (`ownedPlaylist`) and shows the edit actions only on a match.
// Showing actions that would 403 is worse than showing none.

import {
  Button,
  Column,
  ErrorView,
  type Page,
  ProgressLine,
  ScrollPage,
  SlideIn,
  Spacer,
  Stagger,
  StickyHeader,
  TrackList,
  TracksHeading,
} from '@evolvedmesh/elbert-plugin-sdk';
import { type PlayContext, rememberContext } from '../activity';
import type { Paged } from '../cache';
import { album, ownedPlaylist, playlist, playlistTracks, song } from '../data';
import { formatCount, formatDuration, formatReadableDuration } from '../format';
import { stripHtml } from '../html';
import { bestArtwork, type LibraryPlaylist, type Song, sizedArtwork } from '../orchard/client';
import { playSongs } from '../playback';
import { definePage, errorText, gutter, LoadMore, PageLoader, releaseYear, routes, SECTION, showAbout } from './common';
import { type PlaylistAction, playlistMenu, runPlaylistAction } from './playlist_actions';
import { type BulkProgress, SongList } from './tracks';

type Kind = 'playlist' | 'album' | 'song';

interface Detail {
  title: string;
  subtitle?: string;
  releaseDate?: string;
  cover?: string;
  /** Drawn sharp across the header, as Elbert's album page draws its large cover. */
  hero?: string;
  artistId?: string;
  recordLabel?: string;
  copyright?: string;
  notes?: string;
  genres?: string[];
}

interface Model {
  kind: Kind;
  id: string;
  detail: Detail | null;
  list: SongList;
  /** A playlist's tracks arrive a page at a time. */
  paged: Paged<Song> | null;
  owned: LibraryPlaylist | null;
  ownedBusy: boolean;
  /** The songs are in and matched against the library: the page can draw. */
  ready: boolean;
  error: string | null;
}

/** Elbert decodes a header's hero at most 1600 wide; Apple's artwork goes to 3000. */
const HERO_PX = 1600;

const TYPE_LABEL: Record<Kind, string> = { playlist: 'PLAYLIST', album: 'ALBUM', song: 'SONG' };

const totalMs = (m: Model) => m.list.songs.reduce((sum, t) => sum + t.durationMs, 0);

/** The header's one line, as Elbert's album (`2021 · 12 tracks · 48 min`) and playlist (`30 songs · 1 hr 52 min`) say it. */
function summary(m: Model, d: Detail) {
  const n = m.list.songs.length;
  const more = m.paged?.hasMore ? '+' : '';
  switch (m.kind) {
    case 'album':
      return [releaseYear(d.releaseDate), formatCount(n, 'track'), formatReadableDuration(totalMs(m))].filter(Boolean).join(' · ');
    case 'playlist':
      return `${n}${more} ${n === 1 && !more ? 'song' : 'songs'} · ${formatReadableDuration(totalMs(m))}`;
    case 'song':
      return [releaseYear(d.releaseDate), formatDuration(totalMs(m))].filter(Boolean).join(' · ');
  }
}

/** The About sheet: what the header leaves out, then Apple's notes and credit. */
function about(m: Model, d: Detail) {
  const more = m.paged?.hasMore ? '+' : '';
  return showAbout(
    d.title,
    [
      [m.kind === 'playlist' ? 'Curator' : 'Artist', d.subtitle],
      ['Released', d.releaseDate],
      ['Tracks', m.kind === 'song' ? undefined : `${m.list.songs.length}${more}`],
      ['Length', formatReadableDuration(totalMs(m))],
      ['Genres', d.genres?.filter((g) => g !== 'Music').join(', ')],
      ['Label', d.recordLabel],
      ['Copyright', stripHtml(d.copyright).trim()],
    ],
    stripHtml(d.notes).trim(),
  );
}

async function load(m: Model, page: Page) {
  try {
    let songs: Song[];
    let context: PlayContext | null = null;
    switch (m.kind) {
      case 'playlist': {
        const p = await playlist(m.id);
        m.detail = { title: p.name, subtitle: p.curatorName, cover: bestArtwork(p.artwork), notes: p.description };
        m.paged = await playlistTracks(m.id);
        songs = m.paged.items;
        context = { kind: 'playlist', id: p.id };
        void ownedPlaylist(m.id)
          .then((owned) => {
            m.owned = owned;
            page.refresh();
          })
          .catch(() => {});
        break;
      }
      case 'album': {
        const a = await album(m.id);
        m.detail = {
          title: a.name,
          subtitle: a.artistName,
          releaseDate: a.releaseDate,
          cover: bestArtwork(a.artwork),
          hero: sizedArtwork(a.artwork, HERO_PX),
          artistId: a.artistId,
          recordLabel: a.recordLabel,
          copyright: a.copyright,
          notes: a.notes,
          genres: a.genres,
        };
        songs = a.tracks;
        context = { kind: 'album', id: a.id };
        break;
      }
      case 'song': {
        const t = await song(m.id);
        // A single song genuinely has no container to report plays under.
        m.detail = {
          title: t.name,
          subtitle: t.artistName,
          cover: bestArtwork(t.artwork),
          hero: sizedArtwork(t.artwork, HERO_PX),
          artistId: t.artistId,
          releaseDate: t.releaseDate,
          genres: t.genres,
        };
        songs = [t];
        break;
      }
    }
    // Plays started here land in Apple's Recently Played as this album or
    // playlist rather than as loose songs.
    rememberContext(
      songs.map((t) => t.id),
      context,
    );
    await m.list.set(songs);
    m.ready = true;
  } catch (e) {
    m.error = errorText(e);
  }
  page.refresh();
}

async function downloadAll(m: Model, d: Detail) {
  try {
    // A playlist drains its pages first: Download all must cover the
    // whole playlist, not the page that happened to be loaded.
    const songs = m.paged ? await m.paged.loadAll() : m.list.songs;
    if (m.paged) await m.list.set(songs);
    await m.list.downloadAll(songs, {
      albumId: m.kind === 'album' ? m.id : undefined,
      label: d.title,
      subtitle: d.subtitle,
      artworkUrl: d.cover,
    });
  } catch (e) {
    await elbert.ui.toast(`Download failed: ${errorText(e)}`);
  }
}

function ownedAction(m: Model, page: Page, action: PlaylistAction) {
  const owned = m.owned;
  // The header menu can't grey an item out while a sync runs.
  if (!owned || m.ownedBusy) return;
  return runPlaylistAction(action, {
    libraryId: owned.id,
    name: owned.name,
    loadAll: async () => (m.paged ? m.paged.loadAll() : m.list.songs),
    // This page can't reorder: "Reorder or remove songs" opens the library page.
    setBusy: (b) => {
      m.ownedBusy = b;
      page.refresh();
    },
    renamed: (name) => {
      m.owned = { ...owned, name };
      page.refresh();
    },
    deleted: () => void elbert.ui.navigate('', { mode: 'pop' }),
  });
}

/** The next page of a playlist's tracks. */
async function loadMore(m: Model) {
  if (!m.paged || !(await m.paged.loadMore())) return;
  rememberContext(
    m.paged.items.map((t) => t.id),
    { kind: 'playlist', id: m.id },
  );
  await m.list.set(m.paged.items);
}

/** A Download all's progress and, once done, the folder it landed in. */
function DownloadProgress({ bulk, side }: { bulk: BulkProgress; side: number }) {
  const { folder } = bulk;
  return (
    <Column key="progress" padding={[20, side, 0, side]} gap={8} align="start">
      <ProgressLine value={bulk.progress} caption={bulk.caption} />
      {folder ? <Button variant="text" icon="folder-open" label="View Files" onPress={() => elbert.ui.reveal(folder)} /> : null}
    </Column>
  );
}

function defineDetail(name: string, kind: Kind) {
  definePage<Model>(name, {
    open(page) {
      const m: Model = {
        kind,
        id: page.params.id,
        detail: null,
        list: new SongList(() => page.refresh()),
        paged: null,
        owned: null,
        ownedBusy: false,
        ready: false,
        error: null,
      };
      m.list.watch(page);
      void load(m, page);
      return m;
    },
    render(m, page) {
      if (m.error) return <ErrorView message={m.error} />;
      const d = m.detail;
      if (!d || !m.ready) return <PageLoader />;
      const n = m.list.songs.length;
      const more = m.paged?.hasMore ? '+' : '';
      const side = gutter(page, 16);
      const { artistId } = d;
      const openArtist = artistId ? () => elbert.ui.navigate(routes.artist(artistId)) : undefined;
      const bulk = m.list.bulk();
      // About and navigation first, then the playlist's own actions once it
      // turns out to be one of yours.
      const menu = [
        { label: 'About', icon: 'info', run: () => about(m, d) },
        ...(openArtist ? [{ label: 'Go to artist', icon: 'user', run: openArtist }] : []),
        { label: 'Downloads', icon: 'folder-down', run: () => elbert.ui.navigate(`${SECTION}/downloads`) },
        ...(m.owned?.canEdit ? playlistMenu({ withOrder: true, run: (action) => ownedAction(m, page, action) }) : []),
      ];
      return (
        <Stagger>
          <ScrollPage topInset={false}>
            <StickyHeader
              key="header"
              title={d.title}
              subtitle={d.subtitle}
              type={TYPE_LABEL[m.kind]}
              coverUrl={d.cover}
              heroUrl={d.hero}
              summary={summary(m, d)}
              onSummary={() => about(m, d)}
              menu={menu}
              onPlay={() => playSongs(m.list.songs, 0)}
              onShuffle={() => playSongs(m.list.songs, 0, true)}
              onSubtitle={openArtist}
              onDownload={() => downloadAll(m, d)}
              downloadLabel={n > 1 ? `Download (${n}${more})` : 'Download'}
              downloadBusy={m.list.bulkActive}
            />
            {bulk ? <DownloadProgress bulk={bulk} side={side} /> : null}
            <Column key="heading" padding={[24, side, 16, side]}>
              <SlideIn delayMs={200}>
                <TracksHeading text="Tracks" />
              </SlideIn>
            </Column>
            <TrackList
              key="tracks"
              items={m.list.rows({ fallbackCover: d.cover })}
              onPlay={(index) => playSongs(m.list.songs, index)}
              onArtist={(index) => {
                const id = m.list.songs[index]?.artistId;
                if (id) return elbert.ui.navigate(routes.artist(id));
              }}
            />
            {m.paged?.hasMore ? <LoadMore count={m.list.songs.length} onLoadMore={() => loadMore(m)} /> : null}
            <Spacer key="end" size={12} />
          </ScrollPage>
        </Stagger>
      );
    },
  });
}

defineDetail('playlistDetail', 'playlist');
defineDetail('albumDetail', 'album');
defineDetail('songDetail', 'song');
