#!/usr/bin/env python3
import json,pathlib,shutil,zipfile
ROOT=pathlib.Path(__file__).resolve().parent
def schema():
    ref=lambda name:{'$ref':'#/$defs/'+name}
    arr=lambda val:{'type':'array','items':val}
    obj=lambda properties,required=[]:{'type':'object','properties':properties,'required':required}
    string={'type':'string'};num={'type':'number'};nonneg={'type':'number','minimum':0};notes={'notes':string}
    defs={};defs['xy']=obj({'x':num,'y':num},['x','y']);defs['point']=obj({'x':num,'y':num,'c1':ref('xy'),'c2':ref('xy')},['x','y']);defs['point']['dependentRequired']={'c1':['c2'],'c2':['c1']}
    defs['path']=dict(type='array',items=ref('point'),minItems=2)
    defs['entity']=obj({'id':string,'name':string,'label':string,'color':{'type':'string','pattern':'^#[0-9a-fA-F]{6}$'},'propKind':{'enum':['set','hand']},'shape':{'enum':['rect','circle','chair','platform']},'width':{'type':'number','minimum':1,'maximum':200},'height':{'type':'number','minimum':1,'maximum':200},'angle':num,'locked':{'type':'boolean'},'icon':{'type':'string','maxLength':12},**notes},['id','name','label','color'])
    defs['area']=obj({'id':string,'name':string,'points':ref('path'),**notes},['id','name','points'])
    defs['anchor']=obj({'id':string,'name':string,'x':num,'y':num,'kind':{'enum':['gate','mark']},**notes},['id','name','x','y'])
    defs['stage']=obj({'audience':{'enum':['north','south','east','west']},'physicalWidthM':{'type':'number','minimum':2,'maximum':100},'boundary':{'type':'array','minItems':3,'items':ref('point')},'backstage':arr(ref('area')),'walls':arr(ref('area')),'anchors':arr(ref('anchor')),**notes},['boundary','backstage','walls','anchors','audience'])
    defs['move']=obj({'id':string,'entityId':string,'points':ref('path'),'gateId':string,'startOffset':nonneg,'duration':nonneg,'facing':{'type':['number','null']},**notes},['id','entityId','points'])
    defs['attachment']=obj({'id':string,'name':string,'type':{'enum':['image','video']},'file':string,'mimeType':{'enum':['image/jpeg','image/png','image/webp','video/mp4','video/webm']},'width':{'type':'integer','minimum':1,'maximum':1280},'height':{'type':'integer','minimum':1,'maximum':1280},'bytes':nonneg,'duration':{'type':'number','minimum':0,'maximum':120}},['id','name','type','file','mimeType','width','height','bytes'])
    defs['attachment']['anyOf']=[{'properties':{'width':{'maximum':1280},'height':{'maximum':720}}},{'properties':{'width':{'maximum':720},'height':{'maximum':1280}}}]
    defs['attachment']['allOf']=[{'if':{'properties':{'type':{'const':'video'}}},'then':{'required':['duration'],'properties':{'mimeType':{'enum':['video/mp4','video/webm']}}},'else':{'properties':{'mimeType':{'enum':['image/jpeg','image/png','image/webp']}}}}]
    defs['rehearsalVideo']=obj({'name':string,'file':string,'mimeType':{'enum':['video/mp4','video/webm','video/quicktime']},'width':{'type':'integer','minimum':1,'maximum':1920},'height':{'type':'integer','minimum':1,'maximum':1920},'bytes':{'type':'integer','minimum':1},'duration':{'type':'number','exclusiveMinimum':0},'syncOffset':{'type':'number','minimum':-3600,'maximum':3600}},['name','file','mimeType','width','height','bytes','duration'])
    defs['rehearsalVideo']['anyOf']=[{'properties':{'width':{'maximum':1920},'height':{'maximum':1080}}},{'properties':{'width':{'maximum':1080},'height':{'maximum':1920}}}]
    defs['cue']=obj({'id':string,'title':string,'at':nonneg,'duration':nonneg,'stopAfter':{'type':'boolean'},'moves':arr(ref('move')),'attachments':arr(ref('attachment')),**notes},['id','title','at','duration','moves'])
    defs['lyric']=obj({'id':string,'start':nonneg,'end':nonneg,'text':string,'speakerIds':arr(string),**notes},['id','start','end','text'])
    nullable={'type':['number','null'],'minimum':0}
    defs['annotation']=obj({'id':string,'title':string,'start':nullable,'end':nullable,'entityIds':arr(string),**notes},['id','title','entityIds','notes'])
    defs['lightingDesk']=obj({'sceneId':string,'name':string,'action':{'enum':['up','fade','snap','down','blackout','follow']},'fadeMs':{'type':'number','minimum':0,'maximum':60000},'color':{'type':'string','pattern':'^#[0-9a-fA-F]{6}$'},'colorName':string,'zones':arr({'enum':['BL','BC','BR','FL','FC','FR']}),'foh':{'type':'number','minimum':0,'maximum':100},'wash':{'type':'number','minimum':0,'maximum':100},'spot':{'type':'number','minimum':0,'maximum':100},'spotTarget':{'enum':['off','BL','BC','BR','FL','FC','FR','actor']},'actorId':{'type':['string','null']},'fader':string,'note':string})
    defs['lightingScene']=obj({'id':dict(type='string',minLength=1),'name':dict(type='string',minLength=1),**defs['lightingDesk']['properties']},['id','name'])
    defs['lightingCue']=obj({'id':dict(type='string',minLength=1),'at':dict(type='number',minimum=0,maximum=86400),'text':dict(type='string',minLength=1),'lyricId':dict(type='string',minLength=1),'sketches':arr(ref('lightingStroke')),'desk':ref('lightingDesk')},['id','at','text'])
    defs['lightingStroke']=obj({'color':{'type':'string','pattern':'^#[0-9a-fA-F]{6}$'},'points':dict(type='array',items=ref('xy'),minItems=1)},['color','points'])
    defs['actorState']=obj({'id':dict(type='string',minLength=1),'actorId':dict(type='string',minLength=1),'at':{'type':'number','minimum':0,'maximum':86400},'pose':{'enum':['standing','seated','kneeling','lying']}},['id','actorId','at','pose'])
    defs['stemTrack']=obj({'file':string,'originalName':string},['file'])
    defs['stemMixTrack']=obj({'level':{'type':'number','minimum':0,'maximum':1},'muted':{'type':'boolean'},'solo':{'type':'boolean'}})
    defs['stemMix']=obj({'source':{'enum':['auto','original','stems']},'master':{'type':'boolean'},'volume':{'type':'number','minimum':0,'maximum':1},'tracks':obj({'lead':ref('stemMixTrack'),'harmony':ref('stemMixTrack'),'instrumental':ref('stemMixTrack')})})
    defs['partnerLink']=obj({'id':string,'type':{'enum':['hold','hug','spin']},'a':string,'b':string,'start':nonneg,'end':nullable,'pivot':{'enum':['a','b','mid']},'turns':{'type':'number','minimum':-20,'maximum':20},**notes},['id','type','a','b','start'])
    defs['stageEffect']=obj({'id':string,'kind':{'enum':['hit','dance','turn']},'start':nonneg,'end':nullable,'entityIds':arr(string),'beats':arr(nonneg),'facing':{'type':['number','null']},'turns':{'type':['number','null'],'minimum':-20,'maximum':20},'clearFacing':{'type':'boolean'},'strength':{'enum':['normal','big']},'label':string},['id','kind','start'])
    defs['propEvent']=obj({'id':string,'propId':string,'at':{'type':'number','minimum':0,'maximum':86400},'action':{'enum':['carry','pass','place','hide']},'actorId':{'type':['string','null']},'fromActorId':{'type':['string','null']},'onPropId':{'type':['string','null']},'duration':{'type':['number','null'],'minimum':0,'maximum':600},'x':{'type':['number','null']},'y':{'type':['number','null']},**notes},['id','propId','at','action'])
    defs['song']=obj({'id':string,'title':string,'mode':{'enum':['steps','timed']},'audio':{'oneOf':[{'type':'null'},obj({'file':string,'originalName':string},['file'])]},'stems':obj({'lead':{'oneOf':[{'type':'null'},ref('stemTrack')]},'harmony':{'oneOf':[{'type':'null'},ref('stemTrack')]},'instrumental':{'oneOf':[{'type':'null'},ref('stemTrack')]}}),'stemMix':ref('stemMix'),'rehearsalVideo':ref('rehearsalVideo'),'lightingCues':arr(ref('lightingCue')),'lightingSketches':arr(ref('lightingStroke')),'initialFacing':{'type':'object','additionalProperties':num},'partnerLinks':arr(ref('partnerLink')),'stageEffects':arr(ref('stageEffect')),'propEvents':arr(ref('propEvent')),'actorStates':arr(ref('actorState')),'duration':nullable,'castIds':arr(string),'propIds':arr(string),'initial':{'type':'object','additionalProperties':ref('xy')},'cues':arr(ref('cue')),'lyrics':arr(ref('lyric')),'annotations':arr(ref('annotation')),**notes},['id','title','mode','castIds','propIds','initial','cues','lyrics','annotations'])
    vocal_id={'type':'string','pattern':'^[A-Za-z0-9_-]{1,96}$'}
    short=lambda size:{'type':'string','maxLength':size}
    defs['vocalNote']=obj({'id':vocal_id,'start':{'type':'number','minimum':0,'maximum':86400},'duration':{'type':'number','minimum':.015,'maximum':86400},'midi':{'type':'integer','minimum':0,'maximum':127},'syllable':short(80)},['id','start','duration','midi','syllable'])
    bar={'type':'integer','minimum':1,'maximum':999}
    defs['vocalNote']['properties'].update({'bar':bar,'beats':{'enum':[.125,.25,.375,.5,.75,1,1.5,2,3,4,6]}})
    defs['vocalBar']=obj({'number':bar,'start':{'type':'number','minimum':0,'maximum':86400}},['number','start'])
    defs['vocalSection']=obj({'bar':bar,'title':short(200)},['bar','title'])
    defs['vocalPart']=obj({'id':vocal_id,'role':short(200),'notes':{**arr(ref('vocalNote')),'maxItems':2200}},['id','role','notes'])
    defs['vocalClip']=obj({'id':vocal_id,'title':short(200),'measure':short(200),'memo':short(5000),'offset':nullable,'timebase':{'enum':['recording','relative']},'sourceURL':{'type':['string','null'],'pattern':'^https://','maxLength':1000},'parts':{**arr(ref('vocalPart')),'maxItems':64}},['id','title','measure','memo','offset','timebase','sourceURL','parts'])
    defs['vocalClip']['properties'].update({'bars':{**arr(ref('vocalBar')),'maxItems':999},'sections':{**arr(ref('vocalSection')),'maxItems':999}})
    defs['vocalClip']['allOf']=[{'if':{'properties':{'timebase':{'const':'recording'}}},'then':{'properties':{'offset':{'type':'number','minimum':0,'maximum':86400}}},'else':{'properties':{'offset':{'type':'null'}}}}]
    defs['song']['properties']['vocalPractice']=obj({'version':{'const':1},'clips':{**arr(ref('vocalClip')),'maxItems':300}},['version','clips'])
    defs['show']=obj({'id':string,'title':string,'stage':ref('stage'),'pauseAtSteps':{'type':'boolean'},'lightingScenes':{**arr(ref('lightingScene')),'maxItems':32},'actors':arr(ref('entity')),'props':arr(ref('entity')),'songs':arr(obj({'id':string,'title':string,'path':string},['id','path'])),**notes},['id','title','stage','actors','props','songs'])
    defs['handoff']=obj({k:string for k in ['id','label','createdAt','summary','fingerprint']},['id','label','createdAt','summary','fingerprint'])
    defs['rehearsalRef']=obj({'id':string,'songId':{'type':['string','null']},'sourceType':{'enum':['show','stage','song','entity','cue','move','lyric','annotation','anchor','wall','backstage']},'sourceId':string,'cueId':string,'status':{'enum':['discussion','decided','checked']},'checkedFingerprint':string},['id','sourceType','sourceId','status'])
    defs['show']['properties'].update({'handoff':ref('handoff'),'rehearsalList':arr(ref('rehearsalRef'))})
    defs['embeddedShow']=obj({**defs['show']['properties'],'songs':arr(ref('song'))},defs['show']['required'])
    defs['embeddedShow']['properties']['versions']=False
    defs['showVersion']=obj({'id':string,'label':string,'createdAt':string,'summary':string,'snapshot':ref('embeddedShow'),'missingAudio':arr(string),'missingMedia':arr(string)},['id','label','createdAt','summary','snapshot'])
    defs['show']['properties']['versions']=arr(ref('showVersion'))
    defs['manifest']=obj({'format':{'const':'stagebook-library'},'version':{'const':1},'workspace':obj({'showId':string,'songId':string},['showId','songId']),'shows':arr(obj({'id':string,'path':string},['id','path']))},['format','version','shows'])
    return {'$schema':'https://json-schema.org/draft/2020-12/schema','title':'Stagebook v1 files','oneOf':[ref('manifest'),ref('show'),ref('song')],'$defs':defs}
