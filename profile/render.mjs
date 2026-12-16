// Draws every profile card twice (light and dark) into profile/cards/ and writes README.md.
// Cards are plain SVG with CSS keyframes only, so GitHub can show them as images.
import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import sharp from 'sharp';
import subsetFont from 'subset-font';
import * as icons from 'simple-icons';
import { Anim } from './lib/anim.mjs';
import { textCells } from './lib/pixelfont.mjs';

const require = createRequire(import.meta.url);
const dir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(dir, '..');
const baseConfig = JSON.parse(await readFile(path.join(dir, 'config.json'), 'utf8'));
let config = baseConfig; // swapped per language while rendering

// Config for one language: base config plus that language's overrides from config.i18n.
function configFor(lang) {
  const o = baseConfig.i18n?.[lang];
  if (!o) return baseConfig;
  const merged = { ...baseConfig, ...o };
  if (o.projects) merged.projects = baseConfig.projects.map((p, i) => ({ ...p, ...(o.projects[i] ?? {}) }));
  if (o.links) merged.links = baseConfig.links.map((l, i) => ({ ...l, ...(o.links[i] ?? {}) }));
  return merged;
}

// ---------- themes ----------
const THEMES = {
  dark: {
    card: '#0C110E', surface: '#121915', border: '#202B25', text: '#ECEFE7', muted: '#8D9B92', accent: '#C9EE6A',
    levels: ['#161D19', '#1C4229', '#26703F', '#4BAE5E', '#C9EE6A'],
    face: ['#161D19', '#183223', '#1E4A30', '#27673E', '#3A8A4E', '#6FB85E', '#C9EE6A'],
    sweep: '#F4FFD0',
    cats: ['#C9EE6A', '#3FA35F', '#5EC4C0', '#E7B85C', '#9AA8FF'],
  },
  light: {
    card: '#FAFBF7', surface: '#EFF3EA', border: '#DCE3D5', text: '#13201A', muted: '#5C6B62', accent: '#1F7A45',
    levels: ['#E8EDE3', '#BFE0B0', '#7CC37F', '#349457', '#17603A'],
    face: ['#E8EDE3', '#D2E8C6', '#AED9A0', '#7CC37F', '#4CA562', '#287D47', '#17402A'],
    sweep: '#FFFFFF',
    cats: ['#1F7A45', '#7CC37F', '#2B8A8F', '#C48A26', '#5B6BD6'],
  },
};

// ---------- helpers ----------
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const CW = 0.6; // JetBrains Mono advance width per em

function rng(seedStr) {
  let h = 2166136261;
  for (const c of seedStr) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h ^= h << 13; h ^= h >>> 17; h ^= h << 5;
    return ((h >>> 0) % 100000) / 100000;
  };
}

function hash7(text) {
  let h = 0x811c9dc5;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0;
  let h2 = Math.imul(h ^ 0x9e3779b9, 0x85ebca6b) >>> 0;
  return (h.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0')).slice(0, 7);
}

function wrap(text, maxChars) {
  const words = text.split(/\s+/);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > maxChars) { if (cur) lines.push(cur); cur = w; } else cur = (cur + ' ' + w).trim();
  }
  if (cur) lines.push(cur);
  return lines;
}

const fmt = (n) => (n >= 10000 ? `${(n / 1000).toFixed(1)}k` : n.toLocaleString('en-US'));
// Interface strings per language. Card paths (~/about), git commands and stack names stay in English.
const STRINGS = {
  en: {
    months: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
    sample: 'Sample data', tools: (n) => `${n} tools`, last12: 'last 12 months', square: '1 square = 1%',
    contribs: (n) => `${n} contributions in the last year`, repos: (n) => `${n} public repos`,
    stats: { commits: 'commits', activeDays: 'active days', bestDay: 'best day', repos: 'repos', years: 'yrs on GitHub', followers: 'followers', stars: 'stars', prs: 'PRs', issues: 'issues' }, other: 'Other',
    less: 'Less', more: 'More', total: 'total', current: 'current streak', longest: 'longest streak', none: 'no streak yet',
    details: 'Full profile in text: experience, stack and credentials',
    alt: { about: 'About me as a git log', stats: 'GitHub stats', langs: 'Languages by code size', streak: 'Contribution graph and streaks', projects: 'Projects', footer: 'git push origin main, Everything up-to-date', switch: 'Language' },
  },
  'pt-BR': {
    months: ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'],
    dayFirst: true, sample: 'Dados de exemplo', tools: (n) => `${n} ferramentas`, last12: 'últimos 12 meses', square: '1 quadrado = 1%',
    contribs: (n) => `${n} contribuições no último ano`, repos: (n) => `${n} repositórios públicos`,
    stats: { commits: 'commits', activeDays: 'dias ativos', bestDay: 'melhor dia', repos: 'repos', years: 'anos de GitHub', followers: 'seguidores', stars: 'estrelas', prs: 'PRs', issues: 'issues' }, other: 'Outras',
    less: 'Menos', more: 'Mais', total: 'total', current: 'sequência atual', longest: 'maior sequência', none: 'sem sequência ainda',
    details: 'Perfil completo em texto: experiência, stack e certificações',
    alt: { about: 'Sobre mim como um git log', stats: 'Estatísticas do GitHub', langs: 'Linguagens por volume de código', streak: 'Gráfico de contribuições e sequências', projects: 'Projetos', footer: 'git push origin main, Everything up-to-date', switch: 'Idioma' },
  },
};
let S = STRINGS.en;
const fmtDate = (iso) => { const d = new Date(iso + 'T00:00:00Z'); const m = S.months[d.getUTCMonth()]; return S.dayFirst ? `${d.getUTCDate()} ${m.toLowerCase()}` : `${m} ${d.getUTCDate()}`; };

// ---------- icons ----------
const LINE_ICONS = {
  database: '<ellipse cx="12" cy="5.5" rx="7.5" ry="3"/><path d="M4.5 5.5v13c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3v-13"/><path d="M4.5 12c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3"/>',
  linkedin: '<rect x="2.5" y="2.5" width="19" height="19" rx="3"/><path d="M7.5 10.5v6.5"/><circle cx="7.5" cy="7.3" r=".6"/><path d="M11.5 17v-6.5"/><path d="M11.5 13.2c0-1.6 1.1-2.7 2.6-2.7s2.4 1 2.4 2.7V17"/>',
  globe: '<circle cx="12" cy="12" r="9.5"/><path d="M2.5 12h19"/><path d="M12 2.5c2.6 2.8 3.8 6 3.8 9.5s-1.2 6.7-3.8 9.5c-2.6-2.8-3.8-6-3.8-9.5S9.4 5.3 12 2.5z"/>',
  wave: '<path d="M3 12h2M7 8v8M11 5v14M15 8v8M19 10.5v3M21.5 12H21"/>',
  mail: '<rect x="2.5" y="4.5" width="19" height="15" rx="2.5"/><path d="M3 6l9 7 9-7"/>',
  square: '<rect x="4" y="4" width="16" height="16" rx="3"/>',
};

