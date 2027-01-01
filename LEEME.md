# Havi Hub: launcher de Minecraft con diseño de CurseForge o de Modrinth (sin anuncios)

Havi Hub es un launcher completo para Windows y Linux:

- Tiene **dos diseños** y tú eliges cuál: el de **CurseForge** o el de **Modrinth**. Los dos tienen todas las funciones (punto 3).
- Tiene **su propia carpeta** de perfiles, cuentas y skins.
- Su **motor de juego** se basa en **Prism Launcher** (código abierto). Havi Hub lo descarga solo desde las versiones oficiales y le pone **el nombre y el ícono de Havi Hub**: sus ventanas (consola, agregar cuenta, etc.) dicen "Havi Hub".
- **Cada vez que abres Havi Hub**, revisa en segundo plano si salió una versión nueva del motor y la instala sola, si ya se probó con tu versión de Havi Hub (una versión de Prism Launcher más nueva espera a una actualización de Havi Hub que la haya probado). Si estás jugando, la nueva versión se activa cuando cierras el juego. En **Ajustes → Launcher** puedes apagar estas actualizaciones (entonces no se conecta para buscarlas), usar **Buscar actualización** cuando quieras y, con **Cambiar versión…**, volver a una versión anterior. La versión que usabas antes queda guardada, así que volver a ella no necesita internet.
- No necesitas tener Prism Launcher instalado. Si igual lo usas, puedes **sincronizar los perfiles** con él, con CurseForge y con la app de Modrinth, todo desde **Sincronizar perfiles** (punto 11).

---

## 1. Requisitos

1. **Windows 10 u 11** (64 bits) o **Linux** de 64 bits (Ubuntu, Debian, Mint, Fedora, Arch…).
2. Internet la primera vez (Havi Hub descarga su motor, unos 45 MB).
3. Una cuenta de Microsoft que tenga Minecraft Java Edition.

## 2. Instalar o actualizar

### Windows

1. Descarga `HaviHub-<versión>-Setup.exe` y haz doble clic en él (si aparece "Windows protegió su PC": **Más información** → **Ejecutar de todas formas**).
2. El asistente te da la bienvenida, muestra la licencia y te cuenta qué se instala, qué necesitas y dónde se guardan tus cosas. Avanza con **Siguiente**; con **Atrás** vuelves a la página anterior.
3. Elige la carpeta donde se instala o deja la que propone (`%LOCALAPPDATA%\Programs\havihub`; si eliges otra, adentro se crea una carpeta `havihub`) y presiona **Siguiente**. No hacen falta permisos de administrador.
4. Revisa el resumen, elige si quieres accesos directos en el escritorio y en el menú Inicio, y presiona **Instalar**.
5. Al terminar, presiona **Terminar**: Havi Hub se abre solo, con la bienvenida (punto 3).
6. Desde ahora está en el **menú Inicio** (escribe "Havi Hub"), en el **escritorio** y en **Aplicaciones instaladas**.

Para actualizar, di que sí cuando Havi Hub te avise (mira **Actualizar Havi Hub**, más abajo). También puedes descargar el instalador nuevo y abrirlo de la misma forma: ya trae elegida la carpeta donde lo instalaste. Si Havi Hub está abierto, el instalador te avisa y lo cierra (presiona **Aceptar**). Se conservan tus perfiles, cuentas, ajustes y el diseño que elegiste.

Para comprobar la versión: abre **Ajustes** y mira abajo a la izquierda. Dice, por ejemplo, **"v. 1.7.3 · instalada"**. El último número sube con cada cambio que entra a Havi Hub, así que una versión más nueva siempre tiene un número más alto. En los nombres de los archivos de abajo, `<versión>` es ese número.

**Anclar a la barra de tareas (opcional):** menú Inicio → clic derecho en **Havi Hub** → **Anclar a la barra de tareas**.

### Linux: AppImage (sirve en cualquier distribución)

1. Descarga `HaviHub-<versión>-linux-x86_64.AppImage`.
2. Dale permiso para ejecutarse. Con el mouse: clic derecho → **Propiedades** → **Permisos** → marca **"Permitir ejecutar el archivo como un programa"**. Con la terminal, en la carpeta donde está:
   ```
   chmod +x HaviHub-<versión>-linux-x86_64.AppImage
   ```
3. Ábrelo con doble clic, o en la terminal:
   ```
   ./HaviHub-<versión>-linux-x86_64.AppImage
   ```
4. Al abrirlo, Havi Hub se agrega solo a tu **menú de aplicaciones** (`~/.local/share/applications/havihub.desktop`). Desde ahora lo abres como cualquier otra aplicación.
5. Si después mueves el archivo a otra carpeta, ábrelo una vez desde la nueva ubicación y el menú se actualiza solo.

> **Si no abre y dice algo de FUSE o `libfuse.so.2`**: instala FUSE 2. En Ubuntu 24.04 o más nuevo: `sudo apt install libfuse2t64`. En Ubuntu 22.04 y Debian: `sudo apt install libfuse2`. En Fedora: `sudo dnf install fuse-libs`. En Arch: `sudo pacman -S fuse2`.

**Para todos los usuarios del equipo (opcional):** **Ajustes → Launcher → Menú de aplicaciones → Instalar para todos**. Copia Havi Hub a `/opt/havihub` y lo agrega a `/usr/share/applications`. Te pide la contraseña de administrador. Esa copia no se actualiza desde la ventana de aviso: repite este paso con la versión nueva.

### Linux: paquete .deb (Ubuntu, Debian, Mint, Pop!_OS)

1. Descarga `HaviHub-<versión>-linux-amd64.deb`.
2. Abre una terminal en esa carpeta y escribe:
   ```
   sudo apt install ./HaviHub-<versión>-linux-amd64.deb
   ```
3. Listo: aparece en el menú de aplicaciones (`/usr/share/applications/havihub.desktop`) para todos los usuarios.
4. Para actualizar, di que sí cuando Havi Hub te avise (tu sistema te pide la contraseña), o instala el `.deb` nuevo de la misma forma. Para desinstalar: `sudo apt remove havihub`.

> En Linux tus perfiles, cuentas, Java y el motor están en `~/.local/share/havihub`, los ajustes en `~/.config/havihub` y lo que se puede volver a descargar en `~/.cache/havihub` (si venías de una versión que lo guardaba todo en `~/.config/havihub`, se mueve solo la primera vez que abres la nueva). Desinstalar no los borra. El paquete se instala en `/opt/havihub`.

### Actualizar Havi Hub

Al abrirlo y cada 6 horas, Havi Hub mira si hay una versión nueva publicada en GitHub. Si la hay, una ventana te pregunta: **Actualizar** o **Ahora no**.

- **Actualizar**: la descarga, comprueba su huella SHA-256, la instala y vuelve a abrir Havi Hub con ella. Tus perfiles, cuentas y ajustes se conservan. Si algo falla, sigues con la versión que tenías.
- **Ahora no**: te pregunta otra vez en unos días. Mientras tanto está en **Ajustes → Launcher**, con el botón **Actualizar**.
- Nunca pregunta ni instala nada mientras juegas. Si abres un juego a media descarga, espera a que lo cierres.
- En **Ajustes → Launcher** puedes apagar el aviso (entonces no se conecta para buscar) o usar **Buscar actualización**.

Según cómo lo tengas:

- **Instalador de Windows, portable y AppImage**: se actualizan ahí mismo. El portable y el AppImage **conservan el nombre del archivo**, aunque diga una versión anterior: así siguen funcionando el menú y los accesos directos. La versión que usas está en **Ajustes**, abajo a la izquierda. Tienen que estar en una carpeta donde puedas escribir.
- **`.deb`**: tu sistema te pide la contraseña para instalar el paquete.
- **`.zip` de Windows**: la ventana te lleva a la descarga, y lo descomprimes tú.

### Desinstalar (Windows)

1. Abre **Configuración → Aplicaciones → Aplicaciones instaladas** (en Windows 10: **Aplicaciones y características**).
2. Busca **Havi Hub** → **⋯** → **Desinstalar**, y confirma.
3. Se borran la app y su motor. **Tus perfiles, mundos, cuentas y ajustes se conservan** en `%APPDATA%\havihub`. Si quieres borrar todo, elimina esa carpeta a mano.

### Sin instalar (Windows, opcional)

- `HaviHub-<versión>-portable.exe`: un solo archivo, se abre con doble clic.
- `HaviHub-<versión>-win-x64.zip`: clic derecho → **Extraer todo…** → abre **Havi Hub.exe**.

## 3. La bienvenida (la primera vez que lo abres)

La primera vez, Havi Hub muestra una bienvenida que ocupa toda la ventana. Lo único que te pide es el diseño:

1. **Te damos la bienvenida a Havi Hub**: presiona **Empezar**.
2. **¿Cómo quieres organizar Havi Hub?**: elige el diseño (se explica abajo) y presiona **Continuar**.
3. **Preparando Minecraft** (solo si hace falta): si en tu PC no hay ningún Minecraft descargado, Havi Hub baja una vez los archivos del juego desde Mojang (unos 30 MB) para mostrar el logo de Minecraft y el bloque de pasto originales. Si no hay internet, presiona **Reintentar** cuando vuelva (también lo intenta solo cada 20 segundos) o **Entrar sin esperar** para usar Havi Hub con sus propios dibujos.

Si ya tienes perfiles, después empieza el tutorial, que te muestra dónde está cada cosa (puedes saltarlo y verlo de nuevo en **Ayuda**); si no tienes ninguno, se te pregunta cómo empezar y el tutorial queda a un clic. No hace falta crear una instancia para entrar: la creas o traes las tuyas cuando quieras (punto 4).

Lo demás viene elegido y se cambia en **Ajustes → Privacidad**:

- **Vigilar lo que hacen los mods** viene activado en todos los perfiles que tienen mods (pestaña **Avanzado → Seguridad** de cada perfil, punto 5).
- **Las redes de Havikun** en Inicio se cargan solo cuando abres una: hasta entonces no se conectan a YouTube, Twitch ni Linktree. Con **Ocultarlas de Inicio** no se muestran más.
- **La X de la ventana** cierra Havi Hub (punto 5).

Si cierras Havi Hub antes de elegir el diseño, la próxima vez la bienvenida empieza de nuevo.

| Diseño | Cómo se ve |
|---|---|
| **Estilo CurseForge** | Pestañas arriba (Mis perfiles, Descubrir, Explorar, Servidores, Capturas, Skins) y la barra de juegos a la izquierda, con el naranja de CurseForge. |
| **Estilo Modrinth** | Una barra de íconos a la izquierda (Inicio, Descubrir contenido, Skins, Capturas, Servidores y tus perfiles recientes), la página en un panel redondeado y a la derecha tu cuenta, tus descargas y las **redes de Havikun** (Linktree, YouTube, Twitch, Instagram, X y TikTok; cada una se despliega para ver lo último). Usa el verde original de Modrinth. |

Los dos tienen **todas** las funciones; solo cambia dónde está cada cosa. Para cambiarlo después: **Ajustes → Temas → Diseño**. Al cambiar de diseño se pone el tema original de ese diseño (después puedes elegir otro color en **Temas predefinidos**, también hay **Modrinth OLED** y **Modrinth claro**).

**Dónde está cada cosa en el diseño Modrinth:**

- **Inicio** (el botón ▶ de arriba a la izquierda): **Volver a jugar** y tu **Biblioteca** con grupos, búsqueda, **Ordenar**, **Agrupar**, **Nuevo grupo**, **Importar** y **Crear perfil**. Los modpacks del catálogo están en **Descubrir** y **Explorar**, para que tus perfiles salgan primero; con **Jugado recientemente**, un perfil recién creado sale arriba aunque todavía no lo juegues.
- **Un perfil**: arriba **Jugar** (la flechita al lado elige mundo o servidor), el engranaje abre sus opciones y **⋮** tiene todo lo demás. Abajo están las pestañas **Contenido**, **Mundos**, **Capturas**, **Consola** (con **En vivo** para lo que pasa ahora y **Logs guardados** para los archivos) y **Avanzado** (con **Rendimiento**, **Historial** y **Seguridad**).
- **Ajustes**: el engranaje de abajo a la izquierda. Se abren en una ventana encima de la página (ciérrala con la **X** o con **Esc**).
- **Cuenta**: tu avatar abajo a la izquierda, o **Jugando como** en la columna derecha.
- **Descargas**: la flechita de arriba a la derecha.

## 4. Traer tus perfiles de otro launcher (CurseForge, Modrinth, Prism Launcher, ATLauncher, FTB App o Technic)

Es **una sola opción** y eliges de dónde: de uno, de dos o de todos a la vez.

1. Ve a **Importar → Desde otro launcher…** (en CurseForge: **Mis perfiles → Importar**; en Modrinth: **Inicio → Biblioteca → Importar**). También está en Ajustes → Launcher.
2. Havi Hub busca solo **CurseForge**, **Modrinth** y **Prism Launcher** en tu PC y muestra cuántos perfiles tiene cada uno. **ATLauncher**, la **FTB App** y **Technic** salen si están en tu PC (o con **"¿Tu … está en otra carpeta?"**). De ATLauncher, los mods desactivados siguen desactivados; de Technic se traen los modpacks ya descargados.
3. Marca los launchers que quieras (vienen marcados los que encontró).
   - ¿Alguno está en otra carpeta? Usa **"¿Tu … está en otra carpeta?"** y elige su carpeta.
4. Presiona **Continuar**.
5. Marca los perfiles que quieres traer (los que ya tienes con el mismo nombre vienen sin marcar).
6. Revisa las opciones:
   - **Mantener los grupos**.
   - **Importar cuentas**, **skins** y **ajustes** (solo de Prism Launcher): sus ajustes de Java, memoria, argumentos, variables de entorno y comandos pasan a los de Havi Hub.
   - **Reusar los archivos del juego que esos launchers ya descargaron**: el primer inicio es mucho más rápido.
   - **Prism Launcher: mover en vez de copiar**: más rápido, pero los perfiles dejan de estar en Prism Launcher. Si no estás seguro, déjalo sin marcar.
7. Presiona **Importar N perfiles**. Se copian con sus mundos, mods, imagen y tiempo jugado, y con sus ajustes de inicio: memoria, Java, argumentos, variables de entorno, resolución y comandos. Los originales no se tocan. Si alguno trae comandos propios, o variables o argumentos que cargan otros programas, Havi Hub te los muestra antes y eliges: **Importar sin ellos** (el perfil llega igual) o **Importar con ellos**.

> Los mods que vienen de CurseForge o Modrinth siguen sabiendo de qué proyecto son, así que puedes actualizarlos desde Havi Hub. Los ajustes generales de la app de Modrinth (memoria, argumentos, variables y comandos) también se traen, dentro de cada perfil. La app de CurseForge no guarda los suyos en un archivo que otros programas puedan leer, así que de ella se traen solo los de cada perfil.

**Si cierras Havi Hub con la X mientras importa, instala o descarga algo**, te pregunta qué hacer:

- **Seguir aquí**: no cierra nada.
- **Seguir en segundo plano** (solo si usas la bandeja): se esconde y termina el trabajo.
- **Detener y cerrar**: detiene el trabajo, borra lo que quedó a medias (por ejemplo, un modpack que se estaba instalando) y cierra Havi Hub.

