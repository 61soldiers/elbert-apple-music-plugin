// Every library playlist of the account — the "See all" of the Library tab's
// playlists shelf. A playlist that mirrors a catalog playlist (and isn't
// yours to edit) opens the catalog page; the rest open the library page.

import { CardGrid, Column, Loader, type Page, PageHeader, ScrollPage, SectionScaffold, Text } from '@evolvedmesh/elbert-plugin-sdk';
import { invalidatePaged, type Paged } from '../cache';
import { libraryPlaylists } from '../data';
import { type LibraryPlaylist, sizedArtwork } from '../orchard/client';
import { definePage, errorText, gutter, isCompact, LoadMore, libraryPlaylistRoute, RAIL_PX, SECTION, tabs, watchDownloads } from './common';
import { createPlaylistWithPrompt } from './songs';

interface Playlists {
  list: Paged<LibraryPlaylist>;
  loading: boolean;
  error: string | null;
}

const card = (p: LibraryPlaylist) => ({
  id: p.id,
  title: p.name,
  subtitle: p.canEdit ? 'Your playlist' : 'Apple Music',
  coverUrl: sizedArtwork(p.artwork, RAIL_PX),
  placeholderIcon: 'list-music',
});

async function load(m: Playlists, page: Page, force = false) {
  if (force) invalidatePaged('lib:playlists');
  // The list on screen stays until the new one is in.
  const list = libraryPlaylists();
  try {
    if (!list.isLoaded) await list.load();
    m.list = list;
    m.error = null;
  } catch (e) {
    m.error = errorText(e);
  }
  m.loading = false;
  page.refresh();
}

function body(m: Playlists, page: Page) {
  if (m.loading) return <Loader key="loading" />;
  const items = m.list.items;
  if (m.error || !items.length) {
    return (
      <Text key="message" align="center">
        {m.error ?? 'No playlists in your Apple Music library yet.'}
      </Text>
    );
  }
  return (
    <Column key="grid">
      <CardGrid
        items={items.map(card)}
        onOpen={(index) => {
          const p = items[index];
          if (p) return elbert.ui.navigate(libraryPlaylistRoute(p));
        }}
      />
      {m.list.hasMore ? (
        <LoadMore
          count={items.length}
          onLoadMore={async () => {
            if (await m.list.loadMore()) page.refresh();
          }}
        />
      ) : null}
    </Column>
  );
}

definePage<Playlists>('playlists', {
  open(page) {
    const m: Playlists = { list: libraryPlaylists(), loading: true, error: null };
    watchDownloads(page);
    void load(m, page);
    return m;
  },
  // A phone floats New playlist above the dock; desktop has no sub-nav to hang
  // it on here, so it sits in the header beside the back button.
  render(m, page) {
    const actions = [
      {
        label: 'New playlist',
        icon: 'plus',
        primary: true,
        onPress: async () => {
          const created = await createPlaylistWithPrompt();
          if (!created) return;
          await elbert.ui.toast(`Created "${created.name}".`);
          await load(m, page, true);
        },
      },
    ];
    const refresh = () => load(m, page, true);
    if (isCompact(page)) {
      return (
        <SectionScaffold tabs={tabs()} current={`${SECTION}/library`} title="Playlists" actions={actions}>
          <ScrollPage topInset={false} onRefresh={refresh}>
            {body(m, page)}
          </ScrollPage>
        </SectionScaffold>
      );
    }
    const n = m.list.items.length;
    return (
      <ScrollPage onRefresh={refresh}>
        <Column key="content" padding={[0, gutter(page)]}>
          <Column key="header" padding={[0, 0, 8, 0]}>
            <PageHeader
              title="Playlists"
              subtitle={n ? `${n}${m.list.hasMore ? '+' : ''} playlist${n === 1 && !m.list.hasMore ? '' : 's'}` : undefined}
              actions={actions}
            />
          </Column>
          {body(m, page)}
        </Column>
      </ScrollPage>
    );
  },
});
