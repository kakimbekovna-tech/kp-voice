#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="${PROJECT_DIR:-/opt/kp-voice-bot}"
DB_FILE="${DB_FILE:-$PROJECT_DIR/data/kp_voice.sqlite}"
BACKUP_DIR="${BACKUP_DIR:-$PROJECT_DIR/backups}"
KEEP_DAYS="${KEEP_DAYS:-14}"
STAMP="$(date +'%Y%m%d_%H%M%S')"
OUT_FILE="$BACKUP_DIR/kp_voice_${STAMP}.sqlite"

mkdir -p "$BACKUP_DIR"

if [ ! -f "$DB_FILE" ]; then
  echo "[backup] База не найдена: $DB_FILE" >&2
  exit 1
fi

# Безопасный снапшот через sqlite3 .backup, иначе копирование файла
if command -v sqlite3 >/dev/null 2>&1; then
  sqlite3 "$DB_FILE" ".backup '$OUT_FILE'"
else
  cp "$DB_FILE" "$OUT_FILE"
  # Сопутствующие WAL/SHM, если есть
  if [ -f "${DB_FILE}-wal" ]; then
    cp "${DB_FILE}-wal" "${OUT_FILE}-wal" || true
  fi
fi

gzip -f "$OUT_FILE"
find "$BACKUP_DIR" -name "kp_voice_*.sqlite.gz" -type f -mtime +"$KEEP_DAYS" -delete
echo "[backup] Готово: ${OUT_FILE}.gz"
