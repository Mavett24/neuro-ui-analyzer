"use client";

import { useEffect, useRef, useState } from "react";
import { C, rgb, sampleGrid, reducedMotion } from "./pixel";
import { useLatest } from "../../lib/hooks";

// The method section's four windows. Each is a small particle scene that shows one principle
// instead of describing it, in the same pixel language as the brain sections. Square particles
// on whole pixels, springs toward targets, and the pointer parts them like the brain's lens.
// Each scene loops on its own, and hovering the window holds it on the part worth inspecting.
// Scenes run only while visible; with reduced motion each shows its settled state.
//
// data:     scattered study coordinates condense into one meta-analytic map, and back.
// estimate: a figure made of particles, with a cloud of uncertainty around it, that rearranges
//           into the formula behind it.
// repeat:   the sample screenshot, pixel by pixel, flows into four readings; every run lands on
//           exactly the same bars, because the same pixels always go to the same place.
// private:  the data moves inside your browser; only the opt-in review leaves, through one gap.

const mix = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];

// Deterministic random numbers, so every load and every run draws the same scene.
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
const gauss = (r) => Math.sqrt(-2 * Math.log(r() + 1e-9)) * Math.cos(2 * Math.PI * r());

function particle(x, y) {
  return { x, y, vx: 0, vy: 0, tx: x, ty: y, col: C.ink2, a: 1, ta: 1 };
}

// Points where text would be drawn, on a grid of `step` px.
function textPoints(lines, font, w, h, step) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "#fff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const lh = h / (lines.length + 1);
  lines.forEach(([text, f], i) => {
    // Shrink the font until the line fits with a margin.
    let size = parseFloat((f || font).match(/(\d+(\.\d+)?)px/)[1]);
    const set = () => (ctx.font = (f || font).replace(/\d+(\.\d+)?px/, `${size}px`));
    set();
    while (ctx.measureText(text).width > w * 0.84 && size > 8) {
      size -= 1;
      set();
    }
    ctx.fillText(text, w / 2, lh * (i + 1));
  });
  const d = ctx.getImageData(0, 0, w, h).data;
  const pts = [];
  for (let y = 0; y < h; y += step)
    for (let x = 0; x < w; x += step) if (d[(y * w + x) * 4 + 3] > 140) pts.push([x, y]);
  return pts;
}

// ---- Scenes. Each returns { ps, update(t, hover) -> caption key, size } ----

function sceneData(w, h) {
  const r = rng(7);
  const N = 900;
  const peaks = [
    [0.36, 0.42, 0.09, 1],
    [0.64, 0.36, 0.07, 0.8],
    [0.55, 0.66, 0.06, 0.6],
  ];
  const ps = [];
  for (let i = 0; i < N; i++) {
    const p = particle(r() * w, r() * h);
    // Scattered: where one study reported something. Map: where the studies agree.
    p.ax = 12 + r() * (w - 24);
    p.ay = 12 + r() * (h - 48);
    if (i < N * 0.72) {
      const k = r() < 0.48 ? 0 : r() < 0.6 ? 1 : 2;
      const [cx, cy, s, wt] = peaks[k];
      const gx = gauss(r),
        gy = gauss(r);
      p.bx = (cx + gx * s) * w;
      p.by = (cy + gy * s * 1.1) * (h - 28);
      p.heat = Math.exp(-(gx * gx + gy * gy) / 2) * wt;
    } else {
      p.bx = p.ax;
      p.by = p.ay;
      p.heat = 0;
    }
    ps.push(p);
  }
  return {
    ps,
    update(t, hover, still) {
      const map = still || hover || t % 6.4 > 3.2;
      for (const p of ps) {
        p.tx = map ? p.bx : p.ax;
        p.ty = map ? p.by : p.ay;
        p.col = map ? (p.heat > 0.55 ? C.phosphor : p.heat > 0.2 ? C.lime : mix(C.ink2, C.ink3, p.heat * 3)) : C.ink3;
        p.ta = map && !p.heat ? 0.45 : 1;
      }
      return map ? "map" : "studies";
    },
  };
}

