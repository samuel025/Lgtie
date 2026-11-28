#!/usr/bin/env bash
# Deploys the appointment release (docs/WAVE2-DESIGN.md): LGtieBillingV2 (case contracts are added through a seven-day public delay, so a later case contract never
# resets subscribers again) and TiebreakCaseV8 (the reviewer can be a passkey account, and an appointment names the reviewer and a fingerprint of the fee terms,
# approved by both sides and accepted by the reviewer before anyone can decide). It REUSES the live AgreementRegistryV4, PasskeyRegistry, RuleSetRegistry,
# processor and FactSpecRegistry, so agreements and agreement cards keep working. Neither new contract holds funds. Unaudited.
#   scripts/deploy-v9.sh preflight   -> read-only: checks, balance and gas estimates. Spends nothing.
#   scripts/deploy-v9.sh deploy      -> sends THREE transactions (asks for your keystore password each time). You run this yourself.
# Settings (environment variables, defaults in brackets). Amounts are in the token's 6-decimal units, so 3000000 is 3 dollars.
#   TOKEN / TREASURY   [the token and treasury of the newest billing contract in site/config.js (v8, else v7, v6, v5)]
#   CASE_FEE [3000000]   BUSINESS [29000000,290000000,50]   PRO [99000000,990000000,300]
# Existing subscribers do NOT carry over: the new billing contract starts empty, so they subscribe again. This is the LAST time: later case contracts are added with
# proposeCases, a seven-day delay and activateCases, on this same billing contract.
# The first case contract is added at once with bootstrapCases (the delay protects every addition after it), exactly as setCases was trusted before.
# Resume after a partial run: BILLING_EXISTING=0x... scripts/deploy-v9.sh deploy   (reused after a check)
# Test hooks: SIGNER_ARGS="--unlocked --from 0x..." replaces the keystore signer; CONFIG=path writes the addresses elsewhere.
set -euo pipefail
cd "$(dirname "$0")/.."
ACCOUNT="${ACCOUNT:-firsttape}"; RPC="${RPC_URL:-https://rpc.xlayer.tech}"; CHAIN_ID=196; CONFIG="${CONFIG:-site/config.js}"
read -r -a SIGNER <<< "${SIGNER_ARGS:---account $ACCOUNT}"
DEPLOYER="${DEPLOYER:-0x0aE117C07A277D74D9326eb4e33013439dC68fD5}"
cmd="${1:-preflight}"
get() { sed -n "s/.*$1: \"\(0x[0-9a-fA-F]*\)\".*/\1/p" "$CONFIG" | head -1; }
vget() { sed -n "s/.*$1: {.*$2: \"\(0x[0-9a-fA-F]*\)\".*/\1/p" "$CONFIG" | head -1; }
REG="$(get registry)"; PROC="$(get processor)"
PK="$(sed -n 's/.*v4: {passkeys: "\(0x[0-9a-fA-F]*\)".*/\1/p' "$CONFIG" | head -1)"
AG4="$(vget v8 agreements)"; FS="$(vget v8 facts)"
TOKEN="${TOKEN:-}"; TREASURY="${TREASURY:-}"; for v in v8 v7 v6 v5; do [ -n "$TOKEN" ] || TOKEN="$(vget $v token)"; [ -n "$TREASURY" ] || TREASURY="$(vget $v treasury)"; done
CASE_FEE="${CASE_FEE:-3000000}"; BUSINESS="${BUSINESS:-29000000,290000000,50}"; PRO="${PRO:-99000000,990000000,300}"
got=""; for try in 1 2 3 4 5; do got="$(cast chain-id --rpc-url "$RPC" 2>/dev/null || true)"; [ -n "$got" ] && break; echo "RPC did not answer (try $try of 5), retrying…" >&2; sleep 3; done
[ -n "$got" ] || { echo "Could not reach $RPC. It is a network problem, not a problem with the script. Try again, or set RPC_URL to another X Layer endpoint."; exit 1; }
[ "$got" = "$CHAIN_ID" ] || { echo "RPC is not X Layer (chain $CHAIN_ID, got $got). Refusing."; exit 1; }
for v in REG PROC PK AG4 FS TOKEN TREASURY; do [ -n "${!v}" ] || { echo "Could not read $v from $CONFIG (it needs the v8 line: AgreementRegistryV4 and the spec registry)."; exit 1; }; done
[ -n "${SIGNER_ARGS:-}" ] || [ -f "$HOME/.foundry/keystores/$ACCOUNT" ] || { echo "No keystore '$ACCOUNT'. Create one: cast wallet import $ACCOUNT --interactive"; exit 1; }
[ "$(cast call "$TOKEN" 'decimals()(uint8)' --rpc-url "$RPC" 2>/dev/null)" = "6" ] || { echo "$TOKEN is not a 6-decimal token on this chain."; exit 1; }
[ "$(cast call "$AG4" 'MAX_WINDOW()(uint32)' --rpc-url "$RPC" 2>/dev/null | awk '{print $1}')" = "7776000" ] || { echo "$AG4 does not look like our AgreementRegistryV4."; exit 1; }
TSYM="$(cast call "$TOKEN" 'symbol()(string)' --rpc-url "$RPC" 2>/dev/null)"
(cd contracts && forge build >/dev/null)
size() { (cd contracts && forge inspect "$1" deployedBytecode | wc -c | awk '{printf "%d", ($1-3)/2}'); }
for c in LGtieBillingV2 TiebreakCaseV8; do n="$(size "src/$c.sol:$c")"; [ "$n" -le 24576 ] || { echo "$c is $n bytes, over the 24,576-byte limit."; exit 1; }; echo "$c runtime size: $n bytes (limit 24576)"; done
PLACE="0x0000000000000000000000000000000000000001"
est() { cast estimate --from "$DEPLOYER" --rpc-url "$RPC" --create "$1" 2>/dev/null || echo "$2"; }
GAS1="$(est "$(cd contracts && forge inspect src/LGtieBillingV2.sol:LGtieBillingV2 bytecode)$(cast abi-encode 'constructor(address,address,uint256,(uint128,uint128,uint32),(uint128,uint128,uint32))' "$TOKEN" "$TREASURY" "$CASE_FEE" "($BUSINESS)" "($PRO)" | sed 's/^0x//')" 2000000)"
GAS2="$(est "$(cd contracts && forge inspect src/TiebreakCaseV8.sol:TiebreakCaseV8 bytecode)$(cast abi-encode 'constructor(address,address,address,address,address,address)' "$REG" "$AG4" "$PK" "$PROC" "$PLACE" "$FS" | sed 's/^0x//')" 7500000)"
PRICE="$(cast gas-price --rpc-url "$RPC")"; BAL="$(cast balance "$DEPLOYER" --rpc-url "$RPC")"
COST="$(python3 -c "print(int(($GAS1+$GAS2+80000)*int($PRICE)*1.5))")"
echo; echo "Token:     $TOKEN ($TSYM, 6 decimals)"; echo "Treasury:  $TREASURY"; echo "Per case:  $(python3 -c "print($CASE_FEE/1e6)") dollars"
echo "Business:  $BUSINESS (month, year, cases per month; 6 decimals)"; echo "Pro:       $PRO"
echo "Reusing:   RuleSetRegistry $REG, AgreementRegistryV4 $AG4, PasskeyRegistry $PK, processor $PROC, FactSpecRegistry $FS"
echo "Deployer:  $DEPLOYER   balance $(cast from-wei "$BAL") OKB"
echo "Deploy gas: LGtieBillingV2 $GAS1 + TiebreakCaseV8 $GAS2 + bootstrap 80000 at $(cast to-unit "$PRICE" gwei) gwei; estimated total (with margin): $(cast from-wei "$COST") OKB"
if python3 -c "import sys;sys.exit(0 if int($BAL)>=int($COST) else 1)"; then echo "Balance is enough."; else echo "NOT ENOUGH."; [ "$cmd" = "preflight" ] || exit 1; fi
[ "$cmd" = "preflight" ] && exit 0
deploy() { local out contract="$1"; shift; local args=("$contract" --rpc-url "$RPC" "${SIGNER[@]}" --broadcast); [ "$#" -eq 0 ] || args+=(--constructor-args "$@")
  out="$(cd contracts && forge create "${args[@]}" 2>&1)" || { echo "$out" >&2; return 1; }; echo "$out" >&2; echo "$out" | sed -n 's/^Deployed to: \(0x[0-9a-fA-F]\{40\}\).*/\1/p'; }
