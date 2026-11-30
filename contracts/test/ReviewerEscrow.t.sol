// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import "forge-std/Test.sol";
import {AppointmentV8Base} from "./AppointmentV8.t.sol";
import {ReviewerEscrow, IERC20Escrow} from "../src/ReviewerEscrow.sol";
import {TiebreakCaseV8} from "../src/TiebreakCaseV8.sol";
import {PasskeyRegistry} from "../src/PasskeyRegistry.sol";
import {Party} from "../src/Party.sol";

/// A dollar token for the escrow tests. Modes: returns nothing (older tokens), takes a fee on transfer, or calls back into the escrow on transfer.
contract EscrowUSD {
    uint8 public constant decimals = 6; string public symbol = "tUSD";
    mapping(address => uint256) public balanceOf; mapping(address => mapping(address => uint256)) public allowance;
    bool public returnsNothing; uint256 public feeBps; address public hook; bytes public hookData; bool public frozen; address public frozenTo;
    function mint(address to, uint256 a) external { balanceOf[to] += a; }
    function approve(address sp, uint256 a) external returns (bool) { allowance[msg.sender][sp] = a; return true; }
    function setReturnsNothing(bool v) external { returnsNothing = v; }
    function setFee(uint256 bps) external { feeBps = bps; }
    function setHook(address h, bytes calldata d) external { hook = h; hookData = d; }
    function freeze(address to) external { frozenTo = to; }
    function _move(address from, address to, uint256 a) internal {
        require(to != frozenTo || to == address(0), "recipient frozen");
        require(balanceOf[from] >= a, "balance"); balanceOf[from] -= a; uint256 fee = a * feeBps / 10000; balanceOf[to] += a - fee;
        if (hook != address(0)) { address h = hook; hook = address(0); (bool ok, bytes memory r) = h.call(hookData); hook = h; if (!ok) assembly { revert(add(r, 32), mload(r)) } }
    }
    function transfer(address to, uint256 a) external returns (bool) { _move(msg.sender, to, a); if (returnsNothing) assembly { return(0, 0) } return true; }
    function transferFrom(address from, address to, uint256 a) external returns (bool) {
        require(allowance[from][msg.sender] >= a, "allowance"); allowance[from][msg.sender] -= a; _move(from, to, a);
        if (returnsNothing) assembly { return(0, 0) } return true;
    }
}

