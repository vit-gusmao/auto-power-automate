import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { BrowserController } from './browser/controller.js';
import { schemas, TOOL_NAMES, safeError, secretFromRef } from './security.js';

const DESCRIPTIONS: Record<(typeof TOOL_NAMES)[number], string> = {
  browser_navigate:'Open an approved HTTPS page or loopback fixture URL.', browser_snapshot:'Return a bounded accessible snapshot with fresh refs; optionally inspect visible descendants of one fresh scopeRef; no input values.',
  browser_click:'Click exactly one fresh observed ref.', browser_click_point:'Click a viewport point only when a fresh screenshot proves the visible target has no usable DOM control.', browser_type:'Fill non-secret text in one observed non-password field.', browser_fill_form:'Fill a bounded set of observed non-secret fields.',
  browser_fill_secret:'Fill a password field using the one fixed secretRef; value is never returned.', browser_file_upload:'Upload an allowlisted authorized local file to an observed file input.',
  browser_select_option:'Select an observed option by visible label.', browser_press_key:'Press a small allowlisted key set.', browser_wait_for:'Wait finitely for observed text, URL, or ref.',
  browser_tabs:'List, create, select, or close a tab.', browser_dialog:'Accept or dismiss an observed JavaScript dialog.', browser_take_screenshot:'Return a viewport screenshot with secret inputs masked and a short-lived screenshot ID.',
  browser_evaluate:'Perform only the declared read-only DOM observation.', browser_run_code:'Execute a closed JSON operation DSL; never JavaScript.', browser_doctor:'Show bounded runtime and browser connection status.'
};

export function createServer() {
  const browser = new BrowserController();
  const server = new McpServer({ name:'local-playwright-browser', version:'1.0.0' }, { maxToolInputElements: 100 });
  const handlers: Record<(typeof TOOL_NAMES)[number], (a:any)=>Promise<any>> = {
    browser_navigate:a=>browser.navigate(a.url), browser_snapshot:a=>browser.snapshot(a.tabId,a.scopeRef), browser_click:a=>browser.click(a.target,a.tabId), browser_click_point:a=>browser.clickPoint(a.x,a.y,a.screenshotId,a.reason),
    browser_type:a=>browser.type(a.target,a.text,a.pressEnter,a.tabId), browser_fill_form:a=>browser.fillForm(a.fields,a.tabId),
    browser_fill_secret:a=>browser.fillSecret(a.target,secretFromRef(a.secretRef),a.tabId), browser_file_upload:a=>browser.upload(a.target,a.path,a.tabId),
    browser_select_option:a=>browser.select(a.target,a.label,a.tabId), browser_press_key:a=>browser.press(a.key,a.target,a.tabId), browser_wait_for:a=>browser.waitFor(a),
    browser_tabs:a=>browser.tabs(a.action,a.tabId), browser_dialog:a=>browser.dialog(a.action), browser_take_screenshot:a=>browser.screenshot(a.tabId),
    browser_evaluate:a=>browser.evaluate(a), browser_run_code:a=>browser.runCode(a.steps,a.tabId), browser_doctor:()=>browser.doctor()
  };
  for (const name of TOOL_NAMES) {
    (server as any).registerTool(name, { description:DESCRIPTIONS[name], inputSchema:schemas[name] }, async (args:any): Promise<any> => {
      try {
        const result = await handlers[name](args);
        if (name === 'browser_take_screenshot') {
          const {imageBase64,...metadata}=result as any;
          return { content:[{type:'image',mimeType:'image/png',data:imageBase64},{type:'text',text:JSON.stringify(metadata)}] };
        }
        return { content:[{type:'text',text:JSON.stringify(result)}] };
      } catch (error) {
        const msg = name === 'browser_fill_secret' ? 'SECRET_FILL_FAILED' : safeError(error);
        return { isError:true,content:[{type:'text',text:msg}] };
      }
    });
  }
  return { server, browser };
}
