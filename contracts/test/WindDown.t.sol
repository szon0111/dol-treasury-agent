// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {BaseTest} from "./Base.t.sol";
import {DolTreasury} from "../src/DolTreasury.sol";

/// v0.3 piece 2: backers vote to wind the treasury down, then each takes a
/// pro-rata share of what is spendable. The exit is cumulative, so money
/// returned later is shared by a second exit.
contract WindDownTest is BaseTest {
    address internal stranger = makeAddr("stranger");
    bytes32 internal small;

    function setUp() public override {
        super.setUp();
        _fund();
        small = _id("inv-5");
        vm.prank(agent);
        t.requestPayment(small, vendor, 5 * USD, bytes32(0));
    }

    function _propose(address who) internal returns (bytes32 id) {
        vm.prank(who);
        id = t.proposeWindDown();
    }

    function _pass(bytes32 id) internal {
        vm.prank(b50);
        t.vote(id, true);
        vm.prank(b20);
        t.vote(id, true);
    }

    function _windDown() internal returns (bytes32 id) {
        id = _propose(b30);
        _pass(id);
    }

    function _exit(address who) internal returns (uint256 got) {
        uint256 before = usd.balanceOf(who);
        vm.prank(who);
        t.exit();
        got = usd.balanceOf(who) - before;
    }

    function _release(uint256 amount) internal {
        vm.prank(agent);
        t.release(small, amount);
    }

    function test_propose_onlyBacker() public {
        vm.prank(stranger);
        vm.expectRevert(DolTreasury.NotBacker.selector);
        t.proposeWindDown();
    }

    function test_propose_createsGovernanceRecord() public {
        vm.expectEmit(false, true, false, false, address(t));
        emit DolTreasury.WindDownProposed(bytes32(0), b30);
        bytes32 id = _propose(b30);
        assertEq(t.windDownId(), id);
        assertEq(t.kindOf(id), 2);
        assertEq(t.governanceCount(), 1);
        assertEq(t.governanceIds(0), id);
        DolTreasury.Payment memory p = t.getPayment(id);
        assertEq(uint8(p.state), uint8(DolTreasury.State.Voting));
        assertEq(p.payee, address(0));
        assertEq(p.amount, 0);
        assertEq(p.purposeHash, keccak256("WIND_DOWN"));
        assertEq(p.deadline, block.timestamp + WINDOW);
    }

    function test_propose_beforeStart_reverts() public {
        super.setUp(); // fresh treasury in Funding
        _deposit3();
        vm.prank(b50);
        vm.expectRevert(DolTreasury.WrongPhase.selector);
        t.proposeWindDown();
    }

    function test_secondProposalWhileOpen_reverts() public {
        _propose(b30);
        vm.prank(b50);
        vm.expectRevert(DolTreasury.WindDownOpen.selector);
        t.proposeWindDown();
    }

    function test_expiredUnclosedProposal_doesNotBlockANewOne() public {
        bytes32 old = _propose(b30);
        vm.warp(block.timestamp + t.votingWindow() + 1); // deadline passed; nobody called close()
        vm.prank(b50);
        bytes32 id = t.proposeWindDown();
        assertTrue(id != old);
        assertEq(t.windDownId(), id);
        assertEq(uint8(t.getPayment(id).state), uint8(DolTreasury.State.Voting));
    }

    function test_50alone_doesNotPass() public {
        bytes32 id = _propose(b30);
        vm.prank(b50);
        t.vote(id, true);
        assertEq(uint8(t.getPayment(id).state), uint8(DolTreasury.State.Voting));
        assertEq(uint8(t.phase()), uint8(DolTreasury.Phase.Operating));
    }

    function test_50and20_pass() public {
        bytes32 id = _propose(b30);
        vm.prank(b50);
        t.vote(id, true);
        vm.expectEmit(false, false, false, false, address(t));
        emit DolTreasury.WoundDown();
        vm.prank(b20);
        t.vote(id, true);
        assertEq(uint8(t.getPayment(id).state), uint8(DolTreasury.State.Approved));
        assertEq(uint8(t.phase()), uint8(DolTreasury.Phase.WoundDown));
    }

    function test_delegateCanVoteOnWindDown() public {
        vm.prank(b50);
        t.setDelegate(stranger);
        bytes32 id = _propose(b30);
        vm.prank(stranger);
        t.voteFor(id, b50, true);
        vm.prank(b20);
        t.vote(id, true);
        assertEq(uint8(t.phase()), uint8(DolTreasury.Phase.WoundDown));
    }

    function test_paymentsContinueWhileVoting() public {
        _propose(b30);
        bytes32 other = _id("inv-3");
        vm.prank(agent);
        t.requestPayment(other, vendor, 3 * USD, bytes32(0));
        _release(5 * USD);
        vm.prank(agent);
        t.recordSettlement(small, keccak256("tx"));
        assertEq(uint8(t.getPayment(small).state), uint8(DolTreasury.State.Paid));
    }

    function test_afterPass_requestAndReleaseRevert() public {
        _windDown();
        vm.prank(agent);
        vm.expectRevert(DolTreasury.WrongPhase.selector);
        t.release(small, 5 * USD);
        vm.prank(agent);
        vm.expectRevert(DolTreasury.WrongPhase.selector);
        t.requestPayment(_id("inv-new"), vendor, 1 * USD, bytes32(0));
    }

    function test_windDownRecord_cannotBeReleased() public {
        bytes32 id = _propose(b30);
        _pass(id);
        // Phase is checked first after wind-down; NotPayment guards the record kind.
        vm.prank(agent);
        vm.expectRevert(DolTreasury.WrongPhase.selector);
        t.release(id, 1);
    }

    function test_withdrawAfterWindDown_reverts() public {
        _windDown();
        vm.prank(b50);
        vm.expectRevert(DolTreasury.WrongPhase.selector);
        t.withdraw();
    }

    function test_exit_beforeWindDown_reverts() public {
        vm.prank(b50);
        vm.expectRevert(DolTreasury.WrongPhase.selector);
        t.exit();
    }

    function test_exit_proRata_50_30_20() public {
        _windDown();
        assertEq(t.exitable(b50), 50 * USD);
        vm.expectEmit(true, false, false, true, address(t));
        emit DolTreasury.Exited(b50, 50 * USD);
        assertEq(_exit(b50), 50 * USD);
        assertEq(_exit(b30), 30 * USD);
        assertEq(_exit(b20), 20 * USD);
        assertEq(usd.balanceOf(address(t)), 0);
        assertEq(t.totalExited(), 100 * USD);
        assertEq(t.exited(b30), 30 * USD);
    }

    function test_exit_stranger_reverts() public {
        _windDown();
        vm.prank(stranger);
        vm.expectRevert(DolTreasury.NothingToClaim.selector);
        t.exit();
    }

    function test_exit_twice_paysNothingMore() public {
        _windDown();
        _exit(b30);
        assertEq(t.exitable(b30), 0);
        vm.prank(b30);
        vm.expectRevert(DolTreasury.NothingToClaim.selector);
        t.exit();
    }

    function test_exit_afterLateReturn_paysTopUp() public {
        _release(5 * USD); // open release at wind-down
        _windDown();
        assertEq(_exit(b50), 47_500_000); // 95 * 50%
        vm.prank(stranger);
        t.returnFunds(small);
        assertEq(t.exitable(b50), 2_500_000);
        assertEq(_exit(b50), 2_500_000);
        assertEq(_exit(b30), 30 * USD);
        assertEq(_exit(b20), 20 * USD);
        assertEq(usd.balanceOf(address(t)), 0);
    }

    function test_anyoneReturnsFundsAfterWindDown() public {
        _release(5 * USD);
        vm.prank(stranger);
        vm.expectRevert(DolTreasury.NotAgent.selector);
        t.returnFunds(small);
        _windDown();
        vm.prank(stranger);
        t.returnFunds(small);
        assertEq(usd.balanceOf(address(t)), 100 * USD);
        assertEq(t.openRelease(), bytes32(0));
        assertEq(uint8(t.getPayment(small).state), uint8(DolTreasury.State.Approved));
    }

    function test_settleStillWorksAfterWindDown() public {
        _release(5 * USD);
        _windDown();
        vm.prank(agent);
        t.recordSettlement(small, keccak256("tx"));
        assertEq(uint8(t.getPayment(small).state), uint8(DolTreasury.State.Paid));
        assertEq(t.openRelease(), bytes32(0));
        assertEq(_exit(b50), 47_500_000);
    }

    function test_rejected_canProposeAgain() public {
        bytes32 first = _propose(b30);
        vm.prank(b50);
        t.vote(first, false); // 50 of 100 rejects
        assertEq(uint8(t.getPayment(first).state), uint8(DolTreasury.State.Rejected));
        bytes32 second = _propose(b20);
        assertTrue(second != first);
        assertEq(t.windDownId(), second);
        assertEq(t.governanceCount(), 2);
    }

    function test_expired_closeThenProposeAgain() public {
        // Closing an expired vote first still works (an expired, unclosed vote no longer blocks: see
        // test_expiredUnclosedProposal_doesNotBlockANewOne).
        bytes32 first = _propose(b30);
        vm.warp(block.timestamp + WINDOW + 1);
        t.close(first);
        _propose(b50);
    }

    function test_squattedId_skipped() public {
        // The agent cannot block a proposal by requesting the next ID first.
        bytes32 next = keccak256(abi.encode(address(t), "WIND_DOWN", uint256(1)));
        vm.prank(agent);
        t.requestPayment(next, vendor, 1 * USD, bytes32(0));
        bytes32 id = _propose(b30);
        assertTrue(id != next);
        assertEq(t.kindOf(next), 0);
        assertEq(t.getPayment(next).payee, vendor);
    }

    function testFuzz_exit_sumNeverExceedsSpendable(uint256 spent) public {
        spent = bound(spent, 0, 5 * USD + 250_000);
        if (spent > 0) {
            _release(spent);
            vm.prank(agent);
            usd.transfer(vendor, spent);
            vm.prank(agent);
            t.recordSettlement(small, keccak256("tx"));
        }
        _windDown();
        uint256 pool = t.spendable();
        uint256 sum = _exit(b50) + _exit(b30) + _exit(b20);
        assertLe(sum, pool);
        assertLe(pool - sum, 2); // rounding dust only
        assertEq(usd.balanceOf(address(t)), pool - sum);
    }
}
