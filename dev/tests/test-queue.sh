#!/usr/bin/env bash
# Tests for the machine-wide test queue (dev/lib/stack.sh, with_test_queue; dev/lib/common.sh,
# with_lock): which suites queue, a second run waits and names the holder, a run nested in a
# queued run doesn't wait for its parent, the command's status comes back, and a killed holder
# frees the queue. Each run is a child bash on a scratch lock file.
# Run by `dev/run test unit` (in the runner); also runnable on the host: bash dev/tests/test-queue.sh
set -euo pipefail

TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
DEV_DIR="$(cd "$TESTS_DIR/.." && pwd -P)"
REPO_ROOT="$(cd "$DEV_DIR/.." && pwd -P)"
SCRATCH="$(mktemp -d)"
trap 'cleanup' EXIT

# shellcheck source=dev/lib/common.sh
source "$DEV_DIR/lib/common.sh"
# shellcheck source=dev/lib/identity.sh
source "$DEV_DIR/lib/identity.sh"
# shellcheck source=dev/lib/stack.sh
source "$DEV_DIR/lib/stack.sh"

# This test runs inside a queued `dev/run test unit`; its own runs must really queue.
unset WPU_TEST_QUEUE_HELD

FAILURES=0
BACKGROUND_PIDS=""
HOLDER_PID=""

# Stops any holder still running, so a failed assertion never leaves a child behind.
cleanup() {
  local pid
  for pid in $BACKGROUND_PIDS; do
    kill -KILL -- "-$pid" 2>/dev/null || true
  done
  rm -rf "$SCRATCH"
}

expect_equal() {
  local description="$1"
  local expected="$2"
  local actual="$3"
  if [ "$actual" = "$expected" ]; then
    echo "ok   $description"
  else
    echo "FAIL $description: expected '$expected', got '$actual'"
    FAILURES=$((FAILURES + 1))
  fi
}

# The code every child run starts with: the libraries, and the queue on a scratch lock file.
child_prelude() {
  cat <<EOF
set -euo pipefail
DEV_DIR='$DEV_DIR'
REPO_ROOT='$REPO_ROOT'
source "\$DEV_DIR/lib/common.sh"
source "\$DEV_DIR/lib/identity.sh"
source "\$DEV_DIR/lib/stack.sh"
test_queue_lock_file() { printf '%s' '$SCRATCH/queue/test-queue.lock'; }
EOF
}

# Runs bash code in a child with the prelude, giving up after 10 s so a deadlock fails the test
# instead of hanging it.
run_child() {
  local code="$1"
  timeout 10 bash -c "$(child_prelude)
$code"
}

# Starts a child in its own process group that takes the queue, marks <name>.acquired, and holds
# it until <name>.release exists. Sets HOLDER_PID to the child's pid (its process group id).
start_holder() {
  local name="$1"
  setsid bash -c "$(child_prelude)
hold() {
  touch '$SCRATCH/$name.acquired'
  while [ ! -e '$SCRATCH/$name.release' ]; do
    sleep 0.05
  done
}
with_test_queue 'dev/run test $name' hold" > "$SCRATCH/$name.log" 2>&1 &
  HOLDER_PID=$!
  # Not a job of this shell, so killing it on purpose prints no "Killed" notice.
  disown "$HOLDER_PID"
  BACKGROUND_PIDS="$BACKGROUND_PIDS $HOLDER_PID"
}

# Waits (up to 10 s) for a file to appear, or for a log file to contain a text.
wait_for_file() {
  local file="$1"
  local tries=0
  while [ ! -e "$file" ]; do
    tries=$((tries + 1))
    if [ "$tries" -gt 200 ]; then
      return 1
    fi
    sleep 0.05
  done
}

wait_for_text() {
  local file="$1"
  local text="$2"
  local tries=0
  until grep -qF -- "$text" "$file" 2>/dev/null; do
    tries=$((tries + 1))
    if [ "$tries" -gt 200 ]; then
      return 1
    fi
    sleep 0.05
  done
}

# A holder that never takes the queue fails the test by name, with its log, instead of ending
# the script under set -e.
holder_acquired() {
  local name="$1"
  if wait_for_file "$SCRATCH/$name.acquired"; then
    return 0
  fi
  echo "FAIL the '$name' holder never took the queue; its log:"
  sed 's/^/     /' "$SCRATCH/$name.log"
  FAILURES=$((FAILURES + 1))
  return 1
}

result_of() {
  if "$@"; then
    printf 'yes'
  else
    printf 'no'
  fi
}