function icon(name, x, y, size, color) {
  const s = size / 24;
  if (name?.startsWith('line:')) {
    const body = LINE_ICONS[name.slice(5)] ?? LINE_ICONS.square;
    return `<g transform="translate(${x} ${y}) scale(${s})" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${body}</g>`;
  }
  const si = icons[name];
  if (!si) return icon('line:square', x, y, size, color);
  return `<g transform="translate(${x} ${y}) scale(${s})"><path fill="${color}" d="${si.path}"/></g>`;
}

// ---------- fonts ----------
const fontDir = path.join(path.dirname(require.resolve('@fontsource/jetbrains-mono/package.json')), 'files');
const fontSrc = {
  400: await readFile(path.join(fontDir, 'jetbrains-mono-latin-400-normal.woff2')),
  700: await readFile(path.join(fontDir, 'jetbrains-mono-latin-700-normal.woff2')),
};

async function fontCss(body) {
  const chars = new Set();
  for (const m of body.matchAll(/<text[^>]*>([\s\S]*?)<\/text>/g)) {
    const t = m[1].replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
    for (const c of t) chars.add(c);
  }
  const text = [...chars].join('') || ' ';
  const weights = body.includes('font-weight="700"') ? [400, 700] : [400];
  const faces = [];
  for (const w of weights) {
    const sub = await subsetFont(fontSrc[w], text, { targetFormat: 'woff2' });
    faces.push(`@font-face{font-family:JBM;font-weight:${w};src:url(data:font/woff2;base64,${sub.toString('base64')}) format('woff2')}`);
  }
  return faces.join('\n');
}

// ---------- card frame ----------
function txt(x, y, s, { size = 16, fill, weight, anchor, cls, opacity, extra = '' } = {}) {
  return `<text x="${x}" y="${y}" font-size="${size}"${fill ? ` fill="${fill}"` : ''}${weight ? ` font-weight="${weight}"` : ''}${anchor ? ` text-anchor="${anchor}"` : ''}${cls ? ` class="${cls}"` : ''}${opacity ? ` opacity="${opacity}"` : ''}${extra}>${esc(s)}</text>`;
}

function titleBar(t, a, title, subtitle, w) {
  let out = `<rect x="40" y="33" width="12" height="12" rx="2.5" fill="${t.accent}" class="${a.cls('pop', 0)}"/>`;
  out += txt(62, 44, title, { size: 15, fill: t.text, weight: 700, cls: a.cls('fade', 0.05) });
  if (subtitle) out += txt(62 + (title.length + 1.5) * 15 * CW, 44, subtitle, { size: 14, fill: t.muted, cls: a.cls('fade', 0.15) });
  return out;
}

function sampleTag(t, w) {
  const label = S.sample;
  const bw = label.length * 12 * CW + 20;
  return `<g><rect x="${w - 40 - bw}" y="27" width="${bw}" height="24" rx="12" fill="none" stroke="${t.border}"/>${txt(w - 40 - bw / 2, 43, label, { size: 12, fill: t.muted, anchor: 'middle' })}</g>`;
}

async function svgCard({ w, h, t, a, body, label }) {
  const inner = `<rect x=".5" y=".5" width="${w - 1}" height="${h - 1}" rx="14" fill="${t.card}" stroke="${t.border}"/>${body}`;
  const fonts = await fontCss(inner);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}">
