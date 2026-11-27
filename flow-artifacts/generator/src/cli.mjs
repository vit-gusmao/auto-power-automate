#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { buildCandidate, generateFromFile, validateManifest, validateWdl } from './generator.mjs';

function usage() {
  process.stdout.write('Usage:\n  node src/cli.mjs validate <manifest.json>\n  node src/cli.mjs generate <manifest.json> <new-output-directory>\n');
}

const [command, manifestPath, outputDirectory] = process.argv.slice(2);
try {
  if (command === 'validate' && manifestPath) {
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    validateManifest(manifest);
    const result = buildCandidate(manifest);
    for (const [name, flow] of Object.entries(result.flows)) {
      const errors = validateWdl(flow.definition);
      if (errors.length) throw new Error(`${name}: ${errors.join('; ')}`);
    }
    process.stdout.write(JSON.stringify({ status: 'VALIDATED_SCAFFOLD_ONLY', deployed: false, completeness: result.completeness }, null, 2) + '\n');
    process.exitCode = 0;
  } else if (command === 'generate' && manifestPath && outputDirectory) {
    const result = await generateFromFile(manifestPath, outputDirectory);
    process.stdout.write(JSON.stringify({ status: result.status, completeness: result.completeness, deployed: false, outputDirectory }, null, 2) + '\n');
    process.exitCode = 0;
  } else {
    usage();
    process.exitCode = 2;
  }
} catch (error) {
  process.stderr.write(`Generator blocked: ${error instanceof Error ? error.message : 'unknown error'}\n`);
  process.exitCode = 1;
}
