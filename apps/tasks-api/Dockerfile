FROM rust:1-slim AS build
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY apps/tasks-api apps/tasks-api
# The workspace also lists the command-line app; cargo needs its files to read the workspace.
COPY apps/prefill-cli apps/prefill-cli
RUN cargo build --release -p tasks-api

FROM debian:stable-slim
# CA certificates: the error reporter (and anything else that calls out over HTTPS) needs them.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --system --uid 10001 app
COPY --from=build /src/target/release/tasks-api /usr/local/bin/tasks-api
USER app
EXPOSE 8080
CMD ["tasks-api"]
