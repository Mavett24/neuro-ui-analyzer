"use client";

import { useEffect } from "react";

// Keeps a hard swipe from carrying you past the hero, on touch screens.
//
// A swipe that starts on the splash and is still gliding (finger lifted) when it crosses the top of
// the hero is caught there: the page eases back to the hero and stops. Only that case. A drag with
// the finger down, a second swipe from the hero, or anything starting further down scrolls freely,
// so nobody is ever held in place for a fixed time. And a swipe that comes to rest partway through
// the splash finishes the move in the direction it was going, to the hero or back to the top, so the
// splash never takes more than one flick.

export default function HeroStop() {
  useEffect(() => {
    if (!window.matchMedia("(pointer: coarse)").matches) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const hero = document.getElementById("top");
    const nav = document.querySelector(".lp-nav");
    if (!hero) return;
    const heroTop = () => hero.getBoundingClientRect().top + window.scrollY - (nav?.offsetHeight || 0);

    let touching = false;
    let armed = false; // this gesture started above the hero
    let startY = 0;
    let settle = 0;
    let holding = false; // after a catch, leftover momentum is held at the hero until it dies out
    let quiet = 0;
    const glide = (top) => window.scrollTo({ top, behavior: "smooth" });

    const onStart = () => {
      touching = true;
      holding = false; // a new touch is a decision: let it go wherever it goes
      clearTimeout(settle);
      startY = window.scrollY;
      armed = startY < heroTop() - 4;
    };
    const onEnd = () => {
      touching = false;
    };
    const onScroll = () => {
      if (touching) return;
      const h = heroTop();
      const y = window.scrollY;
      if (holding) {
        if (y > h + 2) window.scrollTo({ top: h, behavior: "auto" });
        clearTimeout(quiet);
        quiet = setTimeout(() => (holding = false), 160);
        return;
      }
      if (!armed) return;
      if (y > h + 2) {
        armed = false;
        holding = true;
        quiet = setTimeout(() => (holding = false), 160);
        window.scrollTo({ top: h, behavior: "auto" }); // the glide went past: stop at the hero
        return;
      }
      clearTimeout(settle);
      settle = setTimeout(() => {
        if (!armed || touching) return;
        armed = false;
        const at = window.scrollY;
        if (at > 2 && at < heroTop() - 2) glide(at > startY ? heroTop() : 0);
      }, 140);
    };

    window.addEventListener("touchstart", onStart, { passive: true });
    window.addEventListener("touchend", onEnd, { passive: true });
    window.addEventListener("touchcancel", onEnd, { passive: true });
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      clearTimeout(settle);
      clearTimeout(quiet);
      window.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchend", onEnd);
      window.removeEventListener("touchcancel", onEnd);
      window.removeEventListener("scroll", onScroll);
    };
  }, []);
  return null;
}
