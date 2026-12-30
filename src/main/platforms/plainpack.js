// "Compartir perfil" → "Otro launcher" → Minecraft: a .zip for someone who
// plays with the official Minecraft Launcher and nothing else. It holds:
//   game/          the profile's game folder (what the share dialog chose)
//   versions/      Fabric or Quilt: the loader's version file, as their own
//                  installers leave it (the launcher downloads the rest)
//   *-installer.jar  Forge or NeoForge: their installer ("Install client")
//   instalar-windows.bat + instalar.ps1, instalar.sh (Linux and macOS):
//                  copy the game folder to <.minecraft>/modpacks/<slug>, the
//                  loader to <.minecraft>/versions, and add a profile to the
//                  launcher (a copy of launcher_profiles.json stays as .bak)
//   a text file that says all this in the person's language
// The texts come from the page (already translated); everything put into a
// script is quoted for that script.

const SAFE = /^[A-Za-z0-9_.+-]+$/;
const ICON = 'Crafting_Table';

// a key and a folder name from the profile's name
function slugOf(name) {
  const s = String(name || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return s || 'perfil';
}

// the version the launcher starts: the game's, Fabric's or Quilt's file,
// or what the Forge / NeoForge installer leaves (the scripts look for it
// by the loader's version when it is named otherwise)
function versionIdOf({ mcVersion, loader }) {
  const mc = String(mcVersion || '');
  const id = loader && loader.id;
  const v = String((loader && loader.version) || '');
  if (!id || id === 'vanilla') return mc;
  if (id === 'fabric') return `fabric-loader-${v}-${mc}`;
  if (id === 'quilt') return `quilt-loader-${v}-${mc}`;
  if (id === 'neoforge') return mc === '1.20.1' ? `1.20.1-forge-${v}` : `neoforge-${v}`;
  if (id === 'forge') return v.startsWith(`${mc}-`) ? v.replace(`${mc}-`, `${mc}-forge-`) : `${mc}-forge-${v}`;
  return '';
}

// Forge's and NeoForge's installers, the same for every game version
function installerUrls(loader, mc) {
  const v = String(loader.version);
  if (!SAFE.test(v) || !SAFE.test(String(mc))) return [];
  if (loader.id === 'neoforge') {
    if (String(mc) === '1.20.1') return [`https://maven.neoforged.net/releases/net/neoforged/forge/1.20.1-${v}/forge-1.20.1-${v}-installer.jar`];
    return [`https://maven.neoforged.net/releases/net/neoforged/neoforge/${v}/neoforge-${v}-installer.jar`];
  }
  const full = v.startsWith(`${mc}-`) ? v : `${mc}-${v}`;
  const base = 'https://maven.minecraftforge.net/net/minecraftforge/forge';
  // 1.7.10 and before: the game version again at the end
  return [`${base}/${full}/forge-${full}-installer.jar`, `${base}/${full}-${mc}/forge-${full}-${mc}-installer.jar`];
}

// the launcher's Java options: the profile's memory, with the launcher's own defaults
function javaArgsOf(memoryMb) {
  const mb = Math.round(Number(memoryMb) || 0);
  if (mb < 512 || mb > 262144) return '';
  return `-Xmx${mb}M -XX:+UnlockExperimentalVMOptions -XX:+UseG1GC -XX:G1NewSizePercent=20 -XX:G1ReservePercent=20 -XX:MaxGCPauseMillis=50 -XX:G1HeapRegionSize=32M`;
}

// quoting for each script
// (PowerShell takes the curly single quotes as quotes too: each is doubled)
const ps = (s) => `'${String(s).replace(/['\u2018\u2019\u201a\u201b]/g, (q) => q + q)}'`;
const sh = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;
// one line of text: no line breaks or control characters in a message
const line = (s) => String(s || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();

// The game folder put in its place. Run again (or a newer .zip's), the worlds,
// settings and servers that are there are what the person has played since:
// they stay, and only the ones that are not there come in.
const PERSONAL = ['options.txt', 'optionsof.txt', 'optionsshaders.txt', 'servers.dat'];
const psGame = [
  "if (Test-Path (Join-Path $here 'game')) {",
  "  $saves = Join-Path $game 'saves'",
  "  foreach ($f in Get-ChildItem -Force -LiteralPath (Join-Path $here 'game')) {",
  "    if ($f.Name -eq 'saves') {",
  '      New-Item -ItemType Directory -Force -Path $saves | Out-Null',
  '      foreach ($w in Get-ChildItem -Force -LiteralPath $f.FullName) {',
  '        if (-not (Test-Path -LiteralPath (Join-Path $saves $w.Name))) { Copy-Item -LiteralPath $w.FullName -Destination $saves -Recurse -Force }',
  '      }',
  `    } elseif (@(${PERSONAL.map(ps).join(', ')}) -notcontains $f.Name -or -not (Test-Path -LiteralPath (Join-Path $game $f.Name))) {`,
  '      Copy-Item -LiteralPath $f.FullName -Destination $game -Recurse -Force',
  '    }',
  '  }',
  '}',
];
const shGame = [
  'if [ -d "$here/game" ]; then',
  '  for f in "$here/game/"* "$here/game/".[!.]*; do',
  '    [ -e "$f" ] || continue',
  '    n="${f##*/}"',
  '    case "$n" in',
  '      saves)',
  '        mkdir -p "$game/saves"',
  '        for w in "$f/"*; do',
  '          if [ -e "$w" ] && [ ! -e "$game/saves/${w##*/}" ]; then cp -R "$w" "$game/saves/"; fi',
  '        done ;;',
  `      ${PERSONAL.join('|')}) [ -e "$game/$n" ] || cp "$f" "$game/" ;;`,
  '      *) cp -R "$f" "$game/" ;;',
  '    esac',
  '  done',
  'fi',
];

// texts: { needLauncher, needInstaller, notFound, done, already }
function windowsScripts({ slug, name, versionId, loaderVersion, installer, javaArgs, texts }) {
  const T = (k) => ps(line(texts[k]));
  const ps1 = [
    '# Adds this profile to the Minecraft Launcher (Windows).',
    "$ErrorActionPreference = 'Stop'",
    '$here = Split-Path -Parent $MyInvocation.MyCommand.Path',
    "$mc = Join-Path $env:APPDATA '.minecraft'",
    `$slug = ${ps(slug)}`,
    `$name = ${ps(name)}`,
    `$version = ${ps(versionId)}`,
    `$loaderVersion = ${ps(loaderVersion || '')}`,
    `$javaArgs = ${ps(javaArgs || '')}`,
    "$files = @('launcher_profiles.json', 'launcher_profiles_microsoft_store.json') | ForEach-Object { Join-Path $mc $_ } | Where-Object { Test-Path $_ }",
    `if (-not $files) { Write-Host ${T('needLauncher')}; exit 1 }`,
    "$versions = Join-Path $mc 'versions'",
    'New-Item -ItemType Directory -Force -Path $versions | Out-Null',
    "if (Test-Path (Join-Path $here 'versions')) { Copy-Item -Path (Join-Path $here 'versions\\*') -Destination $versions -Recurse -Force }",
    'if (-not (Test-Path (Join-Path $versions $version))) {',
    "  $found = if ($loaderVersion) { Get-ChildItem -Path $versions -Directory | Where-Object { $_.Name -like \"*$loaderVersion*\" } | Sort-Object LastWriteTime -Descending | Select-Object -First 1 } else { $null }",
    '  if ($found) { $version = $found.Name }',
    `  elseif (${installer ? '$true' : '$false'}) { Write-Host ${T('needInstaller')}; exit 1 }`,
    '}',
    "$game = Join-Path $mc (Join-Path 'modpacks' $slug)",
    'New-Item -ItemType Directory -Force -Path $game | Out-Null',
    "$mods = Join-Path $game 'mods'",
    "if (Test-Path $mods) { $old = Join-Path $game 'mods-anterior'; if (Test-Path $old) { Remove-Item -Recurse -Force $old }; Move-Item $mods $old }",
    ...psGame,
    "$now = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.fffZ')",
    '$utf8 = New-Object System.Text.UTF8Encoding $false',
    'foreach ($p in $files) {',
    '  Copy-Item $p "$p.bak" -Force',
    '  $j = [System.IO.File]::ReadAllText($p, $utf8) | ConvertFrom-Json',
    "  if (-not $j.profiles) { $j | Add-Member -NotePropertyName 'profiles' -NotePropertyValue ([pscustomobject]@{}) -Force }",
    `  $entry = [ordered]@{ name = $name; type = 'custom'; lastVersionId = $version; gameDir = $game; icon = '${ICON}'; created = $now; lastUsed = $now }`,
    "  if ($javaArgs) { $entry['javaArgs'] = $javaArgs }",
    "  $j.profiles | Add-Member -NotePropertyName ('havihub-' + $slug) -NotePropertyValue ([pscustomobject]$entry) -Force",
    '  [System.IO.File]::WriteAllText($p, ($j | ConvertTo-Json -Depth 64), $utf8)',
    '}',
    `Write-Host ${T('done')}`,
    '',
  ].join('\r\n');
  const bat = ['@echo off', 'powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0instalar.ps1"', 'pause', ''].join('\r\n');
  // PowerShell 5 reads a file without a BOM in the system's code page
  return { ps1: Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(ps1)]), bat: Buffer.from(bat) };
}

