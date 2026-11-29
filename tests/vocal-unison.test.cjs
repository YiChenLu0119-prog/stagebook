const assert=require('node:assert/strict');
const vm=require('node:vm');
const {createApp}=require('./app-harness.cjs');

const h=createApp(),read=code=>vm.runInContext(code,h.ctx),node=id=>h.$('#'+id);
node('vocalScore').querySelectorAll=()=>[];
node('vocalPassageList').querySelectorAll=()=>[];
const note=(id,midi=60)=>({id,start:0,duration:.5,midi,syllable:'la',bar:1,beats:1});
const clip={
 id:'voices',title:'Unison',measure:'Bar 1',memo:'',offset:null,timebase:'relative',sourceURL:null,
 bars:[{number:1,start:0}],parts:[
  {id:'tenor',role:'Tenor',notes:[note('tenor-note')]},
  {id:'baritone',role:'Baritone',notes:[note('baritone-note')]},
  {id:'octave',role:'Octave',notes:[note('octave-note',48)]},
  {id:'rhythm',role:'Rhythm',notes:[{...note('rhythm-note'),duration:1}]},
  {id:'words',role:'Words',notes:[{...note('words-note'),syllable:'lo'}]},
  {id:'empty-a',role:'Empty A',notes:[]},{id:'empty-b',role:'Empty B',notes:[]}
 ]
};
h.api.state().lib.shows[0].songs[0].vocalPractice={version:1,clips:[clip]};
const original=JSON.stringify(clip);
assert.equal(read('vocalPartGroups(vocalClip()).length'),6,'Only the two exact unison parts are grouped');
assert.equal(JSON.stringify(clip),original,'Grouping preserves imported source parts and note IDs');
assert.equal(read('vocalPartGroups(vocalClip())[0].voices.length'),2);
assert.match(read('vocalPartGroups(vocalClip())[0].role'),/Tenor.*Baritone/);
read("vocalPartId='baritone'");
assert.equal(read('vocalParts(vocalClip()).length'),1);
assert.equal(read('vocalParts(vocalClip())[0].id'),'tenor','An existing alias selects its shared line');
read('renderVocalPractice()');
assert.equal(read('vocalPartId'),'tenor');
assert.equal((node('vocalPractice').innerHTML.match(/value="baritone"/g)||[]).length,0,'The dropdown only shows the shared entry');

function edit(midi,scope=''){
 read("editVocalNote('tenor','tenor-note')");
 node('vocalMidi').valueAsNumber=midi;
 node('vocalSyllable').value='la';
 node('vocalBeats').value='1';
 node('vocalEditScope').value=scope;
 node('saveVocalNote').onclick();
}
edit(62);
assert.deepEqual(Array.from(read('vocalClip().parts.slice(0,2).map(part=>part.notes[0].midi)')),[62,62],'A grouped edit updates both original voices');
h.api.undo();
assert.deepEqual(Array.from(read('vocalClip().parts.slice(0,2).map(part=>part.notes[0].midi)')),[60,60],'Undo restores both source notes');
edit(64,'baritone');
assert.deepEqual(Array.from(read('vocalClip().parts.slice(0,2).map(part=>part.notes[0].midi)')),[60,64],'One original voice can be corrected independently');
assert.equal(read('vocalPartGroups(vocalClip()).length'),7,'A changed harmony separates from the unison group');
h.api.undo();

read("vocalPartId='';vocalRun=buildVocalRun(vocalRangeUnits(song().vocalPractice.clips,'relative'),{clip:vocalClip(),at:0,partId:''})");
const rangePart=read('vocalParts(vocalClip())[0]');
h.ctx.rangePartId=rangePart.id;
h.ctx.rangeNoteId=rangePart.notes[0].id;
read('editVocalNote(rangePartId,rangeNoteId)');
node('vocalMidi').valueAsNumber=65;
node('vocalSyllable').value='la';
node('vocalBeats').value='1';
node('vocalEditScope').value='';
node('saveVocalNote').onclick();
assert.deepEqual(Array.from(read('song().vocalPractice.clips[0].parts.slice(0,2).map(part=>part.notes[0].midi)')),[65,65],'Editing a combined range reaches the grouped original notes');
assert.equal(read('vocalParts(vocalClip())[0].notes[0].midi'),65,'The range is rebuilt after the edit');
h.api.undo();
read('renderVocalPractice()');
assert.equal(read('vocalParts(vocalClip())[0].notes[0].midi'),60,'Undo refreshes the combined range from restored source clips');
const partial=createApp();
const partialRead=code=>vm.runInContext(code,partial.ctx);
const partialNode=id=>partial.$('#'+id);
partialNode('vocalScore').querySelectorAll=()=>[];
partialNode('vocalPassageList').querySelectorAll=()=>[];
partial.api.state().lib.shows[0].songs[0].vocalPractice={version:1,clips:[{
 ...clip,id:'partial',bars:[{number:1,start:0},{number:2,start:1}],
 sections:[{bar:1,title:'Unison opening'},{bar:2,title:'Separate harmony'}],
 parts:[
  {id:'tenor',role:'Tenor',notes:[note('tenor-one'),{...note('tenor-two',62),start:1,bar:2}]},
  {id:'baritone',role:'Baritone',notes:[note('baritone-one'),{...note('baritone-two',64),start:1,bar:2}]}
 ]
}]};
assert.equal(partialRead('vocalPartGroups(vocalClip()).length'),2,'The full source has separate harmony parts');
partialRead("vocalRun=buildVocalRun(vocalRangeUnits(song().vocalPractice.clips,'relative').slice(0,1),{clip:vocalClip(),at:0,partId:''})");
assert.equal(partialRead('vocalPartGroups(vocalClip()).length'),1,'The chosen range shares one unison line');
function editPartial(scope){
 partialRead('editVocalNote(vocalClip().parts[0].id,vocalClip().parts[0].notes[0].id)');
 assert.match(partialNode('dialogBody').innerHTML,/id="vocalEditScope"/,'The displayed range group offers the edit scope');
 partialNode('vocalMidi').valueAsNumber=65;
 partialNode('vocalSyllable').value='la';
 partialNode('vocalBeats').value='1';
 partialNode('vocalEditScope').value=scope;
 partialNode('saveVocalNote').onclick();
}
editPartial('');
assert.deepEqual(Array.from(partialRead('song().vocalPractice.clips[0].parts.map(part=>part.notes[0].midi)')),[65,65],'A range-only unison updates all mapped source notes');
assert.deepEqual(Array.from(partialRead('song().vocalPractice.clips[0].parts.map(part=>part.notes[1].midi)')),[62,64],'Later divergent harmony stays intact');
partial.api.undo();
partialRead('renderVocalPractice()');
editPartial('range-part-2');
assert.deepEqual(Array.from(partialRead('song().vocalPractice.clips[0].parts.map(part=>part.notes[0].midi)')),[60,65],'The range edit can target just the second original voice');
console.log('PASS: exact unison grouping, octave/rhythm/word distinctions, aliases, grouped and individual edits, Undo, and range source editing');
