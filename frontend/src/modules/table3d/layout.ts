export const presets = [
  "Auto",
  "Seated",
  "Overhead",
  "Presentation",
  "Compact",
  "Free orbit",
] as const;
export type Preset = (typeof presets)[number];

const angles: Partial<Record<Preset, number>> = {
  "Free orbit": 0.58,
  Seated: 0.72,
  Presentation: 1.1,
  Overhead: 1.42,
};

export function cameraLayout(
  preset: Preset,
  width: number,
  height: number,
  voter: boolean,
  results: boolean,
) {
  const portrait = width < height;
  const compact = preset === "Compact" || (preset === "Auto" && portrait);
  const overhead = preset === "Overhead" || compact;
  const presentation = preset === "Presentation";
  const side = results && width >= 960 ? 324 : 0;
  const top = Math.min(104, height * 0.15);
  const bottom = voter ? height * (portrait ? 0.27 : 0.23) : 40;
  const available = Math.max(1, height - top - bottom);
  // Fit the avatar ring, including perspective on the near side. Shift the
  // projection instead of tilting the table toward the unobscured area.
  const span = Math.min(
    width - side,
    available * (overhead ? 1 : voter && !presentation ? 1.2 : 1.06),
  );
  const seated = voter && !overhead && !presentation;
  const distance = Math.max(
    (14.4 * height) / (width - side),
    ((seated ? 12.9 : 14.4) * height) / span,
  );
  return {
    distance,
    elevation: compact ? 1.32 : (angles[preset] ?? (voter ? 0.72 : 1.04)),
    offsetX: side / 2,
    offsetY: (bottom - top) / 2,
    orbit: preset === "Auto" || preset === "Free orbit" || preset === "Seated",
  };
}

export type Anchor = { name: string; x: number; y: number; radius: number; far?: boolean };
export type Plate = { name: string; x: number; y: number; width: number };

/** Place labels under their avatars, or over the ones across the table, whose
 * cards lie just below them. Stagger crowded rows and keep the
 * anchors available for hit testing even if a label has to move. */
export function placeLabels(anchors: Anchor[], width: number, height: number, bottom: number) {
  const plates: Plate[] = [];
  const maxWidth = width < 640 || anchors.length > 10 ? 98 : 148;
  for (const { name, x, y, radius, far } of anchors) {
    if (x < 0 || x > width || y < 0 || y > height) continue;
    const w = Math.min(maxWidth, Math.max(68, 56 + Array.from(name).length * 8));
    const left = Math.max(4, Math.min(width - w - 4, Math.round(x - w / 2)));
    const base = Math.round(y + radius + 2);
    const first = far ? 1 : 0;
    for (let i = 0; i <= anchors.length + 1; i++) {
      const row = i ^ first;
      const top =
        row % 2 ? Math.round(y - radius - 30) - Math.floor(row / 2) * 30 : base + row * 15;
      if (top < 68 || top + 28 > height - bottom) continue;
      if (
        plates.some(
          (p) => Math.abs(p.y - top) < 30 && left < p.x + p.width + 3 && p.x < left + w + 3,
        )
      )
        continue;
      plates.push({ name, x: left, y: top, width: w });
      break;
    }
  }
  return plates;
}
