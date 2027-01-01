# Publicar una versión, y volver atrás si sale mal

Para quien mantiene Havi Hub. Publicar es un acto a mano: nada sale solo. Antes de la primera, [la beta](beta.md).

## Antes

1. El último **Release** de `main` en GitHub Actions está en verde (pruebas, interfaz, aislamiento e instaladores en Windows y Linux).
2. Probado a mano, en un PC de verdad: instalar, iniciar sesión, crear un perfil, jugar, cerrar.
3. **Las notas.** La página de la versión usa `docs/releases/<versión>.md` con el número exacto. Si no existe, sale sin notas.
   - El número lo da `node scripts/version.cjs`, y **cada cambio en `main` lo sube en uno**: el que trae las notas también. Si dice `1.7.160`, las notas van en `docs/releases/1.7.161.md`.
   - Para la primera versión, copia [`docs/releases/1.7.md`](releases/1.7.md), que ya está escrita en los tres idiomas.
   - Después de subirlas, `node scripts/version.cjs --notes` en `main` dice si están en su sitio.

## Publicar

Actions → **Release** → *Run workflow* → rama `main` → marca **publish**. Se vuelve a probar todo y solo entonces se publica, con los instaladores y sus sumas SHA-256.

Quien ya tiene Havi Hub recibe el aviso al abrirlo o a las 6 horas, y solo se instala si dice que sí.

## Si una versión sale mal

Lo primero es que no le llegue a nadie más. Después, arreglarla.

1. **Párala** (un minuto). En la versión anterior: *Edit* → **Set as the latest release**. Havi Hub pregunta a GitHub cuál es la última: deja de ofrecer la mala. En la mala, *Edit* → **Set as a pre-release** y una línea arriba que diga qué pasa. No la borres: su etiqueta y sus sumas siguen sirviendo.
   - Si es la primera versión que se publica, no hay anterior: márcala como *pre-release* y la web vuelve a decir «Muy pronto».
2. **Arréglala hacia delante.** Quien ya la instaló no vuelve solo a la anterior: Havi Hub solo ofrece números mayores. Deshaz el cambio (*Revert* en GitHub) o corrígelo en `main`, y publica otra. Esa les llega a todos.
3. **Quien no pueda esperar** instala encima la versión anterior, desde su página:
   - Windows: su `Setup.exe`. Los perfiles, los mundos y las cuentas se quedan donde están.
   - Portable y AppImage: cambiar el archivo por el anterior.
   - `.deb`: `sudo apt install --allow-downgrades ./HaviHub-<versión>-linux-amd64.deb`

Nada de esto toca los datos de la persona, que están en su carpeta de datos, fuera del programa. Si además se dañó algo, están el historial del perfil, los puntos de los mundos y las copias `config.json.bak`.

## Si se descubre un fallo de seguridad

Párala igual (paso 1), sigue [SECURITY.md](../SECURITY.md) y no cuentes los detalles en público hasta que la corregida esté publicada.
