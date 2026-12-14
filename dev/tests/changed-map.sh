#!/usr/bin/env bash
# Tests for `dev/run test changed` (dev/lib/changed.sh): which suites and specs a set of changed
# paths maps to. The e2e specs are resolved against a scratch e2e/ tree, so renaming a real
# spec doesn't break these tests.
# Run by `dev/run test unit` (in the runner); also runnable on the host: bash dev/tests/changed-map.sh
set -euo pipefail

TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
DEV_DIR="$(cd "$TESTS_DIR/.." && pwd -P)"
REPO_ROOT="$(cd "$DEV_DIR/.." && pwd -P)"
SCRATCH_E2E="$(mktemp -d)"
trap 'rm -rf "$SCRATCH_E2E"' EXIT

# shellcheck source=dev/lib/common.sh
source "$DEV_DIR/lib/common.sh"
CHANGED_E2E_DIR="$SCRATCH_E2E"
# shellcheck source=dev/lib/changed.sh
source "$DEV_DIR/lib/changed.sh"

FAILURES=0

# A small e2e/ tree with the shapes the real one has: specs per area, WebKit specs, a perf
# spec, a flows file shared by mock and live, and helpers in support/.
make_scratch_e2e() {
  mkdir -p "$SCRATCH_E2E/mock" "$SCRATCH_E2E/live" "$SCRATCH_E2E/support"
  printf "import { x } from '../support/fixtures.ts'\n" > "$SCRATCH_E2E/support/grid.ts"
  printf "import { defineGridTests } from '../support/grid.ts'\n" > "$SCRATCH_E2E/mock/grid.spec.ts"
  printf "import { x } from '../support/fixtures.ts'\n" > "$SCRATCH_E2E/mock/grid.perf.spec.ts"
  printf "import { x } from '../support/fixtures.ts'\n" > "$SCRATCH_E2E/mock/grid-touch.webkit.spec.ts"
  printf "import { x } from '../support/folders.ts'\n" > "$SCRATCH_E2E/mock/folders.spec.ts"
  printf "import { x } from '../support/upload.ts'\n" > "$SCRATCH_E2E/mock/upload.spec.ts"
  printf "import { x } from '../support/upload.ts'\n" > "$SCRATCH_E2E/mock/upload-bytes.spec.ts"
  printf "import { x } from '../support/upload.ts'\n" > "$SCRATCH_E2E/mock/upload-touch.webkit.spec.ts"
  printf "import { x } from '../support/smoke.ts'\n" > "$SCRATCH_E2E/mock/smoke.spec.ts"
  printf "import { x } from '../support/core-flow.ts'\n" > "$SCRATCH_E2E/mock/core-flow.spec.ts"
  printf "import { x } from '../support/breadcrumb.ts'\n" > "$SCRATCH_E2E/mock/breadcrumb.spec.ts"
  printf "import { defineGridTests } from '../support/grid.ts'\n" > "$SCRATCH_E2E/live/grid.spec.ts"
  printf "import { x } from '../support/folders.ts'\n" > "$SCRATCH_E2E/live/folders.spec.ts"
  printf "import { x } from '../support/upload.ts'\n" > "$SCRATCH_E2E/live/upload.spec.ts"
  printf "import { x } from '../support/smoke.ts'\n" > "$SCRATCH_E2E/live/smoke.spec.ts"
  printf "import { x } from '../support/breadcrumb.ts'\n" > "$SCRATCH_E2E/live/breadcrumb.spec.ts"
  printf "import { x } from '../support/fixtures.ts'\n" > "$SCRATCH_E2E/live/first-tiles.perf.spec.ts"
  printf "export const fixtures = 1\n" > "$SCRATCH_E2E/support/fixtures.ts"
  printf "import { x } from './fixtures.ts'\n" > "$SCRATCH_E2E/support/folders.ts"
  printf "export const upload = 1\n" > "$SCRATCH_E2E/support/upload.ts"
  printf "export const smoke = 1\n" > "$SCRATCH_E2E/support/smoke.ts"
  printf "export const slice = 1\n" > "$SCRATCH_E2E/support/core-flow.ts"
  printf "export const crumbs = 1\n" > "$SCRATCH_E2E/support/breadcrumb.ts"
  printf "import { x } from '../support/fixtures.ts'\n" > "$SCRATCH_E2E/mock/axe-sweep.spec.ts"
}

