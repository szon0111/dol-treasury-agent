# DolTreasury Contract Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build `DolTreasury` with the full Foundry test list from the spec, and deploy it to HSK testnet (chain ID 133) with `MockUSD`.

**Architecture:** One Solidity contract holds the backers' deposits, the monthly budget, the weighted votes and one record for each payment. A test-only ERC-20 `MockUSD` stands in for HSP's token until `get_chain_config` names the real one. A Foundry script deploys both with one command.

**Tech Stack:** Solidity 0.8.24, Foundry (forge, cast), OpenZeppelin Contracts v5.1.0 (`SafeERC20`, `EIP712`, `ECDSA`, `ERC20`).

**Spec:** `docs/SPEC.md` (source of truth) and `docs/superpowers/specs/2026-11-30-spec-gaps-design.md` (gap decisions B1 to B12). Read both before Task 1.

## Plan series

This is Plan 1 of 4. Each plan produces software that works and is tested on its own.

1. **This plan:** `DolTreasury`, `MockUSD`, tests, HSK testnet deployment (build step 1).
2. Server: Fly.io app and `GET /api/ip` (step 0), HSP module and stand-in, vendor endpoints, payer, closer, sample vendor agent (steps 2 and 3).
3. Web: treasury page and vote page with the `voteBySig` relay (steps 4 and 5).
4. Live HSP, payment-network deployment, HSK mainnet deployment and verification, README, video (steps 6 to 8).

## Global Constraints

- Solidity `0.8.24` (`SPEC.md:110`). Foundry for build and tests.
- Token transfers use OpenZeppelin `SafeERC20` (`SPEC.md:108`).
- No admin functions. Budget and weights cannot change after `start` (`SPEC.md:109`).
- Constructor arguments, in this order: token, founder, agent, monthly budget, voting window, fee allowance (`SPEC.md:110`).
- `feeAllowance` is in basis points; default `500` (gap B2).
- EIP-712 domain name `DolTreasury`, version `1`; struct `Vote(bytes32 invoiceId,bool support)` (gap B1).
- Approved when `2 * yes > totalContributed`; rejected when `2 * no >= totalContributed` (gap B4).
- In budget when `amount <= budgetLeft()` (gap B3). Period is 30 days, aligned to `start` (gap B9).
- `invoiceId` is `bytes32` and never zero; `txHash` is `bytes32` (gap B10).
- Event names exactly: `Deposited`, `Started`, `Requested`, `Voted`, `Approved`, `Rejected`, `Released`, `Paid`, `Returned` (`SPEC.md:95`).
- No secrets in the repository. Deployer keys go only in a git-ignored `.env` (`CLAUDE.md:86-87`).
- Demo numbers in tests: budget 20 USD, window 3 minutes (180 s), deposits 50 / 30 / 20 USD, 6 decimals.

## Review Focus

1. **Invoice ID zero.** `requestPayment` with `invoiceId == 0` must revert, because `openRelease == 0` means "no release open". Test in Task 3.
2. **Zero payee or zero amount.** `requestPayment` must revert for `payee == address(0)` or `amount == 0`. A zero payee would make HSP's `pay_to` invalid after the budget is spent. Test in Task 3.
3. **Zero deposit.** `deposit(0)` must revert, so that an address cannot become a backer with no weight. Test in Task 2.
4. **Treasury balance too low.** An approved voted payment larger than the balance must revert in `release` with `LowBalance`, and the state must stay `Approved` (`SPEC.md:107`). Test in Task 6.
5. **`returnFunds` without allowance or without tokens.** If the agent wallet has spent the tokens or has no allowance, `returnFunds` must revert and leave the state `Released`. This is the protection in gap D3 that stops a paid release from also being returned. Test in Task 6.

## File structure

| File | Responsibility |
| --- | --- |
| `.gitignore` | Ignore `.DS_Store`, `.env`, `contracts/out`, `contracts/cache`, `contracts/broadcast` |
| `contracts/foundry.toml` | Compiler, remappings, RPC endpoints, invariant settings |
| `contracts/src/DolTreasury.sol` | The treasury contract |
| `contracts/src/MockUSD.sol` | Test-only ERC-20 with open `mint` and set decimals |
| `contracts/test/Base.t.sol` | Shared setup: token, treasury, three backers with keys, helpers |
| `contracts/test/MockUSD.t.sol` | Token tests |
| `contracts/test/Funding.t.sol` | `deposit`, `start`, `weightOf` |
| `contracts/test/Requests.t.sol` | `requestPayment`, `budgetLeft`, period roll, `getPayment` |
| `contracts/test/Votes.t.sol` | `vote`, `close`, thresholds with demo deposits |
| `contracts/test/VoteBySig.t.sol` | `voteBySig` valid, replayed, forged, other chain |
| `contracts/test/Release.t.sol` | `release`, `recordSettlement`, `returnFunds` |
| `contracts/test/Invariant.t.sol` | Handler and the balance invariant (gap B8) |
| `contracts/script/Deploy.s.sol` | One-command deployment of `MockUSD` (optional) and `DolTreasury` |
| `contracts/.env.example` | Names of the deploy settings, no values |

---

### Task 1: Foundry project and MockUSD

**Files:**
- Create: `.gitignore`, `contracts/foundry.toml`, `contracts/src/MockUSD.sol`, `contracts/test/MockUSD.t.sol`

**Interfaces:**
- Consumes: nothing.
- Produces: `MockUSD(uint8 decimals_)` with `mint(address to, uint256 amount)` and `decimals() returns (uint8)`. Import path `../src/MockUSD.sol`.

**Prerequisites:** This runs on the developer's Mac, in `~/dev/dol-treasury-agent`, on the branch for this work. It needs `curl` and `git`. No account is needed.

- [ ] **Step 1: Install Foundry**

```bash
curl -L https://foundry.paradigm.xyz | bash
~/.foundry/bin/foundryup
forge --version
```

Expected: `forge --version` prints a version line. Write the version in the commit message of Step 9. The flags in Steps 2 and 3 were not checked against the installed version; if a flag is rejected, run `forge init --help` or `forge install --help` and use the flag it shows for "no commit" or "no git".

- [ ] **Step 2: Create the project**

```bash
cd ~/dev/dol-treasury-agent
forge init contracts --no-git
cd contracts
rm -f src/Counter.sol test/Counter.t.sol script/Counter.s.sol
```

- [ ] **Step 3: Install OpenZeppelin and forge-std**

```bash
cd ~/dev/dol-treasury-agent/contracts
forge install OpenZeppelin/openzeppelin-contracts@v5.1.0
ls lib
```

Expected: `lib` contains `forge-std` and `openzeppelin-contracts`. If `forge init --no-git` left `lib/forge-std` empty, run `forge install foundry-rs/forge-std`.

- [ ] **Step 4: Write `contracts/foundry.toml`** (replace the generated file)

```toml
[profile.default]
src = "src"
out = "out"
libs = ["lib"]
solc_version = "0.8.24"
optimizer = true
optimizer_runs = 200
remappings = [
  "@openzeppelin/contracts/=lib/openzeppelin-contracts/contracts/",
  "forge-std/=lib/forge-std/src/",
]

[rpc_endpoints]
hsk_testnet = "https://testnet.hsk.xyz"
hsk_mainnet = "https://mainnet.hsk.xyz"

[invariant]
runs = 256
depth = 64
fail_on_revert = false
```

