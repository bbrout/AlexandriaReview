#!/usr/bin/env bash
set -euo pipefail

UNIT="alexandria-api.service"

echo "Restarting $UNIT..."
sudo systemctl restart "$UNIT"

echo
sudo systemctl --no-pager --full status "$UNIT" | sed -n '1,20p'

echo
echo "Logs since restart:"
sudo journalctl -u "$UNIT" --since "1 minute ago" -n 200 --no-pager

echo
echo "Active? $(systemctl is-active "$UNIT")"
