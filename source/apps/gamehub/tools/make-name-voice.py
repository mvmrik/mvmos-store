"""Pre-generate the spoken surnames of the Game Hub name catalogue (owner's machine only; players just get the .ogg files).

Usage: /root/tts-venv/bin/python tools/make-name-voice.py
Needs kokoro-onnx + soundfile + numpy, the Kokoro model files (see /root/video-toolkit/README.md) and ffmpeg.

One clip per distinct Latin spelling of a surname of the catalogue (data/names/*.json), cut out of the sentence
"<name> passes!" at the quietest moment, so it sounds like the start of a sentence and goes on into a verb or a line.
The clip is public/voice/names/<slug>.ogg, where <slug> is the Latin spelling lower-cased, without accents, with every run of
other characters turned into "-". Any game can say a surname by its slug; a name that is not in the catalogue has no clip.
Existing clips are kept; delete a file to make it again. Voice: Kokoro-82M (Apache-2.0), see public/voice/SOURCES.md.
"""
import glob, json, os, re, subprocess, sys, tempfile, unicodedata
import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'public', 'voice', 'names')
NAMES = os.path.join(HERE, '..', 'data', 'names')
MODEL = '/root/video-toolkit/models/kokoro-v1.0.fp16.onnx'
VOICES = '/root/video-toolkit/models/voices-v1.0.bin'
VOICE, LANG, SPEED = 'bm_george', 'en-gb', 1.08
MONO = ('Sam', 'Max', 'Ted', 'Roy')   # one-syllable names: the border to the next word is easy to find in them

K = None


def slug(name):
    s = unicodedata.normalize('NFKD', name).encode('ascii', 'ignore').decode().lower()
    return re.sub(r'[^a-z0-9]+', '-', s).strip('-')


def synth(text):
    audio, rate = K.create(text, voice=VOICE, speed=SPEED, lang=LANG)
    return trim(np.asarray(audio, dtype=np.float32)), rate


def energy(a, hop=240):
    n = len(a) // hop
    return np.sqrt((a[:n * hop].reshape(n, hop) ** 2).mean(axis=1)) if n else np.zeros(0)


def trim(a, floor=.006):
    loud = np.where(np.abs(a) > floor)[0]
    return a[loud[0]:loud[-1] + 1] if len(loud) else a


def dips(a, rate=24000, hop=240, rel=.4):
    """The quiet places between words: (frame index, energy) of the quietest frame of each quiet stretch."""
    e = energy(a, hop)
    if not len(e):
        return []
    low, out, i = rel * float(np.median(e[e > .005]) if (e > .005).any() else 1), [], 0
    while i < len(e):
        if e[i] < low:
            j = i
            while j < len(e) and e[j] < low:
                j += 1
            out.append(i + int(np.argmin(e[i:j])))
            i = j
        else:
            i += 1
    return [d * hop + hop // 2 for d in out]


def first_gap(a, after=.14, rate=24000):
    """The first quiet place after the first word (at least `after` seconds in)."""
    found = [d for d in dips(a) if d > after * rate and d < len(a) - .1 * rate]
    return found[0] if found else int(len(a) * .35)


def gap_before_last_word(a, word=.3, rate=24000):
    """The quiet place before a closing word that lasts about `word` seconds."""
    found = [d for d in dips(a) if len(a) - (word + .2) * rate < d < len(a) - .08 * rate]
    return found[-1] if found else int(len(a) - word * rate)


def save(a, rate, path):
    with tempfile.NamedTemporaryFile(suffix='.wav') as wav:
        sf.write(wav.name, a, rate)
        fade = max(.03, len(a) / rate)
        subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', wav.name, '-af',
                        f'afade=t=in:d=0.006,afade=t=out:st={max(0, fade - .012):.3f}:d=0.012', '-ac', '1', '-c:a', 'libvorbis', '-q:a', '2', path], check=True)


def refine(a, estimate, window=.06, rate=24000, hop=240):
    """The quietest moment close to where the border should be."""
    e = energy(a, hop)
    lo, hi = max(1, int((estimate - window * rate) / hop)), min(len(e) - 1, int((estimate + window * rate) / hop))
    return (lo + int(np.argmin(e[lo:hi + 1]))) * hop + hop // 2 if hi > lo else int(estimate)


VERB = 'passes'
_len = {}


def lengths():
    """How long the verb is in a sentence (the same whatever the name): at the end of "<name> passes!" and at the start of
    "passes <name>!", measured on one-syllable names, where the border is a clear quiet moment."""
    if not _len:
        end, start, tail = [], [], []
        for n in MONO:
            a, r = synth(f'{n} {VERB}!')
            end.append(len(a) - first_gap(a, rate=r))
            b, r = synth(f'{VERB} {n}!')
            gap = first_gap(b, rate=r)
            start.append(gap)
            tail.append(len(b) - gap)
        _len.update(end=int(np.median(end)), start=int(np.median(start)), tail=int(np.median(tail)))
    return _len

def make_name(name):
    path = os.path.join(OUT, slug(name) + '.ogg')
    if os.path.exists(path):
        return False
    a, rate = synth(f'{name} {VERB}!')
    save(a[:refine(a, len(a) - lengths()['end'], rate=rate)], rate, path)
    return True


def surnames():
    seen = {}
    for f in sorted(glob.glob(os.path.join(NAMES, '[A-Z][A-Z].json'))):
        groups = json.load(open(f, encoding='utf-8'))['groups']
        for group in ('male_last', 'female_last'):
            for native, latin in groups[group]:
                seen.setdefault(slug(latin), latin)
    return seen


if __name__ == '__main__':
    K = Kokoro(MODEL, VOICES)
    os.makedirs(OUT, exist_ok=True)
    todo = surnames()
    made = 0
    for i, name in enumerate(todo.values(), 1):
        made += make_name(name)
        if i % 50 == 0:
            print(i, '/', len(todo), flush=True)
    print('done', len(todo), 'surnames,', made, 'new clips')
