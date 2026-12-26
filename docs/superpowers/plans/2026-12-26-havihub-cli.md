# Havi Hub en la terminal: plan de construcción

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `havihub cli`: usar Havi Hub desde la terminal, sin ventanas, con autocompletado de comandos y perfiles.

**Architecture:** `main.js` ve `cli` y se reemplaza por el mismo ejecutable en modo Node con `dist/cli.js`. Ahí corre el núcleo de siempre, empaquetado con un sustituto de Electron. Un solo proceso es dueño de los datos (bloqueo + socket local); los demás le piden las cosas.

**Tech Stack:** Node 24 (el de Electron 45.8.2), CommonJS, esbuild, `node --test`. Sin dependencias nuevas.

**Spec:** `docs/superpowers/specs/2026-12-26-havihub-cli-design.md`

## Global Constraints

- Solo Linux. En Windows y macOS, `havihub cli` lo dice y termina.
- Sin dependencias nuevas en `package.json`.
- Textos en español dentro de `t('…')`, `tr('…')` o `new UserError('…')`, con `{nombre}`, y su traducción en `src/renderer/lib/i18n-en.js`. Comentarios en inglés, con el porqué.
- Todo texto de fuera (perfiles, mods, líneas del juego, errores) pasa por `clean()` antes de mostrarse.
- El perfil de `/play`, `/stop` y `/updatemods` nunca se adivina.
- Ninguna opción acepta avisos de seguridad sin leerlos.
- Códigos de salida: 0 bien, 1 falló, 2 mal escrito, 3 hacía falta una respuesta.
- Límites en este PC: poder escribir < 250 ms, lista de perfiles < 1 s, en reposo < 130 MB.
- Las pruebas de punta a punta solo se corren con `npm run e2e -- <nombre>`, nunca dos veces a la vez ni directas.
- Rama `havihub-cli`, creada desde `faster-e2e` (sin ella, varias pruebas e2e fallan en este PC). Los commits son locales: no se hace push sin pedirlo.
- Los mensajes de commit terminan con `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.

## Review Focus

1. La ventana se cierra mientras la terminal le tenía pedida una actualización: la orden falla diciéndolo, y no se repite sola. (Tarea 4)
2. Se cierra la terminal de golpe (SIGHUP) a mitad de una actualización: se cancela la tarea y se espera su limpieza; ningún mod queda a medias. (Tarea 9)
3. Dos perfiles con el mismo nombre: no elige uno; muestra sus carpetas y acepta la carpeta como nombre. (Tarea 5)
4. Se pega un texto de varias líneas: queda en la línea para escribir, con espacios, y no ejecuta nada. (Tarea 8)
5. Terminal angosta o que cambia de tamaño con la lista abierta: nada se sale del ancho ni quedan restos. (Tarea 9)

## Archivos

| Archivo | De qué se ocupa |
|---|---|
| `src/main/app/light.js` | Reconocer `cli` y cambiar a modo ligero |
| `src/main/app/owner.js` | El bloqueo: quién es el dueño |
| `src/main/app/desk.js` | El socket del dueño: métodos y avisos permitidos |
| `src/main/app/accounts-helper.js` | Cifrar y descifrar para la terminal, dentro de Electron |
| `src/cli/main.js` | Entrada de `dist/cli.js`: argumentos, una orden o interactivo |
| `src/cli/electron.js`, `src/cli/keyring.js` | El sustituto de Electron y su llavero |
| `src/cli/core.js` | Encender el núcleo sin ventana |
| `src/cli/session.js` | Hablar con el núcleo, propio o de otro proceso |
| `src/cli/text.js` | Idioma, limpieza, ancho y colores |
| `src/cli/memory.js` | `terminal.json`: perfil elegido y lo escrito antes |
| `src/cli/names.js`, `commands.js`, `play.js`, `logs.js` | Perfiles por nombre y los comandos |
| `src/cli/editor.js`, `complete.js`, `screen.js`, `shell.js` | La línea para escribir, la lista, el dibujo y el ciclo interactivo |
| `src/shared/playtexts.js` | Textos de los avisos, compartidos con la ventana |

---

### Task 1: `havihub cli help` en modo ligero

**Files:**
- Create: `src/main/app/light.js`, `src/cli/main.js`, `src/cli/text.js`
- Modify: `src/main/main.js` (antes de `env.start()`), `scripts/build.mjs` (salida `dist/cli.js`), `scripts/i18n/gen.mjs`, `eslint.config.mjs`
- Test: `tests/cli-light.test.js`, `tests/cli-text.test.js`

**Interfaces:**
- Produces: `cliArgs(argv: string[]) → string[] | null` · `switchToLight(args, { execve, execPath, env, script }) → void`
- Produces: `takeStartEnv(env) → { resume: object|null }`, que borra de `env` lo puesto para el cambio
- Produces: `setLanguage('es'|'en')`, `t(text, vars)`, `tm(value, i18n)`, `clean(s)`, `width(s)`, `cut(s, columns)`, `paint(style, s)` con estilos `dim|bold|good|bad|accent`

- [ ] **Step 1: Pruebas que fallan**

```js
// cli-light.test.js
assert.deepEqual(cliArgs(['havihub', 'cli']), []);
assert.deepEqual(cliArgs(['havihub', '--no-sandbox', 'cli', 'play', 'Cave Dread', '--no-wait']), ['play', 'Cave Dread', '--no-wait']);
assert.deepEqual(cliArgs(['electron', '/repo', 'cli', 'help'], { dev: true }), ['help']); // en desarrollo la ruta va antes
assert.equal(cliArgs(['havihub', '--launch', 'cli']), null); // un perfil llamado "cli"
assert.equal(cliArgs(['havihub', '/x/cli.mrpack']), null);

