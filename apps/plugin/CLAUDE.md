# Elbert Apple Music plugin

Apple Music for [Elbert](../../../elbert), as an Elbert plugin. Elbert never talks to Apple: this plugin
talks to **Orchard** (`apps/orchard`, beside this app in the same repository; see the root `CLAUDE.md`), a
self-hosted server that signs in to a real Apple Music subscription and can stream, download and edit the
library. This code used to be compiled into Elbert behind `ENABLE_APPLE_MUSIC`. It must keep looking and behaving exactly as it
did then, and existing users' setups must carry on untouched.

- Plugin id `io.github.61soldiers.elbert.apple-music`; section route `/apple-music`.
- **Desktop and Android** (manifest `platforms`: linux, windows, macos, android). iOS is out of scope;
  Elbert refuses to install the plugin there. Android runs Orchard from a companion APK (see
  "Orchard on Android" below).
- **Plugin API 2**, for Elbert's Rust + GPUI rewrite (`../elbert` beside the repository, its `dev` branch until it reaches `main`). The
  Flutter Elbert (API 1, `.rfwtxt` templates) is served by this plugin's 2.x releases and cannot run
  this code; nothing here keeps an API 1 path.
- TypeScript and TSX, bundled by `@evolvedmesh/elbert-plugin-sdk` (`../elbert-plugin-sdk` beside the
  repository, its `main` from 2.0.0, installed via `file:../../../elbert-plugin-sdk`) into one `plugin.js` that
  runs in QuickJS. There are **no** Node, browser or `URL` globals; everything outside the sandbox goes through
  the global `elbert`.
- A page's `render` returns Elbert's own components, imported from the SDK. `src/components.ts` there
  has their props, `docs/components.md` and `docs/api.md` explain them, and what they actually do is in
  Elbert's `crates/elbert-app/src/plugins/render/`.
