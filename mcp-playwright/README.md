# Local Playwright MCP for Power Automate

This workspace contains a locally authored MCP server and a persistent MCP client CLI. The server uses the official MCP TypeScript SDK over stdio and Playwright over loopback CDP to control a dedicated Chrome profile. It does not call Power Automate private APIs and does not connect to Microsoft until a browser is explicitly started and navigated.

## Runtime and dependencies

- Node.js 24.x (the verified implementation runtime was Node v24.15.0).
- Official `@modelcontextprotocol/sdk` 1.32.2, `playwright` 1.65.1, Zod 4.6.7, TypeScript 7.0.2 and tsx 4.23.15, all pinned in `package.json` and `package-lock.json`.
- Use an already installed Google Chrome. The local environment observed Chrome at `C:\Program Files\Google\Chrome\Application\chrome.exe`; set `CHROME_PATH` only if the installed executable is elsewhere. Playwright does not download a browser for these scripts.

## Install and verify

From this directory:

```powershell
npm ci
npm run build
npm test
npm run doctor
npm run help
```

`npm test` builds from a clean `dist/` and runs unit, real MCP stdio protocol, and local fixture tests. The fixture starts Chrome on a temporary loopback port and a disposable profile under the OS temp directory; it does not use CDP port 9222 or contact Microsoft. It ends only the Chrome process it started and removes only its generated fixture profile.

## Dedicated browser lifecycle

Start a separate Chrome process and its persistent profile:

```powershell
npm run browser:start
```

The command binds CDP to `127.0.0.1:9222`, stores the profile at `.runtime/chrome-profile`, and writes an owner record under `.runtime/`. If port 9222 already answers CDP, start refuses to attach. The process record is validated before stop:

```powershell
npm run browser:stop
```

Stop targets only the PID registered by this command after verifying its executable, port and exact profile arguments. It leaves the profile on disk. The MCP server itself only disconnects from Chrome when the client exits; it does not stop Chrome.

## Persistent MCP CLI

Build first, then launch one persistent client process:

```powershell
npm run client
```

The first stdout line is a small `ready` JSON object. Send one JSON object per line; the process starts one MCP server child and keeps its MCP session, tabs and refs alive until stdin closes. Examples:

```json
{"id":"tools","op":"list"}
{"id":"health","tool":"browser_doctor","arguments":{}}
{"id":"open","tool":"browser_navigate","arguments":{"url":"https://make.powerautomate.com/"}}
{"id":"inspect","tool":"browser_snapshot","arguments":{}}
```

The project also registers the stdio server for future Codex sessions in `D:/Auto-Power-Automate/.codex/config.toml`. The entry is named `power_automate_playwright`, runs the built `dist/src/index.js` with the verified Node executable, and sets only the nonsecret loopback `CDP_ENDPOINT`. It is enabled but optional at startup (`required = false`); tool calls are not marked parallel-safe. Codex loads project `.codex/config.toml` layers only when the project is trusted. Verify the effective registration from this workspace with `codex mcp get power_automate_playwright` or `codex mcp list`. A configured server does not add tools to an already-running Codex session; a new/refreshed session must load it. The current conversation's tool inventory is not proof that Codex loaded this project registration.

Use the persistent CLI below when a host cannot dynamically discover the project MCP server or when a direct stdio test is needed. JSON-RPC travels only between the CLI and its child process; protocol stdout contains JSON lines, while diagnostics go to stderr. Screenshot tool results are saved under `.runtime/artifacts/` and the CLI returns the path and MIME type instead of printing base64.

For an authorized Microsoft sign-in, start the dedicated Chrome first, then launch `npm run client -- --secret-stdin`. Its first stdin line is consumed as the password before the JSONL protocol starts; a terminal is placed in raw/no-echo mode for this line. The CLI forwards the value only to its server child as the fixed `POWER_AUTOMATE_LOGIN_PASSWORD` environment key, then clears its own references best-effort. Do not put the value in a command, environment setup command, JSONL browser-tool object or project file. Raw/no-echo prevents terminal echo; it does not guarantee that the host exec-session or `write_stdin` tool input is not retained in host call history. Host-level retention/confidentiality and physical memory erasure are not guaranteed by this project.

## Credentials

The only supported browser password operation is `browser_fill_secret` with the literal reference `microsoft_login_password`. The server resolves this reference only to `POWER_AUTOMATE_LOGIN_PASSWORD`; browser-tool arguments never accept the password value or an arbitrary environment-variable name. The `--secret-stdin` path passes that fixed variable to the server child alongside the MCP SDK's safe default process environment. The application avoids writing the secret to project files, process command lines, browser-tool arguments, screenshots, application output, issue reports or handoff notes; local redaction is tested. The host tool used to supply stdin may retain its input, so do not interpret this as a promise that the host never logs or stores the input.

## Tool contract and limits

The server exposes `browser_navigate`, `browser_snapshot`, `browser_click`, `browser_click_point`, `browser_type`, `browser_fill_form`, `browser_fill_secret`, `browser_file_upload`, `browser_select_option`, `browser_press_key`, `browser_wait_for`, `browser_tabs`, `browser_dialog`, `browser_take_screenshot`, `browser_evaluate`, `browser_run_code` and `browser_doctor`.

