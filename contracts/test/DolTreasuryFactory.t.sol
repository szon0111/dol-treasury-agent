// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {BaseTest} from "./Base.t.sol";
import {MockUSD} from "../src/MockUSD.sol";
import {DolTreasury} from "../src/DolTreasury.sol";
import {DolTreasuryFactory} from "../src/DolTreasuryFactory.sol";

/// The factory starts a treasury in the caller's name and changes no rule of
/// DolTreasury. `t` from BaseTest is replaced by a factory-made treasury, so
/// the shared helpers (`_fund`, `_deposit3`, ...) run against it.
contract DolTreasuryFactoryTest is BaseTest {
    DolTreasuryFactory internal factory;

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

    function setUp() public override {
        (b50, k50) = makeAddrAndKey("backer50");
        (b30, k30) = makeAddrAndKey("backer30");
        (b20, k20) = makeAddrAndKey("backer20");
        usd = new MockUSD(6);
        factory = new DolTreasuryFactory();
        vm.prank(founder);
        t = factory.create(IERC20(address(usd)), agent, BUDGET, WINDOW, FEE_BPS, NOTICE, false);
        _mintAndApprove(b50, 50 * USD);
        _mintAndApprove(b30, 30 * USD);
        _mintAndApprove(b20, 20 * USD);
        vm.prank(agent);
        usd.approve(address(t), type(uint256).max);
    }

    function test_createSetsFounderToCallerAndPassesSettings() public {
        address other = makeAddr("other");
        vm.prank(other);
        DolTreasury x = factory.create(IERC20(address(usd)), agent, 7 * USD, 300, 250, 90, true);
        assertEq(x.founder(), other);
        assertEq(address(x.token()), address(usd));
        assertEq(x.agent(), agent);
        assertEq(x.monthlyBudget(), 7 * USD);
        assertEq(x.votingWindow(), 300);
        assertEq(x.feeAllowance(), 250);
        assertEq(x.noticePeriod(), 90);
        assertTrue(x.checkPayee());
        assertEq(uint256(x.phase()), uint256(DolTreasury.Phase.Funding));
        assertEq(x.totalContributed(), 0);
    }

    function test_createEmitsTreasuryCreated() public {
        address other = makeAddr("other");
        // The new treasury's address is the factory's next CREATE address.
        address expected = vm.computeCreateAddress(address(factory), vm.getNonce(address(factory)));
        vm.expectEmit(true, true, true, true, address(factory));
        emit TreasuryCreated(expected, other, address(usd), agent, BUDGET, WINDOW, NOTICE, true);
        vm.prank(other);
        DolTreasury x = factory.create(IERC20(address(usd)), agent, BUDGET, WINDOW, FEE_BPS, NOTICE, true);
        assertEq(address(x), expected);
    }

    function test_listsByCreationAndByFounder() public {
        // setUp already made one treasury for `founder`.
        address alice = makeAddr("alice");
        address bob = makeAddr("bob");
        vm.prank(alice);
        DolTreasury a1 = factory.create(IERC20(address(usd)), agent, BUDGET, WINDOW, FEE_BPS, NOTICE, false);
        vm.prank(bob);
        DolTreasury b1 = factory.create(IERC20(address(usd)), agent, BUDGET, WINDOW, FEE_BPS, NOTICE, false);
        vm.prank(alice);
        DolTreasury a2 = factory.create(IERC20(address(usd)), agent, BUDGET, WINDOW, FEE_BPS, NOTICE, false);

        assertEq(factory.treasuriesCount(), 4);
        assertEq(factory.treasuries(0), address(t));
        assertEq(factory.treasuries(1), address(a1));
        assertEq(factory.treasuries(2), address(b1));
        assertEq(factory.treasuries(3), address(a2));

        address[] memory ofAlice = factory.treasuriesOf(alice);
        assertEq(ofAlice.length, 2);
        assertEq(ofAlice[0], address(a1));
        assertEq(ofAlice[1], address(a2));
        address[] memory ofBob = factory.treasuriesOf(bob);
        assertEq(ofBob.length, 1);
        assertEq(ofBob[0], address(b1));
        assertEq(factory.treasuriesOf(makeAddr("nobody")).length, 0);
    }

    /// DolTreasury's constructor has no checks, so it has no revert to mirror.
    /// Parity: whatever a direct deployment accepts, the factory accepts and
    /// stores the same way. The factory adds no rule and removes none.
    function test_acceptsExactlyWhatTheConstructorAccepts() public {
        DolTreasury direct = new DolTreasury(IERC20(address(0)), address(this), address(0), 0, 0, 0, 0, false);
        DolTreasury made = factory.create(IERC20(address(0)), address(0), 0, 0, 0, 0, false);
        assertEq(made.founder(), direct.founder());
        assertEq(address(made.token()), address(direct.token()));
        assertEq(made.agent(), direct.agent());
        assertEq(made.monthlyBudget(), direct.monthlyBudget());
        assertEq(made.votingWindow(), direct.votingWindow());
        assertEq(made.feeAllowance(), direct.feeAllowance());
        assertEq(made.noticePeriod(), direct.noticePeriod());
        assertEq(made.checkPayee(), direct.checkPayee());
    }

    function test_factoryIsNotFounderOfWhatItCreates() public {
        assertEq(t.founder(), founder);
        vm.prank(address(factory));
        vm.expectRevert(DolTreasury.NotFounder.selector);
        t.closeFunding();
    }

    function test_happyPathOnFactoryTreasury() public {
        _deposit3();
        assertEq(t.totalContributed(), 100 * USD);

        vm.prank(founder);
        t.closeFunding();
        vm.prank(founder);
        vm.expectRevert(DolTreasury.NoticeNotOver.selector);
        t.start();

        vm.warp(block.timestamp + NOTICE);
        vm.prank(founder);
        t.start();
        assertEq(uint256(t.phase()), uint256(DolTreasury.Phase.Operating));

        bytes32 id = _id("inv-5");
        vm.prank(agent);
        t.requestPayment(id, vendor, 5 * USD, keccak256("hosting"));
        DolTreasury.Payment memory p = t.getPayment(id);
        assertEq(uint256(p.state), uint256(DolTreasury.State.Approved));
        assertEq(p.payee, vendor);
        assertEq(p.amount, 5 * USD);
        assertEq(t.budgetLeft(), 15 * USD);
    }
}
