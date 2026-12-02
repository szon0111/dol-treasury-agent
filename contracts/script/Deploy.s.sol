// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {DolTreasury} from "../src/DolTreasury.sol";
import {MockUSD} from "../src/MockUSD.sol";

/// One command per deployment (gap B12). Each full rehearsal needs a new one,
/// because the budget and the weights cannot be reset.
///
/// TOKEN unset: deploys MockUSD with MOCK_DECIMALS (default 6). Test only.
contract Deploy is Script {
    struct Config {
        address token; // zero: deploy MockUSD (test chains only)
        address founder;
        address agent;
        uint256 budget;
        uint256 window;
        uint256 feeBps;
        uint256 notice;
        bool checkPayee; // gap B13: on only after the smoke payment
        uint8 mockDecimals;
    }

    function run() external returns (DolTreasury, address) {
        return deploy(
            Config({
                token: vm.envOr("TOKEN", address(0)),
                founder: vm.envAddress("FOUNDER"),
                agent: vm.envAddress("AGENT"),
                budget: vm.envUint("MONTHLY_BUDGET"),
                window: vm.envUint("VOTING_WINDOW"),
                feeBps: vm.envOr("FEE_BPS", uint256(500)),
                notice: vm.envOr("NOTICE_PERIOD", uint256(60)),
                checkPayee: vm.envOr("CHECK_PAYEE", false),
                mockDecimals: uint8(vm.envOr("MOCK_DECIMALS", uint256(6)))
            })
        );
    }

    /// Env-free entry, so parallel tests do not share process environment.
    function deploy(Config memory c) public returns (DolTreasury treasury, address token) {
        token = c.token;
        // MockUSD only on HSK testnet (133) or a local chain (31337). Gap B12.
        require(token != address(0) || block.chainid == 133 || block.chainid == 31337, "TOKEN required on this chain");
        require(token == address(0) || token.code.length > 0, "TOKEN has no code");

        vm.startBroadcast();
        if (token == address(0)) token = address(new MockUSD(c.mockDecimals));
        treasury =
            new DolTreasury(IERC20(token), c.founder, c.agent, c.budget, c.window, c.feeBps, c.notice, c.checkPayee);
        vm.stopBroadcast();

        console2.log("TOKEN_ADDRESS", token);
        console2.log("TREASURY_ADDRESS", address(treasury));
    }
}