- [ ] **Step 5: Write `.gitignore` at the repository root**

```gitignore
.DS_Store
.env
.env.*
!.env.example
node_modules/
contracts/out/
contracts/cache/
contracts/broadcast/
```

- [ ] **Step 6: Write the failing test `contracts/test/MockUSD.t.sol`**

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {MockUSD} from "../src/MockUSD.sol";

contract MockUSDTest is Test {
    function test_decimalsComeFromConstructor() public {
        assertEq(new MockUSD(6).decimals(), 6);
        assertEq(new MockUSD(18).decimals(), 18);
    }

    function test_anyoneCanMint() public {
        MockUSD usd = new MockUSD(6);
        address alice = makeAddr("alice");
        vm.prank(alice);
        usd.mint(alice, 50e6);
        assertEq(usd.balanceOf(alice), 50e6);
    }
}
```

- [ ] **Step 7: Run it to see it fail**

Run: `cd contracts && forge test --match-contract MockUSDTest`
Expected: compile error, `Source "src/MockUSD.sol" not found`.

- [ ] **Step 8: Write `contracts/src/MockUSD.sol`**

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice Test token only. Anyone can mint. Never deploy on mainnet.
contract MockUSD is ERC20 {
    uint8 private immutable _decimals;

    constructor(uint8 decimals_) ERC20("Mock USD (test only)", "mUSD") {
        _decimals = decimals_;
    }

    function decimals() public view override returns (uint8) {
        return _decimals;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}
```

- [ ] **Step 9: Run the tests and commit**

Run: `forge test --match-contract MockUSDTest`
Expected: 2 tests pass.

```bash
cd ~/dev/dol-treasury-agent
git add .gitignore contracts
git commit -m "feat(contracts): Foundry project and MockUSD test token"
```

If `forge install` added a git submodule, `.gitmodules` is in the commit too. That is expected.

---

### Task 2: Funding phase

**Files:**
- Create: `contracts/src/DolTreasury.sol`, `contracts/test/Base.t.sol`, `contracts/test/Funding.t.sol`

**Interfaces:**
- Consumes: `MockUSD` from Task 1.
- Produces, used by every later task:
  - `constructor(IERC20 token_, address founder_, address agent_, uint256 monthlyBudget_, uint256 votingWindow_, uint256 feeAllowance_)`
  - `enum Phase { Funding, Operating }`
  - `enum State { None, Voting, Approved, Rejected, Released, Paid }`
  - `struct Payment { address payee; uint256 amount; bytes32 purposeHash; State state; uint64 deadline; uint256 yes; uint256 no; uint256 releasedAmount; bytes32 txHash; }`
  - Public getters: `token()`, `founder()`, `agent()`, `monthlyBudget()`, `votingWindow()`, `feeAllowance()`, `phase()`, `totalContributed()`, `contributions(address)`, `periodStart()`, `spentThisPeriod()`, `openRelease()`, `hasVoted(bytes32,address)`.
  - `deposit(uint256 amount)`, `start()`, `weightOf(address) returns (uint256)`.
  - All custom errors listed in Step 3.
  - `BaseTest` with `usd`, `t`, `founder`, `agent`, `vendor`, `b50`, `b30`, `b20`, keys `k50`, `k30`, `k20`, constants `USD = 1e6`, `BUDGET = 20e6`, `WINDOW = 180`, `FEE_BPS = 500`, and helpers `_fund()`, `_id(string)`.

- [ ] **Step 1: Write `contracts/test/Base.t.sol`**

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {MockUSD} from "../src/MockUSD.sol";
import {DolTreasury} from "../src/DolTreasury.sol";

abstract contract BaseTest is Test {
    uint256 internal constant USD = 1e6;
    uint256 internal constant BUDGET = 20 * USD;
    uint256 internal constant WINDOW = 180;
    uint256 internal constant FEE_BPS = 500;

    MockUSD internal usd;
    DolTreasury internal t;

    address internal founder = makeAddr("founder");
    address internal agent = makeAddr("agent");
    address internal vendor = makeAddr("vendor");
    address internal b50;
    address internal b30;
    address internal b20;
    uint256 internal k50;
    uint256 internal k30;
    uint256 internal k20;

    function setUp() public virtual {
        (b50, k50) = makeAddrAndKey("backer50");
        (b30, k30) = makeAddrAndKey("backer30");
        (b20, k20) = makeAddrAndKey("backer20");
        usd = new MockUSD(6);
        t = new DolTreasury(IERC20(address(usd)), founder, agent, BUDGET, WINDOW, FEE_BPS);
        _mintAndApprove(b50, 50 * USD);
        _mintAndApprove(b30, 30 * USD);
        _mintAndApprove(b20, 20 * USD);
        // Standing allowance from the agent wallet (SPEC.md:100).
        vm.prank(agent);
        usd.approve(address(t), type(uint256).max);
    }

    function _mintAndApprove(address who, uint256 amount) internal {
        usd.mint(who, amount);
        vm.prank(who);
        usd.approve(address(t), type(uint256).max);
    }

    /// Deposits 50 / 30 / 20 and starts operations.
    function _fund() internal {
        vm.prank(b50);
        t.deposit(50 * USD);
        vm.prank(b30);
        t.deposit(30 * USD);
        vm.prank(b20);
        t.deposit(20 * USD);
        vm.prank(founder);
        t.start();
    }

    function _id(string memory s) internal pure returns (bytes32) {
        return keccak256(bytes(s));
    }
}
```

- [ ] **Step 2: Write the failing tests `contracts/test/Funding.t.sol`**

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {BaseTest} from "./Base.t.sol";
import {DolTreasury} from "../src/DolTreasury.sol";

contract FundingTest is BaseTest {
    function test_constructorStoresSettings() public view {
        assertEq(address(t.token()), address(usd));
        assertEq(t.founder(), founder);
        assertEq(t.agent(), agent);
        assertEq(t.monthlyBudget(), BUDGET);
        assertEq(t.votingWindow(), WINDOW);
        assertEq(t.feeAllowance(), FEE_BPS);
        assertEq(uint8(t.phase()), uint8(DolTreasury.Phase.Funding));
    }

    function test_depositRecordsContribution() public {
        vm.prank(b50);
        t.deposit(50 * USD);
        vm.prank(b50);
        t.deposit(1 * USD);
        assertEq(t.contributions(b50), 51 * USD);
        assertEq(t.weightOf(b50), 51 * USD);
        assertEq(t.totalContributed(), 51 * USD);
        assertEq(usd.balanceOf(address(t)), 51 * USD);
    }

    function test_depositEmitsEvent() public {
        vm.expectEmit(true, false, false, true, address(t));
        emit DolTreasury.Deposited(b30, 30 * USD);
        vm.prank(b30);
        t.deposit(30 * USD);
    }

    function test_depositZeroReverts() public {
        vm.prank(b50);
        vm.expectRevert(DolTreasury.ZeroAmount.selector);
        t.deposit(0);
    }

    function test_depositAfterStartReverts() public {
        _fund();
        vm.prank(b50);
        vm.expectRevert(DolTreasury.WrongPhase.selector);
        t.deposit(1 * USD);
    }

    function test_startOnlyFounder() public {
        vm.prank(b50);
        t.deposit(50 * USD);
        vm.prank(agent);
        vm.expectRevert(DolTreasury.NotFounder.selector);
        t.start();
    }

    function test_startOnce() public {
        _fund();
        vm.prank(founder);
        vm.expectRevert(DolTreasury.WrongPhase.selector);
        t.start();
    }

    function test_startWithNothingDepositedReverts() public {
        vm.prank(founder);
        vm.expectRevert(DolTreasury.NothingDeposited.selector);
        t.start();
    }

    function test_startFixesPhaseAndPeriod() public {
        vm.warp(1_000_000);
        vm.prank(b50);
        t.deposit(50 * USD);
        vm.prank(b30);
        t.deposit(30 * USD);
        vm.prank(b20);
        t.deposit(20 * USD);
        // expectEmit checks the next call only, so it goes just before start.
        vm.expectEmit(false, false, false, true, address(t));
        emit DolTreasury.Started(100 * USD);
        vm.prank(founder);
        t.start();
        assertEq(uint8(t.phase()), uint8(DolTreasury.Phase.Operating));
        assertEq(t.periodStart(), 1_000_000);
        assertEq(t.totalContributed(), 100 * USD);
    }

    function test_nonBackerHasNoWeight() public {
        _fund();
        assertEq(t.weightOf(vendor), 0);
    }
}
```

