"use client";

import { useEffect, useRef, useState } from "react";
import { C, rgb, sampleGrid } from "./pixel";
import { loadSurfaceData } from "../../lib/brain";
import { REGIONS } from "../../lib/regions";
import { useLatest } from "../../lib/hooks";
import { pace, paced } from "./pace";

// Metrics as one scroll-scrubbed stage, built to read differently from the brain section above:
// a timeline of four results across the top, the visual on the left inside a specimen frame, the
// copy on the right. One field of particles moves between four states:
//   brain   the real ICBM152 cortex (one particle per sampled vertex), lit by the attention map
//   gaze    the sample screenshot in blocks, lit by its predicted gaze, with its fixations in order
//   layout  the same blocks, sorted into empty, detail and imagery
//   deep    the same blocks with what the vision model found on the sample, by kind
// The scroll drives everything directly, so something always answers it: while a result holds, a
// scan line reads across the visual and the tab fills; between results, a long transition carries
// each particle from one state to the next, scrubbed by the scroll and reversible. Tabs jump to a
// result. Each state answers the pointer. With reduced motion the tabs switch states in place.

const COLS = 96,
  ROWS = 48;
const N = COLS * ROWS;
const HOLD = 0.8; // screens of scroll a result holds
const MOVE = 0.7; // screens of scroll a transition takes
const LEAD = 0.15; // scroll before the first hold starts

const STATES = [
  {
    key: "brain",
    tab: "Brain model",
    title: "Brain maps from 13,000 studies",
    lead: "Where research places the functions your design calls on: literature context, not a recording.",
    how: [
      "One NeuroQuery map per function",
      "Weights from your measurements, formula shown",
      "Drawn on the ICBM152 surface, AAL region names",
    ],
    assumes: [
      ["Literature context, not a scan", "no brain is recorded or predicted"],
      ["Population average", "where research places a function, not one person"],
    ],
    source: "NeuroQuery, Dockès et al. 2020 · ICBM152 · AAL atlas, Tzourio-Mazoyer et al. 2002",
    hint: "Hover to name a region",
  },
  {
    key: "gaze",
    tab: "Predicted gaze",
    title: "Attention, from real eye‑tracking",
    lead: "A published gaze model, trained on where real people looked, predicts the first three seconds.",
    how: [
      "Gaze model trained on human fixations",
      "Fixation map computed in your browser",
      "Scanpath from winner-take-all and inhibition of return",
    ],
    assumes: [
      ["Free viewing", "no specific task in mind"],
      ["First 3 seconds", "before reading and intent take over"],
      ["Still image", "motion pulls the eye, so animation is underrated"],
      ["Trained on photos", "a strong prior for UIs, not a recording"],
    ],
    source: "UNISAL, Droste et al. 2020 · MIT1003, Judd et al. 2009 · Itti, Koch & Niebur 1998",
    hint: "Hover for the fovea",
  },
  {
    key: "layout",
    tab: "Layout check",
    title: "A layout check you can audit",
    lead: "Six measures straight from the pixels. No AI, and the same numbers every time.",
    how: [
      "Screen read in small blocks",
      "Blocks sorted into empty, detail and imagery",
      "Contrast checked against WCAG, other limits are working defaults",
    ],
    assumes: [
      ["Filled buttons only", "ghost buttons and text links are skipped"],
      ["Context matters", "a splash screen is not a dashboard"],
    ],
    source: "WCAG 2.2 · 1.4.11 Non-text Contrast · OKLab colour space",
    hint: "Hover to read a block",
  },
  {
    key: "deep",
    tab: "Deep research",
    title: "A review that gives its reasons",
    lead: "On request, a vision model reads the screen's content and names the principle behind each issue.",
    how: [
      "Finds text, faces, objects, prices and actions",
      "Adds five content-based brain functions",
      "Cites Hick's law, Fitts's law, Gestalt and hierarchy",
    ],
    assumes: [
      ["Opt-in, cloud", "sent to Mistral (EU), skip personal data"],
      ["Models misread", "the measured numbers stay the evidence"],
    ],
    source: "Hick 1952 · Fitts 1954 · Mistral API",
    hint: "Hover to see what was found",
  },
];

