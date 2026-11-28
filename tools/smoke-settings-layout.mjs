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
const accountScript = await fs.readFile(path.join(root, 'account-sync.js'));
const server = http.createServer((req, res) => {
  if (req.url === '/account-sync.js') {
    res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
    res.end(accountScript);
    return;
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(html.replace(/<link[^>]*stylesheet[^>]*>/, `<style>${css}</style>`));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'wordsprout-settings-'));
const browser = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { windowsHide: true, stdio: 'ignore' });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
let socket, serial = 0;
const pending = new Map();
const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => { const id = ++serial; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params, sessionId })); });
async function evaluate(sessionId, expression) { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text); return r.result.value; }
const sizes = [80, 90, 100, 110, 120];
const themes = ['light', 'dark'];
async function checkAccount(session, width, size, theme, mobile = false) {
  for (const state of ['collapsed', 'form', 'error', 'signed-in']) {
    const result = await evaluate(session, `(() => {
      const $ = selector => document.querySelector(selector);
      const rect = selector => $(selector).getBoundingClientRect();
      const card = $('.account-sync');
      const state = ${JSON.stringify(state)};
      const signedIn = state === 'signed-in';
      const form = state === 'form' || state === 'error';
      $('#account-signed-out').hidden = signedIn;
      $('#account-signed-in').hidden = !signedIn;
      $('#account-login-form').hidden = !form;
      $('#account-open-login').hidden = form;
      $('#account-email-label').textContent = 'long.email.address.for.a.mobile.user@outlook.com';
      $('#account-sync-status').textContent = '上次同步：11/28 20:31';
      $('#account-error').hidden = state !== 'error';
      $('#account-error').textContent = state === 'error' ? '账号服务出现异常，请稍后重试。' : '';
      const intro = $('.account-intro');
      const action = form ? '#account-login-form' : '#account-open-login';
      const code = rect('#account-code'), send = rect('#account-send-code');
      const login = rect('#account-login'), email = rect('#account-email');
      const errors = [];
      const matchStyle = (account, api, properties) => {
        const a = getComputedStyle($(account)), b = getComputedStyle($(api));
        for (const property of properties) if (a[property] !== b[property]) errors.push(account + ' ' + property);
      };
      if (card.previousElementSibling !== $('.ai-preferences') || card.nextElementSibling) errors.push('account order');
      if (document.documentElement.scrollWidth > innerWidth + 1) errors.push('page overflow');
      const bounds = card.getBoundingClientRect();
      for (const control of card.querySelectorAll('button,input')) {
        const box = control.getBoundingClientRect();
        if (box.width && (box.left < bounds.left || box.right > bounds.right)) errors.push(control.id);
      }
      matchStyle('.account-sync', '.ai-preferences', ['paddingTop', 'paddingLeft', 'borderRadius', 'borderColor', 'backgroundColor']);
      matchStyle('#account-title', '.ai-preferences h2', ['fontSize', 'fontWeight', 'marginBottom']);
      if (!signedIn) {
        matchStyle('.account-intro', '.ai-preferences > p', ['fontSize', 'lineHeight', 'color']);
        if (rect(action).top < intro.getBoundingClientRect().bottom) errors.push('intro spacing');
        if (getComputedStyle(intro).textDecorationLine !== 'none' || intro.textContent !== '登录后，在手机与电脑间同步收藏和笔记。') errors.push('intro');
        if (Math.abs(rect(action).left - intro.getBoundingClientRect().left) > .5) errors.push('intro alignment');
      }
      if (form) {
        matchStyle('[for="account-email"]', '[for="ai-key"]', ['fontSize', 'fontWeight', 'color', 'marginBottom']);
        matchStyle('#account-email', '#ai-key', ['fontSize', 'paddingTop', 'borderRadius', 'backgroundColor', 'borderColor']);
        matchStyle('#account-login', '#ai-save-settings', ['fontSize', 'paddingTop', 'borderRadius', 'backgroundColor', 'borderColor']);
        if (${mobile} && [email, code, send, login].some(box => box.height < 44)) errors.push('touch target height');
        if (!${mobile} && Math.abs(email.height - rect('#ai-key').height) > .5) errors.push('input height');
        if (send.top === code.top && Math.abs(send.height - code.height) > .5) errors.push('code control alignment');
        if (login.width >= email.width || Math.abs(login.left - email.left) > .5 || login.top < Math.max(code.bottom, send.bottom)) errors.push('main button placement');
        if (${width === 220} && send.top <= code.top) errors.push('code button did not wrap');
      }
      if (state === 'error' ? rect('#account-error').top - login.bottom < 8 : rect('#account-error').height !== 0) errors.push('message spacing');
      return errors;
    })()`);
    if (result.length) throw new Error(JSON.stringify({ width, size, theme, state, mobile, errors: result }));
    if (width === 360 && size === 100 && theme === 'dark') {
      const clip = await evaluate(session, `(() => {
        const r = document.querySelector('.account-sync').getBoundingClientRect();
        return { x: 0, y: r.top + scrollY - 8, width: 360, height: r.height + 16, scale: 1 };
      })()`);
      const shot = await send('Page.captureScreenshot', { format: 'png', clip, captureBeyondViewport: true }, session);
      await fs.writeFile(path.join(root, 'previews', `account-${mobile ? 'mobile' : 'sync'}-${state}.png`), Buffer.from(shot.data, 'base64'));
      if (!mobile && state === 'form') {
        const apiTop = await evaluate(session, `document.querySelector('.ai-preferences').getBoundingClientRect().top + scrollY - 8`);
        const comparison = await send('Page.captureScreenshot', { format: 'png', clip: { ...clip, y: apiTop, height: clip.y + clip.height - apiTop }, captureBeyondViewport: true }, session);
        await fs.writeFile(path.join(root, 'previews', 'account-api-comparison.png'), Buffer.from(comparison.data, 'base64'));
      }
    }
  }
}
async function checkAccountActions(session) {
  await evaluate(session, `new Promise(resolve => {
    const $ = selector => document.querySelector(selector);
    $('#account-login-form').hidden = true;
    $('#account-open-login').hidden = false;
    $('#account-error').hidden = true;
    window.accountRequests = [];
    window.accountWarnings = [];
    console.warn = (...args) => accountWarnings.push(args);
    globalThis.chrome = { runtime: { sendMessage(message) {
      if (message.type === 'SYNC_STATE') return Promise.resolve({ ok: true, data: { user: null } });
      accountRequests.push(message.type);
      return new Promise(done => { window.finishAccountRequest = done; });
    } }, storage: { onChanged: { addListener() {} } } };
    const script = document.createElement('script');
    script.src = '/account-sync.js';
    script.onload = resolve;
    document.head.append(script);
  })`);
  const checked = await evaluate(session, `(async () => {
    const $ = selector => document.querySelector(selector);
    const settle = () => new Promise(resolve => setTimeout(resolve, 0));
    const form = $('#account-login-form'), sendCode = $('#account-send-code'), login = $('#account-login');
    const notice = $('#account-error');
    const errors = [];
    $('#account-open-login').click();
    if (form.hidden || document.activeElement.id !== 'account-email') errors.push('form opening');
    $('#account-email').value = 'test@example.com';
    $('#account-code').value = '123456';
    sendCode.click();
    sendCode.click();
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    if (sendCode.textContent !== '正在发送…' || !sendCode.disabled || !login.disabled || accountRequests.length !== 1) errors.push('send loading');
    finishAccountRequest({ ok: false, error: 'Transport exception: 123456 fake-session-token' });
    await settle();
    if (notice.hidden || notice.textContent !== '账号服务出现异常，请稍后重试。') errors.push('fallback error');
    if (JSON.stringify(accountWarnings).includes('123456') || JSON.stringify(accountWarnings).includes('fake-session-token')) errors.push('sensitive diagnostic');
    if (sendCode.disabled || sendCode.textContent !== '获取验证码') errors.push('send retry');
    sendCode.click();
    finishAccountRequest({ ok: true, data: { retryAfter: 60 } });
    await settle();
    if (!notice.hidden || !sendCode.disabled || !sendCode.textContent.endsWith('秒后重发')) errors.push('send cooldown');
    form.requestSubmit();
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    if (login.textContent !== '正在登录…' || !login.disabled || !sendCode.disabled || accountRequests.filter(x => x === 'AUTH_VERIFY').length !== 1) errors.push('login loading');
    finishAccountRequest({ ok: false, error: '验证码无效或已过期' });
    await settle();
    if (notice.hidden || notice.textContent !== '验证码无效或已过期' || login.disabled) errors.push('verify retry');
    return errors;
  })()`);
  if (checked.length) throw new Error('Account actions: ' + checked.join(', '));
}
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
  for (const width of [220, 280, 360, 640]) for (const size of sizes) for (const theme of themes) {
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
    await checkAccount(sessionId, width, size, theme);
    checks++;
  }
  if (controlWidths.at(-1).height <= controlWidths[0].height || controlWidths.at(-1).padding <= controlWidths[0].padding) throw new Error('Controls and spacing did not scale');
  await send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1},sessionId);
  for (const width of [320, 360, 412]) for (const size of sizes) for (const theme of themes) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 780, deviceScaleFactor: 1, mobile: true }, sessionId);
    await evaluate(sessionId, `document.documentElement.style.setProperty('--font-scale','${size * .9 / 100}'); document.documentElement.dataset.theme='${theme}';`);
    await checkAccount(sessionId, width, size, theme, true);
  }
  console.log(`${checks} desktop layouts and 30 touch layouts passed in both themes and all five font sizes. Account checked collapsed, expanded, with an error, and signed in.`);
  await checkAccountActions(sessionId);
  console.log('Account actions passed: open form, busy guards, resend countdown, retry, and safe error display.');
} finally { socket?.close(); browser.kill(); server.close(); }
