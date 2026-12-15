// public/nordstern.html = base.html (the original page, untouched) + the changes below + live.css + packages/design-system/iso/town.mjs + live.js.
// sections.mjs holds the recorded evidence, ink.mjs and palette.mjs the colours. Edit those files, then run: node live/build.mjs
import { readFileSync, writeFileSync } from 'node:fs'
import { ink } from './ink.mjs'
import { snap } from './palette.mjs'
import { mapPhone } from '../../../packages/design-system/iso/draw.mjs'
import { payment, results, safes } from './sections.mjs'
const here = (f) => new URL(f, import.meta.url)
const read = (f) => readFileSync(here(f), 'utf8').replaceAll('\r\n', '\n')
let html = read('base.html')
function swap(a, b) {
  if (html.split(a).length !== 2) throw Error('Expected exactly one: ' + a.slice(0, 80))
  html = html.replace(a, () => b)
}

// --- Facts and diagram, checked against docs/submission/EVIDENCE.md (run 12 December 2026, code 3178a18). ---
// The bank deals with the business server, never with the Anchor Platform. Lines end at what they connect.
swap("const routes=['M-650 674L167 310 451 195 710 321 742 306V106','M167 310L362 400 519 400 710 321 1000 204 1258 328 2100 -60','M451 195L571 140H667L742 106','M710 321L904 410H1080L1258 328']",
 "const routes=['M451 195L710 321 742 306V106','M167 310L362 400 519 400 710 321 1000 204 1258 328','M451 195L571 140H667L742 106','M710 321L904 410H1080L1258 328']")
swap(" ${repeat(8,i=>group(290+i*13,252-i*5.15,line('M-4-6l11 12','stroke-width=\"2\"')))}\n ${repeat(9,i=>group(820+i*12,277-i*4.85,line('M-16-17l35 34','stroke-width=\"1.4\"')))}\n",
 ` <path class="fence" d="M289.8 198.7L693.5 13 895.7 106 646.3 220.7 864.8 321.2 710.4 392.2Z" stroke="#000" stroke-width="1.6" stroke-dasharray="7 6" fill="#0000000a"/><text x="392" y="265" transform="rotate(24.7 392 265)" fill="#000" stroke="none" font-size="14" font-weight="600">Run by NordStern</text>\n`)
swap("'451 195L571 140H667L742 106','742 106V306L710 321','710 321L519 400H362L167 310','710 321L1000 204 1258 328'],", "'451 195L571 140H667L742 106','451 195L710 321','167 310L362 400H519L710 321','710 321L1000 204 1258 328'],")
swap("'451 195L571 140H667L742 106','742 106V306L710 321','710 321L519 400H362L167 310']\n", "'451 195L571 140H667L742 106','451 195L710 321','710 321L519 400H362L167 310']\n")
swap('The code includes Razorpay collection, Cashfree payout and Didit identity adapters.', 'The code has adapters for Razorpay and UPI collection, Cashfree payouts, and Didit or Surepass identity checks.')

// The wallet on the map is the same phone the apps show.
html = html.replace(/'<g transform="matrix\(\.8 \.368 0 \.8 -39 -154\.74\)"[\s\S]*?<\/g>'\)/, () => `'${mapPhone}')`)
if (!html.includes(mapPhone)) throw Error('The map phone was not replaced')

// The sample totals above the console are gone; recorded evidence replaces the carousel, the two demos and the question headings.
html = html.replace(/<div class="ledger">[\s\S]*?(?=<div class="consoleHead">)/, '')
function cut(from, to, text) {
  if (html.split(from).length !== 2) throw Error('Expected exactly one: ' + from)
  const i = html.indexOf(from), j = html.indexOf(to, i)
  if (j < 0) throw Error('Missing end: ' + to)
  html = html.slice(0, i) + text + html.slice(j)
}
cut('<div class="case">', '<div class="safes">', payment + '\n')
cut('<article><small>Reflector', '</div>\n</section>\n<dialog id="record">', safes + '\n')
cut("const cases=[\n", 'function withdraw(i){', '')
swap(" if(key==='current')key=cases[pos][0]\n", '')
swap('<section id="audiences">', results + '<section id="audiences">')
// The first recorded image is no longer linked.
cut("'app1':[", "'app2':[", '')