contract ReviewerEscrowTest is AppointmentV8Base {
    ReviewerEscrow es; EscrowUSD usd; uint256 constant CAP = 100e6; uint256 constant FEE = 20e6;
    address biz = makeAddr("biz"); address friend = makeAddr("friend"); address payee = makeAddr("rafi-payout");

    function setUp() public override {
        super.setUp();
        usd = new EscrowUSD(); es = new ReviewerEscrow(c8, pk, IERC20Escrow(address(usd)), CAP);
        for (uint256 i; i < 3; i++) { address a = [biz, friend, stranger][i]; usd.mint(a, 1000e6); vm.prank(a); usd.approve(address(es), type(uint256).max); }
    }
    // ---- helpers
    function _appointed() internal returns (uint256 cid) { cid = _disputed(); Party memory r = _pk(rv); _propose(cid, true, r, TERMS); _approve(cid, false, r, TERMS); }
    function _escrow(uint256 cid) internal returns (uint256 e) { vm.prank(stranger); e = es.create(cid, FEE); }
    function _fund(uint256 e, address who, uint256 a) internal { vm.prank(who); es.fund(e, a); }
    function _payout(uint256 e, address to) internal {
        PasskeyRegistry.SigAuth memory s = _sig(EVE, RP, 0, rv, address(es), es.payoutPayload(e, to)); vm.prank(relayer); es.setPayoutSigned(e, to, s);
    }
    function _held() internal view returns (uint256) { return usd.balanceOf(address(es)); }

    // ---- the settlement table, row by row
    function test_the_reviewer_decides_and_is_paid_at_the_address_they_signed() public {
        id = _appointed(); uint256 e = _escrow(id); _fund(e, biz, FEE); _accept(id, TERMS, false); _payout(e, payee);
        (ReviewerEscrow.State st,) = es.outcomeOf(e); assertEq(uint8(st), 1);                // still running: not settleable
        vm.expectRevert("the case is still running with this appointment"); es.settle(e);
        _decide(id, ALL_YES);
        es.settle(e); assertEq(uint8(es.get(e).state), 2);
        vm.prank(stranger); es.payReviewer(e);                                                // anyone can trigger it; the money goes only to the payout address
        assertEq(usd.balanceOf(payee), FEE); assertEq(_held(), 0);
        vm.expectRevert("already paid"); es.payReviewer(e);
        vm.expectRevert("not refunded"); es.refund(e, biz);
    }
    function test_the_case_expires_and_every_funder_gets_back_exactly_their_share() public {
        id = _appointed(); uint256 e = _escrow(id); _fund(e, biz, 12e6); _fund(e, friend, 8e6); _accept(id, TERMS, false);
        vm.warp(block.timestamp + 3 days); c8.expire(id);
        es.settle(e); assertEq(uint8(es.get(e).state), 3);
        es.refund(e, biz); es.refund(e, friend);
        assertEq(usd.balanceOf(biz), 1000e6); assertEq(usd.balanceOf(friend), 1000e6); assertEq(_held(), 0);
        vm.expectRevert("nothing to refund"); es.refund(e, biz);
        vm.expectRevert("not payable"); es.payReviewer(e);
    }
    function test_the_sides_agree_and_no_reviewer_is_needed_so_it_is_refunded() public {
        aid = _card(address(0)); id = _open(aid); Party memory r = _pk(rv); _propose(id, true, r, TERMS); _approve(id, false, r, TERMS);
        uint256 e = _escrow(id); _fund(e, biz, FEE);
        _answer(id, true, ALL_YES); _answer(id, false, ALL_YES);                              // no disagreement: Final without the reviewer
        assertEq(uint8(c8.get(id).status), 2); assertEq(c8.get(id).disputed, 0);
        es.settle(e); assertEq(uint8(es.get(e).state), 3); es.refund(e, biz); assertEq(usd.balanceOf(biz), 1000e6);
    }
    function test_the_appointment_changes_and_it_is_refunded_at_once_without_waiting_for_the_case() public {
        id = _appointed(); uint256 e = _escrow(id); _fund(e, biz, FEE);
        _propose(id, false, _pk(rv), TERMS2);                                                 // new terms before acceptance
        (ReviewerEscrow.State st, string memory why) = es.outcomeOf(e); assertEq(uint8(st), 3); assertEq(why, "the appointment changed");
        vm.expectRevert("the case ended or the appointment changed"); vm.prank(friend); es.fund(e, 1);
        es.settle(e); es.refund(e, biz); assertEq(usd.balanceOf(biz), 1000e6);
    }
    function test_a_reviewer_who_steps_down_releases_the_money() public {
        id = _appointed(); uint256 e = _escrow(id); _fund(e, biz, FEE);
        PasskeyRegistry.SigAuth memory s = _sig(EVE, RP, 0, rv, address(c8), keccak256(abi.encode("DECLINE_APPOINTMENT", id, _pk(rv), TERMS)));
        vm.prank(relayer); c8.declineAppointmentSigned(id, s);
        es.settle(e); assertEq(uint8(es.get(e).state), 3);
    }
    function test_a_volunteer_reviewer_is_not_paid_and_no_escrow_can_be_made_after_they_volunteer() public {
        id = _appointed(); uint256 e = _escrow(id); _fund(e, biz, FEE); _accept(id, TERMS, true);
        vm.expectRevert("the reviewer volunteered: there is no fee"); vm.prank(stranger); es.create(id, FEE);
        _decide(id, ALL_YES); es.settle(e); assertEq(uint8(es.get(e).state), 3); assertEq(_why(e), "already settled");
        es.refund(e, biz); assertEq(usd.balanceOf(biz), 1000e6);
    }
    function _why(uint256 e) internal view returns (string memory w) { (, w) = es.outcomeOf(e); }
    function test_a_fee_never_fully_funded_is_refunded_even_if_the_reviewer_decided() public {
        id = _appointed(); uint256 e = _escrow(id); _fund(e, biz, 5e6); _accept(id, TERMS, false); _decide(id, ALL_YES);
        (, string memory why) = es.outcomeOf(e); assertEq(why, "the fee was never fully funded");
        es.settle(e); es.refund(e, biz); assertEq(usd.balanceOf(biz), 1000e6);
    }

    // ---- funding and withdrawing
    function test_funding_exact_amounts_by_anyone_and_never_more_than_the_fee() public {
        id = _appointed(); uint256 e = _escrow(id); _fund(e, biz, 10e6); _fund(e, friend, 10e6);
        assertEq(es.get(e).funded, FEE); assertEq(es.contributionOf(e, friend), 10e6);
        vm.expectRevert("more than the agreed fee"); vm.prank(stranger); es.fund(e, 1);
        vm.expectRevert("more than the agreed fee"); vm.prank(stranger); es.fund(e, 0);
    }
    function test_the_cap_and_the_basic_checks_when_creating() public {
        id = _appointed();
        vm.expectRevert("amount must be above zero and within the cap"); es.create(id, CAP + 1);
        vm.expectRevert("amount must be above zero and within the cap"); es.create(id, 0);
        es.create(id, CAP);
        vm.warp(block.timestamp + 1); uint256 bare = _disputed(); vm.expectRevert("no reviewer proposed"); es.create(bare, FEE);
        vm.expectRevert(); es.create(999, FEE);
    }
    function test_a_funder_can_withdraw_before_the_reviewer_accepts_but_not_after() public {
        id = _appointed(); uint256 e = _escrow(id); _fund(e, biz, 15e6); _fund(e, friend, 5e6);
        vm.prank(friend); vm.expectRevert("locked: the reviewer accepted or a dispute is waiting for review"); es.withdraw(e);   // a dispute is already waiting
        // a case still open (no answers yet), reviewer not accepted: withdrawing is allowed
        vm.warp(block.timestamp + 1); aid = _card(address(0)); uint256 open = _open(aid); Party memory r = _pk(rv); _propose(open, true, r, TERMS);
        uint256 e2 = _escrow(open); _fund(e2, friend, 7e6); vm.prank(friend); es.withdraw(e2); assertEq(usd.balanceOf(friend), 1000e6 - 5e6); assertEq(es.get(e2).funded, 0);
        vm.prank(friend); vm.expectRevert("nothing to withdraw"); es.withdraw(e2);
    }
    function test_funding_after_settlement_is_refused() public {
        id = _appointed(); uint256 e = _escrow(id); _fund(e, biz, FEE); _accept(id, TERMS, false); _decide(id, ALL_YES); es.settle(e);
        vm.expectRevert("escrow is settled"); vm.prank(friend); es.fund(e, 1);
        vm.expectRevert("already settled"); es.settle(e);
    }

    // ---- the payout address
    function test_only_the_passkey_reviewer_can_name_the_payout_and_only_by_their_signature() public {
        id = _appointed(); uint256 e = _escrow(id); _fund(e, biz, FEE); _accept(id, TERMS, false); _decide(id, ALL_YES); es.settle(e);
        vm.expectRevert("the reviewer has not named a payout address yet"); es.payReviewer(e);
        vm.expectRevert("only the reviewer"); vm.prank(stranger); es.setPayout(e, stranger);
        PasskeyRegistry.SigAuth memory bad = _sig(MAYA1, RP, 0, rv, address(es), es.payoutPayload(e, stranger));   // a key that is not the reviewer's
        vm.prank(relayer); vm.expectRevert(); es.setPayoutSigned(e, stranger, bad);
        PasskeyRegistry.SigAuth memory s = _sig(EVE, RP, 0, rv, address(es), es.payoutPayload(e, payee));
        vm.prank(relayer); vm.expectRevert(); es.setPayoutSigned(e, stranger, s);                                               // signed for another address
        vm.prank(relayer); es.setPayoutSigned(e, payee, s); es.payReviewer(e); assertEq(usd.balanceOf(payee), FEE);
        PasskeyRegistry.SigAuth memory late = _sig(EVE, RP, 0, rv, address(es), es.payoutPayload(e, stranger));
        vm.prank(relayer); vm.expectRevert("already paid"); es.setPayoutSigned(e, stranger, late);
    }

    // ---- tokens and safety
    function test_a_token_that_returns_nothing_works() public {
        usd.setReturnsNothing(true);
        id = _appointed(); uint256 e = _escrow(id); _fund(e, biz, FEE); _accept(id, TERMS, false); _payout(e, payee); _decide(id, ALL_YES);
        es.settle(e); es.payReviewer(e); assertEq(usd.balanceOf(payee), FEE);
    }
    function test_a_token_that_delivers_less_than_asked_is_refused() public {
        usd.setFee(100); id = _appointed(); uint256 e = _escrow(id);
        vm.expectRevert("the token delivered a different amount"); vm.prank(biz); es.fund(e, FEE);
    }
    function test_a_reentrant_call_during_a_payment_is_refused() public {
        id = _appointed(); uint256 e = _escrow(id); _fund(e, biz, FEE); _accept(id, TERMS, false); _payout(e, payee); _decide(id, ALL_YES); es.settle(e);
        usd.setHook(address(es), abi.encodeCall(ReviewerEscrow.payReviewer, (e)));
        vm.expectRevert("transfer failed"); es.payReviewer(e);   // the inner call hit the reentrancy guard, so the whole payment reverted
        assertFalse(es.get(e).paidOut); assertEq(_held(), FEE);
        usd.setHook(address(0), ""); es.payReviewer(e); assertEq(usd.balanceOf(payee), FEE);
    }
    function test_one_frozen_funder_does_not_block_the_others() public {
        id = _appointed(); uint256 e = _escrow(id); _fund(e, biz, 10e6); _fund(e, friend, 10e6);
        vm.warp(block.timestamp + 3 days); c8.expire(id); es.settle(e);
        usd.freeze(biz); vm.expectRevert("transfer failed"); es.refund(e, biz); assertEq(es.contributionOf(e, biz), 10e6);
        es.refund(e, friend); assertEq(usd.balanceOf(friend), 1000e6);
        usd.freeze(address(1)); es.refund(e, biz); assertEq(usd.balanceOf(biz), 1000e6);   // and once unfrozen they still get theirs
    }
    function test_settings_are_fixed_and_there_is_no_way_to_take_money_out() public view {
        assertEq(address(es.cases()), address(c8)); assertEq(address(es.token()), address(usd)); assertEq(es.cap(), CAP);
        // The only functions that send tokens are payReviewer (to the bound reviewer's payout), refund (to that funder) and withdraw (to the caller's own share).
    }

    // ---- the balance invariant across a mixed sequence
    function test_the_contract_holds_exactly_what_it_owes_after_every_step() public {
        id = _appointed(); uint256 a = _escrow(id); uint256 b = _escrow(id);
        _fund(a, biz, FEE); _check(); _fund(b, friend, 6e6); _check(); _fund(b, stranger, 4e6); _check();
        _accept(id, TERMS, false); _payout(a, payee); _check();
        _decide(id, ALL_YES); _check();
        es.settle(a); _check(); es.payReviewer(a); _check();
        (, string memory why) = es.outcomeOf(b); assertEq(why, "the fee was never fully funded");
        es.settle(b); _check(); es.refund(b, friend); _check(); es.refund(b, stranger); _check();
        assertEq(_held(), 0);
    }
    function _check() internal view {
        uint256 owed;
        for (uint256 i; i < es.count(); i++) {
            ReviewerEscrow.Escrow memory x = es.get(i);
            if (x.state == ReviewerEscrow.State.Paid) { if (!x.paidOut) owed += x.funded; }
            else owed += es.contributionOf(i, biz) + es.contributionOf(i, friend) + es.contributionOf(i, stranger);
        }
        assertEq(_held(), owed, "held != owed");
    }
    // ---- a reviewer named in the agreement (the common path from a deal link): no fee terms on-chain, and the escrow still works
    function test_a_reviewer_named_in_the_agreement_can_be_paid_through_escrow() public {
        aid = _card(reviewer); id = _open(aid); _answer(id, true, ALL_YES); _answer(id, false, ALL_YES & ~Q5);
        assertEq(c8.get(id).reviewer.wallet, reviewer); assertEq(c8.get(id).termsHash, bytes32(0));
        uint256 e = _escrow(id); _fund(e, biz, FEE); assertEq(es.get(e).payout, reviewer);            // a wallet reviewer is paid at their wallet by default
        vm.prank(biz); vm.expectRevert("locked: the reviewer accepted or a dispute is waiting for review"); es.withdraw(e);
        vm.prank(reviewer); c8.review(id, ALL_YES);
        es.settle(e); assertEq(uint8(es.get(e).state), 2); es.payReviewer(e); assertEq(usd.balanceOf(reviewer), FEE);
    }
    function test_a_reviewer_named_in_the_agreement_who_never_decides_means_a_refund() public {
        aid = _card(reviewer); id = _open(aid); _answer(id, true, ALL_YES); _answer(id, false, ALL_YES & ~Q5);
        uint256 e = _escrow(id); _fund(e, biz, FEE);
        vm.warp(block.timestamp + 3 days); c8.expire(id);
        es.settle(e); assertEq(uint8(es.get(e).state), 3); es.refund(e, biz); assertEq(usd.balanceOf(biz), 1000e6);
    }

}
