# shellcheck shell=bash
# Test suites for `dev/run test <suite>` (plan §5.2). Every suite runs inside `runner` (or the
# PHP services), always in a `test` mode project, so local runs and CI are identical.
# Output goes to test-results/<suite>/.
#
# The three tiers (D95, test-speed.md §6):
# - `changed`: while a track works, only the suites and specs its diff can affect
#   (dev/lib/changed.sh);
# - `all`: the full gate once at the end of a track, in parallel (suite_all);
# - `perf-tier`: opt-in, when performance-relevant code changed (suite_perf_tier).

# What `dev/run test all` runs: everything except perf, perf-tier, version-bump and audit
# (audit needs the npm registry).
GATE_SUITES="lint typecheck unit plugin-static plugin-contract server-live e2e-mock e2e-live"
ALL_SUITE_NAMES="$GATE_SUITES perf perf-tier first-tiles version-bump audit changed all"

suite_results_dir() {
  local suite="$1"
  printf '%s/%s' "$RESULTS_DIR" "$suite"
}

# Why: a named volume mounted at node_modules starts out root-owned, and Docker would create
# a missing mount point in the repo as root. Create it as the host user and hand the volume
# to the host user too.
prepare_runner_volumes() {
  mkdir -p "$REPO_ROOT/node_modules"
  compose_run \
    --user 0 \
    --entrypoint chown \
    runner "$WPU_UID:$WPU_GID" "$REPO_ROOT/node_modules" >/dev/null
}

# Builds the runner image (cached; in CI with the buildx GitHub Actions cache).
build_runner_image() {
  log_step "Building the runner image (Playwright $PLAYWRIGHT_VERSION + Node 24)"
  compose build runner
}

