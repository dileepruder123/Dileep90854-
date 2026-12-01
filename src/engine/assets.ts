// Runtime registry of binary media (kept outside the undoable document so history stays light).

export interface SoundEntry {
  name: string;
  data: string; // data URL
  buffer: AudioBuffer | null;
  peaks: Float32Array | null; // PEAK_RES buckets per second
  duration: number;
}
export const PEAK_RES = 100;

const images = new Map<string, { data: string; img: HTMLImageElement; name: string }>();
const sounds = new Map<string, SoundEntry>();
const listeners = new Set<() => void>();
export function onAssetChange(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
const notify = () => listeners.forEach((l) => l());

export function registerImage(id: string, name: string, data: string): Promise<HTMLImageElement> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      notify();
      resolve(img);
    };
    img.onerror = () => resolve(img);
    img.src = data;
    images.set(id, { data, img, name });
  });
}
export function getImage(id: string): HTMLImageElement | null {
  const e = images.get(id);
  return e && e.img.complete && e.img.naturalWidth ? e.img : null;
}
export function getImageData(id: string): string | null {
  return images.get(id)?.data ?? null;
}

let actx: AudioContext | null = null;
export function audioCtx(): AudioContext {
  if (!actx) {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    actx = new AC();
  }
  return actx;
}

export async function registerSound(id: string, name: string, data: string): Promise<SoundEntry> {
  const entry: SoundEntry = { name, data, buffer: null, peaks: null, duration: 0 };
  sounds.set(id, entry);
  try {
    const bytes = await (await fetch(data)).arrayBuffer();
    const buf = await audioCtx().decodeAudioData(bytes);
    entry.buffer = buf;
    entry.duration = buf.duration;
    const n = Math.max(1, Math.ceil(buf.duration * PEAK_RES));
    const peaks = new Float32Array(n);
    const ch = buf.getChannelData(0);
    const per = Math.max(1, Math.floor(ch.length / n));
    for (let i = 0; i < n; i++) {
      let m = 0;
      const s = i * per;
      const step = Math.max(1, Math.floor(per / 32));
      for (let j = s; j < Math.min(ch.length, s + per); j += step) m = Math.max(m, Math.abs(ch[j]));
      peaks[i] = m;
    }
    entry.peaks = peaks;
  } catch {
    /* undecodable audio: keep entry without buffer */
  }
  notify();
  return entry;
}
export function getSound(id: string): SoundEntry | null {
  return sounds.get(id) ?? null;
}
export function getSoundData(id: string): { name: string; data: string } | null {
  const s = sounds.get(id);
  return s ? { name: s.name, data: s.data } : null;
}
export function clearAssets() {
  images.clear();
  sounds.clear();
}
