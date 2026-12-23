#!/bin/sh
set -eu
umask 077
cd "$(dirname "$0")"
exec npm run desktop
