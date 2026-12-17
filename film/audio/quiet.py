"""Music for the product film, arranged from recorded loop sets that were made to be played together (Logic's Apple Loops). No notes are composed here.

python3 film/audio/quiet.py --option N    option N (1 to 6) + interface sounds -> demo/.ad/film3d/audio/mix.wav   (48 kHz, 24 bit, as long as the film; -20 LUFS for option 6, -18 for the others)
python3 film/audio/quiet.py --build       options 1 to 5 alone -> demo/.ad/film3d/audio/quiet/option-N.wav (-20 LUFS) and 50 s samples option-N.m4a
python3 film/audio/quiet.py --check       measurements: tempo, key, tuning, loop joins, agreement of the layers

Every loop runs at its own tempo and pitch; only the sample rate is converted (44.1 to 48 kHz). Layers change at loop or half-loop boundaries (4 or 2 bars).
Interface sounds come from demo/.ad/film3d/cues.json [{at, sfx, gain, pan}]. "tap" is a button (see button()), "key" and "space" are letters; both use recordings in demo/.ad/film3d/audio/ui/*.wav, the iPhone keyboard sounds that come with the iOS simulator. "end" is the film's length. Every other name is ignored."""
import json, os, subprocess, sys, wave
import numpy as np
from scipy import signal, ndimage, fft
sys.dont_write_bytecode = True; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import caf
from dsp import SR, T, lp, hp, shelf, peak, pan, lufs, lufs_blocks, true_peak
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../'); OUT = ROOT + 'demo/.ad/film3d/audio/'; CUES = ROOT + 'demo/.ad/film3d/cues.json'
# LOOPS: where Logic and GarageBand install their loops. They are not part of this project: without the packs that SETS and CALM
# name, the script stops with an IOError. N: length of the music in samples; the main part below sets it to the film's length.
LOOPS = '/Library/Audio/Apple Loops/Apple/'; N = T(240)

