#!/usr/bin/env bash
set -euo pipefail

# ---------- CONFIG ----------
FTP_HOST="s2934.can1.stableserver.net"
FTP_USER="alexandr"
REMOTE_DIR="/public_html"
LOCAL_DIR="dist"  # vite output

# ---------- PRECHECKS ----------
command -v lftp >/dev/null || { echo "lftp not found. Install it (apt-get install lftp)"; exit 1; }
[[ -d "$LOCAL_DIR" ]] || { echo "No $LOCAL_DIR directory. Run: npm run build"; exit 1; }

# Ask for FTP_PASS if not set in the environment
if [[ -z "${FTP_PASS:-}" ]]; then
  read -r -s -p "FTP password for ${FTP_USER}@${FTP_HOST}: " FTP_PASS
  echo
  export FTP_PASS
fi

echo "Deploying $LOCAL_DIR -> $FTP_HOST:$REMOTE_DIR"

# ---------- DEPLOY ----------
lftp -u "$FTP_USER","$FTP_PASS" "$FTP_HOST" <<EOF
set ftp:passive-mode on
set ftp:ssl-allow yes
set ftp:ssl-force yes
set ftp:ssl-protect-data yes
set ftp:ssl-protect-list yes
set ssl:verify-certificate yes
set ssl:check-hostname yes
set net:max-retries 2
set net:timeout 30
set xfer:clobber on
set cmd:fail-exit true

lcd $LOCAL_DIR
cd $REMOTE_DIR

# Reverse mirror: retain existing remote files
# Upload versioned assets before activating the frontend.
mirror -R --verbose --parallel=2 assets assets

# Upload the entry point last.
put index.html -o index.html.ar-new
mv index.html.ar-new index.html

bye
EOF

echo "Done."
