import { SecurityGate } from "../src/security-store.js";

export function testSecurityBinding() {
  const stores = new Map();
  return {
    stores,
    idFromName: name => name,
    get(id) {
      if (!stores.has(id)) {
        const data = new Map(); let chain = Promise.resolve(), alarm = null;
        const storage = {
          data,
          async get(key) { return structuredClone(data.get(key)); },
          async put(key, value) { data.set(key, structuredClone(value)); },
          async delete(keys) { for (const key of Array.isArray(keys) ? keys : [keys]) data.delete(key); },
          async list({ prefix = "" } = {}) { return new Map([...data].filter(([key]) => key.startsWith(prefix)).map(([key, value]) => [key, structuredClone(value)])); },
          async getAlarm() { return alarm; }, async setAlarm(value) { alarm = value; },
          transaction(fn) { const result = chain.then(() => fn(storage)); chain = result.catch(() => {}); return result; },
        };
        stores.set(id, storage);
      }
      // Recreate the object on every request to exercise persistence across restarts.
      return { fetch: (url, init) => new SecurityGate({ storage: stores.get(id) }, {}).fetch(new Request(url, init)) };
    },
  };
}
