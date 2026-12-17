"""The music of the film, 0 to 240 s. Played on Logic's sampled piano, electric bass, drum kits, steel string guitar, electric piano and pads.
D major, 120 bpm (montage 140, planned list 133.3). The motif is A4 D5 F#5 E5 (one note per goal at 0.5 1.5 2.5 3.5); its end, D5, is only heard at 82 and at the close."""
import numpy as np
from bank import *
from dsp import *
LEN = T(240); GTR = '/Library/Application Support/GarageBand/Instrument Library/Sampler/Sampler Files/Steel String Acoustic Guitar'
STEMS = ('drums', 'bass', 'keys', 'guitar', 'pads')
V = {  # bass note, close voicing for keys and pads (neighbouring chords move by step), tones for figures
    'D': (38, (57, 62, 64, 66), (62, 66, 69, 74, 76, 78)), 'D/F#': (30, (57, 62, 64, 69), (62, 66, 69, 74, 78, 81)), 'Bm': (35, (57, 61, 62, 66), (62, 66, 69, 71, 74, 78)),
    'G': (31, (57, 59, 62, 66), (62, 66, 67, 71, 74, 78)), 'A': (33, (57, 61, 64, 69), (61, 64, 69, 73, 76, 81)), 'As': (33, (57, 62, 64, 67), (62, 64, 69, 74, 76, 79)),
    'Em': (28, (55, 59, 62, 66), (59, 64, 67, 71, 74, 78)), 'F#m': (30, (57, 61, 64, 66), (61, 64, 66, 69, 73, 76)), 'A/C#': (37, (57, 61, 64, 69), (61, 64, 69, 73, 76, 81)),
    'C': (36, (55, 59, 62, 64), (59, 62, 64, 67, 71, 74)), 'G/B': (35, (55, 59, 62, 67), (59, 62, 67, 71, 74, 79)), 'Bb': (34, (57, 58, 62, 65), (58, 62, 65, 69, 74, 77)),
    'F#s': (30, (59, 61, 64, 66), (59, 61, 66, 71, 73, 76)), 'F#': (30, (58, 61, 64, 66), (58, 61, 66, 70, 73, 76)), 'Bmo': (35, (54, 59, 62, 64), (59, 62, 66, 71, 74, 78))}
M = 12 / 7
SONG = [(8, 4, 'D'), (12, 2, 'Bm'), (14, 2, 'G'), (16, 2, 'A'), (18, 2, 'D'), (20, 2, 'Bm'), (22, 2, 'G'), (24, 2, 'As'), (26, 2, 'D'), (28, 2, 'Bm'), (30, 2, 'G'), (32, 2, 'A'),
        (34, 2, 'Em'), (36, 2, 'Bm'), (38, 2, 'G'), (40, 1, 'D/F#'), (41, 2, 'A'), (43, 2, 'G'), (45, 2, 'A'), (47, 2, 'D'), (49, 2, 'Bm'), (51, 2, 'G'), (53, 2, 'A'),
        (55, 1, 'Bm'), (56, 1, 'A/C#'), (57, 1, 'D'), (58, 1, 'Em'), (59, .5, 'F#m'), (59.5, 2.5, 'G'), (62, 2, 'A'), (64, 2, 'Bm'), (66, 1, 'D/F#'), (67, 1, 'G'), (68, 2, 'A'),
        (70, 2, 'Em'), (72, 2, 'D/F#'), (74, 2, 'G'), (76, 2, 'A'), (78, 1.5, 'As'), (79.5, 1.5, 'G'), (81, 1, 'A'), (82, 2, 'D'), (84, 2, 'Bm'), (86, 2, 'G'), (88, 2, 'A'), (90, 2, 'D'),
        (92, 2, 'Bm'), (94, 2, 'G'), (96, 1, 'A'), (97, 2, 'C'), (99, 2, 'G/B'), (101, 2, 'Em'), (103, 2, 'As'),
        (105, 2, 'Bm'), (107, 2, 'A'), (109, 2, 'G'), (111, 2, 'A'), (113, 2, 'Em'), (115, 2, 'F#m'), (117, 2, 'Bm'), (119, 2, 'G'), (121, 2, 'D'), (123, 2, 'A'), (125, 2, 'Em'),
        (127, 2, 'G'), (129, 2, 'D/F#'), (131, 2, 'Em'), (133, 2, 'A'), (135, 2, 'Bm'), (137, 2, 'As'), (139, 2, 'G'), (141, 2, 'A'), (143, 2, 'D'), (145, 2, 'Bm'),
        (167, 2, 'Bmo'), (169, 2, 'G'), (171, 2, 'Em'), (173, 2, 'F#s'), (175, 2, 'F#s'), (177, 2.5, 'F#'), (181, 3, 'G'), (184, 2, 'Bm'), (186, 2, 'G'), (188, 2, 'A'), (190, 2, 'As'),
        (192, 2, 'D'), (194, 2, 'G'), (196, 2, 'A'), (198, 2, 'G'), (200, 2, 'A'), (202, 2, 'Bm'), (204, 2, 'G'), (206, 1.6, 'A')]
SONG += [(208 + i * M, M, c) for i, c in enumerate(('D', 'A/C#', 'Bm', 'G', 'D/F#', 'Em', 'A'))] + [(220 + i * 1.8, 1.8, c) for i, c in enumerate(('G', 'D/F#', 'Em', 'Bm', 'A'))]
SONG += [(229, 1, 'G'), (230, 1.2, 'A'), (231.5, 2.5, 'D'), (234, 1.5, 'G'), (235.5, 1, 'As'), (236.5, 3, 'D')]
chords = lambda a, b: [c for c in SONG if a - 1e-6 <= c[0] < b - 1e-6]
MARKS = []          # (time, name): the onsets that must be exact

