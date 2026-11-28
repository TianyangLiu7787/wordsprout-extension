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
const fixture = `<!doctype html><meta charset="utf-8"><title>Selected range fixture</title><style>body{font:18px/1.8 sans-serif;padding:50px}p{margin:20px 0}</style><script>${bootstrap}</script><script src="/matcher.js" defer></script><script src="/touch-selection.js" defer></script><script src="/page-highlights.js" defer></script><script src="/content.js" defer></script><body><p id="one">same text first</p><p id="two">same text second</p><p>spacer spacer spacer spacer spacer spacer spacer spacer spacer spacer spacer spacer spacer spacer spacer spacer spacer spacer spacer spacer </p><p><span id="cross-a">start </span><strong id="cross-b">bold text</strong><span id="cross-c"> end</span></p><p>trailing trailing trailing trailing trailing trailing trailing trailing trailing trailing trailing trailing trailing trailing trailing trailing trailing trailing trailing trailing </p><div id="dynamic"></div></body>`;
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
try{
  let portInfo;for(let i=0;i<150;i++){try{portInfo=await fs.readFile(path.join(profile,'DevToolsActivePort'),'utf8');break}catch{await pause(100)}}
  if(!portInfo)throw Error('Edge did not start');
  const [port,endpoint]=portInfo.trim().split(/\r?\n/);socket=new WebSocket('ws://127.0.0.1:'+port+endpoint);
  await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject});
  socket.onmessage=({data})=>{const r=JSON.parse(data),p=pending.get(r.id);if(!p)return;pending.delete(r.id);r.error?p.reject(Error(r.error.message)):p.resolve(r.result)};
  const {targetId}=await send('Target.createTarget',{url});session=(await send('Target.attachToTarget',{targetId,flatten:true})).sessionId;
  await wait(`document.readyState==='complete'&&!!window.WordSproutPageHighlights&&messages.some(m=>m.type==='GET_PAGE_HIGHLIGHTS')`);
  assert.equal(await evaluate(`document.querySelectorAll('[data-wordsprout-highlight]').length`),0);
  await evaluate(`selectRange('two',0,'two',4)`);await wait(`visible('add')`);
  assert.equal(await evaluate(`button('add').textContent`),'🎨');
  for(const theme of ['light','dark']) {
    await evaluate(`listeners.forEach(cb=>cb({type:'CONTENT_STATE_PATCH',patch:{uiTheme:'${theme}'}},{},()=>{}))`);
    assert.deepEqual(await evaluate(`(()=>{const s=getComputedStyle(button('add'));return [s.backgroundColor,s.borderTopColor,s.color]})()`),['rgb(250, 252, 250)','rgb(221, 231, 223)','rgb(49, 91, 77)']);
  }
  assert.deepEqual(await evaluate(`({w:button('add').getBoundingClientRect().width,h:button('add').getBoundingClientRect().height})`),{w:24,h:24});
  await evaluate(`button('add').click()`);await wait(`marks().length===1`);
  assert.deepEqual(await evaluate(`marks()`),['same']);
  const colorStyle = () => evaluate(`document.querySelector('[data-wordsprout-root="page-selection-style"]').textContent`);
  assert.match(await colorStyle(),/rgba\(255, 238, 170, 0.6\)/);
  await evaluate(`listeners.forEach(cb=>cb({type:'CONTENT_STATE_PATCH',patch:{highlightColor:'#112233'}},{},()=>{}))`);
  assert.match(await colorStyle(),/rgba\(255, 238, 170, 0.6\)/);
  await evaluate(`listeners.forEach(cb=>cb({type:'CONTENT_STATE_PATCH',patch:{pageHighlightColor:'#ff6600'}},{},()=>{}))`);
  assert.match(await colorStyle(),/rgba\(255, 102, 0, 0.6\)/);
  assert.equal(await evaluate(`[...CSS.highlights.get('wordsprout-page-selection')][0].startContainer.parentElement.id`),'two');
  assert.equal(await evaluate(`document.querySelector('#one').childNodes.length`),1);
  await evaluate(`selectRange('cross-a',0,'cross-c',4)`);await wait(`visible('add')`);
  await evaluate(`button('add').click()`);await wait(`marks().length===2`);
  assert.deepEqual(await evaluate(`marks()`),['same','start bold text end']);
  await evaluate(`selectRange('two',0,'two',4)`);await wait(`visible('add')`);await evaluate(`button('add').click()`);await wait(`!visible('add')`);
  assert.equal(await evaluate(`marks().length`),2);
  await send('Page.reload',{},session);await wait(`document.readyState==='complete'&&window.marks&&marks().length===2`);
  await evaluate(`selectRange('one',0,'one',4)`);await wait(`visible('add')`);
  await evaluate(`document.querySelector('#one').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true}));getSelection().removeAllRanges()`);
  assert.equal((await evaluate(`menuAdd('same')`)).ok,true);await wait(`marks().length===3`);
  // Exercise the actual pointer/mouse sequence so a delayed mouseup cannot hide Delete.
  const point=await evaluate(`(()=>{const r=[...CSS.highlights.get('wordsprout-page-selection')][0].getClientRects()[0];return {x:r.left+3,y:r.top+3}})()`);
  await send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point},session);
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...point},session);
  await wait(`visible('remove')`);await pause(80);assert.equal(await evaluate(`visible('remove')`),true);
  for(const theme of ['light','dark']) {
    await evaluate(`listeners.forEach(cb=>cb({type:'CONTENT_STATE_PATCH',patch:{uiTheme:'${theme}'}},{},()=>{}))`);
    assert.deepEqual(await evaluate(`(()=>{const s=getComputedStyle(button('remove'));return [s.backgroundColor,s.borderTopColor,s.color]})()`),['rgb(250, 252, 250)','rgb(221, 231, 223)','rgb(0, 0, 0)']);
  }
  await evaluate(`button('remove').click()`);await wait(`marks().length===2`);
  assert.equal(await evaluate(`Object.values(testStore).flat().length`),2);
  await evaluate(`setMode('silent')`);assert.deepEqual(await evaluate(`marks()`),[]);assert.equal(await evaluate(`visible('add')||visible('remove')`),false);
  await evaluate(`setMode('highlight')`);await wait(`marks().length===2`);
  await evaluate(`document.querySelector('#one').firstChild.nodeValue='edited text first'`);await wait(`marks().length===1`);
  assert.deepEqual(await evaluate(`marks()`),['start bold text end']);
  await evaluate(`history.pushState({},'', '/other?id=2')`);await wait(`marks().length===0`);
  await evaluate(`document.querySelector('#dynamic').textContent='same same same'`);await pause(80);assert.deepEqual(await evaluate(`marks()`),[]);
  await evaluate(`history.pushState({},'', '/article?id=1')`);await wait(`marks().length===1`);
  await evaluate(`setMode('translate')`);assert.deepEqual(await evaluate(`marks()`),[]);
  assert.ok(await evaluate(`document.querySelectorAll('[data-wordsprout-highlight]').length>0`));
  await evaluate(`setMode('highlight')`);await wait(`marks().length===1`);
  assert.equal(await evaluate(`document.querySelectorAll('[data-wordsprout-highlight]').length`),0);
  assert.equal(await evaluate(`networkCalls`),0);
  const allowed=['GET_CONTENT_STATE','GET_PAGE_HIGHLIGHTS','ADD_PAGE_HIGHLIGHT','DELETE_PAGE_HIGHLIGHT'];
  assert.deepEqual(await evaluate(`messages.filter(m=>!${JSON.stringify(allowed)}.includes(m.type)).map(m=>m.type)`),[]);
  console.log('Range interactions passed: duplicate occurrence, multi-node selection, persistence, context menu snapshot, click/delete, mode switching, navigation, stale anchors, zero query requests.');
}finally{socket?.close();browser.kill();server.close()}
