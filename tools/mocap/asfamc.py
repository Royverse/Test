"""CMU motion capture (ASF skeleton + AMC frames) to joint positions in metres, Y up.

The CMU Graphics Lab Motion Capture Database (mocap.cs.cmu.edu) records each subject's skeleton in an ASF file and
each take as AMC frames at 120 fps. A bone's `direction` and `axis` are given at rest in world space; a frame gives
each bone's local rotation about that axis. Forward kinematics, as in the ASF/AMC spec:

    M_bone = M_parent . C . R(frame) . C^-1,   end = start + length . M_bone . direction

where C is the bone's `axis` rotation (XYZ Euler, degrees) and R the frame's rotation over the bone's dofs.
"""
import numpy as np

INCH = 0.0254


def _rx(a):
    c, s = np.cos(a), np.sin(a)
    return np.array([[1, 0, 0], [0, c, -s], [0, s, c]])


def _ry(a):
    c, s = np.cos(a), np.sin(a)
    return np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])


def _rz(a):
    c, s = np.cos(a), np.sin(a)
    return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])


def euler_xyz(x, y, z):
    """ASF 'XYZ' axis order: rotate about X, then Y, then Z (fixed axes): Rz . Ry . Rx"""
    return _rz(z) @ _ry(y) @ _rx(x)


class Bone:
    def __init__(self):
        self.name = ''
        self.direction = np.zeros(3)
        self.length = 0.0
        self.axis = np.zeros(3)
        self.dof = []
        self.children = []
        self.C = np.eye(3)
        self.Cinv = np.eye(3)


def parse_asf(path):
    lines = open(path, encoding='latin-1').read().splitlines()
    bones = {}
    scale = 1.0
    root_order = ['tx', 'ty', 'tz', 'rx', 'ry', 'rz']
    i = 0
    section = None
    cur = None
    while i < len(lines):
        ln = lines[i].strip()
        i += 1
        if not ln or ln.startswith('#'):
            continue
        if ln.startswith(':'):
            section = ln.split()[0]
            continue
        t = ln.split()
        if section == ':units' and t[0] == 'length':
            scale = float(t[1])
        elif section == ':root' and t[0] == 'order':
            root_order = [x.lower() for x in t[1:]]
        elif section == ':bonedata':
            if t[0] == 'begin':
                cur = Bone()
            elif t[0] == 'end':
                cur.C = euler_xyz(*np.deg2rad(cur.axis))
                cur.Cinv = cur.C.T
                bones[cur.name] = cur
            elif t[0] == 'name':
                cur.name = t[1]
            elif t[0] == 'direction':
                cur.direction = np.array([float(x) for x in t[1:4]])
            elif t[0] == 'length':
                cur.length = float(t[1])
            elif t[0] == 'axis':
                cur.axis = np.array([float(x) for x in t[1:4]])
            elif t[0] == 'dof':
                cur.dof = [x.lower() for x in t[1:]]
        elif section == ':hierarchy':
            if t[0] in ('begin', 'end'):
                continue
            parent = t[0]
            if parent == 'root':
                bones.setdefault('root', Bone()).name = 'root'
            bones[parent].children += t[1:]
    # positions: ASF length units are scaled so that value / scale is inches
    unit = INCH / scale
    for b in bones.values():
        b.length *= unit
    return {'bones': bones, 'root_order': root_order, 'unit': unit}


def parse_amc(path):
    frames = []
    cur = None
    for ln in open(path, encoding='latin-1'):
        t = ln.split()
        if not t or t[0].startswith('#') or t[0].startswith(':'):
            continue
        if len(t) == 1 and t[0].isdigit():
            cur = {}
            frames.append(cur)
            continue
        if cur is not None:
            cur[t[0]] = [float(x) for x in t[1:]]
    return frames


def fk(skel, frame):
    """joint end positions (metres, CMU world: Y up) of every bone for one AMC frame; 'root' is the pelvis"""
    bones = skel['bones']
    unit = skel['unit']
    order = skel['root_order']
    vals = dict(zip(order, frame['root']))
    pos = {'root': np.array([vals.get('tx', 0), vals.get('ty', 0), vals.get('tz', 0)]) * unit}
    rot = {'root': euler_xyz(*np.deg2rad([vals.get('rx', 0), vals.get('ry', 0), vals.get('rz', 0)]))}
    stack = [('root', c) for c in bones['root'].children]
    while stack:
        parent, name = stack.pop()
        b = bones[name]
        r = np.zeros(3)
        if name in frame:
            for d, v in zip(b.dof, frame[name]):
                r['xyz'.index(d[1])] = v
        M = rot[parent] @ b.C @ euler_xyz(*np.deg2rad(r)) @ b.Cinv
        rot[name] = M
        pos[name] = pos[parent] + b.length * (M @ b.direction)
        stack += [(name, c) for c in b.children]
    return pos


def take(asf_path, amc_path):
    """every frame of a take as {joint: (n, 3) array}"""
    skel = parse_asf(asf_path)
    frames = parse_amc(amc_path)
    out = {}
    for f in frames:
        p = fk(skel, f)
        for k, v in p.items():
            out.setdefault(k, []).append(v)
    return {k: np.array(v) for k, v in out.items()}
