import { z } from 'zod';

export const TOOL_NAMES = [
  'browser_navigate','browser_snapshot','browser_click','browser_click_point','browser_type','browser_fill_form',
  'browser_fill_secret','browser_file_upload','browser_select_option','browser_press_key',
  'browser_wait_for','browser_tabs','browser_dialog','browser_take_screenshot',
  'browser_evaluate','browser_run_code','browser_doctor'
] as const;
export const MAX_TEXT = 4000;
export const MAX_TIMEOUT = 15000;
export const refSchema = z.string().regex(/^r\d+-\d+$/).max(32);
const bounded = z.string().min(1).max(500);

export const schemas = {
  browser_navigate: z.object({ url: z.string().url().max(2048) }).strict(),
  browser_snapshot: z.object({ tabId: z.string().max(80).optional(), scopeRef: refSchema.optional() }).strict(),
  browser_click: z.object({ target: refSchema, tabId: z.string().max(80).optional() }).strict(),
  browser_click_point: z.object({ x:z.number().finite().nonnegative(), y:z.number().finite().nonnegative(), screenshotId:z.string().regex(/^shot-[0-9a-f-]{36}$/i).max(45), reason:z.literal('dom-unavailable') }).strict(),
  browser_type: z.object({ target: refSchema, text: z.string().max(1000), pressEnter: z.boolean().optional(), tabId: z.string().max(80).optional() }).strict(),
  browser_fill_form: z.object({ fields: z.array(z.object({ target: refSchema, value: z.string().max(1000) }).strict()).max(12), tabId: z.string().max(80).optional() }).strict(),
  browser_fill_secret: z.object({ target: refSchema, secretRef: z.literal('microsoft_login_password'), tabId: z.string().max(80).optional() }).strict(),
  browser_file_upload: z.object({ target: refSchema, path: z.string().max(1024), tabId: z.string().max(80).optional() }).strict(),
  browser_select_option: z.object({ target: refSchema, label: bounded, tabId: z.string().max(80).optional() }).strict(),
  browser_press_key: z.object({ target: refSchema.optional(), key: z.enum(['Enter','Tab','Escape','ArrowDown','ArrowUp','Space','Backspace']), tabId: z.string().max(80).optional() }).strict(),
  browser_wait_for: z.object({ text: bounded.optional(), url: z.string().max(2048).optional(), target: refSchema.optional(), timeoutMs: z.number().int().min(100).max(MAX_TIMEOUT).default(5000), tabId: z.string().max(80).optional() }).strict().refine(x => !!(x.text || x.url || x.target)),
  browser_tabs: z.object({ action: z.enum(['list','new','select','close']), tabId: z.string().max(80).optional() }).strict().refine(x => x.action === 'list' || x.action === 'new' || !!x.tabId),
  browser_dialog: z.object({ action: z.enum(['accept','dismiss']) }).strict(),
  browser_take_screenshot: z.object({ tabId: z.string().max(80).optional() }).strict(),
  browser_evaluate: z.discriminatedUnion('operation', [
    z.object({ operation: z.literal('document_title'), tabId: z.string().max(80).optional() }).strict(),
    z.object({ operation: z.literal('page_url'), tabId: z.string().max(80).optional() }).strict(),
    z.object({ operation: z.literal('visible_text'), target: refSchema, maxChars: z.number().int().min(1).max(MAX_TEXT).default(1000), tabId: z.string().max(80).optional() }).strict(),
    z.object({ operation: z.literal('attribute'), target: refSchema, attribute: z.enum(['aria-label','title','placeholder','role']), tabId: z.string().max(80).optional() }).strict()
  ]),
  browser_run_code: z.object({ steps: z.array(z.discriminatedUnion('op', [
    z.object({ op: z.literal('getByRole'), role: bounded, name: bounded }),
    z.object({ op: z.literal('getByLabel'), name: bounded }),
    z.object({ op: z.literal('getByText'), text: bounded }),
    z.object({ op: z.literal('getByTestId'), id: bounded }),
    z.object({ op: z.literal('frameLocator'), frameRef: refSchema }),
    z.object({ op: z.literal('click') }),
    z.object({ op: z.literal('fillText'), text: z.string().max(1000) }),
    z.object({ op: z.literal('selectOption'), label: bounded }),
    z.object({ op: z.literal('pressKey'), key: z.enum(['Enter','Tab','Escape','ArrowDown','ArrowUp','Space','Backspace']) }),
    z.object({ op: z.literal('waitFor'), timeoutMs: z.number().int().min(100).max(5000) }),
    z.object({ op: z.literal('snapshot') }),
    z.object({ op: z.literal('screenshot') })
  ])).min(2).max(8), tabId: z.string().max(80).optional() }).strict(),
  browser_doctor: z.object({}).strict()
};

export function validateNavigateUrl(value: string): string {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error('INVALID_URL'); }
  if (url.username || url.password || url.protocol === 'javascript:' || url.protocol === 'file:') throw new Error('BLOCKED_URL');
  if (url.protocol === 'https:') return url.toString();
  if (url.protocol === 'http:' && ['127.0.0.1','localhost','[::1]'].includes(url.hostname)) return url.toString();
  throw new Error('BLOCKED_URL');
}
export function sanitizeUrl(value: string): string {
  try {
    const u = new URL(value);
    if (u.search) u.search = '?[REDACTED]';
    u.hash = '';
    u.username = ''; u.password = '';
    return u.toString();
  } catch { return '[URL_REDACTED]'; }
}
export function secretFromRef(ref: string, env: NodeJS.ProcessEnv = process.env): string {
  if (ref !== 'microsoft_login_password') throw new Error('INVALID_SECRET_REF');
  const value = env.POWER_AUTOMATE_LOGIN_PASSWORD;
  if (!value) throw new Error('SECRET_UNAVAILABLE');
  return value;
}
export function safeError(error: unknown, secret?: string): string {
  let message = error instanceof Error ? error.message : 'OPERATION_FAILED';
  if (secret) message = message.split(secret).join('[REDACTED]');
  message = message.replace(/https?:\/\/[^\s"']+/gi, '[URL_REDACTED]');
  message = message.replace(/(password|passwd|token|authorization|secret)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]');
  return message.slice(0, 240) || 'OPERATION_FAILED';
}
