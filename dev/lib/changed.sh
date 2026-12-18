# shellcheck shell=bash
# `dev/run test changed [--base <ref>] [--dry-run]`: the targeted tier of the test strategy.
# It maps the paths a change touches to the suites and specs that can catch a regression in
# them, prints that plan, and runs it.
#
# Why: while working on a change, the full gate is too slow to run after every step, and guessing
# which specs matter is error-prone. One table, CHANGED_PATH_MAP, holds the mapping.
#
# The change is `git diff <base>` (commits since the base plus uncommitted edits) and untracked
# files. The base is the merge base of HEAD with --base <ref>, by default with the first of
# these that exists: feature/media-manager, master, or the remote's default branch (each also
# as origin/<name>).

# Each row: "<path pattern> <tokens>". A path takes the FIRST row whose pattern matches (a bash
# `case` pattern, where `*` also matches `/`), so specific rows come before general ones.
# Tokens:
#   client               npm run test -w client -- --changed <base> (Vitest follows imports to
#                        the related unit and browser specs), then npm run budget -w client
#   server               npm run test -w server -- --changed <base>
#   devtests             dev/run's own tests (bash dev/tests/*.sh)
#   plugin               plugin-static
#   contract:<s>,...     plugin-contract on the `plugin` install, specs tests/contract/<s>.spec.ts
#                        (`all` for every spec)
#   server-live:<f>,...  server-live, specs src/<f> relative to server/ (`all` for every spec)
#   mock:<p>,...         e2e-mock, spec files e2e/mock/<p>.spec.ts and <p>-*.spec.ts (`all`)
#   live:<p>,...         e2e-live, the same for e2e/live/ (`all`). Only server and plugin rows
#                        name live specs: a client-only change is covered by the mock specs.
#   webkit               with `mock:all`, include every *.webkit.spec.ts (touch and Safari code);
#                        a named prefix always includes its own WebKit specs (grid -> grid-touch)
#   perf                 the perf tier (performance-relevant code)
# Spec prefixes are the feature areas (grid, also filters and peek; detail; folders;
# breadcrumb; inspector; editor; upload; trash, also delete and download; system; command-ui,
# the palette and shortcut sheet; responsive, the shell's layouts); plus smoke, the app under
# its sub-path; core-flow, boot to editing alt text; axe-sweep, the axe checks of screens no
# flow spec reaches; keyboard, the WebKit keyboard flow; mock-worker, the mock's service worker.
# dev/tests/changed-map.sh checks that every prefix names at least one existing spec.
# Changed spec files and e2e helpers are added on top of the table (changed_e2e_spec_files).
CHANGED_PATH_MAP=(
  # Client: the media manager's features, by area.
  "client/src/media-manager/features/grid/*[Tt]ouch*        client mock:grid perf"
  "client/src/media-manager/features/grid/*                 client mock:grid,core-flow perf"
  "client/src/media-manager/features/filters/*              client mock:grid"
  "client/src/media-manager/features/peek/*                 client mock:grid"
  "client/src/media-manager/features/detail/*[Gg]esture*    client mock:detail"
  "client/src/media-manager/features/detail/*               client mock:detail,core-flow"
  "client/src/media-manager/features/folders/*              client mock:folders,breadcrumb,axe-sweep perf"
  "client/src/media-manager/features/breadcrumb/*           client mock:breadcrumb"
  "client/src/media-manager/features/inspector/*            client mock:inspector,core-flow,editor-unsaved-guard,axe-sweep"
  "client/src/media-manager/features/editor/*               client mock:editor,axe-sweep"
  "client/src/media-manager/features/upload/*               client mock:upload,editor-uploaded-image,axe-sweep"
  "client/src/media-manager/features/trash/*                client mock:trash,system-plugin-download,axe-sweep"
  "client/src/media-manager/features/system/*               client mock:system,axe-sweep"
  "client/src/media-manager/features/command-ui/*           client mock:command-ui,axe-sweep,keyboard"
  "client/src/media-manager/features/phone/*                client mock:responsive"
  "client/src/media-manager/shell/*                         client mock:responsive,smoke,core-flow,keyboard"
  # Client: shared code. Selection and the collection run at 50k items, hence perf.
  "client/src/media-manager/core/collection/*               client mock:all perf"
  "client/src/media-manager/core/state/selection*           client mock:all perf"
  "client/src/media-manager/core/dnd/*                      client mock:all webkit"
  "client/src/media-manager/core/ui/*[Tt]a[pr]*             client mock:all webkit"
  "client/src/media-manager/core/ui/pointer*                client mock:all webkit"
  "client/src/media-manager/core/uploads/*                  client mock:upload,trash,editor-uploaded-image"
  "client/src/media-manager/mocks/*multipart*               client mock:upload,mock-worker"
  "client/src/media-manager/mocks/browser.ts                client mock:all webkit"
  "client/src/media-manager/*                               client mock:all"
  "client/src/main.tsx                                      client mock:all live:all perf"
  "client/src/*                                             client"
  "client/*                                                 client mock:all"
  # Server: changed live specs run themselves (plan_changed_paths); the heavy one is the perf
  # tier's. Then library routes by area, then the rest. The library talks to WordPress.
  "server/src/*.heavy.live.spec.ts                          perf"
  "server/src/*.live.spec.ts                                "
  "server/src/routes/library/folders*                     server server-live:all live:folders,breadcrumb"
  "server/src/lib/library/normalise/folders*                server server-live:all live:folders,breadcrumb"
  "server/src/routes/library/images*                        server server-live:all live:editor"
  "server/src/routes/library/upload*                        server server-live:all live:upload"
  "server/src/lib/library/normalise/upload*                 server server-live:all live:upload"
  "server/src/routes/library/delete*                        server server-live:all live:trash"
  "server/src/routes/library/trash*                         server server-live:all live:trash"
  "server/src/routes/library/download*                      server server-live:all live:trash"
  "server/src/lib/library/normalise/download*               server server-live:all live:trash"
  "server/src/routes/library/bootstrap*                     server server-live:all live:system,smoke"
  "server/src/routes/library/pluginDownload*                server server-live:all live:system"
  "server/src/routes/library/rev*                           server server-live:all live:system"
  "server/src/routes/library/collection*                    server server-live:all live:grid"
  "server/src/routes/library/facets*                        server server-live:all live:grid"
  "server/src/routes/library/batch*                         server server-live:all live:inspector,core-flow"
  "server/src/routes/library/items*                         server server-live:all live:detail,inspector,core-flow"
  "server/src/routes/library/posts*                         server server-live:all live:inspector"
  "server/src/routes/library/usage*                         server server-live:all live:inspector"
  "server/src/lib/library/normalise/*                       server server-live:all live:detail,inspector,core-flow"
  "server/src/lib/library/fileNames*                        server server-live:routes/library/upload.live.spec.ts live:upload"
  "server/src/lib/library/concurrency*                      server server-live:all live:upload,editor"
  "server/src/routes/library/*                              server server-live:all live:all"
  "server/src/lib/library/*                                 server server-live:all live:all"
  "server/src/lib/upload*                                   server server-live:routes/library/upload.live.spec.ts live:upload"
  "server/src/app.ts                                        server live:all"
  "server/src/*                                             server live:smoke"
  "server/*                                                 server server-live:all live:smoke"
  # The companion plugin, by area: contract specs and the live flows on top of them.
  "plugin/wp-upload-companion/src/Query/*                   plugin contract:collection,facets live:grid perf"
  "plugin/wp-upload-companion/src/Rest/CollectionController* plugin contract:collection,facets live:grid perf"
  "plugin/wp-upload-companion/src/Index/Usage*              plugin contract:usage,usage-internals live:inspector"
  "plugin/wp-upload-companion/src/Index/*                   plugin contract:maintenance,collection,facets live:grid,system perf"
  "plugin/wp-upload-companion/src/Rest/MaintenanceController* plugin contract:maintenance,collection live:system"
  "plugin/wp-upload-companion/src/FileBird/*                plugin contract:folders,facets live:folders,breadcrumb"
  "plugin/wp-upload-companion/src/Rest/FoldersController*   plugin contract:folders live:folders,breadcrumb"
  "plugin/wp-upload-companion/src/Images/*                  plugin contract:images,images-internals live:editor"
  "plugin/wp-upload-companion/src/Rest/ImagesController*    plugin contract:images,images-internals live:editor"
  "plugin/wp-upload-companion/src/Rest/UploadTokenController* plugin contract:upload-token live:upload"
  "plugin/wp-upload-companion/src/Rest/TrashController*     plugin contract:trash live:trash"
  "plugin/wp-upload-companion/src/Rest/MediaController*     plugin contract:media live:inspector,trash"
  "plugin/wp-upload-companion/src/Mutation/*                plugin contract:media,folders,trash live:inspector,trash"
  "plugin/wp-upload-companion/src/Usage/*                   plugin contract:usage,usage-internals live:inspector"
  "plugin/wp-upload-companion/src/Rest/UsageController*     plugin contract:usage live:inspector"
  "plugin/wp-upload-companion/src/Field/*                   plugin contract:field live:detail,inspector"
  "plugin/wp-upload-companion/src/Rest/InfoController*      plugin contract:info live:system,smoke"
  "plugin/wp-upload-companion/src/Rev.php                   plugin contract:rev live:system"
  "plugin/wp-upload-companion/src/Plugin.php                plugin contract:info,lifecycle,rev live:system,smoke"
  "plugin/wp-upload-companion/wp-upload-companion.php       plugin contract:info,lifecycle live:system,smoke"
  "plugin/wp-upload-companion/*                             plugin contract:all live:all"
  "plugin/tests/contract/*.spec.ts                          "
  "plugin/tests/contract/support/*                          plugin contract:all"
  "plugin/tests/*                                           plugin"
  "plugin/*                                                 plugin contract:all live:system"
  # Contract types and schemas shared by every side.
  "shared/*                                                 client server plugin contract:all mock:all live:all"
  # e2e: config and shared helpers; changed spec files and imported helpers are added below.
  "e2e/mock/grid.perf.spec.ts                                 perf"
  "e2e/live/*.perf.spec.ts                                  perf"
  "e2e/playwright.config.ts                                 mock:all live:all"
  "e2e/package.json                                         mock:all live:all"
  "e2e/*                                                    "
  # The dev stack itself.
  "dev/wordpress/*                                          devtests contract:all server-live:all live:all"
  "dev/fixtures/*                                           devtests contract:all server-live:all live:all"
  "dev/perf/*                                               devtests perf"
  "dev/*                                                    devtests mock:smoke live:smoke"
  # The process-reference guard: lint runs it, and its tests run with dev/run's own.
  "scripts/check-process-references*                        devtests"
  "package.json                                            client server"
  "package-lock.json                                        client server mock:all"
  # The production image: what e2e-live runs.
  "Dockerfile                                               server live:all"
  ".dockerignore                                            server live:all"
  # Nothing a test runs reads these (lint and typecheck always run).
  "docs/*                                                   "
  "*.md                                                     "
  ".github/*                                                "
  ".claude/*                                                "
  ".husky/*                                                 "
  ".gitignore                                               "
  "LICENSE                                                  "
  "biome.json                                               "
  "tsconfig*.json                                           "
  # Anything else is unknown to this table: the full gate, rather than nothing.
  "*                                                        client server devtests plugin contract:all server-live:all mock:all live:all"
)

