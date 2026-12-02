"""Turn raw, scraped play text in ``data/raw/`` into clean training text in ``data/processed/``.

The raw ``training.txt`` was copied from a web page (Open Source Shakespeare), so it
contains a lot of things a language model should not learn from:

* page chrome  - "SEARCH TEXTS", "print/save", the table of contents, "^ Play menu"
* navigation   - "---", "next scene .", ". previous scene" between the scenes
* line numbers - the site glues a number onto every fifth line ("Bernardo?5", "nature205")
* the footer   - licence text, copyright line, "Privacy policy"

This script keeps the play itself - title, act/scene headings, stage directions and
speeches - and writes the result to ``data/processed/<name>_clean.txt``. Raw files are
never modified, so the cleaning step can be re-run at any time.

Usage::

    python -m training.prepare_data
    python -m training.prepare_data --raw-dir data/raw --out-dir data/processed
"""

import argparse
import glob
import os
import re
from collections import Counter

# "Act I, Scene 1" ... "Act V, Scene 2" - kept, and they tell us where a scene starts.
SCENE_HEADING = re.compile(r"^Act [IVX]+, Scene \d+$")
# Scene separators and "back to play menu" links that the scrape left behind.
NAVIGATION = re.compile(
    r"^(?:-{3,}|\s*next scene\s*\.?|\s*\.?\s*previous scene.*|\^\s*Play menu)\s*$"
)
# Open Source Shakespeare line numbers are glued onto the end of a line with no space.
TRAILING_NUMBER = re.compile(r"(\d+)$")
END_MARKER = "THE END"
# How far ahead a glued-on line number may jump before we stop trusting it. The scrape
# occasionally merges several verse lines into one, which makes the next number skip
# ahead by a few (for example Lucianus' speech in Act III, Scene 2).
COLLAPSE_TOLERANCE = 20


def parse_args():
    parser = argparse.ArgumentParser(description="Clean raw play text for training.")
    parser.add_argument("--raw-dir", default=os.path.join("data", "raw"))
    parser.add_argument("--out-dir", default=os.path.join("data", "processed"))
    return parser.parse_args()


def find_title(lines):
    """The play title is the line right above "(complete text)" on the source page."""
    for i, line in enumerate(lines):
        if i > 0 and line.strip().lower() == "(complete text)":
            return lines[i - 1].strip()
    return None


def find_body(lines):
    """Return (start, end) line indexes covering the play, from the first scene to "THE END"."""
    start = next((i for i, line in enumerate(lines) if SCENE_HEADING.match(line.strip())), None)
    if start is None:
        raise ValueError("Could not find an 'Act I, Scene 1' style heading in the raw text.")
    end = next(
        (i for i, line in enumerate(lines) if i > start and line.strip() == END_MARKER),
        len(lines) - 1,
    )
    return start, end


def clean_play(text):
    """Strip page chrome, navigation lines and glued-on line numbers from one raw play."""
    lines = text.splitlines()
    title = find_title(lines)
    start, end = find_body(lines)

    stats = Counter()
    kept = []
    after_heading = False  # the next content line after a heading is the scene location
    expected = 1           # next Open Source Shakespeare line number we expect to see
    problems = []

    for raw in lines[start:end + 1]:
        line = raw.strip()
        if not line:
            kept.append("")
            continue
        if NAVIGATION.match(line):
            stats["navigation_lines_removed"] += 1
            continue
        if SCENE_HEADING.match(line):
            kept.append(line)
            after_heading = True
            stats["scene_headings_kept"] += 1
            continue
        if after_heading:
            # e.g. "Elsinore. A platform before the Castle." - not part of the line numbering.
            kept.append(line)
            after_heading = False
            continue

        match = TRAILING_NUMBER.search(line)
        if match:
            number = int(match.group(1))
            trusted = number == expected or (
                number % 5 == 0 and expected < number <= expected + COLLAPSE_TOLERANCE
            )
            if trusted:
                line = line[: match.start()].rstrip()
                stats["line_numbers_removed"] += 1
                if number != expected:
                    stats["verse_lines_merged_by_scrape"] += number - expected
                expected = number + 1
            else:
                # A genuine number at the end of a line - keep it, but report it.
                problems.append((expected, line))
                expected += 1
        else:
            expected += 1
        kept.append(line)

    # At most one blank line in a row, and no leading/trailing blank lines.
    body = []
    for line in kept:
        if line == "" and (not body or body[-1] == ""):
            continue
        body.append(line)
    while body and body[-1] == "":
        body.pop()

    clean = "\n".join(([title, ""] if title else []) + body) + "\n"
    return clean, stats, expected, problems


def main():
    args = parse_args()
    os.makedirs(args.out_dir, exist_ok=True)
    paths = sorted(glob.glob(os.path.join(args.raw_dir, "*.txt")))
    if not paths:
        raise FileNotFoundError(f"No .txt files found in {args.raw_dir}/.")

    for path in paths:
        with open(path, "r", encoding="utf-8") as f:
            raw = f.read()
        clean, stats, expected, problems = clean_play(raw)
        stem = os.path.splitext(os.path.basename(path))[0]
        out_path = os.path.join(args.out_dir, f"{stem}_clean.txt")
        with open(out_path, "w", encoding="utf-8") as f:
            f.write(clean)

        print(f"{path} -> {out_path}")
        print(f"  characters: {len(raw):,} -> {len(clean):,}")
        print(f"  lines:      {len(raw.splitlines()):,} -> {len(clean.splitlines()):,}")
        for key, value in sorted(stats.items()):
            print(f"  {key}: {value}")
        print(f"  play lines counted (non-blank, Open Source Shakespeare numbering): {expected - 1}")
        for line_number, line in problems[:10]:
            print(f"  WARNING unexpected trailing digits near line {line_number}: {line!r}")
        if len(problems) > 10:
            print(f"  ... and {len(problems) - 10} more warnings")


if __name__ == "__main__":
    main()
