// race.js is imported through the app's asset loader by mp.js and passed below.
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const mod=(a,b)=>((a%b)+b)%b;
// The team's two cars are 'player' and 'player2' in every classification.
export const isMine=id=>id==='player'||id==='player2';

// ── replays of incidents ──
// Something happens on the track while the eyes are somewhere else: a moment later the last seconds are shown again from the car
// it happened to, then the live picture comes back as it was. The game never stops; the replay only changes what the camera shows.
export const REPLAY_BEFORE=7, REPLAY_AFTER=2.5, REPLAY_KEEP=36, REPLAY_STALE=REPLAY_KEEP-REPLAY_BEFORE-3;
const REPLAY_KEY='racelandia-2:replay';
// 'all': every incident, 'mine': only those with the team's cars, 'off'
export function replayMode(){try{const v=localStorage.getItem(REPLAY_KEY);return v==='mine'||v==='off'?v:'all';}catch(_){return 'all';}}
export function nextReplayMode(){const n={all:'mine',mine:'off',off:'all'}[replayMode()];try{localStorage.setItem(REPLAY_KEY,n);}catch(_){}return n;}
// The button that cycles the setting; `onChange` lets the caller drop the replays that are waiting.
export function bindReplayButton(button,t,onChange){
  if(!button)return;
  const paint=()=>{const m=replayMode();button.textContent='⟲';button.title=t('ap_rp_'+m);button.setAttribute('aria-label',t('ap_rp_'+m));button.classList.toggle('on',m!=='off');button.dataset.mode=m;};
  button.onclick=()=>{const m=nextReplayMode();paint();onChange?.(m);};
  paint();
}
// A rolling memory of the last seconds: records are kept by time and the two round a moment can be read back.
export class ReplayBuffer {
  constructor(keep=16){this.keep=keep;this.items=[];}
  push(t,d){
    const a=this.items,last=a[a.length-1];
    if(last&&t<=last.t+1e-4){if(t<last.t-1)a.length=0;else return;}
    a.push({t,d});
    let drop=0;while(drop<a.length-2&&a[drop].t<t-this.keep)drop++;
    if(drop)a.splice(0,drop);
  }
  get start(){return this.items.length?this.items[0].t:0;}
  get end(){return this.items.length?this.items[this.items.length-1].t:0;}
  // {a,b,k}: the records before and after the moment and how far between them it lies
  around(t){
    const a=this.items,n=a.length;if(!n)return null;
    if(t<=a[0].t)return {a:a[0].d,b:a[0].d,k:0};
    if(t>=a[n-1].t)return {a:a[n-1].d,b:a[n-1].d,k:0};
    let lo=0,hi=n-1;while(hi-lo>1){const m=(lo+hi)>>1;if(a[m].t<=t)lo=m;else hi=m;}
    return {a:a[lo].d,b:a[hi].d,k:(t-a[lo].t)/Math.max(1e-6,a[hi].t-a[lo].t)};
  }
}
// A car between two records: the place and the wheel move smoothly, the rest is what it was at the first one.
export function lerpPose(a,b,k){
  if(!k||a===b)return a;
  let dp=b.psi-a.psi;while(dp>Math.PI)dp-=2*Math.PI;while(dp<-Math.PI)dp+=2*Math.PI;
  return {...(k<.5?a:b),x:a.x+(b.x-a.x)*k,y:a.y+(b.y-a.y)*k,psi:a.psi+dp*k,delta:(a.delta||0)+((b.delta||0)-(a.delta||0))*k,v:(a.v||0)+((b.v||0)-(a.v||0))*k};
}
// ── the television director ──
// On the television camera the picture is cut like a broadcast: whatever is most interesting right now is on the screen
// (an incident, a fight for a place, the start, a pit stop), and when nothing is, the team's cars from different angles.
// The caller says how interesting each car is; the director decides when to cut, so that a shot is not left too soon and a
// big moment is not missed. A cut is immediate, the picture changes at once and the camera does not fly across the circuit.
export class TvDirector {
  constructor(){this.reset();}
  reset(){this.key=null;this.shot=null;this.since=-99;this.carSince=-99;this.count=0;this.last=null;}
  // cands: [{key, score, shots:[names in order of preference]}]; returns {key, shot, cut}
  update(now,cands){
    if(!cands.length)return {key:this.key,shot:this.shot,cut:false};
    const age=now-this.since,cur=cands.find(c=>c.key===this.key);
    // like an operator: the picture stays where the interest is. A shot that has been on for a long time and shows nothing new
    // slowly gives way to something else; the plain picture behind the car (score under 25) never gives way by itself, only to something better
    const onCar=now-this.carSince,rank=c=>c.score-(c.key===this.key&&c.score>=25&&c.score<60?Math.max(0,onCar-20)*1.5:0);
    let best=cands[0];for(const c of cands)if(rank(c)>rank(best))best=c;
    let change=false;
    if(!cur)change=true;
    else if(best.key!==this.key){
      const urgent=best.score>=70&&best.score>rank(cur)+25;
      if(urgent?age>=1.5:age>=5&&rank(best)>rank(cur)+6)change=true;
    }
    else if(best.shots.length>1&&age>=(best.score>=40?7+this.count%3:11+this.count%4))change=true;
    if(!change)return {key:this.key,shot:this.shot,cut:false};
    const shots=best.shots,fresh=shots.filter(x=>x!==this.shot);
    const shot=(fresh.length?fresh:shots)[this.count%(fresh.length?fresh:shots).length];
    if(best.key!==this.key)this.carSince=now;
    this.key=best.key;this.shot=shot;this.since=now;this.count++;
    return {key:this.key,shot,cut:true};
  }
}
// Who is on the screen, in the corner, while the television camera is on.
export function tvTag(view){
  let box=null,text='',watch=null;
  // on a wide screen the lap timer sits at the top centre: the name goes just under it, never over it
  const place=()=>{
    if(!box)return;
    if(innerWidth>640){
      const timer=view.querySelector(':scope .ap-hud-t'),vr=view.getBoundingClientRect(),tr=timer?.getBoundingClientRect();
      box.style.top=(tr&&tr.height?Math.max(10,Math.round(tr.bottom-vr.top+6)):10)+'px';
    }else box.style.removeProperty('top');
  };
  return {
    set(next){
      if(!box){
        box=document.createElement('div');box.className='ap-tvtag';view.appendChild(box);
        const timer=view.querySelector(':scope .ap-hud-t');
        if(timer&&window.ResizeObserver){watch=new ResizeObserver(place);watch.observe(timer);}
      }
      if(text!==next){text=next;box.textContent=next;}
      place();
    },
    hide(){watch?.disconnect();watch=null;box?.remove();box=null;text='';},
  };
}
// The strip at the top of the picture while a replay runs, with a button to go back to the live picture at once.
export function replayBanner(view,t){
  let box=null;
  return {
    get shown(){return !!box;},
    show(text,onSkip){
      if(!box){box=document.createElement('div');box.className='ap-replay';view.appendChild(box);}
      box.innerHTML=`<span>⟲ ${esc(t('ap_rp_title'))} · ${esc(text)}</span><button type="button">${esc(t('ap_rp_skip'))}</button>`;
      box.querySelector('button').onclick=onSkip;view.classList.add('replaying');
    },
    hide(){box?.remove();box=null;view.classList.remove('replaying');},
  };
}

export function ersHudHtml(charge, state, power, lastLap, t) {
  const mode = state || 'idle';
  const kw = Math.round(power || 0);
  const output = kw ? `${kw > 0 ? '+' : '−'}${Math.abs(kw)} kW` : '';
  const totals = lastLap ? `<small title="${esc(t('ap_ers_lap'))}">−${(lastLap[0] || 0).toFixed(1)} / +${(lastLap[1] || 0).toFixed(1)} MJ</small>` : '';
  const label = esc(t('ap_ers_' + mode));
  return `<span class="ap-ers-reading" data-ers-state="${mode}"><i class="ap-ers-batt">🔋</i><b>${charge}%</b><span title="${label}" aria-label="${label}"><em>${output}</em></span>${totals}</span>`;
}
// Shared driving instruments for practice, qualifying and the race.
// Three sound choices, remembered per player: everything, the engine and effects without the commentator (and his subtitles), nothing.
export const SOUND_MODES=['full','effects','off'];
export const soundIcon=mode=>({full:'🔊',effects:'🔉',off:'🔇'}[mode]||'🔊');
export function bindSoundButton(button,options){
  let restore=false;
  const remember=()=>{restore=button.dataset.blocked==='true'||!!options.engine()?.blocked;};
  button.addEventListener('pointerdown',remember);button.addEventListener('keydown',remember);
  const paint=()=>{const mode=options.mode(),on=mode!=='off',blocked=on&&!!options.engine()?.blocked;button.dataset.blocked=String(blocked);button.textContent=blocked?'🔈':soundIcon(mode);button.title=options.t(blocked?'ap_sound_resume':'ap_sound_mode_'+mode);button.setAttribute('aria-label',button.title);};
  button.onclick=()=>{if(options.mode()!=='off'&&(restore||options.engine()?.blocked)){options.engine()?.resume();}else options.setMode(SOUND_MODES[(SOUND_MODES.indexOf(options.mode())+1)%SOUND_MODES.length]);restore=false;paint();};
  paint();return paint;
}
export function drivingMetersHtml(t){
  return `<div class="ap-driving-meters"><div class="ap-instrument-head"><span>RPM</span><b data-hud-rpm-value>0</b></div><div class="ap-instrument-track ap-rpm-track"><i data-hud-rpm></i></div>
    <div class="ap-pedals"><div><div class="ap-instrument-head"><span>${esc(t('ap_hud_brake'))}</span><b data-hud-brake-value>0%</b></div><div class="ap-instrument-track ap-brake-track"><i data-hud-brake></i></div></div>
    <div><div class="ap-instrument-head"><span>${esc(t('ap_hud_throttle'))}</span><b data-hud-throttle-value>0%</b></div><div class="ap-instrument-track ap-throttle-track"><i data-hud-throttle></i></div></div></div></div>`;
}
export function updateDrivingMeters(host,state,t){
  const percent=v=>Math.max(0,Math.min(1,Number(v)||0))*100;
  host.querySelector('[data-hud-rpm-value]').textContent=Math.round(state.rpm||0);
  host.querySelector('[data-hud-rpm]').style.width=percent((state.rpm||0)/12400)+'%';
  // Show the sampled pedal travel directly. Telemetry already includes the
  // physical actuator response; a second wall-clock filter hid short inputs
  // and kept moving after the replay was paused or a different car selected.
  for(const [name,value] of [['brake',state.brk],['throttle',state.thr]]){
    const travel=percent(value);
    host.querySelector('[data-hud-'+name+']').style.width=travel+'%';
    host.querySelector('[data-hud-'+name+'-value]').textContent=Math.round(travel)+'%';
  }
}
export function tyreHudHtml({compound,wear,temps,tempColor,remaining},t){
  const colors={S:'#ff626b',M:'#f2ce39',H:'#f2f4f8',I:'#4fd18b',W:'#5aa9ff'},color=colors[compound]||colors.M;
  return `<div class="ap-wheel-grid" style="--compound-color:${color}">${['FL','FR','RL','RR'].map((name,i)=>{
    const w=Math.max(0,Math.min(1,wear[i]||0)),level=w<.4?'#4fd18b':w<.62?'#f2ce39':w<.72?'#ffab66':'#ff737a';
    const shown=remaining?100-Math.round(w*100):Math.round(w*100),title=esc(t('ap_c_'+compound)+' · '+name+' · '+t(remaining?'ap_hud_left':'ap_hud_wear')+': '+shown+'%');
    return `<div class="ap-wheel-cell" title="${title}" aria-label="${title}"><small>${name}</small><span class="ap-hud-wheel" aria-hidden="true"><i>${esc(compound)}</i></span><b style="color:${level}">${shown}%</b>${temps?`<em style="color:${tempColor(temps[i])}">${Math.round(temps[i])}°</em>`:''}</div>`;
  }).join('')}</div>`;
}
// The "keep these tyres" choice at the box: the set on the car, drawn as in the HUD, with what is left of each tyre.
// A front wing seen from above, for the wing chips at the box.
const WING_ICON='<svg class="ap-wing-ico" viewBox="0 0 32 16" aria-hidden="true"><path d="M2 11h28v3H2zM2 11V6l3 1v4M30 11V6l-3 1v4M8 11l3-6h10l3 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><rect x="14" y="1" width="4" height="10" rx="1" fill="currentColor"/></svg>';
export function keepTyresHtml({compound,wear,set,label='ap_pit_keep'},t){
  return `<span class="ap-keep-head"><b>${esc(t(label))}</b><small>${esc(t('ap_c_'+compound))}${set?' · '+esc(set):''}</small></span>${tyreHudHtml({compound,wear,remaining:true},t)}`;
}
export function fastestMarker(t, time) {
  const title = time ? `${t('ap_fastest_lap')} · ${time}` : t('ap_fastest_lap');
  return `<span class="ap-fastest-marker" role="img" aria-label="${esc(title)}" title="${esc(title)}">◆</span>`;
}

export function ticketsHtml(sales, t, money) {
  if (!sales) return '';
  const count = n => Number(n).toLocaleString();
  return `<section class="ap-ticket-sales">
    <h3>${esc(t('ap_fin_tickets'))} · ${esc(t('ap_spectators_count',{ n:count(sales.spectators) }))} · ${money(sales.income)}</h3>
    <div class="ap-cond">${Object.entries(sales.seats).map(([key,row])=>`<div>
      <span>${esc(t('ap_tb_'+key))}</span><b>${count(row.spectators)} × ${money(row.price)}</b>
      <span>${money(row.income)}</span></div>`).join('')}</div>
    ${sales.fees ? `<p class="ap-hint">${esc(t('ap_host_fees'))} · ${money(sales.fees)}</p>` : ''}
  </section>`;
}

export function prizeBreakdown(result, t, money) {
  if (result.team_prize == null) return '';
  const awards = [
    ['ap_team_prize',result.team_prize],
    ['ap_driver_prize',result.driver_prize ?? Object.values(result.cars || {}).reduce((sum,c)=>sum+c.prize,0)],
    ['ap_fin_fastest_prize',result.fastest_prize],
  ];
  return `<div class="ap-cond">${awards.map(([key,amount])=>`<div><span>${esc(t(key))}</span>
    <b>+${money(amount || 0)}</b></div>`).join('')}</div>`;
}

