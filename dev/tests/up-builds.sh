#!/usr/bin/env bash
# Tests for the builds `up test` runs beside WordPress (dev/lib/up-builds.sh): which builds it
# chooses, that it gives the caller's parallel context and traps back after success and failure,
# and what it records for the rest of dev/run. The builds are stubs.
# Run by `dev/run test unit` (in the runner); also runnable on the host: bash dev/tests/up-builds.sh
set -euo pipefail

TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
REAL_DEV_DIR="$(cd "$TESTS_DIR/.." && pwd -P)"
SCRATCH_ROOT="$(mktemp -d)"
trap 'rm -rf "$SCRATCH_ROOT"' EXIT

FAILURES=0
# The stubs' outcomes.
PLUGIN_IS_CURRENT=false
PLUGIN_BUILD_SUCCEEDS=true

# dev/run's libraries, pointed at a scratch repository, with the builds replaced by stubs.
load_dev_libraries() {
  DEV_DIR="$REAL_DEV_DIR"
  REPO_ROOT="$SCRATCH_ROOT/repo"
  mkdir -p "$REPO_ROOT"
  # shellcheck source=dev/lib/common.sh
  source "$REAL_DEV_DIR/lib/common.sh"
  # shellcheck source=dev/lib/seed-cache.sh
  source "$REAL_DEV_DIR/lib/seed-cache.sh"
  # shellcheck source=dev/lib/parallel.sh
  source "$REAL_DEV_DIR/lib/parallel.sh"
  # shellcheck source=dev/lib/suites.sh
  source "$REAL_DEV_DIR/lib/suites.sh"
  # shellcheck source=dev/lib/up-builds.sh
  source "$REAL_DEV_DIR/lib/up-builds.sh"
  build_test_app_image() {
    echo "app image built"
  }
  plugin_build_is_current() {
    [ "$PLUGIN_IS_CURRENT" = "true" ]
  }
  ensure_plugin_build_current() {
    echo "plugin built"
    [ "$PLUGIN_BUILD_SUCCEEDS" = "true" ]
  }
  log_step() {
    :
  }
  log_info() {
    :
  }
}

expect_equal() {
  local description="$1"
  local expected="$2"
  local actual="$3"
  if [ "$expected" = "$actual" ]; then
    echo "ok   $description"
  else
    echo "FAIL $description: expected '$expected', got '$actual'"
    FAILURES=$((FAILURES + 1))
  fi
}

# A fresh dev/run: nothing built yet in this invocation.
reset_invocation() {
  PLUGIN_BUILT=false
  RUNNER_READY=false
  APP_IMAGE_BUILT=false
  PLUGIN_IS_CURRENT=false
  PLUGIN_BUILD_SUCCEEDS=true
  WPU_STACK_INDEX=1
}

chosen_builds() {
  choose_builds_beside_wordpress
  echo "${BUILDS_BESIDE_WORDPRESS[*]}"
}

test_chooses_only_needed_builds() {
  reset_invocation
  expect_equal "the main stack with a stale plugin builds both" \
    "app-image companion-plugin" "$(chosen_builds)"

  WPU_STACK_INDEX=2
  expect_equal "an extra stack never builds the app image" \
    "companion-plugin" "$(chosen_builds)"

  reset_invocation
  PLUGIN_IS_CURRENT=true
  expect_equal "a current plugin build isn't built again" \
    "app-image" "$(chosen_builds)"

  reset_invocation
  PLUGIN_BUILT=true
  expect_equal "a plugin built earlier in this dev/run isn't built again" \
    "app-image" "$(chosen_builds)"

  WPU_STACK_INDEX=2
  expect_equal "an extra stack with a built plugin starts no builds" \
    "" "$(chosen_builds)"
}

# What a caller such as a `test all` step has set up before `up` runs.
set_caller_context() {
  PARALLEL_DIR="$SCRATCH_ROOT/caller-steps"
  PARALLEL_STARTED_AT=123
  PARALLEL_JOB_PIDS=(999999)
  trap 'echo caller-int' INT
}

caller_context() {
  echo "$PARALLEL_DIR|$PARALLEL_STARTED_AT|${PARALLEL_JOB_PIDS[*]}|$(trap -p INT)"
}

test_success_restores_context_and_records_builds() {
  reset_invocation
  set_caller_context
  local before
  before="$(caller_context)"
  start_builds_beside_wordpress
  finish_builds_beside_wordpress
  expect_equal "the caller's parallel context and traps are back after success" \
    "$before" "$(caller_context)"
  expect_equal "the builds are recorded for the rest of dev/run" \
    "true true true" "$APP_IMAGE_BUILT $PLUGIN_BUILT $RUNNER_READY"
  expect_equal "each build has its own log" \
    "app image built" "$(cat "$RESULTS_DIR/up/stack-1/app-image.log")"
  trap - INT
}

# die exits, so the failing `up` runs in a subshell that writes down what it saw.
test_failure_restores_context_and_fails_up() {
  reset_invocation
  PLUGIN_BUILD_SUCCEEDS=false
  local outcome_file="$SCRATCH_ROOT/failure-outcome"
  local up_status=0
  (
    # The scratch cleanup would delete the outcome file when this subshell exits. Changing a
    # trap drops the ones a subshell inherits, so the caller's context is set up in here.
    trap - EXIT
    set_caller_context
    caller_context > "$outcome_file"
    die() {
      caller_context >> "$outcome_file"
      echo "$PLUGIN_BUILT $RUNNER_READY" >> "$outcome_file"
      echo "$*" >> "$outcome_file"
      exit 1
    }
    print_failed_step_tails() {
      :
    }
    start_builds_beside_wordpress
    finish_builds_beside_wordpress
  ) || up_status=$?
  expect_equal "a failed build fails up" "1" "$up_status"
  expect_equal "the caller's parallel context and traps are back after a failure" \
    "$(sed -n 1p "$outcome_file")" "$(sed -n 2p "$outcome_file")"
  expect_equal "a failed plugin build records nothing" \
    "false false" "$(sed -n 3p "$outcome_file")"
  expect_equal "the failure names the failed build" \
    "Building beside WordPress failed: companion-plugin" "$(sed -n 4p "$outcome_file")"
}

main() {
  load_dev_libraries
  test_chooses_only_needed_builds
  test_success_restores_context_and_records_builds
  test_failure_restores_context_and_fails_up
  if [ "$FAILURES" -gt 0 ]; then
    echo "$FAILURES failure(s)"
    exit 1
  fi
  echo "up-builds: all passed"
}

main
