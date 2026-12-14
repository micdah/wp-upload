#!/usr/bin/env bash
# Tests for dev/wordpress/setup/fetch-with-retries.sh: what is retried (no answer, 5xx, 429),
# what fails at once (404), when it gives up, and that only a complete download is left behind.
# A fake curl on PATH answers from a script of statuses, so nothing touches the network.
# Run by `dev/run test unit` (in the runner); also runnable on the host:
# bash dev/tests/fetch-with-retries.sh
set -euo pipefail

TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
FETCH="$TESTS_DIR/../wordpress/setup/fetch-with-retries.sh"
SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT

FAILURES=0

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

# A curl that answers the next status from $SCRATCH/statuses (one per line, "none" for no
# answer), writes "body" to --output on a 2xx, and counts its calls.
write_fake_curl() {
  mkdir -p "$SCRATCH/bin"
  cat > "$SCRATCH/bin/curl" <<'FAKE'
#!/bin/sh
output=""
while [ "$#" -gt 0 ]; do
  if [ "$1" = "--output" ]; then
    output="$2"
    shift
  fi
  shift
done
calls=$(($(cat "$FAKE_DIR/calls") + 1))
echo "$calls" > "$FAKE_DIR/calls"
status="$(sed -n "${calls}p" "$FAKE_DIR/statuses")"
if [ "$status" = "none" ]; then
  echo "curl: (7) Failed to connect" >&2
  printf '000'
  exit 7
fi
printf 'partial body' > "$output"
case "$status" in
  2??)
    printf 'body' > "$output"
    ;;
esac
printf '%s' "$status"
FAKE
  chmod +x "$SCRATCH/bin/curl"
}

# Runs the fetch against a sequence of answers; prints "<exit> <calls> <file or none>".
fetch_with_answers() {
  local status
  printf '%s\n' "$@" > "$SCRATCH/statuses"
  echo 0 > "$SCRATCH/calls"
  rm -f "$SCRATCH/out"
  set +e
  PATH="$SCRATCH/bin:$PATH" FAKE_DIR="$SCRATCH" FETCH_RETRY_DELAY=0 \
    sh "$FETCH" https://example.com/x.zip "$SCRATCH/out" "x 1.0 zip" 2> "$SCRATCH/log"
  status=$?
  set -e
  local file="none"
  if [ -f "$SCRATCH/out" ]; then
    file="$(cat "$SCRATCH/out")"
  fi
  if [ -f "$SCRATCH/out.partial" ]; then
    file="$file+partial"
  fi
  echo "$status $(cat "$SCRATCH/calls") $file"
}

test_retries() {
  expect_equal "a 502, then a 200: retried, the file is there" "0 2 body" "$(fetch_with_answers 502 200)"
  expect_equal "the retry is logged" "1" "$(grep -c 'failed (502), attempt 1 of 5; retrying' "$SCRATCH/log")"
  expect_equal "no answer, then a 429, then a 200: retried twice" "0 3 body" "$(fetch_with_answers none 429 200)"
  expect_equal "a 404 fails at once, leaving nothing" "1 1 none" "$(fetch_with_answers 404 200)"
  expect_equal "five 503s: gives up, leaving nothing" "1 5 none" "$(fetch_with_answers 503 503 503 503 503 200)"
  expect_equal "giving up is logged" "1" "$(grep -c 'still failing (503) after 5 attempts' "$SCRATCH/log")"
}

main() {
  write_fake_curl
  test_retries
  if [ "$FAILURES" -gt 0 ]; then
    echo "$FAILURES failure(s)"
    exit 1
  fi
  echo "fetch-with-retries: all passed"
}

main
