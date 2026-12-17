#!/usr/bin/env python3
"""Run after film/capture.mjs. The demo has one clock, so every captured screen says the same week. The film tells five weeks and a Monday:
the first-day screens get "Week 46", the screen after the reset "Week 52" (labels drawn by the app itself, part "after" of capture.mjs).
Also makes proof-end.png: the penalty post with the last picture of its video, for the cut to the next chapter. Can be run again."""
import json, os
import numpy as np
from PIL import Image
D = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../demo/.ad/film3d/screens/'); P = lambda n: D + n + '.png'; BOX = (90, 390, 360, 462)
load = lambda n: Image.open(P(n)).convert('RGB'); lab = {w: load(f'label-week-{w}').resize((270, 72)) for w in (46, 52)}; now = load('home-void').crop(BOX)
near = lambda a, b: np.abs(np.asarray(a).astype(int) - np.asarray(b).astype(int)).mean() < 1.5
J = json.load(open(D + 'screens.json')); done, odd = [], []
for n in ['day1-alone', 'day1-first-post', 'joined'] + [f'day1-people-{i:02d}' for i in range(2, 14)]:
    im = load(n); c = im.crop(BOX)
    if near(c, now): 
        if n == 'day1-people-13': m = im.copy(); m.paste(lab[52], BOX[:2]); m.save(P('monday-home')); J['monday-home'] = {**J[n], 'shows': 'Monday after the reset'}
        im.paste(lab[46], BOX[:2]); im.save(P(n)); done.append(n)
    elif not near(c, lab[46]): odd.append(n)
v = sorted(os.listdir(D + 'proof'))[-1]; f = Image.open(D + 'proof/' + v).convert('RGB'); s = min(f.size); f = f.crop(((f.width - s) // 2, (f.height - s) // 2, (f.width + s) // 2, (f.height + s) // 2)).resize((1170, 1170), Image.LANCZOS)
e = load('proof-phone'); e.paste(f, (0, round(171.5 * 3))); e.save(P('proof-end')); J['proof-end'] = {**J['proof-phone'], 'shows': 'The penalty post, last picture of its video'}
json.dump(J, open(D + 'screens.json', 'w'), indent=1); print('week 46 on', len(done), done, '| no label there:', odd, '| video', v, f.size)
