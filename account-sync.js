(function () {
  'use strict';
  const $ = selector => document.querySelector(selector);
  let busy = false, cooldown = 0, ticker;
  async function send(type, extra = {}) {
    const reply = await chrome.runtime.sendMessage({ type, ...extra });
    if (!reply?.ok) throw new Error(reply?.error || '账号服务暂时不可用');
    return reply.data;
  }
  function error(text = '') { $('#account-error').textContent = text; $('#account-error').hidden = !text; }
  async function render() {
    try {
      const state = await send('SYNC_STATE');
      $('#account-signed-out').hidden = Boolean(state.user);
      $('#account-signed-in').hidden = !state.user;
      if (state.user) {
        $('#account-email-label').textContent = state.user.email;
        $('#account-auto').checked = state.auto;
        const time = state.lastSync ? '上次同步：' + new Date(state.lastSync).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '尚未同步';
        $('#account-sync-status').textContent = state.status === 'syncing' ? '正在同步…' : state.status === 'error' ? '同步失败' : time;
        $('#account-sync-now').textContent = state.status === 'error' ? '重试' : '立即同步';
        $('#account-sync-now').disabled = state.status === 'syncing';
        $('#account-export-conflicts').hidden = !state.conflicts;
        error(state.error);
      }
    } catch (e) { error(e.message); }
  }
  $('#account-open-login').addEventListener('click', () => {
    $('#account-login-form').hidden = false; $('#account-open-login').hidden = true; $('#account-email').focus();
  });
  $('#account-send-code').addEventListener('click', async () => {
    if (busy || Date.now() < cooldown) return;
    const email = $('#account-email');
    if (!email.reportValidity()) return;
    busy = true; error(); $('#account-send-code').disabled = true;
    try {
      const reply = await send('AUTH_CODE', { email: email.value.trim() });
      cooldown = Date.now() + reply.retryAfter * 1000;
      clearInterval(ticker);
      const update = () => {
        const seconds = Math.max(0, Math.ceil((cooldown - Date.now()) / 1000));
        $('#account-send-code').textContent = seconds ? `${seconds} 秒后重发` : '获取验证码';
        $('#account-send-code').disabled = seconds > 0;
        if (!seconds) clearInterval(ticker);
      };
      update(); ticker = setInterval(update, 1000); $('#account-code').focus();
    } catch (e) { error(e.message); $('#account-send-code').disabled = false; }
    finally { busy = false; }
  });
  $('#account-login-form').addEventListener('submit', async event => {
    event.preventDefault(); if (busy) return;
    busy = true; error(); $('#account-login').disabled = true;
    try {
      await send('AUTH_VERIFY', { email: $('#account-email').value.trim(), code: $('#account-code').value.trim() });
      $('#account-code').value = ''; await render();
    } catch (e) { error(e.message); }
    finally { busy = false; $('#account-login').disabled = false; }
  });
  $('#account-logout').addEventListener('click', async () => { try { await send('AUTH_LOGOUT'); error(); await render(); } catch (e) { error(e.message); } });
  $('#account-auto').addEventListener('change', async event => {
    try { await send('SYNC_AUTO', { enabled: event.target.checked }); await render(); } catch (e) { error(e.message); await render(); }
  });
  $('#account-sync-now').addEventListener('click', async () => {
    try { $('#account-sync-now').disabled = true; error(); await send('SYNC_NOW'); }
    catch (e) { error(e.message); } finally { await render(); }
  });
  $('#account-export-conflicts').addEventListener('click', async () => {
    try {
      const records = await send('SYNC_CONFLICTS');
      const url = URL.createObjectURL(new Blob([JSON.stringify(records, null, 2)], { type: 'application/json' }));
      const link = document.createElement('a'); link.href = url; link.download = 'wordsprout-sync-conflicts.json'; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (e) { error(e.message); }
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && ['syncSession', 'syncStatus', 'syncPrefs'].some(key => changes[key])) render();
  });
  render();
})();
