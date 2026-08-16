#!/usr/bin/env bash
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL is required}"
: "${BACKUP_DIR:=./backups}"
# Number of most-recent backups to keep. Set to 0 to disable pruning.
: "${BACKUP_RETENTION:=14}"
mkdir -p "$BACKUP_DIR"

# Parse only the connection components needed by mysqldump. Never echo DATABASE_URL.
python3 - "$DATABASE_URL" "$BACKUP_DIR" <<'PY'
import sys
from urllib.parse import urlparse
from pathlib import Path
from datetime import datetime, timezone
import subprocess

url = urlparse(sys.argv[1])
out = Path(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)
if url.scheme not in ("mysql", "mysql2") or not url.hostname or not url.path.strip("/"):
    raise SystemExit("DATABASE_URL must be a mysql:// URL")
name = datetime.now(timezone.utc).strftime("calsync-%Y%m%dT%H%M%SZ.sql.gz")
path = out / name
cmd = ["mysqldump", "--single-transaction", "--routines", "--triggers", "--set-gtid-purged=OFF", "-h", url.hostname, "-P", str(url.port or 3306), "-u", url.username or "root", url.path.strip("/")]
with path.open("wb") as f:
    env = dict(__import__("os").environ)
    if url.password:
        env["MYSQL_PWD"] = url.password
    p = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env)
    if p.returncode:
        path.unlink(missing_ok=True)
        raise SystemExit(p.stderr.decode(errors="replace"))
    import gzip
    with gzip.open(path, "wb") as gz:
        gz.write(p.stdout)
print(path)
PY

# Retention: keep only the newest $BACKUP_RETENTION backups (names are
# timestamped, so lexicographic order is chronological).
if [ "${BACKUP_RETENTION}" -gt 0 ]; then
  ls -1 "$BACKUP_DIR"/calsync-*.sql.gz 2>/dev/null | sort -r | tail -n +"$((BACKUP_RETENTION + 1))" | while read -r old; do
    rm -f -- "$old"
    echo "pruned $old"
  done
fi
