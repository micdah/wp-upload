#!/usr/bin/env bash
# Tests for build_runner_image in dev/lib/suites.sh: it builds when Docker has no runner image or
# one built from other inputs, and skips an image stamped with the current inputs. Docker and
# compose are stubs, run against a scratch repository.
# Run by `dev/run test unit` (in the runner); also runnable on the host: bash dev/tests/runner-image-stamp.sh
set -euo pipefail

TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
REAL_DEV_DIR="$(cd "$TESTS_DIR/.." && pwd -P)"
SCRATCH_ROOT="$(mktemp -d)"
trap 'rm -rf "$SCRATCH_ROOT"' EXIT

FAILURES=0
BUILD_COUNT=0
# The label on the stub's image; empty means Docker has no runner image.
STUB_IMAGE_LABEL=""
STUB_HAS_IMAGE=false

# dev/run's libraries, pointed at a scratch repository. The compose stub "builds" by stamping
# the image with the hash build_runner_image exported, as the label in dev/compose.yml does.
load_dev_libraries() {
  DEV_DIR="$REAL_DEV_DIR"
  REPO_ROOT="$SCRATCH_ROOT/repo"
  # shellcheck source=dev/lib/common.sh
  source "$REAL_DEV_DIR/lib/common.sh"
  # shellcheck source=dev/lib/seed-cache.sh
  source "$REAL_DEV_DIR/lib/seed-cache.sh"
  # shellcheck source=dev/lib/suites.sh
  source "$REAL_DEV_DIR/lib/suites.sh"
  compose() {
    BUILD_COUNT=$((BUILD_COUNT + 1))
    STUB_HAS_IMAGE=true
    STUB_IMAGE_LABEL="$WPU_RUNNER_INPUTS_HASH"
  }
  docker() {
    if [ "$1" = "context" ]; then
      echo "default"
      return 0
    fi
    if [ "$STUB_HAS_IMAGE" != "true" ]; then
      echo "Error: No such image" >&2
      return 1
    fi
    echo "$STUB_IMAGE_LABEL"
  }
  log_step() {
    :
  }
  log_info() {
    :
  }
}

make_scratch_runner() {
  mkdir -p "$REPO_ROOT/dev/runner" "$REPO_ROOT/docs"
  echo "services: {}" > "$REPO_ROOT/dev/compose.yml"
  echo "FROM scratch" > "$REPO_ROOT/dev/runner/Dockerfile"
  echo "#!/bin/sh" > "$REPO_ROOT/dev/runner/entrypoint.sh"
  echo "notes" > "$REPO_ROOT/docs/notes.md"
}

expect_builds() {
  local description="$1"
  local expected_builds="$2"
  local before="$BUILD_COUNT"
  build_runner_image
  local actual_builds=$((BUILD_COUNT - before))
  if [ "$actual_builds" -eq "$expected_builds" ]; then
    echo "ok   $description"
  else
    echo "FAIL $description: expected $expected_builds build(s), got $actual_builds"
    FAILURES=$((FAILURES + 1))
  fi
}

test_builds_only_when_missing_or_stale() {
  expect_builds "a missing image is built" 1
  expect_builds "an image from the current inputs is not rebuilt" 0

  echo "RUN true" >> "$REPO_ROOT/dev/runner/Dockerfile"
  expect_builds "a changed Dockerfile rebuilds" 1

  echo "# edited" >> "$REPO_ROOT/dev/runner/entrypoint.sh"
  expect_builds "a changed entrypoint rebuilds" 1

  echo "# build settings" >> "$REPO_ROOT/dev/compose.yml"
  expect_builds "changed compose build settings rebuild" 1

  PLAYWRIGHT_IMAGE="$PLAYWRIGHT_IMAGE-other"
  expect_builds "another Playwright base image rebuilds" 1

  NODE_IMAGE="$NODE_IMAGE-other"
  expect_builds "another Node image rebuilds" 1

  echo "unrelated" >> "$REPO_ROOT/docs/notes.md"
  expect_builds "a file outside dev/runner doesn't rebuild" 0

  STUB_IMAGE_LABEL=""
  expect_builds "an image without the label (built outside dev/run) is rebuilt" 1

  STUB_HAS_IMAGE=false
  expect_builds "a removed image is built again" 1
}

main() {
  load_dev_libraries
  make_scratch_runner
  test_builds_only_when_missing_or_stale
  if [ "$FAILURES" -gt 0 ]; then
    echo "$FAILURES failure(s)"
    exit 1
  fi
  echo "runner-image-stamp: all passed"
}

main
