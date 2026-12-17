#!/usr/bin/env bash
#
# Tags the current commit with the manifest version, so `orca plugin install`
# and `orca plugin update` can find it: Orca installs the newest vX.Y.Z tag of a
# Git repository. Does nothing when the tag already exists, and refuses a version
# lower than the newest tag.
#
# Usage:
#   scripts/release-tag.sh            # create and push v<version> when missing
#   scripts/release-tag.sh --dry-run  # only report what it would do
#   REMOTE=upstream scripts/release-tag.sh
set -euo pipefail

dry_run=0
case "${1:-}" in
  '') ;;
  --dry-run) dry_run=1 ;;
  *)
    echo "usage: $0 [--dry-run]" >&2
    exit 2
    ;;
esac

remote="${REMOTE:-origin}"
manifest="$(git rev-parse --show-toplevel)/orca-plugin.json"
version="$(node -p 'JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).version' "$manifest")"
if ! [[ "$version" =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]]; then
  echo "✖ orca-plugin.json version '$version' is not MAJOR.MINOR.PATCH." >&2
  exit 1
fi
tag="v$version"

tags="$(git ls-remote --tags --refs "$remote" 'refs/tags/v*')"
if printf '%s\n' "$tags" | grep -qE "[[:space:]]refs/tags/${tag//./\\.}$"; then
  echo "✔ $tag already exists on $remote; nothing to do."
  exit 0
fi

newest="$(printf '%s\n' "$tags" \
  | sed -nE 's#^[0-9a-f]+[[:space:]]+refs/tags/v((0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*))$#\1#p' \
  | sort -t. -k1,1n -k2,2n -k3,3n | tail -n 1)"
if [ -n "$newest" ] && [ "$(printf '%s\n%s\n' "$newest" "$version" | sort -t. -k1,1n -k2,2n -k3,3n | tail -n 1)" != "$version" ]; then
  echo "✖ $tag is lower than the newest tag v$newest on $remote. Raise the version in orca-plugin.json." >&2
  exit 1
fi

commit="$(git rev-parse HEAD)"
if [ "$dry_run" -eq 1 ]; then
  echo "would create $tag at ${commit:0:7} and push it to $remote (newest tag: ${newest:+v}${newest:-none})."
  exit 0
fi

git tag -a "$tag" -m "OpenSpec Pilot $tag" "$commit"
git push "$remote" "refs/tags/$tag"
echo "✔ Created $tag at ${commit:0:7} and pushed it to $remote."
