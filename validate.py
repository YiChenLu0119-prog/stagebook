#!/usr/bin/env python3
"""Validate an offline Stagebook library. Python 3.9+, standard library only."""
import argparse, json, math, pathlib, re, sys, datetime

def validate_rehearsal_metadata(show, add, loc):
    def fail(text): add('error',loc,text)
    def strings(obj,keys):return isinstance(obj,dict) and all(isinstance(obj.get(k),str) for k in keys)
    def date(value):
        try: datetime.datetime.fromisoformat(value.replace('Z','+00:00'));return True
        except (ValueError,TypeError,AttributeError):return False
    h=show.get('handoff')
    if h is not None and (not strings(h,['id','label','createdAt','summary','fingerprint']) or not h.get('id') or not h.get('label') or not date(h.get('createdAt'))):fail('Invalid handoff metadata')
    refs=show.get('rehearsalList',[])
    if not isinstance(refs,list):fail('rehearsalList must be an array');refs=[]
    seen=set();sources=set();types={'show','stage','song','entity','cue','move','lyric','annotation','anchor','wall','backstage'}
    for ref in refs:
        if not strings(ref,['id','sourceType','sourceId','status']) or ref.get('sourceType') not in types or ref.get('status') not in {'discussion','decided','checked'} or (ref.get('songId') is not None and not isinstance(ref['songId'],str)) or ('cueId' in ref and not isinstance(ref['cueId'],str)) or ('checkedFingerprint' in ref and not isinstance(ref['checkedFingerprint'],str)):
            fail('Invalid rehearsal note reference');continue
        key=(ref.get('songId'),ref['sourceType'],ref['sourceId'])
        if not ref['id'] or ref['id'] in seen or key in sources:fail('Duplicate rehearsal note ID/source')
        seen.add(ref['id']);sources.add(key)
    versions=show.get('versions',[])
    if not isinstance(versions,list):fail('versions must be an array');return
    seen=set()
    for v in versions:
        if not strings(v,['id','label','createdAt','summary']) or not v.get('id') or v['id'] in seen or not date(v.get('createdAt')) or ('missingAudio' in v and (not isinstance(v['missingAudio'],list) or not all(isinstance(x,str) for x in v['missingAudio']))):fail('Invalid version record');continue
        seen.add(v['id']);snapshot=v.get('snapshot')
        if not isinstance(snapshot,dict) or snapshot.get('id')!=show['id'] or 'versions' in snapshot:fail('A version must contain the same production, without nested versions');continue
        if not all(isinstance(snapshot.get(k),list) for k in ['actors','props','songs']) or not isinstance(snapshot.get('stage'),dict):fail('Invalid version snapshot structure');continue
        stage=snapshot['stage']
        if len(stage.get('boundary',[]))<3 or not all(point(p) for p in stage.get('boundary',[])):fail('Invalid version stage boundary')
        for key in ['anchors','walls','backstage']:
            if not isinstance(stage.get(key),list):fail('Invalid version stage arrays')
        for q in snapshot['songs']:
            if not isinstance(q,dict) or q.get('mode') not in ['steps','timed'] or not all(isinstance(q.get(k),list) for k in ['castIds','propIds','cues','lyrics','annotations']) or not isinstance(q.get('initial'),dict):fail('Invalid version song structure');continue
            if q.get('audio') and not safe_path(q['audio'].get('file')):fail('Invalid version audio path')
            validate_lighting_reminders(q, add, loc+'#'+v['id'])
            validate_vocal_practice(q, add, loc+'#'+v['id'])
            for cue in q['cues']:
                if not isinstance(cue,dict) or not isinstance(cue.get('id'),str) or not isinstance(cue.get('moves'),list):fail('Invalid version step');continue
                for move in cue['moves']:
                    if not isinstance(move,dict) or not isinstance(move.get('id'),str) or not isinstance(move.get('points'),list) or len(move['points'])<2 or not all(point(p) and (('c1' not in p and 'c2' not in p) or point(p.get('c1')) and point(p.get('c2'))) for p in move['points']):fail('Invalid version route')
        validate_rehearsal_metadata(snapshot,add,loc+'#'+v['id'])

def point(p):
    return isinstance(p, dict) and all(isinstance(p.get(k), (int,float)) and not isinstance(p.get(k),bool) and math.isfinite(p[k]) for k in ('x','y'))
