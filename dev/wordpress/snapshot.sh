#!/bin/sh
# Takes or restores a snapshot of the database AND the uploads volume (plan §5.2).
# Runs inside the one-off `wpcli` container, as www-data. Never shipped.
#
#   snapshot.sh take <profile>            e.g. base, small, large
#   snapshot.sh restore <profile>
#   snapshot.sh exists <profile>          exit status only
#   snapshot.sh export <profile> <file>   one file with db.sql, uploads.tar and SHA256SUMS
#   snapshot.sh import <profile> <file>   verify such a file, then make it the snapshot
#   snapshot.sh stamp <profile> <key>     record what the snapshot was made from (dev/run's key)
#   snapshot.sh stamp-of <profile>        print that key (nothing when there is none)
#
# The stamp lives in the snapshot's directory, so taking or importing the snapshot again drops
# it: only a snapshot dev/run stamped after making it has one.
#
# export and import move snapshots between stacks: the seed cache (dev/lib/seed-cache.sh) and
# the extra test stacks (dev/lib/shards.sh). export runs as the host user, so the file stays
# deletable without root; import runs as www-data.
#
# Why both: suites that edit, replace, regenerate, delete or upload change files as well as
# rows. Restoring only the database would leave the next suite with stale files.
set -eu

action="${1:-}"
profile="${2:-}"
transfer_file="${3:-}"
snapshot_dir="/snapshots/$profile"
uploads_dir="/var/www/html/wp-content/uploads"

fail() {
  echo "snapshot: $*" >&2
  exit 1
}

# A distinct status for "that file is damaged", so dev/run can delete a bad cache entry.
EXIT_CORRUPT_TRANSFER_FILE=4

fail_corrupt() {
  echo "snapshot: $*" >&2
  exit "$EXIT_CORRUPT_TRANSFER_FILE"
}

check_profile_name() {
  case "$profile" in
    "" | *[!a-z0-9_-]*)
      fail "invalid snapshot name '$profile'"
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
  echo "Snapshot '$profile' taken."
}

# Drops every table first (wp db reset), so tables created after the snapshot (for example by
# the companion plugin) don't survive the restore.
restore_snapshot() {
  if ! snapshot_exists; then
    fail "no snapshot named '$profile'"
  fi
  wp db reset --yes --quiet
  wp db import "$snapshot_dir/db.sql" --quiet
  find "$uploads_dir" -mindepth 1 -delete
  tar -C "$uploads_dir" -xf "$snapshot_dir/uploads.tar"
  echo "Snapshot '$profile' restored."
}

require_transfer_file() {
  if [ -z "$transfer_file" ]; then
    fail "usage: snapshot.sh $action <profile> <file>"
  fi
}

# Checksums first, then both files. The file is written under a temporary name in the target
# directory and renamed, so a reader never sees a partial file, even while another stack
# exports the same entry.
export_snapshot() {
  if ! snapshot_exists; then
    fail "no snapshot named '$profile'"
  fi
  checksum_dir="$(mktemp -d)"
  (cd "$snapshot_dir" && sha256sum db.sql uploads.tar) > "$checksum_dir/SHA256SUMS"
  partial_file="$(mktemp "$(dirname "$transfer_file")/.$(basename "$transfer_file").XXXXXX")"
  tar -cf "$partial_file" \
    -C "$checksum_dir" SHA256SUMS \
    -C "$snapshot_dir" db.sql uploads.tar
  chmod 644 "$partial_file"
  mv -f "$partial_file" "$transfer_file"
  rm -rf "$checksum_dir"
  echo "Snapshot '$profile' exported."
}

# Unpacks next to the snapshot, checks both files against SHA256SUMS, and only then replaces
# the snapshot. A damaged file leaves the current snapshot as it was.
import_snapshot() {
  if [ ! -f "$transfer_file" ]; then
    fail "no file '$transfer_file'"
  fi
  import_dir="$snapshot_dir.import"
  rm -rf "$import_dir"
  mkdir -p "$import_dir"
  if ! tar -xf "$transfer_file" -C "$import_dir" SHA256SUMS db.sql uploads.tar 2>/dev/null; then
    rm -rf "$import_dir"
    fail_corrupt "'$transfer_file' is not a complete snapshot file"
  fi
  if [ "$(grep -c -E ' (db\.sql|uploads\.tar)$' "$import_dir/SHA256SUMS")" != "2" ]; then
    rm -rf "$import_dir"
    fail_corrupt "'$transfer_file' has no checksums for db.sql and uploads.tar"
  fi
  if ! (cd "$import_dir" && sha256sum -c SHA256SUMS >/dev/null 2>&1); then
    rm -rf "$import_dir"
    fail_corrupt "'$transfer_file' failed its checksums"
  fi
  rm -f "$import_dir/SHA256SUMS"
  rm -rf "$snapshot_dir"
  mv "$import_dir" "$snapshot_dir"
  echo "Snapshot '$profile' imported."
}

stamp_snapshot() {
  if ! snapshot_exists; then
    fail "no snapshot named '$profile'"
  fi
  printf '%s\n' "$stamp_value" > "$snapshot_dir/dev-run-key"
}

print_snapshot_stamp() {
  if [ -f "$snapshot_dir/dev-run-key" ]; then
    cat "$snapshot_dir/dev-run-key"
  fi
}

check_profile_name
case "$action" in
  take)
    take_snapshot
    ;;
  restore)
    restore_snapshot
    ;;
  exists)
    snapshot_exists
    ;;
  export)
    require_transfer_file
    export_snapshot
    ;;
  import)
    require_transfer_file
    import_snapshot
    ;;
  stamp)
    stamp_value="$transfer_file"
    if [ -z "$stamp_value" ]; then
      fail "usage: snapshot.sh stamp <profile> <key>"
    fi
    stamp_snapshot
    ;;
  stamp-of)
    print_snapshot_stamp
    ;;
  *)
    fail "usage: snapshot.sh take|restore|exists|stamp-of <profile>, export|import <profile> <file>, or stamp <profile> <key>"
    ;;
esac