const env = { PATH: '/bin', ELECTRON_RUN_AS_NODE: '1', NODE_USE_SYSTEM_CA: '1', NODE_USE_ENV_PROXY: '1', HAVIHUB_CLI_RESUME: '{"mode":"wait","id":"p"}' };
assert.deepEqual(takeStartEnv(env), { resume: { mode: 'wait', id: 'p' } });
assert.deepEqual(env, { PATH: '/bin' });

// cli-text.test.js
assert.equal(clean('a\x1b[2Jb\x07\u202e\nc'), 'ab c');
assert.equal(width('日本'), 4);
assert.equal(width('é'), 1); // e + tilde combinante
assert.equal(cut('Survival', 5), 'Surv…');
setLanguage('en'); assert.equal(t('Cámara web'), EN['Cámara web']);
// NO_COLOR: paint() devuelve el texto tal cual
```

- [ ] **Step 2:** `node --test tests/cli-light.test.js tests/cli-text.test.js` → FAIL, no existen los módulos.
- [ ] **Step 3: `light.js`.** `switchToLight` llama a `process.execve(execPath, [execPath, script, ...args], env)` con `ELECTRON_RUN_AS_NODE=1`, `NODE_USE_SYSTEM_CA=1` y `NODE_USE_ENV_PROXY=1`. Si la persona ya tenía alguna de las dos últimas, se deja y no se borra después: `HAVIHUB_CLI_SET` lleva la lista de las que puso Havi Hub. `main.js` lo hace antes de cargar los demás módulos: los `require` de la app van después, para no pagar su carga.
- [ ] **Step 4:** En Windows y macOS, `dialog.showErrorBox('Havi Hub', …)` con "La terminal solo está disponible en Linux por ahora." y `app.exit(1)`.
- [ ] **Step 5: `text.js`.** `i18n-en.js` se carga solo en inglés. `clean` quita secuencias de escape, controles y marcas de dirección (U+202A–202E, U+2066–2069) y convierte saltos y tabuladores en un espacio. `width` cuenta grafemas (`Intl.Segmenter`): 2 columnas los anchos y los emoji.
- [ ] **Step 6: `cli/main.js`.** Lo primero, `takeStartEnv(process.env)`. Idioma: `language` de `config.json`, leído sin escribir; si es automático, el de `LC_ALL`/`LC_MESSAGES`/`LANG`. `help` imprime la tabla de comandos de la spec; un comando desconocido, código 2.
- [ ] **Step 7: Build, lint y traducciones.** La salida nueva de `build.mjs` usa los `define` de `main.js` y `minify` igual. `gen.mjs` busca `t('…')` también en `src/cli` y `src/shared`. `eslint.config.mjs`: `src/cli/**/*.js` con las reglas de `src/main`.
- [ ] **Step 8:** Las dos pruebas → PASS. `npm run build && node_modules/.bin/electron . cli help; echo $?` → la lista y `0`. `… cli nada; echo $?` → `2`. `npm run lint` limpio.
- [ ] **Step 9:** Commit: `Terminal: havihub cli starts without the browser`

---

### Task 2: El núcleo sin ventana

**Files:**
- Create: `src/cli/electron.js`, `src/cli/core.js`
- Modify: `scripts/build.mjs` (alias `electron` → `src/cli/electron.js`, solo en `dist/cli.js`), `src/main/app/events.js`, `src/main/app/away.js`, `src/main/app/state.js`
- Test: `tests/cli-electron.test.js`, `tests/cli-core.test.js`

**Interfaces:**
- Produces: `startCore({ dir }) → Promise<{ call(method, ...args), subscribe(fn: (channel, payload) => void) → off, busy() → boolean, stop() → Promise<void> }>`
- Produces: en `events.js`, `subscribe(fn) → off`; `emit` avisa a la página y a los suscritos
- Produces: `state.windowless: boolean` (falso por defecto)

- [ ] **Step 1: Pruebas que fallan**

```js
// cli-electron.test.js (HOME y XDG_* en una carpeta temporal)
assert.equal(app.getPath('appData'), path.join(home, '.config'));
app.setPath('userData', '/x'); assert.equal(app.getPath('userData'), '/x');
// 'downloads' y 'desktop' salen de user-dirs.dirs; sin él, ~/Downloads y ~/Desktop
assert.throws(() => new BrowserWindow(), { code: 'NOT_IN_TERMINAL' });
assert.throws(() => dialog.showOpenDialog(), /dialog\.showOpenDialog/);
// shell.trashItem con un `gio` falso que falla: rechaza, y el archivo sigue ahí

