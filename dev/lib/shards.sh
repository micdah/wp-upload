# shellcheck shell=bash
# Extra test stacks for sharded suites (test-speed.md §5 #4).
#
# Why: the live suites share one WordPress and its stack-wide variants, so on one stack they
# run one spec file at a time. `dev/run test e2e-live` spreads its files over WPU_LIVE_SHARDS
# stacks instead (Playwright --shard=i/N, one worker per stack):
# - stack 1 is the worktree's normal test stack;
# - stacks 2..N are extra compose projects of the same worktree (WPU_STACK_INDEX,
#   dev/lib/identity.sh): their own volumes, CA and app passwords, the next proxy ports of the
#   worktree's port block, the main stack's app image and node_modules volume;
# - each is restored from the main stack's `small` snapshot, so all of them hold the same data.
#
# Extra stacks hold about 1.5 GB of memory each, so the runs that use them stop them at the
# end (volumes kept: the next run starts them again in seconds, without reinstalling), unless
# WPU_KEEP_EXTRA_STACKS=true. `dev/run down` stops them all; `down --volumes` deletes them.

# Measured on the reference machine (16 cores, loaded by other worktrees' suites): e2e-live
# took 207 s on 3 stacks and 253 s on 2, against 336 s on one. More stacks give little: the
# longest spec file (about 80 s) and each stack's restore set the floor.
DEFAULT_LIVE_SHARDS=3

# A snapshot file the extra stacks restore from (per worktree; rewritten every run).
SHARD_SNAPSHOT_FILE="$CACHE_DIR/stacks/small.tar"

# "<spec> <seconds>" per live spec file, from the last runs' junit reports (per worktree).
E2E_LIVE_DURATIONS_FILE="$CACHE_DIR/stacks/e2e-live-durations.txt"
# The same for e2e-mock, from its last full run (per worktree).
E2E_MOCK_DURATIONS_FILE="$CACHE_DIR/stacks/e2e-mock-durations.txt"
# Committed durations per suite (dev/lib/spec-durations/<suite>.txt), for a fresh worktree and
# CI, where nothing is recorded yet; a worktree's own record wins file by file.
COMMITTED_DURATIONS_DIR="$DEV_DIR/lib/spec-durations"

# "<stack> <spec>" lines from plan_live_shards; empty means Playwright's --shard splits.
SHARD_SPEC_ASSIGNMENT=""

# WPU_LIVE_SHARDS, checked: 1 (one stack, as before) up to MAX_TEST_STACKS. Without it, the
# default, lowered when free memory is short (plan_extra_stacks_by_memory).
live_shard_count() {
  local shard_count="${WPU_LIVE_SHARDS:-${MEMORY_LIVE_SHARDS:-$DEFAULT_LIVE_SHARDS}}"
  case "$shard_count" in
    "" | *[!0-9]*)
      die "WPU_LIVE_SHARDS must be a number from 1 to $MAX_TEST_STACKS, not '$shard_count'."
      ;;
  esac
  if [ "$shard_count" -lt 1 ] || [ "$shard_count" -gt "$MAX_TEST_STACKS" ]; then
    die "WPU_LIVE_SHARDS must be a number from 1 to $MAX_TEST_STACKS, not '$shard_count'."
  fi
  echo "$shard_count"
}

# ---- Extra stacks by free memory -------------------------------------------------------------
#
# Why: every extra test stack holds about 1.5 GB, and a machine that runs out of memory swaps or
# kills containers mid-run, which fails tests for no reason in the code. On Linux, a run caps the
# extra stacks it starts by MemAvailable (keeping room for the browsers and the main stack's
# suites) and says in one line what it chose. WPU_LIVE_SHARDS and WPU_CONTRACT_PARALLEL, when
# set, always win; elsewhere (no /proc/meminfo) nothing changes.

EXTRA_STACK_MEMORY_MB=1536
MEMORY_HEADROOM_MB=3072

# Set by plan_extra_stacks_by_memory; empty: no cap.
MEMORY_LIVE_SHARDS=""
MEMORY_CONTRACT_PARALLEL=""
EXTRA_STACKS_PLANNED=false

# MemAvailable in MB, or nothing where the kernel doesn't report it.
available_memory_mb() {
  if [ ! -r /proc/meminfo ]; then
    return 0
  fi
  awk '/^MemAvailable:/ { print int($2 / 1024) }' /proc/meminfo
}