has_code() { [ "$(cast code "$1" --rpc-url "$RPC" | wc -c)" -gt 10 ]; }
if [ -n "${BILLING_EXISTING:-}" ]; then
  BL="$BILLING_EXISTING"; has_code "$BL" || { echo "No contract at $BL on this chain."; exit 1; }
  [ "$(cast call "$BL" 'MAX_CASE_FEE()(uint256)' --rpc-url "$RPC" 2>/dev/null | awk '{print $1}')" = "10000000" ] && [ "$(cast call "$BL" 'CASES_DELAY()(uint64)' --rpc-url "$RPC" 2>/dev/null | awk '{print $1}')" = "604800" ] || { echo "$BL does not look like our LGtieBillingV2."; exit 1; }
  [ "$(cast call "$BL" 'bootstrapped()(bool)' --rpc-url "$RPC")" = "false" ] || { echo "$BL has already had its first case contract added; resume is not possible (bootstrapCases works once)."; exit 1; }
  echo; echo "1/3 Reusing the LGtieBillingV2 already deployed at $BL"
else
  echo; echo "1/3 Deploying LGtieBillingV2 (keystore password)…"
  BL="$(deploy src/LGtieBillingV2.sol:LGtieBillingV2 "$TOKEN" "$TREASURY" "$CASE_FEE" "($BUSINESS)" "($PRO)")"; [ -n "$BL" ] || { echo "Could not read the LGtieBillingV2 address."; exit 1; }
