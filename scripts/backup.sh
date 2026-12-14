#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
umask 077
directory=${BACKUP_DIR:-backups}
mkdir -p "$directory"
stamp=$(date -u +%Y%m%dT%H%M%SZ)
temp=$(mktemp "$directory/.blessingsoul.XXXXXX")
trap 'rm -f "$temp"' EXIT
docker compose exec -T api node --input-type=module -e '
import { backup, DatabaseSync } from "node:sqlite";
import { readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
const tmp = `/tmp/blessingsoul-${process.pid}.sqlite`;
const db = new DatabaseSync(join(process.env.DATA_DIR, "blessingsoul.sqlite"), { readOnly: true });
try {
  await backup(db, tmp);
  process.stdout.write(readFileSync(tmp));
} finally {
  db.close();
  unlinkSync(tmp);
}
' > "$temp"
test -s "$temp"
mv "$temp" "$directory/blessingsoul-$stamp.sqlite"
