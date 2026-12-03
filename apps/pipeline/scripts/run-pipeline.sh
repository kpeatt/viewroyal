#!/bin/bash
# ViewRoyal.ai Pipeline - Daily Update Runner
# Invoked by launchd (com.viewroyal.pipeline.plist)

set -euo pipefail

# Homebrew (launchd doesn't inherit shell PATH)
export PATH="/opt/homebrew/bin:$PATH"

# Project paths
PROJECT_DIR="$HOME/development/viewroyal"
PIPELINE_DIR="$PROJECT_DIR/apps/pipeline"

# Load environment variables (root .env has all keys)
if [ -f "$PROJECT_DIR/.env" ]; then
    set -a
    source "$PROJECT_DIR/.env"
    set +a
fi
# Override with pipeline-specific .env if present
if [ -f "$PIPELINE_DIR/.env" ]; then
    set -a
    source "$PIPELINE_DIR/.env"
    set +a
fi

cd "$PIPELINE_DIR"

# Daily DB backup (Supabase free tier has no backups). Keeps 14 days.
# A failed backup is logged but doesn't block the pipeline.
BACKUP_DIR="$HOME/Backups/viewroyal-db"
PG_DUMP="/opt/homebrew/opt/libpq/bin/pg_dump"
if [ -n "${DATABASE_URL:-}" ] && [ -x "$PG_DUMP" ]; then
    mkdir -p "$BACKUP_DIR"
    BACKUP_FILE="$BACKUP_DIR/viewroyal-$(date +%F).dump"
    if "$PG_DUMP" "$DATABASE_URL" --format=custom --no-owner --no-privileges \
        --schema=public --schema=auth --file="$BACKUP_FILE.tmp"; then
        mv "$BACKUP_FILE.tmp" "$BACKUP_FILE"
        echo "[backup] Saved $BACKUP_FILE ($(du -h "$BACKUP_FILE" | cut -f1))"
    else
        rm -f "$BACKUP_FILE.tmp"
        echo "[backup] pg_dump failed; continuing with pipeline"
    fi
    find "$BACKUP_DIR" -name 'viewroyal-*.dump' -mtime +14 -delete
else
    echo "[backup] Skipped (DATABASE_URL or pg_dump missing)"
fi

# Run pipeline in update-mode (detect changes, re-process, notify)
# Lockfile prevents overlapping runs; logging captures all output to logs/pipeline.log
"$HOME/.local/bin/uv" run python main.py --update-mode 2>&1

exit $?
