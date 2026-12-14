#!/usr/bin/env python3
"""Pictures for the Gullick Family demo.

Turns the photos dropped in demo/gullick/photos/ into demo/gullick/.build/photos.json, the file the seeder
(scripts/demo/seed.mjs) reads. Every shot without a photo, and every kind of task, gets a calm emoji picture
instead, so the demo always has something to show.

  python3 scripts/demo/photos.py            build (skips work for unchanged inputs) and print the shot table
  python3 scripts/demo/photos.py --report   only print the shot table, with what to photograph
  python3 scripts/demo/photos.py --force    rebuild everything, ignoring the cache

Naming: demo/gullick/photos/S07.jpg, or any name starting with "S07-", "S07_" or "S07 " (jpg, jpeg, png, heic,
heif or webp, any case). Profile photos: demo/gullick/photos/avatars/<member>.jpg, e.g. avatars/ollie.jpg.
Nothing from the camera (EXIF, GPS, camera model) goes into the manifest: every picture is re-encoded.

Manifest: { version: 1, generatedAt, shots: {S01: {photo, thumb, source, file}}, art: {kind: [6 x {photo, thumb}]},
avatars: {memberKey: dataUri} }. Limits: photo <= 200000 chars, thumb <= 24000 (220x220), avatar <= 30000 (192x192).
"""
import argparse
import base64
import colorsys
import hashlib
import io
import json
import math
import os
import random
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

try:
    from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageOps
except ImportError:  # pragma: no cover
    sys.exit("photos.py needs Pillow: python3 -m pip install Pillow")

ROOT = Path(__file__).resolve().parents[2]
GULLICK = ROOT / "demo" / "gullick"
FAMILY = GULLICK / "family.json"
PHOTOS = GULLICK / "photos"
AVATARS = PHOTOS / "avatars"
LIVE_DIR = GULLICK / "live"
LIVE = LIVE_DIR / "workout.jpg"
BUILD = GULLICK / ".build"
MANIFEST = BUILD / "photos.json"
CACHE = BUILD / "photos-cache.json"
EMOJI_FONT = Path("/System/Library/Fonts/Apple Color Emoji.ttc")

EXTS = (".jpg", ".jpeg", ".png", ".heic", ".heif", ".webp")
HEIF_EXTS = (".heic", ".heif")
JPEG_PREFIX = "data:image/jpeg;base64,"
AVATAR_RE = re.compile(r"^data:image/jpeg;base64,[A-Za-z0-9+/=]+$")
PHOTO_MAX, THUMB_MAX, AVATAR_MAX = 200000, 24000, 30000
PHOTO_SIDES = (1080, 960, 840, 720)  # longest side: try the big one first, smaller ones only if the photo won't fit
THUMB_PX, AVATAR_PX, ART_PX, ART_VARIANTS = 220, 192, 720, 6
EXTRA_KINDS = ("leaves", "garage", "breakfast", "dishes", "car", "couch")  # penalty proofs, and Matthew's fake run

# One emoji (with plainer stand-ins in case the font lacks it) and one muted background per kind, as (hue, saturation,
# lightness). Desaturated mid-tones that sit quietly in a dark app; no pure red, which the app keeps for danger.
KIND_STYLE = {
    "walk": (("🚶", "👟"), (175, 0.16, 0.40)),
    "workout": (("🏋", "💪"), (218, 0.18, 0.40)),
    "run": (("👟", "🏃"), (35, 0.16, 0.42)),
    "bike": (("🚲", "🚴"), (25, 0.14, 0.42)),
    "sport": (("🏀", "⚽"), (212, 0.20, 0.40)),
    "hike": (("🥾", "⛰"), (110, 0.12, 0.40)),
    "yoga": (("🧘", "🙆"), (265, 0.14, 0.42)),
    "sleep": (("😴", "🛏"), (228, 0.20, 0.34)),
    "phone": (("📵", "📱"), (210, 0.10, 0.36)),
    "read": (("📚", "📖"), (160, 0.14, 0.38)),
    "puzzle": (("🧩", "✏"), (280, 0.12, 0.40)),
    "music": (("🎸", "🎵"), (195, 0.20, 0.36)),
    "cook": (("🍝", "🍳"), (95, 0.12, 0.38)),
    "dishes": (("🍽", "🧽"), (205, 0.18, 0.40)),
    "clean": (("🧹", "✨"), (200, 0.14, 0.44)),
    "laundry": (("🧺", "👕"), (220, 0.12, 0.46)),
    "yard": (("🍂", "🌳"), (100, 0.13, 0.38)),
    "garden": (("🪴", "🌱"), (28, 0.16, 0.44)),
    "bake": (("🍪", "🧁"), (215, 0.16, 0.42)),
    "mealprep": (("🥗", "🍱"), (32, 0.14, 0.40)),
    "call": (("☎", "📞"), (185, 0.16, 0.38)),
    "dinner": (("🍲", "🍽"), (205, 0.12, 0.38)),
    "help": (("🤝", "🙌"), (165, 0.14, 0.40)),
    "leaves": (("🍂", "🍁"), (208, 0.16, 0.38)),
    "garage": (("🧰", "🔧"), (200, 0.06, 0.40)),
    "breakfast": (("🥞", "🍳"), (214, 0.18, 0.38)),
    "car": (("🚗", "🚙"), (198, 0.12, 0.42)),
    "couch": (("🛋", "📺"), (32, 0.12, 0.42)),
}
LAST_RESORT_EMOJI = ("⭐", "✅")
LIGHT_STEPS = (0.0, -0.03, 0.03, -0.015, 0.045, 0.015)  # per variant, so a kind's six pictures aren't identical


