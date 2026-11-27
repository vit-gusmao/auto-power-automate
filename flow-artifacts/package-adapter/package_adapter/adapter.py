"""Fail-closed transformation of the observed Power Automate package envelope."""

from __future__ import annotations

import copy
import hashlib
import json
import math
import os
import re
import stat
import uuid
import zipfile
from pathlib import Path, PurePosixPath
from typing import Any, Iterable


PACKAGE_ROOT = Path(__file__).resolve().parents[1]
DONOR_PATH = PACKAGE_ROOT.parent / "native-export" / "OUTLOOK_01_HISTORICO_ANEXOS_ONEDRIVE-package_20261127060133.zip"
DONOR_SHA256 = "c6aef3b045a5c630efd9bd3d085a9b18ce55cf23ece421dd4876fbe7ce748f1c"
ASSET_ID = "00000000-0000-0000-0000-000000000000"
FLOW_FOLDER = f"Microsoft.Flow/flows/{ASSET_ID}"
DEFINITION_ENTRY = f"{FLOW_FOLDER}/definition.json"
MANIFEST_ENTRY = "manifest.json"
FLOW_NAMES = {
    "history": "OUTLOOK_01_HISTORICO_ANEXOS_ONEDRIVE",
    "continuous": "OUTLOOK_02_CONTINUO_ANEXOS_ONEDRIVE",
}
FLOW_MODES = {
    "update-history": ("history", "Update existing history flow"),
    "create-continuous": ("continuous", "Create as new; never update the history flow"),
}
EXPECTED_ENTRIES = (
    f"{FLOW_FOLDER}/apisMap.json",
    f"{FLOW_FOLDER}/connectionsMap.json",
    DEFINITION_ENTRY,
    "Microsoft.Flow/flows/manifest.json",
    MANIFEST_ENTRY,
)
API_ALIASES = {
    "/providers/Microsoft.PowerApps/apis/shared_office365": "shared_office365",
    "/providers/Microsoft.PowerApps/apis/shared_onedriveforbusiness": "shared_onedriveforbusiness",
}
CONTAINER_TYPES = {"Scope", "If", "Switch", "Foreach", "Until"}
LOOP_TYPES = {"Foreach", "Until"}
RUN_AFTER_STATUSES = {"Succeeded", "Failed", "TimedOut", "Skipped"}
ACTION_REF_RE = re.compile(r"(?:body|outputs|actions)\(\s*'([^']+)'\s*\)", re.IGNORECASE)
ITEMS_REF_RE = re.compile(r"items\(\s*'([^']+)'\s*\)", re.IGNORECASE)
VARIABLE_REF_RE = re.compile(r"variables\(\s*'([^']+)'\s*\)", re.IGNORECASE)
PARAMETER_REF_RE = re.compile(r"parameters\(\s*'([^']+)'\s*\)", re.IGNORECASE)
SCAFFOLD_MARKERS = ("SCAFFOLD_ONLY", "CANDIDATE_ONLY", "UNBOUND_", "TOKEN_", "__BINDING_", "TODO_BINDING")
MAX_ZIP_UNCOMPRESSED = 64 * 1024 * 1024


def _sorted_json_value(value: Any) -> Any:
    if isinstance(value, dict):
        return {key: _sorted_json_value(value[key]) for key in sorted(value)}
    if isinstance(value, list):
        return [_sorted_json_value(item) for item in value]
    if isinstance(value, float) and not math.isfinite(value):
        raise ValueError("definition contains a non-finite number")
    return value


def canonical_definition_json(definition: dict[str, Any]) -> bytes:
    """Sorted-key, compact, UTF-8 JSON hash input shared with the F1 Node producer."""
    try:
        text = json.dumps(
            _sorted_json_value(definition),
            ensure_ascii=False,
            separators=(",", ":"),
            allow_nan=False,
        )
    except (TypeError, ValueError) as exc:
        raise ValueError(f"definition cannot be canonicalized: {exc}") from None
    return text.encode("utf-8")


def canonical_definition_sha256(definition: dict[str, Any]) -> str:
    return hashlib.sha256(canonical_definition_json(definition)).hexdigest()


def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _is_symlink(info: zipfile.ZipInfo) -> bool:
    mode = (info.external_attr >> 16) & 0xFFFF
    return stat.S_ISLNK(mode)


