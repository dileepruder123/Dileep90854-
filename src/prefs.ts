// Persistent editor preferences. Only settings that actually change editor
// behaviour are exposed — each one is read by the code that uses it.
import { useSyncExternalStore } from "react";

export interface Prefs {
  autosaveSeconds: number; // recovery snapshot interval (0 = off)
  defaultFill: string; // fill applied to newly drawn shapes
  loopOnOpen: boolean; // playback loop when a document opens
  muteOnOpen: boolean; // start muted
  timelineZoom: number; // px per frame in the timeline
  onionOn: boolean; // onion skin enabled for new documents
  maxUndo: number; // history depth
  recentColors: string[];
}

export const DEFAULT_PREFS: Prefs = {
  autosaveSeconds: 2,
  defaultFill: "#4f80ff",
  loopOnOpen: true,
  muteOnOpen: false,
  timelineZoom: 14,
  onionOn: false,
  maxUndo: 300,
  recentColors: [],
};

const KEY = "anistudio:prefs";
let prefs: Prefs = load();
const subs = new Set<() => void>();

function load(): Prefs {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw) as Partial<Prefs>;
    return { ...DEFAULT_PREFS, ...parsed };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function getPrefs(): Prefs {
  return prefs;
}

export function setPrefs(patch: Partial<Prefs>) {
  prefs = { ...prefs, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    /* storage full: preferences stay in memory for this session */
  }
  subs.forEach((f) => f());
}

export function resetPrefs() {
  prefs = { ...DEFAULT_PREFS };
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
  subs.forEach((f) => f());
}

export function pushRecentColor(color: string) {
  const list = [color, ...prefs.recentColors.filter((c) => c !== color)].slice(0, 12);
  setPrefs({ recentColors: list });
}

export function usePrefs<T>(sel: (p: Prefs) => T): T {
  return useSyncExternalStore(
    (fn) => {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    () => sel(prefs),
  );
}
