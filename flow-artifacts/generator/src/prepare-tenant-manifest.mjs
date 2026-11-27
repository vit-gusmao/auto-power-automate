import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import {
  bindingFromNativeAction,
  bindingsFromObservedOneDriveCreateAndGetContent,
  documentedOneDriveUpdateFileBindings,
  nativeDefinitionFromExport
} from './generator.mjs';

const root = resolve(import.meta.dirname, '..');
const manifestPath = resolve(root, 'manifests', 'tenant-bindings.json');
const exportV1Path = resolve(root, '..', 'native-export', 'OUTLOOK_01_HISTORICO_ANEXOS_ONEDRIVE-package_20261127060133.zip');
const exportV2Path = resolve(root, '..', 'native-export', 'OUTLOOK_01_HISTORICO_ANEXOS_ONEDRIVE-package_20261127075254.zip');
const exportV1Json = resolve(root, 'native-donors', 'history-definition.json');
const exportV2Json = resolve(root, '..', 'native-export', 'package-inspection-20261127075254', 'Microsoft.Flow', 'flows', '00000000-0000-0000-0000-000000000000', 'definition.json');
const bootstrapEvidencePath = resolve(root, '..', 'poc-observations', 'evidence-bootstrap-ui-20261127.json');
const contentReadRunId = '<RUN_ID>';
const notFoundRunId = '<RUN_ID>';

const sha256 = async path => createHash('sha256').update(await readFile(path)).digest('hex');
async function atomicWrite(path, text) {
  const temporaryPath = `${path}.${process.pid}.${randomUUID()}.tmp`;
  await writeFile(temporaryPath, text, { flag: 'wx' });
  try { await rename(temporaryPath, path); }
  catch (error) { await unlink(temporaryPath).catch(() => {}); throw error; }
}
const nativeV1 = JSON.parse(await readFile(exportV1Json, 'utf8'));
const nativeV2 = JSON.parse(await readFile(exportV2Json, 'utf8'));
const definitionV1 = nativeDefinitionFromExport(nativeV1);
const definitionV2 = nativeDefinitionFromExport(nativeV2);
const graphPurposes = { requestUri: '/inputs/parameters/Uri', requestHeaders: '/inputs/parameters/CustomHeader1', method: '/inputs/parameters/Method' };
const graphTemplate = bindingFromNativeAction(definitionV1, 'Send_an_HTTP_request', 'outlook', graphPurposes);
const metadataTemplate = bindingFromNativeAction(definitionV1, 'Get_file_metadata_using_path', 'oneDrive', { path: '/inputs/parameters/path' });
const oneDriveBindings = bindingsFromObservedOneDriveCreateAndGetContent(definitionV2);
const documentedUpdates = documentedOneDriveUpdateFileBindings(definitionV2, 'https://learn.microsoft.com/en-us/connectors/onedriveforbusinessconnector/#update-file');
const actions = {};
for (const role of ['graphListMessagesHistory', 'graphListMessagesWindowReceived', 'graphListMessagesWindowSent', 'graphListMessagesSweep', 'graphListAttachments', 'graphGetFileAttachment', 'graphGetItemAttachment']) actions[role] = structuredClone(graphTemplate);
actions.oneDriveCreateFile = oneDriveBindings.oneDriveCreateFile;
actions.oneDriveCreateControlFile = oneDriveBindings.oneDriveCreateControlFile;
actions.oneDriveGetContent = oneDriveBindings.oneDriveGetContent;
actions.oneDriveGetMetadata = metadataTemplate;
Object.assign(actions, documentedUpdates);

