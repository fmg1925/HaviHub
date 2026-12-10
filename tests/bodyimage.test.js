const test = require('node:test');
const assert = require('node:assert');
const { firstBodyImage } = require('../src/main/platforms/unified.js');

test('first real picture of a description, skipping badges and icons', () => {
  const md = [
    '[![badge](https://img.shields.io/badge/x-y-green)](https://x)',
    '<img src="https://cdn.example.com/logo.svg">',
    '<img width="32" src="https://cdn.example.com/tiny.png">',
    '![shot](https://cdn.modrinth.com/data/abc/images/shot.png)',
    '![later](https://cdn.example.com/later.png)',
  ].join('\n');
  assert.strictEqual(firstBodyImage(md), 'https://cdn.modrinth.com/data/abc/images/shot.png');
});

test('html pictures and nothing to find', () => {
  assert.strictEqual(firstBodyImage('<p><img alt="a" src="https://i.imgur.com/AbC.jpg" /></p>'), 'https://i.imgur.com/AbC.jpg');
  assert.strictEqual(firstBodyImage('just words'), null);
  assert.strictEqual(firstBodyImage(''), null);
  assert.strictEqual(firstBodyImage(undefined), null);
  assert.strictEqual(firstBodyImage('![x](http://insecure.example.com/a.png)'), null);
});
