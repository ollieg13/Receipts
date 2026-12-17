#!/usr/bin/env python3
"""Pictures and clips for the Gullick Family demo.

Turns what is dropped in demo/gullick/photos/ into demo/gullick/.build/photos.json, the file the seeder
(scripts/demo/seed.mjs) reads. Anything missing gets a stand-in, so the demo always has something to show: a scene
shot without its photo borrows a pool photo of the same kind, or else gets a calm emoji picture.

  python3 scripts/demo/photos.py              build (only redoes what changed) and print a short summary
  python3 scripts/demo/photos.py --report     the full table, with what to shoot for everything missing; builds nothing
  python3 scripts/demo/photos.py --slots      every photo and clip slot as JSON (the photo upload page reads this)
  python3 scripts/demo/photos.py --list       the checklist as Markdown, ticked where a file is already in place
  python3 scripts/demo/photos.py --write-list write demo/gullick/PHOTO-LIST.md (the shooting plan, nothing ticked)
  python3 scripts/demo/photos.py --force      rebuild everything, ignoring the cache
  --photos-dir DIR, --live-dir DIR, --build-dir DIR (or DEMO_PHOTOS_DIR, DEMO_LIVE_DIR, DEMO_PHOTOS_BUILD) read or
  write somewhere else, e.g. for a test. The seeder reads DEMO_PHOTOS_BUILD too.

Where files go (any case; photos jpg jpeg png heic heif webp, clips mov mp4; both are git-ignored there):
  photos/S07.jpg, or "S07-anything.jpg"   a scene shot ("shots" in family.json)
  photos/avatars/<member>.jpg              a profile photo, cropped square around the face (or pet), else the upper third
  photos/pool/<kind>-<n>.jpg               extra photos for the ~300 older posts, e.g. pool/walk-1.jpg ("photoPool")
  photos/video/V01.mov                     a penalty-proof clip ("videos"): first 8 s, centre square 480 px, H.264, no sound
  live/workout.jpg                         the photo posted live (not processed here; run.mjs copies it to the Desktop)
Nothing from the camera (EXIF, GPS, camera model) reaches the manifest: every picture and clip is re-encoded.

Manifest, version 1 (readers that predate pool/videos simply ignore them):
  shots:   {S01: {photo, thumb, source: "photo" | "pool" | "art", file, key}}     photo <= 200000 chars, thumb <= 24000
  art:     {kind: [6 x {photo, thumb}]}
  avatars: {member: "data:image/jpeg;base64,..."}                                   192 px, <= 30000 chars
  pool:    {kind: [{photo, thumb, file, variant, key}]}                             photo <= 90000 chars
  videos:  {V01: {video, poster, thumb, file, secs, bytes, start, fps, key}}        video <= 520000 chars, poster <= 40000
Next to it, film/<shot>.jpg: the two photos the stage's film shows across the whole screen (the fake post's, the last
penalty's proof), nearly as big as they were taken, upright and re-encoded. Only from a photo of their own.
Clips are made by a small Swift/AVFoundation helper this script compiles once (needs the Xcode command line tools);
the same helper finds faces (Vision) for the avatar crop. Without it, clips are skipped and avatars use the upper third.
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
    from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageFont, ImageOps
    HAVE_PIL = True
except ImportError:  # pragma: no cover
    HAVE_PIL = False

ROOT = Path(__file__).resolve().parents[2]
GULLICK = ROOT / "demo" / "gullick"
FAMILY = GULLICK / "family.json"
PHOTO_LIST = GULLICK / "PHOTO-LIST.md"
EMOJI_FONT = Path("/System/Library/Fonts/Apple Color Emoji.ttc")


def _dir(env, default):
    v = os.environ.get(env)
    return Path(v).resolve() if v else default


PHOTOS = _dir("DEMO_PHOTOS_DIR", GULLICK / "photos")
LIVE_DIR = _dir("DEMO_LIVE_DIR", GULLICK / "live")
BUILD = _dir("DEMO_PHOTOS_BUILD", GULLICK / ".build")


def set_dirs(photos=None, live=None, build=None):
    """--photos-dir and friends; also exported, so the worker processes and the seeder see the same folders."""
    global PHOTOS, LIVE_DIR, BUILD
    if photos:
        PHOTOS = Path(photos).resolve()
        os.environ["DEMO_PHOTOS_DIR"] = str(PHOTOS)
    if live:
        LIVE_DIR = Path(live).resolve()
        os.environ["DEMO_LIVE_DIR"] = str(LIVE_DIR)
    if build:
        BUILD = Path(build).resolve()
        os.environ["DEMO_PHOTOS_BUILD"] = str(BUILD)


def manifest_path():
    return BUILD / "photos.json"


def cache_path():
    return BUILD / "photos-cache.json"


EXTS = (".jpg", ".jpeg", ".png", ".heic", ".heif", ".webp")
HEIF_EXTS = (".heic", ".heif")
VIDEO_EXTS = (".mov", ".mp4")  # the extensions .gitignore covers; export anything else as .mov
LIVE_EXTS = (".jpg", ".jpeg", ".png", ".heic", ".heif")  # what run.mjs copies to the Desktop
JPEG_PREFIX = "data:image/jpeg;base64,"
MP4_PREFIX = "data:video/mp4;base64,"
AVATAR_RE = re.compile(r"^data:image/jpeg;base64,[A-Za-z0-9+/=]+$")
ENCODER = 4  # bump to re-encode every photo and clip

# S28.jpg is a page of a play with racist dialogue, readable at full size: never on a screen. Its slot shows the other book
# photo instead, a closer crop of it (Maddy's post shows S06 itself). Undo: STAND_INS = {}   (photos/S28.jpg stays where it is)
# S29 (sleep supplements, brand names readable) and S19 (a person) don't show their task: the sleep chart and the park do.
STAND_INS = {"S28": "S06", "S29": "S30", "S19": "S08"}

# The part of a photo that is shown: left, top, right, bottom as fractions of the upright picture. S04: the lower half, with the whole
# remote and without the bedding above it. The file in photos/ stays as it is.
CROPS = {"S04": (1 / 3, 0.5, 1, 1)}

PHOTO_MAX, THUMB_MAX, AVATAR_MAX, POOL_MAX = 200000, 24000, 30000, 90000
POSTER_MAX = 40000
VIDEO_URI_MAX = 520000   # the app's own clips keep poster + video <= 600000 (MEDIA_BUDGET); the rules allow 700000
VIDEO_SECS, VIDEO_PX, VIDEO_FPS = 8.0, 480, 30  # the app on the hosted/emulator build: MAX_VIDEO_SECS 8, VIDEO_PX 480
FILM_SIDE, FILM_QUALITY = 4096, 86  # the camera goes in on them: every pixel counts, and they never leave this Mac
PHOTO_SIDES = (1080, 960, 840, 720)  # longest side: try the big one first, smaller ones only if the photo won't fit
POOL_SIDES = (840, 720, 640)
THUMB_PX, ART_THUMB_PX, AVATAR_PX, ART_PX, ART_VARIANTS = 264, 220, 192, 720, 6
# Scene shots (and clip posters) get bigger thumbs: the app's story viewer and lightbox show the thumb at its own size
# (thumbOf), so a 264 px thumb is a small square on a black screen. The older posts' pool thumbs stay 264 px to keep
# the ~300 post documents light.
SHOT_THUMB_SIDES = (432, 384, 336)
POOL_MIN, POOL_CAP = 3, 4  # a kind with fewer pool photos gets extra crops of them; at most this many photos per kind
# (4 keeps the manifest under ~25 MB even if every slot is filled with detailed photos at the size caps)
EXTRA_KINDS = ("leaves", "garage", "breakfast", "dishes", "car", "couch")  # penalty proofs, and Matthew's fake run

PLACES = (
    ("people", "People: profile photos (text the family now, the answers take a while)"),
    ("kitchen", "Kitchen"),
    ("home", "Around the house: bedroom, living room, plants, laundry"),
    ("desk", "Desk, books and music"),
    ("gym", "Workout gear and sport (indoors is fine)"),
    ("car", "Car and garage"),
    ("outdoors", "Outdoors (after dark: use photos already on your phone)"),
)
PLACE_NAMES = dict(PLACES)
GROUP_ORDER = {"live": 0, "video": 1, "scene": 2, "avatar": 3, "pool": 4}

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
    "couch": (("📺", "🛏"), (32, 0.12, 0.42)),  # the truth about the fake run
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


def key_of(*parts):
    return sha1_bytes(json.dumps(parts, sort_keys=True).encode())[:20]


def read_json(path):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def write_atomic(path, text, encoding="utf-8"):
    """Write next to the target under a name of our own, then rename: readers (and other runs) never see half a file."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    try:
        with open(tmp, "w", encoding=encoding) as f:
            f.write(text)
        os.replace(tmp, path)
    finally:
        if tmp.exists():
            tmp.unlink()


# ---------------------------------------------------------------------------------------------------- the plan

