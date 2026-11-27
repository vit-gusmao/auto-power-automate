import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { buildCandidate, validateManifest, compareCanonicalBytes, validateWdl, BINDING_PURPOSES, nativeDefinitionFromExport, bindingFromNativeAction, bindingsFromObservedOneDriveCreateAndGetContent, documentedOneDriveUpdateFileBindings, renameActionTree, transitionWindowState, WINDOW_TRANSITION_EXPRESSIONS, isContinuousReady, CONTINUOUS_HISTORY_GATE } from '../src/generator.mjs';

const actionRoles = [
  'graphListMessagesHistory', 'graphListMessagesWindowReceived', 'graphListMessagesWindowSent', 'graphListMessagesSweep',
  'graphListAttachments', 'graphGetFileAttachment', 'graphGetItemAttachment',
  'oneDriveCreateFile', 'oneDriveGetContent', 'oneDriveGetMetadata', 'oneDriveUpdateFile',
  'oneDriveCreateControlFile', 'oneDriveUpdateControlFile'
];

function actionTemplate(role) {
  const connector = role.startsWith('graph') ? 'outlook' : 'oneDrive';
  const referenceName = connector === 'outlook' ? 'shared_office365' : 'shared_onedriveforbusiness';
  const slots = Object.fromEntries(BINDING_PURPOSES[role].map((purpose, index) => [purpose, {
    pointer: `/inputs/parameters/${purpose}`, token: `TOKEN_${role}_${purpose}`, expected: `TOKEN_${role}_${purpose}`
  }]));
  const parameters = Object.fromEntries(Object.entries(slots).map(([purpose, slot]) => [purpose, slot.token]));
  return {
    template: { type: 'ApiConnection', inputs: { parameters: { method: 'GET', ...parameters }, host: { connection: { referenceName } } }, runAfter: {} },
    connectionSlot: { pointer: '/inputs/host/connection/referenceName', expected: referenceName },
    methodSlot: { pointer: '/inputs/parameters/method', expected: 'GET' },
    connector,
    slots
  };
}

function canonicalJson(value) {
  if (Array.isArray(value)) return value.map(canonicalJson);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonicalJson(value[key])]));
  return value;
}

function canonicalSha256(value) {
  return createHash('sha256').update(JSON.stringify(canonicalJson(value)), 'utf8').digest('hex');
}

function validManifest() {
  return {
    schemaVersion: 1,
    evidence: { exportPath: 'exports/verified.zip', exportSha256: 'a'.repeat(64), observedRunId: 'run-poc-01', verifiedAtUtc: '2026-11-27T12:00:00Z' },
    environment: { id: 'env-observed', name: 'Default', verified: true },
    connections: {
      outlook: { referenceName: 'shared_office365', connectionId: 'conn-outlook-observed', verified: true },
      oneDrive: { referenceName: 'shared_onedriveforbusiness', connectionId: 'conn-onedrive-observed', verified: true }
    },
    directories: Object.fromEntries(['/email-automacao', '/email-automacao/_controle', '/email-automacao/_controle/registro', '/email-automacao/_controle/estado', '/email-automacao/_auditoria'].map(path => [path,{verified:true}])),
    probes: { graphNextLinkAbsolute: 'PASS', immutableIdHeader: 'PASS', binaryReadback: 'PASS', exactByteCompare: 'PASS', metadata404Sentinel: 'PASS', metadata404RunId: 'run-404-01', fileAttachmentContentBytes: 'PASS', itemAttachmentMime: 'PASS', referenceAttachment: 'UNRESOLVED' },
    bootstrap: { cleanStoreVerified: true, evidenceRunId: 'run-clean-store-01' },
    selectors: { verified: true, evidenceRunId: 'run-poc-01', messageCollection: "body('{action}')?['value']", nextLink: "body('{action}')?['@odata.nextLink']", attachmentCollection: "body('{action}')?['value']", attachmentType: "items('{item}')?['@odata.type']", immutableMessageId: "items('{item}')?['id']", immutableAttachmentId: "items('{item}')?['id']", attachmentName: "items('{item}')?['name']", contentType: "items('{item}')?['contentType']", sizeBytes: "items('{item}')?['size']", isInline: "items('{item}')?['isInline']", contentId: "items('{item}')?['contentId']", fileContentBase64: "body('{action}')?['contentBytes']", itemMimeBase64: "body('{action}')?['$content']", destinationBinaryBase64: "body('{action}')?['$content']", controlFileJson: "body('{action}')?['controlJson']", metadataFileId: "body('{action}')?['id']", metadataStatusCode: "outputs('{action}')?['statusCode']" },
    flowTemplates: {
      history: { triggers: { Manual: { type: 'Request', kind: 'Button' } }, actions: {} },
      continuous: { triggerProvenance: { kind: 'documented', url: 'https://learn.microsoft.com/en-us/azure/logic-apps/logic-apps-workflow-actions-triggers#recurrence-trigger' }, triggers: { Recurrence: { type: 'Recurrence', recurrence: { frequency: 'Minute', interval: 5, timeZone: 'UTC' } } }, actions: {} }
    },
    actions: Object.fromEntries(actionRoles.map(role => [role, actionTemplate(role)])),
  };
}

function findAction(actions, name) {
  for (const [key, action] of Object.entries(actions ?? {})) {
    if (key === name) return action;
    const nested = findAction(action.actions, name) ?? findAction(action.else?.actions, name);
    if (nested) return nested;
    for (const branch of Object.values(action.cases ?? {})) {
      const caseAction = findAction(branch.actions, name);
      if (caseAction) return caseAction;
    }
    const fallback = findAction(action.default?.actions, name);
    if (fallback) return fallback;
  }
  return undefined;
}

function allActions(actions, result = []) {
  for (const action of Object.values(actions ?? {})) {
    result.push(action);
    allActions(action.actions, result);
    allActions(action.else?.actions, result);
    for (const branch of Object.values(action.cases ?? {})) allActions(branch.actions, result);
    allActions(action.default?.actions, result);
  }
  return result;
}

