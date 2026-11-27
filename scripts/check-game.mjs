// Run the editor's Playability Check against a game folder from the command line.
// Usage: node scripts/check-game.mjs <game-folder>
import { readFile, readdir } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { createHttpRoot } from '../src/lib/httpFs.js';
import { loadProject, loadProjectBundle, loadSceneBundle } from '../src/lib/projectFs.js';
import { validateProject } from '../src/lib/validate.js';
import { normalizeDialogueConfig } from '../src/lib/dialogue.js';

const gameDir = resolve(process.argv[2] || '.');
async function walk(dir) { const out = []; for (const e of await readdir(dir, { withFileTypes: true })) { if (e.name.startsWith('.')) continue; const f = join(dir, e.name); if (e.isDirectory()) out.push(...await walk(f)); else out.push(f); } return out; }
const files = (await walk(gameDir)).map(f => relative(gameDir, f).split(sep).join('/'));
const fetcher = async url => { const path = decodeURIComponent(url.replace('file:///game/', '')); try { const buf = await readFile(join(gameDir, path)); return { ok: true, status: 200, blob: async () => new Blob([buf]) }; } catch { return { ok: false, status: 404 }; } };
const root = createHttpRoot('file:///game/', files, fetcher);
const project = await loadProject(root);
const projectData = await loadProjectBundle(root, project);
const chars = projectData.characters || [];
const ids = new Set(chars.map(c => c.id));
const scenes = [];
for (const ref of project.scenes) {
  const b = await loadSceneBundle(root, ref);
  scenes.push({ ref, bundle: { ...b, dialogues: b.dialogues.filter(d => ids.has(d.characterId)).map(d => normalizeDialogueConfig(d, chars)) } });
}
const report = validateProject({ project, projectData, scenes });
console.log(JSON.stringify(report, null, 1));
