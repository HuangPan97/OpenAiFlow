import test from 'node:test';
import assert from 'node:assert/strict';
import {decrypt, encrypt} from '../dist-electron/security/crypto.js';

const KEY = 'a'.repeat(64);
const VECTOR = 'v1.AQIDBAUGBwgJCgsM.bcKsnIYNPnyD9q4+uSR1zg==.0VNRP13OIowrWGyFrtYGv1xgs9aOAm0=';

test('Node 与 Python 通用向量解密', () => {
  assert.equal(decrypt(VECTOR, KEY), 'sk-test1234567890abcdef');
});

test('加解密往返：中文 / 特殊字符 / 空字符串', () => {
  for (const value of ['sk-1234567890abcd', '密码@123!中文', '', 'a'.repeat(10000)]) {
    const payload = encrypt(value, KEY);
    assert.match(payload, /^v1\.[A-Za-z0-9+/=]+\.[A-Za-z0-9+/=]+\.[A-Za-z0-9+/=]*$/);
    assert.equal(decrypt(payload, KEY), value);
  }
});

test('每次加密 IV 不同，且篡改密文会被 GCM 拒绝', () => {
  const a = encrypt('secret', KEY);
  const b = encrypt('secret', KEY);
  assert.notEqual(a, b);
  const tampered = a.slice(0, -2) + (a.endsWith('A=') ? 'B=' : 'A=');
  assert.throws(() => decrypt(tampered, KEY));
});
