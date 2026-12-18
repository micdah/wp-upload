#!/usr/bin/env bash
# Tests for the extra test stacks' identity (dev/lib/identity.sh, dev/lib/stack.sh,
# dev/lib/shards.sh): their names, state directories and ports stay inside the worktree's own
# port block, stack 1 is named as before shards existed, and the shard count is checked.
# Pure functions only; a scratch state directory stands in for dev/.state.
# Run by `dev/run test unit` (in the runner); also runnable on the host: bash dev/tests/test-stacks.sh
set -euo pipefail

TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
DEV_DIR="$(cd "$TESTS_DIR/.." && pwd -P)"
REPO_ROOT="$(cd "$DEV_DIR/.." && pwd -P)"
SCRATCH_STATE="$(mktemp -d)"
trap 'rm -rf "$SCRATCH_STATE"' EXIT

# shellcheck source=dev/lib/common.sh
source "$DEV_DIR/lib/common.sh"
# shellcheck source=dev/lib/identity.sh
source "$DEV_DIR/lib/identity.sh"
# shellcheck source=dev/lib/stack.sh
source "$DEV_DIR/lib/stack.sh"
# shellcheck source=dev/lib/shards.sh
source "$DEV_DIR/lib/shards.sh"
STATE_ROOT="$SCRATCH_STATE"
export WPU_WORKTREE_PATH="/home/someone/git/wp-upload/.claude/worktrees/example"
unset WPU_STACK_INDEX WPU_LIVE_SHARDS

FAILURES=0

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

# Runs a command in a subshell and prints "refused" when it dies.
refused_or_value() {
  local output
  if output="$( ("$@") 2>/dev/null )"; then
    printf '%s' "$output"
  else
    printf 'refused'
  fi
}

test_names_and_state_dirs() {
  local main_name
  main_name="$(project_name_for_mode test)"
  expect_equal "stack 1 keeps the plain test project name" "wpu-example-$(worktree_hash)-test" "$main_name"
  expect_equal "stack 3 is the test project name plus -3" "$main_name-3" "$(WPU_STACK_INDEX=3 project_name_for_mode test)"
  expect_equal "the dev project has no index suffix" "wpu-example-$(worktree_hash)-dev" "$(project_name_for_mode dev)"
  expect_equal "stack 1's state stays in dev/.state/test" "$SCRATCH_STATE/test" "$(mode_state_dir test)"
  expect_equal "stack 2's state is dev/.state/test-2" "$SCRATCH_STATE/test-2" "$(WPU_STACK_INDEX=2 mode_state_dir test)"
}

test_index_checks() {
  expect_equal "index 0 is refused" "refused" "$(WPU_STACK_INDEX=0 refused_or_value stack_index_for_mode test)"
  expect_equal "an index past the block is refused" "refused" \
    "$(WPU_STACK_INDEX=$(( MAX_TEST_STACKS + 1 )) refused_or_value stack_index_for_mode test)"
  expect_equal "a non-number is refused" "refused" "$(WPU_STACK_INDEX=two refused_or_value stack_index_for_mode test)"
  expect_equal "dev mode has no extra stacks" "refused" "$(WPU_STACK_INDEX=2 refused_or_value stack_index_for_mode dev)"
  expect_equal "the last stack of the block is allowed" "$MAX_TEST_STACKS" \
    "$(WPU_STACK_INDEX=$MAX_TEST_STACKS refused_or_value stack_index_for_mode test)"
}

test_ports_stay_in_the_block() {
  expect_equal "stack 1 publishes the test proxy offset" "$PORT_OFFSET_TEST_PROXY" "$(test_stack_proxy_offset 1)"
  expect_equal "stack 2 takes the next port" "$(( PORT_OFFSET_TEST_PROXY + 1 ))" "$(test_stack_proxy_offset 2)"
  expect_equal "the last stack's port is the block's last" "$(( PORT_BLOCK_SIZE - 1 ))" \
    "$(test_stack_proxy_offset "$MAX_TEST_STACKS")"
  expect_equal "without recorded state, extra stacks use the preferred block" \
    "$(port_block_start "$(preferred_port_block_index)")" "$(main_test_stack_port_block)"
  mkdir -p "$SCRATCH_STATE/test"
  printf "WPU_PORT_BLOCK='24000'\n" > "$SCRATCH_STATE/test/stack.env"
  expect_equal "extra stacks use the block the main test stack recorded" "24000" "$(main_test_stack_port_block)"
}

test_shard_count() {
  expect_equal "the default shard count" "$DEFAULT_LIVE_SHARDS" "$(refused_or_value live_shard_count)"
  expect_equal "WPU_LIVE_SHARDS=1 is one stack" "1" "$(WPU_LIVE_SHARDS=1 refused_or_value live_shard_count)"
  expect_equal "WPU_LIVE_SHARDS=0 is refused" "refused" "$(WPU_LIVE_SHARDS=0 refused_or_value live_shard_count)"
  expect_equal "more shards than stacks in a block are refused" "refused" \
    "$(WPU_LIVE_SHARDS=$(( MAX_TEST_STACKS + 1 )) refused_or_value live_shard_count)"
}

