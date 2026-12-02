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
    address internal anyone = address(0xA11);
    address[] internal backers;
    bytes32[] public ids;

    /// Sum of released amounts (Released or Paid) when the wind-down passed.
    uint256 public outAtWindDown;
    bool public windDownSeen;
    /// Releases that succeeded after wind-down. Must stay zero.
    uint256 public releasesAfterWindDown;

    constructor(DolTreasury t_, MockUSD usd_, address agent_, address[] memory backers_) {
        t = t_;
        usd = usd_;
        agent = agent_;
        backers = backers_;
    }

    function idCount() external view returns (uint256) {
        return ids.length;
    }

    function out() public view returns (uint256 sum) {
        for (uint256 i; i < ids.length; i++) {
            DolTreasury.Payment memory p = t.getPayment(ids[i]);
            if (p.state == DolTreasury.State.Released || p.state == DolTreasury.State.Paid) sum += p.releasedAmount;
        }
    }

    function _woundDown() internal view returns (bool) {
        return t.phase() == DolTreasury.Phase.WoundDown;
    }

    /// Takes the snapshot the first time a vote moves the phase to WoundDown.
    function _afterVote() internal {
        if (!windDownSeen && _woundDown()) {
            windDownSeen = true;
            outAtWindDown = out();
        }
    }

    function _pick(uint256 seed) internal view returns (bytes32 id, DolTreasury.Payment memory p, bool ok) {
        if (ids.length == 0) return (id, p, false);
        id = ids[seed % ids.length];
        p = t.getPayment(id);
        ok = true;
    }

    function request(uint256 amount, uint256 seed) external {
        if (t.phase() != DolTreasury.Phase.Operating) return;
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
        _afterVote();
    }

    /// Votes through the backer's delegate (each backer names one in setUp).
    function delegateVote(uint256 seed, uint256 who, bool support) external {
        (bytes32 id, DolTreasury.Payment memory p, bool ok) = _pick(seed);
        if (!ok || p.state != DolTreasury.State.Voting || block.timestamp > p.deadline) return;
        address b = backers[who % backers.length];
        if (t.hasVoted(id, b)) return;
        vm.prank(t.delegateOf(b));
        t.voteFor(id, b, support);
        _afterVote();
    }

    function close(uint256 seed) external {
        (bytes32 id, DolTreasury.Payment memory p, bool ok) = _pick(seed);
        if (!ok || p.state != DolTreasury.State.Voting || block.timestamp <= p.deadline) return;
        t.close(id);
    }

    /// After wind-down it still tries, and counts any release that succeeds.
    function release(uint256 seed, uint256 amount) external {
        (bytes32 id, DolTreasury.Payment memory p, bool ok) = _pick(seed);
        if (!ok || p.state != DolTreasury.State.Approved || t.openRelease() != bytes32(0)) return;
        if (p.payee == address(0)) return; // governance record
        amount = bound(amount, 1, t.releaseCap(id));
        if (t.spendable() < amount) return;
        if (_woundDown()) {
            vm.prank(agent);
            try t.release(id, amount) {
                releasesAfterWindDown++;
            } catch {}
            return;
        }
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

    /// The agent returns funds; after wind-down anyone does.
    function giveBack() external {
        bytes32 id = t.openRelease();
        if (id == bytes32(0)) return;
        vm.prank(_woundDown() ? anyone : agent);
        t.returnFunds(id);
    }

    function proposeWindDown(uint256 who, uint256 seed) external {
        if (seed % 4 != 0) return; // keep most runs operating for longer
        if (t.phase() != DolTreasury.Phase.Operating) return;
        if (t.getPayment(t.windDownId()).state == DolTreasury.State.Voting) return;
        vm.prank(backers[who % backers.length]);
        ids.push(t.proposeWindDown());
    }

    function exit(uint256 who) external {
        address b = backers[who % backers.length];
        if (t.exitable(b) == 0) return;
        vm.prank(b);
        t.exit();
    }

    function proposeMilestone(uint256 amount, uint256 seed) external {
        if (t.phase() != DolTreasury.Phase.Operating) return;
        amount = bound(amount, 1, 80e6);
        bytes32 id = keccak256(abi.encode("ms", ids.length, seed));
        vm.prank(t.founder());
        t.proposeMilestone(id, amount, "milestone");
        ids.push(id);
    }

    /// Sum of the amounts of approved milestones.
    function unlocked() external view returns (uint256 sum) {
        for (uint256 i; i < ids.length; i++) {
            if (t.kindOf(ids[i]) != 1) continue;
            DolTreasury.Payment memory p = t.getPayment(ids[i]);
            if (p.state == DolTreasury.State.Approved) sum += p.amount;
        }
    }

    /// A customer pays returns; minted on demand.
    function payReturns(uint256 amount) external {
        DolTreasury.Phase ph = t.phase();
        if (ph != DolTreasury.Phase.Operating && ph != DolTreasury.Phase.WoundDown) return;
        amount = bound(amount, 1, 50e6);
        usd.mint(anyone, amount);
        vm.startPrank(anyone);
        usd.approve(address(t), amount);
        t.payReturns(amount);
        vm.stopPrank();
    }

    function claimReturns(uint256 who) external {
        address b = backers[who % backers.length];
        if (t.claimableReturns(b) == 0) return;
        vm.prank(b);
        t.claimReturns();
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
        t = new DolTreasury(IERC20(address(usd)), founder, agent, 20e6, 180, 500, 60, false);

        address[] memory backers = new address[](3);
        uint256[3] memory amounts = [uint256(50e6), 30e6, 20e6];
        for (uint256 i; i < 3; i++) {
            backers[i] = makeAddr(string(abi.encode("backer", i)));
            usd.mint(backers[i], amounts[i]);
            vm.startPrank(backers[i]);
            usd.approve(address(t), amounts[i]);
            t.deposit(amounts[i]);
            t.setDelegate(makeAddr(string(abi.encode("delegate", i))));
            vm.stopPrank();
        }
        vm.prank(founder);
        t.closeFunding();
        vm.warp(block.timestamp + 60);
        vm.prank(founder);
        t.start();
        vm.prank(agent);
        usd.approve(address(t), type(uint256).max);

        handler = new Handler(t, usd, agent, backers);
        targetContract(address(handler));
    }

    /// Every token deposited is in the contract, released to the agent, or
    /// taken by a backer's exit. Returns are held on top and never mix in.
    function invariant_balancePlusReleasedEqualsContributed() public view {
        assertEq(usd.balanceOf(address(t)) - t.returnsHeld() + handler.out() + t.totalExited(), t.totalContributed());
    }

    function invariant_returnsHeldCovered() public view {
        assertGe(usd.balanceOf(address(t)), t.returnsHeld());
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

    /// Milestone spending never exceeds what backers approved.
    function invariant_milestoneBudgetBacked() public view {
        assertLe(t.milestoneBudget(), handler.unlocked());
    }

    function invariant_noReleaseAfterWindDown() public view {
        assertEq(handler.releasesAfterWindDown(), 0);
        if (handler.windDownSeen()) assertLe(handler.out(), handler.outAtWindDown());
    }
}