def rel(p):
    try:
        return Path(p).resolve().relative_to(ROOT).as_posix()
    except ValueError:
        return str(p)


def sha1_bytes(b):
    return hashlib.sha1(b).hexdigest()


def read_json(path):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


# ---------------------------------------------------------------------------------------------------- the plan

def make_plan(family):
    """Which shots exist, what kind of picture each needs, and every kind that needs a set of art."""
    task_kind = {t["id"]: t.get("kind") or t["id"] for t in family.get("tasks", [])}
    used = {}  # shot id -> kind of the post (or penalty proof) that shows it
    for proof in (h.get("proof") or {} for h in family.get("penaltyHistory", [])):
        if proof.get("shot"):
            used.setdefault(proof["shot"], proof.get("kind") or "car")
    for block in ("thisWeek", "lastWeekend"):
        for post in (family.get(block) or {}).get("posts", []):
            if post.get("shot"):
                kind = "couch" if post.get("fake") else task_kind.get(post.get("task"))
                used.setdefault(post["shot"], kind or "walk")
    kinds = []
    for k in [t.get("kind") or t["id"] for t in family.get("tasks", [])]:
        if k not in kinds:
            kinds.append(k)
    for h in family.get("penaltyHistory", []):
        k = (h.get("proof") or {}).get("kind")
        if k and k not in kinds:
            kinds.append(k)
    for k in list(EXTRA_KINDS) + list(used.values()):
        if k not in kinds:
            kinds.append(k)
    shots, per_kind, warnings = [], {}, []
    for s in family.get("shots", []):
        if s["id"] == "LIVE":
            continue
        kind = used.get(s["id"])
        if not kind:
            kind = kinds[0]
            warnings.append(f"{s['id']} isn't used by any post in family.json; its fallback picture is '{kind}'")
        variant = per_kind.get(kind, 0) % ART_VARIANTS  # shots of the same kind get different pictures
        per_kind[kind] = per_kind.get(kind, 0) + 1
        shots.append({"id": s["id"], "for": s.get("for", ""), "shoot": s.get("shoot", ""), "kind": kind, "variant": variant})
    live = next((s for s in family.get("shots", []) if s["id"] == "LIVE"), None)
    members = [m["key"] for m in family.get("members", [])]
    return {"shots": shots, "kinds": kinds, "members": members, "live": live, "warnings": warnings}


def match_shot(name, shot_ids):
    low = name.lower()
    stem = os.path.splitext(low)[0]
    for sid in shot_ids:
        s = sid.lower()
        if stem == s or low.startswith((s + "-", s + "_", s + " ")):
            return sid
    return None


