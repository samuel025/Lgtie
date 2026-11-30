// Addresses on X Layer (chain 196). registry / caseContract stay zero until they are deployed; `published` maps a template key
// to the circuit it was published as, e.g. warranty: {circuitId: 13}. With no circuit id the page computes in the browser and says so.
window.TB_CONFIG = {
  chainId: 196, rpc: "https://rpc.xlayer.tech", explorer: "https://www.oklink.com/xlayer",
  processor: "0x9e2849c04a513fe64db07521cbe52d078d905c0e",
  faucet: "0xBC58802002307fD80048e93A6475335eC65a4f39",          // free NAND, once per wallet
  transistors: "0xd0faafc5b9149cae7bd9af64070fee33c46ed619",      // NAND token (ERC-1155 id 0)
  tapeoutFeeWei: "1300000000000000",                              // 0.0013 OKB per tape-out
  registry: "0x25E87D367316038a2d3B6A4fe3d58AA453D4c219",
  agreements: "0xC3e61E38d977Be9e9B4649e5965892bF6f675180",      // AgreementRegistry: set by scripts/deploy-v3.sh
  caseVersion: 3,
  caseContract: "0xF6C636e1f08bdE711d1FDdc40eb23DEa7719Ec67",    // TiebreakCaseV3: set by scripts/deploy-v3.sh
  caseContractV2: "0x0d45f65dC5C14cc4f4EE926e52979D3DcBd246B3",  // second case contract (deadlines, reviewer consent). It has a flaw (the person who opens a case can answer for both sides), so the site no longer uses it
  caseContractV1: "0x14c9C106d0A785091F77Fc36F5b2152a5d8C9987",  // the first, simpler case contract (no deadlines); still on-chain
  showcase: {caseId: 1, agreementId: 1},                           // the real mainnet case shown on the home page (played by the team)
  v4: {passkeys: "0xC3c0E2Fa6D8452A14063c01DC50159487E78522E", agreements: "0x802995325A576b69175DCE24e8D643553C9ba2ed", cases: "0x178bB4ddC548F3456bD5AE2de7Abe67A8DCb02d0"},   // passkey parties: PasskeyRegistry, AgreementRegistryV2, TiebreakCaseV4 (set by scripts/deploy-v4.sh)
  v5: {billing: "0x03a36B3183b2Be2dCe7F821db674DeD9B6C003De", cases: "0x1c261952b583fc6DA59e1525Ff52c15b39eD146a", token: "0x779Ded0c9e1022225f8E0630b35a9b54bE713736", treasury: "0x0aE117C07A277D74D9326eb4e33013439dC68fD5", caseFee: 3000000},   // revenue: LGtieBilling and TiebreakCaseV5 (set by scripts/deploy-v5.sh)
  v6: {billing: "0xC9dC6cfC3bCf55E3092072f376BD56374330d9Bf", cases: "0xe3286A52E70fd5399FC50A212BBc07e3BeF80d36", facts: "0x735021f45B93ecb23B006B57795b455703f27542", token: "0x779Ded0c9e1022225f8E0630b35a9b54bE713736", treasury: "0x0aE117C07A277D74D9326eb4e33013439dC68fD5", caseFee: 3000000},   // automatic questions: FactSpecRegistry, a new LGtieBilling and TiebreakCaseV6 (set by scripts/deploy-v6.sh; the site does not read it yet)
  v7: {agreements: "0xd8506F400064086ddfD98195bDd4DDb287bCE790", billing: "0x63a4972f4e34ac588698Dc0f3101578a318D836F", cases: "0x61Cb55451028AEf609461e6b258DeCbA87D42eCf", facts: "0x735021f45B93ecb23B006B57795b455703f27542", token: "0x779Ded0c9e1022225f8E0630b35a9b54bE713736", treasury: "0x0aE117C07A277D74D9326eb4e33013439dC68fD5", caseFee: 3000000},   // AgreementRegistryV3 (a passkey can propose), a second TiebreakCaseV6 and a new LGtieBilling (set by scripts/deploy-v7.sh)
  v8: {agreements: "0x2Fc18c3E2adAFEF0659Ac8A693b245d50c0E4A7F", billing: "0xA8C3A268b6427754e6209A4E235c1F173eb2F07d", cases: "0xeB56EC9462B07Bdc5461117Ac141Fba41B155f7A", facts: "0x735021f45B93ecb23B006B57795b455703f27542", token: "0x779Ded0c9e1022225f8E0630b35a9b54bE713736", treasury: "0x0aE117C07A277D74D9326eb4e33013439dC68fD5", caseFee: 3000000},   // AgreementRegistryV4 (agreement cards), TiebreakCaseV7 (reviewer can be agreed later) and a new LGtieBilling (set by scripts/deploy-v8.sh)
  v9: {agreements: "0x2Fc18c3E2adAFEF0659Ac8A693b245d50c0E4A7F", billing: "0x2DA82F79CAF744E2B7b264BD921Fa2F07bf0aEe5", cases: "0xf13093e47C9b4E58d09540DcF29E7d71194fD881", facts: "0x735021f45B93ecb23B006B57795b455703f27542", token: "0x779Ded0c9e1022225f8E0630b35a9b54bE713736", treasury: "0x0aE117C07A277D74D9326eb4e33013439dC68fD5", caseFee: 3000000},   // LGtieBillingV2 (case contracts added through a public delay) and TiebreakCaseV8 (passkey reviewers, appointments with fee terms); agreements are AgreementRegistryV4 (set by scripts/deploy-v9.sh)
  escrow: {address: "0x498508ffAE6c61DAf2ce51A17380B0EE923923d1", cases: "0xf13093e47C9b4E58d09540DcF29E7d71194fD881", cap: 100000000, v: 2},   // ReviewerEscrow v2 (optional, beta, unaudited; no owner; also for a reviewer named in the agreement) bound to TiebreakCaseV8 (set by scripts/deploy-escrow.sh)
  published: {warranty: {circuitId: 13, ruleSetId: 1}}
};
