# One-command local Windows build script for PalForge (.exe installer + portable .exe)
# Requirements on Windows: Node.js 22+, Python 3.11+, internet access for pip/npm
$ErrorActionPreference = "Stop"

Write-Host "==> Installing Windows Python packaging deps (pyinstaller + pyooz)..." -ForegroundColor Cyan
python -m pip install --upgrade pip
python -m pip install pyinstaller pyooz
python -c "import ooz; print('pyooz OK:', ooz.__file__)"

Write-Host "==> Installing Node dependencies..." -ForegroundColor Cyan
npm install --legacy-peer-deps

Write-Host "==> Generating PalForge desktop icons..." -ForegroundColor Cyan
python scripts/generate_icons.py

Write-Host "==> Building web frontend & bundled server..." -ForegroundColor Cyan
npm run build:all

Write-Host "==> Building palforge-bridge.exe sidecar..." -ForegroundColor Cyan
pyinstaller --noconfirm --clean --distpath dist-bridge --workpath build/pyinstaller python/palforge-bridge.spec

Write-Host "==> Smoke-testing palforge-bridge.exe..." -ForegroundColor Cyan
.\dist-bridge\palforge-bridge.exe check

Write-Host "==> Packaging Electron Windows installer & portable .exe..." -ForegroundColor Cyan
$env:CSC_IDENTITY_AUTO_DISCOVERY = "false"
$env:CI = "false"
npm install --no-save --legacy-peer-deps electron electron-builder
npx electron-builder --win --x64

Write-Host "==> Done! Check the .\release\ folder for your .exe files." -ForegroundColor Green
