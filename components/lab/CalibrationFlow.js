"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  CALIBRATION_ORDER,
  CALIBRATION_POINTS,
  VALIDATION_POINTS,
  cleanSamples,
  fitGazeModel,
  predictGaze,
} from "../../lib/webcam/calibration";
import { OneEuro } from "../../lib/webcam/filters";
import { angleBetween, cmPerPx, viewingDistance } from "../../lib/webcam/geometry";
import { allClear, qualityChecks } from "../../lib/webcam/quality";
import { downloadJson, readSettings, saveSession, writeSettings } from "../../lib/webcam/store";
import { driftCheck, median, validationStats } from "../../lib/webcam/validation";
import { MEDIAPIPE_VERSION } from "../../lib/webcam/face";
import { EYE_TEST } from "../../lib/webcam/eyetest";
import { VERSION } from "../../lib/version";
import Checks from "./Checks";

// Pre-check, 13-dot calibration, model fit, 5-dot validation, results, drift check and a free-view
// gaze dot. Runs fullscreen on the laptop screen. Every session is saved in this browser with its
// raw features, so the model can be refit offline without recording again.

const SETTLE_MS = 300; // after the click, before samples are kept
const COLLECT_MS = 1000; // samples kept per calibration dot
const VAL_SETTLE_MS = 500; // validation dot: first 0.5 s skipped (saccade and settling)
const VAL_COLLECT_MS = 1000; // then at least 1 s kept
// At low frame rates a dot keeps collecting past its 1 s until it has this many face frames
// (capped at MAX_COLLECT_MS), so a 15 fps laptop gets as much data per dot as a 25 fps one.
const MIN_FACE_FRAMES = 24;
const MAX_COLLECT_MS = 2500;
const HIT_PX = 48; // a click this close to the dot counts

class Aborted extends Error {}
const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
const f = (v, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : "–");

function sleep(ms, token) {
  return new Promise((resolve, reject) => {
    const id = setTimeout(() => (token.aborted ? reject(new Aborted()) : resolve()), ms);
    token.timers.add(id);
  });
}

function modelSummary(m) {
  return {
    set: m.set,
    lambda: m.lambda,
    features: m.features,
    cvRmsPx: m.cvRmsPx,
    coef: m.model.coef,
    intercept: m.model.intercept,
    mean: m.model.mean,
    sd: m.model.sd,
  };
}

function MiniMap({ session }) {
  const { w, h } = session.device.viewportPx;
  const r = w / 120;
  return (
    <svg
      className="lab-map"
      viewBox={`0 0 ${w} ${h}`}
      role="img"
      aria-label="Validation dots and where the gaze was measured"
    >
      <rect x="0" y="0" width={w} height={h} className="screen" />
      {session.calibration.points.map((p, i) => (
        <g key={`c${i}`} className="cal">
          <line x1={p.target.x - r} y1={p.target.y} x2={p.target.x + r} y2={p.target.y} />
          <line x1={p.target.x} y1={p.target.y - r} x2={p.target.x} y2={p.target.y + r} />
        </g>
      ))}
      {session.validation.perDot.map((d, i) => (
        <g key={`v${i}`}>
          <line className="err" x1={d.target.x} y1={d.target.y} x2={d.mean.x} y2={d.mean.y} />
          <circle className="target" cx={d.target.x} cy={d.target.y} r={r * 1.4} />
          <circle className="gaze" cx={d.mean.x} cy={d.mean.y} r={r * 0.8} />
        </g>
      ))}
    </svg>
  );
}

// The calibration's own check before a design test: good enough, and better than guessing the centre.
export function calibrationPasses(session) {
  const v = session?.validation;
  return Boolean(v && v.beatsBaseline && v.accuracyDeg <= EYE_TEST.maxAccuracyDeg);
}

