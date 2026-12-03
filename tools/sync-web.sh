#!/bin/sh
# Copia a interface do site para dentro do app (como o Spark: o app leva a própria interface).
# Uso: sh tools/sync-web.sh velox /caminho/do/webplayer
#      sh tools/sync-web.sh pulso /caminho/do/velox-pulso
set -e
FLAVOR="${1:?informe velox ou pulso}"; SRC="${2:?informe a pasta do site}"
DST="$(dirname "$0")/../app/src/$FLAVOR/assets/web"
rm -rf "$DST"; mkdir -p "$DST"
cp "$SRC/index.html" "$DST/"
for f in "$SRC"/*.svg; do [ -f "$f" ] && cp "$f" "$DST/"; done
mkdir -p "$DST/assets"
for d in css js pulso vendor; do [ -d "$SRC/assets/$d" ] && cp -r "$SRC/assets/$d" "$DST/assets/"; done
echo "interface ($FLAVOR) copiada para $DST"