class Score:
    def __init__(s):
        s.st = {k: np.zeros((LEN, 2), np.float32) for k in STEMS}; s.hall = np.zeros((LEN, 2), np.float32); s.plate = np.zeros((LEN, 2), np.float32)
        s.r = np.random.default_rng(81); s.n = 0; s.kicks = []
    def jit(s, t, ms=3.0):
        """a little human timing, never on a mark, never more than 4.5 ms"""
        return t if any(abs(t - m[0]) < .004 for m in MARKS) else t + float(np.clip(s.r.normal(0, ms), -4.5, 4.5)) / 1000
    def put(s, stem, snd, t, g, p=0., dur=None, rel=.25, att=0., h=0., pl=0., ms=3.0, w=None):
        t = s.jit(t, ms); x = snd.x; on = snd.on; s.n += 1
        if dur is not None:
            n = min(len(x), on + T(dur + rel * 5)); x = np.array(x[:n]); k = min(n, on + T(dur))
            if n > k: x[k:] *= np.exp(-np.arange(n - k) / (SR * rel))[:, None]
        else: x = np.array(x)
        e = min(len(x), T(.01)); x[-e:] *= np.linspace(1, 0, e)[:, None]
        if att:
            a = min(len(x) - on, T(att)); x[:on] = 0; x[on:on + a] *= (np.sin(np.linspace(0, np.pi / 2, a)) ** 2)[:, None]
        elif on > T(.004): x[:on - T(.004)] *= np.linspace(0, 1, on - T(.004))[:, None] ** 4      # what is before the attack (finger, hammer) stays low
        if w is not None: x = width(x, w)
        x = pan(x, p) * g; i = T(t) - on
        add(s.st[stem], x, i)
        if h: add(s.hall, x, i, h)
        if pl: add(s.plate, x, i, pl)
    # ---- players
    def pno(s, n, t, dur, v, p=None, h=.22, rel=.16, g=1.):
        v = int(np.clip(v + s.r.normal(0, 2.5), 12, 126)); snd = piano(n, v); p = (n - 64) / 60 if p is None else p
        s.put('keys', snd, t, g * .62 * (v / 100) ** 1.5, p, dur, rel, h=h, ms=2.5, w=.8)
    def ep(s, n, t, dur, v, p=0., h=.15, g=1.): s.put('keys', ep_tone(n), t, g * .22 * (v / 100) ** 1.4, p, dur, .12, h=h, ms=3)
    def bss(s, n, t, dur, v, g=1.):
        o = 12 if n < 34 else -12 if n < 40 else -36 if n < 45 else -60; s.put('bass', bass_note(n, o, v, s.n % 2), t, g * .62 * (v / 100) ** 1.1, 0, dur, .05, ms=2.5, w=0)
    def gtr(s, n, t, dur, v, p=-.35, h=.14, rel=.12, g=1.): s.put('guitar', gtr_note(n, s.n % 3), t, g * .3 * (v / 100) ** 1.4, p, dur, rel, h=h, ms=3, w=.7)
    def plk(s, n, t, v, p=.3, h=.25, g=1., bright=1): s.put('guitar', pluck(n, bright), t, g * .21 * (v / 100) ** 1.3, p, .5, .12, h=h, pl=.1, ms=2)
    def bell(s, n, t, v, p=.2, h=.4, g=1.): s.put('keys', bell_note(n), t, g * .13 * (v / 100), p, 1.6, .5, h=h, ms=2)
    def pad(s, ns, t, dur, g, f=2200, att=.35, rel=.35, h=.25):
        ns = sorted({n + 12 if 55 <= n < 60 and len(ns) > 3 else n for n in ns})
        for i, n in enumerate(ns): s.put('pads', pad_note(n, f), t - .06, g * .10, (-.55, .45, -.2, .6, 0, .2)[i % 6], dur + .1, rel, att=att, h=h, ms=0)
    def saw(s, ns, t, dur, g, f=2600, att=.03, rel=.12, h=.22):
        for i, n in enumerate(ns): s.put('pads', saw_note(n, f), t, g * .075, (-.3, .3, -.15, .15)[i % 4], dur, rel, att=att, h=h, ms=0)
    def rev(s, c, t, dur, v=60):
        """the chord of the next part, backwards, ending exactly on the mark"""
        for n in V[c][1] + (V[c][2][4],):
            x = np.array(piano(n, 70).x[:T(dur)])[::-1].copy(); k = np.linspace(0, 1, len(x))[:, None]; s.put('keys', Sound((hp(x, 200) * k ** 1.8).astype(np.float32), 0), t - dur, .30 * (v / 100), (n - 66) / 12, h=.25, ms=0)
    def cym(s, t, dur, g=.12):
        x = np.array(drum('Brooklyn', 'CrR:all', 57, .5, 5.).x[:T(dur)])[::-1].copy(); s.put('drums', Sound((hp(x, 400) * np.linspace(0, 1, len(x))[:, None] ** 1.5).astype(np.float32), 0), t - dur, g, 0, ms=0)
    def fill(s, t, beat=.5, v=6):
        """the last beat before a mark"""
        for i, (n, q) in enumerate((('sn2', -1), ('th', 0), ('tm', .5), ('tl', 1))): s.dr(n, t - beat + i * beat / 4, v + q)
    def dr(s, name, t, v, p=None, h=0., g=1.):
        v = float(np.clip(v + (s.r.normal(0, .25) if v < 9 else 0), .5, 9.9)) / 10
        for snd, q, pp in KIT[name](v): s.put('drums', snd, t, g * q * v ** 1.6, pp if p is None else p, h=h, pl=.10 if name in ('sn', 'sn2', 'rim') else .02, ms=2)
        if name in ('k', 'k2'): s.kicks.append(t)
    def pat(s, t0, t1, beat, p):
        """p: {drum: 16 steps, '.' or 1..9}; a bar is four beats and begins at t0"""
        st = beat / 4; n = int(round((t1 - t0) / st))
        for nm, q in p.items():
            q = q.replace(' ', '')
            for i in range(n):
                if q[i % len(q)] != '.': s.dr(nm, t0 + i * st + (beat * .012 if i % 2 and nm in ('hh', 'sh') else 0), int(q[i % len(q)]))
    def line(s, a, b, beat, steps, g=1., v=1.):
        """bass figure per chord: steps = (sixteenth, interval, length in sixteenths, velocity)"""
        st = beat / 4
        for t, d, c in chords(a, b):
            for q, iv, ln, ve in steps:
                if q * st < d - 1e-6: s.bss(V[c][0] + iv, t + q * st, min(ln * st, d - q * st) * .92, ve * v, g)
    def roll(s, name, t0, t1, n, a, b, **k):
        for i in range(n): s.dr(name, t0 + (t1 - t0) * i / n, a + (b - a) * i / n, **k)
    def stroke(s, t, c, v=100, dur=1., big=False, h=.25):
        """a full chord on a mark: piano, bass, guitar, kick"""
        b, vo, ar = V[c]; s.pno(b if b > 33 else b + 12, t, dur, v, 0, h); s.pno((b if b > 33 else b + 12) - 12, t, dur, v - 8, 0, h * .6)
        for n in vo: s.pno(n, t, dur, v - 10, None, h)
        s.pno(ar[-2], t, dur, v - 6, None, h); s.bss(b, t, dur * .95, v); s.dr('k', t, 8.5 if not big else 9.5)
        for i, n in enumerate(ar[:5]): s.gtr(n, t + i * .009, dur, v - 25, -.45 + .05 * i, g=.8)
        if big: s.dr('crash', t, 7, h=.1); s.dr('tl', t, 8); s.dr('boom', t, 8)

# ---- sounds made once
@functools.lru_cache(None)
def ep_tone(n): return tone('Keys/Electric Pianos/EPiano Mrk II', n, secs=5)
@functools.lru_cache(None)
def gtr_note(n, rr): return tone(GTR, n, take=f'1GA{rr + 1}', secs=4.5)
@functools.lru_cache(None)
def bass_note(n, o, v, rr):
    art = ('PBs_OF_SO_in_UN', 'PBs_OF_SO_md_UN')[rr]; z = bass_zones(art); k = n - o; a = [q for r in z.values() for q in r if q['lo'] <= k <= q['hi']] or z[min(z, key=lambda r: abs(r - k))]
    v = int(np.clip(v, 30, 120)); a = sorted(a, key=lambda q: abs((q['vlo'] + q['vhi']) / 2 - v)); c = a[0]; q = table(BASS)[2][c['sample']]
    x = np.array(piece(q['path'] + '/' + q['file'], c['start'], min(c['end'] - c['start'], T(2.6)), semis=k - c['root'])); x /= np.abs(x).max()
    f0 = 440 * 2 ** ((n - 69) / 12); x = peak(peak(shelf(x, 1800, 3), 750, 2.5, .8), max(f0, 48), 4.5, 1.1)          # weight from the string's own fundamental: a separate sub would cancel it
    return Sound(x / np.abs(x).max(), onset(x, -12))
