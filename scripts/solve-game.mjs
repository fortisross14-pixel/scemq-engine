// Puzzle solver for SCEMQ games: explores the game's logic the way the runtime
// executes it (all matching rules fire in order, conditions re-checked per rule,
// onVariableChanged cascades, dialogue choices, exits, close-up controls, item
// combinations) and reports whether a goal is reachable, plus the shortest route.
//
// Usage: node scripts/solve-game.mjs <game-folder> [--goal var=value] [--start sceneId] [--max N]
// Without --goal it reports every scene, item and rule the exploration reached.
import { readFile, readdir } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { createHttpRoot } from '../src/lib/httpFs.js';
import { loadProject, loadProjectBundle, loadSceneBundle } from '../src/lib/projectFs.js';
import { ruleEventMatches, eventTypeForVerb, isGeneralItemRule, specificItemRuleApplies } from '../src/lib/interaction.js';
import { inventoryRuleMatches, findInventoryRecipe, inventoryEventTypeForVerb } from '../src/lib/inventory.js';
import { resolveDialogueStartNode } from '../src/lib/dialogue.js';
import { stepBoundValue, cycleBoundValue } from '../src/lib/closeup.js';

const args = process.argv.slice(2);
const gameDir = resolve(args[0] || '.');
const opt = (name, fallback = '') => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const goalArg = opt('goal');
const MAX = Number(opt('max', '400000'));

async function walk(dir) { const out = []; for (const e of await readdir(dir, { withFileTypes: true })) { if (e.name.startsWith('.')) continue; const f = join(dir, e.name); if (e.isDirectory()) out.push(...await walk(f)); else out.push(f); } return out; }
const files = (await walk(gameDir)).map(f => relative(gameDir, f).split(sep).join('/'));
const fetcher = async url => { const path = decodeURIComponent(url.replace('file:///game/', '')); try { const buf = await readFile(join(gameDir, path)); return { ok: true, status: 200, blob: async () => new Blob([buf]) }; } catch { return { ok: false, status: 404 }; } };
const root = createHttpRoot('file:///game/', files, fetcher);
const project = await loadProject(root);
const pd = await loadProjectBundle(root, project);
const settings = pd.settings;
const scenes = {};
for (const ref of project.scenes) scenes[ref.id] = { ref, ...(await loadSceneBundle(root, ref)) };
const globalVars = new Set((pd.variables?.variables || []).map(v => v.id));
const VERBS = ['look', 'use', 'talk', 'pickUp', 'open', 'close', 'push', 'pull'];

function parseValue(value) { if (value === 'true') return true; if (value === 'false') return false; if (value !== '' && value != null && !Number.isNaN(Number(value))) return Number(value); return value; }
const clone = s => structuredClone(s);
const firedRules = new Set();
const warnings = new Set();

function initialState() {
  return {
    scene: '', vars: Object.fromEntries((pd.variables?.variables || []).map(v => [v.id, v.initialValue])), sv: {},
    inv: (pd.inventory || []).filter(i => i.initiallyOwned).map(i => i.id), os: {}, ov: {}, used: {}, played: {}, dlg: null, closeUp: '',
  };
}
function readVar(s, key) { if (globalVars.has(key)) return s.vars[key] ?? (pd.variables.variables.find(v => v.id === key)?.initialValue); const b = scenes[s.scene]; return s.sv[s.scene]?.[key] ?? (b?.logic?.variables || []).find(v => v.id === key)?.initialValue; }
function writeVar(s, key, value) { if (globalVars.has(key)) s.vars[key] = value; else { s.sv[s.scene] = { ...(s.sv[s.scene] || {}), [key]: value }; } }
function condPass(s, c) {
  const expected = parseValue(c.value); let actual;
  if (c.left === 'item') actual = s.inv.includes(c.key);
  else if (c.left === 'variable') actual = s.vars[c.key] ?? s.sv[s.scene]?.[c.key];
  else if (c.left === 'state') { const obj = scenes[s.scene]?.objects.find(o => o.id === c.key); actual = s.os[`${s.scene}:${c.key}`] ?? obj?.asset?.state ?? 'default'; }
  else actual = undefined;
  if (c.op === 'has') return c.left === 'item' ? actual === true : Boolean(actual);
  if (c.op === 'notEquals') return actual !== expected; if (c.op === 'gt') return Number(actual) > Number(expected); if (c.op === 'lt') return Number(actual) < Number(expected); return actual === expected;
}
const rulePass = (s, r) => (r.conditions || []).every(c => condPass(s, c));

