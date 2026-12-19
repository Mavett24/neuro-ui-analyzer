"use client";

import { useEffect, useRef, useState } from "react";
import { C, rgb, reducedMotion } from "./pixel";
import { useLatest } from "../../lib/hooks";

// The four method principles as cards. At rest each card's particles lie scattered and faint, so
// the title leads. Hovering (or focusing, or on touch screens, scrolling the card to the middle of
// the screen) gathers them into a sign for the principle:
//   grounded in data   a network of connected nodes
//   labelled estimate  ≈, approximately equal
//   repeatable         a grid of identical blocks
//   private            a padlock
// Particles are square and sit on whole pixels, like the brain sections. Canvases draw only while
// visible and moving. With reduced motion each card shows its sign, still.

const ITEMS = [
  ["network", "Grounded in data", "Eye-tracking recordings and 13,000 neuroimaging studies."],
  ["approx", "Labelled as an estimate", "The method sits under every number."],
  ["grid", "Repeatable", "Same image, same reading. Compare versions fairly."],
  ["lock", "Private by default", "Only the opt-in review leaves your device."],
];
const N = 2000;
// Shades of green for the resting field, from deep to bright; most particles take the darker ones.
const SHADES = [C.ink2, C.ink2, C.ink3, C.ink3, C.ink3, [140, 171, 135], [156, 191, 147], C.lime];

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// Draw the sign into an offscreen canvas inside box {x, y, w, h} and return filled points,
// sampled on a grid fine enough to give about N points.
function shapePoints(kind, box, W, H) {
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d", { willReadFrequently: true });
  g.fillStyle = "#fff";
  g.strokeStyle = "#fff";
  g.lineCap = "round";
  const { x, y, w, h } = box;
  const s = Math.min(w, h);
  const cx = x + w / 2,
    cy = y + h / 2;
  if (kind === "approx") {
    // ≈ drawn as two sine strokes, so it does not depend on a font.
    g.lineWidth = s * 0.11;
    for (const dy of [-0.16, 0.16]) {
      g.beginPath();
      for (let i = 0; i <= 60; i++) {
        const t = i / 60;
        const px = cx + (t - 0.5) * s * 1.05;
        const py = cy + dy * s + Math.sin(t * Math.PI * 2) * -s * 0.07;
        i ? g.lineTo(px, py) : g.moveTo(px, py);
      }
      g.stroke();
    }
  } else if (kind === "grid") {
    const cols = 4,
      rows = 3,
      gap = s * 0.06;
    const cw = (Math.min(w, h * 1.35) - gap * (cols - 1)) / cols;
    const gw = cols * cw + gap * (cols - 1),
      gh = rows * cw + gap * (rows - 1);
    for (let r = 0; r < rows; r++)
      for (let q = 0; q < cols; q++) {
        const bx = cx - gw / 2 + q * (cw + gap),
          by = cy - gh / 2 + r * (cw + gap);
        g.fillRect(bx, by, cw, cw);
        g.clearRect(bx + cw * 0.3, by + cw * 0.3, cw * 0.4, cw * 0.4); // the same motif in every cell
      }
  } else if (kind === "lock") {
    const bw = s * 0.62,
      bh = s * 0.46,
      by = cy - bh * 0.1;
    g.lineWidth = s * 0.09;
    g.beginPath();
    g.arc(cx, by, bw * 0.3, Math.PI, 0);
    g.lineTo(cx + bw * 0.3, by + 2);
    g.moveTo(cx - bw * 0.3, by + 2);
    g.lineTo(cx - bw * 0.3, by);
    g.stroke();
    g.beginPath();
    g.roundRect(cx - bw / 2, by, bw, bh, s * 0.05);
    g.fill();
    g.globalCompositeOperation = "destination-out";
    g.beginPath();
    g.arc(cx, by + bh * 0.42, s * 0.055, 0, Math.PI * 2);
    g.fill();
    g.fillRect(cx - s * 0.022, by + bh * 0.42, s * 0.044, bh * 0.32);
    g.globalCompositeOperation = "source-over";
  } else if (kind === "network") {
    // Nodes on a loose ring with a centre, joined to neighbours and to the centre.
    const r = rng(3);
    const nodes = [[cx, cy]];
    const k = 8;
    for (let i = 0; i < k; i++) {
      const a = (i / k) * Math.PI * 2 + 0.3;
      const rad = s * (0.34 + r() * 0.12);
      nodes.push([cx + Math.cos(a) * rad * (w / h > 1.2 ? 1.25 : 1), cy + Math.sin(a) * rad]);
    }
    g.lineWidth = Math.max(2, s * 0.018);
    g.beginPath();
    for (let i = 1; i <= k; i++) {
      const j = (i % k) + 1;
      g.moveTo(...nodes[i]);
      g.lineTo(...nodes[j]);
      if (i % 2) {
        g.moveTo(...nodes[0]);
        g.lineTo(...nodes[i]);
      }
    }
    g.moveTo(...nodes[2]);
    g.lineTo(...nodes[5]);
    g.stroke();
    nodes.forEach(([nx, ny], i) => {
      g.beginPath();
      g.arc(nx, ny, s * (i ? 0.045 : 0.07), 0, Math.PI * 2);
      g.fill();
    });
  }
  const d = g.getImageData(0, 0, W, H).data;
  let area = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i] > 128) area++;
  const step = Math.max(2, Math.floor(Math.sqrt(area / N)));
  const pts = [];
  for (let py = 0; py < H; py += step)
    for (let px = 0; px < W; px += step) if (d[(py * W + px) * 4 + 3] > 128) pts.push([px, py]);
  return pts;
}

