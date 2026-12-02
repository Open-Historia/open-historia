# The pinned toolchain the shipped flag creator WebAssembly is built with
# (scripts/flagcraft/build-wasm.mjs). Rust 1.99.1 by image digest, the wasm32 target and
# wasm-bindgen-cli at the exact version of the wasm-bindgen crate in Cargo.lock.
FROM rust:1.99.1-slim@sha256:f6c4a35d21dbb3c89d7a8d056c193e94fc09037f2b58dd858b09c39a47dd02d7
RUN rustup target add wasm32-unknown-unknown \
 && cargo install wasm-bindgen-cli --version 0.2.130 --locked \
 && rm -rf /usr/local/cargo/registry
