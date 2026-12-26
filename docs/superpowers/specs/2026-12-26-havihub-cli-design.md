# Havi Hub en la terminal (`havihub cli`)

Estado: aprobado el 2026-12-26.

## Qué es y para qué

Una forma de usar Havi Hub desde la terminal, sin esperar a que abra ninguna ventana: elegir un perfil, actualizar sus mods y jugar con comandos (`/profile pvp`, `/updatemods`, `/play`). La interfaz se parece a la de Claude Code: una línea para escribir abajo, lo que va pasando queda arriba, y al escribir `/` sale una lista de comandos que se completa sola, con los nombres de los perfiles incluidos.

Pedido por la persona: lo más ligero posible, sin ventanas ni esperas, con autocompletado de comandos y de nombres de perfiles.

## Objetivos

- El mismo programa instalado y los mismos perfiles, cuentas y ajustes. Nada que instalar aparte.
- La línea para escribir aparece casi al instante y gasta mucho menos que la ventana.
- Las mismas protecciones: juego aislado, revisión de mods antes de jugar, punto en el historial antes de actualizar.
- Sirve también en una sola orden: `havihub cli play pvp`.

## Lo que no es

- No reemplaza a la ventana. Skins, galería, editor de íconos y temas se quedan en ella.
- No es otro launcher: no hay segunda copia de la lógica de perfiles, mods o lanzamiento.
- Windows no entra en esta parte. Allí `havihub cli` lo dice y termina.

## Sería un fracaso si

- Dos copias escriben a la vez los mismos archivos y se daña un perfil o la lista de cuentas.
- La terminal se salta un aviso de seguridad que la ventana sí da.
- Tarda o pesa tanto que da lo mismo abrir la ventana.

## Formas de construirlo

| | Arranque* | Memoria* | A cambio |
|---|---|---|---|
| **A. Modo ligero (elegida)** | 27 ms directo, 113 ms con `havihub cli` | 81 MB | Hay que dar un sustituto a lo que el núcleo pide a Electron |
| B. El programa actual con la ventana oculta | 110 ms | 167 MB | Carga el navegador entero sin usarlo |
| C. Reescribir en Rust o Go | sin medir | sin medir | Rehacer y mantener por duplicado unas 39.000 líneas |
| D. Una terminal que solo le habla a la ventana | – | – | Obliga a tener la ventana abierta |

\* Bases vacías, medidas en el PC de la persona. El núcleo suma algo en A y en B.

La persona eligió A: es la más ligera que reutiliza el núcleo.

## Cómo se usa

```
 Havi Hub 1.7 · Havikun · pvp (1.21.4 Fabric)

 > /updatemods
   Punto guardado en el historial
   ✔ Sodium      0.6.1 → 0.6.3
   ✔ Lithium     0.14 → 0.15
   2 actualizados, 36 al día

 pvp > /play s
 ┌──────────────────────────────┐
 │ survival    1.21.4 Fabric    │
 │ skyblock    1.20.1 Forge     │
 └──────────────────────────────┘
   ↑↓ elegir · Tab completar · Enter ejecutar · Esc cerrar
```

### La línea para escribir

- `/` abre la lista de comandos, cada uno con una frase. Se filtra al escribir.
- Después de un comando que pide perfil, la lista es de perfiles: primero los que empiezan por lo escrito, luego los que lo contienen; sin distinguir mayúsculas ni tildes. En empate, el jugado más recientemente.
- Tab completa. Enter ejecuta lo escrito; con la lista abierta, primero toma lo marcado. Esc cierra la lista.
- Los nombres con espacios se escriben tal cual: todo lo que sigue al comando es el nombre.
- ↑ y ↓ sin lista abierta recorren lo escrito antes. Ctrl+C cancela lo que esté en marcha; sin nada en marcha, dos seguidas salen. Ctrl+D sale.
- Lo que va pasando se queda en el historial normal de la terminal (no se usa pantalla alterna).
- Respeta `NO_COLOR` y el ancho de la terminal. Sin terminal (salida a un archivo o a otro programa) escribe texto plano, sin colores ni barras.

### Comandos de esta parte

