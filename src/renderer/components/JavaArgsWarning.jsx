// Under the Java arguments: options that load code into Java besides the
// game and its mods (a Java agent, a boot class path) or run a command. A
// game in the sandbox doesn't start with them (src/main/app/sandbox.js,
// checkJavaAgents); outside it they run with nothing checking them.
import Icon from './Icon.jsx';
import { t } from '../lib/i18n.js';

const RISKY = /(?:^|\s)(-javaagent|-agentpath|-agentlib|-XX:OnError|-XX:OnOutOfMemoryError|-Xbootclasspath)/gi;

export function riskyJavaOptions(args) {
  return [...new Set([...String(args || '').matchAll(RISKY)].map((m) => m[1]))];
}

export default function JavaArgsWarning({ args }) {
  const found = riskyJavaOptions(args);
  if (!found.length) return null;
  return (
    <div className="banner warn">
      <Icon name="alert" size={20} />
      <span>{t('{options} carga en Java código que no es un mod, o ejecuta comandos. Con el aislamiento activado, el juego no se inicia así.', { options: found.join(', ') })}</span>
    </div>
  );
}
