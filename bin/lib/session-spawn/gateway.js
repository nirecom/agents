"use strict";
// probe(file, ms) -> Promise<{ok}> (#3380): whether the address in env.ANTHROPIC_BASE_URL of a settings file takes a TCP
// connection within ms. No request is sent, so no credential leaves the file. A missing or bad address is not ok.

const fs = require("fs");
const net = require("net");

const DEFAULT_PORTS = Object.freeze({ "http:": 80, "https:": 443 });

function addressOf(file) {
  try {
    const { env } = JSON.parse(fs.readFileSync(file, "utf8"));
    const url = new URL(env.ANTHROPIC_BASE_URL);
    const port = Number(url.port) || DEFAULT_PORTS[url.protocol];
    return port && url.hostname ? { host: url.hostname.replace(/^\[|\]$/g, ""), port } : null;
  } catch {
    return null;
  }
}

function probe(file, ms) {
  const address = addressOf(file);
  if (!address || !(ms > 0)) return Promise.resolve({ ok: false });
  return new Promise((resolve) => {
    const socket = net.connect(address);
    const done = (ok) => { clearTimeout(timer); socket.destroy(); resolve({ ok }); };
    const timer = setTimeout(() => done(false), ms);
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

module.exports = { probe };