- **Bun is the whole toolchain** (package manager, the SDK CLI's runtime and bundler, test runner);
  don't add npm/pnpm/Node tooling or esbuild. Biome lints and formats (the root `biome.json`); keep it clean,
  and give any `biome-ignore` a reason. `src/` must not see Bun types — it runs in QuickJS.
- Commit messages are Conventional Commits (semantic-release). Don't commit or push unless asked.

From the repository root (Turborepo runs each task where it applies; `--filter=elbert-apple-music-plugin`
narrows one to this app):

```shell
bun install
bun run typecheck         # tsc over src/ (sandbox types only) and test/ (Bun types)
bun run test              # the privacy-export parser, Home's shelves, Replay's arithmetic (and Orchard's go test)
bun run lint              # Biome over the repository, go vet + gofmt; `bun run fix` applies fixes and formatting
bun run check             # all of the above + `elbert-plugin check` (manifest, permissions, icons) — what CI runs
bun run build             # apps/plugin/dist/plugin.js
bun run pack              # apps/plugin/release/<id>-<version>.elbx
bun run runtime           # dev runtime packs from apps/orchard into assets/runtime/ (needs Go)
```

To try it, run `bun run dev` (watch mode) and use Elbert → Settings → Plugins → Developer → "Load
development folder" on `apps/plugin/dist/`. Elbert watches it, restarts the plugin on rebuild and prints its log
and errors in the `dev` terminal.

## Layout

```
src/
  orchard/client.ts    Orchard REST client + models (mirrors apps/orchard/docs/reference.md)
  orchard/managed.ts   running Orchard for the user as a child process (no Docker)
  connection.ts        settings, API key, connect/disconnect, session-status polling
  cache.ts             TTL cache + Paged<T> (loadMore swallows errors, loadAll throws)
  data.ts              every cached fetch the pages make (one per old Riverpod provider)
  downloads.ts         download manager: jobs → files on disk → library.add, badge, .lrc sidecars
  activity.ts          play-activity reporting to Apple + the station player
  playlists.ts         editing the account's playlists, Sync to library (.m3u), resync
  playback.ts          stream tracks, local-copy substitution, playSongs
  privacy/parse.ts     Apple's privacy export → plays (pure; tested in test/privacy.test.ts)
  privacy/import.ts    streams the export's files in (fs.openCsv) and hands plays to history.import
  ids.ts link.ts html.ts format.ts
  cards.ts shelves.ts  card shape + Home's shelf order/Replay card (pure; tested in test/)
  replay/              Replay's pure parts: time.ts (hours/minutes), alltime.ts, story.ts (Wrapped slides), detail.ts ("In Elbert"), load.ts, unit.ts
  pages/               one module per page (common.tsx, songs.tsx, setup.tsx, home.tsx, replay.tsx, wrapped.tsx, …)
  index.ts             onActivate wiring: nav, routes, settings, actions, lyrics
assets/runtime.json    pins the runtime packs by sha256 (generated, gitignored); assets/runtime/ holds them in dev builds
tool/                  build_runtime.sh (packs + manifest), qemu/build.sh (QEMU from source, per OS)
test/                  bun test suites (pure modules only; own tsconfig with Bun types)
```

**Status:** migrated to API 2 from the 2.x template version, which in turn
replaced the Dart code built into Elbert. `bun run check` and `bun run build` are clean, and every page
has been driven under Elbert's JS prelude against a mock Orchard. The Dart original is in Elbert's git
history if needed (`lib/apple_music/`, `lib/pages/apple_music/`, `lib/providers/apple_music_*`,
`lib/services/{orchard_*,managed_orchard_service,apple_music_*}`,
`lib/widgets/settings/apple_music_settings_section.dart`, `lib/utils/apple_privacy_import.dart`).

**Releases.** semantic-release on `main`/`dev`/`mvp` (root `.releaserc.json`, `.github/workflows/ci.yml`)
bumps the manifest, builds the runtime packs from `apps/orchard`, packs the `.elbx` and attaches them. The
workflow checks out `@evolvedmesh/elbert-plugin-sdk` beside the repository (its `main` unless the
`SDK_REF` repository variable says otherwise), because `package.json` depends on
`file:../../../elbert-plugin-sdk`. **A release made from this code is unusable on the Flutter Elbert**, so
don't release it as the latest release of a channel those users install from.

## Compatibility with the built-in version (do not break)

- **Settings** keep their old `settings.json` names. The manifest's `migrate.settingsKeys`
  (`orchardEnabled`, `orchardServerUrl`, `orchardManaged`, `orchardPlayHistoryEnabled`) moves them
  into this plugin's storage on first start.
- **The API key** is secure-storage only, under `orchard_api_key` (`migrate.secureKeys`). It never
  goes in storage or logs.
- **Linked playlists**: `migrate.playlistLinks` adopts the old `appleMusicPlaylistId` links
  (Elbert reads any pre-plugin `<service>PlaylistId` key as an unowned link).
- **Listening history**: lines written before plugins say source `appleMusic` with no provider.
  `migrate.legacySources: ["appleMusic"]` refiles them under the plugin's name, `Apple Music`, on
  every start — the same provider streamed plays and imported plays use, so `/stats` counts one
  source. The plugin's **name must stay `Apple Music`** for that reason.
- **Track ids:**
  - A streamed song is `applemusic-stream:<catalog id>`.
  - A downloaded file is `applemusic:<catalog id>`.
  - Libraries and listening logs already hold both, so they must never change.
- **Managed server:**
  - Lives in `<appSupport>/orchard`: `bin/` (the unpacked program), `data/` (Orchard's data dir:
    `orchard.db`, `library/`, `wrapper/`) and the API key in `.env`. A Docker-era key in
    `src/.env` is adopted so clients that hold it carry on.
  - The signed-in Apple session is `data/wrapper/rootfs/data`.
  - **Moving from Docker.** The first start on a machine that has the old `elbert-orchard_orchard-data`
    volume copies the session, database and library out of it once (`migrateLegacy`), stops the old
    container and sets `--restart=no` so it can't take the port back, and leaves the volume as a backup.
    Docker is only ever *read* for this, and a machine without it skips the step.
- **Orchard changes** are made in `apps/orchard`, in the same commit as any matching change to
  `src/orchard/client.ts`. `tool/build_runtime.sh` builds its working tree, dirty or not (the pack's
  `orchardRef` says `-dirty`) — commit first.

## Orchard on Android

Android only runs programs that arrived inside an installed APK, so Orchard and Apple's daemon ship as a
**runtime pack**: a headless companion APK (`io.github.soldiers61.elbert.applemusic.runtime`, ~60 MB, arm64 only).
The user never opens it.

- `tool/android/build_pack.sh [version]` builds it: Orchard for android/arm64 (cgo + NDK, for DNS), plus the
  wrapper arm64 release (Apple's daemon and libraries, proot; pinned by sha256) renamed to `lib*.so`, proot's
  loader carved out of proot. No Gradle: aapt2, javac, d8, zipalign and apksigner. Orchard's side is
  `internal/wrapper/launch_android.go`.
- A release signs it with one key for good (`ANDROID_KEYSTORE*` secrets); without it the release has no Android
  pack. It then pins the APK in `elbert-plugin.json` → `android.runtimePacks` (url, sha256, versionCode), which is
  what lets Elbert fetch it. Commit nothing else there by hand: the committed manifest only names
  `android.runtimePackages`.
- `managed.ts` (`NativeBackend`, `os === 'android'`) calls `elbert.native.installRuntime(pack)` (Elbert downloads,
  checks the hash and hands it to Android's installer; **Android always asks the user to confirm**, and once to
  allow Elbert to install apps), then `native.runtime` for `nativeLibraryDir`, then starts `liborchard.so` with
  `ORCHARD_ANDROID_LIB_DIR` / `ORCHARD_ANDROID_TMP_DIR`. A development build pins no pack (`bad_args` is
  ignored), so `adb install release/android/*.apk` and use it as it is.
- No `uname`, `chmod`, `sha256sum` or Docker there; the desktop code that uses them is skipped on Android.
- **Not verified on a device** (none was available): exec from another app's `nativeLibraryDir`, proot under the
  daemon, the install prompt flow, 16 KB-page devices. Test these before a release. Redistributing Apple's
  daemon libraries inside the APK is a decision for the maintainer (desktop users fetch them from upstream).

## Orchard, managed

`orchard/managed.ts` starts Orchard as a child process of Elbert (`NoBackend` where the daemon has no host, so
a remote server still works). There is no Docker anywhere in the plugin, by decision, and nothing for the user
to install.

- **The package is thin (~250 KB).** Orchard, QEMU and the guest are *runtime packs* the plugin downloads, for
  the user's own platform only, from the GitHub release it came from. `assets/runtime.json` (generated by
  `tool/build_runtime.sh`) pins each by sha256; the plugin checks it with the OS's own tool (`sha256sum`,
  `shasum`, `certutil`; there is no hashing in the plugin API). A development build bundles the packs in
  `assets/runtime/` and skips the download. Packs: `orchard-<os>-<arch>` (~7.5 MB, everywhere) and
  `vm-<os>-<arch>` (QEMU + the guest kernel/image, ~18 MB, macOS and Windows only).
