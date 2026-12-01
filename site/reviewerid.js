// Named reviewers. A reviewer used to appear only as a wallet address. This lets a reviewer attach a real, checkable identity, with no contract
// change and no server of ours:
//  1. The reviewer signs a short statement with their wallet (personal_sign): their name, role and the address of a public page they control.
//  2. The signature is checked in the browser by recovering the signer's address (secp256k1), so a profile cannot be forged for someone else's wallet.
//  3. The reviewer pastes the same signed "profile code" on their public page (a GitHub profile or gist, a company page). Anyone can fetch that page
//     and see that the person who controls the page also controls the wallet. Where the browser is not allowed to read a page, the site says so and
//     links to it, so the check can be done by eye.
//  4. The profile code is also posted to a few public relays (the same ones the inbox uses, under a different tag), so both sides can see the
//     name next to the address on the agreement, the case and the receipt. A relay can drop a profile but cannot change one: any change breaks the signature.
// What this does NOT prove: that the person is honest, qualified or free of conflicts. It proves the wallet and the public page share an owner.
// Pure functions are testable in Node (module.exports); the page helpers use the browser (window.TB_RID).
(function () {
  "use strict";
  const K = typeof module !== "undefined" && module.exports ? require("./pkcore.js") : window.TB_PK;
  const NOSTR = () => (typeof module !== "undefined" && module.exports ? require("./nostr.js") : window.TB_NOSTR);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));
  const ADDR = /^0x[0-9a-fA-F]{40}$/, PREFIX = "lgtie-reviewer1.", LIM = {name: 80, role: 100, url: 200, specialty: 120, fee: 60, disclosure: 200, regions: 80, response: 40}, ARRANGEMENTS = ["split", "sponsored", "volunteer"], today = () => new Date().toISOString().slice(0, 10);

  // ---------- secp256k1 public-key recovery (what ecrecover does), with BigInt ----------
  const P = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFFFFFC2Fn, N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141n;
  const G = [0x79BE667EF9DCBBAC55A06295CE870B07029BFCDB2DCE28D959F2815B16F81798n, 0x483ADA7726A3C4655DA4FBFC0E1108A8FD17B448A68554199C47D08FFB10D4B8n];
  const mod = (a, m = P) => ((a % m) + m) % m;
  function inv(a, m = P) { let [lo, hi, x0, x1] = [mod(a, m), m, 1n, 0n]; while (hi) { const q = lo / hi; [lo, hi, x0, x1] = [hi, lo - q * hi, x1, x0 - q * x1]; } return mod(x0, m); }
  const add = (a, b) => {
    if (!a) return b; if (!b) return a;
    if (a[0] === b[0]) { if (mod(a[1] + b[1]) === 0n) return null; const l = mod(3n * a[0] * a[0] * inv(2n * a[1])), x = mod(l * l - 2n * a[0]); return [x, mod(l * (a[0] - x) - a[1])]; }
    const l = mod((b[1] - a[1]) * inv(b[0] - a[0])), x = mod(l * l - a[0] - b[0]); return [x, mod(l * (a[0] - x) - a[1])];
  };
  const mul = (pt, k) => { let r = null, q = pt; for (k = mod(k, N); k > 0n; k >>= 1n) { if (k & 1n) r = add(r, q); q = add(q, q); } return r; };
  const pow = (b, e, m) => { let r = 1n; b = mod(b, m); for (; e > 0n; e >>= 1n) { if (e & 1n) r = (r * b) % m; b = (b * b) % m; } return r; };
  const big = u8 => u8.reduce((a, x) => (a << 8n) | BigInt(x), 0n);
  const be32 = n => { const o = new Uint8Array(32); for (let i = 31; i >= 0; i--) { o[i] = Number(n & 255n); n >>= 8n; } return o; };
  const unhex = h => Uint8Array.from((String(h).replace(/^0x/, "").match(/../g) || []), x => parseInt(x, 16));
  const hexOf = u8 => [...u8].map(x => x.toString(16).padStart(2, "0")).join("");

  // The address that signed `hash32` (32 bytes) with a 65-byte signature r||s||v. Returns a lowercase 0x address, or null if the signature is not valid.
  function recover(hash32, sigHex) {
    try {
      const sig = unhex(sigHex); if (sig.length !== 65) return null;
      const r = big(sig.slice(0, 32)), s = big(sig.slice(32, 64)); let v = sig[64]; if (v >= 27) v -= 27; if (v > 1) return null;
      if (r <= 0n || r >= N || s <= 0n || s >= N) return null;
      const y2 = mod(r * r * r + 7n), y0 = pow(y2, (P + 1n) / 4n, P); if (mod(y0 * y0) !== y2) return null;
      const R = [r, Number(y0 & 1n) === v ? y0 : P - y0], e = big(hash32) % N;
      const Q = mul(add(mul(R, s), mul(G, N - e)), inv(r, N)); if (!Q) return null;
      return "0x" + hexOf(K.keccak256(K.concat([be32(Q[0]), be32(Q[1])])).slice(12));
    } catch (e) { return null; }
  }
  // What a wallet signs for personal_sign (EIP-191): keccak256("\x19Ethereum Signed Message:\n" + length + message).
  const personalHash = text => { const m = K.utf8(text); return K.keccak256(K.concat([K.utf8("\x19Ethereum Signed Message:\n" + m.length), m])); };

  // ---------- the profile ----------
  const clean = s => String(s || "").replace(/\s+/g, " ").trim();
  const urlOk = u => /^https:\/\/[^\s<>"']+$/i.test(u) && u.length <= LIM.url;
  // The exact text the reviewer's wallet signs. Deterministic: the same fields always give the same text.
  const statement = ({name, role, specialty, fee, disclosure, url, address, regions, arrangements, avail, confirmed, max, response, listed, passkey}) => [passkey ? "LGTIE REVIEWER PROFILE (passkey)" : "LGTIE REVIEWER PROFILE", "Name: " + clean(name), "Role: " + clean(role), ...(clean(specialty) ? ["Specialty: " + clean(specialty)] : []), ...(clean(fee) ? ["Fee: " + clean(fee)] : []), ...(clean(disclosure) ? ["Disclosure: " + clean(disclosure)] : []),
    // optional directory fields: present in the signed text only when set, so every earlier profile keeps verifying
    ...(clean(regions) ? ["Regions: " + clean(regions)] : []), ...(clean(arrangements) ? ["Fee arrangements: " + clean(arrangements).replace(/,/g, ", ")] : []), ...(avail ? ["Availability: " + (avail === "yes" ? "available" : "not available") + (confirmed ? " (confirmed " + confirmed + ")" : "")] : []),
    ...(clean(max) ? ["Maximum cases at once: " + clean(max)] : []), ...(clean(response) ? ["Typical response: " + clean(response)] : []), ...(listed ? ["Directory: listed (self-listed, not checked by LGtie)"] : []),
    "Public page: " + clean(url), passkey ? "Passkey account: #" + passkey : "Address: " + String(address).toLowerCase(), passkey ? "I am the person named above. I control this passkey account and the public page." : "I am the person named above. I control this address and the public page."].join("\n");
  function validate({name, role, url, specialty, fee, disclosure, regions, arrangements, avail, confirmed, max, response, listed}) {
    name = clean(name); role = clean(role); url = clean(url); specialty = clean(specialty); fee = clean(fee); disclosure = clean(disclosure); regions = clean(regions); response = clean(response); max = clean(max); avail = clean(avail); confirmed = clean(confirmed); listed = !!listed;
    if (name.length < 2 || name.length > LIM.name) return {ok: false, error: "Enter your name (2 to " + LIM.name + " characters)."};
    if (role.length > LIM.role) return {ok: false, error: "Keep the role under " + LIM.role + " characters."};
    if (!urlOk(url)) return {ok: false, error: "Enter the address of a public page you control, starting with https:// (for example your GitHub profile or company page)."};
    if (specialty.length > LIM.specialty) return {ok: false, error: "Keep the specialties under " + LIM.specialty + " characters."};
    if (fee.length > LIM.fee) return {ok: false, error: "Keep the fee under " + LIM.fee + " characters."};
    if (disclosure.length > LIM.disclosure) return {ok: false, error: "Keep the disclosure under " + LIM.disclosure + " characters."};
    if (regions.length > LIM.regions) return {ok: false, error: "Keep the regions under " + LIM.regions + " characters."};
    if (response.length > LIM.response) return {ok: false, error: "Keep the typical response under " + LIM.response + " characters."};
    const arr = [...new Set((Array.isArray(arrangements) ? arrangements : String(arrangements || "").split(",")).map(x => clean(x)).filter(Boolean))];
    if (arr.some(x => !ARRANGEMENTS.includes(x))) return {ok: false, error: "Fee arrangements can be split, sponsored or volunteer."};
    arrangements = ARRANGEMENTS.filter(x => arr.includes(x)).join(",");
    if (avail && avail !== "yes" && avail !== "no") return {ok: false, error: "Availability must be available or not available."};
    if (avail) { if (!/^\d{4}-\d{2}-\d{2}$/.test(confirmed)) return {ok: false, error: "Availability needs the date you confirmed it."}; if (confirmed > new Date(Date.now() + 86400000).toISOString().slice(0, 10)) return {ok: false, error: "The confirmation date cannot be in the future."}; } else confirmed = "";
    if (max && (!/^\d{1,2}$/.test(max) || Number(max) < 1)) return {ok: false, error: "The maximum number of cases must be a number from 1 to 99."};
    if (listed && !disclosure) return {ok: false, error: "To be listed in the directory you must say whether you have any relationship with the people you may judge."};
    return {ok: true, name, role, url, specialty, fee, disclosure, regions, arrangements, avail, confirmed, max, response, listed};
  }
  const b64u = s => btoa(String.fromCharCode(...K.utf8(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const unb64u = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0)));
  const makeCode = p => PREFIX + b64u(JSON.stringify({n: p.name, r: p.role, ...(p.specialty ? {p: p.specialty} : {}), ...(p.fee ? {f: p.fee} : {}), ...(p.disclosure ? {d: p.disclosure} : {}), ...(p.regions ? {g: p.regions} : {}), ...(p.arrangements ? {m: p.arrangements} : {}), ...(p.avail ? {v: p.avail, t: p.confirmed} : {}), ...(p.max ? {x: p.max} : {}), ...(p.response ? {q: p.response} : {}), ...(p.listed ? {l: 1} : {}), u: p.url, a: p.address.toLowerCase(), s: p.sig}));
  // Read a profile code and check its signature. Returns {ok, profile} or {ok: false, error}.
  function parse(code) {
    try {
      code = clean(code); if (!code.startsWith(PREFIX)) return {ok: false, error: "That is not a reviewer profile code (it should start with " + PREFIX + ")."};
      const o = JSON.parse(unb64u(code.slice(PREFIX.length))), profile = {name: clean(o.n), role: clean(o.r), specialty: clean(o.p), fee: clean(o.f), disclosure: clean(o.d), regions: clean(o.g), arrangements: clean(o.m), avail: clean(o.v), confirmed: clean(o.t), max: clean(o.x), response: clean(o.q), listed: o.l === 1, url: clean(o.u), address: String(o.a).toLowerCase(), sig: String(o.s)};
      const v = validate(profile); if (!v.ok) return v; if (!ADDR.test(profile.address)) return {ok: false, error: "The profile has no valid address."};
      Object.assign(profile, v);   // the cleaned values, so the signed text is rebuilt exactly
      const signer = recover(personalHash(statement(profile)), profile.sig);
      if (!signer || signer !== profile.address) return {ok: false, error: "The signature does not match the address, so this profile is not genuine."};
      return {ok: true, profile, code: makeCode(profile)};
    } catch (e) { return {ok: false, error: "That profile code could not be read."}; }
  }
  // ---------- a reviewer who has only a passkey (docs/WAVE2-DESIGN.md) ----------
  // The same profile, signed by a passkey instead of a wallet. The signature is a WebAuthn assertion over keccak256 of the statement, checked in the browser against the
  // keys the passkey ACCOUNT holds on-chain right now. Because the identity is the account, a reviewer who replaces a device keeps it and only re-signs the profile.
  const PREFIX2 = "lgtie-reviewer2.";
  const idKey = p => p.passkey ? "pk:" + p.passkey : String(p.address || "").toLowerCase();
  const digestPk = p => K.hex(K.keccak256(K.utf8(statement(p))));
  const makeCodePk = p => PREFIX2 + b64u(JSON.stringify({n: p.name, r: p.role, ...(p.specialty ? {p: p.specialty} : {}), ...(p.fee ? {f: p.fee} : {}), ...(p.disclosure ? {d: p.disclosure} : {}), ...(p.regions ? {g: p.regions} : {}), ...(p.arrangements ? {m: p.arrangements} : {}), ...(p.avail ? {v: p.avail, t: p.confirmed} : {}), ...(p.max ? {x: p.max} : {}), ...(p.response ? {q: p.response} : {}), ...(p.listed ? {l: 1} : {}), u: p.url, i: String(p.passkey), s: p.sig}));
  const codeOf = p => p.passkey ? makeCodePk(p) : makeCode(p);
  /// keysOf(accountId) -> [{x, y, rpIdHash}]: the account's keys on-chain. Returns {ok, profile, code} or {ok: false, error}.
  async function parsePk(code, keysOf) {
    try {
      code = clean(code); if (!code.startsWith(PREFIX2)) return {ok: false, error: "That is not a passkey reviewer profile code (it should start with " + PREFIX2 + ")."};
      const o = JSON.parse(unb64u(code.slice(PREFIX2.length))), sg = o.s && typeof o.s === "object" ? {ad: String(o.s.ad), cd: String(o.s.cd), r: String(o.s.r), s: String(o.s.s)} : null;
      const profile = {name: clean(o.n), role: clean(o.r), specialty: clean(o.p), fee: clean(o.f), disclosure: clean(o.d), regions: clean(o.g), arrangements: clean(o.m), avail: clean(o.v), confirmed: clean(o.t), max: clean(o.x), response: clean(o.q), listed: o.l === 1, url: clean(o.u), passkey: String(o.i || ""), address: "", sig: sg};
      const v = validate(profile); if (!v.ok) return v;
      if (!/^[1-9]\d{0,11}$/.test(profile.passkey)) return {ok: false, error: "The profile has no valid passkey account."}; if (!sg) return {ok: false, error: "The profile is not signed."};
      Object.assign(profile, v);
      const digest = digestPk(profile), keys = await keysOf(profile.passkey); if (!keys || !keys.length) return {ok: false, error: "That passkey account has no keys on-chain."};
      for (const k of keys) if (await K.verifyAssertion(sg, k, digest)) return {ok: true, profile, code: makeCodePk(profile)};
      return {ok: false, error: "The signature is not from a key of that passkey account, so this profile is not genuine."};
    } catch (e) { return {ok: false, error: "That profile code could not be read."}; }
  }
  const parseAny = (code, keysOf) => clean(code).startsWith(PREFIX2) ? parsePk(code, keysOf) : Promise.resolve(parse(code));
  // The line added to the written terms of an agreement, so the identity is part of what both sides fingerprinted.
  const termsLine = p => "Reviewer identity: " + p.name + (p.role ? ", " + p.role : "") + (p.specialty ? ", specialty " + p.specialty : "") + (p.fee ? ", fee " + p.fee : "") + (p.disclosure ? ", disclosed relationships: " + p.disclosure : "") + ", " + p.url + " (signed profile fingerprint " + K.hex(K.keccak256(K.utf8(statement(p) + "\n" + p.sig))).slice(0, 18) + ")";

  // ---------- checking the public page ----------
  // Does the page the reviewer named really carry their signed profile? status: "verified" | "missing" | "unreadable".
  async function checkPage(profile, fetchFn, ms = 7000) {
    if (!urlOk(profile.url)) return {status: "unreadable", why: "The page address is not a plain https:// address."};
    const f = fetchFn || (typeof fetch !== "undefined" ? fetch : null); if (!f) return {status: "unreadable", why: "No network."};
    try {
      const ctl = typeof AbortController !== "undefined" ? new AbortController() : null, t = ctl && setTimeout(() => ctl.abort(), ms);
      const res = await f(profile.url, {mode: "cors", credentials: "omit", signal: ctl && ctl.signal}); if (t) clearTimeout(t);
      if (!res.ok) return {status: "unreadable", why: "The page answered with an error."};
      const text = (await res.text()).slice(0, 2000000), code = codeOf(profile);
      return text.includes(code) || (typeof profile.sig === "string" && text.includes(profile.sig)) ? {status: "verified"} : {status: "missing", why: "The page was read, but the code is not on it yet. This is optional: you are listed either way."};
    } catch (e) { return {status: "unreadable", why: "The browser is not allowed to read that page (most sites do not allow it), or it could not be reached."}; }
  }

  // ---------- relays: store and find a profile ----------
  const tagOf = addr => "lgtie-rid-" + String(addr).toLowerCase(), tagOfPk = id => "lgtie-rid-pk-" + id, DIRECTORY_TAG = "lgtie-directory";
  async function publish(profile, relays) {
    const N_ = NOSTR(), sk = crypto.getRandomValues(new Uint8Array(32)), code = codeOf(profile);
    const ev = {pubkey: N_.pubkeyOf(sk), created_at: Math.floor(Date.now() / 1000), kind: N_.KIND, tags: [["d", "rid-" + idKey(profile)], ["t", "lgtie"], ["t", profile.passkey ? tagOfPk(profile.passkey) : tagOf(profile.address)], ...(profile.listed ? [["t", DIRECTORY_TAG]] : [])], content: JSON.stringify({code})};
    ev.id = await N_.idOf(ev); ev.sig = await N_.sign(N_.unhex(ev.id), sk);
    return N_.publish(relays || N_.relaysConfigured(), ev);
  }
  const mem = new Map();
  const localKey = a => "lgtie.rid." + String(a).toLowerCase();
  // Find the newest valid profile for an address. Looks at this device first, then asks the relays for a few seconds.
  function lookup(addr, {relays, ms = 3500, fresh = false} = {}) {
    const a = String(addr).toLowerCase(); if (!fresh && mem.has(a)) return mem.get(a);
    const p = new Promise(resolve => {
      let best = null, done = false, stop = null; const finish = () => { if (done) return; done = true; try { stop && stop(); } catch (e) {} resolve(best ? best.profile : null); };
      try { const c = localStorage.getItem(localKey(a)); const r = c && parse(c); if (r && r.ok && r.profile.address === a) best = {at: 0, profile: r.profile}; } catch (e) {}
      const N_ = NOSTR(); let t0 = Date.now();
      try {
        stop = N_.listen(relays || N_.relaysConfigured(), {kinds: [N_.KIND], "#t": [tagOf(a)], limit: 20}, ev => {
          try { const r = parse(JSON.parse(ev.content).code); if (r.ok && r.profile.address === a && (!best || ev.created_at > best.at)) { best = {at: ev.created_at, profile: r.profile}; setTimeout(finish, Math.max(300, 900 - (Date.now() - t0))); } } catch (e) {}
        });
      } catch (e) {}
      setTimeout(finish, ms);
    });
    mem.set(a, p); p.then(v => { if (!v) mem.delete(a); }); return p;
  }
  const remember = profile => { try { localStorage.setItem(profile.passkey ? "lgtie.rid.pk." + profile.passkey : localKey(profile.address), codeOf(profile)); } catch (e) {} mem.delete(profile.passkey ? "pk:" + profile.passkey : profile.address); };
  const keysOfAccount = id => window.TB_PASSKEYS && window.TB_PASSKEYS.accountKeys ? window.TB_PASSKEYS.accountKeys(Number(id)) : Promise.resolve([]);
  /// The newest valid profile for a passkey account: this device first, then the relays for a few seconds.
  function lookupPk(id, {relays, ms = 3500, fresh = false} = {}) {
    id = String(id); const k = "pk:" + id; if (!fresh && mem.has(k)) return mem.get(k);
    const p = new Promise(resolve => {
      let best = null, done = false, stop = null; const finish = () => { if (done) return; done = true; try { stop && stop(); } catch (e) {} resolve(best ? best.profile : null); };
      (async () => { try { const c = localStorage.getItem("lgtie.rid.pk." + id), r = c && await parsePk(c, keysOfAccount); if (r && r.ok && r.profile.passkey === id) best = {at: 0, profile: r.profile}; } catch (e) {} })();
      const N_ = NOSTR(), t0 = Date.now();
      try { stop = N_.listen(relays || N_.relaysConfigured(), {kinds: [N_.KIND], "#t": [tagOfPk(id)], limit: 20}, async ev => { try { const r = await parsePk(JSON.parse(ev.content).code, keysOfAccount); if (r.ok && r.profile.passkey === id && (!best || ev.created_at > best.at)) { best = {at: ev.created_at, profile: r.profile}; setTimeout(finish, Math.max(300, 900 - (Date.now() - t0))); } } catch (e) {} }); } catch (e) {}
      setTimeout(finish, ms);
    });
    mem.set(k, p); p.then(v => { if (!v) mem.delete(k); }); return p;
  }

  // ---------- browser UI ----------
  const short = a => a.slice(0, 6) + "…" + a.slice(-4), link = u => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(u.replace(/^https:\/\//, ""))}</a>`;
  const pageBadge = r => r.status === "verified" ? `<span class="badge ok">public page confirms it</span>` : r.status === "missing" ? `<span class="badge warn">page does not show the proof</span>` : `<span class="badge">page could not be read here</span>`;
  const nameHtml = p => `<b>${esc(p.name)}</b>${p.role ? ", " + esc(p.role) : ""}`;
  const ARR_LABEL = {split: "paid through escrow", sponsored: "paid through escrow", volunteer: "volunteer, free"};   // older profiles may still say "split": every fee is now paid by the business through escrow
  /// Availability as the reviewer last stated it. It goes stale after 30 days: that says it was not re-confirmed, not that the profile is gone.
  function availability(p, now = Date.now()) {
    if (!p.avail) return {state: "none"};
    const age = (now - Date.parse(p.confirmed + "T00:00:00Z")) / 86400000;
    return age > 30 ? {state: "stale", was: p.avail, date: p.confirmed} : {state: p.avail === "yes" ? "available" : "unavailable", date: p.confirmed};
  }
  /// The optional directory details of a profile, each plainly marked as the reviewer's own statement.
  function detailsHtml(p) {
    const a = availability(p), arr = [...new Set((p.arrangements || "").split(",").filter(Boolean).map(x => ARR_LABEL[x]).filter(Boolean))];
    const av = a.state === "none" ? "" : a.state === "available" ? `<span class="badge ok">available</span> <span class="small mute">confirmed ${esc(a.date)}</span>` : a.state === "unavailable" ? `<span class="badge warn">not available now</span> <span class="small mute">confirmed ${esc(a.date)}</span>` : `<span class="badge">availability not confirmed recently</span> <span class="small mute">last said ${a.was === "yes" ? "available" : "not available"} on ${esc(a.date)}</span>`;
    const bits = [p.regions && `Regions they know: ${esc(p.regions)}`, arr.length && `Fee: ${arr.join("; ")}`, p.max && `Most cases at once: ${esc(p.max)}`, p.response && `Typical response: ${esc(p.response)}`].filter(Boolean);
    return (av || bits.length) ? `<p class="small">${av}${av && bits.length ? " · " : ""}${bits.join(" · ")} <span class="mute">(the reviewer's own statement, not checked by LGtie)</span></p>` : "";
  }
  const extraHtml = p => [p.specialty && "Specialty: " + esc(p.specialty), p.fee && "Fee: " + esc(p.fee)].filter(Boolean).join(" · ");
  // Fill every <span data-rid="0x…"> on the page with the reviewer's name (or a note that only an address is known).
  async function decorate(root) {
    for (const el of root.querySelectorAll("[data-consent]")) {
      const addr = el.getAttribute("data-consent"); if (!ADDR.test(addr) || el.dataset.done) continue; el.dataset.done = "1";
      el.innerHTML = `<h3>Before you accept: who will decide?</h3><p class="small mute">Looking for the reviewer's signed identity…</p>`;
      lookup(addr).then(p => { if (el.isConnected) el.innerHTML = consentHtml(addr, p); });
    }
    for (const el of root.querySelectorAll("[data-ridpk]")) {   // a reviewer who uses a passkey: show their signed name instead of the account number
      const id = el.getAttribute("data-ridpk"); if (!/^[1-9]\d{0,11}$/.test(id) || el.dataset.done) continue; el.dataset.done = "1";
      lookupPk(id).then(p => { if (p && el.isConnected) el.innerHTML = `${nameHtml(p)} <span class="badge ok">signed identity</span>`; }).catch(() => {});
    }
    for (const el of root.querySelectorAll("[data-rid]")) {
      const addr = el.getAttribute("data-rid"); if (!ADDR.test(addr) || el.dataset.done) continue; el.dataset.done = "1";
      el.innerHTML = `<span class="small mute">looking for a signed identity…</span>`;
      lookup(addr).then(p => {
        if (!el.isConnected) return;
        const shortForm = el.hasAttribute("data-rid-short");
        el.innerHTML = p ? `<span class="rid"><span>${nameHtml(p)} <span class="badge ok">signed identity</span></span>${shortForm ? "" : `<span class="small mute">${link(p.url)}${extraHtml(p) ? " · " + extraHtml(p) : ""}</span>${p.disclosure ? `<span class="small mute">Disclosed relationships: ${esc(p.disclosure)}</span>` : ""}`}</span>`
          : shortForm ? `<code>${esc(addr.slice(0, 6) + "…" + addr.slice(-4))}</code> <span class="badge warn">address only</span>` : `<span class="badge warn">address only</span> <span class="small mute">no signed identity found. <a href="#reviewer/${addr}">Ask the reviewer to add one</a>.</span>`;
      });
    }
  }
  // "Before you accept": shown to whoever is asked to accept an agreement, so a reviewer is never accepted as a bare address.
  const consentHtml = (addr, p) => {
    const principle = `<p class="small">You do not have to accept a reviewer the other side chose. If you are not comfortable, do not accept: ask for a different reviewer, who will need a new proposal. Once you accept, the reviewer cannot be changed.</p>`;
    if (!p) return `<h3>Before you accept: who will decide?</h3><p><span class="badge warn">address only</span> The reviewer is only a wallet address, <code>${esc(addr)}</code></p><p class="small">You cannot tell who this is, or whether they work for or are paid by the other side. Ask for a reviewer with a signed identity before you accept.</p>${principle}`;
    return `<h3>Before you accept: who will decide?</h3><p style="font-size:18px;margin:0 0 6px">${nameHtml(p)} <span class="badge ok">identity signed by this wallet</span></p><p class="small">Public page: ${link(p.url)}${p.specialty ? " · Specialty: " + esc(p.specialty) : ""}${p.fee ? " · Fee: " + esc(p.fee) : ""}</p>
      ${p.disclosure ? `<p class="small">Disclosed relationships: <b>${esc(p.disclosure)}</b></p><p class="small mute">That is the reviewer's own statement. LGtie cannot check it, so ask the other side whether they employ or pay this person.</p>` : `<p class="small"><span class="badge warn">no disclosure</span> This reviewer has not said whether they have any relationship with the people they judge. Ask them, and ask the other side, before you accept.</p>`}${principle}`;
  };
  const field = (id, label, ph, extra = "") => `<label class="field"><span>${label}</span><input id="${id}" type="text" placeholder="${ph}" autocomplete="off" ${extra}></label>`;
  // The "who is this reviewer" card on #reviewer/<address>. If the connected wallet is this address, it also offers the setup.
  async function profileCard(el, addr) {
    addr = addr.toLowerCase();
    el.innerHTML = `<h3>Who is this reviewer?</h3><div id="rid-view"><p class="small mute">Looking for a signed identity…</p></div><div id="rid-setup"></div>`;
    const view = el.querySelector("#rid-view"), setup = el.querySelector("#rid-setup");
    async function show(p) {
      if (!p) { view.innerHTML = `<p><span class="badge warn">address only</span> No signed identity was found for <code>${addr}</code>. Anyone can be named reviewer by an address alone, so ask this person to add a profile before you accept them.</p>`; return; }
      view.innerHTML = `<p style="font-size:20px;margin:0 0 6px">${nameHtml(p)}</p><p class="small">Public page: ${link(p.url)} <span id="rid-pg" class="mute">checking…</span></p>
        ${p.specialty ? `<p class="small">Specialty: <b>${esc(p.specialty)}</b></p>` : ""}${detailsHtml(p)}${p.disclosure ? `<p class="small">Disclosed relationships: <b>${esc(p.disclosure)}</b> <span class="mute">This is the reviewer's own statement. LGtie cannot check it.</span></p>` : `<p class="small"><span class="badge warn">no disclosure</span> This reviewer has not said whether they have any relationship with the people they judge.</p>`}${p.fee ? `<p class="small">Fee: <b>${esc(p.fee)}</b>. <span class="mute">Agreed and paid directly between the parties and the reviewer. LGtie holds no money.</span></p>` : ""}
        <p class="small"><span class="badge ok">signed by this wallet</span> The name was signed with the wallet <code>${addr}</code>, and anyone can re-check that signature.</p>
        <details class="small"><summary>The signed profile code</summary><textarea readonly rows="3" style="width:100%">${esc(makeCode(p))}</textarea></details>
        <p class="small mute">This shows that whoever controls the wallet also controls the public page. It does not show that the person is honest or free of conflicts.</p>`;
      const r = await checkPage(p); const pg = view.querySelector("#rid-pg"); if (pg) pg.innerHTML = pageBadge(r) + (r.status === "unreadable" ? ` <span class="small mute">Open the page and look for the code above.</span>` : "");
    }
    show(await lookup(addr, {fresh: true}));
    setup.innerHTML = `<div class="row"><button class="btn small ghost" id="rid-me" type="button">This is my address: set up my profile</button><span id="rid-msg" class="small"></span></div>`;
    setup.querySelector("#rid-me").onclick = async () => {
      const msg = setup.querySelector("#rid-msg");
      try {
        msg.textContent = "Connect your wallet…"; const acct = await window.TB_WALLET.connect();
        if (acct.toLowerCase() !== addr) { msg.innerHTML = `<span class="err">The connected wallet is ${short(acct)}, not ${short(addr)}. Switch accounts in your wallet and try again.</span>`; return; }
        msg.textContent = "";
        setup.innerHTML = `<div class="note"><b>Sign a short statement with this wallet.</b> It costs nothing and sends no transaction.</div>
          ${field("rid-name", "Your name", "For example: Amina Yusuf", 'maxlength="80"')}${field("rid-role", "Role or organisation (optional)", "For example: independent warranty assessor", 'maxlength="100"')}${field("rid-spec", "What you can judge (optional, separate with commas)", "For example: used electronics, smart-contract security", 'maxlength="120"')}${field("rid-fee", "Your fee (optional)", "For example: 20 USDT per case, or free", 'maxlength="60"')}
          <div class="field"><span>How you can be paid (optional)</span><div class="row" id="rid-arr"><label class="check"><input type="checkbox" value="sponsored"> <span>Paid through escrow: the business pays</span></label><label class="check"><input type="checkbox" value="volunteer"> <span>Volunteer: no fee</span></label></div><em class="small mute">The business puts your fee in an escrow contract; you are paid automatically when you decide. LGtie never holds or takes any of it.</em></div>
          ${field("rid-reg", "Regions you know (optional, information only)", "For example: West Africa, UK", 'maxlength="80"')}
          <div class="fgrid2"><label class="field"><span>Availability (optional)</span><select id="rid-av"><option value="">Not stating</option><option value="yes">Available for new cases</option><option value="no">Not available right now</option></select></label><label class="field"><span>Most cases at once (optional)</span><input id="rid-max" type="text" inputmode="numeric" placeholder="For example: 5" maxlength="2"></label></div>
          ${field("rid-resp", "Typical response time (optional)", "For example: within 24 hours", 'maxlength="40"')}${field("rid-dis", "Relationships to disclose", "For example: Independent. No employment, financial or personal tie to either party.", 'maxlength="200"')}${field("rid-url", "A public page you control", "https://github.com/your-name", 'maxlength="200"')}
          <label class="check"><input type="checkbox" id="rid-list"> <span><b>List me in the reviewer directory.</b> People looking for a reviewer can find you. It says "self-listed, not checked by LGtie", shows your signed details and a record read from the chain, and does not endorse you. Needs a disclosure above.</span></label>
          <div class="row"><button class="btn small" id="rid-sign" type="button">Sign with my wallet</button><span id="rid-m2" class="small"></span></div><div id="rid-out"></div>`;
        setup.querySelector("#rid-sign").onclick = async () => {
          const m2 = setup.querySelector("#rid-m2"), v = validate({name: setup.querySelector("#rid-name").value, role: setup.querySelector("#rid-role").value, specialty: setup.querySelector("#rid-spec").value, fee: setup.querySelector("#rid-fee").value, disclosure: setup.querySelector("#rid-dis").value, url: setup.querySelector("#rid-url").value, regions: setup.querySelector("#rid-reg").value, arrangements: [...setup.querySelectorAll("#rid-arr input:checked")].map(x => x.value), avail: setup.querySelector("#rid-av").value, confirmed: today(), max: setup.querySelector("#rid-max").value, response: setup.querySelector("#rid-resp").value, listed: setup.querySelector("#rid-list").checked});
          if (!v.ok) { m2.innerHTML = `<span class="err">${esc(v.error)}</span>`; return; }
          if (!v.disclosure) { m2.innerHTML = `<span class="err">Say whether you have any relationship with the people you may judge (an employer, a financial tie, a friend). If none, write that you are independent. The people agreeing to you will read it.</span>`; return; }
          try {
            m2.textContent = "Confirm the signature in your wallet…";
            const text = statement({...v, address: addr}), sig = await window.ethereum.request({method: "personal_sign", params: [K.hex(K.utf8(text)), addr]});
            const profile = {...v, address: addr, sig}, r = parse(makeCode(profile)); if (!r.ok) throw new Error(r.error);
            remember(r.profile); m2.textContent = "";
            setup.querySelector("#rid-out").innerHTML = signedHtml("rid", r.code, "address");
            const q = s => setup.querySelector(s);
            q("#rid-copy").onclick = async () => { try { await navigator.clipboard.writeText(r.code); q("#rid-copy").textContent = "Copied"; } catch (e) { q("#rid-code").select(); } };
            q("#rid-pub").onclick = async () => { q("#rid-m3").textContent = "Publishing…"; const n = await publish(r.profile).catch(() => 0); q("#rid-m3").innerHTML = n ? `<span class="ok">Published to ${n} relay${n === 1 ? "" : "s"}.</span>` : `<span class="err">No relay accepted it. Your profile is still kept on this device; try again later.</span>`; if (n) { mem.delete(addr); show(r.profile); } };
            q("#rid-chk").onclick = async () => { q("#rid-m4").textContent = "Reading your page…"; const c = await checkPage(r.profile); q("#rid-m4").innerHTML = pageBadge(c) + (c.why ? ` <span class="small mute">${esc(c.why)}</span>` : ""); };
          } catch (e) { m2.innerHTML = `<span class="err">${esc(e && e.message ? e.message : String(e))}</span>`; }
        };
      } catch (e) { msg.innerHTML = `<span class="err">${esc(e && e.message ? e.message : String(e))}</span>`; }
    };
  }
  // What the reviewer sees after signing: publishing is the one step that matters; proving a public page is optional and tucked away.
  const signedHtml = (p, code, who) => `<div class="card"><h4>Your profile is signed</h4>
    <p class="small">Publish it so you appear in the directory and both sides can see your name next to your ${who}.</p>
    <div class="row"><button class="btn" id="${p}-pub" type="button">Publish my profile</button><span id="${p}-m3" class="small"></span></div>
    <details style="margin-top:14px"><summary class="small"><b>Optional:</b> show that your public page is really yours</summary>
      <p class="small">This only adds a "page verified" badge next to your name. You are listed without it. Put the code below somewhere on your public page (your bio, or a note), then press the check.</p>
      <textarea id="${p}-code" readonly rows="3" style="width:100%">${esc(code)}</textarea>
      <div class="row"><button class="btn small ghost" id="${p}-copy" type="button">Copy the code</button><button class="btn small ghost" id="${p}-chk" type="button">Check my public page</button><span id="${p}-m4" class="small"></span></div></details></div>`;
  /// On a form with a reviewer address: find who it is by itself (their signed profile, from this device or the relays) as soon as the address is typed or
  /// picked, and show it. Nobody pastes codes. Returns a getter for the line added to the written terms ({line: ""} when no signed identity was found).
  function autoIdentity(input, out) {
    let cur = {addr: "", p: null};
    const run = async () => {
      const raw = String(input.value || "").trim(), a = raw.toLowerCase(), pk = /^#?\s*([1-9]\d{0,11})$/.exec(raw);
      if (!(ADDR.test(a) && !/^0x0+$/.test(a)) && !pk) { cur = {addr: "", p: null}; out.innerHTML = ""; return; }
      if (a === cur.addr) return; cur = {addr: a, p: null};
      out.innerHTML = `<span class="small mute">Looking up who this is…</span>`;
      const p = await (pk ? lookupPk(pk[1]) : lookup(a)).catch(() => null); if (cur.addr !== a) return; cur.p = p;
      const who = pk ? "account #" + pk[1] : `<code>${esc(a.slice(0, 6) + "…" + a.slice(-4))}</code>`, rm = ` <a href="#" data-rvclear class="small">remove</a>`;
      out.innerHTML = p ? `<span class="rid"><span>✓ ${nameHtml(p)} <span class="badge ok">signed identity</span>${rm}</span><span class="small mute">${who} · ${link(p.url)}${p.disclosure ? " · Disclosed relationships: " + esc(p.disclosure) : ""}</span><span class="small mute">Their name and disclosure are added to the written terms, so both sides agree to the same person.</span></span>`
        : `<span class="badge warn">no profile</span> ${who}${rm} <span class="small mute">This reviewer has not published a signed profile, so the other side will only see ${pk ? "an account number" : "an address"}. You can still continue, or <a href="#directory">choose someone from the directory</a>.</span>`;
      const x = out.querySelector("[data-rvclear]"); if (x) x.onclick = e => { e.preventDefault(); input.value = ""; input.dispatchEvent(new Event("input", {bubbles: true})); };
    };
    input.addEventListener("input", run); input.addEventListener("change", run); run();
    return () => cur.p ? {line: termsLine(cur.p)} : {line: ""};
  }
  /// #reviewer/passkey: a reviewer with only a passkey signs a profile (and can list themselves in the directory). No wallet needed.
  function passkeyPage() {
    const main = document.querySelector("#main"), $ = x => main.querySelector(x), P = window.TB_PASSKEYS;
    main.innerHTML = `<h1>Be a reviewer with a passkey</h1><p class="lede">A reviewer decides the questions two people answered differently. You can do it with a passkey and no wallet: you sign, and whoever appoints you or submits your decision pays the small network fee. Your identity is your passkey <b>account</b>, so you keep it if you change phone.</p>
      <div class="card"><h3 style="margin-top:0">Three steps</h3><ol class="small" style="margin:0;padding-left:20px;line-height:1.8">
        <li><b>Make a passkey</b> on <a href="#join">Get a passkey</a>. You get a link.</li>
        <li><b>Get registered:</b> send that link to someone with a wallet (a business you work with, or a friend). They tap it and press one button.</li>
        <li><b>Sign your profile</b> here and tick "list me", so businesses can find and choose you. You are paid through escrow, or you can volunteer.</li></ol>
        <p class="small mute" style="margin:8px 0 0">Already registered? Start at step 3: tap the button below.</p></div>
      <div class="card"><div class="row"><button class="btn" id="rpk-find" type="button">Find my account with my passkey</button><a class="btn ghost" href="#join">I need a passkey first</a><span id="rpk-msg" class="small"></span></div></div><div id="rpk-body"></div>
      <p class="small"><a href="#directory">Find a reviewer</a> · <a href="#reviewer">Activity record of every reviewer</a></p>`;
    $("#rpk-find").onclick = async () => {
      const m = $("#rpk-msg"); m.className = "small mute"; m.textContent = "Follow your device's prompt…";
      try {
        const r = await P.findAccount();
        if (!r.accountId) { m.textContent = ""; $("#rpk-body").innerHTML = `<div class="note">No account is registered for this passkey yet. Create your passkey at <a href="#join">Get a passkey</a> and give the claim code to someone with a wallet, who registers it for a tiny fee. Then come back.</div>`; return; }
        m.className = "small ok"; m.textContent = `✓ Account #${r.accountId} is controlled by your passkey.`; showForm(r);
      } catch (e) { m.className = "small err"; m.textContent = (e && e.message) || String(e); }
    };
    async function showForm({accountId, credentialId}) {
      const body = $("#rpk-body"); body.innerHTML = `<div class="card" id="rpk-cur"><p class="small mute">Looking for a profile you published…</p></div>
        <div class="note"><b>Sign a short statement with your passkey.</b> It costs nothing and sends no transaction. Whoever reads it can check that it came from a key of account #${accountId}.</div>
        ${field("rpk-name", "Your name", "For example: Rafi Bello", 'maxlength="80"')}${field("rpk-role", "Role or organisation (optional)", "For example: community moderator", 'maxlength="100"')}${field("rpk-spec", "What you can judge (optional, separate with commas)", "For example: marketplace disputes, electronics", 'maxlength="120"')}${field("rpk-fee", "Your fee (optional)", "For example: 20 USDT per case, or free", 'maxlength="60"')}
        <div class="field"><span>How you can be paid (optional)</span><div class="row" id="rpk-arr"><label class="check"><input type="checkbox" value="sponsored"> <span>Paid through escrow: the business pays</span></label><label class="check"><input type="checkbox" value="volunteer"> <span>Volunteer: no fee</span></label></div><em class="small mute">The business puts your fee in an escrow contract; you are paid automatically when you decide. LGtie never holds or takes any of it.</em></div>
        ${field("rpk-reg", "Regions you know (optional, information only)", "For example: West Africa", 'maxlength="80"')}
        <div class="fgrid2"><label class="field"><span>Availability (optional)</span><select id="rpk-av"><option value="">Not stating</option><option value="yes">Available for new cases</option><option value="no">Not available right now</option></select></label><label class="field"><span>Most cases at once (optional)</span><input id="rpk-max" type="text" inputmode="numeric" maxlength="2" placeholder="For example: 5"></label></div>
        ${field("rpk-resp", "Typical response time (optional)", "For example: within 24 hours", 'maxlength="40"')}${field("rpk-dis", "Relationships to disclose", "For example: Independent. No employment, financial or personal tie to either party.", 'maxlength="200"')}${field("rpk-url", "A public page you control", "https://github.com/your-name", 'maxlength="200"')}
        <label class="check"><input type="checkbox" id="rpk-list"> <span><b>List me in the reviewer directory.</b> It says "self-listed, not checked by LGtie". Needs a disclosure above.</span></label>
        <div class="row"><button class="btn" id="rpk-sign" type="button">Sign with my passkey</button><span id="rpk-m2" class="small"></span></div><div id="rpk-out"></div>`;
      lookupPk(accountId, {fresh: true}).then(p => { const el = body.querySelector("#rpk-cur"); if (el) el.innerHTML = p ? `<p style="font-size:18px;margin:0 0 4px">${nameHtml(p)} <span class="badge ok">signed by passkey account #${accountId}</span>${p.listed ? ` <span class="badge warn">listed in the directory</span>` : ""}</p>${detailsHtml(p)}<p class="small mute">This is your published profile. Sign again below to change it.</p>` : `<p class="small">No profile published for account #${accountId} yet.</p>`; });
      body.querySelector("#rpk-sign").onclick = async () => {
        const m2 = body.querySelector("#rpk-m2"), q = x => body.querySelector(x).value;
        const v = validate({name: q("#rpk-name"), role: q("#rpk-role"), specialty: q("#rpk-spec"), fee: q("#rpk-fee"), disclosure: q("#rpk-dis"), url: q("#rpk-url"), regions: q("#rpk-reg"), arrangements: [...body.querySelectorAll("#rpk-arr input:checked")].map(x => x.value), avail: q("#rpk-av"), confirmed: today(), max: q("#rpk-max"), response: q("#rpk-resp"), listed: body.querySelector("#rpk-list").checked});
        if (!v.ok) { m2.innerHTML = `<span class="err">${esc(v.error)}</span>`; return; }
        if (!v.disclosure) { m2.innerHTML = `<span class="err">Say whether you have any relationship with the people you may judge (an employer, a financial tie, a friend). If none, write that you are independent.</span>`; return; }
        try {
          m2.textContent = "Follow your device's prompt…"; const base = {...v, passkey: String(accountId), address: ""}, sig = await window.TB_CARDS.sign({credentialId}, digestPk(base));
          const r = await parsePk(makeCodePk({...base, sig}), keysOfAccount); if (!r.ok) throw new Error(r.error);
          remember(r.profile); m2.textContent = "";
          body.querySelector("#rpk-out").innerHTML = signedHtml("rpk", r.code, "account");
          const o = body.querySelector("#rpk-out"); o.querySelector("#rpk-copy").onclick = async e => { try { await navigator.clipboard.writeText(r.code); e.target.textContent = "Copied"; } catch (x) { o.querySelector("#rpk-code").select(); } };
          o.querySelector("#rpk-pub").onclick = async () => { const m3 = o.querySelector("#rpk-m3"); m3.textContent = "Publishing…"; const n = await publish(r.profile).catch(() => 0); m3.innerHTML = n ? `<span class="ok">Published to ${n} relay${n === 1 ? "" : "s"}.</span>` : `<span class="err">No relay accepted it. Your profile is kept on this device; try again later.</span>`; if (n) mem.delete("pk:" + accountId); };
          o.querySelector("#rpk-chk").onclick = async () => { const m4 = o.querySelector("#rpk-m4"); m4.textContent = "Reading your page…"; const c = await checkPage(r.profile); m4.innerHTML = pageBadge(c) + (c.why ? ` <span class="small mute">${esc(c.why)}</span>` : ""); };
        } catch (e) { m2.innerHTML = `<span class="err">${esc((e && e.message) || String(e))}</span>`; }
      };
    }
  }
  // On the reviewer's own decision form: say plainly whether the people they are deciding for can see who they are.
  async function noteFor(el, addr) {
    if (!el || !ADDR.test(addr || "")) return; const p = await lookup(addr);
    el.innerHTML = p ? `<p class="small">Both sides see you as ${nameHtml(p)}, with the identity you signed.</p>` : `<p class="small"><span class="badge warn">address only</span> Both sides currently see only your wallet address. <a href="#reviewer/${addr}">Add a signed identity</a> so they know who decided.</p>`;
  }

  // Pages are drawn at different times; fill any [data-rid] span that appears.
  if (typeof document !== "undefined" && typeof MutationObserver !== "undefined") { let t = 0; new MutationObserver(() => { clearTimeout(t); t = setTimeout(() => decorate(document), 120); }).observe(document.documentElement, {childList: true, subtree: true}); }

  const api = {autoIdentity, recover, personalHash, statement, validate, makeCode, parse, termsLine, checkPage, publish, lookup, remember, decorate, profileCard, noteFor, PREFIX, tagOf, DIRECTORY_TAG, ARRANGEMENTS, today, availability, detailsHtml, ARR_LABEL, nameHtml, link, PREFIX2, idKey, digestPk, makeCodePk, parsePk, parseAny, codeOf, tagOfPk, lookupPk, passkeyPage};
  if (typeof module !== "undefined" && module.exports) module.exports = api; else window.TB_RID = api;
})();
