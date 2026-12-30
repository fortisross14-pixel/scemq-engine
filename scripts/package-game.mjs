// Package a SCEMQ game folder as a standalone website.
// Usage: node scripts/package-game.mjs <game-folder> <output-folder>
// Run `npm run build` first. The output holds the player as index.html and the
// game under game/, with game/files.json listing every file the player may load.
import { cp, mkdir, readdir, readFile, rm, writeFile, rename, stat } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';

const [gameArg, outArg] = process.argv.slice(2);
if (!gameArg || !outArg) { console.error('Usage: node scripts/package-game.mjs <game-folder> <output-folder>'); process.exit(1); }
const engineDist = resolve(import.meta.dirname, '..', 'dist');
const gameDir = resolve(gameArg);
const outDir = resolve(outArg);

// Kept in the game repository but never published.
const SOURCE_ONLY = new Set(['art-source', 'ART-REQUESTS.md', 'STORY.md']);

async function walk(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || (dir === gameDir && SOURCE_ONLY.has(entry.name))) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await walk(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

await stat(join(gameDir, 'scemq.project.json'));
await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });
await cp(engineDist, outDir, { recursive: true });
await rm(join(outDir, 'index.html'), { force: true });
await rename(join(outDir, 'play.html'), join(outDir, 'index.html'));
// The page knows its own version; version.json says which one is newest.
const version = { version: process.env.GAME_VERSION || 'local', date: new Date().toISOString().slice(0, 10) };
await writeFile(join(outDir, 'version.json'), JSON.stringify(version));
const page = await readFile(join(outDir, 'index.html'), 'utf8');
await writeFile(join(outDir, 'index.html'), page.replace('<body', `<script>window.SCEMQ_VERSION=${JSON.stringify(version)}</script>\n  <body`));
const files = (await walk(gameDir)).map(f => relative(gameDir, f).split(sep).join('/'));
await cp(gameDir, join(outDir, 'game'), { recursive: true, filter: src => { const parts = relative(gameDir, src).split(sep); return !parts.some(p => p.startsWith('.')) && !SOURCE_ONLY.has(parts[0]); } });
await writeFile(join(outDir, 'game', 'files.json'), JSON.stringify(files));
await writeFile(join(outDir, '.nojekyll'), '');
console.log(`Packaged ${files.length} game files into ${outDir}`);
