import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';

// Observed in the verified native Power Automate export. Keep these schema
// declarations (with empty defaults only); runtime connector values belong to
// the imported flow's connection setup and must not be copied into the WDL.
const NATIVE_WORKFLOW_PARAMETERS = Object.freeze({
  '$authentication': { defaultValue: {}, type: 'SecureObject' },
  '$connections': { defaultValue: {}, type: 'Object' }
});

export const REQUIRED_ACTION_ROLES = Object.freeze([
  'graphListMessagesHistory', 'graphListMessagesWindowReceived', 'graphListMessagesWindowSent', 'graphListMessagesSweep',
  'graphListAttachments', 'graphGetFileAttachment', 'graphGetItemAttachment',
  'oneDriveCreateFile', 'oneDriveGetContent', 'oneDriveGetMetadata', 'oneDriveUpdateFile',
  'oneDriveCreateControlFile', 'oneDriveUpdateControlFile'
]);

export const REQUIRED_STEPS = Object.freeze({
  History_T0_Create_State: 'oneDriveCreateControlFile', History_T0_Readback_State: 'oneDriveGetContent',
  Registry_Read_Index_Pointer: 'oneDriveGetContent', Registry_Read_Index: 'oneDriveGetContent', Registry_Read_Page: 'oneDriveGetContent',
  History_List_Messages: 'graphListMessagesHistory', History_List_Attachments: 'graphListAttachments',
  History_Get_File_Attachment: 'graphGetFileAttachment', History_Get_Item_Attachment: 'graphGetItemAttachment',
  History_Create_File: 'oneDriveCreateFile', History_Readback_Target: 'oneDriveGetContent',
  History_Publish_Complete: 'oneDriveUpdateControlFile', History_Pending_Readback: 'oneDriveUpdateControlFile',
  Continuous_Read_State_Index: 'oneDriveGetContent', Graph_Window_Received: 'graphListMessagesWindowReceived',
  Graph_Window_Sent: 'graphListMessagesWindowSent', Graph_Sweep_Page: 'graphListMessagesSweep',
  Window_Readback_Checkpoint: 'oneDriveUpdateControlFile', Sweep_Readback_State: 'oneDriveUpdateControlFile'
});

export const BINDING_PURPOSES = Object.freeze({
  graphListMessagesHistory: ['requestUri', 'requestHeaders'],
  graphListMessagesWindowReceived: ['requestUri', 'requestHeaders'],
  graphListMessagesWindowSent: ['requestUri', 'requestHeaders'],
  graphListMessagesSweep: ['requestUri', 'requestHeaders'],
  graphListAttachments: ['requestUri', 'requestHeaders'],
  graphGetFileAttachment: ['requestUri', 'requestHeaders'],
  graphGetItemAttachment: ['requestUri', 'requestHeaders'],
  oneDriveCreateFile: ['folderPath', 'fileName', 'fileContent'],
  oneDriveGetContent: ['path'],
  oneDriveGetMetadata: ['path'],
  oneDriveUpdateFile: ['fileId', 'fileContent'],
  oneDriveCreateControlFile: ['folderPath', 'fileName', 'fileContent'],
  oneDriveUpdateControlFile: ['fileId', 'fileContent']
});

const DOCUMENTED_SELECTOR_POINTERS = Object.freeze({
  messageCollection: '/body/value',
  nextLink: '/body/@odata.nextLink',
  attachmentCollection: '/body/value',
  attachmentType: '/body/value/*/@odata.type',
  immutableMessageId: '/body/value/*/id',
  immutableAttachmentId: '/body/value/*/id',
  attachmentName: '/body/value/*/name',
  contentType: '/body/value/*/contentType',
  sizeBytes: '/body/value/*/size',
  isInline: '/body/value/*/isInline',
  contentId: '/body/value/*/contentId',
  metadataFileId: '/body/Id'
});

export const FLOW_REQUIREMENTS = Object.freeze({
  history: [
    'Capture and persist T0 with readback before the first Graph request; successful cutover checkpoint remains T0.',
    'Enumerate the full primary mailbox from /me/messages without date, folder, draft, or hasAttachments filtering; follow opaque message nextLink values.',
    'Enumerate every message attachment collection and its opaque nextLink pages, including inline-only messages.',
    'Route fileAttachment, itemAttachment, and referenceAttachment explicitly; unresolved classes block completion.',
    'Validate index_current -> immutable index -> every declared page; each page has at most 100 entries; reconcile expectedPageCount+1 and all orphan versions before writes.',
    'Compare exact case-sensitive mailbox + immutable message ID + immutable attachment ID; preserve originalName separately from safe targetName.',
    'Commit Pending with readback before file creation; reuse the same target on retry; never overwrite or delete source mail.',
    'Complete only after target content readback and equal-length, canonical base64, case-sensitive byte comparison.',
    'Keep pagination/counters/errors/audit within finite iteration/action limits; stop visibly without silent truncation.',
    'Publish HistoryComplete only when all pages are exhausted and error, Pending, unresolved, and registry-blocked counts are zero.'
  ],
  continuous: [
    'Read and validate persisted state; return WAITING_FOR_HISTORY until HistoryComplete and DataCorteUtc are present.',
    'Capture [CheckpointUtc-24h, upper) once; persist/readback fixed bounds before requests; do not shift bounds while any phase or nextLink is pending.',
    'Process RECEIVED then SENT pages and each page attachments serially; persist exact opaque nextLink only after page work is complete.',
    'Advance the checkpoint to the captured upper bound only after phase DONE, empty cursor, zero errors/Pending/unresolved, and state readback.',
    'Run the full-mailbox reconciliation sweep with a cursor independent from window state; resume the saved cursor and never start a duplicate sweep.',
    'Use finite batches and serialized writes; concurrency 1 is intra-flow only and does not create a cross-flow lock.',
    'Do not write, move, mark read, or delete Outlook messages; do not claim OneDrive transactionality or exactly-once behavior.'
  ]
});

const WINDOW_PAGE_FAILURE = "or(not(empty(variables('FatalCode'))),greater(variables('WindowRunErrorCount'),0),greater(variables('PendingCount'),0),greater(variables('UnresolvedCount'),0),equals(variables('RegistryBlocked'),true))";
export const WINDOW_TRANSITION_EXPRESSIONS = Object.freeze({
  cursor: `@if(${WINDOW_PAGE_FAILURE},variables('WindowNextLink'),if(empty(variables('WorkNextLink')),if(equals(variables('WindowPhase'),'RECEIVED'),concat('https://graph.microsoft.com/v1.0/me/messages?$select=id,receivedDateTime,sentDateTime,parentFolderId,isDraft,hasAttachments&$filter=sentDateTime%20ge%20',uriComponent(variables('WindowStartUtc')),'%20and%20sentDateTime%20lt%20',uriComponent(variables('WindowEndUtc')),'&$top=100'),''),variables('WorkNextLink')))`,
  phase: `@if(${WINDOW_PAGE_FAILURE},variables('WindowPhase'),if(empty(variables('WorkNextLink')),if(equals(variables('WindowPhase'),'RECEIVED'),'SENT','DONE'),variables('WindowPhase')))`,
  status: `@if(${WINDOW_PAGE_FAILURE},variables('WindowStatus'),if(and(empty(variables('WorkNextLink')),equals(variables('WindowPhase'),'DONE')),'COMPLETE',variables('WindowStatus')))`,
  checkpoint: `@if(and(empty(variables('FatalCode')),equals(variables('WindowRunErrorCount'),0),equals(variables('PendingCount'),0),equals(variables('UnresolvedCount'),0),equals(variables('RegistryBlocked'),false),empty(variables('WorkNextLink')),equals(variables('WindowPhase'),'DONE')),variables('WindowEndUtc'),variables('CheckpointUtc'))`
});

export function transitionWindowState(state, page) {
  const failed = Boolean(state.fatalCode) || state.errorCount > 0 || state.pendingCount > 0 || state.unresolvedCount > 0 || state.registryBlocked;
  if (failed) return { phase: state.phase, cursor: state.cursor, status: state.status, checkpoint: state.checkpoint };
  if (page.nextLink) return { phase: state.phase, cursor: page.nextLink, status: state.status, checkpoint: state.checkpoint };
  if (state.phase === 'RECEIVED') return { phase: 'SENT', cursor: page.sentUri, status: state.status, checkpoint: state.checkpoint };
  if (state.phase === 'SENT') return { phase: 'DONE', cursor: '', status: 'COMPLETE', checkpoint: state.windowEnd };
  return { phase: state.phase, cursor: '', status: state.status, checkpoint: state.checkpoint };
}

export const CONTINUOUS_HISTORY_GATE = "@and(equals(variables('HistoryStarted'),true),equals(variables('HistoryComplete'),true),not(empty(variables('DataCorteUtc'))),empty(variables('HistoryNextLink')),equals(variables('WindowRunErrorCount'),0),equals(variables('PendingCount'),0),equals(variables('UnresolvedCount'),0),equals(variables('ExceptionCount'),0))";

export function isContinuousReady(state) {
  return state.historyStarted === true && state.historyComplete === true && typeof state.dataCorteUtc === 'string' && state.dataCorteUtc.length > 0
    && state.historyNextLink === '' && state.windowRunErrorCount === 0 && state.pendingCount === 0 && state.unresolvedCount === 0 && state.exceptionCount === 0;
}

export const REGISTRY_POINTER_SCHEMA = Object.freeze({
  type: 'object', required: ['schemaVersion', 'generation', 'indexFile'],
  properties: { schemaVersion: { type: 'integer' }, generation: { type: 'integer' }, indexFile: { type: 'string' } }
});
export const REGISTRY_INDEX_SCHEMA = Object.freeze({
  type: 'object', required: ['schemaVersion', 'generation', 'expectedPageCount', 'totalEntryCount', 'pages', 'updatedUtc'],
  properties: {
    schemaVersion: { type: 'integer' }, generation: { type: 'integer' }, expectedPageCount: { type: 'integer' },
    totalEntryCount: { type: 'integer' }, pages: { type: 'array', items: { type: 'object', required: ['pageNumber', 'version', 'generation', 'entryCount', 'fileName'] } },
    updatedUtc: { type: 'string' }
  }
});
export const REGISTRY_PAGE_SCHEMA = Object.freeze({
  type: 'object', required: ['schemaVersion', 'pageNumber', 'version', 'generation', 'entryCount', 'entries', 'updatedUtc'],
  properties: {
    schemaVersion: { type: 'integer' }, pageNumber: { type: 'integer' }, version: { type: 'integer' }, generation: { type: 'integer' },
    entryCount: { type: 'integer' }, entries: {
      type: 'array', maxItems: 100,
      items: {
        type: 'object', required: ['mailbox', 'messageIdImmutable', 'attachmentIdImmutable', 'pageNumber', 'state', 'targetName', 'originalName', 'contentType', 'sizeBytes', 'isInline', 'contentId', 'byteVerification', 'updatedUtc', 'result'],
        properties: {
          mailbox: { type: 'string' }, messageIdImmutable: { type: 'string' }, attachmentIdImmutable: { type: 'string' },
          pageNumber: { type: 'integer' }, state: { type: 'string', enum: ['Pending', 'Complete'] }, targetName: { type: 'string' },
          originalName: { type: 'string' }, contentType: { type: 'string' }, sizeBytes: { type: 'integer' }, isInline: { type: 'boolean' },
          contentId: { type: 'string' }, byteVerification: { type: 'string' }, updatedUtc: { type: 'string' }, result: { type: 'string' }
        }
      }
    }, updatedUtc: { type: 'string' }
  }
});
export const CONTINUOUS_STATE_POINTER_SCHEMA = Object.freeze({
  type: 'object', required: ['schemaVersion', 'generation', 'stateFile'],
  properties: { schemaVersion: { type: 'integer' }, generation: { type: 'integer' }, stateFile: { type: 'string' } }
});
export const CONTINUOUS_STATE_SCHEMA = Object.freeze({
  type: 'object', required: ['schemaVersion', 'generation', 'HistoryStarted', 'HistoryComplete', 'DataCorteUtc', 'HistoryNextLink', 'CheckpointUtc', 'WindowStartUtc', 'WindowEndUtc', 'WindowPhase', 'WindowNextLink', 'WindowStatus', 'WindowRunErrorCount', 'SweepNextLink', 'SweepStatus', 'LastSweepCompleteUtc', 'PendingCount', 'UnresolvedCount', 'SavedCount', 'SkippedCount', 'ExceptionCount', 'BytesCopied'],
  properties: {
    schemaVersion: { type: 'integer' }, generation: { type: 'integer' }, HistoryStarted: { type: 'boolean' }, HistoryComplete: { type: 'boolean' }, DataCorteUtc: { type: 'string' }, HistoryNextLink: { type: 'string' }, CheckpointUtc: { type: 'string' },
    WindowStartUtc: { type: 'string' }, WindowEndUtc: { type: 'string' }, WindowPhase: { type: 'string', enum: ['RECEIVED', 'SENT', 'DONE'] }, WindowNextLink: { type: 'string' },
    WindowStatus: { type: 'string', enum: ['IDLE', 'RUNNING', 'FAILED', 'COMPLETE'] }, WindowRunErrorCount: { type: 'integer' }, SweepNextLink: { type: 'string' },
    SweepStatus: { type: 'string', enum: ['IDLE', 'RUNNING', 'FAILED', 'COMPLETE'] }, LastSweepCompleteUtc: { type: 'string' }, PendingCount: { type: 'integer' },
    UnresolvedCount: { type: 'integer' }, SavedCount: { type: 'integer' }, SkippedCount: { type: 'integer' }, ExceptionCount: { type: 'integer' }, BytesCopied: { type: 'integer' }
  }
});

const EXPECTED_CONNECTOR = role => role.startsWith('graph') ? 'outlook' : 'oneDrive';
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const clone = value => structuredClone(value);
let activeArrayVariables = new Set();
let activeScalarVariables = new Set();
const DIRECT_ITEM_SELECTORS = Object.freeze({
  MessageId: ['immutableMessageId', 'message'], AttachmentId: ['immutableAttachmentId', 'attachment'],
  AttachmentType: ['attachmentType', 'attachment'], OriginalName: ['attachmentName', 'attachment'],
  ContentType: ['contentType', 'attachment'], SizeBytes: ['sizeBytes', 'attachment'],
  IsInline: ['isInline', 'attachment'], ContentId: ['contentId', 'attachment']
});

function pointerParts(pointer) {
  if (typeof pointer !== 'string' || !pointer.startsWith('/')) throw new Error(`Invalid JSON Pointer: ${pointer}`);
  return pointer.slice(1).split('/').map(part => part.replaceAll('~1', '/').replaceAll('~0', '~'));
}
function getPointer(root, pointer) {
  return pointerParts(pointer).reduce((value, key) => value == null ? undefined : value[key], root);
}
export function nativeDefinitionFromExport(exportDocument) {
  const definition = exportDocument?.properties?.definition ?? exportDocument?.definition ?? exportDocument;
  if (!isObject(definition?.actions) || !isObject(definition?.triggers)) throw new Error('Native export must contain a workflow definition with triggers and actions.');
  return definition;
}
export function bindingFromNativeAction(definition, actionName, connector, purposes) {
  const template = definition?.actions?.[actionName];
  if (!isObject(template) || !isObject(template.inputs?.host)) throw new Error(`Native export action is missing or not a connector action: ${actionName}.`);
  const connectionPointer = '/inputs/host/connectionName';
  const connectionName = getPointer(template, connectionPointer);
  if (typeof connectionName !== 'string' || !connectionName) throw new Error(`${actionName} does not have an observed connectionName.`);
  const slots = {};
  for (const [purpose, pointer] of Object.entries(purposes)) {
    const expected = getPointer(template, pointer);
    if (typeof expected !== 'string' || !expected) throw new Error(`${actionName} does not contain the observed ${purpose} slot at ${pointer}.`);
    slots[purpose] = { pointer, expected, token: expected };
  }
  return {
    template: clone(template), connector,
    connectionSlot: { pointer: connectionPointer, expected: connectionName },
    ...(Object.hasOwn(purposes, 'method') ? { methodSlot: { pointer: purposes.method, expected: 'GET' } } : {}),
    slots: Object.fromEntries(Object.entries(slots).filter(([purpose]) => purpose !== 'method'))
  };
}

export function bindingsFromObservedOneDriveCreateAndGetContent(definition) {
  const create = bindingFromNativeAction(definition, 'Create_file_1', 'oneDrive', {
    folderPath: '/inputs/parameters/folderPath', fileName: '/inputs/parameters/name', fileContent: '/inputs/parameters/body'
  });
  const getContent = bindingFromNativeAction(definition, 'Get_file_content_using_path', 'oneDrive', {
    path: '/inputs/parameters/path'
  });
  return {
    oneDriveCreateFile: create,
    oneDriveCreateControlFile: clone(create),
    oneDriveGetContent: getContent
  };
}

export function documentedOneDriveUpdateFileBindings(definition, documentationUrl) {
  if (typeof documentationUrl !== 'string' || !/^https:\/\/learn\.microsoft\.com\/en-us\/connectors\/onedriveforbusinessconnector\/?(?:#.*)?$/i.test(documentationUrl)) {
    throw new Error('OneDrive UpdateFile bindings require the official Microsoft Learn connector documentation URL.');
  }
  const observedCreate = definition?.actions?.Create_file_1;
  if (!isObject(observedCreate) || !isObject(observedCreate.inputs?.host)) throw new Error('An observed OneDrive v2 connector action is required as the connection/auth host template.');
  const make = role => {
    const fileIdToken = `__DOCUMENTED_${role}_FILE_ID__`;
    const fileContentToken = `__DOCUMENTED_${role}_BINARY_CONTENT__`;
    const template = {
      runAfter: {},
      type: observedCreate.type,
      inputs: {
        parameters: { id: fileIdToken, body: fileContentToken },
        host: { ...clone(observedCreate.inputs.host), operationId: 'UpdateFile' },
        ...(observedCreate.inputs.authentication ? { authentication: clone(observedCreate.inputs.authentication) } : {})
      }
    };
    return {
      template,
      connector: 'oneDrive',
      provenance: { kind: 'documented', url: documentationUrl, operationId: 'UpdateFile' },
      connectionSlot: { pointer: '/inputs/host/connectionName', expected: template.inputs.host.connectionName },
      slots: {
        fileId: { pointer: '/inputs/parameters/id', expected: fileIdToken, token: fileIdToken },
        fileContent: { pointer: '/inputs/parameters/body', expected: fileContentToken, token: fileContentToken }
      }
    };
  };
  return { oneDriveUpdateFile: make('oneDriveUpdateFile'), oneDriveUpdateControlFile: make('oneDriveUpdateControlFile') };
}
function setPointer(root, pointer, value) {
  const parts = pointerParts(pointer);
  const key = parts.pop();
  if (key === undefined) throw new Error('A binding slot cannot replace the entire action template.');
  let parent = root;
  for (const part of parts) {
    if (!isObject(parent[part]) && !Array.isArray(parent[part])) throw new Error(`Missing JSON Pointer parent ${pointer}`);
    parent = parent[part];
  }
  if (!(key in parent)) throw new Error(`Missing JSON Pointer target ${pointer}`);
  parent[key] = value;
}

function requireText(value, label) {
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`${label} is required.`);
}

function rejectSecrets(value, label) {
  if (Array.isArray(value)) return value.forEach((child, index) => rejectSecrets(child, `${label}[${index}]`));
  if (!isObject(value)) return;
  for (const [key, child] of Object.entries(value)) {
    if (/^(authorization|access_token|refresh_token|password|client_secret|cookie|set-cookie)$/i.test(key)) {
      throw new Error(`${label} contains a credential-like field (${key}); connection auth must remain in the platform connection.`);
    }
    rejectSecrets(child, `${label}.${key}`);
  }
}