@functools.lru_cache(None)
def bell_note(n):
    """glass: four damped partials in tune, over the electric piano an octave lower"""
    a = tone('Keys/Electric Pianos/EPiano Mrk II', n - 12, secs=4); m = T(3); t = np.arange(m) / SR; f = 440 * 2 ** ((n - 69) / 12); x = np.zeros((m, 2), np.float32)
    for k, (h, g, d) in enumerate(((1, .6, .9), (2, .22, .45), (3, .12, .22), (4.2, .05, .10))):
        for c in (0, 1): x[:, c] += g * np.sin(2 * np.pi * f * h * t + (k * 1.3 if c else 0)) * np.exp(-t / d) * np.minimum(1, t / .002)
    e = lp(hp(a.x[a.on:a.on + m], 250), 4200); x[:len(e)] += .5 * e / np.abs(e).max(); return Sound(fade(x / np.abs(x).max(), 0, .5), 0)
@functools.lru_cache(None)
def pluck(n, bright=1):
    a = tone('Synth/Analog/Short Saw', n, secs=.9); m = T(.9); x = np.zeros((m, 2), np.float32); k = min(m, len(a.x)); x[:k] = a.x[:k]
    per = SR / (440 * 2 ** ((n - 69) / 12))                                       # the sample is short: go on with whole periods of its last part
    L = int(round(per * max(4, round(.03 / (per / SR))))); i = k - T(.01)
    while i < m:
        c = min(L, m - i); src = x[i - L:i - L + c].copy(); x[i:i + c] = src; i += L
    t = np.arange(m)[:, None] / SR
    y = lp(x, 900 * bright + 300) * np.exp(-t / .30) + lp(x, 2600 * bright) * np.exp(-t / .09) * .7 + lp(x, 7000) * np.exp(-t / .025) * .5
    y = np.stack([y[:, 0], np.roll(y[:, 1], 0)], 1); return Sound(fade(y / np.abs(y).max(), .0008, .05), 0)
@functools.lru_cache(None)
def pad_note(n, f):
    a = tone('Pads/Digital/Celestial', n, secs=6, t0=.3); b = tone('Pads/Digital/Oceaxe Pad', n, secs=5, t0=.3); m = max(len(a.x), len(b.x)); x = np.zeros((m, 2), np.float32)
    x[:len(a.x)] += a.x / np.sqrt((a.x ** 2).mean()) * .12; x[:len(b.x)] += b.x / np.sqrt((b.x ** 2).mean()) * .09; x = hp(lp(x, f), 150); return Sound(x / np.sqrt((x ** 2).mean()) * .25, 0)
@functools.lru_cache(None)
def saw_note(n, f):
    """five detuned band-limited saws, for the width of the loud parts"""
    f0 = 440 * 2 ** ((n - 69) / 12); N = 4096; H = int(min(9000, SR * .45) / f0); ph = np.arange(N) / N; w = sum(np.sin(2 * np.pi * h * ph) / h * np.exp(-h * f0 / f / 1.2) for h in range(1, H + 1)); w = np.append(w, w[0])
    m = T(4.2); r = np.random.default_rng(n); x = np.zeros((m, 2)); t = np.arange(m) / SR
    for i, c in enumerate((-9, -4, 0, 5, 10)):
        q = (f0 * 2 ** (c / 1200) * t + r.random()) % 1 * N; j = q.astype(int); y = w[j] + (w[j + 1] - w[j]) * (q - j); p = (i - 2) * .4; x += np.stack([y * np.cos((p + 1) * np.pi / 4), y * np.sin((p + 1) * np.pi / 4)], 1)
    x = hp(x, 180); return Sound((x / np.abs(x).max()).astype(np.float32), 0)
def K(k, g, n, secs=1.2): return lambda v: drum(k, g, n, v, secs)
@functools.lru_cache(None)
def elec(name, semis=0., secs=None, f=None):
    a = kit(name, semis=semis, secs=secs); x = fade(a.x, 0, .03)
    if f: x = lp(x, f); x = x / np.abs(x).max()
    return Sound(x, onset(x, -14))
KIT = {
    'k': lambda v: [(drum('SoCal', 'Bd1', 36, min(.8, v), 1.), .62, 0), (elec('Kick - Soft Decay', secs=.6), .55, 0)], 'k2': lambda v: [(elec('Kick - Soft Decay', secs=.5), .5, 0)],
    'sn': lambda v: [(drum('SoCal', 'Sn1:all', 38, min(.85, v), 1.2), .5, .05), (elec('Snare 2 - Soft Decay', secs=.5), .16, 0)], 'sn2': lambda v: [(drum('Brooklyn', 'Sn1:all', 38, v * .8, .8), .45, .05)],
    'rim': lambda v: [(drum('Brooklyn', 'Sn1:SideSt', 37, v, .6), .40, .12)], 'hh': lambda v: [(drum('SoCal', 'HH:o1', 42, v * .8, .4), .17, .35)], 'oh': lambda v: [(drum('SoCal', 'HH:o4', 46, v * .7, .45), .16, .35)],
    'ride': lambda v: [(drum('Brooklyn', 'Rd:all', 51, v * .7, 2.), .14, -.4)], 'crash': lambda v: [(drum('Brooklyn', 'CrL:all', 49, v * .9, 5.), .26, -.35), (drum('SoCal', 'CrR:all', 57, v * .7, 5.), .16, .4)],
    'sw': lambda v: [(drum('Brooklyn', 'CrR:all', 57, .25, 5.), .2, .3)], 'tl': lambda v: [(drum('Brooklyn', 'TomLo', 43, v, 2.), .5, .3)], 'tm': lambda v: [(drum('Brooklyn', 'TomMidHi', 47, v, 1.8), .42, 0)],
    'th': lambda v: [(drum('Brooklyn', 'TomHi', 48, v, 1.6), .4, -.3)], 'sh': lambda v: [(shaker('accentForward' if v > .45 else 'forward', v), .12, .45)], 'boom': lambda v: [(elec('Boom FX - Soft Decay', secs=2.5, f=160), .5, 0)]}
KIT['shb'] = lambda v: [(shaker('backward', v), .10, .45)]
MOTIF = (69, 74, 78, 76)

def set_marks():
    MARKS.clear()
    for t in [.5, 1.5, 2.5, 3.5, 8, 12, 14, 16, 18, 26, 30, 34, 47, 51, 55, 56, 57, 58, 59, 59.5, 67, 70, 79.5, 82, 86, 97, 101, 105, 113, 117, 127, 133, 139, 139.5, 140, 147, 156, 161, 162.5, 167, 175, 175.5, 176, 176.5,
              181, 184, 186, 190, 192, 198, 204, 229, 231.5] + [43 + i * .5 for i in range(8)] + [208 + i * M for i in range(7)] + [220 + i * 1.8 for i in range(5)]: MARKS.append((t, ''))
