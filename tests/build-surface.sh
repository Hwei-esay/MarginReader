#!/bin/bash
# Rebuild the bridge + web assets without relinking an unchanged GPUI shell.
set -euo pipefail
cd "$(dirname "$0")/.."
stage=$(mktemp -d /private/tmp/MarginQA.XXXXXXXX)
out="$stage/MarginTest.app/Contents"
cp -RX dist/MarginTest.app "$stage/"
cp -X web/*.js web/*.css web/index.html "$out/Resources/web/"
cp -RX web/vendor/markdown-it web/vendor/katex web/vendor/pdfjs "$out/Resources/web/vendor/"
cp -X native/*.swift "$stage/"
swiftc -swift-version 5 -DSELF_TEST -target arm64-apple-macosx14.0 -emit-library -module-cache-path /private/tmp/margin-swift -module-name MarginNative -Xlinker -install_name -Xlinker @executable_path/../Frameworks/libMarginNative.dylib "$stage"/*.swift -o "$out/Frameworks/libMarginNative.dylib"
codesign --force --sign - --timestamp=none "$out/Frameworks/libMarginNative.dylib"
codesign --force --sign - --timestamp=none "$stage/MarginTest.app"
echo "$stage"
