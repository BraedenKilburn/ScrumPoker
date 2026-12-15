import { tableAudio } from "@/composables/useSoundCues";
import type { TableHandlers } from "./scene";

// Short filtered noise for paper, a descending pitched tap for a landing.
// Synthesize locally, with no downloads or audio work while muted.
export const playTableSound: TableHandlers["onSound"] = (kind, pan) => {
  const ctx = tableAudio();
  if (!ctx) return;
  if (ctx.state === "suspended") void ctx.resume().catch(() => {});
  const start = ctx.currentTime;
  const paper = kind === "slide" || kind === "flip";
  const duration = kind === "flip" ? 0.23 : kind === "slide" ? 0.15 : 0.09;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(paper ? 0.085 : 0.034, start + duration * 0.18);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  const position = ctx.createStereoPanner();
  position.pan.value = pan * 0.7;
  gain.connect(position).connect(ctx.destination);
  if (paper) {
    const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * duration), ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(kind === "flip" ? 3200 : 1800, start);
    filter.frequency.exponentialRampToValueAtTime(640, start + duration);
    source.connect(filter).connect(gain);
    source.start(start);
  } else {
    const tap = ctx.createOscillator();
    tap.frequency.setValueAtTime(kind === "reaction" ? 710 : 190, start);
    tap.frequency.exponentialRampToValueAtTime(kind === "reaction" ? 340 : 72, start + duration);
    tap.connect(gain);
    tap.start(start);
    tap.stop(start + duration);
  }
};
