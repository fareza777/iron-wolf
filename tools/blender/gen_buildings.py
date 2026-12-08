# Procedural ruined city blocks for IRON WOLF (Soviet panel block, brick shop block, concrete-frame tower).
# Real-world metres, Poly Haven tiling PBR (box UVs), Cycles-baked AO/grime/scorch lightmap exported as glTF occlusion.
#   "C:/Program Files/Blender Foundation/Blender 5.3/blender.exe" -b --python tools/blender/gen_buildings.py -- [outdir] [--nobake]
# Textures come from the rust-blender-mcp Poly Haven cache (~/AppData/Local/rust-blender-mcp/assets/polyhaven/<id>/1k).
import bpy, bmesh, sys, os, math, random
from mathutils import Vector, Matrix

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT = next((a for a in argv if not a.startswith('--')), r'C:/Crazy Games 2a/tools/raw')
BAKE = '--nobake' not in argv
BAKE_SIZE = 2048
PH = os.path.expanduser('~/AppData/Local/rust-blender-mcp/assets/polyhaven')
os.makedirs(f'{OUT}/bake', exist_ok=True)

bpy.ops.wm.read_homefile(use_empty=True)
sc = bpy.context.scene

# ---------------------------------------------------------------- materials
TILE = {'panel': 2.6, 'brick': 1.6, 'concrete': 2.2, 'shutter': 2.2, 'dark': 2.0, 'fire': 2.0, 'metal': 2.5, 'paint': 3.0, 'beacon': 1.0,
        'plaster': 2.4, 'corr': 2.6, 'neon_c': 1.0, 'neon_r': 1.0, 'neon_a': 1.0}
# interior / glass / frames / rebar share one dark material: fewer draw calls per building
ALIAS = {'interior': 'dark', 'glass': 'dark', 'frame': 'dark', 'rebar': 'dark'}
SLOTS = list(TILE)

def pbr(name, ph):
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree; b = nt.nodes['Principled BSDF']
    base = f'{PH}/{ph}/1k/{ph}_'
    def img(suf, data):
        n = nt.nodes.new('ShaderNodeTexImage'); n.image = bpy.data.images.load(base + suf + '_1k.jpg', check_existing=True)
        if data: n.image.colorspace_settings.name = 'Non-Color'
        return n
    nt.links.new(img('diff', False).outputs['Color'], b.inputs['Base Color'])
    nt.links.new(img('rough', True).outputs['Color'], b.inputs['Roughness'])
    nm = nt.nodes.new('ShaderNodeNormalMap'); nt.links.new(img('nor_gl', True).outputs['Color'], nm.inputs['Color'])
    nt.links.new(nm.outputs['Normal'], b.inputs['Normal'])
    b.inputs['Metallic'].default_value = 0.0
    return m

def plain(name, color, rough, metal=0.0, emit=None):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1); b.inputs['Roughness'].default_value = rough; b.inputs['Metallic'].default_value = metal
    if emit:
        b.inputs['Emission Color'].default_value = (*emit[0], 1); b.inputs['Emission Strength'].default_value = emit[1]
    return m

BASE = {
    'panel': pbr('bld_panel', 'preconcrete_wall_001'),
    'brick': pbr('bld_brick', 'brick_wall_006'),
    'concrete': pbr('bld_concrete', 'concrete_layers_02'),
    'shutter': pbr('bld_shutter', 'worn_shutter'),
    'dark': plain('bld_dark', (0.05, 0.047, 0.044), 0.55, 0.3),
    'fire': plain('bld_fire', (0.05, 0.02, 0.0), 1.0, 0.0, ((1.0, 0.42, 0.12), 6.0)),
    'metal': pbr('bld_metal', 'rusty_metal_02'),
    'paint': pbr('bld_paint', 'green_metal_rust'),
    'beacon': plain('bld_beacon', (0.2, 0.0, 0.0), 1.0, 0.0, ((1.0, 0.08, 0.04), 14.0)),
    'plaster': pbr('bld_plaster', 'painted_plaster_wall'),
    'corr': pbr('bld_corr', 'factory_wall'),
    'neon_c': plain('bld_neon_c', (0.0, 0.05, 0.08), 0.4, 0.0, ((0.25, 0.9, 1.0), 9.0)),
    'neon_r': plain('bld_neon_r', (0.08, 0.0, 0.0), 0.4, 0.0, ((1.0, 0.12, 0.2), 9.0)),
    'neon_a': plain('bld_neon_a', (0.08, 0.04, 0.0), 0.4, 0.0, ((1.0, 0.6, 0.15), 8.0)),
}

