# Beam Music Web Demo

A vinext voice studio that searches the Deezer catalog, plays 30-second source
previews, and sends short conversions to Beam SVC.

## Prerequisites

- Node.js `>=22.13.0`
- A Beam SVC checkout with its RVC models installed

## Quick Start

```bash
npm install
npm run dev
npm run build
```

## Local Beam SVC

The site proxies `/api/beam/*` to `http://127.0.0.1:8081` by default. Start the
local service before opening the voice studio:

```bash
cd "$HOME/Desktop/Code/beamMusic/beam-svc-server"
BEAM_RVC_DEVICE=cpu \
BEAM_RVC_IS_HALF=false \
BEAM_REQUIRE_GPU=false \
.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8081
```

CPU mode disables the RVC index for page requests because the local FAISS path
is unstable on macOS. GPU-backed services keep each model's configured index.

Set the Worker `BEAM_SVC_URL` binding when the service runs at another address.
A hosted Sites deployment cannot reach a service running on the developer's
loopback interface, so production requires a network-reachable SVC endpoint.

## Music Search

The site uses the public Deezer API for mainstream track search and 30-second
MP3 previews. The Worker keeps the provider behind same-origin routes:

- `GET /api/music/search?q=<song-or-artist>&limit=8`
- `GET /api/music/tracks/:trackId/stream`

Only validated numeric Deezer track IDs are accepted by the stream proxy. Each
request resolves a fresh signed preview URL without exposing it to the browser.
The browser uses that preview for the source player and uploads its audio bytes
to the local Beam SVC conversion endpoint. Oversized audio is rejected before
conversion.

This project does not use `wrangler.jsonc`.

## Project Structure

- edit site code under `app/`
- `.openai/hosting.json` declares optional Sites D1 and R2 bindings
- `vite.config.ts` simulates declared bindings for local development
- `db/schema.ts` starts intentionally empty
- `examples/d1/` contains an optional D1 example surface
- `drizzle.config.ts` supports local migration generation when needed

## Workspace Auth Headers

OpenAI workspace sites can read the current user's email from
`oai-authenticated-user-email`.

SIWC-authenticated workspace sites may also receive
`oai-authenticated-user-full-name` when the user's SIWC profile has a non-empty
`name` claim. The full-name value is percent-encoded UTF-8 and is accompanied by
`oai-authenticated-user-full-name-encoding: percent-encoded-utf-8`.

Treat the full name as optional and fall back to email when it is absent:

```tsx
import { headers } from "next/headers";

export default async function Home() {
  const requestHeaders = await headers();
  const email = requestHeaders.get("oai-authenticated-user-email");
  const encodedFullName = requestHeaders.get("oai-authenticated-user-full-name");
  const fullName =
    encodedFullName &&
    requestHeaders.get("oai-authenticated-user-full-name-encoding") ===
      "percent-encoded-utf-8"
      ? decodeURIComponent(encodedFullName)
      : null;

  const displayName = fullName ?? email;
  // ...
}
```

## Optional Dispatch-Owned ChatGPT Sign-In

Import the ready-to-use helpers from `app/chatgpt-auth.ts` when the site needs
optional or required ChatGPT sign-in:

- Use `getChatGPTUser()` for optional signed-in UI.
- Use `requireChatGPTUser(returnTo)` for server-rendered pages that should send
  anonymous visitors through Sign in with ChatGPT.
- Use `chatGPTSignInPath(returnTo)` and `chatGPTSignOutPath(returnTo)` for
  browser links or actions.
- Pass a same-origin relative `returnTo` path for the destination after sign-in
  or sign-out. The helper validates and safely encodes it.
- Mark protected pages with `export const dynamic = "force-dynamic"` because
  they depend on per-request identity headers.

Dispatch owns `/signin-with-chatgpt`, `/signout-with-chatgpt`, `/callback`, the
OAuth cookies, and identity header injection. Do not implement app routes for
those reserved paths. Routes that do not import and call the helper remain
anonymous-compatible.

SIWC establishes identity only; it does not prove workspace membership. Use the
Sites hosting platform's access policy controls for workspace-wide restrictions,
or enforce explicit server-side membership or allowlist checks.

Use SIWC for account pages, user-specific dashboards, saved records, and write
actions tied to the current ChatGPT user. Leave public content anonymous.

## Useful Commands

- `npm run dev`: start local development
- `npm run build`: verify the vinext build output
- `npm test`: build the app and verify the rendered studio and API proxies
- `npm run db:generate`: generate Drizzle migrations after schema changes

## Learn More

- [vinext Documentation](https://github.com/cloudflare/vinext)
- [Drizzle D1 Guide](https://orm.drizzle.team/docs/get-started/d1-new)
