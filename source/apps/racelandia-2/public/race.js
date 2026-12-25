/* Fixed-step solo field model. Keep the arithmetic in sync with race_engine.py. */
const PIT_LANE=1.6;   // the fast lane of the pit lane is this far from its centre on one side, the working lane at the garages on the other
const DT=.1, TYRES={S:[1.018,.000015],M:[1,.000009],H:[.986,.000005],I:[.91,.000011],W:[.86,.000008]};
// Water on the track: speed is scaled by 1/sqrt(1+(water/WD)^1.2). Keep in sync with race_engine.py.
const WD={S:.7,M:.7,H:.7,I:5,W:20};   // the rain tyres are made for water: little of their pace goes with it
export function waterAt(cfg,t){const w=cfg.weather||{};if(w.curve?.length){const c=w.curve,x=Math.max(0,t-cfg.lights)/(w.cstep||60),i=Math.min(c.length-1,Math.floor(x)),j=Math.min(c.length-1,i+1);return c[i]+(c[j]-c[i])*Math.min(1,x-i);}const u=Math.min(1,Math.max(0,(t-cfg.lights)/Math.max(1,w.span??840)));return (w.w0||0)+((w.w1||0)-(w.w0||0))*u;}
const waterFactor=(c,w)=>w>0?1/Math.sqrt(1+(w/WD[c])**1.2):1;
// the grip of a compound on this much water: the strategist's way of telling which tyres the track wants
export const compoundGrip=(c,w)=>TYRES[c][0]*waterFactor(c,w);
// The time a car stands in its box: the stop of its crew, fixed in advance for every stop it can make. Keep in sync with race_engine.py.
// What it takes the crew to fit one spare part, in seconds (mirrored in race_engine.py and sim.js).
export const SWAP_SECONDS={frontWing:4,rearWing:4,floor:10,suspension:10,brakes:8,battery:8,engine:15,gearbox:15};
export const serviceSeconds=service=>Object.keys(service||{}).reduce((a,p)=>a+(SWAP_SECONDS[p]??10),0);
export function pitDuration(e,stops,tyres,wing,service){const table=e.pit_times,hasTable=table&&table.length;if(service&&Object.keys(service).length){if(!hasTable)return (tyres?2.8:.8)+serviceSeconds(service);const row=table[Math.min(stops,table.length-1)];return (tyres?row.tyre:.8)+serviceSeconds(service);}if(!hasTable)return (tyres?2.8:.8)+(wing?6:0);const row=table[Math.min(stops,table.length-1)];return tyres&&wing?row.both:tyres?row.tyre:row.repair;}
const mod=(a,b)=>((a%b)+b)%b,round=(a,n=4)=>Math.round((a+Number.EPSILON)*10**n)/10**n;
function profileSpeed(speeds, fraction, interpolate) {
  const sample = fraction * speeds.length;
  const i = Math.min(speeds.length - 1, Math.floor(sample));
  return interpolate ? speeds[i] + (speeds[(i + 1) % speeds.length] - speeds[i]) * (sample - i) : speeds[i];
}
// Energy is measured in MJ and power in MW. Keep in sync with race_engine.py.
function fitErs(car, design, chargeFraction) {
  const wear = car.parts.battery ?? 0;
  car.ers_capacity = 4 * (1 - .5 * wear) * (design.ersK ?? 1);
  car.ers_power = .12 * (1 - .3 * wear) * (design.ersPK ?? 1);
  car.ers_charge = car.ers_capacity * chargeFraction;
}

// manual driver modes of the race: saving is slower, wears the tyres less and keeps off the battery
const SAVE_PACE = .975, SAVE_WEAR = .7, MODE_PUSH_EMPTY = .06, MODE_THREAT_SECONDS = 1;
const PUSH_POWER = .86, PUSH_BUDGET = 1;

function ersPower(car, base, upcoming, top) {
  if (car.mode === 'save') return 0;
  if (car.v < 24 || base < top * .55 || upcoming < base - .8) return 0;
  const overtake = car.ers_overtake;
  if (!car.ers_push && (!overtake || car.ers_charge < .25 * car.ers_capacity)) return 0;
  const limit = (car.ers_push ? 3.5 : 0) + (overtake ? .5 : 0);
  return Math.max(0, Math.min(car.ers_power * (overtake ? 1.5 : 1),
    car.ers_charge / DT, (limit - car.ers_spent) / DT));
}

function settleErsLap(car, cars) {
  const stamp = car.ers_line;
  car.ers_overtake = stamp !== null && cars.some(other => other !== car && !other.dnf && other.finish === null && other.laps === car.laps
    && other.ers_line !== null && stamp - other.ers_line > 0 && stamp - other.ers_line <= 1 + 1e-9);
  const craft = car.e.racecraft ?? .5;
  car.ers_push = !car.ers_push && car.ers_charge >= car.ers_capacity * (.54 - .16 * craft);
  car.ers_spent = 0;
}

// Circuits carry the two timing points in the server's race config.
function fitRaceErs(car, design) {
  const wear = car.parts.battery ?? 0;
  const capacity = Math.max(.3, 1 + 1.6 * ((design.ersK ?? 1) - 1));
  const power = Math.max(.3, 1 + 1.6 * ((design.ersPK ?? 1) - 1));
  car.ers_capacity = Math.min(4, 2.8 * capacity) * (1 - .5 * wear);
  car.ers_power = Math.min(.350, .220 * power) * (1 - .3 * wear);
  car.ers_charge = car.ers_capacity * .55;
}

function raceErsRequest(car, speed, base, upcoming, top) {
  const craft = car.e.racecraft ?? .5, saving = car.mode === 'save', pushing = car.mode === 'push';
  // full power is the overtaking mode only: within a second of the car ahead at the detection line, whatever the driver mode is
  const attack = !saving && car.ers_overtake && car.ers_charge > .12 * car.ers_capacity;
  if (speed < 24 || base < top * .56) return 0;
  if (upcoming < base - 1.0 && base > top * .78) {
    if (!attack && car.ers_charge < car.ers_capacity * .90) {
      return -Math.max(0, Math.min(.16 * (.65 + .35 * craft), (car.ers_capacity - car.ers_charge) / DT,
        (8.5 - car.ers_harvested) / DT));
    }
    return 0;
  }
  if (saving || upcoming < base - .65 || !(car.ers_push || attack || pushing)) return 0;
  const kph = speed * 3.6;
  const normal = Math.min(1.8 - .005 * kph, 6.9 - .020 * kph), full = 7.1 - .020 * kph;
  // pushing leans on the battery harder than automatic (more power, a bigger lap budget, no reserve held back) and stays below full power
  const taper = attack ? full : pushing ? (normal + full) / 2 : normal;
  let power = car.ers_power * (.74 + .26 * craft) * (attack ? 1 : pushing ? PUSH_POWER : .72);
  if (!attack && !pushing) power *= Math.min(1, car.ers_charge / (car.ers_capacity * (.49 - .22 * craft)));
  const available = car.ers_budget + (attack ? 1.4 : pushing ? PUSH_BUDGET : 0) - car.ers_spent;
  return Math.max(0, Math.min(power, taper, car.ers_charge / DT, available / DT));
}

function ersGate(old, next, length, fraction, t) {
  const offset = fraction * length;
  const index = Math.floor((old - offset) / length) + 1;
  const point = index * length + offset;
  return old < point && point <= next ? [index, t - DT * (next - point) / (next - old)] : null;
}