def make_plan(family):
    """Every slot family.json asks for (scene shots, clips, pool kinds, avatars) and the kind of picture each needs."""
    tasks = family.get("tasks", [])
    task_kind = {t["id"]: t.get("kind") or t["id"] for t in tasks}
    used, proof_of_video = {}, {}  # shot id -> kind of the post (or penalty proof) that shows it; clip id -> penalty
    for h in family.get("penaltyHistory", []):
        proof = h.get("proof") or {}
        if proof.get("shot"):
            used.setdefault(proof["shot"], proof.get("kind") or "car")
        if proof.get("video"):
            proof_of_video[proof["video"]] = h
    for block in ("thisWeek", "lastWeekend"):
        for post in (family.get(block) or {}).get("posts", []):
            if post.get("shot"):
                kind = "couch" if post.get("fake") else task_kind.get(post.get("task"))
                used.setdefault(post["shot"], kind or "walk")
    pool_kinds = []
    for k in [t.get("kind") or t["id"] for t in tasks]:
        if k not in pool_kinds:
            pool_kinds.append(k)
    kinds = list(pool_kinds)
    for h in family.get("penaltyHistory", []):
        k = (h.get("proof") or {}).get("kind")
        if k and k not in kinds:
            kinds.append(k)
    for k in list(EXTRA_KINDS) + list(used.values()):
        if k not in kinds:
            kinds.append(k)
    warnings = []
    shots, per_kind = [], {}
    for s in family.get("shots", []):
        if s["id"] == "LIVE":
            continue
        kind = used.get(s["id"])
        if not kind:
            kind = kinds[0]
            warnings.append(f"{s['id']} isn't used by any post in family.json; its fallback picture is '{kind}'")
        variant = per_kind.get(kind, 0) % ART_VARIANTS  # shots of the same kind get different pictures
        per_kind[kind] = per_kind.get(kind, 0) + 1
        shots.append({"id": s["id"], "for": s.get("for", ""), "shoot": s.get("shoot", ""), "where": s.get("where", ""),
                      "priority": int(s.get("priority") or 2), "place": s.get("place") or "home", "min": bool(s.get("min")),
                      "kind": kind, "variant": variant})
    live = next((s for s in family.get("shots", []) if s["id"] == "LIVE"), None) or {"id": "LIVE", "for": "The photo you post live"}
    videos = []
    for v in family.get("videos", []) or []:
        if not re.match(r"^[A-Za-z0-9_-]{1,32}$", str(v.get("id", ""))):
            warnings.append(f"videos: skipped an entry without a usable id: {v.get('id')!r}")
            continue
        if v["id"] not in proof_of_video:
            warnings.append(f"{v['id']} isn't the proof of any penalty in family.json (penaltyHistory[].proof.video)")
        videos.append({"id": v["id"], "for": v.get("for", ""), "shoot": v.get("shoot", ""), "where": v.get("where", ""),
                       "priority": int(v.get("priority") or 3), "place": v.get("place") or "home", "min": bool(v.get("min")),
                       "start": float(v.get("start") or 0), "secs": min(VIDEO_SECS, float(v.get("secs") or VIDEO_SECS))})
    cfg = (family.get("photoPool") or {}).get("kinds") or {}
    names = {}
    for t in tasks:
        names.setdefault(t.get("kind") or t["id"], t["name"])
    members = family.get("members", [])
    pool = []
    for k in pool_kinds:
        c = cfg.get(k) or {}
        fans = sorted((m for m in members if any(task_kind.get(f) == k for f in m.get("favorites", []))),
                      key=lambda m: -float(m.get("level") or 0))
        pool.append({"kind": k, "task": names.get(k, k), "count": max(0, min(POOL_CAP, int(c.get("count", 2)))),
                     "place": c.get("place") or "home", "shoot": c.get("shoot") or f"Anything that shows '{names.get(k, k)}'.",
                     "fans": [m["name"] for m in fans[:4]]})
    last = (family.get("penaltyHistory") or [{}])[-1]
    opening = ["S27", "S06", "S08"]  # the three posts the film opens with (scripts/demo/ad-copy.json, title)
    film = [p.get("shot") for b in ("thisWeek", "lastWeekend") for p in (family.get(b) or {}).get("posts", []) if p.get("fake")][:1]
    film += [(last.get("proof") or {}).get("shot")]
    av = family.get("avatars") or {}
    on_stage = set(av.get("onStage") or [family.get("party", {}).get("owner", "")])
    minimum = set(av.get("minimum") or [])
    avatars = [{"key": m["key"], "name": m["name"], "idea": (av.get("ideas") or {}).get(m["key"], ""),
                "priority": 1 if m["key"] in on_stage else 2, "min": m["key"] in minimum} for m in members]
    return {"shots": shots, "kinds": kinds, "pool": pool, "videos": videos, "avatars": avatars, "live": live,
            "film": list(dict.fromkeys([x for x in film if x] + opening)), "members": [m["key"] for m in members], "warnings": warnings}


# ---------------------------------------------------------------------------------------------------- finding files

def listdir(d):
    try:
        return sorted((p for p in Path(d).iterdir() if p.is_file() and not p.name.startswith(".")), key=lambda x: x.name.lower())
    except OSError:
        return []


def match_id(name, ids):
    """'S07.jpg', 'S07-yoga mat.HEIC', 'S07_x.png' and 'S07 x.webp' all belong to S07."""
    low = name.lower()
    stem = os.path.splitext(low)[0]
    for i in ids:
        s = i.lower()
        if stem == s or low.startswith((s + "-", s + "_", s + " ")):
            return i
    return None


def best(files, ident):
    """The file named exactly after the slot wins over 'S07-anything'; ties go alphabetically."""
    return sorted(files, key=lambda x: (os.path.splitext(x.name)[0].lower() != ident.lower(), x.name.lower()))


POOL_RE = re.compile(r"^(?P<kind>[a-z]+?)(?:[-_ ]?(?P<n>\d{1,3}))?(?:[-_ ].*)?$")


def find_inputs(plan):
    """The files dropped in for each slot, plus notes about files that were skipped."""
    shot_ids = [s["id"] for s in plan["shots"]]
    video_ids = [v["id"] for v in plan["videos"]]
    by_shot, by_video, notes = {}, {}, []
    for p in listdir(PHOTOS):
        ext = p.suffix.lower()
        if p.name.lower() == "readme.md":
            continue
        if ext in VIDEO_EXTS:
            vid = match_id(p.name, video_ids)
            if vid:
                by_video.setdefault(vid, []).append(p)
            else:
                notes.append(f"ignored {rel(p)}: clips go in {rel(PHOTOS / 'video')}/ and are named after a clip id ({', '.join(video_ids) or 'none'})")
            continue
        if ext not in EXTS:
            notes.append(f"ignored {rel(p)}: only jpg, jpeg, png, heic, heif and webp photos (and mov or mp4 clips) are used")
            continue
        sid = match_id(p.name, shot_ids)
        if sid:
            by_shot.setdefault(sid, []).append(p)
            continue
        m = re.match(r"s0*(\d{1,2})(?=$|[-_ .])", os.path.splitext(p.name.lower())[0])
        if p.name.lower().startswith("live") or p.name.lower().startswith("workout"):
            notes.append(f"ignored {rel(p)}: the live photo goes in {rel(LIVE_DIR / 'workout.jpg')}")
        elif m and f"S{int(m.group(1)):02d}" in shot_ids:
            notes.append(f"ignored {rel(p)}: name it S{int(m.group(1)):02d}{p.suffix} (or S{int(m.group(1)):02d}-anything{p.suffix})")
        else:
            notes.append(f"ignored {rel(p)}: the name must start with a shot id, {shot_ids[0] if shot_ids else 'S01'} to {shot_ids[-1] if shot_ids else 'S34'}")
    for p in listdir(PHOTOS / "video"):
        vid = match_id(p.name, video_ids)
        if p.suffix.lower() not in VIDEO_EXTS:
            notes.append(f"ignored {rel(p)}: clips must be .mov or .mp4 (those are the ones git ignores)")
        elif not vid:
            notes.append(f"ignored {rel(p)}: name it after a clip id ({', '.join(video_ids) or 'none'}), e.g. V01.mov")
        else:
            by_video.setdefault(vid, []).append(p)
    shots, videos = {}, {}
    for sid, files in by_shot.items():
        files = best(files, sid)
        shots[sid] = files[0]
        if len(files) > 1:
            notes.append(f"{sid}: using {files[0].name}; ignoring {', '.join(f.name for f in files[1:])}")
    for vid, files in by_video.items():
        files = best(files, vid)
        videos[vid] = files[0]
        if len(files) > 1:
            notes.append(f"{vid}: using {files[0].name}; ignoring {', '.join(f.name for f in files[1:])}")
    avatars = {}
    keys = {k.lower(): k for k in plan["members"]}
    for p in listdir(PHOTOS / "avatars"):
        if p.name.lower() == "readme.md":
            continue
        key = keys.get(os.path.splitext(p.name)[0].lower())
        if p.suffix.lower() not in EXTS:
            notes.append(f"ignored {rel(p)}: only jpg, jpeg, png, heic, heif and webp are used")
        elif not key:
            notes.append(f"ignored {rel(p)}: name it after a member, e.g. avatars/ollie.jpg ({', '.join(plan['members'])})")
        elif key in avatars:
            notes.append(f"avatar {key}: using {avatars[key].name}; ignoring {p.name}")
        else:
            avatars[key] = p
    pool_kinds = {k["kind"] for k in plan["pool"]}
    found = {}
    for p in listdir(PHOTOS / "pool"):
        if p.name.lower() == "readme.md":
            continue
        m = POOL_RE.match(os.path.splitext(p.name.lower())[0])
        if p.suffix.lower() not in EXTS:
            notes.append(f"ignored {rel(p)}: only jpg, jpeg, png, heic, heif and webp are used")
        elif not m or m.group("kind") not in pool_kinds:
            notes.append(f"ignored {rel(p)}: name it <kind>-<n>, e.g. pool/walk-1.jpg (kinds: {', '.join(sorted(pool_kinds))})")
        else:
            n = int(m.group("n")) if m.group("n") else 0
            found.setdefault(m.group("kind"), []).append((n, p))
    pool = {}
    for k in [x["kind"] for x in plan["pool"]]:
        files = [p for _, p in sorted(found.get(k, []), key=lambda x: (x[0], x[1].name.lower()))]
        if len(files) > POOL_CAP:
            notes.append(f"pool {k}: using the first {POOL_CAP} photos; ignoring {', '.join(f.name for f in files[POOL_CAP:])}")
            files = files[:POOL_CAP]
        if files:
            pool[k] = files
    live = None
    for p in listdir(LIVE_DIR):
        stem, ext = os.path.splitext(p.name.lower())
        if stem == "workout" and ext in LIVE_EXTS and (live is None or ext in (".jpg", ".jpeg")):
            live = p
    return {"shots": shots, "avatars": avatars, "pool": pool, "poolFound": found, "videos": videos, "live": live, "notes": notes}