export function validateManifest(manifest) {
  if (!isObject(manifest) || manifest.schemaVersion !== 1) throw new Error('Manifest schemaVersion must be 1.');
  if (manifest.status !== undefined && manifest.status !== 'COMPLETE') {
    throw new Error(`Manifest is ${String(manifest.status)}; incomplete manifests cannot generate or hydrate flows.`);
  }
  const evidence = manifest.evidence;
  requireText(evidence?.exportPath, 'evidence.exportPath');
  requireText(evidence?.observedRunId, 'evidence.observedRunId');
  requireText(evidence?.verifiedAtUtc, 'evidence.verifiedAtUtc');
  if (!/^[a-f0-9]{64}$/i.test(evidence?.exportSha256 ?? '')) throw new Error('A verified export SHA-256 is required.');

  if (!isObject(manifest.environment) || manifest.environment.verified !== true) throw new Error('A verified environment binding is required.');
  requireText(manifest.environment.id, 'environment.id');
  requireText(manifest.environment.name, 'environment.name');
  for (const name of ['outlook', 'oneDrive']) {
    const connection = manifest.connections?.[name];
    if (!isObject(connection) || connection.verified !== true) throw new Error(`${name} connection must be verified.`);
    requireText(connection.referenceName, `connections.${name}.referenceName`);
    requireText(connection.connectionId, `connections.${name}.connectionId`);
  }
  const requiredDirectories = ['/email-automacao', '/email-automacao/_controle', '/email-automacao/_controle/registro', '/email-automacao/_controle/estado', '/email-automacao/_auditoria'];
  for (const path of requiredDirectories) if (manifest.directories?.[path]?.verified !== true) throw new Error(`OneDrive directory must be observed and verified before flow generation: ${path}.`);

  for (const [name, template] of Object.entries({ history: manifest.flowTemplates?.history, continuous: manifest.flowTemplates?.continuous })) {
    if (!isObject(template) || !isObject(template.triggers) || Object.keys(template.triggers).length !== 1 || !isObject(template.actions)) {
      throw new Error(`flowTemplates.${name} must have exactly one trigger and an actions object.`);
    }
    const trigger = Object.values(template.triggers)[0];
    if (name === 'history' && trigger.type !== 'Request') throw new Error('History trigger template must be the observed manual Request trigger.');
    if (name === 'continuous') {
      const recurrence = trigger.recurrence;
      if (trigger.type !== 'Recurrence' || recurrence?.frequency !== 'Minute' || recurrence?.interval !== 5 || (recurrence?.timeZone !== undefined && recurrence.timeZone !== 'UTC')) {
        throw new Error('Continuous trigger must use the documented WDL Recurrence schema at every five minutes in UTC.');
      }
      const proof = template.triggerProvenance;
      if (!isObject(proof) || proof.kind !== 'documented' || proof.url !== 'https://learn.microsoft.com/en-us/azure/logic-apps/logic-apps-workflow-actions-triggers#recurrence-trigger') {
        throw new Error('Continuous Recurrence trigger must cite the approved Microsoft Learn WDL documentation provenance.');
      }
    }
  }

  if (!isObject(manifest.actions)) throw new Error('Observed native action templates are required.');
  for (const role of REQUIRED_ACTION_ROLES) {
    const binding = manifest.actions[role];
    if (!isObject(binding) || !isObject(binding.template)) throw new Error(`Missing native action template: ${role}.`);
    if (binding.connector !== EXPECTED_CONNECTOR(role)) throw new Error(`${role} must use the ${EXPECTED_CONNECTOR(role)} connection.`);
    if (binding.provenance?.kind === 'documented') {
      if (!['oneDriveUpdateFile', 'oneDriveUpdateControlFile'].includes(role)
        || binding.provenance.operationId !== 'UpdateFile'
        || binding.template.inputs?.host?.operationId !== 'UpdateFile'
        || binding.provenance.url !== 'https://learn.microsoft.com/en-us/connectors/onedriveforbusinessconnector/#update-file') {
        throw new Error(`${role} documented action binding does not match the approved UpdateFile operation provenance.`);
      }
    } else if (binding.provenance !== undefined) {
      throw new Error(`${role} action provenance must be documented only for the explicit OneDrive UpdateFile binding.`);
    }
    const connection = manifest.connections[binding.connector];
    const connectionSlot = binding.connectionSlot;
    if (!isObject(connectionSlot)) throw new Error(`${role} must declare its observed connection reference JSON Pointer.`);
    const observedRef = getPointer(binding.template, connectionSlot.pointer);
    if (observedRef !== connectionSlot.expected || observedRef !== connection.referenceName) {
      throw new Error(`${role} connection pointer does not match the observed and verified connection reference.`);
    }
    if (!isObject(binding.slots) || Object.keys(binding.slots).length === 0) throw new Error(`${role} must declare observed parameter slots.`);
    for (const requiredPurpose of BINDING_PURPOSES[role]) if (!isObject(binding.slots[requiredPurpose])) throw new Error(`${role} is missing its ${requiredPurpose} slot binding.`);
    for (const purpose of Object.keys(binding.slots)) if (!BINDING_PURPOSES[role].includes(purpose)) throw new Error(`${role} has an unrecognized slot purpose: ${purpose}.`);
    const methodSlot = binding.methodSlot;
    if (role.startsWith('graph') && (!isObject(methodSlot) || methodSlot.expected !== 'GET' || getPointer(binding.template, methodSlot.pointer) !== 'GET')) {
      throw new Error(`${role} must bind an observed GET-only method slot; mailbox data writes are forbidden.`);
    }
    rejectSecrets(binding.template, `actions.${role}.template`);
    for (const [key, slot] of Object.entries(binding.slots)) {
      if (!isObject(slot)) throw new Error(`${role}.${key} slot must be an object.`);
      const current = getPointer(binding.template, slot.pointer);
      if (current !== slot.expected || current !== slot.token) throw new Error(`${role}.${key} observed slot mismatch.`);
      if (typeof slot.replacement !== 'undefined') throw new Error(`${role}.${key}: replacement values are generated from the WDL plan, not supplied by the export.`);
    }
    if (role.startsWith('graphListMessages')) {
    }
    if (!isObject(binding.template.runAfter)) throw new Error(`${role} native action must include observed runAfter metadata.`);
  }


  const probes = manifest.probes;
  for (const name of ['graphNextLinkAbsolute', 'immutableIdHeader', 'binaryReadback', 'exactByteCompare']) {
    if (probes?.[name] !== 'PASS') throw new Error(`Required PoC is not PASS: ${name}.`);
  }
  if (probes?.metadata404Sentinel !== 'PASS' || typeof probes?.metadata404RunId !== 'string' || !probes.metadata404RunId) throw new Error('An observed exact 404 sentinel and its own run ID are required before control-file bootstrap.');
  const bootstrap = manifest.bootstrap;
  const runtimeBootstrapProof = typeof bootstrap?.evidenceRunId === 'string' && bootstrap.evidenceRunId.length > 0;
  const uiBootstrapProof = bootstrap?.evidenceKind === 'observed-ui'
    && typeof bootstrap.evidencePath === 'string' && bootstrap.evidencePath.length > 0
    && /^[a-f0-9]{64}$/i.test(bootstrap.evidenceSha256 ?? '')
    && typeof bootstrap.verifiedAtUtc === 'string' && !Number.isNaN(Date.parse(bootstrap.verifiedAtUtc));
  if (!isObject(bootstrap) || bootstrap.cleanStoreVerified !== true || (!runtimeBootstrapProof && !uiBootstrapProof)) {
    throw new Error('One-time control-file bootstrap requires a separately evidenced clean-store baseline.');
  }
  if (!['PASS', 'UNRESOLVED'].includes(probes?.itemAttachmentMime)) throw new Error('itemAttachmentMime must be explicitly PASS or UNRESOLVED.');
  if (!['PASS', 'UNRESOLVED'].includes(probes?.referenceAttachment)) throw new Error('referenceAttachment must be explicitly PASS or UNRESOLVED.');
  const selectors = manifest.selectors;
  if (!isObject(selectors) || typeof selectors.evidenceRunId !== 'string' || selectors.evidenceRunId !== evidence.observedRunId) throw new Error('Selector evidenceRunId must identify the native PoC run for observed selectors.');
  const evidencedRunIds = new Set([evidence.observedRunId, ...(Array.isArray(evidence.runtimeObservations) ? evidence.runtimeObservations.map(item => item?.runId).filter(id => typeof id === 'string') : [])]);
  const hasSelectorProvenanceMap = isObject(selectors.provenance);
  if (!hasSelectorProvenanceMap && selectors.verified !== true) throw new Error('Response selectors need an observed global proof or an explicit per-selector provenance map.');
  const selectorNames = ['messageCollection', 'nextLink', 'attachmentCollection', 'attachmentType', 'immutableMessageId', 'immutableAttachmentId', 'attachmentName', 'contentType', 'sizeBytes', 'isInline', 'contentId', 'fileContentBase64', 'destinationBinaryBase64', 'controlFileJson', 'metadataFileId', 'metadataStatusCode'];
  if (probes.itemAttachmentMime === 'PASS') selectorNames.push('itemMimeBase64');
  for (const name of selectorNames) {
    requireText(selectors[name], `selectors.${name}`);
    if (!selectors[name].includes('{action}') && !selectors[name].includes('{item}')) throw new Error(`selectors.${name} must declare its observed action/item substitution point.`);
    const provenance = selectors.provenance?.[name] ?? (hasSelectorProvenanceMap ? null : { kind: 'observed', runId: selectors.evidenceRunId });
    if (!provenance) throw new Error(`selectors.${name} is missing explicit provenance.`);
    if (provenance.kind === 'observed') {
      if (!evidencedRunIds.has(provenance.runId)) throw new Error(`selectors.${name} observed provenance must match a recorded native run ID.`);
      continue;
    }
    if (provenance.kind === 'missing') throw new Error(`selectors.${name} is still missing its linked runtime response evidence.`);
    if (provenance.kind === 'documented') {
      if (typeof provenance.url !== 'string' || !/^https:\/\/learn\.microsoft\.com\//i.test(provenance.url)) throw new Error(`${name} documented selector must cite Microsoft Learn.`);
      if (name === 'fileContentBase64') {
        if (provenance.jsonPointer !== '/body/contentBytes') throw new Error('Documented fileAttachment selector must use the Graph JSON contentBytes property.');
        if (!['NO_SAMPLE', 'PENDING'].includes(probes.fileAttachmentContentBytes)) throw new Error('A documented fileAttachment selector is allowed only while the mailbox byte PoC is explicitly NO_SAMPLE or PENDING.');
        if (!selectors[name].includes("body('{action}')?['contentBytes']")) throw new Error('Documented fileAttachment selector must read the Graph JSON body contentBytes field.');
        if (provenance.runtimeGate !== 'canonical-base64-roundtrip') throw new Error('Documented fileAttachment selector must be protected by the runtime canonical-base64 round-trip gate.');
      } else {
        const expectedPointer = DOCUMENTED_SELECTOR_POINTERS[name];
        if (!expectedPointer || provenance.jsonPointer !== expectedPointer) throw new Error(`${name} documented selector has no matching approved JSON pointer.`);
      }
      continue;
    }
    throw new Error(`selectors.${name} provenance kind must be observed or documented.`);
  }
  if (hasSelectorProvenanceMap) for (const name of Object.keys(selectors.provenance)) if (![...selectorNames].includes(name)) throw new Error(`Unknown selector provenance entry: ${name}.`);
  if (!['PASS', 'NO_SAMPLE', 'PENDING'].includes(probes.fileAttachmentContentBytes)) throw new Error('fileAttachmentContentBytes must be explicitly PASS, NO_SAMPLE, or PENDING.');
  const fileBytesProvenance = selectors.provenance?.fileContentBase64?.kind ?? 'observed';
  if ((probes.fileAttachmentContentBytes === 'PASS') !== (fileBytesProvenance === 'observed')) throw new Error('fileAttachmentContentBytes PASS must use observed provenance; NO_SAMPLE/PENDING must use the documented, gated contentBytes selector.');
  rejectSecrets(manifest.flowTemplates, 'flowTemplates');
  return [];
}

function expressionAction(type, inputs, runAfter = {}) { return { type, inputs, runAfter }; }
function compose(inputs, runAfter = {}) { return expressionAction('Compose', inputs, runAfter); }
function initVariables(variables) {
  activeArrayVariables = new Set(variables.filter(variable => variable.type === 'array').map(variable => variable.name));
  activeScalarVariables = new Set(variables.filter(variable => variable.type !== 'array').map(variable => variable.name));
  return expressionAction('InitializeVariable', { variables }, {});
}
function expressionValue(value) {
  if (typeof value === 'string') return value.startsWith('@') ? value.slice(1) : `'${value.replaceAll("'", "''")}'`;
  return JSON.stringify(value);
}
function setVariable(name, value, runAfter) {
  if (activeArrayVariables.has(name)) return expressionAction('SetVariable', { name, value }, runAfter);
  if (!activeScalarVariables.has(name)) throw new Error(`SetVariable target ${name} was not declared in this flow's initialized state.`);
  return expressionAction('SetVariable', { name: 'FlowState', value: `@setProperty(variables('FlowState'),'${name}',${expressionValue(value)})` }, runAfter);
}
function parseJson(content, schema, runAfter) { return expressionAction('ParseJson', { content, schema }, runAfter); }
function assertCondition(expression, runAfter = {}) {
  const schema = { type: 'object', required: ['ok'], properties: { ok: { type: 'boolean', enum: [true] } } };
  const content = `@json(concat('{\"ok\":',string(${expression}),'}'))`;
  return parseJson(content, schema, runAfter);
}

function expressionBalanceError(expression) {
  let depth = 0;
  let quoted = false;
  for (let index = 0; index < expression.length; index += 1) {
    const character = expression[index];
    if (character === "'") {
      if (quoted && expression[index + 1] === "'") { index += 1; continue; }
      quoted = !quoted;
    } else if (!quoted && character === '(') {
      depth += 1;
    } else if (!quoted && character === ')') {
      depth -= 1;
      if (depth < 0) return `unexpected ')' at character ${index}`;
    }
  }
  if (quoted) return 'unterminated single-quoted literal';
  if (depth !== 0) return `unclosed parenthesis depth ${depth}`;
  return undefined;
}

function validateExpressionStrings(value, path, errors) {
  if (typeof value === 'string') {
    if (value.startsWith('@')) {
      const error = expressionBalanceError(value.slice(1));
      if (error) errors.push(`${path}: ${error}`);
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => validateExpressionStrings(item, `${path}[${index}]`, errors));
    return;
  }
  if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) validateExpressionStrings(item, `${path}.${key}`, errors);
  }
}
function appendArray(name, value, runAfter = {}) {
  if (!activeArrayVariables.has(name)) throw new Error(`AppendToArrayVariable target ${name} is not an initialized array.`);
  return expressionAction('AppendToArrayVariable', { name, value }, runAfter);
}
function splitExpressionArguments(text) {
  const result = [];
  let start = 0, depth = 0, quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "'") {
      if (quoted && text[i + 1] === "'") { i += 1; continue; }
      quoted = !quoted;
    } else if (!quoted && ch === '(') depth += 1;
    else if (!quoted && ch === ')') depth -= 1;
    else if (!quoted && depth === 0 && ch === ',') { result.push(text.slice(start, i).trim()); start = i + 1; }
  }
  result.push(text.slice(start).trim());
  return result;
}
function unpackStateAssignment(action) {
  if (action?.type !== 'SetVariable' || action.inputs?.name !== 'FlowState') return null;
  const value = action.inputs.value;
  if (typeof value !== 'string' || !value.startsWith('@setProperty(') || !value.endsWith(')')) return null;
  const args = splitExpressionArguments(value.slice('@setProperty('.length, -1));
  if (args.length !== 3 || args[0] !== "variables('FlowState')" || !/^'[A-Za-z0-9_]+'$/.test(args[1])) return null;
  return { property: args[1].slice(1, -1), value: args[2] };
}
function optimizeStateAssignments(actions) {
  for (const action of Object.values(actions ?? {})) {
    if (action.actions) action.actions = optimizeStateAssignments(action.actions);
    if (action.else?.actions) action.else.actions = optimizeStateAssignments(action.else.actions);
    for (const branch of Object.values(action.cases ?? {})) if (branch.actions) branch.actions = optimizeStateAssignments(branch.actions);
    if (action.default?.actions) action.default.actions = optimizeStateAssignments(action.default.actions);
  }
  const entries = Object.entries(actions ?? {});
  const optimized = {};
  const dependencyRename = new Map();
  let batchNumber = 0;
  for (let index = 0; index < entries.length;) {
    const first = unpackStateAssignment(entries[index][1]);
    if (!first) { optimized[entries[index][0]] = entries[index][1]; index += 1; continue; }
    const members = [];
    while (index < entries.length) {
      const update = unpackStateAssignment(entries[index][1]);
      if (!update) break;
      members.push({ name: entries[index][0], action: entries[index][1], ...update });
      index += 1;
    }
    const last = members.at(-1);
    const composeNameBase = `State_Batch_${last.name}`;
    let composeName = composeNameBase;
    while (composeName in actions || composeName in optimized) { batchNumber += 1; composeName = `${composeNameBase}_${batchNumber}`; }
    const memberNames = new Set(members.map(member => member.name));
    const externalRunAfter = {};
    for (const member of members) for (const [dependency, statuses] of Object.entries(member.action.runAfter ?? {})) {
      if (memberNames.has(dependency)) continue;
      externalRunAfter[dependency] = [...new Set([...(externalRunAfter[dependency] ?? []), ...statuses])];
    }
    let stateExpression = "variables('FlowState')";
    const updatedProperties = new Set();
    for (const member of members) {
      let valueExpression = member.value.replace(/variables\('FlowState'\)\?\['([^']+)'\]/g, (whole, property) => updatedProperties.has(property) ? `${stateExpression}?['${property}']` : whole);
      stateExpression = `setProperty(${stateExpression},'${member.property}',${valueExpression})`;
      updatedProperties.add(member.property);
    }
    const expressionText = `@${stateExpression}`;
    const composeAction = compose(expressionText, externalRunAfter);
    const setAction = { ...last.action, inputs: { name: 'FlowState', value: `@outputs('${composeName}')` }, runAfter: { [composeName]: ['Succeeded'] } };
    optimized[composeName] = composeAction;
    optimized[last.name] = setAction;
    for (const member of members.slice(0, -1)) dependencyRename.set(member.name, last.name);
  }
  for (const action of Object.values(optimized)) {
    if (action.runAfter) action.runAfter = Object.fromEntries(Object.entries(action.runAfter).map(([name, statuses]) => [dependencyRename.get(name) ?? name, statuses]));
  }
  return optimized;
}
function scope(actions, runAfter = {}) { return { type: 'Scope', actions, runAfter }; }
function until(expression, actions, runAfter = {}, limit = { count: 250, timeout: 'PT1H' }) { return { type: 'Until', expression, limit, actions, runAfter }; }
function foreach(items, actions, runAfter = {}) { return { type: 'Foreach', foreach: items, actions, runtimeConfiguration: { concurrency: { repetitions: 1 } }, runAfter }; }
function condition(expression, actions, otherwise, runAfter = {}) { return { type: 'If', expression, actions, else: { actions: otherwise }, runAfter }; }
function terminate(runStatus, code, message, runAfter = {}) { return { type: 'Terminate', inputs: { runStatus, runError: { code, message } }, runAfter }; }

function bindAction(manifest, role, name, runAfter = {}) {
  const action = clone(manifest.actions[role].template);
  const values = actionValues(role, name);
  for (const [key, slot] of Object.entries(manifest.actions[role].slots)) {
    if (!(key in values)) throw new Error(`${name} has no generated value for the observed ${role}.${key} slot.`);
    setPointer(action, slot.pointer, values[key]);
  }
  action.runAfter = runAfter;
  return [name, action];
}

function selectorExpression(manifest, selectorName, { action, item } = {}) {
  let expression = manifest.selectors[selectorName];
  if (action) expression = expression.replaceAll('{action}', action);
  if (item) expression = expression.replaceAll('{item}', item);
  if (/[{}]/.test(expression)) throw new Error(`Selector ${selectorName} has unresolved action/item substitutions.`);
  return expression.startsWith('@') ? expression : `@${expression}`;
}

