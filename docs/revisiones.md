# Revisiones

Qué se miró cada vez, qué se encontró y qué sigue abierto. La más nueva va primero.

## 1 de enero de 2027, segunda parte

Lo último antes de la beta.

**Seguridad**
- Un modpack con una versión rara en sus datos dejaba vacía la biblioteca entera.
- Las direcciones de un modpack solo pueden ser `http` o `https`.
- Un enlace puesto por un mod ya no puede terminar dentro del .zip para un servidor.
- Un modpack hecho para congelar Havi Hub ya no lo congela.
- Los reportes también tapan las direcciones IPv6.

**Datos**
- No se pierde nada si Havi Hub se cierra a mitad de mover, duplicar, eliminar o actualizar un perfil, ni con el disco lleno o archivos en uso.
- Un mod que necesitan varios se guarda una sola vez.

**Aislamiento**
- Linux: si Java o el motor están en una carpeta personal, un mod ya no puede leer esa carpeta. Tampoco puede cambiar por un enlace el lugar que elegiste para guardar.
- Windows: el juego no recibe contraseñas ni API keys de las variables de entorno. La pantalla completa aguanta que desconectes una pantalla, y las rutas largas funcionan.
- Windows: un mod que guarda un archivo y enseguida le cambia el nombre (Replay Mod, por ejemplo) ya no falla de vez en cuando. Havi Hub lo abría en ese mismo instante para darle permisos.

**Pantallas y textos**
- Los ajustes que casi nadie necesita están cerrados en "Para expertos".
- Un perfil sin cargador explica cómo ponerle mods.
- Los botones dicen lo que hacen, las respuestas que llegan tarde ya no cambian la pantalla y los nombres largos no se salen de su tarjeta.
- 362 textos dichos con palabras más simples, en los tres idiomas. La página web y los documentos también.

**Lo que sigue abierto**
- Falta probar en un Windows real con varias pantallas, con discos exFAT y en GNOME y KDE con una tarjeta NVIDIA.
- Si Adoptium no responde, el primer inicio no puede descargar Java y el juego no se abre.
- Un perfil compartido desde Prism puede traer sus propias librerías, y al importarlo todavía no hay un aviso.
- El AppContainer de un perfil eliminado se queda en Windows hasta que desinstalas Havi Hub.

## 1 de enero de 2027

La pregunta fue qué puede salir mal en el PC de otra persona.

| Gravedad | Qué pasaba (ya corregido) |
|---|---|
| Alta | Al mover un perfil a otro disco, el original se borraba sin asegurar que la copia estuviera escrita. Un corte de luz podía llevarse los mundos. Lo mismo al sincronizar, al volver a un punto y al actualizar un modpack entre dos discos. |
| Alta | En Windows, abrir desde un mod un archivo de fuera del perfil fallaba siempre. |
| Media | La ventana podía quedarse en blanco si su proceso se cerraba. Ahora se vuelve a dibujar en la misma página. |
| Media | `options.txt`, `servers.dat`, `level.dat`, los puntos de los mundos y otros archivos se guardaban sin esperar al disco. Un corte de luz podía dejarlos vacíos. |
| Media | Las notas de la primera versión no habrían salido, porque se buscaban por número exacto. |
| Media | En Windows, F11 no hacía nada con Sodium en Minecraft 26.3 o más nuevo. |
| Baja | Apagar el tiempo de juego en un solo perfil no contaba para "Tu año en Minecraft". |
| Baja | Con los fuegos artificiales, **Esc** no cerraba Ajustes en el diseño de Modrinth. |
| Baja | La ventana para iniciar sesión en una red seguía una redirección a una página sin cifrar. |
| Baja | En portugués, la fecha de los temas de temporada salía en español. |

También se revisaron el inicio de sesión, el actualizador, los modpacks y ZIP, las importaciones, la red local y las páginas de fuera que se ven en la app. Ahí no había nada que corregir.

Probado de verdad:

- Cerrar Havi Hub de golpe 20 veces mientras guardaba. Ningún archivo a medias (`tests/killed.test.js`).
- En Windows, instalar, actualizar con el programa abierto, cortar la actualización a la mitad y repetirla. Perfiles, mundos, mods, cuentas y skins quedaron iguales, byte a byte.
- Minecraft 1.21.1 aislado, en Linux y Windows, con dos grupos de mods: Sodium, Iris, Lithium, Flashback, Simple Voice Chat, Litematica, Xaero's Minimap, Mod Menu y AppleSkin; y ReplayMod, Distant Horizons, WorldEdit, JEI, JourneyMap, FancyMenu, Emotecraft y Essential. El aislamiento no rechazó nada.
- Minecraft 26.4.1 aislado en los dos sistemas, con Sodium, Iris, Lithium y Mod Menu.
- Que el instalador, el portable y el AppImage se actualicen solos (`scripts/selfupdate-test.mjs`).