function runEvent(s, type, targetId, targetType = 'object', ctx = {}, depth = 0) {
  if (depth > 30) { warnings.add(`Event recursion over 30 levels in ${s.scene} (${type} ${targetId})`); return 0; }
  let handled = 0;
  const event = { type, targetId, targetType, verb: ctx.verb || '', itemId: ctx.itemId || '' };
  const specific = specificItemRuleApplies(scenes[s.scene]?.logic.rules, event, rule => rulePass(s, rule));
  for (const rule of scenes[s.scene]?.logic.rules || []) {
    if (specific && isGeneralItemRule(rule, event)) continue;
    if (ruleEventMatches(rule, event) && rulePass(s, rule)) {
      handled++; firedRules.add(`${s.scene}:${rule.id}`); runActions(s, rule.actions, depth + 1);
    }
  }
  checkCutscenes(s, 'condition');
  return handled;
}
function checkCutscenes(s, trigger) {
  for (const c of scenes[s.scene]?.cutscenes?.cutscenes || []) {
    if (!c?.video) continue;
    const match = c.trigger === 'enter' ? trigger === 'enter' : true; if (!match) continue;
    const key = `${s.scene}:${c.id}`; if (c.once !== false && s.played[key]) continue;
    if (!(c.conditions || []).every(x => condPass(s, x))) continue;
    s.played[key] = true;
  }
}
function runActions(s, actions, depth) {
  for (const a of actions || []) {
    const key = a.targetId || ''; const value = parseValue(a.value);
    switch (a.type) {
      case 'setVariable': writeVar(s, key, value); runEvent(s, 'onVariableChanged', key, 'object', {}, depth); break;
      case 'incrementVariable': case 'decrementVariable': { const d = a.type === 'decrementVariable' ? -1 : 1; writeVar(s, key, stepBoundValue(Number(readVar(s, key) ?? 0), { amount: (Number(a.amount) || 1) * d, min: Number(a.min ?? 0), max: Number(a.max ?? 9), wrap: !!a.wrap })); runEvent(s, 'onVariableChanged', key, 'object', {}, depth); break; }
      case 'giveItem': { const id = key || value; if (id && !s.inv.includes(id)) s.inv.push(id); break; }
      case 'removeItem': { const id = key || value; s.inv = s.inv.filter(x => x !== id); break; }
      case 'setVisualState': s.os[`${s.scene}:${key}`] = String(a.value || 'default'); if (!scenes[s.scene].objects.some(o => o.id === key)) warnings.add(`${s.scene}: setVisualState on missing object "${key}"`); break;
      case 'showObject': s.ov[`${s.scene}:${key}`] = true; if (!scenes[s.scene].objects.some(o => o.id === key)) warnings.add(`${s.scene}: showObject on missing object "${key}"`); break;
      case 'hideObject': s.ov[`${s.scene}:${key}`] = false; break;
      case 'startDialogue': startDialogue(s, key || String(value), String(a.value || '')); break;
      case 'stopDialogue': s.dlg = null; break;
      case 'openCloseUp': if ((scenes[s.scene].closeUps?.closeUps || []).some(c => c.id === (key || String(value)))) s.closeUp = key || String(value); else warnings.add(`${s.scene}: openCloseUp "${key}" missing`); break;
      case 'closeCloseUp': s.closeUp = ''; break;
      case 'playCutscene': { const c = (scenes[s.scene].cutscenes?.cutscenes || []).find(x => x.id === (key || String(value))); if (c) s.played[`${s.scene}:${c.id}`] = true; else warnings.add(`${s.scene}: playCutscene "${key}" missing`); break; }
      case 'changeScene': { const next = String(a.value || key); if (scenes[next]) { runEvent(s, 'onLeaveScene', '', 'object', {}, depth); enterScene(s, next); } break; }
      default: break;
    }
  }
}
function startDialogue(s, characterId, node) {
  const d = scenes[s.scene].dialogues.find(x => x.characterId === characterId);
  if (!d) { warnings.add(`${s.scene}: startDialogue for "${characterId}" but no dialogue exists`); return; }
  if (node && !(d.nodes || []).some(n => n.id === node)) warnings.add(`${s.scene}: startDialogue ${characterId} at missing node "${node}"`);
  s.dlg = { c: characterId, n: resolveDialogueStartNode(d, node) };
}
function enterScene(s, id) {
  s.scene = id; s.dlg = null; s.closeUp = '';
  if (!s.sv[id]) s.sv[id] = Object.fromEntries((scenes[id].logic.variables || []).map(v => [v.id, v.initialValue]));
  runEvent(s, 'onEnterScene', '', 'object', {});
  checkCutscenes(s, 'enter');
}
function visible(s, obj) {
  const base = s.ov[`${s.scene}:${obj.id}`] ?? obj.transform?.visible; if (!base) return false;
  if (obj.type === 'exit' && obj.exit?.hiddenUntilAvailable && !exitAvailable(s, obj)) return false;
  return obj.hotspot?.enabled !== false;
}
function exitAvailable(s, obj) { const id = obj.exit?.availabilityRuleId; if (!id) return true; const r = scenes[s.scene].logic.rules.find(x => x.id === id); return !!r && rulePass(s, r); }
function choiceVisible(s, ch) {
  if (ch.once && s.used[`${s.dlg.c}:${ch.id}`]) return false;
  if (!ch.condition) return true;
  return typeof ch.condition === 'string' ? (s.vars[ch.condition]) : condPass(s, ch.condition);
}