- **Linux** sandboxes the daemon with user namespaces (Orchard does it) and downloads only the orchard pack.
  There is **no VM pack for Linux**: where namespaces are blocked (`orchard __check-sandbox` fails: Ubuntu
  24.04+ by default) the plugin shows the one `sysctl` line that allows it (`SANDBOX_HELP`). (Orchard can still
  host the daemon in a VM on Linux if a host supplies QEMU, and migrates a file session into the guest; the
  plugin just doesn't ship that fallback, to save a QEMU build, a 19 MB pack and ~400 MB of RAM.)
  **macOS (Apple silicon) and Windows** always use the VM. **Intel Macs are not supported** (no pack): they get
  a clear "connect to a remote Orchard" message. QEMU is built from source with only what the guest needs
  (`tool/qemu/build.sh`; Windows ~4 MB and macOS ~3.7 MB compressed; TCG only on both). Details and the traps
  are in Orchard's CLAUDE.md (`apps/orchard/CLAUDE.md`).
- **Only Linux has a Docker volume to move over**; macOS/Windows users sign in again. (If an old Docker
  container is still holding port 8080 there, it is used as it is, like any hand-run Orchard.)
- **Android:** see "Orchard on Android" below.
- Writes the `.env` key, runs `__check-sandbox`, starts Orchard with `ORCHARD_DATA_DIR`,
  `ORCHARD_ADDR=127.0.0.1:8080` and `ORCHARD_EXIT_WITH_PARENT=1` (so a crashed Elbert can't leave a signed-in
  daemon behind), and polls `/healthz`. `fs.extract` keeps a tar entry's mode; executables are still
  `chmod`ed in case a pack was made without one.
- The first start also downloads the Apple daemon (~50 MB) before Orchard listens: the health wait is
  5 minutes.
- If Orchard dies on its own it is restarted, at most 3 times in 5 minutes, then the error shows.
- A server already answering on the port that this plugin didn't start is someone's hand-run Orchard,
  and is used as it is.

**Session status** (`unconfigured | starting | awaiting_2fa | ready | failed`) belongs to Orchard.
- `connection.watchStatus()` polls every 4 s while a page holds it.
- The first `failed` triggers **one silent managed restart** before being shown. It usually means
  the daemon died inside a live server, and the Apple session itself is still fine. Only while the
  managed server is **healthy**: during a start nothing answers, and restarting then raced the
  start (two servers, "Orchard keeps stopping" with a stray one holding the port).
- Starts are **serialized** (`ensureRunning`): a forced one runs after the one in flight.

## Behaviour that is load-bearing

**Local copy over stream.**
- Every queue goes through `playableQueue`, which swaps in the library's copy (ISRC, else
  title/artist/±5 s) — seekable, offline, free, and not reported to Apple.