Lo único que no se puede cortar a medias es mover carpetas (al compartir o sincronizar perfiles): en ese caso Havi Hub espera a que termine y se cierra solo.

## 5. Jugar

1. **CurseForge**: pasa el mouse sobre un perfil: la imagen queda en su lugar con un degradado suave arriba, y abajo aparecen **Jugar** y la **flecha**. **Modrinth**: pasa el mouse sobre la tarjeta y aparece el botón **▶**, o usa **Jugar** en **Volver a jugar**.
2. **Jugar** inicia el juego. Mientras se prepara, el botón dice **"Iniciando…"**.
3. La **flecha** muestra tus mundos y servidores para entrar directo a uno.
4. Las ventanas del motor (inicio de sesión, progreso, consola) se llaman **Havi Hub** y llevan el logo de Havi Hub.

### Versiones antiguas y de prueba

Al crear un perfil, arriba de la lista de versiones eliges **Estables**, **Snapshots** (las pruebas de Mojang: snapshots, pre-releases, release candidates y experimentales), **Antiguas** (alpha y beta, de 2009 a 2011) o **Todas**. Cada versión dice qué es, y al elegir una de prueba o antigua aparece un aviso corto: las de prueba pueden dañar mundos, y las antiguas no admiten mods.

### Variables de entorno (para un perfil o para todos)

Sirven para cosas como usar la tarjeta gráfica NVIDIA en una laptop con Linux o forzar una opción de los drivers.

**Para un perfil:**
1. Clic derecho en el perfil (o su menú **⋮**) → **Opciones del perfil** → **Avanzado**.
2. En **Variables de entorno**, activa **Personalizado**.
3. Presiona **Añadir variable** y escribe el **nombre** y el **valor**, por ejemplo `__NV_PRIME_RENDER_OFFLOAD` = `1`.
4. Presiona **Guardar**. Se usan la próxima vez que inicies ese perfil.

**Para todos los perfiles:** **Ajustes → Java y memoria** → **Variables de entorno**. Se guardan solas al salir de cada casilla.

> Un perfil con **Personalizado** usa sus propias variables en lugar de las de todos. El nombre no puede llevar espacios ni `=`; si algo no sirve, lo marca en rojo.

### Java y memoria (para todos los perfiles)

En **Ajustes → Java y memoria** está todo lo que usa el juego al iniciar: la **memoria** (mueve el control o escribe los MB en la casilla), las **versiones de Java**, los **argumentos**, los **comandos personalizados**, las **variables de entorno**, las **librerías nativas** (GLFW y OpenAL del sistema, con la ruta de cada una si no está en el lugar habitual), los arreglos para **versiones antiguas** y, en Linux, **GameMode**, **MangoHud**, la **tarjeta gráfica dedicada** y **Zink**. Cada perfil puede cambiar cualquiera de estos en **Opciones del perfil**.

### Aislar el juego del resto del equipo

Un mod puede hacer lo mismo que cualquier programa de tu PC. Con el aislamiento, el juego y sus mods solo ven la carpeta de su perfil y lo que tú permitas: un mod malicioso no puede leer tus cuentas guardadas, tus navegadores, Discord, tus claves ni los archivos de otros launchers o de otros perfiles.

Viene activado en todos los perfiles; no tienes que hacer nada. Para ver o cambiar lo que puede hacer el juego aislado:

1. Abre **Ajustes → Privacidad → Aislamiento del juego**.
2. Cambia lo que necesites:
   - **Red** (Internet completo): con **Solo servidores y LAN, sin páginas web** (Linux y Windows), el juego entra a servidores y partidas LAN, y se frena a los mods que descargan cosas o envían tus datos a un sitio web (a la mayoría, no a uno hecho para saltárselo); lo de Minecraft (iniciar sesión en servidores, skins, Realms) pasa solo hacia Mojang y Microsoft. Si un servidor o un mod pide otra web (el paquete de recursos de un servidor, una skin), Havi Hub te pregunta: **Bloquear**, **Permitir esta vez** o **Permitir siempre en este perfil**; sin respuesta en un minuto, se bloquea. Después de 3 sitios sin permitir en una partida, los demás se bloquean sin preguntar. Lo permitido y lo pedido está en la pestaña **Avanzado → Seguridad** del perfil. En Linux necesita Linux 6.7 o más nuevo y Python 3; en Windows usa el Firewall de Windows, y la primera vez que un perfil se juega así Windows pide permiso de administrador para agregarle sus reglas (al elegirlo en Ajustes, Havi Hub ofrece prepararlas para todos los perfiles con un solo permiso). Con **Sin red** no puedes entrar a servidores ni cargar skins. Esta es la red de todos los perfiles; uno puede tener la suya en **⋮ → Opciones del perfil → Sandbox → Red** (por ejemplo, internet completo para un perfil vanilla y sin red para un modpack que no conoces), y la pestaña **Avanzado → Seguridad** del perfil muestra cuál usa.
   - **Limitar la memoria, los procesos y el procesador del juego** (activado): un mod que falla o un minero de criptomonedas no deja al resto del equipo sin memoria ni procesador. El juego puede usar la memoria que le das a Java, la mitad más y 2 GB extra (para lo que Java usa fuera de su memoria), todo el procesador menos un núcleo (si tienes 3 o más) y hasta 4096 procesos e hilos en Linux o 256 procesos en Windows. En Linux usa systemd; si no lo hay, la consola del juego lo avisa y el juego se abre sin límites.
   - **Permitir leer la carpeta Descargas** (desactivado, solo lectura): actívalo si quieres instalar mapas, paquetes de recursos o schematics desde ahí. Viene apagado porque en Descargas suele haber documentos personales. Un paquete de recursos que sueltes en la ventana del juego no hace falta que lo permitas: Havi Hub te pregunta si lo copia al perfil.
   - **Otras carpetas permitidas**: si un mod necesita leer (o escribir) archivos fuera de su perfil. Las carpetas de Havi Hub, con tus cuentas y ajustes, no se pueden agregar (tampoco con un acceso directo o enlace que lleve a ellas).
3. **Micrófono, cámara y lo demás del equipo**: el juego aislado no tiene acceso al micrófono, a la cámara, a los dispositivos USB ni a los datos de tus discos y de tu equipo. Cada perfil puede dar uno de ellos por separado en **Opciones del perfil → Sandbox**; antes de darlo, Havi Hub te muestra todo lo que podría hacer con él un mod malicioso. En Windows se pueden dar el micrófono y la cámara; en Linux también los dispositivos USB, los discos, la pantalla y el portapapeles, y la identidad del equipo.
   - **Mods verificados**: Simple Voice Chat y Plasmo Voice usan el micrófono sin que tengas que hacer nada. Havi Hub comprueba que el archivo sea exactamente el publicado en Modrinth o CurseForge (por su huella), no solo su nombre.
   - **Otros mods**: si instalas un mod que usa algo bloqueado (por ejemplo, uno que muestra tu cámara), Havi Hub te avisa al instalarlo y antes de abrir el juego: puedes permitirlo, viendo antes sus riesgos, o dejarlo bloqueado (esa parte del mod no funcionará).
4. Si un mod no funciona aislado y confías en él, abre solo ese perfil sin aislamiento: **Opciones del perfil → Sandbox → Aislar el juego del resto del equipo**.

Con el aislamiento, el juego tampoco puede:

- cargar en Java código que no es un mod (`-javaagent`, `-agentpath`, `-agentlib`, `-Xbootclasspath`), ni en los argumentos de Java ni en las variables `JAVA_TOOL_OPTIONS`, `_JAVA_OPTIONS` o `JDK_JAVA_OPTIONS`: si un perfil los tiene, no se abre aislado y Havi Hub te dice dónde quitarlos. Las opciones de Java te avisan al escribirlos. Havi Hub no confía en el Security Manager de Java: está obsoleto desde Java 17 y ya no existe en Java 24;
- recibir las claves de otros servicios que haya en tus variables de entorno (las que tienen `TOKEN`, `SECRET`, `PASSWORD`, `API_KEY` o similares en el nombre, y el agente de SSH);
- empezar con variables de entorno que cambien el propio aislamiento (`INST_ID`, `INST_DIR`… y, en Linux, `LD_PRELOAD`, `LD_LIBRARY_PATH` o parecidas con algo que no sea del sistema; en Windows, `SystemRoot`, `windir`, `COR_PROFILER`…): si un perfil las tiene, no se abre aislado y Havi Hub te dice dónde quitarlas;
- abrir enlaces en tu navegador si el perfil está **Sin red**; con **Solo servidores y LAN**, solo los de Mojang, Microsoft y los sitios que permitas (Havi Hub te pregunta);
- (Linux) leer directamente tu teclado ni tu mouse (lo que escribes en todo el equipo): de lo conectado, recibe solo los mandos. Conecta el mando (y abre Discord, si quieres que muestre a qué juegas) antes de abrir el juego: lo que llega después no lo ve hasta que lo abras de nuevo;
- (Linux) depurar ni leer la memoria de otros procesos, montar sistemas de archivos, crear sus propios espacios aislados, cargar módulos del kernel, escribir en tu terminal ni usar otras llamadas al sistema que un juego no necesita (un filtro *seccomp*). Corre sin privilegios (*no_new_privs*, sin *capabilities*) y no ve los demás procesos de tu PC.

Antes de quitar el aislamiento (a un perfil o a todos), Havi Hub te avisa de lo que podría hacer un mod malicioso: robar tus cuentas y contraseñas, vaciar billeteras de criptomonedas, cifrar tus archivos o instalar programas que se abren solos. Lo mejor es dejarlo activado y, si hace falta, quitarlo solo al perfil que lo necesita.

> **Videos y otras exportaciones** (Flashback, Replay Mod, Axiom…): no hace falta dar ningún permiso ni quitar el aislamiento. Cuando el mod pregunta **dónde guardar** o **qué abrir**, sale el cuadro de tu sistema, con tu Escritorio, Descargas y carpetas ancladas. Lo muestra Havi Hub desde fuera del aislamiento: el mod no ve tus carpetas, solo recibe el archivo que eliges (para abrirlo, una copia que no puede cambiar). Lo que guarda queda donde dijiste unos segundos después de terminar. Si el mod guarda sin preguntar, Havi Hub lo copia a **Videos/Havi Hub/(nombre del perfil)** y te avisa. Sirve para videos, imágenes, sonidos, schematics, modelos, datos y `.zip`; nunca para programas. Se apaga en **Ajustes → Privacidad → Exportar e importar archivos con los mods**.
>
> **Linux**: hace falta **bubblewrap**. El paquete `.deb` lo instala solo; con el AppImage, instálalo con el gestor de tu distribución: `sudo apt install bubblewrap` (Ubuntu, Debian, Mint, Pop!_OS), `sudo pacman -S bubblewrap` (Arch, CachyOS, Manjaro, EndeavourOS, SteamOS), `sudo dnf install bubblewrap` (Fedora, Nobara; en Bazzite y otros atómicos ya viene) o `sudo zypper install bubblewrap` (openSUSE). Si falta, Havi Hub te dice el comando de tu sistema. Si tu sistema no permite los espacios de nombres de usuario (algunos Debian o Ubuntu con AppArmor estricto), Havi Hub lo avisa al abrir el juego. En esos mismos sistemas, el AppImage se abre sin la protección de Chromium para las páginas que se ven dentro de Havi Hub (videos y redes), y lo dice en Ajustes → Privacidad; con el `.deb` no pasa. Lo que el aislamiento de Linux no alcanza a cerrar:
> - **Pantalla (X11 y Xwayland)**: Minecraft necesita la pantalla, y con X11 un programa con acceso a ella puede ver lo que escribes en otras ventanas y también escribir en ellas (por ejemplo, en una terminal abierta). En Wayland, Minecraft suele usar Xwayland, así que lo mismo vale para las demás apps que corren con Xwayland. Si te preocupa, no dejes terminales abiertas mientras juegas con mods que no conoces.
> - **Wayland**: en escritorios que lo permiten (como Hyprland: los que tienen *security-context-v1*), el juego se conecta como programa aislado: no puede leer el portapapeles en segundo plano, capturar la pantalla ni escribir en otras ventanas. Si tu escritorio no lo permite, la consola del juego lo avisa. Hace falta Python 3 (viene en casi todas las distribuciones).
> - **Lo que el juego ve del equipo**: solo tu usuario (no los demás), un identificador de equipo inventado, y nada de los discos, la swap, las memorias USB, el teléfono, las tarjetas de red ni el modelo del equipo (salvo lo que le permitas a ese perfil).
> - **Red**: con internet (completo o solo servidores y LAN), el juego comparte la red de tu PC, así que también llega a servicios abiertos en tu mismo PC (localhost) y, en algunas distribuciones, al bus de sesión (D-Bus). Si un perfil no necesita internet, elige **Sin red**: así queda cerrado todo eso.
> - **Solo servidores y LAN**: cierra las conexiones TCP a los puertos de la web (80, 443, 8080 y otros) salvo hacia Mojang y Microsoft. No alcanza al tráfico UDP (como DNS o QUIC) ni a un sitio que use el mismo puerto que un servidor de Minecraft: frena a un mod que descarga o sube cosas por la web, no a uno hecho para saltárselo.
> - **Tu carpeta personal**: el juego ve una vacía, que se borra al cerrarlo (salvo la caché de la tarjeta gráfica, propia de cada perfil). Guarda lo que hagas con un mod (un schematic, una captura) dentro de la carpeta del juego, y copia ahí lo que un mod tenga que abrir, o agrega su carpeta en **Otras carpetas permitidas**.
> - **Sonido**: con PipeWire (lo normal hoy), cada juego tiene su propio servidor de sonido, que no graba (salvo si el perfil tiene el micrófono) ni carga módulos. Sin PipeWire (o si el sonido lo lleva PulseAudio), el juego usa el servidor de sonido de tu escritorio tal cual, micrófono incluido.

> **Windows**: un juego aislado no puede conectarse a un servidor abierto en tu mismo PC (localhost) ni mostrar tu actividad en Discord, y puede ver los nombres de las carpetas que llevan a su perfil (no lo que tienen dentro). Tampoco puedes abrir en el navegador de ese PC una página que sirva el juego (como el mapa web de un mod), salvo con **Solo servidores y LAN**. Si usas ReplayMod, pon ffmpeg en la carpeta del juego (`ffmpeg\bin\ffmpeg.exe`): uno instalado en otra parte no lo puede leer.
> - **Portapapeles**: el aislamiento de Windows no lo controla: un mod todavía podría leer lo que copias o cambiarlo (por ejemplo, la dirección de una billetera por la suya). Si juegas con mods que no conoces, no copies contraseñas mientras juegas y revisa lo que pegas.
> - **Carpetas y enlaces**: los que abre el juego (**Abrir carpeta de paquetes**, un enlace del chat, una captura) los abre Havi Hub por él. No abre una carpeta con un acceso directo o un `desktop.ini` que lleve a otro equipo (Windows se conectaría a él solo con mostrarla): si es tuyo, ábrela tú. Lo que muevas a la carpeta del juego mientras está abierto se puede usar enseguida.
> - **Solo servidores y LAN**: cada perfil tiene en el Firewall de Windows dos reglas (grupo «Havi Hub») que cierran sus conexiones a los puertos de la web (TCP 80, 443, 8080 y otros; UDP 80 y 443), y el permiso para hablar con tu mismo PC, donde Havi Hub lo conecta con Mojang y Microsoft. Por ese permiso, un juego así sí llega a los servicios abiertos en tu PC (localhost). Si el Firewall de Windows está apagado o faltan las reglas, el juego no se inicia. Mientras juegas, Havi Hub tiene que quedar abierto (puede estar en la bandeja): si lo cierras del todo, el juego pierde la conexión con Mojang (los servidores siguen funcionando). Las reglas quedan al desinstalar Havi Hub; se borran en **Firewall de Windows con seguridad avanzada → Reglas de salida**, grupo «Havi Hub». Igual que en Linux, frena a un mod que descarga o sube cosas por la web, no a uno hecho para saltárselo (un sitio en el puerto de un servidor, DNS, o un sitio que permitiste a otro perfil que está abierto).

