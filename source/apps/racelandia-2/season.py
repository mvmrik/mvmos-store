"""Persistent solo divisions and race weekends; all times are real UTC seconds.

A team enters two cars. Each car goes through the sessions of a weekend on its own (its own setup,
tyres and driver) and both race together in the career league."""
import hashlib
import math
import json
import random
import time

D = None
_DRYING = None


def drying():
    global _DRYING
    if _DRYING is None:
        import importlib.util, os
        spec = importlib.util.spec_from_file_location('apex_drying', os.path.join(os.path.dirname(os.path.realpath(__file__)), 'drying.py'))
        _DRYING = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(_DRYING)
    return _DRYING


STATE_VERSION = 3
KEYS = ('player', 'player2')


def bind(context):
    global D
    D = context

PHASES = ('fp1','fp2','fp3','qualifying','race')
ENERGY = (15,15,15,20,30)
POINTS = (25,18,15,12,10,8,6,4,2,1)
RACE_LAPS = 12
PRACTICE_SECONDS = 1800
QUALIFY_SECONDS = 2700
DURATIONS = (PRACTICE_SECONDS,PRACTICE_SECONDS,PRACTICE_SECONDS,QUALIFY_SECONDS,None)
# A timed session is capped by its clock, not by its laps; this is only the reserve the sim may use.
def session_laps(seconds): return int(seconds/55)+2


# The tyres of a weekend: a fixed allocation for all five sessions, paid once.
SETS = (('S',6),('M',4),('H',3),('I',4),('W',3))
TYRE_SET_PRICE = 2_500
TYRE_FEE = TYRE_SET_PRICE * sum(count for _, count in SETS)
HOURS = (10,14,11,15,14)


# The league qualifying is one session in three parts, as in Formula 1: when a part's time is up, every lap begun in it is
# finished and counted for it, then the slowest cars of the part are out and keep their places on the grid.
QUALIFY_CUTS = (900, 1800)


def knockout_rule(cars):
    drop = cars // 4
    return dict(cuts=list(QUALIFY_CUTS), drop=[drop, drop]) if drop > 0 else None


def knockout_order(entries, ko, upto=None):
    """`entries`: [{id, laps:[{start, at, time}]}] with the timed laps only (start and at in session seconds).
    Returns the classification after `upto` cuts: the cars still in, by their time in the current part, then the cars
    that are out, the later part first. Each row: id, time (its best in the part that placed it), part (1, 2, 3), out.
    The same rule is in public/timing.js (knockoutOrder)."""
    cuts = list(ko['cuts']); upto = len(cuts) if upto is None else upto
    bounds = [0.] + [float(c) for c in cuts] + [float('inf')]
    laps = {e['id']: e['laps'] for e in entries}
    active = sorted(laps); rank = {i: n for n, i in enumerate(active)}; gone = []
    for part in range(upto + 1):
        lo, hi = bounds[part], bounds[part + 1]
        best = {}
        for i in active:
            own = [l for l in laps[i] if lo <= l['start'] < hi]
            if own:
                b = min(own, key=lambda l: (l['time'], l['at']))
                best[i] = (b['time'], b['at'])
        order = sorted(active, key=lambda i: (i not in best, best.get(i, (0, 0)), rank[i], i))
        rank = {i: n for n, i in enumerate(order)}
        rows = [dict(id=i, time=best[i][0] if i in best else None, part=part + 1, out=False) for i in order]
        if part < upto:
            drop = ko['drop'][part]
            for r in rows[len(rows) - drop:]: r['out'] = True
            gone = rows[len(rows) - drop:] + gone
            active = order[:len(order) - drop]
        else:
            return rows + gone
    return gone


def billed_lap_limit(stage, race_laps):
    duration = DURATIONS[stage]
    return session_laps(duration) + 1 if duration is not None else race_laps


def allocation():
    out=[]
    for compound,count in SETS:
        for i in range(count):out.append(dict(id=f'{compound}{i+1}',compound=compound,wear=[0,0,0,0],laps=0,runs=0))
    return out


def new_slot():
    return dict(stage=0,locked_setup=None,locked_pilot=None,tyres=allocation(),tyre_notes={},times={})


def is_mine(ident):
    return ident in KEYS


def _round_slots(state):
    """A new round brings a new allocation of tyres to each car; returns True when the state changed."""
    if state.get('slot_round')==state['round'] and 'slots' in state:return False
    state['slots']={k:new_slot() for k in KEYS};state['slot_round']=state['round'];state.pop('trip_paid',None);state['ai_grid']=[]
    return True


