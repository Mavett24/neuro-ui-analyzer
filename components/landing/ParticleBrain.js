"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { loadSurfaceData } from "../../lib/brain";
import { pace, paced } from "./pace";

// Full-bleed section break. A flat grid of pixels, a screenshot in the abstract, folds into the
// real ICBM152 cortex as the section scrolls into view, then holds while five NeuroQuery maps light
// it one at a time, then lifts off as dust. Every particle is one vertex of the cortical surface (both
// hemispheres, 81,924 points; half on small screens), and its light is that vertex's value in the map.
// Scroll drives it: the section is tall and the stage is sticky. Each map gets a full screen of
// scroll, mostly held still, with a short crossfade at the end, so a flick of the wheel never skips
// one. The readout on the left names the regions and what they do. Renders only while visible.
// With reduced motion nothing animates, and the readout's steps switch the map directly.

const STEPS = [
  {
    key: "visual",
    label: "Visual processing",
    what: "The first pass over everything on the screen, before you know what you are looking at.",
    regions: [
      ["V1, primary visual cortex", "Maps the screen point by point and picks out edges, contrast and orientation"],
      ["V2 and V3", "Join those edges into contours, textures and depth"],
      ["Lateral occipital cortex", "Groups contours into shapes and whole objects"],
    ],
  },
  {
    key: "attention",
    label: "Attention and visual search",
    what: "Decides where the eyes go next and which part of the screen gets processed in detail.",
    regions: [
      ["Intraparietal sulcus", "Keeps a priority map of the screen: what stands out, weighed against what you want"],
      ["Frontal eye fields", "Plan each eye movement and send the eyes there, three to four times a second"],
      ["Superior parietal lobule", "Shifts attention from one place to another, even without moving the eyes"],
    ],
  },
  {
    key: "reading",
    label: "Reading",
    what: "Turns letter shapes into words, and words into meaning.",
    regions: [
      ["Visual word form area", "In the left fusiform gyrus, recognises a string of letters as a familiar word"],
      ["Left inferior frontal gyrus", "Includes Broca's area, and assembles words and sentences"],
      ["Left temporal cortex", "Links each word to what it means"],
    ],
  },
  {
    key: "objects",
    label: "Object recognition",
    what: "Recognises products, photos and icons as things, not just shapes.",
    regions: [
      ["Lateral occipital complex", "Responds more to whole object shapes than to scrambled ones"],
      ["Ventral temporal cortex", "Sorts what is seen into categories such as tools, food or places"],
    ],
  },
  {
    key: "faces",
    label: "Face perception",
    what: "Faces pull the eyes in free viewing, often within the first few fixations.",
    regions: [
      ["Fusiform face area", "Recognises a face as a face, and whose it is"],
      ["Occipital face area", "Picks out the parts first: eyes, nose and mouth"],
      ["Superior temporal sulcus", "Reads where a face is looking and what it expresses"],
    ],
  },
];
// Scroll budget, in screen heights: the fold, one per map, the lift-off.
const FOLD = 1.1;
const PER_MAP = 1.0;
const LIFT = 0.9;
export const PB_HEIGHT_VH = Math.round((1 + FOLD + PER_MAP * STEPS.length + LIFT) * 100);
const LIME = new THREE.Color("#7fee64");
const PHOSPHOR = new THREE.Color("#ddffdc");
const PINE = new THREE.Color("#3e4a3c");

