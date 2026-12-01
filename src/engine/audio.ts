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
  const anySolo = layers.some((l) => l.type === "audio" && l.visible && l.clips.some((c) => c.solo));
  for (const l of layers) {
    if (l.type !== "audio" || !l.visible) continue;
    for (const c of l.clips) {
      if (c.muted) continue;
      if (anySolo && !c.solo) continue;
      const snd = getSound(c.soundId);
      if (!snd?.buffer) continue;
      const startSec = c.start / fps;
      const nowSec = fromFrame / fps;
      const inPoint = c.inPoint ?? 0;
      const outPoint = c.outPoint ?? snd.buffer.duration;
      const clipDur = Math.max(0.01, outPoint - inPoint);
      let when = now + (startSec - nowSec);
      let offset = inPoint;
      if (startSec < nowSec) {
        if (c.sync === "event" && !c.loop && nowSec - startSec > clipDur) continue;
        offset = inPoint + (nowSec - startSec);
        when = now;
        if (c.loop) offset = inPoint + ((offset - inPoint) % clipDur);
        else if (offset >= outPoint) continue;
      }
      const src = ctx.createBufferSource();
      src.buffer = snd.buffer;
      src.loop = c.loop;
      const gain = ctx.createGain();
      const vol = Math.max(0, Math.min(2, c.volume));
      gain.gain.setValueAtTime(vol, when);
      // Fade in / fade out envelopes (seconds).
      const fadeIn = c.fadeIn ?? 0;
      const fadeOut = c.fadeOut ?? 0;
      const playDur = c.loop ? clipDur : Math.max(0.01, outPoint - offset);
      if (fadeIn > 0) {
        gain.gain.setValueAtTime(0.0001, when);
        gain.gain.exponentialRampToValueAtTime(Math.max(vol, 0.0001), when + Math.min(fadeIn, playDur));
      }
      if (fadeOut > 0 && !c.loop) {
        const t0 = when + Math.max(0, playDur - fadeOut);
        gain.gain.setValueAtTime(vol, t0);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + fadeOut);
      }
      src.connect(gain);
      const pan = c.pan ?? 0;
      if (pan !== 0 && typeof ctx.createStereoPanner === "function") {
        const panner = ctx.createStereoPanner();
        panner.pan.value = Math.max(-1, Math.min(1, pan));
        gain.connect(panner).connect(ctx.destination);
      } else {
        gain.connect(ctx.destination);
      }
      if (c.loop) src.start(when, offset);
      else src.start(when, offset, playDur);
      active.push({ src, gain });
    }
  }
}