test_which_suites_queue() {
  local suite
  for suite in lint typecheck plugin-static version-bump audit; do
    expect_equal "$suite runs without queueing" "no" "$(result_of suite_waits_in_test_queue "$suite")"
  done
  for suite in unit e2e-mock e2e-live server-live plugin-contract perf perf-tier first-tiles changed all; do
    expect_equal "$suite waits in the queue" "yes" "$(result_of suite_waits_in_test_queue "$suite")"
  done
  expect_equal "a suite the list doesn't name queues" "yes" "$(result_of suite_waits_in_test_queue some-new-suite)"
}

test_a_second_run_waits_and_names_the_holder() {
  start_holder first
  if ! holder_acquired first; then
    return 0
  fi

  run_child "with_test_queue 'dev/run test second' touch '$SCRATCH/second.ran'" \
    > "$SCRATCH/second.log" 2>&1 &
  local second_pid=$!
  local waited
  waited="$(result_of wait_for_text "$SCRATCH/second.log" "Waiting for")"
  expect_equal "the second run waits while the first holds the queue" "yes" "$waited"
  expect_equal "the second run hasn't started yet" "no" "$(result_of test -e "$SCRATCH/second.ran")"
  expect_equal "the waiting message names the holder" "yes" \
    "$(result_of grep -qF "held by $REPO_ROOT, dev/run test first, since" "$SCRATCH/second.log")"

  touch "$SCRATCH/first.release"
  local second_status=0
  wait "$second_pid" || second_status=$?
  expect_equal "the second run finishes once the first releases the queue" "0" "$second_status"
  expect_equal "the second run ran its command" "yes" "$(result_of test -e "$SCRATCH/second.ran")"
}

test_a_nested_run_does_not_wait_for_its_parent() {
  start_holder parent
  if ! holder_acquired parent; then
    return 0
  fi
  local nested_status=0
  WPU_TEST_QUEUE_HELD=true run_child "with_test_queue 'dev/run test nested' true" \
    > "$SCRATCH/nested.log" 2>&1 || nested_status=$?
  expect_equal "a run inside a queued run starts at once" "0" "$nested_status"
  touch "$SCRATCH/parent.release"
}

test_the_command_status_comes_back() {
  local status=0
  run_child "with_test_queue 'dev/run test failing' bash -c 'exit 3'" > /dev/null 2>&1 || status=$?
  expect_equal "a failing command's status comes back" "3" "$status"
}

test_a_killed_holder_frees_the_queue() {
  start_holder killed
  local holder_pid="$HOLDER_PID"
  if ! holder_acquired killed; then
    return 0
  fi
  kill -KILL -- "-$holder_pid"
  local status=0
  run_child "with_test_queue 'dev/run test after-kill' true" > /dev/null 2>&1 || status=$?
  expect_equal "the queue is free once its holder is killed" "0" "$status"
}

# Without flock (macOS) runs aren't queued, but they still run on a clone whose queue directory
# doesn't exist yet.
test_without_flock_the_run_still_runs() {
  local status=0
  run_child "command() {
  if [ \"\$1\" = -v ] && [ \"\$2\" = flock ]; then
    return 1
  fi
  builtin command \"\$@\"
}
test_queue_lock_file() { printf '%s' '$SCRATCH/no-flock/missing/test-queue.lock'; }
with_test_queue 'dev/run test unit' touch '$SCRATCH/no-flock.ran'" > "$SCRATCH/no-flock.log" 2>&1 || status=$?
  expect_equal "without flock a queued suite still runs" "0" "$status"
  expect_equal "without flock the command ran" "yes" "$(result_of test -e "$SCRATCH/no-flock.ran")"
}

test_the_lock_is_per_user_and_machine() {
  expect_equal "the lock is in the user's runtime directory" "/run/user/1000/wp-upload/test-queue.lock" \
    "$(XDG_RUNTIME_DIR=/run/user/1000 test_queue_lock_file)"
  expect_equal "without one, it is in a per-user temp directory" "/var/tmp/wp-upload-$(id -u)/test-queue.lock" \
    "$(XDG_RUNTIME_DIR='' TMPDIR=/var/tmp test_queue_lock_file)"
}

test_which_suites_queue
test_the_lock_is_per_user_and_machine
test_without_flock_the_run_still_runs
if command -v flock >/dev/null 2>&1 && command -v setsid >/dev/null 2>&1; then
  test_a_second_run_waits_and_names_the_holder
  test_a_nested_run_does_not_wait_for_its_parent
  test_the_command_status_comes_back
  test_a_killed_holder_frees_the_queue
else
  echo "skip the locking tests: flock or setsid isn't installed"
fi

if [ "$FAILURES" -gt 0 ]; then
  echo "$FAILURES failure(s)"
  exit 1
fi
echo "all passed"
