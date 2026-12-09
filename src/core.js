/* Stagebook data and geometry. No browser or third-party dependencies. */
(function (root) {
  'use strict';
  const tr=(s)=>root.StageI18n?root.StageI18n.translate(s):s;
  const ui=(strings,...values)=>root.StageI18n?root.StageI18n.html(strings,...values):strings.reduce((s,p,i)=>s+p+(i<values.length?values[i]:''),'');
  const clone = value => JSON.parse(JSON.stringify(value));
  const id = prefix => prefix + '-' + (globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2, 12));
  const finite = n => typeof n === 'number' && Number.isFinite(n);
  const point = p => !!p && finite(p.x) && finite(p.y);
  function segment(a, b, t) {
    if (point(b.c1) && point(b.c2)) {
      const u = 1 - t;
      return {x:u*u*u*a.x+3*u*u*t*b.c1.x+3*u*t*t*b.c2.x+t*t*t*b.x,
        y:u*u*u*a.y+3*u*u*t*b.c1.y+3*u*t*t*b.c2.y+t*t*t*b.y};
    }
    return {x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t};
  }
  // Move the grabbed section of a path while leaving both endpoints fixed.
  function bendSegment(points,index,dx,dy,t=.5){
    const a=points[index-1],b=points[index];if(!point(a)||!point(b))return;
    t=Math.max(.1,Math.min(.9,t));const weight=3*(1-t)*t;
    const c1=b.c1||segment(a,b,1/3),c2=b.c2||segment(a,b,2/3);
    b.c1={x:c1.x+dx/weight,y:c1.y+dy/weight};b.c2={x:c2.x+dx/weight,y:c2.y+dy/weight};
  }
  function insertRoutePoint(points,index,t=.5){
    if(!Array.isArray(points)||index<1||index>=points.length)return -1;
    t=Math.max(.01,Math.min(.99,t));const a=points[index-1],b=points[index];
    if(!point(a)||!point(b))return -1;
    const mix=(p,q)=>({x:p.x+(q.x-p.x)*t,y:p.y+(q.y-p.y)*t});let middle;
    if(point(b.c1)&&point(b.c2)){
      const p=mix(a,b.c1),q=mix(b.c1,b.c2),r=mix(b.c2,b),u=mix(p,q),v=mix(q,r);middle={...mix(u,v),c1:p,c2:u};b.c1=v;b.c2=r;
    }else middle=mix(a,b);
    points.splice(index,0,middle);return index;
  }
  function removeRoutePoint(points,index){
    if(!Array.isArray(points)||index<=0||index>=points.length-1)return false;
    points.splice(index,1);delete points[index].c1;delete points[index].c2;return true;
  }
  function insertSharpCorner(points,index,pos=null,stage=null){
    if(!Array.isArray(points)||index<1||index>=points.length)return -1;
    const a=points[index-1],b=points[index];
    if(!point(a)||!point(b))return -1;
    delete b.c1;delete b.c2;
    const round1=n=>Math.round(n*10)/10;
    let corner;
    if(point(pos)){
      corner={x:round1(pos.x),y:round1(pos.y)};
    }else{
      const dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy);
      const offset=len>1?Math.max(4,Math.min(18,len*.24)):8;
      const nx=len>1e-6?-dy/len:0,ny=len>1e-6?dx/len:1;
      const mx=(a.x+b.x)/2,my=(a.y+b.y)/2;
      const candidates=[1,-1,.5,-.5,0].map(f=>({x:round1(mx+nx*offset*f),y:round1(my+ny*offset*f)}));
      corner=(stage&&candidates.find(c=>allowed(c,stage)))||candidates[0];
    }
    points.splice(index,0,corner);
    return index;
  }
  function convertToPolyline(points,stage=null){
    if(!Array.isArray(points)||points.length<2)return -1;
    for(const p of points){delete p.c1;delete p.c2;}
    if(points.length===2)return insertSharpCorner(points,1,null,stage);
    return Math.floor(points.length/2);
  }
  function flatten(points, close=false) {
    if (!Array.isArray(points) || !points.length || !points.every(point)) return [];
    const out = [{x:points[0].x,y:points[0].y}];
    for (let i=1;i<points.length;i++) {
      const steps=points[i].c1 ? 40 : Math.max(1,Math.ceil(Math.hypot(points[i].x-points[i-1].x,points[i].y-points[i-1].y)/2));
      for(let j=1;j<=steps;j++) out.push(segment(points[i-1],points[i],j/steps));
    }
    if(close) out.push({x:points[0].x,y:points[0].y});
    return out;
  }
  function along(points, fraction) {
    const list=flatten(points); if(!list.length)return null;
    const lens=[0]; for(let i=1;i<list.length;i++)lens.push(lens[i-1]+Math.hypot(list[i].x-list[i-1].x,list[i].y-list[i-1].y));
    const target=Math.max(0,Math.min(1,fraction))*lens.at(-1);
    for(let i=1;i<lens.length;i++)if(lens[i]>=target)return segment(list[i-1],list[i],lens[i]===lens[i-1]?0:(target-lens[i-1])/(lens[i]-lens[i-1]));
    return list.at(-1);
  }
  function path(points,close=false) {
    if(!points?.length || !points.every(point))return '';
    return points.map((p,i)=>i===0?`M ${p.x} ${p.y}`:p.c1&&p.c2?`C ${p.c1.x} ${p.c1.y} ${p.c2.x} ${p.c2.y} ${p.x} ${p.y}`:`L ${p.x} ${p.y}`).join(' ')+(close?' Z':'');
  }
  const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  function onLine(p,a,b){return Math.abs(distance(a,p)+distance(p,b)-distance(a,b))<0.02;}
  function inside(p,poly) {
    if(!point(p)||poly.length<3)return false;
    let hit=false;
    for(let i=0,j=poly.length-1;i<poly.length;j=i++){
      const a=poly[i],b=poly[j];if(onLine(p,a,b))return true;
      if(((a.y>p.y)!==(b.y>p.y))&&(p.x<(b.x-a.x)*(p.y-a.y)/(b.y-a.y)+a.x))hit=!hit;
    }return hit;
  }
  function crosses(a,b,c,d){
    const rx=b.x-a.x,ry=b.y-a.y,sx=d.x-c.x,sy=d.y-c.y,den=rx*sy-ry*sx;
    if(Math.abs(den)<1e-9)return false;
    const t=((c.x-a.x)*sy-(c.y-a.y)*sx)/den,u=((c.x-a.x)*ry-(c.y-a.y)*rx)/den;
    return t>=-1e-8&&t<=1+1e-8&&u>1e-8&&u<1-1e-8;
  }
  function allowed(p,stage){
    return inside(p,flatten(stage.boundary,true))||(stage.backstage||[]).some(z=>inside(p,flatten(z.points,true)));
  }
  function events(song){
    let cursor=0;
    return (song.cues||[]).map((cue,index)=>{
      const duration=finite(cue.duration)&&cue.duration>=0?cue.duration:0;
      const start=song.mode==='steps'?cursor:(finite(cue.at)?cue.at:0);
      cursor+=duration;return {cue,index,start,end:start+duration,duration};
    }).sort((a,b)=>a.start-b.start||a.index-b.index);
  }
  function moveEvent(event,move){
    const start=event.start+(finite(move.startOffset)&&move.startOffset>=0?move.startOffset:0);
    const duration=finite(move.duration)&&move.duration>=0?move.duration:event.duration;
    return {...event,move,start,duration,end:start+duration,cueStart:event.start};
  }
  function moveEvents(song){return events(song).flatMap(e=>(e.cue.moves||[]).map((m,moveIndex)=>({...moveEvent(e,m),moveIndex}))).sort((a,b)=>a.start-b.start||a.index-b.index||a.moveIndex-b.moveIndex);}
  function cuePlaybackEnd(event){return Math.max(event.end,...(event.cue.moves||[]).map(m=>moveEvent(event,m).end));}
  function basePosition(song,entityId,time){
    let p=song.initial?.[entityId];p=point(p)?{x:p.x,y:p.y}:null;
    for(const e of moveEvents(song)){
      if(e.start>time)break;
      if(e.move.entityId===entityId&&e.move.points?.length){
        const current=along(e.move.points,e.duration?Math.min(1,(time-e.start)/e.duration):1);if(current)p=current;
      }
    }return p;
  }
  function rotateAround(p,origin,radians){
    const c=Math.cos(radians),s=Math.sin(radians),dx=p.x-origin.x,dy=p.y-origin.y;
    return {x:origin.x+dx*c-dy*s,y:origin.y+dx*s+dy*c};
  }
  function position(song,entityId,time){
    let p=basePosition(song,entityId,time);
    if(!p)return null;
    const links=Array.isArray(song.partnerLinks)?song.partnerLinks:[];
    if(!links.length)return p;
    const spins=links.filter(l=>l&&l.type==='spin'&&(l.a===entityId||l.b===entityId)&&finite(l.start)&&l.start<=time)
      .sort((x,y)=>x.start-y.start);
    if(!spins.length)return p;
    const entityMoves=moveEvents(song).filter(e=>e.move.entityId===entityId);
    for(const spin of spins){
      const end=finite(spin.end)&&spin.end>=spin.start?spin.end:spin.start;
      const turns=finite(spin.turns)?spin.turns:1;
      if(!turns)continue;
      const superseded=time>end&&entityMoves.some(e=>e.start>=end-1e-4&&e.start<=time);
      if(superseded)continue;
      const frac=end>spin.start?Math.max(0,Math.min(1,(time-spin.start)/(end-spin.start))):1;
      const eased=.5-.5*Math.cos(Math.PI*frac);
      const theta=eased*turns*Math.PI*2;
      if(Math.abs(theta)<1e-6)continue;
      const pA=spin.a===entityId?p:basePosition(song,spin.a,time);
      const pB=spin.b===entityId?p:basePosition(song,spin.b,time);
      if(!pA||!pB)continue;
      const pivot=spin.pivot==='a'?pA:spin.pivot==='b'?pB:{x:(pA.x+pB.x)/2,y:(pA.y+pB.y)/2};
      p=rotateAround(p,pivot,theta);
    }
    return p;
  }
  function activePartnerLinks(song,time){
    const links=Array.isArray(song?.partnerLinks)?song.partnerLinks:[];
    return links.filter(l=>{
      if(!l||!finite(l.start)||time<l.start-1e-6)return false;
      if(l.end==null)return true;
      return finite(l.end)&&time<=l.end+1e-6;
    });
  }
  function heldPartners(song,entityId,time){
    const out=[];
    for(const l of activePartnerLinks(song,time)){
      if(l.type!=='hold'&&l.type!=='hug')continue;
      if(l.a===entityId&&!out.includes(l.b))out.push(l.b);
      else if(l.b===entityId&&!out.includes(l.a))out.push(l.a);
    }
    return out;
  }
  function visualPosition(song,entityId,time){
    let p=position(song,entityId,time);
    if(!p)return null;
    const hugs=activePartnerLinks(song,time).filter(l=>l.type==='hug'&&(l.a===entityId||l.b===entityId));
    if(!hugs.length)return p;
    const hug=hugs.at(-1),otherId=hug.a===entityId?hug.b:hug.a,other=position(song,otherId,time);
    if(!other)return p;
    const dur=finite(hug.end)&&hug.end>hug.start?hug.end-hug.start:2;
    const ramp=Math.min(.35,dur*.28);
    let weight=1;
    if(ramp>0){
      const inF=Math.min(1,(time-hug.start)/ramp);
      const outF=finite(hug.end)?Math.min(1,(hug.end-time)/ramp):1;
      weight=Math.max(0,Math.min(inF,outF));
    }
    const dist=distance(p,other);
    if(dist<5.5)return p;
    const pull=((dist-5.2)/2)/dist*weight;
    return {x:p.x+(other.x-p.x)*pull,y:p.y+(other.y-p.y)*pull};
  }
  function normalizeAngle(deg){
    let a=((deg%360)+360)%360;
    if(a>180)a-=360;
    return a;
  }
  function shortestDelta(from,to){
    let d=((to-from)%360+540)%360-180;
    return d;
  }
  // Optional actor facing in degrees (0=+X, 90=+Y/south). Returns null if never explicitly set.
  function facingState(song,entityId,time){
    let angle=finite(song?.initialFacing?.[entityId])?normalizeAngle(song.initialFacing[entityId]):null;
    let turning=null;
    const timeline=[];
    for(const e of moveEvents(song)){
      if(e.move.entityId===entityId&&finite(e.move.facing)){
        timeline.push({start:e.start,end:e.end,facing:e.move.facing,turns:0,clearFacing:false,order:0});
      }
    }
    for(const fx of (Array.isArray(song?.stageEffects)?song.stageEffects:[])){
      if(!fx||fx.kind!=='turn'||!finite(fx.start))continue;
      if(Array.isArray(fx.entityIds)&&fx.entityIds.length&&!fx.entityIds.includes(entityId))continue;
      const end=finite(fx.end)&&fx.end>=fx.start?fx.end:fx.start+.5;
      timeline.push({start:fx.start,end,facing:finite(fx.facing)?fx.facing:null,turns:finite(fx.turns)?fx.turns:0,clearFacing:Boolean(fx.clearFacing),order:1});
    }
    timeline.sort((a,b)=>a.start-b.start||a.order-b.order);
    for(const item of timeline){
      if(item.start>time+1e-6)break;
      if(item.clearFacing){angle=null;turning=null;continue;}
      const base=angle!==null?angle:(item.facing!==null?item.facing:90);
      const target=item.facing!==null?item.facing:base;
      const delta=item.turns?shortestDelta(base,target)+item.turns*360:shortestDelta(base,target);
      if(time>=item.end||item.end<=item.start){
        angle=normalizeAngle(base+delta);
        turning=null;
      }else{
        const frac=Math.max(0,Math.min(1,(time-item.start)/(item.end-item.start)));
        const eased=.5-.5*Math.cos(Math.PI*frac);
        angle=normalizeAngle(base+delta*eased);
        turning=Math.abs(delta)>2?{dir:delta>=0?1:-1,progress:frac}:null;
      }
    }
    return {angle,turning};
  }
  function facing(song,entityId,time){return facingState(song,entityId,time).angle;}
  function activeEffects(song,time){
    const list=Array.isArray(song?.stageEffects)?song.stageEffects:[];
    const out=[];
    for(const fx of list){
      if(!fx||!finite(fx.start))continue;
      if(fx.kind==='hit'){
        const span=fx.strength==='big'?.85:.65;
        if(time>=fx.start-1e-4&&time<=fx.start+span){
          out.push({fx,kind:'hit',progress:Math.max(0,Math.min(1,(time-fx.start)/span))});
        }
      }else if(fx.kind==='dance'){
        const end=finite(fx.end)&&fx.end>=fx.start?fx.end:fx.start+4;
        if(time>=fx.start-1e-4&&time<=end+1e-4){
          out.push({fx,kind:'dance',elapsed:Math.max(0,time-fx.start)});
        }
        if(Array.isArray(fx.beats)){
          const span=.85;
          for(const bt of fx.beats){
            if(finite(bt)&&time>=bt-1e-4&&time<=bt+span){
              out.push({fx,kind:'beat',beatTime:bt,progress:Math.max(0,Math.min(1,(time-bt)/span))});
            }
          }
        }
      }
    }
    return out;
  }
  function approachBeats(song,time,lead=1.4){
    const list=Array.isArray(song?.stageEffects)?song.stageEffects:[];
    const out=[];
    for(const fx of list){
      if(!fx||!finite(fx.start))continue;
      const times=fx.kind==='dance'&&Array.isArray(fx.beats)?fx.beats:fx.kind==='hit'?[fx.start]:[];
      for(const bt of times){
        if(!finite(bt))continue;
        const rem=bt-time;
        if(rem>1e-4&&rem<=lead){
          out.push({fx,beatTime:bt,remaining:rem,progress:Math.max(0,Math.min(1,1-rem/lead))});
        }
      }
    }
    return out.sort((a,b)=>a.beatTime-b.beatTime);
  }
  function actorBeats(song,entityId){
    const list=Array.isArray(song?.stageEffects)?song.stageEffects:[];
    const out=[];
    for(const fx of list){
      if(!fx||!finite(fx.start))continue;
      if(Array.isArray(fx.entityIds)&&fx.entityIds.length&&!fx.entityIds.includes(entityId))continue;
      if(fx.kind==='dance'&&Array.isArray(fx.beats)){
        for(const bt of fx.beats)if(finite(bt))out.push({time:bt,fx});
      }else if(fx.kind==='hit'){
        out.push({time:fx.start,fx});
      }
    }
    return out.sort((a,b)=>a.time-b.time);
  }
  function propKind(prop){return prop?.propKind==='hand'?'hand':'set';}
  function propAngle(song,prop,time){
    if(!prop)return 0;
    const f=facing(song,prop.id,time);
    if(f!==null)return f;
    return finite(prop.angle)?normalizeAngle(prop.angle):0;
  }
  function propEventsFor(song,propId){
    const list=Array.isArray(song?.propEvents)?song.propEvents:[];
    return list.filter(ev=>ev&&ev.propId===propId&&finite(ev.at)).sort((a,b)=>a.at-b.at);
  }
  function propState(show,song,propId,time){
    const props=show?.props||[],prop=props.find(p=>p.id===propId);
    const evs=propEventsFor(song,propId);
    const fallbackPos=()=>visualPosition(song,propId,time);
    if(!evs.length){
      return {state:'placed',carrierId:null,fromActorId:null,toActorId:null,progress:1,onPropId:null,pos:fallbackPos(),event:null};
    }
    let state='placed',carrierId=null,fromActorId=null,toActorId=null,progress=1,onPropId=null,pos=fallbackPos(),activeEv=null;
    const actorPos=(aid)=>aid?visualPosition(song,aid,time):null;
    const placedPos=(ev)=>{
      if(ev.onPropId){
        const hostPos=visualPosition(song,ev.onPropId,time);
        const hostProp=props.find(p=>p.id===ev.onPropId);
        const lx=finite(ev.x)?ev.x:0,ly=finite(ev.y)?ev.y:0;
        if(hostPos){
          const ang=propAngle(song,hostProp,time)*Math.PI/180,c=Math.cos(ang),s=Math.sin(ang);
          return {x:hostPos.x+lx*c-ly*s,y:hostPos.y+lx*s+ly*c};
        }
      }
      if(point(ev))return {x:ev.x,y:ev.y};
      return fallbackPos();
    };
    for(const ev of evs){
      if(ev.at>time+1e-6)break;
      const prevCarrier=carrierId,prevPos=pos;
      activeEv=ev;
      if(ev.action==='hide'){
        state='hidden';carrierId=null;fromActorId=null;toActorId=null;progress=1;onPropId=null;pos=null;
      }else if(ev.action==='place'){
        const targetPos=placedPos(ev);
        const dur=finite(ev.duration)&&ev.duration>0?ev.duration:0;
        if(dur>0&&time<ev.at+dur&&prevPos&&targetPos){
          const f=Math.max(0,Math.min(1,(time-ev.at)/dur));
          const e=.5-.5*Math.cos(Math.PI*f);
          pos={x:prevPos.x+(targetPos.x-prevPos.x)*e,y:prevPos.y+(targetPos.y-prevPos.y)*e};
          progress=f;
        }else{
          pos=targetPos;progress=1;
        }
        state='placed';carrierId=null;fromActorId=null;toActorId=null;onPropId=ev.onPropId||null;
      }else if(ev.action==='carry'){
        const targetPos=actorPos(ev.actorId);
        const dur=finite(ev.duration)&&ev.duration>0?ev.duration:0;
        if(dur>0&&time<ev.at+dur&&prevPos&&targetPos&&prevCarrier!==ev.actorId){
          const f=Math.max(0,Math.min(1,(time-ev.at)/dur));
          const e=.5-.5*Math.cos(Math.PI*f);
          pos={x:prevPos.x+(targetPos.x-prevPos.x)*e,y:prevPos.y+(targetPos.y-prevPos.y)*e};
          progress=f;
        }else{
          pos=targetPos||prevPos||fallbackPos();progress=1;
        }
        state='carried';carrierId=ev.actorId||null;fromActorId=null;toActorId=null;onPropId=null;
      }else if(ev.action==='pass'){
        const fromId=ev.fromActorId||prevCarrier||null;
        const toId=ev.actorId||null;
        const dur=finite(ev.duration)&&ev.duration>0?ev.duration:.5;
        const pFrom=fromId?actorPos(fromId):prevPos;
        const pTo=toId?actorPos(toId):null;
        if(time<ev.at+dur&&pFrom&&pTo){
          const f=Math.max(0,Math.min(1,(time-ev.at)/dur));
          const e=.5-.5*Math.cos(Math.PI*f);
          const dx=pTo.x-pFrom.x,dy=pTo.y-pFrom.y,dist=Math.hypot(dx,dy);
          const lift=Math.min(5,dist*.18)*Math.sin(Math.PI*f);
          const nx=dist>1e-4?-dy/dist:0,ny=dist>1e-4?dx/dist:-1;
          state='passing';carrierId=null;fromActorId=fromId;toActorId=toId;progress=f;onPropId=null;
          pos={x:pFrom.x+dx*e+nx*lift,y:pFrom.y+dy*e+ny*lift};
        }else{
          state='carried';carrierId=toId;fromActorId=null;toActorId=null;progress=1;onPropId=null;
          pos=pTo||prevPos||fallbackPos();
        }
      }
    }
    return {state,carrierId,fromActorId,toActorId,progress,onPropId,pos,event:activeEv};
  }
  function actorPropsAt(show,song,actorId,time){
    const out=[];
    for(const pid of song?.propIds||[]){
      const prop=(show?.props||[]).find(p=>p.id===pid);
      if(!prop)continue;
      const st=propState(show,song,pid,time);
      if(st.carrierId===actorId||(st.state==='passing'&&(st.fromActorId===actorId||st.toActorId===actorId))){
        out.push({prop,propState:st});
      }
    }
    return out;
  }
  function actorPropEvents(song,actorId){
    const list=Array.isArray(song?.propEvents)?song.propEvents:[];
    return list.filter(ev=>ev&&finite(ev.at)&&(ev.actorId===actorId||ev.fromActorId===actorId)).sort((a,b)=>a.at-b.at);
  }
  function propsOnSetProp(show,song,setPropId,time){
    const out=[];
    for(const pid of song?.propIds||[]){
      if(pid===setPropId)continue;
      const prop=(show?.props||[]).find(p=>p.id===pid);
      if(!prop)continue;
      const st=propState(show,song,pid,time);
      if(st.state==='placed'&&st.onPropId===setPropId)out.push({prop,propState:st});
    }
    return out;
  }
  function beforeCue(song,cueId,entityId){
    const list=events(song),index=list.findIndex(e=>e.cue.id===cueId);
    if(index<0)return clone(song.initial?.[entityId]||null);
    return position({...song,mode:'timed',cues:list.slice(0,index).map(e=>({...e.cue,at:e.start}))},entityId,list[index].start);
  }
  function cuePosition(song,cueId,entityId){
    const move=song.cues.find(c=>c.id===cueId)?.moves.find(m=>m.entityId===entityId);
    if(move)return clone(move.points.at(-1));
    const list=events(song),index=list.findIndex(e=>e.cue.id===cueId);
    if(index<0)return clone(song.initial?.[entityId]||null);
    return position({...song,mode:'timed',cues:list.slice(0,index).map(e=>({...e.cue,at:e.start}))},entityId,cuePlaybackEnd(list[index]));
  }
  function changeRouteStart(move,from,to){
    if(!move||!point(from)||!point(to)||distance(move.points[0],from)>.15)return false;
    const dx=to.x-from.x,dy=to.y-from.y;move.points[0]={x:to.x,y:to.y};
    if(move.points[1]?.c1){move.points[1].c1.x+=dx;move.points[1].c1.y+=dy;}
    return true;
  }
  function setDestinations(song,cueId,positions,linkNext=true){
    const cue=song.cues.find(c=>c.id===cueId);if(!cue)throw Error(tr('请先选择一个走台步骤。'));
    const list=events(song),index=list.findIndex(e=>e.cue.id===cueId);
    for(const [entityId,to]of Object.entries(positions)){
      if(!point(to))throw Error(tr('位置必须是有效坐标。'));
      const from=beforeCue(song,cueId,entityId),old=cuePosition(song,cueId,entityId);if(!from)continue;
      let move=cue.moves.find(m=>m.entityId===entityId);
      if(!move){move={id:id('move'),entityId,points:[{x:from.x,y:from.y},{x:from.x,y:from.y}],notes:''};cue.moves.push(move);}
      const end=move.points.at(-1),dx=to.x-end.x,dy=to.y-end.y;
      end.x=to.x;end.y=to.y;if(end.c2){end.c2.x+=dx;end.c2.y+=dy;}
      if(linkNext){const next=list.slice(index+1).map(e=>e.cue.moves.find(m=>m.entityId===entityId)).find(Boolean);changeRouteStart(next,old,to);}
    }
  }
  function setInitialPositions(song,positions,linkNext=true){
    for(const [entityId,to]of Object.entries(positions)){
      if(!point(to))throw Error(tr('位置必须是有效坐标。'));
      if(linkNext){const next=events(song).map(e=>e.cue.moves.find(m=>m.entityId===entityId)).find(Boolean);changeRouteStart(next,song.initial[entityId],to);}
      song.initial[entityId]={x:to.x,y:to.y};
    }
  }
  function removeActions(song,cueId,entityIds=null,linkNext=true){
    const cue=song.cues.find(c=>c.id===cueId);if(!cue)return;
    const list=events(song),index=list.findIndex(e=>e.cue===cue),removed=cue.moves.filter(m=>entityIds===null||entityIds.includes(m.entityId)),links=[];
    if(linkNext)for(const move of removed){
      const next=list.slice(index+1).map(e=>e.cue.moves.find(m=>m.entityId===move.entityId)).find(Boolean);
      if(next&&point(move.points.at(-1)))links.push({next,entityId:move.entityId,from:clone(move.points.at(-1))});
    }
    if(entityIds===null)song.cues.splice(song.cues.indexOf(cue),1);else cue.moves=cue.moves.filter(m=>!entityIds.includes(m.entityId));
    const after=events(song);
    for(const link of links){
      const nextIndex=after.findIndex(e=>e.cue.moves.includes(link.next));if(nextIndex<0)continue;
      const prior={...song,mode:'timed',cues:after.slice(0,nextIndex).map(e=>({...e.cue,at:e.start}))},to=position(prior,link.entityId,moveEvent(after[nextIndex],link.next).start);
      changeRouteStart(link.next,link.from,to);
    }
  }
  function total(song,audioDuration=0){
    const linkEnd=Array.isArray(song.partnerLinks)?Math.max(0,...song.partnerLinks.map(l=>finite(l?.end)?l.end:finite(l?.start)?l.start:0)):0;
    const fxEnd=Array.isArray(song.stageEffects)?Math.max(0,...song.stageEffects.map(f=>Math.max(finite(f?.end)?f.end:finite(f?.start)?f.start:0,...(Array.isArray(f?.beats)?f.beats.filter(finite):[])))):0;
    const propEnd=Array.isArray(song.propEvents)?Math.max(0,...song.propEvents.map(ev=>finite(ev?.at)?ev.at+(finite(ev?.duration)?ev.duration:0):0)):0;
    const computed=Math.max(0,...events(song).map(cuePlaybackEnd),...(song.lyrics||[]).map(l=>finite(l.end)?l.end:0),linkEnd,fxEnd,propEnd);
    return Math.max(computed,finite(song.duration)?song.duration:0,finite(audioDuration)?audioDuration:0,1);
  }
  function issues(show,song){
    const out=[];const add=(text,type,id,level='error')=>out.push({text,type,id,level});
    const actors=show.actors||[],props=show.props||[],ids=new Set([...actors,...props].map(a=>a.id));
    const cast=new Set([...(song.castIds||[]),...(song.propIds||[])]);
    const seen=new Set();
    for(const o of [...actors,...props,...(song.cues||[]),...(song.cues||[]).flatMap(c=>c.moves||[]),...(song.lyrics||[]),...(song.annotations||[]),...(show.stage.anchors||[]),...(show.stage.walls||[]),...(show.stage.backstage||[])]){
      if(!o.id||seen.has(o.id))add(tr('对象 ID 缺失或重复：')+(o.id||o.name||o.title||tr('未命名')),'song',song.id);seen.add(o.id);
    }
    for(const entity of cast){
      if(!ids.has(entity))add(tr('参演名单引用了不存在的对象：')+entity,'song',song.id);
      const p=song.initial?.[entity];
      if(!point(p))add(tr('缺少起始位置：')+entity,'entity',entity);
      else if(!allowed(p,show.stage))add(tr('起始位置超出舞台／后台：')+entity,'entity',entity);
    }
    for(const e of events(song)){
      if(!finite(e.cue.duration)||e.cue.duration<0 || (song.mode!=='steps'&&(!finite(e.cue.at)||e.cue.at<0)))add(tr('走台时间必须为非负秒数'),'cue',e.cue.id);
      for(const m of e.cue.moves||[]){
        if(!cast.has(m.entityId))add(tr('路线引用了未参演或不存在的对象：')+m.entityId,'move',m.id);
        if(!Array.isArray(m.points)||m.points.length<2||!m.points.every(point)||m.points.some(p=>(!!p.c1!==!!p.c2)||(p.c1&&(!point(p.c1)||!point(p.c2))))){add(tr('路线至少需要两个有效坐标点；曲线需要两个控制点'),'move',m.id);continue;}
        if(m.gateId&&!(show.stage.anchors||[]).some(a=>a.id===m.gateId))add(tr('路线引用了不存在的出入口：')+m.gateId,'move',m.id);
        const line=flatten(m.points);
        if(line.some(p=>!allowed(p,show.stage)))add(tr('路线超出舞台及允许的后台范围'),'move',m.id);
        if((show.stage.walls||[]).some(w=>{
          const wall=flatten(w.points);for(let i=1;i<line.length;i++)for(let j=1;j<wall.length;j++)if(crosses(line[i-1],line[i],wall[j-1],wall[j]))return true;return false;
        }))add(tr('路线穿过墙，请调整路线或通过上下场口'),'move',m.id);
        for(const key of ['startOffset','duration'])if(m[key]!==undefined&&(!finite(m[key])||m[key]<0))add(tr('演员移动的开始偏移和时长必须是非负秒数'),'move',m.id);

      }
    }
    const spans={};
    for(const e of moveEvents(song)){
      const m=e.move,previous=spans[m.entityId]||[];
      if(previous.some(p=>e.start<p.end-1e-6&&e.end>p.start+1e-6))add(tr('同一对象的两段移动时间重叠：')+m.entityId,'move',m.id);
      const before=position({...song,mode:'timed',cues:previous.map(p=>({...p.cue,at:p.cueStart,moves:[p.move]}))},m.entityId,e.start);
      if(before&&point(m.points?.[0])&&distance(before,m.points[0])>.15)add(tr('路线起点与此前位置不一致，播放时会跳动'),'move',m.id,'warning');
      previous.push(e);spans[m.entityId]=previous;
    }
    for(const l of song.lyrics||[])if(!finite(l.start)||!finite(l.end)||l.start<0||l.end<l.start)add(tr('歌词开始／结束时间无效'),'lyric',l.id);
    for(const n of song.annotations||[]){if((n.start!=null&&(!finite(n.start)||n.start<0))||(n.end!=null&&(!finite(n.end)||n.end<0))||(n.start!=null&&n.end!=null&&n.end<n.start))add(tr('记录的时间范围无效'),'annotation',n.id);for(const id of n.entityIds||[])if(!ids.has(id))add(tr('记录引用了不存在的对象：')+id,'annotation',n.id);}
    const actorIdSet=new Set(actors.map(a=>a.id)),propIdSet=new Set(props.map(p=>p.id));
    for(const ev of song.propEvents||[]){
      if(!propIdSet.has(ev.propId))add(tr('道具事件引用了不存在的道具：')+ev.propId,'song',song.id);
      if(ev.actorId&&!actorIdSet.has(ev.actorId))add(tr('道具事件引用了不存在的角色：')+ev.actorId,'entity',ev.propId);
      if(ev.fromActorId&&!actorIdSet.has(ev.fromActorId))add(tr('道具交接引用了不存在的角色：')+ev.fromActorId,'entity',ev.propId);
      if(ev.onPropId&&(!propIdSet.has(ev.onPropId)||ev.onPropId===ev.propId))add(tr('道具放置目标无效：')+ev.onPropId,'entity',ev.propId);
    }
    return out;
  }
  function checkCueAttachments(cues){for(const c of cues)if(c.attachments!==undefined){if(!Array.isArray(c.attachments))throw Error(tr('步骤附件需要数组。'));for(const a of c.attachments){if(!a||typeof a.id!=='string'||typeof a.name!=='string'||!safePath(a.file)||!['image','video'].includes(a.type)||!{'image':['image/jpeg','image/png','image/webp'],'video':['video/mp4','video/webm']}[a.type].includes(a.mimeType)||![a.width,a.height].every(n=>Number.isInteger(n)&&n>0)||Math.max(a.width,a.height)>1280||Math.min(a.width,a.height)>720||!finite(a.bytes)||a.bytes<0||a.type==='video'&&(!finite(a.duration)||a.duration<=0||a.duration>120))throw Error(tr('步骤附件的格式、尺寸或时长无效。'));}}}
  const rehearsalVideoMimes=Object.freeze({'video/mp4':'mp4','video/webm':'webm','video/quicktime':'mov'});
  function checkRehearsalVideo(video){
    if(!video||typeof video.name!=='string'||!safePath(video.file)||!Object.hasOwn(rehearsalVideoMimes,video.mimeType)||
       ![video.width,video.height].every(n=>Number.isInteger(n)&&n>0)||
       Math.max(video.width,video.height)>1920||Math.min(video.width,video.height)>1080||
       !Number.isSafeInteger(video.bytes)||video.bytes<=0||!finite(video.duration)||video.duration<=0)
      throw Error(tr('曲目排练视频的路径、格式、尺寸或时长无效。'));
  }
  function checkLightingSketches(strokes){
    if(strokes!==undefined&&(!Array.isArray(strokes)||!strokes.every(stroke=>stroke&&typeof stroke.color==='string'&&/^#[0-9a-f]{6}$/i.test(stroke.color)&&Array.isArray(stroke.points)&&stroke.points.length&&stroke.points.every(point))))
      throw Error(tr('舞台涂鸦的颜色或坐标无效。'));
  }
  function checkProps(song){
    if(song.propEvents===undefined)return;
    if(!Array.isArray(song.propEvents))throw Error(tr('道具流转记录必须是数组。'));
    const seen=new Set();
    for(const ev of song.propEvents){
      if(!ev||typeof ev.id!=='string'||!ev.id||seen.has(ev.id)||typeof ev.propId!=='string'||!ev.propId||!finite(ev.at)||ev.at<0||ev.at>86400||!['carry','pass','place','hide'].includes(ev.action)||(ev.actorId!=null&&(typeof ev.actorId!=='string'||!ev.actorId))||(ev.fromActorId!=null&&(typeof ev.fromActorId!=='string'||!ev.fromActorId))||(ev.onPropId!=null&&(typeof ev.onPropId!=='string'||!ev.onPropId))||(ev.duration!=null&&(!finite(ev.duration)||ev.duration<0||ev.duration>600))||(ev.x!=null&&!finite(ev.x))||(ev.y!=null&&!finite(ev.y))||(ev.notes!==undefined&&typeof ev.notes!=='string')||((ev.action==='carry'||ev.action==='pass')&&!ev.actorId))
        throw Error(tr('道具流转记录格式无效。'));
      seen.add(ev.id);
    }
  }
  function checkPropDefinitions(props){
    for(const p of props){
      if(p.propKind!==undefined&&!['set','hand'].includes(p.propKind))throw Error(tr('道具类型无效。'));
      if(p.shape!==undefined&&!['rect','circle','chair','platform'].includes(p.shape))throw Error(tr('大道具形状无效。'));
      if(p.width!==undefined&&(!finite(p.width)||p.width<1||p.width>200))throw Error(tr('大道具宽度无效。'));
      if(p.height!==undefined&&(!finite(p.height)||p.height<1||p.height>200))throw Error(tr('大道具深度无效。'));
      if(p.angle!==undefined&&!finite(p.angle))throw Error(tr('大道具角度无效。'));
      if(p.locked!==undefined&&typeof p.locked!=='boolean')throw Error(tr('道具锁定状态必须为布尔值。'));
      if(p.icon!==undefined&&(typeof p.icon!=='string'||p.icon.length>12))throw Error(tr('道具图标无效。'));
    }
  }
  function checkChoreo(song){
    if(song.initialFacing!==undefined){
      if(!song.initialFacing||typeof song.initialFacing!=='object'||Array.isArray(song.initialFacing))throw Error(tr('初始朝向数据格式无效。'));
      for(const val of Object.values(song.initialFacing))if(!finite(val))throw Error(tr('初始朝向角度必须是有效数字。'));
    }
    if(song.partnerLinks!==undefined){
      if(!Array.isArray(song.partnerLinks))throw Error(tr('双人互动数据必须是数组。'));
      const seen=new Set();
      for(const l of song.partnerLinks){
        if(!l||typeof l.id!=='string'||!l.id||seen.has(l.id)||!['hold','hug','spin'].includes(l.type)||typeof l.a!=='string'||typeof l.b!=='string'||!l.a||!l.b||l.a===l.b||!finite(l.start)||l.start<0||(l.end!=null&&(!finite(l.end)||l.end<l.start))||(l.pivot!==undefined&&!['a','b','mid'].includes(l.pivot))||(l.turns!==undefined&&(!finite(l.turns)||Math.abs(l.turns)>20)))
          throw Error(tr('双人互动记录格式无效。'));
        seen.add(l.id);
      }
    }
    if(song.stageEffects!==undefined){
      if(!Array.isArray(song.stageEffects))throw Error(tr('舞台细节动作数据必须是数组。'));
      const seen=new Set();
      for(const f of song.stageEffects){
        if(!f||typeof f.id!=='string'||!f.id||seen.has(f.id)||!['hit','dance','turn'].includes(f.kind)||!finite(f.start)||f.start<0||(f.end!=null&&(!finite(f.end)||f.end<f.start))||(f.entityIds!==undefined&&(!Array.isArray(f.entityIds)||!f.entityIds.every(x=>typeof x==='string')))||(f.facing!=null&&!finite(f.facing))||(f.turns!=null&&(!finite(f.turns)||Math.abs(f.turns)>20))||(f.strength!==undefined&&!['normal','big'].includes(f.strength))||(f.beats!==undefined&&(!Array.isArray(f.beats)||!f.beats.every(b=>finite(b)&&b>=0))))
          throw Error(tr('舞台细节动作格式无效。'));
        seen.add(f.id);
      }
    }
  }
  function checkLightingReminders(song){
    checkLightingSketches(song.lightingSketches);
    const cues=song.lightingCues,ids=new Set();
    if(cues===undefined)return;
    if(!Array.isArray(cues))throw Error(tr('灯光提醒格式无效。'));
    for(const cue of cues){
      if(!cue||typeof cue.id!=='string'||!cue.id||ids.has(cue.id)||!finite(cue.at)||cue.at<0||cue.at>86400||
         typeof cue.text!=='string'||!cue.text.trim()||cue.lyricId!==undefined&&(typeof cue.lyricId!=='string'||!cue.lyricId))
        throw Error(tr('灯光提醒格式无效。'));
      ids.add(cue.id);
      checkLightingSketches(cue.sketches);
    }
  }
  const vocalId=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,96}$/.test(value);
  const vocalText=(value,max)=>typeof value==='string'&&value.length<=max;
  const vocalTime=value=>finite(value)&&value>=0&&value<=86400;
  const vocalBar=value=>Number.isInteger(value)&&value>=1&&value<=999;
  const vocalBeats=value=>[.125,.25,.375,.5,.75,1,1.5,2,3,4,6].includes(value);
  function validVocalNote(note){
    return Boolean(note&&vocalId(note.id)&&vocalTime(note.start)&&vocalTime(note.duration)&&note.duration>=.015&&
      note.start+note.duration<=86400&&Number.isInteger(note.midi)&&note.midi>=0&&note.midi<=127&&vocalText(note.syllable,80)&&
      (note.bar===undefined||vocalBar(note.bar))&&(note.beats===undefined||vocalBeats(note.beats)));
  }
  function validVocalList(rows,limit,check){
    return Array.isArray(rows)&&rows.length<=limit&&rows.every(row=>row&&vocalId(row.id)&&check(row))&&
      new Set(rows.map(row=>row.id)).size===rows.length;
  }
  function checkVocalPractice(value){
    if(!value||value.version!==1||!validVocalList(value.clips,300,clip=>
      vocalText(clip.title,200)&&clip.title.trim()&&vocalText(clip.measure,200)&&vocalText(clip.memo,5000)&&
      (clip.timebase==='recording'?vocalTime(clip.offset):clip.timebase==='relative'&&clip.offset===null)&&
      (clip.sourceURL===null||vocalText(clip.sourceURL,1000)&&clip.sourceURL.startsWith('https://'))&&
      (clip.bars===undefined||Array.isArray(clip.bars)&&clip.bars.length<=999&&clip.bars.every((bar,i)=>
        bar&&vocalBar(bar.number)&&vocalTime(bar.start)&&(!i||clip.bars[i-1].number<bar.number&&clip.bars[i-1].start<bar.start)))&&
      (clip.sections===undefined||Array.isArray(clip.sections)&&clip.sections.length<=999&&clip.sections.every(section=>
        section&&vocalBar(section.bar)&&vocalText(section.title,200)&&clip.bars?.some(bar=>bar.number===section.bar)))&&
      validVocalList(clip.parts,64,part=>vocalText(part.role,200)&&part.role.trim()&&validVocalList(part.notes,2200,validVocalNote))))
      throw Error(tr('曲目和声数据无效。'));
  }
  function checkStructure(lib){
    if(!lib||lib.version!==1||!Array.isArray(lib.shows))throw Error(tr('需要 version: 1 和 shows 数组。'));
    const showIds=new Set();
    for(const s of lib.shows){
      if(typeof s.id!=='string'||!/^[A-Za-z0-9_-]+$/.test(s.id)||showIds.has(s.id))throw Error(tr('演出 ID 必须唯一，仅含英文字母、数字、横线和下划线。'));showIds.add(s.id);
      if(!s.stage||!Array.isArray(s.stage.boundary)||s.stage.boundary.length<3||!s.stage.boundary.every(point))throw Error(s.title+tr('：舞台 boundary 至少需要三个有效坐标点。'));
      if(s.pauseAtSteps!==undefined&&typeof s.pauseAtSteps!=='boolean')throw Error(tr('pauseAtSteps 必须为布尔值。'));
      const validControls=points=>points.every(p=>(p.c1===undefined&&p.c2===undefined)||(point(p.c1)&&point(p.c2)));
      if(!validControls(s.stage.boundary))throw Error(tr('舞台曲线需要两个有效控制点。'));
      for(const key of ['actors','props','songs'])if(!Array.isArray(s[key]))throw Error(s.id+tr(' 缺少数组 ')+key);
      s.stage.anchors ||= [];s.stage.walls ||= [];s.stage.backstage ||= [];
      for(const key of ['anchors','walls','backstage'])if(!Array.isArray(s.stage[key]))throw Error(tr('舞台 ')+key+tr(' 必须为数组。'));
      for(const z of [...s.stage.walls,...s.stage.backstage])if(!Array.isArray(z.points)||z.points.length<2||!z.points.every(point)||!validControls(z.points))throw Error(tr('舞台区域或墙坐标无效。'));
      for(const a of s.stage.anchors)if(!point(a))throw Error(tr('舞台标记坐标无效。'));
      for(const o of [...s.actors,...s.props,...s.stage.anchors,...s.stage.walls,...s.stage.backstage])if(!o||typeof o.id!=='string')throw Error(tr('角色、道具和舞台对象需要字符串 ID。'));
      checkPropDefinitions(s.props);
      const songIds=new Set();
      for(const song of s.songs){
        if(!song.id||!/^[A-Za-z0-9_-]+$/.test(song.id)||songIds.has(song.id))throw Error(tr('曲目 ID 无效或重复。'));songIds.add(song.id);
        if(!['timed','steps'].includes(song.mode))throw Error(song.id+tr('：mode 必须为 timed 或 steps。'));
        for(const key of ['castIds','propIds','cues','lyrics','annotations'])song[key] ||= [];
        if(!song.initial||typeof song.initial!=='object')song.initial={};
        for(const key of ['castIds','propIds','cues','lyrics','annotations'])if(!Array.isArray(song[key]))throw Error(song.id+'：'+key+tr(' 必须为数组。'));
        for(const key of ['castIds','propIds'])if(!song[key].every(id=>typeof id==='string'))throw Error(tr('参演名单只能包含字符串 ID。'));
        for(const o of [...song.cues,...song.lyrics,...song.annotations])if(!o||typeof o.id!=='string')throw Error(tr('走台步骤、歌词和记录需要字符串 ID。'));
        for(const c of song.cues){if(!Array.isArray(c.moves))throw Error(tr('每一步都需要 moves 数组。'));for(const m of c.moves)if(!m||typeof m.id!=='string'||!Array.isArray(m.points)||!m.points.every(point)||!validControls(m.points))throw Error(tr('路线需要 ID 及有效坐标 points 数组。'));else {for(const key of ['startOffset','duration'])if(m[key]!==undefined&&(!finite(m[key])||m[key]<0))throw Error(tr('演员移动时间需要非负秒数。'));if(m.facing!==undefined&&m.facing!==null&&!finite(m.facing))throw Error(tr('角色朝向角度必须是有效数字。'));}}
        for(const l of song.lyrics)if(l.speakerIds!==undefined&&(!Array.isArray(l.speakerIds)||!l.speakerIds.every(id=>typeof id==='string')))throw Error(tr('歌词角色需要字符串 ID 数组。'));
        checkCueAttachments(song.cues);checkLightingReminders(song);checkChoreo(song);checkProps(song);
        if(song.vocalPractice!==undefined)checkVocalPractice(song.vocalPractice);
        if(song.rehearsalVideo!==undefined)checkRehearsalVideo(song.rehearsalVideo);
        for(const n of song.annotations)if(n.entityIds!==undefined&&(!Array.isArray(n.entityIds)||!n.entityIds.every(id=>typeof id==='string')))throw Error(tr('记录 entityIds 必须为字符串数组。'));
        if(song.audio&&!safePath(song.audio.file))throw Error(tr('音频必须是曲目文件夹内的相对路径。'));
      }
      checkRehearsalMetadata(s);for(const v of s.versions||[])for(const q of v.snapshot.songs){checkCueAttachments(q.cues);checkLightingReminders(q);}
    }return lib;
  }
  function safePath(path){return typeof path==='string'&&path.length>0&&!path.startsWith('/')&&!path.includes('\\')&&!path.split('/').some(p=>!p||p==='.'||p==='..')&&!/^[a-z]+:/i.test(path);}
  function newSong(title=tr('未命名曲目')){return {id:id('song'),title,notes:'',mode:'steps',audio:null,duration:null,castIds:[],propIds:[],initial:{},lyrics:[],cues:[],annotations:[]};}
  function newShow(title=tr('新演出')){return {id:id('show'),title,notes:'',actors:[],props:[],songs:[newSong(tr('第一首曲目'))],stage:{notes:'',audience:'south',boundary:[{x:-60,y:-35},{x:60,y:-35},{x:60,y:25},{x:-60,y:25,c1:{x:45,y:55},c2:{x:-45,y:55}}],backstage:[{id:'back-left',name:tr('左后台'),notes:'',points:[{x:-85,y:-15},{x:-60,y:-15},{x:-60,y:15},{x:-85,y:15}]},{id:'back-right',name:tr('右后台'),notes:'',points:[{x:60,y:-15},{x:85,y:-15},{x:85,y:15},{x:60,y:15}]}],walls:[{id:'wall-l1',name:tr('左墙上'),notes:'',points:[{x:-60,y:-35},{x:-60,y:-10}]},{id:'wall-l2',name:tr('左墙下'),notes:'',points:[{x:-60,y:10},{x:-60,y:25}]},{id:'wall-r1',name:tr('右墙上'),notes:'',points:[{x:60,y:-35},{x:60,y:-10}]},{id:'wall-r2',name:tr('右墙下'),notes:'',points:[{x:60,y:10},{x:60,y:25}]}],anchors:[{id:'gate-left',name:tr('左入口'),kind:'gate',x:-60,y:0,notes:''},{id:'gate-right',name:tr('右入口'),kind:'gate',x:60,y:0,notes:''},{id:'center',name:tr('中心'),kind:'mark',x:0,y:0,notes:''}]}};}
  // A deterministic data-change marker, not a security hash or an online revision authority.
  function dataFingerprint(value){
    const canonical=x=>x===null||typeof x!=='object'?JSON.stringify(x):Array.isArray(x)?'['+x.map(canonical).join(',')+']':'{'+Object.keys(x).filter(k=>x[k]!==undefined).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k])).join(',')+'}';
    const text=canonical(value);let a=2166136261,b=5381;
    for(let i=0;i<text.length;i++){a=Math.imul(a^text.charCodeAt(i),16777619);b=Math.imul(b,33)^text.charCodeAt(i);}
    return 'data1-'+(a>>>0).toString(16).padStart(8,'0')+(b>>>0).toString(16).padStart(8,'0')+'-'+text.length;
  }
  function showFingerprint(show){const copy=clone(show);delete copy.handoff;delete copy.versions;return dataFingerprint(copy);}
  function handoffState(show){return !show.handoff?'unlabelled':show.handoff.fingerprint===showFingerprint(show)?'same':'changed';}
  const noteTypes=['show','stage','song','entity','cue','move','lyric','annotation','anchor','wall','backstage'];
  function checkRehearsalMetadata(show){
    const h=show.handoff;
    if(h!==undefined&&(!h||typeof h!=='object'||['id','label','createdAt','summary','fingerprint'].some(k=>typeof h[k]!=='string')||!h.id||!h.label||!Number.isFinite(Date.parse(h.createdAt))))throw Error(tr('资料版次格式无效。'));
    if(show.rehearsalList!==undefined&&!Array.isArray(show.rehearsalList))throw Error(tr('排练清单必须为数组。'));
    const ids=new Set(),sources=new Set();
    for(const n of show.rehearsalList||[]){
      if(!n||typeof n.id!=='string'||!n.id||ids.has(n.id)||!noteTypes.includes(n.sourceType)||typeof n.sourceId!=='string'||(n.songId!=null&&typeof n.songId!=='string')||(n.cueId!==undefined&&typeof n.cueId!=='string')||!['discussion','decided','checked'].includes(n.status)||(n.checkedFingerprint!==undefined&&typeof n.checkedFingerprint!=='string'))throw Error(tr('排练清单记录格式无效或 ID 重复。'));
      const key=JSON.stringify([n.songId||null,n.sourceType,n.sourceId]);if(sources.has(key))throw Error(tr('同一备注不能重复加入排练清单。'));ids.add(n.id);sources.add(key);
    }
    if(show.versions!==undefined&&!Array.isArray(show.versions))throw Error(tr('版本记录必须为数组。'));
    const versionIds=new Set();for(const v of show.versions||[]){
      if(!v||['id','label','createdAt','summary'].some(k=>typeof v[k]!=='string')||!v.id||versionIds.has(v.id)||!Number.isFinite(Date.parse(v.createdAt))||(['missingAudio','missingMedia'].some(k=>v[k]!==undefined&&(!Array.isArray(v[k])||!v[k].every(x=>typeof x==='string'))))||!v.snapshot||v.snapshot.id!==show.id||v.snapshot.versions!==undefined||!Array.isArray(v.snapshot.songs)||!v.snapshot.songs.length)throw Error(tr('版本记录格式无效。'));
      versionIds.add(v.id);checkStructure({version:1,shows:[v.snapshot]});
    }
  }
  function noteSource(show,ref){
    const q=show.songs.find(q=>q.id===ref.songId);let obj=null,cue=null,start=null,end=null,entityIds=[];
    switch(ref.sourceType){
      case 'show':if(ref.sourceId===show.id)obj=show;break;
      case 'stage':if(ref.sourceId===show.id)obj=show.stage;break;
      case 'entity':obj=[...show.actors,...show.props].find(e=>e.id===ref.sourceId);if(obj)entityIds=[obj.id];break;
      case 'anchor':case 'wall':case 'backstage':obj=show.stage[{anchor:'anchors',wall:'walls',backstage:'backstage'}[ref.sourceType]].find(o=>o.id===ref.sourceId);break;
      case 'song':if(q?.id===ref.sourceId)obj=q;break;
      case 'cue':cue=q?.cues.find(c=>c.id===ref.sourceId);obj=cue;break;
      case 'move':cue=q?.cues.find(c=>c.moves.some(m=>m.id===ref.sourceId));obj=cue?.moves.find(m=>m.id===ref.sourceId);if(obj)entityIds=[obj.entityId];break;
      case 'lyric':obj=q?.lyrics.find(l=>l.id===ref.sourceId);if(obj){start=obj.start;end=obj.end;}break;
      case 'annotation':obj=q?.annotations.find(a=>a.id===ref.sourceId);if(obj){start=obj.start;end=obj.end;entityIds=obj.entityIds||[];}break;
    }
    if(ref.cueId){cue=q?.cues.find(c=>c.id===ref.cueId);if(!cue)start=end=null;}
    const event=cue&&events(q).find(e=>e.cue.id===cue.id);
    if(event&&(ref.sourceType!=='move'||obj)){const e=ref.sourceType==='move'?moveEvent(event,obj):event;start=e.start;end=ref.sourceType==='move'?e.end:cuePlaybackEnd(event);}
    const missing=!obj||!String(obj.notes||'').trim()||!!ref.cueId&&!cue;
    const fingerprint=dataFingerprint({notes:obj?.notes||'',entityIds,start,end,song:q||null,stage:show.stage,entity:ref.sourceType==='entity'?obj:null});
    return {obj,song:q,cue,start,end,entityIds,title:obj?.title||obj?.name||cue?.title||'',notes:obj?.notes||'',missing,fingerprint,
      stale:ref.status==='checked'&&ref.checkedFingerprint!==fingerprint};
  }
  function annotationRange(show,song,annotation){
    const ref=show.rehearsalList?.find(r=>r.songId===song.id&&r.sourceType==='annotation'&&r.sourceId===annotation.id&&r.cueId);
    if(!ref)return {start:annotation.start,end:annotation.end,missing:false};
    const source=noteSource(show,ref);return {start:source.start,end:source.end,missing:source.missing};
  }
  const api={rehearsalVideoMimes,clone,id,finite,point,segment,bendSegment,insertRoutePoint,removeRoutePoint,insertSharpCorner,convertToPolyline,flatten,along,path,inside,crosses,allowed,events,moveEvent,moveEvents,cuePlaybackEnd,position,basePosition,visualPosition,activePartnerLinks,heldPartners,facingState,facing,activeEffects,approachBeats,actorBeats,normalizeAngle,propKind,propAngle,propEventsFor,propState,actorPropsAt,actorPropEvents,propsOnSetProp,beforeCue,cuePosition,setDestinations,setInitialPositions,removeActions,total,issues,checkStructure,validVocalNote,safePath,newSong,newShow,dataFingerprint,showFingerprint,handoffState,checkRehearsalMetadata,noteSource,annotationRange};
  root.StageCore=api;if(typeof module!=='undefined')module.exports=api;
})(globalThis);
