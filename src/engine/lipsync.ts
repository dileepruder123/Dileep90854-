// Lip-sync analysis: turn an audio waveform into a viseme track.
//
// This is an amplitude + spectral-tilt classifier, not speech recognition: it
// looks at RMS energy and zero-crossing rate per frame and buckets each frame
// into a mouth shape. That is enough for the classic "auto lip-sync" workflow
// (Flash used a similar heuristic) and it stays fully local — no network.

export type Viseme = "AI" | "E" | "O" | "U" | "MBP" | "FV" | "L" | "WQ" | "ETC" | "REST";

export const VISEMES: Viseme[] = ["AI", "E", "O", "U", "MBP", "FV", "L", "WQ", "ETC", "REST"];

/** Human labels shown in the panel and used when naming mouth symbols. */
export const VISEME_LABEL: Record<Viseme, string> = {
  AI: "AI — wide open (ah / eye)",
  E: "E — wide, teeth (ee / eh)",
  O: "O — round (oh)",
  U: "U — small round (oo)",
  MBP: "MBP — closed lips",
  FV: "FV — teeth on lip",
  L: "L — tongue up",
  WQ: "WQ — puckered",
  ETC: "ETC — neutral open",
  REST: "REST — relaxed",
};

export interface VisemeFrame {
  frame: number;
  viseme: Viseme;
  energy: number; // 0..1, relative to the loudest frame
}

export interface LipSyncOptions {
  fps: number;
  /** Frames of silence quieter than this (relative RMS) are treated as REST. */
  floor?: number;
  /** Minimum frames a viseme stays on screen before it may change. */
  hold?: number;
  /** Visemes shorter than this many frames are merged into their neighbour. */
  minRun?: number;
}

const SAMPLE_STEP = 1; // analysis window decimation, kept at 1 for exact ZCR

/**
 * Analyse mono samples into one viseme per frame. Deterministic and pure, so it
 * can be unit tested without an AudioContext.
 */
export function analyzeVisemes(samples: Float32Array | number[], sampleRate: number, opts: LipSyncOptions): VisemeFrame[] {
  const s = samples instanceof Float32Array ? samples : Float32Array.from(samples);
  const fps = Math.max(1, opts.fps || 24);
  const floor = opts.floor ?? 0.06;
  const hold = Math.max(1, Math.round(opts.hold ?? 2));
  const minRun = Math.max(1, Math.round(opts.minRun ?? 2));
  const perFrame = Math.max(1, Math.round(sampleRate / fps));
  const nFrames = Math.max(1, Math.ceil(s.length / perFrame));

  const rms = new Float32Array(nFrames);
  const zcr = new Float32Array(nFrames);
  for (let f = 0; f < nFrames; f++) {
    const a = f * perFrame;
    const b = Math.min(s.length, a + perFrame);
    let sum = 0;
    let cross = 0;
    let prev = 0;
    let n = 0;
    for (let i = a; i < b; i += SAMPLE_STEP) {
      const v = s[i];
      sum += v * v;
      if (n > 0 && ((v >= 0 && prev < 0) || (v < 0 && prev >= 0))) cross++;
      prev = v;
      n++;
    }
    rms[f] = n ? Math.sqrt(sum / n) : 0;
    zcr[f] = n > 1 ? cross / (n - 1) : 0;
  }

  let peak = 0;
  for (let f = 0; f < nFrames; f++) peak = Math.max(peak, rms[f]);
  if (peak <= 1e-6) return Array.from({ length: nFrames }, (_, frame) => ({ frame, viseme: "REST" as Viseme, energy: 0 }));

  const out: VisemeFrame[] = [];
  for (let f = 0; f < nFrames; f++) {
    const e = rms[f] / peak;
    out.push({ frame: f, viseme: classify(e, zcr[f], floor), energy: e });
  }

  // Hold: a new viseme must survive `hold` frames before it wins.
  const held: VisemeFrame[] = out.map((v) => ({ ...v }));
  for (let f = 1; f < held.length; f++) {
    let stable = 0;
    for (let k = 1; k <= hold && f - k >= 0; k++) if (out[f - k].viseme === out[f].viseme) stable++;
    if (stable < hold) held[f].viseme = held[f - 1].viseme;
  }

  // Merge runs that are too short into the previous viseme (kills flicker).
  let i = 0;
  while (i < held.length) {
    let j = i;
    while (j < held.length && held[j].viseme === held[i].viseme) j++;
    const len = j - i;
    if (len < minRun && i > 0) for (let k = i; k < j; k++) held[k].viseme = held[i - 1].viseme;
    i = j;
  }
  return held;
}

/** Energy/tilt lookup shared by the analyser and the tests. */
export function classify(energy: number, zeroCrossing: number, floor = 0.06): Viseme {
  if (energy < floor) return "REST";
  if (energy < floor * 2.2 && zeroCrossing > 0.18) return "MBP"; // short low-energy burst
  if (zeroCrossing > 0.34) return "E"; // hissy / front vowel
  if (zeroCrossing > 0.24) return energy > 0.55 ? "AI" : "FV";
  if (zeroCrossing > 0.12) return energy > 0.7 ? "AI" : energy > 0.4 ? "O" : "ETC";
  return energy > 0.62 ? "AI" : energy > 0.34 ? "U" : "WQ";
}

/** Collapse a per-frame track into runs, which is what the timeline needs. */
export function visemeRuns(track: VisemeFrame[]): { start: number; len: number; viseme: Viseme }[] {
  const runs: { start: number; len: number; viseme: Viseme }[] = [];
  for (const t of track) {
    const last = runs[runs.length - 1];
    if (last && last.viseme === t.viseme && last.start + last.len === t.frame) last.len++;
    else runs.push({ start: t.frame, len: 1, viseme: t.viseme });
  }
  return runs;
}
