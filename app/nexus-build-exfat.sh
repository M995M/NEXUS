#!/usr/bin/env bash
# Build the CURRENT NEXUS project in the user's WSL checkout, then safely
# package its built application folder in the same EXFAT layout as NEXUS v1.
set -Eeuo pipefail

WORK="${NEXUS_WORK_DIR:-$HOME/nexus-work}"
APP_DIR="${NEXUS_APP_DIR:-$WORK/apps/nexus}"
FRAMEWORK="${PS5_REACT_DIR:-$WORK/ps5-react}"
WIN_DOWNLOADS="${NEXUS_WINDOWS_DOWNLOADS:-}"
TITLE_ID=PPSA99777
OUT="$WORK/NEXUS.exfat"
STAMP="$(date +%Y%m%d-%H%M%S)-$$"
TMP=''
WIN_TMP=''
MOUNT=''
mounted=0

die() { printf '\nERROR: %s\n' "$*" >&2; exit 1; }

cleanup() {
  local result=$?
  trap - EXIT
  if [[ "$mounted" == 1 ]]; then
    if ! sudo umount "$MOUNT"; then
      printf '\nImage still mounted at %s. Temporary files were kept.\n' "$MOUNT" >&2
      exit 1
    fi
  fi
  [[ -z "$MOUNT" ]] || rmdir "$MOUNT" 2>/dev/null || true
  [[ -z "$TMP" ]] || rm -f -- "$TMP"
  [[ -z "$WIN_TMP" ]] || rm -f -- "$WIN_TMP"
  exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

[[ -f "$APP_DIR/app.json" ]] || die "NEXUS app.json not found: $APP_DIR"
[[ -f "$APP_DIR/index.jsx" && -f "$APP_DIR/src/runtime.js" ]] || die "NEXUS source files not found: $APP_DIR"
[[ -f "$FRAMEWORK/package.json" && -f "$FRAMEWORK/.venv/bin/activate" ]] || die "PS5 React or its Python environment is missing: $FRAMEWORK"
[[ -z "$WIN_DOWNLOADS" || -d "$WIN_DOWNLOADS" ]] || die "Windows Downloads not found: $WIN_DOWNLOADS"
for tool in node npm python3 mkfs.exfat sudo truncate mktemp sha256sum mountpoint; do
  command -v "$tool" >/dev/null || die "Missing command: $tool (mkfs.exfat is provided by exfatprogs)"
done

python3 - "$APP_DIR/app.json" "$TITLE_ID" <<'PY'
import json,sys
from pathlib import Path
p=Path(sys.argv[1])
d=json.loads(p.read_text(encoding="utf-8"))
if d.get("titleId") != sys.argv[2]:
    raise SystemExit("ERROR: unexpected titleId in app.json: " + str(d.get("titleId")))
print("Title:", d.get("titleId"), "|", d.get("name", "NEXUS"))
if d.get("networking") is not True:
    print("WARNING: networking:true is not set in app.json; remote catalog/images may be unavailable on PS5.")
PY

grep -Fq 'NEXUS / UI 2.8.11' "$APP_DIR/index.jsx" || die "UI 2.8.11 not found. Reinstall the complete NEXUS source archive."
[[ -f "$APP_DIR/src/catalog/details.js" ]] || die "Missing game details module. Reinstall the complete source archive."
for module in src/catalog/library-groups.js src/catalog/homebrew.js src/catalog/publication-date.js src/downloads/reviewed-mirrors.js src/downloads/reviewed-mirrors.config.js src/downloads/preview-download.js src/downloads/presentation.js src/catalog/post-cover.js src/ui/catalog-navigation.js; do
  [[ -f "$APP_DIR/$module" ]] || die "Missing module: $module. Reinstall the complete source archive."
done
printf 'Private build: saved direct mirror URLs may be embedded. Use this image only on your own console.\n'

for asset in nexus-neon-wave-top.png nexus-neon-wave-bottom.png nexus-icon-catalog.png nexus-icon-downloads.png nexus-icon-storage.png nexus-icon-settings.png nexus-arrow-left.png nexus-arrow-right.png; do
  [[ -s "$APP_DIR/assets/$asset" ]] || die "Missing UI asset: $APP_DIR/assets/$asset. Reinstall the complete source archive."
done

printf '\n[1/4] Building NEXUS 2.8.11 for PS5...\n'
cd "$FRAMEWORK"
# Use the existing toolchain; do not install/update the framework or source.
source .venv/bin/activate
npm run build -- --app-dir "$APP_DIR"

APP="$FRAMEWORK/dist/$TITLE_ID"
[[ -s "$APP/eboot.bin" ]] || die "Build did not create $APP/eboot.bin"
printf '\nBuild output: %s\n' "$APP"

printf '\n[2/4] Making the EXFAT image...\n'
# Never format a USB disk: the formatter receives only this new regular file.
TMP="$(mktemp "$WORK/.nexus-image.XXXXXX")"
MOUNT="$(mktemp -d "$WORK/.nexus-mount.XXXXXX")"
SIZE=$(( $(du -sm "$APP" | cut -f1) + 64 ))
truncate -s "${SIZE}M" "$TMP"
[[ -f "$TMP" && ! -b "$TMP" ]] || die "Image target is not a regular file"
mkfs.exfat -c 64K -L NEXUS "$TMP" >/dev/null
sudo mount -t exfat -o loop "$TMP" "$MOUNT"
mounted=1
mountpoint -q "$MOUNT" || die "Could not mount the temporary EXFAT image"
sudo cp -r "$APP/." "$MOUNT/"
sync

printf '\n[3/4] Verifying the packaged executable...\n'
ORIG_SHA="$(sha256sum "$APP/eboot.bin" | cut -d' ' -f1)"
IMAGE_SHA="$(sudo sha256sum "$MOUNT/eboot.bin" | cut -d' ' -f1)"
[[ "$ORIG_SHA" == "$IMAGE_SHA" ]] || die "eboot.bin checksum mismatch"
sudo umount "$MOUNT"
mounted=0
if command -v fsck.exfat >/dev/null; then
  fsck.exfat -n "$TMP"
fi

printf '\n[4/4] Saving the new image (optional Windows copy)...\n'
if [[ -f "$OUT" ]]; then
  cp -p "$OUT" "$WORK/NEXUS-before-$STAMP.exfat"
fi
mv -f -- "$TMP" "$OUT"
TMP=''
if [[ -n "$WIN_DOWNLOADS" ]]; then
WIN_OUT="$WIN_DOWNLOADS/NEXUS.exfat"
WIN_TMP="$(mktemp "$WIN_DOWNLOADS/.NEXUS.exfat.XXXXXX")"
cp "$OUT" "$WIN_TMP"
cmp -s "$OUT" "$WIN_TMP" || die "Windows copy verification failed; the WSL image is safe at $OUT"
if [[ -f "$WIN_OUT" ]]; then
  cp -p "$WIN_OUT" "$WIN_DOWNLOADS/NEXUS-before-$STAMP.exfat"
fi
mv -f -- "$WIN_TMP" "$WIN_OUT"
WIN_TMP=''
ls -lh "$WIN_OUT"
fi
printf '\nSUCCESS: NEXUS 2.8.11 EXFAT image built and verified.\n'
ls -lh "$OUT"
printf 'SHA256 of EXFAT: '
sha256sum "$OUT" | cut -d' ' -f1
printf '\nCopy the new NEXUS.exfat to the same location on the PS5 homebrew USB drive as the previous image. Keep the old image as a backup.\n'
