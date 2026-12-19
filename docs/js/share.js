// Shareable picture cards (1080 × 1350), drawn on a canvas and shared as PNG files.
import { sheet, toast, esc, icon, hue, initials } from './ui.js';

const W = 1080, H = 1350;
const RED = '#e0283c', INK = '#16131a', MUTED = '#5c5660', PAPER = '#f4f3f1';
const DISPLAY = '"Big Shoulders Display", "Arial Narrow", Impact, sans-serif';
const BODY = 'Manrope, system-ui, -apple-system, sans-serif';

async function fontsReady() {
  try { await Promise.all([document.fonts.load(`800 120px ${DISPLAY}`), document.fonts.load(`700 40px ${BODY}`), document.fonts.load(`500 40px ${BODY}`)]); } catch { /* fallback fonts */ }
}

/** Loads a poster for drawing. TMDB images allow this; anything else falls back to a placeholder. */
function loadImage(src) {
  return new Promise((resolve) => {
    if (!src || !/^https:\/\//.test(src)) return resolve(null);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';
    const t = setTimeout(() => resolve(null), 8000);
    img.onload = () => { clearTimeout(t); resolve(img); };
    img.onerror = () => { clearTimeout(t); resolve(null); };
    img.src = src.replace('/w500/', '/w342/');
  });
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

async function drawPoster(ctx, t, x, y, w) {
  const h = Math.round(w * 1.5);
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,.28)'; ctx.shadowBlur = 30; ctx.shadowOffsetY = 12;
  roundRect(ctx, x, y, w, h, Math.round(w * 0.07)); ctx.fillStyle = '#ddd'; ctx.fill();
  ctx.restore();
  ctx.save();
  roundRect(ctx, x, y, w, h, Math.round(w * 0.07)); ctx.clip();
  const img = await loadImage(t?.poster_url || t?.poster);
  if (img) ctx.drawImage(img, x, y, w, h);
  else {
    const g = ctx.createLinearGradient(x, y, x + w, y + h);
    const hh = hue(t?.name);
    g.addColorStop(0, `hsl(${hh} 35% 30%)`); g.addColorStop(1, `hsl(${hh + 40} 30% 14%)`);
    ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
    ctx.fillStyle = 'rgba(255,255,255,.9)'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = `800 ${Math.round(w * 0.32)}px ${DISPLAY}`; ctx.fillText(initials(t?.name), x + w / 2, y + h / 2);
  }
  ctx.restore();
  return h;
}

function fitText(ctx, text, maxW, size, weight = 800, family = DISPLAY, min = 28) {
  let s = size;
  do { ctx.font = `${weight} ${s}px ${family}`; if (ctx.measureText(text).width <= maxW) break; s -= 4; } while (s > min);
  return s;
}
function wrap(ctx, text, maxW) {
  const words = String(text).split(/\s+/), lines = [];
  let line = '';
  for (const w of words) { const t = line ? line + ' ' + w : w; if (ctx.measureText(t).width > maxW && line) { lines.push(line); line = w; } else line = t; }
  if (line) lines.push(line);
  return lines;
}

function frame(ctx, { kicker, theme = 'red' }) {
  if (theme === 'red') {
    const g = ctx.createRadialGradient(W / 2, -100, 50, W / 2, 200, 1300);
    g.addColorStop(0, '#ff5a6c'); g.addColorStop(0.45, RED); g.addColorStop(1, '#7c0d1c');
    ctx.fillStyle = g;
  } else ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, W, H);
  const fg = theme === 'red' ? '#fff' : INK;
  ctx.fillStyle = fg; ctx.globalAlpha = theme === 'red' ? 0.9 : 1;
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.font = `700 34px ${BODY}`; ctx.fillText(kicker, 72, 112);
  ctx.globalAlpha = 1;
  // footer
  ctx.font = `800 40px ${DISPLAY}`; ctx.fillStyle = fg; ctx.globalAlpha = 0.85;
  ctx.fillText('VIEWING JOURNAL', 72, H - 64);
  ctx.globalAlpha = 1;
  return fg;
}

function statGrid(ctx, stats, y, fg, cols = 3) {
  const gap = 24, w = (W - 144 - gap * (cols - 1)) / cols, h = 170;
  stats.forEach((s, i) => {
    const x = 72 + (i % cols) * (w + gap), yy = y + Math.floor(i / cols) * (h + gap);
    roundRect(ctx, x, yy, w, h, 26);
    ctx.fillStyle = fg === '#fff' ? 'rgba(255,255,255,.14)' : '#fff'; ctx.fill();
    ctx.fillStyle = fg; ctx.textAlign = 'left';
    fitText(ctx, s.v, w - 48, 84); ctx.fillText(s.v, x + 26, yy + 96);
    ctx.font = `600 28px ${BODY}`; ctx.globalAlpha = 0.85; ctx.fillText(s.k, x + 26, yy + 140); ctx.globalAlpha = 1;
  });
  return y + Math.ceil(stats.length / cols) * (h + gap);
}

