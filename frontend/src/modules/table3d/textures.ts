import { CanvasTexture, SRGBColorSpace, type Texture } from "three";
import { getAvatarColor, getInitials, type AvatarPalette } from "@/modules/avatarColor";
import { deckTone, type CardTone } from "@/modules/deckTone";

const FONT = '"Open Sans Variable", system-ui, sans-serif';
const EMOJI_FONT = '"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';

/** Canvas ink on a solid accent fill. */
const INK = "#0a0a0a";

/** How far the baize's noise strays from its colour, out of 255. */
const GRAIN = 5;

const HUES: AvatarPalette[] = ["emerald", "amber", "red", "violet", "blue", "pink"];

export type Palette = ReturnType<typeof readPalette>;

/**
 * A canvas can't resolve `var(--…)`, so the theme's accents are read off
 * the root once, as hex. They are the same in both appearances.
 */
export function readPalette() {
  const styles = getComputedStyle(document.documentElement);
  const read = (token: string) => styles.getPropertyValue(token).trim();
  const hues = Object.fromEntries(HUES.map((hue) => [hue, read(`--p-${hue}-400`)])) as Record<
    AvatarPalette,
    string
  >;
  const tones: Record<CardTone, string> = {
    green: read("--tone-green"),
    amber: read("--tone-amber"),
    red: read("--tone-red"),
    violet: read("--tone-violet"),
  };
  return { hues, tones, hueOf: (name: string) => hues[getAvatarColor(name)] };
}

function channels(hex: string) {
  const n = Number.parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}

function alpha(hex: string, a: number) {
  return `rgba(${channels(hex).join(",")},${a})`;
}

function mix(a: string, b: string, t: number) {
  const [from, to] = [channels(b), channels(a)];
  return `rgb(${from.map((c, i) => Math.round(to[i] * t + c * (1 - t))).join(",")})`;
}

function makeCanvas(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext("2d")!;
  g.textAlign = "center";
  g.textBaseline = "middle";
  return { canvas, g };
}

function roundRect(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
}

/**
 * Everything on the table that is drawn rather than modelled. Textures are
 * cached by what they show and owned here; `dispose` frees them all.
 */
