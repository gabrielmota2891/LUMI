#!/usr/bin/env python3
"""Count sung syllables and stresses in Spanish lyrics, line by line.

Usage: python count_syllables_es.py lyrics.txt     (or pipe lyrics on stdin)
For each line it prints the sung syllables (stressed ones in CAPITALS, vowels merged
across words joined with _), the count, and the stressed positions, e.g.
  QUÉ-da-te_es-ta-NO-che | 6 | stress 1, 5
Sinalefa (merging) only happens where a word ending in a vowel meets a word starting with
a vowel or h + vowel. A final y (estoy aquí) and an initial hie-/hue-/hui- (la huella) sound
as consonants, so they do not merge; "y" between vowels joins only the next one. It is usual but optional in singing: the range shows the count with
every merge split. Compare the counts and stress positions with the original line's.
"""
import re
import sys
import unicodedata

STRONG = set("aeoáéóíú")          # accented i/u behave as strong (hiatus)
WEAK = set("iuü")
VOWELS = STRONG | WEAK
CLUSTERS = {"pl", "pr", "bl", "br", "fl", "fr", "cl", "cr", "gl", "gr", "dr", "tr", "kl", "kr", "tl"}
DIGRAPHS = {"ch", "ll", "rr", "qu", "gu"}  # "qu"/"gu" only reach here when the u is silent
UNSTRESSED = {"el", "la", "lo", "los", "las", "le", "les", "un", "una", "unos", "unas", "de", "del", "a", "al",
              "en", "y", "e", "o", "u", "que", "mi", "mis", "tu", "tus", "su", "sus", "me", "te", "se", "nos", "os",
              "por", "con", "sin", "si", "ni", "pero", "como", "cuando", "donde", "mas", "para", "nuestro", "nuestra"}


def is_vowel(word, i):
    c = word[i]
    if c in VOWELS:
        # silent u in que, qui, gue, gui
        if c == "u" and i > 0 and word[i - 1] in "qg" and i + 1 < len(word) and word[i + 1] in "eiéí":
            return False
        return True
    if c == "y":  # y is a vowel alone or at the end after a vowel (hoy, muy)
        return len(word) == 1 or (i == len(word) - 1 and i > 0 and word[i - 1] in VOWELS)
    return False


def nuclei(word):
    """Spans (start, end) of each syllable's vowel group."""
    spans, i = [], 0
    while i < len(word):
        if not is_vowel(word, i):
            i += 1
            continue
        j = i + 1
        while j < len(word) and is_vowel(word, j):
            a, b = word[j - 1], word[j]
            if (a in STRONG and b in STRONG) or a in "íú" or b in "íú":
                break  # hiatus: a new syllable starts here
            j += 1
        spans.append((i, j))
        i = j
    return spans


def syllabify(word):
    spans = nuclei(word)
    if not spans:
        return [word]
    cuts = []
    for (s1, e1), (s2, e2) in zip(spans, spans[1:]):
        cons = word[e1:s2]
        if len(cons) <= 1:
            cut = e1
        elif cons[-2:] in CLUSTERS | DIGRAPHS:
            cut = s2 - 2
        else:
            cut = s2 - 1
        cuts.append(cut)
    out, prev = [], 0
    for c in cuts:
        out.append(word[prev:c])
        prev = c
    out.append(word[prev:])
    return out


def stressed(word, sylls):
    if len(sylls) == 1:
        return None if word in UNSTRESSED else 0
    for k, s in enumerate(sylls):
        if any(ch in "áéíóú" for ch in s):
            return k
    base = unicodedata.normalize("NFD", word)
    return len(sylls) - 2 if base[-1] in "aeiouns" else len(sylls) - 1


def line_report(line):
    words = re.findall(r"[a-záéíóúüñ]+", line.lower())
    sung, stress_flags, merges = [], [], 0
    for w in words:
        sylls = syllabify(w)
        st = stressed(w, sylls)
        starts_vowel = is_vowel(w, 0) or (w[0] == "h" and len(w) > 1 and is_vowel(w, 1))
        if re.match(r"h(i[aeoáéó]|u[aeoiáéóí])", w):
            starts_vowel = False  # glide: hielo = "yelo", huella = "güella"
        ends_vowel = sung and (re.search(r"[aeiouáéíóúü]$", sung[-1]) or re.search(r"(^|_)y$", sung[-1]))
        if ends_vowel and starts_vowel and sung[-1].endswith("_y"):
            # "y" between vowels opens the next syllable: gui-ta-rra-y_el
            sung[-1] = sung[-1][:-2]
            sung.append("y_" + sylls[0])
            stress_flags.append(st == 0)
            flags = [st == k for k in range(1, len(sylls))]
            sylls = sylls[1:]
        elif ends_vowel and starts_vowel:
            sung[-1] += "_" + sylls[0]
            stress_flags[-1] = stress_flags[-1] or st == 0
            merges += 1
            flags = [st == k for k in range(1, len(sylls))]
            sylls = sylls[1:]
        else:
            flags = [st == k for k in range(len(sylls))]
        sung += sylls
        stress_flags += flags
    shown = "-".join(s.upper() if f else s for s, f in zip(sung, stress_flags))
    n = len(sung)
    pos = ", ".join(str(k + 1) for k, f in enumerate(stress_flags) if f)
    return shown, n, n + merges, pos


def main():
    text = open(sys.argv[1], encoding="utf-8").read() if len(sys.argv) > 1 else sys.stdin.read()
    for i, line in enumerate(text.splitlines(), 1):
        if not line.strip() or re.match(r"\s*\[.*\]\s*$", line):
            continue
        shown, n, hi, pos = line_report(line)
        count = str(n) if n == hi else f"{n} ({hi} with every merge split)"
        print(f"{i:>3} | {shown} | {count} | stress {pos}")


if __name__ == "__main__":
    main()
