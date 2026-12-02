// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {DolTreasuryFactory} from "../src/DolTreasuryFactory.sol";

/// Deploys only the factory. It takes no settings; each founder passes theirs
/// to `create`. The broadcaster key comes from the command line:
///   forge script script/DeployFactory.s.sol --rpc-url <rpc> --private-key <key> --broadcast
contract DeployFactory is Script {
    function run() external returns (DolTreasuryFactory factory) {
        vm.startBroadcast();
        factory = new DolTreasuryFactory();
        vm.stopBroadcast();

        console2.log("FACTORY_ADDRESS", address(factory));
    }
}
