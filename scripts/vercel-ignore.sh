#!/usr/bin/env bash
# Vercel "Ignored Build Step": exit 0 = skip this deployment, exit 1 = build it.
# Skips only when git can show that nothing under the given paths changed since the last
# deployment. Whenever that can't be shown (first deploy, the last deployed commit is outside
# Vercel's shallow clone, any git error) it builds rather than failing the deployment.
# Usage: bash vercel-ignore.sh <git pathspec>...   e.g.  . ":(exclude)site"
P="$VERCEL_GIT_PREVIOUS_SHA"
if [ -z "$P" ] || [ "$P" = "$VERCEL_GIT_COMMIT_SHA" ] || ! git cat-file -e "$P^{commit}" 2>/dev/null; then
  exit 1
fi
git diff --quiet "$P" HEAD -- "$@"
r=$?
[ "$r" -le 1 ] && exit "$r"
exit 1
