// Pings to Minecraft servers from this computer (the server lists): at most 8
// at a time, and each answer kept for a minute.
const serverPing = require('../serverping');

const pings = new Map(); // address -> { at, job } (a minute of cache)
let pingRunning = 0;
const pingWaiting = [];

async function pingServer(address) {
  const key = String(address || '').toLowerCase();
  const hit = pings.get(key);
  if (hit && Date.now() - hit.at < 60000) return hit.job;
  const job = (async () => {
    if (pingRunning >= 8) await new Promise((r) => pingWaiting.push(r));
    pingRunning++;
    try {
      const mock = process.env.HAVIHUB_MOCK_NET ? require(process.env.HAVIHUB_MOCK_NET) : null;
      if (mock && mock.ping) return await mock.ping(address);
      return await serverPing.ping(address);
    } finally {
      pingRunning--;
      const next = pingWaiting.shift();
      if (next) next();
    }
  })();
  pings.set(key, { at: Date.now(), job });
  job.catch(() => pings.delete(key));
  return job;
}

module.exports = { pingServer };