<title>${esc(label)}</title>
<style>
${fonts}
text{font-family:JBM,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
${a.css()}
</style>
${inner}
</svg>`;
}

// ---------- data ----------
async function exists(p) { try { await access(p); return true; } catch { return false; } }

function sampleData() {
  const r = rng(config.username + 'sample');
  const days = [];
  const today = new Date();
  for (let i = 364; i >= 0; i--) {
    const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - i));
    const wk = d.getUTCDay();
    const base = wk === 0 || wk === 6 ? 0.35 : 0.7;
    const v = r();
    days.push({ date: d.toISOString().slice(0, 10), count: v < base ? Math.floor(r() * r() * 14) + 1 : 0 });
  }
  return {
    sample: true,
    stats: { commits: 418, prs: 23, issues: 11, stars: 7, repos: 9, followers: 12 },
    totalContributions: days.reduce((s, d) => s + d.count, 0),
    days,
    languages: [
      { name: 'Python', size: 41000 }, { name: 'JavaScript', size: 28000 }, { name: 'PLpgSQL', size: 16000 },
      { name: 'TypeScript', size: 9000 }, { name: 'Shell', size: 3000 }, { name: 'HTML', size: 2000 },
    ],
  };
}

const dataPath = path.join(dir, 'data', 'github.json');
const data = (await exists(dataPath)) ? { sample: false, ...JSON.parse(await readFile(dataPath, 'utf8')) } : sampleData();

function streaks(days) {
  let longest = { len: 0, start: null, end: null };
  let run = { len: 0, start: null };
  days.forEach((d) => {
    if (d.count > 0) {
      if (run.len === 0) run.start = d.date;
      run.len++;
      if (run.len > longest.len) longest = { len: run.len, start: run.start, end: d.date };
    } else run = { len: 0, start: null };
  });
  // current: run ending today, or yesterday if today has nothing yet
  let i = days.length - 1;
  if (i >= 0 && days[i].count === 0) i--;
  let cur = 0; let curStart = null;
  while (i >= 0 && days[i].count > 0) { cur++; curStart = days[i].date; i--; }
  return { longest, current: { len: cur, start: curStart, end: cur ? (days[days.length - 1].count ? days[days.length - 1].date : days[days.length - 2]?.date) : null } };
}

// ---------- face ----------
async function faceGrid(N = 40) {
  const p = path.join(dir, 'avatar.jpg');
  if (!(await exists(p))) return null;
  const meta = await sharp(p).metadata();
  const crop = config.avatarCrop ?? { left: 0.15, top: 0.08, size: 0.7 };
  const side = Math.round(Math.min(meta.width, meta.height) * crop.size);
  const left = Math.max(0, Math.min(meta.width - side, Math.round(meta.width * crop.left)));
  const top = Math.max(0, Math.min(meta.height - side, Math.round(meta.height * crop.top)));
  const { data: px } = await sharp(p).rotate().extract({ left, top, width: side, height: side })
    .resize(N, N, { fit: 'cover' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  // Lighting-balanced luminance: divide by a heavily blurred copy (the light falloff),
  // so the shadowed side of a side-lit face comes up to the level of the lit side.
  const M = 240; const step = M / N;
  const greyImg = sharp(p).rotate().extract({ left, top, width: side, height: side }).resize(M, M).greyscale();
  const grey = await greyImg.clone().raw().toBuffer();
  // foreground mask at M x M (distance from the background colour), used so the light
  // estimate only averages face pixels and the background does not leave a halo
  const rgbM = await sharp(p).rotate().extract({ left, top, width: side, height: side }).resize(M, M).removeAlpha().raw().toBuffer();
  const bgC = [0, 1, 2].map((c) => { const v = []; for (let i = 0; i < M; i++) for (const [x, y] of [[i, 0], [i, M - 1], [0, i], [M - 1, i]]) v.push(rgbM[(y * M + x) * 3 + c]); return v.sort((a, b) => a - b)[v.length >> 1]; });
  const mask = Buffer.alloc(M * M); const gm = Buffer.alloc(M * M);
  for (let i = 0; i < M * M; i++) {
    const fg = Math.hypot(rgbM[i * 3] - bgC[0], rgbM[i * 3 + 1] - bgC[1], rgbM[i * 3 + 2] - bgC[2]) >= (config.avatarBgThreshold ?? 38);
    mask[i] = fg ? 255 : 0; gm[i] = fg ? grey[i] : 0;
  }
  const raw1 = { raw: { width: M, height: M, channels: 1 } };
  const bGm = await sharp(gm, raw1).blur(M / (config.avatarLightBlur ?? 16)).raw().toBuffer();
  const bMask = await sharp(mask, raw1).blur(M / (config.avatarLightBlur ?? 16)).raw().toBuffer();
  const illum = new Float32Array(M * M);
  for (let i = 0; i < M * M; i++) illum[i] = bMask[i] > 8 ? (bGm[i] / bMask[i]) * 255 : 255;
  const lift = config.avatarShadowLift ?? 0.75;
  const eq = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let sum = 0; let cnt = 0;
    for (let yy = Math.floor(y * step); yy < Math.floor((y + 1) * step); yy++) {
      for (let xx = Math.floor(x * step); xx < Math.floor((x + 1) * step); xx++) {
        const g = grey[yy * M + xx] / 255; const il = Math.max(0.08, illum[yy * M + xx] / 255);
        sum += (1 - lift) * g + lift * Math.min(1, (g / il) * 0.5); cnt++;
      }
    }
    eq[y * N + x] = sum / cnt;
  }
  const gamma = config.avatarGamma ?? 0.8;
  // background color = median of the border pixels
  const border = [];
  for (let i = 0; i < N; i++) for (const [x, y] of [[i, 0], [i, N - 1], [0, i], [N - 1, i]]) {
    const k = (y * N + x) * 3; border.push([px[k], px[k + 1], px[k + 2]]);
  }
  const med = [0, 1, 2].map((c) => border.map((b) => b[c]).sort((a, b) => a - b)[border.length >> 1]);
  const cells = [];
  const lum = [];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const k = (y * N + x) * 3;
    const dist = Math.hypot(px[k] - med[0], px[k + 1] - med[1], px[k + 2] - med[2]);
    const L = eq[y * N + x];
    const bg = dist < (config.avatarBgThreshold ?? 38);
    cells.push({ x, y, bg, L });
  }
  // Even out side lighting: row by row, bring the darker half of the face up to the level of
  // the lit half (median of each side around the face's centre line). Gains are smoothed
  // across rows so features keep their shape. avatarEvenLight: 0 = off, 1 = full.
  const even = config.avatarEvenLight ?? 1;
  if (even > 0) {
    const fgAt = (x, y) => cells[y * N + x];
    const mid = []; for (let y = Math.floor(N * 0.2); y < Math.floor(N * 0.65); y++) for (let x = 0; x < N; x++) if (!fgAt(x, y).bg) mid.push(x);
    mid.sort((p, q) => p - q);
    const cx = mid.length ? mid[mid.length >> 1] : N / 2;
    const med = (v) => { v.sort((p, q) => p - q); return v.length ? v[v.length >> 1] : null; };
    const gains = [];
    for (let y = 0; y < N; y++) {
      const L = []; const R = [];
      for (let x = 0; x < N; x++) { const c = fgAt(x, y); if (c.bg) continue; if (x < cx - 1) L.push(c.L); else if (x > cx + 1) R.push(c.L); }
      const ml = med(L); const mr = med(R);
      gains.push(L.length >= 3 && R.length >= 3 && ml > 0.02 ? { side: ml < mr ? 'L' : 'R', g: Math.max(ml, mr) / Math.min(ml, mr) } : null);
    }
    for (let y = 0; y < N; y++) {
      const win = gains.slice(Math.max(0, y - 2), y + 3).filter(Boolean);
      if (!win.length) continue;
      const side = win.filter((w) => w.side === 'L').length >= win.length / 2 ? 'L' : 'R';
      const g = Math.min(3, win.filter((w) => w.side === side).reduce((s, w) => s + w.g, 0) / Math.max(1, win.filter((w) => w.side === side).length));
      const gain = 1 + even * (g - 1);
      for (let x = 0; x < N; x++) {
        const c = fgAt(x, y); if (c.bg) continue;
        const onDark = side === 'L' ? x < cx : x > cx;
        // feather across the centre line so there's no seam
        const t = Math.min(1, Math.abs(x - cx) / 3);
        if (onDark) c.L = Math.min(1, c.L * (1 + (gain - 1) * t));
      }
    }
  }
  for (const c of cells) if (!c.bg) lum.push(c.L);
  lum.sort((a, b) => a - b);
  const lo = lum[Math.floor(lum.length * 0.03)] ?? 0;
  const hi = lum[Math.floor(lum.length * 0.97)] ?? 1;
  for (const c of cells) c.L = Math.max(0, Math.min(1, (c.L - lo) / Math.max(0.01, hi - lo))) ** gamma;
  return cells;
}

function initialsGrid(N = 40) {
  const initials = config.fullName.split(/\s+/).map((s) => s[0]).join('').slice(0, 2);
  const { cells, width } = textCells(initials);
  const scale = 4;
  const ox = Math.floor((N - width * scale) / 2);
  const oy = Math.floor((N - 7 * scale) / 2);
  const out = [];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const gx = Math.floor((x - ox) / scale); const gy = Math.floor((y - oy) / scale);
    const on = x >= ox && y >= oy && cells.has(`${gx},${gy}`);
    out.push({ x, y, bg: !on, L: on ? 1 : 0, ink: on });
  }
  return out;
}

const visual = config.headerVisual ?? 'terminal'; // 'terminal' | 'photo' | 'initials'
const faceCells = visual === 'terminal' ? null : visual === 'photo' ? ((await faceGrid()) ?? initialsGrid()) : initialsGrid();

// Animated terminal drawn in the header's left square. Commands type in letter by letter,
// output lines appear one by one, and the cursor blinks on the last prompt.
function terminal(t, a, x0, y0, size) {
  const lines = config.terminal ?? [];
  let b = `<g class="${a.cls('fade', 0.05, 0.4)}"><rect x="${x0}" y="${y0}" width="${size}" height="${size}" rx="14" fill="${t.surface}" stroke="${t.border}"/>`;
  b += `<path d="M${x0} ${y0 + 40} H${x0 + size}" stroke="${t.border}"/>`;
  t.levels.slice(2, 5).forEach((c, i) => { b += `<rect x="${x0 + 18 + i * 18}" y="${y0 + 15}" width="10" height="10" rx="2.5" fill="${c}"/>`; });
  b += txt(x0 + size - 18, y0 + 25, config.terminalTitle ?? '~/' + config.username, { size: 12, fill: t.muted, anchor: 'end' });
  b += '</g>';
  const fs = 16; const cw = fs * CW; const lh = 32; const lx = x0 + 20; let y = y0 + 76;
  let time = 0.5;
  for (const l of lines) {
    if (l.type === 'cmd') {
      b += txt(lx, y, '$', { size: fs, fill: t.accent, weight: 700, cls: a.cls('fade', time, 0.1) });
      time += 0.25;
      [...l.text].forEach((ch, i) => {
        if (ch !== ' ') b += txt(lx + (i + 2) * cw, y, ch, { size: fs, fill: t.text, cls: a.cls('fade', time + i * 0.06, 0.08) });
      });
      time += l.text.length * 0.06 + 0.35;
    } else if (l.type === 'ok') {
      b += `<rect x="${lx}" y="${y - 11}" width="11" height="11" rx="2.5" fill="${t.accent}" class="${a.cls('pop', time, 0.3)}"/>`;
      b += txt(lx + 2 * cw, y, l.text, { size: fs, fill: t.accent, weight: 700, cls: a.cls('rise', time + 0.05, 0.3) });
      time += 0.45;
    } else {
      b += txt(lx, y, `> ${l.text}`, { size: fs, fill: t.muted, cls: a.cls('rise', time, 0.3) });
      time += 0.4;
    }
    y += lh;
  }
  // final prompt with a blinking square cursor
  b += txt(lx, y, '$', { size: fs, fill: t.accent, weight: 700, cls: a.cls('fade', time, 0.1) });
  a.raw(`@keyframes blink{0%,49%{opacity:1}50%,100%{opacity:0}}
.blink{animation:blink 1s steps(1) infinite}`);
  b += `<g class="blink"><rect x="${lx + 2 * cw}" y="${y - 13}" width="${cw}" height="16" rx="1.5" fill="${t.text}" class="${a.cls('fade', time + 0.1, 0.1)}"/></g>`;
  return b;
}

// ---------- cards ----------
async function header(t, mode) {
  const W = 1280; const H = 420; const a = new Anim(14);
  let b = '';
  const N = 40; const cell = 8; const fx = 56; const fy = 50;
  if (visual === 'terminal') b += terminal(t, a, fx, fy, N * cell);
  else for (const c of faceCells) {
    let idx;
    if (c.bg) idx = 0;
    else if (c.ink) idx = 6;
    else if (mode === 'dark') idx = 1 + Math.round(c.L * 5);
    else idx = 6 - Math.round(c.L * 5);
    const start = 0.2 + (c.x + c.y) * 0.02;
    b += `<rect x="${fx + c.x * cell}" y="${fy + c.y * cell}" width="7" height="7" rx="1.5" fill="${t.face[idx]}" class="${a.cls('pop', start, 0.4)}"/>`;
  }
  // name grid
  const name = textCells(config.headerName);
  const cols = name.width + 2; const rows = 9;
  const avail = W - 430 - 56;
  const cs = Math.min(22, Math.floor(avail / cols));
  const gx = 430; const gy = 62;
  const r = rng(config.username);
  const nameLit = 1.9 + name.width * 0.06 + 0.3;
  a.raw(`@keyframes dim{0%,${a.p(nameLit - 0.6)}{opacity:1}${a.p(nameLit)},${a.p(14 * 0.86)}{opacity:.4}${a.p(14 * 0.89)},100%{opacity:1}}
.dim{animation:dim 14s ease-in-out infinite;opacity:.4}`);
  b += '<g class="dim">';
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const v = r();
    const lvl = v < 0.5 ? 0 : v < 0.85 ? 1 : 2;
    b += `<rect x="${gx + x * cs}" y="${gy + y * cs}" width="${cs - 3}" height="${cs - 3}" rx="2.5" fill="${t.levels[lvl]}" class="${a.cls('pop', 0.1 + x * 0.025 + r() * 0.3, 0.35)}"/>`;
  }
  b += '</g>';
  let clip = '';
  for (const key of name.cells) {
    const [x, y] = key.split(',').map(Number);
    const X = gx + (x + 1) * cs; const Y = gy + (y + 1) * cs;
    b += `<rect x="${X}" y="${Y}" width="${cs - 3}" height="${cs - 3}" rx="2.5" fill="${t.levels[4]}" class="${a.cls('pop', 1.9 + x * 0.06, 0.35)}"/>`;
    clip += `<rect x="${X}" y="${Y}" width="${cs - 3}" height="${cs - 3}" rx="2.5"/>`;
  }
  // light sweep across the name, after it has lit up
  const gw = cols * cs;
  const sweepStart = 1.9 + name.width * 0.06 + 0.5;
  a.raw(`@keyframes sweep{0%,${a.p(sweepStart)}{transform:translateX(-220px);opacity:0}${a.p(sweepStart + 0.1)}{opacity:1}${a.p(sweepStart + 1.4)}{transform:translateX(${gw + 220}px);opacity:1}${a.p(sweepStart + 1.5)},100%{transform:translateX(${gw + 220}px);opacity:0}}
.sweep{animation:sweep 14s linear infinite;transform:translateX(-220px);opacity:0}`);
  b += `<defs><clipPath id="nameclip">${clip}</clipPath><linearGradient id="sw" x1="0" x2="1"><stop offset="0" stop-color="${t.sweep}" stop-opacity="0"/><stop offset=".5" stop-color="${t.sweep}" stop-opacity=".55"/><stop offset="1" stop-color="${t.sweep}" stop-opacity="0"/></linearGradient></defs>`;
  b += `<g clip-path="url(#nameclip)"><rect class="sweep" x="${gx}" y="${gy}" width="200" height="${rows * cs}" fill="url(#sw)"/></g>`;
  // role + location
  const ty = gy + rows * cs + 52;
  const roleSize = Math.min(26, Math.floor(gw / (config.role.length * CW)));
  b += txt(gx, ty, config.role, { size: roleSize, fill: t.text, weight: 700, cls: a.cls('rise', 2.6, 0.5) });
  b += `<rect x="${gx}" y="${ty + 26}" width="12" height="12" rx="2.5" fill="${t.accent}" class="${a.cls('pop', 2.9)}"/>`;
  b += txt(gx + 22, ty + 37, `${config.location}  ·  @${config.username}`, { size: 18, fill: t.muted, cls: a.cls('rise', 3.0, 0.5) });
  return svgCard({ w: W, h: H, t, a, body: b, label: `${config.fullName}: ${config.role}. ${config.location}.` });
}

async function about(t) {
  const W = 1280; const n = config.about.length; const lh = 52; const y0 = 104;
  const H = y0 + (n - 1) * lh + 56; const a = new Anim(12);
  let b = titleBar(t, a, '~/about', '$ git log --graph --oneline', W);
  const lx = 76;
  const len = (n - 1) * lh;
  const drawEnd = 0.4 + n * 0.45;
  if (n > 1) {
    a.raw(`@keyframes branch{0%,${a.p(0.3)}{stroke-dashoffset:${len}}${a.p(drawEnd)},${a.p(12 * 0.86)}{stroke-dashoffset:0}${a.p(12 * 0.9)},100%{stroke-dashoffset:${len}}}
.branch{animation:branch 12s ease-in-out infinite}`);
    b += `<path class="branch" d="M${lx} ${y0 - 6} V${y0 - 6 + len}" stroke="${t.levels[3]}" stroke-width="3" stroke-dasharray="${len}" stroke-dashoffset="0" fill="none"/>`;
  }
  config.about.forEach((c, i) => {
    const y = y0 + i * lh; const s = 0.4 + i * 0.45;
    b += `<rect x="${lx - 8}" y="${y - 14}" width="16" height="16" rx="3" fill="${i === 0 ? t.accent : t.levels[3]}" stroke="${t.card}" stroke-width="3" class="${a.cls('pop', s, 0.35)}"/>`;
    const h = hash7(c.message + c.date);
    let x = lx + 32;
    b += txt(x, y, h, { size: 17, fill: t.accent, cls: a.cls('fade', s + 0.05) });
    x += 8 * 17 * CW;
    if (i === 0) {
      const head = '(HEAD -> main)';
      b += txt(x, y, head, { size: 17, fill: t.levels[3], weight: 700, cls: a.cls('fade', s + 0.1) });
      x += (head.length + 1) * 17 * CW;
    }
    b += txt(x, y, c.message, { size: 17, fill: t.text, cls: a.cls('rise', s + 0.12, 0.4) });
    b += txt(W - 48, y, c.date, { size: 15, fill: t.muted, anchor: 'end', cls: a.cls('fade', s + 0.2) });
  });
  return svgCard({ w: W, h: H, t, a, body: b, label: `About: ${config.about.map((c) => c.message).join('; ')}` });
}

async function stack(t) {
  const W = 1280; const per = 8; const gap = 16; const tw = (W - 96 - (per - 1) * gap) / per; const th = 120; const y0 = 76;
  const rows = Math.ceil(config.stack.length / per);
  const H = y0 + rows * (th + gap) - gap + 40; const a = new Anim(11);
  let b = titleBar(t, a, '~/stack', S.tools(config.stack.length), W);
  config.stack.forEach((s, i) => {
    const row = Math.floor(i / per); const inRow = Math.min(per, config.stack.length - row * per);
    const offset = ((per - inRow) * (tw + gap)) / 2; // centre a short last row
    const x = 48 + offset + (i % per) * (tw + gap); const y = y0 + row * (th + gap);
    b += `<g class="${a.cls('flip', 0.3 + i * 0.12, 0.5)}"><rect x="${x}" y="${y}" width="${tw}" height="${th}" rx="10" fill="${t.surface}" stroke="${t.border}"/>`;
    b += icon(s.icon, x + tw / 2 - 20, y + 22, 40, t.text);
    b += txt(x + tw / 2, y + 96, s.name, { size: 15, fill: t.muted, anchor: 'middle' });
    b += '</g>';
  });
  return svgCard({ w: W, h: H, t, a, body: b, label: `Stack: ${config.stack.map((s) => s.name).join(', ')}` });
}

async function stats(t) {
  const W = 630; const H = 400; const a = new Anim(12);
  let b = titleBar(t, a, '~/stats', '', W);
  if (data.sample) b += sampleTag(t, W);
  // Only non-zero numbers, in priority order, at most 5: a row of empty towers reads worse than none.
  // Derived from data already fetched: days with any contribution, busiest day, account age.
  const year = data.days.slice(-365);
  const derived = {
    activeDays: year.filter((d) => d.count > 0).length,
    bestDay: Math.max(0, ...year.map((d) => d.count)),
    years: data.createdAt ? Math.floor((Date.now() - Date.parse(data.createdAt)) / (365.25 * 864e5)) : 0,
  };
  const items = ['commits', 'activeDays', 'repos', 'bestDay', 'years', 'followers', 'stars', 'prs', 'issues']
    .map((k) => [S.stats[k], derived[k] ?? data.stats[k] ?? 0])
    .filter(([, v]) => v > 0)
    .slice(0, 5);
  if (!items.length) items.push([S.stats.repos, data.stats.repos ?? 0]);
  const max = Math.max(...items.map((i) => i[1]), 1);
  const slot = (W - 80) / items.length; const base = 324; const sq = 14; const gap = 3; const maxRows = 11;
  items.forEach(([label, v], ti) => {
    const blocks = Math.max(1, Math.round((Math.log10(v + 1) / Math.log10(max + 1)) * maxRows));
    const cx = 40 + slot * ti + slot / 2; const x0 = cx - (3 * sq + 2 * gap) / 2;
    for (let r = 0; r < blocks; r++) {
      const lvl = Math.min(4, 1 + Math.floor((r / maxRows) * 4));
      const s = 0.3 + ti * 0.25 + r * 0.07;
      for (let c = 0; c < 3; c++) {
        b += `<rect x="${x0 + c * (sq + gap)}" y="${base - (r + 1) * (sq + gap)}" width="${sq}" height="${sq}" rx="2.5" fill="${t.levels[lvl]}" class="${a.cls('drop', s, 0.4)}"/>`;
      }
    }
    const top = base - blocks * (sq + gap) - 14;
    b += txt(cx, top, fmt(v), { size: 22, fill: t.text, weight: 700, anchor: 'middle', cls: a.cls('rise', 0.3 + ti * 0.25 + blocks * 0.07 + 0.2) });
    b += txt(cx, base + 30, label, { size: label.length > 11 ? 12 : 14, fill: t.muted, anchor: 'middle', cls: a.cls('fade', 0.3 + ti * 0.25) });
  });
  return svgCard({ w: W, h: H, t, a, body: b, label: `GitHub stats${data.sample ? ' (sample data)' : ''}: ${items.map(([l, v]) => `${v} ${l}`).join(', ')}` });
}

function languageShares() {
  const langs = [...data.languages].sort((x, y) => y.size - x.size);
  const total = langs.reduce((s, l) => s + l.size, 0) || 1;
  let top = langs.slice(0, 5);
  const rest = langs.slice(5).reduce((s, l) => s + l.size, 0);
  if (rest > 0) top = [...top, { name: S.other, size: rest, color: null, other: true }];
  const raw = top.map((l) => ({ ...l, exact: (l.size / total) * 100 }));
  raw.forEach((l) => { l.squares = Math.floor(l.exact); });
  let left = 100 - raw.reduce((s, l) => s + l.squares, 0);
  [...raw].sort((x, y) => (y.exact % 1) - (x.exact % 1)).forEach((l) => { if (left > 0) { l.squares++; left--; } });
  return raw.filter((l) => l.squares > 0);
}

// Languages get theme colors by rank, so the card stays readable and matches the palette.
function langColor(name, t) {
  const rank = [...data.languages].sort((x, y) => y.size - x.size).findIndex((l) => l.name === name);
  return rank >= 0 && rank < t.cats.length ? t.cats[rank] : t.muted;
}

async function languages(t) {
  const W = 630; const H = 400; const a = new Anim(12);
  let b = titleBar(t, a, '~/languages', S.square, W);
  if (data.sample) b += sampleTag(t, W);
  const shares = languageShares();
  const colorOf = (l) => (l.other ? t.muted : langColor(l.name, t));
  const sq = 22; const gap = 4; const gx = 40; const gy = 82;
  let k = 0;
  for (const l of shares) {
    for (let i = 0; i < l.squares; i++, k++) {
      const x = gx + (k % 10) * (sq + gap); const y = gy + Math.floor(k / 10) * (sq + gap);
      b += `<rect x="${x}" y="${y}" width="${sq}" height="${sq}" rx="3" fill="${colorOf(l)}" class="${a.cls('pop', 0.3 + k * 0.025, 0.3)}"/>`;
    }
  }
  const lx = gx + 10 * (sq + gap) + 34;
  shares.forEach((l, i) => {
    const y = 104 + i * 38; const s = 0.4 + i * 0.3;
    b += `<rect x="${lx}" y="${y - 12}" width="14" height="14" rx="3" fill="${colorOf(l)}" class="${a.cls('pop', s)}"/>`;
    b += txt(lx + 26, y, l.name, { size: 16, fill: t.text, cls: a.cls('fade', s + 0.05) });
    b += txt(W - 40, y, `${l.squares}%`, { size: 16, fill: t.muted, anchor: 'end', cls: a.cls('fade', s + 0.1) });
  });
  return svgCard({ w: W, h: H, t, a, body: b, label: `Languages${data.sample ? ' (sample data)' : ''}: ${shares.map((l) => `${l.name} ${l.squares}%`).join(', ')}` });
}

async function streak(t) {
  const W = 1280; const H = 300; const a = new Anim(14);
  const days = data.days.slice(-371);
  const st = streaks(days);
  let b = titleBar(t, a, '~/streak', S.contribs(fmt(data.totalContributions)), W);
  if (data.sample) b += sampleTag(t, W);
  const sq = 14; const gap = 4; const gx = 48; const gy = 104;
  const firstDow = new Date(days[0].date + 'T00:00:00Z').getUTCDay();
  const max = Math.max(...days.map((d) => d.count), 1);
  const level = (c) => (c === 0 ? 0 : Math.min(4, 1 + Math.floor((c / max) * 3.99)));
  const pos = days.map((d, i) => { const k = i + firstDow; return { x: gx + Math.floor(k / 7) * (sq + gap), y: gy + (k % 7) * (sq + gap), w: Math.floor(k / 7) }; });
  let lastMonth = -1;
  days.forEach((d, i) => {
    const m = new Date(d.date + 'T00:00:00Z').getUTCMonth();
    if (m !== lastMonth && (i + firstDow) % 7 === 0) {
      if (pos[i].w < 52) b += txt(pos[i].x, gy - 12, S.months[m], { size: 12, fill: t.muted, cls: a.cls('fade', 0.2) });
      lastMonth = m;
    }
    b += `<rect x="${pos[i].x}" y="${pos[i].y}" width="${sq}" height="${sq}" rx="2.5" fill="${t.levels[level(d.count)]}" class="${a.cls('pop', 0.2 + pos[i].w * 0.035, 0.3)}"/>`;
  });
  // longest streak lights up day by day
  if (st.longest.len > 0) {
    const si = days.findIndex((d) => d.date === st.longest.start);
    const step = Math.min(0.12, 4 / st.longest.len);
    for (let k = 0; k < st.longest.len; k++) {
      const p = pos[si + k];
      b += `<rect x="${p.x - 1}" y="${p.y - 1}" width="${sq + 2}" height="${sq + 2}" rx="3" fill="${t.accent}" stroke="${t.text}" stroke-width="1.2" class="${a.cls('pop', 2.4 + k * step, 0.3)}"/>`;
    }
  }
  // legend
  const ly = gy + 7 * (sq + gap) + 22;
  b += txt(gx, ly, S.less, { size: 12, fill: t.muted, cls: a.cls('fade', 1.6) });
  t.levels.forEach((c, i) => { b += `<rect x="${gx + 40 + i * 18}" y="${ly - 11}" width="12" height="12" rx="2" fill="${c}" class="${a.cls('fade', 1.6)}"/>`; });
  b += txt(gx + 40 + 5 * 18 + 6, ly, S.more, { size: 12, fill: t.muted, cls: a.cls('fade', 1.6) });
  b += `<rect x="${gx + 200}" y="${ly - 11}" width="12" height="12" rx="2" fill="${t.accent}" stroke="${t.text}" stroke-width="1.2" class="${a.cls('fade', 2.4)}"/>`;
  b += txt(gx + 220, ly, S.longest, { size: 12, fill: t.muted, cls: a.cls('fade', 2.4) });
  // side numbers
  const sx = gx + 53 * (sq + gap) + 28;
  const range = (s) => (s.len ? `${fmtDate(s.start)} - ${fmtDate(s.end)}` : S.none);
  const rowsSide = [
    [fmt(data.totalContributions), S.total, S.last12],
    [`${st.current.len}d`, S.current, range(st.current)],
    [`${st.longest.len}d`, S.longest, range(st.longest)],
  ];
  rowsSide.forEach(([v, l, d], i) => {
    const y = gy + 14 + i * 60; const s = 1.2 + i * 0.3;
    b += txt(sx, y, v, { size: 24, fill: i === 2 ? t.accent : t.text, weight: 700, cls: a.cls('rise', s) });
    b += txt(sx, y + 19, l, { size: 12, fill: t.muted, cls: a.cls('fade', s + 0.1) });
    b += txt(sx, y + 35, d, { size: 11, fill: t.muted, opacity: '.75', cls: a.cls('fade', s + 0.15) });
  });
  return svgCard({ w: W, h: H, t, a, body: b, label: `Contributions${data.sample ? ' (sample data)' : ''}: ${data.totalContributions} in the last year, current streak ${st.current.len} days, longest streak ${st.longest.len} days.` });
}

async function projectsHeading(t) {
  const W = 1280; const H = 76; const a = new Anim(10);
  const b = titleBar(t, a, '~/projects', S.repos(config.projects.length), W);
  return svgCard({ w: W, h: H, t, a, body: b, label: 'Projects' });
}

async function project(t, p, i) {
  const W = 630; const H = 220; const a = new Anim(10);
  let b = '';
  const lang = langColor(p.language, t);
  for (let k = 0; k < 12; k++) b += `<rect x="${40 + k * 16}" y="34" width="12" height="12" rx="2.5" fill="${k < 4 ? t.levels[4 - Math.floor(k / 2)] : t.levels[1]}" class="${a.cls('pop', 0.2 + k * 0.05, 0.3)}"/>`;
  const nameSize = Math.min(22, Math.floor((W - 80) / (p.name.length * CW)));
  b += txt(40, 84, p.name, { size: nameSize, fill: t.text, weight: 700, cls: a.cls('rise', 0.6, 0.4) });
  wrap(p.description, Math.floor((W - 80) / (15 * CW))).slice(0, 3).forEach((line, li) => {
    b += txt(40, 116 + li * 22, line, { size: 15, fill: t.muted, cls: a.cls('fade', 0.8 + li * 0.1) });
  });
  const by = 186;
  b += `<rect x="40" y="${by - 11}" width="12" height="12" rx="3" fill="${lang}" class="${a.cls('pop', 1.1)}"/>`;
  b += txt(60, by, p.language, { size: 14, fill: t.text, cls: a.cls('fade', 1.15) });
  let tx = 60 + (p.language.length + 2) * 14 * CW;
  p.tags.forEach((tag, ti) => {
    const tw = tag.length * 13 * CW + 18;
    b += `<g class="${a.cls('pop', 1.25 + ti * 0.1, 0.3)}"><rect x="${tx}" y="${by - 16}" width="${tw}" height="22" rx="11" fill="${t.surface}" stroke="${t.border}"/>${txt(tx + tw / 2, by, tag, { size: 13, fill: t.muted, anchor: 'middle' })}</g>`;
    tx += tw + 8;
  });
  b += `<path d="M${W - 56} 50 L${W - 42} 36 M${W - 53} 36 H${W - 42} V47" stroke="${t.muted}" stroke-width="2" fill="none" stroke-linecap="round" class="${a.cls('fade', 0.6)}"/>`;
  return svgCard({ w: W, h: H, t, a, body: b, label: `${p.name}: ${p.description}` });
}

// share of the README row per link button: pairs line up with the 49% project cards
const linkPct = () => (config.links.length === 2 ? 49 : config.links.length === 1 ? 100 : Math.floor(96 / config.links.length));

async function linkButton(t, l, i) {
  // width matches its share of the README row, so text keeps the same scale as the full-width cards
  const W = Math.round((1280 * linkPct()) / 100); const H = 84; const a = new Anim(10);
  let b = `<g class="${a.cls('pop', 0.3 + i * 0.15)}">${icon(l.icon, 32, 24, 36, t.text)}</g>`;
  b += txt(86, 50, l.label, { size: 20, fill: t.text, weight: 700, cls: a.cls('rise', 0.45 + i * 0.15) });
  for (let k = 0; k < 4; k++) b += `<rect x="${W - 36 - k * 14}" y="36" width="10" height="10" rx="2" fill="${t.levels[4 - k]}" class="${a.cls('pop', 0.6 + i * 0.15 + (3 - k) * 0.08, 0.3)}"/>`;
  return svgCard({ w: W, h: H, t, a, body: b, label: `${l.label}: ${l.url}` });
}

async function footer(t) {
  // optional engineering principle as a code comment above the push
  const pr = config.principle ? 1 : 0; const dy = pr * 40;
  const W = 1280; const H = 160 + dy; const a = new Anim(10);
  let b = '';
  if (pr) b += txt(40, 50, `// ${config.principle}`, { size: 16, fill: t.muted, cls: a.cls('rise', 0.15, 0.4) });
  const cmd = '$ git push origin main';
  [...cmd].forEach((ch, i) => { if (ch !== ' ') b += txt(40 + i * 18 * CW, 50 + dy, ch, { size: 18, fill: i < 2 ? t.accent : t.text, cls: a.cls('fade', 0.6 + i * 0.05, 0.1) }); });
  const py = 82 + dy;
  b += txt(40, py + 12, 'Writing objects:', { size: 15, fill: t.muted, cls: a.cls('fade', 1.8) });
  const bx = 40 + 18 * 15 * CW;
  for (let k = 0; k < 40; k++) b += `<rect x="${bx + k * 16}" y="${py}" width="12" height="12" rx="2.5" fill="${t.levels[Math.min(4, 1 + Math.floor(k / 10))]}" class="${a.cls('pop', 1.9 + k * 0.05, 0.25)}"/>`;
  b += txt(bx + 40 * 16 + 12, py + 12, '100%', { size: 15, fill: t.text, weight: 700, cls: a.cls('fade', 4.0) });
  b += txt(40, 128 + dy, 'Everything up-to-date', { size: 18, fill: t.accent, weight: 700, cls: a.cls('rise', 4.3, 0.4) });
  return svgCard({ w: W, h: H, t, a, body: b, label: `${config.principle ? config.principle + '. ' : ''}git push origin main: Everything up-to-date` });
}