Navigation allows HTTPS and local loopback HTTP fixtures. Refs are tied to a tab and snapshot generation; after navigation or mutation, take another snapshot. Locators must resolve exactly once. Snapshot output omits current values; password fields appear only by accessible role/name so the fixed secret tool can target them. The closed DSL rejects arbitrary code, selectors, filesystem, process, network and raw CDP operations. Read-only evaluation is an allowlist. URL query/fragment data is redacted. Dialog text is redacted. Screenshot masks password and explicitly sensitive controls, but the rest of the visible page can still contain personal information; inspect before sharing.

Use `browser_click_point` only as the final fallback after the default snapshot, relevant scoped snapshots, frame inspection and an exact semantic DSL locator cannot expose or uniquely resolve a visible control. First call `browser_take_screenshot`; it returns the masked viewport image plus `screenshotId`, `tabId`, `generation`, `viewport:{width,height}`, capture time and sanitized URL. Inspect that exact image and identify the visible control. Then make one call such as `{"tool":"browser_click_point","arguments":{"x":418,"y":276,"screenshotId":"shot-12345678-1234-1234-1234-123456789012","reason":"dom-unavailable"}}`, replacing the example ID and coordinates with the screenshot's actual ID and the control's viewport-pixel location. The ID is one-use and expires after 120 seconds; active tab, snapshot generation, URL and viewport must still match. A new snapshot, mutation, tab selection, stale token, changed viewport or out-of-bounds coordinate rejects the click. The tool accepts no selector or JavaScript and never uses forced DOM clicking. After the click, inspect the page again. A screenshot is not proof that a save or export succeeded.

The screenshot capture uses a temporary `PW_TEST_SCREENSHOT_NO_FONTS_READY=1` process flag only around Playwright's screenshot call. In the pinned Playwright 1.65.1 source this bypasses waiting on `document.fonts.ready`, which can remain unresolved on web apps with stalled fonts; the screenshot timeout, CSS-pixel viewport, and password/sensitive-control masks remain active. This is an internal Playwright test hook, not a stable public API; verify its behavior and rerun the unresolved-font, mask-pixel and viewport-size fixture checks whenever Playwright changes.

The default snapshot filters hidden/zero-rectangle controls before applying its 350-control cap, prioritizes visible viewport controls (including active dialog/pane controls), and returns `rawCandidateCount`, `eligibleCount`, `returnedCount`, `limit`, and `truncated`. A `search` input is exposed as `searchbox`; `aria-labelledby` is resolved to its label text; contenteditable controls appear as `textbox` with an inherited label or `Editable field`. Typed values are never copied into names or snapshots. A named hidden file input remains eligible for authorized upload. If a control is absent or `truncated:true`, inspect its containing subtree with a fresh `scopeRef` rather than guessing. The reference is resolved against the current tab before advancing the snapshot generation. The scoped result enumerates up to 200 visible descendants and returns refs with `tag`, `depth`, `parentRef`/`parentTag`, and viewport `bounds:{x,y,width,height}`. It also returns `scopeSummary:{rawDescendantCount,returnedNodeCount,limit}`; `truncated:true` means the raw descendant cap or text-output cap was reached. For a large runtime results table/grid, use an observed ref for the grid's `body` region as `scopeRef` to inspect visible rows and headers; if the output truncates, narrow to a known row/subtree or scroll and take a new snapshot rather than assuming missing columns or actions. Roleless nodes are labeled `generic`; use the structural metadata to select the specific observed child. Input values are never read, including password values. A scoped snapshot also invalidates all prior refs, including its root, so take a new default snapshot after acting.

`browser_file_upload` is limited to files below `BROWSER_UPLOAD_ALLOW_DIR` and 5 MiB. Allowed extensions are `.txt`, `.png`, `.jpg`, `.pdf`, and `.zip`. This project's `.codex/config.toml` sets the directory to `D:/Auto-Power-Automate/flow-artifacts/package-adapter/outputs`; ZIP upload is only for approved local Power Automate packages after checking their receipt, hashes and proof sidecar. It remains unsuitable for private mail attachments. The `power_automate_playwright` MCP server receives this variable from project config; never widen it to the full workspace. Other server settings are limited to `CDP_ENDPOINT` (loopback only) and the fixed password environment variable; the separate start command uses `CHROME_PATH`.

`browser_type` can target an observed editable element directly or a known wrapper such as `div[role=textbox]`; for a wrapper it fills only a single visible, enabled, non-readonly editable descendant. It fails closed if there are no candidates, multiple candidates, or any password descendant. Its result identifies `resolved:"self"|"descendant"` and the resolved tag, never the entered value. If an ordinary visible control lacks a fresh ref, the closed DSL may target an exact role/name or exact text that was just confirmed from the snapshot or screenshot; the DSL enforces a unique match. For example, with a recently observed button:

```json
{"tool":"browser_run_code","arguments":{"steps":[{"op":"getByRole","role":"button","name":"Sign in"},{"op":"click"}]}}
```

Password entry is different: always use `browser_fill_secret` with a fresh observed password-field ref and the fixed secretRef. Never use the DSL to fill a password or put the secret into its `fillText` step.

## Current evidence boundary

The local unit, stdio protocol and synthetic browser fixture tests are not a Microsoft login, Power Automate flow-creation, or OneDrive test. They do not prove tenant permissions, institutional identity federation, cloud connector behavior, flow correctness, or successful attachment processing. Those claims require their separately authorized runtime stage and live evidence.
