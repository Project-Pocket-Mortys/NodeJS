#!/usr/bin/env bash
set -euo pipefail
cd "${1:?Specify the prepared PHP research checkout}"
[[ "$(bash tools/research/rea.sh --version)" == 6.8.0 ]] || { echo 'Expected REA 6.8.0' >&2; exit 1; }
bash tools/research/rea.sh inspect-artifact .research/android/split_config.arm64_v8a/lib/arm64-v8a/libil2cpp.so --format json > .research/node-seed-artifact.json
bash tools/research/ghidra-targeted.sh "$PWD/.research/node-seed-bonus.json" 'ItemDefs\$\$ApplyStatIncreaseItemToMorty|MortyDefs\$\$IncrementLevel|MortyData\$\$(AddStateBonus|SetLevel)|MPItemDefs\$\$(CanItemBeApplyedToMorty|GetItemUsedResultText)' > .research/node-seed-bonus.log 2>&1
python3 - <<'PY'
import json
from pathlib import Path

rows = json.loads(Path('.research/node-seed-bonus.json').read_text())
expected = {
    'ItemDefs$$ApplyStatIncreaseItemToMorty': '0x166a6ec',
    'MortyData$$SetLevel': '0x166f974',
    'MortyData$$AddStateBonus': '0x166af70',
    'MPItemDefs$$CanItemBeApplyedToMorty': '0x176a44c',
    'MPItemDefs$$GetItemUsedResultText': '0x176a6ec',
    'MortyDefs$$IncrementLevel': '0x166ac80',
}
for row in rows:
    name = row['method']
    address = expected.pop(name)
    if row['native_rva'] != address or not row['pseudocode'].strip():
        raise SystemExit(f'Check mapping for {name}')
    print(name, row['native_rva'])
if expected:
    raise SystemExit(f'Missing methods: {list(expected)}')
PY
