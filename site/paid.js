// "I've been paid": a reviewer confirms they received their fee for a case. Free and off-chain: the reviewer signs a short statement (with their passkey,
// or their wallet if they use one), it is published to the public relays under a tag for that case, and every browser checks the signature against the
// reviewer's keys before showing it. It records the reviewer's own word, nothing more: LGtie cannot see a bank transfer.
(function () {
  "use strict";
  const K = window.TB_PK, CFG = window.TB_CONFIG, esc = s => String(s).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));
  const N = () => window.TB_NOSTR, P = () => window.TB_PASSKEYS, R = () => window.TB_RID;
  const isZero = a => !a || /^0x0+$/.test(String(a));
  const who = r => (r.passkey && BigInt(r.passkey) > 0n) ? "passkey account #" + BigInt(r.passkey) : String(r.wallet).toLowerCase();
  /// The exact text the reviewer signs. It names the case contract, the case, the reviewer and the fee terms, so it cannot be moved to another case.
  const statement = (cases, id, r, terms) => ["LGTIE REVIEWER PAYMENT RECEIVED", "Case: #" + id, "Case contract: " + String(cases).toLowerCase(), "Reviewer: " + who(r), "Fee terms: " + (terms || "0x" + "0".repeat(64)), "I confirm I have received my fee for this case."].join("\n");
  const digest = text => K.hex(K.keccak256(K.utf8(text)));
  const tagOf = (cases, id) => "lgtie-paid-" + String(cases).toLowerCase().slice(2, 12) + "-" + id;
  const LOCAL = (cases, id) => "lgtie.paid." + String(cases).toLowerCase() + "." + id;

  /// Checks one confirmation for this case and reviewer. A passkey reviewer's signature must come from a key the account holds now; a wallet's must recover to it.
  async function check(o, cases, id, r, terms) {
    try {
      const text = statement(cases, id, r, terms);
      if (r.passkey && BigInt(r.passkey) > 0n) { const keys = await P().accountKeys(Number(r.passkey)), d = digest(text); for (const k of keys) if (await K.verifyAssertion(o.sig, k, d)) return true; return false; }
      return R().recover(R().personalHash(text), o.sig).toLowerCase() === String(r.wallet).toLowerCase();
    } catch (e) { return false; }
  }
  /// Finds a valid confirmation for this case's current reviewer: this device first, then the relays for a few seconds. Resolves {at} or null.
  function find(cases, id, r, terms, ms = 3500) {
    return new Promise(resolve => {
      let done = false, stop = null; const finish = v => { if (done) return; done = true; try { stop && stop(); } catch (e) {} resolve(v); };
      (async () => { try { const o = JSON.parse(localStorage.getItem(LOCAL(cases, id)) || "null"); if (o && await check(o, cases, id, r, terms)) finish({at: o.at}); } catch (e) {} })();
      try { stop = N().listen(N().relaysConfigured(), {kinds: [N().KIND], "#t": [tagOf(cases, id)], limit: 10}, async ev => { try { const o = JSON.parse(ev.content); if (await check(o, cases, id, r, terms)) finish({at: o.at}); } catch (e) {} }); } catch (e) {}
      setTimeout(() => finish(null), ms);
    });
  }
  async function publish(cases, id, o) {
    try { localStorage.setItem(LOCAL(cases, id), JSON.stringify(o)); } catch (e) {}
    try {
      const n = N(), sk = crypto.getRandomValues(new Uint8Array(32)), ev = {pubkey: n.pubkeyOf(sk), created_at: Math.floor(Date.now() / 1000), kind: n.KIND, tags: [["t", tagOf(cases, id)]], content: JSON.stringify(o)};
      ev.id = await n.idOf(ev); ev.sig = await n.sign(n.unhex(ev.id), sk); return await n.publish(n.relaysConfigured(), ev);
    } catch (e) { return 0; }
  }
  /// The reviewer confirms. `info` = {credentialId} for a passkey reviewer; a wallet reviewer signs with the connected wallet.
  async function confirm(cases, id, r, terms, info) {
    const text = statement(cases, id, r, terms), at = Math.floor(Date.now() / 1000); let sig;
    if (r.passkey && BigInt(r.passkey) > 0n) sig = await window.TB_CARDS.sign(info || {}, digest(text));
    else {
      const me = (window.TB_WALLET.account() || await window.TB_WALLET.connect()).toLowerCase();
      if (me !== String(r.wallet).toLowerCase()) throw new Error("This wallet is not the reviewer's wallet for this case.");
      sig = await window.ethereum.request({method: "personal_sign", params: [K.hex(K.utf8(text)), me]});
    }
    const o = {sig, at}; if (!(await check(o, cases, id, r, terms))) throw new Error("That signature did not check out. Try again.");
    return {n: await publish(cases, id, o), at};
  }
  const when = at => new Date(at * 1000).toLocaleDateString([], {dateStyle: "medium"});
  /// Fills an element with the payment status of a case's reviewer. Text only, for case pages and cards.
  function status(el, cases, id, r, terms) {
    if (!el || isZero(r.wallet) && !(r.passkey && BigInt(r.passkey) > 0n)) return;
    el.innerHTML = `<span class="small mute">Checking whether the reviewer confirmed payment…</span>`;
    find(cases, id, r, terms).then(v => { if (el.isConnected) el.innerHTML = v ? `<span class="badge ok">Reviewer confirmed payment received</span> <span class="small mute">${esc(when(v.at))}</span>` : `<span class="small mute">Not confirmed by the reviewer yet. When they have been paid, they tap "I've been paid" on their case.</span>`; });
  }
  window.TB_PAID = {statement, confirm, find, status, check, tagOf};
})();
