// Extrae hasta 4 colores dominantes de la portada y aplica fundido cruzado en las capas .ambient-layer.

const DEFAULT = [
  [120, 130, 160],
  [80, 90, 120],
  [64, 74, 102],
  [96, 106, 138],
];
const ROOT_VARS = ["--ambient-a", "--ambient-b", "--ambient-c", "--ambient-d"];
const LAYER_VARS = ["--a", "--b", "--c", "--d"];

let currentPalette = DEFAULT;
let currentSig = sigOf(DEFAULT);
let activeSlot = 0;
let fadeTimer = 0;

function sigOf(palette) {
  return palette.map((c) => c.join(",")).join("|");
}

function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  let h = 0, s = 0, l = (mx + mn) / 2;
  const d = mx - mn;
  if (d) {
    s = d / (1 - Math.abs(2 * l - 1));
    h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, s, l];
}

function hslToRgb([h, s, l]) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r1, g1, b1] =
    h < 60 ? [c, x, 0] :
    h < 120 ? [x, c, 0] :
    h < 180 ? [0, c, x] :
    h < 240 ? [0, x, c] :
    h < 300 ? [x, 0, c] : [c, 0, x];
  return [r1, g1, b1].map((v) => Math.round((v + m) * 255));
}

function shiftTone(rgb, hueShift, lightShift) {
  const [h, s, l] = rgbToHsl(rgb);
  const nextH = s > 0.15 ? (h + hueShift + 360) % 360 : h;
  const nextL = Math.min(0.62, Math.max(0.08, l + lightShift));
  return hslToRgb([nextH, s, nextL]);
}

function quantize(data) {
  const buckets = new Map();
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
    if (a < 200) continue;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    const sat = mx === 0 ? 0 : (mx - mn) / mx;
    const light = (mx + mn) / 510;
    if (light > 0.96) continue; // ignora fondos blancos puros; conserva tonos oscuros
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const satBoost = sat > 0.14 ? sat * 1.15 : 0;
    const lWeight = light < 0.08 || light > 0.88 ? 0.55 : 1.0;
    const w = (0.45 + satBoost) * lWeight;
    const e = buckets.get(key) ?? { r: 0, g: 0, b: 0, w: 0 };
    e.r += r * w; e.g += g * w; e.b += b * w; e.w += w;
    buckets.set(key, e);
  }
  return [...buckets.values()]
    .map((e) => ({ rgb: [e.r / e.w, e.g / e.w, e.b / e.w].map(Math.round), w: e.w }))
    .sort((a, b) => b.w - a.w);
}

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

function pickFour(list) {
  const picked = [list[0].rgb];
  for (const minDist of [78, 46, 24]) {
    for (const item of list) {
      if (picked.length === 4) return picked;
      if (picked.every((c) => dist(c, item.rgb) > minDist)) {
        picked.push(item.rgb);
      }
    }
  }
  // Si la portada es monocromática o de muy pocos tonos, completa con variaciones sutiles.
  const fallbacks = [
    [18, -0.06],
    [-18, 0.08],
    [32, -0.03],
  ];
  let idx = 0;
  while (picked.length < 4) {
    const [dh, dl] = fallbacks[idx++ % fallbacks.length];
    picked.push(shiftTone(picked[0], dh, dl));
  }
  return picked;
}

export function paletteFromImage(img) {
  const c = document.createElement("canvas");
  c.width = c.height = 32;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, 32, 32);
  const list = quantize(ctx.getImageData(0, 0, 32, 32).data);
  if (!list.length) return null;
  return pickFour(list);
}

/** Realza ligeramente la paleta evitando tonos neón o fondos planos. */
function boost(rgb) {
  let [h, s, l] = rgbToHsl(rgb);
  if (s > 0.15) s = Math.min(0.76, s * 1.15 + 0.04);
  l = Math.min(0.52, Math.max(l, 0.14));
  return hslToRgb([h, s, l]);
}

export const vivid = (palette) => palette.map(boost);

function setVars(style, names, palette) {
  names.forEach((name, i) => {
    const rgb = palette[i] ?? palette[palette.length - 1];
    style.setProperty(name, rgb.map(Math.round).join(" "));
  });
}

function parseFadeMs() {
  const raw = getComputedStyle(document.documentElement).getPropertyValue("--ambient-fade").trim();
  if (!raw) return 1100;
  const n = parseFloat(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return raw.endsWith("ms") ? n : n * 1000;
}

function crossfadeAmbient(target, { clearRoot = false } = {}) {
  const colors = target.map((c) => c.map(Math.round));
  const sig = sigOf(colors);
  const root = document.documentElement.style;

  if (sig === currentSig && !clearRoot) return;

  const hosts = [...document.querySelectorAll(".ambient, .np-ambient")];
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches || parseFadeMs() === 0;

  if (!hosts.length) {
    if (clearRoot) ROOT_VARS.forEach((v) => root.removeProperty(v));
    else setVars(root, ROOT_VARS, colors);
    currentPalette = colors;
    currentSig = sig;
    return;
  }

  clearTimeout(fadeTimer);
  const nextSlot = activeSlot === 0 ? 1 : 0;
  const pairs = [];

  for (const host of hosts) {
    const layers = host.querySelectorAll(".ambient-layer");
    if (layers.length < 2) continue;
    const prev = layers[activeSlot];
    const next = layers[nextSlot];

    // Congela la capa saliente en su color actual antes de actualizar :root.
    setVars(prev.style, LAYER_VARS, currentPalette);
    layers.forEach((el) => el.classList.remove("is-back"));
    prev.classList.remove("is-active");
    prev.classList.add("is-back");

    // Reinicia la capa entrante en opacity: 0 sin arrastrar transiciones previas al saltar canciones rápido.
    next.style.transition = "none";
    next.classList.remove("is-active", "is-back");
    setVars(next.style, LAYER_VARS, colors);
    pairs.push([prev, next]);
  }

  // Actualiza variables globales una sola vez por canción (--accent, .hero).
  if (clearRoot) ROOT_VARS.forEach((v) => root.removeProperty(v));
  else setVars(root, ROOT_VARS, colors);

  currentPalette = colors;
  currentSig = sig;
  activeSlot = nextSlot;

  if (reduced) {
    for (const [prev, next] of pairs) {
      prev.classList.remove("is-back");
      next.classList.add("is-active");
      next.style.transition = "";
    }
    return;
  }

  // Flush por host porque cada contenedor usa contain: strict.
  for (const [, next] of pairs) void next.offsetWidth;
  for (const [, next] of pairs) {
    next.style.transition = "";
    void next.offsetWidth;
  }
  for (const [, next] of pairs) next.classList.add("is-active");

  fadeTimer = setTimeout(() => {
    for (const [prev] of pairs) prev.classList.remove("is-back");
  }, parseFadeMs() + 60);
}

/** Vuelve suavemente a la paleta predeterminada de tokens.css. */
export function resetAmbient() {
  crossfadeAmbient(DEFAULT, { clearRoot: true });
}

export function applyAmbient(palette) {
  if (!palette?.length) return;
  crossfadeAmbient(vivid(palette));
}
