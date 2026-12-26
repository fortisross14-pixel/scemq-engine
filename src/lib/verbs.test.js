import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { nextSelectedVerb, verbLabel, verbPhrase } from './verbs.js';

test('verb phrases read as natural English', () => {
  assert.equal(verbPhrase('walk', 'Stamp Station'), 'Walk to Stamp Station');
  assert.equal(verbPhrase('look', 'Gus'), 'Look at Gus');
  assert.equal(verbPhrase('talk', 'Gus'), 'Talk to Gus');
  assert.equal(verbPhrase('pickUp'), 'Pick up');
  assert.equal(verbLabel('polish'), 'Polish');
  assert.equal(verbLabel(''), 'Walk to');
});

test('clicking the selected verb again returns to the default verb', () => {
  assert.equal(nextSelectedVerb('walk', 'open', 'walk'), 'open');
  assert.equal(nextSelectedVerb('open', 'open', 'walk'), 'walk');
  assert.equal(nextSelectedVerb('open', 'look', 'walk'), 'look');
});

test('image-backed buttons still show hover and selected states', async () => {
  const css = await readFile(new URL('../styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.runtime-ui-element\.has-skin\.active \.runtime-ui-skin-image\{/);
  assert.match(css, /\.runtime-ui-element\.has-skin:not\(\.dimmed\):hover \.runtime-ui-skin-image\{/);
});

test('Escape cancels the selected verb and item once nothing else is open', async () => {
  const source = await readFile(new URL('../components/RuntimePlayer.jsx', import.meta.url), 'utf8');
  assert.match(source, /if\(!dismissSpeech\(\)\)cancelSelection\(\)/);
});

test('the widest speech line stays inside a 1280px viewport', async () => {
  const { speechScreenPosition } = await import('./speech.js');
  const left = speechScreenPosition({ x: 0, y: 300 }, { x: 0, y: 0 }, 1, { width: 1280, height: 600 });
  assert.ok(left.x - 460 / 2 >= 10);
});
