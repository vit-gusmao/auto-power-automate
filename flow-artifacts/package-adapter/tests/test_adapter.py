import copy
import hashlib
import json
import tempfile
import unittest
import zipfile
from pathlib import Path

from package_adapter.adapter import (
    DONOR_PATH,
    DONOR_SHA256,
    FLOW_NAMES,
    build_package,
    canonical_definition_sha256,
    validate_archive_names,
    validate_approved_input,
)


def native_definition(flow_key="history"):
    trigger = (
        {"Manual": {"type": "Request", "kind": "Button", "inputs": {"schema": {"type": "object"}}}}
        if flow_key == "history"
        else {"Recurrence": {"type": "Recurrence", "recurrence": {"frequency": "Minute", "interval": 5}}}
    )
    return {
        "parameters": {
            "$authentication": {"defaultValue": {}, "type": "SecureObject"},
            "$connections": {"defaultValue": {}, "type": "Object"},
        },
        "triggers": trigger,
        "actions": {
            "Initialize_History_State": {
                "type": "InitializeVariable",
                "inputs": {"variables": [{"name": "DataCorteUtc", "type": "string", "value": ""}]},
                "runAfter": {},
            },
            "Graph_Read": {
                "type": "OpenApiConnection",
                "inputs": {
                    "host": {
                        "apiId": "/providers/Microsoft.PowerApps/apis/shared_office365",
                        "connectionName": "shared_office365",
                        "operationId": "HttpRequest",
                    },
                    "parameters": {"Method": "GET"},
                },
                "runAfter": {"Initialize_History_State": ["Succeeded"]},
            },
            "Drive_Write": {
                "type": "OpenApiConnection",
                "inputs": {
                    "host": {
                        "apiId": "/providers/Microsoft.PowerApps/apis/shared_onedriveforbusiness",
                        "connectionName": "shared_onedriveforbusiness",
                        "operationId": "CreateFile",
                    },
                    "parameters": {"path": "/email-automacao"},
                },
                "runAfter": {"Graph_Read": ["Succeeded"]},
            },
        },
        "outputs": {},
    }


def approved_input(flow_key="history", **overrides):
    definition = native_definition(flow_key)
    value = {
        "status": "APPROVED_FOR_NATIVE_PACKAGING",
        "complete": True,
        "deployed": False,
        "flowKey": flow_key,
        "displayName": FLOW_NAMES[flow_key],
        "definition": definition,
        "definitionSha256": canonical_definition_sha256(definition),
        "bindingEvidenceSha256": "b" * 64,
    }
    value.update(overrides)
    return value