# The tokens of the first CHANGED_PATH_MAP row that matches a path, one per line.
changed_tokens_for_path() {
  local changed_path="$1"
  local map_row row_pattern row_tokens token
  for map_row in "${CHANGED_PATH_MAP[@]}"; do
    row_pattern="${map_row%% *}"
    row_tokens="${map_row#"$row_pattern"}"
    # shellcheck disable=SC2254
    case "$changed_path" in
      $row_pattern)
        for token in $row_tokens; do
          echo "$token"
        done
        return 0
        ;;
    esac
  done
}

# The values of every "<name>:<a>,<b>" token, one per line, deduplicated.
token_values() {
  local token_name="$1"
  shift
  local token
  for token in "$@"; do
    case "$token" in
      "$token_name":*)
        printf '%s\n' "${token#"$token_name":}" | tr ',' '\n'
        ;;
    esac
  done | LC_ALL=C sort -u
}

has_token() {
  local wanted_token="$1"
  shift
  local token
  for token in "$@"; do
    if [ "$token" = "$wanted_token" ]; then
      return 0
    fi
  done
  return 1
}

# The e2e directory (a variable so dev/tests/changed-map.sh can point it at a scratch tree).
CHANGED_E2E_DIR="${CHANGED_E2E_DIR:-$REPO_ROOT/e2e}"

