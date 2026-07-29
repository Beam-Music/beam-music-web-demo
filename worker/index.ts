/** Cloudflare Worker entry point for the vinext-starter template. */
import { handleImageOptimization, DEFAULT_DEVICE_SIZES, DEFAULT_IMAGE_SIZES } from "vinext/server/image-optimization";
import handler from "vinext/server/app-router-entry";

interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  BEAM_SVC_URL?: string;
  IMAGES: {
    input(stream: ReadableStream): {
      transform(options: Record<string, unknown>): {
        output(options: { format: string; quality: number }): Promise<{ response(): Response }>;
      };
    };
  };
}

const DEFAULT_BEAM_SVC_URL = "http://127.0.0.1:8081";
const MAX_BEAM_REQUEST_BYTES = 26 * 1024 * 1024;
const DEEZER_API_URL = "https://api.deezer.com";
const MAX_DEEZER_PREVIEW_BYTES = 2 * 1024 * 1024;
const MAX_MUSIC_SEARCH_LIMIT = 25;
const deezerTrackIdPattern = /^[1-9]\d{0,15}$/;
const beamResponseHeaders = [
  "content-disposition",
  "content-length",
  "content-type",
  "x-beam-cache",
  "x-beam-timings",
];

function beamRequestTooLarge(): Response {
  return Response.json(
    { error: "file_too_large", message: "Max audio size is 25 MB." },
    { status: 413 },
  );
}

type DeezerTrack = {
  id?: unknown;
  title?: unknown;
  duration?: unknown;
  readable?: unknown;
  preview?: unknown;
  artist?: { name?: unknown } | null;
  contributors?: Array<{ name?: unknown }> | null;
  album?: { cover_medium?: unknown } | null;
};

type DeezerPayload = {
  data?: unknown;
  error?: unknown;
};

function deezerTrackId(value: unknown): string | null {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value > 0 ? String(value) : null;
  }
  if (
    typeof value === "string" &&
    deezerTrackIdPattern.test(value) &&
    Number.isSafeInteger(Number(value))
  ) {
    return value;
  }
  return null;
}

function allowedDeezerUrl(value: unknown, kind: "artwork" | "preview"): string | null {
  if (typeof value !== "string" || !value) {
    return null;
  }

  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port
    ) {
      return null;
    }

    if (kind === "artwork") {
      return url.hostname === "cdn-images.dzcdn.net" ? url.href : null;
    }

    const previewHost = /^(?:cdnt-preview|cdns-preview(?:-\d+)?)\.dzcdn\.net$/;
    return previewHost.test(url.hostname) && url.pathname.toLowerCase().endsWith(".mp3")
      ? url.href
      : null;
  } catch {
    return null;
  }
}

function validSingleByteRange(value: string): boolean {
  if (value.length > 100) {
    return false;
  }
  const match = /^bytes=(\d*)-(\d*)$/.exec(value.trim());
  if (!match || (!match[1] && !match[2])) {
    return false;
  }
  return !match[1] || !match[2] || BigInt(match[1]) <= BigInt(match[2]);
}

function deezerErrorResponse(payload: DeezerPayload): boolean {
  return payload.error !== undefined && payload.error !== null;
}

function artistCredit(track: DeezerTrack): string | null {
  const contributors = Array.isArray(track.contributors) ? track.contributors : [];
  const names = [track.artist?.name, ...contributors.map((artist) => artist?.name)]
    .filter((name): name is string => typeof name === "string" && name.trim().length > 0)
    .map((name) => name.trim());
  const uniqueNames = [...new Set(names)];
  return uniqueNames.length > 0 ? uniqueNames.join(" & ") : null;
}

async function enrichArtistCredits<T extends { id: string; artistName: string }>(
  tracks: T[],
  signal: AbortSignal,
): Promise<T[]> {
  return Promise.all(tracks.map(async (track) => {
    try {
      const response = await fetch(`${DEEZER_API_URL}/track/${track.id}`, {
        headers: { accept: "application/json" },
        signal,
      });
      if (!response.ok) return track;
      const details = await response.json() as DeezerTrack & DeezerPayload;
      return { ...track, artistName: artistCredit(details) ?? track.artistName } as T;
    } catch {
      return track;
    }
  }));
}

function previewTooLargeResponse(): Response {
  return Response.json(
    { error: "track_stream_too_large", message: "The selected preview is too large to process." },
    { status: 502 },
  );
}