- So pick the tapped entry **by index**, never by `applemusic-stream:<id>`: that id only exists
  for songs that stream.
- Rows pass `matchIds` + `localId` so the now-playing bars find either.

**Streams.**
- An Orchard stream is a non-seekable fragmented MP4. Elbert re-opens one that ends early.
- The URL carries `?api_key=`, so it is never persisted or logged.

**Downloads.**
- **Albums** are one Orchard `album` job. **Playlists never are**: they fan out into one `song`
  job per track, because the downloader is far more reliable one track at a time.
- Files land in `Downloads/Elbert/<Album>/`.
- Every saved file gets a `.lrc` sidecar when Apple has lyrics, and `hasLyrics` reflects what was
  actually written.
- **Download again** (`replaceLocalMatch`) overwrites the user's own matching file, keeping its
  library id. The new file is written to a `.elbert-part` sibling and then renamed over the
  original, so a failed transfer can't take the original with it.
- An `.m4a` replaces a `.flac`/`.mp3` under the same name.
- Bulk entry points never replace user files. A song this plugin downloaded is always replaced
  in place.

**Playlist edits.**
- Reorder and remove are one call (the whole list, `PUT …/tracks`). A paginated playlist must be
  `loadAll()`-ed before editing, or the unloaded pages are deleted from Apple's copy.
- Clearing needs explicit `allowEmpty`.
- Apple silently drops ids it can't resolve and still answers 200.
- Where a library playlist opens turns on **`canEdit`**, not on having a catalog id. Apple gives
  shareable catalog ids to your own playlists too.
- Catalog pages find ownership with `ownedPlaylist(catalogId)`, and show no edit actions when
  there's no match.

**Sync to library.**
- Matches every song, downloads only what's missing into `<first music folder>/Apple Music/`, and
  *waits* for the downloads.
