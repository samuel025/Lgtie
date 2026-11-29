// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import "forge-std/Test.sol";
import {V9Base} from "./PasskeyV9.t.sol";
import {AgreementRegistryV4} from "../src/AgreementRegistryV4.sol";
import {AgreementRegistryV2} from "../src/AgreementRegistryV2.sol";
import {TiebreakCaseV8} from "../src/TiebreakCaseV8.sol";
import {FactSpecRegistry} from "../src/FactSpecRegistry.sol";
import {LGtieBilling, IERC20Min} from "../src/LGtieBilling.sol";
import {PasskeyRegistry} from "../src/PasskeyRegistry.sol";
import {MockUSD} from "./MockUSD.sol";
import {Party} from "../src/Party.sol";

/// PROTOTYPE tests for TiebreakCaseV8 (docs/WAVE2-DESIGN.md): the appointment, with a passkey-only reviewer. Runs on a fork of X Layer for the real P-256 check.
abstract contract AppointmentV8Base is V9Base {
    TiebreakCaseV8 c8; bytes32 constant HA = keccak256("ada-handle"); bytes32 constant HB = keccak256("bola-handle");
    uint256 acctA; uint256 acctB; uint256 rv; bytes32 constant TERMS = keccak256("fee: 20 USDT, split"); bytes32 constant TERMS2 = keccak256("fee: 10 USDT, business pays");
    uint256 aid; uint256 id;

    function setUp() public virtual override {
        super.setUp();
        LGtieBilling b = new LGtieBilling(IERC20Min(address(new MockUSD())), makeAddr("treasury"), 0, LGtieBilling.Plan(0, 0, 0), LGtieBilling.Plan(0, 0, 0));
        c8 = new TiebreakCaseV8(reg, AgreementRegistryV2(address(ag)), pk, address(proc), b, new FactSpecRegistry(reg)); b.setCases(address(c8));
        rv = _account(EVE, "reviewer-handle");
    }

    function _card(address named) internal returns (uint256 agreement) {
        PasskeyRegistry.Key memory ka = _key(MAYA1, RP); PasskeyRegistry.Key memory kb = _key(MAYA2, RP);
        AgreementRegistryV4.Terms memory t = AgreementRegistryV4.Terms({ruleSetId: 1, termsHash: keccak256("deal"), reviewer: named, answerWindow: 3 * DAY, reviewWindow: 2 * DAY, expiry: uint64(block.timestamp + 30 days), salt: keccak256(abi.encode(named, block.timestamp))});
        bytes32 d = ag.cardDigest(t, ka, kb);
        agreement = ag.anchor(t, AgreementRegistryV4.Signer(ka, HA, _assertion(MAYA1, RP, d)), AgreementRegistryV4.Signer(kb, HB, _assertion(MAYA2, RP, d)));
        acctA = ag.get(agreement).proposer.passkey; acctB = ag.get(agreement).counterparty.passkey;
    }
    function _open(uint256 agreement) internal returns (uint256 cid) {
        PasskeyRegistry.SigAuth memory s = _sig(MAYA1, RP, 0, acctA, address(c8), keccak256(abi.encode("OPEN_CASE", agreement, bytes32(0), true)));
        vm.prank(relayer); cid = c8.openFromAgreementSigned(agreement, bytes32(0), true, s);
    }
    function _answer(uint256 cid, bool asFiler, uint64 a) internal {
        uint256 acct = asFiler ? acctA : acctB; uint256 priv = asFiler ? MAYA1 : MAYA2;
        PasskeyRegistry.SigAuth memory s = _sig(priv, RP, 0, acct, address(c8), _submitPayload(cid, asFiler, a)); vm.prank(relayer); c8.submitSigned(cid, asFiler, a, s);
    }
    function _disputed() internal returns (uint256 cid) { aid = _card(address(0)); cid = _open(aid); _answer(cid, true, ALL_YES); _answer(cid, false, ALL_YES & ~Q5); }
    function _pk(uint256 acct) internal pure returns (Party memory) { return Party(address(0), acct); }
    function _propose(uint256 cid, bool asFiler, Party memory r, bytes32 terms) internal {
        uint256 acct = asFiler ? acctA : acctB; uint256 priv = asFiler ? MAYA1 : MAYA2;
        PasskeyRegistry.SigAuth memory s = _sig(priv, RP, 0, acct, address(c8), keccak256(abi.encode("PROPOSE_REVIEWER", cid, asFiler, r, terms))); vm.prank(relayer); c8.proposeReviewerSigned(cid, asFiler, r, terms, s);
    }
    function _approve(uint256 cid, bool asFiler, Party memory r, bytes32 terms) internal {
        uint256 acct = asFiler ? acctA : acctB; uint256 priv = asFiler ? MAYA1 : MAYA2;
        PasskeyRegistry.SigAuth memory s = _sig(priv, RP, 0, acct, address(c8), keccak256(abi.encode("APPROVE_REVIEWER", cid, asFiler, r, terms))); vm.prank(relayer); c8.approveReviewerSigned(cid, asFiler, r, terms, s);
    }
    function _accept(uint256 cid, bytes32 terms, bool volunteer) internal {
        PasskeyRegistry.SigAuth memory s = _sig(EVE, RP, 0, rv, address(c8), keccak256(abi.encode("ACCEPT_APPOINTMENT", cid, _pk(rv), terms, volunteer))); vm.prank(relayer); c8.acceptAppointmentSigned(cid, terms, volunteer, s);
    }
    function _decide(uint256 cid, uint64 a) internal {
        PasskeyRegistry.SigAuth memory s = _sig(EVE, RP, 0, rv, address(c8), keccak256(abi.encode("REVIEW", cid, _pk(rv), c8.get(cid).termsHash, a))); vm.prank(relayer); c8.reviewSigned(cid, a, s);
    }

}

