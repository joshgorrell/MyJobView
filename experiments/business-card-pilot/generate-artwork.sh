#!/usr/bin/env bash
set -euo pipefail
input=${1:?Supply a directory containing the approved avatar.jpg and logo.png}
output=${2:?Supply the output directory}
banner=${3:?Supply the existing Electronic Life WebP banner}
mkdir -p "$output"
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT

convert "$input/avatar.jpg" -auto-orient -resize '320x320^' -gravity center -extent 320x320 -strip -quality 88 "$output/contact.jpg"
convert "$output/contact.jpg" \( -size 320x320 xc:none -fill white -draw 'circle 160,160 160,2' \) \
  -alpha off -compose CopyOpacity -composite "$scratch/avatar.png"
convert "$input/logo.png" -resize '390x100' "$scratch/logo.png"

convert "$banner" -resize '1200x630^' -gravity center -extent 1200x630 \
  -fill '#101a28' -colorize 73% "$scratch/background.jpg"
convert "$scratch/background.jpg" -gravity northwest -fill '#f6f8fb' -draw 'roundrectangle 64,67 585,244 26,26' \
  "$scratch/logo.png" -gravity northwest -geometry +112+107 -composite \
  "$scratch/avatar.png" -geometry +790+155 -composite \
  -fill white -font DejaVu-Sans-Bold -pointsize 64 -annotate +78+303 'Josh Gorrell' \
  -fill '#b9d9f2' -font DejaVu-Sans -pointsize 38 -annotate +80+390 'President' \
  -strip -quality 90 "$output/business-card.jpg"


convert "$banner" -resize '1200x630^' -gravity center -extent 1200x630 \
  -fill '#f6f8fb' -colorize 88% "$scratch/light-background.jpg"
convert "$scratch/light-background.jpg" -gravity northwest -fill white -draw 'roundrectangle 64,67 585,244 26,26' \
  "$scratch/logo.png" -gravity northwest -geometry +112+107 -composite \
  "$scratch/avatar.png" -geometry +790+155 -composite \
  -fill '#142337' -font DejaVu-Sans-Bold -pointsize 64 -annotate +78+303 'Josh Gorrell' \
  -fill '#355473' -font DejaVu-Sans -pointsize 38 -annotate +80+390 'President' \
  -strip -quality 90 "$output/business-card-light.jpg"
