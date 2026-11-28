// Real Edge DOM/Range tests; extension messaging is replaced by a local fixture.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bootstrap = `
window.messages=[];window.networkCalls=0;window.listeners=[];window.storageListeners=[];
window.currentMode='highlight';
window.fetch=()=>{networkCalls++;throw Error('No network allowed')};
window.testStore=JSON.parse(localStorage.getItem('marks')||'{}');
window.chrome={storage:{onChanged:{addListener(cb){storageListeners.push(cb)}}},runtime:{onMessage:{addListener(cb){listeners.push(cb)}},async sendMessage(m){
messages.push(m);const key=new URL(m.pageUrl||location.href);key.hash='';const k=key.href;
if(m.type==='OPEN_LOOKUP')return {ok:true,data:true};
if(m.type==='GET_CONTENT_STATE')return {ok:true,data:{workMode:currentMode,favorites:{same:{text:'same',meaning:'原有收藏'}},uiTheme:'dark',highlightColor:'#aabbcc',pageHighlightColor:'#ffeeaa',pageHighlightOpacity:60}};
if(m.type==='GET_PAGE_HIGHLIGHTS')return {ok:true,data:testStore[k]||[]};
if(m.type==='ADD_PAGE_HIGHLIGHT'){const list=testStore[k]||[];const a=JSON.stringify(m.anchor);if(!list.some(r=>JSON.stringify(r.anchor)===a))list.push({id:'id-'+Date.now()+'-'+list.length,anchor:m.anchor});testStore[k]=list;localStorage.setItem('marks',JSON.stringify(testStore));return {ok:true,data:list.at(-1)}};
if(m.type==='DELETE_PAGE_HIGHLIGHT'){testStore[k]=(testStore[k]||[]).filter(r=>r.id!==m.id);localStorage.setItem('marks',JSON.stringify(testStore));return {ok:true,data:true}};
throw Error('Unexpected request: '+m.type)
}}};
window.setMode=mode=>{currentMode=mode;for(const cb of listeners)cb({type:'CONTENT_STATE_PATCH',patch:{workMode:mode}},{},()=>{})};
window.menuAdd=text=>new Promise(resolve=>{for(const cb of listeners)if(cb({type:'ADD_SELECTED_PAGE_HIGHLIGHT',text},{},resolve)===true)return;resolve({ok:false})});
window.ui=()=>document.querySelector('[data-wordsprout-root="page-selection"]');
window.button=name=>ui()?.shadowRoot.querySelector('.'+name);
window.visible=name=>!!button(name)&&!ui().hidden&&!button(name).hidden;
window.marks=()=>[...(CSS.highlights.get('wordsprout-page-selection')||[])].map(r=>r.toString());
window.selectRange=(startId,start,endId,end)=>{const r=document.createRange();r.setStart(document.getElementById(startId).firstChild,start);r.setEnd(document.getElementById(endId).firstChild,end);getSelection().removeAllRanges();getSelection().addRange(r);document.dispatchEvent(new MouseEvent('mouseup',{button:0,bubbles:true}));return r.toString()};
`;
const fixture = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Selected range fixture</title><style>body{font:18px/1.8 sans-serif;padding:50px}p{margin:20px 0}</style><script>${bootstrap}</script><script src="/matcher.js" defer></script><script src="/touch-selection.js" defer></script><script src="/page-highlights.js" defer></script><script src="/content.js" defer></script><body><p id="one">same text first</p><p id="two">same text second</p><p>spacer spacer spacer spacer spacer spacer spacer spacer spacer spacer spacer spacer spacer spacer spacer spacer spacer spacer spacer spacer </p><p><span id="cross-a">start </span><strong id="cross-b">bold text</strong><span id="cross-c"> end</span></p><p>trailing trailing trailing trailing trailing trailing trailing trailing trailing trailing trailing trailing trailing trailing trailing trailing trailing trailing trailing trailing </p><div id="dynamic"></div><p id="editable" contenteditable="true">do not translate</p></body>`;
const server = http.createServer(async (req, res) => {
  if (['/matcher.js','/touch-selection.js','/page-highlights.js','/content.js'].includes(req.url)) { res.setHeader('Content-Type','text/javascript'); res.end(await fs.readFile(path.join(root, req.url.slice(1)))); }
  else { res.setHeader('Content-Type','text/html; charset=utf-8'); res.end(fixture); }
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const url='http://127.0.0.1:'+server.address().port+'/article?id=1';
const profile=await fs.mkdtemp(path.join(os.tmpdir(),'wordsprout-ranges-'));
const browser=spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',['--headless=new','--disable-gpu','--no-first-run','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{windowsHide:true,stdio:'ignore'});
const pause=ms=>new Promise(r=>setTimeout(r,ms));
let socket,serial=0;const pending=new Map();
const send=(method,params={},sessionId)=>new Promise((resolve,reject)=>{const id=++serial;pending.set(id,{resolve,reject});socket.send(JSON.stringify({id,method,params,sessionId}))});
let session;
async function evaluate(expression){const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true},session);if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;}
async function wait(expression){for(let i=0;i<100;i++){if(await evaluate(expression))return;await pause(30)}throw Error('Timed out: '+expression)}
try {
  let portInfo;
  for(let i=0;i<150;i++){try{portInfo=await fs.readFile(path.join(profile,'DevToolsActivePort'),'utf8');break}catch{await pause(100)}}
  if(!portInfo)throw Error('Edge did not start');
  const [port,endpoint]=portInfo.trim().split(/\r?\n/);
  socket=new WebSocket('ws://127.0.0.1:'+port+endpoint);
  await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject});
  socket.onmessage=({data})=>{const r=JSON.parse(data),p=pending.get(r.id);if(!p)return;pending.delete(r.id);r.error?p.reject(Error(r.error.message)):p.resolve(r.result)};
  const {targetId}=await send('Target.createTarget',{url:'about:blank'});
  session=(await send('Target.attachToTarget',{targetId,flatten:true})).sessionId;
  await send('Emulation.setDeviceMetricsOverride',{width:360,height:780,deviceScaleFactor:1,mobile:true},session);
  await send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1},session);
  await send('Emulation.setUserAgentOverride',{userAgent:'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/144.0.0.0 Mobile Safari/537.36 EdgA/144.0.0.0'},session);
  await send('Page.navigate',{url},session);
  await wait(`document.readyState==='complete'&&messages.some(m=>m.type==='GET_PAGE_HIGHLIGHTS')`);
  const select=`window.pick=(id,a,b)=>{const r=document.createRange();const node=document.createTreeWalker(document.getElementById(id),4).nextNode();r.setStart(node,a);r.setEnd(node,b);getSelection().removeAllRanges();getSelection().addRange(r)}`;
  await evaluate(select);
  // No mouseup: use native selectionchange after a touch selection.
  await evaluate(`pick('two',0,4)`); await wait(`visible('add')`);
  assert.equal(await evaluate(`button('add').getBoundingClientRect().width`),44);
  await evaluate(`button('add').click()`); await wait(`marks().length===1`);
  assert.equal(await evaluate(`[...CSS.highlights.get('wordsprout-page-selection')][0].startContainer.parentElement.id`),'two');
  // A mobile/desktop DOM difference changes paths without changing the quote/context.
  await evaluate(`Object.values(testStore).flat().forEach(r=>r.portable=true);document.body.prepend(document.createElement('div'));listeners.forEach(cb=>cb({type:'PAGE_HIGHLIGHTS_CHANGED'},{},()=>{}))`);
  await wait(`marks().length===1`);
  assert.equal(await evaluate(`[...CSS.highlights.get('wordsprout-page-selection')][0].startContainer.parentElement.id`),'two');
  // A duplicated quote with no identifying context is skipped rather than guessed.
  assert.equal(await evaluate(`WordSproutPageHighlights.restorePortable({startPath:[999],endPath:[999],startOffset:0,endOffset:4,text:'same',prefix:'',suffix:''},document)===null`),true);
  await evaluate(`getSelection().removeAllRanges();setMode('translate');listeners.forEach(cb=>cb({type:'CONTENT_STATE_PATCH',patch:{autoPopupEnabled:false}},{},()=>{}));pick('one',0,4)`);
  await wait(`!!document.querySelector('[data-wordsprout-root="touch-query"]')&&!document.querySelector('[data-wordsprout-root="touch-query"]').hidden`);
  assert.equal(await evaluate(`messages.filter(m=>m.type==='OPEN_LOOKUP').length`),0);
  await evaluate(`document.querySelector('[data-wordsprout-root="touch-query"]').shadowRoot.querySelector('button').click()`);
  await wait(`messages.some(m=>m.type==='OPEN_LOOKUP'&&m.text==='same')`);
  await evaluate(`pick('editable',0,6)`); await pause(400);
  assert.equal(await evaluate(`document.querySelector('[data-wordsprout-root="touch-query"]').hidden`),true);
  await evaluate(`getSelection().removeAllRanges();setMode('highlight');Object.defineProperty(CSS,'highlights',{value:undefined,configurable:true});listeners.forEach(cb=>cb({type:'PAGE_HIGHLIGHTS_CHANGED'},{},()=>{}))`);
  await wait(`document.querySelector('[data-wordsprout-root="range-overlay"]')?.shadowRoot.querySelectorAll('span').length>0`);
  assert.equal(await evaluate(`networkCalls`),0);
  await evaluate(`pick('two',5,9)`); await wait(`visible('add')`);
  const shot=await send('Page.captureScreenshot',{format:'png'},session);
  await fs.mkdir(path.join(root,'previews'),{recursive:true});
  await fs.writeFile(path.join(root,'previews','mobile-selection.png'),Buffer.from(shot.data,'base64'));
  console.log('Touch emulation passed: selectionchange, query action, manual mark, portable anchors, ambiguous quote, editable exclusion, CSS Highlight fallback, zero automatic queries. Android hardware verification still required.');
} finally { socket?.close(); browser.kill(); server.close(); }