one_line_value() {
  printf '%s\n' "$1" | sed '/^$/d' | tr '\n' ' ' | sed 's/ *$//'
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

test_first_matching_row_wins() {
  expect_equal "a grid file maps to client, the grid and core-flow specs, and perf" \
    "client mock:grid,core-flow perf" \
    "$(changed_tokens_for_path client/src/media-manager/features/grid/GridView.tsx | one_line)"
  expect_equal "a nested core file falls back to every mock spec" \
    "client mock:all" \
    "$(changed_tokens_for_path client/src/media-manager/core/url/codec.ts | one_line)"
  expect_equal "docs map to nothing beyond lint and typecheck" \
    "" \
    "$(changed_tokens_for_path docs/plugin-api.md | one_line)"
  expect_equal "a plugin Query file maps to its contract specs, the live grid specs and perf" \
    "plugin contract:collection,facets live:grid perf" \
    "$(changed_tokens_for_path plugin/wp-upload-companion/src/Query/CollectionQuery.php | one_line)"
}

test_client_feature_change() {
  plan_changed_paths client/src/media-manager/features/folders/Column.tsx
  expect_equal "folders: client unit" "true" "$CHANGED_RUN_CLIENT"
  expect_equal "folders: no server unit" "false" "$CHANGED_RUN_SERVER"
  expect_equal "folders: the folder specs, the breadcrumb and the axe sweep" \
    "mock/axe-sweep.spec.ts mock/breadcrumb.spec.ts mock/folders.spec.ts" "$(one_line_value "$CHANGED_MOCK_SPECS")"
  expect_equal "folders: no live specs for a client-only change" "" "$CHANGED_LIVE_SPECS"
  expect_equal "folders: the perf tier (the Move dialog at 50k)" "true" "$CHANGED_RUN_PERF"
}

test_feature_change_includes_its_webkit_specs() {
  plan_changed_paths client/src/media-manager/features/upload/Tray.tsx
  expect_equal "upload: the upload specs with their WebKit spec and the axe sweep, never the perf spec" \
    "mock/axe-sweep.spec.ts mock/upload-bytes.spec.ts mock/upload-touch.webkit.spec.ts mock/upload.spec.ts" \
    "$(one_line_value "$CHANGED_MOCK_SPECS")"
}

test_unknown_paths_run_the_full_gate() {
  local every_mock_spec
  every_mock_spec="$(one_line_value "$(e2e_spec_files_for_prefixes mock false all)")"
  plan_changed_paths some-new-dir/config.yaml
  expect_equal "an unknown path: every mock and live spec" "$every_mock_spec all" \
    "$(one_line_value "$CHANGED_MOCK_SPECS") $CHANGED_LIVE_SPECS"
  expect_equal "an unknown path: every contract and server-live spec" "all all" \
    "$CHANGED_CONTRACT_SPECS $CHANGED_SERVER_LIVE_SPECS"
  expect_equal "an unknown path: client, server, plugin-static and dev/run's tests" "true true true true" \
    "$CHANGED_RUN_CLIENT $CHANGED_RUN_SERVER $CHANGED_RUN_PLUGIN_STATIC $CHANGED_RUN_DEV_TESTS"
  plan_changed_paths Dockerfile
  expect_equal "the Dockerfile: every live spec (the production image)" "all" "$CHANGED_LIVE_SPECS"
  plan_changed_paths client/src/main.tsx
  expect_equal "the client entry: every mock and live spec" "$every_mock_spec all" \
    "$(one_line_value "$CHANGED_MOCK_SPECS") $CHANGED_LIVE_SPECS"
  plan_changed_paths README.md .github/workflows/ci.yml
  expect_equal "docs and CI config: nothing beyond lint and typecheck" "false " \
    "$CHANGED_RUN_CLIENT $CHANGED_MOCK_SPECS"
}

# The prefixes, contract specs and server-live files the table names, against the real tree:
# a renamed or deleted spec must not leave a row that silently selects nothing.
test_every_mapped_spec_exists() {
  local map_row row_pattern token prefix contract_spec live_file
  local missing=""
  for map_row in "${CHANGED_PATH_MAP[@]}"; do
    row_pattern="${map_row%% *}"
    for token in ${map_row#"$row_pattern"}; do
      case "$token" in
        mock:* | live:*)
          for prefix in $(printf '%s\n' "${token#*:}" | tr ',' ' '); do
            if [ -z "$(CHANGED_E2E_DIR="$REPO_ROOT/e2e" e2e_spec_files_for_prefixes "${token%%:*}" true "$prefix")" ]; then
              missing="$missing ${token%%:*}:$prefix"
            fi
          done
          ;;
        contract:*)
          for contract_spec in $(printf '%s\n' "${token#contract:}" | tr ',' ' '); do
            if [ "$contract_spec" != "all" ] && [ ! -f "$REPO_ROOT/plugin/tests/contract/$contract_spec.spec.ts" ]; then
              missing="$missing contract:$contract_spec"
            fi
          done
          ;;
        server-live:*)
          for live_file in $(printf '%s\n' "${token#server-live:}" | tr ',' ' '); do
            if [ "$live_file" != "all" ] && [ ! -f "$REPO_ROOT/server/src/$live_file" ]; then
              missing="$missing server-live:$live_file"
            fi
          done
          ;;
      esac
    done
  done
  expect_equal "every prefix and spec in the table exists" "" "$(printf '%s\n' $missing | LC_ALL=C sort -u | tr '\n' ' ' | sed 's/ *$//')"
}