// Hero: the headline above the architecture (the service map, copied in and measured by live.js), and the live app standing in
// the map as the customer wallet. The first scroll is a camera push, as on mercury.com: the camera dives into that
// phone, which straightens out of the isometric plane and grows into the demo while the map and headline scale past.
// No hand, relief or printed screen: the app is real from the first frame. The relief and hand are hidden in live.css.
swap(`  const x=mix(gx+.46*width,cx,lift)
  const y=mix(gy+.682*width,cy,lift)-Math.sin(lift*Math.PI)*h*.075
  const size=mix(width*.646/372,base,lift)*(1+.085*Math.sin(lift*Math.PI))
  const tilt=Math.sin(lift*Math.PI)
  phone.style.transform='translate('+x+'px,'+y+'px) perspective(1400px) rotateY('+(-14*tilt)+'deg) rotateX('+(7*tilt)+'deg) rotateZ('+(-9.3*(1-lift))+'deg) scale('+size+') translate(-50%,-50%)'`,
`  // The map fills the space under the headline. live.js measures it; until then, the wide layout's numbers.
  const art=document.getElementById('heroMap'),g=art?.geo||{x:0,y:-16,w:1420,h:496,ux:1256.1,uy:255.1,uh:132.8,skew:.46}
  // The map sits under the headline; its top 40 units are empty, so it may start a little behind the buttons.
  const top=t>2?24:intro.offsetTop+intro.offsetHeight-14,room=h-top-8,m=Math.min(W*.94/g.w,room/g.h)
  const mapX=(W-g.w*m)/2,mapY=top+(room-g.h*m)/2
  const x0=mapX+(g.ux-g.x)*m,y0=mapY+(g.uy-g.y)*m,s0=g.uh*m/752
  const x=mix(x0,cx,lift),y=mix(y0,cy,lift),size=s0*(base/s0)**lift,k=size/s0,skew=g.skew*(1-ramp(lift,0,.45))
  phone.style.transform='translate('+x+'px,'+y+'px) matrix(1,'+skew+',0,1,0,0) scale('+size+') translate(-50%,-50%)'
  // Everything else is on the same plane: a point at (L,T) moves with the phone, k times as far from it.
  const camera=(el,L,T,tail)=>{el.style.transformOrigin='0 0';el.style.transform='translate('+(x-L+k*(L-x0))+'px,'+(y-T+k*(T-y0))+'px) scale('+k+')'+tail}
  camera(intro,intro.offsetLeft,intro.offsetTop,' translate(-50%,0)')
  if(art){art.style.left=mapX+'px';art.style.top=mapY+'px';art.style.width=g.w*m+'px';art.style.opacity=1-ramp(lift,.3,.6);art.style.visibility=lift>.6?'hidden':'';art.classList.toggle('moving',lift>0);camera(art,mapX,mapY,'')
   const land=document.getElementById('heroTown');if(land){land.style.width=art.style.width;land.style.opacity=1-ramp(lift,.12,.42);land.style.visibility=lift>.42?'hidden':'';land.style.left=art.style.left;land.style.top=art.style.top;land.style.transformOrigin='0 0';land.style.transform=art.style.transform}}
  // Hand-off: from the docked pose to the wallet in the #network map, wherever the map shows it this frame.
  phone.style.opacity=back?1-ramp(back,.85,1):''
  if(back){
   // The map's walk starts at the wallet the phone lands in; on narrow screens this also pans the map to it.
   const first=document.querySelector('#hops button');if(back<1&&first?.getAttribute('aria-pressed')!=='true')first.onclick()
   const map=document.querySelector('#networkArt svg'),c=map.getScreenCTM(),sr=stage.getBoundingClientRect(),q=map.createSVGPoint()
   q.x=g.ux;q.y=g.uy;const o=q.matrixTransform(c),x1=o.x-sr.left,y1=o.y-sr.top,s1=g.uh*c.d/752
   phone.style.transform='translate('+mix(cx,x1,back)+'px,'+mix(cy,y1,back)+'px) matrix(1,'+g.skew*ramp(back,.55,1)+',0,1,0,0) scale('+base*(s1/base)**back+') translate(-50%,-50%)'
  }`)
