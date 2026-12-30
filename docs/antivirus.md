# Que los antivirus no marquen Havi Hub

Ningún launcher nuevo se libra del todo: Windows y los antivirus desconfían de un programa que nadie ha descargado antes y que no está firmado. No existe una lista a la que apuntarse para que no avisen. Lo que sí existe, y es gratis, está aquí en orden.

## Lo que ya está hecho

- **Todos los `.exe` dicen quiénes son**: nombre, versión, autor e ícono, y que no piden permisos de administrador.
- **El código es público y los archivos se compilan en GitHub**, con las sumas SHA-256 de cada versión en `SHA256SUMS.txt`.
- **La página de la política de firma** que pide SignPath ya está publicada, con su enlace en el README: <https://havihub.github.io/code-signing-policy/>.

## La firma digital gratis

Es lo que más ayuda, pero hoy ninguna opción gratis firma un proyecto recién nacido. En este orden:

1. **Ahora: publicar sin firma.** Hace falta igual: todas las opciones piden que el programa ya se descargue. El aviso azul de Windows se salta con **Más información → Ejecutar de todas formas**.
2. **[Microsoft Store](https://storedeveloper.microsoft.com/)**. La cuenta de persona es gratis (piden un documento y una selfie) y Microsoft firma lo que se publica ahí. Solo vale para la copia de la tienda, no para el instalador de la web, y habría que hacer un paquete aparte (MSIX) y ver que el aislamiento del juego funcione dentro. También tienen que aceptar un launcher de Minecraft que no es de Mojang.
3. **[SignPath Foundation](https://signpath.org/terms)**, cuando el proyecto sea conocido. Piden versiones publicadas, licencia libre (GPL-3.0 lo es), compilar en GitHub Actions (ya se hace) y, sobre todo, **comunidad**: estrellas, forks, colaboradores y gente que hable del proyecto. A los nuevos o poco conocidos no los suelen aprobar. Solicitud: <https://signpath.org/apply>.
4. **[OSSign](https://ossign.org/)**, otra firma gratis para código libre: piden que el proyecto tenga unos meses. En diciembre de 2026 no estaban recibiendo solicitudes.

Si algún día quieres pagar: el certificado de **Certum** para código abierto (unos 25 a 70 € al año) es para una persona, de cualquier proyecto libre que no sea comercial.

Aun firmado, SmartScreen puede avisar las primeras semanas, hasta que haya suficientes descargas.

## Lo que haces con cada versión, si alguien avisa

1. Sube el instalador y el portable a <https://www.virustotal.com/>. Dice qué antivirus lo marcan. Que lo marquen uno o dos poco conocidos es normal.
2. Si es **Microsoft Defender**, envía el archivo en <https://www.microsoft.com/wdsi/filesubmission>, como **Software developer**, y di que es una detección incorrecta. Pega el enlace al repositorio.
3. Si es otro, busca su página para reportar falsos positivos (*false positive*) y envía el mismo archivo.

Cada versión es un archivo distinto, así que conviene no publicar versiones muy seguidas: cada una empieza de cero en la confianza de Windows mientras no haya firma.

## Lo que no hay que hacer

- Pedir a la gente que apague su antivirus.
- Comprimir u ofuscar los `.exe` para «esconderlos»: es lo que hacen los virus, y empeora las cosas.
- Pagar un certificado solo para quitar el aviso de SmartScreen: hoy, también con uno caro, la confianza se gana con las descargas.

## Qué archivo recomendar

El **instalador** (`Setup.exe`). El portable se descomprime solo en una carpeta temporal cada vez que se abre, y eso es lo que más desconfianza despierta en los antivirus.
