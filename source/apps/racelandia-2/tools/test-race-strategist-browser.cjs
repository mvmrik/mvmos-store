// PLAYWRIGHT_MODULE=/path/to/playwright-core node apps/racelandia-2/tools/test-race-strategist-browser.cjs
// The strategist's live plan under the tyres in the race: laps a stint ends with, a new plan when the stop is missed,
// a box call when rain comes, and the plan of the other car when it is watched.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../public'),read=n=>fs.readFileSync(path.join(root,n),'utf8');
const url=n=>'data:text/javascript;base64,'+Buffer.from(read(n)).toString('base64');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width:1360,height:844}});await page.setContent('<div id="host" style="height:844px"></div>');await page.addStyleTag({content:read('style.css')});
  const out=await page.evaluate(async cfg=>{
   const [D,R,S,FX]=await Promise.all(cfg.modules.map(u=>import(u)));const host=document.querySelector('#host');
   const t=(k,v)=>k==='ap_rt_to'?'to '+v.n:k==='ap_rt_rain_box'?'box for '+v.c:k==='ap_lapn'?`Lap ${v.n}/${v.m}`:k;
   const track=S.buildTrack(S.TRACKS.test),entry=i=>({id:i<2?['player','player2'][i]:'ai-'+i,name:'D'+i,col:0,grid:i,target:1,care:.5,reaction:.2,compound:i?'H':'S',fuel:60,mine:i<2,pit_lap:99});
   const profile={length:track.N*track.ds,speeds:Array(100).fill(45),sectors:[.34,.68],half:6,pit:{}};
   const tyres=k=>[['S',4],['M',3],['H',2],['I',2]].flatMap(([c,n])=>Array.from({length:n},(_,i)=>({id:k+c+i,compound:c,wear:[0,0,0,0]})));
   const notes={S:{wear:.73,laps:10},M:{wear:.387,laps:9},H:{wear:.756,laps:14}};
   const cfgRace={entries:Array.from({length:20},(_,i)=>entry(i)),incidents:[],profile,laps:50,lights:6,
     ers:true,ers_version:2,ers_lines:{detection:.70,activation:.72},weather:{w0:0,w1:0,span:840}};
   const payload={session:'fixture',laps:50,hour:12,forecast:S.dryDay(),wx_half:null,tyre_err:FX.tyreErr(50),tyre_cliff:.72,tyre_notes:{player:notes,player2:notes},race_config:cfgRace,
     entries:{player:{name:'A',tyre_set:{id:'pS0',compound:'S'},tyres:tyres('p')},player2:{name:'B',tyre_set:{id:'qH0',compound:'H'},tyres:tyres('q')}}};
   let view;const M={SIM:S,RACE:R,FX,VIEW:{createView(){return view={S:{},setConditions(){},setCamera(){},setField(){},setSafetyCar(){},setCompound(){},setLivery(){},lights(){},destroy(){}}}}};
   const st=D.playRace({host,M,track,payload,t,money:String,time:String,RaceModel:R.Race,sound:{enabled:false},onFinish(){},onGarage(){}});st.pause();
   const own=st.race.by_id.player,L=track.N*track.ds,box=()=>{const e=host.querySelector('[data-race-tyres] .ap-rt-plan');return e?e.textContent+(e.querySelector('b.box')?'[BOX]':''):'';};
   const res={};
   const ers=()=>host.querySelector('[data-race-ers]').textContent;
   own.p=.1*L;own.laps=0;own.wear=0;view.onTick(.2);res.start=box();res.initialErs=ers();
   own.p=5.2*L;own.laps=5;own.wear=.36;view.onTick(.2);res.lap5=box();
   own.p=12.3*L;own.laps=12;own.wear=.9;view.onTick(.2);res.overdue=box();
   cfgRace.weather={w0:2.5,w1:2.5,span:840};own.p=13.3*L;own.laps=13;view.onTick(.2);res.rain=box();
   cfgRace.weather={w0:0,w1:0,span:840};host.querySelector('[data-race-watch="player2"]').click();view.onTick(.2);res.other=box();
   const teammate=st.race.by_id.player2;
   Object.assign(teammate,{ers_charge:2.4,ers_overtake:true,ers_state:'power',ers_kw:280,ers_last:[5.6,3.8]});
   view.onTick(.2);res.teammateErs=ers();res.map=host.querySelector('[data-race-map]').title;
   return res;
  },{modules:['division.js','race.js','sim.js','specialist-fx.js'].map(url)});
  console.log(out);
  assert.match(out.start,/S\d+.*🏁$/);
  assert.match(out.overdue,/\[BOX\]$/);
  assert.match(out.rain,/[IW] ap_rt_box\[BOX\]$/);
  assert.match(out.other,/H\d+/);
  assert.match(out.initialErs,/55%.*ap_ers_idle/);
  assert.match(out.teammateErs,/75%.*ap_ers_overtake \+280 kW.*5\.6.*3\.8/);
  assert.equal(out.map,'ap_ers_map');
  console.log('ok');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