# Why: the browsers in the runner image must match @playwright/test exactly (plan §5.3).
# Checked on every run once the e2e workspace exists.
check_playwright_pin() {
  local e2e_manifest="$REPO_ROOT/e2e/package.json"
  if [ ! -f "$e2e_manifest" ]; then
    return 0
  fi
  local pinned_version
  pinned_version="$(sed -n 's/.*"@playwright\/test": *"\([^"]*\)".*/\1/p' "$e2e_manifest" | head -n 1)"
  if [ -z "$pinned_version" ]; then
    log_warn "e2e/package.json has no @playwright/test dependency; can't check the runner's pin."
    return 0
  fi
  if [ "$pinned_version" != "$PLAYWRIGHT_VERSION" ]; then
    die "e2e/package.json pins @playwright/test '$pinned_version', but the runner image is Playwright $PLAYWRIGHT_VERSION. Pin it exactly, or update PLAYWRIGHT_VERSION and PLAYWRIGHT_IMAGE (tag and digest) in dev/lib/common.sh."
  fi
}

RUNNER_READY=false
RUNNER_DEPENDENCIES_READY=false
PLUGIN_BUILT=false

# Arguments after `--` on `dev/run test <suite> -- ...`, for the suite's test runner.
SUITE_EXTRA_ARGS=()

ensure_runner_ready() {
  if [ "$RUNNER_READY" = "true" ]; then
    return 0
  fi
  check_playwright_pin
  build_runner_image
  prepare_runner_volumes
  RUNNER_READY=true
}

# `npm ci` into the node_modules volume when the lockfile changed since the last install. Every
# runner script starts with it; it is a no-op once the marker matches.
# Single-quoted on purpose: it expands inside the runner.
# shellcheck disable=SC2016
runner_install_dependencies_script() {
  printf '%s\n' '
    set -euo pipefail
    lock_hash="$(sha256sum package-lock.json | cut -d" " -f1)"
    marker="node_modules/.wpu-lockfile-sha256"
    if [ "$(cat "$marker" 2>/dev/null || true)" != "$lock_hash" ]; then
      echo "==> npm ci (the lockfile changed)"
      npm ci --no-audit --no-fund
      echo "$lock_hash" > "$marker"
    fi
  '
}

# Installs once, before suites run in parallel: two runners starting at once must never both
# run `npm ci` into the same volume (every test stack of the worktree shares it).
ensure_runner_dependencies() {
  if [ "$RUNNER_DEPENDENCIES_READY" = "true" ]; then
    return 0
  fi
  ensure_runner_ready
  log_step "Checking the runner's node_modules against package-lock.json"
  compose_run runner bash -c "$(runner_install_dependencies_script)"
  RUNNER_DEPENDENCIES_READY=true
}

# Builds the companion plugin once per dev/run invocation. Everything after it (plugin-static,
# plugin-contract, the seeds, perf, the extra stacks) uses that build, and nothing rebuilds
# plugin/dist while a parallel suite copies it into WordPress.
ensure_plugin_built() {
  local suite="$1"
  local results_subdirectory="${2:-}"
  if [ "$PLUGIN_BUILT" = "true" ]; then
    return 0
  fi
  if [ ! -f "$PLUGIN_BUILD_SCRIPT" ]; then
    return 0
  fi
  build_plugin "$suite" "$results_subdirectory"
  PLUGIN_BUILT=true
}

# What plugin/scripts/build.mjs reads. Their hash is stamped next to every build, so `up` can
# tell a current build from a missing or stale one without rebuilding.
PLUGIN_BUILD_INPUT_PATHS=(
  plugin/wp-upload-companion
  plugin/scripts/build.mjs
  plugin/CHANGELOG.md
  plugin/package.json
)
PLUGIN_BUILD_STAMP_FILE="$REPO_ROOT/plugin/dist/.dev-run-build-inputs.sha256"

plugin_build_inputs_hash() {
  hash_input_files "${PLUGIN_BUILD_INPUT_PATHS[@]}" | sha256_of_stdin
}

# True when plugin/dist holds a build of the current sources. The stamp lives inside
# plugin/dist, so deleting the build (or build.mjs emptying it) also drops the stamp.
plugin_build_is_current() {
  if [ ! -f "$PLUGIN_DIST_FILE" ]; then
    return 1
  fi
  if [ ! -f "$PLUGIN_BUILD_STAMP_FILE" ]; then
    return 1
  fi
  local stamped_hash
  stamped_hash="$(cat "$PLUGIN_BUILD_STAMP_FILE")"
  if [ "$stamped_hash" != "$(plugin_build_inputs_hash)" ]; then
    return 1
  fi
  return 0
}

# `up` runs the stack on plugin/dist (test mode installs it; the dev server offers its zip), so
# a fresh worktree needs a build. Hashing the sources is quick, so an unchanged build costs
# nothing; a missing or stale one is built like `test all` and `seed` do.
ensure_plugin_build_current() {
  local suite="$1"
  if [ "$PLUGIN_BUILT" = "true" ]; then
    return 0
  fi
  if [ ! -f "$PLUGIN_BUILD_SCRIPT" ]; then
    return 0
  fi
  if plugin_build_is_current; then
    log_info "The companion plugin build in plugin/dist/ is current."
    return 0
  fi
  log_step "Building the companion plugin (plugin/dist/ is missing or older than its sources)"
  ensure_plugin_built "$suite"
}

# Extra `--env NAME=value` arguments for the next run_in_runner call (plugin-contract tells
# the tests which plugin install they face). Callers set and reset it.
RUNNER_EXTRA_ENV=()

# Runs a bash script in the runner, after `npm ci` when the lockfile changed since the last
# install into the node_modules volume. Output is also saved to test-results/<suite>/ (or
# test-results/<suite>/<subdirectory>/ when one is given), which is WPU_SUITE_RESULTS_DIR.
run_in_runner() {
  local suite="$1"
  local script="$2"
  local results_subdirectory="${3:-}"
  local results_dir
  results_dir="$(suite_results_dir "$suite")"
  if [ -n "$results_subdirectory" ]; then
    results_dir="$results_dir/$results_subdirectory"
  fi
  mkdir -p "$results_dir"
  ensure_runner_ready

  log_step "Suite $suite${results_subdirectory:+ ($results_subdirectory)}"
  compose_run \
    --env WPU_SUITE_RESULTS_DIR="$results_dir" \
    ${RUNNER_EXTRA_ENV[@]+"${RUNNER_EXTRA_ENV[@]}"} \
    runner bash -c "$(runner_install_dependencies_script)
$script" 2>&1 | tee "$results_dir/output.log"
}

# Checked under the stack's lock, so lanes that ask at once bring it up once.
ensure_test_stack_running() {
  with_stack_lock test bring_up_test_stack_unless_ready
}

bring_up_test_stack_unless_ready() {
  if ! stack_is_ready; then
    cmd_up test
    prepare_stack test
  fi
}

# The test stack with a `small` snapshot: seeded (or restored from the seed cache) when the
# stack has none yet. `dev/run test all` runs this once up front, beside the static suites.
ensure_seeded_test_stack() {
  ensure_test_stack_running
  with_stack_lock test seed_small_unless_current
}

# Checked under the stack's lock, so a lane that waited for another lane's seed reuses it.
seed_small_unless_current() {
  if ! seeded_snapshot_is_current small; then
    seed_small_profile
  fi
}

# Live suites need the test stack with the seeded `small` profile, freshly restored.
prepare_live_stack() {
  ensure_seeded_test_stack
  log_step "Restoring the 'small' snapshot"
  restore_snapshot small
  after_restore
}

collect_stack_logs() {
  local logs_dir="$RESULTS_DIR/logs"
  local label
  label="$(stack_label "$WPU_MODE")"
  mkdir -p "$logs_dir"
  compose logs --no-color --timestamps > "$logs_dir/$label-compose.log" 2>&1 || true
  wpcli_shell 'cat /var/www/html/wp-content/debug.log 2>/dev/null || true' > "$logs_dir/$label-wp-debug.log" || true
  log_info "Logs saved to ${logs_dir#"$REPO_ROOT"/}/"
}

# ---- Suites -----------------------------------------------------------------------------

suite_lint() {
  run_in_runner lint 'npm run check'
}

suite_typecheck() {
  run_in_runner typecheck 'npm run typecheck --workspaces --if-present'
}

# The server tests read client/dist, so build first (as ci.yml does). dev/run's own tests
# (dev/tests/*.sh, dev/perf/*.test.mjs) run here too: they need no stack.
suite_unit() {
  run_in_runner unit '
    for dev_test in dev/tests/*.sh; do
      bash "$dev_test"
    done
    node --test "dev/perf/*.test.mjs"
    npm run build
    npm run test -w server
    if node -e "process.exit(require(\"./client/package.json\").scripts?.test ? 0 : 1)"; then
      npm run test -w client
    fi
  '
}

# ---- plugin-static ---------------------------------------------------------------------------

# Builds the plugin with P1's build script (plugin/scripts/build.mjs) in the runner, and checks
# that the single file D30 names exists.
build_plugin() {
  local suite="$1"
  local results_subdirectory="${2:-}"
  local inputs_hash
  # Hashed before the build, so a source edited while it runs leaves the stamp stale.
  inputs_hash="$(plugin_build_inputs_hash)"
  run_in_runner "$suite" 'node plugin/scripts/build.mjs' "$results_subdirectory"
  if [ ! -f "$PLUGIN_DIST_FILE" ]; then
    die "plugin/scripts/build.mjs didn't produce ${PLUGIN_DIST_FILE#"$REPO_ROOT"/} (D30)."
  fi
  printf '%s\n' "$inputs_hash" > "$PLUGIN_BUILD_STAMP_FILE"
}

# php -l over everything under plugin/ (sources, scripts and, once built, the single file in
# plugin/dist/), on the oldest and newest supported PHP versions.
lint_plugin_php() {
  local php_service="$1"
  local results_dir="$2"
  local lint_script='
    set -eu
    php --version | head -n 1
    find plugin -name "*.php" -not -path "plugin/vendor/*" -not -path "*/node_modules/*" -print0 \
      | xargs -0 -n 1 php -l > /dev/null
    echo "php -l: no syntax errors"
  '
  log_step "plugin-static: php -l on $php_service"
  compose_run "$php_service" sh -c "$lint_script" 2>&1 | tee "$results_dir/$php_service-lint.log"
}

# php -l on PHP 7.4 over the shipped files only (the source and the built single file). The
# file can be dropped into mu-plugins, where WordPress doesn't check `Requires PHP`, so it must
# parse on old PHP for its minimum check to run and log (P1 handoff §2, CR-4). Tests and
# dev-only files may use newer syntax.
lint_shipped_plugin_php74() {
  local results_dir="$1"
  local lint_script='
    set -eu
    php --version | head -n 1
    find plugin/wp-upload-companion plugin/dist/wp-upload-companion -name "*.php" -print0 \
      | xargs -0 -n 1 php -l > /dev/null
    echo "php -l: no syntax errors in the shipped files"
  '
  log_step "plugin-static: php -l on php74 (shipped files)"
  compose_run php74 sh -c "$lint_script" 2>&1 | tee "$results_dir/php74-lint.log"
}

# PHPStan config files PHPStan itself picks up from plugin/.
plugin_phpstan_config() {
  local config_name
  for config_name in phpstan.neon phpstan.neon.dist phpstan.dist.neon; do
    if [ -f "$REPO_ROOT/plugin/$config_name" ]; then
      printf '%s' "$config_name"
      return 0
    fi
  done
  return 1
}

# PHPStan with WordPress stubs (D30): composer installs plugin/composer.lock from the pinned
# composer image into the plugin_vendor volume, then PHPStan runs on PHP 8.4.
run_plugin_phpstan() {
  local results_dir="$1"
  local config_name="$2"
  # The named volume starts out root-owned; composer runs as the host user.
  compose_run --user 0 --entrypoint chown composer "$WPU_UID:$WPU_GID" "$REPO_ROOT/plugin/vendor" >/dev/null

  log_step "plugin-static: composer install (plugin/composer.lock)"
  compose_run composer install --no-progress --prefer-dist 2>&1 | tee "$results_dir/composer.log"

  log_step "plugin-static: PHPStan ($config_name) on php84"
  compose_run \
    --workdir "$REPO_ROOT/plugin" \
    php84 php -d memory_limit=1G vendor/bin/phpstan analyse \
    --configuration="$config_name" \
    --no-progress \
    --no-interaction \
    2>&1 | tee "$results_dir/phpstan.log"
}

# plan §6: the single-file build and zip, `php -l` on PHP 8.1 and 8.4 (including the built
# file; the shipped files also on 7.4), and PHPStan. Everything that can run does; then a missing piece reports "not
# available yet", so the gate never passes without it.
suite_plugin_static() {
  if [ ! -d "$PLUGIN_SOURCE_DIR" ]; then
    not_available "plugin-static: plugin/wp-upload-companion/ doesn't exist yet (track P1)."
  fi
  local results_dir
  results_dir="$(suite_results_dir plugin-static)"
  mkdir -p "$results_dir"
  local missing=""

  if [ -f "$PLUGIN_BUILD_SCRIPT" ]; then
    ensure_plugin_built plugin-static
    lint_shipped_plugin_php74 "$results_dir"
  else
    missing="$missing plugin/scripts/build.mjs (track P1);"
  fi

  local php_service
  for php_service in php81 php84; do
    lint_plugin_php "$php_service" "$results_dir"
  done

  local config_name=""
  if [ ! -f "$REPO_ROOT/plugin/composer.lock" ]; then
    missing="$missing plugin/composer.json + composer.lock for PHPStan (track P1);"
  elif ! config_name="$(plugin_phpstan_config)"; then
    missing="$missing plugin/phpstan.neon(.dist) for PHPStan (track P1);"
  else
    run_plugin_phpstan "$results_dir" "$config_name"
  fi

  if [ -n "$missing" ]; then
    not_available "plugin-static: missing${missing%;}."
  fi
}

# ---- plugin-contract -------------------------------------------------------------------------

# The plugin API level the server requires (PLUGIN_API_REQUIRED in
# server/src/routes/library/bootstrap.ts), printed as "<major> <minMinor>". Why read the
# source: it is the one place the level is declared, so the oldest supported plugin follows
# it without a second number to keep in step (D48(4)).
server_required_plugin_api() {
  local declaration major min_minor
  declaration="$(grep -E 'PLUGIN_API_REQUIRED *= *\{' "$SERVER_PLUGIN_API_FILE" | head -n 1 || true)"
  major="$(printf '%s' "$declaration" | sed -n 's/.*major: *\([0-9][0-9]*\).*/\1/p')"
  min_minor="$(printf '%s' "$declaration" | sed -n 's/.*minMinor: *\([0-9][0-9]*\).*/\1/p')"
  if [ -z "$major" ] || [ -z "$min_minor" ]; then
    die "Could not read PLUGIN_API_REQUIRED = { major, minMinor } from ${SERVER_PLUGIN_API_FILE#"$REPO_ROOT"/}."
  fi
  printf '%s %s' "$major" "$min_minor"
}

# The contract level (WPU_API, "major.minor") of the plugin at a git ref, or nothing when that
# ref has no readable entry file.
plugin_api_at_ref() {
  local ref="$1"
  git -C "$REPO_ROOT" show "$ref:$PLUGIN_ENTRY_PATH" 2>/dev/null \
    | sed -n "s/^const WPU_API *= *'\([0-9][0-9]*\.[0-9][0-9]*\)'.*/\1/p" \
    | head -n 1
}

# True when a "major.minor" API level meets the server's required major and minMinor
# (contract §2.4: the same major, and at least that minor).
plugin_api_is_supported() {
  local api="$1"
  local required_major="$2"
  local required_min_minor="$3"
  local api_major="${api%%.*}"
  local api_minor="${api#*.}"
  if [ "$api_major" -ne "$required_major" ]; then
    return 1
  fi
  [ "$api_minor" -ge "$required_min_minor" ]
}

# The git ref of the oldest supported plugin release: the oldest `plugin-v*` tag whose WPU_API
# meets the server's PLUGIN_API_REQUIRED (D48(4)). Nothing before the first release, or when no
# release meets it (then the current build is the oldest). WPU_PLUGIN_OLDEST_REF overrides it
# with any git ref (for testing). Release tags are plain semver, so version order is enough.
oldest_supported_plugin_ref() {
  if [ -n "${WPU_PLUGIN_OLDEST_REF:-}" ]; then
    printf '%s' "$WPU_PLUGIN_OLDEST_REF"
    return 0
  fi
  local required required_major required_min_minor tag api
  required="$(server_required_plugin_api)"
  required_major="${required% *}"
  required_min_minor="${required#* }"
  for tag in $(git -C "$REPO_ROOT" tag --list 'plugin-v*' --sort=version:refname); do
    api="$(plugin_api_at_ref "$tag")"
    if [ -z "$api" ]; then
      continue
    fi
    if plugin_api_is_supported "$api" "$required_major" "$required_min_minor"; then
      printf '%s' "$tag"
      return 0
    fi
  done
}

# Builds the plugin as it was at a git ref, with that ref's own build script, into
# dev/.build/plugin-oldest/. Sets OLDEST_PLUGIN_DIST_DIR.
build_plugin_at_ref() {
  local ref="$1"
  log_step "plugin-contract: building the oldest supported plugin ($ref)"
  rm -rf "$OLDEST_PLUGIN_BUILD_ROOT"
  mkdir -p "$OLDEST_PLUGIN_BUILD_ROOT"
  git -C "$REPO_ROOT" archive "$ref" plugin | tar -x -C "$OLDEST_PLUGIN_BUILD_ROOT"
  local build_script="${OLDEST_PLUGIN_BUILD_ROOT#"$REPO_ROOT"/}/plugin/scripts/build.mjs"
  run_in_runner plugin-contract "node '$build_script'" oldest-build
  OLDEST_PLUGIN_DIST_DIR="$OLDEST_PLUGIN_BUILD_ROOT/plugin/dist/wp-upload-companion"
  if [ ! -f "$OLDEST_PLUGIN_DIST_DIR/wp-upload-companion.php" ]; then
    die "The build of $ref didn't produce plugin/dist/wp-upload-companion/wp-upload-companion.php."
  fi
}

# Puts the restored `small` stack into one of the three installs the contract tests run on
# (plan §2.6, D30):
#   plugin     the current build as a regular plugin (what every restore sets up)
#   oldest     the oldest supported build as a regular plugin, on a site without plugin state
#   mu-plugin  the current single file in mu-plugins/, on a site without plugin state
# "Without plugin state" runs the plugin's uninstall steps first, so schema creation without
# an activation hook (mu-plugins) and a fresh install of the old release are both exercised.
install_companion_for_contract_run() {
  local install_name="$1"
  restore_snapshot small
  after_restore
  case "$install_name" in
    plugin)
      ;;
    oldest)
      wpcli eval-file /opt/wpu/setup/companion-uninstall.php
      install_companion_build "$OLDEST_PLUGIN_DIST_DIR" plugin
      activate_plugin wp-upload-companion
      ;;
    mu-plugin)
      wpcli eval-file /opt/wpu/setup/companion-uninstall.php
      install_companion_build "$PLUGIN_DIST_DIR" mu-plugin
      ;;
    *)
      die "Unknown plugin install '$install_name'."
      ;;
  esac
}

