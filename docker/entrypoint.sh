#!/bin/sh
# Guardia NTP (spec §10): il Pi non ha RTC. BUILD_TIME è la data di build dell'immagine:
# finché l'orologio è precedente, l'app non salva dati.
set -e
if [ -z "${BUILD_TIME:-}" ] && [ -f /app/BUILD_TIME ]; then
  BUILD_TIME="$(cat /app/BUILD_TIME)"
  export BUILD_TIME
fi
exec "$@"