# The spec files of the given prefixes in e2e/<project>/, relative to e2e/ (`all` for every
# spec). A named prefix includes its WebKit specs (the feature's touch code); `all` only with
# include_webkit=true. Never the grid perf spec or a live *.perf.spec.ts (they belong to the perf tier).
e2e_spec_files_for_prefixes() {
  local project="$1"
  local include_webkit="$2"
  shift 2
  local prefix spec_path spec_name
  for prefix in "$@"; do
    for spec_path in "$CHANGED_E2E_DIR/$project"/*.spec.ts; do
      if [ ! -f "$spec_path" ]; then
        continue
      fi
      spec_name="$(basename "$spec_path")"
      if [ "$prefix" != "all" ]; then
        case "$spec_name" in
          "$prefix".spec.ts | "$prefix".webkit.spec.ts | "$prefix"-*.spec.ts)
            ;;
          *)
            continue
            ;;
        esac
      fi
      case "$spec_name" in
        grid.perf.spec.ts | *.perf.spec.ts)
          continue
          ;;
        *.webkit.spec.ts)
          if [ "$prefix" = "all" ] && [ "$include_webkit" != "true" ]; then
            continue
          fi
          ;;
      esac
      echo "$project/$spec_name"
    done
  done | LC_ALL=C sort -u
}

# Files under e2e/ that import the given file (by its path below e2e/), one level.
e2e_importers_of() {
  local imported_path="$1"
  local imported_name importer
  imported_name="$(basename "$imported_path")"
  for importer in "$CHANGED_E2E_DIR"/mock/*.ts "$CHANGED_E2E_DIR"/live/*.ts "$CHANGED_E2E_DIR"/support/*.ts; do
    if [ ! -f "$importer" ]; then
      continue
    fi
    if grep -q -E "from '\\.{1,2}/([a-z]+/)?${imported_name//./\\.}'" "$importer"; then
      echo "${importer#"$CHANGED_E2E_DIR"/}"
    fi
  done
}

# The spec files (relative to e2e/) a changed e2e file stands for: itself when it is a spec,
# else the specs that import it, directly or through one more helper (e.g. support/folders.ts
# -> mock/folders.spec.ts; support/axe.ts -> support/grid.ts -> mock/grid.spec.ts).
changed_e2e_spec_files() {
  local changed_path="$1"
  local e2e_path="${changed_path#e2e/}"
  local importer second_importer
  case "$e2e_path" in
    mock/*.spec.ts | live/*.spec.ts)
      if [ -f "$CHANGED_E2E_DIR/$e2e_path" ]; then
        echo "$e2e_path"
      fi
      return 0
      ;;
    mock/*.ts | live/*.ts | support/*.ts)
      ;;
    *)
      return 0
      ;;
  esac
  for importer in $(e2e_importers_of "$e2e_path"); do
    case "$importer" in
      *.spec.ts)
        echo "$importer"
        ;;
      *)
        for second_importer in $(e2e_importers_of "$importer"); do
          case "$second_importer" in
            *.spec.ts)
              echo "$second_importer"
              ;;
          esac
        done
        ;;
    esac
  done | LC_ALL=C sort -u
}

# Computes the plan for a list of changed paths into CHANGED_* variables (no side effects
# beyond them, so dev/tests/changed-map.sh can check it).
plan_changed_paths() {
  local changed_path spec_name all_tokens=()
  local e2e_files=""
  CHANGED_PATH_COUNT=0
  for changed_path in "$@"; do
    CHANGED_PATH_COUNT=$(( CHANGED_PATH_COUNT + 1 ))
    while IFS= read -r token; do
      if [ -n "$token" ]; then
        all_tokens+=("$token")
      fi
    done < <(changed_tokens_for_path "$changed_path")
    # A changed spec file runs itself (its row in the table adds nothing else).
    case "$changed_path" in
      e2e/*)
        e2e_files="$e2e_files
$(changed_e2e_spec_files "$changed_path")"
        ;;
      server/src/*.heavy.live.spec.ts)
        ;;
      server/src/*.live.spec.ts)
        all_tokens+=("server-live:${changed_path#server/src/}")
        ;;
      plugin/tests/contract/*.spec.ts)
        spec_name="${changed_path##*/}"
        all_tokens+=("contract:${spec_name%.spec.ts}")
        ;;
    esac
  done

  CHANGED_RUN_CLIENT=false
  CHANGED_RUN_SERVER=false
  CHANGED_RUN_DEV_TESTS=false
  CHANGED_RUN_PLUGIN_STATIC=false
  CHANGED_RUN_PERF=false
  CHANGED_WEBKIT=false
  if has_token client ${all_tokens[@]+"${all_tokens[@]}"}; then
    CHANGED_RUN_CLIENT=true
  fi
  if has_token server ${all_tokens[@]+"${all_tokens[@]}"}; then
    CHANGED_RUN_SERVER=true
  fi
  if has_token devtests ${all_tokens[@]+"${all_tokens[@]}"}; then
    CHANGED_RUN_DEV_TESTS=true
  fi
  if has_token plugin ${all_tokens[@]+"${all_tokens[@]}"}; then
    CHANGED_RUN_PLUGIN_STATIC=true
  fi
  if has_token perf ${all_tokens[@]+"${all_tokens[@]}"}; then
    CHANGED_RUN_PERF=true
  fi
  # A changed WebKit spec, or one importing a changed helper, runs as it is; only touch and
  # Safari code adds the WebKit specs of every mapped prefix.
  if has_token webkit ${all_tokens[@]+"${all_tokens[@]}"}; then
    CHANGED_WEBKIT=true
  fi

  # Contract specs relative to plugin/, server-live specs relative to server/.
  CHANGED_CONTRACT_SPECS="$(
    collapse_to_all "$(token_values contract ${all_tokens[@]+"${all_tokens[@]}"})" \
      | qualify_values 'tests/contract/' '.spec.ts'
  )"
  CHANGED_SERVER_LIVE_SPECS="$(
    collapse_to_all "$(token_values server-live ${all_tokens[@]+"${all_tokens[@]}"})" \
      | qualify_values 'src/' ''
  )"

  # `all` stays `all` where the whole project runs anyway: then e2e-live is sharded (a run with
  # files uses one stack) and the mock project's own config decides (WebKit specs included).
  local mock_prefixes live_prefixes
  mock_prefixes="$(collapse_to_all "$(token_values mock ${all_tokens[@]+"${all_tokens[@]}"})")"
  live_prefixes="$(collapse_to_all "$(token_values live ${all_tokens[@]+"${all_tokens[@]}"})")"
  if [ "$mock_prefixes" = "all" ] && [ "$CHANGED_WEBKIT" = "true" ]; then
    CHANGED_MOCK_SPECS="all"
  else
    # shellcheck disable=SC2086
    CHANGED_MOCK_SPECS="$(
      {
        e2e_spec_files_for_prefixes mock "$CHANGED_WEBKIT" $mock_prefixes
        # The grid perf spec belongs to the perf tier (its own row above).
        printf '%s\n' "$e2e_files" | grep '^mock/' | grep -v '/grid\.perf\.spec\.ts$' || true
      } | sed '/^$/d' | LC_ALL=C sort -u
    )"
  fi
  if [ "$live_prefixes" = "all" ]; then
    CHANGED_LIVE_SPECS="all"
  else
    # shellcheck disable=SC2086
    CHANGED_LIVE_SPECS="$(
      {
        e2e_spec_files_for_prefixes live true $live_prefixes
        # Live specs named *.perf.spec.ts belong to the perf tier (their row above).
        printf '%s\n' "$e2e_files" | grep '^live/' | grep -v '\.perf\.spec\.ts$' || true
      } | sed '/^$/d' | LC_ALL=C sort -u
    )"
  fi
}

