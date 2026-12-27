// Attend Kro extension build script.
//
// Bundles the three entry points with esbuild so @attend-kro/core ships
// inlined — MV3 service workers / content scripts cannot resolve bare
// specifiers at runtime.
//
//   node build.mjs
//
// Requires: npm install (workspaces root) so esbuild exists, and
// packages/core built (tsc) so its dist/*.js is resolvable.

import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { copyFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const root = dirname(fileURLToPath(import.meta.url));
const out = (p) => resolve(root, p);

await mkdir(out('dist/src'), { recursive: true });

// Background service worker (declared "type": "module" in manifest).
await build({
  bundle: true,
  format: 'esm',
  target: 'chrome110',
  logLevel: 'info',
  entryPoints: [out('src/background.ts')],
  outfile: out('dist/src/background.js'),
});

// Content script (classic script — must be a plain IIFE, no imports).
await build({
  bundle: true,
  format: 'iife',
  target: 'chrome110',
  logLevel: 'info',
  entryPoints: [out('src/content.ts')],
  outfile: out('dist/src/content.js'),
});

// Popup dashboard.
await build({
  bundle: true,
  format: 'iife',
  target: 'chrome110',
  logLevel: 'info',
  entryPoints: [out('src/popup.ts')],
  outfile: out('dist/popup.js'),
});

// Static assets.
await copyFile(out('public/popup.html'), out('dist/popup.html'));
await copyFile(out('public/manifest.json'), out('dist/manifest.json'));

// Icons: generate solid brand PNGs (16/48/128) if missing, then copy.
await import('./make-icons.mjs');
await mkdir(out('dist/icons'), { recursive: true });
for (const s of [16, 48, 128]) {
  await copyFile(out(`public/icons/icon${s}.png`), out(`dist/icons/icon${s}.png`));
}

console.log('Attend Kro extension built → apps/extension/dist');
