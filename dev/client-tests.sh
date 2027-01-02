#!/usr/bin/env bash
# Runs the client's Vitest: dev/client-tests.sh [Vitest arguments]
#
# Why a container: the browser tests keep every core busy, and on a shared machine they must
# not slow other services down. The `unit` service has the lowest CPU share there is, so it
# gives way to other containers and system services. `nice` doesn't do that: it orders
# processes within one control group, and Docker's containers are in another one than a
# terminal's. The image also has the system libraries WebKit needs.
set -euo pipefail

repo_dir="$(cd "$(dirname "$0")/.." && pwd)"

is_inside_container() {
  [ -f /.dockerenv ] || [ -f /run/.containerenv ]
}

# CI's runners do nothing else, and have the browsers installed.
should_run_here() {
  [ "${CI:-false}" = "true" ] || is_inside_container
}

# A stopped Docker still counts: the run then fails instead of quietly taking the whole CPU.
has_docker() {
  docker compose version >/dev/null 2>&1
}

run_here() {
  cd "$repo_dir/client"
  exec npx vitest run "$@"
}

# A worktree's git data lives in the main checkout, outside the mounted folder. Vitest's
# `--changed` needs it, at the path the worktree names.
git_data_dir() {
  git -C "$repo_dir" rev-parse --path-format=absolute --git-common-dir
}

# The container mounts a volume here; without the folder, Docker creates it owned by root and a
# later `npm ci` on the host fails.
prepare_node_modules_mount_point() {
  mkdir -p "$repo_dir/node_modules"
}

run_in_container() {
  local git_dir
  git_dir="$(git_data_dir)"
  exec "$repo_dir/dev/compose" --progress quiet run \
    --rm \
    --build \
    --no-deps \
    --user "$(id -u):$(id -g)" \
    --volume "$git_dir:$git_dir:ro" \
    unit dev/client-tests.sh "$@"
}

if should_run_here; then
  run_here "$@"
elif has_docker; then
  prepare_node_modules_mount_point
  run_in_container "$@"
else
  echo "Docker isn't installed: running the browser tests here, at normal priority." >&2
  run_here "$@"
fi
