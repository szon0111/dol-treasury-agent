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
        assertEq(t.noticePeriod(), NOTICE);
        assertEq(uint8(t.phase()), uint8(DolTreasury.Phase.Funding));
    }

    function test_depositRecordsContribution() public {
        usd.mint(b50, 1 * USD); // setUp mints exactly 50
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
        _closeAndWait();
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
        _closeAndWait();
        // expectEmit checks the next call only, so it goes just before start.
        vm.expectEmit(false, false, false, true, address(t));
        emit DolTreasury.Started(100 * USD);
        vm.prank(founder);
        t.start();
        assertEq(uint8(t.phase()), uint8(DolTreasury.Phase.Operating));
        assertEq(t.periodStart(), 1_000_000 + NOTICE);
        assertEq(t.totalContributed(), 100 * USD);
    }

    function test_nonBackerHasNoWeight() public {
        _fund();
        assertEq(t.weightOf(vendor), 0);
    }

    // ------------------------------------------- closeFunding, notice, withdraw

    function test_closeFundingOnlyFounder() public {
        vm.prank(b50);
        vm.expectRevert(DolTreasury.NotFounder.selector);
        t.closeFunding();
    }

    function test_closeFundingSetsPhaseAndEmits() public {
        vm.warp(1_000_000);
        vm.expectEmit(false, false, false, true, address(t));
        emit DolTreasury.FundingClosed(1_000_000 + NOTICE);
        vm.prank(founder);
        t.closeFunding();
        assertEq(uint8(t.phase()), uint8(DolTreasury.Phase.Closing));
        assertEq(t.closedAt(), 1_000_000);
    }

    function test_closeFundingOnce() public {
        vm.prank(founder);
        t.closeFunding();
        vm.prank(founder);
        vm.expectRevert(DolTreasury.WrongPhase.selector);
        t.closeFunding();
    }

    function test_depositInClosingReverts() public {
        // No one can add a majority after the founder closes funding.
        _deposit3();
        vm.prank(founder);
        t.closeFunding();
        usd.mint(founder, 500 * USD);
        vm.startPrank(founder);
        usd.approve(address(t), type(uint256).max);
        vm.expectRevert(DolTreasury.WrongPhase.selector);
        t.deposit(500 * USD);
        vm.stopPrank();
    }

    function test_startFromFundingReverts() public {
        _deposit3();
        vm.prank(founder);
        vm.expectRevert(DolTreasury.WrongPhase.selector);
        t.start();
    }

    function test_startBeforeNoticeEndsReverts() public {
        _deposit3();
        vm.prank(founder);
        t.closeFunding();
        vm.warp(block.timestamp + NOTICE - 1);
        vm.prank(founder);
        vm.expectRevert(DolTreasury.NoticeNotOver.selector);
        t.start();
    }

    function test_startAtNoticeEndWorks() public {
        _deposit3();
        _closeAndWait();
        vm.prank(founder);
        t.start();
        assertEq(uint8(t.phase()), uint8(DolTreasury.Phase.Operating));
    }

    function test_withdrawInFundingReturnsDeposit() public {
        vm.prank(b30);
        t.deposit(30 * USD);
        vm.expectEmit(true, false, false, true, address(t));
        emit DolTreasury.Withdrawn(b30, 30 * USD);
        vm.prank(b30);
        t.withdraw();
        assertEq(t.contributions(b30), 0);
        assertEq(t.totalContributed(), 0);
        assertEq(usd.balanceOf(b30), 30 * USD);
        assertEq(usd.balanceOf(address(t)), 0);
    }

    function test_withdrawInClosingReturnsDeposit() public {
        _deposit3();
        vm.prank(founder);
        t.closeFunding();
        vm.prank(b20);
        t.withdraw();
        assertEq(t.totalContributed(), 80 * USD);
        assertEq(t.weightOf(b20), 0);
        assertEq(usd.balanceOf(b20), 20 * USD);
    }

    function test_withdrawAfterStartReverts() public {
        _fund();
        vm.prank(b50);
        vm.expectRevert(DolTreasury.WrongPhase.selector);
        t.withdraw();
    }

    function test_withdrawWithoutDepositReverts() public {
        vm.prank(vendor);
        vm.expectRevert(DolTreasury.NotBacker.selector);
        t.withdraw();
    }

    function test_startAfterEveryoneWithdrewReverts() public {
        _deposit3();
        vm.prank(founder);
        t.closeFunding();
        vm.prank(b50);
        t.withdraw();
        vm.prank(b30);
        t.withdraw();
        vm.prank(b20);
        t.withdraw();
        vm.warp(block.timestamp + NOTICE);
        vm.prank(founder);
        vm.expectRevert(DolTreasury.NothingDeposited.selector);
        t.start();
    }
}
