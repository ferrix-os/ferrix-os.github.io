#!/bin/sh
# Assemble the website into _site/ (or $1): the pages in docs/website/, plus the
# images, which live once in docs/brand/ because the README uses them too.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
brand="$here/../brand"
out=${1:-"$here/../../_site"}
rm -rf "$out"
mkdir -p "$out/assets"
cp "$here"/*.html "$here"/*.css "$here"/status.js "$here"/lightbox.js "$here"/robots.txt "$here"/sitemap.xml "$here"/site.webmanifest "$out/"
cp "$brand"/logo-mark.svg "$brand"/logo-full.svg "$brand"/favicon.svg "$brand"/favicon-32.png "$brand"/apple-touch-icon.png \
   "$brand"/icon-512.png "$brand"/social-preview.png "$out/assets/"
cp "$brand"/screenshots/*.png "$out/assets/"
# A browser keeps a file for ten minutes: a new page with an old stylesheet looks
# broken. So each page asks for its styles and scripts by their content's checksum.
for f in style.css status.css status.js lightbox.js; do
  sum=$(cksum < "$out/$f" | cut -d' ' -f1)
  for page in "$out"/*.html; do
    sed "s#\\(href\\|src\\)=\"\\(/\\{0,1\\}\\)$f\"#\\1=\"\\2$f?v=$sum\"#g" "$page" > "$page.new"
    mv "$page.new" "$page"
  done
done
touch "$out/.nojekyll"
echo "website: built $out"
