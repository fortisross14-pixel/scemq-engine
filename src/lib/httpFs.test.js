import test from 'node:test';
import assert from 'node:assert/strict';
import { createHttpRoot, openHttpProject } from './httpFs.js';

function fakeFetch(files) {
  const calls = [];
  const fn = async (url) => {
    calls.push(url);
    if (!(url in files)) return { ok: false, status: 404 };
    const body = files[url];
    return { ok: true, status: 200, blob: async () => new Blob([body]), json: async () => JSON.parse(body) };
  };
  fn.calls = calls;
  return fn;
}

test('http root mirrors the folder tree and fetches files lazily', async () => {
  const fetcher = fakeFetch({ 'https://x/game/scenes/scene1/a%20b.json': '{"ok":1}' });
  const root = createHttpRoot('https://x/game', ['scenes/scene1/a b.json'], fetcher);
  const scenes = await root.getDirectoryHandle('scenes');
  const scene1 = await scenes.getDirectoryHandle('scene1');
  const names = [];
  for await (const [name, handle] of scene1.entries()) names.push(`${handle.kind}:${name}`);
  assert.deepEqual(names, ['file:a b.json']);
  assert.equal(fetcher.calls.length, 0);
  const file = await (await scene1.getFileHandle('a b.json')).getFile();
  assert.deepEqual(JSON.parse(await file.text()), { ok: 1 });
  await (await scene1.getFileHandle('a b.json')).getFile();
  assert.equal(fetcher.calls.length, 1, 'second read is cached');
});

test('missing entries throw unless created, and writes stay in memory', async () => {
  const root = createHttpRoot('https://x/game/', [], fakeFetch({}));
  await assert.rejects(() => root.getDirectoryHandle('project'));
  await assert.rejects(() => root.getFileHandle('x.json'));
  const dir = await root.getDirectoryHandle('project', { create: true });
  const handle = await dir.getFileHandle('x.json', { create: true });
  const writable = await handle.createWritable();
  await writable.write('{"a":2}');
  await writable.close();
  const again = await (await root.getDirectoryHandle('project')).getFileHandle('x.json');
  assert.equal(await (await again.getFile()).text(), '{"a":2}');
});

test('openHttpProject reads files.json', async () => {
  const root = await openHttpProject('https://x/g', fakeFetch({ 'https://x/g/files.json': '["scemq.project.json"]', 'https://x/g/scemq.project.json': '{}' }));
  assert.equal(await (await (await root.getFileHandle('scemq.project.json')).getFile()).text(), '{}');
});