// language switch button: small pill, current language highlighted
async function langButton(t, label, active) {
  const W = 132; const H = 44; const a = new Anim(10);
  let b = '';
  const sq = active ? [t.levels[2], t.levels[3], t.accent] : [t.levels[0], t.levels[1], t.levels[1]];
  sq.forEach((c, i) => { b += `<rect x="${18 + i * 12}" y="17" width="9" height="9" rx="2" fill="${c}"/>`; });
  b += txt(62, 28, label, { size: 15, fill: active ? t.text : t.muted, weight: active ? 700 : undefined });
  const svg = await svgCard({ w: W, h: H, t, a, body: b, label });
  // stronger border on the active language
  return active ? svg.replace(`stroke="${t.border}"/>`, `stroke="${t.accent}" stroke-width="1.5"/>`) : svg;
}

// ---------- write ----------
const outDir = path.join(dir, 'cards');
await mkdir(outDir, { recursive: true });

const LANGS = [
  { code: 'en', label: 'EN', file: 'README.md', suffix: '', url: `https://github.com/${baseConfig.username}` },
  { code: 'pt-BR', label: 'PT-BR', file: 'README.pt-BR.md', suffix: '-pt', url: `https://github.com/${baseConfig.username}/${baseConfig.username}/blob/main/README.pt-BR.md` },
].filter((l) => l.code === 'en' || baseConfig.i18n?.[l.code]);

