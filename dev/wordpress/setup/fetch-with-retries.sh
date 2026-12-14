#!/bin/sh
# Downloads a URL to a file, retrying what is likely to pass a moment later: no connection, a
# timeout, a 5xx or a 429 from the server. Anything else (a 404, a refused request) fails at
# once. Each retry is logged. Run by dev/run inside the wp-cli image (POSIX sh, curl) for the
# pinned wordpress.org plugin zips and their checksums. Never shipped.
#
#   fetch-with-retries.sh <url> <output file> <label>
#
# Why: wordpress.org's download servers answer 502 now and then for a minute; a test stack
# shouldn't fail to start because of that. A checksum that doesn't match is not a download
# problem and isn't retried here: verify-plugin-zip.php fails it.
#
# FETCH_ATTEMPTS (default 5) and FETCH_RETRY_DELAY (seconds before the first retry, doubled for
# each next one; default 2) change the schedule: 2 + 4 + 8 + 16 s at most.
set -eu

url="$1"
output="$2"
label="$3"
attempts="${FETCH_ATTEMPTS:-5}"
delay="${FETCH_RETRY_DELAY:-2}"

# One try: prints the HTTP status; curl prints 000 itself when it got no answer (no connection,
# a timeout), and an empty status counts as that too.
try_once() {
  answer="$(curl --silent --show-error --location \
    --connect-timeout 15 \
    --max-time 120 \
    --output "$output.partial" \
    --write-out '%{http_code}' \
    "$url" || true)"
  if [ -z "$answer" ]; then
    answer=000
  fi
  echo "$answer"
}

# Whether a status is worth another try.
is_transient() {
  status="$1"
  case "$status" in
    000 | 429 | 5??)
      return 0
      ;;
  esac
  return 1
}

attempt=1
while true; do
  status="$(try_once)"
  case "$status" in
    2??)
      mv "$output.partial" "$output"
      exit 0
      ;;
  esac
  rm -f "$output.partial"
  if ! is_transient "$status"; then
    echo "$label: $url answered $status; not retried." >&2
    exit 1
  fi
  if [ "$attempt" -ge "$attempts" ]; then
    echo "$label: $url still failing ($status) after $attempt attempts; giving up." >&2
    exit 1
  fi
  echo "$label: $url failed ($status), attempt $attempt of $attempts; retrying in ${delay}s." >&2
  sleep "$delay"
  attempt=$((attempt + 1))
  delay=$((delay * 2))
done