// ---------------------------------------------------------------- card designs
const designs = {
  /** {year|label, kicker, hours, stats:[{k,v}], posters:[title], lines:[text]} */
  async recap(ctx, d) {
    const fg = frame(ctx, { kicker: d.kicker });
    ctx.fillStyle = fg; ctx.textAlign = 'left';
    const size = fitText(ctx, d.label, W - 144, d.label.length > 6 ? 170 : 300);
    const base = 150 + size * 0.74;
    ctx.fillText(d.label, 66, base);
    ctx.font = `600 44px ${BODY}`; ctx.fillText(d.sub, 72, base + 72);
    let y = base + 118;
    y = statGrid(ctx, d.stats, y, fg);
    const ps = d.posters.slice(0, 4);
    if (ps.length) {
      const pw = 222, gap = (W - 144 - pw * 4) / 3;
      for (let i = 0; i < ps.length; i++) await drawPoster(ctx, ps[i], 72 + i * (pw + gap), y + 6, pw);
      y += 6 + pw * 1.5 + 64;
    }
    ctx.fillStyle = fg; ctx.font = `700 36px ${BODY}`;
    for (const l of d.lines.slice(0, 3)) { if (y > H - 120) break; ctx.fillText(l, 72, y); y += 52; }
  },
  /** {title, rating, mood, date, ep} */
  async watch(ctx, d) {
    const fg = frame(ctx, { kicker: d.kicker || 'Just watched', theme: 'paper' });
    const pw = 520;
    await drawPoster(ctx, d.title, (W - pw) / 2, 170, pw);
    let y = 170 + pw * 1.5 + 90;
    ctx.fillStyle = fg; ctx.textAlign = 'center';
    const s = fitText(ctx, d.title.name, W - 144, 96);
    ctx.fillText(d.title.name, W / 2, y); y += 20;
    ctx.font = `600 34px ${BODY}`; ctx.fillStyle = MUTED;
    if (d.sub) { ctx.fillText(d.sub, W / 2, y + 36); y += 50; }
    y += 30;
    const chips = [];
    if (d.rating) chips.push({ t: `${d.rating}/10`, dark: true });
    if (d.mood) chips.push({ t: `${d.mood.e} ${d.mood.label}` });
    if (d.date) chips.push({ t: d.date });
    ctx.font = `800 44px ${BODY}`;
    const widths = chips.map((c) => ctx.measureText(c.t).width + 64);
    let x = (W - widths.reduce((a, b) => a + b, 0) - (chips.length - 1) * 18) / 2;
    chips.forEach((c, i) => {
      roundRect(ctx, x, y, widths[i], 86, 43); ctx.fillStyle = c.dark ? INK : '#fff'; ctx.fill();
      ctx.fillStyle = c.dark ? '#fff' : INK; ctx.textAlign = 'center'; ctx.fillText(c.t, x + widths[i] / 2, y + 58);
      x += widths[i] + 18;
    });
    void s;
  },
  /** {icon, name, text, on} */
  async badge(ctx, d) {
    const fg = frame(ctx, { kicker: 'Badge unlocked' });
    ctx.textAlign = 'center'; ctx.fillStyle = fg;
    ctx.beginPath(); ctx.arc(W / 2, 470, 230, 0, Math.PI * 2); ctx.fillStyle = 'rgba(255,255,255,.16)'; ctx.fill();
    ctx.font = `260px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`; ctx.textBaseline = 'middle';
    ctx.fillText(d.icon, W / 2, 485);
    ctx.textBaseline = 'alphabetic'; ctx.fillStyle = fg;
    fitText(ctx, d.name.toUpperCase(), W - 144, 130); ctx.fillText(d.name.toUpperCase(), W / 2, 860);
    ctx.font = `600 46px ${BODY}`;
    wrap(ctx, d.text, W - 200).slice(0, 3).forEach((l, i) => ctx.fillText(l, W / 2, 950 + i * 62));
    if (d.on) { ctx.font = `600 34px ${BODY}`; ctx.globalAlpha = 0.85; ctx.fillText(d.on, W / 2, 1150); ctx.globalAlpha = 1; }
  },
  /** {summary, stats, posters} */
  async taste(ctx, d) {
    const fg = frame(ctx, { kicker: 'My taste in film & TV', theme: 'paper' });
    ctx.fillStyle = fg; ctx.textAlign = 'left';
    ctx.font = `800 76px ${DISPLAY}`;
    const lines = wrap(ctx, d.summary, W - 144).slice(0, 5);
    lines.forEach((l, i) => ctx.fillText(l, 72, 220 + i * 80));
    let y = 220 + lines.length * 80 + 20;
    y = statGrid(ctx, d.stats, y, fg);
    const ps = d.posters.slice(0, 4);
    const pw = 210, gap = (W - 144 - pw * 4) / 3;
    for (let i = 0; i < ps.length; i++) await drawPoster(ctx, ps[i], 72 + i * (pw + gap), y + 10, pw);
  },
  /** {world, counts:{code:minutes}, top:[{name, v}], countries} */
  async map(ctx, d) {
    const fg = frame(ctx, { kicker: 'Where my watching comes from', theme: 'paper' });
    ctx.fillStyle = fg; ctx.textAlign = 'left';
    ctx.font = `800 150px ${DISPLAY}`; ctx.fillText(`${d.countries}`, 66, 300);
    const nw = ctx.measureText(`${d.countries}`).width;
    ctx.font = `800 64px ${DISPLAY}`; ctx.fillText('COUNTRIES', 66 + nw + 20, 296);
    const scale = (W - 100) / d.world.w;
    ctx.save(); ctx.translate(50, 360); ctx.scale(scale, scale);
    ctx.fillStyle = '#fff'; ctx.fill(new Path2D(d.world.sphere));
    const max = Math.max(1, ...Object.values(d.counts));
    for (const [k, p] of Object.entries(d.world.paths)) {
      const v = d.counts[k] || 0;
      ctx.fillStyle = v ? mapColour(v / max) : '#e2ded9';
      ctx.fill(new Path2D(p));
    }
    ctx.restore();
    let y = 360 + d.world.h * scale + 62;
    ctx.fillStyle = fg;
    for (const [i, t] of d.top.slice(0, 5).entries()) {
      if (y > H - 120) break;
      ctx.font = `800 48px ${DISPLAY}`; ctx.fillText(`${i + 1}. ${t.name.toUpperCase()}`, 72, y);
      ctx.font = `600 32px ${BODY}`; ctx.fillStyle = MUTED; ctx.textAlign = 'right'; ctx.fillText(t.v, W - 72, y); ctx.textAlign = 'left'; ctx.fillStyle = fg;
      y += 60;
    }
  },
};