# ---------------------------------------------------------------------------------------------------- slots

def pool_where(k):
    fans = f" (mostly {', '.join(k['fans'])})" if k["fans"] else ""
    return f"Older posts of '{k['task']}' in the feed and profile grids{fans}. Without any, those posts show emoji pictures."


# Targets are always these logical places (the upload page maps them onto its folders), even when --photos-dir points
# somewhere else; "file" is where a file actually is.
TARGET_PHOTOS, TARGET_LIVE = "demo/gullick/photos", "demo/gullick/live"


def make_slots(plan, inputs):
    """Every photo or clip the demo can use, in the order worth shooting them: priority, then kind of slot."""
    out = []

    def add(**s):
        out.append(s)

    live = plan["live"]
    lf = inputs["live"]
    add(id="LIVE", group="live", title=live.get("for", "The photo you post live"), shoot=live.get("shoot", ""),
        where=live.get("where", ""), priority=int(live.get("priority") or 1), accept=["image"],
        target=f"{TARGET_LIVE}/workout", have=lf is not None, file=rel(lf) if lf else None,
        place=live.get("place") or "gym", min=True)
    for v in plan["videos"]:
        f = inputs["videos"].get(v["id"])
        add(id=v["id"], group="video", title=v["for"], shoot=v["shoot"], where=v["where"], priority=v["priority"], accept=["video"],
            target=f"{TARGET_PHOTOS}/video/{v['id']}", have=f is not None, file=rel(f) if f else None, place=v["place"], min=v["min"])
    for s in plan["shots"]:
        f = inputs["shots"].get(s["id"])
        add(id=s["id"], group="scene", title=s["for"], shoot=s["shoot"], where=s["where"], priority=s["priority"], accept=["image"],
            target=f"{TARGET_PHOTOS}/{s['id']}", have=f is not None, file=rel(f) if f else None, place=s["place"], min=s["min"])
    for a in plan["avatars"]:
        f = inputs["avatars"].get(a["key"])
        idea = f" Or something that stands for {a['name']}: {a['idea']}." if a["idea"] else ""
        add(id="avatar-" + a["key"], group="avatar", title=f"{a['name']}'s profile photo",
            shoot=f"{a['name']}'s face, with their OK (a selfie is fine: the crop finds the face).{idea} Or their initial drawn big on paper.",
            where=f"Next to every post and comment by {a['name']}, the story rings on Home, standings and profiles.",
            priority=a["priority"], accept=["image"], target=f"{TARGET_PHOTOS}/avatars/{a['key']}", have=f is not None,
            file=rel(f) if f else None, place="people", min=a["min"])
    for k in plan["pool"]:
        have = {n: p for n, p in inputs["poolFound"].get(k["kind"], [])}
        for n in range(1, k["count"] + 1):
            f = have.get(n)
            add(id=f"pool-{k['kind']}-{n}", group="pool", title=f"{k['task']}: extra photo {n}", shoot=k["shoot"], where=pool_where(k),
                priority=3, accept=["image"], target=f"{TARGET_PHOTOS}/pool/{k['kind']}-{n}", have=f is not None,
                file=rel(f) if f else None, place=k["place"], min=False)
    order = {s["id"]: i for i, s in enumerate(out)}
    out.sort(key=lambda s: (s["priority"], GROUP_ORDER[s["group"]], order[s["id"]]))
    return out


SLOT_KEYS = ("id", "group", "title", "shoot", "where", "priority", "accept", "target", "have", "file")


def slots_json(plan, inputs):
    slots = make_slots(plan, inputs)
    return {"slots": [{k: s[k] for k in SLOT_KEYS} for s in slots],
            "places": {s["id"]: s["place"] for s in slots},
            "placeNames": PLACE_NAMES,
            "minimum": [s["id"] for s in slots if s["min"]],
            "photosDir": rel(PHOTOS), "liveDir": rel(LIVE_DIR), "manifest": rel(manifest_path()),
            "accept": {"image": list(EXTS), "video": list(VIDEO_EXTS)}}


def checklist_md(plan, inputs, ticks):
    slots = make_slots(plan, inputs)
    have = sum(1 for s in slots if s["have"])
    box = (lambda s: "[x]" if s["have"] else "[ ]") if ticks else (lambda s: "[ ]")
    ext = lambda s: ".mov" if s["group"] == "video" else ".jpg"
    L = []
    L.append("# Photo list: the Gullick Family demo")
    L.append("")
    if ticks:
        L.append(f"{have} of {len(slots)} in place. Generated by `python3 scripts/demo/photos.py --list` from `demo/gullick/family.json`.")
    else:
        L.append("The shooting plan for the live demo, made from `demo/gullick/family.json` by `python3 scripts/demo/photos.py --write-list`. "
                 "To see what you already have, ticked: `python3 scripts/demo/photos.py --list`.")
    L.append("")
    L.append("Every slot is optional. Anything missing gets a stand-in: a scene shot borrows a pool photo of the same kind, else a calm "
             "emoji picture; a member without a profile photo keeps the avatar the app draws. Nothing breaks if you only do the minimum.")
    L.append("")
    L.append("## How to add them")
    L.append("")
    L.append(f"1. Save each file under the name shown, in the folder shown. Any of jpg, jpeg, png, heic, heif or webp for photos; mov, mp4 "
             f"for clips. Upper or lower case is fine, and `S07-yoga mat.HEIC` counts as `S07`.")
    L.append("2. Run `npm run demo:photos` (it only redoes what changed and prints what is still missing). If the demo is already "
             "running, then run `npm run demo:reset`.")
    L.append("3. If the demo's photo upload page is running, you can drop files there instead: it saves them under these same names.")
    L.append("")
    L.append("Sizes are handled for you: photos are re-encoded (longest side 1080 px), profile photos are cropped square around the "
             "face, clips are cut to their first 8 seconds, cropped to the centre square and saved without sound. Shoot photos upright "
             "with the subject in the middle: the feed shows the centre square.")
    L.append("")
    L.append("**Privacy.** These files stay on this Mac: `demo/gullick/photos/` and `demo/gullick/live/` are ignored by git, and the "
             "manifest strips location, date and camera data. Only use a real person's face as their profile photo, or in a shot, if "
             "they agreed. Otherwise use a pet, an object that stands for them, or their initial drawn on paper. Crop names and faces "
             "out of screenshots (call screens, sleep and run apps).")
    L.append("")
    L.append("**It's evening.** Outdoor shots (walks, the car, the yard) can come from your camera roll: AirDrop them over. A clean car "
             "or a walk photo from last month is fine.")
    L.append("")
    L.append("## Minimum set (about 15 minutes)")
    L.append("")
    L.append("What the audience sees without anyone scrolling: the live photo, Nick's pinned proof, the first posts in the feed, "
             "Ollie's own posts, and the three phones' profile photos.")
    L.append("")
    for s in [s for s in slots if s["min"]]:
        L.append(f"- {box(s)} **{s['id']}** {s['title']}: {s['shoot']} Save as `{s['target']}{ext(s)}`")
    L.append("")
    L.append("## Ideal set, grouped by where you shoot")
    L.append("")
    L.append("Priority 1 = on screen during the 5-minute demo; 2 = seen if someone scrolls; 3 = history and profile grids.")
    pr = {1: "P1", 2: "P2", 3: "P3"}
    for place, title in PLACES:
        group = [s for s in slots if s["place"] == place and s["group"] != "pool"]
        if not group:
            continue
        L.append("")
        L.append(f"### {title}")
        L.append("")
        for s in group:
            L.append(f"- {box(s)} {pr.get(s['priority'], 'P3')} **{s['id']}** {s['title']}. *Shoot:* {s['shoot']} *Shows:* {s['where']} "
                     f"Save as `{s['target']}{ext(s)}`")
    L.append("")
    L.append("## Extra photos for older posts (all priority 3)")
    L.append("")
    L.append("The seeder makes up about 300 older posts. Each takes a photo of its kind from `demo/gullick/photos/pool/` (in turn, so "
             "neighbouring posts differ; with fewer than 3 photos it adds crops of them). Name them `<kind>-<n>.jpg`; more than the "
             f"count shown is fine, up to {POOL_CAP} per kind. A kind without any keeps its emoji pictures, which also looks deliberate. "
             "Ordered by how often the kind appears.")
    usage = {k["kind"]: i for i, k in enumerate(plan["pool"])}
    for place, title in PLACES:
        kinds = [k for k in plan["pool"] if k["place"] == place]
        if not kinds:
            continue
        L.append("")
        L.append(f"### {title}")
        L.append("")
        for k in sorted(kinds, key=lambda k: usage[k["kind"]]):
            ss = [s for s in slots if s["group"] == "pool" and s["id"].startswith(f"pool-{k['kind']}-")]
            boxes = " ".join(f"{box(s)} `{s['target'].split('/')[-1]}`" for s in ss)
            fans = f" Mostly {', '.join(k['fans'])}." if k["fans"] else ""
            L.append(f"- **{k['task']}** ({k['kind']}): {k['shoot']}{fans} {boxes}")
    L.append("")
    L.append(f"Pool photos go in `{TARGET_PHOTOS}/pool/`, profile photos in `{TARGET_PHOTOS}/avatars/`, clips in "
             f"`{TARGET_PHOTOS}/video/`, scene shots straight in `{TARGET_PHOTOS}/`, and the live photo is `{TARGET_LIVE}/workout.jpg`.")
    L.append("")
    return "\n".join(L)


# ---------------------------------------------------------------------------------------------------- encoding

def qualities(start, step, low):
    qs = list(range(start, low, -step))
    return qs + [low] if qs[-1] != low else qs


def jpeg_bytes(img, q):
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=q, optimize=True)  # no exif/icc/xmp passed, so none is written
    return buf.getvalue()


