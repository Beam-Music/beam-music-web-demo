"use client";

import { useEffect, useRef, useState } from "react";
import type { CSSProperties, FormEvent } from "react";
import Image from "next/image";

type VoiceInfo = {
  voiceId: string;
  name: string;
  category: string;
  description?: string | null;
  language?: string[];
  voiceType?: string | null;
  hasIndex: boolean;
  recommendedUse?: string | null;
  qualityWarning?: string | null;
};

type VoiceListResponse = {
  voices: VoiceInfo[];
  total_count: number;
};

type ServiceHealth = {
  device?: string;
};

type MusicTrack = {
  id: string;
  title: string;
  artistName: string;
  duration: number | null;
  genre: string | null;
  artworkUrl: string | null;
  audioUrl: string;
};

type JobStatus = {
  jobId: string;
  status: "queued" | "processing" | "completed" | "failed";
  progress: number;
  stage?: string | null;
  error?: string | null;
};

type ConversionPhase =
  | "idle"
  | "preparing"
  | "queued"
  | "processing"
  | "completed"
  | "error";

type ConversionState = {
  phase: ConversionPhase;
  progress: number;
  stage: string;
  message?: string;
};

type SourceGender = "unknown" | "female" | "male";

const initialConversion: ConversionState = {
  phase: "idle",
  progress: 0,
  stage: "Ready",
};

const maxSourceBytes = 25 * 1024 * 1024;
const previewDuration = 15;
const pollIntervalMs = 1200;
const maxPollAttempts = 300;

const voiceColors = [
  "#ff4f9a",
  "#44a7ff",
  "#00a884",
  "#ff7043",
  "#ffd84d",
  "#7a68ee",
  "#ff8f1f",
  "#18a0ae",
  "#e54949",
];

const featuredVoiceColors: Record<string, string> = {
  taylor_swift_singer: "#ff4f9a",
  drake: "#44a7ff",
  ariana_grande: "#9d6fea",
  the_weeknd: "#ff7043",
  dua_lipa: "#00a884",
  lil_wayne: "#ffd84d",
  chris_martin: "#18a0ae",
};

const preferredVoiceOrder = [
  "taylor_swift_singer",
  "drake",
  "ariana_grande",
  "the_weeknd",
  "dua_lipa",
  "chris_martin",
  "lil_wayne",
];

const featureTiles = [
  ["Local models", "Every ready voice comes straight from Beam SVC"],
  ["Fast previews", "Render a focused 15-second result from each source"],
  ["Search tracks", "Find a playable 30-second source from the Deezer catalog"],
  ["Live progress", "Follow each separation, voice, mix, and encode stage"],
];

function formatDuration(seconds: number | null): string {
  if (!seconds || !Number.isFinite(seconds)) {
    return "--:--";
  }

  const minutes = Math.floor(seconds / 60);
  const remainder = Math.floor(seconds % 60);
  return `${minutes}:${String(remainder).padStart(2, "0")}`;
}

function audioFilename(track: MusicTrack): string {
  const safeName = `${track.artistName}-${track.title}`
    .normalize("NFKD")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);

  return `${safeName || `deezer-${track.id}`}.mp3`;
}

function voiceColor(voice: VoiceInfo, index: number): string {
  return featuredVoiceColors[voice.voiceId] ?? voiceColors[index % voiceColors.length];
}

function voiceTag(voice: VoiceInfo): string {
  const value = voice.recommendedUse ?? voice.category;
  return value.replaceAll("_", " ").toLowerCase();
}

function compareVoices(left: VoiceInfo, right: VoiceInfo): number {
  const leftIndex = preferredVoiceOrder.indexOf(left.voiceId);
  const rightIndex = preferredVoiceOrder.indexOf(right.voiceId);

  if (leftIndex >= 0 || rightIndex >= 0) {
    return (leftIndex < 0 ? Number.MAX_SAFE_INTEGER : leftIndex) -
      (rightIndex < 0 ? Number.MAX_SAFE_INTEGER : rightIndex);
  }

  return left.name.localeCompare(right.name);
}