- [ ] **Step 3: Run to see it fail**

Run: `cd contracts && forge test --match-contract FundingTest`
Expected: compile error, `Source "src/DolTreasury.sol" not found`.

- [ ] **Step 4: Write `contracts/src/DolTreasury.sol`**

```solidity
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
contract DolTreasury is EIP712 {
    using SafeERC20 for IERC20;

    enum Phase {
        Funding,
        Operating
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
    }

    bytes32 public constant VOTE_TYPEHASH = keccak256("Vote(bytes32 invoiceId,bool support)");
    uint256 public constant PERIOD = 30 days;
    uint256 public constant BPS = 10_000;

    IERC20 public immutable token;
    address public immutable founder;
    address public immutable agent;
    uint256 public immutable monthlyBudget;
    uint256 public immutable votingWindow;
    uint256 public immutable feeAllowance;

    Phase public phase;
    uint256 public totalContributed;
    mapping(address => uint256) public contributions;

    uint256 public periodStart;
    uint256 public spentThisPeriod;

    /// @notice The invoice currently in `Released`, or zero when none is.
    bytes32 public openRelease;

    mapping(bytes32 => Payment) internal _payments;
    mapping(bytes32 => mapping(address => bool)) public hasVoted;

    event Deposited(address indexed backer, uint256 amount);
    event Started(uint256 totalContributed);
    event Requested(bytes32 indexed invoiceId, address indexed payee, uint256 amount, bool needsVote);
    event Voted(bytes32 indexed invoiceId, address indexed backer, bool support, uint256 weight);
    event Approved(bytes32 indexed invoiceId);
    event Rejected(bytes32 indexed invoiceId);
    event Released(bytes32 indexed invoiceId, uint256 tokenAmount);
    event Paid(bytes32 indexed invoiceId, bytes32 txHash);
    event Returned(bytes32 indexed invoiceId);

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
        uint256 feeAllowance_
    ) EIP712("DolTreasury", "1") {
        token = token_;
        founder = founder_;
        agent = agent_;
        monthlyBudget = monthlyBudget_;
        votingWindow = votingWindow_;
        feeAllowance = feeAllowance_;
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

    function start() external {
        if (msg.sender != founder) revert NotFounder();
        if (phase != Phase.Funding) revert WrongPhase();
        if (totalContributed == 0) revert NothingDeposited();
        phase = Phase.Operating;
        periodStart = block.timestamp;
        emit Started(totalContributed);
    }

    function weightOf(address backer) external view returns (uint256) {
        return contributions[backer];
    }
}
```

- [ ] **Step 5: Run the tests**

Run: `forge test --match-contract FundingTest -vv`
Expected: 10 tests pass.

- [ ] **Step 6: Commit**

```bash
git add contracts/src/DolTreasury.sol contracts/test/Base.t.sol contracts/test/Funding.t.sol
git commit -m "feat(contracts): DolTreasury funding phase"
```

---

### Task 3: Payment requests and the monthly budget

**Files:**
- Modify: `contracts/src/DolTreasury.sol` (add functions after `weightOf`)
- Create: `contracts/test/Requests.t.sol`

**Interfaces:**
- Consumes: `BaseTest`, `_fund()`, `_id()` from Task 2.
- Produces:
  - `requestPayment(bytes32 invoiceId, address payee, uint256 amount, bytes32 purposeHash)`
  - `budgetLeft() returns (uint256)`
  - `getPayment(bytes32 invoiceId) returns (Payment memory)`

- [ ] **Step 1: Write the failing tests `contracts/test/Requests.t.sol`**

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {BaseTest} from "./Base.t.sol";
import {DolTreasury} from "../src/DolTreasury.sol";

