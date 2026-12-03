#!/bin/sh
# Copia a interface do Velox (pasta do site) para dentro do app: app/src/velox/assets/web
# Uso: sh tools/sync-web.sh /caminho/do/webplayer
set -e
SRC="${1:?informe a pasta do webplayer}"
DST="$(dirname "$0")/../app/src/velox/assets/web"
rm -rf "$DST"; mkdir -p "$DST/assets"
cp "$SRC/index.html" "$SRC/favicon.svg" "$DST/"
cp -r "$SRC/assets/css" "$SRC/assets/js" "$DST/assets/"
[ -d "$SRC/assets/vendor" ] && cp -r "$SRC/assets/vendor" "$DST/assets/" || true
echo "interface copiada para $DST"