# The installs plugin-contract runs on: WPU_CONTRACT_INSTALLS (space-separated), default all
# three. Targeted runs while a track works use `WPU_CONTRACT_INSTALLS=plugin` (test-speed.md §6a).
CONTRACT_INSTALL_NAMES="plugin oldest mu-plugin"

contract_installs() {
  local installs="${WPU_CONTRACT_INSTALLS:-$CONTRACT_INSTALL_NAMES}"
  local install_name
  if [ -z "${installs// /}" ]; then
    die "WPU_CONTRACT_INSTALLS is empty; use any of: $CONTRACT_INSTALL_NAMES."
  fi
  for install_name in $installs; do
    case " $CONTRACT_INSTALL_NAMES " in
      *" $install_name "*)
        ;;
      *)
        die "Unknown install '$install_name' in WPU_CONTRACT_INSTALLS; use any of: $CONTRACT_INSTALL_NAMES."
        ;;
    esac
  done
  echo "$installs"
}

# The full contract runs on the regular install and on `oldest`: that is a different code
# version, so anything in the contract can differ there. `mu-plugin` is the same code in another
# place and runs the install-sensitive subset (plugin/tests/contract/install-sensitive.ts, which
# states the rule for adding a spec to it).
contract_scope_for_install() {
  local install_name="$1"
  if [ "$install_name" = "mu-plugin" ]; then
    echo "install-sensitive"
  else
    echo "all"
  fi
}