/** Sequential red scale (light → strong) on a log-ish curve so small counts still show. */
export function mapColour(f) {
  const t = Math.pow(Math.max(0, Math.min(1, f)), 0.35);
  const l = 90 - t * 50, s = 70 + t * 10;
  return `hsl(353 ${s}% ${l}%)`;
}

/** Draws a card and opens a sheet to preview, share or save it. */
export async function shareCard(kind, data, filename = 'viewing-journal') {
  const s = sheet('<div class="loading">Making your card…</div>');
  try {
    await fontsReady();
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');
    await designs[kind](ctx, data);
    const blob = await new Promise((res, rej) => { try { canvas.toBlob((b) => (b ? res(b) : rej(new Error('Could not make the image'))), 'image/png'); } catch (e) { rej(e); } });
    const url = URL.createObjectURL(blob);
    const file = new File([blob], `${filename}.png`, { type: 'image/png' });
    const canShare = !!(navigator.canShare && navigator.canShare({ files: [file] }));
    s.set(`<div class="sheet-head"><h2>Share card</h2><button class="btn icon ghost" data-close type="button" aria-label="Close">${icon('close')}</button></div>
      <img class="share-preview" src="${esc(url)}" alt="Preview of your card">
      <div class="row" style="margin-top:14px">
        ${canShare ? '<button class="btn primary" data-share type="button" style="flex:1;justify-content:center">Share…</button>' : ''}
        <a class="btn ${canShare ? '' : 'primary'}" href="${esc(url)}" download="${esc(filename)}.png" style="${canShare ? '' : 'flex:1;justify-content:center'}">${icon('down')} Save image</a>
      </div>
      <p class="tiny" style="margin:10px 0 0">Your notes are never included. On iPhone, “Share…” lets you post it to Instagram, WhatsApp or Messages, or save it to Photos.</p>`);
    s.el.querySelector('[data-share]')?.addEventListener('click', async () => {
      try { await navigator.share({ files: [file] }); } catch (e) { if (e.name !== 'AbortError') toast(e.message, { bad: true }); }
    });
  } catch (e) {
    s.close();
    toast(`Couldn’t make the card: ${e.message}`, { bad: true });
  }
}
