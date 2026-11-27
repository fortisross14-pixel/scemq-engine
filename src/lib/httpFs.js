// A read-only stand-in for the File System Access API, backed by static files
// served over HTTP. It lets the published player load a game folder from a web
// server exactly as the editor loads it from disk. Writes (migrations, missing
// defaults) stay in memory for the session and never reach the server.

class MemoryWritable {
  constructor(entry) { this.entry = entry; this.parts = []; }
  async write(data) { this.parts.push(data); }
  async close() { this.entry.blob = new Blob(this.parts); this.entry.fetched = true; }
}

class HttpFileHandle {
  constructor(name, entry) { this.kind = 'file'; this.name = name; this.entry = entry; }
  async getFile() {
    const entry = this.entry;
    if (!entry.fetched) {
      if (!entry.pending) {
        entry.pending = (entry.fetcher || fetch)(entry.url).then(async (response) => {
          if (!response.ok) throw new Error(`Could not load ${entry.url} (${response.status})`);
          entry.blob = await response.blob();
          entry.fetched = true;
        }).finally(() => { entry.pending = null; });
      }
      await entry.pending;
    }
    return new File([entry.blob], this.name, { type: entry.blob.type });
  }
  async createWritable() { return new MemoryWritable(this.entry); }
}

class HttpDirectoryHandle {
  constructor(name, node, baseUrl, fetcher) {
    this.kind = 'directory'; this.name = name; this.node = node; this.baseUrl = baseUrl; this.fetcher = fetcher;
  }
  childUrl(name) { return `${this.baseUrl}${encodeURIComponent(name)}`; }
  async getDirectoryHandle(name, options = {}) {
    let child = this.node.dirs.get(name);
    if (!child) {
      if (!options.create) throw new DOMException(`${name} not found`, 'NotFoundError');
      child = emptyNode();
      this.node.dirs.set(name, child);
    }
    return new HttpDirectoryHandle(name, child, `${this.childUrl(name)}/`, this.fetcher);
  }
  async getFileHandle(name, options = {}) {
    let entry = this.node.files.get(name);
    if (!entry) {
      if (!options.create) throw new DOMException(`${name} not found`, 'NotFoundError');
      entry = { url: '', fetched: true, blob: new Blob([]) };
      this.node.files.set(name, entry);
    }
    if (!entry.url && !entry.fetched) entry.url = this.childUrl(name);
    entry.fetcher = this.fetcher;
    return new HttpFileHandle(name, entry);
  }
  async removeEntry(name) { this.node.files.delete(name); this.node.dirs.delete(name); }
  async *entries() {
    for (const name of this.node.dirs.keys()) yield [name, await this.getDirectoryHandle(name)];
    for (const name of this.node.files.keys()) yield [name, await this.getFileHandle(name)];
  }
  async *keys() { for await (const [name] of this.entries()) yield name; }
  async *values() { for await (const [, handle] of this.entries()) yield handle; }
  [Symbol.asyncIterator]() { return this.entries(); }
}

function emptyNode() { return { dirs: new Map(), files: new Map() }; }

/**
 * Build a directory handle from a list of relative file paths.
 * @param {string} baseUrl folder URL, with or without a trailing slash
 * @param {string[]} paths e.g. ['scemq.project.json', 'scenes/scene1/scene.meta.scene1.json']
 */
export function createHttpRoot(baseUrl, paths, fetcher) {
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const root = emptyNode();
  for (const raw of paths) {
    const parts = String(raw).replace(/^\.?\//, '').split('/').filter(Boolean);
    if (!parts.length) continue;
    let node = root;
    for (const dir of parts.slice(0, -1)) {
      if (!node.dirs.has(dir)) node.dirs.set(dir, emptyNode());
      node = node.dirs.get(dir);
    }
    node.files.set(parts[parts.length - 1], { url: `${base}${parts.map(encodeURIComponent).join('/')}`, fetched: false });
  }
  return new HttpDirectoryHandle('', root, base, fetcher);
}

/** Load `<baseUrl>/files.json` (an array of relative paths) and return a root handle. */
export async function openHttpProject(baseUrl, fetcher = fetch) {
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const response = await fetcher(`${base}files.json`);
  if (!response.ok) throw new Error(`Could not load the game file list (${response.status}).`);
  const paths = await response.json();
  return createHttpRoot(base, paths, fetcher);
}
