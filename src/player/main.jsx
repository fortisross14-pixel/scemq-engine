import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import RuntimePlayer from '../components/RuntimePlayer.jsx';
import { openHttpProject } from '../lib/httpFs.js';
import { loadProject, loadProjectBundle, loadSceneBundle } from '../lib/projectFs.js';
import { openSaveStore } from '../lib/saveStore.js';
import { normalizeDialogueConfig } from '../lib/dialogue.js';
import '@fontsource/berkshire-swash/latin-400.css';
import '../styles.css';

// Standalone web player: loads the game folder published next to this page
// (game/files.json lists every file) and goes straight to its title screen.
const GAME_URL = new URL(window.SCEMQ_GAME_URL || 'game/', window.location.href).href;

function normalizeLoadedScene(loaded, characters) {
  const validIds = new Set(characters.map(c => c.id));
  const objects = loaded.objects.map(o => o.type === 'character' && !validIds.has(o.character?.characterId) ? { ...o, character: { ...o.character, characterId: '' } } : o);
  const dialogues = loaded.dialogues.filter(d => validIds.has(d.characterId)).map(d => normalizeDialogueConfig(d, characters));
  return { ...loaded, objects, dialogues };
}

function startSceneRef(project, settings) {
  const scenes = project.scenes || [];
  const title = scenes.find(s => s.id === settings?.titleSceneId) || scenes.find(s => s.sceneType === 'title' || s.id === 'scene0');
  const first = scenes.find(s => s.id === settings?.defaultSceneId) || scenes.find(s => s.sceneType !== 'title' && s.id !== 'scene0') || scenes[0];
  return title || first;
}

// Testing aid: play.html?scene=scene3 opens straight into a scene.
function requestedScene(project) {
  const id = new URLSearchParams(window.location.search).get('scene');
  return id ? (project.scenes || []).find(s => s.id === id) : null;
}

function Player() {
  const [state, setState] = useState({ status: 'loading' });
  const [session, setSession] = useState(0);
  const [saveFailed, setSaveFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const root = await openHttpProject(GAME_URL);
      const project = await loadProject(root);
      await openSaveStore(project.id, { onStatus: ok => setSaveFailed(!ok) });
      const projectData = await loadProjectBundle(root, project);
      if (projectData.settings?.title) document.title = projectData.settings.title;
      const loadScene = async ref => normalizeLoadedScene(await loadSceneBundle(root, ref), projectData.characters || []);
      if (!cancelled) setState({ status: 'ready', project, projectData, loadScene, start: requestedScene(project) || startSceneRef(project, projectData.settings) });
    })().catch(error => { if (!cancelled) setState({ status: 'error', message: error.message }); });
    return () => { cancelled = true; };
  }, []);
  if (state.status === 'loading') return <div className="player-message">Loading…</div>;
  if (state.status === 'error') return <div className="player-message">The game could not load: {state.message}</div>;
  return <>{saveFailed && <div className="player-save-warning">This browser refused to save the game. Progress will be lost when you close the page.</div>}<RuntimePlayer key={session} standalone project={state.project} projectData={state.projectData} initialScene={state.start} loadScene={state.loadScene} onClose={() => setSession(s => s + 1)} /></>;
}

ReactDOM.createRoot(document.getElementById('root')).render(<Player />);
