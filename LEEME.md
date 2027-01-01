# Guía de uso de Havi Hub

Havi Hub es un launcher de Minecraft Java para Windows y Linux, gratis y sin anuncios. Puede verse como la app de **CurseForge** o como la de **Modrinth**: eliges al principio y cambias cuando quieras (punto 3).

Tiene su propia carpeta de perfiles, cuentas y skins. El juego lo abre **Prism Launcher**, que Havi Hub descarga solo de sus versiones oficiales y que aquí aparece como "el motor". No tienes que instalarlo. Si ya lo usas, puedes sincronizar tus perfiles con él (punto 11).

---

## 1. Requisitos

- **Windows 10 u 11** o **Linux**, de 64 bits.
- Una cuenta de Microsoft que tenga Minecraft Java Edition.
- Internet la primera vez, para descargar el motor (unos 45 MB).

## 2. Instalar o actualizar

### Windows

1. Descarga `HaviHub-<versión>-Setup.exe` y ábrelo. Si sale "Windows protegió su PC", presiona **Más información** → **Ejecutar de todas formas**.
2. Elige la carpeta (o deja la que propone, `%LOCALAPPDATA%\Programs\havihub`) y presiona **Instalar**. No hacen falta permisos de administrador.

Para actualizar a mano, abre el instalador nuevo encima. Si Havi Hub está abierto, el instalador te avisa y lo cierra. Tus perfiles, cuentas y ajustes se quedan.

También puedes usarlo sin instalar: `HaviHub-<versión>-portable.exe` es un solo archivo, y `HaviHub-<versión>-win-x64.zip` se extrae y se abre con **Havi Hub.exe**.

La versión que tienes está en **Ajustes**, abajo a la izquierda (por ejemplo, **"v. 1.7.3 · instalada"**). En los nombres de los archivos, `<versión>` es ese número.

### Linux: AppImage (sirve en cualquier distribución)

1. Descarga `HaviHub-<versión>-linux-x86_64.AppImage`.
2. Dale permiso para abrirse: clic derecho → **Propiedades** → **Permisos** → **"Permitir ejecutar el archivo como un programa"**. En la terminal:
   ```
   chmod +x HaviHub-<versión>-linux-x86_64.AppImage
   ```
3. Ábrelo con doble clic. Se agrega solo a tu menú de aplicaciones (`~/.local/share/applications/havihub.desktop`). Si lo cambias de carpeta, ábrelo una vez ahí y el menú se corrige.

> **Si no abre y dice algo de FUSE o `libfuse.so.2`**, instala FUSE 2:
> - Ubuntu 24.04 o más nuevo: `sudo apt install libfuse2t64`
> - Ubuntu 22.04 y Debian: `sudo apt install libfuse2`
> - Fedora: `sudo dnf install fuse-libs`
> - Arch: `sudo pacman -S fuse2`

Para que lo tengan todos los usuarios del PC: **Ajustes → Launcher → Menú de aplicaciones → Instalar para todos**. Pide la contraseña de administrador, copia Havi Hub a `/opt/havihub` y lo agrega a `/usr/share/applications`. Esa copia no se actualiza sola: repite el paso con cada versión nueva.

### Linux: paquete .deb (Ubuntu, Debian, Mint, Pop!_OS)

Descarga `HaviHub-<versión>-linux-amd64.deb` y, en una terminal en esa carpeta:

```
sudo apt install ./HaviHub-<versión>-linux-amd64.deb
```

Queda en `/opt/havihub` y en el menú de aplicaciones de todos los usuarios. Se desinstala con `sudo apt remove havihub`.

### Actualizar Havi Hub

Al abrirse y cada 6 horas, Havi Hub mira en GitHub si hay una versión nueva. Si la hay, te pregunta: **Actualizar** o **Ahora no**.

Con **Actualizar** la descarga, comprueba su suma SHA-256, la instala y vuelve a abrirse. Si algo falla, sigues con la que tenías. Con **Ahora no** te pregunta otra vez en unos días. Nunca pregunta ni instala nada mientras juegas.

En **Ajustes → Launcher** puedes apagar el aviso (entonces no se conecta para buscar) o usar **Buscar actualización**.

- El portable y el AppImage se actualizan ahí mismo y **conservan el nombre del archivo**, aunque diga una versión anterior. Así no se rompen los accesos directos. Tienen que estar en una carpeta donde puedas escribir.
- Con el `.deb`, tu sistema te pide la contraseña.
- Con el `.zip` de Windows, la ventana te lleva a la descarga y lo descomprimes tú.

El motor también se actualiza solo, hasta la última versión que se probó con tu Havi Hub. Si estás jugando, el cambio espera a que cierres el juego. En **Ajustes → Launcher** puedes apagarlo, buscar una versión a mano o volver a una anterior con **Cambiar versión…**. La última que usabas queda guardada y no necesita internet.

### Desinstalar (Windows)

**Configuración → Aplicaciones → Aplicaciones instaladas** (en Windows 10, **Aplicaciones y características**) → **Havi Hub** → **Desinstalar**.

Se borran la aplicación y el motor. Tus perfiles, mundos, cuentas y ajustes se quedan en `%APPDATA%\havihub`. Si quieres borrar todo, elimina esa carpeta.

## 3. La primera vez que lo abres

1. Presiona **Empezar** y elige el diseño.
2. Si en tu PC no hay ningún Minecraft descargado, Havi Hub descarga una vez sus archivos desde Mojang (unos 30 MB). De ahí salen el logo, los bloques y las skins que ves en la aplicación. Sin internet puedes presionar **Entrar sin esperar**, y se usan dibujos propios.
3. Si ya tienes perfiles, empieza un tutorial corto. Si no, te pregunta cómo quieres empezar. El tutorial queda en **Ayuda**.

| Diseño | Cómo se ve |
|---|---|
| **Estilo CurseForge** | Pestañas arriba (Mis perfiles, Descubrir, Explorar, Servidores, Capturas, Skins) y la barra de juegos a la izquierda |
| **Estilo Modrinth** | Una barra de íconos a la izquierda con tus perfiles recientes, la página en un panel redondeado y, a la derecha, tu cuenta, tus descargas y las **redes de Havikun** |

Los dos hacen lo mismo. Para cambiar: **Ajustes → Temas → Diseño**. Al cambiar se pone el tema original de ese diseño, y después puedes elegir otro en **Temas predefinidos**.

**Si usas el diseño Modrinth:**

- **Inicio** es el botón ▶ de arriba a la izquierda. Ahí está **Volver a jugar** y tu **Biblioteca**.
- En un perfil, la flechita junto a **Jugar** elige mundo o servidor, el engranaje abre sus opciones y **⋮** tiene lo demás. Las pestañas son **Contenido**, **Mundos**, **Capturas**, **Consola** y **Avanzado** (con **Rendimiento**, **Historial** y **Seguridad**).
- **Ajustes** es el engranaje de abajo a la izquierda. Se cierra con la **X** o con **Esc**.
- Tu cuenta está abajo a la izquierda y en **Jugando como**. Las descargas, en la flechita de arriba a la derecha.

Las redes de Havikun en Inicio no se conectan a YouTube, Twitch ni Linktree hasta que abres una. En **Ajustes → Privacidad** puedes cargarlas siempre u ocultarlas.

## 4. Traer tus perfiles de otro launcher

Sirve con CurseForge, Modrinth, Prism Launcher, ATLauncher, la FTB App y Technic, y puedes traer de varios a la vez.

1. Ve a **Importar → Desde otro launcher…** (en CurseForge, **Mis perfiles → Importar**; en Modrinth, **Inicio → Biblioteca → Importar**).
2. Marca los launchers. Los que Havi Hub encontró vienen marcados. Si alguno está en otro lugar, usa **"¿Tu … está en otra carpeta?"**.
3. Presiona **Elegir perfiles** y marca los que quieras. Si ya tienes uno con el mismo nombre, viene sin marcar.
4. Revisa qué más traer: los grupos, los archivos del juego ya descargados (el primer inicio es mucho más rápido) y, de Prism Launcher, las cuentas, las skins y los ajustes.
5. Presiona **Importar**.

Los perfiles se copian con sus mundos, mods, imagen, tiempo jugado y ajustes de inicio (memoria, Java, argumentos, variables, resolución y comandos). Los originales no se tocan, salvo que con Prism Launcher elijas **Mover en vez de copiar**: es más rápido, pero los perfiles salen de allá.

Si un perfil trae comandos, o variables o argumentos que cargan otros programas, Havi Hub te los muestra antes. Puedes importarlo con ellos o sin ellos.

Algunos detalles:

