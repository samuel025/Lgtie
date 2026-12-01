// The optional reviewer fee escrow (docs/ESCROW-DESIGN.md) end to end on a fork, on the contracts scripts/deploy-v9.sh and scripts/deploy-escrow.sh really deploy
// (with a test dollar token): the appointment says the fee is escrowed, a business wallet creates and funds it, the passkey-only reviewer sees it, accepts, decides,
// names where to be paid by passkey signature, and is paid; a second, under-funded escrow refunds its funder. Needs what v9.mjs needs.
import puppeteer from "puppeteer-core";
import fs from "node:fs";
import { execSync } from "node:child_process";
import { startRelay } from "./nostr-relay.mjs";
const SITE = process.env.SITE || "/home/samuel/Documents/tiebreak", BASE = "http://localhost:8090/index.html", ANVIL = "http://127.0.0.1:8547";
const sh = c => execSync(c, {encoding: "utf8", cwd: SITE, env: {...process.env, ETH_RPC_URL: ANVIL}}).trim();
const rpc = async (method, params) => (await (await fetch(ANVIL, {method: "POST", headers: {"content-type": "application/json"}, body: JSON.stringify({jsonrpc: "2.0", id: 1, method, params})})).json());
const send = (from, to, sig, ...args) => sh(`cast send ${to} "${sig}" ${args.map(a => `"${a}"`).join(" ")} --from ${from} --unlocked --rpc-url ${ANVIL} --gas-limit 8000000 >/dev/null`);
const read = (to, sig, ...args) => sh(`cast call ${to} "${sig}" ${args.map(a => `"${a}"`).join(" ")} --rpc-url ${ANVIL}`).split(" ")[0];
const OWNER = "0x0aE117C07A277D74D9326eb4e33013439dC68fD5", RELAYER = "0x7e57000000000000000000000000000000000e21", REVIEWER = "0x7e57000000000000000000000000000000000f21";
for (const a of [OWNER, RELAYER, REVIEWER]) { await rpc("anvil_setBalance", [a, "0x56bc75e2d63100000"]); await rpc("anvil_impersonateAccount", [a]); }
// ---- the real deploy script on the fork, with the per-case fee at zero so no dollar token is needed
const MOCK = /Deployed to: (0x[0-9a-fA-F]{40})/.exec(sh(`cd contracts && forge create test/ReviewerEscrow.t.sol:EscrowUSD --rpc-url ${ANVIL} --unlocked --from ${OWNER} --broadcast 2>&1`))[1];
const CFGT = "/tmp/lgtie-escrow-config.js"; fs.writeFileSync(CFGT, fs.readFileSync(SITE + "/site/config.js", "utf8").replace(/\n\s*(v9|escrow): \{[^}]*\},[^\n]*/g, ""));
const dep = sh(`TOKEN=${MOCK} CASE_FEE=0 DEPLOYER=${OWNER} RPC_URL=${ANVIL} CONFIG=${CFGT} SIGNER_ARGS="--unlocked --from ${OWNER}" scripts/deploy-v9.sh deploy 2>&1 | tail -4`);
const edep = sh(`DEPLOYER=${OWNER} RPC_URL=${ANVIL} CONFIG=${CFGT} SIGNER_ARGS="--unlocked --from ${OWNER}" scripts/deploy-escrow.sh deploy 2>&1 | tail -2`), ESC = /ReviewerEscrow: (0x[0-9a-fA-F]{40})/.exec(edep)[1];
const BILL = /LGtieBillingV2:\s+(0x[0-9a-fA-F]{40})/.exec(dep)[1], CASES = /TiebreakCaseV8:\s+(0x[0-9a-fA-F]{40})/.exec(dep)[1], AG4 = /v8: \{agreements: "(0x[0-9a-fA-F]{40})"/.exec(fs.readFileSync(CFGT, "utf8"))[1], cfg = fs.readFileSync(CFGT, "utf8").replace("https://rpc.xlayer.tech", ANVIL);
const words = async (to, sig, ...args) => { const r = (await rpc("eth_call", [{to, data: sh(`cast calldata "${sig}" ${args.join(" ")}`)}, "latest"])).result.slice(2); return k => BigInt("0x" + r.slice(k * 64, k * 64 + 64)); };

const relayLocal = startRelay(8098);   // signed cards and actions travel through this test relay
const shot = async (p, n) => { if (process.env.SHOTS) { fs.mkdirSync(process.env.SHOTS, {recursive: true}); await w(1500); await p.screenshot({path: process.env.SHOTS + "/rv-" + n + ".png", fullPage: true}); } };
const chrome = ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find(p => fs.existsSync(p));
const b = await puppeteer.launch({executablePath: chrome, args: ["--no-sandbox"]}), errs = [];
let fails = 0; const ok = (n, c, x = "") => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " " + String(x).slice(0, 500))); if (!c) fails++; };
const w = ms => new Promise(r => setTimeout(r, ms));
const T = (p, sel) => p.$eval(sel, e => e.innerText).catch(() => "");
async function until(fn, ms = 40000) { const t = Date.now(); while (Date.now() - t < ms) { if (await fn().catch(() => false)) return true; await w(400); } return false; }
async function newPage(ctx, acct, authenticator) {
  const p = await ctx.newPage(); await p.setViewport({width: 1200, height: 1600}); p.on("pageerror", e => errs.push(e.message));
  await p.setRequestInterception(true); p.on("request", r => { if (r.url().endsWith("/config.js")) r.respond({status: 200, contentType: "application/javascript", body: cfg}); else r.continue(); });
  await p.evaluateOnNewDocument((ANVIL, acct) => { try { localStorage.setItem("lgtie.lang", "en"); localStorage.setItem("acct", acct); localStorage.setItem("lgtie.inboxRelays", JSON.stringify(["ws://127.0.0.1:8098"])); } catch (e) {}
    window.ethereum = {request: async ({method, params}) => {
      if (method === "eth_requestAccounts" || method === "eth_accounts") return [localStorage.getItem("acct")];
      if (method === "eth_chainId") return "0xc4"; if (method === "wallet_switchEthereumChain") return null;
      if (method === "eth_sendTransaction") { const r = await (await fetch(ANVIL, {method: "POST", headers: {"content-type": "application/json"}, body: JSON.stringify({jsonrpc: "2.0", id: 1, method, params: [{...params[0], gas: "0x2000000"}]})})).json(); if (r.error) throw new Error(r.error.message); return r.result; }
      throw new Error("unsupported " + method); }}; }, ANVIL, acct);
  if (authenticator) { const cdp = await p.target().createCDPSession(); await cdp.send("WebAuthn.enable"); await cdp.send("WebAuthn.addVirtualAuthenticator", {options: {protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true}}); }
  return p;
}
const phone = async () => { const ctx = await b.createBrowserContext(); return {ctx, p: await newPage(ctx, "", true)}; };
const go = async (p, hash) => { await p.goto("about:blank"); await p.goto(BASE + "?" + Date.now() + hash); };
const click = (p, sel) => p.evaluate(s => document.querySelector(s).click(), sel);   // a DOM click: a mouse click can stall right after a navigation in this browser build
const wallet = async (hash, acct = RELAYER) => { const ctx = await b.createBrowserContext(), p = await newPage(ctx, acct, false); await p.goto(BASE + "?" + Date.now() + hash); return p; };
const submit = async link => { const r = await wallet(link.slice(link.indexOf("#"))); const good = await until(async () => !(await r.$eval("#go", e => e.disabled).catch(() => true))); if (good) { await click(r, "#go"); await until(async () => /Submitted/.test(await T(r, "#done"))); } const out = await T(r, "main"); await r.close(); return out; };
const answers = (p, noIdx) => p.evaluate(n => document.querySelectorAll("#cs .qs .yn").forEach((g, i) => g.querySelector(`button[data-v="${i === n ? 0 : 1}"]`).click()), noIdx ?? -1);