# One contract run. The tests get WPU_PLUGIN_INSTALL=plugin|oldest|mu-plugin and
# WPU_CONTRACT_SCOPE=all|install-sensitive (plugin/vitest.config.ts), and their results go to
# test-results/plugin-contract/<install>/. Records a failed run in CONTRACT_FAILED_RUNS.
run_contract_tests_on() {
  local install_name="$1"
  local scope status
  scope="$(contract_scope_for_install "$install_name")"
  log_step "plugin-contract: the '$install_name' install ($scope)"
  set +e
  (
    set -e
    install_companion_for_contract_run "$install_name"
    RUNNER_EXTRA_ENV=(
      --env "WPU_PLUGIN_INSTALL=$install_name"
      --env "WPU_CONTRACT_SCOPE=$scope"
    )
    run_in_runner plugin-contract \
      "cd plugin && npx vitest run --config vitest.config.ts $(quoted_extra_args)" \
      "$install_name"
  )
  status=$?
  set -e
  if [ "$status" -ne 0 ]; then
    CONTRACT_FAILED_RUNS="$CONTRACT_FAILED_RUNS $install_name"
  fi
}

# Sets OLDEST_PLUGIN_DIST_DIR: the oldest supported release's build, or the current build.
prepare_oldest_plugin_build() {
  local oldest_ref
  oldest_ref="$(oldest_supported_plugin_ref)"
  if [ -n "$oldest_ref" ]; then
    build_plugin_at_ref "$oldest_ref"
  else
    log_info "No plugin-v* release meets the server's PLUGIN_API_REQUIRED yet: the oldest supported build is the current build."
    OLDEST_PLUGIN_DIST_DIR="$PLUGIN_DIST_DIR"
  fi
}

# plan §6 and contract §2.4: the contract tests (P1's plugin/vitest.config.ts, run from
# plugin/) against the current build as a regular plugin and against the oldest supported
# build (every spec), and the install-sensitive subset with the current build in mu-plugins/. The plugin is built first, so the integration job needs no plugin-static run.
# Every install runs even after a failure; the main stack ends on the regular install again.
#
# The installs run at once, each on its own stack (WPU_CONTRACT_PARALLEL=false: one after
# another on the main stack): `plugin` on the main stack, the others on extra stacks from
# CONTRACT_FIRST_EXTRA_STACK on, restored from the main stack's `small` snapshot, so the
# full run on `oldest` and the subset on `mu-plugin` run beside the full run on `plugin`
# instead of after it. `test all` moves them past the stacks e2e-live uses.
CONTRACT_FIRST_EXTRA_STACK=2

contract_runs_in_parallel() {
  local installs="$1"
  if [ "${WPU_CONTRACT_PARALLEL:-${MEMORY_CONTRACT_PARALLEL:-true}}" = "false" ]; then
    return 1
  fi
  # shellcheck disable=SC2086
  set -- $installs
  [ "$#" -gt 1 ]
}

# One install on the current (extra) stack: the main stack's snapshot first, then the run.
run_contract_tests_on_extra_stack() {
  local install_name="$1"
  ensure_extra_test_stack_running
  import_snapshot_from_file small "$SHARD_SNAPSHOT_FILE"
  CONTRACT_FAILED_RUNS=""
  run_contract_tests_on "$install_name"
  collect_stack_logs
  if [ -n "$CONTRACT_FAILED_RUNS" ]; then
    return 1
  fi
}

run_contract_tests_on_main_stack() {
  local install_name="$1"
  CONTRACT_FAILED_RUNS=""
  run_contract_tests_on "$install_name"
  if [ -n "$CONTRACT_FAILED_RUNS" ]; then
    return 1
  fi
}

