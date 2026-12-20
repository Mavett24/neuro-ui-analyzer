// Scroll pace for the sticky, scroll-driven sections. Their timelines are written in screen
// heights of scroll; on phones the CSS sets --pace below 1 (landing.css) so the same timeline plays
// over fewer flicks. pace() reads it, paced() converts raw scroll into timeline units.

let cache = new WeakMap();
let listening = false;

// Read once per element and again after a resize (the media query may have changed), not on
// every animation frame.
export function pace(section) {
  if (!listening && typeof window !== "undefined") {
    listening = true;
    window.addEventListener("resize", () => {
      cache = new WeakMap();
    });
  }
  let v = cache.get(section);
  if (v === undefined) {
    v = parseFloat(getComputedStyle(section).getPropertyValue("--pace"));
    v = v > 0 ? v : 1;
    cache.set(section, v);
  }
  return v;
}

// Only the part inside the section is scaled. The approach before it (negative) stays as it is,
// so entrances that start a screen early still start at the same place.
export const paced = (screens, p) => (screens > 0 ? screens / p : screens);
