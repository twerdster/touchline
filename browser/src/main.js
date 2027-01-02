import {MatchSound} from './audio.js';
import {bindPlayground} from './interact.js';
import {automatic,classic,resolveLineup,readLineup,writeLineup} from '../league/lineup.js';
import {Ground} from './scene.js';
import {playbackTime} from './resolution.js';
import {buildCage} from './cage.js';
import {grokDispatch} from './grok.js';

const $=id=>document.getElementById(id);
const icons={
  book:'<path d="M12 6c-4-2-7-2-10-1v14c3-1 6-1 10 1 4-2 7-2 10-1V5c-3-1-6-1-10 1v14"/>',
  throw:'<path d="M2 12c0-8 10-12 16-6m-4 1 5 .2-.4-5M6 12l7-3 7 3v7l-7 3-7-3zM6 12l7 3 7-3m-7 3v7"/>',
  flask:'<path d="M9 3h6m-5 0v7L4 19a1.5 1.5 0 0 0 1.3 2h13.4a1.5 1.5 0 0 0 1.3-2l-6-9V3M8 14h8"/>',
  swap:'<path d="M3 7h17l-4-4M21 17H4l4 4"/>',
  visor:'<path d="M3 7q9-2.5 18 0l1 8q-1 3-6 2l-4-3-4 3q-5 1-6-2Z"/><path d="M6 10h3m6 0h3"/>',
  moon:'<path d="M20.8 14.2A9 9 0 0 1 9.8 3.1a9.1 9.1 0 1 0 11 11.1Z"/><path d="M17.5 2v5M15 4.5h5M21 9v2m-1-1h2"/>',
  park:'<path d="M12 2 5.5 11H9l-5 7h16l-5-7h3.5L12 2Zm0 16v4"/>',
  pause:'<path stroke-width="4.4" d="M8 5v14M16 5v14"/>',
  play:'<path fill="currentColor" d="M6 4v16l13-8z"/>',
  restart:'<path d="M3 10a9 9 0 1 1 1.1 7M3 4v6h6"/>',
  camera:'<rect x="2" y="5" width="14" height="14" rx="3"/><path d="m16 10 6-4v12l-6-4"/>',
  trails:'<path d="M2 18c7-1 8-12 17-12M2 12c6-1 8-8 12-9M6 21c5-1 7-9 14-9"/><circle cx="20" cy="6" r="1.7" fill="currentColor"/><circle cx="20" cy="12" r="1.3" fill="currentColor"/>',
  pose:'<circle cx="14" cy="4" r="2"/><path d="m6 11 3-4 4 1 3 4 4-1m-7-3-3 6 5 2 1 5m-6-7-3 5H3"/><path opacity=".48" d="M7 4H3m2 10H1"/>',
  paths:'<circle cx="5" cy="18" r="2.5"/><circle cx="19" cy="6" r="2.5"/><path d="M7.5 18h8.8a3.2 3.2 0 0 0 0-6.4H8a3 3 0 0 1 0-6h3M3 3l5 5m0-5L3 8"/>',
  mute:'<path d="M11 4 5.5 9H2v6h3.5l5.5 5ZM16 9l6 6m0-6-6 6"/>',
  sound:'<path d="M11 4 5.5 9H2v6h3.5l5.5 5ZM15 8q4 4 0 8M18 5q7 7 0 14"/>',
  maximize:'<path d="M3 9V3h6M15 3h6v6M21 15v6h-6M9 21H3v-6"/>',
  restore:'<path d="M9 3v6H3m12-6v6h6M3 15h6v6m6 0v-6h6"/>',
  chip:'<rect x="5" y="5" width="14" height="14" rx="3"/><path d="M9 2v3m6-3v3m-6 14v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3M9 9h6v6H9Z"/>',
  down:'<path d="m5 9 7 7 7-7"/>',close:'<path d="m5 5 14 14M5 19 19 5"/>'
};
function icon(key){return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.95" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">'+icons[key]+'</svg>'}
for(const span of document.querySelectorAll('[data-icon]'))span.innerHTML=icon(span.dataset.icon);
const params=new URLSearchParams(location.search);
let scenery=params.get('scene');
if(!['park','moon'].includes(scenery)){
  try{scenery=localStorage.getItem('touchline.scenery')}catch{}
  if(scenery!=='park')scenery='moon';
}
// Commit a location and its gravity together when the engine confirms the change.
let moonPreference=scenery==='park'||params.get('gravity')!=='earth',lunarGravity=scenery==='moon'&&moonPreference;
let gravityId=0,pendingGravity=null,pendingScene=null;
let boosters=true;
try{boosters=localStorage.getItem('touchline.boosters')!=='off'}catch{}
if(['on','off'].includes(params.get('boosters')))boosters=params.get('boosters')==='on';
const mobile=matchMedia('(pointer: coarse)').matches||navigator.maxTouchPoints>1||Math.min(screen.width,screen.height)<700;
let cage=null,inCage=false,resumeAfterCage=false,cageTime=0;
const embedded=!!$('file-arena');
const canHost=!embedded && /^(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/.test(location.hostname)&&params.has('mode');
let mode=canHost&&params.get('mode')==='host'?'host':'local';
// Fresh matches show team play. A bookmarked drill or duel stays a duel.
const fresh=!['seed','red','blue','teams','drop'].some(key=>params.has(key));
let size=mode==='host'?1:fresh?2:[2,3].includes(+params.get('teams'))?+params.get('teams'):1;
let props=mode==='local'&&params.get('props')==='on',cancelDrag;
const openingProp=Array.from($('propTray').querySelectorAll('[data-kind]'),b=>b.dataset.kind)
 .find(kind=>kind===params.get('drop'))??null;
// One toolbar switch remembers the selected visualization. The compact
// plan=on link always opens on the five paths, including older bookmarks.
let planMode=mode==='local'&&['on','full'].includes(params.get('plan'))?params.get('plan'):'off';
let preferredPlan=planMode==='full'?'full':'on';
function paintPlan(){
 const button=$('posePlan'),skeleton=preferredPlan==='full';
 const label=skeleton?'Full skeletons':'Motion trails';
 $('planMode').value=planMode;
 button.setAttribute('aria-label',label);
 button.title=label+' (P)';
 button.setAttribute('aria-pressed',String(planMode!=='off'));
 button.querySelector('[data-icon]').innerHTML=icon(skeleton?'pose':'trails');
 button.querySelector('.planLong').textContent=skeleton?'Full ':'Motion ';
 $('planLabel').textContent=skeleton?'Poses':'Trails';
}
paintPlan();
let perception=mode==='local'&&params.get('vision')==='on',targets=mode==='local'&&params.get('targets')==='on';
const styles=['auto','possession','first'];
let style=params.get('style');
if(!styles.includes(style))style='auto';
function describeStyle(){
 const choice=$('style').value;
 $('styleNote').textContent=choice==='auto'?'Possession on Earth, First Touch in Moon gravity.':
   choice==='possession'?'Follow each touch and look for space to carry the ball.':'Step in sooner and shoot when a lane opens.';
}
$('style').value=style;
$('style').onchange=describeStyle;
$('policyMenu').hidden=mode==='host';
describeStyle();
// Prefer an open run-up on a fresh visit. An explicit formation always wins.
// Old manual policy links without a seed preserve their original kickoff.
const manualLink=['red','blue'].some(side=>params.has(side)&&params.get(side)!=='auto');
const opening=mode==='host'?43:manualLink?(scenery==='park'?99:2027):lunarGravity?2620:99;
let seed=Number(params.get('seed'))||opening;
if(!params.has('seed')&&size>1)seed=704;
if(seed===704&&mode==='local'&&size===1){
 if(params.get('teams')==='1')seed=opening;else size=2;
}
if(mode==='host')for(const item of $('seed').querySelectorAll('[data-skill],[data-local]'))item.remove();
if(![...$('seed').options].some(item=>Number(item.value)===seed))seed=opening;
let ground,engine,ready=false,playing=true,done=false,hasFrame=false,sound=false,noticeTimer;
const audioMix=new MatchSound();
let speed=1,gen=0,plan,prev,head,frames=[],displayTime=0,arrival=0,pausedByTab=false,period=180;
const setText=(el,txt)=>{if(el.textContent!==String(txt))el.textContent=txt};
const setState=label=>setText($('state'),label);
const online=location.protocol!=='file:';
$('source').textContent=mode==='host'?'Mac stream':'Browser';
$('mode').value=mode;$('seed').value=String(seed);
if(!canHost){$('mode').lastElementChild.remove();$('mode').disabled=true}
if(embedded)$('licenses').href='licenses/index.html';
// Settings is a draft. Auto follows the confirmed gravity in the running
// game. A new explicit pick takes effect on Start new match.
const policies={
 classic:['Original 1.4','Original'],duel:['Self-play','Self-play'],sparse:['Goals only','Goals'],
 league:['League','League'],memory:['Opponent memory','Memory'],lunar:['Lunar specialist','Lunar'],
 vision:['Limited sight','Sight'],coach:['Coach','Coach'],motor:['Joint control','Joints'],
 sight:['Visual coach','Visual']
};
const sides=['red','blue'];
const policyInput=side=>$(side+'Policy');
for(const side of sides){
 policyInput(side).add(new Option('Auto','auto'));
 for(const [id,[label]] of Object.entries(policies))policyInput(side).add(new Option(label,id));
 const select=$(side+'AI');
 for(const item of policyInput(side).options)select.add(item.cloneNode(true));
 select.onchange=()=>{
   const p={...lab,[side]:select.value};
   lab=fixture(p.red,p.blue,p.coach);showFixture();fillLab(lab);syncLocation();
   if(ready)send({type:'lineup',generation:gen,lab});
   select.blur();
 };
}
const resolved=pair=>resolveLineup(pair,lunarGravity);
const hasPolicy=(lab,id)=>lab.red===id||lab.blue===id;
const usesCoach=lab=>hasPolicy(lab,'coach')||hasPolicy(lab,'sight');
const activeLab=lab=>lab.red!==classic.red||lab.blue!==classic.blue;
function fixture(red,blue,coach){
 const valid=id=>id==='auto'||Object.hasOwn(policies,id)?id:'classic';
 const pair={red:valid(red),blue:valid(blue),coach:'balanced'};
 if((usesCoach(resolveLineup(pair,false))||usesCoach(resolveLineup(pair,true)))&&[...$('coachCommand').options].some(o=>o.value===coach))pair.coach=coach;
 return pair;
}
const initial=readLineup(params);
let lab=mode==='host'?classic:fixture(initial.red,initial.blue,initial.coach);
function showFixture(){
 updateGuide();
 const live=resolved(lab),active=activeLab(live),defaults=resolved(automatic);
 document.body.dataset.local=String(mode==='local');
 for(const side of sides){
   const select=$(side+'AI');
   select.options[0].text=policyInput(side).options[0].text='Auto · '+policies[defaults[side]][0];
   select.value=lab[side];
   const [full,short]=policies[live[side]];
   select.title=(lab[side]==='auto'?'Auto · ':'')+full;
   $(side+'PickName').textContent=full.length>13?short:full;
 }
 document.body.dataset.lab=String(active);
 $('matchup').hidden=!active;
 for(const side of sides)$(side+'Name').textContent=policies[live[side]][1];
 const name='Red · '+policies[live.red][0]+' vs Blue · '+policies[live.blue][0];
 $('matchup').title=name;
 $('matchup').setAttribute('aria-label',name+' · Open Policy lab');
}
function draft(){
 return fixture($('redPolicy').value,$('bluePolicy').value,$('coachCommand').value);
}
function describeLab(){
 const picks=draft(),pair=resolved(picks);
 $('autoPolicies').disabled=picks.red==='auto'&&picks.blue==='auto'&&picks.coach==='balanced';
 $('labTab').dataset.active=String(activeLab(pair));
 $('coachField').hidden=!usesCoach(pair);
 $('coachNote').hidden=!hasPolicy(pair,'coach');
 $('sightNote').hidden=!hasPolicy(pair,'sight');
 $('visionNote').hidden=!hasPolicy(pair,'vision');
 $('motorNote').hidden=!hasPolicy(pair,'motor');
 $('swapPolicies').disabled=pair.red===pair.blue;
 $('classicPolicies').disabled=!activeLab(pair);
}
function fillLab(pair){
 for(const side of sides)policyInput(side).value=pair[side];
 $('coachCommand').value=pair.coach;
 describeLab();
}
function settingsView(labView){
 $('labPanel').hidden=!labView;
 $('matchPanel').hidden=labView;
 $('matchTab').setAttribute('aria-pressed',String(!labView));
 $('labTab').setAttribute('aria-pressed',String(labView));
}
$('matchTab').onclick=()=>settingsView(false);
$('labTab').onclick=()=>settingsView(true);
$('matchup').onclick=()=>settings(true,true);
$('swapPolicies').onclick=()=>{
 // Swap the actual players. Moving an Auto slot alone could produce
 // two copies of the same controller when the teams have different defaults.
 const {red,blue,coach}=resolved(draft());
 fillLab({red:blue,blue:red,coach});
};
$('autoPolicies').onclick=()=>fillLab(automatic);
$('coachCommand').onchange=describeLab;
$('classicPolicies').onclick=()=>fillLab(classic);
for(const side of sides)policyInput(side).onchange=describeLab;
showFixture();
fillLab(lab);
function explain(){
 const available=mode==='local'&&$('mode').value==='local';
 $('settingsViews').hidden=$('squadSettings').hidden=!available;
 $('teamHelp').textContent=+$('teamSize').value>1?'Lead robots use your AI picks. Teammates support and pass. More players may run slower on phones.':'Drag a robot or ball during play. Choose 2v2 or 3v3 for passing.';
 if(!available)settingsView(false);
 $('explain').textContent=$('mode').value==='host'?'The Mac runs the match and streams the robot poses to this screen.':'This browser runs the physics and motion tracker on your device.';
}
function controls(){
 $('teamSize').value=String(size);$('playground').checked=props;
 $('perception').checked=perception;$('targets').checked=targets;
}
$('teamSize').onchange=()=>{
 if($('teamSize').value==='1'&&$('seed').value==='704')$('seed').value=lunarGravity?'2620':'99';
 if($('teamSize').value!=='1'&&['99','2620'].includes($('seed').value))$('seed').value='704';
 explain();
};
$('seed').onchange=()=>{
 if($('seed').value==='704'&&$('teamSize').value==='1')$('teamSize').value='2';
 explain();
};
function views(){
 return {targets,perception,fullPlan:planMode==='full',showTrails:planMode==='on'};
}
function refreshViews(){
 const flags=views();
 if(ground)Object.assign(ground,flags,{cut:true});
 if(ready)send({type:'view',...flags,generation:gen});
 syncLocation();
}
$('perception').onchange=$('targets').onchange=()=>{
 perception=$('perception').checked;targets=$('targets').checked;
 refreshViews();
};
function choosePlan(next){
 if(mode!=='local')return;
 planMode=next;
 if(next!=='off')preferredPlan=next;
 paintPlan();refreshViews();
 status(next==='on'?'Head, hands and feet · Dots mark the end':next==='full'?'Full skeletons · 19 future poses':'Motion preview off',1550);
}
$('planMode').onchange=()=>choosePlan($('planMode').value);
$('posePlan').onclick=()=>choosePlan(planMode==='off'?preferredPlan:'off');
controls();explain();$('mode').onchange=explain;
function status(text,ms=1450){
  clearTimeout(noticeTimer);$('notice').textContent=text;$('notice').hidden=false;
  if(ms)noticeTimer=setTimeout(()=>$('notice').hidden=true,ms);
}
// A local, repeatable Easter egg. No prompt or match data leaves the browser.
let clockTaps=0,lastTap=-Infinity,dispatchIndex=0;
$('radio').onclick=()=>{
  const now=performance.now();
  clockTaps=now-lastTap<700?clockTaps+1:1;lastTap=now;
  if(clockTaps<3||!ready||done)return;
  clockTaps=0;
  status(grokDispatch(dispatchIndex++),3900);
};
function fail(e){
  console.error(e);playing=false;ready=false;paintGravity();
  $('load').hidden=false;$('phase').textContent='Unable to start the match';
  $('progress').textContent=e.message||String(e);
  document.querySelector('.loadericon').style.display='none';
  $('retry').hidden=false;$('play').disabled=true;$('reset').disabled=true;
  setState('OFFLINE');
}
$('retry').onclick=()=>location.reload();
function send(command){
 if(engine instanceof Worker)engine.postMessage(command);
 else if(engine?.readyState===1)engine.send(JSON.stringify(command));
}
function playState(){
 audioMix.mix(sound,playing,scenery==='moon');
 $('play').innerHTML=icon(playing?'pause':done?'restart':'play');
 const label=playing?'Pause':done?'New match':'Resume';
 $('play').setAttribute('aria-label',label+' match');$('play').title=label+' (Space)';
 setState(done?'FT':playing?'LIVE':'PAUSED');
}
const teamNames=['Red','Blue'];
const roleLabels=[$('orangeRole'),$('blueRole')];
let shownDefender=-1;
const cams=['orange','blue'];
function toggleCamera(which,on,update=true){
 for(const name of cams){
   if(which!=='both'&&which!==name)continue;
   $(name+'View').hidden=!on;$(name+'Cam').setAttribute('aria-pressed',String(on));
 }
 const open=cams.filter(n=>!$(n+'View').hidden);
 $('headcams').setAttribute('aria-pressed',String(open.length>0));
 if(update){
   const url=new URL(location.href);
   if(open.length)url.searchParams.set('cams',open.length===2?'both':open[0]==='orange'?'red':'blue');
   else url.searchParams.delete('cams');
   try{history.replaceState(history.state,'',url)}catch{}
 }
}
for(const name of cams){
 $(name+'Cam').onclick=()=>toggleCamera(name,$(name+'View').hidden);
 $(name+'View').querySelector('button').onclick=()=>toggleCamera(name,false);
}
$('headcams').onclick=()=>toggleCamera('both',cams.every(n=>$(n+'View').hidden));
// Preserve existing camera bookmarks and DOM IDs from the original team colors.
const requestedCam=params.get('cams');
toggleCamera(requestedCam==='red'?'orange':requestedCam,true,false);
let placeId=0,pendingPlacement=null,wasPlaying=false,goalPlay=-1;
function paintGravity(){
 const btn=$('gravity');
 btn.setAttribute('aria-pressed',String(lunarGravity));
 btn.setAttribute('aria-busy',String(pendingGravity!==null));
 btn.title='Moon gravity '+(lunarGravity?'on · 1.62 m/s²':'off · 9.81 m/s²')+' (G)';
 btn.hidden=scenery!=='moon';
 btn.disabled=btn.hidden||!ready||done||pendingGravity!==null;
 $('scenery').disabled=!ready||pendingGravity!==null;
 document.body.dataset.gravity=lunarGravity?'moon':'earth';
 const assist=$('boosters');
 assist.hidden=!lunarGravity||btn.hidden;
 assist.disabled=assist.hidden||btn.disabled;
 assist.setAttribute('aria-checked',String(boosters));
 const quick=$('quickBoost');
 quick.hidden=assist.hidden;
 quick.disabled=assist.disabled;
 quick.setAttribute('aria-checked',String(boosters));
 quick.setAttribute('aria-busy',String(pendingGravity!==null));
 quick.title='Descent boosters '+(boosters?'on':'off')+' (B)';
 document.body.dataset.boosters=lunarGravity&&boosters?'on':'off';
 $('cage').disabled=!ready||pendingGravity!==null;
}
function updateGuide(){
 const link=new URL('guide/index.html',location.href);
 const params=link.searchParams;
 for(const [key,val] of Object.entries({v:31,scene:scenery,teams:size,seed,gravity:lunarGravity?'moon':'earth',boosters:boosters?'on':'off',...lab}))
   params.set(key,val);
 if(planMode!=='off'){
   params.set('plan',planMode);
   if(ground?.sidePlan)params.set('view','side');
   if(speed===.5)params.set('speed','0.5');
 }
 $('guideLink').href=link.href;
}
function syncLocation(){
 updateGuide();
 const url=new URL(location.href);
 writeLineup(url.searchParams,lab);
 for(const [k,v] of Object.entries({teams:size,props:props&&'on',vision:perception&&'on',targets:targets&&'on',plan:planMode!=='off'&&planMode})){
   if(v)url.searchParams.set(k,v);else url.searchParams.delete(k);
 }
 url.searchParams.set('scene',scenery);
 url.searchParams.set('seed',seed);
 url.searchParams.set('gravity',lunarGravity?'moon':'earth');
 url.searchParams.set('boosters',boosters?'on':'off');
 try{history.replaceState(history.state,'',url)}catch{}
}
function changeGravity(lunar,nextScene,assist=boosters){
 cancelDrag?.();
 if(assist===boosters)settings(false);
 pendingScene=nextScene;pendingGravity=++gravityId;paintGravity();
 send({type:'gravity',generation:gen,requestId:pendingGravity,lunar,boosters:assist});
}
$('gravity').onclick=()=>{
 if(scenery!=='moon'||!ready||done||pendingGravity!==null||ground.ballControl.active||pendingPlacement!==null)return;
 changeGravity(!lunarGravity,scenery);
};
$('boosters').onclick=()=>{
 if(!lunarGravity||$('boosters').disabled||ground.ballControl.active||pendingPlacement!==null)return;
 changeGravity(lunarGravity,scenery,!boosters);
};
$('quickBoost').onclick=()=>{settings(false);$('boosters').click()};
function bindBall(){
 const control=ground.ballControl;
 control.begin=()=>{
   if(inCage||!ready||done||!prev||pendingPlacement||pendingGravity!==null||prev.play===goalPlay)return false;
   wasPlaying=playing;
   if(playing)pause(false);
   document.body.dataset.dragging='true';$('ballTarget').classList.remove('hint');
   setState('PLACING');status('Release to place the ball',0);return true;
 };
 control.end=point=>{
   document.body.dataset.dragging='false';
   if(point){
     pendingPlacement=++placeId;
     send({type:'placeBall',x:point.x,y:point.y,requestId:placeId,generation:gen});
   }else{
     $('notice').hidden=true;playState();
   }
   if(wasPlaying)pause(true);
 };
}
function showRoles(f){
 const roles=f?.roles;
 const defender=roles?roles.indexOf('Defend'):(plan?.defender??-1);
 if(defender!==shownDefender){
   shownDefender=defender;
   for(const id of ['defenseTeam','activeDefender'])setText($(id),teamNames[defender]??'—');
   document.body.dataset.defender=$('legend').dataset.defender=String(defender);
   roleLabels.forEach((label,i)=>{
     const role=roles?.[i]??(defender<0?'—':i===defender?'Defend':'Attack');
     setText(label,role);
     label.closest('.team').dataset.role=role;
   });
 }
 // A role change can precede the next planner packet on a streamed match.
 // Never draw or label the previous defender's route for the new one.
 if(plan&&plan.defender!==undefined&&plan.defender!==defender)plan=null;
 const choice=plan?.choice??'—';
 setText($('choice'),choice);setText($('mobileChoice'),choice);
}
function showTray(open){
 if(!open)cancelDrag?.();
 props=open;
 $('playground').checked=open;
 $('propTray').hidden=!open;
 $('throw').setAttribute('aria-expanded',String(open));
}
$('passCount').onclick=()=>status($('passCount').title,2300);
$('throw').onclick=()=>{
 showTray(!props);
 if(props)status('Choose an object, then tap the field',1800);
};
$('quickSize').onchange=()=>{
 const next=+$('quickSize').value;
 if(next===size||!ready)return;
 size=next;seed=size>1?704:lunarGravity?2620:99;
 controls();syncLocation();settings(false);kickoff();
};
function kickoff(first=false){
 if(!ready)return;
 cancelDrag?.();
 showTray(props);updateGuide();
 $('quickSize').value=String(size);
 setText($('quickSizeText'),size+'v'+size);
 $('passCount').hidden=size===1;
 for(const side of sides)setText($(side+'Passes'),0);
 setText($('period'),size+' v '+size);
 pendingPlacement=null;goalPlay=-1;ground.ballControl.clear();document.body.dataset.dragging='false';
 gen++;frames=[];prev=head=plan=null;displayTime=0;done=false;hasFrame=false;playing=true;
 $('notice').hidden=true;$('clock').textContent='00:00';$('elapsed').style.transform='scaleX(0)';
 $('orange').textContent=$('blue').textContent='0';showRoles(null);
 ground.plan(null);ground.cut=true;
 ground.soleOpening=seed===701||seed===702;
 if(first&&(ground.soleOpening||openingProp||planMode!=='off')&&params.get('speed')==='0.5'){
   speed=.5;updateGuide();$('speed').textContent='0.5×';send({type:'speed',speed});
 }
 pendingScene=pendingGravity=null;paintGravity();
 send({type:first?'start':'reset',seed,generation:gen,size,props,...views(),drop:props?openingProp:null,lunar:lunarGravity,boosters,style,lab:mode==='local'?lab:undefined});playState();
}
function pause(toggle){
 if(!ready||ground.ballControl.active)return;
 if(done){kickoff();return}
 if(!toggle)cancelDrag?.();
 playing=toggle;send({type:playing?'resume':'pause'});
 // Stop at the engine's last tick, including poses queued for smooth playback.
 // Otherwise the next gravity edit would expose the old interpolation delay.
 if(!playing)settlePause();
 playState();
}
function settlePause(){
 while(frames.length)show(frames.shift());
 head=null;
 if(prev)displayTime=prev.t;
}
function handle(f){
 if(f.type==='error'){fail(Error(f.message));return}
 if(f.type==='ready'){
   ready=true;period=f.duration||180;
   $('play').disabled=$('reset').disabled=false;kickoff(true);return;
 }
 if(f.generation!==gen)return;
 if(f.type==='placementRejected'&&pendingPlacement===f.requestId){
   pendingPlacement=null;ground.ballControl.clear();status('Ball placement unavailable');playState();
   if(frames.at(-1)?.done)show(frames.pop());
   return;
 }
 if(f.type==='gravityRejected'&&f.requestId===pendingGravity){
   pendingScene=pendingGravity=null;paintGravity();status('Gravity change unavailable');return;
 }
 if(f.type!=='frame')return;
 if(f.style&&document.body.dataset.style!==f.style)document.body.dataset.style=f.style;
 if(f.gravityChange!==undefined&&f.gravityChange===pendingGravity){
   // Flush buffered old-gravity frames, including any unshown scoring events.
   // Replacing the latest frame also makes the new state visible while paused.
   while(frames.length)show(frames.shift());
   const nextScene=pendingScene,boostChanged=boosters!==f.boosters;
   if(typeof f.boosters==='boolean'){
     boosters=f.boosters;
     if(boostChanged)try{localStorage.setItem('touchline.boosters',boosters?'on':'off')}catch{}
   }
   pendingScene=pendingGravity=null;lunarGravity=f.lunar;head=null;
   if(nextScene==='moon')moonPreference=lunarGravity;
   if(nextScene!==scenery)setScenery(nextScene);
   displayTime=f.t;arrival=performance.now();show(f);paintGravity();showFixture();describeLab();syncLocation();
   if(!done)status(boostChanged?(boosters?'Boosters on':'Boosters off'):lunarGravity?'Moon gravity · 1.62 m/s²':'Earth gravity · 9.81 m/s²');
   return;
 }
 if(f.placement!==undefined&&f.placement===pendingPlacement){
   pendingPlacement=null;ground.ballControl.clear();
   frames=[];head=plan=null;arrival=performance.now();displayTime=f.t;show(f);
   playState();status('Ball placed',750);return;
 }
 if(!hasFrame){hasFrame=true;
   if(gen===1&&!ground.soleOpening&&!targets&&planMode==='off'&&!perception&&!props){
     $('ballTarget').classList.add('hint');
     setTimeout(()=>$('ballTarget').classList.remove('hint'),8000);
   }
   $('load').hidden=true;arrival=performance.now();displayTime=f.t}
 frames.push(f);
 if(!playing){settlePause();return}
 if(frames.length>80)displayTime=Math.max(displayTime,f.t-.06);
}
function show(f){
 if(!prev||prev.play!==f.play){
   plan=null;
   if(f.reason==='goal')status('Kickoff',850);
 }
 if(f.plan)plan=f.plan;
 showRoles(f);
 if(f.squad?.byTeam){
   const tally=f.squad.byTeam,attempts=f.squad.attemptsByTeam;
   if($('passCount').dataset.last!==tally+':'+attempts){
     $('passCount').dataset.last=tally+':'+attempts;
     for(let i=0;i<2;i++)setText($(sides[i]+'Passes'),tally[i]);
     const summary=teamNames.map((team,i)=>team+' '+tally[i]+' of '+attempts[i]).join(' · ');
     $('passCount').title='Passes completed · '+summary;
     $('passCount').setAttribute('aria-label',$('passCount').title);
   }
 }
 if(prev&&prev.play===f.play){
   if(prev.score.join()!==f.score.join()){cancelDrag?.();goalPlay=f.play;status((f.score[0]>prev.score[0]?'Red':'Blue')+' scores!',1100);audioMix.cheer()}
   const diff=Math.hypot(...f.ball.map((x,i)=>x-prev.ball[i]));
   if(f.squad?.recent&&f.squad.completed!==prev.squad?.completed){
     const p=f.squad.recent,back=prev.squad?.recent;
     const exchange=back&&p.from===back.to&&p.to===back.from&&p.start-back.t<.5;
     status(teamNames[p.from%2]+(exchange?' · One-two!':' · Pass completed'),1150);
   }
   if(f.event==='return')status('Kick-in',820);
   f.recovery?.forEach((stage,i)=>{
     if(stage==='rising'&&prev.recovery?.[i]!=='rising'&&!(seed===703&&f.t<2))status(teamNames[i%2]+' · Getting up',900);
   });
   if(!f.event&&f.placement===undefined&&sound)audioMix.hit(f,prev,diff);
 }
 const s=Math.floor(f.t+.00001);
 setText($('orange'),f.score[0]);setText($('blue'),f.score[1]);
 setText($('clock'),String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0'));
 setText($('ballSpeed'),Math.hypot(...f.ball).toFixed(1));
 $('elapsed').style.transform='scaleX('+f.t/period+')';
 if(f.done){done=true;playing=false;paintGravity();playState();status('Full time   ·   Red '+f.score[0]+' – '+f.score[1]+' Blue',0);}
 prev=f;
}
let last=performance.now();
function animate(time){
 try{paintFrame(time)}catch(e){
   // A WebGL allocation can fail just before the browser delivers contextlost.
   // Keep the frame loop alive only for that case. Surface all other failures.
   if(!ground.contextLost&&!ground.renderer.getContext().isContextLost())throw e;
 }
 requestAnimationFrame(animate);
}
function paintFrame(time){
 const dt=Math.max(0,Math.min(.124,(time-last)/1000));last=time;
 if(inCage){
   cageTime+=Math.min(dt,.06);if(!ground.contextLost)cage.render(cageTime);
   return;
 }
 if((playing||!prev)&&frames.length){
   let limit=frames.at(-1).t;
   if(time-arrival>65)displayTime=playbackTime(displayTime,limit,dt,speed);
   while(frames.length&&frames[0].t<=(displayTime+.00001))show(frames.shift());
 }
 if(prev){
   head=frames[0];
   const f=head&&head.play===prev.play?Math.max(0,Math.min(1,(displayTime-prev.t)/(head.t-prev.t||1))):0;
   ground.pose(prev.xyz,f?head.xyz:prev.xyz,f);
 }
 ground.playbackSpeed=speed;
 ground.plan(ground.ballControl.preview?null:plan);ground.render(dt,prev?.play||0,prev,!playing);
}
paintGravity();
function setScenery(name){
 ground.setScenery(name);scenery=name;audioMix.mix(sound,playing,name==='moon');
 const moon=name==='moon', btn=$('scenery'), target=moon?'Park':'Moon';
 btn.title='Switch to '+target+' (L)';
 btn.setAttribute('aria-description',btn.title);
 btn.setAttribute('aria-pressed',String(moon));
 btn.firstElementChild.innerHTML=icon(moon?'park':'moon');
 btn.querySelector('.sceneLabel').textContent=target;
 document.body.dataset.scenery=name;paintGravity();
 try{localStorage.setItem('touchline.scenery',name)}catch{}
}
$('scenery').onclick=()=>{
 if(!ready||pendingGravity!==null||ground.ballControl.active||pendingPlacement!==null)return;
 settings(false);
 const next=scenery==='moon'?'park':'moon',lunar=next==='moon'&&moonPreference;
 if(!done&&lunar!==lunarGravity){changeGravity(lunar,next);return}
 lunarGravity=lunar;setScenery(next);showFixture();describeLab();syncLocation();
};
if(scenery==='park'&&params.get('gravity')==='moon')syncLocation();
$('play').onclick=()=>pause(!playing);
$('reset').onclick=()=>kickoff();
const cameras=['follow','wide','overhead'];
$('camera').onclick=()=>{
 if(!ground)return;
 const next=cameras[(cameras.indexOf(ground.view)+1)%3];
 ground.setView(next); const caption=next[0].toUpperCase()+next.slice(1);
 $('camera').querySelector('.caption').textContent=caption;status(caption+' camera',950);
};
$('routes').onclick=()=>{
 if(!ground)return;
 ground.overlay=!ground.overlay;$('routes').setAttribute('aria-pressed',String(ground.overlay));
 $('legend').hidden=!ground.overlay;
};
$('speed').onclick=()=>{
 const speeds=[1,.5,.25,2];speed=speeds[(speeds.indexOf(speed)+1)%4];updateGuide();
 $('speed').textContent=speed+'×';send({type:'speed',speed});
};
$('audio').onclick=async()=>{
 try{
  await audioMix.unlock();sound=!sound;
  $('audio').innerHTML=icon(sound?'sound':'mute');$('audio').setAttribute('aria-label',sound?'Mute sound':'Enable sound');
  $('audio').setAttribute('aria-pressed',String(sound));audioMix.mix(sound,playing,scenery==='moon');
 }catch{status('Sound unavailable on this device')}
};
if(!document.fullscreenEnabled)$('expand').hidden=true;
$('expand').onclick=()=>document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen().catch(()=>status('Fullscreen unavailable'));
document.addEventListener('fullscreenchange',()=>{$('expand').innerHTML=icon(document.fullscreenElement?'restore':'maximize');$('expand').setAttribute('aria-label',document.fullscreenElement?'Exit fullscreen':'Enter fullscreen')});
function settings(open,labView=false){
 $('settings').hidden=!open;$('engine').setAttribute('aria-expanded',String(open));
 if(open){
   $('style').value=style;describeStyle();$('seed').value=String(seed);$('mode').value=mode;
   controls();fillLab(lab);settingsView(labView&&mode==='local');explain();$('settings').scrollTop=0;
 }
}
$('engine').onclick=()=>settings($('settings').hidden);
function prepareCage(){
 if(!cage&&!ground.contextLost){
   try{cage=buildCage(ground)}catch(e){
     if(!ground.renderer.getContext().isContextLost())throw e;
   }
 }
 return cage;
}
function enterCage(){
 if(inCage||!ready||pendingGravity!==null||pendingPlacement!==null||ground.ballControl.active)return;
 if(!prepareCage())return;
 settings(false);
 resumeAfterCage=playing&&!done;
 if(resumeAfterCage)pause(false);
 cageTime=0;inCage=true;document.body.dataset.cage='true';$('fightHud').hidden=false;
 $('pitch').style.pointerEvents='none';$('leaveCage').focus({preventScroll:true});
}
function leaveCage(){
 if(!inCage)return;
 inCage=false;document.body.dataset.cage='false';$('fightHud').hidden=true;$('pitch').style.pointerEvents='';
 ground.cut=true;
 if(resumeAfterCage&&!done)pause(true);
 $('engine').focus({preventScroll:true});
}
$('cage').onclick=enterCage;$('leaveCage').onclick=leaveCage;
document.addEventListener('pointerdown',e=>{if(!e.target.closest('.right'))settings(false)});
$('about').onclick=()=>{settings(false);$('info').showModal()};
$('dismiss').onclick=()=>$('info').close();
$('kickoff').onclick=()=>{
 const newMode=$('mode').value;seed=Number($('seed').value);
 if(newMode==='host'&&[701,702,703,704,2620].includes(seed))seed=43;
 size=newMode==='host'?1:+$('teamSize').value;
 props=newMode==='local'&&$('playground').checked;
 style=$('style').value;
 lab=newMode==='host'?classic:draft();
 showFixture();syncLocation();
 const next=new URL(location.href);
 writeLineup(next.searchParams,lab);
 next.searchParams.set('seed',seed);
 if(style==='auto')next.searchParams.delete('style');else next.searchParams.set('style',style);
 try{history.replaceState(history.state,'',next)}catch{}
 settings(false);
 if(newMode!==mode){
  const url=new URL(location.href);url.searchParams.set('mode',newMode);url.searchParams.set('seed',seed);location.href=url.href;
 }else kickoff();
};
document.addEventListener('keydown',e=>{
 if(!ground)return;
 if(inCage){
   if(e.key==='Escape'||e.key.toLowerCase()==='x'){e.preventDefault();leaveCage()}
   return;
 }
 if(e.key==='Escape'){settings(false);showTray(false)}
 if((e.target.closest('#playTools,#propTray')&&e.key.toLowerCase()!=='p')||e.target.tagName==='SELECT')return;
 if((e.target===$('radio')||e.target.closest('#settings,#matchup'))&&(e.key===' '||e.key==='Enter'))return;
 if(e.repeat||e.metaKey||e.altKey||e.ctrlKey||$('info').open||/INPUT|SELECT/.test(e.target.tagName))return;
 if(e.key==='Escape'&&ground.ballControl.active){ground.ballControl.clear();ground.ballControl.end(null);return}
 if(ground.ballControl.active)return;
 const key={h:'headcams','1':'orangeCam','2':'blueCam',' ':'play',r:'reset',c:'camera',d:'routes',p:'posePlan',m:'audio',l:'scenery',g:'gravity',b:'boosters',x:'cage',f:'expand'}[e.key.toLowerCase()];
 if(key){e.preventDefault();$(key).click()}
});
document.addEventListener('visibilitychange',()=>{
 if(!ready||done||inCage)return;
 if(document.hidden&&ground.ballControl.active){
   pausedByTab=wasPlaying;wasPlaying=false;
   ground.ballControl.clear();ground.ballControl.end(null);
 }else if(document.hidden&&playing){pausedByTab=true;pause(false)}
 else if(!document.hidden&&pausedByTab){pausedByTab=false;pause(true)}
});
let loaded=0;
async function asset(name){
 let stream;
 if(embedded){
   const tag=$('file-'+name),data=tag.textContent;
   const bytes=typeof Uint8Array.fromBase64==='function'?Uint8Array.fromBase64(data):Uint8Array.from(atob(data),s=>s.charCodeAt(0));
   tag.remove();stream=new Blob([bytes]).stream();
 }else{
   const response=await (window.touchlineAssets?.[name]??fetch('./'+name+'.bin'));
   if(!response.ok)throw Error('Asset unavailable: '+name+' ('+response.status+')');
   stream=response.body;
 }
 const buf=await new Response(stream.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
 loaded++;$('progress').textContent=loaded===9?'Starting the motion tracker':(mode==='host'?'Connecting to your Mac':'Loading simulation · '+loaded+' of 9');
 return buf;
}
// Safari can return an already-lost context during renderer construction.
// The normal restore handler is installed only after Three has read the
// device limits. Retry that specific failure once, before any input or
// game state is attached to the canvas, with a smaller initial allocation.
async function startPitch(canvas){
 try{return new Ground(canvas)}
 catch(error){
   const gl=canvas.getContext('webgl2');
   if(gl&&!gl.isContextLost())throw error;
   $('phase').textContent='Retrying graphics';
   // Let the original page finish transferring its models before asking
   // for a new GPU surface. Keep the original clock and the loaded worker.
   await new Promise(done=>setTimeout(done,1250));
   const next=canvas.cloneNode(false);
   next.width=next.height=32;
   canvas.replaceWith(next);
   const fresh=next.getContext('webgl2',{alpha:false,antialias:false});
   if(fresh&&!fresh.isContextLost()){
     fresh.clear(fresh.COLOR_BUFFER_BIT);
     await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
   }
   if(!fresh||fresh.isContextLost()||!fresh.getShaderPrecisionFormat(fresh.VERTEX_SHADER,fresh.HIGH_FLOAT))
     throw Error('Graphics are unavailable. Close unused 3D tabs and try again.');
   return new Ground(next,{antialias:false});
 }
}
async function boot(){
 // Start transfers and decoding before GPU initialization. The worker can
 // compile physics, load the policy and warm inference as the field builds.
 const assets={};
 for(const name of (mode==='host'?['arena']:['worker','mujoco','ort','tracker','getup','arena','match','ball','pitch','gait'])){
   assets[name]=asset(name);
 }
 // Start the worker and fetch the arena in parallel. Allocate the WebGL
 // framebuffer only when the scene bytes are ready to use it.
 const stadium=assets.arena.then(async bytes=>{
   ground=await startPitch($('pitch'));bindBall();
   ground.sidePlan=params.get('view')==='side';
   Object.assign(ground,views());
   if(mode==='local')cancelDrag=bindPlayground(ground,$('pitch'),cmd=>send({...cmd,generation:gen}),
     throwing=>ready&&!inCage&&!done&&prev&&prev.play!==goalPlay&&!pendingPlacement&&(playing||throwing),status);
   return ground.load(bytes);
 }).then(()=>{
   setScenery(scenery);requestAnimationFrame(animate);
   $('phase').textContent='Starting the match';
   // Build the bonus scene while the policy is loading, not on the first tap.
   const warmBonus=()=>{
     if('requestIdleCallback' in window)requestIdleCallback(prepareCage,{timeout:650});
     else setTimeout(prepareCage,60);
   };
   if(mobile)setTimeout(warmBonus,3200);else warmBonus();
 });
 if(mode==='host'){
   await stadium;
   engine=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+'/live');
   engine.onmessage=e=>handle(JSON.parse(e.data));
   engine.onerror=()=>fail(Error('Unable to connect to the Mac. Check the host terminal.'));
   engine.onclose=()=>{if(!done)fail(Error('Stream closed. Reopen the link from the host terminal.'))};
 }else{
   const data={};
   const workerBoot=async()=>{
     const src=URL.createObjectURL(new Blob([await assets.worker],{type:'text/javascript'}));
     engine=new Worker(src);
     engine.onmessage=e=>{
       if(e.data.type==='ready'){
         URL.revokeObjectURL(src);
         stadium.then(()=>handle(e.data)).catch(fail);
       }else handle(e.data);
     };
     engine.onerror=e=>fail(Error(e.message||'The simulation worker could not start.'));
     await Promise.all(['match','ball','pitch','gait','mujoco','tracker','getup','ort'].map(async name=>data[name]=await assets[name]));
     const transfer=Object.values(data);data.mobile=mobile;data.size=size;data.props=props;
     engine.postMessage({type:'boot',data},transfer);
   };
   await Promise.all([stadium,workerBoot(),...Object.values(assets)]);
 }
}
boot().catch(fail);