Con 100 perfiles, 1500 capturas y 200 servidores, un perfil de 300 mods pasó de abrirse en 1,56 s a 0,80 s (`scripts/big-library.mjs`). Y con lector de pantalla, los campos y botones que no tenían nombre ahora lo tienen (`scripts/e2e-a11y.mjs`).

**Quedó abierto**
- Si una actualización en Windows se corta a la mitad, el programa puede faltar hasta que abres otra vez el instalador. Los datos no.
- Simple Voice Chat en 26.4.1 se cerró en la máquina de pruebas, que no tiene tarjeta de sonido. Falta probarlo con micrófono.
- Los instaladores de Windows siguen sin firma ([antivirus.md](antivirus.md)).
- El texto blanco sobre el naranja y el verde de los botones no llega al contraste recomendado. Arreglarlo es cambiar el color de la marca.

## 31 de diciembre de 2026

Lo que cruza el aislamiento: guardar y abrir archivos desde un mod, los videos exportados, el espacio en disco y "Tu año en Minecraft".

Antes, el cuadro "Guardar como" lo dibujaba el juego desde dentro, sin Escritorio ni Descargas. Lo fácil era darle permiso sobre esas carpetas. En vez de eso, ahora lo muestra Havi Hub desde fuera (`build/helper/havihub-sandbox.c` en Windows; `src/main/sandbox.js` y `src/main/app/gamedialogs.js` en Linux) y el juego no gana ningún permiso:

- El mod solo recibe un nombre dentro de su carpeta `exports`, o una copia de solo lectura del archivo que elegiste.
- Quien copia al destino es Havi Hub, y solo los tipos de `src/shared/exportkinds.js`. Los programas no salen.
- No se siguen enlaces, ni se entregan las carpetas de Havi Hub o del motor aunque las elijas.
- Los nombres con órdenes o con `../` se tratan como texto (`tests/sandbox.test.js`).

Corregido:

- El archivo que elegías se podía cambiar por un enlace entre la comprobación y la copia. La carpeta `exports`, igual.
- El archivo temporal de una copia (`.part`) podía pisar uno tuyo.
- Al abrir un juego, Havi Hub creía tener algo sin terminar.
- Limpiar versiones mientras se instalaba un perfil podía quitarle lo que estaba descargando.
- Un perfil abierto se podía actualizar con el juego abierto.
- Una imagen que llegaba con el reloj hacia atrás tumbaba la página de Skins.

**Quedó abierto**
- Elegir una carpeta, y no un archivo, desde un mod: en Windows sale el cuadro del juego, que solo ve su perfil. En Linux va siempre a `exports`.
- Los cuadros que un mod dibuja con Java (Swing) siguen viendo solo el perfil.
- El juego puede ver los nombres de las carpetas que llevan a su perfil, no lo que tienen dentro.

## 30 de diciembre de 2026: seguridad

Qué puede hacer un mod, un modpack, un servidor o una página con malas intenciones, con el aislamiento puesto. Se atacó el código real con piezas inofensivas, y cada fallo tiene su prueba en `tests/` o en `scripts/e2e-*.mjs`.

| Gravedad | Qué pasaba | Cómo quedó |
|---|---|---|
| Crítica | Con el juego abierto, un mod podía cambiar `mods/` por un enlace mientras Havi Hub descargaba algo, y lo que se borraba o escribía quedaba fuera del perfil | La carpeta se abre y se trabaja sobre esa misma (`gamefs.js`, `hold`) |
| Alta | Duplicar un mundo o leer un archivo del juego podía traer uno privado | Se comprueba lo que se abre después de abrirlo |
| Alta | Un `level.dat` de 60 KB hecho para eso llenaba la memoria | Hay un tope por archivo |
| Alta | La revisión antes de jugar creía lo que decía la carpeta del juego, y un mod podía hacerse pasar por Sodium | Un mod es conocido solo si sus bytes son los publicados (`knownfiles.js`) |
| Alta | La huella que usa CurseForge se puede falsificar | Se pide también el SHA-1 |
| Alta | Los paquetes de npm corrían en GitHub con permiso para cambiar `main` | Corren en un trabajo que solo puede leer |
| Media | La revisión de los mods se saltaba en silencio si tardaba | Avisa, y también se hace en las pruebas y mediciones |
| Media | En Windows, un servidor podía abrir páginas en el navegador con el texto de una expulsión | Solo cuentan las líneas que escribe el juego |
| Media | Las páginas de las redes podían abrir el navegador u ofrecer archivos sin un clic | Hace falta un clic, y no ofrecen archivos |
| Media | Una carpeta permitida con escritura podía ser la del programa de Havi Hub | Solo se da para leer |
| Media | Se instalaba solo cualquier motor con un número menor que el probado | Solo el probado |
| Media | "Copiar todo" y `logs.zip` no tapaban la clave de sesión, y un perfil compartido llevaba volcados de memoria | Todo pasa por el mismo filtro, y los volcados no salen |

