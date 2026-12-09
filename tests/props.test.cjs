const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm'),{execFileSync}=require('node:child_process');
const C=require('../src/core.js'),{createApp}=require('./app-harness.cjs');

(async()=>{
 // 1. Core prop state engine: set prop rotation, handheld carry/pass/on-table/hide
 const show=C.newShow('Prop Test');show.id='prop-show';
 show.actors=[
  {id:'ham',name:'Hamilton',label:'H',color:'#376f7b',notes:''},
  {id:'burr',name:'Burr',label:'B',color:'#9a5042',notes:''}
 ];
 show.props=[
  {id:'desk',name:'书桌',label:'桌',color:'#8b6343',notes:'',propKind:'set',shape:'rect',width:18,height:9,angle:0,locked:true},
  {id:'letter',name:'信件',label:'信',color:'#c79a43',notes:'',propKind:'hand',icon:'✉'},
  {id:'legacy',name:'Old Lantern',label:'L',color:'#667755',notes:''}
 ];
 const song={
  id:'s1',title:'Scene One',notes:'',mode:'timed',audio:null,duration:20,
  castIds:['ham','burr'],propIds:['desk','letter','legacy'],
  initial:{ham:{x:-15,y:0},burr:{x:15,y:0},desk:{x:0,y:-10},letter:{x:-15,y:0},legacy:{x:20,y:10}},
  lyrics:[],annotations:[],
  cues:[
   {id:'c1',title:'Move Desk & Walk',at:0,duration:10,moves:[
    {id:'m1',entityId:'ham',points:[{x:-15,y:0},{x:-5,y:0}]},
    {id:'m2',entityId:'desk',facing:90,points:[{x:0,y:-10},{x:10,y:-10}]}
   ]}
  ],
  propEvents:[
   {id:'pe1',propId:'letter',at:0,action:'carry',actorId:'ham'},
   {id:'pe2',propId:'letter',at:4,action:'pass',fromActorId:'ham',actorId:'burr',duration:2},
   {id:'pe3',propId:'letter',at:10,action:'place',onPropId:'desk',x:6,y:0},
   {id:'pe4',propId:'letter',at:15,action:'hide'}
  ]
 };
 show.songs=[song];
 assert.doesNotThrow(()=>C.checkStructure({version:1,shows:[show]}),'Valid Prop System v2 show passes checkStructure');
 assert.equal(C.issues(show,song).length,0,'Valid Prop System v2 show has zero issues');
 assert.equal(C.propKind(show.props[0]),'set');
 assert.equal(C.propKind(show.props[1]),'hand');
 assert.equal(C.propKind(show.props[2]),'set','Legacy props default to set kind');

 // Carried at t=2 -> follows Hamilton moving from -15 to -5 over 0..10 (at t=2 -> x=-13)
 const st2=C.propState(show,song,'letter',2);
 assert.equal(st2.state,'carried');assert.equal(st2.carrierId,'ham');
 assert(Math.abs(st2.pos.x-(-13))<.05,'Carried prop follows actor walk');

 // Mid-pass at t=5 (halfway through 4..6) -> passing between Hamilton and Burr with curved lift
 const st5=C.propState(show,song,'letter',5);
 assert.equal(st5.state,'passing');assert.equal(st5.fromActorId,'ham');assert.equal(st5.toActorId,'burr');
 assert(st5.pos.x>-10&&st5.pos.x<15,'Mid-pass x sits between actors');
 assert(Math.abs(st5.pos.y)>1,'Mid-pass has curved arc lift');

 // Post-pass at t=7 -> carried by Burr
 const st7=C.propState(show,song,'letter',7);
 assert.equal(st7.state,'carried');assert.equal(st7.carrierId,'burr');
 assert.equal(C.actorPropsAt(show,song,'burr',7).length,1);
 assert.equal(C.actorPropsAt(show,song,'ham',7).length,0);

 // Placed on rotating+moving desk at t=10 (desk at (10,-10), angle=90°): local (6,0) rotated 90° -> (0,6) => world (10, -4)
 assert.equal(C.propAngle(song,show.props[0],10),90,'Set prop rotates smoothly via move.facing');
 const st10=C.propState(show,song,'letter',10);
 assert.equal(st10.state,'placed');assert.equal(st10.onPropId,'desk');
 assert(Math.abs(st10.pos.x-10)<.05&&Math.abs(st10.pos.y-(-4))<.05,'Prop on rotated desk inherits desk position & rotation');
 assert.equal(C.propsOnSetProp(show,song,'desk',10).length,1);

 // Hidden at t=16
 const st16=C.propState(show,song,'letter',16);
 assert.equal(st16.state,'hidden');assert.equal(st16.pos,null);

 // Invalid propEvents rejection
 const badShow=C.clone(show);
 badShow.songs[0].propEvents.push({id:'bad',propId:'letter',at:2,action:'carry'});
 assert.throws(()=>C.checkStructure({version:1,shows:[badShow]}),'carry without actorId must throw');

 // 2. Portable validate.py check on Prop System v2 package
 const tmpDir=fs.mkdtempSync(path.join(os.tmpdir(),'stagebook-props-'));
 try{
  const showDir=path.join(tmpDir,'shows','prop-show'),songDir=path.join(showDir,'songs','s1');
  fs.mkdirSync(songDir,{recursive:true});
  fs.writeFileSync(path.join(tmpDir,'manifest.json'),JSON.stringify({format:'stagebook-library',version:1,shows:[{id:'prop-show',path:'shows/prop-show/show.json'}]}));
  const showCopy=C.clone(show);showCopy.songs=[{id:'s1',title:'Scene One',path:'songs/s1/song.json'}];
  fs.writeFileSync(path.join(showDir,'show.json'),JSON.stringify(showCopy));
  fs.writeFileSync(path.join(songDir,'song.json'),JSON.stringify(song));
  const out=execFileSync('python3',[path.join(__dirname,'../validate.py'),tmpDir],{encoding:'utf8'});
  assert(out.includes('PASS'),'validate.py accepts Prop System v2 package');
  // Corrupt propEvents onPropId self-reference -> must fail
  const badSong=C.clone(song);badSong.propEvents.push({id:'pe-bad',propId:'letter',at:12,action:'place',onPropId:'letter',x:0,y:0});
  fs.writeFileSync(path.join(songDir,'song.json'),JSON.stringify(badSong));
  let failed=false;
  try{execFileSync('python3',[path.join(__dirname,'../validate.py'),tmpDir],{stdio:'pipe'});}catch{failed=true;}
  assert(failed,'validate.py rejects self-referencing onPropId');
 }finally{fs.rmSync(tmpDir,{recursive:true,force:true});}

 // 3. Full App UI workflow: create Large Set Prop & Handheld Prop, edit, drop-target, timeline, walkthrough, delete cleanup
 const h=createApp();
 const run=expr=>vm.runInContext(expr,h.ctx);
 const curShow=()=>h.api.state().lib.shows[0];
 const curSong=()=>curShow().songs[0];

 // Create a Large Set Prop
 await h.api.action('prop-add-set');
 h.$('#newName').value='Banquet Desk';
 h.$('#propCreateShape').value='rect';
 h.$('#propCreateW').value='20';
 h.$('#propCreateH').value='10';
 h.$('#propCreateLocked').checked=false;
 await h.$('#nameForm').onsubmit({preventDefault(){}});
 const desk=curShow().props[0];
 assert.equal(desk.propKind,'set');assert.equal(desk.width,20);assert.equal(desk.height,10);assert(!desk.locked);
 assert(h.$('#stage').innerHTML.includes(`data-prop-resize="${desk.id}"`),'Selected unlocked set prop renders resize handle');
 assert(h.$('#stage').innerHTML.includes(`data-prop-rotate="${desk.id}"`),'Selected unlocked set prop renders rotate handle');

 // Lock hides handles and blocks drag; Undo restores
 await h.api.action('prop-lock:'+desk.id);
 assert.equal(desk.locked,true);
 assert(!h.$('#stage').innerHTML.includes(`data-prop-resize="${desk.id}"`),'Locked set prop hides resize handle');
 await h.api.action('prop-lock:'+desk.id);
 assert(!desk.locked);

 // Rotate +90° and resize preset
 await h.api.action('prop-rot:'+desk.id+':90');
 assert.equal(C.propAngle(curSong(),desk,run('propEditTime()')),90);
 await h.api.action('prop-size:'+desk.id+':22:10');
 assert.equal(desk.width,22);

 // Create a Handheld Prop assigned to Actor 'a'
 await h.api.action('prop-add-hand');
 h.$('#newName').value='Secret Letter';
 h.$('#propInitCarrier').value='a';
 await h.$('#nameForm').onsubmit({preventDefault(){}});
 const letter=curShow().props[1];
 assert.equal(letter.propKind,'hand');
 assert.equal(curSong().propEvents.length,1);
 assert.equal(curSong().propEvents[0].actorId,'a');
 assert(h.$('#stage').innerHTML.includes(`data-prop-badge="${letter.id}"`),'Handheld prop renders orbiting badge on stage');

 // Drop-target detection: drop near Actor 'b' -> schedules smooth pass!
 const posB=run('viewPosition("b")');
 const dtActor=run(`findPropDropTarget(song(), ${JSON.stringify(letter.id)}, ${JSON.stringify(posB)}, 5, 4)`);
 assert.equal(dtActor.kind,'actor');assert.equal(dtActor.id,'b');
 run(`commitHandPropDrop(${JSON.stringify(letter.id)}, ${JSON.stringify(posB)}, ${JSON.stringify(dtActor)}, 5)`);
 assert.equal(curSong().propEvents.length,2);
 assert.equal(curSong().propEvents[1].action,'pass');
 assert.equal(curSong().propEvents[1].fromActorId,'a');
 assert.equal(curSong().propEvents[1].actorId,'b');

 // Drop onto Desk -> schedules onPropId placement!
 const posDesk=run(`viewPosition(${JSON.stringify(desk.id)})`);
 const dtDesk=run(`findPropDropTarget(song(), ${JSON.stringify(letter.id)}, ${JSON.stringify(posDesk)}, 12, 4)`);
 assert.equal(dtDesk.kind,'set');assert.equal(dtDesk.id,desk.id);
 run(`commitHandPropDrop(${JSON.stringify(letter.id)}, ${JSON.stringify(posDesk)}, ${JSON.stringify(dtDesk)}, 12)`);
 assert.equal(curSong().propEvents[2].action,'place');
 assert.equal(curSong().propEvents[2].onPropId,desk.id);

 // Timeline binds handheld prop chips into actor rows & hides standalone empty handheld row
 h.api.setBottomTab('timeline');h.api.renderAll();
 const tlHTML=h.$('#bottomContent').innerHTML;
 assert(tlHTML.includes(`data-prop-bar="${curSong().propEvents[0].id}"`),'Timeline renders actor-bound handheld prop clip');
 assert(!tlHTML.includes(`data-entity="${letter.id}"`),'Handheld prop does not clutter timeline with a separate empty row');
 assert(tlHTML.includes(`data-entity="${desk.id}"`),'Large set prop retains its timeline row for scene shifts');

 // Walkthrough rehearsal HUD shows held props & upcoming handoff countdown
 h.api.setRehearsal(true);
 run('focusActor="a";');
 h.api.seek(1);
 h.api.renderAll();
 const rehHTML=h.$('#inspector').innerHTML;
 assert(rehHTML.includes('rehearsal-props-card'),'Walkthrough shows actor props card');
 assert(rehHTML.includes('Secret Letter'),'Walkthrough lists carried handheld prop');
 assert(rehHTML.includes('rehearsal-prop-next'),'Walkthrough shows upcoming prop handoff countdown');
 h.api.setRehearsal(false);

 // Actor Inspector shows dual-entry Handheld Props section
 h.api.seek(1);h.api.setInspect('entity','a');h.api.renderAll();
 assert(h.$('#inspector').innerHTML.includes('actor-prop-item'),'Actor inspector renders carried prop card');

 // Deleting an actor cleans up propEvents referencing that actor
 const removing=h.api.action('delete-actor:b');
 await new Promise(r=>setImmediate(r));
 h.$('#confirmContinue').onclick();
 await removing;
 assert(curSong().propEvents.every(ev=>ev.actorId!=='b'&&ev.fromActorId!=='b'),'Deleting actor removes dangling propEvent actor references');
 assert.equal(C.issues(curShow(),curSong()).length,0,'Show stays valid after deleting actor referenced by propEvents');

 // 4. Zero missing translations across all 4 languages
 h.$('#toast').textContent='';
 for(const lang of ['en','zh-TW','es','ja']){
  h.api.setInterfaceLanguage(lang);
  await h.api.action('left-props');
  h.api.setInspect('entity',desk.id);h.api.renderAll();
  h.api.setInspect('entity',letter.id);h.api.renderAll();
  h.api.setInspect('entity','a');h.api.renderAll();
  await h.api.action('prop-add-set');
  h.$('#nameCancel').onclick();
  assert.deepEqual([...h.ctx.StageI18n.missing],[],`Zero missing prop translations in ${lang}`);
 }
 console.log('PASS: Prop System v2 (set props resize/rotate/lock, handheld carry/pass/on-table/hide, drop-targets, actor-bound timeline, walkthrough HUD, validate.py, cleanup, and 4-language i18n)');
})();
