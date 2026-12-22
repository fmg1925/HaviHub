<p align="center">
  <img src="build/icon.png" alt="" width="112">
</p>

<h1 align="center">Havi Hub</h1>

<p align="center">
  Launcher libre y de código abierto para Minecraft Java Edition, para Windows y Linux.<br>
  <a href="README.md">Read in English</a>
</p>

Havi Hub es un launcher de escritorio construido sobre [Prism Launcher](https://prismlauncher.org), que usa como motor de juego. Reúne en un solo lugar los perfiles, las cuentas y los ajustes, y permite buscar e instalar mods y modpacks de CurseForge y Modrinth sin salir de la aplicación. La interfaz está disponible en español y en inglés.

<p align="center">
  <img src="docs/screenshots/curseforge/es/home.webp" alt="La página de inicio de Havi Hub, en el diseño estilo CurseForge" width="900">
</p>

## Funciones

- Dos diseños a elección, uno similar a la app de CurseForge y otro similar a la app de Modrinth. Ambos tienen las mismas funciones.
- Búsqueda e instalación de mods, modpacks, resource packs, shaders, data packs y mundos de CurseForge y Modrinth, con dependencias y actualizaciones a cargo del launcher.
- Importación de perfiles desde CurseForge, Modrinth y Prism Launcher. Los perfiles también se pueden mantener sincronizados con Prism Launcher y con las apps de CurseForge y Modrinth, desde una sola ventana.
- Inicio de sesión con cuenta de Microsoft. Las cuentas offline, pensadas para LAN y servidores en modo offline, solo se pueden agregar después de iniciar sesión con una cuenta que tenga el juego.
- Ajustes por perfil (Java, memoria, variables de entorno, comandos de inicio), además de opciones del juego y teclas predeterminadas con las que parten los perfiles nuevos.
- Los mods, paquetes de recursos y shaders que comparten varios perfiles se guardan una sola vez en el disco (Ajustes → Descargas), y un exportador de diagnóstico (Ajustes → Avanzado) junta los registros para un reporte, con las contraseñas, tokens y nombres de cuenta tapados.
- Aislamiento del juego, activado de serie (en Ajustes → Privacidad): el juego y sus mods solo ven la carpeta de su perfil y las carpetas que permitas, así que un mod malicioso no puede leer tus cuentas guardadas, tus navegadores, Discord ni tus claves, ni cambiar los mods que comparten otros perfiles. El micrófono, la cámara, el USB y los datos de los discos quedan bloqueados, y cada perfil puede permitir uno por separado (viendo antes sus riesgos); los mods de chat de voz verificados usan el micrófono sin hacer nada, y si instalas otro mod que necesita algo bloqueado, Havi Hub te avisa. Las tarjetas de los mods muestran avisos de Havi Hub (telemetría, anuncios, mucho procesador o memoria, incompatibles…), de una lista escrita a mano donde cada aviso enlaza a su fuente. La red del juego puede ser completa, solo servidores y LAN sin páginas web (Linux) o ninguna, para todos los perfiles o para uno. Sus límites en Linux (la pantalla y la red del equipo) están en la [guía de uso](LEEME.md). Usa [bubblewrap](https://github.com/containers/bubblewrap) en Linux y un AppContainer en Windows, y un perfil puede quedar fuera, con un aviso antes, si algún mod no funciona aislado.
- Medición de rendimiento en la pestaña Rendimiento de cada perfil: FPS (media, mediana, 1% y 5% más bajos), tiempo de tick y TPS del mundo de un jugador, memoria, recolector de basura y CPU, medidos segundo a segundo dentro del juego, guardados con la versión de Java, los mods y sus versiones, los ajustes de video y los datos del equipo, y comparables lado a lado (por ejemplo OpenJDK contra GraalVM, o dos modpacks). Los resultados se quedan en la computadora. Necesita Java 9 o más nuevo.
- Pruebas automáticas en la pestaña Rendimiento, en las que Havi Hub abre el juego solo varias veces: encuentra el mod que hace que el juego se cierre (desactiva la mitad de los mods, con los que los necesitan, hasta que queda uno; el aviso de un cierre lo ofrece), mide cuántos FPS cuesta cada mod, y prueba cada Java instalada que acepta el juego con varios recolectores de memoria (G1, ZGC, Shenandoah) para elegir la que da menos tirones. El perfil vuelve a quedar como estaba después de cada prueba.
- Historial de cada perfil: antes de cada partida, actualización y prueba, Havi Hub guarda sus mods, packs y ajustes (no sus mundos), muestra qué cambió entre un punto y otro, y vuelve el perfil a cualquier punto (guardando antes cómo está, para poder deshacerlo).
- Revisión de los mods antes de jugar: un mod cuyo archivo ya no tiene el hash con el que se instaló (como se propagaba fractureiser), uno que cambió desde la última partida, o uno que ni Modrinth ni CurseForge conocen y cuyo código muestra señales de malware (descargar y ejecutar código, webhooks de Discord, buscar contraseñas de navegadores…) aparece antes de que empiece el juego. La pestaña Seguridad lista los mods desconocidos y qué hace su código y, si lo activas, anota qué lee, escribe, a qué se conecta y qué inicia cada mod mientras juegas (Java Flight Recorder, Java 14 o más nuevo). Con la red «Solo servidores y LAN» en Linux, Havi Hub pregunta antes de que el juego llegue a una web que no sea de Mojang ni de Microsoft.
- Perfil para un servidor con mods a partir de su dirección: la versión de Minecraft, el cargador y los mods que publica un servidor de Forge, buscados en Modrinth o CurseForge. Y un perfil se puede pasar a otro PC con Havi Hub en la misma red, con un código de 6 cifras.
- Visor de skins con las skins por defecto del juego, buscador de servidores con los más conocidos y la lista de Modrinth (con avisos escritos a mano, como pagar para ganar o estafas, cada uno con su fuente), galería de capturas de todos los perfiles y varios temas, también de temporada.
- Sin anuncios ni telemetría. Havi Hub no tiene servidores propios: las cuentas, los perfiles y los ajustes se quedan en la computadora. Los servicios a los que se conecta están en la [política de privacidad](https://havihub.github.io/privacy/); la página de Inicio muestra las redes del autor, que solo se cargan al abrir una, salvo que en Ajustes → Privacidad se elija que se carguen solas.

## Capturas

### Estilo CurseForge

| | |
|---|---|
| ![Crear una instancia](docs/screenshots/curseforge/es/new-instance.webp) | ![Explorar](docs/screenshots/curseforge/es/browse.webp) |
| Crear una instancia: versión de Minecraft y cargador de mods. | Mods y modpacks filtrados por versión del juego, cargador y categoría. |
| ![Servidores](docs/screenshots/curseforge/es/servers.webp) | ![Capturas](docs/screenshots/curseforge/es/gallery.webp) |
| Los servidores más conocidos y la lista de Modrinth en un solo buscador. | Las capturas de todos los perfiles, con filtros. |
| ![Skins](docs/screenshots/curseforge/es/skins.webp) | ![Importar perfiles](docs/screenshots/curseforge/es/import.webp) |
| Tu skin en un mundo de Minecraft, con las animaciones del propio juego. | Importar perfiles desde CurseForge, Modrinth y Prism Launcher. |

### Estilo Modrinth

| | |
|---|---|
| ![Crear una instancia](docs/screenshots/modrinth/es/new-instance.webp) | ![Explorar](docs/screenshots/modrinth/es/browse.webp) |
| Crear una instancia: versión de Minecraft y cargador de mods. | Mods y modpacks filtrados por versión del juego, cargador y categoría. |
| ![Servidores](docs/screenshots/modrinth/es/servers.webp) | ![Capturas](docs/screenshots/modrinth/es/gallery.webp) |
| Los servidores más conocidos y la lista de Modrinth en un solo buscador. | Las capturas de todos los perfiles, con filtros. |
| ![Skins](docs/screenshots/modrinth/es/skins.webp) | ![Importar perfiles](docs/screenshots/modrinth/es/import.webp) |
| Tu skin en un mundo de Minecraft, con las animaciones del propio juego. | Importar perfiles desde CurseForge, Modrinth y Prism Launcher. |

### Temas de temporada

Se ponen solos en su fecha, en los dos diseños.

| | Estilo CurseForge | Estilo Modrinth |
|---|---|---|
| **Halloween**<br>25 de octubre al 1 de noviembre | ![Halloween, estilo CurseForge](docs/screenshots/curseforge/es/season-halloween.webp) | ![Halloween, estilo Modrinth](docs/screenshots/modrinth/es/season-halloween.webp) |
| **Navidad**<br>1 al 26 de diciembre | ![Navidad, estilo CurseForge](docs/screenshots/curseforge/es/season-christmas.webp) | ![Navidad, estilo Modrinth](docs/screenshots/modrinth/es/season-christmas.webp) |
| **Año Nuevo**<br>27 de diciembre al 2 de enero | ![Año Nuevo, estilo CurseForge](docs/screenshots/curseforge/es/season-newyear.webp) | ![Año Nuevo, estilo Modrinth](docs/screenshots/modrinth/es/season-newyear.webp) |

## Descarga

Los instaladores se publican en la página de [Releases](https://github.com/havihub/HaviHub/releases).

| Sistema | Archivo |
|---|---|
| Windows 10 y 11 (64 bits) | `HaviHub-<versión>-Setup.exe` (instalador) o `HaviHub-<versión>-portable.exe` |
| Linux (x86-64), cualquier distribución | `HaviHub-<versión>-linux-x86_64.AppImage` |
| Debian, Ubuntu y derivadas | `HaviHub-<versión>-linux-amd64.deb` |

Las versiones para Windows todavía no tienen firma digital, por lo que SmartScreen puede mostrar un aviso la primera vez que se abren ("Más información" y luego "Ejecutar de todas formas"). Cada release indica la suma SHA-256 de cada archivo. Cómo se compilan y cómo se van a firmar los archivos está en la [Code signing policy](https://havihub.github.io/code-signing-policy/).

Para jugar se necesita una cuenta de Microsoft que tenga Minecraft Java Edition. La primera vez que se abre, Havi Hub descarga su motor de juego, de unos 45 MB.

## Cómo funciona

Prism Launcher no viene incluido en los instaladores. La primera vez que se abre, Havi Hub descarga la versión portable oficial desde las [releases de Prism Launcher](https://github.com/PrismLauncher/PrismLauncher/releases), la compara con la suma SHA-256 que publica GitHub y desde entonces la mantiene actualizada. En Ajustes → Launcher se pueden apagar estas actualizaciones (entonces no se consulta nada), buscar una a mano o volver a una versión anterior. Antes de usarla, Havi Hub cambia el nombre, el logo y la página de confirmación de inicio de sesión que muestra el motor, para que sus ventanas coincidan con el resto de la aplicación. Ese cambio está completo en [`src/main/engine-brand.js`](src/main/engine-brand.js).

Las imágenes y los sonidos del juego (el logo de Minecraft, bloques, objetos, skins) se leen de los archivos de Minecraft que están en la computadora. Si el juego todavía no se ha descargado, Havi Hub baja una vez su archivo de cliente desde los servidores de Mojang. Ninguna imagen ni sonido de Mojang se incluye en este repositorio ni en los instaladores.

Los datos se guardan en:

- Windows: `%APPDATA%\havihub` (perfiles, cuentas y ajustes) y `%LOCALAPPDATA%\havihub` (el motor).
- Linux: `~/.local/share/havihub` (perfiles, cuentas, Java y el motor), `~/.config/havihub` (ajustes) y `~/.cache/havihub`.

En Windows, desinstalar Havi Hub borra la aplicación y su motor, pero conserva los perfiles, los mundos y los ajustes.

## Compilar desde el código

Se necesita Node.js 22 o superior. Para el instalador de Windows también se necesita [Zig](https://ziglang.org), que compila un pequeño programa auxiliar (la forma más simple de obtenerlo es `pip install ziglang`).

```sh
git clone https://github.com/havihub/HaviHub.git
cd HaviHub
npm ci
npm start            # compilar y abrir
npm test             # pruebas
npm run dist:win     # instalador, versión portable y zip de Windows, en release/
npm run dist:linux   # AppImage y .deb, en release/ (en Linux)
```

Las versiones oficiales incluyen la API key de CurseForge propia de Havi Hub, que no forma parte del código. Para compilar con una key propia, se define la variable de entorno `HAVIHUB_CF_KEY` antes de compilar. Sin key, la aplicación funciona con Modrinth y cada persona puede ingresar su propia key de CurseForge en Ajustes → Addons.

## Contribuir

Los reportes de errores, las sugerencias y los pull requests son bienvenidos, en español o en inglés. Antes, revisa [CONTRIBUTING.md](CONTRIBUTING.md). Los problemas de seguridad se informan de forma privada, como se explica en [SECURITY.md](SECURITY.md).

## Licencia

Havi Hub es software libre, publicado bajo la [Licencia Pública General de GNU, versión 3](LICENSE).
Copyright © 2026 Havikun.

Los componentes de terceros incluidos en la aplicación, con sus licencias, se pueden ver en Ajustes → Licencias.

## Aviso

NO ES UN PRODUCTO OFICIAL DE MINECRAFT. NO ESTÁ APROBADO POR MOJANG NI MICROSOFT, NI ASOCIADO CON ELLOS.

Havi Hub no está afiliado ni respaldado por el proyecto Prism Launcher, CurseForge (Overwolf) ni Modrinth. Sus nombres y logos se usan solo para indicar de dónde viene cada contenido. Minecraft es una marca de Mojang AB.
