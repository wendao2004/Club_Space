# Club Space（社团空间）

**English** ｜ [简体中文](README_zh.md)

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![CI](https://github.com/wendao2004/Club_Space/actions/workflows/ci.yml/badge.svg)](https://github.com/wendao2004/Club_Space/actions/workflows/ci.yml)
[![Node](https://img.shields.io/badge/node-24-339933?logo=node.js&logoColor=white)](.nvmrc)

<p align="center">
  <img src="docs/assets/overview.svg" alt="Club Space overview: desktop shell + chat / files / 23 tools / ledger / assets / Chinese chess / Dou Dizhu / Werewolf / music room / short dramas / screen casting" width="880">
</p>

**A LAN-only collaboration platform that puts a whole club's office on one NAS.** A desktop-style UI — overlapping windows, taskbar, Start menu, edge snapping — with chat, files, 23 tools, a ledger, asset tracking, Chinese chess / Dou Dizhu / Werewolf / a shared music room / short dramas / LAN screen casting, plus 17 standalone apps ported in. Runs in a single Docker container on an 8 GB NAS; the UI follows Windows conventions.

> A self-hosted alternative where **the data never leaves the building**: no cloud service ever sees the club's ledger, files or chat history.
> Also readable as a worked example of a "desktop-style web app".

**Why it's worth a look**

- **The desktop shell is hand-written**: overlapping windows, taskbar, Start menu, context menus, drag-to-edge snapping, window layout restored after a refresh; narrow screens switch to a separate mobile UI instead of shrinking the desktop.
- **Hidden information actually stays hidden**: Werewolf and Dou Dizhu are redacted per player — other players' hands and roles **do not exist** in the payload you receive. The xiangqi rules engine is validated by perft: 3,290,240 leaf nodes at depth 4, matching published values.
- **Verifiable engineering**: 43 test suites / 5,886 assertions; CI runs typecheck, build, the test suites (`--skip-ui`, skipping the suite that needs a local Chrome) and a container smoke test; every feature states how far it was verified (see [docs/迭代记录.md](docs/迭代记录.md)).
- **Audio and video written from scratch**: the music room keeps the whole site in sync (server-authoritative clock + drift correction); LAN casting uses WebCodecs H.264 + PCM16 audio with zero transcoding on the server, and browsers and Android TV decode the same stream.
- **Three clients**: Web (PWA) / Tauri 2 desktop client / native Android TV client (Kotlin, minSdk 19, no WebView, no system keyboard needed).
- **More than a chat room**: the ledger has an approval workflow and keeps money in integer cents; asset loans check availability inside a transaction; anything that can't work is explicitly marked "not enabled" instead of pretending.

**Status: all five feature areas from the original request are implemented and running** — toolbox (23 tools) · chat · admin controls · ledger · asset management · entertainment (xiangqi / Dou Dizhu / Werewolf), plus the desktop shell and a file system.

<details>
<summary><b>Contents</b></summary>

- [What it does](#what-it-does)
- [Docs](#docs)
- [Quick start (local dev)](#quick-start-local-dev)
- [Desktop client (Tauri 2)](#desktop-client-tauri-2)
- [Deploying to a NAS](#deploying-to-a-nas)
- [Tech stack and key decisions](#tech-stack-and-key-decisions)
- [Known limitations (stated honestly)](#known-limitations-stated-honestly)
- [Repository layout](#repository-layout)
- [What could come next](#what-could-come-next)
- [Contributing & license](#contributing--license)

</details>

---

## What it does

<details>
<summary><b>Full feature list (about 200 bullets, grouped by module)</b></summary>

**Desktop shell**
- Free-form overlapping windows: drag the title bar to move, drag any edge or corner to resize, minimize / maximize / close
- Edge snapping: drag a window to the left or right screen edge and it takes half the screen
- Centered taskbar listing every open app; click to switch, click again to minimize (the Windows convention)
- Start menu: search apps, grouped list, current user at the bottom
- Desktop icons: click to select, double-click to open, context menu, arrow-key navigation
- **Window layout is restored after a page refresh**
- Light / dark theme; 4 preset wallpapers + **pick any image from the file space as wallpaper** (desktop right-click → "Change wallpaper…")
- **System sounds**: boot, open/close window, minimize/maximize, notification, error, delete and sign-out each have a different synthesized sound (generated live with Web Audio, zero audio files); the taskbar speaker adjusts volume (mouse wheel works too) and mutes in one click, sharing one state with Settings → Sound
- Narrow screens switch to a **separate mobile UI** (not a shrunken desktop); landscape phones and tablets (coarse pointer) use the mobile shell too, and rotation keeps state
- **Fully responsive**: every app works on 320px screens, portrait/landscape phones, tablets and desktop windows; sidebars collapse into horizontal tabs, toolbars wrap, tables and long content scroll inside their own box; touch never depends on right-click or hover (every file row has a "More" button, message actions are always visible); code editors, spreadsheets and the whiteboard canvas reflow on narrow screens
- **Cross-platform groundwork**: PWA manifest and iOS full-screen meta, safe areas (notch / home indicator), `100dvh`, 16px inputs so iOS doesn't auto-zoom, Android keyboard `resizes-content`, theme-color follows light/dark, touch-target and coarse-pointer tuning
- **Native client (Tauri 2)**: `client/` ships a Windows installer (NSIS, about 2.4 MB); the launch page offers Tailscale over the internet / LAN / a custom server and remembers the address; the native menu checks for updates, switches server, reloads and quits; supports in-page preview popups and drag-and-drop upload. The client only loads the existing NAS site, so **front-end updates need no reinstall**
- **Client hot updates**: on start the client checks the current server's `/api/client/update` (or via menu "Check for updates…"); if there is a new version it shows an update window, downloads the installer, verifies the minisign signature, installs silently and restarts. The update source is `data/updates/` on the NAS (manifest + installer), so shipping a release needs no image rebuild; works over both Tailscale and LAN (the client embeds the club's root CA public key)
- **Phones**: add to home screen as a PWA today; Tauri 2 Android/iOS entry points and assets are kept in the same directory (building them needs JDK/Android SDK or macOS Xcode)

**Chat**
- One UI for 1:1 and group chats
- **Real-time push over SSE**, messages arrive instantly with no refresh
- Unread counts and badges (taskbar + **red dot on desktop icons**, computed exactly on the server); an incoming message shows a **clickable toast in the bottom-right corner** that jumps straight to that conversation
- Read receipts, typing indicator, online presence
- Edit and recall: **recalled messages are no longer returned by the server**
- Chinese full-text search (SQLite FTS5 trigram — searching "会议纪要" finds "我会带上次的会议纪要过去")
- File messages; after a reconnect, missed messages are fetched incrementally by seq

**Files**
- Shared and personal spaces
- Drag-and-drop upload, grid / list views, breadcrumbs, filtering
- **Chunked upload with resume for large files** (close the page, open it again, pick the same file and it continues from where it stopped)
- **Upload robustness**: 4 MB chunks with per-chunk timeout and backoff retries (up to 4); if the server's offset drifts, the client re-aligns via `/api/uploads/:id` and resumes from that point; re-sending a chunk whose response was lost is idempotent; `complete` retries return the same node id; the server serializes writes per session and repairs surplus or missing tails left by a crash; failed tasks keep "Retry / Remove" buttons; hashing is streamed (no longer reads a 64 MB block into memory)
- **Instant upload** (within one space only — disabled across spaces, otherwise hashes could be used to probe someone else's private files)
- New folder, rename, move, delete, download, context menu
- Image / PDF / text / audio / video preview: **every preview is its own window** (draggable, resizable, maximizable, snaps to edges, exactly like any other window; each file can open its own)

**Toolbox** (23 tools)

| Tool | Status |
|---|---|
| PDF: info / merge / extract page ranges / rotate / **delete pages** / **split per page** / **add page numbers** / **add watermark** | ✅ pure JS (pdf-lib) |
| **Images → PDF** | ✅ pdf-lib + sharp |
| Images: info / convert / resize / compress / **watermark** / **stitch** / **3×3 slice** / **dominant colors** | ✅ sharp (WebP and AVIF cut 90%+ off the size) |
| QR code generation (Chinese text supported) | ✅ pure JS |
| **File hashing / checksums** (MD5 / SHA-1 / SHA-256) | ✅ zero dependencies |
| **Text tools**: JSON formatting, Base64, URL encode/decode, dedupe & sort, word count | ✅ zero dependencies |
| **Random draw / grouping** | ✅ zero dependencies (club roll calls, raffles, team splits) |
| Word / Excel / PPT → PDF | ⏸ needs an on-demand conversion service, see section 9 of the deployment guide |
| Video transcoding / compression | ⏸ reports "no server-side implementation yet" — it doesn't pretend |

> Tools that are disabled **explicitly show "not enabled" and say why** — they don't silently do nothing when clicked.
>
> Two things are genuinely out of reach, stated here so nobody keeps hoping: pdf-lib does not parse PDF text, so "PDF → text / Word" is impossible; and it cannot write encrypted PDFs, so "PDF encryption" is out too.
>
> Also, the container has no CJK fonts installed, so text watermarks and page numbers on PDFs are ASCII-only (use image watermarks for Chinese).
>
> Image tools import sharp **dynamically**: sharp is a native module and some NAS architectures may lack a prebuilt binary. A dynamic import lets it show as "not enabled" instead of taking the whole service down.

**TypeWords (typing-based vocabulary practice)**
- Ported from [zyronon/TypeWords](https://github.com/zyronon/TypeWords) (GPL-3.0, commit `2365041420a50c4dc1c598a46b9527fbc5ee84e7`), replacing the earlier custom typing drill: chase / dictation / self-test / listening modes, spaced-repetition review, article practice, wrong answers / favourites / mastered
- Word lists: TypeWords' native CET-4 (2,607 words) and article data, plus CET-6, postgraduate entrance-exam English, common programmer words and a MySQL INSERT list converted from the original project (5 lists in total)
- LAN offline: third-party analytics, promo popups, external pronunciation (now system TTS) and remote fonts removed; all static assets served same-origin, compatible with the production Caddy CSP
- Per-account isolation and cross-device sync: after login, IndexedDB/localStorage is isolated per Club Space user and progress/settings sync through `/api/typewords/sync` (schema v27); usable locally without logging in

**ESP32 simulator**
- Ported from [mikroverk/esp32sim](https://github.com/mikroverk/esp32sim) (MIT): an in-browser WebAssembly simulator that runs real ESP32-S3 / ESP32 / C3 / C6 / P4 / S31 firmware without hardware
- Ships **23 complete demos** (Linux, Pocket Tank, MicroPython, hello_world, Touch-LCD-4B energy panel, Atech, C6 WiFi/802.15.4, S31 Mosaico, T-Display, …); every required ROM and firmware is bundled and checksum-verified; UI localised to Chinese
- Config-panel dropdowns pick ROM / bootloader / partition table / app / ELF / script from the platform file system (shared or personal) and the built-in firmware library — no local file picker; CSP-compliant (all inline scripts externalised)
- Served as static files under `/esp32sim/` (no server CPU; firmware runs only in the browser); entries on the desktop and in the Start menu

**Collaborative slides (Bento)**
- Ported from [nyblnet/bento](https://github.com/nyblnet/bento) (MIT, v1.4.0, commit `5a06716`): a single-file presentation app — editor, present mode, charts, morph animation, comments and PDF export are all compiled into one HTML file; the file *is* the software
- Served as a static app under `/bento/` (no `/api/bento/*` storage, no server CPU); desktop / Start menu entry "在线协作PPT"
- Live collaboration: end-to-end encrypted (AES-GCM) over the upstream blind relay `wss://sync.bento.page`; local editing and presenting work fully offline
- Saving rewrites the deck itself through the File System Access API (usable in the same-origin iframe) or falls back to downloading a `.bento.html`; `/bento/` is the only path with a relaxed CSP (`script-src 'unsafe-inline'`, `connect-src` `bento.page` / `sync.bento.page`), every other path keeps the strict policy
- Known limit: not wired to the file space / `@node` pass-through yet

**Ohmwork (interactive electronics course)**
- Ported from [linjiejim/ohmwork](https://github.com/linjiejim/ohmwork) (MIT, commit `e0c4e432713b6b37bc264dd6bccaef478af72651`): 5 stages, 14 chapters, 64 lessons (circuits basics → semiconductors/analog → digital/MCU/sensors/motors → RF/schematics/PCB → Arduino Uno, Pico and ESP32 board teardowns), each with draggable simulations and narrated animations, plus 3D boards, 12 calculators, a symbol reference and a glossary
- Served as a static app under `/ohmwork/` (no `/api/ohmwork/*` storage, no server CPU); desktop and Start menu entry "电子电路学堂"; progress stays in the browser's local storage — no account or cross-device sync
- Built for the `/ohmwork/` prefix (`base` + router `basename`); the inline theme script is externalised as `theme-init.js` so the site-wide strict CSP applies; the only relaxation for `/ohmwork/*` is `connect-src https://api.deepseek.com`, letting readers ask the AI tutor with **their own** DeepSeek key (without a key or without internet the tutor is unavailable and everything else still works)
- Upstream changes (`upstream.patch`) and rebuild steps are in `apps/ohmwork/README.md`

**Ledger (club expenses)**
- Income / expense entries and categories (categories can be archived, never deleted — history still references them)
- Reimbursement approval flow: draft → pending → approved / rejected → paid, **no skipping steps**
- **You cannot approve your own submission**
- Splits and debts: who fronted the money, who owes whom, mark as settled
- Statistics count only **approved / paid** entries (drafts and pending stay out — otherwise reports would change whenever someone jots a draft)
- **Amounts are integer cents throughout**; even string parsing never goes through parseFloat
- CSV export (with BOM so Excel doesn't garble it, and cells starting with `=` are escaped against formula injection)

**Werewolf**
- 9 players: 3 werewolves + seer + witch + hunter + 3 villagers
- **Server-authoritative state machine**: night (wolf kill → seer check → witch potion) → reveal → discussion → vote → hunter shot → win check
- **Redacted per player**: other players' roles **do not exist at all** in the payload you receive (not hidden in the front-end — invisible in the console too). Werewolves seeing each other is part of the rules; spectators don't even get their own role
- Legal actions and targets come from the server; the front-end only renders buttons and never re-implements the rules
- Timeouts: one player not acting cannot stall the game (phases advance automatically)
- Roles are assigned with `node:crypto` randomness and **nothing public can derive them**

**Asset management**
- Item registry: name / code / category / quantity / unit price / purchase date / location / condition / notes, with CSV export
- **Loan records**: who borrowed what and when, due date, days overdue, condition on return
- **Available quantity is computed** (total − on loan), never stored — a stored copy would drift
- Loans check availability **inside a transaction**: when two people borrow the last unit at the same moment, the second is rejected explicitly
- Overdue is derived, not stored (it changes every day); you cannot lower a total below what is currently out
- **Retire instead of delete**: a scrapped item keeps its loan history

**Chinese chess (Xiangqi)**
- Complete hand-written rules engine: horse-leg blocking, elephant-eye blocking, the palace, river crossing, cannon screen captures, flying general, stalemate = loss
- Correctness is backed by **perft move counts**: from the start position, depth 1/2/3/4 = 44 / 1920 / 79666 / **3290240**, matching published values exactly
- Game rooms: create / join / spectate, real-time push, move history, resign and abandon = loss
- **Server-authoritative**: the client only submits "I want to move from here to there"; legality is decided on the server
- Board drawn in SVG: river with "楚河汉界", palace diagonals, position marks, selection highlight, legal-move hints, pulsing check glow, auto-flip when playing Black
- **Play the bot**: three levels (easy / normal / hard); sit down and the game starts. The bot is a **hand-written alpha-beta search** (material + piece-square tables, quiescence search, killer moves and history heuristic, iterative deepening with a time budget) with a hard per-move cap so it never bogs the NAS down; easy deliberately blunders so a beginner can win. A second, speed-oriented move generator and rules engine is **differentially tested position by position** against the first — the two implementations are not allowed to diverge
- **Checkmate naming**: a mate announces the pattern — flying general (对面笑), 卧槽马 / 钓鱼马 / 挂角马 horse mates, double-rook mate (双车错), 立马车, 马后炮, 重炮, 沉底车 … when it can't recognise a pattern it says "checkmate" rather than inventing a name
- **Sound**: move, capture, check and mate each have their own synthesized sound (Web Audio, no audio files), with a one-click mute that is remembered

**Dou Dizhu**
- Complete hand-pattern engine: single / pair / triple / triple+single / triple+pair / straight / consecutive pairs / airplane (with singles or pairs) / four+two (singles or pairs) / bomb / rocket
- Rule details are right: straights and consecutive pairs cannot contain a 2, airplanes must be consecutive, the rocket beats everything, bombs only fall to a bigger bomb or the rocket
- **Three-player rooms**: bidding, card play, passing, scoring
- **Hands are redacted per player**: the server strips everyone else's cards before sending; you get "my hand + everyone else's count". This is not hidden in the front-end — it is invisible in DevTools
- Legal-play hints are computed server-side (the front-end never implements pattern logic, so it can't say "legal" while the server says "illegal")
- Optional auto-play
- Feedback: your-turn highlight, play animations, bomb / rocket effects, one-card / two-card warnings, end-of-round animation

> About **Legends of the Three Kingdoms (三国杀)** — mentioned in the original request, not built: its hero skills are essentially a complex rules engine (trigger timing + event bus), roughly the size of xiangqi + Dou Dizhu + Werewolf combined, and the easiest to leave half-finished. Best left for last.

**Music room**
- One room for the whole site: whoever is online hears the same thing. Queue capped at 50 tracks; the server only keeps the current track and its start time
- You can only queue audio you can read; once queued, everyone hears it (leaving the queue revokes playback rights immediately)
- Playback position comes from the server; pause / resume / skip sync for everyone; deleting the file doesn't cut the sound
- **Online library (Bilibili)**: search Bilibili videos and queue them for everyone to hear (upgraded from "solo preview" in round 41). Audio streams through a **server-side proxy** — the browser only ever sees this site's address, external URLs and cookies stay on the server, Range requests work for seeking
- Online tracks are **cached whole on disk** (`data/tmp/online-audio/`, 2 GiB LRU): the first time a track is queued the server copies it in the background; after that, skips, seeks and second listeners hit disk. Measured first-byte time 274 ms (upstream) → **6 ms** (disk hit)
- Sync precision is the same for online and file tracks: one "server-authoritative position + client drift correction" serves both, with no separate clock for streams
- **Online playlists**: search results can be saved to playlists; playlists persist server-side, are visible site-wide and co-edited by members, with create / rename / delete, "play all" in saved order, queue a single track, and removal of dead tracks
- Playlist detail and the playback queue are separate: editing a playlist never interrupts what's playing; online entries snapshot title / uploader / duration
- Player UI rebuilt after mainstream music apps: left nav with playlists, a now-playing hero card, a persistent bottom bar (play/pause, skip, draggable progress, global volume); library, queue and playlist detail are separate pages
- When the online library is unreachable it **degrades to a plain-language message** (tracks already queued keep playing from the disk cache); file-based listening is unaffected
- **TV**: a dedicated big-screen web entry `/tv/` (D-pad focus navigation, online search, queue) plus a **native Android TV client** (`tv-android/`, no WebView, music room + short dramas + cast viewing; see `tv-android/README.md`)

**Short dramas**
- Hongguo short dramas: **feed / search / detail with episode picker / playback**. Ported from the Windows "short-drama player" (`guo-v1.2.36-windows-amd64`, a Wails app) into the site: instead of installing HEVC extensions or running local ffmpeg on every machine, decoding and transcoding now live on the server
- The upstream API is reached through a server-side anonymous SDK (`openhongguo`, device profile in `data/drama/anonymous.json`); the browser only sees same-origin endpoints
- Playback models are cached in memory for 3 minutes (anonymous device quota is thin; the same episode isn't resolved twice)
- Upstream episodes are **cenc-aes-ctr encrypted + H.265 (bytevc1)**: server-side ffmpeg **decrypts and transcodes on demand to H.264/AAC faststart MP4**, cached to `data/tmp/drama/<episode>-<quality>.mp4` (default cap 1.5 GiB, evicted by mtime; 2 threads, one transcode at a time); the page polls `/api/drama/episodes/:id/playback` and shows "transcoding", then hands the same-origin stream URL to `<video>`
- Qualities 360p / 480p / 540p / 720p / 1080p, default 480p (about 3–10 s per episode); clicking the same episode again reads from disk instantly
- Covers: upstream serves signed HEIC, so the server requests the unsigned JPEG variant and memory-caches it (`/api/drama/cover?p=...`, slug whitelist against SSRF)
- When upstream is unavailable the list endpoint still returns 200 with `degraded:true` and a fixed message; without a full ffmpeg the server says "needs a full ffmpeg with libx264"
- **Parallel range download of sources**: encrypted sources are fetched with 3–6 concurrent Range requests before feeding ffmpeg (the upstream CDN throttles per connection, per the measurements in `zfdang/hongguo-open-player`); the primary URL falls back to `backup_url`
- **Cooldown**: after a rate limit or anonymous-device restriction from upstream, upstream isn't touched for 60 s (already-cached episodes still play)
- **Watch progress to the second**: the episode and second are remembered locally (writes throttled to every 5 s); reopening resumes and shows where it starts (compatible with older "recently watched" data)
- **Parity with the reference project**: recent searches (10 kept), full season switching, auto-play the next episode with background prefetch, player shortcuts (Space/K pause, ←→ 5 s, ↑↓ episodes, F fullscreen, M mute)
- **Request ordering guard**: feed (about 5 s cold start), search and retries share a sequence number so an older response can't overwrite a newer list (no more "title says search results, list shows the feed")
- **Browser smoke test**: `node scripts/drama-ui-test.mjs [screenshot dir]` (headless Chrome, local server + test account `dramaui`): login → double-click "短剧" on the desktop → feed → search "老板" → detail → episode 1 → player, screenshotting throughout and asserting zero console errors; without local ffmpeg it asserts the player degrades honestly with `FFMPEG_MISSING`
- **Transcoding tuned for a slow NAS** (test machine: Amlogic S922X 6-core ARMv8, container limited to 3 cores / 512 MiB): 480p `veryfast/crf26/2 threads` takes about **16 s** per 55-second episode, output about 1.8 MiB, peak transcode memory about 208 MiB; comparison: with only 1.5 cores the same settings take 37 s (**CPU quota is the main bottleneck** — raising the quota beats changing presets); `-threads 2` already saturates 3 cores while 4 threads slow it to 20 s; `ultrafast` takes 11 s but produces 5.7 MiB (3× the size), hence not the default
- **Progress and prewarming**: `ffmpeg -progress` is parsed into a 0–100 progress bar; opening the detail page prewarms the most likely episode after 1.2 s; prewarm requests (`?warm=1`) are low priority — a real playback request immediately cancels or removes a prewarm job and takes the single transcode slot
- Tunables: `WL_FFMPEG_PATH`, `WL_DRAMA_CACHE_BYTES`, `WL_DRAMA_TRANSCODE_CONCURRENCY`, `WL_DRAMA_DEVICE_FILE`, `WL_DRAMA_X264_PRESET` (default `veryfast`), `WL_DRAMA_X264_CRF` (default `26`), `WL_DRAMA_THREADS` (default `2`); the container CPU quota is documented at `WL_APP_CPUS` in `deploy/.env.example`

**LAN screen casting (video + audio)**
- Desktop "投屏" app: `getDisplayMedia` captures the screen → `MediaStreamTrackProcessor` pulls frames → WebCodecs `VideoEncoder` encodes H.264 (Annex-B, `realtime`, no B-frames, 2 s keyframes; about 3.5 Mbps at 720p30, bitrate scaled with resolution and fps), falling back to JPEG when unsupported; quality 1080p / 720p / 480p, frame rate 10–60 fps, default 720p30; the UI shows codec, fps, bitrate and dropped frames
- Audio shares one WebSocket with video: uncompressed PCM16 48 kHz stereo (`AudioWorklet`, one 20 ms block per message, 1.5 Mbps); the first byte of a binary frame is `0x01` audio / `0x02` H.264 / `0xFF` JPEG; browsers play it with `VideoDecoder` + WebAudio (about 80 ms buffer) and a mute button in the header
- The server only forwards — no decoding, no transcoding (`server/src/screen-cast.ts`): it validates headers and size, rate-limits, drops frames under backpressure for slow viewers, caches the latest GOP (≤8 MB) so new viewers and TVs start instantly; caps: 4 concurrent casts, 24 viewers each, 2 MB per frame; cast state lives in memory only
- Android TV client: "投屏" in the top bar, list refreshes every 3 s; `/h264` and `/audio` long streams, MediaCodec hardware decode into a TextureView (works around black screens on old YunOS boxes where SurfaceView punching fails), AudioTrack playback; auto-reconnect, back button steps back one level; MJPEG (`/stream`) and snapshot (`/frame`) endpoints exist too
- Permissions: every entry point requires login; the WebSocket checks the same-origin Origin header (cross-site gets 4403); the initiator or an admin can stop a cast; one cast per user at a time
- The reverse-control channel is reserved by protocol (pointer / button / wheel / key, normalised 0..1 coordinates, whitelist-clipped), off by default and not exposed in the UI

> Why this stack: WebRTC needs an SFU and old TVs have neither WebView nor WebRTC; following scrcpy's H.264 + raw PCM idea we ended up with WebCodecs H.264 + a WebSocket relay + PCM16 audio — zero transcoding on the server, decodable by both browsers and Android TV; JPEG/MJPEG exists only as a compatibility fallback.

**Admin & security**
- Invite-only registration, roles (creator / admin / member)
- **Hash-chained audit log** plus database triggers that block edits, whole-chain verification in one click
- scrypt password hashing, httpOnly cookie sessions, failed-login auditing
- **Any file type can be uploaded** (no type whitelist); the real type is sniffed from the content, **never from the extension** — previews inline only bitmaps / PDF / text / audio / video, while SVG and unknown content always download, preventing same-origin XSS
- **No per-file upload size limit**; the only limit is free disk (at least 2 GB must remain after the write, otherwise it refuses and tells you how much is missing) — that's self-preservation, not a quota
- **Admin two-factor auth (TOTP)**: hand-written, passes all 6 RFC 6238 standard test vectors
- **Controlled ops**: fixed whitelisted actions (start / stop a given service, install an extension from a template), **no arbitrary shell**; parameters come only from whitelists and commands never pass through a shell; off by default

</details>

---

## Docs

> Documentation beyond this README is currently **Chinese-only** — machine translation works fine for most of it.

| I want to know | Read |
|---|---|
| Which features exist | "What it does" above |
| Deploying from scratch to my own machine | [docs/部署指南.md](docs/部署指南.md) |
| A real deployment log (including the pits) | [docs/部署记录.md](docs/部署记录.md) |
| What changed each round and how far it was verified | [docs/迭代记录.md](docs/迭代记录.md) |
| Why it is designed this way and which pitfalls were sidestepped | [docs/开发纪实.md](docs/开发纪实.md), "Tech stack and key decisions" below |
| The original request | [docs/需求.md](docs/需求.md) |
| Full docs index | [docs/README.md](docs/README.md) |

---

## Quick start (local dev)

No Docker needed locally:

```bash
pnpm install
pnpm dev          # backend :3000 + frontend :5173
```

Open `http://127.0.0.1:5173` — the first run shows "create administrator".

> `pnpm install` uses `registry.npmmirror.com` (see `.npmrc`). If your network can reach the official npm registry directly, change it.

Running tests:

```bash
pnpm test                 # everything (about 3-5 minutes, including the real-browser suite)
pnpm test:fast            # skips ui-smoke-test, which needs a browser
node scripts/run-all-tests.mjs --only chat-test,games-test
```

To run a single suite: `node scripts/run-all-tests.mjs --only chat-test` (starts its own server and cleans up afterwards); calling `node scripts/xxx-test.mjs` directly expects a backend already listening on port 3000.

Full run: **43 suites / 5,886 assertions**:

| Suite | Cases | What it verifies |
|---|---|---|
| `xiangqi-test` | 69 | Rules engine; **perft depth 1/2/3/4 = 44 / 1920 / 79666 / 3290240** matches exactly |
| `xiangqi-ai-test` | 36 | The bot: **differential comparison against the rules engine on 903 random positions**, strength, time budget, self-play |
| `xiangqi-mate-test` | 11 | Nine mate patterns: **first confirm it really is mate, then assert the name** |
| `games-test` | 84 | Xiangqi rooms: 80 plies step-by-step against the engine, bot games, threefold repetition, per-player push |
| `xiangqi-bot-test` | 12 | Bot games: search runs in a Worker, **`/api/health` p99 stays clean during a search**; stuck-search self-healing |
| `game-isolation-test` | 31 | Three games sharing one `game_rooms` table (the `board` column means different things) |
| `doudizhu-test` | 109 | Positive and negative cases for every pattern, comparison rules, 400 auto-played hands |
| `doudizhu-room-test` | 58 | **Hand hiding**, bidding, play validation, a full auto-played game |
| `doudizhu-ux-test` | 26 | Animation-driving "this play" flags and end-of-round copy mapping |
| `werewolf-test` | 274 | Role randomness, hidden information, timeout fallbacks, room dissolves when the host leaves |
| `werewolf-route-test` | 59 | 9 real accounts over HTTP, checking each view for leaks |
| `draw-test` | 85 | Draw-and-guess engine: scoring / hint formulas, phase machine, **per-view redaction** (leak the word and the game is dead), word-pick randomness |
| `draw-room-test` | 103 | Draw-and-guess over HTTP: stroke write validation, guess scoring, SSE sync and payload shape, round rotation clears the canvas, **match archive**, round cap; timestamps edited directly in the DB to fast-forward timeouts |
| `board-test` | 31 | Message board: who can post / mark resolved / delete (permission edges are this module's lifeline), type filters, recall semantics |
| `poll-test` | 39 | Polls: one vote per person and change semantics (full replace), closed vs expired as two final states, who can close / delete, named result aggregation |
| `music-room-test` | 93 | Music room: queue rights (only audio you can read), skip state machine (token blocks stale reports), deleting a file doesn't cut the sound |
| `music-playlist-test` | 73 | Playlists: persistence and dedupe, co-editing permission edges, rename / delete only by creator or admin, play-all in order skipping dead files, editing a playlist doesn't touch the live queue |
| `music-online-test` | 186 | Bilibili online library: search (strips `<em>`, converts `"4:30"` to ms), **SSRF allowlist** (12 hostile ids all 400), server-side proxying (200/206 + content-range), two consecutive Range requests hit upstream once, **still searches when the front page hands out zero cookies**, offline degradation |
| `drama-test` | 114 | Short dramas: cover slug allowlist / quality picker / Range parsing / cache eviction / source URL allowlist / parallel range download (byte-identical + whole-body fallback when Range is ignored) / cooldown; transcode `progress` field range and ready=100; `warm` parameter; 401/400/409/404 and the degraded list shape; with network + server ffmpeg, runs search → detail → parallel download → transcode poll → 206 fetch (`ftyp` check) → 416; without ffmpeg it checks for the honest `FFMPEG_MISSING` |
| `typing-test` | 5669 | Typing practice: every word in the dictionary (1,280 words: no duplicates, letters only, has a gloss, has phonetics), progress upsert, wrong-answer accumulation and clearing, data isolation |
| `whiteboard-test` | 21 | Whiteboard: everyone reads / only the author writes, scene JSON shape validation (missing elements / not JSON / over 2 MB all rejected) |
| `screen-cast-test` | 106 | LAN casting: auth (401/4401) and cross-site Origin 4403, list and SSE, WS frame receive and cache, illegal frame dropped, `/frame`, MJPEG framing, audio packet relay and `/audio` long stream, H.264 validation / relay / GOP replay and `/h264` long stream (MJPEG returns 409 in H.264 mode), control channel gating and clipping, stop-cast permission, one cast per user 4409, frames over 2 MB close with 1009 |
| `records-test` | 40 | Table storage: 401 when logged out, path traversal (encoded `../`, backslash, absolute path, null byte), two users can't see each other, idempotent folder delete |
| `documents-test` | 46 | Document storage: missing folder vs empty folder must be distinguishable, name collisions rename automatically instead of overwriting, rename never overwrites, subdirectories listed, output never references external sites |
| `ported-apps-test` | 198 | Fourteen ported apps smoke test + **`@node` pass-through**: pages fetch, no external dependencies, storage round trips, `data-app` matches the path; real files in the file space can be read and edited in place by apps (the file manager sees the new content immediately), other users get 403, path traversal 400, deleting inside an app cascades to the file space; kv **colon keys** (`contact:<uuid>`) read / write, full listing, no null residue, idempotent delete, invalid key 400; the twelve localised apps each ship their dictionary file built into the output |
| `file-range-test` | 42 | HTTP Range: 206/416/suffix ranges/**byte-for-byte comparison** (what you get seeking is exactly that slice), multi-range and syntax errors fall back to the whole file, download resume, Range doesn't loosen auth |
| `totp-test` | 36 | All **6 standard vectors from RFC 6238 Appendix B** match |
| `totp-ratelimit-test` | 13 | 2FA login throttling bucketed by IP and by account; buckets don't pollute each other |
| `admin-test` | 88 | Ops-control permission gates and parameter whitelists |
| `ops-runner-test` | 43 | The runner's independent whitelist validation |
| `admin-e2e-test` | 71 | 2FA bind / confirm / disable, secrets never leak |
| `e2e-test` | 64 | Chunked upload resume, instant upload, **any file type upload (content decides type)**, cross-space isolation, path traversal |
| `upload-limit-test` | 11 | Disk headroom guard (refuses and reports the shortfall) |
| `upload-resilience-test` | 42 | Upload stability: truncating a crashed tail / rolling back a lagging offset / idempotent retry of the same chunk (different bytes still 409) / concurrent writes to one chunk / `complete` replay returns the same nodeId |
| `client-update-test` | 16 | Desktop client update feed: manifest 204/200 and absolute download URL, no login needed, byte-identical download, `no-store`, path traversal and files outside the manifest 404 |
| `bento-test` | 16 | Collaborative slides (Bento Slides) static app: `/bento` redirect and `/bento/` served, single-file artifact complete (~866 KB: `#bento-doc` data block, embedded lzma-b91 runtime, licence notice), no external script/style/img tags, no inline event attributes, inline bootstrap script present, no stray `/api/bento/*`; Caddyfile gives `/bento/` its own CSP exception while the default policy stays strict |
| `esp32sim-test` | 60 | ESP32 simulator static app: no external dependencies in pages or scripts, CSP compliance (no inline scripts or handlers), WASM hash and magic, xterm / ROMs / all 23 demo firmware reachable, built-in catalog complete, dropdowns contain no local file input, no stray `/api/esp32sim/*` |
| `esp32sim-browser-test` | 17 | Real Chrome: opens from the desktop, 23 demos ready; WASM hello prints `Hello world!`; dropdown reads a test file from the platform file space and lists built-in firmware, manually picking hello firmware also boots, no page errors |
| `typewords-test` | 87 | TypeWords: sync endpoint auth / validation / user isolation; static SPA reachable, no inline scripts or importmap (CSP-safe), deep-route fallback, missing assets 404; 5 word lists length and structure, audio and libraries same-origin, analytics scripts removed |
| `typewords-browser-test` | 13 | Real Chrome: Chinese UI and word lists visible, no external requests or errors; IndexedDB named per user; pick CET-4 and practice enters `/practice-words/1`; dict state syncs to the server; clearing local storage restores progress from the server |
| `ohmwork-test` | 65 | Ohmwork static app: `/ohmwork` redirect, home and deep lesson pages (zh/en, tools / circuits / symbols / glossary) reachable, every asset under `/ohmwork/`, no external scripts/styles, no inline scripts or event attributes, unknown deep paths fall back to the SPA, missing assets 404, lesson sources (for the tutor) readable, no stray `/api/ohmwork/*`; the Caddyfile exception for `/ohmwork/*` only allows `api.deepseek.com` and keeps `script-src` as strict as the default |
| `ohmwork-browser-test` | 17 | Real Chrome: home catalogue and prefixed internal links, in-SPA navigation (chapter → lesson; address bar and title follow the basename), deep link opens "Ohm's law", English route has `lang=en`, unknown lesson shows the 404 page, external theme script applies dark mode before first paint when `appearance=dark`; no external requests or page errors throughout |
| `ratelimit-test` | 12 | Rate limits that really hit the threshold |
| `image-tools-test` | 37 | Image convert / resize / compress, including "transparent to JPEG must not turn black" |
| `tools-extra-test` | 67 | Extended toolbox: PDF, text, random draws |
| `csv-parser-test` | 33 | CSV/TSV parsing: newlines inside quotes, escaped quotes, delimiter auto-detection |
| `office-edit-test` | 26 | Word / Excel online editing: save, permissions, concurrent writes, dedupe reference counting |
| `convert-test` | 32 | The interface contract with Gotenberg (verified against a fake service, no real install needed) |
| `chat-test` | 111 | SSE push, Chinese full-text search, recall leaves no body, add/leave group, quote snapshots, @-mention unread |
| `realtime-test` | 34 | Presence: **the connection table is the source of truth** (still online after erasing all DB traces), disconnect turns grey immediately |
| `ledger-test` | 201 | Amount precision, state machine forbids skipping, split totals, CSV injection guard, event summaries reconciled entry by entry |
| `assets-test` | 93 | Availability computed not stored, over-lending blocked in a transaction, overdue derived, retiring keeps history |
| `user-admin-test` | 82 | Admins editing members, safe red-line rejection paths, loan record void and restore |
| `health-test` | 25 | Health check: write probe, disk headroom, **incremental audit chain**, audit table **really** can't be edited or deleted |
| `health-degraded-test` | 6 | Must return 503 when disk is critical (threshold set to 1 PiB so the assertion doesn't depend on the machine) |
| `cert-health-test` | 12 | Certificate days-left in the health check; near expiry degrades without 503; a new certificate takes effect immediately by mtime |
| `db-migrate-test` | 21 | **4 real child processes migrating one empty database at once**: migrates once, no `duplicate column` |
| `video-seek-test` | 12 | **In a real browser: record a video → upload → play → drag the seek bar**: `seeked` lands where asked, the picture is ready, the network layer really sees a 206 |
| `ui-smoke-test` | 551 | **In real Chrome: open a window, send a message, record an expense, make a xiangqi move, play a full game against the bot, register an item, quote and @, draw a stroke and see it arrive on the other side**; new tables and documents go through the ported apps' iframes (`@node` pass-through, `#/edit/` route, structured docx not reverted to read-only); also counts `AudioContext` sources to confirm windows and previews really make sound and mute really silences them; fake `Notification` verifies background alerts; **overflow regression for every app at 390 / 320 / 844×390 / 768 viewports, plus inside iframes** |
| `open-file-test` | 35 | **File → built-in app, the whole chain (real Chrome)**: double-clicking .docx/.pptx opens the matching ported app iframe (`/documents/?`, `/presentation/?`, with an `@node` pass-through path; the app enters `#/edit/`); the default context-menu entry names the app, "Open with" lists every app and greys out the incompatible ones; dragging a file **into** an app window opens it in place, and dragging one that can't open says so instead of pretending |

`ui-smoke-test` drives the system Chrome/Edge over the DevTools protocol and verifies the UI **actually rendered** (not just that the build succeeded) and **actually works**; after every action it re-checks the backend through the API to confirm the state was persisted rather than optimistically updated in the front-end. (It needs a real Chrome, so it is skipped in CI; every other suite runs there.)

Tests that depend on `data/` need a clean database (the first run bootstraps the administrator), which `run-all-tests.mjs` handles: it restarts the server and clears `data/` before each end-to-end test.

Enabling perft depth 4 (slower, about 30 seconds):

```bash
XIANGQI_PERFT4=1 node scripts/xiangqi-test.mjs
```

---

## Desktop client (Tauri 2)

`client/` is a standalone Tauri 2 shell project (deliberately outside the pnpm workspace so it can't disturb the server's Docker build).

```bash
cd client
npm install --registry=https://registry.npmmirror.com
npx tauri build
```

- Installer: `client/src-tauri/target/release/bundle/nsis/社团空间_0.1.0_x64-setup.exe`
- Portable executable: `client/src-tauri/target/release/club-space-client.exe`
- Server address is stored in `%APPDATA%\cn.clubspace.client\server-url.txt`; menu "社团空间 → Switch server…" (`Ctrl+Shift+S`), "Check for updates…" (`Ctrl+Shift+U`)
- Releasing a hot update: `npx tauri build` (with the signing key) then `node scripts/publish-update.mjs`, uploading to `data/updates/` on the NAS; clients fetch the manifest through `/api/client/update` and verify the signature
- The internet entry point requires the device to be logged into the same Tailscale account; the LAN entry point requires the club root certificate to be installed
- Details and mobile build commands are in [`client/README.md`](client/README.md)

## Deploying to a NAS

See [docs/部署指南.md](docs/部署指南.md). In short:

```bash
cd deploy
# 1) Generate the internal CA and certificates (with IP SANs).
#    ⚠️ Replace the IP with your NAS address; keep ports in sync with the .env below
cd ca && WL_HOST_IP=192.168.1.100 WL_HTTPS_PORT=9443 WL_ONBOARD_PORT=8080 ./gen-certs.sh && cd ..
# 2) Configure. At minimum set WL_SESSION_SECRET, and fill in ports and the onboarding URL per section 3
cp .env.example .env && ${EDITOR:-vi} .env
# 3) The data directory must be owned by uid 10001 inside the container, or it starts but can't write
sudo mkdir -p /vol1/docker/wl-club/data && sudo chown -R 10001:10001 /vol1/docker/wl-club/data
# 4) Start
docker compose up -d --build
```

Then help members install the root certificate — see [docs/证书分发.md](docs/证书分发.md).

---

## Tech stack and key decisions

| Layer | Choice | Why |
|---|---|---|
| Front-end | Vue 3.5 + TypeScript + Vite + Pinia | All MIT, current mainline versions (verified by measurement) |
| Window management | **Hand-written** | Evaluated winbox (unmaintained since 2023), golden-layout (2022), OS.js (heavy lock-in) — none do "free overlapping windows + taskbar + edge snapping"; skin libraries (98.css etc.) are looks only |
| Board | **Hand-written SVG** | Same: gets the river, palace and position marks right, and stays fully under control |
| Xiangqi rules | **Hand-written + perft** | Upstream library versions couldn't be verified (no official GitHub/npm access from the build machine), and rules correctness must not rest on an unverifiable dependency |
| Back-end | Node.js 24 (container and local, see `.nvmrc`) + Fastify 5 | Runs `.ts` directly via Node's native type stripping — no build step |
| Database | **`node:sqlite`** (built-in, WAL) | Saves a 250–400 MB Postgres container; runs natively without Docker |
| Password hashing | `node:crypto` scrypt | Avoids argon2's native build dependency |
| Sessions | httpOnly cookie + server-side session table | Instantly revocable; a JWT in localStorage can't be |
| Real-time | **SSE, not WebSocket** | Zero dependencies, EventSource reconnects by itself, sidesteps the proxy `Upgrade` class of bugs (see below) |
| LAN casting | WebCodecs H.264 + WebSocket relay + PCM16 | Zero server transcoding; browsers' `VideoDecoder` and TV `MediaCodec` decode one stream; WebRTC needs an SFU and old TVs have no WebView/WebRTC |
| Chinese search | SQLite **FTS5 trigram** | unicode61 treats a whole Chinese run as one token (unsearchable); trigram gives substring matching with no extra container |
| Money | **Integer cents** | Floats are a disaster in bookkeeping: after a few dozen entries the balance won't match and users conclude "the software can't add" |
| PDF | **pdf-lib (MIT)** | Due diligence found PyMuPDF is AGPL-3.0/commercial dual-licensed, which would taint closed-source distribution |
| Time-based codes | **Hand-written TOTP** | A few dozen lines, and RFC 6238 publishes test vectors you can check one by one |
| Storage | Content addressing (SHA-256) + refcounts | Free dedupe and instant upload; immutable blobs mean backups can't tear |
| Reverse proxy | Caddy 2 | Single binary, tens of MB of RAM, streams request bodies without buffering |

### Deliberate non-goals

- **No Postgres / Redis / message queue**: at one process and 10–100 users they buy nothing, but permanently eat several hundred MB — and a NAS leaves only 2–4 GB for app containers.
- **No subdomains**: home routers don't resolve `*.nas.lan`, so subdomain schemes don't work in the real network. Collapsing to one origin + path routing also gives same-origin (no CORS), one certificate, and a Service Worker scoped at the root.
- **Heavy tools are never resident**: one LibreOffice instance is 1–2 GB and ffmpeg saturates the CPU; resident, they guarantee OOM and take the NAS storage service down with them. They start on demand and stop when done.
- **No arbitrary command terminal in the web UI**: the original request asked for "admin with full Docker control", but anyone who can drive Docker can get host root (start a privileged container mounting the host root). So the implementation is a set of **enumerated fixed operations** + parameter whitelists + TOTP. Blacklisting dangerous commands after allowing free text can always be bypassed (`find / -exec sh -c`, `docker run -v /:/host`); only enumeration is provably safe.
- **No open registration**: open registration on a LAN platform hands the entrance to anyone who can join the WiFi. The first run bootstraps an administrator; after that, every account needs an invite code.

---

## Known limitations (stated honestly)

These are design trade-offs or platform constraints, not bugs waiting to be fixed:

1. **Browsers can't intercept the Win key or Alt+Tab** — so "identical to Windows" can't be 100% true at the key level. In-platform shortcuts use `Ctrl+Alt+*` (see the "About" app).
2. **No public internet ⇒ no Web Push** — it needs FCM/Mozilla endpoints on the public internet. Notifications only show while the page is open. Close the tab and they don't arrive; no sugar-coating.
3. **"Online video editing" is server-side** (trim, compress, remux), not a multi-track preview in the browser — the NAS's CPU and memory can't sustain the latter.
4. **Format conversion depends on a separately deployed conversion service**, off by default (memory reasons).
5. **Devices without the root certificate get reduced functionality** — see the certificate guide.
6. **Auditing is "detectably immutable", not "root-proof"** — on one NAS anything can be changed by root. What it does give is hash chain + triggers + external anchor of the chain head, so tampering is detectable after the fact.
7. **Off-site backup copies depend on a human** swapping an external disk. No automation replaces physically carrying a disk somewhere else. **Current state (confirmed 2026-10-26)**: `WL_BACKUP_TARGET` on this NAS is still unset; every upgrade is "stop the service, copy `app.sqlite` (about 3 MB) by hand + `WL_SKIP_BACKUP=1` to skip the backup gate" — **without the 15 GB of blobs and with no off-site copy at all**. Only the database can be restored; if the file store is damaged there is no rollback. This is an explicitly accepted risk, not a bug waiting to be fixed.
8. **Board-game room state is pushed per viewer, never broadcast**. The xiangqi board itself is public information, but `mySide`/`myTurn` in the room view **differ per player** — broadcast one copy and the opponent receives the mover's view (`myTurn` always false, nothing can be clicked). This was learned the hard way; every game now uses `pushTo` per player, and Dou Dizhu and Werewolf depend on it (hidden information). See `pushXiangqiRoom` / `pushDoudizhuRoom` / `pushWerewolfRoom`.
9. **Still missing Legends of the Three Kingdoms**. Xiangqi, Dou Dizhu and Werewolf are done. 三国杀 (6–10 weeks; hero skills are essentially a complex rules engine and the easiest to abandon) is not — it's roughly as much work as the other three combined.
10. **Admin ops controls must be enabled explicitly at deploy time** (env vars + a TOTP secret) and are off by default. There is no Docker on the dev machine, so **this path can only be truly verified on the NAS** — permissions, whitelists, command construction and auditing are covered with an injectable runner, but "the docker commands really execute" is unverified.
11. **Whether the online music library works is not up to this code** — it depends on the machine having outbound internet and on Bilibili's undocumented endpoints and UA policy. One real silent failure has been observed: after upstream dropped a UA version, the front page still returned 200 but issued **not a single cookie**, degrading the whole chain to "can't connect". So its status is "if it connects, that's one more source; if not, listening still works", not a promise. Self-check: `node scripts/music-online-probe.mjs` (exit 0 = usable right now). See [round 40 in the iteration log](docs/迭代记录.md). Since round 41, queued online tracks **use local disk** for a whole-track cache (2 GiB cap, least-recently-used eviction; since round 42 wired into the site-wide disk headroom guard, falling back to a direct proxy when low and reclaiming `.part` files left by interrupted downloads), and playback never fails for lack of disk. Copyright stance: this project is for internal use; per the user's explicit instruction there is no source filtering (this must be re-evaluated before serving anyone outside).
12. **Whether short dramas work depends on upstream and ffmpeg** — it needs outbound internet, the current state of Hongguo's undocumented API and anonymous-device quota, plus a full ffmpeg with libx264/aac on the server (the image runs `apk add ffmpeg`). Transcoding is CPU-heavy (2 threads, one job at a time), so several people picking different episodes queue up for a few seconds. Like the online library, it's "one more source if it connects"; content copyright belongs to the rights holders, internal use only, and this must be re-evaluated before serving anyone outside.
13. **Cast quality and latency depend on the sender and the LAN** — H.264 streams run about 2–6 Mbps (720p30 / 1080p30) plus 1.5 Mbps PCM audio; encoding depends on the sender's browser (desktop Chrome/Edge support WebCodecs, otherwise it falls back to JPEG); old TVs should use 720p (TextureView composites on the GPU). Screen capture and system audio need an HTTPS secure context, and the share dialog must have "share system audio / tab audio" ticked; `getDisplayMedia` inside WebView2 is subject to runtime policy — if refused, cast from Chrome / Edge. Reverse control exists only as a server-side protocol channel and is not exposed in the UI.

---

## Repository layout

```
Club_Space/
├── server/                 # backend (Node 24 + Fastify, runs .ts directly)
│   └── src/
│       ├── index.ts        # HTTP entry: middleware, timers, static assets, and routes not yet moved out
│       ├── routes/         # route modules already extracted from index.ts (auth-guard / board / draw / app-storage)
│       │                   #   app-storage.ts is the file interface shared by ported apps (tables, documents)
│       ├── board.ts        # message board data layer
│       ├── db.ts           # node:sqlite + schema migrations (v1 files v2 chat v3 ledger v4 games v5 2FA)
│       ├── auth.ts         # scrypt / sessions / invite codes / RBAC
│       ├── files.ts        # file tree / content addressing / chunked upload
│       ├── mime.ts         # file-header sniffing (content decides type; any format accepted)
│       ├── tools.ts        # tool registry + task queue
│       ├── audit.ts        # hash-chained audit log
│       ├── chat.ts         # chat data layer
│       ├── realtime.ts     # SSE push hub
│       ├── screen-cast.ts  # LAN cast relay (WebSocket frames/audio + /h264, /audio long streams)
│       ├── ledger.ts       # ledger (integer cents, state machine, splits, CSV)
│       ├── assets.ts       # asset management (computed availability, transactional over-lending guard)
│       ├── games/
│       │   ├── xiangqi.ts       # xiangqi rules engine (perft verified)
│       │   ├── rooms.ts         # xiangqi rooms (server-authoritative)
│       │   ├── xiangqi-ai.ts    # xiangqi bot (fast board + alpha-beta search)
│       │   ├── xiangqi-mates.ts # checkmate pattern recognition
│       │   ├── doudizhu.ts      # Dou Dizhu hand-pattern engine
│       │   ├── doudizhu-rooms.ts# Dou Dizhu rooms (hands redacted per player)
│       │   ├── werewolf.ts      # Werewolf rules engine (roles / phases / win check)
│       │   └── werewolf-rooms.ts# Werewolf rooms (roles redacted per player + timeout fallback)
│       ├── admin/
│       │   ├── totp.ts     # TOTP (RFC 6238) + secret encryption
│       │   └── docker.ts   # controlled ops (whitelist, no shell)
│       └── config.ts
├── web/                    # front-end
│   └── src/
│       ├── api.ts          # typed API client
│       ├── stores/         # realtime (shared SSE) / windows / auth / ui / chat / ledger / assets / games / ddz / werewolf
│       ├── desktop/        # desktop shell: shell / windows / taskbar / start menu / icons / context menu / notifications / keyboard (global key guard)
│       ├── components/     # XiangqiBoard (SVG board) and friends
│       ├── apps/           # chat / files / tools / ledger / assets / xiangqi / Dou Dizhu / Werewolf / tasks / settings / admin / ops / about / casting (TypeWords runs as an iframe)
│       ├── mobile/         # mobile shell (separate UI)
│       ├── views/          # login page / secure-context banner
│       └── styles/         # design tokens and base styles
├── apps/                   # ported standalone apps (outside web's dependency graph, each built by its own Vite)
│   ├── records/            # tables: linked data tables (MIT)
│   ├── documents/          # documents: full-layout .docx word processor (MIT)
│   ├── notes/              # notes: sections / tags / ink / tables / search (AGPL-3.0-only)
│   ├── presentation/       # presentations: real .pptx (AGPL-3.0-only)
│   ├── bento/              # 在线协作PPT (Bento Slides): single-file presentation app (MIT, static app)
│   ├── ohmwork/            # Ohmwork: interactive electronics course SPA (MIT, prebuilt web + upstream.patch)
│   ├── pdf/                # PDF: annotation / forms / signatures / offline OCR (AGPL-3.0-only)
│   ├── spreadsheet/        # spreadsheets: full .xlsx workbooks (AGPL-3.0-only)
│   ├── whiteboard/         # whiteboard: infinite canvas (AGPL-3.0-only)
│   ├── calendar/           # calendar: events / reminders / recurring entries (MIT)
│   ├── contacts/           # contacts: address book (MIT)
│   ├── wiki/               # wiki: Markdown knowledge base (MIT)
│   ├── tasks/              # tasks: recurring tasks / .ics subscription (MIT)
│   ├── meetings/           # meetings: agenda / minutes / screen share (MIT)
│   ├── survey/             # surveys: create / collect / aggregate (MIT)
│   ├── signatures/         # signatures: sign and stamp PDFs (MIT)
│   ├── esp32sim/           # ESP32 simulator: in-browser WASM simulator (MIT, static app)
│   ├── typewords/          # TypeWords: typing vocabulary SPA (GPL-3.0, vendored upstream source + prebuilt web)
│   ├── PORTING.md          # shared architecture of ported apps: read this first
│   └── THIRD-PARTY-NOTICES.md  # licence boundaries: which directories are AGPL
├── scripts/                # tests (`pnpm test` runs all, `--skip-ui` skips browser suites)
├── client/                 # Tauri 2 desktop/mobile client shell (launcher page + Rust commands/menu, own npm deps)
├── tv-android/             # native Android TV client (Kotlin, no WebView: music room / short dramas / cast viewing, signed APK included)
├── deploy/                 # deployment: compose / Caddyfile / certs / onboarding page / backups / conversion image
└── docs/                   # requirements, deployment, dev journal, iteration log (index at docs/README.md)
```

---

## What could come next

Ordered by how far from done they are, not by how fun they sound:

1. **Legends of the Three Kingdoms** — mentioned in the request, not built. Hero skills are a complex rules engine (trigger timing + event bus); about as much work as xiangqi + Dou Dizhu + Werewolf combined, and the easiest to leave half-finished.
2. **Multi-user collaboration on spreadsheets** — single-user editing works (the "Spreadsheet (workbook)" desktop app does full .xlsx), but two people editing the same file at once doesn't: the upstream collaboration layer is tied to Puter's worker platform, so it needs a Yjs server of our own plus auth.
3. **Video transcoding / compression** — the API and placeholder exist, the server implementation doesn't; it explicitly reports "not implemented" and doesn't pretend. (8 GB of RAM and "online editing" can't coexist; already settled on server-side ffmpeg jobs.)
4. **Word / Excel / PPT → PDF** — the code path is complete and depends on a separately deployed Gotenberg (`deploy/convert/`), off by default (memory); bring it up with `docker compose -f heavy-tools.compose.yml up -d`.
5. **Audio / video calls** — needs a dedicated LiveKit container (can't be resident on the NAS), and internal HTTPS must work first.
6. **A stronger chess engine** — today's bot is a hand-written search (hard level roughly depth 5–6, enough to play people in the club). A step up would be Pikafish over a UCI subprocess (GPL-3.0, internal use doesn't trigger distribution duties), but it's a 1–2 GB resident job on an 8 GB NAS, so it has to start on demand (see `heavy-tools.compose.yml` for the pattern).
7. **Perpetual check loses** — today there is only "same position three times = draw". A proper xiangqi arbiter also distinguishes perpetual check / perpetual chase (one side checking repeatedly must lose), which requires a move-by-move verdict of "is this a check, is this chasing the same piece" — a lot of rules, not done.
8. **Email / SMS notifications** — the LAN has no outbound internet, so in practice only in-app notifications.

### On the real-time layer (written down so it doesn't get "optimised" away)

Chat and xiangqi use **SSE (Server-Sent Events)**, not WebSocket:

- Zero dependencies: no `@fastify/websocket`, no hand-written WS framing or ping/pong
- The communication pattern is "client posts, server streams", so full duplex is unnecessary
- `EventSource` reconnects by itself, more reliably than hand-written reconnect logic
- It sidesteps a whole class of operational bugs: WebSocket needs the proxy to forward the `Upgrade` header correctly, and misconfiguration shows up as "can't connect, no obvious error"

The whole app keeps exactly **one** SSE connection (owned by `stores/realtime.ts`); chat and games subscribe to events through it. Casting is a binary stream (H.264 frames / PCM audio) and uses a separate `@fastify/websocket` relay, independent of the SSE channel.

---

## Contributing & license

- Want to change code: see [CONTRIBUTING.md](CONTRIBUTING.md) (it lists "the rules that must not be broken").
- Found a security issue: **do not open a public issue** — use the private channel in [SECURITY.md](SECURITY.md).
- License: **MIT** (see [LICENSE](LICENSE)) — free to use, modify and sell; keep the copyright notice.
  The internal CA root key, `data/` and `.env` are already in `.gitignore`; please don't commit them.
