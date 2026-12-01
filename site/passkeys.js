// Passkey parties: a customer with no wallet acts with a passkey (Face ID, fingerprint, PIN); anyone with a wallet relays the signed message.
// Pages: #join (create a passkey), #mine (find my agreements and cases, check I control the account, sign), #relay/<pack> (send a signed
// action), #pk/agree, #pk/agreement/<id>, #pk/case/<id> (the business and reviewer, using wallets). Static: no server. See docs/PASSKEYS.md.
(function () {
  "use strict";
  const K = window.TB_PK, CFG = window.TB_CONFIG, TB = window.TB, W = () => window.TB_WALLET, main = document.querySelector("#main"), $ = s => document.querySelector(s);
  const ZERO = "0x" + "0".repeat(40), DAY = 86400, STATUS = ["Waiting for answers", "Waiting for the reviewer", "Decided", "No decision (expired)"];
  const esc = s => String(s).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));
  const short = a => a.slice(0, 6) + "…" + a.slice(-4), isAddr = a => /^0x[0-9a-fA-F]{40}$/.test(a), hexw = n => K.hex(K.u256(n));
  // Contract "eras", newest first. The newest live one is used: v8 (AgreementRegistryV4: agreement cards, and TiebreakCaseV7: a reviewer can be agreed after a
  // dispute starts), else v7 (AgreementRegistryV3: a passkey can propose, and a second TiebreakCaseV6), else v6 (TiebreakCaseV6: automatic questions), else v5
  // (V4 plus billing), else the original V4 pair. Each era says which agreement registry its cases refer to. The passkey registry never changed. Agreements and
  // cases on older contracts stay readable and usable at #pk/v2agreement|v7agreement/<id> and #pk/v4case|v5case|v6case|v7case/<id>.
  const live = c => !!(c && c.cases && c.cases !== ZERO);
  const V2AG = () => (CFG.v4 || {}).agreements;
  const ERAS = () => { const out = [];
    [["v9", CFG.v9], ["v8", CFG.v8], ["v7", CFG.v7]].forEach(([tag, c]) => { if (live(c)) out.push({tag, cases: c.cases, ag: c.agreements}); });
    [["v6", CFG.v6], ["v5", CFG.v5]].forEach(([tag, c]) => { if (live(c)) out.push({tag, cases: c.cases, ag: V2AG()}); });
    if (CFG.v4 && CFG.v4.cases) out.push({tag: "v4", cases: CFG.v4.cases, ag: V2AG()});
    return out; };
  const ACTIVE = () => ERAS()[0] || null;
  const same = (x, y) => !!x && !!y && x.toLowerCase() === y.toLowerCase();
  const activeAg = () => (ACTIVE() && ACTIVE().ag) || V2AG();
  const canProposeSigned = () => !!ACTIVE() && ["v7", "v8", "v9"].includes(ACTIVE().tag);   // AgreementRegistryV3 and later have proposeSigned
  const canCards = () => !!ACTIVE() && (ACTIVE().tag === "v8" || ACTIVE().tag === "v9");   // AgreementRegistryV4 has anchor (agreement cards)
  const canAppointments = () => !!ACTIVE() && ACTIVE().tag === "v9";   // TiebreakCaseV8: a reviewer can be a passkey account, and an appointment carries fee terms   // AgreementRegistryV4 has anchor (agreement cards)
  /// Eras before the active one (their case contract differs), newest first.
  const OLDER = () => { const act = ACTIVE(); return act ? ERAS().slice(1).filter(e => !same(e.cases, act.cases)).map(e => ({tag: e.tag, addr: e.cases, ag: e.ag})) : []; };
  const eraOf = tag => OLDER().find(o => o.tag === tag);
  /// A short tag for an agreement registry other than the active one: v7 (AgreementRegistryV3) or v2.
  const regTag = ag => same(ag, activeAg()) ? "" : same(ag, (CFG.v7 || {}).agreements) ? "v7" : "v2";
  let LEGACY = null; window.addEventListener("hashchange", () => { if (!/^#pk\/(v[45678]case|v[27]agreement)\//.test(location.hash)) LEGACY = null; });
  const legacyCases = async () => (await Promise.all(OLDER().map(async o => (await scan(o.addr, id => call(o.addr, enc("get", ["uint256"], [id])).then(decodeCase)).catch(() => [])).map(c => ({...c, legacy: o.tag}))))).flat();
  /// Agreements in registries older than the active one (V3 and/or V2).
  const legacyAgreements = async () => { const regs = []; OLDER().forEach(o => { if (o.ag && !same(o.ag, activeAg()) && !regs.some(r => same(r, o.ag))) regs.push(o.ag); });
    return (await Promise.all(regs.map(async r => (await scan(r, id => call(r, enc("get", ["uint256"], [id])).then(decodeAgreement)).catch(() => [])).map(a => ({...a, legacy: regTag(r)}))))).flat(); };
  /// Every case from every era whose cases refer to this agreement registry (the active era's cases are not tagged as legacy).
  const casesOnRegistry = async reg => { const out = []; for (const e of ERAS().filter(e => same(e.ag, reg))) { const rs = await scan(e.cases, id => call(e.cases, enc("get", ["uint256"], [id])).then(decodeCase)).catch(() => []); rs.forEach(c => out.push(same(e.cases, (ACTIVE() || {}).cases) ? c : {...c, legacy: e.tag})); } return out; };
  const caseHref = c => (c.legacy ? "#pk/" + c.legacy + "case/" : "#pk/case/") + c.id;
  const agHref = a => (typeof a === "object" && a.legacy ? "#pk/" + a.legacy + "agreement/" : LEGACY ? "#pk/" + LEGACY.agTag + "agreement/" : "#pk/agreement/") + (typeof a === "object" ? a.id : a);
  const V4 = () => { const base = CFG.v4 || {}; if (LEGACY) return {...base, cases: LEGACY.cases, agreements: LEGACY.agreements}; const a = ACTIVE(); return a ? {...base, cases: a.cases, agreements: activeAg()} : base; }, deployed = () => !!(V4().cases && V4().cases !== ZERO && V4().passkeys && V4().agreements);
  const isZero = a => /^0x0*$/i.test(String(a || ""));
  const copy = async (t, btn) => { try { await navigator.clipboard.writeText(t); const o = btn.textContent; btn.textContent = "Copied"; setTimeout(() => btn.textContent = o, 1400); } catch { prompt("Copy this:", t); } };
  const when = sec => new Date(Number(sec) * 1000).toLocaleString([], {dateStyle: "medium", timeStyle: "short"});
  const notDeployed = title => { main.innerHTML = `<h1>${title}</h1><div class="note">Passkey cases are built and tested but not deployed on X Layer yet, so this page has nothing to talk to.</div>`; };

  // ---------- chain reads ----------
  const enc = (name, types, vals) => K.hex(K.call(name, types, vals));
  const call = (to, data) => W().rpc("eth_call", [{to, data}, "latest"]);
  const words = h => { const x = h.replace(/^0x/, ""), out = []; for (let i = 0; i + 64 <= x.length; i += 64) out.push(BigInt("0x" + x.slice(i, i + 64))); return out; };
  const addrOf = n => "0x" + n.toString(16).padStart(40, "0");
  const readNonce = async id => words(await call(V4().passkeys, enc("nonceOf", ["uint256"], [id])))[0];
  const readAccountByHandle = async h => words(await call(V4().passkeys, enc("accountOfHandle", ["bytes32"], [h])))[0];
  const readKey = async (id, i) => { const w = words(await call(V4().passkeys, enc("keyAt", ["uint256", "uint256"], [id, i]))); return {x: w[0], y: w[1], rpIdHash: "0x" + w[2].toString(16).padStart(64, "0")}; };
  const readKeyCount = async id => Number(words(await call(V4().passkeys, enc("keyCount", ["uint256"], [id])))[0]);
  function decodeAgreement(h) { const w = words(h); return {proposer: {wallet: addrOf(w[0]), passkey: w[1]}, counterparty: {wallet: addrOf(w[2]), passkey: w[3]}, ruleSetId: Number(w[4]), termsHash: "0x" + w[5].toString(16).padStart(64, "0"), reviewer: addrOf(w[6]), answerWindow: Number(w[7]), reviewWindow: Number(w[8]), proposedAt: Number(w[9]), acceptedAt: Number(w[10]), cancelled: w[11] === 1n}; }
  /// TiebreakCaseV8: the reviewer is two words (a wallet or a passkey account) and the appointment adds the fee-terms fingerprint, so the case is 33 words.
  /// `reviewer` stays the wallet address (empty for a passkey reviewer), so code written for earlier cases keeps working; `reviewerPasskey` is the account id.
  function decodeCaseV8(w) { return {v8: true, ruleSetId: Number(w[0]), filer: {wallet: addrOf(w[1]), passkey: w[2]}, decider: {wallet: addrOf(w[3]), passkey: w[4]}, reviewer: addrOf(w[5]), reviewerPasskey: w[6], filerOp: addrOf(w[7]), deciderOp: addrOf(w[8]), evidenceHash: w[9], agreementId: Number(w[10]), openedAt: Number(w[11]), answerBy: Number(w[12]), reviewWindow: Number(w[13]), reviewBy: Number(w[14]),
    filerAnswers: w[15], deciderAnswers: w[16], filerIn: w[17] === 1n, deciderIn: w[18] === 1n, disputed: w[19], finalAnswers: w[20], result: Number(w[21]), filerOk: w[22] === 1n, deciderOk: w[23] === 1n, accepted: w[24] === 1n, reviewerAcked: w[24] === 1n, volunteer: w[25] === 1n, acceptRequired: w[26] === 1n,
    termsHash: "0x" + w[27].toString(16).padStart(64, "0"), autoMask: w[29], autoBits: w[30], evMask: w[31], status: Number(w[32])}; }
  function decodeCase(h) { const w = words(h); if (w.length >= 33) return decodeCaseV8(w); return {ruleSetId: Number(w[0]), filer: {wallet: addrOf(w[1]), passkey: w[2]}, decider: {wallet: addrOf(w[3]), passkey: w[4]}, reviewer: addrOf(w[5]), filerOp: addrOf(w[6]), deciderOp: addrOf(w[7]), evidenceHash: w[8], agreementId: Number(w[9]), openedAt: Number(w[10]), answerBy: Number(w[11]), reviewWindow: Number(w[12]), reviewBy: Number(w[13]),
    filerAnswers: w[14], deciderAnswers: w[15], filerIn: w[16] === 1n, deciderIn: w[17] === 1n, disputed: w[18], finalAnswers: w[19], result: Number(w[20]), filerOk: w[21] === 1n, deciderOk: w[22] === 1n, reviewerAcked: w[23] === 1n, ...(w.length >= 28 ? {autoMask: w[24], autoBits: w[25], evMask: w[26], status: Number(w[27])} : {autoMask: 0n, autoBits: 0n, evMask: 0n, status: Number(w[24])})}; }   /* V6 adds autoMask, autoBits, evMask before status */
  const readEvidence = async id => {
    const n = Number(words(await call(V4().cases, enc("evidenceCount", ["uint256"], [id])))[0]), out = [];
    for (let i = 0; i < n; i++) {
      const x = (await call(V4().cases, enc("evidenceAt", ["uint256", "uint256"], [id, i]))).replace(/^0x/, ""), wd = k => BigInt("0x" + x.slice(k * 64, k * 64 + 64)), ts = Number(wd(0)) / 32;
      const base = ts * 64 + Number(wd(ts + 5)) * 2, len = Number(BigInt("0x" + x.slice(base, base + 64))), note = new TextDecoder().decode(Uint8Array.from(x.slice(base + 64, base + 64 + len * 2).match(/../g) || [], b => parseInt(b, 16)));
      out.push({by: addrOf(wd(ts)), passkey: wd(ts + 1), question: Number(wd(ts + 2)), at: Number(wd(ts + 3)), hash: "0x" + wd(ts + 4).toString(16).padStart(64, "0"), note});
    }
    return out;
  };
  let namesFor2 = 0;
  const readAgreement = async id => decodeAgreement(await call(V4().agreements, enc("get", ["uint256"], [id])));
  const readCase = async id => decodeCase(await call(V4().cases, enc("get", ["uint256"], [id])));
  const count = async to => Number(words(await call(to, enc("count", [], [])))[0]);
  async function scan(to, reader, limit = 200) { const n = await count(to), out = [], lo = Math.max(1, n - limit + 1); for (let i = n; i >= lo; i -= 10) { const ids = []; for (let k = i; k > i - 10 && k >= lo; k--) ids.push(k); (await Promise.all(ids.map(id => reader(id).then(v => ({id, ...v}), () => null)))).forEach(v => v && out.push(v)); } return out; }
  const policyOf = ruleSetId => { const key = Object.keys(CFG.published).find(k => CFG.published[k].ruleSetId === Number(ruleSetId)); return key ? TB.parse(TB.TEMPLATES[key]).policy : null; };
  const bits = (m, n) => Array.from({length: n}, (_, k) => ((BigInt(m) >> BigInt(k)) & 1n) === 1n);
  /// Questions the contract answers (V6): `all` = every automatic question, `known` = those whose answer is already fixed, `yes` = their answers.
  const autoOf = (c, n) => ({all: bits(BigInt(c.autoMask || 0n) | BigInt(c.evMask || 0n), n), known: bits(c.autoMask || 0n, n), yes: bits(c.autoBits || 0n, n)});
  const chainBadge = (a, i) => a.known[i] ? `<span class="badge ok">Answered by the chain: ${a.yes[i] ? "Yes" : "No"}</span>` : `<span class="badge">Answered by the chain once both sides have answered</span>`;
  const chainNote = a => a.all.some(Boolean) ? `<p class="small mute">Questions marked “Answered by the chain” are worked out by the contract from facts fixed in advance in the published rules. Neither side can answer or dispute them, and the reviewer cannot change them.</p>` : "";
  const sha256 = async u8 => new Uint8Array(await crypto.subtle.digest("SHA-256", u8));
  const hashText = async t => K.hex(await sha256(K.utf8(t)));

  // ---------- the passkey itself ----------
  const STORE = "lgtie.passkey";
  const mine = () => { try { return JSON.parse(localStorage.getItem(STORE) || "null"); } catch { return null; } };
  const remember = o => { try { localStorage.setItem(STORE, JSON.stringify(o)); } catch {} };
  const rand = n => crypto.getRandomValues(new Uint8Array(n));
  const pad32 = v => "0x" + BigInt(v).toString(16).padStart(64, "0");
  async function createPasskey(label) {
    if (!window.PublicKeyCredential) throw new Error("This browser does not support passkeys.");
    const handle = rand(32), rpId = location.hostname;
    const cred = await navigator.credentials.create({publicKey: {rp: {name: "LGtie", id: rpId}, user: {id: handle, name: label || "LGtie claimant", displayName: label || "LGtie claimant"}, challenge: rand(32), pubKeyCredParams: [{type: "public-key", alg: -7}],
      authenticatorSelection: {residentKey: "required", userVerification: "required"}, attestation: "none"}});
    const spki = new Uint8Array(cred.response.getPublicKey()), xy = spki.slice(spki.length - 64);
    const info = {credentialId: K.b64u(new Uint8Array(cred.rawId)), x: K.hex(xy.slice(0, 32)), y: K.hex(xy.slice(32)), rpIdHash: K.hex(await sha256(K.utf8(rpId))), handleHash: K.keccak(handle), rpId};
    info.claim = "lgtie1." + K.b64u(K.utf8(JSON.stringify({x: info.x, y: info.y, rp: info.rpIdHash, h: info.handleHash, id: rpId})));
    remember(info); return info;
  }
  function parseClaim(code) {
    const m = /^lgtie1\.([A-Za-z0-9_-]+)$/.exec((code || "").trim()); if (!m) throw new Error("That is not a sign-up code. It starts with lgtie1.");
    let o; try { o = JSON.parse(new TextDecoder().decode(K.unb64u(m[1]))); } catch { throw new Error("That sign-up code is damaged."); }
    const h32 = v => /^0x[0-9a-f]{64}$/.test(v); if (!h32(o.x) || !h32(o.y) || !h32(o.rp) || !h32(o.h)) throw new Error("That sign-up code is incomplete.");
    return {x: BigInt(o.x), y: BigInt(o.y), rpIdHash: o.rp, handleHash: o.h, rpId: o.id || ""};
  }
  const fingerprint = c => K.keccak(K.concat([K.u256(c.x), K.u256(c.y)])).slice(2, 14).replace(/(.{4})/g, "$1 ").trim();

  // ---------- signing and relaying ----------
  // Sign one action: fetch the account's current nonce, build the challenge locally, ask the passkey, check on-chain that this passkey controls the account.
  // A signed action must be submitted in order (the contract requires the exact next number). If the customer signs a second action before the first
  // has been submitted, give it the following number and remember that locally. A remembered number is forgotten after a day (the deadline), or once the chain catches up.
  let lastSigned = null, chainNonceSeen = 0n;
  const nonceKey = id => "lgtie.nonce." + CFG.chainId + "." + id;
  async function nextNonce(id) {
    const chain = await readNonce(id); chainNonceSeen = chain; let q = null; try { q = JSON.parse(localStorage.getItem(nonceKey(id)) || "null"); } catch (e) {}
    return q && BigInt(q.next) > chain && Date.now() / 1000 - q.at < DAY ? BigInt(q.next) : chain;
  }
  const saveNonce = (id, nonce) => { try { localStorage.setItem(nonceKey(id), JSON.stringify({next: Number(nonce) + 1, at: Math.floor(Date.now() / 1000)})); } catch (e) {} };
  async function signAction({accountId, consumer, payloadHash, credentialId}) {
    const nonce = await nextNonce(accountId), head = await W().rpc("eth_getBlockByNumber", ["latest", false]), deadline = BigInt(Number(BigInt(head.timestamp)) + DAY);   // the chain's clock, not the browser's
    const ch = K.challenge({chainId: CFG.chainId, registry: V4().passkeys, consumer, accountId, nonce, deadline, payloadHash});
    const a = await navigator.credentials.get({publicKey: {challenge: ch, rpId: location.hostname, userVerification: "required", allowCredentials: credentialId ? [{type: "public-key", id: K.unb64u(credentialId)}] : []}});
    const assertion = K.assertionTuple(new Uint8Array(a.response.authenticatorData), new TextDecoder().decode(a.response.clientDataJSON), new Uint8Array(a.response.signature));
    const r = words(await call(V4().passkeys, enc("isControlledBy", ["uint256", "bytes32", K.ASSERTION], [accountId, K.hex(ch), assertion])));
    if (r[0] !== 1n) throw new Error("This passkey does not control that account, so nothing was signed for it.");
    saveNonce(accountId, nonce); lastSigned = {nonce: Number(nonce), acct: Number(accountId), queued: nonce > chainNonceSeen};
    return K.sigAuthTuple(nonce, deadline, Number(r[1]), assertion);
  }
  const packOf = (to, data, summary) => K.b64u(K.utf8(JSON.stringify({v: 1, to, data, summary, chainId: CFG.chainId, ...(lastSigned ? {n: lastSigned.nonce, a: lastSigned.acct} : {})})));
  const isRealAddr = a => isAddr(a) && !/^0x0+$/.test(a);
  // After signing, drop the signed action in the other side's inbox (public relays). The copy-link fallback stays, because relays can drop messages.
  function packBox(to, data, summary, target) {
    const pack = packOf(to, data, summary), link = location.href.split("#")[0] + "#relay/" + pack, canPost = isRealAddr(target) && window.TB_NOSTR;
    if (canPost) setTimeout(() => deliver(target, pack), 0);
    setTimeout(() => relayPost(actsTag(to), {pack}), 0);   // it also appears on the case page for anyone with a wallet (it can only do what was signed)
    const queued = lastSigned && lastSigned.queued;
    return `<div class="note ok-note" id="packbox"><b>Signed.</b> ${esc(summary)}<br>${queued ? `<span class="small">This is queued behind something you signed earlier that has not been submitted yet. They are submitted in order.</span><br>` : ""}
      ${canPost ? `<span class="small" id="inboxst">Sending it to the other side's inbox…</span><br><span class="small mute">They see it when they open their inbox and submit it for you. It only does what you just approved, and it expires in 24 hours.</span>` : `<span class="small">It now waits on the case page, where the business (or anyone with a wallet) submits it with one tap. You can also send them the link. It only does what you just approved, and it expires in 24 hours.</span>`}
      <div class="row"><button class="btn small ${canPost ? "ghost" : ""}" id="cplink" type="button" data-link="${esc(link)}">${canPost ? "Or copy the link and send it yourself" : "Copy the link"}</button></div><details><summary class="small">Show the signed action</summary><pre id="packtxt">${esc(link)}</pre></details></div>`;
  }
  const actsTag = to => "lgtie-acts-" + String(to).toLowerCase().slice(2, 12);
  /// Signed steps waiting to be submitted, for a page with a wallet: listens for packs sent to these contracts, keeps the ones `match` accepts and that would
  /// succeed now (simulated), and shows each with a Submit button. `after` runs once something was submitted.
  function pendingActs(el, contracts, match, after) {
    if (!el || !window.TB_NOSTR) return; const seen = new Set(), rows = [];
    const draw = () => { el.innerHTML = rows.length ? `<div class="card pend"><h3 style="margin-top:0">Signed steps waiting to be submitted (${rows.length})</h3><p class="small mute">Someone approved these with their passkey. Whoever has a wallet submits them and pays the tiny network fee; each one can only do what was signed.</p>${rows.map((r, i) => `<div class="row pendrow"><span class="small">${esc(String(r.o.summary || "A signed action").slice(0, 160))}</span><button class="btn small" type="button" data-pend="${i}">Submit with my wallet</button><span class="small pendm"></span></div>`).join("")}</div>` : "";
      el.querySelectorAll("[data-pend]").forEach(b => b.onclick = async () => { const r = rows[Number(b.dataset.pend)], m = b.parentNode.querySelector(".pendm"); b.disabled = true; m.className = "small pendm mute"; m.textContent = "Confirm in your wallet…";
        try { await W().connect(); if (window.TB_BILLING) await window.TB_BILLING.before(r.o, t => { m.textContent = t; }); await W().send(r.o.to, r.o.data); m.className = "small pendm ok"; m.textContent = "✓ Submitted"; if (after) setTimeout(after, 800); }
        catch (e) { b.disabled = false; m.className = "small pendm err"; m.textContent = (e && e.message) || String(e); } }); };
    contracts.filter(Boolean).forEach(to => relayWatch(actsTag(to), async o => {
      if (!o || typeof o.pack !== "string" || seen.has(o.pack)) return; seen.add(o.pack);
      const pp = parsePack(o.pack); if (!pp.o || !match(pp.o)) return;
      try { await W().rpc("eth_call", [{from: "0x000000000000000000000000000000000000dEaD", to: pp.o.to, data: pp.o.data}, "latest"]); }
      catch (e) { if (!/payment failed/.test((e && e.message) || "")) return; }   // only steps that would succeed now (a case fee is fine: it is paid on submit)
      if (rows.some(r => r.o.data === pp.o.data)) return; rows.push({o: pp.o}); draw();
    }));
  }
  const word0 = data => { try { return BigInt("0x" + String(data).slice(10, 74)); } catch (e) { return -1n; } };
  const selOf = (name, types) => K.hex(K.call(name, types, types.map(t => t === "bool" ? false : t === "bytes32" ? "0x" + "0".repeat(64) : t === K.SIGAUTH ? [0, 0, 0, ["0x", "", 0, 0, 0, 0]] : t === K.PARTY ? [ZERO, 0] : t === "address" ? ZERO : 0))).slice(0, 10);
  async function deliver(target, pack) {
    const st = () => document.querySelector("#inboxst"); let n = 0;
    try { const N = window.TB_NOSTR, rel = N.relaysConfigured(), ev = await N.makeEvent(target, {v: 1, pack}); n = await N.publish(rel, ev); } catch (e) { n = 0; }
    const el = st(); if (!el) return;
    if (n > 0) { el.className = "small ok"; el.textContent = `✓ Sent to the other side's inbox (${n} relay${n > 1 ? "s" : ""}).`; }
    else { el.className = "small err"; el.textContent = "Could not reach the inbox relays. Copy the link below and send it yourself."; }
  }

  // ---------- #join: create a passkey ----------
  function join() {
    if (!deployed()) { notDeployed("Get a passkey"); return; }
    const have = mine();
    main.innerHTML = `<h1>Use your fingerprint or face instead of a wallet</h1>
      <p class="lede">Create a passkey in a few seconds. You will not need a wallet, a seed phrase or any crypto. Then send the link you get to the person who registers you (the business, or anyone with a wallet). <b>Signing a deal link does all of this for you</b>, so you only need this page to become a reviewer.</p>
      <div class="card"><div class="row"><button class="btn" id="mk" type="button">Create my passkey</button><span id="jm" class="small"></span></div>
        <div id="out">${have ? claimView(have, true) : ""}</div></div>
      <div class="note">Your passkey stays on your device (and in your phone's or browser's password manager, if you use one). If you lose every device with it, you could lose access to your cases, so add a second device when you can. This page and its contracts are an unaudited prototype.</div>`;
    $("#mk").onclick = async () => {
      const m = $("#jm"); m.className = "small mute"; m.textContent = "Follow your device's prompt…";
      try { const info = await createPasskey("LGtie claimant"); $("#out").innerHTML = claimView(info, false); bindClaim(info); m.textContent = ""; if (window.parent !== window) window.parent.postMessage({lgtie: "passkey-claim", claim: info.claim}, "*"); }
      catch (e) { m.className = "small err"; m.textContent = (e && e.message) || String(e); }
    };
    if (have) bindClaim(have);
  }
  const regLink = c => location.href.split("#")[0] + "#pk/register/" + c.claim;
  const claimView = (c, existing) => `<p>${existing ? "A passkey already exists on this device." : "<b>Your passkey is ready.</b>"} Send this link to the person who registers you. They tap it and register you with one button and a tiny fee.</p>
    <textarea id="reglink" rows="3" readonly style="min-height:70px">${esc("Please register my LGtie passkey: " + regLink(c))}</textarea>${window.TB_DEAL ? window.TB_DEAL.shareHtml("rg-share", "Please register my LGtie passkey: " + regLink(c), regLink(c)) : ""}
    <p class="small mute">Read-back code, if they want to check it is you: <b>${esc(fingerprint({x: BigInt(c.x), y: BigInt(c.y)}))}</b>. Once you are registered, open <a href="#mine">My cases</a> or <a href="#reviewer/passkey">set up your reviewer profile</a>.</p>
    <textarea id="claim" hidden readonly>${esc(c.claim)}</textarea>`;
  const bindClaim = c => { if (window.TB_DEAL && $("#rg-share")) window.TB_DEAL.bindShare("rg-share", "Please register my LGtie passkey: " + regLink(c)); };
  /// #pk/register/<passkey code>: someone with a wallet registers another person's passkey as an account. One button; the link carries the public key only.
  async function pkRegister(code) {
    if (!deployed()) { notDeployed("Register a passkey"); return; }
    let c; try { c = parseClaim(code); } catch (e) { main.innerHTML = `<h1>Register a passkey</h1><p class="err">This link is damaged. Ask for a new one.</p>`; return; }
    if (c.rpId && c.rpId !== location.hostname) { main.innerHTML = `<h1>Register a passkey</h1><p class="err">This passkey was made on another website (${esc(c.rpId)}), so it cannot be used here.</p>`; return; }
    main.innerHTML = `<h1>Register a passkey</h1><p class="lede">Someone made a passkey and asked you to register it, so they can use LGtie without a wallet. You pay the tiny network fee; nothing else changes hands.</p>
      <div class="card"><p class="small">Read-back code: <b>${esc(fingerprint({x: BigInt(c.x), y: BigInt(c.y)}))}</b> (ask them to read theirs to you if you want to be sure it is theirs).</p><div class="row"><button class="btn" id="rg-go" type="button" disabled>Register it with my wallet</button><span id="rg-m" class="small mute">Checking whether it is already registered…</span></div></div>`;
    const known = Number(await readAccountByHandle(c.handleHash).catch(() => 0));
    if (known) { $("#rg-m").innerHTML = `<span class="ok">Already registered as account #${known}.</span>`; $("#rg-go").hidden = true; return; }
    $("#rg-m").textContent = ""; $("#rg-go").disabled = false;
    $("#rg-go").onclick = async () => {
      const m = $("#rg-m"); $("#rg-go").disabled = true; m.className = "small mute"; m.textContent = "Confirm in your wallet…";
      try { await needWallet(); const rc = await W().send(V4().passkeys, enc("create", ["bytes32", K.KEY], [c.handleHash, [c.x, c.y, c.rpIdHash]])); const id = logTopic(rc, V4().passkeys) || Number(await readAccountByHandle(c.handleHash));
        m.className = "small ok"; m.innerHTML = `✓ Registered as account #${id}. Tell them they can now open My cases or set up their reviewer profile.`; $("#rg-go").hidden = true; }
      catch (e) { m.className = "small err"; m.textContent = (e && e.message) || String(e); $("#rg-go").disabled = false; }
    };
  }

  // ---------- #mine: find my agreements and cases, and sign ----------
  /// The passkey account this phone's passkey controls: the device offers its passkeys, the account is found by the handle, and the chain confirms the passkey really
  /// controls it. {accountId: 0} if no account is registered for this passkey yet.
  async function findAccount() {
    const ch = rand(32), a = await navigator.credentials.get({publicKey: {challenge: ch, rpId: location.hostname, userVerification: "required", allowCredentials: []}});
    const handle = new Uint8Array(a.response.userHandle || []); if (!handle.length) throw new Error("This passkey carries no account handle.");
    const accountId = Number(await readAccountByHandle(K.keccak(handle))); if (!accountId) return {accountId: 0};
    const assertion = K.assertionTuple(new Uint8Array(a.response.authenticatorData), new TextDecoder().decode(a.response.clientDataJSON), new Uint8Array(a.response.signature));
    const r = words(await call(V4().passkeys, enc("isControlledBy", ["uint256", "bytes32", K.ASSERTION], [accountId, K.hex(ch), assertion])));
    if (r[0] !== 1n) throw new Error("Do not use this account: it was registered under your handle, but your passkey does not control it.");
    return {accountId, credentialId: K.b64u(new Uint8Array(a.rawId))};
  }
  /// Every key the account holds on-chain right now: [{x, y, rpIdHash}]. A passkey reviewer's profile is checked against these.
  async function accountKeys(id) { const n = await readKeyCount(id), out = []; for (let i = 0; i < n; i++) out.push(await readKey(id, i)); return out; }
  async function mineView() {
    if (!deployed()) { notDeployed("My cases"); return; }
    let saved0 = null; try { saved0 = JSON.parse(localStorage.getItem("lgtie.mine") || "null"); } catch (e) {}
    main.innerHTML = `<h1>My cases</h1><p class="lede">Your cases and agreements. You approve each step with your passkey; someone with a wallet submits it.</p><p class="small mute">Reviewing or running a business with a wallet? Open the case from its link and connect your wallet there.</p>
      ${saved0 && saved0.accountId ? `<p class="small mute" id="mine-who">Showing account #${Number(saved0.accountId)} on this phone · <a href="#" id="mine-other">use a different passkey</a> · <a href="#" id="mine-refresh">refresh</a></p>` : ""}
      <div class="card" id="findrow"${saved0 && saved0.accountId ? " hidden" : ""}><div class="row"><button class="btn" id="find" type="button">Find my cases with my passkey</button><a class="btn ghost" href="#join">I need a passkey first</a>${window.TB_CARDS && window.TB_CARDS.on() ? `<a class="btn ghost" href="#cards">My signed deals</a>` : ""}<span id="fm" class="small"></span></div></div><div id="list"></div>`;
    if ($("#mine-other")) $("#mine-other").onclick = e => { e.preventDefault(); try { localStorage.removeItem("lgtie.mine"); } catch (x) {} $("#mine-who").remove(); $("#findrow").hidden = false; $("#list").innerHTML = ""; };
    if ($("#mine-refresh")) $("#mine-refresh").onclick = e => { e.preventDefault(); renderMine(Number(saved0.accountId), saved0.credentialId); };
    if (saved0 && saved0.accountId) renderMine(Number(saved0.accountId), saved0.credentialId);   // reading is public; every action still asks for the passkey
    $("#find").onclick = async () => {
      const m = $("#fm"); m.className = "small mute"; m.textContent = "Follow your device's prompt…";
      try {
        const ch = rand(32), a = await navigator.credentials.get({publicKey: {challenge: ch, rpId: location.hostname, userVerification: "required", allowCredentials: []}});   // discoverable: the device offers its passkeys
        const handle = new Uint8Array(a.response.userHandle || []); if (!handle.length) throw new Error("This passkey carries no account handle.");
        const accountId = Number(await readAccountByHandle(K.keccak(handle)));
        if (!accountId) { m.textContent = ""; $("#list").innerHTML = `<div class="note">No account is registered for this passkey yet. Give the business your sign-up code from <a href="#join">Get a passkey</a>.</div>`; return; }
        const assertion = K.assertionTuple(new Uint8Array(a.response.authenticatorData), new TextDecoder().decode(a.response.clientDataJSON), new Uint8Array(a.response.signature));
        const r = words(await call(V4().passkeys, enc("isControlledBy", ["uint256", "bytes32", K.ASSERTION], [accountId, K.hex(ch), assertion])));
        if (r[0] !== 1n) { m.textContent = ""; $("#list").innerHTML = `<div class="note"><b>Do not use this account.</b> An account was registered under your handle, but your passkey does not control it. Contact the business and ask them to add your sign-up code again.</div>`; return; }
        m.className = "small ok"; m.textContent = `✓ Account #${accountId} is controlled by your passkey.`;
        const credentialId = K.b64u(new Uint8Array(a.rawId)); try { localStorage.setItem("lgtie.mine", JSON.stringify({accountId, credentialId})); } catch (e) {}
        $("#findrow").hidden = true; if (mineShown === accountId && $("#list").children.length) return;   // already showing this account: do not reload it
        await renderMine(accountId, credentialId);
      } catch (e) { m.className = "small err"; m.textContent = (e && e.message) || String(e); }
    };
  }
  /// What needs this account now (and what is only waiting on others), shared by My cases and the badge on its menu link.
  function todoFor(me, mineAg, open) {
    const todo = [];
    mineAg.forEach(a => { if (!a.cancelled && a.acceptedAt === 0 && a.counterparty.passkey === me) todo.push({to: "ag-" + a.id, t: `Accept or decline agreement #${a.id}`}); });
    open.forEach(c => { const isRv = c.v8 && c.reviewerPasskey === me && c.filer.passkey !== me && c.decider.passkey !== me, mine = c.filer.passkey === me ? c.filerIn : c.deciderIn;
      if (isRv && c.status === 1) todo.push({to: "mc-" + c.id, t: `Decide case #${c.id}: you are the reviewer`});
      else if (!isRv && c.status === 0 && !mine) todo.push({to: "mc-" + c.id, t: `Answer the questions in case #${c.id}`});
      else if (!isRv && c.status === 1) todo.push({to: "mc-" + c.id, t: `Case #${c.id} is waiting for the reviewer${hasReviewer(c) ? "" : ": choose one with the other side"}`, wait: true}); });
    return todo;
  }
  /// A small count on the My cases menu link, from what this phone's account has waiting. No server: worked out from the chain when the site opens.
  function setMineBadge(n) { document.querySelectorAll('#nav a[href="#mine"]').forEach(a => { let b = a.querySelector(".navcount"); if (!n) { if (b) b.remove(); return; } if (!b) { b = document.createElement("span"); b.className = "navcount"; b.dataset.notr = "1"; a.appendChild(b); } b.textContent = String(n); b.title = n + " thing" + (n === 1 ? "" : "s") + " need you"; }); }
  async function mineBadge() {
    let sv = null; try { sv = JSON.parse(localStorage.getItem("lgtie.mine") || "null"); } catch (e) {} if (!sv || !sv.accountId || !deployed()) return;
    try { const me = BigInt(sv.accountId), [ags, cases] = await Promise.all([scan(V4().agreements, readAgreement), scan(V4().cases, readCase)]);
      const mineAg = ags.filter(a => a.counterparty.passkey === me || a.proposer.passkey === me), open = cases.filter(c => c.status < 2 && (c.filer.passkey === me || c.decider.passkey === me || (c.v8 && c.reviewerPasskey === me)));
      setMineBadge(todoFor(me, mineAg, open).filter(x => !x.wait).length); } catch (e) {}
  }
  if (typeof document !== "undefined") setTimeout(mineBadge, 2500);
  let mineGen = 0, mineShown = 0;
  async function renderMine(accountId, credentialId) {
    const list = $("#list"), my = ++mineGen; mineShown = Number(accountId); list.innerHTML = `<p class="mute">Reading from X Layer…</p>`;
    const [ags, cases] = await Promise.all([scan(V4().agreements, readAgreement), scan(V4().cases, readCase)]);
    if (my !== mineGen || !list.isConnected) return;   // a newer load replaced this one
    const mineAg = ags.filter(a => a.counterparty.passkey === BigInt(accountId) || a.proposer.passkey === BigInt(accountId));
    const mineCases = cases.filter(c => c.filer.passkey === BigInt(accountId) || c.decider.passkey === BigInt(accountId) || (c.v8 && c.reviewerPasskey === BigInt(accountId)));
    const me = BigInt(accountId), open = mineCases.filter(c => c.status < 2), closed = mineCases.filter(c => c.status >= 2);
    mineAg.forEach(a => { a.openCases = cases.filter(c => c.agreementId === a.id && c.status < 2 && (c.filer.passkey === me || c.decider.passkey === me)).map(c => c.id); });
    const todo = todoFor(me, mineAg, open);
    const act = todo.filter(x => !x.wait); setMineBadge(act.length);
    list.innerHTML = `<div class="card mine-sum">${act.length ? `<h3 style="margin-top:0">Needs you now (${act.length})</h3>` : `<h3 style="margin-top:0">Nothing needs you right now</h3>`}
        ${todo.length ? `<ul class="mine-todo">${todo.map(x => `<li${x.wait ? ' class="mute"' : ""}><a href="#" data-goto="${x.to}">${esc(x.t)}</a></li>`).join("")}</ul>` : `<p class="small mute">${open.length ? "Your open cases are waiting on the other side." : "You have no open cases."}</p>`}
        <p class="small mute">${open.length} open case${open.length === 1 ? "" : "s"} · ${closed.length} closed · ${mineAg.length} agreement${mineAg.length === 1 ? "" : "s"}</p></div>
      <h2>Open cases</h2><div id="cs">${open.length ? "" : `<p class="mute">No open cases. To start one, use <i>Start a dispute</i> on an agreement below.</p>`}</div>
      ${closed.length ? `<details class="mine-closed"><summary><b>Closed cases (${closed.length})</b></summary><div id="cs-closed"></div></details>` : ""}
      <h2>Agreements</h2><div id="ags">${mineAg.length ? "" : `<p class="mute">None yet. The easiest way to make one is a <a href="#deal/warranty">deal link</a>.</p>`}</div>`;
    list.querySelectorAll(".mine-sum [data-goto]").forEach(l => l.onclick = e => { e.preventDefault(); const t = document.getElementById(l.dataset.goto); if (t) { if (t.closest("details")) t.closest("details").open = true; t.scrollIntoView({behavior: "smooth", block: "start"}); } });
    mineAg.forEach(a => { agreementCard(a, accountId, credentialId); const el = $("#ags").lastElementChild; if (el) el.id = "ag-" + a.id; }); mineCases.forEach(c => (c.v8 && c.reviewerPasskey === BigInt(accountId) && c.filer.passkey !== BigInt(accountId) && c.decider.passkey !== BigInt(accountId)) ? reviewerCaseCard(c, accountId, credentialId) : caseCard(c, accountId, credentialId));
    if (canProposeSigned()) { const w = document.createElement("details"); w.className = "mine-new"; w.innerHTML = `<summary><b>Make a new agreement here</b> <span class="small mute">(a <a href="#deal/warranty">deal link</a> is usually easier)</span></summary>`; w.appendChild(proposeCard(accountId, credentialId)); list.appendChild(w); }
  }
  /// AgreementRegistryV3: a passkey account proposes an agreement. The person signs every term here; whoever submits the signed link pays the network fee.
  function proposeCard(accountId, credentialId) {
    const card = document.createElement("div"); card.className = "card formcard"; card.id = "propcard";
    let dealTerms = "", dealRule = 0; try { dealTerms = sessionStorage.getItem("lgtie.dealTerms") || ""; dealRule = Number(sessionStorage.getItem("lgtie.dealRule")) || 0; } catch (e) {}
    const rules = Object.values(CFG.published || {}).map(v => v.ruleSetId); if (dealRule > 0 && !rules.includes(dealRule)) rules.push(dealRule);
    card.innerHTML = `<h3>Propose an agreement with my passkey</h3><p class="small mute">You sign every term with your passkey. Then someone with a wallet submits it and pays the small network fee: the other side, a friend, or a business. Nothing is sent from here.</p>
      <label class="field"><span>The other side: a wallet address, or a passkey account number</span><input id="pp-cp" type="text" autocomplete="off" placeholder="0x… or 12"></label>
      ${window.TB_DIRECTORY ? window.TB_DIRECTORY.reviewerField("pp-rv", {walletOnly: true}) : `<label class="field"><span>Neutral reviewer's address</span><input id="pp-rv" type="text" autocomplete="off" placeholder="0x…"></label>`}
      <div class="fgrid"><label class="field"><span>Rules</span><select id="pp-rs">${rules.map(r => `<option value="${r}"${r === (dealRule || rules[0]) ? " selected" : ""}>${esc((policyOf(r) || {}).name || "Rules #" + r)}</option>`).join("")}</select></label>
        <label class="field"><span>Time to answer</span><select id="pp-aw"><option value="1">1 day</option><option value="3">3 days</option><option value="7" selected>7 days</option></select></label>
        <label class="field"><span>Time for the reviewer</span><select id="pp-rw"><option value="1">1 day</option><option value="3">3 days</option><option value="7" selected>7 days</option></select></label></div>
      <label class="field"><span>Written terms (optional)</span><textarea id="pp-terms" rows="3" placeholder="Only a fingerprint of this text goes on-chain"></textarea></label>
      <div class="row"><button class="btn" id="pp-go" type="button">Sign the proposal with my passkey</button></div><p id="pp-msg" class="small"></p><div id="pp-out"></div>`;
    card.querySelector("#pp-terms").value = dealTerms; if (window.TB_DIRECTORY) window.TB_DIRECTORY.mountReviewerField("pp-rv", null, card);
    card.querySelector("#pp-go").onclick = async () => {
      const msg = card.querySelector("#pp-msg"), say = (t, c) => { msg.className = "small " + (c || "mute"); msg.textContent = t; };
      try {
        const v = card.querySelector("#pp-cp").value.trim(), rv = card.querySelector("#pp-rv").value.trim();
        const cp = isAddr(v) ? {w: v, p: 0} : /^[0-9]+$/.test(v) && Number(v) > 0 ? {w: ZERO, p: Number(v)} : null;
        if (!cp) throw new Error("Enter the other side's wallet address (0x…) or their passkey account number.");
        if (cp.p === Number(accountId)) throw new Error("The other side has to be someone else.");
        if (!isAddr(rv) || isRealAddr(rv) === false) throw new Error("Choose a reviewer first (the people both sides accept to decide what you disagree on)."); if (cp.w.toLowerCase() === rv.toLowerCase()) throw new Error("The reviewer cannot be one of the two sides.");
        const terms = card.querySelector("#pp-terms").value.trim(), th = terms ? await hashText(terms) : "0x" + "0".repeat(64), rs = Number(card.querySelector("#pp-rs").value), aw = Number(card.querySelector("#pp-aw").value) * DAY, rw = Number(card.querySelector("#pp-rw").value) * DAY;
        say("Follow your device's prompt…");
        const payloadHash = K.payload.propose({proposerPasskey: accountId, counterpartyWallet: cp.w, counterpartyPasskey: cp.p, ruleSetId: rs, termsHash: th, reviewer: rv, answerWindow: aw, reviewWindow: rw});
        const sig = await signAction({accountId, consumer: V4().agreements, payloadHash, credentialId});
        card.querySelector("#pp-out").innerHTML = packBox(V4().agreements, enc("proposeSigned", ["uint256", K.PARTY, "uint256", "bytes32", "address", "uint32", "uint32", K.SIGAUTH], [accountId, [cp.w, cp.p], rs, th, rv, aw, rw, sig]), "Propose an agreement (rule set #" + rs + ") to " + (cp.p ? "passkey account #" + cp.p : short(cp.w)), cp.w);
        const cpl = card.querySelector("#cplink"); if (cpl) cpl.onclick = e => copy(cpl.dataset.link, e.target); say("");
        try { sessionStorage.removeItem("lgtie.dealTerms"); sessionStorage.removeItem("lgtie.dealRule"); } catch (e) {}
      } catch (e) { say((e && e.message) || String(e), "err"); }
    };
    return card;
  }
  const ctx = {};   // the account and credential in use, for the buttons below
  function agreementCard(a, accountId, credentialId) {
    const P = policyOf(a.ruleSetId), inForce = a.acceptedAt !== 0 && !a.cancelled, state = a.cancelled ? "Withdrawn" : inForce ? "In force since " + when(a.acceptedAt) : a.proposer.passkey === BigInt(accountId) ? "Waiting for the other side to accept" : "Waiting for you to accept", div = document.createElement("div"); div.className = "card";
    const me = BigInt(accountId), byMe = a.proposer.passkey === me, days = n => n + " day" + (n === 1 ? "" : "s");
    const proposer = a.proposer.passkey ? (byMe ? "You" : "Passkey account #" + a.proposer.passkey) : `<code>${short(a.proposer.wallet)}</code>`;
    div.innerHTML = `<div class="aghead"><h3>${esc(P ? P.name : "Rules #" + a.ruleSetId)}</h3><span class="small mute">Agreement #${a.id}</span></div><p><span class="badge${inForce ? " ok" : ""}">${esc(state)}</span></p>
      <div class="agsum">
        <span>Proposed by</span><span>${proposer}</span>
        <span>Reviewer</span><span>${isZero(a.reviewer) ? "Not named yet: you choose one together if you disagree" : `<span data-rid="${a.reviewer}" data-rid-short></span>`}</span>
        <span>Deadlines</span><span>${days(a.answerWindow / DAY)} to answer, then ${days(a.reviewWindow / DAY)} to decide</span>
      </div>
      ${isZero(a.reviewer) ? "" : `<details class="agmore"><summary class="small">About the reviewer</summary><p class="small" style="margin:6px 0 0"><code>${short(a.reviewer)}</code> · <a href="#reviewer/${a.reviewer}">their record</a></p><p class="small" style="margin:4px 0 0"><span data-rid="${a.reviewer}"></span></p></details>`}
      ${inForce || a.cancelled ? "" : `<p class="small mute">Once you accept, nothing in it can change.</p>`}
      ${!inForce && !a.cancelled && a.counterparty.passkey === BigInt(accountId) ? `<div class="note consent" data-consent="${a.reviewer}"></div>` : ""}
      ${!inForce && !a.cancelled && a.counterparty.passkey === BigInt(accountId) ? `<div class="row"><button class="btn" data-act="accept" type="button">Accept with my passkey</button></div>` : ""}
      ${!inForce && !a.cancelled && a.proposer.passkey === BigInt(accountId) ? `<div class="row"><button class="btn ghost" data-act="withdraw" type="button">Withdraw this proposal</button></div>` : ""}
      ${inForce ? ((a.openCases || []).length ? `<p class="agopen small"><b>Open case${a.openCases.length === 1 ? "" : "s"}:</b> ${a.openCases.map(id => `<a href="#" data-goto="mc-${id}">#${id}</a>`).join(" ")} <span class="mute">· continue there</span></p><details><summary class="small mute">Open another case under this agreement</summary><div class="row"><button class="btn small ghost" data-act="open" type="button">Yes, open a separate new case</button></div></details>`
        : `<div class="row"><button class="btn ghost" data-act="open" type="button">Start a dispute under this agreement</button></div>`) : ""}<div class="act"></div>`;
    div.querySelectorAll("[data-goto]").forEach(l => l.onclick = e => { e.preventDefault(); const t = document.getElementById(l.dataset.goto); if (t) { if (t.closest("details")) t.closest("details").open = true; t.scrollIntoView({behavior: "smooth", block: "start"}); } });
    $("#ags").appendChild(div);
    const box = div.querySelector(".act"), run = async (fn, signedNote, btnEl) => { try { box.innerHTML = `<p class="small mute">Follow your device's prompt…</p>`; box.innerHTML = await fn(); if (btnEl) { btnEl.hidden = true; const bd = div.querySelector(".badge"); if (bd && signedNote) { bd.className = "badge warn"; bd.textContent = signedNote; } } const cp = box.querySelector("#cplink"); if (cp) cp.onclick = e => copy(cp.dataset.link, e.target); } catch (e) { box.innerHTML = `<p class="small err">${esc((e && e.message) || String(e))}</p>`; } };
    const accept = div.querySelector('[data-act="accept"]'), open = div.querySelector('[data-act="open"]'), withdraw = div.querySelector('[data-act="withdraw"]');
    if (withdraw) withdraw.onclick = () => run(async () => {
      const s = await signAction({accountId, consumer: V4().agreements, payloadHash: K.payload.cancelAgreement(a.id), credentialId});
      return packBox(V4().agreements, enc("cancelSigned", ["uint256", K.SIGAUTH], [a.id, s]), "Withdraw agreement #" + a.id, a.counterparty.wallet);
    }, "Signed. Not withdrawn until someone submits the link", withdraw);
    if (accept) accept.onclick = () => run(async () => {
      const digest = K.payload.termsDigest({proposerWallet: a.proposer.wallet, proposerPasskey: a.proposer.passkey, counterpartyWallet: a.counterparty.wallet, counterpartyPasskey: a.counterparty.passkey, ruleSetId: a.ruleSetId, termsHash: a.termsHash, reviewer: a.reviewer, answerWindow: a.answerWindow, reviewWindow: a.reviewWindow});
      const s = await signAction({accountId, consumer: V4().agreements, payloadHash: K.payload.accept(a.id, digest), credentialId});
      return packBox(V4().agreements, enc("acceptSigned", ["uint256", K.SIGAUTH], [a.id, s]), "Accept agreement #" + a.id, a.proposer.wallet);
    }, "Signed. Not final until someone submits the link", accept);
    if (open) open.onclick = () => run(async () => {
      const asProposer = a.proposer.passkey === BigInt(accountId), eh = "0x" + "0".repeat(64);
      const s = await signAction({accountId, consumer: V4().cases, payloadHash: K.payload.open(a.id, eh, asProposer), credentialId});
      return packBox(V4().cases, enc("openFromAgreementSigned", ["uint256", "bytes32", "bool", K.SIGAUTH], [a.id, eh, asProposer, s]), "Start a dispute under agreement #" + a.id, asProposer ? a.counterparty.wallet : a.proposer.wallet);
    }, "Signed. Not started until someone submits the link", open);
  }
  /// A case whose agreement left the reviewer open: each side proposes or approves one, by passkey signature. The reviewer needs a wallet to decide.
  function reviewerBox(div, c, accountId, credentialId, asFiler) {
    const box = div.querySelector(".rvbox"); if (!box) return;
    const myOk = asFiler ? c.filerOk : c.deciderOk, otherOk = asFiler ? c.deciderOk : c.filerOk, has = !isZero(c.reviewer), both = has && myOk && otherOk;
    const inId = "rv-in-" + c.id, form = (label) => `<div class="row"><input type="text" id="${inId}" class="rv-in" placeholder="0x… the reviewer's wallet address" autocomplete="off" style="min-width:240px"><button class="btn small ghost" data-rv="propose" type="button">${label}</button>${window.TB_DIRECTORY ? window.TB_DIRECTORY.pickButton("#" + inId) : ""}</div>`;
    box.innerHTML = `<div class="note"><b>Reviewer.</b> ` + (both ? `Agreed: <code>${short(c.reviewer)}</code>. They decide only the questions you answered differently.</div>`
      : !has ? `None yet. If you and the other side answer any question differently, you must agree on a neutral person with a wallet to decide it. Propose one now (it can be a friend or someone you both trust); the other side approves.</div>${form("Propose this reviewer")}`
      : !myOk ? `The other side proposed <code>${short(c.reviewer)}</code>. Approve them, or propose someone else.</div><div class="row"><button class="btn small" data-rv="approve" type="button">Approve ${short(c.reviewer)}</button></div>${form("Propose someone else")}`
      : `You proposed <code>${short(c.reviewer)}</code>. Waiting for the other side to approve.</div>${form("Propose someone else")}`) + `<div class="rv-out"></div>`;
    const out = box.querySelector(".rv-out"), run = async fn => { try { out.innerHTML = `<p class="small mute">Follow your device's prompt…</p>`; out.innerHTML = await fn(); const cp = out.querySelector("#cplink"); if (cp) cp.onclick = e => copy(cp.dataset.link, e.target); } catch (e) { out.innerHTML = `<p class="small err">${esc((e && e.message) || String(e))}</p>`; } };
    box.querySelectorAll("[data-rv]").forEach(b => b.onclick = () => run(async () => {
      if (b.dataset.rv === "approve") { const s = await signAction({accountId, consumer: V4().cases, payloadHash: K.payload.approveReviewer(c.id, asFiler, c.reviewer), credentialId}); return packBox(V4().cases, enc("approveReviewerSigned", ["uint256", "bool", K.SIGAUTH], [c.id, asFiler, s]), "Approve the reviewer " + short(c.reviewer) + " for case #" + c.id, ZERO); }
      const r = box.querySelector(".rv-in").value.trim(); if (!isAddr(r) || isZero(r)) throw new Error("Enter the reviewer's wallet address (0x…).");
      const s = await signAction({accountId, consumer: V4().cases, payloadHash: K.payload.proposeReviewer(c.id, asFiler, r), credentialId});
      return packBox(V4().cases, enc("proposeReviewerSigned", ["uint256", "bool", "address", K.SIGAUTH], [c.id, asFiler, r, s]), "Propose " + short(r) + " as the reviewer for case #" + c.id, ZERO);
    }));
    // what they said, what the chain shows, and how the fee works, for the reviewer now proposed
    if (has && window.TB_DIRECTORY) { const info = document.createElement("div"); info.className = "rv-info"; box.appendChild(info); window.TB_DIRECTORY.appointmentInfo(c.reviewer, [window.TB_DIRECTORY.partyKey(c.filer), window.TB_DIRECTORY.partyKey(c.decider)].filter(Boolean)).then(h => { if (info.isConnected) info.innerHTML = h; }).catch(() => {}); }
  }
  // ---------- TiebreakCaseV8: appointments with fee terms, and reviewers who use a passkey (docs/WAVE2-DESIGN.md) ----------
  const ARRANGE = {sponsored: "paid by the business through the reviewer fee escrow", volunteer: "none (the reviewer volunteers)"};
  const hasReviewer = c => !isZero(c.reviewer) || (c.reviewerPasskey || 0n) > 0n;
  const partyOf = c => ({wallet: isZero(c.reviewer) ? ZERO : c.reviewer, passkey: c.reviewerPasskey || 0n});
  const whoIs = r => r.passkey > 0n ? "passkey account #" + r.passkey : short(r.wallet);
  /// The same, as HTML that turns into the reviewer's signed name once it is found (the account number or address stays as small print until then).
  const whoHtml = r => r.passkey > 0n ? `<span data-ridpk="${r.passkey}">passkey account #${r.passkey}</span>` : `<span data-rid="${r.wallet}" data-rid-short></span>`;
  /// The exact text of the fee terms. Its fingerprint is what both sides approve and the reviewer accepts; the text itself travels with the people, never the chain.
  const apptText = ({caseId, who, arrangement, amount}) => ["LGtie reviewer appointment", "Case: #" + caseId, "Reviewer: " + who, arrangement === "volunteer" ? "Fee: " + ARRANGE.volunteer : "Fee: " + amount + " USDT, " + ARRANGE.sponsored + (CFG.escrow && CFG.escrow.address ? " " + CFG.escrow.address : "") + ". It is paid to the reviewer only if they decide this case, and returned to the business otherwise.", "The customer does not pay the reviewer. LGtie holds nothing and takes nothing."].join("\n");
  const ZERO32 = "0x" + "0".repeat(64);
  const rememberTerms = async t => { const h = await hashText(t); try { localStorage.setItem("lgtie.terms." + h, t); } catch (e) {} return h; };
  const recallTerms = h => { try { return localStorage.getItem("lgtie.terms." + h) || ""; } catch (e) { return ""; } };
  // ---------- small relay helpers: anything published here is either public by nature or checked against the chain before it is used ----------
  async function relayPost(tag, obj) {
    try { const N = window.TB_NOSTR; if (!N) return 0; const sk = crypto.getRandomValues(new Uint8Array(32)), ev = {pubkey: N.pubkeyOf(sk), created_at: Math.floor(Date.now() / 1000), kind: N.KIND, tags: [["t", tag]], content: JSON.stringify(obj)};
      ev.id = await N.idOf(ev); ev.sig = await N.sign(N.unhex(ev.id), sk); return await N.publish(N.relaysConfigured(), ev); } catch (e) { return 0; }
  }
  /// Calls onItem(obj) for every message under this tag; returns a function that stops listening.
  function relayWatch(tag, onItem) { try { const N = window.TB_NOSTR; return N.listen(N.relaysConfigured(), {kinds: [N.KIND], "#t": [tag], limit: 50}, ev => { try { onItem(JSON.parse(ev.content)); } catch (e) {} }); } catch (e) { return () => {}; } }
  // The fee terms travel by themselves: the text is published under its own fingerprint, and a phone only uses a text whose fingerprint matches the chain.
  const termsTag = h => "lgtie-terms-" + String(h).slice(2, 34);
  const publishTerms = async t => relayPost(termsTag(await hashText(t)), {t});
  function fetchTerms(h, ms = 6000) {
    return new Promise(resolve => { let done = false, stop = null; const fin = v => { if (done) return; done = true; try { stop && stop(); } catch (e) {} resolve(v); };
      stop = relayWatch(termsTag(h), async o => { if (o && typeof o.t === "string" && (await hashText(o.t)) === h) { await rememberTerms(o.t); fin(o.t); } }); setTimeout(() => fin(""), ms); });
  }
  /// Fills a terms box with the text fetched for this fingerprint, so nobody has to paste it.
  const autoTerms = (h, paste, preEl) => { if (!paste || paste.value.trim()) return; fetchTerms(h).then(t => { if (!t || !paste.isConnected || paste.value.trim()) return; paste.value = t; paste.dispatchEvent(new Event("input", {bubbles: true})); if (preEl) preEl.innerHTML = termsCard(h, t); }); };
  /// A reviewer typed as a wallet address (0x…) or a passkey account number (12, or #12).
  function parseReviewer(v) { v = String(v || "").trim(); if (isAddr(v) && !isZero(v)) return {wallet: v, passkey: 0n}; const m = /^#?\s*(\d{1,12})$/.exec(v); if (m && BigInt(m[1]) > 0n) return {wallet: ZERO, passkey: BigInt(m[1])}; throw new Error("Enter the reviewer's wallet address (0x…) or their passkey account number."); }
  const partyTuple = r => [r.wallet, r.passkey];
  const termsCard = (h, text) => text ? `<p class="small" style="margin:8px 0 2px"><b>Fee terms</b> <span class="badge ok">matches what is recorded</span></p><pre class="small" style="white-space:pre-wrap;margin:4px 0">${esc(text)}</pre>` : `<p class="small mute">Fee terms: on their way to this phone…</p>`;

  /// A case whose agreement named the reviewer: the reviewer cannot change, so there is nothing to appoint, but the fee still has to be paid somehow.
  /// `isBusiness`: this account proposed the agreement (the business, or whoever sent the deal link). Only they see the escrow: the customer never pays the reviewer.
  function feeBox(div, c, isBusiness) {
    const box = div.querySelector(".rvbox"), link = isBusiness && window.TB_ESCROW && window.TB_ESCROW.namedOk() ? window.TB_ESCROW.linkFor(c.id, V4().cases) : ""; if (!box) return;
    if (!isBusiness) { box.innerHTML = `<div class="note"><b>Reviewer:</b> ${whoHtml(partyOf(c))}, named in your agreement. The business pays the reviewer's fee through escrow; you pay nothing.</div>`; return; }
    box.innerHTML = `<div class="note"><b>Reviewer:</b> ${whoHtml(partyOf(c))}, named in your agreement. You pay their fee through escrow: it goes to them only if they decide, and comes back to you otherwise. Agree the amount with them, then put it in.</div>${link ? `<div class="row"><a class="btn small" href="#escrow/${c.id}">Put the reviewer's fee in escrow</a></div>` : ""}`;
  }
  /// The sides' view of the appointment: propose a reviewer with fee terms, approve exactly the reviewer and terms proposed, see where it stands.
  function appointmentBox(div, c, accountId, credentialId, asFiler, isBusiness) {
    const box = div.querySelector(".rvbox"); if (!box) return;
    const has = hasReviewer(c), r = partyOf(c), myOk = asFiler ? c.filerOk : c.deciderOk, otherOk = asFiler ? c.deciderOk : c.filerOk, both = has && myOk && otherOk, locked = c.accepted && c.acceptRequired, termsKnown = c.termsHash !== ZERO32;
    const inId = "ap-rv-" + c.id, form = () => `<details${has ? "" : " open"}><summary class="small"><b>${has ? "Propose someone else or different terms" : "Propose a reviewer"}</b></summary>
      ${window.TB_DIRECTORY ? window.TB_DIRECTORY.reviewerField(inId, {label: "The reviewer"}) : `<label class="field"><span>The reviewer: an address (0x…) or an account number</span><input id="${inId}" type="text" autocomplete="off" placeholder="0x… or 12"></label>`}
      <div class="fgrid2"><label class="field"><span>The reviewer's fee</span><select class="ap-arr"><option value="sponsored">Paid by the business through escrow</option><option value="volunteer">None: the reviewer volunteers</option></select></label><label class="field"><span>Amount in USDT</span><input class="ap-amt" type="text" inputmode="decimal" maxlength="8" placeholder="For example: 20"></label></div>
      <p class="small mute">The business puts the fee in escrow once the reviewer is approved; the reviewer is paid only if they decide. The customer never pays the reviewer.</p>

      <div class="row"><button class="btn small ghost" data-ap="propose" type="button">Propose and sign</button></div></details>`;
    const status = both ? (c.accepted ? `<b>Agreed:</b> ${whoHtml(r)} accepted the appointment and can decide.` : `<b>Both sides approved ${whoHtml(r)}.</b> Waiting for them to accept (they confirm payment, or that they volunteer).`)
      : !has ? "No reviewer yet. If you and the other side answer any question differently, you must agree on a neutral person to decide it. The reviewer can use a passkey and does not need a wallet."
      : !myOk ? `The other side proposed <b>${whoHtml(r)}</b>. Check the terms below, then approve exactly that.` : `You proposed <b>${whoHtml(r)}</b>. Waiting for the other side to approve.`;
    const text = has && termsKnown ? recallTerms(c.termsHash) : "";
    box.innerHTML = `<div class="note"><b>Reviewer.</b> ${status}</div><div class="ap-tc">${has ? termsCard(c.termsHash, text) : ""}</div>
      ${has && !myOk && !locked ? `<div class="card"><p class="small">${termsKnown ? "These are the fee terms that were proposed. They arrive by themselves and are checked against what is recorded; if they do not appear, paste the text you were sent." : "No fee terms were recorded for this appointment."}</p>${termsKnown ? `<textarea class="ap-paste" rows="5" style="width:100%" placeholder="LGtie reviewer appointment…">${esc(text)}</textarea><p class="small ap-check"></p>` : ""}<div class="row"><button class="btn small" data-ap="approve" type="button">Approve ${esc(whoIs(r))} and these terms</button></div></div>` : ""}
      ${locked ? `<p class="small mute">The reviewer has accepted, so this appointment is locked. Only they can step down.</p>` : form()}<div class="rv-out"></div><div class="rv-info"></div>${has && window.TB_ESCROW ? `<p>${window.TB_ESCROW.linkFor(c.id, V4().cases)}</p>` : ""}`;
    const out = box.querySelector(".rv-out"), run = async fn => { try { out.innerHTML = `<p class="small mute">Follow your device's prompt…</p>`; out.innerHTML = await fn(); const cp = out.querySelector("#cplink"); if (cp) cp.onclick = e => copy(cp.dataset.link, e.target); const ct = out.querySelector("#apcopy"); if (ct) ct.onclick = e => copy(ct.dataset.text, e.target); const rm = out.querySelector(".rv-msg"); if (rm && window.TB_DEAL && out.querySelector("#rvm-share")) window.TB_DEAL.bindShare("rvm-share", rm.value); } catch (e) { out.innerHTML = `<p class="small err">${esc((e && e.message) || String(e))}</p>`; } };
    if (window.TB_DIRECTORY && box.querySelector("#" + inId)) window.TB_DIRECTORY.mountReviewerField(inId, null, box);

    const paste = box.querySelector(".ap-paste"), check = box.querySelector(".ap-check");
    const verifyPaste = async () => { if (!paste) return true; const t = paste.value.trim(), ok = !!t && (await hashText(t)) === c.termsHash; if (check) { check.className = "ap-check small " + (t ? (ok ? "ok" : "err") : ""); check.textContent = t ? (ok ? "✓ These are the terms recorded on-chain." : "This text does not match the terms recorded on-chain.") : ""; } if (ok) await rememberTerms(t); return ok; };
    if (paste) { paste.oninput = verifyPaste; verifyPaste(); autoTerms(c.termsHash, paste, box.querySelector(".ap-tc")); }
    box.querySelectorAll("[data-ap]").forEach(b => b.onclick = () => run(async () => {
      if (b.dataset.ap === "approve") {
        if (termsKnown && !(await verifyPaste())) throw new Error("Paste the exact terms text first: it has to match what is recorded on-chain.");
        const sg = await signAction({accountId, consumer: V4().cases, payloadHash: K.payload.appt.approve(c.id, asFiler, r, c.termsHash), credentialId});
        return packBox(V4().cases, enc("approveReviewerSigned", ["uint256", "bool", K.PARTY, "bytes32", K.SIGAUTH], [c.id, asFiler, partyTuple(r), c.termsHash, sg]), "Approve " + whoIs(r) + " and the fee terms for case #" + c.id, ZERO);
      }
      const rv = parseReviewer(box.querySelector("#" + inId).value), arrangement = box.querySelector(".ap-arr").value;
      if (rv.passkey > 0n && (rv.passkey === c.filer.passkey || rv.passkey === c.decider.passkey)) throw new Error("The reviewer cannot be one of the two sides.");
      const amt = box.querySelector(".ap-amt").value.trim(); if (arrangement !== "volunteer" && !/^\d{1,6}(\.\d{1,6})?$/.test(amt)) throw new Error("Enter the reviewer's fee as a number of USDT, for example 20 (or choose volunteer)."); const t = apptText({caseId: c.id, who: whoIs(rv), arrangement, amount: amt}), th = await rememberTerms(t); publishTerms(t);
      const sg = await signAction({accountId, consumer: V4().cases, payloadHash: K.payload.appt.propose(c.id, asFiler, rv, th), credentialId});
      return packBox(V4().cases, enc("proposeReviewerSigned", ["uint256", "bool", K.PARTY, "bytes32", K.SIGAUTH], [c.id, asFiler, partyTuple(rv), th, sg]), "Propose " + whoIs(rv) + " as the reviewer for case #" + c.id, ZERO)
        + `<details><summary class="small">The fee terms (they reach the other side and the reviewer by themselves)</summary><textarea readonly rows="6" style="width:100%">${esc(t)}</textarea><div class="row"><button class="btn small ghost" id="apcopy" type="button" data-text="${esc(t)}">Copy the terms</button></div></details>`
        + (() => { const msg = `You have been chosen as the neutral reviewer for case #${c.id} on LGtie (${arrangement === "volunteer" ? "as a volunteer, no fee" : "fee: " + amt + " USDT, paid by the business through escrow"}). Open My cases with your passkey to accept, or to do it for free: ${location.href.split("#")[0]}#mine`;
            return `<div class="card"><h4 style="margin-top:0">Tell the reviewer</h4><p class="small">Send them this so they know to look. Nothing else is needed: the terms reach them by themselves.</p><textarea readonly rows="4" style="width:100%" class="rv-msg">${esc(msg)}</textarea>${window.TB_DEAL ? window.TB_DEAL.shareHtml("rvm-share", msg, location.href.split("#")[0] + "#mine") : ""}</div>`; })();
    }));
    if (has && window.TB_DIRECTORY) window.TB_DIRECTORY.appointmentInfo(!isZero(c.reviewer) ? c.reviewer : "pk:" + c.reviewerPasskey, [window.TB_DIRECTORY.partyKey(c.filer), window.TB_DIRECTORY.partyKey(c.decider)].filter(Boolean)).then(h => { const el = box.querySelector(".rv-info"); if (el && el.isConnected) el.innerHTML = h; }).catch(() => {});
  }

  /// A passkey reviewer's own card on My cases: see the appointment and its terms, accept or step down, and decide by signature.
  function reviewerCaseCard(c, accountId, credentialId) {
    const P = policyOf(c.ruleSetId); if (!P) return;
    const r = partyOf(c), div = document.createElement("div"); div.className = "card"; const nQ = P.questions.length, dis = bits(c.disputed, nQ), text = c.termsHash !== ZERO32 ? recallTerms(c.termsHash) : "";
    const ready = c.filerOk && c.deciderOk, canDecide = c.status === 1 && ready && (c.accepted || !c.acceptRequired);
    div.innerHTML = `<h3>Case #${c.id}: ${esc(P.name)} <span class="badge">you are the reviewer</span></h3><p><span class="badge${c.status === 2 ? " ok" : ""}">${esc(STATUS[c.status])}</span> <span class="small mute">${c.status === 1 ? "You have until " + when(c.reviewBy) + " to decide." : ""}</span></p>
      <p class="small">${!ready ? "The two sides have not both approved you yet." : c.accepted ? "You accepted this appointment." : "Both sides approved you. Check the terms, then accept."}</p>${window.TB_ESCROW && window.TB_ESCROW.linkFor(c.id, V4().cases) && !c.volunteer && c.status < 2 ? `<p class="small">Your fee is paid through escrow: the business puts it in, and you are paid when you decide. <a href="#escrow/${c.id}">Name where you want to be paid</a> (any address, even an exchange deposit address).</p>` : ""}
      ${c.termsHash !== ZERO32 && !c.accepted && c.status < 2 ? `<div class="card"><p class="small">The fee terms you are accepting. They arrive by themselves and are checked against what is recorded; if they do not appear, paste the text you were sent.</p><textarea class="ap-paste" rows="5" style="width:100%">${esc(text)}</textarea><p class="small ap-check"></p></div>` : ""}
      ${ready && !c.accepted && c.acceptRequired ? `<p class="small ap-feest"></p><div class="row"><button class="btn" data-rc="accept" type="button" disabled>Accept this appointment</button><button class="btn ghost" data-rc="accept-free" type="button" disabled>Do it for free</button><button class="btn ghost" data-rc="decline" type="button">Step down</button></div>` : ""}
      ${canDecide ? `<h4>Decide the questions they answered differently</h4><div class="qs">${P.questions.map((q, i) => dis[i] ? `<div class="q"><div class="t">${i + 1}. ${esc(q.text)}</div><div class="yn" data-i="${i}"><button type="button" data-v="1" aria-pressed="false">Yes</button><button type="button" data-v="0" aria-pressed="false">No</button></div></div>` : "").join("")}</div>
        <label class="field"><span>Your reasons, in plain words (at least 20 characters). Both sides can read them.</span><textarea class="rc-why" rows="4" maxlength="1000"></textarea></label>
        <label class="check"><input type="checkbox" class="rc-coi"> <span>I have no relationship with either side that I have not declared.</span></label><div class="row"><button class="btn" data-rc="decide" type="button">Sign my decision</button></div>` : ""}
      <div class="rc-fee"></div><div class="rc-out"></div>`;
    ((c.status >= 2 && $("#cs-closed")) || $("#cs")).appendChild(div); div.id = "mc-" + c.id;
    // after the decision: where the reviewer's fee stands, and what to do about it
    if (c.status === 2 && !c.volunteer && window.TB_ESCROW && window.TB_ESCROW.on()) window.TB_ESCROW.forCase(c.id, r, c.termsHash).then(e => {
      const el = div.querySelector(".rc-fee"); if (!el) return; const M = window.TB_ESCROW.money;
      if (!e || e.funded === 0n) { el.innerHTML = `<p class="small">The business never put a fee in escrow for this case, so this one was for free.</p>`; return; }
      if (e.state === 2 && e.paidOut) { el.innerHTML = `<p class="small"><span class="badge ok">Fee sent</span> ${M(e.funded)} went to <code>${short(e.payout)}</code>.</p>`; return; }
      if (e.state === 3) { el.innerHTML = `<p class="small">The fee went back to the business.</p>`; return; }
      const msg = `I have decided case #${c.id}. Please release my fee on LGtie (one button): ${location.href.split("#")[0]}#escrow/${c.id}`;
      el.innerHTML = `<div class="note ok-note"><b>Your fee is ready: ${M(e.funded)}.</b> ${isZero(e.payout) ? `First <a href="#escrow/${c.id}">name where you want to be paid</a>. Then the` : "The"} business (or anyone with a wallet) releases it to you with one button. Send them this:</div><textarea readonly rows="3" style="width:100%" class="rc-feemsg">${esc(msg)}</textarea>${window.TB_DEAL ? window.TB_DEAL.shareHtml("rf-share-" + c.id, msg, location.href.split("#")[0] + "#escrow/" + c.id) : ""}`;
      if (window.TB_DEAL) window.TB_DEAL.bindShare("rf-share-" + c.id, msg);
    }).catch(() => {});
    const out = div.querySelector(".rc-out"), paste = div.querySelector(".ap-paste"), check = div.querySelector(".ap-check"), vals = {};
    const verify = async () => { if (!paste) return true; const t = paste.value.trim(), ok = !!t && (await hashText(t)) === c.termsHash; if (check) { check.className = "ap-check small " + (t ? (ok ? "ok" : "err") : ""); check.textContent = t ? (ok ? "✓ These are the terms recorded on-chain." : "This text does not match the terms recorded on-chain.") : ""; } if (ok) await rememberTerms(t); return ok; };
    const isVol = () => /^Fee: none \(the reviewer volunteers\)$/m.test(paste ? paste.value : recallTerms(c.termsHash));
    let feeEsc = null;
    const feeGate = async () => {
      const st = div.querySelector(".ap-feest"), btn = div.querySelector('[data-rc="accept"]'); if (!st || !btn) return;
      if (c.termsHash !== ZERO32 && !(await verify())) { st.className = "small ap-feest mute"; st.textContent = "Fetching the fee terms… (or paste the text you were sent above)."; btn.disabled = true; return; }
      if (isVol()) { st.className = "small ap-feest"; st.textContent = "You volunteer: there is no fee."; btn.disabled = false; const fb0 = div.querySelector('[data-rc="accept-free"]'); if (fb0) fb0.hidden = true; return; }
      const e = window.TB_ESCROW ? await window.TB_ESCROW.forCase(c.id, r, c.termsHash).catch(() => null) : null;
      const ok = e && e.state === 1 && e.funded === e.amount;
      feeEsc = ok ? e : null;
      st.className = "small ap-feest" + (ok ? " ok" : ""); st.innerHTML = ok ? `✓ Your fee (${window.TB_ESCROW.money(e.amount)}) is locked in escrow. You are paid when you decide.` : `Waiting for the business to put your fee in escrow${e ? ` (${window.TB_ESCROW.money(e.funded)} of ${window.TB_ESCROW.money(e.amount)} so far)` : ""}. You can accept once it is locked, or do it for free now. <a href="#escrow/${c.id}">See the escrow</a>`;
      btn.disabled = !ok;
      const fb = div.querySelector('[data-rc="accept-free"]'); if (fb) fb.hidden = isVol(), fb.disabled = false;
      if (ok && isZero(e.payout) && !div.querySelector(".rc-payto")) st.insertAdjacentHTML("afterend", `<label class="field" style="margin-top:8px"><span>Where should your fee be paid? Any address works, even an exchange deposit address. You sign it together with your acceptance.</span><input type="text" class="rc-payto" placeholder="0x…" autocomplete="off"></label>`);
    };
    if (paste) paste.addEventListener("input", feeGate); feeGate();
    if (paste) { paste.oninput = verify; verify(); autoTerms(c.termsHash, paste); }
    div.querySelectorAll(".yn").forEach(g => g.querySelectorAll("button").forEach(b => b.onclick = () => { vals[g.dataset.i] = b.dataset.v === "1"; g.querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", String((x.dataset.v === "1") === vals[g.dataset.i]))); }));
    const run = async fn => { try { out.innerHTML = `<p class="small mute">Follow your device's prompt…</p>`; out.innerHTML = await fn(); out.querySelectorAll("[data-cp]").forEach(b => b.onclick = e => copy(b.dataset.link, e.target)); } catch (e) { out.innerHTML = `<p class="small err">${esc((e && e.message) || String(e))}</p>`; } };
    const pack = (data, summary, to) => { const t = to || V4().cases, pk = packOf(t, data, summary), link = location.href.split("#")[0] + "#relay/" + pk; relayPost(actsTag(t), {pack: pk});
      return `<div class="note ok-note"><b>Signed.</b> ${esc(summary)}<br><span class="small mute">It waits on the case page, where the business (or anyone with a wallet) submits it with one tap.</span><div class="row"><button class="btn small ghost" data-cp type="button" data-link="${esc(link)}">Or copy the link for whoever submits it</button></div></div>`; };
    div.querySelectorAll("[data-rc]").forEach(b => b.onclick = () => run(async () => {
      if (b.dataset.rc === "accept" || b.dataset.rc === "accept-free") {
        if (c.termsHash !== ZERO32 && !(await verify())) throw new Error("Paste the exact fee terms first, so you know what you are accepting.");
        const vol = isVol() || b.dataset.rc === "accept-free", sg = await signAction({accountId, consumer: V4().cases, payloadHash: K.payload.appt.accept(c.id, r, c.termsHash, vol), credentialId});
        const html = pack(enc("acceptAppointmentSigned", ["uint256", "bytes32", "bool", K.SIGAUTH], [c.id, c.termsHash, vol, sg]), "Accept the appointment for case #" + c.id);
        const pt = div.querySelector(".rc-payto"), to = pt ? pt.value.trim() : "";
        if (!vol && feeEsc && to) {
          if (!isRealAddr(to)) throw new Error("The address to be paid at does not look right (0x… and 40 characters).");
          const es = CFG.escrow.address, s2 = await signAction({accountId, consumer: es, payloadHash: K.keccak256(K.encode(["string", "uint256", "address"], ["ESCROW_PAYOUT", feeEsc.i, to])), credentialId});
          return html + pack(enc("setPayoutSigned", ["uint256", "address", K.SIGAUTH], [feeEsc.i, to, s2]), "Pay my fee for case #" + c.id + " at " + short(to), es);
        }
        return html;
      }
      if (b.dataset.rc === "decline") { const sg = await signAction({accountId, consumer: V4().cases, payloadHash: K.payload.appt.decline(c.id, r, c.termsHash), credentialId}); return pack(enc("declineAppointmentSigned", ["uint256", K.SIGAUTH], [c.id, sg]), "Step down from case #" + c.id); }
      const need = dis.map((d, i) => d ? i : -1).filter(i => i >= 0); if (need.some(i => vals[i] === undefined)) throw new Error("Answer every question they disagreed on.");
      const why = div.querySelector(".rc-why").value.trim(); if (why.length < 20) throw new Error("Write your reasons in a sentence or two (at least 20 characters)."); if (!div.querySelector(".rc-coi").checked) throw new Error("Confirm you have no undeclared relationship with either side.");
      const mask = need.reduce((m, i) => m + (vals[i] ? 1n << BigInt(i) : 0n), 0n), statement = "LGtie reviewer reasons for case #" + c.id + "\\nDecision: " + need.map(i => (i + 1) + "=" + (vals[i] ? "yes" : "no")).join(", ") + "\\nReasons: " + why + "\\nI declare no undeclared relationship with either side.", sh = await hashText(statement), note = "Reasons: " + why.replace(/\s+/g, " ").slice(0, 50);
      const s1 = await signAction({accountId, consumer: V4().cases, payloadHash: K.payload.appt.evidence(c.id, 255, sh, note), credentialId});
      const p1 = pack(enc("attachReviewerEvidenceSigned", ["uint256", "uint8", "bytes32", "string", K.SIGAUTH], [c.id, 255, sh, note, s1]), "1 of 2: record your reasons for case #" + c.id);   // packed now: each pack remembers the nonce it was signed with
      const s2 = await signAction({accountId, consumer: V4().cases, payloadHash: K.payload.appt.review(c.id, r, c.termsHash, mask), credentialId});
      return `<div class="note"><b>Done: you signed your decision.</b> It is two steps on the chain: first your written reasons, then the decision itself (so your reasons are on record before the result). Both now wait on the <a href="#pk/case/${c.id}">case page</a>, where the business submits them with one tap, in order. You do not need to do anything else.</div>${p1}${pack(enc("reviewSigned", ["uint256", "uint64", K.SIGAUTH], [c.id, mask, s2]), "2 of 2: your decision for case #" + c.id)}<p class="small mute">Keep your written reasons: <code>${esc(sh.slice(0, 14))}…</code> is their fingerprint.</p><textarea readonly rows="5" style="width:100%">${esc(statement)}</textarea>`;
    }));
  }
  function caseCard(c, accountId, credentialId) {
    const P = policyOf(c.ruleSetId); if (!P) return;
    const mySide = c.filer.passkey === BigInt(accountId), asFiler = mySide, nQ = P.questions.length, myIn = mySide ? c.filerIn : c.deciderIn, div = document.createElement("div"); div.className = "card";
    const fa = bits(c.filerAnswers, nQ), da = bits(c.deciderAnswers, nQ), dis = bits(c.disputed, nQ), fin = bits(c.finalAnswers, nQ), yn = v => v ? "Yes" : "No", AQ = autoOf(c, nQ);
    div.innerHTML = `<h3>Case #${c.id}: ${esc(P.name)}</h3><p><span class="badge${c.status === 2 ? " ok" : ""}">${esc(STATUS[c.status])}</span> <span class="small mute">${c.status === 0 ? "Answers due by " + when(c.answerBy) : c.status === 1 ? "The reviewer has until " + when(c.reviewBy) : ""}</span></p>
      ${c.status >= 1 ? `${chainNote(AQ)}<table class="ctab"><thead><tr><th>Question</th><th>You</th><th>Other side</th><th></th></tr></thead><tbody>${P.questions.map((q, i) => `<tr><td>${i + 1}. ${esc(q.text)}</td><td data-l="You">${AQ.all[i] ? "—" : yn((mySide ? fa : da)[i])}</td><td data-l="Other side">${AQ.all[i] ? "—" : yn((mySide ? da : fa)[i])}</td><td>${AQ.all[i] ? chainBadge(AQ, i) : c.status === 2 && dis[i] ? "Reviewer: " + yn(fin[i]) : dis[i] ? `<span class="badge warn">Disputed</span>` : `<span class="badge ok">Agreed</span>`}</td></tr>`).join("")}</tbody></table>` : ""}
      ${c.status === 2 ? `<div class="res nodec"><div class="big">${esc(P.results[c.result])}</div></div>` : ""}
      ${c.status === 0 && !myIn ? `<div class="qs"></div><div class="row"><button class="btn" data-act="answer" type="button" disabled>Review and sign my answers</button></div>` : c.status === 0 ? `<p class="small mute">You have answered. Waiting for the other side.</p>` : ""}
      <div class="rvbox"></div><p class="paidline"></p>
      <div class="evhead"><div><b>Evidence</b><div class="small mute">Photos, receipts or a written account</div></div>${c.status < 2 ? `<button class="btn small ghost plus" data-act="evidence" type="button">Add evidence</button>` : ""}</div><div class="evlist"></div><div class="act"></div>`;
    ((c.status >= 2 && $("#cs-closed")) || $("#cs")).appendChild(div); div.id = "mc-" + c.id;
    if (c.v8 && hasReviewer(c) && window.TB_ESCROW) window.TB_ESCROW.feeLine(div.querySelector(".paidline"), c.id, partyOf(c), c.termsHash, c.volunteer);
    readEvidence(c.id).then(list => { if (list.length) div.querySelector(".evlist").innerHTML = list.map(e => `<p class="small">${esc(e.question === 255 ? "The whole case" : (e.question + 1) + ". " + (P.questions[e.question] ? P.questions[e.question].text.slice(0, 40) : ""))}: “${esc(e.note)}” <span class="mute">· ${e.passkey ? (e.passkey === BigInt(accountId) ? "you" : "passkey account #" + e.passkey) : short(e.by)} · <code>${e.hash.slice(0, 10)}…</code></span></p>`).join(""); }).catch(() => {});
    const evb = div.querySelector('[data-act="evidence"]');
    if (evb) evb.onclick = () => { const ebox = div.querySelector(".act"); ebox.innerHTML = evidenceForm(P, c.id, ""); bindEvidence(ebox, c.id, async e => {
      const s = await signAction({accountId, consumer: V4().cases, payloadHash: K.payload.evidence(c.id, mySide, e.question, e.hash, e.note), credentialId});
      const note = packBox(V4().cases, enc("attachEvidenceSigned", ["uint256", "bool", "uint8", "bytes32", "string", K.SIGAUTH], [c.id, mySide, e.question, e.hash, e.note, s]), "Evidence for case #" + c.id + ": " + e.note, mySide ? c.decider.wallet : c.filer.wallet);
      ebox.querySelector("#evout").insertAdjacentHTML("beforebegin", note); const cp = ebox.querySelector("#cplink"); if (cp) cp.onclick = ev => copy(cp.dataset.link, ev.target);
    }); };
    if (c.status < 2 && canProposeSigned()) readAgreement(c.agreementId).then(ag => { if (isZero(ag.reviewer)) { if (c.v8) appointmentBox(div, c, accountId, credentialId, asFiler, ag.proposer.passkey === BigInt(accountId)); else reviewerBox(div, c, accountId, credentialId, asFiler); } else if (c.v8) feeBox(div, c, ag.proposer.passkey === BigInt(accountId)); }).catch(() => {});
    const box = div.querySelector(".act"), answers = Array(nQ).fill(null), btn = div.querySelector('[data-act="answer"]'), qs = div.querySelector(".qs");
    if (qs) { P.questions.forEach((q, i) => { const d = document.createElement("div"); d.className = "q"; if (AQ.all[i]) { answers[i] = false; d.innerHTML = `<div class="t">${i + 1}. ${esc(q.text)}</div><p class="small mute">Answered by the chain, not by you.</p>`; qs.appendChild(d); return; } d.innerHTML = `<div class="t">${i + 1}. ${esc(q.text)}</div>${q.hint ? `<div class="h">Evidence: ${esc(q.hint)}</div>` : ""}<div class="yn"><button type="button" data-v="1" aria-pressed="false">Yes</button><button type="button" data-v="0" aria-pressed="false">No</button></div>`;
        d.querySelectorAll("button").forEach(b => b.onclick = () => { answers[i] = b.dataset.v === "1"; d.querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", String((x.dataset.v === "1") === answers[i]))); btn.disabled = answers.some(x => x === null); }); qs.appendChild(d); }); }
    if (btn) btn.onclick = async () => {
      try {
        const mask = answers.reduce((m, v, i) => m + (v ? 1n << BigInt(i) : 0n), 0n);
        box.innerHTML = `<p class="small mute">Follow your device's prompt…</p>`;
        const s = await signAction({accountId, consumer: V4().cases, payloadHash: K.payload.submit(c.id, asFiler, mask), credentialId});
        box.innerHTML = packBox(V4().cases, enc("submitSigned", ["uint256", "bool", "uint64", K.SIGAUTH], [c.id, asFiler, mask, s]), `Answers for case #${c.id}: ` + answers.map((v, i) => (i + 1) + "=" + (v ? "yes" : "no")).join(", "), asFiler ? c.decider.wallet : c.filer.wallet);
        btn.hidden = true; const cp = box.querySelector("#cplink"); if (cp) cp.onclick = e => copy(cp.dataset.link, e.target);
      } catch (e) { box.innerHTML = `<p class="small err">${esc((e && e.message) || String(e))}</p>`; }
    };
  }

  // ---------- #relay/<pack>: send a signed action with a wallet ----------
  // A relay pack is only sent if it points at one of the three LGtie passkey contracts on this chain.
  const parsePack = pack => { let o; try { o = JSON.parse(new TextDecoder().decode(K.unb64u(pack))); } catch { return {damaged: true}; } const ok = o && o.v === 1 && isAddr(o.to) && /^0x[0-9a-f]+$/.test(o.data || "") && o.chainId === CFG.chainId && [V4().cases, V4().agreements, V4().passkeys, V2AG(), ...ERAS().flatMap(e => [e.cases, e.ag]), (CFG.escrow || {}).address].some(a => a && a.toLowerCase() === o.to.toLowerCase()); return ok ? {o} : {bad: true}; };
  async function relay(pack) {
    if (!deployed()) { notDeployed("Send a signed action"); return; }
    const pp = parsePack(pack), o = pp.o; if (pp.damaged) { main.innerHTML = `<h1>Send a signed action</h1><p class="err">This link is damaged.</p>`; return; }
    const ok = !!o;
    if (!ok) { main.innerHTML = `<h1>Send a signed action</h1><p class="err">This link does not point at an LGtie passkey contract, so it will not be sent.</p>`; return; }
    main.innerHTML = `<h1>Send a signed action</h1><p class="lede">A person approved the action below with their passkey. You only submit it and pay the small network fee. The contract accepts it only if the passkey signature is valid, and it can only do what was signed.</p>
      <div class="card"><p><b>${esc(String(o.summary || "A signed action").slice(0, 200))}</b></p><p class="small mute">To <code>${short(o.to)}</code> on X Layer. The description above comes from the link, so check the result on the case page afterwards.</p><div id="sim" class="small mute">Checking whether it would succeed…</div>
        <div class="row"><button class="btn" id="go" type="button" disabled>Submit with my wallet</button><span id="rm" class="small"></span></div><div id="done"></div></div>`;
    const sim = $("#sim"), go = $("#go");
    try { await W().rpc("eth_call", [{from: "0x000000000000000000000000000000000000dEaD", to: o.to, data: o.data}, "latest"]); sim.className = "small ok"; sim.textContent = "✓ This would succeed right now."; go.disabled = false; }
    catch (e) { if (/payment failed/.test((e && e.message) || "")) { sim.className = "small ok"; sim.textContent = "✓ Valid. A small case fee is paid when you submit it (your wallet asks you to allow it first)."; go.disabled = false; return; } sim.className = "small err"; sim.textContent = "This would fail right now: " + ((e && e.message) || "it was rejected") + ". It may already have been submitted, or it may have expired."; go.disabled = false; }
    go.onclick = async () => {
      const m = $("#rm"); go.disabled = true; m.className = "small mute"; m.textContent = "Confirm in your wallet…";
      try { await window.TB_BILLING.before(o, t => { m.textContent = t; }); m.textContent = "Confirm in your wallet…"; const rc = await W().send(o.to, o.data); $("#done").innerHTML = `<div class="note ok-note">✓ Submitted. <a href="${CFG.explorer}/tx/${rc.transactionHash}" target="_blank" rel="noopener">${rc.transactionHash.slice(0, 12)}…</a></div>`; m.textContent = ""; }
      catch (e) { go.disabled = false; m.className = "small err"; m.textContent = (e && e.message) || String(e); }
    };
  }

  // ---------- evidence: a file or a written explanation. Only a fingerprint and a short note go on-chain; nothing is uploaded. ----------
  const hashBytes = async u8 => "0x" + [...new Uint8Array(await crypto.subtle.digest("SHA-256", u8))].map(b => b.toString(16).padStart(2, "0")).join("");
  const evidenceForm = (P, caseId, hint) => `<div class="evbox"><h4>Add evidence</h4>
    <p class="small mute">Nothing is uploaded. Your browser makes a fingerprint, and only that and your short note go on X Layer. Keep the file and send it to the other side and the reviewer yourself.${hint ? " " + hint : ""}</p>
    <div class="seg" role="group" aria-label="Kind of evidence"><button type="button" data-evsrc="file" aria-pressed="true">A photo or file</button><button type="button" data-evsrc="text" aria-pressed="false">Write an explanation</button></div>
    <div id="evfile"><label class="drop" id="evdrop"><input id="evf" type="file"><b id="evdn">Choose a photo or file</b><span class="small mute">It stays on your device</span></label></div>
    <div id="evtext" hidden><label class="field"><span>Your explanation</span><textarea id="evt" rows="5" maxlength="4000" placeholder="Explain what happened, in your own words. It stays in a file you download; only its fingerprint is recorded."></textarea></label></div>
    <label class="field"><span>What is it about?</span><select id="evq"><option value="255">The whole case</option>${P.questions.map((q, i) => `<option value="${i}">${i + 1}. ${esc(q.text.slice(0, 60))}</option>`).join("")}</select></label>
    <label class="field"><span>Short note everyone can see</span><input id="evn" type="text" maxlength="60" placeholder="For example: photo of the damaged casing" autocomplete="off"></label>
    <div class="row"><button class="btn" id="evgo" type="button">Record the fingerprint</button><button class="btn ghost" id="evcancel" type="button">Cancel</button></div><p id="evh" class="small mute"></p><div id="evout"></div></div>`;
  // submit({hash, question, note}) records it; the text of a written explanation is offered as a download afterwards.
  function bindEvidence(root, caseId, submit, after) {
    const q = id => root.querySelector(id), segs = root.querySelectorAll("[data-evsrc]"), mode = () => [...segs].find(x => x.getAttribute("aria-pressed") === "true").dataset.evsrc;
    segs.forEach(b => b.onclick = () => { segs.forEach(x => x.setAttribute("aria-pressed", String(x === b))); q("#evfile").hidden = b.dataset.evsrc === "text"; q("#evtext").hidden = b.dataset.evsrc !== "text"; });
    q("#evf").onchange = () => { const f = q("#evf").files[0]; q("#evdn").textContent = f ? f.name : "Choose a photo or file"; q("#evdrop").classList.toggle("has", !!f); };
    q("#evcancel").onclick = () => { root.innerHTML = ""; };
    q("#evgo").onclick = async () => {
      const h = q("#evh"); h.className = "small mute"; h.textContent = "";
      try {
        const text = mode() === "text", note = q("#evn").value.trim(), question = Number(q("#evq").value);
        if (note.length < 3) throw new Error("Add a short note so people know what this is.");
        if (new TextEncoder().encode(note).length > 60) throw new Error("The short note is too long (60 bytes at most).");
        let hash, body = null;
        if (text) { const t = q("#evt").value.trim(); if (t.length < 20) throw new Error("Write a few sentences first."); body = "LGTIE EVIDENCE STATEMENT\nCase: #" + caseId + "\nWritten: " + new Date().toISOString().slice(0, 10) + "\nNote: " + note + "\n\n" + t + "\n"; hash = await hashBytes(new TextEncoder().encode(body)); }
        else { const f = q("#evf").files[0]; if (!f) throw new Error("Choose a file first."); hash = await hashBytes(new Uint8Array(await f.arrayBuffer())); }
        h.textContent = "Fingerprint " + hash.slice(0, 14) + "… (the " + (text ? "text" : "file") + " never leaves your browser)";
        q("#evgo").disabled = true; await submit({hash, question, note});
        q("#evout").innerHTML = body ? `<div class="row"><a class="btn small ghost" download="lgtie-case-${caseId}-evidence.txt" href="data:text/plain;charset=utf-8,${encodeURIComponent(body)}">Download your written explanation</a><span class="small">Send this file to the other side and the reviewer. They can check it against the fingerprint.</span></div>` : "";
        if (after) after();
      } catch (e) { q("#evgo").disabled = false; h.className = "small err"; h.textContent = (e && e.message) || String(e); }
    };
  }

  // ---------- telling the reviewer ----------
  const reviewerInviteCard = (text, note) => `<div class="card invite" id="rvinv"><h3>Tell your reviewer</h3><p class="small mute">${note}</p><textarea id="rvtxt" rows="5" readonly>${esc(text)}</textarea><div class="row"><button class="btn small" id="rvcp" type="button">Copy message</button></div></div>`;
  const bindReviewerInvite = () => { const b = $("#rvcp"); if (b) b.onclick = () => copy($("#rvtxt").value, b); };
  const appPage = () => location.href.split("#")[0];
  const siteBase = () => location.href.split("#")[0];

  // ---------- #inbox: signed actions customers have posted for this wallet ----------
  let stopInbox = null;
  async function inbox() {
    if (!deployed()) { notDeployed("Inbox"); return; }
    if (stopInbox) { stopInbox(); stopInbox = null; }
    main.innerHTML = `<h1>Inbox</h1><p class="lede">When a customer approves something with their passkey, it lands here, addressed to your wallet. Open it, check it, and submit it. You pay the small network fee and the customer never needs a wallet. If you are a neutral reviewer, cases waiting for your decision are listed here too.</p>
      <div class="card"><ol class="ibsteps"><li><b>The customer signs</b> with their fingerprint or face.</li><li><b>It appears here</b>, addressed to your wallet. Nothing to copy or paste.</li><li><b>You submit it</b> and pay the small network fee.</li></ol><div class="row"><button class="btn" id="ibc" type="button">Connect my wallet</button></div><p id="ibs" class="small mute"></p></div><p class="small mute">Prefer a notice in Slack or Discord and no clicking? You can run an optional <a href="https://github.com/samuel025/Lgtie/tree/main/bridge" target="_blank" rel="noopener">bridge</a> of your own that tells your webhook and can submit for you. LGtie runs no server, so it is yours to run.</p><div id="ibl"></div>`;
    const start = async () => {
      const me = W().account(); if (!me) return; $("#ibc").hidden = true;
      let tasks = {wait: [], soon: []}; const items = new Map(), seenPacks = new Set(), render = () => {
        const all = [...items.values()].sort((a, b) => b.at - a.at), later = all.filter(i => i.state === "later"), ready = all.filter(i => i.state === "ready"), checking = all.filter(i => i.state === "checking"), old = all.filter(i => i.state === "old");
        const taskRow = c => { const P = policyOf(c.ruleSetId), late = Date.now() / 1000 > c.reviewBy; return `<div class="card"><p><b>Case #${c.id}${P ? ": " + esc(P.name) : ""}</b> <span class="badge">${c.v3 ? "wallet case" : "passkey case"}</span></p><p class="small mute">${late ? "The time to decide has passed." : "You have until " + when(c.reviewBy) + "."} Only the questions the two sides disagree on need your answer.</p><div class="row"><a class="btn" href="${c.v3 ? "#case/" + c.id : "#pk/case/" + c.id + "/decide"}">Decide this case</a></div></div>`; };
        $("#ibl").innerHTML = `${tasks.wait.length ? `<h2>Waiting for your decision (${tasks.wait.length})</h2>${tasks.wait.map(taskRow).join("")}` : ""}${tasks.soon.length ? `<details><summary class="small">Cases that may come to you (${tasks.soon.length})</summary>${tasks.soon.map(c => `<p class="small mute"><a href="${c.v3 ? "#case/" + c.id : "#pk/case/" + c.id}">Case #${c.id}</a>: the two sides are still answering.</p>`).join("")}</details>` : ""}<h2>Waiting for you (${ready.length})</h2>${ready.length ? ready.map(i => `<div class="card" data-k="${i.key}"><p><b>${esc(String(i.o.summary || "A signed action").slice(0, 200))}</b></p><p class="small mute">Sent ${ago(i.at)} · to <code>${short(i.o.to)}</code>. The description comes from the sender; check the result on the case page afterwards.</p><div class="row"><button class="btn" data-go="${i.key}" type="button">Submit with my wallet</button><a class="btn small ghost" href="#relay/${i.pack}">Open on its own page</a><span class="small" data-m></span></div></div>`).join("") : `<p class="mute">${checking.length ? "Checking…" : "Nothing waiting. This page keeps listening while it is open."}</p>`}
          ${later.length ? `<h3>Waiting for an earlier action (${later.length})</h3>${later.map(i => `<p class="small mute">${esc(String(i.o.summary || "A signed action").slice(0, 120))} · ${ago(i.at)}. The customer signed something earlier that has to be submitted first.</p>`).join("")}` : ""}
          ${old.length ? `<details><summary class="small">Done or expired (${old.length})</summary>${old.map(i => `<p class="small mute">${esc(String(i.o.summary || "A signed action").slice(0, 120))} · ${ago(i.at)}</p>`).join("")}</details>` : ""}`;
        document.querySelectorAll("[data-go]").forEach(b => b.onclick = async () => {
          const i = items.get(b.dataset.go), m = b.parentNode.querySelector("[data-m]"); b.disabled = true; m.className = "small mute"; m.textContent = "Confirm in your wallet…";
          try { await window.TB_BILLING.before(i.o, t => { m.textContent = t; }); m.textContent = "Confirm in your wallet…"; const rc = await W().send(i.o.to, i.o.data); i.state = "old"; m.textContent = ""; [...items.values()].filter(x => x.state === "later" || x.state === "checking").forEach(check); render(); $("#ibs").className = "small ok"; $("#ibs").textContent = "✓ Submitted. " + rc.transactionHash.slice(0, 12) + "…"; }
          catch (e) { b.disabled = false; m.className = "small err"; m.textContent = (e && e.message) || String(e); }
        });
      }, check = async i => {
        try {
          if (Number.isInteger(i.o.n) && Number.isInteger(i.o.a)) { const chain = Number(await readNonce(i.o.a)); if (i.o.n < chain) { i.state = "old"; render(); return; } if (i.o.n > chain) { i.state = "later"; render(); return; } }
          await W().rpc("eth_call", [{from: me, to: i.o.to, data: i.o.data}, "latest"]); i.state = "ready";
        } catch { i.state = "old"; } render();
      };
      const N = window.TB_NOSTR, rel = N.relaysConfigured(), since = Math.floor(Date.now() / 1000) - 3 * 86400;
      stopInbox = N.listen(rel, N.filterFor(me, since), ev => {
        let msg; try { msg = JSON.parse(ev.content); } catch { return; } if (!msg || typeof msg.pack !== "string") return;
        const pp = parsePack(msg.pack); if (!pp.o || seenPacks.has(msg.pack)) return; seenPacks.add(msg.pack);
        const i = {key: "k" + items.size, pack: msg.pack, o: pp.o, at: ev.created_at, state: "checking"}; items.set(i.key, i); render(); check(i);
      }, s => { $("#ibs").className = "small mute"; $("#ibs").textContent = `Listening on ${s.open} of ${s.total} relays for ${short(me)}`; });
      const loadTasks = async () => {
        try {
          const lc = me.toLowerCase(), [a, b] = await Promise.all([scan(V4().cases, readCase).catch(() => []), (window.TB_CASES && window.TB_CASES.scanCases ? window.TB_CASES.scanCases(60).then(r => r.cases) : Promise.resolve([])).catch(() => [])]);
          const mineC = [...a.map(c => ({...c, v3: false})), ...b.map(c => ({...c, v3: true}))].filter(c => c.reviewer && c.reviewer.toLowerCase() === lc);
          tasks = {wait: mineC.filter(c => c.status === 1 && Date.now() / 1000 < c.reviewBy + 30 * 86400), soon: mineC.filter(c => c.status === 0)}; render();
        } catch (e) {}
      };
      render(); loadTasks();
    };
    $("#ibc").onclick = async () => { try { await W().connect(); await start(); } catch (e) { $("#ibs").className = "small err"; $("#ibs").textContent = (e && e.message) || String(e); } };
    if (W().account()) start();
  }
  const ago = t => { const s = Math.max(0, Math.floor(Date.now() / 1000) - t); return s < 90 ? "just now" : s < 5400 ? Math.round(s / 60) + " min ago" : s < 129600 ? Math.round(s / 3600) + " h ago" : Math.round(s / 86400) + " days ago"; };

  // ---------- the business and the reviewer (wallets) ----------
  const needWallet = async () => { if (!W().account()) await W().connect(); return W().account(); };
  const logTopic = (rc, addr) => { const l = rc.logs.find(l => l.address.toLowerCase() === addr.toLowerCase() && l.topics.length > 1); return l ? Number(BigInt(l.topics[1])) : 0; };
  function pkAgree(prefill, dealPayload) {
    if (!deployed()) { notDeployed("Invite a customer by passkey"); return; }
    if (!prefill) { main.innerHTML = `<h1>Invite a customer</h1><p class="lede">Send them a deal link. They read the rules and sign with the passkey on their phone: there is no code to copy, and no wallet for them.</p><div class="row"><a class="btn" href="#deal/warranty">Create a deal link</a><a class="btn ghost" href="#templates">Pick another situation</a></div>`; return; }
    main.innerHTML = `<h1>Invite a customer who has no wallet</h1>${dealPayload ? "" : `<div class="note"><b>Easier: send a deal link instead.</b> Your customer reads the rules and signs on their phone. There is no code to copy. <a class="btn small" href="#deal/warranty">Create a deal link</a></div>`}<p class="lede">Paste the sign-up code your customer created at <code>#join</code>. We register their passkey (a small network fee, paid by you) and propose an agreement to them. They accept with their fingerprint or face, and you submit it.</p>
      <div class="card formcard">
        <label class="field"><span>Customer's sign-up code</span><input id="cc" type="text" placeholder="lgtie1.…" autocomplete="off"><em class="small mute">The customer creates it at <b>#join</b> and sends it to you. It contains nothing secret.</em></label>
        ${window.TB_DIRECTORY ? window.TB_DIRECTORY.reviewerField("rv", {walletOnly: true, whoId: "rvpmsg"}) : `<label class="field"><span>Neutral reviewer's address</span><input id="rv" type="text" placeholder="0x…" autocomplete="off"></label><div id="rvpmsg" class="small"></div>`}
        <p class="small mute" style="margin-top:-6px">The person both sides accept to decide only the questions they disagree on.</p>
        <div class="fgrid">
          <label class="field"><span>Rules</span><select id="rs"><option value="1">Warranty claims (published)</option></select></label>
          <label class="field"><span>Time to answer</span><select id="aw"><option value="1">1 day</option><option value="3">3 days</option><option value="7" selected>7 days</option></select></label>
          <label class="field"><span>Time for the reviewer</span><select id="rw"><option value="1">1 day</option><option value="3">3 days</option><option value="7" selected>7 days</option></select></label>
        </div>
        <label class="field"><span>Written terms (optional)</span><textarea id="terms" rows="3" placeholder="Only a fingerprint of this text goes on-chain"></textarea></label>

        <div class="row"><button class="btn" id="go" type="button">Register the customer and propose</button></div><p id="msg" class="small"></p></div>`;
    if (prefill) $("#cc").value = prefill;
    // a deal link's payload fills in the written terms and the rules, and says what this is for
    try { const lr = localStorage.getItem("lgtie.lastReviewer"); if (lr && isAddr(lr) && !$("#rv").value) $("#rv").value = lr; } catch (e) {}
    if (dealPayload && window.TB_DEAL) { const dr = window.TB_DEAL.parseDeal(dealPayload); if (dr.deal) { const dl = dr.deal, rid = window.TB_DEAL.ruleOf(dl); $("#terms").value = window.TB_DEAL.termsText(dl); if (dl.v) $("#rv").value = dl.v; if (rid) { if (!$("#rs").querySelector(`option[value="${rid}"]`)) $("#rs").insertAdjacentHTML("beforeend", `<option value="${rid}">Rule set #${rid}</option>`); $("#rs").value = String(rid); }
      $("h1").insertAdjacentHTML("afterend", `<div class="note"><b>From a deal link:</b> ${esc(dl.b || "The other person")} agreed to the rules${dl.w ? " for " + esc(dl.w) : ""}. Their passkey code and the terms are filled in below: check them, add the reviewer's address and tap the button.</div>`); } }
    try { const t = sessionStorage.getItem("lgtie.dealTerms"), r = Number(sessionStorage.getItem("lgtie.dealRule")); if (t) { $("#terms").value = t; sessionStorage.removeItem("lgtie.dealTerms"); }   // a deal link fills in the written terms and its rules
      if (r > 0 && !$("#rs").querySelector(`option[value="${r}"]`)) { $("#rs").insertAdjacentHTML("beforeend", `<option value="${r}">Rule set #${r}</option>`); } if (r > 0) { $("#rs").value = String(r); sessionStorage.removeItem("lgtie.dealRule"); } } catch (e) {}
    // The reviewer's identity line is added to the written terms, so it is part of what both sides fingerprint and accept.
    const rvLine = window.TB_DIRECTORY ? window.TB_DIRECTORY.mountReviewerField("rv", "rvpmsg") : window.TB_RID.autoIdentity($("#rv"), $("#rvpmsg"));   // the reviewer's identity is found from the address: nothing to paste
    $("#go").onclick = async () => {
      const msg = $("#msg"), say = (t, cls) => { msg.className = "small " + (cls || "mute"); msg.textContent = t; };
      try {
        const claim = parseClaim($("#cc").value), rv = $("#rv").value.trim(); if (!isAddr(rv)) throw new Error("Choose a reviewer first."); const idl = rvLine(); if (idl.error) throw new Error(idl.error);
        await needWallet(); say("Checking whether this customer is already registered…");
        let id = Number(await readAccountByHandle(claim.handleHash));
        if (id) { const k = await readKey(id, 0); if (k.x !== claim.x || k.y !== claim.y) throw new Error("That passkey handle is already registered to a different key. Ask the customer to create a new passkey."); }
        else { say("Confirm 1 of 2 in your wallet: register the customer's passkey…"); const rc = await W().send(V4().passkeys, enc("create", ["bytes32", K.KEY], [claim.handleHash, [claim.x, claim.y, claim.rpIdHash]])); id = logTopic(rc, V4().passkeys); if (!id) id = Number(await readAccountByHandle(claim.handleHash)); }
        const terms = [$("#terms").value.trim(), idl.line].filter(Boolean).join("\n\n"), th = terms ? await hashText(terms) : "0x" + "0".repeat(64);
        say("Confirm 2 of 2 in your wallet: propose the agreement…");
        const rc2 = await W().send(V4().agreements, enc("propose", [K.PARTY, "uint256", "bytes32", "address", "uint32", "uint32"], [[ZERO, id], Number($("#rs").value), th, rv, Number($("#aw").value) * DAY, Number($("#rw").value) * DAY]));
        try { localStorage.setItem("lgtie.lastReviewer", rv); } catch (e) {}   // remembered so the next invite needs no typing
        const aid = logTopic(rc2, V4().agreements); location.hash = "#pk/agreement/" + aid;
      } catch (e) { say((e && e.message) || String(e), "err"); }
    };
  }
  async function pkAgreement(id) {
    if (!deployed()) { notDeployed("Agreement"); return; }
    main.innerHTML = `<h1>Agreement #${esc(id)}</h1><p class="mute">Reading from X Layer…</p>`;
    let a; try { a = await readAgreement(id); } catch { main.innerHTML = `<h1>Agreement #${esc(id)}</h1><p class="err">That agreement does not exist, or X Layer could not be reached.</p>`; return; }
    const P = policyOf(a.ruleSetId), inForce = a.acceptedAt !== 0 && !a.cancelled, state = a.cancelled ? "Withdrawn" : inForce ? "In force since " + when(a.acceptedAt) : "Proposed, waiting for the customer";
    main.innerHTML = `<h1>Agreement #${id}</h1><p><span class="badge${inForce ? " ok" : ""}">${esc(state)}</span></p>
      <div class="card"><table style="font-size:15px;border-collapse:collapse"><tbody><tr><td>Proposed by</td><td>${a.proposer.passkey ? `passkey account #${a.proposer.passkey}` : `<code>${a.proposer.wallet}</code>`}</td></tr>
        <tr><td>Customer</td><td>${a.counterparty.passkey ? `passkey account #${a.counterparty.passkey}` : `<code>${a.counterparty.wallet}</code>`}</td></tr>
        <tr><td>Rules</td><td>${esc(P ? P.name : "rule set " + a.ruleSetId)} <a href="#rules/${a.ruleSetId}">(rules #${a.ruleSetId})</a></td></tr><tr><td>Reviewer</td><td><code>${a.reviewer}</code>, agreed in advance<br><span data-rid="${a.reviewer}"></span></td></tr>
        <tr><td>Time limits</td><td>${a.answerWindow / DAY} day(s) to answer, then ${a.reviewWindow / DAY} day(s) for the reviewer</td></tr><tr><td>Terms fingerprint</td><td><code>${a.termsHash}</code></td></tr></tbody></table></div>
      ${!inForce && !a.cancelled ? `<div class="note">Waiting for the customer. Tell them to open <b>${esc(location.href.split("#")[0])}#mine</b> and accept with their passkey. Their acceptance then arrives in your <a href="#inbox">inbox</a> for you to submit.${a.proposer.passkey ? " This was proposed by a passkey, so only that passkey can withdraw it, from My cases." : ""}</div>` : ""}
      ${reviewerInviteCard(`You have been named the neutral reviewer for agreement #${id} (${P ? P.name : "rules"}) on LGtie. If the two sides disagree about any answer, the case will wait for you and you decide only the questions they disagree on, with written reasons. Open ${siteBase()}#inbox, connect your wallet, and any case waiting for you appears there. You pay a small network fee. Nothing is held in escrow.`, "The reviewer has no way of knowing unless you tell them. Send them this.")}
      ${a.cancelled ? "" : inForce ? `<div class="note ok-note"><b>A standing agreement.</b> It stays in force: either of you can open as many cases under it as you need, and the same rules, reviewer and time limits apply to each. You do not need a new agreement for every claim.</div>` : `<div class="note">Once both sides have accepted, this is a standing agreement: you can open as many cases under it as you need, with the same rules, reviewer and time limits each time.</div>`}
      ${!inForce && !a.cancelled && a.counterparty.passkey && window.TB_DEAL ? (() => { const link = appPage() + "#mine", text = `I have set up our agreement on LGtie. Open ${link} on your phone, tap "Find my cases with my passkey" and accept it.`; return `<div class="card" id="tellcard"><h3>Tell them it is ready</h3><p class="small mute">They accept with their passkey on their phone. Their acceptance then arrives in your <a href="#inbox">inbox</a> for you to submit.</p>${window.TB_DEAL.shareHtml("tellshare", text, link)}</div>`; })() : ""}
      <div class="row" id="acts"></div><div id="amsg" class="small"></div><div class="card" id="cases"><h3>Cases under this agreement</h3><p class="small mute">Reading from X Layer…</p></div>`;
    bindReviewerInvite();
    if ($("#tellshare") && window.TB_DEAL) { const ln = appPage() + "#mine"; window.TB_DEAL.bindShare("tellshare", `I have set up our agreement on LGtie. Open ${ln} on your phone, tap "Find my cases with my passkey" and accept it.`); }
    { const pa = document.createElement("div"); pa.id = "pendacts"; ($("#acts") ? $("#acts").closest(".card") || $("#acts") : main).insertAdjacentElement("beforebegin", pa);
      let OPEN = ""; try { OPEN = selOf("openFromAgreementSigned", ["uint256", "bytes32", "bool", K.SIGAUTH]); } catch (e) {}
      pendingActs(pa, [V4().agreements, V4().cases], o => word0(o.data) === BigInt(id) && ((o.to.toLowerCase() === V4().agreements.toLowerCase()) || (o.to.toLowerCase() === V4().cases.toLowerCase() && o.data.startsWith(OPEN))), () => pkAgreement(id)); }
    const acts = $("#acts"), me = W().account();
    const add = (label, cls, fn) => { const b = document.createElement("button"); b.className = "btn " + cls; b.type = "button"; b.textContent = label; b.onclick = async () => { try { await needWallet(); $("#amsg").className = "small mute"; $("#amsg").textContent = "Confirm in your wallet…"; await fn(); } catch (e) { $("#amsg").className = "small err"; $("#amsg").textContent = (e && e.message) || String(e); } }; acts.appendChild(b); };
    if (!inForce && !a.cancelled && a.proposer.wallet !== ZERO) add("Withdraw the proposal", "ghost", async () => { await W().send(V4().agreements, enc("cancel", ["uint256"], [Number(id)])); pkAgreement(id); });
    if (inForce) add("Open a dispute under this agreement", "", async () => { await window.TB_BILLING.ensureFee(a.proposer.wallet, t => { $("#amsg").textContent = t; }); $("#amsg").textContent = "Confirm in your wallet…"; const rc = await W().send(V4().cases, enc("openFromAgreement", ["uint256", "bytes32"], [Number(id), "0x" + "0".repeat(64)])); location.hash = "#pk/case/" + logTopic(rc, V4().cases); });
    try { const cs = (await casesOnRegistry(V4().agreements)).filter(c => c.agreementId === Number(id)); if ($("#cases")) window.TB_CASES.casesCard($("#cases"), cs, {policy: P, hrefOf: caseHref}); } catch (e) { if ($("#cases")) $("#cases").querySelector("p").textContent = "Could not read from X Layer right now. Try again in a moment."; }
  }
  async function pkAll() {
    if (!deployed()) { notDeployed("Passkey cases"); return; }
    main.innerHTML = `<h1>Cases with customers</h1><p class="lede">Agreements and cases with customers who use a passkey. Tap one to open it.</p><div id="pkl"><p class="mute">Reading from X Layer…</p></div>`;
    try {
      const [ags0, cs0, old, oldAg] = await Promise.all([scan(V4().agreements, readAgreement), scan(V4().cases, readCase), legacyCases(), legacyAgreements()]);
      const name = x => { const P = policyOf(x.ruleSetId); return esc(P ? P.name : "Rules #" + x.ruleSetId); };
      const tone = st => st === 1 ? " warn" : st === 2 ? " ok" : "";
      const caseRow = c => `<a class="prow" href="${caseHref(c)}"><span><b>Case #${c.id}</b> <span class="mute">${name(c)}</span></span><span class="badge${tone(c.status)}">${esc(STATUS[c.status])}</span></a>`;
      const agState = a => a.cancelled ? ["Withdrawn", ""] : a.acceptedAt ? ["In force", " ok"] : ["Waiting for the customer", " warn"];
      const agRow = a => { const [t, cl] = agState(a); return `<a class="prow" href="${agHref(a)}"><span><b>Agreement #${a.id}</b> <span class="mute">${name(a)}</span></span><span class="badge${cl}">${t}</span></a>`; };
      const open = cs0.filter(c => c.status < 2), closed = cs0.filter(c => c.status >= 2), older = old.length + oldAg.length;
      $("#pkl").innerHTML = `<div class="row" style="justify-content:flex-end;margin:0 0 6px"><a class="btn small" href="#deal/warranty">Invite a customer</a></div>
        <h2>Open cases</h2><div class="plist">${open.length ? open.map(caseRow).join("") : `<p class="mute">No open cases. A customer starts one from their phone, or you start one from an agreement.</p>`}</div>
        ${closed.length ? `<details class="mine-closed"><summary><b>Closed cases (${closed.length})</b></summary><div class="plist">${closed.map(caseRow).join("")}</div></details>` : ""}
        <h2>Agreements</h2><div class="plist">${ags0.length ? ags0.map(agRow).join("") : `<p class="mute">None yet. <a href="#deal/warranty">Send a customer a deal link</a> to make one.</p>`}</div>
        ${older ? `<details class="mine-closed"><summary><b>On earlier contracts (${older})</b> <span class="small mute">still readable</span></summary><div class="plist">${[...oldAg.map(agRow), ...old.map(caseRow)].join("")}</div></details>` : ""}
        <p class="small mute">Cases between two wallets are on <a href="#case">the wallet case page</a>.</p>`;
    } catch (e) { const l = $("#pkl"); if (l) l.innerHTML = `<p class="err">Could not read from X Layer right now. Try again in a moment.</p>`; }
  }
  async function pkCase(id, opts) {
    if (opts === true) opts = {review: true};
    if (!deployed()) { notDeployed("Case"); return; }
    main.innerHTML = `<h1>Case #${esc(id)}</h1><p class="mute">Reading from X Layer…</p>`;
    let c; try { c = await readCase(id); } catch { main.innerHTML = `<h1>Case #${esc(id)}</h1><p class="err">That case does not exist, or X Layer could not be reached.</p>`; return; }
    const P = policyOf(c.ruleSetId); if (!P) { main.innerHTML = `<h1>Case #${esc(id)}</h1><p>This case uses a rule set this page does not know.</p>`; return; }
    let ev = []; try { ev = await readEvidence(id); } catch (e) { ev = []; }
    const nQ = P.questions.length, fa = bits(c.filerAnswers, nQ), da = bits(c.deciderAnswers, nQ), dis = bits(c.disputed, nQ), fin = bits(c.finalAnswers, nQ), yn = v => v ? "Yes" : "No", live = c.status < 2, AQ = autoOf(c, nQ);
    const who = p => p.passkey ? `passkey account #${p.passkey}` : `<code>${short(p.wallet)}</code>`;
    const RV = window.TB_REVIEW, cc = {reviewer: c.reviewer, filer: c.filer.wallet, filerOp: c.filerOp, decider: c.decider.wallet, deciderOp: c.deciderOp};
    const blind = RV.isReviewer(W().account(), cc) && namesFor2 !== Number(id), reasons = RV.reasonsOf(ev, cc);
    const evWho = e => String(e.by).toLowerCase() === c.reviewer.toLowerCase() ? "Reviewer" : e.passkey ? (blind ? (e.passkey === c.filer.passkey ? "Side A" : "Side B") : `passkey account #${e.passkey}`) : (blind ? RV.sideOf(e.by, cc) : `<code>${short(e.by)}</code>`);
    const qlabelV4 = q => q === 255 ? "The whole case" : (q + 1) + ". " + (P.questions[q] ? P.questions[q].text.slice(0, 60) : "?");
    main.innerHTML = `<h1>Case #${id}: ${esc(P.name)}</h1><p><span class="badge${c.status === 2 ? " ok" : ""}">${esc(STATUS[c.status])}</span> <span class="small mute">${blind ? "Side A opened the case · Side B is the other side" : "Opened by " + who(c.filer) + " · Other side " + who(c.decider)} · <a href="${agHref(c.agreementId)}">Agreement #${c.agreementId}</a></span></p>
      <div class="card">${chainNote(AQ)}<table class="ctab"><thead><tr><th>Question</th><th>${blind ? "Side A" : "Opened the case"}</th><th>${blind ? "Side B" : "Other side"}</th><th></th></tr></thead><tbody>${P.questions.map((q, i) => `<tr><td>${i + 1}. ${esc(q.text)}</td><td data-l="${blind ? "Side A" : "Opener"}">${AQ.all[i] ? "—" : c.filerIn ? yn(fa[i]) : "…"}</td><td data-l="${blind ? "Side B" : "Other side"}">${AQ.all[i] ? "—" : c.deciderIn ? yn(da[i]) : "…"}</td><td>${AQ.all[i] ? chainBadge(AQ, i) : c.filerIn && c.deciderIn ? (dis[i] ? `<span class="badge warn">Disputed</span>` : `<span class="badge ok">Agreed</span>`) : ""}${c.status === 2 && dis[i] ? ` Reviewer: <b>${yn(fin[i])}</b>` : ""}</td></tr>`).join("")}</tbody></table></div>
      ${c.status === 2 ? `<div class="res static" role="status"><div class="big">${esc(P.results[c.result])}</div><div class="why">${esc(TB.run(P, fin).why || "")}</div>${reasons.length ? `<p class="small">Reviewer's reason: “${esc(reasons[reasons.length - 1].note)}”</p>` : ""}${RV.isReviewer(W().account(), cc) && RV.saved(CFG.chainId, V4().cases, id) ? `<div class="row">${RV.downloadLink(RV.saved(CFG.chainId, V4().cases, id), id)}<span class="small">Send this file to both sides. They can drop it on this page to check it matches the recorded fingerprint.</span></div>` : ""}</div>` : ""}
      <div class="card" style="padding:14px 28px"><table class="vt facts" style="margin:0"><tbody><tr><td>Reviewer</td><td>${!hasReviewer(c) ? "None agreed yet. The two sides choose one if they disagree." : (c.reviewerPasskey || 0n) > 0n ? `<span data-ridpk="${c.reviewerPasskey}">Passkey account #${c.reviewerPasskey}</span> · <a href="#reviewer/pk${c.reviewerPasskey}">profile and record</a>` : `<span data-rid="${c.reviewer}" data-rid-short></span> · <a href="#reviewer/${c.reviewer}">record</a><details class="agmore"><summary class="small">About the reviewer</summary><p class="small" style="margin:6px 0 0"><span data-rid="${c.reviewer}"></span></p></details>`}</td></tr>
        ${c.v8 && hasReviewer(c) ? `<tr><td>Appointment</td><td>${c.accepted ? "Accepted by the reviewer" : "Not accepted yet"}${c.volunteer ? " · volunteering, no fee" : ""}</td></tr>${c.termsHash !== ZERO32 ? `<tr><td>Fee terms</td><td>fingerprint <code>${c.termsHash.slice(0, 12)}…</code></td></tr>` : ""}` : ""}${c.v8 && hasReviewer(c) && window.TB_ESCROW ? `<tr><td>Reviewer's fee</td><td id="paidst"></td></tr>` : ""}</tbody></table></div>
      ${c.status === 0 ? `<p class="small mute">Answers due by ${when(c.answerBy)}.</p>` : c.status === 1 ? `<p class="small mute">The reviewer has until ${when(c.reviewBy)}. Reviewer ${c.reviewerAcked ? "has taken part" : "has not yet confirmed taking part"}.</p>` : ""}
      ${blind ? `<div class="note"><b>You are the reviewer, so names are hidden to reduce bias.</b> Side A opened the case and Side B is the other side. Addresses are still public on the blockchain; this only keeps them off the page you decide from. <button class="btn small ghost" id="shownames" type="button">Show addresses</button></div>` : ""}
      ${reasons.length ? `<div class="card" id="rvreasons"><h3>Reviewer's reasons</h3>${reasons.map(r => `<p>“${esc(r.note)}”</p><p class="small mute">The full written statement is kept by the reviewer. Its fingerprint is <code>${r.hash.slice(0, 18)}…</code>; drop the file you were sent below to check it is identical and to see which evidence it lists.</p>`).join("")}</div>` : c.status === 2 ? `<div class="note" id="rvreasons">The reviewer recorded no written reasons for this decision.</div>` : ""}
      ${ev.length ? `<div class="card"><h3>Evidence</h3><p class="small mute">Only fingerprints are recorded. Nothing is uploaded: the files stay with the people who share them.</p><table class="ctab"><thead><tr><th>About</th><th>By</th><th>Note</th><th>Fingerprint</th></tr></thead><tbody>${ev.map(e => `<tr class="evrow" data-h="${e.hash}"><td>${esc(qlabelV4(e.question))}</td><td data-l="By">${evWho(e)}</td><td data-l="Note">${esc(e.note)}</td><td data-l="Fingerprint"><code>${e.hash.slice(0, 12)}…</code></td></tr>`).join("")}</tbody></table><div id="fchk"></div></div>` : ""}
      ${live && !blind && !isZero(c.reviewer) && !RV.isReviewer(W().account(), cc) && !c.v8 ? reviewerInviteCard(`You are the neutral reviewer for case #${id} (${P.name}) on LGtie. ${c.status === 1 ? "The two sides disagree on some answers and the case is waiting for you." : "The two sides are still answering. If they disagree, the case will wait for you."} Open ${siteBase()}#pk/case/${id}/decide, connect your wallet and decide only the questions they disagree on. You will write your reasons and confirm you have no conflict of interest. You pay a small network fee. Nothing is held in escrow.`, c.status === 1 ? "The case is waiting for the reviewer. They get no notification, so send them this." : "Send this so the reviewer is ready if the sides disagree.") : ""}
      <div id="pendacts"></div><div class="card" id="wal"></div><div id="cmsg" class="small"></div>`;
    bindReviewerInvite();
    if ($("#shownames")) $("#shownames").onclick = () => { namesFor2 = Number(id); pkCase(id); };
    if ($("#fchk") && window.TB_CASES && window.TB_CASES.mountFileCheck) window.TB_CASES.mountFileCheck($("#fchk"), ev, q => q === 255 ? "the whole case" : "question " + (q + 1));
    if (live) { let OPEN = ""; try { OPEN = selOf("openFromAgreementSigned", ["uint256", "bytes32", "bool", K.SIGAUTH]); } catch (e) {}
      pendingActs($("#pendacts"), [V4().cases], o => o.to.toLowerCase() === V4().cases.toLowerCase() && word0(o.data) === BigInt(id) && !o.data.startsWith(OPEN), () => pkCase(id)); }
    const wal = $("#wal"), msg = $("#cmsg"), act = (fn, rerender) => async () => { try { await needWallet(); msg.className = "small mute"; msg.textContent = rerender === false ? "" : "Confirm in your wallet…"; await fn(); if (rerender !== false) await pkCase(id); } catch (e) { msg.className = "small err"; msg.textContent = (e && e.message) || String(e); } };
    // Who is looking? Read the connected wallet without a prompt (eth_accounts), and show only what that person can do.
    const lc = x => String(x || "").toLowerCase(), expired = (c.status === 0 && Date.now() / 1000 > c.answerBy) || (c.status === 1 && Date.now() / 1000 > c.reviewBy);
    const roleOf = me => !me ? "none" : [c.filer.wallet, c.decider.wallet, c.filerOp, c.deciderOp].some(x => !isZero(x) && lc(x) === me) ? "business" : !isZero(c.reviewer) && lc(c.reviewer) === me ? "reviewer" : "other";
    const wacts0 = () => $("#wacts"), btn = (label, cls, fn, rerender) => { const b = document.createElement("button"); b.className = "btn small " + cls; b.type = "button"; b.textContent = label; b.onclick = act(fn, rerender); wacts0().appendChild(b); };
    if ($("#paidst")) window.TB_ESCROW.feeLine($("#paidst"), id, partyOf(c), c.termsHash, c.volunteer);
    const drawWallet = async me => {
      const role = roleOf(me), mine = role === "business" ? (lc(c.filer.wallet) === me || lc(c.filerOp) === me ? c.filerIn : c.deciderIn) : false;
      const head = role === "business" ? `<h3>You are the business in this case</h3>` : role === "reviewer" ? `<h3>You are the reviewer in this case</h3>` : role === "other" ? `<h3>This wallet is not part of this case</h3>` : `<h3>Are you the business or the reviewer?</h3>`;
      const sub = role === "none" ? `<p class="small mute">Connect your wallet and you will see only what you can do here. A customer with a passkey acts at <a href="#mine">My cases</a>.</p><div class="row"><button class="btn small" id="wconn" type="button">Connect my wallet</button></div>`
        : role === "other" ? `<p class="small mute">Connected as <code>${short(me)}</code>. ${expired ? "The time on this case has passed, so anyone can close it." : "There is nothing for this wallet to do."} A customer with a passkey acts at <a href="#mine">My cases</a>.</p>` : `<p class="small mute">Connected as <code>${short(me)}</code>.</p>`;
      wal.innerHTML = head + sub + `<div class="row" id="wacts"></div><div id="ans"></div>`;
      if ($("#wconn")) $("#wconn").onclick = async () => { try { await needWallet(); drawWallet(lc(W().account())); } catch (e) { msg.className = "small err"; msg.textContent = (e && e.message) || String(e); } };
      if (role === "business") {
        if (live && !mine && c.status === 0) btn("Answer the questions", "", async () => { $("#ans").innerHTML = answerForm(P, undefined, undefined, autoOf(c, nQ).all); bindAnswer(c, P, id); }, false);
        if (live) btn("Add evidence", "ghost plus", async () => { $("#ans").innerHTML = evidenceForm(P, id); bindEvidence($("#ans"), id, async e => { msg.className = "small mute"; msg.textContent = "Confirm in your wallet…"; await W().send(V4().cases, enc("attachEvidence", ["uint256", "uint8", "bytes32", "string"], [Number(id), e.question, e.hash, e.note])); msg.className = "small ok"; msg.textContent = "✓ Recorded on X Layer."; }, () => { const b = document.createElement("button"); b.className = "btn small"; b.type = "button"; b.textContent = "Show the updated case"; b.onclick = () => pkCase(id); $("#evout").appendChild(b); }); }, false);
        if (live && hasReviewer(c) && window.TB_ESCROW && window.TB_ESCROW.linkFor(id, V4().cases) && (c.termsHash !== ZERO32 || window.TB_ESCROW.namedOk())) wal.insertAdjacentHTML("beforeend", `<p class="small">${window.TB_ESCROW.linkFor(id, V4().cases)}: it goes to the reviewer only if they decide, and comes back to you otherwise.</p>`);
      }
      if (role === "reviewer") {
        if (c.status === 1 && !c.volunteer && window.TB_ESCROW && window.TB_ESCROW.on()) window.TB_ESCROW.forCase(id, partyOf(c), c.termsHash).then(e => { const ok = e && e.state === 1 && e.funded === e.amount && e.amount > 0n;
          ($("#wacts") || wal).insertAdjacentHTML("beforebegin", ok ? `<div class="note ok-note">Your fee (${window.TB_ESCROW.money(e.amount)}) is locked in escrow. You are paid when you decide.</div>` : `<div class="note"><b>Your fee is not in escrow yet.</b> If you decide now, you are doing it for free. To be paid, ask the business to put it in first (<a href="#escrow/${id}">the escrow page</a>).</div>`); }).catch(() => {});
        if (c.status === 1) btn("Decide the disputed questions", "", async () => { if (!blind && RV.isReviewer(W().account(), cc) && namesFor2 !== Number(id)) { await pkCase(id, {review: true}); return; } $("#ans").innerHTML = answerForm(P, dis, window.TB_REVIEW.fields()); window.TB_REVIEW.bind($("#ans")); bindReview(P, dis, id, ev, c); }, false);
        if (c.v8 && !c.volunteer && window.TB_ESCROW && window.TB_ESCROW.on()) wal.insertAdjacentHTML("beforeend", `<p class="small">Your fee is paid through escrow. <a href="#escrow/${id}">See it, and name where you want to be paid</a>.</p>`);
        if (live && !c.v8) btn("Confirm I am taking part", "ghost", async () => { await W().send(V4().cases, enc("acknowledgeReviewer", ["uint256"], [Number(id)])); });
        if (c.status === 0) wal.insertAdjacentHTML("beforeend", `<p class="small mute">The two sides are still answering. If they disagree, the disputed questions come to you here.</p>`);
      }
      if (expired && role !== "none") btn("Close this case (the time has passed)", "ghost", async () => { await W().send(V4().cases, enc("expire", ["uint256"], [Number(id)])); });
      if (opts && opts.review) setTimeout(() => { const b = [...$("#wacts").children].find(x => /decide/i.test(x.textContent)); if (b) b.click(); }, 0);
    };
    let me0 = lc(W().account()); if (!me0 && window.ethereum) { try { me0 = lc(((await window.ethereum.request({method: "eth_accounts"})) || [])[0]); } catch (e) {} }
    await drawWallet(me0);
  }
  const answerForm = (P, only, extra, auto) => `<div class="qs">${P.questions.map((q, i) => (only && !only[i]) ? "" : auto && auto[i] ? `<div class="q"><div class="t">${i + 1}. ${esc(q.text)}</div><p class="small mute">Answered by the chain, not by you.</p></div>` : `<div class="q"><div class="t">${i + 1}. ${esc(q.text)}</div><div class="yn" data-i="${i}"><button type="button" data-v="1" aria-pressed="false">Yes</button><button type="button" data-v="0" aria-pressed="false">No</button></div></div>`).join("")}</div>${extra || ""}<div class="row"><button class="btn" id="send" type="button">${extra ? "Submit my decision" : "Send my answers"}</button></div>`;
  function collect(P, only) { const vals = {}; document.querySelectorAll("#ans .yn").forEach(g => { g.querySelectorAll("button").forEach(b => b.onclick = () => { vals[g.dataset.i] = b.dataset.v === "1"; g.querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", String((x.dataset.v === "1") === vals[g.dataset.i]))); }); }); return vals; }
  function bindAnswer(c, P, id) {
    const vals = collect(P); $("#send").onclick = async () => {
      const msg = $("#cmsg"); try {
        const me = W().account(), asFiler = c.filer.wallet.toLowerCase() === me || c.filerOp.toLowerCase() === me; if (!asFiler && !(c.decider.wallet.toLowerCase() === me || c.deciderOp.toLowerCase() === me)) throw new Error("Your wallet is not a wallet party in this case.");
        const AQ = autoOf(c, P.questions.length).all;
        if (P.questions.some((_, i) => !AQ[i] && vals[i] === undefined)) throw new Error("Answer every question.");
        const mask = P.questions.reduce((m, _, i) => m + (!AQ[i] && vals[i] ? 1n << BigInt(i) : 0n), 0n); msg.textContent = "Confirm in your wallet…";
        await W().send(V4().cases, enc("submit", ["uint256", "bool", "uint64"], [Number(id), asFiler, mask])); pkCase(id);
      } catch (e) { msg.className = "small err"; msg.textContent = (e && e.message) || String(e); }
    };
  }
  function bindReview(P, dis, id, ev, c) {
    window.TB_REVIEW.evidenceNote(document.getElementById("rv-evnote"), ev);
    const vals = collect(P, dis); $("#send").onclick = async () => {
      const msg = $("#cmsg"); try {
        const RV = window.TB_REVIEW, rd = RV.read($("#ans")); if (!rd.ok) throw new Error(rd.error);
        if (P.questions.some((_, i) => dis[i] && vals[i] === undefined)) throw new Error("Answer every disputed question.");
        const me = W().account(), decisions = P.questions.map((q, i) => dis[i] ? {n: i + 1, text: q.text, yes: !!vals[i]} : null).filter(Boolean);
        // the statement lists the evidence recorded right now (read fresh). On a retry, reuse the statement already recorded.
        const evNow = await readEvidence(id), cc2 = {reviewer: c.reviewer, filer: c.filer.wallet, filerOp: c.filerOp, decider: c.decider.wallet, deciderOp: c.deciderOp}, prior = RV.saved(CFG.chainId, V4().cases, id), priorHash = prior ? await RV.sha256Hex(prior) : null;
        const label = e => String(e.by).toLowerCase() === c.reviewer.toLowerCase() ? "Reviewer" : e.passkey ? (e.passkey === c.filer.passkey ? "Side A" : "Side B") : RV.sideOf(e.by, cc2);
        let text, hash;
        if (priorHash && evNow.some(e => String(e.by).toLowerCase() === me && e.hash.toLowerCase() === priorHash.toLowerCase())) { text = prior; hash = priorHash; }
        else { text = RV.build({caseId: id, reviewer: me, decisions, oneLine: rd.oneLine, full: rd.full, date: new Date().toISOString().slice(0, 10), evidence: {entries: evNow, digest: await RV.evidenceDigest(evNow), labelOf: label}}); hash = await RV.sha256Hex(text); }
        RV.save(CFG.chainId, V4().cases, id, text);                              // keep the statement on this device so it can be downloaded afterwards
        if (!evNow.some(e => String(e.by).toLowerCase() === me && e.hash.toLowerCase() === hash.toLowerCase())) { msg.className = "small mute"; msg.textContent = "Confirm 1 of 2 in your wallet: record your reasons…"; await W().send(V4().cases, enc("attachEvidence", ["uint256", "uint8", "bytes32", "string"], [Number(id), 255, hash, rd.oneLine])); }
        const mask = P.questions.reduce((m, _, i) => m + (dis[i] && vals[i] ? 1n << BigInt(i) : 0n), 0n); msg.className = "small mute"; msg.textContent = "Confirm 2 of 2 in your wallet: submit your decision…";
        await W().send(V4().cases, enc("review", ["uint256", "uint64"], [Number(id), mask])); pkCase(id);
      } catch (e) { console.error("review failed:", e && e.stack || e); msg.className = "small err"; msg.textContent = (e && e.message) || String(e); }
    };
  }

  window.TB_PASSKEYS = {usage: async () => deployed() ? {agreements: [...(await scan(V4().agreements, readAgreement)), ...(await legacyAgreements())], cases: [...(await scan(V4().cases, readCase)), ...(await legacyCases())]} : null, inbox, all: pkAll, join, mine: mineView, relay, agree: pkAgree,  agreement: pkAgreement, case: pkCase, legacyCase: (id, tag) => { const e = eraOf(tag) || {addr: (CFG.v4 || {}).cases, ag: V2AG()}; LEGACY = {cases: e.addr, agreements: e.ag, agTag: regTag(e.ag)}; return pkCase(id); }, legacyAgreement: (id, tag) => { const ag = tag === "v7" ? (CFG.v7 || {}).agreements : V2AG(), e = OLDER().find(o => same(o.ag, ag)) || {addr: (CFG.v4 || {}).cases}; LEGACY = {cases: e.addr, agreements: ag, agTag: tag === "v7" ? "v7" : "v2"}; return pkAgreement(id); }, canCards, canAppointments, pendingActs, fetchTerms, readAgreement, register: pkRegister, findAccount, accountKeys, myPasskey: mine, parseClaim, createPasskey, signAction, packBox};
})();
