#!/usr/bin/env python3
"""The ad's voice from a neural model on this Mac: three engines, one way of working. Nothing is sent anywhere and nothing is
downloaded: the models must be there already (HF_HUB_OFFLINE=1).

  1. Choose by ear:   python3 scripts/demo/voice-make.py --samples          -> demo/.ad-src/samples/<engine>-<voice>.m4a
                      (--voices a,b,c for some of them; --list-voices for all there are; --engine <e>, ptts if you don't say)
  2. Make the voice:  python3 scripts/demo/voice-make.py --engine ptts --voice Delia   -> demo/.ad-src/voice/<line>.wav
                      (--takes 4; --only <names or steps> to make those again; --keep to make takes and change nothing;
                       --aside to put them in demo/.ad-src/voice-<name>/ and not in the film)
  3. npm run demo:ad -- --only voice      (or --use <name>, for one that was put aside); then Cmd-R on the stage

Engines: ptts (Phonon 31M, Gradium): the one in use, and the only one tested with the whole script.
         kokoro (Kokoro-82M): NEVER RUN, its package was never installed here; written from memory of its interface.
         qwen (Qwen3-TTS VoiceDesign through mlx-audio: the voice is DESCRIBED, see QWEN below): dropped on 2026-12-15. It loads and
         speaks, at 5 to 20 times the length of the speech; that it keeps one narrator over the script (anchor, below) was never measured.
All three under Apache 2.0: the result may be shared, unlike a macOS voice.
Where: ~/.receipts-voices/{ptts,kokoro,mlx} (a Python environment each), ~/.receipts-voices/hf (HF_HOME, the models). This file runs with any
python3: it starts itself again inside the engine's environment (--worker), one engine at a time.

How: a neural voice needs a passage for its melody, so a step's lines are spoken in one go, as the film says them (npm run demo:ad -- --list
--json: "passages"; an answer that depends on the room gets a passage of its own), and cut at the lines afterwards. Every passage is
spoken several times; scripts/demo/voice-take.mjs listens to every line (with the Mac's own recogniser) and judges it: words missing or
extra, too long for its slot, no pause where one is written, clipping, a statement that doesn't come down at the end, a flat reading,
another voice than the rest. Phonon reads fast (220 to 260 words a minute) and has no setting for it: the render slows a neural voice
down towards 192, by at most 12 % (voice-take.mjs, PACE). The best take of every line wins; the others stay in demo/.ad-src/takes/ until the next run, in case your
ear disagrees (copy one over the line's file).
One narrator: Phonon and Kokoro have fixed voices. Qwen designs a new speaker for every text, so every passage goes on from the same
recording, the sample that was chosen by ear (engine_qwen, anchor)."""
import argparse, json, math, os, re, shutil, subprocess, sys, time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
HOME = Path(os.environ.get("RECEIPTS_VOICES", Path.home() / ".receipts-voices"))
HF = HOME / "hf"
SRC = ROOT / "demo" / ".ad-src"
NODE = next((p for p in ("/usr/local/bin/node", shutil.which("node")) if p and os.path.exists(p)), "node")

# Qwen's voices are descriptions. A new one: add it here, or --voice "a description in your own words"
TONE = ("{who} is explaining something {they} knows well to one person: relaxed, matter-of-fact, at an ordinary conversational pace. Even tone, no word stressed more "
        "than the others. Short natural pauses between sentences, and every sentence comes down at its end. No smile in the voice, no drama, no announcer, no film trailer.")
