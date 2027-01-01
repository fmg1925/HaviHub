// The stand-in network (mock-net.cjs) when it goes badly: what the file
// HAVIHUB_NET_CTL says now, { down: [address], late: [[address, ms]] }.
const fs = require('node:fs');
const net = require('./mock-net.cjs');

const now = () => {
  try {
    return JSON.parse(fs.readFileSync(process.env.HAVIHUB_NET_CTL, 'utf8'));
  } catch {
    return {};
  }
};

module.exports = {
  ...net,
  fetch: async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    const { down = [], late = [] } = now();
    const slow = late.find(([at]) => url.includes(at));
    if (slow) await new Promise((r) => setTimeout(r, slow[1]));
    if (down.some((at) => url.includes(at))) throw new TypeError('fetch failed');
    return net.fetch(input, init);
  },
};