# Every install at once; sets CONTRACT_FAILED_RUNS from their results. Each run's log and
# status are in test-results/plugin-contract/stacks/.
run_contract_installs_in_parallel() {
  local installs="$1"
  local install_name stack_index
  local next_extra_stack="$CONTRACT_FIRST_EXTRA_STACK"
  local step_names=()
  ensure_runner_dependencies
  export_main_snapshot_for_extra_stacks
  parallel_begin "$(suite_results_dir plugin-contract)/stacks"
  for install_name in $installs; do
    step_names+=("$install_name")
    if [ "$install_name" = "plugin" ]; then
      start_timed_job "$install_name" run_contract_tests_on_main_stack "$install_name"
      continue
    fi
    stack_index="$next_extra_stack"
    next_extra_stack=$(( next_extra_stack + 1 ))
    if [ "$stack_index" -gt "$MAX_TEST_STACKS" ]; then
      die "plugin-contract has no test stack left for '$install_name' (a worktree has $MAX_TEST_STACKS)."
    fi
    log_info "plugin-contract: '$install_name' runs on test stack $stack_index"
    start_timed_job "$install_name" in_test_stack "$stack_index" \
      run_contract_tests_on_extra_stack "$install_name"
  done
  wait_for_background_jobs
  # shellcheck disable=SC2046
  stop_extra_test_stacks $(seq "$CONTRACT_FIRST_EXTRA_STACK" $(( next_extra_stack - 1 )))

  CONTRACT_FAILED_RUNS=""
  for install_name in "${step_names[@]}"; do
    if [ "$(step_exit_status "$install_name")" -ne 0 ]; then
      CONTRACT_FAILED_RUNS="$CONTRACT_FAILED_RUNS $install_name"
    fi
  done
  if [ -n "$CONTRACT_FAILED_RUNS" ]; then
    # shellcheck disable=SC2086
    print_failed_step_tails $CONTRACT_FAILED_RUNS
  fi
}

suite_plugin_contract() {
  if [ ! -f "$REPO_ROOT/plugin/vitest.config.ts" ]; then
    not_available "plugin-contract: plugin/vitest.config.ts and plugin/tests/contract/ don't exist yet (track P1)."
  fi
  if [ ! -f "$PLUGIN_BUILD_SCRIPT" ]; then
    not_available "plugin-contract: plugin/scripts/build.mjs doesn't exist yet (track P1)."
  fi
  local installs
  installs="$(contract_installs)"
  plan_extra_stacks_by_memory plugin-contract
  ensure_plugin_built plugin-contract build
  prepare_live_stack

  case " $installs " in
    *" oldest "*)
      prepare_oldest_plugin_build
      ;;
  esac

  CONTRACT_FAILED_RUNS=""
  local install_name
  if contract_runs_in_parallel "$installs"; then
    run_contract_installs_in_parallel "$installs"
  else
    for install_name in $installs; do
      run_contract_tests_on "$install_name"
    done
  fi
  local failed_runs="$CONTRACT_FAILED_RUNS"

  log_step "Back to the regular install"
  restore_snapshot small
  after_restore
  collect_stack_logs
  if [ -n "$failed_runs" ]; then
    log_warn "plugin-contract failed on:$failed_runs"
    return 1
  fi
}

# The server's live specs against the restored `small` seed. Arguments after `--` go to
# Vitest (e.g. one spec file, relative to server/). The heavy upload spec
# (*.heavy.live.spec.ts) only runs with WPU_PERF=1, which the perf tier sets.
suite_server_live() {
  if [ ! -f "$REPO_ROOT/server/vitest.live.config.ts" ]; then
    not_available "server-live: server/vitest.live.config.ts doesn't exist yet (track S1)."
  fi
  prepare_live_stack
  run_in_runner server-live "cd server && npx vitest run --config vitest.live.config.ts $(quoted_extra_args)"
  collect_stack_logs
}

require_e2e_workspace() {
  local suite="$1"
  if [ ! -f "$REPO_ROOT/e2e/package.json" ] || [ ! -f "$REPO_ROOT/e2e/playwright.config.ts" ]; then
    not_available "$suite: the e2e/ workspace or e2e/playwright.config.ts doesn't exist yet."
  fi
}

# Arguments after `--` on the dev/run command line, shell-quoted for a runner script.
quoted_extra_args() {
  local quoted=""
  local argument
  for argument in ${SUITE_EXTRA_ARGS[@]+"${SUITE_EXTRA_ARGS[@]}"}; do
    quoted="$quoted $(printf '%q' "$argument")"
  done
  printf '%s' "$quoted"
}

# The VITE_MOCK build the proxy serves under /wp-upload-mock/ (CR-6 in the M0 handoff).
# Track F2's client/vite.mock.config.ts makes it (MSW and its worker included) and writes it
# to dev/.build/mock-dist/ (F2's CR-F2-6). Vite empties that directory but keeps it, so the
# proxy's mount stays valid.
mock_build_script() {
  printf '%s\n' 'npm run build:mock -w client'
}