function namedActions(actions, result = new Map()) {
  for (const [name, action] of Object.entries(actions ?? {})) {
    result.set(name, action);
    namedActions(action.actions, result);
    namedActions(action.else?.actions, result);
    for (const branch of Object.values(action.cases ?? {})) namedActions(branch.actions, result);
    namedActions(action.default?.actions, result);
  }
  return result;
}

test('manifest rejects missing action templates and unverified connection/environment references', () => {
  const missing = validManifest();
  delete missing.actions.graphListMessagesHistory;
  assert.throws(() => validateManifest(missing), /graphListMessages/);

  const noConnection = validManifest();
  noConnection.connections.oneDrive.verified = false;
  assert.throws(() => validateManifest(noConnection), /oneDrive.*verified/i);

  const noEnvironment = validManifest();
  noEnvironment.environment.id = '';
  assert.throws(() => validateManifest(noEnvironment), /environment/i);
});

test('manifest requires exact export provenance and rejects a mismatched observed slot', () => {
  const noExportProof = validManifest();
  noExportProof.evidence.exportSha256 = 'unknown';
  assert.throws(() => validateManifest(noExportProof), /SHA-256/i);

  const changed = validManifest();
  changed.actions.oneDriveCreateFile.template.inputs.parameters.fileName = 'not-the-observed-slot';
  assert.throws(() => validateManifest(changed), /slot|expected/i);
});

test('real tenant manifest binds documented operations and observed codecs while remaining undeployed', async () => {
  const path = new URL('../manifests/tenant-bindings.json', import.meta.url);
  const manifest = JSON.parse(await readFile(path, 'utf8'));
  assert.equal(manifest.status, 'COMPLETE');
  assert.equal(manifest.actions.oneDriveCreateFile.template.inputs.parameters.name, 'luna-poc-20261127-0734.json');
  assert.equal(manifest.actions.oneDriveGetContent.template.inputs.parameters.inferContentType, false);
  assert.equal(manifest.actions.oneDriveUpdateFile.template.inputs.host.operationId, 'UpdateFile');
  assert.equal(manifest.actions.oneDriveUpdateFile.provenance.kind, 'documented');
  assert.deepEqual(Object.keys(manifest.actions.oneDriveUpdateFile.template.inputs.parameters), ['id', 'body']);
  assert.equal(manifest.flowTemplates.continuous.triggers.Recurrence.recurrence.frequency, 'Minute');
  assert.equal(manifest.flowTemplates.continuous.triggers.Recurrence.recurrence.interval, 5);
  assert.ok(manifest.missingEvidence.some(item => item.includes('ItemAttachment MIME codec remains unresolved')));
  assert.ok(manifest.missingEvidence.some(item => item.includes('arbitrary file sizes')));
  const bootstrapEvidence = JSON.parse(await readFile(new URL('../../poc-observations/evidence-bootstrap-ui-20261127.json', import.meta.url), 'utf8'));
  assert.equal(manifest.bootstrap.evidenceKind, 'observed-ui');
  assert.equal(manifest.bootstrap.evidenceSha256, createHash('sha256').update(await readFile(new URL('../../poc-observations/evidence-bootstrap-ui-20261127.json', import.meta.url))).digest('hex'));
  assert.equal(manifest.bootstrap.verifiedAtUtc, bootstrapEvidence.observedAtUtc);
  assert.equal(manifest.bootstrap.writesPerformed, false);
  validateManifest(manifest);
  const runtimeEvidence = JSON.parse(await readFile(new URL('../../native-export/evidence-getcontent-20261127.json', import.meta.url), 'utf8'));
  const positive = runtimeEvidence.evidence.find(item => item.case === 'positive-fixture');
  const v2 = nativeDefinitionFromExport(JSON.parse(await readFile(new URL('../../native-export/package-inspection-20261127075254/Microsoft.Flow/flows/00000000-0000-0000-0000-000000000000/definition.json', import.meta.url), 'utf8')));
  const createInputBytes = Buffer.from(v2.actions.Create_file_1.inputs.parameters.body, 'utf8');
  const readbackBytes = Buffer.from(positive.body['$content'], 'base64');
  assert.deepEqual(readbackBytes, createInputBytes);
  assert.equal(createInputBytes.length, 75);
  assert.equal(manifest.selectors.provenance.destinationBinaryBase64.runId, positive.runId);
  assert.equal(manifest.selectors.provenance.controlFileJson.runId, positive.runId);
  assert.equal(manifest.selectors.provenance.metadataStatusCode.runId, runtimeEvidence.evidence.find(item => item.case === 'negative-missing-path-sentinel').runId);
  const incomplete = structuredClone(manifest);
  incomplete.status = 'INCOMPLETE';
  assert.throws(() => validateManifest(incomplete), /INCOMPLETE.*cannot generate/i);
  const candidate = buildCandidate(manifest);
  assert.equal(candidate.status, 'NOT_DEPLOYED');
  assert.equal(candidate.completeness, 'SCAFFOLD_ONLY');
  assert.equal(candidate.flows.history.metrics.actionCount, 487);
  assert.equal(candidate.flows.continuous.metrics.actionCount, 491);
  assert.equal(candidate.flows.history.metrics.maxContainerDepth, 8);
  assert.equal(candidate.flows.continuous.metrics.maxContainerDepth, 8);
  assert.equal(candidate.flows.history.metrics.nestedTerminateCount, 0);
  assert.equal(candidate.flows.continuous.metrics.nestedTerminateCount, 0);
  for (const [key, flow] of Object.entries(candidate.flows)) {
    const envelopePath = new URL(`../approved-envelopes-20261127-0920/${key}.approved.json`, import.meta.url);
    const envelope = JSON.parse(await readFile(envelopePath, 'utf8'));
    assert.equal(envelope.status, 'APPROVED_FOR_NATIVE_PACKAGING');
    assert.equal(envelope.complete, true);
    assert.equal(envelope.deployed, false);
    assert.equal(envelope.definitionSha256, canonicalSha256(envelope.definition));
    assert.deepEqual(envelope.definition, flow.definition);
    assert.equal(envelope.packagingDonorSha256, manifest.evidence.exportSha256);
    assert.match(envelope.bindingEvidenceSha256, /^[a-f0-9]{64}$/);
  }
});