# Adds a prefix and suffix to every value read from stdin, except `all`.
qualify_values() {
  local value_prefix="$1"
  local value_suffix="$2"
  local value
  while IFS= read -r value; do
    if [ -z "$value" ]; then
      continue
    fi
    if [ "$value" = "all" ]; then
      echo "all"
    else
      echo "$value_prefix$value$value_suffix"
    fi
  done
}

# A value list that contains `all` becomes just `all`.
collapse_to_all() {
  local values="$1"
  if grep -qx 'all' <<< "$values"; then
    echo "all"
  else
    printf '%s\n' "$values" | sed '/^$/d'
  fi
}

# ---- Running the plan ------------------------------------------------------------------------

# The refs a default base can come from, in order. Why: the feature branch is the base while it
# exists; once it has merged, master (or whatever the remote calls its default branch) is.
default_base_candidates() {
  local remote_default
  echo feature/media-manager
  echo origin/feature/media-manager
  echo master
  echo origin/master
  remote_default="$(git -C "$REPO_ROOT" symbolic-ref --quiet --short refs/remotes/origin/HEAD 2>/dev/null || true)"
  if [ -n "$remote_default" ]; then
    echo "$remote_default"
  fi
}

changed_base_commit() {
  local base_ref="$1"
  local candidate
  if [ -n "$base_ref" ]; then
    if ! git -C "$REPO_ROOT" merge-base HEAD "$base_ref"; then
      die "No merge base between HEAD and '$base_ref'."
    fi
    return 0
  fi
  for candidate in $(default_base_candidates); do
    if git -C "$REPO_ROOT" rev-parse --verify --quiet "$candidate^{commit}" >/dev/null; then
      git -C "$REPO_ROOT" merge-base HEAD "$candidate"
      return 0
    fi
  done
  die "None of feature/media-manager, master or the remote's default branch exists; pass --base <ref>."
}

