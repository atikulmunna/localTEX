#!/bin/sh
# Signs disk images, so that localTEX for Mac installs only updates made by its author.
#
#     scripts/sign-update.sh create     make the key, once, and print its public half
#     scripts/sign-update.sh public     print the public half again, for src-tauri/src/update.rs
#     scripts/sign-update.sh FILE       write FILE.sig, to publish beside FILE
#
# The private key stays out of the repository, in ~/.localtex/update-signing.key (or the file
# named by LOCALTEX_UPDATE_KEY). Keep a backup: without it, installed copies accept no updates.
set -eu
key="${LOCALTEX_UPDATE_KEY:-$HOME/.localtex/update-signing.key}"
openssl=/usr/bin/openssl
public() {
  # The last 65 bytes of the encoded key are the point itself, as Apple's Security framework reads it.
  "$openssl" ec -in "$key" -pubout -outform DER 2>/dev/null | tail -c 65 | xxd -p -c 65
}
case "${1:-}" in
  "") sed -n '2,10s/^# \{0,1\}//p' "$0"; exit 1 ;;
  create)
    if [ -e "$key" ]; then echo "$key already exists; it was left alone." >&2; exit 1; fi
    umask 077
    mkdir -p "$(dirname "$key")"
    "$openssl" ecparam -name prime256v1 -genkey -noout -out "$key"
    public ;;
  public) public ;;
  *)
    "$openssl" dgst -sha256 -sign "$key" -out "$1.sig" "$1"
    echo "$1.sig" ;;
esac
