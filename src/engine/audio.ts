import type { AudioClip, Layer } from "../model/types";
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

/** Frames a clip occupies on the timeline (in/out points beat the raw duration). */
export function clipFrames(c: AudioClip, fps: number, duration = 0): number {
  const inP = c.inPoint ?? 0;
  const outP = c.outPoint ?? duration;
  const span = Math.max(0.05, outP - inP);
  return Math.max(1, Math.round(span * fps));
}

/**
 * Split a clip at an absolute timeline frame. Returns the untouched clip when the
 * frame is outside the clip, otherwise the left half plus its new right half.
 */
export function splitClip(clip: AudioClip, frame: number, fps: number, rightId: string, duration = 0): { left: AudioClip; right: AudioClip } | null {
  const offset = frame - clip.start;
  const span = clipFrames(clip, fps, duration);
  if (offset <= 0 || offset >= span) return null;
  const cutSec = (clip.inPoint ?? 0) + offset / fps;
  const left: AudioClip = { ...clip, outPoint: cutSec };
  const right: AudioClip = {
    ...clip,
    id: rightId,
    start: clip.start + offset,
    // fades belong to the outer edges of the original clip
    fadeIn: 0,
    inPoint: cutSec,
    outPoint: clip.outPoint,
  };
  left.fadeOut = 0;
  return { left, right };
}

/** Trim one edge of a clip to an absolute timeline frame. */
export function trimClip(clip: AudioClip, edge: "in" | "out", frame: number, fps: number, duration = 0): AudioClip {
  if (edge === "in") {
    const delta = Math.max(0, Math.min(frame - clip.start, clipFrames(clip, fps, duration) - 1));
    return { ...clip, start: clip.start + delta, inPoint: (clip.inPoint ?? 0) + delta / fps };
  }
  const span = Math.max(1, frame - clip.start);
  return { ...clip, outPoint: (clip.inPoint ?? 0) + span / fps };
}
