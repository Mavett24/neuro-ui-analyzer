"use client";

import { useEffect, useRef, useState } from "react";
import { deleteSession, downloadJson, listSessions, saveSession } from "../../lib/webcam/store";
import { GATE, VERDICT_TEXT, gateSummary } from "../../lib/webcam/validation";

// Saved calibration sessions and the Phase 2 gate: median validation accuracy without glasses
// decides go, improvement round or scope-down. The table copies as Markdown for the PRD.

const f = (v, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : "–");
const day = (t) =>
  new Date(t).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

// Calibrations made for an eye test in the Analyzer are kept for reuse but are not gate sessions.
const gateOnly = (list) => list.filter((s) => s.purpose !== "eye-test");

function markdown(sessions, g) {
  const rows = sessions.map(
    (s) =>
      `| ${new Date(s.createdAt).toISOString().slice(0, 16).replace("T", " ")} | ${s.device?.label || ""} | ${s.glasses ? "yes" : "no"} | ${f(s.validation.accuracyDeg)}° | ${f(s.validation.precisionDeg, 2)}° | ${f(s.validation.centerBaselineDeg)}° | ${f(s.distance?.cm, 0)} cm (${s.distance?.method}) | ${f(s.quality?.medianFps, 0)} |`
  );
  return [
    "| Date (UTC) | Laptop | Glasses | Accuracy | Precision | Centre baseline | Distance | FPS |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...rows,
    "",
    `Median without glasses: ${f(g.noGlasses.medianDeg, 2)}° (n=${g.noGlasses.n}). With glasses: ${f(g.glasses.medianDeg, 2)}° (n=${g.glasses.n}). Difference: ${f(g.diffDeg, 2)}°.`,
    `Verdict: ${VERDICT_TEXT[g.verdict]}`,
  ].join("\n");
}

export default function GatePanel({ refresh }) {
  const [sessions, setSessions] = useState([]);
  const [copied, setCopied] = useState(false);
  const [importMsg, setImportMsg] = useState(null);
  const file = useRef(null);

  useEffect(() => {
    let live = true;
    listSessions().then((list) => live && setSessions(gateOnly(list)));
    return () => {
      live = false;
    };
  }, [refresh]);

  const reload = () => listSessions().then((list) => setSessions(gateOnly(list)));
  const g = gateSummary(sessions);

  async function remove(id) {
    await deleteSession(id).catch(() => {});
    reload();
  }

  async function importFiles(e) {
    const files = [...(e.target.files || [])];
    let n = 0;
    for (const fl of files) {
      try {
        const data = JSON.parse(await fl.text());
        for (const s of Array.isArray(data) ? data : [data])
          if (s?.kind === "nua-gaze-session" && s.id && s.validation) {
            await saveSession(s);
            n++;
          }
      } catch {}
    }
    setImportMsg(`${n} session${n === 1 ? "" : "s"} imported.`);
    e.target.value = "";
    reload();
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(markdown(sessions, g));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {}
  }

  return (
    <section className="lab-gate">
      <p className="eyebrow">Phase 2 gate</p>
      <h2>Accuracy across sessions</h2>
      <p className="sub">
        {GATE.sessionsPerCondition} sessions without glasses and {GATE.sessionsPerCondition} with, on the same laptop
        screen. Go at a median of {GATE.go}° or better without glasses.
      </p>

      <div className="gate-cards">
        <div className="panel">
          <span className="k">Without glasses</span>
          <span className="v">{f(g.noGlasses.medianDeg, 2)}°</span>
          <span className="n">
            median of {g.noGlasses.n} / {GATE.sessionsPerCondition}
          </span>
        </div>
        <div className="panel">
          <span className="k">With glasses</span>
          <span className="v">{f(g.glasses.medianDeg, 2)}°</span>
          <span className="n">
            median of {g.glasses.n} / {GATE.sessionsPerCondition}
            {Number.isFinite(g.diffDeg) && `, ${g.diffDeg >= 0 ? "+" : ""}${f(g.diffDeg, 2)}° vs without`}
          </span>
        </div>
        <div className={`panel verdict ${g.verdict}`}>
          <span className="k">Verdict</span>
          <span className="t">{VERDICT_TEXT[g.verdict]}</span>
          {g.mixedScreens && (
            <span className="n warn-text">
              Sessions come from {g.screens.join(" and ")}: compare one screen at a time.
            </span>
          )}
        </div>
      </div>

      {sessions.length > 0 && (
        <div className="table-wrap">
          <table className="lab-table">
            <thead>
              <tr>
                <th>When</th>
                <th>Laptop</th>
                <th>Glasses</th>
                <th>Accuracy</th>
                <th>Precision</th>
                <th>Centre baseline</th>
                <th>Distance</th>
                <th>FPS</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {sessions.map((s) => (
                <tr key={s.id}>
                  <td>{day(s.createdAt)}</td>
                  <td>{s.device?.label || "–"}</td>
                  <td>{s.glasses ? "yes" : "no"}</td>
                  <td className="mono">{f(s.validation.accuracyDeg)}°</td>
                  <td className="mono">{f(s.validation.precisionDeg, 2)}°</td>
                  <td className="mono">{f(s.validation.centerBaselineDeg)}°</td>
                  <td className="mono">
                    {f(s.distance?.cm, 0)} cm <span className="muted">{s.distance?.method}</span>
                  </td>
                  <td className="mono">{f(s.quality?.medianFps, 0)}</td>
                  <td>
                    <button className="linklike" onClick={() => remove(s.id)} aria-label="Delete session">
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="lab-actions">
        <button className="ghost" onClick={copy} disabled={!sessions.length}>
          {copied ? "Copied" : "Copy as Markdown"}
        </button>
        <button
          className="ghost"
          onClick={() => downloadJson("gaze-sessions.json", sessions)}
          disabled={!sessions.length}
        >
          Export all (JSON)
        </button>
        <button className="ghost" onClick={() => file.current?.click()}>
          Import JSON
        </button>
        <input ref={file} type="file" accept="application/json,.json" multiple hidden onChange={importFiles} />
        {importMsg && <span className="hint">{importMsg}</span>}
      </div>
    </section>
  );
}