function actionValues(role, name) {
  const immutableHeaders = 'Prefer: IdType="ImmutableId"';
  const controlRoot = '/email-automacao/_controle';
  const registryRoot = `${controlRoot}/registro`;
  const stateRoot = `${controlRoot}/estado`;
  const base = {};
  const perStep = {
    History_Probe_State_Pointer: { path: `${stateRoot}/estado_continuo_current.json` },
    History_Probe_State_Bootstrap_Marker: { path: `${stateRoot}/bootstrap_initialized.json` },
    History_Bootstrap_Create_State_Pointer: { folderPath: stateRoot, fileName: 'estado_continuo_current.json', fileContent: "@base64ToBinary(base64(string(variables('ContinuousStatePointerJson'))))" },
    History_Bootstrap_Read_State_Version: { path: `${stateRoot}/estado_continuo_v000000.json` },
    History_Bootstrap_Read_State_Pointer: { path: `${stateRoot}/estado_continuo_current.json` },
    History_Bootstrap_Create_State_Marker: { folderPath: stateRoot, fileName: 'bootstrap_initialized.json', fileContent: "@base64ToBinary(base64(string(variables('ContinuousStateJson'))))" },
    History_Bootstrap_Read_State_Marker: { path: `${stateRoot}/bootstrap_initialized.json` },
    Registry_Probe_Index_Pointer: { path: `${registryRoot}/index_current.json` },
    Registry_Probe_Bootstrap_Marker: { path: `${registryRoot}/bootstrap_initialized.json` },
    Registry_Bootstrap_Create_Index: { folderPath: registryRoot, fileName: 'index_v000000.json', fileContent: "@base64ToBinary(base64(string(variables('RegistryIndexJson'))))" },
    Registry_Bootstrap_Read_Index: { path: `${registryRoot}/index_v000000.json` },
    Registry_Bootstrap_Create_Pointer: { folderPath: registryRoot, fileName: 'index_current.json', fileContent: "@base64ToBinary(base64(string(variables('RegistryPointerJson'))))" },
    Registry_Bootstrap_Read_Pointer: { path: `${registryRoot}/index_current.json` },
    Registry_Bootstrap_Create_Marker: { folderPath: registryRoot, fileName: 'bootstrap_initialized.json', fileContent: "@base64ToBinary(base64(string(variables('RegistryIndexJson'))))" },
    History_T0_Create_State: { folderPath: stateRoot, fileName: 'history_state_v000000.json', fileContent: "@base64ToBinary(base64(string(variables('HistoryStateJson'))))" },
    History_T0_Readback_State: { path: `${stateRoot}/history_state_v000000.json` },
    History_Read_State_Version: { path: "@variables('ContinuousStateVersionPath')" },
    Registry_Read_Index_Pointer: { path: `${registryRoot}/index_current.json` },
    Registry_Read_Index: { path: "@variables('RegistryIndexPath')" },
    Registry_Read_Page: { path: "@variables('RegistryPagePath')" },
    Registry_Probe_Expected_Next_Page: { path: "@variables('RegistryOrphanPath')" },
    Registry_Read_Orphan_Page: { path: "@variables('RegistryOrphanPath')" },
    Registry_Probe_Orphan_Index: { path: "@variables('RegistryOrphanIndexPath')" },
    Registry_Read_Orphan_Index: { path: "@variables('RegistryOrphanIndexPath')" },
    History_Pending_Read_Original_Page: { path: "@variables('RegistryPagePath')" },
    History_Pending_Read_Latest_Page: { path: "@variables('RegistryPagePath')" },
    History_List_Messages: { requestUri: "@variables('NextLinkMensagens')" },
    History_List_Attachments: { requestUri: "@variables('NextLinkAnexos')" },
    History_Get_File_Attachment: { requestUri: "@concat('https://graph.microsoft.com/v1.0/me/messages/',uriComponent(variables('MessageId')),'/attachments/',uriComponent(variables('AttachmentId')))" },
    History_Get_Item_Attachment: { requestUri: "@concat('https://graph.microsoft.com/v1.0/me/messages/',uriComponent(variables('MessageId')),'/attachments/',uriComponent(variables('AttachmentId')),'/$value')" },
    History_Create_File: { folderPath: '/email-automacao', fileName: "@variables('TargetName')", fileContent: "@base64ToBinary(variables('SrcCanonical'))" },
    History_Readback_Target: { path: "@concat('/email-automacao/',variables('TargetName'))" },
    History_Pending_Probe_Target: { path: "@concat('/email-automacao/',variables('TargetName'))" },
    History_Publish_Complete: { fileId: "@variables('ControlFileId')", fileContent: "@base64ToBinary(base64(string(variables('RegistryPageJson'))))" },
    History_Pending_Readback: { fileId: "@variables('ControlFileId')", fileContent: "@base64ToBinary(base64(string(variables('RegistryPageJson'))))" },
    History_Pending_Create_Page: { folderPath: registryRoot, fileName: "@variables('PageFileName')", fileContent: "@base64ToBinary(base64(string(variables('RegistryPageJson'))))" },
    History_Pending_Read_Page: { path: "@variables('RegistryPagePath')" },
    History_Pending_Create_Index: { folderPath: registryRoot, fileName: "@variables('IndexFileName')", fileContent: "@base64ToBinary(base64(string(variables('RegistryIndexJson'))))" },
    History_Pending_Read_Index: { path: "@variables('RegistryIndexPath')" },
    History_Pending_Get_Pointer_Metadata: { path: `${registryRoot}/index_current.json` },
    History_Pending_Update_Pointer: { fileId: "@variables('CurrentPointerId')", fileContent: "@base64ToBinary(base64(string(variables('RegistryPointerJson'))))" },
    History_Pending_Read_Pointer: { path: `${registryRoot}/index_current.json` },
    History_Complete_Create_Page: { folderPath: registryRoot, fileName: "@variables('PageFileName')", fileContent: "@base64ToBinary(base64(string(variables('RegistryPageJson'))))" },
    History_Complete_Read_Page: { path: "@variables('RegistryPagePath')" },
    History_Complete_Create_Index: { folderPath: registryRoot, fileName: "@variables('IndexFileName')", fileContent: "@base64ToBinary(base64(string(variables('RegistryIndexJson'))))" },
    History_Complete_Read_Index: { path: "@variables('RegistryIndexPath')" },
    History_Complete_Get_Pointer_Metadata: { path: `${registryRoot}/index_current.json` },
    History_Complete_Update_Pointer: { fileId: "@variables('CurrentPointerId')", fileContent: "@base64ToBinary(base64(string(variables('RegistryPointerJson'))))" },
    History_Complete_Read_Pointer: { path: `${registryRoot}/index_current.json` },
    Continuous_Read_State_Index: { path: `${stateRoot}/estado_continuo_current.json` },
    Continuous_Read_State_Version: { path: "@variables('ContinuousStateVersionPath')" },
    Continuous_Read_State_Pointer: { path: `${stateRoot}/estado_continuo_current.json` },
    Graph_Window_Received: { requestUri: "@variables('WindowNextLink')" },
    Graph_Window_Sent: { requestUri: "@variables('WindowNextLink')" },
    Graph_Sweep_Page: { requestUri: "@variables('SweepNextLink')" },
    Window_Readback_Checkpoint: { fileId: "@variables('ContinuousStateFileId')", fileContent: "@base64ToBinary(base64(string(variables('ContinuousStateJson'))))" },
    Sweep_Readback_State: { fileId: "@variables('ContinuousStateFileId')", fileContent: "@base64ToBinary(base64(string(variables('ContinuousStateJson'))))" },
    Window_Create_State_Version: { folderPath: stateRoot, fileName: "@variables('ContinuousStateFileName')", fileContent: "@base64ToBinary(base64(string(variables('ContinuousStateJson'))))" },
    Window_Readback_State_Version: { path: "@variables('ContinuousStateVersionPath')" },
    Window_Get_State_Pointer_Metadata: { path: `${stateRoot}/estado_continuo_current.json` },
    Window_Update_State_Pointer: { fileId: "@variables('ContinuousStateFileId')", fileContent: "@base64ToBinary(base64(string(variables('ContinuousStatePointerJson'))))" },
    Window_Read_State_Pointer: { path: `${stateRoot}/estado_continuo_current.json` },
    Sweep_Create_State_Version: { folderPath: stateRoot, fileName: "@variables('ContinuousStateFileName')", fileContent: "@base64ToBinary(base64(string(variables('ContinuousStateJson'))))" },
    Sweep_Readback_State_Version: { path: "@variables('ContinuousStateVersionPath')" },
    Sweep_Get_State_Pointer_Metadata: { path: `${stateRoot}/estado_continuo_current.json` },
    Sweep_Update_State_Pointer: { fileId: "@variables('ContinuousStateFileId')", fileContent: "@base64ToBinary(base64(string(variables('ContinuousStatePointerJson'))))" },
    Sweep_Read_State_Pointer: { path: `${stateRoot}/estado_continuo_current.json` }
  };
  const registryStep = {
    Create_Page: { folderPath: registryRoot, fileName: "@variables('PageFileName')", fileContent: "@base64ToBinary(base64(string(variables('RegistryPageJson'))))" },
    Read_Page: { path: "@variables('RegistryPagePath')" },
    Create_Index: { folderPath: registryRoot, fileName: "@variables('IndexFileName')", fileContent: "@base64ToBinary(base64(string(variables('RegistryIndexJson'))))" },
    Read_Index: { path: "@variables('RegistryIndexPath')" },
    Get_Pointer_Metadata: { path: `${registryRoot}/index_current.json` },
    Update_Pointer: { fileId: "@variables('CurrentPointerId')", fileContent: "@base64ToBinary(base64(string(variables('RegistryPointerJson'))))" },
    Read_Pointer: { path: `${registryRoot}/index_current.json` }
  };
  const statePointerPath = `${stateRoot}/estado_continuo_current.json`;
  const stateSuffixValues = {
    Create_State_Version: { folderPath: stateRoot, fileName: "@variables('ContinuousStateFileName')", fileContent: "@base64ToBinary(base64(string(variables('ContinuousStateJson'))))" },
    Readback_State_Version: { path: "@variables('ContinuousStateVersionPath')" },
    Get_State_Pointer_Metadata: { path: statePointerPath },
    Update_State_Pointer: { fileId: "@variables('ContinuousStateFileId')", fileContent: "@base64ToBinary(base64(string(variables('ContinuousStatePointerJson'))))" },
    Read_State_Pointer: { path: statePointerPath }
  };
  const registrySuffix = Object.keys(registryStep).find(suffix => name.endsWith(`_${suffix}`));
  const stateSuffix = Object.keys(stateSuffixValues).find(suffix => name.endsWith(suffix));
  const graphUriByInvocation = {
    History_List_Messages: "@variables('NextLinkMensagens')",
    History_List_Attachments: "@variables('NextLinkAnexos')",
    History_Get_File_Attachment: "@concat('https://graph.microsoft.com/v1.0/me/messages/',uriComponent(variables('MessageId')),'/attachments/',uriComponent(variables('AttachmentId')))" ,
    History_Get_Item_Attachment: "@concat('https://graph.microsoft.com/v1.0/me/messages/',uriComponent(variables('MessageId')),'/attachments/',uriComponent(variables('AttachmentId')),'/$value')",
    Graph_Window_Received: "@variables('WindowNextLink')",
    Graph_Window_Sent: "@variables('WindowNextLink')",
    Graph_Sweep_Page: "@variables('SweepNextLink')",
    Graph_Work_Page: "@if(equals(variables('WorkMode'),'WINDOW'),variables('WindowNextLink'),variables('SweepNextLink'))"
  };
  if (role.startsWith('graph')) {
    const requestUri = graphUriByInvocation[name];
    if (!requestUri) throw new Error(`No explicit Graph URI mapping exists for ${role} invocation ${name}; refusing donor/default URI passthrough.`);
    return { requestUri, requestHeaders: immutableHeaders };
  }
  const values = {
    ...(registrySuffix ? registryStep[registrySuffix] : {}),
    ...(stateSuffix ? stateSuffixValues[stateSuffix] : {}),
    ...(perStep[name] ?? {})
  };
  const stateCommitPrefix = ['History_Page', 'History_T0', 'History_Complete', 'Window_Bounds', 'Work_Sweep_Started', 'Work_Window', 'Work_Sweep']
    .find(prefix => name === `${prefix}_Create_State_Version` || name === `${prefix}_Readback_State_Version`);
  if (stateCommitPrefix && name.endsWith('_Create_State_Version')) values.fileName = `@outputs('${stateCommitPrefix}_Build_State_Version_Name')`;
  if (stateCommitPrefix && name.endsWith('_Readback_State_Version')) values.path = `@outputs('${stateCommitPrefix}_Build_State_Version_Path')`;
  if (role === 'oneDriveCreateFile' && name === 'History_Create_File') Object.assign(values, {
    folderPath: '/email-automacao', fileName: "@variables('TargetName')", fileContent: "@base64ToBinary(variables('SrcCanonical'))"
  });
  if (role === 'oneDriveCreateFile' && name === 'History_Pending_Create_File') Object.assign(values, {
    folderPath: '/email-automacao', fileName: "@variables('TargetName')", fileContent: "@base64ToBinary(variables('SrcCanonical'))"
  });
  if (role === 'oneDriveGetContent' && name === 'History_Readback_Target') values.path = "@concat('/email-automacao/',variables('TargetName'))";
  for (const purpose of BINDING_PURPOSES[role] ?? []) {
    if (!(purpose in values)) throw new Error(`No explicit ${purpose} mapping exists for ${role} invocation ${name}; refusing generic path/content passthrough.`);
  }
  return values;
}

function baseDefinition(manifest, flowTemplate, actions) {
  const initEntry = Object.entries(actions).find(([, action]) => action.type === 'InitializeVariable');
  if (!initEntry) throw new Error('Each flow requires a top-level InitializeVariable declaration.');
  const [initName, initAction] = initEntry;
  const declared = initAction.inputs?.variables ?? [];
  const scalarState = Object.fromEntries(declared.filter(variable => variable.type !== 'array').map(variable => [variable.name, variable.value]));
  const arrays = declared.filter(variable => variable.type === 'array');
  const expandedActions = {};
  for (const [name, action] of Object.entries(actions)) {
    if (name !== initName) { expandedActions[name] = action; continue; }
    const initializers = [
      { name: 'FlowState', type: 'object', value: scalarState },
      ...arrays
    ];
    let priorName = null;
    initializers.forEach((variable, index) => {
      const actionName = index === initializers.length - 1 ? initName : `${initName}_${variable.name}`;
      expandedActions[actionName] = expressionAction('InitializeVariable', { variables: [variable] }, priorName ? { [priorName]: ['Succeeded'] } : action.runAfter);
      priorName = actionName;
    });
  }
  const findActionName = (actionsToSearch, suffix) => {
    for (const [name, action] of Object.entries(actionsToSearch ?? {})) {
      if (name.endsWith(suffix)) return name;
      const nested = findActionName(action.actions, suffix)
        ?? findActionName(action.else?.actions, suffix)
        ?? Object.values(action.cases ?? {}).map(branch => findActionName(branch.actions, suffix)).find(Boolean)
        ?? findActionName(action.default?.actions, suffix);
      if (nested) return nested;
    }
    return null;
  };
  // The history graph keeps the explicit `*_For_Each_Message` key; the shared
  // continuous pipeline is itself mounted directly under `*_Process_Messages_Attachments`.
  const messageLoopName = findActionName(expandedActions, '_For_Each_Message')
    ?? findActionName(expandedActions, '_Process_Messages_Attachments')
    ?? 'History_For_Each_Message';
  const attachmentLoopName = findActionName(expandedActions, '_For_Each_Attachment') ?? 'History_For_Each_Attachment';
  const directItemSelectors = Object.fromEntries(Object.entries(DIRECT_ITEM_SELECTORS).map(([variable, [selectorName, itemKind]]) => {
    const historicItem = itemKind === 'message' ? 'History_For_Each_Message' : 'History_For_Each_Attachment';
    const activeItem = itemKind === 'message' ? messageLoopName : attachmentLoopName;
    let expression = selectorExpression(manifest, selectorName, { item: historicItem });
    expression = expression.replaceAll(`items('${historicItem}')`, `items('${activeItem}')`).slice(1);
    if (variable === 'ContentId') expression = `coalesce(${expression},'')`;
    return [variable, expression];
  }));
  const rewriteStateReferences = value => {
    if (Array.isArray(value)) return value.map(rewriteStateReferences);
    if (!isObject(value)) {
      if (typeof value !== 'string') return value;
      return value.replace(/variables\('([^']+)'\)/g, (whole, name) => {
        if (activeScalarVariables.has(name)) return `variables('FlowState')?['${name}']`;
        return directItemSelectors[name] ?? whole;
      });
    }
    if (value.type === 'InitializeVariable') return value;
    const rewritten = {};
    for (const [key, child] of Object.entries(value)) rewritten[key] = rewriteStateReferences(child);
    return rewritten;
  };
  const rewrittenActions = rewriteStateReferences(expandedActions);
  return {
    $schema: 'https://schema.management.azure.com/providers/Microsoft.Logic/schemas/2016-06-01/workflowdefinition.json#',
    contentVersion: '1.0.0.0',
    parameters: clone(NATIVE_WORKFLOW_PARAMETERS),
    triggers: clone(flowTemplate.triggers),
    actions: optimizeStateAssignments(rewrittenActions),
    outputs: {}
  };
}

function registryCommitScope(manifest, phase, prior = {}, flatten = false, { preverifiedPageAction = null } = {}) {
  const p = `Registry_${phase}`;
  const actions = {};
  actions[`${p}_Build_Page_Name`] = compose("@concat('page_',padLeft(string(variables('PageNumber')),6,'0'),'_v',padLeft(string(variables('PageVersion')),6,'0'),'.json')");
  actions[`${p}_Set_Page_Name`] = setVariable('PageFileName', `@outputs('${p}_Build_Page_Name')`, { [`${p}_Build_Page_Name`]: ['Succeeded'] });
  actions[`${p}_Build_Page_Path`] = compose(`@concat('/email-automacao/_controle/registro/',variables('PageFileName'))`, { [`${p}_Set_Page_Name`]: ['Succeeded'] });
  actions[`${p}_Set_Page_Path`] = setVariable('RegistryPagePath', `@outputs('${p}_Build_Page_Path')`, { [`${p}_Build_Page_Path`]: ['Succeeded'] });
  actions[`${p}_Build_Page_Object`] = compose({ schemaVersion: 1, pageNumber: "@variables('PageNumber')", version: "@variables('PageVersion')", generation: "@add(variables('RegistryGeneration'),1)", entryCount: "@length(variables('RegistryEntries'))", entries: "@variables('RegistryEntries')", updatedUtc: '@utcNow()' }, { [`${p}_Set_Page_Path`]: ['Succeeded'] });
  actions[`${p}_Set_Page_Json`] = setVariable('RegistryPageJson', `@string(outputs('${p}_Build_Page_Object'))`, { [`${p}_Build_Page_Object`]: ['Succeeded'] });
  if (preverifiedPageAction) {
    actions[`${p}_Verify_Page_Version`] = assertCondition(`and(equals(body('${preverifiedPageAction}')?['pageNumber'],variables('PageNumber')),equals(body('${preverifiedPageAction}')?['version'],variables('PageVersion')),equals(body('${preverifiedPageAction}')?['generation'],add(variables('RegistryGeneration'),1)),equals(body('${preverifiedPageAction}')?['entryCount'],length(body('${preverifiedPageAction}')?['entries'])),lessOrEquals(body('${preverifiedPageAction}')?['entryCount'],100))`, { [`${p}_Set_Page_Json`]: ['Succeeded'] });
  } else {
    actions[`${p}_Create_Page_Version`] = bindAction(manifest, 'oneDriveCreateControlFile', `${phase}_Create_Page`, { [`${p}_Set_Page_Json`]: ['Succeeded'] })[1];
    actions[`${p}_Read_Page_Version`] = bindAction(manifest, 'oneDriveGetContent', `${phase}_Read_Page`, { [`${p}_Create_Page_Version`]: ['Succeeded'] })[1];
    actions[`${p}_Parse_Page_Version`] = parseJson(`@${manifest.selectors.controlFileJson.replaceAll('{action}', `${p}_Read_Page_Version`)}`, { type: 'object' }, { [`${p}_Read_Page_Version`]: ['Succeeded'] });
    actions[`${p}_Verify_Page_Version`] = assertCondition(`and(equals(body('${p}_Parse_Page_Version')?['pageNumber'],variables('PageNumber')),equals(body('${p}_Parse_Page_Version')?['version'],variables('PageVersion')),equals(body('${p}_Parse_Page_Version')?['generation'],add(variables('RegistryGeneration'),1)),equals(body('${p}_Parse_Page_Version')?['entryCount'],length(body('${p}_Parse_Page_Version')?['entries'])),lessOrEquals(body('${p}_Parse_Page_Version')?['entryCount'],100))`, { [`${p}_Parse_Page_Version`]: ['Succeeded'] });
  }
  actions[`${p}_Build_Index_Name`] = compose("@concat('index_v',padLeft(string(add(variables('RegistryGeneration'),1)),6,'0'),'.json')", { [`${p}_Update_Total_Count`]: ['Succeeded'] });
  actions[`${p}_Set_Index_Name`] = setVariable('IndexFileName', `@outputs('${p}_Build_Index_Name')`, { [`${p}_Build_Index_Name`]: ['Succeeded'] });
  actions[`${p}_Build_Index_Path`] = compose(`@concat('/email-automacao/_controle/registro/',variables('IndexFileName'))`, { [`${p}_Set_Index_Name`]: ['Succeeded'] });
  actions[`${p}_Set_Index_Path`] = setVariable('RegistryIndexPath', `@outputs('${p}_Build_Index_Path')`, { [`${p}_Build_Index_Path`]: ['Succeeded'] });
  actions[`${p}_Filter_Replaced_Page_Metadata`] = { type: 'Query', inputs: { from: "@variables('RegistryPages')", where: "@not(equals(item()?['pageNumber'],variables('PageNumber')))" }, runAfter: { [`${p}_Verify_Page_Version`]: ['Succeeded'] } };
  actions[`${p}_Set_Kept_Page_Metadata`] = setVariable('RegistryPages', `@body('${p}_Filter_Replaced_Page_Metadata')`, { [`${p}_Filter_Replaced_Page_Metadata`]: ['Succeeded'] });
  actions[`${p}_Append_Page_Metadata`] = appendArray('RegistryPages', { pageNumber: "@variables('PageNumber')", version: "@variables('PageVersion')", generation: "@add(variables('RegistryGeneration'),1)", entryCount: "@length(variables('RegistryEntries'))", fileName: "@variables('PageFileName')" }, { [`${p}_Set_Kept_Page_Metadata`]: ['Succeeded'] });
  actions[`${p}_Update_Page_Count`] = setVariable('ExpectedPageCount', "@max(variables('ExpectedPageCount'),variables('PageNumber'))", { [`${p}_Append_Page_Metadata`]: ['Succeeded'] });
  actions[`${p}_Update_Total_Count`] = phase === 'Pending'
    ? setVariable('TotalEntryCount', "@add(variables('TotalEntryCount'),1)", { [`${p}_Update_Page_Count`]: ['Succeeded'] })
    : compose("@variables('TotalEntryCount')", { [`${p}_Update_Page_Count`]: ['Succeeded'] });
  actions[`${p}_Build_Index_Object`] = compose({ schemaVersion: 1, generation: "@add(variables('RegistryGeneration'),1)", expectedPageCount: "@variables('ExpectedPageCount')", totalEntryCount: "@variables('TotalEntryCount')", pages: "@variables('RegistryPages')", updatedUtc: '@utcNow()' }, { [`${p}_Set_Index_Path`]: ['Succeeded'] });
  actions[`${p}_Set_Index_Json`] = setVariable('RegistryIndexJson', `@string(outputs('${p}_Build_Index_Object'))`, { [`${p}_Build_Index_Object`]: ['Succeeded'] });
  actions[`${p}_Create_Index_Version`] = bindAction(manifest, 'oneDriveCreateControlFile', `${phase}_Create_Index`, { [`${p}_Set_Index_Json`]: ['Succeeded'] })[1];
  actions[`${p}_Read_Index_Version`] = bindAction(manifest, 'oneDriveGetContent', `${phase}_Read_Index`, { [`${p}_Create_Index_Version`]: ['Succeeded'] })[1];
  actions[`${p}_Parse_Index_Version`] = parseJson(`@${manifest.selectors.controlFileJson.replaceAll('{action}', `${p}_Read_Index_Version`)}`, { type: 'object' }, { [`${p}_Read_Index_Version`]: ['Succeeded'] });
  actions[`${p}_Verify_Index_Version`] = assertCondition(`and(equals(body('${p}_Parse_Index_Version')?['generation'],add(variables('RegistryGeneration'),1)),equals(body('${p}_Parse_Index_Version')?['expectedPageCount'],variables('ExpectedPageCount')),equals(body('${p}_Parse_Index_Version')?['totalEntryCount'],variables('TotalEntryCount')),equals(length(body('${p}_Parse_Index_Version')?['pages']),variables('ExpectedPageCount')))`, { [`${p}_Parse_Index_Version`]: ['Succeeded'] });
  actions[`${p}_Get_Pointer_Metadata`] = bindAction(manifest, 'oneDriveGetMetadata', `${phase}_Get_Pointer_Metadata`, { [`${p}_Verify_Index_Version`]: ['Succeeded'] })[1];
  actions[`${p}_Read_Pointer_Id`] = compose(`@${manifest.selectors.metadataFileId.replaceAll('{action}', `${p}_Get_Pointer_Metadata`)}`, { [`${p}_Get_Pointer_Metadata`]: ['Succeeded'] });
  actions[`${p}_Set_Pointer_Id`] = setVariable('CurrentPointerId', `@outputs('${p}_Read_Pointer_Id')`, { [`${p}_Read_Pointer_Id`]: ['Succeeded'] });
  actions[`${p}_Build_Pointer_Object`] = compose({ schemaVersion: 1, generation: "@add(variables('RegistryGeneration'),1)", indexFile: "@variables('IndexFileName')" }, { [`${p}_Set_Pointer_Id`]: ['Succeeded'] });
  actions[`${p}_Set_Pointer_Json`] = setVariable('RegistryPointerJson', `@string(outputs('${p}_Build_Pointer_Object'))`, { [`${p}_Build_Pointer_Object`]: ['Succeeded'] });
  actions[`${p}_Update_Current_Pointer`] = bindAction(manifest, 'oneDriveUpdateControlFile', `${phase}_Update_Pointer`, { [`${p}_Set_Pointer_Json`]: ['Succeeded'] })[1];
  actions[`${p}_Read_Current_Pointer`] = bindAction(manifest, 'oneDriveGetContent', `${phase}_Read_Pointer`, { [`${p}_Update_Current_Pointer`]: ['Succeeded'] })[1];
  actions[`${p}_Parse_Current_Pointer`] = parseJson(`@${manifest.selectors.controlFileJson.replaceAll('{action}', `${p}_Read_Current_Pointer`)}`, { type: 'object' }, { [`${p}_Read_Current_Pointer`]: ['Succeeded'] });
  actions[`${p}_Verify_Current_Pointer`] = assertCondition(`and(equals(body('${p}_Parse_Current_Pointer')?['generation'],add(variables('RegistryGeneration'),1)),equals(body('${p}_Parse_Current_Pointer')?['indexFile'],variables('IndexFileName')))`, { [`${p}_Parse_Current_Pointer`]: ['Succeeded'] });
  actions[`${p}_Advance_Registry_Generation`] = setVariable('RegistryGeneration', `@add(variables('RegistryGeneration'),1)`, { [`${p}_Verify_Current_Pointer`]: ['Succeeded'] });
  if (flatten) {
    const firstName = Object.keys(actions)[0];
    actions[firstName].runAfter = { ...actions[firstName].runAfter, ...prior };
    return actions;
  }
  return scope(actions, prior);
}

