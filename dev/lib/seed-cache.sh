# shellcheck shell=bash
# The seed snapshot cache: the `small` and `large` snapshots, kept on the host and shared by
# every worktree of the repository (and restored in CI with actions/cache).
#
# Why: both seeds are deterministic for the same inputs, yet take about 1.5 and 3.5 minutes,
# while importing and restoring a snapshot takes seconds. An entry is only used when its key,
# a hash of everything that affects the seed (seed_cache_manifest), matches.
#
#   WPU_SEED_CACHE=off        neither read nor write the cache: always seed from scratch
#   WPU_SEED_CACHE_DIR=<dir>  where the entries live (default: <git common dir>/wpu-cache/
#                             seed-snapshots, so every worktree of the clone shares them)
#   dev/run seed-key <profile>          prints the key (CI keys actions/cache on it)
#   dev/run seed-cache [path|list|clear] where the cache is, what it holds, delete it all
#
# An entry is one file, <profile>-<key>.tar, holding db.sql, uploads.tar and SHA256SUMS
# (dev/wordpress/snapshot.sh export). It is written under a temporary name and renamed, so a
# reader never sees a partial entry. Its checksums are verified on every import; a damaged
# entry is deleted and the seed runs from scratch. Each profile keeps its newest
# SEED_CACHE_ENTRIES_PER_PROFILE entries.
#
# The key describes the tree, but the snapshot comes from the live stack, so a seed is only
# stored when the stack verifiably matches the tree (stack_matches_seed_inputs): its `base`
# snapshot carries the key of the setup inputs it was made from (stamped by `up`), WordPress,
# FileBird and Visual Portfolio are the pinned versions, and test mode runs the current plugin
# build. Every seeded snapshot is stamped with its key too, so a stack never reuses a `small` or
# `large` made from other inputs.

# Part of every key: bump it when the entry format or the restore steps change.
SEED_CACHE_FORMAT_VERSION=1
SEED_CACHE_ENTRIES_PER_PROFILE=3
# snapshot.sh's exit status for a damaged transfer file (EXIT_CORRUPT_TRANSFER_FILE there).
SNAPSHOT_EXIT_DAMAGED_FILE=4

# Everything a seed reads, relative to the repo root: the seed and setup scripts and their
# includes, the dev mu-plugin, snapshot.sh, the WordPress config and PHP settings, the
# fixtures, the shell steps around the seed (dev/lib/wordpress.sh), compose.yml (the db,
# WordPress and wp-cli image digests and the WordPress environment), and the companion plugin
# that is active while seeding (its hooks fill the index and usage tables; `large` also runs its
# maintenance), with the build script that makes the test-mode build from that source.
SEED_CACHE_INPUT_PATHS=(
  dev/wordpress/seed
  dev/wordpress/setup
  dev/wordpress/mu-plugins
  dev/wordpress/php
  dev/wordpress/entrypoint.sh
  dev/wordpress/snapshot.sh
  dev/wordpress/wp-config-extra.php
  dev/fixtures
  dev/lib/wordpress.sh
  dev/compose.yml
  plugin/wp-upload-companion
  plugin/scripts/build.mjs
)

# What the `base` snapshot (`dev/run up`, before any seed) is made from: the setup scripts and
# their includes, the WordPress config and PHP settings, the shell steps that install it, and
# compose.yml's images. With the pinned versions and the users, they make its key.
BASE_SNAPSHOT_INPUT_PATHS=(
  dev/wordpress/setup
  dev/wordpress/mu-plugins
  dev/wordpress/php
  dev/wordpress/entrypoint.sh
  dev/wordpress/wp-config-extra.php
  dev/lib/wordpress.sh
  dev/compose.yml
)

seed_cache_enabled() {
  [ "${WPU_SEED_CACHE:-on}" != "off" ]
}

seed_cache_dir() {
  if [ -n "${WPU_SEED_CACHE_DIR:-}" ]; then
    printf '%s' "$WPU_SEED_CACHE_DIR"
  else
    printf '%s/wpu-cache/seed-snapshots' "$(git_common_dir)"
  fi
}

seed_cache_entry_file() {
  local profile="$1"
  local cache_key="$2"
  printf '%s/%s-%s.tar' "$(seed_cache_dir)" "$profile" "$cache_key"
}

sha256_of_stdin() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum | cut -c1-64
  else
    shasum -a 256 | cut -c1-64
  fi
}

