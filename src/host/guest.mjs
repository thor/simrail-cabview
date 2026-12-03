// A loaded SimRail screen module (the "guest") and the one-shot futures it
// hands to the host. Environment-neutral: no Node or DOM APIs.

// A callback the guest registered as (fn, cancel, fulfiller): fn and cancel
// are function-table indices, fulfiller is passed back as their first argument.
// One-shot: the guest registers a new one after each call.
export class Future {
  constructor(guest, fn, cancel, fulfiller) {
    Object.assign(this, { guest, fn, cancelFn: cancel, fulfiller, settled: false });
  }

  resolve(...args) {
    if (this.settled) return;
    this.settled = true;
    this.guest.call(this.fn, this.fulfiller, ...args);
  }

  // Tell the guest the future will never complete (cancel_fn, if it gave one).
  cancel() {
    if (this.settled) return;
    this.settled = true;
    if (this.cancelFn) this.guest.call(this.cancelFn, this.fulfiller);
  }
}

export class Guest {
  // name: label for logs. ABI implementations get the Guest before it is
  // instantiated and only touch its memory from inside calls.
  constructor(name = 'guest') {
    this.name = name;
    this.instance = undefined;
  }

  // namespaces: { 'simrail_base_v1': { debug_print(ptr, len) {...}, ... }, ... }
  // Imports nobody implements return 0 and are reported through onMissing.
  // trace(ns, name, args), if given, sees every import call before it runs.
  async instantiate(module, namespaces, { trace, onMissing = () => {} } = {}) {
    if (!(module instanceof WebAssembly.Module)) module = await WebAssembly.compile(module);
    this.module = module;
    const imports = {};
    for (const { module: ns, name, kind } of WebAssembly.Module.imports(module)) {
      if (kind !== 'function') throw new Error(`${this.name}: unexpected import kind ${kind} for ${ns}.${name}`);
      const impl = namespaces[ns]?.[name];
      const fn = impl ?? ((...args) => { onMissing(ns, name, args); return 0; });
      (imports[ns] ??= {})[name] = trace ? (...args) => { trace(ns, name, args); return fn(...args); } : fn;
    }
    this.instance = await WebAssembly.instantiate(module, imports);
    return this;
  }

  // _initialize() then init(), as the game does.
  start() {
    this.exports._initialize?.();
    return this.exports.init(...Array(this.exports.init.length).fill(0));
  }

  get exports() { return this.instance.exports; }
  get buffer() { return this.exports.memory.buffer; }
  bytes() { return new Uint8Array(this.buffer); }
  view() { return new DataView(this.buffer); }
  str(ptr, len) { return new TextDecoder().decode(this.bytes().subarray(ptr, ptr + len)); }
  copyOut(ptr, len) { return this.bytes().slice(ptr, ptr + len); }
  // A view into guest memory, valid only until the guest runs again.
  sub(ptr, len) { return this.bytes().subarray(ptr, ptr + len); }

  // Copy bytes into guest memory (alloc_mem); the caller or guest frees it.
  copyIn(data) {
    const ptr = this.exports.alloc_mem(Math.max(data.length, 1));
    this.bytes().set(data, ptr);
    return ptr;
  }

  // Run f(ptr, len) with a temporary guest copy of data.
  withCopy(data, f) {
    const ptr = this.copyIn(data);
    try { return f(ptr, data.length); } finally { this.exports.free_mem(ptr); }
  }

  call(index, ...args) { return this.exports.__indirect_function_table.get(index)(...args); }
  future(fn, cancel, fulfiller) { return new Future(this, fn, cancel, fulfiller); }
}
