// Browser FileSource (see src/host/screen.mjs). read_file is synchronous, so
// a file not yet cached is fetched with a synchronous XHR, then cached
// (missing files as null). The paths a module read are kept in localStorage,
// and preload() fetches them in parallel on the next load.
export class HttpFileSource {
  #cache = new Map();

  // Files of one module (server/assets.mjs resolves its roots).
  constructor(module, base = '/game/file/') {
    this.base = `${base}${encodeURIComponent(module)}/`;
    this.key = `cabview.files:${this.base}`;
  }

  url(path) { return this.base + path.split('/').map(encodeURIComponent).join('/'); }

  // shortcut: the first load of a module in a browser fetches its files one by
  // one (dragon2: 217, ~3.8 s at 10 ms latency); ship a list if that matters.
  async preload() {
    let paths = [];
    try { paths = JSON.parse(localStorage.getItem(this.key)) ?? []; } catch {}
    await Promise.all(paths.map(async p => {
      const r = await fetch(this.url(p));
      this.#cache.set(p, r.ok ? new Uint8Array(await r.arrayBuffer()) : null);
    }));
  }

  read(path) {
    if (!this.#cache.has(path)) {
      this.#cache.set(path, this.#fetchSync(path));
      try { localStorage.setItem(this.key, JSON.stringify([...this.#cache.keys()])); } catch {}
    }
    return this.#cache.get(path);
  }

  // Synchronous binary GET: responseType can't be set on sync XHR, so read
  // the body as x-user-defined text (one char per byte).
  #fetchSync(path) {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', this.url(path), false);
    xhr.overrideMimeType('text/plain; charset=x-user-defined');
    xhr.send();
    if (xhr.status !== 200) return null;
    const text = xhr.responseText, out = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 0xff;
    return out;
  }
}
