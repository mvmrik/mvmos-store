// PLAYWRIGHT_MODULE=/path/to/playwright-core node apps/racelandia-2/tools/test-race-replay-browser.cjs
// Replay of an incident in the race: a crash is shown again from the car it happened to a moment later, from a few seconds
// before, while the race itself goes on; then the live picture comes back. The settings 'mine' and 'off' are kept.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../public'),read=n=>fs.readFileSync(path.join(root,n),'utf8');
const url=n=>'data:text/javascript;base64,'+Buffer.from(read(n)).toString('base64');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width:1360,height:844}});await page.route('http://replay.test/',r=>r.fulfill({contentType:'text/html',body:'<div id="host" style="height:844px"></div>'}));await page.goto('http://replay.test/');await page.addStyleTag({content:read('style.css')});
  const out=await page.evaluate(async cfg=>{
   const [D,R,S,FX]=await Promise.all(cfg.modules.map(u=>import(u)));const host=document.querySelector('#host');
   const t=(k,v)=>k==='ap_lapn'?`Lap ${v.n}/${v.m}`:k==='ap_rp_crash'?'crash '+v.a:k;
   const track=S.buildTrack(S.TRACKS.test),entry=i=>({id:i<2?['player','player2'][i]:'ai-'+i,name:'D'+i,col:0,grid:i,target:1,care:.5,reaction:.2,compound:i?'H':'S',fuel:60,mine:i<2,pit_lap:99});
   const profile={length:track.N*track.ds,speeds:Array(100).fill(45),sectors:[.34,.68],half:6,pit:{}};
   const tyres=k=>[['S',4],['M',3],['H',2]].flatMap(([c,n])=>Array.from({length:n},(_,i)=>({id:k+c+i,compound:c,wear:[0,0,0,0]})));
   const cfgRace={entries:Array.from({length:20},(_,i)=>entry(i)),incidents:[],profile,laps:50,lights:6,ers:true,ers_version:2,ers_lines:{detection:.70,activation:.72},weather:{w0:0,w1:0,span:840}};
   const payload={session:'fixture',laps:50,hour:12,forecast:S.dryDay(),wx_half:null,tyre_err:FX.tyreErr(50),tyre_cliff:.72,race_config:cfgRace,
     entries:{player:{name:'A',tyre_set:{id:'pS0',compound:'S'},tyres:tyres('p')},player2:{name:'B',tyre_set:{id:'qH0',compound:'H'},tyres:tyres('q')}}};
   const log={liveLivery:[],cam:[],field:[]};
   let view;const M={SIM:S,RACE:R,FX,VIEW:{createView(){return view={S:{},camera:'chase',setConditions(){},setCamera(c){log.cam.push(c);},setField(rows){log.field.push(rows.length);},setSafetyCar(){},setCompound(){},setLivery(l){log.liveLivery.push(l);},lights(){},destroy(){}}}}};
   localStorage.removeItem('racelandia-2:replay');
   const st=D.playRace({host,M,track,payload,t,money:String,time:String,RaceModel:R.Race,sound:{enabled:false},onFinish(){},onGarage(){}});
   const race=st.race,res={},banner=()=>host.querySelector('.ap-replay');
   // twelve seconds of racing, drawn the way the browser does
   const run=sec=>{for(let i=0;i<Math.round(sec*60);i++)view.onTick(1/60);};
   run(20);res.beforeBanner=!!banner();
   // a rival crashes
   const victim=race.cars.find(c=>!c.e.mine&&c.finish===null);victim.dnf='crash';victim.v=0;
   const at=race.t;run(1);res.soon=!!banner();            // too early: it is shown a moment after
   run(2);res.shown=!!banner();res.text=banner()?.textContent||'';res.framed=host.querySelector('.ap-view').classList.contains('replaying');
   const raceT=race.t;run(2);res.raceGoesOn=race.t>raceT;
   res.stillShown=!!banner();
   // what the replay shows moves along the circuit, from before the crash up to it
   {const first={x:view.S.x,y:view.S.y};let last=first;for(let i=0;i<900&&banner();i++){view.onTick(1/60);if(banner())last={x:view.S.x,y:view.S.y};}res.travelled=Math.hypot(last.x-first.x,last.y-first.y);}
   run(1);res.over=!banner();res.framedAfter=host.querySelector('.ap-view').classList.contains('replaying');
   run(16);   // rival incidents are not shown one after the other
   // the skip button
   const second=race.cars.find(c=>!c.e.mine&&c.finish===null&&!c.dnf);second.dnf='crash';second.v=0;
   run(5);res.second=!!banner();banner()?.querySelector('button').click();res.skipped=!banner();
   // only my cars
   host.querySelector('[data-race-replay]').click();res.mode=host.querySelector('[data-race-replay]').dataset.mode;
   const third=race.cars.find(c=>!c.e.mine&&c.finish===null&&!c.dnf);third.dnf='crash';third.v=0;
   run(30);res.mineOnlyRival=!!banner();
   const mine=race.by_id.player2;mine.dnf='crash';mine.v=0;run(5);res.mineShown=!!banner();res.mineText=banner()?.textContent||'';
   host.querySelector('[data-race-replay]').click();res.off=host.querySelector('[data-race-replay]').dataset.mode;
   return res;
  },{modules:['division.js','race.js','sim.js','specialist-fx.js'].map(url)});
  console.log(out);
  assert.equal(out.beforeBanner,false);assert.equal(out.soon,false);assert.equal(out.shown,true);
  assert.match(out.text,/ap_rp_title.*crash/);assert.equal(out.framed,true);
  assert.ok(out.travelled>100,'the replay runs along the circuit');assert.equal(out.raceGoesOn,true);assert.equal(out.over,true);assert.equal(out.framedAfter,false);
  assert.equal(out.second,true);assert.equal(out.skipped,true);
  assert.equal(out.mode,'mine');assert.equal(out.mineOnlyRival,false);assert.equal(out.mineShown,true);assert.equal(out.off,'off');
  console.log('ok');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
