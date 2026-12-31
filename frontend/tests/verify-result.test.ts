import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyBackendError, isBatchNotFoundError, isExpired, isUnitInBatch, parseUnitCode } from '../lib/verify-result';

test('the backend only rejects a code by naming what is wrong with the unit', () => {
  for (const code of ['UNIT_OUT_OF_RANGE', 'HASH_MISMATCH', 'ENROLLMENT_INCOMPLETE', 'INVALID_CODE']) {
    assert.equal(classifyBackendError({ status: 404, code }), 'invalid');
  }
  assert.equal(classifyBackendError({ status: 404, code: 'BATCH_UNKNOWN' }), 'batch_unknown');
  for (const status of [undefined, 404, 500, 503]) assert.equal(classifyBackendError({ status }), 'unreachable');
  assert.equal(classifyBackendError({ status: 429 }), 'rate_limited');
});

test('the contract answer is found however the wallet nests it', () => {
  const data = `0x01bccb93${'0'.repeat(64)}`;
  assert.equal(isBatchNotFoundError({ code: -32603, data: { data: { result: data } } }), true);
  assert.equal(isBatchNotFoundError(new Error('wrapped', { cause: { data } })), true);
  assert.equal(isBatchNotFoundError({ code: -32000, message: 'execution reverted', data: '0x' }), false);
  assert.equal(isBatchNotFoundError(new Error('Blockchain RPC call timed out')), false);
});

test('the unit has to be inside the quantity on the blockchain', () => {
  assert.equal(isUnitInBatch(0, 10), true);
  assert.equal(isUnitInBatch(9, 10), true);
  assert.equal(isUnitInBatch(10, 10), false);
});

test('codes with and without the hash part are read', () => {
  const batchSalt = 'ab'.repeat(32);
  assert.deepEqual(parseUnitCode(`${batchSalt}:4:hash`), { batchSalt, unitIndex: 4, unitHash: 'hash' });
  assert.deepEqual(parseUnitCode(`${batchSalt}:4`), { batchSalt, unitIndex: 4, unitHash: undefined });
  for (const bad of [`${batchSalt}:-1`, `${batchSalt}:1x`, 'hello:1', ':1']) assert.equal(parseUnitCode(bad), null);
});

test('a medicine is usable through its expiry date', () => {
  const expiry = Date.UTC(2026, 2, 10);
  assert.equal(isExpired(expiry, expiry + 23 * 3600_000), false);
  assert.equal(isExpired(expiry, expiry + 24 * 3600_000), true);
  assert.equal(isExpired(undefined), false);
});