async function readLimitedBody(
  body: ReadableStream<Uint8Array> | null,
  maximumBytes: number,
): Promise<Uint8Array> {
  if (!body) {
    return new Uint8Array();
  }

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    totalBytes += value.byteLength;
    if (totalBytes > maximumBytes) {
      await reader.cancel();
      throw new RangeError("Deezer preview exceeded the byte limit.");
    }
    chunks.push(value);
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

async function searchDeezer(request: Request, url: URL): Promise<Response> {
  if (request.method !== "GET") {
    return Response.json(
      { error: "method_not_allowed", message: "Music search only supports GET." },
      { status: 405, headers: { allow: "GET" } },
    );
  }

  const query = (url.searchParams.get("q") ?? "").trim();
  if (!query) {
    return Response.json(
      { error: "missing_query", message: "Enter a song or artist to search." },
      { status: 400 },
    );
  }
  if (query.length > 100) {
    return Response.json(
      { error: "query_too_long", message: "Search terms must be 100 characters or fewer." },
      { status: 400 },
    );
  }

  const requestedLimit = Number(url.searchParams.get("limit") ?? 8);
  const limit = Math.min(
    MAX_MUSIC_SEARCH_LIMIT,
    Math.max(1, Number.isFinite(requestedLimit) ? Math.floor(requestedLimit) : 8),
  );
  const requestedOffset = Number(url.searchParams.get("offset") ?? 0);
  const offset = Number.isSafeInteger(requestedOffset) && requestedOffset >= 0
    ? requestedOffset
    : 0;
  const upstreamUrl = new URL(`${DEEZER_API_URL}/search`);
  upstreamUrl.searchParams.set("q", query);
  upstreamUrl.searchParams.set("limit", String(limit));
  if (offset > 0) {
    upstreamUrl.searchParams.set("index", String(offset));
  }

  try {
    const response = await fetch(upstreamUrl, {
      headers: { accept: "application/json" },
      signal: request.signal,
    });
    if (!response.ok) {
      return Response.json(
        { error: "music_search_failed", message: "The music catalog could not complete this search." },
        { status: 502 },
      );
    }

    const payload = await response.json() as DeezerPayload;
    if (deezerErrorResponse(payload)) {
      return Response.json(
        { error: "music_search_failed", message: "The music catalog could not complete this search." },
        { status: 502 },
      );
    }

    const sourceTracks = Array.isArray(payload.data) ? payload.data as DeezerTrack[] : [];
    const basicTracks = sourceTracks.flatMap((track) => {
      const id = deezerTrackId(track.id);
      const previewUrl = allowedDeezerUrl(track.preview, "preview");
      if (
        !id ||
        !previewUrl ||
        typeof track.title !== "string" ||
        !track.title.trim() ||
        typeof track.artist?.name !== "string" ||
        !track.artist.name.trim() ||
        typeof track.duration !== "number" ||
        !Number.isFinite(track.duration) ||
        track.duration <= 0 ||
        track.readable !== true
      ) {
        return [];
      }

      return [{
        id,
        title: track.title.trim(),
        artistName: track.artist.name.trim(),
        duration: track.duration,
        genre: null,
        artworkUrl: allowedDeezerUrl(track.album?.cover_medium, "artwork"),
        audioUrl: `/api/music/tracks/${id}/stream`,
      }];
    });
    const tracks = await enrichArtistCredits(basicTracks, request.signal);

    return Response.json(
      {
        tracks,
        totalCount: tracks.length,
        provider: "Deezer",
        hasMore: sourceTracks.length === limit,
        nextOffset: offset + limit,
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      {
        error: "music_search_unavailable",
        message: "The music catalog is not available right now.",
        detail: error instanceof Error ? error.message : "Unknown connection error",
      },
      { status: 503 },
    );
  }
}

async function streamDeezerTrack(
  request: Request,
  trackId: string,
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return Response.json(
      { error: "method_not_allowed", message: "Track streams only support GET and HEAD." },
      { status: 405, headers: { allow: "GET, HEAD" } },
    );
  }
  if (
    !deezerTrackIdPattern.test(trackId) ||
    !Number.isSafeInteger(Number(trackId))
  ) {
    return Response.json(
      { error: "invalid_track", message: "The selected track is invalid." },
      { status: 400 },
    );
  }

  const requestedRange = request.headers.get("range");
  if (requestedRange && !validSingleByteRange(requestedRange)) {
    return Response.json(
      { error: "invalid_range", message: "Only one valid byte range can be requested." },
      { status: 416, headers: { "accept-ranges": "bytes" } },
    );
  }

  try {
    const metadataResponse = await fetch(
      `${DEEZER_API_URL}/track/${encodeURIComponent(trackId)}`,
      {
        headers: { accept: "application/json" },
        redirect: "manual",
        signal: request.signal,
      },
    );
    if (!metadataResponse.ok) {
      return Response.json(
        { error: "track_stream_failed", message: "The selected track cannot be played." },
        { status: metadataResponse.status === 404 ? 404 : 502 },
      );
    }

    const metadata = await metadataResponse.json() as DeezerTrack & DeezerPayload;
    const previewUrl = allowedDeezerUrl(metadata.preview, "preview");
    if (deezerErrorResponse(metadata) || metadata.readable !== true || !previewUrl) {
      return Response.json(
        { error: "track_stream_failed", message: "The selected track cannot be played." },
        { status: 404 },
      );
    }

    const headers = new Headers({ accept: "audio/mpeg" });
    if (requestedRange) {
      headers.set("range", requestedRange);
      const ifRange = request.headers.get("if-range");
      if (ifRange) {
        headers.set("if-range", ifRange);
      }
    }

    const response = await fetch(previewUrl, {
      method: request.method,
      headers,
      redirect: "manual",
      signal: request.signal,
    });
    if (response.status === 416) {
      const responseHeaders = new Headers({
        "accept-ranges": response.headers.get("accept-ranges") ?? "bytes",
        "cache-control": "private, no-store",
      });
      const contentRange = response.headers.get("content-range");
      if (contentRange) {
        responseHeaders.set("content-range", contentRange);
      }

      return new Response(null, { status: 416, headers: responseHeaders });
    }
    if (!response.ok) {
      return Response.json(
        { error: "track_stream_failed", message: "The selected track cannot be played." },
        { status: response.status === 404 ? 404 : 502 },
      );
    }

    if (!requestedRange && response.status !== 200) {
      return Response.json(
        { error: "invalid_track_stream", message: "The selected track did not return a complete preview." },
        { status: 502 },
      );
    }

    const upstreamMediaType = response.headers
      .get("content-type")
      ?.split(";", 1)[0]
      .trim()
      .toLowerCase();
    if (!upstreamMediaType || !["audio/mpeg", "audio/mp3"].includes(upstreamMediaType)) {
      return Response.json(
        { error: "invalid_track_stream", message: "The selected track did not return MP3 audio." },
        { status: 502 },
      );
    }

    const contentLength = Number(response.headers.get("content-length") ?? 0);
    const contentRange = response.headers.get("content-range");
    const rangeTotalMatch = contentRange?.match(/\/(\d+)$/);
    const rangeTotal = rangeTotalMatch ? Number(rangeTotalMatch[1]) : 0;
    if (
      (contentLength > 0 && contentLength > MAX_DEEZER_PREVIEW_BYTES) ||
      (rangeTotal > 0 && rangeTotal > MAX_DEEZER_PREVIEW_BYTES)
    ) {
      return previewTooLargeResponse();
    }
    if (response.status === 206 && !contentRange) {
      return Response.json(
        { error: "invalid_track_stream", message: "The selected track returned an invalid byte range." },
        { status: 502 },
      );
    }

    let responseBody: Uint8Array | null = null;
    if (request.method !== "HEAD") {
      try {
        responseBody = await readLimitedBody(response.body, MAX_DEEZER_PREVIEW_BYTES);
      } catch (error) {
        if (error instanceof RangeError) {
          return previewTooLargeResponse();
        }
        throw error;
      }
    }

    const responseHeaders = new Headers({
      "cache-control": "private, no-store",
      "content-type": "audio/mpeg",
    });
    for (const name of ["accept-ranges", "content-range"]) {
      const value = response.headers.get(name);
      if (value) {
        responseHeaders.set(name, value);
      }
    }
    if (responseBody) {
      responseHeaders.set("content-length", String(responseBody.byteLength));
    } else if (response.headers.has("content-length")) {
      responseHeaders.set("content-length", response.headers.get("content-length") ?? "0");
    }

    return new Response(responseBody, {
      status: response.status,
      headers: responseHeaders,
    });
  } catch (error) {
    return Response.json(
      {
        error: "track_stream_unavailable",
        message: "The selected track is not available right now.",
        detail: error instanceof Error ? error.message : "Unknown connection error",
      },
      { status: 503 },
    );
  }
}

function beamServicePath(pathname: string): string | null {
  if (pathname === "/api/beam/health") {
    return "/ai-convert/health";
  }
  if (pathname === "/api/beam/voices") {
    return "/ai-convert/voices";
  }
  if (pathname === "/api/beam/conversion") {
    return "/ai-convert/voice-conversion";
  }
  if (pathname === "/api/beam/duet-analysis") {
    return "/ai-convert/vocal-analysis";
  }
  if (pathname === "/api/beam/duet-conversion") {
    return "/ai-convert/multi-voice-conversion";
  }

  const jobMatch = pathname.match(/^\/api\/beam\/jobs\/([^/]+)$/);
  if (jobMatch) {
    return `/ai-convert/jobs/${jobMatch[1]}`;
  }

  const resultMatch = pathname.match(/^\/api\/beam\/results\/([^/]+)$/);
  if (resultMatch) {
    return `/ai-convert/results/${resultMatch[1]}`;
  }

  return null;
}

async function proxyBeamRequest(
  request: Request,
  env: Env,
  servicePath: string,
): Promise<Response> {
  const baseUrl = env.BEAM_SVC_URL ?? DEFAULT_BEAM_SVC_URL;
  const upstreamUrl = new URL(servicePath, `${baseUrl.replace(/\/$/, "")}/`);
  const headers = new Headers();
  const isConversionRequest = [
    "/ai-convert/voice-conversion",
    "/ai-convert/vocal-analysis",
    "/ai-convert/multi-voice-conversion",
  ].includes(servicePath);

  if (isConversionRequest) {
    const contentLength = Number(request.headers.get("content-length") ?? 0);
    if (
      Number.isFinite(contentLength) &&
      contentLength > MAX_BEAM_REQUEST_BYTES
    ) {
      return beamRequestTooLarge();
    }
  }

  for (const name of ["accept", "content-type"]) {
    const value = request.headers.get(name);
    if (value) {
      headers.set(name, value);
    }
  }

  let streamedBytes = 0;
  let streamedRequestTooLarge = false;
  const body = request.body && isConversionRequest
    ? request.body.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, controller) {
            streamedBytes += chunk.byteLength;
            if (streamedBytes > MAX_BEAM_REQUEST_BYTES) {
              streamedRequestTooLarge = true;
              controller.error(new Error("Beam conversion request is too large."));
              return;
            }
            controller.enqueue(chunk);
          },
        }),
      )
    : request.body;

  try {
    const response = await fetch(upstreamUrl, {
      method: request.method,
      headers,
      body:
        request.method === "GET" || request.method === "HEAD"
          ? undefined
          : body,
      redirect: "manual",
      signal: request.signal,
    });
    const responseHeaders = new Headers({ "cache-control": "no-store" });

    for (const name of beamResponseHeaders) {
      const value = response.headers.get(name);
      if (value) {
        responseHeaders.set(name, value);
      }
    }

    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: responseHeaders,
    });
  } catch (error) {
    if (streamedRequestTooLarge) {
      return beamRequestTooLarge();
    }

    return Response.json(
      {
        error: "beam_svc_unavailable",
        message: "The local Beam voice service is not available.",
        detail: error instanceof Error ? error.message : "Unknown connection error",
      },
      { status: 503 },
    );
  }
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

