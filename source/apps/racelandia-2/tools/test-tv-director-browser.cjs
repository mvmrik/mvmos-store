// PLAYWRIGHT_MODULE=/path/to/playwright-core node apps/racelandia-2/tools/test-tv-director-browser.cjs
// The television camera in the race: the grid from above at the start, cuts that are not hurried, an incident taken at once,
// the team's cars from changing angles when nothing happens, and the car shown again as it was when another camera is chosen.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../public'),read=n=>fs.readFileSync(path.join(root,n),'utf8');
const url=n=>'data:text/javascript;base64,'+Buffer.from(read(n)).toString('base64');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width:1360,height:844}});
  await page.route('http://replay.test/',r=>r.fulfill({contentType:'text/html',body:'<div id="host" style="height:844px"></div>'}));await page.goto('http://replay.test/');await page.addStyleTag({content:read('style.css')});
  const out=await page.evaluate(async cfg=>{
   const [D,R,S,FX]=await Promise.all(cfg.modules.map(u=>import(u)));const host=document.querySelector('#host');
   const t=(k,v)=>k==='ap_lapn'?`Lap ${v.n}/${v.m}`:k;
   const track=S.buildTrack(S.TRACKS.test),entry=i=>({id:i<2?['player','player2'][i]:'ai-'+i,name:'D'+i,col:0,grid:i,target:1,care:.5,reaction:.2,compound:i?'H':'S',fuel:60,mine:i<2,pit_lap:99,livery:{body:'#'+i}});
   const profile={length:track.N*track.ds,speeds:Array(100).fill(45),sectors:[.34,.68],half:6,pit:{}};
   const tyres=k=>[['S',4],['M',3],['H',2]].flatMap(([c,n])=>Array.from({length:n},(_,i)=>({id:k+c+i,compound:c,wear:[0,0,0,0]})));
   const cfgRace={entries:Array.from({length:20},(_,i)=>entry(i)),incidents:[],profile,laps:50,lights:6,ers:true,ers_version:2,ers_lines:{detection:.70,activation:.72},weather:{w0:0,w1:0,span:840}};
   const payload={my_logo:'🦅',team_logos:{},session:'fixture',laps:50,hour:12,forecast:S.dryDay(),wx_half:null,tyre_err:FX.tyreErr(50),tyre_cliff:.72,tyre_notes:{player:{S:{wear:.73,laps:10},M:{wear:.387,laps:9},H:{wear:.756,laps:14}}},race_config:cfgRace,
     entries:{player:{name:'A',tyre_set:{id:'pS0',compound:'S'},tyres:tyres('p')},player2:{name:'B',tyre_set:{id:'qH0',compound:'H'},tyres:tyres('q')}}};
   const log=[];let clock=0,view,cam='chase';
   const M={SIM:S,RACE:R,FX,VIEW:{createView(){return view={S:{},get camera(){return cam;},setCamera(c){cam=c;},setTv(s){log.push({at:clock,shot:s});},setConditions(){},setField(){},setSafetyCar(){},setCompound(){},setLivery(l){log.push({at:clock,livery:l.body});},lights(){},destroy(){}}}}};
   localStorage.setItem('racelandia-2:replay','off');
   const st=D.playRace({host,M,track,payload,t,money:String,time:String,RaceModel:R.Race,sound:{enabled:false},onFinish(){},onGarage(){}});
   const race=st.race,res={};
   const run=sec=>{for(let i=0;i<Math.round(sec*60);i++){clock+=1/60;view.onTick(1/60);}};
   const shots=from=>log.filter(x=>x.shot&&x.at>=from);
   // not on the television: nothing is cut and no tag is shown
   run(2);res.noTvShots=shots(0).length;res.noTag=!host.querySelector('.ap-tvtag');
   cam='tv';run(.5);
   res.startShots=shots(0).map(x=>x.shot);res.tag=host.querySelector('.ap-tvtag')?.textContent||'';
   // a quiet stretch: the cuts are at least five seconds apart
   res.seq=[];for(let k=0;k<8;k++){run(5);res.seq.push(host.querySelector('.ap-tvtag')?.textContent);}run(0);const quiet=shots(0).map(x=>x.at);res.gaps=quiet.slice(1).map((x,i)=>+(x-quiet[i]).toFixed(1));res.angles=[...new Set(shots(0).map(x=>x.shot))];
   // an incident far from the team's cars is taken at once
   const shownNow=host.querySelector('.ap-tvtag')?.textContent||'',victim=race.cars.find(c=>!c.e.mine&&c.finish===null&&!c.dnf&&!shownNow.endsWith(c.e.name));const from=clock;victim.dnf='crash';victim.v=0;victim.clear_at=race.t+30;
   run(3);res.incidentCut=shots(from).length>0;res.incidentLivery=log.filter(x=>x.livery&&x.at>=from).map(x=>x.livery);res.victim=victim.e.livery.body;
   // another camera: the car of the picture is its own again
   // the instruments and the pit calls are only for the team's own car on the screen
   const hidden=()=>({hud:host.querySelector('.ap-hud-l').style.display,box:host.querySelector('[data-race-box]').style.display,watch:[...host.querySelectorAll('[data-race-watch]')].map(b=>b.classList.contains('on')),back:[...host.querySelectorAll('[data-race-watch]')].map(b=>b.classList.contains('back')),camOn:[...host.querySelectorAll('[data-race-cam].on')].map(b=>b.dataset.raceCam)});
   res.duo=[...host.querySelectorAll('.ap-phone-duo button')].map(b=>b.classList.contains('back'));res.chipHiddenOnTv=host.querySelector('[data-race-camchip]').hidden;res.foreign=hidden();
   const n=log.length;cam='chase';run(.5);res.own=hidden();
   const chip=host.querySelector('[data-race-camchip]');host.querySelector('.ap-order-row[data-car="ai-5"]').click();run(.2);res.chipFollow=chip.hidden;
   cam='tv';run(.5);res.chipOnTv=chip.hidden;cam='chase';run(.5);res.chipBack=chip.hidden;chip.click();run(.2);res.chipGone=chip.hidden;
   cam='tv';run(.5);host.querySelector('[data-race-watch="player2"]').click();run(.5);res.duoGone=!host.querySelector('.ap-phone-duo');res.backBtn={cam,...hidden(),on:host.querySelector('[data-race-watch="player2"]').classList.contains('on')};
   cam='chase';run(.5);res.restored=log.slice(n).some(x=>x.livery==='#0');res.tagGone=!host.querySelector('.ap-tvtag');
   // the team's voice: named, a few things only, and one car not twice within 15 s
   const radio=()=>host.querySelector('[data-race-radio-list]').textContent,mine=race.by_id.player;
   res.crewBefore=radio().includes('ap_crew');   const Lap=track.N*track.ds;res.planDbg=[];
   for(const [lap,wear] of [[5,.36],[8,.6],[9,.7]]){mine.p=(lap+.2)*Lap;mine.laps=lap;mine.wear=wear;mine.pen_due=0;mine.wing=0;run(16);res.planDbg.push([lap,radio()]);}
   mine.p=0;mine.wear=0;mine.laps=0;mine.wing=.3;mine.pen_due=5;run(1);res.crewWing=radio();run(16);res.crewPen=radio();
   const before=radio().length;run(20);res.crewQuiet=radio().length===before;
   res.logoRows=[...host.querySelectorAll('.ap-race-order .ap-order-row')].map(r=>[r.classList.contains('mine'),r.querySelector('.ap-logo').textContent==='🦅']);
   // the car's condition: a click on the tyres opens the drawing, every part is listed, ESC closes it
   cam='chase';run(.5);race.by_id.player.wing=.3;race.by_id.player.e.front_wing_wear=.25;
   host.querySelector('[data-race-tyres]').click();run(.3);
   const pp=host.querySelector('.ap-partspanel');res.parts={open:!!pp,svg:!!pp?.querySelector('svg.ap-carmap'),rows:pp?.querySelectorAll('.ap-part-row').length,wing:pp?.textContent.includes('ap_parts_wing_detail')||/25%/.test(pp?.textContent||'')};
   document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));res.parts.closed=!host.querySelector('.ap-partspanel');
   // leaving the television for a car of the team: the TV button blinks, a minute without a touch brings the picture back,
   // a camera chosen by hand stays
   {let fake=0;performance.now=()=>fake;
    const tvBtn=()=>host.querySelector('[data-race-cam="tv"]');
    cam='tv';run(.5);host.querySelector('[data-race-watch="player"]').click();run(.3);
    res.pend={left:cam,blink:tvBtn().classList.contains('ap-blink')};
    fake+=30000;run(.3);res.pend.stillAway=cam;fake+=31000;run(.3);res.pend.back=cam;res.pend.blinkGone=!tvBtn().classList.contains('ap-blink');
    host.querySelector('[data-race-watch="player2"]').click();run(.3);host.querySelector('[data-race-cam="heli"]').click();run(.3);fake+=90000;run(.3);
    res.pend.manual=cam;res.pend.manualBlink=tvBtn().classList.contains('ap-blink');
    // the time a car stood in the box is said on the radio
    {const c=race.by_id['ai-5'],list=()=>host.querySelector('[data-race-radio-list]').textContent;
     c.stop_until=race.t+3.4;run(.4);const during=list().includes('ap_ev_pitstop');c.stop_until=0;c.serviced=true;run(.4);
     res.pitSaid={during,after:list().includes('ap_ev_pitstop')};}
    // a calm race (a new one, long, with the cars spread out): after a minute the picture visits other cars and comes back
    st.destroy();host.innerHTML='';cam='chase';
    const spread={...cfgRace,laps:400,entries:cfgRace.entries.map((e,i)=>({...e,grid:i*10,target:1}))};
    const st2=D.playRace({host,M,track,payload:{...payload,session:'fixture2',laps:400,race_config:spread},t,money:String,time:String,RaceModel:R.Race,sound:{enabled:false},onFinish(){},onGarage(){}});
    const race2=st2.race;void race2;
    run(1);host.querySelector('[data-race-cam="tv"]').click();
    const tags=[];for(let i=0;i<260;i++){run(1);tags.push(host.querySelector('.ap-tvtag')?.textContent||'');}
    res.tourTags=tags;}
   return res;
  },{modules:['division.js','race.js','sim.js','specialist-fx.js'].map(url)});
  console.log(out);
  assert.ok(new Set(out.seq).size>=2,'the picture does not stay on one car: '+out.seq);
  assert.equal(out.noTvShots,0);assert.equal(out.noTag,true);
  assert.equal(out.startShots[0],'grid');assert.match(out.tag,/^📺 /);
  assert.ok(out.gaps.length>=2&&out.gaps.every(g=>g>=5),'cuts are not hurried: '+out.gaps);
  assert.ok(out.angles.length>=3,'angles change');
  assert.equal(out.incidentCut,true);assert.ok(out.incidentLivery.includes(out.victim),'the picture goes to the car that crashed');
  assert.deepEqual(out.duo,[true,false]);assert.equal(out.duoGone,true);
  assert.equal(out.foreign.hud,'none');assert.equal(out.foreign.box,'none');assert.deepEqual(out.foreign.watch,[false,false]);assert.deepEqual(out.foreign.back,[true,false]);assert.deepEqual(out.own.back,[false,false]);assert.deepEqual(out.foreign.camOn,['tv']);
  assert.equal(out.own.hud,'');assert.equal(out.own.box,'');assert.deepEqual(out.own.camOn,['chase']);assert.equal(out.own.watch.filter(Boolean).length,1);
  assert.deepEqual([out.chipFollow,out.chipOnTv,out.chipBack,out.chipGone],[false,true,false,true],'camera chip and tv tag never overlap');
  assert.equal(out.backBtn.cam,'chase');assert.equal(out.backBtn.hud,'');assert.equal(out.backBtn.on,true);
  assert.equal(out.crewBefore,false);assert.ok(out.planDbg[1][1].includes('A: ap_crew_box_now'),'the stop the strategist plans is said: '+JSON.stringify(out.planDbg));assert.ok(out.crewWing.includes('A: ap_crew_wing')&&!out.crewWing.includes('ap_crew_pen'),'one at a time: '+out.crewWing);
  assert.ok(out.crewPen.includes('A: ap_crew_pen'),'the penalty comes later');assert.equal(out.crewQuiet,true,'nothing repeated');
  assert.ok(out.logoRows.some(r=>r[0])&&out.logoRows.filter(r=>r[0]).every(r=>r[1])&&out.logoRows.filter(r=>!r[0]).every(r=>!r[1]),'the team logo is before the name of our drivers only: '+JSON.stringify(out.logoRows));
  assert.equal(out.parts.open,true);assert.equal(out.parts.svg,true);assert.equal(out.parts.rows,9);assert.equal(out.parts.wing,true);assert.equal(out.parts.closed,true);
  assert.deepEqual([out.pend.left,out.pend.blink,out.pend.stillAway,out.pend.back,out.pend.blinkGone],['chase',true,'chase','tv',true],'back to tv after a minute: '+JSON.stringify(out.pend));
  assert.deepEqual([out.pitSaid.during,out.pitSaid.after],[false,true],'a pit stop is said once it is over: '+JSON.stringify(out.pitSaid));
  assert.deepEqual([out.pend.manual,out.pend.manualBlink],['heli',false],'a camera chosen by hand stays');
  {const t=out.tourTags,mineTag=x=>/D[01]$/.test(x);const first=t.findIndex(x=>x&&!mineTag(x));
   assert.ok(first>=30&&first<=120,'the visit starts after about a minute: '+first);
   assert.ok(new Set(t.filter(x=>x&&!mineTag(x))).size>=3,'several other cars are visited: '+[...new Set(t)]);
   assert.ok(t.slice(first+30).some(mineTag),'and the picture comes back to the team after the visit');}
  assert.equal(out.restored,true);assert.equal(out.tagGone,true);
  console.log('ok');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
