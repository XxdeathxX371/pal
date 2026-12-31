# PalForge — Local Installation Guide

## Prerequisites
- **Node.js 20+** (includes `npm`): https://nodejs.org/
- **Python 3.10+**: https://www.python.org/downloads/
  - On **Windows**, check **"Add Python to PATH"** during installation.

## Step-by-Step Setup

1. **Extract the zip** into any folder (e.g., `C:\Tools\PalForge` or `~/PalForge`).
2. **Open a terminal** inside that extracted folder.
3. **Install Node.js dependencies:**
   ```bash
   npm install
   ```
4. **Install Oodle support for `PlM` saves (Windows / macOS only):**
   - Linux x86_64 already includes `ooz.abi3.so`.
   - On Windows or macOS, run:
     ```bash
     pip install pyooz
     ```
     (If `pip` is not found on Windows, run `py -3 -m pip install pyooz`.)
   - `PlZ` (zlib) saves work without extra packages.
5. **Build the app:**
   ```bash
   npm run build
   ```
6. **Start the local server:**
   ```bash
   npm start
   ```
   (For development mode, you can also run `npm run dev`.)
7. **Open in your browser:**
   ```
   http://localhost:3000
   ```

## Optional Verification Commands
- Check TypeScript types: `npm run lint`
- Run automated tests: `npm test`
- Check Python bridge health after starting the server: `http://localhost:3000/api/save/health`

## Save Safety Reminder
- Always **close Palworld** and pause **Steam Cloud** before overwriting a live save folder.
- Test edits on a **copy** of your world folder first.