# Prints "<live shards> <contract parallel: true|false>" for a run with <available MB> free that
# wants <live shards> e2e-live stacks and <contract extras> extra stacks for plugin-contract's
# other installs at once. <live on main> is true when e2e-live's first stack is the main one (it
# then needs one extra stack fewer). Live shards are lowered first, then the contract installs
# run one after another; a value set explicitly (<live explicit>, <contract explicit>) is kept.
extra_stack_plan() {
  local available_mb="$1"
  local live_shards="$2"
  local live_on_main="$3"
  local contract_extras="$4"
  local live_explicit="$5"
  local contract_explicit="$6"
  local affordable=$(( (available_mb - MEMORY_HEADROOM_MB) / EXTRA_STACK_MEMORY_MB ))
  if [ "$affordable" -lt 0 ]; then
    affordable=0
  fi
  if [ "$live_explicit" != "true" ]; then
    while [ "$live_shards" -gt 1 ] && [ $(( $(live_extra_stacks "$live_shards" "$live_on_main") + contract_extras )) -gt "$affordable" ]; do
      live_shards=$(( live_shards - 1 ))
    done
  fi
  if [ "$contract_explicit" != "true" ] && [ $(( $(live_extra_stacks "$live_shards" "$live_on_main") + contract_extras )) -gt "$affordable" ]; then
    contract_extras=0
  fi
  if [ "$contract_extras" -gt 0 ]; then
    echo "$live_shards true"
  else
    echo "$live_shards false"
  fi
}

# The extra stacks <live shards> need: one fewer when the main stack is one of them.
live_extra_stacks() {
  local live_shards="$1"
  local live_on_main="$2"
  if [ "$live_on_main" = "true" ]; then
    echo $(( live_shards - 1 ))
  else
    echo "$live_shards"
  fi
}

# The extra stacks plugin-contract's parallel run wants: one per install besides `plugin`.
wanted_contract_extra_stacks() {
  local install_name count=0
  if [ "${WPU_CONTRACT_PARALLEL:-true}" = "false" ]; then
    echo 0
    return 0
  fi
  for install_name in $(contract_installs); do
    if [ "$install_name" != "plugin" ]; then
      count=$(( count + 1 ))
    fi
  done
  echo "$count"
}

# Sets MEMORY_LIVE_SHARDS and MEMORY_CONTRACT_PARALLEL for a run of <suite> (all, e2e-live or
# plugin-contract), once per dev/run invocation, and logs the choice. It reads MemAvailable when
# the run starts: a main stack that `test all` has yet to bring up still counts as free then,
# which the headroom covers.
plan_extra_stacks_by_memory() {
  local suite="$1"
  local available_mb wanted_live live_on_main contract_extras plan chosen_live chosen_parallel
  if [ "$EXTRA_STACKS_PLANNED" = "true" ]; then
    return 0
  fi
  EXTRA_STACKS_PLANNED=true
  available_mb="$(available_memory_mb)"
  if [ -z "$available_mb" ]; then
    return 0
  fi
  wanted_live="$(live_shard_count)"
  live_on_main=true
  contract_extras="$(wanted_contract_extra_stacks)"
  case "$suite" in
    all)
      live_on_main=false
      ;;
    e2e-live)
      contract_extras=0
      ;;
    plugin-contract)
      wanted_live=1
      ;;
  esac
  plan="$(extra_stack_plan "$available_mb" "$wanted_live" "$live_on_main" "$contract_extras" \
    "$(is_set WPU_LIVE_SHARDS)" "$(is_set WPU_CONTRACT_PARALLEL)")"
  chosen_live="${plan% *}"
  chosen_parallel="${plan#* }"
  if [ "$suite" != "plugin-contract" ]; then
    MEMORY_LIVE_SHARDS="$chosen_live"
  fi
  MEMORY_CONTRACT_PARALLEL="$chosen_parallel"
  local description
  description="$(describe_extra_stack_plan "$suite" "$available_mb" "$wanted_live" "$chosen_live" "$contract_extras" "$chosen_parallel")"
  if [ -n "$description" ]; then
    log_info "$description"
  fi
}

