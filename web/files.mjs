// Browser FileSource (see src/host/screen.mjs). read_file is synchronous, so
// files are fetched before the module starts; anything not preloaded falls
// back to a synchronous XHR.
export class HttpFileSource {
  #cache = new Map();
  misses = [];

  // Files of one module (server/assets.mjs resolves its roots).
  constructor(module, base = '/game/file/') { this.base = `${base}${encodeURIComponent(module)}/`; }

  url(path) { return this.base + path.split('/').map(encodeURIComponent).join('/'); }

  // Fetch the listed paths into the cache (missing files are cached as null).
  async preload(paths) {
    await Promise.all(paths.map(async p => {
      const r = await fetch(this.url(p));
      this.#cache.set(p, r.ok ? new Uint8Array(await r.arrayBuffer()) : null);
    }));
  }

  read(path) {
    if (!this.#cache.has(path)) {
      this.misses.push(path);
      console.warn(`read_file not preloaded, fetching synchronously: ${path}`);
      this.#cache.set(path, this.#fetchSync(path));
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