// What each car's driver turned into skill in the race, and what the driving earned but had no potential for.
function raceLearning(cars, nameOf, t) {
  const tags = (o, cls) => Object.entries(o || {}).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<span class="${cls}">${esc(t('ap_k_' + k))} ${cls ? '' : '+'}${v.toFixed(2)}</span>`).join('');
  return Object.entries(cars).map(([k, c]) => {
    const got = tags(c.gains, ''), lost = tags(c.gains_lost, 'neg');
    return `<div class="ap-race-learn"><h3>${esc(nameOf(k))} · ${esc(t('ap_learned'))}</h3>${got ? `<div class="ap-tags">${got}</div>` : `<p class="ap-hint">${esc(t('ap_learn_none'))}</p>`}${lost ? `<h4>${esc(t('ap_learn_lost'))}</h4><div class="ap-tags">${lost}</div>` : ''}</div>`;
  }).join('');
}

export function weekendFinance(finance, t, money) {
  if (!finance) return '';
  const {income, expenses, total_income, total_expenses, net, partial} = finance;
  const expenseRows = [
    ['ap_weekend_transport', expenses.transport],
    ['ap_weekend_circuit_fee', expenses.circuit],
    ['ap_tyres', expenses.tyres],
    ...(expenses.tyres_returned ? [['ap_tyres_returned', expenses.tyres_returned]] : []),
    ['ap_laps', expenses.laps],
  ];
  const incomeRows = [
    ['ap_prize', income.prizes],
    ['ap_fin_tickets', income.tickets],
    ['ap_fin_hosting', income.hosting],
    ['ap_fin_sponsor_bonus', income.sponsor_bonus],
  ].filter(([, amount]) => amount);
  const rows = items => `<div class="ap-cond">${items.map(([key, amount]) =>
    `<div><span>${esc(t(key))}</span><b>${amount < 0 ? '−' + money(-amount) : money(amount)}</b></div>`).join('')}</div>`;
  return `<section class="ap-ticket-sales">
    ${partial ? `<p class="ap-hint">${esc(t('ap_weekend_earlier_payments'))}</p>` : ''}
    <h3>${esc(t('ap_fin_income'))} · ${money(total_income)}</h3>
    ${incomeRows.length ? rows(incomeRows) : ''}
    <h3>${esc(t('ap_fin_expenses'))} · ${money(total_expenses)}</h3>
    ${rows(expenseRows)}
    ${expenses.tyres_returned ? `<p class="ap-hint">${esc(t('ap_tyres_returned_hint'))}</p>` : ''}
    ${partial ? '' : `<div class="ap-cost"><span>${esc(t('ap_weekend_net'))}</span><b>${net < 0 ? '−' : net > 0 ? '+' : ''}${money(Math.abs(net))}</b></div>`}
  </section>`;
}

export function classificationHtml(rows,t,time,personName=r=>r.name,showPoints=true){
  return `<div class="ap-scroll"><table class="ap-table"><tr><th>#</th><th>${esc(t('ap_tab_driver'))}</th><th>${esc(t('ap_time_h'))}</th><th>${esc(t('ap_laps'))}</th>${showPoints ? `<th>${esc(t('ap_points'))}</th>` : ''}</tr>${rows.map((r,i)=>`<tr class="${isMine(r.id)?'best':''}"><td>${i+1}</td><td>${esc(personName(r))}${r.fastest?fastestMarker(t,time(r.best_lap)):''}${r.dnf?' · '+esc(t('ap_dnf_'+r.dnf,{part:t('ap_part_engine')})):''}${r.penalty?' +'+r.penalty+'s':''}${r.out&&r.q?` <small class="ap-q-out">Q${r.q}</small>`:''}</td><td>${r.time==null?'—':time(r.time)}</td><td>${r.laps??'—'}</td>${showPoints ? `<td>${r.points??'—'}</td>` : ''}</tr>`).join('')}</table></div>`;
}
// The first places always stay at the top and the list scrolls freely. Each of our own cars whose row is
// outside the visible part is shown again, pinned to the bottom edge with its position; with both cars out
// of view the two pins stand one above the other in the order of the classification.
export function focusClassification(rows){
  if(!rows)return;
  rows.tabIndex=0;
  const pins=[...rows.querySelectorAll(':scope > .ap-order-pin')];
  const own=[...rows.querySelectorAll('.ap-order-row:not(.ap-order-pin)')].filter(r=>r.classList.contains('mine')||r.classList.contains('teammate')||r.classList.contains('watched'));
  const box=rows.getBoundingClientRect();
  // a row is in view only when all of it shows above the pins, which take the bottom edge: a row half under a pin
  // is pinned as well, so it is never left hidden behind the other one
  const rh=own[0]?.offsetHeight||0,outside=k=>own.filter(r=>{const b=r.getBoundingClientRect();return !(b.top>=box.top-1&&b.bottom<=box.bottom-k*rh+1);});
  let hidden=[];
  if(rows.clientHeight)for(let k=0;k<=own.length;k++){hidden=outside(k);if(hidden.length<=k)break;}
  hidden.sort((a,b)=>a.getBoundingClientRect().top-b.getBoundingClientRect().top);
  while(pins.length<hidden.length){const pin=document.createElement('div');rows.appendChild(pin);pins.push(pin);}
  // the pins always close the list, after every row, in their own order
  const tail=[...rows.children].slice(-pins.length);
  if(pins.length&&tail.some((el,i)=>el!==pins[i]))pins.forEach(pin=>rows.appendChild(pin));
  pins.forEach((pin,i)=>{
    const src=hidden[i];
    if(!src){pin.hidden=true;return;}
    pin.dataset.car=src.dataset.car||'';pin.dataset.teamCar=src.dataset.teamCar||'';
    pin.className=src.className+' ap-order-pin';pin.innerHTML=src.innerHTML;pin.title=src.title||'';
    const above=hidden.length-1-i;
    Object.assign(pin.style,{position:'sticky',top:'auto',bottom:above?`calc(${above} * ${src.offsetHeight}px)`:'0',left:'0',right:'0',transform:'none'});
    pin.style.removeProperty('--i');
    pin.hidden=false;
  });
  // The race rows are all absolutely placed, so the pins would sit at the top of the flow, over P1 and P2.
  // An empty block before them puts them after the last rows, where sticky keeps them on the bottom edge.
  // The block is as tall as all the rows, so the list scrolls on past the last row by the height of the pins
  // and the last places are never left hidden under them.
  if(rows.matches('.ap-race-order')){
    let spacer=rows._pinSpacer;
    if(!spacer){spacer=rows._pinSpacer=document.createElement('div');spacer.className='ap-order-spacer';spacer.setAttribute('aria-hidden','true');}
    const shown=pins.filter(p=>!p.hidden),rh=shown.length?hidden[0].offsetHeight:0;
    spacer.style.height=shown.length?rows.querySelectorAll(':scope > .ap-order-row:not(.ap-order-pin)').length*rh+'px':'0';
    if(pins.length&&pins[0].previousElementSibling!==spacer)rows.insertBefore(spacer,pins[0]);
  }
}
// The timing tower sits above the speed and tyre panels and must never overlap them: it gets
// exactly the height that is left, on any screen, and scrolls inside when there is less.
// ── The phone layout of the track screens (practice, qualifying and races) ──
// Cameras, watched car and replay speed go into one menu button; the classification shrinks to the
// player's position and three letters; the lap timer to the time and sector colours. A tap opens each
// in full. The nodes are only moved, so every button keeps its handler, and move back on a wide screen.
const PHONE_MAX=640;
function phoneHudBuild(view,t){
  const ph=document.createElement('div');ph.className='ap-ph';
  ph.innerHTML=`<button class="ap-ph-pos" type="button"></button>`;
  view.appendChild(ph);
  // the menu button and its panel live in the bottom bar, next to the pit buttons; the panel opens upwards
  const ctl=view.querySelector('.ap-ctl'),label=t?t('ap_menu'):'Menu';
  const menu=document.createElement('button');menu.type='button';menu.className='ap-ph-menu';menu.setAttribute('aria-label',label);menu.title=label;menu.textContent='☰';
  const panel=document.createElement('div');panel.className='ap-ph-panel';
  if(ctl){ctl.insertBefore(menu,ctl.firstChild);ctl.appendChild(panel);}
  ph._menu=[menu,panel];
  const moved=[];
  for(const sel of ['.ap-cams','.ap-watch','.ap-speeds']){
    const el=view.querySelector(sel);
    if(el&&!panel.contains(el)){moved.push({el,parent:el.parentNode,next:el.nextSibling});panel.appendChild(el);}
  }
  ph._moved=moved;
  const toggle=cls=>{const on=!view.classList.contains(cls);view.classList.remove('ap-menu-open','ap-tw-open','ap-hud-open');if(on)view.classList.add(cls);};
  menu.addEventListener('click',()=>toggle('ap-menu-open'));
  ph.querySelector('.ap-ph-pos').addEventListener('click',()=>toggle('ap-tw-open'));
  const tw=view.querySelector('.ap-tower');
  const hd=tw?.querySelector('.ap-tower-head');
  if(hd&&!hd.querySelector('.ap-tw-close')){const x=document.createElement('button');x.type='button';x.className='ap-tw-close';x.textContent='✕';x.setAttribute('aria-label','×');x.addEventListener('click',e=>{e.stopPropagation();view.classList.remove('ap-tw-open');});hd.appendChild(x);}
  if(tw)tw.addEventListener('click',e=>{if(e.target.closest('.ap-tower-head')&&!e.target.closest('button'))view.classList.remove('ap-tw-open');});
  panel.addEventListener('click',e=>{if(e.target.closest('button'))setTimeout(()=>view.classList.remove('ap-menu-open'),160);});
  const timer=view.querySelector('.ap-hud-t');
  if(timer){
    ph._timerTap=e=>{
      const current=timer.querySelector('.ap-sector-expanded');
      const wasOpen=view.classList.contains('ap-hud-open');
      const primary=timer.querySelector('.ap-sectors:not(.ap-mate-part)');
      const mate=timer.querySelector('#h-mate-secs');
      // The space beside the name and time belongs to the same row as the sector bars.
      const onMate=e.target.closest('.ap-mate-part') ||
        (e.target===timer && mate && primary && e.clientY>=primary.getBoundingClientRect().bottom);
      const sectors=wasOpen&&current ? current : onMate ? mate : primary;
      view.querySelector('.ap-rival-card.open')?.classList.remove('open');
      current?.classList.remove('ap-sector-expanded');
      toggle('ap-hud-open');
      if(view.classList.contains('ap-hud-open'))sectors?.classList.add('ap-sector-expanded');
    };
    timer.addEventListener('click',ph._timerTap);
  }
  return ph;
}
function phoneHudRestore(view,ph){
  for(const {el,parent,next} of (ph._moved||[]).slice().reverse())parent.insertBefore(el,next&&next.parentNode===parent?next:null);
  for(const n of ph._menu||[])n.remove();
  const timer=view.querySelector('.ap-hud-t');
  timer?.removeEventListener('click',ph._timerTap);
  timer?.querySelector('.ap-sector-expanded')?.classList.remove('ap-sector-expanded');
  timer?.querySelector('.ap-ph-who:not(.ap-mate-part)')?.remove();view.querySelector('.ap-tw-close')?.remove();
  view.querySelector(':scope > .ap-phone-switch')?.remove();
  view.classList.remove('ap-has-laps','ap-has-team');
  view.style.removeProperty('--ap-team-height');
  view.style.removeProperty('--ap-phone-radio-bottom');
  view.style.removeProperty('--ap-phone-radio-room');
  ph.remove();view.classList.remove('ap-menu-open','ap-tw-open','ap-hud-open');
}
// the first three letters of a name, without its flag and never cutting a character in half
const short=s=>Array.from(String(s||'').replace(/[\u{1F1E6}-\u{1F1FF}]/gu,'').trim()).slice(0,3).join('');
export function phoneHud(view,t){
  if(!view)return false;
  let ph=view.querySelector(':scope>.ap-ph');
  if(innerWidth>PHONE_MAX){if(ph)phoneHudRestore(view,ph);return false;}
  if(!ph)ph=phoneHudBuild(view,t);
  // the player's position and the first three letters of the name, from the classification itself
  const row=view.querySelector('.ap-tower .ap-order-row.watched:not(.ap-order-pin)')||view.querySelector('.ap-tower .ap-order-row.mine:not(.ap-order-pin)')||view.querySelector('.ap-tower .ap-order-row.mine');
  const pos=row?.querySelector('b')?.textContent.trim()||'–',name=short(row?.querySelector('span')?.textContent);
  // the small classification is in race order: the leader on top, the car being watched only marked in its place
  const order=[...view.querySelectorAll('.ap-tower .ap-order-row:not(.ap-order-pin)')]
    .filter(r=>r===row||!['pit','finished','dnf','knocked'].includes(r.dataset.trackStatus))
    .sort((a,b)=>Number(a.querySelector('b')?.textContent)-Number(b.querySelector('b')?.textContent));
  const lapClass = entry => (entry?.classList.contains('fastest') ? ' class="ap-fl"' : '');
  const top=order[0]||row,topPos=top?.querySelector('b')?.textContent.trim()||'–',topName=short((top?.querySelector('.ap-rival-name')||top?.querySelector('span'))?.textContent);
  const chip=ph.querySelector('.ap-ph-pos');
  chip.removeAttribute('title');chip.setAttribute('aria-label',topPos+' '+topName);chip.classList.toggle('watched',top===row);chip.setAttribute('aria-expanded',String(view.classList.contains('ap-tw-open')));
  const html=`<b${lapClass(top)}>${esc(topPos)}</b><span>${esc(topName)}</span>`;
  if(chip._html!==html){chip.innerHTML=html;chip._html=html;}
  // Reuse the original compact timing style for every car on track, without a second heading.
  let runners=ph.querySelector('.ap-ph-runners');
  if(!runners){runners=document.createElement('div');runners.className='ap-ph-runners';ph.appendChild(runners);}
  // The list is the classification down to the 10th place as far as the screen allows; our own cars close it,
  // always in view, wherever they stand and whatever they are doing.
  const ours=r=>r.classList.contains('mine')||r.classList.contains('teammate');
  const place=r=>Number(r.querySelector('b')?.textContent);
  const own=[...view.querySelectorAll('.ap-tower .ap-order-row:not(.ap-order-pin)')].filter(r=>ours(r)&&r!==top).sort((a,b)=>place(a)-place(b));
  const others=order.slice(1).filter(r=>!ours(r)&&place(r)<=10);
  const vr=view.getBoundingClientRect(),chipBox=chip.getBoundingClientRect(),bar=view.querySelector('.ap-ctl')?.getBoundingClientRect(),rowH=(runners.querySelector('button')?.offsetHeight||26)+4;
  const room=Math.max(0,(bar&&bar.height?bar.top:vr.bottom)-Math.max(chipBox.bottom,vr.top)-44);
  const fit=Math.max(own.length,Math.floor(room/rowH));
  const driving=[...others.slice(0,Math.max(0,fit-own.length)),...own];
  runners.style.maxHeight=Math.max(rowH*own.length,room)+'px';
  driving.forEach((entry,i)=>{
    let button=runners.children[i];
    if(!button){button=document.createElement('button');button.type='button';runners.appendChild(button);}
    const driver=(entry.querySelector('.ap-rival-name')||entry.querySelector('span'))?.textContent.trim()||'';
    const rank=entry.querySelector('b')?.textContent.trim()||'–';
    const html=`<b${lapClass(entry)}>${esc(rank)}</b><span>${esc(short(driver))}</span>`;
    if(button._html!==html){button.innerHTML=html;button._html=html;}
    button.classList.toggle('watched',entry===row);button.title=driver;button.onclick=()=>{view.classList.add('ap-tw-open');entry.scrollIntoView({block:'nearest'});};
  });
  while(runners.children.length>driving.length)runners.lastElementChild.remove();
  // One explicit car switch sits under the phone radio, separate from the timing tower.
  const watch=[...view.querySelectorAll('.ap-watch button')];
  let switcher=view.querySelector(':scope > .ap-phone-switch');
  if(watch.length>1){
    if(!switcher){switcher=document.createElement('button');switcher.type='button';switcher.className='ap-phone-switch';view.appendChild(switcher);}
    const current=Math.max(0,watch.findIndex(b=>b.classList.contains('on'))),next=watch[(current+1)%watch.length];
    switcher.textContent='⇄';
    switcher.title=(t?t('ap_watch_car'):'Watch this car')+' · '+next.textContent.trim();
    switcher.setAttribute('aria-label',switcher.title);switcher.onclick=()=>next.click();
  }else switcher?.remove();
  // the lap timer on the right names its driver: position and three letters before the time
  const timer=view.querySelector('.ap-hud-t');
  if(timer){let who=timer.querySelector(':scope>.ap-ph-who:not(.ap-mate-part)');
    if(!who){who=document.createElement('div');who.className='ap-ph-who';timer.insertBefore(who,timer.firstChild);}
    const w=pos+' '+name;if(who.textContent!==w)who.textContent=w;}
  // above the names of the classification: which lap it is and how long the session lasts (a race has its own status bar)
  const tower=view.querySelector('.ap-tower'),lapEl=view.querySelector('#h-lap,[data-race-lap]');
  if(tower&&lapEl){
    let bar=ph.querySelector('.ap-ph-laps');
    if(!bar){bar=document.createElement('div');bar.className='ap-ph-laps';ph.insertBefore(bar,ph.firstChild);}
    const cnt=lapEl.dataset.n!=null?lapEl.dataset.n+(lapEl.dataset.m?'/'+lapEl.dataset.m:''):lapEl.textContent.trim();
    const txt=['🏁 '+cnt,view.querySelector('#h-session-clock')?.textContent.trim()].filter(Boolean).join(' · ');
    if(bar.textContent!==txt)bar.textContent=txt;
    view.classList.add('ap-has-laps');
  }
  return true;
}
export function fitHud(view,t){
  const phone=phoneHud(view,t);
  const hud=view?.querySelector('.ap-hud'),tower=hud?.querySelector('.ap-tower'),left=hud?.querySelector('.ap-hud-l');
  if(!hud||!tower||!left)return;
  const controls=view.querySelector('.ap-ctl'),base=parseFloat(getComputedStyle(left).getPropertyValue('--ap-hud-bottom'))||58;
  // Camera and speed controls wrap into several rows on phones.
  const bottom=Math.max(base,controls?controls.offsetHeight+(parseFloat(getComputedStyle(controls).bottom)||0)+8:0);
  view.style.setProperty('--ap-controls-clearance', bottom+'px');
  left.style.bottom=phone?(controls?controls.offsetHeight+8:8)+'px':bottom+'px';
  const top=parseFloat(getComputedStyle(tower).top)||0;
  // a phone shows only the head of the classification; a big screen may show most of it
  const room=Math.min(hud.clientHeight-left.offsetHeight-bottom-top-8,hud.clientHeight*(innerWidth<=860?.3:.7));
  tower.style.maxHeight=Math.max(130,room)+'px';
  // On a phone the weather row, car switch and radio stack above the speed strip.
  const gauges=hud.querySelector('.ap-gauges');
  const gaugesBottom=parseFloat(left.style.bottom)+left.offsetHeight+6;
  if(gauges&&phone)gauges.style.bottom=gaugesBottom+'px';
  else if(gauges)gauges.style.removeProperty('bottom');
  const switcher=view.querySelector(':scope > .ap-phone-switch');
  const radio=phone && view.querySelector('.ap-radio');
  if(radio){
    const switchBottom=gaugesBottom+(gauges ? gauges.offsetHeight+6 : 0);
    if(switcher)switcher.style.bottom=switchBottom+'px';
    const radioBottom=switchBottom+(switcher ? switcher.offsetHeight+6 : 0);
    const timer=hud.querySelector('.ap-hud-t');
    const timerBottom=timer ? timer.offsetTop+timer.offsetHeight : 0;
    view.style.setProperty('--ap-phone-radio-bottom',radioBottom+'px');
    view.style.setProperty('--ap-phone-radio-room',Math.max(32,hud.clientHeight-radioBottom-timerBottom-6)+'px');
  }else if(phone&&switcher){
    const anchor=view.querySelector('[data-race-wx]')||view.querySelector('.ap-hud-t');
    const rect=view.getBoundingClientRect();
    const floor=left.getBoundingClientRect().top-rect.top-switcher.offsetHeight-8;
    const a=anchor?.getBoundingClientRect();
    switcher.style.top=Math.max(0,Math.min(floor,Math.max(156,a&&a.height?a.bottom-rect.top+6:156)))+'px';
  }
  const rows=tower.querySelector('#h-order,[data-race-order]');
  if(rows){const head=(tower.querySelector('.ap-tower-head')?.offsetHeight||0)+(tower.querySelector('.ap-race-status')?.offsetHeight||0),own=tower.querySelector('#h-own-position')?.offsetHeight||0;const rowH=rows.querySelector(':scope > .ap-order-row:not(.ap-order-pin)')?.offsetHeight||0;/* room for both of our pinned cars and one more row */rows.style.maxHeight=Math.max(78,rowH*3,room-head-own)+'px';rows.style.overflowY='auto';if(rows._classificationFocus)focusClassification(rows);}
}
// Keep the authoritative 100 ms steps intact; render one step behind using the
// accumulator fraction. Unwrapped distance also interpolates across the finish line.
export class RacePlayback {
  constructor(race){this.race=race;this.acc=0;this.previous=race.cars.map(c=>({...c}));}
  advance(dt){
    if(this.race.done)return;
    this.acc+=dt;
    while(this.acc>=.1){
      this.previous=this.race.cars.map(c=>({...c}));
      this.race.step();this.acc-=.1;
      if(this.race.done)break;
    }
  }
  sample(i){
    const c=this.race.cars[i],a=this.previous[i],f=this.race.done?1:Math.min(1,Math.max(0,this.acc/.1));
    const pedal = (a.pedal || 0) * (1 - f) + (c.pedal || 0) * f;
    return {...c,p:a.p+(c.p-a.p)*f,lane:a.lane+(c.lane-a.lane)*f,v:a.v+(c.v-a.v)*f,pedal};
  }
}

