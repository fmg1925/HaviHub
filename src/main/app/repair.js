// "Repair profile": restore missing/corrupted files that have download metadata
// and remove orphaned metadata (of files their platform doesn't have any more).
const path = require('node:path');
const fsp = require('node:fs/promises');
const http = require('../util/http');
const { hashFile } = require('../util/hash');
const { resolveInside } = require('../util/safepath');
const { exists } = require('../util/fsx');
const { tr, textOf } = require('../../shared/usertext');
const events = require('./events');
const { need } = require('./services');

// The addresses a profile's own notes may give: https, and only where packs may
// take files from (Modrinth's own list, and CurseForge's). For any other, the
// platform is asked.
const HOSTS = new Set(['cdn.modrinth.com', 'forgecdn.net', 'github.com', 'raw.githubusercontent.com', 'gitlab.com']);
const HASHES = ['sha1', 'sha256', 'sha512', 'md5'];
function allowed(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && (HOSTS.has(u.hostname) || u.hostname.endsWith('.forgecdn.net'));
  } catch {
    return false;
  }
}

// what the platform says of that file: { url, hashes }
async function fromPlatform(m) {
  const v = m.provider === 'curseforge' ? await require('../platforms/curseforge').curseforge.file(m.projectId, m.fileId) : await require('../platforms/modrinth').modrinth.version(m.fileId);
  const f = v && String(v.projectId) === String(m.projectId) && Array.isArray(v.files) ? v.files.find((x) => x.primary) || v.files[0] : null;
  return { url: (f && f.url) || '', hashes: (f && f.hashes) || {} };
}

// the platform doesn't have it any more (a mirror may only not know it)
function isGone(m, e) {
  return Boolean(e) && (e.status === 404 || e.status === 410) && !(m.provider === 'curseforge' && require('../platforms/curseforge').curseforge.viaMirror());
}

async function repairInstance(id) {
  const content = need('content');
  const tasks = need('tasks');
  return tasks.run(tr('Reparando perfil'), { kind: 'repair', instanceId: id }, async (task) => {
    const report = { redownloaded: [], removedMetadata: [], ok: 0, problems: [] };
    let noted = false; // (as it is now, to go back to: a file changed by hand is replaced)
    const kinds = ['mods', 'resourcepacks', 'shaderpacks'];
    for (let k = 0; k < kinds.length; k++) {
      const kind = kinds[k];
      const { meta } = await content.metadataFor(id, kind);
      if (!meta.size) continue;
      // (its folders held open meanwhile: the game may be open, gamefs.js hold)
      const check = async ({ folder, index, real }) => {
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
          const known = expected && HASHES.includes(algo);
          if (present && known) bad = (await hashFile(present, algo)).toLowerCase() !== String(expected).toLowerCase();
          if (!bad) {
            report.ok++;
            continue;
          }
          const problem = (error) => report.problems.push({ file: m.filename, error });
          let url = allowed(m.download.url) ? m.download.url : '';
          let [hash, hashAlgo] = known ? [String(expected), algo] : ['', ''];
          if ((!url || !hash) && m.provider) {
            try {
              const f = await fromPlatform(m);
              if (!hash) hashAlgo = HASHES.find((h) => f.hashes[h]) || '';
              hash = hash || f.hashes[hashAlgo] || '';
              if (!url && allowed(f.url)) url = f.url;
            } catch (e) {
              if (!present && isGone(m, e)) {
                await fsp.rm(path.join(index, path.basename(m.metaFile)), { force: true });
                report.removedMetadata.push(m.filename);
              } else problem(textOf(e));
              continue;
            }
          }
          if (url && hash) {
            if (!noted) await Promise.resolve(need('history').snapshot(id, { reason: 'manual' })).catch((e) => console.error('history', e.message));
            noted = true;
            try {
              const to = present || file;
              await http.download(url, to, { hash, hashAlgo, as: real(path.basename(to)) });
              report.redownloaded.push(m.filename);
            } catch (e) {
              problem(textOf(e));
            }
          } else if (!present && !m.provider && !m.download.url) {
            await fsp.rm(path.join(index, path.basename(m.metaFile)), { force: true });
            report.removedMetadata.push(m.filename);
          } else problem(present ? tr('no coincide con su hash y no se puede volver a descargar') : tr('No hay un archivo para descargar'));
        }
      };
      try {
        await content.withFolder(id, kind, {}, check);
      } catch (e) {
        if (e && e.code !== 'LINKED_FOLDER') throw e;
        report.problems.push({ file: kind, error: textOf(e) });
      }
    }
    // natives get re-extracted by Prism on next launch
    const root = await need('instances').locate(id);
    await fsp.rm(path.join(root, 'natives'), { recursive: true, force: true });
    events.emit('content:changed', { instanceId: id });
    return report;
  });
}

module.exports = { repairInstance };
