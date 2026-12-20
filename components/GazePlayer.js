"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { prefersReducedMotion, useLatest } from "../lib/hooks";
import { drawHeatmap } from "../lib/saliency";
import { revealMask, traceAt, TRACE_ROWS, TYPE_LABEL } from "../lib/scanpath";

// Playback of the predicted first 3 seconds: numbered fixations and the jumps between them
// appear over the design, the gaze map builds up where the eyes have been, and a timeline shows
// what kind of element each moment is spent on. Plays once when it scrolls into view.
//
// compact (phones): everything you control sits in one screen with the picture. One strip right
// under the design (play, scrubber, clock), one row of switches (heatmap, zoom, speed), and a
// stepper that walks through the fixations one by one. The full list and the timeline fold away.
const WINDOW = 3000;
const BIN = 100;
const secs = (ms) => (ms / 1000).toFixed(2) + "s";

export default function GazePlayer({ preview, saliency, path, heat, onHeat, cta, compact = false }) {
  const end = WINDOW;
  // Only ever rendered in the browser (it needs an analysis), so reading the media query here is safe.
  // With reduced motion the playback starts at its final frame instead of playing.
  const [t, setT] = useState(() => (prefersReducedMotion() ? end : 0));
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(0.5);
  // Phones: a landscape screenshot is tiny at screen width, so it can be viewed at 2.2x and panned.
  const [zoom, setZoom] = useState(false);
  const [started, setStarted] = useState(prefersReducedMotion);
  const stage = useRef(null);
  const canvas = useRef(null);
  const mask = useRef(null);
  const speedRef = useLatest(speed);

  // A new design resets the playback. Adjusting state during render avoids a flash of the old one.
  const [shownPath, setShownPath] = useState(path);
  if (path !== shownPath) {
    const reduce = prefersReducedMotion();
    setShownPath(path);
    setPlaying(false);
    setStarted(reduce);
    setT(reduce ? end : 0);
  }

  // Wait for the viewport, then play once.
  useEffect(() => {
    if (prefersReducedMotion()) return;
    const seen = new IntersectionObserver(
      (e) => {
        if (!e[0].isIntersecting) return;
        seen.disconnect();
        setStarted(true);
        setPlaying(true);
      },
      { threshold: 0.5 }
    );
    seen.observe(stage.current);
    return () => seen.disconnect();
  }, [path]);

  // Clock. Each frame advances by at most 50ms of real time, so a frame stalled by the page
  // (the brain viewer loading, for example) slows playback down instead of skipping ahead.
  const clock = useRef(t);
  useLayoutEffect(() => {
    clock.current = t;
  }, [t]);
  useEffect(() => {
    if (!playing) return;
    let frame,
      last = performance.now();
    const tick = (now) => {
      const dt = Math.min(50, now - last);
      last = now;
      const next = Math.min(end, clock.current + dt * speedRef.current);
      clock.current = next;
      setT(next);
      if (next >= end) setPlaying(false);
      else frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, end, speedRef]);

  // Gaze map: only where the eyes have been, complete at the end.
  useEffect(() => {
    if (!heat || !canvas.current) return;
    if (t >= end) drawHeatmap(canvas.current, saliency);
    else drawHeatmap(canvas.current, saliency, (mask.current = revealMask(saliency, path, t, mask.current)));
  }, [t, heat, saliency, path, end]);

  // Timeline: share of each 100 ms bin spent on each kind of element, sampled four times per bin.
  const trace = useMemo(() => {
    const bins = WINDOW / BIN;
    return TRACE_ROWS.map(([key]) =>
      Array.from({ length: bins }, (_, b) => {
        let v = 0;
        for (let k = 0; k < 4; k++) v += traceAt(path, b * BIN + (k + 0.5) * (BIN / 4))[key];
        return v / 4;
      })
    );
  }, [path]);

  const fx = path.fixations;
  const current = fx.find((f) => t >= f.start - f.saccade && t < f.end);
  const shown = fx.filter((f) => t >= f.start || t >= end);
  const aspect = saliency.h / saliency.w;
  const H = 1000 * aspect;
  const seek = (ms) => {
    setPlaying(false);
    setStarted(true);
    setT(Math.max(0, Math.min(end, ms)));
  };
  const toggle = () => {
    setStarted(true);
    if (playing) return setPlaying(false);
    if (t >= end) setT(0);
    setPlaying(true);
  };
  const nowBin = Math.min(WINDOW / BIN - 1, Math.floor(t / BIN));

  // While zoomed, keep the current fixation in view.
  const focus = current ? current.i : -1;
  useEffect(() => {
    const el = stage.current;
    if (!zoom || !el || focus < 0) return;
    const left = fx[focus].x * el.scrollWidth - el.clientWidth / 2;
    el.scrollTo({ left, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }, [zoom, focus, fx]);

  // The jump in progress, drawn as a growing line.
  let jump = null;
  if (current && t < current.start && current.i > 0) {
    const a = fx[current.i - 1];
    const k = (t - (current.start - current.saccade)) / current.saccade;
    jump = {
      x1: a.x * 1000,
      y1: a.y * H,
      x2: (a.x + (current.x - a.x) * k) * 1000,
      y2: (a.y + (current.y - a.y) * k) * H,
    };
  }

  const lanes = (
    <div className="lanes" aria-hidden="true">
      {fx.map((f) => (
        <span
          key={f.i}
          className={`${f.type} ${current === f ? "now" : ""} ${t >= f.start ? "past" : ""}`}
          style={{ left: `${(f.start / WINDOW) * 100}%`, width: `${(f.dur / WINDOW) * 100}%` }}
        >
          {f.dur > 230 ? f.i + 1 : ""}
        </span>
      ))}
      <i className="head" style={{ left: `${(t / WINDOW) * 100}%` }} />
    </div>
  );
  const scrubber = (
    <div className="scrub">
      {lanes}
      <input
        type="range"
        min="0"
        max={end}
        step="10"
        value={Math.round(t)}
        onChange={(e) => seek(+e.target.value)}
        aria-label="Playback position"
      />
    </div>
  );
  const detail = (
    <div className="gaze-detail">
      <section className="seq">
        <h4>Fixation sequence</h4>
        <ol>
          {fx.map((f) => (
            <li
              key={f.i}
              className={`${current === f && t < end ? "now" : ""} ${t < f.start && t < end ? "later" : ""}`}
            >
              <button type="button" onClick={() => seek(f.start)}>
                <span className="n">{String(f.i + 1).padStart(2, "0")}</span>
                <span className="what">
                  <b>{TYPE_LABEL[f.type]}</b>
                  {f.zone}
                </span>
                <span className="when">
                  {secs(f.start)}
                  <em>{f.dur}ms</em>
                </span>
              </button>
            </li>
          ))}
        </ol>
      </section>
      <section className="trace">
        <h4>What each moment is spent on</h4>
        <div className="raster" style={{ "--bins": WINDOW / BIN }}>
          {TRACE_ROWS.map(([key, label], r) => (
            <div key={key} className="raster-row">
              <span>{label}</span>
              <div className="cells">
                {trace[r].map((v, b) => (
                  <i
                    key={b}
                    className={b === nowBin && t < end && started ? "cur" : ""}
                    style={
                      b * BIN < t && v > 0.05 ? { background: "var(--lime)", opacity: 0.25 + 0.75 * v } : undefined
                    }
                  />
                ))}
              </div>
            </div>
          ))}
          <div className="raster-axis">
            <span />
            <div>
              <em>0s</em>
              <em>1s</em>
              <em>2s</em>
              <em>3s</em>
            </div>
          </div>
        </div>
        <p className="how">
          Derived from the predicted fixations: what each one lands on, and when the eyes are jumping. It shows time,
          not effort or brain activity.
        </p>
      </section>
    </div>
  );

  return (
    <>
      <div className="attn-view">
        <div className={`attn-stage ${zoom ? "zoomed" : ""}`} ref={stage}>
          <div className="shot ready gaze">
            <img src={preview} alt="Uploaded design" />
            {heat && <canvas ref={canvas} className="heat" />}
            <svg className="gaze-lines" viewBox={`0 0 1000 ${H}`} preserveAspectRatio="none" aria-hidden="true">
              {shown.slice(1).map((f) => {
                const a = fx[f.i - 1];
                return (
                  <g key={f.i}>
                    <line x1={a.x * 1000} y1={a.y * H} x2={f.x * 1000} y2={f.y * H} className="under" />
                    <line x1={a.x * 1000} y1={a.y * H} x2={f.x * 1000} y2={f.y * H} />
                  </g>
                );
              })}
              {jump && (
                <g>
                  <line {...jump} className="under" />
                  <line {...jump} className="live" />
                </g>
              )}
            </svg>
            {shown.map((f) => {
              const now = current === f && t >= f.start && t < end;
              const size = 22 + Math.round((22 * (f.dur - 190)) / 210);
              return (
                <button
                  key={f.i}
                  type="button"
                  className={`fix ${now ? "now" : ""} ${f.type === "cta" ? "on-cta" : ""}`}
                  style={{ left: `${f.x * 100}%`, top: `${f.y * 100}%`, "--s": `${size}px` }}
                  onClick={() => seek(f.start)}
                  aria-label={`Fixation ${f.i + 1}: ${TYPE_LABEL[f.type]}, ${f.zone}, at ${secs(f.start)}`}
                >
                  {f.i + 1}
                  {now && <i style={{ transform: `scale(${1 + Math.min(1, (t - f.start) / f.dur) * 0.9})` }} />}
                </button>
              );
            })}
            {cta && (
              <span
                className="cta-box"
                style={{
                  left: `${cta.box.x * 100}%`,
                  top: `${cta.box.y * 100}%`,
                  width: `${cta.box.w * 100}%`,
                  height: `${cta.box.h * 100}%`,
                }}
              >
                <b>CTA match {cta.confidencePct}%</b>
              </span>
            )}
            {!started && <span className="gaze-wait">Scroll here to play the first 3 seconds</span>}
          </div>
        </div>
        {H < 830 && !compact && (
          <button type="button" className="attn-zoom" onClick={() => setZoom((z) => !z)} aria-pressed={zoom}>
            {zoom ? "Fit to screen" : "Zoom in"}
          </button>
        )}
      </div>

      {compact ? (
        <CompactControls
          {...{ fx, t, end, playing, toggle, seek, current, speed, setSpeed, heat, onHeat, zoom, setZoom }}
          canZoom={H < 830}
          scrubber={scrubber}
          detail={detail}
        />
      ) : (
        <>
          <div className="player">
            <button
              type="button"
              className="play"
              onClick={toggle}
              aria-label={playing ? "Pause" : t >= end ? "Replay" : "Play"}
            >
              <b className={playing ? "pause" : t >= end ? "replay" : "start"} aria-hidden="true" />
              {playing ? "Pause" : t >= end ? "Replay" : "Play"}
            </button>
            {scrubber}
            <span className="clock">
              {secs(t)} <em>/ {secs(WINDOW)}</em>
            </span>
            <div className="seg small" role="group" aria-label="Playback speed">
              {[0.5, 1].map((s) => (
                <button key={s} type="button" className={speed === s ? "on" : ""} onClick={() => setSpeed(s)}>
                  {s}x
                </button>
              ))}
            </div>
          </div>

          {detail}
        </>
      )}
    </>
  );
}

function CompactControls({
  fx,
  t,
  end,
  playing,
  toggle,
  seek,
  current,
  speed,
  setSpeed,
  heat,
  onHeat,
  zoom,
  setZoom,
  canZoom,
  scrubber,
  detail,
}) {
  // The fixation the stepper points at: the one on screen, the last one once playback has ended,
  // nothing before the first.
  const at = t >= end ? fx.length - 1 : current ? current.i : -1;
  const f = at >= 0 ? fx[at] : null;
  const step = (d) => {
    const k = Math.max(0, Math.min(fx.length - 1, (at < 0 ? -1 : at) + d));
    seek(fx[k].start);
  };
  const state = playing ? "pause" : t >= end ? "replay" : "start";
  return (
    <div className="gz">
      <div className="gz-player">
        <button
          type="button"
          className="gz-play"
          onClick={toggle}
          aria-label={playing ? "Pause" : t >= end ? "Replay" : "Play"}
        >
          <b className={state} aria-hidden="true" />
        </button>
        {scrubber}
        <span className="clock">{secs(t)}</span>
      </div>

      <div className="gz-switches" role="group" aria-label="View">
        <button type="button" className="gz-sw" aria-pressed={heat} onClick={onHeat}>
          Heatmap
          <i className="gz-legend" aria-hidden="true" />
        </button>
        {canZoom && (
          <button type="button" className="gz-sw" aria-pressed={zoom} onClick={() => setZoom((z) => !z)}>
            Zoom 2x
          </button>
        )}
        <button
          type="button"
          className="gz-sw speed"
          onClick={() => setSpeed((s) => (s === 0.5 ? 1 : 0.5))}
          aria-label={`Playback speed ${speed}x, tap to change`}
        >
          {speed}x
        </button>
      </div>

      <div className="gz-step">
        <button type="button" onClick={() => step(-1)} disabled={at <= 0} aria-label="Previous fixation">
          <b className="prev" aria-hidden="true" />
        </button>
        <div className="gz-now" aria-live="polite">
          {f ? (
            <>
              <span className={`n ${f.type === "cta" ? "cta" : ""}`}>{String(f.i + 1).padStart(2, "0")}</span>
              <span className="what">
                <b>{TYPE_LABEL[f.type]}</b>
                {f.zone}
              </span>
              <span className="when">
                {secs(f.start)}
                <em>{f.dur}ms</em>
              </span>
            </>
          ) : (
            <span className="idle">{fx.length} fixations in 3s. Play, or step through them.</span>
          )}
        </div>
        <button type="button" onClick={() => step(1)} disabled={at >= fx.length - 1} aria-label="Next fixation">
          <b className="next" aria-hidden="true" />
        </button>
      </div>

      <details className="hint-more gz-more">
        <summary>All fixations and the timeline</summary>
        {detail}
      </details>
    </div>
  );
}
