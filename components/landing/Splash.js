"use client";

import { useEffect, useRef, useState } from "react";
import { C, rgb } from "./pixel";
import { loadSurfaceData } from "../../lib/brain";

// The opening screen. Particles drift in from across the viewport and settle into the left
// hemisphere of the ICBM152 cortex (one particle per sampled vertex, brighter where the attention
// map is high). The name follows letter by letter. Scrolling away lifts the particles apart and
// fades the name, handing over to the hero. The pointer pushes particles aside.
// With reduced motion the brain and name are drawn settled, with no entrance.

const NAME = "Neuro UI Analyzer";
const ASSEMBLE_MS = 2800;

const expo = (x) => (x >= 1 ? 1 : 1 - Math.pow(2, -10 * x));

export default function Splash() {
  const ref = useRef(null);
  const canvasRef = useRef(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const section = ref.current;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const small = window.innerWidth < 700;
    let disposed = false,
      raf = 0,
      visible = true,
      t0 = 0,
      W = 0,
      H = 0,
      dpr = 1,
      n = 0,
      first = true;
    let bx, by, sx, sy, px, py, delay, col, al, drift;
    const pointer = { x: -999, y: -999 };

    const layout = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = canvas.clientWidth;
      H = canvas.clientHeight;
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
    };
    layout();

    loadSurfaceData().then(({ nv, positions, values, meta }) => {
      if (disposed) return;
      const ti = meta.terms.findIndex((t) => t.key === "attention");
      const top = [...values.slice(ti * 2 * nv, ti * 2 * nv + nv)].sort((a, b) => a - b)[Math.floor(nv * 0.99)] || 1;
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
      n = small ? 3600 : 7200;
      const stride = nv / n;
      const span = Math.max(y1 - y0, z1 - z0);
      bx = new Float32Array(n);
      by = new Float32Array(n);
      sx = new Float32Array(n);
      sy = new Float32Array(n);
      px = new Float32Array(n);
      py = new Float32Array(n);
      delay = new Float32Array(n);
      drift = new Float32Array(n);
      al = new Float32Array(n);
      col = new Array(n);
      for (let i = 0; i < n; i++) {
        const v = Math.min(nv - 1, Math.floor(i * stride));
        // Normalised lateral view, front of the brain to the left.
        bx[i] = -(positions[v * 3 + 1] - (y0 + y1) / 2) / span;
        by[i] = -(positions[v * 3 + 2] - (z0 + z1) / 2) / span;
        const lateral = Math.min(1, Math.max(0, -positions[v * 3] / 60));
        const act = Math.min(1, values[ti * 2 * nv + v] / top);
        col[i] = act > 0.55 ? C.phosphor : act > 0.25 ? C.lime : lateral > 0.5 ? C.ink3 : C.ink2;
        al[i] = act > 0.25 ? 0.6 + act * 0.4 : 0.35 + lateral * 0.45;
        const a = Math.random() * Math.PI * 2,
          r = 0.6 + Math.random() * 0.9;
        sx[i] = Math.cos(a) * r;
        sy[i] = Math.sin(a) * r * 0.7;
        // Particles arrive from the back of the brain forwards, with some jitter.
        delay[i] = Math.min(0.55, Math.max(0, (bx[i] + 0.5) * 0.35 + Math.random() * 0.2));
        drift[i] = Math.random() * Math.PI * 2;
      }
      setReady(true);
      t0 = performance.now();
      if (!raf) raf = requestAnimationFrame(frame);
    });

    const frame = (now) => {
      raf = 0;
      if (disposed || !n) return;
      const k = reduce ? 1 : Math.min(1, (now - t0) / ASSEMBLE_MS);
      const rect = section.getBoundingClientRect();
      const lift = Math.min(1, Math.max(0, -rect.top / rect.height)); // 0 on load, 1 once scrolled past
      const scale = Math.min(W * 0.5, H * 0.7) * (1 + lift * 0.12);
      const cx = W / 2,
        cy = H * 0.4 - lift * H * 0.1;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const size = Math.max(1, Math.round((small ? 1.6 : 1.8) * dpr));
      const tt = now / 1000;
      for (let i = 0; i < n; i++) {
        const local = reduce ? 1 : expo(Math.min(1, Math.max(0, (k - delay[i]) / (1 - delay[i]))));
        const breathe = reduce ? 0 : Math.sin(tt * 0.6 + drift[i]) * 0.0025;
        let x = sx[i] + (bx[i] - sx[i]) * local + breathe,
          y = sy[i] + (by[i] - sy[i]) * local + breathe;
        // Scrolling away scatters the brain outwards and upwards.
        x += (sx[i] - bx[i]) * lift * lift * 0.9;
        y += (sy[i] - by[i]) * lift * lift * 0.9 - lift * 0.15;
        let gx = cx + x * scale,
          gy = cy + y * scale;
        const dx = gx - pointer.x,
          dy = gy - pointer.y,
          d2 = dx * dx + dy * dy;
        if (d2 < 4900 && d2 > 0.01) {
          const d = Math.sqrt(d2),
            f = (1 - d / 70) * 22;
          gx += (dx / d) * f;
          gy += (dy / d) * f;
        }
        if (first) {
          px[i] = gx;
          py[i] = gy;
        }
        px[i] += (gx - px[i]) * (reduce ? 1 : 0.25);
        py[i] += (gy - py[i]) * (reduce ? 1 : 0.25);
        const a = al[i] * (0.15 + 0.85 * local) * (1 - lift);
        if (a < 0.02) continue;
        ctx.fillStyle = rgb(col[i], a);
        ctx.fillRect(Math.round(px[i] * dpr), Math.round(py[i] * dpr), size, size);
      }
      first = false;
      if (visible && !reduce) raf = requestAnimationFrame(frame);
    };
    const start = () => {
      if (!raf && n) raf = requestAnimationFrame(frame);
    };

    const onMove = (e) => {
      const r = canvas.getBoundingClientRect();
      pointer.x = e.clientX - r.left;
      pointer.y = e.clientY - r.top;
      start();
    };
    const onLeave = () => (pointer.x = pointer.y = -999);
    section.addEventListener("pointermove", onMove);
    section.addEventListener("pointerleave", onLeave);
    const onScroll = () => start();
    window.addEventListener("scroll", onScroll, { passive: true });
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      if (visible) start();
    });
    io.observe(section);
    const ro = new ResizeObserver(() => {
      layout();
      start();
    });
    ro.observe(canvas);
    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      io.disconnect();
      ro.disconnect();
      window.removeEventListener("scroll", onScroll);
      section.removeEventListener("pointermove", onMove);
      section.removeEventListener("pointerleave", onLeave);
    };
  }, []);

  return (
    <section className={`sp ${ready ? "go" : ""}`} ref={ref} aria-label={NAME}>
      <canvas ref={canvasRef} className="sp-canvas" aria-hidden="true" />
      <div className="sp-copy">
        <p className="sp-name" aria-hidden="true">
          {NAME.split("").map((ch, i) => (
            <span key={i} style={{ "--i": i }}>
              {ch === " " ? "\u00a0" : ch}
            </span>
          ))}
        </p>
        <p className="sp-tag mono">Attention and brain response, predicted from a screenshot</p>
      </div>
      <a className="sp-cue mono" href="#top">
        <span>Scroll</span>
        <i aria-hidden="true" />
      </a>
    </section>
  );
}
