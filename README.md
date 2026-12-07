# Elbert Apple Music

Apple Music for [Elbert](https://github.com/evolvedmesh/elbert), as a plugin. It talks to
**Orchard**, a self-hosted server that signs in to your own Apple Music subscription, and gives
Elbert catalog browsing, streaming, downloads, library and playlist editing, Replay and play
history.

> **For personal use only.** Don't share what it downloads, and don't use it commercially. Read the
> [disclaimer](DISCLAIMER.md) first.

This is the plugin for Elbert's Rust + GPUI rewrite (plugin API 2). On the Flutter version of Elbert,
use a 2.x release.

- **Desktop and Android** (Linux, Windows, Apple-silicon Macs, arm64 Android phones). The plugin runs Orchard for you, with nothing to
  install: no Docker, no ffmpeg. Apple's daemon is an Android program, so on Linux Orchard sandboxes it with
  user namespaces (a few systems, e.g. Ubuntu 24.04+, need one `sysctl` line to allow that, which the plugin
  tells you), and on Windows and macOS it runs in a small virtual machine under a QEMU the plugin downloads.
  On Android, Elbert installs a small companion app (the runtime) the first time you use the plugin; Android
  asks you to confirm it, once. Intel Macs aren't supported. You can still point the plugin at an Orchard you run yourself.
- It also imports your Apple Music listening history from Apple's privacy export into Elbert's
  statistics. (Not Last.fm: it refuses plays older than 14 days, and an export is always older.)

## Install

Download `io.github.61soldiers.elbert.apple-music-<version>.elbx` from the latest release and use
**Settings → Plugins → Add a plugin → Choose file** in Elbert, or drop it on Elbert's window.

## Run Orchard yourself

The plugin starts Orchard for you. To run it on a server of your own instead (or in Docker), see
[apps/orchard/README.md](apps/orchard/README.md); its downloads are the `orchard-<os>-<arch>.tar.gz` files on
each release.

## Develop

This repository holds both halves, as a [Bun](https://bun.sh) workspace run by
[Turborepo](https://turborepo.com):

```
apps/plugin     the Elbert plugin (TypeScript, bundled by the SDK into one plugin.js)
apps/orchard    Orchard, the server the plugin talks to (Go)
```

```shell
bun install
bun run check            # tsc, bun test, Biome, go vet + gofmt, go test, manifest check
bun run fix              # apply Biome's fixes and formatting, and gofmt
bun run dev              # rebuild the plugin on every change
bun run runtime          # build Orchard from apps/orchard into the plugin's dev runtime packs (needs Go)
bun run pack             # apps/plugin/release/<id>-<version>.elbx
```

Everything runs on Bun: package manager, runtime, bundler and test runner; Orchard also needs Go. The plugin SDK
is installed from `../elbert-plugin-sdk`, beside this repository (its `main`, 2.0.0 or later: plugin API 2).
Load `apps/plugin/dist/` in Elbert with **Settings → Plugins → Developer → Load development folder**. See
[CLAUDE.md](CLAUDE.md), [apps/plugin/CLAUDE.md](apps/plugin/CLAUDE.md) and
[apps/orchard/CLAUDE.md](apps/orchard/CLAUDE.md) for how it is put together.

Every release carries the plugin (`.elbx`), the runtime packs it downloads (`orchard-*` and `vm-*`) and the
Android runtime pack. Orchard is released only this way: it has no versions or archives of its own.

## License

MIT (the plugin and Orchard each carry their own `LICENSE`).
