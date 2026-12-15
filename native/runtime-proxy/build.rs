// Every export of the original runtime (exports.txt, from
// `python -I tools/pe_exports.py libsimrailwasmruntime.dll`) becomes a
// `jmp [ORIG + 8*i]` thunk into libsimrailwasmruntime_orig.dll, except those
// src/lib.rs implements. ORIG is filled in DllMain with GetProcAddress.
// (link.exe 14.4x rejects `name=dll.name` forwarders in .def and /EXPORT.)
const IMPLEMENTED: &[&str] = &[
    "SimrailWasmRuntime_ExecutionEngine_createModule",
    "SimrailWasmRuntime_ExecutionEnvironment_createBus",
    "SimrailWasmRuntime_BusNamespace_add",
    "SimrailWasmRuntime_BusRouter__destroy",
    "SimrailWasmRuntime_BusRouter_createSocket",
    "SimrailWasmRuntime_ExecutionEnvironment_instantiate",
    "SimrailWasmRuntime_Instance__destroy",
    "SimrailWasmRuntime_Instance_requestFrame",
    "SimrailWasmRuntime_ExecutionEnvironment_run",
];

fn main() {
    println!("cargo:rerun-if-changed=exports.txt");
    println!("cargo:rerun-if-changed=build.rs");
    let names: Vec<String> = std::fs::read_to_string("exports.txt").unwrap()
        .lines().map(|l| l.trim().to_string()).filter(|l| !l.is_empty()).collect();
    let mut asm = String::new();
    for (i, name) in names.iter().enumerate() {
        if IMPLEMENTED.contains(&name.as_str()) { continue; }
        asm += &format!(".globl {name}\n{name}:\n jmp qword ptr [rip + {{orig}} + {}]\n", 8 * i);
        println!("cargo:rustc-link-arg-cdylib=/EXPORT:{name}");
    }
    let out = std::path::Path::new(&std::env::var("OUT_DIR").unwrap()).to_path_buf();
    std::fs::write(out.join("thunks.s"), asm).unwrap();
    let list: Vec<String> = names.iter().map(|n| format!("{n:?}")).collect();
    std::fs::write(out.join("names.rs"), format!("pub const NAMES: [&str; {}] = [{}];\n", names.len(), list.join(", "))).unwrap();
}
