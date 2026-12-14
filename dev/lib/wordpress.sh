# shellcheck shell=bash
# WordPress setup, seeding, snapshots and variants. Everything runs through wp-cli in a
# one-off container, so the host needs nothing but Docker.

# Named volumes start out root-owned; wp-cli runs as www-data (33) and must write snapshots.
give_snapshot_volume_to_www_data() {
  compose_run --user 0 wpcli chown 33:33 /snapshots >/dev/null
}

wordpress_is_installed() {
  wpcli core is-installed >/dev/null 2>&1
}

install_wordpress() {
  log_step "Installing WordPress at $WPU_SITE_URL"
  wpcli core install \
    --url="$WPU_SITE_URL" \
    --title="wp-upload dev" \
    --admin_user="$ADMIN_USER" \
    --admin_password="$ADMIN_PASSWORD" \
    --admin_email="admin@example.com" \
    --skip-email
  wpcli eval-file /opt/wpu/setup/site.php
}

# Why: the WordPress files live in a volume, so a newer image digest doesn't update them.
warn_on_wordpress_version_drift() {
  local installed_version
  installed_version="$(wpcli core version 2>/dev/null | tr -d '\r' || true)"
  if [ "$installed_version" != "$EXPECTED_WORDPRESS_VERSION" ]; then
    log_warn "WordPress $installed_version is installed, but the stack pins $EXPECTED_WORDPRESS_VERSION."
    log_warn "Run 'dev/run down --volumes' and 'dev/run up $WPU_MODE' to rebuild it."
  fi
}

# wordpress.org's zip of a pinned plugin version, and its official per-file checksums.
plugin_zip_url() {
  local plugin_slug="$1"
  local plugin_version="$2"
  printf 'https://downloads.wordpress.org/plugin/%s.%s.zip' "$plugin_slug" "$plugin_version"
}

plugin_checksums_url() {
  local plugin_slug="$1"
  local plugin_version="$2"
  printf 'https://downloads.wordpress.org/plugin-checksums/%s/%s.json' "$plugin_slug" "$plugin_version"
}

# Downloads a pinned plugin zip once into dev/.cache/downloads and checks every file in it
# against wordpress.org's official checksums for that version (setup/verify-plugin-zip.php).
# Why not a pinned hash of the zip: wordpress.org rebuilds plugin zips, so the zip's bytes
# change while its files don't. Downloads retry what may pass a moment later (no connection, a
# timeout, a 5xx; setup/fetch-with-retries.sh), never a mismatch.
#
# The checksums are fetched for every install. A copy is saved next to the zip once it has
# verified (<slug>.<version>.checksums.json): when wordpress.org can't be reached, the zip is
# verified against that copy instead, with a warning, so a short outage doesn't stop a stack
# whose zip is already cached (CI caches the directory). Without either, nothing is installed. A
# zip that doesn't match is removed with its saved checksums. Runs as the host user, so the cache
# stays deletable without root.
# shellcheck disable=SC2016
download_verified_plugin_zip() {
  local plugin_slug="$1"
  local plugin_version="$2"
  local download_script='
    set -eu
    slug="$1"
    version="$2"
    zip_path="/cache/downloads/$slug.$version.zip"
    saved_checksums="/cache/downloads/$slug.$version.checksums.json"
    fresh_checksums="$(mktemp)"
    fetch="/opt/wpu/setup/fetch-with-retries.sh"
    if [ ! -s "$zip_path" ]; then
      sh "$fetch" "$3" "$zip_path" "$slug $version zip"
    fi
    checksums_path="$fresh_checksums"
    if ! sh "$fetch" "$4" "$fresh_checksums" "$slug $version checksums"; then
      if [ ! -s "$saved_checksums" ]; then
        echo "$slug $version: could not fetch the official checksums ($4), and none were saved with an earlier verified download, so the plugin is not installed." >&2
        exit 1
      fi
      echo "$slug $version: wordpress.org is unreachable; verifying against the checksums saved when this zip last verified." >&2
      checksums_path="$saved_checksums"
    fi
    if ! php /opt/wpu/setup/verify-plugin-zip.php "$zip_path" "$checksums_path" "$slug" "$version"; then
      rm -f "$zip_path" "$saved_checksums"
      echo "$slug $version: the download was removed." >&2
      exit 1
    fi
    if [ "$checksums_path" = "$fresh_checksums" ]; then
      cp "$fresh_checksums" "$saved_checksums"
    fi
  '
  compose_run \
    --user "$WPU_UID:$WPU_GID" \
    wpcli sh -c "$download_script" sh \
    "$plugin_slug" \
    "$plugin_version" \
    "$(plugin_zip_url "$plugin_slug" "$plugin_version")" \
    "$(plugin_checksums_url "$plugin_slug" "$plugin_version")"
}

