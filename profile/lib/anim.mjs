// Builds synchronized looping CSS keyframes for one card.
// Every animated element joins a "bucket" (kind + start time). Each bucket gets its own
// @keyframes so the whole card shares one cycle: build, hold, clear, rebuild.
// The resting (non-animated) state of every element is the finished card.

const HIDDEN = {
  pop: 'opacity:0;transform:scale(.2)',
  fade: 'opacity:0',
  drop: 'opacity:0;transform:translateY(-40px)',
  flip: 'opacity:0;transform:scaleX(0)',
  rise: 'opacity:0;transform:translateY(8px)',
};
const SHOWN = 'opacity:1;transform:none';

const pct = (n) => `${Math.max(0, Math.min(100, n)).toFixed(2)}%`;

export class Anim {
  constructor(period) {
    this.T = period;
    this.buckets = new Map();
    this.custom = [];
  }

  // Returns a class name. start/dur in seconds from the start of the cycle.
  cls(kind, start, dur = 0.45) {
    const s = Math.round(start * 20) / 20;
    const key = `${kind}|${s}|${dur}`;
    if (!this.buckets.has(key)) {
      this.buckets.set(key, { name: `a${this.buckets.size}`, kind, start: s, dur });
    }
    return this.buckets.get(key).name;
  }

  // Raw CSS (custom keyframes such as line drawing or light sweeps).
  raw(css) {
    this.custom.push(css);
  }

  // Percent of the cycle for a time in seconds.
  p(sec) {
    return pct((sec / this.T) * 100);
  }

  // Start of the clear phase for an element that built at `start`: a short ripple.
  clearAt(start) {
    return 86 + Math.min(6, (start / this.T) * 100 * 0.18);
  }

  css() {
    const out = [];
    for (const b of this.buckets.values()) {
      const s = (b.start / this.T) * 100;
      const e = Math.min(80, ((b.start + b.dur) / this.T) * 100);
      const c = this.clearAt(b.start);
      const hidden = HIDDEN[b.kind];
      out.push(
        `@keyframes ${b.name}{0%,${pct(s)}{${hidden}}${pct(e)},${pct(c)}{${SHOWN}}${pct(c + 3)},100%{${hidden}}}`,
        `.${b.name}{animation:${b.name} ${this.T}s cubic-bezier(.2,.7,.3,1) infinite;transform-box:fill-box;transform-origin:center}`,
      );
    }
    out.push(...this.custom);
    out.push('@media (prefers-reduced-motion:reduce){*{animation:none!important}}');
    return out.join('\n');
  }
}