| Comando | Qué hace |
|---|---|
| `/profile [nombre]` | Elige el perfil. Sin nombre, los lista |
| `/mods` | Los mods del perfil: versión, si están apagados, si hay versión nueva conocida |
| `/updatemods` | Guarda un punto en el historial y actualiza los mods del perfil, menos los bloqueados. No con su juego abierto |
| `/play [nombre]` | Abre el juego. Sin nombre, el perfil elegido |
| `/stop [nombre]` | Cierra el juego, preguntando antes |
| `/logs [nombre]` | La consola del juego en vivo. Esc vuelve |
| `/help` | La lista de comandos |
| `/exit` | Salir |

El perfil elegido se recuerda para la próxima vez.

Si un nombre no existe, dice cuáles se parecen y no hace nada. Nunca adivina el perfil para `/play`, `/stop` ni `/updatemods`.

### En una sola orden

`havihub cli <comando> [nombre]`, sin la barra: `havihub cli updatemods pvp`.

- `play` espera hasta que el juego se cierra, para guardar los puntos de los mundos. Ctrl+C suelta la terminal y deja el juego abierto. Con `--no-wait` termina en cuanto el juego abre.
- Códigos de salida: 0 bien, 1 falló, 2 mal escrito, 3 hacía falta una respuesta y no había a quién preguntar.
- No hay opción para aceptar avisos de seguridad sin leerlos.

### Avisos antes de jugar

Hoy los da la ventana; la terminal tiene que dar los mismos y en el mismo orden:

1. Sin cuenta, o con la sesión vencida: en esta parte dice que se inicie sesión en la ventana. (`/login` llega en la segunda.)
2. Un mod pide un permiso bloqueado (cámara, micrófono, USB…): se puede dejar bloqueado o permitir después de ver los riesgos.
3. Mods cambiados o sospechosos: la lista y la pregunta de si jugar igual. Por defecto, no.
4. Durante el juego, con la red en "Solo servidores y LAN": cuando el juego pide un sitio, se pregunta una vez, siempre o no.
5. Si el juego se cierra por un error: la causa en palabras simples, como la da la ventana. Los arreglos con un clic se quedan en la ventana.

Al salir con un juego abierto, una línea recuerda que sigue abierto y que los puntos de sus mundos no se guardan si no hay ningún Havi Hub abierto cuando se cierre.

Las descargas que CurseForge no deja hacer desde otros programas se listan con su enlace. Resolverlas sigue siendo cosa de la ventana.

## Cómo funciona por dentro

### Arranque

`main.js` mira, antes que nada, si el primer argumento que no es una opción es `cli` (la AppImage puede poner `--no-sandbox` delante). Si lo es, el proceso se reemplaza a sí mismo (`process.execve`) por el mismo ejecutable en modo Node, con `dist/cli.js`. No queda otro proceso ni navegador en memoria, y sirve igual en el .deb y en la AppImage.

Comprobado con Electron 45.8.2: funciona con y sin pantalla, la terminal conserva el teclado, y el programa empaquetado lee sus archivos en ese modo.

Lo primero que hace `cli.js` es quitar de su entorno `ELECTRON_RUN_AS_NODE` y lo demás que se puso para el cambio: si llegaran al motor, al juego o a otra copia de Havi Hub, cambiarían cómo arrancan.

La línea para escribir se dibuja primero y el núcleo carga detrás. Lo escrito mientras tanto se ejecuta cuando está listo.

### El sustituto de Electron

`dist/cli.js` es una salida más de `scripts/build.mjs`, con el módulo `electron` cambiado por uno propio al empaquetar. Así el núcleo no se bifurca. El sustituto da:

- las carpetas (`userData`, descargas, escritorio), las mismas que usa la ventana;
- la papelera con `gio trash`; si falla, no borra nada, como hoy;
- abrir enlaces y carpetas con `xdg-open`;
- el idioma del sistema, la versión y las rutas de los archivos empaquetados;
- el cifrado de las cuentas (siguiente punto).

Todo lo que no esté previsto da un error claro con su nombre; nunca un valor vacío que parezca bueno.

Lo que en el núcleo trata de la ventana (traerla al frente, la bandeja, Discord, "al iniciar el juego") pasa por un punto que la terminal deja vacío. `events.js` envía los avisos a quien esté escuchando: la página o la terminal.

Internet va por el `fetch` de Node, que ya es la alternativa de `util/http.js`. Se activan los certificados del sistema y las variables de proxy; un proxy puesto solo en los ajustes del escritorio no se detecta.

### Cuentas cifradas

Con GNOME o KDE, Havi Hub guarda las cuentas cifradas con el llavero, y solo Electron sabe abrirlas. Cuando existe el archivo cifrado, o hay que cifrar, se abre un momento el mismo programa sin ventana solo para eso. El contenido va por la entrada y la salida del proceso: nunca en los argumentos, el entorno ni un archivo temporal.

