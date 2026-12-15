// The landing page's isometric drawings, as files any app can show.
// The helpers, bank and network are copied from apps/landing/live/base.html (createPlan). The phone is drawn here,
// and apps/landing/live/build.mjs puts it in that page's map.
// The "-small" ones use the same helpers with fewer, larger parts, so they stay clear at about 44px.
// sync.mjs writes the results into each app.

/* Oblique drafting coordinates. Each service is built in its own local space. */
const repeat=(n,fn)=>Array.from({length:n},(_,i)=>fn(i)).join('')
const group=(x,y,body,extra='')=>'<g transform="translate('+x+' '+y+')" '+extra+'>'+body+'</g>'
const line=(d,attrs='')=>'<path d="'+d+'" '+attrs+'/>'
const oval=(x,y,w,h,fill)=>`<ellipse cx="${x}" cy="${y}" rx="${w}" ry="${h}" fill="${fill}"/>`
const textAt=(x,y,t,size=12)=>`<text x="${x}" y="${y}" font-size="${size}" text-anchor="middle" fill="currentColor" stroke="none">${t}</text>`
const plane=(x,y,z,body)=>`<g transform="matrix(1 .46 -1 .46 ${x-y} ${(x+y)*.46-z})">${body}</g>`
const face=(x,y,z,body)=>`<g transform="matrix(1 .46 0 1 ${x-y} ${(x+y)*.46-z})">${body}</g>`
const paper='#fffefb',shadow='#c9bff7',ink='#45278f',deep='#6b46d1',tint='#ece8fb'
function block(x,y,z,w,d,h,top=paper,left=tint,right=shadow){
 return group(x-y,.46*(x+y)-z,
  line(`M0 0l${w} ${w*.46}v${-h}l${-w} ${-w*.46}Z`,`fill="${left}"`)+
  line(`M${w} ${w*.46}l${-d} ${d*.46}v${-h}l${d} ${-d*.46}Z`,`fill="${right}"`)+
  line(`M0 ${-h}l${w} ${w*.46} -${d} ${d*.46} -${w} ${-w*.46}Z`,`fill="${top}"`)+
  line(`M${-d} ${d*.46}v${-h}l${w} ${w*.46}v${h}Z`,`fill="${left}"`))
}
function drum(x,y,z,r,h,color){
 return group(x-y,(x+y)*.46-z,line(`M${-r} 0a${r} ${r*.46} 0 0 0 ${2*r} 0v${-h}h${-2*r}Z`,`fill="${color}"`)+
 repeat(6,i=>line(`M${r*Math.sin(.2+i*.24)} ${r*.46*Math.cos(.2+i*.24)}v${-h}`,'opacity=".48"'))+oval(0,-h,r,r*.46,paper))
}
const footing=(w,d)=>block(-w/2,-d/2,0,w,d,6,shadow,ink,deep)+block(-w/2,-d/2,6,w,d,6)+
 plane(-w/2,-d/2,12,repeat(4,i=>oval(i%2?w-5:5,i>1?d-5:5,1.5,1.5,ink)))
