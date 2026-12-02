#!/usr/bin/env bash
# =====================================================================
#  Adal Keep - build the USB folder
#
#  Result:  "<repo>/Adal Keep USB/"   <- copy this whole folder to the USB
#      1 - PREPARE (once, needs internet).bat         fills deps\ once
#      2 - Install Adal Keep (first PC of the office).exe   the first PC, one click
#      3 - Install Adal Keep (another PC).exe               every other PC, one click
#      deps\                                          Windows dependencies
#      README-USB.txt
#
#  The Windows Node runtime and the server's node_modules are NOT built
#  here: native modules (sqlite3, sharp) must be built on Windows. PREPARE
#  does that once on any Windows PC with internet and stores them in deps\.
#
#  Requires: node, npm, go, makensis (nsis), rsync
#  Optional env: SKIP_FRONTEND=1  (reuse the existing dist/)
# =====================================================================
set -euo pipefail

BASE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
INST="$BASE/adal-installer"
STAGE="$INST/stage"
# USB_DIR: build straight onto the flash drive (e.g. "/d/Adal Keep USB").
USB="${USB_DIR:-$BASE/Adal Keep USB}"
BACK="$BASE/adal-keep-backend"

# On Windows (Git Bash): the build tools in C:\AdalTools, rsync done by a small
# Node script, and the icon tool run directly (no Wine).
WINDOWS=0
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) WINDOWS=1 ;; esac
if [ "$WINDOWS" = 1 ]; then
  export PATH="/c/AdalTools/go/bin:/c/AdalTools/nsis:/c/AdalKeep/runtime:$PATH"
  command -v rsync >/dev/null 2>&1 || rsync() { node "$INST/tools/rsync-lite.cjs" "$@"; }
fi
seticon() { if [ "$WINDOWS" = 1 ]; then "$INST/tools/seticon.exe" "$@"; else WINEDEBUG=-all wine "$INST/tools/seticon.exe" "$@"; fi; }
need() { command -v "$1" >/dev/null 2>&1 || { echo "ERROR: '$1' is not installed"; exit 1; }; }
need makensis; need go; need node
[ "$WINDOWS" = 1 ] || need rsync

rm -rf "$STAGE"
mkdir -p "$STAGE/main/backend" "$STAGE/main/frontend"

echo "== [1/6] Frontend =="
if [ "${SKIP_FRONTEND:-0}" = "1" ]; then
  echo "   skipped (SKIP_FRONTEND=1)"
else
  ( cd "$BASE/adal-keep-frontend" && npm run build )
fi
rsync -a "$BASE/adal-keep-frontend/dist/" "$STAGE/main/frontend/"

echo "== [2/6] Backend (no personal data, no node_modules) =="
rsync -a --exclude node_modules --exclude data --exclude uploads \
  --exclude '*.sqlite*' --exclude '.env*' "$BACK/src/" "$STAGE/main/backend/src/"
rsync -a "$BACK/scripts/" "$STAGE/main/backend/scripts/"
for f in server.js main.js safeStart.js knexfile.js package.json package-lock.json eng.traineddata amh.traineddata ocrb.traineddata; do
  [ -f "$BACK/$f" ] && cp -f "$BACK/$f" "$STAGE/main/backend/$f"
done
# Windows .env: the keys from this PC, minus settings that only make sense
# here (Linux paths, the removed agent pool). The inbox defaults to
# C:\AdalKeep\inbox on Windows.
# Without the licence key no customer could ever be unlocked: stop here.
if ! grep -qE '^ADAL_LICENSE_KEY=.{32,}' "$BACK/.env" 2>/dev/null; then
  echo "ERROR: ADAL_LICENSE_KEY is missing from adal-keep-backend/.env" >&2
  exit 1
fi
if [ -f "$BACK/.env" ]; then
  # GITHUB_TOKEN stays on this PC: the repository is public, and a token on
  # every installed PC could be copied by anyone who opens its files.
  grep -vE '^(WATCH_DIR|AUTOMATION_LANES|AUTOMATION_MIN_AGENTS|AUTOMATION_MAX_AGENTS|NODE_ENV|SQLITE_PATH|FRONTEND_DIR|BRAVE_CDP_URL|GITHUB_BRANCH|GITHUB_TOKEN)=' "$BACK/.env" \
    > "$STAGE/main/backend/.env"
  echo "NODE_ENV=production" >> "$STAGE/main/backend/.env"
  # Installed PCs follow the "release" branch, which moves only when a build goes
  # onto the USB (see the end of this script): pushing a fix to main does not
  # make every PC offer an update.
  echo "GITHUB_BRANCH=release" >> "$STAGE/main/backend/.env"
  echo "   .env: $(grep -cE '^[A-Z_]+=' "$STAGE/main/backend/.env") settings (values not shown)"
