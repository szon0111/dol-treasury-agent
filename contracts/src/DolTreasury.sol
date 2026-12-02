// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";

/// @title DolTreasury
/// @notice Backers fund it; the founder's agent spends inside a monthly
/// budget at once, and above it only after a vote weighted by deposit.
/// No admin functions. Budget and weights are fixed at `start`.
/// Funding ends in two steps: the founder closes funding, which stops
/// deposits, and can start only after `noticePeriod`. Until `start`, any
/// backer can withdraw, so nobody can add a majority that others cannot leave.
contract DolTreasury is EIP712 {
    using SafeERC20 for IERC20;

    enum Phase {
        Funding,
        Closing,
        Operating,
        WoundDown
    }

    enum State {
        None,
        Voting,
        Approved,
        Rejected,
        Released,
        Paid
    }

    struct Payment {
        address payee;
        uint256 amount;
        bytes32 purposeHash;
        State state;
        uint64 deadline;
        uint256 yes;
        uint256 no;
        uint256 releasedAmount;
        bytes32 txHash;
        uint256 payeeBalanceAtRelease;
    }

    /// A vote signs the payment's terms, so a wallet shows the real payee and
    /// amount, and a signature collected for other terms recovers a non-backer.
    bytes32 public constant VOTE_TYPEHASH =
        keccak256("Vote(bytes32 invoiceId,address payee,uint256 amount,bytes32 purposeHash,bool support)");
    /// A delegate's vote also names the backer, so a relayer cannot apply one
    /// signature to another backer who chose the same delegate.
    bytes32 public constant DELEGATE_VOTE_TYPEHASH = keccak256(
        "DelegateVote(bytes32 invoiceId,address payee,uint256 amount,bytes32 purposeHash,bool support,address backer)"
    );
    uint256 public constant PERIOD = 30 days;
    uint256 public constant BPS = 10_000;
    uint8 internal constant KIND_MILESTONE = 1;
    uint8 internal constant KIND_WIND_DOWN = 2;
    uint256 public constant MAX_MILESTONE_TEXT = 500;

    IERC20 public immutable token;
    address public immutable founder;
    address public immutable agent;
    uint256 public immutable monthlyBudget;
    uint256 public immutable votingWindow;
    uint256 public immutable feeAllowance;
    uint256 public immutable noticePeriod;
    /// When true, `recordSettlement` needs the payee's balance to have risen by
    /// the invoice amount since `release`. Turn on only where HSP credits
    /// `pay_to` directly and in full on this network.
    bool public immutable checkPayee;

    Phase public phase;
    uint256 public closedAt;
    uint256 public totalContributed;
    mapping(address => uint256) public contributions;

    uint256 public periodStart;
    uint256 public spentThisPeriod;

    /// @notice The invoice currently in `Released`, or zero when none is.
    bytes32 public openRelease;

    mapping(bytes32 => Payment) internal _payments;
    mapping(bytes32 => mapping(address => bool)) public hasVoted;

    /// @notice One delegate per backer; zero means none. A delegate votes with
    /// the backer's weight; the backer can still vote directly.
    mapping(address => address) public delegateOf;

    /// @notice Record kind: 0 payment, 1 milestone, 2 wind-down. A governance
    /// record has `payee == address(0)` and is listed in `governanceIds`.
    mapping(bytes32 => uint8) public kindOf;
    bytes32[] public governanceIds;

    /// @notice The latest wind-down proposal, or zero when none was made.
    bytes32 public windDownId;
    uint256 internal _windDownNonce;
    uint256 public totalExited;
    mapping(address => uint256) public exited;

    /// @notice Returns paid per unit of weight, scaled by 1e18. Weights are
    /// fixed at `start`, so one accumulator serves every backer.
    uint256 public accReturnsPerWeight;
    /// @notice Returns paid in and not yet claimed. Never part of `spendable()`.
    uint256 public returnsHeld;
    mapping(address => uint256) public returnsClaimed;

    /// @notice Spending unlocked by approved milestones, used once and never
    /// reset. Used only when the monthly budget cannot cover a request.
    uint256 public milestoneBudget;
    /// @notice Untrusted plain text; its hash is the record's `purposeHash`.
    mapping(bytes32 => string) public milestoneText;

    event Deposited(address indexed backer, uint256 amount);
    event Withdrawn(address indexed backer, uint256 amount);
    event FundingClosed(uint256 startableAt);
    event Started(uint256 totalContributed);
    event Requested(bytes32 indexed invoiceId, address indexed payee, uint256 amount, bool needsVote);
    event Voted(bytes32 indexed invoiceId, address indexed backer, bool support, uint256 weight);
    event Approved(bytes32 indexed invoiceId);
    event Rejected(bytes32 indexed invoiceId);
    event Released(bytes32 indexed invoiceId, uint256 tokenAmount);
    event Paid(bytes32 indexed invoiceId, bytes32 txHash);
    event Returned(bytes32 indexed invoiceId);
    event DelegateSet(address indexed backer, address indexed delegate);
    event DelegateVoted(bytes32 indexed invoiceId, address indexed backer, address indexed delegate);
    event WindDownProposed(bytes32 indexed id, address indexed backer);
    event WoundDown();
    event Exited(address indexed backer, uint256 amount);
    event ReturnsPaid(address indexed from, uint256 amount);
    event ReturnsClaimed(address indexed backer, uint256 amount);
    event MilestoneProposed(bytes32 indexed id, uint256 amount, string text);
    event MilestoneUnlocked(bytes32 indexed id, uint256 amount);

    error NotFounder();
    error NotAgent();
    error WrongPhase();
    error ZeroAmount();
    error NothingDeposited();
    error BadInvoiceId();
    error ZeroPayee();
    error AlreadyRequested();
    error WrongState();
    error VotingClosed();
    error VotingOpen();
    error NotBacker();
    error AlreadyVoted();
    error OverCap();
    error ReleaseOpen();
    error LowBalance();
    error ZeroTxHash();
    error NoticeNotOver();
    error PayeeNotCredited();
    error BadDelegate();
    error NotDelegate();
    error NotPayment();
    error WindDownOpen();
    error NothingToClaim();
    error TextTooLong();

    modifier onlyAgent() {
        if (msg.sender != agent) revert NotAgent();
        _;
    }

    constructor(
        IERC20 token_,
        address founder_,
        address agent_,
        uint256 monthlyBudget_,
        uint256 votingWindow_,
        uint256 feeAllowance_,
        uint256 noticePeriod_,
        bool checkPayee_
    ) EIP712("DolTreasury", "1") {
        token = token_;
        founder = founder_;
        agent = agent_;
        monthlyBudget = monthlyBudget_;
        votingWindow = votingWindow_;
        feeAllowance = feeAllowance_;
        noticePeriod = noticePeriod_;
        checkPayee = checkPayee_;
    }

    // ---------------------------------------------------------------- funding

    function deposit(uint256 amount) external {
        if (phase != Phase.Funding) revert WrongPhase();
        if (amount == 0) revert ZeroAmount();
        contributions[msg.sender] += amount;
        totalContributed += amount;
        token.safeTransferFrom(msg.sender, address(this), amount);
        emit Deposited(msg.sender, amount);
    }

    /// @notice Full refund of the caller's deposit, any time before `start`.
    function withdraw() external {
        if (phase != Phase.Funding && phase != Phase.Closing) revert WrongPhase();
        uint256 amount = contributions[msg.sender];
        if (amount == 0) revert NotBacker();
        contributions[msg.sender] = 0;
        totalContributed -= amount;
        token.safeTransfer(msg.sender, amount);
        emit Withdrawn(msg.sender, amount);
    }

    /// @notice Stops deposits. `start` is possible after `noticePeriod`.
    function closeFunding() external {
        if (msg.sender != founder) revert NotFounder();
        if (phase != Phase.Funding) revert WrongPhase();
        phase = Phase.Closing;
        closedAt = block.timestamp;
        emit FundingClosed(block.timestamp + noticePeriod);
    }

    function start() external {
        if (msg.sender != founder) revert NotFounder();
        if (phase != Phase.Closing) revert WrongPhase();
        if (block.timestamp < closedAt + noticePeriod) revert NoticeNotOver();
        if (totalContributed == 0) revert NothingDeposited();
        phase = Phase.Operating;
        periodStart = block.timestamp;
        emit Started(totalContributed);
    }

    function weightOf(address backer) external view returns (uint256) {
        return contributions[backer];
    }

    // --------------------------------------------------------------- requests

    function requestPayment(bytes32 invoiceId, address payee, uint256 amount, bytes32 purposeHash) external onlyAgent {
        if (phase != Phase.Operating) revert WrongPhase();
        if (invoiceId == bytes32(0)) revert BadInvoiceId();
        if (payee == address(0)) revert ZeroPayee();
        if (amount == 0) revert ZeroAmount();
        Payment storage p = _payments[invoiceId];
        if (p.state != State.None) revert AlreadyRequested();

        _rollPeriod();
        p.payee = payee;
        p.amount = amount;
        p.purposeHash = purposeHash;

        if (amount <= monthlyBudget - spentThisPeriod) {
            spentThisPeriod += amount;
            p.state = State.Approved;
            emit Requested(invoiceId, payee, amount, false);
            emit Approved(invoiceId);
        } else if (amount <= milestoneBudget) {
            milestoneBudget -= amount;
            p.state = State.Approved;
            emit Requested(invoiceId, payee, amount, false);
            emit Approved(invoiceId);
        } else {
            p.state = State.Voting;
            p.deadline = uint64(block.timestamp + votingWindow);
            emit Requested(invoiceId, payee, amount, true);
        }
    }

    function budgetLeft() public view returns (uint256) {
        if (phase != Phase.Operating) return 0;
        if (block.timestamp >= periodStart + PERIOD) return monthlyBudget;
        return monthlyBudget - spentThisPeriod;
    }

    function getPayment(bytes32 invoiceId) external view returns (Payment memory) {
        return _payments[invoiceId];
    }

    function _rollPeriod() internal {
        if (block.timestamp < periodStart + PERIOD) return;
        uint256 periods = (block.timestamp - periodStart) / PERIOD;
        periodStart += periods * PERIOD;
        spentThisPeriod = 0;
    }

    // ------------------------------------------------------------------ votes

    function vote(bytes32 invoiceId, bool support) external {
        _vote(invoiceId, msg.sender, support);
    }

    function close(bytes32 invoiceId) external {
        Payment storage p = _payments[invoiceId];
        if (p.state != State.Voting) revert WrongState();
        if (block.timestamp <= p.deadline) revert VotingOpen();
        p.state = State.Rejected;
        emit Rejected(invoiceId);
    }

    /// @notice Relayed vote. The signer is recovered from an EIP-712
    /// signature over the stored terms of the payment and `support`. Replay is
    /// blocked because a backer cannot vote twice; the domain binds chain and
    /// contract.
    function voteBySig(bytes32 invoiceId, bool support, bytes calldata signature) external {
        address backer = ECDSA.recover(voteDigest(invoiceId, support), signature);
        _vote(invoiceId, backer, support);
    }

    function voteDigest(bytes32 invoiceId, bool support) public view returns (bytes32) {
        Payment storage p = _payments[invoiceId];
        return
            _hashTypedDataV4(keccak256(abi.encode(VOTE_TYPEHASH, invoiceId, p.payee, p.amount, p.purposeHash, support)));
    }

    // ------------------------------------------------------------- delegation

    /// @notice Names the caller's delegate, or revokes with zero. Any phase.
    /// A revocation does not undo a vote already cast.
    function setDelegate(address delegate) external {
        if (contributions[msg.sender] == 0) revert NotBacker();
        if (delegate == msg.sender) revert BadDelegate();
        delegateOf[msg.sender] = delegate;
        emit DelegateSet(msg.sender, delegate);
    }

    function voteFor(bytes32 invoiceId, address backer, bool support) external {
        _voteAsDelegate(invoiceId, backer, support, msg.sender);
    }

    /// @notice Relayed delegate vote. The signer must be the backer's delegate.
    function voteBySigFor(bytes32 invoiceId, address backer, bool support, bytes calldata signature) external {
        address signer = ECDSA.recover(delegateVoteDigest(invoiceId, backer, support), signature);
        _voteAsDelegate(invoiceId, backer, support, signer);
    }

    function delegateVoteDigest(bytes32 invoiceId, address backer, bool support) public view returns (bytes32) {
        Payment storage p = _payments[invoiceId];
        return _hashTypedDataV4(
            keccak256(abi.encode(DELEGATE_VOTE_TYPEHASH, invoiceId, p.payee, p.amount, p.purposeHash, support, backer))
        );
    }

    function _voteAsDelegate(bytes32 invoiceId, address backer, bool support, address delegate) internal {
        if (delegate == address(0) || delegate != delegateOf[backer]) revert NotDelegate();
        _vote(invoiceId, backer, support);
        emit DelegateVoted(invoiceId, backer, delegate);
    }

    function domainSeparator() external view returns (bytes32) {
        return _domainSeparatorV4();
    }

    // --------------------------------------------------------------- payments

    function releaseCap(bytes32 invoiceId) public view returns (uint256) {
        uint256 amount = _payments[invoiceId].amount;
        return amount + (amount * feeAllowance) / BPS;
    }

    function release(bytes32 invoiceId, uint256 tokenAmount) external onlyAgent {
        if (phase != Phase.Operating) revert WrongPhase();
        Payment storage p = _payments[invoiceId];
        if (p.state != State.Approved) revert WrongState();
        if (p.payee == address(0)) revert NotPayment();
        if (openRelease != bytes32(0)) revert ReleaseOpen();
        if (tokenAmount == 0) revert ZeroAmount();
        if (tokenAmount > releaseCap(invoiceId)) revert OverCap();
        if (spendable() < tokenAmount) revert LowBalance();

        p.state = State.Released;
        p.releasedAmount = tokenAmount;
        p.payeeBalanceAtRelease = token.balanceOf(p.payee);
        openRelease = invoiceId;
        token.safeTransfer(agent, tokenAmount);
        emit Released(invoiceId, tokenAmount);
    }

    function recordSettlement(bytes32 invoiceId, bytes32 txHash) external onlyAgent {
        Payment storage p = _payments[invoiceId];
        if (p.state != State.Released) revert WrongState();
        if (txHash == bytes32(0)) revert ZeroTxHash();
        if (checkPayee && token.balanceOf(p.payee) < p.payeeBalanceAtRelease + p.amount) {
            revert PayeeNotCredited();
        }
        p.state = State.Paid;
        p.txHash = txHash;
        openRelease = bytes32(0);
        emit Paid(invoiceId, txHash);
    }

    /// @notice Pulls a release back from the agent wallet. After wind-down
    /// anyone may call it, so an open release can still return to backers.
    function returnFunds(bytes32 invoiceId) external {
        if (msg.sender != agent && phase != Phase.WoundDown) revert NotAgent();
        Payment storage p = _payments[invoiceId];
        if (p.state != State.Released) revert WrongState();
        uint256 amount = p.releasedAmount;
        p.state = State.Approved;
        p.releasedAmount = 0;
        p.payeeBalanceAtRelease = 0;
        openRelease = bytes32(0);
        token.safeTransferFrom(agent, address(this), amount);
        emit Returned(invoiceId);
    }

    function _vote(bytes32 invoiceId, address backer, bool support) internal {
        Payment storage p = _payments[invoiceId];
        if (p.state != State.Voting) revert WrongState();
        if (block.timestamp > p.deadline) revert VotingClosed();
        uint256 weight = contributions[backer];
        if (weight == 0) revert NotBacker();
        if (hasVoted[invoiceId][backer]) revert AlreadyVoted();

        hasVoted[invoiceId][backer] = true;
        if (support) p.yes += weight;
        else p.no += weight;
        emit Voted(invoiceId, backer, support, weight);

        if (2 * p.yes > totalContributed) {
            p.state = State.Approved;
            emit Approved(invoiceId);
            _onApproved(invoiceId);
        } else if (2 * p.no >= totalContributed) {
            p.state = State.Rejected;
            emit Rejected(invoiceId);
        }
    }

    function _onApproved(bytes32 id) internal {
        uint8 kind = kindOf[id];
        if (kind == KIND_WIND_DOWN) {
            phase = Phase.WoundDown;
            emit WoundDown();
        } else if (kind == KIND_MILESTONE) {
            uint256 amount = _payments[id].amount;
            milestoneBudget += amount;
            emit MilestoneUnlocked(id, amount);
        }
    }

    function _newGovernance(bytes32 id, uint8 kind, uint256 amount, bytes32 purposeHash) internal {
        Payment storage p = _payments[id];
        p.amount = amount;
        p.purposeHash = purposeHash;
        p.state = State.Voting;
        p.deadline = uint64(block.timestamp + votingWindow);
        kindOf[id] = kind;
        governanceIds.push(id);
    }

    // -------------------------------------------------------------- wind-down

    /// @notice The tokens a release or an exit may use: the balance less
    /// returns held for backers.
    function spendable() public view returns (uint256) {
        return token.balanceOf(address(this)) - returnsHeld;
    }

    function governanceCount() external view returns (uint256) {
        return governanceIds.length;
    }

    /// @notice Opens a vote to wind the treasury down. Payments continue while
    /// it is open. On approval, each backer can `exit` with a pro-rata share.
    function proposeWindDown() external returns (bytes32 id) {
        if (contributions[msg.sender] == 0) revert NotBacker();
        if (phase != Phase.Operating) revert WrongPhase();
        // A wind-down vote past its deadline no longer blocks a new one, even before anyone calls close().
        Payment storage prev = _payments[windDownId];
        if (prev.state == State.Voting && block.timestamp <= prev.deadline) revert WindDownOpen();
        // Skip any ID the agent already used for an invoice.
        do {
            id = keccak256(abi.encode(address(this), "WIND_DOWN", ++_windDownNonce));
        } while (_payments[id].state != State.None);
        windDownId = id;
        _newGovernance(id, KIND_WIND_DOWN, 0, keccak256("WIND_DOWN"));
        emit WindDownProposed(id, msg.sender);
    }

    /// @notice What `exit` would pay `backer` now.
    function exitable(address backer) public view returns (uint256) {
        if (phase != Phase.WoundDown) return 0;
        return (spendable() + totalExited) * contributions[backer] / totalContributed - exited[backer];
    }

    /// @notice Pays the caller's share of everything spendable since wind-down,
    /// less what the caller already took. Callable again after a late return.
    function exit() external {
        if (phase != Phase.WoundDown) revert WrongPhase();
        uint256 amount = exitable(msg.sender);
        if (amount == 0) revert NothingToClaim();
        exited[msg.sender] += amount;
        totalExited += amount;
        token.safeTransfer(msg.sender, amount);
        emit Exited(msg.sender, amount);
    }

    // ---------------------------------------------------------------- returns

    /// @notice Pays returns to the backers, shared by weight. Anyone may pay.
    function payReturns(uint256 amount) external {
        if (phase != Phase.Operating && phase != Phase.WoundDown) revert WrongPhase();
        if (amount == 0) revert ZeroAmount();
        accReturnsPerWeight += amount * 1e18 / totalContributed;
        returnsHeld += amount;
        token.safeTransferFrom(msg.sender, address(this), amount);
        emit ReturnsPaid(msg.sender, amount);
    }

    function claimableReturns(address backer) public view returns (uint256) {
        return contributions[backer] * accReturnsPerWeight / 1e18 - returnsClaimed[backer];
    }

    function claimReturns() external {
        uint256 amount = claimableReturns(msg.sender);
        if (amount == 0) revert NothingToClaim();
        returnsClaimed[msg.sender] += amount;
        returnsHeld -= amount;
        token.safeTransfer(msg.sender, amount);
        emit ReturnsClaimed(msg.sender, amount);
    }

    // ------------------------------------------------------------- milestones

    /// @notice Opens a vote to unlock `amount` of extra spending. The text is
    /// untrusted plain text, at most 500 bytes.
    function proposeMilestone(bytes32 id, uint256 amount, string calldata text) external {
        if (msg.sender != founder) revert NotFounder();
        if (phase != Phase.Operating) revert WrongPhase();
        if (id == bytes32(0)) revert BadInvoiceId();
        if (_payments[id].state != State.None) revert AlreadyRequested();
        if (amount == 0) revert ZeroAmount();
        if (bytes(text).length > MAX_MILESTONE_TEXT) revert TextTooLong();
        milestoneText[id] = text;
        _newGovernance(id, KIND_MILESTONE, amount, keccak256(bytes(text)));
        emit MilestoneProposed(id, amount, text);
    }
}
