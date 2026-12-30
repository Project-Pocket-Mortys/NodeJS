"""Verify Jerry's active NPC placement in the seven Android 2.41.0 maps."""
import hashlib
import sys
import zipfile
from pathlib import Path

import UnityPy

APK_SHA = 'b44f255bdd58b3196d73ff811c3e645d68edcbd76366a39f5c4489bc538ebf74'


def verify(apk):
    def load(name):
        return UnityPy.load(apk.read('assets/bin/Data/' + name))

    manager, = (o for o in load('globalgamemanagers').objects if o.type.name == 'ResourceManager')
    resources = dict(manager.read_typetree()['m_Container'])
    for world in range(1, 8):
        ref = resources[f'world/multiplayer/dimensions/mpdimension{world}']
        entry = manager.assets_file.externals[ref['m_FileID'] - 1].path
        objects = {o.path_id: o for o in load(entry).objects}
        node, = (o for o in objects.values() if o.type.name == 'GameObject'
                 and b'MPMovingMortysNPCNode' in o.get_raw_data())
        current = node
        for name in ['MPMovingMortysNPCNode', 'NPCs', 'Nodes', f'MPDimension{world}']:
            data = current.read_typetree()
            if not data['m_IsActive'] or data['m_Name'] != name:
                raise ValueError(f'Unexpected hierarchy in {entry} at {name}')
            transform = objects[data['m_Component'][0]['component']['m_PathID']].read_typetree()
            parent = transform['m_Father']['m_PathID']
            if parent:
                current = objects[objects[parent].read_typetree()['m_GameObject']['m_PathID']]
        if parent or current.path_id != ref['m_PathID']:
            raise ValueError(f'Wrong root for world {world}')
        print(world, entry, node.path_id)


if __name__ == '__main__':
    with Path(sys.argv[1]).open('rb') as source:
        if hashlib.file_digest(source, 'sha256').hexdigest() != APK_SHA:
            raise ValueError('Expected Android 2.41.0 base.apk')
        with zipfile.ZipFile(source) as apk:
            verify(apk)