function TestResults({ session, message, onRecalibrate, onContinue, onClose }) {
  const v = session.validation;
  const ok = calibrationPasses(session);
  return (
    <div className="calib-panel">
      <p className="eyebrow">Calibration check</p>
      <h2>
        Accuracy {f(v.accuracyDeg)}°{" "}
        <span className={ok ? "ok-text" : "warn-text"}>{ok ? "good enough" : "too low for a test"}</span>
      </h2>
      <p className="hint">
        {ok
          ? `Better than ${EYE_TEST.maxAccuracyDeg}° and ${f(v.centerBaselineDeg - v.accuracyDeg)}° better than always guessing the centre of the screen.`
          : v.beatsBaseline
            ? `A test needs ${EYE_TEST.maxAccuracyDeg}° or better. Recalibrate: sit still, look at the centre of each dot until it moves.`
            : "This calibration is no better than guessing the centre of the screen. Recalibrate: sit still, look at the centre of each dot until it moves."}
      </p>
      {session.quality.framingJumps > 0 && (
        <p className="hint warn-text">Sudden camera zooms were detected: turn camera effects off and recalibrate.</p>
      )}
      {message && <p className="error">{message}</p>}
      <div className="lab-actions">
        <button className="ghost" onClick={onClose}>
          Cancel
        </button>
        {ok ? (
          <>
            <button className="ghost" onClick={onRecalibrate}>
              Recalibrate
            </button>
            <button className="pill" onClick={onContinue}>
              Continue to the design
            </button>
          </>
        ) : (
          <>
            <button className="ghost" onClick={onContinue}>
              Continue anyway (marked low accuracy)
            </button>
            <button className="pill" onClick={onRecalibrate}>
              Recalibrate
            </button>
          </>
        )}
      </div>
    </div>
  );
}

