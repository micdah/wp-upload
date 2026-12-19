#!/usr/bin/env bash
# The companion plugin's static checks (`npm run check:plugin`): the single-file build, `php -l`
# on the oldest and newest supported PHP versions, and PHPStan. The PHP tools run in the
# stack's pinned `php` containers, so the host needs only Node and Docker.
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo_root"

log_step() {
  printf '\n==> %s\n' "$*" >&2
}

# The repo is mounted read-only; the vendor volume needs its mount point to exist.
prepare_vendor_mount_point() {
  mkdir -p plugin/vendor
}

php_container() {
  dev/compose --progress quiet run --rm --no-deps -T "$@"
}

build_plugin() {
  log_step "Building the plugin"
  node plugin/scripts/build.mjs
}

# The single file can be dropped into mu-plugins, where WordPress doesn't check `Requires PHP`,
# so the shipped files must parse on PHP 7.4 for the plugin's minimum check to run and log.
# Tests and dev-only files may use newer syntax.
lint_shipped_files_on_php74() {
  log_step "php -l on PHP 7.4 (shipped files)"
  php_container php74 sh -c '
    set -eu
    find plugin/wp-upload-companion plugin/dist/wp-upload-companion -name "*.php" -print0 \
      | xargs -0 -n 1 php -l > /dev/null
    echo "No syntax errors in the shipped files."
  '
}

lint_all_files() {
  local php_service="$1"
  log_step "php -l on $php_service"
  php_container "$php_service" sh -c '
    set -eu
    find plugin -name "*.php" -not -path "plugin/vendor/*" -not -path "*/node_modules/*" -print0 \
      | xargs -0 -n 1 php -l > /dev/null
    echo "No syntax errors."
  '
}

run_phpstan() {
  log_step "composer install (plugin/composer.lock)"
  php_container composer install --no-progress --prefer-dist
  log_step "PHPStan"
  php_container --workdir /repo/plugin php84 php -d memory_limit=1G vendor/bin/phpstan analyse \
    --configuration=phpstan.neon.dist \
    --no-progress \
    --no-interaction
}

prepare_vendor_mount_point
build_plugin
lint_shipped_files_on_php74
lint_all_files php81
lint_all_files php84
run_phpstan
