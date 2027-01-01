# Security policy

*La versión en español está más abajo.*

## Supported versions

Only the latest release receives security fixes. Check first that it still happens with the newest version on the [Releases](https://github.com/havihub/HaviHub/releases) page.

## Reporting a vulnerability

Please don't report security problems in public issues or pull requests. Do it privately on GitHub: open the **Security** tab of this repository and choose **Report a vulnerability**, or go directly to the [report form](https://github.com/havihub/HaviHub/security/advisories/new). Only the people who manage this repository can see it.

What to include:

- what the problem is and what someone could do with it;
- the steps to reproduce it, or a proof of concept;
- the Havi Hub version, how it was installed and the operating system.

I maintain Havi Hub on my own and may take a few days to reply. Once I confirm the problem, the fix goes out in a new release, and the advisory credits you unless you'd rather not. Please keep it private until then.

## Scope

This policy covers the code in this repository and the files published in its releases. For example:

- a modpack, profile or world that, when installed or imported, can write files outside the folders Havi Hub uses;
- account data, such as a sign-in token, stored or sent where it should not be;
- a way to make Havi Hub download and run something other than the official Prism Launcher build, or update itself to something other than its own releases;
- a way for a game started with the game sandbox on (Settings → Privacy) to read or change files it was not given, other than the limitations listed in the user guide (LEEME.md, "Aislamiento"): on Linux, the display (X11/Xwayland), the computer's network (localhost, and abstract sockets such as D-Bus on some systems) and the sound server; and on both systems, the Minecraft session being played with, which the game needs;
- a way for a sandboxed game to load a Java agent, get past its system call filter or resource limits on Linux, or, with "Servers and LAN only, no web pages", reach a web server other than Mojang's, Microsoft's and the ones you allowed over TCP (UDP is not covered, and is a known limitation);
- a way for a game to get Havi Hub itself (which runs outside the sandbox) to read, write or upload a file outside the profile's folder, for example through a link placed in `.minecraft`, or to change a mod shared with another profile;
- a way for a game to get past the question Havi Hub asks before it reaches another website (answering it itself, or adding a site to a profile's list), or for a profile's history to write outside its game folder when going back to a point;
- a way to receive a profile shared on the local network without its code, or to make the receiving Havi Hub write outside its own folder.

The check of the mods before playing reads their code without running it: a mod built to hide from it getting past it is not a vulnerability, though reports that improve it are welcome.

Problems in Prism Launcher itself, which Havi Hub uses as its game engine, should be reported to the [Prism Launcher project](https://github.com/PrismLauncher/PrismLauncher/security). Malicious mods or modpacks should be reported to their authors and to the site that publishes them; both CurseForge and Modrinth let you report a project from its page.

## Official downloads

Havi Hub is published only on the [Releases](https://github.com/havihub/HaviHub/releases) page of this repository, which is also where the download buttons of [havihub.github.io](https://havihub.github.io) lead. Every release includes a `SHA256SUMS.txt` file with the SHA-256 checksum of each file. Copies offered on other sites are not official, even if they have the same name.

---

# Política de seguridad

## Versiones con soporte

Solo la última versión recibe correcciones de seguridad. Revisa primero que siga pasando con la más nueva de la página de [Releases](https://github.com/havihub/HaviHub/releases).

## Reportar una vulnerabilidad

No reportes problemas de seguridad en issues ni en pull requests públicos. Hazlo en privado en GitHub: abre la pestaña **Security** de este repositorio y elige **Report a vulnerability**, o entra directamente al [formulario](https://github.com/havihub/HaviHub/security/advisories/new). Solo lo ven los administradores del repositorio.

Qué incluir:

- cuál es el problema y qué podría hacer alguien con él;
- los pasos para reproducirlo, o una prueba de concepto;
- la versión de Havi Hub, cómo se instaló y el sistema operativo.

Mantengo Havi Hub yo solo y puedo tardar unos días en responder. Cuando confirme el problema, la corrección sale en una versión nueva y el aviso de seguridad lleva tu nombre, salvo que prefieras que no. Hasta entonces, por favor no lo hagas público.

## Alcance

Esta política cubre el código de este repositorio y los archivos publicados en sus versiones. Por ejemplo:

- un modpack, perfil o mundo que, al instalarse o importarse, pueda escribir archivos fuera de las carpetas que usa Havi Hub;
- datos de una cuenta, como un token de inicio de sesión, guardados o enviados donde no corresponde;
- una forma de hacer que Havi Hub descargue y ejecute algo distinto de la versión oficial de Prism Launcher, o que se actualice a algo distinto de sus propias versiones;
- una forma de que un juego abierto con el aislamiento activado (Ajustes → Privacidad) lea o cambie archivos a los que no tiene acceso, fuera de las limitaciones que indica la guía de uso (LEEME.md, "Aislamiento"): en Linux, la pantalla (X11/Xwayland), la red del PC (localhost, y sockets abstractos como D-Bus en algunos sistemas) y el servidor de sonido; y en los dos sistemas, la sesión de Minecraft con la que se juega, que el juego necesita;
- una forma de que un juego aislado cargue un agente de Java, se salte el filtro de llamadas al sistema o los límites de recursos en Linux o, con "Solo servidores y LAN, sin páginas web", llegue por TCP a un servidor web que no sea de Mojang, de Microsoft o de los que permitiste (UDP no está cubierto: es una limitación conocida);
- una forma de que un juego consiga que Havi Hub (que corre fuera del aislamiento) lea, escriba o suba un archivo fuera de la carpeta del perfil, por ejemplo con un enlace puesto en `.minecraft`, o que cambie un mod compartido con otro perfil;
- una forma de que un juego se salte la pregunta que hace Havi Hub antes de que llegue a otra web (respondiéndola él mismo, o agregando un sitio a la lista de un perfil), o de que el historial de un perfil escriba fuera de su carpeta del juego al volver a un punto;
- una forma de recibir un perfil compartido en la red local sin su código, o de hacer que el Havi Hub que lo recibe escriba fuera de su propia carpeta.

La revisión de los mods antes de jugar lee su código sin ejecutarlo: que un mod hecho para esconderse la pase no es una vulnerabilidad, aunque los reportes que la mejoren son bienvenidos.

Los problemas del propio Prism Launcher, que Havi Hub usa como motor de juego, se reportan al [proyecto Prism Launcher](https://github.com/PrismLauncher/PrismLauncher/security). Los mods o modpacks maliciosos se reportan a sus autores y al sitio que los publica; tanto CurseForge como Modrinth permiten reportar un proyecto desde su página.

## Descargas oficiales

Havi Hub se publica solo en la página de [Releases](https://github.com/havihub/HaviHub/releases) de este repositorio, que es también adonde llevan los botones de descarga de [havihub.github.io](https://havihub.github.io). Cada versión incluye un archivo `SHA256SUMS.txt` con la suma SHA-256 de cada archivo. Las copias que se ofrecen en otros sitios no son oficiales, aunque tengan el mismo nombre.