contract AppointmentV8Test is AppointmentV8Base {
    function test_a_passkey_only_reviewer_is_appointed_accepts_and_decides() public {
        id = _disputed(); Party memory r = _pk(rv);
        _propose(id, true, r, TERMS); assertTrue(c8.get(id).filerOkReviewer); assertFalse(c8.get(id).deciderOkReviewer); assertEq(c8.get(id).reviewer.passkey, rv); assertEq(c8.get(id).termsHash, TERMS);
        _approve(id, false, r, TERMS); assertTrue(c8.get(id).deciderOkReviewer);
        _accept(id, TERMS, false); assertTrue(c8.get(id).accepted);
        _decide(id, ALL_YES); assertEq(uint8(c8.get(id).status), 2); assertEq(c8.get(id).finalAnswers, ALL_YES);
    }
    function test_nobody_decides_until_both_approved_and_the_reviewer_accepted() public {
        id = _disputed(); Party memory r = _pk(rv); _propose(id, true, r, TERMS);
        PasskeyRegistry.SigAuth memory s0 = _sig(EVE, RP, 0, rv, address(c8), keccak256(abi.encode("REVIEW", id, r, TERMS, ALL_YES)));
        vm.prank(relayer); vm.expectRevert("reviewer not accepted by both sides"); c8.reviewSigned(id, ALL_YES, s0);   // proposed by one side only
        _approve(id, false, r, TERMS);
        PasskeyRegistry.SigAuth memory s = _sig(EVE, RP, 0, rv, address(c8), keccak256(abi.encode("REVIEW", id, r, TERMS, ALL_YES)));
        vm.prank(relayer); vm.expectRevert("the reviewer has not accepted the appointment"); c8.reviewSigned(id, ALL_YES, s);   // approved, but not accepted
    }
    function test_an_approval_or_acceptance_for_other_terms_is_refused() public {
        id = _disputed(); Party memory r = _pk(rv); _propose(id, true, r, TERMS);
        PasskeyRegistry.SigAuth memory s = _sig(MAYA2, RP, 0, acctB, address(c8), keccak256(abi.encode("APPROVE_REVIEWER", id, false, r, TERMS2)));
        vm.prank(relayer); vm.expectRevert("that is not the proposed appointment"); c8.approveReviewerSigned(id, false, r, TERMS2, s);
        _approve(id, false, r, TERMS);
        PasskeyRegistry.SigAuth memory s2 = _sig(EVE, RP, 0, rv, address(c8), keccak256(abi.encode("ACCEPT_APPOINTMENT", id, r, TERMS2, false)));
        vm.prank(relayer); vm.expectRevert("those are not the appointment's terms"); c8.acceptAppointmentSigned(id, TERMS2, false, s2);
    }
    function test_proposing_again_before_acceptance_resets_the_approvals_and_after_acceptance_it_is_locked() public {
        id = _disputed(); Party memory r = _pk(rv); _propose(id, true, r, TERMS); _approve(id, false, r, TERMS);
        _propose(id, false, r, TERMS2); assertTrue(c8.get(id).deciderOkReviewer); assertFalse(c8.get(id).filerOkReviewer); assertEq(c8.get(id).termsHash, TERMS2);
        _approve(id, true, r, TERMS2); _accept(id, TERMS2, true); assertTrue(c8.get(id).volunteer);
        PasskeyRegistry.SigAuth memory s = _sig(MAYA1, RP, 0, acctA, address(c8), keccak256(abi.encode("PROPOSE_REVIEWER", id, true, r, TERMS)));
        vm.prank(relayer); vm.expectRevert("the reviewer already accepted"); c8.proposeReviewerSigned(id, true, r, TERMS, s);
    }
    function test_the_reviewer_can_step_down_and_the_sides_pick_someone_else() public {
        id = _disputed(); Party memory r = _pk(rv); _propose(id, true, r, TERMS); _approve(id, false, r, TERMS); _accept(id, TERMS, false);
        PasskeyRegistry.SigAuth memory s = _sig(EVE, RP, 0, rv, address(c8), keccak256(abi.encode("DECLINE_APPOINTMENT", id, r, TERMS))); vm.prank(relayer); c8.declineAppointmentSigned(id, s);
        assertEq(c8.get(id).reviewer.passkey, 0); assertFalse(c8.get(id).accepted); assertFalse(c8.get(id).filerOkReviewer);
        _propose(id, true, Party(makeAddr("another"), 0), TERMS2); assertEq(c8.get(id).reviewer.wallet, makeAddr("another"));
    }
    function test_neutrality_a_passkey_reviewer_cannot_be_a_side_and_a_reviewer_is_one_identity() public {
        id = _disputed();
        PasskeyRegistry.SigAuth memory s = _sig(MAYA1, RP, 0, acctA, address(c8), keccak256(abi.encode("PROPOSE_REVIEWER", id, true, _pk(acctB), TERMS)));
        vm.prank(relayer); vm.expectRevert("reviewer must be neutral"); c8.proposeReviewerSigned(id, true, _pk(acctB), TERMS, s);
        PasskeyRegistry.SigAuth memory s2 = _sig(MAYA1, RP, 0, acctA, address(c8), keccak256(abi.encode("PROPOSE_REVIEWER", id, true, Party(address(0), 0), TERMS)));
        vm.prank(relayer); vm.expectRevert("a reviewer is a wallet or a passkey account"); c8.proposeReviewerSigned(id, true, Party(address(0), 0), TERMS, s2);
        Party memory both = Party(makeAddr("w"), rv);
        PasskeyRegistry.SigAuth memory s3 = _sig(MAYA1, RP, 0, acctA, address(c8), keccak256(abi.encode("PROPOSE_REVIEWER", id, true, both, TERMS)));
        vm.prank(relayer); vm.expectRevert("a reviewer is a wallet or a passkey account"); c8.proposeReviewerSigned(id, true, both, TERMS, s3);
        Party memory ghost = _pk(999);
        PasskeyRegistry.SigAuth memory s4 = _sig(MAYA1, RP, 0, acctA, address(c8), keccak256(abi.encode("PROPOSE_REVIEWER", id, true, ghost, TERMS)));
        vm.prank(relayer); vm.expectRevert(); c8.proposeReviewerSigned(id, true, ghost, TERMS, s4);   // an account that does not exist
    }
    function test_another_key_cannot_act_as_the_reviewer() public {
        id = _disputed(); Party memory r = _pk(rv); _propose(id, true, r, TERMS); _approve(id, false, r, TERMS);
        PasskeyRegistry.SigAuth memory bad = _sig(MAYA1, RP, 0, rv, address(c8), keccak256(abi.encode("ACCEPT_APPOINTMENT", id, r, TERMS, false)));   // Ada's key on the reviewer's account
        vm.prank(relayer); vm.expectRevert(); c8.acceptAppointmentSigned(id, TERMS, false, bad);
        PasskeyRegistry.SigAuth memory walletCall = _sig(EVE, RP, 0, rv, address(c8), keccak256(abi.encode("ACCEPT_APPOINTMENT", id, r, TERMS, false)));
        vm.prank(stranger); vm.expectRevert("not allowed"); c8.acceptAppointment(id, TERMS, false); walletCall;   // the wallet form is only for a wallet reviewer
    }
    function test_the_reviewer_records_written_reasons_by_signature() public {
        id = _disputed(); Party memory r = _pk(rv); _propose(id, true, r, TERMS); _approve(id, false, r, TERMS); _accept(id, TERMS, false);
        bytes32 h = keccak256("reasons"); PasskeyRegistry.SigAuth memory s = _sig(EVE, RP, 0, rv, address(c8), keccak256(abi.encode("REVIEWER_EVIDENCE", id, uint8(255), h, keccak256(bytes("my reasons")))));
        vm.prank(relayer); c8.attachReviewerEvidenceSigned(id, 255, h, "my reasons", s);
        assertEq(c8.evidenceCount(id), 1); assertEq(c8.evidenceAt(id, 0).passkey, rv);
    }
    function test_a_wallet_reviewer_named_in_the_agreement_decides_exactly_as_before_with_no_acceptance_step() public {
        aid = _card(reviewer); id = _open(aid); _answer(id, true, ALL_YES); _answer(id, false, ALL_YES & ~Q5);
        assertEq(c8.get(id).reviewer.wallet, reviewer); assertTrue(c8.get(id).filerOkReviewer && c8.get(id).deciderOkReviewer); assertFalse(c8.get(id).acceptRequired);
        vm.prank(reviewer); c8.review(id, ALL_YES); assertEq(uint8(c8.get(id).status), 2);
        vm.expectRevert(); c8.declineAppointment(id);   // a reviewer fixed in the agreement is not an appointment to step down from
    }
    function test_a_wallet_reviewer_can_also_be_appointed_later_and_must_accept() public {
        id = _disputed(); _propose(id, true, Party(reviewer, 0), TERMS); _approve(id, false, Party(reviewer, 0), TERMS);
        vm.prank(reviewer); vm.expectRevert("the reviewer has not accepted the appointment"); c8.review(id, ALL_YES);
        vm.prank(reviewer); c8.acceptAppointment(id, TERMS, false); vm.prank(reviewer); c8.review(id, ALL_YES); assertEq(uint8(c8.get(id).status), 2);
    }
    function test_with_no_accepted_reviewer_by_the_deadline_the_case_expires() public {
        id = _disputed(); Party memory r = _pk(rv); _propose(id, true, r, TERMS); _approve(id, false, r, TERMS);   // approved, never accepted
        vm.warp(block.timestamp + 2 * DAY + 1); c8.expire(id); assertEq(uint8(c8.get(id).status), 3);
    }

    // ----- ported from the V7 deferral suite -----
    function test_a_signed_proposal_cannot_be_replayed() public {
        id = _disputed(); Party memory r = _pk(rv);
        PasskeyRegistry.SigAuth memory s = _sig(MAYA1, RP, 0, acctA, address(c8), keccak256(abi.encode("PROPOSE_REVIEWER", id, true, r, TERMS)));
        vm.prank(relayer); c8.proposeReviewerSigned(id, true, r, TERMS, s);
        vm.prank(relayer); vm.expectRevert(); c8.proposeReviewerSigned(id, true, r, TERMS, s);
    }
    function test_a_proposal_for_the_wrong_side_or_by_the_wrong_key_is_refused() public {
        id = _disputed(); Party memory r = _pk(rv);
        PasskeyRegistry.SigAuth memory wrongKey = _sig(MAYA2, RP, 0, acctA, address(c8), keccak256(abi.encode("PROPOSE_REVIEWER", id, true, r, TERMS)));   // B's key on A's account
        vm.prank(relayer); vm.expectRevert(); c8.proposeReviewerSigned(id, true, r, TERMS, wrongKey);
        PasskeyRegistry.SigAuth memory wrongSide = _sig(MAYA1, RP, 0, acctA, address(c8), keccak256(abi.encode("PROPOSE_REVIEWER", id, false, r, TERMS)));   // signed for the decider's side
        vm.prank(relayer); vm.expectRevert(); c8.proposeReviewerSigned(id, true, r, TERMS, wrongSide);
    }
    function test_an_approval_signed_for_one_appointment_cannot_be_spent_after_the_appointment_changes() public {
        id = _disputed(); Party memory r = _pk(rv); _propose(id, true, r, TERMS);
        PasskeyRegistry.SigAuth memory s = _sig(MAYA2, RP, 0, acctB, address(c8), keccak256(abi.encode("APPROVE_REVIEWER", id, false, r, TERMS)));   // B approves, not yet submitted
        _propose(id, true, r, TERMS2);   // A changes the terms first
        vm.prank(relayer); vm.expectRevert(); c8.approveReviewerSigned(id, false, r, TERMS, s);
        assertFalse(c8.get(id).deciderOkReviewer);
    }
    function test_approving_before_anyone_proposes_is_refused() public {
        id = _disputed();
        PasskeyRegistry.SigAuth memory s = _sig(MAYA2, RP, 0, acctB, address(c8), keccak256(abi.encode("APPROVE_REVIEWER", id, false, _pk(rv), TERMS)));
        vm.prank(relayer); vm.expectRevert("no reviewer has been proposed"); c8.approveReviewerSigned(id, false, _pk(rv), TERMS, s);
    }
    function test_a_reviewer_named_in_the_agreement_stays_fixed_for_the_signed_form_too() public {
        aid = _card(reviewer); id = _open(aid);
        PasskeyRegistry.SigAuth memory s = _sig(MAYA1, RP, 0, acctA, address(c8), keccak256(abi.encode("PROPOSE_REVIEWER", id, true, _pk(rv), TERMS)));
        vm.prank(relayer); vm.expectRevert("the agreement fixed the reviewer"); c8.proposeReviewerSigned(id, true, _pk(rv), TERMS, s);
    }
    function test_nothing_can_be_proposed_after_the_case_is_decided() public {
        id = _disputed(); Party memory r = _pk(rv); _propose(id, true, r, TERMS); _approve(id, false, r, TERMS); _accept(id, TERMS, false); _decide(id, ALL_YES);
        PasskeyRegistry.SigAuth memory s = _sig(MAYA1, RP, 0, acctA, address(c8), keccak256(abi.encode("PROPOSE_REVIEWER", id, true, Party(makeAddr("late"), 0), TERMS2)));
        vm.prank(relayer); vm.expectRevert("case is closed"); c8.proposeReviewerSigned(id, true, Party(makeAddr("late"), 0), TERMS2, s);
    }
    function test_the_decision_binds_the_appointment_so_it_cannot_be_attributed_to_other_terms() public {
        id = _disputed(); Party memory r = _pk(rv); _propose(id, true, r, TERMS); _approve(id, false, r, TERMS); _accept(id, TERMS, false);
        PasskeyRegistry.SigAuth memory s = _sig(EVE, RP, 0, rv, address(c8), keccak256(abi.encode("REVIEW", id, r, TERMS2, ALL_YES)));   // signed for different terms
        vm.prank(relayer); vm.expectRevert(); c8.reviewSigned(id, ALL_YES, s);
        PasskeyRegistry.SigAuth memory s2 = _sig(EVE, RP, 0, rv, address(c8), keccak256(abi.encode("REVIEW", id, r, TERMS, ALL_YES & ~Q5)));   // signed for other answers
        vm.prank(relayer); vm.expectRevert(); c8.reviewSigned(id, ALL_YES, s2);
        _decide(id, ALL_YES); assertEq(uint8(c8.get(id).status), 2);
    }
}
