#!/usr/bin/env bash
set -euo pipefail
cd "${1:?Specify the prepared PHP research checkout}"
[[ "$(bash tools/research/rea.sh --version)" == 6.8.0 ]] || { echo 'Expected REA 6.8.0' >&2; exit 1; }
bash tools/research/rea.sh inspect-artifact .research/android/split_config.arm64_v8a/lib/arm64-v8a/libil2cpp.so --format json > .research/node-froopy-artifact.json
bash tools/research/ghidra-targeted.sh "$PWD/.research/node-froopy.json" '^(FroopylandFTUEManager.*(DecisionCallback|PoiDialogueCoroutine.*MoveNext|InitFTUEs|ContinueSetup|Setup|PlayNextFTUE|PlayPOIInteraction|StartFTUEPart3.*MoveNext)|MPFroopylandFTUEInfo..(GetCountOfPoisInteractedWith|AreAllPoiInteractedWith)|MultiplayerSaveData..(ResetFroopylandFTUE|SerializeValues|DeserializeValues)|SaveDataController..(Save|Load)|MPFroopylandFTUEDefs..GetDefaultPOICompletedLUT)$' > .research/node-froopy.log 2>&1
python3 - <<'PY'
import json
import re
from pathlib import Path

manager = 'FroopylandFTUEManager'
expected = {
    'MultiplayerSaveData$$ResetFroopylandFTUE': '0x149951c',
    'MultiplayerSaveData$$SerializeValues': '0x14995b0',
    'MultiplayerSaveData$$DeserializeValues': '0x149b2a4',
    'SaveDataController$$Save': '0x1497548',
    'SaveDataController$$Load': '0x14ab8ac',
    'MPFroopylandFTUEDefs$$GetDefaultPOICompletedLUT': '0x1768014',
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
bodies = {}
for row in json.loads(Path('.research/node-froopy.json').read_text()):
    method = row['method']
    if row['native_rva'] != expected.pop(method, None) or not row['pseudocode'].strip():
        raise SystemExit(f'Check mapping for {method}')
    bodies[method] = row['pseudocode']
    print(method, row['native_rva'])
if expected:
    raise SystemExit(f'Missing methods: {list(expected)}')

# The literal initialization prologue mentions every key. Check actual
# field accesses around the key in the executable branch instead.
keys = [(f'HasPlayerCompletedFroopylandFTUEPart{i}', 0xe8+i) for i in range(1,5)]
keys.append(('completedFroopylandFTUEPOIs', 0xf0))
for key, offset in keys:
    field = f'(param_1 + {offset:#x})'
    for action in ['SerializeValues', 'DeserializeValues']:
        lines = bodies['MultiplayerSaveData$$'+action].splitlines()
        uses = [i for i, line in enumerate(lines) if 'PTR_literal_'+key+'_' in line and 'FUN_01454b2c' not in line]
        if len(uses) != 1:
            raise SystemExit(f'Check {action} literal {key}')
        i = uses[0]
        if action == 'SerializeValues':
            window = ' '.join(lines[max(0,i-5):i])
            valid = field in window and 'SerializationInfo__AddValue' in window
        else:
            valid = field+' =' in ' '.join(lines[i+1:i+10])
        if not valid:
            raise SystemExit(f'Check {action} field {key} at {offset:#x}')
    print('Read and write', key, hex(offset))

defaults = bodies['MPFroopylandFTUEDefs$$GetDefaultPOICompletedLUT']
entries = re.findall(r'Dictionary_Int32Enum__bool___Add\s*\(\w+,(\d+),(\d+),', defaults)
if entries != [(str(i),'0') for i in range(7)]:
    raise SystemExit('Check the seven initial POI flags')

save = bodies['SaveDataController$$Save']
load = bodies['SaveDataController$$Load']
path = re.search(r'(\w+) = PTR_literal_multiplayer_dat_', save)
write = re.search(r'param_2 >> 7 & 1[^;]*?SerializeAndWriteObjectToFile\s*'
                  r'\(param_1,[^;]*?\(param_1 \+ 0x68\),[^;]*?\)(\w+)\);', save, re.S)
if not path or not write or path[1] != write[1]:
    raise SystemExit('Check multiplayer.dat bit 7 write')
read = re.search(r'(\w+) = [^;]*?SaveDataController__DeserializeFileToObject\s*'
                 r'\(param_1,[^;]*?PTR_literal_multiplayer_dat_[^;]+;', load)
if not read or f'(param_1 + 0x68) = {read[1]};' not in load[read.end():read.end()+650]:
    raise SystemExit('Check multiplayer.dat load into multiplayer field')
print('Verified seven default flags and multiplayer.dat save/load references')
PY
