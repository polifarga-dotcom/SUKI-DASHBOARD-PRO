#!/bin/sh
# Alte Adresse Node-RED /mfd-anchor/: nur noch Weiterleitung auf :8090/mfd/anchor.html (Anker-App liegt jetzt in radar-station/public/mfd, Deploy mit radar-station/deploy.sh).
set -e
cd "$(dirname "$0")"
scp -q index.html icon.png admin@192.168.0.100:/home/admin/mfd-anchor-app/
echo "MFD Anchor App ausgeliefert"
