#!/bin/sh
# Démarrage en production. Un disque persistant fraîchement monté appartient souvent à root :
# on donne le dossier de données à l'utilisateur « node », puis l'app tourne sans les droits root.
set -e
DATA="${DATA_DIR:-/data}"
if [ "$(id -u)" = "0" ]; then
  mkdir -p "$DATA"
  chown -R node:node "$DATA" 2>/dev/null || true
  exec setpriv --reuid=node --regid=node --init-groups "$@"
fi
exec "$@"
