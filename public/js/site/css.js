// أنماط الموقع التعريفي. معزولة داخل Shadow DOM فلا تمس شاشات البرنامج ولا تتأثر بها.
export const siteCss = (img) => `/* مور كاش — الموقع الجديد. الألوان من هوية البرنامج (app.css): بترولي، زيتوني ليموني، وذهبي للأرقام */
:host{display:block;position:relative;overflow-x:clip;background:var(--night);color:var(--ink);font:17px/1.75 "IBM Plex Sans Arabic","Segoe UI",Tahoma,sans-serif;text-align:start;color-scheme:dark;--night:#081312;--deep:#0c2322;--petrol:#0b4a4a;--lime:#b4c83d;--pale:#dbe79a;--gold:#e0b65e;--ink:#f0f4ea;--soft:#b6c6c0;--line:#25403d;--k:"Readex Pro","IBM Plex Sans Arabic",sans-serif;--mark:"Reem Kufi","Readex Pro",sans-serif}
*{box-sizing:border-box;min-width:0}
section[id]{scroll-margin-top:72px}[hidden]{display:none!important}
h1,h2,h3,p,ul,dl,dd{margin:0;padding:0}ul{list-style:none}img{display:block;max-width:100%;height:auto}
h2{font:700 clamp(27px,3.5vw,44px)/1.4 var(--k);text-wrap:balance}h3{font:600 21px/1.45 var(--k)}
a{color:inherit;cursor:pointer}button,input{font:inherit;color:inherit}button{cursor:pointer}
:focus-visible{outline:3px solid var(--lime);outline-offset:3px}
.wrap{width:min(1240px,100% - 40px);margin-inline:auto}.lead{font-size:clamp(17px,1.5vw,20px);color:#d5dfd7;max-width:60ch}.fine{font-size:14.5px;color:var(--soft)}.fine strong{color:var(--ink)}
.row{display:flex;flex-wrap:wrap;gap:12px}.two{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:clamp(28px,6vw,90px);align-items:center}
.top2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:24px clamp(28px,6vw,90px);align-items:end;margin-bottom:clamp(30px,4vw,54px)}
.sub{color:var(--pale);font-size:18px;margin-top:6px}.sub b{font:700 27px/1 var(--k);color:var(--gold);margin-inline-end:4px}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:46px;padding:6px 22px;border-radius:10px;border:1.5px solid var(--lime);background:var(--lime);color:#14200a;font-weight:700;text-decoration:none;transition:background .2s,color .2s}.btn:hover{background:var(--pale)}
.btn.big{min-height:54px;padding-inline:28px}.btn.line{background:transparent;color:var(--ink);border-color:#4d6b66}.btn.line:hover{border-color:var(--lime);background:#12302d}
.hint{font-size:14px;color:var(--soft);text-align:center}

/* حافة مقوسة بين الأقسام */
main>section{position:relative}
.facts::before,.cost::before,.plat::before,.screens::before,.loyal::before,.aud::before,.price::before,.faq::before,.final::before{content:"";position:absolute;inset:-1px 0 auto;height:34px;background:var(--up,var(--night));clip-path:ellipse(46% 100% at 50% 0);z-index:1;pointer-events:none}
.only-menu{display:none}
.nav{position:sticky;top:0;padding-top:env(safe-area-inset-top,0px);z-index:20;background:var(--night);border-bottom:1px solid var(--line)}.nav .wrap{display:flex;align-items:center;gap:22px;min-height:72px}
.logo{display:flex;align-items:center;gap:11px;text-decoration:none;font:700 25px/1 var(--mark)}.logo svg{width:40px}
.nav nav{display:flex;gap:22px;margin-inline:auto}.nav nav a,.enter{text-decoration:none;font-weight:500;font-size:16px;padding:10px 0;color:#d5dfd7}.nav nav a:hover,.enter:hover{color:var(--lime)}
.burger{display:none;width:46px;height:46px;border:1px solid var(--line);border-radius:10px;background:none;place-content:center;gap:7px}.burger i{display:block;width:20px;height:2px;background:currentColor;transition:transform .25s}.burger[aria-expanded=true] i:first-child{transform:translateY(4.5px) rotate(45deg)}.burger[aria-expanded=true] i:last-child{transform:translateY(-4.5px) rotate(-45deg)}

/* البداية */
.hero{overflow:hidden;background:radial-gradient(70% 90% at 22% 55%,#0e3836 0,transparent 70%),var(--night)}
.hero::after{content:"";position:absolute;width:760px;aspect-ratio:1;inset:-120px auto auto -150px;opacity:.1;pointer-events:none;background:no-repeat center/100% url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 400 400' fill='none' stroke='%23b4c83d' stroke-width='1.2'%3E%3Cpath d='M120 80H280V240H160V320H40V280H120Z M160 120H240V200H160Z M108 68H292V252H172V332H28V268H108Z M132 92H268V228H148V308H52V292H132Z M320 280h40v40h-40z'/%3E%3C/svg%3E")}
.hero .wrap{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.16fr);gap:30px;align-items:center;min-height:min(800px,calc(100vh - 73px));padding-block:34px 44px;position:relative;z-index:1}
.what{font-size:16px;color:var(--pale);margin-bottom:14px}
h1{font:500 clamp(25px,2.8vw,37px)/1.45 var(--k)}h1 span{display:block}h1 b{display:block;font-size:1.62em;font-weight:700;line-height:1.35;white-space:nowrap}
.say .lead{margin:14px 0 22px;max-width:48ch}.namer{max-width:470px;margin-bottom:22px}.namer label{font-size:15px;color:var(--soft)}
.namer div{display:flex;align-items:center;gap:10px;border-bottom:2px solid #55736d}.namer div:focus-within{border-color:var(--lime)}
.namer input{flex:1;background:none;border:0;outline:0;font:600 25px/1.4 var(--k);padding:10px 0}.namer input::placeholder{color:#6f8a84}
.namer button{flex:none;width:50px;height:50px;border-radius:50%;border:0;background:var(--lime);display:grid;place-items:center;margin-bottom:6px}.namer svg,.step svg{width:23px;fill:none;stroke:#14200a;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round}
.say .fine{margin-top:14px}
.show{display:flex;flex-direction:column;gap:8px}.show canvas{width:100%;height:clamp(330px,40vw,500px);display:block;touch-action:pan-y;cursor:grab;margin-block:-6px}#c-hero:not([data-ready]){background:url(${img('hero3d')}) center/auto 100% no-repeat}canvas:active{cursor:grabbing}
.chips{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}.chips button{position:relative;text-align:start;display:block;border:1px solid var(--line);background:#0c211f;border-radius:12px;padding:12px 14px;line-height:1.5;transition:border-color .2s,background .2s}
.chips b{display:flex;gap:8px;align-items:center;font:600 16px/1.5 var(--k)}.chips small{font-size:13.5px;color:var(--soft);display:block}.chips .i{width:19px;flex:none;color:var(--lime)}.i{fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round}
.chips button:hover{border-color:#58746f}.chips [aria-pressed=true]{border-color:var(--lime);background:#14302b}

.facts{--up:var(--deep);background:linear-gradient(90deg,#0d2b29,#122a1f);padding:78px 0 40px}
#facts{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:26px}.fact{border-top:1px solid #35544f;padding-top:20px}.fact div{display:flex;align-items:center;gap:13px;font:700 clamp(23px,2.5vw,33px)/1.2 var(--k)}
.fact h3{font-size:19px;margin-top:12px}.fact p{font-size:16px;color:var(--soft)}
.trust{margin-top:42px;padding-top:20px;border-top:1px solid #35544f;color:var(--soft);font-size:16px}.trust b{color:var(--ink);font-size:20px;letter-spacing:.02em;margin-inline:22px 6px}

.pains{padding:clamp(70px,9vw,120px) 0}.pains h3{margin:30px 0 8px;color:var(--pale)}.pains h2+.lead{margin-top:14px}
.book{transform:rotate(-2deg);background:repeating-linear-gradient(#0000 0 55px,#a9bfcf 55px 56px),#f6f2e3;color:#26374c;border-radius:4px 14px 14px 4px;padding:56px 74px 40px 30px;box-shadow:0 26px 50px #0007;position:relative}
.book::before{content:"";position:absolute;inset-block:0;right:54px;width:1.5px;background:#d58a84}.book::after{content:"";position:absolute;inset-block:22px;right:17px;width:15px;background:radial-gradient(circle at 50% 50%,var(--night) 6.5px,#0000 7px) 0 0/15px 44px}
.book li{font:400 clamp(19px,2vw,24px)/56px "Aref Ruqaa",serif;white-space:nowrap;overflow:visible}
.book li span{background:linear-gradient(#b4382c,#b4382c) no-repeat right 82%/0 2px;transition:background-size .7s}.book.seen li span{background-size:100% 2px}.book li:nth-child(2) span{transition-delay:.35s}.book li:nth-child(3) span{transition-delay:.7s}.book li:nth-child(4) span{transition-delay:1.05s}.book li:nth-child(5) span{transition-delay:1.4s}

/* الكوب المفكك */
.cost{height:430vh;background:linear-gradient(#0b3836,#0a2a29 60%,var(--deep))}.pin{position:sticky;top:72px;height:calc(100vh - 72px);overflow:hidden}.pin .wrap{height:100%;display:grid;grid-template-columns:minmax(0,.9fr) minmax(0,1.1fr);gap:30px;align-items:center}
.cupbox{height:100%}.cupbox canvas{width:100%;height:100%;display:block;touch-action:pan-y;cursor:grab}
#cost-say{min-height:3.5em;margin:10px 0 18px;max-width:44ch}.bill .fine{margin-top:20px}
.receipt{background:#fbfaf3;color:#1c2a29;max-width:400px;padding:20px 24px 26px;font-size:17px;clip-path:polygon(0 0,100% 0,100% calc(100% - 9px),95% 100%,90% calc(100% - 9px),85% 100%,80% calc(100% - 9px),75% 100%,70% calc(100% - 9px),65% 100%,60% calc(100% - 9px),55% 100%,50% calc(100% - 9px),45% 100%,40% calc(100% - 9px),35% 100%,30% calc(100% - 9px),25% 100%,20% calc(100% - 9px),15% 100%,10% calc(100% - 9px),5% 100%,0 calc(100% - 9px))}
.receipt div{display:flex;justify-content:space-between;gap:14px;padding:7px 8px;border-bottom:1px dashed #b9c4bd;opacity:.28;transition:opacity .35s,background .35s}.receipt div.on{opacity:1}.receipt div.now{background:#e7efb8}.receipt b{font-variant-numeric:tabular-nums}.receipt small{color:#566a66;font-size:14px;margin-inline-start:6px}
.receipt .left{border:0;margin-top:6px;font:700 22px/1.6 var(--k)}.receipt .left.on{background:var(--petrol);color:#fff}

.quotes{padding:clamp(70px,8vw,110px) 0}.quotes .wrap>div{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(300px,100%),1fr));gap:36px;margin-top:30px}.quotes blockquote{margin:0;font-size:20px;border-top:2px solid var(--lime);padding-top:16px}.quotes figure{margin:0}.quotes figcaption{color:var(--soft);margin-top:10px}
.wa{position:fixed;left:20px;bottom:calc(20px + env(safe-area-inset-bottom,0px));z-index:15;width:56px;height:56px;border-radius:50%;background:#2fb45a;color:#fff;display:grid;place-items:center;box-shadow:0 10px 24px #0008}.wa .i{width:26px}
/* الآيباد وأرقام شاشة البيع */
.tilt{perspective:1700px}.pad{position:relative;border-radius:22px;padding:13px;background:linear-gradient(140deg,#53625f,#16201f 22%,#0d1514 70%,#3b4947);box-shadow:0 2px 0 #6d7d79 inset,0 50px 70px -20px #000a;transform:rotateY(var(--ry,-9deg)) rotateX(var(--rx,5deg));transition:transform .5s cubic-bezier(.2,.7,.2,1);transform-style:preserve-3d}.pad img{border-radius:11px;width:100%}
.pins{position:absolute;inset:0;transform-style:preserve-3d;pointer-events:none}.pins[hidden]{display:none}.pin-n{pointer-events:auto;position:absolute;width:36px;height:36px;margin:-18px;border-radius:50%;border:2px solid var(--lime);background:#0a1a18;font:700 17px/1 var(--k);display:grid;place-items:center;padding:0;transform:translateZ(34px);transition:background .2s,color .2s}.pin-n::after{content:"";position:absolute;inset:-7px}.pin-n:hover,.pin-n[aria-pressed=true]{background:var(--lime);color:#14200a}.pin-n[aria-pressed=true]{box-shadow:0 0 0 7px rgb(180 200 61/.3)}

.plat{--up:var(--deep);background:var(--night);padding:clamp(90px,10vw,140px) 0 clamp(70px,8vw,110px)}

.screens{background:#0d2e2d;padding:clamp(90px,10vw,140px) 0 clamp(80px,9vw,120px)}
.film{display:flex;gap:16px;overflow-x:auto;scroll-snap-type:x proximity;padding:36px max(20px,calc((100vw - 1240px)/2));background:linear-gradient(#071615,#071615) 0 0/100% 100%;scrollbar-color:var(--lime) #0a1f1d;scrollbar-width:thin;border-block:1px solid #24514d;position:relative}
.film button{flex:0 0 clamp(170px,19vw,240px);scroll-snap-align:center;border:2px solid transparent;background:#0c211f;border-radius:10px;padding:6px 6px 8px;text-align:start;opacity:.72;transition:opacity .2s,border-color .2s,transform .25s}.film img{border-radius:6px}.film span{display:block;padding:8px 8px 0;font:600 17px/1.5 var(--k)}.film button:hover{opacity:1;transform:translateY(-4px)}.film [aria-pressed=true]{opacity:1;border-color:var(--lime)}
.viewer{display:grid;grid-template-columns:minmax(0,1.9fr) minmax(0,1fr);gap:clamp(26px,4vw,60px);align-items:center;margin-top:56px}.viewer .pad{--ry:9deg}.viewer .pad.turn{animation:turn .7s cubic-bezier(.4,0,.2,1)}@keyframes turn{50%{transform:rotateY(90deg) scale(.92)}50.01%{transform:rotateY(-90deg) scale(.92)}}
.view-say h3{font-size:30px}.view-say p{color:#d5dfd7;margin:8px 0 22px;min-height:5.3em}.step{width:52px;height:52px;border-radius:50%;border:0;background:var(--lime);display:grid;place-items:center}.step:hover{background:var(--pale)}

.loyal{--up:#0d2e2d;background:var(--night);padding:clamp(96px,11vw,150px) 0}.cardstage{container-type:inline-size;perspective:1300px;display:grid;gap:26px;justify-items:center}
.cardbox{width:min(460px,100%);display:grid;position:relative;transform-style:preserve-3d;transform:rotateX(var(--rx,8deg)) rotateY(calc(var(--ry,-16deg) + var(--flip,0deg)));transition:transform .8s cubic-bezier(.25,.8,.25,1);cursor:pointer}.cardbox:focus-visible{outline-offset:14px}
.tiers,.seg{display:flex;flex-wrap:wrap;gap:4px;padding:5px;border:1px solid var(--line);border-radius:12px;background:#0a1d1b}.tiers button,.seg button{border:0;background:none;border-radius:8px;min-height:44px;padding:4px 18px;font-weight:600;font-size:16px}.tiers [aria-pressed=true],.seg [aria-pressed=true]{background:var(--lime);color:#14200a}
.perks{margin-top:26px}.perks div{display:grid;grid-template-columns:minmax(0,9.5em) minmax(0,1fr);gap:14px;padding:13px 0;border-top:1px solid var(--line)}dt{font:600 19px/1.5 var(--k);color:var(--pale)}dd{color:#d5dfd7;font-size:16.5px}

.aud{--up:var(--night);background:var(--deep);padding:clamp(96px,10vw,140px) 0 clamp(70px,8vw,110px)}
.why-h{margin-top:clamp(70px,8vw,110px)}.why{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:30px 36px;margin-top:32px}.why div{grid-column:span 2;border-top:2px solid var(--lime);padding-top:14px}.why div:nth-child(n+4){grid-column:span 3}.why dt{font-size:23px;color:var(--ink)}

.price{--up:var(--deep);background:var(--night);padding:clamp(96px,10vw,140px) 0 clamp(70px,8vw,110px)}.switches{display:flex;flex-wrap:wrap;gap:10px;justify-content:flex-end}
.plans{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));align-items:stretch}.plan{padding:34px 30px;border:1px solid var(--line);display:flex;flex-direction:column;background:#0b1d1b}.plan:first-child{border-radius:0 18px 18px 0;border-inline-end:0}.plan:last-child{border-radius:18px 0 0 18px;border-inline-start:0}.plan.hot{background:var(--petrol);border-color:var(--lime);border-width:2px;margin-block:-18px;padding-block:50px;border-radius:18px}
.plan h3{font-size:26px}.plan .for{color:var(--soft)}.hot .for,.hot .per{color:#cfe0d8}.amt{font:700 clamp(40px,4.4vw,58px)/1.2 var(--k);color:var(--gold);margin-top:14px}.hot .amt{color:#fff}.per{color:var(--soft);font-size:16px}.plan ul{margin:22px 0 26px;flex:1}.plan li{padding:9px 24px 9px 0;position:relative;font-size:16.5px;line-height:1.6}.plan li::before{content:"";position:absolute;right:0;top:15px;width:11px;height:6px;border:solid var(--lime);border-width:0 0 2.5px 2.5px;transform:rotate(-45deg)}.plan .fine{margin-top:10px;text-align:center}
.chain{margin-top:48px;max-width:75ch}.chain a{color:var(--lime);font-weight:700}

.faq{--up:var(--night);background:var(--deep);padding:clamp(96px,10vw,140px) 0 clamp(90px,10vw,140px)}.ask label{font-size:15px;color:var(--soft)}.ask input{width:100%;min-height:54px;background:#081716;border:1.5px solid #42605b;border-radius:10px;padding:8px 16px;font-size:18px}
.qa{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.15fr);gap:clamp(26px,5vw,70px);align-items:start}#qs button{width:100%;text-align:start;background:none;border:0;border-bottom:1px solid #23413e;padding:14px 14px 14px 0;font-weight:500;font-size:18px;transition:color .2s}#qs button:hover{color:var(--pale)}#qs [aria-expanded=true]{color:var(--lime);font-weight:700}
.ans{position:sticky;top:110px;border:2px solid var(--lime);border-radius:16px;padding:34px;background:#0a1d1b}.ans h3{font-size:27px;margin-bottom:12px}.ans p{font-size:19px;line-height:1.9}

.final{--up:var(--deep);background:linear-gradient(#c3d64c,#a3b733);color:#14200a;min-height:640px;overflow:hidden}.final canvas{position:absolute;inset:0;width:100%;height:100%}.final .wrap{position:relative;padding-top:110px;pointer-events:none;align-items:start}.final a{pointer-events:auto}.final h2{font-size:clamp(40px,6vw,76px)}.final .lead{color:#1c2a0d;margin-bottom:22px;font-weight:500}.final :focus-visible{outline-color:#14200a}
.btn.dark{background:#0a1d1b;border-color:#0a1d1b;color:#fff}.btn.dark:hover{background:var(--petrol)}.btn.ink{background:transparent;border-color:#14200a;color:#14200a}.btn.ink:hover{background:#d4e36f}
.foot{background:#061010;padding:34px 0 calc(34px + env(safe-area-inset-bottom,0px));color:var(--soft);font-size:16px}.foot .wrap{padding-left:74px;display:flex;flex-wrap:wrap;gap:10px 26px;align-items:center}.fname{font:700 23px/1.4 var(--mark);color:var(--ink)}.foot a{text-decoration:none;padding:8px 0}.foot a:hover{color:var(--lime)}.foot span:nth-child(2){margin-inline-end:auto}

@media(max-width:1020px){.nav nav{position:absolute;inset:72px 0 auto;background:#0a1d1b;flex-direction:column;gap:0;padding:8px 20px 20px;border-bottom:1px solid var(--line);display:none}.nav.open nav{display:flex}.nav nav a{font-size:19px;padding:13px 0;border-bottom:1px solid var(--line)}.only-menu{display:block}.burger{display:grid}.nav .logo{margin-inline-end:auto}.enter{display:none}
.chips{grid-template-columns:repeat(2,minmax(0,1fr))}.why div,.why div:nth-child(n+4){grid-column:span 3}}
@media(max-width:760px){:host{font-size:16.5px}.two,.top2,.viewer,.qa,.plans{grid-template-columns:minmax(0,1fr)}.nav .wrap{gap:10px;min-height:64px}.nav nav{inset-block-start:64px}.nav .btn{padding-inline:15px}
.hero .wrap{grid-template-columns:minmax(0,1fr);padding-top:26px;gap:22px}h1{font-size:29px}.say .row .btn{flex:1 1 150px;padding-inline:12px}.hero .wrap{display:flex;flex-direction:column;align-items:stretch;gap:0}.say{display:contents}.show{order:1;margin:0 -6px 26px}.show canvas{order:-1;height:min(88vw,420px)}#c-hero:not([data-ready]){background-size:113.5% auto}.show .hint{order:-1;margin:-10px 0 8px}.namer{order:2;max-width:none;width:100%}.hero .row{order:3}.say .fine{order:4}.say .lead{margin:10px 0 0}
#facts{grid-template-columns:repeat(2,minmax(0,1fr));gap:26px 18px}.fact div{gap:9px}.trust b{margin-inline:0 6px}.trust{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:baseline}
.book{padding:56px 62px 40px 12px}.book::before{right:46px}.book::after{right:13px}.book li{font-size:clamp(14.5px,4.35vw,21px)}
.cost{height:400vh}.pin{top:64px;height:calc(100svh - 64px)}.pin .wrap{grid-template-columns:minmax(0,1fr);grid-template-rows:auto minmax(0,1fr);gap:0;padding-top:40px}.cupbox{order:2}.bill .lead{font-size:16px;margin:4px 0 8px;min-height:3.5em}.bill h2{font-size:27px}.receipt{padding:8px 12px 14px;font-size:15px;max-width:none}.receipt div{padding:3px 6px}.receipt .left{font-size:18px}.bill .fine{margin-top:6px;font-size:13px;line-height:1.5}
.pin-n{width:28px;height:28px;margin:-14px;font-size:14px}.pad{padding:8px;border-radius:15px;--ry:0deg!important}.view-say p{min-height:0;margin-bottom:16px}.viewer{margin-top:34px}.perks div{grid-template-columns:minmax(0,1fr);gap:2px}
.plans{gap:16px}.plan,.plan:first-child,.plan:last-child,.plan.hot{border-radius:16px;border-inline:1px solid var(--line);margin:0;padding:28px 22px}.plan.hot{border:2px solid var(--lime)}.switches{justify-content:flex-start}.seg button{padding-inline:13px}
.ans{position:static;padding:20px;margin:8px 0 16px}.ans h3{display:none}.ans p{font-size:17px}.final{min-height:720px}.final .wrap{padding-top:80px;gap:14px}}
@media(max-width:480px){.why div,.why div:nth-child(n+4){grid-column:1/-1}.nav .logo span{font-size:21px}}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}
/* ================================================================ أسلوب البرنامج على الموقع (قرار المالك 2026-12-18، الخيار ٢)
   أرضية النعناع، شريط بترولي عائم، البطل لوحة بترولية بيها مجسم الآيباد والكوب، وبطاقات بيضاء وأزرار دائرية الأطراف. */
:host{--night:#eef4f2;--deep:#eef4f2;--petrol:#073c3c;--p8:#062c30;--olive:#5f7118;--head:#164c43;--sage:#dbe8d9;--card:#fff;--pale:#5f7118;--gold:#164c43;--ink:#183336;--soft:#55696c;--line:#dce7e5;--text:#375457;--k:"Alexandria","Readex Pro",sans-serif;font-family:"Readex Pro","IBM Plex Sans Arabic","Segoe UI",Tahoma,sans-serif;color-scheme:light}
h2,h3{color:var(--head)}h3{font-family:var(--k)}h2{font-size:clamp(28px,3.3vw,44px)}.lead,.perks dd,dd,.view-say p{color:var(--text)}
main>section::before{display:none!important}
.btn{border-radius:999px;font-weight:600;background:var(--olive);border-color:var(--olive);color:#fff}.btn:hover{background:#4c5b12}.btn.big{min-height:56px;padding-inline:32px}
.btn.line{color:var(--head);border-color:#b9cbc7}.btn.line:hover{background:#fff;border-color:var(--olive)}
/* اللوحات البترولية: نفس ألوان الشريط العلوي بالبرنامج */
.nav .wrap,.hero,.final,.plan.hot{--ink:#fff;--soft:#b9cfca;--text:#cfe0dc;--pale:#cbd97a;--head:#fff;--line:rgb(255 255 255/.18);color:#fff}
.nav .btn,.hero .btn:not(.line),.final .btn:not(.line),.plan.hot .btn{background:var(--lime);border-color:var(--lime);color:var(--p8)}.nav .btn:hover,.hero .btn:not(.line):hover,.final .btn:not(.line):hover,.plan.hot .btn:hover{background:#cbdc5c}
.hero .btn.line,.final .btn.line{color:#fff;border-color:rgb(255 255 255/.3)}.hero .btn.line:hover,.final .btn.line:hover{background:rgb(255 255 255/.08);border-color:var(--lime)}

.nav{background:none;border:0;padding:calc(12px + env(safe-area-inset-top,0px)) 12px 0;pointer-events:none}.nav .wrap{pointer-events:auto;position:relative;width:100%;min-height:64px;padding:8px;padding-inline-start:20px;border-radius:999px;background:var(--p8);box-shadow:0 14px 30px -18px rgb(6 44 48/.7)}
.nav nav{gap:4px}.nav nav a{padding:8px 16px;border-radius:999px;color:#d5e4e0}.nav nav a:hover{background:rgb(255 255 255/.08)}.enter{min-height:46px;display:flex;align-items:center;padding:0 18px;border-radius:999px;border:1px solid rgb(255 255 255/.2);color:#fff}.nav .btn{min-height:48px}.burger{border-radius:50%}

.hero{margin:12px 12px 0;border-radius:32px;background:radial-gradient(70% 90% at 22% 60%,#0d5a58 0,transparent 70%),var(--petrol)}
.hero .wrap{min-height:min(800px,calc(100vh - 100px));padding-block:34px 118px}.hero::after{opacity:.08}
h1{font-weight:600}.chips button{border-radius:18px;border-color:rgb(255 255 255/.14);background:rgb(255 255 255/.05)}.chips button:hover{border-color:rgb(255 255 255/.4)}.chips [aria-pressed=true]{background:rgb(180 200 61/.14);border-color:var(--lime)}
.namer div{border:1px solid rgb(255 255 255/.22);border-radius:999px;background:rgb(255 255 255/.07);padding:5px;padding-inline-start:22px;margin-top:8px}.namer input{font-size:20px;padding:6px 0}.namer input::placeholder{color:#9dbab4}.namer button{margin:0;width:48px;height:48px}

.facts{background:none;padding:0;margin-top:-72px;z-index:2}#facts{gap:14px}.fact{background:var(--card);border:1px solid var(--line);border-radius:22px;padding:20px 24px;box-shadow:0 18px 40px -28px rgb(6 44 48/.5)}.fact div{color:var(--head);font-size:clamp(22px,2.2vw,30px)}.fact h3{font-size:17px;margin-top:6px;color:var(--ink)}
.trust{border:0;margin-top:22px;padding:0;text-align:center}.trust b{display:inline-block;padding:7px 20px;border-radius:999px;background:var(--card);border:1px solid var(--line);color:var(--head);font-size:17px;margin:4px 12px 4px 4px}

h2+.lead{margin-top:12px}.receipt div{min-height:clamp(0px,6.4vh,64px)}
.cost{background:none;margin-top:clamp(40px,6vw,80px)}.pin{top:88px;height:calc(100vh - 88px)}.pin .wrap{grid-template-columns:repeat(2,minmax(0,1fr));gap:20px;align-items:stretch;padding-block:8px 24px}
.bill{background:var(--card);border:1px solid var(--line);border-radius:28px;padding:clamp(20px,2.6vw,36px);display:flex;flex-direction:column;justify-content:center}.cupbox{background:radial-gradient(60% 50% at 50% 46%,#f4f7dd 0,transparent),var(--sage);border-radius:28px;overflow:hidden;height:auto;min-height:0}
#cost-say{margin:6px 0 14px}.receipt{clip-path:none;background:none;padding:0;max-width:none;display:grid;gap:9px;color:var(--ink)}.receipt div{align-items:center;border:2px solid var(--line);border-radius:18px;background:var(--card);padding:9px 18px;font-size:18px;opacity:.5}.receipt div.now{background:#eef3dd;border-color:#a9b83b}.receipt small{font-size:16px;color:var(--soft)}.receipt div:not(:first-child):not(.left) b{color:#a03328}
.receipt .left{margin:4px 0 0;border-radius:999px;padding:12px 26px;font-size:21px;background:var(--olive);border-color:var(--olive);color:#fff}.receipt .left.on{background:var(--olive);color:#fff;box-shadow:0 14px 30px -14px rgb(104 123 27/.7)}.bill .fine{margin-top:14px}

.pains h3{color:var(--olive)}.book{box-shadow:0 30px 50px -24px rgb(6 44 48/.45)}.book::after{background:radial-gradient(circle at 50% 50%,var(--night) 6.5px,#0000 7px) 0 0/15px 44px}
.pad{background:#021d20;box-shadow:0 40px 70px -34px rgb(6 44 48/.7);border-radius:26px}.pad img{border-radius:14px}
.pin-n{background:var(--petrol);color:#fff}.pin-n:hover,.pin-n[aria-pressed=true]{color:var(--p8)}

.plat{background:none;padding-top:clamp(60px,7vw,100px)}.cats{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:20px}.cats button{min-height:48px;padding:0 22px;border-radius:999px;border:1px solid var(--line);background:var(--card);color:var(--text);font-weight:500;font-size:16px}.cats [aria-pressed=true]{background:var(--petrol);border-color:var(--petrol);color:#fff}
.mods{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;align-items:start}.mods details{background:var(--card);border:1px solid var(--line);border-radius:22px;padding:4px 24px}.mods summary{display:grid;grid-template-columns:46px minmax(0,1fr) 18px;gap:14px;align-items:center;padding:16px 0;cursor:pointer;list-style:none}.mods summary::-webkit-details-marker{display:none}
.mods .i{width:46px;height:46px;padding:11px;border-radius:16px;background:#eef3dd;color:var(--olive)}.mods summary b{display:block;font:600 19px/1.5 var(--k);color:var(--head)}.mods summary small{display:block;font-size:15px;line-height:1.5;color:var(--soft)}
.mods summary>i{width:15px;height:15px;background:linear-gradient(var(--olive),var(--olive)) center/100% 2px no-repeat,linear-gradient(var(--olive),var(--olive)) center/2px 100% no-repeat;transition:transform .25s}.mods [open] summary>i{transform:rotate(45deg)}.mods ul{padding-bottom:14px;border-top:1px solid var(--line)}.mods li{position:relative;padding:9px 20px 0 0;font-size:16px;line-height:1.65;color:var(--text)}.mods li::before{content:"";position:absolute;right:2px;top:19px;width:7px;height:7px;border-radius:50%;background:var(--lime)}

.screens{background:none;padding-block:clamp(60px,7vw,100px)}.film{background:none;border:0;padding-block:10px 26px;scrollbar-color:#a9b83b #dde8e5}.film button{background:var(--card);border-color:var(--line);border-radius:20px;padding:8px 8px 10px;opacity:1}.film img{border-radius:13px}.film [aria-pressed=true]{border-color:var(--olive);background:#eef3dd}.viewer{margin-top:34px}.step{background:var(--petrol)}.step:hover{background:#0d4c4b}.step svg{stroke:#fff}

.loyal{background:none;padding:clamp(40px,5vw,70px) 0}.loyal .wrap{background:var(--sage);border-radius:32px;padding:clamp(34px,5vw,72px) clamp(20px,5vw,64px)}.perks div{border-color:rgb(22 76 67/.16)}.perks dt{color:var(--olive)}
.tiers,.seg{border:0;border-radius:999px;background:#d3e0dc}.tiers button,.seg button{border-radius:999px;min-height:46px}.tiers [aria-pressed=true],.seg [aria-pressed=true]{background:#fff;color:var(--ink);box-shadow:0 4px 12px rgb(18 58 58/.12)}.loyal .tiers{background:rgb(22 76 67/.12)}
.aud{background:none;padding-block:clamp(60px,7vw,100px)}.why div{background:var(--card);border:1px solid var(--line);border-radius:22px;padding:10px 10px 14px}
/* نوع المحل: لوحات بلون خلفية الصور، المختارة تنفتح وبيها طلب مثال */
.auds{display:flex;gap:12px}.auds article{--g:#042b1e;position:relative;flex:1 1 0;height:480px;border-radius:28px;overflow:hidden;background:radial-gradient(90% 60% at 50% 110%,#0b5048,transparent),var(--g);color:#fff;transition:flex-grow .6s cubic-bezier(.3,.8,.25,1)}.auds .on{flex-grow:3.7}
.auds button{position:absolute;inset:0;z-index:2;border:0;background:none;text-align:start;border-radius:28px}.auds .on button{pointer-events:none}.auds button:focus-visible{outline-offset:-6px}
.auds h3{position:absolute;right:24px;width:calc(100% - 40px);max-width:300px;top:calc(100% - 100px);color:#fff;font-size:20px;line-height:1.5;transition:top .6s cubic-bezier(.3,.8,.25,1)}.auds .on h3{top:34px;right:34px;font-size:27px}
.auds img{position:absolute;top:84px;left:50%;width:212px;max-width:none;height:212px;transform:translateX(-50%);-webkit-mask:radial-gradient(closest-side,#000 72%,transparent);mask:radial-gradient(closest-side,#000 72%,transparent);transition:left .6s cubic-bezier(.3,.8,.25,1),top .6s cubic-bezier(.3,.8,.25,1),transform .6s}.auds article:not(.on):hover img{transform:translateX(-50%) scale(1.06)}.auds .on img{top:26px;left:166px;transform:translateX(-50%) scale(1.25)}
.aud-x{position:absolute;inset:0;opacity:0;visibility:hidden;transition:opacity .2s}.on .aud-x{opacity:1;visibility:visible;transition:opacity .45s .3s}
.auds ul{position:absolute;right:34px;top:146px;width:min(270px,calc(100% - 372px))}.auds li{color:#d7e4de;font-size:16.5px;line-height:1.65;padding:12px 0;border-top:1px solid rgb(255 255 255/.16)}
.slip{position:absolute;left:26px;bottom:26px;width:280px;background:#fff;color:#183336;border-radius:20px;padding:14px 16px;box-shadow:0 26px 40px -20px rgb(0 0 0/.6);font-size:15px;line-height:1.5}.slip>div{display:flex;justify-content:space-between;gap:12px;padding:5px 0}.slip b{font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap}.slip small{font-size:13px;color:var(--soft);color:#55696c}.slip span small{display:block}.slip .slip-h{border-bottom:1px dashed #c9d6d3;padding:0 0 8px;margin-bottom:4px}.slip .slip-t{background:var(--olive);color:#fff;border-radius:99px;padding:7px 15px;margin-top:6px}.slip p{margin-top:9px;font-size:14px;font-weight:500;color:#164c43;text-align:center}
@media(max-width:1060px){.auds{flex-direction:column}.auds article{flex:none;height:92px;transition:height .5s cubic-bezier(.3,.8,.25,1)}.auds .on{height:450px}.auds h3{top:31px;max-width:calc(100% - 150px)}.auds img{width:120px;height:120px;top:-14px;left:72px}.auds .on img{top:20px;left:166px;width:212px;height:212px}}
@media(max-width:700px){.auds article:not(.on) h3{font-size:18px;white-space:nowrap}.auds .on{height:560px}.auds .on h3{top:24px;right:22px;font-size:23px;max-width:calc(100% - 150px)}.auds h3{right:22px}.auds .on img{width:150px;height:150px;top:-6px;left:72px;transform:translateX(-50%)}.auds ul{top:136px;right:22px;width:calc(100% - 44px)}.auds li{padding:9px 0}.slip{left:18px;right:18px;bottom:18px;width:auto}}
@media(prefers-reduced-motion:reduce){.auds *,.auds article{transition:none!important}}
.why{gap:14px}.why div{padding:20px 24px;border-top:1px solid var(--line)}.why dt{font-size:21px;color:var(--head)}.quotes blockquote{border-top-color:#a9b83b}

.price{background:none;padding-block:clamp(60px,7vw,100px)}.plans{gap:16px}.plan,.plan:first-child,.plan:last-child,.plan.hot{border:1px solid var(--line);border-radius:26px;margin:0;padding:32px 30px;background:var(--card)}.plan.hot{border-color:var(--petrol);background:radial-gradient(120% 90% at 50% 120%,#0b5960 0,transparent 70%),var(--petrol);box-shadow:0 30px 60px -34px rgb(6 44 48/.8)}
.amt{color:var(--head)}.hot .amt{color:var(--lime)}.hot li{color:#dbe8e5}.plan li::before{border-color:var(--olive)}.hot li::before{border-color:var(--lime)}.plan:first-child .btn{background:var(--olive);border-color:var(--olive);color:#fff}.plan:last-child .btn:hover{background:#eef3dd}.chain a{color:var(--olive)}

.faq{background:none;padding-block:clamp(60px,7vw,100px)}.ask input{background:var(--card);border:1px solid var(--line);border-radius:999px;padding-inline:24px;margin-top:6px}#qs{display:grid;gap:8px}#qs button{background:var(--card);border:1px solid var(--line);border-radius:20px;padding:13px 22px;font-size:17px;color:var(--head)}#qs button:hover{color:var(--olive);border-color:#a9b83b}#qs [aria-expanded=true]{background:#eef3dd;border-color:#a9b83b;color:var(--head);font-weight:600}.ans{border:1px solid var(--line);border-radius:26px;background:var(--card)}.ans p{color:var(--text)}.ans a{color:var(--olive);font-weight:600}

.final{margin:0 12px 12px;border-radius:32px;background:radial-gradient(80% 90% at 80% 110%,#0b5960 0,transparent 70%),var(--p8);color:#fff;min-height:600px}.final h2{font-size:clamp(36px,4.6vw,62px)}.final .lead{color:#cfe0dc;font-weight:400}.final :focus-visible{outline-color:var(--lime)}.foot{background:none}.fname{color:var(--head)}.foot a:hover{color:var(--olive)}

@media(max-width:1020px){.nav nav,.nav.open nav{inset:72px 0 auto;border:0;border-radius:24px;background:var(--p8);padding:10px 14px 14px;box-shadow:0 24px 50px -20px rgb(6 44 48/.8)}.nav nav a{border:0;padding:12px 16px}.enter{display:none}.mods{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:760px){.nav{padding-inline:8px}.nav .wrap{padding-inline-start:14px}.nav nav,.nav.open nav{inset-block-start:72px}.hero{margin:10px 8px 0;border-radius:26px}.hero .wrap{width:calc(100% - 36px);padding-bottom:96px}h1 b{font-size:1.5em}.facts{margin-top:-64px}#facts{gap:10px}.fact{padding:15px 16px;border-radius:18px}.fact p{font-size:14.5px;line-height:1.6}.fact h3{font-size:15.5px}
.pin{top:78px;height:calc(100svh - 78px)}.pin .wrap{width:calc(100% - 20px);grid-template-columns:minmax(0,1fr);gap:8px;padding-block:0 8px}.bill{padding:14px 16px;border-radius:22px}.cupbox{border-radius:22px}.bill h2{font-size:24px}#cost-say{margin:0 0 6px;min-height:3.4em;font-size:15px}.receipt{gap:5px}.receipt div{padding:3px 14px;border-radius:13px;font-size:15.5px}.receipt small{font-size:14px}.receipt .left{padding:6px 18px;font-size:17.5px;margin:2px 0 0}.bill .fine{margin-top:6px}
.mods{grid-template-columns:minmax(0,1fr);gap:10px}.mods details{padding-inline:18px}.loyal .wrap{width:calc(100% - 16px)}.tiers button{padding-inline:13px}.ans{background:none;border:0;padding:4px 22px;margin:4px 0 8px}.final{margin:0 8px 8px;border-radius:26px;min-height:660px}.plan,.plan:first-child,.plan:last-child,.plan.hot{border:1px solid var(--line);border-radius:24px;padding:26px 22px}}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}
`;