def find_inputs(plan):
    """User photos per shot id and per member, plus notes about files that were skipped."""
    ids = [s["id"] for s in plan["shots"]]
    by_shot, notes = {}, []
    if PHOTOS.is_dir():
        for p in sorted(PHOTOS.iterdir(), key=lambda x: x.name.lower()):
            if p.name.startswith(".") or not p.is_file() or p.name.lower() == "readme.md":
                continue
            if p.suffix.lower() not in EXTS:
                notes.append(f"ignored {rel(p)}: only jpg, jpeg, png, heic, heif and webp are used")
                continue
            sid = match_shot(p.name, ids)
            if sid:
                by_shot.setdefault(sid, []).append(p)
                continue
            m = re.match(r"s0*(\d{1,2})(?=$|[-_ .])", os.path.splitext(p.name.lower())[0])
            if p.name.lower().startswith("live"):
                notes.append(f"ignored {rel(p)}: the live photo goes in {rel(LIVE)}")
            elif m and f"S{int(m.group(1)):02d}" in ids:
                notes.append(f"ignored {rel(p)}: name it S{int(m.group(1)):02d}{p.suffix} (or S{int(m.group(1)):02d}-anything{p.suffix})")
            else:
                notes.append(f"ignored {rel(p)}: the name must start with a shot id, S01 to {ids[-1] if ids else 'S27'}")
    shots = {}
    for sid, files in by_shot.items():
        files.sort(key=lambda x: (os.path.splitext(x.name)[0].lower() != sid.lower(), x.name.lower()))
        shots[sid] = files[0]
        if len(files) > 1:
            notes.append(f"{sid}: using {files[0].name}; ignoring {', '.join(f.name for f in files[1:])}")
    avatars = {}
    if AVATARS.is_dir():
        keys = {k.lower(): k for k in plan["members"]}
        for p in sorted(AVATARS.iterdir(), key=lambda x: x.name.lower()):
            if p.name.startswith(".") or not p.is_file() or p.name.lower() == "readme.md":
                continue
            key = keys.get(os.path.splitext(p.name)[0].lower())
            if p.suffix.lower() not in EXTS:
                notes.append(f"ignored {rel(p)}: only jpg, jpeg, png, heic, heif and webp are used")
            elif not key:
                notes.append(f"ignored {rel(p)}: name it after a member, e.g. avatars/ollie.jpg")
            elif key in avatars:
                notes.append(f"avatar {key}: using {avatars[key].name}; ignoring {p.name}")
            else:
                avatars[key] = p
    return {"shots": shots, "avatars": avatars, "notes": notes}


# ---------------------------------------------------------------------------------------------------- encoding

def qualities(start, step, low):
    qs = list(range(start, low, -step))
    return qs + [low] if qs[-1] != low else qs


def jpeg_uri(img, q):
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=q, optimize=True)  # no exif/icc/xmp passed, so none is written
    return JPEG_PREFIX + base64.b64encode(buf.getvalue()).decode("ascii")


def encode_fit(img, limit, qs):
    for q in qs:
        uri = jpeg_uri(img, q)
        if len(uri) <= limit:
            return uri, q
    return None, None


def shrink(img, side):
    w, h = img.size
    if max(w, h) <= side:
        return img
    k = side / max(w, h)
    return img.resize((max(1, round(w * k)), max(1, round(h * k))), Image.LANCZOS, reducing_gap=3.0)


def center_square(img, px):
    side = min(img.size)
    left, top = (img.width - side) // 2, (img.height - side) // 2
    return img.crop((left, top, left + side, top + side)).resize((px, px), Image.LANCZOS, reducing_gap=3.0)


def fit_photo(img):
    """Longest side 1080 (never upscaled) from quality 82 down in steps of 6; then 960, 840, 720; at 720 down to 30."""
    qs = qualities(82, 6, 30)
    tries = [(side, q) for side in PHOTO_SIDES for q in qs if q >= 58] + [(PHOTO_SIDES[-1], q) for q in qs if q < 58]
    sized, seen = {}, set()
    for side, q in tries:
        if side not in sized:
            sized[side] = shrink(img, side)
        im = sized[side]
        if (im.size, q) in seen:
            continue
        seen.add((im.size, q))
        uri = jpeg_uri(im, q)
        if len(uri) <= PHOTO_MAX:
            return uri, q, im.size
    raise RuntimeError("could not get it under 200000 characters")


def make_thumb(img):
    uri, _ = encode_fit(center_square(img, THUMB_PX), THUMB_MAX, qualities(62, 8, 30))
    if not uri:
        raise RuntimeError("thumb would not fit")
    return uri


# ---------------------------------------------------------------------------------------------------- user photos

def heic_to_jpeg(path, tmp):
    sips = shutil.which("sips")
    if not sips:
        raise RuntimeError("HEIC needs macOS 'sips'; export the photo as JPEG instead")
    out = Path(tmp) / "converted.jpg"
    r = subprocess.run([sips, "-s", "format", "jpeg", "-s", "formatOptions", "92", str(path), "--out", str(out)],
                       capture_output=True, text=True)
    if r.returncode != 0 or not out.exists():
        raise RuntimeError("sips could not convert it: " + (r.stderr or r.stdout).strip()[-200:])
    return out