changed_paths_since() {
  local base_commit="$1"
  {
    git -C "$REPO_ROOT" diff --name-only "$base_commit"
    git -C "$REPO_ROOT" ls-files --others --exclude-standard
  } | sed '/^$/d' | LC_ALL=C sort -u
}

# "a b c" from a newline list, for printing.
one_line() {
  tr '\n' ' ' | sed 's/ *$//'
}

print_changed_plan() {
  local base_commit="$1"
  log_step "Changed since ${base_commit:0:12}: $CHANGED_PATH_COUNT path(s)"
  log_info "always:          lint, typecheck"
  print_plan_line "client unit:" "$CHANGED_RUN_CLIENT" "npm run test -w client -- --changed; npm run budget -w client"
  print_plan_line "server unit:" "$CHANGED_RUN_SERVER" "npm run test -w server -- --changed"
  print_plan_line "dev/run tests:" "$CHANGED_RUN_DEV_TESTS" "bash dev/tests/*.sh"
  print_plan_line "plugin-static:" "$CHANGED_RUN_PLUGIN_STATIC" "dev/run test plugin-static"
  print_plan_list "plugin-contract:" "$CHANGED_CONTRACT_SPECS" "(the 'plugin' install)"
  print_plan_list "server-live:" "$CHANGED_SERVER_LIVE_SPECS" ""
  print_plan_list "e2e-mock:" "$CHANGED_MOCK_SPECS" "$(webkit_note)"
  print_plan_list "e2e-live:" "$CHANGED_LIVE_SPECS" ""
  if [ "$CHANGED_RUN_PERF" = "true" ]; then
    log_info "perf tier:       yes (performance-relevant paths changed)"
  else
    log_info "perf tier:       skipped (no performance-relevant path changed)"
  fi
}

