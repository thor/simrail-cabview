// Embeds web/ and src/ (the pages and the shared host code, tests left out)
// and the release version from package.json (release-please bumps only that).
use std::fmt::Write;
use std::path::Path;

fn main() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..").canonicalize().unwrap();
    let mut files = String::from("pub static FILES: &[(&str, &[u8])] = &[\n");
    for dir in ["web", "src"] {
        println!("cargo:rerun-if-changed={}", root.join(dir).display());
        walk(&root, &root.join(dir), &mut files);
    }
    files.push_str("];\n");
    std::fs::write(Path::new(&std::env::var("OUT_DIR").unwrap()).join("static_files.rs"), files).unwrap();

    let package = root.join("package.json");
    println!("cargo:rerun-if-changed={}", package.display());
    // The first "version" key is the package's (no serde_json as a build dependency).
    let text = std::fs::read_to_string(package).unwrap();
    let version = text.split("\"version\"").nth(1).and_then(|s| s.split('"').nth(1)).unwrap();
    println!("cargo:rustc-env=CABVIEW_VERSION={version}");
}

fn walk(root: &Path, dir: &Path, out: &mut String) {
    let mut entries: Vec<_> = std::fs::read_dir(dir).unwrap().map(|e| e.unwrap().path()).collect();
    entries.sort();
    for path in entries {
        if path.is_dir() {
            walk(root, &path, out);
        } else if !path.file_name().unwrap().to_string_lossy().contains(".test.") {
            let url = path.strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/");
            writeln!(out, "    ({url:?}, include_bytes!({:?})),", path.display().to_string()).unwrap();
        }
    }
}
