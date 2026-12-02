#!/bin/bash

set -euo pipefail

umask 077

BASE=/var/lib/ar-pdf-security
UNIT=ar-pdf-security-worker.service

fail()
{
    echo "$1" >&2
    exit 2
}

[[ $EUID -eq 0 ]] ||
    fail "Trusted orchestration privileges required"

[[ $# -ge 2 ]] ||
    fail "Job directory and worker command required"

JOB=$1
shift

[[ "$JOB" =~ ^/var/lib/ar-pdf-security/jobs/[A-Za-z0-9_-]+[.][A-Za-z0-9_-]+$ ]] ||
    fail "Invalid job directory"

[[ "$(realpath -e -- "$JOB")" == "$JOB" ]] ||
    fail "Noncanonical job directory"

verify_directory()
{
    local path=$1
    local expected=$2

    [[ -d "$path" && ! -L "$path" ]] ||
        fail "Invalid directory"

    [[ "$(stat -c '%U:%G:%a' "$path")" == "$expected" ]] ||
        fail "Invalid directory permissions"
}

verify_directory "$BASE" root:root:700
verify_directory "$BASE/jobs" root:root:700
verify_directory "$JOB" root:root:700
verify_directory "$JOB/input" root:root:755
verify_directory "$JOB/code" root:root:755

verify_directory \
    "$JOB/output" \
    ar-pdf-security:ar-pdf-security:700

for directory in "$JOB/input" "$JOB/code"
do
    while IFS= read -r -d '' entry
    do
        [[ -f "$entry" && ! -L "$entry" ]] ||
            fail "Unexpected protected directory entry"

        [[ "$(stat -c '%U:%G:%a:%h' "$entry")" == \
            "root:root:444:1" ]] ||
            fail "Invalid protected file permissions"

    done < <(
        find "$directory" \
            -mindepth 1 \
            -maxdepth 1 \
            -print0
    )
done

case "$1" in
    /usr/bin/python3|\
    /usr/bin/qpdf|\
    /usr/bin/pdfinfo|\
    /usr/bin/pdftoppm|\
    /usr/bin/pdftotext|\
    /usr/bin/pdffonts)
        ;;
    *)
        fail "Unsupported worker executable"
        ;;
esac

[[ -f "$BASE/worker.lock" &&
   ! -L "$BASE/worker.lock" ]] ||
    fail "Invalid worker lock"

[[ "$(stat -c '%U:%G:%a:%h' "$BASE/worker.lock")" == "root:root:600:1" ]] ||
    fail "Invalid worker lock permissions"

exec 9<>"$BASE/worker.lock"

[[ "$(stat -Lc '%d:%i' /proc/self/fd/9)" == "$(stat -c '%d:%i' "$BASE/worker.lock")" ]] ||
    fail "Worker lock identity mismatch"

if ! flock -n 9
then
    echo "PDF security worker busy" >&2
    exit 75
fi

STATE=$(systemctl show \
    "$UNIT" \
    --property=ActiveState \
    --value)

case "$STATE" in
    inactive|failed)
        ;;
    *)
        echo "Previous security worker still present" >&2
        exit 75
        ;;
esac

systemd-run \
    --unit="$UNIT" \
    --wait \
    --pipe \
    --collect \
    --quiet \
    --property=User=ar-pdf-security \
    --property=Group=ar-pdf-security \
    --property=NoNewPrivileges=yes \
    --property=CapabilityBoundingSet= \
    --property=AmbientCapabilities= \
    --property=PrivateNetwork=yes \
    --property='RestrictAddressFamilies=~AF_UNIX AF_INET AF_INET6 AF_NETLINK AF_PACKET' \
    --property=PrivateDevices=yes \
    --property=PrivateTmp=yes \
    --property=ProtectSystem=strict \
    --property=ProtectHome=yes \
    --property=ProtectKernelTunables=yes \
    --property=ProtectKernelModules=yes \
    --property=ProtectKernelLogs=yes \
    --property=ProtectControlGroups=yes \
    --property=ProtectClock=yes \
    --property=ProtectHostname=yes \
    --property=ProtectProc=invisible \
    --property=RestrictNamespaces=yes \
    --property=RestrictSUIDSGID=yes \
    --property=RestrictRealtime=yes \
    --property=LockPersonality=yes \
    --property=SystemCallArchitectures=native \
    --property=SystemCallFilter=@system-service \
    --property='SystemCallFilter=~socket socketpair' \
    --property=SystemCallErrorNumber=EPERM \
    --property=TemporaryFileSystem=/run:ro \
    --property=TemporaryFileSystem=/var:ro \
    --property=TemporaryFileSystem=/srv:ro \
    --property=TemporaryFileSystem=/opt:ro \
    --property=TemporaryFileSystem=/mnt:ro \
    --property=TemporaryFileSystem=/media:ro \
    --property='InaccessiblePaths=-/etc/ssh -/etc/ssl/private -/etc/mysql -/etc/nginx -/etc/php -/etc/systemd/system -/etc/letsencrypt -/etc/cron.d -/etc/cron.daily' \
    --property="BindReadOnlyPaths=$JOB/input:/input" \
    --property="BindReadOnlyPaths=$JOB/code:/code" \
    --property="BindPaths=$JOB/output:/work" \
    --property=ReadWritePaths=/work \
    --property=WorkingDirectory=/work \
    --property=MemoryMax=96M \
    --property=MemorySwapMax=0 \
    --property=CPUQuota=50% \
    --property=TasksMax=8 \
    --property=RuntimeMaxSec=30 \
    --property=TimeoutStopSec=3 \
    --property=KillMode=control-group \
    --property=SendSIGKILL=yes \
    --property=LimitCORE=0 \
    --property=LimitFSIZE=64M \
    --property=UMask=0077 \
    /usr/bin/env -i \
        PATH=/usr/bin:/bin \
        HOME=/nonexistent \
        LANG=C.UTF-8 \
        PYTHONDONTWRITEBYTECODE=1 \
        "$@" \
    </dev/null 9>&-
