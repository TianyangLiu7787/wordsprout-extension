(function () {
  'use strict';
  const $ = selector => document.querySelector(selector);
  let busy = '', cooldown = 0, ticker;
  const publicErrors = new Set([
    '请输入有效的邮箱地址', '请输入六位验证码', '请先获取验证码', '验证码无效或已过期', '验证码已使用',
    '请等待 60 秒后重新获取验证码', '操作过于频繁，请稍后再试', '验证码暂时无法发送，请稍后重试',
    '验证码发送失败，请稍后重试', '邮箱登录尚未配置', '邮箱登录尚未配置，请稍后再试；本地功能仍可使用',
    'Resend 测试域名只向注册 Resend 的邮箱发送验证码，请使用该邮箱',
    '同步服务尚未配置', '请先登录', '登录已过期，请重新登录', '网络不可用，同步进度已保留，可稍后重试',
    '单条收藏过大，请缩短笔记后重试', '数据较多，已保存同步进度，请再次同步'
  ]);
  const browserErrors = new Set([
    'Could not establish connection. Receiving end does not exist.', 'The message port closed before a response was received.',
    'Extension context invalidated.', 'Failed to fetch', 'A listener indicated an asynchronous response by returning true, but the message channel closed before a response was received'
  ]);
  async function send(type, extra = {}) {
    const reply = await chrome.runtime.sendMessage({ type, ...extra });
    if (!reply?.ok) throw new Error(reply?.error || '账号服务暂时不可用');
    return reply.data;
  }
  function error(text = '') {
    $('#account-error').textContent = text;
    $('#account-error').hidden = !text;
  }
  function showFailure(action, failure) {
    const message = typeof failure === 'string' ? failure : failure?.message;
    const isPublic = publicErrors.has(message);
    if (!isPublic) {
      // A transport or server error can echo request data. Log only known text and source locations.
      const frames = failure?.stack?.match(/\baccount-sync\.js:\d+:\d+\b/g) || [];
      console.warn('[词芽账号与同步]', action, browserErrors.has(message) ? message : '未识别的异常', frames);
    }
    error(isPublic ? message : '账号服务出现异常，请稍后重试。');
  }
  function updateButtons() {
    const seconds = Math.max(0, Math.ceil((cooldown - Date.now()) / 1000));
    const sendCode = $('#account-send-code');
    const login = $('#account-login');
    sendCode.textContent = busy === 'send' ? '正在发送…' : seconds ? `${seconds} 秒后重发` : '获取验证码';
    sendCode.disabled = Boolean(busy || seconds);
    login.textContent = busy === 'login' ? '正在登录…' : '登录 / 注册';
    login.disabled = Boolean(busy);
    if (!seconds) clearInterval(ticker);
  }
  async function render() {
    try {
      const state = await send('SYNC_STATE');
      $('#account-signed-out').hidden = Boolean(state.user);
      $('#account-signed-in').hidden = !state.user;
      if (state.user) {
        $('#account-login-form').hidden = true;
        $('#account-open-login').hidden = false;
        $('#account-open-login').setAttribute('aria-expanded', 'false');
        $('#account-email-label').textContent = state.user.email;
        $('#account-auto').checked = state.auto;
        const time = state.lastSync ? '上次同步：' + new Date(state.lastSync).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '尚未同步';
        $('#account-sync-status').textContent = state.status === 'syncing' ? '正在同步…' : state.status === 'error' ? '同步失败' : time;
        $('#account-sync-now').textContent = state.status === 'error' ? '重试' : '立即同步';
        $('#account-sync-now').disabled = state.status === 'syncing';
        $('#account-export-conflicts').hidden = !state.conflicts;
        if (state.error) showFailure('SYNC_STATE', state.error);
        else error();
      }
    } catch (e) { showFailure('SYNC_STATE', e); }
  }
  $('#account-open-login').addEventListener('click', () => {
    $('#account-login-form').hidden = false;
    $('#account-open-login').setAttribute('aria-expanded', 'true');
    $('#account-open-login').hidden = true;
    $('#account-email').focus();
  });
  $('#account-send-code').addEventListener('click', async () => {
    if (busy || Date.now() < cooldown) return;
    const email = $('#account-email');
    if (!email.reportValidity()) return;
    busy = 'send'; error(); updateButtons();
    try {
      const reply = await send('AUTH_CODE', { email: email.value.trim() });
      cooldown = Date.now() + reply.retryAfter * 1000;
      clearInterval(ticker);
      ticker = setInterval(updateButtons, 1000);
      $('#account-code').focus();
    } catch (e) { showFailure('AUTH_CODE', e); }
    finally { busy = ''; updateButtons(); }
  });
  $('#account-login-form').addEventListener('submit', async event => {
    event.preventDefault(); if (busy) return;
    busy = 'login'; error(); updateButtons();
    try {
      await send('AUTH_VERIFY', { email: $('#account-email').value.trim(), code: $('#account-code').value.trim() });
      $('#account-code').value = ''; await render();
    } catch (e) { showFailure('AUTH_VERIFY', e); }
    finally { busy = ''; updateButtons(); }
  });
  $('#account-logout').addEventListener('click', async () => {
    try { await send('AUTH_LOGOUT'); error(); await render(); }
    catch (e) { showFailure('AUTH_LOGOUT', e); }
  });
  $('#account-auto').addEventListener('change', async event => {
    try { await send('SYNC_AUTO', { enabled: event.target.checked }); await render(); }
    catch (e) { await render(); showFailure('SYNC_AUTO', e); }
  });
  $('#account-sync-now').addEventListener('click', async () => {
    $('#account-sync-now').disabled = true;
    error();
    try { await send('SYNC_NOW'); await render(); }
    catch (e) { await render(); showFailure('SYNC_NOW', e); }
  });
  $('#account-export-conflicts').addEventListener('click', async () => {
    try {
      const records = await send('SYNC_CONFLICTS');
      const url = URL.createObjectURL(new Blob([JSON.stringify(records, null, 2)], { type: 'application/json' }));
      const link = document.createElement('a'); link.href = url; link.download = 'wordsprout-sync-conflicts.json'; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (e) { showFailure('SYNC_CONFLICTS', e); }
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && ['syncSession', 'syncStatus', 'syncPrefs'].some(key => changes[key])) render();
  });
  render();
})();
