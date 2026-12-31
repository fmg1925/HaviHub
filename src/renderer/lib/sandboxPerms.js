// A mod that uses something its isolated profile doesn't give it (the
// camera, the microphone, USB…) and isn't a verified one: said when it's
// added and before the game starts, once per mod. The person either gives
// it, past the warning of its risks, or leaves it blocked.
import { call, platform } from './api.js';
import { t } from './i18n.js';
import { sandboxOn, permInfo, confirmPermOn } from './sandbox.js';
import { permAsk } from '../../shared/playtexts.js';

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
    const { icon } = permInfo(perm);
    const names = mods.map((m) => m.name);
    const files = mods.map((m) => m.fileName);
    const ask = permAsk(t, perm, { name, mods: names });
    const want = await app.confirm({
      title: ask.title,
      message: ask.lines.join('\n'),
      confirmLabel: t('Permitir…'),
      cancelLabel: t('Dejarlo bloqueado'),
      icon,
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
