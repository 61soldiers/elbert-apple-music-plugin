# Elbert Apple Music (monorepo)

Apple Music for [Elbert](../elbert): the Elbert plugin and **Orchard**, the self-hosted server it talks to, in
one repository. Each app has its own guide, read before changing it:

- `apps/plugin/` — the Elbert plugin (TypeScript/TSX, plugin API 2, runs in QuickJS). **[apps/plugin/CLAUDE.md](apps/plugin/CLAUDE.md)**:
  the compatibility rules that must not break, and the behaviour that is load-bearing.
- `apps/orchard/` — Orchard (Go). **[apps/orchard/CLAUDE.md](apps/orchard/CLAUDE.md)** (internals and the
  record of *why*) and [apps/orchard/AGENTS.md](apps/orchard/AGENTS.md) (its rules that bite).

Orchard used to be its own repository (`61soldiers/orchard`, up to its release v1.0.4). It was imported as one
commit from `77a4935`; its history stays in that repository.

## Tooling

- **Bun workspaces + Turborepo.** The root `package.json` lists `apps/*`; `turbo.json` defines the tasks. Bun is
  the whole JavaScript toolchain (don't add npm/pnpm/Node tooling); Orchard's `package.json` only hands its tasks
  to the go tool (`go build`, `go test`, `go vet` + `gofmt`).
- **Biome** has one config, the root `biome.json`, and runs over the whole repository as the root task `//#biome`.
  Keep it clean, and give any `biome-ignore` a reason.
- The plugin SDK is `file:../../../elbert-plugin-sdk` (the SDK checked out beside this repository). Turborepo
  can't hash it, so the plugin's SDK-dependent tasks (`build`, `typecheck`, `validate`) are never cached
  (`apps/plugin/turbo.json`).

```shell
bun install
bun run check             # typecheck, test, lint (go vet + gofmt), biome, validate — what CI runs
bun run fix               # Biome's fixes and formatting, gofmt
bun run build             # apps/plugin/dist/plugin.js (and compiles Orchard)
bun run dev               # the plugin in watch mode
bun run runtime           # dev runtime packs: Orchard from apps/orchard into apps/plugin/assets/runtime/
bun run pack              # apps/plugin/release/<id>-<version>.elbx
```

`bunx turbo run <task> --filter=<orchard|elbert-apple-music-plugin>` runs one app's task.

## Changing both apps

Orchard's response shapes are a contract with the plugin's `apps/plugin/src/orchard/client.ts`. Change the two in
the **same commit**. The plugin's runtime packs are built from `apps/orchard`'s working tree, so commit Orchard
changes before relying on a pack.

## Alpine pins (check on every change)

The VM guest (macOS and Windows users' only way to run Apple's daemon) is built from Alpine v3.24 packages
pinned by URL and sha256 in `apps/orchard/internal/guest/base.go` (`Pins`: `linux-virt` and `busybox-static`,
for x86_64 and aarch64). **Alpine's stable branch keeps only the newest build of each package**, so every Alpine
update deletes a pinned file, and the next release dies at "Building the VM guest" (it refuses to ship without
the VM packs). Four kernel bumps (6.18.58 → .59 → .60 → .66) and one busybox bump (r31 → r32) were each found
only after the files had gone.

So **with every change, to either app, before it is committed**, compare the pins with Alpine's index and bump
any that differ, in the same pull request:

```shell
for a in x86_64 aarch64; do
  curl -fsSL https://dl-cdn.alpinelinux.org/alpine/v3.24/main/$a/APKINDEX.tar.gz | tar -xzO APKINDEX |
    grep -A1 -xE 'P:(linux-virt|busybox-static)' | paste -sd' ' | sed "s/^/$a: /"
done
grep -oE '[a-z0-9_]+/[a-z-]+-[0-9][^/"]*\.apk' apps/orchard/internal/guest/base.go
```

- **Compare versions, not HTTP status.** `dl-cdn` serves a deleted file from its cache for weeks (busybox
  r31 answered 200 with a 26-day-old cache hit while every mirror returned 404), so a 200 proves nothing.
- To bump: change the version in the URL and set `SHA256` to the new file's (`curl -fsSL <url> | sha256sum`;
  it should match a second mirror, e.g. `dl-2.alpinelinux.org`), for **both** architectures. Then build the
  guest: `go run ./cmd/guestbuild -arch x86_64 -out <dir> -cache <dir>` in `apps/orchard` (needs `mke2fs`).
- Commit it as `build(guest): pin Alpine's current <package> (<version>)`. A pin only changes what the next
  build downloads (published packs already hold the old files), so it must not cut a release of its own; the
  next `feat:`/`fix:` ships it. A new Alpine *branch* (v3.25) is a deliberate upgrade, not a pin bump: don't
  move to one in passing.

## CI and releases

One workflow, `.github/workflows/ci.yml`:

- **Pull requests:** `check` runs `turbo run … --affected`: only the workspaces the PR touches (a root change
  touches all of them).
- **Push to `main`/`dev`/`mvp`:** `check`, and in parallel `plan`, a semantic-release `--dry-run` whose
  `verifyReleaseCmd` (in `.releaserc.json`) writes the next version to the job's outputs. Only when there is
  one do `qemu` (Windows on Linux, macOS on a macOS runner, cached on `apps/plugin/tool/qemu/build.sh`) and
  `release` run.
- `release` runs semantic-release: `prepareCmd` bumps `apps/plugin/elbert-plugin.json`, builds the runtime packs
  and the Android pack from `apps/orchard`, and packs the `.elbx`. The assets are the `.elbx`, the
  `orchard-<os>-<arch>` and `vm-<os>-<arch>` packs and the Android APK. Orchard has **no release archives,
  checksums file, tags or versions of its own**: it takes the plugin's version (`-X main.version`), and
  self-hosters download its `orchard-*` packs. Don't add them back: they duplicate the packs.
- `.github/actions/setup` is the shared setup: the SDK beside the checkout, Bun (version from `packageManager`),
  the Bun cache and, with `go: "true"`, Go from `apps/orchard/go.mod`.

Commit messages are **Conventional Commits**; they decide the next version for both apps (`feat:` → minor,
`fix:` → patch, `BREAKING CHANGE:` → major; `chore:`/`docs:`/`ci:`/`build:`/`refactor:`/`test:` release nothing).
A release made from this code is unusable on the Flutter Elbert (see `apps/plugin/CLAUDE.md`). Don't commit or
push unless asked.
