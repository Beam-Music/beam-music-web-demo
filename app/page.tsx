"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";

const voices = [
  {
    name: "Taylor Swift",
    tag: "bright pop",
    color: "#ff4f9a",
    sample: "Sparkly, intimate, stadium-ready",
  },
  {
    name: "Drake",
    tag: "melodic rap",
    color: "#44a7ff",
    sample: "Low-key, smooth, late-night",
  },
  {
    name: "Ariana Grande",
    tag: "vocal runs",
    color: "#a77bff",
    sample: "Airy highs with big harmonies",
  },
  {
    name: "The Weeknd",
    tag: "neon soul",
    color: "#ff7043",
    sample: "Cinematic, glossy, dramatic",
  },
  {
    name: "Aretha Franklin",
    tag: "soul legend",
    color: "#00b894",
    sample: "Powerful, warm, timeless",
  },
  {
    name: "Billie Eilish",
    tag: "whisper pop",
    color: "#7bd66f",
    sample: "Close, moody, textured",
  },
  {
    name: "Bad Bunny",
    tag: "reggaeton",
    color: "#ffd84d",
    sample: "Bouncy, bold, festival energy",
  },
];

const demoSongs = [
  "Blank Space",
  "Blinding Lights",
  "Cruel Summer",
  "Snooze",
  "As It Was",
];

const featureTiles = [
  ["Any song", "Bring in a track from anywhere"],
  ["Any voice", "Pick a model, clone, or collaboration"],
  ["New videos", "Generate music videos that do not exist yet"],
  ["Full drops", "Package the song, video, and share link together"],
];

const audioSources: Record<string, Record<string, string>> = {
  "Blank Space": {
    "Taylor Swift": "/audio/blank-space-original.mp3",
    "The Weeknd": "/audio/blank-space-weeknd-preview.wav",
  },
};

const panicNotes = [
  "Finding vocals...",
  "Retuning the moon",
  "Calling the producer",
  "Teaching the beat feelings",
  "Borrowing a tiny fog machine",
  "Almost definitely rendering",
];

