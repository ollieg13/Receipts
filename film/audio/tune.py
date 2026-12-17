"""python3 film/audio/tune.py      pitch and attack of every note the instruments play, measured after correction"""
import sys, os; sys.dont_write_bytecode = True; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from score import *
def lowest(x, n):
    """octaves between the note wanted and the lowest strong partial heard: 0 if the octave is right"""
    z = x[T(.05):T(.8)].mean(1); F = np.abs(np.fft.rfft(z * np.hanning(len(z)), 1 << 17)); f = np.fft.rfftfreq(1 << 17, 1 / SR); f0 = 440 * 2 ** ((n - 69) / 12); e = {h: F[(f > f0 * h * .97) & (f < f0 * h * 1.03)].max() for h in (.5, 1, 1.5, 2, 3, 4)}; m = max(e.values())
    return -1 if max(e[.5], e[1.5]) > .25 * m else 0 if max(e[1], e[3]) > .04 * m else 1
def row(name, f, notes, t0=.3, dur=.6):
    out = []
    for n in notes:
        s = f(n); x = np.array(s.x[s.on:]); p, c = pitch(x, n, t0, dur); out.append((n, (p - n) * 100, c, lowest(x, n)))
    g = [o for o in out if o[2] > .8]; bad = [(n, round(float(e))) for n, e, c, _ in g if abs(e) > 9]; print(f'{name:9s} {len(g):2d}/{len(out)} notes readable, worst {max((abs(o[1]) for o in g), default=0):5.1f} cents; more than 9 off: {bad or "none"}; wrong octave: {[(o[0], o[3]) for o in out if o[3]] or "none"}')
if __name__ == '__main__':
    B = lambda rr: lambda n: bass_note(n, 12 if n < 34 else -12 if n < 40 else -36 if n < 45 else -60, 90, rr)
    for v in (50, 70, 100, 120): row(f'piano {v}', lambda n: piano(n, v), range(38, 92))
    for i in (0, 1): row(f'bass {i}', B(i), range(28, 52))
    for i in (0, 1, 2): row(f'guitar {i}', lambda n: gtr_note(n, i), range(42, 84))
    row('e-piano', ep_tone, range(54, 88)); row('bell', bell_note, range(69, 89)); row('pluck', pluck, range(54, 92), .02, .2); row('pad', lambda n: pad_note(n, 2200), range(46, 80), .5, .8); row('saw', lambda n: saw_note(n, 2600), range(46, 90), .2, 1.); row('sub', lambda n: tone('Bass/Digital Bass/CBass Sub', n, secs=3), range(31, 46), .2, .6)