function registryAdoptOrphanActions(manifest) {
  const parseAction = 'Registry_Parse_Orphan_Page';
  const pageNumber = "if(or(equals(variables('ExpectedPageCount'),0),greaterOrEquals(length(variables('RegistryEntries')),100)),add(variables('ExpectedPageCount'),1),variables('ExpectedPageCount'))";
  const pageVersion = "if(or(equals(variables('ExpectedPageCount'),0),greaterOrEquals(length(variables('RegistryEntries')),100)),1,add(variables('PageVersion'),1))";
  const actions = {
    Registry_Read_Orphan_Page: bindAction(manifest, 'oneDriveGetContent', 'Registry_Read_Orphan_Page')[1],
    Registry_Parse_Orphan_Page: parseJson(`@${manifest.selectors.controlFileJson.replaceAll('{action}', 'Registry_Read_Orphan_Page')}`, REGISTRY_PAGE_SCHEMA, { Registry_Read_Orphan_Page: ['Succeeded'] }),
    Registry_Set_Orphan_Number: setVariable('PageNumber', `@${pageNumber}`, { Registry_Parse_Orphan_Page: ['Succeeded'] }),
    Registry_Set_Orphan_Version: setVariable('PageVersion', `@${pageVersion}`, { Registry_Set_Orphan_Number: ['Succeeded'] }),
    Registry_Assert_Orphan_Identity: assertCondition(`and(equals(body('${parseAction}')?['schemaVersion'],1),equals(body('${parseAction}')?['pageNumber'],variables('PageNumber')),equals(body('${parseAction}')?['version'],variables('PageVersion')),equals(body('${parseAction}')?['generation'],add(variables('RegistryGeneration'),1)),equals(body('${parseAction}')?['entryCount'],length(body('${parseAction}')?['entries'])),lessOrEquals(body('${parseAction}')?['entryCount'],100))`, { Registry_Set_Orphan_Version: ['Succeeded'] }),
    Registry_Filter_Invalid_Orphan_Entry_Page: { type: 'Query', inputs: { from: `@body('${parseAction}')?['entries']`, where: "@not(equals(item()?['pageNumber'],variables('PageNumber')))" }, runAfter: { Registry_Assert_Orphan_Identity: ['Succeeded'] } },
    Registry_Assert_Orphan_Entry_Pages: assertCondition("equals(length(body('Registry_Filter_Invalid_Orphan_Entry_Page')),0)", { Registry_Filter_Invalid_Orphan_Entry_Page: ['Succeeded'] }),
    Registry_Select_Existing_Keys: { type: 'Select', inputs: { from: "@variables('RegistryAllEntries')", select: { key: "@concat(item()?['mailbox'],'|',item()?['messageIdImmutable'],'|',item()?['attachmentIdImmutable'])" } }, runAfter: { Registry_Assert_Orphan_Entry_Pages: ['Succeeded'] } },
    Registry_Select_Orphan_Keys: { type: 'Select', inputs: { from: `@body('${parseAction}')?['entries']`, select: { key: "@concat(item()?['mailbox'],'|',item()?['messageIdImmutable'],'|',item()?['attachmentIdImmutable'])" } }, runAfter: { Registry_Assert_Orphan_Entry_Pages: ['Succeeded'] } },
    Registry_Combine_Orphan_Keys: compose("@union(body('Registry_Select_Existing_Keys'),body('Registry_Select_Orphan_Keys'))", { Registry_Select_Existing_Keys: ['Succeeded'], Registry_Select_Orphan_Keys: ['Succeeded'] }),
    Registry_Assert_Orphan_Keys_Unique: assertCondition("equals(length(outputs('Registry_Combine_Orphan_Keys')),add(variables('TotalEntryCount'),body('Registry_Parse_Orphan_Page')?['entryCount']))", { Registry_Combine_Orphan_Keys: ['Succeeded'] }),
    Registry_Set_Orphan_Entries: setVariable('RegistryEntries', `@body('${parseAction}')?['entries']`, { Registry_Assert_Orphan_Keys_Unique: ['Succeeded'] }),
    Registry_Combine_All_Entries_With_Orphan: compose("@union(variables('RegistryAllEntries'),body('Registry_Parse_Orphan_Page')?['entries'])", { Registry_Set_Orphan_Entries: ['Succeeded'] }),
    Registry_Set_All_Entries_With_Orphan: setVariable('RegistryAllEntries', "@outputs('Registry_Combine_All_Entries_With_Orphan')", { Registry_Combine_All_Entries_With_Orphan: ['Succeeded'] }),
    Registry_Add_Orphan_Total: setVariable('TotalEntryCount', "@add(variables('TotalEntryCount'),body('Registry_Parse_Orphan_Page')?['entryCount'])", { Registry_Set_All_Entries_With_Orphan: ['Succeeded'] }),
    Registry_Orphan_Filter_Replaced_Page: { type: 'Query', inputs: { from: "@variables('RegistryPages')", where: "@not(equals(item()?['pageNumber'],variables('PageNumber')))" }, runAfter: { Registry_Add_Orphan_Total: ['Succeeded'] } },
    Registry_Orphan_Set_Kept_Pages: setVariable('RegistryPages', "@body('Registry_Orphan_Filter_Replaced_Page')", { Registry_Orphan_Filter_Replaced_Page: ['Succeeded'] }),
    Registry_Orphan_Append_Page_Metadata: appendArray('RegistryPages', { pageNumber: "@variables('PageNumber')", version: "@variables('PageVersion')", generation: "@add(variables('RegistryGeneration'),1)", entryCount: `@body('${parseAction}')?['entryCount']`, fileName: "@last(split(variables('RegistryOrphanPath'),'/'))" }, { Registry_Orphan_Set_Kept_Pages: ['Succeeded'] }),
    Registry_Orphan_Set_Expected_Page_Count: setVariable('ExpectedPageCount', "@max(variables('ExpectedPageCount'),variables('PageNumber'))", { Registry_Orphan_Append_Page_Metadata: ['Succeeded'] }),
    Registry_Orphan_Set_Index_Name: setVariable('IndexFileName', "@concat('index_v',padLeft(string(add(variables('RegistryGeneration'),1)),6,'0'),'.json')", { Registry_Orphan_Set_Expected_Page_Count: ['Succeeded'] }),
    Registry_Orphan_Set_Index_Path: setVariable('RegistryIndexPath', "@concat('/email-automacao/_controle/registro/',variables('IndexFileName'))", { Registry_Orphan_Set_Index_Name: ['Succeeded'] }),
    Registry_Orphan_Set_Index_Probe_Path: setVariable('RegistryOrphanIndexPath', "@variables('RegistryIndexPath')", { Registry_Orphan_Set_Index_Path: ['Succeeded'] }),
    Registry_Orphan_Build_Index: compose({ schemaVersion: 1, generation: "@add(variables('RegistryGeneration'),1)", expectedPageCount: "@variables('ExpectedPageCount')", totalEntryCount: "@variables('TotalEntryCount')", pages: "@variables('RegistryPages')", updatedUtc: '@utcNow()' }, { Registry_Orphan_Set_Index_Probe_Path: ['Succeeded'] }),
    Registry_Orphan_Set_Index_Json: setVariable('RegistryIndexJson', "@string(outputs('Registry_Orphan_Build_Index'))", { Registry_Orphan_Build_Index: ['Succeeded'] }),
    Registry_Probe_Orphan_Index: bindAction(manifest, 'oneDriveGetMetadata', 'Registry_Probe_Orphan_Index', { Registry_Orphan_Set_Index_Json: ['Succeeded'] })[1],
    Registry_Read_Orphan_Index_Status: compose(`@${manifest.selectors.metadataStatusCode.replaceAll('{action}', 'Registry_Probe_Orphan_Index')}`, { Registry_Probe_Orphan_Index: ['Succeeded', 'Failed'] }),
    Registry_Orphan_Index_Route: {
      type: 'Switch', expression: "@string(outputs('Registry_Read_Orphan_Index_Status'))",
      cases: {
        '404': { case: '404', actions: { Registry_Orphan_Create_Index: bindAction(manifest, 'oneDriveCreateControlFile', 'OrphanAdopt_Create_Index')[1] } },
        '200': { case: '200', actions: { Registry_Orphan_Use_Existing_Index: compose('EXISTING_INDEX_VERSION_WILL_BE_VALIDATED') } }
      },
      default: { actions: { Registry_Orphan_Index_Status_Invalid: terminate('Failed', 'REGISTRY_ORPHAN_INDEX_STATUS_INVALID', 'Only exact 200 or 404 may classify the next immutable index version.') } },
      runAfter: { Registry_Read_Orphan_Index_Status: ['Succeeded'] }
    },
    Registry_Read_Orphan_Index: bindAction(manifest, 'oneDriveGetContent', 'OrphanAdopt_Read_Index', { Registry_Orphan_Index_Route: ['Succeeded'] })[1],
    Registry_Parse_Orphan_Index: parseJson(`@${manifest.selectors.controlFileJson.replaceAll('{action}', 'Registry_Read_Orphan_Index')}`, REGISTRY_INDEX_SCHEMA, { Registry_Read_Orphan_Index: ['Succeeded'] }),
    Registry_Assert_Orphan_Index: assertCondition(`and(equals(body('Registry_Parse_Orphan_Index')?['generation'],add(variables('RegistryGeneration'),1)),equals(body('Registry_Parse_Orphan_Index')?['expectedPageCount'],variables('ExpectedPageCount')),equals(body('Registry_Parse_Orphan_Index')?['totalEntryCount'],variables('TotalEntryCount')),equals(length(body('Registry_Parse_Orphan_Index')?['pages']),variables('ExpectedPageCount')),equals(string(body('Registry_Parse_Orphan_Index')?['pages']),string(variables('RegistryPages'))))`, { Registry_Parse_Orphan_Index: ['Succeeded'] }),
    Registry_Orphan_Get_Pointer_Metadata: bindAction(manifest, 'oneDriveGetMetadata', 'OrphanAdopt_Get_Pointer_Metadata', { Registry_Assert_Orphan_Index: ['Succeeded'] })[1],
    Registry_Orphan_Read_Pointer_Id: compose(`@${manifest.selectors.metadataFileId.replaceAll('{action}', 'Registry_Orphan_Get_Pointer_Metadata')}`, { Registry_Orphan_Get_Pointer_Metadata: ['Succeeded'] }),
    Registry_Orphan_Set_Pointer_Id: setVariable('CurrentPointerId', "@outputs('Registry_Orphan_Read_Pointer_Id')", { Registry_Orphan_Read_Pointer_Id: ['Succeeded'] }),
    Registry_Orphan_Build_Pointer: compose({ schemaVersion: 1, generation: "@add(variables('RegistryGeneration'),1)", indexFile: "@variables('IndexFileName')" }, { Registry_Orphan_Set_Pointer_Id: ['Succeeded'] }),
    Registry_Orphan_Set_Pointer_Json: setVariable('RegistryPointerJson', "@string(outputs('Registry_Orphan_Build_Pointer'))", { Registry_Orphan_Build_Pointer: ['Succeeded'] }),
    Registry_Orphan_Update_Pointer: bindAction(manifest, 'oneDriveUpdateControlFile', 'OrphanAdopt_Update_Pointer', { Registry_Orphan_Set_Pointer_Json: ['Succeeded'] })[1],
    Registry_Orphan_Read_Pointer: bindAction(manifest, 'oneDriveGetContent', 'OrphanAdopt_Read_Pointer', { Registry_Orphan_Update_Pointer: ['Succeeded'] })[1],
    Registry_Orphan_Parse_Pointer: parseJson(`@${manifest.selectors.controlFileJson.replaceAll('{action}', 'Registry_Orphan_Read_Pointer')}`, REGISTRY_POINTER_SCHEMA, { Registry_Orphan_Read_Pointer: ['Succeeded'] }),
    Registry_Orphan_Assert_Pointer: assertCondition("and(equals(body('Registry_Orphan_Parse_Pointer')?['generation'],add(variables('RegistryGeneration'),1)),equals(body('Registry_Orphan_Parse_Pointer')?['indexFile'],variables('IndexFileName')))" , { Registry_Orphan_Parse_Pointer: ['Succeeded'] }),
    Registry_Orphan_Set_Generation: setVariable('RegistryGeneration', "@add(variables('RegistryGeneration'),1)", { Registry_Orphan_Assert_Pointer: ['Succeeded'] })
  };
  return actions;
}