fi
echo; echo "2/3 Deploying TiebreakCaseV8, pointed at AgreementRegistryV4 and the new billing contract…"; CS="$(deploy src/TiebreakCaseV8.sol:TiebreakCaseV8 "$REG" "$AG4" "$PK" "$PROC" "$BL" "$FS")"; [ -n "$CS" ] || { echo "Could not read the TiebreakCaseV8 address (billing is at $BL; resume with BILLING_EXISTING=$BL)."; exit 1; }
echo; echo "3/3 Adding $CS as the first case contract that may charge (bootstrapCases: once, no delay; every later one needs the seven-day delay)…"
cast send "$BL" 'bootstrapCases(address)' "$CS" --rpc-url "$RPC" "${SIGNER[@]}" >&2
[ "$(cast call "$BL" 'caseState(address)(uint8)' "$CS" --rpc-url "$RPC" | awk '{print $1}')" = "2" ] && [ "$(cast call "$BL" 'bootstrapped()(bool)' --rpc-url "$RPC")" = "true" ] || { echo "Bootstrap failed: $CS is not Active on $BL."; exit 1; }
node -e 'const fs=require("fs"),p=process.argv[8];let s=fs.readFileSync(p,"utf8");const [bl,cs,a4,fs_,tok,tr,fee]=process.argv.slice(1);
const line=`v9: {agreements: "${a4}", billing: "${bl}", cases: "${cs}", facts: "${fs_}", token: "${tok}", treasury: "${tr}", caseFee: ${fee}},   // LGtieBillingV2 (case contracts added through a public delay) and TiebreakCaseV8 (passkey reviewers, appointments with fee terms); agreements are AgreementRegistryV4 (set by scripts/deploy-v9.sh)`;
if(/v9: \{[^}]*\},[^\n]*/.test(s))s=s.replace(/v9: \{[^}]*\},[^\n]*/,line);else s=s.replace(/(\n\s*published:)/,`\n  ${line}$1`);fs.writeFileSync(p,s)' "$BL" "$CS" "$AG4" "$FS" "$TOKEN" "$TREASURY" "$CASE_FEE" "$CONFIG"
echo "LGtieBillingV2: $BL"; echo "TiebreakCaseV8: $CS   (both written to $CONFIG)"
