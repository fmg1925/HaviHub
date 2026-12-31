// What a mod may save out of its profile, or be given from outside it: kinds
// that no program runs. (build/helper/havihub-sandbox.c has the same list,
// SAFE_KINDS: tests/exports.test.js checks that they are one.)
const VIDEO = ['mp4', 'mkv', 'webm', 'mov', 'avi'];
const PICTURE = ['gif', 'png', 'apng', 'webp', 'jpg', 'jpeg', 'exr'];
const SOUND = ['ogg', 'opus', 'mp3', 'wav', 'flac', 'aac'];
const DATA = ['schem', 'schematic', 'litematic', 'bp', 'nbt', 'obj', 'mtl', 'stl', 'glb', 'gltf', 'csv', 'txt', 'json', 'mcpr', 'zip'];
const KINDS = [...VIDEO, ...PICTURE, ...SOUND, ...DATA];
const named = (list) => new RegExp(`\\.(${list.join('|')})$`, 'i');

module.exports = { VIDEO, PICTURE, SOUND, DATA, KINDS, MEDIA: named([...VIDEO, ...PICTURE, ...SOUND]), FILES: named(KINDS) };