function sceneEstimate(w, h) {
  const display = getComputedStyle(document.documentElement).getPropertyValue("--font-display");
  const mono = getComputedStyle(document.documentElement).getPropertyValue("--font-mono");
  const step = 3;
  const hh = h - 28; // keep the caption strip clear
  const figure = textPoints([["0.94", `400 ${Math.round(hh * 0.6)}px ${display}`]], "", w, hh, 2);
  const working = textPoints(
    [
      ["0.5", `500 ${Math.round(hh * 0.14)}px ${mono}`],
      ["+ 1.2 × contrast", `500 ${Math.round(hh * 0.14)}px ${mono}`],
      ["+ edges / 40", `500 ${Math.round(hh * 0.14)}px ${mono}`],
    ],
    "",
    w,
    hh,
    step
  );
  const r = rng(11);
  const cloud = 160;
  const N = Math.max(figure.length, working.length) + cloud;
  const ps = [];
  for (let i = 0; i < N; i++) {
    const p = particle(r() * w, r() * h);
    // The cloud: the uncertainty around the figure.
    p.cx = w / 2 + gauss(r) * w * 0.24;
    p.cy = hh / 2 + gauss(r) * hh * 0.18;
    p.f = figure[i] || null;
    p.wk = working[i] || null;
    ps.push(p);
  }
  return {
    ps,
    update(t, hover, still) {
      const show = !still && (hover || t % 7 > 3.5);
      for (const p of ps) {
        const tgt = show ? p.wk : p.f;
        if (tgt) {
          p.tx = tgt[0];
          p.ty = tgt[1];
          p.col = show ? C.lime : C.phosphor;
          p.ta = 1;
        } else {
          p.tx = p.cx;
          p.ty = p.cy;
          p.col = C.ink2;
          p.ta = show ? 0.1 : 0.35;
        }
      }
      return show ? "working" : "figure";
    },
  };
}

function sceneRepeat(w, h, grid) {
  const ps = [];
  const cell = 3;
  const top = 20,
    bottom = h - 36; // the caption sits below
  // Left: the sample screenshot, pixel by pixel. Right: four readings as bars.
  const sw = Math.floor((w * 0.5) / cell),
    sh = Math.floor((sw * grid.rows) / grid.cols);
  const ox = 12,
    oy = Math.round(top + (bottom - top - sh * cell) / 2);
  for (let y = 0; y < sh; y++)
    for (let x = 0; x < sw; x++) {
      const gx = Math.floor((x / sw) * grid.cols),
        gy = Math.floor((y / sh) * grid.rows);
      const l = grid.lum[gy * grid.cols + gx],
        s = grid.std[gy * grid.cols + gx];
      const p = particle(ox + x * cell, oy + y * cell);
      p.ax = p.x;
      p.ay = p.y;
      p.tone = Math.min(1, l * 2 + s * 3);
      ps.push(p);
    }
  // The sample's white space, clutter, colour and balance readings, drawn as proportions.
  const readings = [0.73, 0.37, 0.2, 0.79];
  const sum = readings.reduce((a, b) => a + b, 0);
  const counts = readings.map((v) => Math.round((ps.length * v) / sum));
  counts[counts.length - 1] = ps.length - counts.slice(0, -1).reduce((a, b) => a + b, 0);
  const rows = Math.floor((bottom - top) / cell);
  const barW = Math.ceil(Math.max(...counts) / rows);
  const gap = 2;
  const bx0 = Math.round(w - 12 - (readings.length * (barW + gap) - gap) * cell);
  let i = 0;
  counts.forEach((n, k) => {
    for (let j = 0; j < n; j++, i++) {
      const p = ps[i];
      p.bx = bx0 + k * (barW + gap) * cell + (j % barW) * cell;
      p.by = bottom - (Math.floor(j / barW) + 1) * cell;
      p.bar = k;
    }
  });
  return {
    ps,
    run: 1,
    update(t, hover, still) {
      const cyc = 6;
      const k = t % cyc;
      this.run = Math.floor(t / cyc) + 1;
      const bars = still || hover || (k > 1.6 && k < 5.2);
      for (const p of ps) {
        p.tx = bars ? p.bx : p.ax;
        p.ty = bars ? p.by : p.ay;
        p.col = bars ? (p.bar === 0 ? C.lime : C.ink3) : mix(C.ink2, C.phosphor, p.tone);
      }
      return bars ? "reading" : "screen";
    },
  };
}

