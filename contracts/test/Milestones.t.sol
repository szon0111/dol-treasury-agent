// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {BaseTest} from "./Base.t.sol";
import {DolTreasury} from "../src/DolTreasury.sol";

/// v0.3 piece 4: the founder proposes a milestone; if backers approve it, its
/// amount becomes extra spending used once, after the monthly budget.
contract MilestonesTest is BaseTest {
    bytes32 internal ms;

    function setUp() public override {
        super.setUp();
        _fund();
        ms = _id("ms-launch");
    }

    function _propose(bytes32 id, uint256 amount) internal {
        vm.prank(founder);
        t.proposeMilestone(id, amount, "Ship the beta to 100 users");
    }

    function _pass(bytes32 id) internal {
        vm.prank(b50);
        t.vote(id, true);
        vm.prank(b20);
        t.vote(id, true);
    }

    function _request(string memory name, uint256 amount) internal returns (bytes32 id) {
        id = _id(name);
        vm.prank(agent);
        t.requestPayment(id, vendor, amount, bytes32(0));
    }

    function _state(bytes32 id) internal view returns (DolTreasury.State) {
        return t.getPayment(id).state;
    }

    function test_propose_onlyFounder() public {
        vm.prank(agent);
        vm.expectRevert(DolTreasury.NotFounder.selector);
        t.proposeMilestone(ms, 30 * USD, "x");
        vm.prank(b50);
        vm.expectRevert(DolTreasury.NotFounder.selector);
        t.proposeMilestone(ms, 30 * USD, "x");
    }

    function test_propose_createsRecord() public {
        string memory text = "Ship the beta to 100 users";
        vm.expectEmit(true, false, false, true, address(t));
        emit DolTreasury.MilestoneProposed(ms, 30 * USD, text);
        _propose(ms, 30 * USD);
        DolTreasury.Payment memory p = t.getPayment(ms);
        assertEq(uint8(p.state), uint8(DolTreasury.State.Voting));
        assertEq(p.payee, address(0));
        assertEq(p.amount, 30 * USD);
        assertEq(p.purposeHash, keccak256(bytes(text)));
        assertEq(t.kindOf(ms), 1);
        assertEq(t.milestoneText(ms), text);
        assertEq(t.governanceCount(), 1);
        assertEq(t.governanceIds(0), ms);
    }

    function test_propose_validation() public {
        vm.startPrank(founder);
        vm.expectRevert(DolTreasury.BadInvoiceId.selector);
        t.proposeMilestone(bytes32(0), 1, "x");
        vm.expectRevert(DolTreasury.ZeroAmount.selector);
        t.proposeMilestone(ms, 0, "x");
        vm.expectRevert(DolTreasury.TextTooLong.selector);
        t.proposeMilestone(ms, 1, string(new bytes(501)));
        t.proposeMilestone(ms, 1, string(new bytes(500)));
        vm.expectRevert(DolTreasury.AlreadyRequested.selector);
        t.proposeMilestone(ms, 1, "again");
        vm.stopPrank();
        // An invoice ID is used too.
        bytes32 inv = _request("inv-5", 5 * USD);
        vm.prank(founder);
        vm.expectRevert(DolTreasury.AlreadyRequested.selector);
        t.proposeMilestone(inv, 1, "x");
    }

    function test_propose_beforeStart_reverts() public {
        super.setUp(); // fresh treasury in Funding
        vm.prank(founder);
        vm.expectRevert(DolTreasury.WrongPhase.selector);
        t.proposeMilestone(ms, 1, "x");
    }

    function test_passed_unlocksAmount() public {
        _propose(ms, 30 * USD);
        vm.prank(b50);
        t.vote(ms, true);
        vm.expectEmit(true, false, false, true, address(t));
        emit DolTreasury.MilestoneUnlocked(ms, 30 * USD);
        vm.prank(b20);
        t.vote(ms, true);
        assertEq(uint8(_state(ms)), uint8(DolTreasury.State.Approved));
        assertEq(t.milestoneBudget(), 30 * USD);
    }

    function test_rejected_unlocksNothing() public {
        _propose(ms, 30 * USD);
        vm.prank(b50);
        t.vote(ms, false);
        assertEq(uint8(_state(ms)), uint8(DolTreasury.State.Rejected));
        assertEq(t.milestoneBudget(), 0);
        // Expiry unlocks nothing either.
        bytes32 ms2 = _id("ms-2");
        _propose(ms2, 30 * USD);
        vm.warp(block.timestamp + WINDOW + 1);
        t.close(ms2);
        assertEq(t.milestoneBudget(), 0);
    }

    function test_requestUsesMonthlyFirst() public {
        _propose(ms, 30 * USD);
        _pass(ms);
        bytes32 a = _request("inv-15", 15 * USD);
        assertEq(uint8(_state(a)), uint8(DolTreasury.State.Approved));
        assertEq(t.budgetLeft(), 5 * USD);
        assertEq(t.milestoneBudget(), 30 * USD);
    }

    function test_requestUsesMilestoneWhenMonthlyShort() public {
        _propose(ms, 30 * USD);
        _pass(ms);
        _request("inv-15", 15 * USD);
        vm.expectEmit(true, true, false, true, address(t));
        emit DolTreasury.Requested(_id("inv-25"), vendor, 25 * USD, false);
        bytes32 b = _request("inv-25", 25 * USD);
        assertEq(uint8(_state(b)), uint8(DolTreasury.State.Approved));
        assertEq(t.milestoneBudget(), 5 * USD);
        assertEq(t.budgetLeft(), 5 * USD); // monthly untouched by the milestone path
        vm.prank(agent);
        t.release(b, 25 * USD);
    }

    function test_requestAboveBoth_goesToVote() public {
        _propose(ms, 30 * USD);
        _pass(ms);
        bytes32 c = _request("inv-31", 31 * USD);
        assertEq(uint8(_state(c)), uint8(DolTreasury.State.Voting));
        assertEq(t.milestoneBudget(), 30 * USD);
        assertEq(t.budgetLeft(), 20 * USD);
    }

    function test_milestoneRecord_cannotBeReleased() public {
        _propose(ms, 30 * USD);
        _pass(ms);
        vm.prank(agent);
        vm.expectRevert(DolTreasury.NotPayment.selector);
        t.release(ms, 1 * USD);
    }

    function test_milestoneBudget_doesNotReset() public {
        _propose(ms, 30 * USD);
        _pass(ms);
        _request("inv-20", 20 * USD); // monthly used up
        _request("inv-10", 10 * USD); // from the milestone
        assertEq(t.milestoneBudget(), 20 * USD);
        vm.warp(block.timestamp + 31 days);
        _request("inv-next-20", 20 * USD); // new month: monthly again
        assertEq(t.milestoneBudget(), 20 * USD);
        _request("inv-next-20b", 20 * USD); // milestone, not reset
        assertEq(t.milestoneBudget(), 0);
        bytes32 d = _request("inv-1", 1 * USD);
        assertEq(uint8(_state(d)), uint8(DolTreasury.State.Voting));
    }

    function test_delegateCanVoteOnMilestone() public {
        address del = makeAddr("delegate");
        vm.prank(b50);
        t.setDelegate(del);
        _propose(ms, 30 * USD);
        vm.prank(del);
        t.voteFor(ms, b50, true);
        vm.prank(b20);
        t.vote(ms, true);
        assertEq(t.milestoneBudget(), 30 * USD);
    }
}