// cli-core.test.js (datos de make-fixtures.mjs, HAVIHUB_USER_DATA propio, mock-net)
const { instances } = await core.call('instances.list'); assert.equal(instances.length, 5);
await assert.rejects(core.call('no.existe'), { code: 'NO_METHOD' });
// console.error del núcleo llega a havihub.log y no a stdout ni stderr
// closeOnLaunch: true no cierra el proceso; Discord no recibe onRunning
// un config.json ilegible: startCore rechaza con un UserError y no escribe nada
```

- [ ] **Step 2:** Correrlas → FAIL.
- [ ] **Step 3: `electron.js`.** `require('electron')` no puede fallar al cargar los módulos: cada nombre no previsto es un objeto que lanza `NOT_IN_TERMINAL`, con su nombre completo, al usarlo. Previstos: `app` (rutas, versión, idioma, `isPackaged` según `app.asar`, `on` y `commandLine` sin efecto), `protocol.registerSchemesAsPrivileged` sin efecto, `shell` (`gio trash --`, `xdg-open`), `nativeImage.createFromPath` vacío, `Notification` con `notify-send` si existe, `safeStorage` no disponible (hasta la Tarea 10) y `net` indefinido.
- [ ] **Step 4: `core.js`.** Orden de `main.js`: `console.*` a la nada y luego `applog.install`; `env.start`, `env.settleFolders`, `curseforgeKey.install`, `AppConfig.load`, los ajustes de prueba (`HAVIHUB_PRISM_DIR`, `HAVIHUB_TEST_CF_KEY`), `state.windowless = true`, `initPrism`, `firewall.start`. A los 30 s, `engine.check()`. `busy()`: hay tareas corriendo, o un juego empezando o preparándose. `stop()`: espera la última escritura de ajustes y `sealAccounts()`.
- [ ] **Step 5:** Con `windowless`, `events.emit` no llama a bandeja, Discord ni `away`; puntos de mundos, ajustes compartidos, actividad, motor y `launchtask` siguen igual.
- [ ] **Step 6:** Las pruebas → PASS. `npm test` → todas pasan (la app no cambió).
- [ ] **Step 7:** Commit: `Terminal: the core runs with a stand-in for Electron`

---

### Task 3: Un solo dueño

**Files:**
- Create: `src/main/app/owner.js`
- Test: `tests/owner.test.js` (con procesos hijos de verdad)

**Interfaces:**
- Produces: `own(dir, kind: 'window'|'terminal') → Promise<{ owned: true, release() } | { owned: false, owner: { pid, kind, version } }>`
- Produces: `ownerOf(dir) → Promise<{ pid, kind, version } | null>` · `oldWindowOpen(dir) → boolean`
- Archivos: `<dir>/owner.lock` y `<dir>/owner.sock`, ambos 0600

- [ ] **Step 1: Pruebas que fallan**

```js
// 12 procesos llaman a own() a la vez en la misma carpeta: exactamente uno recibe owned: true
// el dueño muere con SIGKILL: el siguiente own() da owned: true
// 12 procesos a la vez sobre un bloqueo viejo: exactamente uno lo toma
// un pid reutilizado (mismo pid, otra hora de inicio) cuenta como viejo
// release() no borra el bloqueo de otro
// oldWindowOpen: SingletonLock → `${hostname}-${pid vivo}` sin owner.lock: true; con pid muerto: false
```

- [ ] **Step 2:** `node --test tests/owner.test.js` → FAIL.
- [ ] **Step 3: Implementar.** El contenido es `{ pid, started, kind, version }`, con `started` del campo 22 de `/proc/<pid>/stat`. Algoritmo, porque un `unlink` a secas deja pasar a dos:
  1. Escribir el bloqueo propio en un temporal y crearlo con `link(tmp, owner.lock)`: aparece entero o falla con `EEXIST`.
  2. Con `EEXIST`, leerlo. Si su proceso vive, no es nuestro.
  3. Si es viejo, `rename` a un nombre único y releer lo movido. Si no es el viejo que se leyó, otro se adelantó: devolverlo con `link` y volver al paso 2. Si lo es, borrarlo y volver al paso 1.
  4. Tras ganar, esperar 50 ms y releer: si no es el propio, no se ganó.
- [ ] **Step 4:** Correr la prueba 20 veces seguidas → siempre PASS.
- [ ] **Step 5:** Commit: `One owner of the data at a time`

---

### Task 4: Hablar con el dueño, y cederle el lugar a la ventana

**Files:**
- Create: `src/main/app/desk.js`, `src/cli/session.js`
- Modify: `src/main/main.js`, `src/main/app/settings-notice.js` (aviso de espera)
- Test: `tests/desk.test.js`, `tests/cli-session.test.js`; ajustar `tests/startfolders.test.js` si cambia el orden

**Interfaces:**
- Consumes: `own`, `ownerOf`, `oldWindowOpen` (Tarea 3); `startCore` (Tarea 2)
- Produces: `serve({ dir, call, subscribe, busy, onYield }) → { close() }` · `takeOver(dir, { onWait }) → Promise<lock>`, para la ventana
- Produces: `openSession({ dir, onYield }) → Promise<{ call, on(channel, fn) → off, role() → 'owner'|'client', close() }>`
- Produces: método nuevo `terminal.info` → `{ language, account: string, version, sandbox: { on, off: string[] } }`

- [ ] **Step 1: Pruebas que fallan**

```js
// un cliente recibe instances.list del dueño; los errores llegan con message, code, data e i18n
// permitido: exactamente METHODS; 'app.state', 'accounts.list' e 'instances.remove' → NOT_ALLOWED
// avisos: solo CHANNELS; 'config:changed' (lleva la clave de CurseForge) nunca llega
// una línea de más de 1 MB o que no es JSON cierra esa conexión; el dueño sigue
// el dueño cierra con una llamada pendiente: rechaza con code 'OWNER_GONE' y la llamada no se repite
// el dueño muere: de dos clientes, uno pasa a dueño y el otro a cliente suyo
// takeOver con busy() verdadero: espera; onWait se llama pasado 1 s; termina cuando busy() es falso
// SingletonLock vivo y sin dueño durante 5 s: code 'OLD_WINDOW' y nada escrito
// solo existe ~/.config/havi-hub (carpeta antigua): code 'OPEN_WINDOW_FIRST' y nada movido
```

- [ ] **Step 2:** Correrlas → FAIL.
- [ ] **Step 3: `desk.js`.** Un JSON por línea: `{id, method, args}` → `{id, ok, value | error}`; avisos `{event, payload}`; `{yield: true}` pide el lugar.
  - `METHODS`: `terminal.info`, `instances.list|get|running|launch|stop`, `content.list|cachedUpdates|checkUpdates|update`, `history.beforeUpdate`, `security.check|accept`, `sandbox.checkMods|setPerm|ackMods`, `crash.diagnose`, `logs.read`, `firewall.answer`, `tasks.list|cancel`.
  - `CHANNELS`: `tasks:update`, `instance:running`, `instances:changed`, `content:changed`, `toast`, `sandbox:netAsk`.
- [ ] **Step 4: `session.js`.** Dueño: núcleo propio más `serve`. Cliente: socket. Si el dueño desaparece, espera a que su proceso termine (hasta 10 s), luego al azar 0–150 ms, e intenta ser dueño.
- [ ] **Step 5: Ceder.** Con `busy()` falso, la terminal llama a `onYield`, suelta el bloqueo y se reemplaza a sí misma con `execve` (`HAVIHUB_CLI_RESUME`) como cliente. Así no queda ningún vigilante ni temporizador del núcleo anterior. El modo de la terminal se restaura antes.
- [ ] **Step 6: La ventana.** `takeOver` va en `whenReady`, antes de `AppConfig.load`; `env.settleFolders()` y el registro de carpetas movidas pasan justo después, porque mueven lo que la terminal podría estar usando. Luego `initPrism` y `serve`. Aviso de espera: "La terminal está terminando algo…", con un botón para salir. El bloqueo se suelta solo al terminar el proceso.
- [ ] **Step 7:** Las pruebas → PASS. `npm test` y `npm run build && npm run e2e -- close sleep welcome xdg` → pasan.
- [ ] **Step 8:** Commit: `The window and the terminal share one owner`

---

### Task 5: `/profile`, `/mods` y `/updatemods`, en una sola orden

**Files:**
- Create: `src/cli/names.js`, `src/cli/commands.js`, `src/cli/memory.js`
- Modify: `src/cli/main.js`
- Test: `tests/cli-names.test.js`, `tests/cli-commands.test.js`

**Interfaces:**
- Consumes: `openSession` (Tarea 4), `text.js` (Tarea 1)
- Produces: `rank(instances, typed) → instance[]` · `resolve(instances, typed) → { found } | { same: instance[] } | { near: instance[] }`
- Produces: `COMMANDS: { name, arg: 'profile'|null, summary: () => string, run(ctx, arg) → Promise<exitCode> }[]` · `parse(line) → { name, arg } | null`
- Produces: `ctx = { session, ui, memory, flags, signal }`; `ui = { interactive, print(line), status(text|null), ask({ title, lines, options: [{ id, label }], def }) → Promise<id|null> }`
- Produces: `memory = { profile, history, save() }` en `<dir>/terminal.json` (0600, 200 líneas como máximo)

- [ ] **Step 1: Pruebas que fallan**

```js
// names: 's' → los que empiezan por s antes que los que lo contienen; 'crafteo' halla 'Cráfteo'; empate → lastPlayed mayor
assert.deepEqual(resolve(list, 'survival 1.20.1').found.id, 'Survival 1.20.1'); // sin distinguir mayúsculas
assert.equal(resolve(list, 'surv').found, undefined); // no adivina: va en near
// dos perfiles "pvp" con carpetas pvp y pvp-1: 'pvp' → same con los dos; 'pvp-1' → found
assert.deepEqual(parse('/play Cave Dread '), { name: 'play', arg: 'Cave Dread' });
assert.equal(parse('hola'), null);