class AdapterTests(unittest.TestCase):
    def test_package_requires_exact_native_wrapper_parameter_keys_and_declared_refs(self):
        cases = []

        absent = approved_input()
        absent["definition"].pop("parameters")
        absent["definitionSha256"] = canonical_definition_sha256(absent["definition"])
        cases.append((absent, "definition parameters must exactly match native wrapper declarations"))

        missing = approved_input()
        missing["definition"]["parameters"].pop("$connections")
        missing["definitionSha256"] = canonical_definition_sha256(missing["definition"])
        cases.append((missing, "definition parameters must exactly match native wrapper declarations"))

        extra = approved_input()
        extra["definition"]["parameters"]["$unexpected"] = {"type": "Object"}
        extra["definitionSha256"] = canonical_definition_sha256(extra["definition"])
        cases.append((extra, "definition parameters must exactly match native wrapper declarations"))

        undeclared_reference = approved_input()
        undeclared_reference["definition"]["actions"]["Graph_Read"]["inputs"]["parameters"]["invalid"] = "@parameters('$unexpected')"
        undeclared_reference["definitionSha256"] = canonical_definition_sha256(undeclared_reference["definition"])
        cases.append((undeclared_reference, r"expression references undeclared parameter: \$unexpected"))

        with tempfile.TemporaryDirectory() as temp:
            for index, (approved, message) in enumerate(cases):
                with self.subTest(index=index):
                    output = Path(temp) / f"bad-{index}.zip"
                    with self.assertRaisesRegex(ValueError, message):
                        build_package(DONOR_PATH, approved, "update-history", output)
                    self.assertFalse(output.exists())

    def test_accepts_serial_top_level_single_variable_initializers(self):
        approved = approved_input()
        actions = approved["definition"]["actions"]
        actions.pop("Initialize_History_State")
        previous = None
        for index, variable_name in enumerate(
            ("DataCorteUtc", "HistoryStarted", "HistoryComplete", "ExceptionCount")
        ):
            action_name = f"Initialize_{variable_name}"
            actions[action_name] = {
                "type": "InitializeVariable",
                "inputs": {
                    "variables": [
                        {"name": variable_name, "type": "string", "value": ""}
                    ]
                },
                "runAfter": {} if previous is None else {previous: ["Succeeded"]},
            }
            previous = action_name
        actions["Graph_Read"]["runAfter"] = {previous: ["Succeeded"]}
        actions["Graph_Read"]["inputs"]["parameters"]["state"] = "@variables('HistoryStarted')"
        approved["definitionSha256"] = canonical_definition_sha256(approved["definition"])

        validate_approved_input(approved, "update-history", DONOR_SHA256)

    def test_rejects_batched_or_invalid_top_level_variable_initializers(self):
        batched = approved_input()
        batched["definition"]["actions"]["Initialize_History_State"]["inputs"]["variables"].append(
            {"name": "HistoryStarted", "type": "boolean", "value": False}
        )
        batched["definitionSha256"] = canonical_definition_sha256(batched["definition"])
        with self.assertRaisesRegex(ValueError, "exactly one variable"):
            validate_approved_input(batched, "update-history", DONOR_SHA256)

        missing_name = approved_input()
        missing_name["definition"]["actions"]["Initialize_History_State"]["inputs"]["variables"] = [
            {"type": "string", "value": ""}
        ]
        missing_name["definitionSha256"] = canonical_definition_sha256(missing_name["definition"])
        with self.assertRaisesRegex(ValueError, "variable name"):
            validate_approved_input(missing_name, "update-history", DONOR_SHA256)

        duplicate_name = approved_input()
        duplicate_name["definition"]["actions"]["Initialize_History_State_Duplicate"] = {
            "type": "InitializeVariable",
            "inputs": {"variables": [{"name": "DataCorteUtc", "type": "string", "value": ""}]},
            "runAfter": {"Initialize_History_State": ["Succeeded"]},
        }
        duplicate_name["definition"]["actions"]["Graph_Read"]["runAfter"] = {
            "Initialize_History_State_Duplicate": ["Succeeded"]
        }
        duplicate_name["definitionSha256"] = canonical_definition_sha256(duplicate_name["definition"])
        with self.assertRaisesRegex(ValueError, "duplicate initialized variable"):
            validate_approved_input(duplicate_name, "update-history", DONOR_SHA256)

    def test_rejects_nested_variable_initializer(self):
        nested = approved_input()
        nested["definition"]["actions"]["Container"] = {
            "type": "Scope",
            "actions": {
                "Nested_Init": {
                    "type": "InitializeVariable",
                    "inputs": {"variables": [{"name": "Nested", "type": "string", "value": ""}]},
                    "runAfter": {},
                }
            },
        }
        nested["definitionSha256"] = canonical_definition_sha256(nested["definition"])
        with self.assertRaisesRegex(ValueError, "must be top-level"):
            validate_approved_input(nested, "update-history", DONOR_SHA256)

    def test_rejects_nonserial_initializers_and_undeclared_variable_references(self):
        nonserial = approved_input()
        nonserial["definition"]["actions"]["Initialize_History_State_Extra"] = {
            "type": "InitializeVariable",
            "inputs": {"variables": [{"name": "HistoryStarted", "type": "boolean", "value": False}]},
            "runAfter": {},
        }
        nonserial["definitionSha256"] = canonical_definition_sha256(nonserial["definition"])
        with self.assertRaisesRegex(ValueError, "serial Succeeded runAfter chain"):
            validate_approved_input(nonserial, "update-history", DONOR_SHA256)

        undeclared = approved_input()
        undeclared["definition"]["actions"]["Graph_Read"]["inputs"]["parameters"]["state"] = "@variables('NotDeclared')"
        undeclared["definitionSha256"] = canonical_definition_sha256(undeclared["definition"])
        with self.assertRaisesRegex(ValueError, "uninitialized variable: NotDeclared"):
            validate_approved_input(undeclared, "update-history", DONOR_SHA256)

    def test_build_changes_only_observed_definition_and_display_name_pointers(self):
        approved = approved_input()
        source_before = hashlib.sha256(DONOR_PATH.read_bytes()).hexdigest()
        with tempfile.TemporaryDirectory() as temp:
            output = Path(temp) / "history.zip"
            proof = build_package(DONOR_PATH, approved, "update-history", output)
            self.assertEqual(source_before, hashlib.sha256(DONOR_PATH.read_bytes()).hexdigest())
            self.assertTrue(output.is_file())
            self.assertEqual(proof["status"], "PACKAGE_BUILT_NOT_DEPLOYED")
            self.assertEqual(proof["requiredUiImportMode"], "Update existing history flow")
            self.assertEqual(proof["sourcePackageSha256"], DONOR_SHA256)
            self.assertEqual(proof["replacedPointers"], [
                "Microsoft.Flow/flows/00000000-0000-0000-0000-000000000000/definition.json#/properties/definition",
                "Microsoft.Flow/flows/00000000-0000-0000-0000-000000000000/definition.json#/properties/displayName",
                "manifest.json#/details/displayName",
                "manifest.json#/resources/00000000-0000-0000-0000-000000000000/details/displayName",
            ])
            with zipfile.ZipFile(DONOR_PATH) as src, zipfile.ZipFile(output) as dest:
                self.assertEqual(src.namelist(), dest.namelist())
                self.assertEqual(len(dest.namelist()), 5)
                by_name = {name: (src.read(name), dest.read(name)) for name in src.namelist()}
                for name in ("apisMap.json", "connectionsMap.json", "Microsoft.Flow/flows/manifest.json"):
                    entry = next(k for k in by_name if k.endswith(name))
                    self.assertEqual(by_name[entry][0], by_name[entry][1])
                definition_path = next(k for k in by_name if k.endswith("/definition.json"))
                before = json.loads(by_name[definition_path][0])
                after = json.loads(by_name[definition_path][1])
                self.assertEqual(after["properties"]["definition"], approved["definition"])
                self.assertEqual(after["name"], before["name"])
                self.assertEqual(after["id"], before["id"])
                self.assertEqual(after["properties"]["connectionReferences"], before["properties"]["connectionReferences"])
                expected_definition_envelope = copy.deepcopy(before)
                expected_definition_envelope["properties"]["definition"] = approved["definition"]
                expected_definition_envelope["properties"]["displayName"] = FLOW_NAMES["history"]
                self.assertEqual(after, expected_definition_envelope)
                before_manifest = json.loads(by_name["manifest.json"][0])
                manifest = json.loads(by_name["manifest.json"][1])
                expected_manifest = copy.deepcopy(before_manifest)
                expected_manifest["details"]["displayName"] = FLOW_NAMES["history"] + "-package"
                expected_manifest["resources"]["00000000-0000-0000-0000-000000000000"]["details"]["displayName"] = FLOW_NAMES["history"]
                self.assertEqual(manifest, expected_manifest)
                self.assertEqual(manifest["resources"]["00000000-0000-0000-0000-000000000000"]["suggestedCreationType"], "Update")

    def test_continuous_requires_create_as_new_and_changes_only_display_names(self):
        approved = approved_input("continuous")
        with tempfile.TemporaryDirectory() as temp:
            output = Path(temp) / "continuous.zip"
            proof = build_package(DONOR_PATH, approved, "create-continuous", output)
            self.assertEqual(proof["requiredUiImportMode"], "Create as new; never update the history flow")
            with zipfile.ZipFile(output) as package:
                definition = json.loads(package.read(next(n for n in package.namelist() if n.endswith("/definition.json"))))
                self.assertEqual(definition["properties"]["displayName"], FLOW_NAMES["continuous"])
                self.assertEqual(definition["properties"]["definition"], approved["definition"])
                manifest = json.loads(package.read("manifest.json"))
                self.assertEqual(manifest["details"]["displayName"], FLOW_NAMES["continuous"] + "-package")
                resource = manifest["resources"]["00000000-0000-0000-0000-000000000000"]
                self.assertEqual(resource["details"]["displayName"], FLOW_NAMES["continuous"])
                self.assertIn("New", resource["creationType"])
                self.assertEqual(resource["suggestedCreationType"], "Update")

    def test_donor_and_mode_are_pinned_and_must_match_approved_flow(self):
        with self.assertRaisesRegex(ValueError, "flowKey"):
            validate_approved_input(approved_input(), "create-continuous", DONOR_SHA256)
        with self.assertRaisesRegex(ValueError, "donor SHA-256"):
            validate_approved_input(approved_input(), "update-history", "0" * 64)

    def test_scaffold_incomplete_or_deployed_envelopes_are_rejected(self):
        for changes, expected in [
            ({"status": "NOT_DEPLOYED"}, "status"),
            ({"complete": False}, "complete"),
            ({"deployed": True}, "deployed"),
        ]:
            item = approved_input()
            item.update(changes)
            with self.subTest(changes=changes), self.assertRaisesRegex(ValueError, expected):
                validate_approved_input(item, "update-history", DONOR_SHA256)

    def test_definition_digest_and_binding_provenance_must_be_valid(self):
        bad_digest = approved_input()
        bad_digest["definition"]["actions"]["Graph_Read"]["inputs"]["parameters"]["Method"] = "POST"
        with self.assertRaisesRegex(ValueError, "definitionSha256"):
            validate_approved_input(bad_digest, "update-history", DONOR_SHA256)
        bad_binding = approved_input(bindingEvidenceSha256="not-a-digest")
        with self.assertRaisesRegex(ValueError, "bindingEvidenceSha256"):
            validate_approved_input(bad_binding, "update-history", DONOR_SHA256)

    def test_missing_triggers_or_connector_actions_are_rejected(self):
        no_trigger = approved_input()
        no_trigger["definition"]["triggers"] = {}
        no_trigger["definitionSha256"] = canonical_definition_sha256(no_trigger["definition"])
        with self.assertRaisesRegex(ValueError, "trigger"):
            validate_approved_input(no_trigger, "update-history", DONOR_SHA256)
        no_drive = approved_input()
        del no_drive["definition"]["actions"]["Drive_Write"]
        no_drive["definitionSha256"] = canonical_definition_sha256(no_drive["definition"])
        with self.assertRaisesRegex(ValueError, "OneDrive"):
            validate_approved_input(no_drive, "update-history", DONOR_SHA256)

    def test_continuous_trigger_must_remain_five_minutes(self):
        wrong_interval = approved_input("continuous")
        wrong_interval["definition"]["triggers"]["Recurrence"]["recurrence"]["interval"] = 1
        wrong_interval["definitionSha256"] = canonical_definition_sha256(wrong_interval["definition"])
        with self.assertRaisesRegex(ValueError, "five-minute"):
            validate_approved_input(wrong_interval, "create-continuous", DONOR_SHA256)

    def test_extra_provider_wrong_alias_and_missing_action_refs_are_rejected(self):
        extra = approved_input()
        action = extra["definition"]["actions"]["Drive_Write"]
        action["inputs"]["host"]["apiId"] = "/providers/Microsoft.PowerApps/apis/shared_dropbox"
        extra["definitionSha256"] = canonical_definition_sha256(extra["definition"])
        with self.assertRaisesRegex(ValueError, "API/provider"):
            validate_approved_input(extra, "update-history", DONOR_SHA256)
        alias = approved_input()
        alias["definition"]["actions"]["Drive_Write"]["inputs"]["host"]["connectionName"] = "unverified_alias"
        alias["definitionSha256"] = canonical_definition_sha256(alias["definition"])
        with self.assertRaisesRegex(ValueError, "connection reference"):
            validate_approved_input(alias, "update-history", DONOR_SHA256)
        bad_ref = approved_input()
        bad_ref["definition"]["actions"]["Drive_Write"]["runAfter"] = {"Missing": ["Succeeded"]}
        bad_ref["definitionSha256"] = canonical_definition_sha256(bad_ref["definition"])
        with self.assertRaisesRegex(ValueError, "same container"):
            validate_approved_input(bad_ref, "update-history", DONOR_SHA256)
        nested_ref = approved_input()
        nested_ref["definition"]["actions"]["Container"] = {
            "type": "Scope",
            "actions": {"Inside": {"type": "Compose", "inputs": "ok", "runAfter": {"Graph_Read": ["Succeeded"]}}},
        }
        nested_ref["definitionSha256"] = canonical_definition_sha256(nested_ref["definition"])
        with self.assertRaisesRegex(ValueError, "same container"):
            validate_approved_input(nested_ref, "update-history", DONOR_SHA256)
        missing_expression = approved_input()
        missing_expression["definition"]["actions"]["Drive_Write"]["inputs"]["parameters"]["path"] = "@outputs('No_Such_Action')"
        missing_expression["definitionSha256"] = canonical_definition_sha256(missing_expression["definition"])
        with self.assertRaisesRegex(ValueError, "missing action"):
            validate_approved_input(missing_expression, "update-history", DONOR_SHA256)

    def test_cycle_action_limit_nesting_and_terminate_inside_loop_are_rejected(self):
        cycle = approved_input()
        cycle["definition"]["actions"]["Initialize_History_State"]["runAfter"] = {"Graph_Read": ["Succeeded"]}
        cycle["definitionSha256"] = canonical_definition_sha256(cycle["definition"])
        with self.assertRaisesRegex(ValueError, "cycle"):
            validate_approved_input(cycle, "update-history", DONOR_SHA256)
        too_many = approved_input()
        too_many["definition"]["actions"].update({f"Extra_{i}": {"type": "Compose", "inputs": i} for i in range(498)})
        too_many["definitionSha256"] = canonical_definition_sha256(too_many["definition"])
        with self.assertRaisesRegex(ValueError, "500 actions"):
            validate_approved_input(too_many, "update-history", DONOR_SHA256)
        too_deep = approved_input()
        container = too_deep["definition"]["actions"]
        for i in range(9):
            name = f"If_{i}"
            container[name] = {"type": "If", "expression": {"equals": [1, 1]}, "actions": {}}
            container = container[name]["actions"]
        too_deep["definitionSha256"] = canonical_definition_sha256(too_deep["definition"])
        with self.assertRaisesRegex(ValueError, "nesting"):
            validate_approved_input(too_deep, "update-history", DONOR_SHA256)
        nested_terminate = approved_input()
        nested_terminate["definition"]["actions"]["Loop"] = {
            "type": "Foreach", "foreach": "@variables('items')", "actions": {"Stop": {"type": "Terminate", "inputs": {"runStatus": "Failed"}}}
        }
        nested_terminate["definitionSha256"] = canonical_definition_sha256(nested_terminate["definition"])
        with self.assertRaisesRegex(ValueError, "Terminate"):
            validate_approved_input(nested_terminate, "update-history", DONOR_SHA256)

    def test_untrusted_archive_paths_duplicates_and_symlinks_are_rejected(self):
        for names in [["../outside"], ["folder/./item"], ["folder//item"], ["C:/outside"], ["folder\\escape"], ["same", "same"]]:
            with self.subTest(names=names), self.assertRaises(ValueError):
                validate_archive_names(names)
        symlink = zipfile.ZipInfo("link")
        symlink.create_system = 3
        symlink.external_attr = (0o120777 << 16)
        with tempfile.TemporaryDirectory() as temp:
            archive_path = Path(temp) / "symlink.zip"
            with zipfile.ZipFile(archive_path, "w") as archive:
                archive.writestr(symlink, "target")
            with self.assertRaisesRegex(ValueError, "symlink"):
                validate_archive_names([symlink])

    def test_existing_output_is_never_overwritten(self):
        with tempfile.TemporaryDirectory() as temp:
            output = Path(temp) / "existing.zip"
            output.write_bytes(b"keep")
            with self.assertRaisesRegex(FileExistsError, "exists"):
                build_package(DONOR_PATH, approved_input(), "update-history", output)
            self.assertEqual(output.read_bytes(), b"keep")

    def test_operation_metadata_ids_are_regenerated_only_when_present(self):
        approved = approved_input()
        approved["definition"]["actions"]["Graph_Read"]["metadata"] = {"operationMetadataId": "old-id"}
        approved["definition"]["actions"]["Drive_Write"]["metadata"] = {"operationMetadataId": "old-id"}
        approved["definitionSha256"] = canonical_definition_sha256(approved["definition"])
        with tempfile.TemporaryDirectory() as temp:
            output = Path(temp) / "history.zip"
            proof = build_package(DONOR_PATH, approved, "update-history", output)
            with zipfile.ZipFile(output) as archive:
                payload = json.loads(archive.read(next(n for n in archive.namelist() if n.endswith("/definition.json"))))
            actions = payload["properties"]["definition"]["actions"]
            ids = [actions[name]["metadata"]["operationMetadataId"] for name in ("Graph_Read", "Drive_Write")]
            self.assertNotEqual(ids, ["old-id", "old-id"])
            self.assertEqual(len(set(ids)), 2)
            self.assertEqual(proof["operationMetadataIdsRegenerated"], 2)


if __name__ == "__main__":
    unittest.main()