function bank(){
 return footing(128,96)+repeat(3,i=>block(-58+i*3,-40,12+i*5,116-i*6,82-i*4,5))+
 block(-46,-36,27,92,44,59,tint,shadow,'url(#hatch)')+
 repeat(5,i=>face(-42+i*18,8,27,'<rect y="-43" width="12" height="43" fill="#6b46d1"/>'+line('M6 0V-43M0-31H12','stroke="white"')))+
 repeat(6,i=>{let x=-45+i*18;return block(x-5,18,27,10,10,4)+drum(x,23,31,5.7,3,tint)+drum(x,23,34,4.4,45,tint)+drum(x,23,79,6,5,tint)})+
 block(-54,-40,84,108,74,6)+block(-55,-41,90,110,76,14,paper,paper,deep)+face(0,35,93,textAt(0,0,'B A N K',10))+
 block(-58,-44,104,116,82,4)+face(0,38,108,line('M-55 0L0-30 55 0Z','fill="#ece8fb"')+line('M-42-3L0-24 42-3Z')+'<g class="spin s3">'+textAt(0,-7,'₹',15)+'</g>')+
 line('M-38 -120.52L42 -157.32 97 -102 17 -65.68Z','fill="url(#hatch)"')
}
function network(){
 let points=Array.from({length:6},(_,i)=>[82*Math.cos(i*Math.PI/3),38*Math.sin(i*Math.PI/3)])
 return oval(0,0,104,48,'none')+oval(0,0,100,46,'none')+points.map(([x,y],i)=>line(`M${x} ${y}L0 -45L${-x} ${-y}`,'class="flow" stroke-dasharray="3 3"')+line('M'+x+' '+y+'L'+points[(i+2)%6].join(' '))).join('')+
 points.map(([x,y])=>group(x,y,drum(0,0,0,11,8,tint)+oval(0,-9,5,2.3,deep))).join('')+
 drum(0,0,16,39,12,shadow)+group(0,-52,'<g class="spin s2">'+oval(0,0,33,33,deep)+line('M-23 8L23-13M-23 15L23-6M-18 5A19 19 0 0 1 15-12M18-4A19 19 0 0 1-15 12','stroke="white" stroke-width="3"')+'</g>')
}
/** A phone standing on the plate. (x,y) is the bottom left of its face; `d` is how thick it is. */
function phone(x,y,k,w,h,r,d,screen){
 const body=(i,attrs)=>`<rect x="${i*1.25}" y="${-i*1.15-h}" width="${w}" height="${h}" rx="${r}" ${attrs}/>`
 const sweep=attrs=>repeat(d*2+1,i=>body(d-i/2,attrs))
 return `<g transform="matrix(${k} ${k*.46} 0 ${k} ${x} ${y})">`+
  sweep(`fill="${ink}" stroke-width="${2/k}"`)+sweep(`fill="#ab9ff2" stroke="none"`)+
  `<path d="M${w+d*.62} ${-h*.72-d*.58}v${h*.13}" stroke="${ink}" stroke-width="${d*.4}" stroke-linecap="round"/>`+
  body(0,'fill="#2c2062" stroke="none"')+`<g transform="translate(0 ${-h})">${screen}</g></g>`
}
const bar=(x,y,w,h,fill,r=h/2)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" stroke="none"/>`
const dot=(x,y,r,fill)=>`<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" stroke="none"/>`
/* A wallet app: balance, card, two actions, recent transfers. */
const walletScreen=
 bar(3.5,3.5,71,153,paper,11.5)+bar(29,8,20,5.5,'#2c2062')+
 bar(11,21,20,3,'#b9aeea')+bar(11,28,40,7.5,'#2c2062',2.5)+dot(63,28,5,shadow)+
 bar(9,43,60,38,deep,6)+`<path d="M41 43H63a6 6 0 0 1 6 6V75a6 6 0 0 1-6 6H53Z" fill="#8a74e0" stroke="none"/>`+
 bar(15,50,10,7.5,'#d8d0f8',2)+bar(15,71,24,3,'#d8d0f8')+dot(56,71.5,4,'#fff')+dot(61,71.5,4,'#d8d0f8')+
 bar(9,87,28.5,12,'#2c2062',6)+bar(40.5,87,28.5,12,tint,6)+bar(17,91.8,12.5,2.4,'#fff')+bar(48.5,91.8,12.5,2.4,deep)+
 repeat(3,i=>dot(14.5,110+i*13,4.2,i===1?shadow:tint)+bar(22.5,106.6+i*13,[22,17,20][i],2.8,'#6b5bb8')+bar(22.5,111.4+i*13,12,2,'#cbc1f2')+bar([56,59,54][i],108.4+i*13,[13,10,15][i],3,i===1?'#6b5bb8':'#087553'))+
 bar(28,150,22,2.2,'#2c2062')
const wallet=()=>footing(92,74)+
 `<path d="M-33 -22.5L29 6 62 -9 0 -37.6Z" fill="${shadow}" opacity=".55" stroke="none"/>`+
 '<g class="spin">'+phone(-35.5,-22,.8,78,160,15,5,walletScreen)+'</g>'

/* Small versions: one unit is about one pixel. */
const at=(x,y,z)=>`${x-y} ${(x+y)*.46-z}`
function bankSmall(){
 return block(-17,-13,0,34,26,3,paper,tint,shadow)+block(-13,-9,3,26,17,14,tint,deep,shadow)+
 repeat(4,i=>block(-14.5+i*8.5,9,3,3.5,3.5,14,paper,paper,shadow))+
 block(-17,-13,17,34,26,3,paper,paper,shadow)+
 line(`M${at(17,13,20)}L${at(0,13,33)} ${at(0,-13,33)} ${at(17,-13,20)}Z`,`fill="${shadow}"`)+
 line(`M${at(-17,13,20)}L${at(0,13,33)} ${at(17,13,20)}Z`,`fill="${tint}"`)
}
function coinsSmall(){
 return group(-9,9,drum(0,0,0,13,5,shadow)+drum(0,0,5,13,5,tint))+
 group(9,1,drum(0,0,0,13,5,shadow)+drum(0,0,5,13,5,tint)+drum(0,0,10,13,5,shadow)+drum(0,0,15,13,5,tint)+oval(0,-20,8.5,3.9,deep))
}
function walletSmall(){
 return block(-13,-9,0,26,18,3,paper,tint,shadow)+
 phone(-11.5,-6.5,1,18,36,4.5,3,bar(1.5,1.5,15,33,paper,3.2)+bar(6.5,3.2,5,1.6,'#2c2062')+bar(4,8,7,2,'#2c2062')+bar(3.5,12.5,11,7.5,deep,1.8)+bar(3.5,22.5,11,3.6,'#2c2062')+bar(3.5,28.5,7,1.6,'#b9aeea'))
}

