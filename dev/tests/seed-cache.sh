#!/usr/bin/env bash
# Tests for the seed cache's key and pruning (dev/lib/seed-cache.sh): the key changes with every
# input of the seed and with nothing else, and pruning keeps the newest entries per profile. It
# runs against a scratch repository and cache directory, so no real entry is touched.
# Run by `dev/run test unit` (in the runner); also runnable on the host: bash dev/tests/seed-cache.sh
set -euo pipefail

TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
REAL_DEV_DIR="$(cd "$TESTS_DIR/.." && pwd -P)"
SCRATCH_ROOT="$(mktemp -d)"
trap 'rm -rf "$SCRATCH_ROOT"' EXIT

FAILURES=0

# dev/run's libraries, pointed at a scratch repository with one file in every input path.
load_dev_libraries() {
  DEV_DIR="$REAL_DEV_DIR"
  REPO_ROOT="$SCRATCH_ROOT/repo"
  # shellcheck source=dev/lib/common.sh
  source "$REAL_DEV_DIR/lib/common.sh"
  # shellcheck source=dev/lib/seed-cache.sh
  source "$REAL_DEV_DIR/lib/seed-cache.sh"
  WPU_SITE_URL="https://wp.wpu.test"
  WPU_SEED_CACHE_DIR="$SCRATCH_ROOT/cache"
  # Quiet: pruning logs what it deletes.
  log_info() {
    :
  }
}

make_scratch_inputs() {
  local input_path
  for input_path in "${SEED_CACHE_INPUT_PATHS[@]}"; do
    case "$input_path" in
      *.*)
        mkdir -p "$REPO_ROOT/$(dirname "$input_path")"
        echo "contents of $input_path" > "$REPO_ROOT/$input_path"
        ;;
      *)
        mkdir -p "$REPO_ROOT/$input_path/nested"
        echo "contents of $input_path" > "$REPO_ROOT/$input_path/nested/file.txt"
        ;;
    esac
  done
  mkdir -p "$REPO_ROOT/docs"
  echo "notes" > "$REPO_ROOT/docs/notes.md"
}

expect_same_key() {
  local description="$1"
  local before="$2"
  local after="$3"
  if [ "$before" = "$after" ]; then
    echo "ok   $description"
  else
    echo "FAIL $description: the key changed ($before -> $after)"
    FAILURES=$((FAILURES + 1))
  fi
}