# layer: (file, level in LUFS while it sounds, low-pass in Hz, how it starts and stops)
#   'soft'   fades in from the boundary and out after it (held sounds)
#   'struck' fades end at the boundary, so that the first chord is whole and the last one has rung out (piano, guitar)
# plan: (position in loops counted from `first`, layers that sound from there). `first` is the time of the first loop boundary in seconds.
# From `thin` to `full` the sum is darker (gentle low-pass).
SETS = {
 1: dict(name='Longing', dir='01 Hip Hop/', first=9.0, thin=(11.5, 1500), full=16, layers={
      'pad':     ('Longing Pad', -25, 3500, 'soft'),
      'keys':    ('Longing Electric Piano', -24, 6000, 'struck'),
      'bass':    ('Longing Bass', -27, 900, 'soft'),
      'pulse':   ('Longing Synth 01', -30, 3500, 'soft'),
      'strings': ('Longing Strings 02', -30, 4000, 'soft'),
      'high':    ('Longing Strings 01', -31, 3500, 'soft'),
      'air':     ('Longing Synth 02', -30, 5000, 'soft'),
      'beat':    ('Longing Beat', -31, 4500, 'soft')},
    plan=[(-1, 'pad'), (0, 'pad keys'), (1, 'pad keys bass'), (2, 'pad keys bass pulse beat'), (4, 'pad keys bass strings beat'), (6, 'pad bass pulse beat air'),
          (8, 'pad keys bass strings beat'), (10, 'pad keys bass pulse high'), (11.5, 'pad keys'), (13.5, 'pad strings'), (15, 'pad keys'), (16, 'pad keys bass pulse beat'),
          (17.5, 'pad keys bass strings beat'), (19, 'pad keys bass'), (19.25, 'pad keys'), (19.5, 'pad')]),
 2: dict(name='Chill Melody', dir='07 Chillwave/', first=9.4, thin=(14.5, 1400), full=19.5, layers={
      'chords':  ('Chill Melody Guitar Chords', -23, 4000, 'soft'),
      'bass1':   ('Chill Melody Bass 01', -27, 900, 'soft'),
      'bass2':   ('Chill Melody Bass 02', -27, 900, 'soft'),
      'synth1':  ('Chill Melody Synth 01', -28, 3500, 'soft'),
      'synth2':  ('Chill Melody Synth 02', -28, 3500, 'soft'),
      'lead':    ('Chill Melody Lead Guitar', -32, 3000, 'soft')},
    plan=[(-1, 'chords'), (0, 'chords bass2'), (2.5, 'chords bass2 synth2'), (5, 'chords bass1 synth1'), (8, 'chords bass2 lead'), (10, 'chords bass1 synth2'),
          (12, 'chords bass2 synth1'), (14.5, 'chords'), (16, 'chords synth1'), (18, 'chords'), (19, 'chords bass2'), (19.5, 'chords bass2 synth2'), (21.5, 'chords bass1 synth1'),
          (23, 'chords bass1'), (23.25, 'chords')]),
 3: dict(name='Yearning', dir='01 Hip Hop/', first=60 / 70 * 10, thin=(10, 1500), full=14, layers={
      'pad':     ('Yearning Synth Pad', -26, 3000, 'soft'),
      'keys':    ('Yearning Electric Piano', -25, 5000, 'struck'),
      'piano':   ('Yearning Piano', -25, 5500, 'struck'),
      'guitar':  ('Yearning Acoustic Guitar', -27, 6000, 'struck'),
      'sub':     ('Yearning Sub Bass', -31, 400, 'soft'),
      'drone':   ('Yearning Synth Drone', -32, 2500, 'soft'),
      'arp':     ('Yearning Synth Arp', -33, 2500, 'soft'),
      'beat':    ('Yearning Beat', -31, 3500, 'soft')},
    plan=[(-1, 'pad'), (0, 'pad keys'), (1, 'pad keys sub'), (2, 'pad keys piano sub beat'), (4, 'pad keys sub beat arp'), (6, 'pad piano guitar sub beat'), (8, 'pad keys piano sub arp beat'),
          (10, 'pad piano'), (12, 'pad keys'), (13, 'pad keys drone'), (14, 'pad keys piano sub beat'), (15, 'pad keys piano sub beat arp'), (16, 'pad keys piano'), (16.25, 'pad keys'), (16.5, 'pad')]),
 # bright, 120 bpm: a bar is 2 s, a unit of the plan 8 s; starts with the film
 4: dict(name='Disco Delight', dir='09 Disco Funk/', first=0, thin=(15, 2500), full=16.75, layers={
      'keys':    ('Disco Delight Electric Piano 01', -22, 9000, 'struck'),
      'piano':   ('Disco Delight Piano', -25, 9000, 'struck'),
      'guitar':  ('Disco Delight Rhythm Guitar', -27, 8000, 'struck'),
      'clav':    ('Disco Delight Clav', -30, 6000, 'struck'),
      'bass':    ('Disco Delight Bass', -23, 2500, 'struck'),
      'kick':    ('../07 Chillwave/Minimal Backbeat 01', -25, 9000, 'struck'),
      'snare':   ('../07 Chillwave/Minimal Backbeat 02', -29, 12000, 'struck')},
    plan=[(0, 'keys'), (.5, 'keys kick'), (1.5, 'keys kick bass'), (2, 'keys kick bass snare'), (4.5, 'keys kick bass snare guitar'), (6.5, 'keys kick bass snare'), (8, 'keys piano kick bass snare guitar'),
          (11.5, 'keys kick bass snare clav'), (13.5, 'keys piano kick bass snare'), (15, 'keys'), (16.25, 'keys bass'), (16.75, 'keys kick bass snare'), (19, 'keys piano kick bass snare guitar'),
          (23.5, 'keys kick bass snare'), (24.5, 'keys piano kick bass snare guitar'), (25.5, 'keys')]),
 # calm and warm, 120 bpm: acoustic guitar over a held synth, hardly any drums. G major; F major (Simple Melody) from 144 to 176 s. 'clean' and 'held' layers start and stop on the beat, so that the two keys never sound together
 5: dict(name='Moving Pictures', dir='07 Chillwave/', first=0, thin=(15, 1800), full=16.75, layers={
      'guitar':  ('Moving Pictures Acoustic Guitar', -22, 6000, 'clean'),
      'strum':   ('Moving Pictures Rhythm Guitar', -23.5, 5500, 'clean'),
      'synth':   ('Moving Pictures Synth', -26, 3500, 'held'),
      'bass':    ('Moving Pictures Bass', -28, 700, 'clean'),
      'pulse':   ('Minimal Backbeat 01', -35, 2200, 'clean'),
      'guitar2': ('Simple Melody Guitar', -20.5, 5500, 'clean'),
      'synth2':  ('Simple Melody Synth', -25, 3000, 'held'),
      'bass2':   ('Simple Melody Bass', -28, 700, 'clean')},
    plan=[(0, 'guitar synth'), (2.75, 'guitar synth bass'), (4.5, 'guitar synth bass strum'), (7, 'strum synth bass pulse'), (8, 'guitar synth bass strum pulse'), (10.25, 'guitar synth bass strum'),
          (11.5, 'guitar synth bass strum pulse'), (13.5, 'strum synth bass'), (15, 'synth'), (16.25, 'synth guitar'), (16.75, 'guitar synth bass'), (18, 'guitar2 synth2'), (19, 'guitar2 synth2 bass2 pulse'),
          (21.5, 'guitar2 synth2'), (22, 'guitar synth bass strum pulse'), (24.5, 'guitar synth bass strum'), (25.5, 'guitar synth')]),
}

