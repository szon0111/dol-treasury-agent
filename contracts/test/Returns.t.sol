// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {BaseTest} from "./Base.t.sol";
import {DolTreasury} from "../src/DolTreasury.sol";

/// v0.3 piece 3: anyone pays returns in the treasury's token; each backer
/// claims a share by fixed weight. Returns are held apart from `spendable()`.
contract ReturnsTest is BaseTest {
    address internal payer = makeAddr("customer");

    function setUp() public override {
        super.setUp();
        usd.mint(payer, 1_000_000 * USD);
        vm.prank(payer);
        usd.approve(address(t), type(uint256).max);
    }

    function _pay(uint256 amount) internal {
        vm.prank(payer);
        t.payReturns(amount);
    }

    function _claim(address who) internal returns (uint256 got) {
        uint256 before = usd.balanceOf(who);
        vm.prank(who);
        t.claimReturns();
        got = usd.balanceOf(who) - before;
    }

    function _windDown() internal {
        vm.prank(b30);
        bytes32 id = t.proposeWindDown();
        vm.prank(b50);
        t.vote(id, true);
        vm.prank(b20);
        t.vote(id, true);
    }

    function test_payReturns_beforeStart_reverts() public {
        _deposit3();
        vm.prank(payer);
        vm.expectRevert(DolTreasury.WrongPhase.selector);
        t.payReturns(10 * USD);
        _closeAndWait();
        vm.prank(payer);
        vm.expectRevert(DolTreasury.WrongPhase.selector);
        t.payReturns(10 * USD);
    }

    function test_payReturns_zero_reverts() public {
        _fund();
        vm.prank(payer);
        vm.expectRevert(DolTreasury.ZeroAmount.selector);
        t.payReturns(0);
    }

    function test_payReturns_recordsAndEmits() public {
        _fund();
        vm.expectEmit(true, false, false, true, address(t));
        emit DolTreasury.ReturnsPaid(payer, 10 * USD);
        _pay(10 * USD);
        assertEq(t.returnsHeld(), 10 * USD);
        assertEq(t.accReturnsPerWeight(), 10 * USD * 1e18 / (100 * USD));
        assertEq(t.spendable(), 100 * USD);
        assertEq(usd.balanceOf(address(t)), 110 * USD);
    }

    function test_claim_proRata() public {
        _fund();
        _pay(10 * USD);
        assertEq(t.claimableReturns(b50), 5 * USD);
        vm.expectEmit(true, false, false, true, address(t));
        emit DolTreasury.ReturnsClaimed(b50, 5 * USD);
        assertEq(_claim(b50), 5 * USD);
        assertEq(_claim(b30), 3 * USD);
        assertEq(_claim(b20), 2 * USD);
        assertEq(t.returnsHeld(), 0);
        assertEq(t.returnsClaimed(b30), 3 * USD);
        assertEq(usd.balanceOf(address(t)), 100 * USD);
    }

    function test_claimTwice_secondIsZeroRevert() public {
        _fund();
        _pay(10 * USD);
        _claim(b30);
        assertEq(t.claimableReturns(b30), 0);
        vm.prank(b30);
        vm.expectRevert(DolTreasury.NothingToClaim.selector);
        t.claimReturns();
        // A later payment is claimable again.
        _pay(20 * USD);
        assertEq(_claim(b30), 6 * USD);
    }

    function test_claim_stranger_reverts() public {
        _fund();
        _pay(10 * USD);
        vm.prank(payer);
        vm.expectRevert(DolTreasury.NothingToClaim.selector);
        t.claimReturns();
    }

    function test_returnsNotSpendable() public {
        _fund();
        // Spend all 100 USD by vote, then only returns remain.
        bytes32 all = _id("inv-100");
        bytes32 small = _id("inv-5");
        vm.startPrank(agent);
        t.requestPayment(all, vendor, 100 * USD, bytes32(0));
        t.requestPayment(small, vendor, 5 * USD, bytes32(0));
        vm.stopPrank();
        vm.prank(b50);
        t.vote(all, true);
        vm.prank(b20);
        t.vote(all, true);
        vm.prank(agent);
        t.release(all, 100 * USD);
        vm.prank(agent);
        t.recordSettlement(all, keccak256("tx"));
        _pay(10 * USD);
        assertEq(t.spendable(), 0);
        vm.prank(agent);
        vm.expectRevert(DolTreasury.LowBalance.selector);
        t.release(small, 5 * USD);
    }

    function test_returnsSurviveWindDown() public {
        _fund();
        _pay(10 * USD);
        _windDown();
        _pay(10 * USD); // returns still accepted after wind-down
        assertEq(_claim(b50), 10 * USD);
        assertEq(_claim(b20), 4 * USD);
        assertEq(t.returnsHeld(), 6 * USD);
    }

    function test_exitDoesNotTouchReturns() public {
        _fund();
        _pay(10 * USD);
        _windDown();
        assertEq(t.exitable(b50), 50 * USD);
        vm.prank(b50);
        t.exit();
        vm.prank(b30);
        t.exit();
        vm.prank(b20);
        t.exit();
        assertEq(t.spendable(), 0);
        assertEq(usd.balanceOf(address(t)), 10 * USD);
        assertEq(_claim(b50), 5 * USD);
        assertEq(_claim(b30), 3 * USD);
        assertEq(_claim(b20), 2 * USD);
        assertEq(usd.balanceOf(address(t)), 0);
    }

    function testFuzz_claims_neverExceedPaid(uint96[] memory amounts) public {
        _fund();
        uint256 paid;
        uint256 claimed;
        uint256 n = amounts.length > 8 ? 8 : amounts.length;
        for (uint256 i; i < n; i++) {
            uint256 a = bound(uint256(amounts[i]), 1, 100_000 * USD);
            _pay(a);
            paid += a;
            // b30 claims as it goes; the others claim at the end.
            if (t.claimableReturns(b30) > 0) claimed += _claim(b30);
        }
        if (t.claimableReturns(b50) > 0) claimed += _claim(b50);
        if (t.claimableReturns(b20) > 0) claimed += _claim(b20);
        if (t.claimableReturns(b30) > 0) claimed += _claim(b30);
        assertLe(claimed, paid);
        assertEq(t.returnsHeld(), paid - claimed);
        assertEq(usd.balanceOf(address(t)), 100 * USD + paid - claimed);
        assertEq(t.spendable(), 100 * USD);
        assertLe(paid - claimed, 3 * n + 3); // rounding dust only
    }
}
