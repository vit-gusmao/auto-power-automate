import test from 'node:test';
import assert from 'node:assert/strict';
import { withFontReadyWaitDisabled } from '../../src/browser/screenshot.js';

test('font wait flag is scoped to the screenshot capture and restored when it was unset', async () => {
  const original = process.env.PW_TEST_SCREENSHOT_NO_FONTS_READY;
  delete process.env.PW_TEST_SCREENSHOT_NO_FONTS_READY;
  try {
    const result = await withFontReadyWaitDisabled(async () => {
      assert.equal(process.env.PW_TEST_SCREENSHOT_NO_FONTS_READY, '1');
      return 'captured';
    });
    assert.equal(result, 'captured');
    assert.equal(process.env.PW_TEST_SCREENSHOT_NO_FONTS_READY, undefined);
  } finally {
    if (original === undefined) delete process.env.PW_TEST_SCREENSHOT_NO_FONTS_READY;
    else process.env.PW_TEST_SCREENSHOT_NO_FONTS_READY = original;
  }
});

test('font wait flag is restored after a failed capture', async () => {
  const original = process.env.PW_TEST_SCREENSHOT_NO_FONTS_READY;
  process.env.PW_TEST_SCREENSHOT_NO_FONTS_READY = 'original-test-value';
  try {
    await assert.rejects(
      withFontReadyWaitDisabled(async () => {
        assert.equal(process.env.PW_TEST_SCREENSHOT_NO_FONTS_READY, '1');
        throw new Error('fixture failure');
      }),
      /fixture failure/
    );
    assert.equal(process.env.PW_TEST_SCREENSHOT_NO_FONTS_READY, 'original-test-value');
  } finally {
    if (original === undefined) delete process.env.PW_TEST_SCREENSHOT_NO_FONTS_READY;
    else process.env.PW_TEST_SCREENSHOT_NO_FONTS_READY = original;
  }
});
