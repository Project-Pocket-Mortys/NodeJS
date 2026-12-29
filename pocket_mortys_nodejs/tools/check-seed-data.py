"""Verify the pinned Android campaign ItemInfo used by the event rehearsal."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys

root = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(root.parent / "pocket-mortys-php-server/.research/python"))
import UnityPy

commit = "3c3709ccc1097bc4bf8d1301d201a07e59c11bb9"
path = "sub-domain/assets/AssetBundles/AssetBundle-android_1011-ios_1011__7b175320/Android/spdata.assetbundle"
bundle = subprocess.check_output(["git", "show", f"{commit}:{path}"], cwd=root)
if hashlib.sha256(bundle).hexdigest() != "ba77300e94a1b7862b491556dd1eea87417a11b75e91702129614c2dd6b1fb49":
    raise SystemExit("Unexpected campaign bundle")
assets = (obj.read() for obj in UnityPy.load(bundle).objects if obj.type.name == "TextAsset")
raw, = (asset.m_Script for asset in assets if asset.m_Name == "ItemInfo")
if isinstance(raw, str):
    raw = raw.encode("utf-8", errors="surrogateescape")
if hashlib.sha256(raw).hexdigest() != "f358730234aa5f7b5e8e9ea2238c09fca12e02c67f14d6de927aedd0953c197f":
    raise SystemExit("Unexpected ItemInfo")
values = {key: (row["effectstattype"], int(row["effectvalue"]))
          for key, row in json.loads(raw).items() if key.startswith("ItemMegaSeed")}
expected = {"ItemMegaSeedAttack": ("Attack", 10), "ItemMegaSeedDefence": ("Defence", 10),
            "ItemMegaSeedSpeed": ("Speed", 5), "ItemMegaSeedLevelUp": ("Level", 1)}
if values != expected:
    raise SystemExit(f"Unexpected seed definitions: {values}")
print(json.dumps(values, sort_keys=True))
