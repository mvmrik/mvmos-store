"""python3 apps/racelandia-2/tools/test-drive-training.py

The hall raises a skill's potential, driving earns points on its own and turns them into skill only as far as
the potential goes; what it could not turn is reported as lost. There is no talent ceiling below 100."""
import importlib.util
import pathlib
import random
import sys

HERE = pathlib.Path(__file__).resolve().parent.parent


def load(name):
    spec = importlib.util.spec_from_file_location(name, HERE / f'{name}.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


rules, drive = load('training_rules'), load('drive_training')
SKILLS = ["reaction", "reflexes", "pace", "braking", "cornering", "traction", "consistency",
          "focus", "composure", "tyreCare", "wet", "fitness", "feedback"]


def lap(time, valid=True, out=False, pit=False, **drive_details):
    third = time / 3
    return dict(time=time, valid=valid, out=out, pit=pit, sectors=[third, third, third], drive=drive_details)


# 1. The hall moves the potential, never the skill, and never below the skill.
pilot = dict(skills={k: 60.0 for k in SKILLS})
assert rules.reach(pilot)['pace'] == 60.0, 'no hall work: the potential is the skill itself'
assert rules.raise_reach(pilot, 'pace', 3.0) == 3.0 and pilot['skills']['pace'] == 60.0
assert rules.reach(pilot)['pace'] == 63.0
assert rules.raise_reach(pilot, 'pace', -5.0) == -3.0 and rules.reach(pilot)['pace'] == 60.0, 'a bad session cannot go below the skill'
rules.raise_reach(pilot, 'pace', 3.0)
assert rules.raise_reach(dict(skills={'pace': 99.5}), 'pace', 2.0) == .5, 'the potential stops at 100'

# 2. A clean, steady run earns close to a point a skill; the coach doubles it at most.
clean = [lap(80, valid=False, out=True)] + [lap(70 + .05 * (i % 3)) for i in range(10)]
plain = drive.earned(clean, 0.0)
coached = drive.earned(clean, 1.0)
assert max(plain.values()) <= 1.0 and plain['pace'] > .6, plain
assert all(abs(coached[k] - 2 * plain[k]) < .003 for k in plain), 'a coach of 100 doubles what the laps earned'
assert 'wet' not in plain and 'reaction' not in plain, 'no wet laps and no standing start: nothing for them'
messy = drive.earned([lap(80, valid=False, out=True)] + [lap(70 + i, valid=i % 2 == 0, slip=True) for i in range(10)], 0.0)
assert messy['pace'] < plain['pace'] and messy['focus'] < plain['focus'], 'mistakes earn less'
short = drive.earned(clean[:3], 0.0)
assert short['feedback'] < plain['feedback'], 'a short run earns a share of a full one'

# 3. Driving is judged on its own; the potential only decides how much becomes skill.
learner = dict(skills=dict(pilot['skills']), reach=rules.reach(pilot))
gained, lost = drive.realize(learner, {'pace': .8, 'braking': .5})
assert gained == {'pace': .8} and learner['skills']['pace'] == 60.8
assert lost == {'braking': .5} and learner['skills']['braking'] == 60.0, 'no potential for braking: all of it lost'
learner['reach']['pace'] = 61.0
gained, lost = drive.realize(learner, {'pace': .5})
assert gained == {'pace': .2} and lost == {'pace': .3}, 'only what is left of the potential'
assert drive.realize(dict(skills={'pace': 99.9}, reach={'pace': 100.0}), {'pace': 1.0})[0] == {'pace': .1}

# 4. Bots follow the same rule: no hall work, no growth; with potential they grow from their sessions.
rnd = random.Random(7)
bot = dict(skills={k: 50.0 for k in SKILLS})
got, lost = drive.realize(dict(bot, reach=rules.reach(bot)), drive.points(drive.bot_quality(bot['skills'], rnd), 1, .4))
assert not got and lost, 'a bot without potential loses what it earned'
for k in SKILLS:
    rules.raise_reach(bot, k, 2.0)
got, lost = drive.realize(bot, drive.points(drive.bot_quality(bot['skills'], rnd, race=True), 1, .4))
assert got and all(v <= 1.4 for v in got.values()) and bot['skills']['pace'] > 50, got

# 5. Stars rate the skills now with the permanent character; at 100 in every skill the character sets the top.
weak, strong = dict(aggression=20, defence=20, patience=20), dict(aggression=90, defence=90, patience=90)
top = {k: 100.0 for k in SKILLS}
assert rules.rating(top, weak) < rules.rating(top, strong) <= 5
assert rules.rating({k: 40.0 for k in SKILLS}, strong) < rules.rating(top, weak)
print('PASS hall raises potential, driving earns on its own up to 1 (2 with a coach), potential limits it, lost reported, bots, stars')
