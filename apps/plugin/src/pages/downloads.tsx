// The Downloads tab: search the catalog or paste a music.apple.com link, send
// it to disk, and watch every job — including ones started from an album or
// playlist page — until it lands.
//
// Albums download as one Orchard `album` job. Playlists never do: they fan
// out into one `song` job per track (far more reliable), from here as from
// everywhere else.

import {
  Column,
  EmptyCard,
  FeatureCard,
  JobCard,
  Loader,
  type Page,
  ResultTile,
  type SchemeRole,
  ScrollPage,
  SearchField,
  SectionScaffold,
  SlideIn,
  Stagger,
  Text,
} from '@evolvedmesh/elbert-plugin-sdk';
import { album as fetchAlbum } from '../data';
import {
  allRecords,
  cancel,
  clearFinished,
  type DownloadRecord,
  dismiss,
  downloadSongs,
  failedTracks,
  recordIsActive,
  recordIsTerminal,
  recordProgress,
  savedFolder,
  savedTracks,
  songJob,
  startDownload,
  type TrackProgress,
} from '../downloads';
import { type AppleMusicLink, parseAppleMusicLink } from '../link';
import { bestArtwork, OrchardError, orchard, type Song } from '../orchard/client';
import { definePage, errorText, gutter, onClose, SECTION, tabs, watchDownloads } from './common';

type Kind = 'song' | 'album' | 'playlist';

interface Result {
  kind: Kind;
  id: string;
  name: string;
  subtitle: string;
  cover?: string;
  /** Songs carry everything a download needs already. */
  song?: Song;
}

type Mode = 'idle' | 'busy' | 'results' | 'link' | 'error';

interface Model {
  mode: Mode;
  error: string;
  results: Result[];
  link: Result | null;
  /** Ids of results whose download is being started. */
  fetching: Set<string>;
  timer: number | null;
  /** Bumped per query, so a slow answer to an old one is dropped. */
  seq: number;
  /** Bumped to clear the search field. */
  resets: number;
}

const TYPE_ICON: Record<Kind, string> = { song: 'music', album: 'disc', playlist: 'list-music' };
const TYPE_LABEL: Record<Kind, string> = { song: 'Song', album: 'Album', playlist: 'Playlist' };

const fromSong = (s: Song): Result => ({ kind: 'song', id: s.id, name: s.name, subtitle: s.artistName, cover: bestArtwork(s.artwork), song: s });

/**
 * A bare numeric id is ambiguous between a song and an album, so it is
 * probed: album first, then song on a 404.
 */
async function resolveLink(link: AppleMusicLink): Promise<Result> {
  switch (link.kind) {
    case 'song':
      return fromSong(await orchard.getSong(link.id));
    case 'album': {
      const a = await orchard.getAlbum(link.id);
      return { kind: 'album', id: a.id, name: a.name, subtitle: a.artistName, cover: bestArtwork(a.artwork) };
    }
    case 'playlist': {
      const p = await orchard.getPlaylist(link.id);
      return { kind: 'playlist', id: p.id, name: p.name, subtitle: p.curatorName ?? 'Playlist', cover: bestArtwork(p.artwork) };
    }
    default:
      try {
        const a = await orchard.getAlbum(link.id);
        return { kind: 'album', id: a.id, name: a.name, subtitle: a.artistName, cover: bestArtwork(a.artwork) };
      } catch (e) {
        if (!(e instanceof OrchardError) || e.code !== 'not_found') throw e;
        return fromSong(await orchard.getSong(link.id));
      }
  }
}

// ---- Rendering ---------------------------------------------------------------------------

const PHASE_LABEL: Record<string, string> = {
  queued: 'Queued',
  manifest: 'Resolving',
  download: 'Downloading',
  decrypt: 'Decrypting',
  remux: 'Tagging',
  tag: 'Tagging',
  done: 'Saving',
};

function trackLine(t: TrackProgress) {
  const failed = t.saveError != null || t.phase === 'failed';
  if (failed) return { icon: 'circle-x', tone: 'error', text: t.name, trailing: 'Failed' } as const;
  if (t.savedToDisk) return { icon: 'circle-check', tone: 'primary', text: t.name, trailing: 'Saved' } as const;
  return { icon: 'loader-circle', tone: 'onSurfaceVariant', text: t.name, trailing: PHASE_LABEL[t.phase] ?? t.phase } as const;
}

