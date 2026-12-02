// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {BaseTest} from "./Base.t.sol";
import {DolTreasury} from "../src/DolTreasury.sol";

/// checkPayee on: recordSettlement needs the payee's balance to have risen by
/// the invoice amount since release. Review finding: a false hash freed the
/// single release slot for the next approved payment.
contract SettlementTest is BaseTest {
    bytes32 internal small; // 5 USD, approved by budget
    bytes32 internal big; // 50 USD, approved by vote

    function _checkPayee() internal pure override returns (bool) {
        return true;
    }

    function setUp() public override {
        super.setUp();
        _fund();
        small = _id("inv-5");
        big = _id("inv-50");
        vm.startPrank(agent);
        t.requestPayment(small, vendor, 5 * USD, bytes32(0));
        t.requestPayment(big, vendor, 50 * USD, bytes32(0));
        vm.stopPrank();
        vm.prank(b50);
        t.vote(big, true);
        vm.prank(b20);
        t.vote(big, true);
    }

    function _release(bytes32 id, uint256 amount) internal {
        vm.prank(agent);
        t.release(id, amount);
    }

    /// The HSP payment, modelled as a direct transfer from the agent wallet.
    function _pay(address to, uint256 amount) internal {
        vm.prank(agent);
        usd.transfer(to, amount);
    }

    function _record(bytes32 id) internal {
        vm.prank(agent);
        t.recordSettlement(id, keccak256(abi.encode(id)));
    }

    function test_releaseSnapshotsPayeeBalance() public {
        usd.mint(vendor, 7 * USD);
        _release(big, 50 * USD);
        assertEq(t.getPayment(big).payeeBalanceAtRelease, 7 * USD);
    }

    function test_recordSettlementRevertsWhenPayeeNotCredited() public {
        _release(big, 50 * USD);
        vm.prank(agent);
        vm.expectRevert(DolTreasury.PayeeNotCredited.selector);
        t.recordSettlement(big, keccak256("false"));
    }

    function test_falseSettlementCannotFreeNextRelease() public {
        _release(big, 50 * USD);
        vm.prank(agent);
        vm.expectRevert(DolTreasury.PayeeNotCredited.selector);
        t.recordSettlement(big, keccak256("false"));
        vm.prank(agent);
        vm.expectRevert(DolTreasury.ReleaseOpen.selector);
        t.release(small, 5 * USD);
    }

    function test_recordSettlementWorksAfterPayeeCredited() public {
        _release(big, 52 * USD); // amount plus fee
        _pay(vendor, 50 * USD);
        _record(big);
        assertEq(uint8(t.getPayment(big).state), uint8(DolTreasury.State.Paid));
        assertEq(t.openRelease(), bytes32(0));
    }

    function test_recordSettlementRevertsWhenCreditedLessThanAmount() public {
        _release(big, 50 * USD);
        _pay(vendor, 50 * USD - 1);
        vm.prank(agent);
        vm.expectRevert(DolTreasury.PayeeNotCredited.selector);
        t.recordSettlement(big, keccak256("short"));
    }

    function test_snapshotRetakenAfterReturnFunds() public {
        // Quote renewal (gap D3): return, then release again later.
        _release(big, 50 * USD);
        vm.prank(agent);
        t.returnFunds(big);
        assertEq(t.getPayment(big).payeeBalanceAtRelease, 0);
        usd.mint(vendor, 9 * USD); // unrelated income between the two releases
        _release(big, 50 * USD);
        assertEq(t.getPayment(big).payeeBalanceAtRelease, 9 * USD);
        _pay(vendor, 50 * USD);
        _record(big);
        assertEq(uint8(t.getPayment(big).state), uint8(DolTreasury.State.Paid));
    }

    /// Stated limit: a payee that moves the tokens out before recordSettlement
    /// blocks settlement. The agent can still return the funds, but only from
    /// its own wallet, because the vendor already has the payment.
    function test_payeeSweepBlocksSettlement() public {
        _release(big, 50 * USD);
        _pay(vendor, 50 * USD);
        vm.prank(vendor);
        usd.transfer(makeAddr("elsewhere"), 50 * USD);
        vm.prank(agent);
        vm.expectRevert(DolTreasury.PayeeNotCredited.selector);
        t.recordSettlement(big, keccak256("swept"));
    }

    /// Stated limit: inside the budget the agent chooses the payee. With the
    /// agent as payee, the release itself credits the payee, so the check passes.
    function test_selfPayeeInBudgetPasses() public {
        bytes32 self = _id("inv-self");
        vm.prank(agent);
        t.requestPayment(self, agent, 5 * USD, bytes32(0));
        _release(self, 5 * USD);
        _record(self);
        assertEq(uint8(t.getPayment(self).state), uint8(DolTreasury.State.Paid));
    }
}
