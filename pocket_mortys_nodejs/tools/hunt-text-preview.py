"""Build the optional English Android hunt preview from the pinned bundle."""
import hashlib
import json
import sys
from pathlib import Path

import UnityPy

SOURCE = 'bbe4b3036a907354dd7cad8122c0f557491e3259b6f4f349eda27caa913bc7a8'
LABELS = {
    'WARNING_CANNOT_COLLECT_MORTY_LIST_FULL': 'Not enough room for your rewards. Check your item limits and Morty storage, then try again.',
    'MOVING_MORTYS_MODE_SELECT': 'Easy costs 1,000 coins.',
    'MOVING_MORTYS_PURCHASE_EASY': 'Play Easy for 1,000 coins? No coupons needed.',
    'MOVING_MORTYS_TELEPORT': 'The Morty teleported away!',
    'REWARD_TYPE_MORTY_STORAGE': '{0} was sent to Day Care.',
    'MOVING_MORTYS_NON_FTUE_PUSH_NOTIFICATION': 'A Morty has appeared! Let’s get hunting!',
}


def build(raw):
    if UnityPy.__version__ != '1.25.0' or hashlib.sha256(raw).hexdigest() != SOURCE:
        raise ValueError('Expected UnityPy 1.25.0 and Android 1011 text.assetbundle')
    env = UnityPy.load(raw)
    bundle, = env.files.values()
    english, = (o for o in env.objects if o.type.name == 'TextAsset' and o.read().m_Name == 'EN')
    other = {o.path_id: o.get_raw_data() for o in env.objects if o.path_id != english.path_id}
    asset = english.read()
    contents = json.loads(asset.m_Script)
    for key, label in LABELS.items():
        row = contents['TextDefs'][key]
        prefix = '"' + key + '":{"label":'
        original = prefix + json.dumps(row['label'], ensure_ascii=False)
        if asset.m_Script.count(original) != 1 or row['label'].count('{0}') != label.count('{0}'):
            raise ValueError(key)
        asset.m_Script = asset.m_Script.replace(original, prefix + json.dumps(label, ensure_ascii=False))
        row['label'] = label
    asset.save()
    result = bundle.save(packer='none')
    check = UnityPy.load(result)
    if {o.path_id: o.get_raw_data() for o in check.objects if o.path_id != english.path_id} != other:
        raise ValueError('Unexpected change outside EN')
    saved, = (o.read() for o in check.objects if o.path_id == english.path_id)
    if saved.m_Name != 'EN' or json.loads(saved.m_Script) != contents:
        raise ValueError('English preview did not round-trip')
    return result


if __name__ == '__main__':
    source, destination = map(Path, sys.argv[1:])
    preview = build(source.read_bytes())
    with destination.open('xb') as output:
        output.write(preview)
    print(hashlib.sha256(preview).hexdigest())
