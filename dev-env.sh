# Optional: keep Rust and build caches off the system volume.
ROOT_BUILD="${MARGIN_BUILD:-}"
if [[ -n "$ROOT_BUILD" && -d "$ROOT_BUILD/cargo/bin" ]]; then
  export RUSTUP_HOME="$ROOT_BUILD/rustup" CARGO_HOME="$ROOT_BUILD/cargo"
  export CARGO_TARGET_DIR="$ROOT_BUILD/target"
  export PATH="$CARGO_HOME/bin:$PATH"
  export CARGO_NET_RETRY=5 CARGO_HTTP_TIMEOUT=90
fi
export MACOSX_DEPLOYMENT_TARGET=14.0
if [[ -n "${https_proxy:-}" ]]; then export CARGO_HTTP_PROXY="${CARGO_HTTP_PROXY:-$https_proxy}"; fi
