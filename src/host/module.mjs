// Loading a screen module and the callback mechanics shared by all import
// namespaces. Environment-neutral: no Node or DOM APIs.
//
// An import provider is { namespace, bind(guest) -> { importName: fn } }.
// Providers whose namespace the module doesn't import are not bound, so
// optional namespaces (simrail_ui_v1 for evc) cost nothing.

// Access to the instantiated module's memory, allocator and function table.
export class Guest {
  instance = null;

  get exports() { return this.instance.exports; }
  get memory() { return this.instance.exports.memory; }
  bytes() { return new Uint8Array(this.memory.buffer); }
  string(ptr, len) { return new TextDecoder().decode(this.bytes().subarray(ptr, ptr + len)); }
  view(ptr, len) { return this.bytes().subarray(ptr, ptr + len); }
  setU32(addr, value) { new DataView(this.memory.buffer).setUint32(addr, value, true); }
  fn(index) { return this.exports.__indirect_function_table.get(index); }

  // Copy bytes into a guest allocation (alloc_mem); the caller frees it.
  copyIn(data) {
    const ptr = this.exports.alloc_mem(Math.max(data.length, 1));
    this.bytes().set(data, ptr);
    return ptr;
  }
  free(ptr) { this.exports.free_mem(ptr); }
}

// A one-shot future registered by the guest as (fn, cancel_fn, fulfiller).
// fire() clears the slot before calling, because the guest re-registers
// from inside the callback.
export class Callback {
  fn = 0; cancelFn = 0; fulfiller = 0; pending = false;

  set(fn, cancelFn, fulfiller) { Object.assign(this, { fn, cancelFn, fulfiller, pending: true }); }

  fire(guest, ...args) {
    if (!this.pending) return false;
    this.pending = false;
    guest.fn(this.fn)(this.fulfiller, ...args);
    return true;
  }

  // Tell the guest the future will never complete (cancel_fn).
  cancel(guest) {
    if (!this.pending) return false;
    this.pending = false;
    if (this.cancelFn) guest.fn(this.cancelFn)(this.fulfiller);
    return true;
  }
}

// Compile (if needed) and instantiate a module with the given providers.
// onCall(ns, name, args, guest) sees every import call before it runs; imports no
// provider implements return 0 and are reported once via onMissing.
export async function instantiate(source, providers, { onCall, onMissing } = {}) {
  const module = source instanceof WebAssembly.Module ? source : await WebAssembly.compile(source);
  const guest = new Guest();
  const declared = WebAssembly.Module.imports(module);
  const namespaces = new Set(declared.map(i => i.module));
  const bound = {};
  for (const p of providers) {
    if (namespaces.has(p.namespace)) bound[p.namespace] = { ...bound[p.namespace], ...p.bind(guest) };
  }

  const imports = {};
  for (const { module: ns, name, kind } of declared) {
    if (kind !== 'function') throw new Error(`unexpected import kind ${kind} for ${ns}.${name}`);
    let impl = bound[ns]?.[name];
    if (!impl) {
      onMissing?.(ns, name);
      impl = () => 0;
    }
    imports[ns] ??= {};
    imports[ns][name] = onCall ? (...args) => { onCall(ns, name, args, guest); return impl(...args); } : impl;
  }
  guest.instance = await WebAssembly.instantiate(module, imports);
  return { guest, module, namespaces };
}

// Run the module's start-up exports: _initialize() then init().
export function start(guest) {
  const ex = guest.exports;
  ex._initialize?.();
  return ex.init(...Array(ex.init.length).fill(0));
}