def flatten(img):
    """Plain RGB; anything see-through goes onto white, like the app's own avatar crop."""
    if img.mode in ("RGBA", "LA", "PA", "La", "RGBa") or (img.mode == "P" and "transparency" in img.info):
        img = img.convert("RGBA")
        out = Image.new("RGB", img.size, (255, 255, 255))
        out.paste(img, mask=img.getchannel("A"))
        return out
    if img.mode in ("I", "I;16", "I;16B", "I;16L", "I;16N"):  # 16-bit greyscale PNG
        img = img.convert("I").point(lambda v: v * (1 / 256)).convert("L")
    return img if img.mode == "RGB" else img.convert("RGB")


_SRGB = None


def to_srgb(img, icc):
    """iPhone photos are Display P3; without converting, they look flat once the profile is dropped."""
    global _SRGB
    if not icc:
        return img
    try:
        from PIL import ImageCms
        if _SRGB is None:
            _SRGB = ImageCms.createProfile("sRGB")
        return ImageCms.profileToProfile(img, ImageCms.ImageCmsProfile(io.BytesIO(icc)), _SRGB, outputMode="RGB")
    except Exception:
        return img


def open_upright(path, box):
    """The picture the right way up, as RGB, plus its colour profile. 'box' lets JPEG decoding skip pixels we don't need."""
    path = Path(path)
    with tempfile.TemporaryDirectory(prefix="receipts-photo-") as tmp:
        src = heic_to_jpeg(path, tmp) if path.suffix.lower() in HEIF_EXTS else path
        img = Image.open(src)
        if img.format == "JPEG":
            img.draft("RGB", (box, box))
        img.load()
        icc = img.info.get("icc_profile")
        img = ImageOps.exif_transpose(img)  # applies the EXIF orientation; the tag itself is never written out
        img = flatten(img)
    img.info = {}
    return img, icc


def job_photo(path):
    img, icc = open_upright(path, PHOTO_SIDES[0])
    img = to_srgb(shrink(img, PHOTO_SIDES[0]), icc)
    img.info = {}
    photo, q, size = fit_photo(img)
    return {"photo": photo, "thumb": make_thumb(img), "q": q, "size": list(size)}


def job_avatar(path):
    img, icc = open_upright(path, AVATAR_PX * 2)
    img = to_srgb(center_square(img, AVATAR_PX), icc)
    img.info = {}
    uri, q = encode_fit(img, AVATAR_MAX, qualities(82, 6, 30))
    if not uri or not AVATAR_RE.match(uri):
        raise RuntimeError("avatar would not fit in 30000 characters")
    return {"avatar": uri, "q": q}


# ---------------------------------------------------------------------------------------------------- art

_FONT = None
_VIGNETTE = None


def emoji_font():
    global _FONT
    if _FONT is None:
        try:
            _FONT = ImageFont.truetype(str(EMOJI_FONT), 160)  # the colour font only has bitmaps at fixed sizes; 160 is the largest
        except OSError:
            _FONT = False
    return _FONT


def render_glyph(ch):
    """The emoji drawn on a transparent canvas and cropped to what it covers; None if the font has no picture for it."""
    font = emoji_font()
    if not font:
        return None
    ch = ch.replace("️", "")
    canvas = Image.new("RGBA", (320, 320), (0, 0, 0, 0))  # roomy, so no glyph gets clipped whatever its metrics
    try:
        ImageDraw.Draw(canvas).text((80, 80), ch, font=font, embedded_color=True)
    except Exception:
        return None
    alpha = canvas.getchannel("A")
    box = alpha.getbbox()
    if not box or box[2] - box[0] < 40 or box[3] - box[1] < 40:
        return None
    solid = sum(alpha.crop(box).histogram()[128:])
    if solid < 0.03 * (box[2] - box[0]) * (box[3] - box[1]):
        return None
    return canvas.crop(box)


def kind_style(kind):
    if kind in KIND_STYLE:
        return KIND_STYLE[kind]
    hue = int(sha1_bytes(kind.encode())[:4], 16) % 360  # a new kind in family.json still gets a steady colour of its own
    return (("✨",), (hue, 0.14, 0.40))


def rgb(h, s, l):
    r, g, b = colorsys.hls_to_rgb((h % 360) / 360.0, max(0.0, min(1.0, l)), max(0.0, min(1.0, s)))
    return (round(r * 255), round(g * 255), round(b * 255))


def vignette():
    global _VIGNETTE
    if _VIGNETTE is None:
        big = int(ART_PX * 1.45)
        g = Image.radial_gradient("L").resize((big, big), Image.BILINEAR)
        o = (big - ART_PX) // 2
        _VIGNETTE = g.crop((o, o, o + ART_PX, o + ART_PX)).point(lambda v: int(229 * (v / 255) ** 1.8))
    return _VIGNETTE


