# shellcheck shell=bash
# Stack state and the docker compose wrapper.
#
# Why: every compose call must see the same project name, ports, credentials and override
# files, or compose would recreate containers or fail on unset variables. prepare_stack sets
# all of them for one mode; compose, wpcli and runner_compose then use them.

KNOWN_MODES="dev test"

validate_mode() {
  local mode="$1"
  case "$mode" in
    dev | test)
      return 0
      ;;
    *)
      die "Unknown mode '$mode'. Use 'dev' or 'test'."
      ;;
  esac
}

# Per stack: dev/.state/dev, dev/.state/test, and dev/.state/test-<n> for extra test stacks.
mode_state_dir() {
  local mode="$1"
  printf '%s/%s' "$STATE_ROOT" "$(stack_label "$mode")"
}

# One lock per stack, in its state dir: `up`, seeds and snapshot imports hold it (with_lock).
with_stack_lock() {
  local mode="$1"
  shift
  with_lock "$(mode_state_dir "$mode")/stack.lock" "$@"
}

mode_state_file() {
  local mode="$1"
  printf '%s/stack.env' "$(mode_state_dir "$mode")"
}

# The mode that seed, reset, variant and logs act on: WPU_MODE, else the last `up`, else dev.
active_mode() {
  local recorded_mode_file="$STATE_ROOT/active-mode"
  if [ -n "${WPU_MODE:-}" ]; then
    echo "$WPU_MODE"
  elif [ -s "$recorded_mode_file" ]; then
    cat "$recorded_mode_file"
  else
    echo "dev"
  fi
}

remember_active_mode() {
  local mode="$1"
  mkdir -p "$STATE_ROOT"
  echo "$mode" > "$STATE_ROOT/active-mode"
}

git_common_dir() {
  local common_dir=""
  if command -v git >/dev/null 2>&1; then
    common_dir="$(git -C "$REPO_ROOT" rev-parse --path-format=absolute --git-common-dir 2>/dev/null || true)"
  fi
  if [ -z "$common_dir" ] || [ ! -d "$common_dir" ]; then
    # No git repository: mount an empty placeholder instead of letting Docker create a
    # root-owned directory somewhere.
    common_dir="$STATE_ROOT/no-git"
    mkdir -p "$common_dir"
  fi
  printf '%s' "$common_dir"
}

# ---- Test queue ------------------------------------------------------------------------------
# Why: every clone and worktree on a machine shares its CPUs, and every test run sizes its workers
# as if it had the machine alone. Overlapping runs starve each other's browsers into timeouts, so
# suites that start a browser or a WordPress stack take turns through one lock per user and
# machine, outside any clone.

test_queue_lock_file() {
  if [ -n "${XDG_RUNTIME_DIR:-}" ]; then
    printf '%s/wp-upload/test-queue.lock' "$XDG_RUNTIME_DIR"
  else
    printf '%s/wp-upload-%s/test-queue.lock' "${TMPDIR:-/tmp}" "$(id -u)"
  fi
}

# Static suites finish in seconds without a browser or a stack; queueing them behind another
# worktree's full gate would only slow them down. Every other suite, including new ones, queues.
suite_waits_in_test_queue() {
  local suite="$1"
  case "$suite" in
    lint | typecheck | plugin-static | version-bump | audit)
      return 1
      ;;
    *)
      return 0
      ;;
  esac
}

# Records who holds the queue (for a waiting run's message), then runs the command.
run_as_test_queue_holder() {
  local description="$1"
  shift
  local lock_file
  lock_file="$(test_queue_lock_file)"
  # Without flock, with_lock runs the command without creating the lock's directory.
  mkdir -p "$(dirname "$lock_file")"
  printf '%s, %s, since %s\n' "$REPO_ROOT" "$description" "$(date +%H:%M:%S)" > "$lock_file.holder"
  "$@"
}

# Runs a command holding the test queue, waiting while another run holds it. A dev/run started
# inside a queued run (WPU_TEST_QUEUE_HELD) runs at once instead of waiting for its own parent.
with_test_queue() {
  local description="$1"
  shift
  if [ "${WPU_TEST_QUEUE_HELD:-false}" = "true" ]; then
    "$@"
    return
  fi
  export WPU_TEST_QUEUE_HELD=true
  with_lock "$(test_queue_lock_file)" run_as_test_queue_holder "$description" "$@"
}