function scenePrivate(w, h) {
  const r = rng(5);
  const ps = [];
  const x0 = 14,
    y0 = 16,
    x1 = Math.round(w * 0.7),
    y1 = h - 36;
  const gapY = (y0 + y1) / 2;
  // The browser boundary, with one gap on the right.
  const step = 4;
  for (let x = x0; x <= x1; x += step) {
    ps.push(Object.assign(particle(x, y0), { wall: true }));
    ps.push(Object.assign(particle(x, y1), { wall: true }));
  }
  for (let y = y0 + step; y < y1; y += step) {
    ps.push(Object.assign(particle(x0, y), { wall: true }));
    if (Math.abs(y - gapY) > 10) ps.push(Object.assign(particle(x1, y), { wall: true }));
  }
  // The review box outside.
  const rx0 = x1 + 28,
    rx1 = w - 14,
    ry0 = gapY - 26,
    ry1 = gapY + 26;
  for (let x = rx0; x <= rx1; x += step) {
    ps.push(Object.assign(particle(x, ry0), { wall: true, out: true }));
    ps.push(Object.assign(particle(x, ry1), { wall: true, out: true }));
  }
  for (let y = ry0 + step; y < ry1; y += step) {
    ps.push(Object.assign(particle(rx0, y), { wall: true, out: true }));
    ps.push(Object.assign(particle(rx1, y), { wall: true, out: true }));
  }
  const inside = [];
  for (let i = 0; i < 260; i++) {
    const p = particle(x0 + 8 + r() * (x1 - x0 - 16), y0 + 8 + r() * (y1 - y0 - 16));
    p.home = [p.x, p.y];
    p.seed = r() * 100;
    p.leaver = i < 22;
    p.dest = [rx0 + 6 + r() * (rx1 - rx0 - 12), ry0 + 6 + r() * (ry1 - ry0 - 12)];
    inside.push(p);
    ps.push(p);
  }
  return {
    ps,
    update(t, hover, still) {
      const share = !still && (hover || t % 8 > 5);
      for (const p of ps) {
        if (p.wall) {
          p.col = p.out ? (share ? C.ink3 : C.ink1) : C.ink3;
          p.ta = p.out ? (share ? 1 : 0.5) : 1;
          continue;
        }
        if (share && p.leaver) {
          // Through the gap, then into the review box.
          const throughGap = p.x < x1 + 4;
          p.tx = throughGap ? x1 + 10 : p.dest[0];
          p.ty = throughGap ? gapY : p.dest[1];
          p.col = C.phosphor;
        } else {
          // Wander inside the boundary.
          const wx = Math.sin(t * 0.7 + p.seed) * 10,
            wy = Math.cos(t * 0.6 + p.seed * 1.3) * 10;
          p.tx = Math.min(x1 - 6, Math.max(x0 + 6, (p.x > x1 ? p.home[0] : p.home[0]) + wx));
          p.ty = Math.min(y1 - 6, Math.max(y0 + 6, p.home[1] + wy));
          p.col = C.lime;
        }
        p.ta = 1;
      }
      return share ? "share" : "local";
    },
  };
}

const SCENES = { data: sceneData, estimate: sceneEstimate, repeat: sceneRepeat, private: scenePrivate };

export const CAPTIONS = {
  data: { studies: "Peaks reported across 13,459 papers", map: "Combined into one map" },
  estimate: { figure: "The estimate", working: "And the formula behind it" },
  repeat: { screen: "The same screenshot", reading: "The same reading, every run" },
  private: { local: "Analysis stays in your browser", share: "Only the opt-in review leaves" },
};