// What the vision model found on the sample page (fractions of the image), as in the report.
const FOUND = [
  { kind: "Text", label: "Headline", box: [0.227, 0.255, 0.245, 0.112] },
  { kind: "Text", label: "Body copy", box: [0.227, 0.45, 0.212, 0.138] },
  { kind: "Action", label: "Primary CTA", box: [0.228, 0.612, 0.108, 0.05] },
  { kind: "Action", label: "Secondary link", box: [0.34, 0.612, 0.072, 0.05] },
  { kind: "Action", label: "Nav, 5 links", box: [0.455, 0.013, 0.171, 0.03] },
  { kind: "Object", label: "3D sculpture", box: [0.513, 0.181, 0.279, 0.569] },
  { kind: "Social", label: "Published paper", box: [0.51, 0.893, 0.131, 0.074] },
  { kind: "Reward", label: "Award", box: [0.66, 0.893, 0.131, 0.074] },
];
const KIND_COL = {
  Text: C.phosphor,
  Action: C.lime,
  Object: [140, 171, 135],
  Social: [156, 191, 147],
  Reward: [156, 191, 147],
};
const COUNTS = [
  ["Text", "3 blocks"],
  ["Actions", "8"],
  ["Value cues", "1"],
  ["Faces", "0"],
];

// Block classes, the way the layout check sorts them.
const classify = (std) => (std < 0.018 ? "Empty" : std > 0.05 ? "Detail" : "Imagery");

function heat(v) {
  if (v < 0.15) return [C.ink1, 0.5];
  if (v < 0.35) return [C.ink2, 0.8];
  if (v < 0.55) return [C.ink3, 1];
  if (v < 0.75) return [C.lime, 0.75];
  if (v < 0.9) return [C.lime, 1];
  return [C.phosphor, 1];
}

// Where the scroll is: the result shown (a), the next (b), the transition between them (t, 0 while
// holding), how far the hold has run (h), and each tab's own progress.
function timeline(u) {
  const n = STATES.length;
  let x = Math.max(0, u - LEAD);
  for (let i = 0; i < n; i++) {
    if (x < HOLD || i === n - 1) return { a: i, b: i, t: 0, h: Math.min(1, x / HOLD) };
    x -= HOLD;
    if (x < MOVE) return { a: i, b: i + 1, t: x / MOVE, h: 1 };
    x -= MOVE;
  }
  return { a: n - 1, b: n - 1, t: 0, h: 1 };
}
const startOf = (j) => LEAD + j * (HOLD + MOVE);
const TOTAL = LEAD + STATES.length * HOLD + (STATES.length - 1) * MOVE;
export const MT_HEIGHT_VH = Math.round((1 + TOTAL + 0.2) * 100);

const easeIO = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);

