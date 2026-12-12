#!/usr/bin/env bash
# Bring the fork up to date with upstream, without pushing anything.
#
#   bash imagepit/sync-upstream.sh
#
#   1. Registers the `upstream` remote (invoicerr-app/invoicerr) if it is missing.
#   2. Fast-forwards local `dev` to `upstream/dev`. `dev` is a pure copy of upstream: if it cannot
#      fast-forward, someone committed to it, and this script stops instead of merging.
#   3. Merges `dev` into local `imagepit-main`. On a conflict it stops and leaves the merge in progress
#      for you to resolve.
#   4. Prints the push commands to run once you have checked the result. It never pushes.
#
# Run it from a clean working tree. It works in a linked worktree too: a branch checked out in
# another worktree is updated there with `git -C <that worktree>`.
set -euo pipefail

UPSTREAM_URL="https://github.com/invoicerr-app/invoicerr.git"
UPSTREAM_BRANCH="dev"
MIRROR_BRANCH="dev"
INTEGRATION_BRANCH="imagepit-main"

die() { echo "ERROR: $*" >&2; exit 1; }
step() { echo; echo "==> $*"; }

cd "$(git rev-parse --show-toplevel)"

if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  die "the working tree has uncommitted changes; commit or set them aside first."
fi

# The worktree a branch is checked out in, or nothing. `git worktree list --porcelain` prints
# `worktree <path>` then, for a checked-out branch, `branch refs/heads/<name>`.
worktree_of() {
  git worktree list --porcelain | awk -v ref="refs/heads/$1" '
    /^worktree /{wt=substr($0, 10)} $0 == "branch " ref {print wt; exit}'
}

step "Remote 'upstream'"
if git remote get-url upstream >/dev/null 2>&1; then
  echo "upstream = $(git remote get-url upstream)"
else
  git remote add upstream "$UPSTREAM_URL"
  echo "added upstream = $UPSTREAM_URL"
fi

step "Fetching upstream/$UPSTREAM_BRANCH and origin"
git fetch upstream "$UPSTREAM_BRANCH"
git fetch origin

target="$(git rev-parse "upstream/$UPSTREAM_BRANCH")"

step "Fast-forwarding $MIRROR_BRANCH to upstream/$UPSTREAM_BRANCH ($target)"
if ! git show-ref --verify --quiet "refs/heads/$MIRROR_BRANCH"; then
  git branch "$MIRROR_BRANCH" "origin/$MIRROR_BRANCH"
fi
current="$(git rev-parse "$MIRROR_BRANCH")"
if [ "$current" = "$target" ]; then
  echo "$MIRROR_BRANCH is already at $target"
elif git merge-base --is-ancestor "$current" "$target"; then
  wt="$(worktree_of "$MIRROR_BRANCH")"
  if [ -n "$wt" ]; then
    [ -z "$(git -C "$wt" status --porcelain --untracked-files=no)" ] \
      || die "$MIRROR_BRANCH is checked out in $wt with uncommitted changes."
    git -C "$wt" merge --ff-only "$target"
  else
    git update-ref "refs/heads/$MIRROR_BRANCH" "$target" "$current"
  fi
  echo "$MIRROR_BRANCH: $current -> $target"
else
  die "$MIRROR_BRANCH ($current) cannot fast-forward to upstream/$UPSTREAM_BRANCH: it has commits upstream does not. $MIRROR_BRANCH must stay a pure copy of upstream; inspect with: git log upstream/$UPSTREAM_BRANCH..$MIRROR_BRANCH"
fi

step "Merging $MIRROR_BRANCH into $INTEGRATION_BRANCH"
if ! git show-ref --verify --quiet "refs/heads/$INTEGRATION_BRANCH"; then
  git branch "$INTEGRATION_BRANCH" "origin/$INTEGRATION_BRANCH"
fi
wt="$(worktree_of "$INTEGRATION_BRANCH")"
if [ -z "$wt" ]; then
  # Not checked out anywhere: check it out here, and come back afterwards.
  back="$(git symbolic-ref --quiet --short HEAD || git rev-parse HEAD)"
  git switch --quiet "$INTEGRATION_BRANCH"
  wt="$(pwd)"
else
  back=""
  [ -z "$(git -C "$wt" status --porcelain --untracked-files=no)" ] \
    || die "$INTEGRATION_BRANCH is checked out in $wt with uncommitted changes."
fi

if git -C "$wt" merge-base --is-ancestor "$MIRROR_BRANCH" "$INTEGRATION_BRANCH"; then
  echo "$INTEGRATION_BRANCH already contains $MIRROR_BRANCH"
elif ! git -C "$wt" merge --no-edit "$MIRROR_BRANCH"; then
  echo >&2
  echo "CONFLICT: the merge of $MIRROR_BRANCH into $INTEGRATION_BRANCH stopped in $wt." >&2
  echo "Resolve the files listed by 'git -C \"$wt\" status', then 'git -C \"$wt\" commit'." >&2
  echo "To give up instead: git -C \"$wt\" merge --abort" >&2
  exit 1
fi

if [ -n "$back" ]; then
  git switch --quiet "$back"
fi

step "Result"
echo "$MIRROR_BRANCH          $(git rev-parse "$MIRROR_BRANCH")"
echo "upstream/$UPSTREAM_BRANCH $(git rev-parse "upstream/$UPSTREAM_BRANCH")"
echo "$INTEGRATION_BRANCH     $(git rev-parse "$INTEGRATION_BRANCH")"
echo
echo "Update the upstream touchpoint ledger in $wt before pushing:"
echo "  base.commit = $(git -C "$wt" merge-base "$INTEGRATION_BRANCH" "upstream/$UPSTREAM_BRANCH")"
echo "  1. Set imagepit/upstream-touchpoints.json base.commit to the 40-character SHA above."
echo "  2. Run imagepit/harness/run.sh from $wt."
echo "  3. Remove rows with no diff, and document new modified/added paths (feature, reason and PR)."
echo "  4. Run imagepit/harness/run.sh again, then commit the ledger update."
echo "  Merge imagepit-main into open work branches after updating the baseline."
echo
echo "Nothing was pushed. After checking the result (build, tests), push with:"
echo "  git push origin $MIRROR_BRANCH"
echo "  git push origin $INTEGRATION_BRANCH"