test('documented fileAttachment contentBytes can be a gated intermediate; unproven item MIME is not a generation dependency', () => {
  const documentedFileBytes = validManifest();
  documentedFileBytes.probes.fileAttachmentContentBytes = 'NO_SAMPLE';
  const observedSelectorNames = ['messageCollection', 'nextLink', 'attachmentCollection', 'attachmentType', 'immutableMessageId', 'immutableAttachmentId', 'attachmentName', 'contentType', 'sizeBytes', 'isInline', 'contentId', 'itemMimeBase64', 'destinationBinaryBase64', 'controlFileJson', 'metadataFileId', 'metadataStatusCode'];
  documentedFileBytes.selectors.verified = false;
  documentedFileBytes.selectors.provenance = Object.fromEntries(observedSelectorNames.map(name => [name, { kind: 'observed', runId: 'run-poc-01' }]));
  documentedFileBytes.selectors.provenance.fileContentBase64 = {
      kind: 'documented', url: 'https://learn.microsoft.com/en-us/graph/api/resources/fileattachment?view=graph-rest-1.0',
      jsonPointer: '/body/contentBytes', runtimeGate: 'canonical-base64-roundtrip'
  };
  validateManifest(documentedFileBytes);
  assert.match(buildCandidate(documentedFileBytes).limitations.join(' '), /no real fileAttachment byte sample/);
  assert.throws(() => {
    const invalid = structuredClone(documentedFileBytes);
    invalid.selectors.provenance.destinationBinaryBase64 = { kind: 'documented', url: 'https://learn.microsoft.com/en-us/graph/api/resources/fileattachment?view=graph-rest-1.0', jsonPointer: '/body/contentBytes', runtimeGate: 'canonical-base64-roundtrip' };
    validateManifest(invalid);
  }, /destinationBinaryBase64 documented selector has no matching approved JSON pointer/);

  const absentItemSample = validManifest();
  absentItemSample.probes.itemAttachmentMime = 'UNRESOLVED';
  delete absentItemSample.selectors.itemMimeBase64;
  validateManifest(absentItemSample);
  const candidate = buildCandidate(absentItemSample);
  assert.equal(findAction(candidate.flows.history.definition.actions, 'History_Get_Item_Mime'), undefined);
  const attachmentRoute = findAction(candidate.flows.history.definition.actions, 'History_Attachment_Type_Route');
  assert.ok(attachmentRoute.default.actions);
  assert.match(JSON.stringify(attachmentRoute.default.actions), /UnresolvedCount/);
  assert.equal(candidate.unresolvedAttachmentClass, 'UNRESOLVED_ITEM_ATTACHMENT');
  assert.match(candidate.limitations.join(' '), /Item attachments remain unsupported and are counted unresolved/);
});

test('actual native package donor preserves observed HTTP and OneDrive connection/action fields', async () => {
  const packagePath = new URL('../native-donors/history-definition.json', import.meta.url);
  const exportDocument = JSON.parse(await readFile(packagePath, 'utf8'));
  const definition = nativeDefinitionFromExport(exportDocument);
  const graph = bindingFromNativeAction(definition, 'Send_an_HTTP_request', 'outlook', {
    requestUri: '/inputs/parameters/Uri', requestHeaders: '/inputs/parameters/CustomHeader1', method: '/inputs/parameters/Method'
  });
  assert.equal(graph.template.type, 'OpenApiConnection');
  assert.equal(graph.template.inputs.host.operationId, 'HttpRequest');
  assert.equal(graph.template.inputs.parameters.Uri, 'https://graph.microsoft.com/v1.0/me/messages?$select=id&$top=1');
  assert.equal(graph.template.inputs.parameters.CustomHeader1, 'Prefer: IdType="ImmutableId"');
  assert.equal(graph.connectionSlot.expected, 'shared_office365');
  const metadata = bindingFromNativeAction(definition, 'Get_file_metadata_using_path', 'oneDrive', { path: '/inputs/parameters/path' });
  assert.equal(metadata.template.inputs.host.operationId, 'GetFileMetadataByPath');
  assert.equal(metadata.template.inputs.parameters.path, '/email-automacao');
  assert.equal(metadata.connectionSlot.expected, 'shared_onedriveforbusiness');
});

test('v2 OneDrive Create and GetContent bindings use only observed action slots and preserve binary content settings', async () => {
  const exportPath = new URL('../../native-export/OUTLOOK_01_HISTORICO_ANEXOS_ONEDRIVE-package_20261127075254.zip', import.meta.url);
  const exportBytes = await readFile(exportPath);
  assert.equal(createHash('sha256').update(exportBytes).digest('hex').toUpperCase(), 'A1753E6FC32E021360E9F1C055C0C450DB01CA3A68BC877C2211BFE1EE72B067');
  const packagePath = new URL('../../native-export/package-inspection-20261127075254/Microsoft.Flow/flows/00000000-0000-0000-0000-000000000000/definition.json', import.meta.url);
  const definition = nativeDefinitionFromExport(JSON.parse(await readFile(packagePath, 'utf8')));
  const bindings = bindingsFromObservedOneDriveCreateAndGetContent(definition);
  assert.equal(bindings.oneDriveCreateFile.template.inputs.host.operationId, 'CreateFile');
  assert.equal(bindings.oneDriveCreateFile.connectionSlot.expected, 'shared_onedriveforbusiness');
  assert.deepEqual(Object.fromEntries(Object.entries(bindings.oneDriveCreateFile.slots).map(([name, slot]) => [name, slot.pointer])), {
    folderPath: '/inputs/parameters/folderPath', fileName: '/inputs/parameters/name', fileContent: '/inputs/parameters/body'
  });
  assert.equal(bindings.oneDriveCreateControlFile.template.inputs.host.operationId, 'CreateFile');
  assert.equal(bindings.oneDriveGetContent.template.inputs.host.operationId, 'GetFileContentByPath');
  assert.equal(bindings.oneDriveGetContent.template.inputs.parameters.inferContentType, false);
  assert.deepEqual(bindings.oneDriveGetContent.slots.path.pointer, '/inputs/parameters/path');
});