test_plugin_change() {
  plan_changed_paths plugin/wp-upload-companion/src/FileBird/Adapter.php
  expect_equal "FileBird adapter: plugin-static" "true" "$CHANGED_RUN_PLUGIN_STATIC"
  expect_equal "FileBird adapter: its contract specs" \
    "tests/contract/facets.spec.ts tests/contract/folders.spec.ts" \
    "$(one_line_value "$CHANGED_CONTRACT_SPECS")"
  expect_equal "FileBird adapter: the folder flows live" \
    "live/breadcrumb.spec.ts live/folders.spec.ts" "$(one_line_value "$CHANGED_LIVE_SPECS")"
  expect_equal "FileBird adapter: no mock specs" "" "$CHANGED_MOCK_SPECS"
}

test_server_library_change() {
  plan_changed_paths server/src/routes/library/upload.ts
  expect_equal "upload route: server unit" "true" "$CHANGED_RUN_SERVER"
  expect_equal "upload route: every server-live spec" "all" "$CHANGED_SERVER_LIVE_SPECS"
  expect_equal "upload route: the live upload spec" "live/upload.spec.ts" "$(one_line_value "$CHANGED_LIVE_SPECS")"
  plan_changed_paths server/src/lib/uploadResume.ts
  expect_equal "upload resume: its live spec only" \
    "src/routes/library/upload.live.spec.ts" "$(one_line_value "$CHANGED_SERVER_LIVE_SPECS")"
}