function Card({ kind, title, body, i }) {
  const canvasRef = useRef(null);
  const cardRef = useRef(null);
  const textRef = useRef(null);
  const [on, setOn] = useState(false);
  const onRef = useLatest(on);

  // Touch screens have no hover: the sign forms while the card sits in the middle of the screen.
  useEffect(() => {
    if (window.matchMedia("(hover: hover)").matches) return;
    const io = new IntersectionObserver(([e]) => setOn(e.isIntersecting), { rootMargin: "-35% 0px -35% 0px" });
    io.observe(cardRef.current);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    let disposed = false,
      raf = 0,
      visible = false,
      ps = [],
      dpr = 1,
      w = 0,
      h = 0,
      tr = null;
    const still = reducedMotion();
    const ctx = canvas.getContext("2d");

    const build = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      if (!w || !h) return;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      // The text block, so resting particles stay faint behind it and the copy reads cleanly.
      const tb = textRef.current?.getBoundingClientRect(),
        cb = canvas.getBoundingClientRect();
      tr = tb
        ? { x0: tb.left - cb.left - 8, y0: tb.top - cb.top - 8, x1: tb.right - cb.left + 8, y1: tb.bottom - cb.top + 8 }
        : null;
      // The sign sits in the half of the card the text leaves free: right on wide cards, below on narrow.
      const wide = w > 520;
      const box = wide
        ? { x: w * 0.5, y: h * 0.14, w: w * 0.44, h: h * 0.72 }
        : { x: w * 0.1, y: h * 0.42, w: w * 0.8, h: h * 0.5 };
      const pts = shapePoints(kind, box, Math.round(w), Math.round(h));
      const r = rng(17 + i * 31);
      ps = Array.from({ length: N }, (_, j) => {
        // Denser toward the bottom right: keep a candidate with a probability that rises along the diagonal.
        let sx, sy;
        do {
          sx = 4 + r() * (w - 8);
          sy = 4 + r() * (h - 8);
        } while (r() > Math.pow((sx / w + sy / h) / 2, 1.6));
        const t = pts.length ? pts[(j * 7919) % pts.length] : [sx, sy];
        const k = r();
        return {
          x: still ? t[0] : sx,
          y: still ? t[1] : sy,
          vx: 0,
          vy: 0,
          sx,
          sy,
          gx: t[0],
          gy: t[1],
          ph: r() * 6.28,
          k,
          shade: SHADES[Math.floor(r() * SHADES.length)],
          // Resting opacity fades to nothing toward the top left, where the text sits.
          fade: Math.min(1, Math.max(0, ((sx / w + sy / h) / 2 - 0.3) / 0.55)),
          on: k > 0.85 ? C.phosphor : k > 0.25 ? C.lime : [156, 191, 147],
        };
      });
      draw(still ? 1 : 0);
    };

    let mix = still ? 1 : 0;
    const draw = (m) => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const size = Math.max(2, Math.round(2 * dpr));
      for (const p of ps) {
        const behind = tr && p.x > tr.x0 && p.x < tr.x1 && p.y > tr.y0 && p.y < tr.y1;
        const a = m > 0.5 ? 0.95 : (behind ? 0.08 : 0.85) * p.fade * (p.shade === C.lime ? 0.45 : 1);
        if (a < 0.02) continue;
        ctx.fillStyle = rgb(m > 0.5 ? p.on : p.shade, a);
        ctx.fillRect(Math.round(p.x * dpr), Math.round(p.y * dpr), size, size);
      }
    };

    const frame = (now) => {
      raf = 0;
      if (disposed) return;
      const target = onRef.current ? 1 : 0;
      mix += (target - mix) * 0.12;
      const t = now / 1000;
      let moving = Math.abs(target - mix) > 0.002;
      for (const p of ps) {
        // At rest a slow drift, a few pixels, so the field is not frozen.
        const tx = target ? p.gx : p.sx + Math.sin(t * 0.4 + p.ph) * 3,
          ty = target ? p.gy : p.sy + Math.cos(t * 0.35 + p.ph) * 3;
        // Stagger: particles start toward the sign at slightly different times.
        const pull = target ? 0.05 + p.k * 0.05 : 0.04;
        p.vx = (p.vx + (tx - p.x) * pull) * 0.8;
        p.vy = (p.vy + (ty - p.y) * pull) * 0.8;
        p.x += p.vx;
        p.y += p.vy;
        if (Math.abs(p.vx) + Math.abs(p.vy) > 0.02) moving = true;
      }
      draw(mix);
      if (visible && (moving || !target)) raf = requestAnimationFrame(frame);
    };
    const start = () => {
      if (!raf && !still && ps.length) raf = requestAnimationFrame(frame);
    };
    canvas.wake = start;

    build();
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      if (visible) start();
    });
    io.observe(canvas);
    let rt = 0;
    const ro = new ResizeObserver(() => {
      clearTimeout(rt);
      rt = setTimeout(() => {
        build();
        start();
      }, 150);
    });
    ro.observe(canvas);
    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      clearTimeout(rt);
      io.disconnect();
      ro.disconnect();
    };
  }, [kind, i, onRef]);

  // Wake the loop when the state flips.
  useEffect(() => {
    canvasRef.current?.wake?.();
  }, [on]);

  return (
    <li
      ref={cardRef}
      className={`mc-card ${on ? "on" : ""}`}
      style={{ "--i": i }}
      tabIndex={0}
      onPointerEnter={(e) => e.pointerType === "mouse" && setOn(true)}
      onPointerLeave={(e) => e.pointerType === "mouse" && setOn(false)}
      onFocus={() => setOn(true)}
      onBlur={() => setOn(false)}
    >
      <canvas ref={canvasRef} className="mc-canvas" aria-hidden="true" />
      <div className="mc-text" ref={textRef}>
        <span className="mc-num mono">{String(i + 1).padStart(2, "0")}</span>
        <h3>{title}</h3>
        <p>{body}</p>
      </div>
    </li>
  );
}

export default function MethodCards() {
  return (
    <ul className="mc-grid">
      {ITEMS.map(([kind, title, body], i) => (
        <Card key={kind} kind={kind} title={title} body={body} i={i} />
      ))}
    </ul>
  );
}
