"""Export Android 1011 MortyInfo divisions using UnityPy 1.25.2."""
import hashlib
import json
from pathlib import Path
import sys
import UnityPy

lib = Path(__file__).resolve().parents[1] / "lib"
scripts = (obj.read() for obj in UnityPy.load(sys.argv[1]).objects if obj.type.name == "TextAsset")
(text,) = (asset.m_Script for asset in scripts if asset.m_Name == "MortyInfo")
if hashlib.sha256(text.encode()).hexdigest() != "96072cc81591577cc31245c6f0ef7518d6ef1b5b5b47e261fd93163caba5ea99":
    raise ValueError("Unexpected MortyInfo revision")
rows = json.loads(text)
divisions = {row["morty_id"]: row["division"] for row in rows}
if len(divisions) != len(rows) or divisions.keys() != json.loads((lib/"growth.json").read_text(encoding="utf8")).keys():
    raise ValueError("Species mismatch")
if set(divisions.values()) != {1, 2, 3, 4}:
    raise ValueError("Unexpected division")
(lib/"divisions.json").write_text(json.dumps(divisions, sort_keys=True, indent=2) + "\n", encoding="utf8", newline="\n")
