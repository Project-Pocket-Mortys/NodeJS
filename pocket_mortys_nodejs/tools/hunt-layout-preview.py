"""Optional layout preview for the isolated 2.41.0 diagnostic client."""
import argparse
import hashlib
import struct
import zipfile
from pathlib import Path

BASE = 'f9855fda86171a8aa314557f79d3240e1c203e6ba10fb1bc1e9997631b55b7ef'
ENTRY = 'assets/bin/Data/d09c893732bb448128bdb7b1bd1107a6'
POPUP = '427a3301a4059edea53d694a48151088331530c1dc989a2afbd111620bbaf352'
PREVIEW = '47c3b5198e9ebb935eb3fbc510032ee6df0669eb1d3fc474e5fc2dbb607d4844'


def layout(data):
    if hashlib.sha256(data).hexdigest() != POPUP:
        raise ValueError('Unexpected Moving Mortys popup')
    result = bytearray(data)

    def field(offset, kind, old, new):
        if struct.pack('<' + kind, old) != data[offset:offset + 4]:
            raise ValueError(f'Unexpected layout at {offset}')
        struct.pack_into('<' + kind, result, offset, new)

    # Training/Cost/Text RectTransform 140 and Text 269. Leave Hard alone.
    field(17336 + 84, 'f', -55, -48)
    field(17336 + 92, 'f', 60, 84)
    field(34240 + 100, 'i', 30, 26)
    # PurchaseBtn/MiscCurrency 135 is shared by both modes. Hide the
    # static coupon art and center CurrencyCost 170 on NumberBacking.
    field(16680 + 40, 'f', 1, 0)
    field(16680 + 44, 'f', 1, 0)
    field(21000 + 84, 'f', 14.5, 0)
    field(21000 + 92, 'f', 42.7, 78)
    field(34624 + 120, 'i', 5, 4)
    return bytes(result)


def build(source, output, check_only=False):
    if hashlib.sha256(source.read_bytes()).hexdigest() != BASE:
        raise ValueError('Expected the reviewed unsigned local diagnostic base.apk')
    with zipfile.ZipFile(source) as original:
        popup = layout(original.read(ENTRY))
        if hashlib.sha256(popup).hexdigest() != PREVIEW:
            raise ValueError('Unexpected preview layout')
        if not check_only:
            with zipfile.ZipFile(output, 'x') as preview:
                for item in original.infolist():
                    data = popup if item.filename == ENTRY else original.read(item)
                    preview.writestr(item, data)
    with zipfile.ZipFile(source) as original, zipfile.ZipFile(output) as preview:
        if original.namelist() != preview.namelist():
            raise ValueError('Unexpected APK entries')
        for name in original.namelist():
            expected = popup if name == ENTRY else original.read(name)
            if preview.read(name) != expected:
                raise ValueError(f'Unexpected content in {name}')
    print('Verified the popup layout and all other diagnostic APK entries')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--check', action='store_true', help='Verify an existing unsigned preview')
    args = parser.parse_args()
    build(args.source, args.output, args.check)