// commands, con una sesión falsa que anota las llamadas:
// updatemods: running → checkUpdates → beforeUpdate → update por cada mod, en ese orden
// updatemods con el juego abierto: code 1, ninguna escritura
// beforeUpdate falla: code 1, "No se actualizó nada", ningún content.update
// un mod falla y otro se bloquea: los demás siguen; code 1; el bloqueado muestra su enlace
// checkUpdates con errors.curseforge: dice qué servicio no respondió
// signal abortada tras el primero: tasks.cancel de la tarea en curso y no se pide el segundo
// un perfil con `broken`: /profile lo muestra con su error; los demás comandos lo rechazan
// sin perfiles: "Todavía no tienes perfiles…", code 1
```

- [ ] **Step 2:** Correrlas → FAIL.
- [ ] **Step 3: Implementar.** `resolve` compara nombre entero, luego carpeta (`id`), normalizando con NFD sin tildes y en minúsculas. En una sola orden sin nombre se usa `memory.profile`; si no hay, código 2. `/mods` no consulta internet: usa `content.cachedUpdates`. `/updatemods` muestra `item.version → versionNumber` y termina con "{n} actualizados, {m} al día".
- [ ] **Step 4:** `main.js`: una orden suelta crea un `ui` no interactivo: `print` a stdout, errores a stderr, `ask` pregunta con `readline` si hay terminal y, si no, termina con código 3.
- [ ] **Step 5:** Las pruebas → PASS. Commit: `Terminal: profiles, their mods and updating them`

---

### Task 6: `/play` y `/stop`, con los avisos de la ventana

**Files:**
- Create: `src/shared/playtexts.js`, `src/cli/play.js`
- Modify: `src/renderer/lib/sandbox.js`, `src/renderer/lib/safety.js`, `src/renderer/lib/store.jsx`, `src/renderer/dialogs/ModCheckDialog.jsx` (toman de ahí los textos, sin cambiarlos), `src/cli/commands.js`
- Test: `tests/playtexts.test.js`, `tests/cli-play.test.js`

**Interfaces:**
- Produces: `permTexts(t, perm) → { label, title, risks }`, `signTexts(t) → object`, `failedText(t, name, why) → string`, `modCheckTexts(t) → { changed, since, suspicious }` (cada uno `{ title, hint }`)
- Produces: `play(ctx, instance, { wait }) → exitCode` · `stop(ctx, instance) → exitCode` · `watchAsks(ctx) → off`

- [ ] **Step 1: Pruebas que fallan**

```js
// sin cuenta (terminal.info.account vacío): lo dice antes que nada, code 1, sin ninguna otra llamada
// orden de llamadas: terminal.info → sandbox.checkMods → security.check → instances.launch
// aislamiento apagado, o el perfil en sandbox.off: no se llama a sandbox.checkMods
// permiso: "Permitir…" muestra los riesgos y vuelve a preguntar; solo el segundo sí llama a setPerm; cualquier otra cosa, ackMods
// security.check con `suspicious`: ask con def 'no'; 'no' → sin launch, code 1; 'play' → accept con los sha1 y launch
// sin terminal y con mods cambiados: code 3, sin accept ni launch
// security.check sin respuesta en 10 s: el juego se abre igual, como en la ventana
// launch rechaza con NO_ACCOUNT o NEEDS_LOGIN: "Inicia sesión en la ventana de Havi Hub…", code 1
// instance:running { running:false, crash:{file} }: crash.diagnose, imprime title y detail; code 1
// { failed:true, why:{ kind:'incompatible', accepted:[21], have:17 } }: el mismo texto que la ventana
// wait: Ctrl+C sale con code 0 y no llama a instances.stop; { wait:false }: termina con preparing:false
// already: "{name} ya está abierto", code 0
// sandbox:netAsk → firewall.answer 'once'|'always'|'deny'; { done:true } retira la pregunta; Esc → 'deny'
// stop: pregunta antes; si aún se está preparando, no pregunta
```

- [ ] **Step 2:** Correrlas → FAIL.
- [ ] **Step 3:** Mover los textos a `playtexts.js`; la ventana los pide con su `t`. Las claves en español no cambian: `node scripts/i18n/gen.mjs` no debe dar traducciones nuevas por esto.
- [ ] **Step 4:** Implementar `play.js`. Las esperas se registran con `session.on('instance:running')` antes de `instances.launch`, para no perder un final rápido.
- [ ] **Step 5:** Las pruebas → PASS; `npm run build && npm run e2e -- crashdoctor firstplay sandbox-perms` → pasan.
- [ ] **Step 6:** Commit: `Terminal: play and stop, with the window's warnings`

