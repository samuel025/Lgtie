# Optional escrowed reviewer fees (Wave 2.5): design

Status: **built, tested and deployed on X Layer: version 2 at `0x498508ffAE6c61DAf2ce51A17380B0EE923923d1` (Nov 30, 2026), unaudited, beta.** The first version `0xec7D7EC8F447C33538e8841e82BE6daA551EF16D` (Nov 29) never held anything and is no longer used by the site. `contracts/src/ReviewerEscrow.sol` (9,935 bytes), 18 contract tests (`contracts/test/ReviewerEscrow.t.sol`), `scripts/deploy-escrow.sh` (preflight is read-only against mainnet; deploy is one transaction), the site page `#escrow/<case>` (`site/escrow.js`), and an end-to-end browser test on a fork (`tests/browser/escrow.mjs`, 73 checks). It is **optional**: the other ways of paying a reviewer (direct payment, volunteering) stay exactly as they are. **It is unaudited and would hold other people's money; section 7 still applies before anyone else uses it.**

### Version 2 (deployed Nov 30, 2026)
The first deployment (`0xec7D…F16D`) required fee terms on the case, so it could not hold a fee for a reviewer **named in the agreement**, which is the usual path from a deal link: `TiebreakCaseV8` refuses new proposals for such a case ("the agreement fixed the reviewer"), so no fee terms can ever be recorded. Version 2 drops that requirement. It is just as safe: a reviewer fixed by the agreement can never be replaced, so the binding (reviewer, and a zero terms fingerprint) cannot change; the escrow's own amount is the fee everyone sees. The case card now offers the escrow for such a reviewer, the deal page mentions it, and the wallet actions on the case page link to it. These appear only when `site/config.js` marks the escrow as `v: 2`, which `scripts/deploy-escrow.sh` writes. The first deployment holds nothing, so replacing it loses nothing. Tests: 20 contract tests (2 new), and the browser test now also runs the deal-link path with a named reviewer.

### What changed from the design below, and why
`TiebreakCaseV8` is already deployed and has no owner, so it cannot gain the `payout` field or `appointmentView` from section 5. The escrow therefore reads only what V8 already exposes, which turns out to be enough:
- **Bound to one case contract**, fixed at deployment (the live `TiebreakCaseV8`), instead of trusting any contract that billing lists as Active. V8 itself has no owner, so this is simpler and removes a dependency.
- **"Decided by the reviewer"** = status Final **with at least one disputed question**: in V8 the only way such a case becomes Final is the reviewer's decision. Final with nothing disputed = the sides agreed (refund). Expired = refund.
- **The appointment** = the reviewer and terms fingerprint recorded on the case. After acceptance they cannot change, so any difference means the appointment changed (refund, at once).
- **The payout address** lives in the escrow: a wallet reviewer's default is their wallet (they can change it); a passkey reviewer **signs** it (`setPayoutSigned`, checked by `PasskeyRegistry` and bound to this escrow contract), and anyone submits it. It can be set any time before the fee is sent.
- **Withdrawing** is allowed only while the case is still waiting for answers and the reviewer has not accepted. Once a dispute is waiting for review, or the reviewer accepted, the money stays until the case ends, so nobody can pull it just before a decision.
- **A volunteer** reviewer (accepted with "no fee") means the escrow refunds; a new escrow cannot be made for them.
- Settlement only records the outcome; `payReviewer` and `refund` send the money (pull payments, one recipient cannot block another), guarded against reentrancy, and a token that delivers less than asked is refused.
- **One thing a reviewer must check:** an escrow made before the dispute (case still waiting for answers) can be withdrawn until they accept. The reviewer's screen tells them to check it is fully funded before accepting; once they accept it is locked.

### Escrow is the only way to pay a reviewer (Dec 1, 2026)
Direct payment left the business with no way to know how to pay a reviewer it found in the directory, so the site now pays every reviewer fee through this escrow, funded by the business; a reviewer can otherwise only volunteer. Appointment terms state the amount and that the business pays it through the escrow; a deal link can carry the fee; the reviewer's Accept stays locked until the escrow is fully funded; and the "I've been paid" confirmation and the direct-payment options were removed. The contract did not change.