function historyAttachmentProcessor(manifest) {
  const itemRef = "items('History_For_Each_Attachment')";
  const typeExpr = selectorExpression(manifest, 'attachmentType', { item: 'History_For_Each_Attachment' });
  const attachmentIdExpr = selectorExpression(manifest, 'immutableAttachmentId', { item: 'History_For_Each_Attachment' });
  const fileSource = {
    History_Get_File_Attachment: bindAction(manifest, 'graphGetFileAttachment', 'History_Get_File_Attachment')[1],
    History_Read_Source_Canonical: compose(`@${manifest.selectors.fileContentBase64.replaceAll('{action}', 'History_Get_File_Attachment')}`, { History_Get_File_Attachment: ['Succeeded'] }),
    History_Set_Source_Canonical: setVariable('SrcCanonical', "@outputs('History_Read_Source_Canonical')", { History_Read_Source_Canonical: ['Succeeded'] }),
    History_Set_Source_Ready: setVariable('SourceReady', "@equals(base64(base64ToBinary(variables('SrcCanonical'))),variables('SrcCanonical'))", { History_Set_Source_Canonical: ['Succeeded'] })
  };
  const itemSource = manifest.probes.itemAttachmentMime === 'PASS' ? {
    History_Get_Item_Mime: bindAction(manifest, 'graphGetItemAttachment', 'History_Get_Item_Attachment')[1],
    History_Read_Item_Mime: compose(`@${manifest.selectors.itemMimeBase64.replaceAll('{action}', 'History_Get_Item_Mime')}`, { History_Get_Item_Mime: ['Succeeded'] }),
    History_Set_Item_Source: setVariable('SrcCanonical', "@outputs('History_Read_Item_Mime')", { History_Read_Item_Mime: ['Succeeded'] }),
    History_Set_Item_Source_Ready: setVariable('SourceReady', "@equals(base64(base64ToBinary(variables('SrcCanonical'))),variables('SrcCanonical'))", { History_Set_Item_Source: ['Succeeded'] })
  } : {
    History_Mark_Item_Unresolved: setVariable('UnresolvedCount', "@add(variables('UnresolvedCount'),1)"),
    History_Mark_Item_Source_Not_Ready: setVariable('SourceReady', false, { History_Mark_Item_Unresolved: ['Succeeded'] })
  };
  const commonDestination = {
    History_Create_File: bindAction(manifest, 'oneDriveCreateFile', 'History_Create_File')[1],
    History_Readback_Target: bindAction(manifest, 'oneDriveGetContent', 'History_Readback_Target', { History_Create_File: ['Succeeded'] })[1],
    History_Read_Target_Canonical: compose(`@${manifest.selectors.destinationBinaryBase64.replaceAll('{action}', 'History_Readback_Target')}`, { History_Readback_Target: ['Succeeded'] }),
    History_Byte_Compare: compose("@and(equals(length(variables('SrcCanonical')),length(outputs('History_Read_Target_Canonical'))),contains(outputs('History_Read_Target_Canonical'),variables('SrcCanonical')))" , { History_Read_Target_Canonical: ['Succeeded'] }),
    History_Complete_After_Byte_Compare: condition("@equals(outputs('History_Byte_Compare'),true)", {
        History_Build_Complete_Record: compose({ mailbox: 'usuario@exemplo.com.br', messageIdImmutable: "@variables('MessageId')", attachmentIdImmutable: "@variables('AttachmentId')", pageNumber: "@variables('PageNumber')", state: 'Complete', targetName: "@variables('TargetName')", originalName: "@variables('OriginalName')", contentType: "@variables('ContentType')", sizeBytes: "@variables('SizeBytes')", isInline: "@variables('IsInline')", contentId: "@variables('ContentId')", byteVerification: 'VERIFIED', updatedUtc: '@utcNow()', result: 'READBACK_BYTES_MATCH' }),
        History_Filter_Pending_From_Page: { type: 'Query', inputs: { from: "@variables('RegistryEntries')", where: "@not(and(and(equals(length(item()?['mailbox']),length('usuario@exemplo.com.br')),contains(item()?['mailbox'],'usuario@exemplo.com.br')),and(equals(length(item()?['messageIdImmutable']),length(variables('MessageId'))),contains(item()?['messageIdImmutable'],variables('MessageId'))),and(equals(length(item()?['attachmentIdImmutable']),length(variables('AttachmentId'))),contains(item()?['attachmentIdImmutable'],variables('AttachmentId')))))" }, runAfter: { History_Build_Complete_Record: ['Succeeded'] } },
        History_Set_Entries_Without_Pending: setVariable('RegistryEntries', "@body('History_Filter_Pending_From_Page')", { History_Filter_Pending_From_Page: ['Succeeded'] }),
        History_Append_Complete_Record: appendArray('RegistryEntries', "@outputs('History_Build_Complete_Record')", { History_Set_Entries_Without_Pending: ['Succeeded'] }),
        ...registryCommitScope(manifest, 'Complete', { History_Append_Complete_Record: ['Succeeded'] }, true),
        History_Filter_Complete_From_Lookup: { type: 'Query', inputs: { from: "@variables('RegistryAllEntries')", where: "@not(and(and(equals(length(item()?['mailbox']),length('usuario@exemplo.com.br')),contains(item()?['mailbox'],'usuario@exemplo.com.br')),and(equals(length(item()?['messageIdImmutable']),length(variables('MessageId'))),contains(item()?['messageIdImmutable'],variables('MessageId'))),and(equals(length(item()?['attachmentIdImmutable']),length(variables('AttachmentId'))),contains(item()?['attachmentIdImmutable'],variables('AttachmentId')))))" }, runAfter: { Registry_Complete_Advance_Registry_Generation: ['Succeeded'] } },
        History_Set_Lookup_Without_Pending: setVariable('RegistryAllEntries', "@body('History_Filter_Complete_From_Lookup')", { History_Filter_Complete_From_Lookup: ['Succeeded'] }),
        History_Append_Complete_To_Lookup: appendArray('RegistryAllEntries', "@outputs('History_Build_Complete_Record')", { History_Set_Lookup_Without_Pending: ['Succeeded'] }),
        History_Increment_Saved: setVariable('SavedCount', "@add(variables('SavedCount'),1)", { History_Append_Complete_To_Lookup: ['Succeeded'] }),
        History_Increment_Bytes: setVariable('BytesCopied', "@add(variables('BytesCopied'),variables('SizeBytes'))", { History_Increment_Saved: ['Succeeded'] })
      }, {
        History_Keep_Pending_On_Mismatch: scope({
          History_Increment_Pending: setVariable('PendingCount', "@add(variables('PendingCount'),1)"),
          History_Increment_Error: setVariable('WindowRunErrorCount', "@add(variables('WindowRunErrorCount'),1)", { History_Increment_Pending: ['Succeeded'] })
        })
    }, { History_Byte_Compare: ['Succeeded'] })
  };
  const pendingVerification = renameActionTree(clone(commonDestination), 'History_Pending');
  delete pendingVerification.History_Pending_Create_File;
  pendingVerification.History_Pending_Readback_Target.runAfter = { History_Pending_Target_Status_Valid: ['Succeeded'] };
  const pendingRecovery = {
    History_Pending_Find_Page_Metadata: { type: 'Query', inputs: { from: "@variables('RegistryPages')", where: "@equals(item()?['pageNumber'],first(body('History_Find_Exact_Registry_Key'))?['pageNumber'])" }, runAfter: {} },
    History_Pending_Assert_Page_Metadata: assertCondition("equals(length(body('History_Pending_Find_Page_Metadata')),1)", { History_Pending_Find_Page_Metadata: ['Succeeded'] }),
    History_Pending_Set_Page_Number: setVariable('PageNumber', "@first(body('History_Find_Exact_Registry_Key'))?['pageNumber']", { History_Pending_Assert_Page_Metadata: ['Succeeded'] }),
    History_Pending_Set_Page_Version: setVariable('PageVersion', "@first(body('History_Pending_Find_Page_Metadata'))?['version']", { History_Pending_Set_Page_Number: ['Succeeded'] }),
    History_Pending_Set_Page_Path: setVariable('RegistryPagePath', "@concat('/email-automacao/_controle/registro/',first(body('History_Pending_Find_Page_Metadata'))?['fileName'])", { History_Pending_Set_Page_Version: ['Succeeded'] }),
    History_Pending_Read_Original_Page: bindAction(manifest, 'oneDriveGetContent', 'History_Pending_Read_Original_Page', { History_Pending_Set_Page_Path: ['Succeeded'] })[1],
    History_Pending_Parse_Original_Page: parseJson(`@${manifest.selectors.controlFileJson.replaceAll('{action}', 'History_Pending_Read_Original_Page')}`, REGISTRY_PAGE_SCHEMA, { History_Pending_Read_Original_Page: ['Succeeded'] }),
    History_Pending_Assert_Original_Page: assertCondition("and(equals(body('History_Pending_Parse_Original_Page')?['pageNumber'],variables('PageNumber')),equals(body('History_Pending_Parse_Original_Page')?['version'],variables('PageVersion')),equals(body('History_Pending_Parse_Original_Page')?['generation'],first(body('History_Pending_Find_Page_Metadata'))?['generation']),equals(body('History_Pending_Parse_Original_Page')?['entryCount'],length(body('History_Pending_Parse_Original_Page')?['entries'])))", { History_Pending_Parse_Original_Page: ['Succeeded'] }),
    History_Pending_Find_Record_In_Original_Page: { type: 'Query', inputs: { from: "@body('History_Pending_Parse_Original_Page')?['entries']", where: "@and(and(equals(item()?['mailbox'],'usuario@exemplo.com.br'),equals(item()?['messageIdImmutable'],variables('MessageId'))),and(equals(item()?['attachmentIdImmutable'],variables('AttachmentId')),equals(item()?['state'],'Pending')))" }, runAfter: { History_Pending_Assert_Original_Page: ['Succeeded'] } },
    History_Pending_Assert_Record_In_Original_Page: assertCondition("equals(length(body('History_Pending_Find_Record_In_Original_Page')),1)", { History_Pending_Find_Record_In_Original_Page: ['Succeeded'] }),
    History_Pending_Set_Original_Target_Name: setVariable('TargetName', "@first(body('History_Pending_Find_Record_In_Original_Page'))?['targetName']", { History_Pending_Assert_Record_In_Original_Page: ['Succeeded'] }),
    History_Pending_Load_Original_Page_Entries: setVariable('RegistryEntries', "@body('History_Pending_Parse_Original_Page')?['entries']", { History_Pending_Set_Original_Target_Name: ['Succeeded'] }),
    History_Pending_Clear_Source: setVariable('SrcCanonical', '', { History_Pending_Load_Original_Page_Entries: ['Succeeded'] }),
    History_Pending_Clear_Source_Ready: setVariable('SourceReady', false, { History_Pending_Clear_Source: ['Succeeded'] }),
    History_Pending_Attachment_Type_Route: {
      type: 'Switch', expression: "@variables('AttachmentType')",
      cases: {
        '#microsoft.graph.fileAttachment': { case: '#microsoft.graph.fileAttachment', actions: renameActionTree(clone(fileSource), 'History_Pending') },
        ...(manifest.probes.itemAttachmentMime === 'PASS' ? { '#microsoft.graph.itemAttachment': { case: '#microsoft.graph.itemAttachment', actions: renameActionTree(clone(itemSource), 'History_Pending') } } : {})
      },
      default: { actions: { History_Pending_Mark_Unresolved: setVariable('UnresolvedCount', "@add(variables('UnresolvedCount'),1)"), History_Pending_Set_Source_Not_Ready: setVariable('SourceReady', false, { History_Pending_Mark_Unresolved: ['Succeeded'] }) } },
      runAfter: { History_Pending_Clear_Source_Ready: ['Succeeded'] }
    },
    History_Pending_Assert_Source_Ready: assertCondition("equals(variables('SourceReady'),true)", { History_Pending_Attachment_Type_Route: ['Succeeded'] }),
    History_Pending_Probe_Target: bindAction(manifest, 'oneDriveGetMetadata', 'History_Pending_Probe_Target', { History_Pending_Assert_Source_Ready: ['Succeeded'] })[1],
    History_Pending_Target_Status: compose(`@${manifest.selectors.metadataStatusCode.replaceAll('{action}', 'History_Pending_Probe_Target')}`, { History_Pending_Probe_Target: ['Succeeded', 'Failed'] }),
    History_Pending_Create_Only_When_Missing: condition("@equals(string(outputs('History_Pending_Target_Status')),'404')", {
      History_Pending_Create_File: bindAction(manifest, 'oneDriveCreateFile', 'History_Pending_Create_File')[1]
    }, {
      History_Pending_Existing_Target_Kept: compose('EXISTING_RESERVED_TARGET_WILL_ONLY_BE_READ')
    }, { History_Pending_Target_Status: ['Succeeded'] }),
    History_Pending_Target_Status_Valid: assertCondition("or(equals(string(outputs('History_Pending_Target_Status')),'200'),equals(string(outputs('History_Pending_Target_Status')),'404'))", { History_Pending_Create_Only_When_Missing: ['Succeeded'] }),
    ...pendingVerification,
    History_Pending_Find_Latest_Page_Metadata: { type: 'Query', inputs: { from: "@variables('RegistryPages')", where: "@equals(item()?['pageNumber'],variables('ExpectedPageCount'))" }, runAfter: { History_Pending_Complete_After_Byte_Compare: ['Succeeded'] } },
    History_Pending_Assert_Latest_Page_Metadata: assertCondition("equals(length(body('History_Pending_Find_Latest_Page_Metadata')),1)", { History_Pending_Find_Latest_Page_Metadata: ['Succeeded'] }),
    History_Pending_Find_Latest_Page_Entries: { type: 'Query', inputs: { from: "@variables('RegistryAllEntries')", where: "@equals(item()?['pageNumber'],variables('ExpectedPageCount'))" }, runAfter: { History_Pending_Assert_Latest_Page_Metadata: ['Succeeded'] } },
    History_Pending_Assert_Latest_Page_Entries: assertCondition("equals(length(body('History_Pending_Find_Latest_Page_Entries')),first(body('History_Pending_Find_Latest_Page_Metadata'))?['entryCount'])", { History_Pending_Find_Latest_Page_Entries: ['Succeeded'] }),
    History_Pending_Restore_Latest_Page_Entries: setVariable('RegistryEntries', "@body('History_Pending_Find_Latest_Page_Entries')", { History_Pending_Assert_Latest_Page_Entries: ['Succeeded'] }),
    History_Pending_Restore_Latest_Page_Number: setVariable('PageNumber', "@variables('ExpectedPageCount')", { History_Pending_Restore_Latest_Page_Entries: ['Succeeded'] }),
    History_Pending_Restore_Latest_Page_Version: setVariable('PageVersion', "@first(body('History_Pending_Find_Latest_Page_Metadata'))?['version']", { History_Pending_Restore_Latest_Page_Number: ['Succeeded'] })
  };
  const dedup = {
    History_Find_Exact_Registry_Key: {
      type: 'Query', inputs: {
        from: "@variables('RegistryAllEntries')",
        where: "@and(and(equals(length(item()?['mailbox']),length('usuario@exemplo.com.br')),contains(item()?['mailbox'],'usuario@exemplo.com.br')),and(equals(length(item()?['messageIdImmutable']),length(variables('MessageId'))),contains(item()?['messageIdImmutable'],variables('MessageId'))),and(equals(length(item()?['attachmentIdImmutable']),length(variables('AttachmentId'))),contains(item()?['attachmentIdImmutable'],variables('AttachmentId'))))"
      }, runAfter: { History_Set_Target_Name: ['Succeeded'] }
    },
    History_If_New_Key: condition("@and(equals(length(body('History_Find_Exact_Registry_Key')),0),empty(variables('FatalCode')))", {
      History_Select_Page_For_Pending: condition("@or(equals(variables('ExpectedPageCount'),0),greaterOrEquals(length(variables('RegistryEntries')),100))", {
        History_Select_New_Page: scope({
          History_Set_New_Page_Number: setVariable('PageNumber', "@add(variables('ExpectedPageCount'),1)"),
          History_Set_New_Page_Version: setVariable('PageVersion', 1, { History_Set_New_Page_Number: ['Succeeded'] }),
          History_Clear_New_Page_Entries: setVariable('RegistryEntries', [], { History_Set_New_Page_Version: ['Succeeded'] })
        })
      }, {
        History_Select_Current_Page: scope({
          History_Set_Current_Page_Number: setVariable('PageNumber', "@variables('ExpectedPageCount')"),
          History_Set_Next_Page_Version: setVariable('PageVersion', "@add(variables('PageVersion'),1)", { History_Set_Current_Page_Number: ['Succeeded'] })
        })
      }),
      History_Build_Pending_Record: compose({ mailbox: 'usuario@exemplo.com.br', messageIdImmutable: "@variables('MessageId')", attachmentIdImmutable: "@variables('AttachmentId')", pageNumber: "@variables('PageNumber')", state: 'Pending', targetName: "@variables('TargetName')", originalName: "@variables('OriginalName')", contentType: "@variables('ContentType')", sizeBytes: "@variables('SizeBytes')", isInline: "@variables('IsInline')", contentId: "@variables('ContentId')", byteVerification: 'NOT_CHECKED', updatedUtc: '@utcNow()', result: 'PENDING_BEFORE_UPLOAD' }, { History_Select_Page_For_Pending: ['Succeeded'] }),
      History_Set_Pending_Record: appendArray('RegistryEntries', "@outputs('History_Build_Pending_Record')", { History_Build_Pending_Record: ['Succeeded'] }),
      ...registryCommitScope(manifest, 'Pending', { History_Set_Pending_Record: ['Succeeded'] }, true),
      History_Append_Pending_To_Lookup: appendArray('RegistryAllEntries', "@outputs('History_Build_Pending_Record')", { Registry_Pending_Advance_Registry_Generation: ['Succeeded'] }),
      History_Set_Source_Not_Ready: setVariable('SourceReady', false, { History_Append_Pending_To_Lookup: ['Succeeded'] }),
      History_Attachment_Type_Route: {
        type: 'Switch', expression: "@variables('AttachmentType')",
        cases: {
          '#microsoft.graph.fileAttachment': { case: '#microsoft.graph.fileAttachment', actions: fileSource },
          ...(manifest.probes.itemAttachmentMime === 'PASS' ? { '#microsoft.graph.itemAttachment': { case: '#microsoft.graph.itemAttachment', actions: itemSource } } : {})
        },
        default: { actions: { History_Mark_Reference_Unresolved: setVariable('UnresolvedCount', "@add(variables('UnresolvedCount'),1)"), History_Set_Reference_Source_Not_Ready: setVariable('SourceReady', false, { History_Mark_Reference_Unresolved: ['Succeeded'] }) } },
        runAfter: { History_Set_Source_Not_Ready: ['Succeeded'] }
      },
      History_If_Source_Ready: condition("@equals(variables('SourceReady'),true)", commonDestination, {
        History_No_Binary_Source: assertCondition("equals(variables('SourceReady'),true)")
      }, { History_Attachment_Type_Route: ['Succeeded'] })
    }, {
      History_Existing_Complete_Skip: condition("@equals(first(body('History_Find_Exact_Registry_Key'))?['state'],'Complete')", {
          History_Increment_Skipped: setVariable('SkippedCount', "@add(variables('SkippedCount'),1)")
        }, pendingRecovery)
    }, { History_Find_Exact_Registry_Key: ['Succeeded'] })
  };
  return {
    History_Set_Target_Name: setVariable('TargetName', "@concat(substring(guid(),0,8),'_',substring(replace(replace(replace(replace(variables('OriginalName'),'/','_'),'\\','_'),':','_'),'|','_'),0,min(length(variables('OriginalName')),64)))"),
    ...dedup
  };
}

function historyMessagesLoop(manifest) {
  const messageItemsExpr = selectorExpression(manifest, 'messageCollection', { action: 'History_List_Messages' });
  const attachmentItemsExpr = selectorExpression(manifest, 'attachmentCollection', { action: 'History_List_Attachments' });
  const attachmentNextExpr = selectorExpression(manifest, 'nextLink', { action: 'History_List_Attachments' });
  const messageNextExpr = selectorExpression(manifest, 'nextLink', { action: 'History_List_Messages' });
  const attachmentLoop = until("@empty(variables('NextLinkAnexos'))", {
    History_List_Attachments: bindAction(manifest, 'graphListAttachments', 'History_List_Attachments')[1],
    History_Attachments_Array: compose(attachmentItemsExpr, { History_List_Attachments: ['Succeeded'] }),
    History_For_Each_Attachment: foreach("@outputs('History_Attachments_Array')", historyAttachmentProcessor(manifest), { History_Attachments_Array: ['Succeeded'] }),
    History_Attachment_NextLink: compose(`@coalesce(${attachmentNextExpr.slice(1)},'')`, { History_For_Each_Attachment: ['Succeeded'] }),
    History_Commit_Attachment_NextLink: setVariable('NextLinkAnexos', "@outputs('History_Attachment_NextLink')", { History_Attachment_NextLink: ['Succeeded'] })
  }, { History_Set_Initial_Attachment_Link: ['Succeeded'] }, { count: 1000, timeout: 'PT1H' });
  const processMessages = foreach(`@${messageItemsExpr.slice(1)}`, {
    History_Set_Initial_Attachment_Link: setVariable('NextLinkAnexos', "@concat('https://graph.microsoft.com/v1.0/me/messages/',uriComponent(variables('MessageId')),'/attachments?$select=id,name,contentType,size,isInline,contentId')"),
    History_Process_Attachment_Pages: attachmentLoop
  }, { History_Messages_Array: ['Succeeded'] });
  return until("@or(empty(variables('NextLinkMensagens')),not(empty(variables('FatalCode'))))", {
    History_List_Messages: bindAction(manifest, 'graphListMessagesHistory', 'History_List_Messages')[1],
    History_Messages_Array: compose(messageItemsExpr, { History_List_Messages: ['Succeeded'] }),
    History_For_Each_Message: processMessages,
    History_Page_Completion_Gate: condition("@and(equals(variables('WindowRunErrorCount'),0),equals(variables('PendingCount'),0),equals(variables('UnresolvedCount'),0),equals(variables('RegistryBlocked'),false),empty(variables('FatalCode')))", {
      History_Page_Complete: compose('PAGE_ATTACHMENTS_VERIFIED')
    }, {
      History_Page_Stop: setVariable('FatalCode', 'HISTORY_PAGE_INCOMPLETE'),
      History_Page_Stop_Message: setVariable('FatalMessage', 'Do not advance the historical cursor when an attachment is Pending, unresolved, or failed.', { History_Page_Stop: ['Succeeded'] })
    }, { History_For_Each_Message: ['Succeeded'] }),
    History_Follow_NextLink: compose(`@if(empty(variables('FatalCode')),coalesce(${messageNextExpr.slice(1)},''),variables('NextLinkMensagens'))`, { History_Page_Completion_Gate: ['Succeeded'] }),
    History_Commit_Message_NextLink: setVariable('NextLinkMensagens', "@outputs('History_Follow_NextLink')", { History_Follow_NextLink: ['Succeeded'] }),
    History_Set_Persisted_Cursor: setVariable('HistoryNextLink', "@variables('NextLinkMensagens')", { History_Commit_Message_NextLink: ['Succeeded'] }),
    History_Page_Commit_State: continuousStateCommitScope(manifest, 'History_Page', { History_Set_Persisted_Cursor: ['Succeeded'] }),
  }, {}, { count: 250, timeout: 'PT1H' });
}

export function renameActionTree(rootAction, prefix) {
  const names = new Map();
  const collect = actions => {
    for (const [name, action] of Object.entries(actions ?? {})) {
      if (name.startsWith('History_')) names.set(name, `${prefix}_${name.slice('History_'.length)}`);
      else if (name.startsWith('Registry_')) names.set(name, `${prefix}_${name}`);
      collect(action.actions); collect(action.else?.actions);
      for (const branch of Object.values(action.cases ?? {})) collect(branch.actions);
      collect(action.default?.actions);
    }
  };
  const roots = isObject(rootAction) && rootAction.type ? { Root: rootAction } : rootAction;
  collect(roots);
  const renameStringRefs = value => typeof value === 'string'
    ? value.replace(/\b(body|outputs|actions|items)\('([^']+)'\)/g, (whole, fn, name) => `${fn}('${names.get(name) ?? name}')`)
    : value;
  const rewriteNestedStrings = value => {
    if (typeof value === 'string') return renameStringRefs(value);
    if (Array.isArray(value)) return value.map(rewriteNestedStrings);
    if (isObject(value)) return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, rewriteNestedStrings(child)]));
    return value;
  };
  const visit = action => {
    for (const key of ['actions']) {
      if (action[key]) {
        const renamed = {};
        for (const [name, child] of Object.entries(action[key])) renamed[names.get(name) ?? name] = visit(child);
        action[key] = renamed;
      }
    }
    if (action.else?.actions) {
      const renamed = {};
      for (const [name, child] of Object.entries(action.else.actions)) renamed[names.get(name) ?? name] = visit(child);
      action.else.actions = renamed;
    }
    if (action.cases) for (const branch of Object.values(action.cases)) {
      const renamed = {};
      for (const [name, child] of Object.entries(branch.actions ?? {})) renamed[names.get(name) ?? name] = visit(child);
      branch.actions = renamed;
    }
    if (action.default?.actions) {
      const renamed = {};
      for (const [name, child] of Object.entries(action.default.actions)) renamed[names.get(name) ?? name] = visit(child);
      action.default.actions = renamed;
    }
    if (action.runAfter) action.runAfter = Object.fromEntries(Object.entries(action.runAfter).map(([name, states]) => [names.get(name) ?? name, states]));
    for (const [key, value] of Object.entries(action)) {
      if (key === 'actions' || key === 'else' || key === 'runAfter' || key === 'cases' || key === 'default') continue;
      action[key] = rewriteNestedStrings(value);
    }
    return action;
  };
  if (rootAction.type) return visit(rootAction);
  const renamed = {};
  for (const [name, action] of Object.entries(rootAction)) renamed[names.get(name) ?? name] = visit(action);
  return renamed;
}

function processMessagesFromArray(manifest, prefix, arrayVariable, nextLinkVariable, runAfter = {}) {
  const attachmentItems = selectorExpression(manifest, 'attachmentCollection', { action: 'History_List_Attachments' });
  const attachmentNextLink = selectorExpression(manifest, 'nextLink', { action: 'History_List_Attachments' });
  const attachmentLoop = until("@empty(variables('NextLinkAnexos'))", {
    History_List_Attachments: bindAction(manifest, 'graphListAttachments', 'History_List_Attachments')[1],
    History_Attachments_Array: compose(attachmentItems, { History_List_Attachments: ['Succeeded'] }),
    History_For_Each_Attachment: foreach("@outputs('History_Attachments_Array')", historyAttachmentProcessor(manifest), { History_Attachments_Array: ['Succeeded'] }),
    History_Attachment_NextLink: compose(`@coalesce(${attachmentNextLink.slice(1)},'')`, { History_For_Each_Attachment: ['Succeeded'] }),
    History_Commit_Attachment_NextLink: setVariable('NextLinkAnexos', "@outputs('History_Attachment_NextLink')", { History_Attachment_NextLink: ['Succeeded'] })
  }, { History_Set_Initial_Attachment_Link: ['Succeeded'] }, { count: 1000, timeout: 'PT1H' });
  const actionTree = {
    History_For_Each_Message: foreach(`@variables('${arrayVariable}')`, {
      History_Set_Initial_Attachment_Link: setVariable('NextLinkAnexos', "@concat('https://graph.microsoft.com/v1.0/me/messages/',uriComponent(variables('MessageId')),'/attachments?$select=id,name,contentType,size,isInline,contentId')"),
      History_Process_Attachment_Pages: attachmentLoop
    })
  };
  const renamed = renameActionTree(actionTree, prefix);
  const loop = renamed[`${prefix}_For_Each_Message`];
  loop.runAfter = runAfter;
  return loop;
}