// mode "test": used by the Analyzer's eye test. The results screen becomes a pass/fail check against
// EYE_TEST.maxAccuracyDeg, and Continue hands the session and model to onCalibrated.
export default function CalibrationFlow({ tracker, info, browser, onClose, onSaved, mode = "lab", onCalibrated }) {
  const root = useRef(null);
  const freeDot = useRef(null);
  const collector = useRef(null);
  const clickWait = useRef(null);
  const token = useRef(null);
  const phaseRef = useRef("setup");
  const gazeModel = useRef(null);
  const offset = useRef({ x: 0, y: 0 });
  const filters = useRef({ x: new OneEuro(), y: new OneEuro() });
  const stats = useRef({ fps: [], detectMs: [], jumps: 0 });
  const [phase, setPhaseState] = useState("setup");
  const [settings, setSettings] = useState(() => ({ label: "Legion S7", glasses: false, ...readSettings() }));
  const [live, setLive] = useState(null);
  const [dot, setDot] = useState(null);
  const [progress, setProgress] = useState("");
  const [message, setMessage] = useState(null);
  const [session, setSession] = useState(null);
  const [drift, setDrift] = useState(null);

  const setPhase = useCallback((p) => {
    phaseRef.current = p;
    setPhaseState(p);
  }, []);

  const abortRun = useCallback(
    (msg) => {
      const t = token.current;
      if (t) {
        t.aborted = true;
        t.timers.forEach(clearTimeout);
        t.reject?.(new Aborted());
      }
      token.current = null;
      collector.current = null;
      clickWait.current = null;
      setDot(null);
      if (msg) setMessage(msg);
      setPhase(gazeModel.current && phaseRef.current === "drift" ? "results" : "setup");
    },
    [setPhase]
  );

  // One subscription for the whole flow: feeds sample collection, the free-view dot and the
  // pre-check readout.
  useEffect(() => {
    const t = tracker.current;
    if (!t) return;
    let lastUi = 0;
    return t.subscribe((frame) => {
      if (collector.current) {
        collector.current.buf.push(frame.sample);
        stats.current.fps.push(frame.fps);
        stats.current.detectMs.push(frame.detectMs);
        if (frame.jump) stats.current.jumps++;
      }
      const p = phaseRef.current;
      if (p === "free" && gazeModel.current && frame.sample.face && freeDot.current) {
        const g = predictGaze(gazeModel.current, frame.sample, offset.current);
        if (g) {
          const x = filters.current.x.filter(g.x, frame.sample.t);
          const y = filters.current.y.filter(g.y, frame.sample.t);
          freeDot.current.style.transform = `translate(${x}px, ${y}px)`;
        }
      }
      if (p === "setup") {
        const now = performance.now();
        if (now - lastUi < 200) return;
        lastUi = now;
        setLive(qualityChecks({ sample: frame.sample, luma: frame.luma, fps: frame.fps }));
      }
    });
  }, [tracker]);

  // Leaving fullscreen in the middle of a run stops it: the dot positions would no longer match.
  useEffect(() => {
    const onChange = () => {
      if (document.fullscreenElement) return;
      const p = phaseRef.current;
      if (p === "calibrate" || p === "validate" || p === "fitting" || p === "drift")
        abortRun("Fullscreen was closed, so the run was stopped. Start again when you're ready.");
      else if (p === "free") setPhase("results");
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, [abortRun, setPhase]);

  useEffect(() => () => abortRun(), [abortRun]);

  function update(patch) {
    setSettings(writeSettings(patch));
  }

  function waitClick(target, t) {
    return new Promise((resolve, reject) => {
      clickWait.current = { target, resolve };
      t.reject = reject;
    });
  }

  async function collect(ms, t) {
    collector.current = { buf: [] };
    const t0 = performance.now();
    await sleep(ms, t);
    const faces = () => (collector.current?.buf || []).filter((s) => s.face).length;
    while (faces() < MIN_FACE_FRAMES && performance.now() - t0 < MAX_COLLECT_MS) await sleep(40, t);
    const buf = collector.current?.buf || [];
    collector.current = null;
    return buf;
  }

  function onPointerDown(e) {
    const w = clickWait.current;
    if (!w) return;
    if (Math.hypot(e.clientX - w.target.x, e.clientY - w.target.y) <= HIT_PX) {
      clickWait.current = null;
      w.resolve();
    }
  }

  async function enterFullscreen() {
    try {
      if (!document.fullscreenElement) await root.current.requestFullscreen();
      return true;
    } catch {
      setMessage("The browser blocked fullscreen. Click the button again.");
      return false;
    }
  }

  function newToken() {
    const t = { aborted: false, timers: new Set(), reject: null };
    token.current = t;
    return t;
  }

  async function run() {
    setMessage(null);
    setDrift(null);
    if (!(await enterFullscreen())) return;
    const t = newToken();
    stats.current = { fps: [], detectMs: [], jumps: 0 };
    try {
      await sleep(400, t); // let the fullscreen layout settle
      const W = root.current.clientWidth,
        H = root.current.clientHeight;

      setPhase("calibrate");
      const cal = [];
      for (let k = 0; k < CALIBRATION_ORDER.length; k++) {
        const index = CALIBRATION_ORDER[k];
        const point = CALIBRATION_POINTS[index];
        const target = { x: point.x * W, y: point.y * H };
        setProgress(`Dot ${k + 1} of ${CALIBRATION_ORDER.length}: look at the dot and click it`);
        setDot({ ...target, mode: "wait", key: `c${k}` });
        await waitClick(target, t);
        setDot({ ...target, mode: "hold", key: `c${k}` });
        await sleep(SETTLE_MS, t);
        cal.push({ index, point, target, samples: await collect(COLLECT_MS, t) });
      }

      setDot(null);
      setPhase("fitting");
      setProgress("Fitting the gaze model…");
      await sleep(50, t);
      const cleaned = cal.map((d) => ({ ...d, clean: cleanSamples(d.samples) }));
      const gm = fitGazeModel(cleaned.map((d) => ({ target: d.target, samples: d.clean.kept })));
      gazeModel.current = gm;
      offset.current = { x: 0, y: 0 };

      setPhase("validate");
      const val = [];
      for (let k = 0; k < VALIDATION_POINTS.length; k++) {
        const point = VALIDATION_POINTS[k];
        const target = { x: point.x * W, y: point.y * H };
        setProgress(`Accuracy check ${k + 1} of ${VALIDATION_POINTS.length}: just look at the dot`);
        setDot({ ...target, mode: "show", key: `v${k}` });
        await sleep(VAL_SETTLE_MS, t);
        val.push({ point, target, samples: await collect(VAL_COLLECT_MS, t) });
      }
      setDot(null);
      setProgress("");

      const estimatedCm = median(cal.flatMap((d) => d.samples.filter((s) => s.face).map((s) => s.distCm)));
      const distance = viewingDistance({ measuredCm: Number(settings.measuredCm), estimatedCm });
      const screenPx = { w: window.screen.width, h: window.screen.height };
      const geo = {
        cmPerPx: cmPerPx(Number(settings.diagonalIn), screenPx.w, screenPx.h),
        distanceCm: distance.cm,
        widthPx: W,
        heightPx: H,
      };
      // Validation keeps every awake frame: no outlier trimming, so accuracy isn't flattered.
      const vDots = val.map((d) => {
        const clean = cleanSamples(d.samples, { k: Infinity });
        return { ...d, clean, gaze: clean.kept.map((s) => predictGaze(gm, s)).filter(Boolean) };
      });
      const v = validationStats(
        vDots.map((d) => ({ target: d.target, gaze: d.gaze })),
        geo
      );
      if (!v) throw new Error("No usable samples on the validation dots (face lost or eyes closed). Try again.");

      const sess = {
        id: crypto.randomUUID(),
        kind: "nua-gaze-session",
        purpose: mode === "test" ? "eye-test" : "gate",
        createdAt: Date.now(),
        app: VERSION,
        browser,
        device: {
          label: settings.label || "",
          diagonalIn: Number(settings.diagonalIn),
          screenPx,
          viewportPx: { w: W, h: H },
          viewportMatchesScreen:
            Math.abs(W - screenPx.w) / screenPx.w < 0.02 && Math.abs(H - screenPx.h) / screenPx.h < 0.02,
          devicePixelRatio: window.devicePixelRatio,
        },
        distance: { ...distance, estimatedCm, measuredCm: Number(settings.measuredCm) || null },
        glasses: Boolean(settings.glasses),
        camera: info?.camera,
        tracker: { delegate: info?.delegate, mediapipe: MEDIAPIPE_VERSION },
        quality: {
          medianFps: median(stats.current.fps),
          medianDetectMs: median(stats.current.detectMs.filter(Number.isFinite)),
          framingJumps: stats.current.jumps,
        },
        calibration: {
          settleMs: SETTLE_MS,
          collectMs: COLLECT_MS,
          minFaceFrames: MIN_FACE_FRAMES,
          points: cleaned.map((d) => ({
            index: d.index,
            point: d.point,
            target: d.target,
            dropped: d.clean.dropped,
            samples: d.samples,
          })),
          model: { x: modelSummary(gm.x), y: modelSummary(gm.y) },
          cvPerDotPx: gm.cvPerDotPx,
          cvMeanDeg: mean(gm.cvPerDotPx.map((c) => angleBetween(c.pred, c.target, geo))),
        },
        validation: {
          settleMs: VAL_SETTLE_MS,
          collectMs: VAL_COLLECT_MS,
          minFaceFrames: MIN_FACE_FRAMES,
          ...v,
          points: vDots.map((d) => ({
            point: d.point,
            target: d.target,
            dropped: d.clean.dropped,
            samples: d.samples,
          })),
        },
        driftChecks: [],
      };
      setPhase("results");
      setSession(sess);
      await saveSession(sess).catch(() => setMessage("Couldn't save the session in this browser. Export it instead."));
      onSaved?.();
      // In a design test the whole flow stays fullscreen, so the head doesn't move between the
      // calibration and the design.
      if (mode !== "test" && document.fullscreenElement) await document.exitFullscreen().catch(() => {});
    } catch (e) {
      if (e instanceof Aborted) return;
      setDot(null);
      setMessage(e.message || String(e));
      setPhase("setup");
      if (mode !== "test" && document.fullscreenElement) await document.exitFullscreen().catch(() => {});
    } finally {
      if (token.current === t) token.current = null;
    }
  }

  async function runDrift() {
    setMessage(null);
    if (!(await enterFullscreen())) return;
    const t = newToken();
    try {
      await sleep(300, t);
      const W = root.current.clientWidth,
        H = root.current.clientHeight;
      const target = { x: W / 2, y: H / 2 };
      setPhase("drift");
      setProgress("Drift check: look at the dot");
      setDot({ ...target, mode: "show", key: "drift" });
      await sleep(VAL_SETTLE_MS, t);
      const samples = await collect(VAL_COLLECT_MS, t);
      setDot(null);
      setProgress("");
      const geo = {
        cmPerPx: cmPerPx(session.device.diagonalIn, session.device.screenPx.w, session.device.screenPx.h),
        distanceCm: session.distance.cm,
        widthPx: W,
        heightPx: H,
      };
      const gaze = cleanSamples(samples, { k: Infinity })
        .kept.map((s) => predictGaze(gazeModel.current, s, offset.current))
        .filter(Boolean);
      const d = driftCheck(target, gaze, geo, { validationAccuracyDeg: session.validation.accuracyDeg });
      if (d.action === "correct")
        offset.current = { x: offset.current.x + d.offset.x, y: offset.current.y + d.offset.y };
      const next = { ...session, driftChecks: [...session.driftChecks, { at: Date.now(), ...d }] };
      setSession(next);
      saveSession(next).catch(() => {});
      setDrift(d);
      setPhase("results");
      if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
    } catch (e) {
      if (!(e instanceof Aborted)) setMessage(e.message || String(e));
    } finally {
      if (token.current === t) token.current = null;
    }
  }

  async function freeView() {
    if (!(await enterFullscreen())) return;
    filters.current = { x: new OneEuro(), y: new OneEuro() };
    setPhase("free");
  }

  const diagonalOk = Number(settings.diagonalIn) >= 10 && Number(settings.diagonalIn) <= 40;
  const ready = Boolean(live && allClear(live) && diagonalOk);
  const running = phase === "calibrate" || phase === "validate" || phase === "fitting" || phase === "drift";
  const v = session?.validation;

  return (
    <div
      ref={root}
      className={`calib phase-${phase}`}
      onPointerDown={onPointerDown}
      role="dialog"
      aria-modal="true"
      aria-label="Calibration"
    >
      {phase === "setup" && (
        <div className="calib-panel">
          <p className="eyebrow">Before you start</p>
          <h2>Pre-check</h2>
          <ul className="calib-list">
            <li>Look at the laptop screen, not an external monitor. Tilt the lid so the camera faces you.</li>
            <li>Windows Studio Effects off: eye contact, automatic framing and background effects.</li>
            <li>Light in front of your face, no bright window behind you.</li>
            <li>Sit 50 to 70 cm away and keep your head still during the dots.</li>
          </ul>
          <div className="calib-form">
            <label>
              <span>Laptop</span>
              <input value={settings.label || ""} onChange={(e) => update({ label: e.target.value })} />
            </label>
            <label>
              <span>Screen diagonal (inches)</span>
              <input
                type="number"
                step="0.1"
                min="10"
                max="40"
                value={settings.diagonalIn || ""}
                onChange={(e) => update({ diagonalIn: e.target.value })}
                placeholder="Type it, e.g. 15.6"
              />
            </label>
            <label>
              <span>Measured eye-to-screen distance, cm (optional)</span>
              <input
                type="number"
                min="25"
                max="150"
                value={settings.measuredCm || ""}
                onChange={(e) => update({ measuredCm: e.target.value })}
                placeholder="Camera estimate if empty"
              />
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={Boolean(settings.glasses)}
                onChange={(e) => update({ glasses: e.target.checked })}
              />
              <span>Wearing glasses for this session</span>
            </label>
          </div>
          {live ? <Checks checks={live} /> : <p className="hint">Waiting for the tracker…</p>}
          {message && <p className="error">{message}</p>}
          <div className="lab-actions">
            <button className="ghost" onClick={onClose}>
              Cancel
            </button>
            <button className="pill" onClick={run} disabled={!ready}>
              Start, fullscreen
            </button>
          </div>
          {!diagonalOk && <p className="hint">Enter the screen diagonal to continue: it converts pixels to degrees.</p>}
        </div>
      )}

      {dot && <div key={dot.key} className={`calib-dot ${dot.mode}`} style={{ left: dot.x, top: dot.y }} />}
      {running && progress && <p className="calib-progress">{progress}</p>}

      {phase === "free" && (
        <>
          <div ref={freeDot} className="free-dot" />
          <p className="calib-progress">Free view: the dot follows your gaze (smoothed). Press Esc to go back.</p>
        </>
      )}

      {phase === "results" && session && mode === "test" && (
        <TestResults
          session={session}
          message={message}
          onRecalibrate={() => {
            setSession(null);
            setPhase("setup");
          }}
          onContinue={() => onCalibrated?.({ session, gazeModel: gazeModel.current })}
          onClose={onClose}
        />
      )}

      {phase === "results" && session && mode !== "test" && (
        <div className="calib-panel wide">
          <p className="eyebrow">Session saved in this browser</p>
          <h2>
            Accuracy {f(v.accuracyDeg)}° <span className="muted">({f(v.accuracyPx, 0)} px)</span>
          </h2>
          <div className="calib-stats">
            <div>
              <span className="k">Precision (RMS-S2S)</span>
              <span className="v">{f(v.precisionDeg, 2)}°</span>
            </div>
            <div>
              <span className="k">Centre-only baseline</span>
              <span className="v">{f(v.centerBaselineDeg)}°</span>
            </div>
            <div>
              <span className="k">Worst validation dot</span>
              <span className="v">{f(v.worstDeg)}°</span>
            </div>
            <div>
              <span className="k">Held-out calibration error</span>
              <span className="v">{f(session.calibration.cvMeanDeg)}°</span>
            </div>
            <div>
              <span className="k">Distance used</span>
              <span className="v">
                {f(session.distance.cm, 0)} cm, {session.distance.method}
              </span>
            </div>
            <div>
              <span className="k">Tracking</span>
              <span className="v">
                {f(session.quality.medianFps, 0)} fps, {session.tracker.delegate}
              </span>
            </div>
          </div>
          <p className="hint">
            {v.beatsBaseline
              ? `The model beats always guessing the screen centre by ${f(v.centerBaselineDeg - v.accuracyDeg)}°.`
              : "The model does not beat always guessing the screen centre on these dots: treat this session as failed."}{" "}
            Model: x uses <span className="mono">{session.calibration.model.x.set}</span> (λ{" "}
            {session.calibration.model.x.lambda}
            ), y uses <span className="mono">{session.calibration.model.y.set}</span> (λ{" "}
            {session.calibration.model.y.lambda}), chosen by leave-one-dot-out cross-validation.
          </p>
          {!session.device.viewportMatchesScreen && (
            <p className="hint warn-text">
              The fullscreen area didn&apos;t match the screen size, so degree numbers may be off. Check browser zoom is
              100%.
            </p>
          )}
          {session.quality.framingJumps > 0 && (
            <p className="hint warn-text">
              Sudden zooms were detected during this session: camera effects may have been on. Don&apos;t count it
              toward the gate.
            </p>
          )}
          <MiniMap session={session} />
          <p className="legend">
            <span className="target">○ validation dot</span> <span className="gaze">● measured gaze</span>{" "}
            <span className="cal">+ calibration dot</span>
          </p>
          {drift && (
            <p className={drift.action === "correct" ? "hint" : "error"}>
              {drift.action === "correct"
                ? `Drift check: ${f(drift.offsetDeg)}° offset, corrected.`
                : drift.action === "retry"
                  ? "Drift check: too few usable samples. Try again."
                  : `Drift check: ${f(drift.offsetDeg)}° is over the ${f(drift.limitDeg)}° limit. Recalibrate.`}
            </p>
          )}
          {message && <p className="error">{message}</p>}
          <div className="lab-actions">
            <button className="ghost" onClick={runDrift}>
              Drift check
            </button>
            <button className="ghost" onClick={freeView}>
              Free view
            </button>
            <button
              className="ghost"
              onClick={() =>
                downloadJson(
                  `gaze-session-${new Date(session.createdAt).toISOString().slice(0, 16).replace(/:/g, "")}.json`,
                  session
                )
              }
            >
              Export JSON
            </button>
            <button
              className="ghost"
              onClick={() => {
                setSession(null);
                setPhase("setup");
              }}
            >
              Recalibrate
            </button>
            <button className="pill" onClick={onClose}>
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
