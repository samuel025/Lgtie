// A reviewer who has only a passkey signs a profile, lists herself in the directory, and others see it, checked in the browser against the account's keys on-chain (fork).
// Also: the same signature cannot be claimed under another account. Needs: site on :8090, anvil fork on :8547, puppeteer-core, ws, foundry, Chrome.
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
const cfg = fs.readFileSync(SITE + "/site/config.js", "utf8").replace("https://rpc.xlayer.tech", ANVIL);
const words = async (to, sig, ...args) => { const r = (await rpc("eth_call", [{to, data: sh(`cast calldata "${sig}" ${args.join(" ")}`)}, "latest"])).result.slice(2); return k => BigInt("0x" + r.slice(k * 64, k * 64 + 64)); };

const chrome = ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find(p => fs.existsSync(p));
const b = await puppeteer.launch({executablePath: chrome, args: ["--no-sandbox"]}), errs = [];
let fails = 0; const ok = (n, c, x = "") => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " " + String(x).slice(0, 500))); if (!c) fails++; };
const w = ms => new Promise(r => setTimeout(r, ms));
const T = (p, sel) => p.$eval(sel, e => { e.querySelectorAll("details.dc-more").forEach(d => { d.open = true; }); return e.innerText; }).catch(() => "");   // listing tiles keep their details folded: read them open
async function until(fn, ms = 40000) { const t = Date.now(); while (Date.now() - t < ms) { if (await fn().catch(() => false)) return true; await w(400); } return false; }
async function newPage(ctx, acct, authenticator) {
  const p = await ctx.newPage(); await p.setViewport({width: 1200, height: 1600}); p.on("pageerror", e => errs.push(e.message));
  await p.setRequestInterception(true); p.on("request", r => { if (r.url().endsWith("/config.js")) r.respond({status: 200, contentType: "application/javascript", body: cfg}); else r.continue(); });
  await p.evaluateOnNewDocument((ANVIL, acct) => { try { localStorage.setItem("lgtie.lang", "en"); localStorage.setItem("acct", acct); localStorage.setItem("lgtie.inboxRelays", "[]"); } catch (e) {}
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

const relay = startRelay(8097), RELAYS = ["ws://127.0.0.1:8097"];
const PKA = /v4: \{passkeys: "(0x[0-9a-fA-F]{40})"/.exec(cfg)[1];
const R = await phone(), V = await phone(), OTHER = await phone();
for (const x of [R, V, OTHER]) await x.p.evaluateOnNewDocument(r => { try { localStorage.setItem("lgtie.inboxRelays", JSON.stringify(r)); } catch (e) {} }, RELAYS);
await go(R.p, "#join"); await click(R.p, "#mk");
ok("Rosa makes a passkey", await until(async () => /^lgtie1\./.test(await R.p.$eval("#claim", e => e.value).catch(() => ""))));
const rk = await R.p.evaluate(c => { const k = window.TB_PASSKEYS.parseClaim(c); return {h: String(k.handleHash), x: String(k.x), y: String(k.y), rp: String(k.rpIdHash)}; }, await R.p.$eval("#claim", e => e.value));
const before = Number(read(PKA, "count()(uint256)"));
ok("the passkey page gives a link to send, not a code to copy", /#pk\/register\/lgtie1\./.test(await R.p.$eval("#reglink", e => e.value)) && !(await R.p.$("#cpclaim")));
const regUrl = (await R.p.$eval("#reglink", e => e.value)).split(": ").pop();
const rg = await wallet(regUrl.slice(regUrl.indexOf("#")));
ok("whoever opens the link sees one button to register it", await until(async () => !!(await rg.$("#rg-go:not([disabled])"))), await T(rg, "main"));
await click(rg, "#rg-go");
ok("they register it with their wallet", await until(async () => /Registered as account #/.test(await T(rg, "#rg-m"))), await T(rg, "#rg-m"));
await rg.close();
const ID = Number(read(PKA, "count()(uint256)")); ok("her passkey is registered as account #" + ID + ", with no wallet", ID === before + 1);

await go(R.p, "#reviewer/passkey");
ok("the setup page explains it needs no wallet", await until(async () => /no wallet/i.test(await T(R.p, "main"))), await T(R.p, "main"));
await click(R.p, "#rpk-find");
ok("her passkey finds her account and the chain confirms control", await until(async () => new RegExp("Account #" + ID + " is controlled").test(await T(R.p, "#rpk-msg"))), await T(R.p, "#rpk-msg"));
const fill = (p, sel, v) => p.$eval(sel, (e, v) => { e.value = v; e.dispatchEvent(new Event("input", {bubbles: true})); }, v);
await fill(R.p, "#rpk-name", "Rosa Mensah"); await fill(R.p, "#rpk-role", "community moderator"); await fill(R.p, "#rpk-spec", "marketplace disputes"); await fill(R.p, "#rpk-fee", "free"); await fill(R.p, "#rpk-url", "https://rosa.example/me");
await click(R.p, '#rpk-arr input[value="volunteer"]'); await click(R.p, "#rpk-list");
await click(R.p, "#rpk-sign");
ok("without a disclosure she cannot sign", /relationship/i.test(await T(R.p, "#rpk-m2")), await T(R.p, "#rpk-m2"));
await fill(R.p, "#rpk-dis", "Independent. No tie to any business."); await click(R.p, "#rpk-sign");
ok("she signs with her passkey and gets a code starting lgtie-reviewer2.", await until(async () => /^lgtie-reviewer2\./.test(await R.p.$eval("#rpk-code", e => e.value).catch(() => ""))), await T(R.p, "#rpk-m2"));
const code = await R.p.$eval("#rpk-code", e => e.value);
await click(R.p, "#rpk-pub");
ok("she publishes it to the relay", await until(async () => /Published to 1 relay/.test(await T(R.p, "#rpk-m3"))), await T(R.p, "#rpk-m3"));

await go(V.p, "#directory");
ok("anyone then sees her in the directory, marked passkey, self-listed", await until(async () => /Rosa Mensah/.test(await T(V.p, "main")) && new RegExp("passkey account\\s*#" + ID).test(await T(V.p, "main")) && /self-listed/i.test(await T(V.p, "main"))), await T(V.p, "main"));
ok("the menu links to Reviewers, and the directory has a Become a reviewer card with passkey and wallet choices", /Reviewers/.test(await T(V.p, "#nav")) && !!(await V.p.$('#dr-join a[href="#reviewer/passkey"]')) && !!(await V.p.$("#dr-wallet")), await T(V.p, "#dr-join"));
ok("it says she needs no wallet", /no wallet needed/.test(await T(V.p, "main")));
await go(V.p, "#reviewer/pk" + ID);
ok("her record page shows the signed profile and the account", await until(async () => /Rosa Mensah/.test(await T(V.p, "main")) && new RegExp("signed by passkey account #" + ID).test(await T(V.p, "main"))), await T(V.p, "main"));
ok("and chain statistics for her", await until(async () => !/Reading cases/.test(await T(V.p, "#rpk-stats")), 120000), await T(V.p, "#rpk-stats"));

await go(OTHER.p, "#directory"); await until(async () => !!(await OTHER.p.evaluate(() => window.TB_RID && window.TB_PASSKEYS && window.TB_PASSKEYS.accountKeys)));
const forged = await OTHER.p.evaluate(async (c, id) => { const R = window.TB_RID, keys = i => window.TB_PASSKEYS.accountKeys(i); const o = JSON.parse(atob(c.slice(R.PREFIX2.length).replace(/-/g, "+").replace(/_/g, "/"))); o.i = String(id + 1); const code2 = R.PREFIX2 + btoa(JSON.stringify(o)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); return await R.parsePk(code2, keys); }, code, ID);
ok("the same signature under another account number is refused", forged.ok === false, JSON.stringify(forged));
ok("the real code verifies on a stranger's phone against the chain", await OTHER.p.evaluate(async c => (await window.TB_RID.parsePk(c, i => window.TB_PASSKEYS.accountKeys(i))).ok, code) === true);
ok("no page errors", errs.length === 0, errs.join("; "));
console.log(fails ? fails + " FAILED" : "all passed"); await b.close(); try { relay.close && relay.close(); } catch (e) {} process.exit(fails ? 1 : 0);
