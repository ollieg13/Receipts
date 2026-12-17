"""The film's effects. Each is built from layers; several variants by a fixed seed. Time 0 of an effect is the cue's `at`:
the contact itself for tap, type, land, impact, number, tick, void, ballot, chime, shutter, pop, paper; the start of the movement for the others.
Without `dur` (build.py, defaults): rise, swell, count, print, drop last until the event they lead to; a whoosh on a cut, or up to 0.5 s before one, passes exactly at the cut;
a glide or whoosh before a land ends there. Chime, pop, number, impact, rise and lift take a note of the chord of that moment unless `pitch` is given.
With `dur`: whoosh and glide pass the ear a little after the middle; rise and swell are fullest at at + dur; drop hits the ground at at + dur;
count's last, stronger tick is at at + dur; print, type and paper last for dur. `pitch`: semitones (up to 36), or a MIDI note above that."""
import numpy as np
from scipy import signal
from dsp import *
import bank

def env(n, a, d): t = np.arange(n) / SR; return np.minimum(1, t / max(a, 1e-5)) * np.exp(-np.maximum(0, t - a) / d)
def noise(r, n, w=.6): m = r.standard_normal(n); s = r.standard_normal((n, 2)); return (m[:, None] * np.sqrt(1 - w * w) + s * w).astype(np.float32) * .3
def st(x): return np.repeat(x[:, None], 2, 1).astype(np.float32)
def modal(n, fs, ds, gs, r=None, det=.0):
    """a struck body: damped partials; left and right differ a little"""
    t = np.arange(n) / SR; x = np.zeros((n, 2))
    for f, d, g in zip(fs, ds, gs):
        for c in (0, 1): k = f * (1 + det * (r.random() - .5) if r is not None else 1); x[:, c] += g * np.sin(2 * np.pi * k * t) * np.exp(-t / d)
    return (x * np.minimum(1, t / .0003)[:, None]).astype(np.float32)
def boom(n, f0, f1, d, k=.03):
    t = np.arange(n) / SR; f = f1 + (f0 - f1) * np.exp(-t / k); return st(np.sin(2 * np.pi * np.cumsum(f) / SR) * np.minimum(1, t / .0015) * np.exp(-t / d))