---

### Task 7: `/logs`

**Files:**
- Create: `src/cli/logs.js`
- Modify: `src/cli/commands.js`
- Test: `tests/cli-logs.test.js`

**Interfaces:**
- Produces: `follow(file, onText, { every = 300 }) → stop()` · `logs(ctx, instance) → exitCode`

- [ ] **Step 1: Pruebas que fallan**

```js
// muestra las últimas 200 líneas y luego lo que se agrega
// una línea que llega en dos partes, o un carácter UTF-8 partido, sale entera y una vez
// el archivo se rehace más corto: sigue desde el principio
// '\x1b[2J' dentro de una línea no llega a la pantalla
// sin consola todavía: "{name} todavía no tiene consola", code 1
// sin terminal: imprime lo que hay y termina con 0
```

- [ ] **Step 2:** Correrlas → FAIL.
- [ ] **Step 3: Implementar.** La ruta sale de `logs.read(id, 'logs/havihub-console.log').path`, el archivo del propio Havi Hub. No se usa `logs.watch`: admite uno por perfil y le quitaría el suyo a la ventana.
- [ ] **Step 4:** PASS. Commit: `Terminal: the game's console`

---

### Task 8: La línea para escribir y la lista

**Files:**
- Create: `src/cli/editor.js`, `src/cli/complete.js`
- Test: `tests/cli-editor.test.js`, `tests/cli-complete.test.js`

