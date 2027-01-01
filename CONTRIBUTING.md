# Contributing to Havi Hub

You can write issues and pull requests in Spanish, English or Portuguese.

## Reporting a bug

First check that nobody has reported it already. What helps me find the problem:

- the Havi Hub version (shown at the bottom left of Settings) and how it was installed (installer, portable, AppImage or .deb);
- the operating system and its version;
- the steps that lead to the problem, what you expected and what happened instead;
- if the game is involved, a link to the profile's log: open the profile, go to Console → Saved logs and press the up arrow ("Upload to mclo.gs and copy the link").

Don't paste passwords, account tokens or API keys, and look through a log before you share it. Security problems don't go in public issues: see [SECURITY.md](SECURITY.md).

## Suggesting a feature

Open an issue and tell me what problem it would solve and how you imagine it. If it only makes sense for your own setup I probably won't add it, but you can still ask.

## Working on the code

You need Node.js 22 or newer, and Zig for the Windows installer (`pip install ziglang`).

```sh
npm ci
npm start      # build and run
npm test       # unit tests
npm run lint
```

Where things are:

- `src/main`: the Electron main process (engine management, profiles, downloads, CurseForge and Modrinth clients).
  - `src/main/main.js` only says in which order the app starts; the window, the tray, the `havihub://` protocol and the services live in `src/main/app`, and each area of the API the interface calls (`app.*`, `instances.*`, `content.*`…) in its own file in `src/main/app/api`.
- `src/cli`: Havi Hub in the terminal (`havihub cli`, Linux). It runs the same `src/main` code with a stand-in for Electron (`src/cli/electron.js`), in Node mode and without a browser; `src/main/app/owner.js` and `desk.js` keep the window and the terminals from working on the same files at once.
- `src/renderer`: the interface, written in React.
- `src/shared`: code used by both.
- `tests`: unit tests, run with Node's built-in test runner.
- `scripts`: build, packaging and end-to-end test scripts.

Versions are numbered `MAJOR.MINOR.PATCH`. `MAJOR.MINOR` is set by hand in `package.json` (with `PATCH` written as 0); `PATCH` is counted by `scripts/version.cjs` from git: the commits since `package.json`'s `"version"` line last changed. Each change merged into `main` is one commit and gets the next number. `node scripts/version.cjs` prints the version a build made now would have.

Every commit that lands on `main` goes through the checks of `ci.yml` (tests, end-to-end and game sandbox) in `release.yml`, which also builds the installers and leaves them as artifacts of the run, without publishing anything. It can be started by hand too (Actions → Release → Run workflow). With *publish* ticked, on `main`, it publishes them once the checks pass, as a release named after the commit's version (`v1.7.2` for 1.7.2), with `SHA256SUMS.txt` attached. A version that already has a release is not built again. Pushing a tag by hand publishes too, and `release.yml` checks that the tag is the commit's version.

Installed copies only see what is published. They ask before updating to the latest release (`src/main/appupdate.js`), find its file by name and check it against `SHA256SUMS.txt`. None of those names can change. A copy built from a fork or a branch does the same once a release has a higher number.

Some guidelines:

- Keep each pull request focused on one change, and describe what it does and how it was tested.
- Follow the style of the surrounding code. Comments are written in English and explain why something is done, not only what.
- Interface text is written in Spanish inside `t('…')`. After adding or changing a string, add its English translation at the end of `src/renderer/lib/i18n-en.js` and its Brazilian Portuguese one at the end of `i18n-pt.js`, and run `node scripts/i18n/gen.mjs`, which says what is missing. If you don't speak one of them, say so in the pull request.
- Text the main process shows to the person (errors, the downloads panel) is written the same way, with `new UserError('…', { … })` and `tr('…', { … })` from `src/shared/usertext.js`, so the interface can translate it. Use `{name}` placeholders, not template literals.
- Add or update tests for behavior that can be tested without the game.
- Do not include images, sounds or other files from Minecraft or from other projects unless their license allows it. The app reads the game's own files from the player's computer instead.

## Releasing a version

I do it by hand. The steps, and how to go back when a version turns out bad, are in [docs/publicar.md](docs/publicar.md) (in Spanish).

## License

By contributing, you agree that your contributions are licensed under the [GNU General Public License v3.0](LICENSE), the same license as the rest of the project.
