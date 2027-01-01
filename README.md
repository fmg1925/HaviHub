<p align="center">
  <img src="build/icon.png" alt="" width="112">
</p>

<h1 align="center">Havi Hub</h1>

<p align="center">
  My launcher for Minecraft Java Edition. Free, with no ads and open source, for Windows and Linux.<br>
  <a href="https://havihub.github.io">Website</a> · <a href="#download">Download</a> · <a href="LEEME.md">User guide (Spanish)</a> · <a href="README.es.md">Leer en español</a>
</p>

I make it in my spare time, on top of [Prism Launcher](https://prismlauncher.org), which is its game engine. It's in English, Spanish and Brazilian Portuguese. It can look like the CurseForge app or like the Modrinth app, and does the same things either way:

| CurseForge style | Modrinth style |
|:---:|:---:|
| ![The Havi Hub home page, CurseForge style](docs/screenshots/curseforge/en/home.webp) | ![The Havi Hub home page, Modrinth style](docs/screenshots/modrinth/en/home.webp) |

## Features

### Mods and modpacks from both sites

Search once and the results from CurseForge and Modrinth come in the same list. There are mods, modpacks, resource packs, shaders, data packs and worlds. If a mod needs others, they're installed with it, and you're told when a new version comes out.

| Discover | Browse |
|:---:|:---:|
| ![Discover](docs/screenshots/curseforge/en/discover.webp) | ![Browse](docs/screenshots/curseforge/en/browse.webp) |

### If you don't know what to play

It's three questions: what you like to do, what your PC is like and who you're playing with. You get modpacks based on your answers, and you can see which mods each one has before installing it.

<p align="center">
  <img src="docs/screenshots/curseforge/en/quiz.webp" alt="What should I play?" width="720">
</p>

### Profiles

Each profile has its own Minecraft version, mods, worlds and settings. What you change in one doesn't touch the others. Havi Hub takes care of Java, and if you have many profiles you can sort them into groups.

| Creating a profile | Content |
|:---:|:---:|
| ![Creating a profile](docs/screenshots/curseforge/en/new-instance.webp) | ![A profile's content](docs/screenshots/curseforge/en/profile.webp) |

### Bring your profiles and share them

They can be imported from CurseForge, Modrinth, Prism Launcher, ATLauncher, FTB App and Technic, with their worlds and mods. To take them somewhere else, export them for another launcher, save only what a server needs, or send them to another PC on your network with a 6-digit code.

<p align="center">
  <img src="docs/screenshots/curseforge/en/import.webp" alt="Importing profiles" width="720">
</p>

### When something goes wrong

Before every session and every update, Havi Hub saves how the profile was. If something stops working, you put it back. Worlds get the same: each time you close the game, a point is saved of the ones you played.

If the game crashes, Havi Hub tells you why, and often there's a button that fixes it. When nobody knows which mod it is, it can look for it on its own, testing the profile in parts. And if the problem is that it runs slowly, you can measure a profile's FPS and compare them with another one's.

### Servers, friends and skins

Servers has the best-known ones and those on Modrinth's list, with their ping. If one uses mods, type its address and Havi Hub tries to build the profile for you. Through Discord you can invite your friends to the server you're on or to your world open to LAN.

| Servers | Skins |
|:---:|:---:|
| ![Servers](docs/screenshots/curseforge/en/servers.webp) | ![Skins](docs/screenshots/curseforge/en/skins.webp) |

### Screenshots, icons and colors

The screenshots from all your profiles are together and sorted by day, along with the videos you export with Flashback or Replay Mod. You can give each profile an icon with blocks, items and creatures from the game, or a picture of yours. There are light, dark and OLED themes, and you can pick the colors yourself.

| Screenshots | Icons | Themes |
|:---:|:---:|:---:|
| ![Screenshots](docs/screenshots/curseforge/en/gallery.webp) | ![Icon editor](docs/screenshots/curseforge/en/icons.webp) | ![Themes](docs/screenshots/curseforge/en/themes.webp) |

### Security and privacy

The game runs in a sandbox: mods only see their profile's folder and what you allow, not your saved accounts or your browsers. What a mod can still use is the Minecraft session you're playing with. Before each session, Havi Hub checks that no mod has changed.

There are no ads and no telemetry, and your data stays on your computer. The services it connects to are in the [privacy policy](https://havihub.github.io/privacy/).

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

- **Terminal.** On Linux, `havihub cli` lists profiles, updates mods and opens the game without a window, with completion for commands and profile names. Made by [fmg1925](https://github.com/fmg1925).
- **Sandbox.** It uses [bubblewrap](https://github.com/containers/bubblewrap) on Linux and an AppContainer on Windows. The microphone, camera and USB are allowed per profile, and the network can be full, servers and LAN only or none. Its limits are in the [user guide](LEEME.md).
- **Mod checks.** Each file is compared with the hash it had when installed, and the ones that aren't on CurseForge or Modrinth are searched for signs of malware.
- **Notes.** Mods and servers can carry hand-written labels (telemetry, ads, pay to win, scams), each with its source.
- **Performance.** It measures FPS, tick time, memory and CPU inside the game (Java 9 or newer), what each mod costs and which Java stutters the least.
- **Settings per profile.** Java, memory, environment variables and launch commands. Your default options and keys go to every profile when you play.
- **Disk space.** A file that several profiles use is kept once. How much each profile takes and what can be deleted is in Settings → Downloads.
- **Offline accounts.** They can be added after signing in with a Microsoft account that owns the game.
- **Logs.** They are exported in Settings → Advanced, without passwords, tokens or account names.

## Download

Everything is on the [Releases](https://github.com/havihub/HaviHub/releases) page.

| System | File |
|---|---|
| Windows 10 and 11 (64-bit) | `HaviHub-<version>-Setup.exe` (installer) or `HaviHub-<version>-portable.exe` |
| Linux (x86-64), any distribution | `HaviHub-<version>-linux-x86_64.AppImage` |
| Debian, Ubuntu and derivatives | `HaviHub-<version>-linux-amd64.deb` |

The Windows files aren't signed yet. SmartScreen may show a warning the first time: press "More info" and then "Run anyway". Every release lists the SHA-256 checksum of its files, and Havi Hub checks it before installing an update, which it always asks about first. The [Code signing policy](https://havihub.github.io/code-signing-policy/) says how they're built and how they will be signed.

To play you need a Microsoft account that owns Minecraft Java Edition. The first start downloads the game engine, about 45 MB.

## How it works

Prism Launcher isn't in the installers. On its first start, Havi Hub downloads the official portable build from the [Prism Launcher releases](https://github.com/PrismLauncher/PrismLauncher/releases) and checks it against the SHA-256 checksum published by GitHub. After that it keeps it up to date, but only up to the newest release it has been tested with (`TESTED_VERSION` in [`src/main/engine.js`](src/main/engine.js)). Later ones come with a Havi Hub update.

In Settings → Launcher you can turn these updates off (nothing is asked then), look for one by hand, or go back to an older version. So that the engine's windows don't look like another program's, Havi Hub changes their name, their logo and the page shown after signing in. That whole change is in [`src/main/engine-brand.js`](src/main/engine-brand.js).

Pictures and sounds from the game are read from the Minecraft files on your computer. If you don't have the game yet, its file is downloaded once from Mojang's servers. There is nothing of Mojang's in this repository or in the installers.

Your data is in:

- Windows: `%APPDATA%\havihub` (profiles, accounts and settings) and `%LOCALAPPDATA%\havihub` (the engine).
- Linux: `~/.local/share/havihub` (profiles, accounts, Java and the engine), `~/.config/havihub` (settings) and `~/.cache/havihub`.

On Windows, uninstalling deletes the app and its engine. Your profiles, worlds and settings stay.

## Building from source

You need Node.js 22 or newer. The Windows installer also needs [Zig](https://ziglang.org), to compile a small helper program. The simplest way is `pip install ziglang`.

```sh
git clone https://github.com/havihub/HaviHub.git
cd HaviHub
npm ci
npm start            # build and run
npm test             # unit tests
npm run dist:win     # Windows installer, portable build and zip, in release/
npm run dist:linux   # AppImage and .deb, in release/ (on Linux)
```

Official releases carry Havi Hub's CurseForge API key, which isn't in the source code. If you have your own, put it in the `HAVIHUB_CF_KEY` environment variable before building. Without one, Modrinth works, and anyone can type in their CurseForge API key in Settings → Addons.

## Contributing

If you find a bug or have an idea, open an issue or a pull request, in Spanish, English or Portuguese. [CONTRIBUTING.md](CONTRIBUTING.md) has what's worth knowing first. If it's a security problem, don't post it: write to me privately as [SECURITY.md](SECURITY.md) says.

## License

Havi Hub is free software, released under the [GNU General Public License v3.0](LICENSE).
Copyright © 2026 Havikun.

The licenses of what it uses from other projects are in the app, in Settings → Licenses.

## Disclaimer

NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.

Havi Hub is not affiliated with or endorsed by the Prism Launcher project, CurseForge (Overwolf) or Modrinth. Their names and logos are used only to show where content comes from. Minecraft is a trademark of Mojang AB.
