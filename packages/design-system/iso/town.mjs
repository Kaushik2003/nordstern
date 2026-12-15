/* The town around the service map: every part of the system from README.md's architecture diagram, drawn with the map's
   own helpers (`kit`), at the map's scale and on its axes. The landing hero runs this in the page (apps/landing/live/build.mjs
   puts it there); draw.mjs uses it for the pictures in every other screen. A step along u runs
   right and down, along v left and down; one block of the town is 235 by 108 map units. It is
   ivory on ivory, so the violet map is what you see first; only its streets and the payments on them are violet. */
export const makeTown=kit=>{
const {repeat,group,line,oval,textAt,plane,face,paper,shadow,deep,tint,block,drum,footing,processor,hatch}=kit
const dark='#2c2062',mid='#ab9ff2'
const rect=(x,y,w,h,fill=paper,attrs='')=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" ${attrs}/>`
// The face that looks right: local x runs from the front corner to the back.
const side=(x,y,z,body)=>`<g transform="matrix(1 -.46 0 1 ${x-y} ${(x+y)*.46-z})">${body}</g>`
const windows=(nx,nz,w,h,gx,gz,fill=shadow)=>repeat(nx*nz,i=>rect((i%nx)*gx,-(Math.floor(i/nx)+1)*gz,w,h,i%5===3?deep:fill))
const coins=(x,y,z,n,r=11)=>repeat(n,i=>drum(x,y,z+i*5,r,4,i%2?tint:shadow))+group(x-y,(x+y)*.46-z-n*5+1,oval(0,0,r*.6,r*.28,deep))
const tree=(x,y,z=0,s=1)=>group(x-y,(x+y)*.46-z,`<g transform="scale(${s})">`+oval(0,0,9,4,shadow)+line('M0 0V-12','stroke-width="2.4"')+
 line('M-11 -10L0 -5 11 -10 0 -42Z',`fill="${tint}"`)+line('M0 -5L11 -10 0 -42Z',`fill="${hatch}"`)+line('M0 -5V-42')+'</g>')
const qr=(n,s)=>repeat(n*n,i=>{const a=i%n,b=Math.floor(i/n),eye=(a<3&&b<3)||(a>n-4&&b<3)||(a<3&&b>n-4)
 return !eye&&(a*3+b*5+a*b)%3===0?rect(a*s,b*s,s,s,dark,'stroke="none"'):''})+
 [[0,0],[n-3,0],[0,n-3]].map(([a,b])=>rect(a*s,b*s,3*s,3*s,dark,'stroke="none"')+rect((a+.6)*s,(b+.6)*s,1.8*s,1.8*s,paper,'stroke="none"')+rect((a+1)*s,(b+1)*s,s,s,deep,'stroke="none"')).join('')
/** A standing screen: its face looks left and down. */
const screen=(x,y,z,w,h,body,d=6)=>block(x,y,z,w,d,h,shadow,dark,deep)+face(x,y+d,z,rect(4,-h+4,w-8,h-8,paper)+body)
const rows=(x,y,w,n,g=8)=>repeat(n,i=>line(`M${x} ${y+i*g}h4`,`stroke="${deep}" stroke-width="3"`)+line(`M${x+9} ${y+i*g}h${(w-22)*[.9,.62,.78][i%3]}`,'stroke-width="1.6"')+line(`M${x+w-8} ${y+i*g}h6`,'stroke-width="1.6"'))
const cabinet=(x,y,z,w,d,h,n)=>block(x,y,z,w,d,h,paper,tint,shadow)+
 repeat(n,j=>{const s=(h-6)/n;return face(x+2,y+d,z+4+j*s,rect(0,-s+2,w-4,s-3,j%4===2?deep:paper)+line(`M3 ${-s/2+.5}h${w*.4}M${w-10} ${-s/2+.5}h2`,`stroke-width="1.4" ${j%4===2?'stroke="white"':''}`))})+
 plane(x+3,y+3,z+h,repeat(Math.floor((d-6)/4),j=>line(`M0 ${j*4}h${w-6}`)))+side(x+w,y+d,z,repeat(Math.floor(d/4)-1,j=>line(`M${4+j*4} -4v${8-h}`,'opacity=".5"')))
const branch=(x,y,w,d,h,n)=>block(x,y,12,w,d,4)+block(x+3,y+3,16,w-6,d-6,4)+block(x+7,y+7,20,w-14,d-20,h,tint,shadow,hatch)+
 repeat(n,i=>{const u=x+10+i*(w-20)/(n-1);return drum(u,y+d-9,20,4.6,3,tint)+drum(u,y+d-9,23,3.4,h-6,tint)+drum(u,y+d-9,17+h,4.6,3,tint)})+
 block(x+2,y+2,20+h,w-4,d-4,5)+block(x+4,y+4,25+h,w-8,d-8,9,paper,paper,deep)+face(x+w/2,y+d-4,34+h,line(`M${-w/2+5} 0L0 -17 ${w/2-5} 0Z`,`fill="${tint}"`)+textAt(0,-3,'₹',10))
const handset=(x,y,h,body)=>block(x,y,12,42,7,h,mid,dark,deep)+face(x,y+7,12,rect(3,3-h,36,h-6,paper,'rx="4"')+rect(15,6-h,12,3,dark,'rx="1.5"')+body)

const build={
 platformApi:processor,
 control:()=>footing(116,100)+cabinet(-48,-34,12,28,54,62,6)+cabinet(-12,-34,12,28,54,36,3)+
  // A crane lowers the next anchor's server onto the stack.
  block(30,-36,12,16,16,8,shadow,deep,deep)+group(38+28,.46*(38-28)-20,repeat(7,i=>line(`M-5 ${-i*13}L5 ${-i*13-13}M5 ${-i*13}L-5 ${-i*13-13}M-5 ${-i*13}h10`))+line('M-5 0V-91M5 0V-91','stroke-width="2"'))+
  group(66,4.6-111,line('M-112 -51L18 9M-112 -59L18 1M0 -24L-100 -50M0 -24L14 4M0 -24V0','stroke-width="1.6"')+repeat(10,i=>line(`M${-112+i*13} ${-51+i*6}l6 -5`)))+
  line('M14 -119V-70','stroke-width="1.4"')+cabinet(-10,-34,52,28,50,24,2)+block(-44,30,12,24,10,8,shadow)+block(-12,30,12,24,10,8,tint),
 customerApp:()=>footing(116,96)+screen(-48,-30,12,92,84,line('M4 -66H88')+repeat(3,i=>`<circle cx="${12+i*7}" cy="-73" r="2" fill="${deep}"/>`)+rect(10,-58,40,26,deep)+textAt(30,-41,'₹','14').replace('currentColor','white')+rows(56,-54,30,4)+rect(10,-26,74,14,shadow)+line('M16 -19h30M66 -19h12','stroke-width="2"'))+
  block(-40,6,12,60,20,5,tint)+plane(-36,9,17,repeat(24,i=>rect((i%8)*6.6,Math.floor(i/8)*4.8,5,3.4,i%7===2?deep:paper)))+handset(8,30,54,rect(7,-44,28,14,deep)+rows(8,-23,28,3,6)),
 operator:()=>footing(124,104)+cabinet(-56,-42,12,22,34,70,6)+screen(-28,-40,32,80,66,repeat(7,i=>rect(10+i*8,-12-[16,24,20,32,28,40,36][i],5,[16,24,20,32,28,40,36][i],i===5?deep:shadow))+line('M10 -32L22 -40 34 -34 50 -50 66 -46',`stroke="${deep}" stroke-width="1.8"`)+line('M8 -12H72'))+
  block(-4,-36,12,30,6,20,shadow,tint,deep)+block(-52,10,12,98,24,20,paper,tint,hatch)+face(-48,34,12,repeat(5,i=>rect(i*19,-16,15,12,i===1?deep:paper)))+
  screen(-46,14,36,34,28,rows(7,-20,26,3,6),4)+screen(-6,14,36,34,28,rows(7,-20,26,3,6),4)+plane(-40,24,32,rect(0,0,22,7,shadow)+rect(40,0,22,7,shadow)),
 kyc:()=>footing(118,100)+block(-48,-40,12,90,44,78,tint,paper,hatch)+block(-52,-44,90,98,52,6)+plane(-42,-36,96,repeat(6,i=>line(`M0 ${i*6}h78`)))+
  face(-42,4,20,rect(0,-60,78,54,paper,'rx="4"')+rect(6,-53,24,30,shadow)+`<circle cx="18" cy="-42" r="5.5" fill="${deep}"/>`+line('M9 -24a9 9 0 0 1 18 0Z',`fill="${deep}"`)+line('M37 -48h32M37 -40h24M37 -32h28M6 -15h44','stroke-width="2"')+`<circle cx="66" cy="-16" r="8" fill="${deep}"/>`+line('M62 -16l3 3 6 -6','stroke="white" stroke-width="2"'))+
  repeat(4,i=>block(-46+i*27,24,12,7,16,20,paper,tint,deep)+(i<3?group(-36+i*27-32,.46*(-36+i*27+32)-26,line('M0 0l14 6.4','stroke-width="2.4"')):'')),
 upi:()=>footing(118,108)+block(-48,-44,12,96,88,8)+block(-42,-38,20,84,76,30,tint,paper,hatch)+face(-36,38,20,repeat(5,i=>rect(i*15,-22,11,i===2?22:14,i===2?deep:shadow)+line(`M${i*15+5.5} -22v14`)))+
  block(-48,-44,50,96,88,7)+plane(-40,-36,57,rect(-3,-3,86,78,paper)+`<g transform="translate(5 1)">${qr(11,6.4)}</g>`)+block(52,18,12,5,5,40,paper,tint,deep)+block(47,14,52,14,14,10,deep,shadow,tint),
 customerBanks:()=>footing(124,104)+branch(-56,-46,58,42,34,4)+tree(34,-34,12,1.1)+tree(48,-18,12,.8)+branch(-12,2,64,46,42,5)+tree(-44,30,12),
 recipientBanks:()=>footing(124,104)+block(8,-46,12,44,42,92,tint,paper,hatch)+face(12,-4,14,windows(4,7,6,8,10,12))+block(4,-50,104,52,50,5)+block(18,-36,109,20,18,10,paper,tint,shadow)+branch(-56,-38,56,44,36,4)+branch(-18,8,66,42,30,5),
 payout:()=>footing(124,108)+block(-50,-46,12,100,50,48,tint,paper,hatch)+repeat(4,i=>block(-50+i*25,-46,60,25,50,5+i%2*5,i%2?shadow:paper,tint,deep))+face(-44,4,12,repeat(3,i=>rect(i*31,-32,24,32,shadow)+repeat(5,j=>line(`M${i*31} ${-j*6-3}h24`))))+
  // Payouts leave on a belt.
  block(-50,16,12,104,16,10,shadow,tint,deep)+plane(-50,16,22,repeat(20,i=>line(`M${i*5.2} 0v16`)))+repeat(4,i=>block(-44+i*25,18,22,13,12,9,paper,tint,i===2?deep:shadow))+coins(-38,44,12,4)+coins(-14,44,12,6)+coins(10,44,12,3),
 horizon:()=>footing(128,108)+repeat(4,i=>cabinet(-58+i*29,-46,12,24,38,78,8))+line('M-12 -92L75 -52','stroke-width="3"')+repeat(4,i=>cabinet(-58+i*29,4,12,24,38,44,4)),
 issuer:()=>footing(120,104)+block(-50,-44,12,100,44,44,tint,paper,hatch)+face(-44,0,14,windows(7,2,9,12,13,18))+block(-54,-48,56,108,52,6)+repeat(3,i=>drum(-34+i*34,-22,62,9,30-i*6,i===1?shadow:tint))+
  coins(-40,26,12,8,13)+coins(-10,20,12,12,13)+coins(22,28,12,6,13)+face(30,48,12,`<circle cx="6" cy="-18" r="17" fill="${deep}"/><circle cx="6" cy="-18" r="13" fill="none" stroke="white"/><text x="6" y="-12" text-anchor="middle" font-size="17" fill="white" stroke="none">$</text>`),
 relayer:()=>footing(108,96)+block(-44,-34,12,46,56,34,paper,tint,hatch)+face(-40,22,12,rect(4,-26,12,26,deep)+rect(21,-26,16,12,shadow))+block(-47,-37,46,52,62,5)+repeat(3,i=>drum(-30+i*13,-8,51,4,10,tint))+
  group(40,-8,line('M-17 8L0 -106 17 8M-8 14L0 -106 8 -2',`fill="${tint}" fill-opacity=".5" stroke-width="1.6"`)+repeat(7,i=>{const w=17-i*2.3,n=17-(i+1)*2.3,y=8-i*16;return line(`M${-w} ${y}L${n} ${y-16}M${w} ${y}L${-n} ${y-16}M${-w} ${y}H${w}`)})+`<circle cy="-109" r="4.5" fill="${deep}"/>`+
  repeat(3,i=>line(`M${11+i*8} ${-119-i*6}a${14+i*9} ${14+i*9} 0 0 1 0 ${20+i*12}M${-11-i*8} ${-119-i*6}a${14+i*9} ${14+i*9} 0 0 0 0 ${20+i*12}`,'stroke-width="1.5"'))),
 ledgers:()=>footing(120,108)+repeat(6,i=>block(-46,-42,12+i*14,92,84,10,i%2?tint:paper,i%2?shadow:tint,i%2?deep:hatch)+face(-42,42,12+i*14,repeat(9,j=>rect(j*9.6,-7,6.5,4,(i+j)%4===0?deep:paper)))+(i<5?repeat(3,j=>block(-42+j*38,34,22+i*14,6,6,4,deep)):''))+
  plane(-38,-34,92,repeat(5,i=>line(`M6 ${8+i*13}h44M60 ${8+i*13}h10`,'stroke-width="1.8"'))),
 explorer:()=>footing(124,104)+block(-14,-38,12,34,12,12,shadow,tint,deep)+screen(-48,-38,24,98,74,rect(8,-66,60,9,shadow)+rect(72,-66,18,9,deep)+rows(10,-48,80,6,7))+
  repeat(4,i=>(i?group(-50+i*27-30,.46*(-50+i*27+30)-22,line('M-6 -2.8L0 0','stroke-width="2.4"')):'')+block(-50+i*27,20,12,20,20,20,i===3?deep:paper,tint,hatch)+plane(-46+i*27,24,32,line('M0 0h12v12h-12Z',i===3?'stroke="white"':''))),
 qrPay:()=>footing(112,100)+block(-42,-34,12,84,62,14,paper,tint,hatch)+block(-34,-26,26,62,46,8,shadow,tint,deep)+screen(-34,-30,34,66,72,`<g transform="translate(12 -62)">${qr(11,3.9)}</g>`+line('M14 -12h38','stroke-width="2"'),8)+plane(-28,-4,34,repeat(12,i=>rect((i%4)*13,Math.floor(i/4)*7,10,5,i===11?deep:paper)))+
  block(-30,34,12,52,8,5,tint)+coins(40,34,12,4),
 shops:()=>footing(128,108)+repeat(2,i=>{const x=-56+i*57;return block(x,-42,12,52,56,[58,42][i],tint,paper,hatch)+block(x-2,-44,[70,54][i],56,60,5)+face(x+6,14,12,rect(0,-26,18,26,deep)+rect(23,-24,18,16,shadow)+line('M32 -24v16'))+
   group(x-14,.46*(x+14)-44,repeat(6,j=>line(`M${j*8.6} ${j*3.96}l8.6 3.96l-15 18l-8.6 -3.96Z`,`fill="${j%2?paper:deep}"`)))+(i?'':face(x+6,14,56,windows(4,1,7,8,11,12)))})+tree(-40,42,12,.8)+tree(-4,42,12,.8)+block(22,36,12,24,8,6,shadow),
 registry:()=>footing(120,104)+block(-50,-42,12,100,80,6)+block(-46,-38,18,92,70,72,tint,paper,shadow)+face(-42,32,20,repeat(24,i=>rect((i%6)*14.2,-11.5*(Math.floor(i/6)+1)-Math.floor(i/6)*5,12,14,i%7===3?deep:tint)+line(`M${(i%6)*14.2+4} ${-11.5*(Math.floor(i/6)+1)-Math.floor(i/6)*5+8}h4`,i%7===3?'stroke="white"':'')))+
  side(46,32,18,repeat(16,i=>line(`M${4+i*4} -4v-64`,'opacity=".5"')))+block(-50,-42,90,100,78,6)+repeat(3,i=>drum(-26+i*27,-4,96,11,10+i*5,i===1?shadow:tint)),
 anchors:()=>footing(128,112)+repeat(3,i=>{const x=[-56,2,-28][i],y=[-48,-40,8][i];return block(x,y,12,52,42,5,paper,deep,deep)+cabinet(x+4,y+4,17,16,26,[52,64,42][i],5)+block(x+26,y+4,17,20,20,[26,34,22][i],tint,paper,hatch)+drum(x+36,y+33,17,7,9,shadow)}),
}

// One block along either axis, and where the two halves of the town are centred. The map between them is 1420 wide.
const B=235,H=.46*B,at=(half,i,j)=>[(half<0?55:1365)+i*B,-84+j*H]
// [drawing, label, half, column, row, label height]. Left: India's money and the operator. Right: the Stellar network.
const plots=[
 ['platformApi','Platform API',-1,-1,-3,74],['control','Anchor provisioning',-1,0,-4,132],['kyc','Identity checks',-1,-2,-2,112],
 ['customerApp','Customer app',-1,-1,-1,112],['operator','Operator console',-1,0,0,118],['upi','UPI collections',-1,-1,1,94],
 ['customerBanks','Customers’ banks',-1,-2,2,104],['payout','Payout provider',-1,-1,3,98],['recipientBanks','Recipients’ banks',-1,-2,4,142],
 ['registry','Anchor registry',1,1,-3,126],['anchors','Other anchors',1,0,-4,108],['relayer','Gas relayer',1,2,-2,150],
 ['issuer','USDC issuer',1,1,-1,114],['horizon','Horizon API',1,0,0,130],['ledgers','Stellar ledgers',1,1,1,122],
 ['explorer','Block explorer',1,2,2,124],['qrPay','QR payments',1,1,3,122],['shops','Shops abroad',1,2,4,116],
].map(([art,name,half,i,j,h])=>{const [x,y]=at(half,i,j);return {art,name,x,y,h}})
const groves=[[-1,.15,4.35],[-1,-2,0],[-1,-.05,-2],[1,.05,4.25],[1,2,0],[1,.05,-2]].map(g=>at(...g))
const spot=Object.fromEntries(plots.map(p=>[p.art,[p.x,p.y]]))

// Streets: [points, lines across, buildings they need]. Both avenues end at the map; spurs join them half a block from each door.
const spur=(name,i,j)=>[[spot[name],[spot[name][0]+i*B,spot[name][1]+j*H]],3,[name]]
const link=(a,b)=>[[spot[a],spot[b]],5,[a,b]]
const streets=[
 [[at(-1,-4,-3),[368.7,162]],7,[]],[[at(1,4,-3),[1055,160.7]],7,[]],
 ...['operator','customerApp','kyc'].map(n=>spur(n,-.5,.5)),spur('upi',.5,-.5),
 ...['horizon','issuer','relayer'].map(n=>spur(n,.5,.5)),spur('ledgers',-.5,-.5),
 link('platformApi','control'),link('upi','customerBanks'),link('payout','recipientBanks'),link('registry','anchors'),link('ledgers','explorer'),link('qrPay','shops'),
 // Round the block to the avenue.
 [[spot.platformApi,at(-1,-1.5,-2.5),at(-1,0,-1),at(-1,-1,0)],3,['platformApi']],[[spot.registry,at(1,1.5,-2.5),at(1,0,-1),at(1,1,0)],3,['registry']],
 [[spot.payout,[spot.payout[0]+(400-spot.payout[1])/.46,400],[362,400]],5,['payout']],
 [[spot.qrPay,[spot.qrPay[0]-(448-spot.qrPay[1])/.46,448],[986,448],[710,321]],5,['qrPay']],
].map(([pts,n,needs])=>({pts,n,needs}))

// Parallel lines, mitred at each corner so a street keeps its width through a turn.
function offset(pts,by){
 const normal=(a,b)=>{const l=Math.hypot(b[0]-a[0],b[1]-a[1]);return [-(b[1]-a[1])/l,(b[0]-a[0])/l]}
 return pts.map((q,i)=>{const a=i?normal(pts[i-1],q):normal(q,pts[1]),b=i<pts.length-1?normal(q,pts[i+1]):a
  const k=by/Math.max(.3,1+a[0]*b[0]+a[1]*b[1]);return [q[0]+(a[0]+b[0])*k,q[1]+(a[1]+b[1])*k]})
}
const path=pts=>'M'+pts.map(q=>q.map(n=>n.toFixed(1)).join(' ')).join('L')
// Streets keep the map's violet: `quiet` below only turns lower-case colours to ivory.
const drawStreet=({pts,n})=>repeat(n,i=>line(path(offset(pts,(i-(n-1)/2)*3.6)),'stroke="#AB9FF2" stroke-width="1.15"'))
const packet=({pts},i)=>{const len=pts.slice(1).reduce((t,q,k)=>t+Math.hypot(q[0]-pts[k][0],q[1]-pts[k][1]),0),t=Math.max(3.5,len/90)
 return `<g class="packet" style="offset-path:path('${path(pts)}');animation-duration:${t.toFixed(1)}s;animation-delay:-${(i*1.3%t).toFixed(1)}s" fill="#6b46d1" stroke="white" stroke-width="2"><rect x="-5" y="-5" width="10" height="10" rx="2"/></g>`}
const drawPlot=({art,x,y})=>!art?group(x,y,tree(-16,10,0,1.05)+tree(16,-6,0,.8)+tree(18,24,0,1.2)):group(x,y,line('M-128 0L0 -59 128 0 0 59Z','stroke-dasharray="3 6" opacity=".5"')+build[art]())
const drawLabel=({name,x,y,h})=>group(x,y-h-22,line('M0 5v17')+textAt(0,0,name,19),'class="name"')

// The map's violets as a colour of the same weight: ivory on the website, stone in the apps, which have no beige.
const ivory={'#fffefb':'#f8f6ea','#6b46d1':'#c7c2b0','#45278f':'#c7c2b0','#2c2062':'#b5af9c','#ab9ff2':'#cdc8b7','#d8d0f8':'#e0dccd','#c9bff7':'#e0dccd','#ece8fb':'#efecdd',line:'#b5af9c',hatch:'#d3cebd'}
const stone={'#6b46d1':'#c4c4be','#45278f':'#c4c4be','#2c2062':'#adada6','#ab9ff2':'#cbcbc5','#d8d0f8':'#dededa','#c9bff7':'#dededa','#ece8fb':'#ebebe8',line:'#adada6',hatch:'#cbcbc5'}
const quiet=(svg,tone)=>svg.replace(/#[0-9a-f]{6}\b/g,c=>tone[c]??c).replaceAll(hatch,'url(#townHatch)')

/** `body` in one quiet colour, with the hatching it uses. */
const still=(body,tone)=>`<defs><pattern id="townHatch" width="5" height="5" patternUnits="userSpaceOnUse"><rect width="5" height="5" fill="${tone['#ece8fb']}" stroke="none"/><path d="M0 0V5" stroke="${tone.hatch}"/></pattern></defs><g stroke="${tone.line}" color="#58554b">${quiet(body,tone)}</g>`

/** The town inside `view`, leaving out whatever would touch a box in `keep` (the headline). Boxes are [left, top, right, bottom]. */
const around=(view,keep)=>{
 const hits=(a,b)=>a[0]<b[2]&&a[2]>b[0]&&a[1]<b[3]&&a[3]>b[1]
 const shown=plots.filter(({x,y,h})=>{const box=[x-112,y-h-40,x+112,y+54];return hits([x-60,y-h-20,x+60,y],view)&&!keep.some(k=>hits(box,k))})
 const built=new Set(shown.map(s=>s.art)),crosses=pts=>pts.slice(1).some((q,i)=>samples(24,k=>[pts[i][0]+(q[0]-pts[i][0])*k/24,pts[i][1]+(q[1]-pts[i][1])*k/24]).some(([x,y])=>keep.some(k=>hits([x-8,y-8,x+8,y+8],k))))
 const open=streets.filter(s=>s.needs.every(n=>built.has(n))&&!crosses(s.pts))
 const trees=groves.filter(([x,y])=>!keep.some(k=>hits([x-45,y-50,x+45,y+30],k))).map(([x,y])=>({x,y}))
 const body=open.map(drawStreet).join('')+[...shown,...trees].sort((a,b)=>a.y-b.y).map(drawPlot).join('')
 const names=shown.filter(s=>s.x-90>view[0]&&s.x+90<view[2]&&s.y-s.h-44>view[1]).map(drawLabel).join('')
 const [x,y,w,h]=[view[0],view[1],view[2]-view[0],view[3]-view[1]]
 return {moving:open.map(packet).join(''),names,picture:`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${w}" height="${h}" fill="none" stroke-linejoin="round" font-family="sans-serif">${still(body,ivory)}</svg>`}
}

/** A town filling the frame, for the close-ups in the apps: `places` is [drawing, x, y] on a checkerboard 235 by 108, and a
    street joins each pair of diagonal neighbours. The empty name is a grove. */
const filled=(places,inApp)=>{
 const named=Object.fromEntries(plots.map(p=>[p.art,p])),sites=places.map(([art,x,y])=>({...named[art],art,x,y})),open=[]
 sites.forEach((a,i)=>sites.slice(i+1).forEach(b=>{if(a.art&&b.art&&Math.abs(a.x-b.x)===B&&Math.abs(a.y-b.y)===108)open.push({pts:[[a.x,a.y],[b.x,b.y]],n:5})}))
 return {names:sites.filter(s=>s.art).map(s=>({x:s.x,top:s.y-s.h-40,svg:drawLabel(s)})),
  // Payments go under the buildings, so they come out of one door and into the next.
  picture:open.map(drawStreet).join('')+open.map(packet).join('')+still(sites.sort((a,b)=>a.y-b.y).map(drawPlot).join(''),inApp?stone:ivory)}
}
return {around,filled}
function samples(n,fn){return Array.from({length:n+1},(_,i)=>fn(i))}
}
