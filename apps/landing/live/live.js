/* Motion layer for nordstern.html. It drives the page's own controls (the map, console and
   SDK preview), so everything stays clickable. Only the opening tour and the map play by
   themselves; the console, test results and SDK preview have a play button. Nothing starts under reduced motion. */
;(()=>{
const all=(s,r=document)=>[...r.querySelectorAll(s)]
const seen=(el,fn,threshold=.35)=>{const o=new IntersectionObserver(([e])=>{if(e.isIntersecting){o.disconnect();fn()}},{threshold});o.observe(el)}

for(const el of scenes)if(el.shadowRoot){const st=document.createElement('style');st.textContent='button.text-white{background:#6b46d1!important}';el.shadowRoot.append(st)}

// 1. Text never animates: headings, checks, captions and code appear as they are.

// The hero's architecture is the service map's own drawing, with nothing selected and without its phone:
// the live app stands in that spot (build.mjs places both). Ids outside <defs> are dropped so none repeat.
{
 const svg=$('#networkArt svg').cloneNode(true),box=document.createElement('div')
 box.id='heroMap';box.setAttribute('aria-hidden','true')
 for(const el of svg.querySelectorAll('[id]'))if(!el.closest('defs'))el.removeAttribute('id')
 for(const el of svg.querySelectorAll('.selected'))el.classList.remove('selected')
 // The map's own faint grid would sit at another scale over the stage's isometric grid (live.css).
 for(const el of svg.querySelectorAll(':scope>path[opacity=".23"]'))el.remove()
 box.append(svg);$('#assembly').before(box)
 // Measure in map units: the frame the map uses at this width, and where its wallet phone stands.
 // shortcut: measured once at load, so a resize across the map's layout breakpoint keeps the first layout; re-clone on resize if that matters.
 // The phone is the station's last child, or the drawing inside it (the design system wraps it in g.spin).
 const station=svg.querySelector('.s5'),art=station.lastElementChild,ph=art.matches('[transform]')?art:art.querySelector('[transform]'),b=ph.getBBox(),pm=ph.transform.baseVal.consolidate().matrix
 const sm=station.transform.baseVal.consolidate()?.matrix??svg.createSVGMatrix(),at=svg.createSVGPoint()
 at.x=b.x+b.width/2;at.y=b.y+b.height/2
 const centre=at.matrixTransform(sm.multiply(pm))
 art.remove()
 const c=svg.viewBox.baseVal
 box.geo={x:c.x,y:c.y,w:c.width,h:c.height,ux:centre.x,uy:centre.y,uh:b.height*pm.d*sm.d,skew:pm.b/pm.d}
 const ns='http://www.w3.org/2000/svg',ring='<path class="ring" d="M-128 0L0 -59 128 0 0 59Z"/>'
 // Services rise while the transfer is with them. The wallet stays put: the live phone stands on it.
 for(const s of svg.querySelectorAll('.station')){
  const lift=document.createElementNS(ns,'g');lift.setAttribute('class','lift')
  if(!s.classList.contains('s5'))for(const k of [...s.children])if(!k.classList.contains('annotation'))lift.append(k)
  s.prepend(lift);lift.insertAdjacentHTML('beforebegin',ring)
 }
 // Past the frame: the rest of the town (town.mjs), around the headline and behind the map.
 const land=document.createElement('div');land.id='heroTown';land.setAttribute('aria-hidden','true');box.before(land)
 const branch=()=>{
  svg.querySelector('.beyond')?.remove()
  land.innerHTML=''
  const g=box.geo,m=parseFloat(box.style.width)/g.w
  if(!(m>0))return
  const ox=parseFloat(box.style.left),oy=parseFloat(box.style.top),U=X=>(X-ox)/m+g.x,V=Y=>(Y-oy)/m+g.y
  // The words' own boxes, not their full-width paragraphs. The camera has not moved yet at load; it scales both alike after.
  const s=stage.getBoundingClientRect(),range=document.createRange()
  const keep=[...intro.children].flatMap(el=>{range.selectNodeContents(el);return [...range.getClientRects()]}).filter(r=>r.width&&r.height).map(r=>[U(r.left-s.left)-14,V(r.top-s.top)-10,U(r.right-s.left)+14,V(r.bottom-s.top)+10])
  const view=[U(0),V(0),U(stage.clientWidth),V(stage.clientHeight)],{picture,names,moving}=town(view,keep),part=(a,b)=>(a/b*100).toFixed(3)+'%'
  // One picture instead of thousands of shapes, which the page would restyle on every frame of the scroll. Its names stay text.
  land.innerHTML='<img alt="" style="left:'+part(view[0]-g.x,g.w)+';top:'+part(view[1]-g.y,g.h)+';width:'+part(view[2]-view[0],g.w)+';height:'+part(view[3]-view[1],g.h)+'"><svg viewBox="'+[g.x,g.y,g.w,g.h].join(' ')+'" stroke="#b5af9c" color="#58554b" fill="none">'+names+'</svg>'
  land.firstChild.src='data:image/svg+xml,'+encodeURIComponent(picture)
  svg.insertAdjacentHTML('afterbegin','<g class="beyond">'+moving+'</g>')
 }
 // During the first scroll a picture of the map stands in for it: enlarging the live drawing redraws all of it on every frame.
 const freeze=()=>{
  const copy=svg.cloneNode(true),g=box.geo,picture=new Image()
  for(const el of copy.querySelectorAll('.beyond,.ring,.transfer,.annotation'))el.remove()
  for(const el of copy.querySelectorAll('.fence')){el.setAttribute('fill','#6b46d1');el.setAttribute('fill-opacity','.11');el.setAttribute('stroke','#45278f');el.setAttribute('stroke-width','2.2');el.nextElementSibling.remove()}
  copy.setAttribute('xmlns','http://www.w3.org/2000/svg');copy.setAttribute('width',g.w*2);copy.setAttribute('height',g.h*2)
  // Drawings that rise past the frame keep their tops: the picture is taller than the map by 200 units each way.
  copy.setAttribute('viewBox',[g.x,g.y-200,g.w,g.h+400].join(' '));copy.setAttribute('height',(g.h+400)*2)
  picture.alt='';picture.className='frozen';picture.style.cssText='width:100%;top:'+(-200/g.h*100)+'%'
  picture.src='data:image/svg+xml,'+encodeURIComponent(new XMLSerializer().serializeToString(copy))
  picture.decode().then(()=>{box.append(picture);box.classList.add('ready')},()=>{})
 }
 drawScene(position,entry,signalClock);branch();freeze()
 let again=0;addEventListener('resize',()=>{clearTimeout(again);again=setTimeout(branch,250)})
}

// 2. Only links that leave the site carry an arrow. It exits by the corner and returns from the other.
for(const el of all('button,a[href^="#"],a[href^="mailto"]'))for(const n of [...el.childNodes])if(n.nodeType===3)n.textContent=n.textContent.replace(/\s*↗/,'')
for(const el of all('a'))for(const n of [...el.childNodes])if(n.nodeType===3&&n.textContent.includes('↗')){
 const [a,b]=n.textContent.split('↗'),s=document.createElement('span');s.className='arw';s.setAttribute('aria-hidden','true');s.innerHTML='<i>↗</i>';n.replaceWith(a,s,b)
}

// 3. The header follows you down the page.
const mark=document.createElement('i');mark.className='navmark';mark.setAttribute('aria-hidden','true');$('#nav').append(mark)
const links={tour:'',network:'#network',operators:'#operators',developers:'#developers',integrations:'#integrations',guide:'#guide',tested:'#tested',audiences:'',pilot:''}
const spy=new IntersectionObserver(es=>{for(const e of es)if(e.isIntersecting){
 const a=links[e.target.id]&&$('#nav a[href="'+links[e.target.id]+'"]');if(!a||innerWidth<=850){mark.style.transform='scaleX(0)';continue}
 mark.style.transform='translateX('+a.offsetLeft+'px) scaleX('+a.offsetWidth/100+')'}},{rootMargin:'-45% 0px -50% 0px'})
for(const id in links)spy.observe(document.getElementById(id))


// 4. A section that can play itself. It stops the moment someone uses it or it leaves the screen.
function live(area,{beat,step,home,onstart,auto}){
 let on=false,visible=false,stopped=!auto,timer=0
 const btn=document.createElement('button');btn.type='button';btn.className='livebtn';home(btn)
 const regions=all('[aria-live]',area)
 function set(v){
  v=v&&!still&&!document.hidden
  if(v===on)return;on=v;area.classList.toggle('playing',v);btn.classList.toggle('on',v);btn.setAttribute('aria-label',v?'Pause this demo':'Play this demo')
  regions.forEach(r=>r.setAttribute('aria-live',v?'off':'polite'))
  clearTimeout(timer);if(v){onstart?.();timer=setTimeout(tick,beat())}
 }
 function tick(){if(!on)return;if(still)return set(false);step();timer=setTimeout(tick,beat())}
 btn.setAttribute('aria-label','Play this demo');btn.onclick=()=>{stopped=on;set(!on)}
 for(const t of ['pointerdown','keydown'])area.addEventListener(t,e=>{if(!e.isTrusted||btn.contains(e.target)||e.key==='Tab')return;stopped=true;set(false)})
 const sync=()=>set(visible&&!stopped)
 new IntersectionObserver(([e])=>{visible=e.isIntersecting;sync()},{rootMargin:'-32% 0px -32% 0px'}).observe(area)
 document.addEventListener('visibilitychange',sync);$('#mode').addEventListener('click',()=>setTimeout(sync))
}

// Service map: the buildings land, then the deposit and the withdrawal walk through them.
const map=$('.mapShell'),art=$('#networkArt'),hops=all('#hops button'),sides=all('#direction button')
all('.station',art).forEach((s,i)=>{s.style.setProperty('--i',i)
 const e=document.createElementNS('http://www.w3.org/2000/svg','path');e.setAttribute('d','M-128 0L0 -59 128 0 0 59Z');e.setAttribute('class','halo');s.prepend(e)})
// No entrance for this map: the tour's phone lands in it, so it must already be whole.
const at=list=>list.findIndex(b=>b.getAttribute('aria-pressed')==='true')
map.style.setProperty('--beat','3200ms')
const mapStep=()=>{const i=at(hops);if(i<5)hops[i+1].onclick();else sides[1-at(sides)].onclick()}
live(map,{auto:true,beat:()=>3200,home:b=>$('#mapRef').before(b),step:mapStep})
// The hero's map plays the same deposit and withdrawal: while the hero is on screen it steps this map, and copies its route and service.
{
 const route=$('#heroMap .transfer'),here=all('#heroMap .station'),there=all('.station',art)
 const mirror=()=>{route.innerHTML=art.querySelector('.transfer').innerHTML;here.forEach((s,i)=>s.classList.toggle('on',there[i].classList.contains('selected')))}
 new MutationObserver(mirror).observe(art.querySelector('.transfer'),{childList:true});mirror()
 setInterval(()=>{if(!still&&!document.hidden&&position<.2&&!map.classList.contains('playing'))mapStep()},2600)
}

// Operator console: events post one by one, then the next transfer opens.
const desk=$('.desk'),auditStep=i=>all('#audit li button')[i]?.onclick()
let ev=2
live(desk,{beat:()=>1900,home:b=>$('.consoleHead small').before(b),onstart(){ev=2},step(){
 if(ev<2){auditStep(++ev);return}
 const open=rows.filter(r=>!r.hidden),i=open.findIndex(r=>r.getAttribute('aria-pressed')==='true')
 open[(i+1)%open.length].onclick();ev=0;auditStep(0)}})

// Test results: pick a run to read its checks, or press play to step through them.
const tabs=all('.runList button'),sheets=all('.sheets>div')
function openRun(i,focus){
 tabs.forEach((t,n)=>{t.setAttribute('aria-selected',n===i);t.tabIndex=n===i?0:-1});sheets.forEach((s,n)=>s.classList.toggle('off',n!==i))
 if(focus)tabs[i].focus()
}
tabs.forEach((t,i)=>{t.onclick=()=>openRun(i)
 t.onkeydown=e=>{const to={ArrowDown:i+1,ArrowRight:i+1,ArrowUp:i-1,ArrowLeft:i-1,Home:0,End:tabs.length-1}[e.key];if(to===undefined)return;e.preventDefault();openRun((to+tabs.length)%tabs.length,true)}})
seen($('.log'),()=>openRun(tabs.findIndex(t=>t.getAttribute('aria-selected')==='true')),.2)
live($('.log'),{beat:()=>3600,home:b=>$('#tested .chapterHead p').append(' ',b),step(){openRun((tabs.findIndex(t=>t.getAttribute('aria-selected')==='true')+1)%tabs.length)}})

// Matched payment: each row is ruled across the three records that agree.
const records=$('.records');if(!still){records.classList.add('unmatched');all('tbody tr',records).forEach((r,i)=>r.style.setProperty('--i',i));seen(records,()=>records.classList.remove('unmatched'),.25)}

// Price guard. Same thresholds as the recorded run: warn at 1%, limit at 3%, a stale price has no opinion.
// One marker moves; the line from the on-chain price to it, and the sentence under it, take the same colour.
const guard=$('#guard'),slide=$('#adjust'),scale=$('.scale'),[word,rest]=$('#verdict').children
function check(){
 const bps=Math.round((slide.value/92.451575-1)*1e4),off=Math.abs(bps),stale=$('#oldFeed').checked,enforce=$('#enforce').checked
 const level=stale?'none':off>=300?'block':off>=100?'warn':'ok',gap=(off/100).toFixed(2)+'% '+(bps<0?'below':'above')+' the on-chain price. '
 guard.dataset.level=level
 scale.style.setProperty('--x',(slide.value-slide.min)/(slide.max-slide.min)*100+'%')
 $('#price').textContent='₹'+(+slide.value).toFixed(2);slide.setAttribute('aria-valuetext','₹'+(+slide.value).toFixed(2))
 const say=level==='none'?['Not compared.','The on-chain price is too old to use. New orders stay open.']
  :level==='ok'?['In range.',(off<1?'Level with the on-chain price. ':gap)+'New orders stay open.']
  :level==='warn'?['Warning.',gap+'New orders stay open, and the warning is recorded.']
  :enforce?['Refused.',gap+'No new order can start.']:['Over the limit.',gap+'Refusing is off, so this is only recorded.']
 if(word.textContent+rest.textContent!==say.join('')){word.textContent=say[0];rest.textContent=say[1]}
}
for(const id of ['adjust','oldFeed','enforce'])$('#'+id).oninput=check
check()

// SDK: the code prints, the request runs, the next call follows.
const lab=$('#build')
let turn=0
live(lab,{beat:()=>turn%2?4200:1500,home:b=>$('#language').before(b),onstart(){turn=0},step(){
 if(turn++%2)endpoints[(selected+1)%3].onclick();else if(!run.disabled)run.onclick()}})

})()
