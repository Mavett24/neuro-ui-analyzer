"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { loadSurfaceData, TERMS } from "../../lib/brain";

// Full-bleed section break. A flat grid of pixels, a screenshot in the abstract, folds into the
// real ICBM152 cortex as the section scrolls into view, holds while three NeuroQuery maps light it
// in turn, then lifts off as dust. Every particle is one vertex of the cortical surface (both
// hemispheres, 81,924 points; half on small screens), and its light is that vertex's value in the
// map. Scroll drives it: the section is tall and the stage is sticky. Renders only while visible.
// With reduced motion it shows the assembled brain on one map and does not animate.

const STEPS = ["visual", "attention", "reading"];
const HOLD = [0.36, 0.64]; // scroll range in which the brain stays assembled
const LIME = new THREE.Color("#7fee64");
const PHOSPHOR = new THREE.Color("#ddffdc");
const PINE = new THREE.Color("#3e4a3c");

const VERT = /* glsl */ `
  attribute vec3 aStart;
  attribute float aConv;
  attribute vec3 aAct;
  attribute float aRand;
  uniform mat3 uRot;
  uniform float uAssemble;
  uniform float uDissolve;
  uniform vec3 uMix;
  uniform float uTime;
  uniform vec2 uMouse;
  uniform float uAspect;
  uniform float uSize;
  varying float vLum;
  varying float vAct;
  varying float vAlpha;

  float ease(float t) { return t < 0.5 ? 4.0 * t * t * t : 1.0 - pow(-2.0 * t + 2.0, 3.0) / 2.0; }

  void main() {
    // Each particle starts a little later than the last, so the fold runs as a wave.
    float a = ease(clamp(uAssemble * 1.5 - aRand * 0.5, 0.0, 1.0));
    float d = clamp(uDissolve * 1.5 - aRand * 0.5, 0.0, 1.0);
    d = d * d;

    vec3 target = uRot * position;
    vec3 p = mix(aStart, target, a);
    // Lift off: drift up and outward with a per-particle wobble.
    vec3 drift = vec3(sin(aRand * 91.0 + uTime * 0.6), 1.6 + aRand, cos(aRand * 57.0 + uTime * 0.5));
    p += drift * d * 140.0;

    vec4 clip = projectionMatrix * viewMatrix * vec4(p, 1.0);
    // The cursor parts the particles a little, in screen space.
    vec2 ndc = clip.xy / clip.w;
    vec2 delta = (ndc - uMouse) * vec2(uAspect, 1.0);
    float r = length(delta);
    float push = smoothstep(0.16, 0.0, r) * 0.05 * a * (1.0 - d);
    ndc += r > 0.0001 ? normalize(delta) / vec2(uAspect, 1.0) * push : vec2(0.0);
    clip.xy = ndc * clip.w;
    gl_Position = clip;

    float act = dot(aAct, uMix);
    float depth = clamp((target.z + 80.0) / 160.0, 0.0, 1.0); // nearer points brighter
    float conv = aConv * 0.5 + 0.5;
    vLum = mix(0.4, mix(0.32, 0.9, smoothstep(0.25, 0.8, conv)) * (0.45 + 0.55 * depth), a);
    vAct = act * a;
    vAlpha = (1.0 - d) * mix(0.7, 1.0, a);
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

// Grid of start points on a plane facing the camera, wide enough to fill the stage.
function startGrid(n, w, h, z) {
  const out = new Float32Array(n * 3);
  const cols = Math.ceil(Math.sqrt((n * w) / h));
  const rows = Math.ceil(n / cols);
  for (let i = 0; i < n; i++) {
    const c = i % cols,
      r = Math.floor(i / cols);
    out[i * 3] = (c / (cols - 1) - 0.5) * w;
    out[i * 3 + 1] = (r / (rows - 1) - 0.5) * h;
    out[i * 3 + 2] = z;
  }
  return out;
}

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
      uMix: { value: new THREE.Vector3(1, 0, 0) },
      uTime: { value: 0 },
      uMouse: { value: new THREE.Vector2(9, 9) },
      uAspect: { value: 1 },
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
      const act = new Float32Array(n * 3);
      const rand = new Float32Array(n);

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
      const termIdx = STEPS.map((k) => meta.terms.findIndex((t) => t.key === k));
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
            act[o * 3 + j] = Math.min(1, values[ti * 2 * nv + hemi * nv + v] / top[j]);
          });
          rand[o] = ((o * 2654435761) % 1000) / 1000;
          k++;
        }
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      geo.setAttribute("aStart", new THREE.BufferAttribute(startGrid(n, 900, 520, 0), 3));
      geo.setAttribute("aConv", new THREE.BufferAttribute(conv, 1));
      geo.setAttribute("aAct", new THREE.BufferAttribute(act, 3));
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

    // Scroll progress through the section, 0 at the top entering the viewport, 1 at its end.
    const progress = () => {
      const r = section.getBoundingClientRect();
      const span = r.height - window.innerHeight;
      return Math.min(1, Math.max(0, -r.top / Math.max(1, span)));
    };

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

    const resize = () => {
      const w = canvas.clientWidth,
        h = canvas.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      // Keep the brain about two thirds of the stage, on wide and narrow screens alike.
      camera.position.z = w / h < 1 ? 600 / Math.max(0.55, w / h) : 440;
      // On wide screens the copy sits on the left, so the brain moves right of centre.
      if (w > 900) camera.setViewOffset(w, h, -w * 0.12, 0, w, h);
      else camera.clearViewOffset();
      camera.updateProjectionMatrix();
      uniforms.uAspect.value = w / h;
      uniforms.uSize.value = (small ? 2.2 : 2.6) * renderer.getPixelRatio();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    let lastStep = -1,
      lastPhase = "";
    const m = new THREE.Matrix4();
    const frame = (t) => {
      raf = 0;
      if (disposed || !points) return;
      const p = reduce ? 0.5 : progress();
      uniforms.uTime.value = t / 1000;

      uniforms.uAssemble.value = reduce ? 1 : Math.min(1, p / HOLD[0]);
      uniforms.uDissolve.value = reduce ? 0 : Math.max(0, (p - HOLD[1]) / (1 - HOLD[1]));

      // Three maps across the hold, crossfading.
      const h = Math.min(1, Math.max(0, (p - HOLD[0]) / (HOLD[1] - HOLD[0])));
      const f = h * (STEPS.length - 1);
      const i = Math.min(STEPS.length - 2, Math.floor(f));
      const w = reduce ? 0 : Math.min(1, Math.max(0, (f - i - 0.3) / 0.4));
      const mix = [0, 0, 0];
      mix[i] = 1 - w;
      mix[i + 1] = w;
      uniforms.uMix.value.set(mix[0], mix[1], mix[2]);
      const s = reduce ? 0 : Math.round(f);
      if (s !== lastStep) setStep((lastStep = s));
      const ph = p < HOLD[0] * 0.9 ? "fold" : p > HOLD[1] ? "lift" : "hold";
      if (ph !== lastPhase) setPhase((lastPhase = ph));

      // A slow turn across the scroll, plus the pointer.
      yaw += (tYaw - 0.55 + p * 1.1 - yaw) * 0.06;
      pitch += (0.12 + tPitch - pitch) * 0.06;
      m.makeRotationFromEuler(new THREE.Euler(pitch, yaw, 0, "YXZ"));
      uniforms.uRot.value.setFromMatrix4(m);

      renderer.render(scene, camera);
      if (visible && !reduce) raf = requestAnimationFrame(frame);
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

  const term = TERMS[STEPS[step]] || TERMS.visual;

  return (
    <section className="pb" ref={sectionRef} aria-labelledby="pb-h">
      <div className="pb-stage">
        <canvas ref={canvasRef} className="pb-canvas" aria-hidden="true" />
        <div className="pb-copy">
          <p className="eyebrow">The data</p>
          <h2 id="pb-h">Every point is a vertex of a real cortex</h2>
          <p className="sub">
            Each point is one vertex of the ICBM152 cortical surface, lit by NeuroQuery maps of where 13,000 studies
            place each function.
          </p>
        </div>
        <div className={`pb-caption ${phase}`} aria-live="polite">
          <ol className="pb-steps">
            {STEPS.map((k, j) => (
              <li key={k} className={j === step ? "on" : ""}>
                <span className="mono">{String(j + 1).padStart(2, "0")}</span>
                {TERMS[k].label}
              </li>
            ))}
          </ol>
          <p className="pb-regions mono">{term.regions}</p>
        </div>
      </div>
    </section>
  );
}