test('documented UpdateFile bindings reuse only the observed OneDrive connection host and exact documented id/body keys', async () => {
  const packagePath = new URL('../../native-export/package-inspection-20261127075254/Microsoft.Flow/flows/00000000-0000-0000-0000-000000000000/definition.json', import.meta.url);
  const definition = nativeDefinitionFromExport(JSON.parse(await readFile(packagePath, 'utf8')));
  const bindings = documentedOneDriveUpdateFileBindings(definition, 'https://learn.microsoft.com/en-us/connectors/onedriveforbusinessconnector/#update-file');
  for (const role of ['oneDriveUpdateFile', 'oneDriveUpdateControlFile']) {
    const binding = bindings[role];
    assert.equal(binding.provenance.kind, 'documented');
    assert.equal(binding.template.inputs.host.operationId, 'UpdateFile');
    assert.equal(binding.template.inputs.host.connectionName, definition.actions.Create_file_1.inputs.host.connectionName);
    assert.deepEqual(Object.keys(binding.template.inputs.parameters), ['id', 'body']);
    assert.equal(binding.slots.fileId.pointer, '/inputs/parameters/id');
    assert.equal(binding.slots.fileContent.pointer, '/inputs/parameters/body');
    assert.equal(binding.template.inputs.parameters.folderPath, undefined);
    assert.equal(binding.template.inputs.parameters.name, undefined);
  }
  assert.throws(() => documentedOneDriveUpdateFileBindings(definition, 'https://example.com/fake'), /official Microsoft Learn/);
});

test('action renaming rewrites loop references recursively inside connector parameter objects', () => {
  const tree = {
    History_For_Each_Message: {
      type: 'Foreach',
      actions: {
        History_NestedScope: {
          type: 'Scope',
          actions: {
            History_HttpAction: { type: 'ApiConnection', inputs: { parameters: { Uri: "@concat(items('History_For_Each_Message')?['id'])" } }, runAfter: {} }
          }
        }
      }
    }
  };
  const renamed = renameActionTree(tree, 'Work');
  assert.equal(renamed.Work_For_Each_Message.actions.Work_NestedScope.actions.Work_HttpAction.inputs.parameters.Uri, "@concat(items('Work_For_Each_Message')?['id'])");
});

