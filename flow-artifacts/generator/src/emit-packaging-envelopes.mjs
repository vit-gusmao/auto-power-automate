import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { buildCandidate, validateManifest, validateWdl } from './generator.mjs';

function sortJsonValue(value) {
  if (Array.isArray(value)) return value.map(sortJsonValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, sortJsonValue(value[key])]));
  }
  if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('Definition contains a non-finite number.');
  return value;
}

function canonicalJsonUtf8(value) {
  return Buffer.from(JSON.stringify(sortJsonValue(value)), 'utf8');
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

async function atomicWrite(path, text) {
  const temporaryPath = `${path}.${process.pid}.${randomUUID()}.tmp`;
  await writeFile(temporaryPath, text, { flag: 'wx' });
  try { await rename(temporaryPath, path); }
  catch (error) { await unlink(temporaryPath).catch(() => {}); throw error; }
}

const root = resolve(import.meta.dirname, '..');
const manifestPath = resolve(root, 'manifests', 'tenant-bindings.json');
const outputDirectory = resolve(root, 'approved-envelopes-20261127-0920');
const donorPath = resolve(root, '..', 'native-export', 'OUTLOOK_01_HISTORICO_ANEXOS_ONEDRIVE-package_20261127060133.zip');
const manifestBytes = await readFile(manifestPath);
const manifest = JSON.parse(manifestBytes.toString('utf8'));
validateManifest(manifest);
const candidate = buildCandidate(manifest);
if (candidate.deployed !== false || candidate.status !== 'NOT_DEPLOYED') throw new Error('The generator output must remain undeployed.');
const donorSha = sha256(await readFile(donorPath));
if (donorSha.toLowerCase() !== manifest.evidence.exportSha256.toLowerCase()) throw new Error('Packaging donor hash does not match the verified native v1 export.');
const bindingEvidenceSha = sha256(manifestBytes);
const flowNames = {
  history: 'OUTLOOK_01_HISTORICO_ANEXOS_ONEDRIVE',
  continuous: 'OUTLOOK_02_CONTINUO_ANEXOS_ONEDRIVE'
};

await mkdir(outputDirectory, { recursive: false });
const results = {};
for (const [flowKey, flow] of Object.entries(candidate.flows)) {
  const errors = validateWdl(flow.definition);
  if (errors.length) throw new Error(`${flowKey} WDL validation failed: ${errors.join('; ')}`);
  const envelope = {
    status: 'APPROVED_FOR_NATIVE_PACKAGING',
    complete: true,
    deployed: false,
    flowKey,
    displayName: flowNames[flowKey],
    definition: flow.definition,
    definitionSha256: sha256(canonicalJsonUtf8(flow.definition)),
    packagingDonorSha256: donorSha,
    bindingEvidenceSha256: bindingEvidenceSha
  };
  await atomicWrite(resolve(outputDirectory, `${flowKey}.approved.json`), `${JSON.stringify(envelope, null, 2)}\n`);
  results[flowKey] = {
    path: `${flowKey}.approved.json`,
    definitionSha256: envelope.definitionSha256,
    bindingEvidenceSha256: bindingEvidenceSha,
    metrics: flow.metrics
  };
}
console.log(JSON.stringify({ outputDirectory, status: 'APPROVED_FOR_NATIVE_PACKAGING', deployed: false, donorSha, results }, null, 2));
