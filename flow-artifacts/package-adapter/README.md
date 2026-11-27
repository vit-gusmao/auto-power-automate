# Power Automate native package adapter

> **SUPERADO em 27/11/2026:** este documento descreve o desenho de 487 ações, abandonado. Estado atual: ver ../../docs/11-STATUS-DA-EXECUCAO.md e ../simple/README.md.

This adapter transforms the inspected five-entry Power Automate export into an importable ZIP containing an **approved, complete, hydrated** history or continuous WDL definition. It only rewrites fields observed in the actual donor package. It never calls Power Automate, imports a package, creates a cloud flow, or marks output as deployed.

## Inspected donor

The pinned source is:

`../native-export/OUTLOOK_01_HISTORICO_ANEXOS_ONEDRIVE-package_20261127060133.zip`

SHA-256: `c6aef3b045a5c630efd9bd3d085a9b18ce55cf23ece421dd4876fbe7ce748f1c`.

The archive contains exactly these five entries:

1. `Microsoft.Flow/flows/00000000-0000-0000-0000-000000000000/apisMap.json`
2. `Microsoft.Flow/flows/00000000-0000-0000-0000-000000000000/connectionsMap.json`
3. `Microsoft.Flow/flows/00000000-0000-0000-0000-000000000000/definition.json`
4. `Microsoft.Flow/flows/manifest.json`
5. `manifest.json`

The flow definition envelope stores WDL at `properties.definition` and its display name at `properties.displayName`. The outer package manifest stores package and resource display names at `details.displayName` and `resources[00000000-0000-0000-0000-000000000000].details.displayName`. The adapter preserves the asset path, original resource ID/name, maps, connection references, aliases and all other observed fields. It verifies archive entry paths and CRCs without extracting entries to disk.

## F1 input contract

The F1 writer should emit one UTF-8 JSON object per flow with this envelope:

```json
{
  "status": "APPROVED_FOR_NATIVE_PACKAGING",
  "complete": true,
  "deployed": false,
  "flowKey": "history",
  "displayName": "OUTLOOK_01_HISTORICO_ANEXOS_ONEDRIVE",
  "definition": { "triggers": {}, "actions": {} },
  "definitionSha256": "<64 lowercase hex characters>",
  "bindingEvidenceSha256": "<optional 64 lowercase hex characters>"
}
```

The example WDL is illustrative only and is not a valid package input. `flowKey` is exactly `history` or `continuous`; the exact display name must match that flow. A package donor hash is calculated by the adapter from the actual CLI `--donor` ZIP and recorded in the proof sidecar. `bindingEvidenceSha256` is optional, but if present must be a 64-character SHA-256.

`definition.parameters` must declare exactly the keys present in the observed native wrapper's `properties.definition.parameters`: `$authentication` (`SecureObject`, empty object `defaultValue`) and `$connections` (`Object`, empty object `defaultValue`). Do not add secret values. Before writing any package, the adapter compares these parameter key sets against the wrapper copied from the pinned donor and rejects missing or extra names; it also rejects any `parameters('name')` expression whose name is undeclared.

`definitionSha256` hashes canonical sorted-key JSON: recursively sort object keys, preserve array order, serialize compact JSON with no whitespace, emit Unicode as UTF-8 (not `\u` escapes), reject non-finite numbers, then SHA-256 the resulting bytes. The exported helper is `canonical_definition_sha256()` in `package_adapter.adapter`; the F1 Node producer must use the same serialization contract.

The adapter fails closed unless the input status is `APPROVED_FOR_NATIVE_PACKAGING`, `complete` is exactly `true`, and `deployed` is exactly `false`. It checks the definition digest, required single trigger type, nonempty actions, both observed Outlook and OneDrive API IDs and connection aliases, WDL references, unique action names, same-container acyclic `runAfter`, and top-level variable initialization. Power Automate requires one variable per `InitializeVariable` action, so the adapter accepts one or more uniquely named top-level initializers only when their `runAfter` dependencies form a serial `Succeeded` chain; initializers inside containers and batched variable arrays are rejected. It also rejects unresolved scaffold markers and enforces the Power Automate limits of 500 actions and container depth 8. Unsupported providers, missing connector actions, loop-nested `Terminate`, malformed triggers, and connection aliases outside the two inspected references are rejected. If `metadata.operationMetadataId` is present on an action, the output receives a fresh unique UUID and the proof records each replaced pointer.

## Build commands

Run from this directory with Python 3.10 or newer. No extra package is installed:

```powershell
python -m unittest discover -s tests -v
python -m package_adapter.cli --help
python -m package_adapter.cli --mode update-history --approved <approved-history.json>
python -m package_adapter.cli --mode create-continuous --approved <approved-continuous.json>
```

The output ZIP and `.proof.json` sidecar are created exclusively under `outputs/` (or a supplied subdirectory under `outputs/`). Existing output names are never overwritten. The CLI uses the pinned donor by default; `--donor` is available for an explicit source path but it still must match the observed donor SHA-256.

## Import mode and proof boundary

`update-history` produces the history display name and requires the operator to select **Update existing history flow** in the Power Automate import UI. `create-continuous` produces the continuous display name and requires the operator to select **Create as new** and verify the selected target before confirming; never accept an Update selection for the existing history flow. The adapter preserves the donor's observed `suggestedCreationType` field and does not pretend a ZIP can enforce a later UI choice. The sidecar records `requiredUiImportMode`, source/output hashes, changed and preserved entry counts, entry names, replacement JSON pointers, WDL action count, binding evidence hash, and regenerated metadata IDs.

`PACKAGE_BUILT_NOT_DEPLOYED` means only that the ZIP was generated and structurally re-read with valid CRCs. It is not evidence that Power Automate accepted/imported it, that connector sign-in succeeded, that either flow was saved, or that runtime behavior passed. Those facts require separate UI/runtime evidence and must be recorded outside this adapter.