## 1. What it is, and what it is not
A small, separate contract, `ReviewerEscrow`, that holds a reviewer's fee in a stablecoin **by rule, not by anyone's decision**:
- the fee is paid to the reviewer when **the reviewer decides the case**;
- it is **refunded** to whoever put it in if the case expires, if the sides agree and no reviewer was needed, or if the appointment is replaced.

LGtie is **not a custodian**. The contract has **no owner, no admin key, no fee, no pause and no upgrade path**. Nobody, including LGtie, can move the money except by the rules above. LGtie still takes **no cut**.

It does **not** judge the reviewer's work. It guarantees "paid if they decide, refunded if nobody does". A poor decision is still a decision.

## 2. Why optional, and who it suits
- **Passkey-only people have no funds**, so they cannot deposit. Escrow fits a **business-sponsored** fee best (the business has a wallet). For a **split**, a side without funds can have the other side, or a friend, fund its share.
- Many deals are paid off-chain (bank, mobile money). Those keep using direct payment.
- A reviewer can mark their listing "escrow only", "escrow or direct" or "direct only", and each appointment says which is used.

## 3. How an escrowed appointment works
1. The sides propose and approve a reviewer and fee terms, as in the appointment design. The terms say the fee is **escrowed**, with the amount and token.
2. Anyone creates the escrow for that appointment and the payers **fund** it (each deposits their share).
3. The reviewer sees **"fully funded: 20 USDT locked"** on-chain before deciding whether to accept. Accepting is still their free choice.
4. The case runs as normal. When it ends, anyone triggers **settlement**; the contract reads the outcome from the case contract and either credits the reviewer or credits each payer's refund.
5. Money is **pulled**: a credited person (or anyone on their behalf) calls `claim`, so one frozen or failing recipient cannot block anyone else.

## 4. The contract: `ReviewerEscrow`

### 4.1 Fixed at deployment (immutable)
- **One token** (the same USD₮0 as billing), a **maximum amount per escrow** (suggested 100 USDT, chosen before the audit; it bounds the damage of any bug), and the address of the **billing contract**, used only as the list of official case contracts (4.2).

### 4.2 Which case contracts it trusts
An escrow may reference a case contract only if `billing.caseState(contract) == Active`: the same public, seven-day process that decides which case contracts may charge. So the trust anchor is already published, delayed and revocable, and a payer cannot point an escrow at a fake "case contract" that says whatever they like. A reviewer can check that one fact on-chain.

### 4.3 Data and functions
```
struct Escrow {
    address caseContract; uint256 caseId;
    Party   reviewer;      bytes32 termsHash;      // the appointment it is bound to
    address payout;                                   // where the reviewer is paid (set by the reviewer when accepting; see 5)
    uint256 amount;        uint256 funded;
    State   state;                                    // Funding, Paid, Refunded
}
create(caseContract, caseId, amount)                  // reads the appointment from the case contract and binds to it; the amount is within the cap
fund(escrowId, amount)                                // transferFrom the caller; records who put in what; only while Funding and not over the amount
withdraw(escrowId)                                    // a funder takes back THEIR share, only while the reviewer has not accepted yet
settle(escrowId)                                      // anyone, once the case has ended or the appointment has changed (4.4)
claim(address who)                                    // anyone; sends `who` whatever has been credited to them
```
There is no function that sends money anywhere else.

### 4.4 Settlement rules (the whole of the logic)
Read from the case contract (a view added in 5): the current appointment (reviewer, terms fingerprint, payout, accepted) and the **outcome**.

| Situation | Result |
|---|---|
| The case was **decided by the reviewer** the escrow is bound to, and they had accepted | credit the **payout** address the full amount; state Paid |
| The case **expired** | credit every funder their own contribution; Refunded |
| The sides **agreed**, so no reviewer was needed | credit every funder their own contribution; Refunded |
| The **appointment changed** (reviewer declined or was replaced, or terms differ) | credit every funder their own contribution; Refunded (allowed at once, without waiting for the case to end) |
| The case is **still open** and the appointment is unchanged | `settle` reverts |

