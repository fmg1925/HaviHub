// A question in the middle of one command ("havihub cli play pvp"): its
// answers by number, on the terminal itself. null when there is no terminal
// to answer in; '' when it was dismissed. The interactive one is shell.js.
const readline = require('node:readline');

function askLine({ title, lines = [], options, def, signal: over }, { input, output, signal, interrupt }) {
  if (!input.isTTY || !output.isTTY) return Promise.resolve(null);
  return new Promise((resolve) => {
    const signals = [signal, over].filter(Boolean);
    if (signals.some((s) => s.aborted)) return resolve('');
    output.write(`${['', title, ...lines, ...options.map((o, i) => `  ${i + 1}. ${o.label}`)].join('\n')}\n`);
    const rl = readline.createInterface({ input, output, terminal: true, prompt: `[${options.findIndex((o) => o.id === def) + 1}] > `, historySize: 0 });
    const close = () => rl.close();
    let said = '';
    for (const s of signals) s.addEventListener('abort', close);
    // (every way out ends here: the answer, Ctrl+D, the end of the input…)
    rl.on('close', () => {
      for (const s of signals) s.removeEventListener('abort', close);
      if (!said) output.write('\n');
      resolve(said);
    });
    rl.on('SIGINT', () => {
      interrupt();
      close();
    });
    rl.on('line', (l) => {
      if (said) return;
      const o = l.trim() ? options[Number(l) - 1] : options.find((x) => x.id === def);
      if (!o) return rl.prompt();
      said = o.id;
      return close();
    });
    return rl.prompt();
  });
}

module.exports = { askLine };
