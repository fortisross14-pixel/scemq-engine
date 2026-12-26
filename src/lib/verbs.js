// Player-facing verb wording and selection rules, shared by the runtime.
export const VERB_LABELS = {
  walk: 'Walk to', look: 'Look at', talk: 'Talk to', pickUp: 'Pick up',
  use: 'Use', give: 'Give', open: 'Open', close: 'Close', push: 'Push', pull: 'Pull'
};

export function verbLabel(verb = 'walk') {
  const key = verb || 'walk';
  return VERB_LABELS[key] || `${key[0].toUpperCase()}${key.slice(1)}`;
}

export function verbPhrase(verb, target = '') {
  return target ? `${verbLabel(verb)} ${target}` : verbLabel(verb);
}

// Clicking the selected verb a second time puts the player back on the default verb.
export function nextSelectedVerb(current, clicked, defaultVerb = 'walk') {
  const next = clicked || defaultVerb;
  return next === current ? defaultVerb : next;
}
