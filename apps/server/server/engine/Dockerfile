# The headless engine for paged.server (ADR 953): core's `paged` binary serving
# `paged engine-serve` on 8080, attached to the EngineObject Durable Object as
# a Cloudflare Container. Built from the in-repo engine (`engine/core`) at the
# checked-out revision of this repository.
#
# The build context is the REPOSITORY ROOT (Dockerfile.dockerignore beside
# this file keeps build outputs and node_modules out of it). `paged` is a
# member of the Cargo workspace engine/core/Cargo.toml, whose other members
# lie under modules/ and platform/shared/ too (PM-0017), and Cargo reads every
# member's manifest before it builds one crate: the build stage therefore
# copies all three trees, at the places they have in the repository.
# tooling/ci/engine-workspace-paths.test.mjs holds the COPY lines to the
# workspace. Build with:
#
#   docker build -f apps/server/server/engine/Dockerfile -t paged-engine .
#
# (run from the repository root). .github/workflows/server-engine-image.yml
# builds the image and exports a PDF through it. The final stage holds the
# binary and nothing else of the build.
FROM rust:1.99.1-bookworm AS build
WORKDIR /src
COPY engine/core engine/core
COPY modules modules
COPY platform/shared platform/shared
WORKDIR /src/engine/core
# The profile npm ships (docs/adr/PM-0021): release's code, stripped.
RUN cargo build --locked --profile cli-dist -p paged-cli --bin paged

FROM debian:bookworm-slim
RUN useradd --system --uid 10001 paged
COPY --from=build /src/engine/core/target/cli-dist/paged /usr/local/bin/paged
USER paged
EXPOSE 8080
ENTRYPOINT ["paged", "engine-serve", "--bind", "0.0.0.0", "--port", "8080"]
