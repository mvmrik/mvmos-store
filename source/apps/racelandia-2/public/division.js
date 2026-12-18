// race.js is imported through the app's asset loader by mp.js and passed below.
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const mod=(a,b)=>((a%b)+b)%b;
// The team's two cars are 'player' and 'player2' in every classification.
export const isMine=id=>id==='player'||id==='player2';

export function ersHudHtml(charge, state, power, lastLap, t) {
  const mode = state || 'idle';
  const kw = Math.round(power || 0);
  const output = kw ? `${kw > 0 ? '+' : '−'}${Math.abs(kw)} kW` : '';
  const totals = lastLap ? `<small title="${esc(t('ap_ers_lap'))}">−${(lastLap[0] || 0).toFixed(1)} / +${(lastLap[1] || 0).toFixed(1)} MJ</small>` : '';
  const label = esc(t('ap_ers_' + mode));
  return `<span class="ap-ers-reading" data-ers-state="${mode}"><i class="ap-ers-batt">🔋</i><b>${charge}%</b><span title="${label}" aria-label="${label}"><em>${output}</em></span>${totals}</span>`;
}
// Shared driving instruments for practice, qualifying and the race.
export function bindSoundButton(button,options){
  let restore=false;
  const remember=()=>{restore=button.dataset.blocked==='true'||!!options.engine()?.blocked;};
  button.addEventListener('pointerdown',remember);button.addEventListener('keydown',remember);
  const paint=()=>{const on=options.enabled(),blocked=on&&!!options.engine()?.blocked;button.dataset.blocked=String(blocked);button.textContent=on?(blocked?'🔈':'🔊'):'🔇';button.title=options.t(blocked?'ap_sound_resume':on?'ap_sound_mute':'ap_sound_enable');button.setAttribute('aria-label',button.title);};
  button.onclick=()=>{if(options.enabled()&&(restore||options.engine()?.blocked)){options.engine()?.resume();}else options.set(!options.enabled());restore=false;paint();};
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
  const driving=order.slice(1);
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
  if(rows){const head=(tower.querySelector('.ap-tower-head')?.offsetHeight||0)+(tower.querySelector('.ap-race-status')?.offsetHeight||0),own=tower.querySelector('#h-own-position')?.offsetHeight||0;rows.style.maxHeight=Math.max(78,room-head-own)+'px';rows.style.overflowY='auto';if(rows._classificationFocus)focusClassification(rows);}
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
  const FX=M.FX,state=`${wxSky(at(0))} ${esc(t(now?'ap_wx_raining':'ap_wx_not_raining'))}`;
  if(half==null)return `<span>${state}</span><small>${esc(t('ap_wx_none'))}</small>`;
  const chance=FX.wxText(wxPct(at(0)),'r'+Math.floor(hf*6),half);
  if(!FX.wxShortOn(half))return `<span>${state} · ${chance}</span><small>${esc(t('ap_wx_hourly_only'))}</small>`;
  if(half<=6){const msg=now?(change==null?'ap_wx_short_wet':'ap_wx_short_stops'):(change==null?'ap_wx_short_dry':'ap_wx_short_starts');
    return `<span>${state} · ${chance}</span><small>${esc(t(msg,{n:change??span}))}</small>`;}
  const top=Math.max(...[0,span/2,span].map(m=>wxPct(at(m))));
  return `<span>${state} · ${chance}</span><small>${esc(t('ap_wx_short_chance',{n:FX.wxText(top,'a'+Math.floor(hf*6),half),m:span}))}</small>`;
}
export function weatherLapsHtml(M,forecast,hf,lapSec,lap,laps,t,half=0){
  const rows=[];const last=Math.min(laps,lap+11);
  for(let n=lap;n<=last;n++){
    const m=(n-lap+.5)*lapSec/60,c=M.SIM.condAt(forecast,hf+m/60);
    rows.push(`<tr><td>${n}</td><td>${esc(t('ap_wx_in',{n:Math.max(0,Math.round(m))}))}</td><td>${wxSky(c)}</td><td><b>${esc(M.FX.wxText(wxPct(c),'l'+n+':'+Math.floor(hf*2),half))}</b></td><td>${half<=6&&c.rain>WX_RAIN?esc(t('ap_wx_intensity',{n:(c.rain*2.5).toFixed(1)})):'—'}</td><td>${Math.round(c.track)}°</td></tr>`);
  }
  return `<div class="ap-sum-in ap-wxlaps" role="dialog" aria-modal="true"><h2>${esc(t('ap_wx_by_lap'))}</h2><div class="ap-scroll"><table class="ap-table"><tr><th>${esc(t('ap_wx_col_lap'))}</th><th></th><th></th><th>${esc(t('ap_wx_col_rain'))}</th><th>mm/h</th><th>${esc(t('ap_asphalt'))}</th></tr>${rows.join('')}</table></div><p class="ap-hint">${esc(t('ap_wx_by_lap_hint'))}</p><button class="ap-btn" data-wx-close>${esc(t('ap_close'))}</button></div>`;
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

export function playRace({host,M,track,payload,t,money,time,sendPit,sendMode,sendRetire,confirmRetire,onFinish,onGarage,RaceModel,sound,saveProgress,recordDates,recordTrackName,personName=p=>p?.name||''}){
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
    <div class="ap-race-pit">${ownIds.length>1?`<div class="ap-watch">${ownIds.map(id=>`<button data-race-watch="${id}" title="${esc(t('ap_watch_car'))}">${esc(personName(payload.entries?.[id])||id)}</button>`).join('')}</div>`:''}<button class="ap-boxbtn" data-race-box>${esc(t('ap_box'))}</button>${race.ersLines&&!kart&&sendMode?`<div class="ap-modewrap"><button class="ap-boxbtn ap-modebtn" data-race-mode aria-haspopup="true" aria-expanded="false"></button><div class="ap-modemenu" data-race-modemenu hidden>${['auto','push','save'].map(k=>`<button type="button" data-race-setmode="${k}">${esc(t('ap_mode_'+k))}</button>`).join('')}</div></div>`:''}</div>
    <div class="ap-speeds"><button data-race-sound>${sound?.enabled===false?'🔇':'🔊'}</button></div></div></div>`;
  const FACT=[.92,1.10,.96,1.02];                       // a left-handed circuit works the right-hand tyres harder
  const asked=new Set();
  // Every set of the weekend can go on, also one taken off earlier in the race; only the set on the car cannot.
  // the calls still standing: one the next command of the same car takes back (a cancel) never happened
  const standing=()=>race.commands.filter((c,i)=>!c.cancel&&!c.retire&&!race.commands.slice(i+1).find(x=>(x.car||'player')===(c.car||'player'))?.cancel);
  const onCar=()=>standing().filter(c=>(c.car||'player')===watched&&c.set).at(-1)?.set??entryOf().tyre_set.id;
  const wearOf=x=>ownCar()?.sets?.[x.id]??x.wear.reduce((a,b)=>a+b,0)/4;
  const free=()=>{const current=onCar();return (entryOf().tyres||[]).filter(x=>x.id!==current&&Math.max(...x.wear)<.98&&wearOf(x)<.98);};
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
  function strategistHtml(own,water){
    const err=payload.tyre_err;
    if(err==null||kart||own.dnf||own.finish!==null||!payload.laps)return null;
    const frac=own.p<0?0:mod(own.p,L)/L,prog=own.laps+frac,id=watched;
    let st=stintOf[id];
    if(!st||st.stops!==own.stops)st=stintOf[id]={stops:own.stops,lap:prog,wear:own.wear,fresh:!!st||prog<.5};
    const onSet=prog-st.lap,measured=st.fresh&&onSet>=1?Math.max(0,own.wear-st.wear)/onSet:null;
    // which tyres the track wants a lap from now: the strategist sees the water coming on the track
    const lapSec=prog>.7?Math.max(30,(race.t-race.cfg.lights)/prog):90,ahead=Math.max(water,M.RACE.waterAt(race.cfg,race.t+lapSec));
    const sets=free(),have=new Set([own.compound,...sets.map(x=>x.compound)]);
    const wants=['S','M','H','I','W'].filter(c=>have.has(c)).sort((a,b)=>M.RACE.compoundGrip(b,ahead)-M.RACE.compoundGrip(a,ahead))[0]||own.compound;
    const wet=c=>c==='I'||c==='W',key=[id,own.laps,own.stops,own.compound,wet(wants)?wants:'dry'].join('|');
    let p=planOf[id];
    if(!p||p.key!==key){
      let res=null,rain=null;
      if(wet(wants))rain=wet(own.compound)?{stay:own.compound}:{box:wants};
      else res=M.FX.liveStrategy({notes:payload.tyre_notes?.[id]||{},err,cliff:payload.tyre_cliff??.72,cur:{compound:own.compound,wear:own.wear,measured,onSet,frac},
        lapsDone:own.laps,raceLaps:payload.laps,sets:sets.map(x=>({compound:x.compound,wear:wearOf(x)})),used:own.used||[own.compound],prev:p?.sig||null,mustStop:wet(own.compound)});
      const sig=res?.sig||null,next=res?.stints[0]?.to;
      // a plan that changed course is marked new for one lap: other tyres, or a stop moved by two laps or more
      const changed=!!(p&&p.sig&&sig&&(p.sig!==sig||Math.abs((p.next??0)-(next??0))>=2)&&p.lap!==own.laps);
      p=planOf[id]={key,res,rain,sig:sig||p?.sig||null,next,lap:own.laps,newUntil:changed?own.laps+1:(p?.newUntil??-1)};
    }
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

  let soundEnabled=sound?.enabled!==false,engine=null;
  const ensureSound=()=>{if(soundEnabled&&!engine){try{engine=sound?.factory({enabled:true,context:sound.context?.()});}catch(_){}}};ensureSound();
  const paintSound=bindSoundButton(q('[data-race-sound]'),{engine:()=>engine,enabled:()=>soundEnabled,t,set:value=>{soundEnabled=value;ensureSound();engine?.setEnabled(value);sound?.changed(value);}});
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
  host.querySelectorAll('[data-race-cam]').forEach(b=>b.onclick=()=>view.setCamera(b.dataset.raceCam));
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
  const watchBtns=host.querySelectorAll('[data-race-watch]'),paintWatch=()=>watchBtns.forEach(b=>b.classList.toggle('on',b.dataset.raceWatch===watched));
  // The camera can follow any car only to watch it drive; the instruments, the plan and the pit calls stay with the team's watched car.
  let camId=null;const camChip=q('[data-race-camchip]');
  const setCamera=id=>{
    camId=id&&!ownIds.includes(id)?id:null;const c=camId?race.by_id[camId]:ownCar();view.setLivery(c.e.livery);
    camChip.hidden=!camId;if(camId)camChip.textContent=t('ap_cam_following',{name:personName(c.e)||c.e.name||camId});camChip.title=t('ap_cam_back');drawAcc=1;
  };
  camChip.onclick=()=>setCamera(null);
  const setWatched=id=>{if(!ownIds.includes(id))return;if(camId)setCamera(null);if(id===watched)return;closePitDialog();watched=id;const c=ownCar();view.setCompound(c.compound);view.setLivery(c.e.livery);lastStops=c.stops;setLapStart=c.laps;drawAcc=1;paintWatch();};
  watchBtns.forEach(b=>b.onclick=()=>setWatched(b.dataset.raceWatch));paintWatch();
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
    const id=e.target.closest('.ap-order-row')?.dataset.car;if(!id)return;if(ownIds.includes(id))setWatched(id);else setCamera(camId===id?null:id);});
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
  function renderOrder(order,leader){
    const own=ownCar(),rh=innerWidth<=650?24:27;
    orderBox.style.setProperty('--rh',rh+'px');orderBox.style.height=order.length*rh+'px';
    let stopChars=1;
    order.forEach((c,i)=>{
      let el=rowEls.get(c.e.id);
      if(!el){el=document.createElement('div');el.className='ap-order-row';el.innerHTML='<b></b><span><span class="ap-rival-name"></span></span><i class="ap-tyrebadge"></i><em class="ap-stopn"></em><strong></strong><button type="button" class="ap-pen" hidden>!</button><small class="ap-lastlap"></small>';rowEls.set(c.e.id,el);orderBox.appendChild(el);}
      el.style.setProperty('--i',i);
      el.classList.toggle('mine',!!c.e.mine);el.classList.toggle('watched',c===own);el.classList.toggle('cam',c.e.id===camId);el.dataset.car=c.e.id;el.dataset.trackStatus=c.dnf?'dnf':c.finish!==null?'finished':c.pit?'pit':'flying';
      const [pos,name,tyre,stops,gap,pen,lastLap]=el.children;
      {const last=race.lasts?.[c.e.id];setText(lastLap,last?time(last.time):'—');lastLap.classList.toggle('ap-lap-invalid',last?.valid===false);}
      setText(pos,String(i+1));
      setText(name.firstElementChild,personName(c.e)+(c.pit?' 🅿':c.blue_for?' 🔵':''));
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
  function draw(dt){
    if(dead)return;
    if(!paused&&!pending&&!pitDialog?.dataset.pauseAtBox&&!race.done)playback.advance(dt*speed);
    if(ownCar().dnf==='retired'&&!followedRetirements.has(watched)){
      followedRetirements.add(watched);
      const teammate=ownIds.find(id=>!race.by_id[id].dnf&&race.by_id[id].finish===null);
      if(teammate)setWatched(teammate);
    }
    const rendered=race.cars.map((_,i)=>playback.sample(i));
    if(camId){const cc=race.by_id[camId];if(!cc||cc.finish!==null||cc.dnf&&race.t>=(cc.clear_at??race.sc_until))setCamera(null);}
    const own=ownCar(),oi=ownIndex(),visual=rendered[oi],ci=camId?race.cars.indexOf(race.by_id[camId]):oi,p=pose(rendered[ci]),neutral=race.t<race.sc_until;
    const speedNow = visual.v;
    const gear = kart || speedNow < 1 ? 0 : Math.min(8, 1 + Math.floor(speedNow / 11));
    // A kart has one ratio. Its engine note must climb with speed without shift cuts.
    const rpm = kart ? Math.min(12400, 3800 + speedNow * 185)
      : speedNow < 5 ? 3800 + speedNow * 1000 : Math.min(12400, 7000 + (speedNow - (gear - 1) * 11) / 11 * 4000);
    const active = !own.dnf && own.finish === null && own.stop_until <= race.t;
    const throttle = active ? Math.max(0, visual.pedal) : 0;
    const brake = active ? Math.max(0, -visual.pedal) : 0;
    const camCar=race.cars[ci];
    Object.assign(view.S,p,{u:rendered[ci].v,v:0,t:race.t,gear,rpm,thr:throttle,brk:brake,
      ax:0,ay:0,pit:camCar.pit?(camCar.stop_until>race.t?2:1):0,lap:own.laps});
    updateDrivingMeters(host,view.S,t);
    engine?.update({rpm,gear,throttle,speed:speedNow,
      time:race.t,camera:view.camera,playing:!paused&&!pending&&!own.dnf&&own.finish===null&&soundEnabled});
    paintSound();
    view.setCompound(race.cars[ci].compound);
    view.setField(rendered.filter((_,i)=>i!==ci).map(c=>({...pose(c),col:c.e.col,livery:c.e.livery,compound:c.compound,hidden:c.finish!==null||c.dnf&&race.t>=(c.clear_at??race.sc_until)})));
    if(neutral&&race.flag!=='red'){const lead=race.order().find(c=>!c.dnf&&c.finish===null&&!c.pit);view.setSafetyCar(lead?pose({...rendered[race.cars.indexOf(lead)],p:rendered[race.cars.indexOf(lead)].p+35,lane:0,dnf:null,pit:false}):null);}else view.setSafetyCar(null);
    const n=race.t<race.cfg.lights?Math.min(5,Math.max(0,Math.floor((race.t-1)/.8)+1)):0;view.lights(n);q('[data-race-lights]').hidden=!n;q('[data-race-lights]').innerHTML=[0,1,2,3,4].map(i=>`<i class="${i<n?'on':''}"></i>`).join('');
    drawAcc+=dt;if(drawAcc>.15){drawAcc=0;const order=race.order(),leader=order.find(c=>!c.dnf),position=order.indexOf(own)+1;
      q('[data-race-lap]').textContent=t('ap_lapn',{n:Math.min(payload.laps,own.laps+1),m:payload.laps});
      {const flag=q('[data-race-flags]'),kind=race.flag==='red'?'red':neutral?'yellow':own.blue_for?'blue':'green',name=race.flag==='red'?t('ap_red_flag'):neutral?t('ap_safety_car'):own.blue_for?t('ap_blue_flag'):t('ap_green_flag');
        if(flag.dataset.kind!==kind){flag.dataset.kind=kind;flag.className='ap-flag '+kind;flag.title=name;}
        setText(q('[data-race-sc]'),neutral?(race.flag==='restart'?'':Math.max(0,Math.ceil(race.sc_until-race.t))+' s'):'');}
      if (!kart) paintFastestLap();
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
  return {race,pause(){paused=true;engine?.update({playing:false});},resume(){paused=false;engine?.resume();},destroy(){checkpoint(true);dead=true;closePitDialog();window.removeEventListener('pagehide',flushProgress);document.removeEventListener('visibilitychange',flushProgress);engine?.destroy();view.destroy();},showResult(m){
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