# Megabytes as gigabytes with one decimal, for the log line.
gigabytes() {
  local megabytes="$1"
  awk -v megabytes="$megabytes" 'BEGIN { printf "%.1f", megabytes / 1024 }'
}

# "true" when the named variable is set and not empty: an explicit setting the plan keeps.
is_set() {
  local variable_name="$1"
  if [ -n "${!variable_name:-}" ]; then
    echo true
  else
    echo false
  fi
}

# The one log line saying what the plan chose and why (or nothing when there was no choice).
describe_extra_stack_plan() {
  local suite="$1"
  local available_mb="$2"
  local wanted_live="$3"
  local chosen_live="$4"
  local contract_extras="$5"
  local chosen_parallel="$6"
  local summary
  summary="Memory: $(gigabytes "$available_mb") GB available, about $(gigabytes "$EXTRA_STACK_MEMORY_MB") GB per extra test stack, $(gigabytes "$MEMORY_HEADROOM_MB") GB kept free:"
  local parts=()
  if [ "$suite" != "plugin-contract" ]; then
    if [ "$chosen_live" -lt "$wanted_live" ]; then
      parts+=("e2e-live on $chosen_live stack(s) instead of $wanted_live")
    else
      parts+=("e2e-live on $chosen_live stack(s)")
    fi
  fi
  if [ "$suite" != "e2e-live" ] && [ "$contract_extras" -gt 0 ]; then
    if [ "$chosen_parallel" = "true" ]; then
      parts+=("plugin-contract's installs at once")
    else
      parts+=("plugin-contract's installs one after another")
    fi
  fi
  if [ "${#parts[@]}" -eq 0 ]; then
    return 0
  fi
  local joined
  joined="$(printf '%s, ' "${parts[@]}")"
  printf '%s %s' "$summary" "${joined%, }"
}

# Runs a command in the context of test stack <index>, in a subshell, so the caller's stack
# variables (project name, ports, passwords) stay as they were.
in_test_stack() {
  local stack_index="$1"
  shift
  (
    export WPU_STACK_INDEX="$stack_index"
    prepare_stack test
    "$@"
  )
}

# The indexes of the extra test stacks this worktree has state for (dev/.state/test-<n>), so
# `dev/run down` finds every stack an earlier run started, whatever WPU_LIVE_SHARDS is now.
recorded_extra_test_stack_indexes() {
  local state_dir stack_index
  for state_dir in "$STATE_ROOT"/test-*; do
    if [ ! -d "$state_dir" ]; then
      continue
    fi
    stack_index="${state_dir##*/test-}"
    case "$stack_index" in
      "" | *[!0-9]*)
        continue
        ;;
    esac
    echo "$stack_index"
  done | sort -n
}

# Starts the current extra stack unless it runs and its `up` finished. Its proxy port is fixed
# by its index, so a port taken by something else is an error instead of a move to another
# block (its own proxy, left by an unfinished `up`, doesn't count).
ensure_extra_test_stack_running() {
  if stack_is_ready; then
    log_info "Test stack $WPU_STACK_INDEX ($COMPOSE_PROJECT_NAME) is running."
    return 0
  fi
  if stack_is_running; then
    log_info "Test stack $WPU_STACK_INDEX ($COMPOSE_PROJECT_NAME) runs, but its last 'up' didn't finish: bringing it up."
    cmd_up test
    return 0
  fi
  if ! port_is_free "$WPU_PORT_PROXY"; then
    die "Port $WPU_PORT_PROXY (test stack $WPU_STACK_INDEX of this worktree) is taken; stop what uses it, or lower WPU_LIVE_SHARDS."
  fi
  cmd_up test
}

# Gives the current extra stack the main stack's `small` snapshot and restores it, then
# (re)starts its app on the image the main stack built.
restore_extra_test_stack() {
  local snapshot_file="$1"
  log_step "Test stack $WPU_STACK_INDEX: restoring the main stack's 'small' snapshot"
  import_snapshot_from_file small "$snapshot_file"
  restore_snapshot small
  after_restore
  # Retaken with this stack's app passwords, so its later restores (plugin-contract's return to
  # the regular install) neither recreate them nor restart the app.
  take_snapshot small
  start_test_app
}

# The main stack's `small` snapshot, written once per run for the extra stacks to import.
export_main_snapshot_for_extra_stacks() {
  log_step "Exporting the 'small' snapshot for the extra test stacks"
  export_snapshot_to_file small "$SHARD_SNAPSHOT_FILE"
}

