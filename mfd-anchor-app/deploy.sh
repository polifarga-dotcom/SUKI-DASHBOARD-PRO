#!/bin/sh
# Liefert die Zeus-Anker-App auf den Pi aus und setzt dabei MFD_API_KEY aus ../.env ein.
# Der Key steht nie im Repo (öffentlich!), nur in .env und auf dem Pi.
set -e
cd "$(dirname "$0")"
KEY="${MFD_API_KEY:-$(sed -n 's/^MFD_API_KEY=//p' ../.env)}"
case "$KEY" in mfd-*) ;; *) echo "MFD_API_KEY fehlt in .env" >&2; exit 1 ;; esac
sed "s/__MFD_API_KEY__/$KEY/" index.html | ssh admin@192.168.0.100 'cat > /home/admin/mfd-anchor-app/index.html'
scp -q icon.png admin@192.168.0.100:/home/admin/mfd-anchor-app/icon.png
echo "MFD Anchor App ausgeliefert"