const VERT = /* glsl */ `
  attribute float aIndex;
  attribute float aConv;
  attribute vec4 aAct;
  attribute float aAct5;
  attribute float aRand;
  uniform mat3 uRot;
  uniform float uAssemble;
  uniform float uDissolve;
  uniform float uEnter;
  uniform vec4 uMix;
  uniform float uMix5;
  uniform float uTime;
  uniform vec2 uMouse;
  uniform float uAspect;
  uniform float uSize;
  uniform vec2 uRes;
  uniform vec2 uGrid;
  uniform vec2 uGridOrigin;
  uniform float uCell;
  uniform float uSnap;
  varying float vLum;
  varying float vAct;
  varying float vAlpha;

  float ease(float t) { return t < 0.5 ? 4.0 * t * t * t : 1.0 - pow(-2.0 * t + 2.0, 3.0) / 2.0; }

  void main() {
    // Each particle starts a little later than the last, so the fold runs as a wave.
    float a = ease(clamp(uAssemble * 1.5 - aRand * 0.5, 0.0, 1.0));
    float d = clamp(uDissolve * 1.5 - aRand * 0.5, 0.0, 1.0);
    d = d * d;

    // Start: a pixel-exact grid that fills the screen, whatever the camera does.
    float cells = uGrid.x * uGrid.y;
    float idx = mod(aIndex, cells);
    vec2 cell = vec2(mod(idx, uGrid.x), floor(idx / uGrid.x));
    vec2 px = uGridOrigin + cell * uCell + uSnap;
    vec2 startNdc = px / uRes * 2.0 - 1.0;

    vec3 target = uRot * position;
    vec3 p = target;
    // Lift off: drift up and outward with a per-particle wobble.
    vec3 drift = vec3(sin(aRand * 91.0 + uTime * 0.6), 1.6 + aRand, cos(aRand * 57.0 + uTime * 0.5));
    p += drift * d * 140.0;

    vec4 clip = projectionMatrix * viewMatrix * vec4(p, 1.0);
    // The fold runs in screen space, from the grid cell to the vertex.
    vec2 ndc = mix(startNdc, clip.xy / clip.w, a);
    // The cursor parts the particles a little.
    vec2 delta = (ndc - uMouse) * vec2(uAspect, 1.0);
    float r = length(delta);
    float push = smoothstep(0.16, 0.0, r) * 0.05 * a * (1.0 - d);
    ndc += r > 0.0001 ? normalize(delta) / vec2(uAspect, 1.0) * push : vec2(0.0);
    clip.xy = ndc * clip.w;
    gl_Position = clip;

    float act = dot(aAct, uMix) + aAct5 * uMix5;
    float depth = clamp((target.z + 80.0) / 160.0, 0.0, 1.0); // nearer points brighter
    float conv = aConv * 0.5 + 0.5;
    vLum = mix(0.4, mix(0.22, 0.72, smoothstep(0.25, 0.8, conv)) * (0.45 + 0.55 * depth), a);
    vAct = act * a;
    // On the way in, the grid appears pixel by pixel.
    float shown = step(aRand, uEnter * 1.05);
    // Particles beyond the grid's cell count have no cell of their own: they join during the fold.
    shown *= aIndex < cells ? 1.0 : a;
    vAlpha = shown * (1.0 - d) * mix(0.7, mix(0.8, 1.0, smoothstep(0.1, 0.4, act)), a);
    gl_PointSize = uSize * mix(1.0, 1.0 + 0.6 * act, a) * (1.0 - 0.4 * d);
  }
`;

const FRAG = /* glsl */ `
  uniform vec3 uPine;
  uniform vec3 uPhosphor;
  uniform vec3 uLime;
  varying float vLum;
  varying float vAct;
  varying float vAlpha;
  void main() {
    // Square points: the pixels stay pixels.
    vec3 base = mix(uPine, uPhosphor, vLum * 0.55);
    vec3 lit = mix(uLime, vec3(0.94, 1.0, 0.92), smoothstep(0.55, 1.0, vAct));
    vec3 col = mix(base, lit, smoothstep(0.12, 0.5, vAct));
    gl_FragColor = vec4(col, vAlpha);
  }
`;

// Deterministic shuffle so the grid order does not mirror the mesh order.
function shuffled(n) {
  const idx = new Uint32Array(n);
  for (let i = 0; i < n; i++) idx[i] = i;
  let s = 1234567;
  for (let i = n - 1; i > 0; i--) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    const j = s % (i + 1);
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  return idx;
}