def validate_lighting_desk(desk, add, loc):
    if desk is None:
        return
    if not isinstance(desk, dict):
        add('error', loc, 'Invalid lighting desk object')
        return
    if 'action' in desk and desk['action'] not in ('up', 'fade', 'snap', 'down', 'blackout', 'follow'):
        add('error', loc, 'Invalid lighting desk action')
    if 'fadeMs' in desk and (not numeric(desk['fadeMs']) or not 0 <= desk['fadeMs'] <= 60000):
        add('error', loc, 'Invalid lighting fadeMs')
    if 'color' in desk and (not isinstance(desk['color'], str) or not re.fullmatch(r'#[0-9a-fA-F]{6}', desk['color'])):
        add('error', loc, 'Invalid lighting color')
    if 'zones' in desk and (not isinstance(desk['zones'], list) or not all(z in ('BL', 'BC', 'BR', 'FL', 'FC', 'FR') for z in desk['zones'])):
        add('error', loc, 'Invalid lighting zones')
    for key in ('foh', 'wash', 'spot'):
        if key in desk and (not numeric(desk[key]) or not 0 <= desk[key] <= 100):
            add('error', loc, f'Invalid lighting {key} level')
    if 'spotTarget' in desk and desk['spotTarget'] not in ('off', 'BL', 'BC', 'BR', 'FL', 'FC', 'FR', 'actor'):
        add('error', loc, 'Invalid lighting spotTarget')
    if desk.get('actorId') is not None and (not isinstance(desk['actorId'], str) or not desk['actorId']):
        add('error', loc, 'Invalid lighting actorId')

def validate_lighting_reminders(song, add, loc):
    def valid_stroke(stroke):
        return (isinstance(stroke, dict) and isinstance(stroke.get('color'), str)
                and re.fullmatch(r'#[0-9a-fA-F]{6}', stroke['color'])
                and isinstance(stroke.get('points'), list) and bool(stroke['points'])
                and all(point(p) for p in stroke['points']))
    def check_sketches(strokes, location):
        if not isinstance(strokes, list) or not all(valid_stroke(s) for s in strokes):
            add('error', location, 'Invalid lighting sketch color or coordinates')
    check_sketches(song.get('lightingSketches', []), loc)
    cues = song.get('lightingCues', [])
    ids = set()
    if not isinstance(cues, list):
        add('error', loc, 'Lighting cues must be an array')
        return
    for cue in cues:
        if (not isinstance(cue, dict) or not isinstance(cue.get('id'), str) or not cue['id'] or cue['id'] in ids
                or not numeric(cue.get('at')) or not 0 <= cue['at'] <= 86400
                or not isinstance(cue.get('text'), str) or not cue['text'].strip()
                or ('lyricId' in cue and (not isinstance(cue['lyricId'], str) or not cue['lyricId']))):
            add('error', loc, 'Invalid lighting cue')
        else:
            ids.add(cue['id'])
            check_sketches(cue.get('sketches', []), loc+'#'+cue['id'])
            if 'desk' in cue:
                validate_lighting_desk(cue['desk'], add, loc+'#'+cue['id'])

def validate_actor_states(show, song, add, loc):
    if 'actorStates' not in song:
        return
    items = song['actorStates']
    if not isinstance(items, list) or len(items) > 5000:
        add('error', loc, 'Invalid actorStates array')
        return
    actor_ids = {a.get('id') for a in show.get('actors', [])}
    seen = set()
    for st in items:
        if (not isinstance(st, dict) or not isinstance(st.get('id'), str) or not st['id'] or st['id'] in seen
                or not isinstance(st.get('actorId'), str) or not st['actorId']
                or not numeric(st.get('at')) or not 0 <= st['at'] <= 86400
                or st.get('pose') not in ('standing', 'seated', 'kneeling', 'lying')):
            add('error', loc, 'Invalid actorState entry')
            continue
        seen.add(st['id'])
        if st['actorId'] not in actor_ids:
            add('error', loc + '#' + st['id'], 'actorState references unknown actor')

