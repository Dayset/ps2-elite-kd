#!/usr/bin/env bash
# Save a job's changes under COMMIT_DIR (default data/).
#  - data/, data-ps/: the player database lives on Cloudflare R2 (scripts/r2-sync.mjs). The job pulled it first
#    (.github/actions/r2-pull); its changes go back to R2, nothing goes to git.
#  - anything else (assets/, plan.json): commit and push to the default branch, rebasing on concurrent pushes.
#   scripts/ci-commit-push.sh "commit message"
set -uo pipefail
msg="${1:?commit message required}"
branch="${GITHUB_REF_NAME:-main}"
dir="${COMMIT_DIR:-data/}"

case "$dir" in data/*|data-ps/*|data|data-ps)
  set -e
  # Derived files (ranks/flags/ghost) were built by the scripts the run started with; if newer scripts landed
  # meanwhile (e.g. a new column), rebuild with those, as the git rebase path below does.
  if [ -n "${REBUILD_DERIVED:-}" ] && [ -f .git/r2-start ] && git fetch -q --depth=1 origin "$branch" 2>/dev/null \
     && ! git diff --quiet "$(cat .git/r2-start)" FETCH_HEAD -- scripts ':(glob)*.mjs'; then
    git checkout -q FETCH_HEAD -- scripts ':(glob)*.mjs'
    bash -c "$REBUILD_DERIVED" || echo "::warning::derived rebuild with the new scripts failed"
  fi
  git add -A "$dir"
  if git diff --staged --quiet; then echo "No $dir changes to save."; exit 0; fi
  # Local commit only (never pushed), so the rest of the job sees a clean tree.
  git -c user.name=bot -c user.email=bot@localhost commit -q --no-verify -m "$msg"
  node scripts/r2-sync.mjs --push "$dir"
  echo "Saved to R2: $msg"
  exit 0;;
esac
# A job that pulled R2 data holds a local snapshot commit of it; never push that to git.
if [ -f .git/r2-start ]; then echo "::error::this job pulled the R2 data, so it can't push to git"; exit 1; fi

git add -A "$dir"
if git diff --staged --quiet; then
  echo "No $dir changes to commit."
  exit 0
fi
git commit -q -m "$msg"

for attempt in 1 2 3 4 5; do
  if git push -q origin "HEAD:${branch}"; then
    echo "Pushed: $msg"
    exit 0
  fi
  echo "Push rejected (attempt $attempt); rebasing on origin/${branch}…"
  sleep $((attempt * 5))
  # During a rebase "theirs" = our bot commit, so fresh cache data wins any
  # conflict inside $dir. Non-data files are never touched by the bot.
  if ! git pull -q --rebase -X theirs origin "$branch"; then
    git rebase --abort 2>/dev/null || true
    git fetch -q origin "$branch" && git rebase -X theirs "origin/${branch}" || git rebase --abort 2>/dev/null || true
  fi
  # Derived files (ranks/flags/ghost) were built by the scripts of the run's
  # starting commit; "-X theirs" would keep that stale build over a newer one
  # (e.g. a new column pushed mid-run). Rebuild them with the rebased scripts.
  if [ -n "${REBUILD_DERIVED:-}" ]; then
    bash -c "$REBUILD_DERIVED" || echo "::warning::derived rebuild after rebase failed"
    git add -A "$dir"
    git diff --staged --quiet || git commit -q --amend --no-edit
  fi
done
echo "::error::Could not push after 5 attempts"
exit 1
