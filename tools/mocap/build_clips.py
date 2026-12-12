"""Strike clips from the CMU motion capture database, retargeted to Vela: `npm run clips`.

Each clip is a window of a real take around one strike's moment of contact. It is turned into Vela's model space
(+Z toward the opponent, +X her lead side, +Y up), scaled by leg length, resampled to 60 fps and written to
src/render/clips.gen.json. The animator (src/render/clip.ts) time-warps a clip onto a move's frame data and bends
the striking limb onto the move's hitbox, so the sim still decides where and when every strike lands.

The data used in this project was obtained from mocap.cs.cmu.edu.
The database was created with funding from NSF EIA-0196217.
"""
import json
import os
import sys
import urllib.request

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from asfamc import take  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
RAW = os.path.join(ROOT, 'build', 'mocap')
OUT = os.path.join(ROOT, 'src', 'render', 'clips.gen.json')
URL = 'http://mocap.cs.cmu.edu/subjects/{s}/{f}'

LEG = 0.42 + 0.417  # Vela's thigh + shin (vela_rig.json)
ROOT_UP = 0.03  # her root joint sits this far above the line between her hip joints

# name: (take, contact frame at 120 fps, the limb in the take, seconds before contact, seconds after)
CLIPS = {
    'jab': ('14_01', 995, 'handL', 0.30, 0.25),  # boxing: the lead hand, stepping in
    'cross': ('14_01', 2607, 'handR', 0.40, 0.36),  # boxing: the rear straight, hips turning over
    'lunge': ('13_17', 237, 'handR', 0.50, 0.45),  # a long cross with the front foot stepping in
    'kickLow': ('144_05', 1638, 'footR', 0.45, 0.45),  # a low front kick
    'kickMid': ('144_05', 2057, 'footR', 0.50, 0.50),  # a front kick to the body
    'round': ('143_24', 293, 'footL', 0.50, 0.50),  # a rear-leg turning kick from the other stance (mirrored)
}
# clips to mirror (sides swapped, X flipped): for a take thrown from the other stance than Vela's (left side forward)
MIRROR = {'round'}

SIDES = ('l', 'r')
TIP = {'hand': 'radius', 'foot': 'tibia'}  # the wrist and the ankle are the ends of these bones


def fetch(name):
    subj = name.split('_')[0]
    os.makedirs(RAW, exist_ok=True)
    for f in (f'{subj}.asf', f'{name}.amc'):
        p = os.path.join(RAW, f)
        if not os.path.exists(p):
            print('  fetching', f)
            urllib.request.urlretrieve(URL.format(s=subj, f=f), p)
    return os.path.join(RAW, f'{subj}.asf'), os.path.join(RAW, f'{name}.amc')


def ortho(a, b):
    """the frame whose x is a and whose y is b made perpendicular to it; columns x, y, z"""
    x = a / np.linalg.norm(a)
    y = b - x * np.dot(b, x)
    y /= np.linalg.norm(y)
    return np.stack([x, y, np.cross(x, y)], axis=1)


def euler_yxz(R):
    """three.js Euler 'YXZ' (pitch about X, yaw about Y, roll about Z) of a rotation matrix"""
    x = np.arcsin(-np.clip(R[1, 2], -1, 1))
    if abs(R[1, 2]) < 0.9999999:
        y = np.arctan2(R[0, 2], R[2, 2])
        z = np.arctan2(R[1, 0], R[1, 1])
    else:
        y = np.arctan2(-R[2, 0], R[0, 0])
        z = 0.0
    return np.array([x, y, z])


def half(R):
    """the rotation half way to R (axis-angle)"""
    a = np.arccos(np.clip((np.trace(R) - 1) / 2, -1, 1))
    if a < 1e-6:
        return np.eye(3)
    k = np.array([R[2, 1] - R[1, 2], R[0, 2] - R[2, 0], R[1, 0] - R[0, 1]]) / (2 * np.sin(a))
    K = np.array([[0, -k[2], k[1]], [k[2], 0, -k[0]], [-k[1], k[0], 0]])
    h = a / 2
    return np.eye(3) + np.sin(h) * K + (1 - np.cos(h)) * K @ K


