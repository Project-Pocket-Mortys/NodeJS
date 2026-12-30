"""List Froopyland quest objects in the Android 2.41.0 map without exporting assets."""
import argparse
import hashlib
from zipfile import ZipFile

import UnityPy

MAP = 'assets/bin/Data/e14b96176590d49eabca6e65eb0611ef'
DIGEST = 'bbc0ff103b40df1797bc693c4df39c2de99ad62b8fd1b151b4c0ff00cfd7e6a9'


def locations(apk):
    with ZipFile(apk) as archive:
        raw = archive.read(MAP)
    if hashlib.sha256(raw).hexdigest() != DIGEST:
        raise ValueError('Unexpected Froopyland map')
    scene = UnityPy.load(raw)
    transforms = {obj.path_id: obj.read() for obj in scene.objects if obj.type.name == 'Transform'}
    nodes = [t for t in transforms.values() if t.m_GameObject.read().m_Name == 'FTUEAssets']
    parent, = nodes
    # This pinned hierarchy has identity rotation and unit scale above the objects.
    x = z = 0
    while parent:
        x += parent.m_LocalPosition.x
        z += parent.m_LocalPosition.z
        parent = transforms.get(parent.m_Father.path_id)
    rows = []
    for child in nodes[0].m_Children:
        obj = transforms[child.path_id]
        rows.append((obj.m_GameObject.read().m_Name, x + obj.m_LocalPosition.x, z + obj.m_LocalPosition.z))
    return sorted(rows)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('base_apk')
    for name, x, z in locations(parser.parse_args().base_apk):
        print(f'{name}\t{x:g}\t{z:g}')