function recordStatus(r: DownloadRecord): [icon: string, tone: SchemeRole, label: string] {
  const failed = failedTracks(r);
  switch (r.state) {
    case 'queued':
      return ['clock', 'onSurfaceVariant', 'Queued'];
    case 'running':
      return ['loader-circle', 'primary', 'Downloading'];
    case 'done':
      return failed > 0 ? ['circle-alert', 'error', `${failed} track(s) failed`] : ['circle-check', 'primary', 'Done'];
    case 'failed':
      return ['circle-x', 'error', r.error ?? 'Failed'];
    case 'cancelled':
      return ['circle-x', 'onSurfaceVariant', 'Cancelled'];
    default:
      return ['clock', 'onSurfaceVariant', r.state];
  }
}

function RecordCard({ record: r }: { record: DownloadRecord }) {
  const [icon, tone, label] = recordStatus(r);
  const total = r.tracks.size;
  const active = recordIsActive(r);
  const folder = active ? null : savedFolder(r);
  return (
    // Keyed so an opened list of tracks stays open as jobs come and go.
    <Column key={r.jobId} padding={[0, 0, 10, 0]}>
      <JobCard
        title={r.label}
        subtitle={r.subtitle}
        coverUrl={r.artworkUrl}
        status={total > 1 ? `${label} · ${savedTracks(r)}/${total} tracks` : label}
        statusIcon={icon}
        statusTone={tone}
        // Indeterminate while queued.
        progress={r.state === 'queued' ? undefined : recordProgress(r)}
        failed={r.state === 'failed'}
        lines={total > 1 ? [...r.tracks.values()].map(trackLine) : []}
        onViewFiles={folder ? () => elbert.ui.reveal(folder) : undefined}
        onCancel={active ? () => cancel(r.jobId) : undefined}
        onDismiss={() => dismiss(r.jobId)}
      />
    </Column>
  );
}

// ---- Searching -------------------------------------------------------------------------------

function reset(m: Model, page: Page) {
  m.results = [];
  m.link = null;
  m.seq++;
  m.mode = 'idle';
  m.resets++;
  page.refresh();
}

async function runSearch(m: Model, page: Page, term: string, seq: number) {
  try {
    const res = await orchard.search(term);
    if (seq !== m.seq) return;
    m.results = [
      ...res.songs.map(fromSong),
      ...res.albums.map((a): Result => ({ kind: 'album', id: a.id, name: a.name, subtitle: a.artistName, cover: bestArtwork(a.artwork) })),
      ...res.playlists.map((p): Result => ({ kind: 'playlist', id: p.id, name: p.name, subtitle: p.curatorName ?? 'Playlist', cover: bestArtwork(p.artwork) })),
    ];
    m.mode = 'results';
  } catch (e) {
    if (seq !== m.seq) return;
    m.mode = 'error';
    m.error = errorText(e);
  }
  page.refresh();
}

async function runLink(m: Model, page: Page, link: AppleMusicLink, seq: number) {
  try {
    const r = await resolveLink(link);
    if (seq !== m.seq) return;
    m.link = r;
    m.mode = 'link';
  } catch (e) {
    if (seq !== m.seq) return;
    m.mode = 'error';
    m.error = e instanceof OrchardError && e.code === 'not_found' ? "Couldn't find that link — double check it and try again." : errorText(e);
  }
  page.refresh();
}

function onQuery(m: Model, page: Page, value: string) {
  if (m.timer != null) clearTimeout(m.timer);
  const seq = ++m.seq;
  const link = parseAppleMusicLink(value);
  if (!link) {
    m.link = null;
    if (value.trim().length < 2) {
      m.results = [];
      m.mode = 'idle';
      page.refresh();
      return;
    }
    m.timer = setTimeout(() => {
      m.mode = 'busy';
      page.refresh();
      void runSearch(m, page, value.trim(), seq);
    }, 500);
    return;
  }
  // A pasted link replaces the search with one resolved preview card.
  m.results = [];
  m.link = null;
  page.refresh();
  m.timer = setTimeout(() => {
    m.mode = 'busy';
    page.refresh();
    void runLink(m, page, link, seq);
  }, 300);
}

