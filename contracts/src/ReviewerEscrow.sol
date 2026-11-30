// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {TiebreakCaseV8} from "./TiebreakCaseV8.sol";
import {PasskeyRegistry} from "./PasskeyRegistry.sol";
import {Party} from "./Party.sol";

interface IERC20Escrow {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

/// @title ReviewerEscrow: an OPTIONAL way to hold a reviewer's fee until the case ends (docs/ESCROW-DESIGN.md)
/// @notice The fee is paid to the reviewer if, and only if, THE REVIEWER IT IS BOUND TO DECIDES THE CASE. In every other ending (the case expires,
///         the sides agree and no reviewer is needed, the appointment changes, the reviewer volunteered) each funder gets back exactly what they put in.
///
///         There is no owner, no admin, no fee, no pause and no upgrade. Nobody, including LGtie, can move money except by these rules.
///         It does NOT judge the quality of a decision: a poor decision is still a decision.
///
/// @dev    Bound to ONE case contract (TiebreakCaseV8, which has no owner either), fixed at deployment, and it reads only that contract's public state:
///         - "decided by the reviewer" = status Final with at least one disputed question: the only way such a case becomes Final is the reviewer's decision;
///         - "closed without a reviewer" = status Final with no disputed question; "expired" = status Expired;
///         - "the appointment" = the reviewer and the fee-terms fingerprint recorded on the case (zero for a reviewer named in the agreement, who can never be
///           replaced). After the reviewer accepts they cannot change, so any
///           difference from what the escrow was bound to means the appointment changed.
///         Money is PULLED: settlement only records the outcome; `payReviewer` and `refund` send it, so one recipient cannot block another.
contract ReviewerEscrow {
    enum State { None, Open, Paid, Refunded }

    struct Escrow {
        uint256 caseId;
        Party reviewer;        // the appointment it is bound to
        bytes32 termsHash;
        uint256 amount;        // the agreed fee, at most `cap`
        uint256 funded;        // what has been put in so far
        address payout;        // where the reviewer is paid; set by the reviewer (a wallet reviewer's default is their wallet)
        State state;
        bool paidOut;
    }

    TiebreakCaseV8 public immutable cases;
    PasskeyRegistry public immutable passkeys;
    IERC20Escrow public immutable token;
    uint256 public immutable cap;

    Escrow[] private escrows;
    mapping(uint256 => mapping(address => uint256)) public contributionOf;   // escrow id => funder => amount still held for them
    uint256 private locked = 1;

    event Created(uint256 indexed id, uint256 indexed caseId, address reviewerWallet, uint256 reviewerPasskey, bytes32 termsHash, uint256 amount);
    event Funded(uint256 indexed id, address indexed funder, uint256 amount, uint256 total);
    event Withdrawn(uint256 indexed id, address indexed funder, uint256 amount);
    event PayoutSet(uint256 indexed id, address payout);
    event Settled(uint256 indexed id, State outcome, string reason);
    event ReviewerPaid(uint256 indexed id, address payout, uint256 amount);
    event Refunded(uint256 indexed id, address indexed funder, uint256 amount);

    modifier nonReentrant() { require(locked == 1, "reentrant"); locked = 2; _; locked = 1; }

    constructor(TiebreakCaseV8 cases_, PasskeyRegistry passkeys_, IERC20Escrow token_, uint256 cap_) {
        require(address(cases_) != address(0) && address(passkeys_) != address(0) && address(token_) != address(0) && cap_ > 0, "bad setup");
        cases = cases_; passkeys = passkeys_; token = token_; cap = cap_;
    }

    // ---------- create and fund ----------
    /// @notice Anyone may create an escrow for a case's CURRENT reviewer. The case must still be open. The escrow binds to the reviewer and the fee-terms
    ///         fingerprint recorded on the case. A reviewer named in the agreement has no fee terms on-chain (the fingerprint is zero) and can never be
    ///         replaced (V8 refuses new proposals for such a case), so the binding is just as stable; the escrow's own amount is then the fee everyone sees.
    function create(uint256 caseId, uint256 amount) external returns (uint256 id) {
        require(amount > 0 && amount <= cap, "amount must be above zero and within the cap");
        TiebreakCaseV8.Case memory c = cases.get(caseId);
        require(c.status == TiebreakCaseV8.Status.Open || c.status == TiebreakCaseV8.Status.AwaitingReview, "case is closed");
        require(c.reviewer.wallet != address(0) || c.reviewer.passkey != 0, "no reviewer proposed");
        require(!(c.accepted && c.volunteer), "the reviewer volunteered: there is no fee");
        id = escrows.length;
        escrows.push(Escrow(caseId, c.reviewer, c.termsHash, amount, 0, c.reviewer.wallet, State.Open, false));
        emit Created(id, caseId, c.reviewer.wallet, c.reviewer.passkey, c.termsHash, amount);
        if (c.reviewer.wallet != address(0)) emit PayoutSet(id, c.reviewer.wallet);
    }

    /// @notice Put money in (the caller's own tokens; approve this contract first). Anyone may fund, for example a friend paying one side's share.
    function fund(uint256 id, uint256 amount) external nonReentrant {
        Escrow storage e = _get(id);
        require(e.state == State.Open, "escrow is settled");
        require(_bound(e, cases.get(e.caseId)) && !_ended(cases.get(e.caseId)), "the case ended or the appointment changed");
        require(amount > 0 && e.funded + amount <= e.amount, "more than the agreed fee");
        e.funded += amount; contributionOf[id][msg.sender] += amount;
        _pullIn(msg.sender, amount);
        emit Funded(id, msg.sender, amount, e.funded);
    }

    /// @notice A funder takes back their own share, but only while nothing depends on it yet: before the reviewer accepted and before a dispute exists.
    ///         After that the money stays until the case ends, so nobody can pull it out just before the reviewer decides.
    function withdraw(uint256 id) external nonReentrant {
        Escrow storage e = _get(id);
        require(e.state == State.Open, "escrow is settled");
        TiebreakCaseV8.Case memory c = cases.get(e.caseId);
        require(!c.accepted && c.status == TiebreakCaseV8.Status.Open, "locked: the reviewer accepted or a dispute is waiting for review");
        uint256 amt = contributionOf[id][msg.sender]; require(amt > 0, "nothing to withdraw");
        contributionOf[id][msg.sender] = 0; e.funded -= amt;
        _send(msg.sender, amt);
        emit Withdrawn(id, msg.sender, amt);
    }

    // ---------- the reviewer's payout address ----------
    /// @notice A reviewer who uses a wallet can choose another address to be paid at.
    function setPayout(uint256 id, address to) external {
        Escrow storage e = _get(id);
        require(e.reviewer.wallet != address(0) && msg.sender == e.reviewer.wallet, "only the reviewer");
        _setPayout(id, e, to);
    }
    /// @notice A reviewer who uses only a passkey names the address to be paid at by signing it. Anyone may submit the signature.
    function setPayoutSigned(uint256 id, address to, PasskeyRegistry.SigAuth calldata s) external {
        Escrow storage e = _get(id);
        require(e.reviewer.passkey != 0, "the reviewer is not a passkey account");
        passkeys.verifyAndBump(e.reviewer.passkey, payoutPayload(id, to), s);
        _setPayout(id, e, to);
    }
    function payoutPayload(uint256 id, address to) public pure returns (bytes32) { return keccak256(abi.encode("ESCROW_PAYOUT", id, to)); }
    function _setPayout(uint256 id, Escrow storage e, address to) private {
        require(to != address(0), "no address");
        require(!e.paidOut, "already paid");
        e.payout = to; emit PayoutSet(id, to);
    }

    // ---------- settle, then pull ----------
    /// @notice Anyone may settle once the case has ended or the appointment has changed. It records the outcome; no money moves here.
    function settle(uint256 id) external {
        Escrow storage e = _get(id);
        require(e.state == State.Open, "already settled");
        (State outcome, string memory why) = outcomeOf(id);
        require(outcome != State.Open, why);
        e.state = outcome;
        emit Settled(id, outcome, why);
    }

    /// @notice What `settle` would record now, and why. Open means "not yet: the case is still running with this appointment".
    function outcomeOf(uint256 id) public view returns (State, string memory) {
        Escrow storage e = _get(id);
        if (e.state != State.Open) return (e.state, "already settled");
        TiebreakCaseV8.Case memory c = cases.get(e.caseId);
        if (!_bound(c.reviewer, c.termsHash, e)) return (State.Refunded, "the appointment changed");
        if (c.status == TiebreakCaseV8.Status.Expired) return (State.Refunded, "the case expired without a decision");
        if (c.status == TiebreakCaseV8.Status.Final) {
            if (c.disputed == 0) return (State.Refunded, "the sides agreed; no reviewer was needed");
            if (c.volunteer) return (State.Refunded, "the reviewer volunteered");
            if (e.funded < e.amount) return (State.Refunded, "the fee was never fully funded");
            return (State.Paid, "the reviewer decided the case");
        }
        return (State.Open, "the case is still running with this appointment");
    }

    /// @notice Sends the fee to the reviewer's payout address. Anyone may call it; the money only goes to the payout address.
    function payReviewer(uint256 id) external nonReentrant {
        Escrow storage e = _get(id);
        require(e.state == State.Paid, "not payable");
        require(!e.paidOut, "already paid");
        require(e.payout != address(0), "the reviewer has not named a payout address yet");
        e.paidOut = true;
        uint256 amt = e.funded;
        _send(e.payout, amt);
        emit ReviewerPaid(id, e.payout, amt);
    }

    /// @notice Gives a funder back exactly what they put in, after a refund outcome. Anyone may call it; the money only goes to that funder.
    function refund(uint256 id, address funder) external nonReentrant {
        Escrow storage e = _get(id);
        require(e.state == State.Refunded, "not refunded");
        uint256 amt = contributionOf[id][funder]; require(amt > 0, "nothing to refund");
        contributionOf[id][funder] = 0;
        _send(funder, amt);
        emit Refunded(id, funder, amt);
    }

    // ---------- reading ----------
    function get(uint256 id) external view returns (Escrow memory) { return _get(id); }
    function count() external view returns (uint256) { return escrows.length; }

    // ---------- internals ----------
    function _get(uint256 id) private view returns (Escrow storage) { require(id < escrows.length, "no such escrow"); return escrows[id]; }
    function _bound(Escrow storage e, TiebreakCaseV8.Case memory c) private view returns (bool) { return _bound(c.reviewer, c.termsHash, e); }
    function _bound(Party memory r, bytes32 terms, Escrow storage e) private view returns (bool) {
        return r.wallet == e.reviewer.wallet && r.passkey == e.reviewer.passkey && terms == e.termsHash;
    }
    function _ended(TiebreakCaseV8.Case memory c) private pure returns (bool) { return c.status == TiebreakCaseV8.Status.Final || c.status == TiebreakCaseV8.Status.Expired; }
    function _pullIn(address from, uint256 amount) private {
        uint256 before = _balance();
        (bool ok, bytes memory ret) = address(token).call(abi.encodeWithSelector(IERC20Escrow.transferFrom.selector, from, address(this), amount));
        require(ok && (ret.length == 0 || abi.decode(ret, (bool))), "payment failed (check your balance and approval)");
        require(_balance() - before == amount, "the token delivered a different amount");
    }
    function _send(address to, uint256 amount) private {
        (bool ok, bytes memory ret) = address(token).call(abi.encodeWithSelector(IERC20Escrow.transfer.selector, to, amount));
        require(ok && (ret.length == 0 || abi.decode(ret, (bool))), "transfer failed");
    }
    function _balance() private view returns (uint256) {
        (bool ok, bytes memory ret) = address(token).staticcall(abi.encodeWithSignature("balanceOf(address)", address(this)));
        require(ok && ret.length >= 32, "balance unreadable"); return abi.decode(ret, (uint256));
    }
}