If the escrow was never fully funded when the case ends, whatever was put in is refunded. **No partial release** in the first version (see 8).

### 4.5 Safety rules
- **Pull payments** and the checks-effects-interactions order, plus a reentrancy guard, because tokens call back into contracts.
- Tokens that return nothing are handled as in billing.
- **A decision cannot be paid twice** (state), a refund cannot be claimed twice (credit cleared before sending).
- The contract **never holds more than it was given** (a test checks its balance equals the sum of open escrows and unclaimed credits after every kind of sequence).
- A reviewer's payout can be any address they choose, so a passkey-only reviewer needs no wallet of their own to be paid.

## 5. What the case contract (V8) must add
Small and stays within the size margin (the prototype has 1,503 bytes spare, so each addition is measured):
1. **`payout`**: the address a reviewer names when accepting (`acceptAppointment(id, termsHash, volunteer, payout)`; a wallet reviewer's default is their own address). Stored with the appointment.
2. **A read-only `appointmentView(id)`**: reviewer, terms fingerprint, payout, accepted, and an **outcome** (`Pending`, `DecidedByReviewer`, `ClosedWithoutReviewer`, `Expired`) that the escrow reads. No money moves through the case contract.
3. The reserved `receiptRef` field holds the **escrow id**, so the case page can show "fee escrowed: funded / paid / refunded".

## 6. The site
- **Appointment screen:** a "Pay through escrow (optional)" choice with the amount; a wallet-connected payer funds their share; each side sees who has funded what.
- **Reviewer's screen:** "Fully funded: 20 USDT locked, released when you decide, refunded if nobody does" before they accept; they choose their payout address.
- **Case page:** the escrow state, and a **Claim** button for anyone with credit (refund or payment).
- **Directory:** a listing can say "escrow only / escrow or direct / direct only". It stays the reviewer's own statement.
- All wording says plainly: LGtie holds nothing and takes nothing; the contract pays by its rules; it does not judge the quality of a decision.

## 7. Before it holds real money
1. **An independent audit** of `ReviewerEscrow` and the V8 additions. The current contracts are unaudited and hold no funds; this one would.
2. **Legal advice** on holding funds for others, even by code with no admin, in the places we expect to use it.
3. The **per-escrow cap** in the code, and a clear "beta" label with the cap shown on the screen.
4. The full test plan (9) passing, including the balance invariant.
5. A real run with small amounts on mainnet by the project's own wallets before anyone else uses it.

## 8. Open questions
1. **Partial release.** Paying half when the reviewer accepts and half on decision discourages ghosting more, but leaves part of the money with a reviewer who then disappears. First version: all on decision. Is that right?
2. **The cap**, and whether it should differ by arrangement.
3. **A fee when the sides settle on their own.** Today a reviewer who prepared but was not needed gets nothing (full refund). A small "standby" share would be fairer to them and is a deliberate choice, not a default.
4. **Who may create** an escrow: anyone (as designed), or only a side of the case?
5. **Which audit firm and which jurisdictions** for legal advice first.

## 9. Test plan
- **Settlement table, row by row**, including the cases where the reviewer accepted and the case expired, and a changed appointment.
- Funding: exact amounts, a third person funding, over-funding refused, funding after settlement refused, withdrawing before and after acceptance.
- **Balance invariant:** after every sequence, the contract's token balance equals open escrows plus unclaimed credits, and never goes down except by a claim.
- Reentrancy with a malicious token; a token that returns nothing; a recipient that cannot receive (the others are unaffected).
- A case contract that is not Active in billing cannot be referenced; one revoked after funding still refunds.
- A passkey-only reviewer is paid at a payout address they named; a refund goes to the original funder, not to anyone else.
- Cap and token are immutable; there is no function that can change them or take money out.
- A browser test on a fork: business-sponsored escrow end to end with a passkey-only reviewer, and a split with one side funded by a friend.
