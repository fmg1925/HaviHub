// The address of a server added by hand (src/shared/serverAddress.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanServerAddress, isServerAddress } = require('../src/shared/serverAddress');

test('what is pasted around an address is taken off', () => {
  for (const [text, address] of [
    ['  play.example.net ', 'play.example.net'],
    ['https://181.43.12.200:25570/', '181.43.12.200:25570'],
    ['https://play.example.net/join?x=1#y', 'play.example.net'],
    ['ip: 1.2.3.4', '1.2.3.4'],
    ['IP:1.2.3.4:25570', '1.2.3.4:25570'],
    ['Dirección: casa.example.net', 'casa.example.net'],
    ['server:25570', 'server:25570'], // a computer called "server"
    ['play.example.net:', 'play.example.net'],
    ['[2001:db8::1]:25565', '[2001:db8::1]:25565'],
    ['2001:db8::1', '2001:db8::1'],
    ['2001:db8::', '2001:db8::'],
    ['', ''],
  ])
    assert.equal(cleanServerAddress(text), address);
});

test('an address the game cannot take is told apart', () => {
  for (const a of ['play.example.net', 'mi-pc', 'localhost:25565', '1.2.3.4:65535', 'ñandú.example.net', '[2001:db8::1]', '[2001:db8::1]:25565', '2001:db8::1', 'fe80::1%eth0', '::1']) assert.equal(isServerAddress(a), true, a);
  for (const a of ['', '1.2.3.4 x', 'play.example.net:99999', 'play.example.net:0', 'play.example.net:abc', '[2001:db8::1]:99999', '[2001:db8::1', 'a:b:c']) assert.equal(isServerAddress(a), false, a);
  assert.equal(isServerAddress(cleanServerAddress('https://181.43.12.200:25570/ x')), true);
});
