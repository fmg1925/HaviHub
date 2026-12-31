// A zip on a server read by parts (util/remotezip.js): a modpack's index
// without downloading the pack
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const httpServer = require('node:http');
const zip = require('../src/main/util/zip');
const { readRemoteZip } = require('../src/main/util/remotezip');

function serve(file, { ranges = true } = {}) {
  const data = fs.readFileSync(file);
  const asked = [];
  const server = httpServer.createServer((req, res) => {
    const m = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range || '');
    asked.push(req.headers.range || 'all');
    if (!ranges || !m) {
      res.writeHead(200, { 'Content-Length': data.length });
      return res.end(data);
    }
    const start = Number(m[1]);
    const end = Math.min(Number(m[2]), data.length - 1);
    res.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${data.length}`, 'Content-Length': end - start + 1 });
    res.end(data.subarray(start, end + 1));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, asked, url: `http://127.0.0.1:${server.address().port}/pack.mrpack` })));
}

test("a pack's index and its list of files, read by parts", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-rzip-'));
  const file = path.join(dir, 'pack.mrpack');
  const index = JSON.stringify({ formatVersion: 1, files: [{ path: 'mods/a.jar' }] });
  // many files and a big one the reader must not download
  const items = [{ name: 'modrinth.index.json', buffer: Buffer.from(index) }, { name: 'overrides/big.bin', buffer: require('node:crypto').randomBytes(3 * 1024 * 1024) }];
  for (let i = 0; i < 3000; i++) items.push({ name: `overrides/config/file-${i}.txt`, buffer: Buffer.from(`x${i}`) });
  await zip.writeZip(file, items);
  const { server, asked, url } = await serve(file);
  try {
    const r = await readRemoteZip(url, ['modrinth.index.json']);
    assert.equal(r.files['modrinth.index.json'].toString('utf8'), index);
    assert.equal(r.names.length, 3002);
    assert.ok(r.names.includes('overrides/big.bin'));
    // a few blocks, not a request per file, and not the big one
    assert.ok(asked.length < 12, `${asked.length} requests`);
  } finally {
    server.close();
  }
  const plain = await serve(file, { ranges: false });
  try {
    await assert.rejects(readRemoteZip(plain.url, ['modrinth.index.json']), (e) => e.code === 'NO_RANGES');
  } finally {
    plain.server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// CurseForge's first server says 404 to a request for part of a file, and
// sends any other to the server that has it
test('a server that only sends on whole requests: the parts are asked where the file is', async (t) => {
  const http = require('../src/main/util/http');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hh-rzip-'));
  const file = path.join(dir, 'pack.zip');
  await zip.writeZip(file, [{ name: 'manifest.json', buffer: Buffer.from('{"files":[]}') }, { name: 'overrides/big.bin', buffer: require('node:crypto').randomBytes(2 * 1024 * 1024) }]);
  const data = fs.readFileSync(file);
  const asked = [];
  let to = 'https://media.example/pack.zip';
  http.setFetch(async (url, { method, headers = {} }) => {
    const range = headers.Range || '';
    asked.push(`${method} ${new URL(url).host} ${range ? 'part' : 'whole'}`);
    if (new URL(url).host === 'edge.example') return range ? new Response(null, { status: 404 }) : new Response(null, { status: 302, headers: { location: to } });
    const m = /^bytes=(\d+)-(\d*)$/.exec(range);
    if (!m) return new Response(method === 'HEAD' ? null : data, { status: 200 });
    const end = Math.min(Number(m[2] || data.length), data.length - 1);
    return new Response(data.subarray(Number(m[1]), end + 1), { status: 206, headers: { 'content-range': `bytes ${m[1]}-${end}/${data.length}` } });
  });
  t.after(() => {
    http.setFetch(null);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const r = await readRemoteZip('https://edge.example/pack.zip', ['manifest.json']);
  assert.equal(r.files['manifest.json'].toString(), '{"files":[]}');
  assert.equal(asked.filter((a) => a.includes('edge.example')).length, 2, 'found out once, not for each part');
  // the rest of a paused download, too
  const rest = await http.request('https://edge.example/other.zip', { headers: { Range: 'bytes=100-' } });
  assert.equal(rest.status, 206);
  assert.deepEqual(Buffer.from(await rest.arrayBuffer()), data.subarray(100));
  // never on to an address that isn't https; and a file that isn't there isn't
  to = 'http://media.example/pack.zip';
  assert.equal((await http.request('https://edge.example/plain.zip', { headers: { Range: 'bytes=0-0' } })).status, 404);
});
