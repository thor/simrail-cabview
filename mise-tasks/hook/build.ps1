#MISE description="Build the proxy runtime DLL and its offline harness (cargo, MSVC toolchain)"
#MISE dir="native/runtime-proxy"
cargo build --release
if ($LASTEXITCODE) { exit $LASTEXITCODE }
cargo build --release --examples
exit $LASTEXITCODE