def validate_stems(root, rel, song, add, loc):
    if 'stems' in song:
        stems = song['stems']
        if not isinstance(stems, dict):
            add('error', loc, 'stems must be an object')
        else:
            for kind, entry in stems.items():
                if kind not in ('lead', 'harmony', 'instrumental'):
                    add('error', loc, 'Invalid stem kind: ' + str(kind))
                elif entry is not None:
                    if not isinstance(entry, dict) or not safe_path(entry.get('file')):
                        add('error', loc, 'Invalid stem file path')
                    elif not (root / pathlib.PurePosixPath(rel).parent / entry['file']).exists():
                        add('warning', loc, 'Referenced stem audio is missing: ' + entry['file'])
    if 'stemMix' in song:
        mix = song['stemMix']
        if (not isinstance(mix, dict)
                or ('source' in mix and mix['source'] not in ('auto', 'original', 'stems'))
                or ('master' in mix and not isinstance(mix['master'], bool))
                or ('volume' in mix and (not numeric(mix['volume']) or not 0 <= mix['volume'] <= 1))):
            add('error', loc, 'Invalid stemMix object')

def validate_props(show, song, add, loc):
    if 'propEvents' not in song:
        return
    evs = song['propEvents']
    if not isinstance(evs, list):
        add('error', loc, 'propEvents must be an array')
        return
    actor_ids = {a.get('id') for a in show.get('actors', [])}
    prop_ids = {p.get('id') for p in show.get('props', [])}
    seen = set()
    for ev in evs:
        if (not isinstance(ev, dict) or not isinstance(ev.get('id'), str) or not ev['id'] or ev['id'] in seen
                or not isinstance(ev.get('propId'), str) or not ev['propId']
                or not numeric(ev.get('at')) or not 0 <= ev['at'] <= 86400
                or ev.get('action') not in ('carry', 'pass', 'place', 'hide')
                or (ev.get('actorId') is not None and (not isinstance(ev['actorId'], str) or not ev['actorId']))
                or (ev.get('fromActorId') is not None and (not isinstance(ev['fromActorId'], str) or not ev['fromActorId']))
                or (ev.get('onPropId') is not None and (not isinstance(ev['onPropId'], str) or not ev['onPropId']))
                or (ev.get('duration') is not None and (not numeric(ev['duration']) or not 0 <= ev['duration'] <= 600))
                or (ev.get('x') is not None and not numeric(ev['x']))
                or (ev.get('y') is not None and not numeric(ev['y']))
                or ('notes' in ev and not isinstance(ev['notes'], str))
                or (ev.get('action') in ('carry', 'pass') and not ev.get('actorId'))):
            add('error', loc, 'Invalid prop event entry')
            continue
        seen.add(ev['id'])
        if ev['propId'] not in prop_ids:
            add('error', loc + '#' + ev['id'], 'Prop event references unknown prop')
        if ev.get('actorId') and ev['actorId'] not in actor_ids:
            add('error', loc + '#' + ev['id'], 'Prop event references unknown actor')
        if ev.get('fromActorId') and ev['fromActorId'] not in actor_ids:
            add('error', loc + '#' + ev['id'], 'Prop handoff references unknown actor')
        if ev.get('onPropId') and (ev['onPropId'] not in prop_ids or ev['onPropId'] == ev['propId']):
            add('error', loc + '#' + ev['id'], 'Prop placement target is invalid')


def validate_choreo(song, add, loc):
    if 'initialFacing' in song:
        init_f = song['initialFacing']
        if not isinstance(init_f, dict) or not all(isinstance(k, str) and numeric(v) for k, v in init_f.items()):
            add('error', loc, 'Invalid initialFacing angles')
    if 'partnerLinks' in song:
        links = song['partnerLinks']
        if not isinstance(links, list):
            add('error', loc, 'partnerLinks must be an array')
        else:
            seen = set()
            for l in links:
                if (not isinstance(l, dict) or not isinstance(l.get('id'), str) or not l['id'] or l['id'] in seen
                        or l.get('type') not in ('hold', 'hug', 'spin')
                        or not isinstance(l.get('a'), str) or not isinstance(l.get('b'), str)
                        or not l['a'] or not l['b'] or l['a'] == l['b']
                        or not numeric(l.get('start')) or l['start'] < 0
                        or (l.get('end') is not None and (not numeric(l['end']) or l['end'] < l['start']))
                        or ('pivot' in l and l['pivot'] not in ('a', 'b', 'mid'))
                        or ('turns' in l and (not numeric(l['turns']) or abs(l['turns']) > 20))):
                    add('error', loc, 'Invalid partner link entry')
                else:
                    seen.add(l['id'])
    if 'stageEffects' in song:
        fxs = song['stageEffects']
        if not isinstance(fxs, list):
            add('error', loc, 'stageEffects must be an array')
        else:
            seen = set()
            for f in fxs:
                if (not isinstance(f, dict) or not isinstance(f.get('id'), str) or not f['id'] or f['id'] in seen
                        or f.get('kind') not in ('hit', 'dance', 'turn')
                        or not numeric(f.get('start')) or f['start'] < 0
                        or (f.get('end') is not None and (not numeric(f['end']) or f['end'] < f['start']))
                        or ('entityIds' in f and (not isinstance(f['entityIds'], list) or not all(isinstance(x, str) for x in f['entityIds'])))
                        or ('beats' in f and (not isinstance(f['beats'], list) or not all(numeric(b) and b >= 0 for b in f['beats'])))
                        or (f.get('facing') is not None and not numeric(f['facing']))
                        or (f.get('turns') is not None and (not numeric(f['turns']) or abs(f['turns']) > 20))
                        or ('strength' in f and f['strength'] not in ('normal', 'big'))):
                    add('error', loc, 'Invalid stage effect entry')
                else:
                    seen.add(f['id'])