test_e2e_helpers_map_to_their_importers() {
  plan_changed_paths e2e/support/fixtures.ts
  expect_equal "fixtures.ts: its importers, directly or through a helper, never the perf spec" \
    "mock/axe-sweep.spec.ts mock/folders.spec.ts mock/grid-touch.webkit.spec.ts mock/grid.spec.ts" \
    "$(one_line_value "$CHANGED_MOCK_SPECS")"
  expect_equal "fixtures.ts: WebKit specs of other prefixes stay off" "false" "$CHANGED_WEBKIT"
  expect_equal "fixtures.ts: live importers through support/grid.ts and folders.ts" \
    "live/folders.spec.ts live/grid.spec.ts" "$(one_line_value "$CHANGED_LIVE_SPECS")"
  plan_changed_paths e2e/mock/upload-touch.webkit.spec.ts
  expect_equal "a changed WebKit spec runs, in WebKit" \
    "mock/upload-touch.webkit.spec.ts" "$(one_line_value "$CHANGED_MOCK_SPECS")"
  plan_changed_paths e2e/mock/grid.perf.spec.ts
  expect_equal "a changed mock perf spec runs the perf tier, not e2e-mock" \
    "true " "$CHANGED_RUN_PERF $CHANGED_MOCK_SPECS"
  plan_changed_paths e2e/live/first-tiles.perf.spec.ts
  expect_equal "a changed live perf spec runs the perf tier, not e2e-live" \
    "true " "$CHANGED_RUN_PERF $CHANGED_LIVE_SPECS"
}

test_all_keeps_live_sharded() {
  plan_changed_paths shared/library-api.ts
  expect_equal "a shared contract change: every live spec, as 'all' (sharded)" "all" "$CHANGED_LIVE_SPECS"
  expect_equal "a shared contract change: every contract spec" "all" "$CHANGED_CONTRACT_SPECS"
}

test_changed_specs_run_themselves() {
  plan_changed_paths server/src/routes/library/mutations.live.spec.ts plugin/tests/contract/rev.spec.ts
  expect_equal "a changed live spec runs alone" \
    "src/routes/library/mutations.live.spec.ts" "$(one_line_value "$CHANGED_SERVER_LIVE_SPECS")"
  expect_equal "a changed contract spec runs alone" \
    "tests/contract/rev.spec.ts" "$(one_line_value "$CHANGED_CONTRACT_SPECS")"
  expect_equal "a changed spec needs no server unit or plugin-static" \
    "false false" "$CHANGED_RUN_SERVER $CHANGED_RUN_PLUGIN_STATIC"
  plan_changed_paths server/src/routes/library/upload.heavy.live.spec.ts
  expect_equal "the heavy upload spec belongs to the perf tier" \
    "true " "$CHANGED_RUN_PERF $CHANGED_SERVER_LIVE_SPECS"
}

test_combined_change() {
  plan_changed_paths \
    client/src/media-manager/features/grid/justifiedLayout.ts \
    dev/lib/suites.sh \
    docs/plugin-api.md
  expect_equal "grid + dev/run: perf tier" "true" "$CHANGED_RUN_PERF"
  expect_equal "grid + dev/run: dev/run's tests" "true" "$CHANGED_RUN_DEV_TESTS"
  expect_equal "grid + dev/run: the grid specs (with their WebKit spec), core-flow and the smoke test" \
    "mock/core-flow.spec.ts mock/grid-touch.webkit.spec.ts mock/grid.spec.ts mock/smoke.spec.ts" "$(one_line_value "$CHANGED_MOCK_SPECS")"
  expect_equal "grid + dev/run: the live smoke test" "live/smoke.spec.ts" "$(one_line_value "$CHANGED_LIVE_SPECS")"
  expect_equal "three paths counted" "3" "$CHANGED_PATH_COUNT"
}

main() {
  make_scratch_e2e
  test_first_matching_row_wins
  test_client_feature_change
  test_feature_change_includes_its_webkit_specs
  test_unknown_paths_run_the_full_gate
  test_every_mapped_spec_exists
  test_plugin_change
  test_server_library_change
  test_e2e_helpers_map_to_their_importers
  test_all_keeps_live_sharded
  test_changed_specs_run_themselves
  test_combined_change
  if [ "$FAILURES" -gt 0 ]; then
    echo "$FAILURES failure(s)"
    exit 1
  fi
  echo "changed-map: all passed"
}

main