// Image security config. SVG sources with .svg extension auto-skip the
// optimization endpoint on the client side (served directly, no proxy).
// To route SVGs through the optimizer (with security headers), set
// dangerouslyAllowSVG: true in next.config.js and uncomment below:
// const imageConfig: ImageConfig = { dangerouslyAllowSVG: true };

const worker = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api/music/search") {
      return searchDeezer(request, url);
    }

    const trackStreamMatch = url.pathname.match(
      /^\/api\/music\/tracks\/([^/]+)\/stream$/,
    );
    if (trackStreamMatch) {
      return streamDeezerTrack(request, trackStreamMatch[1]);
    }

    const servicePath = beamServicePath(url.pathname);
    if (servicePath) {
      return proxyBeamRequest(request, env, servicePath);
    }

    if (url.pathname === "/_vinext/image") {
      const allowedWidths = [...DEFAULT_DEVICE_SIZES, ...DEFAULT_IMAGE_SIZES];
      return handleImageOptimization(request, {
        fetchAsset: (path) => env.ASSETS.fetch(new Request(new URL(path, request.url))),
        transformImage: async (body, { width, format, quality }) => {
          const result = await env.IMAGES.input(body).transform(width > 0 ? { width } : {}).output({ format, quality });
          return result.response();
        },
      }, allowedWidths);
    }

    return handler.fetch(request, env, ctx);
  },
};

export default worker;
