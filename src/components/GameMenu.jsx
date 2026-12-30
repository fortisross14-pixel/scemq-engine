import React, { useState } from 'react';

// Small in-game menu for the published game: back to the title, save, and the
// version with a check for a newer one.
export default function GameMenu({ onTitle, onSave }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const current = window.SCEMQ_VERSION || { version: 'local', date: '' };
  async function checkVersion() {
    setNote('Checking…');
    try {
      const latest = await (await fetch(`version.json?t=${Date.now()}`, { cache: 'no-store' })).json();
      if (latest.version === current.version) { setNote('You have the newest version.'); return; }
      setNote(`Version ${latest.version} is out.`);
      if (window.confirm(`Version ${latest.version} is out. Load it now? Anything since your last save is lost.`)) window.location.replace(`${window.location.pathname}?v=${encodeURIComponent(latest.version)}`);
    } catch { setNote('No connection, so I could not check.'); }
  }
  const title = () => { if (!onSave || window.confirm('Return to the title screen? Progress since your last save will be lost.')) { setOpen(false); onTitle?.(); } };
  return <>
    <button className="runtime-standalone-menu" onClick={() => { setNote(''); setOpen(true); }}>Menu</button>
    {open && <div className="game-menu-layer" onClick={() => setOpen(false)}><div className="game-menu" role="dialog" aria-label="Menu" onClick={e => e.stopPropagation()}>
      <button onClick={() => setOpen(false)}>Continue</button>
      {onSave && <button onClick={() => { setOpen(false); onSave(); }}>Save game</button>}
      <button onClick={title}>Title screen</button>
      <button onClick={checkVersion}>Look for a newer version</button>
      <p>{note || `Version ${current.version}${current.date ? `, ${current.date}` : ''}`}</p>
    </div></div>}
  </>;
}
