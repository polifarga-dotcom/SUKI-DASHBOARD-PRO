#!/bin/sh
# Liefert die Zeus-Anker-App auf den Pi aus (Node-RED /mfd-anchor/). Sie spricht nur noch mit Node-RED,
# den Bootsschlüssel für Supabase hält der Flow, nicht die Seite.
set -e
cd "$(dirname "$0")"
scp -q index.html icon.png admin@192.168.0.100:/home/admin/mfd-anchor-app/
echo "MFD Anchor App ausgeliefert"
