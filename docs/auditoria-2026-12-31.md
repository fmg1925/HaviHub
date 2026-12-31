# Auditoría de Havi Hub: 31 de diciembre de 2026

Lo nuevo desde la [auditoría del 10 de diciembre](auditoria-2026-12.md), con atención a lo que cruza el aislamiento del juego: guardar y abrir archivos desde un mod, los vídeos exportados, el espacio en disco y «Tu año en Minecraft».

## 1. Guardar y abrir desde un mod

Antes, el cuadro «Guardar como» lo dibujaba el juego **desde dentro** del aislamiento: sin Escritorio, sin Descargas y sin carpetas ancladas. La salida fácil era darle permiso al juego sobre esas carpetas. No se hizo.

Ahora el cuadro lo muestra Havi Hub **desde fuera** (`build/helper/havihub-sandbox.c`, `askWhere`, en Windows; `src/main/sandbox.js`, `DIALOG_SH`, y `src/main/app/gamedialogs.js` en Linux). El juego no gana ningún permiso:

| Qué podría intentar un mod | Qué pasa |
|---|---|
| Ver tus carpetas a través del cuadro | Solo recibe un nombre dentro de su carpeta `exports`, o la copia del archivo que elegiste |
| Escribir donde elegiste | Escribe en su perfil; quien copia al destino es Havi Hub |
| Sacar un programa (`.exe`, `.jar`, `.desktop`, `.sh`…) | Solo salen los tipos de `src/shared/exportkinds.js` |
| Dejar un enlace en lugar del archivo, o de la carpeta `exports` | El archivo se abre sin seguir enlaces y dentro del perfil (`util/gamefs.js`) |
| Poner en el perfil un enlace con nombre inocente para que lo elijas | Lo que lleva fuera del perfil no se entrega |
| Cambiar el archivo entre la comprobación y la copia | Se abre una vez, se comprueba lo abierto y se copia eso mismo |
| Pedir las cuentas o los ajustes de Havi Hub | Sus carpetas y las del motor nunca se entregan, aunque las elijas |
| Cambiar el archivo que abriste | La copia es de solo lectura para el juego, y se borra al cerrarlo |
| Nombres con órdenes (`$(…)`, comillas, `--opciones`, `../`) | Se tratan como texto; probado en `tests/sandbox.test.js` |
| Llenar la pantalla de cuadros | Uno a la vez (en Linux, además, con el límite de los enlaces) |

## 2. Encontrado y corregido

| Gravedad | Hallazgo |
|---|---|
| Media | En una carpeta donde el juego puede escribir, el archivo que elegías se podía cambiar por un enlace entre la comprobación y la copia. Corregido en los dos sistemas. |
| Baja | Lo exportado se leía mirando antes la carpeta `exports`, que el juego podía cambiar por un enlace justo después. Ahora se abre dentro del perfil. |
| Baja | El archivo temporal de una copia (`.part`) podía pisar uno tuyo con ese nombre. Ahora lleva un nombre propio. |
| Error | Al abrir un juego, Havi Hub creía tener algo sin terminar. |
| Error | Limpiar versiones a la vez que se instalaba un perfil podía quitarle lo que estaba descargando. Ahora espera. |
| Error | Un perfil abierto después de buscar versiones nuevas se podía actualizar con el juego abierto. Ahora se salta. |
| Error | Skins: una imagen que llegaba con el reloj hacia atrás tumbaba la página («reading 'geometry'»). |

## 3. Dependencias

`npm audit` no encuentra nada en lo que se distribuye. En las herramientas de desarrollo quedan avisos de gravedad media, que solo se arreglan con un cambio de versión mayor de esas herramientas; no van dentro de la app.

## 4. Lo que queda

- **Elegir una carpeta** (no un archivo) desde un mod: en Windows sigue saliendo el cuadro del juego, que solo ve su perfil; en Linux va siempre a `exports`, sin preguntar.
- Los cuadros que un mod **dibuja con Java** (Swing) no son del sistema y siguen viendo solo el perfil.
- Los **nombres** de las carpetas que llevan al perfil se pueden ver desde el juego (no lo que tienen dentro), como antes.
