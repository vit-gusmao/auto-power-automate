import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { assertUploadAllowed, MAX_UPLOAD_BYTES } from '../../src/browser/upload-policy.js';

const allowDir = 'D:/Auto-Power-Automate/flow-artifacts/package-adapter/outputs';

test('accepts a native ZIP below the unchanged upload cap inside the configured output directory', () => {
  const file = join(allowDir, 'history-final.zip');
  assert.equal(assertUploadAllowed(file, 3159, true, allowDir), file);
});

test('rejects a ZIP outside the configured output directory', () => {
  assert.throws(() => assertUploadAllowed('D:/Auto-Power-Automate/elsewhere/history.zip', 3159, true, allowDir), { message: 'UPLOAD_PATH_BLOCKED' });
});

test('rejects oversized ZIPs without increasing the 5 MiB cap', () => {
  assert.equal(MAX_UPLOAD_BYTES, 5 * 1024 * 1024);
  assert.throws(() => assertUploadAllowed(join(allowDir, 'large.zip'), MAX_UPLOAD_BYTES + 1, true, allowDir), { message: 'UPLOAD_FILE_BLOCKED' });
});

test('continues allowing the existing safe fixture formats and rejects other extensions', () => {
  assert.doesNotThrow(() => assertUploadAllowed(join(allowDir, 'synthetic.txt'), 10, true, allowDir));
  assert.throws(() => assertUploadAllowed(join(allowDir, 'payload.exe'), 10, true, allowDir), { message: 'UPLOAD_FILE_BLOCKED' });
});

test('rejects directories even when their name has an allowed extension', () => {
  assert.throws(() => assertUploadAllowed(join(allowDir, 'folder.zip'), 0, false, allowDir), { message: 'UPLOAD_FILE_BLOCKED' });
});
