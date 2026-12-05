#!/bin/bash
# Xcode Cloud, after cloning: build the page into the app (the bundled page is not in git). Needs only the Python
# that comes with Xcode (tools/bundle.py uses the standard library).
set -euo pipefail
"$CI_PRIMARY_REPOSITORY_PATH/iOS/prepare_web.sh"