else
  echo "   WARN no backend .env - the AI keys must be added on the server PC"
fi

echo "== [3/6] Windows programs (Go, windows/amd64) =="
# -H windowsgui: no command window ever opens for these two.
( cd "$BASE/adal-launcher"  && GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -ldflags "-H windowsgui" -o "$STAGE/main/AdalKeep.exe" . )
# The release this Companion is (it never installs an older one: selfupdate.go builtRelease).
REL="-X main.buildSHA=$(git -C "$BASE" rev-parse HEAD) -X main.buildDate=$(git -C "$BASE" log -1 --pretty=%cI)"
( cd "$BASE/adal-companion" && GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -buildvcs=false -ldflags "-H windowsgui $REL" -o "$STAGE/main/adal-companion.exe" . )
# The Adal Keep logo inside both programs (taskbar, shortcuts, Explorer).
( cd "$INST/tools/seticon" && GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -o "$INST/tools/seticon.exe" . )
for exe in AdalKeep.exe adal-companion.exe; do
  out=$(seticon "$STAGE/main/$exe" "$BASE/adal.ico" 2>/dev/null) \
    || { echo "STOP: could not put the logo into $exe"; exit 1; }
  echo "   $out" | tr -d '\r'
done
cp -f "$BASE/adal.ico" "$STAGE/main/adal.ico"
( cd "$BASE/adal-agent"     && GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -o "$STAGE/main/adal-agent.exe" ./cmd/agent )
# (companion-full) Employee PCs install the same full Adal Keep as Main — the
# server, its database and documents on their own disk — and join an agency
# with the main PC's number (usb-installer.nsi marks them "companion-install").
# The online copy's pages stay beside it, for an older Companion's window.
( cd "$BASE/adal-keep-frontend" && VITE_PHONE=1 node node_modules/vite/bin/vite.js build --mode phone --logLevel warn )
rsync -a --delete "$BASE/adal-phone/www/" "$STAGE/main/online/"
rm -f "$STAGE/main/run-server.bat" "$STAGE/main/start-companion.bat"
cp -f "$INST/files/finish-install.ps1" "$STAGE/main/"
# The version this build is: Settings → "Check for updates" compares it with
# GitHub's "release" branch, which is moved to this commit when the build goes
# onto the USB — so a PC installed from the USB is "up to date".
if [ -z "$(git -C "$BASE" status --porcelain -- . ':!.claude' ':!Adal Keep USB' ':!notes-from-old-pc')" ]; then
  # "date": the commit's date, so this PC never takes an older release (systemUpdate.js installedRelease).
  printf '{\n  "sha": "%s",\n  "date": "%s",\n  "branch": "release",\n  "lock_hash": "%s",\n  "message": %s\n}\n' "$(git -C "$BASE" rev-parse HEAD)" "$(git -C "$BASE" log -1 --pretty=%cI)" \
    "$(sha256sum "$BACK/package-lock.json" | cut -d' ' -f1)" \
    "$(git -C "$BASE" log -1 --pretty=%s | node -e 'process.stdin.on("data",d=>process.stdout.write(JSON.stringify(String(d).trim())))')" \
    > "$STAGE/main/.adal-version.json"
  echo "   version: $(git -C "$BASE" rev-parse --short HEAD) (commit this build was made from)"
else
  rm -f "$STAGE/main/.adal-version.json"
  echo "   version: none — there are uncommitted changes, so Check for updates will offer the GitHub version"
fi
cp -f "$INST/files/stop-adal.ps1" "$STAGE/"
cp -f "$INST/files/hw-check.ps1" "$STAGE/"
cp -f "$BACK/src/services/pc-check.ps1" "$STAGE/"   # the equipment check (also Settings -> This PC)
cp -f "$INST/files/support-setup.ps1" "$STAGE/"
cp -f "$INST/files/clean-main.ps1" "$STAGE/"
file "$STAGE/main/"*.exe | sed 's/^/   /'

echo "== [4/6] Installers =="
( cd "$INST" && makensis -V2 usb-installer.nsi && makensis -V2 -DCOMPANION usb-installer.nsi )