function unixScript({ slug, name, versionId, loaderVersion, installer, javaArgs, texts }) {
  const T = (k) => sh(line(texts[k]));
  return Buffer.from(
    [
      '#!/bin/sh',
      '# Adds this profile to the Minecraft Launcher (Linux and macOS): sh instalar.sh',
      'set -e',
      'here=$(cd "$(dirname "$0")" && pwd)',
      'if [ "$(uname)" = Darwin ]; then mc="$HOME/Library/Application Support/minecraft"; else mc="$HOME/.minecraft"; fi',
      'flat="$HOME/.var/app/com.mojang.Minecraft/.minecraft"',
      'if [ ! -f "$mc/launcher_profiles.json" ] && [ -f "$flat/launcher_profiles.json" ]; then mc="$flat"; fi',
      `if [ ! -f "$mc/launcher_profiles.json" ]; then echo ${T('needLauncher')}; exit 1; fi`,
      `slug=${sh(slug)}`,
      `name=${sh(name)}`,
      `version=${sh(versionId)}`,
      `loaderversion=${sh(loaderVersion || '')}`,
      `javaargs=${sh(javaArgs || '')}`,
      'mkdir -p "$mc/versions"',
      'if [ -d "$here/versions" ]; then cp -R "$here/versions/." "$mc/versions/"; fi',
      'if [ ! -d "$mc/versions/$version" ]; then',
      '  found=""',
      '  if [ -n "$loaderversion" ]; then found=$(ls -t "$mc/versions" | grep -F -- "$loaderversion" | head -n 1 || true); fi',
      '  if [ -n "$found" ]; then version="$found"',
      `  elif ${installer ? 'true' : 'false'}; then echo ${T('needInstaller')}; exit 1; fi`,
      'fi',
      'game="$mc/modpacks/$slug"',
      'mkdir -p "$game"',
      'if [ -d "$game/mods" ]; then rm -rf "$game/mods-anterior"; mv "$game/mods" "$game/mods-anterior"; fi',
      ...shGame,
      'esc() { printf \'%s\' "$1" | sed \'s/\\\\/\\\\\\\\/g; s/"/\\\\"/g\'; }',
      'now=$(date -u +%Y-%m-%dT%H:%M:%S.000Z)',
      'for p in "$mc/launcher_profiles.json" "$mc/launcher_profiles_microsoft_store.json"; do',
      '  [ -f "$p" ] || continue',
      `  if grep -q "\\"havihub-$slug\\"" "$p"; then echo ${T('already')}; continue; fi`,
      '  cp "$p" "$p.bak"',
      '  extra=""',
      '  if [ -n "$javaargs" ]; then extra=", \\"javaArgs\\": \\"$(esc "$javaargs")\\""; fi',
      '  comma=""',
      '  if grep -q \'"lastVersionId"\' "$p.bak"; then comma=","; fi',
      `  entry="\\"havihub-$slug\\": {\\"name\\": \\"$(esc "$name")\\", \\"type\\": \\"custom\\", \\"lastVersionId\\": \\"$(esc "$version")\\", \\"gameDir\\": \\"$(esc "$game")\\", \\"icon\\": \\"${ICON}\\", \\"created\\": \\"$now\\", \\"lastUsed\\": \\"$now\\"$extra}$comma"`,
      '  ENTRY="$entry" awk \'BEGIN { e = ENVIRON["ENTRY"]; d = 0 } { if (!d && match($0, /"profiles"[ \\t]*:[ \\t]*\\{/)) { print substr($0, 1, RSTART + RLENGTH - 1) e substr($0, RSTART + RLENGTH); d = 1 } else print }\' "$p.bak" > "$p"',
      `  if ! grep -q "\\"havihub-$slug\\"" "$p"; then cp "$p.bak" "$p"; echo ${T('notFound')}; exit 1; fi`,
      'done',
      `echo ${T('done')}`,
      '',
    ].join('\n'),
  );
}

