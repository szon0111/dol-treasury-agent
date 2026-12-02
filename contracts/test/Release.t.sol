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
        assertFalse(t.checkPayee()); // flag off: any non-zero hash is accepted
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