export default function ParticleBrain() {
  const sectionRef = useRef(null);
  const canvasRef = useRef(null);
  const [step, setStep] = useState(0);
  const [phase, setPhase] = useState("fold");
  const forcedRef = useRef({ step: null, redraw: null });

  // A step in the readout scrolls to that map; with reduced motion it switches the map in place.
  const goTo = (j) => {
    const section = sectionRef.current;
    if (!section) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      forcedRef.current.step = j;
      setStep(j);
      forcedRef.current.redraw?.();
      return;
    }
    const top = section.getBoundingClientRect().top + window.scrollY;
    window.scrollTo({
      top: top + (FOLD + PER_MAP * (j + 0.35)) * pace(section) * window.innerHeight,
      behavior: "smooth",
    });
  };

  useEffect(() => {
    const section = sectionRef.current;
    const canvas = canvasRef.current;
    if (!section || !canvas) return;
    let disposed = false;
    let raf = 0;
    let visible = false;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const small = window.matchMedia("(max-width: 700px)").matches;

    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      alpha: true,
      powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(32, 1, 10, 2000);
    camera.position.set(0, 0, 440);
    camera.lookAt(0, 0, 0);

    const uniforms = {
      uRot: { value: new THREE.Matrix3() },
      uAssemble: { value: reduce ? 1 : 0 },
      uDissolve: { value: 0 },
      uEnter: { value: reduce ? 1 : 0 },
      uMix: { value: new THREE.Vector4(1, 0, 0, 0) },
      uMix5: { value: 0 },
      uTime: { value: 0 },
      uMouse: { value: new THREE.Vector2(9, 9) },
      uAspect: { value: 1 },
      uRes: { value: new THREE.Vector2(1, 1) },
      uGrid: { value: new THREE.Vector2(1, 1) },
      uGridOrigin: { value: new THREE.Vector2(0, 0) },
      uCell: { value: 6 },
      uSnap: { value: 0.5 },
      uSize: { value: 2 },
      uPine: { value: PINE },
      uPhosphor: { value: PHOSPHOR },
      uLime: { value: LIME },
    };
    let points = null;

    loadSurfaceData().then((data) => {
      if (disposed) return;
      const { nv, positions, convexity, values, meta } = data;
      const stride = small ? 2 : 1;
      const perHemi = Math.ceil(nv / stride);
      const n = perHemi * 2;
      const pos = new Float32Array(n * 3);
      const conv = new Float32Array(n);
      const act = new Float32Array(n * 4);
      const act5 = new Float32Array(n);
      const rand = new Float32Array(n);
      const index = new Float32Array(n);

      // Centre of the left hemisphere's bounding box, so the pair sits around the origin.
      let minY = Infinity,
        maxY = -Infinity,
        minZ = Infinity,
        maxZ = -Infinity;
      for (let v = 0; v < nv; v++) {
        minY = Math.min(minY, positions[v * 3 + 1]);
        maxY = Math.max(maxY, positions[v * 3 + 1]);
        minZ = Math.min(minZ, positions[v * 3 + 2]);
        maxZ = Math.max(maxZ, positions[v * 3 + 2]);
      }
      const cy = (minY + maxY) / 2,
        cz = (minZ + maxZ) / 2;

      // Robust top of each map, so one hot vertex does not wash out the rest.
      const termIdx = STEPS.map((st) => meta.terms.findIndex((t) => t.key === st.key));
      const top = termIdx.map((ti) => {
        const s = values
          .slice(ti * 2 * nv, ti * 2 * nv + 2 * nv)
          .filter((x) => x > 0)
          .sort();
        return Math.max(1, s[Math.floor(s.length * 0.99)] || 1);
      });

      const order = shuffled(n);
      let k = 0;
      for (let hemi = 0; hemi < 2; hemi++) {
        for (let v = 0; v < nv; v += stride) {
          const o = order[k];
          // MNI to scene: x stays left/right, MNI z is up, MNI y (front) points at the camera's left.
          const mx = positions[v * 3] * (hemi ? -1 : 1);
          pos[o * 3] = -(positions[v * 3 + 1] - cy);
          pos[o * 3 + 1] = positions[v * 3 + 2] - cz;
          pos[o * 3 + 2] = -mx;
          conv[o] = convexity[v];
          termIdx.forEach((ti, j) => {
            const x = Math.min(1, values[ti * 2 * nv + hemi * nv + v] / top[j]);
            if (j < 4) act[o * 4 + j] = x;
            else act5[o] = x;
          });
          rand[o] = ((o * 2654435761) % 1000) / 1000;
          index[o] = o;
          k++;
        }
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      geo.setAttribute("aIndex", new THREE.BufferAttribute(index, 1));
      count = n;
      layoutGrid();
      geo.setAttribute("aConv", new THREE.BufferAttribute(conv, 1));
      geo.setAttribute("aAct", new THREE.BufferAttribute(act, 4));
      geo.setAttribute("aAct5", new THREE.BufferAttribute(act5, 1));
      geo.setAttribute("aRand", new THREE.BufferAttribute(rand, 1));
      geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1000);
      const mat = new THREE.ShaderMaterial({
        vertexShader: VERT,
        fragmentShader: FRAG,
        uniforms,
        transparent: true,
        depthWrite: false,
      });
      points = new THREE.Points(geo, mat);
      scene.add(points);
      start();
    });

    // How far the section has scrolled, in screen heights from its top reaching the top of the viewport.
    const scrolled = () =>
      Math.max(-1, paced(-section.getBoundingClientRect().top / window.innerHeight, pace(section)));
    let u = 0; // smoothed, so a jump of the wheel still plays as motion
    forcedRef.current.redraw = () => start();

    let yaw = -0.55,
      pitch = 0.12,
      tYaw = 0,
      tPitch = 0;
    const onMove = (e) => {
      const r = canvas.getBoundingClientRect();
      const x = ((e.clientX - r.left) / r.width) * 2 - 1;
      const y = -(((e.clientY - r.top) / r.height) * 2 - 1);
      uniforms.uMouse.value.set(x, y);
      tYaw = x * 0.35;
      tPitch = -y * 0.12;
    };
    const onLeave = () => {
      uniforms.uMouse.value.set(9, 9);
      tYaw = 0;
      tPitch = 0;
    };
    if (!reduce) {
      section.addEventListener("pointermove", onMove);
      section.addEventListener("pointerleave", onLeave);
    }

    // The start grid in device pixels: square cells, centred, one particle per cell, points on whole
    // pixels so the grid stays crisp.
    let count = 0;
    const layoutGrid = () => {
      const dpr = renderer.getPixelRatio();
      const W = Math.round(canvas.clientWidth * dpr),
        H = Math.round(canvas.clientHeight * dpr);
      if (!W || !H) return;
      const size = Math.max(2, Math.round((small ? 2.2 : 2.6) * dpr));
      const cell = Math.max(Math.round(6 * dpr), count ? Math.ceil(Math.sqrt((W * H) / count)) : 0);
      const cols = Math.floor(W / cell),
        rows = Math.floor(H / cell);
      uniforms.uRes.value.set(W, H);
      uniforms.uGrid.value.set(cols, rows);
      uniforms.uGridOrigin.value.set(
        Math.floor((W - cols * cell + cell) / 2),
        Math.floor((H - rows * cell + cell) / 2)
      );
      uniforms.uCell.value = cell;
      uniforms.uSnap.value = size % 2 ? 0.5 : 0;
      uniforms.uSize.value = size;
    };

    const resize = () => {
      const w = canvas.clientWidth,
        h = canvas.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      // Keep the brain about two thirds of the stage, on wide and narrow screens alike.
      camera.position.z = w / h < 1 ? 640 / Math.max(0.55, w / h) : 680;
      // On wide screens the readout takes the left side, so the brain sits in the right half.
      if (w > 900) camera.setViewOffset(w, h, -w * 0.15, 0, w, h);
      else camera.setViewOffset(w, h, 0, h * 0.04, w, h);
      camera.updateProjectionMatrix();
      uniforms.uAspect.value = w / h;
      layoutGrid();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    // The scroll meter: a column of pixels that fills as the section scrolls, so it never feels stuck.
    // Cells just behind the fill edge flicker, like the particles they stand for.
    const cells = [...section.querySelectorAll(".pb-cell")];
    const pct = section.querySelector(".pb-pct");
    let lastLit = -1;
    const meter = (p) => {
      const lit = Math.round(p * cells.length);
      if (lit !== lastLit) {
        cells.forEach((c, i) => {
          c.className = i < lit - 3 ? "pb-cell on" : i < lit ? "pb-cell edge" : "pb-cell";
        });
        lastLit = lit;
      }
      if (pct) pct.textContent = `${String(Math.round(p * 100)).padStart(2, "0")}%`;
    };

    let lastStep = -1,
      lastPhase = "";
    const m = new THREE.Matrix4();
    const frame = (t) => {
      raf = 0;
      if (disposed || !points) return;
      const target = scrolled();
      u += (target - u) * 0.12;
      if (Math.abs(target - u) < 0.0005) u = target;
      uniforms.uTime.value = t / 1000;

      uniforms.uEnter.value = reduce ? 1 : Math.min(1, Math.max(0, u + 0.85));
      const fold = reduce ? 1 : Math.min(1, Math.max(0, u) / FOLD);
      uniforms.uAssemble.value = fold;
      const total = FOLD + PER_MAP * STEPS.length;
      uniforms.uDissolve.value = reduce ? 0 : Math.min(1, Math.max(0, (u - total) / LIFT));

      // Each map holds for three quarters of its screen, then crossfades into the next.
      let seg, w;
      if (reduce || forcedRef.current.step != null) {
        seg = forcedRef.current.step ?? 0;
        w = 0;
      } else {
        const f = Math.min(STEPS.length - 0.0001, Math.max(0, (u - FOLD) / PER_MAP));
        seg = Math.floor(f);
        w = seg < STEPS.length - 1 ? Math.min(1, Math.max(0, (f - seg - 0.75) / 0.25)) : 0;
        w = w * w * (3 - 2 * w);
      }
      const mix = new Array(STEPS.length).fill(0);
      mix[seg] = 1 - w;
      if (w > 0) mix[seg + 1] = w;
      uniforms.uMix.value.set(mix[0], mix[1], mix[2], mix[3]);
      uniforms.uMix5.value = mix[4];
      const s = w > 0.5 ? seg + 1 : seg;
      if (s !== lastStep) setStep((lastStep = s));
      const ph = fold < 0.9 ? "fold" : uniforms.uDissolve.value > 0.05 ? "lift" : "hold";
      if (ph !== lastPhase) setPhase((lastPhase = ph));
      meter(Math.min(1, Math.max(0, u) / (total + LIFT)), seg, w);
      const p = Math.min(1, u / (total + LIFT));

      // A slow turn across the scroll, plus the pointer.
      yaw += (tYaw - 0.55 + p * 1.1 - yaw) * 0.06;
      pitch += (0.12 + tPitch - pitch) * 0.06;
      m.makeRotationFromEuler(new THREE.Euler(pitch, yaw, 0, "YXZ"));
      uniforms.uRot.value.setFromMatrix4(m);

      renderer.render(scene, camera);
      if (visible && (!reduce || Math.abs(scrolled() - u) > 0.0005)) raf = requestAnimationFrame(frame);
    };
    const start = () => {
      if (!raf && points) raf = requestAnimationFrame(frame);
    };

    const io = new IntersectionObserver(
      ([e]) => {
        visible = e.isIntersecting;
        if (visible) start();
      },
      { rootMargin: "100px" }
    );
    io.observe(section);
    const onScroll = () => reduce && start();
    window.addEventListener("scroll", onScroll, { passive: true });

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      io.disconnect();
      ro.disconnect();
      window.removeEventListener("scroll", onScroll);
      section.removeEventListener("pointermove", onMove);
      section.removeEventListener("pointerleave", onLeave);
      if (points) {
        points.geometry.dispose();
        points.material.dispose();
      }
      renderer.dispose();
    };
  }, []);

  const cur = STEPS[step] || STEPS[0];

  const total = FOLD + PER_MAP * STEPS.length + LIFT;
  const mark = (j) => `${((FOLD + PER_MAP * j) / total) * 100}%`;
  const hint =
    phase === "fold"
      ? "Scroll to fold"
      : phase === "lift"
        ? "Scroll on"
        : step < STEPS.length - 1
          ? "Next map"
          : "Last map";

  return (
    <section
      className={`pb ${phase}`}
      id="data"
      ref={sectionRef}
      aria-labelledby="pb-h"
      style={{ "--pb-h": `${PB_HEIGHT_VH}vh` }}
    >
      <div className="pb-stage">
        <canvas ref={canvasRef} className="pb-canvas" aria-hidden="true" />
        <div className="pb-left">
          <div className="pb-copy">
            <p className="eyebrow">The data</p>
            <h2 id="pb-h">Every point is a vertex of a real cortex</h2>
            <p className="sub">
              Each point is one vertex of the ICBM152 cortical surface, lit by the NeuroQuery map of where 13,000
              studies place each function.
            </p>
          </div>

          <div className="pb-readout" aria-live="polite">
            <p className="pb-count mono">
              <b>{String(step + 1).padStart(2, "0")}</b> / {String(STEPS.length).padStart(2, "0")}
            </p>
            <div className="pb-fn" key={cur.key}>
              <h3>{cur.label}</h3>
              <p className="pb-what">{cur.what}</p>
              <ul className="pb-regions">
                {cur.regions.map(([name, does]) => (
                  <li key={name}>
                    <strong>{name}</strong>
                    <span>{does}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>

        <nav className="pb-progress" aria-label="Brain maps">
          <div className="pb-meter" aria-hidden="true">
            {Array.from({ length: 56 }, (_, i) => (
              <i
                key={i}
                className="pb-cell"
                style={{
                  "--d": `${(i * 37) % 9}`,
                  "--r": `${((i * 61) % 56) / 56}`,
                  "--dx": `${(((i * 97) % 21) - 10) * 6}px`,
                  "--dy": `${(((i * 53) % 17) - 8) * 10}px`,
                }}
              />
            ))}
          </div>
          <ol className="pb-marks">
            {STEPS.map((st, j) => (
              <li key={st.key} style={{ top: mark(j) }}>
                <button
                  type="button"
                  className={j === step && phase === "hold" ? "on" : ""}
                  onClick={() => goTo(j)}
                  title={st.label}
                  aria-current={j === step && phase === "hold" ? "step" : undefined}
                >
                  <span className="mono">{String(j + 1).padStart(2, "0")}</span>
                  <em>{st.label}</em>
                </button>
              </li>
            ))}
          </ol>
          <p className="pb-hint mono" aria-hidden="true">
            <span className="pb-pct">00%</span>
            <span>{hint}</span>
          </p>
        </nav>
      </div>
    </section>
  );
}