// every file of the .zip but the game folder: [{ name, buffer }]
function launcherFiles({ name, mcVersion, loader, memoryMb, versionJson, installer, texts }) {
  const slug = slugOf(name);
  const id = loader && loader.id && loader.id !== 'vanilla' ? loader.id : 'vanilla';
  let versionId = versionIdOf({ mcVersion, loader });
  const out = [];
  if (versionJson) {
    // the file's own id is the one the launcher looks for
    if (versionJson.id && SAFE.test(String(versionJson.id))) versionId = String(versionJson.id);
    out.push({ name: `versions/${versionId}/${versionId}.json`, buffer: Buffer.from(JSON.stringify(versionJson, null, 2)) });
  }
  const installerName = installer ? `${id}-installer.jar` : '';
  // the page's texts name the profile, its installer and its folder
  const fillIn = (v) => String(v || '').replace(/\{(name|installer|folder)\}/g, (m, k) => ({ name: line(name), installer: installerName, folder: `modpacks/${slug}` })[k]);
  texts = Object.fromEntries(Object.entries(texts || {}).map(([k, v]) => [k, fillIn(v)]));
  if (installer) out.push({ name: installerName, buffer: installer });
  const args = {
    slug,
    name: line(name) || slug,
    versionId,
    // Forge and NeoForge: their version names the folder the installer leaves
    loaderVersion: id === 'forge' || id === 'neoforge' ? String(loader.version || '') : '',
    installer: Boolean(installer),
    javaArgs: javaArgsOf(memoryMb),
    texts,
  };
  const win = windowsScripts(args);
  out.push({ name: 'instalar-windows.bat', buffer: win.bat }, { name: 'instalar.ps1', buffer: win.ps1 }, { name: 'instalar.sh', buffer: unixScript(args) });
  const readmeName = line(texts.readmeName).replace(/[\\/:*?"<>|]/g, '') || 'LEEME.txt';
  out.push({ name: readmeName, buffer: Buffer.from(`${String(texts.readme || '').replace(/\n/g, '\r\n')}\r\n`) });
  return { files: out, slug, versionId, installerName };
}

module.exports = { slugOf, versionIdOf, installerUrls, javaArgsOf, launcherFiles, windowsScripts, unixScript };