swap(" phone.style.setProperty('--real',t<1?ramp(t,.25,.44):ramp(demo,.36,.45))", " phone.style.setProperty('--real',t<1?1:ramp(demo,.36,.45))")
swap(" phone.style.setProperty('--printed',1-ramp(t,.22,.71))", " phone.style.setProperty('--printed',0)")
swap(" phone.style.setProperty('--grasp',1-ramp(t,.17,.28))\n phone.classList.toggle('holding',t<.28)", " phone.style.setProperty('--grasp',0)")
// The printed art behind the hero is hidden, so it is neither compiled on load nor drawn on every frame.
swap(' const renderInk=createInk()\n', '')
swap(' if(t<.71)renderInk(W,h,compact,clock,1-ramp(t,.29,.57),paper)\n', '')

// After the receipt the phone hands off to "Inside a NordStern anchor": that section rises under the pinned stage during
// the tour's last screen, the stage's backdrop fades away (handoff.css), and the phone shrinks and tilts into the
// customer-wallet slot of that map, then fades so the map's own phone takes over. One diagram, no copy.
// The tour gains the scroll this takes (3.14 to 3.6, in proportion; the stage leaves near 3.52, so the hand-off ends by 3.5).
swap('#tour{height:345svh', '#tour{height:381svh')
swap('const tourEnd=3.14', 'const tourEnd=3.6')
swap('const focus=ramp(t,3.4,3.75)', 'const focus=0')
swap('const lift=ramp(t,.015,.79)', "const lift=ramp(t,.015,.79),back=ramp(t,3.27,3.5)\n  stage.style.setProperty('--reveal',back);stage.classList.toggle('revealing',back>0)")
swap(' span=tour.offsetHeight-H\n}', " span=tour.offsetHeight-H\n $('#network').style.marginTop=-H+'px'\n}")
swap('phone.style.zoom=demo===1?base:1', 'phone.style.zoom=demo===1&&!back?base:1')
swap('if(demo===1){', "if(demo===1&&!back){\n  const art=document.getElementById('heroMap');if(art)art.style.opacity=0;const land=document.getElementById('heroTown');if(land)land.style.visibility='hidden';phone.style.opacity=''")

// --- Things that made the page look generated. ---
for (const label of ['Service map', 'Reconciliation', 'Developer workspace', 'Integration paths', 'FAQ &amp; resources']) swap(`<small>${label}</small>`, '')
swap('<small>India &nbsp; / &nbsp; Stellar testnet</small><h1>', '<small>India, on Stellar testnet</small><h1>')
swap('<small>India &nbsp; / &nbsp; Stellar testnet</small><h2>', '<h2>')
swap("'<b>0'+number+' / '+title+'</b>", "'<b>'+title+'</b>")
swap("='01 / Test deposit'", "='Test deposit'")
swap("'0'+(step+1)+' / 06  ·  '+(side?'Withdrawal':'Deposit')", "(side?'Withdrawal':'Deposit')+', step '+(step+1)+' of 6'")