- Los mods de CurseForge y Modrinth se pueden seguir actualizando desde Havi Hub.
- De la app de Modrinth se traen también sus ajustes generales. La de CurseForge no los guarda en un archivo que otros programas puedan leer, y de ella solo vienen los de cada perfil.
- De ATLauncher, los mods desactivados siguen desactivados. De Technic vienen los modpacks ya descargados.

**Si cierras Havi Hub a mitad de una importación, instalación o descarga**, te pregunta si quieres **Seguir aquí**, **Seguir en segundo plano** (si lo usas junto al reloj) o **Detener y cerrar**, que borra lo que quedó a medias. Mover carpetas no se puede cortar: en ese caso espera a que termine y se cierra.

## 5. Jugar

En el diseño CurseForge, pasa el mouse sobre un perfil y aparece **Jugar**. En Modrinth aparece **▶** sobre la tarjeta. La **flecha** de al lado muestra tus mundos y servidores para entrar directo a uno.

### Versiones antiguas y de prueba

Al crear un perfil, arriba de la lista de versiones eliges **Estables**, **Snapshots**, **Antiguas** (alpha y beta, de 2009 a 2011) o **Todas**. Las de prueba pueden dañar mundos. Las antiguas no aceptan mods.

### Java y memoria

En **Ajustes → Java y memoria** está lo que usan todos los perfiles: la memoria, la versión de Java y, en Linux, GameMode, MangoHud, la tarjeta de video dedicada y Zink. Al final, cerrado en **Para expertos**, están los argumentos de Java, los comandos, las variables de entorno y las librerías (GLFW y OpenAL del sistema).

Un perfil puede tener los suyos en **Opciones del perfil → Java y memoria** o **Avanzado**.

### Variables de entorno

Sirven, por ejemplo, para usar la tarjeta NVIDIA en una laptop con Linux.

1. Clic derecho en el perfil (o **⋮**) → **Opciones del perfil** → **Avanzado** → **Para expertos**.
2. En **Variables de entorno**, activa **Personalizado** y presiona **Agregar variable**. Escribe el nombre y el valor: `__NV_PRIME_RENDER_OFFLOAD` = `1`.
3. Presiona **Guardar**. Se usan la próxima vez que abras el perfil.

Las de todos los perfiles están en **Ajustes → Java y memoria → Para expertos**. Un perfil con **Personalizado** usa las suyas en lugar de esas. El nombre no puede llevar espacios ni `=`.

### Aislamiento

Un mod puede hacer lo mismo que cualquier programa de tu PC. Con el aislamiento solo ve la carpeta de su perfil y lo que tú permitas. No puede leer tus cuentas guardadas, tus navegadores, Discord, tus contraseñas ni los otros perfiles.

Viene activado en todos los perfiles. Se cambia en **Ajustes → Privacidad → Aislamiento del juego**:

- **Limitar la memoria y el procesador que usa el juego** (activado). Evita que un mod que falla, o uno que mina criptomonedas, deje sin recursos al resto del PC. El juego puede usar la memoria que le das a Java, la mitad más y 2 GB extra; todos los núcleos menos uno (si tienes 3 o más); y hasta 4096 procesos e hilos en Linux o 256 procesos en Windows. En Linux usa systemd: si no lo hay, el juego se abre sin límites y la consola lo avisa.
- **Permitir leer la carpeta Descargas** (apagado). Para instalar mapas, resource packs o schematics desde ahí. Si sueltas un resource pack en la ventana del juego no hace falta: Havi Hub te pregunta si lo copia.
- **Otras carpetas permitidas.** Para un mod que necesita archivos de fuera de su perfil. Las de Havi Hub, con tus cuentas y ajustes, no se pueden agregar.

Si un mod no funciona aislado y confías en él, quítaselo solo a ese perfil: **Opciones del perfil → Aislamiento → Aislar el juego del resto del PC**. Havi Hub te avisa antes de los riesgos.

El aislamiento es una capa más, no una garantía. Descarga mods solo de sitios confiables. Si no se puede usar, el juego no se abre sin él: Havi Hub te dice qué falta.

**La sesión con la que juegas.** El juego la necesita para entrar a los servidores, y un mod la puede tomar aunque esté aislado. Podría entrar a servidores como tú o cambiar tu nombre y tu skin. Si te pasa, quita el mod: esa sesión deja de servir sola en un día como máximo. Si jugaste sin aislamiento, cambia también la contraseña de tu cuenta de Microsoft.

#### Internet

Hay tres opciones, para todos los perfiles en **Ajustes → Privacidad** o para uno en **Opciones del perfil → Aislamiento → Red**:

- **Internet completo**, la normal.
- **Solo servidores y LAN, sin páginas web.** El juego entra a servidores y partidas LAN, y lo de Minecraft (sesión, skins, Realms) pasa solo hacia Mojang y Microsoft. Si algo pide otra web, como el resource pack de un servidor, Havi Hub te pregunta: **Bloquear**, **Permitir esta vez** o **Permitir siempre en este perfil**. Sin respuesta en un minuto, se bloquea. Después de 3 sitios sin permitir en una partida, los demás se bloquean sin preguntar.
- **Sin red.** No hay servidores ni skins.

Lo que se pidió y lo que permitiste está en la pestaña **Avanzado → Seguridad** del perfil.

La segunda opción cierra los puertos de la web (80, 443, 8080 y otros). Frena a la mayoría de los mods que descargan cosas o mandan tus datos a un sitio, no a uno hecho para saltársela: el DNS y los sitios que usan el puerto de un servidor siguen pasando. En Linux necesita Linux 6.7 o más nuevo y Python 3, y tampoco alcanza al tráfico UDP. En Windows usa el Firewall de Windows y la primera vez pide permiso de administrador. Puedes prepararlo para todos los perfiles de una vez al elegirlo en Ajustes.

#### Micrófono, cámara y USB

El juego aislado no los puede usar. Se dan a cada perfil, uno por uno, en **Opciones del perfil → Aislamiento**, y antes ves lo que podría hacer con eso un mod malicioso. En Windows se pueden dar el micrófono y la cámara. En Linux también el USB, los discos, la pantalla y el portapapeles, y la identidad del PC.

**Simple Voice Chat** y **Plasmo Voice** usan el micrófono sin que hagas nada. Havi Hub comprueba que el archivo sea el mismo que está publicado en Modrinth o CurseForge, no solo el nombre. Si instalas otro mod que usa algo bloqueado, te avisa y eliges si se lo permites.

#### Guardar y abrir archivos desde un mod

Con Flashback, Replay Mod, Axiom y parecidos no hace falta dar permisos. Cuando el mod pregunta dónde guardar o qué abrir, sale el cuadro de tu sistema con tus carpetas de siempre. Lo muestra Havi Hub desde fuera: el mod no ve tus carpetas, solo recibe una copia del archivo que elijas.

Lo que guarda llega unos segundos después. Si el mod guarda sin preguntar, Havi Hub lo copia a **Videos/Havi Hub/(nombre del perfil)** y te avisa. Sirve para videos, imágenes, sonidos, schematics, modelos, datos y `.zip`, nunca para programas. Se apaga en **Ajustes → Privacidad → Dejar que los mods guarden y abran archivos**.

#### Lo que bloquea por dentro

Un perfil no se abre aislado, y Havi Hub te dice dónde quitarlo, si tiene:

- argumentos de Java que cargan código que no es un mod: `-javaagent`, `-agentpath`, `-agentlib`, `-Xbootclasspath`, también dentro de `JAVA_TOOL_OPTIONS`, `_JAVA_OPTIONS` o `JDK_JAVA_OPTIONS`;
- variables que cambian el propio aislamiento: `INST_ID`, `INST_DIR`; en Linux, `LD_PRELOAD` o `LD_LIBRARY_PATH` con algo que no sea del sistema; en Windows, `SystemRoot`, `windir`, `COR_PROFILER`…

El juego tampoco recibe las variables que parecen contraseñas (`TOKEN`, `SECRET`, `PASSWORD`, `API_KEY`…) ni el agente de SSH. Con **Sin red** no puede abrir enlaces en tu navegador, y con **Solo servidores y LAN** abre los de Mojang, Microsoft y los sitios que permitas.

Cada perfil tiene su propio aislamiento. Los archivos que comparten varios perfiles se pueden leer, no cambiar. Havi Hub no confía en lo que hay en la carpeta del juego: un enlace puesto por un mod no lo lleva a leer ni a escribir fuera del perfil.

Con Forge y NeoForge hay un paso que se hace fuera del aislamiento, la primera vez que se abre una versión: su instalador prepara los archivos del juego. Havi Hub comprueba ese instalador y no carga ningún mod. Si el perfil trae su propia versión de esos archivos, no lo hace. En Windows puede que tengas que abrir el perfil una segunda vez, y te lo avisa.