> **Forge y NeoForge**: la primera vez que se abre una versión, Forge prepara sus archivos (el juego ya parchado) en la carpeta de librerías, que el juego aislado no puede cambiar. Havi Hub hace ese paso antes, fuera del aislamiento, con el instalador del propio Forge (comprobado con la huella que publica el motor) y sin cargar ningún mod; si el perfil trae su propia versión de los archivos de Forge, no lo hace; la consola lo dice. En Windows, si era el primer inicio del perfil, puede que haga falta iniciarlo una segunda vez (Havi Hub lo avisa).

> **Entre perfiles** (Windows y Linux): cada perfil tiene su propio aislamiento. Los mods que comparten varios perfiles (ver **Archivos compartidos entre perfiles**, más abajo) el juego los puede leer pero no cambiar, así que un perfil no alcanza a los demás. La consola del juego y lo que Havi Hub lee de la carpeta del perfil (registros, `options.txt`, mundos) se tratan como no confiables: un enlace o acceso directo puesto por un mod no lleva a Havi Hub a leer ni escribir fuera del perfil.

> Como en cualquier launcher, el juego recibe la sesión de la cuenta con la que juegas, porque la necesita para entrar a los servidores; tus cuentas guardadas y tu contraseña no las ve. Un mod sí puede tomar esa sesión, también con el aislamiento: podría entrar a servidores como tú, o cambiar tu nombre y tu skin. Para cortarlo, quita el mod: esa sesión deja de servir sola en un día como máximo. Si jugaste sin aislamiento, cambia también la contraseña de tu cuenta de Microsoft.

> Es una capa más de protección, no una garantía: descarga mods solo de fuentes confiables. Si el aislamiento no se puede usar, el juego no se abre sin él: Havi Hub te avisa qué falta.

### Medir el rendimiento de un perfil (FPS, TPS, Java)

La pestaña **Avanzado → Rendimiento** de un perfil mide cómo anda el juego, para comparar: dos modpacks, un mod más o uno menos, dos versiones de Java (por ejemplo **OpenJDK 25** contra **GraalVM 25**), otros ajustes de video o de memoria.

