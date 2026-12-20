"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useBrowserValue } from "../../lib/hooks";
import { browserSupport, cameraError } from "../../lib/webcam/camera";
import { qualityChecks } from "../../lib/webcam/quality";
import { Tracker } from "../../lib/webcam/tracker";
import { downloadJson } from "../../lib/webcam/store";
import { VERSION } from "../../lib/version";
import { drawOverlay } from "./overlay";
import CalibrationFlow from "./CalibrationFlow";
import GatePanel from "./GatePanel";
import Checks from "./Checks";

// Hidden sandbox (/lab): the live camera with every tracked signal drawn on top, the feature log,
// and the calibration and validation flow. Nothing loads until the user starts the camera.

const UI_EVERY_MS = 200;
const LOG_LIMIT = 18000; // 10 minutes at 30 fps

const f = (v, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : "–");

export default function LabApp() {
  const video = useRef(null);
  const canvas = useRef(null);
  const tracker = useRef(null);
  const logging = useRef(false);
  const log = useRef([]);
  const [status, setStatus] = useState("idle");
  const [error, setError] = useState(null);
  const [info, setInfo] = useState(null);
  const [live, setLive] = useState(null);
  const [jumps, setJumps] = useState(0);
  const [logCount, setLogCount] = useState(0);
  const [isLogging, setIsLogging] = useState(false);
  const [flow, setFlow] = useState(false);
  const [saved, setSaved] = useState(0);
  const support = JSON.parse(useBrowserValue(() => JSON.stringify(browserSupport()), '{"ok":true,"name":""}'));

  const stop = useCallback(() => {
    tracker.current?.stop();
    tracker.current = null;
    logging.current = false;
    setIsLogging(false);
    setStatus("idle");
    setLive(null);
  }, []);

  // The camera stops whenever the page is left: unmount, navigation, tab close.
  useEffect(() => {
    const off = () => tracker.current?.stop();
    window.addEventListener("pagehide", off);
    return () => {
      window.removeEventListener("pagehide", off);
      off();
    };
  }, []);

  useEffect(() => {
    if (status !== "running" || !tracker.current) return;
    const t = tracker.current;
    const ctx = canvas.current.getContext("2d");
    let lastUi = 0;
    return t.subscribe((frame) => {
      drawOverlay(ctx, frame, t.face?.connections);
      if (frame.jump) setJumps((j) => j + 1);
      if (logging.current && log.current.length < LOG_LIMIT) log.current.push(frame.sample);
      const now = performance.now();
      if (now - lastUi < UI_EVERY_MS) return;
      lastUi = now;
      setLive({
        sample: frame.sample,
        fps: frame.fps,
        luma: frame.luma,
        detectMs: frame.detectMs,
        checks: qualityChecks({ sample: frame.sample, luma: frame.luma, fps: frame.fps }),
      });
      if (logging.current) setLogCount(log.current.length);
    });
  }, [status]);

  async function start() {
    setError(null);
    setJumps(0);
    const t = new Tracker();
    tracker.current = t;
    try {
      const result = await t.start(video.current, { onStatus: setStatus });
      setInfo(result);
    } catch (e) {
      tracker.current = null;
      setStatus("error");
      setError(e?.name && e.name !== "Error" ? cameraError(e).message : e?.message || String(e));
    }
  }

  function toggleLog() {
    if (logging.current) {
      logging.current = false;
      setIsLogging(false);
      setLogCount(log.current.length);
      return;
    }
    log.current = [];
    setLogCount(0);
    logging.current = true;
    setIsLogging(true);
  }

  function exportLog() {
    downloadJson(`feature-log-${new Date().toISOString().slice(0, 19).replace(/:/g, "")}.json`, {
      kind: "nua-feature-log",
      app: VERSION,
      exportedAt: new Date().toISOString(),
      camera: info?.camera,
      delegate: info?.delegate,
      fields:
        "t (ms), iris position per eye in eye widths (rU rV lU lV), lid openness, head pose (deg), face scale, estimated distance (cm), blendshape scores",
      frames: log.current,
    });
  }

  const s = live?.sample;
  const running = status === "running";
  const loading = status === "camera" || status === "model";

  return (
    <>
      <nav className="nav">
        <Link className="brand" href="/">
          <span className="mark" aria-hidden="true">
            {[0, 1, 0, 1, 1, 1, 0, 1, 0].map((on, i) => (
              <i key={i} className={on ? "on" : ""} />
            ))}
          </span>
          Neuro UI Analyzer
        </Link>
        <div className="nav-links">
          <span className="chip info">Lab</span>
          <Link className="chip" href="/app">
            Analyzer
          </Link>
        </div>
      </nav>

      <main className="lab">
        <header className="lab-head">
          <p className="eyebrow">Webcam lab · experimental</p>
          <h1>See what the tracker sees</h1>
          <p className="lead-sm">
            Face and iris tracking from your webcam, in this browser. Frames go from the camera to the tracker and are
            dropped: nothing is recorded, saved as video or sent anywhere.
          </p>
        </header>

        {!support.ok && (
          <p className="error">
            The lab is built for Chrome and Edge. In {support.name} tracking may fail or run slowly: please switch to
            Chrome or Edge.
          </p>
        )}

        <section className="lab-grid">
          <div className="lab-stage">
            <div className="mirror">
              <video ref={video} playsInline muted aria-label="Camera preview" />
              <canvas ref={canvas} aria-hidden="true" />
            </div>
            {!running && (
              <div className="lab-cover">
                {loading ? (
                  <p>{status === "camera" ? "Waiting for the camera…" : "Loading the face tracker…"}</p>
                ) : (
                  <>
                    <p>Starts your camera and loads the tracker (about 18 MB the first time, cached after).</p>
                    <button className="pill" onClick={start}>
                      Start camera
                    </button>
                  </>
                )}
                {error && <p className="error">{error}</p>}
              </div>
            )}
          </div>

          <aside className="lab-side">
            <div className="panel">
              <div className="row">
                <h3>Quality</h3>
                {running && (
                  <button className="ghost" onClick={stop}>
                    Stop camera
                  </button>
                )}
              </div>
              {live ? <Checks checks={live.checks} /> : <p className="hint">Start the camera to run the checks.</p>}
              {jumps > 0 && (
                <p className="hint warn-text">
                  {jumps} sudden zoom{jumps > 1 ? "s" : ""} detected. That is usually Windows Studio Effects automatic
                  framing: turn it off in Settings, Bluetooth &amp; devices, Cameras.
                </p>
              )}
            </div>

            <div className="panel">
              <h3>Signals</h3>
              <dl className="lab-read">
                <dt>Head yaw / pitch / roll</dt>
                <dd>{s?.face ? `${f(s.yaw)}° / ${f(s.pitch)}° / ${f(s.roll)}°` : "–"}</dd>
                <dt>Iris, right eye (u, v)</dt>
                <dd>{s?.face ? `${f(s.rU, 3)}, ${f(s.rV, 3)}` : "–"}</dd>
                <dt>Iris, left eye (u, v)</dt>
                <dd>{s?.face ? `${f(s.lU, 3)}, ${f(s.lV, 3)}` : "–"}</dd>
                <dt>Lid openness R / L</dt>
                <dd>{s?.face ? `${f(s.rOpen, 3)} / ${f(s.lOpen, 3)}` : "–"}</dd>
                <dt>Blink score R / L</dt>
                <dd>{s?.face ? `${f(s.eyeBlinkRight, 2)} / ${f(s.eyeBlinkLeft, 2)}` : "–"}</dd>
                <dt>Distance (estimate)</dt>
                <dd>{s?.face ? `${f(s.distCm, 0)} cm` : "–"}</dd>
                <dt>Face brightness</dt>
                <dd>{Number.isFinite(live?.luma) ? `${f(live.luma, 0)} / 255` : "–"}</dd>
                <dt>Tracking rate</dt>
                <dd>{live ? `${f(live.fps)} fps` : "–"}</dd>
                <dt>Time per detection</dt>
                <dd>{Number.isFinite(live?.detectMs) ? `${f(live.detectMs, 0)} ms` : "–"}</dd>
                <dt>Camera</dt>
                <dd>
                  {info ? `${info.camera.width}×${info.camera.height} @ ${f(info.camera.frameRate, 0)} fps` : "–"}
                </dd>
                <dt>Tracker</dt>
                <dd>{info ? `${info.delegate}, loaded in ${f(info.loadMs / 1000, 1)} s` : "–"}</dd>
              </dl>
              <p className="hint">
                Distance comes from MediaPipe&apos;s face model and an assumed camera field of view, so treat it as a
                rough guide. A tape-measured distance can be entered before calibration.
              </p>
            </div>

            <div className="panel">
              <h3>Feature log</h3>
              <p className="hint">
                Per frame: time, iris position in each eye, lid openness, head pose, face scale and blendshape scores.
                Numbers only.
              </p>
              <div className="lab-actions">
                <button className={isLogging ? "" : "ghost"} onClick={toggleLog} disabled={!running}>
                  {isLogging ? "Stop recording" : "Record"}
                </button>
                <button className="ghost" onClick={exportLog} disabled={isLogging || !logCount}>
                  Export JSON
                </button>
                <span className="mono">{logCount} frames</span>
              </div>
            </div>

            <div className="panel">
              <h3>Calibrate</h3>
              <p className="hint">
                13 dots to calibrate, 5 new dots to measure accuracy. Takes about 2 minutes, fullscreen, on the laptop
                screen.
              </p>
              <div className="lab-actions">
                <button className="pill" onClick={() => setFlow(true)} disabled={!running}>
                  Start calibration
                </button>
              </div>
            </div>
          </aside>
        </section>

        <GatePanel refresh={saved} />
      </main>

      {flow && (
        <CalibrationFlow
          tracker={tracker}
          info={info}
          browser={support.name}
          onClose={() => setFlow(false)}
          onSaved={() => setSaved((n) => n + 1)}
        />
      )}
    </>
  );
}
