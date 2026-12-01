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
  brushPresets: BrushPreset[]; // saved brush configurations
  workspaces: SavedWorkspace[]; // user-defined panel layouts
  shortcutsConflictWarn: boolean; // flag duplicate key bindings in the editor
}

export interface BrushPreset {
  id: string;
  name: string;
  size: number;
  taper: number; // 0-100
  smoothing: number; // 0-100
  spacing: number; // % of the brush size between stamps (1-200)
  mode: "classic" | "fluid";
}

export interface SavedWorkspace {
  name: string;
  ws: Record<string, unknown>; // the panel layout object from the store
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
  brushPresets: [
    { id: "bp-ink", name: "Ink brush", size: 6, taper: 70, smoothing: 40, spacing: 10, mode: "classic" },
    { id: "bp-marker", name: "Marker", size: 18, taper: 10, smoothing: 20, spacing: 6, mode: "classic" },
    { id: "bp-fluid", name: "Fluid paint", size: 14, taper: 55, smoothing: 65, spacing: 8, mode: "fluid" },
  ],
  workspaces: [],
  shortcutsConflictWarn: true,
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