const selectors = {
  evidenceRunId: contentReadRunId,
  provenance: {
    messageCollection: { kind: 'documented', url: 'https://learn.microsoft.com/en-us/graph/api/user-list-messages?view=graph-rest-1.0', jsonPointer: '/body/value' },
    nextLink: { kind: 'documented', url: 'https://learn.microsoft.com/en-us/graph/paging?view=graph-rest-1.0', jsonPointer: '/body/@odata.nextLink' },
    attachmentCollection: { kind: 'documented', url: 'https://learn.microsoft.com/en-us/graph/api/message-list-attachments?view=graph-rest-1.0', jsonPointer: '/body/value' },
    attachmentType: { kind: 'documented', url: 'https://learn.microsoft.com/en-us/graph/api/resources/attachment?view=graph-rest-1.0', jsonPointer: '/body/value/*/@odata.type' },
    immutableMessageId: { kind: 'documented', url: 'https://learn.microsoft.com/en-us/graph/api/resources/message?view=graph-rest-1.0', jsonPointer: '/body/value/*/id', immutableHeader: 'Prefer: IdType="ImmutableId"' },
    immutableAttachmentId: { kind: 'documented', url: 'https://learn.microsoft.com/en-us/graph/api/resources/attachment?view=graph-rest-1.0', jsonPointer: '/body/value/*/id' },
    attachmentName: { kind: 'documented', url: 'https://learn.microsoft.com/en-us/graph/api/resources/attachment?view=graph-rest-1.0', jsonPointer: '/body/value/*/name' },
    contentType: { kind: 'documented', url: 'https://learn.microsoft.com/en-us/graph/api/resources/fileattachment?view=graph-rest-1.0', jsonPointer: '/body/value/*/contentType' },
    sizeBytes: { kind: 'documented', url: 'https://learn.microsoft.com/en-us/graph/api/resources/attachment?view=graph-rest-1.0', jsonPointer: '/body/value/*/size' },
    isInline: { kind: 'documented', url: 'https://learn.microsoft.com/en-us/graph/api/resources/fileattachment?view=graph-rest-1.0', jsonPointer: '/body/value/*/isInline' },
    contentId: { kind: 'documented', url: 'https://learn.microsoft.com/en-us/graph/api/resources/fileattachment?view=graph-rest-1.0', jsonPointer: '/body/value/*/contentId' },
    fileContentBase64: { kind: 'documented', url: 'https://learn.microsoft.com/en-us/graph/api/resources/fileattachment?view=graph-rest-1.0', jsonPointer: '/body/contentBytes', runtimeGate: 'canonical-base64-roundtrip' },
    destinationBinaryBase64: { kind: 'observed', runId: contentReadRunId, jsonPointer: '/body/$content' },
    controlFileJson: { kind: 'observed', runId: contentReadRunId, jsonPointer: '/body/$content', decoding: 'base64ToString then json' },
    metadataFileId: { kind: 'documented', url: 'https://learn.microsoft.com/en-us/connectors/onedriveforbusinessconnector/#get-file-metadata-using-path', jsonPointer: '/body/Id' },
    metadataStatusCode: { kind: 'observed', runId: notFoundRunId, jsonPointer: '/statusCode', observed404: true }
  },
  messageCollection: "body('{action}')?['value']",
  nextLink: "body('{action}')?['@odata.nextLink']",
  attachmentCollection: "body('{action}')?['value']",
  attachmentType: "items('{item}')?['@odata.type']",
  immutableMessageId: "items('{item}')?['id']",
  immutableAttachmentId: "items('{item}')?['id']",
  attachmentName: "items('{item}')?['name']",
  contentType: "items('{item}')?['contentType']",
  sizeBytes: "items('{item}')?['size']",
  isInline: "items('{item}')?['isInline']",
  contentId: "items('{item}')?['contentId']",
  fileContentBase64: "body('{action}')?['contentBytes']",
  destinationBinaryBase64: "body('{action}')?['$content']",
  controlFileJson: "json(base64ToString(body('{action}')?['$content']))",
  metadataFileId: "body('{action}')?['Id']",
  metadataStatusCode: "outputs('{action}')?['statusCode']"
};