webkit_note() {
  if [ "$CHANGED_WEBKIT" = "true" ]; then
    echo "(with the WebKit specs: touch or Safari code changed)"
  elif grep -q '\.webkit\.spec\.ts$' <<< "$CHANGED_MOCK_SPECS"; then
    echo "(Chromium, plus the WebKit specs the change touches)"
  else
    echo "(Chromium only)"
  fi
}

print_plan_line() {
  local label="$1"
  local wanted="$2"
  local description="$3"
  if [ "$wanted" = "true" ]; then
    log_info "$(printf '%-16s %s' "$label" "$description")"
  else
    log_info "$(printf '%-16s %s' "$label" "-")"
  fi
}

print_plan_list() {
  local label="$1"
  local values="$2"
  local note="$3"
  if [ -z "$values" ]; then
    log_info "$(printf '%-16s %s' "$label" "-")"
  else
    log_info "$(printf '%-16s %s %s' "$label" "$(printf '%s\n' "$values" | one_line)" "$note")"
  fi
}

# Newline list -> SUITE_EXTRA_ARGS (nothing for `all`).
set_extra_args_from_list() {
  local values="$1"
  SUITE_EXTRA_ARGS=()
  if [ "$values" = "all" ]; then
    return 0
  fi
  local value
  while IFS= read -r value; do
    if [ -n "$value" ]; then
      SUITE_EXTRA_ARGS+=("$value")
    fi
  done <<< "$values"
}