def jpeg_uri(img, q):
    return JPEG_PREFIX + base64.b64encode(jpeg_bytes(img, q)).decode("ascii")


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


def fit_photo(img, sides=PHOTO_SIDES, limit=PHOTO_MAX):
    """Longest side sides[0] (never upscaled) from quality 82 down in steps of 6; then the smaller sides; the last down to 30."""
    qs = qualities(82, 6, 30)
    tries = [(side, q) for side in sides for q in qs if q >= 58] + [(sides[-1], q) for q in qs if q < 58]
    sized, seen = {}, set()
    for side, q in tries:
        if side not in sized:
            sized[side] = shrink(img, side)
        im = sized[side]
        if (im.size, q) in seen:
            continue
        seen.add((im.size, q))
        uri = jpeg_uri(im, q)
        if len(uri) <= limit:
            return uri, q, im.size
    raise RuntimeError(f"could not get it under {limit} characters")


def make_thumb(img, px=THUMB_PX, big=()):
    """The square the feed list and profile grids show (and, today, the story viewer and lightbox): the first of `big`
    that fits THUMB_MAX at a decent quality, else sharp at 264 px, else 220."""
    tries = [(side, qualities(76, 6, 52)) for side in big] + [(px, qualities(74, 6, 40)), (ART_THUMB_PX, qualities(62, 8, 30))]
    for size, qs in tries:
        uri, _ = encode_fit(center_square(img, size), THUMB_MAX, qs)
        if uri:
            return uri
    raise RuntimeError("thumb would not fit")


# ---------------------------------------------------------------------------------------------------- reading photos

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
    """The picture the right way up, in sRGB, without any metadata. 'box' lets JPEG decoding skip pixels we don't need."""
    path = Path(path)
    part = CROPS.get(path.stem)
    with tempfile.TemporaryDirectory(prefix="receipts-photo-") as tmp:
        src = heic_to_jpeg(path, tmp) if path.suffix.lower() in HEIF_EXTS else path
        img = Image.open(src)
        if img.format == "JPEG":
            img.draft("RGB", (box * 2, box * 2) if part else (box, box))
        img.load()
        icc = img.info.get("icc_profile")
        img = ImageOps.exif_transpose(img)  # applies the EXIF orientation; the tag itself is never written out
        img = flatten(img)
    if part:
        img = img.crop(tuple(round(f * n) for f, n in zip(part, img.size * 2)))
    img = to_srgb(shrink(img, box), icc)
    img.info = {}
    return img


def job_photo(path, variant=0):
    img = pool_variant(open_upright(path, PHOTO_SIDES[0] * 2 if variant else PHOTO_SIDES[0]), variant)
    photo, q, size = fit_photo(img)
    return {"photo": photo, "thumb": make_thumb(img, big=SHOT_THUMB_SIDES), "q": q, "size": list(size)}


POOL_ANCHORS = ((0.5, 0.5), (0.2, 0.3), (0.8, 0.7), (0.3, 0.8), (0.7, 0.2))


def pool_variant(img, variant):
    """variant 0 is the photo; others are a closer crop around another point and a touch lighter or darker, so a kind with
    one or two photos doesn't show the very same picture on neighbouring posts."""
    if not variant:
        return img
    ax, ay = POOL_ANCHORS[variant % len(POOL_ANCHORS)]
    zoom = 0.78 if variant % 2 else 0.84
    cw, ch = round(img.width * zoom), round(img.height * zoom)
    left, top = round((img.width - cw) * ax), round((img.height - ch) * ay)
    out = img.crop((left, top, left + cw, top + ch))
    return ImageEnhance.Brightness(out).enhance(1.05 if variant % 2 else 0.95)


def job_pool(path, variant):
    img = pool_variant(open_upright(path, POOL_SIDES[0] * 2 if variant else POOL_SIDES[0]), variant)
    photo, q, size = fit_photo(img, POOL_SIDES, POOL_MAX)
    return {"photo": photo, "thumb": make_thumb(img), "q": q, "size": list(size)}


def find_subject(img, tool):
    """Where the face (or else the pet) is, in pixels, from the Swift helper; None if it can't tell."""
    if not tool:
        return None
    with tempfile.TemporaryDirectory(prefix="receipts-face-") as tmp:
        probe = shrink(img, 1200)
        f = Path(tmp) / "probe.jpg"
        probe.save(f, "JPEG", quality=88)
        try:
            r = subprocess.run([tool, "faces", str(f)], capture_output=True, text=True, timeout=60)
            res = json.loads(r.stdout) if r.returncode == 0 else {}
        except (OSError, ValueError, subprocess.TimeoutExpired):
            return None
    for what in ("faces", "animals"):
        boxes = [b for b in res.get(what) or [] if b.get("w", 0) > 0.03 and b.get("h", 0) > 0.03]
        if boxes:
            b = max(boxes, key=lambda b: b["w"] * b["h"])
            return what, (b["x"] * img.width, b["y"] * img.height, b["w"] * img.width, b["h"] * img.height)
    return None


def avatar_crop(img, subject):
    """A square around the face (with hair and a bit of shoulder), around the pet, or else the upper third of a portrait."""
    w, h = img.size
    short = min(w, h)
    if subject:
        what, (x, y, bw, bh) = subject
        side = max(bw, bh) * (2.3 if what == "faces" else 1.25)
        side = max(short * 0.3, min(short, side))
        cx, cy = x + bw / 2, y + bh / 2 - (0.06 * bh if what == "faces" else 0)
        how = "face" if what == "faces" else "pet"
    else:
        side = short
        cx, cy = w / 2, (h / 3 if h > w * 1.05 else h / 2)
        how = "upper third" if h > w * 1.05 else "centre"
    left = min(max(0, cx - side / 2), w - side)
    top = min(max(0, cy - side / 2), h - side)
    return img.crop((round(left), round(top), round(left + side), round(top + side))), how


def job_avatar(path, tool):
    img = open_upright(path, 1600)
    sq, how = avatar_crop(img, find_subject(img, tool))
    sq = sq.resize((AVATAR_PX, AVATAR_PX), Image.LANCZOS, reducing_gap=3.0)
    uri, q = encode_fit(sq, AVATAR_MAX, qualities(84, 6, 30))
    if not uri or not AVATAR_RE.match(uri):
        raise RuntimeError("avatar would not fit in 30000 characters")
    return {"avatar": uri, "q": q, "crop": how}


# ---------------------------------------------------------------------------------------------------- clips

def run_tool(tool, *args, timeout=300):
    r = subprocess.run([tool, *map(str, args)], capture_output=True, text=True, timeout=timeout)
    if r.returncode != 0:
        raise RuntimeError((r.stderr or r.stdout or "the media helper failed").strip().splitlines()[-1][:200])
    return json.loads(r.stdout)


def job_video(path, tool, start, secs):
    """First `secs` seconds from `start`: centre square, 480 px, 30 fps, H.264 without sound, re-encoded at lower bitrates
    until the data URI fits; then a poster from the clip itself (the app shows it until the clip plays)."""
    if not tool:
        raise RuntimeError("clips need the Swift media helper (Xcode command line tools: xcode-select --install)")
    with tempfile.TemporaryDirectory(prefix="receipts-clip-") as tmp:
        info = run_tool(tool, "info", path, timeout=60)
        dur = float(info.get("duration") or 0)
        if dur < 0.5:
            raise RuntimeError("the clip is shorter than half a second")
        start = max(0.0, min(start, dur - 0.5))
        secs = max(0.5, min(secs, dur - start))
        limit_bytes = (VIDEO_URI_MAX - len(MP4_PREFIX)) * 3 // 4
        fps = VIDEO_FPS
        bitrate = max(120000, min(1500000, int(limit_bytes * 8 / secs * 0.85)))
        out = Path(tmp) / "clip.mp4"
        res = None
        for attempt in range(6):
            res = run_tool(tool, "transcode", path, out, "--start", f"{start:.3f}", "--secs", f"{secs:.3f}", "--side", VIDEO_PX,
                           "--bitrate", bitrate, "--fps", fps)
            size = out.stat().st_size
            if size <= limit_bytes:
                break
            bitrate = max(60000, int(bitrate * limit_bytes / size * 0.88))
            if attempt >= 2:
                fps = 24
        else:
            raise RuntimeError(f"couldn't get the clip under {VIDEO_URI_MAX} characters; try a shorter or calmer clip")
        data = out.read_bytes()
        png = Path(tmp) / "poster.png"
        run_tool(tool, "poster", out, png, "--at", "0.2", "--max", VIDEO_PX, timeout=60)
        poster_img = flatten(Image.open(png))
        poster_img.load()
        poster, _ = encode_fit(poster_img, POSTER_MAX, qualities(82, 6, 30))
        if not poster:
            raise RuntimeError("the poster frame would not fit")
        return {"video": MP4_PREFIX + base64.b64encode(data).decode("ascii"), "poster": poster, "thumb": make_thumb(poster_img, big=SHOT_THUMB_SIDES),
                "secs": round(float(res.get("secs") or secs), 2), "bytes": len(data), "start": round(start, 2), "fps": fps,
                "bitrate": bitrate, "sourceSecs": round(dur, 2), "sourceSize": [info.get("width"), info.get("height")]}