# ---- Spreading spec files over the stacks ----------------------------------------------------
#
# Why: Playwright's --shard splits by test count in file order, and live spec files differ a
# lot in length (5 s to 80 s), so one stack would finish minutes after the others. When the
# file durations of an earlier run are known, the files are spread by duration instead
# (longest first, each to the stack with the least work so far); a file without a recorded
# duration counts as the average. A fresh worktree and CI use the committed durations in
# dev/lib/spec-durations/; only without those does Playwright's --shard=i/N split.

# Merges "<spec> <seconds>" from the given junit reports into the durations file; a spec's
# newest duration wins.
record_spec_durations() {
  local durations_file="$1"
  shift
  local junit_file new_durations
  new_durations="$(
    for junit_file in "$@"; do
      if [ -f "$junit_file" ]; then
        sed -n 's/.*<testsuite name="\([^"]*\)"[^>]* time="\([0-9.]*\)".*/\1 \2/p' "$junit_file"
      fi
    done
  )"
  if [ -z "$new_durations" ]; then
    return 0
  fi
  mkdir -p "$(dirname "$durations_file")"
  {
    printf '%s\n' "$new_durations"
    if [ -f "$durations_file" ]; then
      cat "$durations_file"
    fi
  } | awk '!seen[$1]++' | LC_ALL=C sort > "$durations_file.new"
  mv "$durations_file.new" "$durations_file"
}

# Prints "<stack> <spec>" for every spec: longest first, each to the stack with the least
# recorded work so far (ties go to the lowest stack number).
balance_spec_files() {
  local stack_count="$1"
  local durations_file="$2"
  shift 2
  printf '%s\n' "$@" \
    | awk -v durations_file="$durations_file" '
        BEGIN {
          while ((getline line < durations_file) > 0) {
            split(line, field, " ")
            seconds[field[1]] = field[2]
            known_total += field[2]
            known_count++
          }
          average = known_count > 0 ? known_total / known_count : 30
        }
        NF > 0 {
          duration = ($1 in seconds) ? seconds[$1] : average
          printf "%.3f %s\n", duration, $1
        }' \
    | LC_ALL=C sort -k1,1gr -k2,2 \
    | awk -v stack_count="$stack_count" '
        {
          lightest = 1
          for (stack = 2; stack <= stack_count; stack++) {
            if (work[stack] < work[lightest]) {
              lightest = stack
            }
          }
          work[lightest] += $1
          print lightest, $2
        }'
}

# The live spec files, relative to e2e/ (as Playwright's junit report names them). Files
# named *.perf.spec.ts belong to the perf tier.
live_spec_files() {
  local spec_path
  for spec_path in "$REPO_ROOT"/e2e/live/*.spec.ts; do
    if [ ! -f "$spec_path" ]; then
      continue
    fi
    case "$spec_path" in
      *.perf.spec.ts)
        continue
        ;;
    esac
    echo "live/$(basename "$spec_path")"
  done
}

# The mock project's spec files, without the perf tier's (a1-perf and *.perf.spec.ts, named as
# the live ones and dev/lib/changed.sh name them; the tag itself is left to Playwright's grep).
mock_spec_files() {
  local spec_path
  for spec_path in "$REPO_ROOT"/e2e/mock/*.spec.ts; do
    if [ ! -f "$spec_path" ]; then
      continue
    fi
    case "$spec_path" in
      */a1-perf.spec.ts | *.perf.spec.ts)
        continue
        ;;
    esac
    echo "mock/$(basename "$spec_path")"
  done
}

# Prints the durations to spread <suite>'s files by: the worktree's own record (<local record>),
# then the committed file for the files it lacks.
known_spec_durations() {
  local suite="$1"
  local local_record="$2"
  {
    if [ -f "$local_record" ]; then
      cat "$local_record"
    fi
    if [ -f "$COMMITTED_DURATIONS_DIR/$suite.txt" ]; then
      cat "$COMMITTED_DURATIONS_DIR/$suite.txt"
    fi
  } | awk 'NF == 2 && !seen[$1]++'
}

