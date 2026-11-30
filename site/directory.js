// The reviewer directory (docs/REVIEWER-DIRECTORY.md, Wave 1). A place to FIND a reviewer, built on evidence and never on scores:
//   * what a reviewer says about themselves (signed profile, shown as their own statement, with the date availability was last confirmed);
//   * what the chain shows about their work (counts with denominators; a percentage only after five different parties);
//   * conflict information: what they declared, and what the chain shows about their past cases with the people choosing them.
// A listing is a choice the reviewer signs. LGtie does not check or endorse anyone, takes no cut, and never touches the reviewer's fee: it is paid directly.
// The pure statistics work in Node (module.exports); the page needs the browser.
(function () {
  "use strict";
  const isNode = typeof module !== "undefined" && module.exports;
  const MIN_PARTIES_FOR_PERCENT = 5;
  const zero = a => !a || /^0x0*$/i.test(String(a));

  // ---------- pure: statistics from cases ----------
  /// A case, in one shape whatever contract it came from: {reviewer, status (0 answering, 1 awaiting the reviewer, 2 decided, 3 expired), hadDispute, acked, parties: [key], business: key|null}.
  /// A reviewer's work is counted only where the sides actually disagreed (hadDispute): where they agreed, nobody needed a reviewer.
  function computeStats(cases, addr) {
    const a = String(addr).toLowerCase(), mine = cases.filter(c => c.reviewer && String(c.reviewer).toLowerCase() === a);
    const asked = mine.filter(c => c.hadDispute), decided = asked.filter(c => c.status === 2).length, missed = asked.filter(c => c.status === 3).length, acked = asked.filter(c => c.acked).length;
    const active = mine.filter(c => c.status === 0 || c.status === 1).length, parties = new Set(), biz = new Map();
    mine.forEach(c => { (c.parties || []).forEach(k => parties.add(k)); if (c.business) biz.set(c.business, (biz.get(c.business) || 0) + 1); });
    const bizCases = [...biz.values()].reduce((x, y) => x + y, 0), top = [...biz.values()].sort((x, y) => y - x)[0] || 0;
    const enough = parties.size >= MIN_PARTIES_FOR_PERCENT;
    return {named: mine.length, asked: asked.length, decided, missed, acked, active, parties: parties.size, businesses: biz.size, topCount: top, bizCases, topShare: bizCases ? top / bizCases : 0,
      deadlinePct: enough && decided + missed ? Math.round(100 * decided / (decided + missed)) : null, acceptPct: enough && asked.length ? Math.round(100 * acked / asked.length) : null, enough};
  }
  /// How many cases this reviewer already had where one of these people was a party: shown when someone proposes them.
  const priorWith = (cases, addr, keys) => { const a = String(addr).toLowerCase(), want = new Set(keys); return cases.filter(c => c.reviewer && String(c.reviewer).toLowerCase() === a && (c.parties || []).some(k => want.has(k))).length; };
  const partyKey = p => (p && p.wallet && !zero(p.wallet)) ? String(p.wallet).toLowerCase() : (p && p.passkey && BigInt(p.passkey) !== 0n) ? "pk:" + p.passkey : null;
  /// From a wallet-era case (strings) and a passkey-era case ({wallet, passkey} sides).
  function fromWalletCase(c) { const parties = [c.filer, c.decider].filter(x => !zero(x)).map(x => x.toLowerCase()); return {reviewer: c.reviewer, status: c.status, hadDispute: c.disputed !== 0n, acked: false, parties, business: zero(c.decider) ? null : c.decider.toLowerCase()}; }
  function fromPasskeyCase(c) {
    const f = partyKey(c.filer), d = partyKey(c.decider), wallets = [f, d].filter(k => k && !k.startsWith("pk:"));
    const rv = (c.reviewerPasskey || 0n) > 0n ? "pk:" + c.reviewerPasskey : c.reviewer;   // TiebreakCaseV8: a reviewer can be a passkey account
    return {reviewer: rv, status: c.status, hadDispute: c.disputed !== 0n, acked: !!c.reviewerAcked, parties: [f, d].filter(Boolean), business: wallets.length === 1 ? wallets[0] : null};
  }
  const api = {computeStats, priorWith, partyKey, fromWalletCase, fromPasskeyCase, MIN_PARTIES_FOR_PERCENT};
  if (isNode) { module.exports = api; return; }

  // ---------- the browser ----------
  const main = document.querySelector("#main"), $ = s => document.querySelector(s);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));
  const R = () => window.TB_RID, short = a => a.slice(0, 6) + "…" + a.slice(-4);

  let chainCache = null;
  /// Every case on every contract this site knows, in one shape. Read once per page load.
  function loadCases() {
    if (!chainCache) chainCache = (async () => {
      const out = [];
      try { const sc = await window.TB_CASES.scanCases(200); sc.cases.forEach(c => out.push(fromWalletCase(c))); } catch (e) {}
      try { const u = await window.TB_PASSKEYS.usage(); if (u) u.cases.forEach(c => out.push(fromPasskeyCase(c))); } catch (e) {}
      return out;
    })();
    return chainCache;
  }
  /// Profiles that reviewers listed on the public relays (each is a signed choice to be listed), newest per address. Resolves after a few seconds.
  const keysOf = id => window.TB_PASSKEYS.accountKeys(Number(id));
  /// The identity a listing is known by: the wallet address, or pk:<account> for a reviewer who signs with a passkey.
  const keyOf = p => R().idKey(p);
  function fetchListings({ms = 4500, relays} = {}) {
    return new Promise(resolve => {
      const best = new Map(); let done = false, stop = null, reached = false, pending = 0, closing = false;
      const finish = () => { if (done) return; done = true; try { stop && stop(); } catch (e) {} resolve({list: [...best.values()].map(x => x.profile), reached}); };
      try {
        const N = window.TB_NOSTR; stop = N.listen(relays || N.relaysConfigured(), {kinds: [N.KIND], "#t": [R().DIRECTORY_TAG], limit: 300}, async ev => {
          reached = true; pending++;
          try { const r = await R().parseAny(JSON.parse(ev.content).code, keysOf); if (r.ok && r.profile.listed) { const k = keyOf(r.profile), cur = best.get(k); if (!cur || ev.created_at > cur.at) best.set(k, {at: ev.created_at, profile: r.profile}); } } catch (e) {}
          pending--; if (closing && !pending) finish();
        }, st => { if (st && st.open > 0) reached = true; });
      } catch (e) {}
      setTimeout(() => { closing = true; if (!pending) finish(); else setTimeout(finish, 4000); }, ms);   // wait briefly for passkey profiles still being checked against the chain
    });
  }

  // ---------- one listing ----------
  const pct = (n, of) => of ? `${n} of ${of}` : "0";
  function statsHtml(st) {
    if (st === undefined) return `<p class="small mute">Record from the chain: reading…</p>`;
    if (!st || !st.named) return `<p class="small mute">Record from the chain: no cases yet. That is not a mark against them, only that they have not been named on a case.</p>`;
    const lines = [`named on <b>${st.named}</b> case${st.named === 1 ? "" : "s"}`, `asked to decide <b>${st.asked}</b> (the sides disagreed)`, `decided <b>${st.decided}</b>`, `no decision in time <b>${st.missed}</b>`, `open now <b>${st.active}</b>`, `<b>${st.parties}</b> different part${st.parties === 1 ? "y" : "ies"}`];
    const pcs = st.enough ? [st.deadlinePct !== null ? `decided before the deadline in ${st.deadlinePct}% of ${st.decided + st.missed} (${pct(st.decided, st.decided + st.missed)})` : "", st.acceptPct !== null ? `acknowledged ${st.acceptPct}% of ${st.asked}` : ""].filter(Boolean).join(" · ")
      : `Percentages appear once there are ${MIN_PARTIES_FOR_PERCENT} different parties; with fewer they would mislead.`;
    const conc = st.bizCases ? `<br>Independence: the most frequent wallet party was in <b>${Math.round(100 * st.topShare)}%</b> of the ${st.bizCases} cases that have one (${st.topCount}), across <b>${st.businesses}</b> wallet part${st.businesses === 1 ? "y" : "ies"}. A high share is a reason to ask questions, not proof of bias.` : "";
    return `<p class="small"><b>Record from the chain</b> (read live, latest 200 cases per contract): ${lines.join(" · ")}.<br>${pcs}${conc}</p>`;
  }
  /// One reviewer as a compact tile: who, whether available, what they judge, the fee, two numbers from the chain. The rest is behind "Details".
  function listingHtml(p, st, mode, walletOnly) {
    const av = R().availability(p), avBadge = av.state === "available" ? `<span class="badge ok">available</span>` : av.state === "unavailable" ? `<span class="badge warn">not available now</span>` : av.state === "stale" ? `<span class="badge">not confirmed lately</span>` : "";
    const specs = p.specialty ? p.specialty.split(",").map(x => x.trim()).filter(Boolean) : [], spec = specs.slice(0, 3).map(x => `<span class="badge">${esc(x)}</span>`).join(" ") + (specs.length > 3 ? ` <span class="small mute">+${specs.length - 3} more</span>` : "");
    const arr = (p.arrangements || "").split(",").filter(Boolean).map(x => R().ARR_LABEL[x]).filter(Boolean), fee = [p.fee && esc(p.fee), arr.length && arr.join("; ")].filter(Boolean).join(" · ");
    const chips = st === undefined ? `<span class="small mute">reading record…</span>` : st && st.named ? `<span class="chip"><b>${st.decided}</b> decided</span><span class="chip"><b>${st.named}</b> case${st.named === 1 ? "" : "s"}</span>${st.missed ? `<span class="chip warnchip"><b>${st.missed}</b> missed</span>` : ""}` : `<span class="small mute">no cases yet</span>`;
    return `<div class="card dircard" data-addr="${keyOf(p)}">
      <div class="dc-head"><div class="dc-name">${R().nameHtml(p)}</div><div>${avBadge}${p.passkey ? ` <span class="badge">passkey · no wallet</span>` : ""}</div></div>
      ${spec ? `<div class="dc-specs">${spec}</div>` : ""}
      ${fee ? `<p class="small dc-fee">Fee: <b>${fee}</b></p>` : ""}
      <div class="dc-chips">${chips}</div>
      <details class="dc-more"><summary class="small">Details and record</summary>
        ${R().detailsHtml(p)}
        <p class="small">Disclosed relationships: <b>${esc(p.disclosure)}</b> <span class="mute">(their own statement; LGtie cannot check it)</span></p>
        <p class="small">Signed with ${p.passkey ? `passkey account <b>#${esc(p.passkey)}</b> <span class="badge">no wallet needed</span>` : `<code>${short(p.address)}</code>`} · public page ${R().link(p.url)}</p>
        ${statsHtml(st)}</details>
      <div class="dc-foot"><span class="small mute">self-listed · not checked by LGtie</span> <a class="small" href="#reviewer/${p.passkey ? "pk" + p.passkey : p.address}">full record</a>
      ${mode === "pick" ? (p.passkey && walletOnly ? `<span class="small mute">Passkey reviewers can be appointed once a dispute starts, not named in an agreement.</span>` : `<button class="btn small" data-choose="${keyOf(p)}" type="button">Choose</button>`) : ""}</div></div>`;
  }
  const availRank = p => { const a = R().availability(p); return a.state === "available" ? 0 : a.state === "none" || a.state === "stale" ? 1 : 2; };
  /// Filter by what people ask for; sort by availability then experience (decided cases), never by a rating.
  function arrange(list, stats, f) {
    return list.filter(p => (!f.text || (p.specialty + " " + p.name + " " + p.role + " " + p.regions).toLowerCase().includes(f.text.toLowerCase())) && (!f.avail || R().availability(p).state === "available") && (!f.arr || (p.arrangements || "").split(",").includes(f.arr)))
      .sort((x, y) => availRank(x) - availRank(y) || ((stats.get(keyOf(y)) || {}).decided || 0) - ((stats.get(keyOf(x)) || {}).decided || 0) || x.name.localeCompare(y.name));
  }
  const controls = () => `<div class="dirbar"><label class="field"><span>Search specialties, names, regions</span><input id="dr-q" type="text" placeholder="For example: freelance, electronics"></label>
    <label class="field"><span>How the fee is paid</span><select id="dr-arr"><option value="">Any</option><option value="split">Split between the two sides</option><option value="sponsored">Paid by the business</option><option value="volunteer">Volunteer (free)</option></select></label>
    <label class="check"><input type="checkbox" id="dr-av"> <span>Available now</span></label></div>`;

  // ---------- the page: #directory ----------
  async function page() {
    main.innerHTML = `<div class="row" style="justify-content:space-between;align-items:flex-end"><h1 style="margin-bottom:0">Find a reviewer</h1><a class="btn" href="#dr-join" id="dr-top">Become a reviewer</a></div>
      <p class="lede">The neutral person both sides accept to decide only the questions they answered differently. Anyone can list themselves. <b>Nobody is checked or endorsed by LGtie.</b></p>
      ${controls()}<div id="dr-list"><p class="mute">Looking for listed reviewers on the public relays…</p></div>
      <div class="note"><b>Paying a reviewer.</b> A reviewer's fee is agreed and paid directly between you and them. LGtie takes no cut, never holds the money and cannot make anyone pay, so agree it first: split between the two sides, paid by the business, or free. Do not pay anyone before they confirm they will take the case. Both sides must accept whoever is chosen, and either can say no.</div>
      <div class="card" id="dr-join"><h3 style="margin-top:0">Become a reviewer</h3><p class="small">List yourself so people can find and choose you. You write a short profile and sign it, which proves it is yours. Nothing is paid to LGtie, and nobody checks or endorses you.</p>
        <div class="row"><a class="btn" href="#reviewer/passkey">With a passkey (no wallet)</a><button class="btn ghost" id="dr-wallet" type="button">With a wallet</button><span id="dr-wmsg" class="small"></span></div></div>
      <p class="small mute"><a href="#reviewer">Activity record of every reviewer</a></p>`;
    $("#dr-top").onclick = e => { e.preventDefault(); $("#dr-join").scrollIntoView({behavior: "smooth"}); };
    $("#dr-wallet").onclick = async () => { const m = $("#dr-wmsg"); try { if (!window.ethereum) { m.className = "small err"; m.textContent = "No wallet found in this browser. Use a passkey instead, or open this page in a wallet browser."; return; } const a = await window.ethereum.request({method: "eth_requestAccounts"}); if (a && a[0]) location.hash = "#reviewer/" + a[0]; } catch (e) { m.className = "small err"; m.textContent = (e && e.message) || "The wallet did not connect."; } };
    const {list, reached} = await fetchListings(), stats = new Map();   // listings first; the chain record fills in when the cases have been read
    if (!$("#dr-list") || !$("#dr-q")) return;   // the person left this page while the listings were loading
    const f = {text: "", avail: false, arr: ""}, draw = () => {
      const shown = arrange(list, stats, f);
      $("#dr-list").innerHTML = shown.length ? `<p class="small mute">${shown.length} reviewer${shown.length === 1 ? "" : "s"}${shown.length !== list.length ? " of " + list.length : ""}. Sorted by availability, then by cases decided.</p><div class="dirgrid">` + shown.map(p => listingHtml(p, stats.get(keyOf(p)), "view")).join("") + "</div>" : `<div class="card"><p>${list.length ? "No listed reviewer matches. Loosen the filters." : reached ? "Nobody has listed themselves yet." : "Could not reach the public relays, so listings cannot be shown right now. Try again in a moment."}</p></div>`;
    };
    $("#dr-q").oninput = e => { f.text = e.target.value.trim(); draw(); }; $("#dr-av").onchange = e => { f.avail = e.target.checked; draw(); }; $("#dr-arr").onchange = e => { f.arr = e.target.value; draw(); }; draw();
    loadCases().then(cases => { list.forEach(p => stats.set(keyOf(p), computeStats(cases, keyOf(p)))); if ($("#dr-list")) draw(); });
  }

  // ---------- the picker: a window other screens open to fill in a reviewer's address ----------
  async function pick(onPick, opts = {}) {
    const walletOnly = !!opts.walletOnly;
    const bg = document.createElement("div"); bg.className = "modalbg"; bg.setAttribute("role", "dialog"); bg.setAttribute("aria-label", "Choose a reviewer");
    bg.innerHTML = `<div class="modal"><div class="row" style="justify-content:space-between"><h2 style="margin:0">Choose a reviewer</h2><button class="btn small ghost" data-close type="button">Close</button></div>
      <p class="small mute">Self-listed, not checked by LGtie. The reviewer's fee is paid directly between you and them. The other side still has to accept whoever you choose.</p>${controls()}<div id="dr-list"><p class="mute">Looking for listed reviewers…</p></div></div>`;
    document.body.appendChild(bg); const close = () => bg.remove(); bg.querySelector("[data-close]").onclick = close; bg.onclick = e => { if (e.target === bg) close(); };
    const onKey = e => { if (e.key === "Escape") { close(); document.removeEventListener("keydown", onKey); } }; document.addEventListener("keydown", onKey);
    const {list, reached} = await fetchListings(); if (!bg.isConnected) return;
    const stats = new Map(), f = {text: "", avail: false, arr: ""}, root = bg.querySelector(".modal");
    const draw = () => { const shown = arrange(list, stats, f), box = root.querySelector("#dr-list");
      box.innerHTML = shown.length ? shown.map(p => listingHtml(p, stats.get(keyOf(p)), "pick", walletOnly)).join("") : `<div class="card"><p>${list.length ? "No listed reviewer matches." : reached ? "Nobody has listed themselves yet." : "Could not reach the public relays."}</p></div>`;
      box.querySelectorAll("[data-choose]").forEach(b => b.onclick = () => { const p = list.find(x => keyOf(x) === b.dataset.choose); close(); onPick(p.passkey ? "#" + p.passkey : p.address, p); }); };
    root.querySelector("#dr-q").oninput = e => { f.text = e.target.value.trim(); draw(); }; root.querySelector("#dr-av").onchange = e => { f.avail = e.target.checked; draw(); }; root.querySelector("#dr-arr").onchange = e => { f.arr = e.target.value; draw(); }; draw();
    loadCases().then(cases => { list.forEach(p => stats.set(keyOf(p), computeStats(cases, keyOf(p)))); if (bg.isConnected) draw(); });
  }
  /// A "Choose from the directory" button next to a reviewer-address input.
  const pickButton = (inputSel, walletOnly, label) => `<button class="btn small ghost" type="button" data-dirpick="${esc(inputSel)}"${walletOnly ? ' data-walletonly="1"' : ""}>${esc(label || "Choose from the directory")}</button>`;
  /// The one way every form asks for a reviewer: choose from the directory first and see them by name; typing an address is the exception, folded away.
  /// `whoId` is where the chosen person is shown. Call mountReviewerField(id, whoId) after the HTML is on the page; it returns the identity getter.
  const reviewerField = (id, {walletOnly = false, label = "Neutral reviewer", optional = false, whoId} = {}) => `<div class="field rvfield"><span>${esc(label)}${optional ? " (optional)" : ""}</span>
      <div id="${esc(whoId || id + "-who")}" class="rvwho small" aria-live="polite"></div>
      <div class="row">${pickButton("#" + id, walletOnly, "Choose a reviewer")}${optional ? `<span class="small mute">or leave it: you choose one together if you ever disagree</span>` : ""}</div>
      <details class="rvaddr"><summary class="small">Enter their ${walletOnly ? "address" : "address or account number"} instead</summary><input id="${esc(id)}" type="text" autocomplete="off" placeholder="${walletOnly ? "0x…" : "0x… or an account number such as 12"}"></details></div>`;
  const mountReviewerField = (id, whoId, root) => { const r = root || document, i = r.querySelector("#" + id), o = r.querySelector("#" + (whoId || id + "-who")); return i && o && window.TB_RID ? window.TB_RID.autoIdentity(i, o) : () => ({line: ""}); };
  document.addEventListener("click", e => { const b = e.target.closest && e.target.closest("[data-dirpick]"); if (!b) return; e.preventDefault(); pick((addr, p) => { const inp = document.querySelector(b.dataset.dirpick); if (inp) { inp.value = addr; inp.dispatchEvent(new Event("input", {bubbles: true})); inp.dispatchEvent(new Event("change", {bubbles: true})); } }, {walletOnly: b.dataset.walletonly === "1"}); });
  /// For the screen where someone proposes a reviewer: what they said, and what the chain shows about this reviewer and the people involved.
  async function appointmentInfo(addr, partyKeys) {
    const isPk = String(addr).startsWith("pk:"), label = isPk ? "passkey account #" + addr.slice(3) : "<code>" + short(addr) + "</code>";
    const [p, cases] = await Promise.all([isPk ? R().lookupPk(addr.slice(3)) : R().lookup(addr), loadCases()]), prior = priorWith(cases, addr, partyKeys || []), st = computeStats(cases, addr);
    const conflict = prior ? `<p class="small"><span class="badge warn">chain shows ${prior} earlier case${prior === 1 ? "" : "s"}</span> where this reviewer was named and one of the two sides was a party. Ask whether that is a problem.</p>` : `<p class="small mute">The chain shows no earlier case where this reviewer was named and one of you was a party. That is not a complete conflict check.</p>`;
    return `<div class="card"><p class="small" style="margin:0 0 6px"><b>About ${label}</b></p>${p ? `<p style="margin:0 0 4px">${R().nameHtml(p)} ${p.listed ? `<span class="badge warn">self-listed · not checked by LGtie</span>` : `<span class="badge ok">identity signed by ${p.passkey ? "this passkey account" : "this wallet"}</span>`}</p>${p.fee ? `<p class="small">Fee: <b>${esc(p.fee)}</b></p>` : ""}${R().detailsHtml(p)}<p class="small">Disclosed relationships: <b>${esc(p.disclosure || "none stated")}</b> <span class="mute">(their own statement)</span></p>` : `<p class="small"><span class="badge warn">${isPk ? "account number only" : "address only"}</span> No signed identity found.</p>`}${conflict}${statsHtml(st)}
      <p class="small mute"><b>Fee.</b> Agree who pays and how before the reviewer starts: split between you, paid by the business, or free. It is paid directly to them. LGtie cannot enforce it, and the reviewer should confirm they are taking the case before anyone pays.</p></div>`;
  }
  /// #reviewer/pk<account>: the record of a reviewer who uses only a passkey: their signed profile and what the chain shows they did.
  async function recordPk(id) {
    const main = document.querySelector("#main"); id = String(id).replace(/^pk/, "");
    if (!/^[1-9]\d{0,11}$/.test(id)) { main.innerHTML = `<h1>Reviewer record</h1><p class="err">That is not a passkey account number. <a href="#directory">Find a reviewer</a>.</p>`; return; }
    main.innerHTML = `<h1>Reviewer: passkey account #${id}</h1><p class="small mute">An identity that signs with a passkey, no wallet. · <a href="#directory">Find a reviewer</a> · <a href="#reviewer">All reviewers</a></p><div class="card" id="rpk-card"><p class="mute">Reading the public network…</p></div><div class="card" id="rpk-stats"><p class="mute">Reading cases from X Layer…</p></div>
      <div class="note">This is a record of activity and a profile the reviewer wrote about themselves. LGtie has not checked either. It cannot show whether a decision was right.</div>`;
    R().lookupPk(id, {fresh: true}).then(p => { const el = main.querySelector("#rpk-card"); if (el) el.innerHTML = p ? `<p style="font-size:18px;margin:0 0 4px">${R().nameHtml(p)} <span class="badge ok">signed by passkey account #${id}</span>${p.listed ? ` <span class="badge warn">self-listed · not checked by LGtie</span>` : ""}</p>${R().detailsHtml(p)}<p class="small">Public page ${R().link(p.url)}</p>` : `<p class="small"><span class="badge warn">account number only</span> This account has not published a signed profile.</p>`; });
    loadCases().then(cases => { const el = main.querySelector("#rpk-stats"); if (el) el.innerHTML = statsHtml(computeStats(cases, "pk:" + id)); }).catch(() => { const el = main.querySelector("#rpk-stats"); if (el) el.innerHTML = `<p class="err">X Layer could not be reached.</p>`; });
  }
  window.TB_DIRECTORY = {recordPk, page, pick, pickButton, reviewerField, mountReviewerField, appointmentInfo, computeStats, priorWith, loadCases, fetchListings, partyKey};
})();
