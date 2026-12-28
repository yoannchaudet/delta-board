# Delta Board - Design Documentation

This document covers the technical design and architecture of Delta Board.

## Architecture

Delta Board uses a unified deployment model where the server serves both the WebSocket API and the client application:

- **Server**: C# ASP.NET Core application that handles WebSocket connections and serves static files
- **Client**: Vanilla HTML/CSS/JavaScript served from the server's `wwwroot` folder
- **Data**: Operation-based event sourcing stored in browser localStorage
- **Sync**: Real-time operation broadcasting across all participants

This approach simplifies deployment (single artifact), eliminates CORS concerns, and reduces infrastructure complexity.

### Folded notes

The board shows every card in **What went well** or **Delta**. At widths of 768 px
or less, the columns stack in reading order. The composer stays above both
categories. Its buttons move below the text field on smaller screens.

The [Folded notes design](STYLE.md) uses CSS for the paper texture and folded
corners. The category illustrations and vote star are inline SVGs. The vote
button exposes its selected state with `aria-pressed` and a filled star. During
review, a static count replaces each button.

When you edit a card, the composer becomes a modal dialog. The client makes
the dimmed controls inert and keeps keyboard focus inside the editor. Saving
or canceling returns focus to the card's **Edit** button, even after a move.
If a participant starts review while you edit, focus moves to **Reviewing**.

### Review readiness