El aislamiento de Linux resistió todos los intentos.

**Lo que no se puede cerrar**
- La sesión de Minecraft: el juego la necesita, y un mod dentro de él puede usarla mientras juegas.
- En Windows, el portapapeles y el proxy de otro perfil ([guía de uso](../LEEME.md), Aislamiento).
- Si alguien se hiciera con las cuentas de Prism Launcher en GitHub y cambiara los archivos de la versión ya probada, Havi Hub no lo sabría: el SHA-256 con el que se compara sale del mismo sitio.

## 10 de diciembre de 2026

Los 26 commits desde la 1.0.0, sobre todo lo que toca el aislamiento. El problema estaba en lo que Havi Hub hacía desde fuera con archivos que el juego sí puede escribir. Se probó con un "java" falso haciendo de mod.

| Gravedad | Qué pasaba | Cómo quedó |
|---|---|---|
| Crítica | En Linux, un mod convertía el log de la consola en un enlace a `~/.bashrc` y Havi Hub escribía ahí las líneas del mod: código fuera del aislamiento | La consola se guarda fuera de la carpeta del juego |
| Alta | Un mod compartido entre perfiles era el mismo archivo para todos. Si el juego lo cambiaba, llegaba a los demás y a las instalaciones nuevas | El juego solo puede leerlos, y se comprueba su SHA-1 antes de usarlos |
| Media | El diagnóstico, los logs y el .zip para un servidor seguían enlaces y podían llevar archivos privados | Ya no siguen enlaces |
| Media | Guardar `options.txt` podía sobrescribir el archivo al que apuntaba un enlace | No lo sigue, y lo avisa |
| Baja-media | El diagnóstico llevaba comandos, variables y argumentos sin tapar | Se tapan |
| Baja | Carrera al abrir archivos desde el juego en Linux, y una ruta mal comparada en los logs | Corregido |
| Diseño | Descargas se podía leer sin pedirlo, y en Windows quedaban permisos al desinstalar | Viene apagada, y los permisos se quitan |

De ahí salió la regla que sigue vigente: la carpeta del juego no es de confianza, y todo lo que Havi Hub lee o escribe en ella pasa por `src/main/util/gamefs.js`.

**Quedó abierto:** en Linux, el juego comparte con el sistema la red, X11 y, sin PipeWire, el sonido. Aislar la red del todo rompería el multijugador local. Está explicado en la guía de uso y en [SECURITY.md](../SECURITY.md).

## 20 de noviembre de 2026: la 1.0.0

La primera, de todo el repositorio y comparando con Prism Launcher.

- **Alta.** Un modpack con `../` en el nombre de un archivo podía borrar fuera de su carpeta (`safepath.js`). Ese mismo arreglo rechazaba después archivos buenos en Windows, y también se corrigió.
- **Media.** Un `.mrpack` con direcciones `file:` copiaba archivos del PC al importarse. El motor se instalaba en cualquier versión nueva de Prism, a veces sin comprobar su SHA-256. Volver a un motor anterior podía borrar cuentas.
- **Baja-media.** Un .zip de Prism traía comandos de inicio sin mostrarlos, y al exportar un perfil salían los tuyos.
- **Funciones.** Las descargas de CurseForge con redirección fallaban siempre, y los perfiles nuevos perdían las opciones y teclas de Havi Hub porque su `options.txt` no tenía la línea `version:`.
- **Publicación.** Una rama se fusionaba en `main` sin pasar las pruebas.

De lo que faltaba frente a Prism, desde entonces se pueden actualizar modpacks e importar de ATLauncher, FTB App y Technic. Siguen sin estar el editor de componentes y macOS. Havi Hub depende también de detalles de Prism que no están documentados, y por eso cada versión nueva suya se prueba con `scripts/engine-smoke.mjs` antes de subir `TESTED_VERSION`.