QWEN = {
    "plain-man": "A man in his late thirties with an ordinary, pleasant, medium-low voice. General American accent. " + TONE.format(who="He", they="he"),
    "plain-woman": "A woman in her late thirties with an ordinary, pleasant, medium-low voice. General American accent. " + TONE.format(who="She", they="she"),
    "older-man": "A man in his late fifties with a calm, slightly dry voice, like a good teacher. General American accent. " + TONE.format(who="He", they="he"),
}
ENGINES = {  # way: raise it when the engine's code below speaks differently, so that old takes aren't used again
    "ptts": {"venv": "ptts", "way": 1, "name": "Phonon", "credit": "Phonon 31M (Gradium), Apache 2.0", "voices": ["Preston", "Miles", "Hugh", "Delia", "Juniper", "Hadley"]},
    "kokoro": {"venv": "kokoro", "way": 1, "name": "Kokoro", "credit": "Kokoro-82M (hexgrad), Apache 2.0", "voices": ["af_heart", "af_bella", "am_michael", "am_fenrir", "bf_emma", "bm_george"]},
    "qwen": {"venv": "mlx", "way": 1, "name": "Qwen3", "credit": "Qwen3-TTS 1.7B VoiceDesign (Alibaba), Apache 2.0", "voices": list(QWEN), "designed": True},
    # a stand-in to test everything around the engines without them: macOS `say`. Rehearsal only, its licence doesn't allow sharing
    "say": {"venv": None, "way": 1, "name": "macOS", "credit": None, "voices": ["Allison (Enhanced)"]},
}
# how a word is written so that the engine says it right (whole words; "*" = every engine)
SPELL = {"*": {"QR": "Q R"}, "kokoro": {}, "ptts": {}, "qwen": {}, "say": {}}
# a sentence said before a line and cut off again, where the line alone comes out unclear ("Scores" as "Schools")
LEAD = {"vo-standings-none": "These are the scores for this week."}
# the same words in two places: the second line's takes are used for both (in the first "reset" comes out as "we set")
SAME = {"vo-standings-x0-few": "vo-standings-x1-full"}
# the lines of a sample: an opening, a fact with a number in it, a request
SAMPLE = ["vo-title", "vo-post-else", "vo-next-x2-else"]


# what --preview plays of a finished voice: the opening, the scoreboard, the last lines
PREVIEW = ["vo-title", "vo-title-x0", "vo-family", "vo-next-x0-else", "vo-next-x2-else", "vo-next-x1-none"]


def die(m):
    sys.exit(f"voice-make: {m}")


def slug(v):
    return re.sub(r"[^a-z0-9]+", "-", v.lower()).strip("-")[:40]


# ------------------------------------------------------------ what to say
ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split()
TENS = "- - twenty thirty forty fifty sixty seventy eighty ninety".split()


