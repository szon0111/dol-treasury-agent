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
        DolTreasury fresh = new DolTreasury(t.token(), founder, agent, BUDGET, WINDOW, FEE_BPS, NOTICE, false);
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