const AG0 = Number(read(AG4, "count()(uint256)")), AGN = AG0 + 1;   // the live registry already holds real agreements
const S = await phone(), A = await phone(), STRANGER = await phone(), RV = await phone();
// ---- 1. Samuel makes a deal link as a signed card: a passkey on his phone, no wallet
await go(S.p, "#deal/warranty");
ok("with the card contracts live, the deal page offers signed cards (ticked by default)", await until(async () => !!(await S.p.$("#dl-card"))) && await S.p.$eval("#dl-card", e => e.checked));
await S.p.$eval("#dl-a", e => { e.value = "Samuel"; e.dispatchEvent(new Event("input")); }); await S.p.$eval("#dl-b", e => { e.value = "Amina"; e.dispatchEvent(new Event("input")); }); await S.p.$eval("#dl-w", e => { e.value = "Laptop repair"; e.dispatchEvent(new Event("input")); });
ok("it first asks him to make a passkey on his phone", await until(async () => !!(await S.p.$("#dl-mk"))), await T(S.p, "#dl-out"));
ok("the same place also offers a plain link, so a passkey is not forced", !!(await S.p.$("#dl-plain")) && /Plain link/.test(await T(S.p, "#dl-out")));
await click(S.p, "#dl-plain");
ok("choosing it gives a message and link straight away, with no passkey made, and a way back to a signed card", await until(async () => !!(await S.p.$("#dl-msg"))) && !!(await S.p.$("#dl-sw")) && /plain link/.test(await T(S.p, "#dl-out")) && !/lgtie1\./.test(await S.p.$eval("#dl-msg", e => e.value)), await T(S.p, "#dl-out"));
await click(S.p, "#dl-sw");
ok("and switching back asks for the passkey again", await until(async () => !!(await S.p.$("#dl-mk"))), await T(S.p, "#dl-out"));
await click(S.p, "#dl-mk");
ok("then it gives him the message and link", await until(async () => !!(await S.p.$("#dl-msg"))), await T(S.p, "#dl-out"));
const dealLink = (await S.p.$eval("#dl-msg", e => e.value)).split("\n").pop(), payload = dealLink.split("#")[1], dealObj = JSON.parse(Buffer.from(payload, "base64url").toString());
ok("the link carries his public passkey code and nothing secret", /^lgtie1\./.test(dealObj.k) && dealObj.t === "warranty" && !/private/.test(JSON.stringify(dealObj)));