def in_words(n):
    if n < 20: return ONES[n]
    if n < 100: return TENS[n // 10] + (f"-{ONES[n % 10]}" if n % 10 else "")
    if n < 1000: return f"{ONES[n // 100]} hundred" + (f" {in_words(n % 100)}" if n % 100 else "")
    return str(n)


def spoken(line, engine):
    """a line as it is given to the engine: no "..." (a voice hesitates on it): a comma where the sentence goes on; numbers as words"""
    t = " ".join(p["text"] for p in line["phrases"])
    t = t[0].upper() + t[1:]
    t = re.sub(r"\d+", lambda m: in_words(int(m[0])), t)
    for w, s in {**SPELL["*"], **SPELL[engine]}.items():
        t = re.sub(rf"(?<!\w){re.escape(w)}(?!\w)", s, t)
    return t if t[-1] in ".!?" else t.rstrip(",;: ") + "."


def passage(lines, engine):
    """lines in one go; a sentence that a later line goes on with ("Mom taps it..." "and she's in.") stays one sentence"""
    out = ""
    for i, l in enumerate(lines):
        t = spoken(l, engine)
        if i + 1 < len(lines) and l["phrases"][-1]["text"].endswith(",") and lines[i + 1]["text"][:1].islower(): t = t[:-1] + ","
        if l["text"][:1].islower() and out.endswith(","): t = t[0].lower() + t[1:]
        out += (" " if out else "") + t
    return out


# ------------------------------------------------------------ the engines (these run inside their own environment)
def snapshot(repo):
    """a model's folder in HF_HOME; never the network"""
    base = HF / "hub" / f"models--{repo.replace('/', '--')}"
    ref = base / "refs" / "main"
    got = [base / "snapshots" / ref.read_text().strip()] if ref.exists() else []
    got += sorted((base / "snapshots").glob("*")) if (base / "snapshots").exists() else []
    for g in got:
        if g.is_dir(): return g
    die(f"{repo} isn't in {HF}")


def write_wav(path, x, sr):
    import wave
    import numpy as np
    x = np.asarray(x, dtype=np.float32).reshape(-1)
    if not len(x) or not np.isfinite(x).all(): raise RuntimeError("no sound came out")
    x = x * min(1.0, 0.97 / float(np.abs(x).max() or 1))
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(int(sr))
        w.writeframes((x * 32767).round().astype("<i2").tobytes())
    return len(x) / sr


def engine_ptts():
    import ptts
    ptts.set_num_threads(4)
    # the folder itself: ptts.TTS() alone wants the revision that is written into the package, and would fetch it
    tts = ptts.TTS(str(snapshot("gradium/phonon-31m-en")), lang="en", voice_catalog=str(snapshot("gradium/phonon-voices")))

    def speak(job):
        n = job["take"]
        return tts.synth(job["text"], voice=job["voice"], seed=7000 + n, temperature=(0.3, 0.45, 0.6, 0.35)[n % 4]), tts.sample_rate
    return speak


def engine_kokoro():
    import torch
    from kokoro import KModel, KPipeline
    torch.set_num_threads(4)
    at = snapshot("hexgrad/Kokoro-82M")
    model, pipes = KModel(repo_id="hexgrad/Kokoro-82M", config=str(at / "config.json"), model=str(at / "kokoro-v1_0.pth")).eval(), {}

    def speak(job):
        import numpy as np
        lang = job["voice"][0]  # a = American, b = British
        pipe = pipes.setdefault(lang, None) or pipes.__setitem__(lang, KPipeline(lang_code=lang, repo_id="hexgrad/Kokoro-82M", model=model)) or pipes[lang]
        # the same words always come out the same: another take is another pace
        got = [r.audio for r in pipe(job["text"], voice=str(at / "voices" / f"{job['voice']}.pt"), speed=(1.0, 0.94, 1.06, 0.9)[job["take"] % 4]) if r.audio is not None]
        return np.concatenate([np.asarray(x, dtype=np.float32).reshape(-1) for x in got]), 24000
    return speak


def engine_qwen():
    import mlx.core as mx
    import numpy as np
    from mlx_audio.tts.utils import load_model
    model = load_model(str(snapshot("mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit")))
    sr, per = model.sample_rate, model.config.talker_config.num_code_groups
    FRAME, pick, anchors = 1920 * sr // 24000, model._sample_token, {}  # 12.5 frames a second, `per` codes each

    def codes_of(file):
        """a recording as the model's own codes (its speech tokenizer comes with the encoder): [frames][per]"""
        import soundfile as sf
        x, rate = sf.read(file, dtype="float32", always_2d=True)
        x = x.mean(axis=1)
        if rate != sr:
            from scipy.signal import resample_poly
            from math import gcd
            x = resample_poly(x, sr // gcd(sr, rate), rate // gcd(sr, rate)).astype(np.float32)
        c = np.array(model.speech_tokenizer.encode(mx.array(x)[None, None, :]))
        c = c.reshape(-1, c.shape[-1])  # [per, frames]
        return c[:per].T.tolist()

    def speak(job):
        """The model designs a new speaker for every text. With an anchor (a recording of the voice, and its words) it can't: the text
        starts with the anchor's words, and while those are spoken the model isn't asked, it gets the anchor's codes; then it goes on
        by itself, in that voice. The anchor is cut off again."""
        text, given, n = job["text"], [], 0
        if job.get("anchor"):
            given = anchors.setdefault(job["anchor"], None) or anchors.__setitem__(job["anchor"], codes_of(job["anchor"])) or anchors[job["anchor"]]
            text = job["anchor_text"] + " " + text

        def sample(logits, *a, **k):
            nonlocal n
            f, i = divmod(n, per)
            n += 1
            t = pick(logits, *a, **k)
            return mx.array([[given[f][i]]], dtype=t.dtype) if f < len(given) else t
        model._sample_token = sample
        mx.random.seed(100 + job["take"])
        got = list(model.generate_voice_design(text=text, language="English", instruct=job["describe"], max_tokens=int(len(given) + 12.5 * (8 + 0.75 * len(job["text"].split())))))
        x = np.concatenate([np.asarray(r.audio, dtype=np.float32).reshape(-1) for r in got])
        return x[len(given) * FRAME:], sr
    return speak


def engine_say():
    def speak(job):
        aiff = Path(job["file"]).with_suffix(".aiff")
        subprocess.run(["say", "-v", job["voice"], "-r", str((172, 160, 184, 150)[job["take"] % 4]), "-o", str(aiff), job["text"]], check=True)
        subprocess.run(["afconvert", "-f", "WAVE", "-d", "LEI16", str(aiff), job["file"]], check=True)
        aiff.unlink()
        return None, 0
    return speak


def worker():
    """jobs on stdin: {engine, jobs: [{text, voice, take, file}]}; one line of JSON on stdout per finished job"""
    spec, out = json.load(sys.stdin), os.dup(1)
    os.dup2(2, 1)  # whatever a package prints must not get between our lines
    t0 = time.time()
    speak = globals()[f"engine_{spec['engine']}"]()
    print(f"{spec['engine']} loaded in {time.time() - t0:.1f} s", file=sys.stderr)
    for i, j in enumerate(spec["jobs"]):
        t0, r = time.time(), {"i": i}
        try:
            x, sr = speak(j)
            if x is not None: r["secs"] = round(write_wav(j["file"], x, sr), 2)
        except Exception as e:
            r["error"] = f"{type(e).__name__}: {e}"
        r["took"] = round(time.time() - t0, 1)
        os.write(out, (json.dumps(r) + "\n").encode())


def run(engine, jobs, show=True):
    """speaks the jobs in the engine's environment; -> the jobs that came out. The same words, voice and take come out the same: what is
    there already isn't spoken again"""
    key = lambda j: json.dumps([engine, ENGINES[engine]["way"], QWEN.get(j["voice"]), {k: v for k, v in j.items() if k not in ("file", "part")}])
    notes = {Path(j["file"]).parent / "spoken.json" for j in jobs}
    had = {k: v for f in notes if f.exists() for k, v in json.loads(f.read_text()).items()}
    old = [j for j in jobs if had.get(Path(j["file"]).name) == key(j) and Path(j["file"]).exists()]
    if old: print(f"  {len(old)} of {len(jobs)} passages are there already")
    new = [j for j in jobs if j not in old]
    if not new: return jobs
    done = _run(engine, new, show)
    for f in notes: f.write_text(json.dumps({**(json.loads(f.read_text()) if f.exists() else {}), **{Path(j["file"]).name: key(j) for j in done if Path(j["file"]).parent == f.parent}}))
    return [j for j in jobs if j in old or j in done]


def _run(engine, jobs, show):
    venv = ENGINES[engine]["venv"]
    py = HOME / venv / "bin" / "python" if venv else Path(sys.executable)
    if not py.exists(): die(f"the {engine} engine needs its environment, {HOME / venv} (see SOUND.md: how it is made)")
    env = {**os.environ, "HF_HOME": str(HF), "HF_HUB_OFFLINE": "1", "TRANSFORMERS_OFFLINE": "1", "HF_HUB_DISABLE_TELEMETRY": "1", "TOKENIZERS_PARALLELISM": "false"}
    log = SRC / "takes" / f"{engine}.log"
    log.parent.mkdir(parents=True, exist_ok=True)
    done = []
    with open(log, "w") as err:
        p = subprocess.Popen([str(py), __file__, "--worker"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=err, text=True, env=env, cwd=str(HOME if HOME.exists() else ROOT))
        p.stdin.write(json.dumps({"engine": engine, "jobs": [{**j, **({"describe": QWEN.get(j["voice"], j["voice"])} if engine == "qwen" else {})} for j in jobs]})); p.stdin.close()
        for l in p.stdout:
            r = json.loads(l); j = jobs[r["i"]]
            if "error" in r: print(f"  {j['voice'][:24]:24} take {j['take'] + 1}  FAILED: {r['error']}"); continue
            done.append(j)
            if show: print(f"  {j['voice'][:24]:24} take {j['take'] + 1}  {r.get('secs', 0):5.1f} s of speech in {r['took']:.1f} s  {j['text'][:60]}...", flush=True)
    if p.wait() or not done: die(f"{engine} didn't speak. The end of {log}:\n" + "\n".join(log.read_text().splitlines()[-12:]))
    return done


# ------------------------------------------------------------ everything else (any python3)
def node(args, stdin=None):
    r = subprocess.run([NODE, *map(str, args)], input=stdin, capture_output=True, text=True)
    if r.returncode: die(f"{' '.join(map(str, args))}: {r.stderr.strip()[-1200:]}")
    return json.loads(r.stdout)


def script():
    s = node([HERE / "ad-render.mjs", "--list", "--json"])
    return s["steps"], {l["name"]: {**l, "step": st["id"]} for st in s["steps"] for l in st["lines"]}


def job(line):
    return {k: line[k] for k in ("name", "text", "max", "mic", "how", "phrases")}


def cut(takes, where, tag):
    return node([HERE / "voice-take.mjs"], json.dumps({"do": "cut", "dir": str(where), "tag": tag, "takes": takes}))


ANCHOR = "vo-title"  # the line of a chosen sample that every passage of a designed voice starts from


def anchor(a, e, by, work):
    """one narrator for a voice that is designed anew every time: -> (wav of the anchor line, its words). From --anchor, or the sample
    that was chosen (samples/raw/), or, when there is none, the best of a few readings made now"""
    src = Path(a.anchor).expanduser() if a.anchor else SRC / "samples" / "raw" / f"{slug(ENGINES[e]['name'])}-{slug(a.voice)}.wav"
    if a.anchor and not src.exists(): die(f"no file {src}")
    line = by[ANCHOR]
    if src.exists():
        got = cut([{"file": str(src), "lines": [job(line)], "find": True}], work / "anchor", "a")["takes"]
    else:
        print(f"  no chosen sample of this voice: {a.takes} readings to find one")
        ls = [by[n] for n in SAMPLE]
        done = run(e, [{"text": passage(ls, e), "voice": a.voice, "take": t, "file": str(work / f"anchor-{t + 1}.wav")} for t in range(a.takes)])
        got = [g[:1] for g in sorted(cut([{"file": j["file"], "lines": [job(l) for l in ls]} for j in done], work / "anchor", "a")["takes"], key=total)]
    if not got or got[0][0].get("lost"): die(f"the anchor ({src}) must have the words \"{line['text']}\" in it")
    print(f"  one narrator: every passage goes on from {Path(got[0][0]['file']).relative_to(ROOT)} ({got[0][0]['pitch']} Hz)")
    return got[0][0]["file"], spoken(line, e)


def total(lines):
    return sum(99 if l.get("lost") else l["score"] for l in lines)


def samples(a):
    _, by = script()
    lines = [by[n] for n in SAMPLE if n in by]
    out = Path(a.out or SRC / "samples")
    out.mkdir(parents=True, exist_ok=True)
    made = []
    for e in [a.engine or "ptts"]:
        if ENGINES[e]["venv"] and not (HOME / ENGINES[e]["venv"] / "bin" / "python").exists(): print(f"{e}: no environment, skipped"); continue
        voices = [v.strip() for v in a.voices.split(",")] if a.voices else ENGINES[e]["voices"]
        work = SRC / "takes" / f"samples-{e}"
        shutil.rmtree(work / "lines", ignore_errors=True); work.mkdir(parents=True, exist_ok=True)
        print(f"{ENGINES[e]['name']}: {len(voices)} voices, {a.takes} takes each")
        jobs = [{"text": passage(lines, e), "voice": v, "take": t, "file": str(work / f"{slug(v)}-{t + 1}.wav")} for v in voices for t in range(a.takes)]
        try: done = run(e, jobs)
        except SystemExit as x: print(x); continue
        got = cut([{"file": j["file"], "lines": [job(l) for l in lines]} for j in done], work / "lines", "s")["takes"]
        (out / "raw").mkdir(exist_ok=True)
        mixes, notes = [], []
        for v in voices:
            best = min(((total(g), i) for i, (j, g) in enumerate(zip(done, got)) if j["voice"] == v), default=None)
            if not best: continue
            g, f = got[best[1]], out / f"{slug(ENGINES[e]['name'])}-{slug(v)}.m4a"
            shutil.copyfile(done[best[1]]["file"], out / "raw" / f"{f.stem}.wav")  # the chosen one anchors the whole script (Qwen)
            mixes.append({"file": str(f), "lines": [{**job(by[l["name"]]), "slow": True, "file": l["file"]} for l in g if not l.get("lost")]})
            notes.append(f"take {done[best[1]]['take'] + 1}, {best[0]:.1f} points off" + "".join(f"; {l['name']}: {', '.join(l.get('why') or ['lost'])}" for l in g if l.get("lost") or l.get("why")))
        for m, n in zip(node([HERE / "voice-take.mjs"], json.dumps({"do": "mix", "mixes": [m for m in mixes if m["lines"]], "pause": 0.55})), notes):
            made.append(m["file"])
            print(f"  -> {Path(m['file']).name:28} {m['secs']:.1f} s  ({n})")
    if not made: die("no samples came out")
    print(f"\n{len(made)} samples in {out}\nListen, then: python3 scripts/demo/voice-make.py --engine <engine> --voice <name>")


def preview(a):
    """the finished voices one after the other, as the film plays them: demo/.ad-src/samples/new-<name>.m4a"""
    _, by = script()
    sets, mixes = {}, []
    for d in [*SRC.glob("voice-*"), SRC / "voice"]:  # the one in the film last: it wins over a copy beside it
        about = json.loads((d / "voice.json").read_text()) if (d / "voice.json").exists() else {}
        if about: sets[slug(about.get("voice") or about["name"])] = (d, about)
    for name, (d, about) in sets.items():
        ls = [{**job(by[n]), "slow": about["kind"] == "neural", "file": str(d / f"{n}.wav")} for n in PREVIEW if n in by and (d / f"{n}.wav").exists() and about.get("said", {}).get(n) == by[n]["text"]]
        if len(ls) < len(PREVIEW): print(f"  {name}: {len(PREVIEW) - len(ls)} lines are missing or have older words")
        if ls: mixes.append({"file": str(SRC / "samples" / f"new-{name}.m4a"), "lines": ls})
    if not mixes: die("there is no finished voice yet")
    for m in node([HERE / "voice-take.mjs"], json.dumps({"do": "mix", "mixes": mixes, "pause": 0.5})): print(f"  -> {m['file']}  {m['secs']:.1f} s")


def make(a):
    steps, by = script()
    e, v = a.engine, a.voice
    if not e or not v: die("say which: --engine ptts --voice Delia (or --samples first)")
    want = [n for n in by if not a.only or any(o in (n, by[n]["step"]) for o in a.only.split(","))]
    if not want: die(f"no line or step called {a.only}")
    work = SRC / "takes" / f"{e}-{slug(v)}"
    cuts = work / ("lines-only" if a.only else "lines")
    shutil.rmtree(cuts, ignore_errors=True); work.mkdir(parents=True, exist_ok=True)
    parts = [{"lines": p["lines"], "take": [n for n in p["take"] if n in want]} for st in steps for p in st["passages"]]
    if ENGINES[e].get("designed"):  # slow, and every passage costs the anchor again: few long ones, the script top to bottom, whole steps
        parts, words = [], 0
        for st in steps:
            names = [l["name"] for l in st["lines"] if l["name"] in want]
            more = sum(len(by[n]["text"].split()) for n in names)
            if not parts or words + more > 65: parts.append({"lines": [], "take": []}); words = 0
            parts[-1]["lines"] += names; parts[-1]["take"] += names; words += more
    parts = [{**p, "n": i + 1} for i, p in enumerate(parts) if p["take"]]
    print(f"{ENGINES[e]['name']} {v}: {len(want)} lines in {len(parts)} passages, {a.takes} takes each")
    first = dict(zip(("anchor", "anchor_text"), anchor(a, e, by, work))) if ENGINES[e].get("designed") and not a.loose else {}
    jobs = [{**first, "text": " ".join(filter(None, [a.lead or LEAD.get(p["lines"][0]), passage([by[n] for n in p["lines"]], e)])), "voice": v, "take": t, "file": str(work / f"passage{p['n']}-{t + 1}.wav"), "part": k} for k, p in enumerate(parts) for t in range(a.takes)]
    done = run(e, jobs, show=a.loud or len(jobs) < 12)
    got = cut([{"file": j["file"], "lines": [job(by[n]) for n in parts[j["part"]]["lines"]], "find": bool(a.lead) or parts[j["part"]]["lines"][0] in LEAD} for j in done], cuts, "t")
    if not got["ear"]: print("  (no recogniser on this Mac: the words are NOT checked; listen to everything)")
    takes = {n: [] for n in want}
    for j, g in zip(done, got["takes"]):
        for l in g:
            if l["name"] in parts[j["part"]]["take"]: takes[l["name"]].append({**l, "take": j["take"]})
    good = {n: [t for t in ts if not t.get("lost")] for n, ts in takes.items()}
    for n, o in SAME.items():
        if good.get(n) and good.get(o) and by[n]["text"] == by[o]["text"]: good[n] = good[o]
    # the voice's usual pitch and colour: a take far from it sounds like somebody else
    pool = [t for ts in good.values() for t in ts]
    mid = lambda xs: sorted(xs)[len(xs) // 2] if xs else 0
    lively = mid([t["span"] for t in pool])  # this voice's usual range: a take far over it stresses single words
    hz, colour = mid([t["pitch"] for t in pool if t["pitch"]]), [mid(b) for b in zip(*[t["colour"] for t in pool])]
    def other(t):
        d = (sum((p - q) ** 2 for p, q in zip(t["colour"], colour)) / max(1, len(colour))) ** 0.5
        return d, abs(12 * math.log2(t["pitch"] / hz)) if t["pitch"] and hz else 0
    rows, lost = [], []
    for n in want:
        best = None
        for t in good[n]:
            d, st = other(t)
            t["off"] = (round(d, 1), round(st, 1))
            s = t["score"] + max(0, d - 4) * 0.25 + max(0, st - 3) * 0.25 + max(0, t["span"] - lively - 1.5) * 0.15
            if best is None or s < best[0]: best = (s, t)
        if best: rows.append((n, *best))
        else: lost.append(n)
    if rows: print(f"\none voice? {hz} Hz in the middle; the chosen lines lie {sum(t['off'][1] for _, _, t in rows) / len(rows):.1f} semitones (at most {max(t['off'][1] for _, _, t in rows):.1f}) and {sum(t['off'][0] for _, _, t in rows) / len(rows):.1f} dB of colour (at most {max(t['off'][0] for _, _, t in rows):.1f}) from it")
    if rows: print(f"pace: {60 * sum(len(re.findall(r"[A-Za-z']+", spoken(by[n], e))) for n, _, _ in rows) / sum(t['secs'] for _, _, t in rows):.0f} words a minute without the pauses between sentences")
    if not a.keep:
        voice = SRC / (f"voice-{slug(v)}" if a.aside else "voice")
        voice.mkdir(parents=True, exist_ok=True)
        about = {"name": f"{ENGINES[e]['name']} {v}" if len(v) < 30 else f"{ENGINES[e]['name']}, a described voice", "kind": "macos" if e == "say" else "neural", "engine": e, "voice": v, "credit": ENGINES[e]["credit"], "said": {n: by[n]["text"] for n, _, _ in rows}, **({"description": QWEN.get(v, v)} if e == "qwen" else {})}
        was = json.loads((voice / "voice.json").read_text()) if (voice / "voice.json").exists() else {}
        before = SRC / "voice-before" / time.strftime("%Y%m%d-%H%M%S")
        for f in list(voice.iterdir()):  # nobody's recordings are thrown away; another voice's lines don't stay among these
            if f.suffix.lower() in (".wav", ".mp3", ".m4a", ".aiff", ".aif", ".caf", ".flac") and (f.stem in want or f.stem not in by or was.get("name") != about["name"]):
                if was.get("kind") in ("neural", "macos"): f.unlink()  # made by this script: it can make them again
                else: before.mkdir(parents=True, exist_ok=True); f.rename(before / f.name)
        for n, _, t in rows: shutil.copyfile(t["file"], voice / f"{n}.wav")
        if was.get("name") == about["name"]: about["said"] = {n: t for n, t in {**was.get("said", {}), **about["said"]}.items() if (voice / f"{n}.wav").exists()}
        (voice / "voice.json").write_text(json.dumps(about, indent=2) + "\n")
        if before.exists(): print(f"  the takes that were there: {before}")
    print(f"\n{'line':24}{'s':>6}{'of':>6}  take  off  what is wrong with the best one")
    for n, s, t in rows: print(f"{n:24}{t['secs']:6.2f}{by[n]['max'] or 0:6.1f}  {t['take'] + 1:>3}  {s:4.1f}  {'; '.join(t['why'])}")
    bad = [n for n, s, _ in rows if s > 2]
    if lost: print(f"\nNOT FOUND in any take: {', '.join(lost)}")
    if bad or lost: print(f"\nListen to these, or make them again: --only {','.join(lost + bad)} --takes {a.takes + 4}")
    print(f"\nAll takes: {cuts}" + ("" if a.keep else f"\nNext: npm run demo:ad -- {'--use ' + slug(v) if a.aside else '--only voice'}"))


def voices(a):
    for e in [a.engine] if a.engine else ["ptts", "kokoro", "qwen"]:
        print(f"{e} ({ENGINES[e]['name']})")
        if e == "qwen": print("\n".join(f"  {k}: {d}" for k, d in QWEN.items()), "\n  or describe one: --voice \"...\"")
        elif e == "kokoro": print("  " + " ".join(p.stem for p in sorted((snapshot("hexgrad/Kokoro-82M") / "voices").glob("[ab]*.pt"))), "\n  (a = American, b = British; f, m; grades in the model's VOICES.md: af_heart A, af_bella A-, bf_emma B-)")
        elif e == "ptts":
            for l in (snapshot("gradium/phonon-voices") / "voices.jsonl").read_text().splitlines():
                d = json.loads(l)
                if d.get("language") == "en": print(f"  {d['name']:28} {d.get('locale') or '':6} {d.get('gender') or '':7} {(d.get('description') or '')[:150]}")


if __name__ == "__main__":
    if sys.argv[1:] == ["--worker"]: worker(); sys.exit()
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--engine", choices=list(ENGINES)); p.add_argument("--voice"); p.add_argument("--voices", help="for --samples, comma-separated")
    p.add_argument("--samples", action="store_true"); p.add_argument("--list-voices", action="store_true"); p.add_argument("--takes", type=int, default=3)
    p.add_argument("--anchor", help="qwen: a recording of the chosen voice that has the opening line in it (default: the sample of that name)")
    p.add_argument("--loose", action="store_true", help="qwen: no anchor (every passage gets a speaker of its own; to compare)")
    p.add_argument("--describe", help="qwen: the description that belongs to --voice, when it isn't in QWEN above")
    p.add_argument("--only", help="line names or steps, comma-separated"); p.add_argument("--keep", action="store_true", help="make takes, leave the film's voice as it is")
    p.add_argument("--preview", action="store_true", help="25 seconds of every finished voice: demo/.ad-src/samples/new-<name>.m4a")
    p.add_argument("--lead", help="with --only: a sentence to say before the line (it is cut off again), when the line alone comes out unclear")
    p.add_argument("--aside", action="store_true", help="into demo/.ad-src/voice-<name>/, beside the film's voice; npm run demo:ad -- --use <name> puts it in the film")
    p.add_argument("--out", help="where the samples go"); p.add_argument("--loud", action="store_true", help="a line for every passage")
    a = p.parse_args()
    sys.stdout.reconfigure(line_buffering=True)
    if a.describe: QWEN[a.voice] = a.describe
    (voices if a.list_voices else samples if a.samples else preview if a.preview else make)(a)
