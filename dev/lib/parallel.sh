# shellcheck shell=bash
# Timed steps and background jobs, for the parallel form of `dev/run test all`, the sharded
# suites and the step-by-step tiers (perf-tier, changed).
#
# Why: interleaved output of parallel suites is unreadable. Each step writes everything to its
# own log, and the terminal shows one line when a step starts and one when it ends. A step
# records "<exit status> <seconds>" in its status file, which the summaries read (portable: no
# `wait -n`, no associative arrays).
#
# parallel_begin sets the directory for the logs and status files before any step starts.

PARALLEL_DIR=""
PARALLEL_STARTED_AT=0
PARALLEL_JOB_PIDS=()
# The step run_timed_step is waiting for (its own process group), if any.
PARALLEL_STEP_PID=""

now_in_seconds() {
  date +%s
}

parallel_log_file() {
  local step_name="$1"
  printf '%s/%s.log' "$PARALLEL_DIR" "$step_name"
}

parallel_status_file() {
  local step_name="$1"
  printf '%s/%s.status' "$PARALLEL_DIR" "$step_name"
}

# Seconds since parallel_begin, for the progress lines.
parallel_elapsed() {
  echo $(( $(now_in_seconds) - PARALLEL_STARTED_AT ))
}

relative_to_repo() {
  local path="$1"
  printf '%s' "${path#"$REPO_ROOT"/}"
}

# The process groups of a directory's steps and background jobs, one per line, so the next run
# can tell whether an earlier run's still write there.
parallel_jobs_file() {
  printf '%s/.job-process-groups' "$PARALLEL_DIR"
}

# True when <pid> is alive and is a dev/run process (a job subshell keeps dev/run's arguments),
# not an unrelated process that reused the number.
is_live_dev_run_process() {
  local process_id="$1"
  local process_arguments
  if ! kill -0 "$process_id" 2>/dev/null; then
    return 1
  fi
  process_arguments="$(ps -o args= -p "$process_id" 2>/dev/null || true)"
  case "$process_arguments" in
    *dev/run*)
      return 0
      ;;
  esac
  return 1
}

# Why: jobs orphaned by a killed run would keep writing status files into this run's directory.
refuse_while_earlier_jobs_run() {
  local results_dir="$1"
  local jobs_file="$results_dir/.job-process-groups"
  local process_group live_groups=""
  if [ ! -f "$jobs_file" ]; then
    return 0
  fi
  while IFS= read -r process_group; do
    if is_live_dev_run_process "$process_group"; then
      live_groups="$live_groups $process_group"
    fi
  done < "$jobs_file"
  if [ -n "$live_groups" ]; then
    die "Jobs of an earlier run still write to $(relative_to_repo "$results_dir") (process groups:$live_groups). Wait for them, or stop them with: kill -TERM -- -<group> for each."
  fi
}

# Sends SIGTERM to a process group that is still there.
stop_process_group() {
  local group_id="$1"
  if kill -0 "$group_id" 2>/dev/null; then
    kill -TERM -- "-$group_id" 2>/dev/null || true
  fi
}

# Stops the step and every background job this shell started, with all their processes (each
# is its own process group). Shells inside them stop their own children from their traps.
stop_parallel_jobs() {
  local job_pid
  if [ -n "$PARALLEL_STEP_PID" ]; then
    stop_process_group "$PARALLEL_STEP_PID"
  fi
  for job_pid in ${PARALLEL_JOB_PIDS[@]+"${PARALLEL_JOB_PIDS[@]}"}; do
    stop_process_group "$job_pid"
  done
  PARALLEL_STEP_PID=""
  PARALLEL_JOB_PIDS=()
}

stop_parallel_jobs_and_exit() {
  local signal_name="$1"
  log_warn "Interrupted ($signal_name): stopping the background jobs."
  stop_parallel_jobs
  trap - EXIT
  if [ "$signal_name" = "INT" ]; then
    exit 130
  fi
  exit 143
}

# Why: steps and background jobs run in their own process groups, so the terminal's Ctrl-C
# (sent to dev/run's group) doesn't reach them, and a non-interactive shell would ignore it in
# background jobs anyway. The shell that started them stops them when it is interrupted or
# exits for any reason. Every shell that starts them installs these.
install_parallel_traps() {
  trap 'stop_parallel_jobs_and_exit INT' INT
  trap 'stop_parallel_jobs_and_exit TERM' TERM
  trap 'stop_parallel_jobs' EXIT
}

parallel_begin() {
  local results_dir="$1"
  refuse_while_earlier_jobs_run "$results_dir"
  PARALLEL_DIR="$results_dir"
  PARALLEL_STARTED_AT="$(now_in_seconds)"
  PARALLEL_JOB_PIDS=()
  rm -rf "$PARALLEL_DIR"
  mkdir -p "$PARALLEL_DIR"
  install_parallel_traps
}

describe_exit_status() {
  local status="$1"
  if [ "$status" -eq 0 ]; then
    echo "passed"
  elif [ "$status" -eq "$EXIT_NOT_AVAILABLE" ]; then
    echo "not available yet"
  else
    echo "FAILED"
  fi
}