for (const l of LANGS) for (const active of [true, false]) {
  for (const mode of ['light', 'dark']) {
    await writeFile(path.join(outDir, `lang-${l.code.toLowerCase()}-${active ? 'on' : 'off'}-${mode}.svg`), await langButton(THEMES[mode], l.label, active));
  }
}

const pic = (c) => {
  const img = `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${c.base}-dark.svg"><img src="profile/cards/${c.base}-light.svg" width="${c.width}" alt="${esc(c.alt)}"></picture>`;
  return c.href ? `<a href="${c.href}">${img}</a>` : img;
};

let total = 0;
for (const lang of LANGS) {
  config = configFor(lang.code);
  S = STRINGS[lang.code];
  const cards = [];
  const emit = async (base, fn, meta) => {
    const name = `${base}${lang.suffix}`;
    for (const mode of ['light', 'dark']) await writeFile(path.join(outDir, `${name}-${mode}.svg`), await fn(THEMES[mode], mode));
    cards.push({ base: name, ...meta });
  };
  await emit('header', header, { width: '100%', alt: `${config.fullName}, ${config.role}` });
  await emit('about', about, { width: '100%', alt: S.alt.about });
  await emit('stack', stack, { width: '100%', alt: `Stack: ${config.stack.map((s) => s.name).join(', ')}` });
  await emit('stats', stats, { width: '49%', alt: S.alt.stats, row: 'a' });
  await emit('languages', languages, { width: '49%', alt: S.alt.langs, row: 'a' });
  await emit('streak', streak, { width: '100%', alt: S.alt.streak });
  await emit('projects', projectsHeading, { width: '100%', alt: S.alt.projects });
  for (const [i, p] of config.projects.entries()) {
    await emit(`project-${i + 1}`, (t) => project(t, p, i), { width: '49%', alt: `${p.name}: ${p.description}`, href: p.url, row: `p${Math.floor(i / 2)}` });
  }
  const linkWidth = `${linkPct()}%`;
  for (const [i, l] of config.links.entries()) {
    await emit(`link-${i + 1}`, (t) => linkButton(t, l, i), { width: linkWidth, alt: l.label, href: l.url, row: 'links' });
  }
  await emit('footer', footer, { width: '100%', alt: S.alt.footer });
  total += cards.length;

  const blocks = [];
  if (LANGS.length > 1) {
    const sw = LANGS.map((o) => pic({ base: `lang-${o.code.toLowerCase()}-${o.code === lang.code ? 'on' : 'off'}`, width: '110', alt: `${S.alt.switch}: ${o.label}`, href: o.url })).join('\n');
    blocks.push(`<p align="right">\n${sw}\n</p>`);
  }
  for (let i = 0; i < cards.length; i++) {
    const c = cards[i];
    if (c.row) {
      const group = [c];
      while (cards[i + 1]?.row === c.row) group.push(cards[++i]);
      blocks.push(`<p align="center">\n${group.map(pic).join('\n')}\n</p>`);
    } else blocks.push(`<p align="center">\n${pic(c)}\n</p>`);
  }
  let textProfile = '';
  if (config.textProfile && (await exists(path.join(root, config.textProfile)))) {
    textProfile = `\n<details>\n<summary><b>${esc(S.details)}</b></summary>\n\n${(await readFile(path.join(root, config.textProfile), 'utf8')).trim()}\n\n</details>\n`;
  }
  const readme = `<!-- Generated by profile/render.mjs. Edit profile/config.json, not this file. -->
# ${config.fullName}

${blocks.join('\n\n')}
${textProfile}`;
  await writeFile(path.join(root, lang.file), readme);
}
console.log(`render: ${total} cards x2 themes in ${LANGS.length} languages${data.sample ? ' (sample data)' : ''}, ${LANGS.map((l) => l.file).join(' + ')} written.`);
