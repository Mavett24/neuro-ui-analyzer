"use client";

import { useEffect, useRef, useState } from "react";
import { useReveal } from "./useSample";
import { useMediaQuery } from "../../lib/hooks";
import PixelBrain, { BRAIN_CYCLE } from "./PixelBrain";
import ShaderBg from "./ShaderBg";

const NO_FADE = [0, 0];
const level = (a) => (a > 0.55 ? "strong" : a > 0.15 ? "moderate" : "low");

export default function Hero() {
  const [term, setTerm] = useState(BRAIN_CYCLE[0].key);
  const [region, setRegion] = useState(null);
  const i = Math.max(
    0,
    BRAIN_CYCLE.findIndex((t) => t.key === term)
  );
  const t = BRAIN_CYCLE[i];
  const [ref, shown] = useReveal("0px 0px -20% 0px");
  // Phones and narrow tablets stack the brain above the copy. There it is a moving picture, not an
  // instrument: no tap-to-inspect tooltip, a livelier sway, finer cells, and a CSS mask that fades it
  // from solid at the top to nothing at the bottom, into the headline.
  const stacked = useMediaQuery("(max-width: 900px)");
  // How far the hero has scrolled away, 0 to 1. The brain reads it every frame and coarsens.
  const exit = useRef(0);
  useEffect(() => {
    const el = ref.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const update = () => {
      const r = el.getBoundingClientRect();
      exit.current = Math.max(0, Math.min(1, -r.top / (r.height * 0.7)));
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, [ref]);
  const LEAD =
    "Predict where attention lands, check your layout against perception research, and see where neuroscience places the functions your design calls on. Every number says what it rests on.";

  return (
    <header className={`lp-hero ${shown ? "in" : ""}`} id="top" ref={ref}>
      <ShaderBg />
      <div className="lp-hero-inner">
        <div className="lp-hero-copy">
          <p className="lp-badge">
            <i aria-hidden="true" />
            Free beta
          </p>
          <h1>
            <span className="l1">
              <span>Know where the eyes</span>
            </span>
            <span className="l2">
              <span>land first</span>
            </span>
          </h1>
          <p className="lp-lead" aria-label={LEAD}>
            {LEAD.split(" ").map((w, k) => (
              <span key={k} aria-hidden="true" style={{ "--w": k }}>
                {w}{" "}
              </span>
            ))}
          </p>
          <div className="lp-actions">
            <a className="pill lp-press" href="/app">
              Open the analyzer
            </a>
            <a className="lp-ghost lp-press" href="/app?src=/demo/sample.jpg">
              Try it with a sample
            </a>
          </div>
          <dl className="lp-facts">
            <div>
              <dt>Gaze model</dt>
              <dd>Trained on eye-tracking</dd>
            </div>
            <div>
              <dt>Brain maps</dt>
              <dd>~13,000 neuroimaging studies</dd>
            </div>
            <div>
              <dt>Privacy</dt>
              <dd>Runs in your browser</dd>
            </div>
          </dl>
        </div>

        <figure className={`lp-hero-visual ${region ? "inspecting" : ""}`}>
          <PixelBrain
            cell={stacked ? 5 : 7}
            onTerm={setTerm}
            onRegion={setRegion}
            interactive={!stacked}
            fade={stacked ? NO_FADE : undefined}
            swayMs={stacked ? 3600 : 9000}
            exitRef={exit}
          />
          {region && !stacked && (
            <div className="region-tip" style={{ left: region.x, top: region.y }} aria-live="polite">
              <span className="side">{region.side} hemisphere</span>
              <strong>{region.name}</strong>
              <p>{region.about}</p>
              <span className={`lvl ${level(region.act)}`}>
                <i />
                {level(region.act)} in {t.label.toLowerCase()}
              </span>
            </div>
          )}
          <figcaption>
            <span className="mono">
              map {String(i + 1).padStart(2, "0")}/{String(BRAIN_CYCLE.length).padStart(2, "0")}
              <em className="inspect-hint">
                {region ? (
                  "held while you look"
                ) : (
                  <>
                    <span className="for-pointer">hover to inspect</span>
                    <span className="for-touch">tap to inspect</span>
                  </>
                )}
              </em>
            </span>
            <span className="term" key={t.key}>
              <strong>{t.label}</strong>
              <em>{t.regions}</em>
            </span>
          </figcaption>
        </figure>
      </div>
    </header>
  );
}