# Installs a pinned plugin, verified against wordpress.org's checksums, unless that version is
# installed. Plugins live in the WordPress volume, not in snapshots, so this survives every
# restore.
install_pinned_plugin() {
  local plugin_slug="$1"
  local plugin_label="$2"
  local plugin_version="$3"
  local installed_version
  installed_version="$(wpcli plugin get "$plugin_slug" --field=version 2>/dev/null | tr -d '\r' || true)"
  if [ "$installed_version" = "$plugin_version" ]; then
    log_info "$plugin_label $plugin_version is installed."
    return 0
  fi
  log_step "Installing $plugin_label $plugin_version (verified against wordpress.org's checksums)"
  download_verified_plugin_zip "$plugin_slug" "$plugin_version"
  wpcli plugin install "/cache/downloads/$plugin_slug.$plugin_version.zip" --force
}

# FileBird Lite at the pinned version. Never touches its data (D17).
install_filebird() {
  install_pinned_plugin filebird "FileBird Lite" "$FILEBIRD_VERSION"
}

# Visual Portfolio (D22), active by default; `dev/run variant vp=off` hides it.
install_visual_portfolio() {
  install_pinned_plugin visual-portfolio "Visual Portfolio" "$VISUAL_PORTFOLIO_VERSION"
}

# Activates FileBird and Visual Portfolio in one wp-cli call. A snapshot taken before Visual
# Portfolio joined the stack doesn't have it active, so this also runs after every restore.
# Activation hooks leave a short-lived welcome-redirect transient; it is removed, so seeds and
# snapshots don't carry a timestamp.
activate_third_party_plugins() {
  wpcli eval-file /opt/wpu/setup/activate-plugins.php filebird visual-portfolio
}

# Activates a plugin unless it is active already (wp-cli would warn about that).
activate_plugin() {
  local plugin_slug="$1"
  if ! wpcli plugin is-active "$plugin_slug"; then
    wpcli plugin activate "$plugin_slug"
  fi
}

# Test mode installs the built plugin by copying it into the WordPress volume instead of
# bind-mounting plugin/dist/:
# - a rebuild that replaces plugin/dist/ would leave a bind mount pointing at a deleted
#   directory, while a copy taken before each suite is always the current build;
# - plugin-contract can swap in the oldest supported build, or the mu-plugins install (D30),
#   without recreating containers.
#   install_as=plugin     plugins/wp-upload-companion/ (a regular plugin; activate it after)
#   install_as=mu-plugin  mu-plugins/wp-upload-companion.php (the single file only)
# shellcheck disable=SC2016
install_companion_build() {
  local build_dir="$1"
  local install_as="$2"
  local install_script='
    set -eu
    plugin_dir=/var/www/html/wp-content/plugins/wp-upload-companion
    mu_plugin_file=/var/www/html/wp-content/mu-plugins/wp-upload-companion.php
    rm -rf "$plugin_dir" "$mu_plugin_file"
    if [ "$1" = "plugin" ]; then
      cp -R /opt/wpu-companion-build "$plugin_dir"
    else
      cp /opt/wpu-companion-build/wp-upload-companion.php "$mu_plugin_file"
    fi
  '
  compose_run \
    --volume "$build_dir:/opt/wpu-companion-build:ro" \
    wpcli sh -c "$install_script" sh "$install_as"
}

# Removes any copy of the built plugin from the test stack (when there is no build).
remove_companion_build() {
  wpcli_shell 'rm -rf /var/www/html/wp-content/plugins/wp-upload-companion /var/www/html/wp-content/mu-plugins/wp-upload-companion.php'
}

# The companion plugin (track P1), when it exists: in dev mode its source is mounted
# (compose.plugin-source.yml), in test mode the current build is copied in first.
activate_companion_plugin_if_present() {
  local plugin_dir="$PLUGIN_SOURCE_DIR"
  if [ "$WPU_MODE" = "test" ]; then
    plugin_dir="$PLUGIN_DIST_DIR"
  fi
  if [ ! -d "$plugin_dir" ]; then
    log_info "Companion plugin not found at ${plugin_dir#"$REPO_ROOT"/}; skipping it."
    if [ "$WPU_MODE" = "test" ]; then
      remove_companion_build
    fi
    return 0
  fi
  if [ "$WPU_MODE" = "test" ]; then
    install_companion_build "$PLUGIN_DIST_DIR" plugin
  fi
  if ! activate_plugin wp-upload-companion; then
    log_warn "Could not activate the companion plugin from ${plugin_dir#"$REPO_ROOT"/}."
  fi
}

