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
    uint256 internal constant NOTICE = 60;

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
        t = new DolTreasury(IERC20(address(usd)), founder, agent, BUDGET, WINDOW, FEE_BPS, NOTICE, _checkPayee());
        _mintAndApprove(b50, 50 * USD);
        _mintAndApprove(b30, 30 * USD);
        _mintAndApprove(b20, 20 * USD);
        // Standing allowance from the agent wallet (SPEC.md:100).
        vm.prank(agent);
        usd.approve(address(t), type(uint256).max);
    }

    /// Off by default: settlement is the agent's own report. SettlementTest turns it on.
    function _checkPayee() internal pure virtual returns (bool) {
        return false;
    }

    function _mintAndApprove(address who, uint256 amount) internal {
        usd.mint(who, amount);
        vm.prank(who);
        usd.approve(address(t), type(uint256).max);
    }

    /// Deposits 50 / 30 / 20, closes funding, waits out the notice and starts.
    function _fund() internal {
        _deposit3();
        _closeAndWait();
        vm.prank(founder);
        t.start();
    }

    function _deposit3() internal {
        vm.prank(b50);
        t.deposit(50 * USD);
        vm.prank(b30);
        t.deposit(30 * USD);
        vm.prank(b20);
        t.deposit(20 * USD);
    }

    function _closeAndWait() internal {
        vm.prank(founder);
        t.closeFunding();
        vm.warp(block.timestamp + NOTICE);
    }

    function _id(string memory s) internal pure returns (bytes32) {
        return keccak256(bytes(s));
    }
}
