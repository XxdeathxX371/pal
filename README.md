# PalForge

> Advanced Palworld Save Editor, World GPS, Breeding Calculator & Companion Suite  
> **Created & Customized by:** Vladimier Bansiloy

---

## Overview

**PalForge** is a feature-rich, high-performance browser and desktop application designed for Palworld v1.1+. It enables players to edit local save files (`Level.sav`, `Players/*.sav`, `GlobalPalStorage.sav`), manage Pals with multi-select awaken/bond quick toggles and custom traits, calculate breeding pairs, configure player loadouts, and package everything into a native Windows `.exe` application.

---

## Key Features

- **Advanced Palbox & Storage Management**: Multi-select Pals with quick toggles for Max Awaken, Max Bond, preset passive traits, and active skills. Quick-filter search bar to filter Pals instantly by name, element, or passive skill.
- **Player & Loadout Customization**: Edit player stats, unlock all or lock all technologies and missions, manage inventory items with experimental stack validation, and equip weapons, armor, accessories, and gliders.
- **Breeding Calculator**: Prioritize owned breeding pairs, search and filter passives, and view optimal breeding paths.
- **Global Pal Storage (GPS) & World Sync**: Seamlessly inspect and manage cross-world Pal storage and checkpoints.
- **Desktop & Windows `.exe` Support**: Complete Electron wrapper and PyInstaller specification (`palforge-bridge.exe`) for native Windows NSIS installer and portable `.exe` builds via GitHub Actions.

---

## Tech Stack

- **Frontend**: React 19, TypeScript, Tailwind CSS, Lucide Icons
- **Backend**: Node.js, Express, Vite
- **Save Engine**: Python bridge utilizing `palworld-save-tools` and Oodle decompression (`pyooz`)

---

## License

PalForge's own source code is licensed under the [GNU General Public License v3.0](LICENSE). Game data and derived assets belong to Pocketpair, Inc. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