MEDIA_SWIFT = r'''
// rcpt-media: the macOS helper scripts/demo/photos.py compiles and calls (generated; edit it in photos.py).
//   info <video>                                    duration, size, frame rate (JSON)
//   transcode <in> <out.mp4> [--start s] [--secs s] [--side px] [--bitrate bps] [--fps n]
//                                                   upright centre square, H.264 without sound, trimmed, moov first (JSON)
//   poster <video> <out.png> [--at s] [--max px]    one upright frame (JSON)
//   faces <image>                                   face boxes, else animal boxes, normalised, origin top-left (JSON)
//   testclip <out.mov> [--secs s] [--w px] [--h px] [--rotate 0|1] [--fps n] [--noise 0..1]   a synthetic clip, for tests
import Foundation
import AVFoundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers
import Vision

func fail(_ msg: String) -> Never { FileHandle.standardError.write((msg + "\n").data(using: .utf8)!); exit(1) }
func printJSON(_ obj: [String: Any]) {
  guard let d = try? JSONSerialization.data(withJSONObject: obj, options: [.sortedKeys]), let s = String(data: d, encoding: .utf8) else { fail("json") }
  print(s)
}
var argv = Array(CommandLine.arguments.dropFirst())
guard !argv.isEmpty else { fail("usage: rcpt-media info|transcode|poster|faces|testclip ...") }
let cmd = argv.removeFirst()
func opt(_ name: String, _ dflt: Double) -> Double {
  if let i = argv.firstIndex(of: name), i + 1 < argv.count, let v = Double(argv[i + 1]) { return v }
  return dflt
}
func pos(_ i: Int) -> String {
  var plain: [String] = []
  var skip = false
  for a in argv { if skip { skip = false; continue }; if a.hasPrefix("--") { skip = true; continue }; plain.append(a) }
  guard i < plain.count else { fail("missing argument \(i + 1) for \(cmd)") }
  return plain[i]
}
func videoTrack(_ asset: AVAsset) -> AVAssetTrack {
  guard let t = asset.tracks(withMediaType: .video).first else { fail("no video track in this file") }
  return t
}
func orientedRect(_ t: AVAssetTrack) -> CGRect { CGRect(origin: .zero, size: t.naturalSize).applying(t.preferredTransform) }

switch cmd {
case "info":
  let asset = AVURLAsset(url: URL(fileURLWithPath: pos(0)), options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
  let t = videoTrack(asset)
  let r = orientedRect(t)
  printJSON(["duration": CMTimeGetSeconds(asset.duration), "width": abs(r.width), "height": abs(r.height), "fps": Double(t.nominalFrameRate),
             "audio": !asset.tracks(withMediaType: .audio).isEmpty, "bitrate": Double(t.estimatedDataRate)])

case "transcode":
  let inURL = URL(fileURLWithPath: pos(0)), outURL = URL(fileURLWithPath: pos(1))
  let side = CGFloat(opt("--side", 480)), fps = Int32(opt("--fps", 30)), bitrate = Int(opt("--bitrate", 350000))
  let asset = AVURLAsset(url: inURL, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
  let track = videoTrack(asset)
  let dur = CMTimeGetSeconds(asset.duration)
  guard dur.isFinite && dur > 0.2 else { fail("the clip is too short or unreadable") }
  let start = max(0, min(opt("--start", 0), dur - 0.5))
  let secs = max(0.3, min(opt("--secs", 8), dur - start))
  let r = orientedRect(track)
  let ow = abs(r.width), oh = abs(r.height), short = min(ow, oh)
  guard short >= 16 else { fail("the video frame is too small") }
  let s = side / short
  var xf = track.preferredTransform.concatenating(CGAffineTransform(translationX: -r.origin.x, y: -r.origin.y))
  xf = xf.concatenating(CGAffineTransform(scaleX: s, y: s))
  xf = xf.concatenating(CGAffineTransform(translationX: -(ow * s - side) / 2, y: -(oh * s - side) / 2))
  let comp = AVMutableVideoComposition()
  comp.renderSize = CGSize(width: side, height: side)
  comp.frameDuration = CMTime(value: 1, timescale: fps)
  let ins = AVMutableVideoCompositionInstruction()
  ins.timeRange = CMTimeRange(start: .zero, duration: asset.duration)
  let li = AVMutableVideoCompositionLayerInstruction(assetTrack: track)
  li.setTransform(xf, at: .zero)
  ins.layerInstructions = [li]
  comp.instructions = [ins]
  let reader: AVAssetReader
  do { reader = try AVAssetReader(asset: asset) } catch { fail("can't read the clip: \(error.localizedDescription)") }
  let range = CMTimeRange(start: CMTime(seconds: start, preferredTimescale: 600), duration: CMTime(seconds: secs, preferredTimescale: 600))
  reader.timeRange = range
  let output = AVAssetReaderVideoCompositionOutput(videoTracks: [track], videoSettings: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange])
  output.videoComposition = comp
  output.alwaysCopiesSampleData = false
  guard reader.canAdd(output) else { fail("can't decode this clip") }
  reader.add(output)
  try? FileManager.default.removeItem(at: outURL)
  let writer: AVAssetWriter
  do { writer = try AVAssetWriter(outputURL: outURL, fileType: .mp4) } catch { fail("can't write \(outURL.path): \(error.localizedDescription)") }
  writer.shouldOptimizeForNetworkUse = true
  let settings: [String: Any] = [
    AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: Int(side), AVVideoHeightKey: Int(side),
    AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: bitrate, AVVideoProfileLevelKey: AVVideoProfileLevelH264MainAutoLevel,
                                      AVVideoMaxKeyFrameIntervalKey: Int(fps) * 2, AVVideoExpectedSourceFrameRateKey: Int(fps), AVVideoAllowFrameReorderingKey: false],
  ]
  let input = AVAssetWriterInput(mediaType: .video, outputSettings: settings)
  input.expectsMediaDataInRealTime = false
  guard writer.canAdd(input) else { fail("can't encode H.264 here") }
  writer.add(input)
  guard reader.startReading() else { fail("can't start reading: \(reader.error?.localizedDescription ?? "?")") }
  guard writer.startWriting() else { fail("can't start writing: \(writer.error?.localizedDescription ?? "?")") }
  writer.startSession(atSourceTime: range.start)
  var frames = 0
  var last = range.start
  while let sb = output.copyNextSampleBuffer() {
    while !input.isReadyForMoreMediaData { usleep(2000) }
    if !input.append(sb) { fail("encoding failed: \(writer.error?.localizedDescription ?? "?")") }
    frames += 1
    last = CMSampleBufferGetPresentationTimeStamp(sb)
  }
  if reader.status == .failed { fail("decoding failed: \(reader.error?.localizedDescription ?? "?")") }
  guard frames > 0 else { fail("no frames could be decoded") }
  input.markAsFinished()
  writer.endSession(atSourceTime: CMTimeAdd(last, comp.frameDuration))
  let sem = DispatchSemaphore(value: 0)
  writer.finishWriting { sem.signal() }
  sem.wait()
  guard writer.status == .completed else { fail("writing failed: \(writer.error?.localizedDescription ?? "?")") }
  let bytes = (try? FileManager.default.attributesOfItem(atPath: outURL.path)[.size] as? Int) ?? 0
  printJSON(["frames": frames, "secs": CMTimeGetSeconds(CMTimeSubtract(CMTimeAdd(last, comp.frameDuration), range.start)), "start": start,
             "bytes": bytes, "side": Int(side), "sourceWidth": ow, "sourceHeight": oh, "sourceSecs": dur])

case "poster":
  let asset = AVURLAsset(url: URL(fileURLWithPath: pos(0)))
  let gen = AVAssetImageGenerator(asset: asset)
  gen.appliesPreferredTrackTransform = true
  gen.requestedTimeToleranceBefore = .zero
  gen.requestedTimeToleranceAfter = CMTime(value: 1, timescale: 10)
  let mx = opt("--max", 1080)
  gen.maximumSize = CGSize(width: mx, height: mx)
  let sem = DispatchSemaphore(value: 0)
  var image: CGImage? = nil
  var why = ""
  gen.generateCGImageAsynchronously(for: CMTime(seconds: opt("--at", 0.2), preferredTimescale: 600)) { cg, _, err in
    image = cg; why = err?.localizedDescription ?? ""; sem.signal()
  }
  sem.wait()
  guard let img = image else { fail("no frame: \(why)") }
  let outURL = URL(fileURLWithPath: pos(1))
  guard let dest = CGImageDestinationCreateWithURL(outURL as CFURL, UTType.png.identifier as CFString, 1, nil) else { fail("can't write \(outURL.path)") }
  CGImageDestinationAddImage(dest, img, nil)
  guard CGImageDestinationFinalize(dest) else { fail("can't write \(outURL.path)") }
  printJSON(["width": img.width, "height": img.height])

case "faces":
  let url = URL(fileURLWithPath: pos(0))
  func boxes(_ req: VNImageBasedRequest) -> [[String: Double]] {
    let h = VNImageRequestHandler(url: url, options: [:])
    do { try h.perform([req]) } catch { return [] }
    return (req.results as? [VNDetectedObjectObservation] ?? []).map { o in
      let b = o.boundingBox  // normalised, origin bottom-left
      return ["x": Double(b.minX), "y": Double(1 - b.maxY), "w": Double(b.width), "h": Double(b.height), "c": Double(o.confidence)]
    }
  }
  let faces = boxes(VNDetectFaceRectanglesRequest())
  let animals = faces.isEmpty ? boxes(VNRecognizeAnimalsRequest()) : []
  printJSON(["faces": faces, "animals": animals])

case "testclip":
  let outURL = URL(fileURLWithPath: pos(0))
  let w = Int(opt("--w", 720)), h = Int(opt("--h", 1280)), fps = Int32(opt("--fps", 30)), secs = opt("--secs", 10), noise = opt("--noise", 0)
  let rotate = opt("--rotate", 0) != 0
  try? FileManager.default.removeItem(at: outURL)
  let writer: AVAssetWriter
  do { writer = try AVAssetWriter(outputURL: outURL, fileType: outURL.pathExtension.lowercased() == "mp4" ? .mp4 : .mov) } catch { fail("\(error)") }
  let input = AVAssetWriterInput(mediaType: .video, outputSettings: [AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: w, AVVideoHeightKey: h,
    AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: 4_000_000]])
  input.expectsMediaDataInRealTime = false
  if rotate { input.transform = CGAffineTransform(a: 0, b: 1, c: -1, d: 0, tx: CGFloat(h), ty: 0) }  // like an upright iPhone clip
  let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
    kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA, kCVPixelBufferWidthKey as String: w, kCVPixelBufferHeightKey as String: h])
  writer.add(input)
  guard writer.startWriting() else { fail("can't write: \(writer.error?.localizedDescription ?? "?")") }
  writer.startSession(atSourceTime: .zero)
  let n = Int(secs * Double(fps))
  var seed: UInt32 = 12345
  for f in 0..<n {
    while !input.isReadyForMoreMediaData { usleep(1000) }
    var pbOut: CVPixelBuffer? = nil
    CVPixelBufferPoolCreatePixelBuffer(nil, adaptor.pixelBufferPool!, &pbOut)
    guard let pb = pbOut else { fail("no pixel buffer") }
    CVPixelBufferLockBaseAddress(pb, [])
    let base = CVPixelBufferGetBaseAddress(pb)!.assumingMemoryBound(to: UInt8.self)
    let rowBytes = CVPixelBufferGetBytesPerRow(pb)
    let t = Double(f) / Double(n)
    let band = Int(Double(h) * t), bar = Int(Double(w) * t)
    let cx = Double(w) * (0.5 + 0.3 * sin(t * 6.283 * 2)), cy = Double(h) * (0.5 + 0.3 * cos(t * 6.283 * 2)), rr = Double(min(w, h)) * 0.12
    for y in 0..<h {
      let row = base + y * rowBytes
      for x in 0..<w {
        var r = Int(40 + (x * 120) / w), g = Int(70 + (y * 110) / h), b = Int(120 + Int(100 * t))
        if x < w / 2 && y < h / 2 { r = 220; g = 40; b = 40 }                      // red: top-left of the stored frame
        if abs(y - band) < h / 40 { r = 250; g = 250; b = 250 }                     // a white band moving down
        if y > h - h / 20 && x < bar { r = 60; g = 220; b = 100 }                   // progress along the bottom
        let dx = Double(x) - cx, dy = Double(y) - cy
        if dx * dx + dy * dy < rr * rr { r = 250; g = 210; b = 60 }                  // a yellow ball going round
        if noise > 0 { seed = seed &* 1664525 &+ 1013904223; let z = Int(Double(seed >> 24) * noise) - Int(128 * noise); r += z; g += z; b += z }
        let p = row + x * 4
        p[0] = UInt8(max(0, min(255, b))); p[1] = UInt8(max(0, min(255, g))); p[2] = UInt8(max(0, min(255, r))); p[3] = 255
      }
    }
    CVPixelBufferUnlockBaseAddress(pb, [])
    if !adaptor.append(pb, withPresentationTime: CMTime(value: CMTimeValue(f), timescale: fps)) { fail("append: \(writer.error?.localizedDescription ?? "?")") }
  }
  input.markAsFinished()
  let sem = DispatchSemaphore(value: 0)
  writer.finishWriting { sem.signal() }
  sem.wait()
  guard writer.status == .completed else { fail("testclip failed: \(writer.error?.localizedDescription ?? "?")") }
  printJSON(["frames": n, "width": w, "height": h, "rotate": rotate])

default:
  fail("unknown command \(cmd)")
}
'''