During forming, the client uses `participantCount` and `readyCount` from each
`welcome` and `participantsUpdate` message to update the header and review banner.
Both use the same [readiness threshold](LIFE_CYCLE.md#quorum) from `quorumNeeded`.
Joining or leaving can change whether **Start Review** appears, but only a
participant's confirmation starts review. The **I'm ready** button uses an
empty circle or a checkmark as well as `aria-pressed` to show your state.

## Operation-Based Design

Delta Board broadcasts atomic operations rather than syncing a single authoritative board snapshot.

This reduces merge complexity, but convergence still requires handling unreliable networks. The protocol is designed to tolerate loss, duplication, and out of order delivery.

Key properties:

- Operations are idempotent via a unique `opId`
- Senders do not wait for acknowledgments; operations are eventually consistent
- Card edits use a per card monotonically increasing `rev` so late operations cannot overwrite newer ones
- Vote state converges with an LWW boolean per (cardId, voterId) using a monotonic rev
- Review and Markdown export sort each column by descending vote count, then by ascending card ID. This keeps ties consistent even when clients receive cards in different orders. Forming keeps the local insertion order.

CRDTs may be used as a future implementation detail, but the current design relies on simple idempotency, retries, and per entity revisions.

## Technology Stack

- **Server**: C# / .NET (ASP.NET Core with WebSocket support)
- **Client**: HTML5, CSS3, Vanilla JavaScript (ES6+ modules)
- **Communication**: WebSocket protocol (see [PROTOCOL.md](PROTOCOL.md) for details)
- **Storage**: Browser localStorage API
- **Testing**: xUnit (server), Vitest (client)

### Connection recovery

The header shows static text while the client reconnects or is disconnected.
If the server rejects a duplicate client or a connection to a full board, the
error replaces the board as the main landmark. Focus moves to the error heading.
The **Reconnect** button retains focus while a status region reports progress
or failure. The client keeps the error visible until it receives `welcome`.
It then restores the connection indicator and returns focus to the board or
to the interrupted editor, preserving the pending edit.

### Local Storage Schema

Client state is persisted in localStorage using a versioned schema.
Each board carries a `version` field (currently `1`). Boards loaded without a version are treated as version `1`.
When the schema changes in the future, clients can migrate or reset boards with an unsupported version.

The home page counts only active votes on non-deleted cards, including when a clone
keeps votes. It leaves card and vote tombstones intact for synchronization and uses
all card timestamps, including those of deleted cards, to sort boards by activity.

## URL Format

Boards use human-readable URLs with collision-resistant hashing:

```
<domain>/board/sleepy-penguin-a3f9
```

- **Board route**: `/board/{id}` - serves the SPA for a specific board
- **WebSocket**: `/board/{id}/ws` - real-time collaboration endpoint
- **Fallback**: Any unmatched route returns a server-rendered 404 page
- **Board ID format**: `{adjective}-{noun}-{hash}` (e.g., `cosmic-waffle-x7k2`)
- **Total combinations**: 20 adjectives × 20 nouns × 36⁴ = 671,846,400 unique boards

## Container Deployment

The server is packaged as a multi-stage Docker image (Alpine-based, self-contained single-file publish).

- **Local development**: `dotnet run` reads `launchSettings.json` and binds to `http://localhost:5123`
- **Container**: No Kestrel override in `appsettings.json`, so .NET defaults to port 8080 on all interfaces
- **Port override**: Set `ASPNETCORE_HTTP_PORTS` environment variable to change the listening port

### Release Pipeline

A GitHub Actions workflow (`.github/workflows/release.yml`) publishes container images to GHCR on every GitHub release:

- **Trigger**: `release` → `published` event
- **Auth**: Built-in `GITHUB_TOKEN` (no additional secrets required)
- **Platforms**: `linux/amd64` and `linux/arm64` via QEMU + buildx
- **Tagging**: `docker/metadata-action` strips the `v` prefix from the git tag (e.g. `v1.0.0` → `1.0.0`). The `latest` tag is only applied to non-pre-release versions.

### Azure Container Apps

The [hosted deployment](DEPLOYMENT.md) uses a single active revision with zero to
one replica. `BoardHub` tracks participants in memory. Session affinity pins one
browser, not all participants on a board, so multiple replicas would split boards.
Clients reconnect after a revision change and sync with peers.

Azure terminates TLS and forwards HTTP/1.1 traffic to port `8080` for WebSocket
upgrades. Startup and readiness probes use `/health`. The client sends `ping`
after 10 seconds of inactivity. A smoke test checks the public version, two
participants on the same board, and `pong` after Azure reports readiness.
Presence updates can arrive before `pong` without extending the test timeout.

During [initial setup](AZURE_SETUP.md#new-installation), Bicep creates only the
state backend in `rg-delta-board-foundation`. Korrigan registers the workflow
identity. The `verify` job tests Azure sign-in without deployment grants.
Terraform requires the identity's object ID from the first plan. The `-AppOnly` step creates
`rg-delta-board` and starts the app with a public GHCR image and a system-assigned
identity. The full plan grants that identity read access to the private
repository and lets the workflow deploy and manage images only in the
`delta-board` repository.

Terraform owns the app configuration except the running image. The deployment
workflow builds `linux/amd64` with `VERSION=0.0.0-main.g<commit SHA>` for a
distinct service worker cache per commit. Korrigan publishes the tested image
to Azure Container Registry and selects it by digest. After readiness, Korrigan
promotes the image and protects `current` and `previous` within a five-image
[retention target](DEPLOYMENT.md#manage-image-retention). Pushes to `main` run
cleanup automatically. Manual deployments and rollbacks only preview cleanup.
Neither the workflow identity nor the app's pull identity needs access to
Terraform state.

## Version Display

For hosted builds, CI passes `COMMIT_SHA` and `BUILD_TIME` to Docker. The image
provides these values as `Build:Commit` and `Build:Time`. At startup, `Program.cs`
renders the first seven characters of the SHA as a link to the full commit on
GitHub, followed by the UTC build time (for example, `2026-12-27 22:58 UTC`).
On all screen sizes, a native `<details>` element shows only the copyright
until you expand it. The studio, code, and license links and build details
open above the copyright without moving the disclosure control.

Without a commit, the footer shows the assembly's `InformationalVersion`.
Release images use the Git tag without the `v` prefix as the `VERSION` build
argument. Local builds default to `0.0.0-dev`.

## Progressive Web App (Offline Support)

Delta Board is a PWA that can be installed and used offline. The service worker caches the full app shell (HTML, JS, CSS, images) so boards can be loaded from localStorage even when the server is unreachable.

### Caching Strategy

- **Navigation requests** (HTML pages): The browser revalidates the HTML on each visit. If the network fails, the worker serves the `/` response it cached at install time. Later navigations never replace it with a different deployment or an error page.
- **Static assets** (JS, CSS, images, favicons): The worker checks its own cache first and fetches missing assets from the network.
- **WebSocket connections**: Pass through untouched (service workers cannot intercept WebSocket upgrades).

### Cache Versioning

At startup, `Program.cs` uses the full assembly version for the worker cache
(`deltaboard-v{version}`) and the CSS and JavaScript paths (`/assets/{version}/`)
in both the HTML and the worker. Relative module imports keep the same version
prefix. When an older worker serves a new page, the new paths miss its cache,
so the browser fetches the matching files on the first visit.

The worker bypasses the HTTP cache when it installs the app shell. On activation,
it deletes older Delta Board caches.

The `/sw.js` route is served with `Cache-Control: no-cache` so the browser always revalidates, detecting new versions via byte comparison.

### Offline Behavior

When offline, the app loads entirely from the service worker cache. Boards display from localStorage as usual. The WebSocket connection fails gracefully — the existing reconnect logic retries with exponential backoff, and an "Offline" chip appears in the header on all pages (landing and board). The chip reflects browser connectivity (`navigator.onLine`), not WebSocket state — the connection status indicator handles that separately. When connectivity returns, the chip disappears and the app auto-reconnects.

### Installability

The web app manifest (`manifest.json`) enables installation on supported platforms. It references existing icon assets and uses the brand yellow (`#fed443`) as the theme color.

## Theme Support

Delta Board supports light and dark themes. The theme follows the operating system preference by default (`prefers-color-scheme`) and can be manually overridden via a toggle button in the header. The user's choice (`auto`, `light`, or `dark`) persists in `localStorage` under the key `theme-preference`.

To prevent a flash of the wrong theme on page load, a small inline script in `<head>` reads localStorage and sets the `data-theme` attribute on `<html>` before any CSS is parsed.

All colors are defined as CSS custom properties in `shared.css`. The dark palette is applied via a `[data-theme="dark"]` selector that overrides the `:root` values.

## Limitations by Design

- Maximum 20 concurrent participants per board
- No server-side persistence (privacy feature)
- No authentication system (simplicity feature)
- Boards are ephemeral unless exported (minimalism feature)