# "<sha256>  <path>" for every file under the given repo-relative paths, in a fixed order;
# "absent <path>" for a path that doesn't exist (a profile without the companion plugin
# differs from one with it).
hash_input_files() {
  local input_path file_path
  for input_path in "$@"; do
    if [ ! -e "$REPO_ROOT/$input_path" ]; then
      printf 'absent %s\n' "$input_path"
      continue
    fi
    while IFS= read -r -d '' file_path; do
      printf '%s  %s\n' "$(sha256_of_stdin < "$REPO_ROOT/$file_path")" "$file_path"
    done < <(cd "$REPO_ROOT" && find "$input_path" -type f -print0 | LC_ALL=C sort -z)
  done
}

# The text the key is the hash of. Besides the files: the format version, the profile, the
# mode's site URL (it is stored in the database: test mode's is the same in every worktree,
# dev mode's has the worktree's port), the pinned WordPress, FileBird and Visual Portfolio
# versions with their checksums, and the logins of the users the seed assigns content to.
seed_cache_manifest() {
  local profile="$1"
  printf 'format %s\n' "$SEED_CACHE_FORMAT_VERSION"
  printf 'profile %s\n' "$profile"
  print_stack_pins
  hash_input_files "${SEED_CACHE_INPUT_PATHS[@]}"
}

seed_cache_key() {
  local profile="$1"
  seed_cache_manifest "$profile" | sha256_of_stdin | cut -c1-32
}

# The pins and users both keys share: they decide what `base` holds.
print_stack_pins() {
  printf 'site-url %s\n' "$WPU_SITE_URL"
  printf 'wordpress %s\n' "$EXPECTED_WORDPRESS_VERSION"
  printf 'filebird %s %s\n' "$FILEBIRD_VERSION" "$FILEBIRD_ZIP_SHA256"
  printf 'visual-portfolio %s %s\n' "$VISUAL_PORTFOLIO_VERSION" "$VISUAL_PORTFOLIO_ZIP_SHA256"
  printf 'users %s %s %s\n' "$ADMIN_USER" "$APP_USER_LOGIN" "$AUTHOR_USER_LOGIN"
}

# The key `up` stamps the `base` snapshot with when it takes it. A seed stored in the shared
# cache must start from a `base` made from the inputs in the tree, which the seed key assumes.
base_snapshot_key() {
  {
    printf 'format %s\n' "$SEED_CACHE_FORMAT_VERSION"
    print_stack_pins
    hash_input_files "${BASE_SNAPSHOT_INPUT_PATHS[@]}"
  } | sha256_of_stdin | cut -c1-32
}

# "<WordPress> <FileBird> <Visual Portfolio>" as installed in the stack, in one wp-cli run.
# shellcheck disable=SC2016
installed_stack_versions() {
  wpcli_shell '
    printf "%s %s %s\n" \
      "$(wp core version)" \
      "$(wp plugin get filebird --field=version 2>/dev/null)" \
      "$(wp plugin get visual-portfolio --field=version 2>/dev/null)"
  ' | tr -d '\r'
}

# sha256 of the companion plugin's single file as installed in the test stack (empty if none).
# shellcheck disable=SC2016
installed_companion_checksum() {
  wpcli_shell '
    installed_file=/var/www/html/wp-content/plugins/wp-upload-companion/wp-upload-companion.php
    if [ -f "$installed_file" ]; then
      sha256sum "$installed_file" | cut -c1-64
    fi
  ' | tr -d '\r'
}

# Test mode installs plugin/dist; the seed key hashes the sources. They agree only when the
# build is current and is what the stack runs. (Dev mode mounts the sources themselves.)
stack_runs_current_companion_build() {
  if [ "$WPU_MODE" != "test" ]; then
    return 0
  fi
  if [ ! -f "$PLUGIN_BUILD_SCRIPT" ]; then
    return 0
  fi
  if ! plugin_build_is_current; then
    log_warn "plugin/dist is not a build of the current plugin sources."
    return 1
  fi
  local built_checksum
  built_checksum="$(sha256_of_stdin < "$PLUGIN_DIST_FILE")"
  if [ "$(installed_companion_checksum)" != "$built_checksum" ]; then
    log_warn "The stack doesn't run the companion plugin in plugin/dist."
    return 1
  fi
  return 0
}

# Why: the seed key describes the tree, but the snapshot comes from the live stack. Storing a
# snapshot from a stack set up from other inputs would hand every worktree a seed that doesn't
# match its key. True only when `base`, the installed versions and the plugin match the tree.
stack_matches_seed_inputs() {
  local expected_versions="$EXPECTED_WORDPRESS_VERSION $FILEBIRD_VERSION $VISUAL_PORTFOLIO_VERSION"
  local actual_versions
  if [ "$(snapshot_stamp base)" != "$(base_snapshot_key)" ]; then
    log_warn "The stack's 'base' snapshot was made from other setup inputs (or before they were recorded)."
    return 1
  fi
  actual_versions="$(installed_stack_versions)"
  if [ "$actual_versions" != "$expected_versions" ]; then
    log_warn "The stack runs WordPress, FileBird, Visual Portfolio '$actual_versions'; the pins are '$expected_versions'."
    return 1
  fi
  if ! stack_runs_current_companion_build; then
    return 1
  fi
  return 0
}