changed_client_unit() {
  local base_commit="$1"
  run_in_runner changed "
    npm run test -w client -- --changed $base_commit
    npm run budget -w client
  " client
}

changed_server_unit() {
  local base_commit="$1"
  run_in_runner changed "
    npm run build
    npm run test -w server -- --changed $base_commit --passWithNoTests
  " server
}

changed_dev_tests() {
  run_in_runner changed '
    for dev_test in dev/tests/*.sh; do
      bash "$dev_test"
    done
    node --test "dev/perf/*.test.mjs" "scripts/*.test.mjs"
  ' dev-tests
}

changed_plugin_contract() {
  export WPU_CONTRACT_INSTALLS=plugin
  set_extra_args_from_list "$CHANGED_CONTRACT_SPECS"
  suite_plugin_contract
}

changed_server_live() {
  set_extra_args_from_list "$CHANGED_SERVER_LIVE_SPECS"
  suite_server_live
}

changed_e2e_mock() {
  set_extra_args_from_list "$CHANGED_MOCK_SPECS"
  suite_e2e_mock
}

changed_e2e_live() {
  set_extra_args_from_list "$CHANGED_LIVE_SPECS"
  suite_e2e_live
}

# Runs the plan's steps one after another (every step even after a failure), each with its
# own log in test-results/changed/, then a summary.
run_changed_plan() {
  local base_commit="$1"
  local planned_steps="lint typecheck"
  run_timed_step lint run_suite lint
  run_timed_step typecheck run_suite typecheck
  if [ "$CHANGED_RUN_CLIENT" = "true" ]; then
    planned_steps="$planned_steps client"
    run_timed_step client changed_client_unit "$base_commit"
  fi
  if [ "$CHANGED_RUN_SERVER" = "true" ]; then
    planned_steps="$planned_steps server"
    run_timed_step server changed_server_unit "$base_commit"
  fi
  if [ "$CHANGED_RUN_DEV_TESTS" = "true" ]; then
    planned_steps="$planned_steps dev-tests"
    run_timed_step dev-tests changed_dev_tests
  fi
  if [ "$CHANGED_RUN_PLUGIN_STATIC" = "true" ]; then
    planned_steps="$planned_steps plugin-static"
    run_timed_step plugin-static run_suite plugin-static
  fi
  if [ -n "$CHANGED_CONTRACT_SPECS" ]; then
    planned_steps="$planned_steps plugin-contract"
    run_timed_step plugin-contract changed_plugin_contract
  fi
  if [ -n "$CHANGED_SERVER_LIVE_SPECS" ]; then
    planned_steps="$planned_steps server-live"
    run_timed_step server-live changed_server_live
  fi
  if [ -n "$CHANGED_MOCK_SPECS" ]; then
    planned_steps="$planned_steps e2e-mock"
    run_timed_step e2e-mock changed_e2e_mock
  fi
  if [ -n "$CHANGED_LIVE_SPECS" ]; then
    planned_steps="$planned_steps e2e-live"
    run_timed_step e2e-live changed_e2e_live
  fi
  if [ "$CHANGED_RUN_PERF" = "true" ]; then
    planned_steps="$planned_steps perf-tier"
    run_timed_step perf-tier run_suite perf-tier
  fi
  CHANGED_PLANNED_STEPS="$planned_steps"
}

suite_changed() {
  local base_ref="${CHANGED_BASE_REF:-}"
  local base_commit
  base_commit="$(changed_base_commit "$base_ref")"
  local changed_paths=()
  local changed_path
  while IFS= read -r changed_path; do
    changed_paths+=("$changed_path")
  done < <(changed_paths_since "$base_commit")

  plan_changed_paths ${changed_paths[@]+"${changed_paths[@]}"}
  print_changed_plan "$base_commit"
  if [ "${CHANGED_DRY_RUN:-false}" = "true" ]; then
    return 0
  fi

  parallel_begin "$(suite_results_dir changed)/steps"
  run_changed_plan "$base_commit"
  # shellcheck disable=SC2086
  print_failed_step_tails $CHANGED_PLANNED_STEPS
  # shellcheck disable=SC2086
  if ! all_steps_passed $CHANGED_PLANNED_STEPS; then
    return 1
  fi
}
