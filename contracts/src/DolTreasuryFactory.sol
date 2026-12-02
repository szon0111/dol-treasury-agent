// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {DolTreasury} from "./DolTreasury.sol";

/// @title DolTreasuryFactory
/// @notice Starts a DolTreasury with one call. The caller becomes the founder,
/// so nobody can start a treasury in someone else's name. The factory keeps
/// only a list of what it created: no owner, no admin, no fees, no upgrades,
/// and no power over any treasury after `create`. Every rule, including any
/// check on the settings, stays in DolTreasury.
contract DolTreasuryFactory {
    address[] public treasuries;
    mapping(address => address[]) internal _byFounder;

    event TreasuryCreated(
        address indexed treasury,
        address indexed founder,
        address indexed token,
        address agent,
        uint256 monthlyBudget,
        uint256 votingWindow,
        uint256 noticePeriod,
        bool checkPayee
    );

    /// @param feeBps The release fee allowance in basis points (DolTreasury's `feeAllowance`).
    function create(
        IERC20 token,
        address agent,
        uint256 monthlyBudget,
        uint256 votingWindow,
        uint256 feeBps,
        uint256 noticePeriod,
        bool checkPayee
    ) external returns (DolTreasury treasury) {
        treasury = new DolTreasury(
            token, msg.sender, agent, monthlyBudget, votingWindow, feeBps, noticePeriod, checkPayee
        );
        treasuries.push(address(treasury));
        _byFounder[msg.sender].push(address(treasury));
        emit TreasuryCreated(
            address(treasury), msg.sender, address(token), agent, monthlyBudget, votingWindow, noticePeriod, checkPayee
        );
    }

    function treasuriesCount() external view returns (uint256) {
        return treasuries.length;
    }

    function treasuriesOf(address founder) external view returns (address[] memory) {
        return _byFounder[founder];
    }
}