def team_stage(state):
    return min(state['slots'][k]['stage'] for k in KEYS)


def driver_character(identity):
    """Permanent temperament, independent of training, age and current skills."""
    digest=hashlib.sha256(('apex-character-v1:'+str(identity)).encode()).digest()
    return {key:15+int.from_bytes(digest[i*2:i*2+2],'big')%71 for i,key in enumerate(('aggression','defence','patience'))}


def ensure(conn, driver, world=None):
    pid = driver['player_id']
    row = conn.execute('SELECT state FROM division_season WHERE player_id=?', (pid,)).fetchone()
    state = json.loads(row[0]) if row else None
    if world is None:
        world = D['career_world'].load(conn, pid)
    if state and not state.get('league_week'):
        if state.get('results'):
            world['previous_results'] = state['results']
            D['career_world'].save(conn, pid, world)
        state = None
    return D['career_world'].session_state(conn, driver, world, state)


def save(conn,player,state):
    conn.execute('INSERT INTO division_season(player_id,state) VALUES (?,?) ON CONFLICT(player_id) DO UPDATE SET state=excluded.state',(player,json.dumps(state)))


def parc_ferme(state,key):
    return bool(key and state['slots'].get(key,{}).get('locked_setup'))


def race_setup(slot):
    """The parc fermé setup of a car, or None before qualifying. Only the starting fuel may still change before the race
    (nothing is refuelled at the box), so the race fuel the team chose replaces the one locked in qualifying."""
    if not slot.get('locked_setup'):return None
    out=dict(slot['locked_setup'])
    if slot.get('race_fuel') is not None:out['fuel']=slot['race_fuel']
    return out


def set_race_fuel(state,key,fuel):
    """Store a car's starting fuel for the race; only once its setup is locked and the race is its next session."""
    slot=state['slots'].get(key) if key else None
    if not slot or not slot.get('locked_setup') or slot['stage']!=4:return False
    slot['race_fuel']=fuel;return True


def _latent(state):
    """The weekend's real weather: five sessions with a rain level at the start and at the end."""
    r=random.Random(f"weather:{state['seed']}:{state['round']}")
    front=r.random()<.38
    centre=r.uniform(.2,4.8);half=r.uniform(.7,1.9);power=r.uniform(.4,1.0)
    shower=r.random()<.22;at=r.uniform(0,5);sh=r.uniform(.3,.7)
    base=r.uniform(13,27)
    def rain(x):
        v=0.
        if front:v=max(v,power*max(0,1-abs(x-centre)/half))
        if shower:v=max(v,sh*max(0,1-abs(x-at)/.5))
        return round(min(1,v),3)
    out=[]
    for k in range(5):
        r0,r1=rain(k+.1),rain(k+.9)
        hour=HOURS[k];sun=max(0,min(1,(hour-6)/6.0)) if hour<12 else max(0,min(1,(20-hour)/8.0))
        cloud=round(max(0,min(1,.15+.85*max(r0,r1)+r.gauss(0,.05))),2)
        air=round(base+3*sun-3*max(r0,r1)+r.gauss(0,.4),1)
        w=dict(phase=PHASES[k],hour=hour,rain0=r0,rain1=r1,air=air,cloud=cloud,sun=round(sun,2))
        fc=_table(w)
        w.update(water0=fc[hour]['water'],water1=fc[min(23,hour+1)]['water'],track0=fc[hour]['track'],track1=fc[min(23,hour+1)]['track'])
        out.append(w)
    return out


def _table(w):
    """The 24 hours of a session's day: rain only in the session's hour and the next (and, when it was already raining
    at the start, in the hours just before it), the water on the track worked out from that rain by drying.py."""
    fc=[];sol=[]
    for h in range(24):
        sun=max(0,min(1,(h-6)/6.0)) if h<12 else max(0,min(1,(20-h)/8.0))
        fc.append(dict(air=round(w['air']-3+3*sun,1),cloud=.2,rain=0.0,sun=round(sun,2),hum=45,rubber=.975));sol.append(18*sun*.8)
    hr=w['hour']
    for h in range(max(0,hr-3),hr):
        if w['rain0']>0:fc[h].update(rain=w['rain0'],cloud=w['cloud'])
    for i,rn in enumerate((w['rain0'],w['rain1'])):
        h=hr+i
        if h<24:
            fc[h].update(air=w['air'],cloud=w['cloud'],rain=rn,sun=w['sun'],hum=round(40+40*w['cloud']+20*rn));sol[h]=18*w['sun']*(1-.75*w['cloud'])
    drying().finish(fc,sol)
    for e in fc:e['rubber']=round(.975-.02*min(1,e['water']),3)
    return fc


