"""What can be known about the mix without hearing it."""
import numpy as np
from scipy import signal
from dsp import *
import bank, fx
SECTIONS = [(0, 7.4, 'goals'), (8, 18, 'logo, photos'), (18, 34, 'create'), (34, 43, 'invite'), (43, 47, 'people'), (47, 55, 'thirteen'), (55, 59.5, 'weeks'), (59.5, 70, 'home'), (70, 78, 'post, push'), (78, 79.5, 'held'), (79.5, 86, 'posted, first'), (86, 97, 'reacts'), (97, 105, 'stories'), (105, 117, 'board'), (117, 127, 'compare'), (127, 139, 'profile'), (139, 147, 'goals'), (147, 156, 'fake'), (156, 160, 'push'), (161, 167, 'void'), (167, 178, 'vote'), (178, 181, 'held'), (181, 184, 'result'), (184, 190, 'slip'), (190, 198, 'reset'), (198, 207.5, 'summary'), (208, 220, 'montage'), (220, 229, 'planned'), (229, 231.2, 'gather'), (231.5, 240, 'end')]
SHARP = {'tap', 'land', 'impact', 'number', 'tick', 'void', 'ballot', 'chime', 'shutter', 'pop', 'type', 'paper'}
db = lambda v: 20 * np.log10(max(float(v), 1e-7))
def attack(x, at, lo=-.03, hi=.035):
    """time of the sharpest rise of the spectrum (1 to 16 kHz weighted) near `at`, resolution about 0.5 ms"""
    i = T(at + lo); j = T(at + hi); a = max(0, i - 600); s = x[a:min(len(x), j + 600)].mean(1)
    if len(s) < 700: return None
    h = 24; w = 192; y = np.abs(signal.stft(s, SR, nperseg=w, noverlap=w - h, boundary=None, padded=False)[2]) ; f = np.maximum(0, np.diff(np.log10(y + 1e-4), axis=1)).sum(0); tm = (np.arange(len(f)) * h + w * .5 + h * 1.5 + a) / SR; m = (tm > at + lo) & (tm < at + hi)
    if not m.any(): return None
    c = tm[m][f[m] >= .6 * f[m].max()] - at; return c[np.argmin(np.abs(c))] * 1000        # the strong onset nearest to the mark
def report(y, m, e, rows):
    print('\nMUSIC, marks: onset in the music before the mix, ms from the mark (chords and strokes)')
    bad = []
    out = []
    for t, _ in sorted(score_marks()):
        a = attack(m, t); out.append(f'{t:.2f}:{a:+.1f}' if a is not None else f'{t:.2f}:-')
        if a is not None and abs(a) > 5: bad.append((t, round(a, 1)))
    print('  ' + '  '.join(out)); print('  more than 5 ms away:', bad or 'none')
    grid = [18 + i * .5 for i in range(int((145 - 18) / .5)) if not 55 <= 18 + i * .5 < 60 and not 77.9 < 18 + i * .5 < 79.6] + [208 + i * 3 / 7 for i in range(28)] + [220 + i * .45 for i in range(20)]; v = [attack(m, t, -.02, .02) for t in grid]; v = np.abs([q for q in v if q is not None]); print(f'  all {len(v)} beats from 18 to 145 and 208 to 229: median {np.median(v):.1f} ms, 95 % within {np.percentile(v, 95):.1f} ms')
    print('\nEFFECTS: cue, and onset measured in the effects bus and in the finished mix, ms from the cue (sharp effects; the rest are movements)'); off = 0; n = 0; seen = {}
    for at, nm, g, dur in rows:
        if nm not in SHARP: continue
        a, b = attack(e, at, -.02, .025), attack(y, at, -.02, .025); n += 1; bad1 = a is None or abs(a) > 5; off += bad1; seen[nm] = seen.get(nm, 0) + 1
        if seen[nm] <= 4 or bad1: print(f'  {at:8.3f}  {nm:8s} gain {g:.2f}   bus {a if a is None else round(a, 1):>5}   mix {b if b is None else round(b, 1):>5}')
    print(f'  {n} sharp effects, {off} measured more than 5 ms away in the bus')
    import sys; aud = sys.modules['__main__'].LAST.get('aud', {}); low = [(a, n, round(v[0], 1)) for (a, n), v in aud.items() if v[0] < -3]; print(f'  level above the music in the best band: median {np.median([v[0] for v in aud.values()]):.1f} dB; hard to hear (under -3 dB): {low or "none"}')
    print('\nSECTIONS        LUFS   peak dB   <120  120-500  .5-2k  2-6k  >6k (% of power)   side/mid dB   mono loss dB   fx-music dB')
    for a, b, nm in SECTIONS:
        z = y[T(a):T(b)]; P = signal.welch(z.mean(1), SR, nperseg=4096); p = [P[1][(P[0] >= l) & (P[0] < h)].sum() for l, h in ((0, 120), (120, 500), (500, 2000), (2000, 6000), (6000, 24000))]; q = sum(p); M, S = z.mean(1), (z[:, 0] - z[:, 1]) / 2
        st = 10 * np.log10(max(1e-12, (z ** 2).mean())); print(f'{a:6.1f} {nm:14s}{lufs(z):6.1f} {db(np.abs(z).max()):7.1f}   ' + ' '.join(f'{100 * v / q:6.1f}' for v in p) + f'        {10 * np.log10((S ** 2).mean() / (M ** 2).mean() + 1e-9):6.1f}       {10 * np.log10((M ** 2).mean() + 1e-12) - st:6.1f}        {lufs(e[T(a):T(b)]) - lufs(m[T(a):T(b)]):6.1f}')
    print('\nSILENCES (rms dB):', {f'{a}-{b}': round(db(np.sqrt((y[T(a):T(b)] ** 2).mean())), 1) for a, b in ((7.42, 7.99), (160.02, 160.99), (180.35, 180.99), (231.22, 231.49), (239.6, 239.95))}, '  held 78.3-79.4:', round(db(np.sqrt((y[T(78.3):T(79.4)] ** 2).mean())), 1))
    d = np.abs(np.diff(y, 2, axis=0)).max(1); loc = signal.oaconvolve(d, np.ones(960) / 960, 'same'); r = d / (loc + 2e-3); i = np.argsort(r)[-400:]; ev = sorted(set(round(v / SR, 2) for v in i if r[v] > 25)); known = [c[0] for c in rows] + [q[0] for q in score_marks()]; print('clicks (sample jumps 25 times above their surroundings, not at a cue or mark):', [v for v in ev if all(abs(v - k) > .02 for k in known)][:20] or 'none')
    t = [(k, round(c, 1), round(q, 2)) for k, (c, q, u) in bank.REPORT.items() if abs(c - u) > 5]; print(f'TUNING: {len(bank.REPORT)} sampled notes measured; corrected ones are within the measurement; left uncorrected and more than 5 cents off:', t or 'none')
    print(f'WHOLE: {lufs(y):.2f} LUFS, true peak {true_peak(y):.2f} dB, {len(y) / SR:.4f} s, stereo correlation {np.corrcoef(y[:, 0], y[:, 1])[0, 1]:.2f}, DC {y.mean():.1e}, clipped samples {(np.abs(y) >= .999).sum()}')
def score_marks():
    import score; return score.MARKS
