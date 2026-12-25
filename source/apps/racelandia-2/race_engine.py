"""Lightweight shared-field race model, mirrored in public/race.js.

A fixed 10 Hz step models acceleration, the circuit speed envelope, traffic,
tyre degradation, fuel, pit travel and neutralisation. The server replays the
paid pit commands and owns the final classification and championship points.
"""
import json
import math
import os
import random

DT=.1
PIT_LANE=1.6           # the fast lane of the pit lane is this far from its centre on one side, the working lane at the garages on the other
BOX_SPACING=12
TYRES={'S':(1.018,.000015),'M':(1.0,.000009),'H':(.986,.000005),'I':(.91,.000011),'W':(.86,.000008)}
# How much water on the track each compound can take: speed is scaled by 1/sqrt(1+(water/WD)^1.2).
WD={'S':.7,'M':.7,'H':.7,'I':5,'W':20}   # the rain tyres are made for water: little of their pace goes with it


def water_at(cfg,t):
    w=cfg.get('weather') or {}
    c=w.get('curve')
    if c:   # worked out minute by minute from the rain by drying.py (mirrored in public/race.js)
        u=max(0,t-cfg['lights'])/(w.get('cstep') or 60);i=min(len(c)-1,int(u));j=min(len(c)-1,i+1)
        return c[i]+(c[j]-c[i])*min(1,u-i)
    u=min(1,max(0,(t-cfg['lights'])/max(1,w.get('span',840))))
    return w.get('w0',0)+(w.get('w1',0)-w.get('w0',0))*u


def water_factor(compound,water):
    return 1/math.sqrt(1+(water/WD[compound])**1.2) if water>0 else 1


def profile_speed(speeds, fraction, interpolate):
    sample = fraction * len(speeds)
    i = min(len(speeds) - 1, int(sample))
    if not interpolate:
        return speeds[i]
    return speeds[i] + (speeds[(i + 1) % len(speeds)] - speeds[i]) * (sample - i)


# Energy is measured in MJ and power in MW. Keep in sync with public/race.js.
def fit_ers(car, design, charge_fraction):
    wear = car['parts'].get('battery', 0)
    car['ers_capacity'] = 4 * (1 - .5 * wear) * design.get('ersK', 1)
    car['ers_power'] = .12 * (1 - .3 * wear) * design.get('ersPK', 1)
    car['ers_charge'] = car['ers_capacity'] * charge_fraction


# manual driver modes of the race: saving is slower, wears the tyres less and keeps off the battery
SAVE_PACE, SAVE_WEAR, MODE_PUSH_EMPTY, MODE_THREAT_SECONDS = .975, .7, .06, 1
PUSH_POWER, PUSH_BUDGET = .86, 1


def ers_power(car, base, upcoming, top):
    if car.get('mode') == 'save':
        return 0
    # Braking zones and slow corners leave little room for extra traction.
    if car['v'] < 24 or base < top * .55 or upcoming < base - .8:
        return 0
    overtake = car['ers_overtake']
    if not car['ers_push'] and (not overtake or car['ers_charge'] < .25 * car['ers_capacity']):
        return 0
    limit = (3.5 if car['ers_push'] else 0) + (.5 if overtake else 0)
    return max(0, min(car['ers_power'] * (1.5 if overtake else 1),
                      car['ers_charge'] / DT, (limit - car['ers_spent']) / DT))


def settle_ers_lap(car, cars):
    # Check the measured interval at the start/finish line for the next lap.
    stamp = car['ers_line']
    car['ers_overtake'] = stamp is not None and any(
        other is not car and not other['dnf'] and other['finish'] is None
        and other['laps'] == car['laps'] and other['ers_line'] is not None
        and 0 < stamp - other['ers_line'] <= 1 + 1e-9 for other in cars)
    craft = car['e'].get('racecraft', .5)
    car['ers_push'] = not car['ers_push'] and car['ers_charge'] >= car['ers_capacity'] * (.54 - .16 * craft)
    car['ers_spent'] = 0