# Sets SHARD_SPEC_ASSIGNMENT ("<stack> <spec>" lines) from the known durations, or leaves it
# empty when none are known (Playwright's --shard then splits by test count).
plan_live_shards() {
  local shard_count="$1"
  local durations_file="$CACHE_DIR/stacks/e2e-live-durations.known.txt"
  SHARD_SPEC_ASSIGNMENT=""
  mkdir -p "$(dirname "$durations_file")"
  known_spec_durations e2e-live "$E2E_LIVE_DURATIONS_FILE" > "$durations_file"
  if [ ! -s "$durations_file" ]; then
    log_info "No spec durations known: Playwright's --shard splits the files by test count."
    return 0
  fi
  # shellcheck disable=SC2046
  SHARD_SPEC_ASSIGNMENT="$(balance_spec_files "$shard_count" "$durations_file" $(live_spec_files))"
  log_info "Spec files spread by their durations (this worktree's record, then dev/lib/spec-durations/e2e-live.txt):"
  local stack_index
  for (( stack_index = 1; stack_index <= shard_count; stack_index++ )); do
    log_info "  stack $stack_index: $(shard_spec_files "$stack_index" | tr '\n' ' ')"
  done
}

# WPU_E2E_MOCK_SHARD ("<i>/<n>"), checked; prints "<i> <n>", or nothing when it isn't set.
e2e_mock_shard() {
  local shard="${WPU_E2E_MOCK_SHARD:-}"
  local shard_number shard_count
  if [ -z "$shard" ]; then
    return 0
  fi
  shard_number="${shard%%/*}"
  shard_count="${shard#*/}"
  case "$shard_number/$shard_count" in
    "$shard" )
      ;;
    *)
      die "WPU_E2E_MOCK_SHARD must be <i>/<n>, like 2/3, not '$shard'."
      ;;
  esac
  case "$shard_number$shard_count" in
    "" | *[!0-9]*)
      die "WPU_E2E_MOCK_SHARD must be <i>/<n>, like 2/3, not '$shard'."
      ;;
  esac
  if [ "$shard_number" -lt 1 ] || [ "$shard_number" -gt "$shard_count" ]; then
    die "WPU_E2E_MOCK_SHARD: there is no shard $shard_number of $shard_count."
  fi
  echo "$shard_number $shard_count"
}

# The mock spec files of shard <i> of <n>, spread by their known durations like e2e-live's.
mock_shard_spec_files() {
  local shard_number="$1"
  local shard_count="$2"
  local durations_file="$CACHE_DIR/stacks/e2e-mock-durations.known.txt"
  mkdir -p "$(dirname "$durations_file")"
  known_spec_durations e2e-mock "$E2E_MOCK_DURATIONS_FILE" > "$durations_file"
  # shellcheck disable=SC2046
  balance_spec_files "$shard_count" "$durations_file" $(mock_spec_files) \
    | awk -v stack="$shard_number" '$1 == stack { print $2 }'
}

shard_spec_files() {
  local stack_index="$1"
  printf '%s\n' "$SHARD_SPEC_ASSIGNMENT" | awk -v stack="$stack_index" '$1 == stack { print $2 }'
}

stop_current_stack_if_running() {
  if stack_is_running; then
    down_current_stack false
  fi
}

# Why: several worktrees each leaving up to six extra stacks running can exhaust memory. Stops
# the given extra stacks (index 1, the main stack, is left alone) unless WPU_KEEP_EXTRA_STACKS
# is true.
stop_extra_test_stacks() {
  local stack_index
  if [ "${WPU_KEEP_EXTRA_STACKS:-false}" = "true" ]; then
    log_info "The extra test stacks keep running (WPU_KEEP_EXTRA_STACKS=true)."
    return 0
  fi
  for stack_index in "$@"; do
    if [ "$stack_index" -gt 1 ]; then
      in_test_stack "$stack_index" stop_current_stack_if_running
    fi
  done
}

# `dev/run down` for the extra stacks: stops (and with --volumes deletes) every one of them.
down_extra_test_stacks() {
  local delete_volumes="$1"
  local stack_index
  for stack_index in $(recorded_extra_test_stack_indexes); do
    in_test_stack "$stack_index" down_current_stack "$delete_volumes"
  done
  if [ "$delete_volumes" = "true" ]; then
    rm -f "$SHARD_SNAPSHOT_FILE"
  fi
}