def validate_vocal_practice(song, add, loc):
    if 'vocalPractice' not in song:
        return
    practice = song['vocalPractice']
    def valid_list(items, limit, check):
        return (isinstance(items, list) and len(items) <= limit and
                all(isinstance(item, dict) and isinstance(item.get('id'), str)
                    and re.fullmatch(r'[A-Za-z0-9_-]{1,96}', item['id'])
                    and check(item) for item in items)
                and len({item['id'] for item in items}) == len(items))
    def within(value, low):
        return numeric(value) and low <= value <= 86400
    def text(item, key, limit, required=False):
        value = item.get(key)
        return isinstance(value, str) and len(value) <= limit and (not required or bool(value.strip()))
    def note(item):
        midi, start, duration = (item.get(key) for key in ('midi', 'start', 'duration'))
        return (type(midi) is int and 0 <= midi <= 127 and within(start, 0) and
                within(duration, .015) and start + duration <= 86400 and text(item, 'syllable', 80))
    def part(item):
        return text(item, 'role', 200, True) and valid_list(item.get('notes'), 2200, note)
    def clip(item):
        basis, offset = item.get('timebase'), item.get('offset')
        clock = within(offset, 0) if basis == 'recording' else basis == 'relative' and 'offset' in item and offset is None
        source = item.get('sourceURL')
        link = 'sourceURL' in item and (source is None or text(item, 'sourceURL', 1000) and source.startswith('https://'))
        return (clock and link and text(item, 'title', 200, True) and text(item, 'measure', 200)
                and text(item, 'memo', 5000) and valid_list(item.get('parts'), 64, part))
    if not isinstance(practice, dict) or type(practice.get('version')) is not int or practice['version'] != 1 or not valid_list(practice.get('clips'), 300, clip):
        add('error', loc, 'Invalid vocal practice data')

def flatten(points, close=False):
    if not points or not all(point(p) for p in points): return []
    out=[points[0]]
    for a,b in zip(points, points[1:]):
        curved=point(b.get('c1')) and point(b.get('c2'))
        n=40 if curved else max(1,math.ceil(math.hypot(b['x']-a['x'], b['y']-a['y'])/2))
        for i in range(1,n+1):
            t=i/n;u=1-t
            out.append({k:u**3*a[k]+3*u*u*t*b['c1'][k]+3*u*t*t*b['c2'][k]+t**3*b[k] if curved else a[k]+(b[k]-a[k])*t for k in ('x','y')})
    if close:out.append(points[0])
    return out
def inside(p,poly):
    if not point(p) or len(poly)<3:return False
    hit=False
    for a,b in zip(poly,poly[1:]+poly[:1]):
        dist=lambda x,y:math.hypot(x['x']-y['x'],x['y']-y['y'])
        if abs(dist(a,p)+dist(p,b)-dist(a,b))<.02:return True
        if (a['y']>p['y'])!=(b['y']>p['y']) and p['x']<(b['x']-a['x'])*(p['y']-a['y'])/(b['y']-a['y'])+a['x']:hit=not hit
    return hit
def crosses(a,b,c,d):
    rx=b['x']-a['x'];ry=b['y']-a['y'];sx=d['x']-c['x'];sy=d['y']-c['y'];den=rx*sy-ry*sx
    if abs(den)<1e-9:return False
    t=((c['x']-a['x'])*sy-(c['y']-a['y'])*sx)/den;u=((c['x']-a['x'])*ry-(c['y']-a['y'])*rx)/den
    return -1e-8<=t<=1+1e-8 and 1e-8<u<1-1e-8