test('candidate generation hydrates only observed pointer slots and always marks output not deployed', () => {
  const manifest = validManifest();
  const result = buildCandidate(manifest);
  assert.equal(result.status, 'NOT_DEPLOYED');
  assert.equal(result.completeness, 'SCAFFOLD_ONLY');
  assert.equal(result.deployed, false);
  assert.equal(result.flows.history.status, 'CANDIDATE_ONLY');
  assert.equal(result.flows.continuous.status, 'CANDIDATE_ONLY');
  assert.equal(result.flows.history.definition.triggers.Manual.type, 'Request');
  assert.equal(result.flows.continuous.definition.triggers.Recurrence.type, 'Recurrence');
  for (const flow of Object.values(result.flows)) {
    const initializeActions = Object.values(flow.definition.actions).filter(action => action.type === 'InitializeVariable');
    assert.ok(initializeActions.length >= 2);
    assert.ok(initializeActions.every(action => action.inputs.variables.length === 1), 'each Power Automate InitializeVariable action creates exactly one variable');
    assert.ok(initializeActions.some(action => action.inputs.variables[0].name === 'FlowState' && action.inputs.variables[0].type === 'object'));
    for (const action of allActions(flow.definition.actions).filter(action => action.type === 'SetVariable')) {
      assert.doesNotMatch(JSON.stringify(action.inputs.value), new RegExp(`variables\\(['\"]${action.inputs.name}['\"]\\)`), `${action.inputs.name} must be written from a prior output, never by self-reference`);
    }
    assert.doesNotMatch(JSON.stringify(flow.definition.actions), /variables\('(MessageId|AttachmentId|AttachmentType|OriginalName|ContentType|SizeBytes|IsInline|ContentId)'\)/, 'message and attachment metadata comes directly from current loop items');
  }
  assert.ok(result.flows.history.definition.actions.History_T0_If_Not_Started.actions.History_T0_Capture);
  assert.ok(result.flows.history.definition.actions.History_T0_If_Not_Started.actions.History_T0_Persist_Readback);
  assert.ok(result.flows.continuous.definition.actions.Work_Process_Page_Loop);
  assert.ok(result.flows.continuous.definition.actions.Work_Process_Page_Loop.actions.Graph_Work_Page);
  assert.ok(result.flows.continuous.definition.actions.Work_Process_Page_Loop.actions.Work_Process_Messages_Attachments);
  assert.ok(result.flows.continuous.definition.actions.Work_Process_Page_Loop.actions.Work_Commit_By_Mode.cases.WINDOW.actions.Work_Commit_Window_State);
  assert.ok(result.flows.continuous.definition.actions.Work_Process_Page_Loop.actions.Work_Commit_By_Mode.cases.SWEEP.actions.Work_Commit_Sweep_State);
  const sourceReadySet = findAction(result.flows.history.definition.actions, 'History_Set_Source_Ready');
  const sourceReadyExpression = findAction(result.flows.history.definition.actions, Object.keys(sourceReadySet.runAfter)[0]).inputs;
  assert.match(sourceReadyExpression, /base64\(base64ToBinary\(/, 'documented Graph contentBytes must pass a canonical base64 round-trip before create');
  assert.equal(findAction(result.flows.history.definition.actions, 'History_No_Binary_Source').type, 'ParseJson', 'invalid or unsupported source data blocks completion instead of silently skipping');
  assert.ok(result.requirements.history.some(x => /expectedPageCount\+1/.test(x)));
  assert.ok(result.requirements.continuous.some(x => /independent/.test(x)));

  const createFile = findAction(result.flows.history.definition.actions, 'History_Create_File');
  assert.equal(createFile.inputs.parameters.fileName, "@variables('FlowState')?['TargetName']");
  const pendingPage = findAction(result.flows.history.definition.actions, 'Registry_Pending_Create_Page_Version');
  const pendingIndex = findAction(result.flows.history.definition.actions, 'Registry_Pending_Create_Index_Version');
  const completePointer = findAction(result.flows.history.definition.actions, 'Registry_Complete_Update_Current_Pointer');
  assert.equal(pendingPage.inputs.parameters.folderPath, '/email-automacao/_controle/registro');
  assert.equal(pendingPage.inputs.parameters.fileName, "@variables('FlowState')?['PageFileName']");
  assert.equal(pendingIndex.inputs.parameters.fileName, "@variables('FlowState')?['IndexFileName']");
  assert.equal(completePointer.inputs.parameters.fileId, "@variables('FlowState')?['CurrentPointerId']");
  assert.equal(JSON.stringify(result).includes('TOKEN_'), false, 'unresolved binding tokens must never leak into candidate output');
});

test('generated WDL has resolvable action references and declares initialized state before use', () => {
  const result = buildCandidate(validManifest());
  for (const flow of Object.values(result.flows)) {
    const errors = validateWdl(flow.definition);
    assert.deepEqual(errors, [], errors.join('\n'));
  }
});

test('generated guard expressions are balanced and WDL validator rejects an unterminated guard', () => {
  const candidate = buildCandidate(validManifest());
  for (const flow of Object.values(candidate.flows)) assert.deepEqual(validateWdl(flow.definition), []);

  const malformed = structuredClone(candidate.flows.history.definition);
  const identity = findAction(malformed.actions, 'History_Assert_State_Identity');
  assert.ok(identity);
  identity.inputs.content = identity.inputs.content.slice(0, -1);
  assert.ok(validateWdl(malformed).some(error => /History_Assert_State_Identity.*unclosed parenthesis/.test(error)), validateWdl(malformed).join('\n'));
});

test('both generated flows declare the exact empty native authentication and connection parameter schemas', async () => {
  const donorPath = new URL('../../native-export/package-inspection-20261127075254/Microsoft.Flow/flows/00000000-0000-0000-0000-000000000000/definition.json', import.meta.url);
  const donor = JSON.parse(await readFile(donorPath, 'utf8'));
  const expected = donor.properties.definition.parameters;
  assert.deepEqual(expected, {
    '$authentication': { defaultValue: {}, type: 'SecureObject' },
    '$connections': { defaultValue: {}, type: 'Object' }
  });
  const candidate = buildCandidate(validManifest());
  for (const flow of Object.values(candidate.flows)) {
    assert.deepEqual(flow.definition.parameters, expected);
    assert.deepEqual(validateWdl(flow.definition), []);
  }
  const missing = structuredClone(candidate.flows.history.definition);
  delete missing.parameters.$connections;
  assert.ok(validateWdl(missing).some(error => error.includes('required native workflow parameter $connections is not declared')));
});

test('native definitions fit action and nesting ceilings and contain no Terminate under loops', () => {
  const result = buildCandidate(validManifest());
  for (const flow of Object.values(result.flows)) {
    assert.deepEqual(validateWdl(flow.definition), []);
    assert.ok(flow.metrics.actionCount <= 500);
    assert.ok(flow.metrics.maxContainerDepth <= 8);
    assert.equal(flow.metrics.nestedTerminateCount, 0);
  }
});

test('every generated connector invocation is explicitly hydrated and contains no donor sample URI or generic path', () => {
  const result = buildCandidate(validManifest());
  for (const flow of Object.values(result.flows)) {
    const connectors = allActions(flow.definition.actions).filter(action => action.type === 'ApiConnection');
    assert.ok(connectors.length > 0);
    for (const action of connectors) {
      const parameters = action.inputs.parameters;
      assert.equal(JSON.stringify(parameters).includes('TOKEN_'), false);
      if (parameters.Method === 'GET') {
        assert.match(parameters.Uri, /^(@|https:\/\/graph\.microsoft\.com\/v1\.0\/)/);
        assert.doesNotMatch(parameters.Uri, /\$top=1(?:&|$)/, 'native donor PoC URI must not survive hydration');
      }
      if ('path' in parameters && !String(parameters.path).startsWith('@')) {
        assert.match(parameters.path, /^\/email-automacao(?:\/|$)/);
      }
      if ('folderPath' in parameters) assert.match(parameters.folderPath, /^\/email-automacao(?:\/|$)/);
    }
  }
});

test('orphan registry recovery adopts only a parsed expected page after exact status classification', () => {
  const result = buildCandidate(validManifest());
  const history = result.flows.history.definition.actions;
  const orphanGate = history.History_Registry_Validate.actions.Registry_Orphan_Gate;
  const status200 = orphanGate.cases['200'].actions;
  assert.ok(status200.Registry_Read_Orphan_Page);
  assert.ok(status200.Registry_Parse_Orphan_Page);
  assert.ok(status200.Registry_Assert_Orphan_Keys_Unique);
  assert.ok(status200.Registry_Orphan_Index_Route.cases['404'].actions.Registry_Orphan_Create_Index);
  assert.ok(status200.Registry_Orphan_Index_Route.cases['200'].actions.Registry_Orphan_Use_Existing_Index);
  assert.ok(status200.Registry_Assert_Orphan_Index);
  assert.ok(status200.Registry_Orphan_Update_Pointer);
  assert.equal(orphanGate.default.actions.Registry_Orphan_Fail_Closed.inputs.runStatus, 'Failed');
  assert.match(history.History_Registry_Validate.actions.Registry_Build_Orphan_Page_Path.inputs, /PageVersion/);
});

test('Pending recovery reloads its indexed page and reuses the reserved target without overwrite', () => {
  const result = buildCandidate(validManifest());
  const history = result.flows.history.definition.actions;
  const pending = history.History_Page_Loop.actions.History_For_Each_Message.actions.History_Process_Attachment_Pages.actions.History_For_Each_Attachment.actions.History_If_New_Key.else.actions.History_Existing_Complete_Skip.else.actions;
  assert.ok(pending.History_Pending_Read_Original_Page);
  assert.ok(pending.History_Pending_Assert_Original_Page);
  assert.equal(pending.History_Pending_Set_Original_Target_Name.inputs.value, "@outputs('State_Batch_History_Pending_Set_Original_Target_Name')");
  assert.match(findAction(pending, 'State_Batch_History_Pending_Set_Original_Target_Name').inputs, /first\(body\('History_Pending_Find_Record_In_Original_Page'\)\)\?\['targetName'\]/);
  assert.equal(pending.History_Pending_Probe_Target.inputs.parameters.path, "@concat('/email-automacao/',variables('FlowState')?['TargetName'])");
  assert.match(pending.History_Pending_Create_Only_When_Missing.expression, /'404'/);
  assert.ok(pending.History_Pending_Create_Only_When_Missing.actions.History_Pending_Create_File);
  assert.ok(pending.History_Pending_Create_Only_When_Missing.else.actions.History_Pending_Existing_Target_Kept);
  assert.match(pending.History_Pending_Complete_After_Byte_Compare.expression, /History_Pending_Byte_Compare/);
  assert.ok(pending.History_Pending_Find_Latest_Page_Entries);
  assert.ok(pending.History_Pending_Restore_Latest_Page_Entries);
  assert.equal(JSON.stringify(pending).match(/History_Pending_Create_File/g).length, 1, 'the target create appears only in the exact-404 branch');
});

test('history and continuous invariants remain explicit and checkpoint gate is fail-closed', () => {
  const result = buildCandidate(validManifest());
  const history = result.flows.history.definition.actions;
  const continuous = result.flows.continuous.definition.actions;
  const historyList = findAction(history, 'History_List_Messages');
  assert.equal(historyList.inputs.parameters.requestUri, "@variables('FlowState')?['NextLinkMensagens']");
  assert.equal(historyList.inputs.parameters.requestUri.includes('hasAttachments eq'), false);
  assert.equal(historyList.inputs.parameters.requestUri.includes('$filter'), false);
  assert.match(findAction(history, 'History_Follow_NextLink').inputs, /nextLink/);
  const sourceNotReady = findAction(history, 'History_Set_Source_Not_Ready');
  const sourceNotReadyCompose = Object.keys(sourceNotReady.runAfter)[0];
  assert.ok(findAction(history, sourceNotReadyCompose).runAfter.History_Append_Pending_To_Lookup, 'batched state updates must preserve the pending-before-source-read dependency');
  assert.match(findAction(history, 'History_Complete_After_Byte_Compare').expression, /History_Byte_Compare/);
  const work = continuous.Work_Process_Page_Loop.actions;
  const windowCommitJson = JSON.stringify(work.Work_Commit_By_Mode.cases.WINDOW.actions);
  assert.match(windowCommitJson, /WorkNextLink/);
  assert.match(windowCommitJson, /WindowEndUtc/);
  assert.match(work.Work_Page_Completion_Gate.expression, /PendingCount/);
  assert.match(work.Work_Page_Completion_Gate.expression, /UnresolvedCount/);
  assert.match(windowCommitJson, /WindowStartUtc/);
  const renderedCursor = WINDOW_TRANSITION_EXPRESSIONS.cursor.slice(1).replace(/variables\('([^']+)'\)/g, "variables('FlowState')?['$1']");
  const renderedPhase = WINDOW_TRANSITION_EXPRESSIONS.phase.slice(1).replace(/variables\('([^']+)'\)/g, "variables('FlowState')?['$1']");
  assert.ok(windowCommitJson.includes(renderedCursor), 'the generated cursor must preserve the old phase on failure and queue SENT after an empty RECEIVED page');
  assert.ok(windowCommitJson.includes(renderedPhase), 'the generated phase must advance RECEIVED→SENT and SENT→DONE only after clean pages');
  assert.match(continuous.Window_Capture_Bounds.expression, /WindowStatus.*IDLE/);
  const continuousGate = findAction(continuous, 'Continuous_History_Gate');
  assert.equal(continuousGate.expression, CONTINUOUS_HISTORY_GATE.replace(/variables\('([^']+)'\)/g, "variables('FlowState')?['$1']"));
  assert.equal(continuousGate.else.actions.Continuous_History_Not_Ready_Fail_Closed.type, 'ParseJson');
  assert.deepEqual(continuous.Continuous_Registry_Validate.runAfter, { Continuous_Read_Verify_State: ['Succeeded'] }, 'failed readiness scope must skip all registry validation/bootstrap mutations');
  const sweepCommitJson = JSON.stringify(work.Work_Commit_By_Mode.cases.SWEEP.actions);
  assert.match(sweepCommitJson, /SweepNextLink/);
  assert.match(sweepCommitJson, /Work_Sweep/);
  for (const flow of Object.values(result.flows)) {
    const json = JSON.stringify(flow.definition);
    assert.doesNotMatch(json, /Delete message|Move message|Mark as read|overwrite/i);
    assert.doesNotMatch(json, /"method"\s*:\s*"(POST|PATCH|DELETE)"/i, 'Graph templates must not write mailbox data');
  }
});

test('window transition matrix never checkpoints after RECEIVED and freezes progress on failures', () => {
  const base = { phase: 'RECEIVED', cursor: 'received-current', status: 'RUNNING', checkpoint: 'prior', windowEnd: 'captured-upper', errorCount: 0, pendingCount: 0, unresolvedCount: 0, registryBlocked: false, fatalCode: '' };
  const receivedNext = transitionWindowState(base, { nextLink: 'received-next', sentUri: 'sent-start' });
  assert.deepEqual(receivedNext, { phase: 'RECEIVED', cursor: 'received-next', status: 'RUNNING', checkpoint: 'prior' });
  const receivedEmpty = transitionWindowState(base, { nextLink: '', sentUri: 'sent-start' });
  assert.deepEqual(receivedEmpty, { phase: 'SENT', cursor: 'sent-start', status: 'RUNNING', checkpoint: 'prior' });
  const sentNext = transitionWindowState({ ...base, phase: 'SENT', cursor: 'sent-current' }, { nextLink: 'sent-next', sentUri: 'sent-start' });
  assert.deepEqual(sentNext, { phase: 'SENT', cursor: 'sent-next', status: 'RUNNING', checkpoint: 'prior' });
  const sentEmpty = transitionWindowState({ ...base, phase: 'SENT', cursor: 'sent-current' }, { nextLink: '', sentUri: 'sent-start' });
  assert.deepEqual(sentEmpty, { phase: 'DONE', cursor: '', status: 'COMPLETE', checkpoint: 'captured-upper' });
  for (const failedState of [{ ...base, errorCount: 1 }, { ...base, pendingCount: 1 }, { ...base, unresolvedCount: 1 }, { ...base, registryBlocked: true }, { ...base, fatalCode: 'PAGE_FAILED' }]) {
    assert.deepEqual(transitionWindowState(failedState, { nextLink: 'would-advance', sentUri: 'sent-start' }), {
      phase: failedState.phase, cursor: failedState.cursor, status: failedState.status, checkpoint: failedState.checkpoint
    });
  }
});

test('continuous readiness gate requires complete persisted history, exhausted cursor, and clean counters before journal writes', () => {
  const ready = { historyStarted: true, historyComplete: true, dataCorteUtc: '2026-11-27T00:00:00Z', historyNextLink: '', windowRunErrorCount: 0, pendingCount: 0, unresolvedCount: 0, exceptionCount: 0 };
  assert.equal(isContinuousReady(ready), true);
  for (const invalid of [
    { historyStarted: false }, { historyComplete: false }, { dataCorteUtc: '' }, { historyNextLink: 'next' },
    { windowRunErrorCount: 1 }, { pendingCount: 1 }, { unresolvedCount: 1 }, { exceptionCount: 1 }
  ]) assert.equal(isContinuousReady({ ...ready, ...invalid }), false, `must block on ${Object.keys(invalid)[0]}`);
});

test('canonical base64 equality is case-sensitive and checks equal length', () => {
  assert.equal(compareCanonicalBytes('AAECAw==', 'AAECAw=='), true);
  assert.equal(compareCanonicalBytes('AaECAw==', 'AAECAw=='), false);
  assert.equal(compareCanonicalBytes('AAECAw==', 'AAECAw'), false);
});

test('state and registry writes read back the exact folder and filename they created', async () => {
  const manifest = JSON.parse(await readFile(new URL('../manifests/tenant-bindings.json', import.meta.url), 'utf8'));
  const candidate = buildCandidate(manifest);
  const stateRoot = '/email-automacao/_controle/estado';
  const registryRoot = '/email-automacao/_controle/registro';
  const expectedStatePrefixes = {
    history: ['History_T0', 'History_Page', 'History_Complete'],
    continuous: ['Window_Bounds', 'Work_Sweep_Started', 'Work_Window', 'Work_Sweep']
  };

  for (const [flowKey, prefixes] of Object.entries(expectedStatePrefixes)) {
    const actions = namedActions(candidate.flows[flowKey].definition.actions);
    for (const prefix of prefixes) {
      const create = actions.get(`${prefix}_Create_State_Version`);
      const readback = actions.get(`${prefix}_Readback_State_Version`);
      const buildPath = actions.get(`${prefix}_Build_State_Version_Path`);
      assert.ok(create && readback && buildPath, `${flowKey}/${prefix} must have state version create, path and readback actions`);
      assert.equal(create.inputs.parameters.folderPath, stateRoot, `${flowKey}/${prefix} state create folder`);
      assert.equal(create.inputs.parameters.name, `@outputs('${prefix}_Build_State_Version_Name')`, `${flowKey}/${prefix} state create name`);
      assert.equal(buildPath.inputs, `@concat('${stateRoot}/',outputs('${prefix}_Build_State_Version_Name'))`, `${flowKey}/${prefix} state readback path builder`);
      assert.equal(readback.inputs.parameters.path, `@outputs('${prefix}_Build_State_Version_Path')`, `${flowKey}/${prefix} state readback path`);
    }
  }

  const history = namedActions(candidate.flows.history.definition.actions);
  const bootstrapStateCreate = history.get('History_Bootstrap_Create_State_Version');
  assert.equal(bootstrapStateCreate.inputs.parameters.folderPath, stateRoot);
  assert.equal(bootstrapStateCreate.inputs.parameters.name, "@variables('FlowState')?['ContinuousStateFileName']");
  assert.equal(history.get('History_Bootstrap_Read_State_Version').inputs.parameters.path, `${stateRoot}/estado_continuo_v000000.json`);
  assert.equal(history.get('History_Probe_State_Pointer').inputs.parameters.path, `${stateRoot}/estado_continuo_current.json`);
  assert.equal(history.get('History_Bootstrap_Create_Pointer').inputs.parameters.folderPath, stateRoot);
  assert.equal(history.get('History_Bootstrap_Create_Pointer').inputs.parameters.name, 'estado_continuo_current.json');
  assert.equal(history.get('History_Bootstrap_Read_Pointer').inputs.parameters.path, `${stateRoot}/estado_continuo_current.json`);
  assert.equal(history.get('History_Bootstrap_Create_Marker').inputs.parameters.folderPath, stateRoot);
  assert.equal(history.get('History_Bootstrap_Create_Marker').inputs.parameters.name, 'bootstrap_initialized.json');
  assert.equal(history.get('History_Probe_State_Bootstrap_Marker').inputs.parameters.path, `${stateRoot}/bootstrap_initialized.json`);

  for (const flowKey of ['history', 'continuous']) {
    const actions = namedActions(candidate.flows[flowKey].definition.actions);
    const targetPrefix = flowKey === 'history' ? 'History' : 'Work';
    for (const suffix of ['Create_File', 'Pending_Create_File']) {
      const create = actions.get(`${targetPrefix}_${suffix}`);
      assert.ok(create, `${flowKey} must define ${targetPrefix}_${suffix}`);
      assert.equal(create.inputs.parameters.folderPath, '/email-automacao');
      assert.equal(create.inputs.parameters.name, "@variables('FlowState')?['TargetName']");
    }
    assert.equal(actions.get(`${targetPrefix}_Readback_Target`).inputs.parameters.path, "@concat('/email-automacao/',variables('FlowState')?['TargetName'])");
    assert.equal(actions.get(`${targetPrefix}_Pending_Probe_Target`).inputs.parameters.path, "@concat('/email-automacao/',variables('FlowState')?['TargetName'])");
    for (const [name, getMetadata] of [...actions.entries()].filter(([actionName]) => actionName.endsWith('_Get_State_Pointer_Metadata'))) {
      const prefix = name.replace(/_Get_State_Pointer_Metadata$/, '');
      const pointerPath = `${stateRoot}/estado_continuo_current.json`;
      assert.equal(getMetadata.inputs.parameters.path, pointerPath, `${flowKey}/${prefix} metadata path`);
      assert.equal(actions.get(`${prefix}_Update_State_Pointer`).inputs.parameters.id, `@variables('FlowState')?['ContinuousStateFileId']`);
      assert.equal(actions.get(`${prefix}_Read_State_Pointer`).inputs.parameters.path, pointerPath);
    }
    const pageWriters = [...actions.entries()].filter(([name]) => name.endsWith('_Create_Page_Version'));
    const indexWriters = [...actions.entries()].filter(([name]) => name.endsWith('_Create_Index_Version'));
    assert.ok(pageWriters.length > 0, `${flowKey} must contain registry page commits`);
    assert.ok(indexWriters.length > 0, `${flowKey} must contain registry index commits`);
    for (const [name, create] of pageWriters) {
      const prefix = name.replace(/_Create_Page_Version$/, '');
      assert.equal(create.inputs.parameters.folderPath, registryRoot);
      assert.equal(create.inputs.parameters.name, "@variables('FlowState')?['PageFileName']");
      assert.equal(actions.get(`${prefix}_Build_Page_Path`).inputs, `@concat('${registryRoot}/',variables('FlowState')?['PageFileName'])`);
      assert.equal(actions.get(`State_Batch_${prefix}_Set_Page_Path`).inputs, `@setProperty(variables('FlowState'),'RegistryPagePath',outputs('${prefix}_Build_Page_Path'))`);
      assert.equal(actions.get(`${prefix}_Read_Page_Version`).inputs.parameters.path, "@variables('FlowState')?['RegistryPagePath']");
    }
    for (const [name, create] of indexWriters) {
      const prefix = name.replace(/_Create_Index_Version$/, '');
      assert.equal(create.inputs.parameters.folderPath, registryRoot);
      assert.equal(create.inputs.parameters.name, "@variables('FlowState')?['IndexFileName']");
      assert.equal(actions.get(`${prefix}_Build_Index_Path`).inputs, `@concat('${registryRoot}/',variables('FlowState')?['IndexFileName'])`);
      assert.equal(actions.get(`State_Batch_${prefix}_Set_Index_Path`).inputs, `@setProperty(variables('FlowState'),'RegistryIndexPath',outputs('${prefix}_Build_Index_Path'))`);
      assert.equal(actions.get(`${prefix}_Read_Index_Version`).inputs.parameters.path, "@variables('FlowState')?['RegistryIndexPath']");
    }
    for (const [name, getMetadata] of [...actions.entries()].filter(([actionName]) => actionName.endsWith('_Get_Pointer_Metadata'))) {
      const prefix = name.replace(/_Get_Pointer_Metadata$/, '');
      const readPointer = actions.get(`${prefix}_Read_Current_Pointer`);
      if (!readPointer) continue;
      const pointerPath = `${registryRoot}/index_current.json`;
      assert.equal(getMetadata.inputs.parameters.path, pointerPath);
      assert.equal(readPointer.inputs.parameters.path, pointerPath);
    }
  }

  const historyRegistry = namedActions(candidate.flows.history.definition.actions);
  assert.equal(historyRegistry.get('Registry_Bootstrap_Create_Index').inputs.parameters.folderPath, registryRoot);
  assert.equal(historyRegistry.get('Registry_Bootstrap_Create_Index').inputs.parameters.name, 'index_v000000.json');
  assert.equal(historyRegistry.get('Registry_Bootstrap_Read_Index').inputs.parameters.path, `${registryRoot}/index_v000000.json`);
  assert.equal(historyRegistry.get('Registry_Bootstrap_Create_Pointer').inputs.parameters.folderPath, registryRoot);
  assert.equal(historyRegistry.get('Registry_Bootstrap_Create_Pointer').inputs.parameters.name, 'index_current.json');
  assert.equal(historyRegistry.get('Registry_Bootstrap_Read_Pointer').inputs.parameters.path, `${registryRoot}/index_current.json`);
  assert.equal(historyRegistry.get('Registry_Bootstrap_Create_Marker').inputs.parameters.folderPath, registryRoot);
  assert.equal(historyRegistry.get('Registry_Bootstrap_Create_Marker').inputs.parameters.name, 'bootstrap_initialized.json');
  assert.equal(historyRegistry.get('Registry_Probe_Bootstrap_Marker').inputs.parameters.path, `${registryRoot}/bootstrap_initialized.json`);
});
