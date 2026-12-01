# LGtie

**Settle disputes fairly, with rules everyone can see first.**

> **[Open the live app](https://lgtie.vercel.app/)** · **[A real case settled on X Layer](https://lgtie.vercel.app/#case/1)** · [Fictional support page with the embedded checker](https://lgtie.vercel.app/embed-demo.html) · [Features in detail](docs/FEATURES.md)

Built for the **X Layer TapeOut Accelerate** hackathon. It is early software: the contracts are unaudited, it holds no funds and it has no customers yet.

## Pitch

LGtie is a **dispute layer for published rules**. A business publishes its rules as yes or no questions on X Layer, before anything goes wrong. If a dispute comes, both sides answer the same questions, and **only the questions they disagree on** go to a neutral person both agreed on. The published rules turn the final answers into a result and a reason that **anyone can re-run for free**. There is no server and no escrow, and a customer uses a **passkey** and does not need a wallet.

It is the step between "we disagree" and "we go to court": cheap, fast, and decided by rules nobody could change afterwards.

## Problem

When a claim or a report is disputed (a warranty repair, a refund, a bug's severity), the rules usually live inside one side's own process.

- Both sides argue about the **whole outcome**, not the one fact they actually disagree on.
- Nobody can show afterwards that the rules were **applied the same way every time**.
- The person who decides is often **one of the parties**.
- Courts and arbitration are slow and costly for small amounts, so most small disputes are settled by whoever has the most power.

## Solution

1. The business **publishes its rules in advance** as yes or no questions. Once published they cannot be changed quietly.
2. Both sides **agree up front** on those rules, on a neutral reviewer (who can sign a named, checkable identity) and on the time limits. A reviewer can also be left open and agreed together if a dispute starts.
3. If a dispute comes, **both sides answer the same questions**. Where the answers match, it is settled.
4. **Only the disputed questions** go to the reviewer. Nothing else.
5. The published rules give a **result and a reason**. Anyone can recompute it and get the same result.

A customer uses a passkey and does not need a wallet, and two people can even sign a deal with passkeys alone, with nothing recorded on X Layer unless there is a dispute. LGtie never holds anyone's money, and it cannot tell whether someone is telling the truth; the reviewer settles the facts the two sides disagree on.

<p><img src="docs/img/home.png" alt="LGtie home page running the real published warranty circuit: tap an answer and the result and reason change" width="100%"></p>
<p><sub>The home page runs the real published warranty circuit: tap an answer and the result and the reason change.</sub></p>

## Who it's for

LGtie suits disputes that come down to a handful of yes or no facts and recur for the same business.

| Target | The dispute | Starting template |
| --- | --- | --- |
| **Online shops and marketplaces** | Returns, refunds, items not as described | Second-hand sale |
| **Electronics, appliance and repair businesses** | Warranty claims | Warranty claim (live on X Layer) |
| **Freelancers, agencies and their clients** | Is a milestone delivered and accepted, and what is owed | Freelance milestone |
| **Landlords and property managers** | Rental deposit deductions | Rental deposit |
| **Crypto protocols and bug-bounty programmes** | How severe is a reported vulnerability | Bug bounty severity |
| **Any business with its own recurring claims** | Rules of its own | Write your own in the builder |

The buyer is the business, which publishes the rules and subscribes. The customer, buyer or researcher on the other side joins with a passkey and pays nothing to take part.

## Architecture

```mermaid
%%{init: {"flowchart": {"htmlLabels": false, "padding": 20}, "themeVariables": {"fontFamily": "Arial, Helvetica, sans-serif"}}}%%
flowchart TD
    B["Business writes rules"] --> C["Rules compiled to a circuit"]
    C --> P["TapeOut processor runs it"]
    B --> RR["Rule set registry"]
    RR --> AR["Agreement: rules, reviewer, deadlines"]
    CU["Customer: wallet or passkey"] --> AR
    AR --> CASE["Case contract: both sides answer"]
    CASE -->|answers match| S["Settled"]
    CASE -->|answers differ| R["Reviewer answers only those"]
    R --> RES["Result and reason"]
    P -.-> RES
    S --> V["Anyone can re-run it"]
    RES --> V
    CARD["Signed card, off-chain"] -.->|recorded only if there is a dispute| AR
    CASE -.->|fee| BILL["Billing: pays the treasury"]
```

- **A static site.** No server and no database: the web app, the rule compiler and the checks run in the browser (`site/`). The built site is one page in `dist/`.
- **Rules are data, not code.** A rule set compiles to a small circuit of NAND gates and is stored on the existing **TapeOut processor**, so it cannot hold hidden state or an admin key.
- **Contracts** (`contracts/`, Foundry): `RuleSetRegistry`, `AgreementRegistry` (and V2), `TiebreakCase` V3 to V8, `PasskeyRegistry`, `LGtieBilling` and `LGtieBillingV2`, `FactSpecRegistry`. `AgreementRegistryV3` lets a passkey account propose an agreement, not only accept one. `AgreementRegistryV4` adds agreement cards (a deal both passkeys sign off-chain, recorded only if needed) and `TiebreakCaseV7` lets the reviewer be agreed after a dispute starts. `TiebreakCaseV8` (a reviewer who uses only a passkey, appointed with fee terms that both sides and the reviewer approve) and `LGtieBillingV2` (new case contracts added through a seven-day public delay, so subscribers are never reset again) are live. A passkey reviewer can sign a profile and list in the directory, with no wallet. V4 accepts only the official processor and lets a party be a passkey account, using X Layer's built-in P-256 check.
- **No wallet for customers.** A passkey signs each action; any wallet (usually the business's) submits it and pays the small fee. Signed actions travel through public Nostr relays to the business's inbox. Every signed step is also published, so it waits on the case or agreement page with a **Submit with my wallet** button: the business opens the case and submits, and nobody forwards links (the link stays as a fallback).
- **Optional bridge** (`bridge/`): a script a business runs itself to forward those messages to Slack, Discord or any webhook.

The contract addresses and what is live are listed [below](#live-on-x-layer-chain-196).

<p><img src="docs/img/case.png" alt="A decided case on X Layer: six answers matched, one differed, so only that question went to the reviewer" width="100%"></p>
<p><sub>A real case on X Layer (played by the project's builder, so a demonstration, not a customer). Six answers matched, one differed, so only that question went to the reviewer.</sub></p>

## What makes it different

- **Neither side is forced to accept the other's reviewer.** A reviewer takes effect only when both sides accept it. One named in the agreement cannot be swapped afterwards, and an agreement card can leave it open to be agreed together if a dispute starts. Before accepting, a person sees who the reviewer is, their signed identity and their own declaration of any relationship with the parties, with a plain warning if there is only a wallet address.
- **Fewer disputes by design.** A rule set can mark questions that need no human, such as "was the evidence attached in time?" or "does this on-chain value meet the agreed threshold?". The contract answers those itself, the sides cannot dispute them and a reviewer cannot change them. It decides only when something was recorded or what a chain says, never whether evidence is true. [Design](docs/AUTO-QUESTIONS.md).
- **Only the disagreement is judged.** Matching answers settle at once; a neutral person answers only the questions the sides differ on, and must write reasons and declare no conflict of interest first.
- **The rules cannot be changed quietly.** Rule sets are permanent; a change is a new version with a public history, and an agreement stays bound to the exact version it accepted.
- **A formal proof, not a few examples.** The compiled circuit is proved equal to the written rules for every possible set of answers (a decision-diagram check, run in the browser and on the circuit read back from X Layer). A 40-question policy takes about 0.1 seconds. [How it works and its limits](docs/VERIFICATION.md).
- **Anyone can replay it for free.** The result is computed on-chain by the processor and re-checkable by anyone; other contracts can read a decision with `verdict(id)`.
- **No wallet for the customer.** Passkeys, with signed approvals that cannot be altered, replayed or moved.
- **A reviewer directory.** Reviewers list themselves with a signed profile (specialties, how they can be paid, availability with its confirmed date); anyone can find one at `#directory` and fill their address in from the deal-link page, the invite page or a case. **To become a reviewer**, open `#directory` and choose a passkey (no wallet, at `#reviewer/passkey`) or a wallet; either way you sign a short profile, publish it and tick the listing box. A reviewer with only a passkey can be appointed after a dispute starts, with fee terms both sides approve, and decides by signature. Every listing says it is self-listed and not checked by LGtie. LGtie takes no cut and never holds a reviewer's fee, and there are no ratings: a reviewer's record is counts read from the chain, with percentages only after five different parties. [Design](docs/REVIEWER-DIRECTORY.md).
- **Named reviewers.** A reviewer signs a name and a public page with their wallet, checked in the browser with no server and no contract change.
- **Rules you can trust before publishing.** An offline rule check flags judgement words, missing evidence and rules that can never fire; five ready-made templates (second-hand sale, freelance milestone, rental deposit, bug bounty, warranty) and a contract clause generator help a business start.
- **No server and no custody by LGtie.** Nothing to breach or shut down. A reviewer's fee is paid by the business into `ReviewerEscrow` (at `0x4985…23d1`, beta and unaudited), a contract with no owner that takes nothing: it pays the reviewer only if they decide the case and returns the fee to the business otherwise. [Design](docs/ESCROW-DESIGN.md).

Other entries also compile rules to TapeOut circuits; we do not claim to be first at that. What we have not seen elsewhere is the dispute process built around the rules.

## Features

**For a business**
- **Submit from the case page.** Every step the customer or reviewer signs waits on the case, agreement or escrow page under "Signed steps waiting to be submitted"; the business taps **Submit with my wallet**. No links to pass around.
- **One button to pay the reviewer.** **Put the fee in escrow** creates the escrow, allows exactly the fee and puts it in, with the amount filled in from the agreed terms or the deal link.
- **Rule builder.** Write questions and rules in a guided builder (a click-to-cycle grid), test them, and publish with one click. A built-in rule check warns about vague wording, missing evidence and rules that can never fire.
- **Templates.** Second-hand sale, freelance milestone, rental deposit, bug bounty and warranty, each with a free checker and a message to send the other side.
- **Formal proof.** The compiled circuit is proved equal to your written rules for every possible set of answers, and can be checked again from the circuit stored on X Layer.
- **Embeddable checker.** Put the claim checker on your own website with one line, so customers get a result and a reason without leaving your page (see below).
- **Agreements and cases.** Agree rules, a neutral reviewer and deadlines up front, then open as many cases as you need under one agreement. A business inbox collects what customers sign with a passkey.
- **Contract clause.** Generates a short clause for your written contract that points disagreements at the published rules. It is a template, not legal advice.
- **Signed deals with no wallet and no fee.** A deal link can carry a passkey signature from each side (an agreement card). The signatures travel by themselves: the sender sends one link, the other person signs, and the sender's open page (or My signed deals) shows it and asks them to sign to finish; the finished card appears on the other phone the same way. They go through public relays encrypted with a key that only the deal link holds, and a chat message stays as a fallback. Nothing is recorded on X Layer unless there is a dispute; then anyone with a wallet records the card (and pays the small fees), and the reviewer can be agreed after the dispute starts. [How it works](docs/AGREEMENT-CARDS.md).
- **Deal links.** On any template, "Create deal link" makes a chat-ready message and a link to send on WhatsApp, Telegram or email before money moves. The other person opens a page with the deal, the yes/no questions and a free checker, and agrees with a passkey. The details stay in the link after the `#`, so the page sends them to no server, and chat apps show a preview card for the template. [How it works](docs/FEATURES.md).
- **Reviewer fees: escrow, or a volunteer.** A reviewer is paid in exactly one way: the business puts the fee in `ReviewerEscrow`, a contract with no owner and no fee, and it is paid to the reviewer only if they decide (every other ending returns it to the business). The customer never pays and is never asked to. A reviewer can also volunteer, with no fee. The fee can be set on the deal link up front, or in the appointment terms when a reviewer is chosen after a dispute starts; the reviewer cannot accept until the fee is locked. A passkey-only reviewer names any address to be paid at (even an exchange deposit address) by signing it. Beta, unaudited, at most 100 USDT per escrow. [How it works](docs/ESCROW-DESIGN.md).
- **Automatic questions.** A publisher marks questions the chain answers (evidence attached in time, case opened by a date, or a value read from another contract) at `#auto/<rule set number>`, with a review screen before writing it once. Case pages mark them "Answered by the chain" and do not ask the sides about them.
- **Pricing and subscriptions** on the `#pricing` page.

**For a customer**
- **No wallet.** Join with a passkey (the fingerprint, face or PIN that unlocks your phone) and approve each step on your own device.
- **Check a claim** and see the result and the reason, with nothing to install.
- **My signed deals.** Agreement cards you have signed are saved on your phone, with whether each has been recorded on X Layer.
- **My cases, in order of what needs you.** A "Needs you now" list at the top (answer case #2, accept agreement #4, decide as reviewer), open cases before closed ones, and a short summary per agreement with the reviewer shown by name. The phone remembers its account, so the list appears without a passkey prompt, and a small count on the My cases menu link says how many things are waiting. It warns before a second case is opened under the same agreement.
- **Start a dispute from the card.** Once a signed deal card is recorded on X Layer, its page offers **Start the dispute with my passkey** right there; the page notices by itself when someone records it.
- **Nothing to paste.** When a reviewer is appointed after a dispute starts, the fee terms reach both sides and the reviewer by themselves and are checked against the fingerprint on-chain before anyone approves or accepts.
- **A receipt** for any decided case: a one-page record of who answered what and who settled each question, printable as a PDF.

**For a reviewer**
- **A decision form** where the reviewer sees only the questions the sides disagree on, and must write reasons and declare no conflict of interest before deciding.
- **No wallet needed.** A reviewer can use only a passkey: sign a profile at `#reviewer/passkey`, list in the directory, accept an appointment and decide by signature, while anyone with a wallet submits.
- **Paid if they decide.** The reviewer's Accept button stays locked, saying "Waiting for the business to put your fee in escrow", until the fee is fully funded (or the terms say they volunteer). Once they decide, anyone settles and the fee goes to their payout address. Both sides see the fee's status on the case: locked, paid, or returned.
- **Named payout at acceptance.** A reviewer who uses only a passkey names where to be paid (any address, even an exchange deposit address) on the same screen where they accept, and signs both in one visit.
- **Registered by a link, not a code.** A reviewer who makes a passkey gets a link to send to whoever registers them (`#pk/register/…`): they tap it and press one button. Customers never need this, because signing a deal link creates their account when the card is recorded.
- **A named profile**, signed with their wallet or passkey, with a declaration of any relationship to the people they may judge. It shows next to their address on agreements, cases and receipts, and in a "who will decide?" box shown before anyone accepts an agreement.
- **An evidence list** the reviewer's statement can be checked against, to show which evidence existed before the decision.

**For anyone**
- **Replay for free.** Anyone can re-run a decided case from the published rules and get the same result.
- **Version history** for every published rule set, so a change is always a new version and an agreement keeps the one it accepted.

### Put it on your own website

```html
<div></div><script src="https://lgtie.vercel.app/embed.js" data-checker="warranty" async></script>
```

A checker box then appears on your page that asks the warranty questions and shows the result and reason. Replace `warranty` with another published rule set. Add `data-flow="join"` to let customers create a passkey on your page, or `data-flow="mine"` to show a customer their own cases.

The box is a sealed frame from LGtie's site. Your page cannot read what is inside it, and the frame and your page exchange only two checked messages. Passkeys are tied to the site's address, so the passkey flow always runs inside LGtie's frame. See a complete example at [the Acme demo page](https://lgtie.vercel.app/embed-demo.html), and the code in `site/embed-demo.html`.

## Business model and revenue

LGtie holds no money and takes no cut of any dispute. It earns from using the system, through two payments built into the contracts (`LGtieBillingV2` and `TiebreakCaseV8`) and paid in USDT on X Layer:

| Plan | Price | What it covers |
| --- | --- | --- |
| **Pay as you go** | 3 USDT per case | Paid by whoever opens the case |
| **Business** | 29 USDT a month, or 290 a year | 50 cases a month under the business's agreements, including cases its customers open |
| **Pro** | 99 USDT a month, or 990 a year | 300 cases a month, for protocols and programmes with a steady flow |

- **Paid straight through.** Each payment goes from the payer to the treasury in the same transaction. The billing contracts never hold funds (only the optional reviewer escrow does, and LGtie takes nothing from it), and a test checks that they hold exactly nothing after every kind of payment.
- **A business cannot block a customer.** If the business has no subscription, whoever opens the case pays the fee, so a business that does not pay can never stop a customer from opening a dispute.
- **Prices are capped in the code.** The owner can change prices, but never above 10 USDT per case, 500 per month and 5,000 per year, and ownership moves in two steps.
- **No auto-renew**, because there is no server to charge anyone. Subscribe again before a plan ends.
- **Where it shows.** The `#pricing` page has the plans and the subscribe buttons. When someone opens a case, the page makes the fee payable first (one approval, then the case), and says when a subscription covers it.
- **How the prices were chosen.** Comparable services charge far more because they include human judges: AAA consumer arbitration filing fees are $225 to $375 plus the arbitrator, and Modria launched at $200 to $5,000 per case. LGtie sells only the software, because the reviewer is paid directly by the parties.

## Live on X Layer (chain 196)

**What the site uses now**

| Contract | Address |
| --- | --- |
| TapeOut processor (existing, reused) | `0x9e2849c04a513fe64db07521cbe52d078d905c0e` |
| Warranty rules | circuit #13: 7 questions, 39 logic gates, checked against the written rules on all 128 situations |
| `RuleSetRegistry` | `0x25E87D367316038a2d3B6A4fe3d58AA453D4c219` (rules #1 is "Warranty claims") |
| `PasskeyRegistry` | `0xC3c0E2Fa6D8452A14063c01DC50159487E78522E` |
| `FactSpecRegistry` | `0x735021f45B93ecb23B006B57795b455703f27542` (a rule set's publisher writes once which questions the chain answers) |
| `AgreementRegistryV4` | `0x2Fc18c3E2adAFEF0659Ac8A693b245d50c0E4A7F` (agreements; a passkey can propose; agreement cards are recorded here) |
| `TiebreakCaseV8` | `0xf13093e47C9b4E58d09540DcF29E7d71194fD881` (cases; a reviewer can be a passkey account, agreed up front or appointed after a dispute starts, with fee terms both sides approve) |
| `LGtieBillingV2` | `0x2DA82F79CAF744E2B7b264BD921Fa2F07bf0aEe5` (pays USD₮0 `0x779D…3736` straight to the treasury `0x0aE1…8fD5`; holds nothing; charges only from case contracts activated through a seven-day public delay; linked to `TiebreakCaseV8`) |
| `ReviewerEscrow` | `0x498508ffAE6c61DAf2ce51A17380B0EE923923d1` (optional, beta, unaudited: holds a reviewer's fee until the case ends, including for a reviewer named in the agreement; no owner, no fee, 100 USDT cap per escrow; bound to `TiebreakCaseV8`. Replaces the first version `0xec7D…F16D`, which never held anything) |

**Earlier versions** (superseded; their agreements and cases stay readable on the site)

| Contract | Address | What it was |
| --- | --- | --- |
| `AgreementRegistry` | `0xC3e61E38d977Be9e9B4649e5965892bF6f675180` | the first agreements |
| `TiebreakCaseV3` | `0xF6C636e1f08bdE711d1FDdc40eb23DEa7719Ec67` | wallet parties only; used by the real case |
| `AgreementRegistryV2` | `0x802995325A576b69175DCE24e8D643553C9ba2ed` | the other party can be a passkey account |
| `TiebreakCaseV4` | `0x178bB4ddC548F3456bD5AE2de7Abe67A8DCb02d0` | wallet or passkey parties; official processor only; free |
| `LGtieBilling` + `TiebreakCaseV5` | `0x03a36B3183b2Be2dCe7F821db674DeD9B6C003De` · `0x1c261952b583fc6DA59e1525Ff52c15b39eD146a` | V4 plus billing |
| `LGtieBilling` + `TiebreakCaseV6` | `0xC9dC6cfC3bCf55E3092072f376BD56374330d9Bf` · `0xe3286A52E70fd5399FC50A212BBc07e3BeF80d36` | V5 plus automatic questions |
| `AgreementRegistryV3` + `LGtieBilling` + `TiebreakCaseV6` | `0xd8506F400064086ddfD98195bDd4DDb287bCE790` · `0x63a4972f4e34ac588698Dc0f3101578a318D836F` · `0x61Cb55451028AEf609461e6b258DeCbA87D42eCf` | a passkey can propose |
| `LGtieBilling` + `TiebreakCaseV7` | `0xA8C3A268b6427754e6209A4E235c1F173eb2F07d` · `0xeB56EC9462B07Bdc5461117Ac141Fba41B155f7A` | V6 plus a reviewer who can be agreed after a dispute starts; replaced by V8 and billing V2 (subscribers re-subscribe once to the new billing contract) |

The contract names keep the project's earlier name, Tiebreak. There is one real run on mainnet (agreement #1 and case #1), played by the project's builder; there is no real passkey case yet. `node tests/mainnet-verify.mjs` checks circuit #13 against the rules for all 128 situations, read-only.

## Try it (no wallet needed)

| What | Where |
| --- | --- |
| Check a warranty claim and see the result and the reason | https://lgtie.vercel.app/#check/warranty |
| A real case settled on X Layer, and its printable receipt | https://lgtie.vercel.app/#case/1 · https://lgtie.vercel.app/#receipt/1 |
| A fictional support page with the passkey flow embedded | https://lgtie.vercel.app/embed-demo.html |
| Ready-made templates (second-hand sale, freelance, rental deposit, bug bounty, warranty) | https://lgtie.vercel.app/#templates |
| Every published rule set and its version history | https://lgtie.vercel.app/#rules |
| Prove a circuit on X Layer implements its rules | https://lgtie.vercel.app/#verify |
| Find a reviewer, or list yourself as one | https://lgtie.vercel.app/#directory |
| Become a reviewer with only a passkey (no wallet) | https://lgtie.vercel.app/#reviewer/passkey |
| Make a deal link to send on WhatsApp or Telegram (try the Warranty template for a signed card) | https://lgtie.vercel.app/#deal/warranty |
| Prices and plans | https://lgtie.vercel.app/#pricing |
| Everything a business can do | https://lgtie.vercel.app/#for-business |

## Run it yourself

```
cd site && python3 -m http.server 8090        # then open http://localhost:8090
node tests/rules.test.mjs                      # rule engine
node tests/pkcore.test.mjs                     # passkey encoding, checked against Foundry's cast
node tests/reviewer.test.mjs                   # reviewer statements and blind review
node tests/nostr.test.mjs                      # Nostr signatures, against the official test vectors
node tests/verify.test.mjs                     # the formal check: agrees with brute force on 400 random policies and 3,000 corrupted circuits
node scripts/verify-circuit.mjs warranty --circuit 13   # read circuit #13 from X Layer and prove it equals the warranty rules
node tests/lint.test.mjs                       # the rule check
node tests/templates.test.mjs                  # the five templates
node tests/autoq.test.mjs                      # automatic questions: the reference the contracts are checked against
node tests/directory.test.mjs                  # the reviewer directory's statistics
node tests/reviewerid.test.mjs                 # named reviewers: wallet signatures, profile codes
cd contracts && forge test                     # 579 contract tests, including billing, cards, appointments, escrow and automatic questions (many run on a fork of X Layer and need network access)
node tests/mainnet-verify.mjs                  # read-only check of circuit #13 on X Layer
```

Browser tests are in `tests/browser/`; see its README for what they need. **Deploy:** the site is static. `node scripts/bundle.mjs` rebuilds `dist/` from `site/`; on Vercel keep the Framework Preset as **Other** (`vercel.json` serves `dist/`). A passkey is tied to the site's exact address, so decide the final address before anyone creates real passkeys.

## Project layout

| Path | What is in it |
| --- | --- |
| `site/` | The web app, with no server: rules and compiler, builder, cases, agreements, receipts, reviewers, templates, rule check, formal check, passkeys and inbox, deal links, agreement cards, automatic questions, pricing, publishing, embed |
| `contracts/` | Foundry project with the contracts above and their tests |
| `bridge/` | The optional self-hosted bridge |
| `dist/` | The built site, a single self-contained page |
| `scripts/` | Deploy (`deploy-v5.sh` to `deploy-v8.sh`), publish and verify scripts; each deploy has a read-only `preflight` mode. Also the bundler and the generators for the deal preview pages and pictures |
| `tests/`, `test/` | Rule engine, passkey encoding, mainnet check and browser tests |
| `docs/` | [FEATURES.md](docs/FEATURES.md) (every part in detail), [VERIFICATION.md](docs/VERIFICATION.md), [PASSKEYS.md](docs/PASSKEYS.md), [VERDICT.md](docs/VERDICT.md), [SECURITY.md](docs/SECURITY.md), [USING-WITH-CONTRACTS.md](docs/USING-WITH-CONTRACTS.md), [VALIDATION.md](docs/VALIDATION.md), [SUBMISSION.md](docs/SUBMISSION.md), [AUTO-QUESTIONS.md](docs/AUTO-QUESTIONS.md), [AGREEMENTS-V3.md](docs/AGREEMENTS-V3.md), [AGREEMENT-CARDS.md](docs/AGREEMENT-CARDS.md), [REVIEWER-DIRECTORY.md](docs/REVIEWER-DIRECTORY.md) |