function registryValidationScope(manifest, prior = {}) {
  const root = '/email-automacao/_controle/registro';
  return scope({
    Registry_Probe_Index_Pointer: bindAction(manifest, 'oneDriveGetMetadata', 'Registry_Probe_Index_Pointer')[1],
    Registry_Read_Index_Status: compose(`@${manifest.selectors.metadataStatusCode.replaceAll('{action}', 'Registry_Probe_Index_Pointer')}`, { Registry_Probe_Index_Pointer: ['Succeeded', 'Failed'] }),
    Registry_Probe_Bootstrap_Marker: bindAction(manifest, 'oneDriveGetMetadata', 'Registry_Probe_Bootstrap_Marker', { Registry_Read_Index_Status: ['Succeeded'] })[1],
    Registry_Read_Bootstrap_Marker_Status: compose(`@${manifest.selectors.metadataStatusCode.replaceAll('{action}', 'Registry_Probe_Bootstrap_Marker')}`, { Registry_Probe_Bootstrap_Marker: ['Succeeded', 'Failed'] }),
    Registry_Validate_Index_Pointer_Status: condition("@or(equals(string(outputs('Registry_Read_Index_Status')),'200'),equals(string(outputs('Registry_Read_Index_Status')),'404'))", {
      Registry_Index_Pointer_Status_Allowed: compose('POINTER_STATUS_OBSERVED')
    }, {
      Registry_Index_Pointer_Status_Fail: terminate('Failed', 'REGISTRY_POINTER_STATUS_INVALID', 'Only an observed 200 pointer or exact observed 404 may choose the load/bootstrap branch.')
    }, { Registry_Read_Bootstrap_Marker_Status: ['Succeeded'] }),
    Registry_Bootstrap_If_Pointer_Missing: condition("@equals(string(outputs('Registry_Read_Index_Status')),'404')", {
      Registry_Bootstrap_Marker_Gate: condition("@and(equals(string(outputs('Registry_Read_Bootstrap_Marker_Status')),'404'),equals(true,true))", {
        Registry_Build_Empty_Index: compose({ schemaVersion: 1, generation: 0, expectedPageCount: 0, totalEntryCount: 0, pages: [], updatedUtc: '@utcNow()' }),
        Registry_Set_Empty_Index_Json: setVariable('RegistryIndexJson', "@string(outputs('Registry_Build_Empty_Index'))", { Registry_Build_Empty_Index: ['Succeeded'] }),
        Registry_Bootstrap_Create_Index: bindAction(manifest, 'oneDriveCreateControlFile', 'Registry_Bootstrap_Create_Index', { Registry_Set_Empty_Index_Json: ['Succeeded'] })[1],
        Registry_Bootstrap_Read_Index: bindAction(manifest, 'oneDriveGetContent', 'Registry_Bootstrap_Read_Index', { Registry_Bootstrap_Create_Index: ['Succeeded'] })[1],
        Registry_Bootstrap_Parse_Index: parseJson(`@${manifest.selectors.controlFileJson.replaceAll('{action}', 'Registry_Bootstrap_Read_Index')}`, REGISTRY_INDEX_SCHEMA, { Registry_Bootstrap_Read_Index: ['Succeeded'] }),
        Registry_Bootstrap_Assert_Index: assertCondition("and(equals(body('Registry_Bootstrap_Parse_Index')?['generation'],0),equals(body('Registry_Bootstrap_Parse_Index')?['expectedPageCount'],0),equals(body('Registry_Bootstrap_Parse_Index')?['totalEntryCount'],0),equals(length(body('Registry_Bootstrap_Parse_Index')?['pages']),0))", { Registry_Bootstrap_Parse_Index: ['Succeeded'] }),
        Registry_Bootstrap_Build_Pointer: compose({ schemaVersion: 1, generation: 0, indexFile: 'index_v000000.json' }, { Registry_Bootstrap_Assert_Index: ['Succeeded'] }),
        Registry_Bootstrap_Set_Pointer_Json: setVariable('RegistryPointerJson', "@string(outputs('Registry_Bootstrap_Build_Pointer'))", { Registry_Bootstrap_Build_Pointer: ['Succeeded'] }),
        Registry_Bootstrap_Create_Pointer: bindAction(manifest, 'oneDriveCreateControlFile', 'Registry_Bootstrap_Create_Pointer', { Registry_Bootstrap_Set_Pointer_Json: ['Succeeded'] })[1],
        Registry_Bootstrap_Read_Pointer: bindAction(manifest, 'oneDriveGetContent', 'Registry_Bootstrap_Read_Pointer', { Registry_Bootstrap_Create_Pointer: ['Succeeded'] })[1],
        Registry_Bootstrap_Parse_Pointer: parseJson(`@${manifest.selectors.controlFileJson.replaceAll('{action}', 'Registry_Bootstrap_Read_Pointer')}`, REGISTRY_POINTER_SCHEMA, { Registry_Bootstrap_Read_Pointer: ['Succeeded'] }),
        Registry_Bootstrap_Assert_Pointer: assertCondition("and(equals(body('Registry_Bootstrap_Parse_Pointer')?['generation'],0),equals(body('Registry_Bootstrap_Parse_Pointer')?['indexFile'],'index_v000000.json'))", { Registry_Bootstrap_Parse_Pointer: ['Succeeded'] }),
        Registry_Bootstrap_Create_Marker: bindAction(manifest, 'oneDriveCreateControlFile', 'Registry_Bootstrap_Create_Marker', { Registry_Bootstrap_Assert_Pointer: ['Succeeded'] })[1]
      }, {
        Registry_Bootstrap_Marker_Conflict: terminate('Failed', 'REGISTRY_BOOTSTRAP_NOT_CLEAN', 'A bootstrap marker already exists while the current pointer is missing; prior versions must be reconciled, never reset.')
      })
    }, { Registry_Use_Existing_Pointer: compose('LOAD_EXISTING_POINTER') }, { Registry_Validate_Index_Pointer_Status: ['Succeeded'], Registry_Read_Bootstrap_Marker_Status: ['Succeeded'] }),
    Registry_Read_Index_Pointer: bindAction(manifest, 'oneDriveGetContent', 'Registry_Read_Index_Pointer', { Registry_Bootstrap_If_Pointer_Missing: ['Succeeded'] })[1],
    Registry_Parse_Current_Pointer: parseJson(`@${manifest.selectors.controlFileJson.replaceAll('{action}', 'Registry_Read_Index_Pointer')}`, REGISTRY_POINTER_SCHEMA, { Registry_Read_Index_Pointer: ['Succeeded'] }),
    Registry_Set_Generation: setVariable('RegistryGeneration', "@body('Registry_Parse_Current_Pointer')?['generation']", { Registry_Parse_Current_Pointer: ['Succeeded'] }),
    Registry_Set_Index_Path: setVariable('RegistryIndexPath', `@concat('${root}/',body('Registry_Parse_Current_Pointer')?['indexFile'])`, { Registry_Set_Generation: ['Succeeded'] }),
    Registry_Read_Index: bindAction(manifest, 'oneDriveGetContent', 'Registry_Read_Index', { Registry_Set_Index_Path: ['Succeeded'] })[1],
    Registry_Parse_Index: parseJson(`@${manifest.selectors.controlFileJson.replaceAll('{action}', 'Registry_Read_Index')}`, REGISTRY_INDEX_SCHEMA, { Registry_Read_Index: ['Succeeded'] }),
    Registry_Verify_Index_Pointer: condition("@and(equals(body('Registry_Parse_Index')?['generation'],variables('RegistryGeneration')),equals(body('Registry_Parse_Index')?['expectedPageCount'],length(body('Registry_Parse_Index')?['pages'])))", {
      Registry_Index_Confirmed: compose('INDEX_POINTER_AND_COUNTS_MATCH')
    }, {
      Registry_Index_Fail: terminate('Failed', 'REGISTRY_INDEX_INVALID', 'Current pointer and immutable index disagree or declared page count is incomplete.')
    }, { Registry_Parse_Index: ['Succeeded'] }),
    Registry_Set_Expected_Page_Count: setVariable('ExpectedPageCount', "@body('Registry_Parse_Index')?['expectedPageCount']", { Registry_Verify_Index_Pointer: ['Succeeded'] }),
    Registry_Set_Total_Entry_Count: setVariable('TotalEntryCount', "@body('Registry_Parse_Index')?['totalEntryCount']", { Registry_Set_Expected_Page_Count: ['Succeeded'] }),
    Registry_Set_Pages: setVariable('RegistryPages', "@body('Registry_Parse_Index')?['pages']", { Registry_Set_Total_Entry_Count: ['Succeeded'] }),
    Registry_Validate_All_Declared_Pages: foreach("@variables('RegistryPages')", {
      Registry_Set_Page_Number: setVariable('PageNumber', "@items('Registry_Validate_All_Declared_Pages')?['pageNumber']"),
      Registry_Set_Page_Version: setVariable('PageVersion', "@items('Registry_Validate_All_Declared_Pages')?['version']", { Registry_Set_Page_Number: ['Succeeded'] }),
      Registry_Set_Page_Path: setVariable('RegistryPagePath', `@concat('${root}/',items('Registry_Validate_All_Declared_Pages')?['fileName'])`, { Registry_Set_Page_Version: ['Succeeded'] }),
      Registry_Read_Page: bindAction(manifest, 'oneDriveGetContent', 'Registry_Read_Page', { Registry_Set_Page_Path: ['Succeeded'] })[1],
      Registry_Parse_Page: parseJson(`@${manifest.selectors.controlFileJson.replaceAll('{action}', 'Registry_Read_Page')}`, REGISTRY_PAGE_SCHEMA, { Registry_Read_Page: ['Succeeded'] }),
      Registry_Verify_Page: assertCondition(`and(equals(body('Registry_Parse_Page')?['pageNumber'],items('Registry_Validate_All_Declared_Pages')?['pageNumber']),equals(body('Registry_Parse_Page')?['version'],items('Registry_Validate_All_Declared_Pages')?['version']),equals(body('Registry_Parse_Page')?['generation'],items('Registry_Validate_All_Declared_Pages')?['generation']),equals(body('Registry_Parse_Page')?['entryCount'],items('Registry_Validate_All_Declared_Pages')?['entryCount']),equals(body('Registry_Parse_Page')?['entryCount'],length(body('Registry_Parse_Page')?['entries'])),lessOrEquals(body('Registry_Parse_Page')?['entryCount'],100))`, { Registry_Parse_Page: ['Succeeded'] }),
      Registry_Append_Page_Entries: foreach("@body('Registry_Parse_Page')?['entries']", {
        Registry_Append_Entry: appendArray('RegistryAllEntries', "@items('Registry_Append_Page_Entries')")
      }, { Registry_Verify_Page: ['Succeeded'] }),
      Registry_If_Current_Page: condition("@equals(items('Registry_Validate_All_Declared_Pages')?['pageNumber'],variables('ExpectedPageCount'))", {
        Registry_Set_Current_Page_Entries: setVariable('RegistryEntries', "@body('Registry_Parse_Page')?['entries']"),
        Registry_Set_Current_Page_Number: setVariable('PageNumber', "@items('Registry_Validate_All_Declared_Pages')?['pageNumber']", { Registry_Set_Current_Page_Entries: ['Succeeded'] }),
        Registry_Set_Current_Page_Version: setVariable('PageVersion', "@items('Registry_Validate_All_Declared_Pages')?['version']", { Registry_Set_Current_Page_Number: ['Succeeded'] })
      }, { Registry_Keep_Current_Page: compose('NOT_LAST_DECLARED_PAGE') }, { Registry_Append_Page_Entries: ['Succeeded'] })
    }, { Registry_Set_Pages: ['Succeeded'] }),
    Registry_Verify_Total_Entries: condition("@equals(length(variables('RegistryAllEntries')),variables('TotalEntryCount'))", {
      Registry_Total_Entries_Confirmed: compose('REGISTRY_ENTRY_TOTAL_MATCH')
    }, {
      Registry_Total_Entries_Fail: terminate('Failed', 'REGISTRY_TOTAL_MISMATCH', 'The declared index total does not equal validated page entries.')
    }, { Registry_Validate_All_Declared_Pages: ['Succeeded'] }),
    Registry_Build_Orphan_Page_Path: compose(`@concat('${root}/page_',padLeft(string(if(or(equals(variables('ExpectedPageCount'),0),greaterOrEquals(length(variables('RegistryEntries')),100)),add(variables('ExpectedPageCount'),1),variables('ExpectedPageCount'))),6,'0'),'_v',padLeft(string(if(or(equals(variables('ExpectedPageCount'),0),greaterOrEquals(length(variables('RegistryEntries')),100)),1,add(variables('PageVersion'),1))),6,'0'),'.json')`, { Registry_Verify_Total_Entries: ['Succeeded'] }),
    Registry_Set_Orphan_Page_Path: setVariable('RegistryOrphanPath', "@outputs('Registry_Build_Orphan_Page_Path')", { Registry_Build_Orphan_Page_Path: ['Succeeded'] }),
    Registry_Probe_Expected_Next_Page: bindAction(manifest, 'oneDriveGetMetadata', 'Registry_Probe_Expected_Next_Page', { Registry_Set_Orphan_Page_Path: ['Succeeded'] })[1],
    Registry_Read_Orphan_Status: compose(`@${manifest.selectors.metadataStatusCode.replaceAll('{action}', 'Registry_Probe_Expected_Next_Page')}`, { Registry_Probe_Expected_Next_Page: ['Succeeded', 'Failed'] }),
    Registry_Orphan_Gate: {
      type: 'Switch', expression: "@string(outputs('Registry_Read_Orphan_Status'))",
      cases: {
        '404': { case: '404', actions: { Registry_No_Orphan: compose('EXPECTED_NEXT_PAGE_ABSENT') } },
        '200': { case: '200', actions: registryAdoptOrphanActions(manifest) }
      },
      default: { actions: { Registry_Orphan_Fail_Closed: terminate('Failed', 'REGISTRY_ORPHAN_STATUS_INVALID', 'Only an observed 200 orphan page or exact expected 404 is accepted; status/auth/parse failures block writes.') } },
      runAfter: { Registry_Read_Orphan_Status: ['Succeeded'] }
    }
  }, prior);
}

function historyStateLoadAndBootstrap(manifest) {
  const initialUri = 'https://graph.microsoft.com/v1.0/me/messages?$select=id,receivedDateTime,sentDateTime,parentFolderId,isDraft,hasAttachments&$top=100';
  const statusExpr = `@${manifest.selectors.metadataStatusCode.replaceAll('{action}', 'History_Probe_State_Pointer')}`;
  const markerStatusExpr = `@${manifest.selectors.metadataStatusCode.replaceAll('{action}', 'History_Probe_State_Bootstrap_Marker')}`;
  const stateSchema = CONTINUOUS_STATE_SCHEMA;
  const existingState = {
    History_Read_State_Pointer: bindAction(manifest, 'oneDriveGetContent', 'History_Read_State_Pointer')[1],
    History_Parse_State_Pointer: parseJson(`@${manifest.selectors.controlFileJson.replaceAll('{action}', 'History_Read_State_Pointer')}`, CONTINUOUS_STATE_POINTER_SCHEMA, { History_Read_State_Pointer: ['Succeeded'] }),
    History_Load_State_Generation: setVariable('ContinuousStateGeneration', "@body('History_Parse_State_Pointer')?['generation']", { History_Parse_State_Pointer: ['Succeeded'] }),
    History_Load_State_Path: setVariable('ContinuousStateVersionPath', "@concat('/email-automacao/_controle/estado/',body('History_Parse_State_Pointer')?['stateFile'])", { History_Load_State_Generation: ['Succeeded'] }),
    History_Read_State_Version: bindAction(manifest, 'oneDriveGetContent', 'History_Read_State_Version', { History_Load_State_Path: ['Succeeded'] })[1],
    History_Parse_State: parseJson(`@${manifest.selectors.controlFileJson.replaceAll('{action}', 'History_Read_State_Version')}`, stateSchema, { History_Read_State_Version: ['Succeeded'] }),
    History_Assert_State_Identity: assertCondition("and(equals(body('History_Parse_State')?['generation'],variables('ContinuousStateGeneration')),equals(body('History_Parse_State_Pointer')?['stateFile'],last(split(variables('ContinuousStateVersionPath'),'/'))))", { History_Parse_State: ['Succeeded'] }),
    History_Load_History_Started: setVariable('HistoryStarted', "@body('History_Parse_State')?['HistoryStarted']", { History_Assert_State_Identity: ['Succeeded'] }),
    History_Load_History_Complete: setVariable('HistoryComplete', "@body('History_Parse_State')?['HistoryComplete']", { History_Load_History_Started: ['Succeeded'] }),
    History_Load_Data_Cut: setVariable('DataCorteUtc', "@body('History_Parse_State')?['DataCorteUtc']", { History_Load_History_Complete: ['Succeeded'] }),
    History_Load_History_Cursor: setVariable('HistoryNextLink', "@body('History_Parse_State')?['HistoryNextLink']", { History_Load_Data_Cut: ['Succeeded'] }),
    History_Load_Checkpoint: setVariable('CheckpointUtc', "@body('History_Parse_State')?['CheckpointUtc']", { History_Load_History_Cursor: ['Succeeded'] }),
    History_Load_Window_Start: setVariable('WindowStartUtc', "@body('History_Parse_State')?['WindowStartUtc']", { History_Load_Checkpoint: ['Succeeded'] }),
    History_Load_Window_End: setVariable('WindowEndUtc', "@body('History_Parse_State')?['WindowEndUtc']", { History_Load_Window_Start: ['Succeeded'] }),
    History_Load_Window_Phase: setVariable('WindowPhase', "@body('History_Parse_State')?['WindowPhase']", { History_Load_Window_End: ['Succeeded'] }),
    History_Load_Window_Cursor: setVariable('WindowNextLink', "@body('History_Parse_State')?['WindowNextLink']", { History_Load_Window_Phase: ['Succeeded'] }),
    History_Load_Window_Status: setVariable('WindowStatus', "@body('History_Parse_State')?['WindowStatus']", { History_Load_Window_Cursor: ['Succeeded'] }),
    History_Load_Window_Errors: setVariable('WindowRunErrorCount', "@body('History_Parse_State')?['WindowRunErrorCount']", { History_Load_Window_Status: ['Succeeded'] }),
    History_Load_Sweep_Cursor: setVariable('SweepNextLink', "@body('History_Parse_State')?['SweepNextLink']", { History_Load_Window_Errors: ['Succeeded'] }),
    History_Load_Sweep_Status: setVariable('SweepStatus', "@body('History_Parse_State')?['SweepStatus']", { History_Load_Sweep_Cursor: ['Succeeded'] }),
    History_Load_Last_Sweep: setVariable('LastSweepCompleteUtc', "@body('History_Parse_State')?['LastSweepCompleteUtc']", { History_Load_Sweep_Status: ['Succeeded'] }),
    History_Load_Pending_Count: setVariable('PendingCount', "@body('History_Parse_State')?['PendingCount']", { History_Load_Last_Sweep: ['Succeeded'] }),
    History_Load_Unresolved_Count: setVariable('UnresolvedCount', "@body('History_Parse_State')?['UnresolvedCount']", { History_Load_Pending_Count: ['Succeeded'] }),
    History_Load_Saved_Count: setVariable('SavedCount', "@body('History_Parse_State')?['SavedCount']", { History_Load_Unresolved_Count: ['Succeeded'] }),
    History_Load_Skipped_Count: setVariable('SkippedCount', "@body('History_Parse_State')?['SkippedCount']", { History_Load_Saved_Count: ['Succeeded'] }),
    History_Load_Exception_Count: setVariable('ExceptionCount', "@body('History_Parse_State')?['ExceptionCount']", { History_Load_Skipped_Count: ['Succeeded'] }),
    History_Load_Bytes_Copied: setVariable('BytesCopied', "@body('History_Parse_State')?['BytesCopied']", { History_Load_Exception_Count: ['Succeeded'] })
  };
  const emptyState = {
    schemaVersion: 1, generation: 0, HistoryStarted: false, HistoryComplete: false, DataCorteUtc: '', HistoryNextLink: initialUri,
    CheckpointUtc: '', WindowStartUtc: '', WindowEndUtc: '', WindowPhase: 'DONE', WindowNextLink: '', WindowStatus: 'IDLE',
    WindowRunErrorCount: 0, SweepNextLink: '', SweepStatus: 'IDLE', LastSweepCompleteUtc: '', PendingCount: 0,
    UnresolvedCount: 0, SavedCount: 0, SkippedCount: 0, ExceptionCount: 0, BytesCopied: 0
  };
  const bootstrap = {
    History_Bootstrap_Build_State: compose(emptyState),
    History_Bootstrap_Set_State_Json: setVariable('ContinuousStateJson', "@string(outputs('History_Bootstrap_Build_State'))", { History_Bootstrap_Build_State: ['Succeeded'] }),
    History_Bootstrap_Set_State_Name: setVariable('ContinuousStateFileName', 'estado_continuo_v000000.json', { History_Bootstrap_Set_State_Json: ['Succeeded'] }),
    History_Bootstrap_Set_State_Path: setVariable('ContinuousStateVersionPath', "@concat('/email-automacao/_controle/estado/',variables('ContinuousStateFileName'))", { History_Bootstrap_Set_State_Name: ['Succeeded'] }),
    History_Bootstrap_Create_State_Version: bindAction(manifest, 'oneDriveCreateControlFile', 'History_Bootstrap_Create_State_Version', { History_Bootstrap_Set_State_Path: ['Succeeded'] })[1],
    History_Bootstrap_Read_State_Version: bindAction(manifest, 'oneDriveGetContent', 'History_Bootstrap_Read_State_Version', { History_Bootstrap_Create_State_Version: ['Succeeded'] })[1],
    History_Bootstrap_Parse_State_Version: parseJson(`@${manifest.selectors.controlFileJson.replaceAll('{action}', 'History_Bootstrap_Read_State_Version')}`, stateSchema, { History_Bootstrap_Read_State_Version: ['Succeeded'] }),
    History_Bootstrap_Assert_State_Version: assertCondition("and(equals(body('History_Bootstrap_Parse_State_Version')?['generation'],0),equals(body('History_Bootstrap_Parse_State_Version')?['HistoryStarted'],false),equals(body('History_Bootstrap_Parse_State_Version')?['HistoryComplete'],false),equals(body('History_Bootstrap_Parse_State_Version')?['HistoryNextLink'],'https://graph.microsoft.com/v1.0/me/messages?$select=id,receivedDateTime,sentDateTime,parentFolderId,isDraft,hasAttachments&$top=100'))", { History_Bootstrap_Parse_State_Version: ['Succeeded'] }),
    History_Bootstrap_Build_Pointer: compose({ schemaVersion: 1, generation: 0, stateFile: 'estado_continuo_v000000.json' }, { History_Bootstrap_Assert_State_Version: ['Succeeded'] }),
    History_Bootstrap_Set_Pointer_Json: setVariable('ContinuousStatePointerJson', "@string(outputs('History_Bootstrap_Build_Pointer'))", { History_Bootstrap_Build_Pointer: ['Succeeded'] }),
    History_Bootstrap_Create_Pointer: bindAction(manifest, 'oneDriveCreateControlFile', 'History_Bootstrap_Create_State_Pointer', { History_Bootstrap_Set_Pointer_Json: ['Succeeded'] })[1],
    History_Bootstrap_Read_Pointer: bindAction(manifest, 'oneDriveGetContent', 'History_Bootstrap_Read_State_Pointer', { History_Bootstrap_Create_Pointer: ['Succeeded'] })[1],
    History_Bootstrap_Parse_Pointer: parseJson(`@${manifest.selectors.controlFileJson.replaceAll('{action}', 'History_Bootstrap_Read_Pointer')}`, CONTINUOUS_STATE_POINTER_SCHEMA, { History_Bootstrap_Read_Pointer: ['Succeeded'] }),
    History_Bootstrap_Assert_Pointer: assertCondition("and(equals(body('History_Bootstrap_Parse_Pointer')?['generation'],0),equals(body('History_Bootstrap_Parse_Pointer')?['stateFile'],'estado_continuo_v000000.json'))", { History_Bootstrap_Parse_Pointer: ['Succeeded'] }),
    History_Bootstrap_Set_Generation: setVariable('ContinuousStateGeneration', 0, { History_Bootstrap_Assert_Pointer: ['Succeeded'] }),
    History_Bootstrap_Set_Data_Cut: setVariable('DataCorteUtc', '', { History_Bootstrap_Set_Generation: ['Succeeded'] }),
    History_Bootstrap_Set_Started: setVariable('HistoryStarted', false, { History_Bootstrap_Set_Data_Cut: ['Succeeded'] }),
    History_Bootstrap_Set_Complete: setVariable('HistoryComplete', false, { History_Bootstrap_Set_Started: ['Succeeded'] }),
    History_Bootstrap_Set_History_Cursor: setVariable('HistoryNextLink', initialUri, { History_Bootstrap_Set_Complete: ['Succeeded'] }),
    History_Bootstrap_Set_Checkpoint: setVariable('CheckpointUtc', '', { History_Bootstrap_Set_History_Cursor: ['Succeeded'] }),
    History_Bootstrap_Set_Pending_Count: setVariable('PendingCount', 0, { History_Bootstrap_Set_Checkpoint: ['Succeeded'] }),
    History_Bootstrap_Set_Unresolved_Count: setVariable('UnresolvedCount', 0, { History_Bootstrap_Set_Pending_Count: ['Succeeded'] }),
    History_Bootstrap_Create_Marker: bindAction(manifest, 'oneDriveCreateControlFile', 'History_Bootstrap_Create_State_Marker', { History_Bootstrap_Set_Unresolved_Count: ['Succeeded'] })[1]
  };
  return scope({
    History_Probe_State_Pointer: bindAction(manifest, 'oneDriveGetMetadata', 'History_Probe_State_Pointer')[1],
    History_Read_State_Pointer_Status: compose(statusExpr, { History_Probe_State_Pointer: ['Succeeded', 'Failed'] }),
    History_Probe_State_Bootstrap_Marker: bindAction(manifest, 'oneDriveGetMetadata', 'History_Probe_State_Bootstrap_Marker', { History_Read_State_Pointer_Status: ['Succeeded'] })[1],
    History_Read_State_Bootstrap_Marker_Status: compose(markerStatusExpr, { History_Probe_State_Bootstrap_Marker: ['Succeeded', 'Failed'] }),
    History_Validate_State_Probe_Status: condition("@or(equals(string(outputs('History_Read_State_Pointer_Status')),'200'),equals(string(outputs('History_Read_State_Pointer_Status')),'404'))", {
      History_State_Probe_Status_Allowed: compose('STATE_POINTER_STATUS_OBSERVED')
    }, {
      History_State_Probe_Status_Fail: terminate('Failed', 'STATE_POINTER_STATUS_INVALID', 'Only an observed 200 pointer or exact observed 404 may choose the state load/bootstrap branch.')
    }, { History_Read_State_Bootstrap_Marker_Status: ['Succeeded'] }),
    History_Bootstrap_If_State_Pointer_Missing: condition("@equals(string(outputs('History_Read_State_Pointer_Status')),'404')", {
      History_Bootstrap_Marker_Gate: condition("@and(equals(string(outputs('History_Read_State_Bootstrap_Marker_Status')),'404'),equals(true,true))", bootstrap, {
        History_Bootstrap_Marker_Conflict: terminate('Failed', 'STATE_BOOTSTRAP_NOT_CLEAN', 'A bootstrap marker exists while the current state pointer is missing; recovery must inspect prior versions, never reset state.')
      })
    }, existingState, { History_Validate_State_Probe_Status: ['Succeeded'], History_Read_State_Bootstrap_Marker_Status: ['Succeeded'] })
  });
}

