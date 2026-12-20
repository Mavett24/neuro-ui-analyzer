// One scroll loop for every scroll-linked effect on a page. Each tracked element gets a progress
// from 0 to 1 as its top travels from `start` to `start - span` (both in viewport heights), and
// only elements near the viewport are measured. Progress follows the scroll both ways, so an
// entrance plays forwards going down and rewinds going up, and plays again every time. With latch
// it only ever goes up. At the very end of the page everything counts as revealed, so an element
// that can never scroll high enough is not left half drawn.

const items = new Set();
let frame = 0;
let io = null;

const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const clamp = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

function measure() {
  frame = 0;
  const vh = window.innerHeight;
  const atEnd = window.scrollY + vh >= document.documentElement.scrollHeight - 2;
  for (const it of items) {
    if (!it.near) continue;
    const top = it.el.getBoundingClientRect().top;
    let p = atEnd ? 1 : clamp((vh * it.start - top) / (vh * it.span));
    if (it.latch) p = Math.max(it.p, p);
    if (p !== it.p) {
      it.p = p;
      it.update(p);
    }
  }
}
const queue = () => {
  if (!frame) frame = requestAnimationFrame(measure);
};

function setup() {
  if (io) return;
  io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        const it = e.target.__fx;
        if (it) it.near = e.isIntersecting;
      }
      queue();
    },
    { rootMargin: "30% 0px 30% 0px" }
  );
  window.addEventListener("scroll", queue, { passive: true });
  window.addEventListener("resize", queue);
}

// Returns a function that stops tracking. With reduced motion the end state is applied at once.
export function track(el, update, { start = 0.96, span = 0.32, latch = false } = {}) {
  if (reduced()) {
    update(1);
    return () => {};
  }
  setup();
  const it = { el, update, start, span, latch, p: -1, near: false };
  el.__fx = it;
  items.add(it);
  io.observe(el);
  return () => {
    items.delete(it);
    io?.unobserve(el);
    delete el.__fx;
  };
}

export const easeOut = (x) => 1 - Math.pow(1 - x, 3);
