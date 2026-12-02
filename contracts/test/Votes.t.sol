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