# The port block the main test stack recorded (or its preferred block). Extra test stacks
# (shards) live in the same block, on the next proxy ports.
main_test_stack_port_block() {
  local state_file="$STATE_ROOT/test/stack.env"
  local recorded_block=""
  if [ -f "$state_file" ]; then
    recorded_block="$(
      WPU_PORT_BLOCK=""
      # shellcheck disable=SC1090
      source "$state_file"
      printf '%s' "$WPU_PORT_BLOCK"
    )"
  fi
  if [ -z "$recorded_block" ]; then
    recorded_block="$(port_block_start "$(preferred_port_block_index)")"
  fi
  printf '%s' "$recorded_block"
}

# Reads the recorded state of a mode (ports, app password) into STATE_* variables.
load_mode_state() {
  local mode="$1"
  local state_file
  state_file="$(mode_state_file "$mode")"

  STATE_PORT_BLOCK=""
  STATE_APP_PASSWORD=""
  STATE_AUTHOR_APP_PASSWORD=""
  STATE_ADMIN_APP_PASSWORD=""
  if [ ! -f "$state_file" ]; then
    return 0
  fi
  # shellcheck disable=SC1090
  source "$state_file"
  # State recorded for another identity (a copied checkout, or WPU_WORKTREE_PATH set) belongs
  # to a different stack; ignore it.
  if [ "${COMPOSE_PROJECT_NAME:-}" != "$(project_name_for_mode "$mode")" ]; then
    return 0
  fi
  STATE_PORT_BLOCK="${WPU_PORT_BLOCK:-}"
  STATE_APP_PASSWORD="${WPU_APP_PASSWORD:-}"
  STATE_AUTHOR_APP_PASSWORD="${WPU_AUTHOR_APP_PASSWORD:-}"
  STATE_ADMIN_APP_PASSWORD="${WPU_ADMIN_APP_PASSWORD:-}"
}

# Writes the state file. Values never contain single quotes, so plain single quoting keeps the
# file valid for bash `source`, Node's --env-file and dotenv alike. It is written to a temporary
# file and renamed, because parallel suites read it while another stack's step rewrites it.
save_mode_state() {
  local mode="$1"
  local state_dir state_file temporary_file
  state_dir="$(mode_state_dir "$mode")"
  state_file="$(mode_state_file "$mode")"
  mkdir -p "$state_dir"
  temporary_file="$(mktemp "$state_dir/.stack.env.XXXXXX")"
  chmod 600 "$temporary_file"
  {
    echo "# Generated by dev/run. Do not edit."
    echo "WPU_MODE='$WPU_MODE'"
    echo "COMPOSE_PROJECT_NAME='$COMPOSE_PROJECT_NAME'"
    echo "WPU_PORT_BLOCK='$WPU_PORT_BLOCK'"
    echo "WPU_SITE_URL='$WPU_SITE_URL'"
    echo "WPU_APP_USER='$WPU_APP_USER'"
    echo "WPU_APP_PASSWORD='$WPU_APP_PASSWORD'"
    echo "WPU_AUTHOR_USER='$WPU_AUTHOR_USER'"
    echo "WPU_AUTHOR_APP_PASSWORD='$WPU_AUTHOR_APP_PASSWORD'"
    echo "WPU_ADMIN_USER='$WPU_ADMIN_USER'"
    echo "WPU_ADMIN_APP_PASSWORD='$WPU_ADMIN_APP_PASSWORD'"
  } > "$temporary_file"
  mv -f "$temporary_file" "$state_file"
}

