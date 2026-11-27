// Test-only preload: log serialized Playwright page callbacks containing
// marker variables. It never logs callback arguments, page data, or secrets.
import { chromium } from 'playwright';

function patchLocator(locator) {
  if (locator.__independentTracePatched) return locator;
  Object.defineProperty(locator, '__independentTracePatched', { value: true });
  const childLocator = locator.locator.bind(locator);
  locator.locator = (...args) => patchLocator(childLocator(...args));
  const evaluateAll = locator.evaluateAll.bind(locator);
  locator.evaluateAll = (pageFunction, arg) => {
    const serialized = String(pageFunction);
    if (/markerBase|markerPrefix|markerData/.test(serialized)) {
      process.stderr.write(`[independent-evaluateAll-callback]\n${serialized}\n[end-independent-evaluateAll-callback]\n`);
    }
    return evaluateAll(pageFunction, arg);
  };
  return locator;
}

function patchPage(page) {
  const pageLocator = page.locator.bind(page);
  page.locator = (...args) => patchLocator(pageLocator(...args));
}

const connect = chromium.connectOverCDP.bind(chromium);
chromium.connectOverCDP = async (...args) => {
  const browser = await connect(...args);
  for (const context of browser.contexts()) {
    for (const page of context.pages()) patchPage(page);
    context.on('page', patchPage);
  }
  return browser;
};
