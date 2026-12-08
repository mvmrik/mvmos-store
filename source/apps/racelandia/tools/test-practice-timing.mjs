// Run with: node apps/racelandia/tools/test-practice-timing.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source = fs.readFileSync(process.argv[2] || new URL('../public/mp.js', import.meta.url), 'utf8');
const timing = await import('data:text/javascript;base64,' + fs.readFileSync(new URL('../public/timing.js', import.meta.url)).toString('base64'));
const functions = source.slice(source.indexOf('  function mateRows()'), source.indexOf('  function lapStartOf('));
const host = {innerHTML:''};
const lap = (n, t0, time, extra = {}) => ({n,t0,time,valid:true,...extra});
const make = (key,name,laps) => ({key,name,msg:{compound:'M'},run:{laps,pits:[],events:[],frames:[0,1],FRAME:1}});
const cars = [make('player','Driver A',[lap(1,10,110),lap(2,120,60),lap(3,180,70,{valid:false})]),make('player2','Driver B',[lap(1,10,100)])];
const ctx = vm.createContext({cars,carIdx:0,pb:{t:130,msg:{pid:'room-player'}},board:[{pid:'room-player',best:80}],multi:false,peers:{},simMod:{FRAME_FIELDS:['lap']},mateTiming:null,
  G:{driver:{name:'Driver A'}},mods:{DIVISION:{focusClassification(){}}},$:()=>host,esc:String,personName:r=>r.name,lapStr:x=>x==null?'—':x.toFixed(3),_t:x=>x});
vm.runInContext(functions,ctx);
const render = (i,t) => {
  ctx.carIdx=i;ctx.pb.t=t;
  ctx.pb.msg={pid:'room-player',...cars[i].msg};
  const best=timing.qualifyingTiming(cars[i].run,t,1).bestLap;
  ctx.paintOrder(best);
  return [...host.innerHTML.matchAll(/<b>(\d+)<\/b><span>(.*?)<\/span>(?:<span class="ap-sector-bars">.*?<\/span>)?<strong>(.*?)<\/strong>/g)].map(m=>[Number(m[1]),m[2],m[3]]);
};
for (const t of [0,115,130,179,180,250]) {
  const first=render(0,t);
  for (let i=0;i<10;i++) assert.deepEqual(render(i%2,t),first,'switching cars changes times/order at '+t);
}
assert.deepEqual(render(0,130),[[1,'Driver B','100.000'],[2,'Driver A','110.000']]);
assert.deepEqual(render(1,180),[[1,'Driver A','60.000'],[2,'Driver B','100.000']]);
assert.deepEqual(render(0,0),[[1,'Driver A','—'],[2,'Driver B','—']]);
ctx.multi=true;ctx.board.push({pid:'remote',name:'Remote driver',best:105});
assert.deepEqual(render(1,130),[[1,'Driver B','100.000'],[2,'Remote driver','105.000'],[3,'Driver A','110.000']]);
// A practice payload can omit the lead key, including when the second slot leads.
const initializer=source.slice(source.indexOf('    const mates = [{'),source.indexOf('\n    if (msg.other) mates.push'));
for (const otherKey of ['player','player2']) {
  const lead=vm.runInNewContext(initializer+'; mates[0]',{msg:{other:{key:otherKey},driver:{name:'Lead'}},G:{driver:{name:'Lead'}}});
  assert.notEqual(lead.key,otherKey,'both cars received the same key');
}
console.log('PASS: switching cars preserves times and order; empty/tied times, future/deleted laps, room history, multiplayer and either lead slot');

const practiceState = make('player','Driver A',[
  lap(1,0,100),lap(2,100,98),lap(3,198,75,{valid:false}),lap(4,273,60)
]);
const addSectors = (car, index, sectors) => {
  const l = car.run.laps[index];
  l.sectors = sectors;
  let t = l.t0;
  sectors.forEach((time, sec) => car.run.events.push({t:t+=time,type:'sector',lap:l.n,sec,time}));
};
addSectors(practiceState,0,[30,36,34]);
addSectors(practiceState,1,[32,31,35]);
addSectors(practiceState,2,[25,24,26]);
addSectors(practiceState,3,[20,20,20]);
const other = make('player2','Driver B',[lap(1,0,90)]);
addSectors(other,0,[29,29,32]);
const raceField = [{id:'rival',name:'Rival',laps:[
  {at:80,time:80,sectors:[28,24,28],valid:true},
  {at:172,time:92,sectors:[20,37,35],valid:true},
  {at:222,time:50,sectors:[15,15,20],valid:false},
  {at:280,time:58,sectors:[18,20,20],valid:true}
]}];
const getTimingSource = (start,end) => source.slice(source.indexOf(start),source.indexOf(end));
ctx.mods.TIMING = timing;
ctx.cars = [practiceState,other];
ctx.carIdx = 0;
ctx.run = practiceState.run;
ctx.sec = {};
ctx.ownSectors = ()=>null;
ctx.pb = {msg:{kind:'d5_fp1',weekend:{phase:'fp1'},timing_field:raceField},lightsOut:0};
vm.runInContext(getTimingSource('  function isPracticeSession(', '  function buildTrackScreen(')
  +getTimingSource('  const lapAtT =', '  function hud(')+'; this.bothTiming=bothTiming;',ctx);