#### En Linux

Hace falta **bubblewrap**. El `.deb` lo instala solo. Con el AppImage:

- Ubuntu, Debian, Mint, Pop!_OS: `sudo apt install bubblewrap`
- Arch, CachyOS, Manjaro, EndeavourOS, SteamOS: `sudo pacman -S bubblewrap`
- Fedora, Nobara: `sudo dnf install bubblewrap` (Bazzite y otros atómicos ya lo traen)
- openSUSE: `sudo zypper install bubblewrap`

Algunos Debian y Ubuntu con AppArmor estricto no dejan usarlo, y Havi Hub te avisa. En esos sistemas el AppImage también abre sin la protección de Chromium los videos y redes que se ven dentro de Havi Hub. Con el `.deb` no pasa.

Conecta el control, y abre Discord si quieres que muestre a qué juegas, antes de abrir el juego: lo que llega después no lo ve.

El juego ve una carpeta personal vacía que se borra al cerrarlo. Guarda lo que hagas con un mod dentro de la carpeta del juego. Corre sin privilegios, con un filtro *seccomp*, y no ve los demás procesos, tu teclado ni los datos de tus discos. Hay cosas que no se pueden cerrar del todo:

- **X11 y Xwayland.** Un programa con acceso a la pantalla puede ver lo que escribes en otras ventanas X11 y escribir en ellas. Minecraft suele usar Xwayland aunque estés en Wayland. Si juegas con mods que no conoces, no dejes terminales abiertas.
- **Wayland.** En escritorios con *security-context-v1* (como Hyprland), el juego no puede leer el portapapeles en segundo plano, capturar la pantalla ni escribir en otras ventanas. Si el tuyo no lo tiene, la consola lo avisa. Necesita Python 3.
- **Red.** Con internet, el juego también llega a los servicios abiertos en tu PC (localhost) y, en algunas distribuciones, al bus de sesión (D-Bus). Con **Sin red** no.
- **Sonido.** Con PipeWire, cada juego tiene su propio servidor de sonido, que no graba si el perfil no tiene el micrófono. Con PulseAudio usa el de tu escritorio, micrófono incluido.

#### En Windows

- El juego no puede conectarse a un servidor abierto en tu mismo PC (localhost) ni mostrar tu actividad en Discord. Una página que sirva el juego, como el mapa web de un mod, tampoco se abre en ese PC. Con **Solo servidores y LAN** sí, por el permiso que necesita para hablar con Havi Hub.
- Puede ver los nombres de las carpetas que llevan a su perfil, no lo que tienen dentro.
- **El portapapeles no se puede bloquear.** Un mod podría leer lo que copias o cambiarlo, por ejemplo la dirección de una billetera de criptomonedas. Con mods que no conoces, no copies contraseñas mientras juegas y revisa lo que pegas.
- Las carpetas, capturas y enlaces que abre el juego los abre Havi Hub por él. No abre una carpeta que tenga un acceso directo o un `desktop.ini` hacia otro PC. Si es tuya, ábrela tú.
- Si usas Replay Mod, pon ffmpeg en la carpeta del juego (`ffmpeg\bin\ffmpeg.exe`). Uno instalado en otra parte no lo puede leer.
- Con **Solo servidores y LAN**, cada perfil tiene dos reglas en el Firewall de Windows (grupo "Havi Hub"). Si el firewall está apagado o faltan, el juego no se abre. Deja Havi Hub abierto mientras juegas, aunque sea junto al reloj: si lo cierras, el juego pierde la conexión con Mojang, aunque los servidores siguen. Al desinstalar, las reglas quedan. Se borran en **Firewall de Windows con seguridad avanzada → Reglas de salida**.

### Medir el rendimiento de un perfil

La pestaña **Avanzado → Rendimiento** sirve para comparar dos modpacks, un mod más o uno menos, dos versiones de Java u otros ajustes. Cierra antes los juegos que tengas abiertos.