// Short-range weather for the HUD: what the next few minutes bring, and a lap-by-lap table for strategy calls.
const WX_RAIN=.02,wxSky=c=>c.rain>.5?'🌧️':c.rain>.02?'🌦️':c.cloud>.72?'☁️':c.cloud>.35?'⛅':'☀️';
const wxPct=c=>Math.round(100*Math.max(0,Math.min(1,c.pp!=null?Math.max(c.pp,c.rain||0):(c.rain||0))));
// `half` is the half-width of the rain-chance range the team's meteorologist can give (null: nobody, no forecast).
export function weatherShort(M,forecast,hf,t,span=10,half=0){
  const at=m=>M.SIM.condAt(forecast,hf+m/60),now=at(0).rain>WX_RAIN;let change=null;
  for(let s=15;s<=span*60&&change==null;s+=15)if((at(s/60).rain>WX_RAIN)!==now)change=Math.max(1,Math.round(s/60));
  const FX=M.FX,wat=at(0).water||0,state=`${wxSky(at(0))} ${esc(now?t('ap_wx_raining'):wat>.05?t(wat>1.05?'ap_wx_track_soaked':wat>.15?'ap_wx_track_wet':'ap_wx_track_damp')+' '+(wat<.1?wat.toFixed(2):wat.toFixed(1)):t('ap_wx_track_dry'))}`;
  if(half==null)return `<span>${state}</span><small>${esc(t('ap_wx_none'))}</small>`;
  const chance=FX.wxText(wxPct(at(0)),'r'+Math.floor(hf*6),half);
  if(!FX.wxShortOn(half))return `<span>${state} · ${chance}</span><small>${esc(t('ap_wx_hourly_only'))}</small>`;
  if(half<=6){const msg=now?(change==null?'ap_wx_short_wet':'ap_wx_short_stops'):(change==null?'ap_wx_short_dry':'ap_wx_short_starts');
    return `<span>${state} · ${chance}</span><small>${esc(t(msg,{n:change??span}))}</small>`;}
  const top=Math.max(...[0,span/2,span].map(m=>wxPct(at(m))));
  return `<span>${state} · ${chance}</span><small>${esc(t('ap_wx_short_chance',{n:FX.wxText(top,'a'+Math.floor(hf*6),half),m:span}))}</small>`;
}
// How wet the track is expected to be: the word and the water, a range when the meteorologist is not exact
function wxWaterText(M,water,key,half,t){
  const r=M.FX.wxWater(water,key,half);if(!r)return '—';
  const word=r.mid>1.05?'soaked':r.mid>.15?'wet':r.mid>.05?'damp':'dry',n=v=>v<.1?v.toFixed(2):v.toFixed(1);
  if(word==='dry'&&r.hi<.1)return t('ap_wx_w_dry');
  return t('ap_wx_w_'+word)+' '+(r.exact?n(r.lo):n(r.lo)+'–'+n(r.hi));
}
export function weatherLapsHtml(M,forecast,hf,lapSec,lap,laps,t,half=0){
  const rows=[];const last=Math.min(laps,lap+11);
  for(let n=lap;n<=last;n++){
    const m=(n-lap+.5)*lapSec/60,c=M.SIM.condAt(forecast,hf+m/60);
    rows.push(`<tr><td>${n}</td><td>${esc(t('ap_wx_in',{n:Math.max(0,Math.round(m))}))}</td><td>${wxSky(c)}</td><td><b>${esc(M.FX.wxText(wxPct(c),'l'+n+':'+Math.floor(hf*2),half))}</b></td><td>${half<=6&&c.rain>WX_RAIN?esc(t('ap_wx_intensity',{n:(c.rain*2.5).toFixed(1)})):'—'}</td><td>${esc(wxWaterText(M,c.water||0,'w'+n+':'+Math.floor(hf*2),half,t))}</td><td>${Math.round(c.track)}°</td></tr>`);
  }
  return `<div class="ap-sum-in ap-wxlaps" role="dialog" aria-modal="true"><h2>${esc(t('ap_wx_by_lap'))}</h2><div class="ap-scroll"><table class="ap-table"><tr><th>${esc(t('ap_wx_col_lap'))}</th><th></th><th></th><th>${esc(t('ap_wx_col_rain'))}</th><th>mm/h</th><th>${esc(t('ap_wx_col_track'))}</th><th>${esc(t('ap_asphalt'))}</th></tr>${rows.join('')}</table></div><p class="ap-hint">${esc(t('ap_wx_by_lap_hint'))}</p><button class="ap-btn" data-wx-close>${esc(t('ap_close'))}</button></div>`;
}
export function openWeatherLaps(host,html){
  const ov=document.createElement('div');ov.className='ap-sum';
  ov.innerHTML=html;host.appendChild(ov);
  const close=()=>ov.remove();ov.querySelector('[data-wx-close]').onclick=close;ov.addEventListener('click',e=>{if(e.target===ov)close();});return ov;
}

function deltaHtml(value, reference) {
  if (value == null || reference == null) return '—';
  const delta = Math.round((value - reference) * 1000);
  return `<span class="${delta < 0 ? 'ap-time-faster' : delta > 0 ? 'ap-time-slower' : ''}">${delta < 0 ? '−' : '+'}${(Math.abs(delta) / 1000).toFixed(3)}</span>`;
}

export function trackRecordButton(t, time, record) {
  const label = record == null ? '—' : time(record);
  return `<button type="button" class="ap-track-record" data-track-record aria-haspopup="dialog"
    aria-label="${esc(t('ap_track_record'))}${record == null ? '' : ' · ' + esc(label)}">${esc(label)}</button>`;
}

function openRecordDialog(button, title, name, t, content) {
  const host = button.closest('.ap-view, .ap-screen');
  if (!host || host.querySelector('dialog.ap-record-dialog')) return;
  const dialog = document.createElement('dialog');
  dialog.className = 'ap-record-dialog';
  dialog.setAttribute('aria-labelledby', 'ap-record-title');
  dialog.innerHTML = `<div class="ap-record-heading"><h2 id="ap-record-title">${esc(title)}
    <small>${esc(name)}</small></h2><button type="button" class="ap-btn ap-ghost" autofocus>${esc(t('ap_close'))}</button></div>
    ${content}`;
  host.append(dialog);
  dialog.querySelector('button').onclick = () => dialog.close();
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => {
    dialog.remove();
    if (button.isConnected) button.focus({ preventScroll: true });
  }, { once: true });
  dialog.showModal();
  return dialog;
}

export async function showTrackLeaderboard(button, { name, t, time, dates, load, personName }) {
  const dialog = openRecordDialog(button, t('ap_tab_stats'), name, t,
    `<div class="ap-record-scroll" aria-busy="true"><p class="ap-hint" role="status">${esc(t('ap_preparing'))}</p></div>`);
  if (!dialog) return;
  const body = dialog.querySelector('.ap-record-scroll');
  try {
    const [rows, formatDate] = await Promise.all([load(), dates()]);
    if (!dialog.open) return;
    body.innerHTML = rows.length ? `<table class="ap-record-table ap-leaderboard"><thead><tr>
      <th scope="col">#</th><th scope="col">${esc(t('ap_tab_driver'))}</th>
      <th scope="col">${esc(t('ap_record_personal'))}</th><th scope="col">${esc(t('ap_record_interval'))}</th>
      </tr></thead><tbody>${rows.map((row, i) => `<tr><td>${i + 1}</td>
      <th scope="row">${esc(personName(row, t('ap_unknown_driver')))}</th>
      <td><strong>${time(row.time)}</strong><small>${esc(formatDate(row.at))}</small></td>
      <td>${deltaHtml(row.time, rows[i - 1]?.time)}</td></tr>`).join('')}</tbody></table>` :
      `<p class="ap-hint" role="status">${esc(t('ap_no_competitive_laps'))}</p>`;
  } catch (_) {
    if (dialog.open) body.innerHTML = `<p class="ap-hint" role="alert">${esc(t('ap_error'))}</p>`;
  } finally {
    body.removeAttribute('aria-busy');
  }
}

