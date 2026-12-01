// Builds the editor as ONE self-contained website file.
//
//   npm run build:site   →   site/animate-studio.html
//
// Vite inlines the whole app (JS + CSS + React) into a single HTML document, because
// vite.config.ts uses `viteSingleFile()`. This script only runs the build and copies
// the result to a stable path, so the site can be opened from a file:// URL or dropped
// on any static host with no server, no installs and no network access.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, statSync } from "node:fs";

const target = "site/animate-studio.html";

execFileSync(process.platform === "win32" ? "npx.cmd" : "npx", ["vite", "build"], { stdio: "inherit" });
mkdirSync("site", { recursive: true });
copyFileSync("dist/index.html", target);
const kb = statSync(target).size / 1024;
console.log(`\nSingle-file site: ${target}  (${kb.toFixed(0)} KB, everything inlined)`);
