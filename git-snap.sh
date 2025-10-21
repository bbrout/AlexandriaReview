#!/usr/bin/env bash
set -euo pipefail

# Simple Git snapshots for alexandria-review
# Usage:
#   ./git-snap.sh backup            # create and push a timestamped snapshot (branch + tag)
#   ./git-snap.sh restore <ref>     # restore working tree to a backup tag/branch (then redeploy)
#   ./git-snap.sh list              # show available backup tags/branches
#   ./git-snap.sh prune [N]         # keep only the last N backups (default: 5), delete older ones (tags + remote branches)

here="$(cd "$(dirname "$0")" && pwd)"
cd "$here"

need() { command -v "$1" >/dev/null 2>&1 || { echo "Missing required command: $1"; exit 1; }; }
need git

# Ensure we're inside a git repo
git rev-parse --is-inside-work-tree >/dev/null 2>&1 || { echo "Not a git repository here: $here"; exit 1; }

# Ensure 'origin' exists
if ! git remote get-url origin >/dev/null 2>&1; then
  echo "No 'origin' remote found. Add it with:"
  echo "  git remote add origin https://github.com/<you>/<repo>.git"
  exit 1
fi

cmd="${1:-}"

backup() {
  local stamp branch tag
  stamp="$(date +%Y%m%d-%H%M%S)"
  branch="backup/$stamp"
  tag="backup-$stamp"

  echo "🔧 Staging all changes..."
  git add -A

  echo "🧷 Committing (allow-empty, marks the snapshot point)..."
  git commit -m "backup: $stamp" --allow-empty || true

  echo "🌿 Creating branch: $branch"
  git branch "$branch" || true

  echo "🏷️  Creating tag: $tag"
  git tag "$tag" || true

  echo "⬆️  Pushing snapshot to GitHub..."
  git push origin HEAD:"$branch"
  git push origin "$tag"

  echo "✅ Backup complete:"
  echo "   branch: $branch"
  echo "   tag:    $tag"
}

restore() {
  local target="${1:-}"
  if [[ -z "$target" ]]; then
    echo "Usage: $0 restore <backup-tag-or-branch>"
    echo "Example: $0 restore backup-20251010-153045"
    exit 1
  fi

  echo "⬇️  Fetching all branches/tags..."
  git fetch --all --tags

  # Auto-stash local changes so restore never blocks
  if ! git diff --quiet || ! git diff --cached --quiet; then
    echo "💾 Stashing local changes before restore..."
    git stash push -u -m "auto-pre-restore $(date +%F_%T)"
  fi

  echo "📌 Resetting 'main' hard to: $target"
  git checkout main
  git reset --hard "$target"

  echo "✅ Restored working tree to $target on branch 'main'."
  echo "👉 Re-deploy with your script (e.g., ./doit.sh)."
}

list_snaps() {
  echo "📋 Backup tags:"
  git tag --list 'backup-*' | sort || true
  echo
  echo "📋 Backup branches:"
  git branch -r --list 'origin/backup/*' | sed 's#origin/##' | sort || true
}

prune_snaps() {
  local keep="${1:-5}"
  [[ "$keep" =~ ^[0-9]+$ ]] || { echo "KEEP must be an integer"; exit 1; }

  echo "⬇️  Fetching all branches/tags..."
  git fetch --all --tags --prune

  # ---- TAGS ----
  # Tags are named backup-YYYYMMDD-HHMMSS; lexical sort == chronological
  mapfile -t all_tags < <(git tag --list 'backup-*' | sort)
  local tag_count="${#all_tags[@]}"

  if (( tag_count > keep )); then
    local to_delete_count=$(( tag_count - keep ))
    echo "🏷️  Pruning $to_delete_count old tag(s) (keeping $keep most recent):"
    # delete oldest first
    for t in "${all_tags[@]:0:to_delete_count}"; do
      echo "  - deleting tag: $t"
      git tag -d "$t" || true
      git push origin ":refs/tags/$t" || true
    done
  else
    echo "🏷️  No old tags to prune (have $tag_count, keep $keep)."
  fi

  # ---- REMOTE BRANCHES ----
  # Remote branches are origin/backup/YYYYMMDD-HHMMSS; lexical sort == chronological
  mapfile -t all_rbranches < <(git branch -r --list 'origin/backup/*' | sed 's#^ *origin/##' | sort)
  local rb_count="${#all_rbranches[@]}"

  if (( rb_count > keep )); then
    local to_delete_rb=$(( rb_count - keep ))
    echo "🌿  Pruning $to_delete_rb old remote branch(es) (keeping $keep most recent):"
    for b in "${all_rbranches[@]:0:to_delete_rb}"; do
      echo "  - deleting remote branch: $b"
      git push origin --delete "$b" || true
      # If a local branch with the same name exists, delete it too
      if git show-ref --verify --quiet "refs/heads/${b#backup/}"; then
        echo "    • deleting local branch: ${b#backup/}"
        git branch -D "${b#backup/}" || true
      fi
      if git show-ref --verify --quiet "refs/heads/$b"; then
        echo "    • deleting local branch: $b"
        git branch -D "$b" || true
      fi
    done
  else
    echo "🌿  No old remote branches to prune (have $rb_count, keep $keep)."
  fi

  echo "✅ Prune complete."
}

case "$cmd" in
  backup)  backup ;;
  restore) shift; restore "$@" ;;
  list)    list_snaps ;;
  prune)   shift; prune_snaps "${1:-5}" ;;
  *)
    echo "Usage:"
    echo "  $0 backup              # create and push a timestamped snapshot (branch + tag)"
    echo "  $0 restore <ref>       # restore working tree to a backup tag/branch"
    echo "  $0 list                # list backup tags/branches"
    echo "  $0 prune [N]           # keep only the latest N backups (default: 5)"
    exit 1
    ;;
esac