# Creates the app user (Editor) and the Author user (D26) with their app passwords, and an app
# password for the administrator (the dev mu-plugin's admin-only eval route), keeping passwords
# that still work. One wp-cli call for all three, because it also runs after every snapshot
# restore.
# Sets WPU_APP_PASSWORD, WPU_AUTHOR_APP_PASSWORD and WPU_ADMIN_APP_PASSWORD, plus
# APP_PASSWORDS_CHANGED=true|false (the app or Author password: the app and the dev server use
# them) and ADMIN_APP_PASSWORD_CHANGED=true|false (only the contract tests read that one).
ensure_app_users() {
  local output app_password author_password admin_password
  output="$(wpcli eval-file /opt/wpu/setup/users.php \
    "$APP_USER_LOGIN" "$WPU_APP_PASSWORD" \
    "$AUTHOR_USER_LOGIN" "$WPU_AUTHOR_APP_PASSWORD" \
    "$ADMIN_USER" "$WPU_ADMIN_APP_PASSWORD" | tr -d '\r')"
  app_password="$(printf '%s\n' "$output" | sed -n 1p)"
  author_password="$(printf '%s\n' "$output" | sed -n 2p)"
  admin_password="$(printf '%s\n' "$output" | sed -n 3p)"
  if [ -z "$app_password" ] || [ -z "$author_password" ] || [ -z "$admin_password" ]; then
    die "Could not create the Application Passwords for $APP_USER_LOGIN, $AUTHOR_USER_LOGIN and $ADMIN_USER."
  fi

  APP_PASSWORDS_CHANGED=false
  if [ "$app_password" != "$WPU_APP_PASSWORD" ] || [ "$author_password" != "$WPU_AUTHOR_APP_PASSWORD" ]; then
    APP_PASSWORDS_CHANGED=true
  fi
  ADMIN_APP_PASSWORD_CHANGED=false
  if [ "$admin_password" != "$WPU_ADMIN_APP_PASSWORD" ]; then
    ADMIN_APP_PASSWORD_CHANGED=true
  fi
  export WPU_APP_PASSWORD="$app_password"
  export WPU_AUTHOR_APP_PASSWORD="$author_password"
  export WPU_ADMIN_APP_PASSWORD="$admin_password"
}

# A restored snapshot holds the password hashes from when it was taken. Usually they match
# what dev/run holds; if not, record the new passwords, and give the running `app` container
# (test mode) and dev/.env.wp (dev mode) the new app password.
refresh_app_users_after_restore() {
  ensure_app_users
  if [ "$APP_PASSWORDS_CHANGED" != "true" ]; then
    record_new_admin_app_password
    return 0
  fi
  log_info "The restored snapshot had other app passwords; recorded new ones."
  save_mode_state "$WPU_MODE"
  if [ "$WPU_MODE" = "dev" ]; then
    write_env_wp_file
    log_warn "dev/.env.wp changed: restart 'npm run dev' to pick up the new app password."
  elif app_container_is_running; then
    compose --profile app up --detach --wait app
  fi
}

# Only the administrator's app password changed (e.g. a snapshot taken before it existed):
# record it for the contract tests. Nothing running uses it, so nothing is restarted.
record_new_admin_app_password() {
  if [ "$ADMIN_APP_PASSWORD_CHANGED" != "true" ]; then
    return 0
  fi
  save_mode_state "$WPU_MODE"
  if [ "$WPU_MODE" = "dev" ]; then
    write_env_wp_file
  fi
}

app_container_is_running() {
  [ -n "$(compose --profile app ps --status running --quiet app 2>/dev/null)" ]
}

# The scripts below are single-quoted on purpose: "$1" expands inside the container.
# shellcheck disable=SC2016
snapshot_exists() {
  local profile="$1"
  wpcli_shell 'sh /opt/wpu/snapshot.sh exists "$1"' "$profile" >/dev/null 2>&1
}

# shellcheck disable=SC2016
take_snapshot() {
  local profile="$1"
  wpcli_shell 'sh /opt/wpu/snapshot.sh take "$1"' "$profile"
}

# shellcheck disable=SC2016
restore_snapshot() {
  local profile="$1"
  wpcli_shell 'sh /opt/wpu/snapshot.sh restore "$1"' "$profile"
}

# Records the key a snapshot was made from (snapshot.sh stamp), after taking or importing it.
# shellcheck disable=SC2016
stamp_snapshot() {
  local profile="$1"
  local key="$2"
  wpcli_shell 'sh /opt/wpu/snapshot.sh stamp "$1" "$2"' "$profile" "$key"
}

# The key a snapshot was stamped with; empty when it has none (taken before stamps, or retaken).
# shellcheck disable=SC2016
snapshot_stamp() {
  local profile="$1"
  wpcli_shell 'sh /opt/wpu/snapshot.sh stamp-of "$1"' "$profile" | tr -d '\r'
}