# ---------------------------------------------------------------- mesh builder
class Builder:
    def __init__(self, name, blasts, seed):
        self.name = name; self.bm = bmesh.new(); self.R = random.Random(seed)
        self.uv = self.bm.loops.layers.uv.new('UVMap')
        self.pv = self.bm.faces.layers.float.new('pvar'); self.sc = self.bm.faces.layers.float.new('scorch')
        self.blasts = blasts  # [(centre Vector, radii Vector)]
        self.extra_scorch = []  # [(centre, radius, strength)]

    def blast_d(self, c):
        """<1 inside a blast ellipsoid (normalised distance), large when far away."""
        best = 99.0
        for bc, br in self.blasts:
            d = c - bc
            best = min(best, math.sqrt((d.x / br.x) ** 2 + (d.y / br.y) ** 2 + (d.z / br.z) ** 2))
        return best

    def gone(self, c, jitter=0.18):
        return self.blast_d(c) < 1.0 + (self.R.random() - 0.5) * 2 * jitter

    def scorch_at(self, c):
        s = max(0.0, min(1.0, (1.6 - self.blast_d(c)) / 0.8)) * 0.9
        for ec, er, st in self.extra_scorch:
            d = (c - ec).length
            if d < er: s = max(s, st * (1 - d / er))
        return s

    def box(self, mn, mx, mat, inner=None, pvar=1.0, xf=None, keep=False):
        """Axis-aligned box (optionally transformed). Faces whose normal points along `inner` get the interior material."""
        mn, mx = Vector(mn), Vector(mx)
        c = (mn + mx) / 2
        if not keep and self.gone(xf @ c if xf else c): return False
        bm = self.bm
        vs = [bm.verts.new(Vector((mx.x if i & 4 else mn.x, mx.y if i & 2 else mn.y, mx.z if i & 1 else mn.z))) for i in range(8)]
        if xf:
            for v in vs: v.co = xf @ v.co
        quads = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
        fs = [bm.faces.new([vs[i] for i in q]) for q in quads]
        bmesh.ops.recalc_face_normals(bm, faces=fs)
        wc = xf @ c if xf else c
        sc_ = self.scorch_at(wc)
        for f in fs:
            m = mat
            if inner is not None and f.normal.dot(inner) > 0.5: m = 'interior'
            m = ALIAS.get(m, m)
            f.material_index = SLOTS.index(m)
            f[self.pv] = pvar; f[self.sc] = sc_
            n = f.normal; ax = max(range(3), key=lambda i: abs(n[i]))
            t = 1.0 / TILE[m]
            for l in f.loops:
                p = l.vert.co
                u, v = ((p.y, p.z), (p.x, p.z), (p.x, p.y))[ax]
                l[self.uv].uv = (u * t + 0.31 * ax, v * t + 0.17 * ax)
        return True

    def quad(self, corners, mat):
        """Single outward-facing quad (window glass, mullions): 2 tris instead of a 12-tri box."""
        c = sum(corners, Vector()) / 4
        if self.gone(c, 0.1): return
        f = self.bm.faces.new([self.bm.verts.new(v) for v in corners])
        f.material_index = SLOTS.index(ALIAS.get(mat, mat)); f[self.pv] = 1.0; f[self.sc] = self.scorch_at(c)
        f.normal_update()
        n = f.normal; ax = max(range(3), key=lambda i: abs(n[i]))
        for l in f.loops:
            p = l.vert.co; u, v = ((p.y, p.z), (p.x, p.z), (p.x, p.y))[ax]
            l[self.uv].uv = (u / 2.0, v / 2.0)

    def rebar(self, p, direction, n=4, spread=1.2, length=(0.5, 1.4)):
        d = Vector(direction).normalized(); side = d.cross(Vector((0, 0, 1))).normalized()
        for i in range(n):
            L = self.R.uniform(*length)
            o = p + side * self.R.uniform(-spread, spread) + Vector((0, 0, self.R.uniform(-0.08, 0.05)))
            droop = self.R.uniform(0.15, 0.8)
            ang = math.atan2(d.y, d.x)
            xf = Matrix.Translation(o) @ Matrix.Rotation(ang, 4, 'Z') @ Matrix.Rotation(droop, 4, 'Y')
            self.box((0, -0.016, -0.016), (L, 0.016, 0.016), 'rebar', xf=xf, keep=True)

    def mound(self, centre, r):
        bm = self.bm
        res = bmesh.ops.create_uvsphere(bm, u_segments=14, v_segments=7, radius=1.0)
        vs = res['verts']
        for v in vs:
            k = v.co.copy()
            nz = math.sin(k.x * 5.1 + self.R.random()) * 0.12 + math.sin(k.y * 4.3) * 0.1 + self.R.uniform(-0.1, 0.1)
            v.co = Vector((k.x * r * (1.1 + nz), k.y * r * (0.9 + nz), max(k.z, -0.2) * r * 0.42 * (1 + nz))) + centre
        fs = list({f for v in vs for f in v.link_faces})
        for f in fs:
            f.material_index = SLOTS.index('concrete'); f[self.pv] = 0.85; f[self.sc] = 0.25
            for l in f.loops:
                p = l.vert.co; l[self.uv].uv = (p.x / 2.2 + p.z * 0.2, p.y / 2.2 + p.z * 0.2)
        for _ in range(int(r * 3)):  # slabs and chunks sticking out of the pile
            a = self.R.uniform(0, math.tau); rr = self.R.uniform(0, r * 0.9)
            o = centre + Vector((math.cos(a) * rr, math.sin(a) * rr * 0.8, r * 0.25 * self.R.random()))
            xf = Matrix.Translation(o) @ Matrix.Rotation(self.R.uniform(0, math.tau), 4, 'Z') @ Matrix.Rotation(self.R.uniform(-0.7, 0.7), 4, 'X')
            sx, sy = self.R.uniform(0.8, 2.6), self.R.uniform(0.6, 1.8)
            self.box((-sx / 2, -sy / 2, -0.11), (sx / 2, sy / 2, 0.11), self.R.choice(['concrete', 'panel']), xf=xf, keep=True)
            if self.R.random() < 0.4: self.rebar(o, (math.cos(a), math.sin(a), 0), n=2, spread=0.4, length=(0.4, 1.0))

    def finish(self, mats):
        me = bpy.data.meshes.new(self.name)
        self.bm.to_mesh(me); self.bm.free()
        for s in SLOTS: me.materials.append(mats[s])
        o = bpy.data.objects.new(self.name, me); sc.collection.objects.link(o)
        return o

# ---------------------------------------------------------------- building types
def side_box(B, side, W, D, u0, u1, d0, d1, z0, z1, mat, pvar=1.0, inner_mat=True):
    """Box on a facade: u along the side, d = depth inward from the outer plane."""
    if side == 'front': mn, mx, inn = (u0, -D / 2 + d0, z0), (u1, -D / 2 + d1, z1), Vector((0, 1, 0))
    elif side == 'back': mn, mx, inn = (u0, D / 2 - d1, z0), (u1, D / 2 - d0, z1), Vector((0, -1, 0))
    elif side == 'left': mn, mx, inn = (-W / 2 + d0, u0, z0), (-W / 2 + d1, u1, z1), Vector((1, 0, 0))
    else: mn, mx, inn = (W / 2 - d1, u0, z0), (W / 2 - d0, u1, z1), Vector((-1, 0, 0))
    return B.box(mn, mx, mat, inner=inn if inner_mat else None, pvar=pvar)

def side_quad(B, side, W, D, u0, u1, d, z0, z1, mat):
    """Outward-facing quad on a facade plane at depth d."""
    if side == 'front': y = -D / 2 + d; q = [(u0, y, z0), (u1, y, z0), (u1, y, z1), (u0, y, z1)]
    elif side == 'back': y = D / 2 - d; q = [(u1, y, z0), (u0, y, z0), (u0, y, z1), (u1, y, z1)]
    elif side == 'left': x = -W / 2 + d; q = [(x, u1, z0), (x, u0, z0), (x, u0, z1), (x, u1, z1)]
    else: x = W / 2 - d; q = [(x, u0, z0), (x, u1, z0), (x, u1, z1), (x, u0, z1)]
    B.quad([Vector(v) for v in q], mat)

def window(B, side, W, D, uc, ww, z0, wh, t, state):
    """Recessed window: frame mullions + glass / broken / boarded / burning room behind."""
    g = 0.05
    if state == 'boarded':
        side_box(B, side, W, D, uc - ww / 2, uc + ww / 2, t * 0.2, t * 0.2 + 0.04, z0, z0 + wh, 'shutter', inner_mat=False)
        return
    side_quad(B, side, W, D, uc - 0.035, uc + 0.035, t * 0.45, z0, z0 + wh, 'frame')
    side_quad(B, side, W, D, uc - ww / 2, uc + ww / 2, t * 0.45, z0 + wh * 0.66, z0 + wh * 0.66 + 0.07, 'frame')
    if state == 'glass':
        side_quad(B, side, W, D, uc - ww / 2 + g, uc + ww / 2 - g, t * 0.55, z0 + g, z0 + wh - g, 'glass')
    elif state == 'fire':
        side_quad(B, side, W, D, uc - ww / 2 - 0.4, uc + ww / 2 + 0.4, t + 2.3, z0 - 0.2, z0 + wh + 0.3, 'fire')

def pick_window(B):
    r = B.R.random()
    return 'glass' if r < 0.42 else 'broken' if r < 0.86 else 'boarded' if r < 0.95 else 'fire'

