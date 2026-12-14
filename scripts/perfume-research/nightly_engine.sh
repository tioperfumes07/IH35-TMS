#!/bin/zsh
# ROUND 165.3 — the Contact Match Engine's night, on the engine's OWN login (role ResearchEngine; password in the Mac login
# keychain, read by engine_session.py). Scheduled by ~/Library/LaunchAgents/com.ih35.perfume-engine-nightly.plist.
#
#   1. a clean copy of origin/main (a worktree of its own — the seat's checkout may be on any branch)
#   2. engine_saved_run.py --export-only: what is on file NOW, through the engine's read route (one login)
#   3. nightly.py --post --apply over that export: the companies whose research is not finished, at most $2 of search,
#      values scored 80+ fill BLANK fields only (code + database trigger); 50-79 wait for the owner (one login)
#   4. one summary line appended to <state>/nightly.log (nightly.py) and the whole output to <work>/nightly/<date>.log
#
# The search key is read from the master keys file into the environment of this run only; it is never printed.
# The owner's switch (POST /research/engine/switch enabled=false) stops the engine at its next statement.
set -u
REPO=${IH35_REPO:-$HOME/IH35-TMS-cc3}
WORK=${PERFUME_WORK:-$HOME/Downloads/_claude-work}
TREE=$WORK/nightly-tree
KEYS=${IH35_KEYS_FILE:-$HOME/Desktop/09-28-2026-IH35-MASTER-KEYS-ENVS-SINGLE-SOURCE-OF-TRUTH.md}
DAY=$(date -u +%Y-%m-%d)
OUT=$WORK/nightly; mkdir -p "$OUT"
LOG=$OUT/$DAY.log
exec >>"$LOG" 2>&1
echo "=== $(date -u +%FT%TZ) nightly engine start"

git -C "$REPO" fetch -q origin main || { echo "fetch failed"; exit 1; }
[ -d "$TREE" ] || git -C "$REPO" worktree add -q --detach "$TREE" origin/main || { echo "worktree failed"; exit 1; }
git -C "$TREE" checkout -q --detach origin/main || { echo "checkout failed"; exit 1; }
echo "code $(git -C "$TREE" rev-parse --short HEAD)"

export PERFUME_API_BASE=https://api.ih35dispatch.com PERFUME_APP_ORIGIN=https://app.ih35dispatch.com
EXA_API_KEY=$(grep -m1 '^EXA_API_KEY=' "$KEYS" 2>/dev/null | cut -d= -f2- | tr -d '[:space:]`')
export EXA_API_KEY
[ -n "$EXA_API_KEY" ] && echo "search key: present" || echo "search key: MISSING — search methods will be recorded blocked"

cd "$TREE" || exit 1
EXPORT=$OUT/$DAY-export.json
python3 -I scripts/perfume-research/engine_saved_run.py --export-only --export-out "$EXPORT" --out "$OUT/$DAY-export-numbers.json" \
  || { echo "export failed: nothing sent"; exit 1; }
python3 -I scripts/perfume-research/nightly.py --companies "$EXPORT" --post --apply
echo "=== $(date -u +%FT%TZ) nightly engine end exit $?"
