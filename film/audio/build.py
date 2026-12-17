"""python3 film/audio/build.py [--fresh] [--stems]      music + effects + mix -> demo/.ad/film3d/audio/mix.wav (--stems: also music.wav, fx.wav)
Cues: demo/.ad/film3d/cues.json (from `node film/render.mjs --cues`), or film/audio/draft.py while that does not exist. 48 kHz, 24 bit, stereo, exactly 240.0 s."""
import inspect, json, os, sys, time, wave
import numpy as np
from scipy import signal, ndimage
sys.dont_write_bytecode = True; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bank, caf, check, fx, score
from dsp import *
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../'); OUT = ROOT + 'demo/.ad/film3d/audio/'; CUES = ROOT + 'demo/.ad/film3d/cues.json'; N = T(240); t0 = time.time()
say = lambda *a: print(*a, flush=True)
IRS = '/Library/Audio/Impulse Responses/Apple/'
def ir(name, secs, hpf=160, lpf=9000):
    import glob
    f = (glob.glob(IRS + '**/' + glob.escape(name) + '.SDIR', recursive=True) + glob.glob('/Applications/Logic Pro.app/Contents/Resources/Impulse Responses/' + glob.escape(name) + '.SDIR'))
    try: x, r = caf.read(f[0]); x = resample(x, r)[:T(secs)]
    except Exception as e:                                                       # no impulse response: noise that decays, highs first
        say('  impulse response', name, 'not readable:', e); r = np.random.default_rng(5); n = T(secs); t = np.arange(n) / SR; w = r.standard_normal((n, 2)).astype(np.float32); x = lp(w, 1500) * np.exp(-t / (secs / 5))[:, None] + hp(w, 1500) * np.exp(-t / (secs / 9))[:, None] * .5
    x = lp(hp(fade(x, 0, secs * .3), hpf), lpf); return (x / np.sqrt((x ** 2).sum() / 2)).astype(np.float32)
def conv(x, h):
    y = np.zeros_like(x)
    for c in (0, 1): y[:, c] = signal.oaconvolve(x[:, c], h[:, c])[:len(x)]
    return y
BL = 48
def follow(lev, att, rel):
    """attack and release on a level curve in blocks of 1 ms"""
    a, r = np.exp(-1 / (att * SR / BL)), np.exp(-1 / (rel * SR / BL)); o = np.empty_like(lev); y = 0.
    for i, v in enumerate(lev.tolist()): k = a if v > y else r; y = v + (y - v) * k; o[i] = y
    return o
