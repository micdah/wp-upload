#!/usr/bin/env bash
# Makes a TLS certificate for the mock dev server at this machine's LAN
# address, signed by a small local CA, so another device on the same network
# (a tablet, say) can open the mock over HTTPS.
#
# Why HTTPS: the mock backend runs in a service worker (MSW), and browsers
# only allow service workers in a secure context: https, or localhost.
#
# Usage (from the repo root):
#   client/scripts/mock-lan-cert.sh 192.0.2.10 # your machine's LAN address
# It prints the exact command that starts the HTTPS mock dev server, and the
# CA file to install on the other device (iPad: open the file, install the
# profile in Settings, then turn on full trust under General → About →
# Certificate Trust Settings). The CA is made on the first run and reused
# after that, so the device only has to trust it once.
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
out_dir="$repo_root/dev/.build/mock-lan"
ca_dir="$out_dir/ca"
ca_certificate="$ca_dir/ca.crt"
ca_key="$ca_dir/ca.key"
ca_validity_days=3650
validity_days=90

# Why: say what is missing instead of failing inside openssl.
require_prerequisites() {
  local address="$1"
  if [ -z "$address" ]; then
    echo "Usage: $0 <LAN IP address of this machine>" >&2
    exit 2
  fi
  if ! command -v openssl >/dev/null; then
    echo "openssl is needed on the host." >&2
    exit 1
  fi
}

# Why: openssl is chatty on success, so its output goes to a log that is
# shown only when a step fails.
fail_with_log() {
  local step="$1"
  echo "openssl failed while $step:" >&2
  cat "$out_dir/openssl.log" >&2
  exit 1
}

# Why: a device trusts the CA, not each certificate, so a new one is made
# only when none exists yet.
ensure_ca() {
  if [ -s "$ca_certificate" ] && [ -s "$ca_key" ]; then
    return
  fi
  mkdir -p "$ca_dir"
  if ! openssl req \
    -x509 \
    -newkey rsa:2048 \
    -nodes \
    -keyout "$ca_key" \
    -out "$ca_certificate" \
    -days "$ca_validity_days" \
    -subj "/CN=wp-upload mock LAN CA" \
    -addext "basicConstraints=critical,CA:TRUE" \
    -addext "keyUsage=critical,keyCertSign,cRLSign" \
    2>"$out_dir/openssl.log"; then
    fail_with_log "creating the CA"
  fi
  chmod 600 "$ca_key"
}

# Why: the certificate must name the address the other device types in.
write_extensions() {
  local address="$1"
  local extensions_file="$2"
  {
    echo "subjectAltName=IP:$address,DNS:localhost"
    echo "basicConstraints=CA:FALSE"
    echo "keyUsage=digitalSignature,keyEncipherment"
    echo "extendedKeyUsage=serverAuth"
  } > "$extensions_file"
}

# Why: a fresh key and a certificate signed by the CA the device trusts.
sign_certificate() {
  local address="$1"
  local extensions_file="$2"
  if ! openssl req \
    -newkey rsa:2048 \
    -nodes \
    -keyout "$out_dir/server.key" \
    -out "$out_dir/server.csr" \
    -subj "/CN=$address" \
    2>"$out_dir/openssl.log"; then
    fail_with_log "creating the key and request"
  fi
  if ! openssl x509 \
    -req \
    -in "$out_dir/server.csr" \
    -CA "$ca_certificate" \
    -CAkey "$ca_key" \
    -CAcreateserial \
    -CAserial "$ca_dir/ca.srl" \
    -out "$out_dir/server.crt" \
    -days "$validity_days" \
    -extfile "$extensions_file" \
    2>"$out_dir/openssl.log"; then
    fail_with_log "signing the certificate"
  fi
}

# Why: absolute paths, so the commands work from any directory.
print_next_steps() {
  local address="$1"
  cat <<EOF
Wrote $out_dir/server.crt and server.key for $address.

Start the mock dev server over HTTPS:
  cd $repo_root
  WPU_MOCK_HTTPS_CERT=$out_dir/server.crt WPU_MOCK_HTTPS_KEY=$out_dir/server.key npm run dev:mock -w client

Install this CA on the other device and trust it fully:
  $ca_certificate

Then open https://$address:<port Vite prints>/?mock-scenario=large&mock-images=picsum
EOF
}

main() {
  local address="${1:-}"
  require_prerequisites "$address"
  mkdir -p "$out_dir"
  ensure_ca
  local extensions_file="$out_dir/server.ext"
  write_extensions "$address" "$extensions_file"
  sign_certificate "$address" "$extensions_file"
  print_next_steps "$address"
}

main "$@"
