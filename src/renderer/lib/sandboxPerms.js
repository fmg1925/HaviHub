// A mod that uses something its isolated profile doesn't give it (the
// camera, the microphone, USB…) and isn't a verified one: said when it's
// added and before the game starts, once per mod. The person either gives
// it, past the warning of its risks, or leaves it blocked.
import { call, platform } from './api.js';
import { t } from './i18n.js';
import { sandboxOn, permInfo, confirmPermOn } from './sandbox.js';

// app: { config, instances, confirm, showError } (the store's)
export async function checkModPerms(app, instanceId) {
  if (!instanceId || (platform !== 'linux' && platform !== 'win32')) return;
  const sb = (app.config && app.config.sandbox) || {};
  if (!sandboxOn(sb) || (sb.off || []).includes(instanceId)) return;
  const list = await call('sandbox.checkMods', instanceId).catch(() => []);
  if (!Array.isArray(list) || !list.length) return;
  const inst = (app.instances || []).find((i) => i.id === instanceId);
  const name = inst ? inst.name : instanceId;
  for (const { perm, mods } of list) {
    const info = permInfo(perm);
    const names = mods.map((m) => m.name);
    const files = mods.map((m) => m.fileName);
    const want = await app.confirm({
      title: names.length === 1 ? t('{mod} necesita: {perm}', { mod: names[0], perm: info.label }) : t('{n} mods necesitan: {perm}', { n: names.length, perm: info.label }),
      message: [
        t('En "{name}", {mods} usa algo que el juego aislado tiene bloqueado: {perm}. Esa parte del mod no funcionará (el resto del juego sí).', { name, mods: names.join(', '), perm: info.label }),
        '',
        t('No es un mod verificado: Havi Hub no puede asegurar que sea seguro. Para que funcione tendrías que permitirlo en este perfil, y antes verás todos sus riesgos.'),
      ].join('\n'),
      confirmLabel: t('Permitir…'),
      cancelLabel: t('Dejarlo bloqueado'),
      icon: info.icon,
      width: 520,
    });
    try {
      if (want && (await confirmPermOn(app, perm, { name, mods: names }))) await call('sandbox.setPerm', instanceId, perm, true);
      else await call('sandbox.ackMods', instanceId, perm, files);
    } catch (e) {
      if (app.showError) app.showError(e);
    }
  }
}
