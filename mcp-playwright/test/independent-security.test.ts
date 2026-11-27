import test from 'node:test';
import assert from 'node:assert/strict';
import { RefRegistry } from '../src/browser/refs.js';
import { safeError, secretFromRef } from '../src/security.js';

test('snapshot references cannot cross tabs with colliding generation counters', () => {
  const refs = new RefRegistry();
  refs.beginSnapshot('tab-a');
  const ref = refs.add('tab-a', { kind: 'role', role: 'button', name: 'Continue' });
  refs.beginSnapshot('tab-b');
  assert.throws(() => refs.get('tab-b', ref), /STALE_REF/);
  assert.equal(refs.get('tab-a', ref).name, 'Continue');
});

test('secret references resolve only one fixed env key', () => {
  const isolatedEnv = {
    POWER_AUTOMATE_LOGIN_PASSWORD: 'INDEPENDENT_SECRET_SENTINEL',
    UNRELATED_SECRET: 'MUST_NOT_BE_READ'
  };
  assert.equal(secretFromRef('microsoft_login_password', isolatedEnv), 'INDEPENDENT_SECRET_SENTINEL');
  assert.throws(() => secretFromRef('UNRELATED_SECRET', isolatedEnv), /INVALID_SECRET_REF/);
  assert.throws(() => secretFromRef('microsoft_login_password', { UNRELATED_SECRET: 'MUST_NOT_BE_READ' }), /SECRET_UNAVAILABLE/);
});

test('safeError redacts credential-shaped key/value strings without the secret parameter', () => {
  const message = safeError(new Error('auth failure password=INDEPENDENT_SECRET_SENTINEL'));
  assert.doesNotMatch(message, /INDEPENDENT_SECRET_SENTINEL/);
  assert.match(message, /\[REDACTED\]/);
});
