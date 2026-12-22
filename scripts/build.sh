#!/bin/zsh
# Build portable QingYu TTS packages for macOS (arm64) and Windows (x64).
set -e
cd "$(dirname "$0")/.."

if ! command -v node >/dev/null 2>&1; then
  for d in "$HOME/.workbuddy/binaries/node/versions/current/bin" "$HOME"/.workbuddy/binaries/node/versions/*/bin; do
    if [ -x "$d/node" ]; then
      export PATH="$d:$PATH"
      break
    fi
  done
fi

export ELECTRON_MIRROR="${ELECTRON_MIRROR:-https://npmmirror.com/mirrors/electron/}"
APP_NAME="轻语 TTS"
VERSION="$(node -p "require('./package.json').version")"
IGNORE='^/(scripts|dist|packaging|\.vscode)(/|$)|^/(dev\.bat|dev-debug\.bat|build-win\.bat|open-data-dir\.bat|README-Windows\.md)$'

echo "==> Building macOS (arm64) app"
npx electron-packager . "$APP_NAME" --platform=darwin --arch=arm64 --out=dist --overwrite \
  --icon=assets/icon.icns --app-bundle-id=com.qingyu.tts --app-version="$VERSION" \
  --app-category-type=public.app-category.utilities \
  --extend-info=packaging/extend-info.plist --ignore="$IGNORE" --prune=true

MAC_APP="dist/$APP_NAME-darwin-arm64/$APP_NAME.app"
cp assets/icon.icns "$MAC_APP/Contents/Resources/electron.icns"
codesign --force --deep --sign - --identifier com.qingyu.tts "$MAC_APP"
codesign --verify --deep --strict "$MAC_APP"

echo "==> Building Windows (x64) portable folder"
npx electron-packager . "$APP_NAME" --platform=win32 --arch=x64 --out=dist --overwrite \
  --icon=assets/icon.ico --app-version="$VERSION" \
  --win32metadata.CompanyName="QingYu" \
  --win32metadata.FileDescription="轻语 TTS 桌面语音工具" \
  --win32metadata.ProductName="$APP_NAME" \
  --win32metadata.InternalName="QingYuTTS" \
  --ignore="$IGNORE" --prune=true

echo "==> Zipping Windows build"
(cd dist && rm -f "QingYuTTS-win32-x64-v$VERSION.zip" && zip -qr "QingYuTTS-win32-x64-v$VERSION.zip" "$APP_NAME-win32-x64")

echo "Done:"
echo "  macOS:   $MAC_APP"
echo "  Windows: dist/QingYuTTS-win32-x64-v$VERSION.zip"
