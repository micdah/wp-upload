#!/usr/bin/env bash
# Puts a running stack's WordPress into its seeded state: installs WordPress, FileBird, Visual
# Portfolio, the companion plugin and the users, seeds the deterministic `small` library, and
# snapshots it. When a snapshot made from the same inputs exists, it is restored instead, which
# takes seconds. Every integration run starts this way.
#
#   dev/seed.sh                  restore the snapshot, or seed and take it
#   dev/seed.sh --fresh          seed from scratch even when a current snapshot exists
#   dev/seed.sh --keep-existing  leave an already seeded WordPress as it is (the dev stack's
#                                start, so work done in it survives a restart)
#
# It acts on the test stack, or with WPU_STACK=dev on the dev stack (dev/compose picks it).
# WPU_PLUGIN_DIR installs another companion build in the test stack (CI's oldest-plugin run).
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo_root"

stack="${WPU_STACK:-test}"
# The test stack installs a build; the dev stack mounts the source (stack.dev.yml).
default_plugin_dir="plugin/dist/wp-upload-companion"
# The site URL the stack's compose file gives WordPress. The seed writes absolute upload URLs
# into post content, so a snapshot only fits the URL it was taken with.
site_url="http://wordpress"
if [ "$stack" = "dev" ]; then
  default_plugin_dir="plugin/wp-upload-companion"
  site_url="http://localhost:${WPU_WP_PORT:-8080}"