def media_tool(log=print):
    """The compiled helper (cached by its source), or None with a reason printed once. Compiling takes a few seconds."""
    swiftc = shutil.which("swiftc")
    if not swiftc or sys.platform != "darwin":
        log("  note: no swiftc (Xcode command line tools), so clips are skipped and avatars are cropped to the upper third")
        return None
    h = sha1_bytes(MEDIA_SWIFT.encode())[:12]
    tools = BUILD / "tools"
    exe = tools / f"rcpt-media-{h}"
    if exe.exists() and os.access(exe, os.X_OK):
        return str(exe)
    tools.mkdir(parents=True, exist_ok=True)
    for old in tools.glob("rcpt-media-*"):  # earlier versions of the helper
        if not old.name.startswith(f"rcpt-media-{h}"):
            try:
                old.unlink()
            except OSError:
                pass
    src = tools / f"rcpt-media-{h}.swift"
    write_atomic(src, MEDIA_SWIFT)
    tmp = tools / f".rcpt-media-{h}.{os.getpid()}"
    log("  compiling the media helper (once, a few seconds) ...")
    try:
        r = subprocess.run([swiftc, "-O", "-swift-version", "5", "-o", str(tmp), str(src)], capture_output=True, text=True, timeout=300)
    except (OSError, subprocess.TimeoutExpired) as e:
        log(f"  note: couldn't compile the media helper ({e}); clips are skipped and avatars are cropped to the upper third")
        return None
    if r.returncode != 0 or not tmp.exists():
        err = [l for l in (r.stderr or "").splitlines() if "error:" in l][:2]
        log(f"  note: couldn't compile the media helper ({'; '.join(err) or 'swiftc failed'}); clips are skipped and avatars are cropped to the upper third")
        tmp.unlink(missing_ok=True)
        return None
    os.replace(tmp, exe)
    return str(exe)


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


# The picture for a kind of task that has no photo: a soft gradient, two faint circles and an emoji (none if glyph is None).
# The same kind and variant v always give the same picture.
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
        thumb, _ = encode_fit(center_square(img, ART_THUMB_PX), THUMB_MAX, qualities(62, 8, 30))
        variants.append({"photo": photo, "thumb": thumb})
    warn = None
    if chosen is None:
        warn = f"art '{kind}': no emoji font found, so the picture is a plain colour"
    elif chosen != emojis[0]:
        warn = f"art '{kind}': {emojis[0]} doesn't render here, used {chosen}"
    return {"variants": variants, "emoji": chosen, "warning": warn}


# ---------------------------------------------------------------------------------------------------- jobs

def run_job(job):
    kind, args = job[0], job[1:]
    try:
        if kind == "art":
            return job_art(*args)
        if kind == "photo":
            return job_photo(*args)
        if kind == "pool":
            return job_pool(*args)
        if kind == "avatar":
            return job_avatar(*args)
        if kind == "video":
            return job_video(*args)
        raise ValueError(kind)
    except Exception as e:  # one bad file must not sink the build: that slot falls back to its stand-in
        return {"error": f"{type(e).__name__}: {e}".replace(str(ROOT) + os.sep, "")}


# Runs the jobs in up to 8 processes, or one by one for one or two jobs, with RECEIPTS_PHOTOS_SERIAL set, or where processes
# can't be started. The results are in the order of the jobs.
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

# Size, time and SHA-1 of a file. The contents are only read when size or time differ from the cache (known).
def file_sig(path, known):
    st = path.stat()
    prev = known.get(str(path))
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