// The hero says who does what, and its links carry no arrow before live.js tidies the rest.
html = html.replace(/Connect bank deposits and withdrawals to Stellar\.[^<]*/, 'You bring the bank and the customers. NordStern sets up and runs the servers that connect them to Stellar.')
html = html.replaceAll('>Explore the SDK ↗<', '>Explore the SDK<')
// The other pages of the site. The header list matches lib/nav.ts.
cut('<a href="#product">Product</a>', '<a href="https://docs.nordstern.live">Docs ↗</a></nav>', '<a href="#network">How it works</a><a href="#operators">Console</a><a href="#integrations">Payments</a><a href="#developers">Developers</a><a href="#tested">Test results</a><a href="#guide">Questions</a>')
// The footer of every other page (components/page.tsx and lib/nav.ts), with the same columns.
const gh = 'https://github.com/manovHacksaw/nordstern', docsAt = 'https://docs.nordstern.live'
const columns = {
  Product: { 'Anchor servers': '/anchor-platform', Architecture: '/architecture', Identity: '/identity', Integrations: '/integrations', Security: '/security' },
  Learn: { Documentation: docsAt, Guides: '/guides', Questions: '/faq', 'Test log': gh + '/blob/main/docs/submission/EVIDENCE.md', 'Source code': gh },
  NordStern: { About: '/about', Roadmap: '/roadmap', Contact: '/contact', 'Email us': 'mailto:hello@nordstern.live' },
  Legal: { Privacy: '/privacy', Terms: '/terms', Cookies: '/cookies' },
}
cut('<a class="brand" href="#top"><span class="launch" aria-hidden="true"></span>NordStern</a><a href="https://docs', '</footer>',
 `<nav class="columns" aria-label="Footer">${Object.entries(columns).map(([title, links]) => `<div><h2>${title}</h2><ul>${Object.entries(links).map(([label, href]) => `<li><a href="${href}">${label}</a></li>`).join('')}</ul></div>`).join('')}</nav><p class="fine">Motion by Lenis. Map outlines from Natural Earth.</p>`)

// --- Pitch black in place of green, in the page, its drawings and its WebGL art. ---
html = snap(ink(html))
swap('green=vec3(.095,.294,.218)', 'green=vec3(0.)')
swap('vec3(.13,.36,.25)', 'vec3(0.)')
swap('d[i]=248-224*weight;d[i+1]=246-171*weight;d[i+2]=234-178*weight', 'd[i]=248*(1-weight);d[i+1]=246*(1-weight);d[i+2]=234*(1-weight)')

// One letter spacing for headings and two corner sizes: 4px on controls, 6px on cards. The phone keeps its own.
html = html.replace(/letter-spacing:-\.0(\d+)em/g, (all, n) => (+`.0${n}` > 0.035 ? 'letter-spacing:-.035em' : all))
 .replace(/border-radius:(\d+)px(?=[;}"])/g, (all, n) => (n === '3' || n === '5' ? 'border-radius:4px' : +n >= 7 && +n <= 14 ? 'border-radius:6px' : all))

const add = (tag, text, i) => { html = html.slice(0, i) + text + html.slice(i) }
// town.mjs draws with the map's own helpers, taken from the page after its colours are set.
const kitStart = html.indexOf('const repeat=(n,fn)=>', html.indexOf('/* Oblique drafting coordinates.')), kitEnd = html.indexOf('const stations=[', kitStart)
if (kitStart < 0 || kitEnd < 0) throw Error('The map helpers were not found')
const kit = `const kit=(()=>{${html.slice(kitStart, kitEnd).replaceAll('#hatch', '#explorerHatch')}return {repeat,group,line,oval,textAt,plane,face,paper,shadow,deep,tint,block,drum,footing,processor,hatch:'url(#explorerHatch)'}})()`
add('body', `<script>${kit}\n${read('../../../packages/design-system/iso/town.mjs').replace('export const', 'const')}\nconst town=makeTown(kit).around\n${read('live.js')}</script>`, html.lastIndexOf('</body>'))
add('head', `<style>${read('live.css')}</style><style>${read('handoff.css')}</style>`, html.indexOf('</head>'))
writeFileSync(here('../public/nordstern.html'), html)
console.log('nordstern.html', (html.length / 1e6).toFixed(2), 'MB')
