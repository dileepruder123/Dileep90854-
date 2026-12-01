// Library folder paths are plain slash-separated strings stored on symbols and
// media items. These helpers are pure so the library panel and the tests agree.
import type { Doc } from "./types";

/** Every folder path in the library, including implied parents, sorted. */
export function folderPaths(doc: Doc): string[] {
  const paths = new Set<string>();
  const add = (p?: string) => {
    if (!p) return;
    const parts = p.split("/").filter(Boolean);
    for (let i = 1; i <= parts.length; i++) paths.add(parts.slice(0, i).join("/"));
  };
  Object.values(doc.symbols).forEach((s) => add(s.folder));
  Object.values(doc.media).forEach((m) => add(m.folder));
  return [...paths].sort();
}

/** Rewrite a folder path when `from` is renamed to `to` (subfolders follow). */
export function rewriteFolderPath(path: string | undefined, from: string, to: string): string | undefined {
  if (!path) return path;
  if (path === from) return to;
  if (path.startsWith(from + "/")) return to + path.slice(from.length);
  return path;
}

/** True when `path` lives inside `folder` (or is the folder itself). */
export function inFolder(path: string | undefined, folder: string | null): boolean {
  if (!folder) return true;
  return (path ?? "") === folder || (path ?? "").startsWith(folder + "/");
}
