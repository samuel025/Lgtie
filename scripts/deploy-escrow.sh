#!/usr/bin/env bash
# Deploys ReviewerEscrow (docs/ESCROW-DESIGN.md): an OPTIONAL contract that holds a reviewer's fee until the case ends. It pays the reviewer only if the reviewer
# it is bound to decides the case, and refunds each funder their own share in every other ending. It has NO owner, admin, fee, pause or upgrade: once deployed,
# nobody (including LGtie) can change it or move money except by those rules. It is bound to the live TiebreakCaseV8 (the v9 line in site/config.js) and the
# same dollar token as billing, with a per-escrow cap.
#   UNAUDITED. This contract HOLDS OTHER PEOPLE'S MONEY. Get an independent audit and legal advice before anyone else uses it, and try it first with small
#   amounts from your own wallets. The site labels it "beta" and shows the cap.
#   scripts/deploy-escrow.sh preflight   -> read-only: checks, size, balance and gas. Spends nothing.
#   scripts/deploy-escrow.sh deploy      -> sends ONE transaction (asks for your keystore password). You run this yourself.
# Settings: CAP [100000000 = 100 dollars, 6 decimals]. Test hooks: SIGNER_ARGS, CONFIG, DEPLOYER, RPC_URL as in deploy-v9.sh.
set -euo pipefail
cd "$(dirname "$0")/.."
ACCOUNT="${ACCOUNT:-firsttape}"; RPC="${RPC_URL:-https://rpc.xlayer.tech}"; CHAIN_ID=196; CONFIG="${CONFIG:-site/config.js}"
read -r -a SIGNER <<< "${SIGNER_ARGS:---account $ACCOUNT}"
DEPLOYER="${DEPLOYER:-0x0aE117C07A277D74D9326eb4e33013439dC68fD5}"
cmd="${1:-preflight}"; CAP="${CAP:-100000000}"
vget() { sed -n "s/.*$1: {.*$2: \"\(0x[0-9a-fA-F]*\)\".*/\1/p" "$CONFIG" | head -1; }
PK="$(sed -n 's/.*v4: {passkeys: "\(0x[0-9a-fA-F]*\)".*/\1/p' "$CONFIG" | head -1)"; CS="$(vget v9 cases)"; TOKEN="$(vget v9 token)"
got=""; for try in 1 2 3 4 5; do got="$(cast chain-id --rpc-url "$RPC" 2>/dev/null || true)"; [ -n "$got" ] && break; echo "RPC did not answer (try $try of 5), retrying…" >&2; sleep 3; done
[ -n "$got" ] || { echo "Could not reach $RPC. It is a network problem, not a problem with the script. Try again, or set RPC_URL to another X Layer endpoint."; exit 1; }
[ "$got" = "$CHAIN_ID" ] || { echo "RPC is not X Layer (chain $CHAIN_ID, got $got). Refusing."; exit 1; }
for v in PK CS TOKEN; do [ -n "${!v}" ] || { echo "Could not read $v from $CONFIG (it needs the v4 and v9 lines)."; exit 1; }; done
[ -n "${SIGNER_ARGS:-}" ] || [ -f "$HOME/.foundry/keystores/$ACCOUNT" ] || { echo "No keystore '$ACCOUNT'. Create one: cast wallet import $ACCOUNT --interactive"; exit 1; }
[ "$(cast call "$TOKEN" 'decimals()(uint8)' --rpc-url "$RPC" 2>/dev/null)" = "6" ] || { echo "$TOKEN is not a 6-decimal token on this chain."; exit 1; }
[ "$(cast call "$CS" 'passkeys()(address)' --rpc-url "$RPC" 2>/dev/null | tr 'A-F' 'a-f')" = "$(echo "$PK" | tr 'A-F' 'a-f')" ] || { echo "$CS does not look like the TiebreakCaseV8 that uses $PK."; exit 1; }
python3 -c "import sys;c=int('$CAP');sys.exit(0 if 0<c<=1000000000 else 1)" || { echo "CAP must be above 0 and at most 1000 dollars (1000000000)."; exit 1; }
(cd contracts && forge build >/dev/null)
N="$(cd contracts && forge inspect src/ReviewerEscrow.sol:ReviewerEscrow deployedBytecode | wc -c | awk '{printf "%d", ($1-3)/2}')"; [ "$N" -le 24576 ] || { echo "ReviewerEscrow is $N bytes, over the limit."; exit 1; }
GAS="$(cast estimate --from "$DEPLOYER" --rpc-url "$RPC" --create "$(cd contracts && forge inspect src/ReviewerEscrow.sol:ReviewerEscrow bytecode)$(cast abi-encode 'constructor(address,address,address,uint256)' "$CS" "$PK" "$TOKEN" "$CAP" | sed 's/^0x//')" 2>/dev/null || echo 2500000)"
PRICE="$(cast gas-price --rpc-url "$RPC")"; BAL="$(cast balance "$DEPLOYER" --rpc-url "$RPC")"; COST="$(python3 -c "print(int($GAS*int($PRICE)*1.5))")"
echo "ReviewerEscrow runtime size: $N bytes (limit 24576)"
echo "Bound to:  TiebreakCaseV8 $CS, PasskeyRegistry $PK"
echo "Token:     $TOKEN ($(cast call "$TOKEN" 'symbol()(string)' --rpc-url "$RPC" 2>/dev/null), 6 decimals)   cap per escrow: $(python3 -c "print($CAP/1e6)") dollars"
echo "Deployer:  $DEPLOYER   balance $(cast from-wei "$BAL") OKB"
echo "Deploy gas: $GAS at $(cast to-unit "$PRICE" gwei) gwei; estimated (with margin): $(cast from-wei "$COST") OKB"
echo "No owner, no admin: after this transaction nobody can change these settings."
if python3 -c "import sys;sys.exit(0 if int($BAL)>=int($COST) else 1)"; then echo "Balance is enough."; else echo "NOT ENOUGH."; [ "$cmd" = "preflight" ] || exit 1; fi
[ "$cmd" = "preflight" ] && exit 0
echo; echo "Deploying ReviewerEscrow (keystore password)…"
out="$(cd contracts && forge create src/ReviewerEscrow.sol:ReviewerEscrow --rpc-url "$RPC" "${SIGNER[@]}" --broadcast --constructor-args "$CS" "$PK" "$TOKEN" "$CAP" 2>&1)" || { echo "$out"; exit 1; }
echo "$out" >&2; ES="$(echo "$out" | sed -n 's/^Deployed to: \(0x[0-9a-fA-F]\{40\}\).*/\1/p')"; [ -n "$ES" ] || { echo "Could not read the address."; exit 1; }
[ "$(cast call "$ES" 'cap()(uint256)' --rpc-url "$RPC" | awk '{print $1}')" = "$CAP" ] && [ "$(cast call "$ES" 'cases()(address)' --rpc-url "$RPC" | tr 'A-F' 'a-f')" = "$(echo "$CS" | tr 'A-F' 'a-f')" ] || { echo "Deployed, but the settings read back wrong: do not use $ES."; exit 1; }
node -e 'const fs=require("fs"),p=process.argv[4];let s=fs.readFileSync(p,"utf8");const [es,cs,cap]=process.argv.slice(1);
const line=`escrow: {address: "${es}", cases: "${cs}", cap: ${cap}, v: 2},   // ReviewerEscrow v2 (optional, beta, unaudited; no owner; also for a reviewer named in the agreement) bound to TiebreakCaseV8 (set by scripts/deploy-escrow.sh)`;
if(/\n\s*escrow: \{[^}]*\},[^\n]*/.test(s))s=s.replace(/escrow: \{[^}]*\},[^\n]*/,line);else s=s.replace(/(\n\s*published:)/,`\n  ${line}$1`);fs.writeFileSync(p,s)' "$ES" "$CS" "$CAP" "$CONFIG"
echo "ReviewerEscrow: $ES   (written to $CONFIG)"
