// An Apple Music artist, headed as Elbert's own artist page is (a summary
// line, About with the biography in the ⋯ menu): top songs, then the
// discography rails Apple exposes (latest release, albums, singles & EPs,
// compilations, appears on), playlists and similar artists.

import {
  CardRail,
  Column,
  ErrorView,
  type Page,
  ScrollPage,
  SlideIn,
  Stagger,
  StickyHeader,
  Text,
  TrackList,
  TracksHeading,
} from '@evolvedmesh/elbert-plugin-sdk';
import { rememberContext } from '../activity';
import { artist as fetchArtist } from '../data';
import { formatCount } from '../format';
import { stripHtml } from '../html';
import { type Album, type Artist, bestArtwork, sizedArtwork } from '../orchard/client';
import { playSongs } from '../playback';
import { type Card, definePage, errorText, gutter, PageLoader, routes, showAbout } from './common';
import { SongList } from './tracks';

const TOP_SONGS = 10;
const CARD_PX = 400;

interface Rail {
  key: string;
  title: string;
  open: (index: number) => string | undefined;
  cards: Card[];
}

interface Model {
  artist: Artist | null;
  list: SongList;
  rails: Rail[];
  ready: boolean;
  error: string | null;
}

const year = (a: Album) => a.releaseDate?.split('-')[0] ?? '';

function albumRail(key: string, title: string, albums: Album[]): Rail | null {
  if (!albums.length) return null;
  return {
    key,
    title,
    open: (i) => albums[i] && routes.album(albums[i].id),
    cards: albums.map((a) => ({ id: a.id, title: a.name, subtitle: year(a), coverUrl: sizedArtwork(a.artwork, CARD_PX), placeholderIcon: 'disc-3' })),
  };
}

function rails(a: Artist): Rail[] {
  const list: (Rail | null)[] = [
    albumRail('latest', 'Latest Release', a.latestRelease ? [a.latestRelease] : []),
    albumRail('albums', 'Albums', a.albums),
    albumRail('singles', 'Singles & EPs', a.singles),
    albumRail('compilations', 'Compilations', a.compilations),
    albumRail('appearsOn', 'Appears On', a.appearsOn),
    a.artistPlaylists.length
      ? {
          key: 'playlists',
          title: 'Playlists',
          open: (i) => a.artistPlaylists[i] && routes.playlist(a.artistPlaylists[i].id),
          cards: a.artistPlaylists.map((p) => ({
            id: p.id,
            title: p.name,
            subtitle: p.curatorName ?? '',
            coverUrl: sizedArtwork(p.artwork, CARD_PX),
            placeholderIcon: 'list-music',
          })),
        }
      : null,
    a.similarArtists.length
      ? {
          key: 'similar',
          title: 'Similar Artists',
          open: (i) => a.similarArtists[i] && routes.artist(a.similarArtists[i].id),
          cards: a.similarArtists.map((s) => ({
            id: s.id,
            title: s.name,
            subtitle: 'Artist',
            coverUrl: sizedArtwork(s.artwork, CARD_PX),
            placeholderIcon: 'mic-vocal',
          })),
        }
      : null,
  ];
  return list.filter((r): r is Rail => r != null);
}

function about(a: Artist) {
  return showAbout(
    a.name,
    [
      ['Genres', a.genres.join(', ')],
      ['From', a.origin],
      ['Born or formed', a.bornOrFormed],
      ['Albums', a.albums.length ? String(a.albums.length) : undefined],
      ['Singles & EPs', a.singles.length ? String(a.singles.length) : undefined],
    ],
    stripHtml(a.notes).trim(),
  );
}

async function load(m: Model, page: Page) {
  try {
    const a = await fetchArtist(page.params.id);
    m.artist = a;
    m.rails = rails(a);
    // Top songs played from here are listened to "from" this artist,
    // which is how they land in Apple's Recently Played.
    rememberContext(
      a.topSongs.map((t) => t.id),
      { kind: 'artist', id: a.id },
    );
    await m.list.set(a.topSongs.slice(0, TOP_SONGS));
    m.ready = true;
  } catch (e) {
    m.error = errorText(e);
  }
  page.refresh();
}

definePage<Model>('artist', {
  open(page) {
    const m: Model = { artist: null, list: new SongList(() => page.refresh()), rails: [], ready: false, error: null };
    m.list.watch(page);
    void load(m, page);
    return m;
  },
  render(m, page) {
    if (m.error) return <ErrorView message={m.error} />;
    const a = m.artist;
    if (!a || !m.ready) return <PageLoader />;
    const side = gutter(page, 16);
    return (
      <Stagger>
        <ScrollPage topInset={false}>
          <StickyHeader
            key="header"
            title={a.name}
            type="ARTIST"
            coverUrl={bestArtwork(a.artwork)}
            // The artist's photo across the header, as on Elbert's own artist page.
            heroUrl={sizedArtwork(a.artwork, 1600)}
            heroPhoto
            summary={[a.genres[0], a.albums.length ? formatCount(a.albums.length, 'album') : '', a.origin].filter(Boolean).join(' · ')}
            onSummary={() => about(a)}
            menu={[{ label: 'About', icon: 'info', run: () => about(a) }]}
            // The whole top-songs list is the queue, not just the rows shown.
            onPlay={() => playSongs(a.topSongs, 0)}
            onShuffle={() => playSongs(a.topSongs, 0, true)}
          />
          {m.list.songs.length ? (
            <Column key="top-songs">
              <Column padding={[24, side, 16, side]}>
                <SlideIn delayMs={200}>
                  <TracksHeading text="Top Songs" />
                </SlideIn>
              </Column>
              <TrackList items={m.list.rows()} onPlay={(index) => playSongs(a.topSongs, index)} />
            </Column>
          ) : null}
          {m.rails.map((rail) => (
            <SlideIn key={`rail-${rail.key}`} delayMs={200}>
              <Column padding={[28, 0, 0, 0]}>
                <Column padding={[0, side, 14, side]}>
                  <Text role="titleLarge" weight={600} size={20}>
                    {rail.title}
                  </Text>
                </Column>
                <Column padding={[0, side]}>
                  <CardRail
                    size="artist"
                    items={rail.cards}
                    onOpen={(index) => {
                      const route = rail.open(index);
                      if (route) return elbert.ui.navigate(route);
                    }}
                  />
                </Column>
              </Column>
            </SlideIn>
          ))}
        </ScrollPage>
      </Stagger>
    );
  },
});