def blocks(x, f=np.max): m = np.abs(x).max(1); return f(m[:len(m) // BL * BL].reshape(-1, BL), 1)
def curve(g, n): return np.interp(np.arange(n), np.arange(len(g)) * BL + BL / 2, g).astype(np.float32)[:, None]
def comp(x, th, ratio, att, rel, knee=6):
    m = (x ** 2).mean(1); l = np.sqrt(m[:len(m) // BL * BL].reshape(-1, BL).mean(1)); d = 20 * np.log10(l + 1e-6) - th; over = np.where(d < -knee / 2, 0, np.where(d > knee / 2, d, (d + knee / 2) ** 2 / (2 * knee)))
    gr = follow(over * (1 - 1 / ratio), att, rel); return x * curve(10 ** (-gr / 20), len(x)), gr
def limit(x, ceil_db, look=.004, rel=.09):
    """looks 4 ms ahead, on the 4x oversampled peak, so that nothing above the ceiling is left between the samples"""
    c = 10 ** (ceil_db / 20); pk = np.zeros(len(x), np.float32); S = SR * 10
    for i in range(0, len(x), S):
        a = max(0, i - 64); b = min(len(x), i + S + 64); u = np.abs(signal.resample_poly(x[a:b], 4, 1, axis=0)).max(1); u = np.maximum(u, np.maximum(np.roll(u, 1), np.roll(u, -1))); m = u[:(b - a) * 4].reshape(-1, 4).max(1); e = min(len(x), i + S); pk[i:e] = m[i - a:i - a + e - i]
    need = np.maximum(0, 20 * np.log10(np.maximum(pk, 1e-9) / c)); L = T(look); hold = ndimage.maximum_filter1d(need, 2 * L + 1); gb = hold[:len(hold) // BL * BL].reshape(-1, BL).max(1); r = np.exp(-1 / (rel * SR / BL)); o = np.empty_like(gb); y = 0.
    for i, v in enumerate(gb.tolist()): y = max(v, y * r); o[i] = y
    g = np.maximum(np.repeat(o, BL), 0); g = np.pad(g, (0, len(x) - len(g)), 'edge'); g = np.maximum(g, hold); w = np.hanning(L + 2)[1:-1]; g = signal.oaconvolve(np.pad(g, (L, L), 'edge'), w / w.sum(), 'same')[L:-L]; return x * (10 ** (-g / 20)).astype(np.float32)[:, None], g
def wav(path, x):
    q = np.clip(np.round(x.astype(np.float64) * 8388607), -8388608, 8388607).astype('<i4'); b = q.reshape(-1, 1).view(np.uint8).reshape(-1, 4)[:, :3].tobytes()
    with wave.open(path + '.tmp', 'wb') as w: w.setnchannels(2); w.setsampwidth(3); w.setframerate(SR); w.writeframes(b)
    os.replace(path + '.tmp', path)
# the music is silent here: (from, to, fade out before `from`); it returns at `to` in full
BREATH = (46.995, 79.495, 81.995, 207.995)                                       # ends of the short gaps in which effects go on
SILENCE = [(7.4, 7.995, .25), (46.91, 46.995, .05), (81.89, 81.995, .05), (79.41, 79.495, .08), (160.0, 160.995, .22), (180.3, 180.995, .12), (207.62, 207.995, .06), (231.2, 231.495, .03)]
def gates(x, fxbus=False):
    g = np.ones(N, np.float32)
    for a, b, f in SILENCE:
        if fxbus and b in BREATH: continue
        i, j, k = T(a), T(b), T(f); g[i:j] = 0; g[i - k:i] = np.minimum(g[i - k:i], .5 + .5 * np.cos(np.linspace(0, np.pi, k))); e = T(.004); g[j:j + e] = np.minimum(g[j:j + e], np.linspace(0, 1, e))
    return x * g[:, None]
def ride(points): t, d = zip(*points); return (10 ** (np.interp(np.arange(N) / SR, t, d) / 20)).astype(np.float32)[:, None]

# ---- music
LEVEL = {'drums': 5.2, 'bass': -5.2, 'keys': -2.0, 'guitar': 2.4, 'pads': 2.0}                 # dB
# the arc: wanted loudness of each part of the music (LUFS before the last stage); the gain of each part is measured and set, and changes on the mark
ARC = [(0, 7.5, -23), (8, 9.5, -13), (9.5, 12, -17), (12, 18, -17.5), (18, 26, -20.5), (26, 34, -18.8), (34, 43, -20.5), (43, 45, -19.5), (45, 47, -18), (47, 48.5, -12.8), (48.5, 55, -16.2), (55, 57, -16.2), (57, 59.5, -15), (59.5, 60.5, -12.6), (60.5, 62, -17), (62, 67, -18.2), (67, 70, -17), (70, 74, -17.4), (74, 78, -15.6), (78, 79.5, -24),
       (79.5, 80.5, -14.5), (80.5, 82, -19), (82, 83.5, -10), (83.5, 86, -13.4), (86, 97, -15.2), (97, 105, -19.8), (105, 117, -17.8), (117, 127, -17), (127, 139, -16), (139, 145, -17.2), (145, 147, -22), (147, 156, -24.5), (156, 160.5, -21.5), (161, 162.6, -17), (162.6, 167, -24.5), (167, 171, -21.5), (171, 175, -20), (175, 178, -17.5), (178, 181, -24.5),
       (181, 182, -12.8), (182, 184, -17.5), (184, 190, -18.4), (190, 192, -20), (192, 193, -16), (193, 198, -19), (198, 202, -17.6), (202, 206, -17), (206, 208, -17), (208, 220, -12.2), (220, 229, -16), (229, 230, -19.5), (230, 231.5, -19.5), (231.5, 232.5, -9.5), (232.5, 234, -17), (234, 240, -20.5)]
def arc(x):
    g = np.zeros(N, np.float32); rep = []
    for a, b, want in ARC:
        q = float(np.clip(want - lufs(x[T(a):T(b)]), -9, 9)); g[T(a):T(b)] = q; rep.append(f'{a:g}:{q:+.1f}')
    for i in range(1, N // T(7.5)): pass
    say('  gain per part (dB):', ' '.join(rep)); e = T(.02); k = np.hanning(2 * e + 1); g = signal.oaconvolve(np.pad(g, (e, e), 'edge'), k / k.sum(), 'same')[e:-e]; t = np.arange(N) / SR; g -= np.interp(t, [237.6, 239.4, 239.85], [0, 22, 90]); return x * (10 ** (g / 20)).astype(np.float32)[:, None]
def music():
    """the score before the arc; kept until the music's own files change, so that new cues only cost the effects and the mix"""
    import hashlib
    here = os.path.dirname(os.path.abspath(__file__)); h = hashlib.md5(b''.join(open(os.path.join(here, f), 'rb').read() for f in ('score.py', 'bank.py', 'dsp.py')) + repr(LEVEL).encode() + inspect.getsource(compose).encode()).hexdigest()[:12]; f = OUT + f'cache/score-{h}.npy'
    if os.path.exists(f) and '--fresh' not in sys.argv: score.set_marks(); say('  score: from the cache'); return np.load(f).astype(np.float32)
    for q in os.listdir(OUT + 'cache'): q.startswith('score-') and os.remove(OUT + 'cache/' + q)
    m = compose(); np.save(f, m.astype(np.float16)); return m
def dark(x, a=208 + 2 * 12 / 7):
    """the shot where the phone goes dark: the music goes under a blanket on the cut and opens again towards the next one"""
    i, j = T(a), T(a + 12 / 7); z = x[i - 4800:j + 4800].copy(); l = lp(z, 380, 4) * 1.25; k = (np.arange(len(z)) - 4800) / SR; w = np.clip(k / .006, 0, 1) * (1 - fx.smooth(np.clip((k - .80) / .85, 0, 1))); x = x.copy(); x[i - 4800:j + 4800] = z * (1 - w)[:, None] + l * w[:, None]; return x.astype(np.float32)
def compose():
    s = score.build(); st = s.st; say(f'  score: {s.n} notes, {time.time() - t0:.0f} s')
    st['drums'] = shelf(peak(shelf(st['drums'], 105, -4.5, False), 3200, 1.5, .8), 6500, 2)        # less of the low kick that a small loudspeaker cannot play
    st['drums'] = comp(st['drums'] - .25 * bp(st['drums'], 280, 520, 1), -18, 3, .006, .10)[0] * 1.3; st['bass'] = comp(hp(st['bass'], 32), -20, 3.5, .012, .14)[0] * 1.3
    st['keys'] = peak(shelf(hp(st['keys'], 45), 4500, 1.5), 320, -2.5, .9); st['guitar'] = shelf(hp(st['guitar'], 140), 6000, 2); st['pads'] = peak(hp(st['pads'], 130), 380, -2, .8)
    k = np.zeros(N // BL, np.float32)
    for t in s.kicks: i = int(t * SR / BL); m = min(len(k), i + 220); k[i:m] = np.maximum(k[i:m], np.exp(-np.arange(m - i) / 75))      # the kick makes room in pads and bass
    st['pads'] *= curve(1 - .38 * k, N); st['bass'] *= curve(1 - .22 * k, N)
    m = sum(st[n] * 10 ** (LEVEL[n] / 20) for n in st)
    h = conv(hp(s.hall, 180), ir('02.0s Prince Hall One-OST', 2.4)) * .62 + conv(hp(s.plate, 250), ir('1.3s_Nice Small Plate', 1.3, 250)) * .8; stems = {n: st[n] for n in st}
    return comp(gates(m + h), -20, 1.6, .03, .25)[0]
# ---- effects
def effects(cues, mus):
    m3 = [bp(mus, *b) for b in BANDS]; aud = {}
    dry, room, hall, duck = (np.zeros((N, 2), np.float32) for _ in range(4)); cnt = {}; rows = []
    for c in sorted(cues, key=lambda c: c['at']):
        n = fx.name_of(str(c.get('sfx', 'tick'))); i = cnt[n] = cnt.get(n, -1) + 1; g = float(c.get('gain') if c.get('gain') is not None else .6); p = float(np.clip(c.get('pan') or 0, -1, 1)); at = float(c['at'])
        if not 0 <= at < 240 or g <= 0: continue
        dur = c.get('dur'); dur = float(np.clip(dur, .05, 30)) if dur else None; x, r, h, d = fx.make(n, dur, float(c['pitch']) if c.get('pitch') is not None else in_tune(n, at, i) if c.get('step') is None else up(at, c['step']), i); y = pan(x, p * .85); a = T(at - fx.LEAD.get(n, 0)); g = g ** .9
        k = (n, i % fx.VARIANTS, dur); o = audible(x, 0, g * 10 ** (FXDB / 20), a / SR, m3); want = (5 if n in check.SHARP else 0) + 7 * np.log2(max(g, .1) / .6); lift = float(np.clip(want - o, -3, 3 if n == 'impact' else 6)); g *= 10 ** (lift / 20); aud[at, n] = (o + lift, lift)
        add(dry, y, a, g); add(room, y, a, g * r); add(hall, y, a, g * h); d and add(duck, y, a, g * d); rows.append((at, n, g, dur))
    out = dry + conv(hp(room, 150), ir('0.8s_Empty Dining Room', .8, 150)) * .9 + conv(hp(hall, 180), ir('02.6s Hansa Studio-OST', 2.4, 200)) * .8; LAST['aud'] = aud; return out, duck, rows
LAST = {}
def defaults(cues):
    """fills in the length of a movement when the scene gives none: to the event it leads to"""
    cues = sorted(({**c, 'at': float(c['at'])} for c in cues if c.get('at') is not None), key=lambda c: c['at']); ends = {'print': {'paper'}, 'count': {'number', 'land', 'impact', 'chime'}, 'rise': {'impact', 'number', 'land', 'void', 'chime', 'tap'}, 'swell': {'impact', 'number', 'land', 'void', 'drop', 'tap'}, 'drop': {'land', 'impact'}}
    for c in cues:
        n = fx.name_of(str(c.get('sfx', 'tick')))
        if c.get('dur') or n not in ends: continue
        lo, hi = {'print': (.5, 4), 'count': (.35, 2.2), 'rise': (.35, 2.6), 'swell': (.5, 2.8), 'drop': (.15, .9)}[n]; a = c['at']; q = [k['at'] - a for k in cues if fx.name_of(str(k.get('sfx', ''))) in ends[n]]
        if n in ('rise', 'swell'): q += [m - a for m, _ in score.MARKS] + [s[0] - a for s in SILENCE if s[1] not in BREATH]
        q = [v for v in q if lo <= v <= hi]
        if q: c['dur'] = round(min(q), 3)
        if n == 'drop' and c.get('dur') and any(abs(k['at'] - a - c['dur']) < .03 for k in cues if fx.name_of(str(k.get('sfx', ''))) in ends[n]): c['sfx'] = 'fall'
    for c in cues:                                                               # movements without a length of their own
        n = fx.name_of(str(c.get('sfx', '')))
        if c.get('dur') or n not in ('whoosh', 'glide', 'lift'): continue
        m = [q for q, _ in score.MARKS if -.02 <= q - c['at'] <= .5] if n == 'whoosh' else []
        l = [k['at'] - c['at'] for k in cues if k.get('scene') == c.get('scene') and fx.name_of(str(k.get('sfx', ''))) in ('land', 'number', 'impact') and .3 <= k['at'] - c['at'] <= 1.7]
        if m: c['sfx'] = 'cut'; c['at'] = min(m, key=lambda q: abs(q - c['at']))        # just before or on a cut: it passes exactly at the cut
        elif l: c['dur'] = round(min(l), 3)                                             # otherwise it ends where the thing lands
    for name in ('lift', 'rise'):                                                # several in a row: short, and each a step higher, not one long hiss
        q = [c for c in cues if fx.name_of(str(c.get('sfx', ''))) == name]; j = 0
        for a, b in zip(q, q[1:] + [None]):
            near = b is not None and b['at'] - a['at'] < .62
            if near or j:
                if near and not a.get('keep'): a['dur'] = round(float(np.clip((b['at'] - a['at']) * 1.15, .2, a.get('dur') or .55)), 3)
                if a.get('pitch') is None: a['step'] = j
            j = j + 1 if near else 0
    return cues
def up(at, j):
    c = [q for q in score.SONG if q[0] <= at + .02 < q[0] + q[1]]; tones = sorted(set((x - 62) % 12 for x in score.V[c[0][2] if c else 'D'][2])); return tones[j % len(tones)] - 5 + 12 * (j // len(tones))
def in_tune(n, at, i):
    """semitones that put a pitched effect on a note of the chord that sounds at that moment"""
    c = [q for q in score.SONG if q[0] <= at + .02 < q[0] + q[1]]
    if not c: return 0
    root, _, tones = score.V[c[0][2]]; near = lambda base, ns: min(((x - base + 6) % 12 - 6 for x in ns), key=abs)
    if n == 'chime': return sorted((x - 86 + 5) % 12 - 5 for x in set(tones))[(i * 2) % len(set(x % 12 for x in tones))]
    if n == 'pop': return sorted((x - 62) % 12 for x in set(tones))[(i * 2) % len(set(x % 12 for x in tones))]
    if n in ('number', 'impact', 'rise', 'lift'): return (root - 38 + 6) % 12 - 6
    return 0
BANDS = ((45, 200), (200, 800), (800, 2800), (2800, 9000))
def fx_sharp(x): e = np.abs(x).max(1); return e[:T(.03)].max() > .55 * e.max()
def audible(x, rows_at, g, at, m3):
    """how far an effect stands above the music in its best band, dB"""
    if fx_sharp(x): o, n = 0, min(len(x), T(.05))
    else: k = signal.oaconvolve((x[::8] ** 2).sum(1), np.ones(T(.25) // 8), 'valid'); o, n = int(np.argmax(k)) * 8, T(.25)                           # a movement is judged where it is loudest
    i = T(at) + o; best = -60
    for k, (lo, hi) in enumerate(BANDS):
        if i + n <= N: best = max(best, 10 * np.log10(((bp(x[:o + n], lo, hi)[o:] * g) ** 2).mean() + 1e-12) - 10 * np.log10((m3[k][i:i + n] ** 2).mean() + 1e-9))
    return best
def build():
    f = next((a[7:] for a in sys.argv if a.startswith('--cues=')), CUES)
    if '--draft' in sys.argv or not os.path.exists(f): import draft; cues = draft.CUES; say('cues: draft.py')
    else: cues = json.load(open(f)); cues = cues if isinstance(cues, list) else cues.get('cues') or [c for v in cues.values() if isinstance(v, list) for c in v]; say(f'cues: cues.json, {len(cues)}')
    m = music(); cues = defaults(cues); m = dark(arc(gates(m))); say(f'  music mixed, {time.time() - t0:.0f} s'); e, dk, rows = effects(cues, m); say(f'  effects: {len(rows)}, {time.time() - t0:.0f} s')
    quiet = [(c['at'], c.get('sfx')) for c in cues for a, b, _ in SILENCE if b not in BREATH and a <= c['at'] < b - .02]; quiet and say('  ! cues inside a silence are not heard:', quiet)
    e = gates(e, True)
    e *= 10 ** (FXDB / 20); dl = blocks(dk * 10 ** (FXDB / 20)); d = follow(np.clip((20 * np.log10(dl + 1e-6) + 30) * .35, 0, 6.5), .004, .22); d = np.roll(d, -5)       # up to 6.5 dB, 5 ms before the effect
    m *= curve(10 ** (-d / 20), N); x = m + e; side = hp((x[:, :1] - x[:, 1:]) / 2, 110); mid = (x[:, :1] + x[:, 1:]) / 2; x = np.concatenate([mid + side, mid - side], 1)            # the bass is mono
    x, g2 = comp(x, -15, 1.7, .02, .18); x = hp(x, 26); x = peak(shelf(x, 6500, 2.2), 270, -2.2, .7); x *= 10 ** ((-16 - lufs(x)) / 20)
    for _ in range(4): y, gl = limit(x, -1.5); q = lufs(y); x = x * 10 ** ((-16 - q) / 20); 
    y, gl = limit(x, -1.5); y = fade(y[:N], .005, .05); assert y.shape == (N, 2); '--stems' in sys.argv and (wav(OUT + 'music.wav', m * .9), wav(OUT + 'fx.wav', e * .9))
    wav(OUT + 'mix.wav', y); say(f'  mix.wav written, {time.time() - t0:.0f} s; ducking up to {d.max():.1f} dB, limiter up to {gl.max():.1f} dB, over 3 dB for {100 * (gl > 3).mean():.1f} % of the time'); return y, m, e, rows
FXDB = -1.0
if __name__ == '__main__':
    check.report(*build()); say(f'{time.time() - t0:.0f} s')