# 6, the calmest: slow piano chords and a warm guitar (80 bpm), both in D, one after the other; no drums, no strumming, no bass line. (file, from, to) in loops, laid end to end from 0:00.
# A long soft reverberation made from the parts themselves holds the chords and covers the changes.
PIANO, GUITAR = 'Magnetic Imperfections/Seeing the Signs Piano ', 'Magnetic Imperfections/All You Know Guitar '
CALM = [(PIANO + '01', 0, 1), (GUITAR + '01', 0, 1), (GUITAR + '02', 0, 1), (GUITAR + '01', 0, 1), (GUITAR + '02', 0, 1), (PIANO + '02', 0, 1), (PIANO + '01', 0, 1),
        (GUITAR + '01', 0, 1), (GUITAR + '02', 0, .5), (PIANO + '02', 0, 1), (PIANO + '01', 0, 1)]
def tuning(x):
    """Cents from A = 440 Hz."""
    F = np.abs(np.fft.rfft(x.mean(1) * np.hanning(len(x)))); f = np.fft.rfftfreq(len(x), 1 / SR); k = (f > 110) & (f < 1500); c = 1200 * np.log2(f[k] / 440); return float(np.angle((F[k] ** 2 * np.exp(2j * np.pi * c / 100)).sum()) / 2 / np.pi * 100)
# Option 6: the parts of CALM one after another, each made equally loud first, then the reverberation, a fade in over 1.2 s and a
# fade out over the last 4.5 s.
def calm():
    mix = np.zeros((N, 2), np.float32); at = 0; parts = {}
    for f, a, b in CALM:
        if f not in parts:
            x = loop(f); x = shelf(np.tile(x, (2, 1)), 900, 3 if f.startswith(PIANO) else 6)[len(x):]; x = limit(np.tile(x * 10 ** ((-22 - lufs(np.tile(x, (2, 1)))) / 20), (3, 1)), -17 if f.startswith(PIANO) else -12, .02, .6)[0][len(x):2 * len(x)]
            parts[f] = x * 10 ** (((-24 if f.startswith(PIANO) else -22) - lufs(np.tile(x, (2, 1)))) / 20)
        x = parts[f]; y = x[int(a * len(x)):int(b * len(x))].copy(); k, e = T(.012), T(.45)
        if at: y[:k] *= s_curve(k)[:, None]
        y[-e:] *= s_curve(e)[::-1][:, None]; n = min(len(y), N - at)
        if n > 0: mix[at:at + n] += y[:n]
        at += len(y)
    n = T(7); t = np.arange(n) / SR; h = np.random.default_rng(11).standard_normal((n, 2)).astype(np.float32) * (np.exp(-t / 1.5) * np.minimum(1, t / .12))[:, None]; h = hp(lp(h, 3000, 1), 170); h = h / np.sqrt((h ** 2).sum(0))
    wet = np.stack([signal.oaconvolve(mix[:, c], h[:, c])[:N] for c in (0, 1)], 1).astype(np.float32); mix = hp(mix + wet * 10 ** (-5 / 20), 45)
    e = np.ones(N, np.float32); k = T(1.2); e[:k] = s_curve(k); i, j = N - T(4.5), N - T(.3); e[i:j] = s_curve(j - i)[::-1]; e[j:] = 0; return mix * e[:, None]