Comprobado: sin ventana, Electron elige bien el llavero de GNOME y el de KDE. Falta probar un cifrado y descifrado de verdad en esos escritorios. En Hyprland no hay llavero que Electron reconozca: las cuentas ya están hoy sin cifrar (solo su dueño puede leer el archivo), y ese proceso no hace falta.

### Un solo dueño de los datos

Solo un proceso trabaja sobre los perfiles: el dueño. Lo marca un archivo de bloqueo en la carpeta de ajustes, junto a un socket local por el que los demás le piden las cosas.

- **La ventana está abierta:** la terminal le pide todo a ella y no carga el núcleo.
- **Otra terminal está abierta:** la segunda le pide todo a la primera. Si la primera sale, la segunda toma su lugar.
- **La terminal es la dueña y se abre la ventana:** la terminal termina lo que esté a medias (una actualización, un juego que se está abriendo), le cede el lugar y sigue como cliente. La ventana lo dice si tarda más de un segundo. Un juego abierto sigue, y la ventana lo adopta como ya hace hoy.
- **El dueño murió de golpe:** el bloqueo se reconoce como viejo porque su proceso ya no existe, y se reemplaza.
- **Hay abierta una versión de Havi Hub sin este socket:** la terminal pide cerrarla y no toca nada.

Los avisos y las preguntas del juego llegan a todo lo que esté conectado, y vale la primera respuesta. Lo que pidió una terminal (abrir un juego, actualizar) se le contesta solo a ella.

El socket está en la carpeta de ajustes, que el juego aislado no ve, y solo lo puede abrir su dueño. Acepta una lista cerrada: los métodos que usan los comandos de la terminal, no toda la API.

### Textos

- Los nombres de mods y perfiles y las líneas del juego vienen de fuera: se les quitan los caracteres de control antes de mostrarlos, para que no puedan manejar la terminal.
- Todo en español e inglés, con el mismo diccionario y el mismo generador (`scripts/i18n/gen.mjs`, que pasa a mirar también la carpeta nueva).

### Dónde va

- `src/cli/`: el arranque, la línea para escribir, los comandos y el sustituto de Electron.
- `src/main/`: el dueño y el socket, y los avisos sin ventana.
- Sin dependencias nuevas: la interfaz se dibuja con lo que trae Node.

## Cuánto puede pesar

En este PC, con los perfiles de la persona:

- la línea para escribir, en menos de 250 ms desde que se ejecuta `havihub cli`;
- la lista de perfiles, en menos de 1 s;
- en reposo, menos de 130 MB.

Si no se cumple, se dice con los números y se decide qué hacer, en vez de darlo por bueno.

## Cómo se comprueba

- **Pruebas unitarias:** leer comandos, ordenar y completar nombres, la línea para escribir, limpiar textos, el sustituto de Electron, y el bloqueo con dos procesos a la vez, uno que muere y uno que cede.
- **De punta a punta:** `scripts/e2e-cli.mjs`, por `e2e-all.mjs`, en una terminal simulada con los datos de prueba: elegir perfil con Tab, actualizar, jugar, detener, cada aviso, abrir la ventana a la vez, y una sola orden con sus códigos de salida.
- **En los paquetes:** `havihub cli help` en el .deb y en la AppImage.
- **A mano:** un juego de verdad en este PC.
- Las pruebas que ya hay siguen pasando.

## Orden

1. **Esta parte:** todo lo de arriba, en Linux.
2. **Después, con su propio diseño:** `/search`, `/install`, `/new` y `/login`.
3. **Más adelante:** Windows, donde falta comprobar cómo se lleva un programa con ventana con la terminal.

## Decisiones que tomé yo

- El nombre `havihub cli`, y que `play` en una sola orden espera a que el juego se cierre.
- Que el perfil de `/play`, `/stop` y `/updatemods` nunca se adivina.
- `/updatemods` solo toca mods, no shaders ni paquetes de recursos.
- Que la terminal le cede el lugar a la ventana y no al revés.
- Los límites de tiempo y memoria.
- Dibujar la interfaz sin bibliotecas, por peso.

## Queda a criterio de quien lo construya

El formato de los mensajes del socket, cómo se reparten los archivos dentro de `src/cli`, los colores y el texto exacto de cada mensaje.
