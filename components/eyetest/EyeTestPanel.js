"use client";

import "./eyetest.css";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import GazePlayer from "../GazePlayer";
import { getAnalysis, patchAnalysis } from "../../lib/history";
import { drawHeatmap } from "../../lib/saliency";
import { TYPE_LABEL } from "../../lib/scanpath";
import { scoreRecordings } from "../../lib/webcam/eyetest";
import { downloadJson } from "../../lib/webcam/store";

// The tracker and its model load only when someone opens the test.
const EyeTest = dynamic(() => import("./EyeTest"), { ssr: false });

const f = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : "–");
const secs = (ms) => (ms === null || ms === undefined ? null : `${(ms / 1000).toFixed(1)} s`);
const when = (ms) =>
  new Date(ms).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

// A measured map is fixations blurred by the calibration error, so it has long faint tails that would
// tint the whole design. For display only, values under 10% of the peak are not drawn. Scores use the
// full map.
const FLOOR = 0.1;
function displayMap(sal) {
  const map = new Float32Array(sal.map.length);
  for (let i = 0; i < map.length; i++) map[i] = Math.max(0, (sal.map[i] - FLOOR) / (1 - FLOOR));
  return { ...sal, map };
}

function Heat({ preview, sal, fixations, floor = false }) {
  const canvas = useRef(null);
  useEffect(() => {
    if (canvas.current && sal) drawHeatmap(canvas.current, floor ? displayMap(sal) : sal);
  }, [sal, floor]);
  return (
    <div className="et-shot">
      <img src={preview} alt="" />
      <canvas ref={canvas} aria-hidden="true" />
      {fixations?.map((x, i) => (
        <span key={i} className="fx" style={{ left: `${x.u * 100}%`, top: `${x.v * 100}%` }}>
          {i + 1}
        </span>
      ))}
    </div>
  );
}

function verdict(s) {
  const { cc, nss } = s.beatsCentre;
  if (cc && nss) return "UNISAL predicted this gaze better than a centre-only guess on both scores.";
  if (!cc && !nss) return "UNISAL did no better than guessing the centre of the design for this gaze.";
  return `Mixed: UNISAL beats the centre-only guess on ${cc ? "CC" : "NSS"} but not on ${cc ? "NSS" : "CC"}.`;
}

function checkImport(data, imageId) {
  const list = data?.kind === "nua-eye-tests" ? data.tests : [data];
  if (!Array.isArray(list) || !list.every((t) => t?.kind === "nua-eye-test" && t.recording?.fixations))
    throw new Error("That file isn't an eye test export from this app.");
  if (list.some((t) => t.imageId !== imageId))
    throw new Error("That file is for a different design. Open the same image, then import it there.");
  return list;
}