**Interfaces:**
- Consumes: `COMMANDS` (Tarea 5), `rank` (Tarea 5)
- Produces: `suggest(text, { commands, instances }) → { kind: 'command'|'profile', items: { value, label, hint }[] } | null`
- Produces: `newEditor({ history }) → state` · `press(state, key, suggestions) → { state, action: null | { run: string } | 'cancel' | 'exit' }`; `state = { text, cursor, picked, menuClosed, … }`; sin dibujar ni leer nada
- `key`: lo que da `readline.emitKeypressEvents` (`{ name, ctrl, meta, sequence }`), más `{ paste: string }`

- [ ] **Step 1: Pruebas que fallan**

```js
// '/' → todos los comandos; '/p' → profile y play; '/play s' → perfiles por rank(); '/help x' → null; 'hola' → null
// Tab con '/p' marcado play → '/play '; con '/play s' → '/play Survival 1.20.1'
// Enter con '/play s' y la lista abierta → run '/play Survival 1.20.1'; tras Esc → run '/play s'
// Enter con '/pro' marcado profile (pide perfil) → '/profile ' sin ejecutar; con '/mods' → run '/mods'
// ↑↓ con lista: mueven lo marcado, dando la vuelta; sin lista: lo escrito antes, y ↓ hasta el final devuelve el borrador
// Ctrl+C con texto: lo borra; vacío: 'cancel'. Ctrl+D vacío: 'exit'
// { paste: '/play a\n/stop a\n' } → text '/play a /stop a', action null
// ← y Retroceso sobre un emoji o 'é' combinada: el grafema entero
// Ctrl+A, Ctrl+E, Ctrl+U, Ctrl+W, Inicio, Fin y Supr
```

