import assert from "node:assert/strict";
import test from "node:test";

function runtimeEnv() {
  return {
    BEAM_SVC_URL: process.env.BEAM_SVC_URL,
    ASSETS: {
      fetch: async () => new Response("Not found", { status: 404 }),
    },
  };
}

function runtimeContext() {
  return {
    waitUntil() {},
    passThroughOnException() {},
  };
}

async function loadWorker() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}-${Math.random()}`);
  const { default: worker } = await import(workerUrl.href);
  return worker;
}

async function withMockBeamFetch(handler, action) {
  const originalFetch = globalThis.fetch;
  const previousUrl = process.env.BEAM_SVC_URL;
  process.env.BEAM_SVC_URL = "http://beam-svc.test";
  globalThis.fetch = handler;

  try {
    await action();
  } finally {
    globalThis.fetch = originalFetch;
    if (previousUrl === undefined) {
      delete process.env.BEAM_SVC_URL;
    } else {
      process.env.BEAM_SVC_URL = previousUrl;
    }
  }
}

test("server-renders the Beam Music voice studio", async () => {
  const worker = await loadWorker();
  const response = await worker.fetch(
    new Request("http://localhost/"),
    runtimeEnv(),
    runtimeContext(),
  );

  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  assert.match(html, /<title>Beam Music<\/title>/i);
  assert.match(html, /property="og:image"/i);
  assert.match(html, /content="http:\/\/localhost\/og\.png"/i);
  assert.match(html, /Play your favorite song with anyone/);
  assert.match(html, /Choose a track/);
  assert.match(html, /Search the Deezer catalog/);
  assert.match(html, /Select a track/);
  assert.match(html, /Search and select a track to enable playback/);
  assert.match(html, /Loading voices/);
  assert.match(html, /Beam this voice/);
  assert.doesNotMatch(html, /<audio\b/i);
  assert.doesNotMatch(html, /Upload audio/);
  assert.doesNotMatch(html, /Studio intern panic|Not Safe For Demo/i);
});

test("searches playable Deezer tracks through the site origin", async () => {
  const requestedUrls = [];

  await withMockBeamFetch(
    async (input) => {
      const requestedUrl = String(input);
      requestedUrls.push(requestedUrl);
      if (requestedUrl === "https://api.deezer.com/track/737967292") {
        return Response.json({
          artist: { name: "Taylor Swift" },
          contributors: [{ name: "Taylor Swift" }, { name: "Bon Iver" }],
        });
      }
      return Response.json({
        data: [
          {
            id: 737967292,
            title: "Cruel Summer",
            duration: 178,
            readable: true,
            preview: "https://cdnt-preview.dzcdn.net/stream/cruel-summer.mp3?hdnea=test",
            artist: { name: "Taylor Swift" },
            album: {
              cover_medium: "https://cdn-images.dzcdn.net/images/cover/cruel-summer.jpg",
            },
          },
          {
            id: 123456789,
            title: "Unavailable Song",
            duration: 180,
            readable: false,
            preview: "https://cdnt-preview.dzcdn.net/stream/unavailable.mp3?hdnea=test",
            artist: { name: "Private Artist" },
          },
          {
            id: 223456789,
            title: "Missing Preview",
            duration: 200,
            readable: true,
            preview: "",
            artist: { name: "Previewless Artist" },
          },
          {
            id: 323456789,
            title: "Untrusted Preview",
            duration: 180,
            readable: true,
            preview: "https://example.com/stream/untrusted.mp3",
            artist: { name: "Untrusted Artist" },
          },
          {
            id: Number.MAX_SAFE_INTEGER + 1,
            title: "Unsafe ID",
            duration: 180,
            readable: true,
            preview: "https://cdnt-preview.dzcdn.net/stream/unsafe.mp3?hdnea=test",
            artist: { name: "Unsafe Artist" },
          },
        ],
      });
    },
    async () => {
      const worker = await loadWorker();
      const response = await worker.fetch(
        new Request("http://localhost/api/music/search?q=cruel%20summer&limit=8"),
        runtimeEnv(),
        runtimeContext(),
      );

      assert.equal(response.status, 200);
      assert.deepEqual(requestedUrls, [
        "https://api.deezer.com/search?q=cruel+summer&limit=8",
        "https://api.deezer.com/track/737967292",
      ]);
      assert.deepEqual(await response.json(), {
        tracks: [
          {
            id: "737967292",
            title: "Cruel Summer",
            artistName: "Taylor Swift & Bon Iver",
            duration: 178,
            genre: null,
            artworkUrl: "https://cdn-images.dzcdn.net/images/cover/cruel-summer.jpg",
            audioUrl: "/api/music/tracks/737967292/stream",
          },
        ],
        totalCount: 1,
        provider: "Deezer",
        hasMore: false,
        nextOffset: 8,
      });
    },
  );
});

test("proxies Deezer preview ranges and rejects invalid track IDs", async () => {
  let upstreamCalls = 0;
  const requestedRanges = [];
  const previewUrl = "https://cdnt-preview.dzcdn.net/stream/cruel-summer.mp3?hdnea=test";

  await withMockBeamFetch(
    async (input, init) => {
      upstreamCalls += 1;
      if (String(input) === "https://api.deezer.com/track/737967292") {
        return Response.json({
          id: 737967292,
          readable: true,
          preview: previewUrl,
        });
      }

      assert.equal(String(input), previewUrl);
      const requestedRange = new Headers(init?.headers).get("range") ?? "";
      requestedRanges.push(requestedRange);
      if (requestedRange === "bytes=999-") {
        return new Response(null, {
          status: 416,
          headers: {
            "accept-ranges": "bytes",
            "content-range": "bytes */100",
          },
        });
      }
      return new Response(new Uint8Array([1, 2, 3]), {
        status: 206,
        headers: {
          "accept-ranges": "bytes",
          "content-range": "bytes 0-2/100",
          "content-type": "audio/mp3; charset=binary",
        },
      });
    },
    async () => {
      const worker = await loadWorker();
      const response = await worker.fetch(
        new Request("http://localhost/api/music/tracks/737967292/stream", {
          headers: { range: "bytes=0-2" },
        }),
        runtimeEnv(),
        runtimeContext(),
      );
      const invalidResponse = await worker.fetch(
        new Request("http://localhost/api/music/tracks/not.valid/stream"),
        runtimeEnv(),
        runtimeContext(),
      );
      const unsatisfiedResponse = await worker.fetch(
        new Request("http://localhost/api/music/tracks/737967292/stream", {
          headers: { range: "bytes=999-" },
        }),
        runtimeEnv(),
        runtimeContext(),
      );

      assert.equal(response.status, 206);
      assert.equal(response.headers.get("content-type"), "audio/mpeg");
      assert.equal(response.headers.get("content-range"), "bytes 0-2/100");
      assert.deepEqual(requestedRanges, ["bytes=0-2", "bytes=999-"]);
      assert.deepEqual(
        new Uint8Array(await response.arrayBuffer()),
        new Uint8Array([1, 2, 3]),
      );
      assert.equal(invalidResponse.status, 400);
      assert.equal(unsatisfiedResponse.status, 416);
      assert.equal(
        unsatisfiedResponse.headers.get("content-range"),
        "bytes */100",
      );
      assert.equal(upstreamCalls, 4);
    },
  );
});

test("proxies the live voice registry through the site origin", async () => {
  let requestedUrl = "";

  await withMockBeamFetch(
    async (input) => {
      requestedUrl = String(input);
      return Response.json({
          voices: [
            {
              voiceId: "taylor_swift_singer",
              name: "Taylor Swift",
              category: "Celebrity",
              hasIndex: true,
            },
          ],
          total_count: 1,
        });
    },
    async () => {
      const worker = await loadWorker();
      const response = await worker.fetch(
        new Request("http://localhost/api/beam/voices"),
        runtimeEnv(),
        runtimeContext(),
      );

      assert.equal(response.status, 200);
      assert.equal(requestedUrl, "http://beam-svc.test/ai-convert/voices");
      assert.equal(response.headers.get("cache-control"), "no-store");

      const payload = await response.json();
      assert.equal(payload.total_count, 1);
      assert.equal(payload.voices[0].voiceId, "taylor_swift_singer");
    },
  );
});

test("forwards multipart conversion requests to Beam SVC", async () => {
  let requestedUrl = "";
  let forwardedFormData;

  await withMockBeamFetch(
    async (input, init) => {
      requestedUrl = String(input);
      forwardedFormData = await new Response(init?.body, {
        headers: init?.headers,
      }).formData();
      return Response.json({ jobId: "svc_test", status: "queued" });
    },
    async () => {
      const formData = new FormData();
      formData.append(
        "source_audio",
        new Blob(["audio"], { type: "audio/mpeg" }),
        "clip.mp3",
      );
      formData.append("voiceId", "drake");
      formData.append("return_job", "true");

      const worker = await loadWorker();
      const response = await worker.fetch(
        new Request("http://localhost/api/beam/conversion", {
          method: "POST",
          body: formData,
        }),
        runtimeEnv(),
        runtimeContext(),
      );

      assert.equal(response.status, 200);
      assert.equal(
        requestedUrl,
        "http://beam-svc.test/ai-convert/voice-conversion",
      );
      assert.ok(forwardedFormData instanceof FormData);
      assert.equal(forwardedFormData.get("voiceId"), "drake");
      assert.equal(forwardedFormData.get("return_job"), "true");
      const forwardedAudio = forwardedFormData.get("source_audio");
      assert.ok(forwardedAudio instanceof File);
      assert.equal(forwardedAudio.name, "clip.mp3");
      assert.equal(forwardedAudio.type, "audio/mpeg");
      assert.deepEqual(await response.json(), {
        jobId: "svc_test",
        status: "queued",
      });
    },
  );
});

test("forwards duet analysis and multi-voice conversion requests to Beam SVC", async () => {
  const requestedUrls = [];

  await withMockBeamFetch(
    async (input, init) => {
      requestedUrls.push(String(input));
      const formData = await new Response(init?.body, {
        headers: init?.headers,
      }).formData();
      assert.ok(formData instanceof FormData);
      if (String(input).endsWith("/vocal-analysis")) {
        return Response.json({
          durationSeconds: 30,
          candidates: [
            { trackId: "vocal-a" },
            { trackId: "vocal-b" },
          ],
        });
      }
      return new Response(new Uint8Array([1, 2, 3]), {
        headers: { "content-type": "audio/mpeg" },
      });
    },
    async () => {
      const worker = await loadWorker();
      const analysisForm = new FormData();
      analysisForm.append("source_audio", new Blob(["audio"]), "source.mp3");
      const analysisResponse = await worker.fetch(
        new Request("http://localhost/api/beam/duet-analysis", {
          method: "POST",
          body: analysisForm,
        }),
        runtimeEnv(),
        runtimeContext(),
      );

      const conversionForm = new FormData();
      conversionForm.append("source_audio", new Blob(["audio"]), "source.mp3");
      conversionForm.append("vocalAssignments", "[]");
      const conversionResponse = await worker.fetch(
        new Request("http://localhost/api/beam/duet-conversion", {
          method: "POST",
          body: conversionForm,
        }),
        runtimeEnv(),
        runtimeContext(),
      );

      assert.equal(analysisResponse.status, 200);
      assert.equal(conversionResponse.status, 200);
      assert.deepEqual(requestedUrls, [
        "http://beam-svc.test/ai-convert/vocal-analysis",
        "http://beam-svc.test/ai-convert/multi-voice-conversion",
      ]);
    },
  );
});

test("rejects oversized conversion requests before SVC", async () => {
  let upstreamCalled = false;

  await withMockBeamFetch(
    async () => {
      upstreamCalled = true;
      return new Response(null, { status: 500 });
    },
    async () => {
      const worker = await loadWorker();
      const response = await worker.fetch(
        new Request("http://localhost/api/beam/conversion", {
          method: "POST",
          headers: {
            "content-length": String(27 * 1024 * 1024),
            "content-type": "multipart/form-data; boundary=test",
          },
          body: "x",
        }),
        runtimeEnv(),
        runtimeContext(),
      );

      assert.equal(response.status, 413);
      assert.equal(upstreamCalled, false);
      assert.deepEqual(await response.json(), {
        error: "file_too_large",
        message: "Max audio size is 25 MB.",
      });
    },
  );
});

test("caps conversion streams without a content-length header", async () => {
  let upstreamStarted = false;

  await withMockBeamFetch(
    async (_input, init) => {
      upstreamStarted = true;
      await new Response(init?.body).arrayBuffer();
      return new Response(null, { status: 500 });
    },
    async () => {
      const chunk = new Uint8Array(2 * 1024 * 1024);
      let chunksSent = 0;
      const body = new ReadableStream({
        pull(controller) {
          if (chunksSent >= 14) {
            controller.close();
            return;
          }
          chunksSent += 1;
          controller.enqueue(chunk);
        },
      });
      const worker = await loadWorker();
      const response = await worker.fetch(
        new Request("http://localhost/api/beam/conversion", {
          method: "POST",
          headers: { "content-type": "multipart/form-data; boundary=test" },
          body,
          duplex: "half",
        }),
        runtimeEnv(),
        runtimeContext(),
      );

      assert.equal(upstreamStarted, true);
      assert.equal(response.status, 413);
      assert.deepEqual(await response.json(), {
        error: "file_too_large",
        message: "Max audio size is 25 MB.",
      });
    },
  );
});

test("proxies job progress and finished audio", async () => {
  const requestedUrls = [];

  await withMockBeamFetch(
    async (input) => {
      const url = String(input);
      requestedUrls.push(url);

      if (url.endsWith("/jobs/svc_test")) {
        return Response.json({
          jobId: "svc_test",
          status: "processing",
          progress: 82,
          stage: "rvc_infer",
        });
      }

      return new Response(new Uint8Array([1, 2, 3]), {
        headers: { "content-type": "audio/mpeg" },
      });
    },
    async () => {
      const worker = await loadWorker();
      const jobResponse = await worker.fetch(
        new Request("http://localhost/api/beam/jobs/svc_test"),
        runtimeEnv(),
        runtimeContext(),
      );
      const resultResponse = await worker.fetch(
        new Request("http://localhost/api/beam/results/svc_test"),
        runtimeEnv(),
        runtimeContext(),
      );

      assert.deepEqual(await jobResponse.json(), {
        jobId: "svc_test",
        status: "processing",
        progress: 82,
        stage: "rvc_infer",
      });
      assert.equal(resultResponse.headers.get("content-type"), "audio/mpeg");
      assert.deepEqual(
        new Uint8Array(await resultResponse.arrayBuffer()),
        new Uint8Array([1, 2, 3]),
      );
      assert.deepEqual(requestedUrls, [
        "http://beam-svc.test/ai-convert/jobs/svc_test",
        "http://beam-svc.test/ai-convert/results/svc_test",
      ]);
    },
  );
});
