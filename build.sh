#!/bin/bash
# Builds "BVForge Tracker.app" and a DMG. Run on macOS 13 or newer with Xcode command line tools.
set -euo pipefail
APP="build/dmg/BVForge Tracker.app"
rm -rf build; mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources" build/icon.iconset
for arch in arm64 x86_64; do swiftc -O -parse-as-library -target $arch-apple-macos13.0 Sources/*.swift -o build/t-$arch; done
lipo -create build/t-arm64 build/t-x86_64 -output "$APP/Contents/MacOS/BVForgeTracker"
sips -s format png Resources/logo.webp --out build/logo.png >/dev/null
for s in 16 32 128 256 512; do
  sips -z $s $s build/logo.png --out build/icon.iconset/icon_${s}x${s}.png >/dev/null
  sips -z $((s*2)) $((s*2)) build/logo.png --out build/icon.iconset/icon_${s}x${s}@2x.png >/dev/null
done
iconutil -c icns build/icon.iconset -o "$APP/Contents/Resources/icon.icns"
cat > "$APP/Contents/Info.plist" <<P
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>BVForgeTracker</string>
<key>CFBundleIdentifier</key><string>com.bvforge.tracker</string>
<key>CFBundleName</key><string>BVForge Tracker</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>1.0.0</string>
<key>CFBundleIconFile</key><string>icon</string>
<key>LSMinimumSystemVersion</key><string>13.0</string>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
P
codesign --force --deep -s - "$APP"
ln -s /Applications build/dmg/Applications
hdiutil create -volname "BVForge Tracker" -srcfolder build/dmg -ov -format UDZO build/BVForge-Tracker.dmg