const exportShaV1 = await sha256(exportV1Path);
const exportShaV2 = await sha256(exportV2Path);
const bootstrapSha = await sha256(bootstrapEvidencePath);
const bootstrapEvidence = JSON.parse(await readFile(bootstrapEvidencePath, 'utf8'));
const manifest = {
  schemaVersion: 1,
  status: 'COMPLETE',
  completeness: 'CONTRACTS_BOUND_RUNTIME_IMPORT_PENDING',
  deployed: false,
  evidence: {
    exportPath: '../../native-export/OUTLOOK_01_HISTORICO_ANEXOS_ONEDRIVE-package_20261127060133.zip',
    exportSha256: exportShaV1,
    supplementalExports: [{ path: '../../native-export/OUTLOOK_01_HISTORICO_ANEXOS_ONEDRIVE-package_20261127075254.zip', sha256: exportShaV2, purpose: 'Observed OneDrive CreateFile/GetFileContentByPath templates; not a complete flow binding export.' }],
    observedRunId: contentReadRunId,
    verifiedAtUtc: '2026-11-27T08:22:56.792Z',
    tenantMailbox: 'usuario@exemplo.com.br',
    environment: { id: 'envDefault-00000000-0000-0000-0000-000000000000', name: 'Default' },
    runtimeObservations: [{
      runId: contentReadRunId,
      action: 'Create_file_1',
      outcome: 'Succeeded',
      envelope: { statusCode: 200, bodyType: 'object', bodyFieldNames: ['Id', 'Name', 'NameNoExt', 'DisplayName', 'Path', 'Size', 'MediaType', 'IsFolder', 'ETag', 'FileLocator', 'Level'] },
      knownPointers: { statusCode: '/statusCode', fileId: '/body/Id', path: '/body/Path' },
      limitation: 'Create returned metadata; the linked GetFileContentByPath action supplies separate content/readback evidence.'
    }, {
      runId: contentReadRunId,
      action: 'Get_file_content_using_path',
      outcome: 'Succeeded',
      envelope: { statusCode: 200, bodyType: 'object', contentType: 'application/octet-stream', bodyFieldNames: ['$content-type', '$content'], decodedLength: 75, decodedSha256: 'afe6ad9aeaa40187fe7099265c88ea8e7e8e4557355ea385f31e6a7e978e20c4' },
      knownPointers: { statusCode: '/statusCode', binaryBase64: '/body/$content', controlFileJson: '/body/$content' },
      verification: 'Base64-decoded 75 bytes equal the Create_file_1 input byte-for-byte; SHA-256 afe6ad9aeaa40187fe7099265c88ea8e7e8e4557355ea385f31e6a7e978e20c4 on both sides.'
    }, {
      runId: notFoundRunId,
      action: 'Get_file_content_using_path',
      outcome: 'Failed with observed connector response',
      envelope: { statusCode: 404, bodyFieldNames: ['status', 'message'], messagePrefix: 'File not found' },
      knownPointers: { statusCode: '/statusCode' },
      limitation: 'Only exact 404 classifies as absent; auth, parse, timeout, and other statuses remain failures.'
    }],
    templateSources: {
      graphHttpAndMetadata: { path: '../native-donors/history-definition.json', sourceExportSha256: exportShaV1, actions: ['Send_an_HTTP_request', 'Get_file_metadata_using_path'] },
      oneDriveCreateAndRead: { path: '../../native-export/package-inspection-20261127075254/Microsoft.Flow/flows/00000000-0000-0000-0000-000000000000/definition.json', sourceExportSha256: exportShaV2, actions: ['Create_file_1', 'Get_file_content_using_path'] }
    }
  },
  environment: { id: 'envDefault-00000000-0000-0000-0000-000000000000', name: 'Default', verified: true },
  connections: {
    outlook: { referenceName: 'shared_office365', connectionId: nativeV1.properties.definition.actions.Send_an_HTTP_request.inputs.host.connectionName, verified: true, account: 'usuario@exemplo.com.br' },
    oneDrive: { referenceName: 'shared_onedriveforbusiness', connectionId: nativeV1.properties.definition.actions.Get_file_metadata_using_path.inputs.host.connectionName, verified: true, account: 'usuario@exemplo.com.br' }
  },
  directories: Object.fromEntries(['/email-automacao', '/email-automacao/_controle', '/email-automacao/_controle/registro', '/email-automacao/_controle/estado', '/email-automacao/_auditoria'].map(path => [path, { verified: true, evidencePath: '../../poc-observations/evidence-bootstrap-ui-20261127.json', evidenceSha256: bootstrapSha, observedAtUtc: bootstrapEvidence.observedAtUtc }])),
  flowTemplates: {
    history: { triggers: { manual: structuredClone(definitionV1.triggers.manual) }, actions: {} },
    continuous: {
      triggerProvenance: { kind: 'documented', url: 'https://learn.microsoft.com/en-us/azure/logic-apps/logic-apps-workflow-actions-triggers#recurrence-trigger', description: 'WDL built-in Recurrence trigger; Microsoft Learn documents type, frequency, interval, startTime, timeZone, and schedule schema.' },
      triggers: { Recurrence: { type: 'Recurrence', recurrence: { frequency: 'Minute', interval: 5, timeZone: 'UTC' } } },
      actions: {}
    }
  },
  actions,
  probes: {
    graphNextLinkAbsolute: 'PASS',
    immutableIdHeader: 'PASS',
    binaryReadback: 'PASS',
    exactByteCompare: 'PASS',
    metadata404Sentinel: 'PASS',
    metadata404RunId: notFoundRunId,
    fileAttachmentContentBytes: 'NO_SAMPLE',
    itemAttachmentMime: 'UNRESOLVED',
    referenceAttachment: 'UNRESOLVED'
  },
  bootstrap: {
    cleanStoreVerified: true,
    evidenceKind: 'observed-ui',
    evidencePath: '../../poc-observations/evidence-bootstrap-ui-20261127.json',
    evidenceSha256: bootstrapSha,
    verifiedAtUtc: bootstrapEvidence.observedAtUtc,
    scope: bootstrapEvidence.scope,
    itemCounts: Object.fromEntries(bootstrapEvidence.folders.map(folder => [folder.path, folder.itemCount])),
    writesPerformed: bootstrapEvidence.writesPerformed
  },
  selectors,
  missingEvidence: [
    'No target-mailbox fileAttachment sample was available. Graph contentBytes remains documented and protected by a canonical base64 round-trip; validate a real file attachment before declaring history complete.',
    'ItemAttachment MIME codec remains unresolved. Item attachments stay fail-closed and block history completion until proven and redeployed.',
    'ReferenceAttachment is unresolved and must be classified as unresolved; it is not copied.',
    'OneDrive UpdateFile uses the official connector operation contract and the observed v2 connection host; it still requires native import validation and a runtime canary before operational completion.',
    'The observed 75-byte fixture proves a basic Create/GetContent round-trip only; it does not prove arbitrary file sizes, all attachment types, or native import/deployment.'
  ]
};

await mkdir(dirname(manifestPath), { recursive: true });
await atomicWrite(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(JSON.stringify({ manifestPath, exportShaV1, exportShaV2, bootstrapSha, status: manifest.status, actionTemplatesPresent: Object.entries(actions).filter(([, binding]) => Boolean(binding.template)).map(([role]) => role), actionTemplatesMissing: Object.entries(actions).filter(([, binding]) => !binding.template).map(([role]) => role) }, null, 2));
