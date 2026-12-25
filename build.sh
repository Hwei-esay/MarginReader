#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
source dev-env.sh
mode=release
cargo_opts=(--release)
swift=(-O)
name=页边
case "${1:-}" in
 --test) swift=(-Onone -DSELF_TEST); name=MarginTest ;;
 '') ;;
 *) echo '用法：./build.sh [--test]' >&2; exit 1 ;;
esac
mkdir -p dist
stage=$(mktemp -d "${TMPDIR:-/private/tmp}/margin.XXXXXXXX")
pkg="$stage/$name.app"
out="$pkg/Contents"
mkdir -p "$out"/{Frameworks,MacOS,Resources/web}
cp -X native/*.swift "$stage/"
swiftc -swift-version 5 "${swift[@]}" -target arm64-apple-macosx14.0 \
 -emit-library -module-cache-path /private/tmp/margin-swift \
 -module-name MarginNative -Xlinker -install_name -Xlinker @executable_path/../Frameworks/libMarginNative.dylib \
 "$stage"/*.swift -o "$out/Frameworks/libMarginNative.dylib"
cargo rustc --locked "${cargo_opts[@]}" -j 5 -- -L "native=$out/Frameworks"
cp -X "${CARGO_TARGET_DIR:-target}/$mode/margin-reader" "$out/MacOS/Margin"
strip -x "$out/MacOS/Margin"
cp -X native/Info.plist "$out/"
if [[ "$name" == MarginTest ]]; then
 plutil -replace CFBundleIdentifier -string local.margin.reader.test "$out/Info.plist"
 plutil -replace CFBundleName -string MarginTest "$out/Info.plist"
 plutil -replace CFBundleDisplayName -string MarginTest "$out/Info.plist"
fi
if [[ -e native/AppIcon.icns ]]; then cp -X native/AppIcon.icns "$out/Resources/"; fi
cp -RX web/. "$out/Resources/web/"
codesign --force --sign - --timestamp=none "$out/Frameworks/libMarginNative.dylib"
codesign --force --sign - --timestamp=none "$pkg"
codesign --verify --deep --strict "$pkg"
dest="dist/$name.app"
if [[ -e "$dest" ]]; then
 old=$(plutil -extract CFBundleIdentifier raw "$dest/Contents/Info.plist")
 new=$(plutil -extract CFBundleIdentifier raw "$out/Info.plist")
 [[ "$old" == "$new" ]] || { echo '拒绝替换其他应用'; exit 1; }
 mv "$dest" "$stage/Previous.app"
fi
mv "$pkg" "$dest"
echo "$PWD/$dest"
