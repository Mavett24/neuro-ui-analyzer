// Signal helpers: the One Euro filter for the live gaze dot, and a frame-rate meter.

// One Euro filter (Casiez, Roussel & Vogel, 2012): a low-pass filter whose cut-off rises with
// speed, so a still gaze stops jittering and a jump still follows quickly. Used for the live dot
// only; raw estimates are what gets stored and analysed.
const alpha = (cutoff, dt) => {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dt);
};

export class OneEuro {
  constructor({ minCutoff = 0.8, beta = 0.004, dCutoff = 1 } = {}) {
    Object.assign(this, { minCutoff, beta, dCutoff });
    this.reset();
  }
  reset() {
    this.x = null;
    this.dx = 0;
    this.t = null;
  }
  // t in ms
  filter(value, t) {
    if (this.x === null || this.t === null || t <= this.t) {
      this.x = value;
      this.t = t;
      return value;
    }
    const dt = (t - this.t) / 1000;
    const dx = (value - this.x) / dt;
    this.dx += alpha(this.dCutoff, dt) * (dx - this.dx);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x += alpha(cutoff, dt) * (value - this.x);
    this.t = t;
    return this.x;
  }
}

// Frames per second over the last `windowMs`.
export class FpsMeter {
  constructor(windowMs = 1000) {
    this.windowMs = windowMs;
    this.times = [];
  }
  tick(t) {
    this.times.push(t);
    while (this.times.length && this.times[0] < t - this.windowMs) this.times.shift();
  }
  get fps() {
    const n = this.times.length;
    if (n < 2) return 0;
    return ((n - 1) * 1000) / (this.times[n - 1] - this.times[0]);
  }
}