# The env file the host server and Vite read in `dev` mode. Only written for dev.
write_env_wp_file() {
  local wordpress_url="http://localhost:$WPU_PORT_WORDPRESS"
  {
    echo "# Generated by 'dev/run up dev' for this worktree. Do not edit; do not commit."
    echo "# The host server (npm run dev) and Vite read it."
    echo "WP_URL='$wordpress_url'"
    echo "WP_USERNAME='$WPU_APP_USER'"
    echo "WP_APP_PASSWORD='$WPU_APP_PASSWORD'"
    echo "AUTH_USERNAME='$LOGIN_USER'"
    echo "AUTH_PASSWORD='$LOGIN_PASSWORD'"
    echo "PORT='$WPU_PORT_SERVER'"
    echo "WPU_VITE_PORT='$WPU_PORT_VITE'"
    echo "WPU_API_TARGET='http://localhost:$WPU_PORT_SERVER'"
    echo "# The Author user, for tests and manual checks of per-item permissions."
    echo "WPU_AUTHOR_USER='$WPU_AUTHOR_USER'"
    echo "WPU_AUTHOR_APP_PASSWORD='$WPU_AUTHOR_APP_PASSWORD'"
    echo "WPU_WP_ADMIN_URL='$wordpress_url/wp-admin/'"
    echo "WPU_ADMIN_USER='$ADMIN_USER'"
    echo "WPU_ADMIN_PASSWORD='$ADMIN_PASSWORD'"
    echo "# The administrator's app password, for the dev mu-plugin's admin-only routes."
    echo "WPU_ADMIN_APP_PASSWORD='$WPU_ADMIN_APP_PASSWORD'"
  } > "$ENV_WP_FILE"
  chmod 600 "$ENV_WP_FILE"
}

# ---- A GitHub runner's CPUs -----------------------------------------------------------------
#
# Why: timing races in tests (focus arriving after a heading, a flag read after an animation
# cleared it) tend to show only on GitHub's 4 vCPU runners. WPU_CPUSET=github pins the test
# stacks to 4 CPUs of this machine, two cores and their hyperthreads like the runner, so Vitest
# and Playwright start the runner's worker counts (Vitest 3, Playwright 2) and such races show
# up locally first. `dev/run cpuset github` prints the same list, for taskset on the host.
GITHUB_RUNNER_CPU_COUNT=4

# The CPU groups (a core and its hyperthreads, "5,13"), one per line, lowest core first.
cpu_core_groups() {
  local siblings_file
  for siblings_file in /sys/devices/system/cpu/cpu[0-9]*/topology/thread_siblings_list; do
    if [ -f "$siblings_file" ]; then
      cat "$siblings_file"
    fi
  done | sort -u -t, -k1,1n
}

# The last cores' groups until there are GITHUB_RUNNER_CPU_COUNT CPUs: on a machine with
# hyperthreads two cores and their siblings, without them four cores. The last cores, because
# the first ones are where the desktop and other suites usually run.
github_runner_cpuset() {
  local chosen=""
  local chosen_count=0
  local group
  while read -r group; do
    if [ "$chosen_count" -ge "$GITHUB_RUNNER_CPU_COUNT" ]; then
      break
    fi
    chosen="${group}${chosen:+,$chosen}"
    chosen_count=$(( chosen_count + $(cpu_list_size "$group") ))
  done < <(cpu_core_groups | sort -t, -k1,1nr)
  if [ "$chosen_count" -lt "$GITHUB_RUNNER_CPU_COUNT" ]; then
    die "WPU_CPUSET=github needs $GITHUB_RUNNER_CPU_COUNT CPUs and their topology (/sys/devices/system/cpu); set WPU_CPUSET to a CPU list instead."
  fi
  echo "$chosen"
}

# How many CPUs a list like "0-2,8" names.
cpu_list_size() {
  local cpu_list="$1"
  printf '%s\n' "$cpu_list" | tr ',' '\n' | awk -F- '
    NF == 2 { total += $2 - $1 + 1; next }
    NF == 1 && $1 != "" { total += 1 }
    END { print total + 0 }'
}

# Turns WPU_CPUSET=github into this machine's CPU list, once, and says which it chose.
resolve_cpuset() {
  if [ "${WPU_CPUSET:-}" != "github" ]; then
    return 0
  fi
  WPU_CPUSET="$(github_runner_cpuset)"
  export WPU_CPUSET
  log_info "WPU_CPUSET=github: the test stacks run on CPUs $WPU_CPUSET, like a 4 vCPU GitHub runner."
}