const pair = ctx.bothTiming(273,3);
const splits = (result,index,reference=result.bestLapData) => timing.lapSplits(
  [0,1,2].map(sec=>result.marks.find(m=>m.lap===index && m.sec===sec)),
  reference,result.completed.find(l=>l.n===index)?.time
);
assert.deepEqual(splits(pair.mine,2).map(s=>[s.best,s.actual,s.delta,s.color]),[
  [32,32,0,'yellow'],[31,31,0,'purple'],[98,98,0,'yellow']
]);
assert.deepEqual(splits(pair.mine,1).map(s=>[s.actual,s.delta,s.color]),[
  [30,-2,'purple'],[36,5,'yellow'],[100,2,'purple']
]);
assert.deepEqual(splits(pair.mine,3).map(s=>[s.best,s.actual,s.color]),[[32,null,'grey'],[31,null,'grey'],[98,null,'grey']]);
assert.deepEqual(splits(pair.mate,1).map(s=>s.best),[29,29,90]);
assert.deepEqual(splits(ctx.bothTiming(132,2).mine,2).map(s=>[s.best,s.actual]),[[30,32],[36,null],[100,null]]);
assert.deepEqual(splits(ctx.bothTiming(29,1).mine,1).map(s=>s.best),[null,null,null]);
ctx.pb.msg = {kind:'d5_qualifying',weekend:{phase:'qualifying'},timing_field:raceField};
const qualifying = ctx.bothTiming(273,3);
const reference = timing.sessionBestLap(raceField,273,0,qualifying.mine.bestLapData,qualifying.mate.bestLapData);
assert.deepEqual(splits(qualifying.mine,2,reference).map(s=>[s.best,s.actual,s.delta,s.color]),[
  [28,32,4,'yellow'],[24,31,7,'green'],[80,98,18,'yellow']
]);
assert.deepEqual(splits(qualifying.mate,1,reference).map(s=>s.best),[28,24,80]);
assert.equal(timing.sessionBestLap([],273,0,qualifying.mine.bestLapData,qualifying.mate.bestLapData).time,90);
assert.equal(timing.sessionClassification(raceField,172,'Driver A',98,[],[],'player',true)[0].lapTime,92);
assert.equal(timing.finalSectorColours(practiceState.run.laps.slice(0,2),null)['0:2'],'purple');
assert.equal(timing.finalSectorColours(practiceState.run.laps.slice(0,2),null,null,other.run.laps)['0:2'],'green');
console.log('PASS: practice uses each driver’s fastest valid lap; qualifying uses the whole field’s fastest valid lap; colours use individual sectors');

const finishedSectors = time => timing.displayedSectors(timing.qualifyingTiming(practiceState.run,time,2),time);
assert.equal(finishedSectors(99.99)[2],null);
for (const time of [100,102,104.99]) {
  assert.deepEqual(finishedSectors(time).map(m=>[m.time,m.color]),[[30,'purple'],[36,'purple'],[34,'purple']]);
}
assert.deepEqual(finishedSectors(105),[null,null,null]);
assert.equal(finishedSectors(100)[2].color,'purple','returning to the finish frame restores its colours');
assert.equal(timing.heldLap([lap(0,0,50,{out:true})],51),undefined);
for (const time of [80,82,84.99]) {
  const rival = timing.rivalTiming(raceField[0],raceField,time);
  assert.equal(rival.lapEnd,172);
  assert.equal(rival.lapTime,80);
  assert.deepEqual(rival.cells.map(m=>m.color),['purple','purple','purple']);
}
assert.deepEqual(timing.rivalTiming(raceField[0],raceField,85).cells,[null,null,null]);
const availOf = vm.runInNewContext(getTimingSource('  const availOf =','  // a car that has taken')+'availOf');
assert.equal(availOf({frames:[0,1,2],FRAME:1,done:true,finishT:0.08}),0.08,
  'playback reaches a final sector event between sampled frames');
console.log('PASS: all three sector colours survive the finish for five seconds for each watched driver and for rivals');