test_recorded_extra_stacks() {
  mkdir -p "$SCRATCH_STATE/test-3" "$SCRATCH_STATE/test-2" "$SCRATCH_STATE/test-10" "$SCRATCH_STATE/test-x"
  expect_equal "down finds every recorded extra stack, in order, and nothing else" \
    "2 3 10" "$(recorded_extra_test_stack_indexes | tr '\n' ' ' | sed 's/ $//')"
}

test_extra_stacks_are_capped_by_memory() {
  # 3 GB kept free, 1.5 GB per extra stack.
  expect_equal "plenty of memory: e2e-live's 3 extra stacks and the contract's 2 at once" \
    "3 true" "$(extra_stack_plan 20000 3 false 2 false false)"
  expect_equal "room for 3 extra stacks: e2e-live drops to one, and the contract installs still run at once" \
    "1 true" "$(extra_stack_plan 7700 3 false 2 false false)"
  expect_equal "room for 2: one e2e-live stack, the contract installs one after another" \
    "1 false" "$(extra_stack_plan 6200 3 false 2 false false)"
  expect_equal "e2e-live on its own uses the main stack too: room for 1 extra stack is 2 shards" \
    "2 false" "$(extra_stack_plan 4700 3 true 0 false false)"
  expect_equal "no room at all: one stack, nothing at once" \
    "1 false" "$(extra_stack_plan 1000 3 true 0 false false)"
  expect_equal "an explicit WPU_LIVE_SHARDS wins" \
    "3 false" "$(extra_stack_plan 6200 3 false 2 true false)"
  expect_equal "an explicit WPU_CONTRACT_PARALLEL wins" \
    "1 true" "$(extra_stack_plan 1000 3 false 2 false true)"
}

test_shard_arguments() {
  expect_equal "a shard is Playwright's own --shard, test by test" "--shard=2/3" "$(playwright_shard_arguments 2 3)"
}

test_mock_shard_setting() {
  expect_equal "no shard by default" "" "$(refused_or_value e2e_mock_shard)"
  expect_equal "2/3 is shard 2 of 3" "2 3" "$(WPU_E2E_MOCK_SHARD=2/3 refused_or_value e2e_mock_shard)"
  expect_equal "a shard past the count is refused" "refused" "$(WPU_E2E_MOCK_SHARD=4/3 refused_or_value e2e_mock_shard)"
  expect_equal "shard 0 is refused" "refused" "$(WPU_E2E_MOCK_SHARD=0/3 refused_or_value e2e_mock_shard)"
  expect_equal "a plain number is refused" "refused" "$(WPU_E2E_MOCK_SHARD=3 refused_or_value e2e_mock_shard)"
  expect_equal "a third part is refused" "refused" "$(WPU_E2E_MOCK_SHARD=1/2/3 refused_or_value e2e_mock_shard)"
}

# A machine's CPU groups (a core and its hyperthreads), for github_runner_cpuset.
FAKE_CPU_GROUPS=()
cpu_core_groups() {
  printf '%s\n' "${FAKE_CPU_GROUPS[@]}"
}

test_github_runner_cpus() {
  FAKE_CPU_GROUPS=('0,8' '1,9' '2,10' '3,11' '4,12' '5,13' '6,14' '7,15')
  expect_equal "with hyperthreads: the last two cores and their siblings" "6,14,7,15" "$(refused_or_value github_runner_cpuset)"
  FAKE_CPU_GROUPS=(0-1 2-3 4-5)
  expect_equal "sibling ranges count as two CPUs each" "2-3,4-5" "$(refused_or_value github_runner_cpuset)"
  FAKE_CPU_GROUPS=(0 1 2 3 4 5)
  expect_equal "without hyperthreads: the last four cores" "2,3,4,5" "$(refused_or_value github_runner_cpuset)"
  FAKE_CPU_GROUPS=('0,2' '1,3')
  expect_equal "four CPUs in all: every one of them" "0,2,1,3" "$(refused_or_value github_runner_cpuset)"
  FAKE_CPU_GROUPS=(0 1)
  expect_equal "fewer than four CPUs is refused" "refused" "$(refused_or_value github_runner_cpuset)"
}

main() {
  test_names_and_state_dirs
  test_extra_stacks_are_capped_by_memory
  test_shard_arguments
  test_mock_shard_setting
  test_github_runner_cpus
  test_index_checks
  test_ports_stay_in_the_block
  test_shard_count
  test_recorded_extra_stacks
  if [ "$FAILURES" -gt 0 ]; then
    echo "$FAILURES failure(s)"
    exit 1
  fi
  echo "test-stacks: all passed"
}

main
