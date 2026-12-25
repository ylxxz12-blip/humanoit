"""Export visible Blender hair curves in world metres to Digital Salon .data.

blender -b Wavy.blend -P tools/export-salon-groom.py -- Wavy.data
"""
import struct
import sys
from pathlib import Path

import bpy
import numpy as np

path = Path(sys.argv[sys.argv.index('--')+1])
grooms = [o for o in bpy.context.scene.objects if o.type == 'CURVES' and not o.hide_render]
count = sum(len(o.data.curves) for o in grooms)
if not count:
    raise ValueError('No curves in this scene')
with path.open('xb') as file:
    file.write(struct.pack('<i', count))
    for obj in grooms:
        curves = obj.data
        points = np.empty((len(curves.points), 3), dtype=np.float32)
        curves.position_data.foreach_get('vector', points.ravel())
        mat = np.asarray(obj.matrix_world, dtype=np.float32)
        world = points @ mat[:3, :3].T + mat[:3, 3]
        # Blender Z-up -> portrait.glb Y-up
        strands = np.ascontiguousarray(world[:, [0, 2, 1]], dtype='<f4')
        strands[:, 2] *= -1
        offsets = np.empty(len(curves.curves)+1, dtype=np.int32)
        curves.curve_offset_data.foreach_get('value', offsets)
        for i, j in zip(offsets, offsets[1:]):
            if j-i < 2:
                raise ValueError('Strand has fewer than two points')
            file.write(struct.pack('<i', j-i))
            file.write(strands[i:j])
print('Exported', count, 'strands')
