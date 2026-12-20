#!/bin/bash
# Packages app/ into the two install zips (rules: KaiOS 3/4 = manifest.webmanifest at the zip root, no folder;
# KaiOS 2.5 = OmniSD zip holding application.zip + metadata.json, with manifest.webapp).
set -e
WAC=${WAC:-$(cd "$(dirname "$0")/.." && pwd)}; V=$(grep -o '"version": "[^"]*"' $WAC/app/manifest.webmanifest | cut -d'"' -f4)
D=$WAC/dist; rm -rf $D; mkdir -p $D/s34 $D/s25 $D/omni
cp -r $WAC/app/. $D/s34/; rm -f $D/s34/app.base.js $D/s34/extras.src.js $D/s34/*.2.5
(cd $D/s34 && zip -qr -X ../WA-Core-$V-KaiOS3-4.zip .)
cp -r $D/s34/. $D/s25/; rm $D/s25/manifest.webmanifest $D/s25/manifest.en-US.webmanifest
sed "s/\"version\": \"[^\"]*\"/\"version\": \"$V\"/" $WAC/app/manifest.webapp.2.5 > $D/s25/manifest.webapp
(cd $D/s25 && zip -qr -X ../omni/application.zip .); cp $WAC/app/metadata.json.2.5 $D/omni/metadata.json; cp $WAC/app/README.txt $D/omni/
(cd $D/omni && zip -qr -X ../WA-Core-$V-KaiOS2.5-OmniSD.zip .)
ls -l $D/*.zip
