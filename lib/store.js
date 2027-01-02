"use strict";
// Storage. On the live site this is Upstash Redis; locally it is memory, optionally saved to DATA_FILE.
// Everything this version writes lives under "bv5:". Accounts from earlier versions (ms:users) are only read.
const fs = require("fs");

function redisStore(url, token) {
  async function call(cmd) {
    const res = await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(cmd), signal: AbortSignal.timeout(10000) });
    const json = await res.json();
    if (!res.ok || json.error) throw new Error(json.error || res.status);
    return json.result;
  }
  return {
    call,
    async all(key) { const flat = (await call(["HGETALL", key])) || [], out = {}; for (let i = 0; i < flat.length; i += 2) out[flat[i]] = JSON.parse(flat[i + 1]); return out; },
    async put(key, field, value) { await call(["HSET", key, field, JSON.stringify(value)]); },
    async get(key, field) { const v = await call(["HGET", key, field]); return v ? JSON.parse(v) : null; },
    async remove(key, field) { await call(["HDEL", key, field]); },
    async next(key) { return call(["INCR", key]); },
  };
}

function localStore(file) {
  const data = file && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  const save = () => file && fs.writeFileSync(file, JSON.stringify(data));
  const copy = (v) => (v === undefined ? null : JSON.parse(JSON.stringify(v)));
  return {
    data,
    async all(key) { return copy(data[key]) || {}; },
    async put(key, field, value) { (data[key] ||= {})[field] = copy(value); save(); },
    async get(key, field) { return copy(data[key]?.[field]); },
    async remove(key, field) { delete data[key]?.[field]; save(); },
    async next(key) { data[key] = (data[key] || 0) + 1; save(); return data[key]; },
  };
}

function open(env) {
  const url = env.UPSTASH_REDIS_REST_URL, token = env.UPSTASH_REDIS_REST_TOKEN;
  if (url) {
    if (!/^https:\/\/\S+$/.test(url) || !token) throw new Error("UPSTASH_REDIS_REST_URL must start with https:// and UPSTASH_REDIS_REST_TOKEN must be set");
    return redisStore(url, token);
  }
  return localStore(env.DATA_FILE);
}
module.exports = { open, localStore };