function historyDefinition(manifest) {
  const a = {};
  a.Initialize_History_State = initVariables([
    { name: 'DataCorteUtc', type: 'string', value: '' }, { name: 'HistoryStarted', type: 'boolean', value: false },
    { name: 'HistoryComplete', type: 'boolean', value: false }, { name: 'HistoryNextLink', type: 'string', value: '' },
    { name: 'NextLinkMensagens', type: 'string', value: 'https://graph.microsoft.com/v1.0/me/messages?$select=id,receivedDateTime,sentDateTime,parentFolderId,isDraft,hasAttachments&$top=100' },
    { name: 'FatalCode', type: 'string', value: '' }, { name: 'FatalMessage', type: 'string', value: '' },
    { name: 'NextLinkAnexos', type: 'string', value: '' }, { name: 'WindowRunErrorCount', type: 'integer', value: 0 },
    { name: 'RegistryBlocked', type: 'boolean', value: false }, { name: 'PendingCount', type: 'integer', value: 0 },
    { name: 'UnresolvedCount', type: 'integer', value: 0 },
    { name: 'SavedCount', type: 'integer', value: 0 }, { name: 'SkippedCount', type: 'integer', value: 0 },
    { name: 'ExceptionCount', type: 'integer', value: 0 }, { name: 'BytesCopied', type: 'integer', value: 0 },
    { name: 'SrcCanonical', type: 'string', value: '' },
    { name: 'History_PagesExhausted', type: 'boolean', value: false },
    { name: 'SourceReady', type: 'boolean', value: false },
    { name: 'TargetName', type: 'string', value: '' },
    { name: 'ControlFileId', type: 'string', value: '' }, { name: 'RegistryIndexPath', type: 'string', value: '' },
    { name: 'RegistryPagePath', type: 'string', value: '' }, { name: 'RegistryPageJson', type: 'string', value: '' },
    { name: 'HistoryStateJson', type: 'string', value: '' }, { name: 'FilePath', type: 'string', value: '' },
    { name: 'RegistryGeneration', type: 'integer', value: 0 }, { name: 'ExpectedPageCount', type: 'integer', value: 0 },
    { name: 'TotalEntryCount', type: 'integer', value: 0 }, { name: 'PageNumber', type: 'integer', value: 1 },
    { name: 'PageVersion', type: 'integer', value: 1 }, { name: 'PageFileName', type: 'string', value: '' },
    { name: 'IndexFileName', type: 'string', value: '' }, { name: 'RegistryIndexJson', type: 'string', value: '' },
    { name: 'RegistryPointerJson', type: 'string', value: '' }, { name: 'CurrentPointerId', type: 'string', value: '' },
    { name: 'RegistryOrphanPath', type: 'string', value: '' }, { name: 'RegistryOrphanIndexPath', type: 'string', value: '' },
    { name: 'RegistryEntries', type: 'array', value: [] }, { name: 'RegistryAllEntries', type: 'array', value: [] }, { name: 'RegistryPages', type: 'array', value: [] },
    { name: 'CheckpointUtc', type: 'string', value: '' }, { name: 'WindowStartUtc', type: 'string', value: '' },
    { name: 'WindowEndUtc', type: 'string', value: '' }, { name: 'WindowPhase', type: 'string', value: 'DONE' },
    { name: 'WindowNextLink', type: 'string', value: '' }, { name: 'WindowStatus', type: 'string', value: 'IDLE' },
    { name: 'SweepNextLink', type: 'string', value: '' },
    { name: 'SweepStatus', type: 'string', value: 'IDLE' }, { name: 'LastSweepCompleteUtc', type: 'string', value: '' },
    { name: 'ContinuousStateFileId', type: 'string', value: '' }, { name: 'ContinuousStateJson', type: 'string', value: '' },
    { name: 'ContinuousStateVersionPath', type: 'string', value: '' }, { name: 'ContinuousStateFileName', type: 'string', value: '' },
    { name: 'ContinuousStateGeneration', type: 'integer', value: 0 }, { name: 'ContinuousStatePointerJson', type: 'string', value: '' }
  ]);
  a.History_Load_Or_Bootstrap_State = historyStateLoadAndBootstrap(manifest);
  a.History_Load_Or_Bootstrap_State.runAfter = { Initialize_History_State: ['Succeeded'] };
  a.History_T0_If_Not_Started = condition("@equals(variables('HistoryStarted'),false)", {
    History_T0_Capture: compose('@utcNow()'),
    History_Set_T0: setVariable('DataCorteUtc', "@outputs('History_T0_Capture')", { History_T0_Capture: ['Succeeded'] }),
    History_Set_Started: setVariable('HistoryStarted', true, { History_Set_T0: ['Succeeded'] }),
    History_Set_Initial_History_Cursor: setVariable('HistoryNextLink', 'https://graph.microsoft.com/v1.0/me/messages?$select=id,receivedDateTime,sentDateTime,parentFolderId,isDraft,hasAttachments&$top=100', { History_Set_Started: ['Succeeded'] }),
    History_Set_Initial_Message_Cursor: setVariable('NextLinkMensagens', "@variables('HistoryNextLink')", { History_Set_Initial_History_Cursor: ['Succeeded'] }),
    History_Set_Initial_Checkpoint: setVariable('CheckpointUtc', "@variables('DataCorteUtc')", { History_Set_Initial_Message_Cursor: ['Succeeded'] }),
    History_T0_Persist_Readback: continuousStateCommitScope(manifest, 'History_T0', { History_Set_Initial_Checkpoint: ['Succeeded'] })
  }, {
    History_Set_Resume_Message_Cursor: setVariable('NextLinkMensagens', "@variables('HistoryNextLink')")
  }, { History_Load_Or_Bootstrap_State: ['Succeeded'] });
  a.History_Registry_Validate = registryValidationScope(manifest, { History_T0_If_Not_Started: ['Succeeded'] });
  a.History_Page_Loop = historyMessagesLoop(manifest);
  a.History_Page_Loop.runAfter = { History_Registry_Validate: ['Succeeded'] };
  a.History_Final_Fatal_Gate = condition("@not(empty(variables('FatalCode')))", {
    History_Stop_Failed: terminate('Failed', "@variables('FatalCode')", "@variables('FatalMessage')")
  }, { History_Continue_After_Page_Loop: compose('NO_FATAL_STATE') }, { History_Page_Loop: ['Succeeded'] });
  a.History_Mark_History_Pages_Exhausted = condition("@and(empty(variables('FatalCode')),empty(variables('NextLinkMensagens')),equals(variables('WindowRunErrorCount'),0),equals(variables('RegistryBlocked'),false))", {
    History_Set_Pages_Exhausted: setVariable('History_PagesExhausted', true)
  }, {
    History_Keep_Incomplete_Cursor: compose('HISTORY_CURSOR_NOT_EXHAUSTED')
  }, { History_Final_Fatal_Gate: ['Succeeded'] });
  a.History_Complete = condition("@and(empty(variables('FatalCode')),equals(variables('WindowRunErrorCount'),0),equals(variables('PendingCount'),0),equals(variables('UnresolvedCount'),0),equals(variables('History_PagesExhausted'),true))", {
    History_Commit_DataCut: setVariable('HistoryComplete', true),
    History_Keep_Checkpoint_At_T0: setVariable('CheckpointUtc', "@variables('DataCorteUtc')", { History_Commit_DataCut: ['Succeeded'] }),
    History_Commit_Complete_State: continuousStateCommitScope(manifest, 'History_Complete', { History_Keep_Checkpoint_At_T0: ['Succeeded'] })
  }, {
    History_Stop_Incomplete: terminate('Failed', 'HISTORY_INCOMPLETE', 'History cursor remains recoverable; completion conditions were not met.')
  }, { History_Mark_History_Pages_Exhausted: ['Succeeded'] });
  return baseDefinition(manifest, manifest.flowTemplates.history, a);
}

function continuousStateCommitScope(manifest, prefix, prior = {}) {
  const p = prefix;
  const stateRoot = '/email-automacao/_controle/estado';
  const a = {};
  a[`${p}_Build_State_Version_Name`] = compose("@concat('estado_continuo_v',padLeft(string(add(variables('ContinuousStateGeneration'),1)),6,'0'),'.json')");
  a[`${p}_Build_State_Version_Path`] = compose(`@concat('${stateRoot}/',outputs('${p}_Build_State_Version_Name'))`, { [`${p}_Build_State_Version_Name`]: ['Succeeded'] });
  a[`${p}_Build_State_Object`] = compose({
    schemaVersion: 1, generation: "@add(variables('ContinuousStateGeneration'),1)", HistoryStarted: "@variables('HistoryStarted')", HistoryComplete: "@variables('HistoryComplete')", DataCorteUtc: "@variables('DataCorteUtc')", HistoryNextLink: "@variables('HistoryNextLink')",
    CheckpointUtc: "@variables('CheckpointUtc')", WindowStartUtc: "@variables('WindowStartUtc')", WindowEndUtc: "@variables('WindowEndUtc')",
    WindowPhase: "@variables('WindowPhase')", WindowNextLink: "@variables('WindowNextLink')", WindowStatus: "@variables('WindowStatus')",
    WindowRunErrorCount: "@variables('WindowRunErrorCount')", SweepNextLink: "@variables('SweepNextLink')", SweepStatus: "@variables('SweepStatus')",
    LastSweepCompleteUtc: "@variables('LastSweepCompleteUtc')", PendingCount: "@variables('PendingCount')", UnresolvedCount: "@variables('UnresolvedCount')",
    SavedCount: "@variables('SavedCount')", SkippedCount: "@variables('SkippedCount')", ExceptionCount: "@variables('ExceptionCount')", BytesCopied: "@variables('BytesCopied')"
  }, { [`${p}_Build_State_Version_Path`]: ['Succeeded'] });
  a[`${p}_Set_State_Json`] = setVariable('ContinuousStateJson', `@string(outputs('${p}_Build_State_Object'))`, { [`${p}_Build_State_Object`]: ['Succeeded'] });
  a[`${p}_Create_State_Version`] = bindAction(manifest, 'oneDriveCreateControlFile', `${p}_Create_State_Version`, { [`${p}_Set_State_Json`]: ['Succeeded'] })[1];
  a[`${p}_Readback_State_Version`] = bindAction(manifest, 'oneDriveGetContent', `${p}_Readback_State_Version`, { [`${p}_Create_State_Version`]: ['Succeeded'] })[1];
  a[`${p}_Parse_State_Version`] = parseJson(`@${manifest.selectors.controlFileJson.replaceAll('{action}', `${p}_Readback_State_Version`)}`, CONTINUOUS_STATE_SCHEMA, { [`${p}_Readback_State_Version`]: ['Succeeded'] });
  a[`${p}_Verify_State_Version`] = assertCondition(`and(equals(body('${p}_Parse_State_Version')?['generation'],add(variables('ContinuousStateGeneration'),1)),equals(body('${p}_Parse_State_Version')?['WindowPhase'],variables('WindowPhase')),equals(body('${p}_Parse_State_Version')?['WindowNextLink'],variables('WindowNextLink')),equals(body('${p}_Parse_State_Version')?['CheckpointUtc'],variables('CheckpointUtc')))`, { [`${p}_Parse_State_Version`]: ['Succeeded'] });
  a[`${p}_Get_State_Pointer_Metadata`] = bindAction(manifest, 'oneDriveGetMetadata', `${p}_Get_State_Pointer_Metadata`, { [`${p}_Verify_State_Version`]: ['Succeeded'] })[1];
  a[`${p}_Read_State_Pointer_Id`] = compose(`@${manifest.selectors.metadataFileId.replaceAll('{action}', `${p}_Get_State_Pointer_Metadata`)}`, { [`${p}_Get_State_Pointer_Metadata`]: ['Succeeded'] });
  a[`${p}_Set_State_Pointer_Id`] = setVariable('ContinuousStateFileId', `@outputs('${p}_Read_State_Pointer_Id')`, { [`${p}_Read_State_Pointer_Id`]: ['Succeeded'] });
  a[`${p}_Build_State_Pointer`] = compose({ schemaVersion: 1, generation: "@add(variables('ContinuousStateGeneration'),1)", stateFile: `@outputs('${p}_Build_State_Version_Name')` }, { [`${p}_Set_State_Pointer_Id`]: ['Succeeded'] });
  a[`${p}_Set_State_Pointer_Json`] = setVariable('ContinuousStatePointerJson', `@string(outputs('${p}_Build_State_Pointer'))`, { [`${p}_Build_State_Pointer`]: ['Succeeded'] });
  a[`${p}_Update_State_Pointer`] = bindAction(manifest, 'oneDriveUpdateControlFile', `${p}_Update_State_Pointer`, { [`${p}_Set_State_Pointer_Json`]: ['Succeeded'] })[1];
  a[`${p}_Read_State_Pointer`] = bindAction(manifest, 'oneDriveGetContent', `${p}_Read_State_Pointer`, { [`${p}_Update_State_Pointer`]: ['Succeeded'] })[1];
  a[`${p}_Parse_State_Pointer`] = parseJson(`@${manifest.selectors.controlFileJson.replaceAll('{action}', `${p}_Read_State_Pointer`)}`, CONTINUOUS_STATE_POINTER_SCHEMA, { [`${p}_Read_State_Pointer`]: ['Succeeded'] });
  a[`${p}_Verify_State_Pointer`] = assertCondition(`and(equals(body('${p}_Parse_State_Pointer')?['generation'],add(variables('ContinuousStateGeneration'),1)),equals(body('${p}_Parse_State_Pointer')?['stateFile'],outputs('${p}_Build_State_Version_Name')))`, { [`${p}_Parse_State_Pointer`]: ['Succeeded'] });
  a[`${p}_Commit_Generation`] = setVariable('ContinuousStateGeneration', `@add(variables('ContinuousStateGeneration'),1)`, { [`${p}_Verify_State_Pointer`]: ['Succeeded'] });
  return scope(a, prior);
}

function continuousDefinition(manifest) {
  return continuousDefinitionSinglePipeline(manifest);
}

