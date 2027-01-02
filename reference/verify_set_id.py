"""Recompute V1 identifiers for trusted positive fixtures. No ENSIP-15 validation."""

import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TAG = b"ENS-NAME-COLLECTION-V1\n"
FILES = {"https://example.org/999-club.entries.json": "examples/999-club.entries.json"}


def identify(names):
    members = sorted({name.encode("utf-8") for name in names})
    digest = hashlib.sha256(TAG)
    for member in members:
        # to_bytes raises OverflowError for lengths above 2**32 - 1.
        digest.update(len(member).to_bytes(4, "big"))
        digest.update(member)
    return len(members), "0x" + digest.hexdigest()


def check(vector):
    if "file" in vector:
        doc = json.loads((ROOT / vector["file"]).read_bytes())
    else:
        doc = vector["manifest"]
    if "entries" in doc:
        entries = doc["entries"]
    else:
        if "rawEntries" in vector:
            raw = vector["rawEntries"].encode("utf-8")
        else:
            raw = (ROOT / FILES[doc["entriesUri"]]).read_bytes()
        if "0x" + hashlib.sha256(raw).hexdigest() != doc["entriesSha256"]:
            raise ValueError(vector["id"] + " external file digest mismatch")
        entries = json.loads(raw.decode("utf-8"))

    actual = identify(entries)
    declared = doc["count"], doc["setId"]
    expected = vector.get("expectedCount", declared[0]), vector.get("expectedSetId", declared[1])
    if actual != declared or actual != expected:
        raise ValueError(f"{vector['id']} count or setId mismatch, computed {actual}")


def main():
    suite = json.loads((ROOT / "test-vectors/test-vectors.json").read_bytes())
    if suite["domainTag"].encode() != TAG or suite["hashAlgorithm"] != "SHA-256":
        raise ValueError("Unexpected membership encoding")
    positives = [v for v in suite["vectors"] if v["expectedStatus"] == "VALID"]
    if not positives:
        raise ValueError("Missing positive test vectors")
    for vector in positives:
        check(vector)
    print(f"Recomputed counts and V1 identifiers for {len(positives)} positive vectors.")


if __name__ == "__main__":
    main()