// --- moves ------------------------------------------------------------------
function interact(s, obj, verb, itemId = '') {
  const label = itemId ? `${verb} ${itemId} → ${obj.id}` : `${verb} ${obj.id}`;
  const b = obj.hotspot?.actions?.[verb];
  if (String(b?.textResponse || '').trim()) return null;
  if (b?.openCloseUpId) { s.closeUp = b.openCloseUpId; return label; }
  if (b?.ruleId) { const r = scenes[s.scene].logic.rules.find(x => x.id === b.ruleId); if (r && (!r.event?.itemId || r.event.itemId === itemId) && rulePass(s, r)) { firedRules.add(`${s.scene}:${r.id}`); runActions(s, r.actions, 0); } }
  if (b?.dialogueId) startDialogue(s, b.dialogueId, '');
  if (!b?.ruleId && !b?.dialogueId) {
    const handled = runEvent(s, eventTypeForVerb(verb), obj.id, 'object', { verb, itemId });
    if (!handled && verb === 'talk' && obj.type === 'character' && scenes[s.scene].dialogues.some(d => d.characterId === obj.character?.characterId)) startDialogue(s, obj.character.characterId, '');
  }
  return label;
}
function* moves(s) {
  const b = scenes[s.scene];
  if (s.dlg) {
    const d = b.dialogues.find(x => x.characterId === s.dlg.c); const node = d?.nodes.find(n => n.id === s.dlg.n);
    const choices = (node?.choices || []).filter(ch => choiceVisible(s, ch));
    if (!choices.length) { yield ['(dialogue ends)', t => { t.dlg = null; }]; return; }
    for (const ch of choices) yield [`say "${ch.text}"`, t => { if (ch.once) t.used[`${t.dlg.c}:${ch.id}`] = true; const cur = t.dlg; runActions(t, ch.actions, 0); t.dlg = ch.targetNodeId ? { c: cur.c, n: ch.targetNodeId } : null; }];
    return;
  }
  if (s.closeUp) {
    const panel = (b.closeUps?.closeUps || []).find(c => c.id === s.closeUp);
    yield [`close ${s.closeUp}`, t => { t.closeUp = ''; }];
    // Wanted values: whatever the scene's conditions compare each control's variable to.
    const wanted = id => { const vals = new Set(); for (const sc of Object.values(scenes)) for (const r of sc.logic.rules) for (const c of r.conditions || []) if (c.key === id && c.left === 'variable') vals.add(parseValue(c.value)); return [...vals]; };
    for (const el of panel?.elements || []) {
      if ((el.type === 'numberStepper' || el.type === 'toggle') && el.variableId) {
        const options = el.type === 'toggle' ? (el.toggle?.values || []) : wanted(el.variableId).filter(v => typeof v === 'number' && v >= (el.number?.min ?? 0) && v <= (el.number?.max ?? 9));
        for (const v of options) yield [`set ${el.variableId}=${v} in ${panel.id}`, t => { writeVar(t, el.variableId, v); runEvent(t, 'onVariableChanged', el.variableId, 'object', {}); }];
      } else if (el.action?.type === 'customRule' && el.action.value) {
        yield [`press ${el.id}`, t => { const r = b.logic.rules.find(x => x.id === el.action.value); if (r && rulePass(t, r)) { firedRules.add(`${t.scene}:${r.id}`); runActions(t, r.actions, 0); } }];
      } else if (el.action?.type && !['none', 'closeCloseUp'].includes(el.action.type)) {
        yield [`press ${el.id}`, t => runActions(t, [el.action], 0)];
      }
    }
    return;
  }
  for (const obj of b.objects) {
    if (!visible(s, obj) || obj.id === b.visual.player?.characterObjectId || obj.character?.role === 'playable') continue;
    if (obj.type === 'exit' && obj.exit?.destinationSceneId) {
      if (exitAvailable(s, obj) && scenes[obj.exit.destinationSceneId]) yield [`EXIT ${obj.id} → ${obj.exit.destinationSceneId}`, t => { runEvent(t, 'onLeaveScene', '', 'object', {}); enterScene(t, obj.exit.destinationSceneId); }];
      continue;
    }
    for (const verb of VERBS) yield [null, t => interact(t, obj, verb)];
    for (const item of s.inv) for (const verb of ['use', 'give']) yield [null, t => interact(t, obj, verb, item)];
  }
  for (const a of s.inv) {
    for (const verb of ['look', 'open', 'pull', 'push']) { const ev = inventoryEventTypeForVerb(verb); if (ev) yield [`${verb} item ${a}`, t => runEvent(t, ev, a, 'inventory', { verb })]; }
    for (const c of s.inv) {
      if (a >= c) continue;
      yield [`combine ${a} + ${c}`, t => {
        const r = b.logic.rules.filter(x => x.event?.type === 'onInventoryCombine').find(x => inventoryRuleMatches(x, a, c) && rulePass(t, x));
        if (r) { firedRules.add(`${t.scene}:${r.id}`); runActions(t, r.actions, 0); return; }
        const m = findInventoryRecipe(pd.inventory, a, c); if (!m?.recipe?.resultItemId) return;
        if (m.recipe.consumeSelf !== false) t.inv = t.inv.filter(x => x !== m.owner.id); if (m.recipe.consumeOther !== false) t.inv = t.inv.filter(x => x !== m.other.id);
        if (!t.inv.includes(m.recipe.resultItemId)) t.inv.push(m.recipe.resultItemId);
      }];
    }
  }
}
// Variables and object states that no condition ever reads cannot change what is
// possible, so they are left out of the state identity to keep the search small.
const readKeys = new Set(); const readStates = new Set();
const noteCond = c => { if (!c || typeof c !== 'object') return; if (c.left === 'state') readStates.add(c.key); else readKeys.add(c.key); };
for (const sc of Object.values(scenes)) {
  for (const r of sc.logic.rules) (r.conditions || []).forEach(noteCond);
  for (const c of sc.cutscenes?.cutscenes || []) (c.conditions || []).forEach(noteCond);
  for (const d of sc.dialogues) for (const n of d.nodes || []) for (const ch of n.choices || []) { if (typeof ch.condition === 'string') readKeys.add(ch.condition); else noteCond(ch.condition); }
}
const pick = (o, keep) => Object.fromEntries(Object.entries(o).filter(([k]) => keep(k)).sort());
const key = s => JSON.stringify([s.scene, pick(s.vars, k => readKeys.has(k)), Object.fromEntries(Object.entries(s.sv).map(([id, v]) => [id, pick(v, k => readKeys.has(k))])), [...s.inv].sort(), pick(s.os, k => readStates.has(k.split(':')[1])), s.ov, s.used, s.dlg, s.closeUp]);