# Imports and restores the cached seed. Returns 1 when there is no usable entry: none for this
# key, a damaged one (deleted here, so the next seed stores a good one), or an import that
# failed for another reason (the entry is kept).
restore_seed_from_cache() {
  local profile="$1"
  local cache_key="$2"
  local entry_file status
  entry_file="$(seed_cache_entry_file "$profile" "$cache_key")"
  if [ ! -f "$entry_file" ]; then
    log_info "No cached '$profile' seed for key $cache_key; seeding from scratch."
    return 1
  fi
  log_step "Restoring the '$profile' seed from the seed cache (key $cache_key)"
  set +e
  import_snapshot_from_file "$profile" "$entry_file"
  status=$?
  set -e
  if [ "$status" -eq "$SNAPSHOT_EXIT_DAMAGED_FILE" ]; then
    log_warn "The cached '$profile' seed is damaged; deleting it and seeding from scratch."
    rm -f "$entry_file"
    return 1
  fi
  # Any other failure is this stack's (a full disk, a stopped container), not the entry's:
  # keep the entry for the other worktrees.
  if [ "$status" -ne 0 ]; then
    log_warn "The cached '$profile' seed couldn't be imported (status $status); seeding from scratch."
    return 1
  fi
  # Marks it as recently used for pruning.
  touch "$entry_file"
  restore_snapshot "$profile"
  after_restore
  # Retaken with this stack's app passwords and plugins, so later restores change nothing.
  take_snapshot "$profile"
}

# Stores the snapshot the seed just took. A failure here only costs speed, so it warns. One
# lock per key, so worktrees seeding the same key don't write and prune the entry at once.
store_seed_in_cache() {
  local profile="$1"
  local cache_key="$2"
  with_lock "$(seed_cache_dir)/.$profile-$cache_key.lock" store_seed_in_cache_locked "$profile" "$cache_key"
}

store_seed_in_cache_locked() {
  local profile="$1"
  local cache_key="$2"
  local entry_file
  entry_file="$(seed_cache_entry_file "$profile" "$cache_key")"
  if [ -f "$entry_file" ]; then
    log_info "Another stack stored the '$profile' seed for key $cache_key meanwhile."
    return 0
  fi
  if ! stack_matches_seed_inputs; then
    log_warn "Not storing the '$profile' seed in the shared seed cache: the stack doesn't match the inputs its key describes."
    log_warn "Rebuild the stack ('dev/run down --volumes', then 'dev/run up $WPU_MODE') to store seeds again."
    return 0
  fi
  log_step "Storing the '$profile' seed in the seed cache (key $cache_key)"
  mkdir -p "$(seed_cache_dir)"
  if ! export_snapshot_to_file "$profile" "$entry_file"; then
    log_warn "Could not store the '$profile' seed in $(seed_cache_dir)."
    return 0
  fi
  prune_seed_cache "$profile"
}

# Keeps the newest entries of a profile (by use), and drops temporary files that an
# interrupted export left behind more than a day ago.
prune_seed_cache() {
  local profile="$1"
  local cache_dir entry_file entry_number=0
  cache_dir="$(seed_cache_dir)"
  # shellcheck disable=SC2012
  while IFS= read -r entry_file; do
    entry_number=$(( entry_number + 1 ))
    if [ "$entry_number" -gt "$SEED_CACHE_ENTRIES_PER_PROFILE" ]; then
      log_info "Pruning the old seed cache entry $(basename "$entry_file")"
      rm -f "$entry_file"
    fi
  done < <(ls -1t "$cache_dir/$profile"-*.tar 2>/dev/null)
  find "$cache_dir" -maxdepth 1 \( -name '.*.tar.*' -o -name '.*.lock' \) -mtime +0 -delete 2>/dev/null || true
}

list_seed_cache() {
  local cache_dir
  cache_dir="$(seed_cache_dir)"
  log_step "Seed cache: $cache_dir"
  if ! ls "$cache_dir"/*.tar >/dev/null 2>&1; then
    log_info "(empty)"
    return 0
  fi
  # shellcheck disable=SC2012
  ls -lht "$cache_dir"/*.tar | awk '{ print "    " $5 "  " $6 " " $7 " " $8 "  " $9 }' >&2
}

clear_seed_cache() {
  local cache_dir
  cache_dir="$(seed_cache_dir)"
  log_step "Deleting the seed cache: $cache_dir"
  rm -rf "$cache_dir"
}
