"""Pre-generate the commentator's lines (owner's machine only; players just download the .ogg files).

Usage: /root/tts-venv/bin/python tools/make-voice.py
Needs kokoro-onnx + soundfile + numpy, the Kokoro model files (see /root/video-toolkit/README.md) and ffmpeg.

phrases/<key>.ogg is a whole line without a name, or the words that follow a surname. The surnames themselves are
Game Hub's (apps/gamehub/tools/make-name-voice.py), so every game can say them. A line is cut out of a whole sentence
("Sam <words>") at the quietest moment, so the surname and the line run together like one sentence.
Existing clips are kept; delete a file to make it again.
"""
import json, os, re, subprocess, sys, tempfile, unicodedata
import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'public', 'voice')
MODEL = '/root/video-toolkit/models/kokoro-v1.0.fp16.onnx'
VOICES = '/root/video-toolkit/models/voices-v1.0.bin'
VOICE, LANG, SPEED = 'bm_george', 'en-gb', 1.08
CARRIER, OTHER = 'Sam', 'Max'
MONO = ('Sam', 'Max', 'Ted', 'Roy')   # one-syllable names: the border to the next word is easy to find in them

# key -> (kind, text): plain = a whole line; name = the words after a name; two = the words between two names
LINES = {
    'start': ('plain', "And it's lights out, and away we go!"),
    'kart_start': ('plain', "Lights out, and the karts are away! Who gets to the first corner first?"),
    'race_start': ('plain', "Lights out, and the race is underway!"),
    'last_lap': ('plain', "Final lap now! Everything is still to play for!"),
    'kart_last': ('plain', "Last lap of the kart race, there is no room for mistakes now!"),
    'race_last': ('plain', "Last lap of the race! It is all coming down to this!"),
    'half': ('plain', "We are halfway through the race!"),
    'half_2': ('plain', "Half distance, and it is still anybody's race!"),
    'lead_1': ('name', "takes the lead!"),
    'lead_2': ('name', "goes to the front!"),
    'lead_3': ('name', "moves in front!"),
    'fastest_1': ('name', "sets the fastest lap!"),
    'fastest_2': ('name', "goes quickest of all!"),
    'fastest_3': ('name', "is setting the pace now!"),
    'pass_1': ('name', "gains a place!"),
    'pass_2': ('name', "moves up a place!"),
    'pass_3': ('name', "makes a great move, and up a place!"),
    'pass_4': ('name', "is on the move, another place gained!"),
    'pass_5': ('name', "picks off another place!"),
    'pass_6': ('name', "is up one place, and that was well done!"),
    'close_1': ('name', "is right on the tail of the car ahead!"),
    'close_2': ('name', "is closing in, and the gap is tiny!"),
    'close_3': ('name', "is hunting, and the car ahead is under pressure!"),
    'touch_1': ('name', "makes contact, and that could cost them!"),
    'touch_2': ('name', "gets a little too close there!"),
    'spin_1': ('name', "spins around, what a moment!"),
    'spin_2': ('name', "goes round, a big moment there!"),
    'spin_wet': ('name', "has lost it on the slippery track!"),
    'penalty_1': ('name', "gets a time penalty for that!"),
    'penalty_2': ('name', "will have to pay for that, a time penalty!"),
    'out_1': ('name', "is out of the race!"),
    'out_2': ('name', "has to stop, and that is the end of the race."),
    'crash_1': ('name', "has crashed! That looks like a big one!"),
    'crash_2': ('name', "is in the barriers! Let's hope everyone is okay!"),
    'wins_1': ('name', "wins the race! What a drive!"),
    'wins_2': ('name', "takes the chequered flag!"),
    'wins_3': ('name', "is the winner! A brilliant performance!"),
    'kart_wins': ('name', "wins the kart race! Remember that name!"),
    'second_1': ('name', "takes second place!"),
    'second_2': ('name', "crosses the line in second!"),
    'third_1': ('name', "completes the podium!"),
    'third_2': ('name', "grabs the final podium place!"),
    'drizzle': ('plain', "Just a few spots of rain for now, but that could make things interesting."),
    'rain_start': ('plain', "The rain is starting to fall!"),
    'rain_start_2': ('plain', "Rain! The first drops are falling, and this could change everything!"),
    'rain_heavy': ('plain', "It is really coming down now, the track is getting very slippery!"),
    'rain_stop': ('plain', "The rain is easing off, the track will start to dry."),
    'track_dry': ('plain', "The track is dry again, and the grip is coming back."),
    'sc_start': ('plain', "Safety car! Safety car! The field is neutralised."),
    'sc_start_2': ('plain', "The safety car is out! Everyone bunches up behind it."),
    'sc_end': ('plain', "The safety car comes in at the end of this lap."),
    'sc_green': ('plain', "Green flag! The race is back on!"),
    'red_flag': ('plain', "Red flag! The race has been stopped."),
    'pit_1': ('name', "comes into the pits."),
    'pit_2': ('name', "is in for a stop."),
    'pit_3': ('name', "dives into the pit lane."),
    'laps3_close': ('plain', "Three laps to go, and it is still wide open at the front!"),
    'laps2_close': ('plain', "Two laps to go, and the leader is under real pressure!"),
    'laps2_control': ('name', "has the win in sight, just two laps to go."),
    'pull_away': ('name', "is pulling away from the field!"),
    'drizzle_2': ('plain', "A few drops are falling out there, nothing serious yet."),
    'rain_start_3': ('plain', "And here comes the rain, the track is getting wet!"),
    'rain_heavy_2': ('plain', "The rain is getting heavier, and it is getting tricky out there!"),
    'rain_stop_2': ('plain', "The rain has stopped, and the track will soon start to dry out."),
    'track_dry_2': ('plain', "The track has dried out, and the pace will pick up again."),
    'fastest_wet': ('name', "is quickest in the wet, a brilliant lap!"),
    'laps5_close': ('plain', "Five laps to go, and the front of the race is very close."),
    'laps3_control': ('name', "is in control with three laps to go."),
    'last_lap_close': ('plain', "Final lap, and the gap at the front is under a second!"),
    'last_lap_lead': ('name', "leads on the last lap. Can anyone catch them?"),
    'first_lap': ('name', "leads at the end of the first lap."),
    'charge_1': ('name', "is charging through the field!"),
    'charge_2': ('name', "has made up a lot of places, what a recovery!"),
    'out_lead': ('name', "was leading, and is out! What a blow!"),
    'pit_lead': ('name', "who was leading, comes into the pits!"),
    'q_start': ('plain', "Qualifying is underway! Everyone wants pole position."),
    'q_top_1': ('name', "goes top of the timesheets!"),
    'q_top_2': ('name', "takes provisional pole!"),
    'q_end': ('plain', "And that is the end of the session!"),
    'fp_start': ('plain', "Practice is underway, time to find some pace!"),
    'pit_s_1': ('name', "pits, and goes onto the soft tyres!"),
    'pit_s_2': ('name', "is in for a fresh set of softs!"),
    'pit_m_1': ('name', "pits for the medium tyres."),
    'pit_m_2': ('name', "comes in and takes the mediums."),
    'pit_h_1': ('name', "pits, and goes for the hard tyres."),
    'pit_h_2': ('name', "is in for the hards, a long stint ahead."),
    'pit_i_1': ('name', "is in for the intermediate tyres, the track is getting wet!"),
    'pit_i_2': ('name', "swaps to the intermediates."),
    'pit_w_1': ('name', "pits for the full wet tyres!"),
    'pit_w_2': ('name', "goes onto the wets!"),
    'q_top_3': ('name', "is quickest now, and there is a new leader on the timesheet!"),
    'q_pole_1': ('name', "takes pole position!"),
    'q_pole_2': ('name', "is on pole, what a lap!"),
    'q_5': ('plain', "Five minutes left in qualifying, and the track is getting busy."),
    'q_1': ('plain', "One minute to go! Time for the final push laps!"),
    'fp_top_1': ('name', "sets the pace in practice!"),
    'fp_top_2': ('name', "goes quickest so far."),
    'fp_5': ('plain', "Five minutes remaining in practice, the teams are making their final preparations."),
    'fp_end': ('plain', "That is the end of practice, and the teams have plenty of data to look at."),
    'crowd_big_1': ('plain', 'What an atmosphere! The grandstands are packed today.'),
    'crowd_big_2': ('plain', 'A huge crowd here, and the fans are loving every moment!'),
    'crowd_mid': ('plain', 'A good crowd has come out to watch today.'),
    'crowd_small': ('plain', 'The grandstands are quiet today, but the fans who came are in for a treat.'),
    'crowd_cheer': ('plain', 'Listen to that crowd! They are on their feet!'),
    'hot': ('plain', 'It is a hot day, and the tyres are really suffering out there.'),
    'cold': ('plain', 'It is a cold day, and keeping heat in the tyres is not easy.'),
    'perfect': ('plain', 'Perfect conditions for racing, dry and not too warm.'),
    'clouds': ('plain', 'Dark clouds are gathering over the circuit, rain could be on the way.'),
    'tricky': ('plain', 'Tricky conditions out there, every driver has to be careful.'),
    'champ_leader': ('name', 'comes into this race leading the championship.'),
    'champ_front': ('name', 'leads the race, and leads the championship too!'),
    'champ_out': ('name', 'the championship leader, is out! That could change everything in the standings!'),
    'season_first': ('plain', 'The first race of the season, and everyone starts from zero.'),
    'season_last': ('plain', 'This is the final round of the season, and everything is decided today!'),
    'comfortable': ('name', 'is looking very comfortable out in front.'),
    'lonely': ('name', 'is on a lonely drive, with nobody close ahead or behind.'),
    'solid': ('name', 'is having a quiet but very solid race.'),
    'battles': ('plain', 'There are great battles all through the field today.'),
    'gaps_down': ('plain', 'The gap at the front is coming down, this is getting interesting!'),
    'great_race': ('plain', 'What a race this is turning out to be!'),
    'tyres_fade': ('plain', 'The tyres are starting to fade, the next few laps will tell us a lot.'),
    'first_stop': ('name', 'is the first of the front runners to come in.'),
    'lapping': ('name', 'is coming up to lap the slower cars.'),
    'kart_future': ('plain', 'These young drivers could be the stars of the future.'),
    'kart_tight': ('plain', 'It is so tight in karting, everyone is nose to tail!'),
    'kart_learn': ('plain', 'Every lap out here is a lesson for these young drivers.'),
    'mid_race': ('plain', 'Plenty of laps still to go, and a lot can still happen.'),
    'q_tenths': ('plain', 'Just tenths of a second between the top drivers!'),
    'q_traffic': ('plain', 'Traffic could be a problem now, everybody wants a clear lap.'),
    'track_evo': ('plain', 'The track is getting quicker as more rubber goes down.'),
    'fp_setup': ('plain', 'The teams are trying different setups, looking for the right balance.'),
    'fp_longrun': ('plain', 'Some teams are doing longer runs, looking after their tyres.'),
    'fp_close': ('plain', 'It is already close at the top of the timesheets.'),
    'fp_quiet': ('plain', 'A quiet moment now, the teams are studying their data.'),
}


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


def make_line(key, kind, text):
    path = os.path.join(OUT, 'phrases', key + '.ogg')
    if os.path.exists(path):
        return
    if kind == 'plain':
        a, rate = synth(text)
        return save(a, rate, path)
    a, rate = synth(f'{CARRIER} {text}' if kind == 'name' else f'{CARRIER} {text} {OTHER}!')
    start = first_gap(a, rate=rate)
    end = refine(a, len(a) - lengths()['tail'], rate=rate) if kind == 'two' else len(a)
    save(a[start:end], rate, path)


if __name__ == '__main__':
    K = Kokoro(MODEL, VOICES)
    os.makedirs(os.path.join(OUT, 'phrases'), exist_ok=True)
    for key, (kind, text) in LINES.items():
        make_line(key, kind, text)
