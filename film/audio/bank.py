"""The instruments: Logic's own samples, read in place, corrected in pitch and aligned to their attack. Note numbers: 60 = middle C."""
import os, re, glob, hashlib, functools
import numpy as np
import caf, exs
from dsp import *
LOGIC = '/Library/Application Support/Logic/'
CACHE = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../demo/.ad/film3d/audio/cache/'); os.makedirs(CACHE, exist_ok=True)
REPORT = {}   # (instrument, note) -> (cents off before correction, clarity, correction applied)

_mem = {}
def cached(key, make):                                                            # in memory only: reading a note takes milliseconds, the disk is nearly full
    if key not in _mem: _mem[key] = make().astype(np.float32)
    return _mem[key]

@functools.lru_cache(None)
def table(p): return exs.parse(LOGIC + 'Sampler Instruments/' + p)

def piece(path, start, n, rate=44100, semis=0.):
    def make():
        x, r = caf.read(path, start, n); return resample(x, r, semis)
    return cached(f'{path}|{start}|{n}|{semis:.4f}', make)

class Sound:
    __slots__ = ('x', 'on')
    def __init__(s, x, on): s.x, s.on = x, on

PIANO = 'z_Internal/Studio Piano/Studio Grand Piano (One Mic).exs'
@functools.lru_cache(None)
def piano(note, vel, secs=6.0):
    z, g, s = table(PIANO)
    c = [a for a in z if a['group'] == 3 and a['lo'] <= note <= a['hi'] and a['vlo'] <= vel <= a['vhi']][0]; q = s[c['sample']]
    x = piece(q['path'] + '/' + q['file'], c['start'], min(c['end'] - c['start'], int(secs * 44100)), semis=note - c['root'])
    return Sound(x, onset(x))

BASS = 'z_Internal/Studio Bass/Classic Bass Finger.exs'
@functools.lru_cache(None)
def bass_zones(art):
    z, g, s = table(BASS); i = [q['name'] for q in g].index(art); d = {}
    for a in z:
        if a['group'] == i: d.setdefault(a['root'], []).append(a)
    return d

KITS = '03 Drums & Percussion/04 Drum Kit Designer/Drum Kit Designer/Stereo v2/%s Kit v2.exs'
@functools.lru_cache(None)
def drum(kit, grp, note, layer, secs=2.5):
    """layer 0..1 chooses the velocity layer; the level is set by the caller, so every layer is normalised to its peak."""
    z, g, s = table(KITS % kit)
    a = sorted([q for q in z if q['lo'] == note and g[q['group']]['name'].startswith(f'{kit}:{grp}')], key=lambda q: q['vlo'])
    c = a[min(len(a) - 1, int(layer * len(a)))]; q = s[c['sample']]
    x = piece(q['path'] + '/' + q['file'], c['start'], min(c['end'] - c['start'], int(secs * 44100)))
    x = fade(np.array(x) / np.abs(x).max(), 0, .05); return Sound(x, onset(x, -14, .2))

@functools.lru_cache(None)
def shaker(kind, layer):
    z, g, s = table('03 Drums & Percussion/04 Drum Kit Designer/Drum Kit Designer Shaker/Stereo/AP v1 Shaker.exs')
    a = sorted([q for q in z if g[q['group']]['name'] == f'Shaker:Shaker:{kind} tempo140:' ], key=lambda q: q['vlo'])
    c = a[min(len(a) - 1, int(layer * len(a)))]; q = s[0]
    x, r = caf.read(q['path'] + '/' + q['file'], c['start'], c['end'] - c['start']); x = resample(x, r)
    return Sound(fade(x / np.abs(x).max(), .001, .02), int(np.argmax(np.abs(lp(np.abs(x), 60)).max(1))))

@functools.lru_cache(None)
def one(path, semis=0., secs=None, db=-14):
    """A single sample file below Logic's folder."""
    p = LOGIC + path if not path.startswith('/') else path
    if not os.path.exists(p): raise IOError(p)
    x = piece(p, 0, int(secs * 44100) if secs else None, semis=semis); x = np.array(x) / max(1e-6, np.abs(x).max()); return Sound(x, onset(x, db, .5))
def kit(path, **k):
    m = glob.glob(LOGIC + 'Ultrabeat Samples/Drum Machine Designer/*/' + glob.escape(path) + '.aif') + glob.glob(LOGIC + 'EXS Factory Samples/03 Drums & Percussion/*/*/' + glob.escape(path) + '.aif')
    return one(m[0], **k)

NAMES = {'C': 0, 'C#': 1, 'D': 2, 'D#': 3, 'Eb': 3, 'E': 4, 'F': 5, 'F#': 6, 'G': 7, 'G#': 8, 'A': 9, 'A#': 10, 'B': 11}
@functools.lru_cache(None)
def multi(folder, octave=2, take=''):
    """Multisample folder -> {root: file}. Names like 'Celestial F#3'; octave: what to add so that C3 = 60 (octave 2: C3 = (3+2)*12)."""
    p = folder if folder.startswith('/') else LOGIC + 'Alchemy Samples/' + folder; d = {}
    for f in sorted(glob.glob(glob.escape(p) + '/*')):
        m = re.search(r'([A-G](?:#|b)?)(-?\d)\.(wav|aif)$', f)
        if m and take in os.path.basename(f) and m[1] in NAMES: d[(int(m[2]) + octave) * 12 + NAMES[m[1]]] = f
    return d
@functools.lru_cache(None)
def tone(folder, note, octave=2, take='', secs=None, tune=True, t0=.08):
    d = multi(folder, octave, take); root = min(d, key=lambda r: (abs(r - note), r < note)); cor = correction(folder, root, octave, take, t0) if tune else 0.
    x = piece(d[root], 0, int(secs * 44100) if secs else None, semis=round(note - root - cor, 3)); x = np.array(x); x /= max(1e-6, np.abs(x).max())
    return Sound(x, onset(x, -14, .5))
@functools.lru_cache(None)
def correction(folder, root, octave, take, t0=.08):
    """what the sample is off by, in semitones. Measured after the attack: a hard pluck starts sharp and noisy and would mislead"""
    x, r = caf.read(multi(folder, octave, take)[root]); x = resample(x, r); x = x[onset(x, -14):]; long = len(x) > T(1.1)
    p, c = pitch(x, root, .3, .7) if long else pitch(x, root, t0); z = x[T(.1):T(1.1)].mean(1); f0 = 440 * 2 ** ((root - 69) / 12); n = 1 << 18
    F = np.abs(np.fft.rfft(z * np.hanning(len(z)), n)); f = np.fft.rfftfreq(n, 1 / SR); k = (f > f0 * .93) & (f < f0 * 1.07); q = 69 + 12 * np.log2(f[k][np.argmax(F[k])] / 440) - root      # the same from the spectrum
    off = p - root; use = off if c > .9 and abs(off) < .6 and abs(off - q) < .12 else 0.; REPORT[(folder.split('/')[-1] + ' ' + take, root)] = (off * 100, c, use * 100); return use