// --- search ---------------------------------------------------------------------
function bfs(start, goal) {
  const seen = new Map([[key(start), null]]);
  const states = new Map([[key(start), start]]);
  const queue = [start];
  for (let qi = 0; qi < queue.length && seen.size < MAX; qi++) {
    const s = queue[qi]; const sk = key(s);
    if (goal(s)) { const path = []; let k = sk; while (seen.get(k)) { const [p, l] = seen.get(k); path.unshift(l); k = p; } return { state: s, path, explored: seen.size }; }
    for (const [label, apply] of moves(s)) {
      const t = clone(s); const out = apply(t); const l = typeof out === 'string' ? out : label; if (!l) continue;
      const tk = key(t); if (seen.has(tk)) continue;
      seen.set(tk, [sk, l]); queue.push(t); reachedScenes.add(t.scene); t.inv.forEach(i => reachedItems.add(i));
    }
  }
  return { state: null, path: null, explored: seen.size };
}
const reachedScenes = new Set(); const reachedItems = new Set();
const start = initialState();
enterScene(start, opt('start') || settings.defaultSceneId);
reachedScenes.add(start.scene); start.inv.forEach(i => reachedItems.add(i));
let goal = () => false;
if (goalArg) { const [k, v] = goalArg.split('='); goal = s => (s.vars[k] ?? s.sv[s.scene]?.[k]) === parseValue(v); }
if (args.includes('--greedy')) {
  // Progress search: repeatedly take the shortest sequence of actions that gains
  // something never had before (an item, a scene, or a value of a variable that
  // some condition reads), and continue from there. Fast, and it yields a real
  // playable route; if it stops early the remaining puzzle is genuinely stuck
  // or needs an action that gains nothing visible first.
  const facts = s => { const f = [`scene:${s.scene}`, ...s.inv.map(i => `item:${i}`)]; for (const [k, v] of Object.entries(s.vars)) if (readKeys.has(k)) f.push(`v:${k}=${v}`); for (const [sid, o] of Object.entries(s.sv)) for (const [k, v] of Object.entries(o)) if (readKeys.has(k)) f.push(`v:${sid}.${k}=${v}`); for (const [k, v] of Object.entries(s.os)) if (readStates.has(k.split(':')[1])) f.push(`o:${k}=${v}`); for (const [k, v] of Object.entries(s.ov)) f.push(`ov:${k}=${v}`); return f; };
  const known = new Set(facts(start)); let cur = start; let step = 0; let lastScene = start.scene;
  console.log(`== ${start.scene}`);
  while (true) {
    const r = bfs(cur, s => goal(s) || (!s.dlg && !s.closeUp && facts(s).some(f => !known.has(f))));
    if (!r.state) { console.log(`\nSTOPPED in ${cur.scene} after ${step} steps (${r.explored} states). Inventory: ${cur.inv.join(', ')}`); break; }
    r.path.forEach(l => console.log(`${String(++step).padStart(4)}. ${l}`));
    const gained = facts(r.state).filter(f => !known.has(f)); gained.forEach(f => known.add(f));
    console.log(`        ↳ gained ${gained.join(', ')}`);
    cur = r.state;
    if (cur.scene !== lastScene) { console.log(`\n== ${cur.scene}`); lastScene = cur.scene; }
    if (goal(cur)) { console.log('\nGOAL REACHED'); break; }
  }
} else if (args.includes('--chain')) {
  // Scene by scene: from the current state find the nearest state that is in a
  // scene not yet visited (or meets the goal), then continue from that state.
  let cur = start; const visited = new Set([start.scene]); let step = 0;
  while (true) {
    const r = bfs(cur, s => goal(s) || (!visited.has(s.scene) && !s.dlg));
    if (!r.state) { console.log(`\nSTUCK in ${cur.scene} after ${step} steps (${r.explored} states explored${r.explored >= MAX ? ', capped' : ''}). Inventory: ${cur.inv.join(', ')}`); break; }
    console.log(`\n== ${cur.scene} → ${goal(r.state) ? 'GOAL' : r.state.scene} (${r.path.length} steps, ${r.explored} states)`);
    r.path.forEach(l => console.log(`${String(++step).padStart(4)}. ${l}`));
    if (goal(r.state)) { console.log('\nGOAL REACHED'); break; }
    visited.add(r.state.scene); cur = r.state;
  }
} else if (goalArg) {
  const r = bfs(start, goal);
  if (r.state) { console.log(`GOAL REACHED in ${r.path.length} steps (${r.explored} states explored)`); r.path.forEach((l, i) => console.log(`${String(i + 1).padStart(3)}. ${l}`)); }
  else console.log(`GOAL NOT REACHED (${r.explored} states explored)`);
} else bfs(start, () => false);
console.log(`\nScenes reached: ${[...reachedScenes].join(', ')}`);
const allItems = (pd.inventory || []).map(i => i.id);
console.log(`Items never obtained: ${allItems.filter(i => !reachedItems.has(i)).join(', ') || 'none'}`);
if (args.includes('--rules')) {
  for (const [sid, sc] of Object.entries(scenes)) { const dead = sc.logic.rules.filter(r => !firedRules.has(`${sid}:${r.id}`)).map(r => r.id); if (dead.length) console.log(`Rules never fired in ${sid}: ${dead.join(', ')}`); }
}
if (warnings.size) console.log(`\nWarnings:\n- ${[...warnings].join('\n- ')}`);
