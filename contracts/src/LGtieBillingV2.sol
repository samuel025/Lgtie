// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

interface IERC20Min {
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

/// @title LGtieBillingV2
/// @notice The same payments as LGtieBilling (a per-case fee and two subscription plans, in a 6-decimal dollar token, paid straight from the payer to the
///         treasury, never held), with ONE change: which contracts may charge. LGtieBilling could be linked to a single case contract, once, so every new case
///         contract needed a new billing contract and every subscriber had to subscribe again. Here case contracts are added through a public delay:
///           propose (owner) -> 7 days -> activate (anyone) -> may charge;   revoke (owner) -> stops charging at once.
///         The first case contract is added with `bootstrapCases`, once, with no delay (it must exist before it can be proposed), exactly as `setCases` was trusted.
/// @dev The delay protects every addition after the first. Revoking is immediate on purpose: it can only STOP charging, never move money, and a faulty contract
///      should stop at once. A revoked address is final. Revoking never touches subscriptions, prices or other contracts. `charge` checks the calling
///      contract's ADDRESS against the activated list, never a claim. The delay gives the public time to see a proposal; it does not remove the risk of a
///      compromised owner (see docs/WAVE2-DESIGN.md, 4.2). Unaudited.
contract LGtieBillingV2 {
    struct Plan { uint128 monthPrice; uint128 yearPrice; uint32 monthlyCases; }
    struct Sub { uint8 plan; uint64 expiry; uint64 windowStart; uint32 used; }

    uint256 public constant MAX_CASE_FEE = 10e6;        // 10 dollars
    uint256 public constant MAX_MONTH_PRICE = 500e6;    // 500 dollars
    uint256 public constant MAX_YEAR_PRICE = 5000e6;    // 5,000 dollars
    uint32 public constant MAX_MONTHLY_CASES = 10000;
    uint64 public constant MONTH = 30 days;
    uint64 public constant YEAR = 365 days;
    uint8 public constant PLANS = 2;

    IERC20Min public immutable token;
    address public owner;
    address public pendingOwner;
    address public treasury;
    enum CaseState { None, Proposed, Active, Revoked }
    uint64 public constant CASES_DELAY = 7 days;
    mapping(address => CaseState) public caseState;     // which case contracts may charge
    mapping(address => uint64) public activatableAt;    // when a proposed one can be activated
    bool public bootstrapped;                           // the first case contract has been added without the delay
    uint256 public caseFee;
    mapping(uint8 => Plan) public plans;
    mapping(address => Sub) private subs;

    event Subscribed(address indexed business, uint8 plan, bool yearly, uint256 paid, uint64 expiry);
    event CaseCovered(address indexed business, uint32 usedThisMonth);
    event CaseFeePaid(address indexed business, address indexed payer, uint256 fee);
    event CaseFeeSet(uint256 fee);
    event PlanSet(uint8 indexed plan, uint128 monthPrice, uint128 yearPrice, uint32 monthlyCases);
    event TreasurySet(address treasury);
    event CasesBootstrapped(address indexed cases);
    event CasesProposed(address indexed cases, uint64 activatableAt);
    event CasesActivated(address indexed cases);
    event CasesRevoked(address indexed cases);
    event OwnershipTransferStarted(address indexed to);
    event OwnershipTransferred(address indexed to);

    modifier onlyOwner() { require(msg.sender == owner, "only the owner"); _; }

    constructor(IERC20Min t, address treasury_, uint256 caseFee_, Plan memory p1, Plan memory p2) {
        require(address(t) != address(0), "no token");
        token = t; owner = msg.sender;
        _setTreasury(treasury_); _setCaseFee(caseFee_); _setPlan(1, p1); _setPlan(2, p2);
    }

    // ---------- paying ----------
    /// @notice Buy or extend a subscription for the caller. Same plan while active: time is added. A higher plan while active: it starts now
    ///         (the time left on the lower plan is not refunded). A lower plan while active is refused: wait for it to end.
    function subscribe(uint8 plan, bool yearly) external {
        require(plan >= 1 && plan <= PLANS, "unknown plan");
        Plan memory p = plans[plan];
        uint256 price = yearly ? p.yearPrice : p.monthPrice;
        require(price != 0, "plan not for sale");
        Sub storage s = subs[msg.sender];
        uint64 length = yearly ? YEAR : MONTH;
        if (s.expiry > block.timestamp && plan == s.plan) {
            s.expiry += length;
        } else {
            require(s.expiry <= block.timestamp || plan > s.plan, "finish your current plan first");
            s.plan = plan; s.expiry = uint64(block.timestamp) + length; s.windowStart = uint64(block.timestamp); s.used = 0;
        }
        _pull(msg.sender, price);
        emit Subscribed(msg.sender, plan, yearly, price, s.expiry);
    }

    /// @notice Called by the case contract when a case is opened. `business` is the party whose subscription may cover it; `payer` is whoever
    ///         submitted the opening transaction and pays the per-case fee if the subscription does not cover it.
    function charge(address business, address payer) external {
        require(caseState[msg.sender] == CaseState.Active, "only an activated case contract");
        Sub storage s = subs[business];
        if (s.expiry > block.timestamp) {
            if (block.timestamp >= uint256(s.windowStart) + MONTH) {   // roll the monthly allowance forward
                s.windowStart += uint64(((block.timestamp - s.windowStart) / MONTH) * MONTH);
                s.used = 0;
            }
            if (s.used < plans[s.plan].monthlyCases) { s.used++; emit CaseCovered(business, s.used); return; }
        }
        uint256 fee = caseFee;
        if (fee != 0) _pull(payer, fee);
        emit CaseFeePaid(business, payer, fee);
    }

    // ---------- reading ----------
    /// @return plan 0 if none, expiry, active now, cases used and left in the current month (0 left if not active)
    function statusOf(address business) external view returns (uint8 plan, uint64 expiry, bool active, uint32 used, uint32 left) {
        Sub storage s = subs[business];
        plan = s.plan; expiry = s.expiry; active = s.expiry > block.timestamp;
        if (!active) return (plan, expiry, false, 0, 0);
        used = s.used;
        if (block.timestamp >= uint256(s.windowStart) + MONTH) used = 0;
        uint32 q = plans[s.plan].monthlyCases;
        left = used >= q ? 0 : q - used;
    }

    // ---------- the owner's controls, all within the hard caps ----------
    function setCaseFee(uint256 fee) external onlyOwner { _setCaseFee(fee); }
    function setPlan(uint8 id, Plan calldata p) external onlyOwner { _setPlan(id, p); }
    function setTreasury(address t) external onlyOwner { _setTreasury(t); }
    /// @notice Adds the FIRST case contract, with no delay, once. Every later one goes through proposeCases.
    function bootstrapCases(address c) external onlyOwner {
        require(!bootstrapped, "already bootstrapped"); require(c != address(0) && c.code.length > 0, "not a contract");
        bootstrapped = true; caseState[c] = CaseState.Active; emit CasesBootstrapped(c);
    }
    /// @notice Proposes a case contract. It can charge only after CASES_DELAY, once anyone activates it. The address is public from this moment.
    function proposeCases(address c) external onlyOwner {
        require(c.code.length > 0, "not a contract"); require(caseState[c] == CaseState.None, "already proposed, active or revoked");
        caseState[c] = CaseState.Proposed; uint64 at = uint64(block.timestamp) + CASES_DELAY; activatableAt[c] = at; emit CasesProposed(c, at);
    }
    /// @notice Anyone may activate a proposed case contract once the delay has passed.
    function activateCases(address c) external {
        require(caseState[c] == CaseState.Proposed, "not proposed"); require(block.timestamp >= activatableAt[c], "the delay has not passed");
        caseState[c] = CaseState.Active; emit CasesActivated(c);
    }
    /// @notice Stops a case contract from charging, at once. It cannot be added again: a replacement needs a new address.
    function revokeCases(address c) external onlyOwner {
        require(caseState[c] == CaseState.Proposed || caseState[c] == CaseState.Active, "nothing to revoke");
        caseState[c] = CaseState.Revoked; emit CasesRevoked(c);
    }
    function transferOwnership(address to) external onlyOwner { pendingOwner = to; emit OwnershipTransferStarted(to); }
    function acceptOwnership() external {
        require(msg.sender == pendingOwner && msg.sender != address(0), "not the pending owner");
        owner = msg.sender; pendingOwner = address(0); emit OwnershipTransferred(msg.sender);
    }

    // ---------- internals ----------
    function _setCaseFee(uint256 fee) private { require(fee <= MAX_CASE_FEE, "above the fee cap"); caseFee = fee; emit CaseFeeSet(fee); }
    function _setPlan(uint8 id, Plan memory p) private {
        require(id >= 1 && id <= PLANS, "unknown plan");
        require(p.monthPrice <= MAX_MONTH_PRICE && p.yearPrice <= MAX_YEAR_PRICE && p.monthlyCases <= MAX_MONTHLY_CASES, "above a cap");
        plans[id] = p; emit PlanSet(id, p.monthPrice, p.yearPrice, p.monthlyCases);
    }
    function _setTreasury(address t) private { require(t != address(0), "zero treasury"); treasury = t; emit TreasurySet(t); }

    /// @dev Moves tokens straight from the payer to the treasury. Accepts tokens that return nothing as well as ones that return true.
    function _pull(address from, uint256 amount) private {
        (bool ok, bytes memory ret) = address(token).call(abi.encodeWithSelector(IERC20Min.transferFrom.selector, from, treasury, amount));
        require(ok && (ret.length == 0 || abi.decode(ret, (bool))), "payment failed (check your balance and approval)");
    }
}
