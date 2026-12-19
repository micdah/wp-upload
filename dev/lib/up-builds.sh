# shellcheck shell=bash
# Builds that `up test` runs beside WordPress.
#
# Why: the app image and the companion plugin build (with the runner image and `npm ci` it
# needs) don't need WordPress, so `up test` runs them while WordPress starts and installs.
# `up` also runs inside steps of `test all` and the sharded suites, so the caller's parallel
# context (dev/lib/parallel.sh) and traps are saved and restored around these jobs.

BUILDS_BESIDE_WORDPRESS=()
BUILD_JOB_PIDS=()
SAVED_PARALLEL_DIR=""
SAVED_PARALLEL_STARTED_AT=0
SAVED_PARALLEL_JOB_PIDS=()
SAVED_TRAPS=""
APP_IMAGE_BUILT=false

# Per stack: extra test stacks can come up at the same time.
builds_beside_wordpress_dir() {
  printf '%s/up/stack-%s' "$RESULTS_DIR" "$WPU_STACK_INDEX"
}

# Only what this `up` needs: extra test stacks run the image the main stack built, and a
# current plugin build (or one earlier in this dev/run) isn't built again.
choose_builds_beside_wordpress() {
  BUILDS_BESIDE_WORDPRESS=()
  if [ "$WPU_STACK_INDEX" -eq 1 ]; then
    BUILDS_BESIDE_WORDPRESS+=(app-image)
  fi
  if [ "$PLUGIN_BUILT" != "true" ] && ! plugin_build_is_current; then
    BUILDS_BESIDE_WORDPRESS+=(companion-plugin)
  fi
}

run_build_beside_wordpress() {
  local build_name="$1"
  case "$build_name" in
    app-image)
      build_test_app_image
      ;;
    companion-plugin)
      ensure_plugin_build_current up
      ;;
  esac
}

save_caller_parallel_context() {
  SAVED_PARALLEL_DIR="$PARALLEL_DIR"
  SAVED_PARALLEL_STARTED_AT="$PARALLEL_STARTED_AT"
  SAVED_PARALLEL_JOB_PIDS=(${PARALLEL_JOB_PIDS[@]+"${PARALLEL_JOB_PIDS[@]}"})
  SAVED_TRAPS="$(trap -p INT TERM EXIT)"
}

# Why: a later interrupt would otherwise report stopping background jobs that already ended.
restore_caller_parallel_context() {
  PARALLEL_DIR="$SAVED_PARALLEL_DIR"
  PARALLEL_STARTED_AT="$SAVED_PARALLEL_STARTED_AT"
  PARALLEL_JOB_PIDS=(${SAVED_PARALLEL_JOB_PIDS[@]+"${SAVED_PARALLEL_JOB_PIDS[@]}"})
  trap - INT TERM EXIT
  eval "$SAVED_TRAPS"
}

start_builds_beside_wordpress() {
  choose_builds_beside_wordpress
  BUILD_JOB_PIDS=()
  if [ "${#BUILDS_BESIDE_WORDPRESS[@]}" -eq 0 ]; then
    return 0
  fi
  save_caller_parallel_context
  parallel_begin "$(builds_beside_wordpress_dir)"
  # Kept in the list, so an interrupt during `up` still stops the caller's jobs too.
  PARALLEL_JOB_PIDS=(${SAVED_PARALLEL_JOB_PIDS[@]+"${SAVED_PARALLEL_JOB_PIDS[@]}"})

  log_step "Building beside WordPress: ${BUILDS_BESIDE_WORDPRESS[*]}"
  local build_name
  for build_name in "${BUILDS_BESIDE_WORDPRESS[@]}"; do
    start_timed_job "$build_name" run_build_beside_wordpress "$build_name"
    BUILD_JOB_PIDS+=("$!")
  done
}

# The builds ran in background shells, so what they did is recorded here for the rest of this
# dev/run. The plugin job also made the runner ready (image, volumes): it builds through it.
record_builds_beside_wordpress() {
  local build_name
  for build_name in "${BUILDS_BESIDE_WORDPRESS[@]}"; do
    case "$build_name" in
      app-image)
        APP_IMAGE_BUILT=true
        ;;
      companion-plugin)
        RUNNER_READY=true
        PLUGIN_BUILT=true
        ;;
    esac
  done
}

# Waits for the builds; a failed one fails `up` with the end of its log.
finish_builds_beside_wordpress() {
  if [ "${#BUILD_JOB_PIDS[@]}" -eq 0 ]; then
    return 0
  fi
  local job_pid
  for job_pid in "${BUILD_JOB_PIDS[@]}"; do
    wait "$job_pid" || true
  done
  BUILD_JOB_PIDS=()
  rm -f "$(parallel_jobs_file)"

  local build_name failed_builds=()
  for build_name in "${BUILDS_BESIDE_WORDPRESS[@]}"; do
    if ! all_steps_passed "$build_name"; then
      failed_builds+=("$build_name")
    fi
  done
  if [ "${#failed_builds[@]}" -gt 0 ]; then
    print_failed_step_tails "${failed_builds[@]}"
    restore_caller_parallel_context
    die "Building beside WordPress failed: ${failed_builds[*]}"
  fi
  restore_caller_parallel_context
  record_builds_beside_wordpress
}