expect_new_key() {
  local description="$1"
  local before="$2"
  local after="$3"
  if [ "$before" != "$after" ]; then
    echo "ok   $description"
  else
    echo "FAIL $description: the key stayed $before"
    FAILURES=$((FAILURES + 1))
  fi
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

test_key_inputs() {
  local base_key key
  base_key="$(seed_cache_key small)"
  expect_equal "a key is 32 hex characters" "32" "$(printf '%s' "$base_key" | tr -cd '0-9a-f' | wc -c | tr -d ' ')"
  expect_same_key "the same inputs give the same key" "$base_key" "$(seed_cache_key small)"
  expect_new_key "the profile is part of the key" "$base_key" "$(seed_cache_key large)"

  echo "unrelated" >> "$REPO_ROOT/docs/notes.md"
  expect_same_key "a file outside the inputs doesn't change the key" "$base_key" "$(seed_cache_key small)"

  local input_path changed_file
  for input_path in dev/wordpress/seed dev/fixtures plugin/wp-upload-companion dev/compose.yml dev/wordpress/snapshot.sh; do
    if [ -d "$REPO_ROOT/$input_path" ]; then
      changed_file="$REPO_ROOT/$input_path/nested/file.txt"
    else
      changed_file="$REPO_ROOT/$input_path"
    fi
    key="$(seed_cache_key small)"
    echo "changed" >> "$changed_file"
    expect_new_key "a change in $input_path changes the key" "$key" "$(seed_cache_key small)"
  done

  key="$(seed_cache_key small)"
  echo "new" > "$REPO_ROOT/dev/wordpress/seed/new-include.php"
  expect_new_key "a new file in an input directory changes the key" "$key" "$(seed_cache_key small)"

  key="$(seed_cache_key small)"
  rm -rf "$REPO_ROOT/plugin/wp-upload-companion"
  expect_new_key "no companion plugin is a different key" "$key" "$(seed_cache_key small)"

  key="$(seed_cache_key small)"
  WPU_SITE_URL="http://localhost:20000"
  expect_new_key "the site URL (dev mode's port) is part of the key" "$key" "$(seed_cache_key small)"
  WPU_SITE_URL="https://wp.wpu.test"

  key="$(seed_cache_key small)"
  FILEBIRD_VERSION="0.0.0"
  expect_new_key "the FileBird pin is part of the key" "$key" "$(seed_cache_key small)"

  key="$(seed_cache_key small)"
  VISUAL_PORTFOLIO_VERSION="0.0.0"
  expect_new_key "the Visual Portfolio pin is part of the key" "$key" "$(seed_cache_key small)"

  key="$(seed_cache_key small)"
  SEED_CACHE_FORMAT_VERSION=999
  expect_new_key "the format version is part of the key" "$key" "$(seed_cache_key small)"
}

test_switches() {
  expect_equal "WPU_SEED_CACHE_DIR sets the directory" "$SCRATCH_ROOT/cache" "$(seed_cache_dir)"
  expect_equal "entries are <profile>-<key>.tar" "$SCRATCH_ROOT/cache/small-abc.tar" "$(seed_cache_entry_file small abc)"
  if seed_cache_enabled; then
    echo "ok   the cache is on by default"
  else
    echo "FAIL the cache is on by default"
    FAILURES=$((FAILURES + 1))
  fi
  if WPU_SEED_CACHE=off seed_cache_enabled; then
    echo "FAIL WPU_SEED_CACHE=off turns it off"
    FAILURES=$((FAILURES + 1))
  else
    echo "ok   WPU_SEED_CACHE=off turns it off"
  fi
}

test_pruning_keeps_the_newest_per_profile() {
  local cache_dir="$SCRATCH_ROOT/cache"
  local entry_number
  mkdir -p "$cache_dir"
  for entry_number in 1 2 3 4 5; do
    touch -d "2026-01-0$entry_number 00:00:00" "$cache_dir/small-key$entry_number.tar"
  done
  touch -d "2026-01-01 00:00:00" "$cache_dir/large-old.tar"
  touch -d "2026-01-01 00:00:00" "$cache_dir/.small-key9.tar.AbC123"
  prune_seed_cache small
  expect_equal "pruning keeps the three newest 'small' entries" \
    "small-key3.tar small-key4.tar small-key5.tar" \
    "$(files_in "$cache_dir" 'small-*.tar')"
  expect_equal "pruning 'small' leaves 'large' alone" "large-old.tar" "$(files_in "$cache_dir" 'large-*.tar')"
  expect_equal "pruning drops day-old partial files" "" "$(files_in "$cache_dir" '.*.tar.*')"
}

test_base_key_inputs() {
  local key
  key="$(base_snapshot_key)"
  echo "changed" >> "$REPO_ROOT/dev/wordpress/seed/nested/file.txt"
  expect_same_key "a seed file doesn't change the base key" "$key" "$(base_snapshot_key)"
  echo "changed" >> "$REPO_ROOT/dev/wordpress/setup/nested/file.txt"
  expect_new_key "a setup file (site.php) changes the base key" "$key" "$(base_snapshot_key)"
  key="$(base_snapshot_key)"
  EXPECTED_WORDPRESS_VERSION="0.0.1"
  expect_new_key "the WordPress pin is part of the base key" "$key" "$(base_snapshot_key)"
}

# store_seed_in_cache against a stubbed stack: <base stamp> <installed versions> <mode>
# <companion matches: true|false>. Prints "stored" or "refused".
store_outcome() {
  local base_stamp="$1"
  local installed_versions="$2"
  local mode="$3"
  local companion_matches="$4"
  (
    WPU_MODE="$mode"
    WPU_SEED_CACHE_DIR="$SCRATCH_ROOT/store-cache"
    rm -rf "$WPU_SEED_CACHE_DIR"
    snapshot_stamp() {
      echo "$base_stamp"
    }
    installed_stack_versions() {
      echo "$installed_versions"
    }
    stack_runs_current_companion_build() {
      [ "$companion_matches" = "true" ]
    }
    export_snapshot_to_file() {
      mkdir -p "$(dirname "$2")"
      touch "$2"
    }
    log_warn() {
      :
    }
    log_step() {
      :
    }
    store_seed_in_cache small somekey
    if [ -f "$(seed_cache_entry_file small somekey)" ]; then
      echo stored
    else
      echo refused
    fi
  )
}

test_store_refused_for_a_mismatched_stack() {
  local pins="$EXPECTED_WORDPRESS_VERSION $FILEBIRD_VERSION $VISUAL_PORTFOLIO_VERSION"
  local base_key
  base_key="$(base_snapshot_key)"
  expect_equal "a stack that matches the tree stores its seed" "stored" \
    "$(store_outcome "$base_key" "$pins" test true)"
  expect_equal "a base from other setup inputs refuses the store" "refused" \
    "$(store_outcome "0123" "$pins" test true)"
  expect_equal "a base without a stamp refuses the store" "refused" \
    "$(store_outcome "" "$pins" test true)"
  expect_equal "another installed WordPress refuses the store" "refused" \
    "$(store_outcome "$base_key" "6.0 $FILEBIRD_VERSION $VISUAL_PORTFOLIO_VERSION" test true)"
  expect_equal "another installed FileBird refuses the store" "refused" \
    "$(store_outcome "$base_key" "$EXPECTED_WORDPRESS_VERSION 1.0 $VISUAL_PORTFOLIO_VERSION" test true)"
  expect_equal "a companion build other than the tree's refuses the store" "refused" \
    "$(store_outcome "$base_key" "$pins" test false)"
}

# The names of the files in a directory that match a glob, sorted, on one line.
files_in() {
  local directory="$1"
  local name_glob="$2"
  find "$directory" -maxdepth 1 -type f -name "$name_glob" -exec basename {} \; \
    | LC_ALL=C sort \
    | tr '\n' ' ' \
    | sed 's/ $//'
}

main() {
  load_dev_libraries
  make_scratch_inputs
  test_store_refused_for_a_mismatched_stack
  test_base_key_inputs
  make_scratch_inputs
  test_key_inputs
  test_switches
  test_pruning_keeps_the_newest_per_profile
  if [ "$FAILURES" -gt 0 ]; then
    echo "$FAILURES failure(s)"
    exit 1
  fi
  echo "seed-cache: all passed"
}

main
