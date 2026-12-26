// Stand-ins for the tests of the terminal's commands: a session that answers
// from a table (a value, a function, or an error to fail with) and writes down
// what it was asked, and the screen with the answers to its questions.
const say = (v) => (v instanceof Error ? Promise.reject(v) : Promise.resolve(v));

function fakeSession(answers) {
  const listeners = new Map();
  const s = {
    asked: [],
    held: 0,
    mostHeld: 0,
    answers,
    call: async (method, ...args) => {
      s.asked.push([method, ...args]);
      if (!(method in answers)) throw new Error(`not expected: ${method}`);
      const a = answers[method];
      return typeof a === 'function' ? a(...args) : say(a);
    },
    on: (channel, fn) => {
      if (!listeners.has(channel)) listeners.set(channel, new Set());
      listeners.get(channel).add(fn);
      return () => listeners.get(channel).delete(fn);
    },
    emit: (channel, payload) => [...(listeners.get(channel) || [])].forEach((fn) => fn(payload)),
    listening: () => [...listeners.values()].reduce((n, l) => n + l.size, 0),
    hold: () => {
      s.held++;
      s.mostHeld = Math.max(s.mostHeld, s.held);
      let on = true;
      return () => {
        if (on) s.held--;
        on = false;
      };
    },
    role: () => 'owner',
  };
  return s;
}

// ask: (question) => the id of the answer
function fakeUi(ask = () => null) {
  const printed = [];
  const failed = [];
  const questions = [];
  return {
    interactive: true,
    print: (l) => printed.push(l),
    error: (l) => failed.push(l),
    status() {},
    ask: async (q) => (questions.push(q), ask(q)),
    questions,
    out: () => printed.join('\n'),
    errors: () => failed.join('\n'),
  };
}

module.exports = { fakeSession, fakeUi };