def slab_grid(B, W, D, nu, nd, z, thick, mat='concrete', drop=True):
    """Floor slab split into cells; cells next to blast holes may hang down and get rebar."""
    cu, cd = W / nu, D / nd
    kept = {}
    for i in range(nu):
        for j in range(nd):
            c = Vector((-W / 2 + (i + 0.5) * cu, -D / 2 + (j + 0.5) * cd, z - thick / 2))
            kept[(i, j)] = not B.gone(c, 0.25)
    if all(kept.values()):
        B.box((-W / 2, -D / 2, z - thick), (W / 2, D / 2, z), mat, keep=True)
        return kept
    for (i, j), k in kept.items():
        if not k: continue
        x0, y0 = -W / 2 + i * cu, -D / 2 + j * cd
        holes = [(di, dj) for di, dj in ((1, 0), (-1, 0), (0, 1), (0, -1)) if (i + di, j + dj) in kept and not kept[(i + di, j + dj)]]
        xf = None
        if holes and drop and B.R.random() < 0.45:
            di, dj = holes[0]
            # hinge on the far edge, tip down toward the hole
            px = x0 + (cu if di < 0 else 0 if di > 0 else cu / 2); py = y0 + (cd if dj < 0 else 0 if dj > 0 else cd / 2)
            ang = B.R.uniform(0.25, 0.6)
            axis = Vector((-dj, di, 0)).normalized()
            xf = Matrix.Translation((px, py, z)) @ Matrix.Rotation(ang, 4, axis) @ Matrix.Translation((-px, -py, -z))
        B.box((x0 + 0.01, y0 + 0.01, z - thick), (x0 + cu - 0.01, y0 + cd - 0.01, z), mat, xf=xf, keep=True)
        for di, dj in holes:
            edge = Vector((x0 + cu / 2 + di * cu / 2, y0 + cd / 2 + dj * cd / 2, z - thick / 2))
            if xf: edge = xf @ edge
            B.rebar(edge, (di, dj, 0), n=B.R.randint(2, 5), spread=min(cu, cd) * 0.4)
    return kept