def ers_lines(profile):
    """Place activation at the start of the fastest sustained straight."""
    speeds = profile['speeds']
    top = max(speeds)
    window = max(1, min(len(speeds) // 3, round(220 * len(speeds) / profile['length'])))
    first = max(range(len(speeds)), key=lambda i: sum(speeds[(i+j) % len(speeds)] for j in range(window)))
    for _ in range(window):
        if speeds[(first-1) % len(speeds)] < .86 * top:
            break
        first = (first-1) % len(speeds)
    activation = first / len(speeds)
    return {'detection': (activation - 75 / profile['length']) % 1, 'activation': activation}


def fit_race_ers(car, design):
    wear = car['parts'].get('battery', 0)
    capacity = max(.3, 1 + 1.6 * (design.get('ersK', 1) - 1))
    power = max(.3, 1 + 1.6 * (design.get('ersPK', 1) - 1))
    car['ers_capacity'] = min(4, 2.8 * capacity) * (1 - .5 * wear)
    car['ers_power'] = min(.350, .220 * power) * (1 - .3 * wear)
    car['ers_charge'] = car['ers_capacity'] * .55


def race_ers_request(car, speed, base, upcoming, top):
    craft = car['e'].get('racecraft', .5)
    saving = car.get('mode') == 'save'
    pushing = car.get('mode') == 'push'
    # full power is the overtaking mode only: within a second of the car ahead at the detection line, whatever the driver mode is
    attack = not saving and car['ers_overtake'] and car['ers_charge'] > .12 * car['ers_capacity']
    if speed < 24 or base < top * .56:
        return 0
    if upcoming < base - 1.0 and base > top * .78:
        if not attack and car['ers_charge'] < car['ers_capacity'] * .90:
            return -max(0, min(.16 * (.65 + .35 * craft), (car['ers_capacity']-car['ers_charge']) / DT,
                               (8.5 - car['ers_harvested']) / DT))
        return 0
    if saving or upcoming < base - .65 or not (car['ers_push'] or attack or pushing):
        return 0
    kph = speed * 3.6
    normal = min(1.8 - .005 * kph, 6.9 - .020 * kph)
    full = 7.1 - .020 * kph
    # pushing leans on the battery harder than automatic (more power, a bigger lap budget, no reserve held back) and stays below full power
    taper = full if attack else (normal + full) / 2 if pushing else normal
    power = car['ers_power'] * (.74 + .26 * craft) * (1 if attack else PUSH_POWER if pushing else .72)
    if not attack and not pushing:
        # Meter the final reserve so the pilot can respond to traffic.
        power *= min(1, car['ers_charge'] / (car['ers_capacity'] * (.49 - .22 * craft)))
    available = car['ers_budget'] + (1.4 if attack else PUSH_BUDGET if pushing else 0) - car['ers_spent']
    return max(0, min(power, taper, car['ers_charge'] / DT, available / DT))


def ers_gate(old, new, length, fraction, t):
    offset = fraction * length
    index = math.floor((old - offset) / length) + 1
    point = index * length + offset
    if old < point <= new:
        return index, t - DT * (new-point) / (new-old)
    return None


# Stable passing intentions and following distances; mirrored in public/race.js.
def pass_room(P,frac,L):
    """How much of the straight is left before the speed plan drops for a corner: a pass needs that much room."""
    sp=P['speeds'];n=len(sp);i0=int(frac*n)%n;v0=sp[i0];seg=L/n;k=1
    # no passing in the slow part of the lap: a pass is made on the fast stretches
    vmax=P.get('_vmax')
    if vmax is None:vmax=P['_vmax']=max(sp)
    if v0<.6*vmax:return 0
    while k*seg<700:
        if sp[(i0+k)%n]<.8*v0:return k*seg
        k+=1
    return 700


def lane_limits(P,frac):
    """How far either side of the racing line a car may be, so that it stays inside the track."""
    off=P.get('off')
    lo=off[min(len(off)-1,int(frac*len(off)))] if off else 0
    room=P.get('half',6)-1.3
    return (-room-lo,room-lo)


# The recovery truck is a calculation, not something seen on the track: it leaves the pit box, drives to the car at 50 km/h
# (by the shorter way round), hooks it and brings it back. Meanwhile the field runs behind the safety car; if that has gone
# a lap and the car is still not off the track, the race is stopped (red flag), the cars line up at the pit lane and, when the
# truck is back, restart behind the safety car to the finish line.
TOW_SPEED=50/3.6
TOW_DISPATCH=10
TOW_HOOK=20
SC_SPEED=26


def hash01(s):
    """A repeatable pseudo-random number from a text (the same in the browser and on the server)."""
    h=2166136261
    for ch in s:
        h^=ord(ch);h=(h*16777619)&0xFFFFFFFF
    h^=h>>13;h=(h*1274126177)&0xFFFFFFFF;h^=h>>16
    return h/4294967296


# Traffic version 4 (mirrored in public/race.js): slipstream on the fast stretches, passes that may end in the braking
# zone, closer following. Older race configurations keep the earlier rules.
TOW=.035;TOW_RANGE=80;TOW_EASE=.125;BRAKE_ZONE=60
# Traffic version 8 (mirrored in race.js): a clearly quicker car behind another pulls out to attack even when it is still some way back,
# and the overtaking mode of the battery goes to a car within ATTACK_WINDOW seconds of the car ahead at the detection line.
CHASE_REACH=4;ATTACK_WINDOW=1;FOLLOW_BASE=.08;FOLLOW_PATIENCE=.04;FOLLOW_BOT=.12
# Traffic version 7 (mirrored in race.js): the pit lane leaves the racing line over the stretch after the pit entry and joins it
# again over the stretch before the pit exit, as it is drawn. A car in the pit lane there is on the track for the others, a car
# leaving waits where its lane begins to join the track, and two cars that still meet there touch.
def _smooth(x,a,b):
    u=min(1,max(0,(x-a)/(b-a)));return .5-.5*math.cos(math.pi*u)

def pit_ramps(P):
    return 1-(1-P['pitIn'])*60/90,P['pitOut']*40/75

def pit_side(c,P,L):
    """How far to the side of the racing line a car in the pit lane is, as drawn; None where the pit lane is beside the track."""
    f=(c['p']%L)/L;in_end,out_start=pit_ramps(P)
    if P['pitIn']<=f<in_end:w=_smooth(f,P['pitIn'],in_end)
    elif out_start<f<P['pitOut']:w=1-_smooth(f,out_start,P['pitOut'])
    else:return None
    off=P.get('off');lo=off[min(len(off)-1,int(f*len(off)))] if off else 0;half=P.get('half') or 6
    side=w*(-(half+6)-lo)+c['lane']
    return side if side+lo>-(half+1.2) else None

def traffic_plan(c,states,L,target,base,neutral,launch,personal=False,room=1e9,lim=(-99,99),top=0,v5=False,v6=False,v8=False):
    v4=top>0
    ch=c['e'].get('character') or {};attack=ch.get('aggression',50)/100;defence=ch.get('defence',50)/100;patience=ch.get('patience',50)/100;craft=max(0,min(1,c['e'].get('racecraft',.5)))
    own=c['e']['id']
    # karts are all alike and the juniors close in skill: a smaller speed edge is enough to try a pass
    KART_EAGER=.4 if c['e'].get('kart') else 1
    peers=[a for a in states if a['id']!=c['e']['id'] and not a['dnf'] and a['finish'] is None and a['pit']==c['pit']]
    def longitudinal(a):return (a['p']-c['p']+L/2)%L-L/2
    # Traffic version 5: a car far below its own pace (a bad launch, after a spin, crawling) with nobody in front of it
    # holding it up is judged by how fast it really goes, anywhere on the track, there is room to drive round it, and a
    # car close behind may pull out beside it as long as it is not overlapping it.
    def held(a):return any(b['id']!=a['id'] and 1e-6<(b['p']-a['p'])%L<25 and abs(b['lane']-a['lane'])<2.2 for b in peers)
    def slow(a):return v5 and a['v']<.6*a['kp']*base and (a['v']+3<.5*max([c['v']]+[x['v'] for x in peers]) if launch else target>a['v']+3) and not held(a)   # at the start everyone is slow: only a car far behind the others' launch counts
    def safe(lane):
        for a in peers:
            d=longitudinal(a);room=(5.8 if c['pit'] else 8)+abs(c['v']-a['v'])*.3
            if v5 and not c['pit'] and (d>5.5 and slow(a) or d<-5.5 and abs(a['lane']-lane)>=2.2):continue   # nor does a car behind that is not in the lane he moves to
            if abs(d)<room and min(c['lane'],lane)-2.2<=a['lane']<=max(c['lane'],lane)+2.2:return False
        return True
    if v4:
        tow=0
        if not c['pit'] and not neutral and not launch and base>=.7*top:
            for a in peers:
                d=longitudinal(a)
                if d>3 and d<TOW_RANGE and abs(a['lane']-c['lane'])<3.5:tow=max(tow,TOW*(1-d/TOW_RANGE))
        c['tow']=c.get('tow',0)+(tow-c.get('tow',0))*TOW_EASE
        target*=1+c['tow']
    yielding=None
    if personal and not neutral and not c['pit']:
        yielding=next((a for a in peers if a['id']==c['blue_for'] and a['p']-c['p']>L*.5 and -180<longitudinal(a)<12),None)
        if not yielding:
            approaching=sorted([a for a in peers if a['p']-c['p']>L*.5 and -140<longitudinal(a)<0 and a['v']>=c['v']-.3],key=lambda a:abs(longitudinal(a)))
            yielding=approaching[0] if approaching else None
    if personal:
        if yielding and c['blue_for']!=yielding['id']:c['yield_lane']=-2.8 if yielding['lane']>.5 else 2.8
        c['blue_for']=yielding['id'] if yielding else None
    lane=(-1.4 if c['e']['grid']%2==0 else 1.4) if launch else 0
    if c['pit']:
        lane=c.get('pit_lane',0);c['pass_id']=None
        if abs(lane-c['lane'])>.1 and not safe(lane):
            lane=c['lane']
            if c['serviced']:target=0
    elif neutral:
        c['pass_id']=None
        if not safe(lane):lane=c['lane']
    elif yielding:
        c['pass_id']=None;c['defend_id']=None;lane=c['yield_lane']
        if not safe(lane):lane=c['lane']
        target*=.82
    else:
        # Every car drives its racing line. It leaves it only to pass, and only if it judges the pass can work: the car
        # ahead is clearly slower, there is enough straight left to get by, and the side is free and inside the track.
        # How it judges is his own: a bold driver accepts less room, a patient one more, and the less racecraft he has the
        # worse his estimate. The judgement can be wrong, and then the pass fails and he drops back in line.
        reach=(45+attack*30 if personal else 60) if v4 else (30+attack*25 if personal else 45)
        if KART_EAGER<1:reach=min(reach,24)   # a kart pulls out only when it has caught up with the one ahead
        def pace(a):return a['v'] if slow(a) else a['kp']*base   # otherwise what the other car could do here, not what a car in front of it lets it do now
        def judge(a):
            crawling=slow(a);closing=target-pace(a)
            if not (base>30 or crawling) or closing<=((.6-.3*attack*craft+.15*patience if personal else .3) if v4 else (1.2-.5*attack*craft+.2*patience if personal else .4))*KART_EAGER:return False
            needed=(longitudinal(a)+(5 if v4 else 14))*target/closing;error=(hash01(own+'>'+a['id']+':'+str(math.floor(c['p']/L)))-.5)*1.2*(1-craft)
            limit=(room+BRAKE_ZONE if room>0 else 0) if v4 else room
            return needed*KART_EAGER*(1.15-.5*(attack-.5)-.2*(patience-.5))*(1+error)<=(max(limit,60) if crawling else limit)*(CHASE_REACH if v8 else 1)
        passed=next((a for a in peers if a['id']==c['pass_id']),None)
        if passed:
            d=longitudinal(passed)
            if d<=-10:
                # clear of that car: if the next one ahead looks passable too, he goes on without returning to the line
                cands=sorted([a for a in peers if a['id']!=passed['id'] and 0<longitudinal(a)<reach+15 and abs(a['lane']-c['pass_lane'])>=2.4],key=lambda a:(round(longitudinal(a)*1e6),a['id']))
                nxt=cands[0] if cands else None
                if personal and nxt and judge(nxt) and safe(c['pass_lane']):c['pass_id']=nxt['id'];lane=c['pass_lane']
                else:c['pass_id']=None
            # carry on while level or behind the other car and still quicker than it; if not, back to the line
            elif abs(d)<70 and (d<6 or target>pace(passed)+(-.5 if KART_EAGER<1 else .2)):lane=c['pass_lane']
            else:c['pass_id']=None
        if not c['pass_id']:
            obstruction=sorted([a for a in peers if 0<longitudinal(a)<reach and abs(a['lane']-c['lane'])<2.2],key=lambda a:(round(longitudinal(a)*1e6),a['id']))
            ahead=obstruction[0] if obstruction else None
            if ahead and judge(ahead):
                preferred=-ahead['yield_lane'] if personal and ahead.get('blue_for')==c['e']['id'] else c['lane']
                choices=sorted([v for v in (-2.8,2.8) if lim[0]<=v<=lim[1]],key=(lambda v:(-round(lim[1]-v if v>0 else v-lim[0],1),abs(v-preferred))) if KART_EAGER<1 else (lambda v:abs(v-preferred)))   # a kart takes the side with more free track
                choice=next((v for v in choices if abs(v-ahead['lane'])>=2.4 and safe(v)),None)
                if choice is not None:c['pass_id']=ahead['id'];c['pass_lane']=choice;lane=choice
        # A car that is being chased keeps to its line: it neither gives way nor moves across to block.
        # Back to the line is always allowed; a car only holds its lane when the lane it wants is blocked.
        if lane!=0 and not safe(lane):lane=c['lane']
        elif v6 and c.get('merging') and not safe(lane):lane=c['lane']   # a car out of the pit lane joins the line only beside free track
    lane=max(lim[0],min(lim[1],lane))
    step=.45 if c['pit'] and c.get('pit_lane') is not None else .15       # a car turns into its box and back into the lane quickly
    lane=c['lane']+max(-step,min(step,(lane-c['lane'])*DT*(5 if step>.2 else 1.4)))
    ahead=None;gap=1e9
    for a in peers:
        d=(a['p']-c['p'])%L
        if 1e-6<d<L-1e-6 and d<gap and ((neutral and not c['pit']) or min(abs(a['lane']-c['lane']),abs(a['lane']-lane))<2.2):ahead=a;gap=d
    if ahead and v6:
        keep=(12 if neutral and not c['pit'] else 6)+c['v']*((FOLLOW_BASE+FOLLOW_PATIENCE*patience if personal else FOLLOW_BOT) if v8 else (.12+.12*patience if personal else .2));room=gap-keep
        closing=ahead['v']+(room-max(0,c['v']-ahead['v'])*.8)*.7
        target=min(target,max(0,max(closing,ahead['v']) if room>=0 else ahead['v']+room*.3))
    elif ahead:
        desired=(12 if neutral and not c['pit'] else 6)+c['v']*((.12+.12*patience if personal else .2) if v4 else (.25+.2*patience if personal else .35))+max(0,c['v']-ahead['v'])*.8
        target=min(target,max(0,ahead['v']+(gap-desired)*.7))
    return dict(lane=lane,ahead=ahead,gap=gap,target=target)

def react_tyre(c,e,lap,wn,wa):
    """A computer driver changing his plan while he drives (mirrored in public/race.js): rain that came or went, or tyres worn out.
    The better the driver, the sooner he sees it. Returns the tyre to stop for, or None to stay out."""
    comp=c['compound'];need='W' if wa>1.1 else 'I' if wa>.15 else None;want=None
    if comp in 'SMH':
        want=need
    elif comp=='I':
        want='M' if wn<.05 and wa<.05 else None
    elif wa<.8:
        want='M' if wn<.05 and wa<.05 else 'I'
    if want:
        mis=c.get('mis')
        if not mis or mis[0]!=want:mis=c['mis']=(want,lap)
        delay=0 if e['racecraft']>=.66 else 1 if e['racecraft']>=.5 else 2
        return want if lap-mis[1]>=delay else None
    c['mis']=None
    if c['wear']>.8:return need or (comp if comp in 'IW' else 'H' if comp!='H' else 'M')
    return None


def ai_strategy(rnd,laps,ai_start,pit_tyre):
    """The starting tyre and the stops a computer driver plans for a full-distance race: always two different compounds."""
    if ai_start:          # a damp or wet race: one stop, to the tyre for the conditions
        return ai_start,[dict(lap=round(laps*rnd.uniform(.35,.55)),tyre=pit_tyre)]
    pick=rnd.random()
    if pick<.45:return 'M',[dict(lap=round(laps*rnd.uniform(.34,.44)),tyre='H')]
    if pick<.70:return 'S',[dict(lap=round(laps*rnd.uniform(.17,.23)),tyre='M'),dict(lap=round(laps*rnd.uniform(.50,.60)),tyre='H')]
    return 'H',[dict(lap=round(laps*rnd.uniform(.50,.58)),tyre='M')]


crew = None


def bind(crew_module, rules=None):
    """The pit crew model, shared with the garage so that one set of formulas prices every stop."""
    global crew, driver_rules
    crew = crew_module
    driver_rules = rules or crew_module.D["training_rules"]


def skill_speed(e, base, upcoming, water, t, distance, length, fatigue):
    """Local, observable driver effects; legacy saved entries retain their original model."""
    sk=e.get('driver_skills')
    if not sk:return 1.0
    bend=max(0,min(1,(65-base)/45))
    braking=1 if upcoming<base-2 else 0
    variation=.5+.5*math.sin(t*.7+e['grid'])
    lapse=max(0,math.sin((t+e['grid']*1.37)*.33))**16
    factor=(1+.18*(sk['cornering']-.5)*bend)*(1+.14*(sk['braking']-.5)*braking)
    factor*=1-.04*(1-sk['consistency'])*variation
    factor*=1-.18*(1-sk['focus'])*lapse
    factor*=1-.10*min(1,water/.6)*(1-sk['wet'])
    factor*=1-.015*(1-sk['feedback'])*math.exp(-max(0,distance)/(length*3))
    factor*=1-.08*fatigue*(1-sk['fitness'])
    return factor


# What it takes the crew to fit one spare part, in seconds (mirrored in public/race.js and public/sim.js).
SWAP_SECONDS={'frontWing':4,'rearWing':4,'floor':10,'suspension':10,'brakes':8,'battery':8,'engine':15,'gearbox':15}


def service_seconds(service):
    return sum(SWAP_SECONDS.get(part,10) for part in (service or {}))


def pit_duration(e,stops,tyres,wing,service=None):
    """How long a car stands in its box: the stop of the crew it has, fixed in advance for every stop it can make.
    A long stop (`service`: parts swapped for spares) is the tyre stop, or a short one, plus the work on every part."""
    table=e.get('pit_times')
    if service:
        if not table:return (2.8 if tyres else .8)+service_seconds(service)
        row=table[min(stops,len(table)-1)]
        return (row['tyre'] if tyres else .8)+service_seconds(service)
    if not table:return (2.8 if tyres else .8)+(6 if wing else 0)
    row=table[min(stops,len(table)-1)]
    return row['both'] if tyres and wing else row['tyre'] if tyres else row['repair']


def config(cars,meta,directory):
    """`cars` are the team's entries: dicts with key, view (the driver row of that car and driver), setup, compound,
    tyre_set and crew ({position: profile}). The rivals come from meta['roster']."""
    rnd=random.Random(meta['seed'])
    profile=meta.get('profile')
    if not profile:
        with open(os.path.join(directory,'public','race-profile.json')) as f:profile=json.load(f)
    laps=int(meta.get('laps',12));race_m=laps*profile['length']
    long_race=race_m>60000
    # A full-distance race: the fuel is loaded for it (and burns more slowly than in a short test), tyres last a
    # realistic part of the race, so that stops are needed, and the computer drivers plan them.
    fuel_rate,fuel_k=(.00033,.0004) if long_race else (.00055,.0007)
    wear_scale=min(1.0,63000/(.4*race_m))
    fuel_load=round(race_m*fuel_rate*1.03+1.5,1)
    weather=meta.get('weather') or dict(w0=0,w1=0)
    curve=weather.get('curve')
    est_span=laps*68*meta.get('pace',1)*1.08
    # a race on a drying track: the computer drivers start on what the track is at the lights and stop for what it is half way
    wet=curve[0] if curve else max(weather['w0'],weather['w1'])
    wet_pit=water_at(dict(lights=0,weather=dict(curve=curve,cstep=weather.get('cstep'))),est_span*.45) if curve else wet
    sets={t['id']:round(sum(t['wear'])/4,4) for car in cars for t in car['tyres']}
    ai_start='W' if wet>1.1 else 'I' if wet>.15 else None
    pit_tyre='W' if wet_pit>1.1 else 'I' if wet_pit>.15 else 'H'
    grid={r['id']:i for i,r in enumerate(meta['grid'])}
    total=len(cars)+len(meta['roster'])
    entries=[]
    rows=[dict(car,mine=True) for car in cars]+[dict(row,mine=False) for row in meta['roster']]
    teams=[]
    for row in rows:
        mine=row['mine']
        if mine:
            d=row['view'];setup=row['setup'];skills=d['skills'];car_level=d['car_level'];name=d['name'];ident=row['key'];character=d.get('character',{});col=0
        else:
            skills=row['skills'];car_level=row['car'];name=row['name'];ident=row['id'];character=row.get('character') or {};col=row['col']
        skills={k:driver_rules.effective_skill(v) for k,v in skills.items()}
        mean=skills['pace']
        energy=d['energy'] if mine else 100
        target=68-.24*(mean-50)-.12*(car_level-20)
        if mine:
            wear = [value for part, value in d['parts'].items() if part != 'battery' or meta.get('ers_version') != 2]
            target *= 1 + sum(wear) / max(1, len(wear)) * .07
            target/=1+d.get('car_mods',{}).get('pace',0)
            target*=1+abs(setup['frontWing']-setup['rearWing'])*.002+(3-setup['engine'])*.007
        if mine:start,plan,pit_lap=row['compound'],None,0
        elif long_race:start,plan=ai_strategy(rnd,laps,ai_start,pit_tyre);pit_lap=0
        else:start,plan=(ai_start or rnd.choice(['S','M'])),None;pit_lap=rnd.randint(4,7)
        crew_levels=crew.levels(row['crew'] if mine else {p:m for p,m in (row.get('crew') or {}).items()})
        pit_times=crew.stop_table(crew_levels,f"stops:{meta['seed']}:{ident}")
        team=row.get('team') or ident if not mine else 'mine'
        if team not in teams:teams.append(team)
        entries.append(dict(name_identity=d.get('name_identity') if mine else row.get('name_identity'),team=team,box_off=(min(9,teams.index(team))-5)*BOX_SPACING,livery=row.get('livery',{}) if mine else {},mine=mine,car_level=car_level,character=dict(character),racecraft=(skills['cornering']+skills['reflexes']+skills['composure'])/300,id=ident,name=name,col=col,grid=grid.get(ident,total-1),target=round(target*meta.get('pace',1),6),
                            care=skills['tyreCare']/100,reaction=driver_rules.start_delay(row['view']['skills']['reaction'] if mine else row['skills']['reaction'],energy),
                            driver_skills={k:v/100 for k,v in skills.items()},
                            compound=start,pit_tyre=pit_tyre,pit_plan=plan,wear0=sets.get((row.get('tyre_set') or {}).get('id'),0) if mine else 0,fuel=fuel_load if long_race else (setup['fuel'] if mine else 30),
                            front_wing_wear=d['parts'].get('frontWing',0) if mine else 0,parts=dict(d['parts']) if mine else {},energy=energy,energy_cost=driver_rules.driving_energy(meta.get('energy_base',meta.get('energy',30)),row['view']['skills']['fitness'] if mine else row['skills']['fitness']),pit_lap=pit_lap,
                            pit_times=pit_times,pit_typical=crew.typical(crew_levels)))
        if mine:
            # Each car keeps its own sets: a set taken off can go back on later with the wear it came off with.
            mods = d.get('car_mods', {}).get('sim', {})
            entries[-1]['ers_design'] = {key: mods.get(key, 1) for key in ('ersK', 'ersPK')}
            own={t['id']:round(sum(t['wear'])/4,4) for t in row.get('tyres') or []}
            if own:entries[-1].update(set0=(row.get('tyre_set') or {}).get('id'),sets=own,wear0=own.get((row.get('tyre_set') or {}).get('id'),entries[-1]['wear0']))
    # Recoveries take 2–3 minutes of simulated race time, often multiple slow laps.
    incidents=[]
    rivals=[e for e in entries if not e['mine']]
    est_lap=68*meta.get('pace',1)*1.08
    return dict(pit_boxes=True,traffic_version=8,chase_from=0,traffic_from=0,character_from=0,passing_from=0,slow_from=0,merge_from=0,pit_from=0,interpolate_speed=True,entries=entries,incidents=incidents,seed=meta['seed'],profile=profile,laps=laps,lights=6,weather=dict(w0=weather['w0'],w1=weather['w1'],curve=curve,cstep=weather.get('cstep') or 60,span=laps*est_lap),wet=wet>.3,tyre_sets=sets,
                fuel_rate=fuel_rate,fuel_k=fuel_k,wear_scale=round(wear_scale,5),max_time=round(laps*est_lap*2+900))


def tyre_rule_met(used):
    """The tyre rule of a race: two different dry compounds must be used, unless rain tyres (intermediate or wet) are used.
    A car that finishes without it is disqualified."""
    u=set(used)
    return 'I' in u or 'W' in u or len([x for x in 'SMH' if x in u])>=2


class Race:
    def __init__(self,cfg,commands=()):
        self.cfg=cfg;self.commands=list(commands);self.command_index=0
        self.t=0;self.sc_until=0;self.safety_cars=[];self.triggered=set();self.done=False
        self.events=[];self.contact_damage={};self.rolled=set();self.flag='green';self.sc_ref=0;self.red_at=0;self.restart_p=0;self.tow_free_at=0;self.extra=0;self.red_flags=[]
        self.cars=[];self.laps_by={e['id']:[] for e in cfg['entries'] if e.get('mine')}
        self.length=cfg['profile']['length']
        self.ers = bool(cfg.get('ers') and not cfg.get('kart'))
        self.profile_top = max(cfg['profile']['speeds'])
        self.ers_lines = cfg.get('ers_lines') if self.ers and cfg.get('ers_version') == 2 else None
        for e in cfg['entries']:
            self.cars.append(dict(e=e,parts=dict(e.get('parts') or {}),p=-8-e['grid']*7,v=0,lane=-1.4 if e['grid']%2==0 else 1.4,pass_id=None,pass_lane=0,blue_for=None,yield_lane=0,defend_id=None,defend_lane=0,compound=e['compound'],wear=e.get('wear0',0),request_set=None,request_tyres=True,request_wing=False,wing=e.get('front_wing_wear',0),wing_stops=[],
                                  fuel=e['fuel'],pit=False,box=None,stop_until=0,serviced=False,request=None,stops=0,used=[e['compound']],
                                  hold=None,clear_at=None,pen_due=0,stop_pen=0,stall_until=0,dnf=None,finish=None,penalty=0,lap_start=cfg['lights'],sector_start=cfg['lights'],sectors=[],lap_pit=False,mode=None,laps=0))
        for c in self.cars:
            if c['e'].get('sets') is not None:c['sets']=dict(c['e']['sets']);c['set_id']=c['e'].get('set0')
            if self.ers_lines:
                fit_race_ers(c, c['e'].get('ers_design', {}))
                c.update(ers_push=True, ers_overtake=False, ers_spent=0, ers_harvested=0, ers_budget=4.2,
                         ers_kw=0, ers_state='idle', ers_detection=None, ers_last=None)
            elif self.ers:
                fit_ers(c, c['e'].get('ers_design', {}), .25)
                c.update(ers_push=False, ers_overtake=False, ers_spent=0, ers_line=None)
        self.by_id={c['e']['id']:c for c in self.cars}
    def order(self):
        return sorted(self.cars,key=lambda c:(bool(c['dnf']),c['finish'] is None,(c['finish'] or 0)+c['penalty'] if c['finish'] else -c['p'],c['e']['id']))
    def crash_chance(self,c,L):
        """The chance that one of the team's own cars crashes on the lap it is starting: what the parts have worn to by now
        (they wear as the race goes) and how tired the driver is. Changing a part at the box lowers it from then on."""
        cfg=self.cfg;e=c['e'];rates=cfg['wear_rates'];km=c['p']/1000.0/cfg['wear_km']
        worst=max([min(1.0,c['parts'].get(k,0)+r*km) for k,r in rates.items()] or [0])
        total=.03+worst*.04+(1-e.get('energy',100)/100)*.10          # over the stretch of the race in which crashes can happen
        window=max(1,int(cfg['laps']*7/12+.5))
        return 1-(1-total)**(1/window)

    def rival_chance(self,e):
        """The same for the computer's cars: what the driver is good at and how good the car is, over the stretch of the race in which crashes happen."""
        sk=e['driver_skills'];s=(sk['focus']+sk['composure']+sk['consistency']+sk['cornering'])/4
        total=.015+.05*(1-s)+.02*(1-min(1,e.get('car_level',20)/50))
        window=max(1,int(self.cfg['laps']*7/12+.5))
        return 1-(1-total)**(1/window)

    def roll_crashes(self,t,L):
        cfg=self.cfg
        if 'wear_rates' not in cfg:return                          # a race configured before crashes were rolled lap by lap
        if self.flag!='green':                                      # no new crash while the track is neutral
            for c in self.cars:c['crash_at']=None
            return
        for c in self.cars:
            e=c['e']
            if c['dnf'] or c['finish'] is not None:continue
            if c.get('crash_at') is not None:
                if c['p']>=c['crash_at']:
                    c['crash_at']=None;self.crash_car(c,t,L)
                    if self.flag!='green':break
                continue
            lap=math.floor(c['p']/L)
            if lap<1 or lap<=c.get('risk_lap',0):continue
            c['risk_lap']=lap
            if not cfg['laps']*3/12<=lap<=cfg['laps']*10/12:continue
            chance=self.crash_chance(c,L) if e.get('mine') else self.rival_chance(e)
            if hash01(f"{cfg['seed']}:crash:{e['id']}:{lap}")<chance:   # it happens somewhere on this lap
                c['crash_at']=(lap+.04+.9*hash01(f"{cfg['seed']}:crashat:{e['id']}:{lap}"))*L

    def contact_chance(self,a,d,t):
        """The chance that a pass ends in contact when two cars are alongside: how well the attacker judges it (racecraft, nerve, how bold he is
        and how tired), how quickly the defender reacts, and how wet the track is."""
        ea=a['e'];ska=ea.get('driver_skills') or {};skd=d['e'].get('driver_skills') or {}
        attack=(ea.get('character') or {}).get('aggression',50)/100;craft=max(0,min(1,ea.get('racecraft',.5)))
        water=water_at(self.cfg,t)
        rain=.012*min(1,water/3)                                      # the more water on the track, the more likely
        # dry tyres in the wet (the attacker's and, less, the defender's) and wet tyres on a dry track slide much more
        wrong=(.02*min(1,water/1.5) if a['compound'] in 'SMH' and water>.3 else 0)+(.01*min(1,water/1.5) if d['compound'] in 'SMH' and water>.3 else 0)+(.005 if a['compound'] in 'IW' and water<.05 else 0)
        return .004+.03*(1-craft)*(.4+attack)+.02*(1-ska.get('composure',.5))+.012*(1-skd.get('reflexes',.5))+rain+wrong+.02*(1-ea.get('energy',100)/100)

    def exit_clear(self,c,exit,L,join=False):
        """The end of the pit lane is clear when no car on the track is within two seconds of it or just past it.
        Traffic version 7 (join): seen from where the lane starts to join the track, the car needs a little longer to get there."""
        for o in self.cars:
            if o is c or o['pit'] or o['dnf'] or o['finish'] is not None:continue
            d=(o['p']-exit+L/2)%L-L/2
            if (-(o['v']*2.5+20)<d<15) if join else (-(o['v']*2+12)<d<10):return False
        return True

    def check_contacts(self,t,L):
        if 'wear_rates' not in self.cfg or self.flag!='green':return
        # a car joining from the pit lane that is still on top of another car touches it (no roll whether it happens)
        for a in self.cars:
            if not a.get('merging') or a['dnf'] or a['finish'] is not None or a['pit']:continue
            for d in self.cars:
                if d is a or d['dnf'] or d['finish'] is not None or d['pit']:continue
                if abs((d['p']-a['p']+L/2)%L-L/2)>=4.5 or abs(d['lane']-a['lane'])>=1.8:continue
                key=f"{a['e']['id']}>{d['e']['id']}:merge:{math.floor(a['p']/L)}"
                if key in self.rolled:continue
                self.rolled.add(key);a['merging']=False;self.contact(a,d,key,t,L)
                if self.flag!='green':return
                break
        # traffic version 7: the same for a car in the pit lane where the lane runs on the track
        if self.cfg.get('traffic_version',0)>=7 and t>self.cfg.get('pit_from',0)+.00001:
            for a in self.cars:
                if not a['pit'] or a['dnf'] or a['finish'] is not None:continue
                side=pit_side(a,self.cfg['profile'],L)
                if side is None:continue
                for d in self.cars:
                    if d is a or d['dnf'] or d['finish'] is not None or d['pit']:continue
                    if abs((d['p']-a['p']+L/2)%L-L/2)>=4.5 or abs(d['lane']-side)>=1.8:continue
                    key=f"{a['e']['id']}>{d['e']['id']}:pitlane:{math.floor(a['p']/L)}"
                    if key in self.rolled:continue
                    self.rolled.add(key);self.contact(a,d,key,t,L)
                    if self.flag!='green':return
                    break
        for a in self.cars:
            if a['dnf'] or a['finish'] is not None or a['pit'] or not a.get('pass_id'):continue
            d=self.by_id.get(a['pass_id'])
            if not d or d['dnf'] or d['finish'] is not None or d['pit']:continue
            if abs((d['p']-a['p']+L/2)%L-L/2)>7:continue                 # not alongside
            key=f"{a['e']['id']}>{d['e']['id']}:{math.floor(a['p']/L)}"
            if key in self.rolled:continue
            self.rolled.add(key)
            if hash01(f"{self.cfg['seed']}:contact:{key}")<self.contact_chance(a,d,t):
                self.contact(a,d,key,t,L)
                if self.flag!='green':break

    def contact(self,a,d,key,t,L):
        """Two cars touch. How hard is rolled; so is who is to blame: usually the one who attacked, sometimes the one who closed the door."""
        seed=self.cfg['seed'];u=hash01(f"{seed}:tier:{key}");tier='touch' if u<.62 else 'spin' if u<.90 else 'crash'
        guilty,victim=(a,d) if hash01(f"{seed}:fault:{key}")<.72 else (d,a)
        self.events.append(dict(t=round(t,2),type='contact',id=guilty['e']['id'],other=victim['e']['id'],tier=tier))
        hit=.08 if tier=='touch' else .12
        for x in (a,d):
            x['wing']=min(1,x['wing']+hit)
            if x['e'].get('mine'):self.contact_damage[x['e']['id']]=round(self.contact_damage.get(x['e']['id'],0)+hit,4)
        if tier=='touch':
            a['v']*=.9;d['v']*=.9;self.penalise(guilty,5,victim,t)
        elif tier=='spin':
            victim['v']=0;victim['stall_until']=t+6;guilty['v']*=.8;self.penalise(guilty,10,victim,t)
        else:
            self.crash_car(victim,t,L)
            if hash01(f"{seed}:both:{key}")<.5:self.crash_car(guilty,t,L)
            else:self.penalise(guilty,10,victim,t)

    def penalise(self,c,seconds,other,t):
        """A time penalty: served in the next stop, which is that much longer, or added to the finishing time."""
        c['pen_due']+=seconds
        self.events.append(dict(t=round(t,2),type='penalty',id=c['e']['id'],other=other['e']['id'],secs=seconds))

    def crash_car(self,c,t,L):
        """The car stops where it is; the truck is on its way. The track is neutral until the last car is off it."""
        c['dnf']='crash';c['v']=0
        delta=(c['p']-self.cfg['profile']['pitBox']*L)%L;distance=min(delta,L-delta)
        clear=round(max(t+TOW_DISPATCH,self.tow_free_at)+2*distance/TOW_SPEED+TOW_HOOK,3)
        self.extra+=clear-t;self.tow_free_at=clear;c['clear_at']=clear
        self.sc_until=max(self.sc_until,clear);self.safety_cars.append(dict(t=t,end=clear,id=c['e']['id']))
        if self.flag=='green':
            self.flag='sc';runners=[x['p'] for x in self.cars if not x['dnf'] and x['finish'] is None]
            self.sc_ref=max(runners) if runners else c['p']
            # The lap the leader is on does not count. The two laps after it do, and the field comes in at the pit entry of the
            # second one, before it crosses the line again, if the track is still not clear by then.
            self.red_at=(math.floor(self.sc_ref/L)+2)*L+self.cfg['profile']['pitIn']*L

    def update_flag(self,t,L):
        f=self.flag
        if f=='green':return
        runners=[c for c in self.cars if not c['dnf'] and c['finish'] is None]
        lead=max((c['p'] for c in runners),default=0)
        if f=='sc':
            if t>=self.sc_until:self.flag='green'
            elif lead>=self.red_at:self.start_red(t,L)          # two laps behind the safety car and the track is still not clear
        elif f=='red':
            if t>=self.sc_until:self.start_restart(L,lead)
        elif f=='restart':
            if lead>=self.restart_p:self.flag='green'

    def start_red(self,t,L):
        self.flag='red';self.red_flags.append(round(t,2));box=self.cfg['profile']['pitBox']*L
        for c in self.cars:
            if c['dnf'] or c['finish'] is not None:continue
            c['hold']=box+L*math.ceil((c['p']+25-box)/L)           # the pit lane ahead of it, where it waits
            c['pit']=False;c['box']=None;c['serviced']=False;c['stop_until']=0;c['lap_pit']=True;c['released']=False

    def start_restart(self,L,lead):
        self.flag='restart';self.restart_p=(math.floor(lead/L)+1)*L
        if self.restart_p<lead+20:self.restart_p+=L
        for c in self.cars:c['hold']=None

    def update_mode(self,c,snapshot,old,L,neutral):
        """Pushing ends when the battery is spent, saving when a car is close behind (under a second). Both depend on the
        race state only, so the browser's copy (race.js updateMode) ends them at the same step."""
        if c['mode']=='push':
            if c['ers_charge']<MODE_PUSH_EMPTY*c['ers_capacity']:c['mode']=None
            return
        if c['mode']!='save' or neutral or c['pit']:return
        for a in snapshot.values():
            if a['id']==c['e']['id'] or a['dnf'] or a['finish'] is not None or a['pit']:continue
            d=(old-a['p'])%L
            if 0<d<max(c['v'],15)*MODE_THREAT_SECONDS:
                c['mode']=None;return

    def step(self):
        if self.done:return
        self.t=round(self.t+DT,4);t=self.t;L=self.length;P=self.cfg['profile']
        while self.command_index<len(self.commands) and self.commands[self.command_index]['t']<=t+.00001:
            cmd=self.commands[self.command_index];self.command_index+=1
            player=self.by_id.get(cmd.get('car') or 'player')
            if not player or not player['e'].get('mine'):continue
            # the driver's manual mode (push / save / auto): takes hold at once, see update_mode
            if 'mode' in cmd:
                if self.ers_lines and not player['dnf'] and player['finish'] is None:player['mode']=cmd['mode'] if cmd['mode'] in ('push','save') else None
                continue
            if cmd.get('retire') is True:
                player['retire_requested']=True
                player['request']=player['compound']
                player['request_pass']=False
                continue
            if cmd.get('cancel') is True:
                # a call to the box taken back before the car has turned into the pit lane
                if not player['pit'] and not player.get('retire_requested'):
                    player['request']=None;player['request_pass']=False;player['request_set']=None;player['request_tyres']=True;player['request_wing']=False;player['request_wing_unit']=None;player['request_service']={}
                continue
            player['request']=cmd.get('compound') or player['compound'];player['request_pass']=cmd.get('pass') is True;player['request_set']=cmd.get('set');player['request_tyres']=bool(cmd.get('compound'));player['request_wing']=cmd.get('wing') is True;player['request_wing_unit']=cmd.get('wing_unit');player['request_service']=cmd.get('service') or {}
        for i,event in enumerate(self.cfg['incidents']):
            if i in self.triggered:continue
            c=next(c for c in self.cars if c['e']['id']==event['id'])
            if c['p']>=event['distance']*L and not c['finish'] and c['dnf']!='retired':
                self.triggered.add(i);c['dnf']='crash';c['v']=0
                end=t+event['clearance'];self.sc_until=max(self.sc_until,end)
                self.safety_cars.append(dict(t=t,end=end,id=event['id']))
        self.roll_crashes(t,L)
        self.update_flag(t,L)
        self.check_contacts(t,L)
        running=[x for x in self.cars if not x['dnf'] and x['finish'] is None]
        self.leader=max(running,key=lambda x:(round(x['p']*1e6),-x['e']['grid']))['e']['id'] if running else None
        modern=self.cfg.get('traffic_version',0)>=2 and t>self.cfg.get('traffic_from',0)+.00001
        # traffic version 4: slipstream and closer racing, and a car already in the fast lane of the pit lane no longer waits
        v4=self.cfg.get('traffic_version',0)>=4 and t>self.cfg.get('passing_from',0)+.00001
        v5=self.cfg.get('traffic_version',0)>=5 and t>self.cfg.get('slow_from',0)+.00001
        v6=self.cfg.get('traffic_version',0)>=6 and t>self.cfg.get('merge_from',0)+.00001
        v7=self.cfg.get('traffic_version',0)>=7 and t>self.cfg.get('pit_from',0)+.00001
        v8=self.cfg.get('traffic_version',0)>=8 and t>self.cfg.get('chase_from',0)+.00001
        neutral=t<self.sc_until or self.flag!='green'
        boxes=bool(self.cfg.get('pit_boxes'))
        ordered=sorted(self.cars,key=lambda c:(-round(c['p']*1e6),c['e']['grid']))
        snapshot={c['e']['id']:dict(id=c['e']['id'],blue_for=c['blue_for'],yield_lane=c['yield_lane'],p=c['p'],v=c['v'],kp=c.get('kp',1),lane=c['lane'],pit=c['pit'],dnf=c['dnf'],finish=c['finish']) for c in self.cars}
        peers = list(snapshot.values())
        # traffic version 7: what the cars on the track see of a car where the pit lane runs on the track, at the place it is drawn
        on_track=None
        if v7:
            on_track=[]
            for a in peers:
                side=pit_side(self.by_id[a['id']],P,L) if a['pit'] and not a['dnf'] and a['finish'] is None else None
                on_track.append(a if side is None else dict(a,pit=False,lane=side))
        ers_crossings = []
        ers_activations = []
        for c in ordered:
            e=c['e'];old=c['p']
            if self.ers_lines:
                c['ers_kw']=0;c['ers_state']='idle'
                if neutral or c['pit'] or c['dnf']:
                    c['ers_overtake']=False;c['ers_detection']=None
                elif t<c['stall_until']:c['ers_overtake']=False
            if c['dnf'] or c['finish'] is not None or t<self.cfg['lights']+e['reaction']:continue
            if t<c['stall_until']:c['v']=0;continue                  # spun and facing the wrong way for a few seconds
            lap=max(0,int(old/L));frac=(old%L)/L
            if not e.get('mine'):
                plan=e.get('pit_plan')                                # the stops a computer driver has planned: the lap and the tyre for each
                if plan:
                    wn=water_at(self.cfg,t);wa=water_at(self.cfg,t+e['target']*.6)
                    if c['stops']<len(plan) and lap>=plan[c['stops']]['lap']:
                        # the tyre planned before the start gives way to what the track wants now
                        tyre=plan[c['stops']]['tyre'];need='W' if wa>1.1 else 'I' if wa>.15 else None
                        c['request']=need or ('M' if tyre in 'IW' else tyre)
                    elif not c['request'] and not c['pit'] and lap>=c.get('react_from',0) and c['stops']<3 and lap<self.cfg['laps']-2:
                        want=react_tyre(c,e,lap,wn,wa)
                        if want:c['request']=want;c['react_from']=lap+3;c['mis']=None
                elif e['pit_lap'] and lap>=e['pit_lap'] and c['stops']==0:c['request']=e.get('pit_tyre','H')
            # traffic version 6: two cars going in at the same time line up one behind the other before the pit entry
            alongside=None
            if v6 and c['request'] and not c['pit'] and P['pitIn']-.03<=frac<P['pitIn']+.025:
                for o in self.cars:
                    if o is c or o['dnf'] or o['finish'] is not None or not (o['pit'] or o['request']):continue
                    d=(o['p']-old+L/2)%L-L/2
                    if -1e-6<d<7 and abs(o['lane']-c['lane'])<2.4 and (o['pit'] or d>1e-6 or o['e']['grid']<e['grid']):alongside=o;break
            # traffic version 7: nor does it turn in across a car going by on the pit side; it lifts and lets that car through
            crossing=None
            if v7 and not alongside and c['request'] and not c['pit'] and P['pitIn']-.03<=frac<P['pitIn']+.025:
                for o in self.cars:
                    if o is not c and not o['dnf'] and o['finish'] is None and not o['pit'] and o['lane']<c['lane']-1.5 and abs((o['p']-old+L/2)%L-L/2)<8:crossing=o;break
            if c['request'] and not c['pit'] and frac>=P['pitIn'] and frac<P['pitIn']+.025 and old>0 and not alongside and not crossing:
                c['pit']=True;c['box']=math.floor(old/L)*L+P['pitBox']*L+(e.get('box_off',0) if boxes else 0);c['serviced']=bool(c.get('request_pass'));c['pass_through']=bool(c.get('request_pass'));c['request_pass']=False;c['lap_pit']=True
                if c['pass_through']:c['request']=None
                if boxes:c['exit']=(math.floor(old/L)+1+P['pitOut'])*L;c['ready_at']=None
            if c['pit'] and c['serviced'] and old>=(c['exit'] if c.get('exit') is not None else c['box']+(1-P['pitBox']+P['pitOut'])*L) and (not v6 or v7 or self.exit_clear(c,c['exit'] if c.get('exit') is not None else c['box']+(1-P['pitBox']+P['pitOut'])*L,L)):
                c['pit']=False;c['box']=None;c['serviced']=False;c['exit']=None;c['ready_at']=None;c['pass_through']=False;c['released']=False
                if v6:c['merging']=True
            if c.get('mode'):self.update_mode(c,snapshot,old,L,neutral)
            grip,wear_rate=TYRES[c['compound']]
            base=profile_speed(P['speeds'], frac, self.cfg.get('interpolate_speed'))
            target=base*65/e['target']*grip*(1+.012*(1-math.exp(-t/540))*max(0,1-water_at(self.cfg,t)/.5))*water_factor(c['compound'],water_at(self.cfg,t))*(1-.08*c['wear']**2-.27*c['wear']**6)*(1-c['fuel']*self.cfg.get('fuel_k',.0007))
            fatigue=1-max(0,e.get('energy',100)-e.get('energy_cost',0)*min(1,max(0,old)/(self.cfg['laps']*L)))/100
            target*=(1-.08*fatigue)*(1+.08*(e.get('front_wing_wear',0)-c['wing']))
            upcoming=profile_speed(P['speeds'], (frac+.012)%1, self.cfg.get('interpolate_speed'))
            target*=skill_speed(e,base,upcoming,water_at(self.cfg,t),t,old,L,fatigue)
            if c.get('mode')=='save':target*=SAVE_PACE
            if neutral and (self.flag=='green' or c['e']['id']==self.leader):target=min(target,SC_SPEED)   # only the leader sets the pace; the others close up on the car ahead
            if alongside:target=min(target,max(0,alongside['v']-3))
            if crossing:target=min(target,max(0,crossing['v']-3))
            if self.flag=='red' and c['hold'] is not None:target=min(target,22.22,math.sqrt(2*9*max(0,c['hold']-old)))
            if c['pit'] and v7:
                in_end,out_start=pit_ramps(P)
                if c['serviced']:
                    # the car waits where its lane starts to join the track until nobody is about to come by there, then
                    # leaves the speed limit behind and joins the track
                    hold=(c['exit'] if c.get('exit') is not None else c['box']+(1-P['pitBox']+P['pitOut'])*L)-(P['pitOut']-out_start)*L
                    if not c.get('released') and hold-old<60:
                        if not self.exit_clear(c,hold,L,True):target=min(target,22.22,math.sqrt(2*9*max(0,hold-3-old)))
                        elif old>=hold-3:c['released']=True
                    if not c.get('released'):target=min(target,22.22)
                # on the way in the car brakes down to the speed limit by where the pit lane leaves the track
                else:target=min(target,math.sqrt(22.22**2+2*9*(in_end-frac)*L) if P['pitIn']<=frac<in_end else 22.22)
            if c['pit']:
                if not v7:target=min(target,22.22)
                if v6 and not v7 and c['serviced']:
                    ex=c['exit'] if c.get('exit') is not None else c['box']+(1-P['pitBox']+P['pitOut'])*L
                    if ex-old<50 and not self.exit_clear(c,ex,L):target=min(target,math.sqrt(2*9*max(0,ex-3-old)))
                busy=boxes and any(o is not c and o['pit'] and not o['dnf'] and o['finish'] is None and not o.get('pass_through') and o['box'] is not None and abs((o['box']-c['box']+L/2)%L-L/2)<1 and
                    (o['stop_until']>0 or o['serviced'] and o['p']<o['box']+12 or not o['serviced'] and (o['p']-o['box']>old-c['box']+.001 or abs(o['p']-o['box']-(old-c['box']))<.001 and o['e']['grid']<e['grid'])) for o in self.cars)
                if busy and not c['serviced']:target=min(target,math.sqrt(2*9*max(0,c['box']-6-old)))
                if not c['serviced'] and not busy and old>=c['box']-1 and (not boxes or not modern or c['lane']<-PIT_LANE+.35):
                    if c.get('retire_requested'):
                        c['dnf']='retired';c['v']=0;c['clear_at']=t
                        continue
                    if c['stop_until']==0:c['stop_until']=t+pit_duration(e,c['stops'],c['request_tyres'],c['request_wing'],c.get('request_service'))+c['pen_due'];c['stop_pen']=c['pen_due'];c['v']=0
                    if t<c['stop_until']:continue
                    if c['request_tyres']:
                        c['compound']=c['request'] or c['compound'];c['used'].append(c['compound'])
                        rs=c.get('request_set');own=c.get('sets')
                        if own is not None and rs is not None:
                            if c.get('set_id') is not None:own[c['set_id']]=c['wear']
                            c['wear']=own[rs] if rs in own else self.cfg.get('tyre_sets',{}).get(rs,0);c['set_id']=rs
                        else:c['wear']=self.cfg.get('tyre_sets',{}).get(rs,0)
                    spares=self.cfg.get('spares',{});stop=round(c['p'],4);swapped={}
                    if c['request_wing']:swapped['frontWing']=c.get('request_wing_unit')
                    swapped.update(c.get('request_service') or {})
                    if 'frontWing' in swapped:c['wing']=spares.get(swapped['frontWing'],0);c['wing_stops'].append(stop)
                    for part,unit in swapped.items():
                        if unit in spares:c['parts'][part]=spares[unit]
                    battery = swapped.get('battery')
                    if self.ers and battery in spares:
                        design = self.cfg.get('ers_spares', {}).get(battery, {})
                        if self.ers_lines:fit_race_ers(c, design)
                        else:fit_ers(c, design, .25)
                    if swapped:c.setdefault('service_stops',[]).append(dict(p=stop,swap=swapped))
                    c['request_wing_unit']=None;c['request_service']={}
                    if c['stop_pen']:
                        self.events.append(dict(t=round(t,2),type='served',id=e['id'],secs=c['stop_pen']));c['pen_due']=max(0,c['pen_due']-c['stop_pen']);c['stop_pen']=0
                    c['request']=None;c['request_set']=None;c['request_wing']=False;c['serviced']=True;c['stops']+=1;c['stop_until']=0
                elif not c['serviced']:target=min(target,math.sqrt(2*9*max(0,c['box']-old)))
                if boxes:
                    # Passing traffic has priority; a teammate queues in the
                    # working lane. Never force a release after a timeout.
                    if c['serviced'] and not c.get('pass_through') and old<c['box']+12 and not (v4 and c['lane']>-PIT_LANE+.2):
                        if c['ready_at'] is None:c['ready_at']=t
                        blocked=False
                        for o in self.cars:
                            if o is c or not o['pit'] or o['dnf'] or o['finish'] is not None:continue
                            d=(o['p']-old+L/2)%L-L/2
                            if o['lane']>0 and -max(20,o['v']*2.5+8)<d<20:blocked=True;break
                            if o['serviced'] and not o.get('pass_through') and o['p']<o['box']+12 and abs(d)<24 and o['ready_at'] is not None and (o['ready_at']<c['ready_at'] or o['ready_at']==c['ready_at'] and o['e']['grid']<e['grid']):blocked=True;break
                        if blocked:c['v']=0;continue
                    c['pit_lane']=-PIT_LANE if not c['serviced'] and c['box']-old<(18 if busy else 12) else PIT_LANE
            track_ers = self.ers and old >= 0 and not neutral and not c['pit']
            before_ers = target
            clip = 0
            boost = 0
            if track_ers:
                if self.ers_lines:
                    power = race_ers_request(c, c['v'], base, upcoming, self.profile_top)
                    boost = max(0, power)
                    clip = max(0, -power) if c['v'] <= before_ers else 0
                    target *= 1 + .055 * boost / .350 - .028 * clip / .16
                else:
                    boost = ers_power(c, base, upcoming, self.profile_top)
                    target *= 1 + .025 * boost / .12
            lane=0
            ahead=None;gap=1e9
            c['kp']=target/base if base>0 else 1   # how quick this car is compared with the speed plan of the place it is at
            if modern:
                plan=traffic_plan(c,on_track if on_track is not None and not c['pit'] else peers,L,target,base,neutral,t<self.cfg['lights']+5 or old<80,self.cfg.get('traffic_version',0)>=3 and t>self.cfg.get('character_from',0)+.00001,pass_room(P,frac,L),[-PIT_LANE,PIT_LANE] if c['pit'] else lane_limits(P,frac),(P.get('_vmax') or max(P['speeds'])) if v4 else 0,v5,v6,v8)
                c['lane']=plan['lane'];ahead=plan['ahead'];gap=plan['gap'];target=plan['target']
                # traffic version 7: a car in the pit lane where it runs on the track follows the cars on the track in front of it
                if v7 and c['pit']:
                    side=pit_side(c,P,L)
                    if side is not None:
                        for a in peers:
                            if a['pit'] or a['dnf'] or a['finish'] is not None:continue
                            d=(a['p']-old)%L
                            if 1e-6<d<gap and abs(a['lane']-side)<2.2:ahead=dict(a,lane=c['lane']);gap=d;target=min(target,max(0,a['v']+(d-12)*.7))
                if c.get('merging') and (abs(c['lane'])<.3 or c.get('pass_id')):c['merging']=False
            else:
                for other in self.cars:
                    a=snapshot[other['e']['id']]
                    if other is c or a['dnf'] or a['finish'] is not None or a['pit']!=c['pit']:continue
                    delta=(a['p']-old)%L
                    if delta>0 and delta<gap:ahead=a;gap=delta
                if c['pit']:lane=0
                elif neutral:
                    if ahead and gap<35:target=min(target,max(0,ahead['v']+(gap-12)*.8))
                elif ahead and gap<32:
                    if target>ahead['v']+.35 and base>34:lane=2.6 if ahead['lane']<=0 else -2.6
                    elif gap<12:target=min(target,max(0,ahead['v']+(gap-8)*.9))
                c['lane']+=(lane-c['lane'])*min(1,DT*2)
            sk=e.get('driver_skills')
            if sk and ahead and gap<30 and not neutral and not c['pit']:
                target*=1-.08*(1-sk['composure'])-.05*(1-sk['reflexes'])
            previous_v = c['v']
            if target < max(previous_v - .18, before_ers - .35):
                boost = 0
            if target < before_ers * (1 - .028 * clip / .16) - .35:
                clip = 0
            acc=((7*(.7+.6*sk['traction']) if sk else 7) + .75 * boost / .12 - clip * 5) if target>c['v'] else (18*(.8+.4*sk['braking']) if sk else 18)
            c['v']+=max(-acc*DT,min(acc*DT,target-c['v']))
            move=max(0,c['v']*DT)
            if ahead and ((neutral and not c['pit']) or abs(c['lane']-ahead['lane'])<(2.2 if modern else 1.9)):
                advance=max(0,self.by_id[ahead['id']]['p']-ahead['p']) if modern else 0
                # traffic version 7: a car already alongside when the other one comes across in front of it does not stop dead,
                # which looked like a jump back; it only gains no more ground and drops back with its brakes
                move=min(move,max(0,advance)) if v7 and gap<5.8 else min(move,max(0,gap-(5.8 if modern else 6)+advance))
            if modern:c['v']=move/DT
            if track_ers and self.ers_lines:
                if boost and c['v'] >= previous_v - .18:
                    used = min(c['ers_charge'], boost * DT)
                    c['ers_charge'] -= used;c['ers_spent'] += used
                    c['ers_state']='power';c['ers_kw']=1000 * used / DT
                else:
                    braking = previous_v > 20 and c['v'] < previous_v - .05 and before_ers < previous_v - .05
                    craft = e.get('racecraft', .5)
                    input_power = min(c['ers_power'], .00022 * (previous_v**2 - c['v']**2) * (.76 + .24 * craft) / DT) if braking else clip
                    if input_power > 0:
                        recovered = min(input_power * DT, c['ers_capacity']-c['ers_charge'],
                                        8.5 + .5 * c['ers_overtake'] - c['ers_harvested'])
                        if recovered > 0:
                            c['ers_charge'] += recovered;c['ers_harvested'] += recovered
                            c['ers_state']='brake' if braking else 'clip';c['ers_kw']=-1000 * recovered / DT
            elif track_ers:
                if boost and c['v'] >= previous_v - .18:
                    c['ers_charge'] = max(0, c['ers_charge'] - boost * DT)
                    c['ers_spent'] += boost * DT
                elif previous_v > 20 and c['v'] < previous_v - .05:
                    recovered = min(.30 * DT, .00018 * (previous_v**2 - c['v']**2))
                    c['ers_charge'] = min(c['ers_capacity'], c['ers_charge'] + recovered)
            c['p']+=move;c['fuel']=max(0,c['fuel']-move*self.cfg.get('fuel_rate',.00055));c['wear']=min(1,c['wear']+move*wear_rate*(SAVE_WEAR if c.get('mode')=='save' else 1)*self.cfg.get('wear_scale',1)*(1.3-.5*e['care']))
            if c['fuel']<=0:c['dnf']='fuel';c['v']=0
            if track_ers and self.ers_lines and not c['dnf']:
                gate = ers_gate(old, c['p'], L, self.ers_lines['detection'], t)
                if gate:c['ers_detection'] = gate
                gate = ers_gate(old, c['p'], L, self.ers_lines['activation'], t)
                if gate:ers_activations.append((c, gate[0]))
            # Three sector boundaries per lap. A grid launch starts the first clock.
            for lap_index in range(math.floor(max(0,old)/L),math.floor(max(0,c['p'])/L)+1):
                for sector_index,cut in enumerate(P['sectors']+[1]):
                    boundary=(lap_index+cut)*L
                    if not old<boundary<=c['p']:continue
                    tc=t-DT*(c['p']-boundary)/(c['p']-old)   # the moment the car crossed the line within this step (mirrored in race.js)
                    c['sectors'].append(round(tc-c['sector_start'],3));c['sector_start']=tc
                    if sector_index==2:
                        c['laps']=lap_index+1
                        if self.ers_lines:
                            c['ers_last'] = (c['ers_spent'], c['ers_harvested'])
                            charge = c['ers_charge'] / c['ers_capacity']
                            craft = e.get('racecraft', .5)
                            c['ers_push'] = charge >= (.22 if c['ers_push'] else .61) - .10 * craft
                            # The previous lap's recovery informs the next energy budget.
                            c['ers_budget'] = max(1.0, min(6.5, c['ers_harvested'] + c['ers_charge'] - .46*c['ers_capacity']))
                            c['ers_spent']=0;c['ers_harvested']=0
                        elif self.ers:
                            c['ers_line'] = tc if track_ers and not c['dnf'] else None
                            ers_crossings.append(c)
                        if e.get('mine'):self.laps_by[e['id']].append(dict(time=round(tc-c['lap_start'],3),sectors=c['sectors'][-3:],valid=not c['lap_pit'],out=False,pit=c['lap_pit'],pen=0))
                        c['lap_start']=tc;c['lap_pit']=c['pit']
            if c['p']>=self.cfg['laps']*L:
                c['finish']=t-self.cfg['lights'];c['v']=0;c['penalty']+=c['pen_due'];c['pen_due']=0
                if not self.cfg.get('kart') and not tyre_rule_met(c['used']):c['dnf']='dsq'
        for c, index in ers_activations:
            detection = c['ers_detection']
            expected = index - (self.ers_lines['detection'] > self.ers_lines['activation'])
            c['ers_overtake'] = bool(detection and detection[0] == expected and any(
                other is not c and not other['pit'] and not other['dnf'] and other['finish'] is None
                and other['ers_detection'] and other['ers_detection'][0] == expected
                and 0 < detection[1] - other['ers_detection'][1] <= (ATTACK_WINDOW if self.cfg.get('traffic_version',0)>=8 and t>self.cfg.get('chase_from',0)+.00001 else 1) + 1e-9 for other in self.cars))
        for c in ers_crossings:
            settle_ers_lap(c, self.cars)
        if all(c['dnf'] or c['finish'] is not None for c in self.cars) or t>self.cfg.get('max_time',3500)+self.extra:self.done=True
    def result(self):
        classification=[]
        for i,c in enumerate(self.order()):
            classification.append(dict(name_identity=c['e'].get('name_identity'),id=c['e']['id'],name=c['e']['name'],position=i+1,time=round(c['finish']+c['penalty'],3) if c['finish'] is not None else None,
                                       laps=c['laps'],dnf=c['dnf'] or ('recovery' if c['finish'] is None else None),stops=c['stops'],pen_due=c['pen_due'],penalty=c['penalty']))
        return dict(classification=classification,laps=self.laps_by.get('player',[]),laps_by=self.laps_by,duration=round(self.t-self.cfg['lights'],3),safety_cars=self.safety_cars,red_flags=self.red_flags,events=self.events,contact_damage=self.contact_damage,
                    wing_replacements={i:c['wing_stops'] for i,c in self.by_id.items() if c['e'].get('mine')},
                    service_stops={i:c.get('service_stops',[]) for i,c in self.by_id.items() if c['e'].get('mine')})


DNF_REASONS=(None,'crash','failure','recovery','fuel','dsq','retired')


def _number(value,low,high):
    """A finite number inside [low, high], or None."""
    if isinstance(value,bool) or not isinstance(value,(int,float)) or not math.isfinite(value) or not low<=value<=high:return None
    return float(value)


def check_result(cfg,commands,claimed,elapsed,floor_lap):
    """The result of a race the browser has played, checked for plausibility, or None when it cannot be right.

    The server does not run the race again. It checks that the result has the shape of this race (the same cars,
    one place each, in order, finishers by their time), that no car was faster than the circuit allows, that the race
    did not take more time than has passed since it began, and that what the team's own cars report (pit stops,
    laps, damage) fits the pit calls the server has accepted. The classification is rebuilt from the checked fields only."""
    if not isinstance(claimed,dict) or not isinstance(claimed.get('classification'),list):return None
    entries={e['id']:e for e in cfg['entries']}
    rows=claimed['classification']
    laps_total = int(cfg['laps'])
    cars = claimed.get('safety_cars') if isinstance(claimed.get('safety_cars'), list) else []
    flags = claimed.get('red_flags') if isinstance(claimed.get('red_flags'), list) else []
    if len(cars) > 30 or len(flags) > 10 or len(json.dumps([cars, flags])) > 4000:
        return None
    delay = 0
    for car in cars:
        if not isinstance(car, dict):
            return None
        start = _number(car.get('t'), 0, 40000)
        end = _number(car.get('end'), 0, 40000)
        if start is None or end is None or end < start:
            return None
        delay += min(600, end - start)
    limit = float(cfg.get('max_time') or 20000) + 120 + delay
    if len(rows)!=len(entries):return None
    duration=_number(claimed.get('duration'),1,limit)
    if duration is None or elapsed<duration*.9-5:return None
    seen=set();classification=[];finish_times=[];dnfs=0;ended_finishers=False
    retirements={c.get('car') or 'player' for c in commands if c.get('retire') is True}
    for i,row in enumerate(rows):
        if not isinstance(row,dict) or row.get('id') not in entries or row['id'] in seen or row.get('position')!=i+1:return None
        seen.add(row['id'])
        laps=_number(row.get('laps'),0,laps_total)
        stops=_number(row.get('stops'),0,40)
        penalty=_number(row.get('penalty',0),0,600)
        pen_due=_number(row.get('pen_due',0),0,600)
        dnf=row.get('dnf')
        if dnf=='retired' and row['id'] not in retirements:return None
        if None in (laps,stops,penalty,pen_due) or dnf not in DNF_REASONS or int(laps)!=laps or int(stops)!=stops:return None
        time_=row.get('time')
        clean=time_ is not None and not dnf
        if time_ is not None:
            time_=_number(time_,1,limit)
            # A car with a time completed every lap (a disqualified one too), in no less time than the circuit allows.
            if time_ is None or dnf not in (None,'dsq') or laps!=laps_total or (floor_lap and time_<laps_total*floor_lap*.95):return None
            time_=round(time_,3)
        elif dnf=='dsq':return None
        # Cars that finished cleanly come first, fastest first.
        if clean:
            if ended_finishers or (finish_times and time_<finish_times[-1]):return None
            finish_times.append(time_)
        else:ended_finishers=True
        dnfs+=bool(dnf)
        entry=entries[row['id']]
        classification.append(dict(name_identity=entry.get('name_identity'),id=row['id'],name=entry['name'],position=i+1,time=time_,laps=int(laps),
                                   dnf=dnf or ('recovery' if time_ is None else None),stops=int(stops),pen_due=pen_due,penalty=penalty))
    if not cfg.get('kart') and dnfs>len(entries)*.6:return None
    own=[e['id'] for e in cfg['entries'] if e.get('mine')]
    calls={k:[c for c in commands if (c.get('car') or 'player')==k] for k in own}
    laps_by={};wings={};services={};damage={}
    given=claimed.get('laps_by') if isinstance(claimed.get('laps_by'),dict) else {}
    for key in own:
        laps=given.get(key,[])
        if not isinstance(laps,list) or len(laps)>laps_total+1 or not all(isinstance(l,dict) for l in laps):return None
        laps_by[key]=laps
        stops=(claimed.get('wing_replacements') or {}).get(key,[]) if isinstance(claimed.get('wing_replacements'),dict) else []
        if not isinstance(stops,list) or len(stops)>sum(1 for c in calls[key] if c.get('wing')) or any(_number(x,-1e6,1e9) is None for x in stops):return None
        wings[key]=[float(x) for x in stops]
        service=(claimed.get('service_stops') or {}).get(key,[]) if isinstance(claimed.get('service_stops'),dict) else []
        if not isinstance(service,list) or len(service)>sum(1 for c in calls[key] if c.get('service')):return None
        clean=[]
        for stop in service:
            if not isinstance(stop,dict) or _number(stop.get('p'),-1e6,1e9) is None or not isinstance(stop.get('swap'),dict):return None
            if not all(isinstance(k,str) and isinstance(v,str) for k,v in stop['swap'].items()):return None
            clean.append(dict(p=float(stop['p']),swap=dict(stop['swap'])))
        services[key]=clean
        hit=_number((claimed.get('contact_damage') or {}).get(key,0) if isinstance(claimed.get('contact_damage'),dict) else 0,0,2)
        if hit is None:return None
        damage[key]=hit
    # the wear each set of the team's cars was left with (what the sets are worth when they go back; season.apply_race_tyres)
    reported=claimed.get('tyre_sets') if isinstance(claimed.get('tyre_sets'),dict) else {}
    tyre_sets={key:{k:float(v) for k,v in (reported.get(key) or {}).items() if isinstance(k,str) and _number(v,0,1) is not None}
               for key in own if isinstance(reported.get(key),dict)}
    rival_bests = {}
    reported_bests = claimed.get('rival_bests')
    reported_best_at = claimed.get('rival_best_at')
    if not cfg.get('kart'):
        for row in classification:
            ident = row['id']
            if not row['laps']:
                continue
            elapsed_limit = row['time'] - row['penalty'] if row['time'] is not None else duration
            ceiling = elapsed_limit / row['laps'] + .1
            floor = max(1, floor_lap)
            if ident in own:
                elapsed_laps = 0
                best = None
                for lap in laps_by[ident][:row['laps']]:
                    lap_time = _number(lap.get('time'), 1, duration)
                    if lap_time is None:
                        break
                    elapsed_laps += lap_time
                    if elapsed_laps > elapsed_limit + .15:
                        break
                    sectors = lap.get('sectors')
                    if (not lap.get('valid') or lap.get('out') or lap.get('pit') or lap.get('pen')
                            or lap.get('invalidated') or not floor <= lap_time <= ceiling
                            or not isinstance(sectors, list) or len(sectors) != 3
                            or any(_number(value, .001, duration) is None for value in sectors)
                            or abs(sum(sectors) - lap_time) > .08):
                        continue
                    key = (round(lap_time, 3), round(elapsed_laps, 3))
                    if best is None or key < best:
                        best = key
                if best:
                    row['best_lap'], row['best_at'] = best
            elif isinstance(reported_bests, dict):
                lap_time = _number(reported_bests.get(ident), floor, ceiling)
                if lap_time is not None:
                    best_at = (_number(reported_best_at.get(ident), lap_time, elapsed_limit + .15)
                               if isinstance(reported_best_at, dict) else None)
                    row.update(best_lap=round(lap_time, 3), best_at=best_at if best_at is not None else elapsed_limit)
                    rival_bests[ident] = row['best_lap']
    return dict(classification=classification,tyre_sets=tyre_sets,laps=laps_by.get('player',[]),laps_by=laps_by,rival_bests=rival_bests,duration=round(duration,3),safety_cars=cars,red_flags=flags,
                events=[],contact_damage=damage,wing_replacements=wings,service_stops=services)


def simulate_python(cfg,commands):
    """Runs a race to its end. The server does not use it to settle races (see check_result); it is for tests."""
    race=Race(cfg,commands)
    while not race.done:race.step()
    return race.result()