def build():
    s = Score(); B = .5
    set_marks()
    # 0 open: four notes, four basses (D B G A: the harmony of the whole piece), then the phrase again, darker, without its end
    s.pad((50, 57, 62), .3, 4.2, .9, 900, att=1.8, rel=.6); s.pad((50, 57, 62), 4.3, 1.7, .9, 800, att=.4, rel=.5); s.pad((46, 53, 58), 6, 1.0, .9, 700, att=.2, rel=.2)
    for i, (n, b) in enumerate(zip(MOTIF, (50, 47, 43, 45))):
        t = .5 + i; s.pno(n, t, 1.5, 78, (-.3, -.1, .1, .3)[i], .5, rel=.5); s.pno(n - 12, t, 1.3, 52, 0, .4, rel=.5); s.pno(b, t, 1.2, 56, 0, .3, rel=.4); s.bell(n, t, 60, h=.6)
    for n, b, t in ((69, 50, 4.5), (74, 47, 5.25), (77, 46, 6.0)): s.pno(n, t, .7, 60, 0, .5, rel=.25); s.pno(b, t, .7, 48, 0, .3, rel=.25)
    # 8 the logo
    s.stroke(8, 'D', 118, 3.6, True, .35); s.pno(26, 8, 3.6, 110, 0, .3); s.pad(V['D'][1] + (74,), 8, 3.9, 1.5, 3000, att=.02); s.saw((50, 57, 62, 66), 8, 1.2, .8, 2400, rel=.9)
    for i in range(6): s.gtr(V['D'][2][(0, 2, 3, 5, 4, 3)[i]], 9 + i * .5, 1., 52 + 2 * i); s.dr('shb' if i % 2 else 'sh', 9 + i * .5, 4)
    s.pat(10, 12, B, {'k2': '6...............', 'sh': '4.3.4.3.4.3.4.3.'}); s.bss(38, 10, 1.8, 70)
    for k, (t, d, c) in enumerate(chords(12, 18)):
        s.stroke(t, c, 92 + 4 * k, 1.8, h=.3); s.pad(V[c][1], t, d, 1.2, 2200 + 300 * k); s.dr('sw', t, 5); s.pat(t, t + 2, B, {'sh': '5.3.4.3.5.3.4.3.', 'k2': '......4...5.....'})
        for i in range(1, 8): s.gtr(V[c][2][(0, 2, 4, 3, 5, 3, 4, 2)[i]], t + i * .25, .5, 50 + 2 * i)
    s.bell(81, 14, 60); s.bell(83, 16 - .5, 45)
    for i, (n, v) in enumerate((('th', 4), ('th', 5), ('tm', 5), ('tl', 6))): s.dr(n, 17.5 + i * .125, v)
    # 18 describe your group: light groove; 26 the cards: hats, plucks and the motif; 34 two phones; 43 the people
    def arp(a, b, beat, idx, v, p=-.4, g=1., inst='gtr', step=1, oct=0):
        st = beat / 4 * step; i = 0
        for t, d, c in chords(a, b):
            for q in range(int(round(d / st))):
                k = idx[(q) % len(idx)]
                if k is None: continue
                n = V[c][2][k] + oct; ac = 8 if q % 4 == 0 else 0
                if inst == 'gtr': s.gtr(n, t + q * st, st * 1.6, v + ac, p, g=g)
                else: s.plk(n, t + q * st, v + ac, p * (1 if q % 2 else -.6), g=g)
    def comp(a, b, v, f=2200, gpad=1., ep=True):
        for t, d, c in chords(a, b):
            s.pad(V[c][1], t, d, gpad, f)
            if ep:
                for i, n in enumerate(V[c][1]): s.ep(n, t, d * .62, v, (-.3, .25, -.1, .35)[i]); (d >= 1.7) and s.ep(n, t + d * .6875, d * .28, v - 14, (-.3, .25, -.1, .35)[i])
    A = {'k': '8.....5.5.......', 'rim': '....5.......5...', 'hh': '4.2.4.2.4.2.4.23', 'sh': '3.2.3.2.3.2.3.2.'}
    line1 = ((0, 0, 5, 88), (6, 0, 2, 66), (8, 0, 4, 80), (12, 7, 2, 62), (14, 12, 2, 66))
    s.pat(18, 26, B, A); s.line(18, 26, B, line1); comp(18, 26, 70, 1500, .9); arp(18, 26, B, (0, None, 2, None, 3, None, 1, None, 4, None, 3, None, 2, None, 1, None), 56)
    s.pat(26, 34, B, {**A, 'hh': '5.335.335.335.34', 'k': '8.....5.7..4....', 'sn2': '....3.......3..2'}); s.line(26, 34, B, line1); comp(26, 34, 74, 2200, 1.05); arp(26, 34, B, (0, 2, 3, 1, 4, 3, 2, 3, 5, 3, 4, 2, 3, 1, 2, 3), 54)
    s.dr('sw', 26, 6); s.dr('crash', 30, 4)
    for n, t in zip(MOTIF + (71, 74, 76, 73), range(26, 34)): s.pno(n, t, .95, 74, .15, .35, rel=.3); s.pno(n + 12, t, .9, 44, .3, .45, rel=.3)
    for n in V['G'][1]: s.pno(n, 30, 1.6, 66)
    # the list scrolls: a fine pulse under 22 to 26
    s.pat(34, 42, B, {'k2': '7.........4.....', 'sh': '4.3.4.3.4.3.4.3.', 'rim': '............4...'}); s.line(34, 43, B, ((0, 0, 7, 84), (8, 0, 6, 64), (14, 7, 2, 55))); comp(34, 43, 62, 1800, 1.1)
    call = ((0, 5), (2, 4), (3, 3)); s.dr('sw', 34, 5)
    for t, d, c in chords(34, 43):
        for q, k in call:                                                        # one phone left, the other answers right
            s.plk(V[c][2][k], t + q * .125, 78, -.75); (d > 1) and s.plk(V[c][2][k] + (0 if k % 2 else 0), t + 1 + q * .125, 70, .75)
        for q in range(int(d * 4)): s.gtr(V[c][2][(0, 2, 1, 2)[q % 4]], t + q * .25, .45, 46, -.2)
    s.roll('hh', 42, 43, 8, 3, 6); s.dr('oh', 42.75, 5)
    up = (62, 66, 67, 69, 71, 73, 76, 81)
    for i, n in enumerate(up):
        t = 43 + i * .5; s.pno(n, t, .8, 80 + 3 * i, (-.6, .6, -.45, .45, -.3, .3, -.15, .15)[i], .3); s.pno(n - 12, t, .7, 66 + 2 * i); s.gtr(n, t, .6, 72, (-.6, .6)[i % 2]); s.plk(n, t, 70 + 3 * i, (.5, -.5)[i % 2]); s.dr('k2', t, 5 + i * .4); s.dr(('tl', 'tm', 'th')[i % 3], t, 3 + i * .35)
    for t, d, c in chords(43, 47): s.pad(V[c][1], t, d, 1.2, 1800 + 500 * (t > 44)); s.bss(V[c][0], t, 1.8, 80); s.saw(V[c][1], t, d, .35 + .25 * (t > 44), 1500 + 500 * (t > 44), att=.5)
    s.roll('sn2', 45, 47, 16, 1.5, 5.5); s.roll('sh', 43, 45, 8, 3, 5)
    # 47 thirteen
    G1 = {'k': '9..5..6.8.....4.', 'sn': '....7.......7...', 'sn2': '.......2.2.....3', 'hh': '6.4.6.4.6.4.6.43', 'sh': '4.334.334.334.33'}
    line2 = ((0, 0, 3, 96), (3, 0, 2, 74), (6, 12, 2, 78), (8, 0, 4, 90), (12, 7, 2, 74), (14, 5, 2, 72))
    s.stroke(47, 'D', 114, 1.9, True); s.pat(47, 55, B, G1); s.line(47, 55, B, line2); comp(47, 55, 84, 2800, 1.2); arp(47, 55, B, (0, 2, 3, 1, 4, 3, 2, 3, 5, 3, 4, 2, 3, 1, 2, 3), 62, g=1.05)
    for t, n, d in ((47, 81, 1), (48, 78, .5), (48.5, 76, .5), (49, 78, 1), (50, 74, 1), (51, 83, 1), (52, 81, .5), (52.5, 78, .5), (53, 76, 1), (54, 73, .5), (54.5, 69, .5)): s.pno(n, t, d, 84, .1, .3); s.pno(n - 12, t, d, 70, -.1, .2)
    s.dr('crash', 51, 5)
    for t, d, c in chords(47, 55): s.saw(V[c][1], t, d, .5, 1900, att=.1)
    # 55 the weeks: a stroke each second, the bass climbs B C# D E F# to G
    for i, (t, d, c) in enumerate(chords(55, 59.5)):
        s.stroke(t, c, 98 + 4 * i, d * .95); s.dr('tl', t, 7 + i * .5); s.dr('sn', t + .5, 4 + i * .6) if d == 1 else None; s.saw(V[c][1], t, d, .55 + .12 * i, 1800 + 350 * i); s.pad(V[c][1], t, d, 1.2, 2400)
        for q in range(int(d * 8)): s.plk(V[c][2][(0, 2, 4, 3, 5, 3, 4, 2)[q]], t + q * .125, 56 + 5 * i, (.6, -.6)[q % 2]); s.dr('hh', t + q * .125, 5 if q % 2 == 0 else 3)
    s.stroke(59.5, 'G', 116, 2.3, True)
    # 60 where you stand
    G2 = {'k': '8..4....8.5.....', 'sn': '....6.......6...', 'hh': '5.3.5.335.3.5.33', 'sh': '4.2.4.2.4.2.4.2.'}
    s.pat(60, 70, B, G2); s.line(62, 70, B, line2, v=.92); s.pad(V['G'][1], 59.5, 2.5, 1.3, 2600); comp(62, 70, 76, 2300, 1.05)
    for q in range(8): s.gtr(V['G'][2][(0, 2, 4, 3, 5, 3, 4, 2)[q]], 60 + q * .25, .4, 54)
    arp(62, 70, B, (0, None, 2, 1, 3, None, 2, 4, None, 3, 5, None, 4, 2, 3, None), 58); s.dr('crash', 67, 4)
    for t, n, d in ((61, 78, .5), (61.5, 76, .5), (62, 73, 1.5), (64, 74, .5), (64.5, 78, 1.5), (67, 79, .5), (67.5, 78, .5), (68, 76, 1.5)): s.ep(n, t, d, 84, .3, .35, 1.3); s.pno(n, t, d, 58, .2, .35)
    # 70 the post: the push
    s.pat(70, 76, B, {'k': '9...6...9...6.5.', 'sn2': '....5.......5..3', 'ride': '6.4.6.4.6.4.6.4.', 'sh': '5.345.345.345.34', 'tl': '..........3..4..'}); s.line(70, 78, B, tuple((q, 0, 1.6, 84 if q % 4 == 0 else 66) for q in range(0, 16, 2)))
    comp(70, 78, 78, 2600, 1.1); arp(70, 78, B, (0, 1, 2, 3, 1, 2, 3, 4, 2, 3, 4, 5, 3, 4, 3, 2), 60); s.pat(76, 77.5, B, {'k': '9...9...9...9...'}); s.roll('sn2', 76, 78, 16, 2, 6.5); s.roll('tm', 77.5, 78, 4, 4, 7)
    for i, (t, d, c) in enumerate(chords(70, 78)): s.saw(V[c][1], t, d, .35 + .13 * i, 1300 + 450 * i, att=.3)
    for t, n in ((70, 71), (71, 74), (72, 74), (73, 78), (74, 79), (75, 81), (76, 81), (77, 85)): s.pno(n, t, .9, 72 + int(t - 70) * 3, .1, .3); s.pno(n - 12, t, .9, 60 + int(t - 70) * 3, -.1, .2)
    s.dr('sw', 78, 6); s.pno(45, 78, 1.35, 70, 0, .4, rel=.06); [s.pno(n, 78, 1.35, 62, None, .5, rel=.06) for n in (62, 64, 67, 69, 76)]; s.pad((57, 62, 64, 67), 78, 1.3, .9, 1500, att=.05, rel=.05)
    # 79.5 Post: the theme whole; 82 first place
    s.stroke(79.5, 'G', 118, 1.45, True, .3); s.stroke(81, 'A', 112, .95); s.saw(V['G'][1], 79.5, 1.5, .85, 3000); s.saw(V['A'][1], 81, 1., 1., 3400); s.pad(V['G'][1], 79.5, 1.5, 1.4, 3000, att=.05); s.pad(V['A'][1], 81, 1, 1.4, 3200, att=.05)
    s.pat(79.5, 81.5, B, {'hh': '6.4.6.4.6.4.6.4.', 'k': '....5...7...7...', 'sn': '....6...........'}); s.roll('sn', 81.5, 82, 4, 4.5, 8); s.roll('th', 81.5, 82, 4, 5, 8)
    for t, n, d in ((79.5, 69, .5), (80, 74, .5), (80.5, 78, .5), (81, 76, .5), (81.5, 73, .5)):
        for o, v in ((0, 104), (12, 92), (-12, 84)): s.pno(n + o, t, d * 1.3, v, .0, .3)
        s.plk(n + 12, t, 92, .35); s.saw((n, n + 12), t, d * .9, .55, 4200, h=.3)
    G3 = {'k': '9..6..8.9..5..6.', 'sn': '....9.......9...', 'sn2': '.......3.3....34', 'hh': '7.5.7.5.7.5.7.5.', 'oh': '..5...5...5...5.', 'sh': '5.455.455.455.45', 'ride': '5...5...5...5...'}
    line3 = ((0, 0, 3, 104), (3, 0, 2, 82), (6, 12, 2, 88), (8, 0, 3, 100), (11, 0, 1, 76), (12, 7, 2, 84), (14, 10, 2, 80))
    s.stroke(82, 'D', 122, 1.9, True, .3); s.pat(82, 97, B, G3); s.line(82, 97, B, line2, v=1.06); comp(82, 97, 88, 3200, 1.2); arp(82, 97, B, (0, 2, 3, 1, 4, 3, 2, 3, 5, 3, 4, 2, 3, 1, 2, 3), 66, g=1.05)
    for t, d, c in chords(82, 97): s.saw(V[c][1], t, d, .85 if t < 86 else .55, 2800 if t < 86 else 1900)
    theme = ((0, 74, 1), (1, 81, .5), (1.5, 78, .5), (2, 78, .5), (2.5, 76, .5), (3, 74, .5), (3.5, 69, .5))
    for a, n, d in theme:
        for o, v in ((0, 102), (12, 88)): s.pno(n + o, 82 + a, d, v, .05, .3)
        s.plk(n + 12, 82 + a, 84, .4); s.saw((n, n + 12), 82 + a, d * .9, .5, 3800, h=.3)
    s.dr('crash', 84, 5); s.dr('crash', 86, 6)
    for i in range(20):                                                          # reactions: a small answer on every beat, left and right
        t = 87 + i * .5; c = [q for q in SONG if q[0] <= t + 1e-6][-1] if False else max((q for q in SONG if q[0] <= t + 1e-6), key=lambda q: q[0]); n = V[c[2]][2][(5, 3, 4, 2, 5, 4, 3, 4)[i % 8]]
        s.plk(n + 12 if n < 70 else n, t, 86, (-.8, .8)[i % 2], .35, 1.1); s.bell(n + (12 if n < 72 else 0), t + .125, 48, (-.8, .8)[i % 2])
    # 97 stories: lighter, a chord from outside the key
    s.pat(97, 105, B, {'k2': '7.......5.5.....', 'rim': '....5.......5...', 'sh': '4.334.334.334.33'}); s.line(97, 105, B, ((0, 0, 6, 80), (6, 12, 2, 58), (8, 7, 6, 66))); comp(97, 105, 70, 2600, 1.25)
    s.dr('sw', 97, 7); s.dr('sw', 101, 6)
    for t, n, d in ((97, 79, .5), (97.5, 83, .5), (98, 86, 1), (99, 83, .5), (99.5, 86, .5), (100, 79, 1), (101, 78, .5), (101.5, 83, .5), (102, 86, 1), (103, 81, .5), (103.5, 79, .5), (104, 76, 1)): s.bell(n, t, 92, .3, .5); s.pno(n, t, d, 56, .25, .5, rel=.4)
    arp(97, 105, B, (5, None, 3, 4, None, 2, 3, None, 4, None, 2, 3, None, 1, 2, None), 58, -.5, g=.9)
    # 105 standings: the bass in front
    riff = ((0, 0, 2.6, 108), (3, 0, 1, 82), (4, 12, 1.5, 90), (6, 10, 2, 88), (8, 0, 2.5, 100), (11, 7, 1.5, 84), (13, 5, 1, 80), (14, 7, 2, 86)); maj = ((0, 0, 2.6, 108), (3, 0, 1, 82), (4, 12, 1.5, 90), (6, 7, 2, 88), (8, 0, 2.5, 100), (11, 7, 1.5, 84), (13, 2, 1, 78), (14, 4, 2, 84))
    s.pad((47, 54, 59, 62), 105, 2, .9, 1200); G4 = {'k': '9.....6.4.7.....', 'sn': '....7.......7...', 'sn2': '.2.....3.2.....3', 'hh': '5.445.445.445.45', 'rim': '..........3.....'}
    s.pat(105, 127, B, G4); s.pat(117, 127, B, {'ride': '5...4...5...4...', 'sh': '4.334.334.334.33'}); comp(105, 127, 70, 1700, .95, ep=False)
    for t, d, c in chords(105, 139): s.line(t, t + .1, B, riff if c in ('Bm', 'Em', 'F#m') else maj, g=1.12, v=1. if t < 127 else .94)
    for t, d, c in chords(105, 127):
        if t >= 117: continue
        for q in (2, 3, 6, 10, 11, 14): [s.ep(n + 12, t + q * .125, .11, 80, p, .14, .8) for n, p in zip(V[c][1][1:], (-.5, .5, 0))]; [s.gtr(n, t + q * .125 + .002 * j, .07, 68, .65, .10, rel=.03, g=.9) for j, n in enumerate(V[c][2][3:6])]
        s.dr('tl', t, 5)
    for i, t in enumerate((113, 114, 115, 116)): s.plk(V['Em' if t < 115 else 'F#m'][2][(5, 4, 5, 3)[i]], t, 84, (-.7, -.25, .25, .7)[i], .4); s.pno(V['Em' if t < 115 else 'F#m'][2][(5, 4, 5, 3)[i]], t, .9, 74, (-.7, -.25, .25, .7)[i])
    s.dr('crash', 105, 6); s.dr('crash', 117, 5); s.dr('crash', 127, 5)
    for k, (t, d, c) in enumerate(chords(117, 127)):                              # two players, left and right, then both
        a = V[c][2]
        for q, n in ((0, 3), (2, 4), (3, 5), (5, 4)): s.gtr(a[n], t + q * .125, .3, 80, -.8, .2, g=1.15)
        for q, n in ((8, 4), (10, 3), (11, 4), (13, 5)): s.ep(a[n], t + q * .125, .25, 92, .8, .2, 1.1); s.plk(a[n], t + q * .125, 58, .8)
        if k >= 3: s.ep(a[3], t, .4, 80, .8); s.gtr(a[4], t + 1, .4, 80, -.8)
    # 127 your record
    s.pat(127, 139, B, {**G4, 'hh': '6.436.436.436.43', 'sh': '4.334.334.334.33'}); comp(127, 139, 80, 2600, 1.15); arp(127, 139, B, (0, 2, 3, 1, 4, 3, 2, 3, 5, 3, 4, 2, 3, 1, 2, 3), 60)
    for t, n, d in ((127, 69, 1), (128, 74, 1), (129, 78, 1), (130, 76, 1), (131, 71, .5), (131.5, 74, .5), (132, 79, 1), (133, 81, .5), (133.5, 76, .5), (134, 73, 1), (135, 74, 1), (136, 78, 1), (137, 79, .5), (137.5, 76, .5), (138, 74, .5), (138.5, 76, .5)): s.pno(n, t, d, 84, .1, .3); s.pno(n + 12, t, d, 58, .25, .35)
    for t, d, c in chords(127, 139): s.saw(V[c][1], t, d, .4, 1700, att=.15)
    for i, n in enumerate((81, 85, 88)): s.bell(n - 12 if n > 86 else n, 133 + i * .25, 80, (-.5, 0, .5)[i], .5)
    for i, n in enumerate((69, 74, 78)):                                         # three challenges, three notes
        t = 139 + i * .5; s.pno(n, t, 1.2, 108, (-.5, 0, .5)[i], .35); s.pno(n + 12, t, 1.2, 94, (-.5, 0, .5)[i], .35); s.pno(n - 12, t, 1.1, 84); s.plk(n + 12, t, 94, (-.5, 0, .5)[i], .4); s.dr('k', t, 8); s.dr('tl', t, 6)
    s.line(139, 145, B, ((0, 0, 6, 96), (8, 0, 4, 80), (12, 7, 3, 70))); comp(139, 145, 74, 2400, 1.1); s.pat(141, 145, B, {'k': '8.......7.......', 'sn': '....5.......5...', 'hh': '5.4.5.4.5.4.5.4.'}); arp(141, 145, B, (0, None, 2, None, 3, None, 1, None, 4, None, 3, None, 2, None, 1, None), 54); s.dr('crash', 139, 6)
    s.pad((59, 62, 66), 145, 1.6, .9, 1200, rel=.3); s.pno(47, 145, 1.8, 66, 0, .4); s.pno(66, 145, 1.8, 58, 0, .5); s.bss(35, 145, 1.6, 66)
    # 147 a post that cannot be true: almost nothing. The motif upside down, one note at a time
    s.pno(35, 147, 3.5, 74, 0, .5, rel=.6); s.pno(47, 147, 3.5, 58, 0, .5, rel=.6)
    for t, n, v in ((149, 78, 56), (150.5, 74, 52), (152, 73, 54), (153.5, 70, 50)): s.pno(n, t, 1.4, v, .2, .7, rel=.6)
    s.pad((47, 54), 147.2, 5, .8, 520, att=2, rel=.8); s.pad((46, 54), 152, 4, .8, 480, att=1, rel=.6); s.pno(34, 152, 3, 60, 0, .5, rel=.6)
    s.pno(30, 156, 3.6, 92, 0, .4, rel=.12); s.pno(42, 156, 3.6, 70, 0, .4, rel=.12); s.bss(30, 156, 3.5, 88); s.pad((42, 49, 54, 55), 156, 3.7, 1.1, 600, att=1.4, rel=.05); s.dr('boom', 156, 5)
    for i in range(8): s.dr('k2', 156 + i * .5, 2.5 + i * .25)                      # the push: a pulse that closes in
    for i in range(16): s.plk(54, 158 + i * .125, 30 + 2.6 * i, .0, .1, .8, .6)
    # 161 Void: short and dry. 162.5 minus 15
    for n in (26, 35, 38, 42): s.pno(n, 161, .16, 120, 0, .05, rel=.035)
    s.dr('k', 161, 9.8); s.dr('rim', 161, 9); s.dr('tl', 161, 8, g=.7); s.bss(35, 161, .2, 115)
    s.dr('tl', 162.5, 7); s.dr('k', 162.5, 6.5); s.pno(35, 162.5, .5, 88, 0, .2, rel=.1); s.pno(47, 162.5, .5, 70, 0, .2, rel=.1)
    s.pad((47, 54, 57), 162.7, 4.2, .8, 700, att=1.2, rel=.4); s.pno(66, 164, 1.5, 52, .2, .7, rel=.6); s.pno(62, 165, 1.5, 50, .2, .7, rel=.6); s.pno(61, 166, 1., 50, .2, .7, rel=.5)
    # 167 the vote: a thin pulse
    for t, d, c in chords(167, 178):
        s.pad(V[c][1], t, d, .75, 900 + (t - 167) * 90, att=.2)
        for q in range(int(d * 4)):
            if t + q * .25 < 177.9: s.gtr(V[c][0] + (24 if V[c][0] < 34 else 12), t + q * .25, .10, 62 + (8 if q % 4 == 0 else 0), 0, .08, rel=.03, g=1.2); s.dr('hh', t + q * .25, 3 + (q % 2 == 0)); t < 175 and s.ep(V[c][1][q % 4], t + q * .25, .12, 60, (-.5, .5)[q % 2], .25)
        s.bss(V[c][0], t, d * .9, 70); s.dr('k2', t, 6)
    s.pat(171, 175, B, {'rim': '....4.......4...', 'sh': '3.2.3.2.3.2.3.2.'})
    for i, t in enumerate((175, 175.5, 176, 176.5)):                             # 6 6 6 6: the same chord four times
        for n in (54, 66, 73, 78): s.pno(n, t, .4, 98, (-.6, -.2, .2, .6)[i], .25, rel=.06)
        s.dr('tm', t, 7, p=(-.6, -.2, .2, .6)[i]); s.dr('k', t, 6.5); s.plk(66, t, 80, (-.6, -.2, .2, .6)[i])
    s.roll('sn2', 177, 178, 8, 1, 3); s.pno(42, 178, 1.9, 64, 0, .4, rel=.1); s.pno(73, 178, 1.9, 54, 0, .6, rel=.1); s.pno(78, 178, 1.9, 48, .1, .6, rel=.1); s.pad((54, 61, 66), 178, 2.0, .6, 800, att=.1, rel=.08)
    # 181 the result
    s.stroke(181, 'G', 114, 2.8, True, .35); s.pad(V['G'][1], 181, 3, 1.4, 2800, att=.04); s.saw(V['G'][1], 181, 1.6, .7, 2400, rel=.8)
    for i, n in enumerate((78, 76, 74, 71)): s.pno(n, 181.5 + i * .5, .8, 76 - 3 * i, .2, .5, rel=.3); s.gtr(n, 181.5 + i * .5, .6, 56)
    # 184 the slip: the groove returns, low
    s.pat(184, 190, B, {'k': '9.....5.7.......', 'sn2': '........7.......', 'hh': '4.3.4.3.4.3.4.34', 'sh': '..3...3...3...3.'}); comp(184, 190, 66, 1500, 1.); s.dr('crash', 186, 4)
    for t, d, c in chords(184, 190): s.line(t, t + .1, B, riff if c == 'Bm' else maj, v=.9); [s.gtr(V[c][2][(0, 2, 3, 1, 4, 2, 3, 1)[q]], t + q * .25, .4, 54) for q in range(8)]
    for t, n in ((186, 78), (187, 76), (188, 73), (189, 76)): s.pno(n, t, .9, 66, .2, .4)
    # 190 the points run down: a scale that falls and slows to the zero at 192
    s.stroke(190, 'As', 84, 1.8, h=.4); s.pad(V['As'][1], 190, 1.9, 1.1, 1800)
    sc = [86, 85, 83, 81, 79, 78, 76, 74, 73, 71, 69, 67, 66, 64, 62, 61]; k = np.linspace(0, 1, len(sc), endpoint=False); ts = 190.12 + 1.88 * k ** 1.35
    for i, (n, t) in enumerate(zip(sc, ts)): s.pno(n, t, .25, 66 - i, .4 - .05 * i, .35); s.plk(n, t, 46, .5 - .06 * i)
    s.pno(38, 192, 3.5, 92, 0, .5, rel=.5); s.pno(50, 192, 3.5, 80, 0, .5); [s.pno(n, 192, 3.4, 72, None, .5, rel=.5) for n in (57, 64, 66, 74)]; s.bss(38, 192, 1.9, 84); s.dr('sw', 192, 6); s.dr('k2', 192, 7)
    for t, d, c in chords(192, 198): s.pad(V[c][1] + (V[c][2][4],), t, d, 1.4, 2400 + (t - 192) * 250, att=.15); t > 192 and s.bss(V[c][0], t, 1.8, 78); t > 192 and [s.pno(n, t, 1.8, 62) for n in V[c][1]]
    for t, n in ((193, 69), (194, 74), (195, 78), (196, 76), (197, 81)): s.pno(n, t, 1.2, 74, .1, .45, rel=.4); s.bell(n, t, 60)
    for i in range(24): s.gtr(max((q for q in SONG if q[0] <= 192 + i * .25 + 1e-6), key=lambda q: q[0]) and V[max((q for q in SONG if q[0] <= 192 + i * .25 + 1e-6), key=lambda q: q[0])[2]][2][(0, 2, 3, 4, 5, 4, 3, 2)[i % 8]], 192 + i * .25, .45, 46 + i * .5)
    s.pat(194, 198, B, {'sh': '3.2.3.2.3.2.3.2.', 'k2': '6.......5.......'})
    # 198 summary: it builds
    s.stroke(198, 'G', 100, 1.9); s.dr('crash', 198, 5); s.pat(198, 202, B, {'k': '9...6...8...6...', 'rim': '....5.......5...', 'hh': '5.3.5.3.5.3.5.33', 'sh': '4.334.334.334.33'}); s.pat(202, 206, B, {'k': '9...7...9...7...', 'sn': '....6.......6...', 'hh': '6.446.446.446.44', 'sh': '5.345.345.345.34'})
    s.line(198, 207.4, B, tuple((q, 0, 1.6, 88 if q % 4 == 0 else 70) for q in range(0, 16, 2))); comp(198, 207.4, 78, 2400, 1.15); arp(198, 207.4, B, (0, 1, 2, 3, 1, 2, 3, 4, 2, 3, 4, 5, 3, 4, 3, 2), 58)
    for i, (t, d, c) in enumerate(chords(198, 208)): s.saw(V[c][1], t, d - (.1 if t == 206 else 0), .3 + .14 * i, 1300 + 420 * i, att=.2)
    for t, n, d in ((198, 71, 1), (199, 74, 1), (200, 73, 1), (201, 76, 1), (202, 74, 1), (203, 78, 1), (204, 79, .5), (204.5, 81, .5), (205, 83, 1), (206, 81, .5), (206.5, 85, .5), (207, 88, .45)): s.pno(n, t, d, 80 + int(t - 198) * 2, .1, .3); s.pno(n - 12, t, d, 66 + int(t - 198) * 2, -.1)
    for i, n in enumerate((83, 86, 79)): s.bell(n, 204 + i * .5, 84, (-.6, 0, .6)[i], .5)
    s.dr('crash', 204, 5); s.pat(206, 207.5, B, {'k': '9...9...9...9...', 'hh': '6.5.6.5.6.5.6.5.'}); s.roll('sn2', 206, 207.5, 12, 3, 7); s.roll('tm', 207, 207.5, 4, 5, 8)
    # 208 the montage: the fullest part
    b = M / 4; G5 = {'k': '9..7..8.9..6..7.', 'sn': '....9.......9...', 'sn2': '.......3.4...3.5', 'hh': '7.5.7.5.7.5.7.5.', 'oh': '..6...6...6...6.', 'sh': '6.456.456.456.45', 'ride': '6...6...6...6...'}
    s.pat(208, 220, b, G5); s.line(208, 220 - .01, b, line2, v=1.1); comp(208, 220 - .01, 92, 3400, 1.2); arp(208, 220 - .01, b, (0, 2, 3, 1, 4, 3, 2, 3, 5, 3, 4, 2, 3, 1, 2, 3), 70, g=1.05); arp(208, 220 - .01, b, (5, None, None, 4, None, None, 5, None, 3, None, None, 4, None, None, 5, 4), 62, .6, inst='plk', g=.7)
    tune = ((69, 74, 78, 81), (76, 73, 76, 81), (78, 74, 78, 83), (81, 79, 78, 74), (81, 78, 74, 78), (79, 78, 76, 74), (76, 81, 85, 76))
    for i, (t, d, c) in enumerate(chords(208, 220 - .01)):
        s.stroke(t, c, 106, d * .95, i in (0, 2, 4, 6), .2); s.saw(V[c][1], t, d, .95, 3000)
        if i % 2: s.dr('crash', t, 5)
        for j, n in enumerate(tune[i]):
            for o, v in ((0, 98), (12, 84)): s.pno(n + o, t + j * b, b * 1.05, v, .05, .25)
            s.saw((n, n + 12), t + j * b, b * .9, .55, 4000, h=.25)
        s.roll(('th', 'tm', 'tl')[i % 3], t + b * 3.5, t + d, 2, 5, 7)
    # 220 planned next: half as busy
    b = .45; s.pat(220, 229, b, {'k': '9.....5.........', 'sn': '........7.......', 'hh': '5.3.5.3.5.3.5.33', 'sh': '4.3.4.3.4.3.4.3.'}); s.line(220, 229 - .01, b, ((0, 0, 7, 98), (8, 7, 4, 76), (12, 12, 4, 72))); comp(220, 229 - .01, 80, 2600, 1.25)
    arp(220, 229 - .01, b, (0, 2, 4, 3, 5, 3, 4, 2), 60, step=2)
    for i, (t, d, c) in enumerate(chords(220, 229 - .01)):
        s.stroke(t, c, 104, d * .95, i == 0); s.dr('sw', t, 6); s.saw(V[c][1], t, d, .5, 2000)
        for j, k2 in enumerate((5, 4, 3)): s.pno(V[c][2][k2], t + j * b, b * 1.6, 86 - 4 * j, (-.3, 0, .3)[j], .35); s.bell(V[c][2][k2], t + j * b, 62, (-.5, 0, .5)[j])
    # 229 everything gathers, then nothing, then the end
    for t, d, c in chords(229, 231.3): s.stroke(t, c, 108 if t < 230 else 114, d * .97); s.saw(V[c][1] + (V[c][2][4],), t, d, .9, 2400 if t < 230 else 3600, rel=.04); s.pad(V[c][1], t, d, 1.3, 3000, rel=.04)
    s.roll('sn2', 229, 231.2, 22, 2.5, 8.5); s.roll('tl', 229, 231, 8, 4, 7); s.pat(229, 231, B, {'k': '9...9...9...9...'}); [s.pno(n, 229 + i * .25, .3, 78 + 4 * i, 0, .2, rel=.08) for i, n in enumerate((67, 71, 74, 78, 73, 76, 81, 85))]
    s.stroke(231.5, 'D', 122, 3.2, True, .4); s.pno(26, 231.5, 5, 115, 0, .3, rel=1.); s.saw((50, 57, 62, 66), 231.5, 1.0, .9, 2600, rel=1.1); s.pad(V['D'][1] + (74,), 231.5, 2.7, 1.5, 2800, att=.02, rel=.7)
    for i in range(5): s.gtr(V['D'][2][(0, 2, 3, 4, 5)[i]], 232.5 + i * .25, .8, 48)
    for (t, n, d), (bn, vo) in zip(((234, 69, .9), (234.5, 74, .9), (235, 78, .9), (235.5, 76, 1.1), (236.5, 74, 3.)), ((43, (59, 62)), (None, ()), (None, ()), (45, (57, 62)), (38, (57, 64, 66)))):
        s.pno(n, t, d, 86, .05, .5, rel=.7); s.pno(n + 12, t, d, 52, .2, .6, rel=.7)
        if bn: s.pno(bn, t, 1.6 if bn > 40 else 3.2, 70, 0, .45, rel=.8)
        for q in vo: s.pno(q, t, 1.4 if bn > 40 else 3.2, 58, None, .5, rel=.8)
    s.pad(V['G'][1], 234, 1.4, .9, 1500, att=.4, rel=.5); s.pad(V['As'][1], 235.5, .9, .9, 1500, att=.2, rel=.5); s.pad(V['D'][1], 236.5, 2.2, 1., 1400, att=.2, rel=.5); s.bss(38, 236.5, 2.5, 66)
    for t, c, d, v in ((12, 'Bm', .9, 50), (18, 'D', .9, 45), (26, 'D', 1., 55), (34, 'Em', 1.2, 60), (59.5, 'G', .5, 60), (70, 'Em', 1., 55), (97, 'C', 1.4, 80), (105, 'Bm', 1., 55), (117, 'Bm', 1., 55), (127, 'G', 1.2, 65), (167, 'Bmo', 1.2, 55), (184, 'Bm', 1., 50), (192, 'D', .0, 0), (198, 'G', 1.2, 60), (220, 'G', .8, 60)):
        if d: s.rev(c, t, d, v)
    for t, d, g in ((18, 1., .08), (26, 1.2, .09), (47, 2.4, .20), (59.5, 1.4, .14), (82, 1.4, .16), (105, 1.2, .10), (127, 1.4, .12), (198, 1.4, .12), (207.6, 2.2, .20), (231.2, 2.0, .18)): s.cym(t, d, g)
    for t, b, v in ((26, .5, 3.5), (34, .5, 4.5), (55, .5, 6), (70, .5, 5), (86, .5, 7), (97, .5, 6), (117, .5, 5.5), (127, .5, 6), (139, .5, 6), (220, M / 4, 7)): s.fill(t, b, v)
    return s