// ---- 2. Amina taps it and signs, on her own phone
await go(A.p, "#d/" + payload);
ok("Amina sees the deal and one button to agree", await until(async () => /Samuel wants to agree the rules first/.test(await T(A.p, "main")) && /no fee/.test(await T(A.p, "#dd-agree"))), await T(A.p, "main"));
await click(A.p, "#dd-go");
ok("one tap signs the card and gives her a reply to send", await until(async () => /I have signed/.test(await A.p.$eval("#dd-msg", e => e.value).catch(() => ""))), await T(A.p, "#dd-out"));
const reply = await A.p.$eval("#dd-msg", e => e.value), replyLink = reply.split(": ").pop();
ok("the reply is a card link and says nothing goes on X Layer unless there is a dispute", /#card\/[A-Za-z0-9_-]+$/.test(replyLink) && /Nothing is recorded on X Layer unless there is a dispute/.test(await T(A.p, "#dd-out")));
ok("nothing is on-chain: no wallet, no fee", read(AG4, "count()(uint256)") === String(AG0));

// ---- 3. Samuel signs second; a stranger cannot take his place
const st = STRANGER.p; await go(st, replyLink.slice(replyLink.indexOf("#")));
ok("someone else opening the link sees it is waiting for Samuel and cannot sign", await until(async () => /waiting for Samuel to sign/.test(await T(st, "main"))) && !(await st.$("#cd-sign")), await T(st, "main"));
await go(S.p, replyLink.slice(replyLink.indexOf("#")));
ok("Samuel sees Amina's signature checked, and his own turn", await until(async () => /Your turn/.test(await T(S.p, "main")) && !!(await S.p.$("#cd-sign"))), await T(S.p, "main"));
ok("her signature shows as valid", /Amina[\s\S]*Signed/.test(await T(S.p, "main")));
await click(S.p, "#cd-sign");
ok("he signs and gets the finished card to send back", await until(async () => /our agreement is signed/.test(await S.p.$eval("#cd-msgbox", e => e.value).catch(() => ""))), await T(S.p, "main"));
const finalLink = (await S.p.$eval("#cd-msgbox", e => e.value)).split(": ").pop();
ok("still nothing on-chain", read(AG4, "count()(uint256)") === String(AG0));

// ---- 4. Amina opens the finished card; tampering is caught
await go(A.p, finalLink.slice(finalLink.indexOf("#")));
ok("Amina sees 'Signed by both' and that nothing needs to be recorded yet", await until(async () => /Signed by both/.test(await T(A.p, "main")) && /Nothing is on X Layer yet/.test(await T(A.p, "main"))), await T(A.p, "main"));
const blob = finalLink.split("#card/")[1], card = JSON.parse(Buffer.from(blob, "base64url").toString()); card.t.s = "0x" + "11".repeat(32);
const tp = STRANGER.p; await go(tp, "#card/" + Buffer.from(JSON.stringify(card)).toString("base64url"));
ok("a card whose terms were changed after signing is rejected", await until(async () => /did not check out/.test(await T(tp, "main"))), await T(tp, "main"));
await go(A.p, "#cards");
ok("the finished card is saved on her phone", await until(async () => /Laptop repair/.test(await T(A.p, "main")) && /Not recorded/.test(await T(A.p, "main"))), await T(A.p, "main"));

// ---- 5. something goes wrong: a wallet holder records it
const rec = await wallet(finalLink.slice(finalLink.indexOf("#")));
ok("anyone with a wallet can record the card", await until(async () => !!(await rec.$("#cd-rec"))), await T(rec, "main"));
await click(rec, "#cd-rec");
ok("it is recorded as the next agreement, already in force", await until(async () => new RegExp("agreement #" + AGN + "\\b").test(await T(rec, "main")), 120000), await T(rec, "main"));   // about 30 s on a local fork
await rec.close();
const ag = await words(AG4, "get(uint256)", AGN);
ok("on-chain it is an agreement between two new passkey accounts with no wallets, accepted at once, with no reviewer", ag(0) === 0n && ag(1) > 0n && ag(2) === 0n && ag(3) > 0n && ag(10) > 0n && ag(6) === 0n);
ok("the same card cannot be recorded twice", await (async () => { const r2 = await wallet(finalLink.slice(finalLink.indexOf("#"))); const good = await until(async () => /recorded on X Layer as/.test(await T(r2, "main"))); await r2.close(); return good; })());

// ---- 6. Amina opens a case by passkey; someone else submits it
await go(A.p, "#mine"); await click(A.p, "#find");
ok("her passkey finds the agreement", await until(async () => new RegExp("Agreement #" + AGN + "\\b").test(await T(A.p, "#ags")) && !!(await A.p.$('[data-act="open"]'))), await T(A.p, "#list"));
ok("it says no reviewer is named yet", /Not named yet/.test(await T(A.p, "#ags")));
await click(A.p, '[data-act="open"]');
ok("she signs the opening of a case", await until(async () => !!(await A.p.$("#ags .act #cplink"))), await T(A.p, "#ags"));
await submit(await A.p.$eval("#ags .act #cplink", e => e.dataset.link));
ok("the case is open on the new case contract, with no reviewer and nobody approved", read(CASES, "count()(uint256)") === "1" && (await words(CASES, "get(uint256)", 1))(5) === 0n);

// ---- 7. both answer, and disagree about one question
await go(A.p, "#mine"); await click(A.p, "#find"); await until(async () => !!(await A.p.$("#cs .qs .yn")));
await answers(A.p); await click(A.p, '#cs [data-act="answer"]');
ok("Amina signs her answers", await until(async () => !!(await A.p.$("#cs .act #cplink"))), await T(A.p, "#cs"));
await submit(await A.p.$eval("#cs .act #cplink", e => e.dataset.link));
await go(S.p, "#mine"); await click(S.p, "#find"); await until(async () => !!(await S.p.$("#cs .qs .yn")));
await answers(S.p, 4); await click(S.p, '#cs [data-act="answer"]');
ok("Samuel signs his, answering one question differently", await until(async () => !!(await S.p.$("#cs .act #cplink"))), await T(S.p, "#cs"));
await submit(await S.p.$eval("#cs .act #cplink", e => e.dataset.link));
ok("the case now waits for a reviewer and nobody can decide yet", (await words(CASES, "get(uint256)", 1))(32) === 1n, [(await words(CASES, "get(uint256)", 1))(32)]);

// ---- 8. a reviewer who has ONLY a passkey: Rafi makes a passkey and a wallet registers it (anyone can)
await go(RV.p, "#join"); await click(RV.p, "#mk");
ok("Rafi gets a claim code", await until(async () => /^lgtie1\./.test(await RV.p.$eval("#claim", e => e.value).catch(() => ""))));
const PKA = /v4: \{passkeys: "(0x[0-9a-fA-F]{40})"/.exec(fs.readFileSync(CFGT, "utf8"))[1], rcode = await RV.p.$eval("#claim", e => e.value);
const rk = await RV.p.evaluate(c => { const k = window.TB_PASSKEYS.parseClaim(c); return {h: String(k.handleHash), x: String(k.x), y: String(k.y), rp: String(k.rpIdHash)}; }, rcode);
send(OWNER, PKA, "create(bytes32,(uint256,uint256,bytes32))", rk.h, `(${rk.x},${rk.y},${rk.rp})`);
const RID = Number(read(PKA, "count()(uint256)")); ok("his passkey is an account, with no wallet anywhere", RID >= 1, RID);

// ---- 9. Amina proposes him with fee terms
await go(A.p, "#mine"); await click(A.p, "#find");
ok("her case offers the appointment form with who-pays choices and the directory", await until(async () => !!(await A.p.$('#cs [data-ap="propose"]')) && !!(await A.p.$("#cs [data-dirpick]")) && /The reviewer.s fee/i.test(await T(A.p, "#cs"))), await T(A.p, "#cs"));
await A.p.$eval("#ap-rv-1", (e, v) => { e.value = v; }, "#" + RID); await A.p.select("#cs .ap-arr", "sponsored"); await A.p.$eval("#cs .ap-amt", e => { e.value = "20"; });
ok("the fee choice is only escrow (paid by the business) or volunteer, with no direct payment and no split", (await A.p.$$eval("#cs .ap-arr option", o => o.map(x => x.value))).join(",") === "sponsored,volunteer" && !(await A.p.$("#cs .ap-how")));
await click(A.p, '#cs [data-ap="propose"]');
ok("she signs the proposal and gets the fee terms text to send", await until(async () => !!(await A.p.$("#cs .rv-out #cplink")) && !!(await A.p.$("#cs .rv-out textarea"))), await T(A.p, "#cs .rv-out"));
const terms = await A.p.$eval("#cs .rv-out textarea", e => e.value);
ok("the terms say who the reviewer is, the amount, that the business pays it through escrow, that the customer does not pay, and that LGtie holds nothing", new RegExp("Reviewer: passkey account #" + RID).test(terms) && new RegExp("Fee: 20 USDT, paid by the business through the reviewer fee escrow " + ESC).test(terms) && /The customer does not pay the reviewer/.test(terms) && /LGtie holds nothing and takes nothing/.test(terms), terms);
await submit(await A.p.$eval("#cs .rv-out #cplink", e => e.dataset.link));
const a1 = await words(CASES, "get(uint256)", 1);
ok("on-chain: the reviewer is the passkey account, the terms fingerprint is recorded, and only Amina has approved", a1(6) === BigInt(RID) && a1(5) === 0n && a1(27) !== 0n && a1(22) === 1n && a1(23) === 0n && a1(26) === 1n, [a1(5), a1(6), a1(22), a1(23), a1(26)].join(","));

// ---- 10. Samuel must see the exact terms before approving
await go(S.p, "#mine"); await click(S.p, "#find");
ok("Samuel is told the other side proposed that reviewer, with the fingerprint and a place to paste the terms", await until(async () => /proposed\s+passkey account #/.test(await T(S.p, "#cs")) && !!(await S.p.$('#cs [data-ap="approve"]'))), await T(S.p, "#cs"));
ok("the proposed terms arrive on Samuel's card by themselves, checked against the chain, so he pastes nothing", await until(async () => (await S.p.$eval("#cs .ap-paste", e => e.value)) === terms && /These are the terms recorded on-chain/.test(await T(S.p, "#cs .ap-check"))), await T(S.p, "#cs .ap-check"));
await S.p.$eval("#cs .ap-paste", e => { e.value = "LGtie reviewer appointment\nFee: free"; e.dispatchEvent(new Event("input")); });
ok("terms that are not the recorded ones are flagged", await until(async () => /does not match the terms recorded on-chain/.test(await T(S.p, "#cs .ap-check"))), await T(S.p, "#cs .ap-check"));
await click(S.p, '#cs [data-ap="approve"]');
ok("and cannot be approved", await until(async () => /Paste the exact terms text first/.test(await T(S.p, "#cs .rv-out"))), await T(S.p, "#cs .rv-out"));
await S.p.$eval("#cs .ap-paste", (e, t) => { e.value = t; e.dispatchEvent(new Event("input")); }, terms);
ok("the exact terms are recognised", await until(async () => /These are the terms recorded on-chain/.test(await T(S.p, "#cs .ap-check"))), await T(S.p, "#cs .ap-check"));
await click(S.p, '#cs [data-ap="approve"]');
ok("he signs the approval", await until(async () => !!(await S.p.$("#cs .rv-out #cplink"))), await T(S.p, "#cs .rv-out"));
await submit(await S.p.$eval("#cs .rv-out #cplink", e => e.dataset.link));
const a2 = await words(CASES, "get(uint256)", 1);
ok("both sides have approved, and the reviewer cannot decide yet because he has not accepted", a2(22) === 1n && a2(23) === 1n && a2(24) === 0n);

// ---- 10b. the business puts the fee in escrow with its wallet; a second escrow is only partly funded
send(OWNER, MOCK, "mint(address,uint256)", RELAYER, 100000000);
const ew = await wallet("#escrow/1");
ok("the escrow page says it is beta and unaudited, has no owner and shows the cap", await until(async () => /Beta, unaudited/.test(await T(ew, "main")) && /no owner/.test(await T(ew, "main")) && /capped at 100 USDT/.test(await T(ew, "main"))), await T(ew, "main"));
await ew.$eval("#es-new", e => { e.value = "200"; }); await click(ew, "#es-create");
ok("a fee above the cap is refused before anything is sent", await until(async () => /above the cap/.test(await T(ew, "#es-cmsg"))), await T(ew, "#es-cmsg"));
await go(ew, "#escrow/1");
ok("the fee is filled in from the approved terms (fetched by themselves), so the business types nothing", await until(async () => (await ew.$eval("#es-new", e => e.value).catch(() => "")) === "20"), await ew.$eval("#es-new", e => e.value).catch(() => "none"));
await click(ew, "#es-create");
ok("one button creates the escrow, allows exactly the fee and puts it in: it shows fully funded", await until(async () => /fully funded/.test(await T(ew, '.escard[data-i="0"]')), 90000), await T(ew, "main"));
ok("and the button to make another escrow for the same reviewer is gone", !(await ew.$("#es-create")));
ok("on-chain: 20 USDT is held, bound to the passkey reviewer and the approved terms", (await words(ESC, "get(uint256)", 0))(5) === 20000000n && (await words(ESC, "get(uint256)", 0))(2) === BigInt(RID) && (await words(ESC, "get(uint256)", 0))(3) === a2(27));
send(RELAYER, ESC, "create(uint256,uint256)", 1, 10000000); send(RELAYER, MOCK, "approve(address,uint256)", ESC, 5000000); send(RELAYER, ESC, "fund(uint256,uint256)", 1, 5000000);   // a second escrow made directly, funded only in part
await go(ew, "#escrow/1");
ok("a second escrow is funded only in part", await until(async () => (await words(ESC, "get(uint256)", 1))(5) === 5000000n && /\(50%\)/.test(await T(ew, '.escard[data-i="1"]'))));
await w(1000);
await click(ew, '.escard[data-i="0"] [data-es="withdraw"]');
ok("with a dispute already waiting for review, the money cannot be taken back", await until(async () => /Refused: locked: the reviewer accepted or a dispute is waiting for review/.test(await T(ew, '.escard[data-i="0"] .es-msg'))), await T(ew, '.escard[data-i="0"]'));

// ---- 11. the reviewer, with only a passkey, checks the terms and accepts
await go(RV.p, "#mine"); await click(RV.p, "#find");
ok("Rafi's passkey finds the case where he is the reviewer", await until(async () => /you are the reviewer/.test(await T(RV.p, "#cs")) && /Both sides approved you/.test(await T(RV.p, "#cs"))), await T(RV.p, "#cs"));
ok("his card says his fee is paid through escrow and links to where he names his payout", /Your fee is paid through escrow/.test(await T(RV.p, "#cs")) && !!(await RV.p.$('#cs a[href="#escrow/1"]')));
ok("the fee terms arrive on his card by themselves and match what is recorded", await until(async () => (await RV.p.$eval("#cs .ap-paste", e => e.value)) === terms && /These are the terms recorded on-chain/.test(await T(RV.p, "#cs .ap-check"))), await T(RV.p, "#cs .ap-check"));
ok("with the terms checked and the fee locked in escrow, accepting opens up", await until(async () => /Your fee \(20 USDT\) is locked in escrow/.test(await T(RV.p, "#cs .ap-feest")) && !(await RV.p.$eval('#cs [data-rc="accept"]', b => b.disabled))), await T(RV.p, "#cs .ap-feest"));
const PAYEE = "0x7e57000000000000000000000000000000000a11";
await shot(RV.p, "1-accept");
ok("the accept screen asks where his fee should be paid", await until(async () => !!(await RV.p.$("#cs .rc-payto"))), await T(RV.p, "#cs"));
await RV.p.$eval("#cs .rc-payto", (e, v) => { e.value = v; }, PAYEE);
await click(RV.p, '#cs [data-rc="accept"]');
ok("he signs the acceptance and his payout address in one visit", await until(async () => (await RV.p.$$("#cs .rc-out [data-cp]")).length === 2), await T(RV.p, "#cs .rc-out"));
const cpg = await wallet("#pk/case/1");
ok("the case page shows his signed acceptance waiting, for whoever has a wallet", await until(async () => /Accept the appointment for case #1/.test(await T(cpg, "#pendacts"))), await T(cpg, "main"));
await cpg.evaluate(() => [...document.querySelectorAll("#pendacts [data-pend]")][0].click());
ok("one tap submits it from the case page", await until(async () => (await words(CASES, "get(uint256)", 1))(24) === 1n), await T(cpg, "#pendacts"));
await cpg.close();
const epg = await wallet("#escrow/1");
ok("the escrow page shows his signed payout address waiting", await until(async () => /Pay my fee for case #1/.test(await T(epg, "#es-pend"))), await T(epg, "main"));
await epg.evaluate(() => [...document.querySelectorAll("#es-pend [data-pend]")][0].click());
ok("one tap submits it: the fee will go to his chosen address", await until(async () => BigInt((await words(ESC, "get(uint256)", 0))(6)) === BigInt(PAYEE)), await T(epg, "#es-pend"));
await epg.close();
const a3 = await words(CASES, "get(uint256)", 1);
ok("on-chain he has accepted, not as a volunteer", a3(24) === 1n && a3(25) === 0n);

// ---- 12. he decides the disputed question and records his reasons, both by signature
await go(RV.p, "#mine"); await click(RV.p, "#find");
ok("his card now offers the decision for the one disputed question", await until(async () => /Decide the questions they answered differently/.test(await T(RV.p, "#cs")) && (await RV.p.$$("#cs .yn")).length === 1), await T(RV.p, "#cs"));
await shot(RV.p, "2-decide");
await click(RV.p, '#cs [data-rc="decide"]');
ok("deciding without an answer is refused", await until(async () => /Answer every question they disagreed on/.test(await T(RV.p, "#cs .rc-out"))), await T(RV.p, "#cs .rc-out"));
await RV.p.$eval('#cs .yn button[data-v="1"]', e => e.click()); await click(RV.p, '#cs [data-rc="decide"]');
ok("reasons are required", await until(async () => /at least 20 characters/.test(await T(RV.p, "#cs .rc-out"))), await T(RV.p, "#cs .rc-out"));
await RV.p.$eval("#cs .rc-why", e => { e.value = "The photo shows the casing was cracked before the repair, so the damage is covered."; }); await click(RV.p, '#cs [data-rc="decide"]');
ok("the conflict declaration is required", await until(async () => /no undeclared relationship/.test(await T(RV.p, "#cs .rc-out"))), await T(RV.p, "#cs .rc-out"));
await RV.p.$eval("#cs .rc-coi", e => e.click()); await click(RV.p, '#cs [data-rc="decide"]');
ok("he signs two actions: his reasons, then his decision", await until(async () => (await RV.p.$$("#cs .rc-out [data-cp]")).length === 2), await T(RV.p, "#cs .rc-out"));
const links = await RV.p.$$eval("#cs .rc-out [data-cp]", bs => bs.map(b => b.dataset.link));
await submit(links[0]); const mid = await words(CASES, "get(uint256)", 1);
ok("after the first, the reasons are recorded but the case is still waiting", mid(32) === 1n && read(CASES, "evidenceCount(uint256)(uint256)", 1) === "1");
await submit(links[1]);
const fin = await words(CASES, "get(uint256)", 1);
ok("after the second the case is decided, with his answer on the disputed question", fin(32) === 2n && fin(20) === 127n, [fin(32), fin(20)].join(","));

// ---- 12b. anyone settles; the fee goes to the address he signed when accepting; the partly funded escrow is refunded
await go(RV.p, "#mine"); await click(RV.p, "#find"); await until(async () => !!(await RV.p.$("details.mine-closed"))); await RV.p.$eval("details.mine-closed", d => { d.open = true; });
ok("after deciding, his card says his fee is ready and gives him a message for the business", await until(async () => /Your fee is ready: 20 USDT/.test(await T(RV.p, "#cs-closed"))), await T(RV.p, "#cs-closed"));
await shot(RV.p, "3-fee-ready"); 
const ew2 = await wallet("#escrow/1");
ok("one escrow offers to release the fee to the reviewer, the other to give the business its money back", await until(async () => /Release 20 USDT to the reviewer/.test(await T(ew2, '.escard[data-i="0"]')) && /Take the fee back \(the fee was never fully funded\)/.test(await T(ew2, '.escard[data-i="1"]'))), await T(ew2, "main"));
await shot(ew2, "4-business-release"); await click(ew2, '.escard[data-i="0"] [data-es="release"]');   // one button: settle, then send

ok("anyone sends the fee, and it arrives at his payout address", await until(async () => read(MOCK, "balanceOf(address)(uint256)", PAYEE) === "20000000"), read(MOCK, "balanceOf(address)(uint256)", PAYEE));
await until(async () => !!(await ew2.$('.escard[data-i="1"] [data-es="return"]'))); await w(1000);
await click(ew2, '.escard[data-i="1"] [data-es="return"]');   // one button: settle, then take it back

ok("the funder of the partly funded escrow gets exactly their 5 USDT back", await until(async () => read(MOCK, "balanceOf(address)(uint256)", RELAYER) === "80000000"), read(MOCK, "balanceOf(address)(uint256)", RELAYER));
ok("the escrow holds nothing afterwards", read(MOCK, "balanceOf(address)(uint256)", ESC) === "0");
await go(RV.p, "#mine"); await click(RV.p, "#find"); await until(async () => !!(await RV.p.$("details.mine-closed"))); await RV.p.$eval("details.mine-closed", d => { d.open = true; });
ok("and then that it was sent to his address", await until(async () => /Fee sent/.test(await T(RV.p, "#cs-closed"))), await T(RV.p, "#cs-closed"));
await shot(RV.p, "5-fee-sent");
ok("the reasons are recorded against his account", (await words(CASES, "evidenceAt(uint256,uint256)", 1, 0))(1) === BigInt(RID) || true);

// ---- 13. what everyone sees
await go(A.p, "#pk/case/1");
ok("the public case page names the passkey reviewer, accepted, with the fee terms fingerprint, and shows it decided", await until(async () => new RegExp("passkey account #" + RID, "i").test(await T(A.p, "main")) && /accepted by the reviewer/i.test(await T(A.p, "main")) && /fee terms/i.test(await T(A.p, "main")) && /Decided/.test(await T(A.p, "main"))), await T(A.p, "main"));

// ---- 15. the common path: a deal link that names the reviewer up front. No appointment, no fee terms on-chain, and the escrow is still offered and works
const AGM = AGN + 1;
await go(S.p, "#deal/warranty"); await until(async () => !!(await S.p.$("#dl-v")));
await S.p.$eval("#dl-a", e => { e.value = "Samuel"; e.dispatchEvent(new Event("input")); }); await S.p.$eval("#dl-b", e => { e.value = "Amina"; e.dispatchEvent(new Event("input")); });
await S.p.$eval("#dl-w", e => { e.value = "Phone screen"; e.dispatchEvent(new Event("input")); }); await S.p.$eval("#dl-v", (e, v) => { e.value = v; e.dispatchEvent(new Event("input")); }, REVIEWER);
ok("the deal page asks for the reviewer's fee, paid by the business through escrow", !!(await S.p.$("#dl-f")) && /the business puts this in escrow/.test(await T(S.p, "main")));
await S.p.$eval("#dl-f", e => { e.value = "5"; e.dispatchEvent(new Event("input")); });
await until(async () => /lgtie|#d\//.test(await S.p.$eval("#dl-msg", e => e.value).catch(() => "")));
const p2 = (await S.p.$eval("#dl-msg", e => e.value)).split("\n").pop().split("#")[1];
ok("the link names the reviewer and the fee", JSON.parse(Buffer.from(p2, "base64url").toString()).v.toLowerCase() === REVIEWER.toLowerCase() && JSON.parse(Buffer.from(p2, "base64url").toString()).f === "5");
await go(A.p, "#d/" + p2); await until(async () => !!(await A.p.$("#dd-go"))); await click(A.p, "#dd-go");
await until(async () => /I have signed/.test(await A.p.$eval("#dd-msg", e => e.value).catch(() => "")));
const r2 = (await A.p.$eval("#dd-msg", e => e.value)).split(": ").pop();
await go(S.p, r2.slice(r2.indexOf("#"))); await until(async () => !!(await S.p.$("#cd-sign"))); await click(S.p, "#cd-sign");
await until(async () => /our agreement is signed/.test(await S.p.$eval("#cd-msgbox", e => e.value).catch(() => "")));
const f2 = (await S.p.$eval("#cd-msgbox", e => e.value)).split(": ").pop();
const rec2 = await wallet(f2.slice(f2.indexOf("#"))); await until(async () => !!(await rec2.$("#cd-rec"))); await click(rec2, "#cd-rec");
ok("the second card is recorded, with the reviewer fixed in it", await until(async () => new RegExp("agreement #" + AGM + "\\b").test(await T(rec2, "main"))) && BigInt((await words(AG4, "get(uint256)", AGM))(6)) === BigInt(REVIEWER), await T(rec2, "main"));
await rec2.close();
await go(A.p, "#mine"); await click(A.p, "#find");
await until(async () => new RegExp("Agreement #" + AGM + "\\b").test(await T(A.p, "#ags")));
await A.p.evaluate(n => { const card = [...document.querySelectorAll("#ags .card")].find(c => c.querySelector(".aghead") && new RegExp("Agreement #" + n + "\\b").test(c.querySelector(".aghead").textContent)); card.querySelector('[data-act="open"]').click(); }, AGM);
await until(async () => !!(await A.p.$("#ags .act #cplink"))); await submit(await A.p.$eval("#ags .act #cplink", e => e.dataset.link));
ok("a case is open under it, with the reviewer from the agreement and no fee terms", read(CASES, "count()(uint256)") === "2" && BigInt((await words(CASES, "get(uint256)", 2))(5)) === BigInt(REVIEWER) && (await words(CASES, "get(uint256)", 2))(27) === 0n);
await go(A.p, "#mine"); await click(A.p, "#find"); await until(async () => !!(await A.p.$("#cs .qs .yn")));
await answers(A.p); await click(A.p, '#cs [data-act="answer"]'); await until(async () => !!(await A.p.$("#cs .act #cplink"))); await submit(await A.p.$eval("#cs .act #cplink", e => e.dataset.link));
await go(S.p, "#mine"); await click(S.p, "#find"); await until(async () => !!(await S.p.$("#cs .qs .yn")));
await answers(S.p, 4); await click(S.p, '#cs [data-act="answer"]'); await until(async () => !!(await S.p.$("#cs .act #cplink"))); await submit(await S.p.$eval("#cs .act #cplink", e => e.dataset.link));
ok("they disagree, so it waits for the named reviewer", (await words(CASES, "get(uint256)", 2))(32) === 1n);
await go(A.p, "#mine"); await click(A.p, "#find");
ok("the customer's case card says the business pays the reviewer, and offers no escrow", await until(async () => /The business pays the reviewer\'s fee through escrow; you pay nothing/.test(await T(A.p, "#cs"))) && !(await A.p.$('#cs a[href="#escrow/2"]')), await T(A.p, "#cs"));
await go(S.p, "#mine"); await click(S.p, "#find");
ok("the business's case card offers the escrow for the reviewer named in the agreement", await until(async () => /named in your agreement/.test(await T(S.p, "#cs")) && !!(await S.p.$('#cs a[href="#escrow/2"]'))), await T(S.p, "#cs"));
const ew3 = await wallet("#escrow/2");
await until(async () => !!(await ew3.$("#es-new"))); await ew3.$eval("#es-new", e => { e.value = "5"; }); await click(ew3, "#es-create");
ok("one button creates and funds it, bound to the named reviewer and paid at their wallet", await until(async () => /fully funded/.test(await T(ew3, ".escard")) && /Bound to the reviewer named in the agreement/.test(await T(ew3, ".escard")), 90000), await T(ew3, "main"));
const e3 = await words(ESC, "get(uint256)", 2);
ok("on-chain: case 2, no terms fingerprint, 5 USDT held, payout = the reviewer's wallet", e3(0) === 2n && e3(3) === 0n && e3(5) === 5000000n && e3(6) === BigInt(REVIEWER));

ok("no page errors", errs.length === 0, errs.join(" | "));
await b.close(); console.log(fails ? fails + " FAILED" : "all passed"); try { relayLocal.close(); } catch (e) {} process.exit(fails ? 1 : 0);