echo "== [5/6] USB folder =="
# Keep deps\ a previous PREPARE already filled (it is the slow part).
# It stays where it is; only the files this build makes are replaced.
mkdir -p "$USB/deps/source"
rm -f "$USB/2 - Install Adal Main.exe" "$USB/3 - Install Adal Companion.exe" "$USB/2 - Install Adal Keep (first PC of the office).exe" "$USB/3 - Install Adal Keep (another PC).exe" "$USB/"*.bat
mv -f "$INST/2 - Install Adal Keep (first PC of the office).exe" "$INST/3 - Install Adal Keep (another PC).exe" "$USB/"
cp -f "$INST/usb/1 - PREPARE (once, needs internet).bat" "$USB/"
cp -f "$INST/usb/4 - Copy logs to this USB.bat" "$USB/"
cp -f "$INST/usb/Adal Connect - first PC.bat" "$INST/usb/Adal Connect - another PC.bat" "$INST/usb/Adal Disconnect.bat" "$USB/"
cp -f "$INST/usb/deps/adal-connect.ps1" "$INST/usb/deps/adal-disconnect.ps1" "$USB/deps/"
# Adal Connect replaces an older support task script with this one (2026-11-22).
cp -f "$INST/files/support-setup.ps1" "$USB/deps/"
cp -f "$INST/usb/deps/prepare-deps.ps1" "$USB/deps/"
# Per-agency support keys (scripts/support-key.sh <pcnumber> writes them into
# $USB/deps/support-keys, which this build keeps): public halves only.
mkdir -p "$USB/deps/support-keys"
# No Tailscale (asked on 2026-11-20, again 2026-12-02): the USB carries no Tailscale MSI; PCs that already have it keep it (nothing is
# uninstalled). ADAL_KEEP_TAILSCALE_MSI=1 leaves a deps/tailscale folder that is already there in place.
[ "${ADAL_KEEP_TAILSCALE_MSI:-0}" = "1" ] || rm -rf "$USB/deps/tailscale"
# The phone app: adal-phone/build-apk.sh puts the newest signed APK in
# backend/src/phone-app (PCs hand it to phones, which update themselves);
# the USB gets the same file, with adb for Windows for a phone on a cable.
APK="$BACK/src/phone-app/AdalKeep.apk"
if [ -s "$APK" ]; then
  mkdir -p "$USB/5 - Phone app"
  cp -f "$APK" "$USB/5 - Phone app/Adal Keep.apk"
  cp -f "$INST/usb/phone/"* "$USB/5 - Phone app/"
  sed -i 's/\r*$/\r/' "$USB/5 - Phone app/"*.bat "$USB/5 - Phone app/"*.txt
  ADB="$USB/deps/platform-tools/adb.exe"
  if [ ! -s "$ADB" ]; then
    if curl -fsSL --retry 2 -o "$INST/pt.zip" https://dl.google.com/android/repository/platform-tools-latest-windows.zip; then
      rm -rf "$USB/deps/platform-tools" && unzip -q -o "$INST/pt.zip" -d "$USB/deps/" && rm -f "$INST/pt.zip"
      echo "   adb for Windows: $(du -sh "$USB/deps/platform-tools" | cut -f1)"
    else
      rm -f "$INST/pt.zip"; echo "   WARN adb for Windows not downloaded (send the APK with Xender instead)"
    fi
  fi
  echo "   Phone app: $(du -h "$USB/5 - Phone app/Adal Keep.apk" | cut -f1)"
else
  echo "   WARN no phone app yet (adal-phone not built)"
fi
# Adal Browser travels with the install: nothing to fetch on the new PC.
bash "$INST/pack-browser.sh" "$USB/deps"
rm -rf "$USB/deps/brave"   # no longer installed
cp -f "$BACK/package.json" "$BACK/package-lock.json" "$USB/deps/source/"
cp -f "$INST/README-USB.txt" "$USB/README-USB.txt"
# A previous PREPARE built node_modules for an older package.json: say so.
if [ -f "$USB/deps/READY.txt" ] && [ -f "$USB/deps/source.sha" ] && \
   [ "$(sha256sum "$USB/deps/source/package-lock.json" | cut -d' ' -f1)" != "$(cat "$USB/deps/source.sha")" ]; then
  rm -f "$USB/deps/READY.txt"
  echo "   NOTE packages changed since the last PREPARE - run PREPARE again"
fi
sha256sum "$USB/deps/source/package-lock.json" | cut -d' ' -f1 > "$USB/deps/source.sha"
# Windows needs CRLF line endings in .bat files.
for f in "$USB/"*.bat; do sed -i 's/\r*$/\r/' "$f"; done

echo "== [6/6] Done =="
rm -rf "$STAGE"
du -sh "$USB"
ls -la "$USB" "$USB/deps"
echo
echo "USB folder ready: $USB"
if [ ! -f "$USB/deps/READY.txt" ]; then
  echo "NEXT: copy it to the USB, then run PREPARE once on a Windows PC with internet."
fi