def weather_state(state,k):
    """The conditions of session k as the simulation reads them: an hourly table where the
    session's hour holds the start and the next hour the end."""
    w=_latent(state)[k]
    return _table(w),w


def forecast(state,real=None):
    """What the team is told. Every session has a chance of rain that is only an estimate: the
    further away the session, the less it can be trusted, and each finished session improves it."""
    if real:
        # the real forecast of the place, as if the sessions were driven one after another from now
        table=real['table'];base=real['hour'];out=[]
        for k in range(5):
            hour=min(20,base+max(0,k-state['stage']))
            e=dict(phase=PHASES[k],hour=hour,chance=weather_chance(table,hour),lead=0,air=round(table[hour]['air']),done=k<state['stage'])
            e['mm']=round(max(table[hour]['rain'],table[min(23,hour+1)]['rain'])*2.5,1)
            if k==state['stage']:
                e['now']=_sky(table,hour)
            out.append(e)
        return out
    out=[]
    for k,w in enumerate(_latent(state)):
        lead=max(0,k-state['stage']) if state['round']<=20 else k
        rr=random.Random(f"forecast:{state['seed']}:{state['round']}:{k}:{state['stage']}")
        p=.05+.92*max(w['rain0'],w['rain1'])+rr.gauss(0,.04+.10*lead)
        p=round(max(.02,min(.98,p))*20)/20
        e=dict(phase=w['phase'],hour=w['hour'],chance=p,lead=lead,air=round(w['air']+rr.gauss(0,.6+.5*lead)),done=k<state['stage'])
        e['mm']=round(max(0,max(w['rain0'],w['rain1'])*2.5+rr.gauss(0,.15+.25*lead)),1)
        if k==state['stage']:e['now']=_sky(_table(w),w['hour'])
        out.append(e)
    return out


