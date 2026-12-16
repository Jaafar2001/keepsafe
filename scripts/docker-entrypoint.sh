#!/bin/sh
# Hosting platforms often mount persistent disks owned by root. Make sure the
# upload folder exists and belongs to the unprivileged "node" user, then drop
# root before starting the app.
set -e

if [ "$(id -u)" = "0" ]; then
  UPLOADS="${UPLOAD_DIR:-/data/uploads}"
  mkdir -p "$UPLOADS"
  chmod 700 "$UPLOADS"
  OWNER_DIR="$(dirname "$UPLOADS")"
  if [ "$(stat -c %U "$UPLOADS")" != "node" ]; then
    chown -R node:node "$UPLOADS"
  fi
  [ "$(stat -c %U "$OWNER_DIR")" = "node" ] || chown node:node "$OWNER_DIR" 2>/dev/null || true
  exec setpriv --reuid=node --regid=node --init-groups "$@"
fi

exec "$@"
