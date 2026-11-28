// Render the real settings markup/CSS without extension APIs to check layout.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = (await fs.readFile(path.join(root, 'sidepanel.html'), 'utf8')).replace(/<script[^>]*>[\s\S]*?<\/script>/g, '');
const css = await fs.readFile(path.join(root, 'sidepanel.css'), 'utf8');
const server = http.createServer((_req, res) => { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(html.replace(/<link[^>]*stylesheet[^>]*>/, `<style>${css}</style>`)); });
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'wordsprout-settings-'));
const browser = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { windowsHide: true, stdio: 'ignore' });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
let socket, serial = 0;
const pending = new Map();
const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => { const id = ++serial; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params, sessionId })); });
async function evaluate(sessionId, expression) { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text); return r.result.value; }
try {
  let portInfo;
  for (let i = 0; i < 150; i++) { try { portInfo = await fs.readFile(path.join(profile, 'DevToolsActivePort'), 'utf8'); break; } catch { await pause(100); } }
  if (!portInfo) throw new Error('Edge did not start');
  const [port, endpoint] = portInfo.trim().split(/\r?\n/);
  socket = new WebSocket('ws://127.0.0.1:' + port + endpoint);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  socket.onmessage = ({ data }) => { const r = JSON.parse(data), request = pending.get(r.id); if (!request) return; pending.delete(r.id); r.error ? request.reject(new Error(r.error.message)) : request.resolve(r.result); };
  const { targetId } = await send('Target.createTarget', { url: 'http://127.0.0.1:' + server.address().port });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  for (let i = 0; i < 100; i++) { if (await evaluate(sessionId, `document.readyState==='complete' && !!document.querySelector('#settings-view')`)) break; await pause(50); }
  await evaluate(sessionId, `document.querySelector('main').querySelectorAll(':scope > section').forEach(e=>e.hidden=e.id!=='settings-view'); document.querySelectorAll('#settings-view details').forEach(e=>e.open=true); for(const id of ['ai-provider','ai-fallback-provider']) document.getElementById(id).add(new Option('自定义 OpenAI 兼容 API','custom'));`);
  let checks = 0;
  const controlWidths = [];
  for (const width of [280, 360, 640]) for (const size of [80, 90, 100, 110, 120]) for (const theme of ['light', 'dark']) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
    const physicalSize = size * .9;
    await evaluate(sessionId, `document.documentElement.style.setProperty('--font-scale','${physicalSize / 100}'); document.documentElement.dataset.theme='${theme}'; document.querySelector('#font-size').value='${physicalSize}';`);
    await evaluate(sessionId, `document.querySelector('#selection-translation-settings').hidden=true; document.querySelector('#favorite-highlight-settings').hidden=true; document.querySelector('#page-highlight-settings').hidden=false;`);
    const top = await evaluate(sessionId, `(()=>{const row=document.querySelector('.theme-row'),card=row.closest('.preferences'),s=getComputedStyle(card);return {margin:getComputedStyle(row).marginTop,gap:row.getBoundingClientRect().top-card.getBoundingClientRect().top-parseFloat(s.borderTopWidth),padding:parseFloat(s.paddingTop)}})()`);
    if (top.margin !== '0px' || Math.abs(top.gap-top.padding) > .1) throw new Error('Hidden controls left extra space: '+JSON.stringify(top));
    const previews = await evaluate(sessionId, `['highlight-preview','page-highlight-preview'].map(id=>document.getElementById(id).textContent)`);
    if (previews.some(text=>text!=='选中文字')) throw new Error('Inconsistent preview text');
    const metrics = await evaluate(sessionId, `(()=>{const root=document.documentElement, card=document.querySelector('.preferences'), control=document.querySelector('#font-size'); return {overflow:root.scrollWidth>root.clientWidth+1, outside:[...document.querySelectorAll('#settings-view button,#settings-view input,#settings-view select')].filter(e=>e.getBoundingClientRect().width && e.getBoundingClientRect().right>root.clientWidth+1).map(e=>e.id), height:control.getBoundingClientRect().height, padding:parseFloat(getComputedStyle(card).paddingTop), radius:getComputedStyle(control).borderRadius, cardRadius:getComputedStyle(card).borderRadius};})()`);
    if (metrics.overflow || metrics.outside.length || metrics.radius !== metrics.cardRadius) throw new Error(JSON.stringify({ width, size, theme, metrics }));
    const fields = await evaluate(sessionId, `['ai-provider','ai-key','ai-model'].map(id=>getComputedStyle(document.getElementById(id)).borderRadius)`);
    if (new Set(fields).size !== 1 || fields[0] !== metrics.radius) throw new Error('Provider/input radius mismatch: ' + fields);
    if (size === 100) {
      const standard = await evaluate(sessionId, `({label:document.querySelector('#font-size').selectedOptions[0].textContent, rootSize:getComputedStyle(document.documentElement).fontSize})`);
      if (standard.label !== '标准 · 100%' || standard.rootSize !== '14.4px') throw new Error('Standard scale mismatch: ' + JSON.stringify(standard));
    }
    if (width === 360 && theme === 'dark') controlWidths.push(metrics);
    if (theme === 'dark' && ((width === 360 && size === 100) || (width === 280 && size === 120))) {
      const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }, sessionId);
      await fs.mkdir(path.join(root, 'previews'), { recursive: true });
      await fs.writeFile(path.join(root, 'previews', `settings-${width}-${size}.png`), Buffer.from(shot.data, 'base64'));
    }
    for (const accountState of ['form', 'signed-in']) {
      await evaluate(sessionId, `document.querySelector('#account-signed-out').hidden=${accountState === 'signed-in'};document.querySelector('#account-signed-in').hidden=${accountState !== 'signed-in'};document.querySelector('#account-login-form').hidden=false;document.querySelector('#account-open-login').hidden=true;document.querySelector('#account-email-label').textContent='long.email.address.for.a.mobile.user@outlook.com';document.querySelector('#account-sync-status').textContent='11/28 20:31';`);
      const accountOverflow = await evaluate(sessionId, `document.documentElement.scrollWidth>document.documentElement.clientWidth+1 || [...document.querySelectorAll('.account-sync input,.account-sync button')].some(e=>e.getBoundingClientRect().width && e.getBoundingClientRect().right>document.documentElement.clientWidth+1)`);
      if (accountOverflow) throw new Error('Account overflow: '+[width,size,theme,accountState].join('/'));
      if (width===360 && size===100 && theme==='dark') {
        const rect = await evaluate(sessionId, `(()=>{const r=document.querySelector('.account-sync').getBoundingClientRect();return {x:0,y:Math.max(0,r.top-8),width:360,height:r.height+16,scale:1}})()`);
        const preview = await send('Page.captureScreenshot',{format:'png',clip:rect,captureBeyondViewport:true},sessionId);
        await fs.writeFile(path.join(root,'previews','account-sync-'+accountState+'.png'),Buffer.from(preview.data,'base64'));
      }
    }
    checks++;
  }
  if (controlWidths.at(-1).height <= controlWidths[0].height || controlWidths.at(-1).padding <= controlWidths[0].padding) throw new Error('Controls and spacing did not scale');
  await send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1},sessionId);
  for (const width of [320,360,412]) for (const accountState of ['form','signed-in']) {
    await send('Emulation.setDeviceMetricsOverride',{width,height:780,deviceScaleFactor:1,mobile:true},sessionId);
    await evaluate(sessionId, `document.documentElement.style.setProperty('--font-scale','.9');document.documentElement.dataset.theme='dark';document.querySelector('#account-signed-out').hidden=${accountState==='signed-in'};document.querySelector('#account-signed-in').hidden=${accountState!=='signed-in'};document.querySelector('#account-login-form').hidden=false;`);
    const bad=await evaluate(sessionId, `document.documentElement.scrollWidth>document.documentElement.clientWidth+1`);
    if(bad)throw Error('Touch account layout overflow at '+width);
    if(width===360) {
      const rect=await evaluate(sessionId, `(()=>{const r=document.querySelector('.account-sync').getBoundingClientRect();return {x:0,y:Math.max(0,r.top-8),width:360,height:r.height+16,scale:1}})()`);
      const shot=await send('Page.captureScreenshot',{format:'png',clip:rect,captureBeyondViewport:true},sessionId);
      await fs.writeFile(path.join(root,'previews','account-mobile-'+accountState+'.png'),Buffer.from(shot.data,'base64'));
    }
  }
  console.log(`${checks} settings layouts passed: 280/360/640px, all five font sizes, light/dark, advanced settings expanded; account login form and signed-in row checked.`);
} finally { socket?.close(); browser.kill(); server.close(); }