def moving(r, n, fc, bw, gain, w=.7):
    """noise through a band that moves: fc(k), gain(k) over k = 0..1; bw in octaves"""
    N = 1024; x = noise(r, n + 2 * N, w); f, t, Z = signal.stft(x, SR, nperseg=N, noverlap=N * 3 // 4, axis=0); k = np.clip((t * SR - N) / n, 0, 1)
    lf = np.log2(np.maximum(f, 20))[:, None]; m = np.exp(-.5 * ((lf - np.log2(fc(k))[None]) / bw) ** 2) + .18 * np.exp(-.5 * ((lf - np.log2(fc(k) * 2.6)[None]) / (bw * .8)) ** 2)
    _, y = signal.istft(Z * (m * gain(k)[None])[:, None, :], SR, nperseg=N, noverlap=N * 3 // 4, time_axis=-1, freq_axis=0); y = y if y.shape[0] > 2 else y.T
    return y[N:N + n].astype(np.float32)
def move(x, a, b, t0=0, t1=1):
    k = np.linspace(0, 1, len(x)); p = np.clip(a + (b - a) * (3 * k ** 2 - 2 * k ** 3), -1, 1); q = (p + 1) * np.pi / 4; return x * np.stack([np.cos(q), np.sin(q)], 1).astype(np.float32) * 1.414
def mix(n, *parts):
    x = np.zeros((n, 2), np.float32)
    for at, g, y in parts: add(x, y, T(at), g)
    return x
def samp(s, g=1., cut=.4, f=None):
    x = np.array(s.x[s.on:s.on + T(cut)]); x = fade(x, .0005, .03)
    if f: x = f(x)
    return x / max(1e-6, np.abs(x).max()) * g
def st_ratio(p): return 2 ** (p / 12)
smooth = lambda k: 3 * k ** 2 - 2 * k ** 3

# name -> (x, level in dB at gain 1, send to the small room, send to the hall, ducks the music 0..1)
def tap(r, dur, p):
    n = T(.16); f = r.uniform(3000, 3700) * st_ratio(p); s = noise(r, n)
    glass = modal(n, [f, f * 1.83, f * 2.71], [.012, .007, .004], [.55, .30, .16], r, .004); skin = lp(s, 900) * env(n, .001, .010)[:, None] * 2.2; click = hp(s, 4500) * env(n, .0002, .0014)[:, None] * 1.3
    return mix(n, (0, 1.35, glass), (0, 1., skin), (0, 1.2, click), (0, .42, boom(n, 240 * st_ratio(p), 130, .026, .012)), (.0035, .5, hp(glass, 2500)[:n])), -9, .30, .03, .25
def key(r, p):
    n = T(.07); s = noise(r, n, .4); a = bp(s, 1700, 5200) * env(n, .0004, r.uniform(.004, .007))[:, None] * 2.4; b = modal(n, [r.uniform(300, 380) * st_ratio(p), 910, 2350], [.010, .005, .003], [.3, .24, .22], r, .02)
    return mix(n, (0, r.uniform(.8, 1.1), a), (0, .7, b), (r.uniform(.022, .034), .22, hp(a, 2500)))
def type_(r, dur, p):
    if not dur: return key(r, p), -13, .18, 0, 0
    n = T(dur + .1); x = np.zeros((n, 2), np.float32); t = 0.
    while t < dur - .02: add(x, key(r, p), T(t), r.uniform(.6, 1.)); t += max(.045, r.normal(1 / 12, .014)) + (.07 if r.random() < .12 else 0)
    return x, -13, .18, 0, 0
def whoosh(r, dur, p):
    d = dur or .6; n = T(d * 1.15); c = r.uniform(.5, .58); top = r.uniform(1500, 2100) * st_ratio(p); g = lambda k: np.exp(-.5 * ((k - c) / np.where(k < c, .20, .15)) ** 2)
    f = lambda k: 260 + (top - 260) * np.exp(-.5 * ((k - c) / .24) ** 2) * np.where(k > c, .82, 1)                                     # falls faster than it rose: it has passed
    s = r.choice([-1, 1]); a = move(moving(r, n, f, .75, g), -.75 * s, .75 * s); lo = move(moving(r, n, lambda k: f(k) * .22 + 60, .6, g), -.4 * s, .4 * s)
    return mix(n, (0, 1., a), (0, .8, lo)), -10, .12, .16, .15
def cut(r, dur, p):
    """a whoosh that belongs to a cut: it starts 0.22 s before and passes at the cut"""
    d = .72; n = T(d * 1.1); c = .33; top = r.uniform(1700, 2400) * st_ratio(p); g = lambda k: np.where(k < c, np.clip(k / c, 0, 1) ** 2.6, np.exp(-(k - c) / .17)); f = lambda k: np.where(k < c, 300 + (top - 300) * np.clip(k / c, 0, 1) ** 2, top * .80 * np.exp(-(k - c) / .42) + 120)
    s = r.choice([-1, 1]); a = move(moving(r, n, f, .8, g), -.8 * s, .8 * s); lo = move(moving(r, n, lambda k: f(k) * .2 + 60, .6, g), -.4 * s, .4 * s); return mix(n, (0, 1., a), (0, .9, lo)), -10, .12, .18, .15
LEAD = {'cut': .235}
def glide(r, dur, p):
    d = dur or 1.2; n = T(d * 1.1); g = lambda k: np.sin(np.pi * np.clip(k, 0, 1) ** .8) ** 1.5; f = lambda k: (420 + 620 * np.sin(np.pi * k)) * st_ratio(p); s = r.choice([-1, 1]); a = move(moving(r, n, f, .9, g, .85), -.6 * s, .6 * s)
    t = np.arange(n) / SR; k = t / t[-1]; air = move(moving(r, n, lambda k: 5200 + 1800 * k, .5, lambda k: g(k) * .22, .9), -.6 * s, .6 * s); return mix(n, (0, 1., a), (0, 1., air)), -16, .08, .2, 0
def lift(r, dur, p):
    d = dur or .55; n = T(d + .7); m = T(d); a = np.zeros((n, 2), np.float32); a[:m] = moving(r, m, lambda k: 500 * 2 ** (2.3 * k) * st_ratio(p), .7, lambda k: np.sin(np.pi * k ** .7) ** 1.3)
    f = 1174.66 * st_ratio(p + r.choice([0, 0, -5, 7])); gl = modal(n, [f, f * 2.005, f * 2.99], [.34, .2, .09], [.10, .06, .03], r, .003); t = np.arange(n) / SR; gl *= np.clip(t / (d * .7), 0, 1)[:, None] ** 1.5 * np.exp(-np.maximum(0, t - d * .7) / .25)[:, None]
    un = bp(noise(r, n), 700, 3800) * env(n, .001, .012)[:, None] * .7; return mix(n, (0, 1., a), (0, .9, gl), (0, 1., un)), -15, .2, .25, 0
def land(r, dur, p):
    n = T(.5); s = noise(r, n); f = r.uniform(84, 98) * st_ratio(p); card = bp(s, 450, 5200) * env(n, .0005, .014)[:, None] * 2.8; air = lp(hp(s, 180), 1100) * env(n, .012, .07)[:, None] * .7
    wood = modal(n, [f * 2.3, f * 4.1, f * 6.7], [.05, .03, .015], [.4, .34, .22], r, .01); return mix(n, (0, .62, boom(n, f * 2.2, f * .75, .075, .018)), (0, .9, card), (.004, .9, air), (0, .7, wood)), -8, .22, .08, .4
def impact(r, dur, p):
    n = T(2.6); s = noise(r, n); s *= np.minimum(1, np.arange(n)[::-1] / T(.6))[:, None]; k = samp(bank.drum('SoCal', 'Bd1', 36, .85, 1.), 1., .5); tom = samp(bank.drum('Brooklyn', 'TomLo', 43, .9, 2.), .8, 1.2); b = samp(bank.kit('Noise_Impact_DepthCharge', secs=2.), 1., 1.8, lambda x: lp(x, 2400))
    crack = (bp(s, 600, 6500) * env(n, .0004, .030)[:, None] * 2.2 + bp(s, 900, 7500) * env(n, .004, .22)[:, None] * .35); tail = lp(s, 700) * env(n, .03, .5)[:, None] * .8
    return mix(n, (0, .62, hp(boom(n, 130, 41.2 * st_ratio(p), .34, .045), 34)), (0, .7, k), (0, .75, hp(tom, 70)), (0, .75, hp(b, 120)), (0, 1.1, crack), (0, .9, hp(tail, 120)), (0, .5, modal(n, [196 * st_ratio(p), 293.7 * st_ratio(p), 587.3 * st_ratio(p), 1318], [.22, .16, .08, .03], [.3, .25, .14, .10], r, .004))), -6, .18, .40, 1.
def number(r, dur, p):
    """a heavy bevelled figure set down: stone and a little metal, in tune with D"""
    n = T(1.1); s = noise(r, n); f = 146.83 * st_ratio(p + r.choice([0, 0, 7])); body = modal(n, [f, f * 2.01, f * 2.98, f * 5.2, f * 8.4], [.20, .17, .12, .07, .04], [.4, .36, .3, .24, .18], r, .002)
    grit = bp(s, 1200, 7000) * env(n, .0004, .009)[:, None] * 3.0; return mix(n, (0, .62, boom(n, 170, 58, .10, .02)), (0, .85, body), (0, .8, grit)), -7, .25, .18, .5
def tick(r, dur, p):
    n = T(.05); f = r.uniform(2300, 2800) * st_ratio(p); return mix(n, (0, 1., modal(n, [f, f * 1.71, f * 2.63], [.006, .004, .002], [.6, .35, .2], r, .01)), (0, .7, hp(noise(r, n), 5000) * env(n, .0002, .001)[:, None])), -13, .2, .02, 0
def paper(r, dur, p):
    d = dur or .4; n = T(d + .15); s = noise(r, n, .8); g = np.zeros(n); m = int(d * 260); at = np.sort(r.random(m) ** .9) * d
    for a in at: i = T(a); L = T(r.uniform(.0008, .006)); L = min(L, n - i); g[i:i + L] += r.random() ** 3 * np.hanning(max(L, 2))[:L] * 3.2
    t = np.arange(n) / SR; sh = np.minimum(1, t / .004) * np.where(t < d, 1 - .6 * t / d, .4 * np.exp(-(t - d) / .03)); body = bp(s, 900, 4200) * (sh * .22)[:, None]; crack = bp(s, 1800 * st_ratio(p), 9500) * (g * sh)[:, None]
    first = bp(noise(r, n), 700, 5000) * env(n, .0015, .02)[:, None] * 1.1; return mix(n, (0, 1., crack), (0, 1., body), (0, 1., first)), -12, .2, .06, 0
def print_(r, dur, p):
    """thermal printer: a stepper motor pulls a line, stops, pulls the next"""
    d = dur or 1.5; n = T(d + .25); t = np.arange(n) / SR; line = .118; m = int(round(d / line)); line = d / max(1, m); u = np.zeros(n); x = np.zeros((n, 2), np.float32)
    for i in range(m):
        a, L = T(i * line), T(line * r.uniform(.66, .80)); w = np.ones(L); e = T(.005); w[:e] = np.linspace(0, 1, e); w[-e:] = np.linspace(1, 0, e); u[a:a + L] = np.maximum(u[a:a + L], (w * r.uniform(.8, 1))[:n - a]); add(x, key(r, -5), a, .32)
    f = 293.66 * st_ratio(p) * (1 + .012 * np.sin(2 * np.pi * 7 * t)); ph = np.cumsum(f) / SR; buzz = signal.lfilter([1], [1, -.6], np.tanh(3 * np.sin(2 * np.pi * ph)) * .25 + .18 * np.sin(2 * np.pi * ph * 4.01) + .10 * np.sin(2 * np.pi * ph * 7.02))
    motor = bp(st(buzz), 260, 4200) * u[:, None]; head = bp(noise(r, n, .6), 2600, 8200) * (u * (.65 + .35 * np.sin(2 * np.pi * ph * .5) ** 2))[:, None]; pap = bp(noise(r, n, .8), 900, 3000) * u[:, None] * .4
    cut = bp(noise(r, T(.12)), 1500, 9000) * env(T(.12), .001, .022)[:, None] * 2.; return mix(n, (0, .5, motor), (0, .6, head), (0, .7, pap), (0, 1., x), (d, .9 if d > .8 else 0, cut)), -15.5, .22, .05, 0
def count(r, dur, p):
    d = dur or .9; m = int(np.clip(7 + d * 13, 8, 60)); k = np.arange(m) / (m - 1); ts = d * k ** 1.75; x = np.zeros((T(d + .12), 2), np.float32)
    for i, a in enumerate(ts): add(x, tick(r, 0, p - 4 + 5 * k[i])[0], T(a), (.4 + .4 * k[i]) if i < m - 1 else 1.25)
    return x, -13, .2, .03, 0
def rise(r, dur, p):
    d = dur or .7; n = T(d); t = np.arange(n) / SR; k = t / d; a = moving(r, n, lambda k: 300 * 2 ** (4.0 * k ** 1.3), .7, lambda k: (.06 + .94 * k ** 2.2), .9); x = np.zeros((n, 2))
    for q, (iv, g) in enumerate(((0, 1), (7, .6), (12, .5))):
        for c in (0, 1): f = 146.83 * st_ratio(p + iv) * (1 + (.004 if c else -.004)); f = f * 2 ** ((k - 1) * .5); x[:, c] += g * signal.sawtooth(2 * np.pi * np.cumsum(f) / SR)
    x = lp(x.astype(np.float32), 2200) * (k ** 2.4 * .12)[:, None]; return fade(mix(n, (0, 1., a), (0, 1., x)), .01, .012), -11, .05, .22, .2
def fall(r, dur, p): return drop(r, dur, p, 0)
def drop(r, dur, p, ground=1.2):
    d = dur or .4; n = T(d + .5); t = np.arange(n) / SR; k = np.clip(t / d, 0, 1); f = 420 * st_ratio(p) * 2 ** (-2.6 * k ** 1.6); tone = np.sin(2 * np.pi * np.cumsum(f) / SR) * (k ** .7 * .16 + .03) * (t < d); tone = st(tone * np.minimum(1, t / .01)); m = T(d); a = np.zeros((n, 2), np.float32)
    a[:m] = moving(r, m, lambda k: 1500 * 2 ** (-2.2 * k), .7, lambda k: .15 + .85 * k ** 1.2); a[:m] *= np.minimum(1, np.arange(m)[::-1] / T(.004))[:, None]; return mix(n, (0, .7, lp(tone, 900)), (0, .7, a), (d, ground, land(r, 0, p - 2)[0])), -9, .22, .1, .35
def void(r, dur, p):
    """dry and final: a stamp, and the colour drained out below it"""
    n = T(1.0); s = noise(r, n); t = np.arange(n) / SR; st1 = samp(bank.drum('Brooklyn', 'Sn1:SideSt', 37, .9, .5), 1., .12, lambda x: lp(x, 4200)); thud = boom(n, 190, 50, .085, .018) * .75; slap = bp(s, 300, 1900) * env(n, .0005, .020)[:, None] * 2.2
    f = 233.08 * st_ratio(p) * 2 ** (-1.4 * np.minimum(t / .55, 1)); dr = lp(st(signal.sawtooth(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / .20) * np.minimum(1, t / .02)), 700) * .22; return mix(n, (0, 1.1, thud), (0, .8, st1), (0, 1., slap), (.03, 1., dr)), -6, .12, .03, .6
def ballot(r, dur, p):
    n = T(.7); a = paper(r, .13, -3)[0]; f = r.uniform(170, 190) * st_ratio(p); box = modal(T(.3), [f, f * 1.62, f * 2.9, f * 4.4], [.055, .04, .02, .01], [.6, .4, .22, .1], r, .01); return mix(n, (0, .9, a), (0, .5, tick(r, 0, -7)[0]), (0, .5, key(r, 0)), (.15, .9, box), (.15, .6, bp(noise(r, T(.1)), 400, 2400) * env(T(.1), .0006, .01)[:, None]), (.15, .6, boom(T(.3), 160, 70, .07, .02))), -9, .25, .1, .2
def chime(r, dur, p):
    n = T(3.2); f = 1174.66 * st_ratio(p if abs(p) <= 36 else p - 86); x = modal(n, [f, f * 2.0, f * 3.01, f * 5.43, f * .5], [.62, .34, .14, .05, .5], [.5, .16, .07, .05, .14], r, .0003); s = hp(noise(r, n), 5000) * env(n, .0003, .002)[:, None]; return mix(n, (0, 1., fade(x, 0, .8)), (0, .3, s)), -14, .15, .45, 0
def shutter(r, dur, p):
    n = T(.28); x = np.zeros((n, 2), np.float32); g = T(.1)
    for a, q, f in ((0, 1., 1900), (.016, .45, 3100), (.068, .85, 1500), (.083, .4, 2600)): add(x, bp(noise(r, g), 900, 8500) * env(g, .0003, .0045)[:, None] * 2.2 + modal(g, [f, f * 1.9, f * 3.1], [.008, .005, .003], [.5, .3, .2], r, .02), T(a * r.uniform(.95, 1.05)), q)
    return mix(n, (0, 1., x), (0, .6, boom(n, 240, 130, .02, .01)), (.02, .25, bp(noise(r, T(.05)), 1500, 4000) * env(T(.05), .01, .02)[:, None])), -9, .28, .05, .1
def pop(r, dur, p):
    n = T(.2); t = np.arange(n) / SR; f = 293.66 * st_ratio(p) * (1 + .55 * (1 - np.exp(-t / .016))); a = st(np.sin(2 * np.pi * np.cumsum(f) / SR) * np.minimum(1, t / .0015) * np.exp(-t / .035)); return mix(n, (0, 1., a), (0, .4, lp(noise(r, n), 1800) * env(n, .0005, .004)[:, None])), -14, .25, .12, 0
def swell(r, dur, p):
    d = dur or 1.5; n = T(d); c = np.array(bank.drum('Brooklyn', 'CrR:all', 57, .45, 5.).x[:n])[::-1].copy(); m = len(c); x = np.zeros((n, 2), np.float32); x[n - m:] = hp(c, 250); k = np.linspace(0, 1, n)[:, None] ** 1.6
    a = moving(r, n, lambda k: 350 + 1400 * k ** 2, .9, lambda k: .05 + .95 * k ** 2, .9); return fade(mix(n, (0, .8, x * k), (0, .7, a)), .02, .02), -12, .05, .3, .1
FX = {'tap': tap, 'type': type_, 'whoosh': whoosh, 'glide': glide, 'lift': lift, 'land': land, 'impact': impact, 'number': number, 'tick': tick, 'paper': paper, 'print': print_, 'count': count, 'rise': rise, 'drop': drop, 'void': void, 'ballot': ballot, 'chime': chime, 'shutter': shutter, 'pop': pop, 'swell': swell}
INNER = {'cut': cut, 'fall': fall}
ALIAS = {'click': 'tap', 'press': 'tap', 'hit': 'impact', 'boom': 'impact', 'thud': 'land', 'thump': 'land', 'slide': 'glide', 'swoosh': 'whoosh', 'fly': 'whoosh', 'roll': 'count', 'riser': 'rise', 'bell': 'chime', 'ping': 'chime', 'note': 'chime', 'fall': 'drop', 'stamp': 'void', 'key': 'type', 'keys': 'type', 'camera': 'shutter', 'bubble': 'pop', 'blip': 'pop', 'tear': 'paper', 'rustle': 'paper', 'printer': 'print', 'vote': 'ballot', 'turn': 'whoosh', 'coin': 'chime', 'flip': 'paper', 'sweep': 'glide', 'shimmer': 'lift', 'up': 'lift'}
warned = set()
def name_of(n):
    if n in FX or n in INNER: return n
    import difflib; m = ALIAS.get(n) or next((a for a in FX if a in n), None) or next((ALIAS[a] for a in ALIAS if a in n), None) or (difflib.get_close_matches(n, list(FX) + list(ALIAS), 1, .5) or ['tick'])[0]; m = ALIAS.get(m, m)
    if n not in warned: warned.add(n); print(f'  ! unknown effect "{n}": using "{m}"')
    return m
VARIANTS = 6; _c = {}
def make(name, dur=None, p=0., i=0):
    k = (name, round(dur or 0, 3), round(p, 2), i % VARIANTS)
    if k not in _c:
        r = np.random.default_rng([sum(map(ord, name)) * 131, i % VARIANTS, 17]); x, db, room, hall, duck = (FX.get(name) or INNER[name])(r, dur, p); pk = np.abs(x).max(); _c[k] = (x / pk * 10 ** (db / 20), room, hall, duck)
    return _c[k]