function continuousDefinitionSinglePipeline(manifest) {
  const a = {};
  a.Initialize_Continuous_State = initVariables([
    { name: 'DataCorteUtc', type: 'string', value: '' }, { name: 'HistoryComplete', type: 'boolean', value: false },
    { name: 'HistoryStarted', type: 'boolean', value: false }, { name: 'HistoryNextLink', type: 'string', value: '' },
    { name: 'CheckpointUtc', type: 'string', value: '' }, { name: 'WindowStartUtc', type: 'string', value: '' },
    { name: 'WindowEndUtc', type: 'string', value: '' }, { name: 'WindowPhase', type: 'string', value: 'DONE' },
    { name: 'WindowNextLink', type: 'string', value: '' }, { name: 'WindowStatus', type: 'string', value: 'IDLE' },
    { name: 'WindowSentUri', type: 'string', value: '' }, { name: 'WindowRunErrorCount', type: 'integer', value: 0 },
    { name: 'SweepNextLink', type: 'string', value: '' }, { name: 'SweepStatus', type: 'string', value: 'IDLE' },
    { name: 'LastSweepCompleteUtc', type: 'string', value: '' }, { name: 'SavedCount', type: 'integer', value: 0 },
    { name: 'SkippedCount', type: 'integer', value: 0 }, { name: 'PendingCount', type: 'integer', value: 0 },
    { name: 'UnresolvedCount', type: 'integer', value: 0 }, { name: 'ExceptionCount', type: 'integer', value: 0 },
    { name: 'BytesCopied', type: 'integer', value: 0 }, { name: 'RegistryBlocked', type: 'boolean', value: false },
    { name: 'ContinuousStateFileId', type: 'string', value: '' }, { name: 'ContinuousStateJson', type: 'string', value: '' },
    { name: 'ContinuousStateVersionPath', type: 'string', value: '' }, { name: 'ContinuousStateFileName', type: 'string', value: '' },
    { name: 'ContinuousStateGeneration', type: 'integer', value: 0 }, { name: 'ContinuousStatePointerJson', type: 'string', value: '' },
    { name: 'SourceReady', type: 'boolean', value: false },
    { name: 'SrcCanonical', type: 'string', value: '' },
    { name: 'TargetName', type: 'string', value: '' },
    { name: 'FilePath', type: 'string', value: '' },
    { name: 'ControlFileId', type: 'string', value: '' }, { name: 'NextLinkAnexos', type: 'string', value: '' },
    { name: 'RegistryGeneration', type: 'integer', value: 0 }, { name: 'ExpectedPageCount', type: 'integer', value: 0 },
    { name: 'TotalEntryCount', type: 'integer', value: 0 }, { name: 'PageNumber', type: 'integer', value: 1 },
    { name: 'PageVersion', type: 'integer', value: 1 }, { name: 'PageFileName', type: 'string', value: '' },
    { name: 'IndexFileName', type: 'string', value: '' }, { name: 'RegistryIndexJson', type: 'string', value: '' },
    { name: 'RegistryPageJson', type: 'string', value: '' }, { name: 'RegistryPointerJson', type: 'string', value: '' },
    { name: 'RegistryIndexPath', type: 'string', value: '' }, { name: 'RegistryPagePath', type: 'string', value: '' },
    { name: 'CurrentPointerId', type: 'string', value: '' }, { name: 'RegistryOrphanPath', type: 'string', value: '' }, { name: 'RegistryOrphanIndexPath', type: 'string', value: '' },
    { name: 'RegistryEntries', type: 'array', value: [] }, { name: 'RegistryAllEntries', type: 'array', value: [] },
    { name: 'RegistryPages', type: 'array', value: [] }, { name: 'WorkMode', type: 'string', value: 'START' },
    { name: 'WorkPageMessages', type: 'array', value: [] },
    { name: 'WorkNextLink', type: 'string', value: '' }, { name: 'WorkPagesThisRun', type: 'integer', value: 0 },
    { name: 'FatalCode', type: 'string', value: '' }, { name: 'FatalMessage', type: 'string', value: '' }
  ]);
  a.Continuous_Read_Verify_State = scope({
    Continuous_Read_State_Pointer: bindAction(manifest, 'oneDriveGetContent', 'Continuous_Read_State_Pointer')[1],
    Continuous_Parse_State_Pointer: parseJson(`@${manifest.selectors.controlFileJson.replaceAll('{action}', 'Continuous_Read_State_Pointer')}`, CONTINUOUS_STATE_POINTER_SCHEMA, { Continuous_Read_State_Pointer: ['Succeeded'] }),
    Continuous_Set_State_Generation: setVariable('ContinuousStateGeneration', "@body('Continuous_Parse_State_Pointer')?['generation']", { Continuous_Parse_State_Pointer: ['Succeeded'] }),
    Continuous_Set_State_Path: setVariable('ContinuousStateVersionPath', "@concat('/email-automacao/_controle/estado/',body('Continuous_Parse_State_Pointer')?['stateFile'])", { Continuous_Set_State_Generation: ['Succeeded'] }),
    Continuous_Read_State_Version: bindAction(manifest, 'oneDriveGetContent', 'Continuous_Read_State_Version', { Continuous_Set_State_Path: ['Succeeded'] })[1],
    Continuous_Parse_State: parseJson(`@${manifest.selectors.controlFileJson.replaceAll('{action}', 'Continuous_Read_State_Version')}`, CONTINUOUS_STATE_SCHEMA, { Continuous_Read_State_Version: ['Succeeded'] }),
    Continuous_Assert_State_Identity: assertCondition("and(equals(body('Continuous_Parse_State')?['generation'],variables('ContinuousStateGeneration')),equals(body('Continuous_Parse_State_Pointer')?['stateFile'],last(split(variables('ContinuousStateVersionPath'),'/'))))", { Continuous_Parse_State: ['Succeeded'] }),
    Continuous_Set_History_Started: setVariable('HistoryStarted', "@body('Continuous_Parse_State')?['HistoryStarted']", { Continuous_Assert_State_Identity: ['Succeeded'] }),
    Continuous_Set_Data_Cut: setVariable('DataCorteUtc', "@body('Continuous_Parse_State')?['DataCorteUtc']", { Continuous_Set_History_Started: ['Succeeded'] }),
    Continuous_Set_History_Next_Link: setVariable('HistoryNextLink', "@body('Continuous_Parse_State')?['HistoryNextLink']", { Continuous_Set_Data_Cut: ['Succeeded'] }),
    Continuous_Set_History_Complete: setVariable('HistoryComplete', "@body('Continuous_Parse_State')?['HistoryComplete']", { Continuous_Set_History_Next_Link: ['Succeeded'] }),
    Continuous_Set_Checkpoint: setVariable('CheckpointUtc', "@body('Continuous_Parse_State')?['CheckpointUtc']", { Continuous_Set_History_Complete: ['Succeeded'] }),
    Continuous_Set_Window_Start: setVariable('WindowStartUtc', "@body('Continuous_Parse_State')?['WindowStartUtc']", { Continuous_Set_Checkpoint: ['Succeeded'] }),
    Continuous_Set_Window_End: setVariable('WindowEndUtc', "@body('Continuous_Parse_State')?['WindowEndUtc']", { Continuous_Set_Window_Start: ['Succeeded'] }),
    Continuous_Set_Window_Phase: setVariable('WindowPhase', "@body('Continuous_Parse_State')?['WindowPhase']", { Continuous_Set_Window_End: ['Succeeded'] }),
    Continuous_Set_Window_Next_Link: setVariable('WindowNextLink', "@body('Continuous_Parse_State')?['WindowNextLink']", { Continuous_Set_Window_Phase: ['Succeeded'] }),
    Continuous_Set_Window_Status: setVariable('WindowStatus', "@body('Continuous_Parse_State')?['WindowStatus']", { Continuous_Set_Window_Next_Link: ['Succeeded'] }),
    Continuous_Set_Window_Error_Count: setVariable('WindowRunErrorCount', "@body('Continuous_Parse_State')?['WindowRunErrorCount']", { Continuous_Set_Window_Status: ['Succeeded'] }),
    Continuous_Set_Sweep_Next_Link: setVariable('SweepNextLink', "@body('Continuous_Parse_State')?['SweepNextLink']", { Continuous_Set_Window_Error_Count: ['Succeeded'] }),
    Continuous_Set_Sweep_Status: setVariable('SweepStatus', "@body('Continuous_Parse_State')?['SweepStatus']", { Continuous_Set_Sweep_Next_Link: ['Succeeded'] }),
    Continuous_Set_Last_Sweep: setVariable('LastSweepCompleteUtc', "@body('Continuous_Parse_State')?['LastSweepCompleteUtc']", { Continuous_Set_Sweep_Status: ['Succeeded'] }),
    Continuous_Set_Pending_Count: setVariable('PendingCount', "@body('Continuous_Parse_State')?['PendingCount']", { Continuous_Set_Last_Sweep: ['Succeeded'] }),
    Continuous_Set_Unresolved_Count: setVariable('UnresolvedCount', "@body('Continuous_Parse_State')?['UnresolvedCount']", { Continuous_Set_Pending_Count: ['Succeeded'] }),
    Continuous_Set_Exception_Count: setVariable('ExceptionCount', "@body('Continuous_Parse_State')?['ExceptionCount']", { Continuous_Set_Unresolved_Count: ['Succeeded'] }),
    Continuous_History_Gate: condition(CONTINUOUS_HISTORY_GATE, {
      Continuous_Proceed: compose('HISTORY_COMPLETE')
    }, {
      Continuous_History_Not_Ready_Fail_Closed: assertCondition('equals(false,true)')
    }, { Continuous_Set_Exception_Count: ['Succeeded'] })
  }, { Initialize_Continuous_State: ['Succeeded'] });
  a.Continuous_Registry_Validate = registryValidationScope(manifest, { Continuous_Read_Verify_State: ['Succeeded'] });
  a.Window_Capture_Bounds = condition("@and(or(equals(variables('WindowStatus'),'IDLE'),equals(variables('WindowStatus'),'COMPLETE')),equals(variables('WindowPhase'),'DONE'),empty(variables('FatalCode')))" , {
    Window_Capture_Start: setVariable('WindowStartUtc', "@addDays(variables('CheckpointUtc'),-1)"),
    Window_Capture_End: setVariable('WindowEndUtc', '@utcNow()', { Window_Capture_Start: ['Succeeded'] }),
    Window_Start_Received: setVariable('WindowPhase', 'RECEIVED', { Window_Capture_End: ['Succeeded'] }),
    Window_Set_Received_Cursor: setVariable('WindowNextLink', "@concat('https://graph.microsoft.com/v1.0/me/messages?$select=id,receivedDateTime,sentDateTime,parentFolderId,isDraft,hasAttachments&$filter=receivedDateTime%20ge%20',uriComponent(variables('WindowStartUtc')),'%20and%20receivedDateTime%20lt%20',uriComponent(variables('WindowEndUtc')),'&$top=100')", { Window_Start_Received: ['Succeeded'] }),
    Window_Set_Running: setVariable('WindowStatus', 'RUNNING', { Window_Set_Received_Cursor: ['Succeeded'] }),
    Window_Reset_Errors: setVariable('WindowRunErrorCount', 0, { Window_Set_Running: ['Succeeded'] })
  }, {
    Window_Keep_Existing_Bounds: compose("@concat(variables('WindowStartUtc'),'|',variables('WindowEndUtc'))")
  }, { Continuous_Registry_Validate: ['Succeeded'] });
  a.Window_Persist_Captured_Bounds = continuousStateCommitScope(manifest, 'Window_Bounds', { Window_Capture_Bounds: ['Succeeded'] });
  a.Work_Select_Initial_Mode = setVariable('WorkMode', "@if(equals(variables('WindowStatus'),'RUNNING'),'WINDOW',if(or(equals(variables('SweepStatus'),'RUNNING'),or(empty(variables('LastSweepCompleteUtc')),lessOrEquals(variables('LastSweepCompleteUtc'),addDays(utcNow(),-1)))),'SWEEP','IDLE'))", { Window_Persist_Captured_Bounds: ['Succeeded'] });
  const workMessages = selectorExpression(manifest, 'messageCollection', { action: 'Graph_Work_Page' });
  const workNextLink = selectorExpression(manifest, 'nextLink', { action: 'Graph_Work_Page' });
  a.Work_Process_Page_Loop = until("@or(greaterOrEquals(variables('WorkPagesThisRun'),10),not(empty(variables('FatalCode'))),equals(variables('WorkMode'),'IDLE'))", {
    Work_Start_Sweep_If_Needed: condition("@and(equals(variables('WorkMode'),'SWEEP'),not(equals(variables('SweepStatus'),'RUNNING')))" , {
      Work_Set_Sweep_Initial_Cursor: setVariable('SweepNextLink', 'https://graph.microsoft.com/v1.0/me/messages?$select=id,receivedDateTime,sentDateTime,parentFolderId,isDraft,hasAttachments&$top=100'),
      Work_Set_Sweep_Running: setVariable('SweepStatus', 'RUNNING', { Work_Set_Sweep_Initial_Cursor: ['Succeeded'] }),
      Work_Persist_Sweep_Started: continuousStateCommitScope(manifest, 'Work_Sweep_Started', { Work_Set_Sweep_Running: ['Succeeded'] })
    }, { Work_Keep_Sweep_Cursor: compose("@variables('SweepNextLink')") }),
    Graph_Work_Page: bindAction(manifest, 'graphListMessagesSweep', 'Graph_Work_Page', { Work_Start_Sweep_If_Needed: ['Succeeded'] })[1],
    Work_Store_Messages: setVariable('WorkPageMessages', workMessages, { Graph_Work_Page: ['Succeeded'] }),
    Work_Store_Next_Link: setVariable('WorkNextLink', `@coalesce(${workNextLink.slice(1)},'')`, { Work_Store_Messages: ['Succeeded'] }),
    Work_Process_Messages_Attachments: processMessagesFromArray(manifest, 'Work', 'WorkPageMessages', 'WorkNextLink', { Work_Store_Next_Link: ['Succeeded'] }),
    Work_Page_Completion_Gate: condition("@and(equals(variables('WindowRunErrorCount'),0),equals(variables('PendingCount'),0),equals(variables('UnresolvedCount'),0),equals(variables('RegistryBlocked'),false),empty(variables('FatalCode')))" , {
      Work_Page_Ready_To_Commit: compose('PAGE_ATTACHMENTS_VERIFIED')
    }, {
      Work_Set_Page_Fatal_Code: setVariable('FatalCode', 'PAGE_ATTACHMENT_INCOMPLETE'),
      Work_Set_Page_Fatal_Message: setVariable('FatalMessage', 'The page remains uncommitted because an attachment is unresolved, pending, or failed.', { Work_Set_Page_Fatal_Code: ['Succeeded'] })
    }, { Work_Process_Messages_Attachments: ['Succeeded'] }),
    Work_Commit_By_Mode: {
      type: 'Switch', expression: "@variables('WorkMode')",
      cases: {
        WINDOW: { case: 'WINDOW', actions: {
          Work_Set_Window_Cursor: setVariable('WindowNextLink', WINDOW_TRANSITION_EXPRESSIONS.cursor),
          Work_Set_Window_Phase: setVariable('WindowPhase', WINDOW_TRANSITION_EXPRESSIONS.phase, { Work_Set_Window_Cursor: ['Succeeded'] }),
          Work_Set_Window_Status: setVariable('WindowStatus', WINDOW_TRANSITION_EXPRESSIONS.status, { Work_Set_Window_Phase: ['Succeeded'] }),
          Work_Set_Window_Checkpoint: setVariable('CheckpointUtc', WINDOW_TRANSITION_EXPRESSIONS.checkpoint, { Work_Set_Window_Status: ['Succeeded'] }),
          Work_Commit_Window_State: continuousStateCommitScope(manifest, 'Work_Window', { Work_Set_Window_Checkpoint: ['Succeeded'] })
        } },
        SWEEP: { case: 'SWEEP', actions: {
          Work_Set_Sweep_Cursor: setVariable('SweepNextLink', "@variables('WorkNextLink')"),
          Work_Set_Sweep_Complete_Time: setVariable('LastSweepCompleteUtc', "@if(empty(variables('WorkNextLink')),utcNow(),variables('LastSweepCompleteUtc'))", { Work_Set_Sweep_Cursor: ['Succeeded'] }),
          Work_Set_Sweep_Status: setVariable('SweepStatus', "@if(empty(variables('WorkNextLink')),'COMPLETE','RUNNING')", { Work_Set_Sweep_Complete_Time: ['Succeeded'] }),
          Work_Commit_Sweep_State: continuousStateCommitScope(manifest, 'Work_Sweep', { Work_Set_Sweep_Status: ['Succeeded'] })
        } }
      },
      default: { actions: { Work_Set_Mode_Fatal: setVariable('FatalCode', 'INVALID_WORK_MODE') } },
      runAfter: { Work_Page_Completion_Gate: ['Succeeded'] }
    },
    Work_Increment_Page_Budget: setVariable('WorkPagesThisRun', "@add(variables('WorkPagesThisRun'),1)", { Work_Commit_By_Mode: ['Succeeded'] }),
    Work_Select_Next_Mode: setVariable('WorkMode', "@if(equals(variables('WindowStatus'),'RUNNING'),'WINDOW',if(or(equals(variables('SweepStatus'),'RUNNING'),or(empty(variables('LastSweepCompleteUtc')),lessOrEquals(variables('LastSweepCompleteUtc'),addDays(utcNow(),-1)))),'SWEEP','IDLE'))", { Work_Increment_Page_Budget: ['Succeeded'] })
  }, { Work_Select_Initial_Mode: ['Succeeded'] }, { count: 10, timeout: 'PT1H' });
  a.Work_Final_Fatal_Gate = condition("@not(empty(variables('FatalCode')))" , {
    Work_Stop_Failed: terminate('Failed', "@variables('FatalCode')", "@variables('FatalMessage')")
  }, { Work_Completed_Bounded_Slice: compose('WORK_SLICE_COMMITTED') }, { Work_Process_Page_Loop: ['Succeeded'] });
  return baseDefinition(manifest, manifest.flowTemplates.continuous, a);
}

export function validateWdl(definition) {
  const errors = [];
  validateExpressionStrings(definition, 'definition', errors);
  if (!isObject(definition?.actions)) return ['definition.actions must be an object'];
  const actionNames = new Set();
  const actionTypes = new Map();
  let actionCount = 0;
  let maxContainerDepth = 0;
  let maxDepthActionPath = 'root';
  const collectNames = actions => {
    for (const [name, action] of Object.entries(actions ?? {})) {
      actionCount += 1;
      actionNames.add(name);
      actionTypes.set(name, action.type);
      collectNames(action.actions);
      collectNames(action.else?.actions);
      for (const branch of Object.values(action.cases ?? {})) collectNames(branch.actions);
      collectNames(action.default?.actions);
    }
  };
  collectNames(definition.actions);
  const visit = (actions, scopeName, containerDepth = 0, loopDepth = 0) => {
    for (const [name, action] of Object.entries(actions)) {
      if (!isObject(action) || typeof action.type !== 'string') { errors.push(`${scopeName}.${name}: invalid action`); continue; }
      if (action.type === 'Terminate' && loopDepth > 0) errors.push(`${scopeName}.${name}: Terminate cannot be nested inside Foreach/Until`);
      if (action.type === 'SetVariable' && typeof action.inputs?.name === 'string' && typeof action.inputs?.value === 'string' && action.inputs.value.includes(`variables('${action.inputs.name}')`)) {
        errors.push(`${scopeName}.${name}: SetVariable must not refer to its own target variable; compute a Compose value first.`);
      }
      for (const ref of Object.keys(action.runAfter ?? {})) {
        if (!(ref in actions)) errors.push(`${scopeName}.${name}: runAfter references missing sibling ${ref}`);
      }
      const isContainer = ['Scope', 'If', 'Switch', 'Foreach', 'Until'].includes(action.type);
      const childDepth = containerDepth + (isContainer ? 1 : 0);
      const childLoopDepth = loopDepth + (['Foreach', 'Until'].includes(action.type) ? 1 : 0);
      if (childDepth > maxContainerDepth) { maxContainerDepth = childDepth; maxDepthActionPath = `${scopeName}.${name}`; }
      if (action.actions) visit(action.actions, `${scopeName}.${name}`, childDepth, childLoopDepth);
      if (action.else?.actions) visit(action.else.actions, `${scopeName}.${name}.else`, childDepth, childLoopDepth);
      for (const [caseName, branch] of Object.entries(action.cases ?? {})) visit(branch.actions ?? {}, `${scopeName}.${name}.case.${caseName}`, childDepth, childLoopDepth);
      if (action.default?.actions) visit(action.default.actions, `${scopeName}.${name}.default`, childDepth, childLoopDepth);
      if (action.type === 'Foreach' && action.runtimeConfiguration?.concurrency?.repetitions !== 1) errors.push(`${scopeName}.${name}: writer foreach must be serialized`);
    }
  };
  visit(definition.actions, 'root');
  if (actionCount > 500) errors.push(`definition has ${actionCount} actions; Power Automate ceiling is 500`);
  if (maxContainerDepth > 8) errors.push(`definition container nesting is ${maxContainerDepth} at ${maxDepthActionPath}; Power Automate ceiling is 8`);
  const initializers = Object.entries(definition.actions).filter(([, action]) => action.type === 'InitializeVariable');
  if (initializers.length < 1) errors.push('at least one top-level InitializeVariable action is required');
  for (const [name, action] of initializers) {
    if ((action.inputs?.variables ?? []).length !== 1) errors.push(`${name}: Power Automate InitializeVariable action must initialize exactly one variable`);
  }
  const declaredNames = initializers.flatMap(([, action]) => action.inputs?.variables ?? []).map(item => item.name);
  const declared = new Set(declaredNames);
  if (declared.size !== declaredNames.length) errors.push('a variable is initialized more than once');
  const json = JSON.stringify(definition.actions);
  for (const match of json.matchAll(/variables\('([^']+)'\)/g)) if (!declared.has(match[1])) errors.push(`variable ${match[1]} is used but not initialized at top level`);
  for (const match of json.matchAll(/(?:body|outputs|actions)\('([^']+)'\)/g)) if (!actionNames.has(match[1])) errors.push(`expression references missing action ${match[1]}`);
  for (const match of json.matchAll(/items\('([^']+)'\)/g)) if (actionTypes.get(match[1]) !== 'Foreach') errors.push(`items() references a missing/non-Foreach action ${match[1]} (type=${actionTypes.get(match[1]) ?? 'missing'})`);
  const declaredParameters = new Set(Object.keys(definition.parameters ?? {}));
  for (const match of JSON.stringify(definition).matchAll(/parameters\('([^']+)'\)/g)) if (!declaredParameters.has(match[1])) errors.push(`workflow parameter ${match[1]} is used but not declared`);
  for (const required of Object.keys(NATIVE_WORKFLOW_PARAMETERS)) if (!Object.hasOwn(definition.parameters ?? {}, required)) errors.push(`required native workflow parameter ${required} is not declared`);
  return [...new Set(errors)];
}

export function compareCanonicalBytes(sourceBase64, destinationBase64) {
  if (typeof sourceBase64 !== 'string' || typeof destinationBase64 !== 'string') return false;
  return sourceBase64.length === destinationBase64.length && destinationBase64.includes(sourceBase64);
}

export function measureWdl(definition) {
  let actionCount = 0, maxContainerDepth = 0, nestedTerminateCount = 0;
  const visit = (actions, depth = 0, loopDepth = 0) => {
    for (const action of Object.values(actions ?? {})) {
      actionCount += 1;
      const isContainer = ['Scope', 'If', 'Switch', 'Foreach', 'Until'].includes(action?.type);
      const nextDepth = depth + (isContainer ? 1 : 0);
      const nextLoopDepth = loopDepth + (['Foreach', 'Until'].includes(action?.type) ? 1 : 0);
      maxContainerDepth = Math.max(maxContainerDepth, nextDepth);
      if (action?.type === 'Terminate' && loopDepth > 0) nestedTerminateCount += 1;
      visit(action?.actions, nextDepth, nextLoopDepth);
      visit(action?.else?.actions, nextDepth, nextLoopDepth);
      for (const branch of Object.values(action?.cases ?? {})) visit(branch.actions, nextDepth, nextLoopDepth);
      visit(action?.default?.actions, nextDepth, nextLoopDepth);
    }
  };
  visit(definition?.actions);
  return { actionCount, maxContainerDepth, nestedTerminateCount };
}

export function buildCandidate(manifest) {
  validateManifest(manifest);
  const history = historyDefinition(manifest);
  const continuous = continuousDefinition(manifest);
  const countActions = (actions, predicate) => Object.entries(actions ?? {}).reduce((sum, [name, action]) => sum + (predicate(name, action) ? 1 : 0) + countActions(action.actions, predicate) + countActions(action.else?.actions, predicate) + Object.values(action.cases ?? {}).reduce((n, branch) => n + countActions(branch.actions, predicate), 0) + countActions(action.default?.actions, predicate), 0);
  for (const [name, definition] of [['history', history], ['continuous', continuous]]) {
    const errors = validateWdl(definition);
    if (errors.length) throw new Error(`${name} candidate WDL validation failed:\n${errors.join('\n')}`);
  }
  return {
    status: 'NOT_DEPLOYED', completeness: 'SCAFFOLD_ONLY', deployed: false,
    evidence: { exportPath: manifest.evidence.exportPath, exportSha256: manifest.evidence.exportSha256, observedRunId: manifest.evidence.observedRunId, environmentId: manifest.environment.id },
    limitations: [
      'Local candidate only; this generator never imports or deploys a flow.',
      'SCAFFOLD_ONLY definitions are not importable/activatable deliverables until every invocation is bound to observed tenant templates and response codecs and imported flows pass tenant validation and runtime recovery evidence.',
      'Connector action templates are copied from observed native exports and only declared JSON Pointer slots are changed.',
      'The UI/runtime PoC and action response envelopes must be evidenced in the supplied manifest before generation.',
      ...(manifest.probes.itemAttachmentMime === 'UNRESOLVED' ? ['Item attachments remain unsupported and are counted unresolved; they cannot be reported as copied and prevent the historical cursor/checkpoint from advancing until a codec is proven and the flow is redeployed.'] : []),
      ...(manifest.probes.fileAttachmentContentBytes !== 'PASS' ? ['Graph contentBytes is documented and guarded by a canonical base64 round-trip, but no real fileAttachment byte sample has yet passed the mailbox runtime PoC.'] : []),
      'Tenant-specific connector behavior, quotas, runtime pagination, file upload size, and end-to-end recovery remain unproven by static WDL validation.'
    ],
    unresolvedAttachmentClass: manifest.probes.itemAttachmentMime === 'UNRESOLVED' ? 'UNRESOLVED_ITEM_ATTACHMENT' : null,
    referenceAttachment: manifest.probes.referenceAttachment,
    requirements: { history: FLOW_REQUIREMENTS.history, continuous: FLOW_REQUIREMENTS.continuous },
    flows: {
      history: { name: 'OUTLOOK_01_HISTORICO_ANEXOS_ONEDRIVE', status: 'CANDIDATE_ONLY', metrics: measureWdl(history), definition: history },
      continuous: { name: 'OUTLOOK_02_CONTINUO_ANEXOS_ONEDRIVE', status: 'CANDIDATE_ONLY', metrics: measureWdl(continuous), definition: continuous }
    }
  };
}

export async function generateFromFile(manifestPath, outputDirectory) {
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  const manifestDirectory = dirname(resolve(manifestPath));
  const exportPath = resolve(manifestDirectory, manifest.evidence?.exportPath ?? '');
  const exportBytes = await readFile(exportPath);
  const actualSha256 = createHash('sha256').update(exportBytes).digest('hex');
  if (actualSha256.toLowerCase() !== String(manifest.evidence?.exportSha256 ?? '').toLowerCase()) {
    throw new Error('Native export SHA-256 does not match manifest evidence; no output was written.');
  }
  if (manifest.bootstrap?.evidenceKind === 'observed-ui') {
    const bootstrapPath = resolve(manifestDirectory, manifest.bootstrap.evidencePath);
    const bootstrapBytes = await readFile(bootstrapPath);
    const bootstrapSha = createHash('sha256').update(bootstrapBytes).digest('hex');
    if (bootstrapSha.toLowerCase() !== String(manifest.bootstrap.evidenceSha256 ?? '').toLowerCase()) {
      throw new Error('Read-only OneDrive UI bootstrap evidence SHA-256 does not match; no output was written.');
    }
  }
  const candidate = buildCandidate(manifest);
  const output = resolve(outputDirectory);
  await mkdir(output, { recursive: true });
  for (const [key, flow] of Object.entries(candidate.flows)) {
    await writeFile(resolve(output, `${key}.candidate.json`), `${JSON.stringify(flow.definition, null, 2)}\n`, { flag: 'wx' });
  }
  await writeFile(resolve(output, 'candidate-status.json'), `${JSON.stringify({ status: candidate.status, completeness: candidate.completeness, deployed: false, limitations: candidate.limitations }, null, 2)}\n`, { flag: 'wx' });
  return candidate;
}
