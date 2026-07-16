# Beam Music Web Demo

Beam Music is a public web demo for searching mainstream songs, previewing a
30-second source clip, choosing a local RVC voice model, and sending the source
audio through Beam SVC for a short voice-conversion render.

## Links

- Live demo: https://beam-music.kimjiha1112.chatgpt.site
- Source repo: https://github.com/Beam-Music/beam-music-web-demo
- Demo video: [public/demo/beam-music-demo.mp4](public/demo/beam-music-demo.mp4)
- Social preview image: [public/og.png](public/og.png)

[![Beam Music demo preview](public/og.png)](public/demo/beam-music-demo.mp4)

## Current Demo Status

The hosted site is public and the Deezer search and source-preview flow works
from the deployment. Voice selection and conversion require a reachable Beam SVC
backend. In local development this is `http://127.0.0.1:8081`; in production set
the Sites runtime variable `BEAM_SVC_URL` to an external HTTPS Beam SVC endpoint.

## Implemented Spec

- Song search through a same-origin Deezer proxy.
- Search result filtering for playable, readable tracks with signed preview
  URLs.
- 30-second MP3 source preview playback with native media controls.
- Track stream proxy with numeric Deezer track IDs only.
- Fresh Deezer track lookup on every stream request so expired signed preview
  URLs are not stored or exposed.
- Safe preview URL allowlist for Deezer preview CDN hosts.
- Byte Range support for source playback, including `206` and `416` handling.
- Canonical downstream audio MIME of `audio/mpeg`.
- 2 MB preview stream cap and 25 MB Beam conversion upload cap.
- Beam SVC proxy routes for health, voices, conversion jobs, and result audio.
- Voice registry loading from Beam SVC and voice selection UI.
- Conversion progress polling and result playback.
- Social metadata with a 1200 x 630 Open Graph image.

## Architecture

```text
Browser
  -> /api/music/search
  -> Worker -> Deezer Search API

Browser
  -> /api/music/tracks/:trackId/stream
  -> Worker -> Deezer Track API -> Deezer preview CDN

Browser
  -> /api/beam/*
  -> Worker -> Beam SVC
```

The browser never receives Deezer's raw signed preview URL. It only receives a
site-origin stream URL such as `/api/music/tracks/737967292/stream`.

## API Surface

### Music

- `GET /api/music/search?q=<song-or-artist>&limit=8`
- `GET /api/music/tracks/:trackId/stream`

Search returns normalized track objects:

```json
{
  "tracks": [
    {
      "id": "737967292",
      "title": "Cruel Summer",
      "artistName": "Taylor Swift",
      "duration": 178,
      "genre": null,
      "artworkUrl": "https://cdn-images.dzcdn.net/...",
      "audioUrl": "/api/music/tracks/737967292/stream"
    }
  ],
  "totalCount": 1,
  "provider": "Deezer"
}
```

### Beam SVC

- `GET /api/beam/health`
- `GET /api/beam/voices`
- `POST /api/beam/conversion`
- `GET /api/beam/jobs/:jobId`
- `GET /api/beam/results/:jobId`

The Worker forwards these routes to `${BEAM_SVC_URL}/ai-convert/*`. If
`BEAM_SVC_URL` is not set, it falls back to `http://127.0.0.1:8081` for local
development.

## Local Development

### Prerequisites

- Node.js `>=22.13.0`
- A Beam SVC checkout with RVC models installed
- `beam-svc-server` running when testing voice selection and conversion

### Web

```bash
npm install
npm run dev
```

### Beam SVC

```bash
cd "$HOME/Desktop/Code/beamMusic/beam-svc-server"
BEAM_RVC_DEVICE=cpu \
BEAM_RVC_IS_HALF=false \
BEAM_REQUIRE_GPU=false \
BEAM_REQUIRE_MODEL=false \
.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8081
```

CPU mode disables the RVC index for page requests because the local FAISS path
is unstable on macOS. GPU-backed services can keep each model's configured
index.

## Production Notes

The web deployment can search and preview Deezer clips by itself. Voice
selection and conversion need a separate Beam SVC deployment:

- Deploy `beam-svc-server` to a network-reachable HTTPS host.
- Provision Python dependencies, ffmpeg/ffprobe, Demucs, RVC runtime, and model
  weights.
- Keep RVC model files outside Git; the current local model weights are large
  binary assets.
- Set the Sites runtime variable `BEAM_SVC_URL=https://<beam-svc-host>`.
- Add service authentication before exposing a GPU conversion endpoint publicly.

## Verification

```bash
npm run lint
npm test
git diff --check
```

The current test suite covers server rendering, Deezer search normalization,
Deezer preview range proxying, Beam SVC proxy routes, multipart conversion
forwarding, oversized upload rejection, stream-size caps, job polling, and result
audio proxying.

## Useful Commands

- `npm run dev`: start local development.
- `npm run build`: verify the vinext build output.
- `npm test`: build the app and run the rendered HTML/API proxy tests.
- `npm run db:generate`: generate Drizzle migrations after schema changes.

## Notes

This project uses vinext with a Cloudflare Worker-style entry point. It does not
use `wrangler.jsonc`.