// The timing gap as in real racing: how much later the car behind passed the last timing point than the car ahead. Each car
// keeps the times it went through 100 timing points a lap (marks, written by Race.step); only for the timing screen,
// so race_engine.py has no mirror of it. Without marks yet (the grid) it falls back to distance over speed.
export const MARKS_PER_LAP=100;
export function raceGap(leader,car,length){
  const distance=Math.max(0,leader.p-car.p),laps=Math.floor(distance/length+1e-9);
  // as the timing screens do: the figure changes at each timing point the car behind goes through, not in between
  const m=leader.marks,o=car.marks,i=Math.floor(car.p/(length/MARKS_PER_LAP));
  if(m&&o&&car.p>=0&&i>=0&&i<m.length&&!Number.isNaN(m[i])&&!Number.isNaN(o[i]))return {laps,seconds:Math.max(0,o[i]-m[i])};
  return {laps,seconds:distance/Math.max(20,leader.v)};
}
// the moments a car went through the timing points it passed since the last step, between its old and new position
function markTimes(c,t,L){
  if(!c.marks)return;
  const seg=L/MARKS_PER_LAP,p0=c.mark_p??c.p,t0=c.mark_t??t;
  for(let i=Math.max(0,Math.floor(p0/seg)+1);i*seg<=c.p&&i<c.marks.length;i++){if(!Number.isNaN(c.marks[i]))continue;const u=c.p>p0?(i*seg-p0)/(c.p-p0):1;c.marks[i]=t0+(t-t0)*Math.min(1,Math.max(0,u));}
  c.mark_p=c.p;c.mark_t=t;
}
// Stable passing intentions and following distances in track coordinates.
// Keep this arithmetic mirrored in race_engine.py.
// How far either side of the racing line a car may be, so that it stays inside the track.
function laneLimits(P,frac){
  const lo=P.off?P.off[Math.min(P.off.length-1,Math.trunc(frac*P.off.length))]:0,room=(P.half||6)-1.3;
  return [-room-lo,room-lo];
}
// How much of the straight is left before the speed plan drops for a corner: a pass needs that much room.
function passRoom(P,frac,L){
  const n=P.speeds.length,i0=Math.trunc(frac*n)%n,v0=P.speeds[i0],seg=L/n;
  // no passing in the slow part of the lap: a pass is made on the fast stretches
  const vmax=P._vmax||(P._vmax=Math.max(...P.speeds));
  if(v0<.6*vmax)return 0;
  for(let k=1;k*seg<700;k++)if(P.speeds[(i0+k)%n]<.8*v0)return k*seg;
  return 700;
}
// A repeatable pseudo-random number from a text (the same in the browser and on the server).
// The recovery truck is a calculation, not something seen on the track (mirrored in race_engine.py): it leaves the pit box,
// drives to the car at 50 km/h by the shorter way round, hooks it and brings it back. Meanwhile the field runs behind the
// safety car; if that has gone a lap and the car is still on the track, the race is stopped (red flag), the cars line up
// at the pit lane and, when the truck is back, restart behind the safety car to the finish line.
const TOW_SPEED=50/3.6,TOW_DISPATCH=10,TOW_HOOK=20,SC_SPEED=26;
function hash01(s){let h=2166136261;for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619);}h^=h>>>13;h=Math.imul(h,1274126177);h^=h>>>16;return (h>>>0)/4294967296;}
// Traffic version 4 (mirrored in race_engine.py): a car close behind another on a fast stretch is in its slipstream and
// gains top speed, up to TOW at 3 m and nothing at TOW_RANGE; the gain fades over a second once out of it, so a car that
// pulls out keeps its run for a moment. Passes may end in the braking zone (BRAKE_ZONE more room), it is enough to get
// alongside, and cars follow closer, ready to attack. Older race configurations keep the earlier rules.
const TOW=.035,TOW_RANGE=80,TOW_EASE=.125,BRAKE_ZONE=60;
// Traffic version 6 (mirrored in race_engine.py): a car at its following distance or further back never aims below the
// speed of the car ahead, so it no longer drops back when that car slows; closer in, it drifts back slowly to that distance.
// A car leaving the pit lane waits at its end until nobody on the track is about to pass the exit, and comes back to the
// racing line only when the line beside it is free; should a car still be where it merges, the two touch.
// Traffic version 7 (mirrored in race_engine.py): the pit lane leaves the racing line over the stretch after the pit entry and
// joins it again over the stretch before the pit exit, as it is drawn (sim.js buildPit). A car in the pit lane there is on the
// track for the others: they follow it or drive round it, and it follows them. A car leaving waits where its lane begins to
// join the track, not at the end of it, and if two cars still meet there they touch instead of driving through each other.
// Traffic version 8 (mirrored in race_engine.py): a clearly quicker car behind another pulls out to attack even when it is still
// some way back: it gets the tow and the battery on the straight and only has to be alongside by the braking zone. Before, it
// pulled out only when it was a few metres behind, so a quicker car followed for many laps. The overtaking mode of the battery
// is given to a car within ATTACK_WINDOW seconds of the car ahead at the detection line (it was one second).
// ...and a chasing car keeps close behind the car ahead (metres per m/s of speed added to 6 m), to stay under a second of it
// even in the slow corners, as in Formula 1, so the tow and the battery are there when the chance comes.
const CHASE_REACH=4,ATTACK_WINDOW=1,FOLLOW_BASE=.08,FOLLOW_PATIENCE=.04,FOLLOW_BOT=.12;
const smooth=(x,a,b)=>{const u=Math.min(1,Math.max(0,(x-a)/(b-a)));return .5-.5*Math.cos(Math.PI*u);};
const pitRamps=P=>({inEnd:1-(1-P.pitIn)*60/90,outStart:P.pitOut*40/75});
// how far to the side of the racing line a car in the pit lane is, as drawn; null where the pit lane is beside the track
function pitSide(c,P,L){
  const f=mod(c.p,L)/L,r=pitRamps(P);let w;
  if(f>=P.pitIn&&f<r.inEnd)w=smooth(f,P.pitIn,r.inEnd);
  else if(f>r.outStart&&f<P.pitOut)w=1-smooth(f,r.outStart,P.pitOut);
  else return null;
  const lo=P.off?P.off[Math.min(P.off.length-1,Math.trunc(f*P.off.length))]:0,half=P.half||6,side=w*(-(half+6)-lo)+c.lane;
  return side+lo>-(half+1.2)?side:null;
}
function trafficPlan(c,states,L,target,base,neutral,launch,personal=false,room=1e9,lim=[-99,99],top=0,v5=false,v6=false,v8=false){
  const v4=top>0;
  const ch=c.e.character||{},attack=(ch.aggression??50)/100,defence=(ch.defence??50)/100,patience=(ch.patience??50)/100,craft=Math.max(0,Math.min(1,c.e.racecraft??.5));
  const own=c.e.id,peers=states.filter(a=>a.id!==own&&!a.dnf&&a.finish===null&&a.pit===c.pit);
  // karts are all alike and the juniors close in skill: a smaller speed edge is enough to try a pass
  const KART_EAGER=c.e.kart?.4:1;
  const longitudinal=a=>mod(a.p-c.p+L/2,L)-L/2;
  // Traffic version 5: a car far below its own pace (a bad launch, after a spin, crawling) with nobody in front of it
  // holding it up is judged by how fast it really goes, anywhere on the track, there is room to drive round it, and a
  // car close behind may pull out beside it as long as it is not overlapping it.
  const held=a=>peers.some(b=>b.id!==a.id&&mod(b.p-a.p,L)>1e-6&&mod(b.p-a.p,L)<25&&Math.abs(b.lane-a.lane)<2.2);
  const slow=a=>v5&&a.v<.6*a.kp*base&&(launch?a.v+3<.5*peers.reduce((m,x)=>Math.max(m,x.v),c.v):target>a.v+3)&&!held(a);   // at the start everyone is slow: only a car far behind the others' launch counts
  const safe=lane=>peers.every(a=>{
    const d=longitudinal(a),room=(c.pit?5.8:8)+Math.abs(c.v-a.v)*.3;
    if(v5&&!c.pit&&(d>5.5&&slow(a)||d<-5.5&&Math.abs(a.lane-lane)>=2.2))return true;   // nor does a car behind that is not in the lane he moves to
    return Math.abs(d)>=room||a.lane<Math.min(c.lane,lane)-2.2||a.lane>Math.max(c.lane,lane)+2.2;
  });
  if(v4){
    let tow=0;
    if(!c.pit&&!neutral&&!launch&&base>=.7*top)for(const a of peers){const d=longitudinal(a);if(d>3&&d<TOW_RANGE&&Math.abs(a.lane-c.lane)<3.5)tow=Math.max(tow,TOW*(1-d/TOW_RANGE));}
    c.tow=(c.tow||0)+(tow-(c.tow||0))*TOW_EASE;
    target*=1+c.tow;
  }
  let yielding=null;
  if(personal&&!neutral&&!c.pit){
    yielding=peers.find(a=>a.id===c.blue_for&&a.p-c.p>L*.5&&longitudinal(a)>-180&&longitudinal(a)<12)||null;
    if(!yielding)yielding=peers.filter(a=>a.p-c.p>L*.5&&longitudinal(a)<0&&longitudinal(a)>-140&&a.v>=c.v-.3).sort((a,b)=>Math.abs(longitudinal(a))-Math.abs(longitudinal(b)))[0]||null;
  }
  if(personal){if(yielding&&c.blue_for!==yielding.id)c.yield_lane=yielding.lane>.5?-2.8:2.8;c.blue_for=yielding?.id||null;}
  let lane=launch?(c.e.grid%2===0?-1.4:1.4):0;
  if(c.pit){lane=c.pit_lane??0;c.pass_id=null;if(Math.abs(lane-c.lane)>.1&&!safe(lane)){lane=c.lane;if(c.serviced)target=0;}}
  else if(neutral){c.pass_id=null;if(!safe(lane))lane=c.lane;}
  else if(yielding){
    c.pass_id=null;c.defend_id=null;
    lane=c.yield_lane;
    if(!safe(lane))lane=c.lane;
    target*=.82;
  }
  else {
    // Every car drives its racing line. It leaves it only to pass, and only if it judges the pass can work: the car
    // ahead is clearly slower, there is enough straight left to get by, and the side is free and inside the track.
    // How it judges is his own: a bold driver accepts less room, a patient one more, and the less racecraft he has the
    // worse his estimate. The judgement can be wrong, and then the pass fails and he drops back in line.
    let reach=v4?(personal?45+attack*30:60):personal?30+attack*25:45;
    if(KART_EAGER<1)reach=Math.min(reach,24);   // a kart pulls out only when it has caught up with the one ahead
    const pace=a=>slow(a)?a.v:a.kp*base;   // otherwise what the other car could do here, not what a car in front of it lets it do now
    const judge=a=>{
      const crawling=slow(a),closing=target-pace(a);
      if(!(base>30||crawling)||closing<=(v4?(personal?.6-.3*attack*craft+.15*patience:.3):personal?1.2-.5*attack*craft+.2*patience:.4)*KART_EAGER)return false;
      const needed=(longitudinal(a)+(v4?5:14))*target/closing,error=(hash01(own+'>'+a.id+':'+Math.floor(c.p/L))-.5)*1.2*(1-craft);
      const limit=v4?(room>0?room+BRAKE_ZONE:0):room;
      return needed*KART_EAGER*(1.15-.5*(attack-.5)-.2*(patience-.5))*(1+error)<=(crawling?Math.max(limit,60):limit)*(v8?CHASE_REACH:1);
    };
    const passed=peers.find(a=>a.id===c.pass_id);
    if(passed){
      const d=longitudinal(passed);
      if(d<=-10){
        // clear of that car: if the next one ahead looks passable too, he goes on without returning to the line
        const next=peers.filter(a=>a.id!==passed.id&&longitudinal(a)>0&&longitudinal(a)<reach+15&&Math.abs(a.lane-c.pass_lane)>=2.4).sort((a,b)=>(Math.round(longitudinal(a)*1e6)-Math.round(longitudinal(b)*1e6))||(a.id<b.id?-1:a.id>b.id?1:0))[0];
        if(personal&&next&&judge(next)&&safe(c.pass_lane)){c.pass_id=next.id;lane=c.pass_lane;}
        else c.pass_id=null;
      }
      // carry on while level or behind the other car and still quicker than it; if not, back to the line
      else if(Math.abs(d)<70&&(d<6||target>pace(passed)+(KART_EAGER<1?-.5:.2)))lane=c.pass_lane;
      else c.pass_id=null;
    }
    if(!c.pass_id){
      const obstructing=peers.filter(a=>longitudinal(a)>0&&longitudinal(a)<reach&&Math.abs(a.lane-c.lane)<2.2).sort((a,b)=>(Math.round(longitudinal(a)*1e6)-Math.round(longitudinal(b)*1e6))||(a.id<b.id?-1:a.id>b.id?1:0))[0];
      if(obstructing&&judge(obstructing)){
        const preferred=personal&&obstructing.blue_for===own?-obstructing.yield_lane:c.lane;
        const choices=[-2.8,2.8].filter(v=>v>=lim[0]&&v<=lim[1]).sort(KART_EAGER<1?((a,b)=>{const m=v=>Math.round((v>0?lim[1]-v:v-lim[0])*10)/10;return m(b)-m(a)||Math.abs(a-preferred)-Math.abs(b-preferred);}):((a,b)=>Math.abs(a-preferred)-Math.abs(b-preferred)));   // a kart takes the side with more free track
        const choice=choices.find(v=>Math.abs(v-obstructing.lane)>=2.4&&safe(v));
        if(choice!==undefined){c.pass_id=obstructing.id;c.pass_lane=choice;lane=choice;}
      }
    }
    // A car that is being chased keeps to its line: it neither gives way nor moves across to block.
    // Back to the line is always allowed; a car only holds its lane when the lane it wants is blocked.
    if(lane!==0&&!safe(lane))lane=c.lane;
    else if(v6&&c.merging&&!safe(lane))lane=c.lane;   // a car out of the pit lane joins the line only beside free track
  }
  lane=Math.max(lim[0],Math.min(lim[1],lane));
  // Limit sideways speed and keep an existing passing lane until fully clear.
  // The car stays on the tarmac: a lane is measured from the racing line, which itself is not always in the middle.
  const step=c.pit&&c.pit_lane!=null?.45:.15;   // a car turns into its box and back into the lane quickly
  const next=c.lane+Math.max(-step,Math.min(step,(lane-c.lane)*DT*(step>.2?5:1.4)));
  let ahead=null,gap=1e9;
  for(const a of peers){const d=mod(a.p-c.p,L);if(d>1e-6&&d<L-1e-6&&d<gap&&((neutral&&!c.pit)||Math.min(Math.abs(a.lane-c.lane),Math.abs(a.lane-next))<2.2)){ahead=a;gap=d;}}
  if(ahead&&v6){
    const keep=(neutral&&!c.pit?12:6)+c.v*(v8?(personal?FOLLOW_BASE+FOLLOW_PATIENCE*patience:FOLLOW_BOT):personal?.12+.12*patience:.2),room=gap-keep;
    const closing=ahead.v+(room-Math.max(0,c.v-ahead.v)*.8)*.7;
    target=Math.min(target,Math.max(0,room>=0?Math.max(closing,ahead.v):ahead.v+room*.3));
  }
  else if(ahead){
    const desired=(neutral&&!c.pit?12:6)+c.v*(v4?(personal?.12+.12*patience:.2):personal?.25+.2*patience:.35)+Math.max(0,c.v-ahead.v)*.8;
    target=Math.min(target,Math.max(0,ahead.v+(gap-desired)*.7));
  }
  return {lane:next,ahead,gap,target};
}
// The tyre rule of a race: two different dry compounds must be used, unless rain tyres (intermediate or wet) are used.
// A car that finishes without it is disqualified.
export function tyreRuleMet(used){
  const u=new Set(used);
  return u.has('I')||u.has('W')||['S','M','H'].filter(x=>u.has(x)).length>=2;
}
// A computer driver changing his plan while he drives (mirrored in race_engine.py): rain that came or went, or tyres worn out.
// The better the driver, the sooner he sees it. Returns the tyre to stop for, or null to stay out.
function reactTyre(c,e,lap,wn,wa){
  const comp=c.compound,need=wa>1.1?'W':wa>.15?'I':null;let want=null;
  if(comp==='S'||comp==='M'||comp==='H')want=need;
  else if(comp==='I')want=wn<.05&&wa<.05?'M':null;
  else if(wa<.8)want=wn<.05&&wa<.05?'M':'I';
  if(want){
    let mis=c.mis;
    if(!mis||mis[0]!==want)mis=c.mis=[want,lap];
    const delay=e.racecraft>=.66?0:e.racecraft>=.5?1:2;
    return lap-mis[1]>=delay?want:null;
  }
  c.mis=null;
  if(c.wear>.8)return need||(comp==='I'||comp==='W'?comp:comp!=='H'?'H':'M');
  return null;
}
export function skillSpeed(e,base,upcoming,water,t,distance,length,fatigue){
  const sk=e.driver_skills;if(!sk)return 1;
  const bend=Math.max(0,Math.min(1,(65-base)/45)),braking=upcoming<base-2?1:0;
  const variation=.5+.5*Math.sin(t*.7+e.grid),lapse=Math.max(0,Math.sin((t+e.grid*1.37)*.33))**16;
  let factor=(1+.18*(sk.cornering-.5)*bend)*(1+.14*(sk.braking-.5)*braking);
  factor*=1-.04*(1-sk.consistency)*variation;
  factor*=1-.18*(1-sk.focus)*lapse;
  factor*=1-.10*Math.min(1,water/.6)*(1-sk.wet);
  factor*=1-.015*(1-sk.feedback)*Math.exp(-Math.max(0,distance)/(length*3));
  factor*=1-.08*fatigue*bend*(1+(1-sk.fitness));   // a tired driver loses time in the bends, never on the straights
  return factor;
}