def session_weather(fc,w,stage):
    """The water on the track from the session's start, every minute for two hours (`curve`), what the computer drivers and
    the race read; w0 and w1 are the water at the start and at the end of the session, `avg` its mean."""
    c=drying().curve(fc,w['hour'],7200,60)
    n=max(1,int((DURATIONS[stage] or 1200)//60));seg=c[:n+1]
    return dict(w0=c[0],w1=seg[-1],avg=round(sum(seg)/len(seg),3),rain0=w['rain0'],rain1=w['rain1'],curve=c,cstep=60)


def _sky(fc,hour):
    """What the team can see on the track as the session starts: rain in mm/h, the film of water, the asphalt, and
    `dry`: the minutes until the track is dry if the rain stops (None while it keeps raining or it never dries in the hour)."""
    e=fc[hour];dr=drying();w=dr.water_at(fc,hour)
    dry=None
    if e['rain']<dr.HOLD:
        dry=0
        if w>0:
            dry=None
            for m in range(1,61):
                if dr.water_at(fc,hour+m/60)<=0:dry=m;break
    return dict(mm=round(e['rain']*2.5,2),water=round(w,2),track=round(e['track'],1),dry=dry)


def weather_chance(table,hour):
    span=table[hour:min(24,hour+2)]
    return round(max((e['pp'] for e in span),default=0.0)*20)/20


def real_state(real,k,stage):
    """Session k from the real table: its hour holds the start and the next hour the end."""
    hour=min(20,real['hour']+max(0,k-stage));t=real['table']
    fc=[{x:v for x,v in e.items() if x not in ('pp','hour')} for e in t]
    a,b=fc[hour],fc[hour+1]
    w=dict(phase=PHASES[k],hour=hour,rain0=a['rain'],rain1=b['rain'],water0=a['water'],water1=b['water'],air=a['air'],cloud=a['cloud'],sun=a['sun'],track0=a['track'],track1=b['track'])
    return fc,w


def public(conn,d,real=None,laps_of=None,mine=(),key=None):
    s = ensure(conn, d)
    slot = s['slots'].get(key) or s['slots']['player']
    stage = slot['stage']
    slots = [dict(**D['name_source'].public(entry), key=entry['key'], car_id=entry['car_id'],
                  number=entry['number'], pilot_id=entry['pilot_id'], name=entry['name'],
                  stage=car['stage'], phase=PHASES[car['stage']], locked_setup=bool(car['locked_setup']),
                  times=car['times'], tyres=car['tyres'], tyre_notes=car.get('tyre_notes') or {},
                  # each driver's own energy and what their next session takes from it (fitter drivers use less)
                  energy=math.floor(entry['pilot']['energy'] * 10) / 10 if entry.get('pilot') else None,
                  energy_cost=round(D['training_rules'].driving_energy(ENERGY[car['stage']], entry['pilot']['skills']['fitness']), 1)
                  if entry.get('pilot') and car['stage'] < len(ENERGY) else None)
             for entry in mine for car in [s['slots'][entry['key']]]]
    league = D['career_world'].public_league(d, D['career_world'].load(conn, d['player_id']), human_entries=mine)
    rivals = [dict(r, overall=round(sum(r['skills'].values()) / len(r['skills']), 1), pit=None) for r in s['roster']]
    track = s['calendar'][s['round'] - 1]['track'] if s['calendar'] else None
    race_laps = laps_of(track) if laps_of and track else RACE_LAPS
    return dict(league=league, entered=s['entered'], raced=s.get('league_raced', False), round=s['round'],
                stage=stage, team_stage=team_stage(s), phase=PHASES[stage], remaining=0,
                slot=key, slots=slots, calendar=s['calendar'], roster=rivals, results=s['results'],
                grid=s['grid'], locked_setup=race_setup(slot), race_laps=race_laps,
                session_estimate=billed_lap_limit(stage, race_laps) * len(KEYS) * D['LAP_COST'],
                energy=D['training_rules'].driving_energy(ENERGY[stage], d['skills']['fitness']),
                tyres=slot['tyres'], tyre_notes=slot['tyre_notes'],
                forecast=forecast(dict(s,stage=stage),real), durations=DURATIONS, regen_hour=15, recovery_multiplier=1)


def _usable_set(slot,set_id):
    chosen=next((t for t in slot['tyres'] if t['id']==set_id),None)
    if not chosen or max(chosen['wear'])>=.98:return None
    return chosen


def prepare(conn,d,kind,setup,key,mine,set_ids=None,real=None,race_laps=None,other_setups=None):
    """A session of the weekend. Both cars of the team take part together: `set_ids` names the tyre set of each and
    `other_setups` the setup of the car that is not the open one."""
    s=ensure(conn,d)
    if not s['entered'] or key not in KEYS or len(mine)<2 or any(not entry['pilot_id'] for entry in mine):
        return None,'division_requirements'
    slot=s['slots'][key];stage=slot['stage']
    if kind!='d5_'+PHASES[stage]:return None,'weekend_order'
    if any(s['slots'][m['key']]['stage']!=stage for m in mine):return None,'weekend_order'
    day = 0 if stage < 3 else stage - 2
    if day != s['league_phase'] or s.get('league_raced'):
        return None, 'weekend_order'
    race=stage==4
    if race and any(s['slots'][m['key']]['locked_pilot']!=m['pilot_id'] for m in mine):return None,'parc_ferme'
    tid=s['calendar'][s['round']-1].get('track','zandvoort')
    # the open car's race fuel comes with the setup from the browser; the other car keeps the fuel saved for it
    if race and isinstance(setup,dict) and setup.get('fuel') is not None:set_race_fuel(s,key,setup['fuel'])
    setups={key:dict(race_setup(slot) or setup)}
    for m in mine:
        if m['key']!=key:setups[m['key']]=dict(race_setup(s['slots'][m['key']]) or (other_setups or {}).get(m['key']) or setup)
    chosen={m['key']:_usable_set(s['slots'][m['key']],(set_ids or {}).get(m['key'])) for m in mine}
    if any(not v for v in chosen.values()):return None,'tyre_set'
    if stage==3:
        for m in mine:
            s['slots'][m['key']]['locked_setup']=dict(setups[m['key']]);s['slots'][m['key']]['locked_pilot']=m['pilot_id'];s['slots'][m['key']]['race_fuel']=None
    save(conn,d['player_id'],s)
    fc,w=real_state(real,stage,stage) if real else weather_state(s,stage)
    meta=dict(forecast=fc,hour=w['hour'],weather=session_weather(fc,w,stage),tyre_set=chosen[key],tyres=slot['tyres'],track=tid,round=s['round'],phase=PHASES[stage],stage=stage,energy=ENERGY[stage],
              setup=setups[key],laps=((race_laps(tid) if race_laps else RACE_LAPS) if race else session_laps(DURATIONS[stage])),duration=DURATIONS[stage],roster=s['roster'],grid=s['grid'],seed=s['seed']+s['round']*997,key=key,
              mine=[dict(**D['name_source'].public(m),key=m['key'],name=m['name'],team=m.get('team',''),car_id=m['car_id'],pilot_id=m['pilot_id']) for m in mine])
    meta['league_week']=s['league_week']
    if race:meta.update(standings={k:v for k,v in s.get('points',{}).items() if v>0},rounds=len(s['calendar']))   # the commentator says who leads the championship
    if stage==3:meta['knockout']=knockout_rule(len(s['roster'])+len(mine))
    meta['entries']={k:dict(tyre_set=chosen[k],tyres=s['slots'][k]['tyres'],setup=setups[k]) for k in chosen}
    return meta,None


def apply_tyres(conn,d,run,msg,rows):
    """What the session did to the sets that were on the car: wear never goes back, and a set
    cannot wear faster than the laps it did allow. The wear per lap of each compound is kept for the
    later sessions of the weekend."""
    s=ensure(conn,d);slot=s['slots'][run['weekend']['key']]
    sets={t['id']:t for t in slot['tyres']}
    allowed={run['tyre_set']['id']}|set(run.get('mounted',[]))
    log=msg.get('tyre_log') if isinstance(msg.get('tyre_log'),list) else []
    for e in log[:10]:
        if not isinstance(e,dict):continue
        t=sets.get(e.get('set'))
        if not t or t['id'] not in allowed or not isinstance(e.get('wear'),list) or len(e['wear'])<4:continue
        try:wear=[min(1.,max(0.,float(x))) for x in e['wear'][:4]];laps=int(min(80,max(0,float(e.get('laps',0)))))
        except (TypeError,ValueError,OverflowError):continue
        old=list(t['wear'])
        new=[round(min(1.,max(o,min(w,o+.07*laps+.05))),4) for o,w in zip(old,wear)]
        t['wear']=new;t['laps']+=laps;t['runs']+=1
        if laps>=2:
            n=slot.setdefault('tyre_notes',{}).setdefault(t['compound'],dict(laps=0,wear=0.0))
            n['laps']+=laps;n['wear']=round(n['wear']+(sum(new)-sum(old))/4,5)
    save(conn,d['player_id'],s)


def tyre_return(slot):
    """The weekend sets go back after the race: a set still at 100% is taken back at the new price, a used one at what
    it would sell for (apex_data.resale_value), so the team pays only for the tyres it has used up."""
    return sum(TYRE_SET_PRICE if D['_stock_quality'](t['wear'])>=100 else D['resale_value'](TYRE_SET_PRICE,t['wear']) for t in slot['tyres'])


def apply_race_tyres(conn,d,run,result):
    """The wear the race left on each set of the team's cars, for what the sets are worth when they go back. The browser
    reports it; a set cannot come back better than it went in, nor have worn less in all than the distance allows."""
    s=ensure(conn,d);cfg=run.get('race_config') or {}
    length=(cfg.get('profile') or {}).get('length') or 3000;scale=cfg.get('wear_scale',1);rates=D['race_engine'].TYRES
    laps={r['id']:r['laps'] for r in result['classification']}
    for key,entry in (run.get('entries') or {}).items():
        slot=s['slots'].get(key)
        if not slot:continue
        sets={t['id']:t for t in slot['tyres']}
        used=({(entry.get('tyre_set') or {}).get('id')}|{c.get('set') for c in run.get('race_commands',[]) if (c.get('car') or 'player')==key and c.get('set')})&set(sets)
        if not used:continue
        claimed=(result.get('tyre_sets') or {}).get(key) or {}
        old={i:sum(sets[i]['wear'])/4 for i in used}
        new={i:min(1.,max(old[i],float(claimed.get(i,1.)))) for i in used}
        floor=laps.get(key,0)*length*min(rates[sets[i]['compound']][1] for i in used)*scale*.8*.9
        if sum(new[i]-old[i] for i in used)<floor:new={i:1. for i in used}
        for i in used:sets[i]['wear']=[round(max(w,new[i]),4) for w in sets[i]['wear']]
    save(conn,d['player_id'],s)


def _grid(s,mine):
    grid=[dict(r) for r in s.get('ai_grid',[])]
    for m in mine:grid.append(dict(**D['name_source'].public(m),id=m['key'],name=m['name'],team=m.get('team',''),time=s['slots'][m['key']]['times'].get('qualifying')))
    grid.sort(key=lambda r:(r['time'] is None,r['time'] or 999,r['id']))
    return grid


def _knockout_grid(s,mine,field,ko):
    team_of={r['id']:r.get('team','') for r in s['roster']}
    people={r['id']:dict(id=r['id'],name=r['name'],team=team_of.get(r['id'],'')) for r in field}
    for m in mine:people[m['key']]=dict(**D['name_source'].public(m),id=m['key'],name=m['name'],team=m.get('team',''))
    entries=[dict(id=r['id'],laps=[l for l in r['laps'] if l.get('valid')]) for r in field]
    entries+=[dict(id=m['key'],laps=s['slots'][m['key']].get('q_laps',[])) for m in mine]
    return [dict(people[r['id']],time=r['time'],q=r['part'],out=r['out']) for r in knockout_order(entries,ko)]


def settle(conn,d,run,rows,dnf,cheat,energy_regen,clock=None):
    s=ensure(conn,d);meta=run['weekend'];key=meta['key'];mine=meta['mine'];slot=s['slots'][key]
    if s['round']!=meta['round'] or slot['stage']!=meta['stage']:raise ValueError('stale weekend')
    phase=meta['phase'];out=dict(round=s['round'],phase=phase,classification=[],points=0,prize=0,key=key)
    if phase!='race':
        clean=[r['time'] for r in rows if r['valid'] and not r['out'] and not r['pit']]
        best=min(clean) if clean else None
        slot['times'][phase]=min(best,slot['times'].get(phase) or best) if best is not None else slot['times'].get(phase)
        field=run.get('timing_field') or timing_field(meta)
        team_of={r['id']:r.get('team','') for r in s['roster']}
        ai=[dict(id=r['id'],name=r['name'],team=team_of.get(r['id'],''),time=min((l['time'] for l in r['laps'] if l['valid']),default=None)) for r in field]
        grid=[dict(r) for r in ai]
        for m in mine:grid.append(dict(**D['name_source'].public(m),id=m['key'],name=m['name'],team=m.get('team',''),time=s['slots'][m['key']]['times'].get(phase)))
        grid.sort(key=lambda r:(r['time'] is None,r['time'] or 999,r['id']))
        ko=meta.get('knockout') if phase=='qualifying' else None
        if ko:
            # each lap is placed in the part of the qualifying where it was begun
            # `clock`: when the lights went out and when the first lap began, both in the car's own seconds
            try:zero=min(2.5,max(2.,float((clock or {}).get('lights'))))
            except (TypeError,ValueError):zero=2.25
            try:at=min(180.,max(0.,float((clock or {}).get('lap0'))))
            except (TypeError,ValueError):at=zero
            laps=[]
            for r in rows:
                start=at-zero;at+=r['time']
                if r['valid'] and not r['out'] and not r['pit']:laps.append(dict(start=round(start,3),at=round(at-zero,3),time=r['time']))
            slot['q_laps']=laps
            grid=_knockout_grid(s,mine,field,ko)
            s['ai_grid']=ai;s['grid']=grid
        elif phase=='qualifying':s['ai_grid']=ai;s['grid']=_grid(s,mine)
        out['classification']=grid
    if phase=='race':
        classification=run['race_result']['classification']
        cars = {}
        team_of = {r['id']: r.get('team', '') for r in s['roster']}
        team_of.update({m['key']: m.get('team', '') for m in mine})
        owners = {r['id']: r.get('owner') or r['id'] for r in s['roster']}
        owners.update({m['key']: 'human' for m in mine})
        for i,r in enumerate(classification):
            r['team']=team_of.get(r['id'],'')
            score=POINTS[i] if i<len(POINTS) and not r['dnf'] and r['laps']>=meta.get('laps',RACE_LAPS)*.9 else 0
            r['points']=score;s['points'][r['id']]=s['points'].get(r['id'],0)+score
            if i==0 and not r['dnf']:s['wins'][r['id']]=s['wins'].get(r['id'],0)+1
        economy = D['economy']
        # one point for the fastest lap, wherever the car finished
        fl=economy.fastest_lap([dict(r,position=r['position']) for r in classification])
        if fl:
            for r in classification:
                if r['id']==fl['id']:r['points']+=economy.FASTEST_LAP_POINTS;s['points'][r['id']]+=economy.FASTEST_LAP_POINTS;break
        rows = [dict(r, owner=owners[r['id']]) for r in classification]
        awards = economy.race_awards(rows, meta.get('prize_level', 3))
        fastest = awards['fastest']
        for r in classification:
            if fastest and r['id'] == fastest['id']:
                r['fastest'] = True
            if is_mine(r['id']):
                prize = 0 if cheat else awards['drivers'].get(r['id'], 0)
                cars[r['id']] = dict(position=r['position'], points=r['points'], prize=prize, dnf=r['dnf'], time=r['time'])
        team_prize = 0 if cheat else awards['teams'].get('human', 0)
        fastest_prize = awards['fastest_prize'] if not cheat and fastest and fastest['owner'] == 'human' else 0
        out.update(classification=classification, points=sum(c['points'] for c in cars.values()),
                   prize=team_prize + fastest_prize + sum(c['prize'] for c in cars.values()),
                   team_prize=team_prize, fastest_prize=fastest_prize, cars=cars,
                   safety_cars=run['race_result']['safety_cars'])
        s['results'].append(out)
        best=min(cars.values(),key=lambda c:c['position'])
        s['calendar'][s['round']-1].update(status='complete',position=best['position'],points=out['points'],prize=out['prize'],positions=[cars[m['key']]['position'] for m in mine if m['key'] in cars])
        s['league_raced'] = True
        s['entered'] = False
        s['grid']=[];s['ai_grid']=[]
        _round_slots(s)
        if s['round']<=20:s['calendar'][s['round']-1]['status']='ready'
    else:slot['stage']+=1
    # The selected driver's energy is the only recovery gate. Ignore legacy
    # ready_at/rest_seconds values, including already-paid pending sessions.
    s['ready_at']=0
    out['rest_seconds']=0
    save(conn,d['player_id'],s)
    return out


# A lap that cannot count is driven about this much slower than a timed one (the player's car: EASY_* in sim.js).
EASY_LAP=1.12


def timing_field(meta):
    """The laps of the computer drivers of a practice or a qualifying. They drive the session for real, with the
    car simulation of the player (session_field.py); where that is not possible the timetable below stands in."""
    if meta['phase'] not in PHASES[:4]:return []
    driven=D['session_field'].simulate(meta,D['tracks'])
    if driven is None:return timetable_field(meta)
    return [dict(id=r['id'],name=r['name'],team=r.get('team',''),name_identity=r.get('name_identity'),laps=x['laps'],segments=x['segments'],trace=x['trace'],replay=x['replay'],col=r.get('col')) for r,x in zip(meta['roster'],driven)]


def timetable_field(meta):
    """Deterministic independent stints; the official grid uses these exact laps.

    The lightweight timetable does not run nineteen extra vehicle simulations.
    Dry pace is calibrated against Run on the test circuit with fresh medium tyres.
    """
    phase=meta['phase']
    if phase not in PHASES[:4]:return []
    span=meta.get('duration') or (QUALIFY_SECONDS if phase=='qualifying' else PRACTICE_SECONDS)
    rnd=random.Random(f"timing-stints-v2:{meta['seed']}:{phase}")
    out=[]
    for r in meta['roster']:
        skill=sum(r['skills'].values())/len(r['skills'])
        # Same scale as a human car in public/sim.js (see tracks.ai_lap); time_factor holds the circuit and the water.
        tf=meta.get('time_factor',1)
        base=(D['tracks'].ai_lap(skill,r['car'])+rnd.uniform(-.35,.35))*tf
        ch=r.get('character')
        if ch:base/=1+((ch['aggression']-50)*.00012-(ch['patience']-50)*.00008)*(.35+.65*r['skills']['cornering']/100)
        vr=random.Random(f"timing-void:{meta['seed']}:{phase}:{r['id']}")  # its own stream: the timed laps stay as they were
        at=0.; laps=[]; segments=[]; compound='M'; stint=0
        def segment(kind,end,tyre):
            nonlocal at
            if end>at:segments.append(dict(kind=kind,start=round(at,3),end=round(min(end,span),3),compound=tyre))
            at=end
        ko=meta.get('knockout') if phase=='qualifying' else None
        def timed(n,last):
            # one timed lap from `at`; False when it would end after the session (a lap begun before a cut may end after it)
            nonlocal stint
            tm=round(base+({'S':-.65,'M':0,'H':.85}[compound]+max(0,.4-stint*.25)+n*.12+rnd.uniform(-.3,.45))*tf,3)
            if last and at+tm>span:return False
            s1=round(tm*(.315+rnd.uniform(-.003,.003)),3)
            s2=round(tm*(.392+rnd.uniform(-.003,.003)),3)
            lap=dict(start=round(at,3),at=round(at+tm,3),time=tm,sectors=[s1,s2,round(tm-s1-s2,3)],compound=compound,valid=rnd.random()>.035)
            if not lap['valid']:
                gone=at+tm*vr.uniform(.15,.85);end=round(gone+(at+tm-gone)*EASY_LAP,3)
                lap.update(at=end,time=round(end-at,3),void=round(gone,3))
                laps.append(lap);segment('flying',gone,compound);segment('void',end,compound)
                return True
            laps.append(lap);segment('flying',at+tm,compound)
            return True
        if ko:
            # Q1, Q2, Q3: every car has its runs in each part. Who goes out is known only while the session is played,
            # so a car that is out simply has no more laps counted and leaves the track (public/timing.js).
            bounds=[0.]+[float(c) for c in ko['cuts']]+[float(span)]
            for part in range(len(bounds)-1):
                a,b=bounds[part],bounds[part+1];last=part==len(bounds)-2
                # after a cut the laps begun in the old part are finished first: the next runs start once those are in
                earliest=a+rnd.uniform(3,40) if part==0 else a+base*1.3+rnd.uniform(0,45)
                n=rnd.randint(1,2);run_len=base*1.15+n*base*1.01;between=base*1.1+60
                runs=2 if b-earliest>2*run_len+between+base*.5 else 1
                latest=b-(runs*run_len+(runs-1)*between-(0 if last else base*1.01))-rnd.uniform(5,40)
                segment('pit',max(at,rnd.uniform(earliest,latest) if latest>earliest else earliest),compound)
                for k in range(runs):
                    if at+base*1.1>=b:break
                    compound=rnd.choice(['S','S','M'])
                    segment('out',at+base*rnd.uniform(1.10,1.20),compound)
                    for i in range(n):
                        if at>=b or not timed(i,last):break
                    if last and span-at<base*1.1:segment('in',span,compound);break
                    segment('in',at+base*rnd.uniform(1.06,1.14),compound)
                    if k<runs-1:segment('pit',at+rnd.uniform(30,85),compound)
                    stint+=1
            out.append(dict(id=r['id'],name=r['name'],team=r.get('team',''),name_identity=r.get('name_identity'),laps=laps,segments=segments))
            continue
        segment('pit',rnd.uniform(3,90),compound)
        while at<span:
            compound=rnd.choice(['S','S','M'] if phase=='qualifying' else ['S','M','M','H'])
            segment('out',at+base*rnd.uniform(1.10,1.20),compound)
            for n in range(rnd.randint(1,2) if phase=='qualifying' else rnd.randint(2,3)):
                tm=round(base+({'S':-.65,'M':0,'H':.85}[compound]+max(0,.4-stint*.25)+n*.12+rnd.uniform(-.3,.45))*tf,3)
                if at+tm>span:break
                s1=round(tm*(.315+rnd.uniform(-.003,.003)),3)
                s2=round(tm*(.392+rnd.uniform(-.003,.003)),3)
                lap=dict(start=round(at,3),at=round(at+tm,3),time=tm,sectors=[s1,s2,round(tm-s1-s2,3)],compound=compound,valid=rnd.random()>.035)
                if not lap['valid']:
                    # A deleted lap is not pushed to the end: the driver backs off where it was deleted and saves the tyres.
                    gone=at+tm*vr.uniform(.15,.85);end=round(gone+(at+tm-gone)*EASY_LAP,3)
                    lap.update(at=end,time=round(end-at,3),void=round(gone,3))
                    laps.append(lap);segment('flying',gone,compound);segment('void',end,compound)
                    continue
                laps.append(lap);segment('flying',at+tm,compound)
            if at>=span:break
            if span-at<base*1.1:
                segment('in',span,compound);break
            segment('in',at+base*rnd.uniform(1.06,1.14),compound)
            segment('pit',at+rnd.uniform(30,85),compound)  # garage/setup work, not a synchronized pit wave
            stint+=1
        out.append(dict(id=r['id'],name=r['name'],team=r.get('team',''),name_identity=r.get('name_identity'),laps=laps,segments=segments))
    return out