def loop(path):
    """One loop at 48 kHz, converted as a circle, so that its end runs into its start exactly as in the original; a step left at the join is spread over 5 ms."""
    x, r = caf.read(LOOPS + path + '.caf'); m = int(round(len(x) * SR / r))
    if r != SR: X = fft.rfft(x, axis=0); X = X[:m // 2 + 1] if m // 2 + 1 <= len(X) else np.concatenate([X, np.zeros((m // 2 + 1 - len(X), 2), X.dtype)]); x = fft.irfft(X, m, axis=0) * (m / len(x))
    k = 240; x = x.copy(); x[-k:] += (x[0] - x[-1]) * (.5 - .5 * np.cos(np.linspace(0, np.pi, k)))[:, None]
    return x.astype(np.float32)
def s_curve(n): return (.5 - .5 * np.cos(np.linspace(0, np.pi, n))).astype(np.float32)
def bridge(x):
    """The loops of held sounds are faded over a few ms at both ends, which leaves a small hole at the join: it is filled with the sound just before it, at the delay that fits its wave best."""
    c = len(x) // 2; y = np.roll(x, c, axis=0); a, m, n = c - T(.014), T(.02), T(.024); v = y.mean(1); ref = v[a - m:a]
    p = max(range(T(.03), T(.06)), key=lambda p: (ref @ v[a - p - m:a - p]) / (np.sqrt((v[a - p - m:a - p] ** 2).sum()) + 1e-6)); e = y[a - p:a - p + n].copy()
    w = np.ones(c - a, np.float32); w[:T(.004)] = s_curve(T(.004)); k = a + n - c; y[a:c] = y[a:c] * (1 - w)[:, None] + e[:c - a] * w[:, None]; y[c:c + k] += e[c - a:] * s_curve(k)[::-1][:, None]
    return np.roll(y, -c, axis=0)
def room():
    """A small soft reverberation from decaying noise, 2 s, dark."""
    n = T(2); t = np.arange(n) / SR; h = np.random.default_rng(7).standard_normal((n, 2)).astype(np.float32) * (np.exp(-t / .42) * np.minimum(1, t / .03))[:, None]
    h = np.concatenate([np.zeros((T(.012), 2), np.float32), hp(lp(h, 2600, 1), 220)]); return h / np.sqrt((h ** 2).sum(0))
ROOM = {'soft': -11, 'struck': -9, 'clean': -8, 'held': -11}                                                                     # dB against the dry sound; no bass, no drums
def spans(plan, name):
    """[(from, to)] in loops"""
    o = []
    for i, (p, l) in enumerate(plan):
        e = plan[i + 1][0] if i + 1 < len(plan) else 1e9
        if name in l.split():
            if o and o[-1][1] == p: o[-1][1] = e
            else: o.append([p, e])
    return o

def music(opt):
    """The arrangement, before loudness is set."""
    if opt == 6: return calm()
    S = SETS[opt]; mix = np.zeros((N, 2), np.float32); wet = np.zeros((N, 2), np.float32)
    for name, (f, level, cut, kind) in S['layers'].items():
        x = loop(S['dir'] + f); L = len(x); x = bridge(x) if kind in ('soft', 'held') and name != 'beat' else x; first = T(S['first'])
        beats = int(float(meta(f, S['dir'])['beat count'])); unit = L * 16 // beats                    # positions count in loops of 4 bars
        g = np.zeros(N, np.float32)
        for a, b in spans(S['plan'], name):
            i, j = first + int(a * unit), min(N, first + int(min(b, 99) * unit)); fi, fo = {'soft': (T(3.2), T(3.2)), 'struck': (T(1), T(2)), 'clean': (T(.008), T(.5)), 'held': (T(.6), T(.7))}[kind]
            if name == 'beat': fi = T(4)
            v = np.zeros(N, np.float32)
            if i <= 0: i = 0; v[:j] = 1
            elif kind == 'soft': v[i:j] = 1; n = min(fi, N - i); v[i:i + n] = s_curve(fi)[:n]
            elif kind in ('clean', 'held'): v[i:j] = 1; n = min(fi, N - i); v[i:i + n] = s_curve(fi)[:n]
            else: v[i:j] = 1; v[max(0, i - fi):i] = s_curve(fi)[-min(i, fi):]
            if j < N:
                if kind == 'soft': n = min(fo, N - j); v[j:j + n] = s_curve(fo)[::-1][:n]
                else: v[j - fo:j] *= s_curve(fo)[::-1]
            g = np.maximum(g, v)
        x = lp(np.tile(x, (2, 1)), cut, 1 if cut > 1000 else 2)[L:]; x = x * 10 ** ((level - lufs(np.tile(x, (2, 1)))) / 20)
        if kind in ('struck', 'clean') or name == 'beat':                                                           # softer touch: the first moment of each note at most 12 dB above the level of the part
            x = limit(np.tile(x, (3, 1)), level + 12, .008, .25)[0][L:2 * L]; x = x * 10 ** ((level - lufs(np.tile(x, (2, 1)))) / 20)
        y = np.tile(x, (int(np.ceil(N / L)) + 2, 1)); o = (-first) % L; y = y[o:o + N]
        y = y * g[:, None]; mix += y
        if name not in ('beat', 'pulse') and cut > 1000: wet += y * 10 ** (ROOM[kind] / 20)
    h = room(); mix += np.stack([signal.oaconvolve(wet[:, c], h[:, c])[:N] for c in (0, 1)], 1).astype(np.float32)
    mix = hp(mix, 32); mix = peak(shelf(mix, 7000, -2), 2200, -2, .7)                                   # room for the voice
    th, dark = S['thin']; unit = T(16 * 60 / bpm(opt)); a, b = T(S['first']) + int(th * unit), T(S['first']) + int(S['full'] * unit); w = np.zeros(N, np.float32); k = T(5)
    w[a:b] = 1; w[a:a + k] = s_curve(k); w[b - k:b] = s_curve(k)[::-1]; mix += (lp(mix, dark, 1) - mix) * w[:, None]
    e = np.ones(N, np.float32); s = T(7 if opt < 4 else .8); e[:s] = np.sin(np.linspace(0, np.pi / 2, s)) ** 2; i, j = (T(231), T(239.5)) if opt < 4 else (N - T(5), N - T(.3)); e[i:j] = s_curve(j - i)[::-1] ; e[j:] = 0
    return mix * e[:, None]

def meta(f, d):
    b = open(LOOPS + d + f + '.caf', 'rb').read(); o = {}
    for k in ('beat count', 'key signature', 'key type'):
        i = b.find(k.encode() + b'\0')
        if i >= 0: i += len(k) + 1; o[k] = b[i:b.index(b'\0', i)].decode()
    return o
def bpm(opt):
    S = SETS[opt]; f = next(iter(S['layers'].values()))[0]; x, r = caf.read(LOOPS + S['dir'] + f + '.caf'); return float(meta(f, S['dir'])['beat count']) * 60 * r / len(x)

def limit(x, ceil_db, look=.005, rel=.15):
    """Looks ahead, on the 4x oversampled peak."""
    c = 10 ** (ceil_db / 20); pk = np.zeros(len(x), np.float32); S = SR * 10
    for i in range(0, len(x), S):
        a, b = max(0, i - 64), min(len(x), i + S + 64); m = np.abs(signal.resample_poly(x[a:b], 4, 1, axis=0)).max(1)[:(b - a) * 4].reshape(-1, 4).max(1); e = min(len(x), i + S); pk[i:e] = m[i - a:i - a + e - i]
    need = 20 * np.log10(np.maximum(pk, 1e-9) / c)
    if need.max() <= 0: return x, 0.
    L = T(look); g = ndimage.maximum_filter1d(np.maximum(need, 0), 4 * L + 1); w = np.hanning(2 * L + 1); g = np.maximum(g, 0)
    d = signal.lfilter([1 - np.exp(-1 / (rel * SR))], [1, -np.exp(-1 / (rel * SR))], g); g = signal.oaconvolve(np.maximum(g, np.minimum(d, g.max())), w / w.sum(), 'same')
    return x * (10 ** (-g / 20)).astype(np.float32)[:, None], float(g.max())
# Sets the loudness (target, LUFS) and cuts the peaks (ceil, dB). Three times, because cutting the peaks lowers the loudness
# again. Returns the sound and the strongest reduction in dB.
def master(x, target, ceil):
    for _ in range(3): x = x * 10 ** ((target - lufs(x)) / 20); x, g = limit(x, ceil)
    return x.astype(np.float32), g
def wav(path, x):
    assert len(x) == N; q = np.clip(np.round(x.astype(np.float64) * 8388607), -8388608, 8388607).astype('<i4'); b = q.reshape(-1, 1).view(np.uint8).reshape(-1, 4)[:, :3].tobytes()
    with wave.open(path + '.tmp', 'wb') as w: w.setnchannels(2); w.setsampwidth(3); w.setframerate(SR); w.writeframes(b)
    os.replace(path + '.tmp', path)

# A recorded interface sound as one channel that starts where it gets loud, with its loudest sample at 1. The files are in
# demo/.ad/film3d/audio/ui/, which is not committed, and no script makes them.
def ui(name):
    with wave.open(OUT + f'ui/{name}.wav') as w: x = np.frombuffer(w.readframes(w.getnframes()), '<i2').reshape(-1, w.getnchannels()).mean(1).astype(np.float32) / 32768
    x = hp(x[:, None], 60)[:, 0]; x = x[max(0, int(np.argmax(np.abs(x) > .02 * np.abs(x).max())) - 24):]; x[-96:] *= np.linspace(1, 0, 96); return x / np.abs(x).max()
PEAK = {'key': -36.0, 'space': -36.0, 'tap': -9.5}                                                     # dBFS of the loudest moment
def turned(x, v): n = int(len(x) / v); return np.interp(np.arange(n) * v, np.arange(len(x)), x).astype(np.float32)
def sparse(cues):
    """Typing is barely there: every third letter of the sign-up, very soft, and nothing after it. Buttons: all of them, at least 1.1 s apart. No pauses in the music."""
    o = []; last = -9; n = 0
    for q in sorted(cues, key=lambda q: q['at']):
        if q.get('sfx') in ('key', 'space'):
            n += 1
            if q['at'] < 12 and n % 3 == 1: o.append(q)
        elif q.get('sfx') == 'tap' and q['at'] - last >= 1.1: o.append(q); last = q['at']
    return o
def button(v=1.0, seed=0):
    """A soft, round press: a recorded click, lowered and without its sharp top, over a short low body (a falling low tone, gone after 60 ms), then a lighter release after 90 ms, in a small room."""
    n = T(.5); t = np.arange(n) / SR; o = np.zeros(n, np.float32); rng = np.random.default_rng(seed)
    def add(x, at, db): i = T(at); m = min(len(x), n - i); o[i:i + m] += x[:m] * 10 ** (db / 20)
    soft = lambda x, cut: lp(np.repeat(x[:, None], 2, 1), cut, 2)[:, 0]
    click = soft(turned(ui('key_press_modifier'), .66 * v), 3400); click = click / np.abs(click).max(); tick = soft(turned(ui('Tock'), .55 * v), 1900); tick = tick / np.abs(tick).max()
    f = v * (118 + 60 * np.exp(-t / .012)); body = (np.sin(2 * np.pi * np.cumsum(f) / SR) * np.minimum(1, t / .0025) * np.exp(-t / .021)).astype(np.float32)
    add(click, 0, 0); add(tick, .001, -5); add(body, 0, -6); add(click, .09 + rng.uniform(-.008, .008), -13); add(body, .09, -20)
    k = T(.16); h = rng.standard_normal(k) * np.exp(-np.arange(k) / SR / .035); h = soft(h.astype(np.float32), 2200); h /= np.sqrt((h ** 2).sum()); o = o + signal.oaconvolve(o, h)[:n].astype(np.float32) * 10 ** (-17 / 20)
    o[-T(.05):] *= np.linspace(1, 0, T(.05)); return (o / np.abs(o).max()).astype(np.float32)
def interface(cues):
    """Letters: the same recording, a little higher or lower each time. Buttons: four versions of one press, in turn."""
    o = np.zeros((N, 2), np.float32); rng = np.random.default_rng(4); S = {n: ui(n) for n in ('keyboard_press_normal', 'keyboard_press_clear')}; B = [button(v, i) for i, v in enumerate((1.0, .95, 1.04, .98))]; k = [0, 0]
    def put(x, at, db, p):
        i = T(at); n = min(len(x), N - i)
        if i >= 0 and n > 0: o[i:i + n] += pan(np.repeat(x[:n, None], 2, 1), p) * 10 ** (db / 20)
    for q in cues:
        s = q.get('sfx'); g = 20 * np.log10(max(.05, min(1, float(q.get('gain') or 1)))); p = float(np.clip(q.get('pan') or 0, -1, 1)) * .4
        if s in ('key', 'space'): put(turned(S['keyboard_press_clear' if s == 'space' else 'keyboard_press_normal'], rng.uniform(.8, .88)), q['at'], PEAK[s] + rng.uniform(-2.5, 1), p); k[0] += 1
        elif s == 'tap': put(B[k[1] % 4], q['at'], PEAK[s] + g + rng.uniform(-1.2, .4), p); k[1] += 1
    return o, k
# Nothing calls this now: the music plays on while somebody types (see sparse). An earlier version of this file used it.
def hushed(cues):
    """The gain of the music: out while somebody types, back over 3 s."""
    t = np.arange(N) / SR; g = np.ones(N, np.float32)
    for q in cues:
        if q.get('sfx') != 'hush': continue
        a, e = q['at'], q['at'] + q['gain']; long = q['gain'] > 5; down = np.clip((t - a + .9) / .9, 0, 1) if a > 0 else np.ones(N); up = np.clip((t - e) / (3.2 if long else 1.6), 0, 1); s = lambda x: x * x * (3 - 2 * x)
        g *= (1 - s(down) * (1 - s(up)) * (1 if long else .94)).astype(np.float32)
    return g[:, None]

def report(x, what): print(f'{what}: {len(x) / SR:.3f} s, {lufs(x):.2f} LUFS, true peak {true_peak(x):.2f} dB', flush=True)
def build():
    os.makedirs(OUT + 'quiet', exist_ok=True)
    for o in SETS:
        x, g = master(music(o), -20, -3.3); p = OUT + f'quiet/option-{o}'; wav(p + '.wav', x); report(x, f"option {o} {SETS[o]['name']} (limiter at most {g:.1f} dB)")
        b = lufs_blocks(x); print('   level per 10 s:', ' '.join(f'{-.691 + 10 * np.log10(b[i:i + 100].mean() + 1e-12):.0f}' for i in range(0, len(b), 100)))
        s = x[T(30):T(80)].copy(); k = T(.5); s[:k] *= s_curve(k)[:, None]; s[-k:] *= s_curve(k)[::-1][:, None]; t = p + '.tmp.wav'
        with wave.open(t, 'wb') as w: w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes((s * 32767).astype('<i2').tobytes())
        subprocess.run(['afconvert', '-f', 'm4af', '-d', 'aac', '-b', '192000', t, p + '.m4a'], check=True); os.remove(t)
def check():
    for o, S in SETS.items():
        print(f"option {o} {S['name']}: {bpm(o):.2f} bpm"); bars = {}
        for n, (f, *_) in S['layers'].items():
            x = loop(S['dir'] + f); r, _ = caf.read(LOOPS + S['dir'] + f + '.caf'); m = meta(f, S['dir']); beats = float(m['beat count']); L = len(x)
            st = np.abs(np.diff(np.concatenate([x[-2400:], x[:2400]]), axis=0)).max(1); near = np.sort(st)[-48]
            F = np.abs(np.fft.rfft(x.mean(1) * np.hanning(L))); q = np.fft.rfftfreq(L, 1 / SR); k = (q > 110) & (q < 1500); c = 1200 * np.log2(q[k] / 440); w = F[k] ** 2; tune = np.angle((w * np.exp(2j * np.pi * c / 100)).sum()) / 2 / np.pi * 100
            rows = []
            for b in range(int(beats // 4)):
                s = x[int(b * 4 * L / beats):int((b + 1) * 4 * L / beats)].mean(1); G = np.abs(np.fft.rfft(s * np.hanning(len(s)))); q = np.fft.rfftfreq(len(s), 1 / SR); k = (q > 55) & (q < 2000); h = np.zeros(12); np.add.at(h, np.round(69 + 12 * np.log2(q[k] / 440)).astype(int) % 12, G[k] ** 2); rows.append(np.sqrt(h / h.sum()))
            bars[n] = rows; print(f"   {n:8s} {f:28s} {beats * 60 * SR / L:.3f} bpm  {m.get('key signature', '-')} {m.get('key type', '-')}  tuning {tune:+.0f} cents  step at the join {st[2399]:.4f} (largest normal steps beside it {near:.4f})")
        for a, b in sorted({tuple(sorted((a, b))) for _, l in S['plan'] for a in l.split() for b in l.split() if a < b and 'beat' not in (a, b)}):
            n = max(len(bars[a]), len(bars[b])); same = np.mean([bars[a][i % len(bars[a])] @ bars[b][i % len(bars[b])] for i in range(n)]); off = np.mean([bars[a][i % len(bars[a])] @ np.roll(bars[b][i % len(bars[b])], s) for i in range(n) for s in range(1, 12)]); print(f'      {a}+{b}: {same:.2f} (transposed by any other interval, average {off:.2f})')
if __name__ == '__main__':
    A = sys.argv[1:]
    if '--check' in A: check()
    if '--build' in A: build()
    # The cue "end" is the film's length. Option 6 is mixed 2 LUFS quieter than the others.
    if '--option' in A:
        o = int(A[A.index('--option') + 1]); cues = json.load(open(CUES)) if os.path.exists(CUES) else []; cues = cues if isinstance(cues, list) else cues.get('cues', [])
        L = next((q['at'] for q in cues if q.get('sfx') == 'end'), 240)
        if o >= 4: N = T(L)                                                                             # music written to the film's length
        LEVEL = -20 if o == 6 else -18; m, _ = master(music(o), LEVEL, -2.2); m = m[len(m) - T(L):]; N = T(L)   # a shorter film starts later in the music and ends with it
        cues = sparse(cues); f, k = interface(cues); f = f * 10 ** ((LEVEL + (17 if o == 6 else 18)) / 20); x, g = master(m + f, LEVEL, -1.8); wav(OUT + 'mix.wav', x); report(x, f"mix.wav: option {o} {SETS[o]['name'] if o in SETS else 'Piano and guitar'}, {k[1]} buttons, {k[0]} letters")
    if not A: print(__doc__)