- Then writes a `.m3u` (relative, `/`-separated paths) and calls `playlists.upsertLinked`.
- The playlist action "Sync" re-syncs from the library side.

**Play activity.**
- Streamed tracks only.
- Report a start once really playing, and an end when the track stops being current: `natural`
  within 5 s of the end, else `skipped_forward`.
- Apple keys Recently Played on the **container**, so pages call `rememberContext(songIds,
  {kind, id})` when their data loads. Recently Played lists containers only, so a play with none never
  shows: a song played on its own (its page, i.e. every search result, or a Home tile) reports its
  album (`albumContext`), as Apple's own apps do.
- Opt-out via `orchardPlayHistoryEnabled` (default on). Failures are swallowed.
- Flushed on `app.lifecycle`.

**Stations.**
- Each `next-tracks` call advances the station, so there is no list to open: a station card
  *plays*.
- Fetch 10 at a time (Apple's hard cap; its default is 2) and top up when ≤3 tracks remain.
- Station mode stops by itself once a non-station track plays.
- Live radio channels come back as `422 station_not_playable`.

**Caching.**
- 5 min for lists and details, 2 min for search, 1 h for Replay. Never cache a failure.
- Pull-to-refresh invalidates.
- `limit` goes on *every* request, cursor ones included, because Apple drops it from `next`
  links.
- "Recently Added" is `recent: true, limit: 30`. The full album list stays alphabetical.

**Home** is deliberately just the account's own music, laid out like Elbert's own Home and drawn
with its parts (no greeting: that is Elbert's Home's alone).
- A `SpotlightCard` (Elbert's now-playing card) on the "New Music" mix, with Play and Open, and a
  Pinned panel (four pins, See all → Library) beside it when the page is `layout.expanded`; stacked
  with the pins as chips below that; a phone shows the spotlight alone, its pins living on Library.
  The mix is found by searching item **names** across every recommendation group; without it the
  spotlight is the first "Made for You" mix, then the last play (`pickSpotlight`, tested).
- Every tile has Elbert's hover Play (`CardRail onPlay` → `playItem`), which fetches the tracks
  only when pressed. "Made for You" and Top Picks are big tiles; shelf titles are `SectionHeading`
  with Apple's reason as the caption. Replay is a banner at the end (a plain card: the host paints
  gradients square, so they can't fill a rounded one).
- Below it is a feed of **shelves** (`src/shelves.ts`, pure and tested): one per group of
  `/v1/me/recommendations` (MusicKit's Get Recommendations: the whole feed in one answer), plus
  Recently Played (its own, fresher call; Apple's own group of that name is dropped unless that
  call comes back empty) and Replay last. Titles are Apple's and differ per account, so shelves are
  driven by the data; only the well-known ones are moved to the front (Top Picks, Recently
  Played, Made for You, Stations, Mood, New Releases). Top Picks / Find Your Mood only appear if
  Apple sends such a group; the default response of the account tried had neither.
- **Request budget:** three requests on open (recommendations, recent, pins) however many shelves
  there are, and one more (Replay's year list) only when the end of the feed is reached. Recs are
  cached 15 min (`TTL.home`). Shelves are revealed 4, then 3 at a time, which saves widgets and
  cover downloads, not requests. A pull-to-refresh within 20 s of the last one is served from
  cache.
- **Shelves are revealed by an end marker** (`LoadMore` in `common.tsx`: an empty `CompactTrackList`
  with `hasMore`, which is Elbert's load-more spinner and asks only when it is near the viewport).
  The `lazyRoom()` under the top row keeps only the nearby shelves built (see "Covers" below).
- Charts and editorial Browse rows were removed on purpose (hundreds of extra covers, 429s). Don't
  reinstate them without a plan for the request volume.

**Replay** is Apple's summary, not Elbert's `/stats`, and the two are never merged.
- Songs have plays but **no listen time**; their "≈ N min" is plays × the song's length and says so.
- The year in progress has **no totals**, so sum its months and say so. Its **song counts are a snapshot**
  Apple refreshes on its own schedule (measured: `lastPlayed` of the top songs was 8 days behind, months
  stop at the last finished one), so they lag the hours; the page says that, with the snapshot's date.
- Genres have no catalog page and are not tappable.
- **The Replay tab** (`pages/replay.tsx`) has three modes: Year, **Month** (any month of any
  year) and **All time**, plus an Auto/Hours/Minutes switch. `/replay/:id` opens a year or month directly.
- **Apple only ranks by year**: a month's summary has listen time, unique counts and milestones, never rankings
  (Orchard drops the year's rows Apple repeats there). So a month's top artists/albums/songs *with minutes*,
  and a day chart, come from **Elbert's history of Apple Music plays** (`history.stats`, provider `Apple
  Music`: streamed here + the privacy import) under an "In Elbert" heading, with artwork borrowed from
  Apple's year rankings by name. A month Apple hasn't published yet (the current one) is offered from
  `history.periods` alone. Streamed (`applemusic-stream:`) and downloaded (`applemusic:`) rows of one song are
  merged (`mergeTracks`).
- **All time** (`replay/alltime.ts`) folds every year: totals add exactly; rankings add each year's top 100,
  so a song that never made a year's list isn't counted (the page says so). No unique counts: they don't add.
- **Hours/minutes** (`replay/time.ts`, pure and tested; `replay/unit.ts`) is `elbert.stats.timeUnit`,
  shared with Elbert's own `/stats` and Settings.
- **Wrapped** (`pages/wrapped.tsx`, `replay/story.ts` pure and tested) is the animated
  scroll-through: one `StoryPager` page per slide, each slide built only on arrival so its `Reveal`s and
  `CountUp`s play then. Slides with nothing to say are left out. Slides holding host charts (`BarChart`,
  `ShareBars`, `BadgeRail`) or ranked rows keep to container colour roles, since the host draws their text
  in `onSurface`. `FitText` and `CountUp` fit the width they are given, so slide columns stretch, and
  numbers side by side sit in equal `flex` columns, never a wrapping row.

**Phone dock.** Inside `/apple-music` the dock is Home · Search · Library · Replay · Settings
(`setNavigation` compact). Settings is `/apple-music/settings`, Elbert's own Settings mounted under
the section. Enter the section with `navigate(…, {mode: 'go'})`, never push.

**Artwork.** Ask for the size you draw: `sizedArtwork(a, 400)` for rails (~24 KB against ~41 KB
for the largest). Use `bestArtwork` only for art shown large.

## Writing pages

- Pages are `definePage<Model>(name, {open, render})` (`pages/common.tsx`). `open` returns the page's
  model at once and loads the rest async; `render` draws it; anything that changes the model calls
  `page.refresh()` (a no-op once the page closed). The model lives outside `page.state`, which must be
  JSON (it holds timers, `Paged` lists and the sign-in form, password included).
- Register cleanups with `onClose` (status watchers, download listeners, timers).
- Section pages call `watchDownloads(page)` and draw `tabs()`; that keeps the Downloads badge live.
- Song rows use `songRow()`/`songMenu()` (`SongList.rows()`), and menu picks go to `songAction()`
  (`pages/songs.tsx`).
- Pad a `Column` with `gutter(page)` for content in a `ScrollPage` (Elbert insets a phone's itself,
  wider pages need their own) and `edge(page)` for content held still above one. **Never give a
  `ScrollPage` a `padding`**: it replaces the phone's side inset and the room under the dock and player.
- Things the types don't tell you (all seen in the host's renderer):
  - **Inputs are controlled and identified by their place in the tree.** Pass `value`, update it in
    `onChange`, and give each field (and anything that can appear above it) a `key`.
  - `key` only works on SDK components: on a function component of your own it is dropped (and is a
    type error). Put it on the element inside.
  - **`ScrollPage onEndReached` fires once** for as long as the page's handlers keep their order, so
    use `LoadMore` (a new key per list length).
  - **Not a list's own `hasMore` either** (`TrackList`, `MediaRowList`) on a page: that spinner is
    always built, and an off-screen spinner redraws every frame (a fifth of a core, measured). Put
    `LoadMore` under the list. The playlist picker sheet is short and keeps its list's own.
  - **Covers: Elbert keeps about 120 decoded** (32 MB). Mount more and it evicts and reloads them
    without end: blank tiles, several busy cores (seen on Home with every shelf built, ~200 covers).
    A `Column` or `ScrollPage` builds only the children near the viewport once it has **more than 40**
    (`lazyRoom()` gets it there), but a rail builds every tile, so cap long ones (Library's playlists
    rail shows 20). A mock server with a handful of pictures will not show this.
  - In the **table** view the host draws no download status, "saved" icon or quality badge on a
    plugin's rows; the cards view does.
  - A `ScrollPage` or `Stagger` under fixed controls must be a direct child of the `SectionScaffold`;
    wrapped in a `Column` it grows to its content and stops scrolling.
  - A menu entry can't be disabled, and `StickyHeader`'s scrolls with the page (it doesn't pin yet).
  - Long lists virtualise only inside a `ScrollPage`.
- **Detail pages (album/playlist/song, artist, your own playlist) are built from Elbert's own detail-page
  parts**, so they look like Elbert's and change when Elbert's do: `StickyHeader` with a `summary` line
  (Elbert's wording: `2021 · 12 tracks · 48 min`, `30 songs · 1 hr 52 min`, via `formatCount` /
  `formatReadableDuration`, which match Elbert's) and Download *in the header*; albums, songs and
  artists send a `heroUrl` (their artwork at 1600 px; an artist's with `heroPhoto`) — playlists have
  none, as in Elbert; About in the ⋯ menu and on the summary opens Elbert's About sheet
  (`elbert.ui.details`, via `showAbout`) with the facts, notes and credit; a `TracksHeading` (Elbert's
  title + cards/table switch); `TrackList` rows that follow the user's track table (`songRow` sends
  `album`, `durationMs`, `year`, `genre`, `trackNumber`, …).
- **Collection actions go in the header's ⋯ menu** (`StickyHeader menu`), never a row of buttons under
  it: a playlist's Reorder or remove songs / Rename / Sync to library / Delete playlist
  (`playlist_actions.ts`, worded as Elbert's playlist page) are that menu on both playlist pages. The
  catalog page's menu also carries About, Go to artist and Downloads. A pick is ignored while busy.
- `PageHeader` takes a `subtitle` (the Playlists count) and draws `actions` as labelled buttons; mark
  the one main action `primary`.

## Importing Apple's own history (privacy export)

Settings → Apple Music → "Import play activity CSV". Needs no Orchard. It moved here from Elbert,
which now only offers general APIs: `ui.pickFiles`, `fs.openCsv` (streamed CSV) and
`history.query`/`history.import` (the `history` permission).

**Apple Music's own history gets in through Apple's own data export, not a live API call** —
`/stats` and the scrobbler only ever see what played *here*, and Apple's apps have no scrobbling
at all, which is the whole motivation for issue #39. amp-api itself has no per-play log to read
(Replay's top-100-of-the-year tallies were tried first and dropped for exactly that reason — real
per-play timestamps beat a reconstruction), but privacy.apple.com's **"Request a copy of your
data" → Apple Media Services information** export includes `Apple Music Play Activity.csv`, one
row per playback event with real start/end timestamps. That file is the input.

`src/privacy/parse.ts` parses it — pure, no `elbert` global, so the row-to-play mapping is
tested directly (`test/privacy.test.ts`). The CSV grammar itself is Elbert's (`fs.openCsv`). It reads headers **by name**, tolerant of Apple's past
spelling changes, and refuses to guess: a file missing the song-name/timestamp columns comes back
with an error naming what it did find rather than misreading arbitrary columns as the wrong
fields. Needs **no Orchard**: it is a file the user already has, so the settings row shows whether
or not a server is set up. The UI is the `privacyImport` sheet (`src/pages/privacy.tsx`).

Measured on a real 2022–2026 export (145 MB, 111k rows, ~145 columns), and none of it safe to
"fix":

- **Apple's current Play Activity file has no artist column at all** — `Song Name` and `Album
  Name` only (`Container Artist Name` is the playlist/album's, and ~empty). The artist comes from
  `Apple Music - Play History Daily Tracks.csv` in the same export, whose `Track Description` is
  "Artist - Title" per day: `ArtistIndex` matches title + day (±1, UTC vs local midnight),
  then title alone, and **leaves an ambiguous title out rather than guessing** (a wrong artist is a
  wrong scrobble). That resolved 97.7% of plays. `import.ts` finds the Daily Tracks file beside
  Play Activity on its own; without it the import stops with an error naming the file, which is
  what "nothing worth importing" used to be hiding.
- **A row is a segment, not a listen.** Apple writes a `PLAY_END` every time playback *stops* — a
  pause, a scrub, backgrounding — so one listen can be four rows, two of which each passed the
  half-the-track rule (one listen, two scrobbles), while a listen paused halfway was two pieces
  that each fell short and never counted. `stitch` sorts segments by end time and joins
  them per `Device Identifier` while the track is the same, the previous segment ended in a
  *pause* reason (`SCRUB_BEGIN`/`SCRUB_END`/`PLAYBACK_MANUALLY_PAUSED`/`PLAYBACK_SUSPENDED`/
  `EXITED_APPLICATION`) and the gap is under 30 min; every other reason, unknown ones included,
  closes the listen, because merging is the direction that can invent a play. Only then is the
  play rule applied. 65.5k segments → 43.7k listens → 21.1k plays.
- **`Play Duration Milliseconds` is how far the playhead moved**, and the start timestamp is just
  end minus that — only end times are real clock readings. For a `SCRUB_END` segment that
  distance is the scrub itself (its end time equals the previous segment's in 1,148 of 1,557
  cases), so it joins the listen but adds no listening time.
- **Only `PLAY_END` rows are playback** (`PLAY_START`, `LYRIC_DISPLAY` are counted and skipped); a
  file with no event-type values is taken as all playback.
- **It streams.** `fs.openCsv` reads the file host-side a chunk at a time, `read(5000, cols)` hands
  over only the dozen columns used, and `PlayActivityImporter` keeps segments rather than the
  145-column table. `fs.readText` on this file would put ~145 MB in the engine's heap — never.
  Each batch is a short call; keep processing between `read`s, the engine has a per-call budget.
- **It excludes plays Elbert plausibly already reported to Apple itself**, matched by title/artist
  within three minutes of a play under provider `Apple Music` (`IMPORT_PROVIDER`) in Elbert's
  own history (`history.query`) (a downloaded Apple Music track is never
  reported, so only *streamed* plays can collide). Imported listens are filed under that same
  provider. No track id survives into a CSV row, so this is a heuristic, not an id match; it only
  ever drops a row, never adds a false one to what's sent.
- **It goes to Elbert's history only, never Last.fm.** Last.fm refuses any scrobble that started
  more than 14 days ago (measured: of 21,120 plays from 2022–2026, exactly the 133 from the last two
  weeks were accepted), and an export is weeks old by the time Apple sends it. Don't add a Last.fm
  option back.

It goes through `history.import(plays)`. Elbert deduplicates against what's already logged (same
source, title, artist, start within a minute) and reports how many were new, so a re-import is
safe. The play rule (`countsAsPlay` in `parse.ts`) restates Elbert's `PlayEvent.countsAsPlay` /
`isScrobbleEligible` — keep the two in step. It never runs on its own, only from the settings row.