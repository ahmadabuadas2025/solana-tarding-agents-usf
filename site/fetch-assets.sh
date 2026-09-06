#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Fetch and process the hero video for the landing page.
#
# The video and the frames are not committed to git: they are several megabytes
# of binary that would bloat every clone. This script downloads the rendered
# hero and runs the exact encodes the scroll-scrub needs.
#
# The page works without them. Run this to make it cinematic.
#
# Needs: curl and ffmpeg.
#   macOS    brew install ffmpeg
#   Windows  winget install ffmpeg
#   Linux    apt install ffmpeg
# ---------------------------------------------------------------------------
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ASSETS="$HERE/assets"
RAW="$HERE/../review"

HERO_URL="${HERO_URL:-https://d8j0ntlcm91z4.cloudfront.net/user_3CfvnAcVs2AIqslfHvscsCLJsz0/hf_20260906_151842_66aad106-e3ef-455c-9b7d-721805ce9ca7.mp4}"

command -v ffmpeg >/dev/null 2>&1 || { echo "ffmpeg is not installed. See the header of this script."; exit 1; }
command -v curl   >/dev/null 2>&1 || { echo "curl is not installed."; exit 1; }

mkdir -p "$ASSETS" "$RAW"

echo "Downloading the hero video…"
curl -fsSL -o "$RAW/hero-raw.mp4" "$HERO_URL"

echo "Encoding for scroll scrubbing…"
# -g 8 puts a keyframe every 8 frames, so every scroll position seeks cleanly.
# Without it the scrub stutters, because the browser can only seek to keyframes.
ffmpeg -y -loglevel error -i "$RAW/hero-raw.mp4" \
  -c:v libx264 -crf 20 -preset slow -g 8 -keyint_min 8 \
  -pix_fmt yuv420p -movflags +faststart -an \
  "$ASSETS/hero-scrub.mp4"

echo "Extracting the poster and the ending frame…"
ffmpeg -y -loglevel error -i "$ASSETS/hero-scrub.mp4" -frames:v 1 -q:v 2 "$ASSETS/hero-poster.jpg"
ffmpeg -y -loglevel error -sseof -0.1 -i "$ASSETS/hero-scrub.mp4" -update 1 -frames:v 1 -q:v 2 "$ASSETS/hero-ending.jpg"

SIZE=$(du -h "$ASSETS/hero-scrub.mp4" | cut -f1)
echo
echo "Done. hero-scrub.mp4 is $SIZE"
echo "If it is much above 8MB, raise -crf toward 24 and run this again."
echo "Open the site with a local server, not by double-clicking index.html:"
echo "  npx http-server site -p 4173"