# Writes a snapshot to one host file (snapshot.sh export): checksums, the database and the
# uploads. Runs as the host user, so the file stays deletable without root.
export_snapshot_to_file() {
  local profile="$1"
  local host_file="$2"
  local host_dir
  host_dir="$(dirname "$host_file")"
  mkdir -p "$host_dir"
  compose_run \
    --user "$WPU_UID:$WPU_GID" \
    --volume "$host_dir:/transfer" \
    wpcli sh /opt/wpu/snapshot.sh export "$profile" "/transfer/$(basename "$host_file")"
}

# Makes a host file from export_snapshot_to_file this stack's snapshot, after checking its
# checksums. Returns snapshot.sh's status: 4 means the file is damaged (the snapshot is left
# as it was).
import_snapshot_from_file() {
  local profile="$1"
  local host_file="$2"
  # Two imports at once would share /snapshots/<profile>.import and fail their checksums.
  with_stack_lock "$WPU_MODE" compose_run \
    --volume "$(dirname "$host_file"):/transfer:ro" \
    wpcli sh /opt/wpu/snapshot.sh import "$profile" "/transfer/$(basename "$host_file")"
}

# A snapshot can predate the companion plugin (track P1 adds it later), Visual Portfolio or the
# Author user, so activate the plugins and check the users after every restore. Variants come
# back as they were when the snapshot was taken: the defaults.
after_restore() {
  refresh_app_users_after_restore
  activate_third_party_plugins
  activate_companion_plugin_if_present
}

seed_small_profile() {
  seed_profile small
}

seed_large_profile() {
  seed_profile large
}

# `dev/run seed <profile>`, and the suites when a stack has no snapshot yet: restore the seed
# from the seed cache when its key matches (dev/lib/seed-cache.sh), else seed and store it.
# In test mode the companion plugin is built first, so the plugin that runs during the seed is
# the one the cache key describes.
seed_profile() {
  local profile="$1"
  with_stack_lock "$WPU_MODE" seed_profile_on_locked_stack "$profile"
}

seed_profile_on_locked_stack() {
  local profile="$1"
  if [ "$WPU_MODE" = "test" ]; then
    ensure_plugin_built seed
  fi
  if ! seed_cache_enabled; then
    log_info "The seed cache is off (WPU_SEED_CACHE=off)."
    seed_profile_from_scratch "$profile"
    stamp_snapshot "$profile" "$(seed_cache_key "$profile")"
    return 0
  fi
  local cache_key
  cache_key="$(seed_cache_key "$profile")"
  if restore_seed_from_cache "$profile" "$cache_key"; then
    stamp_snapshot "$profile" "$cache_key"
    return 0
  fi
  seed_profile_from_scratch "$profile"
  stamp_snapshot "$profile" "$cache_key"
  store_seed_in_cache "$profile" "$cache_key"
}

# True when the stack's snapshot of a profile was made from the current seed inputs. A snapshot
# from older inputs (or one taken before stamps existed) must not be reused, nor copied to the
# extra stacks.
seeded_snapshot_is_current() {
  local profile="$1"
  if ! snapshot_exists "$profile"; then
    return 1
  fi
  if [ "$(snapshot_stamp "$profile")" != "$(seed_cache_key "$profile")" ]; then
    log_info "The stack's '$profile' snapshot was made from other seed inputs; seeding it again."
    return 1
  fi
  return 0
}

seed_profile_from_scratch() {
  local profile="$1"
  case "$profile" in
    small)
      seed_small_from_scratch
      ;;
    large)
      seed_large_from_scratch
      ;;
    *)
      die "Unknown seed profile '$profile'."
      ;;
  esac
}

seed_small_from_scratch() {
  log_step "Seeding the 'small' profile (deterministic; about a minute)"
  restore_snapshot base
  after_restore
  wpcli eval-file /opt/wpu/seed/small.php "$APP_USER_LOGIN" "$AUTHOR_USER_LOGIN"
  take_snapshot small
}

# The perf profile (plan §5.4, spike X4): 50k attachments, 300 folders, 5k posts. The wp-cli
# image's PHP has a 128 MB memory limit; the seed gets more headroom. It ends by running the
# companion plugin's maintenance until its index is complete, so the snapshot holds it.
seed_large_from_scratch() {
  log_step "Seeding the 'large' profile (50k attachments; several minutes)"
  restore_snapshot base
  after_restore
  compose_run wpcli php -d memory_limit=1G /usr/local/bin/wp \
    eval-file /opt/wpu/seed/large.php "$APP_USER_LOGIN" "$AUTHOR_USER_LOGIN"
  take_snapshot large
}

apply_variant() {
  wpcli wpu-dev variant "$@"
}