const svg=(box,body)=>`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}" stroke="${ink}" stroke-linejoin="round" stroke-width="1" fill="none" color="${ink}" font-family="system-ui,sans-serif"><defs><pattern id="hatch" width="5" height="5" patternUnits="userSpaceOnUse"><rect width="5" height="5" fill="${tint}" stroke="none"/><path d="M0 0V5" stroke="${deep}"/></pattern></defs>${body}</svg>`

/* Motion for the scene (the website, sign-in screens). Receipts keep the still drawings.
   A turn is a quick scaleX through zero, which reads as a spin on these oblique drawings. Nothing moves for reduced motion. */
const MOTION='<style>@media (prefers-reduced-motion:no-preference){'+
 '.spin{transform-box:fill-box;transform-origin:center;animation:spin 3s cubic-bezier(.6,0,.4,1) infinite}.s2{animation-delay:1s}.s3{animation-delay:2s}'+
 '@keyframes spin{0%{transform:scaleX(1)}16%{transform:scaleX(-1)}32%,100%{transform:scaleX(1)}}'+
 '.flow{animation:flow 1.1s linear infinite}@keyframes flow{to{stroke-dashoffset:-12}}}</style>'
const live=(box,body)=>svg(box,MOTION+body)

/* A rack of three servers on a plate, inside the dashed line that marks what NordStern runs (as on the landing page). */
function server(){
 return footing(108,84)+
  plane(-74,-62,12,'<rect width="148" height="124" stroke-dasharray="7 6" fill="#0000000a"/>')+
  repeat(3,i=>block(-40,-28,12+i*36,80,56,32,paper,tint,shadow)+
   face(-40,28,12+i*36,line('M9 -10H52','stroke-width="2"')+line('M9 -20H52','stroke-width="2"')+oval(66,-15,3.5,3.5,deep)))
}

/* The whole system on one blueprint: bank, NordStern's servers, the Stellar network and a wallet, joined by roads
   that carry money and data, with more anchors and wallets fading out past the edges. Each screen shows a crop of it,
   so every drawing reads as a close-up of the same connected architecture. The bank only ever meets the servers. */
const P={bank:[0,0],server:[300,-138],network:[600,0],wallet:[900,-138],server2:[20,-267],wallet2:[880,129]}
function road([x1,y1],[x2,y2]){
 const d=`M${x1} ${y1}L${x2} ${y2}`
 return [-8,-4,0,4,8].map(o=>`<path d="${d}" transform="translate(0 ${o})" stroke="#a697e3" stroke-width="1.1"/>`).join('')+
  `<path class="flow" d="${d}" stroke="${ink}" stroke-width="2" stroke-dasharray="4 8" opacity=".55"/>`
}
const still=body=>body.replace(/ class="[^"]*"/g,'')
function scene(){
 const at=(name,body,faint)=>group(P[name][0],P[name][1],faint?still(body):body,faint?'opacity=".35"':'')
 return road([-420,193],P.bank)+road(P.bank,P.server)+road(P.server,P.network)+road(P.network,P.wallet)+road(P.wallet,[1320,55])+
  road([-300,-414],P.server2)+road(P.server2,P.server)+road(P.network,P.wallet2)+road(P.wallet2,[1200,276])+
  at('server2',server(),1)+at('server',server())+at('wallet',wallet())+at('bank',bank())+at('network',network())+at('wallet2',wallet(),1)
}
// A close-up centred on one part: its ground point sits a little below the middle, as the drawings rise above it.
const crop=([x,y],w=540,h=440)=>`${x-w/2} ${y-h*.62} ${w} ${h}`

/** file name -> SVG */
export const drawings={
 bank:svg('-118 -164 236 220',bank()),
 network:svg('-108 -90 216 142',network()),
 wallet:svg('-90 -164 180 207',wallet()),
 'scene-bank':live(crop(P.bank),scene()),
 'scene-server':live(crop(P.server),scene()),
 'scene-wallet':live(crop(P.wallet,440,370),scene()),
 'scene-all':live('-160 -440 1220 640',scene()),
 'bank-small':svg('-32 -42 64 60',bankSmall()),
 'coins-small':svg('-27 -30 54 48',coinsSmall()),
 'wallet-small':svg('-27 -46 54 62',walletSmall()),
}

/** The phone without its plate, for the landing map, which draws the plate itself. */
export const mapPhone=wallet().slice(footing(92,74).length)
