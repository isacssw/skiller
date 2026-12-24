// Credentials taken out of log text: every common shape, nothing that only looks like one, and never slowly.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { redact } from '../src/engine/redact.ts';

/** Made up, and put together here so that no scanner takes this file for a leak. */
const LONG = 'a1B2c3D4e5F6g7H8i9J0';
const PW = 'hunter2x';
const key = (prefix: string, rest = LONG): string => prefix + rest;

describe('credentials are taken out by shape', () => {
  const hidden: [string, string][] = [
    ['keys by their prefix', [key('sk-'), key('ghp_'), key('xoxb-'), key('hf_'), key('ya29.'), key('SG.', `${LONG}.${LONG}`), key('whsec_'), key('xapp-1-'), key('gsk_'), key('dop_v1_')].join(' ')],
    ['keys in capitals', `${key('AKIA', LONG.toUpperCase())} ${key('AGE-SECRET-KEY-1', LONG.toUpperCase())}`],
    ['a key right after an escaped line break', `"env\\n${key('ghp_')}"`],
    ['authorization headers', `-H "Authorization: Bearer ${PW}" -H 'authorization: token ${PW}' -H "Authorization: Basic ${Buffer.from(`me:${PW}`).toString('base64')}"`],
    ['Basic by itself', `sent Basic ${Buffer.from(`me:${PW}`).toString('base64')}`],
    ['a password in JSON', `{"password": "a\\"${PW}"} {\\"password\\": \\"${PW}\\", \\"api_key\\":\\"${LONG}\\"}`],
    ['a password in the environment', `DB_PASSWORD=${PW} DB_PASS=${PW} MYSQL_PWD='${PW}' API_TOKEN=${LONG}`],
    ['a password on a command line', `curl -s -u admin:${PW} https://x.test && curl --user "admin:${PW}" y && tool --password ${PW} --token ${LONG}`],
    ['a password in a link', `postgres://app:${PW}@db/x redis://:${PW}@cache:6379`],
    ['a webhook', `https://hooks.slack.com/services/T000/B000/${LONG}`],
    ['a connection string', `AccountName=files;AccountKey=${LONG}==;EndpointSuffix=x`],
    ['a value whose quote was cut off', `password="${PW}`],
    ['a private key, whole or with one end cut off', `${'-----BEGIN'} OPENSSH PRIVATE KEY-----\n${LONG}\n${LONG}`],
    ['a password a line of code compares with', `if (password === "${PW}") ok; [ "$password" != '${PW}' ]`],
    ['a password that starts like a word of code', `password: no-${PW} password: must${PW}`],
    ['a key with words in it', `${key('sk_live_', LONG)} ${key('sk-ant-api03-', LONG)} ${key('pk_', 'abcdefghijklmnopqrstuvwx')}`],
    ['the tail of a private key', `${LONG}${LONG}\n${LONG}\n${'-----END'} RSA PRIVATE KEY-----`],
  ];
  for (const [what, text] of hidden) {
    test(what, () => {
      const out = redact(`before ${text}`);
      assert.doesNotMatch(out, new RegExp(`${PW}|${LONG.slice(0, 12)}|abcdefghijkl|${Buffer.from(`me:${PW}`).toString('base64').slice(0, 10)}`, 'i'), out);
      assert.match(out, /^before /);
      assert.match(out, /\[redacted\]/);
    });
  }

  test('what only sounds like one stays', () => {
    for (const plain of [
      'Basic functionality works, and Bearer authentication is used.', 'maxTokens=200000', 'tokenCount = 1234567890', 'tokens: 48,120', 'PWD=/Users/you/src OLDPWD=/Users/you',
      'pass=12 fail=0', 'password: string;', 'bypass=enabled',
      'pk_user_organization_id', 'order by pk_invoice_line_item_2', 'sk-learn-pipeline-with-steps', 'sk_buff_head_init_class',
      'password: must be at least 8 characters', 'password: required', '{"password": "must be longer"}', 'password: is too short',
      'if (password == null) return', 'password === undefined', 'password == confirmPassword', 'password: string | null', 'git push -u origin feat/x:main', 'http://localhost:3000/@me',
      'The token count is 1200; ask the risk-assessment skill about https://example.com/a:b and task-1234567890123456789.',
    ]) assert.equal(redact(plain), plain);
  });

  test('a very long word costs milliseconds, not seconds', () => {
    for (const word of ['x', 'sk-a', 'token', 'password', 'secret_', 'eyJ-', 'SG.a', '//a:', 'curl ', 'Bearer ', 'password=\\"', 'QUJDQUJDQUJDQUJDQUJD\n', ' ']) {
      const text = word.repeat(Math.ceil(60_000 / word.length));
      const from = performance.now();
      redact(text);
      const ms = performance.now() - from;
      assert.ok(ms < 1000, `${JSON.stringify(word)} took ${Math.round(ms)} ms`);
    }
  });
});