build_compose_file_args() {
  local mode="$1"
  COMPOSE_FILE_ARGS=(--file "$DEV_DIR/compose.yml")
  if [ "$mode" = "dev" ]; then
    COMPOSE_FILE_ARGS+=(--file "$DEV_DIR/compose.dev.yml")
    if [ -d "$PLUGIN_SOURCE_DIR" ]; then
      COMPOSE_FILE_ARGS+=(--file "$DEV_DIR/compose.plugin-source.yml")
    fi
  else
    # The built plugin isn't mounted in test mode: dev/run copies it in (install_companion_build).
    COMPOSE_FILE_ARGS+=(--file "$DEV_DIR/compose.test.yml")
    if [ "$(stack_index_for_mode "$mode")" -gt 1 ]; then
      COMPOSE_FILE_ARGS+=(--file "$DEV_DIR/compose.shard.yml")
    fi
    if is_ci; then
      COMPOSE_FILE_ARGS+=(--file "$DEV_DIR/compose.ci.yml")
    fi
    # Pins the stack to a CI runner's CPU count, to reproduce CI locally.
    if [ -n "${WPU_CPUSET:-}" ]; then
      COMPOSE_FILE_ARGS+=(--file "$DEV_DIR/compose.cpuset.yml")
    fi
  fi
}

# Bind-mount sources must exist before compose runs, or Docker creates them as root.
# plugin/vendor is the mount point of the composer volume inside the read-only repo mount; on
# the host it stays an empty directory, which git doesn't list.
ensure_host_directories() {
  local mode="$1"
  mkdir -p \
    "$(mode_state_dir "$mode")/ca" \
    "$CACHE_DIR/downloads" \
    "$CACHE_DIR/npm" \
    "$CACHE_DIR/composer" \
    "$MOCK_BUILD_DIR" \
    "$RESULTS_DIR"
  if [ -d "$REPO_ROOT/plugin" ]; then
    mkdir -p "$REPO_ROOT/plugin/vendor"
  fi
}

# Sets and exports everything compose needs for one mode (and, in test mode, the stack that
# WPU_STACK_INDEX selects).
#   choose_ports=true   pick (and check) a free port block; only `up` does this
#   choose_ports=false  use the recorded block, or the preferred one when nothing is recorded
# Extra test stacks never choose: they use the main test stack's block.
prepare_stack() {
  local mode="$1"
  local choose_ports="${2:-false}"
  validate_mode "$mode"
  local stack_index
  stack_index="$(stack_index_for_mode "$mode")"
  load_mode_state "$mode"

  export WPU_MODE="$mode"
  export WPU_STACK_INDEX="$stack_index"
  export COMPOSE_PROJECT_NAME
  COMPOSE_PROJECT_NAME="$(project_name_for_mode "$mode")"

  if [ "$stack_index" -gt 1 ]; then
    WPU_PORT_BLOCK="$(main_test_stack_port_block)"
  elif [ "$choose_ports" = "true" ]; then
    WPU_PORT_BLOCK="$(choose_port_block "$mode" "$STATE_PORT_BLOCK" "$COMPOSE_PROJECT_NAME")"
  elif [ -n "$STATE_PORT_BLOCK" ]; then
    WPU_PORT_BLOCK="$STATE_PORT_BLOCK"
  else
    WPU_PORT_BLOCK="$(port_block_start "$(preferred_port_block_index)")"
  fi
  export WPU_PORT_BLOCK
  export WPU_PORT_WORDPRESS=$(( WPU_PORT_BLOCK + PORT_OFFSET_DEV_WORDPRESS ))
  export WPU_PORT_SERVER=$(( WPU_PORT_BLOCK + PORT_OFFSET_DEV_SERVER ))
  export WPU_PORT_VITE=$(( WPU_PORT_BLOCK + PORT_OFFSET_DEV_VITE ))
  export WPU_PORT_PROXY=$(( WPU_PORT_BLOCK + $(test_stack_proxy_offset "$stack_index") ))
  export WPU_BIND_ADDRESS="${WPU_BIND_ADDRESS:-127.0.0.1}"

  # Every test stack of the worktree runs the image the main stack builds, and its runner
  # shares the main stack's node_modules volume (compose.shard.yml): one build, one `npm ci`.
  local main_test_project
  main_test_project="$(WPU_STACK_INDEX=1 project_name_for_mode test)"
  export WPU_APP_IMAGE="wpu-app:$main_test_project"
  export WPU_RUNNER_NODE_MODULES_VOLUME="${main_test_project}_runner_node_modules"

  if [ "$mode" = "dev" ]; then
    export WPU_SITE_URL="http://localhost:$WPU_PORT_WORDPRESS"
  else
    export WPU_SITE_URL="https://wp.wpu.test"
  fi

  export WPU_STATE_DIR
  WPU_STATE_DIR="$(mode_state_dir "$mode")"
  export WPU_REPO_ROOT="$REPO_ROOT"
  export WPU_GIT_COMMON_DIR
  WPU_GIT_COMMON_DIR="$(git_common_dir)"
  export WPU_UID
  WPU_UID="$(id -u)"
  export WPU_GID
  WPU_GID="$(id -g)"
  export WPU_PLAYWRIGHT_VERSION="$PLAYWRIGHT_VERSION"
  export WPU_RUNNER_IMAGE="$RUNNER_IMAGE"
  export WPU_PLAYWRIGHT_IMAGE="$PLAYWRIGHT_IMAGE"
  export WPU_NODE_IMAGE="$NODE_IMAGE"

  export WPU_APP_USER="$APP_USER_LOGIN"
  export WPU_APP_PASSWORD="$STATE_APP_PASSWORD"
  export WPU_AUTHOR_USER="$AUTHOR_USER_LOGIN"
  export WPU_AUTHOR_APP_PASSWORD="$STATE_AUTHOR_APP_PASSWORD"
  export WPU_ADMIN_USER="$ADMIN_USER"
  export WPU_ADMIN_PASSWORD="$ADMIN_PASSWORD"
  export WPU_ADMIN_APP_PASSWORD="$STATE_ADMIN_APP_PASSWORD"
  export WPU_LOGIN_USER="$LOGIN_USER"
  export WPU_LOGIN_PASSWORD="$LOGIN_PASSWORD"
  export WPU_SESSION_SECRET="$SESSION_SECRET"

  build_compose_file_args "$mode"
  ensure_host_directories "$mode"
}