def make_art(kind, glyph, hsl, v):
    S = ART_PX
    rnd = random.Random(f"receipts-art:{kind}:{v}")
    h, s, l = hsl
    h += rnd.uniform(-5, 5)
    l = min(0.6, max(0.2, l + LIGHT_STEPS[v % len(LIGHT_STEPS)]))
    base, deep = rgb(h, s, l), rgb(h, s * 0.9, l * 0.55)
    img = Image.composite(Image.new("RGB", (S, S), deep), Image.new("RGB", (S, S), base), vignette())
    rings = Image.new("L", (S * 2, S * 2), 0)  # two big, barely-there circles, drawn at 2x for smooth edges
    d = ImageDraw.Draw(rings)
    for _ in range(2):
        r = rnd.uniform(200, 380) * 2
        a = rnd.uniform(0, 2 * math.pi)
        dist = rnd.uniform(250, 420) * 2
        cx, cy = S + math.cos(a) * dist, S + math.sin(a) * dist
        d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=rnd.choice((9, 12, 15)))
    img = Image.composite(Image.new("RGB", (S, S), (255, 255, 255)), img, rings.resize((S, S), Image.LANCZOS))
    if glyph is not None:
        k = 330 * rnd.uniform(0.95, 1.04) / max(glyph.size)
        g = glyph.resize((max(1, round(glyph.width * k)), max(1, round(glyph.height * k))), Image.LANCZOS)
        g = g.rotate(rnd.uniform(-6, 6), resample=Image.BICUBIC, expand=True)
        x = round((S - g.width) / 2 + rnd.uniform(-16, 16))
        y = round((S - g.height) / 2 + rnd.uniform(-14, 10))
        shadow = Image.new("L", (S, S), 0)
        shadow.paste(g.getchannel("A"), (x, y + 16))
        q = S // 4
        shadow = (shadow.resize((q, q), Image.BILINEAR).filter(ImageFilter.GaussianBlur(4))
                  .resize((S, S), Image.BILINEAR).point(lambda a: a * 3 // 10))
        img = Image.composite(Image.new("RGB", (S, S), deep), img, shadow)
        img.paste(g, (x, y), g)
    return img


def job_art(kind):
    emojis, hsl = kind_style(kind)
    chosen, glyph = None, None
    for ch in tuple(emojis) + LAST_RESORT_EMOJI:
        glyph = render_glyph(ch)
        if glyph is not None:
            chosen = ch
            break
    variants = []
    for v in range(ART_VARIANTS):
        img = make_art(kind, glyph, hsl, v)
        photo, _ = encode_fit(img, PHOTO_MAX, qualities(82, 6, 30))
        variants.append({"photo": photo, "thumb": make_thumb(img)})
    warn = None
    if chosen is None:
        warn = f"art '{kind}': no emoji font found, so the picture is a plain colour"
    elif chosen != emojis[0]:
        warn = f"art '{kind}': {emojis[0]} doesn't render here, used {chosen}"
    return {"variants": variants, "emoji": chosen, "warning": warn}


def run_job(job):
    kind, arg = job
    try:
        if kind == "art":
            return job_art(arg)
        if kind == "photo":
            return job_photo(arg)
        return job_avatar(arg)
    except Exception as e:  # one bad file must not sink the build: the shot falls back to art
        return {"error": f"{type(e).__name__}: {e}".replace(str(ROOT) + os.sep, "")}


def run_jobs(jobs):
    if not jobs:
        return []
    if len(jobs) > 2 and not os.environ.get("RECEIPTS_PHOTOS_SERIAL"):
        try:
            import concurrent.futures as cf
            import multiprocessing as mp
            workers = max(1, min(len(jobs), os.cpu_count() or 2, 8))
            with cf.ProcessPoolExecutor(max_workers=workers, mp_context=mp.get_context("spawn")) as ex:
                return list(ex.map(run_job, jobs))
        except Exception as e:  # e.g. no process pool in a sandbox: do it one by one
            print(f"  (parallel build unavailable: {e}; working one at a time)")
    return [run_job(j) for j in jobs]


# ---------------------------------------------------------------------------------------------------- build

def file_sig(path, known):
    st = path.stat()
    prev = known.get(rel(path))
    if prev and prev.get("size") == st.st_size and prev.get("mtimeNs") == st.st_mtime_ns and prev.get("sha1"):
        return prev
    h = hashlib.sha1()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return {"size": st.st_size, "mtimeNs": st.st_mtime_ns, "sha1": h.hexdigest()}


def font_sig():
    try:
        st = EMOJI_FONT.stat()
        return [st.st_size, st.st_mtime_ns]
    except OSError:
        return None


def fingerprint(plan, inputs, cache, force):
    """Hashes of everything the manifest depends on, and one key for all of it."""
    script = sha1_bytes(Path(__file__).read_bytes())
    art_key = sha1_bytes(json.dumps([script, plan["kinds"], font_sig()]).encode())
    known = {} if force else (cache.get("files") or {})
    files, shots, avatars = {}, {}, {}
    for sid, p in inputs["shots"].items():
        sig = files[rel(p)] = file_sig(p, known)
        shots[sid] = {"file": rel(p), "sha1": sig["sha1"]}
    for key, p in inputs["avatars"].items():
        sig = files[rel(p)] = file_sig(p, known)
        avatars[key] = {"file": rel(p), "sha1": sig["sha1"]}
    layout = {s["id"]: (["photo", shots[s["id"]]["sha1"]] if s["id"] in shots else ["art", s["kind"], s["variant"]])
              for s in plan["shots"]}
    key = sha1_bytes(json.dumps({"script": script, "art": art_key, "shots": layout,
                                 "avatars": {k: v["sha1"] for k, v in avatars.items()}}, sort_keys=True).encode())
    return {"script": script, "artKey": art_key, "files": files, "shots": shots, "avatars": avatars, "contentKey": key}


def manifest_stat():
    try:
        st = MANIFEST.stat()
        return {"size": st.st_size, "mtimeNs": st.st_mtime_ns}
    except OSError:
        return None


def write_cache(data):
    try:
        with open(CACHE, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=1)
    except OSError:
        pass  # only costs speed next time


def is_up_to_date(fp, cache):
    stat = manifest_stat()
    return bool(cache) and stat is not None and cache.get("contentKey") == fp["contentKey"] and cache.get("manifest") == stat


def valid_pair(e):
    return (isinstance(e, dict) and isinstance(e.get("photo"), str) and e["photo"].startswith(JPEG_PREFIX)
            and len(e["photo"]) <= PHOTO_MAX and isinstance(e.get("thumb"), str)
            and e["thumb"].startswith(JPEG_PREFIX) and len(e["thumb"]) <= THUMB_MAX)


def check_manifest(m, plan):
    problems = []
    if m.get("version") != 1 or not isinstance(m.get("generatedAt"), int):
        problems.append("version/generatedAt")
    for s in plan["shots"]:
        e = m["shots"].get(s["id"])
        if not valid_pair(e) or e.get("source") not in ("photo", "art") or (e["source"] == "photo") != bool(e.get("file")):
            problems.append(f"shot {s['id']}")
    if set(m["shots"]) != {s["id"] for s in plan["shots"]}:
        problems.append("shot ids")
    for k in plan["kinds"]:
        vs = m["art"].get(k)
        if not isinstance(vs, list) or len(vs) != ART_VARIANTS or not all(valid_pair(v) for v in vs):
            problems.append(f"art {k}")
    for k, uri in m["avatars"].items():
        if k not in plan["members"] or not isinstance(uri, str) or len(uri) > AVATAR_MAX or not AVATAR_RE.match(uri):
            problems.append(f"avatar {k}")
    return problems


def build(plan, inputs, force):
    """Returns a result dict for the printout. Reuses earlier work whenever its inputs haven't changed."""
    t0 = time.time()
    cache = {} if force else (read_json(CACHE) or {})
    if cache.get("version") != 1:
        cache = {}
    fp = fingerprint(plan, inputs, cache, force)
    if not force and is_up_to_date(fp, cache):
        if fp["files"] != cache.get("files"):  # same contents, new timestamps: remember them so they aren't hashed again
            write_cache({**cache, "files": fp["files"]})
        return {"status": "up to date", "seconds": time.time() - t0, "failed": {}, "warnings": cache.get("warnings", [])}
    prev = None
    if not force and cache.get("script") == fp["script"] and MANIFEST.exists():
        prev = read_json(MANIFEST)
        if not isinstance(prev, dict) or prev.get("version") != 1:
            prev = None
    prev_shots = (prev or {}).get("shots") or {}
    prev_art = (prev or {}).get("art") or {}
    prev_avatars = (prev or {}).get("avatars") or {}

    art_reusable = prev is not None and cache.get("artKey") == fp["artKey"]
    art, jobs, warnings = {}, [], []
    for k in plan["kinds"]:
        vs = prev_art.get(k) if art_reusable else None
        if isinstance(vs, list) and len(vs) == ART_VARIANTS and all(valid_pair(v) for v in vs):
            art[k] = vs
        else:
            jobs.append(("art", k))
    shot_entries = {}
    for sid, info in fp["shots"].items():
        old = prev_shots.get(sid)
        if (old and old.get("source") == "photo" and old.get("file") == info["file"] and valid_pair(old)
                and (cache.get("shots") or {}).get(sid) == info):
            shot_entries[sid] = old
        else:
            jobs.append(("photo", sid))
    avatars = {}
    for key, info in fp["avatars"].items():
        old = prev_avatars.get(key)
        if old and (cache.get("avatars") or {}).get(key) == info and AVATAR_RE.match(old) and len(old) <= AVATAR_MAX:
            avatars[key] = old
        else:
            jobs.append(("avatar", key))

    n_art = sum(1 for j in jobs if j[0] == "art")
    n_photo = sum(1 for j in jobs if j[0] == "photo")
    n_av = sum(1 for j in jobs if j[0] == "avatar")
    if jobs:
        print(f"Working: {n_art} art sets, {n_photo} photos, {n_av} avatars ...", flush=True)
    order = sorted(jobs, key=lambda j: {"photo": 0, "avatar": 1, "art": 2}[j[0]])  # slow ones (HEIC) first
    real = [(kind, str(inputs["shots"][x]) if kind == "photo" else str(inputs["avatars"][x]) if kind == "avatar" else x)
            for kind, x in order]
    results = run_jobs(real)
    failed, photo_info = {}, {}
    for (kind, x), res in zip(order, results):
        if "error" in res:
            failed[f"{kind} {x}"] = res["error"]
            if kind == "art":  # only if Pillow itself is broken; nothing sensible to fall back to
                raise SystemExit(f"Could not draw the art for '{x}': {res['error']}")
            continue
        if kind == "art":
            art[x] = res["variants"]
            if res.get("warning"):
                warnings.append(res["warning"])
        elif kind == "photo":
            shot_entries[x] = {"photo": res["photo"], "thumb": res["thumb"], "source": "photo", "file": fp["shots"][x]["file"]}
            photo_info[x] = res
        else:
            avatars[x] = res["avatar"]

    shots = {}
    for s in plan["shots"]:
        if s["id"] in shot_entries:
            shots[s["id"]] = shot_entries[s["id"]]
        else:
            a = art[s["kind"]][s["variant"]]
            shots[s["id"]] = {"photo": a["photo"], "thumb": a["thumb"], "source": "art", "file": None}
    manifest = {"version": 1, "generatedAt": int(time.time() * 1000), "shots": shots,
                "art": {k: art[k] for k in plan["kinds"]}, "avatars": {k: avatars[k] for k in plan["members"] if k in avatars}}
    problems = check_manifest(manifest, plan)
    if problems:
        raise SystemExit("The manifest failed its own checks: " + ", ".join(problems))

    BUILD.mkdir(parents=True, exist_ok=True)
    tmp = MANIFEST.with_name(MANIFEST.name + ".tmp")
    try:
        with open(tmp, "w", encoding="ascii") as f:
            json.dump(manifest, f, separators=(",", ":"))
        os.replace(tmp, MANIFEST)
    except OSError as e:
        tmp.unlink(missing_ok=True)
        raise SystemExit(f"Could not write {rel(MANIFEST)}: {e}")
    # A shot whose photo failed is left out of the cache, so the next run tries it again.
    ok_shots = {k: v for k, v in fp["shots"].items() if f"photo {k}" not in failed}
    ok_avatars = {k: v for k, v in fp["avatars"].items() if f"avatar {k}" not in failed}
    write_cache({"version": 1, "script": fp["script"], "artKey": fp["artKey"],
                 "contentKey": None if failed else fp["contentKey"], "manifest": manifest_stat(),
                 "files": fp["files"], "shots": ok_shots, "avatars": ok_avatars, "warnings": warnings})
    return {"status": "built", "seconds": time.time() - t0, "failed": failed, "warnings": warnings,
            "size": MANIFEST.stat().st_size, "jobs": (n_art, n_photo, n_av), "photoInfo": photo_info,
            "reused": len(plan["kinds"]) + len(fp["shots"]) + len(fp["avatars"]) - len(jobs)}


# ---------------------------------------------------------------------------------------------------- printout

def live_status():
    others = []
    if LIVE_DIR.is_dir():
        others = sorted(p.name for p in LIVE_DIR.iterdir()
                        if p.is_file() and p.suffix.lower() in EXTS and p.name.lower() != "workout.jpg")
    if LIVE.exists():
        try:
            with Image.open(LIVE) as im:
                fmt, (w, h) = im.format, ImageOps.exif_transpose(im).size
        except Exception as e:
            return f"{rel(LIVE)}: present but unreadable ({type(e).__name__}); save it again as a JPEG"
        if fmt != "JPEG":
            return f"{rel(LIVE)}: present, but it's really a {fmt} file; convert it with: sips -s format jpeg <photo> --out {rel(LIVE)}"
        return f"{rel(LIVE)}: ready ({w}x{h})"
    hint = ""
    if others:
        hint = f"; found {others[0]} there, convert it with: sips -s format jpeg \"{rel(LIVE_DIR / others[0])}\" --out {rel(LIVE)}"
    return f"{rel(LIVE)}: MISSING (take a workout photo and save it there{hint})"


def print_table(plan, inputs, show_shoot, failed=(), extra=()):
    """'failed' holds "photo S07" / "avatar ollie" for files that were found but could not be read. The LIVE line comes
    last, so it's in the few lines the demo runner shows."""
    width = max(len(s["for"]) for s in plan["shots"]) if plan["shots"] else 20
    print(f"Gullick Family shots (photos go in {rel(PHOTOS)}/)")
    n = 0
    for s in plan["shots"]:
        p = inputs["shots"].get(s["id"])
        if p and f"photo {s['id']}" not in failed:
            n += 1
            print(f"  {s['id']}  photo  {s['for']:<{width}}  {p.name}")
        else:
            why = f"  {p.name} is unreadable" if p else ""
            print(f"  {s['id']}  art    {s['for']:<{width}}  ({s['kind']}){why}")
            if show_shoot and s["shoot"]:
                print(f"               shoot: {s['shoot']}")
    print(f"{n} of {len(plan['shots'])} shots have real photos.")
    av = {k: v for k, v in inputs["avatars"].items() if f"avatar {k}" not in failed}
    if av:
        print(f"Avatars from photos: {', '.join(k for k in plan['members'] if k in av)} ({len(av)} of {len(plan['members'])})")
    else:
        print(f"Avatars: none from photos (optional: {rel(AVATARS)}/<member>.jpg, e.g. ollie.jpg)")
    for w in plan["warnings"] + inputs["notes"]:
        print(f"  note: {w}")
    for line in extra:
        print(line)
    print(f"LIVE photo: {live_status()}")


def main(argv=None):
    ap = argparse.ArgumentParser(description="Build demo/gullick/.build/photos.json from the photos in demo/gullick/photos/.")
    ap.add_argument("--report", action="store_true", help="only print the shot table and what to photograph; build nothing")
    ap.add_argument("--force", action="store_true", help="rebuild everything, ignoring the cache")
    args = ap.parse_args(argv)
    family = read_json(FAMILY)
    if not isinstance(family, dict):
        print(f"Can't read {rel(FAMILY)}", file=sys.stderr)
        return 1
    plan = make_plan(family)
    inputs = find_inputs(plan)
    if args.report:
        print_table(plan, inputs, show_shoot=True)
        cache = read_json(CACHE) or {}
        fp = fingerprint(plan, inputs, cache, False)
        state = "up to date" if is_up_to_date(fp, cache) else "needs a build: npm run demo:photos"
        print(f"Manifest {rel(MANIFEST)}: {state}")
        return 0
    res = build(plan, inputs, args.force)
    for sid, info in sorted(res.get("photoInfo", {}).items()):
        print(f"  {sid}: photo {info['size'][0]}x{info['size'][1]} at quality {info['q']}")
    extra = [f"  warning: {w}" for w in res.get("warnings", [])]
    extra += [f"  WARNING: {what} could not be used ({err}); it shows art instead. Re-export it as a JPEG and run again."
              for what, err in res["failed"].items()]
    print_table(plan, inputs, show_shoot=False, failed=res["failed"], extra=extra)
    if res["status"] == "up to date":
        print(f"Manifest {rel(MANIFEST)} is up to date ({res['seconds']:.2f} s).")
    else:
        a, p, v = res["jobs"]
        reused = f"; reused {res['reused']} from the last build" if res["reused"] else ""
        print(f"Built {rel(MANIFEST)}: {res['size'] / 1e6:.1f} MB in {res['seconds']:.1f} s "
              f"(made {a} art sets, {p} photos, {v} avatars{reused}).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