- **Estándar** es igual en todos los perfiles. Havi Hub crea un mundo con una semilla fija, de día y sin lluvia, con 150 animales en un corral, y la cámara vuela hacia el este generando terreno. Calienta 10 segundos y mide 60. Después cierra el juego y borra el mundo. Necesita Minecraft 1.14 o más nuevo. Los mods que cambian el terreno (Biomes O' Plenty, Terralith…) también cambian la prueba.
- **Libre** mide lo que hagas tú. Empieza **Al entrar en un mundo** o **Cuando yo diga**, que también sirve en un servidor, pero ahí solo hay FPS. Eliges cuánto calienta, cuánto dura y un nombre. Para que se pueda comparar, haz siempre lo mismo en el mismo lugar. **Terminar y guardar** corta antes.

La tarjeta **Java, memoria, argumentos y variables** deja cambiar eso sin salir de la pestaña. La Java que elijas se queda aunque Minecraft pida otra (por ejemplo, la 21 en 1.20.1), salvo que sea demasiado antigua.

Cada resultado guarda los FPS (promedio, mediana, mínimo, 1% y 5% más lentos), MSPT, TPS, memoria, recolector de basura y CPU, segundo a segundo. También la Java, los argumentos, los mods, los shaders, los ajustes de video y los datos del PC. Marca dos o más para verlos lado a lado, con las diferencias señaladas. El porcentaje compara con el primero que marcaste.

Los resultados se quedan en tu PC, en la carpeta `benchmarks`. Hace falta **Java 9 o más nuevo**. Minecraft 1.17 en adelante ya la usa; en versiones más viejas, elige una Java más nueva en el perfil si el juego la acepta.

### Si el juego se cierra por un error

Havi Hub vuelve al frente y abre el log con el error. Si entiende qué pasó, lo explica en **Por qué se cerró** y muchas veces trae un botón que lo arregla:

| Qué pasó | Qué puedes hacer |
|---|---|
| A un mod le falta otro | **Buscar** el que falta |
| Un mod es para otra versión de Minecraft o para otro cargador, pide otra versión de otro mod, o chocó con uno | **Otra versión**, o **Desactivarlo** |
| Dos mods no funcionan juntos, o uno está dos veces | **Desactivar** uno |
| Un mod busca algo que otro mod, o el juego, no tiene en esa versión | **Otra versión** de cualquiera de los dos |
| Al juego le faltó memoria | **Darle** más, sin pasar de lo que tu PC puede dar |
| A tu PC no le quedaba memoria, o le diste al juego más de la que tienes | **Darle** menos, o cerrar otros programas |
| El perfil necesita otra Java | **Buscar la mejor Java** |
| El archivo de ajustes de un mod está dañado | **Quitar el archivo** (va a la papelera y el mod crea otro) |
| El driver de la tarjeta de video falta, falló o no llega a lo que pide el juego | Te dice qué instalar o qué bajar |
| Otro programa se metió en el juego (Discord, Steam, MSI Afterburner…) | Te dice cuál |
| No queda espacio en el disco, o el mundo ya está abierto en otro juego | Te dice qué hacer |
| Lo causa una criatura o un bloque del mundo | Te da las coordenadas, y puedes **Desactivar** su mod |
| Uno o varios mods aparecen en el error | Te los muestra como sospechosos |

Desactivar un mod no lo borra. Si Havi Hub no entiende el error, puedes subir el log con un clic para pedir ayuda.

**Si el juego no llega a abrirse**, el aviso trae **Ver consola**. Los logs de Havi Hub y del motor están en **Consola → Logs guardados → Ver logs recientes → Del launcher**, con tus cuentas, contraseñas y usuario tapados.

Hay dos casos que Havi Hub arregla solo:

- Si la Java elegida no acepta un argumento (como `-XX:+UseCompactObjectHeaders` en Java 17), lo quita de ese perfil y te dice cuál fue. Vuelve a abrirlo.
- Algunos mods dejan el juego abierto sin ventana después de salir, y el siguiente perfil no abre. Havi Hub lo cierra al minuto, o a los 20 segundos si presionas **Jugar** en otro. Solo toca los que ya dijeron en su log que salían.

### Buscar el mod que cierra el juego

Si no sabes qué mod es, el aviso del error trae **Buscar el mod culpable**. También está en **Avanzado → Rendimiento → Pruebas automáticas**. Elige si se cierra **al abrir** o **al entrar en un mundo** y no toques el mouse ni el teclado.

Havi Hub abre el juego varias veces, desactivando la mitad de los mods en cada intento, hasta que queda uno. Con 200 mods son unas 9 pruebas. Al terminar, el perfil queda como estaba y puedes desactivar el mod.

Ahí mismo están **Qué mods bajan los FPS**, que mide el perfil con y sin cada mod que elijas, y **La mejor Java para este perfil**, que prueba las que tienes con G1, ZGC y Shenandoah y se queda con la que da menos tirones.

### El historial del perfil

En **Avanzado → Historial** está cómo era el perfil antes de cada partida, de cada actualización y de cada prueba automática: sus mods, resource packs, shaders y ajustes. Los mundos no van aquí, tienen sus propios puntos.

Abre un punto para ver qué cambiaría y presiona **Volver a este punto** (con el juego cerrado). Lo que tenías se guarda antes como otro punto, por si quieres deshacerlo. **Guardar un punto** crea uno con nombre, que no se borra solo. De los automáticos quedan los 40 más recientes.

Se guardan en la carpeta `havihub-history` de los datos del motor.

### Puntos de restauración de un mundo

Cada vez que cierras el juego, Havi Hub guarda un punto de los mundos que jugaste, si cambiaron. En la pestaña **Mundos**, el botón del reloj abre la lista:

- **Volver a este punto** deja el mundo como estaba. El de ahora se guarda antes como otro punto y va a la papelera. El aviso trae **Deshacer**.
- **⋮ → Abrir como mundo aparte** lo agrega a tu lista sin tocar el actual. Sirve para sacar algo de ahí.
- **Guardar un punto** crea uno cuando quieras, por ejemplo antes de pelear contra el dragón.

El primer punto ocupa más o menos lo que el mundo. Los siguientes, solo lo que cambió. De los automáticos quedan los 5 más recientes de cada mundo; los tuyos y los que tienen nombre no se borran solos. Los mundos de más de 2 GB solo guardan puntos cuando lo pides.

Están en `havihub-worlds`, fuera de la carpeta del juego, y ningún mod los puede tocar. Se apagan con **Guardar un punto al cerrar el juego**, abajo en la lista.

### Revisión de los mods antes de jugar

Al presionar **Jugar**, Havi Hub te avisa si encuentra:

- un mod de Modrinth o CurseForge que ya no es el archivo que se descargó (así se propagan virus como fractureiser);
- un mod de origen desconocido que cambió desde la última partida;
- un mod que no está en ninguno de los dos sitios y cuyo código hace cosas de malware, como descargar y ejecutar código, usar un webhook de Discord o buscar contraseñas;
- un mod que no está en ninguno de los dos y usa tu sesión y la red. Algunos mods buenos lo hacen.

Puedes elegir **No jugar**, **Ver el historial** o **Jugar igual**, que no vuelve a preguntar por esos archivos. Si la revisión tarda más de 10 segundos, también puedes esperar o jugar. No es un antivirus: mira el código sin ejecutarlo, y un mod hecho para esconderse puede pasar.

En **Avanzado → Seguridad** está la lista de mods que no vienen de esos sitios y lo que se ve en su código. También **Vigilar lo que hacen los mods**, que anota qué archivos usa cada uno, a qué se conecta y qué programas abre. Viene activado, necesita Java 14 o más nuevo y casi no gasta. Se ve después de cada partida y se queda en tu PC. Para todos los perfiles se cambia en **Ajustes → Privacidad**.

### Un perfil para un servidor con mods

En **Servidores → Mis servidores → Perfil para un servidor con mods**, escribe la dirección y presiona **Buscar mods**. Havi Hub le pregunta al servidor qué versión, cargador y mods usa, y los busca en Modrinth y CurseForge. Revisa los que encontró y presiona **Crear el perfil**.

Solo funciona con servidores de Forge que publican su lista de mods (hasta la 1.20). Los de NeoForge recientes y los de Fabric no dicen cuáles usan.

### Pasar un perfil a otro PC de tu red

1. En el PC que lo tiene: **⋮ → Compartir perfil → Red local → Compartir**. Sale un código de 6 números.
2. En el otro: **Biblioteca → Importar → Desde la red local…**, elige el perfil, escribe el código y presiona **Recibir**.

Van el perfil y sus mods, sin los comandos, la Java, las variables, tus notas ni tu cuenta. El mismo código sirve para varias personas. Se deja de compartir media hora después del último que lo recibió, a las 4 horas como máximo, o tras 30 códigos incorrectos (5 por PC).

El perfil viaja sin cifrar: hazlo solo en redes en las que confíes. Si no aparece, presiona **Actualizar** y revisa que los dos PC estén en la misma red y que el firewall deje pasar a Havi Hub.

### Exportar los logs para pedir ayuda

**Ajustes → Avanzado → Información de diagnóstico → Exportar diagnóstico (.zip)**. Lleva los logs de Havi Hub, del motor y de los perfiles que jugaste hace poco, los ajustes de esos perfiles (sin notas, comandos ni valores de variables) y los datos de tu PC (sistema, CPU, RAM y tarjeta de video).

Antes se tapan contraseñas, tokens, nombres de cuenta, tu usuario, correos e IP. Lo mismo pasa al copiar un log, crear `logs.zip` o subirlo a mclo.gs, donde lo puede leer quien tenga el enlace. De todas formas revísalo antes de publicarlo, porque un mod puede escribir cualquier cosa en sus logs.

### Acceso directo a un perfil

Clic derecho en el perfil (o **⋮**) → **Crear acceso directo**. Queda en el escritorio con su nombre y su ícono (en Linux, también en el menú de aplicaciones). Al abrirlo se abre Havi Hub y el juego empieza solo.

En algunos escritorios de Linux la primera vez tienes que elegir **Confiar y ejecutar** o **Permitir ejecutar**.

### Desde la terminal (Linux)

`havihub cli` abre Havi Hub dentro de la terminal, con los mismos perfiles, cuentas y ajustes. Con el AppImage: `./HaviHub-<versión>-linux-x86_64.AppImage cli`.

Escribe `/` para ver los comandos. **Tab** completa, **Enter** ejecuta y **Esc** cierra la lista. La barra es opcional.

| Comando | Qué hace |
|---|---|
| `/profile [perfil]` | Elige un perfil y lo recuerda. Sin nombre, sale la lista |
| `/mods [perfil]` | Sus mods, y las versiones nuevas que ya se conocen |
| `/updatemods [perfil]` | Guarda un punto en el historial y actualiza sus mods, menos los fijados |
| `/play [perfil]` | Abre el juego. Sin nombre, el último que jugaste o elegiste |
| `/stop [perfil]` | Cierra el juego, preguntando antes |
| `/logs [perfil]` | La consola del juego en vivo. **Esc** vuelve |
| `/help` y `/exit` | La lista de comandos, y salir |

Si dos perfiles se llaman igual, escribe la carpeta del que quieres con una barra al final (`/play pvp-1/`). **Ctrl+C** detiene lo que esté en marcha; dos veces seguidas sin nada en marcha, sale. Puedes tener la ventana abierta a la vez.

También sirve en un script: `havihub cli updatemods "Mi perfil"`. `havihub cli play "Mi perfil"` espera a que cierres el juego, y con `--no-wait` termina en cuanto abre. Devuelve `0` si salió bien, `1` si falló, `2` si la orden está mal escrita y `3` si había que contestar algo y no había quién.

Iniciar sesión, crear perfiles y bajar los mods que CurseForge solo deja descargar desde su página se hace en la ventana. El proxy que usa es el de `HTTPS_PROXY` y `HTTP_PROXY`.

### Duplicar o eliminar un perfil

**⋮ → Duplicar como…** hace una copia con otro nombre.

**⋮ → Eliminar perfil** lo borra **para siempre**, con sus mundos, mods y capturas. No va a la papelera, y por eso antes te muestra lo que se pierde. En la biblioteca puedes seleccionar varios.

Si quieres guardar un mundo, haz antes una copia en la pestaña **Mundos**. Esas copias, y las que hace el juego con "Hacer copia de seguridad", pasan a la carpeta `havihub-world-copies` de tus datos. Las que se hacen solas antes de actualizar sí se borran.

### Buscar un ajuste y ver tu año

- **Ajustes** tiene un buscador: escribe "memoria" o "idioma" y te lleva ahí.
- Con clic derecho en el ícono junto al reloj (en Windows, también en la barra de tareas) están tus últimos perfiles.
- **⋮ → Tu año en Minecraft** muestra tus horas, tu perfil favorito, tus rachas y tu día más jugado. Se calcula en tu PC. Lo de antes de usar Havi Hub sale de los logs del juego. Si no quieres que se anote el tiempo de juego, se apaga en **Ajustes → Privacidad**.

### Liberar espacio en el disco

**Ajustes → Descargas → Espacio en disco → Ver qué ocupa espacio** muestra cuánto ocupa cada perfil. Desde ahí puedes quitar los logs de hace más de dos semanas y las versiones de Java y del juego que ningún perfil usa. Si después hacen falta, se descargan solas.

### Qué hace la X de la ventana

Cierra Havi Hub. Si prefieres que se quede junto al reloj: **Ajustes → Launcher → Comportamiento → Al cerrar con la X, dejar Havi Hub abierto junto al reloj**. Vuelve con un clic en su ícono, y para salir del todo es clic derecho → **Salir de Havi Hub**.

### Qué hace Havi Hub al iniciar el juego

En **Ajustes → Launcher → Comportamiento → Al iniciar el juego** eliges:

- **Sigue abierto**.
- **Se minimiza** y vuelve cuando cierras el juego. En Hyprland, Sway, niri y otros escritorios en mosaico se esconde junto al reloj, porque ahí no se minimiza.
- **Se esconde junto al reloj hasta que cierres el juego**. No sale en Alt+Tab ni en la barra de tareas. En Windows, si no ves su ícono, abre la flechita **^**.
- **Se cierra**. Si algo se está descargando, cuando termine.

Después de un minuto escondido le deja su memoria al juego (unos 130 MB). Al volver tarda un segundo. Se apaga con **Liberar memoria mientras está escondido junto al reloj**.

El motor prepara y abre Minecraft sin mostrar ventanas. Si tiene que preguntar algo, lo hace Havi Hub: sin internet abre el juego sin conexión, y si tu sesión expiró te pide iniciarla. En un Windows sin los componentes de Visual C++, o con otra versión del motor, alguna ventana puede asomar un instante.

La primera partida de un perfil es la más lenta, porque descarga el juego y revisa cada mod. Cuánto tardó cada paso está en `havihub.log`, en las líneas que empiezan por `[start]`. Lo que tarda con la ventana de Minecraft ya abierta son los mods cargando.

## 6. Los mods, shaders y demás de un perfil

El botón **Vista** cambia entre **Mosaico**, **Tabla** (con columnas que se ordenan) y **Lista**, para todos los perfiles. Lo que tiene una actualización sale siempre arriba. Si haces clic en el nombre de un mod se abre su página, con la descripción, las versiones y la galería.

### Cambiar de versión

1. En la fila del mod, presiona **⇄**, o **⋮ → Cambiar versión…**
2. Elige una de las versiones que funcionan con tu perfil. **Mostrar incompatibles** las muestra todas. A la derecha están sus notas de cambios.
3. Presiona **Cambiar a …**.

La que tienes dice **Actual** y la que usabas antes de actualizar, **Anterior**. Después de una actualización, la fila muestra **"Antes: 1.2.3"**: haz clic ahí para volver a esa.

### Actualizar los mods

**Actualizar todo** abre la lista de lo que tiene versión nueva, todo marcado. Desmarca lo que no quieras tocar. **Ver** abre las notas de cambios de cada uno.

Para hacerlo en todos tus perfiles: **⋮** (arriba, en la biblioteca) → **Actualizar los mods de todos…**. Antes de tocar cada perfil se guarda un punto en su historial. Los mods fijados no cambian, los perfiles abiertos se saltan y los modpacks vienen sin marcar, porque conviene actualizarlos enteros.

### Actualizar un modpack

Los modpacks no se actualizan solos. Cuando sale una versión nueva para tu misma versión de Minecraft, arriba del perfil aparece **Actualizar modpack**. Con **⋮ → Actualizar modpack…** puedes elegir cualquier otra, también una anterior o la misma para reinstalarla.

Antes de cambiar nada, **Qué cambia** te muestra qué mods llegan, cuáles tienen versión nueva, cuáles se quitan y cuáles agregaste tú. Cierra el juego y presiona **Actualizar a …**.

- **Se queda** lo que agregaste tú, los mods que fijaste, los que desactivaste (siguen desactivados), lo que dejaste fuera al instalarlo, tus mundos, tu `options.txt` y tu lista de servidores. Si tenías otra versión de un mod que el modpack trae, entra la del modpack, salvo que la hayas fijado.
- Lo que se reemplaza o se quita queda en `.havihub-pack-backup`, dentro del perfil. La copia de la vez anterior, en `.havihub-pack-backup.old`.
- Todo se descarga aparte primero. Si algo falla o cierras Havi Hub a la mitad, el perfil queda como estaba.
- Si sale **Faltan archivos de este perfil**, presiona **Recuperar archivos**. Viene de una actualización que no terminó en una versión anterior de Havi Hub.

### Archivos compartidos entre perfiles

Si varios perfiles tienen el mismo mod, resource pack o shader, se guarda una sola vez y no se vuelve a descargar. Viene activado y funciona entre perfiles del mismo disco. En otro disco o en una memoria USB, cada uno guarda su copia.

En **Ajustes → Descargas → Archivos compartidos entre perfiles** ves cuánto espacio ahorras. Ahí puedes **Juntar archivos repetidos** de antes, **Vaciar caché** y elegir el tamaño de la **Caché de archivos sin usar**, que guarda lo que quitas por si lo reinstalas. Si lo apagas, tus perfiles siguen igual.

### Un resource pack o shader en todos tus perfiles

Clic derecho en él → **Poner en todos los perfiles**. Llega a los que tienes y a los que crees después, sin ocupar más espacio, y en la lista lleva la marca **En todos**. Si un perfil ya tenía un archivo con ese nombre, se queda con el suyo.

Si lo eliminas de un perfil, no vuelve ahí. Para deshacerlo del todo, **Dejar solo en este perfil** lo quita de los demás y lo manda a la papelera.

### Carpetas para ordenar

Clic derecho en un mod → **Mover a carpeta…** y ponle un nombre, por ejemplo *Rendimiento*. También puedes seleccionar varios, o arrastrarlos sobre una carpeta. Las carpetas salen arriba de la lista. Con clic derecho en una la renombras o la quitas, y lo que tenía se queda en el perfil.

Son solo para verlos ordenados: los archivos no se mueven.

### Mods que otros necesitan

Si un mod necesita otros, se instalan con él. En la lista llevan la etiqueta **Dependencia**, y al pasar el mouse ves quién los usa. Si intentas eliminar uno, Havi Hub te avisa qué mods pueden dejar de abrir.

Cuando ya nadie los necesita dicen **Sin usar**. El filtro **Dependencias sin usar** los muestra juntos, y al eliminar un mod te pregunta si quitas también los suyos.

### Pasar un perfil a otra versión de Minecraft

**⋮ → Opciones del perfil → Versión y cargador**, elige la versión y presiona **Guardar**. Antes de cambiar, ves qué mods funcionan en la nueva (se actualizan), cuáles todavía no tienen versión (se desactivan) y cuáles no se pudieron revisar. **Cambiar igual** sigue adelante. Si te arrepientes, vuelve atrás en el historial.

## 7. Agregar mods, resource packs, shaders, data packs y mapas

1. Abre un perfil → **Agregar contenido** (en Modrinth, **Explorar contenido**).
2. Presiona **Instalar**. Havi Hub elige la versión que corresponde.
3. Para volver: la **X** de arriba a la derecha en CurseForge, la flecha **←** en Modrinth.

Los filtros del perfil vienen puestos y se pueden quitar. **Restablecer filtros** los devuelve.

| Tipo | Filtros que vienen puestos |
|---|---|
| **Mods** | La versión exacta del perfil y su cargador |
| **Data packs** | La versión exacta del perfil |
| **Shaders** | Ninguno de versión. Necesitan un perfil con cargador (Iris, Oculus u OptiFine) |
| **Resource packs** | Ninguno: los antiguos también funcionan |
| **Mapas** | La versión del perfil o anteriores |

Lo que no sirve en el perfil dice **No compatible**, y al pasar el mouse explica por qué. **Ocultar ya descargados** saca de la lista lo que ya tienes.

**Un perfil vanilla no acepta mods ni shaders**, porque necesitan un cargador como Fabric o Forge. Presiona **Poner mods** en el perfil para agregarle uno. Tus mundos quedan como están.

### Desde Descubrir, sin abrir un perfil

Presiona **Instalar** y elige uno de tus perfiles. Abajo están los que no sirven, con el motivo. Si no sirve ninguno, **Crear un perfil compatible** hace uno con la versión y el cargador correctos.

### Agregar archivos que ya descargaste

Arrastra los archivos a la ventana con el perfil abierto, o usa **Agregar archivos…**. Cada uno va a su sitio. Con un data pack te pregunta en qué mundo. Un modpack se importa como perfil nuevo, y si es un `.zip` o una carpeta con mods adentro, te ofrece sacarlos.

Si algo no va a funcionar en ese perfil, te lo dice. También puedes copiarlos a mano en `mods`, `resourcepacks` o `shaderpacks` con **Abrir carpeta**. Si dejas un mod donde el juego no lo busca, sale un aviso con **Mover a mods**. Con el juego abierto, los mods nuevos cargan la próxima vez.

### Mods que su autor solo deja descargar desde CurseForge

Algunos autores no permiten que otros programas descarguen sus archivos. Havi Hub hace esto:

1. Busca el mismo archivo en Modrinth, comparándolo byte por byte. Si está, lo baja de ahí.
2. Si no está, abre la página de descarga de CurseForge en una ventana. Empieza sola en unos segundos. Si te pide algo, como confirmar que no eres un robot, hazlo ahí.
3. Con **Usar mi navegador** lo descargas tú, y Havi Hub lo encuentra en tu carpeta Descargas y lo instala.

Si un modpack trae varios, ves el avance (**"2 de 5 listos"**) y puedes detenerlo y seguir después. Todo esto se cambia en **Ajustes → Descargas → Mods que CurseForge no deja descargar**.

### ¿No sabes qué jugar?

En **Descubrir → Modpacks**, la tarjeta **¿Qué quiero jugar?** te pregunta qué te gusta hacer, cómo es tu PC y si juegas solo o con amigos. Después te muestra modpacks que van con eso y por qué. Si tu PC es de gama baja, los livianos salen primero.

### Qué tan conocido es un proyecto

Al explorar, cada resultado tiene un escudo con uno, dos o tres puntos. Cuenta cuánta gente lo usa, si se actualiza seguido y hace cuánto existe: **Confianza alta**, **Confianza media** o **Poco conocido**. No es un aviso, solo ayuda a elegir entre dos mods parecidos. Modrinth y CurseForge revisan todo lo que publican.

### No volver a ver un proyecto

Clic derecho → **No mostrar más**. Desaparece de todas las listas, también del otro sitio si está en los dos. Para devolverlo: **Ajustes → Addons → Proyectos ocultos → Mostrar de nuevo**.

### Avisos de los mods

Algunos mods llevan una etiqueta: **Telemetría** (envía datos tuyos), **Anuncios**, **Usa mucho procesador**, **Usa mucha memoria**, **Incompatible**, **Puede dañar mundos**, **Abandonado** o **Hay que configurarlo**. Haz clic para leerla y **Ver la fuente**. Son información, no impiden instalar nada.

Los modpacks también pueden llevarlas, como **Le faltan mods** (hay que descargar algunos aparte) o **Modpack inflado** (trae muchos que no son para lo que promete). En la página de un modpack ves además los avisos de los mods que trae, y en la pestaña **Contenido**, la lista completa. En un perfil, las etiquetas de arriba dicen cuántos de sus mods tienen cada aviso.

Están escritos a mano en [`src/shared/mod-notes.json`](src/shared/mod-notes.json). Havi Hub trae una copia y busca una más nueva en GitHub una vez al día.

**Proponer un aviso.** Está en la página de cada mod y modpack, y en el menú **⋮** del perfil. Eliges el tipo, escribes qué pasa y pegas la fuente: el código del mod, su política de privacidad o un reporte en su GitHub. En un mod es obligatoria. En un modpack puede ir sin ella, porque a veces solo se ve al abrirlo. Después lo guardas, lo copias o lo propones en GitHub, donde lo lees antes de enviarlo. En tu PC se ve con borde discontinuo y dice **Escrito por ti**.

**Avisos detectados en tu PC.** Con **Vigilar lo que hacen los mods** activado, al terminar cada partida Havi Hub mira lo que hizo cada mod:

- se conectó a una web que no es de Minecraft ni de Microsoft: **Telemetría**;
- se conectó a Modrinth, CurseForge o GitHub (suele ser para buscar actualizaciones), o a otro puerto: **Aviso**;
- usó archivos de fuera de la carpeta del juego o abrió un programa: **Aviso**;
- su código tiene señales graves: **Malware**.

Pueden ser normales para ese mod. Además, lo anotado se guarda en la carpeta del juego, y un mod hecho para engañar puede esconderse o culpar a otro. Por eso quedan en revisión en **Ajustes → Privacidad → Avisos en tu PC**. **Descartar** los quita para siempre, **Copiar para la lista** los deja listos para `mod-notes.json` y **Proponer en GitHub** abre un reporte. Nada se envía solo.

**Exportar todo (.zip)…**, en la misma sección, guarda esos avisos (`mod-notes.json` y `server-notes.json`), los mods de tus perfiles con lo que hizo cada uno (`mods.json`), tus modpacks (`modpacks.json`) y un `LEEME.txt` que los explica. Tu carpeta personal sale como `~` y tu usuario como `<usuario>`. No van los nombres de tus perfiles ni las direcciones de tu red.

Este es el formato, por si quieres agregar uno a la lista con un pull request:

```json
{
  "name": "Nombre del mod",
  "match": { "modrinth": ["id", "slug"], "curseforge": ["id", "slug"], "modId": ["id del archivo"] },
  "notes": [
    {
      "kind": "telemetry",
      "severity": "warn",
      "text": { "es": "Qué hace, en una o dos frases.", "en": "What it does, in a sentence or two." },
      "evidence": "https://enlace-a-la-prueba"
    }
  ]
}
```

- `kind`: `malware`, `corruption`, `telemetry`, `ads`, `incompatible` (con `"with": ["otro mod"]`), `missingMods`, `bloated`, `cpu`, `memory`, `abandoned`, `needsConfig` u `other`.
- `severity`: `danger` (rojo), `warn` (amarillo) o `info`.
- `hosts` (opcional): los servidores a los que el aviso explica que se conecta el mod, como `["data-v2.polyfrost.org"]`. Sus conexiones a ellos, y a sus subdominios, ya no salen como avisos detectados.
- Sube `version` en uno cada vez que cambies la lista. Havi Hub solo toma una con un número mayor.

## 8. Grupos

En el diseño CurseForge, cada grupo es un mosaico con las imágenes de sus perfiles. Para ponerle otra, **⋮** del grupo (**⋯** en Modrinth) → **Cambiar imagen…**. **Quitar imagen** vuelve a las de antes.

**Para mover un perfil a otro grupo**, arrástralo encima. También puedes soltarlo en la barra **"Suelta para mover"** que aparece abajo. Ahí, **Mis perfiles (sin grupo)** lo saca del grupo.

**Para ordenarlos a tu gusto**, suelta uno sobre otro: queda antes o después, según la mitad donde lo sueltes. El orden pasa a **Personalizado** y el aviso trae **Deshacer**. En Modrinth, si el otro perfil es de otro grupo, también pasa a ese grupo.

## 9. Íconos de tus perfiles

Clic derecho en el perfil → **Cambiar ícono…**. Elige un fondo y un símbolo, o presiona **Aleatorio**. Hay más de 400 bloques, objetos y criaturas de Minecraft. El ícono también se ve en Prism Launcher.

Con **Usar una imagen propia…** puedes recortarla o encajarla. Una imagen cuadrada se guarda igual, byte por byte, hasta 3840 × 3840. Si la recortas, queda al tamaño real del recorte y sin comprimir.

Las texturas salen del Minecraft que tienes descargado. El instalador de Havi Hub no trae nada de Mojang.

## 10. Compartir un perfil con tus amigos

Clic derecho en el perfil → **Compartir perfil**. Primero eliges para quién es:

| Para | Archivo | Cómo se abre |
|---|---|---|
| **CurseForge** | .zip | **Importar**, junto a **Crear perfil** |
| **FTB App** | .zip | **Importar** |
| **Modrinth** | .mrpack | **Crear instancia → Desde archivo** |
| **ATLauncher** | .mrpack | **Instancias → Importar** |
| **Prism Launcher** o Havi Hub | .zip | Es una copia del perfil |
| **Technic** | .zip | Technic no abre archivos. Súbelo a la nube y publícalo en technicpack.net con **Crear modpack**. El .zip ya trae lo que necesita para Fabric, Quilt, Forge o NeoForge |

En los archivos para CurseForge, sus mods, resource packs y shaders van como enlaces y pesa poco. Lo demás va dentro.

**Servidor** saca solo lo que necesita un servidor. Havi Hub deja fuera los mods que son solo para tu juego (shaders, minimapas, menús…), según lo que dicen el mod, Modrinth y CurseForge. Los que nadie aclara dicen **Sin confirmar** y van incluidos. Puedes cambiar cualquiera. El .zip trae la configuración y un `LEEME-SERVIDOR.txt` con el cargador y la versión que hay que instalar.

**Red local** lo pasa a otro PC de tu red con un código (punto 5).

En **Qué incluir** marcas lo que va: mods, resource packs, shaders, ajustes, configuración de los mods, servidores y mundos. Con **Elegir** escoges uno por uno. Los mundos vienen sin marcar porque pueden pesar bastante.

> Los códigos de perfil de CurseForge solo los crea su aplicación, y duran 7 días. Si quieres uno, importa ahí el `.zip` y usa su **Compartir perfil**.

## 11. Sincronizar perfiles con otros launchers

Es **experimental**: guarda antes una copia de los mundos que te importen.

Un perfil sincronizado usa la misma carpeta en todos los launchers, con los mismos mundos, mods y ajustes. Cada launcher conserva sus cuentas y su configuración. Todo está en **Ajustes → Launcher → Sincronizar perfiles…**

### Con Prism Launcher (todos a la vez)

1. En la parte de **Prism Launcher**, presiona **Compartir**. Si no lo encuentra, usa **Elegir carpeta…**.
2. Marca los perfiles de Havi Hub que pasan a la carpeta compartida. Los demás quedan guardados y vuelven si dejas de compartir.
3. Presiona **Compartir perfiles**.

No abras el mismo perfil en los dos a la vez. Con **Dejar de compartir**, los perfiles compartidos se quedan en Prism Launcher.

### Con CurseForge y Modrinth (uno por uno)

Cierra antes CurseForge y la app de Modrinth. La ventana tiene tres listas:

- **Parecen el mismo perfil**: tienen el mismo nombre, versión y cargador. Marca los que quieras juntar, elige cuál pone los mods y ajustes y presiona **Sincronizar**. Los mundos, capturas y resource packs de todos se juntan. No se borra nada: lo que no cabe queda en una copia dentro de la carpeta compartida.
- **Perfiles de CurseForge y Modrinth**: **Traer a Havi Hub sincronizado** lo agrega sin copiarlo.
- **Sincronizados**: **Dejar de sincronizar** le devuelve a ese launcher su propia copia completa.

Para que un perfil de Havi Hub aparezca en uno de ellos, crea allá uno con la misma versión y cargador y únelos aquí.

Estos perfiles están en `%APPDATA%\havihub\launcher\synced` en Windows y `~/.local/share/havihub/launcher/synced` en Linux. Desinstalar Havi Hub no los borra. Si borras uno en un launcher, los demás lo conservan.

## 12. Capturas y videos

En **Capturas** están las de todos tus perfiles (F2 en el juego), por día. Arriba se filtran por perfil, grupo, versión y fecha.

Haz clic en una para verla en grande y muévete con **← →**. Arriba están **Copiar**, **Carpeta**, **Abrir**, **Eliminar** (o la tecla **Supr**) y **Cerrar** (**Esc**). El nombre del perfil te lleva a él.

Los videos que exportas con Flashback, Replay Mod y otros mods también salen ahí y en la pestaña **Capturas** de su perfil. Los formatos que Havi Hub no sabe mostrar se abren en tu reproductor.

## 13. Servidores

### Descubrir servidores

En **Servidores → Descubrir** están primero los más conocidos (Hypixel, CubeCraft, UniversoCraft, LibreCraft y otros) y después los de Modrinth. En español, los de habla hispana van antes.

Cada uno muestra sus jugadores y el ping desde tu PC. Los de Modrinth también dicen región, categorías, modpack y cuántas veces se jugó en 2 semanas. Haz clic en uno para ver su ficha y copiar la dirección. Los conocidos no dicen versión, región ni categorías: si filtras por eso, no salen.

**Jugar** te pregunta con qué perfil entrar, o crea uno con la versión del servidor. Si usa un modpack, lo instala. Antes de empezar te dice qué va a hacer. **+** lo agrega a la lista de un perfil sin abrir el juego.

Las direcciones pueden cambiar. Si un servidor lleva días sin conexión, mira su página web.

En **Mis servidores** están los que guardaste en todos tus perfiles, para entrar, editarlos o quitarlos.

### Avisos de los servidores

Igual que los mods, algunos servidores llevan etiquetas: **Estafa**, **Pagar para ganar**, **Apuestas** (cajas o ruletas con dinero real), **Pide tus datos**, **No verifica cuentas**, **Muchos tramposos**, **Mala moderación**, **Anuncios**, **Necesita un mod**, **Cerrado** o **Aviso**. Con uno grave, en rojo, te pregunta antes de entrar.

Salen de la lista escrita a mano en [`src/shared/server-notes.json`](src/shared/server-notes.json), donde cada aviso necesita una fuente, y de lo que el servidor dice de sí mismo en Modrinth: si marca que no pide cuenta premium, sale **No verifica cuentas**.

El ícono de etiqueta de cada servidor abre **Proponer un aviso**, que funciona como el de los mods. La propuesta lleva la dirección del servidor. El formato:

```json
{
  "name": "Nombre del servidor",
  "match": { "address": ["ejemplo.net"], "modrinth": ["id o slug de su página"] },
  "notes": [
    {
      "kind": "payToWin",
      "severity": "warn",
      "text": { "es": "Qué pasa, en una o dos frases.", "en": "What happens, in a sentence or two." },
      "evidence": "https://enlace-a-la-prueba"
    }
  ]
}
```

- `address`: un dominio vale también para sus subdominios y puertos (`ejemplo.net` cubre `mc.ejemplo.net:25566`). Una IP solo vale para ella misma.
- `kind`: `scam`, `payToWin`, `gambling`, `privacy`, `noAuth`, `cheating`, `moderation`, `ads`, `needsMod`, `closed` u `other`.
- `severity` y `version`, como en la lista de los mods.

## 14. Temas

En **Ajustes → Temas** están el diseño, los temas predefinidos, tus propios colores y el **Tamaño de la interfaz**, que se aplica al soltar el control. **OLED** pone negro puro donde no hay contenido, para pantallas OLED. En el diseño Modrinth se llama **Modrinth OLED**.

### Temas de temporada

Se ponen solos en su fecha, en los dos diseños.

| Tema | Cuándo | Qué trae |
|---|---|---|
| **Halloween** | 25 de octubre al 1 de noviembre | Calabazas y murciélagos de Minecraft, la luna del juego, un paisaje de bloques y sustos ocultos |
| **Navidad** | 1 al 26 de diciembre | Luces, la nevada de Minecraft, un trineo con renos y pinos nevados |
| **Año Nuevo** | 27 de diciembre al 2 de enero | Cuenta regresiva, el reloj de Minecraft con tu hora y fuegos artificiales a las 00:00. Si estabas jugando, te esperan hasta las 6 de la mañana |

Cada uno se apaga en **Ajustes → Temas → Temas de temporada**. Ahí también se cambia la opacidad del fondo de abajo y de la nieve.

Si eliges un tema o un color durante una temporada, se queda el tuyo. Siguen la nieve, las luces y los fuegos artificiales, pero no el paisaje. Para volver, **Volver al tema de Navidad** (o de Halloween, o de Año Nuevo), arriba de los temas predefinidos.

Los sonidos de los fuegos artificiales son los del juego si lo tienes descargado, y si no, otros parecidos. También hay una forma de ver cada temporada antes de tiempo. Está a la vista.

**Sobre los sustos de Halloween:** una figura salta a la pantalla, con un sonido fuerte y la imagen parpadeando. Si tienes epilepsia fotosensible, un problema del corazón o ansiedad, apágalos. Cuando empieza la semana, y antes de cualquier susto, sale un aviso con **Desactivar los sustos**. Son raros: 1 posibilidad en 40 al abrir Havi Hub y 1 en 1.500 con cada clic, como máximo una vez al día y nunca con **Reducir animaciones**. Se prueban o se apagan en **Temas de temporada → Sustos ocultos**.

## 15. Teclas de Minecraft

En **Ajustes → Minecraft → Teclas** están todas las del menú de Controles del juego. Haz clic en una y presiona la nueva. También sirven los botones del mouse, incluidos los laterales. **Esc** la deja sin asignar. Si se repite, sale un **⚠** rojo, y el ícono del reloj la devuelve a la de Minecraft.

Los perfiles nuevos las usan solos. Para los que ya tienes, **Aplicar las teclas a todos los perfiles**, con el juego cerrado. Para uno solo, **Opciones del perfil → Opciones del juego → Controles → Usar mis controles**: cambia las teclas de Minecraft, la sensibilidad, el mouse invertido y el salto automático. Las teclas de los mods se quedan como están.

Sirve también en versiones antiguas (1.12 y anteriores).

## 16. Cuentas

### Agregar una cuenta de Microsoft

1. Abre tu cuenta → **Agregar cuenta** → **Iniciar sesión con Microsoft**.
2. Inicia sesión en la ventana que se abre. La cuenta aparece sola.

**Para hacerlo en otro navegador o en el celular**, no copies la dirección de esa página, porque en otro lado Microsoft responde *"The application is a first party application…"*. Abre **microsoft.com/link** y escribe el código que muestra la ventana.

Si importaste tus cuentas de Prism Launcher, tienen que iniciar sesión una vez. Havi Hub te lo pide al jugar, o puedes hacerlo antes en **Ajustes → Cuentas**.

**Tus sesiones van cifradas** mientras no hay un juego abierto, con la protección de tu usuario en Windows o el llavero en Linux (GNOME Keyring, KWallet). Una copia de la carpeta no las lleva. Mientras juegas, el motor las necesita sin cifrar. Se apaga en **Ajustes → Privacidad → Cuentas**. Si tu sistema no tiene esa protección, o usas otra carpeta de datos, se guardan sin cifrar.

### Cuenta offline

Sirve para jugar sin internet, en LAN o en servidores en modo offline. Para agregarla ya tienes que tener en Havi Hub una cuenta de Microsoft con Minecraft.

Abre tu cuenta → **Agregar cuenta offline** y escribe un nombre de 3 a 16 caracteres, con letras, números y guion bajo. Después elígela en el menú de tu cuenta.

No entra a servidores que verifican la cuenta. Si existe un jugador con ese nombre, en Havi Hub ves su skin, pero Minecraft no carga skins para las cuentas offline.

### Usar tu propia aplicación de Microsoft

Havi Hub inicia sesión con su propia aplicación, aprobada por Mojang. Por eso la página de permisos dice **Havi Hub**, y ese nombre sale en la lista de aplicaciones con acceso a tu cuenta, donde puedes quitárselo. Si prefieres usar una tuya:

1. Regístrala en **Microsoft Entra (Azure) → Registros de aplicaciones → Nuevo registro**, con cuentas personales de Microsoft.
2. Pide a Mojang que la apruebe, con el formulario de su página de ayuda. Puede tardar varios días, y sin eso no funciona.
3. Copia su **Id. de aplicación (cliente)** en **Ajustes → Avanzado → Para expertos → Inicio de sesión de Microsoft** y presiona **Guardar**.
4. Vuelve a agregar tus cuentas de Microsoft.

Para volver a la de Havi Hub, deja el campo vacío.

## 17. CurseForge y su API key

Normalmente no tienes que hacer nada: las versiones publicadas ya traen una. Lo dice en **Ajustes → Addons → API key de CurseForge**.

Solo necesitas la tuya si compilaste Havi Hub o usas una versión de prueba que no la trae. Sin ella puedes buscar en CurseForge, pero no descargar. La búsqueda pasa entonces por Curse Tools (api.curse.tools) o, si no responde, por MCIM (mod.mcimirror.top), dos servicios de la comunidad que no son de CurseForge. Se apagan ahí mismo.

La tuya es gratis:

1. Entra a https://console.curseforge.com/ e inicia sesión. Si te pide crear una organización, cualquier nombre sirve.
2. En **API Keys**, copia la tuya (empieza con `$2a$10$…`).
3. Pégala en **Ajustes → Addons → API key de CurseForge** y presiona **Guardar**.

## 18. Skins

En **Skins** ves la tuya parada sobre bloques de pasto, al tamaño real del juego. Arrastra para girar la cámara y usa la rueda para acercarte. El botón del **sol** cambia el cielo y el de **animación** la hace caminar o correr.

Las que agregas quedan en una lista, y la que tienes puesta dice **En uso**. Si la cambiaste en el juego o en minecraft.net, también se agrega. Debajo están las **Skins por defecto** de Minecraft (Steve, Alex, Ari, Efe, Kai, Makena, Noor, Sunny y Zuri). Elige una y presiona **Aplicar**.

## 19. Preguntas frecuentes

**¿Dónde quedan mis perfiles?**
- Windows: los perfiles en `%APPDATA%\havihub\launcher`, el motor en `%LOCALAPPDATA%\havihub\engine` y la aplicación en `%LOCALAPPDATA%\Programs\havihub`, o donde elegiste instalarla.
- Linux: los perfiles en `~/.local/share/havihub/launcher`, el motor en `~/.local/share/havihub/engine`, los ajustes en `~/.config/havihub` y la caché en `~/.cache/havihub`.

Si compartes los perfiles con Prism Launcher, están en su carpeta.

**Mi antivirus o Windows dice que Havi Hub es peligroso. ¿Lo es?**
No. Les pasa a los programas nuevos que todavía no tienen firma digital. Descárgalo solo de la [página oficial](https://havihub.github.io/) o de su GitHub, y si quieres estar seguro compara la suma SHA-256 con la de `SHA256SUMS.txt`. En el aviso azul de Windows: **Más información → Ejecutar de todas formas**. Si tu antivirus lo borra, no hace falta que lo apagues: [cuéntamelo aquí](https://github.com/havihub/HaviHub/issues/new/choose) y dime cuál es. El instalador da menos problemas que el portable.

**¿Cambiar de diseño borra algo?**
No. Tus perfiles, grupos, cuentas y ajustes son los mismos en los dos.

**¿Por qué no me aparecen mods en un perfil?**
Si es vanilla, presiona **Poner mods**. Si ya tiene cargador, solo salen los que tienen versión para esa versión exacta de Minecraft.

**No encuentro Havi Hub en el menú de aplicaciones de Linux.**
Abre el AppImage una vez y revisa **Ajustes → Launcher → Menú de aplicaciones → Mostrar Havi Hub en mi menú de aplicaciones**. En algunos escritorios no sale hasta que cierras sesión y vuelves a entrar.

**¿Puedo desinstalar Prism Launcher?**
Sí, después de importar. Si compartes tus perfiles con él no, porque están en su carpeta.

**No puedo aplicar mi skin.**
El permiso para cambiarla dura 24 horas. Juega una vez o usa **Renovar sesión**.

**No me sale el tema de Halloween, Navidad o Año Nuevo.**
Revisa que esté encendido en **Ajustes → Temas → Temas de temporada** y que tu PC tenga bien la fecha.

**¿Dónde reporto un error o propongo algo?**
En los [issues de GitHub](https://github.com/havihub/HaviHub/issues/new/choose). Si el problema es con el juego, sube el log desde la **Consola** del perfil y pega el enlace. Los problemas de seguridad se reportan en privado, como dice la [política de seguridad](https://github.com/havihub/HaviHub/security/policy).

**¿Qué es `havihub-windows.exe` en el Administrador de tareas?**
Es lo que pone el nombre y el logo de Havi Hub en las ventanas del motor. Se cierra solo cuando dejas de jugar.

## 20. Compilar desde el código

Necesitas [Node.js](https://nodejs.org) 22 o superior. En la carpeta del código:

```
npm install
npm start            # abrirlo
npm test             # las pruebas
npm run dist:win     # instalador, portable y .zip, en release/ (también desde Linux)
npm run dist:linux   # AppImage y .deb, en release/ (en Linux)
```

El ayudante de ventanas de Windows se compila con Zig (`pip install ziglang` y `npm run build:helper`). `npm run dist:win` lo hace solo si falta. Para incluir una API key de CurseForge, define `HAVIHUB_CF_KEY` antes de `npm run build`.

El código está en https://github.com/havihub/HaviHub, con licencia GPL-3.0.

---

El ícono de Havi Hub, el trineo, las luces y los regalos de Navidad son dibujos hechos para Havi Hub. Los bloques, objetos, murciélagos, chispas, sonidos, el logo de Minecraft y la skin del susto son de Minecraft: se leen del juego de tu PC y no vienen en el instalador.

El diseño "Estilo Modrinth" está inspirado en la app de Modrinth (licencia GPL-3.0). La lista de servidores viene de Modrinth. Las redes de Havikun muestran datos públicos de cada red. El logo de Prism Launcher es de sus autores y tiene licencia CC BY-SA 4.0. Los de CurseForge y Modrinth son marcas de sus dueños y se usan solo para indicar de dónde viene cada cosa.

El motor es [Prism Launcher](https://github.com/PrismLauncher/PrismLauncher) (licencia GPL-3.0), descargado de sus versiones oficiales. Havi Hub solo le cambia el nombre, el logo y la página que se abre al iniciar sesión; el cambio completo está en `src/main/engine-brand.js`.

Havi Hub no está afiliado a Prism Launcher, CurseForge, Modrinth, Mojang ni Microsoft. Minecraft es una marca de Mojang AB.
