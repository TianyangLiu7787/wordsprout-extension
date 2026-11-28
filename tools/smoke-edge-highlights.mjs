import { findWordSprout } from './find-edge-extension.mjs';
// Optional real Edge regression check for dynamically rendered reader passages.
// Pass --extension-root=dist/WordSprout-Edge-v1.4.0 to compare an older build.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const rootArg = process.argv.find((arg) => arg.startsWith("--extension-root="));
const root = rootArg ? path.resolve(project, rootArg.slice("--extension-root=".length)) : project;
await fs.access(path.join(root, "manifest.json"));
const profile = await fs.mkdtemp(path.join(os.tmpdir(), "wordsprout-highlight-smoke-"));
const fixture = '<!doctype html><meta charset="utf-8"><title>Dynamic reading fixture</title>' +
  '<main data-idictation-extension-paused="true" class="read-suite-page">' +
  '<section id="passage" data-note-article-container aria-hidden="true"><p>A rugged landscape.</p></section>' +
  '<section id="live"></section><div id="editor" contenteditable="true">rugged</div><span id="clock">0</span></main>';
const server = http.createServer((_request, response) => {
  response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  response.end(fixture);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const url = "http://127.0.0.1:" + server.address().port + "/ielts/read/read-jy?id=1901";
const browser = spawn("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", [
  "--headless=new", "--disable-gpu", "--disable-background-mode", "--no-first-run",
  "--no-default-browser-check", "--remote-debugging-port=0", "--user-data-dir=" + profile,
  "--load-extension=" + root, "--disable-extensions-except=" + root, "about:blank"
], { windowsHide: true, stdio: "ignore" });
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(task, timeout = 15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await task();
    if (value) return value;
    await pause(100);
  }
  throw new Error("Timed out waiting for Edge");
}
let socket;
let serial = 0;
const pending = new Map();
function send(method, params = {}, sessionId) {
  const id = ++serial;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
}
async function evaluate(sessionId, expression) {
  const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || "Browser evaluation failed");
  return result.result.value;
}
const failures = [];
function check(name, actual, expected) {
  console.log(name + ": " + JSON.stringify(actual));
  if (actual !== expected) failures.push({ name, actual, expected });
}
try {
  const portInfo = await waitFor(async () => {
    try { return await fs.readFile(path.join(profile, "DevToolsActivePort"), "utf8"); }
    catch { return null; }
  });
  const [port, endpoint] = portInfo.trim().split(/\r?\n/);
  socket = new WebSocket("ws://127.0.0.1:" + port + endpoint);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  socket.onmessage = ({ data }) => {
    const result = JSON.parse(data), request = pending.get(result.id);
    if (!request) return;
    pending.delete(result.id);
    if (result.error) request.reject(new Error(JSON.stringify(result.error)));
    else request.resolve(result.result);
  };
  const manifest = JSON.parse(await fs.readFile(path.join(root, 'manifest.json'), 'utf8'));
  const worker = await waitFor(() => findWordSprout(send, manifest.version));
  const workerSession = worker.sessionId;
  await send("Runtime.enable", {}, workerSession);
  const panelTarget = await send("Target.createTarget", { url: new URL("sidepanel.html", worker.url).href, background: true });
  const panelSession = (await send("Target.attachToTarget", { targetId: panelTarget.targetId, flatten: true })).sessionId;
  await waitFor(() => evaluate(workerSession, "typeof chrome !== 'undefined' && !!chrome.storage"), 30000);
  await evaluate(workerSession, "chrome.storage.local.set({workMode:'translate',favorites:{rugged:{text:'rugged',meaning:'崎岖的'}},pausedSites:{'127.0.0.1':true}})");
  const target = await send("Target.createTarget", { url });
  const pageSession = (await send("Target.attachToTarget", { targetId: target.targetId, flatten: true })).sessionId;
  await waitFor(() => evaluate(pageSession, "document.readyState==='complete' && !!document.querySelector('#passage')"));
  await pause(350);
  const count = (selector) => evaluate(pageSession, "document.querySelectorAll(" + JSON.stringify(selector + " [data-wordsprout-highlight]") + ").length");
  check("Visible passage with aria-hidden still highlights", await count("#passage"), 1);
  await evaluate(pageSession, "document.querySelector('#passage').removeAttribute('aria-hidden')");
  await pause(300);
  check("Passage remains highlighted after accessibility state changes", await count("#passage"), 1);
  await evaluate(workerSession, "chrome.storage.local.set({favorites:{rugged:{text:'rugged',meaning:'崎岖的'},extra:{text:'extra',meaning:'额外的'}}})");
  await pause(250);
  check("Saving another word is no longer required to recover the passage", await count("#passage"), 1);
  await evaluate(pageSession, "window.ticks=0; window.busy=setInterval(()=>document.querySelector('#clock').textContent=String(++window.ticks),25); document.querySelector('#live').innerHTML='<p>Rugged terrain.</p>'");
  await pause(600);
  check("New passage highlights while continuous updates are still running", await count("#live"), 1);
  await evaluate(pageSession, "clearInterval(window.busy)");
  await pause(250);
  check("Editable answers are left alone", await count("#editor"), 0);
  await evaluate(pageSession, "document.querySelector('#editor').contentEditable='false'");
  await pause(300);
  check("Switching an editor back to reading restores highlights", await count("#editor"), 1);
  await evaluate(pageSession, "document.querySelector('#live [data-wordsprout-highlight]').textContent='smooth'");
  await pause(300);
  check("Replaced text does not retain an obsolete saved-word highlight", await count("#live"), 0);
  const color = await evaluate(pageSession, "getComputedStyle(document.querySelector('#passage [data-wordsprout-highlight]')).backgroundColor");
  check("The saved word has a visible highlight color", color, "rgb(217, 242, 183)");
  await evaluate(pageSession, "window.originalSavedMark=document.querySelector('#passage [data-wordsprout-highlight]')");
  await waitFor(() => evaluate(panelSession, "document.readyState==='complete' && !!document.querySelector('#highlight-color')"));
  await send("Page.bringToFront", {}, panelSession);
  await evaluate(panelSession, "(() => { document.querySelector('#open-settings').click(); const color=document.querySelector('#highlight-color'); color.value='#ff6600'; color.dispatchEvent(new Event('input',{bubbles:true})); const opacity=document.querySelector('#highlight-opacity'); opacity.value='35'; opacity.dispatchEvent(new Event('input',{bubbles:true})); })()");
  await waitFor(() => evaluate(workerSession, "(async()=>{const s=await chrome.storage.local.get(['highlightColor','highlightOpacity']);return s.highlightColor==='#ff6600'&&s.highlightOpacity===35})()"));
  check("Picker input saves the color without requiring a change event",
    await evaluate(workerSession, "(async () => (await chrome.storage.local.get('highlightColor')).highlightColor)()"), "#ff6600");
  check("Settings input applies color and opacity to the real web page",
    await evaluate(pageSession, "getComputedStyle(window.originalSavedMark).backgroundColor"), "rgba(255, 102, 0, 0.35)");
  check("Successful appearance saves remain quiet",
    await evaluate(panelSession, "document.querySelector('#highlight-status')?.textContent"), "");
  check("Color and opacity update the open page without replacing its text nodes",
    await evaluate(pageSession, "window.originalSavedMark===document.querySelector('#passage [data-wordsprout-highlight]')"), true);
  await evaluate(panelSession, "(() => { const opacity=document.querySelector('#highlight-opacity'); opacity.value='0'; opacity.dispatchEvent(new Event('input',{bubbles:true})); })()");
  await waitFor(() => evaluate(pageSession, "getComputedStyle(window.originalSavedMark).backgroundColor==='rgba(255, 102, 0, 0)'"), 2000).catch(() => false);
  check("Slider input applies full transparency without a change event",
    await evaluate(pageSession, "getComputedStyle(window.originalSavedMark).backgroundColor"), "rgba(255, 102, 0, 0)");
  check("Zero highlight opacity leaves the text itself fully opaque",
    await evaluate(pageSession, "getComputedStyle(window.originalSavedMark).opacity"), "1");
  await evaluate(panelSession, "document.querySelector('#reset-highlight').click()");
  await waitFor(() => evaluate(pageSession, "getComputedStyle(window.originalSavedMark).backgroundColor==='rgb(217, 242, 183)'"));
  await evaluate(panelSession, "(() => { document.querySelector('#settings-back').click(); [...document.querySelectorAll('.row-open')].find(button=>button.querySelector('.row-word').textContent==='rugged').click(); })()");
  await waitFor(() => evaluate(panelSession, "!document.querySelector('#detail-highlight-setting').hidden"));
  check("Old favorites have highlighting enabled by default", await evaluate(panelSession, "document.querySelector('#detail-highlight').checked"), true);
  await evaluate(panelSession, "(() => { const toggle=document.querySelector('#detail-highlight'); toggle.checked=false; toggle.dispatchEvent(new Event('change',{bubbles:true})); })()");
  await waitFor(() => evaluate(workerSession, "(async ()=>(await chrome.storage.local.get('favorites')).favorites.rugged.highlightEnabled===false)()"));
  await waitFor(() => evaluate(pageSession, "!document.querySelector('#passage [data-wordsprout-highlight]')"));
  check("Turning off one entry immediately removes its highlights", await count("#passage"), 0);
  check("Turning off highlighting retains the favorite and meaning", await evaluate(workerSession, "(async ()=>(await chrome.storage.local.get('favorites')).favorites.rugged.meaning)()"), "崎岖的");
  const secondPage = await send("Target.createTarget", { url, background: true });
  const secondSession = (await send("Target.attachToTarget", { targetId: secondPage.targetId, flatten: true })).sessionId;
  await waitFor(() => evaluate(secondSession, "document.readyState==='complete' && !!document.querySelector('#passage')"));
  await pause(350);
  check("New pages respect the entry's saved off switch", await evaluate(secondSession, "document.querySelectorAll('[data-wordsprout-highlight]').length"), 0);
  await send("Page.bringToFront", {}, panelSession);
  await evaluate(panelSession, "(() => { const toggle=document.querySelector('#detail-highlight'); toggle.checked=true; toggle.dispatchEvent(new Event('change',{bubbles:true})); })()");
  await waitFor(() => evaluate(pageSession, "!!document.querySelector('#passage [data-wordsprout-highlight]')"));
  await waitFor(() => evaluate(secondSession, "!!document.querySelector('#passage [data-wordsprout-highlight]')"));
  check("Turning highlighting back on restores it in all open pages", await count("#passage"), 1);
  await evaluate(workerSession, "(async () => { const {favorites}=await chrome.storage.local.get('favorites'); favorites.layouttest={text:'A very long saved phrase that needs to wrap within a narrow sidebar', meaning:'用于验证窄侧边栏中的释义和语音按钮',note:'这是一条很长的笔记。'.repeat(6)}; await chrome.storage.local.set({favorites,showListNotes:true}); })()");
  await evaluate(panelSession, "document.querySelector('#back').click()");
  await waitFor(() => evaluate(panelSession, "document.querySelectorAll('.word-row').length===3 && !!document.querySelector('.row-note')"));
  for (const width of [220, 280, 320, 430]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height: 850, deviceScaleFactor: 1, mobile: false }, panelSession);
    check("Favorite rows fill the available width at " + width,
      await evaluate(panelSession, "Math.round(document.querySelector('.word-row').getBoundingClientRect().width)"), width - 28);
    for (const fontSize of [72, 90, 108]) {
      await evaluate(workerSession, "chrome.storage.local.set({fontSize:" + fontSize + "})");
      await waitFor(() => evaluate(panelSession, "document.documentElement.style.getPropertyValue('--font-scale')===" + JSON.stringify(String(fontSize / 100))));
      check("Voice buttons fit at width " + width + " and font " + fontSize,
        await evaluate(panelSession, "[...document.querySelectorAll('.word-row .speak')].every(button=>{const r=button.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.width>=29})"), true);
    }
  }
  await evaluate(workerSession, "chrome.storage.local.set({fontSize:90})");
  await send("Emulation.setDeviceMetricsOverride", { width: 280, height: 850, deviceScaleFactor: 1, mobile: false }, panelSession);
  await waitFor(() => evaluate(panelSession, "document.documentElement.style.getPropertyValue('--font-scale')==='0.9'"));
  const screenshot = await send("Page.captureScreenshot", { format: "png" }, panelSession);
  const preview = path.join(os.tmpdir(), "wordsprout-compact-list.png");
  await fs.writeFile(preview, Buffer.from(screenshot.data, "base64"));
  console.log("Compact list preview: " + preview);
  await evaluate(panelSession, "document.querySelector('#open-settings').click(); document.querySelector('#ui-theme').value='dark'; document.querySelector('#ui-theme').dispatchEvent(new Event('change',{bubbles:true}))");
  check("AI provider settings list all supported services",
    await evaluate(panelSession, "document.querySelector('#ai-provider').options.length"), 9);
  check("AI stays off until configured",
    await evaluate(panelSession, "document.querySelector('#ai-enabled').checked"), false);
  if (await evaluate(panelSession, "!!document.querySelector('#account-signed-out')")) {
    check("The account module renders without a login or network request",
      await evaluate(panelSession, "document.querySelector('#account-signed-out').hidden===false && document.querySelector('#account-error').hidden===true"), true);
    check("Account state never returns a session token to its UI",
      await evaluate(panelSession, "(async()=>{const r=await chrome.runtime.sendMessage({type:'SYNC_STATE'});return r.ok && !('token' in r.data) && r.data.user===null})()"), true);
  }
  for (const width of [220, 280, 430]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height: 850, deviceScaleFactor: 1, mobile: false }, panelSession);
    check("Settings fill the available width at " + width,
      await evaluate(panelSession, "Math.round(document.querySelector('.preferences').getBoundingClientRect().width - document.documentElement.clientWidth)"), -28);
    check("Settings have no horizontal overflow at " + width,
      await evaluate(panelSession, "document.documentElement.scrollWidth<=innerWidth"), true);
  }
  await send("Emulation.setDeviceMetricsOverride", { width: 220, height: 850, deviceScaleFactor: 1, mobile: false }, panelSession);
  await evaluate(workerSession, "chrome.storage.local.set({fontSize:108})");
  await waitFor(() => evaluate(panelSession, "document.documentElement.style.getPropertyValue('--font-scale')==='1.08'"));
  check("Large settings text does not overflow a narrow sidebar",
    await evaluate(panelSession, "document.documentElement.scrollWidth<=innerWidth"), true);
  await evaluate(workerSession, "chrome.storage.local.set({fontSize:90})");
  await send("Emulation.setDeviceMetricsOverride", { width: 280, height: 850, deviceScaleFactor: 1, mobile: false }, panelSession);
  await waitFor(() => evaluate(panelSession, "document.documentElement.dataset.theme==='dark' && getComputedStyle(document.documentElement).backgroundColor==='rgb(36, 36, 36)'"));
  check("Dark mode is stored for every extension view", await evaluate(workerSession, "(async ()=>(await chrome.storage.local.get('uiTheme')).uiTheme)()"), "dark");
  check("Dark mode controls use a readable gray surface", await evaluate(panelSession, "getComputedStyle(document.querySelector('.preferences')).backgroundColor"), "rgb(48, 48, 48)");
  const darkScreenshot = await send("Page.captureScreenshot", { format: "png" }, panelSession);
  const darkPreview = path.join(os.tmpdir(), "wordsprout-dark-settings.png");
  await fs.writeFile(darkPreview, Buffer.from(darkScreenshot.data, "base64"));
  console.log("Dark settings preview: " + darkPreview);
  await evaluate(workerSession, "chrome.storage.local.set({pausedSites:{}})");
  await evaluate(pageSession, "(() => { const text=document.querySelector('#passage [data-wordsprout-highlight]').firstChild; const range=document.createRange(); range.selectNodeContents(text); getSelection().removeAllRanges(); getSelection().addRange(range); document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,button:0})); })()");
  await waitFor(() => evaluate(pageSession, "!!document.querySelector('[data-wordsprout-root]')?.shadowRoot?.querySelector('.card')"));
  check("Web selection card follows dark mode", await evaluate(pageSession, "getComputedStyle(document.querySelector('[data-wordsprout-root]').shadowRoot.querySelector('.card')).backgroundColor"), "rgb(43, 43, 43)");
  const readerTarget = await send("Target.createTarget", { url: new URL("pdf-reader.html", worker.url).href, background: true });
  const readerSession = (await send("Target.attachToTarget", { targetId: readerTarget.targetId, flatten: true })).sessionId;
  await waitFor(() => evaluate(readerSession, "document.readyState==='complete' && document.documentElement.dataset.theme==='dark'"));
  check("PDF reader tools follow dark mode", await evaluate(readerSession, "getComputedStyle(document.querySelector('.reader-toolbar')).backgroundColor"), "rgb(48, 48, 48)");
  check("PDF header no longer has a file picker button", await evaluate(readerSession, "!!document.querySelector('#choose-file')"), false);
  check("PDF empty state opens the local file picker", await evaluate(readerSession, "(() => { let opened = false; document.querySelector('#file-input').click = () => { opened = true; }; document.querySelector('#reader-empty').click(); return opened; })()"), true);
  await evaluate(workerSession, "chrome.storage.local.set({uiTheme:'light'})");
  await waitFor(() => evaluate(panelSession, "document.documentElement.dataset.theme==='light'"));
  check("PDF reader returns to light mode live", await evaluate(readerSession, "getComputedStyle(document.querySelector('.reader-toolbar')).backgroundColor"), "rgb(255, 255, 255)");
  await send("Page.bringToFront", {}, pageSession);
  await evaluate(pageSession, "document.querySelector('#passage [data-wordsprout-highlight]').removeAttribute('data-wordsprout-highlight'); window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))");
  await pause(300);
  check("Returning to a cached reading page rechecks the passage", await count("#passage"), 1);
  if (failures.length) throw new Error("Highlight regressions: " + JSON.stringify(failures));
  console.log("All dynamic-reader checks passed.");
} finally {
  if (socket?.readyState === WebSocket.OPEN) {
    await send("Browser.close").catch(() => {});
    socket.close();
  }
  server.close();
  await pause(750);
  browser.kill();
  const target = path.resolve(profile), tempRoot = path.resolve(os.tmpdir());
  if (path.dirname(target) === tempRoot && path.basename(target).startsWith("wordsprout-highlight-smoke-")) {
    await fs.rm(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 })
      .catch((error) => console.warn("Could not clean temporary Edge profile:", error.code, target));
  }
}
