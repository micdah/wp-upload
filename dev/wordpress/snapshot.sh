#!/bin/sh
# Takes or restores a snapshot of the database AND the uploads volume. Runs inside the one-off
# `wpcli` container, as www-data; dev/seed.sh calls it. Never shipped.
#
#   snapshot.sh take <name>
#   snapshot.sh restore <name>
#
# Why both: tests that edit, replace, regenerate, delete or upload change files as well as
# rows. Restoring only the database would leave the next run with stale files.
set -eu

# /snapshots is a directory on the host: the host user must be able to delete what www-data
# writes there.
umask 0000

action="${1:-}"
name="${2:-}"
snapshot_dir="/snapshots/$name"
uploads_dir="/var/www/html/wp-content/uploads"

fail() {
  echo "snapshot: $*" >&2
  exit 1
}

check_name() {
  case "$name" in
    "" | *[!a-z0-9_-]*)
      fail "invalid snapshot name '$name'"
      ;;
  esac
}

snapshot_exists() {
  [ -s "$snapshot_dir/db.sql" ] && [ -f "$snapshot_dir/uploads.tar" ]
}

# Writes into a temporary directory first, so an interrupted run never leaves a half snapshot.
take_snapshot() {
  partial_dir="$snapshot_dir.partial"
  rm -rf "$partial_dir"
  mkdir -p "$partial_dir"
  wp db export "$partial_dir/db.sql" --quiet
  tar -C "$uploads_dir" -cf "$partial_dir/uploads.tar" .
  rm -rf "$snapshot_dir"
  mv "$partial_dir" "$snapshot_dir"
  echo "Snapshot '$name' taken."
}

# Drops every table first (wp db reset), so tables created after the snapshot (for example by
# the companion plugin) don't survive the restore.
restore_snapshot() {
  if ! snapshot_exists; then
    fail "no snapshot named '$name'"
  fi
  wp db reset --yes --quiet
  wp db import "$snapshot_dir/db.sql" --quiet
  find "$uploads_dir" -mindepth 1 -delete
  tar -C "$uploads_dir" -xf "$snapshot_dir/uploads.tar"
  echo "Snapshot '$name' restored."
}

check_name
case "$action" in
  take)
    take_snapshot
    ;;
  restore)
    restore_snapshot
    ;;
  *)
    fail "usage: snapshot.sh take|restore <name>"
    ;;
esac