- [ ] **Step 2:** Correrlas → FAIL.
- [ ] **Step 3:** Implementar los dos. El valor de un perfil repetido es su carpeta, con el nombre en `hint`.
- [ ] **Step 4:** PASS. Commit: `Terminal: the line to write in, and its suggestions`

---

### Task 9: La interfaz completa

**Files:**
- Create: `src/cli/screen.js`, `src/cli/shell.js`
- Modify: `src/cli/main.js`
- Test: `tests/cli-screen.test.js`, `tests/cli-shell.test.js`

**Interfaces:**
- Consumes: todo lo anterior
- Produces: `newScreen(out: { write, columns, rows }) → { print(line), live({ prompt, text, cursor, menu, status, question }), clear() }`
- Produces: `runShell({ input, output, open: () => Promise<session>, memory, resume }) → Promise<exitCode>`

- [ ] **Step 1: Pruebas que fallan** (con una pantalla simulada mínima, en la prueba, que aplica texto, `\r`, `\n`, cursor arriba y borrado)

```js
// con 20, 40 y 100 columnas: ninguna línea de la parte viva pasa de columns; un nombre de 80 letras se corta con …
// de 100 a 30 columnas con la lista abierta: tras redibujar no queda ningún resto de la lista anterior
// print() con la lista abierta: la línea queda arriba y la parte viva, entera, abajo
// la lista muestra 8 a la vez y sigue a lo marcado
// la línea para escribir aparece antes de que open() termine; '/mods\r' tecleado antes corre una vez al terminar
// open() falla con OLD_WINDOW: su texto y code 1
// Ctrl+C con un comando en marcha: aborta su signal y la interfaz sigue; dos seguidas sin nada en marcha: sale
// al salir, por error o por señal: setRawMode(false), pegado entre marcas apagado y cursor visible
// SIGHUP con una actualización en marcha: tasks.cancel y espera su final (hasta 5 s) antes de salir
// /exit con un juego abierto: imprime el recordatorio de los puntos de los mundos
// resume { mode:'shell', text:'/pl' } deja '/pl' escrito; { mode:'wait', id } sigue esperando ese juego
```

- [ ] **Step 2:** Correrlas → FAIL.
- [ ] **Step 3: Implementar.** Teclas con `readline.emitKeypressEvents` (`escapeCodeTimeout: 50`), que ya marca lo pegado con `paste-start` y `paste-end`. Sin pantalla alterna. Encabezado `Havi Hub {versión} · {cuenta} · {perfil}`. Una pregunta (`ui.ask`) ocupa el lugar de la línea para escribir hasta que se contesta.
- [ ] **Step 4:** PASS. `npm test` y `npm run lint` → limpios.
- [ ] **Step 5:** Commit: `Terminal: the whole interface`

---

### Task 10: Cuentas cifradas

**Files:**
- Create: `src/main/app/accounts-helper.js`, `src/cli/keyring.js`, `scripts/keyring-test.mjs`
- Modify: `src/main/main.js`, `src/cli/electron.js`, `.github/workflows/ci.yml`
- Test: `tests/cli-keyring.test.js`

