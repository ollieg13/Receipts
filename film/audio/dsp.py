"""Small signal tools: resampling, filters, pitch and onset measurement, loudness."""
import numpy as np
from scipy import signal, fft
SR = 48000
T = lambda s: int(round(s * SR))

def resample(x, rate, semis=0.0):
    """Exact band-limited resampling (FFT) from rate to 48 kHz with a pitch shift in semitones."""
    r = SR / rate / 2 ** (semis / 12)
    n = len(x); pad = fft.next_fast_len(n + 2048, real=True); m = int(round(pad * r))
    X = fft.rfft(np.concatenate([x, np.zeros((pad - n,) + x.shape[1:], x.dtype)]), axis=0)
    k = m // 2 + 1
    Y = X[:k] if k <= len(X) else np.concatenate([X, np.zeros((k - len(X),) + X.shape[1:], X.dtype)])
    return (fft.irfft(Y, m, axis=0) * (m / pad)).astype(np.float32)[:int(n * r)]

def onset(x, db=-18, win=0.5, hold=0.002):
    """First sample at which the sound really starts: the smoothed level reaches db below its maximum in the first win s."""
    m = np.abs(x).max(1) if x.ndim > 1 else np.abs(x)
    e = np.maximum.accumulate(m[:T(win)]); p = m[:T(win)].max()
    return int(np.argmax(e >= p * 10 ** (db / 20))) if p > 0 else 0

def pitch(x, expect, t0=0.08, dur=0.35, span=1.5):
    """(MIDI note measured near expect, clarity 0..1) by normalised autocorrelation."""
    m = x.mean(1) if x.ndim > 1 else x
    a = m[T(t0):T(t0 + dur)].astype(np.float64)
    if len(a) < T(0.06): a = m[:T(dur)].astype(np.float64)
    f = 440 * 2 ** ((expect - 69) / 12)
    b, c = signal.butter(2, [max(20, f * .7) / (SR / 2), min(.95, f * 4.5 / (SR / 2))], 'band'); a = signal.filtfilt(b, c, a)
    n = len(a); A = fft.irfft(np.abs(fft.rfft(a, 2 * n)) ** 2)[:n]
    e = np.cumsum(a ** 2); tot = e[-1]
    k = np.arange(n); nrm = np.sqrt(np.maximum(1e-12, (tot - np.concatenate([[0], e[:-1]])) * e[n - 1 - k])); R = A / np.maximum(nrm, 1e-12)
    # several periods give a finer reading than one
    best = None
    lo, hi = SR / (f * 2 ** (span / 12)), SR / (f / 2 ** (span / 12))
    seg = R[int(lo):int(hi) + 2]
    if not len(seg): return expect, 0
    i = int(lo) + int(np.argmax(seg)); cl = R[i]
    for mult in (1, 2, 4, 8):
        j = int(round(i0 * mult)) if mult > 1 else i
        if j + 3 >= n * .7: break
        w = max(2, int(i * .08)) if mult > 1 else 2
        s = R[j - w:j + w + 1]; q = j - w + int(np.argmax(s))
        if q < 1 or q + 1 >= n: break
        y0, y1, y2 = R[q - 1], R[q], R[q + 1]; d = (y0 - y2) / (2 * (y0 - 2 * y1 + y2) + 1e-12)
        if y1 < .55: break
        i0 = (q + d) / mult
        best = i0
    if best is None: best = i
    return 69 + 12 * np.log2(SR / best / 440), float(cl)

def filt(x, kind, f, order=2):
    s = signal.butter(order, np.clip(np.asarray(f) / (SR / 2), 1e-4, .99), kind, output='sos')
    return signal.sosfilt(s, x, axis=0).astype(np.float32)
lp = lambda x, f, o=2: filt(x, 'low', f, o)
hp = lambda x, f, o=2: filt(x, 'high', f, o)
bp = lambda x, a, b, o=2: filt(x, 'band', [a, b], o)

def shelf(x, f, db, high=True, q=.707):
    A = 10 ** (db / 40); w = 2 * np.pi * f / SR; al = np.sin(w) / (2 * q); c = np.cos(w); s = 2 * np.sqrt(A) * al; g = 1 if high else -1
    b = [A * ((A + 1) + g * (A - 1) * c + s), -2 * g * A * ((A - 1) + g * (A + 1) * c), A * ((A + 1) + g * (A - 1) * c - s)]
    a = [(A + 1) - g * (A - 1) * c + s, 2 * g * ((A - 1) - g * (A + 1) * c), (A + 1) - g * (A - 1) * c - s]
    return signal.lfilter(np.array(b) / a[0], np.array(a) / a[0], x, axis=0).astype(np.float32)
def peak(x, f, db, q=1):
    A = 10 ** (db / 40); w = 2 * np.pi * f / SR; al = np.sin(w) / (2 * q); c = np.cos(w)
    b = np.array([1 + al * A, -2 * c, 1 - al * A]); a = np.array([1 + al / A, -2 * c, 1 - al / A])
    return signal.lfilter(b / a[0], a / a[0], x, axis=0).astype(np.float32)

def pan(x, p):
    """Equal power, p -1..1; a stereo sound keeps its own width."""
    a = (p + 1) * np.pi / 4; g = np.array([np.cos(a), np.sin(a)]) * np.sqrt(2)
    return (x * g).astype(np.float32)
def width(x, w):
    m = x.mean(1, keepdims=True); return (m + (x - m) * w).astype(np.float32)
def fade(x, a=.002, b=.01):
    x = x.copy(); n = min(T(a), len(x)); k = min(T(b), len(x))
    if n: x[:n] *= (.5 - .5 * np.cos(np.linspace(0, np.pi, n)))[:, None]
    if k: x[-k:] *= (.5 + .5 * np.cos(np.linspace(0, np.pi, k)))[:, None]
    return x
def add(buf, x, at, g=1.0):
    """Adds x to buf with its first sample at index at."""
    i = int(at); j = max(0, -i); e = min(len(buf), i + len(x))
    if e > i + j: buf[i + j:e] += x[j:e - i] * g

def lufs_blocks(x):
    """K-weighted 400 ms blocks, 100 ms apart."""
    y = signal.lfilter([1.53512485958697, -2.69169618940638, 1.19839281085285], [1, -1.69065929318241, .73248077421585], x, axis=0)
    y = signal.lfilter([1, -2, 1], [1, -1.99004745483398, .99007225036621], y, axis=0)
    c = np.concatenate([[0], np.cumsum((y.astype(np.float64) ** 2).sum(1))]); w, h = T(.4), T(.1); i = np.arange(0, len(x) - w + 1, h)
    return (c[i + w] - c[i]) / w
def lufs(x):
    p = lufs_blocks(x); L = lambda q: -0.691 + 10 * np.log10(max(q, 1e-12)); g = p[p > 10 ** ((-70 + .691) / 10)]
    if not len(g): return -99.
    r = L(g.mean()) - 10; g = g[g > 10 ** ((r + .691) / 10)]; return L(g.mean())
def true_peak(x):
    m = 0
    for i in range(0, len(x), SR * 10): m = max(m, np.abs(signal.resample_poly(x[max(0, i - 64):i + SR * 10 + 64], 4, 1, axis=0)).max())
    return 20 * np.log10(max(m, 1e-9))