def build_block(name, kind, bays, bw, D, floors, fh, blasts, seed, shop=False, balconies=False, end_windows=0):
    B = Builder(name, blasts, seed)
    W = bays * bw; plinth = 0.9 if kind == 'panel' else 0.5
    wall = {'panel': 'panel', 'brick': 'brick', 'plaster': 'plaster'}[kind]
    t = 0.3 if kind == 'panel' else 0.38
    top = plinth + floors * fh
    B.box((-W / 2 - 0.05, -D / 2 - 0.05, -1.5), (W / 2 + 0.05, D / 2 + 0.05, plinth), 'concrete', keep=True)
    # fire windows leave smoke stains above them
    for f in range(floors):
        z0 = plinth + f * fh
        for side in ('front', 'back'):
            for i in range(bays):
                u0 = -W / 2 + i * bw; u1 = u0 + bw; uc = (u0 + u1) / 2; g = 0.035 if kind == 'panel' else 0.0; hg = 0.04 if kind == 'panel' else 0.0
                pv = B.R.uniform(0.9, 1.06) if kind == 'panel' else 1.0
                if kind == 'panel' and B.R.random() < 0.08: pv *= 0.8
                if shop and f == 0:
                    ww, sh, wh = bw - 0.7, 0.35, 2.7
                else:
                    door = balconies and side == 'front' and i % 3 == 1 and f > 0
                    ww, sh, wh = (1.35, 0.05, 2.2) if door else (1.5 if kind == 'panel' else 1.3, 0.85, 1.45 if kind == 'panel' else 1.7)
                side_box(B, side, W, D, u0 + g, u1 - g, 0, t, z0 + hg, z0 + sh, wall, pv)
                side_box(B, side, W, D, u0 + g, u1 - g, 0, t, z0 + sh + wh, z0 + fh, wall, pv)
                side_box(B, side, W, D, u0 + g, uc - ww / 2, 0, t, z0 + sh, z0 + sh + wh, wall, pv)
                side_box(B, side, W, D, uc + ww / 2, u1 - g, 0, t, z0 + sh, z0 + sh + wh, wall, pv)
                c = Vector((uc, -D / 2 if side == 'front' else D / 2, z0 + sh + wh / 2))
                if B.gone(c, 0.1): continue
                if shop and f == 0:
                    roll = B.R.uniform(0.15, 1.0)
                    side_box(B, side, W, D, uc - ww / 2, uc + ww / 2, 0.08, 0.14, z0 + sh + wh * (1 - roll), z0 + sh + wh, 'shutter', inner_mat=False)
                    if roll < 0.9: window(B, side, W, D, uc, ww, z0 + sh, wh * (1 - roll), t, 'broken')
                    continue
                st = pick_window(B)
                if st == 'fire': B.extra_scorch.append((c + Vector((0, 0, wh * 0.9)), 2.6, 0.8))
                window(B, side, W, D, uc, ww, z0 + sh, wh, t, st)
                if not door:
                    side_box(B, side, W, D, uc - ww / 2 - 0.1, uc + ww / 2 + 0.1, -0.14, 0.04, z0 + sh - 0.09, z0 + sh, 'concrete', inner_mat=False)
                    if kind != 'brick': side_box(B, side, W, D, uc - ww / 2 - 0.06, uc + ww / 2 + 0.06, -0.06, 0.02, z0 + sh + wh, z0 + sh + wh + 0.08, 'concrete', inner_mat=False)
                    if f > 0 and B.R.random() < 0.14:
                        ax = uc + ww / 2 + 0.12
                        side_box(B, side, W, D, ax, ax + 0.75, -0.55, 0.0, z0 + sh + 0.05, z0 + sh + 0.6, 'metal', inner_mat=False)
                        side_quad(B, side, W, D, ax + 0.06, ax + 0.69, -0.56, z0 + sh + 0.1, z0 + sh + 0.55, 'dark')
                if door and not B.gone(c + Vector((0, -0.7 if side == 'front' else 0.7, 0)), 0.1):
                    sgn = -1 if side == 'front' else 1
                    yb = D / 2 * sgn
                    B.box((u0 + 0.15, min(yb, yb + sgn * 1.15), z0 - 0.16), (u1 - 0.15, max(yb, yb + sgn * 1.15), z0), 'concrete')
                    B.box((u0 + 0.15, min(yb + sgn * 1.05, yb + sgn * 1.15), z0), (u1 - 0.15, max(yb + sgn * 1.05, yb + sgn * 1.15), z0 + 1.0), 'paint' if (i + f) % 4 == 1 else wall, pvar=pv * 0.95)
                    for ux in (u0 + 0.15, u1 - 0.23):
                        B.box((ux, min(yb, yb + sgn * 1.1), z0), (ux + 0.08, max(yb, yb + sgn * 1.1), z0 + 1.0), wall, pvar=pv * 0.95)
        # gable ends: solid panels with a few stairwell windows
        for side in ('left', 'right'):
            n = 3
            for k in range(n):
                u0 = -D / 2 + k * D / n; u1 = u0 + D / n
                if end_windows and k == 1:
                    uc = (u0 + u1) / 2; ww, sh, wh = 1.0, 1.0, 1.2
                    side_box(B, side, W, D, u0, u1, 0, t, z0, z0 + sh, wall)
                    side_box(B, side, W, D, u0, u1, 0, t, z0 + sh + wh, z0 + fh, wall)
                    side_box(B, side, W, D, u0, uc - ww / 2, 0, t, z0 + sh, z0 + sh + wh, wall)
                    side_box(B, side, W, D, uc + ww / 2, u1, 0, t, z0 + sh, z0 + sh + wh, wall)
                    window(B, side, W, D, uc, ww, z0 + sh, wh, t, pick_window(B))
                else:
                    side_box(B, side, W, D, u0 + (0.035 if kind == 'panel' else 0), u1 - (0.035 if kind == 'panel' else 0), 0, t, z0 + (0.04 if kind == 'panel' else 0), z0 + fh, wall, B.R.uniform(0.9, 1.05) if kind == 'panel' else 1.0)
        # interior: dark core + room partitions so windows read with depth
        z1 = z0 + fh - 0.22
        if W > 7 and D > 7:
            B.box((-W / 2 + 3.2, -D / 2 + 3.2, z0), (W / 2 - 3.2, D / 2 - 3.2, z1), 'interior')
        for i in range(2, bays - 1, 2):
            x = -W / 2 + i * bw
            for y0, y1 in ((-D / 2 + t, -D / 2 + 3.2), (D / 2 - 3.2, D / 2 - t)):
                B.box((x - 0.07, y0, z0), (x + 0.07, y1, z1), 'interior')
        slab_grid(B, W - 2 * t + 0.02, D - 2 * t + 0.02, bays, 3, z0 + fh, 0.22)
    # roof: parapet, cornice, lift housing, vents, antennas
    B.box((-W / 2 - 0.12, -D / 2 - 0.12, top - 0.05), (W / 2 + 0.12, D / 2 + 0.12, top + 0.12), 'concrete')
    for side in ('front', 'back', 'left', 'right'):
        L = W if side in ('front', 'back') else D
        for k in range(int(L // 2.4) + 1):
            u0 = -L / 2 + k * 2.4; u1 = min(L / 2, u0 + 2.4)
            if u1 - u0 > 0.1: side_box(B, side, W, D, u0, u1, 0, 0.22, top, top + 0.8, wall)
    for x, y, sx, sy, h in ((-W / 4, 0, 3.2, 3.6, 2.6), (W / 4, 0.5, 2.4, 2.4, 1.8)):
        B.box((x - sx / 2, y - sy / 2, top), (x + sx / 2, y + sy / 2, top + h), wall)
        B.box((x - sx / 2 - 0.1, y - sy / 2 - 0.1, top + h), (x + sx / 2 + 0.1, y + sy / 2 + 0.1, top + h + 0.15), 'concrete')
    for k in range(5):
        x, y = B.R.uniform(-W / 2 + 1, W / 2 - 1), B.R.uniform(-D / 2 + 1, D / 2 - 1)
        B.box((x - 0.3, y - 0.3, top), (x + 0.3, y + 0.3, top + 0.9), 'frame')
    for k in range(2):
        x, y = B.R.uniform(-W / 3, W / 3), B.R.uniform(-D / 4, D / 4); h = B.R.uniform(3, 6)
        B.box((x - 0.04, y - 0.04, top), (x + 0.04, y + 0.04, top + h), 'frame')
        B.box((x - 0.6, y - 0.03, top + h * 0.8), (x + 0.6, y + 0.03, top + h * 0.8 + 0.05), 'frame')
    # rain downpipes on the long facades
    for side, y in (('front', -D / 2 - 0.16), ('back', D / 2 + 0.16)):
        for i in range(0, bays + 1, 3):
            x = -W / 2 + i * bw + (0.12 if i == 0 else -0.12 if i == bays else 0)
            if not B.gone(Vector((x, y, top * 0.5)), 0.0): cyl(B, 0.09, 0.09, 0.3, top + 0.4, 8, 'metal', xf=Matrix.Translation((x, y, 0)))
    # roof clutter: water tank on stilts, vents, a billboard frame with neon trim on the bigger blocks
    tx, ty = W * 0.3, -D * 0.15
    if not B.gone(Vector((tx, ty, top + 3)), 0.0):
        for dx in (-0.9, 0.9):
            for dy in (-0.9, 0.9): B.box((tx + dx - 0.08, ty + dy - 0.08, top), (tx + dx + 0.08, ty + dy + 0.08, top + 2.2), 'metal')
        cyl(B, 1.3, 1.3, top + 2.2, top + 4.2, 12, 'paint', xf=Matrix.Translation((tx, ty, 0)))
    if floors >= 5 and not B.gone(Vector((-W * 0.2, 0, top + 4)), 0.0):
        bx0, bx1 = -W * 0.2 - 4, -W * 0.2 + 4
        for x in (bx0 + 0.5, bx1 - 0.5): B.box((x - 0.12, -0.12, top), (x + 0.12, 0.12, top + 6), 'metal')
        B.box((bx0, -0.08, top + 2.6), (bx1, 0.08, top + 6.2), 'paint')
        neon = B.R.choice(['neon_c', 'neon_r', 'neon_a'])
        for z in (top + 2.55, top + 6.25): B.box((bx0, -0.16, z - 0.05), (bx1, -0.08, z + 0.05), neon)
    # entrance canopies on the back (courtyard) side, shop sign band on shop blocks
    for i in range(1, bays, 3):
        uc = -W / 2 + (i + 0.5) * bw
        B.box((uc - 1.2, D / 2, plinth + 2.4), (uc + 1.2, D / 2 + 1.4, plinth + 2.6), 'concrete')
    if shop:
        for i in range(0, bays, 2):
            u0 = -W / 2 + i * bw + 0.3
            B.box((u0, -D / 2 - 0.25, plinth + 3.1), (u0 + bw * 2 - 0.6, -D / 2, plinth + 3.9), 'frame')
            neon = ['neon_c', 'neon_r', 'neon_a'][(i // 2) % 3]
            if not B.gone(Vector((u0 + bw, -D / 2, plinth + 3.5)), 0.0):
                B.box((u0 + 0.2, -D / 2 - 0.32, plinth + 3.25), (u0 + bw * 2 - 0.8, -D / 2 - 0.26, plinth + 3.33), neon, keep=True)
                B.box((u0 + 0.2, -D / 2 - 0.32, plinth + 3.67), (u0 + bw * 2 - 0.8, -D / 2 - 0.26, plinth + 3.75), neon, keep=True)
                # vertical blade sign
                B.box((u0 + 0.1, -D / 2 - 1.3, plinth + 4.2), (u0 + 0.25, -D / 2 - 0.1, plinth + 7.0), 'paint', keep=True)
                B.box((u0 + 0.06, -D / 2 - 1.34, plinth + 4.2), (u0 + 0.29, -D / 2 - 1.28, plinth + 7.0), neon, keep=True)
            xf = Matrix.Translation((0, -D / 2, plinth + 3.05)) @ Matrix.Rotation(-0.35, 4, 'X')
            B.box((u0, -1.6, -0.04), (u0 + bw * 2 - 0.6, 0, 0.04), 'shutter', xf=xf)
    for bc, br in blasts:
        if bc.z - br.z < 6 or True:
            gx = max(-W / 2, min(W / 2, bc.x)); gy = max(-D / 2, min(D / 2, bc.y))
            out = Vector((gx, gy, 0)); push = Vector((0 if abs(gx) < W / 2 - 0.1 else math.copysign(1, gx), 0 if abs(gy) < D / 2 - 0.1 else math.copysign(1, gy), 0))
            B.mound(out + push * br.x * 0.35, min(6.5, br.x * 0.75))
    return B

def build_tower(name, nu, nd, cell, floors, fh, blasts, seed):
    B = Builder(name, blasts, seed)
    W, D = nu * cell, nd * cell; plinth = 0.4
    top = plinth + floors * fh
    B.box((-W / 2 - 0.3, -D / 2 - 0.3, -1.5), (W / 2 + 0.3, D / 2 + 0.3, plinth), 'concrete', keep=True)
    # central lift/stair core, full height
    B.box((-2.6, -2.2, plinth), (2.6, 2.2, top + 3.0), 'concrete')
    for f in range(floors):
        z0 = plinth + f * fh
        for i in range(nu + 1):
            for j in range(nd + 1):
                x, y = -W / 2 + i * cell, -D / 2 + j * cell
                B.box((x - 0.32, y - 0.32, z0), (x + 0.32, y + 0.32, z0 + fh - 0.3), 'concrete')
        # edge beams
        for side in ('front', 'back', 'left', 'right'):
            L = W if side in ('front', 'back') else D; n = nu if side in ('front', 'back') else nd
            for k in range(n):
                u0 = -L / 2 + k * cell; u1 = u0 + cell; uc = (u0 + u1) / 2
                side_box(B, side, W, D, u0 + 0.32, u1 - 0.32, -0.05, 0.4, z0 + fh - 0.75, z0 + fh - 0.3, 'concrete', inner_mat=False)
                # surviving curtain wall on the lower floors, bare skeleton above
                if f < floors * 0.45 and B.R.random() < 0.75:
                    side_box(B, side, W, D, u0 + 0.32, u1 - 0.32, 0.05, 0.25, z0, z0 + 0.9, 'panel', inner_mat=False)
                    for m in range(2):
                        cu = u0 + 0.32 + (m + 0.5) * (cell - 0.64) / 2
                        window(B, side, W, D, cu, (cell - 0.64) / 2 - 0.05, z0 + 0.9, fh - 1.65, 0.45, pick_window(B))
        slab_grid(B, W + 0.4, D + 0.4, nu, nd, z0 + fh, 0.3)
    for bc, br in blasts:
        gx = max(-W / 2, min(W / 2, bc.x)); gy = max(-D / 2, min(D / 2, bc.y))
        B.mound(Vector((gx, gy, 0)) + Vector((gx, gy, 0)).normalized() * 3, min(7.0, br.x * 0.7))
    return B

# ---------------------------------------------------------------- variants
V = Vector
defs = [
    ('bld_block_a', lambda: build_block('bld_block_a', 'panel', 8, 3.2, 12, 9, 2.9,
        [(V((10.5, -6, 24)), V((7.5, 7, 8))), (V((-3.5, -6.5, 13)), V((3.2, 2.5, 3.0))), (V((-12, 3, 27.5)), V((5, 9, 3.2))),
         (V((4, 6.5, 8)), V((3.5, 2.2, 3.2))), (V((-13, -5, 6)), V((2.2, 2.5, 2.5)))], 11, balconies=True, end_windows=1)),
    ('bld_block_b', lambda: build_block('bld_block_b', 'brick', 6, 3.6, 11, 5, 3.3,
        [(V((-11, -1, 13)), V((6.5, 9, 9))), (V((6, 5.5, 16.5)), V((4, 3, 3))), (V((3, -5.5, 9)), V((2.6, 2, 2.4)))], 23, shop=True, end_windows=1)),
    ('bld_tower_c', lambda: build_tower('bld_tower_c', 5, 3, 4.6, 13, 3.4,
        [(V((7, -6, 44)), V((10, 9, 9))), (V((-11.5, 2, 26)), V((4, 6, 5))), (V((0, 7, 15)), V((3, 2, 3)))], 37)),
]

# ---------------------------------------------------------------- landmarks (refinery spire, tanks, pipe rack, overpass)
def cyl(B, r0, r1, z0, z1, segs, mat, xf=None, cap=True, a0=0.0, keep=True, pvar=1.0):
    """Tapered cylinder along local Z (optionally transformed); cylindrical UVs in metres."""
    bm = B.bm; M = xf or Matrix.Identity(4)
    if not keep and B.gone(M @ Vector((0, 0, (z0 + z1) / 2))): return
    lo, hi = [], []
    for i in range(segs):
        a = a0 + i / segs * math.tau
        lo.append(bm.verts.new(M @ Vector((math.cos(a) * r0, math.sin(a) * r0, z0))))
        hi.append(bm.verts.new(M @ Vector((math.cos(a) * r1, math.sin(a) * r1, z1))))
    t = 1.0 / TILE[ALIAS.get(mat, mat)]
    c = M @ Vector((0, 0, (z0 + z1) / 2)); scv = B.scorch_at(c)
    fs = []
    for i in range(segs):
        j = (i + 1) % segs
        f = bm.faces.new([lo[i], lo[j], hi[j], hi[i]]); fs.append(f)
        for l, (u, v) in zip(f.loops, ((i, z0), (i + 1, z0), (i + 1, z1), (i, z1))):
            l[B.uv].uv = (u / segs * math.tau * max(r0, r1) * t, v * t)
    if cap:
        for ring, z in ((lo, z0), (hi, z1)):
            f = bm.faces.new(ring if z == z1 else list(reversed(ring))); fs.append(f)
            for l in f.loops:
                p = l.vert.co; l[B.uv].uv = (p.x * t, p.y * t)
    for f in fs:
        f.material_index = SLOTS.index(ALIAS.get(mat, mat)); f[B.pv] = pvar; f[B.sc] = scv
    bmesh.ops.recalc_face_normals(bm, faces=fs)

def beam(B, p0, p1, w, mat, keep=True):
    """Square beam between two points."""
    p0, p1 = Vector(p0), Vector(p1); d = p1 - p0; L = d.length
    z = d.normalized(); x = z.cross(Vector((0, 0, 1)) if abs(z.z) < 0.95 else Vector((1, 0, 0))).normalized(); y = z.cross(x)
    M = Matrix((x, y, z)).transposed().to_4x4(); M.translation = p0
    B.box((-w / 2, -w / 2, 0), (w / 2, w / 2, L), mat, xf=M, keep=keep)

def ring(B, rin, rout, z0, z1, segs, mat):
    cyl(B, rout, rout, z0, z1, segs, mat, cap=False)
    cyl(B, rin, rin, z0, z1, segs, mat, cap=False)
    bm = B.bm; t = 1.0 / TILE[mat]
    for z, up in ((z1, True), (z0, False)):
        for i in range(segs):
            a, b = i / segs * math.tau, (i + 1) / segs * math.tau
            q = [Vector((math.cos(a) * rin, math.sin(a) * rin, z)), Vector((math.cos(a) * rout, math.sin(a) * rout, z)),
                 Vector((math.cos(b) * rout, math.sin(b) * rout, z)), Vector((math.cos(b) * rin, math.sin(b) * rin, z))]
            if not up: q.reverse()
            f = bm.faces.new([bm.verts.new(v) for v in q]); f.material_index = SLOTS.index(mat); f[B.pv] = 1.0; f[B.sc] = 0.0
            for l in f.loops: l[B.uv].uv = (l.vert.co.x * t, l.vert.co.y * t)

def build_spire(name, seed, H=110.0):
    B = Builder(name, [], seed)
    cyl(B, 16, 14.5, -3, 6, 6, 'concrete', a0=math.pi / 6)
    for k in range(6):  # buttress blocks on the plinth
        a = k / 6 * math.tau
        M = Matrix.Translation((math.cos(a) * 15, math.sin(a) * 15, 0)) @ Matrix.Rotation(a, 4, 'Z')
        B.box((-2.5, -1.6, -2), (2.5, 1.6, 9), 'concrete', xf=M, keep=True)
    secs = 8; sh = (H - 16) / secs
    rr = lambda z: 6.2 - 2.6 * min(1, max(0, (z - 6) / (H - 16)))
    for k in range(secs):
        z0 = 6 + k * sh; r0, r1 = rr(z0), rr(z0 + sh)
        cyl(B, r0, r1, z0, z0 + sh, 16, 'metal' if k % 2 else 'paint')
        cyl(B, r1 + 0.75, r1 + 0.75, z0 + sh - 0.45, z0 + sh + 0.45, 16, 'dark')
        for p in range(4):  # risers hugging the core
            a = math.pi / 4 + p * math.pi / 2
            M0 = Vector((math.cos(a) * (r0 + 1.3), math.sin(a) * (r0 + 1.3), z0)); M1 = Vector((math.cos(a) * (r1 + 1.3), math.sin(a) * (r1 + 1.3), z0 + sh))
            beam(B, M0, M1, 1.0, 'metal')
    legs = []
    for k in range(3):
        a = k / 3 * math.tau + math.pi / 2
        p0 = Vector((math.cos(a) * 19, math.sin(a) * 19, 4)); p1 = Vector((math.cos(a) * 7.2, math.sin(a) * 7.2, H * 0.68))
        beam(B, p0, p1, 1.6, 'paint'); legs.append((p0, p1))
    for lv in range(1, 6):
        t0, t1 = (lv - 1) / 6, lv / 6
        for k in range(3):
            (a0, a1), (b0, b1) = legs[k], legs[(k + 1) % 3]
            pa, pb = a0.lerp(a1, t1), b0.lerp(b1, t1)
            beam(B, pa, pb, 0.55, 'dark')
            beam(B, a0.lerp(a1, t0), pb, 0.4, 'dark'); beam(B, b0.lerp(b1, t0), pa, 0.4, 'dark')
    for zp in (H * 0.3, H * 0.58):
        r = rr(zp)
        ring(B, r, r + 5.5, zp - 0.5, zp, 16, 'metal')
        cyl(B, r + 5.5, r + 5.5, zp, zp + 1.1, 16, 'dark', cap=False)
        cyl(B, r + 0.1, r + 0.1, zp + 0.3, zp + 1.4, 16, 'fire', cap=False)  # lit gallery band
    cyl(B, 3.7, 6.8, H - 10, H - 4, 16, 'paint')
    cyl(B, 6.8, 6.4, H - 4, H - 2.5, 16, 'dark')
    cyl(B, 3.8, 3.8, H - 11.5, H - 10.3, 16, 'fire', cap=False)
    beam(B, (0, 0, H - 3), (0, 0, H + 16), 0.5, 'dark')
    B.box((-0.6, -0.6, H + 16), (0.6, 0.6, H + 17.2), 'beacon', keep=True)
    # pump houses and big trunk pipes leaving the base
    for k, a in enumerate((0.3, 2.4, 4.4)):
        M = Matrix.Translation((math.cos(a) * 24, math.sin(a) * 24, 0)) @ Matrix.Rotation(a, 4, 'Z')
        B.box((-5, -4, -1), (5, 4, 7), 'panel', xf=M, keep=True)
        B.box((-5.3, -4.3, 7), (5.3, 4.3, 7.4), 'concrete', xf=M, keep=True)
        P = Matrix.Translation((math.cos(a) * 13, math.sin(a) * 13, 3.2)) @ Matrix.Rotation(a, 4, 'Z') @ Matrix.Rotation(math.pi / 2, 4, 'Y')
        cyl(B, 1.1, 1.1, 0, 26 + k * 6, 12, 'metal', xf=P)
    return B

def build_tank(name, seed, r=9.0, h=13.0, broken=False):
    B = Builder(name, [], seed)
    cyl(B, r + 0.8, r + 0.8, -1.5, 0.6, 20, 'concrete')
    cyl(B, r, r, 0.6, h, 24, 'paint', cap=not broken)
    if not broken: cyl(B, r, 1.2, h, h + 2.2, 24, 'metal')
    else:
        cyl(B, r * 0.96, r * 0.96, 0.7, h - 0.3, 24, 'dark', cap=False)
        for k in range(6):
            a = B.R.uniform(0, math.tau)
            M = Matrix.Translation((math.cos(a) * r * 0.5, math.sin(a) * r * 0.5, h * 0.55)) @ Matrix.Rotation(a, 4, 'Z') @ Matrix.Rotation(B.R.uniform(0.4, 1.1), 4, 'X')
            B.box((-2.5, -0.06, 0), (2.5, 0.06, 4), 'metal', xf=M, keep=True)
    for z in (h * 0.33, h * 0.66, h - 0.3):
        cyl(B, r + 0.12, r + 0.12, z - 0.15, z + 0.15, 24, 'dark', cap=False)
    a = 0.4
    beam(B, (math.cos(a) * (r + 0.5), math.sin(a) * (r + 0.5), 0.6), (math.cos(a) * (r + 0.5), math.sin(a) * (r + 0.5), h + 1), 0.25, 'dark')
    P = Matrix.Translation((r - 0.5, 0, 2.2)) @ Matrix.Rotation(math.pi / 2, 4, 'Y')
    cyl(B, 0.6, 0.6, 0, 7, 10, 'metal', xf=P)
    return B

def build_piperack(name, seed, L=42.0):
    B = Builder(name, [], seed)
    for k in range(int(L // 6) + 1):
        x = -L / 2 + k * 6
        for y in (-2.2, 2.2):
            B.box((x - 0.25, y - 0.25, -1), (x + 0.25, y + 0.25, 7), 'paint', keep=True)
        B.box((x - 0.3, -2.6, 6.2), (x + 0.3, 2.6, 6.8), 'paint', keep=True)
        B.box((x - 0.3, -2.6, 3.6), (x + 0.3, 2.6, 4.0), 'paint', keep=True)
    for y, z, r, m in ((-1.4, 7.4, 0.6, 'metal'), (0.2, 7.3, 0.45, 'paint'), (1.5, 7.5, 0.7, 'metal'), (-1.2, 4.6, 0.5, 'metal'), (1.2, 4.5, 0.4, 'dark')):
        P = Matrix.Translation((-L / 2 - 1, y, z)) @ Matrix.Rotation(math.pi / 2, 4, 'Y')
        cyl(B, r, r, 0, L + 2, 10, m, xf=P)
    return B

def build_overpass(name, seed, L=120.0, spans=5, deck=15.0):
    W = 14.0; sp = L / spans
    B = Builder(name, [(Vector((-6, 0, deck)), Vector((4, 9, 3)))], seed)
    for k in range(spans):
        x0 = -L / 2 + k * sp; x1 = x0 + sp
        last = k == spans - 1
        M = None
        if last:  # collapsed end span: hinged at its inner end, tip resting on the ground
            ang = math.atan2(deck - 1.0, sp)
            M = Matrix.Translation((x0, 0, deck)) @ Matrix.Rotation(ang, 4, 'Y') @ Matrix.Translation((-x0, 0, -deck))
        B.box((x0 + 0.05, -W / 2, deck - 1.2), (x1 - 0.05, W / 2, deck), 'concrete', xf=M)
        for y in (-W / 2 + 0.3, W / 2 - 0.3):  # jersey parapets
            B.box((x0 + 0.05, y - 0.3, deck), (x1 - 0.05, y + 0.3, deck + 0.95), 'concrete', xf=M)
        for y in (-3.6, 3.6):  # box girders
            B.box((x0 + 0.05, y - 1.1, deck - 3.2), (x1 - 0.05, y + 1.1, deck - 1.2), 'concrete', xf=M)
        if k % 2 == 0 and not last:
            for y in (-W / 2 + 0.3, W / 2 - 0.3):
                beam(B, (x0 + sp / 2, y, deck + 0.9), (x0 + sp / 2, y, deck + 9), 0.22, 'dark')
                B.box((x0 + sp / 2 - 0.3, y - 1.6 * math.copysign(1, y), deck + 8.8), (x0 + sp / 2 + 0.3, y, deck + 9.1), 'dark')
        if last:
            tip = M @ Vector((x1, 0, deck))
            B.rebar(Vector((x0, -W / 2 + 1, deck - 0.6)), (-1, 0, 0), n=5, spread=5, length=(0.8, 2.0))
            B.mound(Vector((tip.x - 3, 0, 0)), 7.0)
    for k in range(1, spans):
        x = -L / 2 + k * sp
        B.box((x - 1.4, -1.6, -8), (x + 1.4, 1.6, deck - 3.6), 'concrete', keep=True)
        B.box((x - 1.6, -6.5, deck - 4.6), (x + 1.6, 6.5, deck - 3.2), 'concrete', keep=True)
    # end abutment on the intact side
    B.box((-L / 2 - 6, -W / 2 - 0.5, -8), (-L / 2 + 0.05, W / 2 + 0.5, deck), 'concrete', keep=True)
    return B

defs += [
    ('lm_spire', lambda: build_spire('lm_spire', 51)),
    ('lm_tank', lambda: build_tank('lm_tank', 61)),
    ('lm_tank_broken', lambda: build_tank('lm_tank_broken', 62, broken=True)),
    ('lm_piperack', lambda: build_piperack('lm_piperack', 71)),
    ('lm_overpass', lambda: build_overpass('lm_overpass', 81)),
]

def build_hall(name, seed, L=48.0, Wd=26.0, H=13.0):
    """Steel portal-frame factory hall: corrugated cladding, clerestory glazing, gable roof with torn sheets, loading
    doors, a brick chimney, external pipe run and a gantry crane beam inside."""
    B = Builder(name, [(Vector((10, 4, H + 2)), Vector((9, 8, 5))), (Vector((-17, -Wd / 2, 5)), Vector((4, 2, 4)))], seed)
    ridge = H + Wd * 0.22
    B.box((-L / 2 - 0.4, -Wd / 2 - 0.4, -1.5), (L / 2 + 0.4, Wd / 2 + 0.4, 0.35), 'concrete', keep=True)
    B.box((-L / 2 + 0.3, -Wd / 2 + 0.3, 0.35), (L / 2 - 0.3, Wd / 2 - 0.3, 0.4), 'dark', keep=True)
    n = int(L // 6)
    for k in range(n + 1):
        x = -L / 2 + k * L / n
        for y in (-Wd / 2, Wd / 2):
            B.box((x - 0.25, y - 0.25, 0.35), (x + 0.25, y + 0.25, H), 'paint')
        for sgn in (-1, 1):  # rafters to the ridge
            beam(B, (x, sgn * Wd / 2, H), (x, 0, ridge), 0.45, 'paint', keep=False)
        if 0 < k < n and k % 2 == 0:
            B.box((x - 0.2, -Wd / 2, H - 1.1), (x + 0.2, Wd / 2, H - 0.8), 'metal')  # tie beam
    for k in range(n):
        x0, x1 = -L / 2 + k * L / n + 0.25, -L / 2 + (k + 1) * L / n - 0.25
        for side in ('front', 'back'):
            side_box(B, side, L, Wd, x0, x1, -0.05, 0.12, 0.4, H * 0.62, 'corr', inner_mat=True)
            st = B.R.random()
            if st < 0.55:
                side_quad(B, side, L, Wd, x0 + 0.1, x1 - 0.1, 0.06, H * 0.64, H * 0.9, 'glass')
            side_box(B, side, L, Wd, x0, x1, -0.05, 0.12, H * 0.9, H, 'corr', inner_mat=True)
            for m in range(1, 4):  # glazing bars
                xm = x0 + (x1 - x0) * m / 4
                side_box(B, side, L, Wd, xm - 0.05, xm + 0.05, -0.02, 0.06, H * 0.62, H * 0.9, 'metal', inner_mat=False)
        # roof sheets, some torn away
        for sgn in (-1, 1):
            if B.R.random() < 0.18: continue
            p0 = Vector((x0, sgn * (Wd / 2 + 0.6), H - 0.15)); p1 = Vector((x0, 0, ridge + 0.1))
            d = p1 - p0; ang = math.atan2(d.z, abs(d.y)) * (-sgn)
            M = Matrix.Translation(((x0 + x1) / 2, (p0.y + p1.y) / 2, (p0.z + p1.z) / 2)) @ Matrix.Rotation(ang, 4, 'X')
            B.box((-(x1 - x0) / 2 - 0.25, -d.length / 2, -0.06), ((x1 - x0) / 2 + 0.25, d.length / 2, 0.06), 'corr', xf=M)
    # gable ends with big rolling doors
    for side in ('left', 'right'):
        for k in range(4):
            u0 = -Wd / 2 + k * Wd / 4; u1 = u0 + Wd / 4
            if k in (1, 2):
                side_box(B, side, L, Wd, u0, u1, -0.05, 0.12, 7.0, H, 'corr', inner_mat=True)
                side_box(B, side, L, Wd, u0 + 0.1, u1 - 0.1, 0.2, 0.3, 0.4 + (7.0 - 0.4) * B.R.uniform(0.3, 1.0), 7.0, 'shutter', inner_mat=False)
            else:
                side_box(B, side, L, Wd, u0, u1, -0.05, 0.12, 0.4, H, 'corr', inner_mat=True)
        x = -L / 2 if side == 'left' else L / 2
        for k in range(6):  # gable triangle infill
            z0 = H + k * (ridge - H) / 6; w = Wd / 2 * (1 - k / 6)
            B.box((x - 0.06, -w, z0), (x + 0.06, w, z0 + (ridge - H) / 6), 'corr')
    # brick chimney, pipe run, gantry crane beam
    cx, cy = L / 2 + 4, Wd / 2 - 3
    cyl(B, 2.0, 1.4, -1, H + 16, 14, 'brick', xf=Matrix.Translation((cx, cy, 0)))
    for z in (H + 6, H + 12): cyl(B, 1.75, 1.55, z, z + 0.5, 14, 'metal', xf=Matrix.Translation((cx, cy, 0)))
    for y, r in ((-Wd / 2 - 1.2, 0.5), (-Wd / 2 - 2.2, 0.35)):
        P = Matrix.Translation((-L / 2, y, 5.5)) @ Matrix.Rotation(math.pi / 2, 4, 'Y')
        cyl(B, r, r, 0, L + 6, 10, 'metal', xf=P)
    for k in range(0, n + 1, 2):
        x = -L / 2 + k * L / n
        B.box((x - 0.15, -Wd / 2 - 2.6, 0.35), (x + 0.15, -Wd / 2 - 0.8, 0.6), 'concrete')
        B.box((x - 0.1, -Wd / 2 - 2.5, 0.6), (x + 0.1, -Wd / 2 - 0.9, 6.2), 'metal')
    B.box((-L / 2 + 1, -0.6, H - 2.6), (L / 2 - 1, 0.6, H - 1.8), 'paint')
    B.box((-4, -Wd / 2 + 1, H - 3.2), (-2.5, Wd / 2 - 1, H - 2.6), 'paint')
    for bc, br in B.blasts:
        B.mound(Vector((bc.x, max(-Wd / 2, min(Wd / 2, bc.y)), 0)), 4.5)
    return B

defs += [
    ('bld_block_c', lambda: build_block('bld_block_c', 'plaster', 5, 3.3, 16, 12, 2.9,
        [(V((-6, -8, 31)), V((6, 6, 7))), (V((7, 8, 14)), V((3, 3, 3)))], 91, balconies=True, end_windows=1)),
    ('bld_shops', lambda: build_block('bld_shops', 'plaster', 8, 4.0, 10, 2, 3.4,
        [(V((13, -2, 6)), V((5, 7, 5)))], 93, shop=True)),
    ('lm_hall', lambda: build_hall('lm_hall', 95)),
]

prefs = bpy.context.preferences.addons['cycles'].preferences
try:
    prefs.compute_device_type = 'ONEAPI'; prefs.refresh_devices()
    for d in prefs.devices: d.use = True
    sc.cycles.device = 'GPU'
except Exception as e:
    print('GPU setup failed, CPU bake', e)
sc.render.engine = 'CYCLES'; sc.cycles.samples = 24

def grime_material():
    m = bpy.data.materials.new('grime_bake'); m.use_nodes = True
    nt = m.node_tree; N = nt.nodes; L = nt.links
    for n in list(N): N.remove(n)
    out = N.new('ShaderNodeOutputMaterial'); em = N.new('ShaderNodeEmission')
    ao = N.new('ShaderNodeAmbientOcclusion'); ao.samples = 24; ao.inputs['Distance'].default_value = 1.6
    geo = N.new('ShaderNodeNewGeometry')
    def math_(op, a, b=None, v=None):
        n = N.new('ShaderNodeMath'); n.operation = op
        L.new(a, n.inputs[0])
        if b is not None: L.new(b, n.inputs[1])
        elif v is not None: n.inputs[1].default_value = v
        return n.outputs[0]
    def remap(a, f0, f1, t0, t1):
        n = N.new('ShaderNodeMapRange'); n.clamp = True
        L.new(a, n.inputs['Value']); n.inputs['From Min'].default_value = f0; n.inputs['From Max'].default_value = f1
        n.inputs['To Min'].default_value = t0; n.inputs['To Max'].default_value = t1
        return n.outputs['Result']
    # vertical rain streaks: noise stretched along Z
    vm = N.new('ShaderNodeVectorMath'); vm.operation = 'MULTIPLY'; L.new(geo.outputs['Position'], vm.inputs[0]); vm.inputs[1].default_value = (1.4, 1.4, 0.09)
    nz = N.new('ShaderNodeTexNoise'); nz.inputs['Scale'].default_value = 3.0; nz.inputs['Detail'].default_value = 6.0
    L.new(vm.outputs[0], nz.inputs['Vector'])
    sep = N.new('ShaderNodeSeparateXYZ'); L.new(geo.outputs['Position'], sep.inputs[0])
    a_pv = N.new('ShaderNodeAttribute'); a_pv.attribute_type = 'GEOMETRY'; a_pv.attribute_name = 'pvar'
    a_sc = N.new('ShaderNodeAttribute'); a_sc.attribute_type = 'GEOMETRY'; a_sc.attribute_name = 'scorch'
    f = remap(ao.outputs['AO'], 0, 1, 0.22, 1.0)
    f = math_('MULTIPLY', f, remap(nz.outputs['Fac'], 0.38, 0.72, 0.68, 1.0))
    f = math_('MULTIPLY', f, remap(sep.outputs['Z'], -0.5, 3.5, 0.62, 1.0))
    f = math_('MULTIPLY', f, remap(a_sc.outputs['Fac'], 0, 1, 1.0, 0.14))
    f = math_('MULTIPLY', f, a_pv.outputs['Fac'])
    L.new(f, em.inputs['Color']); L.new(em.outputs[0], out.inputs['Surface'])
    return m

gltf_group = bpy.data.node_groups.new('glTF Material Output', 'ShaderNodeTree')
gltf_group.interface.new_socket('Occlusion', in_out='INPUT', socket_type='NodeSocketFloat')
grime = grime_material()
objs = []
for name, fn in defs:
    B = fn()
    mats = {}
    for s, bm in BASE.items():
        m = bm.copy(); m.name = f'{name}_{s}'; mats[s] = m
    o = B.finish(mats)
    tris = sum(len(p.vertices) - 2 for p in o.data.polygons)
    print(name, 'tris', tris, 'dims', tuple(round(v, 1) for v in o.dimensions))
    # lightmap UVs
    lm = o.data.uv_layers.new(name='lightmap')
    o.data.uv_layers.active = lm
    bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.0015, area_weight=0.0, scale_to_bounds=True)
    bpy.ops.object.mode_set(mode='OBJECT')
    img = bpy.data.images.new(f'{name}_dirt', BAKE_SIZE, BAKE_SIZE, alpha=False)
    img.generated_color = (1, 1, 1, 1)
    if BAKE:
        bo = o.copy(); bo.data = o.data.copy(); sc.collection.objects.link(bo)
        bo.data.materials.clear(); bo.data.materials.append(grime)
        nt = grime.node_tree
        tn = nt.nodes.get('bake_target') or nt.nodes.new('ShaderNodeTexImage'); tn.name = 'bake_target'; tn.image = img
        nt.nodes.active = tn
        for x in sc.objects: x.hide_render = x is not bo
        bpy.ops.object.select_all(action='DESELECT'); bo.select_set(True); bpy.context.view_layer.objects.active = bo
        sc.render.bake.margin = 6
        bpy.ops.object.bake(type='EMIT', margin=6)
        img.filepath_raw = f'{OUT}/bake/{name}_dirt.png'; img.file_format = 'PNG'; img.save()
        bpy.data.objects.remove(bo); 
        for x in sc.objects: x.hide_render = False
    else:
        p = f'{OUT}/bake/{name}_dirt.png'
        if os.path.exists(p): img = bpy.data.images.load(p)
    o.data.uv_layers.active = o.data.uv_layers['UVMap']
    o.data.uv_layers['UVMap'].active_render = True
    # wire the baked grime as glTF occlusion on the lightmap UV set
    for m in mats.values():
        nt = m.node_tree
        uvn = nt.nodes.new('ShaderNodeUVMap'); uvn.uv_map = 'lightmap'
        tn = nt.nodes.new('ShaderNodeTexImage'); tn.image = img; img.colorspace_settings.name = 'Non-Color'
        nt.links.new(uvn.outputs['UV'], tn.inputs['Vector'])
        sp = nt.nodes.new('ShaderNodeSeparateColor'); nt.links.new(tn.outputs['Color'], sp.inputs['Color'])
        gn = nt.nodes.new('ShaderNodeGroup'); gn.node_tree = gltf_group
        nt.links.new(sp.outputs['Red'], gn.inputs['Occlusion'])
    objs.append(o)

bpy.ops.object.select_all(action='DESELECT')
for o in objs: o.select_set(True)
bpy.ops.export_scene.gltf(filepath=f'{OUT}/buildings.glb', export_format='GLB', use_selection=True, export_apply=True,
                          export_texcoords=True, export_normals=True, export_attributes=False, export_image_format='AUTO')
for i, o in enumerate(objs): o.location.x = i * 60
bpy.ops.wm.save_as_mainfile(filepath=f'{OUT}/buildings_work.blend')
print('done', [o.name for o in objs])