def build(name, spec):
    tk, contact, limb, pre, post = spec
    d = take(*fetch(tk))
    want = limb[:4]
    lim_side = 'l' if limb.endswith('L') else 'r'
    floor = min(d['ltoes'][:, 1].min(), d['rtoes'][:, 1].min())
    leg = np.linalg.norm(d['lfemur'][0] - d['lhipjoint'][0]) + np.linalg.norm(d['ltibia'][0] - d['lfemur'][0])
    s = LEG / leg
    # 120 -> 60 fps, keeping the frame of contact
    a, b = contact - int(round(pre * 120)), contact + int(round(post * 120))
    a += (contact - a) % 2
    idx = np.arange(a, b + 1, 2)
    ci = int(np.where(idx == contact)[0][0])
    tip = d[lim_side + TIP[want]]
    # the strike's line: from between the hips to the striking limb at contact, level
    mid = (d['lhipjoint'] + d['rhipjoint']) / 2
    fwd = tip[contact] - mid[contact]
    fwd[1] = 0
    fwd /= np.linalg.norm(fwd)
    up = np.array([0.0, 1.0, 0.0])
    left = np.cross(up, fwd)
    o = mid[idx[0]].copy()
    o[1] = floor

    def to_model(p):
        q = p - o
        return np.stack([q @ left, q @ up, q @ fwd], axis=-1) * s

    J = {k: to_model(v[idx]) for k, v in d.items()}
    # Vela leads with her left side (+X). A take whose striking limb is on the other side than the move wants is
    # mirrored: the sides swap and X flips.
    mirror = name in MIRROR
    if mirror:
        Jm = {}
        for k, v in J.items():
            v = v * np.array([-1, 1, 1])
            k2 = ('r' + k[1:]) if k[0] == 'l' and k not in ('lowerback', 'lowerneck') else (('l' + k[1:]) if k[0] == 'r' and k != 'root' else k)
            Jm[k2] = v
        J = Jm
    side = {'L': 'l', 'R': 'r'}
    n = len(idx)
    out = {k: [] for k in ('root', 'hips', 'spine', 'chest', 'shoulderL', 'shoulderR', 'wristL', 'wristR', 'elbowL', 'elbowR', 'ankleL', 'ankleR', 'kneeL', 'kneeR', 'footL', 'footR')}
    prev = None
    for i in range(n):
        hipL, hipR = J['lhipjoint'][i], J['rhipjoint'][i]
        Rh = ortho(hipL - hipR, J['lowerback'][i] - (hipL + hipR) / 2)
        Rc = ortho(J['lclavicle'][i] - J['rclavicle'][i], J['lowerneck'][i] - J['upperback'][i])
        # our root sits ROOT_UP above the middle of the hip joints, in the pelvis' own up
        out['root'].append((hipL + hipR) / 2 + Rh[:, 1] * ROOT_UP)
        Rrel = Rh.T @ Rc
        Rs = half(Rrel)
        e = [euler_yxz(Rh), euler_yxz(Rs), euler_yxz(Rs.T @ Rrel)]
        if prev is not None:  # keep the yaw continuous through spins
            for j in range(3):
                e[j][1] = prev[j][1] + (e[j][1] - prev[j][1] + np.pi) % (2 * np.pi) - np.pi
        prev = e
        out['hips'].append(e[0])
        out['spine'].append(e[1])
        out['chest'].append(e[2])
        for S, c in side.items():
            sh, el, wr = J[c + 'clavicle'][i], J[c + 'humerus'][i], J[c + 'radius'][i]
            hp, kn, an, ball = J[c + 'hipjoint'][i], J[c + 'femur'][i], J[c + 'tibia'][i], J[c + 'foot'][i]
            pole_e = el - (sh + wr) / 2
            pole_k = kn - (hp + an) / 2
            out['shoulder' + S].append(sh)
            out['wrist' + S].append(wr)
            out['elbow' + S].append(pole_e / (np.linalg.norm(pole_e) + 1e-9))
            out['ankle' + S].append(an)
            out['knee' + S].append(pole_k / (np.linalg.norm(pole_k) + 1e-9))
            fd = ball - an
            fd /= np.linalg.norm(fd)
            out['foot' + S].append(np.array([np.arctan2(fd[0], fd[2]), np.arcsin(-np.clip(fd[1], -1, 1))]))
    clip = {'limb': limb if not mirror else (limb[:-1] + ('R' if limb[-1] == 'L' else 'L')), 'n': n, 'contact': ci,
            'source': f'CMU {tk} frame {contact}' + (' (mirrored)' if mirror else '')}
    for k, v in out.items():
        clip[k] = [round(float(x), 3) for x in np.array(v).reshape(-1)]
    return clip


def main():
    only = sys.argv[1:]
    data = {'fps': 60, 'credit': 'mocap.cs.cmu.edu (NSF EIA-0196217)', 'clips': {}}
    if only and os.path.exists(OUT):
        data = json.load(open(OUT))
    for name, spec in CLIPS.items():
        if only and name not in only:
            continue
        print('clip', name, spec[0])
        data['clips'][name] = build(name, spec)
    with open(OUT, 'w') as f:
        json.dump(data, f, separators=(',', ':'))
    print('wrote', OUT, os.path.getsize(OUT), 'bytes')


if __name__ == '__main__':
    main()