export default function EyeTestPanel({ imageKey, preview, result }) {
  const [tests, setTests] = useState([]);
  const [sel, setSel] = useState("all");
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const fileInput = useRef(null);

  const load = useCallback(() => getAnalysis(imageKey).then((r) => setTests(r?.eyeTests || [])), [imageKey]);
  useEffect(() => {
    load();
  }, [load]);

  const chosen = useMemo(() => (sel === "all" ? tests : tests.filter((t) => t.id === sel)), [tests, sel]);
  const score = useMemo(
    () =>
      chosen.length
        ? scoreRecordings(
            chosen.map((t) => t.recording),
            {
              saliency: result.saliency,
              regions: result.viz?.regions,
              cta: result.metrics.ctaCandidate,
              predicted: result.scanpath,
            }
          )
        : null,
    [chosen, result]
  );
  const single = chosen.length === 1 ? chosen[0] : null;
  const replayMap = useMemo(() => score && displayMap(score.measured), [score]);

  async function store(next) {
    const record = await getAnalysis(imageKey);
    if (!record) throw new Error("This analysis isn't saved in this browser's history, so the test can't be kept.");
    await patchAnalysis(imageKey, { eyeTests: next });
    setTests(next);
  }

  async function onDone(test) {
    try {
      const record = await getAnalysis(imageKey);
      await store([...(record?.eyeTests || []), test]);
      setSel(test.id);
      setMessage(null);
    } catch (e) {
      setMessage(e.message);
    }
    setOpen(false);
  }

  async function onImport(e) {
    const files = [...(e.target.files || [])];
    e.target.value = "";
    try {
      let next = [...tests];
      for (const file of files) {
        const list = checkImport(JSON.parse(await file.text()), imageKey);
        const stem = file.name.replace(/\.json$/i, "");
        for (const t of list)
          if (!next.some((x) => x.id === t.id))
            next.push({
              ...t,
              participant: t.participant && t.participant !== "You" ? t.participant : stem,
              imported: true,
            });
      }
      await store(next);
      setSel("all");
      setMessage(null);
    } catch (err) {
      setMessage(err instanceof SyntaxError ? "That file isn't valid JSON." : err.message);
    }
  }

  function onExport() {
    const stamp = new Date().toISOString().slice(0, 16).replace(/:/g, "");
    if (single) downloadJson(`eye-test-${stamp}.json`, single);
    else downloadJson(`eye-tests-${stamp}.json`, { kind: "nua-eye-tests", imageId: imageKey, tests: chosen });
  }

  async function onDelete() {
    if (!confirmDelete) return setConfirmDelete(true);
    setConfirmDelete(false);
    await store(tests.filter((t) => t.id !== single.id)).catch((e) => setMessage(e.message));
    setSel("all");
  }

  const r = score?.regions;
  const people = new Set(chosen.map((t) => t.participant)).size;

  return (
    <section className="et" aria-labelledby="et-title">
      <div className="et-head">
        <div>
          <p className="eyebrow">Experimental · webcam</p>
          <h3 id="et-title">Test with your eyes</h3>
          <p>
            {tests.length
              ? "Where people actually looked, measured with a webcam, next to the predicted gaze."
              : "Look at this design for a few seconds while your webcam measures where your eyes go, and see how well the prediction matches. Everything stays on this device."}
          </p>
        </div>
        <div className="et-actions">
          {tests.length > 0 && (
            <select
              value={sel}
              onChange={(e) => (setSel(e.target.value), setConfirmDelete(false))}
              aria-label="Which test"
            >
              {tests.length > 1 && <option value="all">All {tests.length} tests combined</option>}
              {tests.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.participant}, {when(t.createdAt)}
                </option>
              ))}
            </select>
          )}
          <button className="pill" onClick={() => setOpen(true)} disabled={!imageKey}>
            {tests.length ? "Test again" : "Test with your eyes"}
          </button>
        </div>
      </div>

      {message && <p className="error">{message}</p>}

      {score && (
        <>
          <div className="et-maps">
            <figure className="et-map">
              <figcaption>Predicted (UNISAL)</figcaption>
              <Heat preview={preview} sal={result.saliency} />
            </figure>
            <figure className="et-map">
              <figcaption>
                Measured (
                {single
                  ? single.participant
                  : `${chosen.length} tests, ${people} ${people === 1 ? "person" : "people"}`}
                )
              </figcaption>
              <Heat
                preview={preview}
                sal={score.measured}
                fixations={single ? single.recording.fixations : null}
                floor
              />
            </figure>
          </div>

          <div className="et-scores">
            <div>
              <span className="k">CC, UNISAL</span>
              <span className={`v ${score.beatsCentre.cc ? "win" : ""}`}>{f(score.unisal.cc)}</span>
            </div>
            <div>
              <span className="k">CC, centre-only guess</span>
              <span className={`v ${score.beatsCentre.cc ? "" : "win"}`}>{f(score.centre.cc)}</span>
            </div>
            <div>
              <span className="k">NSS, UNISAL</span>
              <span className={`v ${score.beatsCentre.nss ? "win" : ""}`}>{f(score.unisal.nss)}</span>
            </div>
            <div>
              <span className="k">NSS, centre-only guess</span>
              <span className={`v ${score.beatsCentre.nss ? "" : "win"}`}>{f(score.centre.nss)}</span>
            </div>
          </div>
          <p className="et-verdict">
            {score.fixations < 3 ? "Too few fixations landed on the design to score it. Test again." : verdict(score)}
            {chosen.length === 1 && score.fixations >= 3
              ? " One person's few seconds is noisy: import tests from others before drawing conclusions."
              : ""}
          </p>

          <table className="et-table">
            <thead>
              <tr>
                <th>Region</th>
                <th>Share of looking time</th>
                <th>First look, measured</th>
                <th>First look, predicted</th>
              </tr>
            </thead>
            <tbody>
              {r.rows.map((row) => (
                <tr key={row.type}>
                  <td>{row.label}</td>
                  <td>{Math.round(row.dwellShare * 100)}%</td>
                  <td>
                    {secs(row.firstMs) || "not looked at"}
                    {chosen.length > 1 && row.seenBy ? ` (median, ${row.seenBy} of ${chosen.length})` : ""}
                  </td>
                  <td>{secs(row.predictedFirstMs) || "not in 3 s"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="hint">
            Order of first looks, measured: {r.measuredOrder.map((t) => TYPE_LABEL[t]).join(" → ") || "none"}.
            Predicted: {r.predictedOrder.map((t) => TYPE_LABEL[t]).join(" → ") || "none"}.{" "}
            {r.measuredOrder.length ? (r.sameFirst ? "Same first region." : "Different first region.") : ""} The
            prediction covers 3 s; the measurement covers the whole view.
          </p>

          {single && (
            <>
              <div className="et-flags">
                <span className="chip">Calibration {f(single.calibration.accuracyDeg, 1)}°</span>
                {single.calibration.reused && <span className="chip">reused calibration</span>}
                {!single.calibration.passes && <span className="chip warn">low accuracy</span>}
                {single.recording.flags.coarse && <span className="chip warn">coarse: design shown small</span>}
                {single.quality.lowFps && <span className="chip warn">low frame rate</span>}
                {single.quality.framingJumps > 0 && <span className="chip warn">camera zooms detected</span>}
                {single.glasses && <span className="chip">glasses</span>}
                {single.imported && <span className="chip">imported</span>}
              </div>
              <p className="hint">
                {single.recording.fixations.length} fixations in {single.viewMs / 1000} s
                {single.recording.droppedOnCross ? " (the one on the starting cross not counted)" : ""},{" "}
                {Math.round(single.recording.samplesInImage * 100)}% of gaze samples on the design. Fixations found with
                a {f(single.recording.thresholdDeg, 1)}° dispersion threshold and blurred by the calibration error.
                Distance {Math.round(single.distance.cm)} cm ({single.distance.method}),{" "}
                {Math.round(single.quality.medianFps)} fps.
              </p>
              {score.path?.fixations.length > 0 && (
                <div className="et-replay">
                  <h4>Replay</h4>
                  <GazePlayer
                    preview={preview}
                    saliency={replayMap}
                    path={score.path}
                    heat
                    cta={result.metrics.ctaCandidate}
                    windowMs={single.viewMs}
                    measured
                  />
                </div>
              )}
            </>
          )}

          <p className="hint">
            CC compares the shapes of the two maps (1 = the same, 0 = unrelated). NSS is how far above average the
            predicted map is where the eyes actually stopped (0 = chance). The centre-only guess is a blob in the middle
            of the design: a prediction that can&apos;t beat it adds nothing. Webcam gaze is accurate to about the size
            of a button, so read regions, not words.
          </p>
        </>
      )}

      <div className="lab-actions">
        <button className="ghost" onClick={() => fileInput.current?.click()} disabled={!imageKey}>
          Import tests (JSON)
        </button>
        {chosen.length > 0 && (
          <button className="ghost" onClick={onExport}>
            Export {single ? "this test" : "these tests"} (JSON)
          </button>
        )}
        {single && (
          <button className="ghost" onClick={onDelete}>
            {confirmDelete ? "Click again to delete" : "Delete this test"}
          </button>
        )}
        <input ref={fileInput} type="file" accept="application/json,.json" multiple hidden onChange={onImport} />
      </div>

      {open && <EyeTest record={{ id: imageKey }} preview={preview} onDone={onDone} onClose={() => setOpen(false)} />}
    </section>
  );
}
