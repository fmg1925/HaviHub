# Auditoría de seguridad de Havi Hub: diciembre de 2026

Fecha: 30 de diciembre de 2026. Revisado: `havihub/HaviHub` en `51cd873` y la página web en `c7019f5`, antes de la primera versión publicada. Es la siguiente a `docs/auditoria-2026-12.md`.

**La pregunta.** Qué puede hacerle a una persona un mod, un modpack, un servidor o una página malintencionados, con el aislamiento del juego puesto, y qué le dice Havi Hub cuando algo no cuadra.

**Método.** Siete revisiones, una por área, que atacan el código real con piezas inofensivas: el aislamiento de Linux, el de Windows, los archivos del juego, los mods, las páginas que se ven dentro de Havi Hub, las cuentas y la privacidad, y lo que se descarga y se publica. Cada fallo arreglado tiene su prueba en `tests/` o en `scripts/e2e-*.mjs`, y todo pasa en Windows y en Linux.

## Lo que se encontró y cómo quedó

| Área | Gravedad | Qué pasaba | Cómo quedó |
|---|---|---|---|
| Archivos | Crítica | Con el juego abierto, un mod podía cambiar `mods/` por un enlace justo mientras Havi Hub descargaba algo, y lo que se borraba y escribía después quedaba fuera del perfil. | Havi Hub abre la carpeta, mira dónde está de verdad y trabaja sobre esa misma, cambie quien cambie su nombre (`gamefs.js`, `hold`). |
| Archivos | Alta | Duplicar un mundo, o leer un archivo del juego, podía traer uno privado por el mismo camino. | Lo que se abre se comprueba después de abrirlo; las copias se hacen igual. |
| Archivos | Alta | Un `level.dat` de 60 KB hecho para eso llenaba la memoria. | Hay un tope de cosas por archivo. |
| Mods | Alta | La revisión antes de jugar creía lo que decía la carpeta del juego: un mod podía hacerse pasar por Sodium. | Un mod es conocido solo si sus propios bytes son los que publican Modrinth o CurseForge (`knownfiles.js`). |
| Mods | Alta | La huella que usa CurseForge se puede falsificar. | Se pide también su SHA-1. |
| Mods | Media | La revisión se saltaba en silencio si tardaba, y no se hacía en las pruebas ni en las mediciones. | Se avisa, y se hace siempre. |
| Publicación | Alta | Los paquetes de npm corrían con un permiso de GitHub que podía cambiar `main`. | Corren en un trabajo que solo puede leer. |
| Windows | Media | Un servidor podía abrir páginas en el navegador con el texto de una expulsión. | Solo cuentan las líneas que escribe el juego. |
| Páginas | Media | Las páginas de las redes podían abrir el navegador u ofrecer un archivo sin que nadie hiciera clic. | Hace falta un clic, y no ofrecen archivos. |
| Carpetas | Media | Una carpeta permitida con escritura podía ser la del propio programa de Havi Hub. | Solo se da para leer. |
| Motor | Media | Se instalaba solo cualquier motor con un número menor que el probado. | Solo se instala solo el probado. |
| Privacidad | Media | "Copiar todo" y `logs.zip` no tapaban la clave de sesión, y un perfil compartido llevaba volcados de memoria. | Todo lo que sale pasa por el mismo filtro, y los volcados no salen. |

El aislamiento de Linux resistió todos los intentos.

## Lo que no se puede cerrar

- **La sesión de Minecraft.** El juego la necesita, así que un mod dentro de él puede usarla mientras juegas. Havi Hub avisa cuando un mod desconocido la busca.
- **El proxy de otro perfil en Windows** y **el portapapeles**: están explicados en el LEEME.
- **El motor.** Si alguien se hiciera con las cuentas de Prism Launcher en GitHub y cambiara los archivos de la versión ya probada, Havi Hub no lo sabría: el SHA-256 con el que se compara viene del mismo sitio.
- El aislamiento ayuda mucho, pero no es una garantía.
