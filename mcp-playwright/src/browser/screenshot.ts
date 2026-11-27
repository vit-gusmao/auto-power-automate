const FONT_READY_FLAG = 'PW_TEST_SCREENSHOT_NO_FONTS_READY';

export async function withFontReadyWaitDisabled<T>(capture: () => Promise<T>): Promise<T> {
  // Verified in pinned Playwright 1.65.1; this internal hook must be rechecked on upgrades.
  const previousValue = process.env[FONT_READY_FLAG];
  process.env[FONT_READY_FLAG] = '1';
  try {
    return await capture();
  } finally {
    if (previousValue === undefined) delete process.env[FONT_READY_FLAG];
    else process.env[FONT_READY_FLAG] = previousValue;
  }
}