contract RequestsTest is BaseTest {
    function setUp() public override {
        super.setUp();
        _fund();
    }

    function _request(string memory name, uint256 amount) internal returns (bytes32 id) {
        id = _id(name);
        vm.prank(agent);
        t.requestPayment(id, vendor, amount, keccak256("purpose"));
    }

    function test_inBudgetIsApprovedAndReducesBudget() public {
        bytes32 id = _id("inv-5");
        vm.expectEmit(true, true, false, true, address(t));
        emit DolTreasury.Requested(id, vendor, 5 * USD, false);
        vm.expectEmit(true, false, false, false, address(t));
        emit DolTreasury.Approved(id);
        vm.prank(agent);
        t.requestPayment(id, vendor, 5 * USD, keccak256("purpose"));

        DolTreasury.Payment memory p = t.getPayment(id);
        assertEq(uint8(p.state), uint8(DolTreasury.State.Approved));
        assertEq(p.payee, vendor);
        assertEq(p.amount, 5 * USD);
        assertEq(p.purposeHash, keccak256("purpose"));
        assertEq(t.budgetLeft(), 15 * USD);
    }

    function test_amountEqualToBudgetLeftIsApproved() public {
        _request("a", 5 * USD);
        bytes32 id = _request("b", 15 * USD);
        assertEq(uint8(t.getPayment(id).state), uint8(DolTreasury.State.Approved));
        assertEq(t.budgetLeft(), 0);
    }

    function test_overBudgetGoesToVoteAndLeavesBudget() public {
        _request("inv-5", 5 * USD);
        vm.warp(block.timestamp + 10);
        bytes32 id = _request("inv-50", 50 * USD);
        DolTreasury.Payment memory p = t.getPayment(id);
        assertEq(uint8(p.state), uint8(DolTreasury.State.Voting));
        assertEq(p.deadline, block.timestamp + WINDOW);
        assertEq(t.budgetLeft(), 15 * USD);
    }

    function test_onlyAgentCanRequest() public {
        vm.prank(founder);
        vm.expectRevert(DolTreasury.NotAgent.selector);
        t.requestPayment(_id("x"), vendor, 1 * USD, bytes32(0));
    }

    function test_requestInFundingReverts() public {
        DolTreasury fresh = new DolTreasury(t.token(), founder, agent, BUDGET, WINDOW, FEE_BPS);
        vm.prank(agent);
        vm.expectRevert(DolTreasury.WrongPhase.selector);
        fresh.requestPayment(_id("x"), vendor, 1 * USD, bytes32(0));
    }

    function test_sameInvoiceIdTwiceReverts() public {
        _request("dup", 1 * USD);
        vm.prank(agent);
        vm.expectRevert(DolTreasury.AlreadyRequested.selector);
        t.requestPayment(_id("dup"), vendor, 1 * USD, bytes32(0));
    }

    function test_zeroInvoiceIdReverts() public {
        vm.prank(agent);
        vm.expectRevert(DolTreasury.BadInvoiceId.selector);
        t.requestPayment(bytes32(0), vendor, 1 * USD, bytes32(0));
    }

    function test_zeroPayeeReverts() public {
        vm.prank(agent);
        vm.expectRevert(DolTreasury.ZeroPayee.selector);
        t.requestPayment(_id("x"), address(0), 1 * USD, bytes32(0));
    }

    function test_zeroAmountReverts() public {
        vm.prank(agent);
        vm.expectRevert(DolTreasury.ZeroAmount.selector);
        t.requestPayment(_id("x"), vendor, 0, bytes32(0));
    }

    function test_budgetResetsAfter30Days() public {
        _request("a", 20 * USD);
        assertEq(t.budgetLeft(), 0);
        uint256 start = t.periodStart();

        vm.warp(start + 30 days - 1);
        assertEq(t.budgetLeft(), 0);

        vm.warp(start + 30 days);
        assertEq(t.budgetLeft(), BUDGET); // view shows the roll before any write
        bytes32 id = _request("b", 20 * USD);
        assertEq(uint8(t.getPayment(id).state), uint8(DolTreasury.State.Approved));
        assertEq(t.periodStart(), start + 30 days);
    }

    function test_rollSkipsWholeEmptyPeriods() public {
        uint256 start = t.periodStart();
        vm.warp(start + 95 days); // three whole periods and 5 days
        _request("a", 1 * USD);
        assertEq(t.periodStart(), start + 90 days);
        assertEq(t.spentThisPeriod(), 1 * USD);
    }

    function test_votedPaymentDoesNotCountAgainstBudget() public {
        _request("big", 50 * USD);
        assertEq(t.spentThisPeriod(), 0);
        assertEq(t.budgetLeft(), BUDGET);
    }
}
```

- [ ] **Step 2: Run to see it fail**

Run: `forge test --match-contract RequestsTest`
Expected: compile error, `Member "requestPayment" not found`.

- [ ] **Step 3: Add to `DolTreasury.sol`, after `weightOf`**

```solidity
    // --------------------------------------------------------------- requests

    function requestPayment(bytes32 invoiceId, address payee, uint256 amount, bytes32 purposeHash)
        external
        onlyAgent
    {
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
```

- [ ] **Step 4: Run all tests**

Run: `forge test -vv`
Expected: all tests in `MockUSDTest`, `FundingTest` and `RequestsTest` pass (24 tests).

- [ ] **Step 5: Commit**

```bash
git add contracts/src/DolTreasury.sol contracts/test/Requests.t.sol
git commit -m "feat(contracts): payment requests and monthly budget"
```

---

### Task 4: Weighted votes and close

**Files:**
- Modify: `contracts/src/DolTreasury.sol` (add after `_rollPeriod`)
- Create: `contracts/test/Votes.t.sol`

**Interfaces:**
- Consumes: `requestPayment`, `getPayment`, `BaseTest`.
- Produces: `vote(bytes32 invoiceId, bool support)`, `close(bytes32 invoiceId)`, internal `_vote(bytes32 invoiceId, address backer, bool support)` (Task 5 calls it).

- [ ] **Step 1: Write the failing tests `contracts/test/Votes.t.sol`**

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {BaseTest} from "./Base.t.sol";
import {DolTreasury} from "../src/DolTreasury.sol";

contract VotesTest is BaseTest {
    bytes32 internal id;

    function setUp() public override {
        super.setUp();
        _fund();
        id = _id("inv-50");
        vm.prank(agent);
        t.requestPayment(id, vendor, 50 * USD, bytes32(0));
    }

    function _state() internal view returns (DolTreasury.State) {
        return t.getPayment(id).state;
    }

    function test_fiftyAloneDoesNotPass() public {
        vm.prank(b50);
        t.vote(id, true);
        assertEq(uint8(_state()), uint8(DolTreasury.State.Voting));
        assertEq(t.getPayment(id).yes, 50 * USD);
    }

    function test_fiftyPlusTwentyPasses() public {
        vm.prank(b50);
        t.vote(id, true);
        vm.expectEmit(true, false, false, false, address(t));
        emit DolTreasury.Approved(id);
        vm.prank(b20);
        t.vote(id, true);
        assertEq(uint8(_state()), uint8(DolTreasury.State.Approved));
    }

    function test_thirtyPlusTwentyNoRejects() public {
        vm.prank(b30);
        t.vote(id, false);
        assertEq(uint8(_state()), uint8(DolTreasury.State.Voting));
        vm.expectEmit(true, false, false, false, address(t));
        emit DolTreasury.Rejected(id);
        vm.prank(b20);
        t.vote(id, false);
        assertEq(uint8(_state()), uint8(DolTreasury.State.Rejected));
    }

    function test_fiftyAloneCanReject() public {
        vm.prank(b50);
        t.vote(id, false);
        assertEq(uint8(_state()), uint8(DolTreasury.State.Rejected));
    }

    function test_voteEmitsWeight() public {
        vm.expectEmit(true, true, false, true, address(t));
        emit DolTreasury.Voted(id, b30, true, 30 * USD);
        vm.prank(b30);
        t.vote(id, true);
    }

    function test_cannotVoteTwice() public {
        vm.prank(b30);
        t.vote(id, true);
        vm.prank(b30);
        vm.expectRevert(DolTreasury.AlreadyVoted.selector);
        t.vote(id, false);
    }

    function test_nonBackerReverts() public {
        vm.prank(vendor);
        vm.expectRevert(DolTreasury.NotBacker.selector);
        t.vote(id, true);
    }

    function test_voteAtDeadlineWorksAfterReverts() public {
        uint256 deadline = t.getPayment(id).deadline;
        vm.warp(deadline);
        vm.prank(b30);
        t.vote(id, true);
        vm.warp(deadline + 1);
        vm.prank(b20);
        vm.expectRevert(DolTreasury.VotingClosed.selector);
        t.vote(id, true);
    }

    function test_voteOnDecidedPaymentReverts() public {
        vm.prank(b50);
        t.vote(id, false); // rejected
        vm.prank(b30);
        vm.expectRevert(DolTreasury.WrongState.selector);
        t.vote(id, true);
    }

    function test_closeBeforeDeadlineReverts() public {
        vm.expectRevert(DolTreasury.VotingOpen.selector);
        t.close(id);
    }

    function test_closeAfterDeadlineRejects() public {
        vm.warp(t.getPayment(id).deadline + 1);
        vm.expectEmit(true, false, false, false, address(t));
        emit DolTreasury.Rejected(id);
        vm.prank(vendor); // anyone
        t.close(id);
        assertEq(uint8(_state()), uint8(DolTreasury.State.Rejected));
    }

    function test_closeOnApprovedReverts() public {
        vm.prank(b50);
        t.vote(id, true);
        vm.prank(b20);
        t.vote(id, true);
        vm.warp(t.getPayment(id).deadline + 1);
        vm.expectRevert(DolTreasury.WrongState.selector);
        t.close(id);
    }
}
```

- [ ] **Step 2: Run to see it fail**

Run: `forge test --match-contract VotesTest`
Expected: compile error, `Member "vote" not found`.

- [ ] **Step 3: Add to `DolTreasury.sol`, after `_rollPeriod`**

```solidity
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
        } else if (2 * p.no >= totalContributed) {
            p.state = State.Rejected;
            emit Rejected(invoiceId);
        }
    }
```

- [ ] **Step 4: Run all tests**

Run: `forge test -vv`
Expected: all pass (36 tests).

- [ ] **Step 5: Commit**

```bash
git add contracts/src/DolTreasury.sol contracts/test/Votes.t.sol
git commit -m "feat(contracts): weighted votes and close"
```

---

### Task 5: Votes by signature

**Files:**
- Modify: `contracts/src/DolTreasury.sol` (add after `close`)
- Create: `contracts/test/VoteBySig.t.sol`

**Interfaces:**
- Consumes: `_vote` from Task 4.
- Produces, used by the server relay in Plan 2 and the vote page in Plan 3:
  - `voteBySig(bytes32 invoiceId, bool support, bytes calldata signature)`
  - `voteDigest(bytes32 invoiceId, bool support) returns (bytes32)` — the EIP-712 digest the backer signs.
  - `domainSeparator() returns (bytes32)`.
  - Typed data for wallets: domain `{ name: "DolTreasury", version: "1", chainId, verifyingContract }`, primary type `Vote`, fields `invoiceId: bytes32`, `support: bool`.

- [ ] **Step 1: Write the failing tests `contracts/test/VoteBySig.t.sol`**

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {BaseTest} from "./Base.t.sol";
import {DolTreasury} from "../src/DolTreasury.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";

contract VoteBySigTest is BaseTest {
    bytes32 internal id;
    address internal relayer = makeAddr("relayer");

    function setUp() public override {
        super.setUp();
        _fund();
        id = _id("inv-50");
        vm.prank(agent);
        t.requestPayment(id, vendor, 50 * USD, bytes32(0));
    }

    function _sign(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    function test_digestMatchesEip712() public view {
        bytes32 structHash = keccak256(abi.encode(t.VOTE_TYPEHASH(), id, true));
        bytes32 expected = keccak256(abi.encodePacked("\x19\x01", t.domainSeparator(), structHash));
        assertEq(t.voteDigest(id, true), expected);
        assertEq(t.VOTE_TYPEHASH(), keccak256("Vote(bytes32 invoiceId,bool support)"));
    }

    function test_validSignatureCountsForSigner() public {
        bytes memory sig = _sign(k30, t.voteDigest(id, true));
        vm.expectEmit(true, true, false, true, address(t));
        emit DolTreasury.Voted(id, b30, true, 30 * USD);
        vm.prank(relayer);
        t.voteBySig(id, true, sig);
        assertTrue(t.hasVoted(id, b30));
        assertEq(t.getPayment(id).yes, 30 * USD);
    }

    function test_relayedVotesPassDemoProposal() public {
        vm.prank(relayer);
        t.voteBySig(id, true, _sign(k50, t.voteDigest(id, true)));
        vm.prank(relayer);
        t.voteBySig(id, true, _sign(k20, t.voteDigest(id, true)));
        assertEq(uint8(t.getPayment(id).state), uint8(DolTreasury.State.Approved));
    }

    function test_replayReverts() public {
        bytes memory sig = _sign(k30, t.voteDigest(id, true));
        vm.prank(relayer);
        t.voteBySig(id, true, sig);
        vm.prank(relayer);
        vm.expectRevert(DolTreasury.AlreadyVoted.selector);
        t.voteBySig(id, true, sig);
    }

    function test_flippedSupportDoesNotCountForBacker() public {
        // Signature for "yes" submitted as "no" recovers a different address.
        bytes memory sig = _sign(k30, t.voteDigest(id, true));
        vm.prank(relayer);
        vm.expectRevert(DolTreasury.NotBacker.selector);
        t.voteBySig(id, false, sig);
    }

    function test_forgedByNonBackerReverts() public {
        (, uint256 strangerKey) = makeAddrAndKey("stranger");
        bytes memory sig = _sign(strangerKey, t.voteDigest(id, true));
        vm.prank(relayer);
        vm.expectRevert(DolTreasury.NotBacker.selector);
        t.voteBySig(id, true, sig);
    }

    function test_malformedSignatureReverts() public {
        vm.prank(relayer);
        vm.expectRevert(abi.encodeWithSelector(ECDSA.ECDSAInvalidSignatureLength.selector, 3));
        t.voteBySig(id, true, hex"010203");
    }

    function test_signatureForOtherTreasuryReverts() public {
        // Same code, other address: the mainnet-copy case (gap B1).
        DolTreasury other = new DolTreasury(IERC20(address(usd)), founder, agent, BUDGET, WINDOW, FEE_BPS);
        bytes memory sig = _sign(k30, other.voteDigest(id, true));
        vm.prank(relayer);
        vm.expectRevert(DolTreasury.NotBacker.selector);
        t.voteBySig(id, true, sig);
    }
}
```

- [ ] **Step 2: Run to see it fail**

Run: `forge test --match-contract VoteBySigTest`
Expected: compile error, `Member "voteDigest" not found`.

- [ ] **Step 3: Add to `DolTreasury.sol`, after `close`**

```solidity
    /// @notice Relayed vote. The signer is recovered from an EIP-712
    /// signature over Vote(invoiceId, support). Replay is blocked because
    /// a backer cannot vote twice; the domain binds chain and contract.
    function voteBySig(bytes32 invoiceId, bool support, bytes calldata signature) external {
        address backer = ECDSA.recover(voteDigest(invoiceId, support), signature);
        _vote(invoiceId, backer, support);
    }

    function voteDigest(bytes32 invoiceId, bool support) public view returns (bytes32) {
        return _hashTypedDataV4(keccak256(abi.encode(VOTE_TYPEHASH, invoiceId, support)));
    }

    function domainSeparator() external view returns (bytes32) {
        return _domainSeparatorV4();
    }
```

- [ ] **Step 4: Run all tests**

Run: `forge test -vv`
Expected: all pass (44 tests). If `test_malformedSignatureReverts` fails on the error data, check the error name in `lib/openzeppelin-contracts/contracts/utils/cryptography/ECDSA.sol` and match it.

- [ ] **Step 5: Commit**

```bash
git add contracts/src/DolTreasury.sol contracts/test/VoteBySig.t.sol
git commit -m "feat(contracts): EIP-712 voteBySig"
```

---

### Task 6: Release, settlement and return

**Files:**
- Modify: `contracts/src/DolTreasury.sol` (add after `domainSeparator`)
- Create: `contracts/test/Release.t.sol`

**Interfaces:**
- Consumes: everything above.
- Produces, used by the payer in Plan 2:
  - `releaseCap(bytes32 invoiceId) returns (uint256)` — `amount + amount * feeAllowance / BPS`. The payer compares `token_total_raw` with it before `release` (gap B2).
  - `release(bytes32 invoiceId, uint256 tokenAmount)`
  - `recordSettlement(bytes32 invoiceId, bytes32 txHash)`
  - `returnFunds(bytes32 invoiceId)`

- [ ] **Step 1: Write the failing tests `contracts/test/Release.t.sol`**

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {BaseTest} from "./Base.t.sol";
import {DolTreasury} from "../src/DolTreasury.sol";

contract ReleaseTest is BaseTest {
    bytes32 internal small; // 5 USD, approved by budget
    bytes32 internal big; // 50 USD, in Voting

    function setUp() public override {
        super.setUp();
        _fund();
        small = _id("inv-5");
        big = _id("inv-50");
        vm.startPrank(agent);
        t.requestPayment(small, vendor, 5 * USD, bytes32(0));
        t.requestPayment(big, vendor, 50 * USD, bytes32(0));
        vm.stopPrank();
    }

    function _approveBig() internal {
        vm.prank(b50);
        t.vote(big, true);
        vm.prank(b20);
        t.vote(big, true);
    }

    function _release(bytes32 id, uint256 amount) internal {
        vm.prank(agent);
        t.release(id, amount);
    }

    function test_releaseCapIsAmountPlusFee() public view {
        assertEq(t.releaseCap(small), 5 * USD + 250_000); // 5.25 USD
    }

    function test_releaseSendsToAgent() public {
        vm.expectEmit(true, false, false, true, address(t));
        emit DolTreasury.Released(small, 5_100_000);
        _release(small, 5_100_000);
        DolTreasury.Payment memory p = t.getPayment(small);
        assertEq(uint8(p.state), uint8(DolTreasury.State.Released));
        assertEq(p.releasedAmount, 5_100_000);
        assertEq(usd.balanceOf(agent), 5_100_000);
        assertEq(usd.balanceOf(address(t)), 100 * USD - 5_100_000);
        assertEq(t.openRelease(), small);
    }

    function test_releaseAtCapWorksAboveReverts() public {
        uint256 cap = t.releaseCap(small);
        vm.prank(agent);
        vm.expectRevert(DolTreasury.OverCap.selector);
        t.release(small, cap + 1);
        _release(small, cap);
    }

    function test_releaseZeroReverts() public {
        vm.prank(agent);
        vm.expectRevert(DolTreasury.ZeroAmount.selector);
        t.release(small, 0);
    }

    function test_releaseOnlyAgent() public {
        vm.prank(founder);
        vm.expectRevert(DolTreasury.NotAgent.selector);
        t.release(small, 5 * USD);
    }

    function test_votingPaymentCannotBeReleased() public {
        vm.prank(agent);
        vm.expectRevert(DolTreasury.WrongState.selector);
        t.release(big, 50 * USD);
    }

    function test_rejectedPaymentCannotBeReleased() public {
        vm.prank(b50);
        t.vote(big, false);
        vm.prank(agent);
        vm.expectRevert(DolTreasury.WrongState.selector);
        t.release(big, 50 * USD);
    }

    function test_unknownPaymentCannotBeReleased() public {
        vm.prank(agent);
        vm.expectRevert(DolTreasury.WrongState.selector);
        t.release(_id("never"), 1 * USD);
    }

    function test_secondReleaseRefusedWhileOneIsOpen() public {
        _approveBig();
        _release(small, 5 * USD);
        vm.prank(agent);
        vm.expectRevert(DolTreasury.ReleaseOpen.selector);
        t.release(big, 50 * USD);
    }

    function test_releaseRefusedWhenBalanceTooLow() public {
        bytes32 huge = _id("inv-200");
        vm.prank(agent);
        t.requestPayment(huge, vendor, 200 * USD, bytes32(0));
        vm.prank(b50);
        t.vote(huge, true);
        vm.prank(b30);
        t.vote(huge, true);
        vm.prank(agent);
        vm.expectRevert(DolTreasury.LowBalance.selector);
        t.release(huge, 200 * USD);
        assertEq(uint8(t.getPayment(huge).state), uint8(DolTreasury.State.Approved));
    }

    function test_recordSettlementMarksPaidAndFreesRelease() public {
        _approveBig();
        _release(small, 5 * USD);
        bytes32 txHash = keccak256("hsp-tx");
        vm.expectEmit(true, false, false, true, address(t));
        emit DolTreasury.Paid(small, txHash);
        vm.prank(agent);
        t.recordSettlement(small, txHash);
        DolTreasury.Payment memory p = t.getPayment(small);
        assertEq(uint8(p.state), uint8(DolTreasury.State.Paid));
        assertEq(p.txHash, txHash);
        assertEq(t.openRelease(), bytes32(0));
        _release(big, 50 * USD); // next release now allowed
    }

    function test_recordSettlementOnlyFromReleased() public {
        vm.prank(agent);
        vm.expectRevert(DolTreasury.WrongState.selector);
        t.recordSettlement(small, keccak256("x"));
    }

    function test_recordSettlementZeroHashReverts() public {
        _release(small, 5 * USD);
        vm.prank(agent);
        vm.expectRevert(DolTreasury.ZeroTxHash.selector);
        t.recordSettlement(small, bytes32(0));
    }

    function test_recordSettlementOnlyAgent() public {
        _release(small, 5 * USD);
        vm.prank(founder);
        vm.expectRevert(DolTreasury.NotAgent.selector);
        t.recordSettlement(small, keccak256("x"));
    }

    function test_returnFundsRestoresBalanceAndApproved() public {
        _release(small, 5_100_000);
        vm.expectEmit(true, false, false, false, address(t));
        emit DolTreasury.Returned(small);
        vm.prank(agent);
        t.returnFunds(small);
        DolTreasury.Payment memory p = t.getPayment(small);
        assertEq(uint8(p.state), uint8(DolTreasury.State.Approved));
        assertEq(p.releasedAmount, 0);
        assertEq(usd.balanceOf(address(t)), 100 * USD);
        assertEq(usd.balanceOf(agent), 0);
        assertEq(t.openRelease(), bytes32(0));
        assertEq(t.budgetLeft(), 15 * USD); // gap B6: budget not refunded
    }

    function test_returnFundsOnlyFromReleased() public {
        vm.prank(agent);
        vm.expectRevert(DolTreasury.WrongState.selector);
        t.returnFunds(small);
    }

    function test_returnFundsOnlyAgent() public {
        _release(small, 5 * USD);
        vm.prank(founder);
        vm.expectRevert(DolTreasury.NotAgent.selector);
        t.returnFunds(small);
    }

    function test_returnFundsRevertsWhenAgentAlreadyPaid() public {
        // Gap D3: tokens already went to the vendor, so return must fail.
        _release(small, 5 * USD);
        vm.prank(agent);
        usd.transfer(vendor, 5 * USD);
        vm.prank(agent);
        vm.expectRevert();
        t.returnFunds(small);
        assertEq(uint8(t.getPayment(small).state), uint8(DolTreasury.State.Released));
    }

    function test_returnFundsRevertsWithoutAllowance() public {
        _release(small, 5 * USD);
        vm.prank(agent);
        usd.approve(address(t), 0);
        vm.prank(agent);
        vm.expectRevert();
        t.returnFunds(small);
        assertEq(uint8(t.getPayment(small).state), uint8(DolTreasury.State.Released));
    }

    function test_returnedPaymentCanBeReleasedAgain() public {
        _release(small, 5 * USD);
        vm.prank(agent);
        t.returnFunds(small);
        _release(small, 5_200_000);
        assertEq(t.getPayment(small).releasedAmount, 5_200_000);
    }
}
```

- [ ] **Step 2: Run to see it fail**

Run: `forge test --match-contract ReleaseTest`
Expected: compile error, `Member "releaseCap" not found`.

- [ ] **Step 3: Add to `DolTreasury.sol`, after `domainSeparator`**

```solidity
    // --------------------------------------------------------------- payments

    function releaseCap(bytes32 invoiceId) public view returns (uint256) {
        uint256 amount = _payments[invoiceId].amount;
        return amount + (amount * feeAllowance) / BPS;
    }

    function release(bytes32 invoiceId, uint256 tokenAmount) external onlyAgent {
        Payment storage p = _payments[invoiceId];
        if (p.state != State.Approved) revert WrongState();
        if (openRelease != bytes32(0)) revert ReleaseOpen();
        if (tokenAmount == 0) revert ZeroAmount();
        if (tokenAmount > releaseCap(invoiceId)) revert OverCap();
        if (token.balanceOf(address(this)) < tokenAmount) revert LowBalance();

        p.state = State.Released;
        p.releasedAmount = tokenAmount;
        openRelease = invoiceId;
        token.safeTransfer(agent, tokenAmount);
        emit Released(invoiceId, tokenAmount);
    }

    function recordSettlement(bytes32 invoiceId, bytes32 txHash) external onlyAgent {
        Payment storage p = _payments[invoiceId];
        if (p.state != State.Released) revert WrongState();
        if (txHash == bytes32(0)) revert ZeroTxHash();
        p.state = State.Paid;
        p.txHash = txHash;
        openRelease = bytes32(0);
        emit Paid(invoiceId, txHash);
    }

    function returnFunds(bytes32 invoiceId) external onlyAgent {
        Payment storage p = _payments[invoiceId];
        if (p.state != State.Released) revert WrongState();
        uint256 amount = p.releasedAmount;
        p.state = State.Approved;
        p.releasedAmount = 0;
        openRelease = bytes32(0);
        token.safeTransferFrom(agent, address(this), amount);
        emit Returned(invoiceId);
    }
```

- [ ] **Step 4: Run all tests**

Run: `forge test -vv`
Expected: all pass (64 tests).

- [ ] **Step 5: Commit**

```bash
git add contracts/src/DolTreasury.sol contracts/test/Release.t.sol
git commit -m "feat(contracts): release, recordSettlement and returnFunds"
```

---

### Task 7: Balance invariant (fuzz)

**Files:**
- Create: `contracts/test/Invariant.t.sol`

**Interfaces:**
- Consumes: the whole contract API.
- Produces: nothing for later tasks.

The spec line is "the treasury's balance plus all released and paid amounts always equals `totalContributed`" (`SPEC.md:196`). Gap B8 defines "released and paid amounts" as `releasedAmount` over payments in `Released` or `Paid`.

- [ ] **Step 1: Write `contracts/test/Invariant.t.sol`**

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {MockUSD} from "../src/MockUSD.sol";
import {DolTreasury} from "../src/DolTreasury.sol";

contract Handler is Test {
    DolTreasury internal t;
    MockUSD internal usd;
    address internal agent;
    address internal vendor = address(0xBEEF);
    address[] internal backers;
    bytes32[] public ids;

    constructor(DolTreasury t_, MockUSD usd_, address agent_, address[] memory backers_) {
        t = t_;
        usd = usd_;
        agent = agent_;
        backers = backers_;
    }

    function idCount() external view returns (uint256) {
        return ids.length;
    }

    function _pick(uint256 seed) internal view returns (bytes32 id, DolTreasury.Payment memory p, bool ok) {
        if (ids.length == 0) return (id, p, false);
        id = ids[seed % ids.length];
        p = t.getPayment(id);
        ok = true;
    }

    function request(uint256 amount, uint256 seed) external {
        amount = bound(amount, 1, 150e6);
        bytes32 id = keccak256(abi.encode(ids.length, seed));
        vm.prank(agent);
        t.requestPayment(id, vendor, amount, bytes32(0));
        ids.push(id);
    }

    function vote(uint256 seed, uint256 who, bool support) external {
        (bytes32 id, DolTreasury.Payment memory p, bool ok) = _pick(seed);
        if (!ok || p.state != DolTreasury.State.Voting || block.timestamp > p.deadline) return;
        address b = backers[who % backers.length];
        if (t.hasVoted(id, b)) return;
        vm.prank(b);
        t.vote(id, support);
    }

    function close(uint256 seed) external {
        (bytes32 id, DolTreasury.Payment memory p, bool ok) = _pick(seed);
        if (!ok || p.state != DolTreasury.State.Voting || block.timestamp <= p.deadline) return;
        t.close(id);
    }

    function release(uint256 seed, uint256 amount) external {
        (bytes32 id, DolTreasury.Payment memory p, bool ok) = _pick(seed);
        if (!ok || p.state != DolTreasury.State.Approved || t.openRelease() != bytes32(0)) return;
        amount = bound(amount, 1, t.releaseCap(id));
        if (usd.balanceOf(address(t)) < amount) return;
        vm.prank(agent);
        t.release(id, amount);
    }

    function settle(uint256 seed) external {
        bytes32 id = t.openRelease();
        if (id == bytes32(0)) return;
        uint256 amount = t.getPayment(id).releasedAmount;
        vm.prank(agent);
        usd.transfer(vendor, amount); // the HSP payment
        vm.prank(agent);
        t.recordSettlement(id, keccak256(abi.encode(seed, id)));
    }

    function giveBack() external {
        bytes32 id = t.openRelease();
        if (id == bytes32(0)) return;
        vm.prank(agent);
        t.returnFunds(id);
    }

    function warp(uint256 secs) external {
        vm.warp(block.timestamp + bound(secs, 0, 40 days));
    }
}

contract InvariantTest is Test {
    DolTreasury internal t;
    MockUSD internal usd;
    Handler internal handler;
    address internal agent = makeAddr("agent");

    function setUp() public {
        usd = new MockUSD(6);
        address founder = makeAddr("founder");
        t = new DolTreasury(IERC20(address(usd)), founder, agent, 20e6, 180, 500);

        address[] memory backers = new address[](3);
        uint256[3] memory amounts = [uint256(50e6), 30e6, 20e6];
        for (uint256 i; i < 3; i++) {
            backers[i] = makeAddr(string(abi.encode("backer", i)));
            usd.mint(backers[i], amounts[i]);
            vm.startPrank(backers[i]);
            usd.approve(address(t), amounts[i]);
            t.deposit(amounts[i]);
            vm.stopPrank();
        }
        vm.prank(founder);
        t.start();
        vm.prank(agent);
        usd.approve(address(t), type(uint256).max);

        handler = new Handler(t, usd, agent, backers);
        targetContract(address(handler));
    }

    function invariant_balancePlusReleasedEqualsContributed() public view {
        uint256 out;
        uint256 n = handler.idCount();
        for (uint256 i; i < n; i++) {
            DolTreasury.Payment memory p = t.getPayment(handler.ids(i));
            if (p.state == DolTreasury.State.Released || p.state == DolTreasury.State.Paid) {
                out += p.releasedAmount;
            }
        }
        assertEq(usd.balanceOf(address(t)) + out, t.totalContributed());
    }

    function invariant_atMostOneReleased() public view {
        uint256 released;
        uint256 n = handler.idCount();
        for (uint256 i; i < n; i++) {
            if (t.getPayment(handler.ids(i)).state == DolTreasury.State.Released) released++;
        }
        assertLe(released, 1);
        if (released == 0) assertEq(t.openRelease(), bytes32(0));
    }

    function invariant_spentNeverAboveBudget() public view {
        assertLe(t.spentThisPeriod(), t.monthlyBudget());
    }
}
```

- [ ] **Step 2: Run the invariant tests**

Run: `forge test --match-contract InvariantTest -vv`
Expected: 3 invariants pass with 256 runs each. If one fails, Foundry prints the call sequence. Fix the contract, not the invariant, unless the sequence includes a direct token transfer to the treasury (accepted by gap B8; the handler never does this).

- [ ] **Step 3: Run the full suite and the gas report**

Run: `forge test && forge test --gas-report | tail -40`
Expected: every test passes. Keep the gas report output for the README.

- [ ] **Step 4: Commit**

```bash
git add contracts/test/Invariant.t.sol
git commit -m "test(contracts): balance and single-release invariants"
```

---

### Task 8: Deploy script and HSK testnet deployment

**Files:**
- Create: `contracts/script/Deploy.s.sol`, `contracts/.env.example`

**Interfaces:**
- Consumes: `DolTreasury`, `MockUSD`.
- Produces: the deployed `TREASURY_ADDRESS` and `TOKEN_ADDRESS` on HSK testnet. Plan 2 reads both from settings.

**Prerequisites:** Step 4 runs on the developer's Mac. It needs a deployer private key that holds HSK testnet gas (HSK on chain 133). This plan does not name a faucet for HSK testnet; I did not check one. It also needs the founder and agent wallet addresses. The agent wallet address must be the one whose key goes into Fly.io secrets in Plan 2.

- [ ] **Step 1: Write `contracts/script/Deploy.s.sol`**

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {DolTreasury} from "../src/DolTreasury.sol";
import {MockUSD} from "../src/MockUSD.sol";

/// One command per deployment (gap B12). Each full rehearsal needs a new one,
/// because the budget and the weights cannot be reset.
///
/// TOKEN unset: deploys MockUSD with MOCK_DECIMALS (default 6). Test only.
contract Deploy is Script {
    function run() external returns (DolTreasury treasury, address token) {
        token = vm.envOr("TOKEN", address(0));
        address founder = vm.envAddress("FOUNDER");
        address agent = vm.envAddress("AGENT");
        uint256 budget = vm.envUint("MONTHLY_BUDGET");
        uint256 window = vm.envUint("VOTING_WINDOW");
        uint256 feeBps = vm.envOr("FEE_BPS", uint256(500));

        vm.startBroadcast();
        if (token == address(0)) {
            uint8 decimals = uint8(vm.envOr("MOCK_DECIMALS", uint256(6)));
            token = address(new MockUSD(decimals));
        }
        treasury = new DolTreasury(IERC20(token), founder, agent, budget, window, feeBps);
        vm.stopBroadcast();

        console2.log("TOKEN_ADDRESS", token);
        console2.log("TREASURY_ADDRESS", address(treasury));
    }
}
```

- [ ] **Step 2: Write `contracts/.env.example`**

```bash
# Copy to contracts/.env (git-ignored). Never commit real values.
DEPLOYER_KEY=
FOUNDER=
AGENT=
# Raw token units. 20 USD at 6 decimals:
MONTHLY_BUDGET=20000000
# Seconds. Demo: 180.
VOTING_WINDOW=180
FEE_BPS=500
# Leave TOKEN commented out to deploy MockUSD (test only).
# An empty TOKEN= line may fail to parse as an address.
# TOKEN=
MOCK_DECIMALS=6
```

- [ ] **Step 3: Dry-run on a local simulation**

```bash
cd ~/dev/dol-treasury-agent/contracts
FOUNDER=0x0000000000000000000000000000000000000001 \
AGENT=0x0000000000000000000000000000000000000002 \
MONTHLY_BUDGET=20000000 VOTING_WINDOW=180 \
forge script script/Deploy.s.sol
```

Expected: the script prints `TOKEN_ADDRESS` and `TREASURY_ADDRESS` with no broadcast.

- [ ] **Step 4: Deploy to HSK testnet**

This step sends real transactions to HSK testnet from the deployer key. It costs only test gas, but it cannot be undone.

```bash
cd ~/dev/dol-treasury-agent/contracts
cp .env.example .env   # then fill DEPLOYER_KEY, FOUNDER, AGENT
set -a; source .env; set +a
cast chain-id --rpc-url hsk_testnet          # expect 133
forge script script/Deploy.s.sol --rpc-url hsk_testnet --private-key "$DEPLOYER_KEY" --broadcast
```

Expected: `cast chain-id` prints `133`. The script prints both addresses, and `contracts/broadcast/` holds the receipts (git-ignored).

- [ ] **Step 5: Check the deployment from the chain**

```bash
export TREASURY_ADDRESS=<the TREASURY_ADDRESS value that Step 4 printed>
cast call "$TREASURY_ADDRESS" "monthlyBudget()(uint256)" --rpc-url hsk_testnet   # 20000000
cast call "$TREASURY_ADDRESS" "agent()(address)" --rpc-url hsk_testnet           # the AGENT value
cast call "$TREASURY_ADDRESS" "phase()(uint8)" --rpc-url hsk_testnet             # 0 (Funding)
```

Write both addresses into `docs/deployments.md` with the date and time in KST and the chain ID.

- [ ] **Step 6: Commit**

```bash
cd ~/dev/dol-treasury-agent
git add contracts/script/Deploy.s.sol contracts/.env.example docs/deployments.md
git commit -m "feat(contracts): deploy script and HSK testnet deployment"
```

---

## Spec coverage

| Requirement | Task |
| --- | --- |
| Phases, `deposit`, `start` (`SPEC.md:63`, `:82-83`) | 2 |
| `requestPayment`, budget, 30-day roll (`SPEC.md:70`, `:84`; gaps B3, B9) | 3 |
| Weighted vote, thresholds, `close` (`SPEC.md:85`, `:87`; gaps B4, B5) | 4 |
| `voteBySig` (`SPEC.md:86`; gap B1) | 5 |
| `release`, cap, one release, low balance, `recordSettlement`, `returnFunds` (`SPEC.md:88-90`, `:102-107`; gaps B2, B6) | 6 |
| Fuzz invariant (`SPEC.md:196`; gap B8) | 7 |
| `getPayment` view for the payer (gap B11) | 3 |
| Types (gap B10) | 2, 3 |
| `MockUSD` with set decimals, one-command deploy (gap B12) | 1, 8 |
| Every line of the Foundry test list (`SPEC.md:185-196`) | 2 to 7 |
| Events (`SPEC.md:95`) | 2 to 6 |

Not in this plan, by design: the payment-network and HSK mainnet deployments and verification (Plan 4).