// The track record table: each car's personal record, its last and its fastest lap in this session.
// A click on a column head orders the table by it (a second click turns the order round). The order stays for the
// whole session, also when the table is closed and opened again; a new session starts with the records first.
export function bindTrackRecords(view, { t, time, name, trackRecords, entries, dates }) {
  const COLS = [['name', 'ap_tab_driver'], ['record', 'ap_record_personal'], ['last', 'ap_last_lap'], ['best', 'ap_fastest_lap'], ['delta', 'ap_record_delta']];
  let sort = { key: 'record', dir: 1 };
  const value = (row, key) => key === 'record' ? row.record?.time : key === 'last' ? row.last?.time : key === 'best' ? row.best
    : key === 'delta' ? (row.best == null || row.record?.time == null ? null : row.best - row.record.time) : null;
  const order = rows => rows.sort((a, b) => {
    if (sort.key === 'name') return sort.dir * String(a.name).localeCompare(String(b.name));
    const x = value(a, sort.key), y = value(b, sort.key);
    if (x == null || y == null) return (x == null) - (y == null) || (value(a, 'record') ?? Infinity) - (value(b, 'record') ?? Infinity);
    return sort.dir * (x - y) || (a.record?.time ?? Infinity) - (b.record?.time ?? Infinity) || (a.best ?? Infinity) - (b.best ?? Infinity);
  });
  view.addEventListener('click', async event => {
    const button = event.target.closest('[data-track-record]');
    if (!button) return;
    const dialog = openRecordDialog(button, t('ap_track_record'), name, t,
      `<div class="ap-record-scroll"><table class="ap-record-table ap-record-sortable"><thead><tr><th>#</th>
      ${COLS.map(([key, label]) => `<th aria-sort="none"><button type="button" data-record-sort="${key}">${esc(t(label))}<i aria-hidden="true"></i></button></th>`).join('')}
      </tr></thead><tbody></tbody></table></div>`);
    if (!dialog) return;
    const body = dialog.querySelector('tbody');
    let formatDate, lastHtml;
    const paintHead = () => dialog.querySelectorAll('[data-record-sort]').forEach(b => {
      const on = b.dataset.recordSort === sort.key;
      b.closest('th').setAttribute('aria-sort', on ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none');
      b.classList.toggle('on', on); b.querySelector('i').textContent = on ? (sort.dir > 0 ? ' ▲' : ' ▼') : '';
    });
    const paint = () => {
      if (!dialog.isConnected) { clearInterval(timer); return; }
      const rows = order(entries().map(entry => ({
        ...entry, record: entry.record ?? trackRecords?.pilots?.[entry.id],
      })));
      const html = rows.map((row, i) => `<tr><td>${i + 1}</td><th scope="row">${esc(row.name)}</th>
        <td>${row.record ? `<strong>${time(row.record.time)}</strong><small>${esc(formatDate?.(row.record.at) || '…')}</small>` : '—'}</td>
        <td>${row.last ? `<span class="${row.last.valid === false ? 'ap-lap-invalid' : ''}" title="${row.last.valid === false ? esc(t('ap_invalid')) : ''}">${time(row.last.time)}</span>` : '—'}</td>
        <td>${row.best == null ? '—' : time(row.best)}</td><td>${deltaHtml(row.best, row.record?.time)}</td></tr>`).join('');
      if (html !== lastHtml) { body.innerHTML = html; lastHtml = html; }
    };
    dialog.querySelectorAll('[data-record-sort]').forEach(b => b.onclick = () => {
      const key = b.dataset.recordSort;
      sort = sort.key === key ? { key, dir: -sort.dir } : { key, dir: 1 };
      paintHead(); paint();
    });
    const timer = setInterval(paint, 500);
    dialog.addEventListener('close', () => clearInterval(timer), { once: true });
    paintHead(); paint();
    formatDate = await dates?.();
    if (dialog.open) { lastHtml = null; paint(); }
  });
}

function kartResults(m, t, time, personName) {
  return m.classification.map((pilot, index) => {
    const detail = m.lap_details?.[pilot.id];
    let record = detail?.record?.time;
    const laps = (detail?.laps || []).map((lap, n) => {
      const comparison = lap.valid ? deltaHtml(lap.time, record) : esc(t('ap_invalid'));
      if (lap.valid && (record == null || lap.time < record)) record = lap.time;
      return `<tr><td>${n + 1}</td><td>${time(lap.time)}</td><td>${comparison}</td></tr>`;
    }).join('');
    const gains = Object.entries(m.gains?.[pilot.id] || {}).sort((a, b) => b[1] - a[1]);
    return `<article class="ap-kart-pilot">
      <h3><span>P${pilot.position ?? index + 1}</span> ${esc(personName(pilot))}</h3>
      ${pilot.tyre_remaining == null ? '' : `<p class="ap-hint">${esc(t('ap_hud_left'))} <b>${pilot.tyre_remaining}%</b></p>`}
      <h4>${esc(t('ap_kart_skill_changes'))}</h4>
      ${gains.length ? `<ul class="ap-kart-skills">${gains.map(([skill, gain]) =>
        `<li>${esc(t('ap_k_' + skill))}<b class="${gain < 0 ? 'ap-time-slower' : 'ap-time-faster'}">${gain > 0 ? '+' : ''}${gain.toFixed(3)}</b></li>`).join('')}</ul>` :
        `<p class="ap-hint">${esc(t('ap_kart_no_skill_changes'))}</p>`}
      <details ${index === 0 ? 'open' : ''}><summary>${esc(t('ap_laps'))}</summary>
        <p class="ap-kart-reference">${esc(t('ap_record_personal'))} <b>${record == null ? '—' : time(record)}</b></p>
        <table class="ap-record-table"><thead><tr><th>${esc(t('ap_wx_col_lap'))}</th><th>${esc(t('ap_time_h'))}</th>
          <th>${esc(t('ap_record_delta'))}</th></tr></thead><tbody>${laps}</tbody></table></details></article>`;
  }).join('');
}

export function playRace({host,M,track,payload,t,money,time,sendPit,sendMode,sendRetire,confirmRetire,onFinish,onGarage,RaceModel,sound,saveProgress,recordDates,recordTrackName,personName=p=>p?.name||'',shortName=()=>''}){
  const race=new RaceModel(payload.race_config,payload.race_commands||[]),L=race.length,kart=!!payload.race_config.kart;
  // a reloaded page runs the race again, with the stored pit calls, up to where it was
  const checkpointKey='racelandia-2:race:'+payload.session;
  let localTime=0;try{localTime=Number(localStorage.getItem(checkpointKey))||0;}catch(_){}
  const resumeAt=Math.max(Number(payload.progress?.t)||0,Math.min(20000,localTime),...(payload.race_commands||[]).map(c=>c.t));
  for(let n=0;resumeAt>0&&race.t<resumeAt-.05&&!race.done&&n<400000;n++)race.step();
  const playback=new RacePlayback(race);
  let saveAt=performance.now(),localAt=0;
  function checkpoint(force=false){
    if(dead||reported)return;
    const now=performance.now();
    if(force||now-localAt>=100){localAt=now;try{localStorage.setItem(checkpointKey,String(race.t));}catch(_){}}
    if(saveProgress&&(force||now-saveAt>=1000)){saveAt=now;saveProgress(race.t);}
  }
  const flushProgress=()=>checkpoint(true);
  window.addEventListener('pagehide',flushProgress);document.addEventListener('visibilitychange',flushProgress);
  let paused=false,dead=false,reported=false,speed=1,drawAcc=1,pending=false,shown=null;
  // The team has two cars in the race: the one being watched is the one the camera, the instruments and the pit calls belong to.
  const ownIds=race.cars.filter(c=>c.e.mine).map(c=>c.e.id);let watched=ownIds[0]||'player';
  const ownCar=()=>race.by_id[watched],ownIndex=()=>race.cars.indexOf(ownCar()),entryOf=()=>payload.entries?.[watched]||{tyre_set:payload.tyre_set,tyres:payload.tyres};
  host.innerHTML=`<div class="ap-view ap-race-view"><div class="ap-3d" id="ap-race-3d"></div><div class="ap-hud">
    <div class="ap-tower ap-race-tower"><div class="ap-race-status"><i class="ap-flag" data-race-flags>⚑</i><b data-race-lap></b><small data-race-sc></small></div><div class="ap-tower-head"><b>${esc(t('ap_classification'))}</b><span class="ap-tower-tools"><button class="ap-gap-toggle" data-race-gapmode title="${esc(t('ap_gap_toggle'))}">${esc(t('ap_gap'))} ⇅</button><button class="ap-gap-toggle ap-tower-expand" data-race-expand aria-expanded="false" title="${esc(t('ap_tower_expand'))}" aria-label="${esc(t('ap_tower_expand'))}">▸</button></span></div><div class="ap-race-order" data-race-order></div></div>
    <div class="ap-hud-l"><div class="ap-speed"><b data-race-speed>0</b><small>km/h</small><span data-race-gear>N</span></div>${drivingMetersHtml(t)}<div class="ap-race-telemetry" data-race-tyres></div></div>
    <div class="ap-hud-r"><canvas data-race-map width="170" height="120"></canvas>${trackRecordButton(t,time,payload.track_records?.time)}<button class="ap-wxbox" data-race-wx title="${esc(t('ap_wx_tap'))}"></button></div><div class="ap-lights" data-race-lights></div><button class="ap-cam-chip" data-race-camchip hidden></button><div class="ap-radio shut" data-race-radio><button type="button" class="ap-radio-head" data-race-radio-head aria-expanded="false" aria-label="${esc(t('ap_race_radio'))}"><span><span class="ap-radio-ic">🎙️</span><span class="ap-radio-tt"> ${esc(t('ap_race_radio'))}</span></span><i aria-hidden="true">▾</i></button><div class="ap-radio-list" data-race-radio-list aria-live="polite"></div></div><div class="ap-fastest-banner" data-fastest-banner role="status" hidden></div>
    </div><div class="ap-ctl"><div class="ap-cams">${['chase','cockpit','tv','heli','nose','orbit'].map(c=>`<button data-race-cam="${c}">${esc(t('ap_cam_'+c))}</button>`).join('')}</div>
    <div class="ap-race-pit">${ownIds.length>1&&!kart?`<div class="ap-watch">${ownIds.map(id=>`<button data-race-watch="${id}" title="${esc(t('ap_watch_car'))}">${esc(personName(payload.entries?.[id])||id)}</button>`).join('')}</div>`:''}<button class="ap-boxbtn" data-race-box>${esc(t('ap_box'))}</button>${race.ersLines&&!kart&&sendMode?`<div class="ap-modewrap"><button class="ap-boxbtn ap-modebtn" data-race-mode aria-haspopup="true" aria-expanded="false"></button><div class="ap-modemenu" data-race-modemenu hidden>${['auto','push','save'].map(k=>`<button type="button" data-race-setmode="${k}">${esc(t('ap_mode_'+k))}</button>`).join('')}</div></div>`:''}</div>
    <div class="ap-speeds"><button data-race-replay></button><button data-race-sound>${soundIcon(sound?.mode||(sound?.enabled===false?'off':'full'))}</button></div></div></div>`;
  const FACT=[.92,1.10,.96,1.02];                       // a left-handed circuit works the right-hand tyres harder
  const asked=new Set();
  // Every set of the weekend can go on, also one taken off earlier in the race; only the set on the car cannot.
  // the calls still standing: one the next command of the same car takes back (a cancel) never happened
  const standing=()=>race.commands.filter((c,i)=>!c.cancel&&!c.retire&&!race.commands.slice(i+1).find(x=>(x.car||'player')===(c.car||'player'))?.cancel);
  const entryFor=id=>payload.entries?.[id]||{tyre_set:payload.tyre_set,tyres:payload.tyres};
  const onCar=(id=watched)=>standing().filter(c=>(c.car||'player')===id&&c.set).at(-1)?.set??entryFor(id).tyre_set.id;
  const wearOf=(x,id=watched)=>race.by_id[id]?.sets?.[x.id]??x.wear.reduce((a,b)=>a+b,0)/4;
  const free=(id=watched)=>{const current=onCar(id);return (entryFor(id).tyres||[]).filter(x=>x.id!==current&&Math.max(...x.wear)<.98&&wearOf(x,id)<.98);};
  const q=s=>host.querySelector(s),view=M.VIEW.createView(M.THREE,q('#ap-race-3d'),track,{low:matchMedia('(pointer:coarse)').matches,venue:payload.venue,site:payload.site,kart,livery:ownCar().e.livery,compound:entryOf().tyre_set?.compound||payload.compound});
  bindTrackRecords(q('.ap-view'), {
    t, time, name: recordTrackName, trackRecords: payload.track_records, dates: recordDates,
    entries: () => race.cars.map(car => ({ id: car.e.id, name: personName(car.e), best: race.bests[car.e.id], last: race.lasts?.[car.e.id] })),
  });
  view.setConditions(M.SIM.condAt(payload.forecast,payload.hour||12),payload.hour||12);view.setCamera('chase');let setLapStart=0,lastStops=0,weatherAt=-9;
  // the strategist's live plan per car: where its current set started, the last plan and the lap a changed plan is new until
  const stintOf={},planOf={};
  // The strategist's plan from here to the flag, worked out again every lap like a navigation: the laps each stint ends
  // with, the stints already driven gone. null: no strategist or nothing to plan from (the set's own estimate is shown).
  function planFor(own,water,id){
    const err=payload.tyre_err;
    if(err==null||kart||own.dnf||own.finish!==null||!payload.laps)return null;
    const frac=own.p<0?0:mod(own.p,L)/L,prog=own.laps+frac;
    let st=stintOf[id];
    if(!st||st.stops!==own.stops)st=stintOf[id]={stops:own.stops,lap:prog,wear:own.wear,fresh:!!st||prog<.5};
    const onSet=prog-st.lap,measured=st.fresh&&onSet>=1?Math.max(0,own.wear-st.wear)/onSet:null;
    // which tyres the track wants a lap from now: the strategist sees the water coming on the track
    const lapSec=prog>.7?Math.max(30,(race.t-race.cfg.lights)/prog):90,ahead0=Math.max(M.RACE.waterAt(race.cfg,race.t+lapSec*.5),M.RACE.waterAt(race.cfg,race.t+lapSec));
    // the water the next lap will be driven on (a drying track does not keep the rain tyres in the plan); once the call was for rain tyres
    // it is only withdrawn when the track is clearly drying out, so the advice does not flip back and forth around the limit
    const ahead=planOf[id]?.rain&&ahead0>.08?Math.max(ahead0,.16):ahead0;
    const sets=free(id),have=new Set([own.compound,...sets.map(x=>x.compound)]);
    const wants=['S','M','H','I','W'].filter(c=>have.has(c)).sort((a,b)=>M.RACE.compoundGrip(b,ahead)-M.RACE.compoundGrip(a,ahead))[0]||own.compound;
    const wet=c=>c==='I'||c==='W',key=[id,own.laps,own.stops,own.compound,wet(wants)?wants:'dry'].join('|');
    let p=planOf[id];
    if(!p||p.key!==key){
      let res=null,rain=null;
      if(wet(wants))rain=wet(own.compound)?{stay:own.compound}:{box:wants};
      else res=M.FX.liveStrategy({notes:payload.tyre_notes?.[id]||{},err,cliff:payload.tyre_cliff??.72,cur:{compound:own.compound,wear:own.wear,measured,onSet,frac},
        lapsDone:own.laps,raceLaps:payload.laps,sets:sets.map(x=>({compound:x.compound,wear:wearOf(x,id)})),used:own.used||[own.compound],prev:p?.sig||null,mustStop:wet(own.compound)});
      const sig=res?.sig||null,next=res?.stints[0]?.to;
      // a plan that changed course is marked new for one lap: other tyres, or a stop moved by two laps or more
      const changed=!!(p&&p.sig&&sig&&(p.sig!==sig||Math.abs((p.next??0)-(next??0))>=2)&&p.lap!==own.laps);
      p=planOf[id]={key,res,rain,sig:sig||p?.sig||null,next,lap:own.laps,newUntil:changed?own.laps+1:(p?.newUntil??-1)};
    }
    return p;
  }
  function strategistHtml(own,water){
    const p=planFor(own,water,watched);
    if(!p)return null;
    // one line under the tyres: an icon for the strategist (named in its title), a changed plan glows for one lap
    const isNew=own.laps<p.newUntil,head=`<span class="ap-rt-icon" title="${esc(t('ap_rt_strategy'))}" aria-label="${esc(t('ap_rt_strategy'))}">📋</span>`;
    const chip=(c,text,cls='',title='')=>`<b class="${cls}"${title?` title="${esc(title)}"`:''}><i class="ap-dot ap-dot-${esc(c)}"></i>${esc(c)}${esc(text)}</b>`;
    if(p.rain)return `<div class="ap-wheel-footer ap-rt-plan${isNew?' ap-rt-new':''}"${isNew?` title="${esc(t('ap_rt_new'))}"`:''}>${head}<span>${p.rain.box?chip(p.rain.box,' '+t('ap_rt_box'),'on box',t('ap_rt_rain_box',{c:t('ap_c_'+p.rain.box)})):chip(p.rain.stay,' ✓','on',t('ap_rt_rain_stay'))}</span></div>`;
    if(!p.res)return null;
    if(p.res.short)return `<div class="ap-wheel-footer ap-rt-plan ap-rt-wrap${isNew?' ap-rt-new':''}"${isNew?` title="${esc(t('ap_rt_new'))}"`:''}>${head}<span><b class="box">${esc(t('ap_rt_short'))}</b></span></div>`;
    const S=p.res.stints,boxNow=S.length>1&&S[0].to<=own.laps+1;
    return `<div class="ap-wheel-footer ap-rt-plan${isNew?' ap-rt-new':''}"${isNew?` title="${esc(t('ap_rt_new'))}"`:''}>${head}<span>${S.map((x,i)=>chip(x.compound,i===S.length-1?'🏁':String(x.to),i===0?(boxNow?'on box':'on'):'',i===S.length-1?t('ap_rt_flag'):i===0&&boxNow?t('ap_rt_box_now'):t('ap_rt_to',{n:x.to}))).join('')}</span></div>`;
  }
  q('[data-race-wx]').onclick=()=>{if(!M.FX.wxShortOn(payload.wx_half))return;
    const own=ownCar(),prog=own.laps+Math.max(0,(own.p%L)/L),lapSec=prog>.7?race.t/prog:L/50,hf=(payload.hour||12)+race.t/3600;
    openWeatherLaps(host.querySelector('.ap-race-view'),weatherLapsHtml(M,payload.forecast,hf-(prog%1)*lapSec/3600+0,lapSec,Math.min(payload.laps,own.laps+1),payload.laps,t,payload.wx_half));
  };

  let soundMode=sound?.mode||(sound?.enabled===false?'off':'full'),soundEnabled=soundMode!=='off',engine=null;
  const ensureSound=()=>{if(soundEnabled&&!engine){try{engine=sound?.factory({enabled:true,context:sound.context?.()});}catch(_){}}};ensureSound();
  const paintSound=bindSoundButton(q('[data-race-sound]'),{engine:()=>engine,mode:()=>soundMode,t,setMode:mode=>{soundMode=mode;soundEnabled=mode!=='off';ensureSound();engine?.setEnabled(soundEnabled);sound?.changed(mode);}});
  if(kart) for(const selector of ['[data-race-gear]']) q(selector).style.display='none';
  let pitDialog=null;
  const closePitDialog=()=>{pitDialog?.remove();pitDialog=null;};
  const retireButton=()=>`<button class="ap-btn ap-ghost ap-pit-retire" data-plan-retire>${esc(t('ap_pit_retire'))}</button>`;
  function bindRetirement(dialog, car) {
    const button=dialog.querySelector('[data-plan-retire]');
    button.onclick=async()=>{
      if(pending||race.done||car.dnf||car.finish!==null)return;
      pending=true;
      button.disabled=true;
      try {
        if(!await confirmRetire()||dead||!dialog.isConnected)return;
        const command={t:Math.round((race.t+.1)*10)/10,car:car.e.id,retire:true};
        if(await sendRetire(command)){
          if(dead)return;
          race.commands.push(command);
          closePitDialog();
          checkpoint(true);
          return;
        }
        dialog.querySelector('[data-plan-error]').textContent=t('ap_pit_retire_failed');
      } catch {
        dialog.querySelector('[data-plan-error]').textContent=t('ap_pit_retire_failed');
      } finally {
        pending=false;
        button.disabled=false;
      }
    };
  }
  q('[data-race-box]').addEventListener('click',()=>{
    const c=ownCar();
    if(pending||pitDialog||race.done||c.dnf||c.finish!==null||c.retire_requested||
       (c.pit&&c.serviced)||race.commands.some(x=>x.t>race.t))return;
    if(kart||c.request||c.pit){
      const ov=document.createElement('div');pitDialog=ov;ov.className='ap-pitpanel';
      if(c.pit)ov.dataset.pauseAtBox='1';
      ov.innerHTML=`<div class="ap-pit-in" role="dialog" aria-modal="true" aria-labelledby="ap-race-plan-title">
        <h2 id="ap-race-plan-title">${esc(t('ap_pit_title'))}</h2><p>${esc(personName(c.e))}</p>
        <p data-plan-error class="ap-warn" role="status"></p>
        ${c.request&&!c.pit&&!kart?`<p>${esc(t('ap_pit_called'))}</p><button class="ap-btn" data-plan-uncall>${esc(t('ap_pit_uncall'))}</button> `:''}<button class="ap-btn ap-ghost" data-plan-cancel>${esc(t('ap_cancel'))}</button>${retireButton()}</div>`;
      q('.ap-view').appendChild(ov);
      ov.querySelector('[data-plan-cancel]').onclick=()=>{if(!pending)closePitDialog();};
      // the call can be taken back until the car turns into the pit lane
      const uncall=ov.querySelector('[data-plan-uncall]');
      if(uncall)uncall.onclick=async()=>{
        if(pending)return;
        if(race.done||c.dnf||c.finish!==null||c.pit||!c.request){closePitDialog();return;}
        pending=true;ov.querySelectorAll('button').forEach(b=>b.disabled=true);
        const command={t:Math.round((race.t+.1)*10)/10,cancel:true,...(c.e.id!=='player'?{car:c.e.id}:{})};
        try{
          const ok=await sendPit(command);
          if(dead)return;
          if(ok){const last=standing().filter(x=>(x.car||'player')===c.e.id).at(-1);if(last?.set)asked.delete(c.e.id+':'+last.set);race.commands.push(command);closePitDialog();checkpoint(true);return;}
          ov.querySelector('[data-plan-error]').textContent=t('ap_pit_uncall_failed');
        }catch{ov.querySelector('[data-plan-error]').textContent=t('ap_pit_uncall_failed');}
        finally{pending=false;if(ov.isConnected)ov.querySelectorAll('button').forEach(b=>b.disabled=false);}
      };
      bindRetirement(ov,c);
      ov.querySelector('[data-plan-cancel]').focus();
      return;
    }
    const available=free().sort((a,b)=>'HMSIW'.indexOf(a.compound)-'HMSIW'.indexOf(b.compound)||wearOf(a)-wearOf(b));
    let selected=null;
    const PART_ORDER=['frontWing','rearWing','floor','suspension','brakes','engine','gearbox','battery'];
    const used=()=>new Set(standing().flatMap(x=>[x.wing_unit,...Object.values(x.service||{})]).filter(Boolean));
    const spares=part=>(payload.spares||[]).filter(u=>u.part===part&&u.wear<.98&&!used().has(u.id)&&!(u.weekend_locked||[]).includes(watched));
    const spareOptions=part=>spares(part).map(u=>`<option value="${esc(u.id)}">${esc(t('ap_pit_spare',{ver:u.ver||1,left:Math.round((1-u.wear)*100)}))}</option>`).join('');
    const ov=document.createElement('div');pitDialog=ov;ov.className='ap-pitpanel';
    ov.innerHTML=`<div class="ap-pit-in" role="dialog" aria-modal="true" aria-labelledby="ap-race-plan-title"><h2 id="ap-race-plan-title">${esc(t('ap_pit_plan'))}</h2><p class="ap-pit-car">${esc(personName(c.e))}</p><p class="ap-hint">${esc(t('ap_pit_plan_hint'))}</p>
      <h3>${esc(t('ap_tyres'))}</h3><div class="ap-setrow"><div class="ap-setchip ap-keepchip ap-oncar">${keepTyresHtml({compound:c.compound,wear:[0,1,2,3].map(()=>c.wear||0),set:c.set_id??onCar(),label:'ap_pit_on_car'},t)}</div>${available.map(x=>`<button class="ap-setchip" data-plan-set="${esc(x.id)}" aria-pressed="false"><i class="ap-tyre-badge tyre-${x.compound}">${x.compound}</i><b>${esc(x.id)}</b><small>${x.runs||wearOf(x)>0?Math.round((1-wearOf(x))*100)+'%':esc(t('ap_set_new'))}</small></button>`).join('')}</div>
      <h3>${esc(t('ap_pit_wing'))}</h3><p class="ap-hint">${esc(t(spares('frontWing').length?'ap_pit_wing_pick':'ap_pit_wing_none'))}</p>
      <div class="ap-setrow" data-plan-wings><div class="ap-setchip ap-wingchip ap-oncar">${WING_ICON}<b>${esc(t('ap_pit_on_car'))}</b><small>${Math.round((1-(c.wing||0))*100)}%</small></div>${spares('frontWing').map(u=>`<button class="ap-setchip ap-wingchip" data-plan-wing="${esc(u.id)}" aria-pressed="false">${WING_ICON}<b>v${u.ver||1}</b><small>${Math.round((1-u.wear)*100)}%</small></button>`).join('')}</div>
      <label class="ap-service-option"><input type="checkbox" data-plan-service> ${esc(t('ap_pit_service'))}</label>
      <p class="ap-hint">${esc(t('ap_pit_service_hint'))}</p>
      <div data-plan-parts hidden>${PART_ORDER.map(k=>`<div class="ap-set"><div class="ap-set-h"><label>${esc(t('ap_part_'+k))}</label><output>${k==='frontWing'?Math.round((1-(c.wing||0))*100):Math.round((1-(payload.parts?.[k]||0))*100)}%</output></div>${spares(k).length?`<label class="ap-service-option"><select data-plan-swap="${k}"><option value="">${esc(t('ap_pit_keep'))}</option>${spareOptions(k)}</select><b>${M.RACE.SWAP_SECONDS[k]} s</b></label>`:`<p class="ap-hint">${esc(t('ap_pit_no_spare'))}</p>`}</div>`).join('')}</div>
      <p data-plan-time class="ap-hint"></p><p data-plan-error class="ap-warn" role="status"></p>
      <div class="ap-plan-actions"><button class="ap-btn ap-ghost" data-plan-cancel>${esc(t('ap_cancel'))}</button><button class="ap-btn" data-plan-confirm disabled>${esc(t('ap_box'))}</button></div>
      ${retireButton()}</div>`;
    q('.ap-view').appendChild(ov);
    const confirm=ov.querySelector('[data-plan-confirm]'),service=ov.querySelector('[data-plan-service]'),parts=ov.querySelector('[data-plan-parts]');
    // the wing is chosen like the tyres: a click on a spare fits it, a second click takes the choice back
    const wingChips=[...ov.querySelectorAll('[data-plan-wing]')],wing={value:''};
    const paintWing=()=>wingChips.forEach(b=>{const on=b.dataset.planWing===wing.value;b.classList.toggle('on',on);b.setAttribute('aria-pressed',on);b.disabled=service.checked||pending;});
    const swaps=()=>service.checked?Object.fromEntries([...ov.querySelectorAll('[data-plan-swap]')].filter(i=>i.value).map(i=>[i.dataset.planSwap,i.value])):{};
    const update=()=>{
      parts.hidden=!service.checked;if(service.checked)wing.value='';paintWing();
      const swap=swaps(),n=Object.keys(swap).length,quick=!!wing.value;
      confirm.disabled=pending||!selected&&!quick&&!n;
      const p=c.e.pit_typical,seconds=n?(selected?(p?p.tyre:2.8):.8)+M.RACE.serviceSeconds(swap):selected||quick?(p?(selected&&quick?p.both:selected?p.tyre:p.repair):((selected?2.8:.8)+(quick?6:0))):0;
      ov.querySelector('[data-plan-time]').textContent=seconds?t('ap_pit_time',{n:seconds.toFixed(1)}):'';
    };
    // no set chosen means the tyres on the car stay; a second click on the chosen set takes it back
    ov.querySelectorAll('[data-plan-set]').forEach(button=>button.onclick=()=>{const x=available.find(x=>x.id===button.dataset.planSet)||null;selected=selected===x?null:x;ov.querySelectorAll('[data-plan-set]').forEach(b=>{const on=!!selected&&b.dataset.planSet===selected.id;b.classList.toggle('on',on);b.setAttribute('aria-pressed',on);});update();});
    wingChips.forEach(b=>b.onclick=()=>{wing.value=wing.value===b.dataset.planWing?'':b.dataset.planWing;update();});
    service.onchange=update;ov.querySelectorAll('[data-plan-swap]').forEach(i=>i.onchange=update);ov.querySelector('[data-plan-cancel]').onclick=()=>{if(!pending)closePitDialog();};
    bindRetirement(ov,c);
    confirm.onclick=async()=>{
      if(pending)return;
      if(race.done||c.dnf||c.finish!==null){closePitDialog();return;}
      const swap=swaps(),quick=wing.value;
      pending=true;update();ov.querySelectorAll('button,select,input').forEach(b=>b.disabled=true);
      const command={t:Math.round((race.t+.1)*10)/10,compound:selected?.compound||null,set:selected?.id||null,...(quick?{wing:true,wing_unit:quick}:{}),...(Object.keys(swap).length?{service:swap}:{}),...(watched!=='player'?{car:watched}:{})};
      const ok=await sendPit(command);
      if(dead)return;
      if(ok){race.commands.push(command);if(selected)asked.add(watched+':'+selected.id);closePitDialog();checkpoint(true);}
      else{ov.querySelector('[data-plan-error]').textContent=t('ap_no_budget');ov.querySelectorAll('button,select,input').forEach(b=>b.disabled=false);}
      pending=false;if(pitDialog)update();
    };
    confirm.focus();
  });
  // The driver mode: it takes hold at once and holds until it is changed or the race ends it (a car close behind
  // ends saving, a spent battery ends pushing). The button pulses for a few seconds whenever the race changed it.
  const modeBtn=q('[data-race-mode]'),modeMenu=q('[data-race-modemenu]');
  const modeSeen={},userMode={},modeFlash={},modeFrom={};
  const modeName=m=>t('ap_mode_'+(m||'auto'));
  if(modeBtn){
    const closeMenu=()=>{modeMenu.hidden=true;modeBtn.setAttribute('aria-expanded','false');};
    modeBtn.onclick=e=>{e.stopPropagation();const open=modeMenu.hidden;modeMenu.hidden=!open;modeBtn.setAttribute('aria-expanded',String(open));};
    document.addEventListener('click',e=>{if(!modeMenu.hidden&&!e.target.closest('.ap-modewrap'))closeMenu();});
    modeMenu.onclick=async e=>{
      const b=e.target.closest('[data-race-setmode]');if(!b)return;e.stopPropagation();closeMenu();
      const c=ownCar();if(pending||race.done||c.dnf||c.finish!==null)return;
      const mode=b.dataset.raceSetmode;if((c.mode||'auto')===mode)return;
      const last=race.commands.length?race.commands[race.commands.length-1].t:0;
      const command={t:Math.max(Math.round((race.t+.1)*10)/10,last),mode,...(watched!=='player'?{car:watched}:{})};
      pending=true;
      try{if(await sendMode(command)){race.commands.push(command);userMode[watched]=race.t;checkpoint(true);}}
      finally{pending=false;}
    };
  }
  // ── the car's condition: a click on the tyre block opens a drawing of the car with every part coloured by how worn it is ──
  let partsDialog=null;
  const PARTS_ORDER=['frontWing','rearWing','floor','suspension','brakes','engine','gearbox','battery'];
  const wearLevel=w=>w<.4?'#4fd18b':w<.62?'#f2ce39':w<.72?'#ffab66':'#ff737a';
  function partsState(c){
    const cfg=race.cfg,km=Math.max(0,c.p)/1000/(cfg.wear_km||1),rates=cfg.wear_rates||{},out={};
    for(const k of PARTS_ORDER){
      if(k==='frontWing'){
        const before=c.e.front_wing_wear||0,swapped=(c.wing_stops?.length||0)>0;
        out[k]={wear:Math.min(1,c.wing),before:swapped?0:before,added:swapped?0:Math.max(0,c.wing-before),swapped,wing:true};
      }else{
        const before=c.parts?.[k]||0,added=Math.min(1-before,Math.max(0,(rates[k]||0)*km));
        out[k]={wear:Math.min(1,before+added),before,added,swapped:false};
      }
    }
    return out;
  }
  function carSvg(s,tyres){
    const col=k=>wearLevel(s[k].wear),tt=k=>esc(t('ap_part_'+k)+': '+Math.round((1-s[k].wear)*100)+'%');
    const wheels=[[8,38],[94,38],[6,140],[94,140]].map(([x,y],i)=>`<rect x="${x}" y="${y}" width="${i<2?18:20}" height="${i<2?36:42}" rx="5" fill="${wearLevel(tyres[i])}" stroke="#0b0f17" stroke-width="2"><title>${esc(['FL','FR','RL','RR'][i]+': '+Math.round((1-tyres[i])*100)+'%')}</title></rect>`).join('');
    const disc=[[17,56],[103,56],[16,161],[104,161]].map(([x,y])=>`<circle cx="${x}" cy="${y}" r="5" fill="${col('brakes')}" stroke="#0b0f17" stroke-width="1.5"><title>${tt('brakes')}</title></circle>`).join('');
    const arms=[[26,56,44,64],[94,56,76,64],[26,161,44,150],[94,161,76,150]].map(([a,b,c,d])=>`<line x1="${a}" y1="${b}" x2="${c}" y2="${d}" stroke="${col('suspension')}" stroke-width="4" stroke-linecap="round"><title>${tt('suspension')}</title></line>`).join('');
    return `<svg class="ap-carmap" viewBox="0 0 120 220" role="img" aria-label="${esc(t('ap_parts_title'))}">
      <rect x="30" y="52" width="60" height="118" rx="12" fill="${col('floor')}" opacity=".85"><title>${tt('floor')}</title></rect>
      ${arms}${wheels}
      <path d="M52 28 L60 8 L68 28 L72 60 L72 176 L48 176 L48 60 Z" fill="#2b3446" stroke="#0b0f17" stroke-width="2"/>
      <rect x="14" y="10" width="92" height="14" rx="4" fill="${col('frontWing')}" stroke="#0b0f17" stroke-width="2"><title>${tt('frontWing')}</title></rect>
      <rect x="50" y="88" width="20" height="26" rx="5" fill="${col('battery')}" stroke="#0b0f17" stroke-width="2"><title>${tt('battery')}</title></rect>
      <ellipse cx="60" cy="76" rx="7" ry="10" fill="#0b0f17"/>
      <rect x="47" y="124" width="26" height="34" rx="6" fill="${col('engine')}" stroke="#0b0f17" stroke-width="2"><title>${tt('engine')}</title></rect>
      <rect x="51" y="160" width="18" height="16" rx="3" fill="${col('gearbox')}" stroke="#0b0f17" stroke-width="2"><title>${tt('gearbox')}</title></rect>
      <rect x="22" y="192" width="76" height="14" rx="4" fill="${col('rearWing')}" stroke="#0b0f17" stroke-width="2"><title>${tt('rearWing')}</title></rect>
      ${disc}</svg>`;
  }
  function paintParts(){
    if(!partsDialog)return;
    const c=ownCar();
    if(!c||!c.e.mine){closeParts();return;}
    const s=partsState(c),tyres=FACT.map(f=>Math.min(1,c.wear*f));
    const rows=PARTS_ORDER.map(k=>{
      const p=s[k],left=Math.round((1-p.wear)*100),detail=p.swapped?t('ap_parts_new'):t(p.wing?'ap_parts_wing_detail':'ap_parts_detail',{a:Math.round(p.before*100),b:Math.round(p.added*100)});
      return `<div class="ap-part-row"><div class="ap-part-h"><b>${esc(t('ap_part_'+k))}</b><span style="color:${wearLevel(p.wear)}">${left}%</span></div><i class="ap-part-bar"><u style="width:${left}%;background:${wearLevel(p.wear)}"></u></i><small>${esc(detail)}</small></div>`;
    }).join('');
    const html=`<h2>${esc(t('ap_parts_title'))}</h2><p class="ap-pit-car">${esc(personName(c.e))}</p>
      <div class="ap-parts-body">${carSvg(s,tyres)}<div class="ap-parts-list">${rows}<div class="ap-part-row"><div class="ap-part-h"><b>${esc(t('ap_tyres'))}</b><span>${esc(t('ap_c_'+c.compound))}</span></div>${tyreHudHtml({compound:c.compound,wear:tyres,remaining:true},t)}</div></div></div>
      <div class="ap-plan-actions"><button class="ap-btn" data-parts-close>${esc(t('ap_close'))}</button></div>`;
    const inner=partsDialog.firstElementChild;
    if(inner._html!==html){inner.innerHTML=html;inner._html=html;}
  }
  function closeParts(){partsDialog?.remove();partsDialog=null;document.removeEventListener('keydown',partsKey);}
  function partsKey(e){if(e.key==='Escape')closeParts();}
  function openParts(){
    if(partsDialog||kart)return;
    const ov=document.createElement('div');ov.className='ap-pitpanel ap-partspanel';
    ov.innerHTML='<div class="ap-pit-in ap-parts-in" role="dialog" aria-modal="true"></div>';
    ov.onclick=e=>{if(e.target===ov||e.target.closest('[data-parts-close]'))closeParts();};
    q('.ap-view').appendChild(ov);partsDialog=ov;document.addEventListener('keydown',partsKey);paintParts();
    ov.querySelector('[data-parts-close]')?.focus();
  }
  {const box=q('[data-race-tyres]');
    if(box&&!kart){box.classList.add('ap-clickable');box.setAttribute('role','button');box.tabIndex=0;box.title=t('ap_parts_open');
      box.onclick=openParts;box.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();openParts();}};}}
  // Leaving the television picture to do something with a car of the team is not a choice of another camera: the TV button
  // blinks, and when nothing has been touched for a minute the picture goes back to it. A camera chosen by hand stays.
  let tvPending=false,lastAct=performance.now();
  host.addEventListener('pointerdown',()=>{lastAct=performance.now();},true);host.addEventListener('keydown',()=>{lastAct=performance.now();},true);
  host.querySelectorAll('[data-race-cam]').forEach(b=>b.onclick=()=>{tvPending=false;view.setCamera(b.dataset.raceCam);paintTvBlink();});
  function paintTvBlink(){host.querySelectorAll('[data-race-cam="tv"]').forEach(b=>b.classList.toggle('ap-blink',tvPending));}
  function tvReturnStep(){
    if(!tvPending)return;
    if(view.camera==='tv'){tvPending=false;paintTvBlink();return;}
    if(performance.now()-lastAct>=60000&&!pitDialog&&!partsDialog){tvPending=false;view.setCamera('tv');paintTvBlink();}
  }
  const wheelbase = kart ? 1.54 : 3.60;
  const pose=(c)=>{
    const f=mod(c.p,L)/L*track.N,i=Math.floor(f)%track.N,j=(i+1)%track.N,k=f-Math.floor(f),path=c.pit?track.pit.line:track.line;
    const off=c.dnf?track.half+3:c.lane;
    const headingChange = mod(path.psi[j] - path.psi[i] + Math.PI, 2 * Math.PI) - Math.PI;
    // The race model follows a line. Use its local curvature to animate the steering.
    const curvature = path.kap[i] * (1 - k) + path.kap[j] * k;
    const delta = c.v > .5 && !c.dnf && c.finish === null
      ? Math.max(-.42, Math.min(.42, Math.atan(1.5 * wheelbase * curvature))) : 0;
    return {x:path.x[i]*(1-k)+path.x[j]*k+(track.nx[i]*(1-k)+track.nx[j]*k)*off,y:path.y[i]*(1-k)+path.y[j]*k+(track.ny[i]*(1-k)+track.ny[j]*k)*off,psi:path.psi[i]+headingChange*k,delta,idx:i};
  };
  const gapText=(leader,c)=>{const gap=M.RACE.raceGap(leader,c,L);return gap.laps?esc(t(gap.laps===1?'ap_gap_lap':'ap_gap_laps',{n:gap.laps})):'+'+gap.seconds.toFixed(1);};
  const followedRetirements=new Set();
  const bounds={minX:Math.min(...track.x),maxX:Math.max(...track.x),minY:Math.min(...track.y),maxY:Math.max(...track.y)};
  // The classification: every car has its own row, which slides to its new place when the order changes.
  // The right-hand column is the gap to the leader, or (after a click on its head) the interval to the car ahead.
  const TYRE_COL={S:'#ff626b',M:'#f2ce39',H:'#f2f4f8',I:'#4fd18b',W:'#5aa9ff'},rowEls=new Map(),orderBox=q('[data-race-order]');
  let intervalMode=false;
  // Clicking one of the team's drivers, in the tower or on the buttons, makes that car the one that is watched and called into the pit.
  const watchBtns=host.querySelectorAll('[data-race-watch]'),paintWatch=()=>{watchBtns.forEach(b=>{const mine=b.dataset.raceWatch===watched;b.classList.toggle('on',!hudHidden&&mine);b.classList.toggle('back',hudHidden&&mine);});
    // a phone has only a switch, so while another car is on the screen the two drivers are shown below, as on a big screen
    if(hudHidden&&ownIds.length>1&&!kart){
      if(!duo){duo=document.createElement('div');duo.className='ap-phone-duo';q('.ap-view').appendChild(duo);
        for(const b of watchBtns){const x=document.createElement('button');x.type='button';x.dataset.duo=b.dataset.raceWatch;x.textContent=b.textContent;x.title=b.title;x.onclick=()=>b.click();duo.appendChild(x);}}
      duo.querySelectorAll('button').forEach(x=>x.classList.toggle('back',x.dataset.duo===watched));
    }else if(duo){duo.remove();duo=null;}
  };
  // The camera can follow any car only to watch it drive; the instruments, the plan and the pit calls stay with the team's watched car.
  let camId=null,tvKey=null,tvWas=false,hudHidden=false,camMarked=null,duo=null;const camChip=q('[data-race-camchip]');
  const setCamera=id=>{
    tvKey=null;camId=id&&!ownIds.includes(id)?id:null;const c=camId?race.by_id[camId]:ownCar();paintCar(c);
    camChip.hidden=!camId||view.camera==='tv';if(camId)camChip.textContent=t('ap_cam_following',{name:personName(c.e)||c.e.name||camId});camChip.title=t('ap_cam_back');drawAcc=1;
  };
  camChip.onclick=()=>setCamera(null);
  const setWatched=id=>{if(!ownIds.includes(id))return;tvKey=null;if(camId)setCamera(null);if(id===watched)return;closePitDialog();watched=id;const c=ownCar();view.setCompound(c.compound);paintCar(c);lastStops=c.stops;setLapStart=c.laps;drawAcc=1;paintWatch();};
  const backToOwn=id=>{if(view.camera==='tv'){view.setCamera('chase');tvPending=true;lastAct=performance.now();paintTvBlink();}setWatched(id);};
  watchBtns.forEach(b=>b.onclick=()=>backToOwn(b.dataset.raceWatch));paintWatch();
  // A car with a penalty still to serve has a "!" after its time; a click on it says what each penalty is for.
  const penReasons=c=>{
    const list=[];let served=0;
    for(const e of race.events||[]){
      if(e.id!==c.e.id)continue;
      if(e.type==='penalty')list.push(e);else if(e.type==='served')served+=e.secs;
    }
    while(served>0&&list.length){const x=list[0];if(x.secs<=served){served-=x.secs;list.shift();}else{list[0]={...x,secs:x.secs-served};served=0;}}
    const nameOf=id=>race.by_id[id]?.e.name||id;
    return list.map(e=>t('ap_ev_contact_pen',{a:nameOf(e.id),b:nameOf(e.other),n:e.secs}));
  };
  let penPop=null;
  const closePenPop=()=>{if(penPop){penPop.remove();penPop=null;}};
  const openPenPop=(btn,id)=>{
    const c=race.by_id[id];closePenPop();if(!c||!(c.pen_due>0))return;
    penPop=document.createElement('div');penPop.className='ap-pen-pop';penPop.dataset.car=id;
    penPop.innerHTML=penReasons(c).map(x=>`<div>${esc(x)}</div>`).join('')||`<div>+${esc(String(c.pen_due))} s</div>`;
    host.appendChild(penPop);
    const r=btn.getBoundingClientRect();
    penPop.style.left=Math.max(4,Math.min(innerWidth-penPop.offsetWidth-4,r.right+6))+'px';
    penPop.style.top=Math.max(4,Math.min(innerHeight-penPop.offsetHeight-4,r.top-4))+'px';
  };
  host.addEventListener('click',e=>{if(penPop&&!e.target.closest('.ap-pen,.ap-pen-pop'))closePenPop();});
  orderBox.addEventListener('click',e=>{
    const pen=e.target.closest('.ap-pen');
    if(pen){e.stopPropagation();const id=pen.closest('.ap-order-row')?.dataset.car;if(penPop?.dataset.car===id)closePenPop();else if(id)openPenPop(pen,id);return;}
    const id=e.target.closest('.ap-order-row')?.dataset.car;if(!id)return;if(ownIds.includes(id))backToOwn(id);else setCamera(camId===id?null:id);});
  const gapBtn=q('[data-race-gapmode]');
  // The wide classification adds each car's last lap after its time; it stays wide until it is folded again.
  const expandBtn=q('[data-race-expand]'),tower=q('.ap-race-tower');
  expandBtn.onclick=()=>{const wide=!tower.classList.contains('ap-tower-wide');tower.classList.toggle('ap-tower-wide',wide);expandBtn.textContent=wide?'◂':'▸';expandBtn.setAttribute('aria-expanded',wide);const label=t(wide?'ap_tower_fold':'ap_tower_expand');expandBtn.title=label;expandBtn.setAttribute('aria-label',label);drawAcc=1;fitHud(host.querySelector('.ap-view'),t);};
  gapBtn.onclick=()=>{intervalMode=!intervalMode;gapBtn.textContent=t(intervalMode?'ap_interval':'ap_gap')+' ⇅';drawAcc=1;};
  const setText=(el,v)=>{if(el.textContent!==v)el.textContent=v;};
  // Race control's radio: contacts, penalties and served penalties of every car, said in the same block as the
  // driver's radio in practice. A new message shows alone for a while; the title opens the whole list.
  let evSeen=0,radioMode='shut',radioTimer=0;const radioMsgs=[],RADIO_KEEP=40,RADIO_SHOW_MS=9000;
  const radioBox=q('[data-race-radio]'),radioList=q('[data-race-radio-list]'),radioHead=q('[data-race-radio-head]');
  const radioShow=mode=>{clearTimeout(radioTimer);radioMode=mode;radioBox.classList.remove('shut','peek','open');radioBox.classList.add(mode);radioHead.setAttribute('aria-expanded',mode==='open');fitHud(host.querySelector('.ap-view'),t);if(mode==='peek')radioTimer=setTimeout(()=>{if(!dead)radioShow('shut');},RADIO_SHOW_MS);};
  const paintRadio=()=>{const keep=radioList.scrollTop;radioList.innerHTML=radioMsgs.map(m=>`<div class="ap-radio-msg ${m.tone}${m.fresh?' new':''}"><em>${esc(m.at)}</em><span>${esc(m.text)}</span></div>`).join('');radioList.scrollTop=keep;radioMsgs.forEach(m=>m.fresh=false);};
  radioHead.onclick=()=>radioShow(radioMode==='open'?'shut':'open');
  const raceClock=sec=>{const x=Math.max(0,Math.floor(sec));return Math.floor(x/60)+':'+String(x%60).padStart(2,'0');};
  // The team's own voice on the radio, for each of the two cars, named: only a reminder, nothing is sent to the pit by it.
  // A few things that matter: the stop the strategist plans (near and now), rain, a hurt front wing, a penalty to serve,
  // tyres at their limit and a safety car with a stop coming. Each once, and one car is not told twice within 15 s.
  const crew={},crewName=id=>personName(payload.entries?.[id])||race.by_id[id]?.e.name||id;
  const crewSay=(id,key,text,tone,urgent)=>{
    const m=crew[id];if(m.sent[key]||!urgent&&race.t-m.last<15)return false;
    m.sent[key]=1;m.last=race.t;
    radioMsgs.unshift({text:crewName(id)+': '+text,tone,fresh:true,at:raceClock(race.t-race.cfg.lights)});
    radioMsgs.length=Math.min(radioMsgs.length,RADIO_KEEP);paintRadio();if(radioMode!=='open')radioShow('peek');return true;
  };
  let crewScOn=false;
  function crewStep(water){
    if(kart||race.t<race.cfg.lights+5)return;
    const neutral=race.t<race.sc_until&&race.flag!=='red',scStart=neutral&&!crewScOn;crewScOn=neutral;
    for(const id of ownIds){
      const c=race.by_id[id];if(!c||c.dnf||c.finish!==null)continue;
      const m=crew[id]??={sent:{},last:-99},st=c.stops,tyre=x=>t('ap_c_'+x);
      const p=planFor(c,water,id);
      const next=p?.res&&!p.res.short&&p.res.stints.length>1?p.res.stints[0].to:null,after=next!=null?p.res.stints[1].compound:null;
      if(p?.rain?.box)crewSay(id,'rain'+st+p.rain.box,t('ap_crew_rain',{c:tyre(p.rain.box)}),'warn',true);
      if(next!=null){
        const left=next-c.laps;
        if(left<=1)crewSay(id,'now'+st,t('ap_crew_box_now',{c:tyre(after)}),'warn',true);
        else if(left<=3)crewSay(id,'plan'+st+'|'+next+'|'+after,t('ap_crew_box_plan',{n:next,c:tyre(after)}),'info');
        if(scStart&&left<=8&&!c.pit)crewSay(id,'sc'+st+'|'+c.laps,t('ap_crew_sc',{c:tyre(after)}),'info',true);
      }
      const cliff=payload.tyre_cliff??.72;
      if(c.wear>=cliff-.06&&(next==null||next-c.laps>1))crewSay(id,'worn'+st,t('ap_crew_worn'),'warn');
      if(c.wing>=.2)crewSay(id,'wing'+Math.floor(c.wing*5)+'|'+(c.wing_stops?.length||0),t('ap_crew_wing'),'warn');
      if(c.pen_due>0)crewSay(id,'pen'+c.pen_due,t('ap_crew_pen',{n:c.pen_due}),'warn');
    }
  }
  // the commentator (the kart first): the voice is pre-recorded English, the subtitle is in the player's language
  const commentary = M.COMMENTARY ? M.COMMENTARY.createCommentary({race, payload, t, host: q('.ap-view'), asset: p => window.asset ? window.asset(p) : p,
    nameOf: id => personName(payload.entries?.[id]) || id, enabled: () => soundMode === 'full', scope: kart ? 'kart' : 'race', water: () => M.RACE.waterAt(race.cfg, race.t)}) : null;
  let fastest = kart ? null : race.fastestLap?.();
  let fastestUntil = 0;
  let fastestAnimation;
  function paintFastestLap() {
    const next = race.fastestLap?.();
    const banner = q('[data-fastest-banner]');
    if (next && (!fastest || next.time < fastest.time)) {
      banner.innerHTML = `<b>${esc(t('ap_fastest_lap'))}</b><span>${esc(personName(race.by_id[next.id].e))} · ${esc(time(next.time))}</span>`;
      banner.hidden = false;
      fastestUntil = race.t + 5;
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
        fastestAnimation?.cancel();
        fastestAnimation = banner.animate([{opacity:0,scale:.92},{opacity:1,scale:1}], {duration:420,easing:'ease-out'});
      }
    }
    fastest = next;
    if (race.t >= fastestUntil) banner.hidden = true;
  }
  // the car on the screen wears its own paint: the team's own livery, or the colours of the rival team (as in the field)
  function paintCar(c){if(c.e.mine||!view.setTeamColor)view.setLivery(c.e.livery);else view.setTeamColor(c.e.col);}
  // the logo of a team (an emoji) goes before the name of its drivers; the computer's teams are found by name
  const logoOf=c=>c.e.mine?(payload.my_logo||''):(payload.team_logos?.[c.e.team]||'');
  function renderOrder(order,leader){
    const own=ownCar(),rh=innerWidth<=650?24:27;
    orderBox.style.setProperty('--rh',rh+'px');orderBox.style.height=order.length*rh+'px';
    let stopChars=1;
    order.forEach((c,i)=>{
      let el=rowEls.get(c.e.id);
      if(!el){el=document.createElement('div');el.className='ap-order-row';el.innerHTML='<b></b><span><span class="ap-rival-name"></span></span><i class="ap-tyrebadge"></i><em class="ap-stopn"></em><strong></strong><button type="button" class="ap-pen" hidden>!</button><small class="ap-lastlap"></small><u class="ap-logo"></u>';rowEls.set(c.e.id,el);orderBox.appendChild(el);}
      el.style.setProperty('--i',i);
      el.classList.toggle('mine',!!c.e.mine);el.classList.toggle('watched',c===own);el.classList.toggle('cam',c.e.id===camId);el.dataset.car=c.e.id;el.dataset.trackStatus=c.dnf?'dnf':c.finish!==null?'finished':c.pit?'pit':'flying';
      const [pos,name,tyre,stops,gap,pen,lastLap]=el.children;
      {const last=race.lasts?.[c.e.id];setText(lastLap,last?time(last.time):'—');lastLap.classList.toggle('ap-lap-invalid',last?.valid===false);}
      setText(pos,String(i+1));
      {const full=personName(c.e),flag=(String(full).match(/^\s*((?:[\u{1F1E6}-\u{1F1FF}]{2}\s*)+)/u)||['',''])[1].trim();
        setText(name.firstElementChild,(flag?flag+' ':'')+(shortName(c.e)||short(String(full).replace(/[\u{1F1E6}-\u{1F1FF}]/gu,'').trim().split(/\s+/).at(-1)).toLocaleUpperCase())+(c.pit?' 🅿':c.blue_for?' 🔵':''));
        const nm=String(full).replace(/[\u{1F1E6}-\u{1F1FF}]/gu,'').trim();if(name.firstElementChild.title!==nm)name.firstElementChild.title=nm;}
      setText(el.querySelector('.ap-logo'),logoOf(c));
      const due=c.pen_due>0&&!c.dnf&&c.finish===null;
      if(pen.hidden===due){pen.hidden=!due;}
      if(due){const label=t('ap_pen_due',{n:c.pen_due});if(pen.title!==label){pen.title=label;pen.setAttribute('aria-label',label);}}
      else if(penPop?.dataset.car===c.e.id)closePenPop();
      // the fastest lap colours the position purple instead of taking room in the row
      const fl = fastest?.id === c.e.id;
      el.classList.toggle('fastest', fl);
      if (fl) { pos.title = `${t('ap_fastest_lap')} · ${time(fastest.time)}`; pos.setAttribute('aria-label', String(i+1) + ' · ' + pos.title); }
      else if (pos.title) { pos.removeAttribute('title'); pos.removeAttribute('aria-label'); }
      setText(tyre,c.compound);tyre.style.setProperty('--tc',TYRE_COL[c.compound]||TYRE_COL.M);tyre.title=t('ap_c_'+c.compound);
      // the laps the car stopped in, as "15,30"; 0 without a stop
      const stopText=c.stop_laps?.length?c.stop_laps.join(','):String(c.stops);stopChars=Math.max(stopChars,stopText.length);
      if(stops.textContent!==stopText){stops.textContent=stopText;stops.title=t('ap_pit_stops')+': '+c.stops+(c.stop_laps?.length?' ('+c.stop_laps.join(', ')+')':'');}
      const before=i>0?order[i-1]:null;
      setText(gap,c.dnf?(c.dnf==='dsq'?'DSQ':'DNF'):c.finish!==null?'🏁':c===leader||!before?'—':intervalMode?gapText(before,c):gapText(leader,c));
    });
    // the stops column is as wide as the longest list of stop laps, the same in every row so the columns stay aligned
    const stopW=stopChars<=1?'':Math.ceil(stopChars*(rh<27?5.6:6.3)+2)+'px';if(orderBox.style.getPropertyValue('--stopw')!==stopW){if(stopW)orderBox.style.setProperty('--stopw',stopW);else orderBox.style.removeProperty('--stopw');}
  }
  // ── the television camera ──
  // The director looks at the race a few times a second, how interesting each car is, and cuts to the best one: the start from
  // above, an incident, a fight for a place, a pit stop of the team; otherwise the team's cars from changing angles.
  const tvDir=new TvDirector(),tvTagEl=tvTag(q('.ap-view')),tvHot=new Map(),tvPlace=new Map(),tvPassed=new Map();
  let tvClock=0,tvNext=0,tvCalm=0,tvTour=null;
  const runningCars=()=>race.cars.filter(c=>!c.dnf&&c.finish===null);
  function tvCandidates(){
    const now=race.t,order=race.order().filter(c=>!c.dnf&&c.finish===null),own=ownCar(),out=new Map();
    // before the lights go out and for the first seconds: the grid from high above
    if(now<race.cfg.lights+4)return [{key:own.e.id,score:300,shots:['grid']}];
    const add=(c,score,shots)=>{if(!c||score<=0)return;const old=out.get(c.e.id);if(!old||score>old.score)out.set(c.e.id,{key:c.e.id,score,shots});};
    const visible=c=>!(c.finish!==null||c.dnf&&now>=(c.clear_at??race.sc_until));
    // places gained: a car that has just passed another is the story for a few seconds
    order.forEach((c,i)=>{const before=tvPlace.get(c.e.id);if(before!=null&&i<before)tvPassed.set(c.e.id,now);tvPlace.set(c.e.id,i);});
    // the car the driver controls is what the picture falls back on; the other car of the team is only a little more interesting than the rest
    for(const c of race.cars)if(c.e.mine&&visible(c)){const w=c.e.id===watched;add(c,c.pit?30:w?14:7,c.pit?['top']:w?['chase']:['chase','side','front','post']);}
    // a stop of a car at the front is worth a look
    order.forEach((c,i)=>{if(c.pit&&i<8&&!c.e.mine)add(c,26-i*1.5,['top']);});
    if(order[0]){const last=payload.laps&&order[0].laps>=payload.laps-1;add(order[0],last?35:9,['post','heli','chase']);}
    for(const [id,h] of tvHot){const c=race.by_id[id];if(!c||!visible(c)){tvHot.delete(id);continue;}const s=h.score*(1-(now-h.t)/10);if(s<=0){tvHot.delete(id);continue;}add(c,s,['post','heli','side']);}
    for(let i=1;i<order.length;i++){
      const a=order[i-1],b=order[i],gap=a.p-b.p;if(gap>=60||b.v<5||a.pit||b.pit)continue;
      // a fight is better the closer they are, the faster the one behind closes, and the nearer to the front it is
      let s=55*(1-gap/60)*(1-i/(order.length*1.7));s+=Math.max(0,Math.min(12,(b.v-a.v)*2))*(gap<30?1:0);
      if(now-(tvPassed.get(b.e.id)??-99)<8)s+=30;
      if(a.e.mine||b.e.mine)s*=1.25;
      add(b,s,['post','side','front','chase']);
    }
    if(now<race.sc_until&&order[0])add(order[0],Math.max(out.get(order[0].e.id)?.score||0,20),['post','heli']);
    // Nothing has happened for a minute: the picture leaves the team's car for a few other places (the closest fights, the leader,
    // somebody further back), a short while on each, and then comes back. Whatever happens in between takes the usual rules again.
    if([...out.values()].some(c=>c.score>=25)){tvCalm=now;tvTour=null;}
    else if(!tvTour&&now-tvCalm>=60)tvTour={left:4,n:0,since:now,key:null,picked:new Set()};
    if(tvTour&&(!tvTour.key||now-tvTour.since>=9)){
      if(tvTour.key&&--tvTour.left<=0){tvTour=null;tvCalm=now;}
      else{
        const free=order.filter(c=>!c.e.mine&&!c.pit&&!tvTour.picked.has(c.e.id)),gapOf=c=>{const i=order.indexOf(c);return Math.min(i>0?order[i-1].p-c.p:1e9,i<order.length-1?c.p-order[i+1].p:1e9);};
        let pick=null;
        if(tvTour.n%4===1)pick=free.find(c=>c===order[0]);
        else if(tvTour.n%4===3&&free.length)pick=free[Math.floor(free.length*(.55+.4*((tvTour.n*37)%10)/10))%free.length];
        pick=pick||free.slice().sort((a,b)=>gapOf(a)-gapOf(b))[0]||null;
        if(pick){tvTour.picked.add(pick.e.id);tvTour.key=pick.e.id;}else{tvTour=null;tvCalm=now;}
        if(tvTour){tvTour.since=now;tvTour.n++;}
      }
    }
    if(tvTour?.key){
      const c=race.by_id[tvTour.key];
      if(c&&visible(c)){const V=[['post','side','front'],['heli','post','side'],['side','front','chase'],['front','post','heli']][tvTour.n%4];add(c,24,V);}
      else tvTour.since=-99;
    }
    return [...out.values()];
  }
  function tvStep(dt){
    tvReturnStep();
    const on=view.camera==='tv';
    if(on!==tvWas){tvWas=on;tvDir.reset();tvKey=null;tvCalm=race.t;tvTour=null;if(!on){tvTagEl.hide();const c=camId?race.by_id[camId]:ownCar();paintCar(c);}}
    if(!on||replay)return;
    tvClock+=dt;
    if(tvClock<tvNext&&tvKey)return;
    tvNext=tvClock+.25;
    const d=tvDir.update(tvClock,tvCandidates());
    if(!d.key||!race.by_id[d.key])return;
    if(d.cut)view.setTv(d.shot);
    if(d.key!==tvKey){tvKey=d.key;paintCar(race.by_id[tvKey]);tvTagEl.set('📺 '+personName(race.by_id[tvKey].e));}
  }

  // ── replay of incidents ──
  // Every picture is remembered for a few seconds. A crash, a spin, a contact or a failure is shown again a moment after it
  // happened from the car it happened to (a car of the team if one is in it); the race goes on behind the picture.
  const memory=new ReplayBuffer(REPLAY_KEEP),banner=replayBanner(q('.ap-view'),t),incidents=[];
  let replay=null,replayEnd=-99,replayEvents=race.events.length;
  const replayDnf=new Set(race.cars.filter(c=>c.dnf).map(c=>c.e.id)),RANK={failure:1,touch:1,spin:2,crash:3};
  function noteIncident(kind,id,other,when=race.t){
    const a=race.by_id[id],b=other?race.by_id[other]:null,mine=!!(a?.e.mine||b?.e.mine),mode=replayMode();
    if(!a||mode==='off'||(mode==='mine'&&!mine)||(kind==='touch'&&!mine))return;
    // the same moment is one replay, whatever it was reported as
    const same=incidents.find(x=>Math.abs(x.t-when)<3);
    if(same){if(RANK[kind]>RANK[same.kind]||(mine&&!same.mine)){Object.assign(same,{kind,id,other,mine});}return;}
    if(replay&&Math.abs(replay.t-when)<3)return;
    // the rivals' incidents do not follow each other without a pause
    if(!mine&&(replay||race.t-replayEnd<15||incidents.some(x=>!x.mine)))return;
    incidents.push({t:when,kind,id,other,mine});
  }
  // How long each car stood in the box, from the stop to the moment it was let go (a penalty served there counts): said on the radio
  const stopAt=new Map();
  function scanStops(){
    for(const c of race.cars){
      const id=c.e.id,s=stopAt.get(id);
      if(c.stop_until>0){
        if(!s)stopAt.set(id,{t:race.t,end:c.stop_until,fix:!!c.request_wing||Object.keys(c.request_service||{}).length>0});else s.end=c.stop_until;
      }else if(s){
        stopAt.delete(id);
        if(c.dnf||!c.serviced)continue;
        const secs=Math.round((s.end-s.t)*10)/10;if(!(secs>0))continue;
        radioMsgs.unshift({text:t(s.fix?'ap_ev_pitstop_fix':'ap_ev_pitstop',{a:personName(c.e),n:secs.toFixed(1)}),tone:'info',fresh:true,at:raceClock(race.t-race.cfg.lights)});
        radioMsgs.length=Math.min(radioMsgs.length,RADIO_KEEP);paintRadio();if(radioMode!=='open')radioShow('peek');
      }
    }
  }
  function scanIncidents(){
    const evs=race.events||[];
    while(replayEvents<evs.length){const e=evs[replayEvents++];if(e.type==='contact'){const h={touch:45,spin:90,crash:110}[e.tier]||45;tvHot.set(e.id,{t:race.t,score:h});tvHot.set(e.other,{t:race.t,score:h});noteIncident(e.tier,e.id,e.other,Math.min(race.t,e.t??race.t));}}
    for(const c of race.cars)if(c.dnf&&!replayDnf.has(c.e.id)){replayDnf.add(c.e.id);if(c.dnf==='crash'||c.dnf==='failure'){tvHot.set(c.e.id,{t:race.t,score:100});noteIncident(c.dnf,c.e.id);}}
  }
  function replayText(it){
    const a=race.by_id[it.id],b=it.other?race.by_id[it.other]:null,A=personName(a?.e),B=b?personName(b.e):'';
    return it.kind==='failure'?t('ap_rp_failure',{a:A}):it.kind==='crash'&&!b?t('ap_rp_crash',{a:A}):it.kind==='crash'?t('ap_ev_contact_crash',{a:A,b:B}):it.kind==='spin'?t('ap_ev_contact_spin',{a:A,b:B}):t('ap_ev_touch',{a:A,b:B});
  }
  function startReplay(it,now){
    // only the window that really holds the moment; a stale one is dropped instead of showing something else
    const from=it.t-REPLAY_BEFORE,to=Math.min(now,it.t+REPLAY_AFTER+.5);
    if(from<memory.start-.2||to-from<2)return;
    // the camera is on the car of the team that is in it, else on the one that is at fault
    const cam=race.by_id[it.id]?.e.mine?it.id:it.other&&race.by_id[it.other]?.e.mine?it.other:it.id;
    replay={id:cam,from,to,rt:from,t:it.t};
    banner.show(replayText(it),endReplay);
    paintCar(race.by_id[cam]);view.setCamera(view.camera);if(view.camera==='tv')view.setTv('post');
  }
  function endReplay(){
    if(!replay)return;
    replay=null;replayEnd=race.t;banner.hide();
    const c=camId?race.by_id[camId]:ownCar();paintCar(c);view.setCamera(view.camera);tvDir.reset();tvKey=null;
  }
  function stepReplay(dt,now){
    if(replay){replay.rt+=dt;if(replay.rt>=replay.to||race.done)endReplay();return;}
    while(incidents.length&&race.t-incidents[0].t>REPLAY_STALE)incidents.shift();
    if(!incidents.length||paused||pending||race.done||race.t<incidents[0].t+REPLAY_AFTER)return;
    startReplay(incidents.shift(),now);
  }
  bindReplayButton(q('[data-race-replay]'),t,mode=>{if(mode==='off'){incidents.length=0;endReplay();}else if(mode==='mine')for(let i=incidents.length;i--;)if(!incidents[i].mine)incidents.splice(i,1);});
  function draw(dt){
    if(dead)return;
    if(!paused&&!pending&&!pitDialog?.dataset.pauseAtBox&&!race.done)playback.advance(dt*speed);
    if(ownCar().dnf==='retired'&&!followedRetirements.has(watched)){
      followedRetirements.add(watched);
      const teammate=ownIds.find(id=>!race.by_id[id].dnf&&race.by_id[id].finish===null);
      if(teammate)setWatched(teammate);
    }
    const rendered=race.cars.map((_,i)=>playback.sample(i));
    const poses=rendered.map(pose);
    if(camId){const cc=race.by_id[camId];if(!cc||cc.finish!==null||cc.dnf&&race.t>=(cc.clear_at??race.sc_until))setCamera(null);}
    tvStep(dt);
    const own=ownCar(),oi=ownIndex(),visual=rendered[oi],ci=view.camera==='tv'&&tvKey&&race.by_id[tvKey]?race.cars.indexOf(race.by_id[tvKey]):camId?race.cars.indexOf(race.by_id[camId]):oi,p=poses[ci],neutral=race.t<race.sc_until;
    // what is on the screen right now is remembered, and what just happened is looked for
    const shownAt=race.t-(race.done?0:.1*(1-Math.min(1,Math.max(0,playback.acc/.1)))),snap={cars:rendered.map((c,i)=>({...poses[i],v:c.v,hid:c.finish!==null||!!c.dnf&&race.t>=(c.clear_at??race.sc_until),pit:c.pit?(c.stop_until>race.t?2:1):0,cmp:c.compound})),sc:null};
    memory.push(shownAt,snap);
    if(!race.done){scanIncidents();scanStops();}
    stepReplay(dt,shownAt);
    // the engine, the meters and the sound belong to the car on the screen, the instruments only to the team's own
    const camCar=race.cars[ci],shownCar=rendered[ci];
    const foreign=ci!==oi||!!replay&&!ownIds.includes(replay.id);
    if(foreign!==hudHidden){hudHidden=foreign;q('.ap-view').classList.toggle('ap-foreign',foreign);q('.ap-hud-l').style.display=foreign?'none':'';for(const el of host.querySelectorAll('[data-race-box],.ap-modewrap'))el.style.display=foreign?'none':'';paintWatch();}
    if(view.camera!==camMarked){camMarked=view.camera;camChip.hidden=!camId||camMarked==='tv';host.querySelectorAll('[data-race-cam]').forEach(b=>b.classList.toggle('on',b.dataset.raceCam===camMarked));}
    const speedNow = shownCar.v;
    const gear = kart || speedNow < 1 ? 0 : Math.min(8, 1 + Math.floor(speedNow / 11));
    // A kart has one ratio. Its engine note must climb with speed without shift cuts.
    const rpm = kart ? Math.min(12400, 3800 + speedNow * 185)
      : speedNow < 5 ? 3800 + speedNow * 1000 : Math.min(12400, 7000 + (speedNow - (gear - 1) * 11) / 11 * 4000);
    const active = !camCar.dnf && camCar.finish === null && camCar.stop_until <= race.t;
    const throttle = active ? Math.max(0, shownCar.pedal||0) : 0;
    const brake = active ? Math.max(0, -(shownCar.pedal||0)) : 0;
    Object.assign(view.S,p,{u:rendered[ci].v,v:0,t:race.t,gear,rpm,thr:throttle,brk:brake,
      ax:0,ay:0,pit:camCar.pit?(camCar.stop_until>race.t?2:1):0,lap:own.laps});
    updateDrivingMeters(host,view.S,t);
    engine?.update({rpm,gear,throttle,speed:speedNow,
      time:race.t,camera:view.camera,playing:!paused&&!pending&&!replay&&!camCar.dnf&&camCar.finish===null&&soundEnabled});
    paintSound();
    view.setCompound(race.cars[ci].compound);
    // a car that has taken the flag leaves the track, the one on the screen too
    view.setSelfHidden?.(camCar.finish!==null||!!camCar.dnf&&race.t>=(camCar.clear_at??race.sc_until));
    view.setField(rendered.flatMap((c,i)=>i===ci?[]:[{...poses[i],col:c.e.col,livery:c.e.livery,compound:c.compound,hidden:c.finish!==null||c.dnf&&race.t>=(c.clear_at??race.sc_until)}]));
    if(neutral&&race.flag!=='red'){const lead=race.order().find(c=>!c.dnf&&c.finish===null&&!c.pit);snap.sc=lead?pose({...rendered[race.cars.indexOf(lead)],p:rendered[race.cars.indexOf(lead)].p+35,lane:0,dnf:null,pit:false}):null;}
    view.setSafetyCar(snap.sc);
    if(replay){
      // the picture is the remembered one; the instruments and the race behind it are the live ones
      const w=memory.around(replay.rt);
      if(w){
        const cs=w.a.cars.map((a,i)=>lerpPose(a,w.b.cars[i],w.k)),ri=race.cars.indexOf(race.by_id[replay.id]),r=cs[ri],sp=r.v||0;
        const g=kart||sp<1?0:Math.min(8,1+Math.floor(sp/11));
        Object.assign(view.S,{x:r.x,y:r.y,psi:r.psi,delta:r.delta,idx:r.idx,u:sp,v:0,t:race.t,gear:g,rpm:kart?Math.min(12400,3800+sp*185):sp<5?3800+sp*1000:Math.min(12400,7000+(sp-(g-1)*11)/11*4000),thr:0,brk:0,ax:0,ay:0,pit:r.pit});
        view.setCompound(r.cmp);
        view.setField(cs.flatMap((c,i)=>i===ri?[]:[{...c,col:race.cars[i].e.col,livery:race.cars[i].e.livery,compound:c.cmp,hidden:c.hid}]));
        view.setSafetyCar(w.a.sc);
      }
    }
    const n=race.t<race.cfg.lights?Math.min(5,Math.max(0,Math.floor((race.t-1)/.8)+1)):0;view.lights(n);q('[data-race-lights]').hidden=!n;q('[data-race-lights]').innerHTML=[0,1,2,3,4].map(i=>`<i class="${i<n?'on':''}"></i>`).join('');
    drawAcc+=dt;if(drawAcc>.15){drawAcc=0;const order=race.order(),leader=order.find(c=>!c.dnf),position=order.indexOf(own)+1;
      q('[data-race-lap]').textContent=t('ap_lapn',{n:Math.min(payload.laps,own.laps+1),m:payload.laps});
      {const flag=q('[data-race-flags]'),kind=race.flag==='red'?'red':neutral?'yellow':own.blue_for?'blue':'green',name=race.flag==='red'?t('ap_red_flag'):neutral?t('ap_safety_car'):own.blue_for?t('ap_blue_flag'):t('ap_green_flag');
        if(flag.dataset.kind!==kind){flag.dataset.kind=kind;flag.className='ap-flag '+kind;flag.title=name;}
        setText(q('[data-race-sc]'),neutral?(race.flag==='restart'?'':Math.max(0,Math.ceil(race.sc_until-race.t))+' s'):'');}
      if (!kart) paintFastestLap();
      commentary?.step(order);
      renderOrder(order,leader);
      fitHud(host.querySelector('.ap-view'),t);
      {const evs=race.events||[],nameOf=id=>race.by_id[id]?.e.name||id;let added=false;
        while(evSeen<evs.length){const e=evs[evSeen++];
          const text=e.type==='penalty'?t('ap_ev_contact_pen',{a:nameOf(e.id),b:nameOf(e.other),n:e.secs}):e.type==='served'?t('ap_ev_served',{a:nameOf(e.id),n:e.secs}):e.tier==='touch'?t('ap_ev_touch',{a:nameOf(e.id),b:nameOf(e.other)}):e.tier==='spin'?t('ap_ev_contact_spin',{a:nameOf(e.id),b:nameOf(e.other)}):t('ap_ev_contact_crash',{a:nameOf(e.id),b:nameOf(e.other)});
          const tone=e.type==='served'?'info':e.type==='penalty'||e.tier==='touch'?'warn':'bad';
          radioMsgs.unshift({text,tone,fresh:true,at:raceClock((e.t??race.t)-race.cfg.lights)});added=true;}
        if(added){radioMsgs.length=Math.min(radioMsgs.length,RADIO_KEEP);paintRadio();if(radioMode!=='open')radioShow('peek');}}
      focusClassification(q('[data-race-order]'),own.laps);
      q('[data-race-speed]').textContent=Math.round(own.v*3.6);q('[data-race-gear]').textContent=view.S.gear||'N';
      if(own.stops!==lastStops){lastStops=own.stops;setLapStart=own.laps+Math.max(0,(mod(own.p,L))/L);}
      const onSet=Math.max(0,own.laps+Math.max(0,mod(own.p,L)/L)-setLapStart),rate=onSet>.4?own.wear/onSet:null,err=payload.tyre_err,laps=rate&&rate>0?Math.max(0,(.72-own.wear)/rate):null,left=err==null||laps==null?null:err<.02?Math.floor(laps):Math.max(0,Math.floor(laps*(1-err)))+'–'+Math.max(1,Math.ceil(laps*(1+err)));
      const water=M.RACE.waterAt(race.cfg,race.t),rain=water>.05;
      if(!race.done)crewStep(water);
      // the strategist's plan for this car from before the start, the current stint marked; without one, the estimate from this set
      const footer=strategistHtml(own,water)??(left==null?'':`<div class="ap-wheel-footer"><span>${esc(t('ap_rt_left',{n:left}))}</span></div>`);
      let ers = '';
      if (race.ers) {
        const charge = Math.round(100 * own.ers_charge / own.ers_capacity);
        const state = !active || neutral || own.pit ? 'standby'
          : own.ers_overtake ? 'overtake' : own.ers_push ? 'deploy' : 'charge';
        const outputState = state === 'standby' ? 'idle'
          : own.ers_state === 'power' && own.ers_overtake ? 'overtake' : own.ers_state;
        ers = race.ersLines
          ? `<div data-race-ers title="${esc(t('ap_hud_ers'))}">${ersHudHtml(charge, outputState, state === 'standby' ? 0 : own.ers_kw, [own.ers_spent, own.ers_harvested], t)}</div>`
          : `<div class="ap-wheel-meta" data-race-ers title="${esc(t('ap_hud_ers'))}"><span>🔋 ${charge}%</span><span>${esc(t('ap_ers_' + state))}</span></div>`;
      }
      const html=`<div class="ap-wheel-meta">${kart?'':`<span>⛽ ${own.fuel.toFixed(1)} kg</span>`}<span>${rain?'🌧️ '+water.toFixed(1)+' mm':'☀️'}</span></div>
        ${ers}
        ${tyreHudHtml({compound:own.compound,wear:FACT.map(f=>own.wear*f),remaining:true},t)}
        ${footer}`;
      const box=q('[data-race-tyres]');if(box._html!==html){box.innerHTML=html;box._html=html;}
      paintParts();
      if(race.t-weatherAt>3){weatherAt=race.t;{const hf=(payload.hour||12)+race.t/3600,w=q('[data-race-wx]'),h=weatherShort(M,payload.forecast,hf,t,10,payload.wx_half);if(w._h!==h){w.innerHTML=h;w._h=h;}}view.setConditions(M.SIM.condAt(payload.forecast,(payload.hour||12)+race.t/3600),(payload.hour||12)+race.t/3600);}
      q('[data-race-box]').disabled=race.commands.some(x=>x.t>race.t)||pending||!!own.retire_requested||(own.pit&&own.serviced)||!!own.dnf||own.finish!==null||race.done;
      q('[data-race-box]').textContent=own.pit?t('ap_pit_lane'):own.request?t('ap_box_armed'):t('ap_box');
      if(modeBtn){
        const now=own.mode||null,seen=modeSeen[watched];
        // the race ended the mode (not the driver, who has just asked for it): let the button show it
        if(seen&&!now&&!(userMode[watched]!=null&&race.t-userMode[watched]<1.5)){modeFlash[watched]=race.t+5;modeFrom[watched]=seen;}
        modeSeen[watched]=now;
        const flashing=(modeFlash[watched]||0)>race.t;
        const text='⚙ '+modeName(now)+(flashing?' ← '+modeName(modeFrom[watched]):'');
        if(modeBtn.textContent!==text)modeBtn.textContent=text;
        modeBtn.classList.toggle('pending',flashing);
        modeBtn.disabled=race.done||!!own.dnf||own.finish!==null;
        modeMenu.querySelectorAll('[data-race-setmode]').forEach(o=>o.classList.toggle('on',o.dataset.raceSetmode===(now||'auto')));
      }
      const canvas=q('[data-race-map]'),g=canvas.getContext('2d'),scale=Math.min(150/(bounds.maxX-bounds.minX),100/(bounds.maxY-bounds.minY)),xy=p=>[10+(p.x-bounds.minX)*scale,110-(p.y-bounds.minY)*scale];
      g.clearRect(0,0,170,120);g.strokeStyle='#c2cad7';g.lineWidth=2;g.beginPath();for(let i=0;i<track.N;i+=4){const [x,y]=xy({x:track.x[i],y:track.y[i]});i?g.lineTo(x,y):g.moveTo(x,y);}g.closePath();g.stroke();for(const c of race.cars){if(c===own)continue;const [x,y]=xy(pose(c));g.fillStyle=c.dnf?'#888':c.e.mine?'#ffd166':c.pit?'rgba(111,168,255,.55)':'#6fa8ff';g.beginPath();g.arc(x,y,3.6,0,7);g.fill();g.strokeStyle='rgba(8,12,20,.9)';g.lineWidth=1.2;g.stroke();}{const [x,y]=xy(pose(own));g.fillStyle='rgba(255,76,84,.28)';g.beginPath();g.arc(x,y,9+2*Math.sin(performance.now()/260),0,7);g.fill();g.fillStyle='#ff3b3b';g.beginPath();g.arc(x,y,5.2,0,7);g.fill();g.strokeStyle='#fff';g.lineWidth=2;g.stroke();}
      if (race.ersLines) {
        canvas.title = t('ap_ers_map');
        for (const [fraction, color] of [[race.ersLines.detection, '#ffd166'], [race.ersLines.activation, '#70e9c5']]) {
          const i = Math.floor(fraction * track.N);
          const [x, y] = xy({x: track.x[i], y: track.y[i]});
          g.strokeStyle = color; g.lineWidth = 2;
          g.beginPath();
          g.moveTo(x - 4 * track.nx[i], y + 4 * track.ny[i]);
          g.lineTo(x + 4 * track.nx[i], y - 4 * track.ny[i]);
          g.stroke();
        }
      }
    }
    checkpoint();
    if(race.done&&!reported){closePitDialog();checkpoint(true);reported=true;onFinish({race_commands:race.commands,laps:race.player_laps,duration:race.t-6,dnf:own.dnf,race_result:race.result()});}
  }
  view.onTick=draw;draw(.01);
  return {race,pause(){paused=true;engine?.update({playing:false});},resume(){paused=false;engine?.resume();},destroy(){commentary?.destroy();checkpoint(true);dead=true;closeParts();closePitDialog();window.removeEventListener('pagehide',flushProgress);document.removeEventListener('visibilitychange',flushProgress);engine?.destroy();view.destroy();},showResult(m){
    if(shown)return;try{localStorage.removeItem(checkpointKey);}catch(_){}shown=m;paused=true;engine?.update({playing:false});
    const ov=document.createElement('div');ov.className='ap-sum';
    if(kart){
      ov.innerHTML=`<div class="ap-sum-in ap-kart-results"><h2>${esc(t('ap_race_result'))}</h2>
        ${recordTrackName ? `<p class="ap-hint">${esc(recordTrackName)}</p>` : ''}
        ${classificationHtml(m.classification,t,time,personName,false)}
        ${ticketsHtml(m.tickets,t,money)}
        ${kartResults(m,t,time,personName)}
        <button class="ap-btn" data-race-return>${esc(t('ap_academy'))}</button></div>`;
      q('.ap-view').appendChild(ov);ov.querySelector('[data-race-return]').onclick=()=>onGarage();return;
    }
    ov.innerHTML=`<div class="ap-sum-in"><h2>${esc(t('ap_race_result'))} · ${esc(t('ap_round',{n:m.weekend.round}))}</h2><div class="ap-sum-top"><div class="ap-big"><small>${esc(t('ap_prize'))}</small><b>+${money(m.reward)}</b></div><div class="ap-big"><small>${esc(t('ap_points'))}</small><b>${m.weekend.points}</b></div><div class="ap-big"><small>${esc(t('ap_spent_h'))}</small><b>−${money(m.weekend.finance?.total_expenses ?? m.cost)}</b></div></div>${m.cars?`<div class="ap-sum-cars">${Object.entries(m.cars).map(([k,c])=>`<div><b>${esc(personName(payload.entries?.[k])||k)}</b><span>P${c.position}</span><small>+${money(c.reward)}</small></div>`).join('')}</div>`:''}${m.cars?raceLearning(m.cars,k=>personName(payload.entries?.[k])||k,t):''}${weekendFinance(m.weekend.finance,t,money)}${prizeBreakdown(m.weekend,t,money)}${ticketsHtml(m.tickets,t,money)}${classificationHtml(m.weekend.classification,t,time,personName)}<p class="ap-hint">${esc(t('ap_recovery_rule'))}</p><button class="ap-btn" data-race-return>${esc(t('ap_to_season'))}</button></div>`;
    q('.ap-view').appendChild(ov);ov.querySelector('[data-race-return]').onclick=()=>onGarage();
  }};
}