export function createTextures(palette: Palette, anisotropy: number) {
  const cache = new Map<string, CanvasTexture>();

  // Names and room IDs are unbounded. Keep only the ones still on the table.
  function retainTable(active: ReadonlySet<Texture | null>) {
    for (const [key, texture] of cache) {
      if (!/^(avatar|label|felt):/.test(key) || active.has(texture)) continue;
      cache.delete(key);
      texture.dispose();
    }
  }

  function cached(key: string, draw: () => HTMLCanvasElement) {
    let texture = cache.get(key);
    if (!texture) {
      texture = new CanvasTexture(draw());
      texture.colorSpace = SRGBColorSpace;
      texture.anisotropy = anisotropy;
      cache.set(key, texture);
    }
    return texture;
  }

  const toneOf = (value: string, deck: readonly string[]) => palette.tones[deckTone(value, deck)];

  function cardFront(value: string, deck: readonly string[]) {
    const tone = toneOf(value, deck);
    return cached(`front:${tone}:${value}`, () => {
      const { canvas, g } = makeCanvas(256, 368);
      roundRect(g, 4, 4, 248, 360, 26);
      g.fillStyle = "#1c1c20";
      g.fill();
      const wash = g.createLinearGradient(0, 0, 0, 368);
      wash.addColorStop(0, alpha(tone, 0.24));
      wash.addColorStop(0.55, alpha(tone, 0.04));
      wash.addColorStop(1, alpha(tone, 0.14));
      g.fillStyle = wash;
      g.fill();
      g.lineWidth = 6;
      g.strokeStyle = tone;
      roundRect(g, 15, 15, 226, 338, 18);
      g.stroke();
      g.fillStyle = tone;
      const size = value.length >= 3 ? 84 : value.length === 2 ? 110 : 140;
      g.font = `800 ${size}px ${FONT}`;
      g.fillText(value, 128, 192);
      g.font = `800 30px ${FONT}`;
      g.fillText(value, 46, 50);
      g.translate(210, 318);
      g.rotate(Math.PI);
      g.fillText(value, 0, 0);
      return canvas;
    });
  }

  function cardBack() {
    return cached("back", () => {
      const { canvas, g } = makeCanvas(256, 368);
      const { emerald, amber } = palette.hues;
      roundRect(g, 4, 4, 248, 360, 26);
      g.fillStyle = "#141417";
      g.fill();
      g.save();
      roundRect(g, 16, 16, 224, 336, 16);
      g.clip();
      g.strokeStyle = alpha(emerald, 0.12);
      g.lineWidth = 10;
      for (let i = -400; i < 400; i += 28) {
        g.beginPath();
        g.moveTo(i, 0);
        g.lineTo(i + 368, 368);
        g.stroke();
      }
      g.restore();
      const brand = g.createLinearGradient(0, 0, 256, 368);
      brand.addColorStop(0, emerald);
      brand.addColorStop(1, amber);
      g.lineWidth = 5;
      g.strokeStyle = brand;
      roundRect(g, 16, 16, 224, 336, 16);
      g.stroke();
      roundRect(g, 80, 136, 96, 96, 22);
      g.fillStyle = brand;
      g.fill();
      g.fillStyle = INK;
      g.font = `800 40px ${FONT}`;
      g.fillText("SP", 128, 186);
      return canvas;
    });
  }

  function avatar(name: string, emoji?: string | null) {
    const face = emoji ?? getInitials(name);
    const hue = palette.hueOf(name);
    return cached(`avatar:${hue}:${emoji ? "emoji" : "initials"}:${face}`, () => {
      const { canvas, g } = makeCanvas(256, 256);
      g.beginPath();
      g.arc(128, 128, 126, 0, Math.PI * 2);
      if (emoji) {
        g.fillStyle = mix(hue, "#18181b", 0.2);
        g.fill();
        g.lineWidth = 6;
        g.strokeStyle = alpha(hue, 0.65);
        g.stroke();
        g.fillStyle = INK;
        g.font = `140px ${EMOJI_FONT}`;
        g.fillText(emoji, 128, 142);
      } else {
        g.fillStyle = hue;
        g.fill();
        g.fillStyle = INK;
        g.font = `800 92px ${MONO}`;
        g.fillText(face, 128, 136);
      }
      return canvas;
    });
  }

  function chip(value: string, tone: string) {
    return cached(`chip:${tone}:${value}`, () => {
      const { canvas, g } = makeCanvas(256, 256);
      g.fillStyle = tone;
      g.fillRect(0, 0, 256, 256);
      g.fillStyle = INK;
      g.fillRect(0, 224, 256, 4);
      g.fillRect(0, 252, 256, 4);
      g.fillStyle = "#fff8e8";
      // Each inlay runs on from its spot on the face: centred on the same
      // eighth of the turn, and as wide there as the spot is at the rim.
      const inlay = (Math.asin(15 / 128) / Math.PI) * 256;
      for (let i = 0; i <= 8; i++) g.fillRect(i * 32 - inlay / 2, 228, inlay, 24);
      g.save();
      g.scale(1, 7 / 8);
      g.translate(128, 128);
      for (let i = 0; i < 8; i++) {
        g.fillRect(-15, -128, 30, 25);
        g.rotate(Math.PI / 4);
      }
      g.beginPath();
      g.arc(0, 0, 92, 0, Math.PI * 2);
      g.strokeStyle = INK;
      g.lineWidth = 5;
      g.stroke();
      g.fillStyle = INK;
      g.font = `800 ${value.length === 1 ? 132 : 96}px ${FONT}`;
      g.fillText(value, 0, 4, 160);
      g.restore();
      return canvas;
    });
  }

  function label(name: string, crown: boolean) {
    const hue = palette.hueOf(name);
    return cached(`label:${crown}:${name}`, () => {
      const { canvas, g } = makeCanvas(512, 128);
      const crownWidth = crown ? 64 : 0;
      g.font = `700 46px ${FONT}`;
      let text = name;
      while (text.length > 1 && g.measureText(text).width > 436 - crownWidth) {
        text = `${text.replace(/…$/, "").slice(0, -1).trimEnd()}…`;
      }
      const width = g.measureText(text).width + crownWidth + 60;
      const x = (512 - width) / 2;
      roundRect(g, x, 22, width, 84, 42);
      g.fillStyle = "rgba(15,15,18,.85)";
      g.fill();
      g.lineWidth = 4;
      g.strokeStyle = alpha(hue, 0.7);
      g.stroke();
      g.fillStyle = "#fafafa";
      g.fillText(text, 256 + crownWidth / 2, 66);
      if (crown) {
        g.font = `40px ${EMOJI_FONT}`;
        g.fillText("👑", x + 44, 64);
      }
      return canvas;
    });
  }

  function emoji(value: string) {
    return cached(`emoji:${value}`, () => {
      const { canvas, g } = makeCanvas(128, 128);
      g.font = `100px ${EMOJI_FONT}`;
      g.fillText(value, 64, 72);
      return canvas;
    });
  }

  /** The place mat a card lands on; the viewer's own is solid and brighter. */
  function placeMat(hue: string, own: boolean) {
    const color = own ? palette.hues.emerald : hue;
    return cached(`mat:${color}:${own}`, () => {
      const { canvas, g } = makeCanvas(256, 330);
      roundRect(g, 10, 10, 236, 310, 26);
      g.fillStyle = alpha(color, own ? 0.16 : 0.07);
      g.fill();
      g.setLineDash(own ? [] : [16, 12]);
      g.lineWidth = own ? 6 : 4;
      g.strokeStyle = alpha(color, own ? 0.9 : 0.4);
      g.stroke();
      return canvas;
    });
  }

  /** Fine noise for the baize, one tile repeated across it. */
  let grain: HTMLCanvasElement | undefined;
  function grainTile() {
    if (grain) return grain;
    const { canvas, g } = makeCanvas(256, 256);
    const image = g.createImageData(256, 256);
    for (let i = 0; i < image.data.length; i += 4) {
      image.data.fill(Math.random() * 2 * GRAIN, i, i + 3);
      image.data[i + 3] = 255;
    }
    g.putImageData(image, 0, 0);
    return (grain = canvas);
  }

  /** @param ring where the dashed circle sits, as a share of the felt's radius */
  function felt(roomId: string, ring: number) {
    return cached(`felt:${roomId}`, () => {
      const { canvas, g } = makeCanvas(1024, 1024);
      const { emerald } = palette.hues;
      g.fillStyle = "#10262c";
      g.fillRect(0, 0, 1024, 1024);
      const light = g.createRadialGradient(512, 512, 0, 512, 512, 512);
      light.addColorStop(0, "rgba(44,170,153,.24)");
      light.addColorStop(0.65, "rgba(32,135,134,.08)");
      light.addColorStop(1, "rgba(0,0,0,.4)");
      g.fillStyle = light;
      g.fillRect(0, 0, 1024, 1024);
      // Blended on, since reading the pixels back stalls for the GPU: take the
      // grain's average off, then add between nothing and twice that.
      g.globalCompositeOperation = "difference";
      g.fillStyle = `rgb(${GRAIN},${GRAIN},${GRAIN})`;
      g.fillRect(0, 0, 1024, 1024);
      g.globalCompositeOperation = "lighter";
      g.fillStyle = g.createPattern(grainTile(), "repeat")!;
      g.fillRect(0, 0, 1024, 1024);
      g.globalCompositeOperation = "source-over";
      g.setLineDash([14, 18]);
      g.lineWidth = 3;
      g.strokeStyle = "rgba(161,161,170,.16)";
      g.beginPath();
      g.arc(512, 512, 512 * ring, 0, Math.PI * 2);
      g.stroke();
      g.fillStyle = "rgba(250,250,250,.07)";
      g.font = `800 96px ${FONT}`;
      g.fillText(roomId.toUpperCase(), 512, 500, 620);
      g.fillStyle = alpha(emerald, 0.28);
      g.font = `800 26px ${FONT}`;
      g.fillText("S C R U M   P O K E R", 512, 572);
      return canvas;
    });
  }

  /** The soft pool of light the table throws on the floor. */
  function floorGlow() {
    return cached("glow", () => {
      const { canvas, g } = makeCanvas(512, 512);
      const glow = g.createRadialGradient(256, 256, 0, 256, 256, 256);
      glow.addColorStop(0, alpha(palette.hues.emerald, 0.16));
      glow.addColorStop(0.5, "rgba(59,130,246,.06)");
      glow.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = glow;
      g.fillRect(0, 0, 512, 512);
      return canvas;
    });
  }

  /** A soft round speck: untextured points are drawn as squares. */
  function speck() {
    return cached("speck", () => {
      const { canvas, g } = makeCanvas(32, 32);
      const dot = g.createRadialGradient(16, 16, 0, 16, 16, 16);
      dot.addColorStop(0, "rgba(255,255,255,1)");
      dot.addColorStop(1, "rgba(255,255,255,0)");
      g.fillStyle = dot;
      g.fillRect(0, 0, 32, 32);
      return canvas;
    });
  }

  function dispose() {
    cache.forEach((texture) => texture.dispose());
    cache.clear();
  }

  return {
    avatar,
    chip,
    cardBack,
    cardFront,
    dispose,
    emoji,
    felt,
    floorGlow,
    label,
    placeMat,
    retainTable,
    speck,
    toneOf,
  };
}

export type Textures = ReturnType<typeof createTextures>;
