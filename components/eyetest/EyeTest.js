"use client";

import "../../app/lab/lab.css";
import "./eyetest.css";
import { useCallback, useEffect, useRef, useState } from "react";
import CalibrationFlow, { calibrationPasses } from "../lab/CalibrationFlow";
import { cleanSamples, modelFromSession, predictGaze } from "../../lib/webcam/calibration";
import { browserSupport, cameraError } from "../../lib/webcam/camera";
import { EYE_TEST, analyzeRecording, fitRect } from "../../lib/webcam/eyetest";
import { cmPerPx } from "../../lib/webcam/geometry";
import { listSessions, readSettings, saveSession } from "../../lib/webcam/store";
import { Tracker } from "../../lib/webcam/tracker";
import { driftCheck, median } from "../../lib/webcam/validation";
import { VERSION } from "../../lib/version";

// "Test with your eyes" (Phase 3): consent, calibration (a recent one is reused if it still passes
// a drift check), a drift dot, a centre cross for 1 s, then the design fullscreen for a few seconds.
// The camera stops as soon as the design closes. Only gaze coordinates and scores are kept, on this
// device, attached to the analysis. No frames are stored or sent.

class Aborted extends Error {}
const f = (v, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : "–");
const DRIFT_SETTLE_MS = 500;
const DRIFT_MIN_MS = 1000;
const DRIFT_MIN_FRAMES = 24;
const DRIFT_MAX_MS = 2500;
// Clocks, read only from event handlers and the run loop, never while rendering.
const clock = () => performance.now();
const wallClock = () => Date.now();

// Where the estimate landed relative to the dot. offset is dot minus estimate, in screen px.
function direction(offset) {
  const dx = -offset.x,
    dy = -offset.y;
  const h = dx < 0 ? "left of" : "right of",
    v = dy < 0 ? "above" : "below";
  if (Math.abs(dx) > 2 * Math.abs(dy)) return h;
  if (Math.abs(dy) > 2 * Math.abs(dx)) return v;
  return `${v} and ${h.replace(" of", "")} of`;
}

function sleep(ms, token) {
  return new Promise((resolve, reject) => {
    const id = setTimeout(() => (token.aborted ? reject(new Aborted()) : resolve()), ms);
    token.timers.add(id);
  });
}

// The newest calibration that can be reused: recent, passed its own check, same screen.
async function reusableCalibration() {
  const now = wallClock();
  const { diagonalIn } = readSettings();
  const list = await listSessions();
  return (
    list.find(
      (s) =>
        now - s.createdAt <= EYE_TEST.reuseMs &&
        calibrationPasses(s) &&
        s.device?.screenPx?.w === window.screen.width &&
        s.device?.screenPx?.h === window.screen.height &&
        Number(s.device?.diagonalIn) === Number(diagonalIn) &&
        modelFromSession(s)
    ) || null
  );
}