def pool_items(files):
    """(file, variant) per pool entry: every photo once, then crops of them until there are POOL_MIN."""
    items = [(p, 0) for p in files]
    i = 0
    while files and len(items) < POOL_MIN:
        items.append((files[i % len(files)], 1 + i // len(files)))
        i += 1
    return items


def work_list(plan, inputs, cache, force):
    """Every piece of the manifest with the key that says when it must be made again."""
    known = {} if force else (cache.get("files") or {})
    files = {}

    def sig(p):
        s = files[str(p)] = file_sig(p, known)
        return s["sha1"]

    art = {k: key_of("art", ENCODER, k, font_sig(), ART_PX, ART_VARIANTS) for k in plan["kinds"]}
    shots = {sid: (p, key_of("photo", ENCODER, sig(p))) for sid, p in inputs["shots"].items() if sid not in STAND_INS}
    variants = {}  # shot id -> which crop of another shot's photo it shows
    for sid, other in STAND_INS.items():  # without the other photo: a pool photo or a drawn picture, as for any missing shot
        if other in shots and any(s["id"] == sid for s in plan["shots"]):
            variants[sid] = 1
            shots[sid] = (shots[other][0], key_of("photo", ENCODER, sig(shots[other][0]), variants[sid]))
    pool = {k: [(p, v, key_of("pool", ENCODER, sig(p), v)) for p, v in pool_items(fs)] for k, fs in inputs["pool"].items()}
    avatars = {m: (p, key_of("avatar", ENCODER, sig(p))) for m, p in inputs["avatars"].items()}
    vplan = {v["id"]: v for v in plan["videos"]}
    videos = {vid: (p, key_of("video", ENCODER, sig(p), vplan[vid]["start"], vplan[vid]["secs"])) for vid, p in inputs["videos"].items()}
    layout = {"art": art, "shots": {k: v[1] for k, v in shots.items()}, "pool": {k: [x[2] for x in v] for k, v in pool.items()},
              "avatars": {k: v[1] for k, v in avatars.items()}, "videos": {k: v[1] for k, v in videos.items()},
              "plan": [(s["id"], s["kind"], s["variant"]) for s in plan["shots"]], "members": plan["members"]}
    return {"files": files, "art": art, "shots": shots, "variants": variants, "pool": pool, "avatars": avatars, "videos": videos,
            "contentKey": key_of("manifest", layout)}


def manifest_stat():
    try:
        st = manifest_path().stat()
        return {"size": st.st_size, "mtimeNs": st.st_mtime_ns}
    except OSError:
        return None


def is_up_to_date(work, cache):
    stat = manifest_stat()
    return bool(cache) and stat is not None and cache.get("contentKey") == work["contentKey"] and cache.get("manifest") == stat


def valid_pair(e, photo_max=PHOTO_MAX):
    return (isinstance(e, dict) and isinstance(e.get("photo"), str) and e["photo"].startswith(JPEG_PREFIX)
            and len(e["photo"]) <= photo_max and isinstance(e.get("thumb"), str)
            and e["thumb"].startswith(JPEG_PREFIX) and len(e["thumb"]) <= THUMB_MAX)


def valid_video(e):
    return (isinstance(e, dict) and isinstance(e.get("video"), str) and e["video"].startswith(MP4_PREFIX)
            and len(e["video"]) <= VIDEO_URI_MAX and isinstance(e.get("poster"), str) and e["poster"].startswith(JPEG_PREFIX)
            and len(e["poster"]) <= POSTER_MAX and isinstance(e.get("thumb"), str) and len(e["thumb"]) <= THUMB_MAX)


# What is missing, too large or malformed in a finished manifest, as a list of short names. [] = it can be used.
def check_manifest(m, plan):
    problems = []
    if m.get("version") != 1 or not isinstance(m.get("generatedAt"), int):
        problems.append("version/generatedAt")
    for s in plan["shots"]:
        e = m["shots"].get(s["id"])
        if not valid_pair(e) or e.get("source") not in ("photo", "pool", "art") or (e["source"] != "art") != bool(e.get("file")):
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
    for k, vs in m["pool"].items():
        if not isinstance(vs, list) or not vs or not all(valid_pair(v, POOL_MAX) for v in vs):
            problems.append(f"pool {k}")
    for k, v in m["videos"].items():
        if not valid_video(v):
            problems.append(f"video {k}")
    return problems


def previous_pieces(prev):
    """What an earlier build already made, by key, so only new or changed files are worked on again."""
    out = {}
    if not isinstance(prev, dict) or prev.get("version") != 1:
        return out
    for e in (prev.get("shots") or {}).values():
        if isinstance(e, dict) and e.get("source") == "photo" and e.get("key") and valid_pair(e):
            out[e["key"]] = {"photo": e["photo"], "thumb": e["thumb"]}
    for vs in (prev.get("pool") or {}).values():
        for e in vs if isinstance(vs, list) else []:
            if isinstance(e, dict) and e.get("key") and valid_pair(e, POOL_MAX):
                out[e["key"]] = {"photo": e["photo"], "thumb": e["thumb"]}
    for e in (prev.get("videos") or {}).values():
        if isinstance(e, dict) and e.get("key") and valid_video(e):
            out[e["key"]] = {k: v for k, v in e.items() if k not in ("file", "key")}
    for m, k in (prev.get("avatarKeys") or {}).items():
        uri = (prev.get("avatars") or {}).get(m)
        if isinstance(uri, str) and AVATAR_RE.match(uri) and len(uri) <= AVATAR_MAX:
            out[k] = {"avatar": uri}
    for kind, k in (prev.get("artKeys") or {}).items():
        vs = (prev.get("art") or {}).get(kind)
        if isinstance(vs, list) and len(vs) == ART_VARIANTS and all(valid_pair(v) for v in vs):
            out[k] = {"variants": vs}
    return out


def film_stills(plan, inputs, force):
    """film/<shot>.jpg for the stage's full-screen photos, made again when the photo is newer; one whose photo is gone goes too."""
    out = BUILD / "film"
    want = {f"{sid}.jpg": inputs["shots"][sid] for sid in plan["film"] if sid in inputs["shots"]}
    for p in listdir(out):
        if p.name not in want:
            p.unlink()
    for name, src in want.items():
        dst = out / name
        try:
            if not force and dst.exists() and dst.stat().st_mtime >= Path(src).stat().st_mtime:
                continue
            out.mkdir(parents=True, exist_ok=True)
            tmp = out / f".{name}.part"
            tmp.write_bytes(jpeg_bytes(open_upright(src, FILM_SIDE), FILM_QUALITY))
            os.replace(tmp, dst)
        except Exception as e:  # the film then shows the app's own copy
            print(f"film/{name}: not made ({type(e).__name__}: {e})")


def build(plan, inputs, force):
    """Returns a result dict for the printout. Reuses earlier work whenever its inputs haven't changed."""
    t0 = time.time()
    film_stills(plan, inputs, force)
    cache = {} if force else (read_json(cache_path()) or {})
    if cache.get("version") != 2:
        cache = {}
    work = work_list(plan, inputs, cache, force)
    if not force and is_up_to_date(work, cache):
        if work["files"] != cache.get("files"):  # same contents, new timestamps: remember them so they aren't hashed again
            write_atomic(cache_path(), json.dumps({**cache, "files": work["files"]}, indent=1))
        return {"status": "up to date", "seconds": time.time() - t0, "failed": {}, "warnings": cache.get("warnings", []),
                "manifest": read_json(manifest_path())}
    have = {} if force else previous_pieces(read_json(manifest_path()))

    jobs, needed = [], {}  # key -> job; several slots may need the same piece

    def need(key, job):
        if key not in have and key not in needed:
            needed[key] = job

    tool = None
    if (any(k not in have for _, k in work["videos"].values()) or any(k not in have for _, k in work["avatars"].values())):
        tool = media_tool()
    for kind, key in work["art"].items():
        need(key, ("art", kind))
    for sid, (p, key) in work["shots"].items():
        need(key, ("photo", str(p), work["variants"].get(sid, 0)))
    for k, items in work["pool"].items():
        for p, v, key in items:
            need(key, ("pool", str(p), v))
    for m, (p, key) in work["avatars"].items():
        need(key, ("avatar", str(p), tool))
    vplan = {v["id"]: v for v in plan["videos"]}
    for vid, (p, key) in work["videos"].items():
        need(key, ("video", str(p), tool, vplan[vid]["start"], vplan[vid]["secs"]))
    counts = {}
    for job in needed.values():
        counts[job[0]] = counts.get(job[0], 0) + 1
    if needed:
        print("Working: " + ", ".join(f"{n} {k}" for k, n in sorted(counts.items())) + " ...", flush=True)
    rank = {"video": 0, "photo": 1, "pool": 1, "avatar": 2, "art": 3}  # slow ones first
    order = sorted(needed.items(), key=lambda kv: rank[kv[1][0]])
    results = run_jobs([job for _, job in order])
    failed, made = {}, {}
    for (key, job), res in zip(order, results):
        if "error" in res:
            failed[key] = (job, res["error"])
            if job[0] == "art":  # only if Pillow itself is broken; nothing sensible to fall back to
                raise SystemExit(f"Could not draw the art for '{job[1]}': {res['error']}")
            continue
        made[key] = res
        have[key] = res

    warnings = [r["warning"] for r in made.values() if r.get("warning")]
    art = {k: have[key]["variants"] for k, key in work["art"].items()}
    pool = {}
    for k, items in work["pool"].items():
        entries = [{"photo": have[key]["photo"], "thumb": have[key]["thumb"], "file": rel(p), "variant": v, "key": key}
                   for p, v, key in items if key in have]
        if entries:
            pool[k] = entries
    shots, borrowed = {}, {}
    for s in plan["shots"]:
        own = work["shots"].get(s["id"])
        if own and own[1] in have:
            e = have[own[1]]
            shots[s["id"]] = {"photo": e["photo"], "thumb": e["thumb"], "source": "photo", "file": rel(own[0]), "key": own[1]}
        elif pool.get(s["kind"]):
            n = borrowed.get(s["kind"], 0)  # missing shots of one kind take the kind's pool photos in turn
            borrowed[s["kind"]] = n + 1
            e = pool[s["kind"]][n % len(pool[s["kind"]])]
            shots[s["id"]] = {"photo": e["photo"], "thumb": e["thumb"], "source": "pool", "file": e["file"], "key": e["key"]}
        else:
            a = art[s["kind"]][s["variant"]]
            shots[s["id"]] = {"photo": a["photo"], "thumb": a["thumb"], "source": "art", "file": None}
    avatars, avatar_keys, crops = {}, {}, {}
    for m in plan["members"]:
        if m in work["avatars"] and work["avatars"][m][1] in have:
            key = work["avatars"][m][1]
            avatars[m], avatar_keys[m] = have[key]["avatar"], key
            if key in made:
                crops[m] = made[key].get("crop")
    videos = {}
    for v in plan["videos"]:
        if v["id"] in work["videos"] and work["videos"][v["id"]][1] in have:
            p, key = work["videos"][v["id"]]
            videos[v["id"]] = {**{k: x for k, x in have[key].items() if k in ("video", "poster", "thumb", "secs", "bytes", "start", "fps",
                                                                            "bitrate", "sourceSecs", "sourceSize")},
                               "file": rel(p), "key": key}
    manifest = {"version": 1, "generatedAt": int(time.time() * 1000), "shots": shots, "art": {k: art[k] for k in plan["kinds"]},
                "avatars": avatars, "pool": pool, "videos": videos, "avatarKeys": avatar_keys, "artKeys": work["art"]}
    problems = check_manifest(manifest, plan)
    if problems:
        raise SystemExit("The manifest failed its own checks: " + ", ".join(problems))
    text = json.dumps(manifest, separators=(",", ":"))
    try:
        write_atomic(manifest_path(), text, encoding="ascii")
    except OSError as e:
        raise SystemExit(f"Could not write {rel(manifest_path())}: {e}")
    # anything that failed is left out of the content key, so the next run tries it again
    write_atomic(cache_path(), json.dumps({"version": 2, "contentKey": None if failed else work["contentKey"], "manifest": manifest_stat(),
                                           "files": work["files"], "warnings": warnings}, indent=1))
    wanted = set(work["art"].values()) | {k for _, k in work["shots"].values()} | {x[2] for v in work["pool"].values() for x in v} \
        | {k for _, k in work["avatars"].values()} | {k for _, k in work["videos"].values()}
    return {"status": "built", "seconds": time.time() - t0, "failed": failed, "warnings": warnings, "size": len(text),
            "counts": counts, "reused": len(wanted - set(made) - set(failed)), "made": made, "crops": crops, "manifest": manifest}


# ---------------------------------------------------------------------------------------------------- printout

def live_status(live):
    if live is None:
        others = [p.name for p in listdir(LIVE_DIR) if p.suffix.lower() in EXTS]
        hint = f"; found {others[0]} there, rename it workout{Path(others[0]).suffix.lower()}" if others else ""
        return f"{rel(LIVE_DIR / 'workout.jpg')}: MISSING (take a workout photo and save it there{hint})"
    if not HAVE_PIL:
        return f"{rel(live)}: present"
    if live.suffix.lower() in HEIF_EXTS:
        return f"{rel(live)}: ready (HEIC; the demo turns it into a JPEG on your Desktop)"
    try:
        with Image.open(live) as im:
            fmt, (w, h) = im.format, ImageOps.exif_transpose(im).size
    except Exception as e:
        return f"{rel(live)}: present but unreadable ({type(e).__name__}); save it again as a JPEG"
    if fmt not in ("JPEG", "PNG"):
        return f"{rel(live)}: present, but it's really a {fmt} file; convert it with: sips -s format jpeg <photo> --out {rel(LIVE_DIR / 'workout.jpg')}"
    return f"{rel(live)}: ready ({w}x{h})"


def kb(n):
    return f"{n / 1000:.0f} KB"


def stand_in_notes(inputs):
    return [f"{a}: {inputs['shots'][a].name} is never shown, {b} is in its place (STAND_INS in scripts/demo/photos.py)" for a, b in STAND_INS.items() if a in inputs["shots"]]


def print_report(plan, inputs, show_shoot):
    """The full table: every slot, what is there, what it falls back to."""
    width = max(len(s["for"]) for s in plan["shots"]) if plan["shots"] else 20
    width = min(width, 70)
    print(f"Gullick Family pictures (files go in {rel(PHOTOS)}/; the list: {rel(PHOTO_LIST)})")
    print("Scene shots:")
    for s in plan["shots"]:
        p = inputs["shots"].get(s["id"])
        fb = "pool" if inputs["pool"].get(s["kind"]) else "art"
        state = f"photo  {p.name}" if p else f"{fb:<5}  ({s['kind']})"
        print(f"  {s['id']}  P{s['priority']}  {s['for'][:width]:<{width}}  {state}")
        if show_shoot and not p and s["shoot"]:
            print(f"               shoot: {s['shoot']}")
    print("Clips:")
    for v in plan["videos"]:
        p = inputs["videos"].get(v["id"])
        print(f"  {v['id']}  P{v['priority']}  {v['for'][:width]:<{width}}  {'clip   ' + p.name if p else 'still'}")
        if show_shoot and not p:
            print(f"               shoot: {v['shoot']}")
    av = inputs["avatars"]
    print(f"Profile photos: {len(av)} of {len(plan['members'])}" + (f" ({', '.join(k for k in plan['members'] if k in av)})" if av else "")
          + (f"; missing: {', '.join(k for k in plan['members'] if k not in av)}" if len(av) < len(plan["members"]) else ""))
    n_pool = sum(len(v) for v in inputs["pool"].values())
    print(f"Pool: {n_pool} photos for {len(inputs['pool'])} of {len(plan['pool'])} kinds"
          + (f" ({', '.join(f'{k} {len(v)}' for k, v in inputs['pool'].items())})" if inputs["pool"] else ""))
    for w in plan["warnings"] + stand_in_notes(inputs) + inputs["notes"]:
        print(f"  note: {w}")


def print_summary(plan, inputs, res):
    """A few lines; the last four are what npm run demo shows."""
    m = res.get("manifest") or {}
    shots = m.get("shots") or {}
    src = {k: sum(1 for e in shots.values() if e.get("source") == k) for k in ("photo", "pool", "art")}
    for key, (job, err) in res["failed"].items():
        what = rel(job[1]) if job[0] != "art" else job[1]
        print(f"  WARNING: {what} could not be used ({err}); its slot shows a stand-in. Re-export it (JPEG, or an iPhone .mov) and run again.")
    for w in res.get("warnings", []):
        print(f"  warning: {w}")
    for w in plan["warnings"] + stand_in_notes(inputs) + inputs["notes"]:
        print(f"  note: {w}")
    for k, how in sorted((res.get("crops") or {}).items()):
        print(f"  avatar {k}: cropped around the {how}")
    for vid, e in sorted((m.get("videos") or {}).items()):
        print(f"  clip {vid}: {e.get('secs')} s from {e.get('start')} s, {e.get('fps')} fps, {kb(e.get('bytes', 0))} "
              f"({len(e.get('video', ''))} chars) + poster {len(e.get('poster', ''))} chars")
    vids = m.get("videos") or {}
    clip_txt = ", ".join(f"{v['id']} {vids[v['id']]['secs']} s {kb(vids[v['id']]['bytes'])}" if v["id"] in vids else f"{v['id']} missing"
                         for v in plan["videos"])
    pool = m.get("pool") or {}
    print(f"Scene shots: {src['photo']} of {len(plan['shots'])} real photos, {src['pool']} borrowed from the pool, {src['art']} emoji pictures. "
          f"Profile photos: {len(m.get('avatars') or {})} of {len(plan['members'])}. "
          f"Pool: {sum(len(v) for v in pool.values())} pictures for {len(pool)} of {len(plan['pool'])} kinds. Clips: {clip_txt or 'none'}.")
    broken = {rel(job[1]) for job, _ in res["failed"].values() if job[0] != "art"}
    slots = make_slots(plan, inputs)
    have = {s["id"] for s in slots if s["have"] and s["file"] not in broken}
    miss = [s["id"] for s in slots if s["priority"] == 1 and s["id"] not in have and not (s["id"] == "S01" and "V01" in vids)
            and not (s["id"] == "V01" and "S01" in have)]
    print(f"Priority 1 still missing ({len(miss)}): {', '.join(miss)} (list: python3 scripts/demo/photos.py --list)" if miss
          else "Every priority 1 photo is in place.")
    if res["status"] == "up to date":
        print(f"Manifest {rel(manifest_path())} is up to date ({res['seconds']:.2f} s).")
    else:
        made = ", ".join(f"{n} {k}" for k, n in sorted(res["counts"].items())) or "nothing new"
        size = res["size"]
        big = " (over 25 MB: fewer pool photos would load faster)" if size > 25e6 else ""
        print(f"Built {rel(manifest_path())}: {size / 1e6:.1f} MB{big} in {res['seconds']:.1f} s (made {made}; reused {res['reused']}).")
    print(f"LIVE photo: {live_status(inputs['live'])}")


# ---------------------------------------------------------------------------------------------------- main

def find_pillow_python():
    """Another python3 on this Mac that has Pillow (the one on PATH may not); None if there is none."""
    if os.environ.get("RECEIPTS_PHOTOS_REEXEC"):
        return None
    me = os.path.realpath(sys.executable)
    cands = ["/usr/local/bin/python3", "/opt/homebrew/bin/python3", "/Library/Frameworks/Python.framework/Versions/Current/bin/python3"]
    for name in ("python3", "python3.13", "python3.12", "python3.11", "python3.10"):
        for d in os.environ.get("PATH", "").split(os.pathsep):
            if d:
                cands.append(os.path.join(d, name))
    seen = set()
    for c in cands:
        if not (os.path.isfile(c) and os.access(c, os.X_OK)):
            continue
        real = os.path.realpath(c)
        if real == me or real in seen:
            continue
        seen.add(real)
        try:
            if subprocess.run([c, "-c", "import PIL"], capture_output=True, timeout=30).returncode == 0:
                return c
        except (OSError, subprocess.TimeoutExpired):
            continue
    return None


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    ap = argparse.ArgumentParser(description="Build demo/gullick/.build/photos.json from the photos and clips in demo/gullick/photos/.")
    ap.add_argument("--report", action="store_true", help="print every slot, what is there and what to shoot; build nothing")
    ap.add_argument("--slots", action="store_true", help="print every photo and clip slot as JSON (for the photo upload page)")
    ap.add_argument("--list", action="store_true", help="print the photo checklist as Markdown, ticked where a file is in place")
    ap.add_argument("--write-list", action="store_true", help=f"write {rel(PHOTO_LIST)} (the shooting plan, nothing ticked)")
    ap.add_argument("--force", action="store_true", help="rebuild everything, ignoring the cache")
    ap.add_argument("--photos-dir", help="read photos from here instead of demo/gullick/photos (also DEMO_PHOTOS_DIR)")
    ap.add_argument("--live-dir", help="look for the live photo here instead of demo/gullick/live (also DEMO_LIVE_DIR)")
    ap.add_argument("--build-dir", help="write photos.json here instead of demo/gullick/.build (also DEMO_PHOTOS_BUILD)")
    args = ap.parse_args(argv)
    set_dirs(args.photos_dir, args.live_dir, args.build_dir)
    family = read_json(FAMILY)
    if not isinstance(family, dict):
        print(f"Can't read {rel(FAMILY)}", file=sys.stderr)
        return 1
    plan = make_plan(family)
    inputs = find_inputs(plan)
    if args.slots:
        sys.stdout.write(json.dumps(slots_json(plan, inputs), indent=1, ensure_ascii=False) + "\n")
        return 0
    if args.list:
        sys.stdout.write(checklist_md(plan, inputs, ticks=True))
        return 0
    if args.write_list:
        write_atomic(PHOTO_LIST, checklist_md(plan, inputs, ticks=False))
        print(f"Wrote {rel(PHOTO_LIST)}")
        return 0
    if args.report:
        print_report(plan, inputs, show_shoot=True)
        cache = read_json(cache_path()) or {}
        if HAVE_PIL:
            work = work_list(plan, inputs, cache if cache.get("version") == 2 else {}, False)
            state = "up to date" if cache.get("version") == 2 and is_up_to_date(work, cache) else "needs a build: npm run demo:photos"
            print(f"Manifest {rel(manifest_path())}: {state}")
        print(f"LIVE photo: {live_status(inputs['live'])}")
        return 0
    if not HAVE_PIL:
        alt = find_pillow_python()
        if alt:  # the python3 on PATH has no Pillow, but another one here does: hand over to it
            os.environ["RECEIPTS_PHOTOS_REEXEC"] = "1"
            sys.stdout.flush()
            os.execv(alt, [alt, str(Path(__file__).resolve()), *argv])
        print("photos.py needs Pillow: python3 -m pip install Pillow", file=sys.stderr)
        return 1
    res = build(plan, inputs, args.force)
    print_summary(plan, inputs, res)
    return 0


if __name__ == "__main__":
    sys.exit(main())