export default function Home() {
  const [selectedVoice, setSelectedVoice] = useState(voices[0]);
  const [song, setSong] = useState(demoSongs[0]);
  const [isPlaying, setIsPlaying] = useState(false);
  const [panicActive, setPanicActive] = useState(false);
  const audioRef = useRef<HTMLAudioElement>(null);
  const panicTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const audioSrc = audioSources[song]?.[selectedVoice.name] ?? null;
  const audioStatus = audioSrc
    ? "Real demo audio loaded"
    : "Studio intern panic button ready";

  useEffect(() => {
    setIsPlaying(false);
  }, [audioSrc]);

  useEffect(() => {
    if (!audioSrc || !audioRef.current) {
      return;
    }

    if (isPlaying) {
      void audioRef.current.play().catch(() => setIsPlaying(false));
    } else {
      audioRef.current.pause();
    }
  }, [audioSrc, isPlaying]);

  useEffect(() => {
    return () => {
      if (panicTimerRef.current) {
        clearTimeout(panicTimerRef.current);
      }
    };
  }, []);

  const triggerPanic = () => {
    if (panicTimerRef.current) {
      clearTimeout(panicTimerRef.current);
    }

    setIsPlaying(false);
    setPanicActive(false);
    window.setTimeout(() => setPanicActive(true), 20);
    panicTimerRef.current = window.setTimeout(() => {
      setPanicActive(false);
    }, 3600);
  };

  const togglePlayback = () => {
    if (!audioSrc) {
      triggerPanic();
      return;
    }

    setPanicActive(false);
    setIsPlaying((value) => !value);
  };

  const bars = useMemo(
    () =>
      Array.from({ length: 18 }, (_, index) => {
        const offset = (index * 13 + song.length * 5 + selectedVoice.name.length) % 64;
        return 28 + offset;
      }),
    [song, selectedVoice.name],
  );

  return (
    <main
      className={`min-h-screen overflow-hidden bg-[#fff8ef] text-[#1c1733] ${
        panicActive ? "panic-mode" : ""
      }`}
    >
      <section className="hero-shell">
        <div className="hero-glow hero-glow-one" />
        <div className="hero-glow hero-glow-two" />
        <div className="panic-overlay" aria-live="polite" aria-hidden={!panicActive}>
          <div className="panic-banner">Not Safe For Demo, Stick to Taylor Swift &amp; The Weekend</div>
          {panicNotes.map((note, index) => (
            <span
              className="panic-note"
              key={note}
              style={{ "--note": index } as CSSProperties}
            >
              {note}
            </span>
          ))}
        </div>
        <nav className="topbar" aria-label="Main navigation">
          <a className="brand" href="#top" aria-label="Beam Music home">
            <span className="brand-mark">BM</span>
            <span>Beam Music</span>
          </a>
        </nav>

        <div className="hero-grid" id="top">
          <div className="hero-copy">
            <h1>Play your favorite song with anyone's voice.</h1>
            <p className="hero-subtitle">
              Pick a track, choose an artist voice, and Beam Music mocks up the
              remix booth where your next impossible cover comes to life.
            </p>
            <div className="hero-actions">
              <button
                className="primary-button"
                type="button"
                onClick={togglePlayback}
              >
                {isPlaying ? "Pause preview" : "Play preview"}
              </button>
              <a className="secondary-button" href="#voices">
                Browse voices
              </a>
            </div>

            <section className="quick-studio" aria-label="Beam Music quick controls">
              <div className="control-panel song-panel" aria-label="Choose song">
                <div className="panel-header compact-header">
                  <span>1</span>
                  <div>
                    <h3>Pick a song</h3>
                    <p>Choose a demo track or type your own.</p>
                  </div>
                </div>
                <label className="field-label" htmlFor="song-input">
                  Song title
                </label>
                <input
                  id="song-input"
                  value={song}
                  onChange={(event) => setSong(event.target.value)}
                  placeholder="Type any song"
                />
                <div className="song-chips" aria-label="Demo songs">
                  {demoSongs.map((demoSong) => (
                    <button
                      key={demoSong}
                      type="button"
                      className={song === demoSong ? "chip active" : "chip"}
                      onClick={() => setSong(demoSong)}
                    >
                      {demoSong}
                    </button>
                  ))}
                </div>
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
                    <p>Artist presets for the hackathon mockup.</p>
                  </div>
                </div>
                <div className="voice-list">
                  {voices.map((voice) => (
                    <button
                      key={voice.name}
                      type="button"
                      className={
                        voice.name === selectedVoice.name
                          ? "voice-option selected"
                          : "voice-option"
                      }
                      onClick={() => setSelectedVoice(voice)}
                      style={{ "--voice": voice.color } as CSSProperties}
                      aria-pressed={voice.name === selectedVoice.name}
                    >
                      <span className="voice-swatch" />
                      <span>
                        <strong>{voice.name}</strong>
                        <small>{voice.tag}</small>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </section>
          </div>

          <section
            className={`stage-card ${panicActive ? "stage-card-panic" : ""}`}
            aria-label="Beam Music player demo"
          >
            <div className="record-wrap" style={{ "--voice": selectedVoice.color } as CSSProperties}>
              <div className="record">
                <div className="record-label">
                  <span>{selectedVoice.name.split(" ")[0]}</span>
                  <strong>{song}</strong>
                </div>
              </div>
              <div className="tone-arm" />
            </div>
            <div className="player-panel">
              <div>
                <p className="panel-kicker">Now beaming</p>
                <h2>{song}</h2>
                <p>with {selectedVoice.name}'s voice</p>
                <p className="audio-status">{audioStatus}</p>
              </div>
              <audio
                ref={audioRef}
                src={audioSrc ?? undefined}
                preload="auto"
                onEnded={() => setIsPlaying(false)}
              />
              <button
                className="play-button"
                type="button"
                onClick={togglePlayback}
                aria-pressed={isPlaying}
              >
                {isPlaying ? "Pause preview" : "Play preview"}
              </button>
            </div>
            <div className="waveform" aria-hidden="true">
              {bars.map((height, index) => (
                <span
                  key={index}
                  style={{
                    height: `${height}%`,
                    backgroundColor:
                      index % 3 === 0 ? selectedVoice.color : undefined,
                  }}
                />
              ))}
            </div>
          </section>
        </div>
      </section>

      <section className="preview-band" id="preview">
        <div className="preview-layout">
          <div className="phone-frame">
            <div className="phone-screen">
              <p className="panel-kicker">Cover preview</p>
              <h2>{selectedVoice.name}</h2>
              <p className="phone-song">{song || "Your song"}</p>
              <div className="mini-album" style={{ "--voice": selectedVoice.color } as CSSProperties}>
                <span />
                <span />
                <span />
              </div>
              <p>{selectedVoice.sample}</p>
            </div>
          </div>
          <div>
            <p className="eyebrow">Future UI</p>
            <h2>From a few covers today to anything tomorrow.</h2>
            <p className="preview-copy">
              Today we have a few songs and voices working so people can feel
              the magic fast. The next version lets you pull in any song, beam
              it through any voice, and create music videos that do not exist
              yet.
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