export default function EyeTest({ record, preview, onDone, onClose }) {
  const root = useRef(null);
  const video = useRef(null);
  const tracker = useRef(null);
  const collector = useRef(null);
  const token = useRef(null);
  const calib = useRef(null); // { session, gazeModel, reused }
  const offset = useRef({ x: 0, y: 0 });
  const imgSize = useRef(null);
  const [phase, setPhase] = useState("consent");
  const [viewMs, setViewMs] = useState(EYE_TEST.viewMs);
  const [info, setInfo] = useState(null);
  const [message, setMessage] = useState(null);
  const [reuse, setReuse] = useState(null);
  const [stage, setStage] = useState(null); // what the fullscreen shows: dot, cross or design
  const [busy, setBusy] = useState(false);
  const [calibInfo, setCalibInfo] = useState(null);
  const [driftMisses, setDriftMisses] = useState(0);
  const support = typeof navigator === "undefined" ? { ok: true } : browserSupport();

  const stopCamera = useCallback(() => {
    tracker.current?.stop();
    tracker.current = null;
  }, []);

  const abort = useCallback(() => {
    const t = token.current;
    if (t) {
      t.aborted = true;
      t.timers.forEach(clearTimeout);
    }
    token.current = null;
    collector.current = null;
  }, []);

  // The camera stops on close, unmount and when the page is left.
  useEffect(() => {
    const off = () => tracker.current?.stop();
    window.addEventListener("pagehide", off);
    return () => {
      window.removeEventListener("pagehide", off);
      abort();
      off();
    };
  }, [abort]);

  // Leaving fullscreen during the drift dot, cross or design cancels that run.
  useEffect(() => {
    const onChange = () => {
      if (document.fullscreenElement || !token.current) return;
      abort();
      setStage(null);
      setMessage("Fullscreen was closed, so the test was stopped. Start it again when you're ready.");
      setPhase("ready");
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, [abort]);

  // Natural size of the design, to fit it on screen.
  useEffect(() => {
    const img = new Image();
    img.onload = () => (imgSize.current = { w: img.naturalWidth, h: img.naturalHeight });
    img.src = preview;
  }, [preview]);

  function close() {
    abort();
    stopCamera();
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    onClose();
  }

  async function startCamera() {
    setMessage(null);
    setBusy(true);
    // Fullscreen from here to the end of the test: no browser chrome to lean in to, and the
    // calibration, drift dot and design all use the same screen area.
    if (!document.fullscreenElement) await root.current.requestFullscreen().catch(() => {});
    const t = new Tracker();
    tracker.current = t;
    try {
      setInfo(await t.start(video.current));
      t.subscribe((frame) => {
        const c = collector.current;
        if (!c) return;
        c.buf.push({ ...frame.sample, t: frame.sample.t - c.t0 });
        c.fps.push(frame.fps);
        if (frame.jump) c.jumps++;
      });
      const prior = await reusableCalibration().catch(() => null);
      setReuse(prior && { session: prior, ageMin: Math.max(1, Math.round((wallClock() - prior.createdAt) / 60000)) });
      setPhase(prior ? "reuse" : "calibrate");
    } catch (e) {
      stopCamera();
      setMessage(e?.name && e.name !== "Error" ? cameraError(e).message : e?.message || String(e));
    } finally {
      setBusy(false);
    }
  }

  function applyCalibration(session, gazeModel, reused) {
    calib.current = { session, gazeModel, reused };
    setDriftMisses(0);
    setCalibInfo({ accuracyDeg: session.validation.accuracyDeg, passes: calibrationPasses(session), reused });
    offset.current = { x: 0, y: 0 };
    setPhase("ready");
  }

  async function collect(minMs, t, { minFrames = 0, maxMs = minMs } = {}) {
    const c = { buf: [], fps: [], jumps: 0, t0: clock() };
    collector.current = c;
    await sleep(minMs, t);
    const faces = () => c.buf.filter((s) => s.face).length;
    while (faces() < minFrames && clock() - c.t0 < maxMs) await sleep(40, t);
    collector.current = null;
    return c;
  }

  async function run() {
    setMessage(null);
    if (!imgSize.current) return setMessage("The design is still loading. Try again in a moment.");
    try {
      if (!document.fullscreenElement) await root.current.requestFullscreen();
    } catch {
      return setMessage("The browser blocked fullscreen. Click the button again.");
    }
    const t = { aborted: false, timers: new Set() };
    token.current = t;
    const { session, gazeModel } = calib.current;
    try {
      setPhase("running");
      await sleep(400, t); // let the fullscreen layout settle
      const W = root.current.clientWidth,
        H = root.current.clientHeight;
      const geo = {
        cmPerPx: cmPerPx(session.device.diagonalIn, session.device.screenPx.w, session.device.screenPx.h),
        distanceCm: session.distance.cm,
        widthPx: W,
        heightPx: H,
      };
      const gazeOf = (samples) =>
        cleanSamples(samples, { k: Infinity })
          .kept.map((s) => {
            const g = predictGaze(gazeModel, s, offset.current);
            return g && { t: s.t, x: g.x, y: g.y };
          })
          .filter(Boolean);

      // Drift dot in the centre.
      const target = { x: W / 2, y: H / 2 };
      setStage({ kind: "dot", ...target });
      await sleep(DRIFT_SETTLE_MS, t);
      const d0 = await collect(DRIFT_MIN_MS, t, { minFrames: DRIFT_MIN_FRAMES, maxMs: DRIFT_MAX_MS });
      const drift = driftCheck(target, gazeOf(d0.buf), geo, { validationAccuracyDeg: session.validation.accuracyDeg });
      // Every drift check is kept with the calibration, failed ones too, so a pattern can be seen.
      const logged = { at: wallClock(), test: true, ...drift };
      calib.current.session = { ...session, driftChecks: [...(session.driftChecks || []), logged] };
      saveSession(calib.current.session).catch(() => {});
      if (drift.action !== "correct") {
        token.current = null;
        setStage(null);
        const misses = driftMisses + 1;
        setDriftMisses(misses);
        if (drift.action === "retry")
          setMessage("The dot got too few samples (face lost or eyes closed). Try it again.");
        else
          setMessage(
            `Your gaze was estimated ${f(drift.offsetDeg)}° ${direction(drift.offset)} the dot, over the ${f(drift.limitDeg)}° limit. ` +
              (misses >= 2
                ? "That's twice in a row, so your position has probably changed since the calibration: recalibrate."
                : "Sit exactly as you did for the calibration and try the dot again.")
          );
        setPhase("ready");
        return;
      }
      setDriftMisses(0);
      offset.current = { x: offset.current.x + drift.offset.x, y: offset.current.y + drift.offset.y };

      // Fixation cross, then the design.
      setStage({ kind: "cross" });
      await sleep(EYE_TEST.crossMs, t);
      const rect = fitRect(imgSize.current.w, imgSize.current.h, W, H);
      setStage({ kind: "design", rect });
      const rec = await collect(viewMs, t);
      setStage(null);
      token.current = null;
      stopCamera(); // the camera stops right after recording
      if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
      setPhase("saving");

      const samples = gazeOf(rec.buf)
        .filter((s) => s.t >= 0 && s.t <= viewMs)
        .map((s) => ({ t: Math.round(s.t), x: +s.x.toFixed(1), y: +s.y.toFixed(1) }));
      const v = session.validation;
      const recording = analyzeRecording({
        samples,
        rect,
        geo,
        accuracyDeg: v.accuracyDeg,
        precisionDeg: v.precisionDeg,
        viewMs,
      });
      const medianFps = median(rec.fps.filter(Number.isFinite));
      const test = {
        id: crypto.randomUUID(),
        kind: "nua-eye-test",
        version: 1,
        imageId: record.id,
        createdAt: wallClock(),
        app: VERSION,
        participant: "You",
        viewMs,
        device: {
          diagonalIn: session.device.diagonalIn,
          screenPx: session.device.screenPx,
          viewportPx: { w: W, h: H },
          label: session.device.label || "",
        },
        distance: session.distance,
        glasses: session.glasses,
        calibration: {
          sessionId: session.id,
          reused: Boolean(calib.current.reused),
          ageMs: wallClock() - session.createdAt,
          accuracyDeg: v.accuracyDeg,
          precisionDeg: v.precisionDeg,
          centerBaselineDeg: v.centerBaselineDeg,
          passes: calibrationPasses(session),
        },
        drift: { offsetDeg: drift.offsetDeg, limitDeg: drift.limitDeg },
        rect,
        quality: {
          medianFps,
          lowFps: !(medianFps >= EYE_TEST.minFps),
          faceShare: rec.buf.length ? rec.buf.filter((s) => s.face).length / rec.buf.length : 0,
          framingJumps: rec.jumps,
        },
        samples,
        recording,
      };
      await onDone(test);
    } catch (e) {
      if (e instanceof Aborted) return;
      token.current = null;
      setStage(null);
      if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
      setMessage(e?.message || String(e));
      setPhase("ready");
    }
  }

  return (
    <div
      ref={root}
      className={`eyetest phase-${phase}`}
      role="dialog"
      aria-modal="true"
      aria-label="Test with your eyes"
    >
      <video ref={video} className="eyetest-cam" playsInline muted aria-hidden="true" />

      {phase === "consent" && (
        <div className="calib-panel">
          <p className="eyebrow">Test with your eyes</p>
          <h2>See where you actually look</h2>
          <ul className="calib-list">
            <li>Your camera is used on this device only. No video or image is saved or sent anywhere.</li>
            <li>Only gaze coordinates and scores are kept, in this browser, with this analysis.</li>
            <li>The camera turns off as soon as the design closes.</li>
            <li>
              You&apos;ll calibrate (13 dots, unless you did in the last 10 minutes), look at a dot and a cross, then
              see the design fullscreen. Look at it the way you naturally would.
            </li>
          </ul>
          {!support.ok && (
            <p className="error">
              This works in Chrome or Edge. {support.name || "This browser"} isn&apos;t supported yet.
            </p>
          )}
          <div className="calib-form">
            <label>
              <span>How long the design is shown</span>
              <select value={viewMs} onChange={(e) => setViewMs(Number(e.target.value))}>
                {EYE_TEST.viewChoices.map((ms) => (
                  <option key={ms} value={ms}>
                    {ms / 1000} seconds
                  </option>
                ))}
              </select>
            </label>
          </div>
          {message && <p className="error">{message}</p>}
          <div className="lab-actions">
            <button className="ghost" onClick={close}>
              Cancel
            </button>
            <button className="pill" onClick={startCamera} disabled={busy || !support.ok}>
              {busy ? "Starting the camera…" : "Turn on the camera"}
            </button>
          </div>
        </div>
      )}

      {phase === "reuse" && reuse && (
        <div className="calib-panel">
          <p className="eyebrow">Recent calibration</p>
          <h2>Reuse your calibration?</h2>
          <p className="hint">
            You calibrated {reuse.ageMin} min ago with {f(reuse.session.validation.accuracyDeg)}° accuracy. A drift
            check before the design confirms it still fits. Sit the way you did then.
          </p>
          <div className="lab-actions">
            <button className="ghost" onClick={close}>
              Cancel
            </button>
            <button className="ghost" onClick={() => setPhase("calibrate")}>
              Calibrate again
            </button>
            <button
              className="pill"
              onClick={() => applyCalibration(reuse.session, modelFromSession(reuse.session), true)}
            >
              Reuse it
            </button>
          </div>
        </div>
      )}

      {phase === "calibrate" && (
        <>
          {message && <p className="eyetest-note error">{message}</p>}
          <CalibrationFlow
            tracker={tracker}
            info={info}
            browser={support}
            mode="test"
            onClose={close}
            onCalibrated={({ session, gazeModel }) => {
              setMessage(null);
              applyCalibration(session, gazeModel, false);
            }}
          />
        </>
      )}

      {phase === "ready" && (
        <div className="calib-panel">
          <p className="eyebrow">Ready</p>
          <h2>Look at the design naturally</h2>
          <ol className="calib-list">
            <li>Stay exactly as you sat for the calibration: don&apos;t lean in or move your head.</li>
            <li>A dot appears in the centre: look at its middle until it goes.</li>
            <li>A cross appears for 1 second: keep looking at it.</li>
            <li>
              The design appears for {viewMs / 1000} seconds. Look wherever you like, the way you would on a real
              screen. Keep your head still.
            </li>
          </ol>
          {calibInfo && (
            <p className="hint">
              Calibration: {f(calibInfo.accuracyDeg)}°{calibInfo.passes ? "" : " (low accuracy)"}
              {calibInfo.reused ? ", reused" : ""}.
            </p>
          )}
          {message && <p className="error">{message}</p>}
          <div className="lab-actions">
            <button className="ghost" onClick={close}>
              Cancel
            </button>
            {driftMisses >= 2 ? (
              <>
                <button className="ghost" onClick={run}>
                  Try the dot again
                </button>
                <button className="pill" onClick={() => setPhase("calibrate")}>
                  Recalibrate
                </button>
              </>
            ) : (
              <>
                <button className="ghost" onClick={() => setPhase("calibrate")}>
                  Recalibrate
                </button>
                <button className="pill" onClick={run}>
                  {driftMisses ? "Try the dot again" : "Start"}
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {phase === "running" && stage?.kind === "dot" && (
        <div className="calib-dot show" style={{ left: stage.x, top: stage.y }} />
      )}
      {phase === "running" && stage?.kind === "cross" && <div className="eyetest-cross" aria-hidden="true" />}
      {phase === "running" && stage?.kind === "design" && (
        <img
          className="eyetest-design"
          src={preview}
          alt="Design under test"
          style={{ left: stage.rect.x, top: stage.rect.y, width: stage.rect.w, height: stage.rect.h }}
        />
      )}

      {phase === "saving" && (
        <div className="calib-panel">
          <p className="eyebrow">Done</p>
          <h2>Camera off. Scoring your gaze…</h2>
        </div>
      )}
    </div>
  );
}