def numeric(x):return isinstance(x,(float,int)) and not isinstance(x,bool) and math.isfinite(x)
def safe_path(s):return isinstance(s,str) and s and not s.startswith('/') and '\\' not in s and not any(p in ('','..','.') for p in s.split('/')) and not re.match(r'^[A-Za-z]+:',s)

def validate(root):
    root=pathlib.Path(root).resolve();findings=[];summary=[]
    if not (root/'manifest.json').exists() and (root/'演出资料'/'manifest.json').exists():root=root/'演出资料'
    def add(level,location,message):findings.append(dict(level=level,location=location,message=message))
    def read(rel):
        if not safe_path(rel):raise ValueError('Unsafe relative path: '+str(rel))
        file=(root/rel).resolve()
        if not file.is_relative_to(root):raise ValueError('Path leaves the library: '+rel)
        return json.loads(file.read_text(encoding='utf-8'))
    manifest=read('manifest.json')
    if manifest.get('version')!=1 or manifest.get('format')!='stagebook-library':raise ValueError('Unsupported manifest/version')
    if not manifest.get('shows'):raise ValueError('The library must have at least one show')
    show_ids=set()
    for entry in manifest['shows']:
        s=read(entry['path']);stage=s['stage'];base=str(pathlib.PurePosixPath(entry['path']).parent)
        if not s.get('songs'):raise ValueError('Each show must have at least one song')
        if s['id']!=entry['id'] or s['id'] in show_ids:add('error',entry['path'],'Show ID mismatch/duplicate')
        if 'pauseAtSteps' in s and not isinstance(s['pauseAtSteps'],bool):add('error',entry['path'],'pauseAtSteps must be a boolean')
        if 'physicalWidthM' in stage and (not numeric(stage['physicalWidthM']) or not 2 <= stage['physicalWidthM'] <= 100):add('error',entry['path'],'physicalWidthM must be between 2 and 100')
        if 'lightingScenes' in s:
            scenes=s['lightingScenes']
            if not isinstance(scenes,list) or len(scenes)>32:add('error',entry['path'],'Invalid lightingScenes array')
            else:
                sids=set()
                for sc in scenes:
                    if not isinstance(sc,dict) or not isinstance(sc.get('id'),str) or not sc['id'] or sc['id'] in sids or not isinstance(sc.get('name'),str) or not sc['name'].strip():add('error',entry['path'],'Invalid lightingScene entry')
                    else:sids.add(sc['id']);validate_lighting_desk(sc,add,entry['path']+'#'+sc['id'])
        validate_rehearsal_metadata(s,add,entry['path'])
        show_ids.add(s['id']);all_objects=s['actors']+s['props'];ids={o['id'] for o in all_objects}
        if len(ids)!=len(all_objects):add('error',entry['path'],'Duplicate actor / prop IDs')
        for p in s['props']:
            if 'propKind' in p and p['propKind'] not in ('set', 'hand'): add('error', entry['path'], 'Invalid propKind')
            if 'shape' in p and p['shape'] not in ('rect', 'circle', 'chair', 'platform'): add('error', entry['path'], 'Invalid prop shape')
            if 'width' in p and (not numeric(p['width']) or not 1 <= p['width'] <= 200): add('error', entry['path'], 'Invalid prop width')
            if 'height' in p and (not numeric(p['height']) or not 1 <= p['height'] <= 200): add('error', entry['path'], 'Invalid prop height')
            if 'angle' in p and not numeric(p['angle']): add('error', entry['path'], 'Invalid prop angle')
            if 'locked' in p and not isinstance(p['locked'], bool): add('error', entry['path'], 'Invalid prop locked flag')
            if 'icon' in p and (not isinstance(p['icon'], str) or len(p['icon']) > 12): add('error', entry['path'], 'Invalid prop icon')
        if len(stage.get('boundary',[]))<3 or not all(point(p) for p in stage['boundary']):add('error',entry['path'],'Invalid stage boundary');continue
        polygon=flatten(stage['boundary'],True);zones=[flatten(z['points'],True) for z in stage.get('backstage',[])];walls=[flatten(w['points']) for w in stage.get('walls',[])];gates={a['id'] for a in stage.get('anchors',[])}
        allowed=lambda p:inside(p,polygon) or any(inside(p,z) for z in zones)
        song_ids=set()
        for ref in s['songs']:
            rel=base+'/'+ref['path'];q=read(rel);loc=lambda id:rel+'#'+str(id)
            if q['id'] in song_ids:add('error',rel,'Duplicate song ID')
            song_ids.add(q['id']);cast=q.get('castIds',[])+q.get('propIds',[]);initial=q.get('initial',{})
            if q.get('mode') not in ('steps','timed'):add('error',rel,'Mode must be steps or timed')
            validate_lighting_reminders(q, add, rel)
            validate_vocal_practice(q, add, rel)
            validate_choreo(q, add, rel)
            validate_props(s, q, add, rel)
            validate_actor_states(s, q, add, rel)
            validate_stems(root, rel, q, add, rel)
            for obj in cast:
                if obj not in ids:add('error',loc(obj),'Unknown actor / prop')
                if not point(initial.get(obj)):add('error',loc(obj),'Missing or invalid initial position')
                elif not allowed(initial[obj]):add('error',loc(obj),'Initial position is outside stage/backstage')
            events=[];cursor=0;seen=set()
            for c in q.get('cues',[]):
                dur=c.get('duration');at=cursor if q.get('mode')=='steps' else c.get('at')
                if not numeric(dur) or dur<0 or not numeric(at) or at<0:add('error',loc(c.get('id')),'Invalid cue timing');continue
                cursor+=dur
                if c.get('id') in seen:add('error',loc(c.get('id')),'Duplicate cue ID')
                seen.add(c.get('id'));events.append((at,at+dur,c))
            move_events=[];spans={};positions=dict(initial)
            for start,end,c in sorted(events,key=lambda x:x[0]):
                for m in c.get('moves',[]):
                    mid=m.get('id');obj=m.get('entityId');pts=m.get('points',[])
                    if mid in seen:add('error',loc(mid),'Duplicate move ID')
                    seen.add(mid)
                    if obj not in cast:add('error',loc(mid),'Move references an object absent from this song')
                    if len(pts)<2 or not all(point(p) for p in pts) or any(('c1'in p)!=('c2'in p) or ('c1'in p and not(point(p['c1']) and point(p['c2']))) for p in pts):add('error',loc(mid),'Invalid route coordinates or curve controls');continue
                    line=flatten(pts)
                    if not all(allowed(p) for p in line):add('error',loc(mid),'Route leaves stage/backstage')
                    if any(crosses(a,b,u,v) for a,b in zip(line,line[1:]) for wall in walls for u,v in zip(wall,wall[1:])):add('error',loc(mid),'Route crosses a wall')
                    if m.get('gateId') and m['gateId'] not in gates:add('error',loc(mid),'Unknown gate reference')
                    offset=m.get('startOffset',0);move_duration=m.get('duration',end-start)
                    if not numeric(offset) or offset<0 or not numeric(move_duration) or move_duration<0:
                        add('error',loc(mid),'Move startOffset and duration must be non-negative seconds');continue
                    move_events.append((start+offset,start+offset+move_duration,m))
            for start,end,m in sorted(move_events,key=lambda x:x[0]):
                obj=m['entityId'];mid=m['id'];pts=m['points']
                if any(start<e-1e-6 and end>b+1e-6 for b,e in spans.get(obj,[])):add('error',loc(mid),'Overlapping moves for the same object')
                before=positions.get(obj)
                if before and math.hypot(before['x']-pts[0]['x'],before['y']-pts[0]['y'])>.15:add('warning',loc(mid),'Route starts away from the preceding position; playback will jump')
                positions[obj]=pts[-1];spans.setdefault(obj,[]).append((start,end))
            for c in q.get('cues',[]):
                attachments=c.get('attachments',[])
                if not isinstance(attachments,list):add('error',loc(c.get('id')),'Attachments must be an array');continue
                for a in attachments:
                    if not isinstance(a,dict):add('error',loc(c.get('id')),'Invalid attachment');continue
                    if not isinstance(a.get('id'),str) or not isinstance(a.get('name'),str) or not numeric(a.get('bytes')) or a['bytes']<0:add('error',loc(c.get('id')),'Invalid attachment ID, name or byte size')
                    dims=[a.get('width'),a.get('height')]
                    if not all(isinstance(n,int) and not isinstance(n,bool) and n>0 for n in dims) or max(dims)>1280 or min(dims)>720:add('error',loc(a.get('id')),'Attachment exceeds 720p bounds')
                    kind=a.get('type');mime=a.get('mimeType')
                    if kind not in ['image','video'] or mime not in {'image':['image/jpeg','image/png','image/webp'],'video':['video/mp4','video/webm']}.get(kind,[]):add('error',loc(a.get('id')),'Invalid attachment media type')
                    if kind=='video' and (not numeric(a.get('duration')) or not 0<a['duration']<=120):add('error',loc(a.get('id')),'Note videos must be at most 120 seconds')
                    file=a.get('file')
                    if not isinstance(file,str) or not safe_path(file):add('error',loc(a.get('id')),'Invalid attachment path')
                    elif not (root/pathlib.PurePosixPath(rel).parent/file).is_file():add('warning',loc(a.get('id')),'Attachment file is missing: '+file)
            for l in q.get('lyrics',[]):
                if 'speakerIds' in l and (not isinstance(l['speakerIds'],list) or not all(isinstance(v,str) for v in l['speakerIds'])):add('error',loc(l.get('id')),'Lyric speakerIds must be an array of strings')
                if not numeric(l.get('start')) or not numeric(l.get('end')) or l['start']<0 or l['end']<l['start']:add('error',loc(l.get('id')),'Invalid lyric times')
            for n in q.get('annotations',[]):
                start=n.get('start');end=n.get('end')
                if (start is not None and (not numeric(start) or start<0)) or (end is not None and (not numeric(end) or end<0)) or (numeric(start) and numeric(end) and end<start):add('error',loc(n.get('id')),'Invalid annotation time range')
                for obj in n.get('entityIds',[]):
                    if obj not in ids:add('error',loc(n.get('id')),'Annotation references an unknown object: '+obj)
            video=q.get('rehearsalVideo')
            if 'rehearsalVideo' in q:
                if not isinstance(video,dict):
                    add('error',rel,'Invalid rehearsal video metadata')
                else:
                    dims=[video.get('width'),video.get('height')]
                    if not all(type(n) is int and n>0 for n in dims) or max(dims)>1920 or min(dims)>1080:
                        add('error',rel,'Rehearsal video exceeds 1080p bounds')
                    if not isinstance(video.get('name'),str) or type(video.get('bytes')) is not int or video['bytes']<=0 or not numeric(video.get('duration')) or video['duration']<=0 or video.get('mimeType') not in {'video/mp4','video/webm','video/quicktime'}:
                        add('error',rel,'Invalid rehearsal video name, size, duration or media type')
                    if 'syncOffset' in video and (not numeric(video.get('syncOffset')) or abs(video['syncOffset'])>3600):
                        add('error',rel,'Invalid rehearsal video syncOffset')
                    path=video.get('file')
                    if not isinstance(path,str) or not safe_path(path):add('error',rel,'Invalid rehearsal video path')
                    elif not (root/pathlib.PurePosixPath(rel).parent/path).is_file():add('warning',rel,'Rehearsal video file is missing: '+path)
            audio=q.get('audio')
            if audio:
                path=audio.get('file')
                if not safe_path(path):add('error',rel,'Invalid audio relative path')
                elif not (root/pathlib.PurePosixPath(rel).parent/path).exists():add('warning',rel,'Referenced MP3 is missing; silent rehearsal remains available')
            summary.append(dict(show=s.get('title'),song=q.get('title'),cues=len(q.get('cues',[])),actors=len(q.get('castIds',[])),props=len(q.get('propIds',[]))))
    return dict(valid=not any(x['level']=='error' for x in findings),shows=len(show_ids),songs=len(summary),summary=summary,findings=findings)

def main():
    ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('library');ap.add_argument('--json',action='store_true');args=ap.parse_args()
    try:result=validate(args.library)
    except (OSError,ValueError,KeyError,TypeError) as error:
        if args.json:print(json.dumps(dict(valid=False,error=str(error)),ensure_ascii=False))
        else:print('Could not read library:',error,file=sys.stderr)
        return 2
    if args.json:print(json.dumps(result,ensure_ascii=False,indent=2))
    else:
        print(f"{result['shows']} shows / {result['songs']} songs — {'PASS' if result['valid'] else 'ERRORS'}")
        for f in result['findings']:print(f"[{f['level']}] {f['location']}: {f['message']}")
    return 0 if result['valid'] else 1
if __name__=='__main__':sys.exit(main())