def validate_archive_names(entries: Iterable[str | zipfile.ZipInfo]) -> None:
    seen: set[str] = set()
    for item in entries:
        info = item if isinstance(item, zipfile.ZipInfo) else None
        name = info.filename if info else str(item)
        if not name or "\x00" in name or "\\" in name:
            raise ValueError("unsafe ZIP path")
        if info and _is_symlink(info):
            raise ValueError("ZIP symlink entries are not accepted")
        if name.startswith("/") or any(part in ("", ".", "..") for part in name.split("/")):
            raise ValueError("unsafe ZIP path")
        path = PurePosixPath(name)
        if path.is_absolute() or any(part in ("", ".", "..") for part in path.parts):
            raise ValueError("unsafe ZIP path")
        if path.parts and (":" in path.parts[0] or path.parts[0].startswith("~")):
            raise ValueError("unsafe ZIP path")
        folded = name.casefold()
        if folded in seen:
            raise ValueError("duplicate ZIP entry path")
        seen.add(folded)


def _load_json(data: bytes, label: str) -> dict[str, Any]:
    try:
        value = json.loads(data.decode("utf-8-sig"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise ValueError(f"{label} must be valid UTF-8 JSON") from None
    if not isinstance(value, dict):
        raise ValueError(f"{label} must be a JSON object")
    return value


def _get_pointer(root: Any, pointer: str) -> Any:
    current = root
    for raw in pointer.lstrip("/").split("/"):
        token = raw.replace("~1", "/").replace("~0", "~")
        if not isinstance(current, dict) or token not in current:
            raise ValueError(f"observed package pointer missing: {pointer}")
        current = current[token]
    return current


def _set_pointer(root: Any, pointer: str, value: Any) -> None:
    parts = pointer.lstrip("/").split("/")
    parent = _get_pointer(root, "/" + "/".join(parts[:-1])) if len(parts) > 1 else root
    token = parts[-1].replace("~1", "/").replace("~0", "~")
    if not isinstance(parent, dict) or token not in parent:
        raise ValueError(f"observed package pointer missing: {pointer}")
    parent[token] = value


def _iter_strings(value: Any):
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for child in value.values():
            yield from _iter_strings(child)
    elif isinstance(value, list):
        for child in value:
            yield from _iter_strings(child)


def _check_no_scaffold_markers(definition: dict[str, Any]) -> None:
    strings = list(_iter_strings(definition))
    for marker in SCAFFOLD_MARKERS:
        if any(marker.casefold() in value.casefold() for value in strings):
            raise ValueError("definition contains an unresolved scaffold/binding marker")


def _validate_triggers(definition: dict[str, Any], flow_key: str) -> None:
    triggers = definition.get("triggers")
    if not isinstance(triggers, dict) or len(triggers) != 1:
        raise ValueError("definition must contain exactly one observed trigger")
    trigger = next(iter(triggers.values()))
    if not isinstance(trigger, dict):
        raise ValueError("trigger must be an object")
    if flow_key == "history":
        if trigger.get("type") != "Request" or trigger.get("kind") != "Button":
            raise ValueError("history flow requires the observed manual Request/Button trigger")
    else:
        recurrence = trigger.get("recurrence")
        if trigger.get("type") != "Recurrence" or not isinstance(recurrence, dict):
            raise ValueError("continuous flow requires the observed built-in Recurrence trigger")
        if recurrence.get("frequency") != "Minute" or recurrence.get("interval") != 5:
            raise ValueError("continuous flow requires the observed five-minute Recurrence")


def _validate_parameter_contract(definition: dict[str, Any], donor_definition: dict[str, Any]) -> None:
    """Require WDL parameters to match the native package wrapper declarations."""
    wrapper_parameters = donor_definition.get("parameters")
    if not isinstance(wrapper_parameters, dict):
        raise ValueError("native package wrapper is missing its observed WDL parameter declarations")
    definition_parameters = definition.get("parameters")
    if not isinstance(definition_parameters, dict):
        raise ValueError("definition parameters must exactly match native wrapper declarations")
    expected = set(wrapper_parameters)
    actual = set(definition_parameters)
    if actual != expected:
        raise ValueError("definition parameters must exactly match native wrapper declarations")
    for text in _iter_strings(definition):
        for reference in PARAMETER_REF_RE.findall(text):
            if reference not in definition_parameters:
                raise ValueError(f"expression references undeclared parameter: {reference}")


def _walk_actions(actions: dict[str, Any], path: tuple[str, ...] = (), depth: int = 0, loop_depth: int = 0):
    for name, action in actions.items():
        action_path = path + (name,)
        yield name, action, action_path, depth, loop_depth
        kind = action.get("type") if isinstance(action, dict) else None
        child_depth = depth + (1 if kind in CONTAINER_TYPES else 0)
        child_loop_depth = loop_depth + (1 if kind in LOOP_TYPES else 0)
        child_sets: list[dict[str, Any]] = []
        if isinstance(action, dict):
            for key in ("actions", "else", "default"):
                branch = action.get(key)
                if key == "actions" and isinstance(branch, dict):
                    child_sets.append(branch)
                elif key in ("else", "default") and isinstance(branch, dict) and isinstance(branch.get("actions"), dict):
                    child_sets.append(branch["actions"])
            cases = action.get("cases")
            if cases is not None and not isinstance(cases, dict):
                raise ValueError(f"malformed Switch cases at {'/'.join(action_path)}")
            for branch in (cases or {}).values():
                if not isinstance(branch, dict) or not isinstance(branch.get("actions", {}), dict):
                    raise ValueError(f"malformed Switch branch at {'/'.join(action_path)}")
                if branch.get("actions"):
                    child_sets.append(branch["actions"])
        for child_set in child_sets:
            yield from _walk_actions(child_set, action_path, child_depth, child_loop_depth)


def _validate_run_after_scopes(actions: dict[str, Any], path: tuple[str, ...] = ()) -> None:
    names = set(actions)
    graph: dict[str, set[str]] = {}
    for name, action in actions.items():
        if not isinstance(action, dict):
            continue
        run_after = action.get("runAfter", {})
        if not isinstance(run_after, dict):
            raise ValueError(f"runAfter must be an object in {'/'.join(path + (name,))}")
        refs: set[str] = set()
        for ref, statuses in run_after.items():
            if ref not in names:
                raise ValueError(f"runAfter reference is not a sibling in the same container: {'/'.join(path + (name,))} -> {ref}")
            if ref == name:
                raise ValueError(f"runAfter cycle contains self-reference at {'/'.join(path + (name,))}")
            if not isinstance(statuses, list) or not statuses or any(status not in RUN_AFTER_STATUSES for status in statuses):
                raise ValueError(f"invalid runAfter status in {'/'.join(path + (name,))}")
            refs.add(ref)
        graph[name] = refs

    visiting: set[str] = set()
    visited: set[str] = set()

    def visit(name: str) -> None:
        if name in visiting:
            raise ValueError(f"runAfter dependency cycle in container {'/'.join(path) or 'root'}")
        if name in visited:
            return
        visiting.add(name)
        for dependency in graph.get(name, set()):
            visit(dependency)
        visiting.remove(name)
        visited.add(name)

    for name in graph:
        visit(name)

    for name, action in actions.items():
        if not isinstance(action, dict):
            continue
        action_path = path + (name,)
        if isinstance(action.get("actions"), dict):
            _validate_run_after_scopes(action["actions"], action_path)
        for branch_key in ("else", "default"):
            branch = action.get(branch_key)
            if isinstance(branch, dict) and isinstance(branch.get("actions"), dict):
                _validate_run_after_scopes(branch["actions"], action_path + (branch_key,))
        for case_name, branch in (action.get("cases") or {}).items():
            if isinstance(branch, dict) and isinstance(branch.get("actions"), dict):
                _validate_run_after_scopes(branch["actions"], action_path + ("cases", case_name))


def _validate_action_graph(definition: dict[str, Any]) -> int:
    actions = definition.get("actions")
    if not isinstance(actions, dict) or not actions:
        raise ValueError("definition must contain a nonempty actions object")

    all_rows = list(_walk_actions(actions))
    if len(all_rows) > 500:
        raise ValueError(f"definition exceeds Power Automate 500 actions: {len(all_rows)}")

    name_to_type: dict[str, str] = {}
    action_name_paths: dict[str, tuple[str, ...]] = {}
    max_depth = 0
    provider_seen: set[str] = set()
    alias_seen: set[str] = set()
    variable_names: set[str] = set()

    for name, action, path, depth, loop_depth in all_rows:
        if not isinstance(action, dict) or not isinstance(action.get("type"), str):
            raise ValueError(f"invalid action object at {'/'.join(path)}")
        if name in name_to_type:
            raise ValueError(f"duplicate action name across nested scopes: {name}")
        kind = action["type"]
        name_to_type[name] = kind
        action_name_paths[name] = path
        max_depth = max(max_depth, depth + (1 if kind in CONTAINER_TYPES else 0))
        if kind == "Terminate" and loop_depth > 0:
            raise ValueError(f"Terminate cannot appear inside Foreach/Until: {'/'.join(path)}")
        if kind == "InitializeVariable":
            if len(path) != 1:
                raise ValueError(f"InitializeVariable must be top-level: {'/'.join(path)}")
            variables = action.get("inputs", {}).get("variables", []) if isinstance(action.get("inputs"), dict) else []
            if not isinstance(variables, list) or len(variables) != 1:
                raise ValueError(f"InitializeVariable must declare exactly one variable at {'/'.join(path)}")
            variable = variables[0]
            if not isinstance(variable, dict) or not isinstance(variable.get("name"), str) or not variable["name"].strip():
                raise ValueError(f"InitializeVariable declaration is missing a valid variable name at {'/'.join(path)}")
            if variable["name"] in variable_names:
                raise ValueError(f"duplicate initialized variable: {variable['name']}")
            variable_names.add(variable["name"])

        inputs = action.get("inputs") if isinstance(action.get("inputs"), dict) else {}
        host = inputs.get("host") if isinstance(inputs.get("host"), dict) else {}
        api_id = host.get("apiId")
        ref_name = host.get("connectionName")
        if not isinstance(ref_name, str):
            connection = host.get("connection")
            ref_name = connection.get("referenceName") if isinstance(connection, dict) else None
        connector_action = "ApiConnection" in kind or isinstance(api_id, str)
        if connector_action:
            if not isinstance(api_id, str):
                # The current generator template uses referenceName in host.connection.
                api_id = next((api for api, alias in API_ALIASES.items() if alias == ref_name), None)
            expected_alias = API_ALIASES.get(api_id)
            if expected_alias is None:
                raise ValueError(f"unapproved API/provider in action {name}: {api_id}")
            if ref_name != expected_alias:
                raise ValueError(f"unverified connection reference in action {name}")
            if not isinstance(host.get("operationId"), str) or not host["operationId"]:
                raise ValueError(f"connector action is missing observed operationId: {name}")
            provider_seen.add(api_id)
            alias_seen.add(ref_name)

    if max_depth > 8:
        raise ValueError(f"definition container nesting exceeds Power Automate limit: {max_depth}")
    if set(API_ALIASES) - provider_seen or set(API_ALIASES.values()) - alias_seen:
        if "/providers/Microsoft.PowerApps/apis/shared_office365" not in provider_seen:
            missing = "Outlook"
        elif "/providers/Microsoft.PowerApps/apis/shared_onedriveforbusiness" not in provider_seen:
            missing = "OneDrive"
        raise ValueError(f"definition is missing a required connector action: {missing}")

    _validate_run_after_scopes(actions)

    initialized = [row for row in all_rows if row[1].get("type") == "InitializeVariable" and row[2] == (row[0],)]
    if not initialized:
        raise ValueError("definition must have at least one top-level InitializeVariable action")
    for index, (name, action, _path, _depth, _loop_depth) in enumerate(initialized):
        expected_run_after = {} if index == 0 else {initialized[index - 1][0]: ["Succeeded"]}
        if action.get("runAfter", {}) != expected_run_after:
            raise ValueError(f"top-level InitializeVariable actions must form a serial Succeeded runAfter chain at {name}")

    all_strings = list(_iter_strings(definition))
    for text in all_strings:
        for ref in ACTION_REF_RE.findall(text):
            if ref not in name_to_type:
                raise ValueError(f"expression references missing action: {ref}")
        for ref in ITEMS_REF_RE.findall(text):
            if name_to_type.get(ref) != "Foreach":
                raise ValueError(f"items() references missing/non-Foreach action: {ref}")
        for ref in VARIABLE_REF_RE.findall(text):
            if ref not in variable_names:
                raise ValueError(f"expression references uninitialized variable: {ref}")
    return len(all_rows)


def validate_approved_input(envelope: dict[str, Any], mode: str, actual_donor_hash: str) -> dict[str, Any]:
    if mode not in FLOW_MODES:
        raise ValueError("mode must be update-history or create-continuous")
    if not isinstance(envelope, dict):
        raise ValueError("approved input must be a JSON object")
    flow_key, _ = FLOW_MODES[mode]
    if envelope.get("status") != "APPROVED_FOR_NATIVE_PACKAGING":
        raise ValueError("status must be APPROVED_FOR_NATIVE_PACKAGING; scaffold/candidate outputs are not packageable")
    if envelope.get("complete") is not True:
        raise ValueError("complete must be true")
    if envelope.get("deployed") is not False:
        raise ValueError("deployed must be false; packaging is not cloud deployment")
    if envelope.get("flowKey") != flow_key:
        raise ValueError(f"flowKey must be {flow_key} for mode {mode}")
    if envelope.get("displayName") != FLOW_NAMES[flow_key]:
        raise ValueError(f"displayName must exactly equal {FLOW_NAMES[flow_key]}")
    if actual_donor_hash.lower() != DONOR_SHA256:
        raise ValueError("donor SHA-256 does not match the observed native package")
    if "packagingDonorSha256" in envelope:
        envelope_donor_hash = envelope["packagingDonorSha256"]
        if not isinstance(envelope_donor_hash, str) or not re.fullmatch(r"[0-9a-fA-F]{64}", envelope_donor_hash):
            raise ValueError("packagingDonorSha256 must be a 64-character SHA-256 when provided")
        if envelope_donor_hash.lower() != actual_donor_hash.lower():
            raise ValueError("packagingDonorSha256 does not match the original package")

    definition = envelope.get("definition")
    if not isinstance(definition, dict):
        raise ValueError("definition must be a complete WDL object")
    digest = envelope.get("definitionSha256")
    if not isinstance(digest, str) or not re.fullmatch(r"[0-9a-fA-F]{64}", digest):
        raise ValueError("definitionSha256 must be a 64-character SHA-256")
    if digest.lower() != canonical_definition_sha256(definition):
        raise ValueError("definitionSha256 does not match canonical sorted-key JSON UTF-8")
    binding_digest = envelope.get("bindingEvidenceSha256")
    if binding_digest is not None and (not isinstance(binding_digest, str) or not re.fullmatch(r"[0-9a-fA-F]{64}", binding_digest)):
        raise ValueError("bindingEvidenceSha256 must be a 64-character SHA-256 when provided")

    _check_no_scaffold_markers(definition)
    _validate_triggers(definition, flow_key)
    action_count = _validate_action_graph(definition)
    return {
        "flowKey": flow_key,
        "displayName": FLOW_NAMES[flow_key],
        "definition": definition,
        "definitionSha256": digest.lower(),
        "bindingEvidenceSha256": binding_digest.lower() if binding_digest else None,
        "actionCount": action_count,
    }


def _validate_and_load_donor(donor_path: Path) -> tuple[bytes, list[zipfile.ZipInfo], dict[str, bytes], dict[str, Any], dict[str, Any]]:
    raw = donor_path.read_bytes()
    source_hash = _sha256(raw)
    if source_hash != DONOR_SHA256:
        raise ValueError("donor SHA-256 does not match the approved original package")
    try:
        with zipfile.ZipFile(donor_path, "r") as source:
            entries = source.infolist()
            validate_archive_names(entries)
            if tuple(info.filename for info in entries) != EXPECTED_ENTRIES:
                raise ValueError("donor ZIP entry structure differs from the observed five-entry package")
            if sum(info.file_size for info in entries) > MAX_ZIP_UNCOMPRESSED:
                raise ValueError("donor ZIP exceeds bounded uncompressed size")
            bad = source.testzip()
            if bad is not None:
                raise ValueError(f"donor ZIP CRC validation failed for {bad}")
            data = {info.filename: source.read(info.filename) for info in entries}
            comment = source.comment
    except zipfile.BadZipFile:
        raise ValueError("donor is not a valid ZIP archive") from None
    package_manifest = _load_json(data[MANIFEST_ENTRY], "package manifest")
    flow_envelope = _load_json(data[DEFINITION_ENTRY], "flow definition envelope")
    _load_json(data[f"{FLOW_FOLDER}/apisMap.json"], "apisMap")
    _load_json(data[f"{FLOW_FOLDER}/connectionsMap.json"], "connectionsMap")
    _load_json(data["Microsoft.Flow/flows/manifest.json"], "flow assets manifest")
    resources = package_manifest.get("resources")
    resource = resources.get(ASSET_ID) if isinstance(resources, dict) else None
    details = resource.get("details") if isinstance(resource, dict) else None
    if not isinstance(resource, dict) or resource.get("type") != "Microsoft.Flow/flows" or not isinstance(details, dict) or details.get("displayName") != FLOW_NAMES["history"]:
        raise ValueError("native package flow resource does not match the observed history donor")
    props = flow_envelope.get("properties")
    if not isinstance(props, dict) or props.get("displayName") != FLOW_NAMES["history"] or not isinstance(props.get("definition"), dict):
        raise ValueError("native definition envelope does not contain the observed history flow pointers")
    if flow_envelope.get("id") != f"/providers/Microsoft.Flow/flows/00000000-0000-0000-0000-000000000000":
        raise ValueError("native flow resource ID differs from the inspected donor")
    return comment, entries, data, package_manifest, flow_envelope


def _json_bytes(value: dict[str, Any]) -> bytes:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")


def _walk_mutable_actions(actions: dict[str, Any], pointer: str = "/actions"):
    for name, action in actions.items():
        escaped = name.replace("~", "~0").replace("/", "~1")
        action_pointer = f"{pointer}/{escaped}"
        if not isinstance(action, dict):
            continue
        yield action, action_pointer
        if isinstance(action.get("actions"), dict):
            yield from _walk_mutable_actions(action["actions"], action_pointer + "/actions")
        for branch_key in ("else", "default"):
            branch = action.get(branch_key)
            if isinstance(branch, dict) and isinstance(branch.get("actions"), dict):
                yield from _walk_mutable_actions(branch["actions"], action_pointer + f"/{branch_key}/actions")
        for case_name, branch in (action.get("cases") or {}).items():
            if isinstance(branch, dict) and isinstance(branch.get("actions"), dict):
                case = case_name.replace("~", "~0").replace("/", "~1")
                yield from _walk_mutable_actions(branch["actions"], action_pointer + f"/cases/{case}/actions")


def _regenerate_operation_metadata_ids(definition: dict[str, Any]) -> list[dict[str, str]]:
    changes: list[dict[str, str]] = []
    seen: set[str] = set()
    for action, action_pointer in _walk_mutable_actions(definition["actions"]):
        metadata = action.get("metadata")
        if isinstance(metadata, dict) and "operationMetadataId" in metadata:
            new_id = str(uuid.uuid4())
            while new_id in seen:
                new_id = str(uuid.uuid4())
            seen.add(new_id)
            old_id = metadata["operationMetadataId"]
            metadata["operationMetadataId"] = new_id
            changes.append({
                "pointer": f"{DEFINITION_ENTRY}#/properties/definition{action_pointer}/metadata/operationMetadataId",
                "newValue": new_id,
            })
    return changes


def _exclusive_write(path: Path, data: bytes) -> None:
    created = False
    try:
        with path.open("xb") as stream:
            created = True
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
    except FileExistsError:
        raise FileExistsError(f"output already exists: {path}") from None
    except Exception:
        if created and path.exists():
            path.unlink()
        raise


def build_package(donor_path: str | Path, envelope: dict[str, Any], mode: str, output_path: str | Path) -> dict[str, Any]:
    donor = Path(donor_path).resolve()
    output = Path(output_path).resolve()
    if not donor.is_file():
        raise FileNotFoundError("donor package does not exist")
    source_bytes = donor.read_bytes()
    source_hash = _sha256(source_bytes)
    archive_comment, infos, original_entries, package_manifest, flow_envelope = _validate_and_load_donor(donor)
    approved = validate_approved_input(envelope, mode, source_hash)
    donor_definition = flow_envelope["properties"]["definition"]
    _validate_parameter_contract(approved["definition"], donor_definition)
    flow_key, import_mode = FLOW_MODES[mode]
    definition_copy = copy.deepcopy(approved["definition"])
    operation_ids = _regenerate_operation_metadata_ids(definition_copy)
    packaged_definition_hash = canonical_definition_sha256(definition_copy)
    output_envelope = copy.deepcopy(flow_envelope)
    output_envelope["properties"]["definition"] = definition_copy
    output_envelope["properties"]["displayName"] = approved["displayName"]

    output_manifest = copy.deepcopy(package_manifest)
    resources = output_manifest["resources"]
    resource = resources[ASSET_ID]
    resource["details"]["displayName"] = approved["displayName"]
    output_manifest["details"]["displayName"] = approved["displayName"] + "-package"
    allowed_creation = [part.strip() for part in str(resource.get("creationType", "")).split(",")]
    required_creation = "Update" if flow_key == "history" else "New"
    if required_creation not in allowed_creation:
        raise ValueError(f"observed native manifest does not allow UI import mode {required_creation}")

    changed = dict(original_entries)
    changed[DEFINITION_ENTRY] = _json_bytes(output_envelope)
    changed[MANIFEST_ENTRY] = _json_bytes(output_manifest)
    output.parent.mkdir(parents=True, exist_ok=True)
    proof_path = output.with_suffix(output.suffix + ".proof.json")
    if output.exists() or proof_path.exists():
        raise FileExistsError("output package or proof sidecar already exists")

    proof = {
        "schemaVersion": 1,
        "status": "PACKAGE_BUILT_NOT_DEPLOYED",
        "deployed": False,
        "mode": mode,
        "flowKey": flow_key,
        "displayName": approved["displayName"],
        "requiredUiImportMode": import_mode,
        "sourcePackageSha256": source_hash,
        "outputPackageSha256": None,
        "definitionSha256": approved["definitionSha256"],
        "packagedDefinitionSha256": packaged_definition_hash,
        "packagingDonorSha256": source_hash,
        "bindingEvidenceSha256": approved["bindingEvidenceSha256"],
        "actionCount": approved["actionCount"],
        "zipEntryCount": len(infos),
        "preservedEntryCount": sum(1 for name in original_entries if changed[name] == original_entries[name]),
        "replacedEntryCount": sum(1 for name in original_entries if changed[name] != original_entries[name]),
        "entryNames": [info.filename for info in infos],
        "preservedEntrySha256": {name: _sha256(changed[name]) for name in original_entries if changed[name] == original_entries[name]},
        "replacedPointers": [
            f"{DEFINITION_ENTRY}#/properties/definition",
            f"{DEFINITION_ENTRY}#/properties/displayName",
            "manifest.json#/details/displayName",
            f"{MANIFEST_ENTRY}#/resources/{ASSET_ID}/details/displayName",
            *[item["pointer"] for item in operation_ids],
        ],
        "operationMetadataIdsRegenerated": len(operation_ids),
        "operationMetadataIdChanges": operation_ids,
        "sourcePackageUnchangedAfterBuild": None,
        "outputPackagePath": str(output),
        "proofPath": str(proof_path),
    }

    wrote_output = False
    wrote_proof = False
    try:
        with zipfile.ZipFile(output, mode="x", allowZip64=True) as target:
            wrote_output = True
            target.comment = archive_comment
            for info in infos:
                target.writestr(info, changed[info.filename], compress_type=info.compress_type)
        with zipfile.ZipFile(output, "r") as check:
            if tuple(check.namelist()) != EXPECTED_ENTRIES or check.testzip() is not None:
                raise ValueError("output ZIP failed structure or CRC verification")
            for name in check.namelist():
                check.read(name)
        proof["outputPackageSha256"] = _sha256(output.read_bytes())
        proof["sourcePackageUnchangedAfterBuild"] = _sha256(donor.read_bytes()) == source_hash
        proof["changedEntryNames"] = [name for name in original_entries if changed[name] != original_entries[name]]
        if not proof["sourcePackageUnchangedAfterBuild"]:
            raise ValueError("source package changed while building output")
        proof_data = (json.dumps(proof, ensure_ascii=False, indent=2, allow_nan=False) + "\n").encode("utf-8")
        _exclusive_write(proof_path, proof_data)
        wrote_proof = True
    except Exception:
        if wrote_output and output.exists():
            output.unlink()
        if wrote_proof and proof_path.exists():
            proof_path.unlink()
        raise

    return proof
