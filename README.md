# Jellyfin Smart Downloads

Offline resumable downloads, Netflix-style rolling TV series **Smart Downloads**, and an integrated offline HTML5 cinema player — directly inside **Jellyfin Web**.

No third-party client app required. No external transcoding sidecars. Works on any standard Jellyfin `10.11+` server.

<p align="center">
  <img src="docs/media/demo.gif" alt="Jellyfin Smart Downloads interactive walkthrough" width="920" />
</p>

## Screenshots

| Series Smart Downloads | Offline Downloads Drawer |
| :---: | :---: |
| ![Series detail page with Smart Downloads bar and episode status badges](docs/media/series-smart-downloads.png) | ![Offline Downloads drawer with circular radial progress gauge, ETA, and Smart Downloads rules](docs/media/downloads-drawer.png) |

| Offline Cinema Player | Jellyfin Dashboard Settings |
| :---: | :---: |
| ![Full-bleed offline HTML5 cinema player with OPFS playback, WebVTT subtitles, and frosted-glass OSD](docs/media/offline-cinema-player.png) | ![Native Jellyfin Dashboard plugin configuration page](docs/media/dashboard-settings.png) |

## Features

- **Resumable Chunked Downloads (OPFS + IndexedDB Fallback):**
  - Streams files in configurable `6 MB` HTTP `Range` chunks directly to disk inside a dedicated Web Worker using Chrome/Edge/Safari **OPFS** (`FileSystemSyncAccessHandle`) over HTTPS — zero RAM bloat even for 10+ GB movies.
  - Automatic **IndexedDB** chunked fallback when accessing Jellyfin over plain HTTP on a LAN.
  - Byte-exact **Pause / Resume**, exponential backoff retries, automatic offline pause & reconnect resume, and smoothed live **ETA** readout with clockwise circular radial progress.
- **Smart Downloads for TV Series:**
  - Per-series rolling rules: **Keep 1 / 2 / 3 episodes ahead**, **Delete after watched**, and **Download new releases**.
  - Automatically cleans up watched local episodes and queues the next unwatched episode when playback finishes or on periodic reconcile.
- **Integrated Offline Cinema Player:**
  - Full-bleed HTML5 player with frosted-glass OSD, custom scrubber with hover timestamp preview, integrated volume & keyboard shortcuts (`Space`, `J`/`L`, `←`/`→`, `↑`/`↓`, `M`, `F`).
  - Downloads and attaches local `.vtt` subtitles automatically.
  - **Automatic Dolby / DTS Browser Compatibility:** For MKV/MP4 files with `EAC3`, `AC3`, `DTS`, or `TrueHD` audio (which Chrome/Edge cannot decode natively), optionally caches a compact stereo **Opus** companion audio track via Jellyfin's native transcoder and plays it frame-synced offline.
  - Syncs playback progress and **Watched** state back to Jellyfin (immediately when online, or queued and flushed upon reconnect).
- **Zero Static File Edits & Theme-Aware:**
  - Self-contained `.NET 9` Jellyfin plugin — serves its own assets from `/SmartDownloads/assets/*` and injects itself into `/web/index.html` at request time.
  - Uses Jellyfin's native Material Icons and CSS custom properties so it blends cleanly into default Jellyfin as well as custom themes like **Abyss**, **ElegantFin**, and **Ultrachromic**.
  - Built-in **English** and **Spanish** (`auto` detection + admin override).

## Installation

### 1. Add the Plugin Repository in Jellyfin
1. Open **Dashboard → Plugins → Repositories → `+`**.
2. Add:
   - **Repository Name:** `Smart Downloads`
   - **Repository URL:** `https://raw.githubusercontent.com/roier/jellyfin-smart-downloads/main/manifest.json`
3. Go to **Catalog → General → Smart Downloads** and click **Install**.
4. Restart Jellyfin and hard-refresh your browser (`Ctrl/Cmd + Shift + R`).

### 2. Optional Server Settings
Open **Dashboard → Plugins → Smart Downloads** to customize:
- Auto-injection toggle
- Default per-browser local quota (`20 GB` default; users can adjust locally between `10 / 20 / 40 / 60 GB`)
- HTTP `Range` chunk size (`6 MB` default)
- Automatic Opus stereo companion audio for Dolby/DTS files (`enabled` by default)
- Interface language (`Auto`, `English`, `Español`)

## Browser Compatibility

| Browser | Storage Engine | MP4 (H.264/AAC) | MKV (H.264 + Dolby/DTS) |
| --- | --- | --- | --- |
| **Chrome / Edge (HTTPS)** | OPFS (persistent, zero RAM) | Full video + audio | Full video + synced Opus audio |
| **Chrome / Edge (HTTP LAN)** | IndexedDB chunks | Full video + audio | Full video + synced Opus audio |
| **Safari (macOS, HTTPS)** | OPFS | Full video + audio | MKV container not supported in `<video>` |
| **Firefox (HTTPS)** | OPFS | Full video + audio | Video + synced Opus audio |

> **Tip:** Install your Jellyfin Web URL as a **PWA** in Chrome/Edge for persistent storage and desktop notifications when downloads finish.

## Building from Source

Requires the **.NET 9 SDK** (or Docker with `mcr.microsoft.com/dotnet/sdk:9.0`):

```bash
dotnet build Jellyfin.Plugin.SmartDownloads/Jellyfin.Plugin.SmartDownloads.csproj -c Release
```

The compiled plugin assembly is output to `Jellyfin.Plugin.SmartDownloads/bin/Release/net9.0/Jellyfin.Plugin.SmartDownloads.dll`.

## License

MIT — see [LICENSE](LICENSE).
