#!/bin/sh
# The whole film: pictures, music and effects, the joined film, and the practice version with the presenter's lines below the picture.
set -e
cd "$(dirname "$0")/.."
OUT=demo/.ad
node film/render.mjs --cues
python3 film/audio/quiet.py --option "${MUSIC:-6}"
node film/render.mjs --final "$@"
node film/render.mjs --assemble --out $OUT/receipts-film.mp4 --audio $OUT/film3d/audio/mix.wav
node film/render.mjs --phone
swiftc -O -o $OUT/film3d/practice film/practice.swift
$OUT/film3d/practice $OUT/receipts-film.mp4 scripts/demo/film-copy.json $OUT/receipts-film-lines.mp4