# Starts a command in the background in its own process group (`set -m`). Inside, the job list
# starts empty (it isn't the parent's to stop) and the traps are installed, so stopping that
# group also stops whatever the command started in groups of its own. Sets $! to its pid.
spawn_process_group() {
  set -m
  (
    PARALLEL_JOB_PIDS=()
    PARALLEL_STEP_PID=""
    install_parallel_traps
    "$@"
  ) &
  set +m
}

run_with_errexit() {
  set -e
  "$@"
}

run_ignoring_status() {
  set +e
  "$@"
  return 0
}

# Runs a command with `set -e` in a subshell, its output in the step's log, records its exit
# status and wall time in the step's status file, and prints a line when it starts and ends.
# It always returns 0, so a sequence of steps runs every step even after a failure; callers
# read the outcome with step_exit_status or all_steps_passed. The caller's `set -e` state is
# left as it was.
run_timed_step() {
  local step_name="$1"
  shift
  local started_at status seconds
  local errexit_was_on=false
  case "$-" in
    *e*)
      errexit_was_on=true
      ;;
  esac
  started_at="$(now_in_seconds)"
  log_info "[$(parallel_elapsed) s] $step_name started (log: $(relative_to_repo "$(parallel_log_file "$step_name")"))"
  set +e
  # In the background and waited for: `wait` returns at once when dev/run is interrupted, so
  # its trap can stop the step's process group.
  spawn_process_group run_with_errexit "$@" > "$(parallel_log_file "$step_name")" 2>&1
  PARALLEL_STEP_PID="$!"
  echo "$PARALLEL_STEP_PID" >> "$(parallel_jobs_file)"
  wait "$PARALLEL_STEP_PID"
  status=$?
  PARALLEL_STEP_PID=""
  if [ "$errexit_was_on" = "true" ]; then
    set -e
  fi
  seconds=$(( $(now_in_seconds) - started_at ))
  echo "$status $seconds" > "$(parallel_status_file "$step_name")"
  log_info "[$(parallel_elapsed) s] $step_name $(describe_exit_status "$status") ($seconds s)"
}

# Starts a command in the background, in its own process group (its own steps record their
# status files), so stop_parallel_jobs can stop it with everything it started.
start_background_job() {
  spawn_process_group run_ignoring_status "$@"
  PARALLEL_JOB_PIDS+=("$!")
  echo "$!" >> "$(parallel_jobs_file)"
}

# A one-step background job.
start_timed_job() {
  local step_name="$1"
  shift
  start_background_job run_timed_step "$step_name" "$@"
}

step_has_finished() {
  local step_name="$1"
  [ -f "$(parallel_status_file "$step_name")" ]
}

step_exit_status() {
  local step_name="$1"
  cut -d' ' -f1 < "$(parallel_status_file "$step_name")"
}

step_seconds() {
  local step_name="$1"
  cut -d' ' -f2 < "$(parallel_status_file "$step_name")"
}

# True when every given step finished with status 0 (a step that never ran counts as failed).
all_steps_passed() {
  local step_name
  for step_name in "$@"; do
    if ! step_has_finished "$step_name"; then
      return 1
    fi
    if [ "$(step_exit_status "$step_name")" -ne 0 ]; then
      return 1
    fi
  done
}

any_background_job_running() {
  local job_pid
  for job_pid in ${PARALLEL_JOB_PIDS[@]+"${PARALLEL_JOB_PIDS[@]}"}; do
    if kill -0 "$job_pid" 2>/dev/null; then
      return 0
    fi
  done
  return 1
}

# Waits until the given steps have finished (or every background job has ended).
wait_for_steps() {
  local step_name pending=true
  while [ "$pending" = "true" ]; do
    pending=false
    for step_name in "$@"; do
      if ! step_has_finished "$step_name"; then
        pending=true
      fi
    done
    if [ "$pending" = "true" ] && ! any_background_job_running; then
      log_warn "Every background job ended, but not every step reported: $*"
      return 0
    fi
    if [ "$pending" = "true" ]; then
      sleep 2
    fi
  done
}

wait_for_background_jobs() {
  local job_pid
  for job_pid in ${PARALLEL_JOB_PIDS[@]+"${PARALLEL_JOB_PIDS[@]}"}; do
    wait "$job_pid" || true
  done
  # All ended: nothing left to stop, and the numbers may be reused.
  PARALLEL_JOB_PIDS=()
  rm -f "$(parallel_jobs_file)"
}

# The last lines of a failed step's log, so the cause shows without opening the file.
print_failed_step_tails() {
  local step_name
  for step_name in "$@"; do
    if ! step_has_finished "$step_name"; then
      continue
    fi
    if [ "$(step_exit_status "$step_name")" -eq 0 ]; then
      continue
    fi
    log_step "The end of $step_name's log ($(relative_to_repo "$(parallel_log_file "$step_name")"))"
    tail -n 25 "$(parallel_log_file "$step_name")" >&2
  done
}
