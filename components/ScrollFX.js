"use client";

import { useEffect } from "react";
import { easeOut, inView, track } from "../lib/scrollfx";

// Ordered-dither entrance for any element marked data-fx="dither": it materialises cell by cell in
// the 4 x 4 Bayer order the rest of the app uses for its pixel graphics (the brain, the seams, the
// summary card), at the speed of the scroll, and rises a few pixels into place. Seventeen mask
// tiles, one per dither level, are drawn once. Elements that appear later (report cards after an
// analysis) are picked up as they are added; ones already on screen are left alone.

const CELL = 6;
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
let tiles = null;

function makeTiles() {
  const c = document.createElement("canvas");
  c.width = c.height = CELL * 4;
  const ctx = c.getContext("2d");
  return Array.from({ length: 17 }, (_, level) => {
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.fillStyle = "#000";
    for (let i = 0; i < 16; i++)
      if (BAYER[i] < level) ctx.fillRect((i % 4) * CELL, Math.floor(i / 4) * CELL, CELL, CELL);
    return `url(${c.toDataURL()})`;
  });
}

function attach(el) {
  if (el.__fxDone || inView(el)) return () => {};
  el.__fxDone = true;
  tiles ||= makeTiles();
  const s = el.style;
  s.maskSize = s.webkitMaskSize = `${CELL * 4}px ${CELL * 4}px`;
  let last = -1;
  return track(
    el,
    (p) => {
      const level = Math.min(16, Math.floor(p * 17));
      s.translate = p >= 1 ? "" : `0 ${Math.round((1 - easeOut(p)) * 18)}px`;
      if (level === last) return;
      last = level;
      s.maskImage = s.webkitMaskImage = level >= 16 ? "" : tiles[level];
    },
    { start: 1, span: 0.3 }
  );
}

export default function ScrollFX() {
  useEffect(() => {
    const stops = new Map();
    const scan = () =>
      document.querySelectorAll('[data-fx="dither"]').forEach((el) => {
        if (!stops.has(el)) stops.set(el, attach(el));
      });
    scan();
    let pending = 0;
    const mo = new MutationObserver(() => {
      if (pending) return;
      pending = requestAnimationFrame(() => {
        pending = 0;
        scan();
        for (const [el, stop] of stops)
          if (!el.isConnected) {
            stop();
            stops.delete(el);
          }
      });
    });
    mo.observe(document.body, { childList: true, subtree: true });
    return () => {
      mo.disconnect();
      cancelAnimationFrame(pending);
      stops.forEach((stop) => stop());
    };
  }, []);
  return null;
}