**Interfaces:**
- Produces: `safeStorage` del sustituto: `isEncryptionAvailable()`, `getSelectedStorageBackend()`, `encryptString(text) → Buffer`, `decryptString(buf) → string`, síncronos como los de Electron
- Proceso auxiliar: `havihub --havihub-accounts=check|encrypt|decrypt --ozone-platform=headless`

- [ ] **Step 1: Pruebas que fallan** (con un ejecutable falso)

```js
// el contenido va solo por stdin: ni en argv ni en el entorno del auxiliar
// ruido antes y después de la respuesta en stdout: se ignora
// el auxiliar falla, tarda más de 30 s o responde de más: lanza, y el archivo cifrado queda intacto
// 'check' corre una vez por escritorio y versión de Electron; después sale de terminal.json
// el auxiliar no hereda ELECTRON_RUN_AS_NODE
```

- [ ] **Step 2:** Correrlas → FAIL.
- [ ] **Step 3: Implementar.** Respuesta: `HHA1`, 4 bytes de largo y el contenido. `main.js` lo atiende antes de pedir la instancia única, con `userData` en una carpeta temporal que borra al terminar: la clave de Linux depende del nombre de la app, no de esa carpeta. No muestra ventanas.
- [ ] **Step 4: Con un llavero de verdad.** `keyring-test.mjs`, dentro de `dbus-run-session` con `gnome-keyring-daemon` y `XDG_CURRENT_DESKTOP=GNOME`: lo que cifra la app normal lo abre la terminal, y al revés. Se agrega a `ci.yml`. En este PC no se corre contra el llavero de la persona. KDE queda sin prueba real: decirlo en la entrega.
- [ ] **Step 5:** PASS. Commit: `Terminal: the encrypted accounts`

---

### Task 11: De punta a punta, medidas, paquetes y guía

**Files:**
- Create: `scripts/e2e-cli.mjs`, `scripts/measure-cli.mjs`
- Modify: `LEEME.md`, `README.md`, `README.es.md`, `CONTRIBUTING.md` (mapa de carpetas), `src/renderer/lib/i18n-en.js`

**Interfaces:**
- Consumes: el programa construido; `script -qec` como terminal simulada; datos de `make-fixtures.mjs`

- [ ] **Step 1: `e2e-cli.mjs`**, con el formato `ok`/`FAIL` de los demás, en español e inglés:
  - `/pro` Tab `sur` Tab Enter elige "Survival 1.20.1", y se recuerda al volver a abrir.
  - `/updatemods` con un Sodium viejo: el archivo cambia y hay un punto nuevo en el historial.
  - `/play`: `launch.log` del motor falso tiene `--launch`; sin `ELECTRON_RUN_AS_NODE` en su entorno.
  - Un mod cambiado a mano: pregunta, y con "no" no hay línea nueva en `launch.log`.
  - Se abre la ventana con la terminal dentro: la terminal sigue y `/profile` responde a través de ella. Se cierra la ventana: la terminal vuelve a ser la dueña.
  - Códigos 0, 1, 2 y 3 en una sola orden, y salida sin secuencias de escape hacia un archivo.
- [ ] **Step 2:** `npm run build && npm run e2e -- cli` → todo `ok`.
- [ ] **Step 3: Medir.** `measure-cli.mjs` da la mediana de 10 arranques (línea para escribir y lista de perfiles) y la memoria (Pss) a los 10 s, en menos de un minuto. Con datos de prueba primero. Con los perfiles de la persona, solo `havihub cli profile` y con la ventana cerrada. Comparar con los límites y dar los números, se cumplan o no.
- [ ] **Step 4: Paquetes.** `npm run dist:linux`; `cli help` con el binario de `release/linux-unpacked`, con la AppImage y con el .deb extraído (sin instalarlo) → la lista y código 0.
- [ ] **Step 5: Guía y traducciones.** Sección "Desde la terminal" en `LEEME.md` con los comandos y los límites (Linux, `/login` en la ventana, proxy solo por variables); una línea en los README. `node scripts/i18n/gen.mjs` → `0 missing`.
- [ ] **Step 6: Todo junto.** `npm run lint`, `npm run format:check`, `npm test` y `npm run e2e` → pasan.
- [ ] **Step 7:** Commit: `Terminal: end-to-end tests, sizes and guide`
- [ ] **Step 8: A mano, con la persona.** Abrir y cerrar un juego de verdad desde la terminal. Es su cuenta y su perfil: se le pide a ella, no se hace solo.
