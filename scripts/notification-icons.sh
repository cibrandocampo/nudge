#!/bin/sh
# Renders the push notifications' type icons (the large image on the right of
# an Android notification) from the app's icon sprite: a dark glyph on the
# brand yellow. Runs rsvg-convert in a throwaway container.
#
#   scripts/notification-icons.sh
#
# Output: frontend/public/icons/notifications/<icon>.png (192 x 192).
set -eu
cd "$(dirname "$0")/.."
SPRITE=frontend/src/assets/icons.svg
OUT=frontend/public/icons/notifications
ICONS="list-checks calendar users package user-plus alert-triangle bell"

mkdir -p "$OUT"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
for icon in $ICONS; do
  glyph=$(awk -v id="i-$icon" '$0 ~ "id=\"" id "\"" { sub(/.*<symbol[^>]*>/, ""); sub(/<\/symbol>.*/, ""); print; exit }' "$SPRITE")
  [ -n "$glyph" ] || { echo "icon $icon not in $SPRITE" >&2; exit 1; }
  cat > "$TMP/$icon.svg" <<SVG
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 84 84">
  <rect width="84" height="84" rx="20" fill="#fcd34d"/>
  <g transform="translate(18 18) scale(2)" fill="none" stroke="#1a1a2e" stroke-width="2"
     stroke-linecap="round" stroke-linejoin="round">$glyph</g>
</svg>
SVG
done
docker run --rm -v "$TMP":/src:ro -v "$PWD/$OUT":/out alpine sh -c "
  apk add --no-cache -q rsvg-convert >/dev/null &&
  for f in /src/*.svg; do rsvg-convert -w 192 -h 192 \"\$f\" -o \"/out/\$(basename \"\$f\" .svg).png\"; done &&
  chown -R $(id -u):$(id -g) /out"
ls "$OUT"