fi
plugin_dir="${WPU_PLUGIN_DIR:-$default_plugin_dir}"
case "$plugin_dir" in
  /*)
    plugin_path="$plugin_dir"
    ;;
  *)
    plugin_path="$repo_root/$plugin_dir"
    ;;
esac
# Another plugin build gets a snapshot of its own, so switching back is a restore, not a seed.
snapshot_name="small"
if [ -n "${WPU_PLUGIN_DIR:-}" ]; then
  snapshot_name="small-other-plugin"
fi
snapshot_host_dir="dev/.cache/snapshots/$stack/$snapshot_name"
stamp_file="dev/.cache/snapshots/$stack/$snapshot_name.inputs"

# wordpress.org plugins at pinned versions.
# renovate: datasource=custom.wordpress-plugin depName=filebird
filebird_version="6.5.9"
# renovate: datasource=custom.wordpress-plugin depName=visual-portfolio
visual_portfolio_version="3.11.0"

log_step() {
  printf '\n==> %s\n' "$*" >&2
}

die() {
  printf 'error: %s\n' "$*" >&2
  exit 1
}

# wp-cli in a one-off container next to the running WordPress. Always names `wp` explicitly:
# the image's entrypoint guesses wrongly while WordPress isn't installed yet.
wpcli() {
  dev/compose --progress quiet run --rm --no-deps -T wpcli wp "$@"
}

wpcli_shell() {
  dev/compose --progress quiet run --rm --no-deps -T wpcli sh "$@"
}

require_running_wordpress() {
  if [ -z "$(dev/compose ps --status running --quiet wordpress 2>/dev/null)" ]; then
    die "WordPress isn't running in this stack. Start it with 'npm run stack:up' (or 'npm run stack:dev')."
  fi
}

# The test stack runs the built plugin, so build it from the current source. A plugin
# directory from WPU_PLUGIN_DIR is used as it is.
build_companion_plugin() {
  if [ "$stack" != "test" ] || [ -n "${WPU_PLUGIN_DIR:-}" ]; then
    return 0
  fi
  log_step "Building the companion plugin"
  node plugin/scripts/build.mjs >/dev/null
}

# Copies the plugin into the WordPress volume rather than mounting it: a rebuild replaces
# plugin/dist/, which would leave a bind mount pointing at a deleted directory.
install_companion_build() {
  if [ "$stack" != "test" ]; then
    return 0
  fi
  if [ ! -f "$plugin_path/wp-upload-companion.php" ]; then
    die "No companion plugin build at $plugin_dir."
  fi
  dev/compose --progress quiet run --rm --no-deps -T \
    --volume "$plugin_path:/opt/wpu-companion-build:ro" \
    wpcli sh -c '
      rm -rf /var/www/html/wp-content/plugins/wp-upload-companion
      cp -R /opt/wpu-companion-build /var/www/html/wp-content/plugins/wp-upload-companion
    '
}

# Plugins live in the WordPress volume, not in snapshots, so they are installed before a
# restore too. wp-cli checks the files against wordpress.org's published checksums.
install_pinned_plugin() {
  local plugin_slug="$1"
  local plugin_version="$2"
  local installed_version
  installed_version="$(wpcli plugin get "$plugin_slug" --field=version 2>/dev/null | tr -d '\r' || true)"
  if [ "$installed_version" = "$plugin_version" ]; then
    return 0
  fi
  log_step "Installing $plugin_slug $plugin_version"
  wpcli plugin install "$plugin_slug" --version="$plugin_version" --force
  wpcli plugin verify-checksums "$plugin_slug" --version="$plugin_version"
}

wordpress_is_installed() {
  wpcli core is-installed >/dev/null 2>&1
}

# A placeholder install, so wp-cli can manage plugins on a fresh database. The seed resets it.
install_wordpress_if_missing() {
  if wordpress_is_installed; then
    return 0
  fi
  install_wordpress
}

# The site URL comes from the stack's compose file (WPU_SITE_URL in the container).
install_wordpress() {
  # shellcheck disable=SC2016
  wpcli_shell -c '
    wp core install \
      --url="$WPU_SITE_URL" \
      --title="wp-upload dev" \
      --admin_user=admin \
      --admin_password=admin \
      --admin_email=admin@example.com \
      --skip-email
  '
}

install_plugin_files() {
  install_wordpress_if_missing
  install_pinned_plugin filebird "$filebird_version"
  install_pinned_plugin visual-portfolio "$visual_portfolio_version"
  install_companion_build
}

# A hash of everything the seeded state depends on. A snapshot is only restored when it was
# taken from the same inputs.
seed_inputs_hash() {
  {
    printf 'stack=%s site=%s filebird=%s visual-portfolio=%s\n' \
      "$stack" \
      "$site_url" \
      "$filebird_version" \
      "$visual_portfolio_version"
    find dev/wordpress dev/fixtures "$plugin_path" -type f -print0 \
      | sort -z \
      | xargs -0 sha256sum
    sha256sum dev/seed.sh dev/stack.yml
  } | sha256sum | cut -d' ' -f1
}

snapshot_is_current() {
  if [ ! -s "$snapshot_host_dir/db.sql" ]; then
    return 1
  fi
  if [ ! -f "$stamp_file" ]; then
    return 1
  fi
  if [ "$(cat "$stamp_file")" != "$(seed_inputs_hash)" ]; then
    return 1
  fi
  return 0
}

# The seed records the app user; a WordPress without it was never seeded.
wordpress_is_seeded() {
  if ! wordpress_is_installed; then
    return 1
  fi
  wpcli option get wpu_dev_app_user >/dev/null 2>&1
}

restore_snapshot() {
  log_step "Restoring the '$snapshot_name' snapshot"
  wpcli_shell /opt/wpu/snapshot.sh restore "$snapshot_name"
}

# Starts from an empty database and uploads directory, so the seed is the same every time.
seed_from_scratch() {
  log_step "Seeding the '$snapshot_name' library (deterministic; about a minute)"
  wpcli db reset --yes --quiet
  wpcli_shell -c 'find /var/www/html/wp-content/uploads -mindepth 1 -delete'
  install_wordpress
  wpcli eval-file /opt/wpu/setup/site.php
  wpcli eval-file /opt/wpu/setup/activate-plugins.php filebird visual-portfolio
  wpcli eval-file /opt/wpu/setup/users.php
  wpcli plugin activate wp-upload-companion
  wpcli eval-file /opt/wpu/seed/small.php wpu-app wpu-author
  wpcli_shell /opt/wpu/snapshot.sh take "$snapshot_name"
  seed_inputs_hash > "$stamp_file"
}

main() {
  local fresh=false
  local keep_existing=false
  case "${1:-}" in
    --fresh)
      fresh=true
      ;;
    --keep-existing)
      keep_existing=true
      ;;
  esac
  require_running_wordpress
  build_companion_plugin
  # wp-cli writes the snapshots as www-data.
  mkdir -p "dev/.cache/snapshots/$stack"
  chmod a+rwx "dev/.cache/snapshots/$stack"
  install_plugin_files
  if [ "$keep_existing" = "true" ] && wordpress_is_seeded; then
    log_step "WordPress is already seeded; leaving it as it is"
    return 0
  fi
  if [ "$fresh" = "false" ] && snapshot_is_current; then
    restore_snapshot
  else
    seed_from_scratch
  fi
}

main "$@"