async function download(m: Model, page: Page, r: Result) {
  m.fetching.add(r.id);
  page.refresh();
  try {
    switch (r.kind) {
      case 'song':
        if (r.song) await startDownload(songJob(r.song, { subtitle: r.subtitle, artworkUrl: r.cover }));
        break;
      case 'album': {
        const a = await fetchAlbum(r.id);
        await startDownload({ type: 'album', catalogId: r.id, label: r.name, subtitle: r.subtitle, artworkUrl: r.cover, tracks: a.tracks });
        break;
      }
      case 'playlist': {
        // The whole playlist, not its first page.
        const p = await orchard.getPlaylist(r.id);
        const tracks = [...p.tracks];
        let cursor = p.tracksNextCursor;
        while (cursor) {
          const next = await orchard.getPlaylistTracks(r.id, cursor);
          tracks.push(...next.items);
          cursor = next.nextCursor;
        }
        await downloadSongs(tracks, { label: p.name, artworkUrl: r.cover });
        await elbert.ui.toast(`Downloading "${p.name}" as ${tracks.length} individual track(s)…`);
      }
    }
    if (m.link) reset(m, page);
  } catch (e) {
    await elbert.ui.toast(`Could not start download: ${errorText(e)}`);
  } finally {
    m.fetching.delete(r.id);
    page.refresh();
  }
}

// ---- Views -----------------------------------------------------------------------------

/** What the search found, under the field. */
function Found({ m, page }: { m: Model; page: Page }) {
  switch (m.mode) {
    case 'busy':
      return <Loader key="busy" />;
    case 'error':
      return (
        <Column key="error" padding={[16, 0, 0, 0]}>
          <Text role="bodySmall" color="error">
            {m.error}
          </Text>
        </Column>
      );
    case 'link': {
      const r = m.link;
      if (!r) return null;
      return (
        <Column key="link" padding={[14, 0, 0, 0]}>
          <FeatureCard
            coverUrl={r.cover}
            badge={TYPE_LABEL[r.kind]}
            badgeIcon="link"
            title={r.name}
            subtitle={r.subtitle}
            note={r.kind === 'playlist' ? 'Downloads as individual tracks' : undefined}
            busy={m.fetching.has(r.id)}
            buttonLabel="Download"
            onPress={() => download(m, page, r)}
          />
        </Column>
      );
    }
    case 'results':
      return (
        <Column key="results" padding={[14, 0, 0, 0]} gap={8}>
          {m.results.map((r) => (
            <ResultTile
              key={`${r.kind}-${r.id}`}
              coverUrl={r.cover}
              title={r.name}
              subtitle={r.subtitle}
              typeIcon={TYPE_ICON[r.kind]}
              busy={m.fetching.has(r.id)}
              onAction={() => download(m, page, r)}
            />
          ))}
        </Column>
      );
    default:
      return null;
  }
}

definePage<Model>('downloads', {
  open(page) {
    const m: Model = { mode: 'idle', error: '', results: [], link: null, fetching: new Set(), timer: null, seq: 0, resets: 0 };
    watchDownloads(page);
    onClose(page, () => {
      if (m.timer != null) clearTimeout(m.timer);
    });
    return m;
  },
  render(m, page) {
    const records = allRecords();
    const side = gutter(page);
    const clearable = records.some((r) => recordIsTerminal(r) && !recordIsActive(r));
    return (
      <SectionScaffold
        tabs={tabs()}
        current={`${SECTION}/downloads`}
        title="Downloads"
        actions={[{ label: 'Clear completed', icon: 'trash-2', disabled: !clearable, onPress: () => clearFinished() }]}
      >
        <Stagger>
          <ScrollPage topInset={false}>
            <Column key="content" padding={[0, side]}>
              <SlideIn key="search">
                <Column padding={[16, 0, 0, 0]}>
                  <SearchField
                    placeholder="Search, or paste an Apple Music link…"
                    debounceMs={0}
                    resetKey={`r${m.resets}`}
                    onQuery={(value) => onQuery(m, page, value)}
                  />
                </Column>
              </SlideIn>
              <Column key="found">
                <Found m={m} page={page} />
              </Column>
              <SlideIn key="records-title" delayMs={80}>
                <Column padding={[28, 0, 12, 0]}>
                  <Text role="titleMedium" weight={700}>
                    Download records
                  </Text>
                </Column>
              </SlideIn>
              <Column key="records" padding={[0, 0, 24, 0]}>
                {records.length ? (
                  records.map((r) => <RecordCard record={r} />)
                ) : (
                  <EmptyCard icon="folder-down" title="No downloads yet" text="Search above, or download from a playlist or album page." />
                )}
              </Column>
            </Column>
          </ScrollPage>
        </Stagger>
      </SectionScaffold>
    );
  },
});
