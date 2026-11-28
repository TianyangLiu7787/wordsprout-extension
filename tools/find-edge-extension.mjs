// Edge has built-in background.js workers too. Select our extension by manifest.
export async function findWordSprout(send, expectedVersion) {
  const { targetInfos } = await send('Target.getTargets');
  for (const target of targetInfos) {
    if (target.type !== 'service_worker' || !target.url.startsWith('chrome-extension://') || !target.url.endsWith('/background.js')) continue;
    let sessionId;
    try {
      sessionId = (await send('Target.attachToTarget', { targetId: target.targetId, flatten: true })).sessionId;
      const response = await send('Runtime.evaluate', { expression: 'chrome.runtime.getManifest()', returnByValue: true }, sessionId);
      const manifest = response.result?.value;
      if (manifest?.version === expectedVersion && /WordSprout|词芽/i.test(manifest.name)) return { ...target, sessionId };
    } catch {}
    if (sessionId) await send('Target.detachFromTarget', { sessionId }).catch(() => {});
  }
  return null;
}
