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

## Develop

```shell
bun install
bun run check            # tsc, bun test, Biome lint/format, manifest check
bun run fix              # apply Biome's fixes and formatting
bun run dev              # rebuild on every change
bun run pack             # release/<id>-<version>.elbx
```

Everything runs on [Bun](https://bun.sh): package manager, runtime, bundler and test runner. The
SDK is installed from `../elbert-plugin-sdk` (its `main`, 2.0.0 or later: plugin API 2). Orchard is built from a checkout into runtime packs (needs Go):
`ORCHARD_SRC_DIR=../orchard bash tool/build_runtime.sh`. Load `dist/` in Elbert with
**Settings → Plugins → Developer → Load development folder**. See [CLAUDE.md](CLAUDE.md) for how the plugin is
put together.

## License

MIT
