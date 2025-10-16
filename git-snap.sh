#!/usr/bin/env bash
set -euo pipefail

# Simple Git snapshots for alexandria-review
# Usage:
#   ./git-snap.sh backup         # create and push a timestamped snapshot (branch + tag)
#   ./git-snap.sh restore <ref>  # restore working tree to a backup tag/branch (then redeploy)
#   ./git-snap.sh list           # show available backup tags/branches

here="$(cd "$(dirname "$0")" && pwd)"
cd "$here"

need() { command -v "$1" >/dev/null 2>&1 || { echo "Missing required command: $1"; exit 1; }; }
need git

# Ensure we're inside a git repo
git rev-parse --is-inside-work-tree >/dev/null 2>&1 || {
  echo "Not a git repository here: $here"
  exit 1
}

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

case "$cmd" in
  backup)  backup ;;
  restore) shift; restore "$@" ;;
  list)    list_snaps ;;
  *)
    echo "Usage:"
    echo "  $0 backup              # create and push a timestamped snapshot (branch + tag)"
    echo "  $0 restore <ref>       # restore working tree to a backup tag/branch"
    echo "  $0 list                # list backup tags/branches"
    exit 1
    ;;
esac
