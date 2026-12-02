// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {MockUSD} from "../src/MockUSD.sol";

contract MockUSDTest is Test {
    function test_decimalsComeFromConstructor() public {
        assertEq(new MockUSD(6).decimals(), 6);
        assertEq(new MockUSD(18).decimals(), 18);
    }

    function test_anyoneCanMint() public {
        MockUSD usd = new MockUSD(6);
        address alice = makeAddr("alice");
        vm.prank(alice);
        usd.mint(alice, 50e6);
        assertEq(usd.balanceOf(alice), 50e6);
    }
}
