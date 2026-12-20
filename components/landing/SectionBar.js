"use client";

import { useEffect, useState } from "react";
import PixelIcon, { ICONS } from "../PixelIcon";

// The homepage's bottom bar on phones, built like the analyzer's: the page's sections as places,
// a reading rail cut into the same segments, and one action apart from them (open the analyzer).
// It slides in once the reader has left the hero, where the hero's own buttons already do its job.
const SECTIONS = [
  ["how", "How it works", "How", ICONS.flow],
  ["data", "The data", "Brain", ICONS.brain],
  ["method", "Method", "Method", ICONS.doc],
  ["metrics", "Metrics", "Metrics", ICONS.bars],
];

export default function SectionBar() {
  const [spy, setSpy] = useState({ active: -1, parts: SECTIONS.map(() => 0), shown: false });

  useEffect(() => {
    let frame = 0;
    const measure = () => {
      frame = 0;
      const vh = window.innerHeight;
      const anchor = 56 + (vh - 56) * 0.35;
      const first = document.getElementById(SECTIONS[0][0]);
      const shown = Boolean(first) && first.getBoundingClientRect().top < vh * 0.7;
      let active = -1;
      const parts = SECTIONS.map(([id], i) => {
        const el = document.getElementById(id);
        if (!el) return 0;
        const r = el.getBoundingClientRect();
        if (r.top <= anchor) active = i;
        return Math.round(Math.max(0, Math.min(1, (anchor - r.top) / r.height)) * 100) / 100;
      });
      setSpy((prev) =>
        prev.active === active && prev.shown === shown && prev.parts.every((v, i) => v === parts[i])
          ? prev
          : { active, parts, shown }
      );
    };
    const queue = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener("scroll", queue, { passive: true });
    window.addEventListener("resize", queue);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", queue);
      window.removeEventListener("resize", queue);
    };
  }, []);

  // Anchors work without script; with it, the jump is smooth and lands on the section's top.
  const go = (e, id) => {
    const el = document.getElementById(id);
    if (!el) return;
    e.preventDefault();
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({
      top: el.getBoundingClientRect().top + window.scrollY - 56,
      behavior: reduce ? "auto" : "smooth",
    });
  };

  return (
    <nav
      className={`tabbar lp-bar ${spy.shown ? "" : "away"}`}
      style={{ "--n": SECTIONS.length }}
      aria-label="Sections of this page"
      aria-hidden={!spy.shown}
      inert={!spy.shown}
    >
      <div className="tab-rail" aria-hidden="true">
        {spy.parts.map((p, i) => (
          <span key={i} className={i === spy.active ? "on" : p >= 1 ? "done" : ""}>
            <i style={{ transform: `scaleX(${p})` }} />
          </span>
        ))}
      </div>
      <ol className="steps">
        {SECTIONS.map(([id, label, short, icon], i) => (
          <li key={id}>
            <a
              href={`#${id}`}
              className={i === spy.active ? "on" : spy.parts[i] >= 1 ? "done" : ""}
              aria-current={i === spy.active ? "location" : undefined}
              aria-label={label}
              onClick={(e) => go(e, id)}
            >
              <span className="tab-glyph">
                <PixelIcon rows={icon} />
              </span>
              <span className="name">{short}</span>
            </a>
          </li>
        ))}
      </ol>
      <a className="tab-new" href="/app">
        <span className="tab-glyph">
          <PixelIcon rows={ICONS.arrow} />
        </span>
        <span className="name">Analyze</span>
      </a>
    </nav>
  );
}
