#!/usr/bin/env bash
set -euo pipefail
cd "${1:?Specify the prepared PHP research checkout}"
[[ "$(bash tools/research/rea.sh --version)" == 6.8.0 ]] || { echo 'Expected REA 6.8.0' >&2; exit 1; }
bash tools/research/rea.sh inspect-artifact .research/android/split_config.arm64_v8a/lib/arm64-v8a/libil2cpp.so --format json > .research/node-froopy-artifact.json
bash tools/research/ghidra-targeted.sh "$PWD/.research/node-froopy.json" '^(FroopylandFTUEManager.*(DecisionCallback|PoiDialogueCoroutine.*MoveNext|InitFTUEs|ContinueSetup|Setup|PlayNextFTUE|PlayPOIInteraction|StartFTUEPart3.*MoveNext)|MPFroopylandFTUEInfo..(GetCountOfPoisInteractedWith|AreAllPoiInteractedWith))$' > .research/node-froopy.log 2>&1
python3 - <<'PY'
import json
from pathlib import Path

manager = 'FroopylandFTUEManager'
expected = {
    'MPFroopylandFTUEInfo$$AreAllPoiInteractedWith': '0x15e4a50',
    'MPFroopylandFTUEInfo$$GetCountOfPoisInteractedWith': '0x15e4c84',
    manager + '.<PoiDialogueCoroutine>d__28$$MoveNext': '0x163b4a4',
    manager + '.<StartFTUEPart3>d__24$$MoveNext': '0x163ce4c',
    manager + '$$Setup': '0x163a220',
    manager + '$$ContinueSetup': '0x163a68c',
    manager + '$$InitFTUEs': '0x163a5a4',
    manager + '$$PlayNextFTUE': '0x163a8fc',
    manager + '$$PlayPOIInteraction': '0x163acdc',
    manager + '$$DecisionCallback': '0x163ae00',
}
for row in json.loads(Path('.research/node-froopy.json').read_text()):
    method = row['method']
    if row['native_rva'] != expected.pop(method, None) or not row['pseudocode'].strip():
        raise SystemExit(f'Check mapping for {method}')
    print(method, row['native_rva'])
if expected:
    raise SystemExit(f'Missing methods: {list(expected)}')
PY