# The mock project needs only the proxy (which serves the mock build), but the proxy is part
# of the test stack, so the stack must be up. No WordPress data is involved, so `test all`
# runs it beside the WordPress suites. WPU_PERF=1 (the perf tier) reaches the runner through
# compose.test.yml.
#
# WPU_E2E_MOCK_SHARD=<i>/<n> runs only shard i of n: the spec files spread by their known
# durations (dev/lib/shards.sh), so CI can split the suite over runners. Arguments after `--`
# (a targeted run, the perf tier's a1-perf) win over it. A full run records the files'
# durations for that.
suite_e2e_mock() {
  local shard selection status
  require_e2e_workspace e2e-mock
  ensure_test_stack_running
  shard="$(e2e_mock_shard)"
  selection="$(quoted_extra_args)"
  if [ -n "$shard" ] && [ "${#SUITE_EXTRA_ARGS[@]}" -gt 0 ]; then
    log_info "WPU_E2E_MOCK_SHARD is ignored: the run names its own specs."
    shard=""
  fi
  if [ -n "$shard" ]; then
    selection="$(mock_shard_spec_files "${shard% *}" "${shard#* }" | tr '\n' ' ')"
    if [ -z "${selection// /}" ]; then
      die "e2e-mock shard ${shard% *} of ${shard#* } has no spec files; use fewer shards."
    fi
    log_info "e2e-mock shard ${shard% *} of ${shard#* }: $selection"
  fi
  set +e
  run_in_runner e2e-mock "
    ( $(mock_build_script) )
    npx playwright test --config e2e/playwright.config.ts --project=mock $selection
  "
  status=$?
  set -e
  if [ -z "$shard" ] && [ "${#SUITE_EXTRA_ARGS[@]}" -eq 0 ]; then
    record_spec_durations "$E2E_MOCK_DURATIONS_FILE" "$(suite_results_dir e2e-mock)/junit.xml"
  fi
  return "$status"
}

# The live project drives the production image under /wp-upload/ against the restored
# `small` seed. The app is rebuilt first (cached layers), so it always runs this worktree's
# code. Live specs share one WordPress, so within a stack they run one file at a time; the
# files are spread over WPU_LIVE_SHARDS stacks (dev/lib/shards.sh). A targeted run
# (`-- <files or options>`) uses one stack.
#
# E2E_LIVE_FIRST_STACK is the first stack it uses: 1 (the main stack) on its own; `test all`
# sets 2, so e2e-live runs on extra stacks while plugin-contract and server-live use the main one.
E2E_LIVE_FIRST_STACK=1

suite_e2e_live() {
  require_e2e_workspace e2e-live
  local shard_count
  if [ "${#SUITE_EXTRA_ARGS[@]}" -gt 0 ]; then
    shard_count=1
  else
    plan_extra_stacks_by_memory e2e-live
    shard_count="$(live_shard_count)"
  fi
  if [ $(( E2E_LIVE_FIRST_STACK + shard_count - 1 )) -gt "$MAX_TEST_STACKS" ]; then
    die "e2e-live can't use stacks $E2E_LIVE_FIRST_STACK to $(( E2E_LIVE_FIRST_STACK + shard_count - 1 )): a worktree has $MAX_TEST_STACKS. Lower WPU_LIVE_SHARDS."
  fi
  if [ "$shard_count" -eq 1 ] && [ "$E2E_LIVE_FIRST_STACK" -eq 1 ]; then
    run_e2e_live_on_main_stack
  else
    run_e2e_live_sharded "$shard_count" "$E2E_LIVE_FIRST_STACK"
  fi
}

run_e2e_live_on_main_stack() {
  local status
  prepare_live_stack
  start_test_app
  set +e
  run_in_runner e2e-live "
    npx playwright test --config e2e/playwright.config.ts --project=live --workers=1 $(quoted_extra_args)
  "
  status=$?
  set -e
  # A targeted run may time only part of a file.
  if [ "${#SUITE_EXTRA_ARGS[@]}" -eq 0 ]; then
    record_spec_durations "$E2E_LIVE_DURATIONS_FILE" "$(suite_results_dir e2e-live)/junit.xml"
  fi
  collect_stack_logs
  return "$status"
}

# One shard on the current stack, its results in test-results/e2e-live/shard-<n>/: the spec
# files plan_live_shards gave shard n, or Playwright's --shard=n/N when it planned none (a
# targeted run passes its own arguments instead).
run_e2e_live_shard() {
  local shard_number="$1"
  local shard_count="$2"
  local shard_selection status
  if [ "${#SUITE_EXTRA_ARGS[@]}" -gt 0 ]; then
    shard_selection="$(quoted_extra_args)"
  elif [ -n "$SHARD_SPEC_ASSIGNMENT" ]; then
    shard_selection="$(shard_spec_files "$shard_number" | tr '\n' ' ')"
  else
    shard_selection="--shard=$shard_number/$shard_count"
  fi
  set +e
  run_in_runner e2e-live "
    npx playwright test --config e2e/playwright.config.ts --project=live --workers=1 $shard_selection
  " "shard-$shard_number"
  status=$?
  set -e
  collect_stack_logs
  return "$status"
}

restore_and_run_e2e_live_shard() {
  local shard_number="$1"
  local shard_count="$2"
  restore_extra_test_stack "$SHARD_SNAPSHOT_FILE"
  run_e2e_live_shard "$shard_number" "$shard_count"
}

# e2e-live as <count> shards on the stacks from <first stack> on. First the main stack is
# brought up and seeded, the app image rebuilt and the `small` snapshot exported, while the
# extra stacks start (once per worktree; later runs find them running). Then every stack
# restores that snapshot and runs its shard, all at once. The main stack is only restored and
# used when it is one of the shard stacks. Each shard's log and status are in
# test-results/e2e-live/stacks/, its results in test-results/e2e-live/shard-<n>/.
run_e2e_live_sharded() {
  local shard_count="$1"
  local first_stack="$2"
  local last_stack=$(( first_stack + shard_count - 1 ))
  local step_names=()
  local stack_index shard_number failed_shards=""
  ensure_runner_dependencies
  ensure_test_stack_running
  if [ "$first_stack" -eq 1 ]; then
    start_test_app
  else
    build_test_app_image
  fi

  # Shard results of an earlier run (perhaps with more stacks) would mix with this one's.
  rm -rf "$(suite_results_dir e2e-live)"/shard-*
  parallel_begin "$(suite_results_dir e2e-live)/stacks"
  log_step "e2e-live on test stacks $first_stack to $last_stack (logs in ${PARALLEL_DIR#"$REPO_ROOT"/}/)"
  for (( stack_index = first_stack; stack_index <= last_stack; stack_index++ )); do
    if [ "$stack_index" -gt 1 ]; then
      step_names+=("stack-$stack_index-up")
      start_timed_job "stack-$stack_index-up" in_test_stack "$stack_index" ensure_extra_test_stack_running
    fi
  done
  if [ "$first_stack" -eq 1 ]; then
    prepare_live_stack
  else
    ensure_seeded_test_stack
  fi
  export_main_snapshot_for_extra_stacks
  if [ "${#SUITE_EXTRA_ARGS[@]}" -eq 0 ]; then
    plan_live_shards "$shard_count"
  fi
  wait_for_background_jobs

  step_names=()
  for (( shard_number = 1; shard_number <= shard_count; shard_number++ )); do
    stack_index=$(( first_stack + shard_number - 1 ))
    step_names+=("shard-$shard_number")
    if [ "$stack_index" -eq 1 ]; then
      start_timed_job "shard-$shard_number" run_e2e_live_shard "$shard_number" "$shard_count"
    else
      start_timed_job "shard-$shard_number" in_test_stack "$stack_index" \
        restore_and_run_e2e_live_shard "$shard_number" "$shard_count"
    fi
  done
  wait_for_background_jobs

  if [ "${#SUITE_EXTRA_ARGS[@]}" -eq 0 ]; then
    local junit_reports=()
    for (( shard_number = 1; shard_number <= shard_count; shard_number++ )); do
      junit_reports+=("$(suite_results_dir e2e-live)/shard-$shard_number/junit.xml")
    done
    record_spec_durations "$E2E_LIVE_DURATIONS_FILE" "${junit_reports[@]}"
  fi

  # shellcheck disable=SC2046
  stop_extra_test_stacks $(seq "$first_stack" "$last_stack")

  for (( shard_number = 1; shard_number <= shard_count; shard_number++ )); do
    if [ "$(step_exit_status "shard-$shard_number")" -ne 0 ]; then
      failed_shards="$failed_shards $shard_number"
    fi
    grep -E '^ +[0-9]+ (passed|failed|flaky|skipped|did not run)' \
      "$(parallel_log_file "shard-$shard_number")" \
      | sed "s/^ */    shard $shard_number: /" >&2 || true
  done
  if [ -n "$failed_shards" ]; then
    print_failed_step_tails "${step_names[@]}"
    log_warn "e2e-live failed on shard(s):$failed_shards"
    return 1
  fi
}

# plan §9 and spike X4: times the plugin's /collection, /facets and Uncategorized query (p95
# over 20 runs, budget 300 ms) on the `large` seed, plus core REST and FileBird's own queries
# as a baseline (dev/perf/measure.mjs). Seeds `large` first when there is no snapshot. The
# current plugin build is installed, so it measures this worktree's code.
# D46: a run over budget fails, unless WPU_PERF_REPORT_ONLY=true (the `[perf]` CI job: GitHub's
# runners are slower than the reference machine), which records and reports it only.
suite_perf() {
  ensure_plugin_built perf build
  ensure_test_stack_running
  if ! seeded_snapshot_is_current large; then
    seed_large_profile
  fi
  log_step "Restoring the 'large' snapshot"
  restore_snapshot large
  after_restore

  local results_dir
  results_dir="$(suite_results_dir perf)"
  mkdir -p "$results_dir"
  log_step "perf: FileBird's own queries, in-process"
  wpcli eval-file /opt/wpu/perf/filebird-queries.php "${WPU_PERF_RUNS:-20}" \
    > "$results_dir/filebird-in-process.json"
  RUNNER_EXTRA_ENV=(
    --env "WPU_PERF_RUNS=${WPU_PERF_RUNS:-20}"
    --env "WPU_PERF_REPORT_ONLY=${WPU_PERF_REPORT_ONLY:-false}"
  )
  run_in_runner perf "node dev/perf/measure.mjs $(quoted_extra_args)"
  RUNNER_EXTRA_ENV=()
  collect_stack_logs
}

# Compares shipped plugin source against a base commit (plan §2.6). The base comes from
# --base <sha> (CI passes github.event.before). An empty or all-zero base (a branch's first
# push) falls back to the merge base with origin/master.
suite_version_bump() {
  local base_commit="${1:-}"
  if [ ! -f "$REPO_ROOT/plugin/scripts/check-version-bump.mjs" ]; then
    not_available "version-bump: plugin/scripts/check-version-bump.mjs doesn't exist yet (orchestrator)."
  fi
  if [ -z "$base_commit" ] || [ -z "${base_commit//0/}" ]; then
    base_commit="$(git -C "$REPO_ROOT" merge-base HEAD origin/master)"
    log_info "No base commit given; using the merge base with origin/master ($base_commit)."
  fi
  run_in_runner version-bump "node plugin/scripts/check-version-bump.mjs --base '$base_commit'"
}

# Fails on high or critical npm advisories (scripts/audit-dependencies.mjs). Needs the npm
# registry, so it isn't part of `all`; an unreachable registry fails it rather than passing.
suite_audit() {
  run_in_runner audit "node scripts/audit-dependencies.mjs"
}

# ---- all (the full gate, in parallel) ------------------------------------------------------
#
# Two phases, each suite with its own log in test-results/all/<suite>.log (the runner's output
# also stays in test-results/<suite>/output.log):
# 1. No stack needed, while the stack starts:
#      static:  lint, typecheck, unit one after another (typecheck and the client build share
#               tsbuildinfo files), and plugin-static beside them;
#      stack:   up, then seed small (a restore from the seed cache when its key matches).
# 2. Once both are done, three lanes at once:
#      wordpress: plugin-contract, then server-live, on the main stack (they share its WordPress;
#                 contract's `oldest` and `mu-plugin` runs use extra stacks N+2 and N+3);
#      e2e-live:  sharded over the extra stacks 2..N+1 (WPU_LIVE_SHARDS), restored from the main
#                 stack's `small` snapshot;
#      e2e-mock:  needs only the main stack's proxy.
#    Phase 2 waits for `unit`: its browser project and the e2e suites are CPU-heavy, and under
#    a loaded machine together they slow each other into timing failures (measured: the client
#    browser specs failed at load 40 with plugin-contract's image work beside them).
# Shared things are prepared before anything runs in parallel: the runner image and volumes,
# `npm ci`, and the plugin build. Every suite runs even after a failure; the run fails when any
# suite (or the stack step) failed or isn't available yet.

run_static_lane() {
  run_timed_step lint run_suite lint
  run_timed_step typecheck run_suite typecheck
  run_timed_step unit run_suite unit
}

run_wordpress_lane() {
  # The extra stacks after e2e-live's (2..N+1) take plugin-contract's other installs.
  CONTRACT_FIRST_EXTRA_STACK=$(( 2 + $(live_shard_count) ))
  run_timed_step plugin-contract run_suite plugin-contract
  run_timed_step server-live run_suite server-live
}

run_e2e_live_on_extra_stacks() {
  E2E_LIVE_FIRST_STACK=2
  run_suite e2e-live
}

# The WordPress suites and e2e-live need the seeded stack. When the `stack` step failed they
# don't start (the summary says "did not run"): started anyway, each would try to bring up and
# seed the same broken stack again. e2e-mock needs only the proxy, so it still runs.
start_wordpress_dependent_lanes() {
  if ! all_steps_passed stack; then
    log_warn "The stack step failed: plugin-contract, server-live and e2e-live don't run."
    return 0
  fi
  start_background_job run_wordpress_lane
  start_timed_job e2e-live run_e2e_live_on_extra_stacks
}

print_all_summary() {
  local all_steps="$1"
  local step_name status_text seconds
  log_step "Summary of 'dev/run test all' ($(parallel_elapsed) s wall time)"
  for step_name in $all_steps; do
    if step_has_finished "$step_name"; then
      status_text="$(describe_exit_status "$(step_exit_status "$step_name")")"
      seconds="$(step_seconds "$step_name") s"
    else
      status_text="did not run"
      seconds="-"
    fi
    log_info "$(printf '%-16s %-18s %6s' "$step_name" "$status_text" "$seconds")"
  done
  log_info "Logs: test-results/all/<suite>.log"
}

suite_all() {
  local all_steps="stack lint typecheck unit plugin-static plugin-contract server-live e2e-mock e2e-live"
  parallel_begin "$RESULTS_DIR/all"
  log_step "dev/run test all: the static suites while the stack starts, then the WordPress suites, e2e-live and e2e-mock at once"

  ensure_runner_dependencies
  ensure_plugin_built all build
  plan_extra_stacks_by_memory all

  start_background_job run_static_lane
  start_timed_job plugin-static run_suite plugin-static
  start_timed_job stack ensure_seeded_test_stack

  wait_for_steps stack unit
  start_wordpress_dependent_lanes
  start_timed_job e2e-mock run_suite e2e-mock

  wait_for_background_jobs
  # shellcheck disable=SC2046
  stop_extra_test_stacks $(recorded_extra_test_stack_indexes)
  print_all_summary "$all_steps"
  # shellcheck disable=SC2086
  print_failed_step_tails $all_steps
  # A step that failed, didn't run, or isn't available yet fails the gate.
  # shellcheck disable=SC2086
  if ! all_steps_passed $all_steps; then
    return 1
  fi
}

# ---- perf-tier (opt-in) ----------------------------------------------------------------------
#
# Run when performance-relevant code changed, and in the final run before a release. Its steps
# run one after another on a quiet machine, because timing budgets only hold when a check runs
# alone. The tier sets WPU_TIMING_BUDGETS=enforce for them, the only place that does:
#   client-timing  the client's timing specs alone (--maxWorkers=1)
#   a1-perf        e2e-mock's 50k flow alone (WPU_PERF=1 lets the @perf-tagged spec run)
#   heavy-upload   one real 24 MP upload that outlasts PHP's time limit (server-live, WPU_PERF=1)
#   perf           seed large (from the seed cache when it matches), then the `perf` suite
#   first-tiles    the production image on the large seed: navigation to the first picture,
#                  cold and warm cache (e2e live/first-tiles.perf.spec.ts)
# Every step runs even after a failure. With WPU_PERF_REPORT_ONLY=true (the `[perf]` CI job,
# GitHub's runners being slower than a developer's machine) the whole tier is report-only:
# `perf` records its budget, and the timing specs run with WPU_TIMING_BUDGETS=report, where only
# a frozen UI fails. Either way their timing lines are collected in
# test-results/perf-tier/timings.md.

PERF_TIER_CLIENT_TIMING_SPECS="src/media-manager/features/grid/perf.browser.spec.tsx"
PERF_TIER_A1_PERF_SPEC="mock/a1-perf.spec.ts"
PERF_TIER_HEAVY_UPLOAD_SPEC="src/routes/library/upload.heavy.live.spec.ts"
PERF_TIER_FIRST_TILES_SPEC="live/first-tiles.perf.spec.ts"

perf_tier_client_timing() {
  run_in_runner perf-tier \
    "npm run test:browser -w client -- --maxWorkers=1 $PERF_TIER_CLIENT_TIMING_SPECS" \
    client-timing
}

perf_tier_a1_perf() {
  export WPU_PERF=1
  SUITE_EXTRA_ARGS=("$PERF_TIER_A1_PERF_SPEC" --workers=1)
  suite_e2e_mock
}

perf_tier_heavy_upload() {
  export WPU_PERF=1
  SUITE_EXTRA_ARGS=("$PERF_TIER_HEAVY_UPLOAD_SPEC")
  suite_server_live
}

perf_tier_perf() {
  ensure_plugin_built perf build
  ensure_test_stack_running
  seed_large_profile
  SUITE_EXTRA_ARGS=()
  suite_perf
}

# The large seed restored and the production image rebuilt, so it measures this worktree's
# code on 50k items; one browser at a time. On its own (`dev/run test first-tiles`) it enforces
# the budget like the tier does, unless WPU_PERF_REPORT_ONLY=true.
perf_tier_first_tiles() {
  export WPU_PERF=1
  export WPU_TIMING_BUDGETS="${WPU_TIMING_BUDGETS:-$(perf_tier_timing_budgets)}"
  ensure_plugin_built first-tiles build
  ensure_test_stack_running
  if ! seeded_snapshot_is_current large; then
    seed_large_profile
  fi
  log_step "Restoring the 'large' snapshot"
  restore_snapshot large
  after_restore
  start_test_app
  run_in_runner perf-tier \
    "npx playwright test --config e2e/playwright.config.ts --project=live --workers=1 $PERF_TIER_FIRST_TILES_SPEC" \
    first-tiles
}

# `enforce` locally; `report` in the report-only `[perf]` CI job (D46).
perf_tier_timing_budgets() {
  if [ "${WPU_PERF_REPORT_ONLY:-false}" = "true" ]; then
    printf 'report'
  else
    printf 'enforce'
  fi
}

# The timing lines of client-timing, a1-perf and first-tiles in one file, also printed, so a
# report-only run shows its numbers (and any overrun) in the job log and in test-results/.
# shellcheck disable=SC2016
report_perf_tier_timings() {
  local timings_file
  timings_file="$(suite_results_dir perf-tier)/timings.md"
  {
    printf '# perf-tier timings (budgets: %s)\n\n```text\n' "$WPU_TIMING_BUDGETS"
    cat "$(parallel_log_file client-timing)" "$(parallel_log_file a1-perf)" \
      "$(parallel_log_file first-tiles)" 2>/dev/null \
      | sed 's/\x1b\[[0-9;]*m//g' \
      | grep -E '\[(A1 perf|timing budgets|first tiles)\]' \
      || true
    printf '```\n'
  } > "$timings_file"
  log_step "perf-tier timings (${timings_file#"$REPO_ROOT"/})"
  cat "$timings_file" >&2
}

suite_perf_tier() {
  local tier_steps="client-timing a1-perf heavy-upload perf first-tiles"
  export WPU_TIMING_BUDGETS
  WPU_TIMING_BUDGETS="$(perf_tier_timing_budgets)"
  parallel_begin "$(suite_results_dir perf-tier)/steps"
  log_step "dev/run test perf-tier: $tier_steps, one at a time, timing budgets: $WPU_TIMING_BUDGETS (logs in ${PARALLEL_DIR#"$REPO_ROOT"/}/)"
  ensure_runner_dependencies
  ensure_plugin_built perf-tier build

  run_timed_step client-timing perf_tier_client_timing
  run_timed_step a1-perf perf_tier_a1_perf
  run_timed_step heavy-upload perf_tier_heavy_upload
  run_timed_step perf perf_tier_perf
  run_timed_step first-tiles perf_tier_first_tiles
  report_perf_tier_timings

  # shellcheck disable=SC2086
  print_failed_step_tails $tier_steps
  # shellcheck disable=SC2086
  if ! all_steps_passed $tier_steps; then
    return 1
  fi
}

run_suite() {
  local suite="$1"
  shift
  case "$suite" in
    lint)
      suite_lint
      ;;
    typecheck)
      suite_typecheck
      ;;
    unit)
      suite_unit
      ;;
    plugin-static)
      suite_plugin_static
      ;;
    plugin-contract)
      suite_plugin_contract
      ;;
    server-live)
      suite_server_live
      ;;
    e2e-mock)
      suite_e2e_mock
      ;;
    e2e-live)
      suite_e2e_live
      ;;
    perf)
      suite_perf
      ;;
    perf-tier)
      suite_perf_tier
      ;;
    first-tiles)
      perf_tier_first_tiles
      ;;
    version-bump)
      suite_version_bump "$@"
      ;;
    audit)
      suite_audit
      ;;
    changed)
      suite_changed "$@"
      ;;
    all)
      suite_all
      ;;
    *)
      die "Unknown suite '$suite'. Suites: $ALL_SUITE_NAMES"
      ;;
  esac
}
