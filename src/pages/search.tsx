// Apple Music catalog search (the Search tab): a debounced field, then songs
// as rows and artists, albums and playlists as card strips. Every result opens
// its detail page.

import { CardRail, Column, EmptyState, Loader, MediaRow, type Page, ScrollPage, SearchField, SectionScaffold, Text } from '@evolvedmesh/elbert-plugin-sdk';
import { search } from '../data';
import { type SearchResults, sizedArtwork } from '../orchard/client';
import { albumCard, artistCard, type Card, definePage, edge, errorText, gutter, playlistCard, routes, SECTION, tabs, watchDownloads } from './common';

const HINT = 'Search songs, albums, artists and playlists.';
/** The old page showed at most this many song rows. */
const MAX_SONGS = 15;
const CARD_PX = 340;

type State = { status: 'hint'; icon: string; title: string; message?: string } | { status: 'loading' } | { status: 'ready'; results: SearchResults };

interface Model {
  state: State;
  /** Bumped per query, so a slow answer to an old query is dropped. */
  seq: number;
}

const HINT_STATE: State = { status: 'hint', icon: 'search', title: HINT };

async function query(m: Model, page: Page, text: string) {
  const q = text.trim();
  const seq = ++m.seq;
  if (q.length < 2) {
    m.state = HINT_STATE;
    page.refresh();
    return;
  }
  m.state = { status: 'loading' };
  page.refresh();
  try {
    const results = await search(q);
    if (seq !== m.seq) return;
    const none = !results.songs.length && !results.albums.length && !results.artists.length && !results.playlists.length;
    m.state = none ? { status: 'hint', icon: 'search-x', title: `Nothing found for "${q}".` } : { status: 'ready', results };
  } catch (e) {
    if (seq !== m.seq) return;
    m.state = { status: 'hint', icon: 'circle-alert', title: "Couldn't search", message: errorText(e) };
  }
  page.refresh();
}

function ResultTitle({ text, side }: { text: string; side: number }) {
  return (
    <Column padding={[4, side, 10, side]}>
      <Text role="titleMedium" weight={700}>
        {text}
      </Text>
    </Column>
  );
}

function ResultStrip(props: { title: string; items: Card[]; side: number; open: (index: number) => unknown }) {
  if (!props.items.length) return null;
  return (
    <Column key={props.title} padding={[0, 0, 20, 0]}>
      <ResultTitle text={props.title} side={props.side} />
      <Column padding={[0, props.side]}>
        <CardRail size="compact" items={props.items} onOpen={props.open} />
      </Column>
    </Column>
  );
}

function Results({ results: r, side }: { results: SearchResults; side: number }) {
  const songs = r.songs.slice(0, MAX_SONGS);
  const open = (route: ((id: string) => string) | undefined, item: { id: string } | undefined) => {
    if (route && item) return elbert.ui.navigate(route(item.id));
  };
  return (
    <Column key="results">
      {songs.length ? (
        <Column key="songs" padding={[0, 0, 20, 0]}>
          <ResultTitle text="Songs" side={side} />
          <Column padding={[0, side]}>
            {songs.map((s) => (
              <MediaRow key={s.id} title={s.name} subtitle={s.artistName} coverUrl={sizedArtwork(s.artwork, 120)} onPress={() => open(routes.song, s)} />
            ))}
          </Column>
        </Column>
      ) : null}
      <ResultStrip title="Artists" side={side} items={r.artists.map((a) => artistCard(a, CARD_PX))} open={(i) => open(routes.artist, r.artists[i])} />
      <ResultStrip title="Albums" side={side} items={r.albums.map((a) => albumCard(a, CARD_PX))} open={(i) => open(routes.album, r.albums[i])} />
      <ResultStrip title="Playlists" side={side} items={r.playlists.map((p) => playlistCard(p, CARD_PX))} open={(i) => open(routes.playlist, r.playlists[i])} />
    </Column>
  );
}

definePage<Model>('search', {
  open(page) {
    watchDownloads(page);
    return { state: HINT_STATE, seq: 0 };
  },
  render(m, page) {
    const side = gutter(page);
    const { state } = m;
    return (
      <SectionScaffold tabs={tabs()} current={`${SECTION}/search`} title="Search">
        <Column key="field" padding={[0, edge(page), 8, edge(page)]}>
          <SearchField key="query" placeholder="Search Apple Music…" debounceMs={400} onQuery={(text) => query(m, page, text)} />
        </Column>
        {/* Results scroll under the field. */}
        <ScrollPage key="body" topInset={false}>
          {state.status === 'loading' ? <Loader key="loading" /> : null}
          {state.status === 'hint' ? <EmptyState key="hint" icon={state.icon} title={state.title} message={state.message} /> : null}
          {state.status === 'ready' ? <Results results={state.results} side={side} /> : null}
        </ScrollPage>
      </SectionScaffold>
    );
  },
});
