#!/bin/sh
# Entrypoint of the `tests` container: installs the workspace's dependencies into the
# container's own node_modules volume when package-lock.json changed, then runs the command.
#
# Why: the host's node_modules may hold binaries for another platform, so the container keeps
# its own. Running `npm ci` only when the lockfile changed keeps a test run quick.
set -eu

lockfile_stamp=/repo/node_modules/.package-lock.sha256

current_lockfile_hash() {
  sha256sum /repo/package-lock.json | cut -d' ' -f1
}

dependencies_are_current() {
  if [ ! -f "$lockfile_stamp" ]; then
    return 1
  fi
  [ "$(cat "$lockfile_stamp")" = "$(current_lockfile_hash)" ]
}

install_dependencies() {
  echo "Installing dependencies (package-lock.json changed)..." >&2
  # The image already has Playwright's browsers.
  PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci --no-audit --no-fund --loglevel=error >&2
  current_lockfile_hash > "$lockfile_stamp"
}

mkdir -p "$HOME"
if ! dependencies_are_current; then
  install_dependencies
fi

exec "$@"
