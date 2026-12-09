#!/usr/bin/env bash
# Tests for `up`'s companion plugin build (ensure_plugin_build_current in dev/lib/suites.sh): it
# builds when plugin/dist is missing or its sources changed, and skips an unchanged build. The
# build itself is a stub, run against a scratch repository.
# Run by `dev/run test unit` (in the runner); also runnable on the host: bash dev/tests/plugin-build-stamp.sh
set -euo pipefail

TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
REAL_DEV_DIR="$(cd "$TESTS_DIR/.." && pwd -P)"
SCRATCH_ROOT="$(mktemp -d)"
trap 'rm -rf "$SCRATCH_ROOT"' EXIT

FAILURES=0
BUILD_COUNT=0

# dev/run's libraries, pointed at a scratch repository, with the runner replaced by a stub that
# does what build.mjs does to plugin/dist: empties it and writes the single file.
load_dev_libraries() {
  DEV_DIR="$REAL_DEV_DIR"
  REPO_ROOT="$SCRATCH_ROOT/repo"
  # shellcheck source=dev/lib/common.sh
  source "$REAL_DEV_DIR/lib/common.sh"
  # shellcheck source=dev/lib/seed-cache.sh
  source "$REAL_DEV_DIR/lib/seed-cache.sh"
  # shellcheck source=dev/lib/suites.sh
  source "$REAL_DEV_DIR/lib/suites.sh"
  run_in_runner() {
    BUILD_COUNT=$((BUILD_COUNT + 1))
    rm -rf "$REPO_ROOT/plugin/dist"
    mkdir -p "$PLUGIN_DIST_DIR"
    echo "<?php // build $BUILD_COUNT" > "$PLUGIN_DIST_FILE"
  }
  log_step() {
    :
  }
  log_info() {
    :
  }
}

make_scratch_plugin() {
  mkdir -p "$REPO_ROOT/plugin/wp-upload-companion/src" "$REPO_ROOT/plugin/scripts" "$REPO_ROOT/docs"
  echo "<?php // entry" > "$REPO_ROOT/plugin/wp-upload-companion/wp-upload-companion.php"
  echo "<?php // a class" > "$REPO_ROOT/plugin/wp-upload-companion/src/Thing.php"
  echo "// build" > "$PLUGIN_BUILD_SCRIPT"
  echo "# Changelog" > "$REPO_ROOT/plugin/CHANGELOG.md"
  echo "{}" > "$REPO_ROOT/plugin/package.json"
  echo "notes" > "$REPO_ROOT/docs/notes.md"
}

# One `dev/run up`: PLUGIN_BUILT starts false in every invocation.
run_up_once() {
  PLUGIN_BUILT=false
  ensure_plugin_build_current up
}

expect_builds() {
  local description="$1"
  local expected_builds="$2"
  local before="$BUILD_COUNT"
  run_up_once
  local actual_builds=$((BUILD_COUNT - before))
  if [ "$actual_builds" -eq "$expected_builds" ]; then
    echo "ok   $description"
  else
    echo "FAIL $description: expected $expected_builds build(s), got $actual_builds"
    FAILURES=$((FAILURES + 1))
  fi
}

test_builds_only_when_missing_or_stale() {
  expect_builds "a missing build is built" 1
  expect_builds "an unchanged build is not rebuilt" 0

  echo "// edited" >> "$REPO_ROOT/plugin/wp-upload-companion/src/Thing.php"
  expect_builds "a changed source file rebuilds" 1

  echo "<?php // new" > "$REPO_ROOT/plugin/wp-upload-companion/src/New.php"
  expect_builds "a new source file rebuilds" 1

  echo "- an entry" >> "$REPO_ROOT/plugin/CHANGELOG.md"
  expect_builds "a changelog entry rebuilds (changelog.json)" 1

  echo "// edited" >> "$PLUGIN_BUILD_SCRIPT"
  expect_builds "a changed build script rebuilds" 1

  echo "unrelated" >> "$REPO_ROOT/docs/notes.md"
  expect_builds "a file outside the plugin doesn't rebuild" 0

  rm -rf "$REPO_ROOT/plugin/dist"
  expect_builds "a deleted build is built again" 1

  rm "$PLUGIN_BUILD_STAMP_FILE"
  expect_builds "a build without a stamp (made outside dev/run) is rebuilt" 1

  PLUGIN_BUILT=true
  local before="$BUILD_COUNT"
  echo "// edited again" >> "$REPO_ROOT/plugin/wp-upload-companion/src/Thing.php"
  ensure_plugin_build_current up
  if [ "$BUILD_COUNT" -eq "$before" ]; then
    echo "ok   a build earlier in the same invocation (test all) is kept"
  else
    echo "FAIL a build earlier in the same invocation (test all) is kept: it rebuilt"
    FAILURES=$((FAILURES + 1))
  fi
}

main() {
  load_dev_libraries
  make_scratch_plugin
  test_builds_only_when_missing_or_stale
  if [ "$FAILURES" -gt 0 ]; then
    echo "$FAILURES failure(s)"
    exit 1
  fi
  echo "plugin-build-stamp: all passed"
}

main
