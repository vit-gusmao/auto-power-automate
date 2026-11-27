"""CLI for building an importable package from an approved F1 WDL envelope."""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

from .adapter import DONOR_PATH, FLOW_MODES, PACKAGE_ROOT, build_package


def _output_path(directory: str | None, mode: str, digest: str) -> Path:
    root = (PACKAGE_ROOT / "outputs").resolve()
    requested = Path(directory).resolve() if directory else root
    if requested != root and root not in requested.parents:
        raise ValueError("output directory must remain under flow-artifacts/package-adapter/outputs")
    if not re.fullmatch(r"[0-9a-fA-F]{64}", digest):
        raise ValueError("definitionSha256 must be a 64-character SHA-256")
    flow_key = FLOW_MODES[mode][0]
    return requested / f"{flow_key}-{digest[:16].lower()}.zip"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Build an importable Power Automate package from an approved, complete F1 definition.")
    parser.add_argument("--mode", choices=tuple(FLOW_MODES), required=True,
                        help="update-history or create-continuous; continuous output requires Create as new in the import UI")
    parser.add_argument("--approved", required=True, help="F1 approved-for-native-packaging JSON envelope")
    parser.add_argument("--donor", default=str(DONOR_PATH), help="original inspected package ZIP; its SHA-256 is pinned")
    parser.add_argument("--output-dir", help="output directory under package-adapter/outputs (default: that directory)")
    args = parser.parse_args(argv)
    try:
        input_path = Path(args.approved).resolve()
        with input_path.open("r", encoding="utf-8-sig") as stream:
            envelope = json.load(stream)
        if not isinstance(envelope, dict):
            raise ValueError("approved input must be a JSON object")
        digest = envelope.get("definitionSha256")
        if not isinstance(digest, str):
            raise ValueError("approved input is missing definitionSha256")
        output = _output_path(args.output_dir, args.mode, digest)
        proof = build_package(args.donor, envelope, args.mode, output)
        sys.stdout.write(json.dumps({
            "status": proof["status"],
            "deployed": False,
            "packagePath": proof["outputPackagePath"],
            "proofPath": proof["proofPath"],
            "sourcePackageSha256": proof["sourcePackageSha256"],
            "outputPackageSha256": proof["outputPackageSha256"],
            "requiredUiImportMode": proof["requiredUiImportMode"],
            "changedEntries": proof["changedEntryNames"],
            "preservedEntryCount": proof["preservedEntryCount"],
            "replacedEntryCount": proof["replacedEntryCount"],
        }, ensure_ascii=False, indent=2) + "\n")
        return 0
    except Exception as exc:
        message = str(exc).replace("\r", " ").replace("\n", " ")[:500]
        sys.stderr.write(f"Package adapter blocked: {message}\n")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
