#!/bin/sh
# Type-checks a reference game: template + kit + the fixture's files, strict tsc.
set -eu
name="$1"
root="$(cd "$(dirname "$0")/../.." && pwd)"
dir="/tmp/gs-fixture-$name"
rm -rf "$dir" && mkdir -p "$dir"
cp -R "$root/sandbox/template/files/src" "$root/sandbox/template/files/tsconfig.json" "$dir/"
cp -R "$root/tests/fixtures/games/$name/." "$dir/"
ln -s "$root/sandbox/template/files/node_modules" "$dir/node_modules"
cd "$dir" && "$root/sandbox/template/files/node_modules/.bin/tsc" --noEmit -p .
echo "$name: types ok"