def main():
    out=ROOT/'dist';out.mkdir(exist_ok=True);data=json.loads((ROOT/'demo.json').read_text());sc=schema();(ROOT/'schema.json').write_text(json.dumps(sc,ensure_ascii=False,indent=2)+'\n')
    locales={lang:json.loads((ROOT/'src/locales'/f'{lang}.json').read_text()) for lang in ['en','zh-TW','es','ja']}
    i18n=(ROOT/'src/i18n.js').read_text().replace('/*__LOCALES__*/{}',json.dumps(locales,ensure_ascii=False).replace('</','<\\/'))
    payload={'appVersion':(ROOT/'VERSION').read_text().strip(),'demo':data,'guide':(ROOT/'AI-GUIDE.md').read_text(),'entry':(ROOT/'AI-ENTRY.txt').read_text(),'schema':sc,'validator':(ROOT/'validate.py').read_text(),'readme':(ROOT/'使用说明.txt').read_text(),'readmes':{lang:(ROOT/'src/locales'/f'help.{lang}.txt').read_text() for lang in ['zh-CN','en','zh-TW','es','ja']},'guides':{'en':(ROOT/'src/locales/ai-guide.en.md').read_text()}}
    html=(ROOT/'src/index.html').read_text().replace('/*__CSS__*/',(ROOT/'src/style.css').read_text()+'\n'+(ROOT/'src/design.css').read_text()+'\n'+(ROOT/'src/practice.css').read_text()+'\n'+(ROOT/'src/reminder.css').read_text()+'\n'+(ROOT/'src/alignment.css').read_text()+'\n'+(ROOT/'src/operations.css').read_text()+'\n'+(ROOT/'src/workspace-memory.css').read_text()+'\n'+(ROOT/'src/workspace-redesign.css').read_text()+'\n'+(ROOT/'src/practice-redesign.css').read_text()+'\n'+(ROOT/'src/inspector-redesign.css').read_text()+'\n'+(ROOT/'src/tutorial.css').read_text()+'\n'+(ROOT/'src/control-coaching.css').read_text()+'\n'+(ROOT/'src/stage-suite.css').read_text()).replace('/*__CORE__*/',i18n+'\n'+(ROOT/'src/core.js').read_text()).replace('/*__PAYLOAD__*/','const PAYLOAD='+json.dumps(payload,ensure_ascii=False).replace('</','<\\/')+';').replace('/*__APP__*/',('\n'.join((ROOT/'src'/name).read_text() for name in ['app.js','presentation.js','audio.js','mixer.js','human.js','timeline.js','editing.js','choreo.js','props.js','stage-polish.js','lighting-desk.js','stage-extras.js','lyrics.js','practice.js','vocal.js','vocal-notation.js','vocal-range.js','media.js','song-video.js','reminder.js','reminder-timeline.js','show-mode.js','video-export.js','rehearsal.js','appearance.js','onboarding.js','faq.js','alignment.js','operations.js','workspace-memory.js','control-coaching.js','desktop-bridge.js','storage-manager.js','qr.js','lan-sync.js','updater.js','io.js'])).replace('</script','<\\/script'))
    license_text=(ROOT/'LICENSE').read_text()
    assert '-->' not in license_text
    html=html.replace('</head>','\n<!-- Stagebook — SPDX-License-Identifier: GPL-3.0-only\nCorresponding source: Stagebook-v'+payload['appVersion']+'-source.zip, distributed alongside this app.\n'+license_text+'\n-->\n</head>',1)
    (out/'index.html').write_text(html);(out/'走台本.html').write_text(html);(out/'Stagebook.html').write_text(html)
    for name in ['AI-GUIDE.md','schema.json','validate.py','使用说明.txt','LICENSE']:shutil.copyfile(ROOT/name,out/name)
    (out/'AGENTS.md').write_text(payload['entry'])
    refs=[]
    for show in data['shows']:
        s=dict(show);s['songs']=[];base=out/'shows'/show['id'];base.mkdir(parents=True,exist_ok=True)
        for song in show['songs']:
            folder=base/'songs'/song['id'];folder.mkdir(parents=True,exist_ok=True);(folder/'song.json').write_text(json.dumps(song,ensure_ascii=False,indent=2)+'\n');s['songs'].append({'id':song['id'],'title':song['title'],'path':f"songs/{song['id']}/song.json"})
        (base/'show.json').write_text(json.dumps(s,ensure_ascii=False,indent=2)+'\n');refs.append({'id':show['id'],'path':f"shows/{show['id']}/show.json"})
    (out/'manifest.json').write_text(json.dumps({'format':'stagebook-library','version':1,'shows':refs},ensure_ascii=False,indent=2)+'\n')
    with zipfile.ZipFile(ROOT/'Stagebook-dev-bundle.zip','w',zipfile.ZIP_DEFLATED)as z:
        for p in out.rglob('*'):
            if p.is_file() and (str(p.relative_to(out)) in {'index.html','manifest.json','AI-GUIDE.md','AGENTS.md','schema.json','validate.py','使用说明.txt','LICENSE'} or p.relative_to(out).parts[0]=='shows'):z.write(p,'走台本/'+str(p.relative_to(out)))
    print('Built',out/'index.html',len(html.encode()),'bytes')
if __name__=='__main__':main()