function stageLabel(stage?: string | null): string {
  if (!stage) {
    return "Working";
  }

  if (stage.startsWith("chunk_")) {
    if (stage.endsWith("_demucs")) {
      return "Separating vocals";
    }
    if (stage.endsWith("_rvc")) {
      return "Shaping the voice";
    }
    if (stage.endsWith("_remix")) {
      return "Mixing the preview";
    }
    return "Analyzing the melody";
  }

  const labels: Record<string, string> = {
    queued: "Queued",
    preparing: "Preparing audio",
    converting: "Starting conversion",
    normalize: "Normalizing audio",
    trim: "Selecting preview",
    duration_probe: "Reading duration",
    demucs: "Separating vocals",
    rmvpe: "Analyzing melody",
    rvc_infer: "Shaping the voice",
    remix: "Mixing the preview",
    encode: "Encoding audio",
    output_read: "Finishing preview",
    completed: "Preview ready",
  };

  return labels[stage] ?? stage.replaceAll("_", " ");
}

async function responseMessage(
  response: Response,
  fallback: string,
): Promise<string> {
  try {
    const payload = (await response.json()) as {
      message?: unknown;
      error?: unknown;
    };

    if (typeof payload.message === "string") {
      return payload.message;
    }
    if (typeof payload.error === "string") {
      return payload.error;
    }
  } catch {
    // Audio and empty error bodies are handled by the fallback below.
  }

  return `${fallback} (${response.status})`;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function conversionErrorMessage(error: unknown): string {
  if (typeof error !== "string" || error.length === 0) {
    return "The voice conversion failed.";
  }
  if (error.includes("GPU is required")) {
    return "This voice service needs a GPU before it can render audio.";
  }
  if (error.includes("Command failed")) {
    return "The local voice model failed during inference. Try another voice or source.";
  }

  return error.length > 180 ? `${error.slice(0, 177)}...` : error;
}

export default function Home() {
  const [voices, setVoices] = useState<VoiceInfo[]>([]);
  const [selectedVoiceId, setSelectedVoiceId] = useState<string | null>(null);
  const [voiceLoadError, setVoiceLoadError] = useState<string | null>(null);
  const [isLoadingVoices, setIsLoadingVoices] = useState(true);
  const [voiceReloadKey, setVoiceReloadKey] = useState(0);
  const [serviceDevice, setServiceDevice] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<MusicTrack[]>([]);
  const [selectedTrack, setSelectedTrack] = useState<MusicTrack | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [sourceGender, setSourceGender] = useState<SourceGender>("unknown");
  const [conversion, setConversion] =
    useState<ConversionState>(initialConversion);
  const [resultUrl, setResultUrl] = useState<string | null>(null);
  const [resultVoiceId, setResultVoiceId] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement>(null);
  const resultUrlRef = useRef<string | null>(null);
  const conversionAbortRef = useRef<AbortController | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);

  const selectedVoice =
    voices.find((voice) => voice.voiceId === selectedVoiceId) ?? null;
  const selectedVoiceIndex = selectedVoice
    ? voices.findIndex((voice) => voice.voiceId === selectedVoice.voiceId)
    : 0;
  const selectedColor = selectedVoice
    ? voiceColor(selectedVoice, selectedVoiceIndex)
    : voiceColors[0];
  const sourceName = selectedTrack?.title ?? "Choose a track";
  const hasCurrentResult =
    Boolean(resultUrl) && resultVoiceId === selectedVoiceId;
  const playbackUrl = hasCurrentResult ? resultUrl : selectedTrack?.audioUrl;
  const isConverting = ["preparing", "queued", "processing"].includes(
    conversion.phase,
  );

  const releaseResult = () => {
    audioRef.current?.pause();

    if (resultUrlRef.current) {
      URL.revokeObjectURL(resultUrlRef.current);
      resultUrlRef.current = null;
    }

    setResultUrl(null);
    setResultVoiceId(null);
  };

  const cancelActiveConversion = () => {
    conversionAbortRef.current?.abort();
    conversionAbortRef.current = null;
  };

  useEffect(() => {
    const controller = new AbortController();

    const loadVoices = async () => {
      setIsLoadingVoices(true);
      setVoiceLoadError(null);

      try {
        const [response, healthResponse] = await Promise.all([
          fetch("/api/beam/voices", {
            cache: "no-store",
            signal: controller.signal,
          }),
          fetch("/api/beam/health", {
            cache: "no-store",
            signal: controller.signal,
          }).catch(() => null),
        ]);

        if (!response.ok) {
          throw new Error(
            await responseMessage(response, "Could not load local voices"),
          );
        }

        const payload = (await response.json()) as VoiceListResponse;
        if (healthResponse?.ok) {
          const health = (await healthResponse.json()) as ServiceHealth;
          setServiceDevice(
            typeof health.device === "string" ? health.device : null,
          );
        } else {
          setServiceDevice(null);
        }
        const availableVoices = Array.isArray(payload.voices)
          ? payload.voices.filter(
              (voice) =>
                typeof voice.voiceId === "string" &&
                typeof voice.name === "string",
            ).sort(compareVoices)
          : [];

        if (availableVoices.length === 0) {
          throw new Error("The local service has no registered voices.");
        }

        setVoices(availableVoices);
        setSelectedVoiceId((current) =>
          availableVoices.some((voice) => voice.voiceId === current)
            ? current
            : availableVoices[0].voiceId,
        );
      } catch (error) {
        if (!controller.signal.aborted) {
          setVoices([]);
          setSelectedVoiceId(null);
          setServiceDevice(null);
          setVoiceLoadError(
            error instanceof Error
              ? error.message
              : "Could not load local voices.",
          );
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsLoadingVoices(false);
        }
      }
    };

    void loadVoices();
    return () => controller.abort();
  }, [voiceReloadKey]);

  useEffect(() => {
    return () => {
      conversionAbortRef.current?.abort();
      searchAbortRef.current?.abort();
      if (resultUrlRef.current) {
        URL.revokeObjectURL(resultUrlRef.current);
      }
    };
  }, []);

  const chooseVoice = (voiceId: string) => {
    if (isConverting || voiceId === selectedVoiceId) {
      return;
    }

    cancelActiveConversion();
    releaseResult();
    setConversion(initialConversion);
    setSelectedVoiceId(voiceId);
  };

  const searchTracks = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const query = searchQuery.trim();
    if (!query || isSearching || isConverting) {
      return;
    }

    searchAbortRef.current?.abort();
    const controller = new AbortController();
    searchAbortRef.current = controller;
    setIsSearching(true);
    setSearchError(null);
    setHasSearched(true);

    try {
      const response = await fetch(
        `/api/music/search?q=${encodeURIComponent(query)}&limit=8`,
        { cache: "no-store", signal: controller.signal },
      );

      if (!response.ok) {
        throw new Error(
          await responseMessage(response, "Could not search the music catalog"),
        );
      }

      const payload = (await response.json()) as { tracks?: unknown };
      const tracks = Array.isArray(payload.tracks)
        ? payload.tracks.filter(
            (track): track is MusicTrack =>
              Boolean(track) &&
              typeof track === "object" &&
              typeof (track as MusicTrack).id === "string" &&
              typeof (track as MusicTrack).title === "string" &&
              typeof (track as MusicTrack).artistName === "string" &&
              typeof (track as MusicTrack).audioUrl === "string",
          )
        : [];

      setSearchResults(tracks);
    } catch (error) {
      if (!controller.signal.aborted) {
        setSearchResults([]);
        setSearchError(
          error instanceof Error
            ? error.message
            : "Could not search the music catalog.",
        );
      }
    } finally {
      if (!controller.signal.aborted) {
        setIsSearching(false);
      }
      if (searchAbortRef.current === controller) {
        searchAbortRef.current = null;
      }
    }
  };

  const chooseTrack = (track: MusicTrack) => {
    if (isConverting || track.id === selectedTrack?.id) {
      return;
    }

    cancelActiveConversion();
    releaseResult();
    setSelectedTrack(track);
    setSourceGender("unknown");
    setConversion(initialConversion);
  };

  const startConversion = async () => {
    if (!selectedVoice || !selectedTrack || isConverting) {
      return;
    }

    cancelActiveConversion();
    releaseResult();

    const controller = new AbortController();
    conversionAbortRef.current = controller;
    const voiceId = selectedVoice.voiceId;

    setConversion({
      phase: "preparing",
      progress: 2,
      stage: "Preparing audio",
    });

    try {
      audioRef.current?.pause();
      const sourceResponse = await fetch(selectedTrack.audioUrl, {
        cache: "no-store",
        signal: controller.signal,
      });

      if (!sourceResponse.ok) {
        throw new Error(
          await responseMessage(sourceResponse, "Could not read the selected track"),
        );
      }

      const sourceLength = Number(sourceResponse.headers.get("content-length") ?? 0);
      if (Number.isFinite(sourceLength) && sourceLength > maxSourceBytes) {
        throw new Error(
          "This track is too large for a local preview. Choose a shorter track.",
        );
      }

      const audioBlob = await sourceResponse.blob();
      if (audioBlob.size === 0) {
        throw new Error("The selected track returned an empty audio stream.");
      }
      if (audioBlob.size > maxSourceBytes) {
        throw new Error(
          "This track is too large for a local preview. Choose a shorter track.",
        );
      }

      const filename = audioFilename(selectedTrack);

      if (controller.signal.aborted) {
        return;
      }

      const formData = new FormData();
      formData.append("source_audio", audioBlob, filename);
      formData.append("voiceId", voiceId);
      if (selectedVoice.voiceType) {
        formData.append("voiceType", selectedVoice.voiceType);
      }
      formData.append("source_gender", sourceGender);
      formData.append("language", selectedVoice.language?.[0] ?? "en");
      formData.append("preserve_melody", "true");
      formData.append("mix_with_instrumental", "true");
      formData.append("output_format", "mp3");
      formData.append("trim_start", "0");
      formData.append("trim_duration", String(previewDuration));
      if (serviceDevice === "cpu") {
        formData.append("index_ratio", "0");
      }
      formData.append("return_job", "true");

      const conversionResponse = await fetch("/api/beam/conversion", {
        method: "POST",
        body: formData,
        signal: controller.signal,
      });

      if (!conversionResponse.ok) {
        throw new Error(
          await responseMessage(
            conversionResponse,
            "The voice conversion could not start",
          ),
        );
      }

      const accepted = (await conversionResponse.json()) as {
        jobId?: unknown;
      };

      if (typeof accepted.jobId !== "string") {
        throw new Error("The voice service returned an invalid job.");
      }

      setConversion({
        phase: "queued",
        progress: 5,
        stage: "Queued",
      });

      for (let attempt = 0; attempt < maxPollAttempts; attempt += 1) {
        await wait(pollIntervalMs);

        if (controller.signal.aborted) {
          return;
        }

        const jobResponse = await fetch(
          `/api/beam/jobs/${encodeURIComponent(accepted.jobId)}`,
          {
            cache: "no-store",
            signal: controller.signal,
          },
        );

        if (!jobResponse.ok) {
          throw new Error(
            await responseMessage(jobResponse, "Could not read render progress"),
          );
        }

        const job = (await jobResponse.json()) as JobStatus;
        if (job.status === "failed") {
          throw new Error(conversionErrorMessage(job.error));
        }

        if (job.status === "completed") {
          const resultResponse = await fetch(
            `/api/beam/results/${encodeURIComponent(accepted.jobId)}`,
            { cache: "no-store", signal: controller.signal },
          );

          if (!resultResponse.ok) {
            throw new Error(
              await responseMessage(
                resultResponse,
                "Could not load the finished preview",
              ),
            );
          }

          const resultBlob = await resultResponse.blob();
          if (resultBlob.size === 0) {
            throw new Error("The finished preview was empty.");
          }

          const objectUrl = URL.createObjectURL(resultBlob);
          resultUrlRef.current = objectUrl;
          setResultUrl(objectUrl);
          setResultVoiceId(voiceId);
          setConversion({
            phase: "completed",
            progress: 100,
            stage: "Preview ready",
          });
          return;
        }

        setConversion({
          phase: job.status === "queued" ? "queued" : "processing",
          progress: Math.max(5, Math.min(job.progress ?? 5, 99)),
          stage: stageLabel(job.stage),
        });
      }

      throw new Error("The preview took too long. Please try again.");
    } catch (error) {
      if (!controller.signal.aborted) {
        setConversion({
          phase: "error",
          progress: 0,
          stage: "Conversion failed",
          message:
            error instanceof Error
              ? error.message
              : "The voice conversion failed.",
        });
      }
    } finally {
      if (conversionAbortRef.current === controller) {
        conversionAbortRef.current = null;
      }
    }
  };

  const handlePrimaryAction = () => {
    void startConversion();
  };

  const actionLabel = isConverting
    ? `Beaming ${conversion.progress}%`
    : hasCurrentResult
      ? "Beam again"
      : "Beam this voice";

  const audioStatus = voiceLoadError
    ? "Local voice service unavailable"
    : isLoadingVoices
      ? "Connecting to local voice service"
      : conversion.phase === "error"
        ? (conversion.message ?? "Conversion failed")
        : isConverting
          ? `${conversion.stage} · ${conversion.progress}%`
          : hasCurrentResult
            ? `${previewDuration}-second preview ready`
            : selectedTrack
              ? "Source ready to preview and render"
              : "Search and choose a track";

  return (
    <main className="min-h-screen overflow-hidden bg-[#fff8ef] text-[#1c1733]">
      <section className="hero-shell">
        <div className="hero-glow hero-glow-one" />
        <div className="hero-glow hero-glow-two" />
        <nav className="topbar" aria-label="Main navigation">
          <a className="brand" href="#top" aria-label="Beam Music home">
            <span className="brand-mark">BM</span>
            <span>Beam Music</span>
          </a>
          <span
            className={
              voiceLoadError
                ? "service-pill service-pill-error"
                : "service-pill"
            }
          >
            <span aria-hidden="true" />
            {isLoadingVoices
              ? "Connecting"
              : voiceLoadError
                ? "Service offline"
                : `${voices.length} voices ready`}
          </span>
        </nav>

        <div className="hero-grid" id="top">
          <div className="hero-copy">
            <h1>Play your favorite song with anyone&apos;s voice.</h1>
            <p className="hero-subtitle">
              Pick a track, choose a local voice model, and Beam Music renders
              a focused preview through Beam SVC.
            </p>
            <div className="hero-actions">
              <button
                className="primary-button"
                type="button"
                onClick={handlePrimaryAction}
                disabled={!selectedVoice || !selectedTrack || isConverting}
                aria-busy={isConverting}
              >
                {actionLabel}
              </button>
              <a className="secondary-button" href="#voices">
                Browse voices
              </a>
            </div>

            <section
              className="quick-studio"
              aria-label="Beam Music quick controls"
            >
              <div className="control-panel song-panel" aria-label="Choose track">
                <div className="panel-header compact-header">
                  <span>1</span>
                  <div>
                    <h3>Choose a track</h3>
                    <p>
                      {selectedTrack
                        ? `${selectedTrack.title} · ${selectedTrack.artistName}`
                        : "Search the Deezer catalog"}
                    </p>
                  </div>
                </div>

                <form className="track-search" onSubmit={searchTracks}>
                  <label className="sr-only" htmlFor="track-search">
                    Search by song or artist
                  </label>
                  <input
                    id="track-search"
                    type="search"
                    value={searchQuery}
                    placeholder="Song or artist"
                    autoComplete="off"
                    disabled={isConverting}
                    onChange={(event) => setSearchQuery(event.target.value)}
                  />
                  <button
                    type="submit"
                    disabled={!searchQuery.trim() || isSearching || isConverting}
                  >
                    {isSearching ? "Searching" : "Search"}
                  </button>
                </form>

                <div
                  className="track-results"
                  aria-label="Track search results"
                  aria-busy={isSearching}
                  aria-live="polite"
                >
                  {isSearching ? (
                    <p className="track-search-status" role="status">
                      Searching Deezer...
                    </p>
                  ) : searchError ? (
                    <p className="track-search-status track-search-error" role="alert">
                      {searchError}
                    </p>
                  ) : searchResults.length > 0 ? (
                    searchResults.map((track) => (
                      <button
                        key={track.id}
                        type="button"
                        className={
                          track.id === selectedTrack?.id
                            ? "track-option selected"
                            : "track-option"
                        }
                        aria-pressed={track.id === selectedTrack?.id}
                        onClick={() => chooseTrack(track)}
                        disabled={isConverting}
                      >
                        <span className="track-artwork" aria-hidden="true">
                          {track.artworkUrl ? (
                            <Image
                              src={track.artworkUrl}
                              alt=""
                              width={48}
                              height={48}
                              unoptimized
                            />
                          ) : (
                            <span>BM</span>
                          )}
                        </span>
                        <span className="track-copy">
                          <strong>{track.title}</strong>
                          <small>
                            {track.artistName}
                            {track.genre ? ` · ${track.genre}` : ""}
                          </small>
                        </span>
                        <time>{formatDuration(track.duration)}</time>
                      </button>
                    ))
                  ) : hasSearched ? (
                    <p className="track-search-status">No playable tracks found.</p>
                  ) : (
                    <p className="track-search-status">
                      Search for a song or artist to begin.
                    </p>
                  )}
                </div>

                <label className="source-gender">
                  <span>Source voice</span>
                  <select
                    value={sourceGender}
                    disabled={isConverting}
                    onChange={(event) => {
                      cancelActiveConversion();
                      releaseResult();
                      setConversion(initialConversion);
                      setSourceGender(event.target.value as SourceGender);
                    }}
                  >
                    <option value="unknown">Auto</option>
                    <option value="female">Woman</option>
                    <option value="male">Man</option>
                  </select>
                </label>
              </div>

              <div
                className="control-panel voice-panel"
                id="voices"
                aria-label="Choose voice"
              >
                <div className="panel-header compact-header">
                  <span>2</span>
                  <div>
                    <h3>Choose a voice</h3>
                    <p>
                      {isLoadingVoices
                        ? "Reading local models"
                        : voiceLoadError
                          ? "Connection needed"
                          : `${voices.length} models from Beam SVC`}
                    </p>
                  </div>
                </div>

                {isLoadingVoices ? (
                  <div className="voice-loading" role="status">
                    Loading voices...
                  </div>
                ) : voiceLoadError ? (
                  <div className="service-error" role="alert">
                    <p>{voiceLoadError}</p>
                    <button
                      type="button"
                      onClick={() => setVoiceReloadKey((value) => value + 1)}
                    >
                      Retry
                    </button>
                  </div>
                ) : (
                  <div className="voice-list">
                    {voices.map((voice, index) => {
                      const color = voiceColor(voice, index);
                      return (
                        <button
                          key={voice.voiceId}
                          type="button"
                          className={
                            voice.voiceId === selectedVoiceId
                              ? "voice-option selected"
                              : "voice-option"
                          }
                          onClick={() => chooseVoice(voice.voiceId)}
                          disabled={isConverting}
                          style={{ "--voice": color } as CSSProperties}
                          aria-pressed={voice.voiceId === selectedVoiceId}
                          aria-label={[
                            voice.name,
                            voiceTag(voice),
                            voice.qualityWarning,
                          ]
                            .filter(Boolean)
                            .join(". ")}
                          title={voice.qualityWarning ?? voice.description ?? undefined}
                        >
                          <span className="voice-swatch" />
                          <span>
                            <strong>{voice.name}</strong>
                            <small>
                              {voice.qualityWarning
                                ? "Rap-focused model"
                                : voiceTag(voice)}
                            </small>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>
          </div>

          <section
            className="stage-card"
            aria-label="Beam Music voice preview player"
          >
            <div
              className="record-wrap"
              style={{ "--voice": selectedColor } as CSSProperties}
            >
              <div className="record">
                <div className="record-label">
                  <span>{selectedVoice?.name.split(" ")[0] ?? "Beam"}</span>
                  <strong>{sourceName}</strong>
                </div>
              </div>
              <div className="tone-arm" />
            </div>
            <div className="player-panel">
              <div>
                <p className="panel-kicker">Now beaming</p>
                <h2>{sourceName}</h2>
                <p>
                  {selectedVoice
                    ? `with ${selectedVoice.name}'s voice`
                    : "waiting for local voices"}
                </p>
                <p
                  className={
                    conversion.phase === "error"
                      ? "audio-status audio-status-error"
                      : "audio-status"
                  }
                  aria-live="polite"
                >
                  {audioStatus}
                </p>
              </div>
              <button
                className="play-button"
                type="button"
                onClick={handlePrimaryAction}
                disabled={!selectedVoice || !selectedTrack || isConverting}
                aria-busy={isConverting}
              >
                {actionLabel}
              </button>
            </div>
            {isConverting ? (
              <div
                className="conversion-progress"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={conversion.progress}
                aria-label={conversion.stage}
              >
                <span style={{ width: `${conversion.progress}%` }} />
              </div>
            ) : null}
            <div
              className={playbackUrl ? "media-controls" : "media-controls empty"}
            >
              <div className="media-controls-label">
                <span>{hasCurrentResult ? "Voice preview" : "Source preview"}</span>
                <strong>
                  {hasCurrentResult
                    ? `${selectedVoice?.name ?? "Beam"} · ${previewDuration}s`
                    : selectedTrack
                      ? selectedTrack.artistName
                      : "Select a track"}
                </strong>
              </div>
              {playbackUrl ? (
                <audio
                  key={playbackUrl}
                  ref={audioRef}
                  src={playbackUrl}
                  controls
                  controlsList="nodownload noplaybackrate"
                  preload="metadata"
                  aria-label={
                    hasCurrentResult
                      ? `${sourceName} voice preview`
                      : `${selectedTrack?.title ?? sourceName} by ${selectedTrack?.artistName ?? "Beam"}`
                  }
                />
              ) : (
                <span className="media-controls-empty">
                  Search and select a track to enable playback.
                </span>
              )}
            </div>
          </section>
        </div>
      </section>

      <section className="preview-band" id="preview">
        <div className="preview-layout">
          <figure className="future-art">
            <Image
              src="/future-ui-portal.png"
              alt="A neon vinyl record transforming into a futuristic music video portal"
              width={1024}
              height={1536}
              unoptimized
            />
          </figure>
          <div>
            <p className="eyebrow">From local to limitless</p>
            <h2>A real voice pipeline today, a full studio tomorrow.</h2>
            <p className="preview-copy">
              Beam now reads live models, renders short previews, and plays the
              result in one flow. The same pipeline can grow into full tracks,
              saved versions, and generated music videos.
            </p>
            <div className="feature-grid">
              {featureTiles.map(([title, copy]) => (
                <article key={title}>
                  <h3>{title}</h3>
                  <p>{copy}</p>
                </article>
              ))}
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