Hay dos pruebas. La **Estándar** es igual en todos los perfiles: Havi Hub crea un mundo nuevo con una semilla fija, de día y sin lluvia, y la cámara vuela en modo espectador hacia el este generando terreno nuevo todo el tiempo. La semilla se eligió para que la ruta vaya sobre tierra (bosques, llanuras y colinas, casi sin mar) en las dos formas de generar el mundo: la de 1.14 a 1.17 y la de 1.18 en adelante (comprobada hasta la 1.21.4). Arriba, fuera de la vista, un corral con 150 animales le da al servidor el mismo trabajo cada vez. Calienta 10 s y mide 60 s; después cierra el juego y borra el mundo. Necesita Minecraft 1.14 o más nuevo, y los mods que cambian la generación del mundo (Biomes O' Plenty, Terralith…) cambian también el terreno. La **Libre** mide lo que hagas tú:

1. Cierra los juegos que tengas abiertos (la medición abre el juego desde cero).
2. Elige cuándo empieza: **Al entrar en un mundo** (de un jugador: mide también los TPS, y para si sales) o **Cuando yo diga** (con el botón **Empezar ahora**; sirve también en un servidor, pero ahí solo hay FPS).
3. Elige el **calentamiento** (segundos sin medir mientras el mundo termina de cargar), la **duración** y, si quieres, un **nombre** («GraalVM 25», «sin Sodium»…). Presiona **Medir**.
4. Juega o quédate quieto mientras mide; para comparar, haz siempre lo mismo (el mismo mundo, el mismo lugar, sin moverte, por ejemplo). Al terminar, el resultado aparece en la lista. **Terminar y guardar** corta antes y guarda lo medido.

Para comparar Javas, memoria, argumentos o variables no hace falta salir de la pestaña. La tarjeta **Java, memoria, argumentos y variables** muestra en una línea lo que usa el perfil ahora, y **Cambiar** abre los mismos campos que **Opciones del perfil**: memoria, instalación de Java (con **Detectar**), argumentos de la JVM y variables de entorno. **Guardar** los deja puestos para la próxima medición. Mientras se mide no se pueden cambiar.

La Java que eliges en un perfil se queda aunque el motor no la dé por buena para esa versión (por ejemplo Java 25 o 21 en Minecraft 1.20.1, que oficialmente pide Java 17): ese perfil deja de hacer esa comprobación y la consola lo avisa al iniciar. Havi Hub solo la cambia si es demasiado antigua para esa versión de Minecraft.

Cada resultado guarda los FPS (media, mediana, mínimo, el 1% y el 5% de los segundos más lentos), el tiempo de tick del mundo (MSPT) y los TPS, la memoria, el recolector de basura y la CPU, segundo a segundo, junto con la Java (nombre y versión) y sus argumentos, la versión del juego y del loader, los mods activos y sus versiones, los shaders, los ajustes de video que cambian el rendimiento y los datos del equipo (procesador, RAM, tarjeta de video, sistema). Marca dos o más para verlos lado a lado: las diferencias de mods y ajustes salen marcadas, y el porcentaje junto a cada número compara con la primera marcada.

Los resultados se quedan en la computadora (en la carpeta `benchmarks` de los datos de Havi Hub; el botón de carpeta la abre): no se suben a ninguna parte. La medición la hace un pequeño agente de Java que Havi Hub carga solo en ese inicio del juego; necesita **Java 9 o más nuevo** (Minecraft 1.17 en adelante ya lo usa; para versiones más viejas, elige una Java más nueva en los ajustes del perfil si el juego la acepta).

### Si el juego se cierra por un error

Si el juego se cae, Havi Hub vuelve al frente y abre el registro del perfil (la pestaña **Consola**, en **Logs guardados**) con el archivo que explica el error (el informe de error del juego, si lo hay). Si entiende qué pasó, te lo dice en palabras simples en **Por qué se cerró**, con el arreglo a un clic cuando lo hay:

| Qué pasó | Qué te ofrece |
|---|---|
| A un mod le falta otro | **Buscar** el que falta |
| Un mod es para otra versión de Minecraft, o pide otra versión de otro mod | **Otra versión** de ese mod, o **Desactivarlo** |
| Dos mods no funcionan juntos, o un mod está dos veces | **Desactivar** uno |
| Un mod chocó con otro o con esta versión | **Otra versión** de ese mod, o **Desactivarlo** |
| Un mod busca algo que otro mod, o el juego, no tiene en esa versión | **Otra versión** de cualquiera de los dos |
| Un mod es para otro cargador (Forge en un perfil de Fabric, por ejemplo) | **Otra versión**, o **Desactivarlo** |
| Al juego le faltó memoria | **Darle** más memoria (sin pasar de lo que tu equipo puede dar) |
| A tu PC no le quedaba memoria libre | **Darle** menos al juego, o cerrar otros programas |
| Le diste más memoria de la que tu equipo tiene | **Darle** una cantidad que sí puede |
| El perfil necesita otra Java | **Buscar la mejor Java** (en **Avanzado → Rendimiento**) |
| Un archivo de ajustes de un mod está dañado | **Quitar el archivo** (va a la papelera; el mod crea uno nuevo) |
| El driver de la tarjeta de video falta o falló, no llega a lo que pide el juego o se quedó sin memoria | Qué instalar o qué bajar |
| Otro programa se metió en el juego (superposiciones de Discord, Steam, MSI Afterburner…) | Cuál es |
| No queda espacio en el disco, o ese mundo ya está abierto en otro juego | Qué hacer |
| Una criatura o un bloque del mundo lo causa | En qué coordenadas está, y **Desactivar** el mod del que es |
| Uno o varios mods aparecen en el error | Cuáles, como una sospecha y no como un hecho |

Desactivar un mod no lo borra: vuelve a activarlo cuando quieras en **Contenido**. Lo mismo aparece arriba del informe, con **Cómo arreglarlo**. Si no logra entender el error, te avisa como siempre y puedes subir el informe con un clic para pedir ayuda. Si cierras el juego tú, aunque sea a la fuerza, no pasa nada de esto; salvo que Minecraft se haya quedado sin memoria y te haya mostrado su propia pantalla para decirlo: al cerrarlo, Havi Hub te ofrece darle más.

Si el juego **ni alcanza a iniciarse** (una descarga que falla, un Java que no arranca…), el aviso trae **Ver consola**. Cuando la Java elegida no acepta una opción de los argumentos de Java (una de otra versión, como `-XX:+UseCompactObjectHeaders`, que es de Java 24 en adelante, en un perfil con Java 17), Havi Hub prueba esa Java con esos argumentos, quita la opción que rechaza de los argumentos de ese perfil (si eran los globales, el perfil pasa a tener los suyos, iguales pero sin ella; los de los demás perfiles no cambian) y te dice cuál quitó: vuelve a iniciarlo. Si un juego se queda abierto después de salir de él (algunos mods dejan Java funcionando sin ventana, y entonces el siguiente perfil no abre), Havi Hub lo cierra: al minuto, o a los 20 segundos si presionas **Jugar** en otro perfil. Solo cierra los que ya escribieron en su registro que salían y llevan ese rato sin hacer nada; un juego abierto, aunque tengas dos a la vez, no se toca. La pestaña **Consola** del perfil, en **En vivo**, muestra los avisos y errores del motor mientras preparaba el juego. Y en **Logs guardados** → **Ver logs recientes** → **Del launcher** están los registros completos de **Havi Hub** y del **Motor (Prism Launcher)**, con tus cuentas, claves y usuario del equipo tapados, listos para subir con un clic.

Las líneas largas de un registro se ven completas moviéndote de lado (con la rueda + Shift o la barra de abajo), o presionando **Ajustar líneas**.

### Buscar el mod que hace que el juego se cierre

Si el juego se cierra por un error y no sabes qué mod lo causa, el aviso del error trae **Buscar el mod culpable** (o ve a **Avanzado → Rendimiento** → **Pruebas automáticas** → **Encontrar el mod que cierra el juego**). Elige si se cierra **al abrir** o **al entrar en un mundo**. Havi Hub abre el juego solo: primero con todos los mods, para ver el error; después desactiva la mitad (junto con los mods que dependen de ellos) y vuelve a probar, y así hasta que queda uno. Con 200 mods son unas 9 pruebas. No toques el mouse ni el teclado mientras tanto. Al terminar, el perfil queda como estaba, y te ofrece **Desactivarlo**.

En el mismo lugar están **Qué mods bajan los FPS** (mide el perfil en el mundo de prueba y después sin cada mod elegido) y **La mejor Java para este perfil** (prueba cada Java instalada que acepta esa versión de Minecraft, con G1, ZGC y Shenandoah, y gana la que da menos tirones; **Usar esta** la deja puesta en el perfil). Antes de cada prueba, el historial del perfil guarda un punto, por si acaso.

### Volver atrás: el historial del perfil

La pestaña **Avanzado → Historial** de un perfil guarda cómo estaba antes de cada partida, de cada actualización y de cada prueba automática: sus mods, resource packs, shaders y ajustes (la carpeta `config`, las opciones del juego). **No guarda los mundos**: esos tienen sus propios puntos (abajo). Cada punto dice qué cambió respecto del anterior; al abrirlo ves qué cambiaría si vuelves a él, y **Volver a este punto** lo deja así (cierra antes el juego). Lo que tenías se guarda primero como otro punto, así que puedes deshacerlo. **Guardar un punto** guarda uno con nombre, que no se borra solo; de los automáticos quedan los 40 más recientes.

Los archivos que ya están en los archivos compartidos entre perfiles no ocupan espacio otra vez; el resto se guarda en la carpeta `havihub-history` de los datos del motor.

### Puntos de restauración de un mundo

Si un creeper te voló la casa, alguien la destruyó o un mod dañó el mapa, puedes dejar el mundo como estaba. Cada vez que cierras el juego, Havi Hub guarda un punto de cada mundo que jugaste en esa partida (solo de esos, y solo si cambió). En la pestaña **Mundos**, el botón con el reloj de cada mundo muestra cuántos puntos tiene y abre la lista:

- **Volver a este punto**: el mundo queda como estaba ese día (cierra antes el juego). Lo que tiene ahora se guarda primero como otro punto, y el mundo que se reemplaza va a la papelera: el aviso trae **Deshacer**.
- **⋮ → Abrir como mundo aparte**: el punto aparece como otro mundo en tu lista, sin tocar el actual. Sirve para sacar algo de ahí o comparar.
- **Guardar un punto**: guarda uno ahora, con el nombre que quieras (por ejemplo, antes de pelear contra el dragón). También está en el menú de cada mundo.
- **⋮ → Ponerle nombre** y **Eliminar punto** (va a la papelera).

Un punto no es una copia del mundo: lo que no cambió desde los otros se guarda una sola vez (de un mapa, se guardan solo los trozos que cambiaron). El primero ocupa más o menos lo que el mundo; los siguientes, solo lo que cambió. Los puntos de versiones anteriores, que eran un `.zip` con el mundo entero cada uno, se pasan solos a este formato la próxima vez que se guarda un punto de ese mundo.

De los que se guardan al cerrar el juego quedan los 5 más recientes de cada mundo; los que guardas tú, y los que tienen nombre, no se borran solos. Los mundos de más de 2 GB solo guardan puntos cuando lo pides. Los puntos se guardan fuera de la carpeta del juego (en `havihub-worlds`, en los datos del motor), así que ni el juego ni un mod pueden tocarlos. El interruptor **Guardar un punto al cerrar el juego**, abajo en la lista, los apaga.

### Antes de jugar: los mods se revisan

Al presionar **Jugar**, y antes de una medición o de una prueba automática, Havi Hub revisa los mods del perfil:

- un mod instalado desde Modrinth o CurseForge cuyo archivo ya no es el que se descargó (así se propagan virus como fractureiser: se escriben dentro de los mods que encuentran), o que no es el archivo que el perfil dice que es;
- un mod sin origen conocido que cambió desde la última partida, con el mismo nombre;
- un mod que ni Modrinth ni CurseForge conocen y cuyo código hace cosas de malware (descarga código de internet y lo ejecuta, envía datos a un webhook de Discord, busca contraseñas de navegadores o cuentas de otros launchers…);
- un mod que ni Modrinth ni CurseForge conocen y que usa tu sesión de Minecraft y la red (algunos mods buenos lo hacen; ver **Aislar el juego del resto del equipo**).

Si encuentra alguno, te lo muestra antes de abrir el juego: **No jugar**, **Ver el historial** (para volver a un punto anterior) o **Jugar igual** (no vuelve a preguntar por esos mismos archivos). La revisión mira el código sin ejecutarlo; no es un antivirus, y un mod hecho para esconderse puede pasarla.

Havi Hub reconoce cada mod por su propio archivo (su huella), no por lo que diga la carpeta del juego, donde un mod o un modpack puede escribir. Si la revisión tarda más de 10 segundos, te avisa y eliges **Esperar** o **Jugar igual**.

La pestaña **Avanzado → Seguridad** del perfil lista los mods que no vienen de Modrinth ni de CurseForge y lo que se ve en su código. Ahí también puedes activar **Vigilar lo que hacen los mods** (o, para todos los perfiles con mods a la vez, en **Ajustes → Privacidad → Vigilar lo que hacen los mods**, que viene activado desde la bienvenida; cada perfil puede apagarlo igual en su pestaña): Havi Hub anota qué archivos lee y escribe cada mod, a qué se conecta y qué programas inicia (con Java Flight Recorder; necesita Java 14 o más nuevo y cuesta muy poco). Lo anotado se ve después de cada partida, separado por mod, y se queda en el equipo.

### Un perfil para un servidor con mods

En **Servidores** → **Mis servidores** → **Perfil para un servidor con mods**, escribe la dirección y presiona **Consultar**. Havi Hub le pregunta al servidor qué versión de Minecraft, qué cargador y qué mods usa, y busca cada mod en Modrinth y CurseForge en la versión más parecida a la del servidor. Ves los encontrados (puedes quitar alguno) y los que no; **Crear el perfil** lo crea, instala los mods y agrega el servidor a su lista. Solo funciona con servidores de Forge que publican su lista de mods (hasta la 1.20); los de NeoForge recientes y los de Fabric no dicen cuáles usan.

### Pasar un perfil a otro PC de tu red

En el equipo que lo tiene: **⋮** en el perfil → **Compartir perfil** → **Red local** → **Compartir**. Havi Hub prepara el perfil (sin los datos de ese PC: comandos, Java y variables, ni tus notas ni la cuenta con la que lo juegas) y muestra un código de 6 cifras. El mismo código sirve para todos los que quieran el perfil, a la vez o más tarde: se deja de compartir media hora después del último que lo recibió (o cuando presiones **Dejar de compartir**). En el otro equipo: **Biblioteca** → **Importar** → **Desde la red local…**, elige el perfil, escribe el código y presiona **Recibir**. También se deja de compartir tras 30 códigos incorrectos (un mismo equipo solo puede equivocarse 5 veces) y, como mucho, a las 4 horas. Si la lista se queda vacía, presiona **Actualizar** para buscar desde el principio. El perfil viaja sin cifrar por tu red: compártelo solo en redes en las que confíes. Si no aparece, revisa que los dos PC estén en la misma red y que el firewall deje pasar a Havi Hub.

### Exportar información de diagnóstico

Si algo falla y quieres reportarlo: **Ajustes → Avanzado → Información de diagnóstico → Exportar diagnóstico (.zip)**. Guarda en un ZIP:

- Los registros de Havi Hub y del motor, y los de los perfiles que jugaste hace poco (la consola del juego, `latest.log`, informes de error).
- Los ajustes de esos perfiles (`instance.cfg`), sin tus notas, los comandos personalizados ni los valores de tus variables de entorno y de las opciones de Java.
- Datos de tu PC: sistema, CPU, RAM y GPU.

Antes de guardarlo se tapan las contraseñas, tokens, claves, nombres de cuenta, tu usuario del equipo, correos e IPs. Lo mismo se tapa en los logs y la consola de un perfil al copiarlos, al crear `logs.zip` y al subirlos a mclo.gs, donde los puede leer quien tenga el enlace. Igual, **revísalo antes de publicarlo** en un sitio público: un mod puede escribir cualquier cosa en sus registros.

### Acceso directo a un perfil

1. Clic derecho en el perfil (o su menú **⋮**) → **Crear acceso directo**.
2. Se crea con el nombre y el ícono del perfil:
   - **Windows**: en el escritorio.
   - **Linux**: en el escritorio (`~/Desktop` o `~/Escritorio`) y en el menú de aplicaciones (`~/.local/share/applications`).
3. Al abrirlo se abre **Havi Hub** (no Prism Launcher) y **el perfil empieza a jugar solo**. Si Havi Hub ya estaba abierto, usa esa misma ventana.

> En algunos escritorios de Linux, la primera vez que abres el acceso directo del escritorio te pregunta si confías en él: elige **Confiar y ejecutar** (o **Permitir ejecutar**).

### Desde la terminal, sin abrir ventanas (Linux)

`havihub cli` abre Havi Hub dentro de la terminal, con los mismos perfiles, cuentas y ajustes. Con la AppImage: `./HaviHub-<versión>-linux-x86_64.AppImage cli`.

Escribe `/` para ver los comandos y sigue escribiendo para filtrar la lista. **Tab** completa, **Enter** ejecuta y **Esc** cierra la lista. La barra es opcional: `play` hace lo mismo que `/play`.

| Comando | Qué hace |
|---|---|
| `/profile [perfil]` | Elige un perfil y lo recuerda. Sin nombre, sale la lista para elegirlo con ↑ ↓ y Enter |
| `/mods [perfil]` | Sus mods, y las versiones nuevas que ya se conocen |
| `/updatemods [perfil]` | Guarda un punto en el historial y actualiza sus mods, menos los bloqueados |
| `/play [perfil]` | Abre el juego y te dice en qué va. Sin nombre, el último que jugaste o elegiste |
| `/stop [perfil]` | Cierra el juego, preguntando antes |
| `/logs [perfil]` | La consola del juego en vivo. **Esc** vuelve |
| `/help` y `/exit` | La lista de comandos, y salir |

- Sin nombre, el perfil es el que elegiste antes. Un nombre a medias no abre nada: te dice cuáles se parecen. Si dos perfiles se llaman igual, escribe la carpeta del que quieres con una barra al final (`/play pvp-1/`).
- **Ctrl+C** detiene lo que esté en marcha. Sin nada en marcha, dos veces seguidas sale.
- Da los mismos avisos que la ventana antes de jugar: mods que cambiaron, que parecen malware o que piden un permiso.
- Puedes abrir la ventana a la vez: la terminal sigue funcionando a través de ella.

También sirve en una sola orden, por ejemplo en un script: `havihub cli updatemods "Mi perfil"`. `havihub cli play "Mi perfil"` espera a que cierres el juego; con `--no-wait` termina en cuanto abre. Al terminar da `0` si salió bien, `1` si falló, `2` si la orden está mal escrita y `3` si había que contestar algo y no había quién.

Lo que todavía se hace en la ventana: iniciar sesión, crear perfiles y bajar los mods que CurseForge solo deja descargar desde su página (la terminal te da el enlace). Si usas un proxy, la terminal solo reconoce el de las variables `HTTPS_PROXY` y `HTTP_PROXY`, no el de los ajustes del escritorio.

### Eliminar un perfil

**⋮ → Eliminar perfil** (o, en la biblioteca, selecciona varios y presiona **Eliminar**). El perfil se borra **para siempre**, con sus mundos, mods y capturas: no va a la papelera. Por eso Havi Hub te muestra antes lo que se va a perder y te pregunta si lo eliminas. Si quieres guardar un mundo, haz una copia antes desde la pestaña **Mundos**: tus copias (y las que hace el juego con **Hacer copia de seguridad**) no se borran con el perfil, pasan a la carpeta `havihub-world-copies` de tus datos y Havi Hub te dice dónde quedaron. Las que se hacen solas antes de actualizar sí se borran.

### Buscar un ajuste, jugar desde el ícono y ver tu año

- **Ajustes** tiene un buscador: escribe «memoria» o «idioma» y te lleva a esa opción.
- Clic derecho en el ícono de Havi Hub junto al reloj (en Windows, también en la barra de tareas): tus últimos perfiles, para jugar de una vez.
- **⋮ → Tu año en Minecraft**: tus horas, tu perfil favorito, tus rachas y tu día más jugado. Se calcula en tu PC y no se envía a nadie. Lo de antes sale de los registros del juego.

### Liberar espacio en el disco

**Ajustes → Descargas → Espacio en disco → Calcular** muestra cuánto ocupa cada perfil. También ofrece quitar los registros de hace más de dos semanas (van a la papelera) y los Javas y versiones del juego que ningún perfil usa (si hacen falta después, se descargan solos).

### Qué hace la X de la ventana

La X (y **Alt+F4**) cierra Havi Hub como cualquier programa, sin preguntar nada.

Si prefieres que se quede abierto junto al reloj: **Ajustes → Launcher → Comportamiento → Al cerrar la ventana → "Al cerrar con la X, dejar Havi Hub en la bandeja"**. Así la X lo esconde en la bandeja y vuelve con un clic en su ícono. Para salir del todo: clic derecho en el ícono → **Salir de Havi Hub**.

Si algo se está descargando, importando o instalando, igual te pregunta antes de cerrar (punto 4).

### Qué hace Havi Hub al iniciar el juego (por ejemplo, esconderse de Alt+Tab)

1. Abre **Ajustes → Launcher → Comportamiento → Al iniciar el juego**.
2. En **Havi Hub**, elige una opción:
   - **Sigue abierto**.
   - **Se minimiza**: vuelve solo a la pantalla cuando cierras el juego. En Hyprland, Sway, niri y otros escritorios en mosaico, que no minimizan ventanas, Havi Hub se esconde en la bandeja en su lugar.
   - **Se esconde en la bandeja hasta que cierres el juego**: queda junto al reloj, sin aparecer en Alt+Tab ni en la barra de tareas, y vuelve solo cuando cierras el juego. Si lo necesitas antes, haz clic en su ícono junto al reloj (en Windows, si no lo ves, abre la flechita **^**).
   - **Se cierra** (si algo se está descargando o instalando, cuando termine).
   Havi Hub se aparta cuando el juego ya está abierto. Hasta entonces, lo que se descarga para abrirlo sale en **Descargas** (la flechita de arriba a la derecha), y ahí lo puedes cancelar.
3. Tras **un minuto** escondido en la bandeja, Havi Hub guarda su ventana y **le deja esa memoria al juego** (unos 130 MB menos). Al volver tarda un segundo y abre en la misma página. Las descargas y el juego siguen igual. Para apagarlo: **Ajustes → Launcher → Comportamiento → Al cerrar la ventana → "Liberar memoria mientras está en la bandeja"**.

> **Sin ventanas de por medio**: el motor de juego (Prism Launcher) prepara y abre Minecraft sin mostrar ninguna ventana suya, en Windows y en Linux. Si se detiene a preguntar algo, lo resuelve Havi Hub: sin internet, el juego se abre sin conexión; si tu cuenta tiene que iniciar sesión otra vez, te lo pide y después sigue con el juego. Solo si no sabe qué pregunta te muestra su ventana. (En un Windows sin los componentes de Visual C++ de Microsoft, o con otra versión del motor elegida por ti, el motor sí crea sus ventanas y Havi Hub las oculta en cuanto aparecen: alguna puede asomar un instante.)

> **Si un perfil tarda en abrir**: Havi Hub anota cuánto tardó cada paso en su propio registro (`havihub.log`, en las líneas que empiezan por `[start]`). La primera partida de un perfil es la más lenta: descarga el juego y revisa cada mod. Las siguientes solo revisan lo que cambió. Lo que tarda después, con la ventana de Minecraft ya abierta, son los mods cargando.

## 6. Los mods, shaders y demás de un perfil

### Mosaico, tabla o lista

1. En el contenido del perfil, presiona el botón **Vista** (a la derecha, junto a la lupa).
2. Elige **Mosaico** (tarjetas con imagen), **Tabla** (columnas que se pueden ordenar) o **Lista** (con descripción, categorías y descargas).
3. La vista que elijas queda para todos los perfiles.

Lo que tiene una **actualización** aparece siempre arriba de la lista. Para buscar, presiona la **lupa**: el buscador se abre hacia la izquierda.

### Abrir la página de un mod

Haz clic en el **nombre** de cualquier mod, resource pack, shader o data pack del perfil: se abre su página (descripción, versiones y galería). Si el archivo lo agregaste a mano y no está en CurseForge ni en Modrinth, Havi Hub te lo dice.

### Cambiar de versión (más nueva o más antigua)

1. En la fila del mod presiona el botón **⇄** (**Cambiar versión**), o clic derecho / **⋮** → **Cambiar versión…**
2. A la izquierda ves las versiones que funcionan con tu perfil (versión de Minecraft y cargador). Arriba puedes buscar por nombre y activar **Mostrar incompatibles** para ver todas.
3. Cada versión dice si es **Release**, **Beta** o **Alpha**, y tiene marcas:
   - **Actual**: la que tienes.
   - **Anterior**: la que usabas **antes de actualizar**.
4. Haz clic en una para ver sus **notas de cambios** a la derecha.
5. Presiona **Cambiar a …**. Si el mod estaba desactivado, sigue desactivado.

> Cuando actualizas un mod, en su fila aparece **"Antes: 1.2.3"** con la versión que tenías. Haz clic ahí para volver a ella.

### Actualizar todo eligiendo qué

1. Presiona **Actualizar todo**.
2. Se abre **Actualizar proyectos** con la lista de lo que tiene versión nueva: **todos vienen marcados**.
3. Desmarca los que **no** quieras actualizar (o vuelve a marcarlos). Con **Ver** lees las notas de cambios de cada uno.
4. Presiona **Actualizar N proyectos**.

### Actualizar los mods de todos tus perfiles

1. Presiona **⋮** (arriba) → **Actualizar los mods de todos…**. Havi Hub busca versiones nuevas en cada perfil.
2. Desmarca los perfiles que no quieras tocar. El número de mods de cada uno se abre para ver cuáles son.
3. Presiona **Actualizar N mods**.

Antes de tocar cada perfil se guarda un punto en su **historial**, para volver atrás. Los mods que fijaste no cambian, los perfiles abiertos se saltan y los modpacks vienen sin marcar (conviene actualizarlos enteros).

### Actualizar un modpack

Los modpacks instalados desde CurseForge o Modrinth se pueden pasar a otra versión, **solo si tú quieres**: nada se actualiza solo.

1. Abre el perfil. Si salió una versión nueva para tu misma versión de Minecraft, arriba aparece **Actualizar modpack**. Para elegir cualquier otra versión, también puedes usar **⋮ → Actualizar modpack…**.
2. Elige la versión en la lista. A la derecha, **Qué cambia** te muestra antes de tocar nada qué mods **llegan**, cuáles tienen **versión nueva**, cuáles **se quitan** y cuántos **agregaste tú** (esos se quedan). Al lado están sus **Notas de cambios**.
3. Presiona **Actualizar a …**. También puedes volver a una anterior o reinstalar la que tienes.

Al actualizar:

- Se cambian los mods, paquetes de recursos y configuraciones que trae el modpack, y la versión de Minecraft y del cargador si la nueva lo pide.
- **Se mantiene** lo que agregaste tú (si es otra versión de un mod que el modpack trae, entra la del modpack y la tuya queda en la copia, salvo que la hayas fijado), los mods que fijaste, los que desactivaste (siguen desactivados en su versión nueva), lo que dejaste fuera al instalarlo, tus mundos, tu `options.txt` y tu lista de servidores.
- Lo que se reemplaza o se quita no se pierde: queda en la carpeta `.havihub-pack-backup` dentro del perfil (**⋮ → Abrir carpeta**). La copia de la actualización anterior también se guarda, en `.havihub-pack-backup.old`.
- Primero se descarga todo lo nuevo aparte; el perfil solo cambia si todas las descargas salieron bien. Si algo falla, o cierras Havi Hub a mitad de camino, el perfil vuelve a quedar como estaba.
- Si una actualización de una versión anterior de Havi Hub no terminó y dejó archivos solo en la copia, al abrir el perfil aparece **Faltan archivos de este perfil** con el botón **Recuperar archivos**, que los devuelve a su lugar.
- Cierra el juego antes. Para los modpacks de CurseForge hace falta la API key.

### Archivos compartidos entre perfiles

Si varios perfiles tienen el mismo mod (o paquete de recursos o shader), Havi Hub lo guarda **una sola vez** en el disco, y si otro perfil ya lo tiene, instalarlo no lo vuelve a descargar. Viene activado.

- Está en **Ajustes → Descargas → Archivos compartidos entre perfiles**. Ahí ves cuánto espacio ahorras, puedes **Juntar archivos repetidos** de perfiles que ya tenías, elegir el tamaño de la **Caché de archivos sin usar** (lo que quitas de un perfil se guarda por si lo vuelves a instalar) y **Vaciar caché**.
- Para dejar de usarlo, desactiva **Compartir archivos entre perfiles**. Tus perfiles siguen igual.
- Solo funciona si los perfiles están en el mismo disco. Si no (otro disco, una memoria USB), cada perfil guarda su copia, como siempre.
- Antes de compartir un archivo, Havi Hub comprueba que sea exactamente el mismo (por su huella SHA-1). Con el aislamiento activado, el juego puede leer los archivos compartidos, pero no cambiarlos. Mientras un perfil está abierto, lo que instales en él se guarda como copia propia.

### Un resource pack o shader en todos tus perfiles

1. En **Resource Packs** o **Shaders**, haz clic derecho en uno (o **⋮**) → **Poner en todos los perfiles**.
2. Se agrega a tus otros perfiles y a los que crees después, **sin ocupar espacio extra** (es el mismo archivo para todos). Un perfil que ya tenía un archivo con ese nombre se queda con el suyo.
3. En la lista aparece la marca **En todos**.

- Si lo eliminas de un perfil, solo se quita de ese perfil, y ahí no vuelve.
- Para deshacerlo: clic derecho → **Dejar solo en este perfil**. Se quita de los otros perfiles y va a la papelera, por si lo quieres de vuelta.

### Carpetas para ordenar mods, resource packs y shaders

1. Clic derecho en un mod (o **⋮**) → **Mover a carpeta…**, ponle un nombre (por ejemplo *Rendimiento*) y presiona **Mover**. Con varios seleccionados, usa **Mover a carpeta** en la barra de arriba.
2. Arriba de la lista aparecen las carpetas: **Todo**, cada carpeta y **Sin carpeta**, con cuántos tiene cada una. Haz clic en una para ver solo lo suyo.
3. También puedes **arrastrar** una fila (o las seleccionadas) sobre una carpeta.
4. Clic derecho en una carpeta → **Renombrar** o **Quitar carpeta** (lo que tenía queda en el perfil, sin carpeta).

Las carpetas son solo para ver: los archivos no se mueven y el juego los carga igual.

### Dependencias

Cuando instalas un mod que necesita otros, Havi Hub los instala también. En la lista:

- **Dependencia**: otro mod activado la necesita (pasa el mouse para ver cuál). Si intentas eliminarla, Havi Hub te avisa qué mods pueden dejar de abrir.
- **Sin usar**: se instaló sola para otro mod y ya ningún mod activado la necesita. El **filtro** → **Dependencias sin usar** las muestra todas.

Al eliminar un mod, si deja dependencias que ya nadie usa, Havi Hub te pregunta si quitarlas también (**Quitar** o **Dejarlas**).

### Pasar un perfil a otra versión de Minecraft

1. **⋮ → Opciones del perfil → Versión y cargador**, elige la versión y presiona **Guardar**.
2. Antes de cambiar nada, Havi Hub revisa tus mods y te muestra cuáles **funcionan** en la nueva versión (se actualizan), cuáles **no tienen versión todavía** (se desactivan, no se borran) y cuáles no pudo revisar.
3. Presiona **Cambiar igual** para seguir, o **Cancelar** para dejarlo como estaba. El cambio queda en el historial del perfil (**Avanzado → Historial**), por si quieres volver atrás.

## 7. Agregar mods, resource packs, shaders, data packs y mapas a un perfil

1. Abre un perfil → **Agregar contenido** (en Modrinth: **Explorar contenido**).
2. Arriba ves el perfil y una búsqueda grande.
3. **Vienen puestos los filtros de ese perfil**, y puedes quitarlos:

   | Tipo | Filtros que vienen puestos |
   |---|---|
   | **Mods** | La **versión exacta** del perfil y **su cargador** (Fabric, Forge, NeoForge, Quilt). |
   | **Data packs** | La versión exacta del perfil (cambian mucho entre versiones). |
   | **Shaders** | Ninguno de versión; necesitan un perfil con cargador (Iris, Oculus u OptiFine). |
   | **Resource packs** | Ninguno: los antiguos también funcionan. |
   | **Mapas** | La versión del perfil **o anteriores** (el juego actualiza los mundos antiguos). |

4. Para quitar un filtro, presiona la **x** de su etiqueta (o **Ver todos**). Para volver a los del perfil: **Restablecer filtros**.
5. Lo que **no sirve en ese perfil no se puede instalar**: su botón dice **No compatible** y, al pasar el mouse, explica por qué (por ejemplo, "Este mod no tiene versión para 1.21.8 con Fabric").
6. Un perfil **vanilla** (sin cargador) **no acepta mods ni shaders**, ni desde el perfil ni desde **Descubrir**: solo resource packs, data packs y mapas.
7. Presiona **Instalar** en el que quieras. Cuando termina, dice **Instalado**. Havi Hub elige la versión que corresponde a tu perfil.
8. Para volver al perfil: en CurseForge, la **X** de arriba a la derecha; en Modrinth, la flecha **←**.
9. **Ocultar ya descargados** (en Modrinth, el interruptor de la columna de filtros) saca de la lista lo que ya está en el perfil. Si en una página queda poco, Havi Hub trae las siguientes solo, sin que tengas que bajar ni apagarlo. Si ya tienes todo lo que encontró la búsqueda, lo dice y te ofrece **Mostrar también los descargados**.

### Agregar archivos que ya descargaste

1. Abre el perfil y **arrastra los archivos** desde tu carpeta de descargas a cualquier parte de la ventana, o usa **Agregar archivos…** (en Modrinth: **Subir archivos**).
2. Cada archivo va a su sitio según lo que trae: mods, resource packs, shaders o mapas. Con un data pack, Havi Hub te pregunta en qué mundo va; un modpack se importa como un perfil nuevo.
3. Si es un `.zip` o una carpeta con mods adentro, te ofrece sacarlos y agregarlos uno por uno (el juego no lee los que están dentro de un `.zip`).

- Si algo no va a funcionar en ese perfil (es vanilla, el mod es para otro cargador, ya estaba), te lo dice y te ofrece cómo arreglarlo.
- También puedes moverlos a mano: **Abrir carpeta** → `mods`, `resourcepacks` o `shaderpacks`. La lista se actualiza sola. Si un mod queda en una carpeta donde el juego no lo busca, aparece un aviso con **Mover a mods**.
- Con el juego abierto, los mods nuevos se cargan la próxima vez que lo abras.

### No volver a ver un proyecto

¿Hay un mod o modpack que no quieres ver nunca más? Haz **clic derecho** sobre él → **No mostrar más** (o **No mostrar más** en su página). Desaparece de Explorar, Descubrir, el Inicio y Agregar contenido, en los dos diseños; si está en CurseForge y en Modrinth, se oculta en los dos.

- Te equivocaste: **Deshacer** en el aviso que aparece.
- Para verlo de nuevo más tarde: **Ajustes → Addons → Proyectos ocultos → Mostrar de nuevo**, o **Mostrar de nuevo en las listas** en su página.

El mismo clic derecho, en Explorar, Descubrir, el Inicio (diseño Modrinth) y Agregar contenido, también trae **Ver detalles**, **Instalar**, **Abrir en CurseForge/Modrinth** y **Copiar enlace**.

### Avisos de los mods

Algunos mods llevan etiquetas de aviso en su tarjeta, en Explorar, Descubrir, Agregar contenido, su página y la lista de mods del perfil: **Telemetría** (envía datos tuyos), **Anuncios**, **Usa mucho procesador**, **Usa mucha memoria**, **Incompatible**, **Puede dañar mundos**, **Abandonado** o **Hay que configurarlo**. Al pasar el mouse ves el aviso; con un clic, todos, cada uno con **Ver la fuente**. Son solo información: no impiden instalar ni usar el mod.

La lista está escrita a mano en [`src/shared/mod-notes.json`](src/shared/mod-notes.json): cada aviso de un mod necesita una fuente que lo pruebe (el código del mod, su política de privacidad, un reporte en su GitHub), y sin ella no se acepta. Los de un modpack pueden ir sin enlace: lo que le falta o lo que trae a veces solo se ve al abrirlo, porque su página no lo dice; en su tarjeta dicen **Sin enlace: se ve al abrir el modpack**. Havi Hub trae una copia y, una vez al día, busca una más nueva en GitHub (si no hay red, usa la suya). Para proponer un aviso, abre una solicitud de cambios que lo agregue con su fuente. El formato:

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

- `kind`: `malware`, `corruption`, `telemetry`, `ads`, `incompatible` (con `"with": ["otro mod"]`), `missingMods` (un modpack que obliga a descargar aparte mods que no trae), `bloated` (un modpack que trae muchos mods que no son para lo que promete), `cpu`, `memory`, `abandoned`, `needsConfig` u `other`.
- `severity`: `danger` (rojo), `warn` (amarillo) o `info`.
- `hosts` (opcional): los servidores a los que el aviso explica que se conecta el mod, como `["data-v2.polyfrost.org"]`. Sus conexiones a ellos (y a sus subdominios) ya no salen como avisos detectados en tu PC.
- Al cambiar la lista, sube `version` en uno: Havi Hub solo cambia a una lista con un número mayor.

**Modpacks.** Un modpack puede tener sus propios avisos en la misma lista (con su proyecto de Modrinth o CurseForge en `match`), por ejemplo **Le faltan mods** si para jugarlo hay que descargar aparte mods que no trae, o **Modpack inflado** si trae muchos que no son para lo que promete. Salen en su tarjeta, en su página y en la cabecera del perfil instalado desde él. Además, se ven los avisos de los mods que trae: en la página del modpack salen solos, junto a los suyos, y la pestaña **Contenido** lista todos sus mods, resource packs y shaders, cada uno con sus avisos (Havi Hub lee solo la lista del modpack, sin descargarlo entero; si el sitio no lo permite, te ofrece descargarlo para verla). Si ya lo instalaste, su botón **Instalar** pasa a ser **Ver perfil**; al instalarlo con **Elegir el contenido**, cada mod lleva sus avisos y arriba sale un resumen. En la cabecera de cada perfil, un tag por tipo de aviso dice cuántos de sus mods lo tienen, y con un clic los ves mod por mod. Para proponer un aviso, **Proponer un aviso** en la página de un mod o modpack, o **Proponer un aviso para el modpack…** en el menú ⋮ del perfil: eliges el tipo, escribes qué pasa y pegas la fuente (en un modpack es opcional), y lo **Guardas**, lo copias o lo propones en GitHub. En los tres casos queda guardado en **Ajustes → Privacidad → Avisos en tu PC** (ver abajo) y se ve en sus tarjetas con borde discontinuo, como **Escrito por ti**. Para volver a la página de un modpack ya instalado, **Ver el modpack en Modrinth** (o **en CurseForge**) en el menú ⋮ del perfil.

**Avisos detectados en tu PC.** Con **Vigilar lo que hacen los mods** activado (pestaña **Avanzado → Seguridad** del perfil), al terminar cada partida Havi Hub mira lo que hizo cada mod y saca avisos por su cuenta:

- se conectó a una web que no es de Minecraft ni de Microsoft: **Telemetría**;
- se conectó a Modrinth, CurseForge o GitHub (suele ser para buscar actualizaciones), o a otro puerto: **Aviso**;
- leyó o escribió archivos fuera de la carpeta del juego (también contraseñas, cuentas o claves de otros programas), o inició un programa: **Aviso**;
- su código tiene señales graves (descarga código y lo ejecuta, un webhook de Discord…): **Malware**.

Lo anotado de una partida se guarda en la carpeta del juego, donde un mod puede escribir: un mod hecho para engañar puede esconderse o culpar a otro. Por eso cada aviso es de un archivo concreto (se ve su huella SHA-1), o de su proyecto si Modrinth o CurseForge reconocen ese mismo archivo.

Quedan **en revisión** en **Ajustes → Privacidad → Avisos en tu PC** y se ven en las tarjetas con borde discontinuo. Los de los mods de un perfil salen también en su pestaña **Avanzado → Seguridad**, en **Avisos de los mods de este perfil**, con las mismas acciones. Pueden ser normales para ese mod: **Descartar** los quita (y no vuelven aunque el mod lo repita); **Copiar para la lista** copia la entrada lista para `mod-notes.json`, y **Proponer en GitHub** (en los que escribiste tú, y en las señales del código de un mod reconocido) abre un reporte en GitHub con ella, que lees antes de enviarlo. En los dos casos falta la fuente (`evidence`) de cada aviso: lo que se mide en tu PC no enlaza a ningún sitio. En los textos, tu carpeta personal aparece como `~` y tu nombre de usuario como `<usuario>`. Nada se envía solo.

Ahí quedan también los avisos que escribes tú con **Proponer un aviso** (de un mod, un modpack o un servidor), enviados o no, marcados **Escrito por ti**: se copian o se proponen igual, y **Borrar** los quita (**Vaciar los avisos detectados** no los toca). Los de servidores se ven también junto al servidor, con borde discontinuo.

**Exportar todo (.zip)…**, en la misma sección, guarda en un `.zip` lo que Havi Hub sabe en tu PC y sirve para llenar las listas de avisos:

- `mod-notes.json` y `server-notes.json`: los avisos en revisión y los que escribiste, en el formato de las listas;
- `mods.json`: cada mod de todos tus perfiles, una vez (por su SHA-1), con su proyecto, las señales de su código que Havi Hub revisó y lo que hizo en las partidas grabadas: a qué servidores se conectó, qué programas inició y qué archivos usó fuera del juego y del sistema;
- `modpacks.json`: los modpacks de los que salieron tus perfiles y los mods que tienen ahora (pueden incluir mods que añadiste tú);
- `LEEME.txt`, que explica cada archivo.

Tu carpeta personal aparece como `~` y tu nombre de usuario como `<usuario>`; no van los nombres de tus perfiles ni las direcciones de tu red local. No se envía nada: tú decides a quién pasarlo.

### Qué tan conocido es un proyecto

Al lado de cada resultado, al explorar, hay un escudo chico con uno, dos o tres puntos encendidos: cuánta gente lo usa, si se actualiza seguido y hace cuánto existe. Al pasar el mouse dice el nivel (**Confianza alta**, **Confianza media** o **Poco conocido**) y por qué; en la página del proyecto también dice si su código es abierto. No es un aviso: Modrinth y CurseForge revisan todo lo que publican. Solo ayuda a elegir entre dos mods parecidos.

### ¿No sabes qué jugar?

En **Descubrir**, en Modpacks, la tarjeta **¿Qué quiero jugar?** hace tres preguntas: qué te gusta hacer (aventura, máquinas, magia, supervivencia difícil, misiones, de todo un poco o como el original; hasta tres), cómo es tu PC (ya viene elegido según su memoria) y si juegas solo o con amigos. Después muestra modpacks de Modrinth y CurseForge que encajan, cada uno con por qué encaja, su escudo de confianza y **Instalar**. Si tu PC es de gama baja, los modpacks livianos van primero y los de cientos de mods quedan al final. **Cambiar respuestas** vuelve atrás; el nombre de cada modpack abre su página.

### Instalar desde Descubrir (sin abrir un perfil)

1. Presiona **Instalar** en un mod, shader, etc. En el diseño CurseForge, el botón aparece al pasar el mouse por la tarjeta.
2. Aparece la lista de **tus perfiles compatibles**: elige uno.
3. Los que no sirven están abajo, en **No compatibles**, con el motivo de cada uno.
4. Si ninguno sirve, presiona **Crear un perfil compatible**: Havi Hub propone la versión y el cargador correctos y lo instala ahí.

### Mods que su autor solo deja descargar desde CurseForge

Algunos autores no permiten que otros programas descarguen sus archivos. Havi Hub lo resuelve solo, en este orden:

1. Busca **el mismo archivo** en Modrinth (lo comprueba byte por byte). Si está, lo baja de ahí y no ves nada.
2. Si no, abre **la página oficial de descarga de CurseForge** en una ventana de Havi Hub. La descarga empieza sola en unos segundos y queda instalada en el perfil. Si la página te pide algo (por ejemplo, confirmar que no eres un robot), hazlo ahí.
3. Si prefieres tu navegador, presiona **Usar mi navegador**: se abre la página de cada archivo; lo descargas y Havi Hub **lo encuentra en tu carpeta de Descargas** y lo instala solo.
4. En un modpack con varios archivos así, verás la lista con el avance (**"2 de 5 listos"**). Puedes **Detener** y **Reintentar** después.
5. Cómo se comportan estos pasos (buscar en Modrinth, mover lo que bajaste desde tu carpeta de Descargas y cuál es esa carpeta) se elige en **Ajustes → Descargas → Mods que CurseForge no deja descargar**.

> Los **mapas** de CurseForge se instalan directo en el perfil. Los **data packs** te dejan elegir en qué mundo se instalan ("Instalar en:").

## 8. Grupos

En el diseño CurseForge, cada grupo es un mosaico grande con las imágenes de sus perfiles, o con la imagen que le pongas.

### Ponerle una imagen a un grupo

1. Presiona el menú **⋮** del grupo (en Modrinth: **⋯**, a la derecha del nombre del grupo) → **Cambiar imagen…**
2. Elige un **Fondo** y, en la lista de la derecha, un símbolo, o presiona **Usar una imagen propia…** (igual que los íconos, punto 9).
3. Presiona **Guardar ícono**. Para volver a las imágenes de sus perfiles: **⋮** → **Quitar imagen**.

La imagen se guarda en Havi Hub y se mantiene si cambias el nombre del grupo.

### Ordenar perfiles a tu gusto

Arrastra un perfil y suéltalo sobre otro: queda justo antes o después, según la mitad donde lo sueltes (una línea te muestra dónde). El orden pasa a **Ordenar → Personalizado** y se mantiene; el aviso de abajo tiene **Deshacer**. En Modrinth, si lo sueltas sobre un perfil de otro grupo, también pasa a ese grupo.

### Mover perfiles entre grupos

1. **Mantén apretado el clic** sobre un perfil y arrástralo.
2. Suéltalo:
   - **sobre otro grupo** para moverlo ahí;
   - en la barra **"Suelta para mover"** que aparece abajo mientras arrastras: **Mis perfiles (sin grupo)** (en Modrinth: **Sin grupo**) lo **saca del grupo**, y cada grupo lo mueve ahí;
   - también sirve soltarlo en la pestaña **Mis perfiles** (CurseForge) o en el botón **Inicio** (▶, Modrinth) para sacarlo del grupo.
3. Un aviso abajo te confirma dónde quedó.

## 9. Íconos e imágenes de tus perfiles

### Cambiar ícono

1. Clic derecho en el perfil (o su menú **⋮**) → **Cambiar ícono…** Al **crear** un perfil: haz clic en el ícono o en **Cambiar ícono**.
2. A la izquierda ves cómo queda en tres tamaños, el botón **Aleatorio** y tus **Recientes**.
3. A la derecha elige un **Fondo** (la fila se desliza con la rueda del mouse) y, debajo, un símbolo.
4. Presiona **Guardar ícono**. También se ve en Prism Launcher.

Los símbolos son **bloques y objetos de Minecraft** (más de 400: bloque de pasto, dinamita, espadas, perla de ender…), con las texturas del propio juego sobre el fondo de color.

> **De dónde salen las texturas:** Havi Hub las lee del **Minecraft que ya está en tu PC** (el archivo del juego que se descarga para jugar). Si todavía no hay ningún Minecraft descargado (o solo uno anterior a 1.13), baja ese archivo una vez desde los servidores de Mojang (unos 30 MB) antes de entrar, en el paso **Preparando Minecraft** de la bienvenida. Havi Hub no trae texturas de Mojang dentro del instalador.

### Usar tu propia imagen, sin perder calidad

1. En la misma ventana de **Cambiar ícono…**, presiona **Usar una imagen propia…**
2. Elige o arrastra la imagen. Puedes **Recortar** o **Encajar** y hacer zoom.
3. Presiona **Guardar**. Una imagen cuadrada de 3840×3840 se guarda **igual, byte por byte**; si la recortas, se guarda al tamaño real del recorte, sin comprimir.

## 10. Compartir un perfil con tus amigos

1. Clic derecho en el perfil (o **⋮**) → **Compartir perfil**.
2. Elige cómo compartirlo:
   - **Otro launcher**: un archivo para el launcher que usan tus amigos. Eliges el launcher y Havi Hub dice cómo abrirlo allí:
     - **CurseForge** y **FTB App** (.zip): en CurseForge, **Importar** junto a **Crear perfil**; en la app de FTB, **Importar**. Los mods, resource packs y shaders de CurseForge van como enlaces (el archivo pesa poco); lo demás va dentro del .zip.
     - **Modrinth** y **ATLauncher** (.mrpack): en la app de Modrinth, **Crear instancia → Desde archivo**; en ATLauncher, **Instancias → Importar**.
     - **Prism Launcher** (.zip): una copia del perfil para Prism Launcher o Havi Hub.
     - **Technic** (.zip): Technic no abre archivos. Sube el .zip a la nube (Drive, Dropbox…) y publícalo en technicpack.net con **Crear modpack**; tus amigos lo buscan en Technic por su nombre. El .zip ya trae lo que Technic necesita para arrancar Fabric, Quilt, Forge o NeoForge.
   - **Servidor**: solo lo que necesita un servidor para jugar ese perfil (un modpack de CurseForge o Modrinth, o uno armado a mano). Havi Hub marca solo los mods que también van en el servidor y deja fuera los que son solo de cliente (shaders, minimapas, menús…), según lo que dice cada mod, Modrinth y CurseForge. Los que nadie dice dónde funcionan aparecen como **Sin confirmar** y se incluyen por si acaso. Puedes cambiar cualquiera antes de exportar. El .zip trae los mods, la configuración (`config/`, `defaultconfigs/`, `kubejs/`…) y un `LEEME-SERVIDOR.txt` con el loader y la versión que hay que instalar en el servidor.
   - **Red local**: a otro equipo de tu red, con un código.
3. En **Qué incluir** marcas lo que va: mods, resource packs, shaders, ajustes del juego, configuración de los mods, servidores guardados y mundos. Con **Elegir** escoges uno por uno (por ejemplo, solo un mundo). Los mundos parten sin marcar porque pueden pesar bastante.
4. Presiona **Exportar** y elige dónde guardarlo.

> **¿Y el código de CurseForge?** Los códigos de perfil los crea solo la app de CurseForge, con tu cuenta, y duran 7 días; CurseForge no deja que otras apps los creen. Para compartir con código: importa el `.zip` en CurseForge y usa **Compartir perfil** ahí.

## 11. Sincronizar perfiles con Prism Launcher, CurseForge y Modrinth

Es una función **experimental**: antes de usarla, guarda una copia de los mundos que te importen. Todo se hace en una sola ventana: **Ajustes → Launcher → Sincronizar perfiles → Sincronizar perfiles…**

Un perfil sincronizado usa **una sola carpeta** en todos los launchers: juegas en Prism Launcher, CurseForge, Modrinth o Havi Hub y los mundos, mods y ajustes son los mismos. Cada launcher conserva sus cuentas y su configuración.

### Prism Launcher (todos los perfiles a la vez)

Havi Hub y Prism Launcher usan **la misma carpeta de perfiles**. **El motor, las cuentas y los ajustes de cada launcher siguen separados.**

1. En **Sincronizar perfiles…**, en la parte de **Prism Launcher**, presiona **Compartir**.
2. Elige tu Prism Launcher (Havi Hub lo busca solo; si no aparece, **Elegir carpeta…**).
3. Marca los perfiles de Havi Hub que quieres pasar a la carpeta compartida. Los que no marques quedan guardados en Havi Hub y vuelven si dejas de compartir.
4. Presiona **Compartir perfiles**.

> No abras **el mismo perfil** en Havi Hub y en Prism Launcher al mismo tiempo.

Para dejar de compartir: **Dejar de compartir**, en la misma ventana. Los perfiles compartidos siguen en Prism Launcher.

### CurseForge y la app de Modrinth (perfil por perfil)

1. **Cierra CurseForge y la app de Modrinth** (si están abiertos, Havi Hub te avisa).
2. En **Sincronizar perfiles…** verás tres listas:
   - **Parecen el mismo perfil**: el mismo nombre, versión y cargador en dos o más launchers. Marca los que quieres juntar, elige cuál pone **sus mods y ajustes** y presiona **Sincronizar**. Los mundos, capturas y paquetes de recursos de todos se juntan; nada se borra (lo que no quepa queda en una copia de respaldo dentro de la carpeta compartida).
   - **Perfiles de CurseForge y Modrinth**: presiona **Traer a Havi Hub sincronizado** y el perfil aparece en Havi Hub **sin copiarlo** (usa la misma carpeta).
   - **Sincronizados**: lo que ya está unido. **Dejar de sincronizar** le devuelve a ese launcher su propia copia completa.
3. Para que un perfil de Havi Hub aparezca en CurseForge o Modrinth: crea ahí un perfil con la **misma versión y cargador**, y vuelve a **Sincronizar perfiles…** para unirlos.

> Los perfiles sincronizados con CurseForge y Modrinth viven en la carpeta de datos de Havi Hub (`%APPDATA%\havihub\launcher\synced` en Windows, `~/.local/share/havihub/launcher/synced` en Linux). Desinstalar Havi Hub **no** la borra. Si borras un perfil en un launcher, solo se quita su enlace: los demás siguen teniendo todo.

En **Ajustes → Launcher → Sincronizar perfiles** ves un resumen de lo que está sincronizado.

## 12. Capturas de todos tus perfiles

1. Abre **Capturas** (CurseForge: pestaña de arriba; Modrinth: el ícono de imagen a la izquierda).
2. Están todas tus capturas (F2 en el juego), agrupadas por día: **Hoy**, **Ayer**, y luego la fecha.
3. Filtra con los menús de arriba: **instancia**, **grupo**, **versión de Minecraft**, **fecha** (hoy, últimos 7 o 30 días, este año o un mes en particular) y **orden** (más recientes o más antiguas primero).
4. Haz clic en una para verla en grande. Muévete con **← →** (o las flechas de los lados).
5. Arriba, a la derecha, están los botones con su nombre: **Copiar** (la deja en el portapapeles para pegarla con Ctrl+V), **Carpeta** (la muestra en su carpeta), **Abrir** (con el visor de fotos del sistema), **Eliminar** (también con **Supr**) y **Cerrar** (también con **Esc**). A la izquierda, el nombre del perfil te lleva a él.

**Los videos que exportas** con Flashback, Replay Mod y otros mods salen ahí también, y en la pestaña **Capturas** de su perfil. Un clic los reproduce; los formatos que Havi Hub no sabe mostrar se abren en tu reproductor. Cuando hay alguno, arriba aparece un menú para ver solo las capturas o solo los videos.

## 13. Servidores

### Descubrir servidores
1. Abre **Servidores → Descubrir**. Arriba están los servidores más conocidos (Hypixel, CubeCraft, UniversoCraft, LibreCraft y otros; con Havi Hub en español, los de habla hispana primero) y después la lista de servidores de Modrinth. Un servidor que está en las dos aparece **una sola vez**.
2. Cada servidor muestra jugadores conectados, la **latencia medida desde tu PC** (verde, amarilla o roja) y, si los tiene, cuántas veces se jugó en 2 semanas, región, categorías y su **modpack**. En los conocidos, el ícono junto a la dirección **copia la IP**. Haz clic en un servidor para ver su ficha: su descripción, sus jugadores, su versión y su dirección para copiar.
3. Filtra a la izquierda: solo en línea, orden, tipo (vanilla o con modpack), versión, región, idioma y categorías. Los servidores conocidos no dicen su versión, región ni categorías: con esos filtros puestos no aparecen.
4. **Jugar**:
   - servidor vanilla: eliges con qué perfil entrar o creas uno nuevo con la versión que recomienda el servidor (en los conocidos, una versión reciente de Minecraft);
   - servidor con modpack: Havi Hub instala ese modpack (o usa el que ya tienes).
   Antes de empezar, Havi Hub te dice qué va a pasar (qué modpack instala y con qué perfil se abre el juego). El servidor queda en la lista de multijugador de ese perfil y el juego entra directo.
5. **+** agrega el servidor a la lista de multijugador del perfil que elijas, sin abrir el juego.

Las direcciones de los servidores pueden cambiar con el tiempo: si uno aparece sin conexión durante días, revisa la dirección en su página web.

### Mis servidores
Los servidores guardados en todos tus perfiles, con **Entrar**, editar y quitar.

### Avisos de los servidores
Algunos servidores llevan etiquetas de aviso junto a su nombre, en **Descubrir** y en **Mis servidores**: **Estafa**, **Pagar para ganar**, **Apuestas** (cajas o ruletas que se compran con dinero real), **Pide tus datos**, **No verifica cuentas**, **Muchos tramposos**, **Mala moderación**, **Anuncios**, **Necesita un mod**, **Cerrado** o **Aviso**. Al pasar el mouse ves el aviso y, con un clic, todos, cada uno con **Ver la fuente**. No impiden entrar; con un aviso grave (en rojo, como una estafa), **Jugar** y **Entrar** te lo muestran antes y preguntan.

Salen de dos sitios:

- la lista escrita a mano en [`src/shared/server-notes.json`](src/shared/server-notes.json), que Havi Hub busca en GitHub una vez al día, como la de los mods. Cada aviso necesita una fuente (su tienda, sus reglas, una noticia);
- lo que el servidor dice de sí mismo en Modrinth: si marca **Sin cuenta premium**, sale **No verifica cuentas**, con su página como fuente.

El ícono de etiqueta de cada servidor abre **Proponer un aviso**. Ahí eliges el tipo y la gravedad, escribes qué pasa y pegas la fuente. Después puedes **copiar la entrada** para la lista o **proponerla en GitHub**, que abre un reporte que lees antes de enviarlo. La propuesta lleva la dirección del servidor. El formato:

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

- `address`: un dominio también vale para sus subdominios y puertos (`ejemplo.net` cubre `mc.ejemplo.net:25566`); una IP solo vale para ella misma.
- `kind`: `scam`, `payToWin`, `gambling`, `privacy`, `noAuth`, `cheating`, `moderation`, `ads`, `needsMod`, `closed` u `other`.
- `severity`: `danger` (rojo), `warn` (amarillo) o `info`. Al cambiar la lista, sube `version` en uno.

## 14. Temas

### Tamaño de la interfaz
**Ajustes → Temas → Tamaño de la interfaz**: mueve el control y **suelta**. El tamaño nuevo se aplica al soltar (mientras arrastras, solo ves el número).

### OLED
**Ajustes → Temas → OLED** (o **Modrinth OLED** en el diseño Modrinth): negro puro donde no hay contenido (en pantallas OLED esos píxeles se apagan).

### Temas de temporada (se ponen solos, en los dos diseños)
| Tema | Cuándo | Qué trae |
|---|---|---|
| **Halloween** | 25 de octubre al 1 de noviembre | Colores de noche, **calabazas y murciélagos de Minecraft**, la luna del juego y un paisaje de bloques |
| **Navidad** | 1 al 26 de diciembre | Luces, **la nevada de Minecraft**, un **trineo con renos** que cruza la ventana y pinos nevados |
| **Año Nuevo** | 27 de diciembre al 2 de enero | Cuenta regresiva, **el reloj de Minecraft marcando tu hora** y **fuegos artificiales del juego al llegar las 00:00** de tu PC (sus chispas, su cohete y sus sonidos). Si a esa hora estabas jugando o Havi Hub estaba en la bandeja, te esperan hasta las 6 de la mañana |

- Cada uno se adapta al diseño que uses: en Modrinth los colores salen de la paleta de Modrinth, y los adornos van en su barra de arriba y en su barra de íconos.
- **Tu tema manda**: si eliges un tema predefinido o cambias un color mientras dura una temporada, se ve tu tema hasta que termine; la nieve, las luces, la cuenta regresiva y los fuegos artificiales se quedan, y el paisaje de abajo se quita, porque va con los colores de la temporada. Para volver a los colores de la temporada: **Ajustes → Temas → Temas predefinidos → Volver al tema de Navidad** (o de Halloween, o de Año Nuevo), arriba de los demás temas; o **Temas de temporada → Colores de la temporada**. La temporada siguiente vuelve con sus colores.
- **Opacidad del fondo de abajo** (las calabazas, los pinos nevados o el pueblo): un solo ajuste para los tres, debajo de la lista en **Temas de temporada**. La nieve de Navidad tiene su propio ajuste mientras dura.
- El primer día te aparece un aviso que dice dónde apagarlo: **Ajustes → Temas → Temas de temporada**. Ahí cada uno tiene su interruptor. Lo que trae cada temporada es sorpresa, aunque hay un truco para verlo antes: está a la vista, si te pica la curiosidad.
- Fuegos artificiales: los mismos tipos del juego (bola pequeña con destello, explosión con color que se desvanece, explosión con destello, estrella con estela) más bola grande; la de forma de creeper es un **corazón**. Si tienes Minecraft descargado en tu PC, suenan con **los sonidos del propio juego**; si no, con sonidos parecidos.
- **Aviso de los sustos**: cuando empieza la semana de Halloween (no al abrir Havi Hub), aparece un aviso que explica los sustos (una figura salta a la pantalla, con un sonido fuerte y la imagen parpadeando). Si tienes epilepsia fotosensible, un problema del corazón o ansiedad, o no te gustan los sustos, presiona **Desactivar los sustos**. Sale una vez al año, antes de cualquier susto, y no aparece si ya los desactivaste.
- **Sustos ocultos** (solo en Halloween): al abrir Havi Hub hay **1 posibilidad en 40** y en cada clic **1 en 1.500**, como máximo **una vez al día**. Nunca aparece con **Reducir animaciones**. Puedes probarlo o apagarlo en **Temas de temporada → Sustos ocultos**.

## 15. Teclas de Minecraft (todas, personalizables)

1. Abre **Ajustes → Minecraft → Teclas**. Están todas las del menú de Controles de Minecraft: movimiento, juego, inventario, creativo, multijugador, varios, espectador y depuración.
2. Haz clic en una tecla y presiona la nueva. También sirven **todos los botones del mouse**, incluidos los laterales (**atrás** y **adelante**): mientras eliges una tecla, esos botones solo sirven para asignarla y no te cambian de página. Cuando no estás asignando, el botón **atrás** del mouse vuelve a la página anterior como siempre. **Esc** deja la tecla sin asignar.
3. Si una tecla ya la usa otra acción, aparece un **⚠** rojo (pasa el mouse para ver cuál).
4. El ícono del reloj (a la derecha) la devuelve a la de Minecraft.
5. Se aplican solas a los perfiles nuevos. Para los que ya tienes: **Aplicar las teclas a todos los perfiles** (cierra el juego antes).
6. Para que un solo perfil deje los controles que tiene (los de un modpack, por ejemplo) y use los tuyos: **Opciones del perfil → Opciones del juego → Controles → Usar mis controles** y **Guardar**. Cambia todas las teclas de Minecraft, la sensibilidad, el mouse invertido y el salto automático; las teclas de los mods se quedan como están.

Funciona también con versiones antiguas (1.12 y anteriores).

## 16. Cuentas

- **Tus sesiones van cifradas**: lo que te permite entrar sin escribir otra vez la contraseña se guarda cifrado con la protección del sistema (en Windows, la de tu usuario; en Linux, el llavero, como GNOME Keyring o KWallet) mientras no hay un juego abierto, así que una copia de la carpeta o un respaldo no lo lleva. Mientras juegas, el motor lo necesita sin cifrar, y se vuelve a cifrar al cerrar el juego (si cierras Havi Hub mientras juegas, al volver a abrirlo). Se puede apagar en **Ajustes → Privacidad → Cuentas**; si el equipo no tiene esa protección, o usas una carpeta de datos que no es la de Havi Hub, se guardan como siempre.
- **Si importaste tus cuentas de Prism Launcher**, tienen que iniciar sesión una vez: en **Ajustes → Cuentas** aparecen con **"tiene que iniciar sesión de nuevo"** y un botón **Iniciar sesión**. Si te toca jugar antes, Havi Hub te lo pide al presionar **Jugar**.
- **Para agregar otra cuenta de Microsoft:**
  1. Abre tu cuenta (CurseForge: arriba a la derecha; Modrinth: abajo a la izquierda o **Jugando como**) → **Agregar cuenta**.
  2. Presiona **Iniciar sesión con Microsoft**.
  3. Se abre la ventana de inicio de sesión (se llama **Havi Hub**). Inicia sesión ahí.
  4. Cuando termines, la cuenta aparece sola y el navegador muestra la página **"Cuenta conectada"** de Havi Hub.
- **Para iniciar sesión en otro navegador o en el celular:** no copies la dirección de la página de Microsoft que se abrió: a mitad del inicio de sesión esa dirección solo sirve en ese navegador, y en otro Microsoft responde *"The application is a first party application…"*. Abre **microsoft.com/link** (Havi Hub tiene un botón para copiarlo mientras esperas) y escribe el código que muestra la ventana de inicio de sesión.

### El nombre que muestra la página de Microsoft

Havi Hub inicia sesión con **su propia aplicación de Microsoft**, aprobada por Mojang, así que la página de permisos de Microsoft dice **Havi Hub**. Esa misma aplicación aparece en la lista de aplicaciones con acceso a tu cuenta de Microsoft, por si algún día quieres quitarle el permiso.

Si prefieres usar una aplicación tuya:

1. Registra una aplicación en **Microsoft Entra (Azure)** → **Registros de aplicaciones → Nuevo registro**, con cuentas personales de Microsoft y el nombre **Havi Hub**.
2. Pide a Mojang que apruebe esa aplicación para usar los servicios de Minecraft (tienen un formulario de revisión en su página de ayuda; puede tardar varios días). Sin esa aprobación, el inicio de sesión falla.
3. Copia su **Id. de aplicación (cliente)**.
4. En Havi Hub: **Ajustes → Avanzado → Inicio de sesión de Microsoft**, pégalo y presiona **Guardar**.
5. **Vuelve a agregar tus cuentas de Microsoft** (las anteriores quedaron unidas a la aplicación antigua). Para volver a la de Havi Hub, deja el campo vacío y presiona **Guardar**.

### Cuenta offline (como en Prism Launcher)

Solo se puede agregar si **ya tienes una cuenta de Microsoft con Minecraft** en Havi Hub (igual que en Prism Launcher).

1. Abre tu cuenta → **Agregar cuenta offline** (también en **Ajustes → Cuentas**).
2. Escribe el nombre de jugador: de 3 a 16 caracteres, solo letras, números y guion bajo.
3. Presiona **Agregar**. Para jugar con ella, elígela en el menú de tu cuenta.

Sirve para jugar sin internet, en LAN o en servidores en modo offline. No entra a servidores que verifican la cuenta y no puede cambiar su skin online.

Havi Hub le pone la skin del jugador que tiene ese nombre, si existe (también a las que ya tenías). Es la que ves en Havi Hub: dentro del juego, Minecraft no carga skins para las cuentas offline.

## 17. CurseForge y su API key

**Normalmente no tienes que hacer nada.** Modrinth funciona sin configurar nada, y las versiones publicadas de Havi Hub ya traen su key de CurseForge (una clave que CurseForge le pide a cada app). Lo dice en **Ajustes → Addons → API key de CurseForge**.

Solo hace falta una tuya si compilaste Havi Hub tú, o si usas una versión de prueba que no la trae. Sin ninguna key puedes buscar en CurseForge, pero no descargar: la búsqueda va por Curse Tools (api.curse.tools) o, si no responde, por MCIM (mod.mcimirror.top), dos mirrors de la comunidad que no son de CurseForge y que se apagan en **Ajustes → Addons**. Para poner la tuya, que es gratis (si la pones, se usa esa):

1. Entra a https://console.curseforge.com/ e inicia sesión.
2. Si te lo pide, crea una organización (cualquier nombre sirve).
3. Ve a **API Keys** y copia tu key (empieza con `$2a$10$…`).
4. En Havi Hub: **Ajustes → Addons → API key de CurseForge**, pégala y presiona **Guardar**.

## 18. Skins: tu skin en un mundo de Minecraft

1. Abre **Skins** (CurseForge: pestaña de arriba; Modrinth: el ícono de la izquierda).
2. Tu skin está **parada sobre bloques de pasto**, al tamaño real del juego (el jugador mide casi 2 bloques), con colinas, pasto, flores y robles alrededor.
3. El botón del **sol** cambia el fondo: **Cielo de día** (sol y nubes del juego), **Cielo de noche** (luna y estrellas) o **Sin fondo**.
4. El botón de **animación** elige el movimiento. **Quieto**, **Caminar** y **Correr** se mueven como en el juego (el mismo balanceo de brazos y piernas, a su ritmo); al caminar o correr, el mundo pasa bajo los pies a la velocidad real. Con una élitra puesta, al correr se abre un poco, como en el juego.
5. **Arrastra** para girar la cámara y usa la **rueda** para acercarte o alejarte.

### Tus skins y las del juego

- Todas las skins que agregas quedan **en una sola lista** y se guardan entre sesiones. La que tienes puesta lleva la marca **En uso**.
- Si cambiaste tu skin en otro lugar (en el juego o en minecraft.net), Havi Hub la agrega a la lista sola.
- Debajo están las **Skins por defecto** de Minecraft (Steve, Alex, Ari, Efe, Kai, Makena, Noor, Sunny y Zuri). Haz clic en una para verla y presiona **Aplicar**.

Las texturas y las skins por defecto salen del Minecraft de tu PC, igual que las de los íconos (punto 9).

## 19. Havi Hub 1.7

La primera versión. Esto es lo principal que trae:

### Diseño y temas

| Qué | Dónde |
|---|---|
| **Dos diseños**: el de CurseForge o el de Modrinth, los dos con todas las funciones | Bienvenida; Ajustes → Temas → Diseño (punto 3) |
| **Bienvenida al primer inicio**: el diseño de Havi Hub y, si faltan, los archivos de Minecraft | Primer inicio (punto 3) |
| **Temas predefinidos**: CurseForge, Modrinth (original, OLED y claro), OLED y de colores | Ajustes → Temas |
| **Temas de temporada** con arte de Minecraft y el estilo de cada diseño: Halloween (calabazas, murciélagos, la luna y sustos ocultos, con un aviso al empezar la semana para desactivarlos), Navidad (nevada, luces y un trineo con renos) y Año Nuevo (cuenta regresiva y fuegos artificiales del juego a las 00:00) | Se ponen solos; Ajustes → Temas → Temas de temporada (punto 14) |
| **Tamaño de la interfaz** a tu gusto, y ajuste automático al tamaño de la ventana | Ajustes → Temas |

### Perfiles

| Qué | Dónde |
|---|---|
| **Importar** desde CurseForge, Modrinth, Prism Launcher, ATLauncher, la FTB App y Technic, con grupos, imagen, tiempo jugado y ajustes de inicio (memoria, Java, argumentos, variables de entorno, resolución y comandos). De Prism Launcher también se traen las cuentas, las skins y sus ajustes generales | Importar → Desde otro launcher (punto 4) |
| **Sincronizar perfiles** con Prism Launcher, CurseForge y la app de Modrinth (los cuatro a la vez), desde una sola ventana | Ajustes → Launcher → Sincronizar perfiles (punto 11) |
| **Ordenar perfiles arrastrando** uno sobre otro, con **Deshacer** | Mis perfiles / Biblioteca (punto 8) |
| **Versiones antiguas y de prueba** al crear un perfil (alpha, beta, snapshots, pre-releases), cada una dice qué es | Crear perfil (punto 5) |
| **Grupos** en mosaicos grandes, con una imagen propia o las de sus perfiles, que se ordenan arrastrando | Mis perfiles / Biblioteca (punto 8) |
| **Editor de ícono** con más de 400 bloques y objetos de Minecraft sobre un fondo de color, y tus propias imágenes sin perder calidad | Clic derecho → Cambiar ícono… (punto 9) |
| **Compartir un perfil** como .zip de CurseForge, .mrpack de Modrinth o .zip de Prism, o **exportar solo los mods de servidor** | Clic derecho → Compartir perfil (punto 10) |
| **Accesos directos** que abren Havi Hub y empiezan a jugar ese perfil | Clic derecho → Crear acceso directo (punto 5) |
| **Capturas de todos tus perfiles**, con filtros y un visor para copiarlas, abrirlas o borrarlas, y los **videos** que exportas con Flashback o Replay Mod | Capturas; pestaña Capturas del perfil (punto 12) |
| **Pasar un perfil a otro PC de tu red** con un código de 6 cifras | Compartir perfil → Red local (punto 5) |
| **Historial del perfil**: cómo estaba antes de cada partida y de cada actualización, para volver atrás | Avanzado → Historial (punto 5) |
| **Espacio en disco**: cuánto ocupa cada perfil y qué se puede quitar sin riesgo | Ajustes → Descargas (punto 5) |

### Mods y demás contenido

| Qué | Dónde |
|---|---|
| **Mods, modpacks, resource packs, shaders, data packs y mapas** de CurseForge y Modrinth, con los filtros del perfil puestos (se pueden quitar). Lo que no sirve en el perfil no se instala, y Havi Hub dice por qué | Agregar contenido y Descubrir (punto 7) |
| **Cambiar de versión** cualquier mod, con sus notas de cambios y la marca de la que usabas antes de actualizar | Botón ⇄ en cada fila (punto 6) |
| **Actualizar todo eligiendo qué**, con lo que tiene actualización arriba de la lista | Contenido del perfil (punto 6) |
| **Actualizar los mods de todos tus perfiles** de una vez, y **cambiar la versión de un modpack** sin perder lo que agregaste | Menú ⋮ (punto 6) |
| **Tres vistas** para el contenido del perfil: mosaico, tabla y lista | Contenido del perfil → Vista (punto 6) |
| **Mods que su autor solo deja bajar desde CurseForge**: Havi Hub los busca en Modrinth o los baja desde la página oficial de CurseForge | Automático (punto 7) |
| **Clic derecho sobre un proyecto** (mods, modpacks, resource packs, shaders, data packs, mapas): ver detalles, instalar, abrir su página, copiar el enlace o **no verlo nunca más** (con Deshacer y una lista para devolverlo) | Explorar, Descubrir y Agregar contenido; Ajustes → Addons (punto 7) |
| **La página de cada mod** (descripción, versiones, galería y videos) con un clic en su nombre | Contenido del perfil (punto 6) |

### Jugar

| Qué | Dónde |
|---|---|
| **Java y memoria en una sola sección**: memoria (con el control o escribiendo los MB), Java, argumentos, comandos, variables de entorno, librerías nativas (GLFW y OpenAL, con su ruta), arreglos para versiones antiguas y, en Linux, GameMode, MangoHud, tarjeta gráfica dedicada y Zink. Cada perfil puede cambiar cualquiera de estos | Ajustes → Java y memoria; Opciones del perfil (punto 5) |
| **Teclas de Minecraft**, todas, con un aviso si una se repite, y **opciones del juego por defecto** para los perfiles nuevos | Ajustes → Minecraft (punto 15) |
| **¿Qué quiero jugar?**: tres preguntas y modpacks que encajan con tus gustos y tu PC | Descubrir → Modpacks (punto 7) |
| **Qué tan conocido es un proyecto**: un escudo chico con 1 a 3 puntos al explorar; al pasar el mouse, por qué | Explorar y la página de cada proyecto (punto 7) |
| **Puntos de restauración de cada mundo**: uno al cerrar el juego por cada mundo jugado, y los que guardes tú; vuelve a uno (con Deshacer) o ábrelo como mundo aparte | Mundos → el reloj de cada mundo (punto 5) |
| **Si el juego se cierra por un error o no logra iniciar**, Havi Hub vuelve al frente, abre el registro del perfil con el archivo que explica el error y te dice en palabras simples por qué se cerró, con el arreglo a un clic cuando lo hay; si ni se inició, la consola y los registros de Havi Hub y del motor dicen por qué | Automático (punto 5) |
| **Buscar el mod que cierra el juego**, probando el perfil por partes, y **medir los FPS** | Avanzado → Rendimiento (punto 5) |
| **Revisión de los mods** antes de jugar, por si alguno cambió o parece malware | Automático; Avanzado → Seguridad (punto 5) |
| **Qué hace Havi Hub al iniciar el juego**: sigue abierto, se minimiza, se esconde en la bandeja hasta que cierras el juego o se cierra. La X puede dejarlo junto al reloj, y libera memoria mientras está escondido | Ajustes → Launcher → Comportamiento (punto 5) |
| **Aislamiento del juego**: el juego y sus mods solo ven la carpeta de su perfil y las carpetas que permitas, no tus cuentas guardadas, navegadores ni claves. Con bubblewrap en Linux y un AppContainer en Windows; viene activado y cada perfil puede quedar fuera | Ajustes → Privacidad; Opciones del perfil → Sandbox (punto 5) |
| **El motor de juego** (Prism Launcher) se descarga de sus versiones oficiales, se verifica con su huella SHA-256 (solo la primera instalación sigue adelante si GitHub no la entrega en ese momento) y se actualiza solo, o cuando tú quieras: también puedes volver a una versión anterior (Ajustes → Launcher). Sus ventanas llevan el nombre y el logo de Havi Hub; en Linux no se ven al jugar, salvo que tenga que preguntarte algo (por ejemplo, si tu sesión caducó) o que actives su consola | Automático |

### Servidores

| Qué | Dónde |
|---|---|
| **Descubrir servidores**: los más conocidos (internacionales y en español) y la lista de Modrinth en una sola lista, sin repetidos, con la latencia medida desde tu PC, filtros y **Jugar** (antes de entrar te dice qué va a pasar) | Servidores → Descubrir (punto 13) |
| **Mis servidores**: los de todos tus perfiles en una lista | Servidores → Mis servidores (punto 13) |

### Cuentas y skins

| Qué | Dónde |
|---|---|
| **Inicio de sesión con la aplicación propia de Havi Hub**, aprobada por Mojang | Cuentas (punto 16) |
| **Cuenta offline** para jugar sin internet o en LAN (si tienes una cuenta de Microsoft con Minecraft) | Cuenta → Agregar cuenta offline (punto 16) |
| **Skins en un mundo de Minecraft**: bloques de pasto a escala, cielo de día o de noche y las animaciones del juego; con élitra, se abre un poco al correr | Skins (punto 18) |
| **Tus skins en una sola lista**, con la que usas marcada, y las **skins por defecto** del juego | Skins (punto 18) |

### Lo demás

| Qué | Dónde |
|---|---|
| **Redes de Havikun** en Inicio (Linktree, YouTube, Twitch, Instagram, X y TikTok). Tú eliges si se cargan solas, solo al abrir una, o si no se muestran | Inicio; Ajustes → Privacidad |
| **Apoyar a Havikun** en Ko-fi | Inicio, debajo de las redes |
| **Privacidad**: la política nombra cada servicio al que se conecta Havi Hub (las imágenes de una descripción se cargan desde el sitio donde las puso su autor, que ve tu IP), y puedes apagar el registro del tiempo de juego | Ajustes → Privacidad |
| **Al cerrar con algo a medias** (una descarga, una instalación, una importación), Havi Hub pregunta si seguir o detenerlo | Al cerrar con la X (punto 4) |
| **Tu año en Minecraft**: tus horas, tu perfil favorito y tus rachas, calculados en tu PC | Menú ⋮ (punto 5) |
| **Un buscador en Ajustes**, y tus últimos perfiles en el ícono junto al reloj | Ajustes; ícono de la bandeja (punto 5) |
| **La terminal** (Linux): `havihub cli` abre juegos y actualiza mods sin ventanas | Punto 5 |
| **Gasta poco**: las texturas del juego quedan guardadas para abrir rápido, y las animaciones se detienen cuando usas otra ventana | Automático |
| **Se actualiza desde una ventana**: cuando sale una versión nueva te pregunta y, si dices que sí, la descarga, la comprueba y se reinicia con ella | Ajustes → Launcher (punto 2) |
| **Windows y Linux**: instalador, portable y .zip para Windows; AppImage y .deb para Linux, en el menú de aplicaciones | Punto 2 |
| **Español, inglés y portugués (de Brasil)** | Ajustes → Idiomas |
| **Licencias** de todo lo que va dentro de Havi Hub, con sus textos completos | Ajustes → Licencias |
| **Código abierto**, con licencia GPL-3.0 | https://github.com/havihub/HaviHub |

## 20. Preguntas frecuentes

**¿Dónde quedan mis perfiles?**
Todas las carpetas de Havi Hub se llaman `havihub`:
- Windows: perfiles en `%APPDATA%\havihub\launcher` (o en la carpeta de Prism Launcher si compartes los perfiles), motor en `%LOCALAPPDATA%\havihub\engine` y la app en `%LOCALAPPDATA%\Programs\havihub` (o en la carpeta que elegiste al instalar).
- Linux: perfiles en `~/.local/share/havihub/launcher`, motor en `~/.local/share/havihub/engine`, ajustes en `~/.config/havihub` y caché en `~/.cache/havihub`. El paquete `.deb` se instala en `/opt/havihub`.

**Mi antivirus o Windows dice que Havi Hub es peligroso. ¿Lo es?**
No. Es un falso positivo: les pasa a los programas nuevos que todavía no tienen firma digital. Descárgalo solo desde la [página oficial](https://havihub.github.io/) o su GitHub, y compara la suma SHA-256 con la de `SHA256SUMS.txt` si quieres estar seguro. En el aviso azul de Windows (SmartScreen): **Más información → Ejecutar de todas formas**. Si tu antivirus lo borra, [cuéntalo aquí](https://github.com/havihub/HaviHub/issues/new/choose) con el nombre del antivirus, y no hace falta que lo apagues. El instalador da menos problemas que el portable.

**¿Cambiar de diseño borra algo?**
No. El diseño solo cambia cómo se ordenan las cosas. Tus perfiles, grupos, cuentas y ajustes son los mismos en los dos.

**¿Por qué no me aparecen mods en un perfil?**
Si el perfil es **vanilla** (sin Fabric, Forge, NeoForge ni Quilt), no lleva mods ni shaders. Crea un perfil con cargador o cambia la versión del perfil en sus opciones. Si tiene cargador, solo aparecen los mods que tienen versión para esa versión exacta de Minecraft.

**No encuentro Havi Hub en el menú de aplicaciones de Linux.**
Abre el AppImage una vez y revisa **Ajustes → Launcher → Menú de aplicaciones → Mostrar Havi Hub en mi menú de aplicaciones**. Algunos escritorios tardan unos segundos en mostrarlo, o lo muestran después de cerrar sesión y volver a entrar.

**¿Puedo desinstalar Prism Launcher?**
Sí, después de importar (si no compartes los perfiles con él). Si compartes, déjalo: los perfiles compartidos están en su carpeta.

**El juego se cerró con un error.**
Havi Hub se pone al frente solo y te lleva al **registro** (log) del perfil, con el archivo que explica el error. Ahí puedes subirlo con un clic para pedir ayuda.

**El juego ni alcanza a abrirse.**
Presiona **Ver consola** en el aviso, o abre **Consola → Logs guardados → Ver logs recientes → Del launcher → Motor (Prism Launcher)**: ahí está el error que lo detuvo.

**¿Dónde reporto un error o propongo una mejora?**
En los [issues de Havi Hub en GitHub](https://github.com/havihub/HaviHub/issues/new/choose): elige **Reportar un error** o **Proponer una mejora** (necesitas una cuenta de GitHub). Si el problema es con el juego, sube el log como en la pregunta anterior y pega el enlace en el reporte. Los problemas de seguridad no se publican ahí: se reportan en privado, como explica la [política de seguridad](https://github.com/havihub/HaviHub/security/policy).

**No puedo aplicar mi skin.**
El permiso para cambiar la skin dura 24 horas. Juega una vez o usa **Renovar sesión** y vuelve a intentarlo.

**Un mod de CurseForge no se descarga.**
Algunos autores no permiten descargas desde otras apps. Havi Hub lo busca en Modrinth o lo baja desde la página oficial de CurseForge, y si prefieres, desde tu navegador (punto 7).

**No me sale el tema de Halloween / Navidad / Año Nuevo.**
Revisa que esté encendido en **Ajustes → Temas → Temas de temporada** y que la fecha del equipo sea la correcta.

**¿Qué es `havihub-windows.exe` en el Administrador de tareas?**
Es el ayudante que pone el nombre y el logo de Havi Hub en las ventanas del motor (solo en Windows). Solo funciona mientras juegas y se cierra solo.

## 21. Compilar desde el código (opcional)

1. Instala Node.js 22 o superior (https://nodejs.org).
2. Abre una terminal en la carpeta del código.
3. `npm install`
4. `npm start` para probarlo.
5. `npm run dist:win` crea en la carpeta `release` el instalador (`Setup.exe`), la versión portable y el .zip. Funciona en Windows y también en Linux (sin Wine).
6. `npm run dist:linux` crea el `.AppImage` y el `.deb` (en Linux).
7. `npm test` corre las pruebas.
8. El ayudante de ventanas de Windows (`build/helper/havihub-windows.exe`) se compila desde su código con Zig: `pip install ziglang` y `npm run build:helper` (`npm run dist:win` lo compila solo si falta).
9. Para que la compilación incluya una API key de CurseForge, define la variable de entorno `HAVIHUB_CF_KEY` antes de `npm run build`.

El código está en https://github.com/havihub/HaviHub (licencia GPL-3.0).

---

El ícono de Havi Hub, el trineo, las luces y los regalos de Navidad son dibujos hechos para Havi Hub. Los bloques, objetos, murciélagos, chispas, sonidos y la skin del susto son de Minecraft: Havi Hub los lee del juego instalado en tu PC y no los incluye en su instalador (también el logo de Minecraft del encabezado y el bloque de pasto de la barra lateral; si en el equipo no hay ningún Minecraft, Havi Hub descarga una vez los archivos del juego desde Mojang antes de mostrarlos). La lista de servidores viene de Modrinth. Las redes de Havikun muestran datos públicos de cada red (y sus páginas incrustables oficiales). El diseño "Estilo Modrinth" está inspirado en la app de Modrinth (licencia GPL-3.0). El logo de Prism Launcher es de sus autores y tiene licencia CC BY-SA 4.0; los logos de CurseForge y Modrinth son marcas de sus dueños y se usan solo para indicar de dónde viene cada cosa. Havi Hub no está afiliado a Prism Launcher, CurseForge, Modrinth, Mojang ni Microsoft. Minecraft es una marca de Mojang AB. El motor es Prism Launcher (licencia GPL-3.0), descargado desde sus versiones oficiales: https://github.com/PrismLauncher/PrismLauncher. Havi Hub solo le cambia el nombre, el logo y la página que se abre al iniciar sesión; el cambio completo está en `src/main/engine-brand.js`.