export default function MetricsTour() {
  const sectionRef = useRef(null);
  const canvasRef = useRef(null);
  const tabsRef = useRef(null);
  const [state, setState] = useState(0);
  const [tip, setTip] = useState(null);
  const [info, setInfo] = useState({ white: null, fix: [], cta: null });
  const [geo, setGeo] = useState(null);
  const [settled, setSettled] = useState(true);
  const [next, setNext] = useState(null);
  const forced = useRef({ s: null, wake: null });
  const stateRef = useLatest(state);

  const goTo = (j) => {
    const section = sectionRef.current;
    if (!section) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      forced.current.s = j;
      setState(j);
      forced.current.wake?.();
      return;
    }
    const top = section.getBoundingClientRect().top + window.scrollY;
    window.scrollTo({ top: top + (startOf(j) + HOLD * 0.3) * pace(section) * window.innerHeight, behavior: "smooth" });
  };

  useEffect(() => {
    const section = sectionRef.current;
    const canvas = canvasRef.current;
    const tabs = [...tabsRef.current.querySelectorAll("button")];
    let disposed = false,
      raf = 0,
      visible = false,
      dpr = 1,
      W = 0,
      H = 0,
      box = { x: 0, y: 0, w: 1, h: 1 },
      bs = 1,
      ready = false;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const ctx = canvas.getContext("2d");
    const pointer = { x: -999, y: -999 };

    const tx = STATES.map(() => new Float32Array(N));
    const ty = STATES.map(() => new Float32Array(N));
    const col = STATES.map(() => new Array(N));
    const alpha = STATES.map(() => new Float32Array(N));
    const px = new Float32Array(N),
      py = new Float32Array(N),
      lag = new Float32Array(N);
    const brainLabel = new Uint8Array(N);
    let grid = null,
      sal = null;
    for (let i = 0; i < N; i++) lag[i] = ((i * 2654435761) % 1000) / 1000;

    Promise.all([loadSurfaceData(), sampleGrid(COLS, ROWS), fetch("/demo/sample.json").then((r) => r.json())]).then(
      ([surf, g, sample]) => {
        if (disposed) return;
        grid = g;
        const bin = atob(sample.map);
        sal = new Float32Array(N);
        for (let y = 0; y < ROWS; y++)
          for (let x = 0; x < COLS; x++) {
            const sx = Math.floor(((x + 0.5) / COLS) * sample.w),
              sy = Math.floor(((y + 0.5) / ROWS) * sample.h);
            sal[y * COLS + x] = bin.charCodeAt(sy * sample.w + sx) / 255;
          }

        // Brain: a lateral view of the left hemisphere, every k-th vertex, lit by the attention map.
        const { nv, positions, values, labels, meta } = surf;
        const ti = meta.terms.findIndex((t) => t.key === "attention");
        const sorted = values
          .slice(ti * 2 * nv, ti * 2 * nv + nv)
          .filter((v) => v > 0)
          .sort();
        const top = Math.max(1, sorted[Math.floor(sorted.length * 0.99)] || 1);
        let y0 = Infinity,
          y1 = -Infinity,
          z0 = Infinity,
          z1 = -Infinity;
        for (let v = 0; v < nv; v++) {
          y0 = Math.min(y0, positions[v * 3 + 1]);
          y1 = Math.max(y1, positions[v * 3 + 1]);
          z0 = Math.min(z0, positions[v * 3 + 2]);
          z1 = Math.max(z1, positions[v * 3 + 2]);
        }
        const span = Math.max(y1 - y0, (z1 - z0) * 2) * 1.08;
        const stride = nv / N;
        for (let i = 0; i < N; i++) {
          const v = Math.min(nv - 1, Math.floor(i * stride));
          tx[0][i] = 0.5 - (positions[v * 3 + 1] - (y0 + y1) / 2) / span;
          ty[0][i] = 0.5 - ((positions[v * 3 + 2] - (z0 + z1) / 2) / span) * 2;
          const lateral = Math.min(1, Math.max(0, -positions[v * 3] / 60));
          const act = Math.min(1, values[ti * 2 * nv + v] / top);
          const [c, al] =
            act > 0.25 ? heat(0.55 + act * 0.45) : [lateral > 0.55 ? C.ink3 : C.ink2, 0.5 + lateral * 0.5];
          col[0][i] = c;
          alpha[0][i] = al;
          brainLabel[i] = labels[v];
        }

        for (let i = 0; i < N; i++) {
          const x = i % COLS,
            y = Math.floor(i / COLS);
          const gx = (x + 0.5) / COLS,
            gy = (y + 0.5) / ROWS;
          for (const s of [1, 2, 3]) {
            tx[s][i] = gx;
            ty[s][i] = gy;
          }
          const std = g.std[i],
            lum = g.lum[i];
          const cls = classify(std);
          if (cls === "Empty") [col[2][i], alpha[2][i]] = [C.ink1, 0.6];
          else if (cls === "Detail") [col[2][i], alpha[2][i]] = [std > 0.12 ? C.phosphor : C.lime, 1];
          else [col[2][i], alpha[2][i]] = [[140, 171, 135], 0.9];
          [col[1][i], alpha[1][i]] = heat(sal[i]);
          const f = FOUND.find(
            (o) => gx >= o.box[0] && gx <= o.box[0] + o.box[2] && gy >= o.box[1] && gy <= o.box[1] + o.box[3]
          );
          if (f) [col[3][i], alpha[3][i]] = [KIND_COL[f.kind], 0.95];
          else [col[3][i], alpha[3][i]] = [lum > 0.2 ? C.ink2 : C.ink1, 0.5];
        }
        setInfo({ white: sample.stats.whitespace, fix: sample.fixations.map((f) => [f.x, f.y]), cta: sample.ctaHit });
        ready = true;
        layout();
        setGeo({ ...box });
        for (let i = 0; i < N; i++) {
          px[i] = box.x + X(0, i) * box.w;
          py[i] = box.y + Y(0, i) * box.h;
        }
        start();
      }
    );

    const layout = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = canvas.clientWidth;
      H = canvas.clientHeight;
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      const pad = 24;
      const bw = Math.min(W - pad * 2, (H - pad * 2) * 2),
        bh = bw / 2;
      box = { x: (W - bw) / 2, y: (H - bh) / 2, w: bw, h: bh };
      // The cortex is narrower than the page, so it gets the frame's spare height.
      bs = Math.max(1, Math.min((H - pad * 2) / bh, (W - pad * 2) / (bw * 0.64), 1.6));
    };
    layout();

    const X = (s, i) => (s === 0 ? 0.5 + (tx[0][i] - 0.5) * bs : tx[s][i]);
    const Y = (s, i) => (s === 0 ? 0.5 + (ty[0][i] - 0.5) * bs : ty[s][i]);

    const scrolled = () => paced(-section.getBoundingClientRect().top / window.innerHeight, pace(section));
    let u = 0,
      lastShown = -1,
      lastSettled = true,
      lastNext = null;

    const draw = (tl) => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const cell = box.w / COLS;
      const sz = (s) => (s === 0 ? 2.2 : cell * 0.72);
      const lensR = cell * 9;
      const holding = tl.t === 0;
      // The scan line: reads across the visual while a result holds.
      const scanX = box.x + tl.h * box.w;
      for (let i = 0; i < N; i++) {
        const k = Math.min(1, Math.max(0, tl.t * 1.6 - lag[i] * 0.6));
        const s = k > 0.5 ? tl.b : tl.a;
        let c = col[s][i],
          a = alpha[s][i];
        if (holding && s === 1) {
          const dx = px[i] - pointer.x,
            dy = py[i] - pointer.y;
          if (dx * dx + dy * dy < lensR * lensR) {
            const l = grid.lum[i];
            c = l > 0.5 ? C.phosphor : l > 0.25 ? C.ink3 : C.ink1;
            a = 1;
          }
        }
        if (holding && !reduce && tl.h < 1) {
          const d = Math.abs(px[i] - scanX);
          if (d < cell * 2) a = Math.min(1, a + 0.45 * (1 - d / (cell * 2)));
        }
        if (a < 0.03) continue;
        const size = Math.max(2, Math.round((sz(tl.a) + (sz(tl.b) - sz(tl.a)) * easeIO(k)) * dpr));
        ctx.fillStyle = rgb(c, a);
        ctx.fillRect(Math.round(px[i] * dpr), Math.round(py[i] * dpr), size, size);
      }
      if (holding && !reduce && tl.h > 0 && tl.h < 1) {
        ctx.fillStyle = rgb(C.lime, 0.35);
        ctx.fillRect(
          Math.round(scanX * dpr),
          Math.round(box.y * dpr),
          Math.max(1, Math.round(dpr)),
          Math.round(box.h * dpr)
        );
      }
    };

    const frame = () => {
      raf = 0;
      if (disposed || !ready) return;
      const target = scrolled();
      u += (target - u) * 0.16;
      if (Math.abs(target - u) < 0.0005) u = target;
      const tl =
        reduce || forced.current.s != null
          ? { a: forced.current.s ?? 0, b: forced.current.s ?? 0, t: 0, h: 1 }
          : timeline(u);

      // The transition is scrubbed: each particle sits between its two targets, departing in a wave.
      let moving = false;
      const repel = tl.t === 0 && tl.a === 0;
      for (let i = 0; i < N; i++) {
        const k = easeIO(Math.min(1, Math.max(0, tl.t * 1.6 - lag[i] * 0.6)));
        // Mid-flight, particles arc upward a little, so the move reads as travel, not a crossfade.
        const lift = Math.sin(k * Math.PI) * box.h * 0.08 * (lag[i] - 0.5);
        let gx = box.x + (X(tl.a, i) + (X(tl.b, i) - X(tl.a, i)) * k) * box.w,
          gy = box.y + (Y(tl.a, i) + (Y(tl.b, i) - Y(tl.a, i)) * k) * box.h + lift;
        if (repel) {
          const dx = gx - pointer.x,
            dy = gy - pointer.y,
            d2 = dx * dx + dy * dy;
          if (d2 < 1600 && d2 > 0.01) {
            const f = (1 - Math.sqrt(d2) / 40) * 14;
            gx += (dx / Math.sqrt(d2)) * f;
            gy += (dy / Math.sqrt(d2)) * f;
          }
        }
        if (reduce) {
          px[i] = gx;
          py[i] = gy;
          continue;
        }
        px[i] += (gx - px[i]) * 0.3;
        py[i] += (gy - py[i]) * 0.3;
        if (Math.abs(gx - px[i]) + Math.abs(gy - py[i]) > 0.05) moving = true;
      }
      draw(tl);

      // The tabs: which one is shown, and how far each has run.
      const shown = tl.t < 0.5 ? tl.a : tl.b;
      if (shown !== lastShown) {
        lastShown = shown;
        setState(shown);
        setTip(null);
      }
      const isSettled = tl.t === 0;
      if (isSettled !== lastSettled) setSettled((lastSettled = isSettled));
      const nx = isSettled ? null : tl.t < 0.5 ? tl.b : tl.a;
      if (nx !== lastNext) setNext((lastNext = nx));
      tabs.forEach((el, j) => {
        let p;
        if (reduce) p = j === shown ? 1 : 0;
        else {
          const local = (u - startOf(j)) / (HOLD + (j < STATES.length - 1 ? MOVE : 0));
          p = Math.min(1, Math.max(0, local));
        }
        el.style.setProperty("--p", p.toFixed(3));
      });

      const scrolling = Math.abs(target - u) > 0.0005;
      if (visible && (moving || scrolling || pointer.x > -999)) raf = requestAnimationFrame(frame);
    };
    const start = () => {
      if (!raf && ready) raf = requestAnimationFrame(frame);
    };
    forced.current.wake = start;

    const onMove = (e) => {
      const r = canvas.getBoundingClientRect();
      pointer.x = e.clientX - r.left;
      pointer.y = e.clientY - r.top;
      start();
      if (!ready) return;
      const s = stateRef.current;
      const fx = (pointer.x - box.x) / box.w,
        fy = (pointer.y - box.y) / box.h;
      if (fx < 0 || fx > 1 || fy < 0 || fy > 1) return setTip(null);
      let text = null;
      if (s === 0) {
        let best = -1,
          bd = 144;
        for (let i = 0; i < N; i++) {
          const dx = px[i] - pointer.x,
            dy = py[i] - pointer.y,
            d = dx * dx + dy * dy;
          if (d < bd) {
            bd = d;
            best = i;
          }
        }
        const reg = best >= 0 ? REGIONS[brainLabel[best]] : null;
        text = reg ? reg.name : null;
      } else {
        const x = Math.min(COLS - 1, Math.floor(fx * COLS)),
          y = Math.min(ROWS - 1, Math.floor(fy * ROWS));
        const i = y * COLS + x;
        if (s === 2) text = `${classify(grid.std[i])} block`;
        if (s === 1) text = `Predicted attention ${Math.round(sal[i] * 100)}%`;
        if (s === 3) {
          const f = FOUND.find(
            (o) => fx >= o.box[0] && fx <= o.box[0] + o.box[2] && fy >= o.box[1] && fy <= o.box[1] + o.box[3]
          );
          text = f ? `${f.kind} · ${f.label}` : null;
        }
      }
      setTip(text ? { x: pointer.x, y: pointer.y, text } : null);
    };
    const onLeave = () => {
      pointer.x = pointer.y = -999;
      setTip(null);
      start();
    };
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerleave", onLeave);

    const io = new IntersectionObserver(
      ([e]) => {
        visible = e.isIntersecting;
        if (visible) start();
      },
      { rootMargin: "100px" }
    );
    io.observe(section);
    const onScroll = () => start();
    window.addEventListener("scroll", onScroll, { passive: true });
    let rt = 0;
    const ro = new ResizeObserver(() => {
      clearTimeout(rt);
      rt = setTimeout(() => {
        layout();
        if (ready) setGeo({ ...box });
        start();
      }, 120);
    });
    ro.observe(canvas);

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      clearTimeout(rt);
      io.disconnect();
      ro.disconnect();
      window.removeEventListener("scroll", onScroll);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerleave", onLeave);
    };
  }, [stateRef]);

  useEffect(() => {
    const list = tabsRef.current;
    const el = list?.children[state];
    if (!el || list.scrollWidth <= list.clientWidth) return;
    list.scrollTo({ left: el.offsetLeft - 16, behavior: "smooth" });
  }, [state]);

  const st = STATES[state];
  const caption =
    st.key === "brain"
      ? "Cortex vertices from ICBM152, lit by the attention map"
      : st.key === "layout"
        ? info.white != null
          ? `${info.white}% white space on the sample page`
          : ""
        : st.key === "gaze"
          ? `${info.fix.length} predicted fixations in 3 s${info.cta ? ` · CTA seen at ${(info.cta.start / 1000).toFixed(1)} s` : ""}`
          : COUNTS.map(([a, b]) => `${a} ${b}`).join(" · ");

  return (
    <section
      className="mt"
      id="metrics"
      ref={sectionRef}
      aria-labelledby="mt-h"
      style={{ "--mt-h": `${MT_HEIGHT_VH}vh` }}
    >
      <div className="mt-stage">
        <header className="mt-top">
          <div className="mt-head">
            <p className="eyebrow">Metrics</p>
            <h2 id="mt-h">What each result means</h2>
          </div>
          <p className="mt-nav-hint mono" aria-hidden="true">
            Scroll, or pick a result
          </p>
          <div className="mt-tabs" role="tablist" aria-label="Results" ref={tabsRef}>
            {STATES.map((s, j) => (
              <button
                key={s.key}
                type="button"
                role="tab"
                aria-selected={j === state}
                className={j === state ? "on" : ""}
                onClick={() => goTo(j)}
              >
                <span className="mt-tab-n mono">{String(j + 1).padStart(2, "0")}</span>
                <span className="mt-tab-name">{s.tab}</span>
                <i className="mt-fill" aria-hidden="true" />
              </button>
            ))}
          </div>
        </header>

        <div className={`mt-visual ${settled ? "" : "moving"}`}>
          <canvas ref={canvasRef} className="mt-canvas" aria-hidden="true" />
          {st.key === "gaze" && settled && geo && info.fix.length > 0 && (
            <ol className="mt-fix" aria-hidden="true">
              {info.fix.map(([x, y], i) => (
                <li key={i} style={{ left: geo.x + x * geo.w, top: geo.y + y * geo.h, "--i": i }}>
                  {i + 1}
                </li>
              ))}
            </ol>
          )}
          {tip && settled && (
            <div className="mt-tip mono" style={{ left: tip.x, top: tip.y }}>
              {tip.text}
            </div>
          )}
          <p className="mt-cap mono" key={`${st.key}-cap`}>
            <span>{settled ? caption : `Rebuilding as ${STATES[next ?? state].tab.toLowerCase()}`}</span>
            <em>{settled ? st.hint : "Keep scrolling"}</em>
          </p>
        </div>

        <div className={`mt-copy ${settled ? "" : "dim"}`} key={st.key} role="tabpanel">
          <p className="mt-count mono">
            <b>{String(state + 1).padStart(2, "0")}</b> / {String(STATES.length).padStart(2, "0")}
          </p>
          <h3>{st.title}</h3>
          <p className="mt-lead">{st.lead}</p>
          <ol className="mt-how">
            {st.how.map((h, i) => (
              <li key={h}>
                <span className="mono">{String(i + 1).padStart(2, "0")}</span>
                {h}
              </li>
            ))}
          </ol>
          <div className="mt-assume">
            <h4>Assumes</h4>
            <ul>
              {st.assumes.map(([b, t]) => (
                <li key={b}>
                  <strong>{b}</strong> <span>{t}</span>
                </li>
              ))}
            </ul>
          </div>
          <p className="mt-source mono">{st.source}</p>
        </div>
      </div>
    </section>
  );
}
