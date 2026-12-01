// "Repair profile": restore missing/corrupted files that have download metadata
// and remove orphaned metadata.
const path = require('node:path');
const fsp = require('node:fs/promises');
const http = require('../util/http');
const { hashFile } = require('../util/hash');
const { resolveInside } = require('../util/safepath');
const { exists } = require('../util/fsx');
const { tr, textOf } = require('../../shared/usertext');
const events = require('./events');
const { need } = require('./services');

async function repairInstance(id) {
  const content = need('content');
  const tasks = need('tasks');
  return tasks.run(tr('Reparando perfil'), { kind: 'repair', instanceId: id }, async (task) => {
    const report = { redownloaded: [], removedMetadata: [], ok: 0, problems: [] };
    const kinds = ['mods', 'resourcepacks', 'shaderpacks'];
    for (let k = 0; k < kinds.length; k++) {
      const kind = kinds[k];
      const { folder, indexDir, meta } = await content.metadataFor(id, kind);
      const entries = [...meta.values()];
      for (let i = 0; i < entries.length; i++) {
        const m = entries[i];
        task.progress((k + i / Math.max(1, entries.length)) / kinds.length, tr('Revisando {file}', { file: m.filename }));
        const file = await resolveInside(folder, m.filename).catch(() => null);
        if (!file) {
          report.problems.push({ file: m.filename, error: tr('ruta inválida') });
          continue;
        }
        const disabled = `${file}.disabled`;
        const present = (await exists(file)) ? file : (await exists(disabled)) ? disabled : null;
        const algo = m.download['hash-format'];
        const expected = m.download.hash;
        let bad = !present;
        if (present && expected && ['sha1', 'sha512', 'sha256', 'md5'].includes(algo)) {
          bad = (await hashFile(present, algo)).toLowerCase() !== String(expected).toLowerCase();
        }
        if (!bad) {
          report.ok++;
          continue;
        }
        let url = m.download.url;
        if (!url && m.provider === 'curseforge') {
          try {
            const f = await require('../platforms/curseforge').curseforge.file(m.projectId, m.fileId);
            url = f.files[0].url;
          } catch {
            url = null;
          }
        }
        if (url) {
          try {
            await http.download(url, present || file, { hash: expected, hashAlgo: algo || 'sha1' });
            report.redownloaded.push(m.filename);
          } catch (e) {
            report.problems.push({ file: m.filename, error: textOf(e) });
          }
        } else if (!present) {
          await fsp.rm(m.metaFile, { force: true });
          report.removedMetadata.push(m.filename);
        } else {
          report.problems.push({ file: m.filename, error: tr('no coincide con su hash y no se puede volver a descargar') });
        }
      }
      void indexDir;
    }
    // natives get re-extracted by Prism on next launch
    const root = await need('instances').locate(id);
    await fsp.rm(path.join(root, 'natives'), { recursive: true, force: true });
    events.emit('content:changed', { instanceId: id });
    return report;
  });
}

module.exports = { repairInstance };
