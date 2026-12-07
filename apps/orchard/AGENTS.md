# Agent guide

Orchard is a self-hosted Go server that signs in to an Apple Music subscription and exposes a small
HTTP API (catalog, streaming, downloads, library). [README.md](README.md) is the user-facing guide;
[docs/reference.md](docs/reference.md) is the API and configuration reference;
[CLAUDE.md](CLAUDE.md) is the internals map and the record of *why* the code is shaped as it is. Read
the relevant section of `CLAUDE.md` before changing a package, and update it when you change one.

## Build, test, run

```shell
go build ./...                      # Go 1.26+; pure Go, no cgo, no ffmpeg
go vet ./... && go test ./...       # offline: the tests never reach Apple
export ORCHARD_API_KEY=$(openssl rand -base64 48 | tr -d '=+/')
go run ./cmd/orchard --addr 127.0.0.1:8080 --data-dir ./data
```

Cross-compile with `GOOS`/`GOARCH` and `CGO_ENABLED=0` (linux, darwin, windows all build). The Docker
image (`docker compose build`) is the self-hosting route, not a requirement for development.

Real Apple behaviour (sign-in, streaming, downloads) can only be checked against a live subscription;
the `orchard-live-test` skill under `.claude/skills/` describes how, without replacing a running
setup's API key.

## Layout

```
cmd/orchard        wiring (config → store → wrapper → catalog → API)
cmd/guestbuild     builds the QEMU guest (kernel, base initramfs, data disk)
internal/api       HTTP handlers; never talk to the daemon directly
internal/apple     the sign-in state machine on top of the daemon
internal/wrapper   provisioning, supervision, and how the daemon is hosted (namespaces, proot, QEMU VM)
internal/guest     the VM guest's pieces (cpio writer, init script, base image)
internal/catalog   Apple's catalog and library APIs
internal/stream    decrypting streams; internal/download — jobs, remux (internal/m4a), tagging
internal/store     SQLite (modernc.org/sqlite)
```

## Rules that bite

- **Re-check the Alpine pins with every change** (`Pins` in `internal/guest/base.go`: `linux-virt` and
  `busybox-static`, x86_64 and aarch64). Alpine's stable branch keeps only the newest build of each package,
  so its updates delete pinned files and the next release fails building the VM guest. Compare each pin with
  the version in `https://dl-cdn.alpinelinux.org/alpine/v3.24/main/<arch>/APKINDEX.tar.gz` (not with an HTTP
  status: the CDN serves deleted files from cache for weeks) and bump URL + SHA256 for both architectures in
  the same pull request. The commands are in the repository's root `CLAUDE.md`, "Alpine pins".
- **Never log or persist** the API key, Apple credentials, the Music-Token, or a stream URL carrying
  `?api_key=`. Credentials are only ever passed for one login run, then the daemon restarts without them.
- The daemon's four ports are unauthenticated and must stay on loopback.
- A response shape is a contract with the client (the Elbert Apple Music plugin's
  `apps/plugin/src/orchard/client.ts`, in this repository). Changing one means changing that file too, in the
  same commit.
- Don't reintroduce ffmpeg or any other external program; tagging and remuxing are in-process.
- The daemon launcher must be exec'd as `./wrapper` from its own directory; the guest's CPU model must be
  `Nehalem`. Both look like arbitrary choices and both are load-bearing (see `CLAUDE.md`).
- Don't run broad `pkill`/`pgrep -f` patterns on a machine that also runs a container: its processes
  match.

## Commits and releases

Orchard is `apps/orchard` in the Elbert Apple Music plugin's monorepo; `bun run check` at the root runs
`go vet`, `gofmt` and `go test` here along with the plugin's checks. Commit messages are **Conventional
Commits**: they decide the next *plugin* version, which is also Orchard's. `feat:` → minor, `fix:` → patch, a
`BREAKING CHANGE:` footer → major; `chore:`, `docs:`, `ci:`, `test:` and `refactor:` release nothing. `main` is
the release branch and is changed through pull requests. A release builds Orchard for every platform into the
plugin's runtime packs (see the root `.github/workflows/ci.yml`); Orchard has no release archives of its own. Do
not commit or push unless asked.