export class Race {
  constructor(cfg,commands=[]){
    this.cfg=cfg;this.commands=commands.slice();this.command_index=0;this.t=0;this.sc_until=0;this.safety_cars=[];this.triggered=new Set();this.done=false;this.events=[];this.contact_damage={};this.rolled=new Set();this.flag='green';this.sc_ref=0;this.red_at=0;this.leader=null;this.restart_p=0;this.tow_free_at=0;this.extra=0;this.red_flags=[];
    this.laps_by={};this.bests={};this.bestAt={};this.lasts={};for(const e of cfg.entries)if(e.mine)this.laps_by[e.id]=[];this.player_laps=this.laps_by.player||[];this.length=cfg.profile.length;
    this.profileTop = cfg.profile.speeds.reduce((top, speed) => Math.max(top, speed), 0);
    this.ers = !!cfg.ers && !cfg.kart;
    this.ersLines = this.ers && cfg.ers_version === 2 ? cfg.ers_lines : null;
    this.cars=cfg.entries.map(e=>({e,parts:{...(e.parts||{})},hold:null,clear_at:null,pen_due:0,stop_pen:0,stall_until:0,p:-8-e.grid*7,v:0,lane:e.grid%2===0?-1.4:1.4,pass_id:null,pass_lane:0,blue_for:null,yield_lane:0,defend_id:null,defend_lane:0,compound:e.compound,wear:e.wear0||0,request_set:null,request_tyres:true,request_wing:false,wing:e.front_wing_wear||0,wing_stops:[],fuel:e.fuel,pit:false,box:null,stop_until:0,serviced:false,request:null,stops:0,used:[e.compound],dnf:null,finish:null,penalty:0,lap_start:cfg.lights,sector_start:cfg.lights,sectors:[],lap_pit:false,mode:null,laps:0}));
    // each car keeps its own sets: one taken off goes back on with the wear it came off with
    for(const c of this.cars)if(c.e.sets){c.sets={...c.e.sets};c.set_id=c.e.set0??null;}
    if (this.ers) for (const car of this.cars) {
      if (this.ersLines) {
        fitRaceErs(car, car.e.ers_design ?? {});
        Object.assign(car, {ers_push: true, ers_overtake: false, ers_spent: 0, ers_harvested: 0, ers_budget: 4.2,
          ers_kw: 0, ers_state: 'idle', ers_detection: null, ers_last: null});
      } else {
        fitErs(car, car.e.ers_design ?? {}, .25);
        Object.assign(car, {ers_push: false, ers_overtake: false, ers_spent: 0, ers_line: null});
      }
    }
    for(const c of this.cars){c.marks=new Float64Array(this.cfg.laps*MARKS_PER_LAP+2).fill(NaN);if(c.p>=0)c.marks[Math.floor(c.p/(this.length/MARKS_PER_LAP))]=0;}
    this.by_id={};for(const c of this.cars)this.by_id[c.e.id]=c;
  }
  order(){return this.cars.slice().sort((a,b)=>Number(!!a.dnf)-Number(!!b.dnf)||Number(a.finish===null)-Number(b.finish===null)||((a.finish!==null?a.finish+a.penalty:-a.p)-(b.finish!==null?b.finish+b.penalty:-b.p))||a.e.id.localeCompare(b.e.id));}
  // The chance that one of the team's own cars crashes on the lap it is starting: what the parts have worn to by now
  // (they wear as the race goes) and how tired the driver is. Changing a part at the box lowers it from then on.
  crashChance(c,L){
    const cfg=this.cfg,e=c.e,km=c.p/1000/cfg.wear_km;
    const worst=Math.max(0,...Object.entries(cfg.wear_rates).map(([k,r])=>Math.min(1,(c.parts[k]||0)+r*km)));
    const total=.03+worst*.04+(1-(e.energy??100)/100)*.10;      // over the stretch of the race in which crashes can happen
    const window=Math.max(1,Math.floor(cfg.laps*7/12+.5));
    return 1-Math.pow(1-total,1/window);
  }
  // The chance that a pass ends in contact when two cars are alongside: how well the attacker judges it (racecraft, nerve, how
  // bold he is and how tired), how quickly the defender reacts, and how wet the track is.
  contactChance(a,d,t){
    const ea=a.e,ska=ea.driver_skills||{},skd=d.e.driver_skills||{};
    const attack=((ea.character||{}).aggression??50)/100,craft=Math.max(0,Math.min(1,ea.racecraft??.5));
    const water=waterAt(this.cfg,t),rain=.012*Math.min(1,water/3);   // the more water on the track, the more likely
    // dry tyres in the wet (the attacker's and, less, the defender's) and wet tyres on a dry track slide much more
    const wrong=(a.compound!=='I'&&a.compound!=='W'&&water>.3?.02*Math.min(1,water/1.5):0)+(d.compound!=='I'&&d.compound!=='W'&&water>.3?.01*Math.min(1,water/1.5):0)+((a.compound==='I'||a.compound==='W')&&water<.05?.005:0);
    return .004+.03*(1-craft)*(.4+attack)+.02*(1-(ska.composure??.5))+.012*(1-(skd.reflexes??.5))+rain+wrong+.02*(1-(ea.energy??100)/100);
  }
  // The end of the pit lane is clear when no car on the track is within two seconds of it or just past it.
  exitClear(c,exit,L,join=false){
    // traffic version 7 (join): seen from where the lane starts to join the track, the car needs a little longer to get there
    return this.cars.every(o=>{if(o===c||o.pit||o.dnf||o.finish!==null)return true;const d=mod(o.p-exit+L/2,L)-L/2;return join?!(d>-(o.v*2.5+20)&&d<15):!(d>-(o.v*2+12)&&d<10);});
  }
  checkContacts(t,L){
    if(!this.cfg.wear_rates||this.flag!=='green')return;
    // a car joining from the pit lane that is still on top of another car touches it (no roll whether it happens)
    for(const a of this.cars){
      if(!a.merging||a.dnf||a.finish!==null||a.pit)continue;
      for(const d of this.cars){
        if(d===a||d.dnf||d.finish!==null||d.pit)continue;
        if(Math.abs(mod(d.p-a.p+L/2,L)-L/2)>=4.5||Math.abs(d.lane-a.lane)>=1.8)continue;
        const key=`${a.e.id}>${d.e.id}:merge:${Math.floor(a.p/L)}`;
        if(this.rolled.has(key))continue;
        this.rolled.add(key);a.merging=false;this.contact(a,d,key,t,L);
        if(this.flag!=='green')return;
        break;
      }
    }
    // traffic version 7: the same for a car in the pit lane where the lane runs on the track
    if((this.cfg.traffic_version||0)>=7&&t>(this.cfg.pit_from||0)+.00001)for(const a of this.cars){
      if(!a.pit||a.dnf||a.finish!==null)continue;
      const side=pitSide(a,this.cfg.profile,L);if(side==null)continue;
      for(const d of this.cars){
        if(d===a||d.dnf||d.finish!==null||d.pit)continue;
        if(Math.abs(mod(d.p-a.p+L/2,L)-L/2)>=4.5||Math.abs(d.lane-side)>=1.8)continue;
        const key=`${a.e.id}>${d.e.id}:pitlane:${Math.floor(a.p/L)}`;
        if(this.rolled.has(key))continue;
        this.rolled.add(key);this.contact(a,d,key,t,L);
        if(this.flag!=='green')return;
        break;
      }
    }
    for(const a of this.cars){
      if(a.dnf||a.finish!==null||a.pit||!a.pass_id)continue;
      const d=this.by_id[a.pass_id];
      if(!d||d.dnf||d.finish!==null||d.pit)continue;
      if(Math.abs(mod(d.p-a.p+L/2,L)-L/2)>7)continue;               // not alongside
      const key=`${a.e.id}>${d.e.id}:${Math.floor(a.p/L)}`;
      if(this.rolled.has(key))continue;
      this.rolled.add(key);
      if(hash01(`${this.cfg.seed}:contact:${key}`)<this.contactChance(a,d,t)){this.contact(a,d,key,t,L);if(this.flag!=='green')break;}
    }
  }
  // Two cars touch. How hard is rolled; so is who is to blame: usually the one who attacked, sometimes the one who closed the door.
  contact(a,d,key,t,L){
    const seed=this.cfg.seed,u=hash01(`${seed}:tier:${key}`),tier=u<.62?'touch':u<.90?'spin':'crash';
    const [guilty,victim]=hash01(`${seed}:fault:${key}`)<.72?[a,d]:[d,a];
    this.events.push({t:round(t,2),type:'contact',id:guilty.e.id,other:victim.e.id,tier});
    const hit=tier==='touch'?.08:.12;
    for(const x of [a,d]){x.wing=Math.min(1,x.wing+hit);if(x.e.mine)this.contact_damage[x.e.id]=round((this.contact_damage[x.e.id]||0)+hit,4);}
    if(tier==='touch'){a.v*=.9;d.v*=.9;this.penalise(guilty,5,victim,t);}
    else if(tier==='spin'){victim.v=0;victim.stall_until=t+6;guilty.v*=.8;this.penalise(guilty,10,victim,t);}
    else{this.crashCar(victim,t,L);if(hash01(`${seed}:both:${key}`)<.5)this.crashCar(guilty,t,L);else this.penalise(guilty,10,victim,t);}
  }
  // A time penalty: served in the next stop, which is that much longer, or added to the finishing time.
  penalise(c,seconds,other,t){c.pen_due+=seconds;this.events.push({t:round(t,2),type:'penalty',id:c.e.id,other:other.e.id,secs:seconds});}
  // The same for the computer's cars: what the driver is good at and how good the car is.
  rivalChance(e){
    const sk=e.driver_skills,s=(sk.focus+sk.composure+sk.consistency+sk.cornering)/4;
    const total=.015+.05*(1-s)+.02*(1-Math.min(1,(e.car_level??20)/50));
    const window=Math.max(1,Math.floor(this.cfg.laps*7/12+.5));
    return 1-Math.pow(1-total,1/window);
  }
  rollCrashes(t,L){
    const cfg=this.cfg;
    if(!cfg.wear_rates)return;                                    // a race configured before crashes were rolled lap by lap
    if(this.flag!=='green'){for(const c of this.cars)c.crash_at=null;return;}   // no new crash while the track is neutral
    for(const c of this.cars){
      const e=c.e;
      if(c.dnf||c.finish!==null)continue;
      if(c.crash_at!=null){
        if(c.p>=c.crash_at){c.crash_at=null;this.crashCar(c,t,L);if(this.flag!=='green')break;}
        continue;
      }
      const lap=Math.floor(c.p/L);
      if(lap<1||lap<=(c.risk_lap||0))continue;
      c.risk_lap=lap;
      if(!(cfg.laps*3/12<=lap&&lap<=cfg.laps*10/12))continue;
      const chance=e.mine?this.crashChance(c,L):this.rivalChance(e);
      if(hash01(`${cfg.seed}:crash:${e.id}:${lap}`)<chance)c.crash_at=(lap+.04+.9*hash01(`${cfg.seed}:crashat:${e.id}:${lap}`))*L;   // it happens somewhere on this lap
    }
  }
  // The car stops where it is; the truck is on its way. The track is neutral until the last car is off it.
  crashCar(c,t,L){
    c.dnf='crash';c.v=0;
    const delta=mod(c.p-this.cfg.profile.pitBox*L,L),distance=Math.min(delta,L-delta);
    const clear=round(Math.max(t+TOW_DISPATCH,this.tow_free_at)+2*distance/TOW_SPEED+TOW_HOOK,3);
    this.extra+=clear-t;this.tow_free_at=clear;c.clear_at=clear;
    this.sc_until=Math.max(this.sc_until,clear);this.safety_cars.push({t,end:clear,id:c.e.id});
    if(this.flag==='green'){this.flag='sc';const runners=this.cars.filter(x=>!x.dnf&&x.finish===null).map(x=>x.p);this.sc_ref=runners.length?Math.max(...runners):c.p;
      // The lap the leader is on does not count. The two laps after it do, and the field comes in at the pit entry of the
      // second one, before it crosses the line again, if the track is still not clear by then.
      this.red_at=(Math.floor(this.sc_ref/L)+2)*L+this.cfg.profile.pitIn*L;}
  }
  updateFlag(t,L){
    const f=this.flag;
    if(f==='green')return;
    const runners=this.cars.filter(c=>!c.dnf&&c.finish===null),lead=runners.length?Math.max(...runners.map(c=>c.p)):0;
    if(f==='sc'){
      if(t>=this.sc_until)this.flag='green';
      else if(lead>=this.red_at)this.startRed(t,L);               // two laps behind the safety car and the track is still not clear
    }else if(f==='red'){
      if(t>=this.sc_until)this.startRestart(L,lead);
    }else if(f==='restart'){
      if(lead>=this.restart_p)this.flag='green';
    }
  }
  startRed(t,L){
    this.flag='red';this.red_flags.push(round(t,2));const box=this.cfg.profile.pitBox*L;
    for(const c of this.cars){
      if(c.dnf||c.finish!==null)continue;
      c.hold=box+L*Math.ceil((c.p+25-box)/L);                      // the pit lane ahead of it, where it waits
      c.pit=false;c.box=null;c.serviced=false;c.stop_until=0;c.lap_pit=true;c.released=false;
    }
  }
  startRestart(L,lead){
    this.flag='restart';this.restart_p=(Math.floor(lead/L)+1)*L;
    if(this.restart_p<lead+20)this.restart_p+=L;
    for(const c of this.cars)c.hold=null;
  }
  // Saving ends the moment a car is close behind (under a second), pushing when the battery is spent. Both are
  // functions of the race state only, so the server's copy (race_engine.py) ends them at the same step.
  updateMode(c,snapshot,old,L,neutral){
    if(c.mode==='push'){if(c.ers_charge<MODE_PUSH_EMPTY*c.ers_capacity)c.mode=null;return;}
    if(c.mode!=='save'||neutral||c.pit)return;
    for(const a of snapshot.values()){
      if(a.id===c.e.id||a.dnf||a.finish!==null||a.pit)continue;
      const d=mod(old-a.p,L);
      if(d>0&&d<Math.max(c.v,15)*MODE_THREAT_SECONDS){c.mode=null;return;}
    }
  }
  step(){
    if(this.done)return;
    this.t=round(this.t+DT);const t=this.t,L=this.length,P=this.cfg.profile;
    while(this.command_index<this.commands.length&&this.commands[this.command_index].t<=t+.00001){const cmd=this.commands[this.command_index];this.command_index++;const player=this.by_id[cmd.car||'player'];if(!player||!player.e.mine)continue;
      // the driver's manual mode (v: push / save / auto): takes hold at once and lasts until it is changed or the situation ends it (updateMode)
      if(cmd.mode!==undefined){if(this.ersLines&&!player.dnf&&player.finish===null)player.mode=cmd.mode==='push'||cmd.mode==='save'?cmd.mode:null;continue;}
      if(cmd.retire===true){player.retire_requested=true;player.request=player.compound;player.request_pass=false;continue;}
      // a call to the box taken back before the car has turned into the pit lane
      if(cmd.cancel===true){if(!player.pit&&!player.retire_requested){player.request=null;player.request_pass=false;player.request_set=null;player.request_tyres=true;player.request_wing=false;player.request_wing_unit=null;player.request_service={};}continue;}
      player.request=cmd.compound||player.compound;player.request_pass=cmd.pass===true;player.request_set=cmd.set??null;player.request_tyres=!!cmd.compound;player.request_wing=cmd.wing===true;player.request_wing_unit=cmd.wing_unit??null;player.request_service=cmd.service||{};}
    this.cfg.incidents.forEach((event,i)=>{if(this.triggered.has(i))return;const c=this.cars.find(c=>c.e.id===event.id);if(c.p>=event.distance*L&&c.finish===null&&c.dnf!=='retired'){this.triggered.add(i);c.dnf='crash';c.v=0;const end=t+event.clearance;this.sc_until=Math.max(this.sc_until,end);this.safety_cars.push({t,end,id:event.id});}});
    this.rollCrashes(t,L);this.updateFlag(t,L);this.checkContacts(t,L);{const running=this.cars.filter(x=>!x.dnf&&x.finish===null);let lead=null;for(const x of running){if(!lead||Math.round(x.p*1e6)>Math.round(lead.p*1e6)||(Math.round(x.p*1e6)===Math.round(lead.p*1e6)&&x.e.grid<lead.e.grid))lead=x;}this.leader=lead?lead.e.id:null;}
    const modern=(this.cfg.traffic_version||0)>=2&&t>(this.cfg.traffic_from||0)+.00001;
    // traffic version 4: slipstream and closer racing, and a car that has begun to leave its box finishes leaving it
    const v4=(this.cfg.traffic_version||0)>=4&&t>(this.cfg.passing_from||0)+.00001;
    const v5=(this.cfg.traffic_version||0)>=5&&t>(this.cfg.slow_from||0)+.00001;
    const v6=(this.cfg.traffic_version||0)>=6&&t>(this.cfg.merge_from||0)+.00001;
    const v7=(this.cfg.traffic_version||0)>=7&&t>(this.cfg.pit_from||0)+.00001;
    const boxes=!!this.cfg.pit_boxes,neutral=t<this.sc_until||this.flag!=='green',ordered=this.cars.slice().sort((a,b)=>(Math.round(b.p*1e6)-Math.round(a.p*1e6))||(a.e.grid-b.e.grid)),snapshot=new Map(this.cars.map(c=>[c.e.id,{id:c.e.id,blue_for:c.blue_for,yield_lane:c.yield_lane,p:c.p,v:c.v,kp:c.kp??1,lane:c.lane,pit:c.pit,dnf:c.dnf,finish:c.finish}]));
    // traffic version 7: what the cars on the track see of a car where the pit lane runs on the track, at the place it is drawn
    const onTrack=v7?[...snapshot.values()].map(a=>{const side=a.pit&&!a.dnf&&a.finish===null?pitSide(this.by_id[a.id],P,L):null;return side==null?a:{...a,pit:false,lane:side};}):null;
    const ersCrossings = [];
    const ersActivations = [];
    for(const c of ordered){
      const e=c.e,old=c.p;
      if (this.ersLines) {
        c.ers_kw = 0; c.ers_state = 'idle';
        if (neutral || c.pit || c.dnf) {
          c.ers_overtake = false; c.ers_detection = null;
        } else if (t < c.stall_until) c.ers_overtake = false;
      }
      if(c.dnf||c.finish!==null||t<this.cfg.lights+e.reaction){c.pedal=0;continue;}
      if(t<c.stall_until){c.v=0;c.pedal=0;continue;}
      
      const lap=Math.max(0,Math.trunc(old/L)),frac=mod(old,L)/L;
      if(!e.mine){
        const plan=e.pit_plan;                                    // the stops a computer driver has planned: the lap and the tyre for each
        if(plan){
          const wn=waterAt(this.cfg,t),wa=waterAt(this.cfg,t+e.target*.6);
          if(c.stops<plan.length&&lap>=plan[c.stops].lap){
            // the tyre planned before the start gives way to what the track wants now
            const tyre=plan[c.stops].tyre,need=wa>1.1?'W':wa>.15?'I':null;
            c.request=need||(tyre==='I'||tyre==='W'?'M':tyre);
          }else if(!c.request&&!c.pit&&lap>=(c.react_from||0)&&c.stops<3&&lap<this.cfg.laps-2){
            const want=reactTyre(c,e,lap,wn,wa);
            if(want){c.request=want;c.react_from=lap+3;c.mis=null;}
          }
        }
        else if(e.pit_lap&&lap>=e.pit_lap&&c.stops===0)c.request=e.pit_tyre||'H';
      }
      // traffic version 6: two cars going in at the same time line up one behind the other before the pit entry
      const alongside=v6&&c.request&&!c.pit&&frac>=P.pitIn-.03&&frac<P.pitIn+.025?this.cars.find(o=>o!==c&&!o.dnf&&o.finish===null&&(o.pit||o.request)&&(d=>d>-1e-6&&d<7)(mod(o.p-old+L/2,L)-L/2)&&Math.abs(o.lane-c.lane)<2.4&&(o.pit||mod(o.p-old+L/2,L)-L/2>1e-6||o.e.grid<e.grid)):null;
      // traffic version 7: nor does it turn in across a car going by on the pit side; it lifts and lets that car through
      const crossing=v7&&!alongside&&c.request&&!c.pit&&frac>=P.pitIn-.03&&frac<P.pitIn+.025?this.cars.find(o=>o!==c&&!o.dnf&&o.finish===null&&!o.pit&&o.lane<c.lane-1.5&&Math.abs(mod(o.p-old+L/2,L)-L/2)<8):null;
      if(c.request&&!c.pit&&frac>=P.pitIn&&frac<P.pitIn+.025&&old>0&&!alongside&&!crossing){c.pit=true;c.pit_in_lap=lap+1;c.box=Math.floor(old/L)*L+P.pitBox*L+(boxes?(e.box_off||0):0);c.serviced=!!c.request_pass;c.pass_through=!!c.request_pass;c.request_pass=false;if(c.pass_through)c.request=null;c.lap_pit=true;if(boxes){c.exit=(Math.floor(old/L)+1+P.pitOut)*L;c.ready_at=null;}}
      if(c.pit&&c.serviced&&old>=(c.exit!=null?c.exit:c.box+(1-P.pitBox+P.pitOut)*L)&&(!v6||v7||this.exitClear(c,c.exit!=null?c.exit:c.box+(1-P.pitBox+P.pitOut)*L,L))){c.pit=false;c.box=null;c.serviced=false;c.exit=null;c.ready_at=null;c.pass_through=false;c.released=false;if(v6)c.merging=true;}
      if(c.mode)this.updateMode(c,snapshot,old,L,neutral);
      const [grip,wear_rate]=TYRES[c.compound],base=profileSpeed(P.speeds,frac,this.cfg.interpolate_speed);
      let target=base*65/e.target*grip*(1+.012*(1-Math.exp(-t/540))*Math.max(0,1-waterAt(this.cfg,t)/.5))*waterFactor(c.compound,waterAt(this.cfg,t))*(1-.08*c.wear**2-.27*c.wear**6)*(1-c.fuel*(this.cfg.fuel_k??.0007));
      const fatigue=1-Math.max(0,(e.energy??100)-(e.energy_cost??0)*Math.min(1,Math.max(0,old)/(this.cfg.laps*L)))/100;
      target*=(1+.08*((e.front_wing_wear||0)-c.wing));
      const upcoming=profileSpeed(P.speeds,mod(frac+.012,1),this.cfg.interpolate_speed);
      target*=skillSpeed(e,base,upcoming,waterAt(this.cfg,t),t,old,L,fatigue);
      if(c.mode==='save')target*=SAVE_PACE;
      const freeTarget=target;
      if(neutral&&(this.flag==='green'||c.e.id===this.leader))target=Math.min(target,SC_SPEED);
      if(alongside)target=Math.min(target,Math.max(0,alongside.v-3));
      if(crossing)target=Math.min(target,Math.max(0,crossing.v-3));   // only the leader sets the pace; the others close up on the car ahead
      if(this.flag==='red'&&c.hold!==null)target=Math.min(target,22.22,Math.sqrt(2*9*Math.max(0,c.hold-old)));
      if(c.pit&&v7){
        const r=pitRamps(P);
        if(c.serviced){
          // the car waits where its lane starts to join the track until nobody is about to come by there, then leaves
          // the speed limit behind and joins the track
          const hold=(c.exit!=null?c.exit:c.box+(1-P.pitBox+P.pitOut)*L)-(P.pitOut-r.outStart)*L;
          if(!c.released&&hold-old<60){if(!this.exitClear(c,hold,L,true))target=Math.min(target,22.22,Math.sqrt(2*9*Math.max(0,hold-3-old)));else if(old>=hold-3)c.released=true;}
          if(!c.released)target=Math.min(target,22.22);
        }
        // on the way in the car brakes down to the speed limit by where the pit lane leaves the track, not at once on the racing line
        else target=Math.min(target,frac>=P.pitIn&&frac<r.inEnd?Math.sqrt(22.22**2+2*9*(r.inEnd-frac)*L):22.22);
      }
      if(c.pit){if(!v7)target=Math.min(target,22.22);
        if(v6&&!v7&&c.serviced){const ex=c.exit!=null?c.exit:c.box+(1-P.pitBox+P.pitOut)*L;if(ex-old<50&&!this.exitClear(c,ex,L))target=Math.min(target,Math.sqrt(2*9*Math.max(0,ex-3-old)));}
        const busy=boxes&&this.cars.some(o=>o!==c&&o.pit&&!o.dnf&&o.finish===null&&!o.pass_through&&o.box!=null&&Math.abs(mod(o.box-c.box+L/2,L)-L/2)<1&&
          (o.stop_until>0||o.serviced&&o.p<o.box+12||!o.serviced&&(o.p-o.box>old-c.box+.001||Math.abs(o.p-o.box-(old-c.box))<.001&&o.e.grid<e.grid)));
        if(busy&&!c.serviced)target=Math.min(target,Math.sqrt(2*9*Math.max(0,c.box-6-old)));
        if(!c.serviced&&!busy&&old>=c.box-1&&(!boxes||!modern||c.lane<-PIT_LANE+.35)){
          if(c.retire_requested){c.dnf='retired';c.v=0;c.clear_at=t;continue;}
          if(c.stop_until===0){c.stop_until=t+pitDuration(e,c.stops,c.request_tyres,c.request_wing,c.request_service)+c.pen_due;c.stop_pen=c.pen_due;c.v=0;}if(t<c.stop_until)continue;{const rs=c.request_set;if(c.request_tyres){c.compound=c.request||c.compound;c.used.push(c.compound);if(c.sets&&rs!=null){if(c.set_id!=null)c.sets[c.set_id]=c.wear;c.wear=rs in c.sets?c.sets[rs]:(this.cfg.tyre_sets||{})[rs]||0;c.set_id=rs;}else c.wear=(this.cfg.tyre_sets||{})[rs]||0;}{const spares=this.cfg.spares||{},stop=round(c.p,4),swapped={};if(c.request_wing)swapped.frontWing=c.request_wing_unit;Object.assign(swapped,c.request_service||{});if('frontWing' in swapped){c.wing=spares[swapped.frontWing]||0;c.wing_stops.push(stop);}
            for (const [part, unit] of Object.entries(swapped)) {
              if (unit in spares) c.parts[part] = spares[unit];
            }
            const battery = swapped.battery;
            if (this.ers && battery in spares) {
              const design = this.cfg.ers_spares?.[battery] ?? {};
              if (this.ersLines) fitRaceErs(c, design);
              else fitErs(c, design, .25);
            }
            if(Object.keys(swapped).length)(c.service_stops=c.service_stops||[]).push({p:stop,swap:swapped});c.request_wing_unit=null;c.request_service={};if(c.stop_pen){this.events.push({t:round(t,2),type:'served',id:e.id,secs:c.stop_pen});c.pen_due=Math.max(0,c.pen_due-c.stop_pen);c.stop_pen=0;}}c.request=null;c.request_set=null;c.request_wing=false;c.serviced=true;c.stops++;(c.stop_laps||=[]).push(c.pit_in_lap);c.stop_until=0;}}else if(!c.serviced)target=Math.min(target,Math.sqrt(2*9*Math.max(0,c.box-old)));
        if(boxes){
          // The working lane holds a queued teammate; passing traffic has
          // priority. There is no timeout that can force an unsafe release.
          if(c.serviced&&!c.pass_through&&old<c.box+12&&!(v4&&c.lane>-PIT_LANE+.2)){
            if(c.ready_at==null)c.ready_at=t;
            const blocked=this.cars.some(o=>{
              if(o===c||!o.pit||o.dnf||o.finish!==null)return false;
              const d=mod(o.p-old+L/2,L)-L/2;
              if(o.lane>0&&d>-Math.max(20,o.v*2.5+8)&&d<20)return true;
              return o.serviced&&!o.pass_through&&o.p<o.box+12&&Math.abs(d)<24&&o.ready_at!=null&&(o.ready_at<c.ready_at||o.ready_at===c.ready_at&&o.e.grid<e.grid);
            });
            if(blocked){c.v=0;continue;}
          }
          c.pit_lane=!c.serviced&&c.box-old<(busy?18:12)?-PIT_LANE:PIT_LANE;
        }}
      const trackErs = this.ers && old >= 0 && !neutral && !c.pit;
      const beforeErs = target;
      let boost = 0, clip = 0;
      if (trackErs) {
        if (this.ersLines) {
          const power = raceErsRequest(c, c.v, base, upcoming, this.profileTop);
          boost = Math.max(0, power);
          clip = c.v <= beforeErs ? Math.max(0, -power) : 0;
          target *= 1 + .055 * boost / .350 - .028 * clip / .16;
        } else {
          boost = ersPower(c, base, upcoming, this.profileTop);
          target *= 1 + .025 * boost / .12;
        }
      }
      let lane=0,ahead=null,gap=1e9;
      c.kp=base>0?target/base:1;   // how quick this car is compared with the speed plan of the place it is at
      if(modern){const plan=trafficPlan(c,onTrack&&!c.pit?onTrack:[...snapshot.values()],L,target,base,neutral,t<this.cfg.lights+5||old<80,(this.cfg.traffic_version||0)>=3&&t>(this.cfg.character_from||0)+.00001,passRoom(P,frac,L),c.pit?[-PIT_LANE,PIT_LANE]:laneLimits(P,frac),v4?this.profileTop:0,v5,v6,(this.cfg.traffic_version||0)>=8&&t>(this.cfg.chase_from||0)+.00001);c.lane=plan.lane;if(c.merging&&(Math.abs(c.lane)<.3||c.pass_id))c.merging=false;ahead=plan.ahead;gap=plan.gap;target=plan.target;
        // traffic version 7: a car in the pit lane where it runs on the track follows the cars on the track in front of it
        if(v7&&c.pit){const side=pitSide(c,P,L);if(side!=null)for(const a of snapshot.values()){if(a.pit||a.dnf||a.finish!==null)continue;const d=mod(a.p-old,L);if(d>1e-6&&d<gap&&Math.abs(a.lane-side)<2.2){ahead={...a,lane:c.lane};gap=d;target=Math.min(target,Math.max(0,a.v+(d-12)*.7));}}}
      }
      else {
        for(const other of this.cars){const a=snapshot.get(other.e.id);if(other===c||a.dnf||a.finish!==null||a.pit!==c.pit)continue;const delta=mod(a.p-old,L);if(delta>0&&delta<gap){ahead=a;gap=delta;}}
        if(c.pit)lane=0;
        else if(neutral){if(ahead&&gap<35)target=Math.min(target,Math.max(0,ahead.v+(gap-12)*.8));}
        else if(ahead&&gap<32){if(target>ahead.v+.35&&base>34)lane=ahead.lane<=0?2.6:-2.6;else if(gap<12)target=Math.min(target,Math.max(0,ahead.v+(gap-8)*.9));}
        c.lane+=(lane-c.lane)*Math.min(1,DT*2);
      }
      const sk=e.driver_skills;
      if(sk&&ahead&&gap<30&&!neutral&&!c.pit)target*=1-.08*(1-sk.composure)-.05*(1-sk.reflexes);
      const accel=sk?7*(.7+.6*sk.traction):7, braking=sk?18*(.8+.4*sk.braking):18;
      const demand=target-c.v;
      const previousSpeed = c.v;
      if (target < Math.max(previousSpeed - .18, beforeErs - .35)) boost = 0;
      if (target < beforeErs * (1 - .028 * clip / .16) - .35) clip = 0;
      const acc = demand > 0 ? accel + .75 * boost / .12 - clip * 5 : braking;
      const fullPower=!neutral&&!c.pit&&target>=freeTarget-.01&&base>=this.profileTop*.75&&upcoming>=base-.25&&demand>=-.18;
      const pedal=fullPower?1:Math.max(-1,Math.min(1,demand/(acc*DT)));
      // Pedal travel has a response time. Derive it from driver demand, not
      // velocity changes caused by contact, following gaps or the pit limiter.
      const previousPedal=c.pedal||0;
      c.pedal=previousPedal+Math.max(-4*DT,Math.min(3*DT,pedal-previousPedal));
      c.v+=Math.max(-acc*DT,Math.min(acc*DT,demand));
      let move=Math.max(0,c.v*DT);if(ahead&&((neutral&&!c.pit)||Math.abs(c.lane-ahead.lane)<(modern?2.2:1.9))){const advance=modern?Math.max(0,this.cars.find(o=>o.e.id===ahead.id).p-ahead.p):0;// traffic version 7: a car that is already alongside when the other one comes across in front of it does not stop dead,
        // which looked like a jump back; it only gains no more ground and drops back with its brakes
        move=v7&&gap<5.8?Math.min(move,Math.max(0,advance)):Math.min(move,Math.max(0,gap-(modern?5.8:6)+advance));}
      if(modern)c.v=move/DT;
      if (trackErs && this.ersLines) {
        if (boost && c.v >= previousSpeed - .18) {
          const used = Math.min(c.ers_charge, boost * DT);
          c.ers_charge -= used; c.ers_spent += used;
          c.ers_state = 'power'; c.ers_kw = 1000 * used / DT;
        } else {
          const braking = previousSpeed > 20 && c.v < previousSpeed - .05 && beforeErs < previousSpeed - .05;
          const craft = e.racecraft ?? .5;
          const inputPower = braking
            ? Math.min(c.ers_power, .00022 * (previousSpeed ** 2 - c.v ** 2) * (.76 + .24 * craft) / DT)
            : clip;
          if (inputPower > 0) {
            const recovered = Math.min(inputPower * DT, c.ers_capacity - c.ers_charge,
              8.5 + .5 * Number(c.ers_overtake) - c.ers_harvested);
            if (recovered > 0) {
              c.ers_charge += recovered; c.ers_harvested += recovered;
              c.ers_state = braking ? 'brake' : 'clip'; c.ers_kw = -1000 * recovered / DT;
            }
          }
        }
      } else if (trackErs) {
        if (boost && c.v >= previousSpeed - .18) {
          c.ers_charge = Math.max(0, c.ers_charge - boost * DT);
          c.ers_spent += boost * DT;
        } else if (previousSpeed > 20 && c.v < previousSpeed - .05) {
          const recovered = Math.min(.30 * DT, .00018 * (previousSpeed ** 2 - c.v ** 2));
          c.ers_charge = Math.min(c.ers_capacity, c.ers_charge + recovered);
        }
      }
      c.p+=move;c.fuel=Math.max(0,c.fuel-move*(this.cfg.fuel_rate??.00055));c.wear=Math.min(1,c.wear+move*wear_rate*(c.mode==='save'?SAVE_WEAR:1)*(this.cfg.wear_scale??1)*(1.3-.5*e.care));if(c.fuel<=0){c.dnf='fuel';c.v=0;}
      if (trackErs && this.ersLines && !c.dnf) {
        const detection = ersGate(old, c.p, L, this.ersLines.detection, t);
        if (detection) c.ers_detection = detection;
        const activation = ersGate(old, c.p, L, this.ersLines.activation, t);
        if (activation) ersActivations.push([c, activation[0]]);
      }
      if (this.cfg.kart && !neutral && old > 0 && Math.round(t / DT) % 10 === 0) {
        const stats = c.kart_stats ??= { samples: 0, corners: 0, exits: 0, traffic: 0, wet_samples: 0,
          braking: 0, cornering: 0, traction: 0, reflexes: 0, wet: 0, late_loss: 0 };
        const ratio = Math.min(1, c.v / Math.max(1, target));
        stats.samples++;
        if (upcoming < base - 1) {
          stats.corners++;
          stats.braking += Math.max(0, 1 - Math.abs(c.v - target) / 18);
          stats.cornering += ratio;
        }
        if (upcoming > base + 1) {
          stats.exits++;
          stats.traction += ratio;
        }
        if (ahead && gap < 30) {
          stats.traffic++;
          stats.reflexes += Math.max(0, 1 - Math.abs(gap - 14) / 20) * ratio;
        }
        if (waterAt(this.cfg, t) > .05) {
          stats.wet_samples++;
          stats.wet += ratio;
        }
        if (lap > this.cfg.laps * .65) stats.late_loss += 1 - ratio;
      }
      for(let lap_index=Math.floor(Math.max(0,old)/L);lap_index<=Math.floor(Math.max(0,c.p)/L);lap_index++){
        [...P.sectors,1].forEach((cut,sector_index)=>{const boundary=(lap_index+cut)*L;if(!(old<boundary&&boundary<=c.p))return;
          // the moment the car crossed the line within this step, so the times are not cut to tenths of a second (mirrored in race_engine.py)
          const tc=t-DT*(c.p-boundary)/(c.p-old);
          c.sectors.push(round(tc-c.sector_start,3));c.sector_start=tc;
          if(sector_index===2){
            c.laps=lap_index+1;
            if (this.ersLines) {
              c.ers_last = [c.ers_spent, c.ers_harvested];
              const charge = c.ers_charge / c.ers_capacity, craft = e.racecraft ?? .5;
              c.ers_push = charge >= (c.ers_push ? .22 : .61) - .10 * craft;
              c.ers_budget = Math.max(1.0, Math.min(6.5, c.ers_harvested + c.ers_charge - .46*c.ers_capacity));
              c.ers_spent = 0; c.ers_harvested = 0;
            } else if (this.ers) {
              c.ers_line = trackErs && !c.dnf ? tc : null;
              ersCrossings.push(c);
            }
            const time=round(tc-c.lap_start,3);
            // only shown in the track record table: the last lap each car has finished (a lap through the pit is not valid)
            this.lasts[e.id]={time,valid:!c.lap_pit};
            if(!c.lap_pit && time<(this.bests[e.id]??Infinity)){
              this.bests[e.id]=time;
              this.bestAt[e.id]=round(tc-this.cfg.lights,3);
            }
            if(e.mine)this.laps_by[e.id].push({time,sectors:c.sectors.slice(-3),valid:!c.lap_pit,out:false,pit:c.lap_pit,pen:0});
            c.lap_start=tc;c.lap_pit=c.pit;
          }
        });
      }
      if(c.p>=this.cfg.laps*L){c.finish=t-this.cfg.lights;c.v=0;c.penalty+=c.pen_due;c.pen_due=0;if(!this.cfg.kart&&!tyreRuleMet(c.used))c.dnf='dsq';}
    }
    for (const [car, index] of ersActivations) {
      const detection = car.ers_detection;
      const expected = index - Number(this.ersLines.detection > this.ersLines.activation);
      car.ers_overtake = !!(detection && detection[0] === expected && this.cars.some(other =>
        other !== car && !other.pit && !other.dnf && other.finish === null
        && other.ers_detection && other.ers_detection[0] === expected
        && detection[1] - other.ers_detection[1] > 0 && detection[1] - other.ers_detection[1] <= ((this.cfg.traffic_version || 0) >= 8 && t > (this.cfg.chase_from || 0) + .00001 ? ATTACK_WINDOW : 1) + 1e-9));
    }
    for (const car of ersCrossings) settleErsLap(car, this.cars);
    for(const c of this.cars)if(!c.dnf)markTimes(c,t,L);
    if(this.cars.every(c=>c.dnf||c.finish!==null)||t>(this.cfg.max_time??3500)+this.extra)this.done=true;
  }
  fastestLap(){
    let best=null;
    for(const c of this.cars){
      const id=c.e.id,time=this.bests[id],at=this.bestAt[id];
      if(c.dnf==='dsq'||time===undefined)continue;
      if(!best||time<best.time||time===best.time&&at<best.at)best={id,time,at};
    }
    return best;
  }
  result(){
    const kartTelemetry = this.cfg.kart ? Object.fromEntries(this.cars.map(car => [
      car.e.id, {
        wear: car.wear,
        stats: car.kart_stats || {},
        mistakes: this.events.filter(event => event.id === car.e.id && ['contact', 'penalty'].includes(event.type)).length,
      },
    ])) : null;
    return {...(kartTelemetry && {kart_telemetry: kartTelemetry}),classification:this.order().map((c,i)=>({id:c.e.id,name:c.e.name,position:i+1,time:c.finish!==null?round(c.finish+c.penalty,3):null,laps:c.laps,dnf:c.dnf||(c.finish===null?'recovery':null),stops:c.stops,pen_due:c.pen_due,penalty:c.penalty})),laps:this.player_laps,laps_by:this.laps_by,rival_best_at:Object.fromEntries(Object.entries(this.bestAt).filter(([id])=>!this.by_id[id].e.mine)),rival_bests:Object.fromEntries(Object.entries(this.bests).filter(([id])=>!this.by_id[id].e.mine)),duration:round(this.t-this.cfg.lights,3),safety_cars:this.safety_cars,red_flags:this.red_flags,events:this.events,contact_damage:this.contact_damage,wing_replacements:Object.fromEntries(this.cars.filter(c=>c.e.mine).map(c=>[c.e.id,c.wing_stops])),service_stops:Object.fromEntries(this.cars.filter(c=>c.e.mine).map(c=>[c.e.id,c.service_stops||[]])),tyre_sets:Object.fromEntries(this.cars.filter(c=>c.e.mine&&c.sets).map(c=>[c.e.id,{...c.sets,...(c.set_id!=null?{[c.set_id]:round(c.wear,4)}:{})}]))};}
}
