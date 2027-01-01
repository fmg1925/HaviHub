# Auditoría de Havi Hub: 1 de enero de 2027

La última antes de la primera versión pública. Esta vez, el proyecto entero con una pregunta: **qué puede salir mal en el PC de alguien que no soy yo**. Sigue a la del [31 de diciembre](auditoria-2026-12-31.md).

## 1. Encontrado y corregido

| Gravedad | Hallazgo |
|---|---|
| Alta | **Mover un perfil a otro disco** borraba el original sin asegurar que la copia ya estuviera escrita. Un corte de luz justo ahí podía llevarse los mundos. Ahora la copia se asegura en el disco antes de borrar nada; lo mismo al sincronizar, al volver a un punto de un mundo y al actualizar un modpack entre dos discos. |
| Alta | **Windows:** los dos grupos de mods en 1.21.1, y Sodium, Iris, Lithium y Mod Menu en 26.4.1 | Nada rechazado |
| **Actualizarse solo, de verdad:** el instalador, el portable y el AppImage encuentran una versión más nueva, la descargan, la comprueban y la abren (`scripts/selfupdate-test.mjs`) | Mundos, mods, skins, idioma, diseño y horas jugadas, iguales |
| **Windows:** abrir desde un mod un archivo de fuera del perfil fallaba siempre. La ruta de la copia llevaba `/`, que el cuadro de Windows no acepta. |
| Media | **La ventana podía quedarse en blanco** si su proceso se cerraba (sin memoria, controlador gráfico). Ahora se vuelve a dibujar sola en la misma página; si se repite, pregunta. El juego y las descargas siguen. |
| Media | El diario de una actualización de modpack, las notas de los mods, los ajustes compartidos, los puntos de los mundos, `options.txt`, `servers.dat` y `level.dat` se guardaban sin esperar al disco: un corte de luz podía dejarlos vacíos. |
| Media | **Las notas de la primera versión no habrían salido**: se buscan por número exacto y estaban en `1.7.md`. Queda explicado en [publicar.md](publicar.md), con una orden que lo comprueba. |
| Media | **Windows: F11 no hacía nada con Sodium** en Minecraft 26.3 o más nuevo, la primera vez que se abría el perfil. Sodium activa solo la pantalla completa «exclusiva», que Windows no permite a un juego aislado. Ahora Havi Hub pone la ventana del juego sobre toda la pantalla, y la devuelve. |
| Baja | «Registrar el tiempo jugado» apagado **solo en un perfil** no se respetaba en «Tu año en Minecraft». |
| Baja | El 1 de enero, con el diseño de Modrinth, **Escape no cerraba Ajustes** mientras duraban los fuegos artificiales. |
| Baja | La ventana para iniciar sesión en una red social seguía una redirección a una página sin cifrar. |
| Baja | En portugués, la fecha de los temas de temporada salía en español. |

## 2. Revisado, sin nada que corregir

- **Inicio de sesión y cuentas:** cifradas con la protección del sistema, escritas enteras y comprobadas antes de borrar la copia anterior; una sesión rechazada no se pierde; ningún registro las escribe.
- **Actualizador:** solo versiones publicadas y mayores, descarga comparada con sus sumas, nada sin permiso ni con un juego abierto.
- **Modpacks y ZIP:** rutas fuera de la carpeta, enlaces, nombres de dispositivos, archivos que crecen sin límite y direcciones que no son HTTPS se rechazan. Un perfil a medio instalar se quita al volver a abrir.
- **Importar de otro launcher:** sus comandos y argumentos no llegan sin preguntarte.
- **Compartir en la red local:** 5 códigos equivocados por equipo y 30 en total; se apaga solo.
- **Páginas de fuera dentro de la app** (YouTube, redes, CurseForge): sin permisos, sin descargas, sin acceso a tus archivos y solo en sus sitios.
- **Llamadas de la página al programa:** solo desde la propia página de Havi Hub.

## 3. Probado de verdad

| Prueba | Resultado |
|---|---|
| Cerrar Havi Hub de golpe 20 veces mientras guarda | Ningún archivo a medias, ninguna partida olvidada (`tests/killed.test.js`) |
| Windows: instalar, actualizar con el programa abierto, **cortar la actualización a la mitad** y repetirla | Perfiles, mundos, mods, cuentas y skins idénticos, byte a byte |
| Minecraft 1.21.1 aislado en Linux, dentro de un mundo, con Sodium, Iris, Lithium, Flashback, Simple Voice Chat, Litematica, Xaero's Minimap, Mod Menu y AppleSkin | Nada rechazado; F11 y F2 funcionan |
| Lo mismo con ReplayMod, Distant Horizons, WorldEdit, JEI, JourneyMap, FancyMenu, Emotecraft y Essential | Nada rechazado |
| Minecraft 26.4.1 aislado en Linux, con Sodium, Iris, Lithium y Mod Menu | Nada rechazado |
| **Windows:** Minecraft 1.21.1 aislado, dentro de un mundo, con los mismos mods del primer grupo | Funciona. Lo único que no obtiene es el modelo de la CPU y la tarjeta gráfica, que Minecraft pide para sus informes de error |
| **Windows:** abrir desde un mod un archivo de fuera del perfil, uno del perfil, una clave y un ajuste de Havi Hub | Los dos primeros se abren; los otros dos se niegan |

## 4. Lo que queda

- Con una actualización cortada a la mitad, **el programa** puede faltar hasta que se ejecuta otra vez el instalador. Los datos no.
- Simple Voice Chat en 26.4.1 se cerró en la máquina de pruebas, que no tiene tarjeta de sonido. Falta probarlo en un PC con micrófono.
- Los instaladores de Windows siguen **sin firma**: SmartScreen avisa la primera vez.
- Lo que solo se ve en PC reales: pantalla completa con varias tarjetas gráficas, antivirus y una beta con varias personas.

## 5. Rendimiento y accesibilidad

- Con 100 perfiles, 1500 capturas y 200 servidores, un perfil de **300 mods se abre en la mitad de tiempo** (1,56 s → 0,80 s en la máquina de pruebas, sin tarjeta gráfica). Después de 40 cambios de página no crece la memoria. Se mide con `scripts/big-library.mjs`.
- **Lector de pantalla y teclado:** campos, barras de progreso y botones que no tenían nombre ahora lo tienen, la sección actual se anuncia, y los textos que se leían mal en los temas claros tienen más contraste (`scripts/e2e-a11y.mjs`). Queda el texto blanco sobre el naranja y el verde de los botones, que no llega al contraste recomendado: cambiarlo es cambiar el color de la marca.
