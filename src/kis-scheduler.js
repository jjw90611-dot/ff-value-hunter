// Space request STARTS while allowing bounded network overlap.
export function createKisScheduler({ interval = 200, concurrency = 4 } = {}) {
  let chain = Promise.resolve(), lastStart = 0, active = 0;
  const slots = [];
  return async task => {
    const ready = chain.then(async () => {
      if (active >= concurrency) await new Promise(resolve => slots.push(resolve));
      const delay = Math.max(0, interval - (Date.now() - lastStart));
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      lastStart = Date.now(); active++;
    });
    chain = ready.catch(() => {});
    await ready;
    try { return await task(); } finally { active--; slots.shift()?.(); }
  };
}
