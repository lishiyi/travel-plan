interface RgbColor {
  r: number;
  g: number;
  b: number;
}

interface HslColor {
  h: number;
  s: number;
  l: number;
}

export interface AccentPalette {
  accent: string;
  accentBtn: string;
  accentText: string;
  accentSoft: string;
}

const DEFAULT_ACCENT = '#C84B31';
const WHITE: RgbColor = { r: 255, g: 255, b: 255 };
const LIGHT_CANVAS: RgbColor = { r: 247, g: 246, b: 242 }; // #F7F6F2
const DARK_CARD: RgbColor = { r: 22, g: 26, b: 34 };       // #161A22
const DARK_CANVAS: RgbColor = { r: 13, g: 16, b: 21 };     // #0D1015

export function parseHexColor(input?: string): RgbColor {
  const raw = (input || '').trim().replace(/^#/, '');
  let normalized = raw;
  if (/^[0-9a-fA-F]{3}$/.test(raw)) {
    normalized = raw
      .split('')
      .map((ch) => ch + ch)
      .join('');
  }
  if (!/^[0-9a-fA-F]{6}$/.test(normalized)) {
    return parseHexColor(DEFAULT_ACCENT);
  }
  return {
    r: parseInt(normalized.slice(0, 2), 16),
    g: parseInt(normalized.slice(2, 4), 16),
    b: parseInt(normalized.slice(4, 6), 16),
  };
}

export function rgbToHex({ r, g, b }: RgbColor): string {
  const toByte = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`.toUpperCase();
}

export function relativeLuminance({ r, g, b }: RgbColor): number {
  const toLinear = (channel: number) => {
    const s = channel / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

export function contrastRatio(a: RgbColor, b: RgbColor): number {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function rgbToHsl({ r, g, b }: RgbColor): HslColor {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;

  if (max === min) {
    return { h: 0, s: 0, l };
  }

  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  switch (max) {
    case rn:
      h = (gn - bn) / d + (gn < bn ? 6 : 0);
      break;
    case gn:
      h = (bn - rn) / d + 2;
      break;
    default:
      h = (rn - gn) / d + 4;
      break;
  }
  return { h: (h / 6) * 360, s, l };
}

function hslToRgb({ h, s, l }: HslColor): RgbColor {
  if (s === 0) {
    const v = Math.round(l * 255);
    return { r: v, g: v, b: v };
  }
  const hue2rgb = (p: number, q: number, t: number) => {
    let tn = t;
    if (tn < 0) tn += 1;
    if (tn > 1) tn -= 1;
    if (tn < 1 / 6) return p + (q - p) * 6 * tn;
    if (tn < 1 / 2) return q;
    if (tn < 2 / 3) return p + (q - p) * (2 / 3 - tn) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hk = (((h % 360) + 360) % 360) / 360;
  return {
    r: Math.round(hue2rgb(p, q, hk + 1 / 3) * 255),
    g: Math.round(hue2rgb(p, q, hk) * 255),
    b: Math.round(hue2rgb(p, q, hk - 1 / 3) * 255),
  };
}

function minContrastAgainst(fg: RgbColor, backgrounds: RgbColor[]): number {
  let min = Infinity;
  for (const bg of backgrounds) {
    const ratio = contrastRatio(fg, bg);
    if (ratio < min) min = ratio;
  }
  return min;
}

function adjustLightnessForContrast(
  base: RgbColor,
  backgrounds: RgbColor[],
  direction: 'darken' | 'lighten',
  minContrast = 4.5
): RgbColor {
  if (minContrastAgainst(base, backgrounds) >= minContrast) {
    return base;
  }

  const { h, s, l } = rgbToHsl(base);
  let lo = direction === 'darken' ? 0 : l;
  let hi = direction === 'darken' ? l : 1;
  let best: RgbColor = direction === 'darken' ? { r: 0, g: 0, b: 0 } : { r: 255, g: 255, b: 255 };

  for (let i = 0; i < 24; i += 1) {
    const mid = (lo + hi) / 2;
    const candidate = hslToRgb({ h, s, l: mid });
    const passes = minContrastAgainst(candidate, backgrounds) >= minContrast;
    if (passes) {
      best = candidate;
      if (direction === 'darken') {
        lo = mid;
      } else {
        hi = mid;
      }
    } else if (direction === 'darken') {
      hi = mid;
    } else {
      lo = mid;
    }
  }

  return best;
}

/**
 * Derive WCAG 2.1 AA (>= 4.5:1) adaptive CSS accent tokens from a trip's accentColor.
 */
export function deriveAccentPalette(accentColor: string | undefined, isDark: boolean): AccentPalette {
  const baseRgb = parseHexColor(accentColor);
  const accent = rgbToHex(baseRgb);
  const accentBtnRgb = adjustLightnessForContrast(baseRgb, [WHITE], 'darken', 4.5);
  const accentTextRgb = isDark
    ? adjustLightnessForContrast(baseRgb, [DARK_CARD, DARK_CANVAS], 'lighten', 4.5)
    : adjustLightnessForContrast(baseRgb, [WHITE, LIGHT_CANVAS], 'darken', 4.5);
  const alpha = isDark ? 0.18 : 0.12;

  return {
    accent,
    accentBtn: rgbToHex(accentBtnRgb),
    accentText: rgbToHex(accentTextRgb),
    accentSoft: `rgba(${baseRgb.r}, ${baseRgb.g}, ${baseRgb.b}, ${alpha})`,
  };
}
