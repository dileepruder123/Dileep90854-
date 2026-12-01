import type { Layer } from "../model/types";
import { audioCtx, getSound } from "./assets";

let active: { src: AudioBufferSourceNode; gain: GainNode }[] = [];

export function stopAudio() {
  for (const a of active) {
    try {
      a.src.stop();
    } catch {
      /* already stopped */
    }
    a.src.disconnect();
    a.gain.disconnect();
  }
  active = [];
}

/** Schedule every audio clip in the given layers relative to `fromFrame`. */
export function playAudioFrom(layers: Layer[], fromFrame: number, fps: number, muted = false) {
  stopAudio();
  if (muted) return;
  let ctx: AudioContext;
  try {
    ctx = audioCtx();
    if (ctx.state === "suspended") void ctx.resume();
  } catch {
    return;
  }
  const now = ctx.currentTime + 0.02;
  for (const l of layers) {
    if (l.type !== "audio" || !l.visible) continue;
    for (const c of l.clips) {
      const snd = getSound(c.soundId);
      if (!snd?.buffer) continue;
      const startSec = c.start / fps;
      const nowSec = fromFrame / fps;
      let when = now + (startSec - nowSec);
      let offset = 0;
      if (startSec < nowSec) {
        if (c.sync === "event" && !c.loop && nowSec - startSec > snd.buffer.duration) continue;
        offset = nowSec - startSec;
        when = now;
        if (c.loop) offset = offset % snd.buffer.duration;
        else if (offset >= snd.buffer.duration) continue;
      }
      const src = ctx.createBufferSource();
      src.buffer = snd.buffer;
      src.loop = c.loop;
      const gain = ctx.createGain();
      gain.gain.value = Math.max(0, Math.min(2, c.volume));
      src.connect(gain).connect(ctx.destination);
      src.start(when, offset);
      active.push({ src, gain });
    }
  }
}
