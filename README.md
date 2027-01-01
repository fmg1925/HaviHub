<p align="center">
  <img src="build/icon.png" alt="" width="112">
</p>

<h1 align="center">Havi Hub</h1>

<p align="center">
  My launcher for Minecraft Java Edition. Free, with no ads and open source, for Windows and Linux.<br>
  <a href="https://havihub.github.io">Website</a> · <a href="#download">Download</a> · <a href="LEEME.md">User guide (Spanish)</a> · <a href="README.es.md">Leer en español</a>
</p>

I make it in my spare time, on top of [Prism Launcher](https://prismlauncher.org), which is its game engine. It is available in English, Spanish and Brazilian Portuguese, and it has two layouts with the same features:

| CurseForge style | Modrinth style |
|:---:|:---:|
| ![The Havi Hub home page, CurseForge style](docs/screenshots/curseforge/en/home.webp) | ![The Havi Hub home page, Modrinth style](docs/screenshots/modrinth/en/home.webp) |

## Features

### Mods and modpacks from both sites

Havi Hub searches CurseForge and Modrinth at once and shows everything in a single list: mods, modpacks, resource packs, shaders, data packs and worlds. When you install something, it also adds what it needs to work, and later it tells you when there is a new version.

| Discover | Browse |
|:---:|:---:|
| ![Discover](docs/screenshots/curseforge/en/discover.webp) | ![Browse](docs/screenshots/curseforge/en/browse.webp) |

### If you don't know what to play

Answer three questions: what you like to do, what your PC is like and who you are playing with. Havi Hub then recommends modpacks that match your answers. Before installing one, you can see which mods it includes.

<p align="center">
  <img src="docs/screenshots/curseforge/en/quiz.webp" alt="What should I play?" width="720">
</p>

### A profile for each way of playing

Each profile has its own Minecraft version, mods, worlds and settings, so what you change in one does not affect the others. Havi Hub installs the version of Java each one needs. You can sort them into groups.

| Creating a profile | Content |
|:---:|:---:|
| ![Creating a profile](docs/screenshots/curseforge/en/new-instance.webp) | ![A profile's content](docs/screenshots/curseforge/en/profile.webp) |

### Bring your profiles and share them

You can bring your profiles from CurseForge, Modrinth, Prism Launcher, ATLauncher, FTB App and Technic, with their worlds and mods. You can also export them for another launcher, save only what a server needs, or send them to another PC on your network with a 6-digit code.

<p align="center">
  <img src="docs/screenshots/curseforge/en/import.webp" alt="Importing profiles" width="720">
</p>

### When something goes wrong

- **History.** The profile is saved as it was before each game and each update. If something stops working, you go back.
- **Restore points.** When you close the game, a point of each world you played is saved, so you can put it back as it was.
- **Errors explained.** If the game crashes, you see the cause and, when possible, a one-click fix.
- **Finding the mod that fails.** Havi Hub tests the profile in parts until it finds the mod that crashes the game.
- **Performance.** Measure the FPS of a profile and compare them with another one.

### Servers, friends and skins

The browser brings together the best-known servers and Modrinth's list, with their ping. If a server uses mods, Havi Hub can build the profile from its address. You can also invite your friends through Discord to the server you are playing on or to your world open to LAN.

| Servers | Skins |
|:---:|:---:|
| ![Servers](docs/screenshots/curseforge/en/servers.webp) | ![Skins](docs/screenshots/curseforge/en/skins.webp) |

### Screenshots, icons and colors

The gallery gathers the screenshots from all your profiles, sorted by day, and the videos you export with mods such as Flashback or Replay Mod. Each profile can have an icon made with blocks, items and creatures from the game, or your own picture. The colors can be changed too, with light, dark and OLED options.

| Screenshots | Icons | Themes |
|:---:|:---:|:---:|
| ![Screenshots](docs/screenshots/curseforge/en/gallery.webp) | ![Icon editor](docs/screenshots/curseforge/en/icons.webp) | ![Themes](docs/screenshots/curseforge/en/themes.webp) |

### Security and privacy

The game runs isolated: mods only see their profile's folder and what you allow, not your saved accounts or your browsers. A mod can still use the Minecraft session you are playing with. Before you play, the mods are checked in case any of them was altered. Havi Hub has no ads and no telemetry, and your data stays on your computer. The services it connects to are listed in the [privacy policy](https://havihub.github.io/privacy/).

### Seasonal themes

They turn on by themselves on their dates, in both layouts.

| | CurseForge style | Modrinth style |
|---|---|---|
| **Halloween**<br>October 25 to November 1 | ![Halloween, CurseForge style](docs/screenshots/curseforge/en/season-halloween.webp) | ![Halloween, Modrinth style](docs/screenshots/modrinth/en/season-halloween.webp) |
| **Christmas**<br>December 1 to 26 | ![Christmas, CurseForge style](docs/screenshots/curseforge/en/season-christmas.webp) | ![Christmas, Modrinth style](docs/screenshots/modrinth/en/season-christmas.webp) |
| **New Year**<br>December 27 to January 2 | ![New Year, CurseForge style](docs/screenshots/curseforge/en/season-newyear.webp) | ![New Year, Modrinth style](docs/screenshots/modrinth/en/season-newyear.webp) |

## More screenshots

<details>
<summary><strong>The same pages in the Modrinth style</strong></summary>
<br>

| Discover | Browse |
|:---:|:---:|
| ![Discover](docs/screenshots/modrinth/en/discover.webp) | ![Browse](docs/screenshots/modrinth/en/browse.webp) |

| What should I play? | Importing |
|:---:|:---:|
| ![What should I play?](docs/screenshots/modrinth/en/quiz.webp) | ![Importing profiles](docs/screenshots/modrinth/en/import.webp) |

| Creating a profile | Content |
|:---:|:---:|
| ![Creating a profile](docs/screenshots/modrinth/en/new-instance.webp) | ![A profile's content](docs/screenshots/modrinth/en/profile.webp) |

| Servers | Skins |
|:---:|:---:|
| ![Servers](docs/screenshots/modrinth/en/servers.webp) | ![Skins](docs/screenshots/modrinth/en/skins.webp) |

| Screenshots | Icons | Themes |
|:---:|:---:|:---:|
| ![Screenshots](docs/screenshots/modrinth/en/gallery.webp) | ![Icon editor](docs/screenshots/modrinth/en/icons.webp) | ![Themes](docs/screenshots/modrinth/en/themes.webp) |

</details>

## Technical details

- **Terminal.** On Linux, `havihub cli` lists profiles, updates mods and opens the game without a window, with completion for commands and profile names.
- **Sandbox.** It uses [bubblewrap](https://github.com/containers/bubblewrap) on Linux and an AppContainer on Windows. The microphone, camera and USB are allowed per profile, and the network can be full, servers and LAN only or none. Its limits are in the [user guide](LEEME.md).
- **Mod checks.** Each file is compared with the hash it was installed with, and mods that neither CurseForge nor Modrinth know are searched for signs of malware.
- **Notes.** Mods and servers can carry hand-written labels (telemetry, ads, pay to win, scams), each with its source.
- **Performance.** It measures FPS, tick time, memory and CPU inside the game (Java 9 or newer), what each mod costs and which Java stutters the least.
- **Settings per profile.** Java, memory, environment variables and launch commands. Your default options and keys go to every profile when you play.
- **Disk space.** Files that several profiles share are kept once. Settings → Downloads shows how much each profile takes and what can safely go.
- **Offline accounts.** They can be added after signing in with a Microsoft account that owns the game.
- **Diagnostics.** Settings → Advanced exports the logs without passwords, tokens or account names.

## Download

Installers are published on the [Releases](https://github.com/havihub/HaviHub/releases) page.

| System | File |
|---|---|
| Windows 10 and 11 (64-bit) | `HaviHub-<version>-Setup.exe` (installer) or `HaviHub-<version>-portable.exe` |
| Linux (x86-64), any distribution | `HaviHub-<version>-linux-x86_64.AppImage` |
| Debian, Ubuntu and derivatives | `HaviHub-<version>-linux-amd64.deb` |

The Windows builds are not code-signed yet, so SmartScreen may warn about them the first time they run ("More info", then "Run anyway"). Every release lists the SHA-256 checksum of each file. When there is a new version, Havi Hub asks whether to update, and checks that checksum before installing it. How the files are built and will be signed is described in the [Code signing policy](https://havihub.github.io/code-signing-policy/).

To play you need a Microsoft account that owns Minecraft Java Edition. On its first start Havi Hub downloads its game engine, which takes about 45 MB.

## How it works

Prism Launcher is not included in the installers. On its first start, Havi Hub downloads the official portable build from the [Prism Launcher releases](https://github.com/PrismLauncher/PrismLauncher/releases), checks it against the SHA-256 checksum published by GitHub, and keeps it up to date from then on, up to the newest release Havi Hub has been tested with (`TESTED_VERSION` in [`src/main/engine.js`](src/main/engine.js)): a newer Prism Launcher is installed once a Havi Hub update says it works. Settings → Launcher can turn these updates off (nothing is asked then), look for one by hand, or go back to an older version. Before using it, Havi Hub replaces the name, logo and sign-in confirmation page that the engine shows, so that its windows match the rest of the app. That change is entirely contained in [`src/main/engine-brand.js`](src/main/engine-brand.js).

Pictures and sounds from the game (the Minecraft logo, blocks, items, skins) are read from the Minecraft files on your computer. If the game has not been downloaded yet, Havi Hub fetches its client file once from Mojang's servers. None of Mojang's images or sounds are included in this repository or in the installers.

Your data is stored in:

- Windows: `%APPDATA%\havihub` (profiles, accounts and settings) and `%LOCALAPPDATA%\havihub` (the engine).
- Linux: `~/.local/share/havihub` (profiles, accounts, Java and the engine), `~/.config/havihub` (settings) and `~/.cache/havihub`.

On Windows, uninstalling Havi Hub removes the app and its engine but keeps your profiles, worlds and settings.

## Building from source

You need Node.js 22 or newer. Building the Windows installer also needs [Zig](https://ziglang.org) to compile a small helper program (`pip install ziglang` is the simplest way to get it).

```sh
git clone https://github.com/havihub/HaviHub.git
cd HaviHub
npm ci
npm start            # build and run
npm test             # unit tests
npm run dist:win     # Windows installer, portable build and zip, in release/
npm run dist:linux   # AppImage and .deb, in release/ (on Linux)
```

Official releases include Havi Hub's own CurseForge API key, which is kept out of the source code. To build with a key of your own, set the `HAVIHUB_CF_KEY` environment variable before building. Builds without a key work with Modrinth, and users can enter their own CurseForge key under Settings → Addons.

## Contributing

Bug reports, suggestions and pull requests are welcome, in Spanish, English or Portuguese. Please read [CONTRIBUTING.md](CONTRIBUTING.md) first. Security problems should be reported privately, as described in [SECURITY.md](SECURITY.md).

## License

Havi Hub is free software, released under the [GNU General Public License v3.0](LICENSE).
Copyright © 2026 Havikun.

The third-party components included in the app, with their licenses, are listed in the app under Settings → Licenses.

## Disclaimer

NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.

Havi Hub is not affiliated with or endorsed by the Prism Launcher project, CurseForge (Overwolf) or Modrinth. Their names and logos are used only to show where content comes from. Minecraft is a trademark of Mojang AB.
