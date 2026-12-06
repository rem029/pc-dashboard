#!/usr/bin/env bash
# Build the release tarball: release/pc-dashboard-linux-<arch>.tar.gz + .sha256 (+ a copy of install.sh).
# Contents: pc-dashboard/ = built .js, web UI, remote helper, package.json, production node_modules (ws + node-pty).
# Used by the GitHub release workflow and by packaging/linux/install.sh (install from this checkout).
# Needs: npm ci done (node-pty built for this OS/arch).
set -euo pipefail
cd "$(dirname "$0")/.."
case "$(uname -m)" in x86_64) arch=x64 ;; aarch64) arch=arm64 ;; *) arch="$(uname -m)" ;; esac
name="pc-dashboard-linux-$arch.tar.gz"
version="$(node -p 'require("./package.json").version')"

npm run build                       # web UI -> apps/web/dist
rm -rf build
npx tsc -p tsconfig.build.json      # server code -> build/ (.js)

rm -rf release
stage=release/stage/pc-dashboard
mkdir -p "$stage/apps/web" "$stage/apps/agent/src/modules/remote"
cp -a build/apps/. "$stage/apps/"
cp -a apps/web/dist "$stage/apps/web/dist"
cp -a apps/agent/src/modules/remote/helper.py "$stage/apps/agent/src/modules/remote/"
cp -a package.json package-lock.json "$stage/"
cp -a node_modules "$stage/node_modules"   # reuse the built node-pty, then drop dev packages
(cd "$stage" && npm prune --omit=dev --no-audit --no-fund >/dev/null 2>&1)
find "$stage/node_modules" -mindepth 1 -maxdepth 1 -type d -empty -delete
rm -rf build

tar -C release/stage -czf "release/$name" pc-dashboard
(cd release && sha256sum "$name" > "$name.sha256")
cp install.sh release/install.sh
rm -rf release/stage
echo "release/$name  (version $version, $(du -h "release/$name" | cut -f1))"
