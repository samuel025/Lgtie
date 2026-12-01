// The optional reviewer escrow (docs/ESCROW-DESIGN.md): #escrow/<case number> on the current case contract (TiebreakCaseV8).
// ReviewerEscrow holds a reviewer's fee until the case ends: paid to the reviewer only if THE REVIEWER IT IS BOUND TO decides; every funder gets their own share
// back in every other ending. It has no owner and takes no fee; LGtie cannot move the money. This page only reads it and sends transactions the person confirms.
(function () {
  "use strict";
  const K = window.TB_PK, CFG = window.TB_CONFIG, W = () => window.TB_WALLET, P = () => window.TB_PASSKEYS, main = document.querySelector("#main"), $ = s => main.querySelector(s);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));
  const ES = () => CFG.escrow || null, CASES = () => (ES() && ES().cases) || (CFG.v9 && CFG.v9.cases), TOKEN = () => (CFG.v9 || {}).token;
  const enc = (name, types, vals) => K.hex(K.call(name, types, vals));
  const words = h => { const x = String(h).replace(/^0x/, ""), out = []; for (let i = 0; i + 64 <= x.length; i += 64) out.push(BigInt("0x" + x.slice(i, i + 64))); return out; };
  const addrOf = n => "0x" + n.toString(16).padStart(40, "0"), ZERO = "0x" + "0".repeat(40), isZero = a => !a || /^0x0+$/.test(a), short = a => a.slice(0, 6) + "…" + a.slice(-4);
  const call = (to, data) => W().rpc("eth_call", [{to, data}, "latest"]);
  const money = n => (Number(n) / 1e6).toLocaleString(undefined, {maximumFractionDigits: 2}) + " USDT";
  const toUnits = s => { const m = /^\s*(\d{1,6})(?:\.(\d{1,6}))?\s*$/.exec(String(s)); if (!m) throw new Error("Enter an amount in dollars, for example 20 or 12.50."); return BigInt(m[1]) * 1000000n + BigInt((m[2] || "").padEnd(6, "0")); };
  const STATE = ["", "Open", "Paid to the reviewer", "Refunded"];
  const on = () => !!(ES() && ES().address && CASES());

  // ---------- reading ----------
  async function readCase(id) {
    const w = words(await call(CASES(), enc("get", ["uint256"], [id])));
    return {id, filer: {wallet: addrOf(w[1]), passkey: w[2]}, decider: {wallet: addrOf(w[3]), passkey: w[4]}, reviewer: {wallet: addrOf(w[5]), passkey: w[6]}, disputed: w[19], accepted: w[24] === 1n, volunteer: w[25] === 1n, termsHash: "0x" + w[27].toString(16).padStart(64, "0"), status: Number(w[32]), agreementId: Number(w[10])};
  }
  async function readEscrow(i) {
    const w = words(await call(ES().address, enc("get", ["uint256"], [i])));
    return {i, caseId: w[0], reviewer: {wallet: addrOf(w[1]), passkey: w[2]}, termsHash: "0x" + w[3].toString(16).padStart(64, "0"), amount: w[4], funded: w[5], payout: addrOf(w[6]), state: Number(w[7]), paidOut: w[8] === 1n};
  }
  async function outcome(i) {
    const h = String(await call(ES().address, enc("outcomeOf", ["uint256"], [i]))).replace(/^0x/, ""), w = words("0x" + h);
    const off = Number(w[1]) * 2, len = Number(BigInt("0x" + h.slice(off, off + 64))), bytes = h.slice(off + 64, off + 64 + len * 2);
    return {state: Number(w[0]), why: new TextDecoder().decode(new Uint8Array((bytes.match(/../g) || []).map(x => parseInt(x, 16))))};
  }
  const contribution = async (i, who) => words(await call(ES().address, enc("contributionOf", ["uint256", "address"], [i, who])))[0];
  async function escrowsFor(caseId) {
    const n = Number(words(await call(ES().address, enc("count", [], [])))[0]), out = [];
    for (let i = n - 1; i >= 0 && i >= n - 300; i--) { const e = await readEscrow(i); if (e.caseId === BigInt(caseId)) out.push(e); }
    return out;
  }

  async function suggestedFee(c) {
    try { let t = localStorage.getItem("lgtie.terms." + c.termsHash) || ""; if (!t && !/^0x0+$/.test(c.termsHash) && window.TB_PASSKEYS && window.TB_PASSKEYS.fetchTerms) t = await window.TB_PASSKEYS.fetchTerms(c.termsHash);   // the terms travel by themselves
      const m = /^Fee: (\d+(?:\.\d+)?) USDT/m.exec(t || ""); if (m) return m[1]; } catch (e) {}
    try { const C8 = window.TB_CARDS, all = JSON.parse(localStorage.getItem("lgtie.cards") || "{}");
      for (const C of Object.values(all)) { const d = window.TB_DEAL.parseDeal(C.d).deal; if (!d || !d.f) continue;
        const r = await W().rpc("eth_call", [{to: (CFG.v9 || CFG.v8).agreements, data: enc("anchoredAs", ["bytes32"], [C8.digestOf(C)])}, "latest"]); if (Number(BigInt(r)) === c.agreementId) return d.f; } } catch (e) {}
    return "";
  }
  // ---------- writing (each is a transaction the person confirms in their wallet) ----------
  async function approveIfNeeded(amount, say) {
    const me = W().account() || await W().connect(), allowed = words(await call(TOKEN(), enc("allowance", ["address", "address"], [me, ES().address])))[0];
    if (allowed >= amount) return;
    say("First allow the escrow contract to take " + money(amount) + " from your wallet (exactly that amount)…");
    await W().send(TOKEN(), enc("approve", ["address", "uint256"], [ES().address, amount]));
  }
  /// Simulate first, so a refusal shows the contract's own reason at once (for example "locked: …"), then send.
  async function tx(data) {
    const from = W().account() || await W().connect();
    try { await W().rpc("eth_call", [{from, to: ES().address, data}, "latest"]); }
    catch (e) { const m = /reverted:?\s*(.*)$/i.exec((e && e.message) || ""); throw new Error(m && m[1] ? "Refused: " + m[1] : ((e && e.message) || "Refused by the contract.")); }
    return W().send(ES().address, data);
  }

  // ---------- the page ----------
  const beta = () => `<div class="note"><b>Beta, unaudited.</b> This contract holds money by fixed rules: the reviewer is paid only if they decide this case; in every other ending each person who put money in gets back exactly their share. It has no owner and LGtie takes nothing and cannot move the money. It does not judge whether a decision was good. Each escrow is capped at ${money(BigInt(ES().cap || 0))}. This is how a reviewer's fee is paid on LGtie: the business puts it in, and the customer never pays.</div>`;
  let gen = 0;   // only the newest render may write to the page (it re-renders after every action)
  async function page(caseIdStr) {
    const caseId = Number(caseIdStr), my = ++gen, stale = () => my !== gen || !$("#es-body");
    if (!on()) { main.innerHTML = `<h1>Reviewer fee escrow</h1><p class="lede">An optional way to hold a reviewer's fee until the case ends. It is not switched on yet on this site. Until it is, agree the fee and pay the reviewer directly.</p>`; return; }
    if (!(caseId > 0)) { main.innerHTML = `<h1>Reviewer fee escrow</h1><p class="err">Open it from a case: <code>#escrow/&lt;case number&gt;</code>.</p>`; return; }
    main.innerHTML = `<h1>Reviewer fee escrow: case #${caseId}</h1><p class="small mute"><a href="#pk/case/${caseId}">Back to the case</a></p>${beta()}<div id="es-body"><p class="mute">Reading X Layer…</p></div>`;
    let c; try { c = await readCase(caseId); } catch (e) { if (stale()) return; $("#es-body").innerHTML = `<p class="err">That case could not be read.</p>`; return; }
    if (stale()) return;
    const list = await escrowsFor(caseId).catch(() => []), hasRv = !isZero(c.reviewer.wallet) || c.reviewer.passkey > 0n, open = c.status === 0 || c.status === 1;
    // Who is looking? This phone's passkey account (remembered by My cases) or the connected wallet. Only the business funds; the reviewer and the customer just see where it stands.
    const lc = x => String(x || "").toLowerCase(); let me = lc(W().account()), acct = 0n;
    if (!me && window.ethereum) { try { me = lc(((await window.ethereum.request({method: "eth_accounts"})) || [])[0]); } catch (e) {} }
    try { const sv = JSON.parse(localStorage.getItem("lgtie.mine") || "null"); if (sv && sv.accountId) acct = BigInt(sv.accountId); } catch (e) {}
    const isReviewer = (me && !isZero(c.reviewer.wallet) && me === lc(c.reviewer.wallet)) || (acct > 0n && c.reviewer.passkey === acct);
    let isCustomer = false;
    if (!isReviewer && c.agreementId) {
      const party = (acct > 0n && (c.filer.passkey === acct || c.decider.passkey === acct)) || (me && [c.filer.wallet, c.decider.wallet].some(x => !isZero(x) && lc(x) === me));
      if (party && window.TB_PASSKEYS && window.TB_PASSKEYS.readAgreement) { try { const ag = await window.TB_PASSKEYS.readAgreement(c.agreementId); isCustomer = !((acct > 0n && ag.proposer.passkey === acct) || (me && !isZero(ag.proposer.wallet) && lc(ag.proposer.wallet) === me)); } catch (e) {} }
    }
    const role = isReviewer ? "reviewer" : isCustomer ? "customer" : "business";
    if (stale()) return;
    if (role !== "business") { const h = main.querySelector("h1"); if (h) h.textContent = role === "reviewer" ? `Your fee for case #${caseId}` : `The reviewer's fee for case #${caseId}`; }
    const who = r => r.passkey > 0n ? "passkey account #" + r.passkey : short(r.wallet);
    const cards = await Promise.all(list.map(async e => {
      const o = e.state === 1 ? await outcome(e.i).catch(() => ({state: 1, why: ""})) : {state: e.state, why: ""}, pct = e.amount ? Number(e.funded * 100n / e.amount) : 0;
      // one button per ending: release the fee to the reviewer, or give it back to the business (each settles first)
      const next = e.state !== 1 || o.state === 1 ? "" : o.state === 2 && !isZero(e.payout) ? `<button class="btn small" data-es="release" data-i="${e.i}" type="button">Release ${money(e.funded)} to the reviewer</button>`
        : o.state === 3 && role === "business" ? `<button class="btn small" data-es="return" data-i="${e.i}" type="button">Take the fee back (${esc(o.why)})</button>`
        : `<button class="btn small ghost" data-es="settle" data-i="${e.i}" type="button">Settle: ${esc(o.why)}</button>${o.state === 2 ? ` <span class="small mute">The reviewer still has to name where to be paid.</span>` : ""}`;
      const pay = e.state === 2 && !e.paidOut ? (isZero(e.payout) ? `<p class="small">The reviewer has not named where to be paid yet. They do it below.</p>` : `<button class="btn small" data-es="pay" data-i="${e.i}" type="button">Send ${money(e.funded)} to ${short(e.payout)}</button>`) : "";
      return `<div class="card escard" data-i="${e.i}"><p style="margin:0 0 6px"><b>Escrow #${e.i}</b> <span class="badge ${e.state === 2 ? "ok" : e.state === 3 ? "warn" : ""}">${STATE[e.state]}${e.paidOut ? " · sent" : ""}</span></p>
        <p class="small">Fee <b>${money(e.amount)}</b> for ${esc(who(e.reviewer))} · funded <b>${money(e.funded)}</b> (${pct}%)${e.funded === e.amount && e.state === 1 ? ` <span class="badge ok">fully funded</span>` : ""}</p>
        <div class="esbar"><span style="width:${Math.min(100, pct)}%"></span></div>
        <p class="small mute">${/^0x0+$/.test(e.termsHash) ? "Bound to the reviewer named in the agreement." : `Bound to the appointment with terms fingerprint <code>${e.termsHash.slice(0, 14)}…</code>.`} Paid at ${isZero(e.payout) ? "an address the reviewer has not named yet" : `<code>${short(e.payout)}</code>`}.${e.state === 1 ? ` Now: ${esc(o.why)}.` : ""}</p>
        <div class="row">${e.state === 1 && open && role === "business" ? `<input type="text" class="es-amt" placeholder="Amount, e.g. 10" style="max-width:160px"><button class="btn small" data-es="fund" data-i="${e.i}" type="button">Put money in</button><button class="btn small ghost" data-es="withdraw" data-i="${e.i}" type="button">Take my share back</button>` : ""}${next}${pay}${e.state === 3 && role === "business" ? `<button class="btn small" data-es="refund" data-i="${e.i}" type="button">Get my refund</button>` : ""}</div>
        ${e.state !== 3 && !e.paidOut && (role === "reviewer" || (role === "business" && isZero(e.payout))) ? `<details${role === "reviewer" ? " open" : ""}><summary class="small">${role === "reviewer" ? "Where should your fee be paid?" : "I am the reviewer: where should I be paid?"}</summary><div class="row"><input type="text" class="es-to" placeholder="0x… the address to be paid at" style="min-width:280px"><button class="btn small ghost" data-es="payout" data-i="${e.i}" data-pk="${e.reviewer.passkey}" data-wallet="${e.reviewer.wallet}" type="button">${e.reviewer.passkey > 0n ? "Sign with my passkey" : "Set with my wallet"}</button></div><p class="small mute">${e.reviewer.passkey > 0n ? "You sign it with your passkey; anyone with a wallet can submit it. Any address works, for example an exchange deposit address or a friend's wallet." : "Your wallet is used by default; you can name another address."}</p></details>` : ""}
        <p class="small es-msg"></p></div>`;
    }));
    const noTerms = /^0x0+$/.test(c.termsHash);
    const createForm0 = noTerms && !namedOk() && hasRv && open ? `<p class="small">This reviewer has no fee terms recorded on the case, and the escrow contract on this site cannot hold a fee for them yet. Pay them directly.</p>` : hasRv && open && !(c.accepted && c.volunteer) && !list.some(e => e.state === 1 && e.reviewer.wallet.toLowerCase() === c.reviewer.wallet.toLowerCase() && e.reviewer.passkey === c.reviewer.passkey && e.termsHash.toLowerCase() === c.termsHash.toLowerCase()) ? `<div class="card"><h3 style="margin-top:0">Hold the reviewer's fee in escrow (for the business)</h3><p class="small">For the reviewer: ${esc(who(c.reviewer))}${/^0x0+$/.test(c.termsHash) ? ", named in your agreement (agree the amount with them first; the amount you set here is the fee everyone sees)" : c.accepted ? " (accepted)" : ""}. If the reviewer changes before they accept, the escrow refunds everyone. The business puts the fee in with its wallet. If the reviewer decides, it goes to them; if not, the business gets it back.</p>
      <div class="row"><input type="text" id="es-new" inputmode="decimal" placeholder="Fee in USDT, e.g. 20" style="max-width:200px"><button class="btn" id="es-create" type="button">Put the fee in escrow</button><span id="es-cmsg" class="small"></span></div><p class="small mute">Your wallet asks you to confirm three times: create the escrow, allow exactly this amount, and put it in.</p></div>`
      : !hasRv ? `<p class="small">No reviewer is proposed on this case yet. Propose one first; an escrow is bound to one appointment.</p>` : !open ? "" : `<p class="small">The reviewer volunteered, so there is no fee to hold.</p>`;
    const createForm = role === "business" ? createForm0
      : role === "reviewer" ? `${list.length ? "" : `<p class="small">The business has not put your fee in escrow yet. Once it is locked, you can accept the appointment, and you are paid when you decide.</p>`}<p class="small mute">You can also do it for free: choose <i>Do it for free</i> when you accept on <a href="#mine">My cases</a>. Any fee already put in then goes back to the business.</p>`
      : `<p class="small">The business pays the reviewer's fee through this escrow. You pay nothing.</p>`;
    if (stale()) return;
    $("#es-body").innerHTML = `<div id="es-pend"></div>` + (cards.length ? cards.join("") : `<p class="small mute">No escrow for this case yet.</p>`) + createForm;
    if (window.TB_PASSKEYS && window.TB_PASSKEYS.pendingActs && list.length) { const ids = new Set(list.map(e => BigInt(e.i))); window.TB_PASSKEYS.pendingActs($("#es-pend"), [ES().address], o => o.to.toLowerCase() === ES().address.toLowerCase() && ids.has(BigInt("0x" + o.data.slice(10, 74))), () => page(caseIdStr)); }
    const reload = () => page(caseIdStr);
    if ($("#es-new") && !$("#es-new").value) suggestedFee(c).then(f => { if (f && $("#es-new") && !$("#es-new").value) $("#es-new").value = f; });
    if ($("#es-create")) $("#es-create").onclick = async () => { const m = $("#es-cmsg"), say = t => { m.className = "small mute"; m.textContent = t; }; $("#es-create").disabled = true;
      try { const amt = toUnits($("#es-new").value); if (amt > BigInt(ES().cap || 0)) throw new Error("That is above the cap of " + money(BigInt(ES().cap || 0)) + ".");
        await W().connect(); say("Step 1 of 3: confirm creating the escrow…"); const rc = await tx(enc("create", ["uint256", "uint256"], [caseId, amt]));
        const lg = rc.logs.find(l => l.address.toLowerCase() === ES().address.toLowerCase() && l.topics.length > 1); if (!lg) { reload(); return; }
        const i = Number(BigInt(lg.topics[1])); await approveIfNeeded(amt, t => say("Step 2 of 3: " + t)); say("Step 3 of 3: confirm putting it in…");
        await tx(enc("fund", ["uint256", "uint256"], [i, amt])); reload();
      } catch (e) { m.className = "small err"; m.textContent = (e && e.message) || String(e); $("#es-create").disabled = false; } };
    main.querySelectorAll("[data-es]").forEach(b => b.onclick = async () => {
      const card = b.closest(".escard"), m = card.querySelector(".es-msg"), i = Number(b.dataset.i), say = t => { m.className = "small es-msg mute"; m.textContent = t; };
      try {
        const act = b.dataset.es;
        if (act === "payout" && BigInt(b.dataset.pk || "0") > 0n) {
          const to = card.querySelector(".es-to").value.trim(); if (!/^0x[0-9a-fA-F]{40}$/.test(to) || isZero(to)) throw new Error("Enter the address to be paid at (0x…).");
          say("Find your account with your passkey…"); const me = await P().findAccount();
          if (BigInt(me.accountId || 0) !== BigInt(b.dataset.pk)) throw new Error("This passkey is not the reviewer's account (#" + b.dataset.pk + ").");
          const payload = K.keccak256(K.encode(["string", "uint256", "address"], ["ESCROW_PAYOUT", i, to])), sig = await P().signAction({accountId: me.accountId, consumer: ES().address, payloadHash: payload, credentialId: me.credentialId});
          m.className = "small es-msg"; m.innerHTML = P().packBox(ES().address, enc("setPayoutSigned", ["uint256", "address", K.SIGAUTH], [i, to, sig]), "Pay the reviewer's fee for escrow #" + i + " at " + short(to), null);
          const cp = m.querySelector("#cplink"); if (cp) cp.onclick = async e => { try { await navigator.clipboard.writeText(cp.dataset.link); e.target.textContent = "Copied"; } catch (x) {} };
          return;
        }
        await W().connect(); say("Confirm in your wallet…");
        if (act === "fund") { const amt = toUnits(card.querySelector(".es-amt").value); await approveIfNeeded(amt, say); say("Now confirm putting it in…"); await tx(enc("fund", ["uint256", "uint256"], [i, amt])); }
        if (act === "withdraw") await tx(enc("withdraw", ["uint256"], [i]));
        if (act === "settle") await tx(enc("settle", ["uint256"], [i]));
        if (act === "release") { say("Step 1 of 2: confirm settling it…"); await tx(enc("settle", ["uint256"], [i])); say("Step 2 of 2: confirm sending the fee…"); await tx(enc("payReviewer", ["uint256"], [i])); }
        if (act === "return") { const me = W().account(); say("Step 1 of 2: confirm settling it…"); await tx(enc("settle", ["uint256"], [i])); if ((await contribution(i, me)) === 0n) throw new Error("Settled. This wallet put nothing in, so there is nothing to take back."); say("Step 2 of 2: confirm taking it back…"); await tx(enc("refund", ["uint256", "address"], [i, me])); }
        if (act === "pay") await tx(enc("payReviewer", ["uint256"], [i]));
        if (act === "refund") { const me = W().account(); if ((await contribution(i, me)) === 0n) throw new Error("This wallet has nothing to get back from this escrow."); await tx(enc("refund", ["uint256", "address"], [i, me])); }
        if (act === "payout") { const to = card.querySelector(".es-to").value.trim(); if (!/^0x[0-9a-fA-F]{40}$/.test(to)) throw new Error("Enter the address to be paid at (0x…)."); await tx(enc("setPayout", ["uint256", "address"], [i, to])); }
        reload();
      } catch (e) { m.className = "small es-msg err"; m.textContent = (e && e.message) || String(e); }
    });
  }
  /// A one-line link for the case screens: shown only on cases of the contract the escrow is bound to.
  /// The first deployment needed fee terms on the case, so it could not serve a reviewer named in the agreement; version 2 can.
  const namedOk = () => on() && Number(ES().v || 1) >= 2;
  const linkFor = (caseId, contract) => on() && contract && contract.toLowerCase() === CASES().toLowerCase() ? `<a class="small" href="#escrow/${caseId}">Put the reviewer's fee in escrow</a>` : "";
  /// The escrow that pays this reviewer on this case, if any: the best one bound to the current reviewer and fee terms. {amount, funded, state, paidOut, i} or null.
  async function forCase(caseId, reviewer, termsHash) {
    if (!on()) return null;
    const r = {wallet: String(reviewer.wallet || ZERO).toLowerCase(), passkey: BigInt(reviewer.passkey || 0)}, t = String(termsHash || "0x" + "0".repeat(64)).toLowerCase();
    const all = (await escrowsFor(caseId).catch(() => [])).filter(e => e.reviewer.wallet.toLowerCase() === r.wallet && e.reviewer.passkey === r.passkey && e.termsHash.toLowerCase() === t);
    if (!all.length) return null;
    return all.find(e => e.state === 2) || all.find(e => e.state === 1 && e.funded === e.amount) || all.find(e => e.state === 1) || all[0];
  }
  /// One line about the reviewer's fee for a case, for case pages and cards.
  async function feeLine(el, caseId, reviewer, termsHash, volunteer) {
    if (!el) return; if (volunteer) { el.innerHTML = `<span class="small">The reviewer volunteered: no fee.</span>`; return; }
    if (!on()) { el.innerHTML = ""; return; }
    el.innerHTML = `<span class="small mute">Checking the reviewer's fee…</span>`;
    const e = await forCase(caseId, reviewer, termsHash).catch(() => null); if (!el.isConnected) return;
    el.innerHTML = !e ? `<span class="small">The business has not put the reviewer's fee in escrow yet.</span>`
      : e.state === 2 ? `<span class="badge ok">Fee paid to the reviewer</span> <span class="small mute">${money(e.funded)}</span>`
      : e.state === 3 ? `<span class="small">The fee was returned to the business.</span>`
      : e.funded === e.amount ? `<span class="badge ok">Fee locked in escrow</span> <span class="small mute">${money(e.amount)}, paid to the reviewer only if they decide</span> · <a class="small" href="#escrow/${caseId}">open the escrow</a>`
      : `<span class="small">The business has put in ${money(e.funded)} of the ${money(e.amount)} fee.</span>`;
  }
  window.TB_ESCROW = {page, on, namedOk, linkFor, readEscrow, outcome, forCase, feeLine, money};
})();