compose() {
  docker compose \
    --project-name "$COMPOSE_PROJECT_NAME" \
    --project-directory "$DEV_DIR" \
    "${COMPOSE_FILE_ARGS[@]}" \
    "$@"
}

# A one-off container of a service, without compose's progress lines (they would bury the
# output people care about) and without starting dependencies.
compose_run() {
  docker compose \
    --progress quiet \
    --project-name "$COMPOSE_PROJECT_NAME" \
    --project-directory "$DEV_DIR" \
    "${COMPOSE_FILE_ARGS[@]}" \
    run --rm --no-deps -T \
    "$@"
}

# wp-cli in a one-off container next to the running WordPress. Always names `wp` explicitly:
# the image's entrypoint guesses wrongly while WordPress isn't installed yet.
wpcli() {
  compose_run wpcli wp "$@"
}

# A shell inside the one-off wp-cli container (for snapshots and downloads).
wpcli_shell() {
  local script="$1"
  shift
  compose_run wpcli sh -c "$script" sh "$@"
}

stack_is_running() {
  project_has_running_containers "$COMPOSE_PROJECT_NAME"
}

# Written when `up` finishes and removed when it starts (and by `down`): containers can run
# while their `up` never finished (interrupted, or failed), without FileBird, the users or a
# writable snapshot volume. Such a stack must be brought up again, not used.
up_complete_marker() {
  printf '%s/up-complete' "$(mode_state_dir "$WPU_MODE")"
}

mark_up_started() {
  rm -f "$(up_complete_marker)"
}

mark_up_complete() {
  touch "$(up_complete_marker)"
}

# Running, and its last `up` finished.
stack_is_ready() {
  if [ ! -f "$(up_complete_marker)" ]; then
    return 1
  fi
  stack_is_running
}

require_running_stack() {
  if ! stack_is_running; then
    die "The $WPU_MODE stack isn't running. Start it with 'dev/run up $WPU_MODE'."
  fi
}

# Creates the dev CA for `test` mode (kept across runs; removed by `down --volumes`) and the
# proxy certificate, and re-issues the certificate when the names it must carry changed
# (WPU_BIND_ADDRESS). A running proxy only reads its certificate at start, so it is restarted
# after a re-issue.
ensure_dev_ca() {
  local output issued_line
  output="$(compose_run ca)"
  issued_line="$(printf '%s\n' "$output" | grep '^Issued the proxy certificate' || true)"
  if [ -z "$issued_line" ]; then
    return 0
  fi
  log_info "$issued_line"
  if [ -n "$(compose ps --status running --quiet proxy 2>/dev/null)" ]; then
    compose restart proxy >/dev/null
  fi
}