export default function MethodViz({ kind, hover }) {
  const ref = useRef(null);
  const hoverRef = useLatest(hover);
  const [caption, setCaption] = useState(null);
  const [run, setRun] = useState(1);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let disposed = false,
      raf = 0,
      visible = false,
      scene = null,
      w = 0,
      h = 0,
      dpr = 1,
      ctx = null;
    const still = reducedMotion();
    const pointer = { x: -999, y: -999 };
    let lastCap = null,
      lastRun = 0;

    const build = async () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      if (!w || !h) return;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx = canvas.getContext("2d");
      if (kind === "estimate") await document.fonts?.ready;
      const grid = kind === "repeat" ? await sampleGrid(64, 32) : null;
      if (disposed) return;
      scene = SCENES[kind](w, h, grid);
      if (still) {
        scene.update(0, false, true);
        for (const p of scene.ps) {
          p.x = p.tx;
          p.y = p.ty;
          p.a = p.ta;
        }
      }
      draw();
    };

    const draw = () => {
      if (!ctx || !scene) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const s = Math.max(2, Math.round(2.2 * dpr));
      for (const p of scene.ps) {
        if (p.a < 0.02) continue;
        ctx.fillStyle = rgb(p.col, p.a);
        ctx.fillRect(Math.round(p.x * dpr), Math.round(p.y * dpr), s, s);
      }
    };

    const t0 = performance.now();
    const frame = (now) => {
      raf = 0;
      if (disposed || !scene) return;
      const t = (now - t0) / 1000;
      const cap = scene.update(t, hoverRef.current, false);
      if (cap !== lastCap) setCaption((lastCap = cap));
      if (scene.run && scene.run !== lastRun) setRun((lastRun = scene.run));
      for (const p of scene.ps) {
        let fx = (p.tx - p.x) * 0.07,
          fy = (p.ty - p.y) * 0.07;
        const dx = p.x - pointer.x,
          dy = p.y - pointer.y,
          d2 = dx * dx + dy * dy;
        if (d2 < 900 && d2 > 0.01) {
          const f = (1 - Math.sqrt(d2) / 30) * 2.2;
          fx += (dx / Math.sqrt(d2)) * f;
          fy += (dy / Math.sqrt(d2)) * f;
        }
        p.vx = (p.vx + fx) * 0.78;
        p.vy = (p.vy + fy) * 0.78;
        p.x += p.vx;
        p.y += p.vy;
        p.a += (p.ta - p.a) * 0.1;
      }
      draw();
      if (visible) raf = requestAnimationFrame(frame);
    };
    const start = () => {
      if (!raf && !still && scene) raf = requestAnimationFrame(frame);
    };

    const onMove = (e) => {
      const r = canvas.getBoundingClientRect();
      pointer.x = e.clientX - r.left;
      pointer.y = e.clientY - r.top;
    };
    const onLeave = () => {
      pointer.x = pointer.y = -999;
    };
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerleave", onLeave);

    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      if (visible) start();
    });
    io.observe(canvas);
    build().then(start);
    let rt = 0;
    const ro = new ResizeObserver(() => {
      clearTimeout(rt);
      rt = setTimeout(() => build().then(start), 150);
    });
    ro.observe(canvas);

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      clearTimeout(rt);
      io.disconnect();
      ro.disconnect();
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerleave", onLeave);
    };
  }, [kind, hoverRef]);

  const caps = CAPTIONS[kind];
  const key = caption || Object.keys(caps)[1];
  return (
    <div className="mv-stage">
      <canvas ref={ref} className="mv-canvas" aria-hidden="true" />
      <p className="mv-cap mono" key={key}>
        {kind === "repeat" && caption ? <span className="mv-run">run {String(run).padStart(2, "0")}</span> : null}
        {caps[key]}
      </p>
    </div>
  );
}
