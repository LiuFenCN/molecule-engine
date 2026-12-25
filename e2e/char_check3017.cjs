const path=require('path');
const root='D:/Users/79281/.workbuddy/binaries/node/workspace/node_modules';
const { chromium } = require(path.join(root,'playwright'));
const EXE='D:/Users/79281/AppData/Local/ms-playwright/chromium-1208/chrome-win64/chrome.exe';
const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
(async()=>{
  const b=await chromium.launch({executablePath:EXE,args:['--no-sandbox','--disable-dev-shm-usage','--no-proxy-server','--enable-unsafe-swiftshader','--use-angle=swiftshader']});
  const p=await b.newPage({viewport:{width:1440,height:810},userAgent:UA});
  const errs=[];
  p.on('console',m=>{if(m.type()==='error')errs.push(m.text());});
  p.on('response',r=>{if(r.url().includes('char_tex')||r.url().includes('character.glb'))errs.push('RESP '+r.status()+' '+r.url().split('/').pop());});
  await p.goto('http://127.0.0.1:3017/',{waitUntil:'domcontentloaded',timeout:30000});
  let ready=false; try{await p.waitForFunction(()=>window.__galaxyCharReady===true,{timeout:50000});ready=true;}catch(_){}
  await p.waitForTimeout(2000);
  await p.screenshot({path:'e2e/shots/home_char.png'});
  console.log('charReady(3017):',ready);
  console.log('char_tex/glb responses:', errs.filter(e=>e.startsWith('RESP')).join(' | ')||'none');
  console.log('errors:', errs.filter(e=>!e.startsWith('RESP')).join(' | ')||'none');
  await b.close();
})();
