// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Deploy} from "../script/Deploy.s.sol";
import {DolTreasury} from "../src/DolTreasury.sol";
import {MockUSD} from "../src/MockUSD.sol";

/// Review finding: the script must never deploy MockUSD on mainnet, and must
/// refuse a TOKEN address with no code. Uses the env-free `deploy` entry,
/// because forge runs tests in parallel in one process environment.
contract DeployTest is Test {
    Deploy internal script;

    function setUp() public {
        script = new Deploy();
    }

    function _cfg(address token) internal pure returns (Deploy.Config memory) {
        return Deploy.Config({
            token: token,
            founder: address(0xF0),
            agent: address(0xA6),
            budget: 20_000_000,
            window: 180,
            feeBps: 500,
            notice: 60,
            checkPayee: false,
            mockDecimals: 6
        });
    }

    function test_mockTokenOnHskTestnetWorks() public {
        vm.chainId(133);
        (DolTreasury treasury, address token) = script.deploy(_cfg(address(0)));
        assertEq(address(treasury.token()), token);
        assertEq(MockUSD(token).decimals(), 6);
        assertEq(treasury.noticePeriod(), 60);
        assertFalse(treasury.checkPayee());
    }

    function test_mockTokenOnMainnetReverts() public {
        vm.chainId(177);
        vm.expectRevert(bytes("TOKEN required on this chain"));
        script.deploy(_cfg(address(0)));
    }

    function test_tokenWithoutCodeReverts() public {
        vm.chainId(177);
        vm.expectRevert(bytes("TOKEN has no code"));
        script.deploy(_cfg(address(0xdead)));
    }
}
